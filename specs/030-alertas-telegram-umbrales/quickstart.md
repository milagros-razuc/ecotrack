# Prueba local de alarmas Telegram

## Configuración del servidor

1. Crear un bot EcoTrack con BotFather y conservar su token como secreto.
2. En `backend/.env` (local) o en el archivo de entorno de backend usado en producción, configurar:

   ```env
   TELEGRAM_BOT_TOKEN=<token-del-bot>
   TELEGRAM_BOT_USERNAME=<username-del-bot-sin-arroba>
   TELEGRAM_APP_URL=https://<dominio-de-ecotrack>
   ```

3. No agregar el token a Git, a un archivo de frontend ni a registros de consola.
4. Reiniciar el backend. Al iniciar se valida el bot con `getMe` y `getWebhookInfo`, luego comienza la recepción long polling. Este modo requiere una sola instancia de backend para ese bot y que el bot no tenga un webhook activo; si el bot ya tiene uno, deshabilitalo antes de iniciar EcoTrack.
5. En local, Compose ejecuta la inicialización base y las migraciones pendientes antes de iniciar el backend. Las migraciones ya registradas en `schema_migrations` no vuelven a aplicarse.

## Vincular cada usuario

1. Iniciar sesión en EcoTrack y abrir **Configuración → Mi Telegram**.
2. Seleccionar **Vincular chat** y luego **Abrir Telegram para vincular**.
3. Abrir el chat privado con el bot y enviar `/start` con el código del enlace. El código vence a los 10 minutos y se acepta una sola vez.
4. Volver a Configuración y recargar la página. Activar **Recibir alarmas por Telegram**.
5. Un administrador debe seleccionar un dispositivo, activar el switch **Telegram** del sensor deseado y guardar los cambios.
6. La preferencia de usuario se guarda al instante. Los switches por sensor se guardan junto a los límites; Configuración indica **Cambios sin guardar** y confirma antes de descartar al salir o cambiar de dispositivo.

## Comportamiento esperado

- El primer valor fuera del rango crea un registro atendible si las alertas de plataforma o Telegram están activas. El aviso en tiempo real del dashboard respeta su switch; Telegram requiere además que el umbral y el usuario tengan el canal activo.
- Las lecturas siguientes del mismo episodio no duplican la alerta ni el mensaje.
- Al volver al rango se rearma el episodio y se envía el aviso de recuperación a los destinatarios activos del momento.
- Los comentarios y acciones para atender la alerta continúan en **Auditoría**. El aviso inicial enlaza al panel.
- Si Telegram no está configurado, su sección aparece deshabilitada; la lectura MQTT y las alertas del panel siguen operando.
- Un episodio ya abierto no vuelve a disparar el aviso; no se registra un intento Telegram para lecturas repetidas del mismo episodio.

## Diagnóstico mediante logs saneados

Buscar estas frases en los logs del backend:

- `Telegram: envío intentado` y `Telegram: enviado correctamente`.
- `Telegram: envío omitido (motivo: Telegram desactivado para el umbral)`.
- `Telegram: envío omitido (motivo: alerta no disponible para el episodio)`.
- `Telegram: envío omitido (motivo: sin destinatarios activos)`.
- `Telegram: envío omitido (motivo: Telegram no configurado)`.
- `Telegram: fallo de envío (código ...)`.

Los mensajes no incluyen el token, el `chat_id` ni el contenido enviado. La omisión por falta de destinatarios también cubre chats sin vínculo o con la preferencia del usuario desactivada.

## Verificación pendiente

Todavía no se probó con credenciales ni chat reales. La prueba real debe hacerse después de configurar el secreto del bot y de que el usuario vincule su chat propio. El token no debe compartirse en el chat de trabajo.
