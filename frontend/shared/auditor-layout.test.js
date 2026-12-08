const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const auditor = fs.readFileSync(path.join(root, 'auditor.html'), 'utf8');
const historical = fs.readFileSync(path.join(root, 'historico.html'), 'utf8');
const commonCss = fs.readFileSync(path.join(__dirname, 'common.css'), 'utf8');

function tagWithId(source, id) {
  return source.match(new RegExp(`<[^>]+id="${id}"[^>]*>`))?.[0] || '';
}

function functionSource(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `falta la función ${name}`);
  const openingBrace = source.indexOf('{', start);
  let depth = 0;

  for (let index = openingBrace; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }

  assert.fail(`la función ${name} no está balanceada`);
}

class FakeClassList {
  constructor(...classes) {
    this.classes = new Set(classes);
  }

  contains(name) {
    return this.classes.has(name);
  }

  toggle(name, force) {
    const shouldAdd = force === undefined ? !this.classes.has(name) : force;
    if (shouldAdd) this.classes.add(name);
    else this.classes.delete(name);
  }
}

test('US5 Auditoría usa pestañas subrayadas accesibles y navegación de teclado', () => {
  const tablist = tagWithId(auditor, 'auditor-tabs');
  assert.match(tablist, /role="tablist"/);
  assert.match(tablist, /aria-label=/);

  for (const [id, selected, tabIndex] of [
    ['tab-btn-alertas', 'true', '0'],
    ['tab-btn-actividad', 'false', '-1'],
  ]) {
    const tab = tagWithId(auditor, id);
    assert.match(tab, /role="tab"/);
    assert.match(tab, new RegExp(`aria-selected="${selected}"`));
    assert.match(tab, new RegExp(`tabindex="${tabIndex}"`));
    assert.match(tab, /aria-controls=/);
    assert.match(tab, /tab-underlined/);
  }

  const cambiarTab = functionSource(auditor, 'cambiarTab');
  assert.match(cambiarTab, /setAttribute\('aria-selected'/);
  assert.match(cambiarTab, /tabIndex\s*=/);
  const teclado = functionSource(auditor, 'manejarTecladoPestanasAuditoria');
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
    assert.ok(teclado.includes(key), `falta navegación con ${key}`);
  }
});

test('US5 las flechas, Home y End cambian y enfocan la pestaña correspondiente', () => {
  const alertTab = {
    dataset: { auditTab: 'alertas' },
    classList: new FakeClassList(),
    attributes: new Map(),
    setAttribute(name, value) {
      this.attributes.set(name, value);
    },
    focus() {
      this.enfocada = true;
    },
  };
  const activityTab = {
    dataset: { auditTab: 'actividad' },
    classList: new FakeClassList(),
    attributes: new Map(),
    setAttribute(name, value) {
      this.attributes.set(name, value);
    },
    focus() {
      this.enfocada = true;
    },
  };
  const alertPanel = { classList: new FakeClassList() };
  const activityPanel = { classList: new FakeClassList('hidden') };
  const elements = {
    'tab-btn-alertas': alertTab,
    'tab-btn-actividad': activityTab,
    'vista-alertas': alertPanel,
    'vista-actividad': activityPanel,
  };
  const context = {
    actividadCargadaUnaVez: true,
    document: {
      getElementById: id => elements[id],
      querySelectorAll: () => [alertTab, activityTab],
    },
  };
  vm.runInNewContext(functionSource(auditor, 'cambiarTab'), context);
  vm.runInNewContext(
    functionSource(auditor, 'manejarTecladoPestanasAuditoria'),
    context,
  );

  for (const [current, key, expected] of [
    [alertTab, 'ArrowRight', activityTab],
    [activityTab, 'ArrowLeft', alertTab],
    [activityTab, 'Home', alertTab],
    [alertTab, 'End', activityTab],
  ]) {
    let prevenido = false;
    expected.enfocada = false;
    context.manejarTecladoPestanasAuditoria({
      currentTarget: current,
      key,
      preventDefault() {
        prevenido = true;
      },
    });
    assert.equal(prevenido, true);
    assert.equal(expected.enfocada, true, `${key} debe enfocar la pestaña`);
    assert.equal(expected.attributes.get('aria-selected'), 'true');
    assert.equal(expected.tabIndex, 0);
  }
});

test('US5 filtros de Auditoría se agrupan en tarjetas con dos filas', () => {
  assert.equal((auditor.match(/class="audit-filter-card/g) || []).length, 2);
  assert.equal((auditor.match(/class="audit-filter-row/g) || []).length, 4);
  assert.ok(auditor.indexOf('id="filtro-busqueda"') < auditor.indexOf('id="filtro-estado"'));
  assert.match(auditor, /<label[^>]+for="filtro-estado"[^>]*>Estado<\/label>/);
  assert.match(auditor, /<label[^>]+for="filtro-variable"[^>]*>Variable<\/label>/);
  assert.match(auditor, /<label[^>]+for="filtro-dispositivo"[^>]*>Dispositivo<\/label>/);
  assert.match(auditor, /<label[^>]+for="act-filtro-entidad"[^>]*>Entidad<\/label>/);
  assert.match(auditor, /<label[^>]+for="act-filtro-accion"[^>]*>Acción<\/label>/);
  assert.ok(auditor.includes('expand_more'));
});

test('US5 las tarjetas de tabla alojan contador y CSV sin alterar IDs existentes', () => {
  const alertsCount = auditor.indexOf('id="info-paginacion"');
  const alertsTable = auditor.indexOf('id="tabla-alertas"');
  const alertsExport = auditor.indexOf('id="btn-exportar-alertas"');
  assert.ok(alertsCount > -1 && alertsCount < alertsTable);
  assert.ok(alertsExport > alertsCount && alertsExport < alertsTable);
  assert.ok(auditor.indexOf('Alertas de sensores') < alertsCount);

  const activityCount = auditor.indexOf('id="act-info-paginacion"');
  const activityTable = auditor.indexOf('id="tabla-actividad"');
  const activityExport = auditor.indexOf('id="btn-exportar-actividad"');
  assert.ok(activityCount > -1 && activityCount < activityTable);
  assert.ok(activityExport > activityCount && activityExport < activityTable);

  const historicalTitle = historical.indexOf('Registros de Sensor');
  const historicalExport = historical.indexOf('id="btn-exportar-lecturas"');
  const historicalTable = historical.indexOf('id="tabla-registros"');
  assert.ok(historicalTitle < historicalExport && historicalExport < historicalTable);
  assert.doesNotMatch(historical, /type="search"/);
});

test('US5 estilos compartidos usan tokens y responden a pantallas angostas', () => {
  assert.match(commonCss, /\.tabs-underlined/);
  assert.match(commonCss, /\.tab-underlined\[aria-selected="true"\]/);
  assert.match(commonCss, /\.audit-filter-card/);
  assert.match(commonCss, /\.csv-export-controls/);
  assert.match(commonCss, /var\(--color-primary\)/);
  assert.match(commonCss, /@media\s*\(max-width:\s*640px\)/);
});

test('US5 acciones compactas y recuperación ausente conservan texto accesible', () => {
  assert.match(auditor, /class="audit-row-actions[^"]*"/);
  assert.match(auditor, /class="[^"]*min-h-11[^"]*"/);
  assert.match(auditor, /aria-hidden="true">—<\/span>/);
  assert.match(auditor, /class="sr-only">Sin dato de recuperación<\/span>/);
});

test('US5 los scripts integrados de Auditoría conservan sintaxis válida', () => {
  const scripts = [...auditor.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(match => match[1]);
  assert.ok(scripts.length > 0);
  scripts.forEach(script => new vm.Script(script));
});
