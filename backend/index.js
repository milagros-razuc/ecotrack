require('dotenv').config();
const http = require('http');
const { Server } = require('socket.io');
const app = require('./src/app');
const inicializarDB = require('./src/config/migrate');
const iniciarMQTT = require('./src/mqtt/client');
const deviceOtaService = require('./src/services/deviceOta.service');
const telegramService = require('./src/services/telegram.service');
const authService = require('./src/services/auth.service');
const { validarToken } = require('./src/middleware/auth');
const { createSocketRegistry, setActiveRegistry } = require('./src/realtime/socketRegistry');
const { obtenerOrigenesPermitidos } = require('./src/config/cors');
const { startCleanupTimer, stopCleanupTimer } = require('./src/middleware/deviceOtaClaimLimiter');
const handleMcpConnect = require('./src/middleware/mcpConnectHandler');

const PORT = process.env.PORT || 3000;

function crearServidor({ iniciarMqtt = true } = {}) {
  // Crear servidor HTTP y socket.io sobre el mismo puerto
  const server = http.createServer(app);
  server.on('connect', handleMcpConnect);
  const io = new Server(server, {
    cors: { origin: obtenerOrigenesPermitidos(), methods: ['GET', 'POST'] }
  });
  const socketRegistry = createSocketRegistry(io);
  setActiveRegistry(socketRegistry);

  io.use(async (socket, next) => {
    let payload;
    try {
      const token = socket.handshake.auth?.token;
      payload = await validarToken(token);
    } catch (err) {
      const authError = new Error('Error de autenticación');
      authError.data = { code: 'AUTHENTICATION_ERROR' };
      return next(authError);
    }
    if (payload.scope === 'change-password' || payload.mustChangePassword === true) {
      const pendingError = new Error('Error de autenticación');
      pendingError.data = { code: 'PASSWORD_CHANGE_REQUIRED' };
      return next(pendingError);
    }
    socket.data.usuario = payload;
    next();
  });

  io.on('connection', (socket) => {
    const { sub: userId, clienteId } = socket.data.usuario;
    socketRegistry.register(socket, {
      userId,
      clienteId,
      rol: socket.data.usuario.rol,
      expiresAt: socket.data.usuario.exp,
      tokenHash: socket.data.usuario.tokenHash,
    });
    console.log('Cliente WebSocket conectado:', socket.id);
    socket.on('disconnect', () => {
      socketRegistry.unregister(socket);
      console.log('Cliente WebSocket desconectado:', socket.id);
    });
  });

  // Pasar io al MQTT para que pueda emitir eventos
  const mqttClient = iniciarMqtt ? iniciarMQTT(io) : null;
  return { server, io, mqttClient, socketRegistry };
}

async function iniciar({ port = PORT, inicializarBase = true, iniciarMqtt = true } = {}) {
  if (inicializarBase) await inicializarDB();
  await authService.limpiarTokensRevocados();

  const instancia = crearServidor({ iniciarMqtt });
  await new Promise((resolve) => instancia.server.listen(port, resolve));
  console.log(`Backend EcoTrack corriendo en puerto ${port}`);
  const otaTokenExpiryTimer = setInterval(() => {
    deviceOtaService.expirarTokens().catch((error) => {
      console.error(`No se pudieron expirar los tokens OTA: ${error.message}`);
    });
  }, 60_000);
  otaTokenExpiryTimer.unref();
  const revokedTokenCleanupTimer = setInterval(() => {
    authService.limpiarTokensRevocados().catch((error) => {
      console.error(`No se pudieron limpiar las revocaciones vencidas: ${error.message}`);
    });
  }, 15 * 60_000);
  revokedTokenCleanupTimer.unref();
  startCleanupTimer();
  const detenerTelegram = await telegramService.iniciarRecepcion();
  instancia.server.once('close', () => {
    clearInterval(otaTokenExpiryTimer);
    clearInterval(revokedTokenCleanupTimer);
    stopCleanupTimer();
    detenerTelegram?.();
  });
  return instancia;
}

if (require.main === module) {
  iniciar().catch((err) => {
    console.error('Error al iniciar el backend:', err);
    process.exit(1);
  });
}

module.exports = { crearServidor, iniciar };
