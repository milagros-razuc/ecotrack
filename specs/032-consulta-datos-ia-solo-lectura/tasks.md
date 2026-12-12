# Tareas: Consulta de datos por IA (solo lectura)

**Entrada**: documentos de diseño en `specs/032-consulta-datos-ia-solo-lectura/`.

**Pre-requisitos**: `spec.md`, `plan.md`, `research.md`, `data-model.md` y `contracts/mcp-tools.md`.

**Pruebas**: Cada tarea nombra su prueba asociada. PostgreSQL de pruebas local usa 5434; CI usa 5433 mediante `MCP_TEST_DATABASE_PORT`. El helper solo permite esos puertos, conserva el rechazo de 5432 y limpia las bases temporales por caso. No usar Docker ni bases reales.

**Alcance aprobado para esta ejecución**: T001-T003, T005-T010 y T030-T031. T004 (pantalla de Mi cuenta) queda reemplazada por T031 en la página API Pública. T011 (conexión real desde Claude) queda pendiente.

**Correcciones aprobadas posteriores**: T025-T028 están completadas y commiteadas.

**Orden de entrega**: entregar primero credenciales personales gestionables solo por admin y el esqueleto MCP de una sola herramienta (`estado_dispositivos`), incluyendo auth, aislamiento, rate limit y auditoría estricta. Verificar conexión real desde Claude. No empezar otras herramientas hasta aprobar ese gate.

## Fase 1: MVP de credencial y conexión (US1 y US2)

**Objetivo**: conectar desde un cliente MCP real con credencial individual y consultar solo el estado del cliente autenticado.

**Prueba independiente**: credencial de usuario de prueba, Claude conectado por HTTPS y única herramienta `estado_dispositivos`; demostrar auditoría estricta, roles, aislamiento entre A/B y rechazo de `platform_admin`.

- [X] T001 [US1] Crear pruebas de integración de credenciales personales —admin, límite de dos activas, hash/prefijo, vencimiento, secreto mostrado una vez, pertenencia, revocación inmediata y carrera de creación— en `backend/src/test/mcp-credentials.integration.test.js`.
- [X] T002 [US1] Añadir la migración repetible `backend/migrations/030_mcp_credentials.sql` para credenciales personales; asociar y comprobar idempotencia, índices, claves foráneas y ausencia de CHECK restrictivo en `auditoria.actor_tipo` con `backend/src/test/mcp-credentials-migration.test.js`.
- [X] T003 [US1] Implementar servicio y rutas autenticadas para crear, listar y revocar credenciales propias; la autorización admin-only y sus contratos se completan en T030, con pruebas en `backend/src/test/mcp-credentials.integration.test.js`.
- [X] T004 [US1] Cancelar la pantalla de gestión MCP en Mi cuenta por decisión de producto; la pestaña Credenciales MCP de API Pública la reemplaza en T031. No añadir una pantalla duplicada en `frontend/configuracion.html`.
- [X] T005 [US2] Añadir versiones exactas de `@modelcontextprotocol/server@2.4.0`, `@modelcontextprotocol/express@2.0.2`, `@modelcontextprotocol/node@2.1.2` y alias aislado `zod4: npm:zod@4.6.7` en `backend/package.json`/`backend/package-lock.json`; fijar `hono@4.13.16` y `@hono/node-server@2.1.6` mediante overrides. Registrar fechas, antigüedad y comparación de `npm audit` antes/después en `specs/032-consulta-datos-ia-solo-lectura/quickstart.md`.
- [X] T006 [US2] Comprobar que la dependencia compartida `zod` no cambia y el alias MCP resuelve exactamente 4.6.7 sin romper esquemas existentes en `backend/src/test/mcp-zod-compatibility.test.js`; ejecutar también `backend/src/test/schemas.test.js`.
- [X] T007 [US2] Añadir pruebas del endpoint Streamable HTTP para autenticación, herramienta única de estado, metadatos, límites, roles y auditoría fail-closed en `backend/src/test/mcp-readonly.integration.test.js`; probar además cliente A contra dispositivo B y `platform_admin`.
- [X] T008 [US2] Implementar handler MCP autenticado que registre exclusivamente `estado_dispositivos` y reutilice el servicio de estado con proyección permitida en `backend/src/routes/mcp.routes.js` y `backend/src/services/mcp-readonly.service.js`; satisfacer `backend/src/test/mcp-readonly.integration.test.js`.
- [X] T009 [US2] Configurar límites de 100 solicitudes/5 min por credencial y 300/5 min por IP en la ruta MCP sin aplicar el limitador de cliente de la API Pública; comprobar reinicio/aislamiento de contadores y respuestas 429 en `backend/src/test/mcp-readonly.integration.test.js`.
- [X] T010 [US2] Verificar en la suite focalizada que si falla la auditoría el handler no devuelve contenido, usando fallo simulado y consulta de respuesta vacía en `backend/src/test/mcp-readonly.integration.test.js`.
- [ ] T011 [US2] Probar manualmente una conexión real de Claude al endpoint MCP HTTPS de test con la credencial personal y documentar cliente, fecha, resultado y evidencia saneada en `specs/032-consulta-datos-ia-solo-lectura/quickstart.md`; si exige OAuth en lugar de clave en header, marcar las fases restantes bloqueadas y volver a producto.

**Gate**: no empezar US3/US4 hasta que T011 conecte desde Claude con la credencial aceptada. Si el cliente exige OAuth, detenerse y pedir nueva decisión.

## Fase 2: Resumen de período y última lectura (US3)

**Objetivo**: entregar resumen SQL agregado y una única lectura puntual limitada por dispositivo/rango.

**Prueba independiente**: valores sembrados distinguibles producen promedio, mínimo, máximo y conteos exactos; la última lectura retorna cero o una fila; ninguna consulta devuelve series crudas.

- [ ] T012 [US3] Añadir pruebas de contrato para campos exactos de `resumen_periodo` y `ultima_lectura`, rango obligatorio, filtros de dispositivo/variable, fechas inclusivas de Buenos Aires y tope de 90 días en `backend/src/test/mcp-read-tools.integration.test.js`.
- [ ] T013 [US3] Implementar `resumen_periodo` con SQL por dispositivo/variable y cálculos server-side de promedio, mínimo, máximo y cantidad en `backend/src/services/mcp-readonly.service.js`; probar contra datos conocidos, múltiples dispositivos y tenant en `backend/src/test/mcp-read-tools.integration.test.js`.
- [ ] T014 [US3] Implementar `ultima_lectura` para un solo dispositivo y rango con lista fija `dispositivo_codigo`, `timestamp`, `temperatura`, `humedad`, `luminosidad`, `timestamp_estimado` en `backend/src/services/mcp-readonly.service.js`; probar una fila máxima, ausencia de `l.*` y aislamiento en `backend/src/test/mcp-read-tools.integration.test.js`.
- [ ] T015 [US3] Añadir `rangoAplicado`, `zonaHoraria` y `fechaGeneracion` a respuestas históricas y snapshots en `backend/src/services/mcp-readonly.service.js`; verificar límites locales y metadata en cada herramienta en `backend/src/test/mcp-read-tools.integration.test.js`.
- [ ] T016 [US3] Rechazar resultados de más de 300 filas sin entregar parcial en `backend/src/services/mcp-readonly.service.js`; probar resultado de 300 permitido y 301 rechazado en `backend/src/test/mcp-read-tools.integration.test.js`.

## Fase 3: Alertas y umbrales (US4)

**Objetivo**: exponer alertas agrupadas y configuración de umbrales como lectura, sin filas individuales ni datos personales.

**Prueba independiente**: alertas de diferentes estados y recuperaciones resultan en grupos/cálculos esperados; umbrales son snapshots propios; comentarios y usuarios nunca aparecen.

- [ ] T017 [US4] Añadir pruebas de agrupación de alertas por dispositivo/variable/estado y duración de recuperación, con filas recuperadas y sin `recuperada_en`, rango y zona horaria en `backend/src/test/mcp-alert-thresholds.integration.test.js`.
- [ ] T018 [US4] Implementar `resumen_alertas` en `backend/src/services/mcp-readonly.service.js` con conteos y duraciones agregadas SQL, sin filas individuales, comentarios, usuarios ni acciones; satisfacer `backend/src/test/mcp-alert-thresholds.integration.test.js`.
- [ ] T019 [US4] Implementar `umbrales_configurados` como snapshot sin rango histórico y con lista fija de campos en `backend/src/services/mcp-readonly.service.js`; probar admin/común, tenant y exclusión de campos no permitidos en `backend/src/test/mcp-alert-thresholds.integration.test.js`.
- [ ] T020 [US4] Validar nombres y ubicaciones adversariales como datos no confiables, excluyendo comentarios y evitando que campos de respuesta cambien instrucciones o descripciones MCP en `backend/src/test/mcp-prompt-data.test.js`.

## Fase 4: Aceptación transversal y regresión

**Objetivo**: verificar límites, protección de datos y trazabilidad antes del despliegue.

**Prueba independiente**: aislamiento por cliente, matriz de roles, privacidad y suites focalizada y backend contra base de test aislada.

- [ ] T021 Verificar el límite de 100/5 min por credencial y 300/5 min por IP en pruebas con credenciales separadas y una IP compartida en `backend/src/test/mcp-readonly.integration.test.js`.
- [ ] T022 Ejecutar matriz de aislamiento cliente A/B y roles admin, común y `platform_admin` en PostgreSQL de test puerto 5434; comprobar cero filas cruzadas y registrar el comando/resultado en `specs/032-consulta-datos-ia-solo-lectura/quickstart.md`.
- [ ] T023 Ejecutar tests focalizados MCP, credenciales, aislamiento, auditoría y umbrales, y luego la suite backend con base de test aislada; actualizar `docs/trazabilidad-unitarias.md` solo si cambia el mapeo o estado de ejecución.
- [ ] T024 Confirmar que no se filtran secretos, hashes, datos de Telegram, usuarios, comentarios, resultados de consulta o lecturas crudas fuera del contrato con pruebas de respuesta en `backend/src/test/mcp-readonly.integration.test.js`.

## Fase 5: Correcciones de seguridad y ciclo de vida MCP

- [X] T025 Hacer transaccionales la creación y revocación de credenciales junto con `registrarEnTransaccion`; probar éxito y rollback sin secreto ni `204` cuando falla auditoría en `backend/src/test/mcp-credentials.integration.test.js`.
- [X] T026 Revocar credenciales al cambiar/restablecer contraseña, rechazar creación o uso con cambio obligatorio pendiente y rechazar MCP para cliente inactivo; cubrir flujos y concurrencia en `backend/src/test/mcp-password-lifecycle.integration.test.js` y ejecutar `backend/src/test/password-reset.integration.test.js` sin modificarlo ni subir su timeout.
- [X] T027 Limitar `/api/mcp` a POST, devolver `405` con `Allow: POST` para los demás métodos y cerrar server/transport idempotentemente al terminar o abortar; probar métodos y limpieza en `backend/src/test/mcp-readonly.integration.test.js`.
- [X] T028 Validar IDs `INTEGER` y configuración Host al arrancar, con rechazo de hostname con puerto sin esquema y errores saneados; probar límites y configuración en `backend/src/test/mcp-credentials.integration.test.js` y `backend/src/test/mcp-readonly.integration.test.js`.

## Fase 6: Fixtures de contraseña

- [X] T029 Aplicar `030_mcp_credentials.sql` en los fixtures temporales de `backend/src/test/auth-first-login.integration.test.js` y `backend/src/test/realtime.test-support.js`, y capturar stderr saneado al fallar el cambio de contraseña; verificar con `backend/src/test/auth-first-login.integration.test.js` y `backend/src/test/realtime.integration.test.js`.

## Fase 7: Gestión MCP para admin y pestaña API

**Objetivo**: permitir que solo admin gestione sus credenciales personales, con vencimiento validado, y ofrecer esa gestión en API Pública sin duplicar la pantalla de Mi cuenta.

**Prueba independiente**: comprobar 401 sin sesión, 403 para común y `platform_admin` en crear/listar/revocar sin mutaciones, éxito admin, propiedad propia entre dos admins, lista sin secreto/hash y vencimientos 30/90/180 con 90 por defecto; verificar pestaña accesible, navegación de teclado y render seguro sin dependencias nuevas.

- [X] T030 [US1] Restringir creación, listado y revocación de credenciales MCP al rol `admin`, incluir nombre del cliente vigente y aceptar `dias_vigencia` 30/90/180 (90 por defecto); probar autorización, ausencia de mutaciones y DTO en `backend/src/test/mcp-credentials.integration.test.js`.
- [X] T031 [US1] Reemplazar T004 con la pestaña Credenciales MCP en `frontend/api-keys.html`, con tabla, creación, revocación, secreto efímero y render seguro; probar ARIA/teclado y seguridad DOM en `frontend/shared/api-credentials-tab.test.js`, y documentar el flujo en `specs/032-consulta-datos-ia-solo-lectura/quickstart.md`.

## Fase 8: Compatibilidad del helper MCP con el puerto de CI

**Objetivo**: alinear la guarda de las bases temporales MCP con los puertos de prueba local y CI sin permitir el puerto PostgreSQL por defecto.

**Prueba independiente**: el helper permite únicamente 5433 o 5434 cuando coinciden con `TEST_DATABASE_URL`, rechaza 5432 y el esquema de credencial aplica `dias_vigencia: 90` por defecto.

- [X] T032 Alinear `MCP_TEST_DATABASE_PORT` de `.github/workflows/ci-deploy.yml` con la guarda de `backend/src/test/mcp-test-support.js`; probar 5433/5434 permitidos y 5432/mismatch rechazados en `backend/src/test/mcp-test-support.test.js`, y el default 90 en `backend/src/test/mcp-zod-compatibility.test.js`.

## Dependencias

- US1 precede US2: la herramienta MCP requiere credencial personal emitida y revocable.
- US2 es la compuerta de compatibilidad: US3/US4 no comienzan hasta superar la conexión real de Claude.
- US3 y US4 dependen del handler/autenticación MVP y de la auditoría estricta establecida en US2.
- T005/T006 se completan dentro del MVP antes de implementar el handler MCP; T011 es el gate previo a US3/US4.
- Las pruebas de migración y de credenciales se aíslan en base desechable del puerto local 5434 o CI 5433; el resto de tests usa fixtures únicos y limpieza explícita.

## Oportunidades de paralelismo

- T001 (contrato de credenciales) puede desarrollarse en paralelo con el diseño UI de T004 solo si no se modifica el mismo archivo.
- En US3, pruebas de rango/cálculo y diseño de salida se pueden preparar en paralelo, pero la herramienta depende del contrato ya acordado.
- En US4, pruebas de agregados de alertas y pruebas de umbrales pueden prepararse en paralelo; las implementaciones comparten `mcp-readonly.service.js` y deben integrarse secuencialmente.
- La configuración exacta de dependencias y la prueba de compatibilidad de Zod se completan en T005/T006 antes de implementar el handler MCP.

## Estrategia MVP

1. Credencial personal de admin en la página API Pública, tabla/migración, tests aislados.
2. Endpoint Streamable HTTP con autenticación, auditoría fail-closed, rate limit y una herramienta: `estado_dispositivos`.
3. Prueba real desde Claude por HTTPS. **Detenerse si el cliente requiere OAuth**; reabrir la decisión antes de continuar.
4. Después del gate, completar resumen/última lectura; luego alertas y umbrales.
5. Ejecutar límites, auditoría, privacidad, aislamiento, matriz de roles y suite de regresión; registrar evidencia real.
