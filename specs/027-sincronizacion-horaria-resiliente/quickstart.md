# Quickstart: Sincronización horaria resiliente

## Prerrequisitos

- Firmware ESP32 compilable con el entorno y la versión Arduino-ESP32 usados por EcoTrack.
- Backend, PostgreSQL y Mosquitto disponibles con la configuración TLS de la spec 005.
- Dispositivo con identidad y credenciales de enrolamiento ya configuradas.
- Acceso al log serie del ESP32 y a la tabla/API de lecturas del backend.

## Pruebas automatizadas en macOS

### 1. Preparar PostgreSQL aislado para pruebas

Si todavía no tenés PostgreSQL de pruebas en el puerto `5433`, inicia un contenedor exclusivo:

```sh
docker run -d --name ecotrack-ntp-test-db \
  -e POSTGRES_DB=ecotrack_test \
  -e POSTGRES_USER=ecotrack_test \
  -e POSTGRES_PASSWORD=ecotrack_test_local \
  -p 127.0.0.1:5433:5432 postgres:15
```

Configura la URL desde la raíz del repositorio. Usa esta base solo para pruebas; el nombre
`ecotrack_test` es obligatorio para que las guardas de seguridad reconozcan el entorno aislado.

```sh
export TEST_DATABASE_URL='postgresql://ecotrack_test:ecotrack_test_local@127.0.0.1:5433/ecotrack_test'
```

No apuntes `TEST_DATABASE_URL` a la base de desarrollo ni configures `DB_NAME` con el mismo
nombre en tu shell. Los fixtures preparan el esquema de pruebas.

### 2. Ejecutar las pruebas del buffer del firmware

Desde la raíz del repositorio, compila y ejecuta las pruebas host del buffer y de la conversión
monotónica:

```sh
c++ -std=c++17 -Wall -Wextra -pedantic \
  codigo-esp32-mosquitto/tests/reading_buffer_test.cpp \
  -o /tmp/ecotrack-reading-buffer-test
/tmp/ecotrack-reading-buffer-test
```

### 3. Ejecutar las pruebas backend de esta feature

```sh
cd backend
node --test --test-timeout=30000 --test-concurrency=1 \
  src/test/schemas.test.js \
  src/test/lecturas.test.js \
  src/test/continuidad-lecturas.integration.test.js \
  src/test/platform-panel.integration.test.js \
  src/test/platform-panel-schema.test.js
```

Para correr la suite automatizada completa del backend:

```sh
npm run test:ci
```

`npm test` también incluye tres pruebas de MQTT/TLS y fabricación que requieren certificados o
entornos especiales (`mqtt-tls.integration.test.js`, `mqtt-acl.integration.test.js` y
`fabricate-devices.test.js`). Ejecutalas aparte cuando esos prerrequisitos estén disponibles.

## Escenarios de aceptación

1. **Primario NTP disponible**: iniciar el dispositivo; confirmar sincronización con `pool.ntp.org`, validación TLS y publicación habitual con `tsEstimado` omitido o falso.
2. **Primario no disponible, secundario disponible**: bloquear `pool.ntp.org`, permitir `time.cloudflare.com`; confirmar fallo registrado del primario, sincronización del secundario y posterior conexión MQTTS con CA válida.
3. **Ambos NTP no disponibles al arranque**: bloquear UDP/123; confirmar que cada intervalo de captura agrega una lectura en RAM, no se intenta MQTT/TLS, ambos fallos quedan registrados y el siguiente ciclo empieza 60 segundos después del segundo timeout.
4. **Recuperación de NTP**: restaurar UDP/123; confirmar hora sincronizada, conexión TLS verificada, reenvío FIFO y `tsEstimado = true` para lecturas capturadas antes de la sincronización.
5. **Rechazo de CA**: con hora válida, configurar un CA incorrecto; confirmar que MQTT/TLS falla y no existe fallback inseguro.
6. **Retención de 24 horas**: simular una muestra más antigua de 24 horas y otra que cruza el límite durante el vaciado; confirmar descarte local con log, sin retirarla como publicación aceptada.
7. **Persistencia del indicador**: publicar una lectura estimada y una lectura legacy sin `tsEstimado`; confirmar `timestamp_estimado = true` y `false`, respectivamente, sin cambiar los demás campos ni efectos diferidos.
8. **Pérdida temporal de WiFi después de NTP**: recuperar WiFi durante el mismo encendido; confirmar resincronización de fondo y que la referencia horaria ya adquirida no se borra antes del intento TLS.
9. **Reinicio con reloj previo**: reiniciar con NTP bloqueado aunque el ESP32 conserve una fecha válida en el reloj de sistema; confirmar que MQTT/TLS espera una sincronización NTP de este arranque.
10. **Uso de memoria**: comprobar el consumo máximo del firmware con 360 entradas de buffer antes y después de sincronizar.

## Procedimiento de revisión

- Verificar que el buffer nunca exceda 360 entradas.
- Con intervalo por defecto de 10 segundos, comprobar captura durante un período NTP bloqueado y observar continuidad del contador de capturas.
- Verificar que timestamps estimados quedan dentro de la ventana que acepta el backend y que la marca se conserva en las respuestas de lecturas.
- Registrar por separado la cadencia de captura durante espera NTP y durante reintentos MQTT posteriores a la sincronización; `mqtt.connect()` sigue siendo síncrono y su demora no se atribuye al estado NTP.
- Confirmar que el uso de memoria del firmware cumple RE05 y que no se agregó hardware.

La compilación del sketch y la secuencia NTP/TLS se verifican con Arduino IDE y la placa real:
este repositorio no fija la versión del core Arduino-ESP32 ni un perfil reproducible de línea de
comandos. Para la placa usa la configuración de hardware habitual de EcoTrack y la partición
**Minimal SPIFFS (1.9MB APP with OTA/128KB SPIFFS)** documentada en el README.
