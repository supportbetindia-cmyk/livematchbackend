-- Passwordless OTP auth: users, one-time codes, and refresh-token sessions.

CREATE TABLE users (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email             text UNIQUE,           -- normalized: trimmed + lowercase
  phone             text UNIQUE,           -- normalized: E.164, e.g. +919876543210
  name              text,
  email_verified_at timestamptz,
  phone_verified_at timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

-- One row per code sent. Only the newest unconsumed, unexpired row for an identifier is valid.
CREATE TABLE otp_challenges (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel     text NOT NULL CHECK (channel IN ('email', 'sms')),
  identifier  text NOT NULL,
  code_hash   text NOT NULL,               -- HMAC-SHA256 with OTP_SECRET; the code itself is never stored
  attempts    int  NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,                 -- set when used, replaced, or locked after too many attempts
  ip          inet,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_challenges_identifier_idx ON otp_challenges (identifier, created_at DESC);
CREATE INDEX otp_challenges_ip_idx ON otp_challenges (ip, created_at DESC);

-- One row per signed-in device. The refresh token is "<id>.<secret>"; only sha256(secret) is stored,
-- and it's replaced on every refresh (rotation).
CREATE TABLE sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  refresh_token_hash text NOT NULL,
  user_agent         text,
  ip                 inet,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_used_at       timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  revoked_at         timestamptz
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
