(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ecotrackConfigDirtyState = api;
})(typeof window !== 'undefined' ? window : null, function () {
  function crearSeguimientoCambios() {
    let estadoGuardado = null;

    return {
      marcarGuardado(estado) {
        estadoGuardado = JSON.stringify(estado);
      },
      hayCambios(estado) {
        return estadoGuardado !== null && estadoGuardado !== JSON.stringify(estado);
      },
    };
  }

  function advertirAntesDeSalir(evento, hayCambios) {
    if (!hayCambios) return false;
    evento.preventDefault();
    evento.returnValue = '';
    return true;
  }

  return { advertirAntesDeSalir, crearSeguimientoCambios };
});
