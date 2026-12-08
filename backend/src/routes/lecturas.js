const express = require('express');
const lecturasService = require('../services/lecturas.service');
const csvExportService = require('../services/csv-export.service');
const validar = require('../middleware/validar');
const verificarRol = require('../middleware/rol');
const { csvExportRateLimiter } = require('../middleware/csvExportRateLimiter');
const {
  rangoFechasLecturasSchema,
  exportLecturasQuerySchema,
} = require('../schemas');

const router = express.Router();

router.get(
  '/exportar.csv',
  verificarRol('admin'),
  validar.validarQuery(exportLecturasQuerySchema),
  csvExportRateLimiter,
  async (req, res, next) => {
    try {
      const { dispositivo, fechaDesde, fechaHasta, separador } = req.query;
      const filtros = { dispositivo, fechaDesde, fechaHasta, clienteId: req.clienteId };
      await csvExportService.exportarCsv(req, res, {
        categoria: 'lecturas',
        separador,
        nombreArchivo: `lecturas-${fechaDesde}-${fechaHasta}.csv`,
        encabezados: [
          'timestamp', 'dispositivo_codigo', 'temperatura', 'humedad', 'luminosidad',
          'timestamp_estimado',
        ],
        mapearFila: (lectura) => [
          lectura.timestamp,
          lectura.dispositivo_codigo,
          lectura.temperatura,
          lectura.humedad,
          lectura.luminosidad,
          lectura.timestamp_estimado,
        ],
        contar: (client) => lecturasService.contarParaExportacion(client, filtros),
        listar: (client, limite, offset) => (
          lecturasService.listarParaExportacion(client, filtros, limite, offset)
        ),
      });
    } catch (error) {
      next(error);
    }
  },
);

router.get('/', validar.validarQuery(rangoFechasLecturasSchema), async (req, res, next) => {
  try {
    const { dispositivo, pagina, limite, fechaDesde, fechaHasta } = req.query;
    const resultado = await lecturasService.listar({
      dispositivo, pagina, limite, fechaDesde, fechaHasta, clienteId: req.clienteId,
    });
    res.json(pagina === undefined ? resultado.data : resultado);
  } catch (err) {
    next(err);
  }
});

router.get('/ultima', async (req, res, next) => {
  try {
    const lecturas = await lecturasService.ultimaPorDispositivo(req.clienteId);
    res.json(lecturas);
  } catch (err) {
    next(err);
  }
});

router.get('/agregado', validar.validarQuery(rangoFechasLecturasSchema), async (req, res, next) => {
  try {
    const { dispositivo, periodo, fechaDesde, fechaHasta } = req.query;
    const datos = await lecturasService.listarAgregado({
      dispositivo, periodo, fechaDesde, fechaHasta, clienteId: req.clienteId,
    });
    res.json(datos);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
