# Contract: OTA HTTP API

Auth admin: JWT/sesión existente, alcance por cliente igual que el resto de `/api/dispositivos`.

## Publicación de releases (platform_admin)

Las rutas de esta sección se montan bajo `/api/plataforma`, que ya exige
`verificarToken` y el middleware `requirePlatformAdmin`. Solo `platform_admin`
puede usarlas; `admin` de cliente y `comun` reciben 403. No se modifica la ruta
`GET /api/firmware/releases` ni las rutas OTA de clientes.

### POST /api/plataforma/firmware/releases?version=X.Y.Z&notas=...

Header: `Content-Type: application/octet-stream`. El cuerpo es el binario bruto;
la versión es obligatoria y las notas opcionales admiten hasta 500 caracteres.
No se acepta nombre de archivo, ruta ni SHA-256 del cliente.

- El cuerpo se transmite a almacenamiento temporal con conteo incremental de
  los bytes recibidos; nunca se confía en `Content-Length` para aplicar el
  límite. Se responde 413 al recibir el byte 1.966.081 y se detiene la
  escritura; no se acumula más que 1.966.080 bytes en memoria.
- Tamaño válido: 1 a 1.966.080 bytes.
- Primer byte `0xE9` (ESP32).
- Versión `X.Y.Z` única en todos los releases, también los inactivos.
- SHA-256 calculado por el servidor sobre el archivo recibido.
- Nombre final `<version>.bin`, derivado de la versión, dentro de `FIRMWARE_DIR`,
  creado sin sobrescribir un archivo existente.
- `created_by` es el id del `platform_admin` autenticado.
- Si falla la escritura no se inserta el registro. Si falla la inserción se
  limpia el archivo final recién creado.

Respuestas:
- 201 release creado; devuelve `version`, `sizeBytes`, `sha256` (solo los
  primeros 12 caracteres), `notes`, `active`, `createdAt` y `createdBy`
  (username del autor).
- 400 tipo de contenido, notas, versión, magic byte o tamaño cero inválidos.
- 401 sin sesión válida.
- 403 rol no autorizado.
- 409 versión ya registrada o archivo destino ya existente.
- 413 cuerpo mayor al límite.
- 429 límite por usuario excedido: 5 intentos por 15 minutos, incluyendo 400 y
  409. Respuesta genérica.
- 500 error de almacenamiento o base de datos; mensaje genérico.

La auditoría registra versión, tamaño y actor; nunca el binario ni el SHA-256
completo. Se reutiliza la validación/registro compartidos con
`scripts/register-firmware.js`; el endpoint no recibe datos de integridad del
cliente.

### GET /api/plataforma/firmware/releases

Devuelve releases activos e inactivos, ordenados por versión SemVer descendente:
`[{ version, sizeBytes, sha256, notes, active, createdAt, createdBy }]`.
`sha256` contiene únicamente los primeros 12 caracteres y `createdBy` es el
username del autor.

### PATCH /api/plataforma/firmware/releases/:version

Body: `{ "active": false }` para desactivar o `{ "active": true }` para reactivar.
- 200 `{ "version": "X.Y.Z", "active": false }` o
  `{ "version": "X.Y.Z", "active": true }`; repetir el estado actual es
  idempotente.
- 400 si el body no contiene exactamente un booleano `active`.
- 401 sin sesión válida.
- 403 rol no autorizado.
- 404 versión inexistente.
- 409 si uno o más dispositivos asociados tienen estado derivado `pendiente`,
  `descargando` o `sin_respuesta`. El body es
  `{ "error": "No se puede desactivar mientras haya OTAs en curso", "dispositivosAfectados": n }`,
  donde `n` cuenta dispositivos distintos. Este conflicto aplica al solicitar
  `active: false`; no se desactiva el release ni se modifican claim, descarga o
  retained.

Para `active: false`, la fila del release se bloquea con `SELECT ... FOR UPDATE`;
el conteo de dispositivos distintos y la actualización de `active=false` ocurren
en la misma transacción. Si el conteo es cero, se desactiva y conserva el registro
y el archivo. La ruta existente de solicitud de cliente rechaza releases
inactivos y `GET /api/firmware/releases` para admins de cliente los omite; el GET
de plataforma sigue mostrando inactivos con `active=false`. `active: true`
reactiva el release, que vuelve a aparecer en el catálogo de clientes.

El bloqueo serializa las operaciones de desactivación sobre esa fila, pero no
coordina con `POST /api/dispositivos/:codigo/ota`, que no toma el mismo bloqueo.
Queda aceptada la ventana en la que un POST concurrente puede validar el release
como activo antes de la desactivación y asignar una OTA después del conteo; no se
cambia T024 en este tramo. Publicación, desactivación y reactivación se auditan,
sin registrar el binario ni el SHA-256 completo.

## GET /api/firmware/releases (admin)
Lista releases activos: `[{ version, sha256, sizeBytes, notes, createdAt }]`.

## POST /api/dispositivos/:codigo/ota (admin)
Body: `{ "firmware": "1.2.0" }`
- 202 `{ version, firmware, estado: "pendiente" }`
- 400 cuerpo inválido
- 404 dispositivo o release inexistente / inactivo
- 409 hay una OTA en curso, o el dispositivo ya corre esa versión
- 422 firmware del dispositivo menor a `OTA_MIN_FIRMWARE_VERSION` o versión
  corriendo desconocida (no se puede confirmar que cumpla el mínimo)
Una OTA está en curso mientras su estado derivado sea `pendiente`, `descargando`
o `sin_respuesta`; tras `aplicada` o `fallida` se puede solicitar otra. Una nueva
solicitud reemplaza el deseado y limpia el reporte y ticket anteriores, pero
conserva el historial.
Efecto: incrementa `desired_version`, guarda, audita, publica el retenido.

## GET /api/dispositivos/:codigo/ota (admin)
`{ estado, firmwareCorriendo, deseado:{firmware,version}, reportado:{result,reason,at} }`

## DELETE /api/dispositivos/:codigo/ota (admin)
Cancela una OTA `pendiente` o `sin_respuesta`. Una OTA en `descargando` cuyo
último reporte tiene más de `2 × no_response_timeout_seconds` de antigüedad se
trata como `sin_respuesta` y también se puede cancelar.
- 200 `{ "estado": "sin_ota" }` cuando la cancelación y la limpieza del retained
  terminan correctamente.
- Si la cancelación ya quedó confirmada en la base pero falla el publish del
  payload vacío retenido, responde igualmente 200:
  `{ "estado": "sin_ota", "advertencia": "OTA cancelada, pero falló la limpieza del mensaje retenido en el broker" }`.
  No se reintenta automáticamente. Claim devuelve 403 y la descarga de un ticket
  invalidado devuelve 401, aunque el retained huérfano permanezca en el broker.
- 404 si no hay OTA
- 409 si está `descargando` (con reporte reciente), `aplicada` o `fallida`
Al cancelar, limpia el retenido y audita.

## POST /api/firmware/:firmware/claim (dispositivo)
Headers: `X-Device-Id`, `X-Device-Secret`.
- `deviceId` debe identificar un dispositivo reclamado y activo.
- `deviceSecret` se convierte a SHA-256 y se compara con
  `dispositivos_fabrica.factory_secret_hash` usando comparación en tiempo constante.
- La comparación reutiliza el patrón de `enrolamiento.service.js`; `enrolled_at`
  solo evita el re-enrolamiento y no invalida el secreto de fábrica.
- Si `enrolled_at` es nulo, el dispositivo aún no terminó su enrolamiento y la
  autenticación falla con el mismo `401` genérico.
- Ante secreto incorrecto, dispositivo inexistente, no reclamado, inactivo o
  cualquier otro fallo de autenticación se devuelve el mismo `401` genérico.
- Los intentos se cuentan con ventanas deslizantes por IP y por el par IP +
  `deviceId`. El backoff creciente se aplica de forma independiente a cada clave
  que excede su límite, sin bloqueo permanente: el tercero que conoce el ID no
  puede bloquear al equipo legítimo desde otra IP. El límite por IP es compartido
  por solicitudes que salen de esa IP; no existe un bloqueo global que afecte a
  dispositivos desde otras IP.
- Incluso si el `deviceId` no existe o el dispositivo no está reclamado/activo,
  el backend calcula el SHA-256 recibido y compara siempre con un hash fijo de
  longitud igual mediante comparación en tiempo constante. Las respuestas fallidas
  conservan tiempos similares mediante una demora mínima común y no revelan si el
  dispositivo existe. El backoff acelera la reducción de intentos, no cambia el
  cuerpo del mismo `401` genérico.
- La respuesta es `200 { "token": "<64 caracteres hexadecimales>", "expiresAt": "<ISO 8601>" }`.
  El token solo aparece en esta respuesta y vence 10 minutos después de la reclamación.
- Cada reclamación válida invalida el ticket anterior y emite uno nuevo mientras la
  OTA esté pendiente o descargando y ninguna descarga haya llegado a su fin. Esto
  permite reclamar de nuevo si el equipo se reinicia entre el claim y la descarga;
  el límite de intentos evita abusar de la renovación.
- Si el dispositivo se autenticó correctamente pero `:firmware` no coincide con la
  OTA deseada vigente, o no tiene una OTA reclamable (`pendiente` o `descargando`),
  se devuelve `403`, igual que en la descarga. La autenticación fallida devuelve
  el `401` genérico.
- El secreto y el token no se incluyen en logs, auditoría ni respuestas posteriores.
- Límite de intentos en ventanas deslizantes de 15 minutos, sin clave solo por
  `deviceId`: autenticaciones fallidas, máximo 10 por IP y 5 por IP + `deviceId`;
  reclamaciones válidas, máximo 30 por IP y 6 por IP + `deviceId`. Los dos tipos
  de contador son independientes. Una respuesta 403 por estado OTA no incrementa
  ninguno.
- Al exceder un límite de fallos, se bloquea esa clave por 1, 5, 15 y luego 60
  minutos (tope). El nivel vuelve a cero tras 24 horas sin bloqueos. Durante un
  bloqueo se responde 429 con cuerpo genérico y `Retry-After`, sin contar ni
  extender el bloqueo. Superar el límite de reclamaciones válidas da 429 hasta
  que venza una entrada de la ventana, sin backoff.
- Los contadores son en memoria: se pierden al reiniciar y no se comparten entre
  procesos/instancias. Se limpian periódicamente con un intervalo no referenciado
  (`unref`) iniciado solo al arrancar el backend.
- `sin_respuesta` no permite reclamar: el estado debe ser `pendiente` o
  `descargando`. El equipo que vuelve tras silencio recibe el retained, publica
  un reporte MQTT vigente que actualiza `reported_at` y puede volver a reclamar
  cuando el estado derivado sea `pendiente` o `descargando`.

## GET /api/firmware/:firmware/download (dispositivo)
Header: `X-OTA-Token`.
- El token fue generado con al menos 32 bytes aleatorios.
- El backend compara su SHA-256 en tiempo constante, verifica `expires_at`,
  `used_at` y el firmware pendiente.
- 200 `application/octet-stream`, `Content-Length`, `X-Firmware-Sha256`
- 401 token ausente, inválido o vencido; se usa el mismo error genérico
- 403 el dispositivo no tiene ese firmware como OTA pendiente/descargando
- 500 si el archivo falta o la ruta del release sale de `FIRMWARE_DIR`; respuesta
  genérica sin revelar la ruta
Orden de validación: comprobar primero el token (fallo `401`) y después que el
firmware siga pendiente para ese dispositivo (fallo `403`).
Sin soporte de `Range`. Los secretos no se registran en logs.
La ruta del release se resuelve desde `FIRMWARE_DIR` y debe permanecer dentro de
ese directorio. Un token válido se marca usado atómicamente antes de iniciar el
stream; si el cliente corta la descarga, debe reclamar otro. Solo una descarga
simultánea puede consumirlo.
Una cancelación limpia el hash del ticket: una descarga posterior con el token
previamente emitido devuelve `401` genérico antes de consultar el estado OTA.
Una descarga que ya pasó la validación y comenzó el stream no se interrumpe por
una cancelación concurrente.

## Decisión D-A cerrada

El token se genera con `crypto.randomBytes` en cada reclamación válida, se
conserva solo como hash SHA-256 y se entrega fuera de MQTT en la respuesta de esa
reclamación. No se usa el secreto de fábrica para firmar, persistir ni transportar
el token. Sí se usa una vez por reclamación, para validar la identidad del
dispositivo contra `dispositivos_fabrica.factory_secret_hash`. El primer uso
válido del token marca `used_at`; una repetición es rechazada aunque el contenido
siga disponible en disco.
