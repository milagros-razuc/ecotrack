# Data Model: Revocación de sesión

## Tabla `revoked_tokens`

| Campo | Uso |
|---|---|
| `token_hash` | SHA-256 hexadecimal del JWT compacto; clave primaria, no reversible |
| `usuario_id` | Usuario al que pertenece el token; FK con borrado en cascada |
| `expires_at` | Expiración declarada en el JWT; permite rechazar el token y purgar el registro |
| `revoked_at` | Momento de revocación |

No se persiste el JWT en claro ni se requiere almacenar una sesión por cada login. `jti` se
incluye en los JWT nuevos para garantizar unicidad, pero la consulta de revocación usa el hash
del token completo y por eso también cubre tokens anteriores sin `jti`.

## Ciclo

1. Login emite JWT único con expiración definida.
2. La validación calcula el hash y rechaza si existe un registro de revocación aún vigente.
3. `POST /api/auth/logout` inserta el hash exacto y desconecta sockets indexados por ese hash.
4. La limpieza elimina filas cuyo JWT ya expiró.
