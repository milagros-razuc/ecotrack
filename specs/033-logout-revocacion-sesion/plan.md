# Plan: Revocar el JWT al cerrar sesión

**Branch:** `033-logout-revocacion-sesion` · **Fecha:** 2026-12-12 · **Spec:** [spec.md](spec.md)

## Diseño

- Mantener JWT de 12 h y `token_version` como invalidación global de usuario.
- Asignar `jti` UUID a cada token nuevo.
- Persistir SHA-256 del token revocado y su `exp` en PostgreSQL; nunca guardar el JWT.
- Reutilizar `validarToken` para HTTP y Socket.IO, verificando la lista de revocación.
- Indexar sockets por hash de token para desconectar solo esa sesión.
- El frontend espera `204` o `401` antes de limpiar `localStorage`; ante error de red o `5xx`
  conserva el token y muestra una opción para reintentar.

## Esquema y operación

Migración idempotente `031_logout_token_revocation`. La tabla se limpia al iniciar el backend y
cada 15 minutos. La migración no afecta tokens emitidos previamente: el hash se calcula a partir
del JWT compacto presentado.

## Verificación pendiente

Agregar cobertura de revocación individual HTTP/Socket.IO, sesión paralela del mismo usuario,
logout repetido, fallo de red del frontend y token legacy. Después ejecutar pruebas enfocadas y
la suite disponible, registrar evidencia real en `docs/trazabilidad-unitarias.md` y comprobar la
migración en una base de prueba.
