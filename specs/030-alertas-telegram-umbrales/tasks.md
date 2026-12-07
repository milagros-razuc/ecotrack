# Tareas: Alertas de umbral por Telegram (030)

## Definición

- [X] T001 Confirmar en el código actual cómo se generan alertas, qué valores cruzan umbral y cómo se apagan las notificaciones.
- [X] T002 Identificar el riesgo de mensajes repetidos por lectura y la ausencia actual de integración Telegram.
- [X] T003 Definir destinatarios por usuario, frecuencia/rearme, recuperación y gestión de alarmas desde el panel.
- [X] T004 Cerrar en la spec la vinculación por usuario, política de episodio/recuperación y fallo aislado de Telegram.

## Implementación

- [X] T010 Implementar flujo seguro para vincular/desvincular un chat privado por usuario y preferencia propia.
- [X] T011 Persistir el ciclo de episodios fuera/dentro de rango independientemente de la preferencia Telegram del usuario.
- [X] T012 Entregar todos los episodios a usuarios activos del cliente, independientemente de `notificaciones_activas`, sin alterar aislamiento ni lecturas diferidas.
- [X] T013 Mostrar vínculo y preferencia Telegram a nivel de usuario en “Mi cuenta · Canales de notificación”.
- [X] T014 Agregar cobertura de permisos, aislamiento multi cliente, episodios y API Telegram simulada para la política D1/D2.
- [X] T015 Actualizar guía de configuración y escenarios de prueba local.
- [ ] T016 Validar con el chat Telegram vinculado por el usuario y documentar evidencia.
- [X] T017 Ejecutar en local la inicialización y migraciones pendientes antes de que Compose inicie el backend.

## Parte B

- [ ] T018 Persistir la selección del dashboard con fallback a un dispositivo activo y mostrar “Sin datos recientes” tras dos minutos; conservar filtro de eventos.
- [X] T019 Reorganizar Configuración en banner y pestañas; guardar todos los sensores con una acción, barra fixed dirty-only, Descartar, confirmación y beforeunload.
- [X] T020 Agregar migración 028 idempotente para eliminar `telegram_activo`, sin editar 025, 026 ni 027; probar cadena, orden y repetición.
- [ ] T021 Usar tokens verdes existentes, etiquetas Activado/Desactivado, contraste ≥4.5:1, foco y controles admin visibles deshabilitados con explicación.
- [X] T022 Añadir logs saneados de intento con número de destinatarios, éxito, omisión (destinatarios/configuración/bot no inicializado) y fallo con código; probar cada salida.
- [ ] T023 Actualizar spec, plan, quickstart, tasks y trazabilidad con D1–D4 y evidencia real; agregar casos de UI, API y migración.

## Ajustes aprobados D1–D4

- [X] T024 Quitar Telegram por sensor del frontend, contrato y guardado; `notificaciones_activas` controla solo las alertas de plataforma.
- [X] T025 Restaurar la expiración del vínculo pendiente en GET `/api/telegram/me`, sin devolver token ni hash, y probar cuenta regresiva/estados.
- [ ] T026 Cambiar el texto de lectura vieja a “Sin datos recientes” y recordar la selección activa del dashboard.
- [ ] T027 Mantener pendiente el botón opcional “Enviar mensaje de prueba”; no implementarlo sin aprobación expresa.
