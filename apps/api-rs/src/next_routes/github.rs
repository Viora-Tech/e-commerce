//! `POST /api/github/webhook`: GitHub → "Report a bug" statuses, group `github-webhook`.
//! TS: `apps/admin/src/app/api/github/webhook/route.ts` → `handleGithubWebhook`
//! (`packages/core/src/bug-reports/github-sync.ts`, `sync.ts`).
//!
//! In TS order:
//! 1. No `GITHUB_WEBHOOK_SECRET` (unset or blank): 404 `Not found`, like TS. One TS's env schema
//!    refuses (shorter than 16): hand back.
//! 2. The rate limit, 300 a minute, in Redis (`ratelimit:github-webhook:deliveries`, the same
//!    pipeline as `createRedisRateLimitStore`), else 429 `Too many requests`.
//! 3. A delivery id already in `github-webhook:seen` (500 newest, `webhook-state.ts`):
//!    `{"ok":true,"duplicate":true}`.
//! 4. `verifyGithubSignature` (HMAC-SHA256 of the raw body, `sha256=<hex>`, Node's `Buffer.from`
//!    hex reading, constant time), else 401 `Bad signature`.
//! 5. The body as JSON (anything serde cannot read exactly like `JSON.parse` hands back; TS
//!    answers 400 `Bad JSON` itself), `readGithubEvent`, then the change:
//!    - `ignore`: nothing.
//!    - `reply`: the team's comment on every report filed as that issue (no outside call: a
//!      reply never changes a status, so nobody is told).
//!    - `issue_status` moving reports to in progress, won't fix or received.
//!    - `release` when no store has a fixed report waiting.
//!    What needs the outside world hands back **before anything is written**: a report that would
//!    become `fixed` (GitHub's closing commit, then the reporter's email / WhatsApp, counted in
//!    `notified`), a release with fixed reports (GitHub compare calls, then live + notify). The
//!    answer carries `notified` and the fix commit synchronously, so a queue job would change
//!    what the route answers; TS keeps those deliveries.
//! 6. An applied delivery's id goes into `github-webhook:seen`; the answer is the outcome as
//!    JSON (`{"ok":true,"change":…,"updated":n,"notified":0}`).
//!
//! A hand-back after the rate hit takes the hit out again (`ZREM`), so TS's replay is the only
//! count. Request bodies that are not UTF-8 or start with a BOM hand back before anything (TS
//! reads them through `request.text()`, which changes those bytes before the HMAC).
use super::{enabled, off};
use crate::rpc;
use crate::AppState;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use std::sync::Arc;
use subtle::ConstantTimeEq;

pub const GROUP: &str = "github-webhook";

/// `GITHUB_WEBHOOK_RULE` / `GITHUB_WEBHOOK_RATE_KEY` / `GITHUB_SEEN_*` (webhook-state.ts).
const RATE_LIMIT: i64 = 300;
const RATE_WINDOW_MS: i64 = 60_000;
const RATE_KEY: &str = "ratelimit:github-webhook:deliveries";
const SEEN_KEY: &str = "github-webhook:seen";
const SEEN_MAX: i64 = 500;
/// `BUG_REPLY_MAX` (sync.ts).
const BUG_REPLY_MAX: usize = 4000;
const DEFAULT_REPO: &str = "Viora-Tech/e-commerce";

fn json_answer(v: &Value) -> Response {
    let mut r = Response::new(axum::body::Body::from(v.to_string()));
    r.headers_mut().insert("content-type", HeaderValue::from_static("application/json"));
    r.headers_mut().insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// An env value TS's schema takes: `owner/name` (`/^[\w.-]+\/[\w.-]+$/`), default ours.
fn repo_env(name: &str) -> Option<String> {
    let v = match std::env::var(name) {
        Ok(v) if !v.is_empty() => v,
        _ => return Some(DEFAULT_REPO.to_string()),
    };
    let ok = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'.' || b == b'-');
    let (a, b) = v.split_once('/')?;
    (ok(a) && ok(b)).then_some(v)
}

/// `Buffer.from(hex, 'hex')`: pairs of hex digits up to the first pair that is not one.
fn node_hex(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let val = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < b.len() {
        match (val(b[i]), val(b[i + 1])) {
            (Some(h), Some(l)) => out.push(h * 16 + l),
            _ => break,
        }
        i += 2;
    }
    out
}

/// `verifyGithubSignature(secret, rawBody, header)`.
pub(crate) fn signature_ok(secret: &str, body: &[u8], header: Option<&str>) -> bool {
    let Some(h) = header.and_then(|h| h.strip_prefix("sha256=")) else { return false };
    let got = node_hex(h);
    let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(secret.as_bytes()) else { return false };
    mac.update(body);
    let want = mac.finalize().into_bytes();
    got.len() == want.len() && bool::from(got.as_slice().ct_eq(want.as_slice()))
}

/// What one delivery means (`GithubChange`).
#[derive(Debug, PartialEq)]
pub(crate) enum Change {
    IssueStatus { issue: i64, status: &'static str, reopened: bool, closed_at: Option<String> },
    Reply { issue: i64, comment_id: String, body: Option<String>, at: String },
    Release,
    Ignore,
}

impl Change {
    fn kind(&self) -> &'static str {
        match self {
            Change::IssueStatus { .. } => "issue_status",
            Change::Reply { .. } => "reply",
            Change::Release => "release",
            Change::Ignore => "ignore",
        }
    }
}

const MAINTAINERS: &[&str] = &["OWNER", "MEMBER", "COLLABORATOR"];

/// A JS number api-rs reads the same way (`String(n)`, `${n}::int`): a whole number that fits an
/// integer column. Anything else hands back.
fn whole(v: &Value) -> Result<Option<i64>, String> {
    match v {
        Value::Number(n) => match n.as_i64() {
            Some(i) if (0..=i32::MAX as i64).contains(&i) => Ok(Some(i)),
            _ => Err("a number api-rs does not read like JS (not a whole int4)".into()),
        },
        _ => Ok(None),
    }
}

fn s<'a>(v: Option<&'a Value>) -> Option<&'a str> {
    v.and_then(Value::as_str)
}

/// `visibleReply(body, association)` for a maintainer's comment: None when it must not show.
fn visible_reply(body: &str) -> Result<Option<String>, String> {
    // `/^\s*internal\s*:/i`: JS `\s` also takes Unicode spaces; api-rs reads ASCII text only.
    if !body.is_ascii() {
        return Err("a reply that is not ASCII (scrubSecrets / trim are JS's)".into());
    }
    let t = body.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == '\u{0b}');
    if t.len() >= 8 && t[..8].eq_ignore_ascii_case("internal") && t[8..].trim_start_matches(|c: char| c.is_ascii_whitespace() || c == '\u{0b}').starts_with(':') {
        return Ok(None);
    }
    let trimmed = body.trim_matches(|c: char| c.is_ascii_whitespace() || c == '\u{0b}');
    let text = crate::procs::kit_writes_store2::scrub_secrets(trimmed).ok_or("scrubSecrets on non-ASCII text")?;
    if text.is_empty() {
        return Ok(None);
    }
    Ok(Some(if text.len() > BUG_REPLY_MAX { format!("{}…", &text[..BUG_REPLY_MAX - 1]) } else { text }))
}

/// `readGithubEvent(event, payload, { issues, code })`.
pub(crate) fn read_event(event: &str, p: &Value, issues: &str, code: &str) -> Result<Change, String> {
    let obj = |v: Option<&Value>| v.filter(|x| x.is_object()).cloned().unwrap_or(Value::Object(Default::default()));
    let full = s(p.get("repository").filter(|r| r.is_object()).and_then(|r| r.get("full_name")));
    let from = if event == "push" || event == "pull_request" { code } else { issues };
    if let Some(f) = full {
        if !f.is_ascii() {
            return Err("a repository name that is not ASCII (toLowerCase is JS's)".into());
        }
        if !f.eq_ignore_ascii_case(from) {
            return Ok(Change::Ignore);
        }
    }
    let action = s(p.get("action"));
    match event {
        "issues" => {
            let issue = obj(p.get("issue"));
            let Some(number) = whole(issue.get("number").unwrap_or(&Value::Null))? else { return Ok(Change::Ignore) };
            match action {
                Some("closed") => {
                    let not_planned = s(issue.get("state_reason")) == Some("not_planned");
                    Ok(Change::IssueStatus { issue: number, status: if not_planned { "wont_fix" } else { "fixed" }, reopened: false, closed_at: s(issue.get("closed_at")).map(String::from) })
                }
                Some("reopened") => Ok(Change::IssueStatus { issue: number, status: "in_progress", reopened: true, closed_at: None }),
                Some("labeled") => {
                    let label = s(p.get("label").filter(|l| l.is_object()).and_then(|l| l.get("name")));
                    if label.is_some_and(|l| !l.is_ascii()) {
                        return Err("a label that is not ASCII (toLowerCase is JS's)".into());
                    }
                    match label.map(str::to_ascii_lowercase).as_deref() {
                        Some("in-progress") => Ok(Change::IssueStatus { issue: number, status: "in_progress", reopened: false, closed_at: None }),
                        Some("wontfix") => Ok(Change::IssueStatus { issue: number, status: "wont_fix", reopened: false, closed_at: None }),
                        _ => Ok(Change::Ignore),
                    }
                }
                _ => Ok(Change::Ignore),
            }
        }
        "issue_comment" => {
            let issue = obj(p.get("issue"));
            let number = whole(issue.get("number").unwrap_or(&Value::Null))?;
            // `issue.pull_request` truthy: any value but null, false, 0, "" (or missing).
            let pr = issue.get("pull_request").is_some_and(super::v1::truthy);
            let Some(number) = number.filter(|_| !pr) else { return Ok(Change::Ignore) };
            let comment = obj(p.get("comment"));
            let Some(id) = whole(comment.get("id").unwrap_or(&Value::Null))? else { return Ok(Change::Ignore) };
            let association = s(comment.get("author_association")).unwrap_or("NONE");
            if !MAINTAINERS.contains(&association) {
                return Ok(Change::Ignore);
            }
            let at = match s(comment.get("created_at")) {
                Some(a) => a.to_string(),
                None => super::v1::now_ms().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            };
            match action {
                Some("deleted") => Ok(Change::Reply { issue: number, comment_id: id.to_string(), body: None, at }),
                Some(a @ ("created" | "edited")) => {
                    let body = visible_reply(s(comment.get("body")).unwrap_or(""))?;
                    if body.is_none() && a == "created" {
                        return Ok(Change::Ignore);
                    }
                    Ok(Change::Reply { issue: number, comment_id: id.to_string(), body, at })
                }
                _ => Ok(Change::Ignore),
            }
        }
        "push" => {
            if s(p.get("ref")) != Some("refs/heads/main") {
                return Ok(Change::Ignore);
            }
            match s(p.get("after")) {
                Some(h) if !h.is_empty() && !h.bytes().all(|b| b == b'0') => Ok(Change::Release),
                _ => Ok(Change::Ignore),
            }
        }
        "pull_request" => {
            let pr = obj(p.get("pull_request"));
            let merged = pr.get("merged") == Some(&Value::Bool(true));
            let base = s(pr.get("base").filter(|b| b.is_object()).and_then(|b| b.get("ref")));
            let head = s(pr.get("merge_commit_sha")).filter(|h| !h.is_empty());
            if action != Some("closed") || !merged || base != Some("main") || head.is_none() {
                return Ok(Change::Ignore);
            }
            Ok(Change::Release)
        }
        _ => Ok(Change::Ignore),
    }
}

/// `nextBugReportStatus(current, proposed, { reopened })`.
pub(crate) fn next_status(current: &str, proposed: &'static str, reopened: bool) -> Option<&'static str> {
    if current == proposed {
        return None;
    }
    if reopened {
        return Some(proposed);
    }
    match proposed {
        "in_progress" => (current == "received").then_some(proposed),
        "fixed" => (!(current == "live" || current == "wont_fix")).then_some(proposed),
        "live" => (current == "fixed").then_some(proposed),
        _ => Some(proposed),
    }
}

/// `new Date(iso)` for the strict ISO form GitHub sends (`2026-12-31T10:00:00Z`, with or without
/// milliseconds); anything else hands back (JS's date parser is its own).
fn js_date(s: &str) -> Result<DateTime<Utc>, String> {
    let b = s.as_bytes();
    let shape = b.len() >= 20
        && b[4] == b'-' && b[7] == b'-' && b[10] == b'T' && b[13] == b':' && b[16] == b':'
        && s.ends_with('Z')
        && (b.len() == 20 || (b.len() == 24 && b[19] == b'.'));
    let d = if shape { DateTime::parse_from_rfc3339(s).ok() } else { None };
    let d = d.ok_or_else(|| format!("a time api-rs does not read like new Date(): {s:?}"))?;
    Ok(DateTime::from_timestamp_millis(d.timestamp_millis()).unwrap_or_default())
}

/// One report as the sync reads it.
struct Report {
    store: uuid::Uuid,
    id: uuid::Uuid,
    status: String,
    staff_reply: Option<String>,
    staff_reply_at: Option<DateTime<Utc>>,
    staff_reply_comment_id: Option<String>,
}

/// `BugReportPatch`: None leaves a column, Some(None) clears it.
#[derive(Default)]
struct Patch {
    status: Option<&'static str>,
    closed_at: Option<Option<DateTime<Utc>>>,
    live_at: Option<Option<DateTime<Utc>>>,
    fix_commit_sha: Option<Option<String>>,
    staff_reply: Option<Option<String>>,
    staff_reply_at: Option<Option<DateTime<Utc>>>,
    staff_reply_comment_id: Option<Option<String>>,
}

type Db = deadpool_postgres::Object;

async fn store_tx<'a>(client: &'a mut Db, store: &uuid::Uuid) -> Result<deadpool_postgres::Transaction<'a>, String> {
    let tx = client.transaction().await.map_err(|e| format!("github db: {e}"))?;
    tx.query("select set_config('app.store_id', $1, true)", &[&store.to_string()]).await.map_err(|e| format!("github db: {e}"))?;
    Ok(tx)
}

/// `bugReportStoresForIssue` + `bugReportsForIssue` in each store.
async fn reports_for_issue(client: &mut Db, issue: i64) -> Result<Vec<Report>, String> {
    let db = |e: tokio_postgres::Error| format!("github db: {e}");
    let n = issue as i32;
    let stores: Vec<uuid::Uuid> = client.query("select bug_report_stores_for_issue($1::int) as id", &[&n]).await.map_err(db)?.iter().map(|r| r.get(0)).collect();
    let mut out = Vec::new();
    for store in stores {
        let tx = store_tx(client, &store).await?;
        // Drizzle's `select()` has no order: two reports of one issue in one store come back in
        // the table's order, and the writes go one by one in that order in both.
        let rows = tx
            .query(
                "select id, status, staff_reply, staff_reply_at, staff_reply_comment_id from bug_report where github_issue_number = $1",
                &[&n],
            )
            .await
            .map_err(db)?;
        tx.commit().await.map_err(db)?;
        for r in rows {
            out.push(Report { store, id: r.get(0), status: r.get(1), staff_reply: r.get(2), staff_reply_at: r.get(3), staff_reply_comment_id: r.get(4) });
        }
    }
    Ok(out)
}

/// `writeChange` without the notify (never reached for these patches): `patchBugReport` in its
/// own store transaction. 1 when the row was still there.
async fn write_change(client: &mut Db, r: &Report, p: &Patch) -> Result<u32, String> {
    let db = |e: tokio_postgres::Error| format!("github db: {e}");
    let now = super::v1::now_ms();
    let visible = p.status.is_some() || p.staff_reply.is_some();
    let mut sets: Vec<String> = Vec::new();
    let mut params: Vec<Box<dyn tokio_postgres::types::ToSql + Sync + Send>> = Vec::new();
    let mut put = |col: &str, v: Box<dyn tokio_postgres::types::ToSql + Sync + Send>, sets: &mut Vec<String>| {
        params.push(v);
        sets.push(format!("{col} = ${}", params.len()));
    };
    if let Some(s) = p.status {
        put("status", Box::new(s.to_string()), &mut sets);
    }
    if let Some(v) = &p.closed_at {
        put("closed_at", Box::new(*v), &mut sets);
    }
    if let Some(v) = &p.live_at {
        put("live_at", Box::new(*v), &mut sets);
    }
    if let Some(v) = &p.fix_commit_sha {
        put("fix_commit_sha", Box::new(v.clone()), &mut sets);
    }
    if let Some(v) = &p.staff_reply {
        put("staff_reply", Box::new(v.clone()), &mut sets);
    }
    if let Some(v) = &p.staff_reply_at {
        put("staff_reply_at", Box::new(*v), &mut sets);
    }
    if let Some(v) = &p.staff_reply_comment_id {
        put("staff_reply_comment_id", Box::new(v.clone()), &mut sets);
    }
    if visible {
        put("status_changed_at", Box::new(now), &mut sets);
    }
    put("synced_at", Box::new(now), &mut sets);
    put("updated_at", Box::new(now), &mut sets);
    params.push(Box::new(r.id));
    // rust-api-ok: the column list is fixed above; every value is a bound parameter
    let sql = format!("update bug_report set {} where id = ${} returning id", sets.join(", "), params.len());
    let tx = store_tx(client, &r.store).await?;
    let refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = params.iter().map(|b| b.as_ref() as &(dyn tokio_postgres::types::ToSql + Sync)).collect();
    let n = tx.query(&sql, &refs).await.map_err(db)?.len() as u32;
    tx.commit().await.map_err(db)?;
    Ok(n.min(1))
}

enum Applied {
    Done(u32),
    Back(String),
}

/// `applyGithubChange` for what needs no outside call; `Back` (before any write) for the rest.
async fn apply(st: &AppState, change: &Change) -> Result<Applied, String> {
    let mut client = st.pool.get().await.map_err(|e| format!("github pool: {e}"))?;
    match change {
        Change::Ignore => Ok(Applied::Done(0)),
        Change::Release => {
            let db = |e: tokio_postgres::Error| format!("github db: {e}");
            let stores: Vec<uuid::Uuid> = client.query("select stores_with_bug_reports(true) as id", &[]).await.map_err(db)?.iter().map(|r| r.get(0)).collect();
            for store in stores {
                let tx = store_tx(&mut client, &store).await?;
                let any = tx
                    .query_opt("select 1 from bug_report where github_issue_number is not null and status = 'fixed' limit 1", &[])
                    .await
                    .map_err(db)?;
                tx.commit().await.map_err(db)?;
                if any.is_some() {
                    return Ok(Applied::Back("github: a release with fixed reports (GitHub compare, live, the reporter told)".into()));
                }
            }
            Ok(Applied::Done(0))
        }
        Change::IssueStatus { issue, status, reopened, .. } => {
            let rows = reports_for_issue(&mut client, *issue).await?;
            let plan: Vec<(&Report, &'static str)> = rows.iter().filter_map(|r| next_status(&r.status, status, *reopened).map(|n| (r, n))).collect();
            if plan.iter().any(|(_, n)| *n == "fixed") {
                return Ok(Applied::Back("github: a report would become fixed (closing commit from GitHub, the reporter told)".into()));
            }
            let mut updated = 0;
            for (r, next) in plan {
                let mut p = Patch { status: Some(next), ..Default::default() };
                if next == "in_progress" || next == "received" {
                    p.closed_at = Some(None);
                    p.live_at = Some(None);
                    p.fix_commit_sha = Some(None);
                }
                updated += write_change(&mut client, r, &p).await?;
            }
            Ok(Applied::Done(updated))
        }
        Change::Reply { issue, comment_id, body, at } => {
            let at_date = js_date(at)?;
            let rows = reports_for_issue(&mut client, *issue).await?;
            let mut updated = 0;
            for r in &rows {
                let same = r.staff_reply_comment_id.as_deref() == Some(comment_id.as_str());
                let patch = match body {
                    None if same => Some(Patch { staff_reply: Some(None), staff_reply_at: Some(None), staff_reply_comment_id: Some(None), ..Default::default() }),
                    None => None,
                    Some(b) if same => (r.staff_reply.as_deref() != Some(b.as_str())).then(|| Patch { staff_reply: Some(Some(b.clone())), ..Default::default() }),
                    Some(b) => (r.staff_reply_at.is_none_or(|t| at_date >= t)).then(|| Patch {
                        staff_reply: Some(Some(b.clone())),
                        staff_reply_at: Some(Some(at_date)),
                        staff_reply_comment_id: Some(Some(comment_id.clone())),
                        ..Default::default()
                    }),
                };
                if let Some(p) = patch {
                    updated += write_change(&mut client, r, &p).await?;
                }
            }
            Ok(Applied::Done(updated))
        }
    }
}

async fn seen(redis: &crate::redis::Redis, id: &str) -> Result<bool, String> {
    use crate::redis::Reply;
    let r = redis.pipeline(&[vec!["ZSCORE".into(), SEEN_KEY.into(), id.into()]]).await.map_err(|e| format!("github redis: {e}"))?;
    match r.first() {
        Some(Reply::Str(v)) => Ok(v.is_some()),
        _ => Err("github redis: ZSCORE".into()),
    }
}

async fn remember(redis: &crate::redis::Redis, id: &str, now: i64) -> Result<(), String> {
    let cmds = vec![
        vec!["ZADD".to_string(), SEEN_KEY.to_string(), "NX".to_string(), now.to_string(), id.to_string()],
        vec!["ZREMRANGEBYRANK".to_string(), SEEN_KEY.to_string(), "0".to_string(), (-(SEEN_MAX + 1)).to_string()],
    ];
    redis.pipeline(&cmds).await.map(|_| ()).map_err(|e| format!("github redis: {e}"))
}

/// `GITHUB_WEBHOOK_SECRET` as `loadEnv` sees it: `Some(None)` when unset or blank (only ASCII
/// whitespace, which `String.prototype.trim` and Rust agree on), `Some(Some(s))` when set,
/// `None` when it is not UTF-8 or blank only by other whitespace (hand back).
fn secret_env(v: Option<std::ffi::OsString>) -> Option<Option<String>> {
    let Some(v) = v else { return Some(None) };
    let s = v.into_string().ok()?;
    if s.bytes().all(|b| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c)) {
        return Some(None);
    }
    if s.chars().all(|c| c.is_whitespace() || c == '\u{feff}') {
        return None;
    }
    Some(Some(s))
}

/// `/api/github/webhook`, every method.
pub async fn handle(State(st): State<Arc<AppState>>, method: Method, headers: HeaderMap, body: Bytes) -> Response {
    if !enabled(GROUP) {
        return off(GROUP);
    }
    if method != Method::POST {
        return rpc::fallback("github: only POST is answered here (Next answers the rest)");
    }
    let Some(secret) = secret_env(std::env::var_os("GITHUB_WEBHOOK_SECRET")) else {
        return rpc::fallback("github: GITHUB_WEBHOOK_SECRET blank in a way String.trim reads differently");
    };
    let Some(secret) = secret else {
        // `loadEnv` drops a blank value (`withoutBlanks`), then the route answers 404.
        return super::text(404, "Not found");
    };
    if secret.encode_utf16().count() < 16 {
        return rpc::fallback("github: GITHUB_WEBHOOK_SECRET shorter than TS's env schema takes");
    }
    let (Some(issues), Some(code)) = (repo_env("GITHUB_ISSUES_REPO"), repo_env("GITHUB_CODE_REPO")) else {
        return rpc::fallback("github: a repository env TS's schema refuses");
    };
    let Some(redis) = st.redis.as_ref() else {
        return rpc::fallback("github: no REDIS_URL on api-rs (the rate limit and seen ids are in Redis)");
    };
    if std::str::from_utf8(&body).is_err() || body.starts_with(&[0xef, 0xbb, 0xbf]) {
        return rpc::fallback("github: a body request.text() would change (not UTF-8, or a BOM)");
    }
    for h in ["x-github-event", "x-github-delivery", "x-hub-signature-256"] {
        let vals: Vec<_> = headers.get_all(h).iter().collect();
        if vals.len() > 1 || vals.iter().any(|v| !v.as_bytes().iter().all(|b| b.is_ascii() && *b != 0)) {
            return rpc::fallback("github: a header TS reads is repeated or not plain ASCII");
        }
    }
    let now = super::v1::now_ms().timestamp_millis();
    let hit = match super::v1::rate_hit_rule(redis, RATE_KEY, now, RATE_LIMIT, RATE_WINDOW_MS).await {
        Ok(h) => h,
        Err(r) => return rpc::fallback(&r),
    };
    if !hit.ok {
        return super::text(429, "Too many requests");
    }
    let back = |reason: String| async move {
        super::v1::unhit(redis, RATE_KEY, &hit.member).await;
        rpc::fallback(&reason)
    };
    let event = super::header(&headers, "x-github-event").unwrap_or_default();
    let delivery = super::header(&headers, "x-github-delivery").filter(|d| !d.is_empty());
    if let Some(d) = &delivery {
        match seen(redis, d).await {
            Ok(true) => return json_answer(&json!({ "ok": true, "duplicate": true })),
            Ok(false) => {}
            Err(r) => return back(r).await,
        }
    }
    let sig = super::header(&headers, "x-hub-signature-256");
    if !signature_ok(&secret, &body, sig.as_deref()) {
        return super::text(401, "Bad signature");
    }
    let Ok(payload) = serde_json::from_slice::<Value>(&body) else {
        return back("github: a body serde does not read (TS answers Bad JSON or reads it its own way)".into()).await;
    };
    let change = match read_event(&event, &payload, &issues, &code) {
        Ok(c) => c,
        Err(r) => return back(format!("github: {r}")).await,
    };
    let updated = match apply(&st, &change).await {
        Ok(Applied::Done(n)) => n,
        Ok(Applied::Back(r)) => return back(r).await,
        // A database failure after a write is TS's 500 too; before one, TS would retry it all.
        Err(r) => return back(r).await,
    };
    if let Some(d) = &delivery {
        if let Err(e) = remember(redis, d, super::v1::now_ms().timestamp_millis()).await {
            eprintln!("github webhook: seen id not saved: {e}");
        }
    }
    if updated > 0 {
        println!("github webhook: bug reports synced from github event={event} change={} updated={updated} notified=0", change.kind());
    }
    let mut r = json_answer(&json!({ "ok": true, "change": change.kind(), "updated": updated, "notified": 0 }));
    *r.status_mut() = StatusCode::OK;
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_secret_like_load_env() {
        assert_eq!(secret_env(None), Some(None));
        assert_eq!(secret_env(Some("".into())), Some(None));
        assert_eq!(secret_env(Some(" \t\n".into())), Some(None));
        assert_eq!(secret_env(Some("0123456789abcdef".into())), Some(Some("0123456789abcdef".into())));
        assert_eq!(secret_env(Some("\u{a0}".into())), None);
        assert_eq!(secret_env(Some("\u{feff}".into())), None);
    }

    #[test]
    fn hex_like_node_buffer() {
        assert_eq!(node_hex("0aff"), vec![0x0a, 0xff]);
        assert_eq!(node_hex("0af"), vec![0x0a]);
        assert_eq!(node_hex("0azz11"), vec![0x0a]);
        assert_eq!(node_hex(""), Vec::<u8>::new());
    }

    #[test]
    fn signatures() {
        let secret = "a-webhook-secret-of-16+";
        let body = br#"{"action":"closed"}"#;
        let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).unwrap();
        mac.update(body);
        let hex: String = mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect();
        assert!(signature_ok(secret, body, Some(&format!("sha256={hex}"))));
        assert!(signature_ok(secret, body, Some(&format!("sha256={}", hex.to_uppercase()))));
        assert!(signature_ok(secret, body, Some(&format!("sha256={hex}zz"))));
        assert!(!signature_ok(secret, body, Some(&format!("sha1={hex}"))));
        assert!(!signature_ok(secret, body, Some("sha256=00")));
        assert!(!signature_ok(secret, body, None));
    }

    #[test]
    fn events_like_read_github_event() {
        let r = |e: &str, p: Value| read_event(e, &p, "o/issues", "o/code").unwrap();
        assert_eq!(r("issues", json!({"action":"closed","issue":{"number":7,"state_reason":"not_planned"}})), Change::IssueStatus { issue: 7, status: "wont_fix", reopened: false, closed_at: None });
        assert_eq!(r("issues", json!({"action":"labeled","issue":{"number":7},"label":{"name":"In-Progress"}})), Change::IssueStatus { issue: 7, status: "in_progress", reopened: false, closed_at: None });
        assert_eq!(r("issues", json!({"action":"closed","issue":{"number":7},"repository":{"full_name":"o/other"}})), Change::Ignore);
        assert_eq!(r("issues", json!({"action":"closed","issue":{"number":7},"repository":{"full_name":"O/ISSUES"}})), Change::IssueStatus { issue: 7, status: "fixed", reopened: false, closed_at: None });
        assert_eq!(r("push", json!({"ref":"refs/heads/main","after":"0000"})), Change::Ignore);
        assert_eq!(r("push", json!({"ref":"refs/heads/main","after":"abc","repository":{"full_name":"o/code"}})), Change::Release);
        assert_eq!(r("issue_comment", json!({"action":"created","issue":{"number":3},"comment":{"id":9,"author_association":"MEMBER","body":"internal: x","created_at":"2026-12-31T10:00:00Z"}})), Change::Ignore);
        assert_eq!(
            r("issue_comment", json!({"action":"edited","issue":{"number":3},"comment":{"id":9,"author_association":"MEMBER","body":"  Fixed in 1.2  ","created_at":"2026-12-31T10:00:00Z"}})),
            Change::Reply { issue: 3, comment_id: "9".into(), body: Some("Fixed in 1.2".into()), at: "2026-12-31T10:00:00Z".into() }
        );
        assert_eq!(r("issue_comment", json!({"action":"created","issue":{"number":3,"pull_request":{}},"comment":{"id":9,"author_association":"MEMBER","body":"x"}})), Change::Ignore);
        assert!(read_event("issues", &json!({"action":"closed","issue":{"number":1.5}}), "o/i", "o/c").is_err());
    }

    #[test]
    fn statuses_like_next_bug_report_status() {
        assert_eq!(next_status("received", "in_progress", false), Some("in_progress"));
        assert_eq!(next_status("fixed", "in_progress", false), None);
        assert_eq!(next_status("fixed", "in_progress", true), Some("in_progress"));
        assert_eq!(next_status("live", "fixed", false), None);
        assert_eq!(next_status("wont_fix", "wont_fix", false), None);
        assert_eq!(next_status("received", "wont_fix", false), Some("wont_fix"));
    }

    #[test]
    fn dates_only_strict_iso() {
        assert!(js_date("2026-12-31T10:00:00Z").is_ok());
        assert!(js_date("2026-12-31T10:00:00.123Z").is_ok());
        assert!(js_date("2026-12-31 10:00:00").is_err());
        assert!(js_date("2026-12-31T10:00:00+05:30").is_err());
    }
}
