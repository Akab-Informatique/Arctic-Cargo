CREATE TABLE "pricing_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"data" jsonb NOT NULL,
	"created_by" uuid,
	"published_by" uuid,
	"published_at" timestamp with time zone,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pricing_versions" ADD CONSTRAINT "pricing_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "pricing_versions" ADD CONSTRAINT "pricing_versions_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "pricing_versions_status_idx" ON "pricing_versions" USING btree ("status");
--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_versions_one_published" ON "pricing_versions" ("status") WHERE "status" = 'published';
--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_versions_one_draft" ON "pricing_versions" ("status") WHERE "status" = 'draft';
--> statement-breakpoint
CREATE TABLE "geocode_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"precision" text NOT NULL,
	"source" text DEFAULT 'google' NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"access_token" text NOT NULL,
	"pricing_version_id" uuid,
	"source" text NOT NULL,
	"outcome" text DEFAULT 'priced' NOT NULL,
	"inputs" jsonb NOT NULL,
	"geo" jsonb,
	"delivery" jsonb,
	"breakdown" jsonb,
	"total" numeric(12, 2),
	"deposit" numeric(12, 2),
	"valid_until" timestamp with time zone,
	"language" text DEFAULT 'fr' NOT NULL,
	"booking_request_id" uuid,
	"rental_id" uuid,
	"created_by" uuid,
	"email_sends" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotes_number_unique" UNIQUE("number")
);
--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_pricing_version_id_pricing_versions_id_fk" FOREIGN KEY ("pricing_version_id") REFERENCES "public"."pricing_versions"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "quotes_created_idx" ON "quotes" USING btree ("created_at");
--> statement-breakpoint
CREATE SEQUENCE "quote_number_seq";
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "quote_id" uuid;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "quote_id" uuid;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "delivery_postal_code" text DEFAULT '' NOT NULL;
