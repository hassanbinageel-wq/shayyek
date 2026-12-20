-- Staff: the platforms a staff login works on (JSON list of instagram / facebook / whatsapp). NULL = every platform,
-- so staff added before this keep what they had.
ALTER TABLE admin_users ADD COLUMN platforms TEXT;
