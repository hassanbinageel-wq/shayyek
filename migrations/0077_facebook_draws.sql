-- Facebook draws (comments of a Page post). Draws stay tied to a campaign row: Facebook draws use one hidden, archived
-- holder campaign per customer, so the existing draws table and its entries / winners / cards are kept as they are.
ALTER TABLE draws ADD COLUMN platform TEXT NOT NULL DEFAULT 'instagram';
