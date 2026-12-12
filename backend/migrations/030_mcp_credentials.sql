BEGIN;

CREATE TABLE IF NOT EXISTS mcp_credentials (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  nombre VARCHAR(100) NOT NULL,
  secreto_hash VARCHAR(64) NOT NULL,
  prefijo VARCHAR(12) NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  vence_en TIMESTAMPTZ NOT NULL,
  revocada_en TIMESTAMPTZ,
  ultimo_uso TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_credentials_secreto_hash
  ON mcp_credentials (secreto_hash);

CREATE INDEX IF NOT EXISTS idx_mcp_credentials_usuario_creado
  ON mcp_credentials (usuario_id, creado_en DESC);

COMMIT;
