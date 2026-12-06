const pool = require('../config/db');

async function listar(dispositivoCodigo, clienteId) {
  const params = [clienteId];
  let where = 'd.cliente_id = $1 AND d.activo = true';
  if (dispositivoCodigo) {
    params.push(dispositivoCodigo);
    where += ` AND u.dispositivo_codigo = $${params.length}`;
  }
  const result = await pool.query(
    `SELECT u.* FROM umbrales u
     JOIN dispositivos d ON u.dispositivo_codigo = d.codigo
     WHERE ${where}
     ORDER BY u.dispositivo_codigo, u.variable`,
    params
  );
  return result.rows;
}

// Usado internamente (motor de alertas al procesar un mensaje MQTT), no
// depende de un usuario logueado: no se filtra por cliente_id a propósito.
async function obtener(dispositivoCodigo, variable) {
  const result = await pool.query(
    `SELECT u.*
     FROM umbrales u
     JOIN dispositivos d ON d.codigo = u.dispositivo_codigo
     WHERE u.dispositivo_codigo = $1
       AND u.variable = $2
       AND d.activo = true
       AND d.cliente_id IS NOT NULL`,
    [dispositivoCodigo, variable]
  );
  return result.rows[0] || null;
}

async function crearOActualizar({ dispositivoCodigo, variable, umbralMin, umbralMax, notificacionesActivas, telegramActivo, clienteId }) {
  const { rows: dispositivo } = await pool.query(
    'SELECT cliente_id FROM dispositivos WHERE codigo = $1',
    [dispositivoCodigo]
  );
  if (!dispositivo[0] || dispositivo[0].cliente_id !== clienteId) {
    return { error: 'Dispositivo no encontrado' };
  }

  const notificaciones = notificacionesActivas === undefined ? true : notificacionesActivas;
  const telegram = telegramActivo === undefined ? null : telegramActivo;
  await pool.query(
    `INSERT INTO umbrales (dispositivo_codigo, variable, umbral_min, umbral_max, notificaciones_activas, telegram_activo)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, FALSE))
     ON CONFLICT (dispositivo_codigo, variable)
     DO UPDATE SET umbral_min = $3, umbral_max = $4, notificaciones_activas = $5,
       telegram_activo = COALESCE($6, umbrales.telegram_activo)`,
    [dispositivoCodigo, variable, umbralMin, umbralMax, notificaciones, telegram]
  );
  return { ok: true };
}

module.exports = { listar, obtener, crearOActualizar };
