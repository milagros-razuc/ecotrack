const jwt = require('jsonwebtoken');
const { createHash } = require('node:crypto');
const pool = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET;

function crearErrorAuth(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function validarToken(token) {
  if (!token) {
    throw crearErrorAuth('NO_TOKEN', 'No autenticado');
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const { rows } = await pool.query(
      `SELECT token_version, must_change_password, rol, cliente_id,
              EXISTS (
                SELECT 1 FROM revoked_tokens
                WHERE token_hash = $2 AND expires_at > NOW()
              ) AS token_revoked
       FROM usuarios WHERE id = $1`,
      [payload.sub, tokenHash]
    );

    if (rows.length === 0 || rows[0].token_version !== payload.tv || rows[0].token_revoked === true) {
      throw crearErrorAuth('SESSION_INVALIDATED', 'Sesión invalidada');
    }

    return {
      ...payload,
      tokenHash,
      rol: rows[0].rol,
      clienteId: payload.clienteId,
      mustChangePassword: rows[0].must_change_password === true,
    };
  } catch (err) {
    if (err.code === 'SESSION_INVALIDATED') throw err;
    throw crearErrorAuth('INVALID_TOKEN', 'Token inválido o expirado');
  }
}

async function verificarToken(req, res, next) {
  const token = req.headers.authorization;

  try {
    req.usuario = await validarToken(token);
    const isAllowedForRestrictedToken = req.baseUrl === '/api/auth'
      && ((req.method === 'GET' && req.path === '/me')
        || (req.method === 'POST' && ['/change-password', '/logout'].includes(req.path)));
    if (req.usuario.scope === 'change-password' && !isAllowedForRestrictedToken) {
      return res.status(403).json({
        error: 'Debe cambiar la contraseña antes de continuar',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
    }
    if (req.usuario.mustChangePassword && !isAllowedForRestrictedToken) {
      return res.status(403).json({
        error: 'Debe cambiar la contraseña antes de continuar',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
    }
    next();
  } catch (err) {
    return res.status(401).json({ error: err.message, code: err.code });
  }
}

module.exports = verificarToken;
module.exports.validarToken = validarToken;
