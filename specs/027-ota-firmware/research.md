# Research: OTA

## Verificado (2026-11-21)

| Hecho | Evidencia |
|---|---|
| Core Arduino-ESP32 3.3.10, placa ESP32 de 4 MB | log de compilación, `flash-id` |
| Sketch 1.163.895 B (59 %) de 1.966.080 B | salida del compilador |
| Tabla propia `codigo-esp32-mosquitto/partitions.csv`: nvs 0x9000/0x5000, otadata 0xE000/0x2000, app0 0x10000/0x1E0000, app1 0x1F0000/0x1E0000, littlefs 0x3D0000/0x20000 | archivo real de la carpeta del sketch |
| La NVS no cambia de lugar al sumar OTA | misma tabla |
| `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE=y` y `CONFIG_APP_ROLLBACK_ENABLE=y`; anti-rollback desactivado | `sdkconfig` del core |
| Librería `Hash` (SHA256Builder) ya enlazada en el build | log de compilación |
| El desired del shadow acepta solo `key == "measurement_interval"` con valor entero | `ShadowInterval.h` |

La partición real está en `codigo-esp32-mosquitto/partitions.csv`, no en una
tabla implícita: NVS 0x9000/0x5000, otadata 0xE000/0x2000, app0 y app1
0x1E0000 bytes cada una. El `.bin` máximo por slot es 1.966.080 bytes. No se
debe cambiar el esquema ni mover NVS: perdería la identidad de fábrica. T008
verifica el tamaño con margen antes de registrar el release.

## Evidencia real adicional del repositorio

- Migraciones: `014` a `022`; el último archivo es
  `backend/migrations/022_device_shadow.sql`. No existe `backend/migrations/023_*`
  y existe `specs/026-seccion-clientes-platform/`, confirmada sin relación ni
  modificación por 027. La migración propuesta puede usar 023.
- El secreto de fábrica se valida con SHA-256 y `crypto.timingSafeEqual` en
  `backend/src/services/enrolamiento.service.js:21-27,29-52`.
- Las ACL dinámicas existentes tienen el patrón que debe reutilizarse:
  publish reported por el dispositivo en prioridad 10, subscribe desired en
  prioridad 10 y deny explícito de publish desired en prioridad 20
  (`deviceShadowAclDefinitions` y `provisionDevice()` en
  `backend/src/services/dynamicSecurity.service.js`).
- La definición legacy de shadow no incluye `publishClientReceive`; OTA agrega
  esa ACL para que Mosquitto entregue `ota/desired` al suscriptor autorizado,
  sin cambiar las ACL de shadow.
- El script `--acl-only` descubre roles `role-ET-*` y agrega solo definiciones
  OTA faltantes; no crea roles ni credenciales ni modifica las ACL de shadow.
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

**D8. Credencial de descarga sin transporte por MQTT retenido.**
Se recomienda que el desired retenido contenga release, versión, hash y tamaño,
pero nunca el token. Tras recibir el desired, el firmware llama a un endpoint
autenticado con `deviceId + deviceSecret` para reclamar el ticket. El secreto se
valida contra `dispositivos_fabrica.factory_secret_hash` con SHA-256 y
`timingSafeEqual`, igual que el enrolamiento. El backend genera
`crypto.randomBytes(32)` en cada reclamación válida, guarda solo su hash SHA-256,
expiración y uso, y lo entrega en la respuesta de esa reclamación. El token usado
en HTTPS se valida con comparación en tiempo constante.

Alternativas evaluadas:
- **(a) Incluir el token en el desired retenido.** Pros: el firmware puede
  descargar sin una segunda solicitud. Contras: el secreto queda en el broker,
  puede republicarse, subsistir hasta que expire y quedar disponible a cualquier
  rol con acceso histórico al canal.
- **(b) Endpoint de reclamación autenticado.** Pros: MQTT solo lleva metadatos,
  el token se entrega recién cuando el equipo lo necesita y queda limitado por
  `expires_at`/`used_at`. Contras: exige un contrato de autenticación HTTP del
  dispositivo y reintentos ante caída de red.
- **(c) Token firmado/autodetectado.** Pros: menos estado. Contras: requiere una
  clave privada o secreto compartido que la arquitectura actual no posee, agrega
  rotación y no aporta ventaja suficiente.

Se recomienda (b). Un reinicio del equipo conserva el desired como trabajo
pendiente, pero NVS evita repetir una versión ya procesada. Una reconexión del
backend republica por T007 solo metadatos; el firmware reclama un ticket vigente
solo si todavía no procesó el job. El vencimiento del ticket lo invalida sin
cancelar la OTA: el equipo puede reclamar otro. La cancelación limpia el desired
retenido e invalida el ticket.

## Caddy: descarga y registro

Los tres archivos (`caddy/Caddyfile`, `caddy/Caddyfile.local` y
`caddy/Caddyfile.production`) no configuran actualmente directivas `log` ni
timeouts. T034 debe verificar que la descarga completa de 1,2 MB no se corta.
Si se agrega logging en el futuro, se deben redactar los encabezados
`X-Device-Secret` y `X-OTA-Token`.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Heap insuficiente con TLS + descarga | Pausar publicación de lecturas y cerrar MQTT durante la descarga |
| Bucle de reinicio por deseado retenido | RF-09 + D6 |
| Subir `.merged.bin` en vez de `.ino.bin` | Script de registro valida el magic byte 0xE9 y el tamaño ≤ 1.966.080 |
| Firmware de producción apunta a CA local (o al revés) | Compilar y probar ambos perfiles; F5 |

## Etapa B: decisiones de implementación

- Los timeouts OTA son `OTA_HTTP_CONNECT_TIMEOUT_MS=15000`,
  `OTA_HTTP_READ_TIMEOUT_MS=15000` sin progreso y
  `OTA_DOWNLOAD_TOTAL_TIMEOUT_MS=240000`. La sonda y las peticiones HTTP usan
  el mismo CA y puerto de `EnrollmentClient`; con credenciales ya guardadas,
  la verificación de este arranque usa `GET /health` (200), nunca repite el
  enrolamiento de un dispositivo ya enrolado.
- Los reportes usan QoS 0, desvío aprobado respecto del QoS 1 escrito en
  `contracts/mqtt-ota.md`; no son retained.
- `firmware_invalido` no publica reporte ni marca `lastHandledVersion`: el
  esquema Zod de `otaReportedSchema` exige SemVer en `firmware`, por lo que el
  backend rechazaría ese reporte. Los rechazos por hash o tamaño sí incluyen el
  firmware SemVer validado del desired.
- Los tests de PC verifican el flujo puro. Sin hardware no se consideran
  verificados el comportamiento real de Preferences/Update, los errores de
  escritura/abort ni el rollback del bootloader.
