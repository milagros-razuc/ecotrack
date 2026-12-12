const pool = require('../config/db');
const { CSV_MAX_FILAS } = require('../config/csvExportConfig');
const { HISTORICO_TIME_ZONE } = require('../config/historicoTimeZone');
const auditoriaService = require('./auditoria.service');

const TAMANO_LOTE = 1000;
const timestampFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: HISTORICO_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function formatearTimestampCsv(valor) {
  const date = valor instanceof Date ? valor : new Date(valor);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError('El timestamp CSV no es válido');
  }

  const parts = timestampFormatter.formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const milliseconds = date.getUTCMilliseconds();
  const localAsUtc = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    Number(values.hour),
    Number(values.minute),
    Number(values.second),
    milliseconds,
  );
  const offsetMinutes = Math.round((localAsUtc - date.getTime()) / 60000);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const absoluteOffset = Math.abs(offsetMinutes);
  const offsetHours = String(Math.floor(absoluteOffset / 60)).padStart(2, '0');
  const offsetRemainder = String(absoluteOffset % 60).padStart(2, '0');
  const millisecondText = String(milliseconds).padStart(3, '0');

  return `${values.year}-${values.month}-${values.day}`
    + `T${values.hour}:${values.minute}:${values.second}.${millisecondText}`
    + `${sign}${offsetHours}:${offsetRemainder}`;
}

function formatearCeldaCsv(valor, separador) {
  if (separador !== ',' && separador !== ';') {
    throw new TypeError('El separador CSV debe ser coma o punto y coma');
  }

  let texto;
  if (valor === null || valor === undefined) {
    texto = '';
  } else if (valor instanceof Date) {
    texto = formatearTimestampCsv(valor);
  } else if (typeof valor === 'object') {
    texto = JSON.stringify(valor);
  } else {
    texto = String(valor);
  }

  if (/^[\t\r\n ]*[=+\-@]/.test(texto)) texto = `'${texto}`;
  return `"${texto.replace(/"/g, '""')}"`;
}

function filaCsv(valores, separador) {
  return `${valores.map((valor) => formatearCeldaCsv(valor, separador)).join(separador)}\r\n`;
}

function escribirChunk(res, chunk) {
  if (res.destroyed || res.writableEnded) {
    return Promise.reject(new Error('El cliente canceló la descarga CSV'));
  }
  if (res.write(chunk)) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const limpiar = () => {
      res.removeListener('drain', alDrenar);
      res.removeListener('close', alCerrar);
      res.removeListener('error', alFallar);
    };
    const alDrenar = () => {
      limpiar();
      resolve();
    };
    const alCerrar = () => {
      limpiar();
      reject(new Error('El cliente canceló la descarga CSV'));
    };
    const alFallar = (error) => {
      limpiar();
      reject(error);
    };
    res.once('drain', alDrenar);
    res.once('close', alCerrar);
    res.once('error', alFallar);
  });
}

async function transmitirCsv(client, res, {
  categoria,
  clienteId,
  usuarioId,
  usuarioUsername,
  filtros,
  separador,
  nombreArchivo,
  encabezados,
  mapearFila,
  contar,
  listar,
}) {
  let transaccionAbierta = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    transaccionAbierta = true;

    const total = Number(await contar(client));
    if (!Number.isSafeInteger(total) || total < 0) {
      throw new Error('El conteo de filas CSV devolvió un valor inválido');
    }
    if (total > CSV_MAX_FILAS) {
      await client.query('ROLLBACK');
      transaccionAbierta = false;
      return res.status(422).json({
        error: `La consulta encontró ${total} filas; el máximo permitido es ${CSV_MAX_FILAS}. Reduce el rango de fechas o agrega filtros para exportar.`,
      });
    }

    res.status(200);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${nombreArchivo}"`);
    res.set('Cache-Control', 'no-store');
    await escribirChunk(res, `\uFEFF${filaCsv(encabezados, separador)}`);

    let offset = 0;
    while (offset < total) {
      const limite = Math.min(TAMANO_LOTE, total - offset);
      const filas = await listar(client, limite, offset);
      if (!Array.isArray(filas) || filas.length === 0 || filas.length > limite) {
        throw new Error('La consulta paginada de CSV devolvió un lote inválido');
      }
      for (const fila of filas) {
        await escribirChunk(res, filaCsv(mapearFila(fila), separador));
      }
      offset += filas.length;
    }

    if (res.destroyed) throw new Error('El cliente canceló la descarga CSV');
    await auditoriaService.registrarExportacionEnTransaccion(client, {
      clienteId,
      usuarioId,
      usuarioUsername,
      categoria,
      filtros,
      filas: total,
    });
    await client.query('COMMIT');
    transaccionAbierta = false;
    res.end();
  } catch (error) {
    if (transaccionAbierta) await client.query('ROLLBACK');
    throw error;
  }
}

async function exportarCsv(req, res, opciones) {
  const client = await pool.connect();
  try {
    return await transmitirCsv(client, res, {
      ...opciones,
      clienteId: req.clienteId,
      usuarioId: req.usuario.sub,
      usuarioUsername: req.usuario.username,
      filtros: req.query,
    });
  } finally {
    client.release();
  }
}

module.exports = {
  CSV_MAX_FILAS,
  TAMANO_LOTE,
  formatearTimestampCsv,
  formatearCeldaCsv,
  filaCsv,
  transmitirCsv,
  exportarCsv,
};
