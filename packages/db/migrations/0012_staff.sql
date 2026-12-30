CREATE TABLE "cash_movement" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"amount_pesewas" bigint NOT NULL,
	"reason" text NOT NULL,
	"device_time" timestamp with time zone NOT NULL,
	CONSTRAINT "cash_direction" CHECK (direction IN ('in', 'out')),
	CONSTRAINT "cash_amount" CHECK (amount_pesewas > 0)
);
--> statement-breakpoint
CREATE TABLE "shift" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"till_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"float_pesewas" bigint NOT NULL,
	"device_time" timestamp with time zone NOT NULL,
	CONSTRAINT "shift_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "shift_float" CHECK (float_pesewas >= 0)
);
--> statement-breakpoint
CREATE TABLE "shift_close" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"closed_by" uuid NOT NULL,
	"counted_pesewas" bigint NOT NULL,
	"expected_pesewas" bigint NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"device_time" timestamp with time zone NOT NULL,
	CONSTRAINT "shift_close_shift_id_unique" UNIQUE("shift_id"),
	CONSTRAINT "shift_close_not_negative" CHECK (counted_pesewas >= 0)
);
--> statement-breakpoint
CREATE TABLE "staff" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"pin_hash" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "staff_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "staff_business_id_name_unique" UNIQUE("business_id","name"),
	CONSTRAINT "staff_role" CHECK (role IN ('cashier', 'manager', 'stock_keeper'))
);
--> statement-breakpoint
CREATE TABLE "till_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"till_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"staff_id" uuid NOT NULL,
	"by_staff_id" uuid,
	"amount_pesewas" bigint NOT NULL,
	"device_time" timestamp with time zone NOT NULL,
	CONSTRAINT "till_event_kind" CHECK (kind IN ('discount', 'sale_cleared', 'pin_locked', 'pin_unlocked'))
);
--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "staff_id" uuid;--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "shift_id" uuid;--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "cash_movement" ADD CONSTRAINT "cash_movement_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movement" ADD CONSTRAINT "cash_movement_business_id_shift_id_shift_business_id_id_fk" FOREIGN KEY ("business_id","shift_id") REFERENCES "public"."shift"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movement" ADD CONSTRAINT "cash_movement_business_id_staff_id_staff_business_id_id_fk" FOREIGN KEY ("business_id","staff_id") REFERENCES "public"."staff"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift" ADD CONSTRAINT "shift_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift" ADD CONSTRAINT "shift_business_id_till_id_till_business_id_id_fk" FOREIGN KEY ("business_id","till_id") REFERENCES "public"."till"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift" ADD CONSTRAINT "shift_business_id_staff_id_staff_business_id_id_fk" FOREIGN KEY ("business_id","staff_id") REFERENCES "public"."staff"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_close" ADD CONSTRAINT "shift_close_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_close" ADD CONSTRAINT "shift_close_business_id_shift_id_shift_business_id_id_fk" FOREIGN KEY ("business_id","shift_id") REFERENCES "public"."shift"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_close" ADD CONSTRAINT "shift_close_business_id_closed_by_staff_business_id_id_fk" FOREIGN KEY ("business_id","closed_by") REFERENCES "public"."staff"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "till_event" ADD CONSTRAINT "till_event_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "till_event" ADD CONSTRAINT "till_event_business_id_till_id_till_business_id_id_fk" FOREIGN KEY ("business_id","till_id") REFERENCES "public"."till"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "till_event" ADD CONSTRAINT "till_event_business_id_staff_id_staff_business_id_id_fk" FOREIGN KEY ("business_id","staff_id") REFERENCES "public"."staff"("business_id","id") ON DELETE no action ON UPDATE no action;