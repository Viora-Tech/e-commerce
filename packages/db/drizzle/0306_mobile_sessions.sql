-- Token sign-in for the merchant mobile app (Expo). Platform-level like "session" and "passkey":
-- no store_id, no RLS; only SHA-256 hashes of the tokens are stored.
CREATE TABLE IF NOT EXISTS "mobile_session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"device_name" text,
	"active_organization_id" text,
	"access_token_hash" text,
	"access_expires_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reauthenticated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mobile_refresh_token" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mobile_session" ADD CONSTRAINT "mobile_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_session" ADD CONSTRAINT "mobile_session_active_organization_id_organization_id_fk" FOREIGN KEY ("active_organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_refresh_token" ADD CONSTRAINT "mobile_refresh_token_session_id_mobile_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."mobile_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mobile_session_access_hash" ON "mobile_session" USING btree ("access_token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mobile_session_user" ON "mobile_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mobile_refresh_token_session" ON "mobile_refresh_token" USING btree ("session_id");--> statement-breakpoint
-- Platform-level like the other auth tables: no RLS, but the runtime role needs access (0008).
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "mobile_session", "mobile_refresh_token" TO app;
