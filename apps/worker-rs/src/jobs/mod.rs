//! The sweeps ported from apps/worker. Each one does what its TS twin does (same SQL effects),
//! checked by tools/parity on identical test-database copies. Status per job: docs/jobs.md.

use crate::bull::{Job, JobError, Processor};
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};

pub mod prune;
pub mod store_credit;

pub struct Ctx {
    pub pool: deadpool_postgres::Pool,
}

impl Ctx {
    pub fn from_env() -> anyhow::Result<Ctx> {
        let url = std::env::var("DATABASE_URL").unwrap_or_else(|_| "postgres://app:app@localhost:5432/commerce".into());
        let size = std::env::var("POOL").ok().and_then(|p| p.parse().ok()).unwrap_or(4);
        Ok(Ctx { pool: crate::db::pool(&url, size)? })
    }
}

/// Every sweep this build can run, by its TS sweep name.
pub fn names() -> Vec<&'static str> {
    vec!["api-activity-prune", "store-activity-prune", "automations-prune", "pixels-prune", "retention-prune", "store-credit-expiry"]
}

pub async fn run(ctx: &Ctx, name: &str) -> anyhow::Result<Json> {
    match name {
        "api-activity-prune" => prune::api_activity(ctx).await,
        "store-activity-prune" => prune::store_activity(ctx).await,
        "automations-prune" => prune::automations(ctx).await,
        "pixels-prune" => prune::pixels(ctx).await,
        "retention-prune" => prune::retention(ctx).await,
        "store-credit-expiry" => store_credit::run(ctx).await,
        _ => anyhow::bail!("worker-rs has no sweep {name}"),
    }
}

/// `RUST_WORKER_JOBS` as a set; names this build cannot run are dropped with a warning.
pub fn allow_list(raw: Option<&str>) -> HashSet<String> {
    let known: HashSet<&str> = names().into_iter().collect();
    raw.unwrap_or("")
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .filter(|s| {
            let ok = known.contains(s);
            if !ok {
                eprintln!("worker-rs: RUST_WORKER_JOBS names {s}, which this build has not ported; ignored");
            }
            ok
        })
        .map(String::from)
        .collect()
}

/// The sweeps queue processor, like `runSweep` in apps/worker/src/sweeps.ts: a sweep never
/// overlaps itself (`{ skipped: 1 }`), an unknown or not-allowed name is `{ unknown: 1 }`.
pub fn sweep_processor(ctx: Arc<Ctx>, allow: HashSet<String>) -> Processor {
    let running: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let allow = Arc::new(allow);
    Arc::new(move |job: Job| {
        let (ctx, running, allow) = (ctx.clone(), running.clone(), allow.clone());
        async move {
            if !allow.contains(&job.name) {
                eprintln!("worker-rs: unknown sweep {}", job.name);
                return Ok(json!({ "unknown": 1 }));
            }
            if !running.lock().unwrap().insert(job.name.clone()) {
                return Ok(json!({ "skipped": 1 }));
            }
            let out = run(&ctx, &job.name).await;
            running.lock().unwrap().remove(&job.name);
            out.map_err(|e| JobError::Fail(format!("{e:#}")))
        }
        .boxed()
    })
}
