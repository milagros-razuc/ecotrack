# Tasks: Sincronización horaria resiliente sin bloquear capturas

**Input**: Design documents from `/specs/027-sincronizacion-horaria-resiliente/`

**Prerequisites**: `spec.md` aprobado, `plan.md`, `research.md`, `data-model.md`, `contracts/lecturas-mqtt.md`

**Testing**: Incluir pruebas automatizadas focalizadas descritas en el plan y verificaciones manuales con ESP32 para NTP/TLS.

## Phase 1: Contrato y persistencia backend

**Purpose**: Preparar el backend para recibir y conservar la marca opcional antes de desplegar el firmware nuevo.

- [X] T001 [P] Extender `lecturaMqttSchema` con `tsEstimado` opcional y exigir `ts` cuando sea `true` en `backend/src/schemas.js`.
- [X] T002 [P] Crear la migración idempotente `backend/migrations/023_lecturas_timestamp_estimado.sql` con `timestamp_estimado BOOLEAN NOT NULL DEFAULT false`.
- [X] T003 Persistir `tsEstimado` como `timestamp_estimado` y conservar `false` para payloads legacy en `backend/src/services/lecturas.service.js`.
- [X] T004 Exponer `timestamp_estimado` en los selectores de historial y última lectura usados por backend, sin cambiar la UI.
- [X] T005 Agregar pruebas de esquema MQTT para ausencia, `false`, `true` válido y `true` sin `ts` en `backend/src/test/`.
- [X] T006 Agregar pruebas de migración y persistencia para lecturas estimadas y payloads legacy en `backend/src/test/`.

## Phase 2: User Story 1 - Capturar mientras se espera la primera sincronización (P1)

**Goal**: Mantener la captura periódica y el buffer RAM cuando aún no existe hora válida, sin iniciar MQTT/TLS.

**Independent Test**: Con WiFi disponible y NTP bloqueado, comprobar que las capturas continúan hasta 360 entradas; MQTT/TLS no se inicia y el buffer se reinicia al reiniciar el ESP32.

- [X] T007 Actualizar `ReadingBufferEntry` en `codigo-esp32-mosquitto/ReadingBuffer.h` para conservar mediciones, base temporal (`unix` o `monotonic`) y valor temporal.
- [X] T008 Cambiar la captura y su integración con `ReadingBuffer` en `codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino` para guardar `millis()` cuando el reloj aún no se sincronizó.
- [X] T009 Separar la captura del estado de conexión MQTT/TLS en `codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino`, evitando conexiones antes de una hora válida y preservando la validación CA/TLS existente.
- [X] T010 Mantener el límite FIFO de 360 entradas y registrar descartes por capacidad y por antigüedad máxima de 24 horas en el firmware.
- [X] T011 Agregar pruebas host para el buffer mixto (timestamp Unix y monotónico), límite FIFO y descarte por antigüedad en `codigo-esp32-mosquitto/tests/reading_buffer_test.cpp`.
- [ ] T012 Verificar en placa que, sin NTP, la captura continúa, no se inicia MQTT/TLS y el buffer volátil se pierde tras reinicio.

## Phase 3: User Story 2 - Recuperar hora con servidor alternativo y reintentos (P1)

**Goal**: Probar NTP en orden, con timeout no bloqueante por host y reintento periódico tras el fallo de ambos.

**Independent Test**: Simular fallo del primario y disponibilidad del secundario; luego simular fallo de ambos y comprobar logs y reintento a los 60 segundos, mientras siguen las capturas.

- [X] T013 Implementar la máquina de estados NTP primaria/secundaria/reintento en `codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino`, con 10 segundos por host y sin esperas activas.
- [X] T014 Registrar el resultado de cada servidor y reintentar 60 segundos después del fallo del servidor secundario.
- [X] T015 Conservar la marca de hora válida durante una interrupción temporal de WiFi en el arranque actual y resincronizar en segundo plano en `codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino`.
- [ ] T016 Verificar con placa la secuencia primario/secundario, el reintento después del fallo de ambos y la habilitación de MQTT/TLS únicamente con hora válida.

## Phase 4: User Story 3 - Entregar las lecturas acumuladas tras sincronizar (P1)

**Goal**: Reconstruir la hora de capturas monotónicas al sincronizar, transmitir FIFO por TLS y conservar la calidad del timestamp en backend.

**Independent Test**: Retener varias capturas monotónicas, sincronizar NTP, comprobar que los timestamps reflejan sus deltas monotónicos reales, se envían en orden y llegan con `timestamp_estimado = true`.

- [X] T017 Guardar el ancla UTC/monotónica al sincronizar y convertir cada entrada monotónica a Unix UTC al formar el payload en `codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino`.
- [X] T018 Añadir `tsEstimado: true` solo a capturas cuya fecha se reconstruyó; mantener sin marca las capturas con hora sincronizada directa.
- [X] T019 Vaciar el buffer en orden FIFO y retirar una entrada solo cuando `publish()` la acepte; descartar con log entradas que excedan 24 horas antes de publicar.
- [X] T020 Agregar pruebas host del cálculo de timestamps desde el ancla monotónica, incluyendo múltiples intervalos de captura, en `codigo-esp32-mosquitto/tests/reading_buffer_test.cpp`.
- [ ] T021 Probar el flujo integrado ESP32 → MQTT/TLS → backend para muestras estimadas y directas, y comprobar su persistencia en PostgreSQL.

## Phase 5: Documentación y cierre

- [X] T022 [P] Actualizar `specs/005-asegurar-canal-mqtt/` para documentar que TLS espera hora válida y mantiene la validación CA.
- [X] T023 [P] Actualizar `specs/006-continuidad-lecturas/` con el almacenamiento monotónico pre-NTP, la retención máxima y el vaciado FIFO.
- [X] T024 [P] Actualizar `README.MD` con servidores NTP, orden, timeout, reintento y comportamiento ante falta de hora.
- [X] T025 Revisar que el contrato en `specs/027-sincronizacion-horaria-resiliente/contracts/lecturas-mqtt.md` coincida con implementación, migración y documentación.

## Dependencies & Execution Order

- Fase 1 debe quedar desplegada antes de distribuir firmware con `tsEstimado`.
- Fase 2 establece el almacenamiento de timestamps monotónicos; Fase 3 resuelve sincronización y habilitación segura de MQTT/TLS.
- Fase 4 depende de las fases 1, 2 y 3.
- Fase 5 puede avanzar en paralelo con las fases técnicas, y se cierra después de verificar el comportamiento implementado.
- Dentro de la fase 1, T001 y T002 pueden comenzar en paralelo; T003 depende del contrato y del esquema, T004 depende de la columna, y T005/T006 verifican sus respectivos cambios.
- Las tareas con `[P]` tocan archivos distintos y pueden ejecutarse en paralelo.

## Implementation Strategy

1. Implementar y desplegar primero schema, migración y persistencia del backend, manteniendo compatibilidad con payloads existentes.
2. Implementar el buffer y la captura pre-NTP; luego añadir la máquina NTP con failover no bloqueante.
3. Añadir la conversión monotónica, `tsEstimado` y vaciado FIFO; verificar el recorrido completo antes de actualizar dispositivos.
4. Mantener fuera de alcance cambios al hardware, al tópico MQTT, al broker, a las ACL, a la UI y al comportamiento síncrono de `mqtt.connect()` después de obtener hora válida.
