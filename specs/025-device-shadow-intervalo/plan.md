# Implementation Plan: Device Shadow e intervalo configurable

**Branch**: `025-device-shadow-intervalo` | **Date**: 2026-11-18 | **Spec**: [spec.md](./spec.md)

## Summary

Agregar un Device Shadow genérico para el intervalo de medición, con estado deseado
retained por dispositivo, reportes aplicados por firmware, versión monotónica,
estado derivado y trazabilidad en dashboard. Implementarlo por capas y desplegar
primero backend y broker compatibles antes de flashear firmware.

Las operaciones de baja y reasignación limpian el shadow vigente y publican un
payload retenido vacío en `desired`; el historial/auditoría se conserva. El plan
incluye además un simulador MQTT independiente y pruebas SC-006 de independencia
entre cambio de intervalo y buffer de lecturas.

## Technical Context

**Language/Version**: Node.js 20+, JavaScript ES2022; C++ Arduino/ESP32

**Primary Dependencies**: Express, PostgreSQL/pg, MQTT.js, Zod, Socket.io,
Mosquitto Dynamic Security, PubSubClient, Preferences API

**Storage**: PostgreSQL para shadow e historial; NVS del ESP32 para el intervalo

**Testing**: Node `node:test`, Docker/PostgreSQL/Mosquitto, pruebas unitarias del
firmware o una utilidad ejecutable equivalente

**Target Platform**: Docker Compose, navegador moderno, ESP32

**Performance Goals**: Confirmación online <=10 s; offline <=30 s tras
reconexión; sin respuesta a los 60 s configurables

**Constraints**: ACL por identidad y cliente; compatibilidad con firmware viejo;
no modificar lecturas pendientes ni duplicar lecturas

**Scale/Scope**: Hasta 50 dispositivos activos y al menos 5 clientes

**Rollout**: Aplicar primero migración y backend; aplicar luego las ACL de
shadow en la VM; flashear firmware nuevo solo después de validar el broker.
Los dispositivos con firmware viejo continúan publicando lecturas en sus tópicos
existentes sin cambios.

## Constitution Check

| Principle | Plan compliance |
|---|---|
| Modular boundaries | Rutas, servicios, persistencia, MQTT y realtime separados |
| Secure by default | Sesión y rol validados; credenciales fuera de git |
| Validated contracts | Zod y validación firmware para 10-3600 |
| Testable changes | Pruebas unitarias e integración por capa |
| Reliable operation | Desired retenido, confirmación versionada y reenvío |
| Tenant isolation | Consultas/realtime por cliente y 404 indistinguible |
| Auditable access | Cambios y rechazos auditados sin secretos |

No gate violations are expected.

## Project Structure

### Documentation

```text
specs/025-device-shadow-intervalo/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
```

### Implementation surfaces

```text
backend/
├── migrations/022_device_shadow.sql
└── src/
    ├── routes/dispositivos.js
    ├── services/deviceShadow.service.js
    ├── mqtt/client.js
    └── realtime/socketRegistry.js

backend/scripts/
├── simulate-device-shadow.js
└── provision-mqtt-dynamic.js

codigo-esp32-mosquitto/
├── DeviceConfig.cpp/h
└── codigo-esp32-mosquitto.ino

frontend/
├── configuracion.html
└── shared/

mosquitto/
└── config/
```

**Structure Decision**: Conservar el monolito existente y separar el shadow en
rutas, servicio, persistencia, integración MQTT y realtime.

## Implementation Sequence

1. **Backend y persistencia**: migración, transacciones, autorización,
   404 indistinguible, auditoría e integración de baja/reesignación.
2. **Broker y ACL**: credenciales Dynamic Security, desired retained,
   reported y compatibilidad con lecturas del firmware viejo.
3. **Estado derivado**: sincronizado, pendiente, rechazado, sin respuesta y
   no soportado, con timeout configurable y eventos realtime.
4. **Firmware**: NVS, límites locales, reporte al reconectar y buffer intacto.
5. **Dashboard**: detalle solo lectura para común y edición para roles
   autorizados, estado realtime e historial.

## Deployment Plan

1. Reconstruir la imagen Mosquitto (incluyendo `mosquitto/config/acl.conf` y
   `mosquitto/config/mosquitto.conf`) o montar ambos archivos por bind mount
   antes de iniciar el backend nuevo. La imagen actual copia ambos archivos y
   el compose no los monta desde el repositorio.
2. Reiniciar Mosquitto con el backend fuera de servicio solo el tiempo necesario,
   y verificar las ACL del usuario backend: read reported y write desired.
3. Ejecutar la migración 022 y desplegar el backend nuevo sin exigir al firmware
   viejo que conozca shadow. Probar subscribes/granted 128 y publications.
4. Mantener las ACL reales de firmware antiguo y agregar solo las ACL nuevas:
   un dispositivo ecotrack-et-* no debe perder `lecturas` ni recibir otros shadow.
5. Mantener el firmware viejo flasheado: continuará enviando lecturas y se verá
   como no soportado hasta actualizar.
6. Actualizar firmware por lotes y verificar NVS, reporte, retained desired y
   confirmación.
7. Revertir el flujo shadow quitando las ACL nuevas y deteniendo publicaciones
   desired si aparece un incidente; conservar la migración e historial.

## Complexity Tracking

No unresolved constitution violations.
