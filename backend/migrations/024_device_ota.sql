BEGIN;

CREATE TABLE IF NOT EXISTS firmware_release (
  id BIGSERIAL PRIMARY KEY,
  version VARCHAR(50) NOT NULL UNIQUE
    CHECK (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  sha256 CHAR(64) NOT NULL
    CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes INTEGER NOT NULL
    CHECK (size_bytes > 0 AND size_bytes <= 1966080),
  file_path VARCHAR(500) NOT NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER NULL REFERENCES usuarios(id),
  active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS device_ota (
  dispositivo_codigo VARCHAR(64) PRIMARY KEY
    REFERENCES dispositivos(codigo) ON DELETE CASCADE,
  desired_release_id BIGINT NULL REFERENCES firmware_release(id),
  desired_version BIGINT NOT NULL DEFAULT 1 CHECK (desired_version > 0),
  desired_updated_at TIMESTAMPTZ NULL,
  desired_updated_by INTEGER NULL REFERENCES usuarios(id),
  reported_firmware VARCHAR(50) NULL,
  reported_result VARCHAR(32) NULL
    CHECK (reported_result IS NULL OR reported_result IN ('downloading', 'applied', 'rejected', 'failed')),
  reported_version BIGINT NULL CHECK (reported_version IS NULL OR reported_version > 0),
  reported_reason VARCHAR(200) NULL,
  reported_at TIMESTAMPTZ NULL,
  no_response_timeout_seconds INTEGER NOT NULL DEFAULT 300
    CHECK (no_response_timeout_seconds >= 30),
  download_token_hash CHAR(64) NULL
    CHECK (download_token_hash IS NULL OR download_token_hash ~ '^[0-9a-f]{64}$'),
  download_token_expires_at TIMESTAMPTZ NULL,
  download_token_used_at TIMESTAMPTZ NULL
);

CREATE TABLE IF NOT EXISTS device_ota_history (
  id BIGSERIAL PRIMARY KEY,
  dispositivo_codigo VARCHAR(64) NOT NULL REFERENCES dispositivos(codigo) ON DELETE CASCADE,
  cliente_id INTEGER NULL REFERENCES clientes(id),
  actor_type VARCHAR(32) NOT NULL CHECK (actor_type IN ('usuario', 'dispositivo', 'sistema')),
  actor_id VARCHAR(128) NULL,
  desired_version BIGINT NOT NULL CHECK (desired_version > 0),
  firmware VARCHAR(50) NULL,
  result VARCHAR(32) NOT NULL
    CHECK (result IN ('requested', 'downloading', 'applied', 'rejected', 'failed', 'cancelled')),
  reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_firmware_release_active_version
  ON firmware_release(active, version);

CREATE INDEX IF NOT EXISTS idx_device_ota_history_device_created
  ON device_ota_history(dispositivo_codigo, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_device_ota_history_cliente_created
  ON device_ota_history(cliente_id, created_at DESC);

COMMIT;
