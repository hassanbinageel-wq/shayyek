-- «المنشور القادم فقط»: the campaign waits for the first post/reel (or story) published after it is turned on,
-- attaches to that one item only (campaign_media), and then stays on it.
ALTER TABLE campaigns ADD COLUMN next_media_only INTEGER NOT NULL DEFAULT 0;
