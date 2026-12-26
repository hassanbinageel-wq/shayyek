-- Paying by bank / wallet transfer (shown to accounts with a Yemeni number, or as the owner sets per account):
-- the customer uploads the receipt, the owner reviews it and activates the plan or adds the messages.
CREATE TABLE manual_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('plan', 'topup')),
  plan_id TEXT,                         -- the plan bought (purpose plan) or the plan the pack is for
  days INTEGER NOT NULL DEFAULT 0,      -- days the plan period buys
  pack_id INTEGER,                      -- purpose topup
  messages INTEGER,                     -- purpose topup
  amount INTEGER NOT NULL,              -- halalas (SAR), the same price as by card
  offer_id INTEGER,
  coupon_id INTEGER,                    -- a discount coupon typed on the plans page (counted as used once approved)
  coupon_pct INTEGER,
  provider_id INTEGER,
  provider_name TEXT NOT NULL,          -- kept as it was when paid (the bank may be renamed or deleted later)
  txn_ref TEXT NOT NULL,                -- the transfer number the customer typed
  txn_norm TEXT NOT NULL,               -- digits/letters only, upper case (for the duplicate check)
  file_key TEXT NOT NULL,
  file_mime TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  file_hash TEXT NOT NULL,              -- sha256 of the file (the same receipt uploaded twice)
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'canceled')),
  reject_reason TEXT,
  reviewed_by TEXT,
  reviewed_at INTEGER,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX manual_payments_tenant ON manual_payments(tenant_id, id);
CREATE INDEX manual_payments_status ON manual_payments(status, id);
CREATE INDEX manual_payments_hash ON manual_payments(file_hash);
CREATE INDEX manual_payments_txn ON manual_payments(txn_norm);

-- Who sees the transfer methods: auto = by the account's number (+967), on = always, off = never.
ALTER TABLE tenants ADD COLUMN manual_pay TEXT NOT NULL DEFAULT 'auto';
