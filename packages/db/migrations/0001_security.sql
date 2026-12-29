-- Row-level security, rights and append-only rules (plan, section 11).
-- The API connects as counter_app and names the business at the start of each transaction.
-- With none named, it sees nothing.
CREATE FUNCTION current_business() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.business_id', true), '')::uuid $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['business','branch','till','product','sale','sale_line','sale_flag','stock_movement','rejected_write'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_business ON %I USING (%2$I = current_business()) WITH CHECK (%2$I = current_business())',
                   t, CASE t WHEN 'business' THEN 'id' ELSE 'business_id' END);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO counter_app, powersync_role;
--> statement-breakpoint
GRANT SELECT ON business, tax_rate, branch, till, product, sale, sale_line, sale_flag, stock_movement, rejected_write TO counter_app;
--> statement-breakpoint
-- the app adds facts; it never changes or removes them
GRANT INSERT ON sale, sale_line, sale_flag, stock_movement, rejected_write TO counter_app;
--> statement-breakpoint
CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS
  $$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON sale FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON sale_line FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON sale_flag FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON stock_movement FOR EACH ROW EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
-- Only what tills need. PowerSync requires this exact publication name.
GRANT SELECT ON business, tax_rate, till, product, sale, sale_line, rejected_write TO powersync_role;
--> statement-breakpoint
CREATE PUBLICATION powersync FOR TABLE business, tax_rate, product, sale, sale_line, rejected_write;
