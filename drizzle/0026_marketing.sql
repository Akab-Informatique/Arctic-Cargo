CREATE TABLE "marketing_sends" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "rental_id" uuid NOT NULL,
  "year" integer NOT NULL,
  "anniversary" text NOT NULL,
  "email" text NOT NULL,
  "language" text DEFAULT 'fr' NOT NULL,
  "basis" text DEFAULT 'implied' NOT NULL,
  "status" text DEFAULT 'sending' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "error" text DEFAULT '' NOT NULL,
  "renew_uses" integer DEFAULT 0 NOT NULL,
  "sent_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_sends_rental_year_uq" ON "marketing_sends" ("rental_id", "year");
--> statement-breakpoint
CREATE INDEX "marketing_sends_email_idx" ON "marketing_sends" ("email");
--> statement-breakpoint
CREATE TABLE "marketing_suppressions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" text NOT NULL,
  "source" text DEFAULT 'link' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_suppressions_email_uq" ON "marketing_suppressions" ("email");
