const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');

process.env.TELEGRAM_BOT_TOKEN = '';
process.env.TELEGRAM_BOT_USERNAME = '';

const poolPath = path.resolve(__dirname, '../config/db.js');
const servicePath = path.resolve(__dirname, '../services/telegram.service.js');
let resultRows = [];
const queries = [];

require.cache[poolPath] = {
  id: poolPath,
  filename: poolPath,
  loaded: true,
  exports: {
    async query(sql, params) {
      queries.push({ sql, params });
      return { rows: resultRows, rowCount: resultRows.length };
    },
  },
};

function cargarServicio() {
  delete require.cache[servicePath];
  return require('../services/telegram.service');
}

test('CP-RF09 GET configuración expone solo el vencimiento pendiente, nunca el token o chat', async () => {
  resultRows = [{
    chat_id: null,
    activo: false,
    vinculacion_expira_en: new Date('2026-12-07T12:10:00.000Z'),
  }];
  queries.length = 0;

  const config = await cargarServicio().obtenerConfiguracion(42);

  assert.equal(config.vinculado, false);
  assert.equal(config.activo, false);
  assert.equal(config.vinculacionExpiraEn, '2026-12-07T12:10:00.000Z');
  assert.match(queries[0].sql, /token_vinculacion_hash IS NOT NULL/);
  assert.match(queries[0].sql, /token_vinculacion_expira > NOW\(\)/);
  assert.deepEqual(queries[0].params, [42]);
  assert.doesNotMatch(JSON.stringify(config), /chat_id|token|hash|private-id/);
});

test('CP-RF09 GET configuración omite expiración cuando el chat está vinculado', async () => {
  resultRows = [{
    chat_id: 'private-id-placeholder',
    activo: true,
    vinculacion_expira_en: null,
  }];

  const config = await cargarServicio().obtenerConfiguracion(42);

  assert.equal(config.vinculado, true);
  assert.equal(config.activo, true);
  assert.equal(config.vinculacionExpiraEn, null);
  assert.doesNotMatch(JSON.stringify(config), /private-id-placeholder/);
});
