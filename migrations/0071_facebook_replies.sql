-- Facebook phase 2: automatic replies to Page comments (public reply on the comment + private reply in Messenger).
CREATE TABLE IF NOT EXISTS facebook_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  match_all INTEGER NOT NULL DEFAULT 0,
  keywords TEXT NOT NULL DEFAULT '[]',     -- JSON array of words; a comment matches when it contains one of them
  public_reply_text TEXT,                  -- reply under the comment (optional)
  dm_text TEXT,                            -- private reply in Messenger (optional)
  dm_url TEXT,                             -- link added under the private reply (optional)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS facebook_rules_tenant ON facebook_rules(tenant_id, status);

-- One row per comment we acted on: dedup (Meta retries webhooks), the 24-hour per-person limit, and the activity log.
CREATE TABLE IF NOT EXISTS facebook_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  page_id TEXT NOT NULL,
  rule_id INTEGER,
  comment_id TEXT NOT NULL UNIQUE,
  from_id TEXT NOT NULL,
  keyword TEXT,
  public_status TEXT NOT NULL DEFAULT 'skipped',   -- sent | failed | skipped
  dm_status TEXT NOT NULL DEFAULT 'skipped',       -- sent | failed | skipped
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS facebook_replies_tenant ON facebook_replies(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS facebook_replies_person ON facebook_replies(rule_id, from_id, created_at);
