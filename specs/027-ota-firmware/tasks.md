# Tasks: OTA del firmware (027)

Leyenda: `[P]` paralelizable · `US#` historia · cada tarea de código incluye su test.

## Fase 0: Spike (de menor a mayor riesgo)
- [X] T001 Agregar `kFirmwareVersion` única (reemplaza el `fw` hardcodeado) y
  compilar la línea base 1.2.0, primera versión con receptor OTA. Equipos 1.1.0
  quedan fuera y requieren USB. Compilación de etapa A confirmada por el usuario
  en Arduino IDE con core 3.3.10: 1.164.187 bytes (59 %).
- [ ] T002 Pendiente de hardware/toolchain: OTA con URL fija en local (`Update` + `HTTPClient` + `setCACert`); verificar en el core ESP32 3.3.10 la API real de `Update` y si `abort()` evita activar la partición.
- [ ] T003 Pendiente de hardware/toolchain: verificar `verifyRollbackLater()` y `esp_ota_mark_app_valid_cancel_rollback()` con un build que crashea (F3 manual).
- [X] T004 D-A: implementar claim con `deviceId + deviceSecret`, hash SHA-256 y
  comparación en tiempo constante contra `dispositivos_fabrica.factory_secret_hash`;
  aplicar ventanas deslizantes por IP y por el par IP + `deviceId`, con backoff
  creciente sin bloqueo duro y el mismo `401` genérico ante todos los fallos,
  sin loguear el secreto.
- [X] T005 En la reclamación (T025) generar `crypto.randomBytes(32)`, guardar
  solo su hash SHA-256 en `download_token_hash` junto con
  `download_token_expires_at` y limpiar `download_token_used_at`, y entregar el
  token una sola vez en la respuesta de esa reclamación. Validar el uso con
  comparación en tiempo constante. El token no aparece en logs, auditoría ni
  respuestas posteriores. La solicitud de OTA (T022) no genera ni guarda ningún
  token.
- [X] T006 TDD de autenticación y descarga: probar secreto incorrecto, dispositivo
  inexistente, no reclamado o inactivo, límite de intentos, token ya usado,
  token vencido y token inválido o ausente con el mismo error genérico.
  Probar además que un tercero que conoce el `deviceId` desde otra IP no bloquea
  al equipo legítimo: contadores por IP y por el par IP + `deviceId`, backoff
  sin bloqueo duro,
  comparación contra hash fijo para IDs inexistentes y tiempos similares.
  Verificar además que el secreto y el token no aparecen en logs ni respuestas.
- [X] T007 Job de expiración y cancelación: limpiar solo los campos del ticket
  vencido (sin cancelar la OTA ni borrar el desired retenido), republicar desired
  OTA vigentes al reconectar MQTT (`mqtt/client.js`) sin incluir tokens y cancelar
  transaccionalmente la OTA antes de publicar payload vacío retenido.
- [ ] T008 Verificar que el `.bin` compilado entra en un slot app0/app1 de
  `codigo-esp32-mosquitto/partitions.csv` (máximo 1.966.080 bytes) con margen
  medido antes del registro.

**CP0**

## Fase 1: Firmware (US1, US2, US3)
- [X] T010 [P] `OtaDecision.h`: parseo y validación del desired + tabla de
  decisión (`tests/ota_decision_test.cpp`). Compilación de etapa A confirmada
  por el usuario en Arduino IDE con core 3.3.10.
- [ ] T011 [P] `OtaState`: persistencia `otastate` (`lastVersion`, `lastResult`,
  `pendingFirmware`, `pendingVersion`, `clientId`) con interfaz inyectable para
  test. Recuperación de metadatos huérfanos, orden de escritura y fallos
  verificados en PC; falta verificar en hardware Preferences, reinicio y corte
  de energía.
- [ ] T012 `OtaUpdater`: descarga, SHA-256 en streaming, `abort()` ante hash o tamaño inválido, heap mínimo 40 KB, pausa de lecturas y cierre de MQTT durante la descarga
  Los tests de PC pasan; falta descargar en ESP32 y comprobar límites, abort y
  comportamiento real de Update/HTTP.
- [ ] T013 Hook de rollback: `verifyRollbackLater()`, criterio de sano (WiFi + enrolamiento 200 + MQTT + reporte), temporizador de 5 min. Falta provocar y observar rollback real en ESP32.
- [ ] T014 Integración en `.ino`: suscribir `ota/desired` QoS 1, publicar `ota/reported`, reporte posterior al reinicio (`applied` / `no_arranco_sano`). Falta validar MQTT y reportes en el dispositivo.
- [ ] T015 Flags `ECOTRACK_TEST_CRASH_ON_BOOT` y `ECOTRACK_TEST_NEVER_HEALTHY` (solo pruebas). Implementados; falta ejecutarlos en hardware y confirmar rollback.
- [ ] T016 Compilar perfil local y producción (F5). Compilados con arduino-cli/core 3.3.10; falta comparar con F5 en Arduino IDE y ejecutar smoke test en ESP32.

**CP1**: tests de PC verdes y F1 a F4, F6 sobre equipo con el deseado publicado a mano por MQTT.

## Fase 2: Backend (US1, US3, US4, US5)
- [X] T020 Migración `023_device_ota.sql` (023 está libre; no existe 026 ni una migración asociada) + prueba de migración
- [X] T021 [P] Esquemas zod de desired y reported (`schemas.js`)
- [X] T022 `deviceOta.service.js`: solicitud, estado derivado, reportes idempotentes, ordenamiento por versión
- [X] T023 `mqtt/client.js`: publicar `ota/desired` solo con metadatos, suscribir `ota/reported`, limpiar retenido en resultado terminal y ejecutar T007
- [X] T024 Endpoints de `contracts/ota-api.md` (admin) con alcance por cliente.
  Los estados terminales permiten crear otra OTA; se bloquea solo en `pendiente`,
  `descargando` o `sin_respuesta`, usando la función de estado derivado compartida.
- [X] T025 Endpoint de reclamación autenticado por `deviceId + deviceSecret`,
  ventanas deslizantes por IP y por el par IP + `deviceId` (sin contador solo
  por `deviceId`),
  backoff y 429 genérico; descarga con token de un solo uso, estado vigente,
  path seguro dentro de `FIRMWARE_DIR` y stream.
- [X] T026 `scripts/register-firmware.js`: validar magic byte 0xE9, tamaño ≤
  1966080, SHA-256 y versión única; copiar a `FIRMWARE_DIR` fuera del repositorio
  y registrar release activo.
- [X] T027 Auditar solicitud, cancelación y resultados terminales sin incluir
  secretos, tokens ni hashes.
- [X] T028 Baja: cancelar OTA y limpiar retained antes de desactivar/liberar el
  dispositivo. Reasignación queda excluida: no existe un flujo alcanzable de
  reasignación entre clientes; reevaluar si se incorpora uno.
- [ ] T029 Tests (parcial): se verificaron claim y download de T025, incluyendo
  estados, auth, límites, token de un solo uso, path traversal, streaming,
  aislamiento y logs/auditoría sin datos sensibles. También se verificaron
  fallos de publicación en POST/DELETE, limpieza fallida en la baja,
  ordenamiento, duplicados, versiones y estados de OTA admin. Solo queda sin
  probar la reasignación entre clientes: no hay un flujo público alcanzable,
  porque `reclamar()` rechaza dispositivos que ya tienen `cliente_id`.
  Casos incluidos: ordenamiento, duplicados, versión vieja, dispositivo inactivo,
  aislamiento por cliente y códigos 202/400/401/403/404/409/422; estados de
  cancelación y timeout; POST tras aplicada con otra versión; POST tras fallida
  con la misma versión sin arrastrar reporte; POST bloqueado en pendiente,
  descargando y sin_respuesta; POST tras aplicada de la misma versión; orden de
  validación claim/download.

**CP2**: OTA completa disparada por API.

## Fase 3: Infra
- [X] T030 `acl.conf`: permisos del backend en `ota/*` (ya estaban presentes:
  backend lee `ota/reported` y publica `ota/desired`).
- [X] T031 ACL por dispositivo OTA en `dynamicSecurity.service.js`,
  `provision-mqtt-dynamic.js` y `verify-mqtt-dynamic-security.js`; incluye
  recepción de `ota/desired`. La ejecución de `--acl-only` sobre los roles
  existentes y la verificación contra un broker real quedan a cargo del usuario.
  El verificador usa una sonda temporal con publish limitado a topics sintéticos,
  valida cada publish, considera PASS de aislamiento solo un SUBACK explícito
  `Not authorized`, clasifica falta de entrega y otros errores como inconclusos,
  y limpia los retained de prueba y la sonda al terminar. Default vivo
  `publishClientReceive=allow` consultado el 2026-12-04; no se agrega ACL shadow.
- [X] T032 Volumen local de `FIRMWARE_DIR` read-only en compose, variables OTA
  en `.env.example` y directorio local ignorado. Producción queda fuera.
- [ ] T033 `deploy-production-vm.sh`: migración 023 y volumen. **Backup de la base antes**
- [ ] T034 Verificar que Caddy sirve la descarga completa (1,2 MB) sin cortar por
  timeout; actualmente no hay timeouts configurados.

**CP3**

## Fase 4: Frontend (US4)
- [X] T040 Sección "Firmware" en `configuracion.html`: versión corriendo,
  selector de release, Actualizar, estado y motivo. Verificada por 25 casos
  frontend y CI (528 pasan, 0 fallos/cancelados); la verificación visual en
  navegador queda a cargo del usuario.
- [ ] T041 Eventos realtime del estado OTA (reusar `socketRegistry`) (fuera de
  este tramo: requiere backend)

**CP4**

## Fase 5: Cierre
- [ ] T050 Ejecutar F1 a F6 del quickstart y guardar la evidencia (serie + UI)
- [ ] T051 Probar el binario de producción contra la CA de producción antes de repartir
- [ ] T052 Documentar el procedimiento de publicación: compilar → exportar → registrar → disparar
- [ ] T053 Sección "Trabajo futuro" del informe: firma de imagen, lotes, buffer persistente, batería

**CP5**

## Fase 6: Publicación web de releases (US6)
- [X] T060 Extraer validación de versión, magic byte, tamaño, hash y registro
  a un módulo compartido con `scripts/register-firmware.js`; conservar la CLI y
  sus pruebas actuales sin cambios de comportamiento.
- [X] T061 Endpoint `POST /api/plataforma/firmware/releases`: upload
  `application/octet-stream` en streaming, contando bytes recibidos sin confiar
  en `Content-Length`, máximo 1.966.080 bytes, archivo derivado de versión sin
  sobrescritura, `created_by`, rollback del archivo ante fallo de base y rate
  limit de 5/15 min por usuario. Tests nombrados para 401, 403 (`admin` y
  `comun`), 201, 400, 409, 413, 429, hash del servidor, nombre, traversal y
  limpieza ante fallos; enviar más de 1.966.080 bytes y verificar 413 sin que
  `Content-Length` permita evitar el límite.
- [ ] T062 Endpoints globales GET y PATCH de activación/desactivación. Tests para
  lista activa/inactiva, 404, desaparición del catálogo de admins de cliente y
  409 con conteo de dispositivos distintos en estados derivados pendiente,
  descargando o sin_respuesta. Confirmar que el conflicto no desactiva el release
  ni modifica claim, descarga o retained; el panel de plataforma sigue listando
  el release desactivado. Tests de `active: true` para reactivar, incluirlo de
  nuevo en el catálogo de clientes e idempotencia de ambos estados. Verificar en
  una prueba que el `SELECT ... FOR UPDATE`, el conteo y la actualización se
  ejecutan en una única transacción y que el conflicto revierte sin cambiar
  `active`. Documentar y no intentar cerrar la ventana concurrente con
  `POST /api/dispositivos/:codigo/ota`, que no toma ese bloqueo; no cambiar T024.
- [X] T063 Auditoría de publicación y desactivación con versión, tamaño y actor;
  incluir reactivación; tests que comprueben que no se registra el binario ni el
  SHA-256 completo.
- [X] T064 Sección de releases en `plataforma.html`, visible solo para
  `platform_admin`: validación preventiva, confirmación reforzada, publicación,
  listado, desactivación y reactivación. Tests nombrados para rol, archivo,
  confirmación, 409/413/403, cambios de estado e idempotencia, y escape de datos.
- [X] T065 Volumen local `FIRMWARE_DIR` lectura/escritura y documentación del
  riesgo; validar configuración Compose. Producción queda fuera (T033 pendiente).
- [X] T066 CI completo y regresión de `scripts/register-firmware.js`; anotación
  de evidencias. La verificación visual y el compose local real quedan a cargo
  del usuario.

Verificación de T060/T066: CI completo, las 26 pruebas de
`platform-firmware.test.js`, las 18 pruebas de
`frontend/platform-firmware.test.js` y la prueba independiente de
`register-firmware.js` pasan. T062 sigue parcialmente pendiente: queda agregar
pruebas explícitas de que reactivar vuelve a ofrecer el release en el catálogo
de clientes y de idempotencia al repetir `active: true`; la implementación ya
filtra el catálogo por `active` y evita actualizar/auditar estados sin cambio.
La verificación visual y la prueba real de escritura dentro del compose quedan
a cargo del usuario.

Decisión de desactivación: responder 409 con `dispositivosAfectados` mientras
haya un dispositivo asociado en `pendiente`, `descargando` o `sin_respuesta`;
no cambiar el release, claim, descarga ni retained. Tras una desactivación válida,
el release se conserva y solo desaparece del catálogo de admins de cliente.
`PATCH active: true` permite reactivarlo y volver a incluirlo en ese catálogo.

**CP6**: publicación de binario, listado, desactivación y reactivación funcionan
en local; la desactivación devuelve 409 con conteo cuando hay OTAs en curso y
solo se completa cuando no existen dispositivos en esos estados. La comprobación,
el conteo y el cambio quedan en la transacción con bloqueo documentada; se acepta
la carrera con `POST /ota` por no compartir el bloqueo. No se requiere migración.
