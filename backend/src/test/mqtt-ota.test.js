const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const mqttEnvKeys = ['MQTT_CA_PATH', 'MQTT_HOST', 'MQTT_PORT', 'MQTT_USER', 'MQTT_PASS'];
const originalMqttEnv = new Map(mqttEnvKeys.map((key) => [key, process.env[key]]));

test.beforeEach(() => {
  process.env.MQTT_CA_PATH = path.resolve(__dirname, '../../package.json');
  process.env.MQTT_HOST = 'fake-host';
  process.env.MQTT_PORT = '8883';
  delete process.env.MQTT_USER;
  delete process.env.MQTT_PASS;
});

test.afterEach(() => {
  for (const [key, value] of originalMqttEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const servicePaths = {
  dispositivos: path.resolve(__dirname, '../services/dispositivos.service.js'),
  lecturas: path.resolve(__dirname, '../services/lecturas.service.js'),
  umbrales: path.resolve(__dirname, '../services/umbrales.service.js'),
  alertas: path.resolve(__dirname, '../services/alertas.service.js'),
  shadow: path.resolve(__dirname, '../services/deviceShadow.service.js'),
  ota: path.resolve(__dirname, '../services/deviceOta.service.js'),
  mqttClient: path.resolve(__dirname, '../mqtt/client.js'),
};

const calls = [];
let active = true;
let ownerId = 10;
let reportResult = { result: 'downloading', version: 3, firmware: '1.3.0' };
let otaDesired = [];
let grantQos = null;
let publishError = null;
let mqttHandlers;
let subscriptions;
let published;

const fakeMqtt = {
  connect() {
    mqttHandlers = {};
    subscriptions = [];
    published = [];
    return {
      on(event, handler) {
        mqttHandlers[event] = handler;
      },
      subscribe(topics, _options, callback) {
        subscriptions.push(...topics);
        const grants = topics.map((topic) => ({ topic, qos: grantQos === null ? 1 : grantQos }));
        callback(null, grants);
      },
      publish(topic, payload, options, callback) {
        published.push({
          topic,
          payload: payload.toString(),
          options,
        });
        callback(publishError);
      },
    };
  },
};

function installDouble(modulePath, exports) {
  require.cache[modulePath] = {
    id: modulePath,
    filename: modulePath,
    loaded: true,
    exports,
  };
}

installDouble(servicePaths.dispositivos, {
  async obtenerContextoLectura() {
    return { activo: active, cliente_id: ownerId };
  },
  async estaActivo() {
    return active;
  },
  async obtenerClienteId() {
    return ownerId;
  },
  async registrarConexion() {},
});
installDouble(servicePaths.lecturas, { async guardar() {} });
installDouble(servicePaths.umbrales, { async obtener() { return null; } });
installDouble(servicePaths.alertas, { async registrar() { return null; } });
installDouble(servicePaths.shadow, {
  async listarDesiredVigentes() { return []; },
  async procesarReporte() { return null; },
  async obtener() { return null; },
});
installDouble(servicePaths.ota, {
  async listarDesiredVigentes() { return otaDesired; },
  async procesarReporte(payload) {
    calls.push(payload);
    return reportResult;
  },
  async cancelarOta(payload) {
    calls.push({ cancel: payload });
    return { codigo: payload.codigo, clienteId: payload.clienteId, cancelled: true };
  },
});
installDouble(require.resolve('mqtt'), fakeMqtt);
delete require.cache[servicePaths.mqttClient];
const mqttClient = require('../mqtt/client');
const { procesarMensaje } = mqttClient;

const validReport = {
  version: 3,
  firmware: '1.3.0',
  running: '1.2.0',
  result: 'downloading',
};

function startClient() {
  mqttClient({ to() { return { emit() {} }; } });
  mqttHandlers.connect();
}

function reset() {
  calls.length = 0;
  active = true;
  ownerId = 10;
  reportResult = { result: 'downloading', version: 3, firmware: '1.3.0' };
  otaDesired = [];
  grantQos = null;
  publishError = null;
}

async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

test('publicación OTA es retained QoS 1 y solo serializa metadatos del contrato', async () => {
  reset();
  startClient();
  const { topic, payload } = await mqttClient.publicarOtaDesired(null, {
    clienteId: 10,
    dispositivoCodigo: 'OTA-A',
    version: 3,
    firmware: '1.3.0',
    sha256: 'a'.repeat(64),
    size: 1200000,
    updatedAt: new Date('2026-12-01T15:00:00.000Z'),
  });

  assert.equal(topic, 'ecotrack/10/OTA-A/ota/desired');
  assert.deepEqual(Object.keys(payload).sort(), [
    'firmware', 'sha256', 'size', 'type', 'updatedAt', 'version',
  ]);
  assert.equal(published[0].options.qos, 1);
  assert.equal(published[0].options.retain, true);
  assert.equal(published[0].payload.includes('url'), false);
  assert.equal(published[0].payload.includes('token'), false);
});

test('limpieza OTA publica payload vacío retenido', async () => {
  reset();
  startClient();
  await mqttClient.limpiarOtaDesired({ clienteId: 10, dispositivoCodigo: 'OTA-A' });
  assert.deepEqual(published[0], {
    topic: 'ecotrack/10/OTA-A/ota/desired',
    payload: '',
    options: { qos: 1, retain: true },
  });
});

test('connect suscribe reportes OTA, registra QoS 128 y republica desired sin URL ni token', async () => {
  reset();
  grantQos = 128;
  otaDesired = [{
    codigo: 'OTA-A',
    clienteId: 10,
    version: 3,
    firmware: '1.3.0',
    sha256: 'b'.repeat(64),
    size: 1200000,
    updatedAt: new Date('2026-12-01T15:00:00.000Z'),
  }];
  const logs = [];
  const originalError = console.error;
  console.error = (...args) => logs.push(args.join(' '));
  try {
    startClient();
    await settle();
  } finally {
    console.error = originalError;
  }

  assert.ok(subscriptions.includes('ecotrack/+/+/ota/reported'));
  assert.ok(logs.some((line) => line.includes('qos=128')));
  assert.equal(published.length, 1);
  assert.equal(published[0].topic, 'ecotrack/10/OTA-A/ota/desired');
  const payload = JSON.parse(published[0].payload);
  assert.deepEqual(Object.keys(payload).sort(), [
    'firmware', 'sha256', 'size', 'type', 'updatedAt', 'version',
  ]);
  assert.equal(published[0].options.qos, 1);
  assert.equal(published[0].options.retain, true);
});

test('reporte OTA válido se procesa sin emitir eventos Socket.IO', async () => {
  reset();
  const emitted = [];
  await procesarMensaje({ to: () => ({ emit: (...args) => emitted.push(args) }) },
    'ecotrack/10/OTA-A/ota/reported', Buffer.from(JSON.stringify(validReport)));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].codigo, 'OTA-A');
  assert.equal(calls[0].clienteId, 10);
  assert.deepEqual(emitted, []);
});

test('reportes OTA duplicados y viejos se ignoran, y un cliente incorrecto no llega al servicio', async () => {
  reset();
  reportResult = { ignored: true, reason: 'duplicate' };
  await procesarMensaje({}, 'ecotrack/10/OTA-A/ota/reported', Buffer.from(JSON.stringify(validReport)));
  assert.equal(calls.length, 1);

  reportResult = { ignored: true, reason: 'stale_version' };
  await procesarMensaje({}, 'ecotrack/10/OTA-A/ota/reported', Buffer.from(JSON.stringify(validReport)));
  assert.equal(calls.length, 2);

  ownerId = 20;
  await procesarMensaje({}, 'ecotrack/10/OTA-A/ota/reported', Buffer.from(JSON.stringify(validReport)));
  assert.equal(calls.length, 2);
});

test('reporte terminal limpia el retained después de aceptarse; fallo de limpieza no revierte el reporte', async () => {
  reset();
  startClient();
  reportResult = { result: 'applied', version: 3, firmware: '1.3.0' };
  await procesarMensaje({}, 'ecotrack/10/OTA-A/ota/reported', Buffer.from(JSON.stringify({
    ...validReport,
    running: '1.3.0',
    result: 'applied',
  })));
  assert.equal(calls.length, 1);
  assert.equal(published[0].payload, '');

  reset();
  startClient();
  publishError = new Error('broker unavailable');
  reportResult = { result: 'failed', version: 3, firmware: '1.3.0' };
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    await assert.doesNotReject(() => procesarMensaje(
      {},
      'ecotrack/10/OTA-A/ota/reported',
      Buffer.from(JSON.stringify({ ...validReport, result: 'failed', reason: 'no_arranco_sano' })),
    ));
  } finally {
    console.error = originalError;
  }
  assert.equal(calls.length, 1);
  assert.ok(errors.some((line) => line.includes('No se pudo limpiar el desired OTA')));
});

test('cancelación aceptada limpia el retained OTA', async () => {
  reset();
  startClient();
  const cancelled = await mqttClient.cancelarOta({
    codigo: 'OTA-A',
    clienteId: 10,
    reason: 'baja_dispositivo',
  });
  assert.equal(cancelled.cancelled, true);
  assert.deepEqual(calls, [
    { cancel: { codigo: 'OTA-A', clienteId: 10, actorId: undefined, reason: 'baja_dispositivo' } },
  ]);
  assert.deepEqual(published[0], {
    topic: 'ecotrack/10/OTA-A/ota/desired',
    payload: '',
    options: { qos: 1, retain: true },
  });
});

test('cancelación confirmada indica el fallo al publicar la limpieza del retained', async () => {
  reset();
  startClient();
  publishError = new Error('synthetic broker publication error');

  try {
    const cancelled = await mqttClient.cancelarOta({
      codigo: 'OTA-A',
      clienteId: 10,
      reason: 'admin_cancelled',
    });

    assert.equal(cancelled.cancelled, true);
    assert.equal(cancelled.retainedCleanupFailed, true);
    assert.equal(published.length, 1);
    assert.equal(published[0].payload, '');
  } finally {
    reset();
  }
});
