//! Queue workers (Table 2 of docs/jobs.md) that `worker-rs run` can take over from apps/worker:
//! `notifications`, `push`, `mobile-push`, `inbox-whatsapp-send`, `pixels-order`, `pixels-send`,
//! `channel-sync`, `back-in-stock`, `store-export` (jobs/store_export) and the AI queues
//! `ai-bulk-write`, `inbox-ai-reply`, `purchase-documents` (ai.rs), `app-events` and `app-jobs` (app_events.rs). The switch is the one the marketing and automation queues
//! use: the name on `RUST_WORKER_JOBS` (both workers) makes the TS Worker start unstarted
//! (`autorun: false`) and Rust consume the queue with the same concurrency and per-store limits.
//! Schedulers (channel sync's 6 h / 24 h sweeps) stay where TS puts them.
//!
//! What runs natively and what is handed to the TS render step is written at the top of each file
//! and in docs/jobs.md. `worker-rs queue-jobs <queue name>` (WRS_CASE = a list of
//! `{ data, attemptsMade?, attempts? }`) runs jobs in turn for the parity harness.

pub mod ai;
pub mod app_events;
pub mod channel_sync;
pub mod inbox_whatsapp;
pub mod mobile_push;
pub mod notifications;
pub mod pixels;
pub mod push;

use super::Ctx;
use crate::bull::pack::P;
use crate::bull::{scripts, Job, JobError, Keys, Processor, WorkerOpts};
use crate::render::Renderer;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use std::sync::Arc;

pub const NOTIFICATIONS_QUEUE: &str = "{notifications}-send";
pub use app_events::{APP_EVENTS_QUEUE, APP_JOBS_QUEUE};
pub const PUSH_QUEUE: &str = "{push}-send";
pub const MOBILE_PUSH_QUEUE: &str = "{push}-mobile";
pub const INBOX_WHATSAPP_QUEUE: &str = "{inbox}-whatsapp-send";
pub const PIXELS_ORDER_QUEUE: &str = "{pixels}-order";
pub const PIXELS_SEND_QUEUE: &str = "{pixels}-send";
pub const CHANNEL_SYNC_QUEUE: &str = "{channels}-sync";
pub const BACK_IN_STOCK_QUEUE: &str = "{back-in-stock}-restock";

/// The `RUST_WORKER_JOBS` names of these queues.
pub const NAMES: [&str; 14] = [
    "notifications",
    "push",
    "mobile-push",
    "inbox-whatsapp-send",
    "pixels-order",
    "pixels-send",
    "channel-sync",
    "back-in-stock",
    "store-export",
    "ai-bulk-write",
    "inbox-ai-reply",
    "purchase-documents",
    "app-events",
    "app-jobs",
];

/// What a run needs from the BullMQ job besides its data.
#[derive(Clone, Debug)]
pub struct Attempt {
    pub id: String,
    pub made: i64,
    /// `job.opts.attempts ?? <the queue's default>` is applied by the caller.
    pub attempts: Option<f64>,
}

impl Attempt {
    pub fn of(job: &Job) -> Self {
        Attempt { id: job.id.clone(), made: job.attempts_made, attempts: job.attempts() }
    }
}

/// `job.updateData(data)`: the job hash's `data` field, written while the job is still there.
pub async fn update_data(ctx: &Ctx, queue: &str, job_id: &str, data: &Json) -> anyhow::Result<()> {
    if job_id.is_empty() {
        return Ok(());
    }
    let key = Keys::new(&ctx.prefix, queue).k(job_id);
    let mut conn = ctx.redis.clone();
    let exists: i64 = redis::cmd("EXISTS").arg(&key).query_async(&mut conn).await?;
    if exists == 1 {
        let _: () = redis::cmd("HSET").arg(&key).arg("data").arg(data.to_string()).query_async(&mut conn).await?;
    }
    Ok(())
}

/// BullMQ's custom id checks (`Queue.addJob`, `Job.validateOptions`).
fn check_job_id(id: &str) -> anyhow::Result<()> {
    if id == "0" || id.starts_with("0:") {
        anyhow::bail!("JobId cannot be '0' or start with 0:");
    }
    let digits = id.strip_prefix('-').unwrap_or(id);
    let integer = !digits.is_empty() && digits.len() <= 15 && digits.bytes().all(|b| b.is_ascii_digit()) && (digits == "0" || !digits.starts_with('0')) && id != "-0";
    if integer {
        anyhow::bail!("Custom Id cannot be integers");
    }
    if id.contains(':') && id.split(':').count() != 3 {
        anyhow::bail!("Custom Id cannot contain :");
    }
    Ok(())
}

/// `queue.add(name, data, opts)` on a plain TS `Queue`: `attempts` first (BullMQ's defaults),
/// then the options in the order TS writes them.
pub async fn add(ctx: &Ctx, queue: &str, name: &str, data: &Json, job_id: Option<&str>, opts: Vec<(&str, P)>) -> anyhow::Result<()> {
    if let Some(id) = job_id {
        check_job_id(id)?;
    }
    let mut all: Vec<(&str, P)> = Vec::new();
    let attempts = opts.iter().find(|(k, _)| *k == "attempts").map(|(_, v)| v.clone()).unwrap_or(P::n(0));
    all.push(("attempts", attempts));
    for (k, v) in opts {
        if k != "attempts" {
            all.push((k, v));
        }
    }
    let q = Keys::new(&ctx.prefix, queue);
    let mut conn = ctx.redis.clone();
    // A TS `Queue` writes the queue's meta (events cap, BullMQ version) when it is made.
    scripts::set_queue_meta(&mut conn, &q).await?;
    scripts::add_job(&mut conn, &q, name, &data.to_string(), job_id, 0, 0, &P::map(all)).await?;
    Ok(())
}

pub fn backoff(kind: &str, delay: f64) -> P {
    P::map(vec![("type", P::s(kind)), ("delay", P::n(delay))])
}

/// A job's data field as a string (`undefined` → "").
pub fn s<'a>(data: &'a Json, k: &str) -> &'a str {
    data.get(k).and_then(Json::as_str).unwrap_or("")
}

/// JS truthiness of one data field.
pub fn truthy(v: Option<&Json>) -> bool {
    match v {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(Json::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Json::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// One job of one of these queues, by queue name (the processors and the harness share it).
pub async fn run_job(ctx: &Ctx, render: &Arc<Renderer>, queue: &str, data: &Json, attempt: &Attempt) -> Result<Json, JobError> {
    let fail = |e: anyhow::Error| JobError::Fail(format!("{e:#}"));
    match queue {
        NOTIFICATIONS_QUEUE => notifications::run(ctx, render, data, attempt).await,
        PUSH_QUEUE => push::run(ctx, render, data).await.map_err(fail),
        MOBILE_PUSH_QUEUE => mobile_push::run(ctx, data).await.map_err(fail),
        INBOX_WHATSAPP_QUEUE => inbox_whatsapp::run(ctx, render, data, attempt).await,
        PIXELS_ORDER_QUEUE => pixels::run_order(ctx, data).await.map_err(fail),
        PIXELS_SEND_QUEUE => pixels::run_send(render, data, attempt).await.map_err(fail),
        CHANNEL_SYNC_QUEUE => channel_sync::run(ctx, render, data).await.map_err(fail),
        BACK_IN_STOCK_QUEUE => {
            // `createBackInStockWorker`'s processor: the whole body is the ported `restock`.
            let variant = s(data, "variantId").parse().map_err(|e: uuid::Error| JobError::Fail(e.to_string()))?;
            super::back_in_stock::restock(ctx, s(data, "storeId"), variant).await.map_err(fail)
        }
        // `createStoreExportWorker`'s processor: the ported `runStoreExport`.
        super::store_export::STORE_EXPORT_QUEUE => super::store_export::run(ctx, render, data).await.map_err(fail),
        ai::AI_BULK_QUEUE => ai::bulk_write(render, data).await.map_err(fail),
        ai::INBOX_AI_QUEUE => ai::inbox_reply(ctx, render, data, attempt).await.map_err(fail),
        ai::PURCHASE_DOCUMENT_QUEUE => ai::purchase_document(render, data).await.map_err(fail),
        APP_EVENTS_QUEUE => app_events::run_event(render, data).await,
        APP_JOBS_QUEUE => app_events::run_job(render, data, attempt).await,
        other => Err(JobError::Fail(format!("worker-rs has no queue worker for {other}"))),
    }
}

fn processor(ctx: Arc<Ctx>, render: Arc<Renderer>, queue: &'static str) -> Processor {
    Arc::new(move |job: Job| {
        let (ctx, render) = (ctx.clone(), render.clone());
        async move {
            let attempt = Attempt::of(&job);
            run_job(&ctx, &render, queue, &job.data, &attempt).await
        }
        .boxed()
    })
}

/// (queue, RUST_WORKER_JOBS name, worker options) for every queue here, as apps/worker makes its
/// Workers: `QUEUE_LIMITS` concurrency and per-store fairness where TS wraps `fairProcessor`.
pub fn workers() -> Vec<(&'static str, &'static str, WorkerOpts)> {
    let fair = |limits: &str, default: (usize, i64)| {
        let (concurrency, per_store) = crate::bull::fair::queue_limits(limits).unwrap_or(default);
        WorkerOpts { concurrency, fair: Some(crate::bull::fair::FairOpts::per_store(per_store)), ..Default::default() }
    };
    let plain = |concurrency: usize| WorkerOpts { concurrency, ..Default::default() };
    vec![
        (NOTIFICATIONS_QUEUE, "notifications", fair("notifications", (5, 3))),
        (PUSH_QUEUE, "push", plain(4)),
        (MOBILE_PUSH_QUEUE, "mobile-push", plain(4)),
        (INBOX_WHATSAPP_QUEUE, "inbox-whatsapp-send", fair("inboxWhatsapp", (5, 2))),
        (PIXELS_ORDER_QUEUE, "pixels-order", fair("pixelsOrder", (5, 2))),
        (PIXELS_SEND_QUEUE, "pixels-send", fair("pixelsSend", (10, 3))),
        (CHANNEL_SYNC_QUEUE, "channel-sync", plain(2)),
        (BACK_IN_STOCK_QUEUE, "back-in-stock", fair("backInStock", (2, 1))),
        (super::store_export::STORE_EXPORT_QUEUE, "store-export", fair("storeExport", (2, 1))),
        // The AI queues: TS asks for 120 s / 180 s locks (a run or a scan outlasts one model call).
        (ai::AI_BULK_QUEUE, "ai-bulk-write", WorkerOpts { lock_duration: 120_000, ..fair("aiBulkWrite", (2, 1)) }),
        (ai::INBOX_AI_QUEUE, "inbox-ai-reply", fair("inboxAi", (6, 2))),
        (ai::PURCHASE_DOCUMENT_QUEUE, "purchase-documents", WorkerOpts { lock_duration: 180_000, ..fair("purchaseDocuments", (2, 1)) }),
        // The app queues; their `failed` listeners are added in `allowed` (they need the render step).
        (APP_EVENTS_QUEUE, "app-events", fair("appEvents", (3, 2))),
        (APP_JOBS_QUEUE, "app-jobs", fair("appJobs", (4, 2))),
    ]
}

/// The processors `worker-rs run` starts for the allowed names. `push` needs the VAPID keys,
/// as `pushWorkerFromEnv` (no keys: no push queue in TS either).
pub fn allowed(ctx: Arc<Ctx>, render: Arc<Renderer>, allow: &std::collections::HashSet<String>) -> Vec<(&'static str, WorkerOpts, Processor)> {
    let mut out = Vec::new();
    for (queue, name, opts) in workers() {
        if !allow.contains(name) {
            continue;
        }
        if name == "push" && !push::vapid_set() {
            eprintln!("worker-rs: push is on RUST_WORKER_JOBS but VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are not set; not started");
            continue;
        }
        let mut opts = opts;
        if queue == APP_EVENTS_QUEUE || queue == APP_JOBS_QUEUE {
            opts.on_failed = Some(app_events::on_failed(render.clone(), queue));
        }
        out.push((queue, opts, processor(ctx.clone(), render.clone(), queue)));
    }
    out
}

/// The parity harness: each `{ data, attemptsMade?, attempts?, id? }` of WRS_CASE run in turn as
/// the queue worker would; the results (an error as `{ error }`).
pub async fn harness(ctx: &Ctx, queue: &str, cases: &[Json]) -> Json {
    let render = Arc::new(Renderer::default());
    let mut out = vec![];
    for c in cases {
        // The app queues also run their `failed` listener and report the worker's log lines.
        if queue == APP_EVENTS_QUEUE || queue == APP_JOBS_QUEUE {
            out.push(app_events::harness_case(&render, queue, c).await);
            continue;
        }
        let data = c.get("data").cloned().unwrap_or(json!({}));
        let attempt = Attempt {
            id: c.get("id").and_then(Json::as_str).unwrap_or("").to_string(),
            made: c.get("attemptsMade").and_then(Json::as_i64).unwrap_or(0),
            attempts: c.get("attempts").and_then(Json::as_f64),
        };
        out.push(match run_job(ctx, &render, queue, &data, &attempt).await {
            Ok(v) => v,
            Err(JobError::Fail(e)) | Err(JobError::Unrecoverable(e)) => json!({ "error": e }),
        });
    }
    Json::Array(out)
}
