const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { promisify } = require('node:util');
const { Pool } = require('pg');

const {
  otaDesiredSchema,
  otaReportedSchema,
} = require('../schemas');
const { withTemporaryMigrationDatabase } = require('./platform-panel.test-support');
const execFileAsync = promisify(execFile);

test('migración OTA define releases, estado e historial sin URLs ni secretos claros', () => {
  const migrationPath = path.resolve(__dirname, '../../migrations/024_device_ota.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS firmware_release/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS device_ota/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS device_ota_history/i);
  assert.match(sql, /download_token_hash CHAR\(64\)/i);
  assert.doesNotMatch(sql, /DROP TABLE/i);
  assert.doesNotMatch(sql, /deviceSecret|factory_secret|token\s+TEXT/i);
  assert.match(sql, /COMMIT;/i);
});

test('esquemas OTA rechazan URL y validan firmware, SHA-256 y tamaño', () => {
  const desired = otaDesiredSchema.safeParse({
    type: 'firmware_update',
    version: 3,
    firmware: '1.2.0',
    sha256: 'a'.repeat(64),
    size: 1190000,
  });
  assert.equal(desired.success, true);
  assert.equal(otaDesiredSchema.safeParse({
    ...desired.data,
    url: 'https://example.invalid/firmware.bin',
  }).success, false);
  assert.equal(otaDesiredSchema.safeParse({
    ...desired.data,
    sha256: 'A'.repeat(64),
  }).success, false);
  assert.equal(otaDesiredSchema.safeParse({
    ...desired.data,
    size: 1966081,
  }).success, false);

  assert.equal(otaReportedSchema.safeParse({
    version: 3,
    firmware: '1.2.0',
    running: '1.1.0',
    result: 'failed',
  }).success, false);
  assert.equal(otaReportedSchema.safeParse({
    version: 3,
    firmware: '1.2.0',
    running: '1.1.0',
    result: 'failed',
    reason: 'no_arranco_sano',
  }).success, true);
});

async function loadOtaServiceForDatabase(connectionString) {
  const url = new URL(connectionString);
  const previousEnv = {
    DB_HOST: process.env.DB_HOST,
    DB_PORT: process.env.DB_PORT,
    DB_NAME: process.env.DB_NAME,
    DB_USER: process.env.DB_USER,
    DB_PASS: process.env.DB_PASS,
  };
  process.env.DB_HOST = url.hostname;
  process.env.DB_PORT = url.port || '5432';
  process.env.DB_NAME = decodeURIComponent(url.pathname.slice(1));
  process.env.DB_USER = decodeURIComponent(url.username);
  process.env.DB_PASS = decodeURIComponent(url.password);

  const dbPath = require.resolve('../config/db');
  const servicePath = require.resolve('../services/deviceOta.service');
  delete require.cache[dbPath];
  delete require.cache[servicePath];
  const service = require('../services/deviceOta.service');

  return {
    service,
    restore() {
      require('../config/db').end().catch(() => {});
      delete require.cache[servicePath];
      delete require.cache[dbPath];
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    },
  };
}

async function repetirInicializacion(connectionString) {
  const url = new URL(connectionString);
  const env = {
    ...process.env,
    DB_HOST: url.hostname,
    DB_PORT: url.port || '5432',
    DB_NAME: decodeURIComponent(url.pathname.slice(1)),
    DB_USER: decodeURIComponent(url.username),
    DB_PASS: decodeURIComponent(url.password),
    NODE_ENV: 'production',
    ADMIN_PASS: 'temporary-migration-test-password',
  };
  const script = [
    "const pool = require('./src/config/db');",
    "require('./src/config/migrate')()",
    "  .catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; })",
    "  .finally(() => pool.end());",
  ].join('\n');

  await execFileAsync(process.execPath, ['-e', script], {
    cwd: path.resolve(__dirname, '../..'),
    env,
  });
}

async function createFixtures(pool) {
  const clientA = await pool.query(
    `INSERT INTO clientes (nombre) VALUES ($1) RETURNING id`,
    [`ota_client_a_${Date.now()}`],
  );
  const clientB = await pool.query(
    `INSERT INTO clientes (nombre) VALUES ($1) RETURNING id`,
    [`ota_client_b_${Date.now()}`],
  );
  const clienteA = clientA.rows[0].id;
  const clienteB = clientB.rows[0].id;

  const actor = await pool.query(
    `INSERT INTO usuarios (username, password_hash, nombre, rol, cliente_id)
     VALUES ($1, 'test-only', 'OTA Admin', 'admin', $2) RETURNING id`,
    [`ota-admin-${Date.now()}`, clienteA],
  );
  const usuarioId = actor.rows[0].id;

  await pool.query(
    `INSERT INTO dispositivos (codigo, nombre, activo, cliente_id, firmware_version)
     VALUES
       ('OTA-A', 'OTA A', true, $1, '1.2.0'),
       ('OTA-INACTIVE', 'OTA Inactive', false, $1, '1.2.0'),
       ('OTA-B', 'OTA B', true, $2, '1.2.0')`,
    [clienteA, clienteB],
  );
  await pool.query(
    `INSERT INTO firmware_release
       (version, sha256, size_bytes, file_path, active)
     VALUES ('1.3.0', $1, 1200000, 'firmware/1.3.0.bin', true),
            ('1.2.0', $2, 1190000, 'firmware/1.2.0.bin', true)`,
    ['b'.repeat(64), 'a'.repeat(64)],
  );
  return { clienteA, clienteB, usuarioId };
}

test('el arranque registra OTA, tolera la marca heredada y el runner omite 024', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }
  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    const pool = new Pool({ connectionString });
    try {
      const { rows: tablasIniciales } = await pool.query(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_name IN ('firmware_release', 'device_ota', 'device_ota_history')
        ORDER BY table_name
      `);
      assert.deepEqual(tablasIniciales.map((row) => row.table_name), [
        'device_ota',
        'device_ota_history',
        'firmware_release',
      ]);
      const { rows: ledgerInicial } = await pool.query(
        `SELECT version FROM schema_migrations WHERE version = '024_device_ota'`,
      );
      assert.deepEqual(ledgerInicial, [{ version: '024_device_ota' }]);

      await repetirInicializacion(connectionString);
      await runMigrations();
      await runMigrations();
      await pool.query("DELETE FROM schema_migrations WHERE version = '024_device_ota'");
      await pool.query(
        "INSERT INTO schema_migrations (version) VALUES ('023_device_ota')",
      );
      await repetirInicializacion(connectionString);
      await runMigrations();

      const { rows: tablasFinales } = await pool.query(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_name IN ('firmware_release', 'device_ota', 'device_ota_history')
        ORDER BY table_name
      `);
      assert.deepEqual(tablasFinales.map((row) => row.table_name), [
        'device_ota',
        'device_ota_history',
        'firmware_release',
      ]);
      const { rows: aplicadas } = await pool.query(
        `SELECT version FROM schema_migrations
         WHERE version = ANY($1::text[]) ORDER BY version`,
        [['023_device_ota', '024_device_ota']],
      );
      assert.deepEqual(aplicadas, [
        { version: '023_device_ota' },
        { version: '024_device_ota' },
      ]);
    } finally {
      await pool.end();
    }
  });
});

test('el runner reaplica 024 sobre tablas existentes con ledger 023 previo sin duplicar objetos ni filas', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }
  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
    const pool = new Pool({ connectionString });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("DELETE FROM schema_migrations WHERE version = '024_device_ota'");
      await client.query(
        "INSERT INTO schema_migrations (version) VALUES ('023_device_ota')",
      );
      await client.query(
        `INSERT INTO firmware_release (version, sha256, size_bytes, file_path)
         VALUES ('1.2.3', $1, 10, 'firmware/1.2.3.bin')`,
        ['a'.repeat(64)],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
      await pool.end();
    }

    await runMigrations();

    const verifyPool = new Pool({ connectionString });
    try {
      const { rows: tables } = await verifyPool.query(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_name = ANY($1::text[])
        ORDER BY table_name
      `, [['device_ota', 'device_ota_history', 'firmware_release']]);
      assert.deepEqual(tables.map((row) => row.table_name), [
        'device_ota',
        'device_ota_history',
        'firmware_release',
      ]);

      const { rows: indexes } = await verifyPool.query(`
        SELECT indexname
        FROM pg_indexes
        WHERE schemaname = current_schema()
          AND indexname = ANY($1::text[])
        ORDER BY indexname
      `, [[
        'idx_device_ota_history_cliente_created',
        'idx_device_ota_history_device_created',
        'idx_firmware_release_active_version',
      ]]);
      assert.deepEqual(indexes.map((row) => row.indexname), [
        'idx_device_ota_history_cliente_created',
        'idx_device_ota_history_device_created',
        'idx_firmware_release_active_version',
      ]);

      const { rows: releases } = await verifyPool.query(`
        SELECT version, COUNT(*)::int AS count
        FROM firmware_release
        GROUP BY version
        ORDER BY version
      `);
      assert.deepEqual(releases, [{ version: '1.2.3', count: 1 }]);

      const { rows: applied } = await verifyPool.query(
        `SELECT version FROM schema_migrations
         WHERE version = ANY($1::text[]) ORDER BY version`,
        [['023_device_ota', '024_device_ota']],
      );
      assert.deepEqual(applied, [
        { version: '023_device_ota' },
        { version: '024_device_ota' },
      ]);
    } finally {
      await verifyPool.end();
    }
  });
});

test('solicitud OTA es monotónica, tenant-safe e inactivos son rechazados', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }
  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
    const pool = new Pool({ connectionString });
    const loaded = await loadOtaServiceForDatabase(connectionString);
    try {
      const fixtures = await createFixtures(pool);
      const first = await loaded.service.solicitarOta({
        codigo: 'OTA-A',
        firmware: '1.3.0',
        actorId: fixtures.usuarioId,
        clienteId: fixtures.clienteA,
      });
      assert.equal(first.ok, true);
      assert.equal(first.version, 1);
      assert.equal(first.firmware, '1.3.0');
      assert.equal(first.sha256 === 'b'.repeat(64), true);
      assert.equal(first.size, 1200000);
      assert.equal(first.estado, 'pendiente');

      const inProgress = await loaded.service.solicitarOta({
        codigo: 'OTA-A',
        firmware: '1.3.0',
        actorId: fixtures.usuarioId,
        clienteId: fixtures.clienteA,
      });
      assert.deepEqual(inProgress, { ok: false, reason: 'ota_in_progress' });

      await pool.query(
        `UPDATE device_ota
         SET reported_firmware = '1.3.0',
             reported_result = 'failed',
             reported_version = 1,
             reported_reason = 'descarga_fallida',
             reported_at = NOW(),
             download_token_hash = $2,
             download_token_expires_at = NOW(),
             download_token_used_at = NOW()
         WHERE dispositivo_codigo = $1`,
        ['OTA-A', 'c'.repeat(64)],
      );
      const retryAfterFailure = await loaded.service.solicitarOta({
        codigo: 'OTA-A',
        firmware: '1.3.0',
        actorId: fixtures.usuarioId,
        clienteId: fixtures.clienteA,
      });
      assert.equal(retryAfterFailure.ok, true);
      assert.equal(retryAfterFailure.version, 2);
      const { rows: resetReports } = await pool.query(
        `SELECT reported_firmware, reported_result, reported_version,
                reported_reason, reported_at, download_token_hash,
                download_token_expires_at, download_token_used_at
         FROM device_ota WHERE dispositivo_codigo = 'OTA-A'`,
      );
      assert.deepEqual(resetReports[0], {
        reported_firmware: null,
        reported_result: null,
        reported_version: null,
        reported_reason: null,
        reported_at: null,
        download_token_hash: null,
        download_token_expires_at: null,
        download_token_used_at: null,
      });

      const inactive = await loaded.service.solicitarOta({
        codigo: 'OTA-INACTIVE',
        firmware: '1.3.0',
        actorId: fixtures.usuarioId,
        clienteId: fixtures.clienteA,
      });
      assert.deepEqual(inactive, { ok: false, reason: 'inactive' });

      const otherClient = await loaded.service.solicitarOta({
        codigo: 'OTA-B',
        firmware: '1.3.0',
        actorId: fixtures.usuarioId,
        clienteId: fixtures.clienteA,
      });
      assert.deepEqual(otherClient, { ok: false, reason: 'not_found' });
    } finally {
      loaded.restore();
      await pool.end();
    }
  });
});

test('reportes duplicados y versiones viejas son idempotentes', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }
  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
    const pool = new Pool({ connectionString });
    const loaded = await loadOtaServiceForDatabase(connectionString);
    try {
      const fixtures = await createFixtures(pool);
      await loaded.service.solicitarOta({
        codigo: 'OTA-A',
        firmware: '1.3.0',
        actorId: fixtures.usuarioId,
        clienteId: fixtures.clienteA,
      });

      const report = {
        version: 1,
        firmware: '1.3.0',
        running: '1.2.0',
        result: 'downloading',
      };
      assert.deepEqual(
        await loaded.service.procesarReporte({
          codigo: 'OTA-A',
          clienteId: fixtures.clienteA,
          report,
        }),
        { result: 'downloading', version: 1, firmware: '1.3.0' },
      );
      assert.deepEqual(
        await loaded.service.procesarReporte({
          codigo: 'OTA-A',
          clienteId: fixtures.clienteA,
          report,
        }),
        { ignored: true, reason: 'duplicate' },
      );
      assert.deepEqual(
        await loaded.service.procesarReporte({
          codigo: 'OTA-A',
          clienteId: fixtures.clienteA,
          report: { ...report, version: 0 },
        }),
        { ignored: true, reason: 'invalid_report' },
      );
      await pool.query(
        `UPDATE device_ota
         SET desired_version = 2
         WHERE dispositivo_codigo = 'OTA-A'`,
      );
      assert.deepEqual(
        await loaded.service.procesarReporte({
          codigo: 'OTA-A',
          clienteId: fixtures.clienteA,
          report,
        }),
        { ignored: true, reason: 'stale_version' },
      );
      assert.deepEqual(
        await loaded.service.procesarReporte({
          codigo: 'OTA-A',
          clienteId: fixtures.clienteB,
          report,
        }),
        null,
      );
    } finally {
      loaded.restore();
      await pool.end();
    }
  });
});

test('un reporte reciente saca la OTA de sin_respuesta y la devuelve a descargando', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }
  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
    const pool = new Pool({ connectionString });
    const loaded = await loadOtaServiceForDatabase(connectionString);
    try {
      const fixtures = await createFixtures(pool);
      await loaded.service.solicitarOta({
        codigo: 'OTA-A',
        firmware: '1.3.0',
        actorId: fixtures.usuarioId,
        clienteId: fixtures.clienteA,
      });
      await pool.query(
        `UPDATE device_ota
         SET desired_updated_at = NOW() - INTERVAL '20 minutes'
         WHERE dispositivo_codigo = 'OTA-A'`,
      );
      assert.equal((await loaded.service.obtener('OTA-A', fixtures.clienteA)).state, 'sin_respuesta');

      assert.deepEqual(
        await loaded.service.procesarReporte({
          codigo: 'OTA-A',
          clienteId: fixtures.clienteA,
          report: {
            version: 1,
            firmware: '1.3.0',
            running: '1.2.0',
            result: 'downloading',
          },
        }),
        { result: 'downloading', version: 1, firmware: '1.3.0' },
      );
      assert.equal((await loaded.service.obtener('OTA-A', fixtures.clienteA)).state, 'descargando');
    } finally {
      loaded.restore();
      await pool.end();
    }
  });
});

test('dos solicitudes concurrentes dejan una sola OTA vigente', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }
  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
    const pool = new Pool({ connectionString });
    const loaded = await loadOtaServiceForDatabase(connectionString);
    try {
      const fixtures = await createFixtures(pool);
      const results = await Promise.all([
        loaded.service.solicitarOta({
          codigo: 'OTA-A',
          firmware: '1.3.0',
          actorId: fixtures.usuarioId,
          clienteId: fixtures.clienteA,
        }),
        loaded.service.solicitarOta({
          codigo: 'OTA-A',
          firmware: '1.3.0',
          actorId: fixtures.usuarioId,
          clienteId: fixtures.clienteA,
        }),
      ]);
      assert.equal(results.filter((result) => result.ok).length, 1);
      assert.equal(results.filter((result) => result.reason === 'ota_in_progress').length, 1);

      const { rows } = await pool.query(
        `SELECT desired_version FROM device_ota WHERE dispositivo_codigo = 'OTA-A'`,
      );
      assert.equal(Number(rows[0].desired_version), 1);
    } finally {
      loaded.restore();
      await pool.end();
    }
  });
});

test('desired OTA vigentes quedan aislados por cliente y excluyen resultados terminales', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }
  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
    const pool = new Pool({ connectionString });
    const loaded = await loadOtaServiceForDatabase(connectionString);
    try {
      const fixtures = await createFixtures(pool);
      await loaded.service.solicitarOta({
        codigo: 'OTA-A',
        firmware: '1.3.0',
        actorId: fixtures.usuarioId,
        clienteId: fixtures.clienteA,
      });

      const vigentes = await loaded.service.listarDesiredVigentes(fixtures.clienteA);
      assert.equal(vigentes.length, 1);
      assert.equal(vigentes[0].codigo, 'OTA-A');
      assert.equal(vigentes[0].clienteId, fixtures.clienteA);
      assert.equal(vigentes[0].firmware, '1.3.0');
      assert.equal(await loaded.service.listarDesiredVigentes(fixtures.clienteB).then((rows) => rows.length), 0);

      await loaded.service.procesarReporte({
        codigo: 'OTA-A',
        clienteId: fixtures.clienteA,
        report: {
          version: 1,
          firmware: '1.3.0',
          running: '1.3.0',
          result: 'applied',
        },
      });
      assert.deepEqual(await loaded.service.listarDesiredVigentes(fixtures.clienteA), []);
    } finally {
      loaded.restore();
      await pool.end();
    }
  });
});

test('expirarTokens limpia solo tickets vencidos y conserva la OTA vigente', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }
  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
    const pool = new Pool({ connectionString });
    const loaded = await loadOtaServiceForDatabase(connectionString);
    try {
      const fixtures = await createFixtures(pool);
      await loaded.service.solicitarOta({
        codigo: 'OTA-A',
        firmware: '1.3.0',
        actorId: fixtures.usuarioId,
        clienteId: fixtures.clienteA,
      });
      const now = new Date('2026-12-01T15:00:00.000Z');
      await pool.query(
        `UPDATE device_ota
         SET download_token_hash = $1,
             download_token_expires_at = $2,
             download_token_used_at = $3
         WHERE dispositivo_codigo = 'OTA-A'`,
        ['a'.repeat(64), new Date(now.getTime() - 1), new Date(now.getTime() - 2)],
      );

      assert.equal(await loaded.service.expirarTokens(now), 1);
      const { rows } = await pool.query(
        `SELECT desired_release_id, download_token_hash,
                download_token_expires_at, download_token_used_at
         FROM device_ota WHERE dispositivo_codigo = 'OTA-A'`,
      );
      assert.notEqual(rows[0].desired_release_id, null);
      assert.equal(rows[0].download_token_hash, null);
      assert.equal(rows[0].download_token_expires_at, null);
      assert.equal(rows[0].download_token_used_at, null);
    } finally {
      loaded.restore();
      await pool.end();
    }
  });
});

test('cancelarOta limpia desired y ticket y registra cancelación en una transacción', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }
  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
    const pool = new Pool({ connectionString });
    const loaded = await loadOtaServiceForDatabase(connectionString);
    try {
      const fixtures = await createFixtures(pool);
      await loaded.service.solicitarOta({
        codigo: 'OTA-A',
        firmware: '1.3.0',
        actorId: fixtures.usuarioId,
        clienteId: fixtures.clienteA,
      });
      await pool.query(
        `UPDATE device_ota
         SET download_token_hash = $1,
             download_token_expires_at = NOW() + INTERVAL '1 hour'
         WHERE dispositivo_codigo = 'OTA-A'`,
        ['b'.repeat(64)],
      );

      const cancelled = await loaded.service.cancelarOta({
        codigo: 'OTA-A',
        clienteId: fixtures.clienteA,
        actorId: fixtures.usuarioId,
        reason: 'baja_dispositivo',
      });
      assert.deepEqual(cancelled, {
        codigo: 'OTA-A',
        clienteId: fixtures.clienteA,
        version: 1,
        firmware: '1.3.0',
        cancelled: true,
      });
      assert.equal(await loaded.service.cancelarOta({
        codigo: 'OTA-A',
        clienteId: fixtures.clienteB,
      }), null);

      const { rows } = await pool.query(
        `SELECT desired_release_id, download_token_hash,
                download_token_expires_at, download_token_used_at
         FROM device_ota WHERE dispositivo_codigo = 'OTA-A'`,
      );
      assert.equal(rows[0].desired_release_id, null);
      assert.equal(rows[0].download_token_hash, null);
      assert.equal(rows[0].download_token_expires_at, null);
      assert.equal(rows[0].download_token_used_at, null);
      const { rows: history } = await pool.query(
        `SELECT result, reason, cliente_id
         FROM device_ota_history
         WHERE dispositivo_codigo = 'OTA-A' AND result = 'cancelled'`,
      );
      assert.deepEqual(history, [{
        result: 'cancelled',
        reason: 'baja_dispositivo',
        cliente_id: fixtures.clienteA,
      }]);
    } finally {
      loaded.restore();
      await pool.end();
    }
  });
});
