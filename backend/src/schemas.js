const { z } = require('zod');
const {
  MIN_PASSWORD_LENGTH,
  MIN_PRIVILEGED_PASSWORD_LENGTH,
} = require('./services/password-policy.service');

const fechaLecturaSchema = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'debe tener formato YYYY-MM-DD')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year
      && date.getUTCMonth() === month - 1
      && date.getUTCDate() === day;
  }, 'debe ser una fecha válida');

const rangoFechasLecturasSchema = z.object({
  fechaDesde: fechaLecturaSchema.optional(),
  fechaHasta: fechaLecturaSchema.optional(),
  pagina: z.coerce.number().int().min(1).max(2147483647).optional(),
  limite: z.coerce.number().int().min(1).max(1000).optional(),
}).passthrough().superRefine((data, context) => {
  if (!data.fechaDesde || !data.fechaHasta) return;

  const desde = Date.parse(`${data.fechaDesde}T00:00:00Z`);
  const hasta = Date.parse(`${data.fechaHasta}T00:00:00Z`);
  const dias = (hasta - desde) / (24 * 60 * 60 * 1000);

  if (desde > hasta) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fechaHasta'],
      message: 'fechaDesde no puede ser posterior a fechaHasta',
    });
  } else if (dias > 366) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fechaHasta'],
      message: 'El rango de fechas no puede superar los 366 días',
    });
  }
});

const rangoExportacionShape = {
  fechaDesde: fechaLecturaSchema,
  fechaHasta: fechaLecturaSchema,
  separador: z.enum([',', ';']).default(','),
};

function validarOrdenFechasExportacion(data, context) {
  if (data.fechaDesde > data.fechaHasta) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fechaHasta'],
      message: 'fechaDesde no puede ser posterior a fechaHasta',
    });
  }
}

const exportLecturasQuerySchema = z.object({
  ...rangoExportacionShape,
  dispositivo: z.string().min(1).max(100).optional(),
}).strict().superRefine((data, context) => {
  validarOrdenFechasExportacion(data, context);
  const desde = Date.parse(`${data.fechaDesde}T00:00:00Z`);
  const hasta = Date.parse(`${data.fechaHasta}T00:00:00Z`);
  const dias = (hasta - desde) / (24 * 60 * 60 * 1000);
  if (dias > 366) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fechaHasta'],
      message: 'El rango de fechas no puede superar los 366 días',
    });
  }
});

const exportAlertasQuerySchema = z.object({
  ...rangoExportacionShape,
  dispositivo: z.string().min(1).max(100).optional(),
  estado: z.enum(['pendiente', 'atendida']).optional(),
  variable: z.enum(['temperatura', 'humedad', 'luminosidad']).optional(),
  busqueda: z.string().trim().max(100).optional(),
}).strict().superRefine(validarOrdenFechasExportacion);

const exportAuditoriaQuerySchema = z.object({
  ...rangoExportacionShape,
  entidad: z.string().trim().min(1).max(100).optional(),
  accion: z.string().trim().min(1).max(100).optional(),
}).strict().superRefine(validarOrdenFechasExportacion);

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

const changePasswordSchema = z.object({
  passwordActual: z.string().min(1),
  passwordNueva: z.string().min(1),
}).strict();

const restrictedChangePasswordSchema = z.object({
  passwordNueva: z.string().min(1),
}).strict();

const dispositivoSchema = z.object({
  codigo: z.string().min(1),
  token: z.string().min(1),
  nombre: z.string().optional(),
  ubicacion: z.string().optional(),
});

const enrolamientoSchema = z.object({
  device_id: z.string().min(1).max(50),
  device_secret: z.string().min(1),
}).strict();

const umbralSchema = z.object({
  dispositivoCodigo: z.string().min(1),
  variable: z.enum(['temperatura', 'humedad', 'luminosidad']),
  umbralMin: z.number(),
  umbralMax: z.number(),
  notificacionesActivas: z.boolean().optional(),
}).refine((data) => data.umbralMin < data.umbralMax, {
  message: 'umbralMin debe ser menor que umbralMax',
  path: ['umbralMin'],
});

// Para PATCH /api/alertas/:id (botón "Gestionar" de Auditoría)
// Cada transición debe conservar una nota propia en el historial inmutable.
const actualizarEstadoAlertaSchema = z.object({
  estado: z.enum(['pendiente', 'atendida']),
  comentario: z.string().trim().min(3).max(500),
});

const agregarComentarioAlertaSchema = z.object({
  comentario: z.string().trim().min(3).max(500),
}).strict();

const alertasListadoQuerySchema = z.object({
  busqueda: z.string().trim().max(100).optional(),
}).passthrough();

// Para el mensaje MQTT entrante en ecotrack/<codigo>/lecturas (RF04/RNF03).
// Era el único canal de ingesta sin validar: un payload con campos
// faltantes, de tipo incorrecto o fuera de rango físico se descarta antes
// de guardar la lectura. Los rangos son holgados a propósito (más anchos
// que los umbrales configurables) para no bloquear lecturas legítimas de
// climas extremos, solo basura de sensor/transmisión.
const lecturaMqttSchema = z.object({
  temperatura: z.number().min(-40).max(80),
  humedad: z.number().min(0).max(100),
  luminosidad: z.number().min(0).max(100),
  ts: z.number().int().nonnegative().optional(),
  tsEstimado: z.boolean().optional(),
  fw: z.unknown().optional(),
}).refine((lectura) => lectura.tsEstimado !== true || lectura.ts !== undefined, {
  path: ['ts'],
  message: 'ts es obligatorio cuando tsEstimado es true',
});

const firmwareVersionMqttSchema = z.object({
  version: z.string()
    .max(50, 'versión demasiado larga')
    .regex(/^\d+\.\d+\.\d+$/, 'versión debe usar SemVer MAJOR.MINOR.PATCH'),
}).passthrough();

const shadowDesiredIntervalSchema = z.object({
  key: z.literal('measurement_interval'),
  value: z.number().int().min(10).max(3600),
  version: z.number().int().positive(),
  updatedAt: z.string().optional(),
}).strict();

const shadowReportedIntervalSchema = z.object({
  key: z.literal('measurement_interval'),
  value: z.number().int(),
  version: z.number().int().positive(),
  result: z.enum(['applied', 'rejected']),
  reason: z.string().max(200).optional(),
  reportedAt: z.string().optional(),
}).strict().superRefine((data, context) => {
  if (data.result === 'applied' && (data.value < 10 || data.value > 3600)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['value'],
      message: 'Un intervalo aplicado debe estar entre 10 y 3600',
    });
  }
});

const otaDesiredSchema = z.object({
  type: z.literal('firmware_update'),
  version: z.number().int().min(1).max(2147483647),
  firmware: z.string()
    .regex(/^\d+\.\d+\.\d+$/, 'versión debe usar SemVer MAJOR.MINOR.PATCH'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'SHA-256 debe usar 64 caracteres hexadecimales minúsculos'),
  size: z.number().int().min(1).max(1966080),
  updatedAt: z.string().datetime().optional(),
}).strict();

const otaRequestSchema = z.object({
  firmware: z.string()
    .regex(/^\d+\.\d+\.\d+$/, 'versión debe usar SemVer MAJOR.MINOR.PATCH'),
}).strict();

const otaReportedSchema = z.object({
  version: z.number().int().min(1).max(2147483647),
  firmware: z.string()
    .regex(/^\d+\.\d+\.\d+$/, 'versión debe usar SemVer MAJOR.MINOR.PATCH'),
  running: z.string()
    .regex(/^\d+\.\d+\.\d+$/, 'versión debe usar SemVer MAJOR.MINOR.PATCH'),
  result: z.enum(['downloading', 'applied', 'rejected', 'failed']),
  reason: z.string().max(200).optional(),
  reportedAt: z.string().datetime().optional(),
}).strict().superRefine((data, context) => {
  if (data.result !== 'downloading' && data.result !== 'applied' && data.reason === undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['reason'],
      message: 'reason es requerido para rejected y failed',
    });
  }
});

// Para POST /api/usuarios (alta de usuario, CU09 — RF16)
const crearUsuarioSchema = z.object({
  username: z.string().min(3, 'El username debe tener al menos 3 caracteres'),
  password: z.string().min(
    MIN_PASSWORD_LENGTH,
    `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`,
  ),
  nombre: z.string().optional(),
  rol: z.enum(['admin', 'comun']).default('comun'),
}).superRefine((data, context) => {
  if (data.rol === 'admin' && data.password.length < MIN_PRIVILEGED_PASSWORD_LENGTH) {
    context.addIssue({
      code: z.ZodIssueCode.too_small,
      minimum: MIN_PRIVILEGED_PASSWORD_LENGTH,
      inclusive: true,
      type: 'string',
      path: ['password'],
      message: `La contraseña de un administrador debe tener al menos ${MIN_PRIVILEGED_PASSWORD_LENGTH} caracteres`,
    });
  }
});

// Para PATCH /api/usuarios/:id (modificación, CU09 — RF16)
// Se puede mandar nombre y/o rol; al menos uno de los dos.
const actualizarUsuarioSchema = z.object({
  nombre: z.string().optional(),
  rol: z.enum(['admin', 'comun']).optional(),
}).refine((data) => data.nombre !== undefined || data.rol !== undefined, {
  message: 'Debe enviar al menos nombre o rol para actualizar',
});

// Para PATCH /api/auth/me (editar nombre del perfil propio, RF20)
const actualizarPerfilSchema = z.object({
  nombre: z.string().min(1, 'El nombre no puede estar vacío').max(100),
});

// Para POST /api/api-keys (alta de clave de API, RF19/RI20)
const crearApiKeySchema = z.object({
  nombre: z.string().trim().min(1, 'El nombre es obligatorio').max(100, 'El nombre es demasiado largo'),
});

const crearMcpCredentialSchema = z.object({
  nombre: z.string().trim().min(1, 'El nombre es obligatorio').max(100, 'El nombre es demasiado largo'),
  dias_vigencia: z.number()
    .int()
    .refine((dias) => [30, 90, 180].includes(dias), 'Debe ser 30, 90 o 180')
    .default(90),
}).strict();

const provisionarDispositivosSchema = z.object({
  motivo: z.string().trim().min(3).max(200),
  cantidad: z.number().int().min(1).max(10).default(1),
}).strict();

const crearClienteAdminSchema = z.object({
  nombre_cliente: z.string().trim().min(1).max(100),
  username: z.string().trim().min(3).max(50),
  nombre_admin: z.string().trim().min(1).max(100),
  motivo: z.string().trim().min(3).max(200),
}).strict();

module.exports = {
  loginSchema,
  changePasswordSchema,
  restrictedChangePasswordSchema,
  dispositivoSchema,
  enrolamientoSchema,
  umbralSchema,
  actualizarEstadoAlertaSchema,
  agregarComentarioAlertaSchema,
  alertasListadoQuerySchema,
  crearUsuarioSchema,
  actualizarUsuarioSchema,
  lecturaMqttSchema,
  firmwareVersionMqttSchema,
  shadowDesiredIntervalSchema,
  shadowReportedIntervalSchema,
  otaDesiredSchema,
  otaRequestSchema,
  otaReportedSchema,
  actualizarPerfilSchema,
  crearApiKeySchema,
  crearMcpCredentialSchema,
  provisionarDispositivosSchema,
  crearClienteAdminSchema,
  rangoFechasLecturasSchema,
  exportLecturasQuerySchema,
  exportAlertasQuerySchema,
  exportAuditoriaQuerySchema,
};
