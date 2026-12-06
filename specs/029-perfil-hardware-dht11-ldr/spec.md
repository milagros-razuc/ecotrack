# Spec 029: Perfil de hardware DHT11 + LDR analógico

**Estado:** Validada en placa individual · **Fecha:** 2026-12-06  
**Branch:** `029-perfil-hardware-dht11-ldr`

## Objetivo

Permitir que el ESP32 de Ramiro use su combinación física actual —DHT11 en GPIO4 y módulo fotoresistor con salida analógica en GPIO34— conservando el firmware de la rama principal para el conjunto de Mili (DHT22 + BH1750).

## Decisiones

- Sensor de temperatura y humedad: DHT11, pin de datos GPIO4.
- Luz: leer el ADC de GPIO34 y convertir el rango 0–4095 a 0–100, como el contrato anterior de lecturas.
- Cableado esperado: salida analógica AO/señal del módulo LDR a GPIO34. Esta spec no contempla salida digital DO.
- Conservar el esquema MQTT, NTP, TLS, OTA, buffer, intervalo y estructura de payload existentes.
- No cambiar backend, dashboard, migraciones, configuración de producción ni otros componentes.

## Requisitos funcionales

- **RF-01:** El firmware de esta rama debe inicializar el DHT11 en GPIO4.
- **RF-02:** Cada captura debe leer luminosidad desde ADC GPIO34 y enviar un entero entre 0 y 100.
- **RF-03:** Una lectura válida de DHT11 debe continuar por el flujo actual de buffer y publicación, sin requerir respuesta del BH1750.
- **RF-04:** Un fallo de lectura DHT debe quedar registrado con un mensaje que identifique DHT11 y no producir una lectura ambiental incompleta.
- **RF-05:** El formato y destino MQTT deben seguir siendo compatibles con el backend actual.

## Criterios de aceptación

1. El firmware compila para la placa ESP32 usada por Ramiro sin dependencia funcional de BH1750.
2. El log serie no reporta `Error leyendo DHT11` en capturas válidas.
3. Las lecturas contienen temperatura, humedad y luminosidad entre 0 y 100.
4. Una lectura válida se publica por el flujo MQTTS/TLS existente y actualiza la última conexión del dispositivo en la plataforma.
5. La rama `main` y el perfil DHT22 + BH1750 de Mili permanecen sin cambios.

## Resultado de la prueba en placa

- Compilación en Arduino IDE 2.3.11, `ESP32 Dev Module`, Arduino-ESP32 core configurado en la IDE: exitosa; sketch de 1.158.819 bytes (58% de 1.966.080 bytes de la partición de aplicación).
- Carga USB al puerto `/dev/cu.usbserial-0001`: exitosa; 1.158.960 bytes escritos y hash verificado por el cargador. `Erase All Flash Before Sketch Upload` estaba desactivado.
- El monitor serie confirmó lecturas de DHT11 y envío del payload con `luminosidad` 30–31.
- El dashboard de EcoTrack mostró lecturas recientes y estado `Online` tras la carga.
- La compilación mostró una advertencia de definición de partición `littlefs`; no impidió compilar, cargar ni operar el firmware.

## Fuera de alcance y despliegue

Este branch es una variante para flashear por USB en el equipo de Ramiro. No se debe publicar como release OTA global ni fusionar a `main` sin definir antes selección/compatibilidad de perfiles por dispositivo: una imagen global con este mapeo rompería los equipos DHT22 + BH1750. El código de backend determina `online` a partir de lecturas recibidas; el cambio de sensor puede renovar ese estado solo si Wi-Fi, hora NTP, TLS, MQTT y procesamiento backend están operativos.
