-- Sample data for development. Never run this against a real shop's database.
INSERT INTO business (id, name, vat_registered) VALUES ('00000000-0000-4000-8000-000000000001', 'Sample Mini Mart, Madina', true);
--> statement-breakpoint
INSERT INTO branch (id, business_id, code) VALUES ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000001', 'MAD');
--> statement-breakpoint
INSERT INTO till (id, business_id, branch_id, code) VALUES
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b1', 'MAD-1'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b1', 'MAD-2');
--> statement-breakpoint
-- Tax classes here are made up to exercise the code. They are not a statement about Ghana's exemptions.
INSERT INTO product (id, business_id, name, price_pesewas, tax_class)
SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, '00000000-0000-4000-8000-000000000001', name, price, class
FROM (VALUES (1,'Perfume rice 5kg',11500,'standard'),(2,'Cooking oil 1L',3800,'standard'),(3,'Sugar bread',1500,'standard'),
             (4,'Bottled water',300,'exempt'),(5,'Bath soap',1600,'standard'),(6,'Spaghetti 500g',1100,'standard')) p(n, name, price, class);
--> statement-breakpoint
-- The same rates as GHANA_RATES in packages/domain.
INSERT INTO tax_rate (tax_class, code, bps, starts_on)
SELECT class, code, CASE WHEN class = 'zero' THEN 0 WHEN code = 'VAT' THEN 1500 ELSE 250 END, DATE '2026-01-01'
FROM unnest(ARRAY['standard','zero']) class, unnest(ARRAY['NHIL','GETFUND','VAT']) code;
