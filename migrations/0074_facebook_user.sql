-- The Facebook user (app-scoped id) who connected the Page: Meta's «Deauthorize» and «Data deletion» callbacks name
-- the person, not the Page.
ALTER TABLE facebook_pages ADD COLUMN fb_user_id TEXT;
CREATE INDEX IF NOT EXISTS facebook_pages_user ON facebook_pages(fb_user_id);
