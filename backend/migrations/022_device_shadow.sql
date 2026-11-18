BEGIN;

CREATE TABLE IF NOT EXISTS device_shadow (
  dispositivo_codigo VARCHAR(64) PRIMARY KEY
    REFERENCES dispositivos(codigo) ON DELETE CASCADE,
  desired_key VARCHAR(64) NOT NULL DEFAULT 'measurement_interval',
  desired_value INTEGER NOT NULL CHECK (desired_value BETWEEN 10 AND 3600),
  desired_version BIGINT NOT NULL DEFAULT 1 CHECK (desired_version > 0),
  desired_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  desired_updated_by INTEGER NULL REFERENCES usuarios(id),
  reported_value INTEGER NULL CHECK (reported_value IS NULL OR reported_value BETWEEN 10 AND 3600),
  reported_version BIGINT NULL CHECK (reported_version IS NULL OR reported_version > 0),
  reported_at TIMESTAMPTZ NULL,
  rejection_reason VARCHAR(200) NULL,
  rejection_at TIMESTAMPTZ NULL,
  no_response_timeout_seconds INTEGER NOT NULL DEFAULT 60
    CHECK (no_response_timeout_seconds >= 30),
  UNIQUE (dispositivo_codigo, desired_key)
);

CREATE TABLE IF NOT EXISTS device_shadow_history (
  id BIGSERIAL PRIMARY KEY,
  dispositivo_codigo VARCHAR(64) NOT NULL REFERENCES dispositivos(codigo) ON DELETE CASCADE,
  cliente_id INTEGER NULL REFERENCES clientes(id),
  actor_type VARCHAR(32) NOT NULL CHECK (actor_type IN ('usuario', 'dispositivo', 'sistema')),
  actor_id VARCHAR(128) NULL,
  desired_version BIGINT NOT NULL CHECK (desired_version > 0),
  previous_value INTEGER NULL CHECK (previous_value IS NULL OR previous_value BETWEEN 10 AND 3600),
  new_value INTEGER NULL,
  result VARCHAR(32) NOT NULL CHECK (result IN ('accepted', 'rejected', 'reported', 'synced')),
  reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_shadow_history_device_created
  ON device_shadow_history (dispositivo_codigo, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_device_shadow_history_cliente_created
  ON device_shadow_history (cliente_id, created_at DESC);

COMMIT;
