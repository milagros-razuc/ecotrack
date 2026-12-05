const express = require('express');
const deviceOtaService = require('../services/deviceOta.service');
const { deviceOtaClaimLimiter } = require('../middleware/deviceOtaClaimLimiter');

const router = express.Router();
const ERROR_AUTH = 'No se pudo autenticar el dispositivo';
const ERROR_TOKEN = 'No se pudo validar el token OTA';
const ERROR_FORBIDDEN = 'No hay una OTA disponible para este dispositivo';
const ERROR_RATE_LIMIT = 'Límite de solicitudes excedido';
const ERROR_DOWNLOAD = 'No se pudo descargar el firmware';

function validateFirmwareParam(req, _res, next) {
  req.otaFirmwareValid = deviceOtaService.isSemver(req.params.firmware);
  next();
}

function respondRateLimited(res, retryAfter) {
  res.set('Retry-After', String(Math.max(1, retryAfter)));
  return res.status(429).json({ error: ERROR_RATE_LIMIT });
}

router.post('/:firmware/claim', validateFirmwareParam, async (req, res, next) => {
  const deviceId = req.get('X-Device-Id') || '';
  const deviceSecret = req.get('X-Device-Secret') || '';
  const ip = req.ip;
  const existingBlock = deviceOtaClaimLimiter.failureBlock(ip, deviceId);
  if (existingBlock) return respondRateLimited(res, existingBlock);

  try {
    const identity = await deviceOtaService.verificarIdentidadDispositivo({
      deviceId,
      deviceSecret,
    });
    if (!identity) {
      const retryAfter = deviceOtaClaimLimiter.recordFailure(ip, deviceId);
      if (retryAfter) return respondRateLimited(res, retryAfter);
      return res.status(401).json({ error: ERROR_AUTH });
    }

    const result = await deviceOtaService.reclamarTokenDescarga({
      identity,
      firmware: req.params.firmware,
      firmwareValido: req.otaFirmwareValid,
      ip,
      limiter: deviceOtaClaimLimiter,
    });
    if (result.status === 429) return respondRateLimited(res, result.retryAfter);
    if (!result.ok) return res.status(403).json({ error: ERROR_FORBIDDEN });

    res.set('Cache-Control', 'no-store');
    return res.status(200).json({
      token: result.token,
      expiresAt: result.expiresAt,
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/:firmware/download', validateFirmwareParam, async (req, res, next) => {
  try {
    const result = await deviceOtaService.prepararDescarga({
      token: req.get('X-OTA-Token'),
      firmware: req.params.firmware,
      firmwareValido: req.otaFirmwareValid,
    });
    if (!result.ok) {
      if (result.status === 401) return res.status(401).json({ error: ERROR_TOKEN });
      if (result.status === 403) return res.status(403).json({ error: ERROR_FORBIDDEN });
      console.error(`No se pudo acceder al firmware OTA (${result.reason || 'error'})`);
      return res.status(500).json({ error: ERROR_DOWNLOAD });
    }

    const stream = result.fileHandle.createReadStream({ autoClose: true });
    stream.on('error', () => {
      console.error('Falló la transmisión del binario OTA');
      if (res.headersSent) res.destroy();
      else res.status(500).json({ error: ERROR_DOWNLOAD });
    });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    res.status(200);
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(result.sizeBytes),
      'X-Firmware-Sha256': result.sha256,
      'Cache-Control': 'no-store',
    });
    return stream.pipe(res);
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
