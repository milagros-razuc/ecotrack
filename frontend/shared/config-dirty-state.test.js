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

test('CP-RF09 switches verdes y controles de solo administrador accesibles', () => {
  const htmlPath = path.resolve(__dirname, '../configuracion.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const cssPath = path.resolve(__dirname, 'common.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  const darkTheme = css.match(/\.dark\s*\{([\s\S]*?)\}/)[1];

  function color(scope, name) {
    const match = scope.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(match, `falta el token CSS ${name}`);
    return match[1];
  }

  function luminancia(hex) {
    const channels = hex.slice(1).match(/.{2}/g).map((channel) => parseInt(channel, 16) / 255);
    const linear = channels.map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    );
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  }

  function ratio(left, right) {
    const values = [luminancia(left), luminancia(right)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  }

  const lightContrast = ratio(color(css, '--color-primary'), color(css, '--color-surface'));
  const darkContrast = ratio(color(darkTheme, '--color-primary'), color(darkTheme, '--color-surface'));
  const lightTextContrast = ratio(color(css, '--color-text'), color(css, '--color-surface'));
  const darkTextContrast = ratio(color(darkTheme, '--color-text'), color(darkTheme, '--color-surface'));
  const lightMutedContrast = ratio(color(css, '--color-muted-text'), color(css, '--color-surface'));
  const darkMutedContrast = ratio(color(darkTheme, '--color-muted-text'), color(darkTheme, '--color-surface'));
  assert.ok(lightContrast >= 4.5, `contraste claro insuficiente: ${lightContrast}`);
  assert.ok(darkContrast >= 4.5, `contraste oscuro insuficiente: ${darkContrast}`);
  assert.ok(lightTextContrast >= 4.5, `texto claro insuficiente: ${lightTextContrast}`);
  assert.ok(darkTextContrast >= 4.5, `texto oscuro insuficiente: ${darkTextContrast}`);
  assert.ok(lightMutedContrast >= 4.5, `texto secundario claro insuficiente: ${lightMutedContrast}`);
  assert.ok(darkMutedContrast >= 4.5, `texto secundario oscuro insuficiente: ${darkMutedContrast}`);
  assert.match(html, /accent-color:\s*var\(--color-primary\)/);
  assert.match(html, /background:\s*var\(--color-surface\)/);
  assert.match(html, /\.config-switch-label,\s*\.config-switch-state\s*\{\s*color:\s*var\(--color-text\)/);
  assert.match(html, /\.config-permission-note\s*\{\s*color:\s*var\(--color-muted-text\)/);
  assert.match(html, /id="telegram-user-active"[^>]*aria-describedby="telegram-preference-state"/);
  assert.match(html, /id="telegram-preference-state"[^>]*>Desactivado/);
  assert.match(html, /input\.checked \? 'Activado' : 'Desactivado'/);
  assert.match(html, /class="config-switch-state input-notif-state text-label-sm text-on-surface"/);
  assert.doesNotMatch(html, /id="firmware-ota-section"[^>]*data-admin-only/);
  assert.match(html, /id="firmware-permission-note"/);
  assert.match(html, /id="shadow-permission-note"/);
  assert.match(html, /Solo lectura: solo un administrador/);
  assert.match(html, /elementosFirmware\.actualizarEstado\.disabled = true/);
  assert.match(html, /shadowIntervalo\.disabled = !puedeCambiarShadow/);
  assert.match(html, /btnGuardar\.disabled = !esAdmin/);
});
