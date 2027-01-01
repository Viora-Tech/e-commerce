//! The three AI queues of apps/worker: `{ai}-bulk-write` (`createAiBulkWriteWorker`),
//! `{inbox}-ai-reply` (`createInboxAiReplyWorker`) and `{ai}-purchase-documents`
//! (`createPurchaseDocumentWorker`). Each is fair per store with its `QUEUE_LIMITS` entry, as TS.
//!
//! Native in Rust: consuming the queue (concurrency, per-store slots, the long locks TS asks for:
//! 120 s for bulk runs, 180 s for document reads), and for Inbox the realtime events after a
//! reply (`publishInboxEvents`: one PUBLISH per event, failures ignored).
//! Handed to the TS render step: the job bodies themselves, `runAiJob` (op `aiBulkWrite`),
//! `runInboxAiReply` (op `inboxAiReply`) and `readPurchaseDocument` (op `purchaseDocument`).
//! Every model call goes through the Vercel AI SDK (`@commerce/ai`: gateway / OpenRouter request
//! bodies built from zod schemas, PDF text by unpdf); a Rust copy would have to match the SDK's
//! request bytes release by release, so the whole body stays TS and runs the same code as the
//! TS worker. The DB steps between model calls (claim, meter, finish) are short and run there too.

use super::{s, Attempt};
use crate::jobs::Ctx;
use crate::render::Renderer;
use serde_json::{json, Value as Json};

pub const AI_BULK_QUEUE: &str = "{ai}-bulk-write";
pub const INBOX_AI_QUEUE: &str = "{inbox}-ai-reply";
pub const PURCHASE_DOCUMENT_QUEUE: &str = "{ai}-purchase-documents";

/// How long Rust waits for the render step. TS has no time limit; these only stop a job hanging
/// for ever on a stuck child (a 200-product run takes minutes, a long scan one or two).
const BULK_SECS: u64 = 6 * 3600;
const INBOX_SECS: u64 = 600;
const DOCUMENT_SECS: u64 = 1800;

/// `runAiJob({ db, storeId, jobId, settingsSecret })`; the processor returns nothing.
pub async fn bulk_write(render: &Renderer, data: &Json) -> anyhow::Result<Json> {
    render.queue_op(json!({ "op": "aiBulkWrite", "storeId": s(data, "storeId"), "jobId": s(data, "jobId") }), BULK_SECS).await?;
    Ok(Json::Null)
}

/// `readPurchaseDocument({ db, storeId, documentId })`; the processor returns nothing.
pub async fn purchase_document(render: &Renderer, data: &Json) -> anyhow::Result<Json> {
    render.queue_op(json!({ "op": "purchaseDocument", "storeId": s(data, "storeId"), "documentId": s(data, "documentId") }), DOCUMENT_SECS).await?;
    Ok(Json::Null)
}

/// `runInboxAiReply({ db, job: job.data })`, then the events published here unless skipped; the
/// result is `skipped: <why>` or the run's `done`. A throw is retried (the job's attempts).
pub async fn inbox_reply(ctx: &Ctx, render: &Renderer, data: &Json, _attempt: &Attempt) -> anyhow::Result<Json> {
    let out = render.queue_op(json!({ "op": "inboxAiReply", "data": data }), INBOX_SECS).await?;
    let done = out.get("done").and_then(Json::as_str).unwrap_or("").to_string();
    if done == "skipped" {
        return Ok(json!(format!("skipped: {}", out.get("why").and_then(Json::as_str).unwrap_or(""))));
    }
    // `publishInboxEvents`: each event as JSON.stringify wrote it (the render step sends the
    // string), so the bytes on the channel are the TS ones. Pub/sub is a hint: errors ignored.
    let mut conn = ctx.redis.clone();
    for e in out.get("events").and_then(Json::as_array).into_iter().flatten() {
        let channel = e.get("channel").and_then(Json::as_str).unwrap_or("");
        let message = e.get("message").and_then(Json::as_str).unwrap_or("");
        let _: Result<i64, _> = redis::cmd("PUBLISH").arg(channel).arg(message).query_async(&mut conn).await;
        if std::env::var("WRS_SHOW_EVENTS").is_ok() {
            eprintln!("inbox event {channel} {message}");
        }
    }
    Ok(json!(done))
}
