-- WhatsApp-style ticks on the owner's support replies: each reply keeps when the customer first read it.
-- Replies sent before: read at the customer's last opening of the ticket, if that came after them.
ALTER TABLE support_messages ADD COLUMN read_at INTEGER;
UPDATE support_messages SET read_at = (SELECT t.customer_read_at FROM support_threads t WHERE t.id = support_messages.thread_id)
 WHERE sender = 'owner' AND created_at <= COALESCE((SELECT t.customer_read_at FROM support_threads t WHERE t.id = support_messages.thread_id), 0);
