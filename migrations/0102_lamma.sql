-- «لمّة» (group price): people join with a comment on one post; once `lamma_target` people joined within `lamma_days`,
-- everyone gets the discount code (store_coupon) as the one private reply to their comment. The last four columns
-- belong to the server: when the round started, when it ends, when the number was reached, when it was wrapped up.
ALTER TABLE campaigns ADD COLUMN lamma INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN lamma_target INTEGER;
ALTER TABLE campaigns ADD COLUMN lamma_days INTEGER;
ALTER TABLE campaigns ADD COLUMN lamma_price_now REAL;
ALTER TABLE campaigns ADD COLUMN lamma_price REAL;
ALTER TABLE campaigns ADD COLUMN lamma_public INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN lamma_public_text TEXT;
ALTER TABLE campaigns ADD COLUMN lamma_fallback INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN lamma_fallback_text TEXT;
ALTER TABLE campaigns ADD COLUMN lamma_fallback_code TEXT;
ALTER TABLE campaigns ADD COLUMN lamma_started_at INTEGER;
ALTER TABLE campaigns ADD COLUMN lamma_ends_at INTEGER;
ALTER TABLE campaigns ADD COLUMN lamma_completed_at INTEGER;
ALTER TABLE campaigns ADD COLUMN lamma_closed_at INTEGER;
