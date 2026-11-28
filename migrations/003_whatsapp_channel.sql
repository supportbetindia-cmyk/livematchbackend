-- Codes can also be delivered by WhatsApp. A WhatsApp sign-in proves the same thing as SMS: the person controls
-- this phone number, so both lead to the same account (users.phone).
ALTER TABLE otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_channel_check;
ALTER TABLE otp_challenges ADD CONSTRAINT otp_challenges_channel_check CHECK (channel IN ('email', 'sms', 'whatsapp'));
