-- Money records belong to one business. What happened is only ever added; settings can be changed.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customer','debt_entry','momo_charge','momo_decision','payment_account'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_business ON %I USING (business_id = current_business()) WITH CHECK (business_id = current_business())', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO counter_app', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['debt_entry','momo_decision'] LOOP
    EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION refuse_change()', t);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT UPDATE ON customer, momo_charge, payment_account TO counter_app;
--> statement-breakpoint
GRANT SELECT ON customer, debt_entry TO powersync_role;
--> statement-breakpoint
ALTER PUBLICATION powersync ADD TABLE customer, debt_entry;
