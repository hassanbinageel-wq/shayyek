-- Emails the team starts itself from the support page, and replies whose file is attached before they are emailed:
-- 'pending' = saved, not emailed yet; 'sent' = emailed. NULL = a message that was never held back.
ALTER TABLE support_messages ADD COLUMN email_state TEXT;
