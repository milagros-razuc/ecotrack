# Plan: OTA del firmware (027)

## Arquitectura

```
Admin (UI) ──POST /ota──▶ Backend ──MQTT retained──▶ ESP32
                              ▲                          │ HTTPS + headers de dispositivo
                              │ ota/reported             ▼
                              └──────────────── GET /api/firmware/:v/download (Caddy → backend)
```

## Componentes

**Firmware** (`codigo-esp32-mosquitto/`)
- `OtaDecision.h`: funciones puras (parseo del desired, validación, decisión). Testeables en PC, igual que `ShadowInterval.h`.
- `OtaState.h/.cpp`: lectura/escritura del namespace NVS `otastate`.
- `OtaUpdater.h/.cpp`: descarga con `HTTPClient` + `NetworkClientSecure` (`setCACert`, sin `setInsecure`), escritura con `Update`, SHA-256 en streaming.
- `.ino`: suscripción a `ota/desired`, publicación en `ota/reported`, hook `verifyRollbackLater()`, chequeo de salud y temporizador de 5 min, constante `FIRMWARE_VERSION`.
- Reutilizar los helpers de parseo de `ShadowInterval.h` (no modificar `decideShadowDesired`).

**Backend** (`backend/`)
- Migración `023_device_ota.sql`: confirmada libre al listar las migraciones existentes
  (`014` a `022`; la última es `022_device_shadow.sql`). No hay `026-*` ni migración 026
  que la OTA deba heredar.
- `services/deviceOta.service.js`: solicitud, estado derivado, reportes, ciclo de vida.
- `mqtt/client.js`: suscribir `ota/reported`, publicar `ota/desired`.
- `routes/`: endpoints de `contracts/ota-api.md`; descarga con stream de archivo.
- `schemas.js`: zod de desired/reported.
- `scripts/register-firmware.js`: valida el `.bin`, calcula SHA-256 y tamaño, copia a `FIRMWARE_DIR`, inserta el release.
- Variables: `FIRMWARE_DIR`, `OTA_MIN_FIRMWARE_VERSION`, `OTA_NO_RESPONSE_TIMEOUT_SECONDS`.

**Infra**
- `mosquitto/config/acl.conf`: `topic write ecotrack/+/+/ota/desired` y `topic read ecotrack/+/+/ota/reported` para el backend.
- `scripts/provision-mqtt-dynamic.js` y `verify-mqtt-dynamic-security.js`: ACL por dispositivo en `ota/*`.
  Deben extenderse los roles reales `role-ET-*` con el patrón ya usado por
  `deviceShadowAclDefinitions` (`dynamicSecurity.service.js:109-132`):
  publish allowed en `ecotrack/+/{deviceId}/ota/reported` prioridad 10;
  subscribe allowed en `ecotrack/+/{deviceId}/ota/desired` prioridad 10;
  publish denied en `ecotrack/+/{deviceId}/ota/desired` prioridad 20.
  `provisionDevice()` debe incorporar las tres ACL OTA junto a las de shadow
  (`dynamicSecurity.service.js:172-198`). En `--acl-only`,
  `provision-mqtt-dynamic.js:264-326` debe comparar y agregar las ACL OTA faltantes
  a cada rol `role-ET-*` sin crear roles ni credenciales faltantes.
- `docker-compose` / `compose.production.yml`: volumen para `FIRMWARE_DIR`.
- `deploy-production-vm.sh`: migración 023 y volumen.

**Frontend** (`frontend/configuracion.html`)
- Sección "Firmware": versión corriendo, selector de release, botón Actualizar, estado y motivo.

## Fases y puntos de control

| Fase | Contenido | Punto de control |
|---|---|---|
| 0 Spike | Baseline con `FIRMWARE_VERSION`; OTA manual con URL fija en local | CP0: el equipo descarga, activa y reinicia en 1.2.0 |
| 1 Firmware | Decisión, estado, descarga + hash, rollback, integración MQTT | CP1: tests de PC verdes; F1 a F4 sobre el equipo con la OTA disparada a mano por MQTT |
| 2 Backend | Migración, servicio, API, MQTT, script de registro | CP2: OTA completa disparada por API |
| 3 Infra | ACL, volumen, deploy | CP3: `verify-mqtt-dynamic-security` cubre `ota/*` |
| 4 Frontend | Sección Firmware | CP4: OTA desde la UI |
| 5 Cierre | Perfil de producción, F5, documentación | CP5: lista para defensa |

Ajustar las fechas a la entrega real de diciembre. Si el tiempo aprieta, el
recorte permitido es el frontend (se dispara por API) y el DELETE de cancelación.
No se recorta: hash, rollback ni pruebas de falla.

## Riesgos principales
Ver `research.md`. El de mayor impacto es compilar producción con la CA local
(o al revés): se prueba el binario de producción antes de repartirlo.
