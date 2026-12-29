CREATE TABLE "branch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"code" text NOT NULL,
	CONSTRAINT "branch_business_id_code_unique" UNIQUE("business_id","code"),
	CONSTRAINT "branch_business_id_id_unique" UNIQUE("business_id","id")
);
--> statement-breakpoint
CREATE TABLE "business" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"tin" text,
	"vat_registered" boolean DEFAULT false NOT NULL,
	"prices_include_tax" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price_pesewas" bigint NOT NULL,
	"tax_class" text DEFAULT 'standard' NOT NULL,
	CONSTRAINT "product_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "product_price" CHECK (price_pesewas >= 0),
	CONSTRAINT "product_tax_class" CHECK (tax_class IN ('standard', 'exempt', 'zero'))
);
--> statement-breakpoint
CREATE TABLE "rejected_write" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"till_id" uuid NOT NULL,
	"sale_id" text NOT NULL,
	"receipt_no" text,
	"reason" text NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rejected_write_business_id_sale_id_payload_hash_unique" UNIQUE("business_id","sale_id","payload_hash")
);
--> statement-breakpoint
CREATE TABLE "sale" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"till_id" uuid NOT NULL,
	"receipt_no" text NOT NULL,
	"total_pesewas" bigint NOT NULL,
	"base_pesewas" bigint NOT NULL,
	"discount_pesewas" bigint NOT NULL,
	"nhil_pesewas" bigint NOT NULL,
	"getfund_pesewas" bigint NOT NULL,
	"vat_pesewas" bigint NOT NULL,
	"vat_registered" boolean NOT NULL,
	"prices_include_tax" boolean NOT NULL,
	"device_time" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_business_id_receipt_no_unique" UNIQUE("business_id","receipt_no"),
	CONSTRAINT "sale_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "sale_adds_up" CHECK (total_pesewas = base_pesewas + nhil_pesewas + getfund_pesewas + vat_pesewas),
	CONSTRAINT "sale_not_negative" CHECK (least(total_pesewas, base_pesewas, discount_pesewas, nhil_pesewas, getfund_pesewas, vat_pesewas) >= 0)
);
--> statement-breakpoint
CREATE TABLE "sale_flag" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sale_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"business_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"name" text NOT NULL,
	"tax_class" text NOT NULL,
	"qty" integer NOT NULL,
	"unit_price_pesewas" bigint NOT NULL,
	"line_discount_pesewas" bigint NOT NULL,
	"sale_discount_pesewas" bigint NOT NULL,
	"base_pesewas" bigint NOT NULL,
	"nhil_pesewas" bigint NOT NULL,
	"getfund_pesewas" bigint NOT NULL,
	"vat_pesewas" bigint NOT NULL,
	"line_total_pesewas" bigint NOT NULL,
	CONSTRAINT "sale_line_sale_id_line_no_unique" UNIQUE("sale_id","line_no"),
	CONSTRAINT "sale_line_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "sale_line_qty" CHECK (qty > 0),
	CONSTRAINT "sale_line_tax_class" CHECK (tax_class IN ('standard', 'exempt', 'zero')),
	CONSTRAINT "sale_line_adds_up" CHECK (line_total_pesewas = base_pesewas + nhil_pesewas + getfund_pesewas + vat_pesewas),
	CONSTRAINT "sale_line_not_negative" CHECK (least(unit_price_pesewas, line_discount_pesewas, sale_discount_pesewas, base_pesewas, nhil_pesewas, getfund_pesewas, vat_pesewas) >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_movement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"kind" text NOT NULL,
	"sale_line_id" uuid,
	CONSTRAINT "stock_movement_sale_line_id_unique" UNIQUE("sale_line_id")
);
--> statement-breakpoint
CREATE TABLE "tax_rate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tax_class" text NOT NULL,
	"code" text NOT NULL,
	"bps" integer NOT NULL,
	"starts_on" date NOT NULL,
	CONSTRAINT "tax_rate_tax_class_code_starts_on_unique" UNIQUE("tax_class","code","starts_on"),
	CONSTRAINT "tax_rate_class" CHECK (tax_class IN ('standard', 'zero')),
	CONSTRAINT "tax_rate_code" CHECK (code IN ('NHIL', 'GETFUND', 'VAT')),
	CONSTRAINT "tax_rate_bps" CHECK (bps BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "till" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"code" text NOT NULL,
	CONSTRAINT "till_business_id_code_unique" UNIQUE("business_id","code"),
	CONSTRAINT "till_business_id_id_unique" UNIQUE("business_id","id")
);
--> statement-breakpoint
ALTER TABLE "branch" ADD CONSTRAINT "branch_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rejected_write" ADD CONSTRAINT "rejected_write_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rejected_write" ADD CONSTRAINT "rejected_write_business_id_till_id_till_business_id_id_fk" FOREIGN KEY ("business_id","till_id") REFERENCES "public"."till"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_business_id_branch_id_branch_business_id_id_fk" FOREIGN KEY ("business_id","branch_id") REFERENCES "public"."branch"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_business_id_till_id_till_business_id_id_fk" FOREIGN KEY ("business_id","till_id") REFERENCES "public"."till"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_flag" ADD CONSTRAINT "sale_flag_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_flag" ADD CONSTRAINT "sale_flag_business_id_sale_id_sale_business_id_id_fk" FOREIGN KEY ("business_id","sale_id") REFERENCES "public"."sale"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "sale_line_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "sale_line_business_id_sale_id_sale_business_id_id_fk" FOREIGN KEY ("business_id","sale_id") REFERENCES "public"."sale"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "sale_line_business_id_product_id_product_business_id_id_fk" FOREIGN KEY ("business_id","product_id") REFERENCES "public"."product"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_business_id_product_id_product_business_id_id_fk" FOREIGN KEY ("business_id","product_id") REFERENCES "public"."product"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_business_id_sale_line_id_sale_line_business_id_id_fk" FOREIGN KEY ("business_id","sale_line_id") REFERENCES "public"."sale_line"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "till" ADD CONSTRAINT "till_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "till" ADD CONSTRAINT "till_business_id_branch_id_branch_business_id_id_fk" FOREIGN KEY ("business_id","branch_id") REFERENCES "public"."branch"("business_id","id") ON DELETE no action ON UPDATE no action;