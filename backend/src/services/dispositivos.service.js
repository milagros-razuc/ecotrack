const crypto = require('crypto');
const pool = require('../config/db');
const auditoriaService = require('./auditoria.service');

function generarTokenReclamo() {
  return crypto.randomBytes(32).toString('hex');
}

function hashTokenReclamo(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

async function provisionar({ codigo, auditoria, client: providedClient } = {}) {
  const token = generarTokenReclamo();
  const tokenHash = hashTokenReclamo(token);
  const client = providedClient || await pool.connect();
  const ownsTransaction = !providedClient;
  try {
    if (ownsTransaction) await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO dispositivos
        (codigo, nombre, ubicacion, activo, cliente_id, token_reclamo_hash, reclamado_en)
       VALUES ($1, NULL, NULL, false, NULL, $2, NULL)
       ON CONFLICT (codigo) DO NOTHING
       RETURNING codigo`,
      [codigo, tokenHash]
    );
    if (result.rowCount === 0) {
      if (ownsTransaction) await client.query('ROLLBACK');
      return { error: 'El código de dispositivo ya existe' };
    }
    if (ownsTransaction) await client.query('COMMIT');
    if (auditoria && ownsTransaction) {
      await auditoriaService.registrarOperacionDispositivo({
        ...auditoria,
        accion: 'aprovisionar_dispositivo',
        codigo,
      });
    }
    return { codigo, token };
  } catch (err) {
    if (ownsTransaction) await client.query('ROLLBACK');
    throw err;
  } finally {
    if (ownsTransaction) client.release();
  }
}

async function rotarToken({ codigo, auditoria } = {}) {
  const token = generarTokenReclamo();
  const tokenHash = hashTokenReclamo(token);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE dispositivos
       SET token_reclamo_hash = $2, reclamado_en = NULL
       WHERE codigo = $1 AND cliente_id IS NULL
       RETURNING codigo`,
      [codigo, tokenHash]
    );
    if (result.rowCount === 0) {
      await client.query('ROLLBACK');
      return { error: 'El dispositivo no existe o tiene dueño' };
    }
    await client.query('COMMIT');
    if (auditoria) {
      await auditoriaService.registrarOperacionDispositivo({
        ...auditoria,
        accion: 'rotar_token_dispositivo',
        codigo,
      });
    }
    return { codigo, token };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Da de alta el dispositivo si no existe, y actualiza su última conexión.
// Se llama en cada mensaje MQTT recibido. El dispositivo llega SIN cliente
// asociado (cliente_id queda NULL): permanece "sin asignar" hasta que un
// admin lo reclama para su cliente vía POST /api/dispositivos con el mismo
// código (ver crearOActualizar).
async function registrarConexion(codigo, recibidaEn = new Date()) {
  await pool.query(
    `INSERT INTO dispositivos (codigo, nombre, ubicacion, ultima_conexion)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (codigo)
     DO UPDATE SET ultima_conexion = EXCLUDED.ultima_conexion`,
    [codigo, `Dispositivo ${codigo}`, 'Sin asignar', recibidaEn]
  );
}

// Chequea el estado de "activo" antes de procesar un mensaje MQTT.

async function estaActivo(codigo) {
  const result = await pool.query('SELECT activo FROM dispositivos WHERE codigo = $1', [codigo]);
  if (result.rows.length === 0) return null;
  return result.rows[0].activo;
}

async function obtenerClienteId(codigo) {
  const result = await pool.query(
    'SELECT cliente_id FROM dispositivos WHERE codigo = $1',
    [codigo]
  );
  return result.rows[0]?.cliente_id ?? null;
}

async function obtenerContextoLectura(codigo) {
  const result = await pool.query(
    `SELECT activo, cliente_id, reclamado_en
     FROM dispositivos
     WHERE codigo = $1`,
    [codigo]
  );
  return result.rows[0] || null;
}

async function guardarReporteFirmware({ dispositivoCodigo, version, reportadaEn = new Date() }) {
  const result = await pool.query(
    `UPDATE dispositivos
     SET firmware_version = $2, firmware_reported_at = $3
     WHERE codigo = $1 AND activo = true
     RETURNING codigo`,
    [dispositivoCodigo, version, reportadaEn]
  );
  return result.rowCount > 0;
}

function formatearVersionFirmware(dispositivo) {
  return {
    ...dispositivo,
    firmware_version: dispositivo.firmware_version || 'desconocida',
    firmware_reported_at: dispositivo.firmware_reported_at || null,
  };
}

async function listar(clienteId) {
  const result = await pool.query(
    `SELECT id, codigo, nombre, ubicacion, activo, creado_en, ultima_conexion,
            cliente_id, reclamado_en, firmware_version, firmware_reported_at
     FROM dispositivos
     WHERE activo = true AND cliente_id = $1
     ORDER BY creado_en DESC`,
    [clienteId]
  );
  return result.rows.map(formatearVersionFirmware);
}

async function listarConEstado(clienteId) {
  const result = await pool.query(
    `SELECT d.id, d.codigo, d.nombre, d.ubicacion, d.activo, d.creado_en, d.ultima_conexion,
      d.cliente_id, d.reclamado_en, d.firmware_version, d.firmware_reported_at,
      COALESCE(alertas_abiertas.cantidad, 0)::INTEGER AS alertas_abiertas,
      CASE
        WHEN d.ultima_conexion IS NULL THEN 'nunca_conectado'
        WHEN d.ultima_conexion > NOW() - INTERVAL '2 minutes' THEN 'online'
        ELSE 'offline'
      END AS estado
    FROM dispositivos d
    LEFT JOIN (
      SELECT dispositivo_codigo, COUNT(*) AS cantidad
      FROM alertas
      WHERE cliente_id = $1 AND estado = 'pendiente'
      GROUP BY dispositivo_codigo
    ) alertas_abiertas ON alertas_abiertas.dispositivo_codigo = d.codigo
    WHERE d.activo = true AND d.cliente_id = $1
    ORDER BY d.ultima_conexion DESC NULLS LAST`,
    [clienteId]
  );
  return result.rows.map(formatearVersionFirmware);
}

async function listarVersionesPorCliente(clienteId) {
  return listar(clienteId);
}

async function listarDesiredVigentes() {
  const { rows } = await pool.query(
    `SELECT d.codigo, d.cliente_id,
            s.desired_value, s.desired_version
       FROM dispositivos d
       JOIN device_shadow s ON s.dispositivo_codigo = d.codigo
      WHERE d.activo = true
        AND d.cliente_id IS NOT NULL
      ORDER BY d.codigo`,
  );
  return rows.map((row) => ({
    codigo: row.codigo,
    clienteId: row.cliente_id,
    value: Number(row.desired_value),
    version: Number(row.desired_version),
  }));
}

// Reclama un dispositivo previamente aprovisionado para el cliente autenticado.

async function reclamar({ codigo, nombre, ubicacion, token, clienteId, actor = null }) {
  const tokenHash = hashTokenReclamo(token);
  const client = await pool.connect();
  let oldClientId = null;
  try {
    await client.query('BEGIN');
    const owner = await client.query(
      `SELECT cliente_id
       FROM dispositivos
       WHERE codigo = $1
       FOR UPDATE`,
      [codigo],
    );
    if (owner.rowCount > 0) oldClientId = owner.rows[0].cliente_id;

    const result = await client.query(
      `INSERT INTO dispositivos (codigo, nombre, ubicacion, activo, cliente_id, token_reclamo_hash, reclamado_en)
       SELECT $1::varchar, $2::varchar, $3::varchar, true, $4::int, NULL, NOW()
       WHERE EXISTS (SELECT 1 FROM dispositivos WHERE codigo = $1::varchar)
       ON CONFLICT (codigo) DO UPDATE
         SET nombre = EXCLUDED.nombre,
             ubicacion = EXCLUDED.ubicacion,
             activo = true,
             cliente_id = EXCLUDED.cliente_id,
             token_reclamo_hash = NULL,
             reclamado_en = EXCLUDED.reclamado_en
       WHERE dispositivos.cliente_id IS NULL
         AND dispositivos.token_reclamo_hash = $5::varchar
       RETURNING codigo, reclamado_en AS "reclamadoEn"`,
      [codigo, nombre || null, ubicacion || null, clienteId, tokenHash],
    );

    if (result.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    await limpiarYCrearSnapshot({
      codigo,
      newClientId: clienteId,
      client,
    });
    if (actor?.usuarioId) {
      await auditoriaService.registrarEnTransaccion(client, {
        clienteId,
        usuarioId: actor.usuarioId,
        usuarioUsername: actor.usuarioUsername,
        actorTipo: actor.actorTipo || 'tenant',
        accion: 'reclamar_dispositivo',
        entidad: 'dispositivo',
        entidadId: codigo,
        detalle: `Nombre: ${nombre || '—'} · Ubicación: ${ubicacion || '—'}`,
      });
    }
    await client.query('COMMIT');

    if (oldClientId !== null && oldClientId !== clienteId) {
      try {
        await limpiarRetenidoAnterior({
          codigo,
          oldClientId,
          newClientId: clienteId,
        });
      } catch (error) {
        console.error(`No se pudo limpiar el shadow retenido de ${codigo}: ${error.message}`);
      }
    }
    try {
      const shadowResult = await client.query(
        `SELECT desired_value, desired_version
         FROM device_shadow
         WHERE dispositivo_codigo = $1`,
        [codigo],
      );
      const shadow = shadowResult.rows[0];
      if (shadow) {
        const mqttClientModule = require('../mqtt/client');
        await mqttClientModule.publicarDesired(null, {
          clienteId,
          dispositivoCodigo: codigo,
          value: Number(shadow.desired_value),
          version: Number(shadow.desired_version),
        });
      }
    } catch (error) {
      console.error(`No se pudo publicar el desired retenido de ${codigo}: ${error.message}`);
    }
    return { ok: true, ...result.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Compatibilidad para fixtures internas que preparan datos históricos sin
// pasar por el endpoint protegido de reclamo.
async function crearOActualizar({ codigo, nombre, ubicacion, clienteId }) {
  const result = await pool.query(
    `INSERT INTO dispositivos (codigo, nombre, ubicacion, activo, cliente_id)
     VALUES ($1, $2, $3, true, $4)
     ON CONFLICT (codigo) DO UPDATE
       SET nombre = $2, ubicacion = $3, activo = true, cliente_id = $4
       WHERE dispositivos.cliente_id IS NULL OR dispositivos.cliente_id = $4
     RETURNING cliente_id`,
    [codigo, nombre, ubicacion, clienteId]
  );

  if (result.rowCount === 0) {
    return { error: 'Ese código de dispositivo ya pertenece a otro cliente' };
  }
  return { ok: true };
}

async function limpiarYCrearSnapshot({ codigo, newClientId, client }) {
  await client.query(
    `DELETE FROM device_shadow WHERE dispositivo_codigo = $1`,
    [codigo],
  );
  await client.query(
    `INSERT INTO device_shadow
       (dispositivo_codigo, desired_key, desired_value, desired_version,
        desired_updated_at, desired_updated_by, no_response_timeout_seconds)
     VALUES ($1, 'measurement_interval', 10, 1, NOW(), NULL, 60)`,
    [codigo],
  );
  await client.query(
    `INSERT INTO device_shadow_history
       (dispositivo_codigo, cliente_id, actor_type, actor_id, desired_version,
        previous_value, new_value, result)
     VALUES ($1, $2, 'sistema', NULL, 1, NULL, 10, 'accepted')`,
    [codigo, newClientId],
  );
}

async function limpiarRetenidoAnterior({ codigo, oldClientId, newClientId }) {
  if (oldClientId === null || oldClientId === undefined || oldClientId === newClientId) return;
  const mqttClientModule = require('../mqtt/client');
  await mqttClientModule.limpiarDesired({
    clienteId: oldClientId,
    dispositivoCodigo: codigo,
  });
}

// Baja lógica transaccional, restringida al cliente dueño del dispositivo:
// libera el dispositivo y elimina sus umbrales sin tocar el histórico.
async function eliminar(codigo, clienteId, actor = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owner = await client.query(
      `SELECT cliente_id
       FROM dispositivos
       WHERE codigo = $1 AND cliente_id = $2
       FOR UPDATE`,
      [codigo, clienteId],
    );
    if (owner.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const oldClientId = owner.rows[0].cliente_id;
    const deviceOtaService = require('./deviceOta.service');
    const cancelledOta = await deviceOtaService.cancelarOtaEnTransaccion({
      client,
      codigo,
      clienteId: oldClientId,
      actorId: actor?.usuarioId ?? null,
      actorUsername: actor?.usuarioUsername ?? null,
      actorType: actor?.usuarioId ? 'usuario' : 'sistema',
      reason: 'baja_dispositivo',
    });
    if (cancelledOta) {
      const mqttClientModule = require('../mqtt/client');
      await mqttClientModule.limpiarOtaDesired({
        clienteId: oldClientId,
        dispositivoCodigo: codigo,
      });
    }

    const result = await client.query(
      `UPDATE dispositivos
       SET cliente_id = NULL, activo = false, nombre = NULL, ubicacion = NULL,
           token_reclamo_hash = NULL
       WHERE codigo = $1 AND cliente_id = $2
       RETURNING codigo`,
      [codigo, oldClientId]
    );
    if (result.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    await client.query('DELETE FROM umbrales WHERE dispositivo_codigo = $1', [codigo]);
    await client.query('DELETE FROM device_shadow WHERE dispositivo_codigo = $1', [codigo]);
    if (actor?.usuarioId) {
      await auditoriaService.registrarEnTransaccion(client, {
        clienteId,
        usuarioId: actor.usuarioId,
        usuarioUsername: actor.usuarioUsername,
        actorTipo: actor.actorTipo || 'tenant',
        accion: 'baja_dispositivo',
        entidad: 'dispositivo',
        entidadId: codigo,
        detalle: JSON.stringify({ motivo: 'baja_dispositivo' }),
      });
    }
    await client.query('COMMIT');
    try {
      const mqttClientModule = require('../mqtt/client');
      console.info(`Limpiando shadow retenido: device=${codigo}, cliente=${clienteId}`);
      await mqttClientModule.limpiarDesired({
        clienteId,
        dispositivoCodigo: codigo,
      });
    } catch (error) {
      console.error(`No se pudo limpiar el shadow retenido de ${codigo}: ${error.message}`);
    }
    return result.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  generarTokenReclamo,
  hashTokenReclamo,
  provisionar,
  rotarToken,
  registrarConexion,
  listar,
  listarConEstado,
  reclamar,
  crearOActualizar,
  limpiarYCrearSnapshot,
  limpiarRetenidoAnterior,
  eliminar,
  estaActivo,
  obtenerClienteId,
  obtenerContextoLectura,
  guardarReporteFirmware,
  formatearVersionFirmware,
  listarVersionesPorCliente,
  listarDesiredVigentes,
};
