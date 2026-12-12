# Contrato: credenciales MCP personales

**Estado**: implementado para T001–T003, T025 y T030
**Autenticación de gestión**: sesión web existente, en el formato actual del header `Authorization` (JWT sin cambiar el esquema de sesión).
**Autenticación MCP**: independiente; `Authorization: Bearer <secreto-mcp>`.
**Autorización de gestión**: solo una persona con rol actual `admin` puede gestionar sus propias credenciales. `comun` y `platform_admin` reciben `403`.

## Rutas

### `POST /api/me/mcp-credentials`

Crea una credencial propia para el admin autenticado.
Se rechaza con `403` si el usuario tiene pendiente un cambio obligatorio de
contraseña. La creación y su evento de auditoría se confirman en una sola
transacción; si la auditoría falla, se revierte la creación y no se revela el
secreto.
El body es estricto:

```json
{ "nombre": "Claude personal", "dias_vigencia": 30 }
```

`nombre` debe ser una cadena recortada de 1 a 100 caracteres.
`dias_vigencia` es opcional, acepta únicamente `30`, `90` o `180` y usa `90`
si se omite. No acepta `cliente_id`, otro usuario ni otros campos. El backend
resuelve usuario, rol y cliente desde la base. Se permiten como máximo dos
credenciales no revocadas y no vencidas por persona.

Respuesta `201`:

```json
{
  "id": 17,
  "nombre": "Claude personal",
  "prefijo": "mcp_01234567",
  "creado_en": "2026-12-08T12:00:00.000Z",
  "vence_en": "2027-03-08T12:00:00.000Z",
  "secreto": "mcp_<64 caracteres hexadecimales>"
}
```

El secreto completo solo aparece en esta respuesta, que lleva
`Cache-Control: no-store`. En PostgreSQL se almacena únicamente su hash SHA-256
y el prefijo identificador. No se registra el secreto ni su hash en auditoría.

### `GET /api/me/mcp-credentials`

Lista únicamente las credenciales del admin autenticado. Cada fila contiene
`id`, `nombre`, `cliente` (nombre del cliente vigente, solo informativo),
`prefijo`, `creado_en`, `vence_en`, `revocada_en`, `ultimo_uso` y `activa`.
Nunca incluye el secreto ni su hash. La respuesta lleva `Cache-Control: no-store`.

### `DELETE /api/me/mcp-credentials/:id`

Revoca únicamente la credencial perteneciente a la persona autenticada.
Devuelve `204` al revocar o si ya estaba revocada, y `404` para IDs ajenos o
inexistentes. Una revocación efectiva y su auditoría se confirman en una sola
transacción. Si la auditoría falla, se revierte la revocación y no se devuelve
`204`. El siguiente intento de autenticación con una credencial revocada se
rechaza.

## Ciclo de vida y autorización

- Todo cambio o restablecimiento de contraseña, sin importar la ruta que lo
  origine, revoca las credenciales MCP activas de esa persona dentro de la
  misma transacción y con auditoría. Un fallo de auditoría revierte el cambio
  de contraseña y las revocaciones.
- No se permite crear credenciales si la persona tiene `must_change_password`
  pendiente.
- Cambiar el rol no revoca la credencial; MCP vuelve a resolver el rol vigente
  en cada solicitud. `platform_admin` continúa rechazado.
- La autenticación MCP rechaza a una persona cuyo cliente vigente tenga
  `activo = false`. Esto no cambia el login ni la autorización web.
- La autorización usa el `cliente_id` actual de `usuarios`; no exige que
  coincida con el `cliente_id` histórico guardado en la credencial.

## Errores

- `401`: sesión web ausente, inválida o vencida.
- `400`: body inválido, campo desconocido o nombre fuera de límites.
- `403`: rol distinto de `admin`, incluidos `comun` y `platform_admin`.
- `400`: `dias_vigencia` no es un entero de `30`, `90` o `180`.
- `403`: cambio obligatorio de contraseña pendiente al crear una credencial.
- `404`: credencial ajena o inexistente al revocar.
- `409`: la persona ya tiene dos credenciales activas.
- `500`: fallo interno; no se incluyen secretos, hashes ni detalles de base.

Las rutas no autorizan por `cliente_id` recibido ni usan el `cliente_id` del
JWT como fuente vigente. Cada credencial se vincula al usuario admin autenticado
y a su cliente vigente. El campo `cliente` del listado es informativo; no se
puede elegir un usuario ni cliente. MCP sigue resolviendo el rol y el cliente
actuales desde `usuarios` en cada solicitud; un admin degradado a `comun`
conserva el uso de una credencial preexistente, aunque ya no puede gestionarla.
La creación y revocación de credenciales usan `registrarEnTransaccion`; la
auditoría es fail-closed.
