-- Presence: when a session's app/site was closed or sent to the background (cleared when it comes back).
ALTER TABLE sessions ADD COLUMN left_at INTEGER;
