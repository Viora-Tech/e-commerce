-- Smaller video copies: the "already lean" rule now scales with the frame size
-- (packages/core/src/media/compact-video.ts leanBpsFor). Videos it skipped as lean (or whose copy
-- was not worth keeping) at 4 MB or more are looked at once more by the worker's hourly video
-- sweep, which picks up rows with no compact_size. Rows whose file is missing keep their mark.
-- Data only, no schema change: an older build reads the rows unchanged.
UPDATE "media"
SET "compact_size" = NULL
WHERE "content_type" LIKE 'video/%'
  AND "compact_size" = 0
  AND "size" >= 4194304
  AND ("process_error" IS NULL OR "process_error" <> 'File missing from storage');
