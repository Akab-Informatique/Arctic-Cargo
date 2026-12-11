ALTER TABLE "rentals" ADD COLUMN "geo_lat" double precision;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "geo_lng" double precision;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "geo_source" text;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "geo_provider" text;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "geo_city" text;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "geocoded_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "geo_fingerprint" text;
