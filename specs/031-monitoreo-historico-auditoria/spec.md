# Especificación: Monitoreo, Histórico y Auditoría multidispositivo

## Objetivo y alcance

Preparar Monitoreo, Histórico y Auditoría para varios dispositivos y definir
con claridad qué puede consultar y operar cada rol. Toda consulta, acción y
exportación de datos de cliente queda aislada por `cliente_id`.

## Requisitos

### R1. Roles y permisos

- `admin` puede consultar y operar todas las funciones de su cliente. Solo
  `admin` puede exportar CSV, consultar el Registro de actividad, gestionar
  Usuarios y API Pública, agregar o eliminar dispositivos y editar la
  Configuración.
- `comun` puede consultar Monitoreo e Histórico. En Configuración ve los
  valores operativos en solo lectura con una explicación; puede modificar su
  preferencia personal de Telegram en Mi cuenta. En Auditoría > Alertas puede
  consultar alertas de su cliente y agregar comentarios, pero no cambiar su
  estado. No puede consultar el Registro de actividad, Usuarios ni API
  Pública, administrar dispositivos ni exportar CSV.
- La UI oculta las acciones no autorizadas, pero el backend también las
  rechaza con HTTP 403. Los datos de otro cliente no se revelan.
- Excepción: `platform_admin` conserva solo sus capacidades de plataforma
  existentes, incluido el reset de contraseñas de tenants y el intervalo
  Shadow; no obtiene acceso a los datos del tenant ni a sus exportaciones.

### R2. Aislamiento por cliente

Monitoreo, Histórico, alertas, comentarios, Registro de actividad y CSV solo
pueden leer y operar datos del cliente asociado a la sesión. El cliente no se
acepta como filtro controlado por el usuario para ampliar el alcance.

### R3. Identidad visual y accesibilidad

Reutilizar variables CSS, tipografías, sidebar y componentes existentes, sin
introducir una paleta nueva. Los estados deben incluir texto además del color,
los objetivos táctiles deben medir al menos 44 px, el foco debe ser visible y
las pantallas deben funcionar en celular.

## Comportamiento funcional

### Alertas y recuperación

- Admin conserva `PATCH /api/alertas/:id` para gestionar o reabrir el estado.
- Admin y común pueden agregar comentarios mediante una operación separada que
  no recibe ni modifica el estado. Común solo comenta alertas de su cliente;
  una alerta ajena responde 404 y un intento de cambiar estado responde 403.
- Cada comentario se conserva en el historial como `agregar_comentario`.
- `alertas.recuperada_en` es nullable y se establece cuando el episodio detecta
  recuperación. No cambia la lógica de episodios ni de notificaciones. No se
  completa retroactivamente; las filas antiguas sin valor se muestran como
  “Sin dato de recuperación”. La duración se calcula al presentar la alerta.
- La migración 029 es forward-only e idempotente y no se aplica a bases reales
  como parte de esta especificación.

### Histórico multidispositivo

- Gráfico y tabla comparten dispositivo, fechas civiles y zona horaria.
- `HISTORICO_TIME_ZONE` es configurable y por defecto
  `America/Argentina/Buenos_Aires`; los límites del día y la agregación usan
  esa zona, independientemente de la zona de sesión de PostgreSQL.
- Las tablas se paginan en el servidor. Las series se agregan en el servidor
  por hora, día o semana según el rango.
- “Todos los dispositivos” muestra series separadas; nunca promedia equipos
  distintos. Humedad y luminosidad porcentual usan mínimo cero; Temperatura
  puede usar un eje ajustado si muestra el rango real.

### Selector y Monitoreo

- Un selector global, con búsqueda y agrupación por ubicación, reemplaza los
  selectores específicos y recuerda la elección entre pantallas.
- Al cargar, valida que el dispositivo continúe activo y elige un fallback si
  ya no está disponible. “Todos” solo aparece en Histórico y Auditoría.
- Monitoreo resume equipos en línea, sin datos recientes y con alertas
  pendientes, y ordena primero los dispositivos con problemas. No inventa
  lecturas ni metadatos ausentes.
- Configuración > Umbrales obtiene el estado de conexión del dispositivo
  seleccionado desde `GET /api/dispositivos/estado` y usa el campo `estado`
  calculado por el servidor. La última lectura sigue mostrándose desde
  `lecturas[0].timestamp` y no se usa para inferir la conexión.
- Configuración actualiza ese estado al recibir `ecotrack:lectura` del
  dispositivo seleccionado y con un sondeo de respaldo cada 30 segundos. La
  actualización no vuelve a cargar ni modifica umbrales, y el sondeo se limpia
  al salir de la página. Se conservan las etiquetas existentes y el umbral de
  conexión del servidor.

### Exportaciones CSV

- Los endpoints son `GET /api/lecturas/exportar.csv`,
  `GET /api/alertas/exportar.csv` y `GET /api/auditoria/exportar.csv`.
- Solo admin puede exportar. Cada endpoint reutiliza los filtros de su
  pantalla, exige `fechaDesde` y `fechaHasta`, y queda limitado al cliente
  autenticado.
- El límite fijo es `CSV_MAX_FILAS = 200000`. Si el conteo previo supera ese
  máximo, responde HTTP 422 con cantidad encontrada, máximo y sugerencia para
  reducir rango o filtrar; no empieza a enviar el CSV.
- Se permiten cinco exportaciones por minuto por usuario, compartidas entre
  los tres endpoints. La respuesta se transmite en lotes, lleva BOM UTF-8 y
  usa coma o punto y coma según `separador`. Los decimales usan punto y los
  timestamps usan ISO 8601 con offset de `HISTORICO_TIME_ZONE`.
- Las celdas que comienzan con `=`, `+`, `-` o `@` se neutralizan. Cada
  exportación exitosa registra usuario, tenant, categoría, filtros y cantidad
  de filas, nunca el contenido CSV.

### Presentación de Auditoría y controles CSV

- Auditoría usa pestañas subrayadas con el estilo compartido de Configuración,
  mantiene sus IDs y `cambiarTab()`, y soporta `role="tablist"`,
  `aria-selected`, `tabindex`, flechas, Home y End.
- Los filtros de Alertas se presentan en una tarjeta con fechas, limpiar y
  búsqueda en la primera fila, y selects etiquetados con flecha visible en la
  segunda. Registro de actividad conserva sus filtros de fecha y muestra
  Entidad y Acción en la segunda fila.
- Cada tabla tiene una tarjeta con título, subtítulo, contador y controles CSV
  alineados en el encabezado. Histórico mueve solo su grupo CSV al encabezado
  de “Registros de Sensor” y no agrega un buscador.
- El control CSV informa su separador con una etiqueta visible y ofrece un
  botón con icono de descarga. Si falta alguna fecha, `aria-disabled` y una
  ayuda enlazada con `aria-describedby` explican el estado; clic, Enter y
  Espacio no inician la exportación. Con rango presente se conserva el flujo
  actual, incluidos los mensajes de error del backend.
- Las acciones de alertas se muestran en línea o compactas, manteniendo
  etiquetas, foco visible y objetivos táctiles de al menos 44 px. La falta de
  dato de recuperación se muestra como un guion atenuado con el texto
  “Sin dato de recuperación” disponible para tecnologías de asistencia.
- Los estilos compartidos usan tokens existentes y conservan contraste en
  tema claro/oscuro y distribución usable en pantallas angostas. No cambian
  endpoints, filtros, IDs existentes ni el comportamiento de las tablas.

### Corrección de arranque OTA

La corrección final de `migrate.js` debe dejar una base nueva con tablas OTA y
una única entrada canónica `024_device_ota`, de forma idempotente y sin
duplicar el trabajo del runner. Se entrega como commit aparte, después de la
documentación, y requiere aprobación explícita del diff antes de commitear.
La prueba usa una base de test nueva y aislada; no se usan bases reales ni
Docker.

## Criterios de aceptación

1. Los tests por rol demuestran las operaciones permitidas y los 403/404
   definidos arriba; los tests de datos prueban aislamiento entre tenants.
2. Tests de Histórico prueban límites de día cerca de medianoche en Buenos
   Aires, filtros compartidos, paginación y series separadas.
3. Tests de selector comprueban búsqueda con 50 dispositivos, persistencia y
   fallback; tests de Monitoreo prueban orden, estados y ausencia de datos
   inventados.
4. Tests de Auditoría prueban comentarios sin cambio de estado, recuperación
   persistida, duración derivada y mensaje para filas antiguas.
5. Tests CSV prueban admin-only, rango obligatorio, aislamiento, cap 200000,
   422 sin bytes parciales, límite de frecuencia, BOM, separador, timestamp,
   neutralización y registro de metadatos sin contenido.
6. La corrección OTA se prueba en una base aislada nueva y queda sin commit
   hasta recibir aprobación del usuario.
7. Configuración muestra el mismo estado de conexión que Monitoreo usando el
   endpoint existente, conserva la hora de última lectura independiente y
   actualiza el estado en vivo y por sondeo sin pisar cambios de umbrales.
8. Auditoría y los controles CSV usan tarjetas y pestañas consistentes con
   Monitoreo/Configuración, mantienen los contratos actuales, exponen ayuda
   accesible y bloquean la exportación desde la UI si falta el rango de fechas.
