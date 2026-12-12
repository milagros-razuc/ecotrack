# Plan: Alertas de umbral por Telegram (030)

**Estado del plan:** Ajustes D1–D4 implementados en `main`; la validación con Telegram real sigue pendiente de autorización.

## Diseño ejecutado

1. Mantener lecturas actuales, dispositivo activo/asignado y umbrales como entrada del detector; separar el envío Telegram de `notificaciones_activas` para que deshabilitar el canal externo no apague el flujo de alertas del panel.
2. No usar `telegram_activo`: Telegram se controla solo con el vínculo y preferencia del usuario.
3. Presentar Telegram como primer canal dentro de “Mi cuenta · Canales de notificación”, con estado del vínculo, acción principal, preferencia y desvinculación; no crear abstracciones para canales futuros.
4. Vincular el chat de forma segura: emitir un token aleatorio, de un solo uso y con vencimiento desde el backend; abrir el deep link del bot con ese token; validar `/start` y asociar el `chat_id` al usuario autenticado que generó el vínculo. Guardar solo hash del token temporal. El token permanente del bot vive en secreto de entorno.
5. Entregar todos los episodios a usuarios vinculados y activos del cliente propietario. No incluir usuarios de otros clientes ni administradores de plataforma por defecto.
6. Persistir por dispositivo/variable si existe un episodio fuera de rango. Transición dentro→fuera crea la alerta de panel y solicita aviso; fuera→fuera no duplica; fuera→dentro cierra el episodio y solicita recuperación; dentro→fuera posterior inicia otro episodio. El estado del episodio no depende de si una alerta fue atendida.
7. Añadir registro persistente de episodio y de vínculo/preferencia por usuario mediante migraciones SQL, idempotentes con reinicios y QoS 1, usando el mecanismo existente `schema_migrations`.
8. Separar persistencia de alerta y entrega externa. Después del commit, enviar con timeout y reintentos acotados; errores no afectan lectura, historial/acciones del panel ni Socket.IO.
9. Incluir enlace al panel para atender y comentar con el flujo actual. No añadir comandos de gestión de alertas desde Telegram en esta etapa.
10. Reutilizar los tokens de color, shell, tipografías y foco existentes; estados de switches con texto accesible y contraste comprobado. Los controles solo-admin se muestran deshabilitados con explicación.
11. Añadir cobertura automatizada del ciclo de episodio, aislamiento de usuario/cliente, vinculación y cliente HTTP simulado. La prueba contra Telegram real requiere chat vinculado por el usuario y autorización expresa.

12. En local, preparar el esquema base y ejecutar migraciones pendientes como dependencia de Compose antes del backend. Producción ya ejecuta el runner numerado en el script de despliegue.

## Cambios realizados en la Parte B

13. Agregar una migración 028 forward-only e idempotente que elimine `umbrales.telegram_activo`; no editar 025, 026 ni 027.
14. Mantener el selector, filtro y carga de lectura del dashboard; persistir la selección y mostrar “Sin datos recientes” después de dos minutos.
15. Reorganizar Configuración en banner y pestañas; guardar límites y switches de plataforma en una acción, con barra fija dirty-only, descarte y aviso antes de salir.
16. Mostrar el canal Telegram a nivel de cuenta, con cuenta regresiva del vínculo pendiente restaurable tras recarga; GET puede exponer solo la expiración, nunca token/hash.
17. Aplicar D1/D2 sin alterar el episodio, las lecturas diferidas >5 minutos ni aislamiento por cliente; cubrir ambos canales con fixtures y API Telegram simulada.
18. Añadir logs saneados con cantidad de destinatarios y motivos completos de omisión; probar el contrato sin llamadas externas.
19. Corregir spec, quickstart, tasks y trazabilidad a partir de resultados observados. No hacer validación Telegram real sin autorización.

## Riesgos

- La transición de episodio debe ser atómica para evitar alertas duplicadas con mensajes concurrentes o QoS 1.
- Si la API de Telegram no está disponible, una alerta web no debe perderse; reintentar requiere idempotencia para evitar duplicados.
- Un `chat_id` incorrecto o sin autorización debe producir fallo observable, sin exponer credenciales.
- Las acciones manuales existentes sobre alertas y la condición técnica de episodio son estados distintos; no deben confundirse.
- Cada usuario controla solo su propio vínculo y preferencia; la política de destinatarios se filtra por cliente.
- El receptor usa long polling y requiere una única instancia de backend para el token; un webhook activo impide iniciar el receptor.
