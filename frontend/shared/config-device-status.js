(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ecotrackConfigDeviceStatus = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const POLLING_INTERVAL_MS = 30_000;

  function crearSondeoEstadoConexion({
    eventTarget,
    obtenerCodigoActual,
    refrescar,
    iniciarIntervalo,
    detenerIntervalo,
  }) {
    let intervaloId = null;
    let iniciado = false;

    function alRecibirLectura(event) {
      const codigo = event.detail?.dispositivoCodigo
        || event.detail?.dispositivo_codigo;
      if (codigo && codigo === obtenerCodigoActual()) refrescar();
    }

    function detener() {
      if (!iniciado) return;
      iniciado = false;
      eventTarget.removeEventListener('ecotrack:lectura', alRecibirLectura);
      eventTarget.removeEventListener('pagehide', detener);
      if (intervaloId !== null) {
        detenerIntervalo(intervaloId);
        intervaloId = null;
      }
    }

    function iniciar() {
      if (iniciado) return;
      iniciado = true;
      eventTarget.addEventListener('ecotrack:lectura', alRecibirLectura);
      eventTarget.addEventListener('pagehide', detener);
      intervaloId = iniciarIntervalo(refrescar, POLLING_INTERVAL_MS);
    }

    return { iniciar, detener };
  }

  return { POLLING_INTERVAL_MS, crearSondeoEstadoConexion };
});
