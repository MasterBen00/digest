-- Revocable login sessions. The cookie carries "<id>.<HMAC(id)>"; a session is valid only while
-- its row exists, hasn't expired, and was created under the current APP_PASSWORD (password_fp is
-- an HMAC fingerprint of it, keyed by SESSION_SECRET, never the password). Logout deletes the
-- row; the daily cleanup in the cron prunes expired ones.
CREATE TABLE sessions (
  id              TEXT PRIMARY KEY,        -- random, 144 bits
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  password_fp     TEXT NOT NULL
);
CREATE INDEX idx_sessions_expires ON sessions (expires_at);
