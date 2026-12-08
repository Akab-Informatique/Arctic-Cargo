-- Performance indexes (additive, idempotent). Rollback: DROP INDEX IF EXISTS <name>;
CREATE INDEX IF NOT EXISTS "rentals_trailer_period_idx" ON "rentals" USING btree ("trailer_id","start_at","end_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rentals_start_idx" ON "rentals" USING btree ("start_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rentals_customer_idx" ON "rentals" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rentals_status_idx" ON "rentals" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_expires_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_entity_idx" ON "audit_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quotes_rental_idx" ON "quotes" USING btree ("rental_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "booking_requests_rental_idx" ON "booking_requests" USING btree ("rental_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_tokens_client_idx" ON "oauth_tokens" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_codes_expires_idx" ON "oauth_codes" USING btree ("expires_at");
