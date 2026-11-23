-- Digest schema. Times are Unix epoch milliseconds.

-- One row per sender address (the original sender for forwarded mail).
CREATE TABLE sources (
  id              INTEGER PRIMARY KEY,
  address         TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  list_id         TEXT,
  status          TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('unknown', 'allowed', 'muted')),
  first_seen      INTEGER NOT NULL,
  last_seen       INTEGER NOT NULL,
  received_count  INTEGER NOT NULL DEFAULT 0,
  dropped_count   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE newsletters (
  id              INTEGER PRIMARY KEY,
  message_id      TEXT NOT NULL UNIQUE,
  received_at     INTEGER NOT NULL,
  sent_at         INTEGER,
  source_id       INTEGER NOT NULL REFERENCES sources(id),
  from_address    TEXT NOT NULL,
  newsletter      TEXT NOT NULL,
  list_id         TEXT,
  subject         TEXT NOT NULL,
  text            TEXT NOT NULL,           -- cleaned Markdown-ish text
  links_json      TEXT NOT NULL DEFAULT '[]',
  word_count      INTEGER NOT NULL DEFAULT 0,
  forwarded       INTEGER NOT NULL DEFAULT 0,
  forwarded_by    TEXT,
  unknown_sender  INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'summarised', 'failed')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  last_attempt_at INTEGER,
  error           TEXT,
  summary_json    TEXT,
  model           TEXT
);
CREATE INDEX idx_newsletters_received ON newsletters (received_at);
CREATE INDEX idx_newsletters_status ON newsletters (status, received_at);
CREATE INDEX idx_newsletters_source ON newsletters (source_id, received_at);

-- Original HTML (sanitised), kept apart so list queries stay light. Optional per row.
CREATE TABLE newsletter_html (
  newsletter_id   INTEGER PRIMARY KEY REFERENCES newsletters(id) ON DELETE CASCADE,
  html            TEXT NOT NULL
);

CREATE TABLE digests (
  id              INTEGER PRIMARY KEY,
  day             TEXT NOT NULL UNIQUE,    -- edition date (YYYY-MM-DD, local)
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  window_start    INTEGER NOT NULL,
  window_end      INTEGER NOT NULL,
  complete        INTEGER NOT NULL DEFAULT 0, -- 1 once built at/after the scheduled time
  item_count      INTEGER NOT NULL DEFAULT 0,
  intro           TEXT NOT NULL DEFAULT '',
  content_json    TEXT NOT NULL,           -- DigestContent + item snapshots
  model           TEXT NOT NULL DEFAULT '',
  error           TEXT
);

-- Gmail forwarding confirmations (and future system notices).
CREATE TABLE notices (
  id              INTEGER PRIMARY KEY,
  kind            TEXT NOT NULL,
  received_at     INTEGER NOT NULL,
  subject         TEXT NOT NULL,
  code            TEXT,
  link            TEXT,
  requester       TEXT,
  verified        INTEGER NOT NULL DEFAULT 0,
  dismissed       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE settings (
  key             TEXT PRIMARY KEY,
  value           TEXT NOT NULL
);

-- Full-text search over newsletters and digests (maintained by the app).
CREATE VIRTUAL TABLE search_fts USING fts5 (
  kind UNINDEXED,
  ref_id UNINDEXED,
  day UNINDEXED,
  title,
  body,
  tokenize = 'porter unicode61 remove_diacritics 2'
);
