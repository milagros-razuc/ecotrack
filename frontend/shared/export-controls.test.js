const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const historical = fs.readFileSync(path.join(root, 'historico.html'), 'utf8');
const auditor = fs.readFileSync(path.join(root, 'auditor.html'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

test('US5 muestra exportaciones solo admin con controles accesibles', () => {
  for (const [html, ids] of [
    [historical, ['btn-exportar-lecturas', 'separador-lecturas']],
    [auditor, ['btn-exportar-alertas', 'separador-alertas']],
    [auditor, ['btn-exportar-actividad', 'separador-actividad']],
  ]) {
    for (const id of ids) {
      const element = html.match(new RegExp(`<[^>]+id="${id}"[^>]*>`));
      assert.ok(element, `falta el control ${id}`);
      assert.match(element[0], /data-admin-only|<select/);
    }
  }
  assert.match(app, /querySelectorAll\('\[data-admin-only\]'\)/);
  assert.match(historical, /min-h-11[^"]*focus-visible:outline/);
  assert.match(auditor, /min-h-11[^"]*focus-visible:outline/);
  assert.match(historical, /id="error-exportar-lecturas" role="alert"/);
  assert.match(auditor, /id="error-exportar-alertas" role="alert"/);
  assert.match(auditor, /id="error-exportar-actividad" role="alert"/);
});

test('US5 pasa a cada endpoint los filtros actuales de pantalla y el separador', () => {
  assert.match(historical, /fechaDesde/);
  assert.match(historical, /fechaHasta/);
  assert.match(historical, /select-dispositivo/);
  assert.match(historical, /exportarLecturasCsv/);
  assert.match(historical, /separador-lecturas/);
  assert.match(auditor, /exportarAlertasCsv/);
  assert.match(auditor, /filtro-dispositivo/);
  assert.match(auditor, /filtro-estado/);
  assert.match(auditor, /filtro-variable/);
  assert.match(auditor, /filtro-busqueda/);
  assert.match(auditor, /act-filtro-entidad/);
  assert.match(auditor, /act-filtro-accion/);
  assert.match(auditor, /exportarActividadCsv/);
  assert.equal((historical.match(/value=","/g) || []).length, 1);
  assert.equal((historical.match(/value=";"/g) || []).length, 1);
  assert.equal((auditor.match(/value=","/g) || []).length, 2);
  assert.equal((auditor.match(/value=";"/g) || []).length, 2);
});

test('US5 descarga con la sesión autenticada y muestra errores del backend', () => {
  assert.match(app, /async function descargarCsvAutorizado/);
  assert.match(app, /Authorization:\s*token/);
  assert.match(app, /response\.blob\(\)/);
  assert.match(app, /URL\.createObjectURL/);
  assert.match(app, /mensaje\.classList\.remove\('hidden'\)/);
});
