(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ecotrackDashboardSensors = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const MAX_AGE_MS = 2 * 60 * 1000;

  function codigoDispositivo(lectura) {
    return lectura?.dispositivo_codigo || lectura?.dispositivoCodigo || '';
  }

  function timestampMs(lectura) {
    const timestamp = lectura?.timestamp;
    const value = timestamp instanceof Date ? timestamp.getTime() : Date.parse(timestamp);
    return Number.isFinite(value) ? value : null;
  }

  function obtenerUltimaLectura(lecturas, codigo) {
    return lecturas
      .filter(lectura => codigoDispositivo(lectura) === codigo)
      .sort((a, b) => (timestampMs(b) ?? -Infinity) - (timestampMs(a) ?? -Infinity))[0] || null;
  }

  function seleccionarDispositivoInicial(dispositivos, lecturas, codigoPreferido = '') {
    const codigosActivos = dispositivos
      .filter(dispositivo => dispositivo.activo !== false)
      .map(dispositivo => dispositivo.codigo)
      .filter(Boolean);

    if (!codigosActivos.length) return '';
    if (codigosActivos.includes(codigoPreferido)) return codigoPreferido;

    const ultimaLectura = lecturas
      .filter(lectura => codigosActivos.includes(codigoDispositivo(lectura)))
      .filter(lectura => timestampMs(lectura) !== null)
      .sort((a, b) => timestampMs(b) - timestampMs(a))[0];

    return codigoDispositivo(ultimaLectura) || [...codigosActivos].sort()[0];
  }

  function eventoPerteneceAlDispositivo(evento, codigo) {
    return Boolean(codigo && codigoDispositivo(evento) === codigo);
  }

  function lecturaDesactualizada(lectura, ahora = Date.now()) {
    const timestamp = timestampMs(lectura);
    return timestamp === null || ahora - timestamp > MAX_AGE_MS;
  }

  function estadoLectura(lectura, ahora = Date.now()) {
    return lecturaDesactualizada(lectura, ahora)
      ? 'Sin datos recientes'
      : 'Lectura actualizada recientemente';
  }

  function lecturaNoEsAnterior(candidata, actual) {
    const timestampCandidata = timestampMs(candidata);
    const timestampActual = timestampMs(actual);
    return timestampCandidata !== null
      && (timestampActual === null || timestampCandidata >= timestampActual);
  }

  return {
    MAX_AGE_MS,
    codigoDispositivo,
    eventoPerteneceAlDispositivo,
    estadoLectura,
    lecturaDesactualizada,
    lecturaNoEsAnterior,
    obtenerUltimaLectura,
    seleccionarDispositivoInicial,
  };
});
