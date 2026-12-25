-- Draws on very big posts: eligibility is worked out in the database in batches instead of in memory.
-- person_key: the identity used for «one chance per person» (id:<author_id> or u:<username>), filled with eligibility.
ALTER TABLE draw_entries ADD COLUMN person_key TEXT;
-- Which settings the stored eligibility belongs to, and the last entry id worked out under them.
ALTER TABLE draws ADD COLUMN elig_sig TEXT;
ALTER TABLE draws ADD COLUMN elig_cursor INTEGER NOT NULL DEFAULT 0;
CREATE INDEX draw_entries_person ON draw_entries(draw_id, eligible, person_key);
