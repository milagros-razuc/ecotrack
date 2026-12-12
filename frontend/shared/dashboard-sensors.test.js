const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const dashboard = require('./dashboard-sensors');

test('CP-RF06 el cambio de dispositivo carga su última lectura', () => {
  const lecturas = [
    { dispositivo_codigo: 'ET-A', timestamp: '2026-12-07T10:00:00.000Z' },
    { dispositivo_codigo: 'ET-B', timestamp: '2026-12-07T10:01:00.000Z' },
    { dispositivo_codigo: 'ET-B', timestamp: '2026-12-07T10:02:00.000Z' },
  ];

  assert.equal(dashboard.obtenerUltimaLectura(lecturas, 'ET-A'), lecturas[0]);
  assert.equal(dashboard.obtenerUltimaLectura(lecturas, 'ET-B'), lecturas[2]);
});

test('CP-RF06 una lectura con más de dos minutos se identifica como desactualizada', () => {
  const ahora = Date.parse('2026-12-07T10:03:00.000Z');

  assert.equal(
    dashboard.lecturaDesactualizada({ timestamp: '2026-12-07T10:00:59.999Z' }, ahora),
    true,
  );
  assert.equal(
    dashboard.lecturaDesactualizada({ timestamp: '2026-12-07T10:01:00.000Z' }, ahora),
    false,
  );
});

test('CP-RF06 se ignora el evento en vivo de otro dispositivo', () => {
  assert.equal(
    dashboard.eventoPerteneceAlDispositivo(
      { dispositivoCodigo: 'ET-B', temperatura: 24 },
      'ET-A',
    ),
    false,
  );
  assert.equal(
    dashboard.eventoPerteneceAlDispositivo(
      { dispositivoCodigo: 'ET-A', temperatura: 24 },
      'ET-A',
    ),
    true,
  );
});

test('CP-RF06 la selección inicial prioriza la lectura más reciente y filtra inactivos', () => {
  const dispositivos = [
    { codigo: 'ET-A', activo: true },
    { codigo: 'ET-B', activo: true },
    { codigo: 'ET-C', activo: false },
  ];
  const lecturas = [
    { dispositivo_codigo: 'ET-A', timestamp: '2026-12-07T10:00:00.000Z' },
    { dispositivo_codigo: 'ET-B', timestamp: '2026-12-07T10:01:00.000Z' },
    { dispositivo_codigo: 'ET-C', timestamp: '2026-12-07T10:02:00.000Z' },
  ];

  assert.equal(dashboard.seleccionarDispositivoInicial(dispositivos, lecturas), 'ET-B');
  assert.equal(dashboard.seleccionarDispositivoInicial([{ codigo: 'ET-Z' }], []), 'ET-Z');
});

test('CP-RF06 restaura la selección guardada solo mientras el dispositivo siga activo', () => {
  const dispositivos = [
    { codigo: 'ET-A', activo: true },
    { codigo: 'ET-B', activo: true },
    { codigo: 'ET-C', activo: false },
  ];
  const lecturas = [
    { dispositivo_codigo: 'ET-A', timestamp: '2026-12-07T10:00:00.000Z' },
    { dispositivo_codigo: 'ET-B', timestamp: '2026-12-07T10:01:00.000Z' },
  ];

  assert.equal(dashboard.seleccionarDispositivoInicial(dispositivos, lecturas, 'ET-A'), 'ET-A');
  assert.equal(dashboard.seleccionarDispositivoInicial(dispositivos, lecturas, 'ET-C'), 'ET-B');
});

test('CP-RF06 las tarjetas muestran Sin datos recientes al superar dos minutos', () => {
  const ahora = Date.parse('2026-12-07T10:03:00.000Z');

  assert.equal(
    dashboard.estadoLectura({ timestamp: '2026-12-07T10:00:59.999Z' }, ahora),
    'Sin datos recientes',
  );
  assert.equal(
    dashboard.estadoLectura({ timestamp: '2026-12-07T10:01:00.000Z' }, ahora),
    'Lectura actualizada recientemente',
  );
});

test('CP-RF06 una respuesta HTTP atrasada no reemplaza la lectura en vivo más reciente', () => {
  assert.equal(
    dashboard.lecturaNoEsAnterior(
      { timestamp: '2026-12-07T10:00:00.000Z' },
      { timestamp: '2026-12-07T10:01:00.000Z' },
    ),
    false,
  );
  assert.equal(
    dashboard.lecturaNoEsAnterior(
      { timestamp: '2026-12-07T10:02:00.000Z' },
      { timestamp: '2026-12-07T10:01:00.000Z' },
    ),
    true,
  );
});

test('CP-RF06 una lectura sin timestamp válido no se presenta como actual', () => {
  assert.equal(
    dashboard.lecturaNoEsAnterior({ timestamp: 'fecha inválida' }, null),
    false,
  );
});

test('CP-RF12 resume la flota por conexión y alertas abiertas, y ordena problemas primero', () => {
  const dispositivos = [
    { codigo: 'ET-SANO', estado: 'online', alertas_abiertas: 0 },
    { codigo: 'ET-SIN-DATOS', estado: 'nunca_conectado', alertas_abiertas: 0 },
    { codigo: 'ET-ALERTA-OFFLINE', estado: 'offline', alertas_abiertas: '2' },
    { codigo: 'ET-ALERTA-ONLINE', estado: 'online', alertas_abiertas: 1 },
  ];

  assert.deepEqual(dashboard.resumirFlota(dispositivos), {
    enLinea: 2,
    sinDatos: 2,
    conAlertasAbiertas: 2,
  });
  assert.deepEqual(
    dashboard.ordenarPorProblemas(dispositivos).map(dispositivo => dispositivo.codigo),
    ['ET-ALERTA-OFFLINE', 'ET-ALERTA-ONLINE', 'ET-SIN-DATOS', 'ET-SANO'],
  );
  assert.equal(
    dashboard.estadoVisibleDispositivo(dispositivos[2]),
    'Sin datos recientes · Alerta abierta (2)',
  );
  assert.equal(
    dashboard.estadoVisibleDispositivo(dispositivos[0]),
    'En línea',
  );
});

test('CP-RF12 el dashboard muestra estados explícitos y el código una vez fuera de cada tarjeta', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');

  assert.match(html, /id="fleet-online-count"/);
  assert.match(html, /id="fleet-no-data-count"/);
  assert.match(html, /id="fleet-alert-count"/);
  assert.match(html, /id="dashboard-card-device-code"/);
  assert.doesNotMatch(html, /id="sub-(?:temp|hum|lux)"/);
  assert.match(html, /Sin nombre asignado/);
  assert.match(html, /Sin ubicación asignada/);
});

test('CP-RF06 el script integrado del dashboard conserva sintaxis válida', () => {
  const htmlPath = path.resolve(__dirname, '../index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1]);

  assert.match(html, /id="dashboard-device-select"/);
  assert.match(html, /window\.ecotrackDeviceSelector\.setDevices/);
  assert.doesNotMatch(html, /ecotrack\.dashboard\.dispositivo/);
  assert.match(html, /id="dashboard-reading-status"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /ecotrackDashboardSensors\.estadoLectura\(\{ timestamp: ultimaLectura \}\)/);
  assert.match(html, /if \(desactualizada\) \{[\s\S]*?\['val-temp', 'val-hum', 'val-lux'\]/);
  assert.ok(inlineScripts.length > 0);
  inlineScripts.forEach((script) => assert.doesNotThrow(() => new vm.Script(script)));
});
