-- Hand-back log: what the Rust servers (api-rs, storefront-rs) could not answer and handed to
-- Next/TS, counted per day, server, path and reason. Platform table (no store): it is read to
-- decide what to port before Next is switched off. Additive only.
CREATE TABLE IF NOT EXISTS "rust_handback" (
	"day" date NOT NULL,
	"service" text NOT NULL,
	"path" text NOT NULL,
	"reason" text NOT NULL,
	"hits" bigint DEFAULT 0 NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rust_handback_pk" PRIMARY KEY ("day","service","path","reason")
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "rust_handback" TO app;
