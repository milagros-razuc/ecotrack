const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');

process.env.TELEGRAM_BOT_TOKEN = 'test-token-placeholder';

const poolPath = path.resolve(__dirname, '../config/db.js');
const servicePath = path.resolve(__dirname, '../services/telegram.service.js');
let destinatarios = [];
let consultas = 0;

require.cache[poolPath] = {
  id: poolPath,
  filename: poolPath,
  loaded: true,
  exports: {
    async query() {
      consultas += 1;
      return { rows: destinatarios };
    },
  },
};

function cargarServicio() {
  delete require.cache[servicePath];
  return require('../services/telegram.service');
}

function capturarLogs(callback) {
  const logs = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args) => logs.push(args.join(' '));
  console.error = (...args) => logs.push(args.join(' '));
  return Promise.resolve()
    .then(callback)
    .then(() => logs.join('\n'))
    .finally(() => {
      console.log = originalLog;
      console.error = originalError;
    });
}

test('CP-RF09 omite Telegram sin destinatarios activos y registra el motivo', async () => {
  destinatarios = [];
  consultas = 0;
  global.fetch = async () => {
    throw new Error('No debe consultar Telegram');
  };

  const logs = await capturarLogs(() => cargarServicio().enviarACliente(10, 'mensaje de prueba'));

  assert.equal(consultas, 1);
  assert.match(logs, /Telegram: envío omitido \(motivo: sin destinatarios activos\)/);
});

test('CP-RF09 omite Telegram no configurado sin intentar una petición', async () => {
  process.env.TELEGRAM_BOT_TOKEN = '';
  destinatarios = [];
  consultas = 0;
  let llamadasFetch = 0;
  global.fetch = async () => {
    llamadasFetch += 1;
    throw new Error('No debe consultar Telegram');
  };

  const logs = await capturarLogs(() => cargarServicio().enviarACliente(10, 'mensaje de prueba'));

  assert.equal(consultas, 0);
  assert.equal(llamadasFetch, 0);
  assert.match(logs, /Telegram: envío omitido \(motivo: Telegram no configurado\)/);
  process.env.TELEGRAM_BOT_TOKEN = 'test-token-placeholder';
});

test('CP-RF09 registra intento y éxito sin exponer token, chat_id ni contenido', async () => {
  const chatIdDePrueba = 'private-chat-id-placeholder';
  destinatarios = [{ chat_id: chatIdDePrueba }];
  global.fetch = async () => ({
    ok: true,
    status: 200,
    async json() {
      return { ok: true, result: {} };
    },
  });

  const logs = await capturarLogs(() =>
    cargarServicio().enviarACliente(10, 'contenido privado de la alerta')
  );

  assert.match(logs, /Telegram: envío intentado/);
  assert.match(logs, /Telegram: enviado correctamente/);
  assert.doesNotMatch(logs, /test-token-placeholder|private-chat-id-placeholder|contenido privado/);
});

test('CP-RF09 registra fallo con código después de reintentar sin exponer datos del chat', async () => {
  const chatIdDePrueba = 'failed-chat-id-placeholder';
  let llamadasFetch = 0;
  destinatarios = [{ chat_id: chatIdDePrueba }];
  global.fetch = async () => {
    llamadasFetch += 1;
    return {
      ok: false,
      status: 429,
      async json() {
        return { ok: false, error_code: 429 };
      },
    };
  };

  const logs = await capturarLogs(() =>
    cargarServicio().enviarACliente(10, 'contenido privado de la alerta')
  );

  assert.equal(llamadasFetch, 2);
  assert.match(logs, /Telegram: envío intentado/);
  assert.match(logs, /Telegram: fallo de envío \(código 429\)/);
  assert.doesNotMatch(logs, /test-token-placeholder|failed-chat-id-placeholder|contenido privado/);
});

test('CP-RF09 registra la falta de contexto de cliente como omisión', async () => {
  consultas = 0;
  const logs = await capturarLogs(() => cargarServicio().enviarACliente(null, 'mensaje'));

  assert.equal(consultas, 0);
  assert.match(logs, /Telegram: envío omitido \(motivo: cliente no disponible\)/);
});
