-- Variant images by file (2 Dec 2026): the Files library counts, for every file, the variants
-- that show it (`media/references.ts`). Without an index that was a full scan of the variant
-- table per file, about 130 ms of the "Unused" filter on 3,000 files. Additive only: an index.
CREATE INDEX IF NOT EXISTS "variant_media_id" ON "variant" USING btree ("media_id") WHERE "media_id" IS NOT NULL;
