-- «دخول من جهاز جديد»: the devices each login has used (browser or app + system), to alert on a new one.
CREATE TABLE known_devices (
  user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  device_key TEXT NOT NULL,        -- sha-256 of client + browser + system (no IP, nothing personal)
  label TEXT NOT NULL,             -- e.g. «Chrome على Windows»
  country TEXT,                    -- two-letter code of the first login from it
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, device_key)
);
