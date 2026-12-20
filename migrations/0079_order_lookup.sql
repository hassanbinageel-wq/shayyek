-- «وين طلبي؟»: find an order by the number the shopper sees (Salla's reference) quickly.
CREATE INDEX IF NOT EXISTS store_orders_reference ON store_orders(store_id, reference);
