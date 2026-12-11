CREATE TABLE "rental_calendar_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "rental_id" uuid NOT NULL REFERENCES "rentals"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "channel" text DEFAULT 'graph' NOT NULL,
  "graph_event_id" text,
  "target" text DEFAULT '' NOT NULL,
  "sequence" integer DEFAULT 0 NOT NULL,
  "fingerprint" text DEFAULT '' NOT NULL,
  "state" text DEFAULT 'synced' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "last_error" text DEFAULT '' NOT NULL,
  "synced_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "rental_calendar_events_rental_kind_uq" ON "rental_calendar_events" ("rental_id", "kind");
