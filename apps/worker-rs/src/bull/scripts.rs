//! BullMQ's Lua scripts with the exact KEYS/ARGV the Node client sends (`classes/scripts.js` of
//! bullmq 5.81.5). The script text is BullMQ's own (`lua/*.lua`), so the SHA is the one ioredis
//! loads too and both workers share Dragonfly's script cache.

use super::pack::{pack, P};
use super::{now_ms, Keys};
use redis::aio::MultiplexedConnection;
use redis::{Script, Value};
use std::sync::OnceLock;

macro_rules! lua {
    ($name:literal) => {
        include_str!(concat!("../../lua/", $name, ".lua"))
    };
}

pub struct Scripts {
    pub move_to_active: Script,
    pub move_to_finished: Script,
    pub move_to_delayed: Script,
    pub retry_job: Script,
    pub extend_lock: Script,
    pub move_stalled: Script,
    pub update_job_scheduler: Script,
    pub add_standard_job: Script,
    pub add_delayed_job: Script,
    pub add_prioritized_job: Script,
    pub add_job_scheduler: Script,
    pub remove_job_scheduler: Script,
}

pub fn scripts() -> &'static Scripts {
    static S: OnceLock<Scripts> = OnceLock::new();
    S.get_or_init(|| Scripts {
        move_to_active: Script::new(lua!("moveToActive")),
        move_to_finished: Script::new(lua!("moveToFinished")),
        move_to_delayed: Script::new(lua!("moveToDelayed")),
        retry_job: Script::new(lua!("retryJob")),
        extend_lock: Script::new(lua!("extendLock")),
        move_stalled: Script::new(lua!("moveStalledJobsToWait")),
        update_job_scheduler: Script::new(lua!("updateJobScheduler")),
        add_standard_job: Script::new(lua!("addStandardJob")),
        add_delayed_job: Script::new(lua!("addDelayedJob")),
        add_prioritized_job: Script::new(lua!("addPrioritizedJob")),
        add_job_scheduler: Script::new(lua!("addJobScheduler")),
        remove_job_scheduler: Script::new(lua!("removeJobScheduler")),
    })
}

/// One script argument: text, bytes (packed) or a number (sent as its decimal text, like ioredis).
pub enum A {
    S(String),
    B(Vec<u8>),
    I(i64),
}

impl redis::ToRedisArgs for A {
    fn write_redis_args<W>(&self, out: &mut W)
    where
        W: ?Sized + redis::RedisWrite,
    {
        match self {
            A::S(s) => out.write_arg(s.as_bytes()),
            A::B(b) => out.write_arg(b),
            A::I(i) => out.write_arg(i.to_string().as_bytes()),
        }
    }
}

pub async fn run(conn: &mut MultiplexedConnection, script: &Script, keys: &[String], args: Vec<A>) -> redis::RedisResult<Value> {
    let mut inv = script.prepare_invoke();
    for k in keys {
        inv.key(k);
    }
    for a in args {
        inv.arg(a);
    }
    inv.invoke_async(conn).await
}

/// The worker options the scripts read (`lockDuration`, `name`, keep-jobs defaults).
#[derive(Clone, Debug)]
pub struct LockOpts {
    pub lock_duration: i64,
    pub name: Option<String>,
}

fn opt_str(v: &Option<String>) -> P {
    v.as_ref().map(|s| P::s(s.clone())).unwrap_or(P::Nil)
}

/// `moveToActive`: the next job (its hash as flat array) or delays. Returns the raw reply.
pub async fn move_to_active(conn: &mut MultiplexedConnection, q: &Keys, token: &str, o: &LockOpts) -> redis::RedisResult<Value> {
    let keys = ["wait", "active", "prioritized", "events", "stalled", "limiter", "delayed", "paused", "meta", "pc", "marker"].map(|t| q.k(t));
    let opts = P::map(vec![("token", P::s(token)), ("lockDuration", P::n(o.lock_duration as f64)), ("limiter", P::Nil), ("name", opt_str(&o.name))]);
    run(conn, &scripts().move_to_active, &keys, vec![A::S(q.k("")), A::I(now_ms()), A::B(pack(&opts))]).await
}

fn finished_keys(q: &Keys, target: &str, job_id: &str) -> Vec<String> {
    let mut keys: Vec<String> = ["wait", "active", "prioritized", "events", "stalled", "limiter", "delayed", "paused", "meta", "pc"].iter().map(|t| q.k(t)).collect();
    keys.push(q.k(target));
    keys.push(q.k(job_id));
    keys.push(q.k(&format!("metrics:{target}")));
    keys.push(q.k("marker"));
    keys
}

pub struct Finish<'a> {
    pub job_id: &'a str,
    pub token: &'a str,
    /// "completed" or "failed".
    pub target: &'a str,
    /// The JSON return value, or the failed reason.
    pub value: String,
    pub keep_jobs: P,
    pub attempts: Option<f64>,
    pub fields: Option<Vec<(String, String)>>,
    pub lock: &'a LockOpts,
}

/// `moveToFinished` (complete or final fail) with `fetchNext = 0`.
pub async fn move_to_finished(conn: &mut MultiplexedConnection, q: &Keys, f: Finish<'_>) -> redis::RedisResult<Value> {
    let keys = finished_keys(q, f.target, f.job_id);
    let prop = if f.target == "completed" { "returnvalue" } else { "failedReason" };
    let opts = P::map(vec![
        ("token", P::s(f.token)),
        ("name", opt_str(&f.lock.name)),
        ("keepJobs", f.keep_jobs),
        ("limiter", P::Nil),
        ("lockDuration", P::n(f.lock.lock_duration as f64)),
        ("attempts", f.attempts.map(P::Num).unwrap_or(P::Nil)),
        ("maxMetricsSize", P::s("")),
        ("fpof", P::Bool(false)),
        ("cpof", P::Bool(false)),
        ("idof", P::Bool(false)),
        ("rdof", P::Bool(false)),
    ]);
    let fields = f.fields.map(flat).map(|p| A::B(pack(&p))).unwrap_or(A::S(String::new()));
    let args = vec![
        A::S(f.job_id.to_string()),
        A::I(now_ms()),
        A::S(prop.to_string()),
        A::S(f.value),
        A::S(f.target.to_string()),
        A::I(0),
        A::S(q.k("")),
        A::B(pack(&opts)),
        fields,
    ];
    run(conn, &scripts().move_to_finished, &keys, args).await
}

fn flat(fields: Vec<(String, String)>) -> P {
    P::Arr(fields.into_iter().flat_map(|(k, v)| [P::Str(k), P::Str(v)]).collect())
}

/// `moveToDelayed`, `fetchNext = 0`: a retry with backoff (attempt counted, fields updated), or
/// with `skip_attempt` a job a full store puts back (`job.moveToDelayed(ts, token)`: no fields,
/// sent as the empty string ioredis makes of `undefined`).
pub async fn move_to_delayed(conn: &mut MultiplexedConnection, q: &Keys, job_id: &str, token: &str, delay: i64, fields: Vec<(String, String)>, skip_attempt: bool) -> redis::RedisResult<Value> {
    let mut keys: Vec<String> = ["marker", "active", "prioritized", "delayed"].iter().map(|t| q.k(t)).collect();
    keys.push(q.k(job_id));
    keys.extend(["events", "meta", "stalled", "wait", "limiter", "paused", "pc"].iter().map(|t| q.k(t)));
    let args = vec![
        A::S(q.k("")),
        A::I(now_ms()),
        A::S(job_id.to_string()),
        A::S(token.to_string()),
        A::I(delay),
        A::S(if skip_attempt { "1" } else { "0" }.into()),
        if fields.is_empty() { A::S(String::new()) } else { A::B(pack(&flat(fields))) },
        A::I(0),
        A::S(String::new()),
    ];
    run(conn, &scripts().move_to_delayed, &keys, args).await
}

/// `retryJob`: back to wait at once (attempts left, no backoff).
pub async fn retry_job(conn: &mut MultiplexedConnection, q: &Keys, job_id: &str, token: &str, lifo: bool, fields: Vec<(String, String)>) -> redis::RedisResult<Value> {
    let mut keys: Vec<String> = ["active", "wait", "paused"].iter().map(|t| q.k(t)).collect();
    keys.push(q.k(job_id));
    keys.extend(["meta", "events", "delayed", "prioritized", "pc", "marker", "stalled"].iter().map(|t| q.k(t)));
    let args = vec![
        A::S(q.k("")),
        A::I(now_ms()),
        A::S(if lifo { "RPUSH" } else { "LPUSH" }.into()),
        A::S(job_id.to_string()),
        A::S(token.to_string()),
        A::B(pack(&flat(fields))),
    ];
    run(conn, &scripts().retry_job, &keys, args).await
}

pub async fn extend_lock(conn: &mut MultiplexedConnection, q: &Keys, job_id: &str, token: &str, duration: i64) -> redis::RedisResult<Value> {
    let keys = [format!("{}:lock", q.k(job_id)), q.k("stalled")];
    run(conn, &scripts().extend_lock, &keys, vec![A::S(token.into()), A::I(duration), A::S(job_id.into())]).await
}

pub async fn move_stalled(conn: &mut MultiplexedConnection, q: &Keys, max_stalled: i64, interval: i64) -> redis::RedisResult<Value> {
    let keys = ["stalled", "wait", "active", "stalled-check", "meta", "paused", "marker", "events", "repeat"].map(|t| q.k(t));
    run(conn, &scripts().move_stalled, &keys, vec![A::I(max_stalled), A::S(q.k("")), A::I(now_ms()), A::I(interval)]).await
}

/// `updateJobScheduler` (the worker's `updateJobSchedulerNextMillis`): adds the scheduler's next
/// iteration when the current one becomes active. `next_millis` is `None` for `every`
/// schedulers (the script computes it) and the cron time for `pattern` ones.
pub async fn update_job_scheduler(conn: &mut MultiplexedConnection, q: &Keys, scheduler_id: &str, next_millis: Option<i64>, template_data: &str, delayed_opts: &P, producer_id: &str) -> redis::RedisResult<Value> {
    let mut keys: Vec<String> = ["repeat", "delayed", "wait", "paused", "meta", "prioritized", "marker", "id", "events", "pc"].iter().map(|t| q.k(t)).collect();
    keys.push(q.k(producer_id));
    keys.push(q.k("active"));
    let args = vec![
        next_millis.map(A::I).unwrap_or(A::S(String::new())),
        A::S(scheduler_id.into()),
        A::S(template_data.into()),
        A::B(pack(delayed_opts)),
        A::I(now_ms()),
        A::S(q.k("")),
        A::S(producer_id.into()),
    ];
    run(conn, &scripts().update_job_scheduler, &keys, args).await
}

/// `addStandardJob` / `addDelayedJob` (a `Queue.add` from Rust: used by jobs that fan out, and by
/// tests). `opts_json` is the stored opts (BullMQ's `optsAsJSON`).
pub async fn add_job(conn: &mut MultiplexedConnection, q: &Keys, name: &str, data_json: &str, job_id: Option<&str>, delay: i64, priority: i64, opts: &P) -> redis::RedisResult<Value> {
    let ts = now_ms();
    // BullMQ packs this list: [prefix, customId, name, timestamp, parentKey,
    // parentDependenciesKey, parent, repeatJobKey, deduplicationKey].
    let list = P::Arr(vec![
        P::s(q.k("")),
        job_id.map(P::s).unwrap_or(P::s("")),
        P::s(name),
        P::n(ts as f64),
        P::Nil,
        P::Nil,
        P::Nil,
        P::Nil,
        P::Nil,
    ]);
    if priority > 0 && delay <= 0 {
        let keys = ["marker", "meta", "id", "prioritized", "delayed", "completed", "active", "events", "pc"].map(|t| q.k(t));
        return run(conn, &scripts().add_prioritized_job, &keys, vec![A::B(pack(&list)), A::S(data_json.into()), A::B(pack(opts))]).await;
    }
    if delay > 0 {
        let keys = ["marker", "meta", "id", "delayed", "completed", "events"].map(|t| q.k(t));
        run(conn, &scripts().add_delayed_job, &keys, vec![A::B(pack(&list)), A::S(data_json.into()), A::B(pack(opts))]).await
    } else {
        let keys = ["wait", "paused", "meta", "id", "completed", "delayed", "active", "events", "marker"].map(|t| q.k(t));
        run(conn, &scripts().add_standard_job, &keys, vec![A::B(pack(&list)), A::S(data_json.into()), A::B(pack(opts))]).await
    }
}

pub async fn remove_job_scheduler(conn: &mut MultiplexedConnection, q: &Keys, scheduler_id: &str) -> redis::RedisResult<Value> {
    let keys = ["repeat", "delayed", "events"].map(|t| q.k(t));
    run(conn, &scripts().remove_job_scheduler, &keys, vec![A::S(scheduler_id.into()), A::S(q.k(""))]).await
}

/// The bullmq version the Lua copies come from (`lua/manifest.json`).
pub const BULLMQ_VERSION: &str = "5.81.5";

/// What a Node `Queue` writes to the queue's meta hash when it is created (`metaValues`): a
/// producer in Rust does the same before its first add.
pub async fn set_queue_meta(conn: &mut MultiplexedConnection, q: &Keys) -> redis::RedisResult<()> {
    redis::cmd("HSET")
        .arg(q.k("meta"))
        .arg("opts.maxLenEvents")
        .arg(10000)
        .arg("version")
        .arg(format!("bullmq:{BULLMQ_VERSION}"))
        .query_async(conn)
        .await
}

#[cfg(test)]
mod tests {
    #[test]
    fn version_matches_lua_copies() {
        let manifest = include_str!("../../lua/manifest.json");
        assert!(manifest.contains(&format!("\"bullmq\": \"{}\"", super::BULLMQ_VERSION)));
    }
}
