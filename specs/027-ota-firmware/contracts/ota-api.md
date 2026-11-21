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

## GET /api/firmware/:firmware/download (dispositivo)
Headers: `X-Device-Id`, `X-Device-Secret`.
- 200 `application/octet-stream`, `Content-Length`, `X-Firmware-Sha256`
- 401 credenciales inválidas
- 403 el dispositivo no tiene ese firmware como OTA pendiente/descargando
- 404 release inexistente
Sin soporte de `Range`. Los secretos no se registran en logs.

## Decisión abierta D-A

No está implementado en el paquete. Una propuesta viable es reutilizar
`hashFactorySecret()` y `hashesEqual()` del enrolamiento, pero sin incorporar
el secreto de fábrica a URLs, cuerpos, logs ni auditoría. La autorización debe
seguir verificando además que el release solicitado sea el deseado pendiente.
No se selecciona aquí entre secreto de fábrica, credencial derivada o JWT corto;
la decisión pertenece al dueño de producto.
