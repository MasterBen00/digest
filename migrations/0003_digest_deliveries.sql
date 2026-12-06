CREATE TABLE digest_deliveries (
  digest_id INTEGER NOT NULL REFERENCES digests(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  destination TEXT NOT NULL,
  request_body TEXT NOT NULL,
  provider_key TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  first_attempt_at INTEGER NOT NULL,
  delivered_at INTEGER,
  PRIMARY KEY (digest_id, channel, destination)
);

CREATE INDEX digest_deliveries_retry ON digest_deliveries(channel, destination, next_attempt_at)
  WHERE delivered_at IS NULL;
