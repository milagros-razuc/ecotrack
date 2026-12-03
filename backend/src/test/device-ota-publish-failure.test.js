const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { after, before, test } = require('node:test');
const { createRealtimeFixture } = require('./realtime.test-support');

const fixtureEnvKeys = ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASS', 'JWT_SECRET'];
const originalFixtureEnv = new Map(fixtureEnvKeys.map((key) => [key, process.env[key]]));

async function captureLogs(action) {
  let output = '';
  const originalStdoutWrite = process.stdout.write;
  const originals = {
    error: console.error,
    info: console.info,
    log: console.log,
    warn: console.warn,
  };
  const collect = (...args) => {
    output += `${args.map((value) => String(value)).join(' ')}\n`;
  };
  console.error = collect;
  console.info = collect;
  console.log = collect;
  console.warn = collect;
  process.stdout.write = function write(chunk, ...args) {
    output += String(chunk);
    return originalStdoutWrite.call(this, chunk, ...args);
  };
  try {
    await action();
  } finally {
    process.stdout.write = originalStdoutWrite;
    console.error = originals.error;
    console.info = originals.info;
    console.log = originals.log;
    console.warn = originals.warn;
  }
  return output;
}

let fixture;
let baseUrl;
let mqttClient;
let deviceOtaService;

before(async () => {
  fixture = await createRealtimeFixture();
  baseUrl = `http://127.0.0.1:${fixture.server.address().port}`;
  mqttClient = require('../mqtt/client');
  deviceOtaService = require('../services/deviceOta.service');
});

after(async () => {
  if (fixture) await fixture.close();
  for (const [key, value] of originalFixtureEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('POST con publish fallido conserva la OTA pendiente y registra sin datos sensibles', async () => {
  const originalPublish = mqttClient.publicarOtaDesired;
  const suffix = Date.now();
  const codigo = `OTA-POST-PUBLISH-${suffix}`;
  const firmware = `8.1.${suffix}`;
  const releaseHash = crypto.randomBytes(32).toString('hex');
  const sensitiveValues = [
    crypto.randomBytes(32).toString('hex'),
    crypto.randomBytes(32).toString('hex'),
    crypto.randomBytes(32).toString('hex'),
    releaseHash,
  ];

  try {
    await fixture.pool.query(
      `INSERT INTO dispositivos
         (codigo, nombre, activo, cliente_id, firmware_version, reclamado_en)
       VALUES ($1, $1, true, $2, '1.2.0', NOW())`,
      [codigo, fixture.seed.clients.a.id],
    );
    await fixture.pool.query(
      `INSERT INTO firmware_release (version, sha256, size_bytes, file_path, active)
       VALUES ($1, $2, 1024, $3, true)`,
      [firmware, releaseHash, `${firmware}.bin`],
    );
    mqttClient.publicarOtaDesired = async () => {
      throw new Error(`synthetic broker publication error ${sensitiveValues.join(' ')}`);
    };

    let response;
    const logs = await captureLogs(async () => {
      response = await fetch(`${baseUrl}/api/dispositivos/${encodeURIComponent(codigo)}/ota`, {
        method: 'POST',
        headers: {
          Authorization: fixture.signToken(fixture.seed.users.a),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ firmware }),
      });
    });

    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), {
      version: 1,
      firmware,
      estado: 'pendiente',
    });
    const current = await deviceOtaService.obtener(codigo, fixture.seed.clients.a.id);
    assert.equal(current.state, 'pendiente');
    assert.equal(current.ota.desired_firmware, firmware);

    const audit = await fixture.pool.query(
      `SELECT detalle FROM auditoria
       WHERE accion = 'ota.solicitada' AND entidad_id = $1`,
      [codigo],
    );
    assert.equal(audit.rows.length, 1);
    assert.equal(logs.includes(`No se pudo publicar el desired OTA device=${codigo}`), true);
    assert.equal(logs.includes('synthetic broker publication error'), false);
    for (const value of sensitiveValues) {
      assert.equal(logs.includes(value), false);
      assert.equal(JSON.stringify(audit.rows).includes(value), false);
    }
    assert.doesNotMatch(JSON.stringify(audit.rows), /(token|secret|hash|[a-f0-9]{64})/i);
  } finally {
    mqttClient.publicarOtaDesired = originalPublish;
    await fixture.pool.query('DELETE FROM dispositivos WHERE codigo = $1', [codigo]);
    await fixture.pool.query('DELETE FROM auditoria WHERE entidad_id = $1', [codigo]);
    await fixture.pool.query('DELETE FROM firmware_release WHERE version = $1', [firmware]);
  }
});

test('fallo al limpiar retained durante baja revierte dispositivo, OTA, ticket e historial', async () => {
  const originalClearOta = mqttClient.limpiarOtaDesired;
  const suffix = Date.now();
  const codigo = `OTA-OFFBOARD-ROLLBACK-${suffix}`;
  const firmware = `8.4.${suffix}`;
  const releaseHash = crypto.randomBytes(32).toString('hex');
  const ticketHash = crypto.randomBytes(32).toString('hex');

  try {
    await fixture.pool.query(
      `INSERT INTO dispositivos
         (codigo, nombre, activo, cliente_id, firmware_version, reclamado_en)
       VALUES ($1, $1, true, $2, '1.2.0', NOW())`,
      [codigo, fixture.seed.clients.a.id],
    );
    await fixture.pool.query(
      `INSERT INTO firmware_release (version, sha256, size_bytes, file_path, active)
       VALUES ($1, $2, 1024, $3, true)`,
      [firmware, releaseHash, `${firmware}.bin`],
    );
    const requested = await deviceOtaService.solicitarOta({
      codigo,
      firmware,
      actorId: fixture.seed.users.a.id,
      actorUsername: fixture.seed.users.a.username,
      clienteId: fixture.seed.clients.a.id,
    });
    assert.equal(requested.ok, true);
    await fixture.pool.query(
      `UPDATE device_ota
       SET download_token_hash = $2,
           download_token_expires_at = NOW() + INTERVAL '10 minutes'
       WHERE dispositivo_codigo = $1`,
      [codigo, ticketHash],
    );
    const before = await fixture.pool.query(
      `SELECT desired_release_id, download_token_hash,
              download_token_expires_at, download_token_used_at
       FROM device_ota WHERE dispositivo_codigo = $1`,
      [codigo],
    );
    mqttClient.limpiarOtaDesired = async () => {
      throw new Error('synthetic retained OTA cleanup error');
    };

    let response;
    const logs = await captureLogs(async () => {
      response = await fetch(`${baseUrl}/api/dispositivos/${encodeURIComponent(codigo)}`, {
        method: 'DELETE',
        headers: { Authorization: fixture.signToken(fixture.seed.users.a) },
      });
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'Error interno del servidor' });

    const device = await fixture.pool.query(
      'SELECT activo, cliente_id FROM dispositivos WHERE codigo = $1',
      [codigo],
    );
    assert.equal(device.rows[0].activo, true);
    assert.equal(device.rows[0].cliente_id, fixture.seed.clients.a.id);
    const after = await fixture.pool.query(
      `SELECT desired_release_id, download_token_hash,
              download_token_expires_at, download_token_used_at
       FROM device_ota WHERE dispositivo_codigo = $1`,
      [codigo],
    );
    assert.deepEqual(after.rows, before.rows);
    assert.equal(logs.includes('synthetic retained OTA cleanup error'), true);

    const cancelledHistory = await fixture.pool.query(
      `SELECT id FROM device_ota_history
       WHERE dispositivo_codigo = $1 AND result = 'cancelled'`,
      [codigo],
    );
    assert.equal(cancelledHistory.rows.length, 0);
    const cancellationAudit = await fixture.pool.query(
      `SELECT id FROM auditoria
       WHERE entidad_id = $1 AND accion IN ('ota.cancelada', 'baja_dispositivo')`,
      [codigo],
    );
    assert.equal(cancellationAudit.rows.length, 0);
  } finally {
    mqttClient.limpiarOtaDesired = originalClearOta;
    await fixture.pool.query('DELETE FROM dispositivos WHERE codigo = $1', [codigo]);
    await fixture.pool.query('DELETE FROM auditoria WHERE entidad_id = $1', [codigo]);
    await fixture.pool.query('DELETE FROM firmware_release WHERE version = $1', [firmware]);
  }
});
