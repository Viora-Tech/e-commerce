//! The Shopify import preview clean-up (`import-snapshot-cleanup`, hourly):
//! `createImportSnapshotCleanup` (apps/worker/src/import-snapshots.ts). Finds every store holding
//! a preview copy older than 7 days and runs the importer's `cleanup-snapshots` job for it. The
//! job itself (delete the files from the store's storage, clear the run row) runs unchanged in
//! the TS plugin host through the render step (`appJob`, `dispatchAppJob`), so only the finding
//! and the counting are Rust. One store failing is logged and skipped.

use super::prune::js_now;
use super::Ctx;
use chrono::Duration;
use serde_json::{json, Value as Json};

/// `SHOPIFY_IMPORT_ID`, `SNAPSHOT_CLEANUP_JOB`, `SNAPSHOT_KEEP_MS` (plugin-shopify-import).
const SHOPIFY_IMPORT_ID: &str = "shopify-import";
const SNAPSHOT_CLEANUP_JOB: &str = "cleanup-snapshots";
const SNAPSHOT_KEEP_MS: i64 = 7 * 24 * 60 * 60 * 1000;

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let cutoff = js_now() - Duration::milliseconds(SNAPSHOT_KEEP_MS);
    let stores = crate::db::store_ids(&ctx.pool, "select stores_with_stale_import_snapshots($1)", &[&cutoff]).await?;
    let render = crate::render::Renderer::default();
    let mut cleaned = 0;
    for store in &stores {
        match render.app_job(store, SHOPIFY_IMPORT_ID, SNAPSHOT_CLEANUP_JOB, json!({})).await {
            Ok(true) => cleaned += 1,
            Ok(false) => {}
            Err(e) => eprintln!("import snapshot cleanup failed (store {store}): {e}"),
        }
    }
    Ok(json!({ "stores": stores.len(), "cleaned": cleaned }))
}
