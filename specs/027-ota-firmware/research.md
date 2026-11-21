# Research: OTA

## Verificado (2026-11-21)

| Hecho | Evidencia |
|---|---|
| Core Arduino-ESP32 3.3.10, placa ESP32 de 4 MB | log de compilación, `flash-id` |
| Sketch 1.163.895 B (59 %) de 1.966.080 B | salida del compilador |
| Tabla propia `partitions.csv`: nvs 0x9000, otadata 0xE000, app0 0x10000, app1 0x1F0000 (0x1E0000 c/u), littlefs 0x3D0000 | archivo de la carpeta del sketch |
| La NVS no cambia de lugar al sumar OTA | misma tabla |
| `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE=y` y `CONFIG_APP_ROLLBACK_ENABLE=y`; anti-rollback desactivado | `sdkconfig` del core |
| Librería `Hash` (SHA256Builder) ya enlazada en el build | log de compilación |
| El desired del shadow acepta solo `key == "measurement_interval"` con valor entero | `ShadowInterval.h` |

## Evidencia real adicional del repositorio

- Migraciones: `014` a `022`; el último archivo es
  `backend/migrations/022_device_shadow.sql`. No existe `backend/migrations/023_*`
  ni un paquete `specs/026-*`. La migración propuesta puede usar 023.
- El secreto de fábrica se valida con SHA-256 y `crypto.timingSafeEqual` en
  `backend/src/services/enrolamiento.service.js:21-27,29-52`.
- Las ACL dinámicas existentes tienen el patrón que debe reutilizarse:
  publish reported por el dispositivo en prioridad 10, subscribe desired en
  prioridad 10 y deny explícito de publish desired en prioridad 20
  (`backend/src/services/dynamicSecurity.service.js:109-132,172-198`).
- El script `--acl-only` ya descubre los roles `role-ET-*` y aplica
  `deviceShadowAclDefinitions` sin crear roles ni credenciales faltantes
  (`scripts/provision-mqtt-dynamic.js:264-326`). OTA debe integrarse ahí.
- El equipo obtiene `serverHost` y `deviceId` de NVS
  (`codigo-esp32-mosquitto/DeviceConfig.cpp:45-52`), arma HTTPS con el puerto
  configurado por perfil (`EnrollmentClient.cpp:16-20,71-74`) y usa el
  `deviceId` como MQTT client_id
  (`codigo-esp32-mosquitto.ino:449-455,541-547`).
- El cliente del shadow extrae el `client_id` del segundo segmento del topic
  en `parseShadowDesiredTopic` y solo acepta su dispositivo
  (`codigo-esp32-mosquitto/ShadowInterval.h:24-49`;
  `codigo-esp32-mosquitto.ino:215-223`). OTA debe seguir el mismo patrón.
- MQTT está configurado con `setBufferSize(512)` en varias rutas de arranque y
  reconexión (`codigo-esp32-mosquitto.ino:472-473,553-554,678-680`).

## Pendiente de hardware/toolchain (Fase 0)

T002 no se puede cerrar desde el repositorio: exige flashear por USB, descargar
desde una URL fija HTTPS y observar el comportamiento del particionado. Hay que
verificar en ESP32 con Arduino-ESP32 3.3.10:

1. Cargar un binario con `Update.begin(size)`, escribir con `HTTPClient`,
   validar y llamar `Update.end()`; además comprobar qué ocurre si primero
   se llama `Update.abort()`.
2. Confirmar que `abort()` evita que `Update.end()` marque o active la partición.
3. Registrar el resultado real de `Update.getError()` / estado de partición.
4. Confirmar que el payload desired cabe en el buffer actual de 512 bytes,
   midiendo el topic recibido más el JSON real.

T003 no se puede cerrar sin hardware: cargar un build de prueba que llame
`verifyRollbackLater()` o `esp_ota_mark_app_valid_cancel_rollback()` según el
flujo implementado, provocar un crash en `setup()` y comprobar que el bootloader
revierte, activa la partición anterior y reporta el estado. No inventar el
resultado hasta ejecutar la prueba.

## Boceto mínimo de prueba para hardware

```cpp
// Build de prueba local:
// FIRMWARE_VERSION "1.2.0"
// ECOTRACK_TEST_CRASH_ON_BOOT 1

void setup() {
  verifyRollbackLater(); // comprobar API real del core
  if (ECOTRACK_TEST_CRASH_ON_BOOT) {
    abort();
  }
}
```

Secuencia: flashear por USB la línea anterior, registrar 1.2.0 por OTA, arrancar
el build con el flag de crash, observar reinicio y partición activa por serie,
vuelve a la línea anterior y confirmar el reporte `failed/no_arranco_sano`.
Usar primero un sketch sin abortar para validar el API y luego la variante con
`abort()`; no dejar los flags en `main`.

## Decisiones

**D1. Topic propio `ota/desired` / `ota/reported`, no la clave `firmware` del shadow.**
El shadow actual tiene `desired_value INTEGER 10-3600`, una versión por
dispositivo y un firmware que decide por `latestAppliedVersion` /
`latestRejectedVersion` y rechaza cualquier otra `key`. Meter OTA ahí obliga a
cambiar el esquema, mezclar contadores de versión y tocar un flujo ya
validado. Un topic propio reusa el patrón (retenido, versión, reporte,
idempotencia) sin riesgo para el intervalo.

**D2. El mensaje trae `firmware`, `sha256` y `size`; la URL la arma el equipo.**
Evita que un mensaje MQTT apunte la descarga a otro host. Combinado con CA
fija y SHA-256, reduce la superficie de ataque.

**D3. SHA-256 calculado en streaming con SHA256Builder mientras se escribe.**
Se compara antes de `Update.end()`; si no coincide, `Update.abort()`. `Update`
solo trae MD5 nativo, y MD5 no sirve como control de integridad acá.

**D4. Estado de OTA en NVS, namespace `otastate`, separado de `ecotrack`.**
Guarda `lastVersion`, `lastResult`, `pendingFirmware`. Un `nvs.bin` regrabado
borra todo y deja el equipo sin historial: es aceptable, se reevalúa en el
próximo deseado.

**D5. Criterio de "sano" + temporizador de 5 min.**
El bootloader solo revierte ante reinicio. Un firmware colgado sin crashear
no reinicia solo, por eso el temporizador.

**D6. El backend limpia el retenido al recibir un resultado terminal.**
Defensa en profundidad: el equipo ya ignora versiones procesadas (RF-09).

**D7. Sin reanudación de descarga.** Un corte aborta y reporta `failed`; el
admin reintenta.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Heap insuficiente con TLS + descarga | Pausar publicación de lecturas y cerrar MQTT durante la descarga |
| Bucle de reinicio por deseado retenido | RF-09 + D6 |
| Subir `.merged.bin` en vez de `.ino.bin` | Script de registro valida el magic byte 0xE9 y el tamaño ≤ 1.966.080 |
| Firmware de producción apunta a CA local (o al revés) | Compilar y probar ambos perfiles; F5 |
