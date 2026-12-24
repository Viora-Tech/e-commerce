//! A job as BullMQ stores it (the `bull:<queue>:<id>` hash), read the way `Job.fromJSON` does.

use redis::Value;
use serde_json::{Map, Value as Json};
use std::collections::HashMap;

#[derive(Clone, Debug)]
pub struct Job {
    pub id: String,
    pub name: String,
    /// `job.data` (parsed JSON, `{}` when missing).
    pub data: Json,
    /// The stored opts object as JSON (encoded keys: `de`, `kl`, `tm`... like the hash holds them).
    pub opts: Map<String, Json>,
    pub timestamp: i64,
    pub attempts_made: i64,
    pub attempts_started: i64,
    pub repeat_job_key: Option<String>,
    pub stacktrace: Vec<String>,
    /// `defa`: set by the stalled-job check when the job stalled too often; the next worker to
    /// take it fails it for good without running it (`job.deferredFailure`).
    pub deferred_failure: Option<String>,
}

fn text(v: &Value) -> Option<String> {
    match v {
        Value::BulkString(b) => Some(String::from_utf8_lossy(b).into_owned()),
        Value::SimpleString(s) => Some(s.clone()),
        Value::Int(i) => Some(i.to_string()),
        Value::Double(d) => Some(d.to_string()),
        Value::VerbatimString { text, .. } => Some(text.clone()),
        _ => None,
    }
}

pub fn int(v: &Value) -> i64 {
    match v {
        Value::Int(i) => *i,
        other => text(other).and_then(|s| s.parse::<f64>().ok()).map(|f| f as i64).unwrap_or(0),
    }
}

/// `[jobData(flat array) | 0, jobId, rateLimitDelay, delayUntil]` from moveToActive.
pub struct NextJob {
    pub job: Option<Job>,
    pub rate_limit_delay: i64,
    pub delay_until: i64,
}

pub fn next_job(raw: &Value) -> NextJob {
    let Value::Array(items) = raw else {
        return NextJob { job: None, rate_limit_delay: 0, delay_until: 0 };
    };
    let get = |i: usize| items.get(i).cloned().unwrap_or(Value::Nil);
    let job = match get(0) {
        Value::Array(flat) if !flat.is_empty() => {
            let mut h = HashMap::new();
            for pair in flat.chunks(2) {
                if let (Some(k), Some(v)) = (pair.first().and_then(text), pair.get(1).and_then(text)) {
                    h.insert(k, v);
                }
            }
            text(&get(1)).map(|id| from_hash(id, &h))
        }
        _ => None,
    };
    NextJob { job, rate_limit_delay: int(&get(2)), delay_until: int(&get(3)) }
}

pub fn from_hash(id: String, h: &HashMap<String, String>) -> Job {
    let num = |k: &str| h.get(k).and_then(|s| s.parse::<f64>().ok()).map(|f| f as i64).unwrap_or(0);
    let data = h.get("data").and_then(|s| serde_json::from_str(s).ok()).unwrap_or(Json::Object(Map::new()));
    let opts = match h.get("opts").and_then(|s| serde_json::from_str::<Json>(s).ok()) {
        Some(Json::Object(m)) => m,
        _ => Map::new(),
    };
    let attempts_made = h.get("attemptsMade").or_else(|| h.get("atm")).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
    let stacktrace = h
        .get("stacktrace")
        .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok())
        .unwrap_or_default();
    Job {
        id: h.get("id").cloned().unwrap_or(id),
        name: h.get("name").cloned().unwrap_or_default(),
        data,
        opts,
        timestamp: num("timestamp"),
        attempts_made,
        attempts_started: num("ats"),
        repeat_job_key: h.get("rjk").cloned(),
        stacktrace,
        deferred_failure: h.get("defa").filter(|s| !s.is_empty()).cloned(),
    }
}

impl Job {
    pub fn attempts(&self) -> Option<f64> {
        self.opts.get("attempts").and_then(|v| v.as_f64())
    }
    /// The store a job belongs to (`data.storeId`), for per-store fairness and logs.
    pub fn store_id(&self) -> Option<&str> {
        self.data.get("storeId").and_then(|v| v.as_str())
    }
}
