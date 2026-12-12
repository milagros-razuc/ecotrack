const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { etiquetaRolSidebar } = require('./sidebar-role');

test('etiquetaRolSidebar muestra la etiqueta correspondiente', () => {
  assert.equal(etiquetaRolSidebar('platform_admin'), 'Plataforma');
  assert.equal(etiquetaRolSidebar('admin'), 'Administrador');
  assert.equal(etiquetaRolSidebar('comun'), 'Usuario');
  assert.equal(etiquetaRolSidebar('otro'), 'Usuario');
});

test('cada link de tenant del sidebar desktop y móvil está marcado', () => {
  const sidebar = fs.readFileSync(path.join(__dirname, 'sidebar.html'), 'utf8');
  const tenantPages = ['index', 'historico', 'configuracion', 'auditor'];

  for (const page of tenantPages) {
    const links = [...sidebar.matchAll(new RegExp(`<a[^>]*data-page="${page}"[^>]*>`, 'g'))];
    assert.equal(links.length, 2, `se esperaban dos links para ${page}`);
    for (const link of links) {
      assert.match(link[0], /data-tenant-only/);
    }
  }
});

test('los links administrativos y Registro de actividad están ocultos para común', () => {
  const sidebar = fs.readFileSync(path.join(__dirname, 'sidebar.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  const auditor = fs.readFileSync(path.join(__dirname, '..', 'auditor.html'), 'utf8');

  for (const page of ['usuarios', 'api-keys']) {
    const links = [...sidebar.matchAll(new RegExp(`<a[^>]*data-page="${page}"[^>]*>`, 'g'))];
    assert.equal(links.length, 2, `se esperaban links desktop y móvil para ${page}`);
    for (const link of links) assert.match(link[0], /data-admin-only/);
  }
  assert.match(auditor, /id="tab-btn-actividad" data-admin-only/);
  assert.match(app, /if \(!esAdmin\)[\s\S]*?querySelectorAll\('\[data-admin-only\]'\)/);
});

test('Auditoría ofrece comentar sin estado y conserva Gestionar solo para admin', () => {
  const auditor = fs.readFileSync(path.join(__dirname, '..', 'auditor.html'), 'utf8');

  assert.match(auditor, /aria-label="Agregar comentario a alerta/);
  assert.match(auditor, /body: JSON\.stringify\(\{ comentario \}\)/);
  assert.match(auditor, /\/api\/alertas\/\$\{alertaId\}\/comentarios/);
  assert.match(auditor, /\$\{esAdmin\s*\?[\s\S]*?abrirModalGestionar/);
});

test('Configuración deja valores operativos en solo lectura para común', () => {
  const configuracion = fs.readFileSync(path.join(__dirname, '..', 'configuracion.html'), 'utf8');

  assert.match(configuracion, /btnGuardar\.disabled = !esAdmin/);
  assert.match(configuracion, /shadowIntervalo\.disabled = !puedeCambiarShadow/);
  assert.match(configuracion, /if \(!esAdmin\) \{[\s\S]*?Solo lectura/);
  assert.match(configuracion, /La versión instalada se muestra en solo lectura/);
});
