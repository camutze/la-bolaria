-- Índices em attempted_at para acelerar a limpeza de tentativas antigas (I32).
CREATE INDEX IF NOT EXISTS idx_order_rate_limits_attempted ON order_rate_limits (attempted_at);
CREATE INDEX IF NOT EXISTS idx_login_attempts_attempted ON login_attempts (attempted_at);
