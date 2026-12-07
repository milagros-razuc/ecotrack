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

test('CP-RF08 Configuración organiza pestañas y barra fija de cambios pendientes', () => {
  const htmlPath = path.resolve(__dirname, '../configuracion.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const inlineScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1])
    .join('\n');

  assert.match(html, /id="estado-cambios"[^>]*role="status"/);
  assert.match(html, /id="config-tabs"[^>]*role="tablist"/);
  assert.match(html, /id="estado-dispositivo"/);
  assert.match(html, /id="ultima-lectura-dispositivo"/);
  assert.match(html, /id="config-save-bar"[^>]*hidden/);
  assert.match(html, /id="btn-descartar"[^>]*>[\s\S]*?Descartar/);
  assert.match(html, /id="btn-guardar"[^>]*>[\s\S]*?Guardar cambios/);
  assert.match(html, /config-tab-button min-h-11/);
  assert.match(html, /id="btn-guardar"[\s\S]*?min-h-11/);
  assert.match(inlineScript, /configSaveBar\.hidden = !hayCambios/);
  assert.match(inlineScript, /btnDescartar\.addEventListener\('click'/);
  assert.match(inlineScript, /function descartarCambiosUmbrales/);
  assert.match(inlineScript, /actualizarFechaUltimaLectura\(ultimaLectura\)/);
  assert.match(inlineScript, /addEventListener\('beforeunload'/);
  const orderMatch = inlineScript.match(/const ordenSeccionesConfiguracion = \[([\s\S]*?)\];/);
  assert.ok(orderMatch);
  assert.deepEqual(
    [...orderMatch[1].matchAll(/'([^']+)'/g)].map((match) => match[1]),
    [
      'selected-device-section',
      'config-tabs',
      'config-tab-panel-umbrales',
      'config-tab-panel-intervalo',
      'config-tab-panel-firmware',
      'telegram-config-section',
    ],
  );
  assert.match(inlineScript, /mostrarToast\(\s*'Umbrales guardados correctamente'/);
  assert.doesNotThrow(() => new vm.Script(inlineScript));
});

test('CP-RF09 Configuración muestra estados Telegram y aclara el guardado automático', () => {
  const htmlPath = path.resolve(__dirname, '../configuracion.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const inlineScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1])
    .join('\n');

  assert.match(html, /Mi cuenta · Canales de notificación/);
  assert.match(html, /id="telegram-link-state"[^>]*role="status"/);
  assert.match(html, /id="telegram-link-countdown"/);
  assert.match(html, /id="telegram-preference-state"[^>]*role="status"/);
  assert.match(html, /La preferencia se guarda automáticamente/);
  assert.match(inlineScript, /obtenerEstadoVinculacion/);
  assert.match(inlineScript, /vinculacionExpiraEn: result\.vinculacionExpiraEn/);
  assert.match(inlineScript, /method: 'PATCH'/);
  assert.match(inlineScript, /\/api\/telegram\/me/);
});
