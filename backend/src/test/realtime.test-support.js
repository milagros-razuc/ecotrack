const assert = require('assert');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const path = require('path');
const { Pool } = require('pg');

const TEST_JWT_SECRET = 'ecotrack-test-jwt-secret';

function testDatabaseConfig(connectionString = process.env.TEST_DATABASE_URL, options = {}) {
  if (!connectionString) {
    throw new Error('TEST_DATABASE_URL es obligatorio y debe apuntar a una base PostgreSQL de pruebas separada');
  }

  let testUrl;
  try {
    testUrl = new URL(connectionString);
  } catch (err) {
    throw new Error('TEST_DATABASE_URL debe ser una URL PostgreSQL valida');
  }

  const developmentUrl = Object.prototype.hasOwnProperty.call(options, 'developmentUrl')
    ? options.developmentUrl
    : process.env.DATABASE_URL;
  const developmentDatabase = Object.prototype.hasOwnProperty.call(options, 'developmentDatabase')
    ? options.developmentDatabase
    : process.env.DB_NAME;
  const testDatabase = decodeURIComponent(testUrl.pathname.slice(1));
  if (!testDatabase.startsWith('hardening_') && !testDatabase.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL debe apuntar a una base hardening_* o *_test');
  }
  if (connectionString === developmentUrl || testDatabase === developmentDatabase) {
    throw new Error('TEST_DATABASE_URL debe apuntar a una base distinta de la base de desarrollo');
  }

  return { connectionString, testUrl, testDatabase };
}

function quoteIdentifier(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}

async function withTemporaryDatabase(callback) {
  const source = testDatabaseConfig();
  const database = `hardening_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
  const adminPool = new Pool({
    host: source.testUrl.hostname,
    port: source.testUrl.port || '5432',
    user: decodeURIComponent(source.testUrl.username),
    password: decodeURIComponent(source.testUrl.password),
    database: source.testDatabase,
  });

  await adminPool.query(`CREATE DATABASE ${quoteIdentifier(database)}`);
  await adminPool.end();

  try {
    return await callback({
      database,
      host: source.testUrl.hostname,
      port: source.testUrl.port || '5432',
      user: decodeURIComponent(source.testUrl.username),
      password: decodeURIComponent(source.testUrl.password),
    });
  } finally {
    const cleanupPool = new Pool({
      host: source.testUrl.hostname,
      port: source.testUrl.port || '5432',
      user: decodeURIComponent(source.testUrl.username),
      password: decodeURIComponent(source.testUrl.password),
      database: source.testDatabase,
    });
    try {
      await cleanupPool.query(
        'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
        [database]
      );
      await cleanupPool.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(database)}`);
    } finally {
      await cleanupPool.end();
    }
  }
}

async function seedDatabase(pool) {
  const suffix = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const clientAName = `realtime_a_${suffix}`;
  const clientBName = `realtime_b_${suffix}`;
  const userAName = `realtime_user_a_${suffix}`;
  const userBName = `realtime_user_b_${suffix}`;
  const deviceA = `REALTIME-A-${suffix}`;
  const deviceB = `REALTIME-B-${suffix}`;
  const deviceUnassigned = `REALTIME-NULL-${suffix}`;

  const { rows: clients } = await pool.query(
    'INSERT INTO clientes (nombre) VALUES ($1), ($2) RETURNING id, nombre',
    [clientAName, clientBName]
  );
  const clientA = clients.find((client) => client.nombre === clientAName);
  const clientB = clients.find((client) => client.nombre === clientBName);

  const { rows: users } = await pool.query(
        `INSERT INTO usuarios (username, password_hash, nombre, rol, cliente_id, token_version)
     VALUES ($1, $2, 'Realtime A', 'admin', $3, 1),
               ($4, $2, 'Realtime B', 'admin', $5, 1)
     RETURNING id, username, cliente_id, token_version`,
            [userAName, 'fixture-password-hash', clientA.id, userBName, clientB.id]
  );

  await pool.query(
    `INSERT INTO dispositivos (codigo, nombre, ubicacion, activo, cliente_id)
     VALUES ($1, $1, 'Test A', true, $2),
            ($3, $3, 'Test B', true, $4),
            ($5, $5, 'Sin asignar', true, NULL)`,
    [deviceA, clientA.id, deviceB, clientB.id, deviceUnassigned]
  );

  return {
    clients: { a: clientA, b: clientB },
    users: {
      a: users.find((user) => user.username === userAName),
      b: users.find((user) => user.username === userBName),
    },
    devices: { a: deviceA, b: deviceB, unassigned: deviceUnassigned },
  };
}

async function cleanupDatabase(pool, seed) {
  const deviceCodes = [seed.devices.a, seed.devices.b, seed.devices.unassigned];
  await pool.query('DELETE FROM lecturas WHERE dispositivo_codigo = ANY($1::text[])', [deviceCodes]);
  // Las acciones se eliminan por ON DELETE CASCADE al borrar la alerta.
  await pool.query('DELETE FROM alertas WHERE dispositivo_codigo = ANY($1::text[])', [deviceCodes]);
  await pool.query('DELETE FROM umbrales WHERE dispositivo_codigo = ANY($1::text[])', [deviceCodes]);
  await pool.query('DELETE FROM dispositivos WHERE codigo = ANY($1::text[])', [deviceCodes]);
  await pool.query('DELETE FROM usuarios WHERE id = ANY($1::int[])', [[seed.users.a.id, seed.users.b.id]]);
  await pool.query('DELETE FROM auditoria WHERE cliente_id = ANY($1::int[])', [
    [seed.clients.a.id, seed.clients.b.id],
  ]);
  await pool.query('DELETE FROM clientes WHERE id = ANY($1::int[])', [[seed.clients.a.id, seed.clients.b.id]]);
}

function signToken(user, options = {}) {
  return jwt.sign(
    {
      sub: user.id,
      username: user.username,
      rol: 'admin',
      clienteId: user.cliente_id,
      tv: user.token_version,
    },
    TEST_JWT_SECRET,
    options
  );
}

async function createRealtimeFixture() {
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  const database = testDatabaseConfig();
  process.env.DB_HOST = database.testUrl.hostname;
  process.env.DB_PORT = database.testUrl.port || '5432';
  process.env.DB_NAME = database.testDatabase;
  process.env.DB_USER = decodeURIComponent(database.testUrl.username);
  process.env.DB_PASS = decodeURIComponent(database.testUrl.password);

  const appPath = path.resolve(__dirname, '../app.js');
  const indexPath = path.resolve(__dirname, '../../index.js');
  const dbPath = path.resolve(__dirname, '../config/db.js');
  const auditoriaPath = path.resolve(__dirname, '../services/auditoria.service.js');
  const dispositivosPath = path.resolve(__dirname, '../services/dispositivos.service.js');
  const shadowPath = path.resolve(__dirname, '../services/deviceShadow.service.js');
  const deviceOtaPath = path.resolve(__dirname, '../services/deviceOta.service.js');
  const mqttPath = path.resolve(__dirname, '../mqtt/client.js');
  const authPath = path.resolve(__dirname, '../middleware/auth.js');
  const dispositivosRoutePath = path.resolve(__dirname, '../routes/dispositivos.js');
  const firmwareRoutePath = path.resolve(__dirname, '../routes/firmware.js');
  const firmwareDeviceRoutePath = path.resolve(__dirname, '../routes/firmware-device.js');
  const deviceOtaClaimLimiterPath = path.resolve(
    __dirname,
    '../middleware/deviceOtaClaimLimiter.js',
  );
  for (const modulePath of [
    appPath,
    indexPath,
    dbPath,
    auditoriaPath,
    dispositivosPath,
    shadowPath,
    deviceOtaPath,
    mqttPath,
    authPath,
    dispositivosRoutePath,
    firmwareRoutePath,
    firmwareDeviceRoutePath,
    deviceOtaClaimLimiterPath,
  ]) {
    delete require.cache[modulePath];
  }

  const pool = new Pool({ connectionString: database.connectionString });
  const { iniciar } = require('../../index');
  const { procesarMensaje } = require('../mqtt/client');
  const instance = await iniciar({ port: 0, inicializarBase: true, iniciarMqtt: false });
  await pool.query(fs.readFileSync(
    path.resolve(__dirname, '../../migrations/018_audit_actor.sql'),
    'utf8',
  ));
  await pool.query(fs.readFileSync(
    path.resolve(__dirname, '../../migrations/020_client_admin.sql'),
    'utf8',
  ));
  await pool.query(fs.readFileSync(
    path.resolve(__dirname, '../../migrations/024_device_ota.sql'),
    'utf8',
  ));
  await pool.query(fs.readFileSync(
    path.resolve(__dirname, '../../migrations/030_mcp_credentials.sql'),
    'utf8',
  ));
  const seed = await seedDatabase(pool);

  async function close() {
    try {
      await cleanupDatabase(pool, seed);
    } finally {
      await new Promise((resolve) => instance.io.close(resolve));
      await require('../config/db').end();
      await pool.end();
    }
  }

  return {
    ...instance,
    pool,
    seed,
    signToken,
    procesarMensaje: (topic, payload) => procesarMensaje(instance.io, topic, payload),
    close,
  };
}

function assertUnclaimedDevice(device, expectedHash = null) {
  assert.strictEqual(device.cliente_id, null);
  assert.strictEqual(device.activo, false);
  assert.strictEqual(device.reclamado_en, null);
  assert.strictEqual(device.nombre, null);
  assert.strictEqual(device.ubicacion, null);
  assert.strictEqual(device.token_reclamo_hash, expectedHash);
}

function assertClaimedDevice(device, expectedClientId) {
  assert.strictEqual(device.cliente_id, expectedClientId);
  assert.strictEqual(device.activo, true);
  assert.ok(device.reclamado_en);
  assert.ok(device.token_reclamo_hash === null);
}

async function assertNoThresholds(pool, deviceCode) {
  const { rows } = await pool.query(
    'SELECT 1 FROM umbrales WHERE dispositivo_codigo = $1 LIMIT 1',
    [deviceCode]
  );
  assert.strictEqual(rows.length, 0);
}

module.exports = {
  createRealtimeFixture,
  testDatabaseConfig,
  signToken,
  TEST_JWT_SECRET,
  withTemporaryDatabase,
  assertUnclaimedDevice,
  assertClaimedDevice,
  assertNoThresholds,
};
