-- Spike schema: a small slice of section 6 of the plan. Money is integer pesewas.
CREATE TABLE business (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE till (
  id uuid PRIMARY KEY, business_id uuid NOT NULL REFERENCES business,
  code text NOT NULL,                       -- branch-till, e.g. MAD-1
  UNIQUE (business_id, code));
CREATE TABLE product (
  id uuid PRIMARY KEY, business_id uuid NOT NULL REFERENCES business,
  name text NOT NULL, price_pesewas bigint NOT NULL CHECK (price_pesewas >= 0));

CREATE TABLE sale (
  id uuid PRIMARY KEY,                      -- UUIDv7 made on the till: the idempotency key
  business_id uuid NOT NULL REFERENCES business,
  till_id uuid NOT NULL REFERENCES till,
  receipt_no text NOT NULL,
  total_pesewas bigint NOT NULL CHECK (total_pesewas >= 0),
  device_time timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, receipt_no));
CREATE TABLE sale_line (
  id uuid PRIMARY KEY, business_id uuid NOT NULL REFERENCES business,
  sale_id uuid NOT NULL REFERENCES sale,
  product_id uuid NOT NULL REFERENCES product,
  name text NOT NULL, qty integer NOT NULL CHECK (qty > 0),
  unit_price_pesewas bigint NOT NULL CHECK (unit_price_pesewas >= 0),
  line_total_pesewas bigint NOT NULL);
CREATE TABLE stock_movement (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES business,
  product_id uuid NOT NULL REFERENCES product, qty integer NOT NULL,
  kind text NOT NULL, sale_line_id uuid UNIQUE REFERENCES sale_line);
CREATE TABLE rejected_write (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES business,
  till_id uuid NOT NULL REFERENCES till, sale_id text NOT NULL, receipt_no text,
  reason text NOT NULL, payload jsonb NOT NULL, payload_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, sale_id, payload_hash));

-- Facts are only added, never edited.
CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS
  $$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON sale FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON sale_line FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON stock_movement FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- Sample data
INSERT INTO business VALUES ('00000000-0000-4000-8000-000000000001', 'Sample Mini Mart, Madina');
INSERT INTO till VALUES
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', 'MAD-1'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000001', 'MAD-2');
INSERT INTO product (id, business_id, name, price_pesewas)
SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, '00000000-0000-4000-8000-000000000001', name, price
FROM (VALUES (1,'Perfume rice 5kg',11500),(2,'Cooking oil 1L',3800),(3,'Sugar bread',1500),
             (4,'Bottled water',300),(5,'Bath soap',1600),(6,'Spaghetti 500g',1100)) p(n, name, price);

GRANT USAGE ON SCHEMA public TO powersync_role;
GRANT SELECT ON business, till, product, sale, sale_line, rejected_write TO powersync_role;
-- Only what tills need. PowerSync requires this exact publication name.
CREATE PUBLICATION powersync FOR TABLE product, sale, sale_line, rejected_write;
