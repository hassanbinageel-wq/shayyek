-- «لمّة»: when it is not reached, one code per person instead of one for all (JSON array, more than one code), and the
-- codes already handed out (belongs to the server: a later round never gives them again). The person's own code is in
-- conversation_flows.race_code. Plus the public reply under the comments once it is completed.
ALTER TABLE campaigns ADD COLUMN lamma_fallback_codes TEXT;
ALTER TABLE campaigns ADD COLUMN lamma_fallback_used TEXT;
ALTER TABLE campaigns ADD COLUMN lamma_done_public INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN lamma_done_public_text TEXT;
