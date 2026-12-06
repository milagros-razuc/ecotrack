ALTER TABLE umbrales
  ADD COLUMN IF NOT EXISTS telegram_activo BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS alertas_episodios (
  dispositivo_codigo VARCHAR(50) NOT NULL REFERENCES dispositivos(codigo) ON DELETE CASCADE,
  variable VARCHAR(50) NOT NULL,
  cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
  fuera_de_rango BOOLEAN NOT NULL DEFAULT FALSE,
  alerta_id INTEGER REFERENCES alertas(id) ON DELETE SET NULL,
  ultimo_valor DECIMAL(6,2),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (dispositivo_codigo, variable)
);

CREATE TABLE IF NOT EXISTS telegram_vinculos (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  chat_id BIGINT UNIQUE,
  activo BOOLEAN NOT NULL DEFAULT FALSE,
  token_vinculacion_hash CHAR(64),
  token_vinculacion_expira TIMESTAMPTZ,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((token_vinculacion_hash IS NULL) = (token_vinculacion_expira IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_telegram_vinculos_activos
  ON telegram_vinculos(usuario_id) WHERE activo = TRUE AND chat_id IS NOT NULL;
