CREATE OR REPLACE FUNCTION contract_signatures_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
     OR NEW.snapshot_pdf IS DISTINCT FROM OLD.snapshot_pdf
     OR NEW.snapshot_sha256 IS DISTINCT FROM OLD.snapshot_sha256
     OR NEW.signed_pdf IS DISTINCT FROM OLD.signed_pdf
     OR NEW.signed_pdf_sha256 IS DISTINCT FROM OLD.signed_pdf_sha256
     OR NEW.signature_png IS DISTINCT FROM OLD.signature_png
     OR NEW.signature_id IS DISTINCT FROM OLD.signature_id
     OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
     OR NEW.signer_name IS DISTINCT FROM OLD.signer_name
     OR NEW.signer_company IS DISTINCT FROM OLD.signer_company
     OR NEW.signer_title IS DISTINCT FROM OLD.signer_title
     OR NEW.recipient_email IS DISTINCT FROM OLD.recipient_email
     OR NEW.sign_ip IS DISTINCT FROM OLD.sign_ip THEN
    RAISE EXCEPTION 'contract_signatures: a signed contract is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER contract_signatures_immutable_trg BEFORE UPDATE ON "contract_signatures"
  FOR EACH ROW WHEN (OLD.status = 'signed') EXECUTE FUNCTION contract_signatures_immutable();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION contract_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'contract_signature_events: the audit trail is append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER contract_events_no_update_trg BEFORE UPDATE ON "contract_signature_events"
  FOR EACH ROW EXECUTE FUNCTION contract_events_append_only();
