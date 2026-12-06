-- Fixed activation codes: one code the owner names (e.g. RAMADAN), given to many people. Typed in the same
-- «كود الخصم» box; on an allowed plan it activates the plan at once with no payment. One use per customer.
CREATE TABLE fixed_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,              -- upper-case A-Z 0-9 _ -
  plan_ids TEXT NOT NULL,                 -- JSON list of plan ids it activates
  days INTEGER,                           -- NULL = the plan's normal period
  expires_at INTEGER,
  max_uses INTEGER,                       -- NULL = no limit
  uses INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE fixed_code_uses (
  code_id INTEGER NOT NULL,
  tenant_id INTEGER NOT NULL,
  plan_id TEXT NOT NULL,
  used_at INTEGER NOT NULL,
  PRIMARY KEY (code_id, tenant_id)
);
