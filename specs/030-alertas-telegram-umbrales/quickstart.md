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

1. Iniciar sesión en EcoTrack y abrir **Configuración → Mi cuenta · Canales de notificación**.
2. Seleccionar **Vincular Telegram** y luego **Abrir Telegram y enviar /start**.
3. Abrir el chat privado con el bot y enviar `/start` con el código del enlace. El código vence a los 10 minutos y se acepta una sola vez.
4. Volver a Configuración; el estado del vínculo se actualiza a **Vinculado**. Activar **Recibir alarmas por Telegram**. La preferencia se guarda automáticamente, sin usar la barra de guardado de umbrales.
5. Un administrador selecciona un dispositivo y ajusta únicamente los límites y el switch **Alertas de plataforma** por sensor. Guardar cambios persiste todos los sensores en una sola acción.

## Decisiones de notificación y dashboard (D1–D3)

- **D1:** la preferencia de Telegram pertenece al usuario. Si su chat está vinculado y la preferencia está activa, recibe alarmas y recuperaciones de todos los dispositivos de su cliente; no hay una preferencia por sensor.
- **D2:** **Alertas de plataforma** por sensor controla solo las alertas del panel. Apagarlo no pausa Telegram.
- **D3:** Mi cuenta presenta **Canales de notificación**, con Telegram como primer canal. La UI es reutilizable por canal, pero no se crean tablas ni abstracciones backend para canales futuros.
- En el dashboard, el selector restaura el último dispositivo elegido mientras siga activo. Sin una selección válida, elige el dispositivo con la lectura más reciente; al cambiar, carga su lectura más reciente.
- Las tarjetas solo reflejan lecturas del dispositivo seleccionado. Tras más de dos minutos sin una lectura nueva, muestran **Sin datos recientes** y ocultan los valores numéricos hasta recibir otra lectura.

## Comportamiento esperado

- Telegram se entrega a los usuarios del cliente con chat vinculado y preferencia activa para todos los episodios; no hay switch Telegram por sensor. `notificaciones_activas` controla solo las alertas de plataforma.
- Un usuario con Telegram pausado no recibe mensajes; otros usuarios activos del mismo cliente sí pueden recibirlos. Nunca se envía a usuarios de otro cliente.
- La alerta atendible se persiste cuando la necesita el panel o el mensaje Telegram, aunque el bot no esté inicializado; el envío fallido u omitido no bloquea la lectura.
- Las lecturas siguientes del mismo episodio no duplican la alerta ni el mensaje.
- Al volver al rango se rearma el episodio y se envía el aviso de recuperación a los destinatarios activos del momento.
- Los comentarios y acciones para atender la alerta continúan en **Auditoría**. El aviso inicial enlaza al panel.
- Si Telegram no está configurado, el botón de vinculación queda deshabilitado y la sección explica el estado; la lectura MQTT y las alertas del panel siguen operando.
- Un episodio ya abierto no vuelve a disparar el aviso; no se registra un intento Telegram para lecturas repetidas del mismo episodio.
- Los límites y switches de plataforma indican **Tienes cambios sin guardar** en la barra inferior; **Descartar** revierte esos cambios. La preferencia Telegram se guarda automáticamente.

## Diagnóstico mediante logs saneados

Buscar estas frases en los logs del backend:

- `Telegram: envío intentado (destinatarios: N)` y `Telegram: enviado correctamente`.
- `Telegram: envío omitido (motivo: bot no inicializado)`.
- `Telegram: envío omitido (motivo: sin destinatarios activos)`.
- `Telegram: envío omitido (motivo: Telegram no configurado)`.
- `Telegram: fallo de envío (código ...)`.

Los mensajes no incluyen el token, el `chat_id` ni el contenido enviado. La omisión por falta de destinatarios también cubre chats sin vínculo o con la preferencia del usuario desactivada.

## Verificación pendiente

Todavía no se probó con credenciales ni chat reales. La prueba real debe hacerse después de configurar el secreto del bot y de que el usuario vincule su chat propio. El token no debe compartirse en el chat de trabajo.
