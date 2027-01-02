//! A BullMQ-compatible consumer: the same keys, the same Lua scripts (copied from the installed
//! bullmq by `tools/extract-lua.ts`, see `lua/manifest.json`) and the same arguments the Node
//! `Worker` passes, so a job added by any TS `Queue` runs here with BullMQ's lifecycle: wait ->
//! active (lock + renewals) -> completed / failed, retries with fixed or exponential backoff,
//! delayed jobs, stalled-job recovery, job schedulers (`every` and cron `pattern`) and per-store
//! fairness (`fair.rs`, packages/queue `fairProcessor`).

pub mod cron;
pub mod fair;
pub mod job;
pub mod pack;
pub mod scripts;
pub mod worker;

pub use job::Job;
pub use worker::{FailHook, JobError, Processor, Worker, WorkerOpts};

/// The keys of one queue, like BullMQ's `QueueKeys` (`bull:<name>:<type>`).
#[derive(Clone, Debug)]
pub struct Keys {
    pub prefix: String,
    pub name: String,
}

impl Keys {
    pub fn new(prefix: &str, name: &str) -> Self {
        Keys { prefix: prefix.to_string(), name: name.to_string() }
    }
    /// `bull:<name>:<t>`; `k("")` is the job-key prefix (`bull:<name>:`).
    pub fn k(&self, t: &str) -> String {
        format!("{}:{}:{}", self.prefix, self.name, t)
    }
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
