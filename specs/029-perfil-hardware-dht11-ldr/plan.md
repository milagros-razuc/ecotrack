# Plan: Perfil de hardware DHT11 + LDR analógico (029)

## Alcance

Cambio localizado en el sketch del dispositivo para la combinación física de Ramiro: DHT11/GPIO4 + salida analógica del módulo LDR/GPIO34. El contrato de payload y los servicios quedan intactos.

## Implementación

1. Sustituir las constantes de DHT22/GPIO26 por DHT11/GPIO4 y declarar LDR GPIO34.
2. Eliminar del sketch la inicialización y lectura BH1750/I2C.
3. Leer ADC GPIO34 y mantener la escala histórica 0–100.
4. Conservar el rechazo de la lectura si DHT entrega NaN; cambiar únicamente el diagnóstico al modelo usado.
5. Compilar y flashear por USB sin borrar NVS; observar lecturas serie, publicación MQTT y estado del dispositivo.

## Riesgos y límites de evidencia

- Se asume que el pin de señal del módulo LDR entrega una salida analógica adecuada para GPIO34. El pin GPIO34 es de entrada; no se usa para excitar el divisor.
- El mapeo 0–100 conserva la escala histórica, pero no es una medición calibrada en lux.
- El indicador online depende del procesamiento de telemetría del backend, no solo de que la placa esté conectada por USB o Wi-Fi.
- No publicar esta imagen en el catálogo global de OTA: los dispositivos de Mili requieren el perfil DHT22 + BH1750.
