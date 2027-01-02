//! The consumer loop, following bullmq's `Worker` (5.81.5): take a job with `moveToActive`,
//! keep its lock alive (`extendLock` every lockDuration / 2), run it, then `moveToFinished`
//! (completed / failed) or, with attempts left, `moveToDelayed` (backoff) / `retryJob`. While the
//! queue is empty it blocks on the queue's marker (`BZPOPMIN`), like the Node worker, so a new or
//! due job wakes it. A stalled-job check runs every `stalled_interval`.
//!
//! Differences from the Node worker, on purpose and harmless to the lifecycle: it never fetches
//! the next job inside `moveToFinished` (`fetchNext = 0`, what Node does while closing), and it
//! has no rate limiter or sandboxed processors (no Koomerce queue uses them).
//!
//! Per-store fairness (`WorkerOpts::fair`, see `fair.rs`) runs here rather than in a processor
//! wrapper, because putting a job back needs its lock token.

use super::fair::{self, FairOpts};
use super::job::{next_job, Job};
use super::pack::P;
use super::scripts::{self, Finish, LockOpts};
use super::{cron, now_ms, Keys};
use futures_util::future::BoxFuture;
use redis::aio::MultiplexedConnection;
use serde_json::{Map, Value as Json};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{watch, Semaphore};

/// How a job ends badly. `Unrecoverable` skips the remaining attempts (BullMQ `UnrecoverableError`).
#[derive(Debug)]
pub enum JobError {
    Fail(String),
    Unrecoverable(String),
}

impl<E: std::fmt::Display> From<E> for JobError {
    fn from(e: E) -> Self {
        JobError::Fail(e.to_string())
    }
}

pub type Processor = Arc<dyn Fn(Job) -> BoxFuture<'static, Result<Json, JobError>> + Send + Sync>;

/// BullMQ's `worker.on('failed', (job, error) => ...)`: called after every failed attempt (retried
/// or not) with the job, its `attemptsMade` after this failure (BullMQ counts the attempt before it
/// emits), and the error message. Runs in its own task, as a Node listener runs beside the worker.
#[derive(Clone)]
pub struct FailHook(pub Arc<dyn Fn(Job, i64, String) -> BoxFuture<'static, ()> + Send + Sync>);

impl std::fmt::Debug for FailHook {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("FailHook")
    }
}

#[derive(Clone, Debug)]
pub struct WorkerOpts {
    pub concurrency: usize,
    pub lock_duration: i64,
    pub stalled_interval: i64,
    pub max_stalled_count: i64,
    pub drain_delay_secs: f64,
    /// The worker's `removeOnComplete` / `removeOnFail` (`KEEP_FINISHED` in packages/queue).
    pub keep_completed: P,
    pub keep_failed: P,
    pub name: Option<String>,
    /// Per-store fairness (`fairProcessor`); None runs every job without a slot.
    pub fair: Option<FairOpts>,
    /// `worker.on('failed')`; None for queues whose TS worker only logs (the log is printed anyway).
    pub on_failed: Option<FailHook>,
}

impl Default for WorkerOpts {
    fn default() -> Self {
        WorkerOpts {
            concurrency: 1,
            lock_duration: 30_000,
            stalled_interval: 30_000,
            max_stalled_count: 1,
            drain_delay_secs: 5.0,
            // KEEP_FINISHED: { removeOnComplete: { count: 100, age: 1 day }, removeOnFail: { count: 1000, age: 14 days } }
            keep_completed: P::map(vec![("count", P::n(100)), ("age", P::n(86_400))]),
            keep_failed: P::map(vec![("count", P::n(1000)), ("age", P::n(14 * 86_400))]),
            name: None,
            fair: None,
            on_failed: None,
        }
    }
}

pub struct Worker {
    pub keys: Keys,
    pub opts: WorkerOpts,
    conn: MultiplexedConnection,
    blocking: MultiplexedConnection,
    processor: Processor,
    id: String,
    seq: AtomicU64,
}

impl Worker {
    pub async fn new(client: &redis::Client, prefix: &str, queue: &str, opts: WorkerOpts, processor: Processor) -> redis::RedisResult<Arc<Self>> {
        let conn = client.get_multiplexed_async_connection().await?;
        // Its own connection for BZPOPMIN, like Node's blocking connection; a block is at most
        // 10 s, so a 30 s reply timeout only trips on a dead connection.
        let cfg = redis::AsyncConnectionConfig::new().set_response_timeout(Duration::from_secs(30));
        let blocking = client.get_multiplexed_async_connection_with_config(&cfg).await?;
        Ok(Arc::new(Worker {
            keys: Keys::new(prefix, queue),
            opts,
            conn,
            blocking,
            processor,
            id: uuid::Uuid::new_v4().to_string(),
            seq: AtomicU64::new(0),
        }))
    }

    fn lock(&self) -> LockOpts {
        LockOpts { lock_duration: self.opts.lock_duration, name: self.opts.name.clone() }
    }

    /// Runs until `stop` turns true, then waits for running jobs to finish.
    pub async fn run(self: Arc<Self>, mut stop: watch::Receiver<bool>) {
        let slots = Arc::new(Semaphore::new(self.opts.concurrency));
        let stalled = tokio::spawn(self.clone().stalled_loop(stop.clone()));
        let mut block_until: i64 = 0;
        loop {
            if *stop.borrow() {
                break;
            }
            let permit = tokio::select! {
                p = slots.clone().acquire_owned() => p.expect("semaphore"),
                _ = stop.changed() => break,
            };
            let token = format!("{}:{}", self.id, self.seq.fetch_add(1, Ordering::Relaxed));
            let mut conn = self.conn.clone();
            let next = match scripts::move_to_active(&mut conn, &self.keys, &token, &self.lock()).await {
                Ok(raw) => next_job(&raw),
                Err(e) => {
                    eprintln!("worker-rs: {} moveToActive failed: {e}", self.keys.name);
                    drop(permit);
                    tokio::time::sleep(Duration::from_secs(5)).await;
                    continue;
                }
            };
            match next.job {
                Some(job) => {
                    block_until = 0;
                    self.continue_scheduler(&job).await;
                    let me = self.clone();
                    tokio::spawn(async move {
                        me.process(job, token).await;
                        drop(permit);
                    });
                }
                None => {
                    drop(permit);
                    if next.delay_until > 0 {
                        block_until = next.delay_until;
                    }
                    let timeout = self.block_timeout(block_until);
                    if timeout > 0.0 {
                        let mut b = self.blocking.clone();
                        let marker = self.keys.k("marker");
                        let mut cmd = redis::cmd("BZPOPMIN");
                        cmd.arg(&marker).arg(format!("{timeout:.3}"));
                        let res: redis::RedisResult<redis::Value> = tokio::select! {
                            r = cmd.query_async(&mut b) => r,
                            _ = stop.changed() => break,
                        };
                        match res {
                            Ok(redis::Value::Array(v)) if v.len() == 3 => {
                                let score = super::job::int(&v[2]);
                                block_until = score;
                            }
                            Ok(_) => block_until = 0,
                            Err(e) => {
                                eprintln!("worker-rs: {} marker wait failed: {e}", self.keys.name);
                                tokio::time::sleep(Duration::from_secs(1)).await;
                            }
                        }
                    } else {
                        block_until = 0;
                    }
                }
            }
        }
        stalled.abort();
        // Let running jobs finish (Node's `close()` waits for them too).
        let _ = slots.acquire_many(self.opts.concurrency as u32).await;
    }

    /// Seconds to block on the marker: until the next delayed job (at most 10 s), else drainDelay.
    fn block_timeout(&self, block_until: i64) -> f64 {
        if block_until > 0 {
            let d = block_until - now_ms();
            if d <= 0 {
                0.0
            } else if d < 1 {
                0.001
            } else {
                (d as f64 / 1000.0).min(10.0)
            }
        } else {
            self.opts.drain_delay_secs.max(0.001)
        }
    }

    async fn stalled_loop(self: Arc<Self>, stop: watch::Receiver<bool>) {
        loop {
            if *stop.borrow() {
                return;
            }
            let mut conn = self.conn.clone();
            if let Err(e) = scripts::move_stalled(&mut conn, &self.keys, self.opts.max_stalled_count, self.opts.stalled_interval).await {
                eprintln!("worker-rs: {} stalled check failed: {e}", self.keys.name);
            }
            tokio::time::sleep(Duration::from_millis(self.opts.stalled_interval as u64)).await;
        }
    }

    async fn process(self: Arc<Self>, job: Job, token: String) {
        // Stalled too often (`defa`): fail it for good without running it, like Node's
        // `getUnrecoverableErrorMessage` -> `handleFailed(new UnrecoverableError(..))`.
        if let Some(msg) = job.deferred_failure.clone() {
            eprintln!("{} {} {} failed: {msg}", self.keys.name, job.name, job.id);
            let mut conn = self.conn.clone();
            if let Err(e) = self.fail(&mut conn, &job, &token, msg.clone(), true).await {
                eprintln!("worker-rs: {} could not finish job {}: {e}", self.keys.name, job.id);
            }
            self.failed(&job, msg);
            return;
        }
        // Per-store fairness: a slot for the job's store, or back to delayed for a short wait
        // (no attempt used). Jobs without a `storeId` (platform sweeps) run without one.
        let mut slot: Option<(String, String, tokio::task::JoinHandle<()>)> = None;
        if let (Some(f), Some(store)) = (&self.opts.fair, job.store_id().filter(|s| !s.is_empty())) {
            let key = fair::key(&self.keys.name, store);
            // Unique per attempt: a retried job never shares a slot with its own dead attempt.
            let holder = format!("{}:{}", job.id, token);
            let mut conn = self.conn.clone();
            match fair::acquire(&mut conn, &key, &holder, f.cap(), f.lease_ms, now_ms()).await {
                Ok(true) => {
                    let (me, k, h, lease) = (self.clone(), key.clone(), holder.clone(), f.lease_ms);
                    let every = Duration::from_millis(f.renew_every_ms() as u64);
                    let renew = tokio::spawn(async move {
                        loop {
                            tokio::time::sleep(every).await;
                            let mut c = me.conn.clone();
                            let _ = fair::renew(&mut c, &k, &h, lease, now_ms()).await;
                        }
                    });
                    slot = Some((key, holder, renew));
                }
                Ok(false) => {
                    let wait = f.backoff_ms();
                    if let Err(e) = scripts::move_to_delayed(&mut conn, &self.keys, &job.id, &token, wait, vec![], true).await {
                        eprintln!("worker-rs: {} could not defer job {}: {e}", self.keys.name, job.id);
                    }
                    return;
                }
                Err(e) => {
                    // TS: the error escapes the processor, so the job fails (an attempt used).
                    eprintln!("{} {} {} failed: {e}", self.keys.name, job.name, job.id);
                    if let Err(e) = self.fail(&mut conn, &job, &token, e.to_string(), false).await {
                        eprintln!("worker-rs: {} could not finish job {}: {e}", self.keys.name, job.id);
                    }
                    self.failed(&job, e.to_string());
                    return;
                }
            }
        }
        // Lock renewal while the job runs.
        let renew = {
            let me = self.clone();
            let (id, tok) = (job.id.clone(), token.clone());
            tokio::spawn(async move {
                let every = Duration::from_millis((me.opts.lock_duration / 2).max(1) as u64);
                loop {
                    tokio::time::sleep(every).await;
                    let mut c = me.conn.clone();
                    match scripts::extend_lock(&mut c, &me.keys, &id, &tok, me.opts.lock_duration).await {
                        Ok(v) if super::job::int(&v) == 0 => eprintln!("worker-rs: {} lost the lock of job {id}", me.keys.name),
                        Err(e) => eprintln!("worker-rs: {} could not renew job {id}: {e}", me.keys.name),
                        _ => {}
                    }
                }
            })
        };
        let started = std::time::Instant::now();
        let fut = (self.processor)(job.clone());
        let result = match tokio::spawn(fut).await {
            Ok(r) => r,
            Err(e) => Err(JobError::Fail(format!("job panicked: {e}"))),
        };
        renew.abort();
        let ms = started.elapsed().as_millis();
        let mut conn = self.conn.clone();
        // `finally`: the slot goes back before the job is finished, as in TS.
        if let Some((key, holder, renew)) = slot {
            renew.abort();
            let _ = fair::release(&mut conn, &key, &holder).await;
        }
        let out = match result {
            Ok(value) => {
                println!("{} {} {} completed {ms}ms", self.keys.name, job.name, job.id);
                let keep = keep_jobs(job.opts.get("removeOnComplete"), &self.opts.keep_completed);
                // A JS processor that returns nothing stores "null" too (checked by tools/e2e.ts).
                let value = serde_json::to_string(&value).unwrap_or_else(|_| "null".into());
                scripts::move_to_finished(&mut conn, &self.keys, Finish { job_id: &job.id, token: &token, target: "completed", value, keep_jobs: keep, attempts: job.attempts(), fields: None, lock: &self.lock() }).await
            }
            Err(err) => {
                let (msg, unrecoverable) = match err {
                    JobError::Fail(m) => (m, false),
                    JobError::Unrecoverable(m) => (m, true),
                };
                eprintln!("{} {} {} failed {ms}ms: {msg}", self.keys.name, job.name, job.id);
                let out = self.fail(&mut conn, &job, &token, msg.clone(), unrecoverable).await;
                self.failed(&job, msg);
                out
            }
        };
        if let Err(e) = out {
            eprintln!("worker-rs: {} could not finish job {}: {e}", self.keys.name, job.id);
        }
    }

    /// Emits `failed` to the queue's hook, if any (BullMQ's attemptsMade is one higher by then).
    fn failed(&self, job: &Job, msg: String) {
        if let Some(FailHook(hook)) = &self.opts.on_failed {
            tokio::spawn(hook(job.clone(), job.attempts_made + 1, msg));
        }
    }

    async fn fail(&self, conn: &mut MultiplexedConnection, job: &Job, token: &str, msg: String, unrecoverable: bool) -> redis::RedisResult<redis::Value> {
        let mut stack = job.stacktrace.clone();
        stack.push(format!("Error: {msg}\n    at worker-rs ({}:{})", self.keys.name, job.name));
        if let Some(limit) = job.opts.get("stackTraceLimit").and_then(|v| v.as_u64()) {
            if limit == 0 {
                stack.clear();
            } else if stack.len() > limit as usize {
                stack = stack.split_off(stack.len() - limit as usize);
            }
        }
        let fields = vec![("failedReason".to_string(), msg.clone()), ("stacktrace".to_string(), serde_json::to_string(&stack).unwrap_or_default())];
        let attempts = job.attempts().unwrap_or(0.0);
        if !unrecoverable && ((job.attempts_made + 1) as f64) < attempts {
            let delay = backoff_delay(job.opts.get("backoff"), job.attempts_made + 1);
            if delay > 0 {
                return scripts::move_to_delayed(conn, &self.keys, &job.id, token, delay, fields, false).await;
            }
            let lifo = job.opts.get("lifo").and_then(|v| v.as_bool()).unwrap_or(false);
            return scripts::retry_job(conn, &self.keys, &job.id, token, lifo, fields).await;
        }
        let keep = keep_jobs(job.opts.get("removeOnFail"), &self.opts.keep_failed);
        scripts::move_to_finished(conn, &self.keys, Finish { job_id: &job.id, token, target: "failed", value: msg, keep_jobs: keep, attempts: job.attempts(), fields: Some(fields), lock: &self.lock() }).await
    }

    /// Job schedulers: when an iteration becomes active the worker adds the next one
    /// (`JobScheduler.upsertJobScheduler(..., { override: false, producerId: job.id })`).
    async fn continue_scheduler(&self, job: &Job) {
        let Some(key) = job.repeat_job_key.as_deref() else { return };
        if key.split(':').count() >= 5 {
            eprintln!("worker-rs: {} job {} is a legacy repeatable job; not supported", self.keys.name, job.id);
            return;
        }
        let Some(Json::Object(repeat)) = job.opts.get("repeat") else { return };
        let every = repeat.get("every").and_then(|v| v.as_f64());
        let pattern = repeat.get("pattern").and_then(|v| v.as_str());
        let count = repeat.get("count").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let iteration = if count != 0.0 { count + 1.0 } else { 1.0 };
        if let Some(limit) = repeat.get("limit").and_then(|v| v.as_f64()) {
            if iteration > limit {
                return;
            }
        }
        let mut now = now_ms();
        let end_date = repeat.get("endDate").and_then(date_ms);
        if let Some(end) = end_date {
            if now > end {
                return;
            }
        }
        let prev = job.opts.get("prevMillis").and_then(|v| v.as_f64()).unwrap_or(0.0) as i64;
        if prev > now {
            now = prev;
        }
        let start_date = repeat.get("startDate").and_then(date_ms);
        let mut next: Option<i64> = None;
        if let Some(p) = pattern {
            let after = start_date.filter(|s| *s > now).unwrap_or(now);
            let tz = repeat.get("tz").and_then(|v| v.as_str());
            match cron::next_millis(p, tz, after) {
                Ok(n) => next = Some(n.max(now)),
                Err(e) => {
                    eprintln!("worker-rs: {} scheduler {key}: bad pattern {p}: {e}", self.keys.name);
                    return;
                }
            }
        }
        if next.is_none() && every.is_none() {
            return;
        }
        let offset = repeat.get("offset").and_then(|v| v.as_f64()).filter(|o| *o != 0.0);
        let new_offset = if every.is_some() { offset } else { None };
        // mergedOpts (getNextJobOpts) in its stored, JSON-encoded form.
        let mut merged: Map<String, Json> = job.opts.clone();
        // Node's Job constructor: `{ attempts: 0, ...opts }` without `repeatJobKey`.
        if !merged.contains_key("attempts") {
            merged.insert("attempts".into(), Json::from(0));
        }
        let mut rep = repeat.clone();
        rep.remove("immediately");
        rep.insert("offset".into(), new_offset.map(Json::from).unwrap_or(Json::Null));
        rep.insert("count".into(), Json::from(iteration));
        rep.insert("startDate".into(), start_date.map(Json::from).unwrap_or(Json::Null));
        rep.insert("endDate".into(), end_date.map(Json::from).unwrap_or(Json::Null));
        merged.insert("repeat".into(), Json::Object(rep));
        let next_text = next.map(|n| n.to_string()).unwrap_or_else(|| "undefined".into());
        merged.insert("jobId".into(), Json::from(format!("repeat:{key}:{next_text}")));
        // `delay` and `jobId` are overwritten by the script; `delay` is NaN for `every` in Node.
        let delay = next.map(|n| (n + new_offset.unwrap_or(0.0) as i64 - now).max(0));
        merged.insert("timestamp".into(), Json::from(now));
        match next {
            Some(n) => merged.insert("prevMillis".into(), Json::from(n)),
            None => merged.remove("prevMillis"),
        };
        merged.insert("repeatJobKey".into(), Json::from(key));
        let mut packed = P::from_json(&Json::Object(merged));
        if let P::Map(m) = &mut packed {
            m.push(("delay".into(), delay.map(|d| P::n(d as f64)).unwrap_or(P::Num(f64::NAN))));
        }
        let data = serde_json::to_string(&job.data).unwrap_or_else(|_| "{}".into());
        let mut conn = self.conn.clone();
        if let Err(e) = scripts::update_job_scheduler(&mut conn, &self.keys, key, next, &data, &packed, &job.id).await {
            eprintln!("worker-rs: {} could not add the next run of {key}: {e}", self.keys.name);
        }
    }
}

fn date_ms(v: &Json) -> Option<i64> {
    match v {
        Json::Number(n) => n.as_f64().map(|f| f as i64),
        Json::String(s) => chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| d.timestamp_millis()),
        _ => None,
    }
}

/// BullMQ `getKeepJobs`: the job's own `removeOnComplete`/`removeOnFail`, else the worker's.
pub fn keep_jobs(own: Option<&Json>, worker: &P) -> P {
    match own {
        None | Some(Json::Null) => worker.clone(),
        Some(Json::Bool(b)) => P::map(vec![("count", P::n(if *b { 0 } else { -1 }))]),
        Some(Json::Number(n)) => P::map(vec![("count", P::n(n.as_f64().unwrap_or(0.0)))]),
        Some(o @ Json::Object(_)) => P::from_json(o),
        Some(_) => worker.clone(),
    }
}

/// BullMQ `Backoffs`: a number is a fixed delay; `{ type: 'fixed'|'exponential', delay, jitter }`.
pub fn backoff_delay(backoff: Option<&Json>, attempts_made: i64) -> i64 {
    let (kind, delay, jitter) = match backoff {
        Some(Json::Number(n)) => ("fixed".to_string(), n.as_f64().unwrap_or(0.0), 0.0),
        Some(Json::Object(o)) => (
            o.get("type").and_then(|v| v.as_str()).unwrap_or("fixed").to_string(),
            o.get("delay").and_then(|v| v.as_f64()).unwrap_or(0.0),
            o.get("jitter").and_then(|v| v.as_f64()).unwrap_or(0.0),
        ),
        _ => return 0,
    };
    let rand = || (uuid::Uuid::new_v4().as_u128() % 1_000_000) as f64 / 1_000_000.0;
    match kind.as_str() {
        "exponential" => {
            let max = (2f64.powi((attempts_made - 1) as i32) * delay).round();
            if jitter > 0.0 {
                (rand() * max * jitter + max * (1.0 - jitter)).floor() as i64
            } else {
                max as i64
            }
        }
        _ => {
            if jitter > 0.0 {
                (rand() * delay * jitter + delay * (1.0 - jitter)).floor() as i64
            } else {
                delay as i64
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn backoff_like_bullmq() {
        assert_eq!(backoff_delay(Some(&json!(1000)), 1), 1000);
        assert_eq!(backoff_delay(Some(&json!({"type":"exponential","delay":1000})), 1), 1000);
        assert_eq!(backoff_delay(Some(&json!({"type":"exponential","delay":1000})), 3), 4000);
        assert_eq!(backoff_delay(None, 2), 0);
    }

    #[test]
    fn keep_jobs_like_bullmq() {
        let w = WorkerOpts::default().keep_completed;
        assert_eq!(keep_jobs(None, &w), w);
        assert_eq!(keep_jobs(Some(&json!(true)), &w), P::map(vec![("count", P::n(0))]));
        assert_eq!(keep_jobs(Some(&json!(5)), &w), P::map(vec![("count", P::n(5))]));
    }
}
