# Modelo de datos: Consulta MCP de solo lectura

## Credencial MCP personal

Entidad nueva prevista para la migración `030_mcp_credentials.sql`.

| Campo lógico | Regla |
|---|---|
| Identificador | Clave primaria interna, nunca expuesta en herramientas |
| Persona propietaria | Referencia a `usuarios`; cada credencial pertenece a una persona |
| Cliente al emitir | Referencia histórica de emisión; no sustituye el `cliente_id` vigente resuelto desde el usuario en cada request |
| Nombre | Etiqueta breve para identificar una credencial en API Pública |
| Hash | SHA-256 del secreto aleatorio completo; nunca se devuelve ni se registra |
| Prefijo | Solo prefijo público breve para que la persona distinga credenciales |
| Creación | Timestamp generado por el servidor |
| Vencimiento | 30, 90 o 180 días después de la creación; 90 por defecto |
| Revocación | Nullable; al completarse, la credencial se rechaza inmediatamente |
| Último uso | Nullable; metadato interno de uso, no se devuelve a proveedores IA |

Máximo de dos credenciales no vencidas y no revocadas por persona. Solo un admin puede crear, listar y revocar sus propias credenciales; el cliente se resuelve desde el admin actual. La aplicación debe serializar creación concurrente al bloquear el registro del usuario y contar credenciales válidas antes de insertar.

El secreto completo se devuelve solo en la respuesta de creación. No se puede recuperar; se revoca y crea otro si se pierde. La API y UI solo listan id público/etiqueta, prefijo, estado, fechas y último uso.

## Actor y aislamiento

En cada request, la credencial identifica una persona. El backend resuelve desde `usuarios` el rol y `cliente_id` actuales; si la persona cambia de cliente, las solicitudes siguientes solo consultan el nuevo cliente vigente y nunca el cliente anterior. Si la persona fue eliminada, quedó sin cliente o tiene rol `platform_admin`, no obtiene acceso MCP. Todos los filtros de lecturas, dispositivos, alertas y umbrales usan el cliente actual y no un valor del usuario.

## Registro de auditoría

Se reutilizan los campos de `auditoria`: actor/cliente actuales, `accion=consulta_mcp`, entidad `mcp_tool`, id de entidad con nombre fijo de herramienta y detalle con solo argumentos normalizados. `actor_tipo` conserva el valor de rol tenant (`tenant`); no se inventa el tipo `mcp`.

No se almacena respuesta, lectura, pregunta libre, hash/token, ni texto de cultivo de la conversación. La escritura de auditoría es obligatoria antes de devolver el resultado; si falla, la respuesta no contiene datos.

La columna `actor_tipo` es `VARCHAR(30)` y la migración 018 no declara CHECK. No se requiere modificar esta columna en 030. El test de migración debe detectar si el esquema de prueba contradice este supuesto antes de aceptar el diseño.

## Agregado de lectura

No se persisten agregados. Se calculan al consultar y contienen una fila por dispositivo y variable con cantidad de valores no nulos, promedio, mínimo y máximo. Rango máximo 90 días; salida máxima 300 grupos. No se incluyen filas individuales ni identificadores internos.

## Última lectura

Respuesta transitoria limitada a un dispositivo y una fila dentro del rango. Campos autorizados: código de dispositivo, timestamp, temperatura, humedad, luminosidad y flag `timestamp_estimado`. Sin id, cliente, ubicación ni nombre.

## Resumen de alerta

Agregado transitorio agrupado por dispositivo, variable y estado. Incluye cantidad, cantidad recuperada y `cantidad/promedio/minimo/maximo` de duración para recuperaciones conocidas. Las filas sin fecha de recuperación cuentan en su grupo, pero no en duración. No se devuelve ninguna alerta individual, comentario, usuario o acción.

## Instantáneas de estado y umbrales

Son respuestas de consulta actual, sin rango de fechas. Sus metadatos indican `rangoAplicado.tipo=instantanea` y el instante de observación.

- Estado de dispositivo: código, nombre y ubicación opcionales como texto no confiable, estado, última conexión y cantidad de alertas abiertas.
- Umbral: código, variable, umbral mínimo/máximo y el indicador operativo solo si forma parte de la vista web del rol.

## Cultivo

No existe una entidad de cultivo por dispositivo o ubicación. En la primera versión el contexto de cultivo vive solo en la pregunta del usuario al proveedor IA y no se persiste ni se añade al servidor EcoTrack. Una futura asociación por ubicación requeriría modelado y política temporal propios.
