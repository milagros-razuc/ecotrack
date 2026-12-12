# Spec 033: Revocar la sesión actual al cerrar sesión

**Estado:** Implementación local en curso · **Fecha:** 2026-12-12

## Objetivo

Al cerrar sesión, impedir que el JWT usado en esa sesión vuelva a autorizar solicitudes y
cerrar sus conexiones Socket.IO, sin cerrar otras sesiones autenticadas del mismo usuario.

## Escenario

Como usuario autenticado, quiero cerrar la sesión actual para que una copia del token que
utilicé no pueda seguir accediendo a la API ni a eventos en tiempo real.

## Requisitos funcionales

- **RF-01:** El backend MUST exponer `POST /api/auth/logout`, protegido por autenticación.
- **RF-02:** La operación MUST revocar solo el JWT presentado, sin cambiar `token_version` ni
  invalidar tokens distintos del mismo usuario.
- **RF-03:** Toda solicitud HTTP o handshake Socket.IO posterior con el token revocado MUST ser
  rechazado como sesión inválida.
- **RF-04:** Los sockets autenticados con ese token MUST desconectarse después de confirmar la
  revocación.
- **RF-05:** El frontend MUST borrar el token local solo después de confirmar la revocación o
  recibir 401 que indique que el token ya no es válido. Ante fallo de red/servidor, MUST
  conservar el token y permitir reintentar.
- **RF-06:** Los JWT emitidos para inicios de sesión independientes MUST tener identificadores
  únicos para que dos sesiones no compartan accidentalmente una misma credencial.
- **RF-07:** Los hashes de tokens revocados MUST conservarse solo mientras el token pueda ser
  válido; no se debe persistir el JWT en claro.

## Criterios de aceptación

1. Al cerrar una sesión, sus futuras solicitudes HTTP reciben 401 y sus sockets se desconectan.
2. Otro JWT del mismo usuario sigue autorizando HTTP y Socket.IO.
3. Repetir el logout con un token ya revocado no permite reutilizarlo.
4. Si no se puede confirmar la revocación por un fallo de red, el frontend conserva la sesión
   local y muestra que debe reintentarse.
5. Los tokens vencidos o inválidos no pueden revivir mediante logout.

## Decisiones y límites

- `token_version` sigue reservado para invalidar todas las sesiones tras cambio de contraseña,
  cambio de rol u otras acciones administrativas.
- No se establece un máximo de sesiones simultáneas. El límite actual depende de recursos del
  backend y del navegador; esta spec no agrega control de cantidad.
- Las sesiones existentes no se migran ni invalidan por esta feature. El middleware calcula el
  hash del JWT presentado, por lo que un token vigente anterior a la actualización también puede
  revocarse.
- La revocación se comparte mediante PostgreSQL. El índice de sockets actual es local al proceso;
  el despliegue documentado usa un único proceso backend.
