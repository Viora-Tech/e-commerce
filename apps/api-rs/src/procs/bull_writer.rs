//! A small BullMQ producer: `Queue.add` from api-rs, writing exactly what the Node client writes
//! (bullmq 5.81.5, the version `packages/queue` uses). The Lua scripts are BullMQ's own
//! (`apps/api-rs/lua/*.lua`, copied from `apps/worker-rs/lua`), so the SHA is the one ioredis
//! loads and the KEYS/ARGV are the ones `classes/scripts.js` `addJob` sends. The MessagePack and
//! key rules are worker-rs's `src/bull/{pack,scripts}.rs`, cut down to what a producer needs.
//!
//! Redis is `BULL_REDIS_URL`, else `REDIS_URL` (the parity sweep points `BULL_REDIS_URL` at a db
//! of its own). The prefix is `bull`, as TS creates its queues with no prefix option. Like a TS
//! `Queue`, the queue's meta hash is written once per process, before its first add.
use std::collections::HashSet;
use std::time::Duration;
use tokio::sync::Mutex;

const PREFIX: &str = "bull";
const TIMEOUT: Duration = Duration::from_millis(2000);
/// The bullmq version the Lua copies come from (`apps/worker-rs/lua/manifest.json`).
const BULLMQ_VERSION: &str = "5.81.5";

/// A value to pack the way BullMQ's `msgpackr` Packr writes it (`useRecords: false`,
/// `encodeUndefinedAsNil: true`): a whole number in the 32-bit range is an integer, anything
/// else (a millisecond timestamp included) a float64. Map keys keep their order.
#[derive(Clone, Debug)]
pub(super) enum P {
    Nil,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<P>),
    Map(Vec<(String, P)>),
}

impl P {
    pub(super) fn s(v: impl Into<String>) -> P {
        P::Str(v.into())
    }
    pub(super) fn n(v: impl Into<f64>) -> P {
        P::Num(v.into())
    }
}

fn pack(v: &P) -> Vec<u8> {
    let mut out = Vec::with_capacity(64);
    write(&mut out, v);
    out
}

fn write(o: &mut Vec<u8>, v: &P) {
    match v {
        P::Nil => o.push(0xc0),
        P::Bool(b) => o.push(if *b { 0xc3 } else { 0xc2 }),
        P::Num(x) => write_num(o, *x),
        P::Str(s) => write_str(o, s),
        P::Arr(a) => {
            write_len(o, a.len(), 0x90, 0xdc, 0xdd);
            for x in a {
                write(o, x);
            }
        }
        P::Map(m) => {
            write_len(o, m.len(), 0x80, 0xde, 0xdf);
            for (k, x) in m {
                write_str(o, k);
                write(o, x);
            }
        }
    }
}

fn write_len(o: &mut Vec<u8>, n: usize, fix: u8, b16: u8, b32: u8) {
    if n < 16 {
        o.push(fix | n as u8);
    } else if n < 0x10000 {
        o.push(b16);
        o.extend_from_slice(&(n as u16).to_be_bytes());
    } else {
        o.push(b32);
        o.extend_from_slice(&(n as u32).to_be_bytes());
    }
}

fn write_num(o: &mut Vec<u8>, x: f64) {
    let is_int = x.fract() == 0.0 && x.is_finite();
    if is_int && (0.0..=4294967295.0).contains(&x) {
        let v = x as u64;
        if v < 0x80 {
            o.push(v as u8);
        } else if v < 0x100 {
            o.push(0xcc);
            o.push(v as u8);
        } else if v < 0x10000 {
            o.push(0xcd);
            o.extend_from_slice(&(v as u16).to_be_bytes());
        } else {
            o.push(0xce);
            o.extend_from_slice(&(v as u32).to_be_bytes());
        }
    } else if is_int && (-2147483648.0..0.0).contains(&x) {
        let v = x as i64;
        if v >= -0x20 {
            o.push((0x100 + v) as u8);
        } else if v >= -0x80 {
            o.push(0xd0);
            o.push((v + 0x100) as u8);
        } else if v >= -0x8000 {
            o.push(0xd1);
            o.extend_from_slice(&(v as i16).to_be_bytes());
        } else {
            o.push(0xd2);
            o.extend_from_slice(&(v as i32).to_be_bytes());
        }
    } else {
        o.push(0xcb);
        o.extend_from_slice(&x.to_be_bytes());
    }
}

fn write_str(o: &mut Vec<u8>, s: &str) {
    let b = s.as_bytes();
    let n = b.len();
    if n < 32 {
        o.push(0xa0 | n as u8);
    } else if n < 0x100 {
        o.push(0xd9);
        o.push(n as u8);
    } else if n < 0x10000 {
        o.push(0xda);
        o.extend_from_slice(&(n as u16).to_be_bytes());
    } else {
        o.push(0xdb);
        o.extend_from_slice(&(n as u32).to_be_bytes());
    }
    o.extend_from_slice(b);
}

fn url() -> Option<String> {
    std::env::var("BULL_REDIS_URL").ok().filter(|u| !u.is_empty()).or_else(|| std::env::var("REDIS_URL").ok().filter(|u| !u.is_empty()))
}

/// Whether a queue is configured at all. With none, a procedure that queues hands back (TS
/// always has its queues), and it does so before writing anything.
pub(super) fn configured() -> bool {
    url().is_some()
}

static CONN: Mutex<Option<::redis::aio::MultiplexedConnection>> = Mutex::const_new(None);
static META: Mutex<Option<HashSet<String>>> = Mutex::const_new(None);

async fn conn() -> Result<::redis::aio::MultiplexedConnection, String> {
    let mut slot = CONN.lock().await;
    if let Some(c) = slot.as_ref() {
        return Ok(c.clone());
    }
    let u = url().ok_or("no Redis configured")?;
    let client = ::redis::Client::open(u.as_str()).map_err(|e| e.to_string())?;
    let c = tokio::time::timeout(TIMEOUT, client.get_multiplexed_async_connection())
        .await
        .map_err(|_| "Redis connect timed out".to_string())?
        .map_err(|e| e.to_string())?;
    *slot = Some(c.clone());
    Ok(c)
}

fn key(queue: &str, t: &str) -> String {
    format!("{PREFIX}:{queue}:{t}")
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn scripts() -> &'static (::redis::Script, ::redis::Script) {
    static S: std::sync::OnceLock<(::redis::Script, ::redis::Script)> = std::sync::OnceLock::new();
    S.get_or_init(|| {
        (
            ::redis::Script::new(include_str!("../../lua/addStandardJob.lua")),
            ::redis::Script::new(include_str!("../../lua/addDelayedJob.lua")),
        )
    })
}

/// One `queue.add(name, data, opts)`. `data_json` is `JSON.stringify(data)` (the caller writes it
/// with TS's key order); `opts` are the job's opts as BullMQ stores them (`attempts: 0` first,
/// then the call's opts); `delay` > 0 adds it delayed.
pub(super) struct Job<'a> {
    pub queue: &'a str,
    pub name: &'a str,
    pub data_json: String,
    pub job_id: String,
    pub delay: i64,
    pub opts: Vec<(&'static str, P)>,
}

async fn add_inner(job: &Job<'_>) -> Result<(), String> {
    let mut c = conn().await?;
    {
        let mut seen = META.lock().await;
        let set = seen.get_or_insert_with(HashSet::new);
        if !set.contains(job.queue) {
            // What a Node `Queue` writes to its meta hash when it is created (`metaValues`).
            let _: () = tokio::time::timeout(
                TIMEOUT,
                ::redis::cmd("HSET")
                    .arg(key(job.queue, "meta"))
                    .arg("opts.maxLenEvents")
                    .arg(10000)
                    .arg("version")
                    .arg(format!("bullmq:{BULLMQ_VERSION}"))
                    .query_async(&mut c),
            )
            .await
            .map_err(|_| "Redis timed out".to_string())?
            .map_err(|e| e.to_string())?;
            set.insert(job.queue.to_string());
        }
    }
    // BullMQ packs this list: [prefix, customId, name, timestamp, parentKey,
    // parentDependenciesKey, parent, repeatJobKey, deduplicationKey].
    let list = P::Arr(vec![
        P::s(key(job.queue, "")),
        P::s(job.job_id.clone()),
        P::s(job.name),
        P::n(now_ms() as f64),
        P::Nil,
        P::Nil,
        P::Nil,
        P::Nil,
        P::Nil,
    ]);
    let opts = P::Map(job.opts.iter().map(|(k, v)| (k.to_string(), v.clone())).collect());
    let (standard, delayed) = scripts();
    let (script, keys): (&::redis::Script, Vec<&str>) = if job.delay > 0 {
        (delayed, vec!["marker", "meta", "id", "delayed", "completed", "events"])
    } else {
        (standard, vec!["wait", "paused", "meta", "id", "completed", "delayed", "active", "events", "marker"])
    };
    let mut inv = script.prepare_invoke();
    for k in keys {
        inv.key(key(job.queue, k));
    }
    inv.arg(pack(&list));
    inv.arg(job.data_json.as_bytes());
    inv.arg(pack(&opts));
    let out: ::redis::Value = tokio::time::timeout(TIMEOUT, inv.invoke_async(&mut c))
        .await
        .map_err(|_| "Redis timed out".to_string())?
        .map_err(|e| e.to_string())?;
    if let ::redis::Value::Int(n) = out {
        if n < 0 {
            return Err(format!("addJob refused ({n})"));
        }
    }
    Ok(())
}

/// Adds the job; like the TS helpers it never fails the caller: a lost job is logged (the
/// automations tick re-enqueues anything due it missed). A broken connection is dropped so the
/// next add reconnects.
pub(super) async fn add(job: Job<'_>) {
    if let Err(e) = add_inner(&job).await {
        *CONN.lock().await = None;
        eprintln!("[bull] add {} on {} failed: {e}", job.job_id, job.queue);
    }
}

/// `enqueueRunStep` (`core/src/automations/engine/jobs.ts`): job `run-<runId>-<nextAtMs>` on
/// `{automations}-step`, removed on completion, failures kept up to 1000, delayed only when
/// `next_at` is still ahead.
pub(super) async fn enqueue_run_step(store_id: &str, run_id: &str, next_at_ms: i64) {
    let job_id = format!("run-{run_id}-{next_at_ms}");
    let delay = next_at_ms - now_ms();
    let mut opts = vec![("attempts", P::n(0)), ("jobId", P::s(job_id.clone())), ("removeOnComplete", P::Bool(true)), ("removeOnFail", P::n(1000))];
    if delay > 0 {
        opts.push(("delay", P::n(delay as f64)));
    }
    let data_json = serde_json::json!({ "storeId": store_id, "runId": run_id }).to_string();
    add(Job { queue: "{automations}-step", name: "step", data_json, job_id, delay: delay.max(0), opts }).await;
}

/// A job to add once the call's transaction has committed (TS `context.afterCommit`): a worker
/// that picks it up at once must find the saved rows.
pub struct OwnedJob {
    pub(super) queue: &'static str,
    pub(super) name: &'static str,
    pub(super) data_json: String,
    pub(super) job_id: String,
    pub(super) delay: i64,
    pub(super) opts: Vec<(&'static str, P)>,
}

tokio::task_local! {
    static AFTER_COMMIT: std::cell::RefCell<Vec<OwnedJob>>;
}

/// Holds `job` until the call commits (main.rs `run` adds it then; a rolled back call drops it).
pub(super) fn after_commit(job: OwnedJob) {
    let mut job = Some(job);
    if AFTER_COMMIT.try_with(|a| a.borrow_mut().extend(job.take())).is_err() {
        if let Some(j) = job {
            eprintln!("[bull] {} queued outside a call; added now", j.job_id);
            tokio::spawn(flush_after_commit(vec![j]));
        }
    }
}

/// Runs one call with room for after-commit jobs; returns its answer and the jobs it left.
pub async fn run_with_after_commit<F: std::future::Future>(f: F) -> (F::Output, Vec<OwnedJob>) {
    AFTER_COMMIT
        .scope(std::cell::RefCell::new(Vec::new()), async {
            let out = f.await;
            (out, AFTER_COMMIT.with(|a| a.take()))
        })
        .await
}

/// Adds the jobs a committed call left, in order.
pub async fn flush_after_commit(jobs: Vec<OwnedJob>) {
    for j in jobs {
        if j.queue == super::inbox_pub::QUEUE {
            super::inbox_pub::publish(&j.job_id, &j.data_json).await;
            continue;
        }
        add(Job { queue: j.queue, name: j.name, data_json: j.data_json, job_id: j.job_id, delay: j.delay, opts: j.opts }).await;
    }
}
