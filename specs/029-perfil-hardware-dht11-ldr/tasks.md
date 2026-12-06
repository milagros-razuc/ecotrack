# Tareas: Perfil de hardware DHT11 + LDR analógico (029)

- [X] T001 Registrar la combinación seleccionada y los límites del cambio en spec/plan.
- [X] T002 Cambiar el sketch a DHT11 en GPIO4.
- [X] T003 Cambiar BH1750/I2C por ADC GPIO34 con escala 0–100.
- [X] T004 Mantener contrato MQTT, NTP, TLS, buffer, OTA e intervalo sin cambios.
- [X] T005 Compilar el sketch en Arduino IDE 2.3.11 con `ESP32 Dev Module`; resultado exitoso, 1.158.819 bytes (58% de la partición configurada).
- [X] T006 Cargar por USB a `/dev/cu.usbserial-0001`; hash de datos verificado y borrado total de flash desactivado para preservar NVS.
- [X] T007 Verificar por serie lecturas DHT11 y payloads MQTT con luminosidad 30–31.
- [X] T008 Confirmar en el dashboard lecturas recientes y estado `Online` tras recibir telemetría.
