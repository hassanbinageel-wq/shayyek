-- Many customers at once: each Instagram account waits in its own line, and the lines are served in turn.
-- turn = the Instagram account's row id (0 = not known). Only for the order of work: account_id keeps its meaning.
ALTER TABLE action_jobs ADD COLUMN turn INTEGER NOT NULL DEFAULT 0;
UPDATE action_jobs SET turn = account_id WHERE status IN ('pending','retry_scheduled') AND account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS action_jobs_turn ON action_jobs(is_demo, turn, run_at, id) WHERE status IN ('pending','retry_scheduled');
-- Instagram said «too many» for this account: its line rests until then, instead of asking again with every message.
ALTER TABLE instagram_accounts ADD COLUMN send_hold_until INTEGER;
