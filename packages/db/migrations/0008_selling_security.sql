-- Payments follow the same rules as sales: one business only, and only ever added.
ALTER TABLE payment ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY own_business ON payment USING (business_id = current_business()) WITH CHECK (business_id = current_business());
--> statement-breakpoint
GRANT SELECT, INSERT ON payment TO counter_app;
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON payment FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
GRANT SELECT ON payment, branch TO powersync_role;
--> statement-breakpoint
ALTER PUBLICATION powersync ADD TABLE payment, branch;
--> statement-breakpoint
-- Categories and photos for the sample products (photos as in the approved mock-up).
UPDATE product p SET category = v.category, photo = 'https://images.unsplash.com/photo-' || v.photo || '?w=360&h=270&fit=crop&auto=format&q=70'
FROM (VALUES (1, 'Food', '1586201375761-83865001e31c'), (2, 'Food', '1552592074-ea7a91b851b3'), (3, 'Fresh', '1598373182133-52452f7691ef'),
             (4, 'Drinks', '1616118132534-381148898bb4'), (5, 'Care', '1600857544200-b2f666a9a2ec'), (6, 'Food', '1590576502976-a7b6cd63f4dc'))
  v(n, category, photo)
WHERE p.id = ('00000000-0000-4000-9000-' || lpad(v.n::text, 12, '0'))::uuid;
