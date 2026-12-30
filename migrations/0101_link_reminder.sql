-- «ذكّر اللي ما ضغط الرابط»: one message, N minutes after the link was sent, to a person who has not opened it
-- (0 = off). link_ask: a comment first gets a question with a button and the link follows the tap, because Instagram
-- only allows messages within 24 hours of the person's own last message.
ALTER TABLE campaigns ADD COLUMN link_reminder_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN link_reminder_text TEXT;
ALTER TABLE campaigns ADD COLUMN link_ask INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN link_ask_text TEXT;
ALTER TABLE campaigns ADD COLUMN link_ask_button TEXT;
ALTER TABLE conversation_flows ADD COLUMN link_reminded_at INTEGER;
