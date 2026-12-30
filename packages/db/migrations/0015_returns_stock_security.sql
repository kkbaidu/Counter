-- Returns and stock records belong to one business, and are only ever added.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sale_return','sale_return_line','stock_doc','stock_doc_line','stock_count_decision'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_business ON %I USING (business_id = current_business()) WITH CHECK (business_id = current_business())', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO counter_app', t);
    EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION refuse_change()', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- movements made before now happened when their sale did, not when this column was added
ALTER TABLE stock_movement DISABLE TRIGGER append_only;
--> statement-breakpoint
UPDATE stock_movement m SET at = s.device_time FROM sale_line l JOIN sale s ON s.id = l.sale_id WHERE l.id = m.sale_line_id;
--> statement-breakpoint
ALTER TABLE stock_movement ENABLE TRIGGER append_only;
--> statement-breakpoint
GRANT SELECT ON sale_return, sale_return_line, stock_doc, stock_count_decision, stock_movement TO powersync_role;
--> statement-breakpoint
ALTER PUBLICATION powersync ADD TABLE sale_return, sale_return_line, stock_doc, stock_count_decision, stock_movement;
