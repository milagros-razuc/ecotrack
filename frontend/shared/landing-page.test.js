const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repository = path.resolve(__dirname, '../..');
const frontend = path.join(repository, 'frontend');
const landingPath = path.join(frontend, 'landing.html');

test('la homepage es pública, comunica el producto y etiqueta sus datos ilustrativos', () => {
  const html = fs.readFileSync(landingPath, 'utf8');
  assert.match(html, /<html lang="es-AR">/);
  assert.match(html, /temperatura, humedad y luminosidad/i);
  assert.match(html, /Viveros/);
  assert.match(html, /Cultivos bajo cubierta/);
  assert.match(html, /Laboratorios/);
  assert.match(html, /PyMEs/);
  assert.match(html, /Datos de ejemplo · no son lecturas en vivo/);
  assert.match(html, /href="https:\/\/app\.ecotrack\.ar\/"/);
  assert.match(html, /<img[^>]+alt="EcoTrack · Tecnología IoT"/);
  assert.doesNotMatch(html, /shared\/app\.js/);
  assert.doesNotMatch(html, /<form\b/i);
});

test('todos los accesos llevan a la plataforma y los recursos locales existen', () => {
  const html = fs.readFileSync(landingPath, 'utf8');
  const hrefs = [...html.matchAll(/\bhref="([^"]+)"/g)].map(match => match[1]);
  for (const href of hrefs) {
    if (href.startsWith('#') || href === '/' || href === 'https://app.ecotrack.ar/') continue;
    assert.ok(!href.includes('://') && fs.existsSync(path.join(frontend, href)), `destino inválido: ${href}`);
  }
  assert.doesNotMatch(html, /href="\/login\.html"/);
  for (const [, src] of html.matchAll(/\bsrc="([^"]+)"/g)) {
    assert.ok(fs.existsSync(path.join(frontend, src)), `recurso inexistente: ${src}`);
  }
});

test('los enlaces a secciones internas resuelven a identificadores existentes', () => {
  const html = fs.readFileSync(landingPath, 'utf8');
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  const fragments = [...html.matchAll(/\bhref="#([^"]+)"/g)].map(match => match[1]);
  assert.ok(fragments.length > 0);
  for (const fragment of fragments) {
    assert.ok(ids.has(fragment), `el enlace #${fragment} debe tener un destino`);
  }
});

test('las configuraciones de Caddy sirven la portada y mantienen el proxy web', () => {
  for (const file of ['Caddyfile', 'Caddyfile.local', 'Caddyfile.production']) {
    const config = fs.readFileSync(path.join(repository, 'caddy', file), 'utf8');
    assert.match(config, /@homepage path \/\s*rewrite @homepage \/landing\.html/s, `${file} debe resolver / a landing.html`);
    assert.match(config, /reverse_proxy frontend:80/, `${file} debe conservar el proxy al frontend`);
    assert.match(config, /reverse_proxy backend:3000/, `${file} debe conservar las rutas del backend`);
  }
});

test('el dashboard y el login existentes siguen presentes como rutas explícitas', () => {
  assert.ok(fs.existsSync(path.join(frontend, 'index.html')));
  assert.ok(fs.existsSync(path.join(frontend, 'login.html')));
  const dashboard = fs.readFileSync(path.join(frontend, 'index.html'), 'utf8');
  assert.match(dashboard, /data-page="index"/);
  assert.match(dashboard, /shared\/app\.js/);
});

test('producción separa el sitio público del acceso a la aplicación', () => {
  const config = fs.readFileSync(path.join(repository, 'caddy', 'Caddyfile.production'), 'utf8');
  assert.match(config, /@app_root path \/\s*redir @app_root \/login\.html 302/);
  assert.match(config, /\{\$SITE_PUBLIC_HOST:ecotrack\.ar\}/);
  assert.match(config, /rewrite @homepage \/landing\.html/);
});
