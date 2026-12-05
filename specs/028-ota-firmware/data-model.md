# Data Model: OTA

## `firmware_release`

| Field | Type | Rules |
|---|---|---|
| id | BIGINT PK | |
| version | VARCHAR | Semver `X.Y.Z`, único |
| sha256 | CHAR(64) | Hex minúscula |
| size_bytes | INTEGER | 0 < size ≤ 1966080 |
| file_path | VARCHAR | Relativo a `FIRMWARE_DIR` |
| notes | TEXT nullable | |
| created_at | TIMESTAMPTZ | |
| created_by | INTEGER nullable | null si se registró por script |
| active | BOOLEAN | false retira el release sin borrarlo |

La publicación web establece `created_by` al usuario `platform_admin`; los
registros creados por `scripts/register-firmware.js` conservan `created_by = NULL`.
No se requieren columnas ni índices nuevos para la publicación.

## `device_ota`

Fila única por dispositivo.

| Field | Type | Rules |
|---|---|---|
| dispositivo_codigo | VARCHAR FK | Único |
| desired_release_id | BIGINT FK nullable | Null si no hay OTA pendiente |
| desired_version | BIGINT | Contador propio de OTA, incrementa por solicitud |
| desired_updated_at | TIMESTAMPTZ | |
| desired_updated_by | INTEGER nullable | Usuario admin |
| reported_firmware | VARCHAR nullable | Versión que el equipo dice correr |
| reported_result | VARCHAR nullable | `downloading`, `applied`, `rejected`, `failed` |
| reported_version | BIGINT nullable | |
| reported_reason | VARCHAR nullable | Motivo no sensible |
| reported_at | TIMESTAMPTZ nullable | |
| no_response_timeout_seconds | INTEGER | 300 por defecto (`OTA_NO_RESPONSE_TIMEOUT_SECONDS`) |
| download_token_hash | CHAR(64) nullable | SHA-256 del token aleatorio; nunca el token claro |
| download_token_expires_at | TIMESTAMPTZ nullable | Expiración del ticket vigente |
| download_token_used_at | TIMESTAMPTZ nullable | Marca el primer uso válido de descarga |

## `device_ota_history`

Append-only. Mismos campos que `device_shadow_history`, con `firmware`
(versión asociada) en lugar de `previous_value`/`new_value`.
`result`: `requested`, `downloading`, `applied`, `rejected`, `failed`, `cancelled`.

## Derivación de estado (no se persiste)

- `no_soportado`: firmware corriendo menor a `OTA_MIN_FIRMWARE_VERSION`.
- `sin_ota`: `desired_release_id` nulo, sin deseado pendiente.
- `pendiente`: deseado sin reporte, antes del timeout.
- `descargando`: último reporte `downloading` de la versión vigente.
- `aplicada`: `applied` de la versión vigente y `reported_firmware` = release deseado.
- `fallida`: `failed` o `rejected` de la versión vigente.
- `sin_respuesta`: pendiente, dispositivo online y timeout vencido.

Al recibir un resultado terminal solo se limpia el mensaje retenido MQTT;
`desired_release_id` se conserva para derivar el estado. La OTA deja de estar en
curso por el resultado terminal.

## Migración

`023_device_ota.sql`, con `IF NOT EXISTS`, sin tocar `dispositivos` ni
`device_shadow`. Está libre: el máximo actual es `022_device_shadow.sql` y no
existe una migración 023 previa. Existe `specs/026-seccion-clientes-platform/`,
pero 028 no depende de ella ni necesita una migración 026. Rollback: detener
publicaciones OTA, quitar ACL de `ota/*`, borrar tablas solo después de backup.

## Ciclo de vida

Baja o reasignación: en una transacción, limpiar `desired_release_id`, registrar
`cancelled` en el historial y publicar payload vacío retenido en
`ota/desired`. El historial se conserva.

La desactivación de un release es distinta de la baja: se rechaza con 409
mientras algún dispositivo asociado tenga estado derivado `pendiente`,
`descargando` o `sin_respuesta`; la respuesta incluye la cantidad de dispositivos
distintos y no cambia el release, claim, descarga ni retained. Cuando no hay
dispositivos afectados, se conserva el registro y el archivo, y el release deja
de aparecer en el catálogo de clientes. Un `platform_admin` puede reactivarlo
con `active = true`, devolviéndolo al catálogo de clientes; ambos cambios de
estado se auditan.

La comprobación/conteo y la desactivación se realizan en una transacción que
bloquea la fila de `firmware_release` mediante `SELECT ... FOR UPDATE`. Este
bloqueo no es compartido por `POST /api/dispositivos/:codigo/ota`; queda una
ventana residual aceptada para una solicitud concurrente que valide antes del
cambio de `active` y asigne la OTA después del conteo. T024 no se modifica.
