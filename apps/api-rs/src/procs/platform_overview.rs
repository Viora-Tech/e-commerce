//! `platform.overview` (packages/api/src/routers/platform.ts `overview`): the cross-store numbers
//! (core platform/overview.ts `platformOverview`), the worker queue counts (packages/queue
//! health.ts `queueHealth`, BullMQ 5.81.5 read straight from Redis) and the open "Report a bug"
//! issues (api services/platform.service.ts `openBugReportCount`, GitHub's search API), read side by
//! side like TS's `Promise.all`, then one access-log row (`overview.read`).
//!
//! Hands back to TS when api-rs has no Redis (`REDIS_URL`, redis:// only) or no
//! `GITHUB_ISSUES_TOKEN`: TS would ask a Redis or GitHub api-rs cannot, so only TS knows the answer.
//!
//! The queue reads never write. BullMQ's `getCounts`/`getJobs` scripts drop a deprecated v4 wait
//! marker (`0:…` at the list's tail) as they read; here the marker is skipped instead, which gives
//! the same numbers.
use super::*;
use crate::redis::{Redis, Reply};

/// `PLAN_IDS` with their prices (`PLANS[plan].pricePaise`): (month, year).
const PLANS: [(&str, i64, i64); 4] = [("starter", 49_900, 4_99_000), ("growth", 1_99_900, 19_99_000), ("pro", 4_99_900, 49_99_000), ("scale", 14_99_900, 1_49_99_000)];

/// `WATCHED_QUEUES` (packages/queue/src/health.ts), in its order.
pub(super) const WATCHED_QUEUES: [&str; 13] = [
    "{notifications}-send",
    "{apps}-events",
    "{apps}-jobs",
    "{outbox}-relay",
    "{marketing}-send",
    "{media}-process",
    "{store}-export",
    "{ai}-bulk-write",
    "{ai}-purchase-documents",
    "{channels}-sync",
    "{automations}-step",
    "{pixels}-send",
    "{inbox}-ai-reply",
];

/// BullMQ's `GET_JOBS_MAX_BACKFILL_ITERATIONS`.
const BACKFILL: i64 = 5;
/// `REPORT_LABEL` (platform.service.ts).
const REPORT_LABEL: &str = "test-server";
const GITHUB_API: &str = "https://api.github.com";

/// `monthlyPaise(plan, interval)`: yearly prices spread over twelve months, `Math.round`.
fn monthly_paise(month: i64, year: i64, interval: &str) -> i64 {
    if interval == "year" {
        (year as f64 / 12.0 + 0.5).floor() as i64
    } else {
        month
    }
}

fn n(v: &V) -> i64 {
    match v {
        V::I(i) => *i,
        V::F(f) => *f as i64,
        _ => 0,
    }
}

/// `platformOverview(owner, now)`: one read-only owner transaction.
pub(super) async fn numbers(owner: &mut Owner, now: DateTime<Utc>) -> Result<V, Out> {
    let today = iso(&super::super::home::start_of_day(now, 0));
    let week = iso(&(now - chrono::Duration::milliseconds(7 * DAY_MS)));
    let month = iso(&(now - chrono::Duration::milliseconds(30 * DAY_MS)));
    let now_s = iso(&now);
    let tx = owner.build_transaction().read_only(true).start().await.map_err(db)?;
    let stores = tx
        .query_one(
            r#"select count(*)::text as total,
        (count(*) filter (where p.status in ('active', 'due')))::text as active,
        (count(*) filter (where p.status = 'trialing'))::text as trialing,
        (count(*) filter (where p.status = 'paused'))::text as paused,
        (count(*) filter (where p.status = 'cancelled'))::text as cancelled,
        (count(*) filter (where p.id is null))::text as no_plan,
        (count(*) filter (where s.created_at >= $1::text::timestamptz))::text as new_week
      from store s left join store_plan p on p.store_id = s.id"#,
            &[&week],
        )
        .await
        .map_err(db)?;
    let sales = tx
        .query_one(
            r#"select
        (count(*) filter (where o.placed_at >= $1::text::timestamptz))::text as orders_today,
        (coalesce(sum(o.total_paise) filter (where o.placed_at >= $1::text::timestamptz), 0))::text as gmv_today,
        (count(*) filter (where o.placed_at >= $2::text::timestamptz))::text as orders_7,
        (coalesce(sum(o.total_paise) filter (where o.placed_at >= $2::text::timestamptz), 0))::text as gmv_7,
        count(*)::text as orders_30,
        (coalesce(sum(o.total_paise), 0))::text as gmv_30
      from "order" o
      where o.placed_at >= $3::text::timestamptz and o.is_test = false and o.status in ('open', 'completed')"#,
            &[&today, &week, &month],
        )
        .await
        .map_err(db)?;
    let plan_rows = tx
        .query(
            "select plan, interval, count(*)::text as stores from store_plan
      where status in ('active', 'due') group by plan, interval",
            &[],
        )
        .await
        .map_err(db)?;
    let bills = tx
        .query_one(
            r#"select
        (select count(*) from plan_payment where status = 'due')::text as due,
        (select count(*) from plan_payment where status = 'due' and period_start < $1::text::timestamptz)::text as overdue,
        (select count(*) from autopay_mandate where status = 'halted')::text as halted"#,
            &[&now_s],
        )
        .await
        .map_err(db)?;
    let outbox = tx
        .query_one(
            "select count(*)::text as pending,
        (count(*) filter (where attempts > 0 or last_error is not null))::text as failing,
        min(created_at) as oldest
      from outbox_event where dispatched_at is null",
            &[],
        )
        .await
        .map_err(db)?;
    tx.commit().await.map_err(db)?;

    let mut mrr_total = 0i64;
    let mut plans = Vec::new();
    for (plan, month_p, year_p) in PLANS {
        let (mut count, mut mrr) = (0i64, 0i64);
        for r in plan_rows.iter().filter(|r| r.get::<_, Option<String>>(0).as_deref() == Some(plan)) {
            let stores = n(&num(r, 2));
            let interval: Option<String> = r.get(1);
            count += stores;
            mrr += stores * monthly_paise(month_p, year_p, interval.as_deref().unwrap_or(""));
        }
        mrr_total += mrr;
        plans.push(V::obj().set("plan", plan).set("stores", count).set("mrrPaise", mrr).build());
    }
    let window = |o: usize, g: usize| V::obj().set("orders", num(&sales, o)).set("gmvPaise", num(&sales, g)).build();
    Ok(V::obj()
        .set(
            "stores",
            V::obj()
                .set("total", num(&stores, 0))
                .set("active", num(&stores, 1))
                .set("trialing", num(&stores, 2))
                .set("paused", num(&stores, 3))
                .set("cancelled", num(&stores, 4))
                .set("noPlan", num(&stores, 5))
                .set("newThisWeek", num(&stores, 6))
                .build(),
        )
        .set("sales", V::obj().set("today", window(0, 1)).set("days7", window(2, 3)).set("days30", window(4, 5)).build())
        .set("subscriptions", V::obj().set("plans", V::A(plans)).set("mrrPaise", mrr_total).build())
        .set("payments", V::obj().set("billsDue", num(&bills, 0)).set("billsOverdue", num(&bills, 1)).set("autopayHalted", num(&bills, 2)).build())
        .set("outbox", V::obj().set("pending", num(&outbox, 0)).set("failing", num(&outbox, 1)).set("oldestPendingAt", date_v(&outbox, 2)).build())
        .build())
}

// ---- queues -------------------------------------------------------------------------------------

/// `bull:<queue>:<type>` (BullMQ's default prefix; `new Queue(name, { connection })`).
fn bull_key(queue: &str, t: &str) -> String {
    format!("bull:{queue}:{t}")
}

fn int(r: &Reply) -> Result<i64, ()> {
    match r {
        Reply::Int(i) => Ok(*i),
        _ => Err(()),
    }
}

/// A deprecated wait-list marker (`0:<delay>`) at the list's tail.
fn is_marker(r: &Reply) -> bool {
    matches!(r, Reply::Str(Some(b)) if b.starts_with(b"0:"))
}

/// `parseInt(text)`: leading spaces, a sign, then digits; None for NaN.
pub(super) fn js_parse_int(s: &str) -> Option<i64> {
    let t = s.trim_start_matches([' ', '\t', '\n', '\r', '\u{000B}', '\u{000C}']);
    let (neg, rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    let v: i64 = digits.parse().ok()?;
    Some(if neg { -v } else { v })
}

/// `Job.fromJSON` of one job hash: None when it would throw (a JSON field that does not parse),
/// else the job's `timestamp` (`parseInt`, None for NaN).
pub(super) fn job_timestamp(fields: &[(String, Vec<u8>)]) -> Result<Option<i64>, ()> {
    let get = |k: &str| fields.iter().find(|(f, _)| f == k).map(|(_, v)| v.as_slice());
    for k in ["data", "opts", "progress", "parent"] {
        if let Some(v) = get(k).filter(|v| !v.is_empty()) {
            if serde_json::from_slice::<Value>(v).is_err() {
                return Err(());
            }
        }
    }
    Ok(get("timestamp").and_then(|v| std::str::from_utf8(v).ok()).and_then(js_parse_int))
}

/// The first job of a list from its oldest end, like BullMQ's `getJobs([type], 0, 0, true)`:
/// ids without a job hash are skipped, at most `BACKFILL` steps.
async fn oldest_of(redis: &Redis, queue: &str, list: &str, len: i64, marker: bool) -> Result<Option<Vec<(String, Vec<u8>)>>, ()> {
    let skip = i64::from(marker);
    for cursor in 0..BACKFILL.min(len.max(0)) {
        let key = bull_key(queue, list);
        let r = redis.pipeline(&[vec!["LINDEX".into(), key, (-(cursor + 1 + skip)).to_string()]]).await.map_err(|_| ())?;
        let id = match r.first() {
            Some(Reply::Str(Some(b))) => String::from_utf8_lossy(b).into_owned(),
            Some(Reply::Str(None)) => return Ok(None),
            _ => return Err(()),
        };
        let h = redis.pipeline(&[vec!["HGETALL".into(), format!("bull:{queue}:{id}")]]).await.map_err(|_| ())?;
        match h.first() {
            Some(Reply::Arr(Some(items))) if !items.is_empty() => {
                let mut fields = Vec::new();
                for pair in items.chunks(2) {
                    match pair {
                        [Reply::Str(Some(k)), Reply::Str(Some(v))] => fields.push((String::from_utf8_lossy(k).into_owned(), v.clone())),
                        _ => return Err(()),
                    }
                }
                return Ok(Some(fields));
            }
            Some(Reply::Arr(_)) => continue,
            _ => return Err(()),
        }
    }
    Ok(None)
}

/// One queue's `{ name, waiting, active, delayed, failed, oldestWaitingAt }`.
async fn queue_counts(redis: &Redis, queue: &str) -> Result<V, ()> {
    let k = |t: &str| bull_key(queue, t);
    let cmds = vec![
        vec!["LINDEX".to_string(), k("wait"), "-1".into()],
        vec!["LLEN".to_string(), k("wait")],
        vec!["LLEN".to_string(), k("active")],
        vec!["ZCARD".to_string(), k("delayed")],
        vec!["ZCARD".to_string(), k("failed")],
        vec!["LINDEX".to_string(), k("paused"), "-1".into()],
        vec!["LLEN".to_string(), k("paused")],
    ];
    let r = redis.pipeline(&cmds).await.map_err(|_| ())?;
    if r.len() != cmds.len() || r.iter().any(|x| matches!(x, Reply::Err(_))) {
        return Err(());
    }
    // getCounts: a marker at the tail is not a job (and a list of just the marker is empty).
    let cleaned = |marker: bool, len: i64| if marker { (len - 1).max(0) } else { len };
    let (wait_marker, paused_marker) = (is_marker(&r[0]), is_marker(&r[5]));
    let waiting = cleaned(wait_marker, int(&r[1])?);
    let paused = cleaned(paused_marker, int(&r[6])?);
    // getJobs(['waiting'], 0, 0, true) reads wait, then paused; `[oldest]` is the first found.
    let from_wait = oldest_of(redis, queue, "wait", waiting, wait_marker).await?;
    let from_paused = oldest_of(redis, queue, "paused", paused, paused_marker).await?;
    let mut ts = None;
    for (i, job) in [from_wait, from_paused].into_iter().flatten().enumerate() {
        let t = job_timestamp(&job)?;
        if i == 0 {
            ts = t;
        }
    }
    let oldest = match ts.filter(|t| *t != 0).and_then(DateTime::from_timestamp_millis) {
        Some(d) => V::Date(d),
        None => V::Null,
    };
    Ok(V::obj()
        .set("name", queue)
        .set("waiting", waiting)
        .set("active", int(&r[2])?)
        .set("delayed", int(&r[3])?)
        .set("failed", int(&r[4])?)
        .set("oldestWaitingAt", oldest)
        .build())
}

/// `context.queueHealth().catch(() => null)`: every watched queue, or null on any failure.
pub(super) async fn queues(redis: &Redis) -> V {
    let mut out = Vec::new();
    for q in WATCHED_QUEUES {
        match queue_counts(redis, q).await {
            Ok(v) => out.push(v),
            Err(()) => return V::Null,
        }
    }
    V::A(out)
}

// ---- GitHub -------------------------------------------------------------------------------------

/// `encodeURIComponent(text)`.
fn encode_uri_component(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{b:02X}"));
        }
    }
    o
}

/// The search address `openBugReportCount` asks.
pub(super) fn search_url(base: &str, repo: &str) -> String {
    let q = encode_uri_component(&format!("repo:{repo} is:issue is:open label:{REPORT_LABEL}"));
    format!("{base}/search/issues?q={q}&per_page=1")
}

/// `GITHUB_ISSUES_REPO` as loadEnv reads it: blank is the default; None when TS would refuse it.
pub(super) fn issues_repo() -> Option<String> {
    let raw = std::env::var("GITHUB_ISSUES_REPO").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "Viora-Tech/e-commerce".into());
    let ok = regex::Regex::new(r"^[\w.-]+/[\w.-]+$").expect("re").is_match(&raw) && raw.is_ascii();
    ok.then_some(raw)
}

/// `GITHUB_ISSUES_TOKEN` (blank is unset).
pub(super) fn issues_token() -> Option<String> {
    std::env::var("GITHUB_ISSUES_TOKEN").ok().filter(|v| !v.is_empty())
}

/// `openBugReportCount({ token, repo })`: the issue count, or null when GitHub does not answer
/// well within five seconds.
pub(super) async fn open_reports(base: &str, token: &str, repo: &str) -> V {
    let client = match reqwest::Client::builder().timeout(std::time::Duration::from_secs(5)).build() {
        Ok(c) => c,
        Err(_) => return V::Null,
    };
    let res = client
        .get(search_url(base, repo))
        .header("Authorization", format!("Bearer {token}"))
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .header("User-Agent", "koomerce-platform-console")
        .send()
        .await;
    let Ok(res) = res else { return V::Null };
    if !res.status().is_success() {
        return V::Null;
    }
    let Ok(body) = res.bytes().await else { return V::Null };
    match serde_json::from_slice::<Value>(&body).ok().as_ref().and_then(|j| j.get("total_count")) {
        Some(Value::Number(x)) => match x.as_i64() {
            Some(i) => V::I(i),
            None => x.as_f64().map(V::F).unwrap_or(V::Null),
        },
        _ => V::Null,
    }
}

/// The whole call: numbers, queues and GitHub side by side, then the access-log row.
pub(super) async fn overview(owner: &mut Owner, actor: &Actor, redis: &Redis, token: &str, repo: &str) -> Result<V, Out> {
    let now = ms_now();
    let (nums, qs, reports) = tokio::join!(numbers(owner, now), queues(redis), open_reports(GITHUB_API, token, repo));
    let nums = nums?;
    audit(owner, actor, "overview.read", None, None).await?;
    let V::O(mut fields) = nums else { return Err(internal()) };
    fields.push(("queues".into(), qs));
    fields.push(("openReports".into(), reports));
    Ok(V::O(fields))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monthly_like_math_round() {
        assert_eq!(monthly_paise(49_900, 4_99_000, "month"), 49_900);
        assert_eq!(monthly_paise(49_900, 4_99_000, "year"), 41_583);
        assert_eq!(monthly_paise(14_99_900, 1_49_99_000, "year"), 12_49_917);
        assert_eq!(monthly_paise(1, 2, "weird"), 1);
    }

    #[test]
    fn parse_int_like_js() {
        assert_eq!(js_parse_int("1767139200000"), Some(1_767_139_200_000));
        assert_eq!(js_parse_int("  42abc"), Some(42));
        assert_eq!(js_parse_int("-3"), Some(-3));
        assert_eq!(js_parse_int(""), None);
        assert_eq!(js_parse_int("x1"), None);
    }

    #[test]
    fn job_hash_like_from_json() {
        let f = |pairs: &[(&str, &str)]| pairs.iter().map(|(k, v)| (k.to_string(), v.as_bytes().to_vec())).collect::<Vec<_>>();
        assert_eq!(job_timestamp(&f(&[("data", "{}"), ("timestamp", "1700000000000")])), Ok(Some(1_700_000_000_000)));
        assert_eq!(job_timestamp(&f(&[("name", "x")])), Ok(None));
        assert_eq!(job_timestamp(&f(&[("data", "{bad"), ("timestamp", "1")])), Err(()));
        assert_eq!(job_timestamp(&f(&[("opts", "nope")])), Err(()));
    }

    #[test]
    fn search_url_like_encode_uri_component() {
        assert_eq!(
            search_url("https://api.github.com", "Viora-Tech/e-commerce"),
            "https://api.github.com/search/issues?q=repo%3AViora-Tech%2Fe-commerce%20is%3Aissue%20is%3Aopen%20label%3Atest-server&per_page=1"
        );
    }

    #[test]
    fn keys_and_queue_list() {
        assert_eq!(bull_key("{outbox}-relay", "wait"), "bull:{outbox}-relay:wait");
        assert_eq!(WATCHED_QUEUES.len(), 13);
        assert!(is_marker(&Reply::Str(Some(b"0:1000".to_vec()))));
        assert!(!is_marker(&Reply::Str(Some(b"17".to_vec()))));
    }

    /// A one-shot local HTTP server standing in for GitHub (never the real one).
    async fn fake(status: &str, body: &str) -> (String, tokio::task::JoinHandle<String>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let reply = format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        let h = tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut buf = vec![0u8; 8192];
            let n = s.read(&mut buf).await.unwrap();
            s.write_all(reply.as_bytes()).await.unwrap();
            String::from_utf8_lossy(&buf[..n]).into_owned()
        });
        (format!("http://{addr}"), h)
    }

    #[tokio::test]
    async fn open_reports_reads_total_count() {
        let (base, h) = fake("200 OK", r#"{"total_count":7,"items":[]}"#).await;
        assert!(matches!(open_reports(&base, "tok", "Viora-Tech/e-commerce").await, V::I(7)));
        let req = h.await.unwrap().to_ascii_lowercase();
        assert!(req.starts_with("get /search/issues?q=repo%3aviora-tech%2fe-commerce%20is%3aissue%20is%3aopen%20label%3atest-server&per_page=1 "));
        assert!(req.contains("authorization: bearer tok"));
        assert!(req.contains("accept: application/vnd.github+json"));
        assert!(req.contains("x-github-api-version: 2022-11-28"));
        assert!(req.contains("user-agent: koomerce-platform-console"));
    }

    #[tokio::test]
    async fn open_reports_null_on_bad_answers() {
        let (base, _h) = fake("403 Forbidden", "{}").await;
        assert!(matches!(open_reports(&base, "t", "a/b").await, V::Null));
        let (base, _h) = fake("200 OK", r#"{"total_count":"7"}"#).await;
        assert!(matches!(open_reports(&base, "t", "a/b").await, V::Null));
        let (base, _h) = fake("200 OK", "not json").await;
        assert!(matches!(open_reports(&base, "t", "a/b").await, V::Null));
    }
}
