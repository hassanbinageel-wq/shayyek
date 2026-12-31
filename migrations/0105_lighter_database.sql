-- Every index is written again with each comment and message. These are used by nothing that matters, or by one narrow use.
DROP INDEX IF EXISTS action_jobs_due;            -- the queue uses action_jobs_turn
DROP INDEX IF EXISTS action_jobs_created;        -- only the owner's usage estimate, which now reads per account
DROP INDEX IF EXISTS webhook_events_status;      -- one owner check, served by webhook_events_received
DROP INDEX IF EXISTS participants_last_message;  -- the inbox reads per account
DROP INDEX IF EXISTS participants_inbox_pic;
-- Only the jobs that have a campaign or a conversation (a received comment's job has neither).
DROP INDEX IF EXISTS action_jobs_campaign;
CREATE INDEX action_jobs_campaign ON action_jobs(campaign_id) WHERE campaign_id IS NOT NULL;
DROP INDEX IF EXISTS action_jobs_flow;
CREATE INDEX action_jobs_flow ON action_jobs(flow_id) WHERE flow_id IS NOT NULL;
-- Figures that are expensive to count, kept for a few minutes (numbers only, no personal data).
CREATE TABLE read_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
