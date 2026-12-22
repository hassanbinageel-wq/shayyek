-- «متجر خاص»: a store built by the account holder sends its orders to Shayyek (POST /webhooks/store) with an API key.
-- stores.platform gains 'custom' (a CHECK constraint, so the table is rebuilt). Its two child tables are kept in
-- copies and rebuilt after it, so dropping the old table cascades to nothing. Every row is copied back as it was.
PRAGMA defer_foreign_keys = true;

CREATE TABLE store_products_bak AS SELECT * FROM store_products;
CREATE TABLE store_orders_bak AS SELECT * FROM store_orders;
DROP TABLE store_products;
DROP TABLE store_orders;

CREATE TABLE stores_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('salla','zid','custom')),
  merchant_id TEXT NOT NULL,
  name TEXT,
  domain TEXT,
  avatar_url TEXT,
  token_ciphertext TEXT,
  token_iv TEXT,
  refresh_ciphertext TEXT,
  refresh_iv TEXT,
  token_expires_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','needs_reauth','disconnected')),
  last_error TEXT,
  products_synced_at INTEGER,
  connected_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  default_cost_pct REAL,
  api_key_hash TEXT,          -- custom store: sha-256 of its API key (the key itself is shown once, never stored)
  api_key_hint TEXT,          -- custom store: the key's last 4 characters, to recognise it
  last_event_at INTEGER,      -- custom store: when its last event arrived
  UNIQUE (platform, merchant_id)
);
INSERT INTO stores_new (id, tenant_id, platform, merchant_id, name, domain, avatar_url, token_ciphertext, token_iv, refresh_ciphertext, refresh_iv,
  token_expires_at, status, last_error, products_synced_at, connected_at, created_at, updated_at, default_cost_pct)
SELECT id, tenant_id, platform, merchant_id, name, domain, avatar_url, token_ciphertext, token_iv, refresh_ciphertext, refresh_iv,
  token_expires_at, status, last_error, products_synced_at, connected_at, created_at, updated_at, default_cost_pct FROM stores;
DROP TABLE stores;
ALTER TABLE stores_new RENAME TO stores;
CREATE INDEX IF NOT EXISTS stores_tenant ON stores(tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS stores_api_key ON stores(api_key_hash) WHERE api_key_hash IS NOT NULL;

CREATE TABLE store_products (
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  name TEXT,
  url TEXT,
  image_url TEXT,
  price REAL,
  currency TEXT,
  status TEXT,
  updated_at INTEGER NOT NULL,
  cost REAL,
  cost_manual REAL,
  stock_status TEXT,
  quantity INTEGER,
  stock_changed_at INTEGER,
  PRIMARY KEY (store_id, product_id)
);
INSERT INTO store_products (store_id, product_id, name, url, image_url, price, currency, status, updated_at, cost, cost_manual, stock_status, quantity, stock_changed_at)
SELECT store_id, product_id, name, url, image_url, price, currency, status, updated_at, cost, cost_manual, stock_status, quantity, stock_changed_at FROM store_products_bak;

CREATE TABLE store_orders (
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL,
  reference TEXT,
  status TEXT,
  total REAL,
  currency TEXT,
  coupon TEXT,
  items TEXT NOT NULL DEFAULT '[]',
  ordered_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  subtotal REAL,
  discount REAL,
  shipping REAL,
  tax REAL,
  payment_method TEXT,
  customer_hash TEXT,
  city TEXT,
  PRIMARY KEY (store_id, order_id)
);
INSERT INTO store_orders (store_id, order_id, reference, status, total, currency, coupon, items, ordered_at, updated_at, deleted,
  subtotal, discount, shipping, tax, payment_method, customer_hash, city)
SELECT store_id, order_id, reference, status, total, currency, coupon, items, ordered_at, updated_at, deleted,
  subtotal, discount, shipping, tax, payment_method, customer_hash, city FROM store_orders_bak;
CREATE INDEX IF NOT EXISTS store_orders_time ON store_orders(store_id, ordered_at);
CREATE INDEX IF NOT EXISTS store_orders_coupon ON store_orders(store_id, coupon);
CREATE INDEX IF NOT EXISTS idx_store_orders_customer ON store_orders (store_id, customer_hash);
CREATE INDEX IF NOT EXISTS store_orders_reference ON store_orders(store_id, reference);

DROP TABLE store_products_bak;
DROP TABLE store_orders_bak;

-- Events a custom store sent (by its event_id), so a retried event is applied once. Kept a week.
CREATE TABLE IF NOT EXISTS store_events (
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (store_id, event_id)
);
