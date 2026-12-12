const pool = require('../config/db');
const { HISTORICO_TIME_ZONE } = require('../config/historicoTimeZone');
const DAY_MS = 24 * 60 * 60 * 1000;
const TIME_ZONE = HISTORICO_TIME_ZONE;
const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function fechaEnZona(date = new Date()) {
  const parts = dateFormatter.formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function desplazarFecha(fecha, dias) {
  const [year, month, day] = fecha.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + dias)).toISOString().slice(0, 10);
}

function rangoEfectivo(fechaDesde, fechaHasta, periodo) {
  if (fechaDesde || fechaHasta) {
    return { fechaDesde, fechaHasta };
  }

  const diasPorPeriodo = { dia: 1, semana: 7, mes: 30 };
  const cantidadDias = diasPorPeriodo[periodo] || 7;
  const hasta = fechaEnZona();
  return {
    fechaDesde: desplazarFecha(hasta, 1 - cantidadDias),
    fechaHasta: hasta,
  };
}

function unidadAgregacion(fechaDesde, fechaHasta) {
  if (!fechaDesde) return 'week';

  const hasta = fechaHasta || fechaEnZona();
  const [desdeYear, desdeMonth, desdeDay] = fechaDesde.split('-').map(Number);
  const [hastaYear, hastaMonth, hastaDay] = hasta.split('-').map(Number);
  const dias = Math.max(
    1,
    (Date.UTC(hastaYear, hastaMonth - 1, hastaDay)
      - Date.UTC(desdeYear, desdeMonth - 1, desdeDay)) / DAY_MS + 1
  );

  if (dias <= 1) return 'hour';
  if (dias <= 31) return 'day';
  return 'week';
}

// Ingesta MQTT: no depende de un usuario logueado.
// cliente_id se toma del dueño del dispositivo en este instante (RNF18), de
// modo que el dato histórico no cambia de dueño si el dispositivo se
// transfiere. Si el dispositivo no tiene dueño, la lectura se descarta.
async function guardar({
  dispositivoCodigo,
  temperatura,
  humedad,
  luminosidad,
  timestamp = new Date(),
  timestampEstimado = false,
}) {
  await pool.query(
    `INSERT INTO lecturas
      (dispositivo_codigo, temperatura, humedad, luminosidad, timestamp, cliente_id, timestamp_estimado)
     SELECT d.codigo, $2::numeric, $3::numeric, $4::integer, $5::timestamptz, d.cliente_id, $6::boolean
     FROM dispositivos d
     WHERE d.codigo = $1 AND d.cliente_id IS NOT NULL`,
    [dispositivoCodigo, temperatura, humedad, luminosidad, timestamp, timestampEstimado]
  );
}

function agregarFiltroFechas(condiciones, params, fechaDesde, fechaHasta, alias) {
  if (fechaDesde) {
    params.push(fechaDesde);
    const dateParam = params.length;
    params.push(TIME_ZONE);
    condiciones.push(`${alias}.timestamp >= ($${dateParam}::date::timestamp AT TIME ZONE $${params.length})`);
  }
  if (fechaHasta) {
    params.push(fechaHasta);
    const dateParam = params.length;
    params.push(TIME_ZONE);
    condiciones.push(
      `${alias}.timestamp < (($${dateParam}::date + INTERVAL '1 day')::timestamp AT TIME ZONE $${params.length})`
    );
  }
}

function construirFiltrosLecturas({ dispositivo, fechaDesde, fechaHasta, clienteId }) {
  const condiciones = ['l.cliente_id = $1'];
  const params = [clienteId];

  if (dispositivo) {
    params.push(dispositivo);
    condiciones.push(`l.dispositivo_codigo = $${params.length}`);
  }
  agregarFiltroFechas(condiciones, params, fechaDesde, fechaHasta, 'l');

  return { condiciones, params };
}

async function listar({ dispositivo, pagina, limite, fechaDesde, fechaHasta, clienteId }) {
  const rango = !fechaDesde && !fechaHasta && pagina === undefined
    ? { fechaDesde, fechaHasta }
    : rangoEfectivo(fechaDesde, fechaHasta);
  const paginaSegura = Math.max(parseInt(pagina, 10) || 1, 1);
  const limiteSeguro = Math.min(Math.max(parseInt(limite, 10) || 100, 1), 1000);

  const { condiciones, params } = construirFiltrosLecturas({
    dispositivo,
    fechaDesde: rango.fechaDesde,
    fechaHasta: rango.fechaHasta,
    clienteId,
  });

  params.push(limiteSeguro);
  const limiteParam = params.length;
  params.push((paginaSegura - 1) * limiteSeguro);
  const offsetParam = params.length;

  const result = await pool.query(
    `WITH filtradas AS (
       SELECT l.*, d.nombre, d.ubicacion
       FROM lecturas l
       LEFT JOIN dispositivos d
         ON l.dispositivo_codigo = d.codigo AND l.cliente_id = d.cliente_id
       WHERE ${condiciones.join(' AND ')}
     ),
     conteo AS (
       SELECT COUNT(*)::int AS total FROM filtradas
     )
     SELECT pagina.*, conteo.total
     FROM conteo
     LEFT JOIN LATERAL (
       SELECT *
       FROM filtradas
       ORDER BY timestamp DESC, dispositivo_codigo ASC, id DESC
       LIMIT $${limiteParam} OFFSET $${offsetParam}
     ) pagina ON TRUE`,
    params
  );

  const total = Number(result.rows[0] && result.rows[0].total) || 0;
  const data = result.rows
    .filter((row) => row.id !== null)
    .map(({ total: _total, ...lectura }) => lectura);

  return {
    data,
    pagina: paginaSegura,
    limite: limiteSeguro,
    total,
    totalPaginas: Math.ceil(total / limiteSeguro),
    zonaHoraria: TIME_ZONE,
    fechaDesde: rango.fechaDesde || null,
    fechaHasta: rango.fechaHasta || null,
  };
}

async function contarParaExportacion(client, filtros) {
  const { condiciones, params } = construirFiltrosLecturas(filtros);
  const result = await client.query(
    `SELECT COUNT(*) FROM lecturas l WHERE ${condiciones.join(' AND ')}`,
    params,
  );
  return Number(result.rows[0].count);
}

async function listarParaExportacion(client, filtros, limite, offset) {
  const { condiciones, params } = construirFiltrosLecturas(filtros);
  params.push(limite);
  const limiteParam = params.length;
  params.push(offset);
  const offsetParam = params.length;
  const result = await client.query(
    `SELECT l.*, d.nombre, d.ubicacion
     FROM lecturas l
     LEFT JOIN dispositivos d
       ON l.dispositivo_codigo = d.codigo AND l.cliente_id = d.cliente_id
     WHERE ${condiciones.join(' AND ')}
     ORDER BY l.timestamp DESC, l.dispositivo_codigo ASC, l.id DESC
     LIMIT $${limiteParam} OFFSET $${offsetParam}`,
    params,
  );
  return result.rows;
}

async function ultimaPorDispositivo(clienteId) {
  const result = await pool.query(
    `SELECT DISTINCT ON (l.dispositivo_codigo)
      l.*, d.nombre, d.ubicacion
    FROM lecturas l
    LEFT JOIN dispositivos d
      ON l.dispositivo_codigo = d.codigo AND l.cliente_id = d.cliente_id
    WHERE l.cliente_id = $1
    ORDER BY l.dispositivo_codigo, l.timestamp DESC`,
    [clienteId]
  );
  return result.rows;
}

async function listarAgregado({ dispositivo, periodo, fechaDesde, fechaHasta, clienteId }) {
  const rango = rangoEfectivo(fechaDesde, fechaHasta, periodo);
  const unidad = unidadAgregacion(rango.fechaDesde, rango.fechaHasta);
  const params = [clienteId, unidad, TIME_ZONE];
  const condiciones = ['l.cliente_id = $1'];
  agregarFiltroFechas(condiciones, params, rango.fechaDesde, rango.fechaHasta, 'l');
  if (dispositivo) {
    params.push(dispositivo);
    condiciones.push(`l.dispositivo_codigo = $${params.length}`);
  }

  const result = await pool.query(
    `SELECT
       to_char(date_trunc($2, l.timestamp AT TIME ZONE $3), 'YYYY-MM-DD HH24:MI:SS') AS periodo,
       l.dispositivo_codigo,
       AVG(l.temperatura)::numeric(5,2) AS temperatura_avg,
       MIN(l.temperatura)::numeric(5,2) AS temperatura_min,
       MAX(l.temperatura)::numeric(5,2) AS temperatura_max,
       AVG(l.humedad)::numeric(5,2) AS humedad_avg,
       MIN(l.humedad)::numeric(5,2) AS humedad_min,
       MAX(l.humedad)::numeric(5,2) AS humedad_max,
       AVG(l.luminosidad)::numeric(8,2) AS luminosidad_avg,
       MAX(l.luminosidad) AS luminosidad_max
     FROM lecturas l
     WHERE ${condiciones.join(' AND ')}
     GROUP BY l.dispositivo_codigo, date_trunc($2, l.timestamp AT TIME ZONE $3)
     ORDER BY date_trunc($2, l.timestamp AT TIME ZONE $3), l.dispositivo_codigo`,
    params
  );
  return {
    data: result.rows,
    unidad,
    zonaHoraria: TIME_ZONE,
    fechaDesde: rango.fechaDesde || null,
    fechaHasta: rango.fechaHasta || null,
  };
}

module.exports = {
  guardar,
  listar,
  contarParaExportacion,
  listarParaExportacion,
  ultimaPorDispositivo,
  listarAgregado,
};
