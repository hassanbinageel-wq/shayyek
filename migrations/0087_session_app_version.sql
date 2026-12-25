-- The app version a session last reported (the phone app sends its own; sessions from older apps stay NULL).
ALTER TABLE sessions ADD COLUMN app_version TEXT;
