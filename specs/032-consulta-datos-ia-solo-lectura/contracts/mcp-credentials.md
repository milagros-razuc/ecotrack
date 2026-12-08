# Contrato: credenciales MCP personales

**Estado**: implementado para T001–T003
**Autenticación de gestión**: sesión web existente, en el formato actual del header `Authorization` (JWT sin cambiar el esquema de sesión).
**Autenticación MCP**: independiente; `Authorization: Bearer <secreto-mcp>`.

## Rutas

### `POST /api/me/mcp-credentials`

Crea una credencial propia para un usuario con rol actual `admin` o `comun`.
El body es estricto:

```json
{ "nombre": "Claude personal" }
```

`nombre` debe ser una cadena recortada de 1 a 100 caracteres. No acepta
`cliente_id` ni otros campos. El backend resuelve usuario, rol y cliente desde
la base. Se permiten como máximo dos credenciales no revocadas y no vencidas
por persona. El vencimiento se fija en 90 días desde la creación.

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

Lista únicamente las credenciales de la persona autenticada. Cada fila contiene
`id`, `nombre`, `prefijo`, `creado_en`, `vence_en`, `revocada_en`, `ultimo_uso`
y `activa`. Nunca incluye el secreto ni su hash. La respuesta lleva
`Cache-Control: no-store`.

### `DELETE /api/me/mcp-credentials/:id`

Revoca únicamente la credencial perteneciente a la persona autenticada.
Devuelve `204` al revocar o si ya estaba revocada, y `404` para IDs ajenos o
inexistentes. El siguiente intento de autenticación con una credencial
revocada se rechaza.

## Errores

- `401`: sesión web ausente, inválida o vencida.
- `400`: body inválido, campo desconocido o nombre fuera de límites.
- `403`: rol distinto de `admin`/`comun`, incluido `platform_admin`.
- `404`: credencial ajena o inexistente al revocar.
- `409`: la persona ya tiene dos credenciales activas.
- `500`: fallo interno; no se incluyen secretos, hashes ni detalles de base.

Las rutas no autorizan por `cliente_id` recibido ni usan el `cliente_id` del
JWT como fuente vigente. La credencial MCP posterior resolverá el rol y el
cliente actuales desde `usuarios` en cada solicitud.
