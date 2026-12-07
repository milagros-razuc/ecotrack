# Plan: Alertas de umbral por Telegram (030)

**Estado del plan:** Implementación automatizada completada en `main`; validación con Telegram real pendiente por requerir chat y autorización del usuario.

## Diseño propuesto

1. Mantener lecturas actuales, dispositivo activo/asignado y umbrales como entrada del detector; separar el envío Telegram de `notificaciones_activas` para que deshabilitar el canal externo no apague el flujo de alertas del panel.
2. Añadir `telegram_activo` por dispositivo/variable en umbrales, apagado por defecto, como switch de Configuración.
3. Añadir preferencia y vínculo de Telegram por usuario. Recomendación: sección “Mi Telegram” dentro de Configuración, con botón de vinculación individual, estado del vínculo y opción de desvincular/desactivar.
4. Vincular el chat de forma segura: emitir un token aleatorio, de un solo uso y con vencimiento desde el backend; abrir el deep link del bot con ese token; validar `/start` y asociar el `chat_id` al usuario autenticado que generó el vínculo. Guardar solo hash del token temporal. El token permanente del bot vive en secreto de entorno.
5. Entregar a usuarios vinculados del mismo cliente dueño del dispositivo, que tengan su preferencia activa y cuyo umbral tenga Telegram activo. No incluir usuarios de otros clientes ni administradores de plataforma por defecto.
6. Persistir por dispositivo/variable si existe un episodio fuera de rango. Transición dentro→fuera crea la alerta de panel y solicita aviso; fuera→fuera no duplica; fuera→dentro cierra el episodio y solicita recuperación; dentro→fuera posterior inicia otro episodio. El estado del episodio no depende de si una alerta fue atendida.
7. Añadir registro persistente de episodio y de vínculo/preferencia por usuario mediante migraciones SQL, idempotentes con reinicios y QoS 1, usando el mecanismo existente `schema_migrations`.
8. Separar persistencia de alerta y entrega externa. Después del commit, enviar con timeout y reintentos acotados; errores no afectan lectura, historial/acciones del panel ni Socket.IO.
9. Incluir enlace al panel para atender y comentar con el flujo actual. No añadir comandos de gestión de alertas desde Telegram en esta etapa.
10. Estilizar los switches con verde semántico existente (`--color-primary`) en estado activo y neutro al estar apagado; añadir etiquetas accesibles para que el estado no dependa solo del color.
11. Añadir cobertura automatizada del ciclo de episodio, aislamiento de usuario/cliente, vinculación y cliente HTTP simulado. La prueba contra Telegram real requiere chat vinculado por el usuario y autorización expresa.

12. En local, preparar el esquema base y ejecutar migraciones pendientes como dependencia de Compose antes del backend. Producción ya ejecuta el runner numerado en el script de despliegue.

## Ejecución confirmada de la Parte B

13. Agregar una migración 027 idempotente que restaure `umbrales.telegram_activo` tras la eliminación en la migración 026; actualizar el runner y el contrato HTTP de umbrales sin reescribir migraciones aplicadas.
14. Añadir selección de dispositivo al dashboard, elegir inicialmente el dispositivo activo con la lectura más reciente, filtrar eventos entrantes por código y marcar lecturas mayores de dos minutos como desactualizadas.
15. Reordenar Configuración; incluir los switches por sensor en el guardado existente, con estado pendiente, aviso al salir/cambiar dispositivo y controles accesibles.
16. Habilitar el envío Telegram según el control por umbral y la preferencia/vínculo del usuario, independientemente de las alertas de plataforma. No alterar la transacción ni las transiciones de episodio.
17. Añadir logs saneados de intento, éxito, omisión y fallo; cubrir los contratos con pruebas unitarias simuladas y actualizar quickstart y trazabilidad desde resultados observados.

## Riesgos

- La transición de episodio debe ser atómica para evitar alertas duplicadas con mensajes concurrentes o QoS 1.
- Si la API de Telegram no está disponible, una alerta web no debe perderse; reintentar requiere idempotencia para evitar duplicados.
- Un `chat_id` incorrecto o sin autorización debe producir fallo observable, sin exponer credenciales.
- Las acciones manuales existentes sobre alertas y la condición técnica de episodio son estados distintos; no deben confundirse.
- La habilitación del umbral se comparte a nivel de cliente, mientras que cada usuario decide si vincula y activa su chat privado.
- El receptor usa long polling y requiere una única instancia de backend para el token; un webhook activo impide iniciar el receptor.
