# Plan: OTA del firmware (028)

## Arquitectura

```
Admin (UI) ──POST /ota──▶ Backend ──MQTT retained──▶ ESP32
                              ▲                          │ HTTPS claim + token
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
  (`014` a `022`; la última es `022_device_shadow.sql`). Existe
  `specs/026-seccion-clientes-platform/`, pero 028 no depende de él ni de una
  migración 026.
- `services/deviceOta.service.js`: solicitud, estado derivado, reportes, ciclo de vida.
- `mqtt/client.js`: suscribir `ota/reported`, publicar `ota/desired`.
- `routes/`: endpoints de `contracts/ota-api.md`; descarga con stream de archivo.
- `schemas.js`: zod de desired/reported.
- `scripts/register-firmware.js`: valida el `.bin`, calcula SHA-256 y tamaño, copia a `FIRMWARE_DIR`, inserta el release.
- Publicación web: reutilizar un módulo de releases compartido por el script CLI
  y las rutas de plataforma. El upload HTTP se transmite con límite estricto,
  sin multer ni dependencias nuevas; el hash se calcula en servidor.
- Rutas `/api/plataforma/firmware/releases`: solo `platform_admin`, incluyendo
  publicación, listado global, desactivación y reactivación. La desactivación
  cuenta los dispositivos afectados y actualiza `active` dentro de una transacción
  que bloquea la fila del release (`SELECT ... FOR UPDATE`); no cambia claim,
  descarga ni retained. `POST /api/dispositivos/:codigo/ota` no toma ese bloqueo,
  por lo que queda aceptada una ventana de carrera entre solicitud y desactivación
  (ver D-G); T024 no se modifica. Las rutas tenant existentes permanecen sin
  cambios y listan solo releases activos.
- Variables: `FIRMWARE_DIR`, `OTA_MIN_FIRMWARE_VERSION`, `OTA_NO_RESPONSE_TIMEOUT_SECONDS`.
- OTA_MIN_FIRMWARE_VERSION fija en `1.2.0`.
- La descarga usa un token de 32 bytes aleatorios mínimo, generado en cada
  reclamación válida, guardado solo por su hash SHA-256 con expiración y uso, y
  entregado en la respuesta de esa reclamación.
- La reclamación autentica `deviceId + deviceSecret` contra
  `dispositivos_fabrica.factory_secret_hash` usando SHA-256 y comparación
  `timingSafeEqual`, igual que el patrón ya validado de enrolamiento. No cambia
  `enrolled_at` ni se emite una credencial nueva. Se aplican ventanas deslizantes
  por IP y por el par IP + `deviceId`, con backoff creciente sin bloqueo duro.
  Se compara siempre el hash, usando un hash fijo para dispositivos inexistentes,
  y se devuelve el mismo 401 genérico con tiempos similares ante secreto incorrecto,
  dispositivo inexistente, no reclamado, inactivo o cualquier otro fallo.

**Infra**
- `mosquitto/config/acl.conf`: `topic write ecotrack/+/+/ota/desired` y `topic read ecotrack/+/+/ota/reported` para el backend.
- `scripts/provision-mqtt-dynamic.js` y `verify-mqtt-dynamic-security.js`: ACL por dispositivo en `ota/*`.
  Los roles reales `role-ET-*` usan las definiciones de
  `deviceOtaAclDefinitions` en `dynamicSecurity.service.js`:
  publish allowed en `ecotrack/+/{deviceId}/ota/reported` prioridad 10;
  subscribe allowed en `ecotrack/+/{deviceId}/ota/desired` prioridad 10;
  receive allowed en `ecotrack/+/{deviceId}/ota/desired` prioridad 10 y
  publish denied en `ecotrack/+/{deviceId}/ota/desired` prioridad 20. La ACL
  legacy de shadow no incluye `publishClientReceive`; OTA la necesita para
  que el broker entregue el desired al dispositivo.
  `provisionDevice()` incorpora las cuatro ACL OTA junto a las de shadow.
  `--acl-only` agrega únicamente las ACL OTA faltantes a cada rol `role-ET-*`,
  sin crear roles/credenciales ni modificar ACL de shadow.
  El verificador usa una sonda temporal con `publishClientSend` limitado a los
  topics sintéticos `shadow/desired` y `ota/desired` de A/B; confirma el publish
  antes de evaluar recepción y elimina cliente/rol al terminar. Errores de
  publish o de transporte se reportan como inconclusos. Para los casos de
  aislamiento, solo un SUBACK explícito `Not authorized` cuenta como PASS; una
  suscripción concedida sin entrega y cualquier timeout/protocolo quedan
  inconclusos. No ampliar permisos del admin ni cambiar `acl.conf`. En la
  consulta de solo lectura al broker del
  2026-12-04, `publishClientReceive` por defecto es `allow`; por eso shadow no
  requiere una ACL de recepción propia mientras ese default se mantenga.
- Compose local (override predeterminado): hoy monta `FIRMWARE_DIR` read-only;
  la publicación web requiere cambiarlo a lectura/escritura solo en local.
  Producción y `compose.production.yml` quedan fuera de esta etapa (T033).
- El acceso de escritura aumenta el impacto de un compromiso del backend o de
  un `platform_admin`; mitigaciones: solo archivos nuevos, validación de versión,
  tamaño y magic byte, rate limit, confirmación reforzada y auditoría. El
  SHA-256 calculado por el servidor detecta corrupción, no autentica el origen
  de una subida maliciosa; solo la cuenta `platform_admin` controla quién publica.
  El ESP32 verifica integridad antes de activar la partición; el backend no
  verifica el SHA-256 en el camino de descarga. La firma de imágenes queda fuera
  de alcance.
- `deploy-production-vm.sh`: migración 023 y volumen.
- `firmware/` debe permanecer ignorado por Git, quedar fuera de la imagen y montarse
  localmente desde el backend. En Azure debe existir en disco/volumen persistente y entrar en
  el backup junto a metadatos y releases. La migración posterior a otro almacén no
  cambia el endpoint usado por el firmware.

**Frontend** (`frontend/configuracion.html`)
- Sección "Firmware": versión corriendo, selector de release, botón Actualizar, estado y motivo.

**Panel de plataforma** (`frontend/plataforma.html`)
- `platform_admin` publica binarios con confirmación reforzada y consulta o
  desactiva/reactiva releases sin mostrar SHA-256 completo. La UI valida de forma
  preventiva extensión, tamaño y magic byte; el backend vuelve a validar todo.

## Fases y puntos de control

| Fase | Contenido | Punto de control |
|---|---|---|
| 0 Spike | Baseline con `FIRMWARE_VERSION`; OTA manual con URL fija en local | CP0: el equipo descarga, activa y reinicia en 1.2.0 |
| 1 Firmware | Decisión, estado, descarga + hash, rollback, integración MQTT | CP1: tests de PC verdes; F1 a F4 sobre el equipo con la OTA disparada a mano por MQTT |
| 2 Backend | Migración, servicio, API, MQTT, script de registro | CP2: OTA completa disparada por API |
| 3 Infra | ACL, volumen, deploy | CP3: `verify-mqtt-dynamic-security` cubre `ota/*` |
| 4 Frontend | Sección Firmware | CP4: OTA desde la UI |
| 5 Cierre | Perfil de producción, F5, documentación | CP5: lista para defensa |
| 6 Publicación web | Catálogo de releases desde plataforma | CP6: publicar, listar y desactivar cuando no haya OTAs en curso |

Ajustar las fechas a la entrega real de diciembre. Si el tiempo aprieta, el
recorte permitido es el frontend (se dispara por API) y el DELETE de cancelación.
No se recorta: hash, rollback ni pruebas de falla.

## Tabla de particiones y margen

El sketch contiene `codigo-esp32-mosquitto/partitions.csv`:
NVS 0x9000–0xDFFF (0x5000), otadata 0xE000–0xFFFF (0x2000), app0
0x10000–0x1FFFFF (0x1E0000), app1 0x1F0000–0x3CFFFF (0x1E0000) y LittleFS
0x3D0000–0x3EFFFF (0x20000). Por lo tanto el tamaño máximo útil por OTA es
1.966.080 bytes por slot.

No cambiar el esquema: mover NVS desde 0x9000 puede borrar la identidad de fábrica.
Toda compilación que participe en OTA debe verificar que el `.bin` entra en el slot
con margen antes de publicar.

## Riesgos principales
Ver `research.md`. El de mayor impacto es compilar producción con la CA local
(o al revés): se prueba el binario de producción antes de repartirlo.
