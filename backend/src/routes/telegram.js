const express = require('express');
const telegramService = require('../services/telegram.service');

const router = express.Router();

function validarUsuarioCliente(req, res, next) {
  if (!req.usuario?.clienteId || !['admin', 'comun'].includes(req.usuario.rol)) {
    return res.status(403).json({ error: 'La configuración Telegram está disponible para usuarios de cliente' });
  }
  return next();
}

router.use(validarUsuarioCliente);

router.get('/me', async (req, res, next) => {
  try {
    res.json(await telegramService.obtenerConfiguracion(req.usuario.sub));
  } catch (error) {
    next(error);
  }
});

router.post('/me/link', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const enlace = await telegramService.crearEnlaceVinculacion(
      req.usuario.sub,
      req.usuario.clienteId,
    );
    res.status(201).json(enlace);
  } catch (error) {
    if (error.message.includes('no está configurado')) {
      return res.status(503).json({ error: error.message });
    }
    next(error);
  }
});

router.patch('/me', async (req, res, next) => {
  try {
    if (typeof req.body?.activo !== 'boolean') {
      return res.status(400).json({ error: 'activo debe ser booleano' });
    }
    const updated = await telegramService.actualizarActivo(
      req.usuario.sub,
      req.usuario.clienteId,
      req.body.activo,
    );
    if (!updated) return res.status(409).json({ error: 'Vinculá primero tu chat de Telegram' });
    res.json({ ok: true, activo: req.body.activo });
  } catch (error) {
    next(error);
  }
});

router.delete('/me', async (req, res, next) => {
  try {
    await telegramService.desvincular(req.usuario.sub, req.usuario.clienteId);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
