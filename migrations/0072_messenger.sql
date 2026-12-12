-- Facebook phase 3: Messenger conversations in the inbox, and automatic Messenger replies.
-- Kept apart from the Instagram tables (participants/messages belong to an Instagram account).
CREATE TABLE IF NOT EXISTS fb_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  psid TEXT NOT NULL,                 -- page-scoped id of the person
  name TEXT,
  profile_pic_url TEXT,
  profile_at INTEGER,                 -- last profile fetch attempt
  last_message_at INTEGER,
  last_user_message_at INTEGER,       -- last inbound message (opens the 24-hour window)
  inbox_read_at INTEGER,
  inbox_label TEXT,
  inbox_label_source TEXT,
  welcomed_at INTEGER,                -- when the welcome message was sent (once per person)
  created_at INTEGER NOT NULL,
  UNIQUE (page_id, psid)
);
CREATE INDEX IF NOT EXISTS fb_participants_inbox ON fb_participants(tenant_id, last_message_at);

CREATE TABLE IF NOT EXISTS fb_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_id INTEGER NOT NULL REFERENCES fb_participants(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  source TEXT NOT NULL,               -- user | bot | manual | app (sent from Facebook itself)
  text TEXT,
  mid TEXT,
  sent_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS fb_messages_mid ON fb_messages(mid) WHERE mid IS NOT NULL;
CREATE INDEX IF NOT EXISTS fb_messages_participant ON fb_messages(participant_id, id);

-- Rule kinds: comment (existing), message (keyword in a Messenger message), welcome (first message from a person).
ALTER TABLE facebook_rules ADD COLUMN kind TEXT NOT NULL DEFAULT 'comment';
-- Comment rules on chosen posts only (JSON array of post ids "pageid_postid"; null/empty = every post).
ALTER TABLE facebook_rules ADD COLUMN post_ids TEXT;
