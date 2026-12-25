//! media-video-backfill: a copy of `createVideoBackfill` (apps/worker/src/media-video.ts). Queues a
//! `video` job on `{media}-video` for each video never looked at for a smaller copy, with the
//! options `enqueueCompactVideo` uses (`<mediaId>-video`, 2 attempts, fixed 60 s backoff,
//! backfill priority 10), so the TS video worker runs them unchanged.

use crate::db::Cached;
use super::prune::js_now;
use super::Ctx;
use crate::bull::{pack::P, scripts, Keys};
use crate::db::{store_ids, with_store};
use chrono::Duration;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};

pub const MEDIA_VIDEO_QUEUE: &str = "{media}-video";
const COMPACT_VIDEO_JOB: &str = "video";
const BACKFILL_PRIORITY: i64 = 10;
const BACKFILL_PER_STORE: i64 = 50;

/// `isCompactableVideo`: /^video\/(mp4|quicktime|webm|x-m4v)$/i
fn is_compactable(ct: Option<&str>) -> bool {
    matches!(ct.map(|c| c.to_ascii_lowercase()).as_deref(), Some("video/mp4" | "video/quicktime" | "video/webm" | "video/x-m4v"))
}

pub async fn backfill(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = store_ids(&ctx.pool, "select stores_with_videos_needing_copy() as id", &[]).await?;
    let q = Keys::new(&ctx.prefix, MEDIA_VIDEO_QUEUE);
    let mut queued = 0;
    // A Node `Queue` writes its meta when created (here: when the sweep's worker starts).
    scripts::set_queue_meta(&mut ctx.redis.clone(), &q).await?;
    for store in &stores {
        let grace = js_now() - Duration::minutes(15);
        let ids = with_store(&ctx.pool, store, |tx| {
            async move {
                let rows = tx
                    // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
                    .q(
                        "select id, content_type from media where content_type = any($1) and compact_size is null and key is not null \
                         and created_at < $2 order by created_at asc limit $3",
                        &[&vec!["video/mp4", "video/quicktime", "video/webm", "video/x-m4v"], &grace, &BACKFILL_PER_STORE],
                    )
                    .await?;
                Ok(rows
                    .iter()
                    .filter(|r| is_compactable(r.get::<_, Option<&str>>(1)))
                    .map(|r| r.get::<_, uuid::Uuid>(0).to_string())
                    .collect::<Vec<_>>())
            }
            .boxed()
        })
        .await;
        let ids = match ids {
            Ok(ids) => ids,
            Err(e) => {
                eprintln!("video backfill failed for a store {store}: {e:#}");
                continue;
            }
        };
        for media_id in ids {
            let job_id = format!("{media_id}-video");
            // `Queue.add` stores `{ attempts: 0, ...opts }` with the jobId in it.
            let opts = P::map(vec![
                ("attempts", P::n(2)),
                ("jobId", P::s(job_id.clone())),
                ("backoff", P::map(vec![("type", P::s("fixed")), ("delay", P::n(60_000))])),
                ("priority", P::n(BACKFILL_PRIORITY as f64)),
            ]);
            let data = json!({ "storeId": store, "mediaId": media_id }).to_string();
            let mut conn = ctx.redis.clone();
            match scripts::add_job(&mut conn, &q, COMPACT_VIDEO_JOB, &data, Some(&job_id), 0, BACKFILL_PRIORITY, &opts).await {
                Ok(_) => queued += 1,
                // enqueueCompactVideo logs and goes on; it still counts as queued there.
                Err(e) => {
                    eprintln!("could not enqueue video copy {media_id}: {e}");
                    queued += 1;
                }
            }
        }
    }
    Ok(json!({ "stores": stores.len(), "queued": queued }))
}
