-- The account holder's mobile number (E.164, e.g. +967771234567), asked at sign-up; existing accounts are asked
-- on their next login. Its country code later decides which payment methods the account sees.
ALTER TABLE tenants ADD COLUMN phone TEXT;
ALTER TABLE tenants ADD COLUMN phone_at INTEGER;
