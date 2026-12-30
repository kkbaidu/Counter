-- The branch has its own name now, so the sample shop's name should not repeat it on receipts.
UPDATE business SET name = 'Sample Mini Mart' WHERE id = '00000000-0000-4000-8000-000000000001' AND name = 'Sample Mini Mart, Madina';
