-- Sizes and photos belong to one business, like everything else.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['product_size','product_photo'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_business ON %I USING (business_id = current_business()) WITH CHECK (business_id = current_business())', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- The catalogue can be changed. Nothing in it can be deleted, because sales refer to it.
GRANT INSERT, UPDATE ON product TO counter_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON product_size TO counter_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON product_photo TO counter_app;
--> statement-breakpoint
GRANT SELECT ON product_size TO powersync_role;
--> statement-breakpoint
ALTER PUBLICATION powersync ADD TABLE product_size;
