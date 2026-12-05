(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ecotrackPlatformFirmware = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const MAX_FIRMWARE_SIZE = 1966080;

  function isPlatformAdmin(role) {
    return role === 'platform_admin';
  }

  async function validateFirmwareFile(file) {
    if (!file || typeof file.name !== 'string' || !/\.bin$/i.test(file.name)) {
      return { ok: false, error: 'Seleccioná un archivo con extensión .bin.' };
    }
    if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_FIRMWARE_SIZE) {
      return { ok: false, error: 'El archivo debe tener entre 1 y 1.966.080 bytes.' };
    }
    try {
      const bytes = new Uint8Array(await file.slice(0, 1).arrayBuffer());
      if (bytes.length !== 1 || bytes[0] !== 0xE9) {
        return { ok: false, error: 'El archivo no tiene el magic byte ESP32 esperado.' };
      }
    } catch {
      return { ok: false, error: 'No se pudo validar el archivo seleccionado.' };
    }
    return { ok: true };
  }

  function confirmationSummary(version, size) {
    return `Vas a publicar la versión ${version} (${size} bytes). El binario se ejecutará en los equipos de todos los clientes. Escribí ${version} para confirmar.`;
  }

  function matchesConfirmation(version, typedVersion) {
    return typeof version === 'string' && typedVersion === version;
  }

  function messageForResponse(status, body = {}) {
    if (status === 401) return 'La sesión expiró. Iniciá sesión nuevamente.';
    if (status === 403) return 'No tenés permisos para administrar firmware.';
    if (status === 404) return 'No se encontró el release solicitado.';
    if (status === 409 && Number.isInteger(body.dispositivosAfectados)) {
      return `No se puede desactivar mientras haya OTAs en curso (${body.dispositivosAfectados} dispositivos afectados).`;
    }
    if (status === 409) return 'Ya existe un release con esa versión.';
    if (status === 413) return 'El binario supera el tamaño máximo permitido.';
    if (status === 429) return 'Se alcanzó el límite de publicaciones. Intentá más tarde.';
    if (status === 400) return 'Los datos del release o el binario no son válidos.';
    return 'No se pudo completar la operación de firmware.';
  }

  function createPublishRequest({ apiBase = '', token, version, notes, file }) {
    const query = new URLSearchParams({ version });
    if (notes) query.set('notas', notes);
    return {
      url: `${apiBase}/api/plataforma/firmware/releases?${query}`,
      options: {
        method: 'POST',
        headers: {
          Authorization: token,
          'Content-Type': 'application/octet-stream',
        },
        body: file,
      },
    };
  }

  function appendCell(row, value, documentRef) {
    const cell = documentRef.createElement('td');
    cell.className = 'border-b border-outline-variant px-3 py-2';
    cell.textContent = value === null || value === undefined ? '—' : String(value);
    row.append(cell);
  }

  function createReleaseRow(release, documentRef, onChange) {
    const row = documentRef.createElement('tr');
    appendCell(row, release.version, documentRef);
    appendCell(row, release.sizeBytes, documentRef);
    appendCell(row, release.sha256, documentRef);
    appendCell(row, release.notes || 'Sin notas', documentRef);
    appendCell(row, release.active ? 'Activo' : 'Inactivo', documentRef);
    appendCell(row, release.createdAt, documentRef);
    appendCell(row, release.createdBy, documentRef);

    const actions = documentRef.createElement('td');
    actions.className = 'border-b border-outline-variant px-3 py-2';
    const button = documentRef.createElement('button');
    button.type = 'button';
    button.className = 'border rounded px-3 py-1';
    button.textContent = release.active ? 'Desactivar' : 'Reactivar';
    button.addEventListener('click', () => onChange(release));
    actions.append(button);
    row.append(actions);
    return row;
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch {
      return {};
    }
  }

  function createPanel({
    root,
    apiBase = '',
    token,
    fetchImpl = fetch,
    confirmImpl = (message) => window.confirm(message),
  }) {
    const documentRef = root.ownerDocument;
    const form = root.querySelector('[data-platform-firmware-form]');
    const versionInput = root.querySelector('[data-platform-firmware-version]');
    const notesInput = root.querySelector('[data-platform-firmware-notes]');
    const fileInput = root.querySelector('[data-platform-firmware-file]');
    const errorMessage = root.querySelector('[data-platform-firmware-error]');
    const statusMessage = root.querySelector('[data-platform-firmware-status]');
    const confirmation = root.querySelector('[data-platform-firmware-confirmation]');
    const confirmationMessage = root.querySelector('[data-platform-firmware-confirmation-message]');
    const confirmationVersion = root.querySelector('[data-platform-firmware-confirmation-version]');
    const confirmButton = root.querySelector('[data-platform-firmware-confirm]');
    const cancelButton = root.querySelector('[data-platform-firmware-cancel]');
    const releasesBody = root.querySelector('[data-platform-firmware-releases]');
    let pendingUpload = null;

    async function requestJson(url, options) {
      const response = await fetchImpl(url, options);
      const body = await readJson(response);
      if (!response.ok) {
        const error = new Error(messageForResponse(response.status, body));
        error.status = response.status;
        throw error;
      }
      return body;
    }

    async function loadReleases() {
      statusMessage.textContent = 'Cargando releases…';
      try {
        const releases = await requestJson(`${apiBase}/api/plataforma/firmware/releases`, {
          headers: { Authorization: token },
        });
        releasesBody.replaceChildren(...releases.map((release) => createReleaseRow(
          release,
          documentRef,
          toggleRelease,
        )));
        statusMessage.textContent = `${releases.length} releases cargados.`;
      } catch (error) {
        statusMessage.textContent = error.message || 'No se pudo cargar el catálogo de firmware.';
      }
    }

    async function toggleRelease(release) {
      const nextActive = !release.active;
      const verb = nextActive ? 'reactivar' : 'desactivar';
      if (!confirmImpl(`¿Querés ${verb} el release ${release.version}?`)) return;
      errorMessage.textContent = '';
      try {
        await requestJson(
          `${apiBase}/api/plataforma/firmware/releases/${encodeURIComponent(release.version)}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: token,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ active: nextActive }),
          },
        );
        statusMessage.textContent = `Release ${release.version}: ${nextActive ? 'activo' : 'inactivo'}.`;
        await loadReleases();
      } catch (error) {
        errorMessage.textContent = error.message || 'No se pudo cambiar el estado del release.';
      }
    }

    function clearConfirmation() {
      pendingUpload = null;
      confirmationVersion.value = '';
      confirmationMessage.textContent = '';
      confirmation.classList.add('hidden');
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorMessage.textContent = '';
      const version = versionInput.value.trim();
      if (!/^\d+\.\d+\.\d+$/.test(version)) {
        errorMessage.textContent = 'La versión debe tener formato SemVer X.Y.Z.';
        return;
      }
      const file = fileInput.files?.[0];
      const validation = await validateFirmwareFile(file);
      if (!validation.ok) {
        errorMessage.textContent = validation.error;
        return;
      }
      pendingUpload = { version, notes: notesInput.value.trim(), file };
      confirmationMessage.textContent = confirmationSummary(version, file.size);
      confirmation.classList.remove('hidden');
      confirmationVersion.focus();
    });

    confirmButton.addEventListener('click', async () => {
      if (!pendingUpload
          || !matchesConfirmation(pendingUpload.version, confirmationVersion.value)) {
        errorMessage.textContent = 'Escribí la versión exacta para confirmar la publicación.';
        return;
      }
      errorMessage.textContent = '';
      confirmButton.disabled = true;
      try {
        const request = createPublishRequest({
          apiBase,
          token,
          ...pendingUpload,
        });
        const release = await requestJson(request.url, request.options);
        statusMessage.textContent = `Release ${release.version} publicado.`;
        form.reset();
        clearConfirmation();
        await loadReleases();
      } catch (error) {
        errorMessage.textContent = error.message || 'No se pudo publicar el release.';
      } finally {
        confirmButton.disabled = false;
      }
    });

    cancelButton.addEventListener('click', () => {
      clearConfirmation();
      errorMessage.textContent = '';
    });

    return { loadReleases };
  }

  return {
    MAX_FIRMWARE_SIZE,
    isPlatformAdmin,
    validateFirmwareFile,
    confirmationSummary,
    matchesConfirmation,
    messageForResponse,
    createPublishRequest,
    createReleaseRow,
    createPanel,
  };
});
