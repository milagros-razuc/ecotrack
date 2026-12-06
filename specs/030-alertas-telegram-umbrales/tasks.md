# Tareas: Alertas de umbral por Telegram (030)

## Definición

- [X] T001 Confirmar en el código actual cómo se generan alertas, qué valores cruzan umbral y cómo se apagan las notificaciones.
- [X] T002 Identificar el riesgo de mensajes repetidos por lectura y la ausencia actual de integración Telegram.
- [X] T003 Definir destinatarios por usuario, frecuencia/rearme, recuperación y gestión de alarmas desde el panel.
- [X] T004 Cerrar en la spec la vinculación individual de chat, las preferencias por usuario/umbral, la política de episodio y recuperación y el fallo aislado de Telegram.

## Implementación

- [X] T010 Implementar flujo seguro para vincular/desvincular un chat privado por usuario y preferencia propia.
- [X] T011 Persistir la habilitación Telegram por umbral y el ciclo de episodios fuera/dentro de rango.
- [X] T012 Implementar entrega Telegram a los usuarios vinculados del cliente propietario, con fallos aislados de lectura y dashboard.
- [X] T013 Actualizar Configuración: vinculación individual, controles Telegram y estado visual verde accesible para switches activos.
- [ ] T014 Agregar cobertura de permisos, aislamiento multi cliente, episodios y API Telegram simulada.
- [X] T015 Actualizar guía de configuración y escenarios de prueba local.
- [ ] T016 Validar con el chat Telegram vinculado por el usuario y documentar evidencia.
- [X] T017 Ejecutar en local la inicialización y migraciones pendientes antes de que Compose inicie el backend.
