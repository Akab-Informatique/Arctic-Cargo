ALTER TABLE "booking_requests" ADD COLUMN "delivery_street" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "delivery_city" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "delivery_province" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "delivery_country" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "billing_street" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "billing_city" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "billing_postal_code" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "billing_province" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "billing_country" text DEFAULT '' NOT NULL;
