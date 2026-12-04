# Research: Sincronización horaria resiliente

## Hallazgos del repositorio

### Arranque y NTP

- `codigo-esp32-mosquitto/codigo-esp32-mosquitto.ino` inicia NTP al conectar WiFi con `configTime(0, 0, "pool.ntp.org")`.
- `pollNtpSync()` considera válida la hora cuando `time(nullptr) > kValidEpoch` y espera `kNtpTimeoutMs` (10 segundos) antes de declarar falla.
- El reintento NTP reutiliza `kMqttRetryMs` (3 segundos), por lo que no cumple el intervalo acordado de 60 segundos.
- `pollVerifyingMqtt()` retorna antes de la captura mientras `pollNtpSync()` no haya sincronizado; por eso el arranque bloquea funcionalmente la captura aunque el polling NTP no consuma activamente ese tiempo.
- `beginNtpSync()` vuelve a poner `ntpReady = false`. El plan debe separar “hora confiable obtenida en este arranque” del estado de una resincronización en curso, para no borrar la referencia horaria tras una pérdida breve de WiFi.

### Captura y buffer

- `captureReading()` descarta una muestra si no hay hora válida y MQTT no está conectado. Si MQTT estuviera conectado, publica sin `ts`; esa ruta no resuelve la espera inicial de TLS.
- `ReadingBufferEntry` en `codigo-esp32-mosquitto/ReadingBuffer.h` contiene `ts`, temperatura, humedad y luminosidad. No conserva un tiempo monotónico ni el origen de `ts`.
- La capacidad actual es 360 entradas. El intervalo es configurable entre 10 y 3600 segundos por Device Shadow; 360 entradas no equivalen siempre a una hora.
- El buffer es volátil y el reenvío FIFO retira entradas solamente cuando la función de publicación informa éxito.

### TLS y broker

- El firmware usa `WiFiClientSecure`, carga el CA y configura el timeout del socket MQTT en 3 segundos.
- La spec 005 prohíbe presentar como válida una conexión TLS antes de contar con una hora que permita validar el certificado.
- La feature nueva no debe agregar MQTT sin TLS, `setInsecure`, ni una excepción a la validación del CA.

### Backend y contrato de lecturas

- `backend/src/schemas.js` define `lecturaMqttSchema`; `ts` es opcional y no negativo, y actualmente no existe un campo de calidad temporal.
- `backend/src/services/lecturas.service.js` inserta lecturas en `lecturas` y deriva la hora almacenada desde `ts` o desde la hora de recepción.
- La spec 006 limita `ts` a una ventana máxima de 24 horas hacia atrás y define que datos diferidos no producen alertas ni eventos en tiempo real.
- La migración más reciente es `backend/migrations/022_device_shadow.sql`; la migración de `timestamp_estimado` corresponde a la siguiente numeración disponible, luego de confirmar el orden efectivo del runner.
- Los endpoints de lecturas consultan columnas de `lecturas`; la columna nueva debe exponerse de forma aditiva y los clientes antiguos deben seguir funcionando.

## Decisiones técnicas

1. **Estado NTP separado del ciclo de captura**: ejecutar NTP como una máquina de estados temporal; no mantener `pollVerifyingMqtt()` como puerta que impide capturar.
2. **Fallback secuencial explícito**: intentar un host por vez. Cada host tiene el timeout NTP actual de 10 segundos. Si ambos fallan, registrar los resultados y programar el próximo ciclo a 60 segundos del fallo del segundo.
3. **Tiempo monotónico de captura**: registrar `millis()` junto a cada lectura que no tenga hora sincronizada. Con capacidad y retención limitadas a 360 muestras y 24 horas, la diferencia entre muestras pendientes queda por debajo del rollover de `millis()` de 32 bits; la resta debe ser unsigned y wrap-safe.
4. **Ancla de sincronización**: al recibir una hora NTP válida, capturar el par `(epoch UTC, millis actual)`. Para una muestra previa, calcular `ts = epoch UTC - (millis actual - captureMillis) / 1000`. El intervalo configurado no se usa para inferir la hora.
5. **Calidad temporal explícita**: incluir `tsEstimado: true` solo para fechas reconstruidas; omitirlo en lecturas con hora sincronizada. El backend trata su ausencia como `false` para mantener compatibilidad con firmware anterior y persiste el valor en una columna booleana con `DEFAULT false`.
6. **Ventana de retención**: antes de NTP conservar como máximo las 360 muestras más recientes y nunca una muestra con más de 24 horas al momento de publicar. Los descartes por capacidad/edad se registran. No se amplía la ventana de aceptación backend.
7. **Hora ya sincronizada**: durante el mismo encendido, una pérdida de WiFi inicia una resincronización de fondo, pero no invalida la hora de sistema ya obtenida. Después de reiniciar, el dispositivo vuelve a exigir NTP antes de MQTT/TLS.
8. **Conexión MQTT**: no iniciar la conexión TLS antes de hora válida. El `mqtt.connect()` síncrono existente puede retrasar capturas cuando NTP ya fue obtenido pero el broker sigue inaccesible; desacoplar por completo las reconexiones MQTT requiere otra decisión de alcance y no se incluye en esta iteración.

## Riesgos y mitigaciones

- **Deriva del reloj monotónico**: las horas reconstruidas son aproximadas. Mitigación: `tsEstimado` persistido y sin alterar los límites backend.
- **Envejecimiento durante el vaciado**: una muestra válida al sincronizar puede superar 24 horas antes de publicarse. Mitigación: validar edad otra vez en el dispositivo justo antes de cada publicación; no retirar una entrada por rechazo.
- **Aumento de RAM**: almacenar el contador de captura y el origen temporal agrega algunos bytes por muestra. Mitigación: mantener capacidad fija y medir el tamaño del struct y el uso total de RAM contra RE05 durante implementación.
- **Reconfiguración SNTP**: la biblioteca Arduino del proyecto debe permitir cambiar del host primario al secundario sin bloquear ni duplicar servicios SNTP. Confirmar en el plan de implementación con la versión exacta del core ESP32 usada para compilar.
- **Reloj retenido tras reinicio**: el firmware observa el callback de sincronización NTP del arranque actual y no usa solo `time() > kValidEpoch` para habilitar TLS.
- **Compatibilidad backend**: la columna nueva debe tener default para instalaciones existentes y el payload antiguo sin `tsEstimado` debe pasar sin cambios.
