ALTER TABLE otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_channel_check;
ALTER TABLE otp_challenges ADD CONSTRAINT otp_challenges_channel_check CHECK (channel IN ('email', 'sms', 'whatsapp'));
