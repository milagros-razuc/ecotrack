const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const historical = fs.readFileSync(path.join(root, 'historico.html'), 'utf8');
const auditor = fs.readFileSync(path.join(root, 'auditor.html'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const commonCss = fs.readFileSync(path.join(__dirname, 'common.css'), 'utf8');

function extraerFuncion(nombre, codigo) {
  const inicio = codigo.indexOf(`function ${nombre}(`);
  assert.notEqual(inicio, -1, `falta la función ${nombre}`);
  const inicioDeclaracion = codigo.slice(Math.max(0, inicio - 6), inicio) === 'async '
    ? inicio - 6
    : inicio;
  const apertura = codigo.indexOf('{', inicioDeclaracion);
  let profundidad = 0;

  for (let indice = apertura; indice < codigo.length; indice += 1) {
    if (codigo[indice] === '{') profundidad += 1;
    if (codigo[indice] === '}') {
      profundidad -= 1;
      if (profundidad === 0) return codigo.slice(inicioDeclaracion, indice + 1);
    }
  }

  assert.fail(`la función ${nombre} no está balanceada`);
}

class ElementoFalso {
  constructor(value = '') {
    this.value = value;
    this.textContent = '';
    this.atributos = new Map();
    this.listeners = new Map();
  }

  setAttribute(nombre, valor) {
    this.atributos.set(nombre, valor);
  }

  addEventListener(nombre, callback) {
    this.listeners.set(nombre, callback);
  }

  emitir(nombre, event = {}) {
    this.listeners.get(nombre)?.(event);
  }
}

test('US5 muestra exportaciones solo admin con controles accesibles', () => {
  for (const [html, ids] of [
    [historical, ['btn-exportar-lecturas', 'separador-lecturas']],
    [auditor, ['btn-exportar-alertas', 'separador-alertas']],
    [auditor, ['btn-exportar-actividad', 'separador-actividad']],
  ]) {
    for (const id of ids) {
      const element = html.match(new RegExp(`<[^>]+id="${id}"[^>]*>`));
      assert.ok(element, `falta el control ${id}`);
      assert.match(element[0], /data-admin-only|<select/);
    }
  }
  assert.match(app, /querySelectorAll\('\[data-admin-only\]'\)/);
  assert.match(historical, /csv-export-button[^"]*focus-visible:outline/);
  assert.match(auditor, /csv-export-button[^"]*focus-visible:outline/);
  assert.match(commonCss, /\.csv-export-button\s*\{[\s\S]*?min-height:\s*44px/);
  assert.match(commonCss, /button:focus-visible/);
  assert.match(historical, /id="error-exportar-lecturas" role="alert"/);
  assert.match(auditor, /id="error-exportar-alertas" role="alert"/);
  assert.match(auditor, /id="error-exportar-actividad" role="alert"/);

  for (const [html, buttonId, helpId, separatorId] of [
    [historical, 'btn-exportar-lecturas', 'ayuda-exportar-lecturas', 'separador-lecturas'],
    [auditor, 'btn-exportar-alertas', 'ayuda-exportar-alertas', 'separador-alertas'],
    [auditor, 'btn-exportar-actividad', 'ayuda-exportar-actividad', 'separador-actividad'],
  ]) {
    const button = html.match(new RegExp(`<button[^>]+id="${buttonId}"[^>]*>`));
    const separatorLabel = html.match(new RegExp(`<label[^>]+for="${separatorId}"[^>]*>[\\s\\S]*?<\\/label>`));
    assert.ok(button, `falta el botón ${buttonId}`);
    assert.match(button[0], /aria-disabled="true"/);
    assert.match(button[0], new RegExp(`aria-describedby="${helpId}"`));
    assert.ok(separatorLabel, `falta la etiqueta visible ${separatorId}`);
    assert.doesNotMatch(separatorLabel[0], /sr-only/);
    assert.match(html, new RegExp(`<[^>]+id="${helpId}"`));
  }
  assert.equal((auditor.match(/>download<\/span>/g) || []).length, 2);
  assert.equal((historical.match(/>download<\/span>/g) || []).length, 1);
});

test('US5 pasa a cada endpoint los filtros actuales de pantalla y el separador', () => {
  assert.match(historical, /fechaDesde/);
  assert.match(historical, /fechaHasta/);
  assert.match(historical, /select-dispositivo/);
  assert.match(historical, /exportarLecturasCsv/);
  assert.match(historical, /separador-lecturas/);
  assert.match(auditor, /exportarAlertasCsv/);
  assert.match(auditor, /filtro-dispositivo/);
  assert.match(auditor, /filtro-estado/);
  assert.match(auditor, /filtro-variable/);
  assert.match(auditor, /filtro-busqueda/);
  assert.match(auditor, /act-filtro-entidad/);
  assert.match(auditor, /act-filtro-accion/);
  assert.match(auditor, /exportarActividadCsv/);
  assert.equal((historical.match(/value=","/g) || []).length, 1);
  assert.equal((historical.match(/value=";"/g) || []).length, 1);
  assert.equal((auditor.match(/value=","/g) || []).length, 2);
  assert.equal((auditor.match(/value=";"/g) || []).length, 2);
});

test('US5 descarga con la sesión autenticada y muestra errores del backend', () => {
  assert.match(app, /async function descargarCsvAutorizado/);
  assert.match(app, /Authorization:\s*token/);
  assert.match(app, /response\.blob\(\)/);
  assert.match(app, /URL\.createObjectURL/);
  assert.match(app, /mensaje\.classList\.remove\('hidden'\)/);
});

test('US5 bloquea el CSV sin rango y previene Enter y Espacio', () => {
  const contexto = {};
  vm.runInNewContext(extraerFuncion('configurarControlExportacionCsv', app), contexto);
  const boton = new ElementoFalso();
  const fechaDesde = new ElementoFalso();
  const fechaHasta = new ElementoFalso();
  const ayuda = new ElementoFalso();
  const control = contexto.configurarControlExportacionCsv({
    boton,
    fechaDesde,
    fechaHasta,
    ayuda,
  });

  assert.equal(boton.atributos.get('aria-disabled'), 'true');
  assert.match(ayuda.textContent, /fechas Desde y Hasta/);
  assert.equal(control.tieneRango(), false);

  for (const key of ['Enter', ' ']) {
    let prevenido = false;
    boton.emitir('keydown', {
      key,
      preventDefault() {
        prevenido = true;
      },
    });
    assert.equal(prevenido, true, `${key} debe quedar bloqueado sin rango`);
  }

  fechaDesde.value = '2026-12-01';
  fechaDesde.emitir('input');
  assert.equal(boton.atributos.get('aria-disabled'), 'true');
  fechaHasta.value = '2026-12-07';
  fechaHasta.emitir('change');
  assert.equal(boton.atributos.get('aria-disabled'), 'false');
  assert.equal(control.tieneRango(), true);

  fechaDesde.value = '';
  fechaDesde.emitir('change');
  assert.equal(boton.atributos.get('aria-disabled'), 'true');
  assert.equal(control.tieneRango(), false);
});

test('US5 los handlers no solicitan exportación si falta cualquiera de las fechas', async () => {
  for (const [html, nombre, control] of [
    [historical, 'exportarLecturasCsv', 'controlCsvLecturas'],
    [auditor, 'exportarAlertasCsv', 'controlCsvAlertas'],
    [auditor, 'exportarActividadCsv', 'controlCsvActividad'],
  ]) {
    let solicitudes = 0;
    const contexto = {
      [control]: { tieneRango: () => false },
      descargarCsvAutorizado() {
        solicitudes += 1;
      },
    };
    vm.runInNewContext(extraerFuncion(nombre, html), contexto);
    await contexto[nombre]();
    assert.equal(solicitudes, 0, `${nombre} no debe iniciar una descarga`);
  }
});
