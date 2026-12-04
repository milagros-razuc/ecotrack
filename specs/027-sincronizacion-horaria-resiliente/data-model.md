# Data Model: Sincronización horaria resiliente

## Lectura capturada en el firmware

Una entrada del buffer conserva:

- `temperatura`: medición DHT22.
- `humedad`: medición DHT22.
- `luminosidad`: medición BH1750.
- `timeBasis`: origen del valor temporal (`unix` o `monotonic`).
- `timeValue`: segundos Unix cuando el reloj ya estaba sincronizado, o milisegundos monotónicos de `millis()` cuando todavía no había NTP.

El buffer permanece en RAM, FIFO, con un máximo de 360 entradas. Las entradas monotónicas también tienen una retención máxima de 24 horas. Al sincronizar NTP se usa un ancla `(syncEpoch, syncMillis)`; las entradas monotónicas se convierten en `ts` estimados al construir el payload.

## Payload MQTT de lectura

| Campo | Tipo | Requerido | Significado |
|---|---|---:|---|
| `temperatura` | número | sí | Temperatura capturada. |
| `humedad` | número | sí | Humedad relativa capturada. |
| `luminosidad` | número | sí | Valor de luminosidad en la escala actual. |
| `ts` | entero Unix UTC en segundos | no | Hora de captura directa o estimada. |
| `tsEstimado` | booleano | no | `true` si `ts` fue reconstruido con la diferencia monotónica. Ausente equivale a `false` para compatibilidad histórica. |
| `fw` | valor actual de versión | no | Campo de versión existente. |

Regla de consistencia: `tsEstimado: true` requiere un `ts` presente y válido. El backend no relaja las reglas de antigüedad ni las validaciones físicas por este indicador.

## Lectura persistida en PostgreSQL

Agregar `timestamp_estimado BOOLEAN NOT NULL DEFAULT false` a `lecturas` mediante una migración repetible.

- Para payload nuevo con `tsEstimado: true`, guardar `timestamp_estimado = true`.
- Para payload con `tsEstimado: false` o sin el campo, guardar `timestamp_estimado = false`.
- Conservar la fecha/hora en `timestamp` conforme a la lógica vigente: usar `ts` cuando está presente; usar la recepción cuando no está presente.
- Incluir la columna en respuestas de historial/última lectura mediante los selectores existentes, sin requerir cambios de UI en esta feature.

## Identidad, ciclo de vida y límites

- El origen del timestamp no altera la identidad del dispositivo, su cliente ni la política de ACL.
- La fecha estimada no habilita alertas/eventos retroactivos y no omite el aislamiento por `reclamado_en`.
- Una entrada monotónica anterior a 24 horas se descarta con log. Una entrada que envejece más allá del límite durante el vaciado también se descarta antes de publicar.
- El reinicio borra el buffer y el estado de sincronización de este arranque.
