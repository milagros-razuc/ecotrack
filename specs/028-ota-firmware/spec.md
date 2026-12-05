# Spec 028: Actualización OTA del firmware

Estado: Draft · Fecha: 2026-11-21 · Compromiso: diciembre 2026 (proyecto final)
Depende de: 025 (device shadow del intervalo), 014 (enrolamiento).

Base técnica verificada en el repositorio:
- La última migración existente es `022_device_shadow.sql`; por lo tanto `023_device_ota.sql` está libre.
- Existe el paquete `specs/026-seccion-clientes-platform/`, confirmado, pero 028 no depende
  de él ni modifica su spec. Corrige el dato anterior: no hay ausencia de 026.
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
automática si el firmware nuevo no funciona. Un `platform_admin` administra el
catálogo global de releases desde el panel de plataforma; los admins de cliente
solo pueden solicitar OTA para sus dispositivos.

## Alcance

- Publicar un release (binario + versión + SHA-256) en el backend.
- Permitir a `platform_admin` publicar, consultar y desactivar releases desde
  el panel de plataforma.
- Disparar la actualización de un dispositivo desde la UI.
- Descarga por HTTPS validando la CA del perfil (local o producción).
- Verificación de SHA-256 y tamaño antes de activar la partición.
- Rollback automático al firmware anterior si el nuevo no queda sano.
- Reporte de resultado y versión corriendo, visible en la UI y auditado.

## Fuera de alcance (mejoras futuras)

Firma criptográfica de la imagen / secure boot, actualización masiva por
lotes, barra de progreso, reanudación de descargas, subida de binarios desde
los paneles de cliente, buffer persistente en LittleFS, respaldo por batería.
La publicación web queda reservada al panel de plataforma.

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

### US6 (P1) Administrar y reactivar releases desde el panel de plataforma
Como `platform_admin`, quiero publicar, consultar, desactivar y reactivar
releases para administrar de forma centralizada qué versiones pueden elegir los
clientes.
La publicación requiere confirmar la versión, el tamaño del binario y que el
firmware se ejecutará en los dispositivos de todos los clientes. Criterio: un
release publicado aparece en el catálogo global. La desactivación devuelve 409
con la cantidad de dispositivos afectados mientras haya alguna OTA en curso;
cuando no quedan dispositivos afectados, deja de ofrecerse a los clientes.

## Requisitos funcionales

- RF-01 El backend registra releases con versión semántica, SHA-256 y tamaño.
- RF-02 Solo un admin puede disparar una OTA, sobre dispositivos de su alcance.
- RF-03 El deseado de OTA viaja por un topic MQTT propio, retenido QoS 1.
- RF-04 El dispositivo deriva la URL de descarga de su `serverHost`; el
  mensaje MQTT no trae URL.
- RF-05 La descarga exige credenciales del dispositivo y solo se sirve si el
  dispositivo tiene esa versión como OTA pendiente.
- RF-05bis La descarga usa un token derivado, aleatorio, expirable y de un solo
  uso; el backend guarda solo su SHA-256, fecha de expiración y uso.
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
- RF-13 Solo `platform_admin` puede publicar, listar, desactivar y reactivar
  releases. Los roles `admin` de cliente y `comun` reciben 403; el backend es la
  autoridad.
- RF-14 La publicación recibe el binario como `application/octet-stream` y la
  versión y notas como query parameters. Las notas son opcionales, con un máximo
  de 500 caracteres.
- RF-15 La publicación valida versión `X.Y.Z` única, magic byte ESP32 `0xE9` y
  tamaño entre 1 y 1.966.080 bytes. El SHA-256 se calcula en el servidor; nunca
  se acepta del cliente. El límite se aplica contando los bytes realmente
  recibidos, sin confiar en `Content-Length`: al recibir el primer byte que lo
  exceda se rechaza con 413, sin acumular más que el límite en memoria.
- RF-16 El nombre del archivo se deriva de la versión y se crea de forma
  exclusiva dentro de `FIRMWARE_DIR`. No se sobrescriben archivos ni se usa el
  nombre enviado por el cliente. Si falla la escritura no se inserta el release;
  si falla la inserción se elimina el archivo recién escrito.
- RF-17 `platform_admin` puede consultar releases activos e inactivos, con
  versión, tamaño, los primeros 12 caracteres del SHA-256, notas, estado,
  fecha y autor. El endpoint de clientes existente continúa devolviendo solo
  releases activos.
- RF-18 `PATCH active:false` desactiva un release solo si ningún dispositivo
  tiene ese release en estado derivado `pendiente`, `descargando` o
  `sin_respuesta`. La comprobación y el conteo de dispositivos distintos y la
  actualización de `active=false` se realizan en una misma transacción, con
  bloqueo `SELECT ... FOR UPDATE` de la fila del release. Si hay dispositivos
  afectados, devuelve 409 con el conteo y deja el release sin cambios, sin
  modificar claim, descarga o retained. Devuelve 404 si la versión no existe y
  conserva el registro y el archivo. Si no hay dispositivos afectados, desactiva
  el release; este deja de aparecer en el catálogo de admins de cliente y sigue
  visible como inactivo en el panel de plataforma.
- RF-19 La publicación, desactivación y reactivación se auditan con acción,
  versión, tamaño y autor, sin guardar el binario ni el SHA-256 completo.
- RF-20 La publicación aplica un límite de intentos por usuario de plataforma,
  siguiendo la política de alta de clientes: máximo 5 intentos por 15 minutos,
  incluyendo solicitudes que terminan en validación 400 o conflicto 409.
- RF-21 El panel de plataforma permite publicar un `.bin`, desactivar y reactivar
  releases. La publicación requiere confirmación reforzada mostrando versión,
  tamaño y advertencia de alcance a todos los clientes; el operador debe escribir
  la versión para confirmar. La validación local de extensión, tamaño y magic
  byte es informativa y no sustituye la validación del backend.
- RF-22 El SHA-256 calculado en el servidor permite detectar corrupción, pero no
  autentica una publicación maliciosa. El único control sobre quién publica es
  la cuenta `platform_admin`; la firma de imágenes queda fuera de alcance. La
  verificación de integridad ocurre en el ESP32 antes de activar la partición;
  el backend no verifica el SHA-256 en el camino de descarga.

## Requisitos no funcionales

- Sin `setInsecure()`. CA según perfil (`enroll_ca.h` / `enroll_ca.production.h`).
- Durante la descarga el heap libre no baja de 40 KB.
- Ningún secreto en logs ni en el historial.
- La NVS y la tabla de particiones no se modifican.

## Criterios de éxito

1. OTA completa desde 1.2.0 hasta un release posterior en un equipo real, en local.
   Los equipos en 1.1.0 no tienen receptor OTA y deben recibir su primera actualización
   por USB.
2. Las 6 pruebas de falla del quickstart pasan (F1 a F6).
3. Misma prueba en el perfil de producción compilado antes del deploy.
4. `platform_admin` puede publicar, desactivar y reactivar releases desde la web.
   La desactivación solo se completa cuando no hay OTAs en curso para ese release;
   entonces deja de estar disponible para admins de cliente.

## Decisiones cerradas

- D-A: el backend genera, en cada reclamación válida, un token aleatorio de al menos 32 bytes
  con `crypto.randomBytes`, guarda solo `SHA-256(token)`, `expires_at` y `used_at`,
  y valida la descarga con comparación en tiempo constante. El token no viaja en el
  desired retenido.
  Para reclamarlo se comparan tres mecanismos:
  1. `deviceId + deviceSecret` de fábrica, calculando SHA-256 del secreto y usando
     `timingSafeEqual` contra `dispositivos_fabrica.factory_secret_hash`.
     Pros: reutiliza NVS/base existentes y no cambia el flujo de enrolamiento.
     Contras: el secreto de fábrica pasa a proteger una operación repetida y hay que
     limitar intentos, redactar credenciales y mantener la NVS sin cambios.
  2. Credencial nueva emitida durante el enrolamiento.
     Pros: separa la credencial OTA del secreto de fábrica y permite revocación.
     Contras: modifica el enrolamiento, la respuesta persistida y el perfil de NVS,
     exige una migración o versión de configuración y añade rotación/recuperación.
  3. JWT corto emitido por la autenticación vigente.
     Pros: no agrega un secreto nuevo permanente al dispositivo y permite expiración.
     Contras: el backend todavía debe emitir la credencial, el firmware necesita
     guardar o renovar el JWT y la solución añade una dependencia/estado propio.
  Se recomienda (1): reutilizar el secreto de fábrica en cada reclamación OTA,
  con límites deslizantes por IP y por el par IP + `deviceId`, backoff creciente
  sin bloqueo duro y error genérico ante cualquier fallo. Un tercero que conozca
  un `deviceId` no debe bloquear al equipo legítimo: el contador del dispositivo
  puede aplicarse solo al par IP + `deviceId`, mientras el contador de IP también
  limita el origen, sin cerrar a todos los dispositivos por una sola IP.
  Ante dispositivo inexistente o no reclamado se ejecuta una comparación contra
  un hash fijo de longitud idéntica antes de responder; así los resultados fallidos
  conservan tiempos similares y no permiten enumerar dispositivos.
  `enrolled_at` solo impide volver a enrolar; no invalida el secreto de fábrica,
  que sigue disponible en NVS y su hash sigue en la base. No se usa una credencial
  nueva ni se modifica el enrolamiento validado. El secreto y el token nunca se
  registran en logs, auditoría ni respuestas.

Riesgo aceptado: el secreto de fábrica viajará en cada reclamación OTA por HTTPS
con la CA fijada del perfil local o de producción. La contraseña sigue siendo un
secreto con valor de fábrica, por lo que una captura del canal solo sería posible
ante compromiso de claves o perfil; no se persiste ni se registra. Mitigación
futura: emitir una credencial exclusiva por dispositivo durante el enrolamiento,
rotarla o revocarla sin cambiar el secreto de fábrica y usarla solo para el claim.
- D-B: los `.bin` viven fuera de git y fuera de la imagen, en un volumen local
  `firmware/` montado en el contenedor backend. El equipo usa solo el endpoint
  HTTP, por lo que un cambio posterior a otro almacenamiento no cambia el firmware.
  En Azure, el directorio debe estar respaldado y restaurado junto con los metadatos;
  la copia debe cubrir el volumen o disco montado y verificarse con una restauración.
- D-C: `OTA_MIN_FIRMWARE_VERSION = "1.2.0"`. Es la primera versión que incluye el
  receptor OTA. Un equipo en 1.1.0 queda fuera de OTA y recibe por USB antes de
  poder ser actualizado remotamente.
- D-D: la desactivación se rechaza con 409 y la cantidad de dispositivos
  afectados mientras exista al menos un dispositivo asociado en estado derivado
  `pendiente`, `descargando` o `sin_respuesta`. Si no hay dispositivos en esos
  estados, el release se desactiva y deja de ofrecerse a los admins de cliente;
  el panel de plataforma conserva la fila inactiva. El registro y el archivo se
  conservan; no se modifican claim, descarga ni retained.
- D-E: las notas de publicación admiten hasta 500 caracteres. El límite de
  publicación es de 5 intentos por usuario cada 15 minutos, siguiendo los valores
  predeterminados del limitador de alta de clientes.
- D-F: `PATCH active=true` permite reactivar un release desactivado. La operación
  es idempotente y vuelve a ofrecer el release a los admins de cliente.
- D-G: el conteo de dispositivos afectados y el cambio de `active` ocurren en
  una misma transacción con bloqueo `SELECT ... FOR UPDATE` de la fila del
  release. `POST /api/dispositivos/:codigo/ota` no toma ese bloqueo, por lo que
  queda aceptada la ventana en la que un POST puede validar el release activo
  antes de la desactivación y asignar la OTA después del conteo. No se modifica
  T024 para cerrar esta ventana en este tramo. Si la carrera ocurre, la OTA
  asignada en esa ventana se completa con normalidad, porque claim y descarga no
  consultan `firmware_release.active`.

## Publicación desde el panel de plataforma

Las rutas nuevas viven bajo `/api/plataforma/firmware/releases` y heredan
`verificarToken` y el middleware exclusivo de `platform_admin` del montaje de
plataforma. El `created_by` del release es el id del usuario autenticado. No se
modifica el endpoint `GET /api/firmware/releases` ni las rutas OTA de cliente.

El backend transmite el binario a un archivo temporal con conteo de bytes y
memoria acotada, valida magic byte, tamaño y versión, calcula SHA-256 y crea el
archivo final `<version>.bin` sin sobrescritura dentro de `FIRMWARE_DIR`. La
persistencia del archivo y del registro se coordina para limpiar el archivo si
falla la inserción. La lógica común de validación y registro se comparte con
`scripts/register-firmware.js`; el script conserva su comportamiento actual.

El volumen local de `FIRMWARE_DIR` pasa de solo lectura a lectura/escritura para
permitir la publicación. Esto aumenta el impacto potencial de un compromiso del
backend o de un `platform_admin`, porque el binario se ejecutará en dispositivos
de todos los clientes. Mitigaciones: solo crear archivos nuevos, nombres
derivados de versiones validadas, roles y rate limit, confirmación reforzada,
auditoría de actor/versión/tamaño y verificación del SHA-256 por el dispositivo
antes de activar la partición. El hash no autentica el origen del firmware y el
backend no lo verifica durante la descarga. El único control de quién puede
subirlo es la cuenta `platform_admin`; la firma de imágenes sigue fuera de
alcance. La configuración de producción permanece fuera de alcance y T033
sigue pendiente.

Decisiones de implementación T025:
- El claim se permite solo en estado derivado `pendiente` o `descargando`.
  `sin_respuesta`, `aplicada`, `fallida` y `sin_ota` devuelven 403 tras autenticar.
  La recuperación de `sin_respuesta` depende de un reporte MQTT vigente que
  actualice `reported_at` y devuelva el estado a `pendiente` o `descargando`.
- Un dispositivo con `enrolled_at` nulo no terminó el enrolamiento y no puede
  reclamar OTA; falla con el mismo 401 genérico. El secreto de fábrica se valida
  en cada claim usando SHA-256 y comparación en tiempo constante; nunca se vuelve
  a ejecutar el enrolamiento.
- Límite de claim en memoria: ventana deslizante de 15 minutos; fallos 10/IP y
  5/IP+deviceId; claims válidos 30/IP y 6/IP+deviceId. Los contadores son
  independientes y no existe contador solo por deviceId. El backoff por clave
  ante fallos es 1, 5, 15 y 60 minutos como máximo; el nivel se reinicia tras
  24 horas sin bloqueos. Los intentos bloqueados no cuentan ni extienden el
  bloqueo; el 429 es genérico e incluye `Retry-After`.
- Limitación aceptada: los contadores viven en memoria, se pierden al reiniciar
  y no se comparten entre instancias del backend.
- Una descarga posterior a cancelación con el ticket previo devuelve 401: la
  cancelación borra el hash, por lo que no se puede validar el token antes de
  evaluar el estado OTA. El contrato de token inválido/ausente (401) y el orden
  de validación tienen precedencia sobre un 403 de OTA cancelada. Una descarga
  que ya empezó no se interrumpe por una cancelación concurrente.
