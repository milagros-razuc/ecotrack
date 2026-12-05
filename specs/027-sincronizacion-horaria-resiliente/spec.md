# Feature Specification: Sincronización horaria resiliente sin bloquear capturas

**Feature Branch**: `027-sincronizacion-horaria-resiliente`  
**Created**: 2026-12-04  
**Status**: Approved  
**Input**: User-approved decisions: no agregar componentes; usar `pool.ntp.org` como servidor principal y `time.cloudflare.com` como respaldo; si ambos fallan, registrar el fallo y reintentar cada minuto; mantener la captura y el almacenamiento temporal aunque todavía no haya hora válida; no iniciar MQTT/TLS hasta tener una hora que permita validar el certificado.

## Relación con requisitos y specs existentes

Esta feature amplía RF22 y RF23, y se relaciona con RI16, RD02, RD07, RE03, RE05 y RNF22 de `docs/requisitos.md`. Complementa `specs/005-asegurar-canal-mqtt/spec.md`, que exige hora válida antes de la validación TLS, y `specs/006-continuidad-lecturas/spec.md`, que define el buffer volátil y el contrato de lecturas con `ts` opcional.

La spec 006 actualmente excluye del buffer las lecturas capturadas sin hora sincronizada. Esta feature cambia ese comportamiento para el período previo a la primera sincronización NTP; el contrato MQTT, el tópico y la validación TLS se conservan.

## User Scenarios & Testing

### User Story 1 - Capturar mientras se espera la primera sincronización (Priority: P1)

Como responsable del dispositivo, quiero que el ESP32 siga midiendo y guardando lecturas mientras intenta obtener la hora, para no perder capturas durante una caída o indisponibilidad de NTP.

**Why this priority**: La indisponibilidad de un servidor de hora no debe detener el registro de las condiciones ambientales.

**Independent Test**: Iniciar el ESP32 con WiFi disponible y bloquear las respuestas NTP; comprobar que se generan lecturas a su intervalo, se conservan en el buffer volátil y no se abre una conexión MQTT/TLS sin hora válida.

**Acceptance Scenarios**:

1. **Given** el WiFi está conectado y el dispositivo todavía no tiene hora válida, **When** llega el intervalo de captura, **Then** el firmware lee los sensores y guarda la muestra en el buffer en RAM.
2. **Given** el dispositivo todavía no obtuvo hora válida, **When** intenta establecer la sesión del broker, **Then** no omite ni desactiva la validación del certificado TLS.
3. **Given** el buffer de lecturas sin hora está lleno, **When** se captura una muestra nueva, **Then** se conserva el límite y la política FIFO de la spec 006, descartando la entrada más antigua.
4. **Given** el dispositivo se reinicia antes de recuperar NTP, **When** vuelve a iniciar, **Then** las muestras volátiles anteriores no reaparecen.
5. **Given** el reloj del ESP32 conserva un valor de un arranque anterior, **When** el dispositivo reinicia sin que NTP responda todavía, **Then** no trata ese valor como sincronización válida de este arranque ni abre MQTT/TLS.

### User Story 2 - Recuperar hora con servidor alternativo y reintentos (Priority: P1)

Como operador, quiero que el dispositivo pruebe un servidor NTP alternativo y reintente sin bloquear el ciclo principal, para recuperarse de fallas temporales de un proveedor de hora.

**Why this priority**: El dispositivo depende de una hora confiable para validar certificados y fechar lecturas; un servidor único introduce un punto de falla.

**Independent Test**: Simular el servidor primario sin respuesta y verificar que se intenta el alternativo; luego simular ambos sin respuesta y comprobar el log y el siguiente ciclo de reintento.

**Acceptance Scenarios**:

1. **Given** el WiFi está conectado y `pool.ntp.org` no responde dentro del timeout vigente, **When** vence ese timeout, **Then** el dispositivo intenta `time.cloudflare.com`.
2. **Given** ambos servidores responden, **When** se obtiene una respuesta NTP válida, **Then** el firmware marca la hora como sincronizada y habilita la conexión MQTT/TLS conservando la validación del CA y del certificado.
3. **Given** ambos servidores fallan, **When** finaliza el intento de sincronización, **Then** el firmware registra qué servidor falló y programa un nuevo ciclo para dentro de 60 segundos, sin esperas activas que detengan las capturas.
4. **Given** un nuevo ciclo de sincronización comienza después de fallar ambos servidores, **When** vuelve a fallar, **Then** el fallo de ambos servidores queda registrado nuevamente.
5. **Given** NTP no está disponible pero el WiFi sigue conectado, **When** el dispositivo continúa en espera, **Then** la captura y el almacenamiento temporal siguen ejecutándose en cada intervalo.

### User Story 3 - Entregar las lecturas acumuladas tras sincronizar (Priority: P1)

Como usuario del sistema, quiero recibir las lecturas acumuladas cuando el dispositivo recupere la hora y el canal MQTT/TLS, para mantener el histórico de las muestras capturadas durante la espera.

**Why this priority**: Guardar muestras localmente solo es útil si pueden transferirse después sin desordenar el histórico.

**Independent Test**: Mantener NTP bloqueado mientras se generan muestras, restablecer NTP y MQTT/TLS, y verificar el reenvío FIFO con las fechas asignadas según la decisión de timestamp aprobada para esta feature.

**Acceptance Scenarios**:

1. **Given** hay muestras en el buffer y NTP sincroniza, **When** MQTT/TLS se conecta correctamente, **Then** las lecturas acumuladas se transfieren de la más antigua a la más nueva y luego continúa la publicación normal.
2. **Given** la publicación de una muestra falla, **When** el firmware procesa el buffer, **Then** no retira esa muestra hasta que el broker acepte la publicación, siguiendo la garantía existente de la spec 006.
3. **Given** NTP sigue sin sincronizarse, **When** el dispositivo está conectado a WiFi, **Then** las muestras siguen en RAM y no se envían por una ruta que omita TLS o atribuya silenciosamente la hora de recepción como hora de captura.

## Decisiones acordadas y punto a revisar

- Las muestras capturadas antes de la primera sincronización guardan su contador monotónico de captura. Al sincronizarse, el firmware obtiene un ancla `(hora UTC sincronizada, contador monotónico actual)` y calcula para cada muestra `ts = hora UTC sincronizada - (contador actual - contador de captura)`. El cálculo usa el tiempo transcurrido real, no la cantidad de muestras ni el intervalo nominal.
- El contador monotónico permite ordenar y ubicar temporalmente las capturas del mismo arranque, pero no aporta una hora UTC por sí solo. El `ts` reconstruido es estimado y su precisión depende de la deriva del reloj interno durante la falta de NTP.
- Para respetar la ventana de antigüedad aceptada por el backend, el buffer previo a la primera sincronización conserva solo muestras de hasta 24 horas y hasta 360 entradas. Las más antiguas se descartan con registro; antes de cada publicación diferida se vuelve a comprobar que el `ts` no haya superado la ventana del backend durante el vaciado.
- **Decisión aprobada**: incluir una marca opcional `tsEstimado: true` en las lecturas reconstruidas y conservarla en backend. Las lecturas fechadas directamente con hora sincronizada no llevan la marca o la envían como `false`. Esto permite diferenciar una fecha estimada de una sincronizada sin cambiar el significado de `ts` para firmware anterior.

La marca de calidad agrega un campo opcional al payload y persistencia backend. El plan debe preservar compatibilidad con firmware anterior y con payloads que no incluyan `tsEstimado`.

## Edge Cases

- El primario falla y el alternativo responde: se registra el fallo del primario, se conserva la hora recibida y no se espera al siguiente ciclo de un minuto.
- Ambos servidores fallan repetidamente: cada intento termina antes de volver al ciclo principal; el firmware no usa `delay` prolongados para esperar NTP.
- Se pierde WiFi después de una sincronización previa: la política debe distinguir entre nunca haber tenido hora válida y una pérdida temporal de red, sin declarar válida una hora de arranque no sincronizada.
- Se restablece WiFi y vuelve NTP mientras hay lecturas acumuladas: primero debe existir hora válida y una conexión TLS verificada antes del reenvío.
- El buffer se llena durante la espera: aplica el límite FIFO de 360 entradas y la retención máxima de 24 horas, sin escribir muestras en flash ni agregar RTC u otro componente.
- Una muestra se acerca a las 24 horas durante el vaciado FIFO: se valida nuevamente contra la hora actual antes de publicarla; si supera la ventana permitida, se descarta con registro y no se cuenta como publicación exitosa.
- El hostname NTP no resuelve por DNS o la red bloquea UDP/123: se registra como fallo del servidor y se sigue el mismo ciclo de respaldo/reintento.

## Requirements

### Functional Requirements

- **FR-001**: El firmware MUST usar `pool.ntp.org` como servidor NTP primario y `time.cloudflare.com` como servidor alternativo.
- **FR-002**: El firmware MUST intentar el servidor alternativo cuando el primario no produzca una sincronización válida dentro del timeout NTP vigente.
- **FR-003**: Si ambos servidores fallan, el firmware MUST registrar el resultado de cada servidor y MUST iniciar un nuevo ciclo de sincronización después de 60 segundos.
- **FR-004**: Los intentos NTP MUST ejecutarse sin detener el ciclo principal del firmware ni bloquear la captura periódica.
- **FR-005**: Antes de la primera sincronización NTP válida, el dispositivo MUST continuar capturando muestras y conservarlas temporalmente en RAM, hasta 360 entradas y hasta 24 horas de antigüedad, aplicando FIFO y registrando los descartes por capacidad o antigüedad.
- **FR-006**: El firmware MUST NOT iniciar MQTT/TLS sin una hora válida para comprobar las fechas del certificado y MUST NOT desactivar la validación TLS/CA como alternativa a la falta de hora.
- **FR-007**: Al obtener la primera hora válida, el firmware MUST estimar el `ts` de cada muestra previa usando el tiempo monotónico de captura y el ancla de sincronización UTC; MUST marcar esa fecha como estimada.
- **FR-008**: Tras obtener hora válida y establecer MQTT/TLS verificado, el firmware MUST enviar las muestras retenidas en orden de captura y retirar cada muestra solo cuando la publicación haya sido aceptada; MUST descartar y registrar una muestra si su `ts` ya excede la antigüedad aceptada por backend.
- **FR-009**: El payload MUST conservar el tópico y los campos existentes; `tsEstimado` será un campo opcional compatible con firmware y backend existentes, y el backend MUST persistirlo para permitir distinguir fechas reconstruidas.
- **FR-010**: La implementación MUST NOT agregar RTC, batería, módulo ni otro componente físico.
- **FR-011**: Una pérdida temporal de WiFi después de una sincronización válida MUST distinguirse de un arranque sin hora; los intentos de resincronización no deben bloquear la captura ni invalidar la confianza TLS sin una causa documentada.
- **FR-012**: El README y las specs 005/006 MUST describir la prioridad NTP, el respaldo, el intervalo de reintento, el comportamiento de captura y la dependencia de MQTT/TLS respecto de una hora válida.

### Contratos afectados

- **Firmware ↔ NTP**: `pool.ntp.org` primario; `time.cloudflare.com` secundario; reintento a los 60 segundos después de fallo de ambos.
- **Firmware ↔ MQTT/TLS**: se conserva el CA y la validación del certificado; MQTT/TLS espera hora válida.
- **Firmware ↔ backend**: se conservan el tópico y los campos vigentes; se propone agregar el campo opcional `tsEstimado` y almacenarlo para distinguir las fechas reconstruidas.
- **Firmware ↔ buffer local**: RAM volátil, hasta 360 entradas y 24 horas de antigüedad, FIFO; sin persistencia flash ni hardware nuevo.

## Success Criteria

### Measurable Outcomes

- **SC-001**: En una prueba con el primario sin respuesta y el alternativo disponible, el 100% de las ejecuciones obtiene hora válida del alternativo sin esperar el ciclo completo de reintento.
- **SC-002**: Cuando ambos servidores fallan, el 100% de las muestras programadas durante la espera se captura mientras haya espacio disponible en el buffer; el siguiente ciclo NTP comienza a los 60 segundos del fallo del segundo servidor, con tolerancia de un segundo.
- **SC-003**: Con hora inválida, 0 conexiones MQTT/TLS se aceptan omitiendo la verificación del certificado.
- **SC-004**: Tras recuperar NTP y MQTT/TLS, el buffer se envía FIFO y ninguna muestra se retira por un rechazo de publicación.
- **SC-005**: El 100% de las lecturas con `ts` reconstruido lleva la marca `tsEstimado` y el backend la conserva; las lecturas con hora sincronizada directa no se marcan como estimadas.
- **SC-006**: Ninguna lectura con `ts` más antiguo que la ventana admitida por backend se retira del buffer como si hubiera sido publicada; cada descarte por antigüedad queda registrado.
- **SC-007**: El uso de memoria del firmware permanece dentro de RE05 y no se agregan componentes físicos.
- **SC-008**: El tópico y los campos existentes del payload siguen siendo compatibles con firmware y backend anteriores; la marca de estimación es opcional.
- **SC-009**: Después de cada reinicio, el 100% de las conexiones MQTT/TLS espera una sincronización NTP observada durante el arranque actual, aunque `time()` retenga una fecha válida previa.

## Assumptions

- Se usa un timeout NTP de 10 segundos por servidor.
- El buffer previo a sincronización es volátil, tiene un máximo de 360 muestras y una antigüedad máxima de 24 horas; no sobrevive a un reinicio.
- El WiFi debe estar conectado para consultar NTP.
- La conexión MQTT/TLS requiere la hora del sistema dentro de la ventana válida del certificado; el canal seguro no se degrada a MQTT sin TLS.
- No se incorpora NTP configurable desde el dashboard en esta feature.
- La fecha de lecturas acumuladas antes de NTP se estima con el tiempo monotónico y se identifica mediante el campo opcional `tsEstimado`.
