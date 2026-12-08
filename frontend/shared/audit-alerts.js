(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.ecotrackAuditAlerts = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function formatearDuracion(ms) {
    const minutos = Math.floor(ms / 60000);
    if (minutos < 60) return `${minutos} min`;
    const horas = Math.floor(minutos / 60);
    if (horas < 24) return `${horas} h ${minutos % 60} min`;
    const dias = Math.floor(horas / 24);
    const horasRestantes = horas % 24;
    return horasRestantes ? `${dias} d ${horasRestantes} h` : `${dias} d`;
  }

  function formatearRecuperacion(alerta) {
    if (!alerta || !alerta.recuperada_en) return 'Sin dato de recuperación';

    const inicio = Date.parse(alerta.timestamp);
    const fin = Date.parse(alerta.recuperada_en);
    if (!Number.isFinite(inicio) || !Number.isFinite(fin) || fin < inicio) {
      return 'Sin dato de recuperación';
    }

    const hora = new Date(fin).toLocaleTimeString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    return `Recuperada a las ${hora}, duración ${formatearDuracion(fin - inicio)}`;
  }

  return { formatearRecuperacion };
}));
