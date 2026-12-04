# Implementation Plan: Sincronización horaria resiliente sin bloquear capturas

**Branch**: `027-sincronizacion-horaria-resiliente` | **Date**: 2026-12-04 | **Spec**: [spec.md](./spec.md)

## Summary

Agregar al firmware una máquina de estados NTP con `pool.ntp.org` como principal, `time.cloudflare.com` como respaldo y reintento a los 60 segundos después de fallar ambos. Desacoplar la captura del requisito de hora para TLS: antes de la primera sincronización el ESP32 sigue capturando en RAM, pero no abre MQTT/TLS hasta que pueda validar el certificado. Tras NTP, reconstruye timestamps desde el tiempo monotónico de cada captura y etiqueta esas lecturas con `tsEstimado: true`. El backend persiste el indicador en una columna con default compatible y mantiene la validación de `ts` de 24 horas.

## Technical Context

**Language/Version**: C++ con Arduino-ESP32 en firmware; JavaScript ES2022/Node.js 20+ en backend.

**Primary Dependencies**: `WiFi`, `WiFiClientSecure`, `PubSubClient`, `time.h`, `ReadingBuffer`; backend Express, Zod, MQTT.js y `pg`.

**Storage**: Buffer volátil en RAM del ESP32; PostgreSQL para lecturas y marca `timestamp_estimado`.

**Testing**: Pruebas C++ host para buffer/cálculo monotónico; Node `node:test` para esquema, migración, persistencia, compatibilidad legacy y reglas diferidas; verificación manual de NTP/TLS con placa.

**Target Platform**: ESP32 con WiFi; backend/PostgreSQL/Mosquitto en Docker Compose.

**Project Type**: Firmware IoT y backend web existente.

**Performance Goals**: En espera NTP, mantener la cadencia configurada de captura; intentar el servidor alternativo tras 10 segundos sin sincronización con el primario; iniciar el siguiente ciclo 60 segundos después de fallar el secundario.

**Constraints**: Sin RTC ni hardware nuevo; máximo 360 entradas y 24 horas para buffer previo a la primera sincronización; MQTT/TLS solo con hora válida y CA actual; sin cambio de tópico, ACL ni credenciales; los payloads legacy siguen válidos.

**Scale/Scope**: Un ESP32 individual; payload MQTT y tabla `lecturas`; hasta 360 muestras retenidas por dispositivo.

## Constitution Check

- **Modular Boundaries**: el firmware conserva captura, conectividad y buffer en las estructuras existentes; el backend valida en `schemas.js`, persiste mediante `lecturas.service.js` y migra PostgreSQL con el runner existente.
- **Secure By Default**: aprobado; MQTT/TLS no se inicia con hora inválida, CA se conserva y no se añade ruta insegura.
- **Validated Data Contracts**: aprobado con el campo opcional booleano `tsEstimado`; `true` requiere `ts`; los mensajes legacy sin la marca mantienen valor por defecto `false`.
- **Testable Changes**: requiere pruebas focalizadas para el algoritmo de conversión, el esquema MQTT y la migración/persistencia, además de verificación física NTP/TLS.
- **Reliable and Observable Operation**: fallos NTP por host, reintentos y descartes de antigüedad deben registrarse; la migración es repetible y payload antiguo sigue aceptándose.
- **Tenant Isolation**: no cambia la asociación de cliente ni las reglas de consulta/ACL.
- **Requirements Traceability**: RF22/RF23, RI16, RD02/RD07, RE03/RE05 y RNF22; relaciona specs 005 y 006.

**Gate result**: aprobado para avanzar a la descomposición en tareas. `tsEstimado` está definido como campo opcional del payload, obligatorio cuando la fecha se reconstruye, y persistido en backend con valor `false` para mensajes existentes. Durante implementación se medirá el uso real de RAM del buffer ampliado.

## Phase 0: Research summary

Los hallazgos detallados están en [research.md](./research.md). El firmware actual bloquea funcionalmente la captura en `verifyingMqtt`, configura solo `pool.ntp.org`, reutiliza el retry de MQTT (3 s) para NTP y no añade al buffer muestras sin hora. El buffer tiene 360 entradas y guarda únicamente `ts`. El backend acepta `ts` opcional, inserta su valor o la hora de recepción y limita antigüedad a 24 horas. La migración más reciente es 022.

La implementación debe validar el mecanismo de cambio secuencial de hostname SNTP con la versión Arduino-ESP32 del build del repo; no se debe asumir que una lista de servidores produce el orden de failover exigido.

## Phase 1: Design

### Firmware

1. Separar el estado de adquisición de sensores del estado NTP y de conexión MQTT/TLS. Tras WiFi, iniciar capturas sin esperar el primer NTP.
2. Crear estado NTP con `idle`, `primary`, `secondary`, `retry_wait` y `synced`. Intentar un host por vez, comprobar una notificación de sincronización observada en el arranque actual junto con `time(nullptr)`, usar timeout de 10 segundos por host y un timer de 60 segundos después de fallar ambos.
3. No borrar el indicador “reloj sincronizado en este arranque” durante una pérdida temporal de WiFi. Iniciar resincronización en fondo; tras reboot, volver a exigir NTP.
4. Cambiar `ReadingBufferEntry` para representar origen temporal y el valor (Unix o `millis()`), con capacidad fija. Capturas sin hora se guardan en RAM; capturas sincronizadas conservan su `ts` exacto.
5. Guardar el ancla UTC/monotónica al sincronizar. Al formar el payload de una entrada monotónica, convertir el delta real a Unix y añadir `tsEstimado: true`.
6. Descartar con log, antes de la publicación, las entradas estimadas con más de 24 horas. Mantener FIFO y no retirar una entrada cuando `publish()` devuelve falso.
7. No ejecutar MQTT/TLS antes de una hora válida ni permitir `setInsecure`. La llamada síncrona `mqtt.connect()` posterior a NTP queda fuera de esta iteración; medir y reportar su efecto separado sobre la cadencia.

### Backend y contrato

1. Extender `lecturaMqttSchema` con `tsEstimado: z.boolean().optional()` y regla de consistencia: `true` necesita `ts`.
2. Agregar migración idempotente 023 con `lecturas.timestamp_estimado BOOLEAN NOT NULL DEFAULT false`, siguiendo el patrón del migration runner.
3. Extender `insertarLectura` para persistir el valor; cuando falte, guardar `false`.
4. Mantener validación de antigüedad, selección de lecturas, particiones, alertas y eventos. El nuevo indicador no cambia el tratamiento de lecturas diferidas.
5. Las respuestas de historial y última lectura exponen la nueva columna de forma aditiva; la UI actual puede ignorarla.

### Documentation and rollout

Actualizar `specs/005`, `specs/006`, `README.MD` y el contrato de esta feature. Aplicar primero backend/migración compatible; después flashear firmware. El backend acepta antes el nuevo campo y la columna default protege payloads legacy. No se requiere cambio de broker, ACL, topología ni hardware.

## Data model and contracts

- Modelo: [data-model.md](./data-model.md).
- Contrato MQTT: [contracts/lecturas-mqtt.md](./contracts/lecturas-mqtt.md).
- Buffer permanece volátil y FIFO; `timestamp_estimado` default false en PostgreSQL.

## Project Structure

### Documentation (this feature)

```text
specs/027-sincronizacion-horaria-resiliente/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── lecturas-mqtt.md
```

### Source Code

```text
codigo-esp32-mosquitto/
├── codigo-esp32-mosquitto.ino
├── ReadingBuffer.h
└── tests/reading_buffer_test.cpp

backend/
├── migrations/023_lecturas_timestamp_estimado.sql
├── src/schemas.js
├── src/services/lecturas.service.js
└── src/test/

README.MD
specs/005-asegurar-canal-mqtt/
specs/006-continuidad-lecturas/
```

**Structure Decision**: reutilizar el firmware ESP32, buffer, schema de ingesta y servicio SQL existentes. No crear un servicio de tiempo separado ni modificar frontend/broker.

## Risks and rollout constraints

- La hora reconstruida es aproximada por deriva; marcar y persistir `tsEstimado`.
- La diferencia `millis()` solo se usa dentro del mismo arranque y con una ventana máxima menor a su rollover; el buffer volátil se pierde al reiniciar.
- El límite backend de 24 h se valida otra vez antes de cada publicación para que el vaciado largo no retire muestras rechazadas.
- Una llamada síncrona `mqtt.connect()` puede retrasar captura luego de obtener NTP; queda expresamente fuera de alcance y no debe confundirse con espera NTP.
- Compatibilidad progresiva: desplegar primero backend y migración, después firmware actualizado.
