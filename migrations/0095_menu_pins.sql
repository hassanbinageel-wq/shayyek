-- «المزيد» on phones: the sections this login keeps as the big cards at the top, in order (JSON list of paths,
-- src/shared/nav.ts). NULL = the original order. Kept on the login, so every phone it signs in on looks the same.
ALTER TABLE admin_users ADD COLUMN menu_pins TEXT;
