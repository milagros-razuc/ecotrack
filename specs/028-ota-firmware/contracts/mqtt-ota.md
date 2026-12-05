# Contract: Device OTA MQTT

## Desired

Topic: `ecotrack/{cliente}/{dispositivo}/ota/desired`
Backend publishes retained, QoS 1:

```json
{
  "type": "firmware_update",
  "version": 3,
  "firmware": "1.2.0",
  "sha256": "cadena de 64 caracteres hexadecimales",
  "size": 1190000,
  "updatedAt": "2026-12-01T15:00:00Z"
}
```

- `version`: per-device OTA counter, integer in 1..2147483647.
- `firmware`: semver `X.Y.Z`.
- `sha256`: 64 lowercase hex chars.
- `size`: 1..1966080 (app partition size).
- No URL. The device uses `serverHost` already loaded from NVS
  (`DeviceConfig.cpp:45-52`) and the HTTPS port 443 used by the enrollment profile
  (`EnrollmentClient.cpp:16-20,71-74`) to download from
  `https://{serverHost}:443/api/firmware/{firmware}/download`.
  Antes de descargar reclama el token en
  `https://{serverHost}:443/api/firmware/{firmware}/claim` usando
  `X-Device-Id` y `X-Device-Secret`; el download recibe solo `X-OTA-Token`.
- El JSON mostrado cabe holgadamente en 512 bytes de `PubSubClient`, con el topic
  como parte separada del paquete MQTT. El firmware ya configura
  `mqtt.setBufferSize(512)` (`codigo-esp32-mosquitto.ino:472-473,553-554,678-680`);
  el spike debe medir el caso real, pero no se exige ampliar el buffer sin evidencia.
- El mensaje no contiene el token de descarga. El firmware reclama el token
  mediante el claim autenticado por el secreto de fábrica después de recibir
  el desired.

El `cliente_id` no viaja como campo separado: el firmware valida el segundo
segmento del topic con `parseShadowDesiredTopic` y debe extraerlo igual para OTA
antes de resolver el topic de reporte.

ACL: backend may publish; the matching device may subscribe; the device may
not publish; other devices have no access. On deactivation or reassignment
the backend publishes a zero-byte retained payload.

## Reported

Topic: `ecotrack/{cliente}/{dispositivo}/ota/reported`
Device publishes (QoS 1, not retained):

```json
{
  "version": 3,
  "firmware": "1.2.0",
  "running": "1.1.0",
  "result": "failed",
  "reason": "hash_no_coincide",
  "reportedAt": "2026-12-01T15:02:10Z"
}
```

`result`: `downloading` | `applied` | `rejected` | `failed`.
`reason` (required unless `downloading`/`applied`):
`version_invalida`, `firmware_invalido`, `hash_invalido`, `tamano_invalido`,
`claim_fallido`, `descarga_fallida`, `hash_no_coincide`, `escritura_fallida`,
`memoria_insuficiente`, `espacio_insuficiente`, `no_arranco_sano` (reported
after rollback).

Use `rejected` for desired-message validation failures:
`version_invalida`, `firmware_invalido`, `hash_invalido`, `tamano_invalido`.
Use `failed` for all other reasons, including `claim_fallido` when the claim
does not return HTTP 200 (network error, 401, or 403). `memoria_insuficiente`
means free heap would fall below 40 KB during download; `espacio_insuficiente`
is reserved for insufficient app partition space. The downloaded
`Content-Length` must equal the desired `size`; otherwise report
`tamano_invalido`.

ACL: matching device may publish; backend may read. Backend never publishes here.

## Device decision rules

1. `version <= 0` or malformed fields → `rejected`.
2. `version <= lastHandledVersion` (persisted in NVS) → ignore; if equal,
   `applied` and `running == firmware`, re-report `applied`.
3. `firmware == running` → `applied`, mark handled.
4. Otherwise: report `downloading`, download, verify, activate, reboot.
5. After reboot: if running image is pending verification and `running == pendingFirmware`,
   run health checks; on success mark valid, persist `lastHandledVersion`,
   report `applied`.
6. If the device boots on the old image with a `pendingFirmware` stored
   (rollback happened), persist `lastHandledVersion`, report `failed`
   with `no_arranco_sano`, clear pending.

## Backend ordering rules

- Only reports whose `version` equals the current desired version change state.
- Old versions are ignored; duplicates are idempotent.
- Invalid JSON or schema fails closed, logged, not persisted.
- Reports from inactive or reassigned devices are ignored.
- On a terminal result (`applied`, `rejected`, `failed`) the backend clears the
  retained desired.
