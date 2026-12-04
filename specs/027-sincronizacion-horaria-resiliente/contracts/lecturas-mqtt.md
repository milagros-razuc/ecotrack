# Contrato MQTT de lecturas

## Tópico

`ecotrack/<deviceId>/lecturas` (sin cambios).

## Payload

```json
{
  "temperatura": 23.4,
  "humedad": 51.2,
  "luminosidad": 38,
  "ts": 1796400000,
  "tsEstimado": true,
  "fw": "1.1.0"
}
```

`ts` y `fw` conservan su semántica actual. `tsEstimado` es opcional y aditivo:

- `true`: `ts` se reconstruyó después de obtener NTP, a partir del tiempo monotónico registrado al capturar.
- `false` o ausente: no se declara una estimación; la ausencia mantiene compatibilidad con firmware previo.
- `tsEstimado: true` sin `ts`: payload inválido.

El backend persiste el indicador en `lecturas.timestamp_estimado`, con default `false`. La validación existente de `ts`, propietario, cliente, ACL y efectos de lecturas diferidas se mantiene.

## Secuencia de transmisión

1. No se establece MQTT/TLS hasta contar con hora de sistema suficiente para validar el certificado.
2. Las capturas anteriores a la primera sincronización quedan en RAM con su contador monotónico.
3. Tras NTP, el firmware estima `ts`, publica FIFO por TLS e incluye `tsEstimado: true`.
4. Cada muestra que se acerca al límite de 24 horas se revalida antes de publicar; si ya excede la ventana, se descarta con log.
5. El firmware retira una muestra del buffer únicamente cuando `publish()` la acepta; los rechazos de backend por edad no se pueden detectar mediante MQTT QoS 0 y se mitigan descartando localmente antes del envío.

## Compatibilidad

Los dispositivos anteriores continúan publicando el mismo tópico y payload. El backend acepta el campo opcional; la ausencia de `tsEstimado` se interpreta como `false`. No se modifican TLS, CA, usuario MQTT ni ACL.
