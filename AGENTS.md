# Instrucciones de trabajo para Ecotrack

- Mantener el flujo spec-first: antes de cambiar código o comportamiento, revisar los requisitos y specs existentes, y actualizar la spec vigente o crear una nueva con alcance, criterios de aceptación, contratos y tareas.
- No implementar una solución que todavía contradiga la spec. Si la spec deja decisiones de producto abiertas, registrar las preguntas y resolverlas antes del cambio.
- Después de implementar, actualizar las tareas y la documentación afectada para que reflejen lo realizado y la evidencia disponible.
- Para todo cambio de comportamiento, contrato API/MQTT, esquema, persistencia o integración, identificar los tests existentes afectados y agregar o actualizar tareas de prueba en `tasks.md`, aunque la solicitud no mencione pruebas por separado. Si no es viable automatizar una aceptación, registrar el motivo y la verificación alternativa.
- Actualizar expectativas de tests solo cuando el contrato esperado cambie según la spec; no debilitar aserciones para ocultar una regresión. Mantener aislados los tests de integración: reiniciar estado compartido entre casos, usar datos distinguibles y limpiar los efectos laterales.
- Ejecutar primero los tests enfocados y luego la suite más amplia disponible. Registrar comando, resultado y limitaciones; actualizar `docs/trazabilidad-unitarias.md` cuando cambien el mapeo, cobertura o estado de ejecución, usando evidencia real y fecha de ejecución.
