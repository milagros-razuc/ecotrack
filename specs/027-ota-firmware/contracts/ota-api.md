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
Headers: `X-Device-Id`, `X-Device-Secret`.
- `deviceId` debe identificar un dispositivo reclamado y activo.
- `deviceSecret` se convierte a SHA-256 y se compara con
  `dispositivos_fabrica.factory_secret_hash` usando comparación en tiempo constante.
- La comparación reutiliza el patrón de `enrolamiento.service.js`; `enrolled_at`
  solo evita el re-enrolamiento y no invalida el secreto de fábrica.
- Ante secreto incorrecto, dispositivo inexistente, no reclamado, inactivo o
  cualquier otro fallo de autenticación se devuelve el mismo `401` genérico.
- Los intentos se cuentan con ventanas deslizantes independientes por IP y por
  `deviceId`. Se aplica backoff creciente en el mismo par IP + `deviceId`, sin
  bloqueo duro: el tercero que conoce el ID no puede bloquear al equipo legítimo
  desde otra IP y no se bloquea globalmente a todos los equipos por una IP.
- Incluso si el `deviceId` no existe o el dispositivo no está reclamado/activo,
  el backend calcula el SHA-256 recibido y compara siempre con un hash fijo de
  longitud igual mediante comparación en tiempo constante. Las respuestas fallidas
  conservan tiempos similares mediante una demora mínima común y no revelan si el
  dispositivo existe. El backoff acelera la reducción de intentos, no cambia el
  cuerpo del mismo `401` genérico.
- Si la OTA sigue pendiente y no venció, se devuelve el token aleatorio una sola vez
  para que el firmware lo use en la descarga.
  - El secreto y el token no se incluyen en logs, auditoría ni respuestas.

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
secreto de fábrica para firmar, persistir ni transportar el token. Sí se usa
una vez, en el claim, para validar la identidad del dispositivo contra
`dispositivos_fabrica.factory_secret_hash`. El primer uso válido del token marca
`used_at`; una repetición es rechazada aunque el contenido siga disponible en disco.
