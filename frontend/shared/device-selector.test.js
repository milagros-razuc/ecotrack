const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const selector = require('./device-selector');

const dispositivos = Array.from({ length: 50 }, (_, index) => ({
  codigo: `ET-${String(index + 1).padStart(3, '0')}`,
  nombre: `Sensor de humedad ${index + 1}`,
  ubicacion: `Sector ${Math.floor(index / 10) + 1}`,
  activo: true,
}));

test('el selector agrupa y filtra 50 dispositivos por código, nombre y ubicación', () => {
  const grupos = selector.agruparPorUbicacion(dispositivos);
  const opciones = selector.construirOpciones(dispositivos, '', false);

  assert.equal(grupos.reduce((total, grupo) => total + grupo.dispositivos.length, 0), 50);
  assert.equal(grupos.length, 5);
  assert.equal(opciones.filter(opcion => opcion.tipo === 'dispositivo').length, 50);
  assert.equal(opciones.filter(opcion => opcion.tipo === 'grupo').length, 5);
  assert.equal(selector.construirOpciones(dispositivos, 'et-049', false)
    .filter(opcion => opcion.tipo === 'dispositivo').length, 1);
  assert.deepEqual(
    selector.filtrarDispositivos(dispositivos, 'et-049').map(dispositivo => dispositivo.codigo),
    ['ET-049'],
  );
  assert.deepEqual(
    selector.filtrarDispositivos(dispositivos, 'HUMEDAD 17').map(dispositivo => dispositivo.codigo),
    ['ET-017'],
  );
  assert.equal(selector.filtrarDispositivos(dispositivos, 'sector 3').length, 10);
});

test('el selector agrupa ubicaciones faltantes y omite dispositivos inactivos', () => {
  const grupos = selector.agruparPorUbicacion([
    { codigo: 'ET-A', ubicacion: '', activo: true },
    { codigo: 'ET-B', ubicacion: 'Zona Sur', activo: false },
  ]);

  assert.deepEqual(grupos, [{
    ubicacion: 'Sin ubicación',
    dispositivos: [{ codigo: 'ET-A', ubicacion: '', activo: true }],
  }]);
});

test('la selección global valida dispositivos activos y ofrece Todos solo en páginas compatibles', () => {
  const inventario = [
    { codigo: 'ET-A', activo: true },
    { codigo: 'ET-B', activo: false },
    { codigo: 'ET-C', activo: true },
  ];

  assert.equal(selector.resolverSeleccion(inventario, 'ET-C', false, 'ET-A'), 'ET-C');
  assert.equal(selector.resolverSeleccion(inventario, 'ET-B', false, 'ET-C'), 'ET-C');
  assert.equal(selector.resolverSeleccion(inventario, 'ET-B', false, 'ET-Z'), 'ET-A');
  assert.equal(selector.resolverSeleccion(inventario, 'ET-C', true, ''), 'ET-C');
  assert.equal(selector.resolverSeleccion(inventario, selector.TODOS, true, 'ET-A'), selector.TODOS);
  assert.equal(selector.resolverSeleccion(inventario, selector.TODOS, false, 'ET-C'), 'ET-C');
  assert.equal(selector.construirOpciones(inventario, '', false)
    .some(opcion => opcion.codigo === selector.TODOS), false);
  assert.equal(selector.construirOpciones(inventario, '', true)
    .some(opcion => opcion.codigo === selector.TODOS), true);
});

test('la preferencia se guarda con una clave separada por cliente', () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
  };

  assert.equal(
    selector.clavePreferencia(17),
    'ecotrack.dispositivo.seleccion.17',
  );
  assert.notEqual(selector.clavePreferencia(17), selector.clavePreferencia(18));
  assert.equal(selector.clavePreferencia(null), null);
  assert.equal(selector.guardarPreferencia(storage, 17, 'ET-A'), true);
  assert.equal(selector.leerPreferencia(storage, 17), 'ET-A');
  assert.equal(selector.leerPreferencia(storage, 18), null);
  assert.equal(selector.guardarPreferencia(storage, null, 'ET-A'), false);
});

test('las cuatro pantallas cargan el selector compartido y conservan sus IDs de control', () => {
  const pages = [
    { file: '../index.html', ids: ['dashboard-device-select', 'buscar-dispositivo'] },
    { file: '../historico.html', ids: ['select-dispositivo'] },
    { file: '../auditor.html', ids: ['filtro-dispositivo'] },
    { file: '../configuracion.html', ids: ['select-dispositivo', 'select-dispositivo-mobile'] },
  ];

  pages.forEach(({ file, ids }) => {
    const html = fs.readFileSync(path.resolve(__dirname, file), 'utf8');
    assert.ok(
      html.indexOf('<script src="shared/device-selector.js"')
        < html.indexOf('<script src="shared/app.js"'),
      file,
    );
    ids.forEach(id => assert.match(html, new RegExp(`id="${id}"`), `${file}: ${id}`));
  });
});

test('el selector conserva foco visible, objetivos táctiles de 44 px y ajuste móvil', () => {
  const css = fs.readFileSync(path.resolve(__dirname, 'common.css'), 'utf8');

  assert.match(css, /\.global-device-input\s*{[^}]*min-height:\s*44px/s);
  assert.match(css, /\.global-device-option\s*{[^}]*min-height:\s*44px/s);
  assert.match(css, /input:focus-visible/);
  assert.match(css, /@media \(max-width: 640px\)\s*{\s*\.global-device-selector/);
});
