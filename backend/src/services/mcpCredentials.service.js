const crypto = require('node:crypto');
const pool = require('../config/db');
const auditoriaService = require('./auditoria.service');

const MAX_INTEGER_ID = 2_147_483_647;

function createServiceError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function obtenerUsuarioActual(client, usuarioId, bloquear = false) {
  const { rows } = await client.query(
    `SELECT id, username, rol, cliente_id, token_version, must_change_password
     FROM usuarios
     WHERE id = $1${bloquear ? ' FOR UPDATE' : ''}`,
    [usuarioId],
  );
  const user = rows[0];
  if (!user || user.rol !== 'admin' || !user.cliente_id) {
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

async function crear({ usuarioId, nombre, diasVigencia = 90, tokenVersion }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const user = await obtenerUsuarioActual(client, usuarioId, true);
    if (user.token_version !== tokenVersion) {
      throw createServiceError(401, 'Sesión invalidada');
    }
    if (user.must_change_password) {
      throw createServiceError(403, 'Debe cambiar la contraseña antes de continuar');
    }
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
       VALUES ($1, $2, $3, $4, $5, NOW() + ($6 * INTERVAL '1 day'))
       RETURNING id, nombre, prefijo, creado_en, vence_en`,
      [user.id, user.cliente_id, nombre, hashSecreto(secreto), prefijo, diasVigencia],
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
    `SELECT mc.id, mc.nombre, mc.prefijo, c.nombre AS cliente,
            mc.creado_en, mc.vence_en, mc.revocada_en, mc.ultimo_uso,
            (mc.revocada_en IS NULL AND mc.vence_en > NOW()) AS activa
     FROM mcp_credentials mc
     JOIN usuarios u ON u.id = mc.usuario_id
     JOIN clientes c ON c.id = u.cliente_id
     WHERE mc.usuario_id = $1
     ORDER BY mc.creado_en DESC, mc.id DESC`,
    [usuarioId],
  );
  return rows;
}

async function revocar(id, usuarioId) {
  if (!/^[1-9]\d*$/.test(String(id))) return null;
  const credentialId = Number(id);
  if (!Number.isSafeInteger(credentialId) || credentialId > MAX_INTEGER_ID) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const user = await obtenerUsuarioActual(client, usuarioId, true);
    const { rows: updated } = await client.query(
      `UPDATE mcp_credentials
       SET revocada_en = NOW()
       WHERE id = $1 AND usuario_id = $2 AND revocada_en IS NULL
       RETURNING id, nombre, prefijo`,
      [credentialId, usuarioId],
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
      [credentialId, usuarioId],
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

async function revocarCredencialesEnTransaccion(client, {
  usuarioId,
  clienteId,
  actorUsuarioId,
  actorUsuarioUsername,
  actorTipo = 'tenant',
  detalle,
}) {
  const { rows: credentials } = await client.query(
    `SELECT id
     FROM mcp_credentials
     WHERE usuario_id = $1 AND revocada_en IS NULL
     ORDER BY id
     FOR UPDATE`,
    [usuarioId],
  );

  for (const credential of credentials) {
    const { rows: revoked } = await client.query(
      `UPDATE mcp_credentials
       SET revocada_en = NOW()
       WHERE id = $1 AND revocada_en IS NULL
       RETURNING id`,
      [credential.id],
    );
    if (revoked.length !== 1) {
      throw new Error('No se pudo completar la revocación de credenciales MCP');
    }

    await auditoriaService.registrarEnTransaccion(client, {
      clienteId,
      usuarioId: actorUsuarioId,
      usuarioUsername: actorUsuarioUsername,
      actorTipo,
      accion: 'revocar_credencial_mcp',
      entidad: 'credencial_mcp',
      entidadId: String(credential.id),
      detalle,
    });
  }

  return credentials.length;
}

async function autenticar(secreto) {
  if (typeof secreto !== 'string' || secreto.length > 200) return null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const secretoHash = hashSecreto(secreto);
    // Discover the owner without locking the credential; lock order starts at the user row.
    const { rows: candidates } = await client.query(
      `SELECT id, usuario_id
       FROM mcp_credentials
       WHERE secreto_hash = $1
         AND revocada_en IS NULL
         AND vence_en > NOW()`,
      [secretoHash],
    );
    if (!candidates[0]) {
      await client.query('COMMIT');
      return null;
    }

    const { rows: users } = await client.query(
      `SELECT u.id AS usuario_id, u.username, u.rol, u.cliente_id,
              u.must_change_password, c.activo AS cliente_activo
       FROM usuarios u
       LEFT JOIN clientes c ON c.id = u.cliente_id
       WHERE u.id = $1
       FOR UPDATE OF u`,
      [candidates[0].usuario_id],
    );
    const user = users[0];
    if (!user || user.must_change_password || user.cliente_activo !== true) {
      await client.query('COMMIT');
      return null;
    }

    // All password and credential flows lock credential rows in ascending ID order.
    const { rows: credentials } = await client.query(
      `SELECT id AS credencial_id
       FROM mcp_credentials
       WHERE id = $1 AND usuario_id = $2 AND secreto_hash = $3
         AND revocada_en IS NULL AND vence_en > NOW()
       FOR UPDATE`,
      [candidates[0].id, user.usuario_id, secretoHash],
    );
    if (!credentials[0]) {
      await client.query('COMMIT');
      return null;
    }

    const { rowCount } = await client.query(
      `UPDATE mcp_credentials
       SET ultimo_uso = NOW()
       WHERE id = $1 AND revocada_en IS NULL AND vence_en > NOW()`,
      [credentials[0].credencial_id],
    );
    if (rowCount !== 1) {
      await client.query('COMMIT');
      return null;
    }
    await client.query('COMMIT');
    return {
      credencial_id: credentials[0].credencial_id,
      usuario_id: user.usuario_id,
      username: user.username,
      rol: user.rol,
      cliente_id: user.cliente_id,
    };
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
  revocarCredencialesEnTransaccion,
  autenticar,
};
