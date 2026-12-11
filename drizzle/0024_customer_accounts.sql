CREATE TABLE "customer_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" text NOT NULL,
  "name" text DEFAULT '' NOT NULL,
  "language" text DEFAULT 'fr' NOT NULL,
  "marketing_consent" boolean DEFAULT false NOT NULL,
  "marketing_consent_at" timestamp with time zone,
  "last_login_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "customer_accounts_email_uq" ON "customer_accounts" ("email");
--> statement-breakpoint
CREATE TABLE "customer_sessions" (
  "id" text PRIMARY KEY NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "customer_accounts"("id") ON DELETE CASCADE,
  "ip" text DEFAULT '' NOT NULL,
  "user_agent" text DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "customer_sessions_account_idx" ON "customer_sessions" ("account_id");
--> statement-breakpoint
CREATE INDEX "customer_sessions_expires_idx" ON "customer_sessions" ("expires_at");
--> statement-breakpoint
CREATE TABLE "customer_login_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" text NOT NULL,
  "email" text NOT NULL,
  "language" text DEFAULT 'fr' NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "ip" text DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "customer_login_tokens_hash_uq" ON "customer_login_tokens" ("token_hash");
--> statement-breakpoint
CREATE INDEX "customer_login_tokens_email_idx" ON "customer_login_tokens" ("email", "created_at");
--> statement-breakpoint
ALTER TABLE "booking_requests" ADD COLUMN "marketing_consent" boolean DEFAULT false NOT NULL;
