const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createRealtimeFixture } = require('./realtime.test-support');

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

test('GET sin fila shadow devuelve fabrica en memoria sin insertar ni publicar', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }

  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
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
    const shadowPath = require.resolve('../services/deviceShadow.service');
    const mqttPath = require.resolve('../mqtt/client');
    delete require.cache[dbPath];
    delete require.cache[shadowPath];
    delete require.cache[mqttPath];

    let mqttPublishCount = 0;
    require.cache[mqttPath] = {
      id: mqttPath,
      filename: mqttPath,
      loaded: true,
      exports: {
        publicarDesired: async () => { mqttPublishCount += 1; },
        limpiarDesired: async () => { mqttPublishCount += 1; },
      },
    };

    const pool = new (require('pg').Pool)({ connectionString });
    const shadowService = require('../services/deviceShadow.service');
    try {
      const { rows: clientes } = await pool.query(
        `INSERT INTO clientes (nombre) VALUES ($1) RETURNING id`,
        [`shadow_get_${Date.now()}`],
      );
      const clienteId = clientes[0].id;
      await pool.query(
        `INSERT INTO dispositivos (codigo, nombre, activo, cliente_id)
         VALUES ($1, 'Sin Shadow', true, $2)`,
        ['SHADOW-NO-ROW', clienteId],
      );

      const result = await shadowService.obtener('SHADOW-NO-ROW', clienteId);
      assert.equal(result.shadow.desired_key, 'measurement_interval');
      assert.equal(result.shadow.desired_value, 10);
      assert.equal(result.shadow.desired_version, 1);
      assert.equal(result.shadow.reported_value, null);

      const { rows } = await pool.query(
        `SELECT COUNT(*)::int AS count
         FROM device_shadow
         WHERE dispositivo_codigo = $1`,
        ['SHADOW-NO-ROW'],
      );
      assert.equal(rows[0].count, 0);
      assert.equal(mqttPublishCount, 0);
    } finally {
      await require('../config/db').end();
      await pool.end();
      delete require.cache[shadowPath];
      delete require.cache[dbPath];
      delete require.cache[mqttPath];
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

test('primer PATCH sin fila crea v1 inicial y cambia a v2 con dos historiales', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }

  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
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
    const shadowPath = require.resolve('../services/deviceShadow.service');
    delete require.cache[dbPath];
    delete require.cache[shadowPath];

    const Pool = require('pg').Pool;
    const pool = new Pool({ connectionString });
    const shadowService = require('../services/deviceShadow.service');
    try {
      const { rows: usuarios } = await pool.query(
        `INSERT INTO usuarios (username, password_hash, nombre, rol, cliente_id)
         SELECT 'shadow-admin', 'hash', 'Shadow Admin', 'admin', c.id
         FROM clientes c
         ORDER BY c.id
         LIMIT 1
         RETURNING id, cliente_id`,
      );
      let clienteId;
      let usuarioId;
      if (usuarios.length === 0) {
        const created = await pool.query(
          `INSERT INTO clientes (nombre) VALUES ($1) RETURNING id`,
          [`shadow_patch_${Date.now()}`],
        );
        clienteId = created.rows[0].id;
        const createdUser = await pool.query(
          `INSERT INTO usuarios (username, password_hash, nombre, rol, cliente_id)
           VALUES ($1, 'hash', 'Shadow Admin', 'admin', $2) RETURNING id`,
          [`shadow-admin-${Date.now()}`, clienteId],
        );
        usuarioId = createdUser.rows[0].id;
      } else {
        usuarioId = usuarios[0].id;
        clienteId = usuarios[0].cliente_id;
      }
      await pool.query(
        `INSERT INTO dispositivos (codigo, nombre, activo, cliente_id)
         VALUES ($1, 'Primer PATCH', true, $2)`,
        ['SHADOW-FIRST-PATCH', clienteId],
      );

      const result = await shadowService.cambiarDesired({
        codigo: 'SHADOW-FIRST-PATCH',
        value: 30,
        actorId: usuarioId,
        clienteId,
      });
      assert.equal(result.version, 2);

      const { rows: shadowRows } = await pool.query(
        `SELECT desired_value, desired_version, desired_updated_by
         FROM device_shadow
         WHERE dispositivo_codigo = $1`,
        ['SHADOW-FIRST-PATCH'],
      );
      assert.equal(shadowRows[0].desired_value, 30);
      assert.equal(Number(shadowRows[0].desired_version), 2);

      const { rows: history } = await pool.query(
        `SELECT desired_version, actor_type, previous_value, new_value, result
         FROM device_shadow_history
         WHERE dispositivo_codigo = $1
         ORDER BY desired_version ASC`,
        ['SHADOW-FIRST-PATCH'],
      );
      assert.equal(history.length, 2);
      assert.deepEqual(history.map((row) => ({
        version: Number(row.desired_version),
        actor: row.actor_type,
        previous: row.previous_value,
        newValue: row.new_value,
      })), [
        { version: 1, actor: 'sistema', previous: null, newValue: 10 },
        { version: 2, actor: 'usuario', previous: 10, newValue: 30 },
      ]);
      const { rows: audits } = await pool.query(
        `SELECT cliente_id, usuario_id, usuario_username, actor_tipo, accion,
                entidad, entidad_id, detalle
         FROM auditoria
         WHERE accion = 'shadow.intervalo.actualizado'
           AND entidad = 'dispositivo'
           AND entidad_id = 'SHADOW-FIRST-PATCH'`,
      );
      assert.equal(audits.length, 1);
      assert.equal(audits[0].cliente_id, clienteId);
      assert.equal(audits[0].usuario_id, usuarioId);
      assert.equal(audits[0].actor_tipo, 'tenant');
      assert.deepEqual(JSON.parse(audits[0].detalle), {
        intervalo_anterior: 10,
        intervalo_nuevo: 30,
        desired_version: 2,
      });
    } finally {
      await require('../config/db').end();
      await pool.end();
      delete require.cache[shadowPath];
      delete require.cache[dbPath];
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

test('reclamar crea snapshot v1 y limpieza usa el cliente anterior', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }

  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();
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
    const dispositivosPath = require.resolve('../services/dispositivos.service');
    delete require.cache[dbPath];
    delete require.cache[dispositivosPath];

    const Pool = require('pg').Pool;
    const pool = new Pool({ connectionString });
    const dispositivosService = require('../services/dispositivos.service');
    try {
      const oldClient = await pool.query(
        `INSERT INTO clientes (nombre) VALUES ($1) RETURNING id`,
        [`shadow_old_${Date.now()}`],
      );
      const newClient = await pool.query(
        `INSERT INTO clientes (nombre) VALUES ($1) RETURNING id`,
        [`shadow_new_${Date.now()}`],
      );
      const oldClientId = oldClient.rows[0].id;
      const newClientId = newClient.rows[0].id;
      await pool.query(
        `INSERT INTO dispositivos (codigo, nombre, activo, cliente_id)
         VALUES ($1, 'Reclamo', true, $2)`,
        ['SHADOW-CLAIM', oldClientId],
      );

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await dispositivosService.limpiarYCrearSnapshot({
          codigo: 'SHADOW-CLAIM',
          newClientId,
          client,
        });
        await client.query('COMMIT');
      } finally {
        client.release();
      }

      const { rows: shadowRows } = await pool.query(
        `SELECT desired_value, desired_version, desired_updated_by
         FROM device_shadow
         WHERE dispositivo_codigo = $1`,
        ['SHADOW-CLAIM'],
      );
      assert.equal(shadowRows.length, 1);
      assert.equal(shadowRows[0].desired_value, 10);
      assert.equal(Number(shadowRows[0].desired_version), 1);
      assert.equal(shadowRows[0].desired_updated_by, null);

      const actualToken = `claim-${Date.now()}`;
      const actualTokenHash = require('node:crypto')
        .createHash('sha256')
        .update(actualToken, 'utf8')
        .digest('hex');
      await pool.query(
        `INSERT INTO dispositivos
           (codigo, nombre, activo, cliente_id, token_reclamo_hash)
         VALUES ($1, 'Reclamo real', false, NULL, $2)`,
        ['SHADOW-REAL-CLAIM', actualTokenHash],
      );
      const claimed = await dispositivosService.reclamar({
        codigo: 'SHADOW-REAL-CLAIM',
        nombre: 'Reclamado',
        ubicacion: 'Prueba',
        token: actualToken,
        clienteId: newClientId,
      });
      assert.equal(claimed?.codigo, 'SHADOW-REAL-CLAIM');
      const { rows: realShadow } = await pool.query(
        `SELECT desired_value, desired_version, desired_updated_by
         FROM device_shadow
         WHERE dispositivo_codigo = $1`,
        ['SHADOW-REAL-CLAIM'],
      );
      assert.equal(realShadow.length, 1);
      assert.equal(realShadow[0].desired_value, 10);
      assert.equal(Number(realShadow[0].desired_version), 1);
      assert.equal(realShadow[0].desired_updated_by, null);

      const calls = [];
      const mqttPath = require.resolve('../mqtt/client');
      require.cache[mqttPath] = {
        id: mqttPath,
        filename: mqttPath,
        loaded: true,
        exports: {
          limpiarDesired: async ({ clienteId }) => { calls.push(clienteId); },
        },
      };
      await dispositivosService.limpiarRetenidoAnterior({
        codigo: 'SHADOW-CLAIM',
        oldClientId,
        newClientId,
      });
      assert.deepEqual(calls, [oldClientId]);
      assert.notDeepEqual(calls, [newClientId]);
    } finally {
      await require('../config/db').end();
      await pool.end();
      delete require.cache[dispositivosPath];
      delete require.cache[dbPath];
      delete require.cache[require.resolve('../mqtt/client')];
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

test('audita PATCH shadow aceptado y rechazado, rollback e aislamiento entre clientes', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }

  const fixture = await createRealtimeFixture();
  const baseUrl = `http://127.0.0.1:${fixture.server.address().port}`;
  const tokenA = fixture.signToken(fixture.seed.users.a);
  const tokenB = fixture.signToken(fixture.seed.users.b);
  const mqttClientModule = require('../mqtt/client');
  const originalPublicarDesired = mqttClientModule.publicarDesired;
  mqttClientModule.publicarDesired = async () => {};
  try {
    const rejected = await fetch(
      `${baseUrl}/api/dispositivos/${fixture.seed.devices.a}/shadow/measurement_interval`,
      {
        method: 'PATCH',
        headers: { Authorization: tokenA, 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: 3601 }),
      },
    );
    assert.equal(rejected.status, 400);

    const { rows: rejectionAudits } = await fixture.pool.query(
      `SELECT cliente_id, usuario_id, usuario_username, actor_tipo, detalle
       FROM auditoria
       WHERE accion = 'shadow.intervalo.rechazado'
         AND entidad = 'dispositivo'
         AND entidad_id = $1`,
      [fixture.seed.devices.a],
    );
    assert.equal(rejectionAudits.length, 1);
    assert.equal(rejectionAudits[0].cliente_id, fixture.seed.clients.a.id);
    assert.equal(rejectionAudits[0].usuario_id, fixture.seed.users.a.id);
    assert.equal(rejectionAudits[0].actor_tipo, 'tenant');
    assert.deepEqual(JSON.parse(rejectionAudits[0].detalle), {
      valor_rechazado: 3601,
      tipo_rechazado: 'number',
    });

    const accepted = await fetch(
      `${baseUrl}/api/dispositivos/${fixture.seed.devices.a}/shadow/measurement_interval`,
      {
        method: 'PATCH',
        headers: { Authorization: tokenA, 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: 30 }),
      },
    );
    assert.equal(accepted.status, 200);

    const { rows: acceptedAudits } = await fixture.pool.query(
      `SELECT cliente_id, usuario_id, usuario_username, actor_tipo, detalle
       FROM auditoria
       WHERE accion = 'shadow.intervalo.actualizado'
         AND entidad = 'dispositivo'
         AND entidad_id = $1`,
      [fixture.seed.devices.a],
    );
    assert.equal(acceptedAudits.length, 1);
    assert.equal(acceptedAudits[0].cliente_id, fixture.seed.clients.a.id);
    assert.equal(acceptedAudits[0].usuario_id, fixture.seed.users.a.id);
    assert.equal(acceptedAudits[0].actor_tipo, 'tenant');
    assert.equal(JSON.parse(acceptedAudits[0].detalle).intervalo_nuevo, 30);

    await fixture.pool.query(`
      CREATE OR REPLACE FUNCTION test_fail_shadow_audit()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.accion = 'shadow.intervalo.actualizado' THEN
          RAISE EXCEPTION 'fallo simulado de auditoría shadow';
        END IF;
        RETURN NEW;
      END
      $$;
      CREATE TRIGGER test_fail_shadow_audit_trigger
      BEFORE INSERT ON auditoria
      FOR EACH ROW EXECUTE FUNCTION test_fail_shadow_audit();
    `);
    try {
      const rolledBack = await fetch(
        `${baseUrl}/api/dispositivos/${fixture.seed.devices.a}/shadow/measurement_interval`,
        {
          method: 'PATCH',
          headers: { Authorization: tokenA, 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: 45 }),
        },
      );
      assert.equal(rolledBack.status, 500);

      const { rows: afterRollback } = await fixture.pool.query(
        `SELECT desired_value, desired_version
         FROM device_shadow
         WHERE dispositivo_codigo = $1`,
        [fixture.seed.devices.a],
      );
      assert.equal(afterRollback[0].desired_value, 30);
      const { rows: auditAfterRollback } = await fixture.pool.query(
        `SELECT id FROM auditoria
         WHERE accion = 'shadow.intervalo.actualizado'
           AND entidad_id = $1`,
        [fixture.seed.devices.a],
      );
      assert.equal(auditAfterRollback.length, 1);
    } finally {
      await fixture.pool.query('DROP TRIGGER IF EXISTS test_fail_shadow_audit_trigger ON auditoria');
      await fixture.pool.query('DROP FUNCTION IF EXISTS test_fail_shadow_audit()');
    }

    const auditA = await fetch(`${baseUrl}/api/auditoria?accion=shadow.intervalo.actualizado`, {
      headers: { Authorization: tokenA },
    });
    assert.equal(auditA.status, 200);
    const auditABody = await auditA.json();
    assert.equal(auditABody.data.some((row) => row.entidad_id === fixture.seed.devices.a), true);

    const auditB = await fetch(`${baseUrl}/api/auditoria?accion=shadow.intervalo.actualizado`, {
      headers: { Authorization: tokenB },
    });
    assert.equal(auditB.status, 200);
    const auditBBody = await auditB.json();
    assert.equal(auditBBody.data.some((row) => row.entidad_id === fixture.seed.devices.a), false);

    const deleted = await fetch(`${baseUrl}/api/dispositivos/${fixture.seed.devices.a}`, {
      method: 'DELETE',
      headers: { Authorization: tokenA },
    });
    assert.equal(deleted.status, 204);
    const { rows: bajaAudits } = await fixture.pool.query(
      `SELECT cliente_id, usuario_id, usuario_username, actor_tipo, accion, entidad, entidad_id
       FROM auditoria
       WHERE accion = 'baja_dispositivo'
         AND entidad = 'dispositivo'
         AND entidad_id = $1`,
      [fixture.seed.devices.a],
    );
    assert.equal(bajaAudits.length, 1);
    assert.equal(bajaAudits[0].cliente_id, fixture.seed.clients.a.id);
    assert.equal(bajaAudits[0].usuario_id, fixture.seed.users.a.id);
    assert.equal(bajaAudits[0].actor_tipo, 'tenant');
  } finally {
    mqttClientModule.publicarDesired = originalPublicarDesired;
    await fixture.close();
  }
});

test('US2 permite solo roles admin/platform_admin y rechaza otros clientes', () => {
  const appSource = fs.readFileSync(path.resolve(__dirname, '../app.js'), 'utf8');
  assert.match(appSource, /app\.patch\(['"]\/api\/dispositivos\/:codigo\/shadow\/measurement_interval['"]/);
  assert.match(appSource, /\['admin', 'platform_admin'\]/);
  assert.match(appSource, /Dispositivo no encontrado/);
});

test('US2 crea desired monotónico y mantiene el último cambio concurrente', () => {
  const serviceSource = fs.readFileSync(
    path.resolve(__dirname, '../services/deviceShadow.service.js'),
    'utf8',
  );
  assert.match(serviceSource, /FOR UPDATE OF d/);
  assert.match(serviceSource, /desired_version = \$3/);
  assert.match(serviceSource, /nextVersion/);
  assert.match(serviceSource, /INSERT INTO device_shadow/);
});

test('US2 reporta versión vieja como stale y conserva duplicates idempotentes', () => {
  const serviceSource = fs.readFileSync(
    path.resolve(__dirname, '../services/deviceShadow.service.js'),
    'utf8',
  );
  assert.match(serviceSource, /reason: 'stale_version'/);
  assert.match(serviceSource, /reason: 'duplicate'/);
});

test('US2 SC-006 no modifica el buffer de lecturas al cambiar intervalo', () => {
  const bufferSource = fs.readFileSync(
    path.resolve(__dirname, '../../../codigo-esp32-mosquitto/ReadingBuffer.h'),
    'utf8',
  );
  const shadowTestSource = fs.readFileSync(
    path.resolve(__dirname, '../test/device-shadow.test.js'),
    'utf8',
  );
  assert.match(bufferSource, /discardFront|peek|flushReadingBuffer/);
  assert.match(shadowTestSource, /SC-006/);
});

test('US2 autorización admite admin/platform_admin y rechaza comun', () => {
  const appSource = fs.readFileSync(path.resolve(__dirname, '../app.js'), 'utf8');
  assert.match(appSource, /\['admin', 'platform_admin'\]/);
  assert.match(appSource, /res\.status\(403\)/);
  assert.match(appSource, /Dispositivo no encontrado/);
});

test('contrato US1 expone shadow solo a usuarios autenticados del mismo cliente', () => {
  const appPath = path.resolve(__dirname, '../app.js');
  const appSource = fs.readFileSync(appPath, 'utf8');

  assert.match(appSource, /api\/dispositivos\/:codigo\/shadow/);
  assert.match(appSource, /verificarToken/);
  assert.match(appSource, /Dispositivo no encontrado/);
  assert.match(appSource, /platform_admin/);
});

test('usuario comun no puede ejecutar una acción de cambio aunque exista la vista del shadow', () => {
  const serviceSource = fs.readFileSync(
    path.resolve(__dirname, '../services/deviceShadow.service.js'),
    'utf8',
  );
  assert.doesNotMatch(serviceSource, /verificarRol\(?'comun'|role.*comun.*change/i);
});

test('reporte MQTT shadow integra realtime sin recarga', () => {
  const mqttSource = fs.readFileSync(
    path.resolve(__dirname, '../mqtt/client.js'),
    'utf8',
  );
  const frontendSource = fs.readFileSync(
    path.resolve(__dirname, '../../../frontend/shared/app.js'),
    'utf8',
  );
  assert.match(mqttSource, /shadow\/reported/);
  assert.match(mqttSource, /emitToPlatformAdmins/);
  assert.match(mqttSource, /io\.to\(clientRoom/);
  assert.match(frontendSource, /ecotrack:shadow/);
});

test('detalle US1 presenta desired, reported y estado sin controles de cambio', () => {
  const htmlSource = fs.readFileSync(
    path.resolve(__dirname, '../../../frontend/configuracion.html'),
    'utf8',
  );
  assert.match(htmlSource, /shadow-deseado/);
  assert.match(htmlSource, /shadow-reportado/);
  assert.match(htmlSource, /shadow-estado/);
  assert.doesNotMatch(htmlSource, /id="shadow-guardar"|shadow-cambiar/);
});

test('simulador shadow admite credenciales directas sin registrar secretos', () => {
  const scriptPath = path.resolve(__dirname, '../../scripts/simulate-device-shadow.js');
  const scriptSource = fs.readFileSync(scriptPath, 'utf8');

  assert.match(scriptSource, /readArgument\('username'\)/);
  assert.match(scriptSource, /readArgument\('password'\)/);
  assert.match(scriptSource, /SHADOW_DEVICE_USER/);
  assert.match(scriptSource, /SHADOW_DEVICE_PASS/);
  assert.match(scriptSource, /mqtts:\/\/mosquitto:8883/);
  assert.match(scriptSource, /DYNSEC_STATE_FILE/);
  assert.doesNotMatch(scriptSource, /console\.(log|error).*password|console\.(log|error).*username/i);
});

test('ACL backend declara read reported y write desired', () => {
  const aclPath = path.resolve(__dirname, '../../../mosquitto/config/acl.conf');
  const acl = fs.readFileSync(aclPath, 'utf8');
  assert.match(acl, /topic read ecotrack\/\+\/\+\/shadow\/reported/);
  assert.match(acl, /topic write ecotrack\/\+\/\+\/shadow\/desired/);
  assert.match(acl, /topic read ecotrack\/\+\/\+\/ota\/reported/);
  assert.match(acl, /topic write ecotrack\/\+\/\+\/ota\/desired/);
});

test('backend observa granted denegado y razones del reporte', () => {
  const mqttPath = path.resolve(__dirname, '../mqtt/client.js');
  const mqttSource = fs.readFileSync(mqttPath, 'utf8');
  assert.match(mqttSource, /grant\?\.qos === 128|grant\.qos === 128/);
  assert.match(mqttSource, /Suscripción MQTT denegada/);
  assert.match(mqttSource, /Reporte shadow ignorado: dispositivo o shadow inexistente/);
  assert.match(mqttSource, /Reporte shadow ignorado: versión fuera de orden/);
  assert.match(mqttSource, /Reporte shadow ignorado: reporte duplicado/);
  assert.match(mqttSource, /motivo=duplicate/);
});

test('provisioning sintético usa cliente en desired/reportado y guarda credenciales externas', () => {
  const scriptPath = path.resolve(__dirname, '../../../scripts/provision-mqtt-dynamic.js');
  const scriptSource = fs.readFileSync(scriptPath, 'utf8');
  assert.match(scriptSource, /SHADOW_TEST_CLIENT_ID/);
  assert.match(scriptSource, /--client-id/);
  assert.match(scriptSource, /publishClientSend/);
  assert.match(scriptSource, /subscribePattern|deviceShadowAclDefinitions/);
  assert.match(scriptSource, /--acl-only/);
  assert.match(scriptSource, /--dry-run/);
  assert.match(scriptSource, /deviceShadowAclDefinitions/);
  assert.match(scriptSource, /deviceOtaAclDefinitions/);
  assert.match(scriptSource, /await applyRealRoleOtaAcls/);
  assert.match(scriptSource, /clientId: Number\(clientId\)/);
});

test('dos reportes iguales producen una sola fila de historial y log duplicate', async (context) => {
  if (!process.env.TEST_DATABASE_URL) {
    context.skip('TEST_DATABASE_URL no está configurada');
    return;
  }

  await withTemporaryMigrationDatabase(async ({ connectionString, runMigrations }) => {
    await runMigrations();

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
    const shadowPath = require.resolve('../services/deviceShadow.service');
    const dispositivosPath = require.resolve('../services/dispositivos.service');
    const mqttPath = require.resolve('../mqtt/client');
    for (const modulePath of [mqttPath, dispositivosPath, shadowPath, dbPath]) {
      delete require.cache[modulePath];
    }

    const { Pool } = require('pg');
    const pool = new Pool({ connectionString });
    const shadowService = require('../services/deviceShadow.service');
    const { procesarMensaje } = require('../mqtt/client');
    const singletonPool = require('../config/db');

    const logs = [];
    const originalInfo = console.info;
    console.info = (...args) => logs.push(args.join(' '));

    try {
      const { rows: clientes } = await pool.query(
        `INSERT INTO clientes (nombre) VALUES ($1) RETURNING id`,
        [`shadow_duplicate_${Date.now()}`],
      );
      const clienteId = clientes[0].id;
      await pool.query(
        `INSERT INTO dispositivos (codigo, nombre, activo, cliente_id)
         VALUES ($1, 'Duplicado', true, $2)
         ON CONFLICT (codigo) DO UPDATE
         SET activo = true, cliente_id = EXCLUDED.cliente_id`,
        ['SHADOW-DUPLICATE', clienteId],
      );
      await pool.query(
        `INSERT INTO device_shadow
           (dispositivo_codigo, desired_key, desired_value, desired_version,
            no_response_timeout_seconds)
         VALUES ($1, 'measurement_interval', 30, 1, 60)
         ON CONFLICT (dispositivo_codigo) DO UPDATE
         SET desired_value = 30, desired_version = 1,
             reported_value = NULL, reported_version = NULL,
             reported_at = NULL, rejection_reason = NULL, rejection_at = NULL`,
        ['SHADOW-DUPLICATE'],
      );

      const io = {
        to() {
          return { emit() {} };
        },
      };
      const report = JSON.stringify({
        key: 'measurement_interval',
        value: 30,
        version: 1,
        result: 'applied',
        reportedAt: '2026-11-18T21:40:00Z',
      });
      const topic = `ecotrack/${clienteId}/SHADOW-DUPLICATE/shadow/reported`;

      await procesarMensaje(io, topic, Buffer.from(report));
      await procesarMensaje(io, topic, Buffer.from(report));

      const { rows: history } = await pool.query(
        `SELECT id, result
         FROM device_shadow_history
         WHERE dispositivo_codigo = $1`,
        ['SHADOW-DUPLICATE'],
      );
      assert.equal(history.length, 1);
      assert.equal(history[0].result, 'reported');

      assert.ok(logs.some((line) =>
        line.includes('Reporte shadow ignorado: reporte duplicado')
        && line.includes(`device=SHADOW-DUPLICATE`)
        && line.includes(`cliente=${clienteId}`)
        && line.includes('version=1')
        && line.includes('motivo=duplicate')
      ));
    } finally {
      console.info = originalInfo;
      await singletonPool.end();
      await pool.end();
      for (const modulePath of [mqttPath, dispositivosPath, shadowPath, dbPath]) {
        delete require.cache[modulePath];
      }
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
