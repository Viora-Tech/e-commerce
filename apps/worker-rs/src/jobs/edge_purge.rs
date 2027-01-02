//! Cloudflare edge purge after a store's pages change: `startEdgePurge` (apps/worker/src/edge-purge.ts)
//! with `EdgePurgePlan` and the purge calls of packages/core/src/domains/edge-purge.ts.
//!
//! Not a queue job: a listener on `storefront_cache` plus a 1 s tick, inside the worker process.
//! Runs here only with `edge-purge` in `RUST_WORKER_JOBS` (the TS worker then does not start its
//! own) and, as in TS, only with both `CLOUDFLARE_CACHE_PURGE_TOKEN` and `CLOUDFLARE_ZONE_ID`.
//!
//! The purge request goes through `Sender` (the TS `fetch` option), so tests never call Cloudflare.
use crate::db::Cached;
use crate::store_changes::{Event, Kind};
use futures_util::future::BoxFuture;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// A write settles this long before its purge, so one save's several writes cost one purge.
pub const PURGE_QUIET_MS: i64 = 5_000;
/// Never later than this after the first unpurged write, even while writes keep coming.
pub const PURGE_MAX_WAIT_MS: i64 = 30_000;
/// At most one purge per store this often (Cloudflare rate-limits purges per zone).
pub const PURGE_MIN_GAP_MS: i64 = 30_000;
/// A soft write reaches the origin's cache only after its delay (storefront `SOFT_DELAY_MS`).
pub const PURGE_SOFT_DELAY_MS: i64 = 60_000;
/// Cloudflare's limit on hostnames in one purge call.
pub const PURGE_HOSTS_PER_CALL: usize = 30;
/// How often due purges are looked for.
const TICK_MS: u64 = 1_000;
/// After a storefront starts the zone is purged twice (new process serving; old container gone).
pub const START_PURGES_MS: [u64; 2] = [30_000, 120_000];

const API: &str = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS: u64 = 8_000;

#[derive(Clone, Copy, Debug)]
struct Pending {
    first: i64,
    last: i64,
    soft_ready: i64,
}

/// `EdgePurgePlan`: which stores are due a purge. Pure and clock-driven. Stores keep the order of
/// their first pending write (a JS Map's order).
#[derive(Default)]
pub struct Plan {
    pending: Vec<(String, Pending)>,
    last_purge: HashMap<String, i64>,
}

impl Plan {
    /// A committed write to one of the store's rendered tables.
    pub fn note(&mut self, store: &str, soft: bool, now: i64) {
        let idx = match self.pending.iter().position(|(s, _)| s == store) {
            Some(i) => i,
            None => {
                self.pending.push((store.to_string(), Pending { first: now, last: now, soft_ready: 0 }));
                self.pending.len() - 1
            }
        };
        let p = &mut self.pending[idx].1;
        p.last = now;
        if soft {
            p.soft_ready = p.soft_ready.max(now + PURGE_SOFT_DELAY_MS + PURGE_QUIET_MS);
        }
    }

    /// When the store's purge is due, or None with nothing pending.
    pub fn due_at(&self, store: &str) -> Option<i64> {
        let p = self.pending.iter().find(|(s, _)| s == store)?.1;
        let settled = (p.last + PURGE_QUIET_MS).min(p.first + PURGE_MAX_WAIT_MS);
        // No purge yet: -Infinity + gap in TS, so the gap never holds it back.
        let gap = self.last_purge.get(store).map(|t| t + PURGE_MIN_GAP_MS).unwrap_or(i64::MIN);
        Some(settled.max(gap).max(p.soft_ready))
    }

    /// The stores due by `now`, taken off the pending list and stamped as purged.
    pub fn take(&mut self, now: i64) -> Vec<String> {
        let due: Vec<String> = self.pending.iter().filter(|(s, _)| self.due_at(s).is_some_and(|at| at <= now)).map(|(s, _)| s.clone()).collect();
        for s in &due {
            self.pending.retain(|(p, _)| p != s);
            self.last_purge.insert(s.clone(), now);
        }
        due
    }

    pub fn size(&self) -> usize {
        self.pending.len()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    /// "Zone → Cache Purge" on the SaaS zone; nothing else. Only ever in the auth header.
    pub api_token: String,
    pub zone_id: String,
}

/// JS `String.prototype.trim` (white space, line ends and the BOM).
fn js_trim(s: &str) -> &str {
    crate::jobs::affiliates::js_trim(s)
}

/// `cloudflarePurgeConfigFrom`: None when either is missing (purging is then off).
pub fn config_from(token: Option<&str>, zone: Option<&str>) -> Option<Config> {
    let api_token = js_trim(token?).to_string();
    let zone_id = js_trim(zone?).to_string();
    (!api_token.is_empty() && !zone_id.is_empty()).then_some(Config { api_token, zone_id })
}

/// What the purge call answered: `Err(())` when Cloudflare could not be reached (a thrown fetch,
/// a redirect, the 8 s timeout), else the status and the body parsed as JSON (None when it is not).
pub type Answer = Result<(u16, Option<Json>), ()>;
/// POSTs `body` to `url` with `Authorization: Bearer <token>`. The real one is `http_send`.
pub type Sender = Arc<dyn Fn(String, String, Json) -> BoxFuture<'static, Answer> + std::marker::Send + Sync>;

/// `CloudflareError`'s message: the status is enough to act on; the body is never echoed.
#[derive(Debug, PartialEq)]
pub struct PurgeError(pub String);

impl std::fmt::Display for PurgeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

pub fn purge_url(config: &Config) -> String {
    format!("{API}/zones/{}/purge_cache", crate::jobs::indexnow::encode_uri_component(&config.zone_id))
}

async fn purge(config: &Config, body: Json, send: &Sender) -> Result<(), PurgeError> {
    let (status, answer) = send(purge_url(config), config.api_token.clone(), body).await.map_err(|_| PurgeError("Cloudflare cache purge could not be reached".into()))?;
    if !(200..300).contains(&status) {
        return Err(PurgeError(format!("Cloudflare cache purge answered {status}")));
    }
    if answer.as_ref().and_then(|a| a.get("success")) != Some(&Json::Bool(true)) {
        return Err(PurgeError("Cloudflare cache purge did not succeed".into()));
    }
    Ok(())
}

/// `purgeCloudflareHosts`: 30 to a call, lower-cased, de-duplicated; an empty list makes no call.
pub async fn purge_hosts(config: &Config, hosts: &[String], send: &Sender) -> Result<(), PurgeError> {
    let mut unique: Vec<String> = vec![];
    for h in hosts {
        let h = js_trim(h).to_lowercase();
        if !h.is_empty() && !unique.contains(&h) {
            unique.push(h);
        }
    }
    for chunk in unique.chunks(PURGE_HOSTS_PER_CALL) {
        purge(config, json!({ "hosts": chunk }), send).await?;
    }
    Ok(())
}

/// `purgeCloudflareZone`: only after the listener lost writes it can no longer name.
pub async fn purge_zone(config: &Config, send: &Sender) -> Result<(), PurgeError> {
    purge(config, json!({ "purge_everything": true }), send).await
}

/// The real request: JSON body, 8 s timeout, a redirect is an error (`redirect: 'error'`).
pub fn http_send() -> anyhow::Result<Sender> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::custom(|a| a.error("redirect refused")))
        .timeout(Duration::from_millis(TIMEOUT_MS))
        .build()?;
    Ok(Arc::new(move |url: String, token: String, body: Json| {
        let client = client.clone();
        async move {
            let res = client
                .post(url)
                .header("accept", "application/json")
                .header("authorization", format!("Bearer {token}"))
                .header("content-type", "application/json")
                .body(serde_json::to_string(&body).unwrap_or_default())
                .send()
                .await
                .map_err(|_| ())?;
            let status = res.status().as_u16();
            let answer = res.bytes().await.ok().and_then(|b| serde_json::from_slice::<Json>(&b).ok());
            Ok((status, answer))
        }
        .boxed()
    }))
}

/// The listener side of `startEdgePurge`: what each event does to the plan, and whether a zone
/// purge is asked for (the reconnect one now, or the two after a storefront start).
#[derive(Default)]
pub struct State {
    pub plan: Plan,
    lost: bool,
    start_pending: usize,
}

#[derive(Debug, PartialEq)]
pub enum ZonePurge {
    /// `purgeZone('listener reconnected')` now.
    Reconnected,
    /// `purgeZone('storefront started')` after each of `START_PURGES_MS`.
    Started,
}

impl State {
    pub fn event(&mut self, ev: &Event, now: i64) -> Option<ZonePurge> {
        match ev {
            // A sale (`stock`) is purged like an edit: the storefront lets no CDN keep an older copy.
            Event::Change(store, kind) => {
                self.plan.note(store, *kind == Kind::Soft, now);
                None
            }
            Event::Lost => {
                self.lost = true;
                None
            }
            Event::Live => {
                if !self.lost {
                    return None;
                }
                self.lost = false;
                Some(ZonePurge::Reconnected)
            }
            // A second start within the window (several processes, a restart) reuses the same purges.
            Event::StorefrontStart => {
                if self.start_pending > 0 {
                    return None;
                }
                self.start_pending = START_PURGES_MS.len();
                Some(ZonePurge::Started)
            }
        }
    }

    /// One of the start purges fired.
    pub fn start_purge_done(&mut self) {
        self.start_pending = self.start_pending.saturating_sub(1);
    }
}

fn now_ms() -> i64 {
    crate::bull::now_ms()
}

/// Every hostname that serves the store's pages (a redirect-only one too: purging it is free).
async fn store_hostnames(pool: &deadpool_postgres::Pool, store: &str) -> anyhow::Result<Vec<String>> {
    crate::db::with_store(pool, store, |tx| {
        async move {
            let rows = tx.q("select hostname from store_domain where status = 'active'", &[]).await?;
            Ok(rows.iter().map(|r| r.get::<_, String>(0)).collect())
        }
        .boxed()
    })
    .await
}

/// One tick: purge every store that is due; a failed one is noted again (retried after the gap).
pub async fn tick<F, Fut>(state: &Mutex<State>, config: &Config, send: &Sender, hostnames: F, now: impl Fn() -> i64) -> Vec<(String, Result<usize, String>)>
where
    F: Fn(String) -> Fut,
    Fut: std::future::Future<Output = anyhow::Result<Vec<String>>>,
{
    let due = state.lock().unwrap().plan.take(now());
    let mut out = vec![];
    for store in due {
        let r = match hostnames(store.clone()).await {
            Ok(hosts) => purge_hosts(config, &hosts, send).await.map(|_| hosts.len()).map_err(|e| e.0),
            Err(e) => Err(format!("{e:#}")),
        };
        match &r {
            Ok(n) => println!("worker-rs: edge cache purged store {store} hosts {n}"),
            Err(e) => {
                // Try again after the usual gap; the edge's TTL is the backstop meanwhile.
                state.lock().unwrap().plan.note(&store, false, now());
                eprintln!("worker-rs: edge cache purge failed store {store}: {e}");
            }
        }
        out.push((store, r));
    }
    out
}

fn spawn_zone_purge(config: Config, send: Sender, why: &'static str, after_ms: u64, state: Option<Arc<Mutex<State>>>) {
    tokio::spawn(async move {
        if after_ms > 0 {
            tokio::time::sleep(Duration::from_millis(after_ms)).await;
        }
        if let Some(s) = &state {
            s.lock().unwrap().start_purge_done();
        }
        match purge_zone(&config, &send).await {
            Ok(()) => println!("worker-rs: edge cache purged ({why})"),
            Err(e) => eprintln!("worker-rs: edge zone purge failed ({why}): {e}"),
        }
    });
}

/// The handle the shared listener feeds: each event goes through `State::event`.
pub fn listener(state: Arc<Mutex<State>>, config: Config, send: Sender) -> impl Fn(&Event) + std::marker::Send + Sync {
    move |ev: &Event| {
        let action = state.lock().unwrap().event(ev, now_ms());
        match action {
            Some(ZonePurge::Reconnected) => spawn_zone_purge(config.clone(), send.clone(), "listener reconnected", 0, None),
            Some(ZonePurge::Started) => {
                for ms in START_PURGES_MS {
                    spawn_zone_purge(config.clone(), send.clone(), "storefront started", ms, Some(state.clone()));
                }
            }
            None => {}
        }
    }
}

/// The 1 s tick loop, forever (a tick still running when the next is due skips it, like `busy`).
pub async fn run_ticks(pool: deadpool_postgres::Pool, state: Arc<Mutex<State>>, config: Config, send: Sender) {
    let mut every = tokio::time::interval(Duration::from_millis(TICK_MS));
    every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        every.tick().await;
        let pool = pool.clone();
        tick(&state, &config, &send, |s| { let pool = pool.clone(); async move { store_hostnames(&pool, &s).await } }, now_ms).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> Config {
        Config { api_token: "tok".into(), zone_id: "z".repeat(32) }
    }

    type Calls = Arc<Mutex<Vec<(String, String, Json)>>>;

    fn fake(answer: Answer) -> (Sender, Calls) {
        let calls: Calls = Arc::default();
        let c = calls.clone();
        let send: Sender = Arc::new(move |url, token, body| {
            c.lock().unwrap().push((url, token, body));
            let a = answer.clone();
            async move { a }.boxed()
        });
        (send, calls)
    }

    fn ok() -> Answer {
        Ok((200, Some(json!({ "success": true }))))
    }

    #[test]
    fn purges_once_the_writes_have_been_quiet() {
        let mut plan = Plan::default();
        plan.note("s1", false, 0);
        plan.note("s1", false, 1_000);
        assert!(plan.take(1_000 + PURGE_QUIET_MS - 1).is_empty());
        assert_eq!(plan.take(1_000 + PURGE_QUIET_MS), vec!["s1"]);
        assert_eq!(plan.size(), 0);
    }

    #[test]
    fn does_not_wait_forever_while_a_merchant_keeps_saving() {
        let mut plan = Plan::default();
        let mut t = 0;
        while t <= PURGE_MAX_WAIT_MS {
            plan.note("s1", false, t);
            t += 1_000;
        }
        assert_eq!(plan.take(PURGE_MAX_WAIT_MS), vec!["s1"]);
    }

    #[test]
    fn keeps_a_gap_between_two_purges_of_one_store() {
        let mut plan = Plan::default();
        plan.note("s1", false, 0);
        assert_eq!(plan.take(PURGE_QUIET_MS), vec!["s1"]);
        plan.note("s1", false, PURGE_QUIET_MS + 1);
        assert!(plan.take(PURGE_QUIET_MS * 3).is_empty());
        assert_eq!(plan.take(PURGE_QUIET_MS + PURGE_MIN_GAP_MS), vec!["s1"]);
    }

    #[test]
    fn waits_for_a_soft_write_to_reach_the_origin() {
        let mut plan = Plan::default();
        plan.note("s1", true, 0);
        assert!(plan.take(PURGE_MAX_WAIT_MS).is_empty());
        assert_eq!(plan.take(PURGE_SOFT_DELAY_MS + PURGE_QUIET_MS), vec!["s1"]);
    }

    #[test]
    fn times_each_store_on_its_own_in_first_write_order() {
        let mut plan = Plan::default();
        plan.note("s1", false, 0);
        plan.note("s2", false, 4_000);
        assert_eq!(plan.take(PURGE_QUIET_MS), vec!["s1"]);
        assert_eq!(plan.take(4_000 + PURGE_QUIET_MS), vec!["s2"]);
        plan.note("b", false, 100_000);
        plan.note("a", false, 100_000);
        plan.note("b", false, 100_001);
        assert_eq!(plan.take(200_000), vec!["b", "a"]);
    }

    #[tokio::test]
    async fn sends_hostnames_30_to_a_call_deduplicated_token_only_in_the_header() {
        let (send, calls) = fake(ok());
        let mut hosts: Vec<String> = (0..31).map(|i| format!("h{i}.example")).collect();
        hosts.push("H0.EXAMPLE".into());
        hosts.push("  ".into());
        purge_hosts(&config(), &hosts, &send).await.unwrap();
        let calls = calls.lock().unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0].0, format!("https://api.cloudflare.com/client/v4/zones/{}/purge_cache", "z".repeat(32)));
        assert!(!calls[0].0.contains("tok"));
        assert_eq!(calls[0].1, "tok");
        assert_eq!(calls[0].2["hosts"].as_array().unwrap().len(), 30);
        assert_eq!(calls[1].2, json!({ "hosts": ["h30.example"] }));
    }

    #[tokio::test]
    async fn makes_no_call_for_no_hostnames() {
        let (send, calls) = fake(ok());
        purge_hosts(&config(), &[], &send).await.unwrap();
        assert!(calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn fails_on_a_refused_unsuccessful_or_unreachable_purge_without_the_body() {
        let (refused, _) = fake(Ok((403, Some(json!({ "errors": ["tok"] })))));
        assert_eq!(purge_hosts(&config(), &["a.example".into()], &refused).await, Err(PurgeError("Cloudflare cache purge answered 403".into())));
        let (failed, calls) = fake(Ok((200, Some(json!({ "success": false })))));
        assert_eq!(purge_zone(&config(), &failed).await, Err(PurgeError("Cloudflare cache purge did not succeed".into())));
        assert_eq!(calls.lock().unwrap()[0].2, json!({ "purge_everything": true }));
        let (not_json, _) = fake(Ok((200, None)));
        assert!(purge_zone(&config(), &not_json).await.is_err());
        let (down, _) = fake(Err(()));
        assert_eq!(purge_zone(&config(), &down).await, Err(PurgeError("Cloudflare cache purge could not be reached".into())));
    }

    #[test]
    fn needs_both_the_purge_token_and_the_zone() {
        let zone = "z".repeat(32);
        assert_eq!(config_from(None, Some(&zone)), None);
        assert_eq!(config_from(Some(" tok "), Some(&zone)), Some(config()));
        assert_eq!(config_from(Some("  "), Some(&zone)), None);
    }

    #[test]
    fn listener_events_drive_the_plan_and_the_zone_purges() {
        let mut s = State::default();
        // First Live after start: nothing was lost, no zone purge.
        assert_eq!(s.event(&Event::Live, 0), None);
        assert_eq!(s.event(&Event::Change("s1".into(), Kind::Stock), 0), None);
        assert_eq!(s.plan.due_at("s1"), Some(PURGE_QUIET_MS));
        assert_eq!(s.event(&Event::Change("s2".into(), Kind::Soft), 0), None);
        assert_eq!(s.plan.due_at("s2"), Some(PURGE_SOFT_DELAY_MS + PURGE_QUIET_MS));
        // Lost twice (a failed reconnect), one zone purge once back.
        assert_eq!(s.event(&Event::Lost, 1), None);
        assert_eq!(s.event(&Event::Lost, 2), None);
        assert_eq!(s.event(&Event::Live, 3), Some(ZonePurge::Reconnected));
        assert_eq!(s.event(&Event::Live, 4), None);
        // Starts within the window share the two purges; a start after both fired gets new ones.
        assert_eq!(s.event(&Event::StorefrontStart, 5), Some(ZonePurge::Started));
        assert_eq!(s.event(&Event::StorefrontStart, 6), None);
        s.start_purge_done();
        assert_eq!(s.event(&Event::StorefrontStart, 7), None);
        s.start_purge_done();
        assert_eq!(s.event(&Event::StorefrontStart, 8), Some(ZonePurge::Started));
    }

    #[tokio::test]
    async fn a_tick_purges_due_stores_and_notes_a_failed_one_again() {
        let state = Mutex::new(State::default());
        {
            let mut s = state.lock().unwrap();
            s.plan.note("ok", false, 0);
            s.plan.note("down", false, 0);
            s.plan.note("later", false, 4_000);
        }
        let (send, calls) = fake(ok());
        let hosts = |s: String| async move {
            if s == "down" {
                anyhow::bail!("db down")
            }
            Ok(vec![format!("{s}.example"), format!("www.{s}.example")])
        };
        let out = tick(&state, &config(), &send, hosts, || PURGE_QUIET_MS).await;
        assert_eq!(out, vec![("ok".to_string(), Ok(2)), ("down".to_string(), Err("db down".into()))]);
        assert_eq!(calls.lock().unwrap().len(), 1);
        assert_eq!(calls.lock().unwrap()[0].2, json!({ "hosts": ["ok.example", "www.ok.example"] }));
        let s = state.lock().unwrap();
        // The failed store waits for the gap again; the other is still pending.
        assert_eq!(s.plan.due_at("down"), Some(PURGE_QUIET_MS + PURGE_MIN_GAP_MS));
        assert_eq!(s.plan.due_at("ok"), None);
        assert_eq!(s.plan.due_at("later"), Some(4_000 + PURGE_QUIET_MS));
    }
}
