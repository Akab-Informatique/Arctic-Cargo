ALTER TABLE "rentals" ADD COLUMN "held_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "contract_sent_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "contract_signed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "deposit_paid_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "hold_extended_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "rentals" ADD COLUMN "hold_alert_sent_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE "contract_signatures" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "rental_id" uuid NOT NULL REFERENCES "rentals"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "lang" text DEFAULT 'fr' NOT NULL,
  "recipient_email" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "snapshot" jsonb NOT NULL,
  "snapshot_pdf" bytea NOT NULL,
  "snapshot_sha256" text NOT NULL,
  "code_hash" text,
  "code_expires_at" timestamp with time zone,
  "code_attempts" integer DEFAULT 0 NOT NULL,
  "code_sends" integer DEFAULT 0 NOT NULL,
  "code_sent_at" timestamp with time zone,
  "proof_hash" text,
  "verified_at" timestamp with time zone,
  "signature_id" text,
  "signed_at" timestamp with time zone,
  "signer_name" text,
  "signer_company" text,
  "signer_title" text,
  "signature_kind" text,
  "signature_png" bytea,
  "sign_ip" text,
  "sign_user_agent" text,
  "signed_pdf" bytea,
  "signed_pdf_sha256" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "contract_signatures_token_uq" ON "contract_signatures" ("token_hash");
--> statement-breakpoint
CREATE INDEX "contract_signatures_rental_idx" ON "contract_signatures" ("rental_id");
--> statement-breakpoint
CREATE TABLE "contract_signature_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "signature_id" uuid NOT NULL REFERENCES "contract_signatures"("id") ON DELETE CASCADE,
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  "event" text NOT NULL,
  "ip" text DEFAULT '' NOT NULL,
  "user_agent" text DEFAULT '' NOT NULL,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "contract_signature_events_sig_idx" ON "contract_signature_events" ("signature_id", "at");
--> statement-breakpoint
UPDATE "rentals" SET "deposit_paid_at" = (SELECT min("paid_at") FROM "rental_payments" p WHERE p."rental_id" = "rentals"."id" AND p."kind" = 'deposit') WHERE EXISTS (SELECT 1 FROM "rental_payments" p WHERE p."rental_id" = "rentals"."id" AND p."kind" = 'deposit');
