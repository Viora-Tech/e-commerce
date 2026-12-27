//! `{channels}-sync`: `createChannelSync`'s processor (apps/worker/src/channel-sync.ts),
//! concurrency 2, no per-store fairness (as TS).
//!
//! Native in Rust: the two sweeps the schedulers add (`{ sweep: true }`: one `sync` job per store
//! with a channel connection and platform meta / google / openai; `{ metaAdsSweep: true }`: one
//! `meta-ads` job per store with an ad account), with the same job ids and keep settings.
//! Handed to the TS render step (op `channelSync`): the syncs themselves, `syncChannelProvider`
//! (catalog builds and uploads for Meta, Google Merchant, ChatGPT; channel states) and
//! `syncMetaAds` (Ads results insights): about 2,000 lines of catalog shaping and Graph / Merchant
//! API code that must stay byte-equal to the admin's previews.

use super::{add, CHANNEL_SYNC_QUEUE};
use crate::bull::pack::P;
use crate::db::store_ids;
use crate::jobs::Ctx;
use crate::render::Renderer;
use serde_json::{json, Value as Json};

const PROVIDERS: [&str; 3] = ["meta", "google", "openai"];

pub async fn run(ctx: &Ctx, render: &Renderer, data: &Json) -> anyhow::Result<Json> {
    let has = |k: &str| data.as_object().is_some_and(|o| o.contains_key(k));
    let keep = |id: &str| vec![("jobId", P::s(id)), ("removeOnComplete", P::Bool(true)), ("removeOnFail", P::Bool(true))];
    if has("sweep") {
        let stores = store_ids(&ctx.pool, "select stores_with_channel_connections() as id", &[]).await?;
        for store in &stores {
            for provider in PROVIDERS {
                let id = format!("channel-sweep:{store}:{provider}");
                add(ctx, CHANNEL_SYNC_QUEUE, "sync", &json!({ "storeId": store, "provider": provider }), Some(&id), keep(&id)).await?;
            }
        }
        return Ok(json!({ "stores": stores.len() }));
    }
    if has("metaAdsSweep") {
        let stores = store_ids(&ctx.pool, "select stores_with_meta_ads() as id", &[]).await?;
        for store in &stores {
            let id = format!("meta-ads-sweep:{store}:daily");
            add(ctx, CHANNEL_SYNC_QUEUE, "meta-ads", &json!({ "storeId": store, "metaAds": true }), Some(&id), keep(&id)).await?;
        }
        return Ok(json!({ "stores": stores.len() }));
    }
    let out = render.queue_op(json!({ "op": "channelSync", "data": data }), 1800).await?;
    let result = out.get("result").cloned().unwrap_or(Json::Null);
    if result.get("state").and_then(Json::as_str) != Some("skipped") {
        eprintln!("channel synced {}: {result}", data.get("storeId").and_then(Json::as_str).unwrap_or(""));
    }
    Ok(result)
}
