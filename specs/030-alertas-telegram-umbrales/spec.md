# Spec 030: Alertas de umbral por Telegram

**Estado:** D1–D4 implementados; verificación con Telegram real pendiente de autorización · **Fecha:** 2026-12-07 · **Branch:** `main`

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
- Mantener Telegram separado de `notificaciones_activas`: el switch por sensor controla únicamente las alertas de plataforma. No existe habilitación Telegram por sensor ni por alarma.
- Telegram es todo o nada por usuario. Si el usuario tiene un chat privado vinculado y su preferencia está activa, recibe todos los episodios (alarma y recuperación) de los dispositivos de su cliente. Pausar o desvincular Telegram afecta solo ese usuario.
- Persistir una alerta atendible cuando sea necesaria para el panel o para enlazar un aviso de Telegram. La inicialización o disponibilidad del bot no debe impedir guardar una alerta de plataforma; el aviso realtime del dashboard sigue sujeto a `notificaciones_activas`.
- Guardar la preferencia y el vínculo Telegram por usuario con aislamiento por cliente. No enviar a usuarios de otros clientes ni a administradores de plataforma sin vínculo explícito.
- Presentar Configuración con banner de dispositivo, pestañas Umbrales/Intervalo/Firmware y una sección externa a las pestañas **Mi cuenta · Canales de notificación**, con Telegram como primer canal.
- Indicar los estados activos e inactivos mediante texto además del color. Reutilizar variables de color, tipografías, shell y focos visibles existentes.
- El aviso de Telegram incluye código/nombre del dispositivo disponible, variable, valor, límites, hora y un enlace al panel para consultar y atender la alerta con las acciones/comentarios que ya existen. La primera etapa no ejecuta cambios de estado desde Telegram.
- Mantener la persistencia de alertas, acciones y su actualización en dashboard aunque Telegram falle.
- Persistir el estado del episodio para que no se duplique al reiniciar el backend. Cerrar/rearmar el episodio al volver al rango, de forma independiente de si la alerta fue marcada como atendida.
- Discord y email quedan fuera de esta spec.

## Decisiones cerradas antes de implementar

1. **Destinatario decidido:** cada usuario configura su propio chat privado dedicado con el bot. No se usa un único `chat_id` compartido.
2. **Entrega/rearme decidido:** un aviso al entrar fuera de rango; no repetir mientras persista; rearmar al volver al rango.
3. **Recuperación decidido:** enviar aviso al volver al rango.
4. **Acciones decidido:** atender y comentar desde el panel mediante el flujo actual, al que llevará el enlace del mensaje. No se habilitan comandos ni botones interactivos del bot en esta etapa.
5. **Activación de Telegram (D1/D2):** un único switch de preferencia por usuario, independiente de `notificaciones_activas`; no hay switch Telegram por sensor. El switch por sensor conserva exclusivamente el control de alertas de plataforma.
6. **Fallo de Telegram:** propuesta para primera etapa: envío asíncrono con timeout/reintentos acotados y log saneado; nunca revertir alerta/lectura. No se requiere cola persistente de entrega.
7. **Estilo y canales (D3/D4):** representar Telegram como primer canal en “Mi cuenta · Canales de notificación”, sin abstracciones ni tablas de canales futuras. Usar verde semántico existente y texto Activado/Desactivado; controles restringidos a admin permanecen visibles, deshabilitados y explicados.

## Criterios de aceptación

- Al salir del rango, Telegram se intenta para todos los usuarios activos y vinculados del cliente, sin depender de `notificaciones_activas`. El evento realtime del panel respeta ese switch.
- Lecturas adicionales fuera de rango no repiten el mensaje ni crean una nueva alerta del mismo episodio; una lectura dentro del rango cierra/rearma el episodio y envía recuperación si el canal está activo.
- Un nuevo cruce después de la recuperación genera un nuevo episodio y un nuevo aviso.
- Pausar Telegram de un usuario impide entregas a ese usuario; no existe activación Telegram por umbral.
- Un usuario solo recibe avisos en el chat que vinculó y para dispositivos del cliente al que pertenece.
- Las lecturas diferidas que hoy no generan alertas tampoco generan mensajes Telegram retroactivos.
- Los mensajes de alarma y recuperación incluyen dispositivo, variable, valor, rango y fecha/hora; el de alarma incluye enlace al panel; no contienen secretos.
- Un error o timeout de Telegram no revierte la lectura ni la alerta del dashboard y queda registrado sin incluir token ni URL con token.
- El episodio se conserva tras reinicios y no genera otra alarma hasta que una lectura válida vuelva al rango.
- El vínculo y estado Telegram del usuario se guardan y recuperan al cargar Configuración; un usuario no puede leer, cambiar ni desvincular el chat de otro. Un vínculo pendiente muestra la expiración, nunca el token ni su hash.
- Los destinos y credenciales no se exponen por API ni frontend.

## Alcance confirmado para la Parte B

Requisitos relacionados: RF06, RF08, RF09, RF10, RF18, RNF05, RNF20 y RNF22.

- El dashboard agrega un selector con los dispositivos activos del cliente. Al abrirlo, restaura una elección guardada si sigue activa; si no, selecciona el dispositivo con la lectura más reciente, o el primer código disponible. Al cambiarlo carga la última lectura de ese dispositivo.
- Las tarjetas procesan eventos Socket.IO solo cuando su `dispositivoCodigo` coincide con el seleccionado. Cada tarjeta identifica el código del dispositivo y la hora de la última lectura aparece en un campo separado. Una lectura de más de dos minutos se marca como **Sin datos recientes**.
- Las tarjetas no incluyen ni usan valores de lectura fijos o fixtures.
- Configuración conserva sidebar y encabezado; muestra banner de dispositivo, pestañas Umbrales/Intervalo/Firmware y fuera de ellas **Mi cuenta · Canales de notificación**.
- Un único guardado persiste los límites y los switches de alertas de plataforma de todos los sensores. La preferencia Telegram del usuario se guarda al instante y se explica como tal.
- La barra fija de cambios aparece solo con cambios locales e incluye Descartar y Guardar cambios; se advierte antes de salir si hay cambios y se confirma visiblemente el guardado.
- Los switches y checkboxes usan verde semántico existente, texto Activado/Desactivado, foco visible y contraste de texto de al menos 4.5:1. Los controles solo-admin son visibles pero deshabilitados con explicación.
- Telegram no depende de `notificaciones_activas`, `telegram_activo` ni de una preferencia por sensor. El ciclo de episodio, recuperación, lectura diferida (>5 minutos) y aislamiento por cliente no se altera.
- Los logs distinguen intento con cantidad de destinatarios, éxito, omisión por falta de destinatarios/configuración/bot no inicializado y fallo con código. No incluyen token, URL con token ni `chat_id` completo.
- La suite incluye casos nombrados para cambio de dispositivo, lectura desactualizada, evento de otro dispositivo ignorado, cambios sin guardar/aviso al salir y logs saneados.

La migración 027 existente volvió a crear `telegram_activo` después de que 026 la eliminó. No se editarán migraciones aplicadas: una migración nueva 028 la eliminará de forma idempotente.

## No alcance

- Configuración del bot o destinatarios desde la UI.
- Alertas offline, correo, Discord y SMS.
- Cambio global de umbrales por tipo de sensor o calibración de luminosidad.
