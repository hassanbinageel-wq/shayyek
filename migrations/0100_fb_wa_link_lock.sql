-- One Facebook Page and one WhatsApp number per subscription, like Instagram (0062): the customer stays on the first
-- one they connect, even after disconnecting it. Another one needs the owner's approval (one-time pass).
ALTER TABLE tenants ADD COLUMN fb_bound_id TEXT;
ALTER TABLE tenants ADD COLUMN fb_bound_name TEXT;
ALTER TABLE tenants ADD COLUMN fb_change_allowed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN fb_change_request TEXT;   -- JSON {id, name, at} of a refused switch
ALTER TABLE tenants ADD COLUMN wa_bound_id TEXT;
ALTER TABLE tenants ADD COLUMN wa_bound_name TEXT;
ALTER TABLE tenants ADD COLUMN wa_change_allowed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN wa_change_request TEXT;
-- Existing customers are bound to what they use now (the connected one, else the most recent).
UPDATE tenants SET
  fb_bound_id = (SELECT p.page_id FROM facebook_pages p WHERE p.tenant_id = tenants.id ORDER BY (p.status != 'disconnected') DESC, p.updated_at DESC LIMIT 1),
  fb_bound_name = (SELECT p.name FROM facebook_pages p WHERE p.tenant_id = tenants.id ORDER BY (p.status != 'disconnected') DESC, p.updated_at DESC LIMIT 1),
  wa_bound_id = (SELECT w.phone_number_id FROM whatsapp_accounts w WHERE w.tenant_id = tenants.id ORDER BY (w.status = 'active') DESC, w.updated_at DESC LIMIT 1),
  wa_bound_name = (SELECT w.display_phone FROM whatsapp_accounts w WHERE w.tenant_id = tenants.id ORDER BY (w.status = 'active') DESC, w.updated_at DESC LIMIT 1)
WHERE is_owner = 0;
