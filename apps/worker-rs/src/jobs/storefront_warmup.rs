//! Storefront warm-up after a deploy: `startStorefrontWarmup` (apps/worker/src/storefront-warmup.ts).
//! When a storefront process announces its start on `storefront_cache`, every live store's front
//! pages are loaded once, one after another, so the first shoppers do not pay for cold code.
//!
//! Not a queue job: a listener inside the worker process. Runs here only with `storefront-warmup`
//! in `RUST_WORKER_JOBS` (the TS worker then does not start its own) and, as in TS, only with
//! `NODE_ENV=production` (a dev worker must not load the live stores). Pages are loaded through
//! `Fetch` (the TS `fetcher` argument), so tests never load a page.
use crate::db::Cached;
use crate::store_changes::Event;
use futures_util::future::BoxFuture;
use futures_util::FutureExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// The new process announces itself while it boots; give it time to start listening.
pub const START_DELAY_MS: u64 = 15_000;
/// One page render; a cold one has taken 12 s.
const PAGE_TIMEOUT_MS: u64 = 30_000;
/// The pages a shopper most often lands on, in order. Home twice: a new process keeps nothing of
/// a store's first page.
const WARM_PATHS: [&str; 3] = ["/", "/collections/all", "/"];

/// Loads one URL and reads its body: `Ok(true)` for a 2xx answer, `Ok(false)` for any other,
/// `Err(())` when it failed (unreachable, timeout, body cut off).
pub type Fetch = Arc<dyn Fn(String) -> BoxFuture<'static, Result<bool, ()>> + Send + Sync>;

/// `warmupUrls`: the URLs to load, store by store. A query string skips any edge copy.
pub fn warmup_urls(hosts: &[String], stamp: i64) -> Vec<String> {
    hosts.iter().flat_map(|h| WARM_PATHS.iter().map(move |p| format!("https://{h}{p}?warmup={stamp}"))).collect()
}

#[derive(Debug, PartialEq)]
pub struct Warmed {
    pub ok: usize,
    pub failed: usize,
    pub ms: u128,
}

/// `warmPages`: every URL one after another (never in parallel: a cold 2-CPU server would only slow down).
pub async fn warm_pages(urls: &[String], fetch: &Fetch) -> Warmed {
    let started = Instant::now();
    let (mut ok, mut failed) = (0, 0);
    for url in urls {
        match fetch(url.clone()).await {
            Ok(true) => ok += 1,
            _ => failed += 1,
        }
    }
    Warmed { ok, failed, ms: started.elapsed().as_millis() }
}

/// The real loader: `user-agent: KoomerceWarmup/1.0`, `accept: text/html`, 30 s per page,
/// redirects followed (fetch's default).
pub fn http_fetch() -> anyhow::Result<Fetch> {
    let client = reqwest::Client::builder().timeout(Duration::from_millis(PAGE_TIMEOUT_MS)).build()?;
    let agent = format!("{}Warmup/1.0", crate::jobs::BRAND_NAME);
    Ok(Arc::new(move |url: String| {
        let (client, agent) = (client.clone(), agent.clone());
        async move {
            let res = client.get(url).header("user-agent", agent).header("accept", "text/html").send().await.map_err(|_| ())?;
            let good = res.status().is_success();
            res.bytes().await.map_err(|_| ())?;
            Ok(good)
        }
        .boxed()
    }))
}

/// `liveStorefrontHosts`: every live store's primary hostname (at most 50; SECURITY DEFINER).
// rust-api-ok: SECURITY DEFINER lookup across stores, runs before any store is chosen
async fn live_hosts(pool: &deadpool_postgres::Pool) -> anyhow::Result<Vec<String>> {
    let client = pool.get().await?;
    let rows = client.q("select live_storefront_hosts() as host", &[]).await?;
    Ok(rows.iter().map(|r| r.get::<_, String>(0)).collect())
}

/// One warm-up run: the hosts, then their pages; the outcome is logged, never raised.
pub async fn run_once(pool: &deadpool_postgres::Pool, fetch: &Fetch) {
    match live_hosts(pool).await {
        Ok(hosts) => {
            let w = warm_pages(&warmup_urls(&hosts, crate::bull::now_ms()), fetch).await;
            println!("worker-rs: storefront warmed hosts {} ok {} failed {} ms {}", hosts.len(), w.ok, w.failed, w.ms);
        }
        Err(e) => eprintln!("worker-rs: storefront warm-up failed: {e:#}"),
    }
}

/// The handle the shared listener feeds: a storefront start schedules one run `START_DELAY_MS`
/// later; a second start before that run begins reuses it (TS clears its timer when the run starts).
pub fn listener(pool: deadpool_postgres::Pool, fetch: Fetch) -> impl Fn(&Event) + Send + Sync {
    let waiting = Arc::new(AtomicBool::new(false));
    move |ev: &Event| {
        if *ev != Event::StorefrontStart || !claim(&waiting) {
            return;
        }
        let (pool, fetch, waiting) = (pool.clone(), fetch.clone(), waiting.clone());
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(START_DELAY_MS)).await;
            waiting.store(false, Ordering::SeqCst);
            run_once(&pool, &fetch).await;
        });
    }
}

/// True when no run is waiting yet (and marks one waiting).
fn claim(waiting: &AtomicBool) -> bool {
    waiting.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Mutex;

    #[test]
    fn loads_each_hosts_front_pages_with_a_query_that_skips_the_edge() {
        let hosts = vec!["www.waimers.in".to_string(), "www.clawgears.in".to_string()];
        assert_eq!(
            warmup_urls(&hosts, 42),
            vec![
                "https://www.waimers.in/?warmup=42",
                "https://www.waimers.in/collections/all?warmup=42",
                "https://www.waimers.in/?warmup=42",
                "https://www.clawgears.in/?warmup=42",
                "https://www.clawgears.in/collections/all?warmup=42",
                "https://www.clawgears.in/?warmup=42",
            ]
        );
        assert!(warmup_urls(&[], 1).is_empty());
    }

    #[tokio::test]
    async fn loads_one_page_at_a_time_and_counts_failures_without_stopping() {
        let seen = Arc::new(Mutex::new(vec![]));
        let (open, most) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
        let (s, o, m) = (seen.clone(), open.clone(), most.clone());
        let fetch: Fetch = Arc::new(move |url: String| {
            let (s, o, m) = (s.clone(), o.clone(), m.clone());
            async move {
                let now = o.fetch_add(1, Ordering::SeqCst) + 1;
                m.fetch_max(now, Ordering::SeqCst);
                s.lock().unwrap().push(url.clone());
                tokio::time::sleep(Duration::from_millis(1)).await;
                o.fetch_sub(1, Ordering::SeqCst);
                if url.contains("bad") {
                    return Err(());
                }
                Ok(!url.contains("missing"))
            }
            .boxed()
        });
        let urls: Vec<String> = ["https://a/", "https://bad/", "https://missing/"].map(String::from).to_vec();
        let w = warm_pages(&urls, &fetch).await;
        assert_eq!(seen.lock().unwrap().len(), 3);
        assert_eq!(most.load(Ordering::SeqCst), 1);
        assert_eq!((w.ok, w.failed), (1, 2));
    }

    #[test]
    fn a_second_start_reuses_the_waiting_run() {
        let waiting = AtomicBool::new(false);
        assert!(claim(&waiting));
        assert!(!claim(&waiting));
        // The run starts: a start during it schedules the next one.
        waiting.store(false, Ordering::SeqCst);
        assert!(claim(&waiting));
    }
}
