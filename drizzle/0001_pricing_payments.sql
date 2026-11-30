CREATE TABLE "delivery_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"depot" text DEFAULT '' NOT NULL,
	"fee" numeric(12, 2) DEFAULT '0' NOT NULL,
	"travel_minutes" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"to" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"context" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rental_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rental_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"method" text DEFAULT 'other' NOT NULL,
	"paid_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"recorded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "insurance_file_id" uuid;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "insurance_expires_at" text;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "zone_id" uuid;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "has_insurance_proof" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "insurance_file_id" uuid;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "pricing" jsonb;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "total_override" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "total_override_reason" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "turnaround_hours" integer;--> statement-breakpoint
ALTER TABLE "trailer_models" ADD COLUMN "pricing" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "trailers" ADD COLUMN "depot" text;--> statement-breakpoint
ALTER TABLE "rental_payments" ADD CONSTRAINT "rental_payments_rental_id_rentals_id_fk" FOREIGN KEY ("rental_id") REFERENCES "public"."rentals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rental_payments" ADD CONSTRAINT "rental_payments_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rental_payments_rental_idx" ON "rental_payments" USING btree ("rental_id");--> statement-breakpoint
ALTER TABLE "rentals" ADD CONSTRAINT "rentals_zone_id_delivery_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."delivery_zones"("id") ON DELETE no action ON UPDATE no action;