CREATE TABLE "booking_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text DEFAULT 'booking' NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"model_id" uuid,
	"trailer_id" uuid,
	"start_date" text NOT NULL,
	"end_date" text NOT NULL,
	"company" text DEFAULT '' NOT NULL,
	"contact_name" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"billing_address" text DEFAULT '' NOT NULL,
	"delivery_address" text DEFAULT '' NOT NULL,
	"delivery_time" text DEFAULT '10:00' NOT NULL,
	"pickup_address" text DEFAULT '' NOT NULL,
	"has_own_insurance" boolean DEFAULT false NOT NULL,
	"insurance_file_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"language" text DEFAULT 'fr' NOT NULL,
	"price_estimate" jsonb,
	"ip" text DEFAULT '' NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_by" uuid,
	"handled_at" timestamp with time zone,
	"rental_id" uuid
);
--> statement-breakpoint
ALTER TABLE "trailer_periods" ADD COLUMN "booking_request_id" uuid;--> statement-breakpoint
ALTER TABLE "trailer_periods" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "booking_requests" ADD CONSTRAINT "booking_requests_model_id_trailer_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."trailer_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_requests" ADD CONSTRAINT "booking_requests_trailer_id_trailers_id_fk" FOREIGN KEY ("trailer_id") REFERENCES "public"."trailers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_requests" ADD CONSTRAINT "booking_requests_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_requests_status_idx" ON "booking_requests" USING btree ("status","created_at");--> statement-breakpoint
UPDATE "roles" SET "permissions" = "permissions" || '["booking_requests.view","booking_requests.edit"]'::jsonb WHERE "name" = 'Répartiteur' AND NOT ("permissions" ? 'booking_requests.view');--> statement-breakpoint
UPDATE "roles" SET "permissions" = "permissions" || '["booking_requests.view","booking_requests.edit","booking_requests.delete"]'::jsonb WHERE "name" = 'Administrateur' AND NOT ("permissions" ? 'booking_requests.view');
