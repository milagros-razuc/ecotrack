const pool = require('../config/db');
const { otaDesiredSchema, otaReportedSchema } = require('../schemas');
const auditoriaService = require('./auditoria.service');

const MIN_FIRMWARE_VERSION = process.env.OTA_MIN_FIRMWARE_VERSION || '1.2.0';
const NO_RESPONSE_TIMEOUT = Number(process.env.OTA_NO_RESPONSE_TIMEOUT_SECONDS || 300);

function semverParts(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version || ''));
  return match ? match.slice(1).map(Number) : null;
}

function isFirmwareAtLeast(version, minimum) {
  const current = semverParts(version);
  const floor = semverParts(minimum);
  if (!current || !floor) return false;
  for (let i = 0; i < 3; i += 1) {
    if (current[i] !== floor[i]) return current[i] > floor[i];
  }
  return true;
}

function deriveOtaState({ ota, firmwareVersion, now = new Date() }) {
  if (!isFirmwareAtLeast(firmwareVersion, MIN_FIRMWARE_VERSION)) return 'no_soportado';
  if (!ota || ota.desired_release_id === null) return 'sin_ota';

  const timeoutSeconds = Number(ota.no_response_timeout_seconds) || NO_RESPONSE_TIMEOUT;
  if (Number(ota.reported_version) === Number(ota.desired_version)) {
    if (ota.reported_result === 'applied'
        && ota.reported_firmware === ota.desired_firmware) {
      return 'aplicada';
    }
    if (ota.reported_result === 'rejected' || ota.reported_result === 'failed') {
      return 'fallida';
    }
    if (ota.reported_result === 'downloading') {
      const reportedAt = ota.reported_at ? new Date(ota.reported_at) : null;
      if (reportedAt && !Number.isNaN(reportedAt.getTime())
          && now.getTime() - reportedAt.getTime() >= 2 * timeoutSeconds * 1000) {
        return 'sin_respuesta';
      }
      return 'descargando';
    }
  }

  const updatedAt = ota.desired_updated_at ? new Date(ota.desired_updated_at) : null;
  if (updatedAt && !Number.isNaN(updatedAt.getTime())) {
    const elapsedSeconds = (now.getTime() - updatedAt.getTime()) / 1000;
    if (elapsedSeconds >= Math.max(30, timeoutSeconds)) return 'sin_respuesta';
  }
  return 'pendiente';
}

async function solicitarOta({
  codigo,
  firmware,
  actorId,
  actorUsername = null,
  clienteId,
  now = new Date(),
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const deviceResult = await client.query(
      `SELECT d.codigo, d.cliente_id, d.activo, d.firmware_version
       FROM dispositivos d
       WHERE d.codigo = $1 AND d.cliente_id = $2
       FOR UPDATE OF d`,
      [codigo, clienteId],
    );
    if (deviceResult.rowCount === 0) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'not_found' };
    }
    const device = deviceResult.rows[0];
    if (!device.activo) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'inactive' };
    }
    if (!isFirmwareAtLeast(device.firmware_version, MIN_FIRMWARE_VERSION)) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'unsupported' };
    }

    const releaseResult = await client.query(
      `SELECT id, version, sha256, size_bytes, active
       FROM firmware_release
       WHERE version = $1`,
      [firmware],
    );
    if (releaseResult.rowCount === 0 || !releaseResult.rows[0].active) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'release_not_found' };
    }

    if (device.firmware_version === firmware) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'already_running' };
    }

    const otaResult = await client.query(
      `SELECT o.*, fr.version AS desired_firmware
       FROM device_ota o
       LEFT JOIN firmware_release fr ON fr.id = o.desired_release_id
       WHERE o.dispositivo_codigo = $1
       FOR UPDATE OF o`,
      [codigo],
    );
    const ota = otaResult.rows[0] || null;
    const state = deriveOtaState({
      ota,
      firmwareVersion: device.firmware_version,
      now,
    });
    if (['pendiente', 'descargando', 'sin_respuesta'].includes(state)) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'ota_in_progress' };
    }

    const nextVersion = ota ? Number(ota.desired_version) + 1 : 1;
    if (ota) {
      await client.query(
        `UPDATE device_ota
         SET desired_release_id = $2,
             desired_version = $3,
             desired_updated_at = NOW(),
             desired_updated_by = $4,
             reported_firmware = NULL,
             reported_result = NULL,
             reported_version = NULL,
             reported_reason = NULL,
             reported_at = NULL,
             download_token_hash = NULL,
             download_token_expires_at = NULL,
             download_token_used_at = NULL
         WHERE dispositivo_codigo = $1`,
        [codigo, releaseResult.rows[0].id, nextVersion, actorId],
      );
    } else {
      await client.query(
        `INSERT INTO device_ota
           (dispositivo_codigo, desired_release_id, desired_version,
            desired_updated_at, desired_updated_by)
         VALUES ($1, $2, $3, NOW(), $4)`,
        [codigo, releaseResult.rows[0].id, nextVersion, actorId],
      );
    }

    await client.query(
      `INSERT INTO device_ota_history
         (dispositivo_codigo, cliente_id, actor_type, actor_id,
          desired_version, firmware, result)
       VALUES ($1, $2, 'usuario', $3, $4, $5, 'requested')`,
      [codigo, clienteId, String(actorId), nextVersion, firmware],
    );
    await auditoriaService.registrarEnTransaccion(client, {
      clienteId,
      usuarioId: actorId,
      usuarioUsername: actorUsername,
      actorTipo: 'tenant',
      accion: 'ota.solicitada',
      entidad: 'device_ota',
      entidadId: codigo,
      detalle: JSON.stringify({
        dispositivo: codigo,
        versionDeseada: nextVersion,
        firmware,
      }),
    });

    await client.query('COMMIT');
    return {
      ok: true,
      version: nextVersion,
      firmware,
      sha256: releaseResult.rows[0].sha256,
      size: Number(releaseResult.rows[0].size_bytes),
      estado: 'pendiente',
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function procesarReporte({ codigo, clienteId, report }) {
  let parsed;
  try {
    parsed = otaReportedSchema.parse(report);
  } catch {
    return { ignored: true, reason: 'invalid_report' };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT d.codigo, d.cliente_id, d.activo, o.*
       FROM dispositivos d
       JOIN device_ota o ON o.dispositivo_codigo = d.codigo
       WHERE d.codigo = $1 AND d.cliente_id = $2
       FOR UPDATE OF d, o`,
      [codigo, clienteId],
    );
    if (result.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const ota = result.rows[0];
    if (!ota.activo) {
      await client.query('ROLLBACK');
      return { ignored: true, reason: 'inactive' };
    }
    if (parsed.version !== Number(ota.desired_version)) {
      await client.query('ROLLBACK');
      return { ignored: true, reason: 'stale_version' };
    }
    if (ota.reported_version !== null
        && parsed.version === Number(ota.reported_version)
        && parsed.firmware === ota.reported_firmware
        && parsed.result === ota.reported_result
        && (parsed.reason || null) === (ota.reported_reason || null)) {
      await client.query('ROLLBACK');
      return { ignored: true, reason: 'duplicate' };
    }

    await client.query(
      `UPDATE device_ota
       SET reported_firmware = $2,
           reported_result = $3,
           reported_version = $4,
           reported_reason = $5,
           reported_at = NOW()
       WHERE dispositivo_codigo = $1`,
      [codigo, parsed.firmware, parsed.result, parsed.version,
        parsed.reason || null],
    );
    await client.query(
      `INSERT INTO device_ota_history
         (dispositivo_codigo, cliente_id, actor_type, actor_id,
          desired_version, firmware, result, reason)
       VALUES ($1, $2, 'dispositivo', $3, $4, $5, $6, $7)`,
      [codigo, clienteId, String(codigo), parsed.version,
        parsed.firmware, parsed.result, parsed.reason || null],
    );
    if (['applied', 'rejected', 'failed'].includes(parsed.result)) {
      await auditoriaService.registrarEnTransaccion(client, {
        clienteId,
        usuarioId: null,
        usuarioUsername: null,
        actorTipo: 'dispositivo',
        accion: 'ota.resultado_terminal',
        entidad: 'device_ota',
        entidadId: codigo,
        detalle: JSON.stringify({
          dispositivo: codigo,
          versionDeseada: parsed.version,
          firmware: parsed.firmware,
          firmwareCorriendo: parsed.running,
          resultado: parsed.result,
          motivo: parsed.reason || null,
        }),
      });
    }

    await client.query('COMMIT');
    return { result: parsed.result, version: parsed.version, firmware: parsed.firmware };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function obtener(codigo, clienteId) {
  let result;
  if (clienteId === null || clienteId === undefined) {
    result = await pool.query(
      `SELECT d.cliente_id, d.activo, d.firmware_version, d.ultima_conexion,
              o.*, fr.version AS desired_firmware
       FROM dispositivos d
       LEFT JOIN device_ota o ON o.dispositivo_codigo = d.codigo
       LEFT JOIN firmware_release fr ON fr.id = o.desired_release_id
       WHERE d.codigo = $1`,
      [codigo],
    );
  } else {
    result = await pool.query(
      `SELECT d.cliente_id, d.activo, d.firmware_version, d.ultima_conexion,
              o.*, fr.version AS desired_firmware
       FROM dispositivos d
       LEFT JOIN device_ota o ON o.dispositivo_codigo = d.codigo
       LEFT JOIN firmware_release fr ON fr.id = o.desired_release_id
       WHERE d.codigo = $1 AND d.cliente_id = $2`,
      [codigo, clienteId],
    );
  }
  if (result.rowCount === 0) return null;
  const ota = result.rows[0];
  if (!ota.activo) return null;
  return {
    ota,
    state: deriveOtaState({
      ota,
      firmwareVersion: ota.firmware_version,
    }),
  };
}

async function obtenerPropietario(codigo) {
  const result = await pool.query(
    `SELECT cliente_id
     FROM dispositivos
     WHERE codigo = $1 AND activo = true`,
    [codigo],
  );
  return result.rowCount > 0 ? result.rows[0].cliente_id : null;
}

async function listarReleasesActivos() {
  const result = await pool.query(
    `SELECT version, sha256, size_bytes AS "sizeBytes",
            notes, created_at AS "createdAt"
     FROM firmware_release
     WHERE active = true
     ORDER BY split_part(version, '.', 1)::numeric,
              split_part(version, '.', 2)::numeric,
              split_part(version, '.', 3)::numeric`,
  );
  return result.rows;
}

async function listarDesiredVigentes(clienteId) {
  const values = [];
  let clienteFilter = '';
  if (clienteId !== undefined && clienteId !== null) {
    values.push(clienteId);
    clienteFilter = 'AND d.cliente_id = $1';
  }
  const result = await pool.query(
    `SELECT d.codigo, d.cliente_id AS "clienteId",
            o.desired_version AS version, fr.version AS firmware,
            fr.sha256, fr.size_bytes AS size,
            o.desired_updated_at AS "updatedAt"
     FROM device_ota o
     JOIN dispositivos d ON d.codigo = o.dispositivo_codigo
     JOIN firmware_release fr ON fr.id = o.desired_release_id
     WHERE d.activo = true
       AND d.cliente_id IS NOT NULL
       AND o.desired_release_id IS NOT NULL
       AND (
         o.reported_version IS DISTINCT FROM o.desired_version
         OR o.reported_result IS NULL
         OR o.reported_result NOT IN ('applied', 'rejected', 'failed')
       )
       ${clienteFilter}
     ORDER BY d.cliente_id, d.codigo`,
    values,
  );
  return result.rows;
}

async function expirarTokens(now = new Date()) {
  const result = await pool.query(
    `UPDATE device_ota
     SET download_token_hash = NULL,
         download_token_expires_at = NULL,
         download_token_used_at = NULL
     WHERE download_token_hash IS NOT NULL
       AND download_token_expires_at <= $1`,
    [now],
  );
  return result.rowCount;
}

async function cancelarOtaEnTransaccion({
  client,
  codigo,
  clienteId,
  actorId = null,
  actorUsername = null,
  actorType = actorId === null ? 'sistema' : 'usuario',
  reason = 'cancelled',
  allowedStates,
}) {
  const result = await client.query(
    `SELECT d.cliente_id, d.firmware_version, o.*,
            fr.version AS desired_firmware
     FROM dispositivos d
     JOIN device_ota o ON o.dispositivo_codigo = d.codigo
     LEFT JOIN firmware_release fr ON fr.id = o.desired_release_id
     WHERE d.codigo = $1 AND d.cliente_id = $2
     FOR UPDATE OF d, o`,
    [codigo, clienteId],
  );
  if (result.rowCount === 0 || result.rows[0].desired_release_id === null) return null;

  const ota = result.rows[0];
  if (allowedStates) {
    const state = deriveOtaState({
      ota,
      firmwareVersion: ota.firmware_version,
    });
    if (!allowedStates.includes(state)) {
      return { cancelled: false, state };
    }
  }
  await client.query(
    `UPDATE device_ota
     SET desired_release_id = NULL,
         download_token_hash = NULL,
         download_token_expires_at = NULL,
         download_token_used_at = NULL
     WHERE dispositivo_codigo = $1`,
    [codigo],
  );
  await client.query(
    `INSERT INTO device_ota_history
       (dispositivo_codigo, cliente_id, actor_type, actor_id,
        desired_version, firmware, result, reason)
     VALUES ($1, $2, $3, $4, $5, $6, 'cancelled', $7)`,
    [codigo, clienteId, actorType, actorId === null ? null : String(actorId),
      ota.desired_version, ota.desired_firmware, reason],
  );
  await auditoriaService.registrarEnTransaccion(client, {
    clienteId,
    usuarioId: actorId,
    usuarioUsername: actorUsername,
    actorTipo: actorType === 'usuario' ? 'tenant' : actorType,
    accion: 'ota.cancelada',
    entidad: 'device_ota',
    entidadId: codigo,
    detalle: JSON.stringify({
      dispositivo: codigo,
      versionDeseada: Number(ota.desired_version),
      firmware: ota.desired_firmware,
      motivo: reason,
    }),
  });
  return {
    codigo,
    clienteId: ota.cliente_id,
    version: Number(ota.desired_version),
    firmware: ota.desired_firmware,
    cancelled: true,
  };
}

async function cancelarOta(params) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cancelled = await cancelarOtaEnTransaccion({ ...params, client });
    if (!cancelled) {
      await client.query('ROLLBACK');
      return null;
    }
    if (cancelled.cancelled === false) {
      await client.query('ROLLBACK');
      return cancelled;
    }
    await client.query('COMMIT');
    return cancelled;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  MIN_FIRMWARE_VERSION,
  NO_RESPONSE_TIMEOUT,
  isFirmwareAtLeast,
  deriveOtaState,
  solicitarOta,
  procesarReporte,
  obtener,
  obtenerPropietario,
  listarReleasesActivos,
  listarDesiredVigentes,
  expirarTokens,
  cancelarOtaEnTransaccion,
  cancelarOta,
};
