-- Sidebar pinning (owner, 30 Nov 2026): which app and sales channel rows this member keeps in
-- the admin sidebar, by row key. Null means they never pinned anything, so every row the sidebar
-- showed before counts as pinned. Nullable, so an older build keeps working during a rollback.
ALTER TABLE "store_member" ADD COLUMN IF NOT EXISTS "sidebar_pins" jsonb;
