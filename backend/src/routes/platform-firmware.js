const express = require('express');
const { MemoryStore, rateLimit } = require('express-rate-limit');
const platformFirmwareService = require('../services/platformFirmware.service');
const { PlatformFirmwareError } = platformFirmwareService;
const { rateLimits } = require('../config/platformPanelConfig');

function createUploadLimiter(options = {}) {
  return rateLimit({
    windowMs: rateLimits.clientAdmin.windowMs,
    max: rateLimits.clientAdmin.max,
    keyGenerator: (req) => String(req.usuario?.sub),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Límite de solicitudes excedido.' },
    store: new MemoryStore(),
    ...options,
  });
}

function handlePlatformFirmwareError(error, res, next) {
  if (!(error instanceof PlatformFirmwareError)) return next(error);
  return res.status(error.status).json({
    error: error.message,
    ...error.details,
  });
}

function createPlatformFirmwareRouter({
  service = platformFirmwareService,
  uploadLimiter = createUploadLimiter(),
} = {}) {
  const router = express.Router();

  router.get('/', async (req, res, next) => {
    try {
      const releases = await service.listar();
      res.set('Cache-Control', 'no-store').json(releases);
    } catch (error) {
      next(error);
    }
  });

  router.post('/', uploadLimiter, async (req, res, next) => {
    if (!req.is('application/octet-stream')) {
      return res.status(400).json({ error: 'El contenido debe ser un binario application/octet-stream.' });
    }
    if (typeof req.query.version !== 'string'
        || (req.query.notas !== undefined && typeof req.query.notas !== 'string')) {
      return res.status(400).json({ error: 'La versión o las notas no son válidas.' });
    }

    try {
      const release = await service.publishFromStream({
        stream: req,
        version: req.query.version,
        notes: req.query.notas,
        usuario: req.usuario,
      });
      return res.set('Cache-Control', 'no-store').status(201).json(release);
    } catch (error) {
      return handlePlatformFirmwareError(error, res, next);
    }
  });

  router.patch('/:version', async (req, res, next) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).length !== 1 || typeof body.active !== 'boolean') {
      return res.status(400).json({ error: 'El cuerpo debe contener únicamente active: true o active: false.' });
    }

    try {
      const result = await service.actualizarEstado({
        version: req.params.version,
        active: body.active,
        usuario: req.usuario,
      });
      return res.set('Cache-Control', 'no-store').json(result);
    } catch (error) {
      return handlePlatformFirmwareError(error, res, next);
    }
  });

  return router;
}

module.exports = createPlatformFirmwareRouter;
module.exports.createUploadLimiter = createUploadLimiter;
