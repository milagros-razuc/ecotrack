(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ecotrackDeviceOta = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const POLL_INTERVAL_MS = 10000;
  const POLL_MAX_DURATION_MS = 600000;
  const ESTADOS_EN_CURSO = new Set(['pendiente', 'descargando', 'sin_respuesta']);
  const ESTADOS_SONDEABLES = new Set(['pendiente', 'descargando']);
  const ESTADOS_CANCELABLES = new Set(['pendiente', 'sin_respuesta']);
  const ETIQUETAS_ESTADO = {
    sin_ota: 'Sin OTA',
    pendiente: 'Pendiente',
    descargando: 'Descargando',
    sin_respuesta: 'Sin respuesta',
    aplicada: 'Aplicada',
    fallida: 'Fallida',
  };

  function parseSemver(version) {
    if (typeof version !== 'string') return null;
    const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
    return match ? match.slice(1) : null;
  }

  function compararIdentificadorNumerico(left, right) {
    if (left.length !== right.length) return left.length < right.length ? -1 : 1;
    if (left === right) return 0;
    return left < right ? -1 : 1;
  }

  function compararSemver(left, right) {
    const leftParts = parseSemver(left);
    const rightParts = parseSemver(right);
    if (!leftParts || !rightParts) return null;

    for (let index = 0; index < leftParts.length; index += 1) {
      const compared = compararIdentificadorNumerico(leftParts[index], rightParts[index]);
      if (compared !== 0) return compared;
    }
    return 0;
  }

  function releasesSuperiores(releases, versionCorriendo) {
    if (!Array.isArray(releases) || !parseSemver(versionCorriendo)) return [];
    return releases
      .filter(release => release && compararSemver(release.version, versionCorriendo) > 0)
      .slice()
      .sort((left, right) => compararSemver(right.version, left.version));
  }

  function crearModeloFirmware({ rol, versionCorriendo, releases, ota, versionSeleccionada }) {
    const versionConocida = Boolean(parseSemver(versionCorriendo));
    const disponibles = releasesSuperiores(releases, versionCorriendo);
    const releasesActivos = Array.isArray(releases) ? releases : [];
    const seleccion = disponibles.find(release => release.version === versionSeleccionada)
      || disponibles[0]
      || null;
    const estado = ota && typeof ota.estado === 'string' ? ota.estado : 'sin_ota';
    const enCurso = ESTADOS_EN_CURSO.has(estado);
    const admin = rol === 'admin';
    const motivo = typeof ota?.reportado?.reason === 'string' ? ota.reportado.reason : '';

    return {
      visible: admin,
      versionText: versionConocida ? versionCorriendo : 'Desconocida',
      versionDesconocida: !versionConocida,
      releases: disponibles,
      versionSeleccionada: seleccion ? seleccion.version : '',
      tieneActualizacion: disponibles.length > 0,
      aviso: !versionConocida
        ? 'No se puede ofrecer una actualización porque la versión del dispositivo es desconocida.'
        : disponibles.length > 0
          ? `Versión ${disponibles[0].version} disponible`
          : releasesActivos.length === 0
            ? 'No hay releases de firmware disponibles.'
            : 'El dispositivo está en la última versión disponible',
      estadoText: ETIQUETAS_ESTADO[estado] || 'Estado no disponible',
      motivo,
      solicitudDeshabilitada: !admin || !seleccion || enCurso,
      cancelacionVisible: admin && ESTADOS_CANCELABLES.has(estado),
      motivoNoCancelable: estado === 'descargando'
        ? 'No se puede cancelar mientras el dispositivo está descargando el firmware.'
        : '',
    };
  }

  function renderizarEstadoFirmware(elementos, modelo) {
    elementos.seccion.hidden = !modelo.visible;
    elementos.version.textContent = modelo.versionText;
    elementos.aviso.textContent = modelo.aviso;
    elementos.estado.textContent = modelo.estadoText;
    elementos.motivo.textContent = modelo.motivo;
    elementos.selectorLabel.classList.toggle('hidden', !modelo.tieneActualizacion);
    elementos.selectorLabel.classList.toggle('flex', modelo.tieneActualizacion);
    elementos.selector.hidden = !modelo.tieneActualizacion;
    elementos.solicitar.hidden = !modelo.tieneActualizacion;
    elementos.solicitar.disabled = modelo.solicitudDeshabilitada;
    elementos.cancelar.hidden = !modelo.cancelacionVisible;
    elementos.noCancelable.textContent = modelo.motivoNoCancelable;
    elementos.noCancelable.hidden = !modelo.motivoNoCancelable;
    elementos.motivo.hidden = !modelo.motivo;
  }

  function mensajeErrorHttp(status) {
    const mensajes = {
      400: 'La solicitud de OTA no es válida.',
      401: 'La sesión expiró. Iniciá sesión nuevamente.',
      403: 'No tenés permisos para operar la OTA de este dispositivo.',
      404: 'No se encontró el dispositivo o el release solicitado.',
      409: 'No se pudo completar la operación porque hay una OTA incompatible o el dispositivo ya usa esa versión.',
      422: 'El firmware instalado no cumple la versión mínima requerida para OTA.',
    };
    return mensajes[status] || 'No se pudo completar la operación de OTA.';
  }

  async function solicitarOta({ fetchImpl, confirmImpl, api = '', token, codigo, firmware }) {
    if (!confirmImpl(`¿Solicitar la actualización del dispositivo ${codigo} a la versión ${firmware}?`)) {
      return { cancelada: true };
    }

    const response = await fetchImpl(`${api}/api/dispositivos/${encodeURIComponent(codigo)}/ota`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: token,
      },
      body: JSON.stringify({ firmware }),
    });

    if (response.status !== 202) {
      return { ok: false, status: response.status, mensaje: mensajeErrorHttp(response.status) };
    }
    return { ok: true, data: await response.json() };
  }

  async function cancelarOta({ fetchImpl, confirmImpl, api = '', token, codigo }) {
    if (!confirmImpl(`¿Cancelar la OTA del dispositivo ${codigo}?`)) {
      return { cancelada: true };
    }

    const response = await fetchImpl(`${api}/api/dispositivos/${encodeURIComponent(codigo)}/ota`, {
      method: 'DELETE',
      headers: { Authorization: token },
    });

    if (response.status !== 200) {
      return { ok: false, status: response.status, mensaje: mensajeErrorHttp(response.status) };
    }
    const data = await response.json();
    return {
      ok: true,
      advertencia: typeof data.advertencia === 'string' ? data.advertencia : null,
    };
  }

  function crearSondeoAcotado({
    onSondear,
    onLimite,
    intervaloMs = POLL_INTERVAL_MS,
    duracionMaximaMs = POLL_MAX_DURATION_MS,
    ahora = Date.now,
    iniciarIntervalo = setInterval,
    detenerIntervalo = clearInterval,
  }) {
    let intervalo = null;
    let inicio = 0;
    let consultando = false;
    let generacion = 0;

    function detener(motivo = 'manual') {
      generacion += 1;
      if (intervalo !== null) {
        detenerIntervalo(intervalo);
        intervalo = null;
      }
      if (motivo === 'limite') onLimite();
    }

    function iniciar(estado) {
      detener();
      if (!ESTADOS_SONDEABLES.has(estado)) return false;

      inicio = ahora();
      const generacionActual = generacion;
      intervalo = iniciarIntervalo(async () => {
        if (intervalo === null || generacion !== generacionActual) return;
        if (ahora() - inicio >= duracionMaximaMs) {
          detener('limite');
          return;
        }
        if (consultando) return;

        consultando = true;
        try {
          const estadoActualizado = await onSondear();
          if (generacion !== generacionActual) return;
          if (!ESTADOS_SONDEABLES.has(estadoActualizado)) detener();
        } finally {
          consultando = false;
        }

        if (
          intervalo !== null &&
          generacion === generacionActual &&
          ahora() - inicio >= duracionMaximaMs
        ) {
          detener('limite');
        }
      }, intervaloMs);
      return true;
    }

    return { iniciar, detener };
  }

  return {
    POLL_INTERVAL_MS,
    POLL_MAX_DURATION_MS,
    parseSemver,
    compararSemver,
    releasesSuperiores,
    crearModeloFirmware,
    renderizarEstadoFirmware,
    mensajeErrorHttp,
    solicitarOta,
    cancelarOta,
    crearSondeoAcotado,
  };
});
