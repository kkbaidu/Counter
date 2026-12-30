CREATE TABLE "sale_return" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"till_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"return_no" text NOT NULL,
	"reason" text NOT NULL,
	"refund_pesewas" bigint NOT NULL,
	"staff_id" uuid,
	"shift_id" uuid,
	"approved_by" uuid,
	"device_time" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_return_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "sale_return_business_id_return_no_unique" UNIQUE("business_id","return_no"),
	CONSTRAINT "sale_return_refund" CHECK (refund_pesewas >= 0)
);
--> statement-breakpoint
CREATE TABLE "sale_return_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"sale_line_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"restock" boolean NOT NULL,
	"amount_pesewas" bigint NOT NULL,
	"base_pesewas" bigint NOT NULL,
	"nhil_pesewas" bigint NOT NULL,
	"getfund_pesewas" bigint NOT NULL,
	"vat_pesewas" bigint NOT NULL,
	CONSTRAINT "sale_return_line_qty" CHECK (qty > 0),
	CONSTRAINT "sale_return_line_adds_up" CHECK (amount_pesewas = base_pesewas + nhil_pesewas + getfund_pesewas + vat_pesewas),
	CONSTRAINT "sale_return_line_not_negative" CHECK (least(base_pesewas, nhil_pesewas, getfund_pesewas, vat_pesewas) >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_count_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"doc_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"user_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_count_decision_doc_id_unique" UNIQUE("doc_id"),
	CONSTRAINT "stock_count_decision_kind" CHECK (decision IN ('corrected', 'recount'))
);
--> statement-breakpoint
CREATE TABLE "stock_doc" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"till_id" uuid,
	"staff_id" uuid,
	"user_id" text,
	"supplier" text DEFAULT '' NOT NULL,
	"note_no" text DEFAULT '' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"device_time" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_doc_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "stock_doc_kind" CHECK (kind IN ('delivery', 'writeoff', 'adjust', 'count'))
);
--> statement-breakpoint
CREATE TABLE "stock_doc_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"doc_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"cost_pesewas" bigint,
	"expires" date
);
--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "low_at" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD COLUMN "at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD COLUMN "doc_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD COLUMN "return_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_business_id_till_id_till_business_id_id_fk" FOREIGN KEY ("business_id","till_id") REFERENCES "public"."till"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_business_id_sale_id_sale_business_id_id_fk" FOREIGN KEY ("business_id","sale_id") REFERENCES "public"."sale"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_business_id_return_id_sale_return_business_id_id_fk" FOREIGN KEY ("business_id","return_id") REFERENCES "public"."sale_return"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_business_id_sale_line_id_sale_line_business_id_id_fk" FOREIGN KEY ("business_id","sale_line_id") REFERENCES "public"."sale_line"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_decision" ADD CONSTRAINT "stock_count_decision_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_decision" ADD CONSTRAINT "stock_count_decision_business_id_doc_id_stock_doc_business_id_id_fk" FOREIGN KEY ("business_id","doc_id") REFERENCES "public"."stock_doc"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_doc" ADD CONSTRAINT "stock_doc_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_doc" ADD CONSTRAINT "stock_doc_business_id_till_id_till_business_id_id_fk" FOREIGN KEY ("business_id","till_id") REFERENCES "public"."till"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_doc_line" ADD CONSTRAINT "stock_doc_line_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_doc_line" ADD CONSTRAINT "stock_doc_line_business_id_doc_id_stock_doc_business_id_id_fk" FOREIGN KEY ("business_id","doc_id") REFERENCES "public"."stock_doc"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_doc_line" ADD CONSTRAINT "stock_doc_line_business_id_product_id_product_business_id_id_fk" FOREIGN KEY ("business_id","product_id") REFERENCES "public"."product"("business_id","id") ON DELETE no action ON UPDATE no action;