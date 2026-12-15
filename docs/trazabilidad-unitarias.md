# Trazabilidad de pruebas unitarias

Fecha de ejecución: 2026-12-07.

Los estados de esta tabla reflejan únicamente la ejecución observada del
subconjunto unitario trazable. Un CP-ID con al menos un `TODO` queda como
`Pendiente`, aunque tenga otros casos aprobados.

| CP-ID | Requisito | Archivo de test | Cantidad de tests | Estado |
|---|---|---|---:|---|
| CP-RF01 | Capturar temperatura, humedad y luminosidad de forma continua con sensores conectados al ESP32. | [pending-gaps.test.js](../backend/src/test/pending-gaps.test.js) | 1 | Pendiente |
| CP-RF02 | Permitir configurar el intervalo de captura. | [brechas-conocidas.test.js](../backend/src/test/brechas-conocidas.test.js) | 1 | Pendiente |
| CP-RF03 | El dispositivo transmite los datos automáticamente al backend por WiFi. | [pending-gaps.test.js](../backend/src/test/pending-gaps.test.js) | 1 | Pendiente |
| CP-RF04 | El backend valida formato y coherencia de lo recibido y rechaza o registra lo que no cumple. | [schemas.test.js](../backend/src/test/schemas.test.js), [mqtt-handler.test.js](../backend/src/test/mqtt-handler.test.js) | 39 | Aprobado |
| CP-RF05 | Almacenar los datos en base estructurada, asociados al cliente y al dispositivo. | [lecturas.test.js](../backend/src/test/lecturas.test.js), [mqtt-handler.test.js](../backend/src/test/mqtt-handler.test.js) | 8 | Aprobado |
| CP-RF06 | Mostrar en tiempo real los valores actuales en un dashboard accesible desde cualquier navegador. | [dashboard-sensors.test.js](../frontend/shared/dashboard-sensors.test.js), [pending-gaps.test.js](../backend/src/test/pending-gaps.test.js) | 10 | Pendiente |
| CP-RF07 | Consultar el historial por rango de fechas y por variable. | [lecturas.test.js](../backend/src/test/lecturas.test.js), [brechas-conocidas.test.js](../backend/src/test/brechas-conocidas.test.js) | 9 | Pendiente |
| CP-RF08 | Configurar umbrales máximo y mínimo por variable. | [umbrales.test.js](../backend/src/test/umbrales.test.js), [config-dirty-state.test.js](../frontend/shared/config-dirty-state.test.js) | 9 | Pendiente |
| CP-RF09 | Generar alertas automáticas al superar o bajar de los umbrales. | [alertas.test.js](../backend/src/test/alertas.test.js), [telegram-delivery.test.js](../backend/src/test/telegram-delivery.test.js), [telegram-config.test.js](../backend/src/test/telegram-config.test.js), [telegram-link-status.test.js](../frontend/shared/telegram-link-status.test.js), [config-dirty-state.test.js](../frontend/shared/config-dirty-state.test.js) | 25 | Pendiente |
| CP-RF10 | Notificar alertas activas con un pop-up dentro del dashboard. | [brechas-conocidas.test.js](../backend/src/test/brechas-conocidas.test.js) | 1 | Pendiente |
| CP-RF11 | Registrar un log de alertas (variable, valor, umbral, fecha y hora) y permitir gestionar su estado. | [alertas.test.js](../backend/src/test/alertas.test.js) | 4 | Aprobado |
| CP-RF12 | Gestionar dispositivos (alta, baja y modificación) asociados a un cliente. | [dispositivos.test.js](../backend/src/test/dispositivos.test.js) | 2 | Aprobado |
| CP-RF13 | Panel de control con estado de dispositivos, alertas activas y resumen, del cliente del usuario. | [dispositivos.test.js](../backend/src/test/dispositivos.test.js), [config-device-status.test.js](../frontend/shared/config-device-status.test.js) | 6 | Pendiente |
| CP-RF14 | Registrar logs de actividad para auditoría y trazabilidad. | [brechas-conocidas.test.js](../backend/src/test/brechas-conocidas.test.js) | 1 | Pendiente |
| CP-RF15 | Configuración inicial del WiFi de cada ESP32 mediante un portal cautivo SoftAP temporal, accesible desde una app o página móvil, sin reprogramar el firmware por unidad. | [pending-gaps.test.js](../backend/src/test/pending-gaps.test.js) | 1 | Pendiente |
| CP-RF16 | El admin crea, modifica y elimina cuentas dentro de su cliente, asignando rol. | [usuarios.test.js](../backend/src/test/usuarios.test.js) | 4 | Aprobado |
| CP-RF17 | Las funciones administrativas se restringen a usuarios admin. | [rol.test.js](../backend/src/test/rol.test.js), [usuarios.test.js](../backend/src/test/usuarios.test.js) | 8 | Aprobado |
| CP-RF18 | Cada dispositivo se asocia a un cliente; cada usuario ve y opera solo sobre lo de su cliente. | [cliente-aislamiento.test.js](../backend/src/test/cliente-aislamiento.test.js), [auth.test.js](../backend/src/test/auth.test.js), [alertas.test.js](../backend/src/test/alertas.test.js), [lecturas.test.js](../backend/src/test/lecturas.test.js), [dispositivos.test.js](../backend/src/test/dispositivos.test.js), [telegram-delivery.test.js](../backend/src/test/telegram-delivery.test.js) | 14 | Pendiente |
| CP-RF19 | API pública documentada para sistemas externos autorizados (lecturas, alertas, estado de dispositivos). | [brechas-conocidas.test.js](../backend/src/test/brechas-conocidas.test.js) | 1 | Pendiente |
| CP-RF20 | Cada usuario ve y edita su perfil, incluido el cambio de contraseña. | [auth.test.js](../backend/src/test/auth.test.js), [brechas-conocidas.test.js](../backend/src/test/brechas-conocidas.test.js) | 7 | Pendiente |
| CP-RF21 | Aprovisionar y reclamar dispositivos mediante un token único de un solo uso; la baja los libera sin borrar su histórico. | [dispositivos.test.js](../backend/src/test/dispositivos.test.js) | 10 | Pendiente |
| CP-RF22 | Continuar capturando lecturas sin conexión al broker, conservando hasta 360 lecturas en un buffer volátil y publicándolas al recuperar la conexión. | [pending-gaps.test.js](../backend/src/test/pending-gaps.test.js) | 1 | Pendiente |
| CP-RF23 | Aceptar un timestamp de captura opcional en las lecturas, conservarlo para el histórico y procesar las lecturas diferidas según su atraso. | [lecturas.test.js](../backend/src/test/lecturas.test.js) | 6 | Pendiente |
| CP-RNF23 | El logout revoca solo el JWT presentado y sus sockets, manteniendo vigentes otras sesiones del usuario. | Pendiente de crear en `backend/src/test/auth.test.js` y `backend/src/test/realtime.integration.test.js` | 0 | Pendiente |
| CP-RE01–CP-RE06 | Requisitos de eficiencia y diseño; requieren medición, integración o pruebas fuera del alcance unitario. | [pending-gaps.test.js](../backend/src/test/pending-gaps.test.js) | 6 | Pendiente |
| CP-WEB-034 | Homepage pública, enlaces internos, datos ilustrativos y reescritura de `/` en Caddy sin alterar dashboard/login. | [landing-page.test.js](../frontend/shared/landing-page.test.js) | 4 | Aprobado (focalizada) |

## Detalle contractual

La columna `Cantidad de tests` resume los `describe`/`it` cuyo nombre contiene
el CP-ID indicado. La modalidad es `Unitaria` para los archivos de esta tabla,
`Fuera de alcance` cuando no existe prueba backend aplicable, e
`Integración existente` para las suites no incluidas en el subconjunto. No se
registran estados asumidos ni métricas no observadas; los motivos de los casos
pendientes están documentados en cada archivo enlazado y en la sección de
hallazgos.

| CP-ID | Test | Modalidad | Motivo |
|---|---|---|---|
| CP-RF01–CP-RF03 | PENDIENTE | Fuera de alcance | Requiere firmware, hardware o WiFi. |
| CP-RF04–CP-RF05 | Describe/it con CP-ID | Unitaria | Casos observados aprobados. |
| CP-RF06 | 9 casos unitarios en `dashboard-sensors.test.js` aprobados; queda el TODO existente | Unitaria parcial | Falta una validación integrada de navegador y Socket.IO. |
| CP-RF07–CP-RF14 | Describe/it con CP-ID | Unitaria | Incluye TODOs explícitos donde corresponde. |
| CP-RF15 | PENDIENTE | Fuera de alcance | Requiere portal cautivo y firmware. |
| CP-RF16–CP-RF21 | Describe/it con CP-ID | Unitaria | Incluye TODOs explícitos donde corresponde. |
| CP-RF22 | PENDIENTE | Fuera de alcance | Requiere integración MQTT/firmware. |
| CP-RF23 | Describe/it con CP-ID | Unitaria | Incluye TODOs de timestamp no soportado. |
| CP-RNF23 | PENDIENTE | Integración pendiente | Verificar revocación por token, independencia entre sesiones y cierre de sockets sin invalidar otro JWT del usuario. |
| CP-RE01–CP-RE06 | PENDIENTE | Fuera de alcance | Requiere medición o integración específica. |
| CP-WEB-034 | 4 casos en `frontend/shared/landing-page.test.js` aprobados en ejecución focalizada del 2026-12-14 | Unitaria estática | Comprueba contenido público y marcado del mockup, destinos de anclas, rutas Caddy y preservación de dashboard/login; no requiere backend ni navegador. |

## Salida real del runner

### Actualización parcial de CP-RF08 — 2026-12-06

Comando ejecutado desde `backend/` después de alinear las aserciones del nuevo
parámetro `telegram_activo`:

```text
node --test src/test/umbrales.test.js
```

Resultado observado: 6 tests, 4 aprobados, 0 fallidos y 2 TODO. Por eso CP-RF08
continúa como `Pendiente`. Esta ejecución parcial no reemplaza la última corrida
completa del subconjunto trazable registrada abajo.

### Suite configurada completa

Comando ejecutado desde `backend/`:

```text
npm.cmd test
```

Salida final observada:

```text
1..175
# tests 175
# pass 121
# fail 6
# cancelled 0
# skipped 16
# todo 32
```

Los seis fallos observados fueron suites de integración que abortaron por
`TEST_DATABASE_URL es obligatorio`: `aislamiento-historico-dispositivo`,
`api-keys-auditoria`, `continuidad-lecturas`, `historico-fechas`, `realtime` y
`trazabilidad-alertas`.

### Subconjunto unitario trazable

Comando ejecutado:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/schemas.test.js src/test/alertas.test.js src/test/umbrales.test.js src/test/lecturas.test.js src/test/dispositivos.test.js src/test/usuarios.test.js src/test/auth.test.js src/test/rol.test.js src/test/cliente-aislamiento.test.js src/test/mqtt-handler.test.js src/test/brechas-conocidas.test.js src/test/pending-gaps.test.js
```

Salida final observada:

```text
1..138
# tests 138
# pass 106
# fail 0
# cancelled 0
# skipped 0
# todo 32

### Cobertura diagnóstica

Comando ejecutado desde la raíz con `--prefix backend`:

```text
npm.cmd --prefix .\backend run test:coverage
```

Salida final observada:

```text
# tests 175
# pass 121
# fail 6
# skipped 16
# todo 32
```

La cobertura se conserva únicamente como diagnóstico; no se usa ningún
porcentaje para aprobar requisitos.
```

## Hallazgos

- La suite configurada incluye pruebas de integración que requieren
  `TEST_DATABASE_URL`; sin esa variable terminaron seis subtests con fallo.
- RF07 mantiene pendiente el uso correcto de `fechaDesde`/`fechaHasta` en el
  histórico agregado.
- RF08 tiene pendientes los rechazos de `min >= max` directamente en el servicio.
- RF13 no tiene caracterizado el borde exacto de 120 segundos con un reloj de
  PostgreSQL real.
- RF18 tiene pendientes la transferencia concurrente y la consulta inicial de
  umbrales sin `cliente_id` en la misma sentencia.
- RF21 tiene pendientes la respuesta de ruta para token ausente, la decisión de
  atomicidad como `UPDATE` directo y la transacción explícita en rechazos.

## Cubierto solo parcialmente por unitarias

La lista manual/integración queda remitida a:

- T044–T045 de [tasks.md](../specs/011-suite-pruebas-unitarias/tasks.md), para
  RF15 y los requisitos de firmware, hardware, UI, carga e integración.
- Los seis subtests de integración fallidos por falta de `TEST_DATABASE_URL`
  indicados en la salida real anterior.
- RF10, RF14 y RF19, que conservan `test.todo` en
  [brechas-conocidas.test.js](../backend/src/test/brechas-conocidas.test.js) y
  requieren validación de dashboard, auditoría de API keys y API pública.
- CP-RE01–CP-RE06, que no se aprueban con estas pruebas unitarias y requieren
  mediciones o pruebas de integración específicas.

## Evidencia de ejecución de Parte B — 2026-12-07

Pruebas enfocadas ejecutadas desde la raíz:

```text
node --test frontend/shared/dashboard-sensors.test.js frontend/shared/config-dirty-state.test.js frontend/device-ota.test.js
```

Resultado: 35 tests, 35 aprobados, 0 fallidos, 0 cancelados y 0 TODO.

Prueba de integración de reset de contraseña ejecutada desde `backend/` con
`NODE_ENV=test` y la base de pruebas en el puerto 5434:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/password-reset.integration.test.js
```

Resultado: 13 tests, 13 aprobados, 0 fallidos y 0 cancelados; no se modificó el
timeout.

La primera corrida completa de `npm.cmd run test:ci` tuvo 629 tests: 595
aprobados, 1 fallido, 1 cancelado y 32 TODO. El test `device-ota.test.js`
esperaba el orden anterior del bloque al cambiar de dispositivo; se actualizó
la aserción para comprobar que el polling se detiene dentro de esa rama. La
suite de `password-reset.integration.test.js` también alcanzó el timeout de
30 segundos durante esa corrida, pero pasó al ejecutarse aislada.

Tras corregir la aserción estructural, se repitió `npm.cmd run test:ci` desde
`backend/`: 629 tests, 597 aprobados, 0 fallidos, 0 cancelados, 0 omitidos y 32
TODO. Duración observada: 212193.8 ms.

### Independencia de Telegram por umbral y migración 028 — 2026-12-07

Comando ejecutado desde la raíz, con `TEST_DATABASE_URL` limitado a la base de
pruebas del puerto 5434 y `NODE_ENV=test`:

```text
node --test --test-timeout=30000 --test-concurrency=1 backend/src/test/alertas.test.js backend/src/test/telegram-delivery.test.js backend/src/test/umbrales.test.js backend/src/test/schemas.test.js backend/src/test/platform-panel-schema.test.js backend/src/test/hardening.integration.test.js frontend/shared/config-dirty-state.test.js
```

Resultado observado: 84 tests, 81 aprobados, 0 fallidos, 0 cancelados, 0
omitidos y 3 TODO. Incluye la entrega Telegram con alertas de plataforma
apagadas, preferencia pausada, aislamiento por cliente, descarte de lecturas
diferidas y la ejecución repetida de la migración 028 cuando la columna ya no
existe.

### Barra fija, pestañas y confirmación de cambios — 2026-12-07

Comando ejecutado desde la raíz:

```text
node --test frontend/shared/config-dirty-state.test.js
```

Resultado observado: 3 tests, 3 aprobados, 0 fallidos, 0 cancelados y 0 TODO.
La prueba contractual verifica las pestañas, el banner de conexión/última
lectura, la barra oculta hasta cambios pendientes, las acciones Descartar y
Guardar, y el aviso `beforeunload`.

### Canales de notificación y expiración Telegram — 2026-12-07

Comando ejecutado desde la raíz, con la variable de base de pruebas en el
puerto 5434:

```text
node --test --test-timeout=30000 --test-concurrency=1 backend/src/test/telegram-config.test.js frontend/shared/telegram-link-status.test.js frontend/shared/config-dirty-state.test.js
```

Resultado observado: 9 tests, 9 aprobados, 0 fallidos, 0 cancelados y 0 TODO.
Se verificaron los estados Sin vincular/Esperando /start/Vinculado, los 600
segundos iniciales, la omisión de token/hash/chat en GET, y el guardado
automático de la preferencia del usuario.

### Selección del dashboard, accesibilidad y suite final — 2026-12-07

Prueba enfocada ejecutada desde la raíz:

```text
node --test frontend/shared/dashboard-sensors.test.js frontend/device-ota.test.js frontend/shared/config-dirty-state.test.js
```

Resultado observado: 39 tests, 39 aprobados, 0 fallidos, 0 cancelados y 0 TODO.
Incluye restauración de dispositivo activo, fallback por lectura más reciente,
lectura vieja marcada como “Sin datos recientes”, descarte de eventos de otro
dispositivo, contraste de los tokens verdes en ambos temas y controles de
solo-administrador visibles y deshabilitados.

Suite final ejecutada desde `backend/`, con `NODE_ENV=test` y
`TEST_DATABASE_URL` limitado a `127.0.0.1:5434/ecotrack_test`:

```text
npm.cmd run test:ci
```

Resultado observado: 643 tests, 611 aprobados, 0 fallidos, 0 cancelados,
0 omitidos y 32 TODO. Duración: 206066.7 ms. No se ejecutó una prueba real de
Telegram ni se consultó su token; T016 permanece pendiente de autorización.

### Recuperación y filtros de Auditoría — 2026-12-07

Pruebas enfocadas ejecutadas desde `backend/`, con `NODE_ENV=test` y
`TEST_DATABASE_URL` limitado a la base de pruebas del puerto 5434:

```text
node --test src/test/trazabilidad-alertas.integration.test.js src/test/tenant-admin-authorization.integration.test.js
```

Resultado observado: 20 tests, 20 aprobados, 0 fallidos, 0 cancelados y
0 TODO. Se verificaron la recuperación persistida sin cambiar el estado,
consulta por búsqueda y variable antes de paginar, aislamiento por cliente,
validación del límite de 100 caracteres, búsqueda literal de comodines y
ausencia de backfill en la migración existente.

Pruebas frontend compartidas:

```text
node --test frontend/shared/*.test.js
```

Resultado observado: 83 tests, 83 aprobados, 0 fallidos, 0 cancelados y
0 TODO. `frontend/shared/audit-alerts.test.js` aporta 3 casos para hora y
duración, ausencia de datos y parámetros/controles de filtro accesibles.
`backend/src/test/trazabilidad-alertas.integration.test.js` aporta 2 casos
para persistencia de recuperación y búsqueda tenant-scoped.

### Credenciales MCP personales — 2026-12-08

Pruebas enfocadas ejecutadas desde `backend/`. Cada comando cargó la
configuración exclusivamente desde `.env.test`, con `NODE_ENV=test`; las
pruebas de PostgreSQL crearon y eliminaron una base temporal `hardening_*` en
el puerto 5434.

```text
$env:NODE_ENV = 'test'; $env:DOTENV_CONFIG_PATH = '.env.test'; $env:NODE_OPTIONS = '--require=dotenv/config'; node --test --test-concurrency=1 src/test/mcp-credentials-migration.test.js src/test/mcp-credentials.integration.test.js
```

Resultado observado: 7 tests, 7 aprobados, 0 fallidos, 0 cancelados. Se
comprobó la aplicación repetida de la migración 030, sus índices y claves
foráneas, la ausencia de CHECK sobre `auditoria.actor_tipo`, y aceptación de
`actor_tipo='tenant'`. Las pruebas de credenciales verificaron hash SHA-256,
prefijo, vencimiento de 90 días, secreto de revelado único, límite concurrente
de dos, pertenencia, revocación inmediata, expiración y rechazo de
`platform_admin`.

Regresión de esquemas ejecutada desde `backend/`, también cargando únicamente
`.env.test`:

```text
$env:NODE_ENV = 'test'; $env:DOTENV_CONFIG_PATH = '.env.test'; $env:NODE_OPTIONS = '--require=dotenv/config'; node --test src/test/schemas.test.js
```

Resultado observado: 41 tests, 41 aprobados, 0 fallidos, 0 cancelados y 0 TODO.

### SDK MCP y aislamiento de Zod — 2026-12-08

Prueba de compatibilidad y regresión de esquemas ejecutada desde `backend/`,
cargando únicamente `.env.test`:

```text
$env:NODE_ENV = 'test'; $env:DOTENV_CONFIG_PATH = '.env.test'; $env:NODE_OPTIONS = '--require=dotenv/config'; node --test --test-concurrency=1 src/test/mcp-zod-compatibility.test.js src/test/schemas.test.js
```

Resultado observado: 42 tests, 42 aprobados, 0 fallidos, 0 cancelados y 0 TODO.
El test nuevo confirmó `zod@3.25.76` compartido sin cambios, `zod4@4.6.7`
aislado y los esquemas MCP instanciados con el alias.

`npm.cmd audit --json` antes y después de T005 terminó con código 1 y el mismo
resultado: 6 High, 0 Critical, 0 Moderate y 0 Low. Los seis paquetes
vulnerables preexistentes fueron `engine.io`, `engine.io-client`,
`socket.io-adapter`, `socket.io-client`, `ws` y `zod`; no se añadieron avisos.
`npm.cmd ls` verificó las versiones fijadas del SDK MCP y los overrides de
`hono@4.13.16` y `@hono/node-server@2.1.6`.

Suite CI completa ejecutada desde `backend/`, con `NODE_ENV=test` y la base de
pruebas en `127.0.0.1:5434/ecotrack_test`:

```text
npm.cmd run test:ci
```

Resultado observado: 669 tests, 638 aprobados, 0 fallidos, 0 cancelados,
0 omitidos y 31 TODO. Esta ejecución cubre hasta el punto 5; debe repetirse
después de completar CSV y documentación. La migración 029 solo fue verificada
por la suite contra la base de pruebas; no se aplicó a bases reales.

### Exportaciones CSV y validación final de puntos 6–7 — 2026-12-07

Pruebas enfocadas ejecutadas desde `backend/`, con `NODE_ENV=test` y
`TEST_DATABASE_URL` limitado a la base aislada del puerto 5434:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/exportaciones-csv.integration.test.js
node --test --test-timeout=30000 --test-concurrency=1 ..\frontend\shared\export-controls.test.js
```

Resultado: `exportaciones-csv.integration.test.js`, 7 tests aprobados, 0
fallidos, 0 cancelados y 0 TODO; `export-controls.test.js`, 3 aprobados,
0 fallidos, 0 cancelados y 0 TODO. Los casos cubren roles y 403, rango
obligatorio, formatos y BOM, offset horario, filtros e aislamiento por tenant,
neutralización de los cuatro prefijos de fórmula, máximo fijo de 200000,
rechazo 422 sin bytes parciales, límite de cinco solicitudes por usuario y
registro de metadatos sin contenido CSV.

Regresiones relacionadas ejecutadas en serie, con la misma configuración de
test:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/lecturas.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/alertas.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/auditoria.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/historico-fechas.integration.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/trazabilidad-alertas.integration.test.js
node --test --test-timeout=30000 --test-concurrency=1 ..\frontend\shared\historico-dashboard.test.js
node --test --test-timeout=30000 --test-concurrency=1 ..\frontend\shared\audit-alerts.test.js
```

Resultado conjunto: 65 tests, 59 aprobados, 0 fallidos, 0 cancelados,
0 omitidos y 6 TODO existentes. Por archivo: lecturas 17 (12 aprobados, 5
TODO), alertas 14 (13 aprobados, 1 TODO), auditoría 6 aprobados, histórico
fechas 9 aprobados, trazabilidad de alertas 15 aprobados, dashboard histórico
1 aprobado y alertas de auditoría 3 aprobados.

Suite completa ejecutada después de los cambios, desde `backend/`, con
`NODE_ENV=test` y la base aislada en `127.0.0.1:5434/ecotrack_test`:

```text
npm.cmd run test:ci
```

Resultado final observado: 679 tests, 648 aprobados, 0 fallidos, 0 cancelados,
0 omitidos y 31 TODO. Duración: 237402.6 ms. Esta ejecución valida el código
hasta el punto 6; el punto 7 solo modifica documentación. No se usaron bases
reales ni Docker y no se tocaron los archivos de firmware protegidos.

## Estado de conexión en Configuración — 2026-12-07

Pruebas enfocadas ejecutadas desde la raíz:

```text
node --test frontend/shared/config-device-status.test.js frontend/shared/config-dirty-state.test.js frontend/shared/dashboard-sensors.test.js
```

Resultado: 20 tests, 20 aprobados, 0 fallidos y 0 cancelados. Los cuatro casos
CP-RF13 nuevos verifican el endpoint y los estados, el timestamp independiente
de la última lectura, el refresco por evento y polling, y la limpieza del
intervalo.

Suite completa ejecutada desde `backend/` con `NODE_ENV=test` y la base aislada
en `127.0.0.1:5434/ecotrack_test`:

```text
npm.cmd run test:ci
```

Resultado observado: 683 tests, 651 aprobados, 0 fallidos, 1 cancelado,
0 omitidos y 31 TODO. La única cancelación fue `password-reset.integration.test.js`,
que alcanzó el timeout existente de 30 segundos durante la ejecución en
paralelo. Sin modificar esa suite, se ejecutó aislada:

```text
node --test src/test/password-reset.integration.test.js
```

Resultado aislado: 13 tests, 13 aprobados, 0 fallidos y 0 cancelados; duración
26956.6 ms. La suite completa no registró fallos de aserción. No se modificaron
timeouts ni aserciones; no se usaron Docker ni bases reales.

## Rediseño de Auditoría y controles CSV — 2026-12-07

Pruebas enfocadas ejecutadas desde la raíz:

```text
node --test frontend/shared/auditor-layout.test.js frontend/shared/export-controls.test.js frontend/shared/audit-alerts.test.js frontend/shared/historico-dashboard.test.js frontend/shared/device-selector.test.js frontend/shared/sidebar-role.test.js frontend/shared/role-routing.test.js
```

Resultado: 49 tests, 49 aprobados, 0 fallidos y 0 cancelados. Cobertura
añadida: `auditor-layout.test.js` incorpora 7 casos para pestañas y teclado,
filtros, ubicación del CSV, estilos responsive, acciones compactas y
recuperación accesible; `export-controls.test.js` incorpora 2 casos de bloqueo
por rango incompleto y prevención de activación por teclado/clic; y
`audit-alerts.test.js` incorpora 1 caso para recuperación ausente accesible.
También se actualizaron aserciones existentes de controles visibles y
accesibles.

Suite completa ejecutada una vez desde `backend/`, con `NODE_ENV=test` y la
base aislada en `127.0.0.1:5434/ecotrack_test`:

```text
npm.cmd run test:ci
```

Resultado observado: 691 tests, 659 aprobados, 0 fallidos, 1 cancelado,
0 omitidos y 31 TODO. Duración: 292574.0 ms. La única cancelación fue
`password-reset.integration.test.js`, por el timeout preexistente de 30000 ms
durante la ejecución completa. Ejecutada sola, sin cambios a la suite ni a sus
timeouts:

```text
node --test src/test/password-reset.integration.test.js
```

Resultado aislado: 13 tests, 13 aprobados, 0 fallidos y 0 cancelados;
duración observada por el proceso: 35065.2 ms (35.2 s). No hubo fallos de
aserción en la corrida completa ni se modificaron endpoints, backend,
timeouts o aserciones existentes. No se ejecutó Docker ni se usaron bases
reales.

## Consulta MCP de solo lectura — 2026-12-08

Prueba de integración ejecutada desde `backend/` con `.env.test` y base temporal
aislada en el puerto 5434:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-readonly.integration.test.js
```

Resultado observado: 4 tests, 4 aprobados, 0 fallidos y 0 cancelados. Cubre la
herramienta única `estado_dispositivos`, metadata, aislamiento A/B, admin/común,
rechazo de `platform_admin`, autenticación, límite de 300 filas, validación de
Host, auditoría fail-closed y límites por credencial/IP. Esta prueba es de
integración y no cambia los conteos de pruebas unitarias CP-RF existentes. La
conexión real desde Claude (T011) sigue pendiente y no se declara aprobada.

Suite completa ejecutada una vez desde `backend/` con `.env.test` y base de
pruebas aislada en el puerto 5434:

```text
npm.cmd run test:ci
```

Resultado observado: 705 tests, 673 aprobados, 0 fallidos, 1 cancelado y 31
TODO. La cancelación fue `password-reset.integration.test.js` por el timeout
existente de 30000 ms durante la suite. Ejecutada sola, sin modificar pruebas ni
timeouts:

```text
node --test src/test/password-reset.integration.test.js
```

Resultado aislado: 13 tests, 13 aprobados, 0 fallidos y 0 cancelados; duración
32906 ms. No hubo fallos de aserción en la suite completa.

### Auditoría transaccional de credenciales MCP — 2026-12-08

Prueba de integración ejecutada desde `backend/`, cargando únicamente
`.env.test` y usando base temporal aislada en el puerto 5434:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-credentials.integration.test.js
```

Resultado observado: 8 tests, 8 aprobados, 0 fallidos, 0 cancelados y 0 TODO.
La cobertura de integración verifica auditoría para creación y revocación, y
rollback de cada mutación cuando falla la escritura de auditoría. Esta prueba
no cambia los conteos de pruebas unitarias CP-RF existentes.

### Ciclo de vida y concurrencia de credenciales MCP — 2026-12-08

Pruebas focalizadas ejecutadas desde `backend/`, cargando únicamente
`.env.test` y usando bases temporales aisladas del puerto 5434:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-password-lifecycle.integration.test.js src/test/mcp-credentials.integration.test.js src/test/mcp-readonly.integration.test.js src/test/auth.test.js
node --test src/test/password-reset.integration.test.js
```

Resultado conjunto focalizado: 31 tests aprobados, 0 fallidos y 0 cancelados.
La suite preexistente `password-reset.integration.test.js`, ejecutada sin
cambios ni timeout nuevo, pasó 13/13 en 32.6 s. La nueva cobertura de
integración verifica los caminos de cambio propio y reset admin/plataforma,
revocación y auditoría atómicas, rollback cuando falla auditoría, bloqueo MCP
por estado de contraseña/cliente y concurrencia con autenticación/creación.
No se alteran los conteos unitarios CP-RF; se registra aquí como evidencia de
integración.

### Métodos HTTP y cierre de recursos MCP — 2026-12-08

Prueba focalizada ejecutada desde `backend/`, cargando únicamente
`.env.test` y usando una base temporal aislada del puerto 5434:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-readonly.integration.test.js src/test/mcp-password-lifecycle.integration.test.js
```

Resultado: 16 tests aprobados, 0 fallidos y 0 cancelados. Se verifica 405 y
`Allow: POST` para GET, HEAD, PUT, PATCH, DELETE, TRACE y PROPFIND, CONNECT en
el servidor HTTP, OPTIONS mediante CORS, y cierre de server/transport tanto al
finalizar la respuesta como al abortar el cliente durante una herramienta.

### Límites de ID y validación de hosts MCP — 2026-12-08

Prueba focalizada ejecutada desde `backend/`, cargando únicamente
`.env.test` y usando una base temporal aislada del puerto 5434:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-credentials.integration.test.js src/test/mcp-readonly.integration.test.js
```

Resultado: 18 tests aprobados, 0 fallidos y 0 cancelados. DELETE responde 404
para `0`, `-1`, `abc`, `007`, `2147483647`, `2147483648` y
`99999999999999999999`; el máximo `INTEGER` llega a la consulta y obtiene el
404 normal. La carga de `src/app` acepta hostname sin puerto, `[::1]` y URL
`https` con puerto; rechaza rutas, credenciales, `[::1]:8443` y listas con una
entrada inválida en cualquiera de las cuatro variables, con error saneado que
nombra la variable y no incluye el valor. La prueba end-to-end usa una sola
llamada a `spawnSync` con timeout de 20000 ms.

### Suite CI completa — 2026-12-08

La corrida reflejada aquí se ejecutó una sola vez desde `backend/`, cargando
únicamente `.env.test`:

```text
npm.cmd run test:ci
```

Resultado: 721 tests, 689 aprobados, 0 fallidos, 1 cancelado, 0 omitidos y 31
TODO (245779 ms). La única cancelación fue `password-reset.integration.test.js`
al alcanzar el timeout existente de 30000 ms. Los fallos previos de
`auth-first-login` (HTTP 500) y `realtime` (42P01, relación
`mcp_credentials` inexistente) quedaron corregidos en `03b1c15`, que aplica la
migración 030 a ambos fixtures temporales.

La suite se ejecutó sola para medir, sin modificar el test:

```text
node --test --test-timeout=120000 --test-concurrency=1 --test-reporter=spec src/test/password-reset.integration.test.js
```

Resultado aislado actual: 13/13 aprobados en 31,74 s. Una medición anterior
también completó 13/13 en 31,25 s. En las 2 corridas completas de `test:ci`
cuyo registro identifica el archivo, `password-reset.integration.test.js`
canceló al alcanzar el timeout existente de 30000 ms. Una corrida completa
anterior reportó 1 cancelación por timeout, pero el registro no identifica el
archivo y no se la atribuye aquí. Las dos mediciones aisladas superan el límite
por un margen pequeño (1,25 s y 1,74 s); no se modificó el test ni su timeout.

### Gestión MCP solo para admin — 2026-12-08

Pruebas de integración focalizadas ejecutadas secuencialmente desde `backend/`,
cargando solo `.env.test` y usando bases temporales aisladas en el puerto 5434:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-credentials.integration.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-password-lifecycle.integration.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-readonly.integration.test.js
```

Resultados observados: 12, 8 y 9 tests aprobados respectivamente; 0 fallidos,
0 cancelados y 0 TODO en cada archivo. Se verifica 401 sin sesión, 403 para
`comun` y `platform_admin` en crear/listar/revocar sin mutaciones, acceso admin,
DTO sin secreto/hash, vencimientos configurables y los escenarios MCP de
contraseña y rol común preexistentes. No se ejecutó `test:ci`; la interfaz de
Credenciales MCP se completó después en T031. Estos tests de integración no
cambian los conteos unitarios de CP-RF.

### Pestaña frontend de credenciales MCP — 2026-12-08

Prueba focalizada ejecutada desde `backend/`:

```text
node --test --test-timeout=30000 --test-concurrency=1 ../frontend/shared/api-credentials-tab.test.js
```

Resultado observado: 6 tests aprobados, 0 fallidos, 0 cancelados y 0 TODO. Se
verifica estructura ARIA de las pestañas y paneles, navegación con flechas,
Home/End, render por `textContent` con valores adversariales, ausencia de
persistencia del secreto y borrado del DOM/variable al cerrar, estado derivado
por revocación/vencimiento, vigencia numérica y manejo de 401/403/404. No se
ejecutó `test:ci` ni una validación con navegador/backend real.

### Guarda de puerto de pruebas MCP y default de Zod — 2026-12-08

Pruebas unitarias focalizadas ejecutadas desde `backend/`, sin cargar archivos
`.env` ni conectarse a PostgreSQL:

```text
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-test-support.test.js
node --test --test-timeout=30000 --test-concurrency=1 src/test/mcp-zod-compatibility.test.js
```

Resultados observados: 3 y 1 tests aprobados respectivamente; 0 fallidos,
0 cancelados y 0 TODO. Se verifica que el helper permite 5433 configurado para
CI y 5434 por defecto para local, exige que coincidan con `TEST_DATABASE_URL`
y rechaza 5432; el esquema MCP aplica `dias_vigencia: 90` por defecto. No se
ejecutaron pruebas de integración PostgreSQL ni `test:ci`.

### Homepage pública — 2026-12-14

Prueba focalizada ejecutada desde la raíz del repositorio:

```text
node --test --test-timeout=30000 --test-concurrency=1 frontend/shared/landing-page.test.js
```

Resultado observado: 4 tests aprobados, 0 fallidos, 0 cancelados y 0 TODO. Se
verifica que la página es pública y comunica el alcance de producto, que los
datos del mockup están rotulados como ejemplos, que las anclas tienen destinos,
que los tres Caddyfiles reescriben `/` a `landing.html` y mantienen los proxies
de frontend/backend, y que `index.html` y `login.html` siguen presentes.

La suite general se intentó desde la raíz con:

```text
npm test --prefix backend
```

La ejecución terminó con código 1: las suites de integración requieren
`TEST_DATABASE_URL` y varias pruebas HTTP no pudieron abrir listeners en
`0.0.0.0` (`EPERM`). El entorno no produjo un resultado completo de la suite,
por lo que no se registra como aprobada. El CLI de Caddy tampoco está instalado;
la ruta se validó mediante el test estático indicado arriba, no mediante el
parser oficial ni un navegador.
