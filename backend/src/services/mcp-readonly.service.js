const pool = require('../config/db');
const dispositivosService = require('./dispositivos.service');
const { estadoDispositivosSchema } = require('../mcp.schemas');

const TIME_ZONE = 'America/Argentina/Buenos_Aires';
const MAX_ROWS = 300;

function createServiceError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function sanitizeUntrustedText(value, maxLength) {
  if (typeof value !== 'string') return undefined;
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, maxLength);
}

async function registrarConsulta(identity, parametros) {
  try {
    await pool.query(
      `INSERT INTO auditoria
         (cliente_id, usuario_id, usuario_username, actor_tipo, accion, entidad, entidad_id, detalle)
       VALUES ($1, $2, $3, 'tenant', 'consulta_mcp', 'herramienta_mcp', $4, $5)`,
      [
        identity.cliente_id,
        identity.usuario_id,
        identity.username,
        'estado_dispositivos',
        JSON.stringify({ herramienta: 'estado_dispositivos', parametros }),
      ],
    );
  } catch {
    throw createServiceError('AUDIT_UNAVAILABLE', 'No se pudo registrar la consulta');
  }
}

async function estadoDispositivos(identity, input) {
  const parametros = estadoDispositivosSchema.parse(input);
  await registrarConsulta(identity, parametros);

  const rows = await dispositivosService.listarConEstado(identity.cliente_id);
  if (rows.length > MAX_ROWS) {
    throw createServiceError('RESULT_LIMIT_EXCEEDED', 'El resultado supera el límite permitido');
  }

  const data = rows.map((row) => ({
    dispositivo_codigo: sanitizeUntrustedText(row.codigo, 50),
    ...(typeof row.nombre === 'string'
      ? { nombre: sanitizeUntrustedText(row.nombre, 100) }
      : {}),
    ...(typeof row.ubicacion === 'string'
      ? { ubicacion: sanitizeUntrustedText(row.ubicacion, 100) }
      : {}),
    estado: row.estado,
    ultima_conexion: row.ultima_conexion instanceof Date
      ? row.ultima_conexion.toISOString()
      : row.ultima_conexion === null
        ? null
        : new Date(row.ultima_conexion).toISOString(),
    alertas_abiertas: Number(row.alertas_abiertas),
  }));
  const fechaGeneracion = new Date().toISOString();

  return {
    data,
    metadata: {
      rangoAplicado: { tipo: 'instantanea', instante: fechaGeneracion },
      zonaHoraria: TIME_ZONE,
      fechaGeneracion,
    },
  };
}

module.exports = { estadoDispositivos };
