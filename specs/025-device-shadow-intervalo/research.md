# Research: Device Shadow e intervalo configurable

## Decisions

### 1. Modelo de shadow

- **Decision**: Mantener una fila por dispositivo y claves genéricas de shadow,
  con una tabla actual y una tabla de historial.
- **Rationale**: Permite estado consistente, versión única y extensibilidad por
  parámetro sin duplicar lógica por dispositivo.
- **Alternatives considered**: JSON único sin versionado; JSON por clave; tabla
  separada por parámetro. Se rechazan por dificultad de concurrencia o
  reutilización limitada.

### 2. Concurrencia y versión

- **Decision**: Incrementar `desired_version` dentro de una transacción con
  `SELECT ... FOR UPDATE`; el último cambio confirmado gana.
- **Rationale**: Evita cambios ambiguos cuando dos admins actúan casi a la vez.
- **Alternatives considered**: Last-write-wins sin lock y actualizaciones
  optimistas con reintento. El lock conserva una secuencia simple y auditable.

### 3. Entrega MQTT

- **Decision**: Usar tópicos
  `ecotrack/{cliente}/{dispositivo}/shadow/desired` con retained QoS 1 y
  `ecotrack/{cliente}/{dispositivo}/shadow/reported`.
- **Rationale**: El estado desired se conserva para dispositivos offline y el
  reporte queda aislado por identidad.
- **Alternatives considered**: Reenvío desde backend al reconectar y un único
  tópico bidireccional. Se rechazan por perder delivery retenido o ampliar el
  riesgo de permisos cruzados.

### 4. ACL

- **Decision**: Cada dispositivo tiene suscripciones permitidas solo al desired
  propio y publish solo al reported propio. El backend conserva credenciales
  administrativas propias y publica desired, suscribe reported y lecturas.
- **Rationale**: Implementa RNF16 sin exponer el shadow de otros dispositivos.
- **Alternatives considered**: Dar a cada rol `ecotrack/<device>/#`. Se rechaza
  por mezclar permisos de lectura/escritura y crear superficie innecesaria.

### 5. Estado de sincronización

- **Decision**: Derivar:
  - sincronizado: reported_version == desired_version y valores coinciden;
  - pendiente: differente/no confirmado y timeout no vencido;
  - sin respuesta: pending, dispositivo online por lectura/reporte en los dos
    intervalos recientes, mínimo 30 s;
  - rechazado: reporte de rechazo de la versión vigente;
  - no soportado: firmware por debajo de la mínima o sin reporte shadow después
    de conectar.
- **Rationale**: Cada estado tiene una regla observable y prueba medible.
- **Alternatives considered**: Estado persistido independiente. Se rechaza
  porque puede divergir de desired, reported y conectividad.

### 6. Firmware

- **Decision**: Guardar el intervalo aplicado en NVS, aplicar solo valores enteros
  10-3600, conservar el temporizador de captura y reportar desired al reconectar.
- **Rationale**: Mantiene el valor tras reinicios y evita que una aplicación
  inválida cambie el buffer de lecturas.
- **Alternatives considered**: Intervalo persistido en código de red de WiFi.
  Se rechaza por acoplar configuración operativa a conectividad.

### 7. Despliegue

- **Decision**: Migración y backend primero; actualizar ACL/Dynamic Security;
  desplegar firmware viejo como compatible en modo no soportado; flashear
  firmware nuevo por lotes después.
- **Rationale**: Evita que la restricción de tópicos impida lecturas existentes
  y permite retorno controlado.
- **Alternatives considered**: Actualizar todo simultáneamente. Se rechaza por
  aumentar el riesgo de desconexión masiva.

### 8. Versión mínima de firmware

- **Decision**: Publicar el primer firmware con shadow como `1.1.0` y mantener
  la versión mínima compatible en configuración del backend, no embebida en
  datos de clientes.
- **Rationale**: Permite distinguir firmware legado sin fijar una regla
  desconocida en la migración; la comprobación usa SemVer.
- **Alternatives considered**: Detectar soporte únicamente por primer reporte
  shadow. Se descarta porque dejaría equipos con firmware legado conectados
  sin identificación hasta que exista timeout.

### 9. Baja y reasignación

- **Decision**: En baja o reasignación, publicar vacío retenido en el desired
  del dispositivo, borrar la fila vigente y conservar `device_shadow_history`.
- **Rationale**: Impide que el nuevo dueño herede configuración y limpia el
  snapshot mostrado por el dispositivo anterior.
- **Alternatives considered**: Resetear a valor de fábrica sin borrar el shadow.
  Se rechaza porque podría volver a entregarse al dispositivo en el nuevo cliente.

### 10. Simulación MQTT

- **Decision**: Agregar `backend/scripts/simulate-device-shadow.js`, que use
  credenciales provisionales de un dispositivo y publique/reportee desired,
  reported, duplicados, fuera de orden y rechazo.
- **Rationale**: Permite validar el contrato sin dependencias físicas y conserva
  las ACL reales del dispositivo de prueba.
- **Alternatives considered**: Mock in-memory del broker. Se descarta porque no
  verifica permisos ni entrega retenida.

### 11. Independencia del buffer

- **Decision**: SC-006 se verificará tanto en backend (lecturas enviadas antes,
  durante y después del cambio permanecen únicas) como en `ReadingBuffer` del
  firmware (el cambio de temporizador no modifica cola ni cabeza).
- **Rationale**: Cubre persistencia separada de configuración y delivery.
