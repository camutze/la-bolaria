-- Sessões do painel encerradas com "Sair" (docs/SEGURANCA.md, S4). Cada sessão tem um identificador
-- aleatório (jti); ao sair, ele fica aqui até a sessão vencer (expires_at, em segundos) e é recusado.
CREATE TABLE IF NOT EXISTS revoked_sessions (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revoked_sessions_expires_at ON revoked_sessions (expires_at);
