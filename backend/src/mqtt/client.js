const fs = require('fs');
const mqtt = require('mqtt');
const dispositivosService = require('../services/dispositivos.service');
const lecturasService = require('../services/lecturas.service');
const umbralesService = require('../services/umbrales.service');
const alertasService = require('../services/alertas.service');
const telegramService = require('../services/telegram.service');
const deviceShadowService = require('../services/deviceShadow.service');
const deviceOtaService = require('../services/deviceOta.service');
const { lecturaMqttSchema, firmwareVersionMqttSchema, otaDesiredSchema, otaReportedSchema } = require('../schemas');
const { clientRoom, getActiveRegistry } = require('../realtime/socketRegistry');

let activeMqttClient = null;

async function evaluarUmbral(io, dispositivoCodigo, variable, valor, clienteId) {
  if (valor === undefined || valor === null || clienteId === null || clienteId === undefined) return;
  const umbral = await umbralesService.obtener(dispositivoCodigo, variable);
  if (!umbral) return;
  const fueraDeRango = valor < umbral.umbral_min || valor > umbral.umbral_max;
  const episodio = await alertasService.evaluarEpisodio({
    dispositivoCodigo,
    variable,
    valor,
    umbralMin: umbral.umbral_min,
    umbralMax: umbral.umbral_max,
    clienteId,
    fueraDeRango,
    notificacionesActivas: umbral.notificaciones_activas !== false,
    telegramActiva: umbral.telegram_activo === true,
  });

  if (episodio.nuevoEpisodio && episodio.alerta && umbral.notificaciones_activas !== false) {
    console.log(`Alerta: ${dispositivoCodigo} ${variable}=${valor} fuera de rango [${umbral.umbral_min}, ${umbral.umbral_max}]`);
    io.to(clientRoom(clienteId)).emit('alerta', {
      dispositivoCodigo,
      variable,
      valor,
      umbralMin: umbral.umbral_min,
      umbralMax: umbral.umbral_max,
      timestamp: new Date().toISOString()
    });
  }

  if (episodio.nuevoEpisodio || episodio.recuperado) {
    if (umbral.telegram_activo !== true) {
      console.log('Telegram: envío omitido (motivo: Telegram desactivado para el umbral).');
    } else if (!episodio.alerta) {
      console.log('Telegram: envío omitido (motivo: alerta no disponible para el episodio).');
    } else {
      const appUrl = process.env.TELEGRAM_APP_URL?.replace(/\/$/, '');
      const hora = new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
      const texto = episodio.recuperado
        ? `EcoTrack · Recuperación\nDispositivo: ${dispositivoCodigo}\nVariable: ${variable}\nValor actual: ${valor}\nRango: ${umbral.umbral_min} a ${umbral.umbral_max}\nHora: ${hora}`
        : `EcoTrack · Alarma de umbral\nDispositivo: ${dispositivoCodigo}\nVariable: ${variable}\nValor: ${valor}\nRango permitido: ${umbral.umbral_min} a ${umbral.umbral_max}\nHora: ${hora}${appUrl ? `\nAtender en EcoTrack: ${appUrl}/auditor.html` : ''}`;
      void telegramService.enviarACliente(clienteId, texto).catch((error) => {
        console.error(
          `No se pudo preparar notificación Telegram (código ${error.telegramCode || error.code || 'interno'}).`,
        );
      });
    }
  }
}

function iniciarMQTT(io) {
  if (!process.env.MQTT_CA_PATH) {
    throw new Error('MQTT_CA_PATH es obligatorio para validar el certificado del broker MQTT');
  }

  const mqttClient = mqtt.connect(`mqtts://${process.env.MQTT_HOST}:${process.env.MQTT_PORT}`, {
    username: process.env.MQTT_USER,
    password: process.env.MQTT_PASS,
    ca: fs.readFileSync(process.env.MQTT_CA_PATH),
    rejectUnauthorized: true,
  });
  activeMqttClient = mqttClient;

  mqttClient.on('connect', () => {
    console.log('Conectado a Mosquitto');
    void republicarDesiredVigentes(mqttClient);
    void republicarOtaDesiredVigentes(mqttClient);
    mqttClient.subscribe(
      ['ecotrack/+/lecturas', 'ecotrack/+/+/shadow/reported', 'ecotrack/+/+/ota/reported'],
      { qos: 1 },
      (error, granted) => {
        if (error) {
          console.error('Error suscribiendo a lecturas y reportes shadow/OTA:', error.message);
          return;
        }
        const denied = (granted || []).filter((grant) => grant?.qos === 128);
        if (denied.length > 0) {
          console.error('Suscripción MQTT denegada:', denied.map((grant) =>
            `${grant.topic || 'desconocido'} (qos=128)`
          ).join(', '));
          return;
        }
        console.log('Suscrito a lecturas y reportes shadow/OTA');
      },
    );
  });

  mqttClient.on('message', (topic, message) => {
    procesarMensaje(io, topic, message);
  });

  mqttClient.on('error', (err) => {
    console.error('Error de conexión MQTT:', err.message);
  });

  return mqttClient;
}

function publicarDesired(mqttClient, { clienteId, dispositivoCodigo, value, version }) {
  const client = mqttClient || activeMqttClient;
  if (!client) throw new Error('Cliente MQTT no disponible');
  const topic = `ecotrack/${clienteId}/${dispositivoCodigo}/shadow/desired`;
  const payload = JSON.stringify({
    key: 'measurement_interval',
    value,
    version,
    updatedAt: new Date().toISOString(),
  });
  return new Promise((resolve, reject) => {
    client.publish(topic, payload, { qos: 1, retain: true }, (error) => {
      if (error) reject(error);
      else resolve({ topic, payload });
    });
  });
}

async function republicarDesiredVigentes(mqttClient) {
  let vigentes = [];
  try {
    vigentes = await deviceShadowService.listarDesiredVigentes();
  } catch (error) {
    console.error(`No se pudieron leer los desired vigentes al conectar MQTT: ${error.message}`);
    return;
  }

  for (const shadow of vigentes) {
    try {
      await publicarDesired(mqttClient, {
        clienteId: shadow.clienteId,
        dispositivoCodigo: shadow.codigo,
        value: shadow.value,
        version: shadow.version,
      });
    } catch (error) {
      console.error(`No se pudo republicar el desired device=${shadow.codigo} cliente=${shadow.clienteId}: ${error.message}`);
    }
  }
}

function limpiarDesired({ clienteId, dispositivoCodigo }) {
  if (!activeMqttClient) throw new Error('Cliente MQTT no disponible');
  const topic = `ecotrack/${clienteId}/${dispositivoCodigo}/shadow/desired`;
  return new Promise((resolve, reject) => {
    activeMqttClient.publish(topic, Buffer.alloc(0), { qos: 1, retain: true }, (error) => {
      if (error) reject(error);
      else resolve({ topic, cleared: true });
    });
  });
}

function publicarOtaDesired(mqttClient, {
  clienteId,
  dispositivoCodigo,
  version,
  firmware,
  sha256,
  size,
  updatedAt,
}) {
  const client = mqttClient || activeMqttClient;
  if (!client) throw new Error('Cliente MQTT no disponible');
  const payload = otaDesiredSchema.parse({
    type: 'firmware_update',
    version: Number(version),
    firmware,
    sha256,
    size: Number(size),
    updatedAt: updatedAt instanceof Date ? updatedAt.toISOString() : (updatedAt || new Date().toISOString()),
  });
  const topic = `ecotrack/${clienteId}/${dispositivoCodigo}/ota/desired`;
  return new Promise((resolve, reject) => {
    client.publish(topic, JSON.stringify(payload), { qos: 1, retain: true }, (error) => {
      if (error) reject(error);
      else resolve({ topic, payload });
    });
  });
}

function limpiarOtaDesired({ clienteId, dispositivoCodigo }) {
  if (!activeMqttClient) throw new Error('Cliente MQTT no disponible');
  const topic = `ecotrack/${clienteId}/${dispositivoCodigo}/ota/desired`;
  return new Promise((resolve, reject) => {
    activeMqttClient.publish(topic, Buffer.alloc(0), { qos: 1, retain: true }, (error) => {
      if (error) reject(error);
      else resolve({ topic, cleared: true });
    });
  });
}

async function republicarOtaDesiredVigentes(mqttClient) {
  let vigentes;
  try {
    vigentes = await deviceOtaService.listarDesiredVigentes();
  } catch (error) {
    console.error(`No se pudieron leer los desired OTA vigentes al conectar MQTT: ${error.message}`);
    return;
  }
  for (const ota of vigentes) {
    try {
      await publicarOtaDesired(mqttClient, {
        clienteId: ota.clienteId,
        dispositivoCodigo: ota.codigo,
        version: ota.version,
        firmware: ota.firmware,
        sha256: ota.sha256,
        size: ota.size,
        updatedAt: ota.updatedAt,
      });
    } catch (error) {
      console.error(`No se pudo republicar el desired OTA device=${ota.codigo} cliente=${ota.clienteId}: ${error.message}`);
    }
  }
}

async function cancelarOta({
  codigo,
  clienteId,
  actorId,
  actorUsername,
  actorType,
  reason,
  allowedStates,
}) {
  const cancellation = { codigo, clienteId, actorId, reason };
  if (actorUsername !== undefined) cancellation.actorUsername = actorUsername;
  if (actorType !== undefined) cancellation.actorType = actorType;
  if (allowedStates !== undefined) cancellation.allowedStates = allowedStates;
  const cancelled = await deviceOtaService.cancelarOta(cancellation);
  if (!cancelled || cancelled.cancelled === false) return cancelled;
  try {
    await limpiarOtaDesired({ clienteId, dispositivoCodigo: codigo });
  } catch {
    return { ...cancelled, retainedCleanupFailed: true };
  }
  return cancelled;
}

async function procesarReporteOta(topicParts, message) {
  if (topicParts.length !== 5
      || topicParts[0] !== 'ecotrack'
      || topicParts[3] !== 'ota'
      || topicParts[4] !== 'reported'
      || !/^\d+$/.test(topicParts[1])
      || !Number.isSafeInteger(Number(topicParts[1]))
      || Number(topicParts[1]) <= 0
      || !topicParts[2]) {
    console.error('Reporte OTA descartado: topic invalido');
    return;
  }
  const clienteIdFromTopic = Number(topicParts[1]);
  const dispositivoCodigo = topicParts[2];
  let report;
  try {
    report = JSON.parse(message.toString());
  } catch {
    console.error(`Reporte OTA descartado de ${dispositivoCodigo}: no es JSON valido`);
    return;
  }
  const parsed = otaReportedSchema.safeParse(report);
  if (!parsed.success) {
    console.error(`Reporte OTA descartado de ${dispositivoCodigo}: esquema invalido`);
    return;
  }
  const contexto = await dispositivosService.obtenerContextoLectura(dispositivoCodigo);
  if (!contexto?.activo
      || contexto.cliente_id !== clienteIdFromTopic
      || contexto.cliente_id !== Number(contexto.cliente_id)) {
    console.info(`Reporte OTA ignorado: identidad o cliente no coincide device=${dispositivoCodigo} cliente=${clienteIdFromTopic}`);
    return;
  }
  const resultado = await deviceOtaService.procesarReporte({
    codigo: dispositivoCodigo,
    clienteId: contexto.cliente_id,
    report: parsed.data,
  });
  if (resultado === null) {
    console.info(`Reporte OTA ignorado: dispositivo o OTA inexistente device=${dispositivoCodigo} cliente=${contexto.cliente_id}`);
  } else if (resultado.ignored) {
    console.info(`Reporte OTA ignorado device=${dispositivoCodigo} cliente=${contexto.cliente_id} version=${parsed.data.version} motivo=${resultado.reason}`);
  } else if (['applied', 'rejected', 'failed'].includes(resultado.result)) {
    try {
      await limpiarOtaDesired({ clienteId: contexto.cliente_id, dispositivoCodigo });
    } catch (error) {
      console.error(`No se pudo limpiar el desired OTA device=${dispositivoCodigo} cliente=${contexto.cliente_id}: ${error.message}`);
    }
  }
}

async function procesarMensaje(io, topic, message, recibidaEn = new Date()) {
  try {
      const topicParts = topic.split('/');
      if (topicParts[3] === 'ota' || topic.endsWith('/ota/reported')) {
        await procesarReporteOta(topicParts, message);
        return;
      }
      if (topicParts.length === 5
          && topicParts[0] === 'ecotrack'
          && topicParts[3] === 'shadow'
          && topicParts[4] === 'reported') {
        const clienteIdFromTopic = Number(topicParts[1]);
        const dispositivoCodigo = topicParts[2];
        let report;
        try {
          report = JSON.parse(message.toString());
        } catch {
          console.error(`Reporte shadow descartado de ${dispositivoCodigo}: no es JSON válido`);
          return;
        }
        const contexto = await dispositivosService.obtenerContextoLectura(dispositivoCodigo);
        if (!contexto?.activo
            || contexto.cliente_id !== clienteIdFromTopic
            || contexto.cliente_id !== Number(contexto.cliente_id)) {
          console.error(`Reporte shadow descartado: identidad o cliente no coincide para ${dispositivoCodigo}`);
          return;
        }
        const resultado = await deviceShadowService.procesarReporte({
          codigo: dispositivoCodigo,
          clienteId: contexto.cliente_id,
          report,
        });
        if (resultado === null) {
          console.info(`Reporte shadow ignorado: dispositivo o shadow inexistente device=${dispositivoCodigo} cliente=${contexto.cliente_id}`);
        } else if (resultado?.ignored) {
          if (resultado.reason === 'duplicate') {
            console.info(`Reporte shadow ignorado: reporte duplicado device=${dispositivoCodigo} cliente=${contexto.cliente_id} version=${report?.version} motivo=duplicate`);
          } else if (resultado.reason === 'stale_version') {
            console.info(`Reporte shadow ignorado: versión fuera de orden device=${dispositivoCodigo} cliente=${contexto.cliente_id} version=${report?.version} motivo=stale_version`);
          } else {
            console.info(`Reporte shadow ignorado device=${dispositivoCodigo} cliente=${contexto.cliente_id} version=${report?.version} motivo=${resultado.reason}`);
          }
        } else if (resultado) {
          const estadoActual = await deviceShadowService.obtener(dispositivoCodigo, contexto.cliente_id);
          io.to(clientRoom(contexto.cliente_id)).emit('shadow', {
            dispositivoCodigo,
            syncState: estadoActual?.syncState
              || (resultado.result === 'rejected' ? 'rechazado' : 'pendiente'),
            version: resultado.version,
            result: resultado.result,
          });
          getActiveRegistry()?.emitToPlatformAdmins('shadow', {
            dispositivoCodigo,
            clienteId: contexto.cliente_id,
            syncState: estadoActual?.syncState
              || (resultado.result === 'rejected' ? 'rechazado' : 'pendiente'),
            version: resultado.version,
            result: resultado.result,
          });
        }
        return;
      }
      const dispositivoCodigo = topic.split('/')[1];

      let dataCruda;
      try {
        dataCruda = JSON.parse(message.toString());
      } catch (err) {
        console.error(`Mensaje MQTT descartado de ${dispositivoCodigo}: no es JSON válido`);
        return;
      }

      // RF04/RNF03: único canal de ingesta que llegaba sin validar. Un
      // payload con campos faltantes, de tipo incorrecto o fuera de rango
      // físico se descarta acá, antes de tocar dispositivos/lecturas.
      const resultado = lecturaMqttSchema.safeParse(dataCruda);
      if (!resultado.success) {
        const detalle = resultado.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
        console.error(`Mensaje MQTT descartado de ${dispositivoCodigo}: ${detalle}`);
        return;
      }
      const data = resultado.data;

      // Si el dispositivo fue dado de baja (activo = false), se descarta
      // el mensaje antes de tocar lecturas/alertas. 
      const contexto = await dispositivosService.obtenerContextoLectura(dispositivoCodigo);
      if (contexto?.activo === false) {
        console.log(`Mensaje MQTT descartado: ${dispositivoCodigo} está dado de baja`);
        return;
      }

      const receivedAt = recibidaEn instanceof Date ? recibidaEn : new Date(recibidaEn);
      if (Number.isNaN(receivedAt.getTime())) {
        console.error(`Mensaje MQTT descartado de ${dispositivoCodigo}: hora de recepción inválida`);
        return;
      }

      const captureAt = data.ts === undefined
        ? receivedAt
        : new Date(data.ts * 1000);
      const lowerBound = receivedAt.getTime() - (24 * 60 * 60 * 1000);
      const upperBound = receivedAt.getTime() + (60 * 1000);
      if (data.ts !== undefined
        && (captureAt.getTime() < lowerBound || captureAt.getTime() > upperBound)) {
        console.error(`Mensaje MQTT descartado de ${dispositivoCodigo}: ts fuera de rango`);
        return;
      }

      const clienteId = contexto?.cliente_id ?? null;
      if (clienteId === null || clienteId === undefined) {
        await dispositivosService.registrarConexion(dispositivoCodigo, receivedAt);
        console.log(`Mensaje MQTT descartado: ${dispositivoCodigo} no tiene dueño`);
        return;
      }

      if (data.ts !== undefined
        && contexto.reclamado_en
        && captureAt < new Date(contexto.reclamado_en)) {
        console.log(`Mensaje MQTT descartado: ${dispositivoCodigo} anterior a reclamado_en`);
        return;
      }

      if (data.fw !== undefined) {
        const resultadoFirmware = firmwareVersionMqttSchema.safeParse({ version: data.fw });
        if (!resultadoFirmware.success) {
          delete data.fw;
          console.error(`Reporte de firmware descartado de ${dispositivoCodigo}: versión inválida`);
        } else {
          const guardado = await dispositivosService.guardarReporteFirmware({
            dispositivoCodigo,
            version: resultadoFirmware.data.version,
            reportadaEn: receivedAt,
          });
          if (!guardado) {
            console.error(`Reporte de firmware descartado de ${dispositivoCodigo}: dispositivo inexistente`);
          }
        }
      }

      await dispositivosService.registrarConexion(dispositivoCodigo, receivedAt);
      const atrasoMs = receivedAt.getTime() - captureAt.getTime();
      const diferida = atrasoMs > 5 * 60 * 1000;
      await lecturasService.guardar({
        dispositivoCodigo,
        temperatura: data.temperatura,
        humedad: data.humedad,
        luminosidad: data.luminosidad,
        timestamp: captureAt,
        timestampEstimado: data.tsEstimado === true,
      });

      console.log(`Lectura guardada de ${dispositivoCodigo}:`, data);

      if (diferida) return;

      io.to(clientRoom(clienteId)).emit('lectura', {
        dispositivoCodigo,
        ...data,
        timestamp: new Date().toISOString()
      });

      await Promise.all([
        evaluarUmbral(io, dispositivoCodigo, 'temperatura', data.temperatura, clienteId),
        evaluarUmbral(io, dispositivoCodigo, 'humedad', data.humedad, clienteId),
        evaluarUmbral(io, dispositivoCodigo, 'luminosidad', data.luminosidad, clienteId),
      ]);
  } catch (err) {
    console.error('Error procesando mensaje MQTT:', err.message);
  }
}

module.exports = iniciarMQTT;
module.exports.procesarMensaje = procesarMensaje;
module.exports.publicarDesired = publicarDesired;
module.exports.republicarDesiredVigentes = republicarDesiredVigentes;
module.exports.limpiarDesired = limpiarDesired;
module.exports.publicarOtaDesired = publicarOtaDesired;
module.exports.republicarOtaDesiredVigentes = republicarOtaDesiredVigentes;
module.exports.limpiarOtaDesired = limpiarOtaDesired;
module.exports.cancelarOta = cancelarOta;
