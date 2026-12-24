-- «عجلة الحظ»: a code's expiry date shown to winners, the account holder's own test spins (counted nowhere and never
-- given a code from the list), and the low-codes alerts already sent (so each goes once until codes are added).
ALTER TABLE wheels ADD COLUMN code_valid_until INTEGER;
ALTER TABLE wheels ADD COLUMN alerts TEXT NOT NULL DEFAULT '';
ALTER TABLE wheel_spins ADD COLUMN test INTEGER NOT NULL DEFAULT 0;
