const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const firmware = require('./shared/platform-firmware');

class Element {
  constructor(ownerDocument = null) {
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.listeners = new Map();
    this.classNames = new Set();
    this.classList = {
      add: (name) => this.classNames.add(name),
      remove: (name) => this.classNames.delete(name),
      contains: (name) => this.classNames.has(name),
    };
    this.value = '';
    this.files = [];
    this.textContent = '';
    this.disabled = false;
  }

  addEventListener(type, callback) {
    this.listeners.set(type, callback);
  }

  async dispatch(type, event = {}) {
    const callback = this.listeners.get(type);
    if (callback) await callback({ preventDefault() {}, ...event });
  }

  append(...elements) {
    this.children.push(...elements);
  }

  replaceChildren(...elements) {
    this.children = elements;
  }

  focus() {}

  reset() {
    this.value = '';
    this.files = [];
  }
}

class Document {
  createElement() {
    return new Element(this);
  }
}

function createPanelHarness({ fetchImpl = async () => ({ ok: true, json: async () => [] }), confirmImpl = () => true } = {}) {
  const documentRef = new Document();
  const selectors = [
    '[data-platform-firmware-form]',
    '[data-platform-firmware-version]',
    '[data-platform-firmware-notes]',
    '[data-platform-firmware-file]',
    '[data-platform-firmware-error]',
    '[data-platform-firmware-status]',
    '[data-platform-firmware-confirmation]',
    '[data-platform-firmware-confirmation-message]',
    '[data-platform-firmware-confirmation-version]',
    '[data-platform-firmware-confirm]',
    '[data-platform-firmware-cancel]',
    '[data-platform-firmware-releases]',
  ];
  const elements = new Map(selectors.map((selector) => [selector, new Element(documentRef)]));
  const root = {
    ownerDocument: documentRef,
    querySelector: (selector) => elements.get(selector),
  };
  const panel = firmware.createPanel({
    root,
    apiBase: '/api-root',
    token: 'session-token',
    fetchImpl,
    confirmImpl,
  });
  return { panel, elements };
}

function firmwareFile({ name = 'release.bin', size = 1, firstByte = 0xE9 } = {}) {
  return {
    name,
    size,
    slice: () => ({
      arrayBuffer: async () => Uint8Array.of(firstByte).buffer,
    }),
  };
}

async function prepareConfirmation(harness, file = firmwareFile()) {
  const { elements } = harness;
  elements.get('[data-platform-firmware-version]').value = '2.1.0';
  elements.get('[data-platform-firmware-notes]').value = 'stable';
  elements.get('[data-platform-firmware-file]').files = [file];
  await elements.get('[data-platform-firmware-form]').dispatch('submit');
}

test('solo platform_admin puede ver el panel de releases', () => {
  assert.equal(firmware.isPlatformAdmin('platform_admin'), true);
  assert.equal(firmware.isPlatformAdmin('admin'), false);
  assert.equal(firmware.isPlatformAdmin('comun'), false);
  const page = fs.readFileSync(path.join(__dirname, 'plataforma.html'), 'utf8');
  assert.match(page, /if \(ecotrackPlatformFirmware\.isPlatformAdmin\(rol\)\) \{\s*const firmwareSection/);
  assert.match(page, /id="platform-firmware-section" class="hidden/);
});

test('la validación preventiva acepta un binario ESP32 dentro del límite', async () => {
  assert.deepEqual(await firmware.validateFirmwareFile(firmwareFile()), { ok: true });
});

test('la validación preventiva rechaza una extensión distinta de bin', async () => {
  const result = await firmware.validateFirmwareFile(firmwareFile({ name: 'release.txt' }));
  assert.equal(result.ok, false);
  assert.match(result.error, /\.bin/);
});

test('la validación preventiva rechaza un archivo vacío', async () => {
  const result = await firmware.validateFirmwareFile(firmwareFile({ size: 0 }));
  assert.equal(result.ok, false);
  assert.match(result.error, /1\.966\.080/);
});

test('la validación preventiva rechaza archivos mayores al máximo', async () => {
  const result = await firmware.validateFirmwareFile(firmwareFile({ size: firmware.MAX_FIRMWARE_SIZE + 1 }));
  assert.equal(result.ok, false);
});

test('la validación preventiva rechaza un magic byte ESP32 incorrecto', async () => {
  const result = await firmware.validateFirmwareFile(firmwareFile({ firstByte: 0 }));
  assert.equal(result.ok, false);
  assert.match(result.error, /magic byte/);
});

test('la confirmación reforzada muestra versión, tamaño y alcance antes de publicar', async () => {
  const harness = createPanelHarness();
  await prepareConfirmation(harness, firmwareFile({ size: 1234 }));
  const { elements } = harness;
  assert.equal(elements.get('[data-platform-firmware-confirmation]').classList.contains('hidden'), false);
  assert.match(elements.get('[data-platform-firmware-confirmation-message]').textContent, /2\.1\.0/);
  assert.match(elements.get('[data-platform-firmware-confirmation-message]').textContent, /1234 bytes/);
  assert.match(elements.get('[data-platform-firmware-confirmation-message]').textContent, /todos los clientes/);
});

test('la publicación no se envía hasta escribir exactamente la versión', async () => {
  let requests = 0;
  const harness = createPanelHarness({
    fetchImpl: async () => {
      requests += 1;
      return {
        ok: true,
        json: async () => (requests === 1 ? { version: '2.1.0' } : []),
      };
    },
  });
  await prepareConfirmation(harness);
  const { elements } = harness;
  const typedVersion = elements.get('[data-platform-firmware-confirmation-version]');
  const confirmButton = elements.get('[data-platform-firmware-confirm]');
  typedVersion.value = '2.1';
  await confirmButton.dispatch('click');
  assert.equal(requests, 0);
  assert.match(elements.get('[data-platform-firmware-error]').textContent, /versión exacta/);
  typedVersion.value = '2.1.0';
  await confirmButton.dispatch('click');
  assert.equal(requests, 2);
  assert.equal(elements.get('[data-platform-firmware-status]').textContent, '0 releases cargados.');
});

test('la publicación envía octet-stream autenticado al endpoint de plataforma', async () => {
  const calls = [];
  const harness = createPanelHarness({
    fetchImpl: async (...args) => {
      calls.push(args);
      return {
        ok: true,
        json: async () => (calls.length === 1 ? { version: '2.1.0' } : []),
      };
    },
  });
  await prepareConfirmation(harness);
  harness.elements.get('[data-platform-firmware-confirmation-version]').value = '2.1.0';
  await harness.elements.get('[data-platform-firmware-confirm]').dispatch('click');
  assert.equal(calls[0][0], '/api-root/api/plataforma/firmware/releases?version=2.1.0&notas=stable');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].headers.Authorization, 'session-token');
  assert.equal(calls[0][1].headers['Content-Type'], 'application/octet-stream');
});

test('la publicación muestra un mensaje genérico ante 409', async () => {
  const harness = createPanelHarness({
    fetchImpl: async () => ({ ok: false, status: 409, json: async () => ({}) }),
  });
  await prepareConfirmation(harness);
  harness.elements.get('[data-platform-firmware-confirmation-version]').value = '2.1.0';
  await harness.elements.get('[data-platform-firmware-confirm]').dispatch('click');
  assert.equal(harness.elements.get('[data-platform-firmware-error]').textContent, 'Ya existe un release con esa versión.');
});

test('la publicación comunica el límite ante 413', async () => {
  const harness = createPanelHarness({
    fetchImpl: async () => ({ ok: false, status: 413, json: async () => ({}) }),
  });
  await prepareConfirmation(harness);
  harness.elements.get('[data-platform-firmware-confirmation-version]').value = '2.1.0';
  await harness.elements.get('[data-platform-firmware-confirm]').dispatch('click');
  assert.match(harness.elements.get('[data-platform-firmware-error]').textContent, /tamaño máximo/);
});

test('la publicación informa falta de permisos ante 403', async () => {
  const harness = createPanelHarness({
    fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ error: 'internal detail' }) }),
  });
  await prepareConfirmation(harness);
  harness.elements.get('[data-platform-firmware-confirmation-version]').value = '2.1.0';
  await harness.elements.get('[data-platform-firmware-confirm]').dispatch('click');
  assert.equal(harness.elements.get('[data-platform-firmware-error]').textContent, 'No tenés permisos para administrar firmware.');
  assert.doesNotMatch(harness.elements.get('[data-platform-firmware-error]').textContent, /internal detail/);
});

test('el conflicto de desactivación muestra cantidad de dispositivos y no detalles internos', () => {
  assert.equal(
    firmware.messageForResponse(409, { dispositivosAfectados: 3, error: 'internal detail' }),
    'No se puede desactivar mientras haya OTAs en curso (3 dispositivos afectados).',
  );
});

test('el panel muestra el conflicto 409 de desactivación', async () => {
  let requests = 0;
  const harness = createPanelHarness({
    fetchImpl: async (url, options = {}) => {
      requests += 1;
      if (options.method === 'PATCH') {
        return {
          ok: false,
          status: 409,
          json: async () => ({ dispositivosAfectados: 2 }),
        };
      }
      return {
        ok: true,
        json: async () => [{ version: '2.1.0', active: true }],
      };
    },
  });
  await harness.panel.loadReleases();
  const action = harness.elements.get('[data-platform-firmware-releases]').children[0]
    .children.at(-1).children[0];
  await action.dispatch('click');
  assert.equal(requests, 2);
  assert.match(harness.elements.get('[data-platform-firmware-error]').textContent, /2 dispositivos afectados/);
});

test('el panel refleja una desactivación exitosa como inactiva', async () => {
  let patchCount = 0;
  let listCount = 0;
  const harness = createPanelHarness({
    fetchImpl: async (url, options = {}) => {
      if (options.method === 'PATCH') {
        patchCount += 1;
        return { ok: true, json: async () => ({ version: '2.1.0', active: false }) };
      }
      listCount += 1;
      return {
        ok: true,
        json: async () => [{ version: '2.1.0', active: listCount === 1 }],
      };
    },
  });
  await harness.panel.loadReleases();
  let action = harness.elements.get('[data-platform-firmware-releases]').children[0]
    .children.at(-1).children[0];
  await action.dispatch('click');
  assert.equal(patchCount, 1);
  assert.equal(listCount, 2);
  action = harness.elements.get('[data-platform-firmware-releases]').children[0]
    .children.at(-1).children[0];
  assert.equal(action.textContent, 'Reactivar');
});

test('las releases activas e inactivas presentan acciones de desactivar y reactivar', () => {
  const documentRef = new Document();
  const actions = [];
  const active = firmware.createReleaseRow(
    { version: '2.1.0', active: true },
    documentRef,
    (release) => actions.push(release.version),
  );
  const inactive = firmware.createReleaseRow(
    { version: '2.0.0', active: false },
    documentRef,
    (release) => actions.push(release.version),
  );
  assert.equal(active.children.at(-1).children[0].textContent, 'Desactivar');
  assert.equal(inactive.children.at(-1).children[0].textContent, 'Reactivar');
  active.children.at(-1).children[0].dispatch('click');
  assert.deepEqual(actions, ['2.1.0']);
});

test('los valores del catálogo se asignan como texto y no como HTML', () => {
  const documentRef = new Document();
  const row = firmware.createReleaseRow({
    version: '<img src=x onerror=alert(1)>',
    notes: '<script>alert(1)</script>',
    active: false,
  }, documentRef, () => {});
  assert.equal(row.children[0].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(row.children[3].textContent, '<script>alert(1)</script>');
  assert.ok(row.children.every((cell) => !('innerHTML' in cell)));
});

test('desactivar un release requiere confirmación explícita', async () => {
  let requests = 0;
  const harness = createPanelHarness({
    fetchImpl: async () => {
      requests += 1;
      return {
        ok: true,
        json: async () => [{ version: '2.1.0', active: true }],
      };
    },
    confirmImpl: () => false,
  });
  await harness.panel.loadReleases();
  const action = harness.elements.get('[data-platform-firmware-releases]').children[0]
    .children.at(-1).children[0];
  await action.dispatch('click');
  assert.equal(requests, 1);
});
