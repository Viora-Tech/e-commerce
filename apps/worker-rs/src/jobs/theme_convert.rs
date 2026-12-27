//! theme-convert: after a merchant uploads (or saves) a Shopify theme, convert it in the
//! background to our one-file sections and switch the sections that print exactly what their
//! Liquid file prints (apps/storefront-rs/docs/theme-convert.md).
//!
//! Queue `{themes}-convert`, job `theme.convert`, data `{ "storeId": …, "themeId": … }`. Add it
//! with `jobId = themeId` and a delay (e.g. 10 minutes), so a burst of saves runs one job. The
//! converter and the check live in storefront-rs (they render with its Liquid and section
//! engines), so this job runs `storefront-rs convert-theme <store> <theme> --write` and returns
//! the JSON line it prints. That command writes only if the theme did not change while it ran.
//!
//! Off by default: consumed only when `theme-convert` is in `RUST_WORKER_JOBS`. The binary is
//! `STOREFRONT_RS_BIN` (default `storefront-rs` on the PATH).

use crate::bull::{Job, JobError, Processor};
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const THEME_CONVERT_QUEUE: &str = "{themes}-convert";
pub const THEME_CONVERT_JOB: &str = "theme.convert";
/// A whole theme takes a few seconds; anything near this is stuck.
const TIMEOUT: Duration = Duration::from_secs(600);

/// The store and theme of a job, both real ids (they become command arguments).
pub fn ids_of(data: &Json) -> Result<(uuid::Uuid, uuid::Uuid), String> {
    let id = |k: &str| -> Result<uuid::Uuid, String> {
        let s = data.get(k).and_then(Json::as_str).ok_or_else(|| format!("theme.convert needs {k}"))?;
        uuid::Uuid::parse_str(s).map_err(|_| format!("theme.convert: {k} is not an id"))
    };
    Ok((id("storeId")?, id("themeId")?))
}

/// The command's arguments.
pub fn args_for(store: uuid::Uuid, theme: uuid::Uuid) -> Vec<String> {
    vec!["convert-theme".into(), store.to_string(), theme.to_string(), "--write".into()]
}

/// The JSON line the command printed last (its summary).
pub fn summary_of(stdout: &str) -> Option<Json> {
    stdout.lines().rev().map(str::trim).find(|l| l.starts_with('{')).and_then(|l| serde_json::from_str(l).ok())
}

/// Runs one conversion. Bad data fails for good; a failed run is retried by the queue.
pub async fn run(data: &Json) -> Result<Json, JobError> {
    let (store, theme) = ids_of(data).map_err(JobError::Unrecoverable)?;
    let bin = std::env::var("STOREFRONT_RS_BIN").ok().filter(|b| !b.is_empty()).unwrap_or_else(|| "storefront-rs".into());
    let started = std::time::Instant::now();
    let child = tokio::process::Command::new(&bin).args(args_for(store, theme)).kill_on_drop(true).output();
    let out = match tokio::time::timeout(TIMEOUT, child).await {
        Ok(Ok(o)) => o,
        Ok(Err(e)) => return Err(JobError::Fail(format!("could not start {bin}: {e}"))),
        Err(_) => return Err(JobError::Fail(format!("theme.convert timed out after {} s", TIMEOUT.as_secs()))),
    };
    let stdout = String::from_utf8_lossy(&out.stdout);
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(JobError::Fail(format!("convert-theme failed: {}", err.trim().chars().take(500).collect::<String>())));
    }
    let summary = summary_of(&stdout).unwrap_or(Json::Null);
    println!(
        "theme.convert store={store} ms={} written={} stale={}",
        started.elapsed().as_millis(),
        summary.get("written").unwrap_or(&Json::Null),
        summary.get("stale").unwrap_or(&Json::Null)
    );
    Ok(json!({ "theme": theme.to_string(), "summary": summary }))
}

/// The queue processor: one job per theme at a time (`{ skipped: 1 }` while it runs).
pub fn processor() -> Processor {
    let running: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    Arc::new(move |job: Job| {
        let running = running.clone();
        async move {
            let key = job.data.get("themeId").and_then(Json::as_str).unwrap_or("").to_string();
            if !running.lock().unwrap().insert(key.clone()) {
                return Ok(json!({ "skipped": 1 }));
            }
            let out = run(&job.data).await;
            running.lock().unwrap().remove(&key);
            out
        }
        .boxed()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_must_be_real_ids() {
        let ok = json!({ "storeId": "01a291d0-7db4-7741-8351-91fff6736828", "themeId": "01a291d7-b94e-7090-826b-1c0dda70adfd" });
        let (s, t) = ids_of(&ok).unwrap();
        assert_eq!(args_for(s, t), vec!["convert-theme", "01a291d0-7db4-7741-8351-91fff6736828", "01a291d7-b94e-7090-826b-1c0dda70adfd", "--write"]);
        assert!(ids_of(&json!({ "storeId": "x; rm -rf /", "themeId": "y" })).is_err());
        assert!(ids_of(&json!({ "themeId": "01a291d7-b94e-7090-826b-1c0dda70adfd" })).is_err());
    }

    #[test]
    fn reads_the_last_json_line() {
        let out = "some log\n{\"written\":3,\"stale\":false}\n";
        assert_eq!(summary_of(out).unwrap()["written"], 3);
        assert!(summary_of("no json").is_none());
    }

    #[tokio::test]
    async fn bad_data_fails_for_good() {
        assert!(matches!(run(&json!({})).await, Err(JobError::Unrecoverable(_))));
    }
}
