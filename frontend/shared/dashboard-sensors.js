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

  function cantidadAlertasAbiertas(dispositivo) {
    const cantidad = Number(dispositivo?.alertas_abiertas ?? 0);
    return Number.isFinite(cantidad) && cantidad > 0 ? Math.floor(cantidad) : 0;
  }

  function resumirFlota(dispositivos) {
    return dispositivos.reduce((resumen, dispositivo) => {
      if (dispositivo.estado === 'online') resumen.enLinea += 1;
      else resumen.sinDatos += 1;
      if (cantidadAlertasAbiertas(dispositivo) > 0) resumen.conAlertasAbiertas += 1;
      return resumen;
    }, { enLinea: 0, sinDatos: 0, conAlertasAbiertas: 0 });
  }

  function ordenarPorProblemas(dispositivos) {
    const prioridad = dispositivo => cantidadAlertasAbiertas(dispositivo) > 0
      ? 0
      : dispositivo.estado === 'online'
        ? 2
        : 1;
    return [...dispositivos].sort((a, b) =>
      prioridad(a) - prioridad(b)
      || cantidadAlertasAbiertas(b) - cantidadAlertasAbiertas(a)
      || String(a.codigo || '').localeCompare(String(b.codigo || ''), 'es')
    );
  }

  function estadoVisibleDispositivo(dispositivo) {
    const conexion = dispositivo.estado === 'online' ? 'En línea' : 'Sin datos recientes';
    const alertas = cantidadAlertasAbiertas(dispositivo);
    return alertas
      ? `${conexion} · Alerta abierta (${alertas})`
      : conexion;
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
    estadoVisibleDispositivo,
    eventoPerteneceAlDispositivo,
    estadoLectura,
    lecturaDesactualizada,
    lecturaNoEsAnterior,
    ordenarPorProblemas,
    obtenerUltimaLectura,
    resumirFlota,
    seleccionarDispositivoInicial,
  };
});
