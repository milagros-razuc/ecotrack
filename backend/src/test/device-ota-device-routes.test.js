const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  after,
  before,
  beforeEach,
  describe,
  test,
} = require('node:test');
const { createRealtimeFixture } = require('./realtime.test-support');
const { hashFactorySecret } = require('../services/enrolamiento.service');

const ERROR_AUTH = { error: 'No se pudo autenticar el dispositivo' };
const ERROR_TOKEN = { error: 'No se pudo validar el token OTA' };
const ERROR_FORBIDDEN = { error: 'No hay una OTA disponible para este dispositivo' };
const ERROR_RATE_LIMIT = { error: 'Límite de solicitudes excedido' };
const IP_A = '198.51.100.41';
const IP_B = '203.0.113.72';

let fixture;
let service;
let mqttClient;
let deviceOtaClaimLimiter;
let origin;
let firmwareDirectory;
let originalFirmwareDir;
let releaseVersion;
let otherReleaseVersion;
let releaseBytes;
let otherReleaseBytes;
let releaseHash;
let otherReleaseHash;
let createdDeviceCodes;

function headersFor(device, { secret, ip, token } = {}) {
  const headers = {};
  if (device?.deviceId) headers['X-Device-Id'] = device.deviceId;
  if (secret === undefined) secret = device?.secret;
  if (secret !== undefined) headers['X-Device-Secret'] = secret;
  if (token !== undefined) headers['X-OTA-Token'] = token;
  if (ip) headers['X-Forwarded-For'] = ip;
  return headers;
}

function claim(device, { firmware = releaseVersion, secret, ip } = {}) {
  return fetch(`${origin}/api/firmware/${firmware}/claim`, {
    method: 'POST',
    headers: headersFor(device, { secret, ip }),
  });
}

function download(firmware, token, { ip } = {}) {
  return fetch(`${origin}/api/firmware/${firmware}/download`, {
    headers: headersFor(null, { token, ip }),
  });
}

async function createDevice({
  client = 'a',
  active = true,
  claimed = true,
  enrolled = true,
  desired = true,
  firmware = releaseVersion,
} = {}) {
  const deviceId = `OTA-HTTP-${crypto.randomBytes(6).toString('hex')}`;
  const secret = crypto.randomBytes(32).toString('hex');
  const clienteId = claimed ? fixture.seed.clients[client].id : null;
  await fixture.pool.query(
    `INSERT INTO dispositivos
       (codigo, nombre, activo, cliente_id, firmware_version, reclamado_en)
     VALUES ($1, $1, $2, $3, '1.2.0', $4)`,
    [deviceId, active, clienteId, claimed ? new Date() : null],
  );
  await fixture.pool.query(
    `INSERT INTO dispositivos_fabrica
       (device_id, factory_secret_hash, enrolled_at)
     VALUES ($1, $2, $3)`,
    [deviceId, hashFactorySecret(secret), enrolled ? new Date() : null],
  );
  createdDeviceCodes.push(deviceId);

  const device = { deviceId, secret, clienteId, firmware };
  if (desired) {
    const request = await service.solicitarOta({
      codigo: deviceId,
      firmware,
      actorId: fixture.seed.users.a.id,
      clienteId,
    });
    assert.equal(request.ok, true);
  }
  return device;
}

async function report(device, result, reason = undefined) {
  const payload = {
    version: 1,
    firmware: device.firmware,
    running: '1.2.0',
    result,
  };
  if (reason) payload.reason = reason;
  return service.procesarReporte({
    codigo: device.deviceId,
    clienteId: device.clienteId,
    report: payload,
  });
}

async function bodyText(response) {
  return response.text();
}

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

describe('rutas de dispositivo OTA T025', () => {
  before(async () => {
    originalFirmwareDir = process.env.FIRMWARE_DIR;
    createdDeviceCodes = [];
    firmwareDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ecotrack-ota-http-'));
    process.env.FIRMWARE_DIR = firmwareDirectory;
    releaseVersion = `7.1.${Date.now()}`;
    otherReleaseVersion = `7.2.${Date.now()}`;
    releaseBytes = Buffer.alloc(4096, 0x5A);
    releaseBytes[0] = 0xE9;
    otherReleaseBytes = Buffer.alloc(3072, 0x6B);
    otherReleaseBytes[0] = 0xE9;
    releaseHash = crypto.createHash('sha256').update(releaseBytes).digest('hex');
    otherReleaseHash = crypto.createHash('sha256').update(otherReleaseBytes).digest('hex');
    await fs.writeFile(path.join(firmwareDirectory, `${releaseVersion}.bin`), releaseBytes);
    await fs.writeFile(path.join(firmwareDirectory, `${otherReleaseVersion}.bin`), otherReleaseBytes);

    fixture = await createRealtimeFixture();
    service = require('../services/deviceOta.service');
    mqttClient = require('../mqtt/client');
    ({ deviceOtaClaimLimiter } = require('../middleware/deviceOtaClaimLimiter'));
    origin = `http://127.0.0.1:${fixture.server.address().port}`;
    await fixture.pool.query(
      `INSERT INTO firmware_release
         (version, sha256, size_bytes, file_path, active, notes)
       VALUES ($1, $2, $3, $4, true, 'synthetic OTA test'),
              ($5, $6, $7, $8, true, 'synthetic OTA test')`,
      [
        releaseVersion, releaseHash, releaseBytes.length, `${releaseVersion}.bin`,
        otherReleaseVersion, otherReleaseHash, otherReleaseBytes.length,
        `${otherReleaseVersion}.bin`,
      ],
    );
  });

  beforeEach(() => {
    deviceOtaClaimLimiter.reset();
  });

  after(async () => {
    deviceOtaClaimLimiter.reset();
    if (fixture) {
      try {
        await fixture.pool.query(
          'DELETE FROM dispositivos_fabrica WHERE device_id = ANY($1::text[])',
          [createdDeviceCodes],
        );
        await fixture.pool.query(
          'DELETE FROM dispositivos WHERE codigo = ANY($1::text[])',
          [createdDeviceCodes],
        );
        await fixture.pool.query(
          'DELETE FROM firmware_release WHERE version = ANY($1::text[])',
          [[releaseVersion, otherReleaseVersion]],
        );
      } finally {
        await fixture.close();
      }
    }
    if (firmwareDirectory) await fs.rm(firmwareDirectory, { recursive: true, force: true });
    if (originalFirmwareDir === undefined) delete process.env.FIRMWARE_DIR;
    else process.env.FIRMWARE_DIR = originalFirmwareDir;
  });

  test('el GET admin sigue exigiendo JWT y el claim de dispositivo no lo exige', async () => {
    const device = await createDevice();
    const releases = await fetch(`${origin}/api/firmware/releases`);
    assert.equal(releases.status, 401);

    const response = await claim(device);
    assert.equal(response.status, 200);
  });

  test('claim devuelve token hex de 32 bytes y persiste solo su hash por 10 minutos', async () => {
    const device = await createDevice();
    const startedAt = Date.now();
    const response = await claim(device);
    assert.equal(response.status, 200);
    const body = await response.json();
    const expiryDelta = new Date(body.expiresAt).getTime() - startedAt;
    assert.equal(/^[0-9a-f]{64}$/.test(body.token), true);
    assert.equal(Number.isFinite(new Date(body.expiresAt).getTime()), true);
    assert.equal(Math.abs(expiryDelta - 10 * 60 * 1000) < 5000, true);
    assert.deepEqual(Object.keys(body).sort(), ['expiresAt', 'token']);
    assert.equal(response.headers.get('cache-control'), 'no-store');

    const { rows } = await fixture.pool.query(
      'SELECT * FROM device_ota WHERE dispositivo_codigo = $1',
      [device.deviceId],
    );
    assert.equal(rows[0].download_token_hash === crypto.createHash('sha256')
      .update(body.token).digest('hex'), true);
    assert.equal(rows[0].download_token_used_at, null);
    assert.equal(JSON.stringify(rows[0]).includes(body.token), false);
    assert.equal(JSON.stringify(rows[0]).includes(device.secret), false);
  });

  test('claim de dispositivo inexistente devuelve el 401 genérico', async () => {
    const response = await claim({ deviceId: 'OTA-NO-EXISTE' }, {
      secret: crypto.randomBytes(32).toString('hex'),
      ip: IP_A,
    });
    assert.equal(response.status, 401);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_AUTH));
  });

  test('claim con secreto incorrecto devuelve el mismo 401 genérico', async () => {
    const device = await createDevice();
    const response = await claim(device, {
      secret: crypto.randomBytes(32).toString('hex'),
      ip: IP_A,
    });
    assert.equal(response.status, 401);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_AUTH));
  });

  test('dispositivo inexistente y secreto incorrecto producen cuerpos 401 idénticos', async () => {
    const device = await createDevice({ desired: false });
    const unknown = await claim({ deviceId: `${device.deviceId}-missing` }, {
      secret: crypto.randomBytes(32).toString('hex'),
      ip: IP_A,
    });
    const wrongSecret = await claim(device, {
      secret: crypto.randomBytes(32).toString('hex'),
      ip: IP_A,
    });
    assert.equal(unknown.status, 401);
    assert.equal(wrongSecret.status, 401);
    assert.equal(await bodyText(unknown), await bodyText(wrongSecret));
  });

  test('claim de dispositivo no reclamado devuelve el 401 genérico', async () => {
    const device = await createDevice({ claimed: false, desired: false });
    const response = await claim(device, { ip: IP_A });
    assert.equal(response.status, 401);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_AUTH));
  });

  test('claim de dispositivo inactivo devuelve el 401 genérico', async () => {
    const device = await createDevice({ active: false, desired: false });
    const response = await claim(device, { ip: IP_A });
    assert.equal(response.status, 401);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_AUTH));
  });

  test('claim de dispositivo con enrolled_at nulo devuelve el 401 genérico', async () => {
    const device = await createDevice({ enrolled: false, desired: false });
    const response = await claim(device, { ip: IP_A });
    assert.equal(response.status, 401);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_AUTH));
  });

  test('claim de una versión distinta a la OTA vigente devuelve 403', async () => {
    const device = await createDevice();
    const response = await claim(device, { firmware: otherReleaseVersion });
    assert.equal(response.status, 403);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_FORBIDDEN));
  });

  test('claim sin OTA vigente devuelve 403', async () => {
    const device = await createDevice({ desired: false });
    const response = await claim(device);
    assert.equal(response.status, 403);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_FORBIDDEN));
  });

  test('claim de OTA aplicada devuelve 403', async () => {
    const device = await createDevice();
    await report(device, 'applied');
    const response = await claim(device);
    assert.equal(response.status, 403);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_FORBIDDEN));
  });

  test('claim de OTA fallida devuelve 403', async () => {
    const device = await createDevice();
    await report(device, 'failed', 'descarga_fallida');
    const response = await claim(device);
    assert.equal(response.status, 403);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_FORBIDDEN));
  });

  test('un segundo claim invalida el token anterior y emite uno nuevo', async () => {
    const device = await createDevice();
    const first = await (await claim(device)).json();
    const second = await (await claim(device)).json();
    assert.notEqual(first.token, second.token);
    const oldTokenResponse = await download(releaseVersion, first.token);
    assert.equal(oldTokenResponse.status, 401);
    const currentTokenResponse = await download(releaseVersion, second.token);
    assert.equal(currentTokenResponse.status, 200);
  });

  test('claim es válido mientras el estado derivado sea descargando', async () => {
    const device = await createDevice();
    await report(device, 'downloading');
    const response = await claim(device);
    assert.equal(response.status, 200);
  });

  test('claim en sin_respuesta por falta de reporte devuelve 403', async () => {
    const device = await createDevice();
    await fixture.pool.query(
      `UPDATE device_ota
       SET desired_updated_at = NOW() - INTERVAL '20 minutes'
       WHERE dispositivo_codigo = $1`,
      [device.deviceId],
    );
    assert.equal((await service.obtener(device.deviceId, device.clienteId)).state, 'sin_respuesta');
    const response = await claim(device);
    assert.equal(response.status, 403);
  });

  test('claim en descargando vencida devuelve 403', async () => {
    const device = await createDevice();
    await report(device, 'downloading');
    await fixture.pool.query(
      `UPDATE device_ota
       SET reported_at = NOW() - (2 * no_response_timeout_seconds + 1) * INTERVAL '1 second'
       WHERE dispositivo_codigo = $1`,
      [device.deviceId],
    );
    assert.equal((await service.obtener(device.deviceId, device.clienteId)).state, 'sin_respuesta');
    const response = await claim(device);
    assert.equal(response.status, 403);
  });

  test('un reporte MQTT reciente permite volver a reclamar tras sin_respuesta', async () => {
    const device = await createDevice();
    await fixture.pool.query(
      `UPDATE device_ota
       SET desired_updated_at = NOW() - INTERVAL '20 minutes'
       WHERE dispositivo_codigo = $1`,
      [device.deviceId],
    );
    assert.equal((await service.obtener(device.deviceId, device.clienteId)).state, 'sin_respuesta');
    await report(device, 'downloading');
    assert.equal((await service.obtener(device.deviceId, device.clienteId)).state, 'descargando');
    const response = await claim(device);
    assert.equal(response.status, 200);
  });

  test('403 por estado OTA no consume contadores de fallos ni de claims válidos', async () => {
    const device = await createDevice({ desired: false });
    for (let attempt = 0; attempt < 6; attempt += 1) {
      assert.equal((await claim(device, { ip: IP_A })).status, 403);
    }
    const request = await service.solicitarOta({
      codigo: device.deviceId,
      firmware: releaseVersion,
      actorId: fixture.seed.users.a.id,
      clienteId: device.clienteId,
    });
    assert.equal(request.ok, true);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      assert.equal((await claim(device, { ip: IP_A })).status, 200);
    }
  });

  test('fallos desde una IP exceden el límite aunque cada deviceId sea distinto', async () => {
    let response;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      response = await claim(
        { deviceId: `OTA-UNKNOWN-${attempt}` },
        { secret: crypto.randomBytes(32).toString('hex'), ip: IP_A },
      );
      assert.equal(response.status, attempt < 10 ? 401 : 429);
    }
    assert.equal(await bodyText(response), JSON.stringify(ERROR_RATE_LIMIT));
    assert.equal(Number(response.headers.get('retry-after')) > 0, true);
  });

  test('fallos del par IP-deviceId no bloquean al equipo legítimo desde otra IP', async () => {
    const device = await createDevice();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await claim(device, {
        secret: crypto.randomBytes(32).toString('hex'),
        ip: IP_A,
      });
      assert.equal(response.status, attempt < 5 ? 401 : 429);
    }
    const legitimate = await claim(device, { ip: IP_B });
    assert.equal(legitimate.status, 200);
  });

  test('claims válidos superan el límite por IP-deviceId con 429 y Retry-After', async () => {
    const device = await createDevice();
    let response;
    for (let attempt = 0; attempt < 7; attempt += 1) {
      response = await claim(device, { ip: IP_A });
      assert.equal(response.status, attempt < 6 ? 200 : 429);
    }
    assert.equal(await bodyText(response), JSON.stringify(ERROR_RATE_LIMIT));
    assert.equal(Number(response.headers.get('retry-after')) > 0, true);
  });

  test('download transmite el binario completo con Content-Length y SHA-256', async () => {
    const device = await createDevice();
    const claimResponse = await claim(device);
    const { token } = await claimResponse.json();
    const response = await download(releaseVersion, token);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.equal(Number(response.headers.get('content-length')), releaseBytes.length);
    assert.equal(response.headers.get('x-firmware-sha256'), releaseHash);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.length, releaseBytes.length);
    assert.equal(crypto.createHash('sha256').update(body).digest('hex'), releaseHash);
    assert.equal(body.equals(releaseBytes), true);
  });

  test('download sin token devuelve 401 genérico incluso con firmware mal formado', async () => {
    const response = await download('not-semver', undefined);
    assert.equal(response.status, 401);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_TOKEN));
  });

  test('download con token mal formado devuelve 401 genérico', async () => {
    const response = await download(releaseVersion, 'not-a-token');
    assert.equal(response.status, 401);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_TOKEN));
  });

  test('download con token inexistente devuelve 401 genérico', async () => {
    const response = await download(releaseVersion, crypto.randomBytes(32).toString('hex'));
    assert.equal(response.status, 401);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_TOKEN));
  });

  test('download con token vencido devuelve 401 genérico', async () => {
    const device = await createDevice();
    const { token } = await (await claim(device)).json();
    await fixture.pool.query(
      `UPDATE device_ota
       SET download_token_expires_at = NOW() - INTERVAL '1 second'
       WHERE dispositivo_codigo = $1`,
      [device.deviceId],
    );
    const response = await download(releaseVersion, token);
    assert.equal(response.status, 401);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_TOKEN));
  });

  test('download repetido rechaza el token usado aunque el archivo siga en disco', async () => {
    const device = await createDevice();
    const { token } = await (await claim(device)).json();
    const first = await download(releaseVersion, token);
    assert.equal(first.status, 200);
    await first.arrayBuffer();
    assert.equal((await fs.stat(path.join(firmwareDirectory, `${releaseVersion}.bin`))).isFile(), true);
    const repeated = await download(releaseVersion, token);
    assert.equal(repeated.status, 401);
    assert.equal(await bodyText(repeated), JSON.stringify(ERROR_TOKEN));
  });

  test('token inválido y firmware incorrecto devuelve 401 antes de comprobar firmware', async () => {
    const response = await download(otherReleaseVersion, 'invalid');
    assert.equal(response.status, 401);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_TOKEN));
  });

  test('token válido y firmware distinto de la OTA vigente devuelve 403', async () => {
    const device = await createDevice();
    const { token } = await (await claim(device)).json();
    const response = await download(otherReleaseVersion, token);
    assert.equal(response.status, 403);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_FORBIDDEN));
  });

  test('token válido de una OTA terminal devuelve 403', async () => {
    const device = await createDevice();
    const { token } = await (await claim(device)).json();
    await report(device, 'applied');
    const response = await download(releaseVersion, token);
    assert.equal(response.status, 403);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_FORBIDDEN));
  });

  test('token válido con OTA fallida devuelve 403', async () => {
    const device = await createDevice();
    const { token } = await (await claim(device)).json();
    await report(device, 'failed', 'descarga_fallida');
    const response = await download(releaseVersion, token);
    assert.equal(response.status, 403);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_FORBIDDEN));
  });

  test('token válido sin OTA vigente devuelve 403', async () => {
    const device = await createDevice();
    const { token } = await (await claim(device)).json();
    await fixture.pool.query(
      `UPDATE device_ota
       SET desired_release_id = NULL
       WHERE dispositivo_codigo = $1`,
      [device.deviceId],
    );
    const response = await download(releaseVersion, token);
    assert.equal(response.status, 403);
    assert.equal(await bodyText(response), JSON.stringify(ERROR_FORBIDDEN));
  });

  test('cancelar con publish MQTT fallido deja claim en 403 y el ticket previo en 401', async () => {
    const device = await createDevice();
    const { token } = await (await claim(device)).json();
    const originalClear = mqttClient.limpiarOtaDesired;
    const originalCancel = mqttClient.cancelarOta;
    const ticketHash = crypto.createHash('sha256').update(token).digest('hex');
    const factorySecretHash = hashFactorySecret(device.secret);
    const sensitiveValues = [
      device.secret,
      factorySecretHash,
      token,
      ticketHash,
      releaseHash,
    ];
    mqttClient.limpiarOtaDesired = async () => {
      throw new Error(`broker unavailable ${sensitiveValues.join(' ')}`);
    };
    mqttClient.cancelarOta = async (options) => {
      const cancelled = await service.cancelarOta(options);
      if (!cancelled || cancelled.cancelled === false) return cancelled;
      try {
        await mqttClient.limpiarOtaDesired({
          clienteId: options.clienteId,
          dispositivoCodigo: options.codigo,
        });
      } catch {
        return { ...cancelled, retainedCleanupFailed: true };
      }
      return cancelled;
    };
    let cancellationResponse;
    let cancellationLogs;
    try {
      cancellationLogs = await captureLogs(async () => {
        cancellationResponse = await fetch(`${origin}/api/dispositivos/${device.deviceId}/ota`, {
          method: 'DELETE',
          headers: {
            Authorization: fixture.signToken(fixture.seed.users.a),
          },
        });
      });
    } finally {
      mqttClient.limpiarOtaDesired = originalClear;
      mqttClient.cancelarOta = originalCancel;
    }
    assert.equal(cancellationResponse.status, 200);
    assert.deepEqual(await cancellationResponse.json(), {
      estado: 'sin_ota',
      advertencia: 'OTA cancelada, pero falló la limpieza del mensaje retenido en el broker',
    });

    const { rows: cancelledOta } = await fixture.pool.query(
      `SELECT desired_release_id, download_token_hash,
              download_token_expires_at, download_token_used_at
       FROM device_ota WHERE dispositivo_codigo = $1`,
      [device.deviceId],
    );
    assert.equal(cancelledOta[0].desired_release_id, null);
    assert.equal(cancelledOta[0].download_token_hash, null);
    assert.equal(cancelledOta[0].download_token_expires_at, null);
    assert.equal(cancelledOta[0].download_token_used_at, null);

    const { rows: history } = await fixture.pool.query(
      `SELECT result, firmware
       FROM device_ota_history
       WHERE dispositivo_codigo = $1 AND result = 'cancelled'`,
      [device.deviceId],
    );
    assert.equal(history.length, 1);
    assert.equal(history[0].firmware, releaseVersion);
    const cancellationAudit = await fixture.pool.query(
      `SELECT detalle FROM auditoria
       WHERE entidad_id = $1 AND accion = 'ota.cancelada'`,
      [device.deviceId],
    );
    assert.equal(cancellationAudit.rows.length, 1);
    assert.doesNotMatch(cancellationAudit.rows[0].detalle, /(token|secret|hash|[a-f0-9]{64})/i);
    assert.equal(cancellationLogs.includes('No se pudo limpiar el retained OTA'), true);
    for (const sensitiveValue of sensitiveValues) {
      assert.equal(cancellationLogs.includes(sensitiveValue), false);
      assert.equal(JSON.stringify(cancellationAudit.rows).includes(sensitiveValue), false);
    }

    const claimAfterCancel = await claim(device);
    assert.equal(claimAfterCancel.status, 403);
    const downloadAfterCancel = await download(releaseVersion, token);
    assert.equal(downloadAfterCancel.status, 401);
    assert.equal(await bodyText(downloadAfterCancel), JSON.stringify(ERROR_TOKEN));
  });

  test('DELETE exitoso conserva el cuerpo habitual sin advertencia', async () => {
    const device = await createDevice();
    const originalClear = mqttClient.limpiarOtaDesired;
    const originalCancel = mqttClient.cancelarOta;
    mqttClient.limpiarOtaDesired = async () => ({ cleared: true });
    mqttClient.cancelarOta = async (options) => {
      const cancelled = await service.cancelarOta(options);
      if (!cancelled || cancelled.cancelled === false) return cancelled;
      await mqttClient.limpiarOtaDesired({
        clienteId: options.clienteId,
        dispositivoCodigo: options.codigo,
      });
      return cancelled;
    };
    try {
      const response = await fetch(`${origin}/api/dispositivos/${device.deviceId}/ota`, {
        method: 'DELETE',
        headers: {
          Authorization: fixture.signToken(fixture.seed.users.a),
        },
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { estado: 'sin_ota' });
    } finally {
      mqttClient.limpiarOtaDesired = originalClear;
      mqttClient.cancelarOta = originalCancel;
    }
  });

  test('dos descargas simultáneas con el mismo token producen exactamente un 200', async () => {
    const device = await createDevice();
    const { token } = await (await claim(device)).json();
    const responses = await Promise.all([
      download(releaseVersion, token),
      download(releaseVersion, token),
    ]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 401]);
    await Promise.all(responses.map((response) => response.arrayBuffer()));
  });

  test('path traversal en file_path devuelve 500 genérico sin servir archivos externos', async () => {
    const device = await createDevice();
    const { token } = await (await claim(device)).json();
    await fixture.pool.query(
      'UPDATE firmware_release SET file_path = $2 WHERE version = $1',
      [releaseVersion, '../../outside.bin'],
    );
    const response = await download(releaseVersion, token);
    assert.equal(response.status, 500);
    const body = await response.text();
    assert.equal(body, JSON.stringify({ error: 'No se pudo descargar el firmware' }));
    assert.equal(body.includes('outside.bin'), false);
    await fixture.pool.query(
      'UPDATE firmware_release SET file_path = $2 WHERE version = $1',
      [releaseVersion, `${releaseVersion}.bin`],
    );
  });

  test('archivo firmware ausente devuelve 500 genérico sin revelar la ruta', async () => {
    const device = await createDevice();
    const { token } = await (await claim(device)).json();
    const firmwarePath = path.join(firmwareDirectory, `${releaseVersion}.bin`);
    await fs.unlink(firmwarePath);
    try {
      const response = await download(releaseVersion, token);
      assert.equal(response.status, 500);
      assert.equal(
        await response.text(),
        JSON.stringify({ error: 'No se pudo descargar el firmware' }),
      );
    } finally {
      await fs.writeFile(firmwarePath, releaseBytes);
    }
  });

  test('el dispositivo de otro cliente no puede reclamar ni descargar el release ajeno', async () => {
    const deviceA = await createDevice({ client: 'a', firmware: releaseVersion });
    const deviceB = await createDevice({ client: 'b', firmware: otherReleaseVersion });
    const wrongClaim = await claim(deviceB, { firmware: releaseVersion });
    assert.equal(wrongClaim.status, 403);

    const ownClaim = await claim(deviceB, { firmware: otherReleaseVersion });
    assert.equal(ownClaim.status, 200);
    const { token } = await ownClaim.json();
    const wrongDownload = await download(releaseVersion, token);
    assert.equal(wrongDownload.status, 403);

    const adminTokenB = fixture.signToken(fixture.seed.users.b);
    const adminView = await fetch(`${origin}/api/dispositivos/${deviceA.deviceId}/ota`, {
      headers: { Authorization: adminTokenB },
    });
    assert.equal(adminView.status, 404);
  });

  test('credenciales y tickets no aparecen en logs ni auditoría', async () => {
    const device = await createDevice();
    const tokenBody = {};
    const logs = await captureLogs(async () => {
      const claimed = await claim(device);
      tokenBody.value = await claimed.json();
      const rejected = await claim(device, {
        secret: crypto.randomBytes(32).toString('hex'),
        ip: IP_A,
      });
      assert.equal(rejected.status, 401);
      const invalidDownload = await download(releaseVersion, crypto.randomBytes(32).toString('hex'));
      assert.equal(invalidDownload.status, 401);
    });
    const { rows } = await fixture.pool.query(
      `SELECT detalle FROM auditoria
       WHERE entidad_id = $1`,
      [device.deviceId],
    );
    const auditText = JSON.stringify(rows);
    const tokenHash = crypto.createHash('sha256').update(tokenBody.value.token).digest('hex');
    const factorySecretHash = hashFactorySecret(device.secret);
    for (const sensitiveValue of [
      device.secret,
      factorySecretHash,
      tokenBody.value.token,
      tokenHash,
      releaseHash,
    ]) {
      assert.equal(logs.includes(sensitiveValue), false);
      assert.equal(auditText.includes(sensitiveValue), false);
    }
  });
});
