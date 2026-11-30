-- Push notifications. A device registers its Expo push token with the teams it follows and which alerts it wants;
-- it works signed out (user_id NULL) and is linked to the account when signed in (needed for prediction alerts).

CREATE TABLE push_devices (
  token      text PRIMARY KEY,                -- ExponentPushToken[...]
  user_id    uuid REFERENCES users (id) ON DELETE SET NULL,
  platform   text NOT NULL CHECK (platform IN ('ios', 'android')),
  lang       text NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'hi')),
  teams      text[] NOT NULL DEFAULT '{}',    -- followed team ids
  prefs      jsonb NOT NULL DEFAULT '{}',     -- { start, wickets, results, predictions }: false turns one off
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_devices_teams_idx ON push_devices USING gin (teams);
CREATE INDEX push_devices_user_idx ON push_devices (user_id);

-- Every alert sent, by a stable key ("start:71033", "wkt:71033:England Inning 1:3"), so a restart or a
-- repeated poll never sends the same one twice.
CREATE TABLE push_events (
  key        text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
