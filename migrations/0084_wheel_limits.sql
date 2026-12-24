-- «عجلة الحظ» protections: an end date, a time limit on each link, a cap on how many people win each prize, and
-- unique codes (one per winner, never handed to anyone else). Prizes gain a stable id inside wheels.prizes (JSON);
-- prizes saved before it are known as '#<index>', which is what the past spins are labelled with here.
ALTER TABLE wheels ADD COLUMN ends_at INTEGER;      -- no spins after this time (NULL = no end)
ALTER TABLE wheels ADD COLUMN link_hours INTEGER;   -- a link must be spun within this many hours (NULL = no limit)
ALTER TABLE wheel_spins ADD COLUMN prize_id TEXT;
UPDATE wheel_spins SET prize_id = '#' || prize_index WHERE prize_index IS NOT NULL;
CREATE INDEX IF NOT EXISTS wheel_spins_prize ON wheel_spins(wheel_id, prize_id, spun_at);

CREATE TABLE IF NOT EXISTS wheel_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wheel_id INTEGER NOT NULL REFERENCES wheels(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL,
  prize_id TEXT NOT NULL,
  code TEXT NOT NULL,
  spin_id INTEGER,                 -- the spin it went to (NULL = still free)
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (wheel_id, code)
);
CREATE INDEX IF NOT EXISTS wheel_codes_free ON wheel_codes(wheel_id, prize_id, spin_id);
