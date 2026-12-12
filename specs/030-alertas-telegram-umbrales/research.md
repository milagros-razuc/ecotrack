# Investigación: alertas Telegram por umbral (030)

## Hallazgos en `main` (2026-12-06)

1. `backend/src/mqtt/client.js` evalúa cada variable después de guardar la lectura y solo si no es diferida por más de cinco minutos. `evaluarUmbral()` obtiene el umbral, respeta `notificaciones_activas`, compara estrictamente menor que el mínimo o mayor que el máximo, persiste con `alertasService.registrar()` y emite `alerta` por Socket.IO.
2. `backend/src/services/alertas.service.js` inserta cada alerta y su acción de auditoría en una transacción. No deduplica episodios ni mantiene estado actual de violación.
3. `backend/src/services/umbrales.service.js` usa `notificaciones_activas`, que por omisión es `true`; el formulario de configuración ya ofrece el interruptor.
4. El backend no incluye una dependencia ni variables `TELEGRAM_*`, `DISCORD_*`, `SMTP_*` o `EMAIL_*` para notificaciones externas.
5. Hay pruebas de umbrales y alertas en `backend/src/test/alertas.test.js` y `backend/src/test/mqtt-handler.test.js`; el motor espera actualmente un registro por cada lectura fuera de rango.
6. El compose inyecta variables del backend desde el archivo de entorno (`backend/.env` local o perfilado por `BACKEND_ENV_FILE`); producción usa el mismo contenedor backend con secretos de su entorno.
7. `usuarios` tiene `id`, `rol` y `cliente_id`, por lo que existe una clave para vincular un chat privado Telegram al usuario y filtrar destinatarios por cliente. La sección “Configuración” hoy administra umbrales; “Mi perfil” existe en el menú, pero aún no ofrece integración Telegram.

## Consecuencias de producto/técnicas

- Enviar un mensaje por cada alerta actual equivale potencialmente a un mensaje cada intervalo de captura; con el valor por defecto de 10 segundos esto inundaría un chat.
- Una política por episodio necesita conservar/rearmar el estado por dispositivo y variable, de forma que el comportamiento sobreviva al reinicio del backend y no duplique notificaciones si MQTT reentrega QoS 1.
- El envío HTTP a Telegram debe quedar fuera de la transacción SQL que guarda alerta/lectura y no debe registrar token, URL con token ni payload con información sensible.
- Telegram Bot API necesita un destino concreto (`chat_id`) por usuario y que ese usuario inicie conversación privada con el bot. El usuario decidió que cada persona configure su propio chat dedicado.
- La vinculación debe demostrar posesión del chat antes de asociarlo a una cuenta EcoTrack. Propuesta: deep link con token aleatorio de un solo uso y vencimiento, validado cuando el usuario envía `/start` al bot.
- El envío es multi destinatario: para cada alerta, buscar solo usuarios del cliente dueño del dispositivo con chat vinculado y Telegram habilitado; respetar además el control Telegram del umbral.
- Cualquier envío de valores y contexto de dispositivos a Telegram depende de los usuarios que vincularon su chat; no se debe enviar un mensaje real durante pruebas sin que el propio usuario vincule un destino de prueba.
- El control `notificaciones_activas` actual no debe reutilizarse para Telegram: también gobierna la alerta web. Un nuevo control de canal evita que desactivar mensajes externos borre las alarmas/acciones de plataforma.
