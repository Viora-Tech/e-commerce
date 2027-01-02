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

/// Where the two queues' worker-level log lines go: `print_line` in the worker, a collecting
/// closure in the parity harness (`harness_case`). `(message, fields)`, fields in the TS order.
pub type LogSink<'a> = &'a (dyn Fn(&str, Json) + Send + Sync);

/// The worker's printer: `app job done` is TS's `logger.info` (stdout), the rest are `logger.warn`
/// (stderr).
pub fn print_line(message: &str, fields: Json) {
    if message == "app job done" {
        println!("{message} {fields}");
    } else {
        eprintln!("{message} {fields}");
    }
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

/// The `appJobRun` line: `app job failed` (warn) or `app job done` (info).
fn app_job_run(log: LogSink<'_>, data: &Json, attempt_made: i64, started: std::time::Instant, outcome: &str) {
    let fields = app_job_run_fields(data, attempt_made, started.elapsed().as_millis(), outcome);
    log(if outcome == "failed" { "app job failed" } else { "app job done" }, fields);
}

/// `createAppJobWorker`'s processor: `dispatchAppJob`, one run line, the `{ ran }` result; a throw
/// is logged `failed` and fails the attempt.
pub async fn run_job(render: &Renderer, data: &Json, attempt: &Attempt) -> Result<Json, JobError> {
    run_job_logged(render, data, attempt, &print_line).await
}

/// `run_job` with its run line sent to `log` (`runAppJob` of apps/worker/src/app-events.ts).
pub async fn run_job_logged(render: &Renderer, data: &Json, attempt: &Attempt, log: LogSink<'_>) -> Result<Json, JobError> {
    let started = std::time::Instant::now();
    match op(render, json!({ "op": "appJobRun", "data": data }), JOB_SECS).await {
        Ok(result) => {
            let ran = result.get("ran").and_then(Json::as_bool).unwrap_or(false);
            app_job_run(log, data, attempt.made, started, if ran { "ok" } else { "no handler" });
            Ok(result)
        }
        Err(e) => {
            app_job_run(log, data, attempt.made, started, "failed");
            Err(e)
        }
    }
}

/// The render step request a `failed` listener sends, or None when TS returns early:
/// `if (!job?.data || !isFinalJobFailure(job, error)) return` (`onAppEventFailed` /
/// `onAppJobFailed`). `attempts_made` is the count after this failure.
pub fn listener_request(queue: &str, data: &Json, attempts_made: i64, attempts: Option<f64>, error: &str) -> Option<Json> {
    if data.is_null() || !is_final_job_failure(attempts_made, attempts, error) {
        return None;
    }
    let op = if queue == APP_EVENTS_QUEUE { "appEventFailed" } else { "appJobFailed" };
    Some(json!({ "op": op, "data": data, "reason": error }))
}

/// The line a listener logs when its handler throws (TS: the `.catch` of the handler's promise),
/// fields in the TS order; TS passes the Error itself, logged as its message here.
pub fn listener_error_line(queue: &str, data: &Json, error: &str) -> (&'static str, Json) {
    let s = |k: &str| data.get(k).cloned().unwrap_or(Json::Null);
    if queue == APP_EVENTS_QUEUE {
        ("app event failure could not be recorded", json!({ "storeId": s("storeId"), "pluginId": s("pluginId"), "error": error }))
    } else {
        ("app job failure handler failed", json!({ "storeId": s("storeId"), "pluginId": s("pluginId"), "jobName": s("name"), "error": error }))
    }
}

/// One `failed` listener call; true when the handler ran (final failure), false when skipped.
pub async fn failed_listener(render: &Renderer, queue: &str, data: &Json, attempts_made: i64, attempts: Option<f64>, error: &str, log: LogSink<'_>) -> bool {
    let Some(req) = listener_request(queue, data, attempts_made, attempts, error) else {
        return false;
    };
    if let Err(e) = op(render, req, FAILED_SECS).await {
        let (message, fields) = listener_error_line(queue, data, &err_text(e));
        log(message, fields);
    }
    true
}

/// The two `failed` listeners (`worker.on('failed')` of both TS workers).
pub fn on_failed(render: Arc<Renderer>, queue: &'static str) -> FailHook {
    FailHook(Arc::new(move |job, attempts_made, error| {
        let render = render.clone();
        async move {
            failed_listener(&render, queue, &job.data, attempts_made, job.attempts(), &error, &print_line).await;
        }
        .boxed()
    }))
}

fn err_text(e: JobError) -> String {
    match e {
        JobError::Fail(m) | JobError::Unrecoverable(m) => m,
    }
}

/// One parity-harness case of the two app queues (`worker-rs queue-jobs {apps}-events|{apps}-jobs`):
/// `{ data, attemptsMade?, attempts?, failedReason? }`. The attempt runs as the worker runs it
/// (`failedReason` stands for a job failed without running, a stall-out), and on a failure the
/// `failed` listener runs as BullMQ calls it (`attemptsMade` one higher). Prints
/// `{ result }` or `{ error, listener: "ran" | "skipped" }`, plus `log`: the worker-level lines
/// (`[message, fields]`, `ms` as "<ms>"). tools/parity/ts-run.ts builds the same from TS.
pub async fn harness_case(render: &Renderer, queue: &str, case: &Json) -> Json {
    let data = case.get("data").cloned().unwrap_or(json!({}));
    let attempt = Attempt {
        id: case.get("id").and_then(Json::as_str).unwrap_or("").to_string(),
        made: case.get("attemptsMade").and_then(Json::as_i64).unwrap_or(0),
        attempts: case.get("attempts").and_then(Json::as_f64),
    };
    let lines = std::sync::Mutex::new(Vec::<Json>::new());
    let collect = |message: &str, mut fields: Json| {
        if fields.get("ms").is_some_and(Json::is_u64) {
            fields["ms"] = json!("<ms>");
        }
        lines.lock().unwrap().push(json!([message, fields]));
    };
    let outcome = match case.get("failedReason").and_then(Json::as_str) {
        Some(reason) => Err(reason.to_string()),
        None if queue == APP_EVENTS_QUEUE => run_event(render, &data).await.map_err(err_text),
        None => run_job_logged(render, &data, &attempt, &collect).await.map_err(err_text),
    };
    let mut out = match outcome {
        Ok(result) => json!({ "result": result }),
        Err(error) => {
            let ran = failed_listener(render, queue, &data, attempt.made + 1, attempt.attempts, &error, &collect).await;
            json!({ "error": error, "listener": if ran { "ran" } else { "skipped" } })
        }
    };
    out["log"] = Json::Array(lines.into_inner().unwrap());
    out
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

    /// The same cases and expected text as apps/worker/src/app-events.test.ts ("listeners").
    #[test]
    fn listener_decision_like_ts() {
        let ev = json!({ "storeId": "s1", "event": "order.paid", "orderId": "o1", "pluginId": "gst-invoices" });
        let job = json!({ "storeId": "s1", "pluginId": "shopify-import", "name": "run", "data": { "runId": "r1" } });
        // Not final: attempt 1 of 3 just failed.
        assert_eq!(listener_request(APP_JOBS_QUEUE, &job, 1, Some(3.0), "boom"), None);
        assert_eq!(listener_request(APP_EVENTS_QUEUE, &ev, 2, Some(3.0), "boom"), None);
        // Final: the last of 3, no attempts option (1), a stall-out on the first.
        let final_job = listener_request(APP_JOBS_QUEUE, &job, 3, Some(3.0), "boom").unwrap();
        assert_eq!(final_job.to_string(), r#"{"op":"appJobFailed","data":{"storeId":"s1","pluginId":"shopify-import","name":"run","data":{"runId":"r1"}},"reason":"boom"}"#);
        assert!(listener_request(APP_JOBS_QUEUE, &job, 1, None, "boom").is_some());
        assert!(listener_request(APP_JOBS_QUEUE, &job, 1, Some(5.0), "job stalled more than allowable limit").is_some());
        let final_ev = listener_request(APP_EVENTS_QUEUE, &ev, 3, Some(3.0), "hook threw").unwrap();
        assert_eq!(final_ev["op"], "appEventFailed");
        assert_eq!(final_ev["reason"], "hook threw");
        // `!job?.data`: nothing to record.
        assert_eq!(listener_request(APP_JOBS_QUEUE, &Json::Null, 3, Some(3.0), "boom"), None);
    }

    #[test]
    fn listener_error_lines_in_ts_order() {
        let ev = json!({ "storeId": "s1", "event": "order.paid", "orderId": "o1", "pluginId": "gst-invoices" });
        let job = json!({ "storeId": "s1", "pluginId": "shopify-import", "name": "run", "data": { "runId": "r1" } });
        let (m, f) = listener_error_line(APP_EVENTS_QUEUE, &ev, "db down");
        assert_eq!(m, "app event failure could not be recorded");
        assert_eq!(f.to_string(), r#"{"storeId":"s1","pluginId":"gst-invoices","error":"db down"}"#);
        let (m, f) = listener_error_line(APP_JOBS_QUEUE, &job, "db down");
        assert_eq!(m, "app job failure handler failed");
        assert_eq!(f.to_string(), r#"{"storeId":"s1","pluginId":"shopify-import","jobName":"run","error":"db down"}"#);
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
