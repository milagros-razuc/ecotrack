const pool = require('../config/db');
const auditoriaService = require('./auditoria.service');
const {
  shadowDesiredIntervalSchema,
  shadowReportedIntervalSchema,
  firmwareVersionMqttSchema,
} = require('../schemas');

const FACTORY_INTERVAL = Number(process.env.SHADOW_FACTORY_INTERVAL_SECONDS || 10);
const NO_RESPONSE_TIMEOUT = Number(process.env.SHADOW_NO_RESPONSE_TIMEOUT_SECONDS || 60);
const MIN_FIRMWARE_VERSION = process.env.SHADOW_MIN_FIRMWARE_VERSION || '1.1.0';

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

function deriveShadowState({ shadow, firmwareVersion, connectedAt, now = new Date() }) {
  if (!isFirmwareAtLeast(firmwareVersion, MIN_FIRMWARE_VERSION)
      || (connectedAt && !shadow?.reported_at)) {
    return 'no_soportado';
  }
  if (shadow?.rejection_reason && shadow.rejection_at) return 'rechazado';
  if (!shadow) return 'pendiente';
  if (shadow.reported_version === shadow.desired_version
      && shadow.reported_value === shadow.desired_value) {
    return 'sincronizado';
  }

  const timeoutSeconds = shadow.no_response_timeout_seconds || NO_RESPONSE_TIMEOUT;
  const onlineAt = connectedAt ? new Date(connectedAt) : null;
  const elapsedSeconds = onlineAt && !Number.isNaN(onlineAt.getTime())
    ? (now.getTime() - onlineAt.getTime()) / 1000
    : 0;
  return elapsedSeconds >= Math.max(30, timeoutSeconds) ? 'sin_respuesta' : 'pendiente';
}

async function cambiarDesired({ codigo, value, actorId, clienteId }) {
  const desired = shadowDesiredIntervalSchema.parse({
    key: 'measurement_interval',
    value,
    version: 1,
  });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT d.cliente_id, s.*
       FROM dispositivos d
       LEFT JOIN device_shadow s ON s.dispositivo_codigo = d.codigo
       WHERE d.codigo = $1 AND d.activo = true AND d.cliente_id = $2
       FOR UPDATE OF d`,
      [codigo, clienteId],
    );
    if (result.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const actorResult = await client.query(
      'SELECT id, username, rol FROM usuarios WHERE id = $1',
      [actorId],
    );
    const actor = actorResult.rows[0];
    if (!actor) {
      await client.query('ROLLBACK');
      return null;
    }

    const row = result.rows[0];
    let previousValue = null;
    let nextVersion = 1;
    if (row.desired_version === null) {
      await client.query(
        `INSERT INTO device_shadow
           (dispositivo_codigo, desired_key, desired_value, desired_version,
            desired_updated_at, desired_updated_by, no_response_timeout_seconds)
         VALUES ($1, 'measurement_interval', $2, 1, NOW(), NULL, $3)`,
        [codigo, FACTORY_INTERVAL, NO_RESPONSE_TIMEOUT],
      );
      await client.query(
        `INSERT INTO device_shadow_history
           (dispositivo_codigo, cliente_id, actor_type, actor_id, desired_version,
            previous_value, new_value, result)
         VALUES ($1, $2, 'sistema', NULL, 1, NULL, $3, 'accepted')`,
        [codigo, clienteId, FACTORY_INTERVAL],
      );
      previousValue = FACTORY_INTERVAL;
      nextVersion = 2;
      await client.query(
        `UPDATE device_shadow
         SET desired_value = $2,
             desired_version = $3,
             desired_updated_at = NOW(),
             desired_updated_by = $4,
             rejection_reason = NULL,
             rejection_at = NULL
         WHERE dispositivo_codigo = $1`,
        [codigo, desired.value, nextVersion, actorId],
      );
    } else {
      previousValue = Number(row.desired_value);
      nextVersion = Number(row.desired_version) + 1;
      await client.query(
        `UPDATE device_shadow
         SET desired_value = $2,
             desired_version = $3,
             desired_updated_at = NOW(),
             desired_updated_by = $4,
             rejection_reason = NULL,
             rejection_at = NULL
         WHERE dispositivo_codigo = $1`,
        [codigo, desired.value, nextVersion, actorId],
      );
    }
    await client.query(
      `INSERT INTO device_shadow_history
         (dispositivo_codigo, cliente_id, actor_type, actor_id, desired_version,
          previous_value, new_value, result)
       VALUES ($1, $2, 'usuario', $3, $4, $5, $6, 'accepted')`,
      [codigo, clienteId, String(actorId), nextVersion, previousValue, desired.value],
    );
    await auditoriaService.registrarEnTransaccion(client, {
      clienteId,
      usuarioId: actor.id,
      usuarioUsername: actor.username,
      actorTipo: actor.rol === 'platform_admin' ? 'platform_admin' : 'tenant',
      accion: 'shadow.intervalo.actualizado',
      entidad: 'dispositivo',
      entidadId: codigo,
      detalle: JSON.stringify({
        intervalo_anterior: previousValue,
        intervalo_nuevo: desired.value,
        desired_version: nextVersion,
      }),
    });
    await client.query('COMMIT');
    return { value: desired.value, version: nextVersion };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function procesarReporte({ codigo, clienteId, report }) {
  const parsed = shadowReportedIntervalSchema.parse(report);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT s.*
       FROM device_shadow s
       JOIN dispositivos d ON d.codigo = s.dispositivo_codigo
       WHERE s.dispositivo_codigo = $1 AND d.cliente_id = $2
       FOR UPDATE OF s`,
      [codigo, clienteId],
    );
    if (result.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const shadow = result.rows[0];
    if (parsed.version !== Number(shadow.desired_version)) {
      await client.query('ROLLBACK');
      return { ignored: true, reason: 'stale_version' };
    }
    if (shadow.reported_version !== null
        && shadow.reported_value !== null
        && parsed.version === Number(shadow.reported_version)
        && parsed.value === Number(shadow.reported_value)) {
      await client.query('ROLLBACK');
      return { ignored: true, reason: 'duplicate' };
    }

    if (parsed.result === 'rejected') {
      await client.query(
        `UPDATE device_shadow
         SET rejection_reason = $2, rejection_at = NOW()
         WHERE dispositivo_codigo = $1`,
        [codigo, parsed.reason || 'rechazado_por_dispositivo'],
      );
      await client.query(
        `INSERT INTO device_shadow_history
           (dispositivo_codigo, cliente_id, actor_type, actor_id,
            desired_version, previous_value, new_value, result, reason)
         VALUES ($1, $2, 'dispositivo', $3, $4, $5, $6, 'rejected', $7)`,
        [codigo, clienteId, String(codigo), parsed.version,
          shadow.reported_value, parsed.value, parsed.reason || 'rechazado_por_dispositivo'],
      );
    } else {
      await client.query(
        `UPDATE device_shadow
         SET reported_value = $2,
             reported_version = $3,
             reported_at = NOW(),
             rejection_reason = NULL,
             rejection_at = NULL
         WHERE dispositivo_codigo = $1`,
        [codigo, parsed.value, parsed.version],
      );
      await client.query(
        `INSERT INTO device_shadow_history
           (dispositivo_codigo, cliente_id, actor_type, actor_id,
            desired_version, previous_value, new_value, result)
         VALUES ($1, $2, 'dispositivo', $3, $4, $5, $6, 'reported')`,
        [codigo, clienteId, String(codigo), parsed.version,
          shadow.reported_value, parsed.value],
      );
    }
    await client.query('COMMIT');
    return { result: parsed.result, version: parsed.version };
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
      `SELECT s.*, d.cliente_id, d.firmware_version, d.ultima_conexion
       FROM dispositivos d
       LEFT JOIN device_shadow s ON s.dispositivo_codigo = d.codigo
       WHERE d.codigo = $1 AND d.activo = true`,
      [codigo],
    );
  } else {
    result = await pool.query(
      `SELECT s.*, d.cliente_id, d.firmware_version, d.ultima_conexion
       FROM dispositivos d
       LEFT JOIN device_shadow s ON s.dispositivo_codigo = d.codigo
       WHERE d.codigo = $1 AND d.cliente_id = $2 AND d.activo = true`,
      [codigo, clienteId],
    );
  }
  if (result.rowCount === 0) return null;
  const row = result.rows[0];
  if (!row.desired_key) {
    Object.assign(row, {
      desired_key: 'measurement_interval',
      desired_value: FACTORY_INTERVAL,
      desired_version: 1,
      desired_updated_at: null,
      desired_updated_by: null,
      reported_value: null,
      reported_version: null,
      reported_at: null,
      rejection_reason: null,
      rejection_at: null,
      no_response_timeout_seconds: NO_RESPONSE_TIMEOUT,
    });
  }
  const shadow = row;
  return {
    shadow,
    syncState: deriveShadowState({
      shadow,
      firmwareVersion: shadow.firmware_version,
      connectedAt: shadow.ultima_conexion,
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

async function listarDesiredVigentes() {
  const result = await pool.query(
    `SELECT d.codigo, d.cliente_id AS "clienteId",
            s.desired_value AS value, s.desired_version AS version
     FROM dispositivos d
     JOIN device_shadow s ON s.dispositivo_codigo = d.codigo
     WHERE d.activo = true
       AND d.cliente_id IS NOT NULL
     ORDER BY d.cliente_id, d.codigo`,
  );
  return result.rows;
}

module.exports = {
  FACTORY_INTERVAL,
  NO_RESPONSE_TIMEOUT,
  MIN_FIRMWARE_VERSION,
  deriveShadowState,
  cambiarDesired,
  procesarReporte,
  obtener,
  obtenerPropietario,
  listarDesiredVigentes,
};
