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
- [X] T014 Agregar cobertura de permisos, aislamiento multi cliente, episodios y API Telegram simulada.
- [X] T015 Actualizar guía de configuración y escenarios de prueba local.
- [ ] T016 Validar con el chat Telegram vinculado por el usuario y documentar evidencia.
- [X] T017 Ejecutar en local la inicialización y migraciones pendientes antes de que Compose inicie el backend.

## Parte B

- [X] T018 Agregar selector de dispositivo al dashboard, elegir por la lectura más reciente, filtrar eventos por dispositivo y mostrar código, hora y antigüedad; agregar los casos cambio de dispositivo, lectura vieja y evento de otro dispositivo ignorado.
- [X] T019 Reordenar Configuración; guardar límites y switches por sensor en una acción, marcar cambios pendientes y advertir al salir o cambiar de dispositivo.
- [X] T020 Restaurar `telegram_activo` con migración nueva, persistirlo por umbral y aplicar ese control independientemente de `notificaciones_activas`.
- [X] T021 Aplicar el verde del sistema y etiquetas accesibles a los switches y checkboxes Telegram.
- [X] T022 Añadir logs saneados de intento, éxito, omisión con motivo y fallo con código, con pruebas simuladas que fijen cada salida.
- [X] T023 Agregar pruebas nombradas de UI/configuración y actualizar quickstart y `docs/trazabilidad-unitarias.md` con evidencia real y fecha.
