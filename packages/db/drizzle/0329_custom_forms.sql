-- Forms app: forms a merchant builds and shares as /forms/<slug>, and what people send through
-- them. Additive only: two new tables, so an older build runs unchanged.
CREATE TABLE IF NOT EXISTS "custom_form" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"settings" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_form_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id"),
	CONSTRAINT "custom_form_status" CHECK ("status" in ('draft','active','closed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "custom_form_store_slug" ON "custom_form" USING btree ("store_id","slug");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "custom_form_submission" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"form_id" uuid NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"submitter_name" text DEFAULT '' NOT NULL,
	"submitter_email" text DEFAULT '' NOT NULL,
	"ip" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_form_submission_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id"),
	CONSTRAINT "custom_form_submission_form_id_custom_form_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."custom_form"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "custom_form_submission_form_created" ON "custom_form_submission" USING btree ("store_id","form_id","created_at");--> statement-breakpoint
SELECT apply_store_rls();
