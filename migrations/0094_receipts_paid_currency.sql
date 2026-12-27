-- What the customer actually sent (the owner picks it when approving): the currency, the amount in it, and the
-- exchange rate used; sar_value is that amount in Saudi riyals (halalas), so the reports total in SAR.
-- paid_rate: for YER / YER_SAN «1 SAR = rate»; for USD «1 USD = rate SAR».
ALTER TABLE manual_payments ADD COLUMN paid_currency TEXT;
ALTER TABLE manual_payments ADD COLUMN paid_amount REAL;
ALTER TABLE manual_payments ADD COLUMN paid_rate REAL;
ALTER TABLE manual_payments ADD COLUMN sar_value INTEGER;
-- Deleted by the owner: gone from the review list and the reports (and from the customer's list); the file too.
ALTER TABLE manual_payments ADD COLUMN owner_deleted_at INTEGER;
