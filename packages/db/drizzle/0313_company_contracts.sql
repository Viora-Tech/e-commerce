-- Contracts and signing for Customers > Companies.
-- A contract is written as a draft, then sent: from then on the company reads a frozen copy
-- ("snapshot", with the SHA-256 of it). Signing adds the typed name, the drawn signature (points,
-- never HTML or SVG), the time, the internet address and the device to that same copy.
-- The link's random token is never stored, only its SHA-256.
-- Off for every store until `store.preferences.contracts.enabled` is true (read in core).
-- Additive: three new tables, so an older build runs unchanged.
CREATE TABLE IF NOT EXISTS "company_contract" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"template_key" text,
	"body" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"catalog_id" uuid,
	"payment_terms" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"draft_order_id" uuid,
	"signer_customer_id" uuid,
	"link_days" integer DEFAULT 14 NOT NULL,
	"token_hash" text,
	"token_expires_at" timestamp with time zone,
	"snapshot" jsonb,
	"snapshot_sha256" text,
	"sent_to_name" text,
	"sent_to_email" text,
	"sent_at" timestamp with time zone,
	"viewed_at" timestamp with time zone,
	"signed_at" timestamp with time zone,
	"signed_name" text,
	"signature" jsonb,
	"signed_ip" text,
	"signed_user_agent" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_contract_status_check" CHECK ("status" in ('draft', 'sent', 'viewed', 'signed')),
	CONSTRAINT "company_contract_link_days_check" CHECK ("link_days" between 1 and 90),
	CONSTRAINT "company_contract_frozen_check" CHECK ("status" = 'draft' or ("snapshot" is not null and "snapshot_sha256" is not null and "sent_at" is not null)),
	CONSTRAINT "company_contract_signed_check" CHECK ("status" <> 'signed' or ("signed_at" is not null and "signed_name" is not null and "signature" is not null))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "company_contract_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"message" text,
	"actor" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_contract_event_kind_check" CHECK ("kind" in ('sent', 'resent', 'cancelled', 'viewed', 'change_asked', 'signed'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "company_contract_signer" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "company_contract" ADD CONSTRAINT "company_contract_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "company_contract" ADD CONSTRAINT "company_contract_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "company_contract" ADD CONSTRAINT "company_contract_catalog_id_catalog_id_fk" FOREIGN KEY ("catalog_id") REFERENCES "public"."catalog"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "company_contract" ADD CONSTRAINT "company_contract_draft_order_id_order_id_fk" FOREIGN KEY ("draft_order_id") REFERENCES "public"."order"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "company_contract" ADD CONSTRAINT "company_contract_signer_customer_id_customer_id_fk" FOREIGN KEY ("signer_customer_id") REFERENCES "public"."customer"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "company_contract_event" ADD CONSTRAINT "company_contract_event_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "company_contract_event" ADD CONSTRAINT "company_contract_event_contract_id_company_contract_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."company_contract"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "company_contract_signer" ADD CONSTRAINT "company_contract_signer_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "company_contract_signer" ADD CONSTRAINT "company_contract_signer_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "company_contract_signer" ADD CONSTRAINT "company_contract_signer_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "company_contract_token" ON "company_contract" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_contract_company" ON "company_contract" USING btree ("store_id","company_id","updated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_contract_draft_order" ON "company_contract" USING btree ("draft_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_contract_signer_contact" ON "company_contract" USING btree ("signer_customer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_contract_event_contract" ON "company_contract_event" USING btree ("contract_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "company_contract_signer_customer" ON "company_contract_signer" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_contract_signer_company" ON "company_contract_signer" USING btree ("company_id");--> statement-breakpoint
-- A signed contract keeps what was agreed for good, whatever code runs. Links to other records may
-- still be cleared (a deleted draft order or catalog), and the signer's email, internet address and
-- device may still be erased. Deleting one passes only while its whole store is being closed
-- (`app.store_delete`, as for the privacy audit trail).
CREATE OR REPLACE FUNCTION company_contract_signed_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'signed' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF nullif(current_setting('app.store_delete', true), '') = OLD.store_id::text THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'a signed contract cannot be deleted';
  END IF;
  IF (NEW.store_id, NEW.company_id, NEW.name, NEW.body, NEW.status, NEW.payment_terms, NEW.starts_on,
      NEW.ends_on, NEW.snapshot, NEW.snapshot_sha256, NEW.sent_at, NEW.viewed_at, NEW.signed_at,
      NEW.signed_name, NEW.signature)
     IS DISTINCT FROM
     (OLD.store_id, OLD.company_id, OLD.name, OLD.body, OLD.status, OLD.payment_terms, OLD.starts_on,
      OLD.ends_on, OLD.snapshot, OLD.snapshot_sha256, OLD.sent_at, OLD.viewed_at, OLD.signed_at,
      OLD.signed_name, OLD.signature) THEN
    RAISE EXCEPTION 'a signed contract cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "company_contract_signed_is_final" ON "company_contract";--> statement-breakpoint
CREATE TRIGGER "company_contract_signed_is_final" BEFORE UPDATE OR DELETE ON "company_contract" FOR EACH ROW EXECUTE FUNCTION company_contract_signed_is_final();--> statement-breakpoint
SELECT apply_store_rls();
