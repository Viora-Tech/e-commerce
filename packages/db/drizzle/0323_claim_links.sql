-- Warranty claims: links to photos or a video too big to upload (Google Drive, YouTube...).
-- Additive: one array column with an empty default; an older build never reads or writes it.
ALTER TABLE "return_request" ADD COLUMN IF NOT EXISTS "links" text[] DEFAULT '{}' NOT NULL;
