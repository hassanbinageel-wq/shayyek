-- Messenger «القائمة التلقائية»: when the menu was last sent to a person (trigger "first" / "daily").
ALTER TABLE fb_participants ADD COLUMN menu_sent_at INTEGER;
