-- An owner can add a till. Changing or removing one is still not allowed.
GRANT INSERT ON till TO counter_app;
--> statement-breakpoint
-- Names for the sample data.
UPDATE branch SET name = 'Madina' WHERE id = '00000000-0000-4000-8000-0000000000b1';
--> statement-breakpoint
UPDATE till SET name = 'Till ' || right(code, 1) WHERE id IN ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2');
