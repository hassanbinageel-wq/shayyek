-- «الأسرع يكسب» (first come, first served): the people who comment first on one post get the prizes of `race_tiers`
-- (JSON: [{count, prize, code}], in order), anyone after them the optional `race_rest` message. `race_count` belongs
-- to the server: how many places are taken. It lives here so that cleaning old conversations never reopens a place.
ALTER TABLE campaigns ADD COLUMN race INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN race_tiers TEXT;
ALTER TABLE campaigns ADD COLUMN race_public INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN race_rest INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN race_rest_text TEXT;
ALTER TABLE campaigns ADD COLUMN race_rest_code TEXT;
ALTER TABLE campaigns ADD COLUMN race_count INTEGER NOT NULL DEFAULT 0;
-- The person's place, and what they won as it was written at that moment.
ALTER TABLE conversation_flows ADD COLUMN race_rank INTEGER;
ALTER TABLE conversation_flows ADD COLUMN race_prize TEXT;
