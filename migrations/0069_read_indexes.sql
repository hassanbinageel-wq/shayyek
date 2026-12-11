-- Fewer rows read by the per-customer dashboard, analytics and usage counts (D1 bills by rows read).
CREATE INDEX IF NOT EXISTS action_jobs_account_created ON action_jobs(account_id, created_at);
CREATE INDEX IF NOT EXISTS webhook_events_account_received ON webhook_events(account_ig_id, received_at);
CREATE INDEX IF NOT EXISTS webhook_events_account_event_time ON webhook_events(account_ig_id, event_time);
