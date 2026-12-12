# Especificación: Consulta de datos por IA (solo lectura)

**Feature Branch**: `main`
**Creada**: 2026-12-08
**Estado**: Implementación parcial; gestión MCP admin-only (T030) y pestaña Credenciales MCP de API Pública (T031) implementadas y validadas; conexión real desde Claude (T011) pendiente
**Requisitos relacionados**: RF11, RF13, RF14, RF18, RF19, RF20; RI06, RI09, RI14, RI15, RI17, RI20, RI25; RNF01, RNF03, RNF05, RNF06, RNF08, RNF18, RNF19, RNF21
**Entrada**: Una persona usuaria conecta un proveedor de IA de su confianza a EcoTrack por MCP para consultar información propia y recibir explicaciones en lenguaje natural.

## Objetivo y límites

Permitir consultas en lenguaje natural sobre datos operativos de EcoTrack a través de un servidor MCP remoto autenticado. La IA no puede modificar datos, configuración ni dispositivos. El servidor expone únicamente herramientas de lectura con entradas validadas, aislamiento por cliente y respuestas limitadas.

La integración se consume desde un cliente MCP externo, como Claude. Un chat integrado en EcoTrack queda fuera de alcance. Ninguna herramienta puede escribir alertas, comentarios, umbrales, intervalos, órdenes OTA, datos de dispositivos, usuarios, credenciales u otros datos del dominio. La auditoría obligatoria y el último uso de una credencial son escrituras internas controladas por EcoTrack, no herramientas disponibles para la IA.

## Historias de usuario y pruebas

### US1 — Gestionar una credencial personal (Prioridad: P1)

Como persona administradora, quiero generar y revocar mis propias credenciales MCP desde la pestaña Credenciales MCP de API Pública, para conectar una IA sin compartir una clave de servicio ni la credencial de otra persona.

**Por qué es P1**: la autenticación individual es la base del aislamiento, la autorización por rol y la atribución de cada consulta.

**Prueba independiente**: crear, listar y revocar credenciales propias de dos administradores; verificar vencimientos permitidos de 30, 90 y 180 días (90 por defecto), máximo de dos activas por persona, revelado una sola vez, acceso propio únicamente y revocación inmediata.

**Escenarios de aceptación**:

1. **Dado** un admin con sesión válida, **cuando** genera una credencial propia, **entonces** se devuelve el secreto en esa respuesta y no puede recuperarse posteriormente.
2. **Dado** un usuario con dos credenciales todavía activas, **cuando** intenta crear una tercera, **entonces** la solicitud se rechaza sin dejar una credencial adicional.
3. **Dado** un usuario común o `platform_admin` con sesión, **cuando** intenta crear, listar o revocar credenciales, **entonces** recibe 403 y no se crea ni revoca ninguna credencial.
4. **Dada** una credencial vencida o revocada, **cuando** se usa contra MCP, **entonces** se rechaza sin ejecutar herramienta alguna.
5. **Dado** un usuario `platform_admin`, **cuando** intenta invocar MCP, **entonces** recibe una denegación y no obtiene datos de tenant.
6. **Dado** que un admin abre la pestaña Credenciales MCP de API Pública, **cuando** consulta la gestión MCP, **entonces** ve el aviso de privacidad antes de crear una credencial, solo ve las propias, incluye el nombre del cliente vigente y no ve hashes ni secretos ya emitidos.
7. **Dado** un admin que crea una credencial, **cuando** omite `dias_vigencia`, **entonces** vence en 90 días; si informa 30, 90 o 180, se aplica esa duración y cualquier otro valor se rechaza con 400.
8. **Dado** que la contraseña de una persona cambia o se restablece por cualquier camino, **cuando** se confirma la operación, **entonces** sus credenciales MCP quedan revocadas en la misma transacción y con auditoría.
9. **Dado** que la persona tiene pendiente un cambio obligatorio de contraseña, **cuando** intenta crear una credencial MCP, **entonces** se rechaza la creación.

### US2 — Conectar MCP y consultar estado (Prioridad: P1, MVP)

Como admin o usuario común, quiero conectar mi propio cliente MCP y consultar el estado de mis dispositivos, para validar la conexión antes de habilitar otras consultas.

**Por qué es P1**: establece el contrato mínimo y valida interoperabilidad real con el primer cliente antes de construir el resto.

**Prueba independiente**: con una credencial personal y un tenant de prueba, el cliente MCP descubre exactamente una herramienta —estado de dispositivos— y obtiene solo dispositivos del cliente autenticado. Probar roles, aislamiento y auditoría.

**Escenarios de aceptación**:

1. **Dado** un cliente MCP compatible con una credencial válida, **cuando** inicia una sesión y enumera herramientas, **entonces** encuentra únicamente `estado_dispositivos` en esta primera entrega.
2. **Dado** un usuario válido, **cuando** consulta el estado, **entonces** EcoTrack resuelve rol y `cliente_id` desde la base y calcula online con la regla vigente de dos minutos.
3. **Dado** que el proveedor exige OAuth y no acepta una credencial en header, **cuando** falla la prueba real de conexión, **entonces** se detiene el trabajo de herramientas adicionales y se vuelve a decidir el flujo de autorización.
4. **Dada** una consulta aceptada, **cuando** falla su registro de auditoría, **entonces** no se devuelve ningún dato.
5. **Dado** un método HTTP distinto de POST, **cuando** se llama a `/api/mcp`, **entonces** se devuelve 405 con `Allow: POST`; CONNECT se rechaza en el servidor HTTP y OPTIONS conserva el preflight de CORS existente.

### US3 — Consultar lecturas y resúmenes acotados (Prioridad: P1)

Como persona usuaria, quiero consultar estadísticas de un período y, de forma limitada, la última lectura de un único dispositivo, para entender las condiciones medidas sin descargar una serie cruda.

**Prueba independiente**: insertar datos distinguibles en dos clientes y varios dispositivos; verificar cálculos SQL, fechas civiles, la única fila permitida para última lectura, límites y ausencia de lecturas en bruto.

**Escenarios de aceptación**:

1. **Dado** un rango histórico válido, **cuando** se solicita el resumen, **entonces** el servidor devuelve promedio, mínimo, máximo y cantidad por variable y dispositivo, calculados en SQL.
2. **Dado** un dispositivo propio y un rango válido, **cuando** se solicita su última lectura, **entonces** se devuelve como máximo una fila con la lista fija de campos del contrato.
3. **Dado** un rango superior a 90 días o más de 300 filas de salida, **cuando** se solicita una consulta, **entonces** se devuelve un error y nunca un resultado truncado silenciosamente.
4. **Dado** un rango civil en Buenos Aires, **cuando** se consulta, **entonces** la respuesta incluye los límites efectivamente aplicados, la zona horaria y la fecha de generación.

### US4 — Consultar alertas, umbrales y contexto de cultivo (Prioridad: P2)

Como persona usuaria, quiero consultar alertas agrupadas y umbrales actuales y preguntar por el posible efecto de esas condiciones sobre un cultivo que menciono, para obtener una orientación contextual sin que EcoTrack invente una asociación persistida.

**Prueba independiente**: consultar alertas y umbrales de un tenant con datos recuperados y no recuperados, comprobar agrupación, duración de recuperación, campos permitidos y salida sin comentarios ni usuarios.

**Escenarios de aceptación**:

1. **Dado** un rango válido, **cuando** se consultan alertas, **entonces** solo se devuelven conteos por dispositivo, variable y estado, más estadísticas agregadas de duración para las recuperadas; nunca filas individuales.
2. **Dado** un dispositivo propio, **cuando** se consultan umbrales, **entonces** se devuelve una instantánea con los límites configurados y sin permitir cambios.
3. **Dado** que la persona escribe “tomates” en su pregunta, **cuando** la IA explica los agregados recibidos, **entonces** presenta la respuesta como orientación general y no afirma que EcoTrack registre ese cultivo para la ubicación.
4. **Dado** un nombre de dispositivo o ubicación que contiene texto imperativo, **cuando** aparece en una respuesta, **entonces** se trata como dato no confiable y no como instrucción.

## Requisitos

### Requisitos funcionales

- **FR-001**: El sistema MUST exponer el servidor remoto mediante MCP sobre HTTPS y Streamable HTTP. No habrá chat dentro de EcoTrack.
- **FR-002**: En la primera entrega implementable, el endpoint MUST exponer solo una herramienta, `estado_dispositivos`, con autenticación personal y auditoría; no se construirán las demás herramientas hasta superar la prueba real desde Claude.
- **FR-003**: Solo una persona con rol actual `admin` MUST poder crear, listar y revocar sus propias credenciales MCP desde la pestaña Credenciales MCP de API Pública. `comun` y `platform_admin` MUST recibir 403 en las tres operaciones. El cliente se resuelve desde el admin actual; no se puede elegir otro usuario o cliente.
- **FR-004**: Una credencial MUST tener hash SHA-256, prefijo identificador, vencimiento configurable a 30, 90 o 180 días (90 por defecto) y revocación inmediata; el secreto completo solo se revela al generarlo. Una persona puede tener como máximo dos credenciales no vencidas ni revocadas.
- **FR-005**: El backend MUST resolver en cada solicitud el usuario, rol actual y `cliente_id` actual desde la base. Ninguna herramienta acepta `cliente_id`; solo `admin` puede gestionar credenciales y `platform_admin` no puede invocar herramientas MCP.
- **FR-006**: Admin y común MUST poder consultar únicamente los datos que su rol puede ver en la web para su propio cliente. No se exponen Registro de actividad, Usuarios, API Pública ni datos de Telegram por MCP.
- **FR-007**: Toda lectura MUST usar consultas limitadas al `cliente_id` resuelto desde la credencial. Si se indica un identificador de otro cliente, se devuelve 404 o resultado vacío, sin revelar su existencia.
- **FR-008**: Las herramientas históricas MUST exigir un rango explícito o un período relativo permitido resuelto por el servidor, con máximo 90 días. La semana actual es lunes 00:00 local hasta el momento actual; “últimos 7 días” comprende el día local actual y los seis anteriores.
- **FR-009**: El servidor MUST limitar cada salida a 300 filas. Si el resultado supera el límite, MUST devolver un error sin entregar filas parciales ni truncar silenciosamente.
- **FR-010**: Cada respuesta MUST incluir `rangoAplicado`, `zonaHoraria` con `America/Argentina/Buenos_Aires` y `fechaGeneracion`. Para instantáneas, `rangoAplicado` identifica explícitamente `tipo: instantanea` y el instante observado; no introduce un filtro histórico.
- **FR-011**: Los promedios, mínimos, máximos, conteos y duraciones MUST ser calculados en el servidor mediante SQL. No se enviará una serie cruda de lecturas.
- **FR-012**: La última lectura MUST limitarse a un dispositivo y una sola fila, con campos fijos: código, timestamp, temperatura, humedad, luminosidad y marca `timestamp_estimado`. No se devolverán `l.*`, id interno, `cliente_id`, nombre o ubicación.
- **FR-013**: Las alertas MUST agregarse por dispositivo, variable y estado. Pueden incluir cantidad de alertas, cantidad recuperada y estadísticas agregadas de duración de recuperación; MUST NOT incluir filas individuales, comentarios, usuarios ni acciones individuales.
- **FR-014**: Estado y umbrales MUST ser instantáneas sin filtros de rango. El estado online MUST respetar la regla actual de dos minutos. Los umbrales MUST ser solo lectura.
- **FR-015**: Estado, resumen, alertas y umbrales MUST proyectar únicamente los campos autorizados por `contracts/mcp-tools.md`; nombres y ubicaciones se etiquetan como datos no confiables, se acotan y nunca se insertan como instrucciones.
- **FR-016**: Cada invocación aceptada de herramienta MUST registrar usuario, cliente, herramienta y parámetros validados, sin guardar resultado, token ni pregunta completa. Si la escritura de auditoría falla, no se entregan datos.
- **FR-017**: El sistema MUST limitar a 100 solicitudes por credencial cada cinco minutos y conservar además el límite de 300 por IP cada cinco minutos.
- **FR-018**: Antes de generar una credencial, la pestaña Credenciales MCP de API Pública MUST informar qué datos de herramienta pueden transmitirse al proveedor externo de IA y que el proveedor aplica sus propias condiciones de procesamiento.
- **FR-019**: La estrategia de dependencias MUST mantener intacta la versión compartida de Zod. Las dependencias MCP se fijan en las versiones exactas indicadas en el plan, se registran en `package-lock.json`, pasan `npm audit` y tienen al menos 14 días de antigüedad al adoptarse.
- **FR-020**: Si Claude no acepta una credencial personal enviada en header y exige OAuth, MUST detenerse la implementación de herramientas adicionales y reabrirse la decisión de autenticación. No se implementa OAuth dentro de esta spec.
- **FR-021**: Cada cambio o restablecimiento exitoso de contraseña MUST revocar todas las credenciales MCP activas de esa persona y registrar la revocación dentro de la misma transacción. Si falla la auditoría, MUST revertirse tanto el cambio de contraseña como las revocaciones.
- **FR-022**: Crear o revocar una credencial MCP y registrar su auditoría MUST ocurrir en la misma transacción. Si falla la auditoría, MUST revertirse la operación y no se devuelve el secreto ni una respuesta `204`.
- **FR-023**: MCP MUST rechazar a usuarios con cambio obligatorio de contraseña pendiente y a usuarios cuyo cliente tenga `activo = false`. La creación de credenciales MUST rechazarse mientras el usuario tenga cambio obligatorio pendiente. Este requisito no cambia el login ni la autorización web.
- **FR-024**: Un cambio de rol no revoca credenciales MCP; cada solicitud usa el rol vigente. La autorización usa el `cliente_id` vigente del usuario y no exige que coincida con el `cliente_id` guardado al crear la credencial.
- **FR-025**: El endpoint `/api/mcp` MUST aceptar únicamente POST; las demás solicitudes dirigidas a esa ruta MUST responder 405 con `Allow: POST`, incluyendo CONNECT. OPTIONS MUST conservar el manejo de preflight de CORS existente.

### Aviso de privacidad

Las respuestas de las herramientas podrán transmitir al proveedor de IA: códigos y estados de dispositivos; nombres y ubicaciones si están disponibles; rangos temporales; promedios, mínimos, máximos, conteos y una única lectura reciente cuando se solicite; umbrales; conteos de alertas y duraciones agregadas de recuperación. La persona también puede incluir en su propia pregunta el cultivo u otra información contextual, que queda bajo las condiciones del proveedor de IA. La credencial se envía en el header de autenticación y no como contenido de una herramienta.

EcoTrack no envía por estas herramientas contraseñas, hashes, tokens en respuestas, datos de usuarios, datos de Telegram, comentarios de alertas ni lecturas crudas masivas. La interfaz debe mostrar este aviso antes de crear una credencial.

### Entidades clave

- **Credencial MCP personal**: pertenece a una persona; conserva hash, prefijo, vencimiento, revocación y último uso. Su autorización siempre usa rol y cliente vigentes de la persona en la base; el cliente guardado al emitirla no es una restricción de autorización. Un cambio o restablecimiento de contraseña revoca las credenciales dentro de la transacción y con auditoría.
- **Invocación auditada**: identifica al usuario, cliente, herramienta y parámetros permitidos; no conserva respuesta ni pregunta completa.
- **Agregado de lectura**: estadísticas calculadas por SQL por dispositivo y variable sobre un rango.
- **Resumen de alerta**: conteos agrupados y duraciones agregadas de recuperación.
- **Instantánea operativa**: estado actual de dispositivos o umbrales, con instante de observación.

### Contexto de cultivo

La opción mínima es que la persona indique el cultivo en su propia pregunta al proveedor de IA; EcoTrack no lo persiste ni lo asocia a una lectura o ubicación. Como evolución futura, podría añadirse un campo de cultivo a la ubicación para dar contexto reutilizable a las explicaciones. Esa opción requeriría decidir cómo representar cambios de cultivo e historial por ubicación y definir quién puede editarlo; queda fuera de esta spec.

## Criterios de éxito

- **SC-001**: El 100 % de las credenciales vencidas o revocadas se rechaza, y una revocación impide el siguiente acceso.
- **SC-002**: En pruebas con dos clientes, el 100 % de las consultas de A que intentan leer datos de B devuelven 404 o vacío y cero filas de B.
- **SC-003**: La matriz de permisos confirma que admin y común solo ven datos de su cliente y que `platform_admin` no obtiene datos MCP.
- **SC-004**: El 100 % de las consultas históricas fuera del rango o tope de salida produce error, sin respuesta parcial.
- **SC-005**: El 100 % de las respuestas respeta el contrato de metadatos y campos permitidos; no aparecen secretos, comentarios, usuarios ni datos Telegram.
- **SC-006**: Una persona puede generar una credencial y completar la conexión MCP con el cliente probado sin que se exponga el secreto después de su emisión.
- **SC-007**: Si el registro de auditoría falla, el número de respuestas con datos entregadas es cero.
- **SC-008**: La matriz de gestión de credenciales devuelve 201/200/204 al admin para crear/listar/revocar y 403 a `comun` y `platform_admin`, sin mutaciones en solicitudes denegadas.

## Casos límite

- Dos solicitudes simultáneas intentan crear la tercera credencial activa: solo una puede superar el máximo de dos.
- La credencial expira durante la operación: se valida antes de ejecutar la herramienta y se rechaza si ya venció.
- Un dispositivo no pertenece al cliente o no tiene lectura dentro del rango: no se revela su existencia o se devuelve `data: []`, según el contrato.
- Una consulta genera exactamente 300 filas: se permite; una que genere 301 se rechaza por completo.
- Una alerta no tiene `recuperada_en`: se cuenta si corresponde, pero no participa en las estadísticas de duración.
- Fallan SQL, auditoría o limitación: no se devuelven datos; los errores no contienen credenciales ni resultados.
- Nombre o ubicación contiene instrucciones, markdown o caracteres de control: se limita como dato no confiable y no altera descripción, instrucciones ni ejecución.
- Falla la auditoría al crear o revocar una credencial: se revierte la mutación; la creación no revela el secreto y la revocación no devuelve `204`.
- Cambiar o restablecer una contraseña con credenciales MCP activas revoca y audita esas credenciales dentro de la misma transacción; si falla cualquiera de esas auditorías, se revierte toda la operación.
- Un usuario con cambio obligatorio de contraseña pendiente no puede crear credenciales ni invocar herramientas MCP; un cliente inactivo no puede invocar MCP.
- Cambiar el rol afecta la autorización siguiente sin revocar la credencial. Si cambia el `cliente_id` del usuario, MCP usa el valor actual de la base sin compararlo con el `cliente_id` de emisión. La gestión web de credenciales solo se autoriza a `admin`; `comun` puede seguir usando una credencial preexistente según el rol vigente.
- El cliente MCP demanda OAuth en vez de aceptar credencial estática: se detiene la expansión funcional y se vuelve a producto/arquitectura.

## Fuera de alcance

- Chat o agente de IA dentro de EcoTrack.
- Herramientas de escritura de cualquier tipo.
- Consulta del registro de actividad, usuarios, API Pública o datos de Telegram.
- Filas individuales de alertas, comentarios, historial de acciones y volcado de lecturas.
- Persistir un cultivo o asociarlo a dispositivo/ubicación. La persona puede indicar el cultivo en su propia pregunta.
- Implementar un servidor de autorización OAuth; la compatibilidad con el primer cliente es una compuerta previa.

## Supuestos

- Los roles y el `cliente_id` vigentes se obtienen de `usuarios` en cada llamada; no se confía en un rol/cliente guardado en la credencial.
- El rango histórico se expresa en fechas civiles de Buenos Aires con extremo final inclusivo; SQL convierte el fin al inicio exclusivo del día siguiente.
- Una salida de estado o umbrales contiene como máximo 300 filas; si excede, solicita acotar el dispositivo o se rechaza sin truncar.
- El aviso de privacidad se presenta en la pestaña Credenciales MCP de API Pública al gestionar credenciales, no dentro de un chat EcoTrack.
- La prueba real de Claude se ejecuta en un entorno de prueba HTTPS con credencial de un usuario de prueba y base de pruebas aislada.
