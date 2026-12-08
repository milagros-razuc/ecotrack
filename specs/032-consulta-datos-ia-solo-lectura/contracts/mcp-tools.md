# Contrato MCP: herramientas de consulta de EcoTrack

**Estado**: MVP implementado (`estado_dispositivos`); las demás herramientas siguen propuestas
**Endpoint remoto**: `https://<host-publico>/api/mcp`
**Transporte**: MCP Streamable HTTP
**Autenticación**: credencial personal opaca en `Authorization: Bearer <secreto>`; no es un token de servicio compartido.

## Reglas comunes

- En la primera entrega MCP solo anuncia `estado_dispositivos`. Las otras herramientas de este contrato se agregan después de aprobar la conexión real desde Claude.
- `/api/mcp` acepta solo POST. Los demás métodos dirigidos a esa ruta, incluido CONNECT, responden HTTP 405 con `Allow: POST`; OPTIONS mantiene el preflight CORS existente.
- Todas las llamadas aceptan solo los argumentos declarados, validados con esquema estricto. Ninguna herramienta admite `cliente_id`, SQL, campos dinámicos ni una pregunta libre.
- El servidor resuelve en la base la identidad, rol actual y cliente actual del dueño de la credencial antes de ejecutar la herramienta. Solo se aceptan `admin` y `comun`; `platform_admin` recibe 403.
- Antes de ejecutar cualquier herramienta, el servidor rechaza usuarios con cambio obligatorio de contraseña pendiente y usuarios cuyo cliente actual tenga `activo = false`. No cambia el login ni la autorización web.
- Cambiar el rol no revoca una credencial; la siguiente solicitud se autoriza con el rol actual. La autorización usa el `cliente_id` actual de `usuarios` y no exige que coincida con el `cliente_id` histórico almacenado en la credencial.
- Cada consulta se filtra por el cliente resuelto por autenticación, nunca por entrada MCP. Un identificador ajeno responde 404 o datos vacíos sin distinguir si existe.
- Herramientas no mutan datos del dominio. No exponen herramientas de escritura, recursos o prompts que modifiquen EcoTrack.
- Cada respuesta exitosa contiene `data` y `metadata`:

```json
{
  "data": [],
  "metadata": {
    "rangoAplicado": {
      "tipo": "fechas",
      "fechaDesde": "2026-12-01",
      "fechaHasta": "2026-12-07"
    },
    "zonaHoraria": "America/Argentina/Buenos_Aires",
    "fechaGeneracion": "2026-12-08T11:19:14-03:00"
  }
}
```

Para estado y umbrales, que son instantáneas sin filtro histórico, `rangoAplicado` usa `{"tipo":"instantanea","instante":"<fechaGeneracion>"}`. Esto identifica cuándo se observó el estado sin fingir que hubo un rango SQL.

- Rangos históricos son fechas civiles inclusivas de Buenos Aires; SQL usa inicio del día local y fin exclusivo al día siguiente.
- “Semana actual” empieza lunes a las 00:00 locales y termina en el momento de consulta. “Últimos 7 días” incluye el día local actual y los seis días locales anteriores.
- Máximo histórico: 90 días civiles. Máximo de salida: 300 filas. Si hay 301 o más, error sin devolver filas parciales.
- Rate limit: 100 invocaciones por credencial cada cinco minutos y 300 por IP cada cinco minutos.
- Registrar cada invocación válida con actor, herramienta y parámetros normalizados. Nunca guardar respuesta, credencial, hash, prefijo secreto ni pregunta completa. Si falla la auditoría, no devolver datos.
- Nombres y ubicaciones, si se incluyen, se devuelven como texto informativo no confiable, con longitud limitada; jamás se interpolan en instrucciones o descripciones de herramienta. La lectura puntual no incluye nombre ni ubicación.
- Nunca devolver hashes, tokens, contraseñas, datos de usuarios, datos de Telegram, comentarios o contenido de auditoría.

## Herramienta 1: `estado_dispositivos`

**Disponible en MVP**. Lee el estado vigente con la regla existente de dos minutos.

**Entrada**: objeto vacío.

**Salida permitida**, hasta 300 filas:

- `dispositivo_codigo`
- `nombre` (opcional, dato no confiable)
- `ubicacion` (opcional, dato no confiable)
- `estado`: `online`, `offline` o `nunca_conectado`
- `ultima_conexion`
- `alertas_abiertas` (cantidad)

No acepta rango ni filtro por cliente. Puede aceptar un filtro por código exacto en una futura revisión del contrato, pero el MVP no lo requiere. Si el cliente tiene más de 300 dispositivos activos, falla sin truncar.

## Herramienta 2: `ultima_lectura`

**Entrada estricta**:

| Campo | Tipo | Restricción |
|---|---|---|
| `dispositivo` | string | Código exacto, longitud máxima 50 |
| `fechaDesde` | string | Fecha `YYYY-MM-DD`, obligatoria |
| `fechaHasta` | string | Fecha `YYYY-MM-DD`, obligatoria, no anterior a `fechaDesde` |

El rango no puede superar 90 días. Si el dispositivo no pertenece al cliente, devuelve 404 o resultado vacío.

**Salida permitida**: cero o una fila con `dispositivo_codigo`, `timestamp`, `temperatura`, `humedad`, `luminosidad`, `timestamp_estimado`. No incluir `id`, `cliente_id`, nombre, ubicación ni columnas adicionales. La herramienta nunca lista lecturas ni dispositivos múltiples.

## Herramienta 3: `resumen_periodo`

**Entrada estricta**:

| Campo | Tipo | Restricción |
|---|---|---|
| `fechaDesde` | string | `YYYY-MM-DD`, obligatoria |
| `fechaHasta` | string | `YYYY-MM-DD`, obligatoria |
| `dispositivo` | string | Código exacto opcional, máximo 50 |
| `variable` | enum | `temperatura`, `humedad`, `luminosidad`; opcional |

**Salida permitida**: como máximo 300 filas agregadas, una por dispositivo/variable, con `dispositivo_codigo`, `variable`, `cantidad`, `promedio`, `minimo`, `maximo`. Cada valor numérico y conteo se calcula en SQL; valores nulos no cuentan para esa variable. No se devuelven lecturas individuales ni arreglos temporales.

## Herramienta 4: `resumen_alertas`

**Entrada estricta**: fechas inclusivas obligatorias con el mismo formato y límites que `resumen_periodo`; `dispositivo` opcional con código exacto.

**Agrupación**: por `dispositivo_codigo`, `variable` y `estado` (`pendiente`/`atendida`). Solo incluir grupos con alertas en el rango.

**Salida permitida**:

- `cantidad`
- `recuperadasCantidad`
- `duracionRecuperacionMinutos`: `cantidad`, `promedio`, `minimo`, `maximo`; nulo/vacío cuando no hay duración calculable.

La duración se calcula como `recuperada_en - timestamp` solo para alertas recuperadas. Alertas sin `recuperada_en` cuentan en el grupo pero no en estadísticas de duración. Nunca devolver filas individuales, comentarios, usuarios, texto de acciones o `a.*`.

## Herramienta 5: `umbrales_configurados`

**Entrada**: objeto vacío o `dispositivo` opcional (código exacto, máximo 50). No admite fechas: consulta una instantánea actual.

**Salida permitida**, hasta 300 filas: `dispositivo_codigo`, `variable`, `umbral_min`, `umbral_max` y, si está visible en la web para ese rol, `notificaciones_activas`. No incluye `cliente_id`, IDs internos ni campos adicionales. No admite mutaciones.

## Errores

| Código estable | Estado/salida | Uso |
|---|---|---|
| `UNAUTHENTICATED` | HTTP 401 / challenge de autenticación | Credencial ausente, inválida, vencida o revocada |
| `FORBIDDEN` | HTTP 403 | `platform_admin` u operación/rol no permitido |
| `INVALID_ARGUMENT` | error de herramienta | Entrada desconocida, inválida, rango invertido o formato incorrecto |
| `RANGE_TOO_LARGE` | error de herramienta | Rango histórico superior a 90 días |
| `RESULT_LIMIT_EXCEEDED` | error de herramienta | Más de 300 filas; no se devuelven filas parciales |
| `NOT_FOUND_OR_EMPTY` | HTTP 404 o `data: []` | Dispositivo fuera de tenant o ausencia de datos; no revelar existencia ajena |
| `RATE_LIMITED` | HTTP 429 | Límite por credencial o IP |
| `AUDIT_UNAVAILABLE` | error MCP de herramienta | No se pudo registrar la consulta; no devolver datos |
| `INTERNAL_ERROR` | error MCP de herramienta saneado | Error de consulta sin SQL, resultados, secretos ni detalles internos |

Los mensajes externos no deben revelar la existencia de otras cuentas, clientes, credenciales, hashes, nombres de usuario ni resultados de consultas fallidas.
