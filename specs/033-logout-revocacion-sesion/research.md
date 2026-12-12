# Research: Revocación del JWT al cerrar sesión

## Hallazgos del repositorio

- El frontend actual borra `ecotrack_token` y desconecta el socket sin llamar al backend.
- Los JWT tienen vigencia de 12 horas y el middleware consulta `usuarios.token_version`.
- `token_version` se incrementa en cambios de contraseña/rol y por diseño revoca todas las
  sesiones del usuario; no sirve para cerrar una sola sesión.
- No hay un límite de sesiones simultáneas. El backend no cuenta ni registra logins activos.
- Los sockets se indexan en memoria por usuario y vencimiento, no por token.

## Decisión

Revocar el JWT exacto mediante SHA-256 del token compacto, almacenando únicamente su hash y
vencimiento en PostgreSQL. Emitir un `jti` aleatorio para cada JWT nuevo para garantizar que
logins simultáneos del mismo usuario no produzcan una credencial idéntica. El hash permite
revocar también JWT vigentes emitidos antes de esta actualización.

El middleware compartido consulta el hash de revocación además de validar firma, expiración y
`token_version`; así HTTP y Socket.IO conservan la misma regla. El registro de sockets suma un
índice por hash para cerrar solo conexiones que presentaron ese token.

## Límites operativos

- La consulta de revocación añade una comprobación indexada a cada autenticación HTTP y
  handshake Socket.IO. El middleware ya realiza una consulta PostgreSQL por token.
- La tabla guarda hashes, nunca JWT en claro, y elimina filas vencidas periódicamente.
- El índice de sockets es local al proceso. La configuración actual ejecuta un backend; con
  varias réplicas se necesitaría un adaptador Socket.IO compartido para desconexión inmediata
  entre procesos. La revocación de próximas solicitudes HTTP seguirá compartida por PostgreSQL.
- No se configura un máximo de sesiones concurrentes.
