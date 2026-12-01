CREATE TABLE push_devices (
  token      text PRIMARY KEY,
  user_id    uuid REFERENCES users (id) ON DELETE SET NULL,
  platform   text NOT NULL CHECK (platform IN ('ios', 'android')),
  lang       text NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'hi')),
  teams      text[] NOT NULL DEFAULT '{}',
  prefs      jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_devices_teams_idx ON push_devices USING gin (teams);
CREATE INDEX push_devices_user_idx ON push_devices (user_id);

CREATE TABLE push_events (
  key        text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
