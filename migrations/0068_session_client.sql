-- Which client a session was last seen on: app (the phone app), web-mobile (the site on a phone), web-desktop.
ALTER TABLE sessions ADD COLUMN client TEXT;
