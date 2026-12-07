const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');

process.env.TELEGRAM_BOT_TOKEN = 'test-token-placeholder';

const poolPath = path.resolve(__dirname, '../config/db.js');
const servicePath = path.resolve(__dirname, '../services/telegram.service.js');
let destinatarios = [];
let consultas = 0;
const consultasDestinatarios = [];

require.cache[poolPath] = {
  id: poolPath,
  filename: poolPath,
  loaded: true,
  exports: {
    async query(sql, params) {
      consultas += 1;
      consultasDestinatarios.push({ sql, params });
      return {
        rows: destinatarios.filter((destinatario) =>
          destinatario.cliente_id === params[0] && destinatario.activo === true
        ),
      };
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

function respuestaTelegram(result = {}) {
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true, result };
      },
    };
}

async function iniciarBotDePrueba(service, enviarMensaje) {
    const fetchOriginal = global.fetch;
    let resolverActualizaciones;
    let marcarActualizacionesIniciadas;
    const actualizacionesIniciadas = new Promise((resolve) => {
      marcarActualizacionesIniciadas = resolve;
    });
    global.fetch = async (url, options) => {
      if (url.endsWith('/getWebhookInfo')) {
        return respuestaTelegram({ url: '' });
      }
      if (url.endsWith('/getMe')) {
        return respuestaTelegram({ username: 'ecotrack_test_bot' });
      }
      if (url.endsWith('/getUpdates')) {
        marcarActualizacionesIniciadas();
        return new Promise((resolve) => {
          resolverActualizaciones = () => resolve(respuestaTelegram([]));
        });
      }
      return enviarMensaje(url, options);
    };
    const detener = await service.iniciarRecepcion();
    await actualizacionesIniciadas;

    return async () => {
      detener();
      resolverActualizaciones();
      await new Promise((resolve) => setImmediate(resolve));
      global.fetch = fetchOriginal;
    };
}

test('CP-RF09 omite Telegram sin destinatarios activos y registra el motivo', async () => {
  destinatarios = [];
  consultas = 0;
  consultasDestinatarios.length = 0;
    const service = cargarServicio();
    const cerrarBot = await iniciarBotDePrueba(service, async () => {
    throw new Error('No debe consultar Telegram');
    });
    try {
      const logs = await capturarLogs(() => service.enviarACliente(10, 'mensaje de prueba'));

      assert.equal(consultas, 1);
      assert.match(consultasDestinatarios[0].sql, /tv\.activo = TRUE/);
      assert.match(logs, /Telegram: envío omitido \(motivo: sin destinatarios activos\)/);
    } finally {
      await cerrarBot();
    }
});

test('CP-RF09 omite Telegram no configurado sin intentar una petición', async () => {
  process.env.TELEGRAM_BOT_TOKEN = '';
  destinatarios = [];
  consultas = 0;
  consultasDestinatarios.length = 0;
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

test('CP-RF09 omite Telegram si el bot todavía no se inicializó', async () => {
  destinatarios = [{ cliente_id: 10, activo: true, chat_id: 'private-chat-id-placeholder' }];
  consultas = 0;
  consultasDestinatarios.length = 0;
  let llamadasFetch = 0;
  global.fetch = async () => {
    llamadasFetch += 1;
    throw new Error('No debe intentar enviar sin bot inicializado');
  };

  const logs = await capturarLogs(() =>
    cargarServicio().enviarACliente(10, 'contenido privado')
  );

  assert.equal(consultas, 0);
  assert.equal(llamadasFetch, 0);
  assert.match(logs, /Telegram: envío omitido \(motivo: bot no inicializado\)/);
  assert.doesNotMatch(logs, /private-chat-id-placeholder|contenido privado/);
});

test('CP-RF09 registra el intento con cantidad y éxito sin exponer secretos', async () => {
  const chatIdDePrueba = 'private-chat-id-placeholder';
  destinatarios = [
    { cliente_id: 10, activo: true, chat_id: chatIdDePrueba },
    { cliente_id: 10, activo: true, chat_id: 'second-private-chat-id-placeholder' },
  ];
  consultasDestinatarios.length = 0;
  let envios = 0;
  const service = cargarServicio();
  const cerrarBot = await iniciarBotDePrueba(service, async () => {
    envios += 1;
    return respuestaTelegram({});
  });
  try {
    const logs = await capturarLogs(() =>
      service.enviarACliente(10, 'contenido privado de la alerta')
    );

    assert.equal(envios, 2);
    assert.match(consultasDestinatarios[0].sql, /u\.cliente_id = \$1/);
    assert.deepEqual(consultasDestinatarios[0].params, [10]);
    assert.match(logs, /Telegram: envío intentado \(destinatarios: 2\)/);
    assert.match(logs, /Telegram: enviado correctamente/);
    assert.doesNotMatch(
      logs,
      /test-token-placeholder|private-chat-id-placeholder|second-private-chat-id-placeholder|contenido privado/,
    );
  } finally {
    await cerrarBot();
  }
});

test('CP-RF09 registra fallo con código después de reintentar sin exponer datos del chat', async () => {
  const chatIdDePrueba = 'failed-chat-id-placeholder';
  let llamadasFetch = 0;
  destinatarios = [{ cliente_id: 10, activo: true, chat_id: chatIdDePrueba }];
  consultasDestinatarios.length = 0;
  const service = cargarServicio();
  const cerrarBot = await iniciarBotDePrueba(service, async () => {
    llamadasFetch += 1;
    return {
      ok: false,
      status: 429,
      async json() {
        return { ok: false, error_code: 429 };
      },
    };
  });
  try {
    const logs = await capturarLogs(() =>
      service.enviarACliente(10, 'contenido privado de la alerta')
    );

    assert.equal(llamadasFetch, 2);
    assert.match(logs, /Telegram: envío intentado \(destinatarios: 1\)/);
    assert.match(logs, /Telegram: fallo de envío \(código 429\)/);
    assert.doesNotMatch(logs, /test-token-placeholder|failed-chat-id-placeholder|contenido privado/);
  } finally {
    await cerrarBot();
  }
});

test('CP-RF09 CP-RF18 no envía a usuarios de otro cliente', async () => {
  destinatarios = [
    { cliente_id: 20, activo: true, chat_id: 'other-tenant-chat-placeholder' },
  ];
  consultas = 0;
  consultasDestinatarios.length = 0;
  const service = cargarServicio();
  const cerrarBot = await iniciarBotDePrueba(service, async () => {
    throw new Error('No debe enviar a otro cliente');
  });
  try {
    const logs = await capturarLogs(() => service.enviarACliente(10, 'mensaje de prueba'));

    assert.equal(consultas, 1);
    assert.equal(consultasDestinatarios[0].params[0], 10);
    assert.match(logs, /Telegram: envío omitido \(motivo: sin destinatarios activos\)/);
    assert.doesNotMatch(logs, /other-tenant-chat-placeholder/);
  } finally {
    await cerrarBot();
  }
});

test('CP-RF09 no envía a usuarios con la preferencia Telegram pausada', async () => {
  destinatarios = [
    { cliente_id: 10, activo: false, chat_id: 'paused-chat-placeholder' },
  ];
  consultas = 0;
  consultasDestinatarios.length = 0;
  const service = cargarServicio();
  const cerrarBot = await iniciarBotDePrueba(service, async () => {
    throw new Error('No debe enviar a la preferencia pausada');
  });
  try {
    const logs = await capturarLogs(() => service.enviarACliente(10, 'mensaje de prueba'));

    assert.equal(consultas, 1);
    assert.match(consultasDestinatarios[0].sql, /tv\.activo = TRUE/);
    assert.match(logs, /Telegram: envío omitido \(motivo: sin destinatarios activos\)/);
    assert.doesNotMatch(logs, /paused-chat-placeholder/);
  } finally {
    await cerrarBot();
  }
});

test('CP-RF09 registra la falta de contexto de cliente como omisión', async () => {
  consultas = 0;
  const logs = await capturarLogs(() => cargarServicio().enviarACliente(null, 'mensaje'));

  assert.equal(consultas, 0);
  assert.match(logs, /Telegram: envío omitido \(motivo: cliente no disponible\)/);
});
