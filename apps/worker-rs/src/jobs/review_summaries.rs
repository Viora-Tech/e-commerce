//! review-summaries: `createReviewSummarySweep` (apps/worker/src/review-summaries.ts, every
//! 15 min). Every store with a stale "What customers say" summary (`stores_with_stale_review_summaries`)
//! that still has the Reviews app installed gets its summaries written again; one store failing is
//! logged and skipped. Result `{ stores, written }` as TS.
//!
//! Native in Rust: the store list, the installed-app check (`installedApps`), the loop, the counts
//! and the per-store error rule.
//! Handed to the TS render step: each store's `refreshStore` (op `reviewSummaries`), the same
//! function the TS sweep runs: the Reviews settings (zod), the stale rows, clearing products with
//! fewer than three reviews, the AI admission and metering, and the model call through the Vercel
//! AI SDK (`generateStructured`). As with the AI queues (queue_workers/ai.rs), the SDK's request
//! bodies come from zod schemas and change with SDK releases, so the body stays TS.

use super::apps::installed_apps;
use super::reviews::REVIEWS_ID;
use super::Ctx;
use crate::db::store_ids;
use crate::render::Renderer;
use serde_json::{json, Value as Json};

/// How long one store may take in the render step: up to 20 summaries (`SUMMARIES_PER_TICK`), one
/// model call each. TS has no limit; this only stops a stuck child holding the sweep for ever.
const STORE_SECS: u64 = 1800;

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = store_ids(&ctx.pool, "select stores_with_stale_review_summaries() as id", &[]).await?;
    let render = Renderer::default();
    let mut written = 0i64;
    for store in &stores {
        let out: anyhow::Result<i64> = async {
            if !installed_apps(ctx, store).await?.iter().any(|a| a == REVIEWS_ID) {
                return Ok(0);
            }
            let r = render.queue_op(json!({ "op": "reviewSummaries", "storeId": store }), STORE_SECS).await?;
            Ok(r.get("written").and_then(Json::as_i64).unwrap_or(0))
        }
        .await;
        match out {
            Ok(n) => written += n,
            Err(e) => eprintln!("review summary sweep failed {store}: {e:#}"),
        }
    }
    if written > 0 {
        eprintln!("review summaries written {written}");
    }
    Ok(json!({ "stores": stores.len(), "written": written }))
}
