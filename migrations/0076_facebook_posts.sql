-- Facebook extras (next Meta review): the permissions the person granted, and posts published or scheduled on the Page.
ALTER TABLE facebook_pages ADD COLUMN scopes TEXT;          -- comma-separated granted permissions (from /me/permissions)

-- Posts made from Shayyek. Meta schedules them itself (scheduled_publish_time); we keep the record for the calendar.
CREATE TABLE IF NOT EXISTS fb_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  message TEXT,
  link TEXT,
  media TEXT NOT NULL DEFAULT '[]',     -- JSON [r2 key] of JPEG images, removed once Meta has them
  publish_at INTEGER,                   -- null = published right away
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','published','failed','canceled')),
  fb_post_id TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fb_posts_tenant ON fb_posts(tenant_id, publish_at);
