(function attach(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ecotrackTelegramLinkStatus = api;
})(typeof window !== 'undefined' ? window : null, function createApi() {
  function obtenerEstadoVinculacion(config, ahora = Date.now()) {
    if (config.vinculado) {
      return { estado: 'Vinculado', segundosRestantes: 0, cuentaRegresiva: '' };
    }

    const expiraEn = config.vinculacionExpiraEn
      ? Date.parse(config.vinculacionExpiraEn)
      : Number.NaN;
    const segundosRestantes = Number.isFinite(expiraEn)
      ? Math.max(0, Math.ceil((expiraEn - ahora) / 1000))
      : 0;
    if (segundosRestantes === 0) {
      return { estado: 'Sin vincular', segundosRestantes: 0, cuentaRegresiva: '' };
    }

    const minutos = Math.floor(segundosRestantes / 60);
    const segundos = segundosRestantes % 60;
    return {
      estado: 'Esperando /start',
      segundosRestantes,
      cuentaRegresiva: `${String(minutos).padStart(2, '0')}:${String(segundos).padStart(2, '0')}`,
    };
  }

  return { obtenerEstadoVinculacion };
});
