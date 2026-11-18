# Contract: Device Shadow REST

## GET `/api/dispositivos/:codigo/shadow`

Visible para `admin`, `comun` y `platform_admin` con acceso al cliente:

```json
{
  "device": "TEST-A",
  "desired": { "key": "measurement_interval", "value": 30, "version": 3 },
  "reported": { "value": 30, "version": 3, "reportedAt": "2026-11-18T20:00:00Z" },
  "syncState": "sincronizado",
  "firmware": { "version": "1.2.0", "reportedAt": "2026-11-18T20:00:00Z" },
  "noResponseTimeoutSeconds": 60
}
```

## PATCH/PUT `/api/dispositivos/:codigo/shadow/measurement_interval`

Solo `admin` del mismo cliente y `platform_admin`.

Request:

```json
{
  "value": 30
}
```

Success:

```json
{
  "desired": { "key": "measurement_interval", "value": 30, "version": 4 },
  "syncState": "pendiente"
}
```

Validation:

- `value` debe ser entero entre 10 y 3600.
- No debe estar asociado desde el cuerpo `cliente_id`.
- Concurrencia: el último cambio válido aplica y aumenta `desired_version`.

Failures:

- 400 para valor no entero o fuera de rango.
- 404 indistinguible para dispositivo inexistente o ajeno a un `admin`.
- 403 si el rol no puede modificar.

## GET `/api/dispositivos/:codigo/shadow/history`

Lista cambios de valor con autor, fecha, valores anterior/nuevo y resultado.
