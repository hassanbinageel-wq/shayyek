-- Facebook Pages (phase 1: connection and incoming events). One page per subscription (like Instagram).
CREATE TABLE IF NOT EXISTS facebook_pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL UNIQUE,
  name TEXT,
  picture_url TEXT,
  token_ciphertext TEXT,             -- AES-GCM encrypted page token (never returned by the API)
  token_iv TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','needs_reauth','disconnected')),
  webhook_status TEXT NOT NULL DEFAULT 'unknown',  -- unknown | subscribed | failed
  connected_at INTEGER,
  last_webhook_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS facebook_pages_tenant ON facebook_pages(tenant_id);

-- After Facebook Login, the pages the person manages wait here (encrypted, 15 minutes) until they pick one.
CREATE TABLE IF NOT EXISTS facebook_oauth_pending (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  tenant_id INTEGER NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Raw page webhook entries (phase 1 stores them; replies come in the next phase).
CREATE TABLE IF NOT EXISTS facebook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id TEXT NOT NULL,
  kind TEXT NOT NULL,                -- feed | messaging | other
  payload TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS facebook_events_page ON facebook_events(page_id, received_at);

-- Facebook is part of the top plan («الاحترافية»); the owner can change it per plan.
UPDATE plans SET limits = json_set(limits, '$.facebook', json('true')) WHERE id = 'max';
