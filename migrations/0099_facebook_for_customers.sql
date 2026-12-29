-- Meta approved the Page and Messenger permissions (2026-12-29): Facebook is open to every customer whose plan has it.
INSERT INTO app_settings (key, value, updated_at) VALUES ('facebook_customers', 'true', CAST(strftime('%s', 'now') AS INTEGER) * 1000)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;
-- Posting, scheduling and Page insights need two more permissions: «قريبًا» for every customer until Meta approves them.
DELETE FROM app_settings WHERE key = 'facebook_extras_customers' OR key LIKE 't%:facebook_extras_access';
