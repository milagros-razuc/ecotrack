# Tasks: Device Shadow e intervalo configurable

**Input**: Design documents from `/specs/025-device-shadow-intervalo/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Organization**: Las tareas se agrupan por historia de usuario para que cada incremento sea implementable y verificable de forma independiente.

## Phase 1: Setup

- [X] T001 Confirmar la lista de migraciones 016+ y el orden de ejecución en backend/scripts/run-migrations.js
- [X] T002 Crear el contrato de esquema MQTT de shadow en backend/src/schemas.js con validación 10-3600 y version entero
- [X] T003 Agregar variables de entorno documentadas para intervalo de fábrica, timeout 60 s y firmware mínimo shadow en .env.example
- [X] T004 [P] Crear backend/scripts/simulate-device-shadow.js con los escenarios iniciales versions y duplicate, usando credenciales externas

## Phase 2: Foundational

**Purpose**: Infraestructura que bloquea todas las historias de usuario.

**CRITICAL**: No iniciar historias hasta completar esta fase.

- [X] T005 Crear la migración repetible backend/migrations/022_device_shadow.sql con tablas device_shadow y device_shadow_history
- [X] T006 Agregar índices únicos y FKs de device_shadow por dispositivo y clave en backend/migrations/022_device_shadow.sql
- [X] T007 [P] Implementar data access transaccional con SELECT FOR UPDATE para desired_version en backend/src/services/deviceShadow.service.js
- [X] T008 [P] Implementar Zod para desired/reportado/rechazo según specs/025-device-shadow-intervalo/contracts/mqtt-shadow.md en backend/src/schemas.js
- [X] T009 Actualizar provisionDevice en backend/src/services/dynamicSecurity.service.js con ACL exactas de lecturas, desired subscribe y reported publish; mantener compatibilidad con firmware viejo y planificar ACL reales ecotrack-et-* con cliente_id
- [X] T010 [P] Agregar pruebas unitarias de ACL de desired/reported y compatibilidad con lecturas en backend/src/test/dynamic-security.service.test.js
- [X] T011 [P] Suscribir el backend a ecotrack/+/+/shadow/reported y publicar desired retained desde backend/src/mqtt/client.js
- [X] T012 Agregar helpers de estado derivado sincronizado, pendiente, rechazado, sin respuesta y no soportado en backend/src/services/deviceShadow.service.js
- [X] T013 [P] Configurar emisión Socket.io por cliente desde backend/src/realtime/socketRegistry.js para shadow actualizado
- [X] T014 Agregar pruebas de migración repetible, arranque y rollback SQL en backend/src/test/device-shadow.test.js

**Checkpoint**: Persistencia, validación, MQTT, ACL y realtime base listos.

## Phase 3: User Story 1 - Ver estado deseado y reportado (Priority: P1) MVP

**Goal**: Mostrar deseado, reportado, fecha y estado de sincronización a roles autorizados.

**Independent Test**: Un reporte MQTT válido actualiza el detalle y el dashboard lo muestra sincronizado sin recarga.

### Tests for User Story 1

- [X] T015 [P] [US1] Agregar contrato de GET /api/dispositivos/:codigo/shadow en backend/src/test/device-shadow.test.js
- [X] T016 [P] [US1] Agregar integración de reporte MQTT válido y emisión realtime en backend/src/test/device-shadow.test.js
- [X] T017 [P] [US1] Agregar prueba de usuario comun con acceso solo lectura al detalle en backend/src/test/device-shadow.test.js

### Implementation for User Story 1

- [X] T018 [P] [US1] Implementar consulta tenant-safe del shadow en backend/src/services/deviceShadow.service.js
- [X] T019 [US1] Implementar GET /api/dispositivos/:codigo/shadow con 404 indistinguible en backend/src/app.js
- [X] T020 [US1] Emitir shadow actualizado al room cliente y a platform admins desde backend/src/mqtt/client.js
- [X] T021 [P] [US1] Renderizar desired, reported, reportedAt y syncState solo lectura en frontend/configuracion.html
- [X] T022 [P] [US1] Agregar estado visual de sincronizado, pendiente, rechazado, sin respuesta y no soportado en frontend/shared/app.js
- [X] T023 [US1] Ocultar controles de cambio al rol comun y mantener GET visible en frontend/configuracion.html

**Checkpoint**: US1 entregable con lectura, realtime y aislamiento por cliente.

## Phase 4: User Story 2 - Cambiar intervalo con dispositivo online (Priority: P1)

**Goal**: Permitir cambios autorizados versionados y confirmar aplicación online.

**Independent Test**: Cambiar 60â†’30 s, recibir reportado versionado y ver sincronizado; reiniciar conserva el valor.

### Tests for User Story 2

- [X] T024 [P] [US2] Agregar pruebas de rol admin/comun/platform_admin y 404 cross-cliente en backend/src/test/device-shadow.test.js
- [X] T025 [P] [US2] Agregar prueba de dos cambios concurrentes con último valor y desired_version monotónica en backend/src/test/device-shadow.test.js
- [X] T026 [P] [US2] Agregar prueba de reporte con desired_version vieja que no sincroniza en backend/src/test/device-shadow.test.js
- [X] T027 [P] [US2] Agregar prueba SC-006 backend de lecturas únicas, ordenadas y sin descarte al cambiar intervalo en backend/src/test/device-shadow.test.js

### Implementation for User Story 2

- [X] T028 [US2] Implementar PUT/PATCH measurement_interval con entero 10-3600 y 400 sin 500 en backend/src/services/deviceShadow.service.js
- [X] T029 [US2] Implementar route de cambio con admin del cliente y platform_admin en backend/src/app.js
- [X] T030 [US2] Incrementar desired_version dentro de transacción SELECT FOR UPDATE y auditar antes/after en backend/src/services/deviceShadow.service.js
- [X] T031 [US2] Publicar desired con retained QoS 1 en ecotrack/{cliente}/{dispositivo}/shadow/desired desde backend/src/mqtt/client.js
- [X] T032 [US2] Procesar reported/applied solo si identidad, cliente y desired_version coinciden en backend/src/mqtt/client.js
- [X] T033 [US2] Ignorar reportes duplicados y fuera de orden sin alterar el estado vigente en backend/src/services/deviceShadow.service.js
- [X] T034 [P] [US2] Agregar el control de intervalo con rango 10-3600 y confirmación para roles autorizados en frontend/configuracion.html
- [X] T035 [US2] En baja lógica eliminar el shadow vigente y publicar por retained QoS 1 un payload de cero bytes en desired, sin borrar device_shadow_history en backend/src/services/dispositivos.service.js
- [X] T036 [US2] Integrar limpieza del desired retenido al reclamar o reasignar el dispositivo y crear un snapshot nuevo sin herencia en backend/src/services/dispositivos.service.js; dejar planteadas las ACL reales ecotrack-et-* con cliente_id sin quitar lecturas legacy
- [X] T037 [P] [US2] Verificar después de baja/reesignación que el payload desired retenido sea de cero bytes y que un suscriptor nuevo no reciba ningún mensaje retenido; comprobar el nuevo cliente no recibe la configuración anterior en backend/src/test/device-shadow.test.js
- [ ] T038 [US2] Después de T004 y de las pruebas backend verdes, persistir el intervalo aplicado en NVS y restaurarlo tras reinicio en codigo-esp32-mosquitto/DeviceConfig.cpp
- [ ] T039 [US2] Después de T004 y de las pruebas backend verdes, agregar el temporizador configurable sin tocar ReadingBuffer ni el flujo de lecturas en codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino
- [ ] T040 [US2] Después de T004 y de las pruebas backend verdes, reportar al reconectar value, result=applied y desired_version aplicada desde codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino
- [ ] T041 [P] [US2] Después de T004 y de las pruebas backend verdes, agregar prueba firmware SC-006 que interval 30/10/3600 no modifica head, tail, size ni order en codigo-esp32-mosquitto/tests/reading_buffer_test.cpp

**Checkpoint**: US2 completa el cambio online, confirmación versionada y persistencia.

## Phase 5: User Story 3 - Cambiar intervalo con dispositivo offline (Priority: P1)

**Goal**: Conservar desired retained y entregar solo la última versión al reconectar.

**Independent Test**: Cambiar offline, reconectar y verificar aplicación confirmada en menos de 30 s.

### Tests for User Story 3

- [ ] T042 [P] [US3] Agregar prueba de desired retained entregado al reconectar en backend/src/test/mqtt-shadow.integration.test.js
- [ ] T043 [P] [US3] Agregar prueba de varios cambios offline aplicando solo desired_version más alta en backend/src/test/device-shadow.test.js
- [ ] T044 [P] [US3] Extender backend/scripts/simulate-device-shadow.js con el escenario offline retained y verificar la entrega al reconectar

### Implementation for User Story 3

- [ ] T045 [US3] Mantener el último desired válido como retained QoS 1 y recrearlo tras reconnect del backend en backend/src/mqtt/client.js
- [ ] T046 [US3] Después de T042-T044 verdes, suscribir el dispositivo a su único desired topic y ignorar desired de otros clientes en codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino
- [ ] T047 [US3] Después de T042-T044 verdes, aplicar solo el desired version más reciente en el firmware y persistir antes de confirmar en codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino
- [ ] T048 [US3] Después de T042-T044 verdes, reenviar reported al reconectar y periódicamente si no recibió confirmación en codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino
- [ ] T049 [US3] Después de T042-T044 verdes, evitar reset del ReadingBuffer al aplicar interval en codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino

**Checkpoint**: US3 completa offline, retained delivery y reconexión.

## Phase 6: User Story 4 - Rechazo y falta de respuesta (Priority: P2)

**Goal**: Representar rechazo del firmware y ausencia de confirmación sin perder applied value.

**Independent Test**: Publicar intervalo inválido directo por MQTT y ver rechazado; simular online sin confirmación y ver sin respuesta a 60 s.

### Tests for User Story 4

- [ ] T050 [P] [US4] Agregar prueba de reporte rejected con reason sin cambiar reported_value anterior en backend/src/test/device-shadow.test.js
- [ ] T051 [P] [US4] Agregar prueba de timeout configurable de 60 s y criterio online a dos intervalos, mínimo 30 s en backend/src/test/device-shadow.test.js
- [ ] T052 [P] [US4] Agregar prueba de confirmación tardía que vuelve desde sin respuesta a sincronizado en backend/src/test/device-shadow.test.js
- [ ] T053 [P] [US4] Agregar prueba integrada MQTT que publica desired inválido directo y verifica rechazo firmware en backend/src/test/mqtt-shadow.integration.test.js
- [ ] T054 [P] [US4] Extender backend/scripts/simulate-device-shadow.js con el escenario reject y publicar el valor inválido por el canal real del broker

### Implementation for User Story 4

- [ ] T055 [US4] Después de T050-T054 verdes, validar el desired recibido en firmware con límites 10-3600 y conservar reported_value anterior ante rechazo en codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino
- [ ] T056 [US4] Después de T050-T054 verdes, publicar reported reject con reason y desired_version en codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino
- [ ] T057 [US4] Derivar sin respuesta solo si pendiente, online y elapsed timeout >= 60 s configurable en backend/src/services/deviceShadow.service.js
- [ ] T058 [US4] Derivar no soportado por firmware menor a 1.1.0 o por no reportar shadow tras conectar en backend/src/services/deviceShadow.service.js
- [ ] T059 [US4] Procesar rejected en backend/src/mqtt/client.js sin sincronizar desired ni borrar reported_value
- [ ] T060 [US4] Emitir cambios rechazado/sin respuesta/no soportado en tiempo real desde backend/src/mqtt/client.js

**Checkpoint**: US4 completa estados negativos y confirmación tardía.

## Phase 7: User Story 5 - Consultar historial (Priority: P2)

**Goal**: Mostrar quién cambió qué valor, cuándo y cuál fue el resultado.

**Independent Test**: Dos cambios y un rechazo producen historial completo con actor, cliente, valores y motivo.

### Tests for User Story 5

- [ ] T061 [P] [US5] Agregar contrato de GET /api/dispositivos/:codigo/shadow/history en backend/src/test/device-shadow.test.js
- [ ] T062 [P] [US5] Agregar prueba tenant-safe de historial cross-cliente en backend/src/test/device-shadow.test.js
- [ ] T063 [P] [US5] Agregar pruebas de auditoría de cambios, rechazo y baja/reesignación en backend/src/test/auditoria.test.js

### Implementation for User Story 5

- [ ] T064 [US5] Registrar accepted/rejected/reported/synced append-only en device_shadow_history desde backend/src/services/deviceShadow.service.js
- [ ] T065 [US5] Implementar GET de historial con actor, cliente, previous_value, new_value, reason y created_at en backend/src/routes/dispositivos.js
- [ ] T066 [US5] Renderizar historial del intervalo en frontend/configuracion.html sin exponer secretos
- [ ] T067 [US5] Integrar cambios y rechazos con el servicio existente backend/src/services/auditoria.service.js

**Checkpoint**: US5 completa trazabilidad y consulta segura.

## Phase 8: Lifecycle, ACL rollout y Polish

**Purpose**: Completar baja/reesignación, simulador completo, despliegue y validación final.

- [ ] T068 [P] Extender backend/scripts/simulate-device-shadow.js con los escenarios restantes y conservar versions, duplicate, reject y offline ejecutables con credenciales externas
- [ ] T069 [P] Agregar escenario test de credenciales de dos dispositivos que no leen/escriben shadow ajeno en backend/src/test/mqtt-acl.integration.test.js
- [X] T070 Extender scripts/verify-mqtt-dynamic-security.js y scripts/provision-mqtt-dynamic.js para desired/reported y lecturas existentes
- [ ] T071 Actualizar scripts de despliegue para migración/backend antes de ACL shadow en la VM en scripts/deploy-production-vm.sh
- [ ] T072 Documentar el rollout VM, rollback ACL y compatibilidad firmware viejo en README.MD y specs/025-device-shadow-intervalo/quickstart.md
- [ ] T073 Ejecutar backend npm test y suite firmware, revisar SC-001 a SC-007 en specs/025-device-shadow-intervalo/quickstart.md
- [ ] T074 Revisar ausencia de secretos, payloads vacíos en baja y que las lecturas legacy siguen publiándose sin cambios
- [X] T075 [P] Registrar cambios aceptados del shadow dentro de la misma transacción mediante registrarEnTransaccion, sin auditar la v1 de sistema
- [X] T076 [P] Registrar rechazos HTTP de validación mediante registrar con valor rechazado y actor_tipo
- [X] T077 Auditar baja de dispositivo dentro de la transacción y registrar limpieza retenida con console.info
- [X] T080 [P] Auditar reclamar_dispositivo dentro de la transacción de reclamar() mediante registrarEnTransaccion (parámetro actor opcional), quitar la llamada a registrar de la ruta POST /api/dispositivos, y agregar pruebas de reclamo válido, 409 repetido, rollback por fallo de auditoría y reclamar() sin actor, en backend/src/services/dispositivos.service.js, backend/src/routes/dispositivos.js y backend/src/test/auditoria.test.js
- [X] T081 Publicar el desired retenido al reclamar y republicar desde la base todos los desired vigentes al (re)conectar el backend al broker, tolerando fallos de publish sin romper el reclamo ni el PATCH, en backend/src/services/dispositivos.service.js, backend/src/mqtt/client.js y backend/src/test/
- [X] T078 [P] Verificar aislamiento de registros shadow en GET /api/auditoria con clientes distintos
- [X] T079 [P] Agregar pruebas de comportamiento para PATCH aceptado, primer PATCH, rechazo, rollback y aislamiento

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: Sin dependencias.
- **Foundational (Phase 2)**: Depende de Setup y bloquea todas las historias.
- **US1-US5 (Phases 3-7)**: Dependen de Foundational y pueden desarrollarse en paralelo una vez definida la data layer.
- **Polish (Phase 8)**: Depende de todas las historias requeridas.

### User Story Dependencies

- **US1**: Independiente; puede usar cambios y reportes mock.
- **US2**: Depende de la foundation y comparte shadow/reporting con US1.
- **US3**: Depende de US2 y la entrega retained; independiente del dashboard.
- **US4**: Depende de US1/US2 para estados y reportes.
- **US5**: Depende de US2/US4 para los eventos de historial.

### Within Each User Story

- Escribir tests antes de implementación.
- Migración/modelo antes de servicios.
- Servicios antes de routes/MQTT/UI.
- Integración realtime después del estado derivado.

## Parallel Opportunities

- T002, T004 y T008 pueden ejecutarse en paralelo.
- En US1: T015-T017 pueden ejecutarse juntas y después T021-T022.
- En US2: T024-T027, T034 y T035-T037 son paralelos a T028-T033.
- En US3: T042-T044 prueban escenarios antes de T045-T049.
- En US4: T050-T054 pueden correr juntas; firmware y backend se pueden trabajar en paralelo.
- En US5: T061-T063 antes de T064-T067.
- Polish: T068-T070 pueden ejecutarse en paralelo.

## Parallel Example: User Story 1

```text
T015 Contract test
T016 MQTT integration test
T017 Common-user read-only test
T021 Detail UI
T022 State badges
```

## Parallel Example: User Story 2

```text
T024 Authorization tests
T025 Concurrency test
T026 Old-version report test
T034 Dashboard interval control
T041 Firmware buffer SC-006 test
```

## Implementation Strategy

### MVP First

1. Completar Setup y Foundational.
2. Completar US1: detalle, reportado y realtime.
3. Validar US1 independiente.
4. Continuar con US2 como incremento principal de control remoto.

### Incremental Delivery

1. Foundation â†’ shadow persistible.
2. US1 â†’ visibilidad.
3. US2 â†’ configuración online.
4. US3 â†’ configuración offline.
5. US4 â†’ rechazo y sin respuesta.
6. US5 â†’ historial/auditoría.
7. Polish â†’ lifecycle y despliegue seguro.

## Notes

- Las tareas marcadas [P] afectan archivos o verificaciones distintas.
- Las tareas de historia usan [US1] a [US5].
- Setup, Foundational y Polish no llevan etiqueta de historia.
- Validar cada checkpoint antes de avanzar.
