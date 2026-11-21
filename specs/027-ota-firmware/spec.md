# Spec 027: Actualización OTA del firmware

Estado: Draft · Fecha: 2026-11-21 · Compromiso: diciembre 2026 (proyecto final)
Depende de: 025 (device shadow del intervalo), 014 (enrolamiento).

Base técnica verificada en el repositorio:
- La última migración existente es `022_device_shadow.sql`; por lo tanto `023_device_ota.sql` está libre.
- No existe en el repositorio un paquete `specs/026-*`; la OTA no hereda migraciones pendientes de 026.
- El dispositivo obtiene `serverHost` y `deviceId` de la identidad de fábrica guardada en NVS
  (`DeviceConfig.cpp:45-52`) y usa el puerto HTTPS 443 del perfil para llamadas HTTPS
  (`EnrollmentClient.cpp:16-20, 71-74`).
- El cliente MQTT usa su `deviceId` como client_id (`codigo-esp32-mosquitto.ino:449-455,
  541-547`) y obtiene el `cliente_id` desde el segundo segmento del topic desired,
  siguiendo el patrón de `parseShadowDesiredTopic` (`ShadowInterval.h:24-49`,
  `codigo-esp32-mosquitto.ino:215-223`).

## Objetivo

Que un admin pueda actualizar el firmware de un ESP32 ya instalado desde el
dashboard, sin cable USB, con verificación de integridad y recuperación
automática si el firmware nuevo no funciona.

## Alcance

- Publicar un release (binario + versión + SHA-256) en el backend.
- Disparar la actualización de un dispositivo desde la UI.
- Descarga por HTTPS validando la CA del perfil (local o producción).
- Verificación de SHA-256 y tamaño antes de activar la partición.
- Rollback automático al firmware anterior si el nuevo no queda sano.
- Reporte de resultado y versión corriendo, visible en la UI y auditado.

## Fuera de alcance (mejoras futuras)

Firma criptográfica de la imagen / secure boot, actualización masiva por
lotes, barra de progreso, reanudación de descargas, subida de binarios desde
la UI, buffer persistente en LittleFS, respaldo por batería.

## Historias de usuario

### US1 (P1) Actualizar un dispositivo desde el dashboard
Como admin, elijo un release y un dispositivo, y el equipo termina corriendo
esa versión. Criterio: tras la acción, el `fw` de las lecturas nuevas coincide
con el release y el estado queda `aplicada`.

### US2 (P1) Recuperación ante firmware defectuoso
Si el firmware nuevo crashea o no logra enrolar, conectar a MQTT y reportar,
el equipo vuelve solo a la versión anterior y reporta `failed` con motivo.

### US3 (P1) Rechazo de binarios inválidos
Hash distinto, tamaño fuera de rango, descarga cortada o versión inválida:
el equipo no cambia de partición, sigue con su firmware y reporta `failed` o
`rejected` con motivo.

### US4 (P2) Visibilidad y auditoría
La UI muestra versión corriendo, versión deseada y estado. Cada solicitud y
resultado queda en el historial.

### US5 (P2) Baja y reasignación
Al dar de baja o reasignar un dispositivo, se cancela la OTA pendiente y se
limpia el retenido, igual que el shadow del intervalo.

## Requisitos funcionales

- RF-01 El backend registra releases con versión semántica, SHA-256 y tamaño.
- RF-02 Solo un admin puede disparar una OTA, sobre dispositivos de su alcance.
- RF-03 El deseado de OTA viaja por un topic MQTT propio, retenido QoS 1.
- RF-04 El dispositivo deriva la URL de descarga de su `serverHost`; el
  mensaje MQTT no trae URL.
- RF-05 La descarga exige credenciales del dispositivo y solo se sirve si el
  dispositivo tiene esa versión como OTA pendiente.
- RF-06 El equipo verifica SHA-256 y tamaño antes de activar la partición.
- RF-07 El firmware nuevo se marca válido solo tras: WiFi, enrolamiento 200,
  MQTT conectado y reporte publicado.
- RF-08 Si no llega a ese estado en 5 minutos, reinicia y el bootloader
  vuelve a la partición anterior.
- RF-09 El equipo persiste la última versión de OTA procesada y no repite un
  deseado retenido ya procesado (evita bucles de reinicio).
- RF-10 Los reportes duplicados o de versiones viejas son idempotentes.
- RF-11 Dispositivos con firmware menor a `OTA_MIN_FIRMWARE_VERSION` figuran
  `no_soportado`.
- RF-12 Se audita solicitud, reporte y resultado.

## Requisitos no funcionales

- Sin `setInsecure()`. CA según perfil (`enroll_ca.h` / `enroll_ca.production.h`).
- Durante la descarga el heap libre no baja de 40 KB.
- Ningún secreto en logs ni en el historial.
- La NVS y la tabla de particiones no se modifican.

## Criterios de éxito

1. OTA completa desde el release seleccionado como línea base hasta 1.2.0 en un
   equipo real, en local. No usar 1.1.x como línea base hasta resolver D-C.
2. Las 5 pruebas de falla del quickstart pasan (F1 a F5).
3. Misma prueba en el perfil de producción compilado antes del deploy.

Nota de consistencia: el valor de `OTA_MIN_FIRMWARE_VERSION` debe elegirse antes de
flashear la primera línea OTA. Mientras siga abierto D-C, no se puede afirmar que
un build 1.1.9 sea compatible con OTA ni que 1.2.0 sea el mínimo.

## Decisiones abiertas (confirmar antes de implementar)

- D-A: autenticación de la descarga con `deviceId` + `deviceSecret` en headers.
  Verificar cómo valida el enrolamiento el secreto y reusar esa función.
  Recomendación: no decidir antes de comparar; propuesta técnica detallada en
  `tasks.md:T004` y `ota-api.md`. Opciones:
  1. Reutilizar el secreto de fábrica en headers.
     Pros: sin nuevo estado ni credencial derivada.
     Contras: expone más una credencial larga si se replica fuera de NVS, obliga
     a aplicar timing-safe/hash y exige tasa de aciertos y redacción total.
  2. Generar una credencial/nonce OTA derivada y expirable.
     Pros: reduce impacto de copia y permite revocación.
     Contras: agrega persistencia/código y puede dejar tokens huérfanos.
  3. Usar firma JWT corta emitida por el backend tras validar MQTT/dispositivo.
     Pros: estándar para expiración y alcance por release.
     Contras: requiere distribución segura al equipo y nueva superficie de secretos.
- D-B: ubicación del `.bin` (volumen `firmware/` montado en el backend).
  Recomendación: mantener el volumen montado `firmware/` como opción por defecto.
  Pros: simple en Compose, backup separado y sin dependencia externa.
  Contras: acopla persistencia al host/VM y exige permisos consistentes y backup.
  Alternativa: almacenamiento externo tipo object storage.
  Pros: escalabilidad y durabilidad.
  Contras: nuevas dependencias, autenticación y costos no necesarios para el alcance.
- D-C: valor de `OTA_MIN_FIRMWARE_VERSION` (primer firmware con OTA, p. ej. 1.2.0).
  Recomendación: fijarlo solo al aprobar el primer build capaz de OTA, no inferirlo
  del release objetivo. Pros de elegir una versión muy baja: permite migración
  gradual desde el primer firmware instrumentado. Contras: deja flasheables
  equipos sin capacidades probadas. Pros de elegir una versión alta como 1.2.0:
  bloqueo claro de builds viejos. Contras: bloquea equipos 1.1.x aunque puedan
  recuperar por OTA y exige una ruta de flasheo previa.
