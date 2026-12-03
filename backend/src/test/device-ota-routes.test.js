const assert = require('node:assert/strict');
const test = require('node:test');
const { createRealtimeFixture } = require('./realtime.test-support');

async function request(baseUrl, route, { token, method = 'GET', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('rutas OTA admin validan roles, tenant, estados, cancelación y auditoría', async () => {
  const fixture = await createRealtimeFixture();
  const baseUrl = `http://127.0.0.1:${fixture.server.address().port}`;
  const mqttClient = require('../mqtt/client');
  const deviceOtaService = require('../services/deviceOta.service');
  const originalPublish = mqttClient.publicarOtaDesired;
  const originalClear = mqttClient.limpiarOtaDesired;
  const originalCancel = mqttClient.cancelarOta;
  const mqttCalls = [];
  const clientAId = fixture.seed.clients.a.id;
  const clientBId = fixture.seed.clients.b.id;
  const tokenA = fixture.signToken(fixture.seed.users.a);
  const tokenB = fixture.signToken(fixture.seed.users.b);
  const suffix = Date.now();
  const versions = {
    running: `1.2.${suffix}`,
    first: `2.0.${suffix}`,
    second: `2.1.${suffix}`,
    inactive: `3.0.${suffix}`,
  };
  const deviceCodes = [
    `OTA-ROUTE-MAIN-${suffix}`,
    `OTA-ROUTE-DOWNLOADING-${suffix}`,
    `OTA-ROUTE-NO-RESPONSE-${suffix}`,
    `OTA-ROUTE-STALE-DOWNLOAD-${suffix}`,
    `OTA-ROUTE-APPLIED-${suffix}`,
    `OTA-ROUTE-FAILED-${suffix}`,
    `OTA-ROUTE-INACTIVE-${suffix}`,
  ];
  let commonUser;

  mqttClient.publicarOtaDesired = async (_client, desired) => {
    mqttCalls.push({ type: 'publish', desired });
    return { topic: 'stubbed', payload: desired };
  };
  mqttClient.limpiarOtaDesired = async (target) => {
    mqttCalls.push({ type: 'clear', target });
    return { topic: 'stubbed', cleared: true };
  };
  mqttClient.cancelarOta = async (options) => {
    const cancelled = await deviceOtaService.cancelarOta(options);
    if (cancelled?.cancelled) {
      await mqttClient.limpiarOtaDesired({
        clienteId: options.clienteId,
        dispositivoCodigo: options.codigo,
      });
    }
    return cancelled;
  };

  try {
    await fixture.pool.query(
      `INSERT INTO dispositivos (codigo, nombre, activo, cliente_id, firmware_version)
       SELECT codigo, codigo, true, $2, $3
       FROM unnest($1::text[]) AS codigo`,
      [deviceCodes.slice(0, -1), clientAId, versions.running],
    );
    await fixture.pool.query(
      `INSERT INTO dispositivos (codigo, nombre, activo, cliente_id, firmware_version)
       VALUES ($1, $1, false, $2, $3)`,
      [deviceCodes[deviceCodes.length - 1], clientAId, versions.running],
    );
    await fixture.pool.query(
      `INSERT INTO firmware_release (version, sha256, size_bytes, file_path, active, notes)
       VALUES ($1, $2, 512, $3, true, 'running'),
              ($4, $5, 600, $6, true, 'first'),
              ($7, $8, 700, $9, true, 'second'),
              ($10, $11, 800, $12, false, 'inactive')`,
      [
        versions.running, 'a'.repeat(64), `${versions.running}.bin`,
        versions.first, 'b'.repeat(64), `${versions.first}.bin`,
        versions.second, 'c'.repeat(64), `${versions.second}.bin`,
        versions.inactive, 'd'.repeat(64), `${versions.inactive}.bin`,
      ],
    );
    const commonResult = await fixture.pool.query(
      `INSERT INTO usuarios (username, password_hash, nombre, rol, cliente_id, token_version)
       VALUES ($1, 'fixture-password-hash', 'OTA Common', 'comun', $2, 1)
       RETURNING id, username, cliente_id, token_version`,
      [`ota-common-${Date.now()}`, clientAId],
    );
    commonUser = commonResult.rows[0];
    const commonToken = fixture.signToken(commonUser);
    const otaRoute = (codigo) => `/api/dispositivos/${encodeURIComponent(codigo)}/ota`;

    assert.equal((await request(baseUrl, '/api/firmware/releases')).status, 401);
    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]))).status, 401);
    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]), {
      method: 'POST',
      body: { firmware: versions.first },
    })).status, 401);
    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]), {
      method: 'DELETE',
    })).status, 401);

    assert.equal((await request(baseUrl, '/api/firmware/releases', { token: commonToken })).status, 403);
    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]), { token: commonToken })).status, 403);
    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]), {
      token: commonToken,
      method: 'POST',
      body: { firmware: versions.first },
    })).status, 403);

    const releasesResponse = await request(baseUrl, '/api/firmware/releases', { token: tokenA });
    assert.equal(releasesResponse.status, 200);
    const releases = await releasesResponse.json();
    assert.equal(releases.some((release) => release.version === versions.first), true);
    assert.equal(releases.some((release) => release.version === versions.inactive), false);
    assert.equal(releases.every((release) => /^[0-9a-f]{64}$/.test(release.sha256)), true);

    const invalidBody = await request(baseUrl, otaRoute(deviceCodes[0]), {
      token: tokenA,
      method: 'POST',
      body: { firmware: 'no-semver' },
    });
    assert.equal(invalidBody.status, 400);

    for (const [codigo, firmware] of [
      [fixture.seed.devices.b, versions.first],
      [`OTA-ROUTE-MISSING-${suffix}`, versions.first],
      [deviceCodes[deviceCodes.length - 1], versions.first],
      [deviceCodes[0], versions.inactive],
      [deviceCodes[0], '9.9.9'],
    ]) {
      const response = await request(baseUrl, otaRoute(codigo), {
        token: tokenA,
        method: 'POST',
        body: { firmware },
      });
      assert.equal(response.status, 404);
    }

    await fixture.pool.query(
      `UPDATE dispositivos SET firmware_version = 'desconocida' WHERE codigo = $1`,
      [deviceCodes[0]],
    );
    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.first },
    })).status, 422);
    await fixture.pool.query(
      `UPDATE dispositivos SET firmware_version = '1.1.0' WHERE codigo = $1`,
      [deviceCodes[0]],
    );
    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.first },
    })).status, 422);
    await fixture.pool.query(
      `UPDATE dispositivos SET firmware_version = $2 WHERE codigo = $1`,
      [deviceCodes[0], versions.running],
    );

    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.running },
    })).status, 409);

    const accepted = await request(baseUrl, otaRoute(deviceCodes[0]), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.first },
    });
    assert.equal(accepted.status, 202);
    assert.deepEqual(await accepted.json(), {
      version: 1,
      firmware: versions.first,
      estado: 'pendiente',
    });
    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.second },
    })).status, 409);

    const mainStatus = await request(baseUrl, otaRoute(deviceCodes[0]), { token: tokenA });
    assert.equal(mainStatus.status, 200);
    assert.equal((await mainStatus.json()).estado, 'pendiente');
    assert.equal((await request(baseUrl, otaRoute(fixture.seed.devices.a), { token: tokenB })).status, 404);

    assert.equal((await request(baseUrl, otaRoute(fixture.seed.devices.unassigned), {
      token: tokenA,
      method: 'DELETE',
    })).status, 404);
    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]), {
      token: tokenA,
      method: 'DELETE',
    })).status, 200);
    assert.equal((await request(baseUrl, otaRoute(deviceCodes[0]), { token: tokenA })
      .then((response) => response.json())).estado, 'sin_ota');

    const noResponseCode = deviceCodes[2];
    await request(baseUrl, otaRoute(noResponseCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.first },
    });
    await fixture.pool.query(
      `UPDATE device_ota
       SET desired_updated_at = NOW() - INTERVAL '20 minutes'
       WHERE dispositivo_codigo = $1`,
      [noResponseCode],
    );
    assert.equal((await request(baseUrl, otaRoute(noResponseCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.second },
    })).status, 409);
    assert.equal((await request(baseUrl, otaRoute(noResponseCode), {
      token: tokenA,
      method: 'DELETE',
    })).status, 200);

    const downloadingCode = deviceCodes[1];
    await request(baseUrl, otaRoute(downloadingCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.first },
    });
    await deviceOtaService.procesarReporte({
      codigo: downloadingCode,
      clienteId: clientAId,
      report: {
        version: 1,
        firmware: versions.first,
        running: versions.running,
        result: 'downloading',
      },
    });
    assert.equal((await request(baseUrl, otaRoute(downloadingCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.second },
    })).status, 409);
    assert.equal((await request(baseUrl, otaRoute(downloadingCode), {
      token: tokenA,
      method: 'DELETE',
    })).status, 409);

    const staleCode = deviceCodes[3];
    await request(baseUrl, otaRoute(staleCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.first },
    });
    await deviceOtaService.procesarReporte({
      codigo: staleCode,
      clienteId: clientAId,
      report: {
        version: 1,
        firmware: versions.first,
        running: versions.running,
        result: 'downloading',
      },
    });
    await fixture.pool.query(
      `UPDATE device_ota
       SET reported_at = NOW() - (2 * no_response_timeout_seconds + 1) * INTERVAL '1 second'
       WHERE dispositivo_codigo = $1`,
      [staleCode],
    );
    assert.equal((await request(baseUrl, otaRoute(staleCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.second },
    })).status, 409);
    assert.equal((await request(baseUrl, otaRoute(staleCode), {
      token: tokenA,
      method: 'DELETE',
    })).status, 200);

    const appliedCode = deviceCodes[4];
    await request(baseUrl, otaRoute(appliedCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.first },
    });
    await deviceOtaService.procesarReporte({
      codigo: appliedCode,
      clienteId: clientAId,
      report: {
        version: 1,
        firmware: versions.first,
        running: versions.first,
        result: 'applied',
      },
    });
    await fixture.pool.query(
      `UPDATE dispositivos SET firmware_version = $2 WHERE codigo = $1`,
      [appliedCode, versions.first],
    );
    assert.equal((await request(baseUrl, otaRoute(appliedCode), {
      token: tokenA,
      method: 'DELETE',
    })).status, 409);
    assert.equal((await request(baseUrl, otaRoute(appliedCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.first },
    })).status, 409);
    assert.equal((await request(baseUrl, otaRoute(appliedCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.second },
    })).status, 202);
    const afterAppliedRetry = await fixture.pool.query(
      `SELECT desired_version, reported_result, reported_reason, reported_at,
              download_token_hash, download_token_expires_at, download_token_used_at
       FROM device_ota WHERE dispositivo_codigo = $1`,
      [appliedCode],
    );
    assert.equal(Number(afterAppliedRetry.rows[0].desired_version), 2);
    assert.equal(afterAppliedRetry.rows[0].reported_result, null);
    assert.equal(afterAppliedRetry.rows[0].reported_reason, null);
    assert.equal(afterAppliedRetry.rows[0].reported_at, null);
    assert.equal(afterAppliedRetry.rows[0].download_token_hash, null);
    assert.equal(afterAppliedRetry.rows[0].download_token_expires_at, null);
    assert.equal(afterAppliedRetry.rows[0].download_token_used_at, null);

    const failedCode = deviceCodes[5];
    await request(baseUrl, otaRoute(failedCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.first },
    });
    await deviceOtaService.procesarReporte({
      codigo: failedCode,
      clienteId: clientAId,
      report: {
        version: 1,
        firmware: versions.first,
        running: versions.running,
        result: 'failed',
        reason: 'descarga_fallida',
      },
    });
    assert.equal((await request(baseUrl, otaRoute(failedCode), {
      token: tokenA,
      method: 'DELETE',
    })).status, 409);
    assert.equal((await request(baseUrl, otaRoute(failedCode), {
      token: tokenA,
      method: 'POST',
      body: { firmware: versions.first },
    })).status, 202);
    const afterFailedRetry = await fixture.pool.query(
      `SELECT desired_version, reported_result, reported_reason, reported_version,
              reported_firmware, reported_at
       FROM device_ota WHERE dispositivo_codigo = $1`,
      [failedCode],
    );
    assert.equal(Number(afterFailedRetry.rows[0].desired_version), 2);
    assert.equal(afterFailedRetry.rows[0].reported_result, null);
    assert.equal(afterFailedRetry.rows[0].reported_reason, null);
    assert.equal(afterFailedRetry.rows[0].reported_version, null);
    assert.equal(afterFailedRetry.rows[0].reported_firmware, null);
    assert.equal(afterFailedRetry.rows[0].reported_at, null);

    const auditRows = await fixture.pool.query(
      `SELECT accion, detalle
       FROM auditoria
       WHERE cliente_id = $1
         AND accion IN ('ota.solicitada', 'ota.cancelada', 'ota.resultado_terminal')`,
      [clientAId],
    );
    assert.equal(auditRows.rows.some((row) => row.accion === 'ota.solicitada'), true);
    assert.equal(auditRows.rows.some((row) => row.accion === 'ota.cancelada'), true);
    assert.equal(auditRows.rows.some((row) => row.accion === 'ota.resultado_terminal'), true);
    assert.equal(auditRows.rows.every((row) =>
      !/(token|secret|hash|[a-f0-9]{64})/i.test(row.detalle || '')), true);
    const published = mqttCalls.filter((call) => call.type === 'publish');
    assert.equal(published.length > 0, true);
    assert.equal(published.every((call) =>
      !Object.keys(call.desired).some((key) => /token|url/i.test(key))), true);
    assert.equal(mqttCalls.some((call) => call.type === 'clear'), true);
  } finally {
    mqttClient.publicarOtaDesired = originalPublish;
    mqttClient.limpiarOtaDesired = originalClear;
    mqttClient.cancelarOta = originalCancel;
    try {
      await fixture.pool.query('DELETE FROM dispositivos WHERE codigo = ANY($1::text[])', [deviceCodes]);
      await fixture.pool.query(
        'DELETE FROM firmware_release WHERE version = ANY($1::text[])',
        [Object.values(versions)],
      );
      if (commonUser) {
        await fixture.pool.query('DELETE FROM usuarios WHERE id = $1', [commonUser.id]);
      }
    } finally {
      await fixture.close();
    }
  }
});
