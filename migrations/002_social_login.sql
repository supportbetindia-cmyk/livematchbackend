ALTER TABLE users DROP CONSTRAINT IF EXISTS users_check;
ALTER TABLE users ADD COLUMN avatar_url text;

CREATE TABLE user_identities (
  provider         text NOT NULL CHECK (provider IN ('google', 'facebook', 'apple')),
  provider_user_id text NOT NULL,
  user_id          uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  email            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_user_id)
);
CREATE INDEX user_identities_user_idx ON user_identities (user_id);
