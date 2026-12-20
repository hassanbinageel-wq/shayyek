-- «عجلة الحظ»: an Instagram comment automation can send a link to a prize wheel instead of its content link.
-- Each person spins once; the result is drawn on the server and the prize code is also sent in the DM.
CREATE TABLE IF NOT EXISTS wheels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  campaign_id INTEGER NOT NULL UNIQUE REFERENCES campaigns(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  title TEXT,                      -- shown on the wheel page (default: «لف وجرّب حظك!»)
  message TEXT,                    -- the DM text above the «لف العجلة» button
  prizes TEXT NOT NULL,            -- JSON [{label, code, weight, color}]; an empty code = no prize («حظ أوفر»)
  shop_url TEXT,                   -- «تسوّق الحين» after a win
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS wheels_tenant ON wheels(tenant_id);

CREATE TABLE IF NOT EXISTS wheel_spins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wheel_id INTEGER NOT NULL REFERENCES wheels(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL,
  participant_id INTEGER NOT NULL,
  flow_id INTEGER,
  token TEXT NOT NULL UNIQUE,      -- the secret in the person's wheel link
  prize_index INTEGER,
  prize_label TEXT,
  code TEXT,
  opened_at INTEGER,
  spun_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (wheel_id, participant_id)
);
CREATE INDEX IF NOT EXISTS wheel_spins_wheel ON wheel_spins(wheel_id, spun_at);
