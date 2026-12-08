const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const configStatus = require('./config-device-status');

const configHtml = fs.readFileSync(
  path.resolve(__dirname, '../configuracion.html'),
  'utf8',
);

function extraerFuncion(nombre) {
  const inicio = configHtml.indexOf(`function ${nombre}(`);
  assert.notEqual(inicio, -1, `falta la función ${nombre}`);
  const apertura = configHtml.indexOf('{', inicio);
  let profundidad = 0;

  for (let indice = apertura; indice < configHtml.length; indice += 1) {
    if (configHtml[indice] === '{') profundidad += 1;
    if (configHtml[indice] === '}') {
      profundidad -= 1;
      if (profundidad === 0) return configHtml.slice(inicio, indice + 1);
    }
  }

  assert.fail(`la función ${nombre} no está balanceada`);
}

function ejecutarFuncion(nombre, contexto, argumento) {
  vm.runInNewContext(extraerFuncion(nombre), contexto);
  return contexto[nombre](argumento);
}

class EventTargetFalso {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(nombre, callback) {
    this.listeners.set(nombre, callback);
  }

  removeEventListener(nombre, callback) {
    if (this.listeners.get(nombre) === callback) this.listeners.delete(nombre);
  }

  emitir(nombre, event = {}) {
    this.listeners.get(nombre)?.(event);
  }
}

test('CP-RF13 Configuración obtiene estado desde el endpoint y refresca solo estado', () => {
  const cargarDispositivos = extraerFuncion('cargarDispositivos');
  const refrescarEstadoConexion = extraerFuncion('refrescarEstadoConexion');

  assert.match(cargarDispositivos, /\/api\/dispositivos\/estado/);
  assert.match(refrescarEstadoConexion, /\/api\/dispositivos\/estado/);
  assert.match(refrescarEstadoConexion, /actualizarEstadoConexionDispositivo\(\)/);
  assert.doesNotMatch(
    refrescarEstadoConexion,
    /cargarUmbrales|marcarUmbralesGuardados|renderTabla/,
  );
  assert.match(configHtml, /crearSondeoEstadoConexion/);
});

test('CP-RF13 Configuración conserva sus etiquetas para estados online y no-online', () => {
  const estadoDispositivo = { textContent: '' };
  const contexto = {
    dispositivosFirmware: [{ codigo: 'ET-A', estado: 'online' }],
    dispositivoActual: 'ET-A',
    estadoDispositivo,
  };

  ejecutarFuncion('actualizarEstadoConexionDispositivo', contexto);
  assert.equal(estadoDispositivo.textContent, 'Estado: En línea');

  contexto.dispositivosFirmware[0].estado = 'offline';
  ejecutarFuncion('actualizarEstadoConexionDispositivo', contexto);
  assert.equal(estadoDispositivo.textContent, 'Estado: Sin conexión');

  contexto.dispositivosFirmware[0].estado = 'nunca_conectado';
  ejecutarFuncion('actualizarEstadoConexionDispositivo', contexto);
  assert.equal(estadoDispositivo.textContent, 'Estado: Nunca conectado');
});

test('CP-RF13 Configuración presenta timestamp de la lectura sin inferir conexión', () => {
  class FechaFalsa {
    constructor(valor) {
      this.valor = valor;
    }

    getTime() {
      return this.valor ? 1 : Number.NaN;
    }

    toLocaleString(locale) {
      return `${locale}:${this.valor}`;
    }
  }

  const ultimaLecturaDispositivo = { textContent: '' };
  const contexto = { Date: FechaFalsa, ultimaLecturaDispositivo };

  ejecutarFuncion('actualizarFechaUltimaLectura', contexto, {
    timestamp: '2026-12-07T14:21:41.000Z',
  });
  assert.equal(
    ultimaLecturaDispositivo.textContent,
    'Última lectura: es-AR:2026-12-07T14:21:41.000Z',
  );

  const cargarUmbrales = extraerFuncion('cargarUmbrales');
  assert.match(cargarUmbrales, /lecturas\[0\]\s*\|\|\s*null/);
  assert.match(cargarUmbrales, /actualizarFechaUltimaLectura\(ultimaLectura\)/);
});

test('CP-RF13 Configuración actualiza por evento y cada 30 segundos, y limpia al salir', () => {
  const eventTarget = new EventTargetFalso();
  const intervalos = [];
  const refrescos = [];
  const codigoActual = { value: 'ET-A' };
  let intervaloLimpiado = null;
  const sondeo = configStatus.crearSondeoEstadoConexion({
    eventTarget,
    obtenerCodigoActual: () => codigoActual.value,
    refrescar: () => refrescos.push(codigoActual.value),
    iniciarIntervalo: (callback, milisegundos) => {
      intervalos.push({ callback, milisegundos });
      return 7;
    },
    detenerIntervalo: id => {
      intervaloLimpiado = id;
    },
  });

  assert.match(configHtml, /sondeoEstadoConexion\.iniciar\(\)/);
  sondeo.iniciar();
  eventTarget.emitir('ecotrack:lectura', { detail: { dispositivoCodigo: 'ET-B' } });
  assert.deepEqual(refrescos, []);

  eventTarget.emitir('ecotrack:lectura', { detail: { dispositivoCodigo: 'ET-A' } });
  assert.deepEqual(refrescos, ['ET-A']);
  assert.equal(intervalos.length, 1);
  assert.equal(intervalos[0].milisegundos, 30_000);

  codigoActual.value = 'ET-B';
  intervalos[0].callback();
  assert.deepEqual(refrescos, ['ET-A', 'ET-B']);

  eventTarget.emitir('pagehide');
  assert.equal(intervaloLimpiado, 7);
  assert.equal(eventTarget.listeners.has('ecotrack:lectura'), false);
  assert.equal(eventTarget.listeners.has('pagehide'), false);
});
