-- Sign in with Google, Facebook or Apple. One user can have several linked provider accounts.

-- A social account may come without an email (Facebook, or Apple when the person hides it), so a user no longer
-- needs an email or phone.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_check;
ALTER TABLE users ADD COLUMN avatar_url text;

CREATE TABLE user_identities (
  provider         text NOT NULL CHECK (provider IN ('google', 'facebook', 'apple')),
  provider_user_id text NOT NULL,            -- the provider's permanent id for this person (the token's "sub")
  user_id          uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  email            text,                     -- as the provider reported it (for support; never used to log in)
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_user_id)
);
CREATE INDEX user_identities_user_idx ON user_identities (user_id);
