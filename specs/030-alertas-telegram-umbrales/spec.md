# Spec 030: Alertas de umbral por Telegram

**Estado:** Implementación automatizada completa; validación real de Telegram pendiente · **Fecha:** 2026-12-07 · **Branch:** `main`

## Objetivo

Enviar a cada usuario destinatario las alarmas cuando una lectura en tiempo real cruza los límites de temperatura, humedad o luminosidad; avisar también cuando el valor vuelve al rango. La plataforma debe permitir activar o desactivar el canal Telegram.

## Comportamiento previo verificado

- Antes de esta spec, el backend procesaba lecturas MQTT, las guardaba y, si eran actuales (no diferidas más de cinco minutos), evaluaba temperatura, humedad y luminosidad contra `umbrales`.
- Si un valor es menor que `umbral_min` o mayor que `umbral_max`, crea un registro de alerta y emite un evento de Socket.IO al dashboard.
- `notificaciones_activas = false` omite la generación y emisión de la alerta de plataforma. El valor por defecto es `true`.
- Hoy se registra una alerta por cada lectura fuera de rango. El intervalo configurado del firmware es de 10 segundos por defecto; conectar Telegram a cada registro podría generar avisos repetidos.
- No existe cliente, token, chat configurado ni envío a Telegram en el backend.

## Alcance aprobado

- Aplicar las migraciones pendientes antes de iniciar el backend en local y antes de actualizarlo en producción.
- Permitir que cada usuario vincule su propio chat privado dedicado con el bot EcoTrack. El token del bot se configura como secreto de entorno del backend; el `chat_id` vinculado se guarda asociado al usuario y nunca se comparte con otros usuarios.
- Detectar episodios por dispositivo y variable: crear/notificar al entrar en estado fuera de rango, no repetir por cada lectura mientras persista, y rearmar cuando el valor vuelva al rango.
- Enviar recuperación cuando el valor vuelve al rango después de un episodio fuera de rango.
- Mantener el aviso de Telegram separado de `notificaciones_activas`: desactivar Telegram no debe suprimir las alertas ni las acciones actuales de la plataforma. Propuesta técnica: dos controles complementarios en Configuración: el usuario vincula/activa su propio chat y el administrador habilita Telegram por dispositivo/variable. Ambos deben estar activos para entregar el mensaje.
- Si `notificaciones_activas` está apagado pero Telegram está activo para el umbral, persistir igualmente un registro atendible para que el aviso externo pueda abrirse y gestionarse en el panel; no emitir la notificación realtime del dashboard.
- Guardar la preferencia Telegram por usuario y `chat_id` con aislamiento por usuario; solo enviar las alarmas de dispositivos del cliente asociado a ese usuario. No enviar a usuarios de otros clientes ni a cuentas de plataforma sin vínculo explícito.
- Indicar visualmente el estado activado de los interruptores con el verde ya usado en la plataforma; el estado desactivado debe seguir siendo claramente distinguible. Corregir el control actual de notificaciones, que hoy no comunica con suficiente claridad su estado activo/inactivo.
- El aviso de Telegram incluye código/nombre del dispositivo disponible, variable, valor, límites, hora y un enlace al panel para consultar y atender la alerta con las acciones/comentarios que ya existen. La primera etapa no ejecuta cambios de estado desde Telegram.
- Mantener la persistencia de alertas, acciones y su actualización en dashboard aunque Telegram falle.
- Persistir el estado del episodio para que no se duplique al reiniciar el backend. Cerrar/rearmar el episodio al volver al rango, de forma independiente de si la alerta fue marcada como atendida.
- Discord y email quedan fuera de esta spec.

## Decisiones cerradas antes de implementar

1. **Destinatario decidido:** cada usuario configura su propio chat privado dedicado con el bot. No se usa un único `chat_id` compartido.
2. **Entrega/rearme decidido:** un aviso al entrar fuera de rango; no repetir mientras persista; rearmar al volver al rango.
3. **Recuperación decidido:** enviar aviso al volver al rango.
4. **Acciones decidido:** atender y comentar desde el panel mediante el flujo actual, al que llevará el enlace del mensaje. No se habilitan comandos ni botones interactivos del bot en esta etapa.
5. **Activación de Telegram:** recomendación técnica con dos controles independientes: chat vinculado/Telegram habilitado por usuario y Telegram habilitado por dispositivo/variable desde Configuración. Ambos quedan apagados hasta ser activados explícitamente; el interruptor actual de alertas de plataforma conserva su función.
6. **Fallo de Telegram:** propuesta para primera etapa: envío asíncrono con timeout/reintentos acotados y log saneado; nunca revertir alerta/lectura. No se requiere cola persistente de entrega.
7. **Estilo del control:** aplicar el verde de marca a los switches activos, incluido el control actual de notificaciones y los nuevos controles Telegram; mantener estado apagado neutro y etiquetas accesibles.

## Criterios de aceptación propuestos

- Al salir del rango, se crea un registro atendible si están activas las alertas de plataforma o Telegram. El aviso en tiempo real del dashboard respeta el interruptor actual; Telegram se envía solo si el canal y el usuario están activos.
- Lecturas adicionales fuera de rango no repiten el mensaje ni crean una nueva alerta del mismo episodio; una lectura dentro del rango cierra/rearma el episodio y envía recuperación si el canal está activo.
- Un nuevo cruce después de la recuperación genera un nuevo episodio y un nuevo aviso.
- Desactivar Telegram en un umbral impide el envío para ese dispositivo/variable sin desactivar las alertas, acciones ni comentarios del panel.
- Un usuario solo recibe avisos en el chat que vinculó y para dispositivos del cliente al que pertenece.
- Las lecturas diferidas que hoy no generan alertas tampoco generan mensajes Telegram retroactivos.
- Los mensajes de alarma y recuperación incluyen dispositivo, variable, valor, rango y fecha/hora; el de alarma incluye enlace al panel; no contienen secretos.
- Un error o timeout de Telegram no revierte la lectura ni la alerta del dashboard y queda registrado sin incluir token ni URL con token.
- El episodio se conserva tras reinicios y no genera otra alarma hasta que una lectura válida vuelva al rango.
- El vínculo y estado Telegram del usuario y el estado por umbral se guardan y se recuperan al volver a cargar Configuración; un usuario no puede leer, cambiar ni desvincular el chat de otro.
- Los destinos y credenciales no se exponen por API ni frontend.

## Alcance confirmado para la Parte B

Requisitos relacionados: RF06, RF08, RF09, RF10, RF18, RNF05, RNF20 y RNF22.

- El dashboard agrega un selector con los dispositivos activos del cliente. Al abrirlo, selecciona el dispositivo con la lectura más reciente; si ninguno tiene lecturas, selecciona el primer código disponible. La selección se mantiene durante actualizaciones y al cambiarla se carga la última lectura de ese dispositivo.
- Las tarjetas procesan eventos Socket.IO solo cuando su `dispositivoCodigo` coincide con el seleccionado. Cada tarjeta identifica el código del dispositivo y la hora de la última lectura aparece en un campo separado. Una lectura de más de dos minutos se identifica visualmente como desactualizada.
- Las tarjetas no incluyen ni usan valores de lectura fijos o fixtures.
- Configuración se ordena así: Dispositivo seleccionado; Umbrales de monitoreo con la barra de guardado; Mi Telegram; Firmware; Intervalo del dispositivo.
- Guardar cambios persiste los límites y los dos controles por sensor (alertas de plataforma y Telegram) en una acción. La preferencia Telegram del usuario sigue guardándose inmediatamente al cambiarla.
- Los cambios de umbrales y switches pendientes se indican con texto accesible. Se advierte antes de abandonar la página o cambiar de dispositivo si quedan cambios sin guardar.
- Los switches de Telegram usan el verde semántico del sistema y una etiqueta accesible; el estado no depende solo del color.
- Telegram por umbral es independiente de `notificaciones_activas`. El registro del episodio, su deduplicación, recuperación y aislamiento por cliente no cambian.
- Los logs de entrega distinguen intento, éxito, omisión con motivo y fallo con código. No incluyen token, URL con token ni `chat_id`.
- La suite incluye casos nombrados para cambio de dispositivo, lectura desactualizada, evento de otro dispositivo ignorado, cambios sin guardar/aviso al salir y logs saneados.

La columna `telegram_activo` se vuelve a crear mediante una migración nueva, porque `026_telegram_general` la elimina después de que `025_telegram_alerts` la agrega. No se modifica una migración ya aplicada.

## No alcance

- Configuración del bot o destinatarios desde la UI.
- Alertas offline, correo, Discord y SMS.
- Cambio global de umbrales por tipo de sensor o calibración de luminosidad.
