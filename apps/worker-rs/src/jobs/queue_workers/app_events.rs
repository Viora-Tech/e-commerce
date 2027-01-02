//! The two app queues of apps/worker/src/app-events.ts: `{apps}-events` (`createAppEventWorker`:
//! installed apps' lifecycle hooks, `order.paid` and the rest) and `{apps}-jobs`
//! (`createAppJobWorker`: jobs apps queue for themselves, PDF renders, email batches, Shopify
//! imports). Fair per store with `QUEUE_LIMITS.appEvents` / `QUEUE_LIMITS.appJobs`, as TS.
//!
//! Native in Rust: consuming the queues (concurrency, per-store slots, retries and `KEEP_FINISHED`),
//! the app job run line (`appJobRun`: same message and fields, never the job's data or the error
//! text), and the `failed` listeners' decision (`isFinalJobFailure`: every attempt spent, or stalled
//! out).
//! Handed to the TS render step: the bodies, because they are each installed app's own TS plugin
//! code run by the plugin host: `dispatchAppEvent` (op `appEventRun`), `dispatchAppJob`
//! (op `appJobRun`, with the media-process queue the importer uses), and after a final failure
//! `recordAppEventFailure` (op `appEventFailed`) / `dispatchAppJobFailure` (op `appJobFailed`).
//! The render step answers the TS error's own message, so `failedReason` and the reason the app
//! records are the TS ones (no "render step:" prefix).

use super::Attempt;
use crate::bull::FailHook;
use crate::bull::JobError;
use crate::render::Renderer;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use std::sync::Arc;

pub const APP_EVENTS_QUEUE: &str = "{apps}-events";
pub const APP_JOBS_QUEUE: &str = "{apps}-jobs";

/// How long Rust waits for the render step. TS has no limit; these only stop a job hanging on a
/// stuck child (an import batch or a big PDF run takes minutes).
const EVENT_SECS: u64 = 900;
const JOB_SECS: u64 = 6 * 3600;
const FAILED_SECS: u64 = 300;

/// `isFinalJobFailure(job, error)` of packages/core/src/plugins/events.ts; `attempts_made` is the
/// count after this failure (what the `failed` listener sees).
pub fn is_final_job_failure(attempts_made: i64, attempts: Option<f64>, error: &str) -> bool {
    if error.to_lowercase().contains("stalled more than allowable limit") {
        return true;
    }
    attempts_made as f64 >= attempts.unwrap_or(1.0)
}

/// One op whose throw must fail the job with the TS message.
async fn op(render: &Renderer, req: Json, secs: u64) -> Result<Json, JobError> {
    let out = render.queue_op_raw(req, secs).await.map_err(|e| JobError::Fail(format!("{e:#}")))?;
    if out.get("ok").and_then(Json::as_bool) != Some(true) {
        return Err(JobError::Fail(out.get("error").and_then(Json::as_str).unwrap_or("failed").to_string()));
    }
    Ok(out.get("result").cloned().unwrap_or(Json::Null))
}

/// `createAppEventWorker`'s processor: `dispatchAppEvent(deps, job.data)`, its `{ ran }` the result.
pub async fn run_event(render: &Renderer, data: &Json) -> Result<Json, JobError> {
    op(render, json!({ "op": "appEventRun", "data": data }), EVENT_SECS).await
}

/// The fields of the `appJobRun` log line, in the TS order.
pub fn app_job_run_fields(data: &Json, attempt_made: i64, ms: u128, outcome: &str) -> Json {
    let s = |k: &str| data.get(k).cloned().unwrap_or(Json::Null);
    json!({
        "area": "app",
        "jobName": s("name"),
        "pluginId": s("pluginId"),
        "storeId": s("storeId"),
        "attempt": attempt_made + 1,
        "ms": ms as u64,
        "outcome": outcome,
    })
}

/// The `appJobRun` line: `app job failed` (warn, stderr) or `app job done` (info, stdout).
fn app_job_run(data: &Json, attempt_made: i64, started: std::time::Instant, outcome: &str) {
    let fields = app_job_run_fields(data, attempt_made, started.elapsed().as_millis(), outcome);
    if outcome == "failed" {
        eprintln!("app job failed {fields}");
    } else {
        println!("app job done {fields}");
    }
}

/// `createAppJobWorker`'s processor: `dispatchAppJob`, one run line, the `{ ran }` result; a throw
/// is logged `failed` and fails the attempt.
pub async fn run_job(render: &Renderer, data: &Json, attempt: &Attempt) -> Result<Json, JobError> {
    let started = std::time::Instant::now();
    match op(render, json!({ "op": "appJobRun", "data": data }), JOB_SECS).await {
        Ok(result) => {
            let ran = result.get("ran").and_then(Json::as_bool).unwrap_or(false);
            app_job_run(data, attempt.made, started, if ran { "ok" } else { "no handler" });
            Ok(result)
        }
        Err(e) => {
            app_job_run(data, attempt.made, started, "failed");
            Err(e)
        }
    }
}

/// The two `failed` listeners. TS: `if (!job?.data || !isFinalJobFailure(job, error)) return`, then
/// the handler, its own error only logged.
pub fn on_failed(render: Arc<Renderer>, queue: &'static str) -> FailHook {
    FailHook(Arc::new(move |job, attempts_made, error| {
        let render = render.clone();
        async move {
            if job.data.is_null() || !is_final_job_failure(attempts_made, job.attempts(), &error) {
                return;
            }
            let data = job.data.clone();
            let s = |k: &str| data.get(k).cloned().unwrap_or(Json::Null);
            if queue == APP_EVENTS_QUEUE {
                if let Err(e) = op(&render, json!({ "op": "appEventFailed", "data": data, "reason": error }), FAILED_SECS).await {
                    let fields = json!({ "storeId": s("storeId"), "pluginId": s("pluginId"), "error": err_text(e) });
                    eprintln!("app event failure could not be recorded {fields}");
                }
            } else if let Err(e) = op(&render, json!({ "op": "appJobFailed", "data": data, "reason": error }), FAILED_SECS).await {
                let fields = json!({ "storeId": s("storeId"), "pluginId": s("pluginId"), "jobName": s("name"), "error": err_text(e) });
                eprintln!("app job failure handler failed {fields}");
            }
        }
        .boxed()
    }))
}

fn err_text(e: JobError) -> String {
    match e {
        JobError::Fail(m) | JobError::Unrecoverable(m) => m,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn final_failure_like_ts() {
        // attemptsMade >= (opts.attempts ?? 1)
        assert!(is_final_job_failure(1, None, "boom"));
        assert!(!is_final_job_failure(1, Some(3.0), "boom"));
        assert!(!is_final_job_failure(2, Some(3.0), "boom"));
        assert!(is_final_job_failure(3, Some(3.0), "boom"));
        // Stalled out: final whatever the count (case-insensitive, as the TS regex).
        assert!(is_final_job_failure(0, Some(5.0), "job stalled more than allowable limit"));
        assert!(is_final_job_failure(0, Some(5.0), "Job Stalled More Than Allowable Limit"));
    }

    #[test]
    fn run_line_fields_in_ts_order_without_data() {
        let data = json!({ "storeId": "s1", "pluginId": "invoices", "name": "render-pdf", "data": { "email": "a@b.c" } });
        let f = app_job_run_fields(&data, 0, 12, "ok");
        assert_eq!(f.to_string(), r#"{"area":"app","jobName":"render-pdf","pluginId":"invoices","storeId":"s1","attempt":1,"ms":12,"outcome":"ok"}"#);
        assert!(!f.to_string().contains("a@b.c"));
        assert_eq!(app_job_run_fields(&data, 2, 0, "failed")["attempt"], json!(3));
    }
}
