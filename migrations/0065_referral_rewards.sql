-- Referral reward details: what the referred customer got (days, messages), whether the referrer got it too,
-- and when both were told (notifications go out from the scheduled run, with push).
ALTER TABLE tenants ADD COLUMN referral_reward_days INTEGER;
ALTER TABLE tenants ADD COLUMN referral_reward_messages INTEGER;
ALTER TABLE tenants ADD COLUMN referral_referrer_rewarded INTEGER;
ALTER TABLE tenants ADD COLUMN referral_notified_at INTEGER;
-- Rewards given before this change were already announced.
UPDATE tenants SET referral_notified_at = referral_rewarded_at WHERE referral_rewarded_at IS NOT NULL;
