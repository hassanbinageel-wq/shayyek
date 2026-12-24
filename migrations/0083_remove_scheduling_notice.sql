-- The owner removed the automatic «باقتك الجديدة فيها جدولة النشر» message: the copies already sent leave the
-- owner's message log and the customers' bells (only this message, matched by its fixed title).
DELETE FROM app_notifications WHERE owner_message_id IN (SELECT id FROM owner_messages WHERE title = '🗓️ باقتك الجديدة فيها جدولة النشر');
DELETE FROM owner_message_receipts WHERE owner_message_id IN (SELECT id FROM owner_messages WHERE title = '🗓️ باقتك الجديدة فيها جدولة النشر');
DELETE FROM owner_messages WHERE title = '🗓️ باقتك الجديدة فيها جدولة النشر';
