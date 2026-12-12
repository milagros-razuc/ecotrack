const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Pool } = require('pg');
const jwt = require('jsonwebtoken');
const { withTemporaryDatabase } = require('./realtime.test-support');
const { runMigrations } = require('../../scripts/run-migrations');
const handleMcpConnect = require('../middleware/mcpConnectHandler');

const TEST_JWT_SECRET = 'ecotrack-mcp-test-jwt-secret';
const BACKEND_SOURCE = path.resolve(__dirname, '..');
const DEFAULT_MCP_TEST_DATABASE_PORT = '5434';
const ALLOWED_MCP_TEST_DATABASE_PORTS = ['5433', '5434'];

function databaseEnvironment(database) {
  return {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    NODE_ENV: 'test',
    DB_HOST: database.host,
    DB_PORT: database.port,
    DB_USER: database.user,
    DB_PASS: database.password,
    DB_NAME: database.database,
    JWT_SECRET: TEST_JWT_SECRET,
    MCP_ALLOWED_HOSTS: '127.0.0.1',
  };
}

function clearBackendSourceModules() {
  for (const modulePath of Object.keys(require.cache)) {
    if (modulePath.startsWith(`${BACKEND_SOURCE}${path.sep}`)) {
      delete require.cache[modulePath];
    }
  }
}

function expectedMcpTestDatabasePort() {
  const port = process.env.MCP_TEST_DATABASE_PORT || DEFAULT_MCP_TEST_DATABASE_PORT;
  assert.ok(
    ALLOWED_MCP_TEST_DATABASE_PORTS.includes(port),
    'MCP_TEST_DATABASE_PORT debe ser 5433 o 5434; el puerto 5432 no está permitido',
  );
  return port;
}

function assertTestDatabasePort(connectionString = process.env.TEST_DATABASE_URL) {
  assert.ok(connectionString, 'Configure TEST_DATABASE_URL desde .env.test');
  const url = new URL(connectionString);
  const expectedPort = expectedMcpTestDatabasePort();
  assert.equal(
    url.port || '5432',
    expectedPort,
    `Las pruebas MCP requieren PostgreSQL de pruebas en el puerto ${expectedPort}`,
  );
}

async function initializeSchema(database) {
  const expectedPort = expectedMcpTestDatabasePort();
  assert.equal(
    String(database.port),
    expectedPort,
    `Las pruebas MCP requieren PostgreSQL de pruebas en el puerto ${expectedPort}`,
  );

  const migration = spawnSync(
    process.execPath,
    ['-e', "const pool = require('./src/config/db'); require('./src/config/migrate')().then(() => pool.end()).catch(async (error) => { console.error(error.message); await pool.end(); process.exitCode = 1; })"],
    {
      cwd: path.resolve(__dirname, '../..'),
      env: databaseEnvironment(database),
      encoding: 'utf8',
    },
  );
  assert.equal(migration.status, 0, migration.stderr);

  const pool = new Pool(database);
  try {
    await runMigrations(pool);
    return pool;
  } catch (error) {
    await pool.end();
    throw error;
  }
}

async function withMcpTestDatabase(callback) {
  assertTestDatabasePort();
  return withTemporaryDatabase(async (database) => {
    const pool = await initializeSchema(database);
    try {
      return await callback({ database, pool });
    } finally {
      await pool.end();
    }
  });
}

async function withMcpApi(callback) {
  return withMcpTestDatabase(async ({ database, pool }) => {
    const environment = databaseEnvironment(database);
    const previousEnvironment = {};
    for (const key of Object.keys(environment)) {
      previousEnvironment[key] = process.env[key];
      process.env[key] = environment[key];
    }

    clearBackendSourceModules();
    let applicationPool;
    let server;
    try {
      const app = require('../app');
      applicationPool = require('../config/db');
      server = http.createServer(app);
      server.on('connect', handleMcpConnect);
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });

      const address = server.address();
      await callback({
        pool,
        baseUrl: `http://127.0.0.1:${address.port}`,
        sessionToken: (userId) => jwt.sign({ sub: userId, tv: 1 }, TEST_JWT_SECRET),
      });
    } finally {
      if (server) {
        await new Promise((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
      }
      if (applicationPool) await applicationPool.end();
      clearBackendSourceModules();
      for (const [key, value] of Object.entries(previousEnvironment)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
}

async function createUser(pool, role = 'comun', existingClienteId = null) {
  const suffix = `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
  let clienteId = existingClienteId;
  if (clienteId === null) {
    const { rows: clients } = await pool.query(
      'INSERT INTO clientes (nombre) VALUES ($1) RETURNING id',
      [`mcp-client-${suffix}`],
    );
    clienteId = clients[0].id;
  }
  const { rows: users } = await pool.query(
    `INSERT INTO usuarios (username, password_hash, nombre, rol, cliente_id, token_version)
     VALUES ($1, 'test-only-password-hash', $2, $3, $4, 1)
     RETURNING id, username, rol, cliente_id`,
    [`mcp-user-${suffix}`, `MCP ${role}`, role, clienteId],
  );
  return users[0];
}

function requestJson(baseUrl, method, route, token, body, extraHeaders = {}) {
  const target = new URL(route, baseUrl);
  const serializedBody = body === undefined ? null : JSON.stringify(body);

  return new Promise((resolve, reject) => {
    const request = http.request(target, {
      method,
      headers: {
        authorization: token,
        ...(serializedBody === null ? {} : {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(serializedBody),
        }),
        ...extraHeaders,
      },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        let responseBody = null;
        if (rawBody.length > 0) {
          try {
            const contentType = response.headers['content-type'] || '';
            if (contentType.includes('text/event-stream')) {
              const messages = rawBody
                .split(/\r?\n/)
                .filter((line) => line.startsWith('data: '))
                .map((line) => JSON.parse(line.slice(6)));
              responseBody = messages[messages.length - 1] || null;
            } else {
              responseBody = JSON.parse(rawBody);
            }
          } catch (error) {
            reject(error);
            return;
          }
        }
        resolve({ status: response.statusCode, body: responseBody });
      });
    });

    request.on('error', reject);
    if (serializedBody !== null) request.write(serializedBody);
    request.end();
  });
}

module.exports = {
  TEST_JWT_SECRET,
  assertTestDatabasePort,
  withMcpTestDatabase,
  withMcpApi,
  createUser,
  requestJson,
};
