# Tasks: Revocar JWT al cerrar sesión

## Especificación

- [x] T001 Documentar alcance: una sesión individual, sin límite nuevo de sesiones simultáneas.
- [x] T002 Definir contrato HTTP, estado persistido, comportamiento ante errores y alcance Socket.IO.

## Implementación

- [x] T003 Crear migración idempotente para hashes de tokens revocados y registrar su aplicación al iniciar.
- [x] T004 Asignar `jti` único a nuevos JWT de login y cambio de contraseña.
- [x] T005 Rechazar en middleware JWT cuyo hash esté revocado; compartir la validación con HTTP y Socket.IO.
- [x] T006 Agregar `POST /api/auth/logout` para revocar el token actual y limpiar filas vencidas al insertar.
- [x] T007 Indexar sockets por hash de token y desconectar solo los sockets de la sesión cerrada.
- [x] T008 Cambiar el frontend para esperar confirmación del backend antes de borrar la sesión; conservarla ante error de red/servidor.
- [x] T009 Actualizar requisitos, contrato API y modelo de datos.

## Verificación pendiente

- [ ] T010 Agregar pruebas para: token revocado rechazado por HTTP y Socket.IO; token alternativo del mismo usuario sigue válido; logout repetido; fallo de red mantiene sesión local; token legacy revocado correctamente.
- [ ] T011 Ejecutar pruebas enfocadas de autenticación/logout y luego la suite disponible; registrar resultados y limitaciones en `docs/trazabilidad-unitarias.md`.
- [ ] T012 Confirmar en entorno desplegado que la migración 031 se aplica y que dos sesiones del mismo usuario se comportan de forma independiente.
