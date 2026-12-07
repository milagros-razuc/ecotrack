BEGIN;

ALTER TABLE alertas
  ADD COLUMN IF NOT EXISTS recuperada_en TIMESTAMPTZ NULL;

ALTER TABLE alerta_acciones
  DROP CONSTRAINT IF EXISTS chk_alerta_acciones_accion;

ALTER TABLE alerta_acciones
  ADD CONSTRAINT chk_alerta_acciones_accion
  CHECK (accion IN (
    'generar_alerta',
    'marcar_atendida',
    'reabrir_alerta',
    'agregar_comentario'
  ));

COMMIT;
