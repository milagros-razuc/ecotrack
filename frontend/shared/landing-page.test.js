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
  assert.match(html, /href="\/login\.html"/);
  assert.match(html, /<img[^>]+alt="EcoTrack · Tecnología IoT"/);
  assert.doesNotMatch(html, /shared\/app\.js/);
  assert.doesNotMatch(html, /<form\b/i);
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

test('cada configuración de Caddy publica la homepage en / y mantiene el proxy web', () => {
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
