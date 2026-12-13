-- Additive support for Twilio WhatsApp verification, channel preferences, and phone OTP status.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_phone_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ;

ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS preferred_channel VARCHAR(16) NOT NULL DEFAULT 'whatsapp';
ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS phone_verification_code_hash VARCHAR(64);
ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS phone_verification_expires_at TIMESTAMPTZ;
ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS phone_verification_target VARCHAR(24);
