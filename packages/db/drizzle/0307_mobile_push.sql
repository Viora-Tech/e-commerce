-- The merchant app's "new order" push: one row per signed-in phone (mobile_session) with its
-- Expo push token and the Store tab's switches. Platform-level like mobile_session (0306): a
-- phone signs in as a person, not as a store, so no store_id and no RLS; the worker picks the
-- store's members first and only then reads their phones here. Additive only.
CREATE TABLE IF NOT EXISTS "mobile_push" (
	"session_id" text PRIMARY KEY NOT NULL,
	"expo_push_token" text,
	"platform" text,
	"alerts_on" boolean DEFAULT true NOT NULL,
	"sound_on" boolean DEFAULT true NOT NULL,
	"min_total_paise" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mobile_push" ADD CONSTRAINT "mobile_push_session_id_mobile_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."mobile_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mobile_push_token" ON "mobile_push" USING btree ("expo_push_token");--> statement-breakpoint
-- Platform-level like the other auth tables: no RLS, but the runtime role needs access (0008).
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "mobile_push" TO app;
