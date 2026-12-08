const crypto = require('node:crypto');
const pool = require('../config/db');
const auditoriaService = require('./auditoria.service');

function createServiceError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function obtenerUsuarioActual(client, usuarioId, bloquear = false) {
  const { rows } = await client.query(
    `SELECT id, username, rol, cliente_id
     FROM usuarios
     WHERE id = $1${bloquear ? ' FOR UPDATE' : ''}`,
    [usuarioId],
  );
  const user = rows[0];
  if (!user || !['admin', 'comun'].includes(user.rol) || !user.cliente_id) {
    throw createServiceError(403, 'No tenés permisos para gestionar credenciales MCP');
  }
  return user;
}

function crearSecreto() {
  const secreto = `mcp_${crypto.randomBytes(32).toString('hex')}`;
  return { secreto, prefijo: secreto.slice(0, 12) };
}

function hashSecreto(secreto) {
  return crypto.createHash('sha256').update(secreto, 'utf8').digest('hex');
}

async function crear({ usuarioId, nombre }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const user = await obtenerUsuarioActual(client, usuarioId, true);
    const { rows: countRows } = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM mcp_credentials
       WHERE usuario_id = $1
         AND revocada_en IS NULL
         AND vence_en > NOW()`,
      [user.id],
    );
    if (countRows[0].count >= 2) {
      throw createServiceError(409, 'Ya tenés el máximo de dos credenciales MCP activas');
    }

    const { secreto, prefijo } = crearSecreto();
    const { rows } = await client.query(
      `INSERT INTO mcp_credentials
         (usuario_id, cliente_id, nombre, secreto_hash, prefijo, vence_en)
       VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '90 days')
       RETURNING id, nombre, prefijo, creado_en, vence_en`,
      [user.id, user.cliente_id, nombre, hashSecreto(secreto), prefijo],
    );
    await auditoriaService.registrarEnTransaccion(client, {
      clienteId: user.cliente_id,
      usuarioId: user.id,
      usuarioUsername: user.username,
      accion: 'crear_credencial_mcp',
      entidad: 'credencial_mcp',
      entidadId: String(rows[0].id),
      detalle: 'Credencial MCP creada',
    });
    await client.query('COMMIT');
    return {
      credential: rows[0],
      secreto,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function listar(usuarioId) {
  await obtenerUsuarioActual(pool, usuarioId);
  const { rows } = await pool.query(
    `SELECT id, nombre, prefijo, creado_en, vence_en, revocada_en, ultimo_uso,
            (revocada_en IS NULL AND vence_en > NOW()) AS activa
     FROM mcp_credentials
     WHERE usuario_id = $1
     ORDER BY creado_en DESC, id DESC`,
    [usuarioId],
  );
  return rows;
}

async function revocar(id, usuarioId) {
  if (!/^[1-9]\d*$/.test(String(id))) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const user = await obtenerUsuarioActual(client, usuarioId);
    const { rows: updated } = await client.query(
      `UPDATE mcp_credentials
       SET revocada_en = NOW()
       WHERE id = $1 AND usuario_id = $2 AND revocada_en IS NULL
       RETURNING id, nombre, prefijo`,
      [id, usuarioId],
    );
    if (updated[0]) {
      await auditoriaService.registrarEnTransaccion(client, {
        clienteId: user.cliente_id,
        usuarioId: user.id,
        usuarioUsername: user.username,
        accion: 'revocar_credencial_mcp',
        entidad: 'credencial_mcp',
        entidadId: String(updated[0].id),
        detalle: 'Credencial MCP revocada',
      });
      await client.query('COMMIT');
      return { credential: updated[0], changed: true };
    }

    const { rows: existing } = await client.query(
      `SELECT id, nombre, prefijo
       FROM mcp_credentials
       WHERE id = $1 AND usuario_id = $2`,
      [id, usuarioId],
    );
    await client.query('COMMIT');
    if (!existing[0]) return null;
    return { credential: existing[0], changed: false };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function autenticar(secreto) {
  if (typeof secreto !== 'string' || secreto.length > 200) return null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT c.id AS credencial_id, u.id AS usuario_id, u.username,
              u.rol, u.cliente_id
       FROM mcp_credentials c
       JOIN usuarios u ON u.id = c.usuario_id
       WHERE c.secreto_hash = $1
         AND c.revocada_en IS NULL
         AND c.vence_en > NOW()
       FOR UPDATE OF c, u`,
      [hashSecreto(secreto)],
    );
    if (!rows[0]) {
      await client.query('COMMIT');
      return null;
    }

    const identity = rows[0];
    const { rowCount } = await client.query(
      `UPDATE mcp_credentials
       SET ultimo_uso = NOW()
       WHERE id = $1 AND revocada_en IS NULL AND vence_en > NOW()`,
      [identity.credencial_id],
    );
    if (rowCount !== 1) {
      await client.query('COMMIT');
      return null;
    }
    await client.query('COMMIT');
    return identity;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  crear,
  listar,
  revocar,
  autenticar,
};
