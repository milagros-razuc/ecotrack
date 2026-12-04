# Contrato MQTT de lecturas

## Topic

```text
ecotrack/<deviceId>/lecturas
```

El tópico y la autenticación TLS/ACL son los definidos por la spec 005 y no cambian.

## Payload compatible

```json
{
  "temperatura": 23.4,
  "humedad": 47.0,
  "luminosidad": 65,
  "ts": 1767225600,
  "tsEstimado": true
}
```

`ts` es opcional para conservar compatibilidad:

```json
{
  "temperatura": 23.4,
  "humedad": 47.0,
  "luminosidad": 65
}
```

`ts` debe ser un entero Unix en segundos UTC. El backend lo acepta solo dentro del rango
inclusivo de 24 horas anteriores a un minuto posterior a la recepción. Los valores ausentes,
no enteros, no numéricos o fuera de rango se distinguen: solo la ausencia activa el fallback
de recepción.

## Firmware

Con NTP listo, el firmware añade `ts = time(nullptr)` a la captura actual. Antes de la primera
sincronización, conserva las capturas en RAM con `millis()` y no inicia MQTT/TLS; después estima
su `ts` usando la diferencia monotónica y agrega `tsEstimado: true`. Las capturas con hora directa
no llevan la marca. El buffer no cambia el topic ni los campos existentes de medición.

El campo `tsEstimado` es opcional por compatibilidad. `true` requiere `ts`; el backend persiste
la marca en `lecturas.timestamp_estimado` y guarda `false` cuando el campo falta o vale `false`.
