const assert = require('node:assert/strict');
const { mock, test } = require('node:test');
const path = require('node:path');

const dbPath = path.resolve(__dirname, '../config/db.js');
const queries = [];
const fakePool = {
  async query(sql, params = []) {
    queries.push({ sql, params });

    if (sql.includes('date_trunc')) {
      return {
        rows: [{
          periodo: '2026-10-31 00:00:00',
          dispositivo_codigo: 'DEV-A',
          temperatura_avg: '22.00',
        }],
      };
    }
    if (sql.includes('DISTINCT ON')) {
      return { rows: [{ dispositivo_codigo: 'DEV-A', cliente_id: params[0] }] };
    }
    if (sql.includes('WITH filtradas AS')) {
      return {
        rows: [{
          id: 1,
          dispositivo_codigo: 'DEV-A',
          cliente_id: params[0],
          total: 23,
        }],
      };
    }
    return { rows: [], rowCount: 1 };
  },
};

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: fakePool,
};

const lecturasService = require('../services/lecturas.service');

function reset() {
  queries.length = 0;
}

function lastQuery() {
  assert.ok(queries.length > 0);
  return queries[queries.length - 1];
}

test('CP-RF05 guarda una lectura asociada al dispositivo y conserva el cliente del dispositivo', async () => {
  reset();

  await lecturasService.guardar({
    dispositivoCodigo: 'DEV-A',
    temperatura: 22.5,
    humedad: 55,
    luminosidad: 700,
    timestamp: new Date('2026-10-31T15:00:00.000Z'),
  });

  const query = lastQuery();
  assert.match(query.sql, /INSERT INTO lecturas/);
  assert.match(query.sql, /SELECT d\.codigo/);
  assert.match(query.sql, /d\.cliente_id/);
  assert.match(query.sql, /d\.cliente_id IS NOT NULL/);
  assert.deepEqual(query.params, [
    'DEV-A',
    22.5,
    55,
    700,
    new Date('2026-10-31T15:00:00.000Z'),
    false,
  ]);
  assert.match(query.sql, /timestamp_estimado/);
});

test('CP-RF23 persiste la marca de timestamp estimado', async () => {
  reset();
  await lecturasService.guardar({
    dispositivoCodigo: 'DEV-A',
    temperatura: 22.5,
    humedad: 55,
    luminosidad: 700,
    timestamp: new Date('2026-10-31T15:00:00.000Z'),
    timestampEstimado: true,
  });

  assert.equal(lastQuery().params[5], true);
});

test('CP-RF05 descarta una lectura de dispositivo sin dueño sin guardar', async () => {
  reset();

  await lecturasService.guardar({
    dispositivoCodigo: 'DEV-SIN-DUENO',
    temperatura: 22,
    humedad: 50,
    luminosidad: 500,
  });

  const query = lastQuery();
  assert.match(query.sql, /d\.cliente_id IS NOT NULL/);
  assert.equal((query.sql.match(/INSERT INTO lecturas/g) || []).length, 1);
  assert.equal(query.params[0], 'DEV-SIN-DUENO');
});

test.todo('CP-RF05 debería descartar lecturas de dispositivos inactivos; la consulta actual solo exige cliente_id no nulo');

test('CP-RF23 conserva el instante de captura cuando el timestamp es válido', async () => {
  reset();
  const capturedAt = new Date('2026-10-31T14:30:00.000Z');

  await lecturasService.guardar({
    dispositivoCodigo: 'DEV-A',
    temperatura: 20,
    humedad: 40,
    luminosidad: 300,
    timestamp: capturedAt,
  });

  assert.deepEqual(lastQuery().params[4], capturedAt);
});

test('CP-RF23 usa la hora de recepción controlada cuando no se informa timestamp', async () => {
  reset();
  const receivedAt = new Date('2026-10-31T16:22:15.490Z');
  mock.timers.enable({ apis: ['Date'], now: receivedAt });

  try {
    await lecturasService.guardar({
      dispositivoCodigo: 'DEV-A',
      temperatura: 20,
      humedad: 40,
      luminosidad: 300,
    });

    assert.deepEqual(lastQuery().params[4], receivedAt);
  } finally {
    mock.timers.reset();
  }
});

test.todo('CP-RF23 debería usar la hora de recepción para timestamp inválido; el código actual lo persiste sin normalizar');
test.todo('CP-RF23 debería usar la hora de recepción para timestamp futuro; el código actual lo persiste sin normalizar');
test.todo('CP-RF23 debería usar la hora de recepción para epoch 0; el código actual lo persiste sin normalizar');

test('CP-RF23 CARACTERIZACIÓN: timestamp inválido se envía sin normalización al pool', async () => {
  reset();
  const invalidTimestamp = 'no-es-un-timestamp';

  await lecturasService.guardar({
    dispositivoCodigo: 'DEV-A',
    temperatura: 20,
    humedad: 40,
    luminosidad: 300,
    timestamp: invalidTimestamp,
  });

  assert.equal(lastQuery().params[4], invalidTimestamp);
});

test('CP-RF07 pagina lecturas en servidor y conserva total y rango civil', async () => {
  reset();

  const result = await lecturasService.listar({
    clienteId: 10,
    fechaDesde: '2026-10-31',
    fechaHasta: '2026-10-31',
    pagina: 2,
    limite: 15,
  });

  assert.equal(result.data.length, 1);
  assert.equal(result.pagina, 2);
  assert.equal(result.limite, 15);
  assert.equal(result.total, 23);
  assert.equal(result.totalPaginas, 2);
  assert.equal(result.zonaHoraria, 'America/Argentina/Buenos_Aires');
  assert.match(lastQuery().sql, /LIMIT \$\d+ OFFSET \$\d+/);
  assert.match(lastQuery().sql, /AT TIME ZONE/);
  assert.ok(lastQuery().params.includes('2026-10-31'));
  assert.ok(lastQuery().params.includes('America/Argentina/Buenos_Aires'));
});

test('CP-RF07 agrupa por hora para un día y no combina dispositivos', async () => {
  reset();

  const result = await lecturasService.listarAgregado({
    fechaDesde: '2026-10-31',
    fechaHasta: '2026-10-31',
    clienteId: 10,
  });

  assert.equal(result.unidad, 'hour');
  assert.equal(result.data.length, 1);
  assert.match(lastQuery().sql, /date_trunc\(\$2, l\.timestamp AT TIME ZONE \$3\)/);
  assert.match(lastQuery().sql, /GROUP BY l\.dispositivo_codigo/);
  assert.ok(lastQuery().params.includes('hour'));
  assert.ok(lastQuery().params.includes('America/Argentina/Buenos_Aires'));
});

test('CP-RF07 agrupa por día para una semana y por semana para rangos largos', async () => {
  reset();

  const week = await lecturasService.listarAgregado({
    fechaDesde: '2026-10-01',
    fechaHasta: '2026-10-07',
    clienteId: 10,
  });

  assert.equal(week.unidad, 'day');
  assert.match(lastQuery().sql, /date_trunc\(\$2, l\.timestamp AT TIME ZONE \$3\)/);
  assert.ok(lastQuery().params.includes('day'));
  assert.ok(lastQuery().params.includes('2026-10-01'));
  assert.ok(lastQuery().params.includes('2026-10-07'));

  reset();
  const month = await lecturasService.listarAgregado({
    fechaDesde: '2026-10-01',
    fechaHasta: '2026-10-30',
    clienteId: 10,
  });
  assert.equal(month.unidad, 'day');
  assert.ok(lastQuery().params.includes('day'));

  reset();
  const longRange = await lecturasService.listarAgregado({
    fechaDesde: '2026-01-01',
    fechaHasta: '2026-06-01',
    clienteId: 10,
  });

  assert.equal(longRange.unidad, 'week');
  assert.ok(lastQuery().params.includes('week'));
});

test.todo('CP-RF07 rechaza periodo inválido con error de validación; el servicio actual usa día y siete días por defecto');

test('CP-RF07 CARACTERIZACIÓN: periodo inválido usa el rango predeterminado de siete días', async () => {
  reset();

  const result = await lecturasService.listarAgregado({
    periodo: 'invalido',
    clienteId: 10,
  });

  assert.equal(result.unidad, 'day');
  assert.ok(lastQuery().params.includes('day'));
});

test('CP-RF18 lista lecturas aisladas por cliente A y cliente B', async () => {
  reset();

  await lecturasService.listar({ clienteId: 10 });
  const clientAQuery = lastQuery();
  await lecturasService.listar({ clienteId: 20 });
  const clientBQuery = lastQuery();

  assert.match(clientAQuery.sql, /l\.cliente_id = \$1/);
  assert.match(clientBQuery.sql, /l\.cliente_id = \$1/);
  assert.equal(clientAQuery.params[0], 10);
  assert.equal(clientBQuery.params[0], 20);
});

test('CP-RF18 mantiene aislamiento por cliente en agregación y últimas lecturas', async () => {
  reset();

  await lecturasService.listarAgregado({ periodo: 'mes', clienteId: 10 });
  assert.equal(lastQuery().params[0], 10);
  await lecturasService.ultimaPorDispositivo(20);
  assert.deepEqual(lastQuery().params, [20]);
});
