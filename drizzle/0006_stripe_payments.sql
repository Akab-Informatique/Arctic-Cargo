CREATE TABLE "stripe_checkout_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rental_id" uuid NOT NULL,
	"booking_request_id" uuid,
	"stripe_session_id" text NOT NULL,
	"kind" text NOT NULL,
	"source" text DEFAULT 'staff' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"currency" text DEFAULT 'cad' NOT NULL,
	"url" text DEFAULT '' NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"customer_email" text DEFAULT '' NOT NULL,
	"language" text DEFAULT 'fr' NOT NULL,
	"payment_intent_id" text DEFAULT '' NOT NULL,
	"expires_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stripe_checkout_sessions_stripe_session_id_unique" UNIQUE("stripe_session_id")
);
--> statement-breakpoint
CREATE TABLE "stripe_events" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stripe_checkout_sessions" ADD CONSTRAINT "stripe_checkout_sessions_rental_id_rentals_id_fk" FOREIGN KEY ("rental_id") REFERENCES "public"."rentals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stripe_checkout_sessions" ADD CONSTRAINT "stripe_checkout_sessions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stripe_sessions_rental_idx" ON "stripe_checkout_sessions" USING btree ("rental_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "rental_payments_stripe_ref_uq" ON "rental_payments" USING btree ("reference") WHERE method = 'stripe' and reference <> '';
