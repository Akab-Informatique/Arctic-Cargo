ALTER TABLE "booking_requests" ADD COLUMN "payment_method" text DEFAULT 'card' NOT NULL;
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "transfer_info" jsonb;
