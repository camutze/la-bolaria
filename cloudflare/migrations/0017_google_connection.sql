-- Conexão opcional com o Google (Drive e Agenda) da conta que administra o painel.
-- Uma linha só (id = 1). O refresh token fica criptografado (AES-GCM, chave derivada do SESSION_SECRET).
-- Não entra no backup: tem credencial.
CREATE TABLE google_connection (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  google_sub TEXT NOT NULL,
  email TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  scopes TEXT NOT NULL DEFAULT '',
  token_error TEXT,
  calendar_enabled INTEGER NOT NULL DEFAULT 1,
  drive_folder_id TEXT,
  drive_weekdays TEXT NOT NULL DEFAULT '[1,4]',
  last_backup_at INTEGER,
  last_backup_name TEXT,
  last_backup_error TEXT,
  last_backup_attempt_at INTEGER,
  connected_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
