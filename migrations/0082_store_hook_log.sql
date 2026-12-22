-- «متجر خاص»: the last messages a custom store sent (what, which order or product, the result), so the account holder
-- sees why something did not arrive. Kept to the latest 50 per store.
CREATE TABLE IF NOT EXISTS store_hook_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  received_at INTEGER NOT NULL,
  event TEXT NOT NULL,
  ref TEXT,               -- the order number / id, or the product id (or a count for products.sync)
  ok INTEGER NOT NULL,
  detail TEXT             -- the result, or why it was refused
);
CREATE INDEX IF NOT EXISTS store_hook_log_store ON store_hook_log(store_id, id);
