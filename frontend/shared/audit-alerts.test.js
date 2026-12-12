const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { formatearRecuperacion } = require('./audit-alerts');

const auditorPath = path.resolve(__dirname, '../auditor.html');

test('US4 muestra hora local y duración a partir de fechas persistidas', () => {
  assert.equal(
    formatearRecuperacion({
      timestamp: '2026-01-10T12:00:00.000Z',
      recuperada_en: '2026-01-10T13:30:00.000Z',
    }),
    'Recuperada a las 10:30, duración 1 h 30 min'
  );
});

test('US4 no inventa recuperación para alertas antiguas ni fechas inválidas', () => {
  assert.equal(formatearRecuperacion({ recuperada_en: null }), 'Sin dato de recuperación');
  assert.equal(
    formatearRecuperacion({
      timestamp: 'no-es-una-fecha',
      recuperada_en: '2026-01-10T13:30:00.000Z',
    }),
    'Sin dato de recuperación'
  );
});

test('US5 la recuperación desconocida es compacta y conserva texto para lector de pantalla', () => {
  const auditor = fs.readFileSync(auditorPath, 'utf8');

  assert.match(auditor, /class="audit-recovery-missing"/);
  assert.match(auditor, /aria-hidden="true">—<\/span>/);
  assert.match(auditor, /class="sr-only">Sin dato de recuperación<\/span>/);
});

test('US4 ofrece filtros accesibles que se envían al servidor junto con la página', () => {
  const auditor = fs.readFileSync(auditorPath, 'utf8');

  assert.match(auditor, /<select id="filtro-variable"[^>]*onchange="cambiarFiltro\(\)"/);
  assert.match(auditor, /<input[^>]*id="filtro-busqueda"[^>]*type="search"/);
  assert.match(auditor, /params\.set\('variable', variable\)/);
  assert.match(auditor, /params\.set\('busqueda', busqueda\)/);
  assert.match(auditor, /min-h-11[^"]*focus-visible:outline/);
  assert.match(auditor, /Recuperada a las|formatearRecuperacion/);
});
