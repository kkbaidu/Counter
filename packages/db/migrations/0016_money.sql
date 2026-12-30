CREATE TABLE "customer" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"limit_pesewas" bigint DEFAULT 0 NOT NULL,
	"days" integer DEFAULT 30 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "customer_limit" CHECK (limit_pesewas >= 0 AND days BETWEEN 1 AND 365)
);
--> statement-breakpoint
CREATE TABLE "debt_entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"method" text DEFAULT '' NOT NULL,
	"amount_pesewas" bigint NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"till_id" uuid,
	"staff_id" uuid,
	"shift_id" uuid,
	"user_id" text,
	"device_time" timestamp with time zone NOT NULL,
	CONSTRAINT "debt_entry_amount" CHECK (amount_pesewas > 0),
	CONSTRAINT "debt_entry_kind" CHECK ((kind = 'opening' AND method = '') OR (kind = 'payment' AND method IN ('cash', 'momo', 'card')))
);
--> statement-breakpoint
CREATE TABLE "momo_charge" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"till_id" uuid NOT NULL,
	"amount_pesewas" bigint NOT NULL,
	"phone" text NOT NULL,
	"network" text NOT NULL,
	"status" text NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "momo_charge_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "momo_charge_status" CHECK (status IN ('pending', 'code', 'paid', 'failed')),
	CONSTRAINT "momo_charge_amount" CHECK (amount_pesewas > 0)
);
--> statement-breakpoint
CREATE TABLE "momo_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"ref_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"user_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "momo_decision_ref_id_unique" UNIQUE("ref_id"),
	CONSTRAINT "momo_decision_kind" CHECK (decision IN ('found', 'missing', 'refunded'))
);
--> statement-breakpoint
CREATE TABLE "payment_account" (
	"business_id" uuid PRIMARY KEY NOT NULL,
	"secret_enc" text NOT NULL,
	"last4" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "reference" text;--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "confirmed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_return" ADD COLUMN "credit_pesewas" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_entry" ADD CONSTRAINT "debt_entry_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debt_entry" ADD CONSTRAINT "debt_entry_business_id_customer_id_customer_business_id_id_fk" FOREIGN KEY ("business_id","customer_id") REFERENCES "public"."customer"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "momo_charge" ADD CONSTRAINT "momo_charge_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "momo_charge" ADD CONSTRAINT "momo_charge_business_id_till_id_till_business_id_id_fk" FOREIGN KEY ("business_id","till_id") REFERENCES "public"."till"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "momo_decision" ADD CONSTRAINT "momo_decision_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_account" ADD CONSTRAINT "payment_account_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_credit" CHECK (credit_pesewas BETWEEN 0 AND refund_pesewas);