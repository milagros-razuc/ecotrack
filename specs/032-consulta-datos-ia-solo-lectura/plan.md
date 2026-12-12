# Plan: Consulta de datos por IA (solo lectura)

**Branch**: `main` | **Fecha**: 2026-12-08 | **Spec**: [spec.md](./spec.md)

**Entrada**: Especificación de `specs/032-consulta-datos-ia-solo-lectura/`.

## Resumen

Añadir una interfaz MCP remota de solo lectura al backend EcoTrack, autenticada con credenciales personales y filtrada por rol y cliente actuales. La primera entrega es deliberadamente mínima: credenciales desde Mi cuenta, endpoint MCP y una sola herramienta de estado de dispositivos. Se prueba con Claude a través de HTTPS antes de desarrollar cualquier otra herramienta. Si Claude exige OAuth y no acepta la credencial en header, se detiene la ampliación y se vuelve a decidir la autenticación.

La superficie del MCP no reutiliza directamente las rutas de API Pública. Reutiliza servicios de lectura existentes donde su contrato es apropiado, proyecta los campos permitidos y agrega consultas SQL acotadas donde se requieren agregados que hoy no existen.

## Contexto técnico

**Lenguaje/runtime**: Node.js 24; backend CommonJS.
**Servidor**: Express 4.18+.
**Transporte MCP**: Streamable HTTP, una ruta bajo `/api/mcp`, tras Caddy/HTTPS.
**Base**: PostgreSQL; migración forward-only `030_mcp_credentials.sql`.
**Dependencias MCP propuestas**: `@modelcontextprotocol/server@2.4.0`, `@modelcontextprotocol/express@2.0.2`, `@modelcontextprotocol/node@2.1.2`.
**Validación de esquemas**: alias aislado `zod4` para Zod 4.2.0; la dependencia compartida `zod@^3.23.8` no se cambia.
**Pruebas**: `node:test`; tests de integración contra una base aislada en el puerto 5434, con nombre `hardening_*` o `*_test`.
**Privacidad**: entradas estructuradas, respuestas allowlist, auditoría estricta antes de devolver datos.

## Decisiones de diseño

### Orden de entrega y compuerta de compatibilidad

1. Implementar la credencial personal desde Mi cuenta con secreto de un solo revelado.
2. Entregar un esqueleto MCP que publique exclusivamente `estado_dispositivos`, con autenticación, permisos, aislamiento, rate limit y auditoría estricta.
3. Probar conexión real desde Claude en un entorno de prueba HTTPS.
4. **No comenzar las otras herramientas hasta aprobar la conexión.** Si el cliente exige OAuth y no acepta la credencial en header, parar y reabrir la decisión; OAuth no forma parte del alcance actual.

### Credenciales y autorización

- Tabla separada de las `api_keys` existentes, para no ampliar accidentalmente las claves de API Pública.
- Token aleatorio de alta entropía, guardado solo como SHA-256 y prefijo. Vencimiento fijo a 90 días, máximo dos credenciales activas por usuario y revocación inmediata.
- La creación valida el máximo bajo bloqueo transaccional del usuario para cerrar carreras de solicitudes concurrentes.
- Cada solicitud resuelve en base usuario, rol y cliente actuales. Se permiten solamente `admin` y `comun` con cliente; `platform_admin` se rechaza. Si cambia el cliente asignado a la persona, las siguientes solicitudes usan únicamente su cliente actual; nunca conservan acceso al anterior.
- Ninguna herramienta recibe `cliente_id`. Los servicios reciben el cliente autenticado y los filtros se combinan con ese cliente en SQL.
- Las herramientas no invocan rutas mutadoras ni realizan cambios en el dominio. El único SQL de escritura relacionado con la llamada es el registro de auditoría y el mantenimiento interno de uso de credencial.

### Herramientas y datos

- `estado_dispositivos`: reutilizar `dispositivosService.listarConEstado` y la comparación existente de dos minutos; devolver solo los campos del contrato.
- `ultima_lectura`: consulta de una fila para un único dispositivo y rango; no reutilizar la función que lista la última fila de todos los dispositivos.
- `resumen_periodo`: nuevo agregado SQL por dispositivo/variable con `AVG`, `MIN`, `MAX`, `COUNT`, solo sobre rango y tenant.
- `resumen_alertas`: agregar por dispositivo/variable/estado; calcular estadísticas de duración solo para alertas con `recuperada_en`. Nunca usar el serializer actual `a.*`.
- `umbrales_configurados`: reutilizar lectura de `umbralesService.listar` y filtrar campos permitidos.
- Cualquier campo de nombre/ubicación es dato no confiable: no forma parte de instrucciones ni descripciones, se limita en longitud y se excluye de la última lectura. Comentarios de alertas no se consultan.
- Toda salida lleva metadatos de rango (o instante para snapshots), zona horaria y generación. El servidor resuelve relativos y valida un máximo de 90 días y 300 filas; excedentes son errores sin contenido parcial.

### Autenticación MCP y Caddy

La ruta se sirve bajo `/api/mcp`, que ya coincide con el matcher `/api/*` de Caddy. Caddy termina TLS y reenvía al backend existente. La autenticación y los dos limitadores se aplican antes del handler MCP. Se conserva validación de Host/Origin acorde al host público. El cliente transmite la credencial personal en el header elegido por el contrato, nunca como argumento ni contenido de herramienta.

### Auditoría estricta

Antes de ejecutar una consulta válida, insertar en `auditoria` identidad actual, cliente, `accion=consulta_mcp`, herramienta y parámetros validados como JSON en `detalle`; no registrar resultado, pregunta libre ni token. La escritura debe propagar errores y, ante fallo, la llamada no entrega datos.

La revisión de `018_audit_actor.sql` y `migrate.js` confirma que `auditoria.actor_tipo` es `VARCHAR(30)` y no tiene `CHECK`. Mantener `actor_tipo='tenant'` para los roles `admin`/`comun`; `platform_admin` se rechaza. La migración 030 crea las credenciales y **no requiere ampliar un CHECK inexistente**. Una prueba de migración debe proteger esta conclusión.

### Dependencias y compatibilidad

El SDK v2 documenta handler HTTP, adaptador Express/Node y exportaciones CommonJS. Versiones propuestas, verificadas con fecha de referencia 2026-12-08:

| Paquete | Versión exacta | Fecha de publicación verificada | Antigüedad al 2026-12-08 |
|---|---:|---|---:|
| `@modelcontextprotocol/server` | `2.4.0` | 2026-10-23 | 46 días |
| `@modelcontextprotocol/express` | `2.0.2` | 2026-10-02 | 67 días |
| `@modelcontextprotocol/node` | `2.1.2` | 2026-10-23 | 46 días |

Las tres superan el mínimo de 14 días en la fecha de referencia. Al implementar, verificar de nuevo la publicación; fijar versiones exactas en `package.json`, guardar `package-lock.json` y ejecutar `npm audit`.

El paquete servidor MCP depende de Zod 4.2, mientras el backend mantiene Zod 3.23. La implementación debe usar un alias aislado (`zod4: npm:zod@4.2.0`) exclusivamente para esquemas MCP. No cambiar `zod` compartido. La prueba de no regresión comprueba versión compartida 3.x, uso MCP 4.x y suite existente de esquemas.

## Contratos de persistencia

- `mcp_credentials`: dueño `usuario_id`, `cliente_id` al emitir, nombre, hash, prefijo, `creado_en`, `vence_en`, `revocada_en`, `ultimo_uso`. Claves foráneas e índice único del hash.
- El `cliente_id` persistido en la credencial es una referencia de emisión, no concede autorización. Cada request obtiene el rol y `cliente_id` vigentes desde `usuarios`; si cambia el cliente asignado, las siguientes solicitudes se limitan al nuevo cliente. Si la persona fue eliminada, quedó sin cliente o tiene rol `platform_admin`, se rechaza el acceso.
- Máximo dos credenciales activas se garantiza durante la creación en transacción; “activa” significa no revocada y no vencida.
- Auditoría conserva la estructura existente. No se agrega resultado ni nuevas columnas de auditoría en esta spec.

## Organización prevista

```text
specs/032-consulta-datos-ia-solo-lectura/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── tasks.md
├── checklists/requirements.md
└── contracts/mcp-tools.md

backend/
├── migrations/030_mcp_credentials.sql
└── src/
    ├── routes/                 # herramientas, auth MCP y credenciales Mi cuenta
    ├── services/               # credenciales, auditoría estricta y agregados
    └── test/                   # unitarios e integración MCP en PostgreSQL de prueba

frontend/configuracion.html     # gestión de credenciales en Mi cuenta y aviso
```

La organización es una propuesta para la fase de implementación; no se crea ni modifica código en el Paso 2.

## Migraciones y despliegue

Crear `backend/migrations/030_mcp_credentials.sql` como migración forward-only e idempotente, ejecutada por `backend/scripts/run-migrations.js`. No editar migraciones aplicadas ni depender únicamente de `migrate.js`: el despliegue productivo ejecuta el runner antes de actualizar la aplicación. Confirmar con test que la migración corre dos veces, que la tabla e índices quedan correctos y que `actor_tipo` sigue sin una restricción CHECK que impida el rol tenant.

El endpoint MCP queda tras el Caddy existente usando `/api/mcp`; no publicar un puerto nuevo. En primera entrega, validar comportamiento con HTTPS de test y credencial de test.

## Pruebas y seguridad

- Ejecutar primero tests unitarios/contrato; luego integración contra `TEST_DATABASE_URL` de una base aislada en `127.0.0.1:5434`. No usar Docker, producción ni base real.
- Test de aislamiento: cliente A solicita códigos/fechas de B y obtiene 404 o vacío; comprobar que no sale una fila de B.
- Matriz de roles: admin y común pueden invocar datos que ambos ven en web; común no obtiene auditoría, usuarios, API Pública ni Telegram; `platform_admin` siempre recibe 403.
- Verificar rate limit 100/5min por credencial más 300/5min por IP, vencimiento, revocación, tope de dos credenciales y revelado único.
- Verificar auditoría en cada llamada aceptada, parámetro allowlistado, sin resultado ni secreto; forzar fallo y confirmar cero datos devueltos.
- Verificar 90 días, 300 filas sin truncado, agrupaciones SQL, límites civiles de Buenos Aires, metadata en todas las respuestas y DTO exacto para última lectura.
- Probar metadata adversarial de dispositivo/ubicación, comentarios y nombres de usuario ausentes, y campos secretos prohibidos.
- Claude smoke test es manual porque requiere el cliente remoto y HTTPS. Registrar cliente/versión, resultado y evidencia saneada en quickstart. Si OAuth resulta obligatorio, detener el plan después del MVP de conexión y solicitar decisión.

## Gate constitucional

- **Seguridad por defecto**: credenciales individuales, rol actual, expiración, revocación, rate limit, mínimo privilegio y auditoría fail-closed.
- **Contratos validados**: esquemas de entrada MCP y allowlist de salida.
- **Aislamiento de tenant**: todas las consultas se filtran con el cliente resuelto en base.
- **Pruebas**: contratos, integración de roles/aislamiento y test manual con alternativa documentada para Claude.
- **Migración**: forward-only, repetible, ejecutada con el runner actual.
- **Documentación**: la spec referencia requisitos existentes; no requiere cambiarlos para mantener el alcance actual.
