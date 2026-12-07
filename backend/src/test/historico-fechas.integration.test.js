const assert = require('assert');
const test = require('node:test');
const { createRealtimeFixture } = require('./realtime.test-support');

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL es obligatorio para ejecutar historico-fechas.integration.test.js');
}

let fixture;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIME_ZONE = 'America/Argentina/Buenos_Aires';
const extraDevices = [];

function daysAgo(days) {
  return new Date(Date.now() - days * DAY_MS);
}

function dateOnly(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDate(date, days) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

const readingDates = {
  older: daysAgo(10),
  newer: daysAgo(5),
  otherClient: daysAgo(10),
};

test.before(async () => {
  fixture = await createRealtimeFixture();
  const { devices, clients } = fixture.seed;
  await fixture.pool.query(
    `INSERT INTO lecturas
      (dispositivo_codigo, temperatura, humedad, luminosidad, timestamp, cliente_id)
     VALUES
      ($1, 21, 40, 50, $5, $3),
      ($1, 22, 41, 51, $6, $3),
      ($2, 23, 42, 52, $7, $4)`,
    [
      devices.a,
      devices.b,
      clients.a.id,
      clients.b.id,
      readingDates.older,
      readingDates.newer,
      readingDates.otherClient,
    ]
  );
});

test.after(async () => {
  if (extraDevices.length) {
    await fixture.pool.query('DELETE FROM lecturas WHERE dispositivo_codigo = ANY($1::text[])', [extraDevices]);
    await fixture.pool.query('DELETE FROM alertas WHERE dispositivo_codigo = ANY($1::text[])', [extraDevices]);
    await fixture.pool.query('DELETE FROM umbrales WHERE dispositivo_codigo = ANY($1::text[])', [extraDevices]);
    await fixture.pool.query('DELETE FROM dispositivos WHERE codigo = ANY($1::text[])', [extraDevices]);
  }
  await fixture.close();
});

async function consultar(endpoint, cliente, query, paginada = true) {
  const token = fixture.signToken(fixture.seed.users[cliente]);
  const url = new URL(`/api/lecturas/${endpoint}`, `http://127.0.0.1:${fixture.server.address().port}`);
  const params = new URLSearchParams(query);
  if (!endpoint && paginada && !params.has('pagina')) params.set('pagina', '1');
  url.search = params;
  return fetch(url, { headers: { Authorization: token } });
}

test('mantiene respuesta de arreglo en lecturas sin paginación explícita', async () => {
  const response = await consultar('', 'a', { limite: '1' }, false);
  assert.strictEqual(response.status, 200);
  const body = await response.json();
  assert.strictEqual(Array.isArray(body), true);
  assert.ok(body.length <= 1);
});

test('tabla y agregados comparten rango predeterminado de siete días', async () => {
  const [tableResponse, chartResponse] = await Promise.all([
    consultar('', 'a', {}),
    consultar('agregado', 'a', { periodo: 'semana' }),
  ]);
  const table = await tableResponse.json();
  const chart = await chartResponse.json();

  assert.strictEqual(table.zonaHoraria, TIME_ZONE);
  assert.strictEqual(chart.zonaHoraria, TIME_ZONE);
  assert.strictEqual(table.fechaDesde, chart.fechaDesde);
  assert.strictEqual(table.fechaHasta, chart.fechaHasta);
});

test('filtra lecturas y agregados por rango inclusive', async () => {
  const lecturas = await consultar('', 'a', {
    fechaDesde: dateOnly(readingDates.older),
    fechaHasta: dateOnly(readingDates.older),
  });
  assert.strictEqual(lecturas.status, 200);
  const lecturasBody = await lecturas.json();
  assert.strictEqual(lecturasBody.data.length, 1);
  assert.strictEqual(lecturasBody.data[0].cliente_id, fixture.seed.clients.a.id);

  const agregado = await consultar('agregado', 'a', {
    fechaDesde: dateOnly(readingDates.older),
    fechaHasta: dateOnly(readingDates.older),
  });
  assert.strictEqual(agregado.status, 200);
  assert.strictEqual((await agregado.json()).data.length, 1);
});

test('devuelve 200 vacío cuando el rango no tiene datos', async () => {
  const emptyDate = dateOnly(daysAgo(3));
  const response = await consultar('', 'a', {
    fechaDesde: emptyDate,
    fechaHasta: emptyDate,
  });
  assert.strictEqual(response.status, 200);
  const body = await response.json();
  assert.deepStrictEqual(body.data, []);
  assert.strictEqual(body.total, 0);
});

test('rechaza desde posterior a hasta y rangos mayores a 366 días', async () => {
  const fechaDesde = dateOnly(daysAgo(1));
  const fechaHasta = dateOnly(daysAgo(2));
  const fechaAntigua = dateOnly(daysAgo(400));
  const fechaReciente = dateOnly(daysAgo(30));

  for (const endpoint of ['', 'agregado']) {
    const invertido = await consultar(endpoint, 'a', {
      fechaDesde,
      fechaHasta,
    });
    assert.strictEqual(invertido.status, 400);
    assert.match((await invertido.json()).error, /posterior/);

    const demasiadoLargo = await consultar(endpoint, 'a', {
      fechaDesde: fechaAntigua,
      fechaHasta: fechaReciente,
    });
    assert.strictEqual(demasiadoLargo.status, 400);
    assert.match((await demasiadoLargo.json()).error, /366 días/);
  }
});

test('rechaza números de página y límites fuera de contrato', async () => {
  for (const query of [{ pagina: '0' }, { pagina: '2147483648' }, { limite: '1001' }]) {
    const response = await consultar('', 'a', query);
    assert.strictEqual(response.status, 400);
  }
});

test('no expone lecturas de otro cliente', async () => {
  const response = await consultar('', 'a', {
    dispositivo: fixture.seed.devices.b,
    fechaDesde: dateOnly(readingDates.otherClient),
    fechaHasta: dateOnly(readingDates.otherClient),
  });
  assert.strictEqual(response.status, 200);
  assert.deepStrictEqual((await response.json()).data, []);
});

test('tabla y gráficos filtran por el mismo día civil de Buenos Aires cerca de medianoche', async () => {
  const { devices, clients } = fixture.seed;
  const today = dateOnly(new Date());
  const previousLocalDay = shiftDate(today, -1);
  const beforeLocalMidnight = new Date(`${today}T02:30:00.000Z`);
  const afterLocalMidnight = new Date(`${today}T03:30:00.000Z`);
  const secondDevice = `${devices.a}-SECOND`;
  extraDevices.push(secondDevice);

  await fixture.pool.query(
    `INSERT INTO dispositivos (codigo, nombre, ubicacion, activo, cliente_id)
     VALUES ($1, 'Segundo dispositivo', 'Test A', true, $2)`,
    [secondDevice, clients.a.id]
  );
  await fixture.pool.query(
    `INSERT INTO lecturas
      (dispositivo_codigo, temperatura, humedad, luminosidad, timestamp, cliente_id)
     VALUES
      ($1, 31, 51, 61, $3, $4),
      ($1, 32, 52, 62, $5, $4),
      ($2, 81, 82, 83, $5, $4)`,
    [devices.a, secondDevice, beforeLocalMidnight, clients.a.id, afterLocalMidnight]
  );

  const query = {
    fechaDesde: previousLocalDay,
    fechaHasta: previousLocalDay,
  };
  const tableResponse = await consultar('', 'a', query);
  const chartResponse = await consultar('agregado', 'a', query);
  assert.strictEqual(tableResponse.status, 200);
  assert.strictEqual(chartResponse.status, 200);

  const table = await tableResponse.json();
  const chart = await chartResponse.json();
  assert.strictEqual(table.zonaHoraria, TIME_ZONE);
  assert.strictEqual(chart.zonaHoraria, TIME_ZONE);
  assert.deepStrictEqual(table.data.map((reading) => reading.timestamp), [beforeLocalMidnight.toISOString()]);
  assert.strictEqual(table.total, 1);
  assert.strictEqual(chart.data.length, 1);
  assert.strictEqual(chart.unidad, 'hour');
  assert.strictEqual(chart.data[0].periodo, `${previousLocalDay} 23:00:00`);
  assert.strictEqual(chart.data[0].temperatura_avg, '31.00');
});

test('Todos los dispositivos devuelve series separadas y la tabla pagina con total filtrado', async () => {
  const { devices, clients } = fixture.seed;
  const pageDate = shiftDate(dateOnly(new Date()), -2);
  const timestamp = new Date(`${pageDate}T15:00:00.000Z`);
  const secondDevice = `${devices.a}-PAGED`;
  extraDevices.push(secondDevice);

  await fixture.pool.query(
    `INSERT INTO dispositivos (codigo, nombre, ubicacion, activo, cliente_id)
     VALUES ($1, 'Dispositivo paginado', 'Test A', true, $2)`,
    [secondDevice, clients.a.id]
  );

  const inserted = await fixture.pool.query(
    `INSERT INTO lecturas
      (dispositivo_codigo, temperatura, humedad, luminosidad, timestamp, cliente_id)
      VALUES ($1, 20, 40, 50, $3, $4),
             ($2, 80, 80, 80, $3, $4)
     RETURNING id`,
    [devices.a, secondDevice, timestamp, clients.a.id]
  );
  assert.strictEqual(inserted.rows.length, 2);

  const chartResponse = await consultar('agregado', 'a', {
    fechaDesde: pageDate,
    fechaHasta: pageDate,
  });
  assert.strictEqual(chartResponse.status, 200);
  const chart = await chartResponse.json();
  assert.deepStrictEqual(
    chart.data.map((series) => series.dispositivo_codigo).sort(),
    [devices.a, secondDevice].sort()
  );
  assert.deepStrictEqual(
    chart.data.map((series) => series.temperatura_avg).sort(),
    ['20.00', '80.00']
  );

  const range = {
    fechaDesde: pageDate,
    fechaHasta: pageDate,
    limite: '1',
  };
  const firstPageResponse = await consultar('', 'a', { ...range, pagina: '1' });
  const secondPageResponse = await consultar('', 'a', { ...range, pagina: '2' });
  const firstPage = await firstPageResponse.json();
  const secondPage = await secondPageResponse.json();
  assert.strictEqual(firstPage.total, 2);
  assert.strictEqual(firstPage.data.length, 1);
  assert.strictEqual(secondPage.total, 2);
  assert.strictEqual(secondPage.data.length, 1);
  assert.notStrictEqual(firstPage.data[0].id, secondPage.data[0].id);
});
