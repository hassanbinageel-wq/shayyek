-- A customer whose Instagram account was connected without all the permissions it needs gets one automatic
-- message (15 minutes after connecting, if still missing); the owner is told it went, and again when it is fixed.
-- Reset on each new connection. Customers the owner already wrote to privately in the last 3 days count as told.
ALTER TABLE instagram_accounts ADD COLUMN scope_alert_at INTEGER;
UPDATE instagram_accounts SET scope_alert_at = CAST(strftime('%s','now') AS INTEGER) * 1000
 WHERE tenant_id IN (SELECT tenant_id FROM owner_messages WHERE tenant_id IS NOT NULL AND created_at > (CAST(strftime('%s','now') AS INTEGER) - 3 * 86400) * 1000);
