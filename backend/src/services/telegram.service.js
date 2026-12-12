const crypto = require('node:crypto');
const pool = require('../config/db');

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
let botUsername = process.env.TELEGRAM_BOT_USERNAME || '';
let polling = false;
let botReady = false;
const APP_URL = process.env.TELEGRAM_APP_URL?.replace(/\/$/, '') || '';

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function llamarApiTelegram(metodo, payload = {}, timeoutMs = 8000) {
  if (!TOKEN) throw new Error('Telegram no está configurado');
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/${metodo}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) {
    const error = new Error(`Telegram respondió HTTP ${response.status}`);
    error.telegramCode = result.error_code || response.status;
    throw error;
  }
  return result.result;
}

async function obtenerConfiguracion(usuarioId) {
  const result = await pool.query(
    `SELECT chat_id, activo,
       CASE
         WHEN token_vinculacion_hash IS NOT NULL
           AND token_vinculacion_expira > NOW()
           THEN token_vinculacion_expira
         ELSE NULL
       END AS vinculacion_expira_en
     FROM telegram_vinculos WHERE usuario_id = $1`,
    [usuarioId],
  );
  const row = result.rows[0];
  return {
    configurado: botReady && Boolean(APP_URL),
    vinculado: Boolean(row?.chat_id),
    activo: Boolean(row?.chat_id && row.activo),
    botUsername: botUsername || null,
    vinculacionExpiraEn: row?.vinculacion_expira_en
      ? new Date(row.vinculacion_expira_en).toISOString()
      : null,
  };
}

async function crearEnlaceVinculacion(usuarioId, clienteId) {
  if (!botReady || !botUsername || !APP_URL) {
    throw new Error('Telegram todavía no está configurado en el servidor');
  }
  if (!clienteId) throw new Error('La vinculación Telegram requiere un usuario de cliente');
  const token = crypto.randomBytes(24).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const result = await pool.query(
    `INSERT INTO telegram_vinculos
       (usuario_id, token_vinculacion_hash, token_vinculacion_expira, actualizado_en)
     VALUES ($1, $2, NOW() + INTERVAL '10 minutes', NOW())
     ON CONFLICT (usuario_id) DO UPDATE
       SET token_vinculacion_hash = EXCLUDED.token_vinculacion_hash,
           token_vinculacion_expira = EXCLUDED.token_vinculacion_expira,
           actualizado_en = NOW()
     RETURNING token_vinculacion_expira`,
    [usuarioId, tokenHash],
  );
  const vinculacionExpiraEn = result.rows[0]?.token_vinculacion_expira;
  if (!vinculacionExpiraEn) {
    throw new Error('No se pudo determinar el vencimiento del enlace Telegram');
  }
  return {
    url: `https://t.me/${botUsername}?start=${token}`,
    venceEnSegundos: 600,
    vinculacionExpiraEn: new Date(vinculacionExpiraEn).toISOString(),
  };
}

async function completarVinculacion(token, chatId) {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  try {
    const result = await pool.query(
      `UPDATE telegram_vinculos tv
       SET chat_id = $2, activo = TRUE, token_vinculacion_hash = NULL,
           token_vinculacion_expira = NULL, actualizado_en = NOW()
       FROM usuarios u
       WHERE tv.usuario_id = u.id
         AND u.cliente_id IS NOT NULL
         AND tv.token_vinculacion_hash = $1
         AND tv.token_vinculacion_expira > NOW()
       RETURNING tv.usuario_id`,
      [tokenHash, String(chatId)],
    );
    return result.rowCount === 1;
  } catch (error) {
    if (error.code === '23505') return false;
    throw error;
  }
}

async function actualizarActivo(usuarioId, clienteId, activo) {
  if (!clienteId) return false;
  const result = await pool.query(
    `UPDATE telegram_vinculos tv SET activo = $3, actualizado_en = NOW()
     FROM usuarios u
     WHERE tv.usuario_id = $1 AND u.id = tv.usuario_id AND u.cliente_id = $2
       AND tv.chat_id IS NOT NULL
     RETURNING tv.usuario_id`,
    [usuarioId, clienteId, activo],
  );
  return result.rowCount === 1;
}

async function desvincular(usuarioId, clienteId) {
  if (!clienteId) return false;
  const result = await pool.query(
    `UPDATE telegram_vinculos tv
     SET chat_id = NULL, activo = FALSE, token_vinculacion_hash = NULL,
         token_vinculacion_expira = NULL, actualizado_en = NOW()
     FROM usuarios u
     WHERE tv.usuario_id = $1 AND u.id = tv.usuario_id AND u.cliente_id = $2
     RETURNING tv.usuario_id`,
    [usuarioId, clienteId],
  );
  return result.rowCount === 1;
}

async function desactivarPorChat(chatId) {
  await pool.query(
    `UPDATE telegram_vinculos SET activo = FALSE, actualizado_en = NOW()
     WHERE chat_id = $1`,
    [String(chatId)],
  );
}

async function enviarAChat(chatId, texto) {
  for (let intento = 0; intento < 2; intento += 1) {
    try {
      await llamarApiTelegram('sendMessage', { chat_id: String(chatId), text: texto }, 6000);
      console.log('Telegram: enviado correctamente');
      return true;
    } catch (error) {
      if (intento === 0) {
        await esperar(600);
      } else {
        console.error(`Telegram: fallo de envío (código ${error.telegramCode || 'red'}).`);
      }
    }
  }
  return false;
}

async function enviarACliente(clienteId, texto) {
  if (!TOKEN) {
    console.log('Telegram: envío omitido (motivo: Telegram no configurado).');
    return;
  }
  if (!clienteId) {
    console.log('Telegram: envío omitido (motivo: cliente no disponible).');
    return;
  }
  if (!botReady) {
    console.log('Telegram: envío omitido (motivo: bot no inicializado).');
    return;
  }
  const result = await pool.query(
    `SELECT tv.chat_id
     FROM telegram_vinculos tv
     JOIN usuarios u ON u.id = tv.usuario_id
     WHERE u.cliente_id = $1 AND u.rol IN ('admin', 'comun')
       AND tv.activo = TRUE AND tv.chat_id IS NOT NULL`,
    [clienteId],
  );
  if (result.rows.length === 0) {
    console.log('Telegram: envío omitido (motivo: sin destinatarios activos).');
    return;
  }
  console.log(`Telegram: envío intentado (destinatarios: ${result.rows.length})`);
  for (const { chat_id: chatId } of result.rows) {
    await enviarAChat(chatId, texto);
  }
}

async function responderInicio(chatId, token) {
  const vinculado = await completarVinculacion(token, chatId);
  await enviarAChat(
    chatId,
    vinculado
      ? 'Tu chat quedó vinculado a EcoTrack. La recepción de alarmas y recuperaciones se controla desde Configuración de tu cuenta.'
      : 'El enlace de vinculación no es válido o venció. Generá uno nuevo desde Configuración de EcoTrack.',
  );
}

async function procesarUpdate(update) {
  const message = update?.message;
  const texto = message?.text?.trim();
  const chat = message?.chat;
  if (!texto || chat?.type !== 'private') return;
  if (texto === '/stop') {
    await desactivarPorChat(chat.id);
    await enviarAChat(chat.id, 'Las alarmas de EcoTrack quedaron desactivadas para este chat.');
    return;
  }
  const start = texto.match(/^\/start(?:@[A-Za-z0-9_]+)?\s+([A-Za-z0-9_-]{1,64})$/);
  if (start) await responderInicio(chat.id, start[1]);
}

async function iniciarRecepcion() {
  if (!TOKEN || polling) return null;
  polling = true;
  try {
    const webhook = await llamarApiTelegram('getWebhookInfo');
    if (webhook.url) throw new Error('El bot tiene un webhook activo; el modo polling no puede iniciar.');
    const bot = await llamarApiTelegram('getMe');
    botUsername = bot.username || botUsername;
    if (!botUsername) throw new Error('El bot Telegram no tiene username');
    botReady = true;
  } catch (error) {
    polling = false;
    botReady = false;
    console.error(`No se pudo inicializar el bot Telegram (código ${error.telegramCode || 'red'}).`);
    return null;
  }

  let activo = true;
  let offset;
  const loop = async () => {
    while (activo) {
      try {
        const updates = await llamarApiTelegram('getUpdates', {
          ...(offset === undefined ? {} : { offset }),
          timeout: 25,
          allowed_updates: ['message'],
        }, 35_000);
        for (const update of updates || []) {
          offset = update.update_id + 1;
          try {
            await procesarUpdate(update);
          } catch (error) {
            console.error(`No se pudo procesar mensaje Telegram (código ${error.telegramCode || 'red'}).`);
          }
        }
      } catch (error) {
        if (!activo) break;
        console.error(`Se interrumpió la recepción Telegram (código ${error.telegramCode || 'red'}); se reintentará.`);
        await esperar(3000);
      }
    }
    polling = false;
  };
  void loop();
  return () => { activo = false; };
}

module.exports = {
  obtenerConfiguracion,
  crearEnlaceVinculacion,
  actualizarActivo,
  desvincular,
  enviarACliente,
  iniciarRecepcion,
};
