const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ota = require('./shared/device-ota');

const releases = [
  { version: '1.2.8' },
  { version: '1.2.9' },
  { version: '1.2.10' },
  { version: '1.3.0' },
];

function modelo(estado, overrides = {}) {
  return ota.crearModeloFirmware({
    rol: 'admin',
    versionCorriendo: '1.2.9',
    releases,
    ota: { estado },
    ...overrides,
  });
}

function renderizar(model) {
  const elements = Object.fromEntries([
    'version',
    'aviso',
    'estado',
    'motivo',
    'noCancelable',
  ].map(key => [key, { textContent: '', hidden: false }]));
  elements.seccion = { hidden: true };
  const classes = new Set(['hidden']);
  elements.selectorLabel = {
    classList: {
      toggle(name, enabled) {
        if (enabled) classes.add(name);
        else classes.delete(name);
      },
    },
    get hidden() {
      return classes.has('hidden');
    },
  };
  elements.selector = { hidden: false };
  elements.solicitar = { hidden: false, disabled: false };
  elements.cancelar = { hidden: false };
  ota.renderizarEstadoFirmware(elements, model);
  return elements;
}

test('compara versiones semver numéricamente y ordena releases superiores', () => {
  assert.equal(ota.compararSemver('1.2.10', '1.2.9'), 1);
  assert.deepEqual(
    ota.releasesSuperiores(releases, '1.2.9').map(release => release.version),
    ['1.3.0', '1.2.10'],
  );
});

test('deshabilita solicitud para pendiente, descargando y sin_respuesta', () => {
  for (const estado of ['pendiente', 'descargando', 'sin_respuesta']) {
    assert.equal(modelo(estado).solicitudDeshabilitada, true);
  }
});

test('renderiza el estado sin_ota con texto accesible', () => {
  assert.equal(renderizar(modelo('sin_ota')).estado.textContent, 'Sin OTA');
});

test('renderiza el estado pendiente con cancelación disponible', () => {
  const elements = renderizar(modelo('pendiente'));
  assert.equal(elements.estado.textContent, 'Pendiente');
  assert.equal(elements.cancelar.hidden, false);
  assert.equal(elements.solicitar.disabled, true);
});

test('renderiza el estado descargando y explica que no se puede cancelar', () => {
  const elements = renderizar(modelo('descargando'));
  assert.equal(elements.estado.textContent, 'Descargando');
  assert.equal(elements.cancelar.hidden, true);
  assert.match(elements.noCancelable.textContent, /No se puede cancelar/);
});

test('renderiza el estado sin_respuesta con cancelación disponible', () => {
  const elements = renderizar(modelo('sin_respuesta'));
  assert.equal(elements.estado.textContent, 'Sin respuesta');
  assert.equal(elements.cancelar.hidden, false);
});

test('renderiza el estado aplicada', () => {
  assert.equal(renderizar(modelo('aplicada')).estado.textContent, 'Aplicada');
});

test('renderiza el estado fallida y su motivo', () => {
  const elements = renderizar(modelo('fallida', {
    ota: { estado: 'fallida', reportado: { reason: 'Hash inválido' } },
  }));
  assert.equal(elements.estado.textContent, 'Fallida');
  assert.equal(elements.motivo.textContent, 'Hash inválido');
  assert.equal(elements.motivo.hidden, false);
});

test('la sección y sus controles solo están disponibles para admin', () => {
  for (const rol of ['comun', 'platform_admin']) {
    const model = ota.crearModeloFirmware({
      rol,
      versionCorriendo: '1.2.9',
      releases,
      ota: { estado: 'sin_ota' },
    });
    assert.equal(model.visible, false);
    assert.equal(model.solicitudDeshabilitada, true);
    assert.equal(model.cancelacionVisible, false);
    assert.equal(renderizar(model).seccion.hidden, true);
  }
});

test('muestra aviso de versión disponible y preselecciona el release más alto', () => {
  const model = modelo('sin_ota');
  assert.equal(model.aviso, 'Versión 1.3.0 disponible');
  assert.equal(model.versionSeleccionada, '1.3.0');
});

test('muestra ausencia de actualización cuando no hay release superior', () => {
  const model = ota.crearModeloFirmware({
    rol: 'admin',
    versionCorriendo: '1.3.0',
    releases,
    ota: { estado: 'sin_ota' },
  });
  assert.equal(model.aviso, 'El dispositivo está en la última versión disponible');
  assert.equal(model.tieneActualizacion, false);
});

test('una versión desconocida no ofrece selector ni botón Actualizar', () => {
  const model = ota.crearModeloFirmware({
    rol: 'admin',
    versionCorriendo: null,
    releases,
    ota: { estado: 'sin_ota' },
  });
  assert.equal(model.aviso, 'No se puede ofrecer una actualización porque la versión del dispositivo es desconocida.');
  assert.equal(model.tieneActualizacion, false);
  assert.equal(model.solicitudDeshabilitada, true);
});

test('solicita una OTA confirmada y maneja respuesta exitosa', async () => {
  let llamada;
  const resultado = await ota.solicitarOta({
    fetchImpl: async (...args) => {
      llamada = args;
      return { status: 202, json: async () => ({ estado: 'pendiente' }) };
    },
    confirmImpl: () => true,
    codigo: 'DEVICE 1',
    firmware: '1.3.0',
  });
  assert.equal(resultado.ok, true);
  assert.equal(llamada[0], '/api/dispositivos/DEVICE%201/ota');
  assert.deepEqual(JSON.parse(llamada[1].body), { firmware: '1.3.0' });
});

test('muestra mensaje genérico ante conflicto 409 de solicitud', async () => {
  const resultado = await ota.solicitarOta({
    fetchImpl: async () => ({ status: 409 }),
    confirmImpl: () => true,
    codigo: 'DEVICE-1',
    firmware: '1.3.0',
  });
  assert.equal(resultado.mensaje, ota.mensajeErrorHttp(409));
});

test('muestra mensaje de versión mínima ante 422', async () => {
  const resultado = await ota.solicitarOta({
    fetchImpl: async () => ({ status: 422 }),
    confirmImpl: () => true,
    codigo: 'DEVICE-1',
    firmware: '1.3.0',
  });
  assert.match(resultado.mensaje, /versión mínima/);
});

test('muestra mensaje de permisos ante 403', async () => {
  const resultado = await ota.solicitarOta({
    fetchImpl: async () => ({ status: 403 }),
    confirmImpl: () => true,
    codigo: 'DEVICE-1',
    firmware: '1.3.0',
  });
  assert.match(resultado.mensaje, /permisos/);
});

test('solicitar OTA no llama a la API si se rechaza la confirmación', async () => {
  let llamada = false;
  const resultado = await ota.solicitarOta({
    fetchImpl: async () => { llamada = true; },
    confirmImpl: () => false,
    codigo: 'DEVICE-1',
    firmware: '1.3.0',
  });
  assert.equal(resultado.cancelada, true);
  assert.equal(llamada, false);
});

test('cancelar OTA requiere confirmación explícita', async () => {
  let llamada = false;
  const resultado = await ota.cancelarOta({
    fetchImpl: async () => { llamada = true; },
    confirmImpl: () => false,
    codigo: 'DEVICE-1',
  });
  assert.equal(resultado.cancelada, true);
  assert.equal(llamada, false);
});

test('cancelar OTA muestra la advertencia confirmada por el backend', async () => {
  const resultado = await ota.cancelarOta({
    fetchImpl: async () => ({
      status: 200,
      json: async () => ({ estado: 'sin_ota', advertencia: 'El broker no limpió el retained.' }),
    }),
    confirmImpl: () => true,
    codigo: 'DEVICE-1',
  });
  assert.equal(resultado.ok, true);
  assert.equal(resultado.advertencia, 'El broker no limpió el retained.');
});

test('el polling usa 10 segundos y termina al dejar estados sondeables', async () => {
  let tick;
  let detenido = false;
  let limitReached = false;
  const poller = ota.crearSondeoAcotado({
    onSondear: async () => 'aplicada',
    onLimite: () => { limitReached = true; },
    iniciarIntervalo: (callback, intervalo) => {
      tick = callback;
      assert.equal(intervalo, 10000);
      return 1;
    },
    detenerIntervalo: () => { detenido = true; },
  });
  assert.equal(poller.iniciar('pendiente'), true);
  await tick();
  assert.equal(detenido, true);
  assert.equal(limitReached, false);
});

test('el polling se detiene al alcanzar 10 minutos y avisa', async () => {
  let tick;
  let now = 0;
  let limitReached = false;
  let detenido = false;
  const poller = ota.crearSondeoAcotado({
    onSondear: async () => 'descargando',
    onLimite: () => { limitReached = true; },
    ahora: () => now,
    iniciarIntervalo: callback => {
      tick = callback;
      return 2;
    },
    detenerIntervalo: () => { detenido = true; },
  });
  poller.iniciar('descargando');
  now = 600000;
  await tick();
  assert.equal(detenido, true);
  assert.equal(limitReached, true);
});

test('no inicia polling para sin_respuesta ni para estados terminales', () => {
  let intervalosIniciados = 0;
  const poller = ota.crearSondeoAcotado({
    onSondear: async () => 'sin_ota',
    onLimite: () => {},
    iniciarIntervalo: () => { intervalosIniciados += 1; return 3; },
    detenerIntervalo: () => {},
  });
  assert.equal(poller.iniciar('sin_respuesta'), false);
  assert.equal(poller.iniciar('fallida'), false);
  assert.equal(intervalosIniciados, 0);
});

test('los textos dinámicos se renderizan como texto y no como HTML', () => {
  const elements = renderizar(modelo('fallida', {
    ota: { estado: 'fallida', reportado: { reason: '<img src=x onerror=alert(1)>' } },
  }));
  assert.equal(elements.motivo.textContent, '<img src=x onerror=alert(1)>');
  assert.equal(elements.motivo.hidden, false);
});

test('configuración carga el módulo OTA compartido antes de app.js', () => {
  const source = fs.readFileSync(path.join(__dirname, 'configuracion.html'), 'utf8');
  assert.ok(source.indexOf('shared/device-ota.js') < source.indexOf('shared/app.js'));
});

test('configuración detiene polling al ocultar la pestaña, salir y cambiar dispositivo', () => {
  const source = fs.readFileSync(path.join(__dirname, 'configuracion.html'), 'utf8');
  assert.match(source, /document\.visibilityState === 'hidden'\) sondeoFirmware\.detener\(\)/);
  assert.match(source, /window\.addEventListener\('pagehide', \(\) => \{\s*paginaFirmwareActiva = false;\s*sondeoFirmware\.detener\(\)/);
  assert.match(source, /if \(seleccionado !== dispositivoActual\) \{[\s\S]*?sondeoFirmware\.detener\(\)/);
  assert.match(source, /iniciarSondeo && paginaFirmwareActiva && document\.visibilityState !== 'hidden'/);
});
