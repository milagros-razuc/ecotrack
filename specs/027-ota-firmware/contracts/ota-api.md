# Contract: OTA HTTP API

Auth admin: JWT/sesión existente, alcance por cliente igual que el resto de `/api/dispositivos`.

## GET /api/firmware/releases (admin)
Lista releases activos: `[{ version, sha256, sizeBytes, notes, createdAt }]`.

## POST /api/dispositivos/:codigo/ota (admin)
Body: `{ "firmware": "1.2.0" }`
- 202 `{ version, firmware, estado: "pendiente" }`
- 404 dispositivo o release inexistente / inactivo
- 409 hay una OTA en curso, o el dispositivo ya corre esa versión
- 422 firmware del dispositivo menor a `OTA_MIN_FIRMWARE_VERSION`
Efecto: incrementa `desired_version`, guarda, audita, publica el retenido.

## GET /api/dispositivos/:codigo/ota (admin)
`{ estado, firmwareCorriendo, deseado:{firmware,version}, reportado:{result,reason,at} }`

## DELETE /api/dispositivos/:codigo/ota (admin)
Cancela una OTA `pendiente` (no si está `descargando`). Limpia el retenido, audita.

## POST /api/firmware/:firmware/claim (dispositivo)
Autenticado con la identidad MQTT vigente del dispositivo, no con el secreto de
fábrica. Si la OTA sigue pendiente y no venció, responde el token aleatorio una
vez para que el firmware lo use en la descarga.

## GET /api/firmware/:firmware/download (dispositivo)
Header: `X-OTA-Token`.
- El token fue generado con al menos 32 bytes aleatorios.
- El backend compara su SHA-256 en tiempo constante, verifica `expires_at`,
  `used_at` y el firmware pendiente.
- 200 `application/octet-stream`, `Content-Length`, `X-Firmware-Sha256`
- 401 token ausente, inválido o vencido; se usa el mismo error genérico
- 403 el dispositivo no tiene ese firmware como OTA pendiente/descargando
- 404 release inexistente
Sin soporte de `Range`. Los secretos no se registran en logs.

## Decisión D-A cerrada

El token se genera al crear la OTA con `crypto.randomBytes`, se conserva solo
como hash SHA-256 y se entrega fuera de MQTT mediante el claim. No se usa el
secreto de fábrica. El primer uso válido marca `used_at`; una repetición es
rechazada aunque el contenido siga disponible en disco.
