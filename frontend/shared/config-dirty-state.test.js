const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const dirtyState = require('./config-dirty-state');

test('CP-RF08 marca cambios de umbral y vuelve a limpio tras guardar', () => {
  const tracker = dirtyState.crearSeguimientoCambios();
  const inicial = {
    dispositivoCodigo: 'ET-A',
    sensores: [{ variable: 'temperatura', minimo: '10', notificacionesActivas: false }],
  };
  const editado = {
    ...inicial,
    sensores: [{ ...inicial.sensores[0], notificacionesActivas: true }],
  };

  tracker.marcarGuardado(inicial);
  assert.equal(tracker.hayCambios(inicial), false);
  assert.equal(tracker.hayCambios(editado), true);

  tracker.marcarGuardado(editado);
  assert.equal(tracker.hayCambios(editado), false);
});

test('CP-RF08 advierte antes de salir solo cuando hay cambios sin guardar', () => {
  let preventDefaultCalled = false;
  const evento = {
    preventDefault() {
      preventDefaultCalled = true;
    },
  };

  assert.equal(dirtyState.advertirAntesDeSalir(evento, true), true);
  assert.equal(preventDefaultCalled, true);
  assert.equal(evento.returnValue, '');

  preventDefaultCalled = false;
  assert.equal(dirtyState.advertirAntesDeSalir({}, false), false);
  assert.equal(preventDefaultCalled, false);
});

test('CP-RF08 Configuración integra el orden, estado pendiente y confirmación de salida', () => {
  const htmlPath = path.resolve(__dirname, '../configuracion.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const inlineScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1])
    .join('\n');

  assert.match(html, /id="estado-cambios"[^>]*role="status"/);
  assert.match(inlineScript, /addEventListener\('beforeunload'/);
  const orderMatch = inlineScript.match(/const ordenSeccionesConfiguracion = \[([\s\S]*?)\];/);
  assert.ok(orderMatch);
  assert.deepEqual(
    [...orderMatch[1].matchAll(/'([^']+)'/g)].map((match) => match[1]),
    [
      'config-intro-section',
      'selected-device-section',
      'threshold-settings-section',
      'telegram-config-section',
      'firmware-ota-section',
      'shadow-dispositivo',
      'threshold-info-section',
    ],
  );
  assert.doesNotThrow(() => new vm.Script(inlineScript));
});
