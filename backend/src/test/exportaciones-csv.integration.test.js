const assert = require('node:assert/strict');
const test = require('node:test');
const jwt = require('jsonwebtoken');
const { createRealtimeFixture } = require('./realtime.test-support');

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL es obligatorio para ejecutar exportaciones-csv.integration.test.js');
}

let fixture;
let baseUrl;

test.before(async () => {
  fixture = await createRealtimeFixture();
  baseUrl = `http://127.0.0.1:${fixture.server.address().port}`;
});

test.after(async () => {
  await fixture.close();
});

test.beforeEach(async () => {
  const dispositivos = [fixture.seed.devices.a, fixture.seed.devices.b];
  const clientes = [fixture.seed.clients.a.id, fixture.seed.clients.b.id];
  await fixture.pool.query('DELETE FROM lecturas WHERE dispositivo_codigo = ANY($1::varchar[])', [dispositivos]);
  await fixture.pool.query('DELETE FROM alertas WHERE dispositivo_codigo = ANY($1::varchar[])', [dispositivos]);
  await fixture.pool.query('DELETE FROM auditoria WHERE cliente_id = ANY($1::int[])', [clientes]);
});

function tokenComun(usuario) {
  return jwt.sign({
    sub: usuario.id,
    username: usuario.username,
    rol: 'comun',
    clienteId: usuario.cliente_id,
    tv: usuario.token_version,
  }, process.env.JWT_SECRET);
}

async function diaLocalActual() {
  const { rows: [row] } = await fixture.pool.query(
    `SELECT to_char(NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') AS fecha`
  );
  return row.fecha;
}

function exportUrl(path, fecha, filtros = {}) {
  const url = new URL(`${baseUrl}/api/${path}`);
  if (fecha) {
    url.searchParams.set('fechaDesde', fecha);
    url.searchParams.set('fechaHasta', fecha);
  }
  for (const [key, value] of Object.entries(filtros)) {
    url.searchParams.set(key, value);
  }
  return url;
}

async function descargar(url, authorization) {
  return fetch(url, { headers: { Authorization: authorization } });
}

async function leerCsv(response) {
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepStrictEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  return bytes.subarray(3).toString('utf8');
}

test('US5 fija el máximo de exportación en 200000 filas', () => {
  const { CSV_MAX_FILAS } = require('../config/csvExportConfig');
  assert.equal(CSV_MAX_FILAS, 200000);
});

test('US5 neutraliza los cuatro prefijos de fórmulas CSV', () => {
  const { formatearCeldaCsv } = require('../services/csv-export.service');

  for (const prefijo of ['=', '+', '-', '@']) {
    const expected = '"' + "'" + prefijo + '1+1"';
    assert.equal(formatearCeldaCsv(`${prefijo}1+1`, ','), expected);
  }
});

test('US5: las exportaciones requieren admin y un rango de fechas', async () => {
  const { rows: usuarios } = await fixture.pool.query(
    `INSERT INTO usuarios (username, password_hash, nombre, rol, cliente_id, token_version)
     VALUES
       ($1, 'fixture-password-hash', 'Common CSV', 'comun', $3, 1),
       ($2, 'fixture-password-hash', 'Platform CSV', 'platform_admin', $3, 1)
     RETURNING id, username, rol, cliente_id, token_version`,
    [
      `csv-common-${Date.now()}`,
      `csv-platform-${Date.now()}`,
      fixture.seed.clients.a.id,
    ]
  );
  const common = usuarios.find((usuario) => usuario.rol === 'comun');
  const platformAdmin = usuarios.find((usuario) => usuario.rol === 'platform_admin');
  const platformToken = jwt.sign({
    sub: platformAdmin.id,
    username: platformAdmin.username,
    rol: 'platform_admin',
    clienteId: null,
    tv: platformAdmin.token_version,
  }, process.env.JWT_SECRET);

  const endpoints = [
    'lecturas/exportar.csv',
    'alertas/exportar.csv',
    'auditoria/exportar.csv',
  ];
  try {
    for (const endpoint of endpoints) {
      const forbidden = await descargar(exportUrl(endpoint, null), tokenComun(common));
      assert.equal(forbidden.status, 403);

      const platformForbidden = await descargar(exportUrl(endpoint, null), platformToken);
      assert.equal(platformForbidden.status, 403);

      const missingRange = await descargar(
        exportUrl(endpoint, null),
        fixture.signToken(fixture.seed.users.a)
      );
      assert.equal(missingRange.status, 400);
    }

    const invalidDelimiter = await descargar(
      exportUrl(endpoints[0], '2026-12-07', { separador: '|' }),
      fixture.signToken(fixture.seed.users.a)
    );
    assert.equal(invalidDelimiter.status, 400);
  } finally {
    await fixture.pool.query('DELETE FROM usuarios WHERE id = ANY($1::int[])', [
      [common.id, platformAdmin.id],
    ]);
  }
});

test('US5: exporta lecturas, alertas y actividad con BOM, filtros y aislamiento tenant', async () => {
  const fecha = await diaLocalActual();
  const horaLocal = `($5::date::timestamp + INTERVAL '12 hours') AT TIME ZONE 'America/Argentina/Buenos_Aires'`;
  await fixture.pool.query(
    `INSERT INTO lecturas
      (dispositivo_codigo, temperatura, humedad, luminosidad, timestamp, cliente_id, timestamp_estimado)
     VALUES
      ($1, 21.75, 41.25, 67, ${horaLocal}, $2, false),
      ($3, 99.99, 90.50, 88, ${horaLocal}, $4, false)`,
    [
      fixture.seed.devices.a,
      fixture.seed.clients.a.id,
      fixture.seed.devices.b,
      fixture.seed.clients.b.id,
      fecha,
    ]
  );
  await fixture.pool.query(
    `INSERT INTO alertas
      (dispositivo_codigo, variable, valor, umbral_min, umbral_max, timestamp, estado, cliente_id)
     VALUES
      ($1, 'temperatura', 23.50, 0, 20, ${horaLocal}, 'pendiente', $2),
      ($3, 'temperatura', 23.50, 0, 20, ${horaLocal}, 'pendiente', $4)`,
    [
      fixture.seed.devices.a,
      fixture.seed.clients.a.id,
      fixture.seed.devices.b,
      fixture.seed.clients.b.id,
      fecha,
    ]
  );
  await fixture.pool.query(
    `INSERT INTO auditoria
      (cliente_id, usuario_id, usuario_username, accion, entidad, entidad_id, detalle, timestamp)
     VALUES
      ($1, $2, $3, 'test_export', 'dispositivo', $4, '=SUM(1,1)', ${horaLocal}),
      ($6, $7, $8, 'test_export', 'dispositivo', $9, 'dato de otro cliente', ${horaLocal})`,
    [
      fixture.seed.clients.a.id,
      fixture.seed.users.a.id,
      fixture.seed.users.a.username,
      fixture.seed.devices.a,
      fecha,
      fixture.seed.clients.b.id,
      fixture.seed.users.b.id,
      fixture.seed.users.b.username,
      fixture.seed.devices.b,
    ]
  );

  const authorization = fixture.signToken(fixture.seed.users.a);
  const lecturas = await descargar(exportUrl('lecturas/exportar.csv', fecha, {
    dispositivo: fixture.seed.devices.a,
    separador: ';',
  }), authorization);
  assert.equal(lecturas.status, 200);
  assert.match(lecturas.headers.get('content-type'), /text\/csv; charset=utf-8/);
  assert.match(lecturas.headers.get('content-disposition'), /lecturas.*\.csv/);
  const csvLecturas = await leerCsv(lecturas);
  assert.match(csvLecturas, /"timestamp";"dispositivo_codigo"/);
  assert.ok(csvLecturas.includes(fixture.seed.devices.a));
  assert.ok(!csvLecturas.includes(fixture.seed.devices.b));
  assert.ok(csvLecturas.includes('"21.75"'));
  assert.match(csvLecturas, /"\d{4}-\d{2}-\d{2}T12:00:00\.000-03:00"/);

  const alertas = await descargar(exportUrl('alertas/exportar.csv', fecha, {
    dispositivo: fixture.seed.devices.a,
    estado: 'pendiente',
    variable: 'temperatura',
    busqueda: fixture.seed.devices.a,
  }), authorization);
  assert.equal(alertas.status, 200);
  const csvAlertas = await leerCsv(alertas);
  assert.match(csvAlertas, /"timestamp","dispositivo_codigo"/);
  assert.ok(csvAlertas.includes(fixture.seed.devices.a));
  assert.ok(!csvAlertas.includes(fixture.seed.devices.b));

  const actividad = await descargar(exportUrl('auditoria/exportar.csv', fecha, {
    accion: 'test_export',
    entidad: 'dispositivo',
  }), authorization);
  assert.equal(actividad.status, 200);
  const csvActividad = await leerCsv(actividad);
  assert.ok(csvActividad.includes('"\'=SUM(1,1)"'));
  assert.ok(csvActividad.includes(fixture.seed.devices.a));
  assert.ok(!csvActividad.includes(fixture.seed.devices.b));

  const { rows: exportaciones } = await fixture.pool.query(
    `SELECT usuario_id, usuario_username, accion, entidad, entidad_id, detalle
     FROM auditoria
     WHERE cliente_id = $1 AND accion = 'exportar_csv'
     ORDER BY id`,
    [fixture.seed.clients.a.id]
  );
  assert.equal(exportaciones.length, 3);
  assert.ok(exportaciones.every((row) => row.entidad === 'exportacion'));
  assert.deepStrictEqual(exportaciones.map((row) => row.entidad_id), ['lecturas', 'alertas', 'auditoria']);
  const metadata = exportaciones.map((row) => JSON.parse(row.detalle));
  assert.ok(metadata.every((entry) => entry.filas === 1));
  assert.equal(metadata[0].filtros.dispositivo, fixture.seed.devices.a);
  assert.ok(exportaciones.every((row) => row.usuario_id === fixture.seed.users.a.id));
  assert.ok(exportaciones.every((row) => row.usuario_username === fixture.seed.users.a.username));
  assert.ok(exportaciones.every((row) => !row.detalle.includes('=SUM')));
});

test('US5: transmite exactamente CSV_MAX_FILAS sin cargar las filas completas', async () => {
  const { CSV_MAX_FILAS, transmitirCsv } = require('../services/csv-export.service');
  const comandos = [];
  const client = {
    async query(sql) {
      comandos.push(sql);
      return { rows: [] };
    },
  };
  const response = crearRespuestaCsv();
  const filas = Array.from({ length: 1000 }, () => ({ valor: '21.75' }));
  let listarLlamadas = 0;

  await transmitirCsv(client, response, {
    categoria: 'lecturas',
    clienteId: fixture.seed.clients.a.id,
    usuarioId: fixture.seed.users.a.id,
    usuarioUsername: fixture.seed.users.a.username,
    filtros: { fechaDesde: '2026-12-07', fechaHasta: '2026-12-07' },
    separador: ',',
    nombreArchivo: 'lecturas.csv',
    encabezados: ['valor'],
    mapearFila: (fila) => [fila.valor],
    contar: async () => CSV_MAX_FILAS,
    listar: async (_db, limite, offset) => {
      listarLlamadas += 1;
      assert.equal(limite, 1000);
      assert.equal(offset, (listarLlamadas - 1) * 1000);
      return filas;
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.ended, true);
  assert.equal(response.writeCalls, CSV_MAX_FILAS + 1);
  assert.ok(response.firstChunk.startsWith('\uFEFF'));
  assert.equal(listarLlamadas, CSV_MAX_FILAS / 1000);
  assert.ok(comandos.includes('COMMIT'));
  assert.ok(!comandos.includes('ROLLBACK'));
});

test('US5: rechaza CSV_MAX_FILAS+1 con 422 antes de escribir bytes', async () => {
  const { CSV_MAX_FILAS, transmitirCsv } = require('../services/csv-export.service');
  const comandos = [];
  const client = {
    async query(sql) {
      comandos.push(sql);
      return { rows: [] };
    },
  };
  const response = crearRespuestaCsv();
  let listarLlamadas = 0;

  await transmitirCsv(client, response, {
    categoria: 'lecturas',
    clienteId: fixture.seed.clients.a.id,
    usuarioId: fixture.seed.users.a.id,
    usuarioUsername: fixture.seed.users.a.username,
    filtros: {},
    separador: ',',
    nombreArchivo: 'lecturas.csv',
    encabezados: ['valor'],
    mapearFila: (fila) => [fila.valor],
    contar: async () => CSV_MAX_FILAS + 1,
    listar: async () => {
      listarLlamadas += 1;
      return [];
    },
  });

  assert.equal(response.statusCode, 422);
  assert.equal(response.writeCalls, 0);
  assert.equal(listarLlamadas, 0);
  assert.match(response.body.error, new RegExp(String(CSV_MAX_FILAS + 1)));
  assert.match(response.body.error, new RegExp(String(CSV_MAX_FILAS)));
  assert.match(response.body.error, /rango|filtros/i);
  assert.ok(comandos.includes('ROLLBACK'));
  assert.ok(!comandos.includes('COMMIT'));
});

test('US5: limita a cinco exportaciones por minuto por usuario entre endpoints', async () => {
  const { rows: [usuario] } = await fixture.pool.query(
    `INSERT INTO usuarios (username, password_hash, nombre, rol, cliente_id, token_version)
     VALUES ($1, 'fixture-password-hash', 'Rate CSV', 'admin', $2, 1)
     RETURNING id, username, cliente_id, token_version`,
    [`csv-rate-${Date.now()}`, fixture.seed.clients.a.id]
  );
  const authorization = fixture.signToken(usuario);
  const fecha = await diaLocalActual();
  const endpoints = [
    'lecturas/exportar.csv',
    'alertas/exportar.csv',
    'auditoria/exportar.csv',
  ];

  try {
    for (let index = 0; index < 5; index += 1) {
      const response = await descargar(
        exportUrl(endpoints[index % endpoints.length], fecha),
        authorization
      );
      assert.equal(response.status, 200);
      await response.arrayBuffer();
    }

    const limited = await descargar(exportUrl(endpoints[0], fecha), authorization);
    assert.equal(limited.status, 429);
  } finally {
    await fixture.pool.query('DELETE FROM auditoria WHERE usuario_id = $1', [usuario.id]);
    await fixture.pool.query('DELETE FROM usuarios WHERE id = $1', [usuario.id]);
  }
});

function crearRespuestaCsv() {
  return {
    statusCode: 200,
    writeCalls: 0,
    firstChunk: '',
    ended: false,
    destroyed: false,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set() {
      return this;
    },
    write(chunk) {
      this.writeCalls += 1;
      if (this.writeCalls === 1) this.firstChunk = chunk;
      return true;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      this.ended = true;
    },
  };
}
