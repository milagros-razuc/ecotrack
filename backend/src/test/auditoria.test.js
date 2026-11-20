const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { Pool } = require('pg');
const { withTemporaryDatabase } = require('./realtime.test-support');

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL es obligatorio para ejecutar auditoria.test.js');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function databaseEnvironment(database) {
  return {
    ...process.env,
    NODE_ENV: 'development',
    DB_HOST: database.host,
    DB_PORT: database.port,
    DB_USER: database.user,
    DB_PASS: database.password,
    DB_NAME: database.database,
  };
}

async function withMigratedDatabase(callback) {
  await withTemporaryDatabase(async (database) => {
    const migration = spawnSync(
      process.execPath,
      ['-e', "require('./src/config/migrate')().then(() => require('./src/config/db').end())"],
      {
        cwd: path.resolve(__dirname, '../..'),
        env: databaseEnvironment(database),
        encoding: 'utf8',
      },
    );
    assert.strictEqual(migration.status, 0, migration.stderr);

    const pool = new Pool(database);
    const dbPath = require.resolve('../config/db');
    const servicePath = require.resolve('../services/dispositivos.service');
    const auditoriaPath = require.resolve('../services/auditoria.service');
    const previousEnv = {
      DB_HOST: process.env.DB_HOST,
      DB_PORT: process.env.DB_PORT,
      DB_NAME: process.env.DB_NAME,
      DB_USER: process.env.DB_USER,
      DB_PASS: process.env.DB_PASS,
    };
    process.env.DB_HOST = database.host;
    process.env.DB_PORT = database.port;
    process.env.DB_NAME = database.database;
    process.env.DB_USER = database.user;
    process.env.DB_PASS = database.password;
    delete require.cache[dbPath];
    delete require.cache[servicePath];
    delete require.cache[auditoriaPath];

    try {
      await pool.query(fs.readFileSync(
        path.resolve(__dirname, '../../migrations/018_audit_actor.sql'),
        'utf8',
      ));
      await pool.query(fs.readFileSync(
        path.resolve(__dirname, '../../migrations/020_client_admin.sql'),
        'utf8',
      ));
      await callback({ pool, database });
    } finally {
      await require('../config/db').end();
      await pool.end();
      delete require.cache[servicePath];
      delete require.cache[dbPath];
      delete require.cache[auditoriaPath];
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
}

async function seedClaim(pool, suffix, token) {
  const { rows: clients } = await pool.query(
    'INSERT INTO clientes (nombre) VALUES ($1) RETURNING id',
    [`auditoria-cliente-${suffix}`],
  );
  const clienteId = clients[0].id;
  const { rows: users } = await pool.query(
    `INSERT INTO usuarios (username, password_hash, nombre, rol, cliente_id, token_version)
     VALUES ($1, 'fixture', 'Admin Auditoria', 'admin', $2, 1)
     RETURNING id, username, cliente_id, rol`,
    [`auditoria-admin-${suffix}`, clienteId],
  );
  const codigo = `AUDIT-CLAIM-${suffix}`;
  await pool.query(
    `INSERT INTO dispositivos (codigo, nombre, ubicacion, activo, cliente_id, token_reclamo_hash)
     VALUES ($1, NULL, NULL, false, NULL, $2)`,
    [codigo, hashToken(token)],
  );
  return { clienteId, usuario: users[0], codigo };
}

test('reclamo válido audita una vez y conserva el shadow v1', async () => {
  await withMigratedDatabase(async ({ pool }) => {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const token = 'auditoria-valid-token';
    const { clienteId, usuario, codigo } = await seedClaim(pool, suffix, token);
    const dispositivosService = require('../services/dispositivos.service');
    const mqttPath = require.resolve('../mqtt/client');
    const published = [];
    const originalMqtt = require.cache[mqttPath];
    require.cache[mqttPath] = {
      id: mqttPath,
      filename: mqttPath,
      loaded: true,
      exports: {
        publicarDesired: async (_client, payload) => {
          published.push(payload);
        },
      },
    };
    try {

      const result = await dispositivosService.reclamar({
        codigo,
        nombre: 'Nodo auditado',
        ubicacion: 'Laboratorio',
        token,
        clienteId,
        actor: {
          usuarioId: usuario.id,
          usuarioUsername: usuario.username,
          actorTipo: 'tenant',
        },
      });
      assert.strictEqual(result.ok, true);
      assert.deepStrictEqual(published, [{
        clienteId,
        dispositivoCodigo: codigo,
        value: 10,
        version: 1,
      }]);
    } finally {
      if (originalMqtt) require.cache[mqttPath] = originalMqtt;
      else delete require.cache[mqttPath];
    }

    const { rows: audits } = await pool.query(
      `SELECT cliente_id, usuario_id, usuario_username, actor_tipo, accion,
              entidad, entidad_id, detalle
       FROM auditoria
       WHERE accion = 'reclamar_dispositivo' AND entidad_id = $1`,
      [codigo],
    );
    assert.strictEqual(audits.length, 1);
    assert.strictEqual(audits[0].cliente_id, clienteId);
    assert.strictEqual(audits[0].usuario_id, usuario.id);
    assert.strictEqual(audits[0].usuario_username, usuario.username);
    assert.strictEqual(audits[0].actor_tipo, 'tenant');
    assert.strictEqual(audits[0].detalle, 'Nombre: Nodo auditado · Ubicación: Laboratorio');

    const { rows: shadow } = await pool.query(
      'SELECT desired_value, desired_version FROM device_shadow WHERE dispositivo_codigo = $1',
      [codigo],
    );
    assert.strictEqual(shadow.length, 1);
    assert.strictEqual(shadow[0].desired_value, 10);
    assert.strictEqual(Number(shadow[0].desired_version), 1);
  });
});

test('fallo de publish no revierte reclamo ni auditoría', async () => {
  await withMigratedDatabase(async ({ pool }) => {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const token = 'auditoria-publish-fail-token';
    const { clienteId, usuario, codigo } = await seedClaim(pool, suffix, token);
    const dispositivosService = require('../services/dispositivos.service');
    const mqttPath = require.resolve('../mqtt/client');
    const originalMqtt = require.cache[mqttPath];
    const originalError = console.error;
    const logs = [];
    console.error = (...args) => logs.push(args.join(' '));
    require.cache[mqttPath] = {
      id: mqttPath,
      filename: mqttPath,
      loaded: true,
      exports: {
        publicarDesired: async () => {
          throw new Error('publish fallido');
        },
      },
    };
    try {
      const result = await dispositivosService.reclamar({
        codigo,
        nombre: 'Publish fallido',
        ubicacion: 'Tolerancia',
        token,
        clienteId,
        actor: {
          usuarioId: usuario.id,
          usuarioUsername: usuario.username,
          actorTipo: 'tenant',
        },
      });
      assert.strictEqual(result.ok, true);
      const { rows: devices } = await pool.query(
        'SELECT cliente_id, activo, token_reclamo_hash FROM dispositivos WHERE codigo = $1',
        [codigo],
      );
      assert.strictEqual(devices[0].cliente_id, clienteId);
      assert.strictEqual(devices[0].activo, true);
      const { rows: shadow } = await pool.query(
        'SELECT desired_value, desired_version FROM device_shadow WHERE dispositivo_codigo = $1',
        [codigo],
      );
      assert.strictEqual(shadow.length, 1);
      assert.strictEqual(shadow[0].desired_value, 10);
      assert.strictEqual(Number(shadow[0].desired_version), 1);
      const { rows: audits } = await pool.query(
        `SELECT id FROM auditoria
         WHERE accion = 'reclamar_dispositivo' AND entidad_id = $1`,
        [codigo],
      );
      assert.strictEqual(audits.length, 1);
      assert.strictEqual(logs.some((line) => line.includes('publish fallido')), true);
    } finally {
      console.error = originalError;
      if (originalMqtt) require.cache[mqttPath] = originalMqtt;
      else delete require.cache[mqttPath];
    }
  });
});

test('rechazos repetidos no auditan ni crean shadow o historial', async () => {
  await withMigratedDatabase(async ({ pool }) => {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const token = 'auditoria-repeat-token';
    const { clienteId, usuario, codigo } = await seedClaim(pool, suffix, token);
    const dispositivosService = require('../services/dispositivos.service');
    const actor = {
      usuarioId: usuario.id,
      usuarioUsername: usuario.username,
      actorTipo: 'tenant',
    };
    const mqttPath = require.resolve('../mqtt/client');
    const originalMqtt = require.cache[mqttPath];
    let publishCount = 0;
    require.cache[mqttPath] = {
      id: mqttPath,
      filename: mqttPath,
      loaded: true,
      exports: {
        publicarDesired: async () => { publishCount += 1; },
      },
    };
    try {

    const wrong = await dispositivosService.reclamar({
      codigo,
      nombre: 'Incorrecto',
      ubicacion: 'Nadie',
      token: 'wrong-token',
      clienteId,
      actor,
    });
    assert.strictEqual(wrong, null);
    assert.strictEqual(publishCount, 0);

    const repeatedValid = await dispositivosService.reclamar({
      codigo,
      nombre: 'Reclamo válido',
      ubicacion: 'Lab',
      token,
      clienteId,
      actor,
    });
    assert.strictEqual(repeatedValid.ok, true);
    const repeated = await dispositivosService.reclamar({
      codigo,
      nombre: 'Repetido',
      ubicacion: 'Lab',
      token,
      clienteId,
      actor,
    });
    assert.strictEqual(repeated, null);

    const { rows: audits } = await pool.query(
      `SELECT id FROM auditoria
       WHERE accion = 'reclamar_dispositivo' AND entidad_id = $1`,
      [codigo],
    );
    assert.strictEqual(audits.length, 1);

    const { rows: shadow } = await pool.query(
      'SELECT dispositivo_codigo FROM device_shadow WHERE dispositivo_codigo = $1',
      [codigo],
    );
    assert.strictEqual(shadow.length, 1);
    const { rows: history } = await pool.query(
      'SELECT id FROM device_shadow_history WHERE dispositivo_codigo = $1',
      [codigo],
    );
    assert.strictEqual(history.length, 1);
    assert.strictEqual(publishCount, 1);
    } finally {
      if (originalMqtt) require.cache[mqttPath] = originalMqtt;
      else delete require.cache[mqttPath];
    }
  });
});

test('fallo de auditoría revierte reclamo y shadow', async () => {
  await withMigratedDatabase(async ({ pool }) => {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const token = 'auditoria-rollback-token';
    const { clienteId, usuario, codigo } = await seedClaim(pool, suffix, token);
    const originalHash = hashToken(token);

    await pool.query(`
      CREATE OR REPLACE FUNCTION test_fail_reclamar_audit()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.accion = 'reclamar_dispositivo' THEN
          RAISE EXCEPTION 'fallo simulado de auditoría de reclamo';
        END IF;
        RETURN NEW;
      END
      $$;
      CREATE TRIGGER test_fail_reclamar_audit_trigger
      BEFORE INSERT ON auditoria
      FOR EACH ROW EXECUTE FUNCTION test_fail_reclamar_audit();
    `);
    const dispositivosService = require('../services/dispositivos.service');
    await assert.rejects(
      dispositivosService.reclamar({
        codigo,
        nombre: 'Debe revertir',
        ubicacion: 'Rollback',
        token,
        clienteId,
        actor: {
          usuarioId: usuario.id,
          usuarioUsername: usuario.username,
          actorTipo: 'tenant',
        },
      }),
      /fallo simulado de auditoría de reclamo/,
    );

    await pool.query('DROP TRIGGER IF EXISTS test_fail_reclamar_audit_trigger ON auditoria');
    await pool.query('DROP FUNCTION IF EXISTS test_fail_reclamar_audit()');

    const { rows: devices } = await pool.query(
      'SELECT cliente_id, activo, token_reclamo_hash FROM dispositivos WHERE codigo = $1',
      [codigo],
    );
    assert.strictEqual(devices.length, 1);
    assert.strictEqual(devices[0].cliente_id, null);
    assert.strictEqual(devices[0].activo, false);
    assert.strictEqual(devices[0].token_reclamo_hash, originalHash);
    const { rows: shadow } = await pool.query(
      'SELECT dispositivo_codigo FROM device_shadow WHERE dispositivo_codigo = $1',
      [codigo],
    );
    assert.strictEqual(shadow.length, 0);
    const { rows: history } = await pool.query(
      'SELECT id FROM device_shadow_history WHERE dispositivo_codigo = $1',
      [codigo],
    );
    assert.strictEqual(history.length, 0);
  });
});

test('reclamar sin actor funciona y no audita', async () => {
  await withMigratedDatabase(async ({ pool }) => {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const token = 'auditoria-no-actor-token';
    const { clienteId, codigo } = await seedClaim(pool, suffix, token);
    const dispositivosService = require('../services/dispositivos.service');
    const mqttPath = require.resolve('../mqtt/client');
    const originalMqtt = require.cache[mqttPath];
    let publishCount = 0;
    require.cache[mqttPath] = {
      id: mqttPath,
      filename: mqttPath,
      loaded: true,
      exports: {
        publicarDesired: async () => { publishCount += 1; },
      },
    };
    let result;
    try {
      result = await dispositivosService.reclamar({
      codigo,
      nombre: 'Sin actor',
      ubicacion: 'Fixture',
      token,
      clienteId,
      });
    } finally {
      if (originalMqtt) require.cache[mqttPath] = originalMqtt;
      else delete require.cache[mqttPath];
    }
    assert.strictEqual(result.ok, true);
    assert.strictEqual(publishCount, 1);

    const { rows: audits } = await pool.query(
      `SELECT id FROM auditoria
       WHERE accion = 'reclamar_dispositivo' AND entidad_id = $1`,
      [codigo],
    );
    assert.strictEqual(audits.length, 0);
  });
});

test('lista solo desired vigentes de dispositivos activos con cliente', async () => {
  await withMigratedDatabase(async ({ pool }) => {
    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const { rows: clientes } = await pool.query(
      'INSERT INTO clientes (nombre) VALUES ($1) RETURNING id',
      [`desired-vigente-${suffix}`],
    );
    const clienteId = clientes[0].id;
    await pool.query(
      `INSERT INTO dispositivos (codigo, nombre, activo, cliente_id)
       VALUES ($1, 'Activo', true, $2),
              ($3, 'Baja', false, $2),
              ($4, 'Sin cliente', true, NULL)`,
      [`DESIRED-ACTIVE-${suffix}`, clienteId, `DESIRED-INACTIVE-${suffix}`, `DESIRED-OWNERLESS-${suffix}`],
    );
    await pool.query(
      `INSERT INTO device_shadow
         (dispositivo_codigo, desired_key, desired_value, desired_version,
          desired_updated_at, no_response_timeout_seconds)
       VALUES ($1, 'measurement_interval', 30, 4, NOW(), 60),
              ($2, 'measurement_interval', 60, 2, NOW(), 60),
              ($3, 'measurement_interval', 90, 5, NOW(), 60)`,
      [`DESIRED-ACTIVE-${suffix}`, `DESIRED-INACTIVE-${suffix}`, `DESIRED-OWNERLESS-${suffix}`],
    );
    const dispositivosService = require('../services/dispositivos.service');
    const vigentes = await dispositivosService.listarDesiredVigentes();
    const own = vigentes.filter((item) =>
      item.codigo === `DESIRED-ACTIVE-${suffix}`
      || item.codigo === `DESIRED-INACTIVE-${suffix}`
      || item.codigo === `DESIRED-OWNERLESS-${suffix}`);
    assert.deepStrictEqual(own, [{
      codigo: `DESIRED-ACTIVE-${suffix}`,
      clienteId,
      value: 30,
      version: 4,
    }]);
  });
});
