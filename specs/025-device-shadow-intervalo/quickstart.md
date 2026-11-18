# Quickstart: validar Device Shadow

## Prerequisites

- PostgreSQL y Mosquitto definidos en Docker Compose.
- Backend con credenciales MQTT válidas.
- Firmware con identity/MQTT enrolled.
- Credenciales de `admin`, `comun` y `platform_admin`.

## 1. Migration

```powershell
cd D:\ProyectosDocker\ecotrack
node backend\scripts\run-migrations.js
```

Verify the shadow table and history table exist and migration 022 is recorded.

## 2. Unit and contract tests

```powershell
cd D:\ProyectosDocker\ecotrack\backend
npm test
```

Expected:

- valid interval 10-3600 accepted;
- invalid interval rejected with 400;
- old report version does not sync;
- duplicate report is idempotent;
- cross-client access returns 404;
- Dynamic Security grants only desired subscribe/reported publish per device.

## 3. Online

1. Open the device detail as an authorized admin.
2. Change from 60 to 30 seconds.
3. Confirm the shadow becomes pending.
4. Confirm a report of version 4 and value 30.
5. Reload-less update should show synchronized in under 10 seconds.

## 4. Offline

1. Disconnect the device.
2. Change the desired interval twice.
3. Reconnect the device.
4. Verify it receives the retained latest desired value, persists it and reports
   the latest version within 30 seconds.

## 5. Reject

Publish directly through MQTT an out-of-range desired value. The device must
reject it, retain the previous applied value and publish the rejection reason.

## 6. Reassign or deactivate

Reassign or deactivate the device and verify the old shadow is not inherited or
exposed to the new client.

Verify with both MQTT and API:

1. The desired topic contains an empty retained payload.
2. The old shadow row is absent and its audit/history rows remain.
3. A device claimed by a second client cannot receive or read the old desired
   value.

## 7. MQTT device simulator

Run from the repository:

```powershell
node backend\scripts\simulate-device-shadow.js --device TEST-A --scenario versions
node backend\scripts\simulate-device-shadow.js --device TEST-A --scenario duplicate
node backend\scripts\simulate-device-shadow.js --device TEST-A --scenario reject
node backend\scripts\simulate-device-shadow.js --device TEST-A --scenario offline
```

The script loads test credentials outside the repository and must not accept
credentials by command line. Each scenario reports expected and observed state,
including old/new version ordering and retained delivery.

## 8. Verify SC-006 (readings are independent)

Backend test:

1. Seed three pending readings in chronological order.
2. Change the interval from 60 to 30 seconds.
3. Confirm the same three readings remain once, in order, and no reading is
   created or discarded by the interval change.

Firmware utility test:

1. Fill `ReadingBuffer` with pending entries.
2. Apply interval 30, 10 and 3600 to the capture timer.
3. Confirm head, tail and entry count remain unchanged until MQTT publication.
4. Flush and verify exactly one publication per buffered entry.
