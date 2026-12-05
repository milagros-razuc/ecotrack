const express = require('express');
const verificarRol = require('../middleware/rol');
const deviceOtaService = require('../services/deviceOta.service');

const router = express.Router();

router.get('/', verificarRol('admin'), async (req, res, next) => {
  try {
    const releases = await deviceOtaService.listarReleasesActivos();
    return res.json(releases);
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
