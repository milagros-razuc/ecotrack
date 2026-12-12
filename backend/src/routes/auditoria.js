const express = require('express');
const auditoriaService = require('../services/auditoria.service');
const csvExportService = require('../services/csv-export.service');
const verificarRol = require('../middleware/rol');
const validar = require('../middleware/validar');
const { csvExportRateLimiter } = require('../middleware/csvExportRateLimiter');
const { exportAuditoriaQuerySchema } = require('../schemas');

const router = express.Router();

// El log de auditoría es una función administrativa más: mismo criterio
// que usuarios.js
router.use(verificarRol('admin'));

router.get(
  '/exportar.csv',
  validar.validarQuery(exportAuditoriaQuerySchema),
  csvExportRateLimiter,
  async (req, res, next) => {
    try {
      const { entidad, accion, fechaDesde, fechaHasta, separador } = req.query;
      const filtros = {
        clienteId: req.clienteId, entidad, accion, fechaDesde, fechaHasta,
      };
      await csvExportService.exportarCsv(req, res, {
        categoria: 'auditoria',
        separador,
        nombreArchivo: `actividad-${fechaDesde}-${fechaHasta}.csv`,
        encabezados: [
          'timestamp', 'usuario_username', 'accion', 'entidad', 'entidad_id', 'detalle', 'origen',
        ],
        mapearFila: (actividad) => [
          actividad.timestamp,
          actividad.usuario_username,
          actividad.accion,
          actividad.entidad,
          actividad.entidad_id,
          actividad.detalle,
          actividad.origen,
        ],
        contar: (client) => auditoriaService.contarParaExportacion(client, filtros),
        listar: (client, limite, offset) => (
          auditoriaService.listarParaExportacion(client, filtros, limite, offset)
        ),
      });
    } catch (error) {
      next(error);
    }
  },
);

// El listado unifica auditoría administrativa y acciones de alertas, siempre
// limitado al cliente resuelto por el token.
router.get('/', async (req, res, next) => {
  try {
    const { entidad, accion, pagina, limite, fechaDesde, fechaHasta } = req.query;
    const resultado = await auditoriaService.listar({
      clienteId: req.clienteId, entidad, accion, pagina, limite, fechaDesde, fechaHasta,
    });
    res.json(resultado);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
