const pool = require('../config/db');
const { otaDesiredSchema, otaReportedSchema } = require('../schemas');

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

  if (ota.reported_version === ota.desired_version) {
    if (ota.reported_result === 'applied'
        && ota.reported_firmware === ota.desired_firmware) {
      return 'aplicada';
    }
    if (ota.reported_result === 'rejected' || ota.reported_result === 'failed') {
      return 'fallida';
    }
    if (ota.reported_result === 'downloading') return 'descargando';
  }

  const timeoutSeconds = ota.no_response_timeout_seconds || NO_RESPONSE_TIMEOUT;
  const updatedAt = ota.desired_updated_at ? new Date(ota.desired_updated_at) : null;
  if (updatedAt && !Number.isNaN(updatedAt.getTime())) {
    const elapsedSeconds = (now.getTime() - updatedAt.getTime()) / 1000;
    if (elapsedSeconds >= Math.max(30, timeoutSeconds)) return 'sin_respuesta';
  }
  return 'pendiente';
}

async function solicitarOta({ codigo, firmware, actorId, clienteId }) {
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
      `SELECT *
       FROM device_ota
       WHERE dispositivo_codigo = $1
       FOR UPDATE`,
      [codigo],
    );
    const ota = otaResult.rows[0] || null;
    if (ota?.desired_release_id !== null && ota?.desired_release_id !== undefined) {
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

    await client.query('COMMIT');
    return { ok: true, version: nextVersion, firmware, estado: 'pendiente' };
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

async function cancelarOta({ codigo, clienteId, actorId = null, reason = 'cancelled' }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT d.cliente_id, o.desired_release_id, o.desired_version,
              fr.version AS firmware
       FROM dispositivos d
       JOIN device_ota o ON o.dispositivo_codigo = d.codigo
       LEFT JOIN firmware_release fr ON fr.id = o.desired_release_id
       WHERE d.codigo = $1 AND d.cliente_id = $2
       FOR UPDATE OF d, o`,
      [codigo, clienteId],
    );
    if (result.rowCount === 0 || result.rows[0].desired_release_id === null) {
      await client.query('ROLLBACK');
      return null;
    }

    const ota = result.rows[0];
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
       VALUES ($1, $2, 'sistema', $3, $4, $5, 'cancelled', $6)`,
      [codigo, clienteId, actorId === null ? null : String(actorId),
        ota.desired_version, ota.firmware, reason],
    );
    await client.query('COMMIT');
    return {
      codigo,
      clienteId: ota.cliente_id,
      version: Number(ota.desired_version),
      firmware: ota.firmware,
      cancelled: true,
    };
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
  listarDesiredVigentes,
  expirarTokens,
  cancelarOta,
};
