ALTER TABLE "rentals" ADD COLUMN IF NOT EXISTS "deposit_link_sent_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN IF NOT EXISTS "deposit_link_sent_to" text;
