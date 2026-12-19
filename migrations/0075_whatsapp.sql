-- WhatsApp Business (Cloud API) through Embedded Signup, same Meta app. Phase 1: replies to people who write first.
CREATE TABLE IF NOT EXISTS whatsapp_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  waba_id TEXT NOT NULL,
  phone_number_id TEXT NOT NULL UNIQUE,
  business_id TEXT,
  display_phone TEXT,
  verified_name TEXT,
  token_ciphertext TEXT,          -- business token, encrypted (AAD wa-phone:<phone_number_id>)
  token_iv TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disconnected')),
  webhook_status TEXT NOT NULL DEFAULT 'unknown',
  coexistence INTEGER NOT NULL DEFAULT 0,   -- number also used in the WhatsApp Business app
  connected_at INTEGER,
  updated_at INTEGER NOT NULL,
  last_webhook_at INTEGER
);
CREATE INDEX IF NOT EXISTS whatsapp_accounts_tenant ON whatsapp_accounts(tenant_id, status);
CREATE INDEX IF NOT EXISTS whatsapp_accounts_waba ON whatsapp_accounts(waba_id);

-- One-time links to the signup page (the Embedded Signup popup runs on its own page with its own CSP).
CREATE TABLE IF NOT EXISTS whatsapp_signup_states (
  state_hash TEXT PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS whatsapp_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone_number_id TEXT NOT NULL,
  kind TEXT NOT NULL,            -- message | status | other
  payload TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS whatsapp_events_phone ON whatsapp_events(phone_number_id, received_at);

-- People who wrote to the business number, identified by their business-scoped user id (BSUID).
CREATE TABLE IF NOT EXISTS wa_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,
  user_id TEXT NOT NULL,          -- BSUID (always present)
  wa_id TEXT,                     -- phone number, when WhatsApp shares it
  name TEXT,
  last_message_at INTEGER,
  last_user_message_at INTEGER,   -- opens the 24-hour customer service window
  inbox_read_at INTEGER,
  inbox_label TEXT,
  inbox_label_source TEXT,
  welcomed_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (phone_number_id, user_id)
);
CREATE INDEX IF NOT EXISTS wa_participants_inbox ON wa_participants(tenant_id, last_message_at);

CREATE TABLE IF NOT EXISTS wa_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_id INTEGER NOT NULL REFERENCES wa_participants(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  source TEXT NOT NULL,           -- user | bot | manual
  text TEXT,
  mid TEXT,
  sent_by TEXT,
  status TEXT,                    -- outgoing: sent | delivered | read | failed
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS wa_messages_mid ON wa_messages(mid) WHERE mid IS NOT NULL;
CREATE INDEX IF NOT EXISTS wa_messages_participant ON wa_messages(participant_id, id);

-- Automatic replies: welcome (first message from a person) or message (keyword), with up to 3 reply buttons.
CREATE TABLE IF NOT EXISTS whatsapp_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'message' CHECK (kind IN ('message','welcome')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  match_all INTEGER NOT NULL DEFAULT 0,
  keywords TEXT NOT NULL DEFAULT '[]',
  reply_text TEXT NOT NULL,
  reply_url TEXT,
  buttons TEXT NOT NULL DEFAULT '[]', -- JSON [{title, reply}]
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS whatsapp_rules_tenant ON whatsapp_rules(tenant_id, status);

-- One row per incoming message we answered (dedup on Meta retries, 24-hour per-person limit, activity log).
CREATE TABLE IF NOT EXISTS whatsapp_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  phone_number_id TEXT NOT NULL,
  rule_id INTEGER,
  mid TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  keyword TEXT,
  status TEXT NOT NULL DEFAULT 'skipped',   -- sent | failed | skipped
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS whatsapp_replies_tenant ON whatsapp_replies(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS whatsapp_replies_person ON whatsapp_replies(rule_id, user_id, created_at);

-- WhatsApp is part of the top plan («الاحترافية»); the owner can change it per plan.
UPDATE plans SET limits = json_set(limits, '$.whatsapp', json('true')) WHERE id = 'max';
