const express = require('express');
const mcpCredentialsService = require('../services/mcpCredentials.service');
const validar = require('../middleware/validar');
const verificarRol = require('../middleware/rol');
const { crearMcpCredentialSchema } = require('../schemas');

const router = express.Router();

router.use(verificarRol('admin'));

function manejarError(error, res, next) {
  if (error.statusCode) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  return next(error);
}

router.post('/', validar(crearMcpCredentialSchema), async (req, res, next) => {
  try {
    const result = await mcpCredentialsService.crear({
      usuarioId: req.usuario.sub,
      nombre: req.body.nombre,
      diasVigencia: req.body.dias_vigencia,
      tokenVersion: req.usuario.tv,
    });
    res.set('Cache-Control', 'no-store').status(201).json({
      ...result.credential,
      secreto: result.secreto,
    });
  } catch (error) {
    manejarError(error, res, next);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const credentials = await mcpCredentialsService.listar(req.usuario.sub);
    res.set('Cache-Control', 'no-store').json(credentials);
  } catch (error) {
    manejarError(error, res, next);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const result = await mcpCredentialsService.revocar(req.params.id, req.usuario.sub);
    if (!result) return res.status(404).json({ error: 'Credencial no encontrada' });
    return res.status(204).send();
  } catch (error) {
    return manejarError(error, res, next);
  }
});

module.exports = router;
