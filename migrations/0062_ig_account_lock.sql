-- One Instagram account per subscription: the customer stays on the first account they connect.
-- Switching to another account needs the owner's approval (one-time pass, cleared after use).
ALTER TABLE tenants ADD COLUMN ig_bound_id TEXT;
ALTER TABLE tenants ADD COLUMN ig_bound_username TEXT;
ALTER TABLE tenants ADD COLUMN ig_change_allowed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN ig_change_request TEXT;   -- JSON {ig_user_id, username, at} of a refused switch
-- Existing customers are bound to the account they use now (the active one, else the most recent).
UPDATE tenants SET
  ig_bound_id = (SELECT a.ig_user_id FROM instagram_accounts a WHERE a.tenant_id = tenants.id AND a.is_demo = 0 ORDER BY (a.status = 'active') DESC, COALESCE(a.connected_at, a.updated_at) DESC LIMIT 1),
  ig_bound_username = (SELECT a.username FROM instagram_accounts a WHERE a.tenant_id = tenants.id AND a.is_demo = 0 ORDER BY (a.status = 'active') DESC, COALESCE(a.connected_at, a.updated_at) DESC LIMIT 1)
WHERE is_owner = 0;
