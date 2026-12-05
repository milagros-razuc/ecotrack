# Quickstart: probar la OTA en local

Requisitos: stack local arriba, ESP32 con NVS apuntando a la IP de la PC y
`ECOTRACK_FIRMWARE_PRODUCTION 0` (ver 014).

## 1. Generar el binario correcto

Arduino IDE → Sketch → **Exportar binario compilado**. Usar
`codigo-esp32-mosquitto.ino.bin`. **No** usar `.merged.bin` ni `.bootloader.bin`:
son para flashear por USB y no sirven para OTA.

## 2. Línea base

Flashear por USB un build `FIRMWARE_VERSION "1.2.0"`, la primera versión con
receptor OTA. Confirmar `fw":"1.2.0"` en las lecturas.

Los equipos que todavía tengan `1.1.x` no tienen receptor OTA y deben recibir
esta primera versión 1.2.0 por USB. No intentar enviarla por el mecanismo OTA
a una línea 1.1.x.

## 3. Registrar el release 1.2.1

Cambiar `FIRMWARE_VERSION` a `"1.2.1"`, exportar y registrar:

```powershell
node backend/scripts/register-firmware.js .\codigo-esp32-mosquitto.ino.bin 1.2.1
Get-FileHash .\codigo-esp32-mosquitto.ino.bin -Algorithm SHA256   # debe coincidir
```

## 4. Disparar

```powershell
# vía API (admin autenticado) o desde la UI
POST /api/dispositivos/ET-XXXX/ota  {"firmware":"1.2.1"}
```

Esperado en el serie: `OTA downloading`, `OTA hash ok`, reinicio, `OTA sano`,
`OTA applied`. Esperado en la UI: `pendiente → descargando → aplicada`, y `fw":"1.2.1"`.

## 5. Pruebas de falla

| ID | Cómo provocarla | Esperado |
|---|---|---|
| F1 Hash | En la base de pruebas, alterar con `UPDATE` el SHA-256 del release 1.2.1 | `failed / hash_no_coincide`; sigue en la versión anterior; no reinicia |
| F2 Corte | Detener el backend (`docker compose stop backend`) a mitad de descarga | `failed / descarga_fallida`; sigue en la versión anterior |
| F3 Crash | Build 1.2.2 con `ECOTRACK_TEST_CRASH_ON_BOOT 1` (llama `abort()` en `setup`) | Vuelve solo a la anterior; `failed / no_arranco_sano` |
| F4 No sano | Build 1.2.3 con `ECOTRACK_TEST_NEVER_HEALTHY 1` (no marca válido) | A los 5 min reinicia y vuelve; `failed / no_arranco_sano` |
| F5 Perfil | Compilar con `ECOTRACK_FIRMWARE_PRODUCTION 1` y verificar que usa `enroll_ca.production.h` | Compila; la OTA contra la CA local falla por certificado, no por otro motivo |
| F6 Bucle | Dejar el retenido tras F3 y reiniciar el equipo | No reintenta (versión ya procesada) |

Los flags `ECOTRACK_TEST_*` y los valores de prueba de `FIRMWARE_VERSION` se
usan solo en builds de prueba y no se commitean ni se dejan en `main`.

## 6. Limpieza
`FirmwareProfile.h` vuelve a su valor del repo antes de commitear (ver
`git update-index --skip-worktree` usado en 025).
