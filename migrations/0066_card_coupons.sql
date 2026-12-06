-- Discount coupons now apply to card payments: which coupon (and its %) a payment used; its use is counted when paid.
ALTER TABLE card_payments ADD COLUMN coupon_id INTEGER;
ALTER TABLE card_payments ADD COLUMN coupon_pct INTEGER;
