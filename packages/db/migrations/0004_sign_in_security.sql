-- Two users: counter_app works with a business's data; counter_auth handles sign-in and
-- can see nothing about sales.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['membership','till_credential','enrolment_code','audit_event'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY own_business ON %I TO counter_app USING (business_id = current_business()) WITH CHECK (business_id = current_business())', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Before the business is known, sign-in must find a person's memberships and use up a code.
CREATE POLICY sign_in ON membership FOR SELECT TO counter_auth USING (true);
--> statement-breakpoint
CREATE POLICY sign_in ON enrolment_code TO counter_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO counter_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "user", session, account, verification, two_factor TO counter_auth;
--> statement-breakpoint
GRANT SELECT ON membership, enrolment_code TO counter_auth;
--> statement-breakpoint
GRANT UPDATE (used_at) ON enrolment_code TO counter_auth;
--> statement-breakpoint
GRANT SELECT ON membership, till_credential, enrolment_code, audit_event TO counter_app;
--> statement-breakpoint
GRANT INSERT ON till_credential, enrolment_code, audit_event TO counter_app;
--> statement-breakpoint
GRANT UPDATE (secret_hash, generation, enrolled_at, revoked_at) ON till_credential TO counter_app;
--> statement-breakpoint
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON audit_event FOR EACH ROW EXECUTE FUNCTION refuse_change();
