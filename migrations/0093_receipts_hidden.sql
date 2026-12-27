-- A customer can remove a receipt from their own list («حذف»). The owner's record stays (approved payments are
-- part of the accounts), so it is only hidden from the customer.
ALTER TABLE manual_payments ADD COLUMN customer_hidden INTEGER NOT NULL DEFAULT 0;
