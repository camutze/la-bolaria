CREATE TABLE admin_totp (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  secret_encrypted TEXT NOT NULL,
  recovery_hashes TEXT NOT NULL,
  last_used_step INTEGER NOT NULL DEFAULT -1,
  session_version INTEGER NOT NULL,
  enabled_at INTEGER NOT NULL
);

CREATE TABLE unit_cashiers (
  unit_id TEXT PRIMARY KEY REFERENCES units(id) ON UPDATE CASCADE ON DELETE CASCADE,
  password_hash TEXT,
  password_salt TEXT,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  can_edit_stock INTEGER NOT NULL DEFAULT 0 CHECK (can_edit_stock IN (0, 1)),
  can_close_today INTEGER NOT NULL DEFAULT 0 CHECK (can_close_today IN (0, 1)),
  session_version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (enabled = 0 OR (password_hash IS NOT NULL AND password_salt IS NOT NULL))
);

CREATE TABLE profile_login_attempts (
  profile_ip_hash TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);
CREATE INDEX idx_profile_login_limit ON profile_login_attempts (profile_ip_hash, attempted_at);
CREATE INDEX idx_profile_login_cleanup ON profile_login_attempts (attempted_at);
