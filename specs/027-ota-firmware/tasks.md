# Tasks: OTA del firmware (027)

Leyenda: `[P]` paralelizable · `US#` historia · cada tarea de código incluye su test.

## Fase 0: Spike (de menor a mayor riesgo)
- [ ] T001 Agregar `FIRMWARE_VERSION` única (reemplaza el `fw` hardcodeado) y compilar una línea base compatible. El número exacto queda sujeto a D-C.
- [ ] T002 Pendiente de hardware/toolchain: OTA con URL fija en local (`Update` + `HTTPClient` + `setCACert`); verificar en el core ESP32 3.3.10 la API real de `Update` y si `abort()` evita activar la partición.
- [ ] T003 Pendiente de hardware/toolchain: verificar `verifyRollbackLater()` y `esp_ota_mark_app_valid_cancel_rollback()` con un build que crashea (F3 manual).
- [ ] T004 Revisar sin implementar la autenticación de descarga:
  `enrolamiento.service.js:29-31` calcula SHA-256 UTF-8 del secreto de fábrica;
  `enrolamiento.service.js:39-52` exige dispositivo reclamado, enrolado una sola vez y compara contra
  `dispositivos_fabrica.factory_secret_hash`; `hashesEqual` usa `timingSafeEqual`
  (`enrolamiento.service.js:21-27`). Propuesta para D-A: reutilizar esa validación solo
  a través de un servicio compartido, sin guardar el secreto en claro ni registrarlo.
  Como alternativa, puede usarse una credencial derivada para descarga o una credencial
  expirable independiente. Cualquier credencial enviada en headers debe ser redactada
  en morgan/auditoría/logs y continuar limitada al release pendiente.

**CP0**

## Fase 1: Firmware (US1, US2, US3)
- [ ] T010 [P] `OtaDecision.h`: parseo y validación del desired + tabla de decisión (`tests/ota_decision_test.cpp`)
- [ ] T011 [P] `OtaState`: persistencia `otastate` (`lastVersion`, `lastResult`, `pendingFirmware`) con interfaz inyectable para test
- [ ] T012 `OtaUpdater`: descarga, SHA-256 en streaming, `abort()` ante hash o tamaño inválido, heap mínimo 40 KB, pausa de lecturas y cierre de MQTT durante la descarga
- [ ] T013 Hook de rollback: `verifyRollbackLater()`, criterio de sano (WiFi + enrolamiento 200 + MQTT + reporte), temporizador de 5 min
- [ ] T014 Integración en `.ino`: suscribir `ota/desired` QoS 1, publicar `ota/reported`, reporte posterior al reinicio (`applied` / `no_arranco_sano`)
- [ ] T015 Flags `ECOTRACK_TEST_CRASH_ON_BOOT` y `ECOTRACK_TEST_NEVER_HEALTHY` (solo pruebas)
- [ ] T016 Compilar perfil local y producción (F5)

**CP1**: tests de PC verdes y F1 a F4, F6 sobre equipo con el deseado publicado a mano por MQTT.

## Fase 2: Backend (US1, US3, US4, US5)
- [ ] T020 Migración `023_device_ota.sql` (023 está libre; no existe 026 ni una migración asociada) + prueba de migración
- [ ] T021 [P] Esquemas zod de desired y reported (`schemas.js`)
- [ ] T022 `deviceOta.service.js`: solicitud, estado derivado, reportes idempotentes, ordenamiento por versión
- [ ] T023 `mqtt/client.js`: publicar `ota/desired`, suscribir `ota/reported`, limpiar retenido en resultado terminal
- [ ] T024 Endpoints de `contracts/ota-api.md` (admin) con alcance por cliente
- [ ] T025 Endpoint de descarga con auth de dispositivo y autorización por OTA pendiente (stream, `Content-Length`, sin loguear secretos)
- [ ] T026 `scripts/register-firmware.js` (valida magic byte 0xE9 y tamaño ≤ 1966080)
- [ ] T027 Auditoría de solicitud y resultado
- [ ] T028 Baja y reasignación: cancelar OTA y limpiar retenido (reusar el flujo de 025)
- [ ] T029 Tests: ordenamiento, duplicados, versión vieja, dispositivo inactivo, 401/403/404/409/422

**CP2**: OTA completa disparada por API.

## Fase 3: Infra
- [ ] T030 `acl.conf`: permisos del backend en `ota/*`
- [ ] T031 `provision-mqtt-dynamic.js` y `verify-mqtt-dynamic-security.js`: ACL por dispositivo en `ota/*` y verificación de aislamiento
- [ ] T032 Volumen `FIRMWARE_DIR` en compose local y producción; variables en `.env.example`
- [ ] T033 `deploy-production-vm.sh`: migración 023 y volumen. **Backup de la base antes**
- [ ] T034 Verificar que Caddy sirve la descarga completa sin cortar por timeout

**CP3**

## Fase 4: Frontend (US4)
- [ ] T040 Sección "Firmware" en `configuracion.html`: versión corriendo, selector de release, Actualizar, estado y motivo
- [ ] T041 Eventos realtime del estado OTA (reusar `socketRegistry`)

**CP4**

## Fase 5: Cierre
- [ ] T050 Ejecutar F1 a F6 del quickstart y guardar la evidencia (serie + UI)
- [ ] T051 Probar el binario de producción contra la CA de producción antes de repartir
- [ ] T052 Documentar el procedimiento de publicación: compilar → exportar → registrar → disparar
- [ ] T053 Sección "Trabajo futuro" del informe: firma de imagen, lotes, buffer persistente, batería

**CP5**
