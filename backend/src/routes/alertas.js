const express = require('express');
const alertasService = require('../services/alertas.service');
const alertaAccionesService = require('../services/alerta-acciones.service');
const auditoriaService = require('../services/auditoria.service');
const csvExportService = require('../services/csv-export.service');
const validar = require('../middleware/validar');
const verificarRol = require('../middleware/rol');
const { csvExportRateLimiter } = require('../middleware/csvExportRateLimiter');
const {
  agregarComentarioAlertaSchema,
  alertasListadoQuerySchema,
  actualizarEstadoAlertaSchema,
  exportAlertasQuerySchema,
} = require('../schemas');

const router = express.Router();

router.get(
  '/exportar.csv',
  verificarRol('admin'),
  validar.validarQuery(exportAlertasQuerySchema),
  csvExportRateLimiter,
  async (req, res, next) => {
    try {
      const {
        dispositivo, estado, variable, busqueda, fechaDesde, fechaHasta, separador,
      } = req.query;
      const filtros = {
        dispositivo, estado, variable, busqueda, fechaDesde, fechaHasta,
        clienteId: req.clienteId,
      };
      await csvExportService.exportarCsv(req, res, {
        categoria: 'alertas',
        separador,
        nombreArchivo: `alertas-${fechaDesde}-${fechaHasta}.csv`,
        encabezados: [
          'timestamp', 'dispositivo_codigo', 'nombre', 'ubicacion', 'variable', 'valor',
          'umbral_min', 'umbral_max', 'estado', 'recuperada_en',
          'ultima_accion_usuario', 'ultima_accion_fecha',
        ],
        mapearFila: (alerta) => [
          alerta.timestamp,
          alerta.dispositivo_codigo,
          alerta.nombre,
          alerta.ubicacion,
          alerta.variable,
          alerta.valor,
          alerta.umbral_min,
          alerta.umbral_max,
          alerta.estado,
          alerta.recuperada_en,
          alerta.ultima_accion_usuario,
          alerta.ultima_accion_fecha,
        ],
        contar: (client) => alertasService.contarParaExportacion(client, filtros),
        listar: (client, limite, offset) => (
          alertasService.listarParaExportacion(client, filtros, limite, offset)
        ),
      });
    } catch (error) {
      next(error);
    }
  },
);

router.get('/', validar.validarQuery(alertasListadoQuerySchema), async (req, res, next) => {
  try {
    const {
      dispositivo, estado, variable, pagina, limite, fechaDesde, fechaHasta, busqueda,
    } = req.query;
    const resultado = await alertasService.listar({
      dispositivo, estado, variable, pagina, limite, fechaDesde, fechaHasta, busqueda,
      clienteId: req.clienteId,
    });
    res.json(resultado);
  } catch (err) {
    next(err);
  }
});

router.get('/distribucion', async (req, res, next) => {
  try {
    const { dispositivo } = req.query;
    const datos = await alertasService.distribucionPorVariable({ dispositivo, clienteId: req.clienteId });
    res.json(datos);
  } catch (err) {
    next(err);
  }
});

async function obtenerHistorial(req, res, next) {
  try {
    const alerta = await alertasService.obtenerPorId(req.params.id, req.clienteId);
    if (!alerta) {
      return res.status(404).json({ error: 'Alerta no encontrada' });
    }
    const acciones = await alertaAccionesService.listar({
      alertaId: alerta.id,
      clienteId: req.clienteId,
    });
    res.json({ data: acciones });
  } catch (err) {
    next(err);
  }
}

router.get('/:id/historial', obtenerHistorial);
router.get('/:id/acciones', obtenerHistorial);

router.post(
  '/:id/comentarios',
  verificarRol('admin', 'comun'),
  validar(agregarComentarioAlertaSchema),
  async (req, res, next) => {
    try {
      const accion = await alertasService.agregarComentario({
        id: req.params.id,
        clienteId: req.clienteId,
        comentario: req.body.comentario,
        usuarioId: req.usuario.sub,
        usuarioUsername: req.usuario.username,
      });
      if (!accion) {
        return res.status(404).json({ error: 'Alerta no encontrada' });
      }
      return res.status(201).json(accion);
    } catch (err) {
      return next(err);
    }
  },
);

router.patch('/:id', verificarRol('admin'), validar(actualizarEstadoAlertaSchema), async (req, res, next) => {
  try {
    const { estado, comentario } = req.body;
    const resultado = await alertasService.actualizarEstado({
      id: req.params.id,
      estado,
      clienteId: req.clienteId,
      comentario,
      usuarioId: req.usuario.sub,
      usuarioUsername: req.usuario.username,
    });
    if (!resultado) {
      return res.status(404).json({ error: 'Alerta no encontrada' });
    }
    if (resultado.auditoria) {
      await auditoriaService.registrar({
        clienteId: resultado.alerta.cliente_id,
        usuarioId: req.usuario.sub,
        usuarioUsername: req.usuario.username,
        accion: 'cambiar_estado_alerta',
        entidad: 'alerta',
        entidadId: String(resultado.alerta.id),
        detalle: `Estado anterior: ${resultado.auditoria.estadoAnterior}; estado nuevo: ${resultado.auditoria.estadoNuevo}; comentario: ${resultado.auditoria.comentario || 'Sin comentario'}`,
      });
    }
    res.json(resultado.alerta);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
