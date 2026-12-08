const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const mcpCredentialsUI = require('./mcp-credentials');

const root = path.resolve(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'api-keys.html'), 'utf8');
const mcpModule = fs.readFileSync(path.join(__dirname, 'mcp-credentials.js'), 'utf8');

function tagWithId(source, id) {
  return source.match(new RegExp(`<[^>]+id="${id}"[^>]*>`))?.[0] || '';
}

function functionSource(source, name) {
  const declaration = new RegExp(`(?:async\\s+)?function ${name}\\(`);
  const match = declaration.exec(source);
  assert.ok(match, `falta la función ${name}`);
  const start = match.index;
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
    if (force === undefined ? !this.classes.has(name) : force) this.classes.add(name);
    else this.classes.delete(name);
  }

  add(name) {
    this.classes.add(name);
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = new Map();
    this.classList = new FakeClassList();
    this.dataset = {};
    this.textContent = '';
    this.listeners = {};
    this.hidden = false;
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  replaceChildren(...children) {
    this.children = children;
  }

  setAttribute(name, value) {
    this.attributes.set(name, value);
  }

  addEventListener(name, callback) {
    this.listeners[name] = callback;
  }
}

function collectText(node) {
  return [node.textContent, ...node.children.flatMap(collectText)].join(' ');
}

test('US1 Claves API y Credenciales MCP tienen pestañas accesibles con paneles asociados', () => {
  const tablist = tagWithId(page, 'api-tabs');
  assert.match(tablist, /role="tablist"/);
  assert.match(tablist, /aria-label="Secciones de API"/);
  for (const [id, label, selected, tabIndex, panel] of [
    ['tab-btn-api-keys', 'Claves API', 'true', '0', 'vista-api-keys'],
    ['tab-btn-mcp-credentials', 'Credenciales MCP', 'false', '-1', 'vista-mcp-credentials'],
  ]) {
    const tab = tagWithId(page, id);
    assert.ok(page.includes(`>${label}</button>`));
    assert.match(tab, /role="tab"/);
    assert.match(tab, new RegExp(`aria-selected="${selected}"`));
    assert.match(tab, new RegExp(`tabindex="${tabIndex}"`));
    assert.match(tab, new RegExp(`aria-controls="${panel}"`));
    assert.match(tab, /tab-underlined/);
    assert.match(tagWithId(page, panel), new RegExp(`aria-labelledby="${id}"`));
  }
  assert.match(tagWithId(page, 'tab-btn-mcp-credentials'), /data-admin-only/);
  assert.match(page, /id="api-key-actions"[^>]+onclick="abrirModalCrear\(\)"/);
  assert.match(page, /id="tabla-claves"/);
  assert.ok(page.includes('/api/api-keys'));
  assert.ok(page.includes('function crearClave()'));
  assert.ok(page.includes('function revocarClave(id, nombre)'));
  assert.match(page, /id="mcp-revoke-confirmation"[^>]+role="alertdialog"/);
  assert.match(page, /id="mcp-revoke-confirm"[^>]*>Revocar credencial</);

  const inlineScripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(match => match[1]);
  inlineScripts.forEach(script => new vm.Script(script));
  const keyboard = functionSource(inlineScripts.join('\n'), 'manejarTecladoPestanasApi');
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
    assert.ok(keyboard.includes(key), `falta navegación con ${key}`);
  }
});

test('US1 las flechas, Home y End cambian y enfocan la pestaña correspondiente', () => {
  const apiTab = new FakeElement('button');
  apiTab.dataset.apiTab = 'api-keys';
  const mcpTab = new FakeElement('button');
  mcpTab.dataset.apiTab = 'mcp-credentials';
  mcpTab.tabIndex = -1;
  const elements = {
    'tab-btn-api-keys': apiTab,
    'tab-btn-mcp-credentials': mcpTab,
    'vista-api-keys': new FakeElement('div'),
    'vista-mcp-credentials': new FakeElement('div'),
    'api-key-actions': new FakeElement('button'),
  };
  const context = {
    credencialesMcpCargadas: true,
    document: {
      getElementById: id => elements[id],
      querySelectorAll: () => [apiTab, mcpTab],
    },
    cerrarSecretoMcp() {},
    cargarCredencialesMcp() {},
  };
  const inlineScripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(match => match[1])
    .join('\n');
  vm.runInNewContext(functionSource(inlineScripts, 'cambiarPestanaApi'), context);
  vm.runInNewContext(functionSource(inlineScripts, 'manejarTecladoPestanasApi'), context);

  for (const [current, key, expected] of [
    [apiTab, 'ArrowRight', mcpTab],
    [mcpTab, 'ArrowLeft', apiTab],
    [mcpTab, 'Home', apiTab],
    [apiTab, 'End', mcpTab],
  ]) {
    let prevented = false;
    expected.focus = () => { expected.focused = true; };
    expected.focused = false;
    context.manejarTecladoPestanasApi({
      currentTarget: current,
      key,
      preventDefault() {
        prevented = true;
      },
    });
    assert.equal(prevented, true);
    assert.equal(expected.focused, true, `${key} debe enfocar la pestaña`);
    assert.equal(expected.attributes.get('aria-selected'), 'true');
    assert.equal(expected.tabIndex, 0);
  }
});

test('US1 el secreto MCP no se persiste ni se inserta con innerHTML y se borra al cerrar', () => {
  assert.doesNotMatch(page, /\.innerHTML\b|localStorage|sessionStorage|document\.cookie|console\./);
  assert.doesNotMatch(mcpModule, /\.innerHTML\b|localStorage|sessionStorage|document\.cookie|console\./);

  const create = functionSource(page, 'crearCredencialMcp');
  const close = functionSource(page, 'cerrarSecretoMcp');
  const openConfirmation = functionSource(page, 'abrirConfirmacionRevocarMcp');
  assert.match(create, /crearPayloadCredencial/);
  assert.match(create, /data\.secreto = ''/);
  assert.match(close, /secretoCredencialMcpActual = ''/);
  assert.match(close, /mcp-secret-value'\)\.textContent = ''/);
  assert.doesNotMatch(openConfirmation, /confirm\(/);

  const tbody = new FakeElement('tbody');
  const fakeDocument = { createElement: tagName => new FakeElement(tagName) };
  const hostileValue = '<img src=x onerror=alert(1)>';
  mcpCredentialsUI.renderizarTabla(tbody, [{
    id: 7,
    nombre: hostileValue,
    cliente: '<script>no ejecutar</script>',
    prefijo: 'mcp_prefijo',
    creado_en: '2026-12-01T10:00:00Z',
    vence_en: '2027-01-01T00:00:00Z',
    revocada_en: null,
    ultimo_uso: null,
    activa: true,
  }], () => {}, new Date('2026-12-08T12:00:00Z'), fakeDocument);
  assert.equal(collectText(tbody).includes(hostileValue), true);
  assert.equal(tbody.children[0].children.some(child => child.tagName === 'img'), false);
  assert.equal(tbody.children[0].children.some(child => child.tagName === 'script'), false);
});

test('US1 el estado deriva de revocación y vencimiento, y la vigencia enviada es numérica', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  assert.equal(mcpCredentialsUI.derivarEstado({
    revocada_en: '2026-12-07T00:00:00Z',
    vence_en: '2026-12-01T00:00:00Z',
    activa: true,
  }, now), 'revocada');
  assert.equal(mcpCredentialsUI.derivarEstado({
    revocada_en: null,
    vence_en: '2026-12-08T11:59:59Z',
    activa: true,
  }, now), 'vencida');
  assert.equal(mcpCredentialsUI.derivarEstado({
    revocada_en: null,
    vence_en: '2026-12-08T12:00:00Z',
    activa: false,
  }, now), 'activa');

  const payload = mcpCredentialsUI.crearPayloadCredencial('Claude personal', '90');
  assert.deepEqual(payload, { nombre: 'Claude personal', dias_vigencia: 90 });
  assert.equal(typeof payload.dias_vigencia, 'number');
});

test('US1 muestra el mensaje del backend y deriva el 401 al flujo de login', async () => {
  const messages = [];
  let loginHandling = 0;
  const context = {
    manejarNoAutorizado() {
      loginHandling += 1;
      return 'login';
    },
    mostrarMensajeCredencialMcp(message) {
      messages.push(message);
    },
  };
  vm.runInNewContext(
    functionSource(page, 'mostrarErrorRespuestaMcp'),
    context,
  );

  const unauthorized = await context.mostrarErrorRespuestaMcp(
    { status: 401 },
    'No se pudo completar la operación.',
  );
  assert.equal(unauthorized, 'login');
  assert.equal(loginHandling, 1);
  assert.deepEqual(messages, []);

  await context.mostrarErrorRespuestaMcp({
    status: 403,
    async json() {
      return { error: 'No tenés permisos para realizar esta acción' };
    },
  }, 'No se pudo completar la operación.');
  assert.equal(
    messages[0],
    'No tenés permisos para realizar esta acción Solo administradores pueden gestionar credenciales MCP.',
  );

  await context.mostrarErrorRespuestaMcp({
    status: 404,
    async json() {
      return { error: 'Credencial no encontrada' };
    },
  }, 'No se pudo completar la operación.');
  assert.equal(messages[1], 'Credencial no encontrada');
});

test('US1 los errores de red muestran un mensaje genérico sin detalles internos', async () => {
  const messages = [];
  const context = {
    API: '/api',
    token: 'test-token',
    limpiarMensajeCredencialMcp() {},
    mostrarMensajeCredencialMcp(message) {
      messages.push(message);
    },
    async fetch() {
      throw new Error('database host and credentials');
    },
  };
  vm.runInNewContext(functionSource(page, 'cargarCredencialesMcp'), context);
  await context.cargarCredencialesMcp();
  assert.deepEqual(messages, ['No se pudo conectar con EcoTrack. Intentá nuevamente.']);
  assert.equal(messages[0].includes('database'), false);
});
