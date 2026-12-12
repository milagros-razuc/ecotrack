# Contrato: Cierre de sesión

## `POST /api/auth/logout`

- Requiere el JWT actual en `Authorization`, sin prefijo, conforme al contrato de autenticación
  vigente.
- Respuesta exitosa: `204 No Content`; el hash del token queda revocado y sus sockets se cierran.
- Token ausente, inválido, vencido o previamente revocado: `401` según middleware actual.
- Revoca el JWT presentado solamente. Otros tokens del mismo usuario continúan válidos.
- `Cache-Control: no-store` en la respuesta exitosa.

## Frontend

- Ante `204`, borra datos de sesión y redirige al login.
- Ante `401`, borra datos locales porque el backend ya no acepta el token.
- Ante error de red o `5xx`, conserva la sesión local y permite reintentar; no comunica un cierre
  exitoso que el servidor no confirmó.
