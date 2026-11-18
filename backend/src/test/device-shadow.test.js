const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  deriveShadowState,
  MIN_FIRMWARE_VERSION,
} = require('../services/deviceShadow.service');
const {
  shadowDesiredIntervalSchema,
  shadowReportedIntervalSchema,
} = require('../schemas');
const { withTemporaryMigrationDatabase } = require('./platform-panel.test-support');

test('migración device shadow define tablas, índices y rollback seguro', () => {
  const migrationPath = path.resolve(__dirname, '../../migrations/022_device_shadow.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS device_shadow/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS device_shadow_history/i);
  assert.match(sql, /desired_value INTEGER NOT NULL CHECK \(desired_value BETWEEN 10 AND 3600\)/i);
  assert.match(sql, /UNIQUE \(dispositivo_codigo, desired_key\)/i);
  assert.doesNotMatch(sql, /DROP TABLE/i);
  assert.match(sql, /COMMIT;/i);
});

test('esquemas shadow validan rango deseado y permiten rechazo fuera de rango', () => {
  assert.equal(shadowDesiredIntervalSchema.safeParse({
    key: 'measurement_interval',
    value: 30,
    version: 1,
  }).success, true);
  assert.equal(shadowDesiredIntervalSchema.safeParse({
    key: 'measurement_interval',
    value: 3601,
    version: 1,
  }).success, false);
  assert.equal(shadowReportedIntervalSchema.safeParse({
    key: 'measurement_interval',
    value: 5,
    version: 1,
    result: 'rejected',
    reason: 'fuera_de_rango',
  }).success, true);
});

test('estado derivado reconoce sincronizado, pendiente y sin respuesta', () => {
  const shadow = {
    desired_value: 30,
    desired_version: 2,
    reported_value: 30,
    reported_version: 2,
    reported_at: new Date(),
    rejection_reason: null,
    rejection_at: null,
    no_response_timeout_seconds: 60,
  };
  assert.equal(deriveShadowState({
    shadow,
    firmwareVersion: MIN_FIRMWARE_VERSION,
    connectedAt: new Date(),
  }), 'sincronizado');

  assert.equal(deriveShadowState({
    shadow: { ...shadow, reported_version: 1, reported_value: 60 },
    firmwareVersion: MIN_FIRMWARE_VERSION,
    connectedAt: new Date(Date.now() - 29000),
  }), 'pendiente');

  assert.equal(deriveShadowState({
    shadow: { ...shadow, reported_version: 1, reported_value: 60 },
    firmwareVersion: MIN_FIRMWARE_VERSION,
    connectedAt: new Date(Date.now() - 61000),
  }), 'sin_respuesta');
});

test('estado derivado marca firmware viejo o sin reporte shadow como no soportado', () => {
  assert.equal(deriveShadowState({
    shadow: null,
    firmwareVersion: '1.0.9',
    connectedAt: new Date(),
  }), 'no_soportado');

  assert.equal(deriveShadowState({
    shadow: { reported_at: null },
    firmwareVersion: '1.1.0',
    connectedAt: new Date(),
  }), 'no_soportado');
});

test('el arranque migra 022 y crea tablas shadow idempotentemente', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }

  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
    await runMigrations();

    const { Pool } = require('pg');
    const pool = new Pool({ connectionString });
    try {
      const { rows: tables } = await pool.query(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_name IN ('device_shadow', 'device_shadow_history')
        ORDER BY table_name
      `);
      assert.deepEqual(tables.map((row) => row.table_name), [
        'device_shadow',
        'device_shadow_history',
      ]);

      const { rows: applied } = await pool.query(
        'SELECT version FROM schema_migrations WHERE version = $1',
        ['022_device_shadow'],
      );
      assert.deepEqual(applied, [{ version: '022_device_shadow' }]);
    } finally {
      await pool.end();
    }
  });
});
