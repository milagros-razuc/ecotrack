const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');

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
let contexto = { activo: true, cliente_id: 10, reclamado_en: null };
let umbral = null;
let mqttHandlers;
let subscriptions;
let published = [];
let desiredVigentes = [];
let otaDesiredVigentes = [];
let shadowQueryError = null;
let otaQueryError = null;

const fakeMqtt = {
  connect() {
    mqttHandlers = {};
    subscriptions = [];
    return {
      on(event, handler) {
        mqttHandlers[event] = handler;
      },
      subscribe(topic, options, callback) {
        if (typeof options === 'function') {
          callback = options;
          options = undefined;
        }
        if (Array.isArray(topic)) subscriptions.push(...topic);
        else subscriptions.push(topic);
        callback(null);
      },
      publish(topic, payload, options, callback) {
        published.push({ topic, payload: JSON.parse(payload.toString()), options });
        const vigentes = topic.includes('/ota/desired') ? otaDesiredVigentes : desiredVigentes;
        const desired = vigentes.find((item) => item.codigo === topic.split('/')[2]);
        if (desired && desired.fail) {
          callback(new Error('publish fallido'));
          return;
        }
        callback(null);
      },
    };
  },
};

function installDoubles() {
  require.cache[servicePaths.dispositivos] = {
    id: servicePaths.dispositivos,
    filename: servicePaths.dispositivos,
    loaded: true,
    exports: {
      async obtenerContextoLectura() {
        calls.push('contexto');
        return contexto;
      },
      async registrarConexion(codigo, timestamp) {
        calls.push({ type: 'conexion', codigo, timestamp });
      },
      async listarDesiredVigentes() {
        return desiredVigentes;
      },
    },
  };
  require.cache[servicePaths.lecturas] = {
    id: servicePaths.lecturas,
    filename: servicePaths.lecturas,
    loaded: true,
    exports: {
      async guardar(payload) {
        calls.push({ type: 'guardar', payload });
      },
    },
  };
  require.cache[servicePaths.umbrales] = {
    id: servicePaths.umbrales,
    filename: servicePaths.umbrales,
    loaded: true,
    exports: {
      async obtener() {
        calls.push('umbral');
        return umbral;
      },
    },
  };
  require.cache[servicePaths.alertas] = {
    id: servicePaths.alertas,
    filename: servicePaths.alertas,
    loaded: true,
    exports: {
      async evaluarEpisodio(payload) {
        calls.push({ type: 'alerta', payload });
        return {
          nuevoEpisodio: payload.fueraDeRango,
          recuperado: false,
          alerta: payload.fueraDeRango ? { id: 1 } : null,
        };
      },
    },
  };
  require.cache[servicePaths.shadow] = {
    id: servicePaths.shadow,
    filename: servicePaths.shadow,
    loaded: true,
    exports: {
      async listarDesiredVigentes() {
        if (shadowQueryError) throw shadowQueryError;
        return desiredVigentes;
      },
    },
  };
  require.cache[servicePaths.ota] = {
    id: servicePaths.ota,
    filename: servicePaths.ota,
    loaded: true,
    exports: {
      async listarDesiredVigentes() {
        if (otaQueryError) throw otaQueryError;
        return otaDesiredVigentes;
      },
    },
  };
  require.cache[require.resolve('mqtt')] = {
    id: require.resolve('mqtt'),
    filename: require.resolve('mqtt'),
    loaded: true,
    exports: fakeMqtt,
  };
}

installDoubles();
delete require.cache[servicePaths.mqttClient];
const iniciarMQTT = require('../mqtt/client');
const { procesarMensaje } = iniciarMQTT;

const fixedReception = new Date('2026-10-31T16:30:00.000Z');
const validPayload = {
  temperatura: 20,
  humedad: 50,
  luminosidad: 50,
};

function reset({ deviceContext = { activo: true, cliente_id: 10, reclamado_en: null }, threshold = null } = {}) {
  calls.length = 0;
  contexto = deviceContext;
  umbral = threshold;
  published = [];
  desiredVigentes = [];
  otaDesiredVigentes = [];
  shadowQueryError = null;
  otaQueryError = null;
}

function fakeIo() {
  const emitted = [];
  return {
    emitted,
    to(room) {
      return {
        emit(event, payload) {
          emitted.push({ room, event, payload });
        },
      };
    },
  };
}

test('CP-RF04 iniciarMQTT se suscribe a lecturas y reportes shadow/OTA con cliente falso', () => {
  process.env.MQTT_CA_PATH = path.resolve(__dirname, '../../package.json');
  process.env.MQTT_HOST = 'fake-host';
  process.env.MQTT_PORT = '8883';

  iniciarMQTT(fakeIo());
  mqttHandlers.connect();

  assert.deepEqual(subscriptions, [
    'ecotrack/+/lecturas',
    'ecotrack/+/+/shadow/reported',
    'ecotrack/+/+/ota/reported',
  ]);
  assert.equal(subscriptions.some((topic) => topic.includes('/firmware')), false);
  assert.equal(subscriptions.some((topic) => topic === 'ecotrack/#'), false);
  assert.equal(typeof mqttHandlers.message, 'function');
  assert.equal(typeof mqttHandlers.connect, 'function');
});

test('al fallar la consulta OTA se republica shadow y se registra su propio error', async () => {
  reset();
  desiredVigentes = [
    { codigo: 'DEV-A', clienteId: 10, value: 30, version: 4 },
  ];
  otaQueryError = new Error('consulta OTA fallida');
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    process.env.MQTT_CA_PATH = path.resolve(__dirname, '../../package.json');
    process.env.MQTT_HOST = 'fake-host';
    process.env.MQTT_PORT = '8883';
    iniciarMQTT(fakeIo());
    mqttHandlers.connect();
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    console.error = originalError;
  }

  assert.deepEqual(published.map(({ topic }) => topic), [
    'ecotrack/10/DEV-A/shadow/desired',
  ]);
  assert.ok(errors.some((line) => line.includes('No se pudieron leer los desired OTA vigentes')));
});

test('al fallar la consulta shadow se republica OTA y se registra su propio error', async () => {
  reset();
  otaDesiredVigentes = [{
    codigo: 'DEV-A',
    clienteId: 10,
    version: 3,
    firmware: '1.3.0',
    sha256: 'a'.repeat(64),
    size: 1200000,
    updatedAt: new Date('2026-12-01T15:00:00.000Z'),
  }];
  shadowQueryError = new Error('consulta shadow fallida');
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    process.env.MQTT_CA_PATH = path.resolve(__dirname, '../../package.json');
    process.env.MQTT_HOST = 'fake-host';
    process.env.MQTT_PORT = '8883';
    iniciarMQTT(fakeIo());
    mqttHandlers.connect();
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    console.error = originalError;
  }

  assert.deepEqual(published.map(({ topic }) => topic), [
    'ecotrack/10/DEV-A/ota/desired',
  ]);
  assert.ok(errors.some((line) => line.includes('No se pudieron leer los desired vigentes al conectar MQTT')));
});

test('al reconectar republica todos los desired vigentes y continúa ante un publish fallido', async () => {
  reset();
  published = [];
  desiredVigentes = [
    { codigo: 'DEV-A', clienteId: 10, value: 30, version: 4 },
    { codigo: 'DEV-B', clienteId: 20, value: 60, version: 2, fail: true },
    { codigo: 'DEV-C', clienteId: 30, value: 120, version: 7 },
  ];
  process.env.MQTT_CA_PATH = path.resolve(__dirname, '../../package.json');
  process.env.MQTT_HOST = 'fake-host';
  process.env.MQTT_PORT = '8883';
  iniciarMQTT(fakeIo());
  mqttHandlers.connect();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(published.map(({ topic, payload, options }) => ({
    topic,
    value: payload.value,
    version: payload.version,
    qos: options.qos,
    retain: options.retain,
  })), [
    { topic: 'ecotrack/10/DEV-A/shadow/desired', value: 30, version: 4, qos: 1, retain: true },
    { topic: 'ecotrack/20/DEV-B/shadow/desired', value: 60, version: 2, qos: 1, retain: true },
    { topic: 'ecotrack/30/DEV-C/shadow/desired', value: 120, version: 7, qos: 1, retain: true },
  ]);
});

test('CP-RF04 JSON inválido se descarta sin lanzar excepción ni persistir', async () => {
  reset();
  await assert.doesNotReject(() => procesarMensaje(
    fakeIo(),
    'ecotrack/DEV-A/lecturas',
    Buffer.from('{no-json'),
    fixedReception
  ));
  assert.deepEqual(calls, []);
});

test('CP-RF04 payload inválido se descarta sin persistir', async () => {
  reset();
  await procesarMensaje(
    fakeIo(),
    'ecotrack/DEV-A/lecturas',
    Buffer.from(JSON.stringify({ temperatura: '20', humedad: 50, luminosidad: 500 })),
    fixedReception
  );
  assert.deepEqual(calls, []);
});

test('CP-RF05 dispositivo desconocido se descarta sin persistir y registra la conexión MQTT', async () => {
  reset({ deviceContext: null });
  await procesarMensaje(fakeIo(), 'ecotrack/UNKNOWN/lecturas', Buffer.from(JSON.stringify(validPayload)), fixedReception);
  assert.equal(calls[0], 'contexto');
  assert.deepEqual(calls[1], { type: 'conexion', codigo: 'UNKNOWN', timestamp: fixedReception });
  assert.equal(calls.some(call => call.type === 'guardar'), false);
});

test('CP-RF05 dispositivo inactivo se descarta sin persistir ni alertar', async () => {
  reset({ deviceContext: { activo: false, cliente_id: 10, reclamado_en: null } });
  await procesarMensaje(fakeIo(), 'ecotrack/DEV-A/lecturas', Buffer.from(JSON.stringify(validPayload)), fixedReception);
  assert.deepEqual(calls, ['contexto']);
});

test('CP-RF05 dispositivo sin dueño actualiza conexión y descarta la lectura', async () => {
  reset({ deviceContext: { activo: true, cliente_id: null, reclamado_en: null } });
  await procesarMensaje(fakeIo(), 'ecotrack/DEV-A/lecturas', Buffer.from(JSON.stringify(validPayload)), fixedReception);
  assert.equal(calls[0], 'contexto');
  assert.deepEqual(calls[1], { type: 'conexion', codigo: 'DEV-A', timestamp: fixedReception });
  assert.equal(calls.some(call => call.type === 'guardar'), false);
});

test('CP-RF05 extrae el código del dispositivo del tópico y persiste antes de evaluar alertas', async () => {
  reset({ threshold: { umbral_min: 10, umbral_max: 15, notificaciones_activas: true } });
  const io = fakeIo();
  await procesarMensaje(io, 'ecotrack/DEV-A/lecturas', Buffer.from(JSON.stringify(validPayload)), fixedReception);

  const connectionIndex = calls.findIndex(call => call.type === 'conexion');
  const saveIndex = calls.findIndex(call => call.type === 'guardar');
  const thresholdIndex = calls.findIndex(call => call === 'umbral');
  const alertIndex = calls.findIndex(call => call.type === 'alerta');

  assert.equal(calls[connectionIndex].codigo, 'DEV-A');
  assert.ok(connectionIndex < saveIndex);
  assert.ok(saveIndex < thresholdIndex);
  assert.ok(thresholdIndex < alertIndex);
  assert.equal(calls[saveIndex].payload.dispositivoCodigo, 'DEV-A');
  assert.equal(calls[saveIndex].payload.timestamp, fixedReception);
});

test('CP-RF05 lectura válida actualiza ultima_conexion con la hora recibida', async () => {
  reset();
  await procesarMensaje(fakeIo(), 'ecotrack/DEV-A/lecturas', Buffer.from(JSON.stringify(validPayload)), fixedReception);
  const connection = calls.find(call => call.type === 'conexion');
  assert.deepEqual(connection, { type: 'conexion', codigo: 'DEV-A', timestamp: fixedReception });
});
