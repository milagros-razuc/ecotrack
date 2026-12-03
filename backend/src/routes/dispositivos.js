const express = require('express');
const dispositivosService = require('../services/dispositivos.service');
const validar = require('../middleware/validar');
const verificarRol = require('../middleware/rol');
const { dispositivoSchema, otaRequestSchema } = require('../schemas');
const deviceOtaService = require('../services/deviceOta.service');
const mqttClientModule = require('../mqtt/client');
const {
  ERROR_RESET_CREDENCIALES,
  resetear: resetearCredencialesPorDefecto,
} = require('../services/resetCredenciales.service');

const router = express.Router();

router.get('/:codigo/ota', verificarRol('admin'), async (req, res, next) => {
  try {
    const result = await deviceOtaService.obtener(req.params.codigo, req.clienteId);
    if (!result) {
      return res.status(404).json({ error: 'Dispositivo no encontrado' });
    }

    const { ota } = result;
    return res.json({
      estado: result.state,
      firmwareCorriendo: ota.firmware_version || 'desconocida',
      deseado: ota.desired_release_id === null
        ? null
        : {
          firmware: ota.desired_firmware,
          version: Number(ota.desired_version),
        },
      reportado: {
        result: ota.reported_result || null,
        reason: ota.reported_reason || null,
        at: ota.reported_at || null,
      },
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/:codigo/ota', verificarRol('admin'), validar(otaRequestSchema), async (req, res, next) => {
  try {
    const result = await deviceOtaService.solicitarOta({
      codigo: req.params.codigo,
      firmware: req.body.firmware,
      actorId: req.usuario.sub,
      actorUsername: req.usuario.username,
      clienteId: req.clienteId,
    });

    if (!result.ok) {
      if (['not_found', 'inactive', 'release_not_found'].includes(result.reason)) {
        return res.status(404).json({ error: 'Dispositivo o release no encontrado' });
      }
      if (['ota_in_progress', 'already_running'].includes(result.reason)) {
        return res.status(409).json({ error: 'Hay una OTA en curso o el dispositivo ya corre esa versión' });
      }
      if (result.reason === 'unsupported') {
        return res.status(422).json({ error: 'El firmware del dispositivo no es compatible con OTA' });
      }
      return next(new Error('Resultado de solicitud OTA desconocido'));
    }

    try {
      await mqttClientModule.publicarOtaDesired(null, {
        clienteId: req.clienteId,
        dispositivoCodigo: req.params.codigo,
        version: result.version,
        firmware: result.firmware,
        sha256: result.sha256,
        size: result.size,
      });
    } catch (error) {
      console.error(`No se pudo publicar el desired OTA device=${req.params.codigo} cliente=${req.clienteId}`);
    }

    return res.status(202).json({
      version: result.version,
      firmware: result.firmware,
      estado: result.estado,
    });
  } catch (error) {
    return next(error);
  }
});

router.delete('/:codigo/ota', verificarRol('admin'), async (req, res, next) => {
  try {
    const current = await deviceOtaService.obtener(req.params.codigo, req.clienteId);
    if (!current || current.ota.desired_release_id === null) {
      return res.status(404).json({ error: 'OTA no encontrada' });
    }
    if (!['pendiente', 'sin_respuesta'].includes(current.state)) {
      return res.status(409).json({ error: 'La OTA no se puede cancelar en su estado actual' });
    }

    const cancelled = await mqttClientModule.cancelarOta({
      codigo: req.params.codigo,
      clienteId: req.clienteId,
      actorId: req.usuario.sub,
      actorUsername: req.usuario.username,
      actorType: 'usuario',
      reason: 'admin_cancelled',
      allowedStates: ['pendiente', 'sin_respuesta'],
    });
    if (!cancelled) {
      return res.status(404).json({ error: 'OTA no encontrada' });
    }
    if (cancelled.cancelled === false) {
      return res.status(409).json({ error: 'La OTA no se puede cancelar en su estado actual' });
    }

    const response = { estado: 'sin_ota' };
    if (cancelled.retainedCleanupFailed) {
      console.error(
        `No se pudo limpiar el retained OTA device=${req.params.codigo} cliente=${req.clienteId}`,
      );
      response.advertencia = 'OTA cancelada, pero falló la limpieza del mensaje retenido en el broker';
    }

    return res.json(response);
  } catch (error) {
    return next(error);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const dispositivos = await dispositivosService.listar(req.clienteId);
    res.json(dispositivos);
  } catch (err) {
    next(err);
  }
});

router.get('/estado', async (req, res, next) => {
  try {
    const dispositivos = await dispositivosService.listarConEstado(req.clienteId);
    res.json(dispositivos);
  } catch (err) {
    next(err);
  }
});

const ERROR_RECLAMO = 'No se pudo reclamar el dispositivo';

function rechazarTokenAusente(req, res, next) {
  if (typeof req.body?.token !== 'string' || req.body.token.trim() === '') {
    return res.status(409).json({ error: ERROR_RECLAMO });
  }
  next();
}

// Reclamo de un dispositivo aprovisionado para el cliente del admin logueado.
router.post('/', verificarRol('admin'), rechazarTokenAusente, validar(dispositivoSchema), async (req, res, next) => {
  try {
    const { codigo, nombre, ubicacion, token } = req.body;
    const resultado = await dispositivosService.reclamar({
      codigo, nombre, ubicacion, token, clienteId: req.clienteId,
      actor: {
        usuarioId: req.usuario.sub,
        usuarioUsername: req.usuario.username,
        actorTipo: req.usuario.rol === 'platform_admin' ? 'platform_admin' : 'tenant',
      },
    });
    if (!resultado) {
      return res.status(409).json({ error: ERROR_RECLAMO });
    }
    res.json({ ok: true, codigo: resultado.codigo, reclamadoEn: resultado.reclamadoEn });
  } catch (err) {
    next(err);
  }
});

function resetCredencialesHandler(resetearCredenciales) {
  return async (req, res, next) => {
    try {
      const resultado = await resetearCredenciales({
        deviceId: req.params.codigo,
        clienteId: req.clienteId,
      });
      return res.json({ ok: true, ...resultado });
    } catch (err) {
      if (err?.message === ERROR_RESET_CREDENCIALES) {
        return res.status(409).json({ error: ERROR_RESET_CREDENCIALES });
      }
      return next(err);
    }
  };
}

router.post('/:codigo/reset-credenciales', verificarRol('admin'),
  resetCredencialesHandler(resetearCredencialesPorDefecto));

router.delete('/:codigo', verificarRol('admin'), async (req, res, next) => {
  try {
    const eliminado = await dispositivosService.eliminar(req.params.codigo, req.clienteId, {
      usuarioId: req.usuario.sub,
      usuarioUsername: req.usuario.username,
      actorTipo: req.usuario.rol === 'platform_admin' ? 'platform_admin' : 'tenant',
    });
    if (!eliminado) {
      return res.status(404).json({ error: 'Dispositivo no encontrado' });
    }

    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.createResetCredencialesRouter = function createResetCredencialesRouter({
  resetearCredenciales = resetearCredencialesPorDefecto,
} = {}) {
  const resetRouter = express.Router();
  resetRouter.post('/:codigo/reset-credenciales', verificarRol('admin'),
    resetCredencialesHandler(resetearCredenciales));
  return resetRouter;
};
