# Data Model: Device Shadow

## `device_shadow`

Fila única por dispositivo.

| Field | Type | Rules |
|---|---|---|
| dispositivo_codigo | VARCHAR FK | Único; soft-delete no elimina historial |
| desired_key | VARCHAR | Inicialmente `measurement_interval` |
| desired_value | INTEGER | 10-3600 |
| desired_version | BIGINT | Incrementa por cambio válido |
| desired_updated_at | TIMESTAMPTZ | Fecha del último cambio |
| desired_updated_by | INTEGER nullable | Usuario admin; null para migración/backfill |
| reported_value | INTEGER nullable | Último valor aplicado |
| reported_version | BIGINT nullable | Versión aplicada |
| reported_at | TIMESTAMPTZ nullable | Último reporte válido |
| rejection_reason | VARCHAR nullable | Motivo del último rechazo |
| rejection_at | TIMESTAMPTZ nullable | Fecha del rechazo |
| no_response_timeout_seconds | INTEGER | 60 por defecto, configurable |

## `device_shadow_history`

Historial append-only de cambios y reportes.

| Field | Type | Rules |
|---|---|---|
| id | BIGINT | Primary key |
| dispositivo_codigo | VARCHAR FK | Cliente derivado del dispositivo |
| cliente_id | BIGINT FK | Snapshot de pertenencia al cambiar |
| actor_type | VARCHAR | `usuario`, `dispositivo` o `sistema` |
| actor_id | VARCHAR nullable | Usuario o identidad MQTT |
| desired_version | BIGINT | Versión asociada |
| previous_value | INTEGER nullable | Valor deseado anterior |
| new_value | INTEGER nullable | Valor deseado nuevo/rechazado |
| result | VARCHAR | `accepted`, `rejected`, `reported`, `synced` |
| reason | TEXT nullable | Motivo no sensible |
| created_at | TIMESTAMPTZ | Ordenable y auditable |

## State derivation

El estado no se persiste como autoridad única:

- `no_soportado`: firmware menor a la mínima o nunca reportó shadow después de
  conectarse.
- `rechazado`: el último resultado vigente es rechazo.
- `sin_respuesta`: desired pendiente, dispositivo online y timeout vencido.
- `pendiente`: desired pendiente antes del timeout.
- `sincronizado`: reported_version y reported_value coinciden con desired.

## Migration and rollback

`022_device_shadow.sql` crea tablas e índices con `IF NOT EXISTS`, clave única por
dispositivo y clave, y FKs soft-safe.

Rollback seguro:

1. Detener publicaciones desired.
2. Quitar ACL de shadow.
3. Eliminar índices/tablas de historial y shadow solo después de backup.

No se modifica la tabla `dispositivos` ni se eliminan lecturas existentes.

## Lifecycle on reassignment/deactivation

When a device is deactivated or moved to a no-owner state:

1. Atomically clear `device_shadow` for the old client.
2. Publish an empty retained payload to the device desired topic.
3. Preserve `device_shadow_history` as immutable audit trail.
4. Remove ACL applicability from shadow topics if the device is removed, while
   preserving existing reading publication ACL until fully revoked.

The next claim or reassignment must create a new shadow snapshot rather than
copying the old desired/reported values. Tests must prove the old configuration
is absent and no new client receives it.
