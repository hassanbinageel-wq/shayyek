-- The "your subscription ended" notice goes out once per end date (stores the plan_expires_at it was sent for).
ALTER TABLE tenants ADD COLUMN expired_notice_for INTEGER;
