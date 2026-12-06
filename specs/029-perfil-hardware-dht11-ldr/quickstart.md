# Verificación manual: Perfil DHT11 + LDR (029)

## Cableado esperado

- DHT11: DATA a GPIO4, VCC a 3V3 y GND a GND.
- Módulo fotoresistor: salida analógica AO/señal a GPIO34, alimentación según el módulo y GND común.
- Mantener la resistencia/divisor que requiera el módulo; no aplicar más de 3.3 V a una entrada ESP32.

## Verificación

1. Seleccionar la placa ESP32 correcta y el puerto USB correspondiente en Arduino IDE.
2. Confirmar que `Erase All Flash Before Sketch Upload` está desactivado para conservar NVS/identidad.
3. Compilar y cargar `codigo-esp32-mosquitto.ino` desde este branch.
4. Abrir monitor serie a 115200 baudios.
5. Confirmar que cada intervalo aparecen lecturas válidas de temperatura y humedad, y que la luminosidad cambia entre 0 y 100 al variar la luz sobre el sensor.
6. Confirmar el log de conexión/publicación MQTTS. Esperar hasta dos minutos y revisar que la plataforma muestre el dispositivo online.
7. Si el sensor se lee bien pero sigue offline, separar el diagnóstico: sincronización NTP, conexión TLS/MQTT, recepción/procesamiento backend y último timestamp que usa el dashboard.

## Evidencia a registrar

- Placa, puerto, versión del core Arduino-ESP32 y resultado de compilación.
- Mensajes serie de inicio, sensores, NTP y MQTT (sin copiar secretos ni credenciales).
- Valores observados de luz en ambiente oscuro y claro.
- Estado online/offline de plataforma y hora de la última lectura recibida.

## Evidencia de esta ejecución (2026-12-06)

- Arduino IDE 2.3.11 compiló correctamente para `ESP32 Dev Module`; 1.158.819 bytes (58% de la partición OTA de 1.966.080 bytes).
- Carga por USB completada y verificada por hash; se conservaron los datos NVS al mantener desactivado el borrado total.
- Monitor serie: DHT11 produjo temperatura 28.0 °C y humedad 32%; el payload avanzó con luminosidad 30–31.
- Plataforma: lecturas recientes visibles y dispositivo `Online`.
- Advertencia no bloqueante del mapa de particiones: nombre `littlefs` con tipo/subtipo no coincidente.
