# Verificación manual: cierre de sesión individual

1. Iniciar sesión con el mismo usuario en dos navegadores/perfiles independientes.
2. Confirmar que ambas sesiones pueden consultar `GET /api/auth/me` y conectar Socket.IO.
3. Ejecutar `POST /api/auth/logout` desde la sesión A con su JWT en `Authorization`.
4. Confirmar respuesta `204`, redirección del navegador A al login y desconexión de sus sockets.
5. Repetir `GET /api/auth/me` y el handshake Socket.IO con el JWT A; ambos deben rechazarse.
6. Confirmar que el JWT B continúa válido para HTTP y Socket.IO.
7. Simular indisponibilidad de la API durante logout; el frontend debe conservar el token e
   informar que el cierre no pudo confirmarse.
8. Consultar `revoked_tokens`: solo debe haber hashes, sin JWT en claro; las filas vencidas deben
   desaparecer tras la limpieza periódica.
