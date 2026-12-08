# Quickstart y plan de validación

Este documento define comprobaciones para cuando se apruebe la implementación. **No ejecutar contra producción ni bases reales.** No usar Docker en el Paso 2. Integración PostgreSQL usa la base de pruebas aislada del puerto 5434 en local y 5433 en CI.

## Prerrequisitos de prueba

- Node y dependencias del repositorio instaladas en la fase de implementación aprobada.
- PostgreSQL de pruebas dedicado: `127.0.0.1:5434` en local y `127.0.0.1:5433` en CI. `MCP_TEST_DATABASE_PORT` define el puerto esperado para el helper (por defecto `5434`); solo acepta `5433` o `5434`, exige coincidencia con `TEST_DATABASE_URL` y rechaza `5432`. La URL debe apuntar a `hardening_*` o `*_test` y diferir de cualquier URL de desarrollo.
- Para tests, cargar únicamente `backend/.env.test`: en PowerShell establecer `NODE_ENV=test`, `DOTENV_CONFIG_PATH=.env.test` y `NODE_OPTIONS=--require=dotenv/config` antes de cada comando. No cargar `backend/.env` ni imprimir `TEST_DATABASE_URL`.
- No imprimir `TEST_DATABASE_URL` ni guardar su usuario/contraseña en documentación, logs o evidencia.
- La base no contiene datos reales. Usar fixtures con clientes A y B y códigos de dispositivo distinguibles.

## Orden de despliegue

Aplicar `backend/migrations/030_mcp_credentials.sql` y después reconstruir o
actualizar el backend. Los flujos de cambio y restablecimiento de contraseña
consultan `mcp_credentials`; desplegar primero el backend puede provocar un
error si la tabla aún no existe.

## Evidencia de versiones y auditoría — T005

Datos verificados el 2026-12-08 consultando el campo `time[versión]` de npm:

| Paquete | Versión evaluada | Publicación UTC | Antigüedad completa |
|---|---:|---|---:|
| `@modelcontextprotocol/server` | `2.4.0` | 2026-10-23 18:20:13Z | 45 días |
| `@modelcontextprotocol/express` | `2.0.2` | 2026-10-02 17:44:28Z | 66 días |
| `@modelcontextprotocol/node` | `2.1.2` | 2026-10-23 18:19:50Z | 45 días |
| `zod4` (alias npm de `zod`) | `4.6.7` | 2026-10-12 16:29:37Z | 56 días |
| `hono` (override transitivo) | `4.13.16` | 2026-11-01 03:04:37Z | 37 días |
| `@hono/node-server` (override transitivo) | `2.1.6` | 2026-11-02 10:22:05Z | 36 días |

Las versiones MCP satisfacen la antigüedad mínima de 14 días. La [guía oficial de Express](https://ts.sdk.modelcontextprotocol.io/v2/serving/express.md) instala los tres paquetes y usa `toNodeHandler` de `@modelcontextprotocol/node` para adaptar el handler MCP a `(req, res)` de Express; por eso este proyecto sí lo incluye. El adaptador trae rangos transitivos de Hono y `@hono/node-server` cuyos mínimos auditados tienen avisos; se fijan en el lockfile mediante overrides a las versiones corregidas indicadas arriba, ambas con más de 14 días.

No usar `zod4@4.2.0`: el aviso [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) marca como vulnerables las versiones de Zod anteriores a 4.6.6. El alias queda fijado exactamente en 4.6.7; `zod` compartido permanece sin cambios.

Auditoría **antes** de T005, sobre el lockfile existente, ejecutada desde `backend/`:

```text
npm.cmd audit --json
exit code: 1
high: 6; critical: 0; moderate: 0; low: 0
hallazgos: zod y la cadena socket.io/engine.io/ws
```

Estos hallazgos preexistentes no se corrigen ni se silencian como parte de T005. Después de actualizar el manifest y lockfile se ejecutará el mismo comando y se registrará el resultado real; el criterio es que el cambio MCP no agregue hallazgos o severidad a la línea base, no que el audit total pase a cero.

Auditoría **después** de T005, ejecutada desde `backend/` el 2026-12-08:

```text
npm.cmd audit --json
exit code: 1
high: 6; critical: 0; moderate: 0; low: 0
hallazgos: engine.io, engine.io-client, socket.io-adapter, socket.io-client, ws y zod
```

La severidad, cantidad y paquetes vulnerables coinciden con la línea base; el
cambio MCP no añadió hallazgos. `npm ls` confirmó `@modelcontextprotocol/server@2.4.0`,
`@modelcontextprotocol/express@2.0.2`, `@modelcontextprotocol/node@2.1.2`,
`zod@3.25.76`, el alias `zod4@4.6.7`, `hono@4.13.16` y
`@hono/node-server@2.1.6`. La versión compartida de Zod quedó intacta.

## Comandos focalizados previstos

Desde `backend/`, cada comando de prueba carga `TEST_DATABASE_URL` desde `.env.test` y fija `NODE_ENV=test`:

```powershell
$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-credentials-migration.test.js

$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-credentials.integration.test.js

$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-readonly.integration.test.js

$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-read-tools.integration.test.js

$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-alert-thresholds.integration.test.js
```

Cada test limpia sus credenciales, auditoría, alertas, lecturas y dispositivos creados; nombres/valores de fixture son únicos. No compartir estado entre casos.

## Matriz de aceptación en PostgreSQL 5434

1. Aplicar 030 dos veces en una base desechable y comprobar que tabla, hash único e índices siguen válidos. Confirmar que `auditoria.actor_tipo` no tiene CHECK y que la auditoría mantiene el rol tenant.
2. Crear credenciales propias para dos usuarios administradores; asegurar que se guarda hash y no el secreto, que el valor completo aparece solo en la creación, que el vencimiento por defecto es de 90 días (también se aceptan 30 y 180), máximo dos activas y revocación inmediata.
3. Autenticar usuario A y pedir estado/resumen/alertas/umbrales de A y B. Respuestas de B deben ser vacías o 404, sin valores o metadatos de B.
4. Probar admin, común y `platform_admin`: solo admin puede crear, listar y revocar credenciales; común y `platform_admin` reciben 403 sin mutaciones. En MCP, admin y común ven solo lo permitido en web para su cliente; común no obtiene auditoría, usuarios, API Pública ni Telegram; `platform_admin` no obtiene herramientas ni datos tenant.
5. Sembrar lecturas con valores conocidos y verificar `AVG/MIN/MAX/COUNT`, lectura final de una sola fila, filtro temporal y campos allowlistados.
6. Verificar semana ISO, últimos siete días, fin inclusivo de fecha civil, `America/Argentina/Buenos_Aires`, `rangoAplicado` y `fechaGeneracion`.
7. Probar alertas agrupadas en estados diferentes, duración de recuperación y alerta no recuperada; respuesta sin filas individuales, comentarios, usuarios o acciones.
8. Verificar exactamente 300 filas permitido y 301 rechazado sin datos parciales; rango de más de 90 días rechazado.
9. Llamar con nombres/ubicaciones adversariales y confirmar tratamiento como datos no confiables. Confirmar que no salen hashes, tokens, valores Telegram o preguntas/resultados en auditoría.
10. Forzar fallo de inserción en auditoría; la invocación no debe entregar datos.
11. Forzar límites por credencial y por IP; comprobar HTTP 429 sin ejecutar SQL de consulta.

## Comprobación real desde Claude — gate previo a otras herramientas

Requiere un endpoint HTTPS de test detrás de Caddy y una credencial personal de usuario de prueba. No copiar el secreto a prompts, archivos, logs o evidencia.

1. Configurar el conector MCP remoto para la URL `/api/mcp` y la credencial en el header acordado.
2. Conectar y comprobar que el cliente descubre solo `estado_dispositivos`.
3. Consultar dispositivos del tenant de prueba; confirmar respuesta con metadata, zona horaria y fecha de generación.
4. Revisar auditoría con el usuario de prueba: herramienta y parámetros permitidos presentes; resultado y secreto ausentes.
5. Revocar esa credencial desde la subpestaña Credenciales MCP de API Pública y verificar que la siguiente llamada queda rechazada.
6. Documentar cliente/versión, fecha, resultado y cualquier limitación sin secretos.

**Gate**: si Claude exige OAuth y no acepta una credencial personal en header, detenerse aquí. No implementar las herramientas de lecturas, alertas o umbrales hasta recibir una nueva decisión de producto.

## Evidencia T007–T010 — 2026-12-08

Se implementó `/api/mcp` como endpoint Streamable HTTP stateless, con autenticación
Bearer de credencial personal, validación de Host/Origin, autorización actual
por usuario y cliente, y una única herramienta: `estado_dispositivos`. La
herramienta reutiliza el estado de dispositivos existente, limita la salida a
300 filas, sanitiza nombres/ubicaciones como datos no confiables y adjunta
instante aplicado, zona horaria y fecha de generación. La auditoría se inserta
antes de consultar datos y no guarda el resultado ni la credencial.

Los límites son independientes del limitador de la API Pública: 100 solicitudes
cada cinco minutos por credencial y 300 por IP. Son contadores en memoria del
proceso, igual que el limitador existente; cada instancia del backend mantiene
sus propios contadores.

Prueba focalizada ejecutada desde `backend/`, con `backend/.env.test` y base
aislada del puerto 5434:

```powershell
$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-readonly.integration.test.js
```

Resultado observado el 2026-12-08: 4 tests, 4 aprobados, 0 fallidos, 0
cancelados. Incluye la respuesta máxima de 300 filas y rechazo sin datos a 301,
descubrimiento de herramienta única, aislamiento A/B, roles admin/común y
rechazo de `platform_admin`, metadata, rechazo de Host no permitido, auditoría
fail-closed y contadores por credencial/IP. Esta evidencia no sustituye T011:
no se realizó una conexión desde Claude ni se probó un endpoint HTTPS público.

La suite completa solicitada se ejecutó una vez desde `backend/`:

```text
npm.cmd run test:ci
```

Resultado observado el 2026-12-08: 705 tests, 673 aprobados, 0 fallidos, 1
cancelado y 31 TODO. La única cancelación fue
`password-reset.integration.test.js`, por el timeout existente de 30 segundos
durante la ejecución completa. Sin modificar el test ni su timeout, se ejecutó
aislado con `node --test src/test/password-reset.integration.test.js`: 13
tests, 13 aprobados, 0 fallidos y 0 cancelados. Duración observada: 32906 ms.

## Evidencia T025 — auditoría transaccional de credenciales

Prueba focalizada ejecutada desde `backend/` el 2026-12-08, cargando únicamente
la configuración de pruebas y usando la base aislada del puerto 5434:

```powershell
$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-credentials.integration.test.js
```

Resultado observado: 8 tests aprobados, 0 fallidos, 0 cancelados y 0 TODO.
Incluye auditoría de creación/revocación sin secreto, rollback de creación si
falla la auditoría y rollback de revocación sin responder `204` cuando falla.
La base temporal de la prueba fue eliminada por el helper al finalizar. No se
ejecutó `test:ci`; se ejecutará después de completar T028.

## Evidencia T026 — ciclo de vida y concurrencia de credenciales

Los únicos caminos de producción encontrados que reemplazan una contraseña
existente son `POST /api/auth/change-password`, atendido por
`auth.service.cambiarPassword`, y `POST /api/usuarios/:id/reset-password`,
atendido por `password-reset.service.resetearPassword` tanto para admin como
para platform_admin. La creación de usuarios (incluidos aprovisionamiento y
seeds) inserta una contraseña inicial; `usuarios.service.actualizar` cambia
nombre/rol, no la contraseña. No se encontró otro camino de actualización.

El orden de bloqueo es: filas de usuario primero (si hay dos, por ID numérico
ascendente), después filas `mcp_credentials` por ID ascendente. Crear, revocar,
cambiar contraseña y autenticar respetan ese orden. Autenticar hace primero
una búsqueda no bloqueante para descubrir el dueño de la credencial; luego
bloquea al usuario, vuelve a validar y bloquea la credencial. La creación
compara `token_version` bajo el bloqueo del usuario, por lo que una sesión que
quedó obsoleta mientras esperaba no puede emitir una credencial.
`autenticar()` mantiene `FOR UPDATE OF u` sobre `usuarios` para respetar el
orden de bloqueo y leer consistentemente `must_change_password` frente a los
cambios de contraseña concurrentes.

Pruebas focalizadas ejecutadas desde `backend/`, cargando solo `.env.test` y
usando bases temporales aisladas en el puerto 5434:

```powershell
$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-password-lifecycle.integration.test.js src/test/mcp-credentials.integration.test.js src/test/mcp-readonly.integration.test.js src/test/auth.test.js
node --test src/test/password-reset.integration.test.js
```

Resultado conjunto focalizado: 31 tests aprobados, 0 fallidos y 0 cancelados.
La suite existente de password reset, ejecutada aparte y sin modificarla:
13 tests aprobados, 0 fallidos y 0 cancelados (32.6 s). La prueba nueva de
ciclo de vida cubre cambio propio, reset por admin y platform_admin, rollback
si falla auditoría, bloqueo por cambio obligatorio/cliente inactivo y la
carrera concurrente entre cambio, autenticación y creación. No se ejecutó
`test:ci`; T027 se completó después y T028 sigue pendiente.

## Evidencia T027 — métodos HTTP y cierre de recursos MCP

`/api/mcp` acepta POST; los otros métodos dirigidos a esa ruta responden 405
con `Allow: POST`, incluido CONNECT, que Node despacha fuera de Express.
OPTIONS sigue siendo respondido por el preflight global de CORS. El handler
cierra server y transport una sola vez cuando termina la respuesta o cuando
se aborta la conexión durante la ejecución de una herramienta.

Prueba focalizada ejecutada desde `backend/`, cargando solo `.env.test` y
usando la base de pruebas aislada del puerto 5434:

```powershell
$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-readonly.integration.test.js src/test/mcp-password-lifecycle.integration.test.js
```

Resultado: 16 tests aprobados, 0 fallidos y 0 cancelados. La suite MCP
read-only cubre GET, HEAD, PUT, PATCH, DELETE, TRACE y PROPFIND con 405,
`Allow: POST`, CONNECT en el servidor HTTP, el preflight CORS, cierre tras
respuesta normal y cierre cuando el cliente aborta durante una herramienta.
`test:ci` no se ejecutó.

No se comprobó `crearServidor({ iniciarMqtt: false })`: importar
`backend/index.js` ejecuta `dotenv.config()` con la ruta predeterminada
`backend/.env`, que está excluida de esta verificación; además, crea Socket.IO
y modifica el registro global de sockets. No se forzó esa llamada.

## Evidencia T028 — límites de ID y validación de hosts

`MCP_ALLOWED_HOSTS`, `PUBLIC_HOST`, `WEB_PUBLIC_HOST` y `CORS_ORIGIN` aceptan
listas separadas por comas de hostnames sin puerto (incluido IPv4 y `[::1]`)
o URLs `http(s)` de origen con puerto opcional. Se rechazan puertos sin
esquema, rutas, credenciales y cualquier elemento inválido de una lista; el
error nombra la variable, nunca el valor.

Prueba focalizada ejecutada el 2026-12-08 desde `backend/`, cargando solo
`.env.test` y usando la base de pruebas aislada del puerto 5434:

```powershell
$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-credentials.integration.test.js src/test/mcp-readonly.integration.test.js
```

Resultado: 18 tests aprobados, 0 fallidos y 0 cancelados. DELETE responde 404
para `0`, `-1`, `abc`, `007`, `2147483647`, `2147483648` y
`99999999999999999999`; el máximo `INTEGER` llega a la consulta y obtiene el
404 normal, no un error de conversión. La carga de `src/app` acepta hostname
sin puerto, `[::1]` y URL `https` con puerto; rechaza rutas, credenciales,
`[::1]:8443` y listas con una entrada inválida en cualquiera de las cuatro
variables, nombrando la variable sin incluir el valor. La validación end-to-end
usa una sola llamada a `spawnSync` con timeout de 20000 ms.

## Gestionar credenciales desde API Pública

Solo una persona con rol `admin` puede abrir la pestaña **Credenciales MCP** y
crear, listar o revocar sus propias credenciales. En esa pestaña, primero lee
el aviso de privacidad; luego ingresa un nombre y elige una vigencia de 30, 90
o 180 días (90 por defecto). Al crear, guarda o copia el secreto que se muestra
una única vez. Al cerrar el bloque, el secreto se elimina de la página y no se
puede recuperar. La tabla muestra nombre, cliente, prefijo, fechas, último uso
y el estado derivado de revocación/vencimiento. Para revocar, usa el botón de
la fila y confirma dentro de la página. Las solicitudes sin sesión siguen el
flujo de login; las denegadas muestran el mensaje devuelto por el backend.

## Evidencia T030 — gestión de credenciales solo para admin — 2026-12-08

Pruebas focalizadas ejecutadas secuencialmente desde `backend/`, cargando solo
`.env.test` y usando bases temporales aisladas en el puerto 5434:

```powershell
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-credentials.integration.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-password-lifecycle.integration.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-readonly.integration.test.js
```

Resultados reales: `mcp-credentials.integration.test.js`, 12 aprobados;
`mcp-password-lifecycle.integration.test.js`, 8 aprobados;
`mcp-readonly.integration.test.js`, 9 aprobados. En los tres archivos hubo
0 fallidos y 0 cancelados. Se verifica 401 sin sesión, 403 para `comun` y
`platform_admin` al crear/listar/revocar sin mutaciones, operación admin,
listado sin secreto/hash, cliente informativo y vencimientos 30/90/180
(incluido 90 por defecto). Los tests de ciclo de vida y MCP común emiten la
credencial mientras el propietario es admin y cambian su rol después, para
conservar los escenarios existentes sin permitir que un usuario común emita.
T031 se completó después; su prueba focalizada se registra a continuación. No
se ejecutó `test:ci`.

## Evidencia de `test:ci` — 2026-12-08

La corrida reflejada aquí se ejecutó una sola vez desde `backend/`, cargando
únicamente `.env.test`:

```powershell
$env:NODE_ENV = 'test'
$env:DOTENV_CONFIG_PATH = '.env.test'
$env:NODE_OPTIONS = '--require=dotenv/config'
npm.cmd run test:ci
```

Resultado: 721 tests, 689 aprobados, 0 fallidos, 1 cancelado, 0 omitidos y 31
TODO (245779 ms). La única cancelación fue
`password-reset.integration.test.js` por el timeout existente de 30000 ms.
Los fallos anteriores de `auth-first-login` (HTTP 500) y `realtime` (42P01,
`mcp_credentials` inexistente) quedaron corregidos en `03b1c15`, aplicando la
migración 030 a sus fixtures temporales.

La suite de `password-reset.integration.test.js` se ejecutó sola para medir,
sin modificar el archivo:

```text
node --test --test-timeout=120000 --test-concurrency=1 --test-reporter=spec src/test/password-reset.integration.test.js
```

Resultado de esta medición: 13/13 aprobados en 31,74 s. Una medición anterior
también completó 13/13 en 31,25 s. En las 2 corridas completas de `test:ci`
cuyo registro identifica el archivo, `password-reset.integration.test.js`
canceló al alcanzar el timeout existente de 30000 ms. Una corrida completa
anterior reportó 1 cancelación por timeout, pero el registro no identifica el
archivo y no se la atribuye aquí. Las dos mediciones aisladas superan el límite
por un margen pequeño (1,25 s y 1,74 s); no se modificó el test ni su timeout.

## Regresión y dependencias

Después de incorporar SDK en una fase aprobada, comprobar publicación de cada versión exacta con al menos 14 días de antigüedad, revisar `backend/package-lock.json`, ejecutar `npm audit`, verificar que Zod compartido sigue en 3.x y el alias `zod4` resuelve la versión fijada. Ejecutar los tests de esquema existentes, luego todos los tests focalizados MCP, después la suite backend. Registrar comandos y resultados reales en `docs/trazabilidad-unitarias.md` únicamente si cambia cobertura, mapeo o estado.
