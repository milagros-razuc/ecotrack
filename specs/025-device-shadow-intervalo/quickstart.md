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

### Prueba manual US2 con el simulador

1. Crear/reutilizar el dispositivo sintético y su fila `device_shadow` como se
   indica en la sección del simulador.
2. Reconstruir backend y Mosquitto:

```powershell
docker compose build mosquitto backend
docker compose up -d mosquitto backend
```

3. Publicar por el endpoint autenticado un cambio válido de 30 segundos.
4. Verificar MQTT retained en
   `ecotrack/<cliente>/<dispositivo>/shadow/desired`.
5. Ejecutar el simulador con el mismo cliente/dispositivo:

```powershell
node backend\scripts\simulate-device-shadow.js --device DYNSEC-A --client-id 1 --scenario versions
```

6. El backend debe aceptar solo el reporte con la versión deseada, ignorar
   versiones viejas/duplicadas y emitir realtime.
7. Dar de baja el dispositivo y verificar que el tópico desired queda con
   payload retenido de cero bytes y que un suscriptor nuevo no recibe ningún
   mensaje retenido.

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

El simulador usa únicamente credenciales externas. No acepta ni guarda
credenciales dentro del repositorio y no imprime usuario ni contraseña.

### Obtener credenciales locales de prueba

Desde la raíz del repositorio, aprovisionar dos dispositivos sintéticos:

```powershell
node scripts\provision-mqtt-dynamic.js --client-id 1
```

Este script lee la configuración local y guarda el usuario y contraseña generados
fuera del repositorio, por defecto en
`$env:TEMP\ecotrack-dynsec-test-clients.json`. En PowerShell puede seleccionarse
otra ubicación con `DYNSEC_STATE_FILE`.

```powershell
$env:DYNSEC_STATE_FILE = "$env:TEMP\ecotrack-shadow-device.json"
node scripts\provision-mqtt-dynamic.js --client-id 1
```

El dispositivo sintético debe existir primero en PostgreSQL con el mismo
`cliente_id` y tener una fila en `device_shadow`. `procesarReporte` no crea
filas automáticamente. En una base local de pruebas puede prepararse así,
sustituyendo los valores reales:

```sql
INSERT INTO dispositivos (codigo, nombre, activo, cliente_id)
VALUES ('DYNSEC-A', 'Dispositivo sintetico', true, 1)
ON CONFLICT (codigo) DO UPDATE
SET activo = true, cliente_id = EXCLUDED.cliente_id;

INSERT INTO device_shadow (
  dispositivo_codigo,
  desired_key,
  desired_value,
  desired_version,
  no_response_timeout_seconds
)
VALUES ('DYNSEC-A', 'measurement_interval', 10, 1, 60)
ON CONFLICT (dispositivo_codigo) DO UPDATE
SET desired_key = EXCLUDED.desired_key,
    desired_value = EXCLUDED.desired_value,
    desired_version = EXCLUDED.desired_version,
    no_response_timeout_seconds = EXCLUDED.no_response_timeout_seconds;
```

La alternativa mantiene el archivo de estado como fuente de credenciales:

```powershell
node backend\scripts\simulate-device-shadow.js --device DYNSEC-A --client-id 1 --scenario versions
node backend\scripts\simulate-device-shadow.js --device DYNSEC-A --client-id 1 --scenario duplicate
```

### Usar credenciales directas

Preferir variables de entorno para evitar colocar secretos en el historial del
shell:

```powershell
$env:SHADOW_DEVICE_USER = "<usuario-del-dispositivo>"
$env:SHADOW_DEVICE_PASS = "<contraseña-del-dispositivo>"
node backend\scripts\simulate-device-shadow.js --device DYNSEC-A --client-id 1 --scenario versions
Remove-Item Env:SHADOW_DEVICE_USER
Remove-Item Env:SHADOW_DEVICE_PASS
```

También se pueden pasar como argumentos:

```powershell
node backend\scripts\simulate-device-shadow.js --device DYNSEC-A --client-id 1 --scenario duplicate --username "<usuario>" --password "<contraseña>"
```

### Ejecutar dentro de Docker

Dentro de un contenedor del compose, el broker usa el host de red
`mqtts://mosquitto:8883` por defecto. Configure explícitamente el CA y las
credenciales solo mediante variables de entorno o secretos locales:

```powershell
docker compose exec -e DYNSEC_CA_PATH=/run/secrets/ecotrack-ca.crt -e SHADOW_DEVICE_USER="<usuario>" -e SHADOW_DEVICE_PASS="<contraseña>" backend node scripts/simulate-device-shadow.js --device DYNSEC-A --client-id 1 --scenario versions
```

El script acepta `DYNSEC_BROKER_URL` para reemplazar el destino. Si se ejecuta
desde Windows, el destino predeterminado es `mqtts://localhost:8883`.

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
