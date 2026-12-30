-- Staff and drawer records belong to one business. What a till records is only ever added.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['staff','shift','cash_movement','shift_close','till_event'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_business ON %I USING (business_id = current_business()) WITH CHECK (business_id = current_business())', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['shift','cash_movement','shift_close','till_event'] LOOP
    EXECUTE format('GRANT SELECT, INSERT ON %I TO counter_app', t);
    EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION refuse_change()', t);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON staff TO counter_app;
--> statement-breakpoint
GRANT SELECT ON staff, shift, cash_movement, shift_close TO powersync_role;
--> statement-breakpoint
ALTER PUBLICATION powersync ADD TABLE staff, shift, cash_movement, shift_close;
