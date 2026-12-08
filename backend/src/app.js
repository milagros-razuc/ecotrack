const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const authRouter = require('./routes/auth');
const dispositivosRouter = require('./routes/dispositivos');
const createEnrollmentRouter = require('./routes/enrolamiento');
const lecturasRouter = require('./routes/lecturas');
const alertasRouter = require('./routes/alertas');
const umbralesRouter = require('./routes/umbrales');
const telegramRouter = require('./routes/telegram');
const usuariosRouter = require('./routes/usuarios');
const auditoriaRouter = require('./routes/auditoria');
const apiKeysRouter = require('./routes/apiKeys.routes');
const mcpCredentialsRouter = require('./routes/mcpCredentials.routes');
const mcpRouter = require('./routes/mcp.routes');
const plataformaRouter = require('./routes/plataforma');
const publicRouter = require('./routes/public.routes');
const firmwareRouter = require('./routes/firmware');
const firmwareDeviceRouter = require('./routes/firmware-device');
const errorHandler = require('./middleware/errorHandler');
const verificarToken = require('./middleware/auth');
const verificarRol = require('./middleware/rol');
const extraerCliente = require('./middleware/cliente');
const requirePlatformAdmin = require('./middleware/platformAdmin');
const resetPasswordHandler = require('./routes/reset-password');
const deviceShadowService = require('./services/deviceShadow.service');
const mqttClientModule = require('./mqtt/client');
const dispositivosService = require('./services/dispositivos.service');
const auditoriaService = require('./services/auditoria.service');
const { shadowDesiredIntervalSchema } = require('./schemas');

const { apiPublicaPorIp } = require('./middleware/rateLimiter');
const { obtenerOrigenesPermitidos } = require('./config/cors');
const app = express();

// Solo Caddy se publica y reenvía un salto; el backend no publica 3000 al host.
// El límite evita confiar en X-Forwarded-* enviado por clientes externos.
function configureProxyTrust(application) {
  application.set('trust proxy', 1);
  return application;
}

configureProxyTrust(app);
app.use(morgan('dev'));
app.use(helmet());
app.use(express.json());
app.use(cors({ origin: obtenerOrigenesPermitidos() }));

// El firmware se autentica con el secreto de fábrica, no con una sesión JWT.
app.use('/api/dispositivos/enrolar', createEnrollmentRouter());

// Pública: no requiere token. /me y /change-password validan la sesión
app.use('/api/auth', authRouter);
app.use('/api/plataforma', verificarToken, requirePlatformAdmin, plataformaRouter);
app.use('/api/firmware', firmwareDeviceRouter);
app.use('/api/firmware/releases', verificarToken, extraerCliente, firmwareRouter);

// Protegidas: requieren estar logueado Y tener clienteId en el token
app.get('/api/dispositivos/:codigo/shadow', verificarToken, async (req, res, next) => {
  try {
    const rol = req.usuario.rol;
    if (!['admin', 'comun', 'platform_admin'].includes(rol)) {
      return res.status(403).json({ error: 'No tenés permisos para realizar esta acción' });
    }
    const clienteId = rol === 'platform_admin' ? null : req.usuario.clienteId;
    if (rol !== 'platform_admin' && !clienteId) {
      return res.status(404).json({ error: 'Dispositivo no encontrado' });
    }
    const result = await deviceShadowService.obtener(req.params.codigo, clienteId);
    if (!result) {
      return res.status(404).json({ error: 'Dispositivo no encontrado' });
    }
    const shadow = result.shadow;
    return res.json({
      device: req.params.codigo,
      desired: {
        key: shadow.desired_key,
        value: shadow.desired_value,
        version: shadow.desired_version,
      },
      reported: {
        value: shadow.reported_value,
        version: shadow.reported_version,
        reportedAt: shadow.reported_at,
      },
      syncState: result.syncState,
      rejectionReason: shadow.rejection_reason,
      firmware: {
        version: shadow.firmware_version || 'desconocida',
        reportedAt: shadow.firmware_reported_at || null,
      },
      noResponseTimeoutSeconds: shadow.no_response_timeout_seconds,
    });
  } catch (error) {
    next(error);
  }
});
app.patch('/api/dispositivos/:codigo/shadow/measurement_interval', verificarToken, async (req, res, next) => {
  try {
    const rol = req.usuario.rol;
    if (!['admin', 'platform_admin'].includes(rol)) {
      return res.status(403).json({ error: 'No tenés permisos para realizar esta acción' });
    }

    const parsed = shadowDesiredIntervalSchema.safeParse({
      key: 'measurement_interval',
      value: req.body?.value,
      version: 1,
    });
    if (!parsed.success) {
      let rejectedClienteId = rol === 'platform_admin'
        ? await dispositivosService.obtenerClienteId(req.params.codigo)
        : req.usuario.clienteId;
      if (rejectedClienteId) {
        const rawValue = req.body?.value;
        const rejectedValue = ['number', 'string', 'boolean'].includes(typeof rawValue)
          ? rawValue
          : null;
        await auditoriaService.registrar({
          clienteId: rejectedClienteId,
          usuarioId: req.usuario.sub,
          usuarioUsername: req.usuario.username,
          actorTipo: rol === 'platform_admin' ? 'platform_admin' : 'tenant',
          accion: 'shadow.intervalo.rechazado',
          entidad: 'dispositivo',
          entidadId: req.params.codigo,
          detalle: JSON.stringify({
            valor_rechazado: rejectedValue,
            tipo_rechazado: typeof rawValue,
          }),
        });
      }
      return res.status(400).json({
        error: 'El intervalo debe ser un entero entre 10 y 3600',
      });
    }

    let clienteId;
    if (rol === 'platform_admin') {
      clienteId = await dispositivosService.obtenerClienteId(req.params.codigo);
    } else {
      clienteId = req.usuario.clienteId;
    }
    if (!clienteId) {
      return res.status(404).json({ error: 'Dispositivo no encontrado' });
    }

    const result = await deviceShadowService.cambiarDesired({
      codigo: req.params.codigo,
      value: parsed.data.value,
      actorId: req.usuario.sub,
      clienteId,
    });
    if (!result) {
      return res.status(404).json({ error: 'Dispositivo no encontrado' });
    }

    // Si el publish falla después del commit, el desired queda aceptado en
    // base y se entrega nuevamente al reconectar el backend al broker.
    try {
      await mqttClientModule.publicarDesired(null, {
        clienteId,
        dispositivoCodigo: req.params.codigo,
        value: result.value,
        version: result.version,
      });
    } catch (error) {
      console.error(`No se pudo publicar el desired del PATCH device=${req.params.codigo}: ${error.message}`);
    }

    return res.json({
      desired: {
        key: 'measurement_interval',
        value: result.value,
        version: result.version,
      },
      syncState: 'pendiente',
    });
  } catch (error) {
    next(error);
  }
});
app.use('/api/dispositivos', verificarToken, extraerCliente, dispositivosRouter);
app.use('/api/lecturas', verificarToken, extraerCliente, lecturasRouter);
app.use('/api/alertas', verificarToken, extraerCliente, alertasRouter);
app.use('/api/umbrales', verificarToken, extraerCliente, umbralesRouter);
app.use('/api/telegram', verificarToken, telegramRouter);
app.post(
  '/api/usuarios/:id/reset-password',
  verificarToken,
  verificarRol('admin', 'platform_admin'),
  resetPasswordHandler,
);
app.use('/api/usuarios', verificarToken, extraerCliente, usuariosRouter);
app.use('/api/auditoria', verificarToken, extraerCliente, auditoriaRouter);

// Gestión de claves de API (RF19/RI20): se administra logueado en el
// dashboard, igual que el resto — sesión + clienteId del token. La
// restricción a rol admin ya está dentro de apiKeys.routes.js.
app.use('/api/api-keys', verificarToken, extraerCliente, apiKeysRouter);
app.use('/api/me/mcp-credentials', verificarToken, mcpCredentialsRouter);
app.use('/api/mcp', mcpRouter);

// API pública de solo lectura (RF19/RI20): a propósito NO lleva
// verificarToken ni extraerCliente. No es tráfico de sesión del
// dashboard, es tráfico externo autenticado con una API key (header
// X-Api-Key) — publicRouter ya trae su propio middleware
// (verificarApiKey) que resuelve req.clienteId a partir de la clave.
app.use('/api/public', apiPublicaPorIp, publicRouter);

app.get('/health', (req, res) => res.json({ ok: true }));

// Debe ir al final: middleware de errores
app.use(errorHandler);

module.exports = app;
module.exports.configureProxyTrust = configureProxyTrust;
