CREATE TABLE "product_photo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"mime" text NOT NULL,
	"data" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_size" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"name" text NOT NULL,
	"pieces" integer NOT NULL,
	"price_pesewas" bigint NOT NULL,
	"barcode" text,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "product_size_business_id_id_unique" UNIQUE("business_id","id"),
	CONSTRAINT "product_size_pieces" CHECK (pieces > 0),
	CONSTRAINT "product_size_price" CHECK (price_pesewas >= 0)
);
--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "unit_name" text DEFAULT 'Each' NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "barcode" text;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_line" ADD COLUMN "size_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_line" ADD COLUMN "pieces" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "product_photo" ADD CONSTRAINT "product_photo_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_size" ADD CONSTRAINT "product_size_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_size" ADD CONSTRAINT "product_size_business_id_product_id_product_business_id_id_fk" FOREIGN KEY ("business_id","product_id") REFERENCES "public"."product"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_size_barcode" ON "product_size" USING btree ("business_id","barcode");--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "sale_line_business_id_size_id_product_size_business_id_id_fk" FOREIGN KEY ("business_id","size_id") REFERENCES "public"."product_size"("business_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_barcode" ON "product" USING btree ("business_id","barcode");--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "sale_line_pieces" CHECK (pieces > 0);