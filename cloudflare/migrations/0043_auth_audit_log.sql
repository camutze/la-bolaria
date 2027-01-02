-- I44: Histórico das últimas 50 tentativas de login no painel administrativo (somente Super Admin).
CREATE TABLE IF NOT EXISTS auth_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  event TEXT NOT NULL,
  outcome TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  unit_id TEXT,
  ip_masked TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_auth_audit_log_created_at
  ON auth_audit_log (created_at DESC, id DESC);
