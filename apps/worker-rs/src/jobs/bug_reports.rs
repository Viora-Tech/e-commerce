//! `bug-report-sync`: a copy of `createBugReportSync` (apps/worker/src/bug-report-sync.ts) and
//! `pollBugReports` (packages/core/src/bug-reports/github-sync.ts). Every 15 minutes the GitHub
//! issues of open reports are read again (state, labels, the team's latest public reply, whether
//! the fix reached main) and the changes written as the webhook would. A report that turns fixed
//! or live tells its reporter (`notifyBugReportUpdate`): the platform email (rendered by the TS
//! render step without a store brand, as `SesChannel.send` renders it) and the store's own
//! WhatsApp, with a notification row per WhatsApp send.
//!
//! No `GITHUB_ISSUES_TOKEN`: `{ skipped: 1 }` (TS does not schedule the job then). The token is
//! only sent to GitHub, never logged. `GITHUB_API_URL` points the client elsewhere (tests: a fake
//! server).

use super::back_in_stock::encode_uri_component;
use super::member_alerts::{at, member_access, now_ms, parse_prefs};
use super::Ctx;
use crate::db::Cached;
use crate::deliver::{self, Channel, Deps, SendCache};
use crate::ses::{self, SendResult};
use chrono::{DateTime, Utc};
use deadpool_postgres::Transaction;
use regex::Regex;
use serde_json::{json, Value as Json};
use std::sync::OnceLock;
use uuid::Uuid;

const ISSUES_PER_RUN: i64 = 40;
const MIN_AGE_MS: i64 = 10 * 60_000;
const RELEASE_BRANCH: &str = "main";
const BUG_REPLY_MAX: usize = 4000;
const TEMPLATE: &str = "bug_report_update";
const MAINTAINERS: [&str; 3] = ["OWNER", "MEMBER", "COLLABORATOR"];

// ---- GitHub client (`githubClient`) -----------------------------------------------------------

enum GhErr {
    /// `GithubApiError`: GitHub answered non-2xx (Some) or could not be reached (None).
    Api(Option<u16>),
    /// Anything else (a body that is not JSON): the whole job fails, as in TS.
    Fatal(anyhow::Error),
}

struct Github<'a> {
    http: &'a reqwest::Client,
    token: String,
    base: String,
    code_base: String,
}

struct Issue {
    closed: bool,
    state_reason: Option<String>,
    labels: Vec<String>,
    closed_at: Option<String>,
}

struct Comment {
    id: String,
    body: String,
    association: String,
    created_at: String,
}

impl Github<'_> {
    async fn get(&self, url: &str) -> Result<Json, GhErr> {
        let res = self
            .http
            .get(url)
            .header("Authorization", format!("Bearer {}", self.token))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .header("Content-Type", "application/json")
            .header("User-Agent", format!("{}-bug-reports", super::BRAND_NAME.to_lowercase()))
            .timeout(std::time::Duration::from_secs(15))
            .send()
            .await
            .map_err(|_| GhErr::Api(None))?;
        let status = res.status().as_u16();
        if !res.status().is_success() {
            return Err(GhErr::Api(Some(status)));
        }
        if status == 204 {
            return Ok(Json::Null);
        }
        let text = res.text().await.map_err(|e| GhErr::Fatal(e.into()))?;
        serde_json::from_str(&text).map_err(|e| GhErr::Fatal(anyhow::anyhow!("GitHub answer is not JSON: {e}")))
    }

    async fn issue(&self, n: i32) -> Result<Issue, GhErr> {
        let j = self.get(&format!("{}/issues/{n}", self.base)).await?;
        let labels = j
            .get("labels")
            .and_then(Json::as_array)
            .map(|a| a.iter().map(|l| l.as_str().map(String::from).unwrap_or_else(|| l.get("name").and_then(Json::as_str).unwrap_or("").to_string())).collect())
            .unwrap_or_default();
        Ok(Issue {
            closed: j.get("state").and_then(Json::as_str) == Some("closed"),
            state_reason: j.get("state_reason").and_then(Json::as_str).map(String::from),
            labels,
            closed_at: j.get("closed_at").and_then(Json::as_str).map(String::from),
        })
    }

    async fn comments(&self, n: i32) -> Result<Vec<Comment>, GhErr> {
        let j = self.get(&format!("{}/issues/{n}/comments?per_page=100", self.base)).await?;
        let rows = j.as_array().ok_or_else(|| GhErr::Fatal(anyhow::anyhow!("comments are not a list")))?;
        Ok(rows
            .iter()
            .map(|c| Comment {
                id: c.get("id").map(|v| v.to_string()).unwrap_or_default(),
                body: c.get("body").and_then(Json::as_str).unwrap_or("").to_string(),
                association: c.get("author_association").and_then(Json::as_str).unwrap_or("NONE").to_string(),
                created_at: c.get("created_at").and_then(Json::as_str).unwrap_or("").to_string(),
            })
            .collect())
    }

    async fn closing_commit(&self, n: i32) -> Result<Option<String>, GhErr> {
        let j = self.get(&format!("{}/issues/{n}/events?per_page=100", self.base)).await?;
        let events = j.as_array().ok_or_else(|| GhErr::Fatal(anyhow::anyhow!("events are not a list")))?;
        Ok(events.iter().filter(|e| e.get("event").and_then(Json::as_str) == Some("closed")).last().and_then(|e| e.get("commit_id")).and_then(Json::as_str).map(String::from))
    }

    async fn contains(&self, reference: &str, sha: &str) -> Result<bool, GhErr> {
        let j = self.get(&format!("{}/compare/{}...{}", self.code_base, encode_uri_component(sha), encode_uri_component(reference))).await?;
        Ok(matches!(j.get("status").and_then(Json::as_str), Some("ahead") | Some("identical")))
    }
}

// ---- sync.ts -----------------------------------------------------------------------------------

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

fn slice16(s: &str, n: usize) -> String {
    let mut used = 0;
    let mut out = String::new();
    for c in s.chars() {
        used += c.len_utf16();
        if used > n {
            break;
        }
        out.push(c);
    }
    out
}

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).expect("bug report regex"))
}

const REDACTED: &str = "[redacted]";

/// `scrubSecrets` (scrub.ts). JS's ASCII `\b`, `\w` and `\d` are spelled out; the lookahead of
/// `CODE_BEFORE_WORD` is checked by hand (Rust's regex has none).
pub fn scrub_secrets(text: &str) -> String {
    static BEARER: OnceLock<Regex> = OnceLock::new();
    static GITHUB: OnceLock<Regex> = OnceLock::new();
    static PAIR: OnceLock<Regex> = OnceLock::new();
    static AFTER: OnceLock<Regex> = OnceLock::new();
    static SIX: OnceLock<Regex> = OnceLock::new();
    static BEFORE_TAIL: OnceLock<Regex> = OnceLock::new();
    static HEX: OnceLock<Regex> = OnceLock::new();
    static B64: OnceLock<Regex> = OnceLock::new();
    let b = r"(?-u:\b)";
    let t = re(&BEARER, &format!(r"(?i){b}Bearer\s+[A-Za-z0-9\-._~+/]+=*")).replace_all(text, format!("Bearer {REDACTED}").as_str()).into_owned();
    let t = re(&GITHUB, &format!(r"{b}(?:gh[pousr]_[A-Za-z0-9]{{20,}}|github_pat_[A-Za-z0-9_]{{20,}}){b}")).replace_all(&t, REDACTED).into_owned();
    let t = re(
        &PAIR,
        &format!(r#"(?i)(["']?{b}[0-9A-Za-z_-]*(?:token|secret|passw(?:or)?d|pwd|key|otp|signature|session|cookie|credential|auth)[0-9A-Za-z_-]*["']?\s*[:=]\s*["']?)([^\s"'&,;)}}\]<>\[]+)"#),
    )
    .replace_all(&t, format!("${{1}}{REDACTED}").as_str())
    .into_owned();
    let t = re(&AFTER, &format!(r"(?i){b}(code|otp|pin){b}([^0-9\n]{{0,20}}?){b}[0-9]{{6}}{b}")).replace_all(&t, format!("${{1}}${{2}}{REDACTED}").as_str()).into_owned();
    // CODE_BEFORE_WORD: six digits followed (within 20 non-digits) by code / otp / pin.
    let tail = re(&BEFORE_TAIL, &format!(r"(?i)^[^0-9\n]{{0,20}}{b}(?:code|otp|pin){b}"));
    let mut out = String::new();
    let mut last = 0;
    for m in re(&SIX, &format!(r"{b}[0-9]{{6}}{b}")).find_iter(&t) {
        if tail.is_match(&t[m.end()..]) {
            out.push_str(&t[last..m.start()]);
            out.push_str(REDACTED);
            last = m.end();
        }
    }
    out.push_str(&t[last..]);
    let t = re(&HEX, &format!(r"{b}[0-9a-fA-F]{{33,}}{b}")).replace_all(&out, REDACTED).into_owned();
    re(&B64, r"[A-Za-z0-9+/_-]{33,}={0,2}")
        .replace_all(&t, |c: &regex::Captures| {
            let run = &c[0];
            let random = run.chars().any(|x| x.is_ascii_digit()) && run.chars().any(|x| x.is_ascii_lowercase()) && run.chars().any(|x| x.is_ascii_uppercase());
            if random { REDACTED.to_string() } else { run.to_string() }
        })
        .into_owned()
}

/// `visibleReply`.
fn visible_reply(body: &str, association: &str) -> Option<String> {
    static INTERNAL: OnceLock<Regex> = OnceLock::new();
    if !MAINTAINERS.contains(&association) || re(&INTERNAL, r"(?i)^\s*internal\s*:").is_match(body) {
        return None;
    }
    let text = scrub_secrets(js_trim(body));
    if text.is_empty() {
        return None;
    }
    Some(if len16(&text) > BUG_REPLY_MAX { format!("{}…", slice16(&text, BUG_REPLY_MAX - 1)) } else { text })
}

/// `latestVisibleReply`: (comment id, body, at).
fn latest_visible_reply(mut comments: Vec<Comment>) -> Option<(String, String, String)> {
    comments.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    comments.into_iter().find_map(|c| visible_reply(&c.body, &c.association).map(|body| (c.id, body, c.created_at)))
}

/// `statusFromIssue`.
fn status_from_issue(current: &str, issue: &Issue) -> String {
    let labels: Vec<String> = issue.labels.iter().map(|l| l.to_lowercase()).collect();
    if labels.iter().any(|l| l == "wontfix") || issue.state_reason.as_deref() == Some("not_planned") {
        return "wont_fix".into();
    }
    if issue.closed {
        return if current == "live" { "live" } else { "fixed" }.into();
    }
    if labels.iter().any(|l| l == "in-progress") {
        return "in_progress".into();
    }
    if current == "received" { "received" } else { "in_progress" }.into()
}

fn js_date(s: &str) -> anyhow::Result<DateTime<Utc>> {
    Ok(DateTime::parse_from_rfc3339(s).map_err(|e| anyhow::anyhow!("bad GitHub time {s}: {e}"))?.with_timezone(&Utc))
}

// ---- service.ts --------------------------------------------------------------------------------

struct Row {
    id: Uuid,
    issue: i32,
    status: String,
    fix_sha: Option<String>,
    closed_at: Option<DateTime<Utc>>,
    reply: Option<String>,
    reply_id: Option<String>,
}

/// `BugReportPatch`: None = key left out, Some(None) = set to null.
#[derive(Default)]
struct Patch {
    status: Option<String>,
    closed_at: Option<Option<DateTime<Utc>>>,
    live_at: Option<Option<DateTime<Utc>>>,
    fix_sha: Option<Option<String>>,
    reply: Option<Option<String>>,
    reply_at: Option<Option<DateTime<Utc>>>,
    reply_id: Option<Option<String>>,
}

impl Patch {
    fn is_empty(&self) -> bool {
        self.status.is_none() && self.closed_at.is_none() && self.live_at.is_none() && self.fix_sha.is_none() && self.reply.is_none() && self.reply_at.is_none() && self.reply_id.is_none()
    }
}

async fn begin<'c>(client: &'c mut deadpool_postgres::Object, store: &str) -> anyhow::Result<Transaction<'c>> {
    let tx = client.transaction().await?;
    // rust-api-ok: one transaction per store and write (row-level security needs app.store_id)
    tx.exec("select set_config('app.store_id', $1, true)", &[&store]).await?;
    Ok(tx)
}

async fn open_reports(ctx: &Ctx, store: &str, synced_before: DateTime<Utc>, limit: i64) -> anyhow::Result<Vec<Row>> {
    let mut client = ctx.pool.get().await?;
    let tx = begin(&mut client, store).await?;
    let rows = tx
        .q(
            "select id, github_issue_number, status, fix_commit_sha, closed_at, staff_reply, staff_reply_comment_id from bug_report \
             where github_issue_number is not null and status in ('received', 'in_progress', 'fixed') and (synced_at is null or synced_at < $1) \
             order by synced_at asc nulls first, created_at limit $2",
            &[&synced_before, &limit],
        )
        .await?;
    tx.commit().await?;
    Ok(rows
        .iter()
        .map(|r| Row { id: r.get(0), issue: r.get(1), status: r.get(2), fix_sha: r.get(3), closed_at: r.get(4), reply: r.get(5), reply_id: r.get(6) })
        .collect())
}

/// `writeChange`: (updated, notified).
async fn write_change(ctx: &Ctx, deps: &Deps<'_>, store: &str, id: Uuid, p: &Patch, now: DateTime<Utc>, admin_url: &str) -> anyhow::Result<(i64, i64)> {
    let mut client = ctx.pool.get().await?;
    let tx = begin(&mut client, store).await?;
    let visible = p.status.is_some() || p.reply.is_some();
    let row = tx
        .q_opt(
            "update bug_report set \
               status = case when $2 then $3 else status end, \
               closed_at = case when $4 then $5 else closed_at end, \
               live_at = case when $6 then $7 else live_at end, \
               fix_commit_sha = case when $8 then $9 else fix_commit_sha end, \
               staff_reply = case when $10 then $11 else staff_reply end, \
               staff_reply_at = case when $12 then $13 else staff_reply_at end, \
               staff_reply_comment_id = case when $14 then $15 else staff_reply_comment_id end, \
               status_changed_at = case when $16 then $17 else status_changed_at end, \
               synced_at = $17, updated_at = $17 \
             where id = $1 returning store_id, reporter_user_id, reporter_email, title, status",
            &[
                &id,
                &p.status.is_some(),
                &p.status,
                &p.closed_at.is_some(),
                &p.closed_at.flatten(),
                &p.live_at.is_some(),
                &p.live_at.flatten(),
                &p.fix_sha.is_some(),
                &p.fix_sha.clone().flatten(),
                &p.reply.is_some(),
                &p.reply.clone().flatten(),
                &p.reply_at.is_some(),
                &p.reply_at.flatten(),
                &p.reply_id.is_some(),
                &p.reply_id.clone().flatten(),
                &visible,
                &now,
            ],
        )
        .await?;
    let Some(row) = row else {
        tx.commit().await?;
        return Ok((0, 0));
    };
    let status: String = row.get(4);
    let changed = p.status.is_some() && (status == "fixed" || status == "live");
    let sent = if changed { notify(&tx, deps, row.get(0), &row.get::<_, String>(1), &row.get::<_, String>(2), &row.get::<_, String>(3), &status, admin_url).await? } else { 0 };
    tx.commit().await?;
    Ok((1, sent))
}

/// `notifyBugReportUpdate`: messages sent.
#[allow(clippy::too_many_arguments)]
async fn notify(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, user: &str, email: &str, title: &str, status: &str, admin_url: &str) -> anyhow::Result<i64> {
    let Some((is_owner, _)) = member_access(tx, store, user).await? else { return Ok(0) };
    let raw: Option<Json> = tx.q_opt("select notification_prefs from store_member where store_id = $1 and user_id = $2", &[&store, &user]).await?.and_then(|r| r.get(0));
    let on = parse_prefs(raw.as_ref(), is_owner).get("bugReports");
    if !on.email && !on.whatsapp {
        return Ok(0);
    }
    let srow = tx.q_opt("select name, notifications, contact_email from store where id = $1", &[&store]).await?;
    let store_name: String = srow.as_ref().map(|r| r.get(0)).unwrap_or_else(|| "Unknown store".into());
    let data = json!({
        "customerName": "",
        "totalLabel": "",
        "lines": [],
        "paymentMethodLabel": "",
        "storeName": store_name,
        "bugReport": { "title": title, "status": status },
        "actionUrl": format!("{}/account/bug-reports", admin_url.trim_end_matches('/')),
    });
    let sid = store.to_string();
    let mut sent = 0;
    if on.email {
        if let Some(mut cfg) = ses::platform_ses(&sid)? {
            // The platform transport's channel without a store: no store tag on the send.
            cfg.tags = vec![];
            let body = deps.render.email_plain(TEMPLATE, &data).await?;
            if let SendResult::Sent(_) = ses::send(deps.http, &cfg, email, &body.subject, &body.text, &body.html, &[]).await {
                sent += 1;
            }
        }
    }
    let phone: Option<String> = if on.whatsapp {
        tx.q_opt("select phone from \"user\" where id = $1", &[&user]).await?.and_then(|r| r.get::<_, Option<String>>(0)).filter(|p| !p.is_empty()).map(|p| p.strip_prefix('+').map(String::from).unwrap_or(p))
    } else {
        None
    };
    if let Some(phone) = phone.filter(|p| !p.is_empty()) {
        let notifications: Option<Json> = srow.as_ref().and_then(|r| r.get(1));
        let contact: Option<String> = srow.as_ref().and_then(|r| r.get(2));
        let channels = deliver::store_channels(tx, store, &store_name, notifications.as_ref(), contact).await?;
        let mut cache = SendCache::default();
        for channel in channels.iter().filter(|c| matches!(c, Channel::Whatsapp(_))) {
            let r = deliver::send_prepared(deps, &mut cache, &sid, channel, TEMPLATE, &data, &phone).await?;
            let (st, provider_ref, error) = r.row();
            // rust-api-ok: one row per WhatsApp channel (a store has at most one)
            tx.exec(
                "insert into notification (id, store_id, channel, template, \"to\", status, provider_ref, error) values ($1, $2, $3, $4, $5, $6, $7, $8)",
                &[&Uuid::now_v7(), &store, &channel.id(), &TEMPLATE, &phone, &st, &provider_ref, &error],
            )
            .await?;
            if st == "sent" {
                sent += 1;
            }
        }
    }
    Ok(sent)
}

// ---- pollBugReports ----------------------------------------------------------------------------

/// One report against its issue: the patch, or a GitHub error.
async fn plan(gh: &Github<'_>, row: &Row, now: DateTime<Utc>) -> Result<Patch, GhErr> {
    let fatal = |e: anyhow::Error| GhErr::Fatal(e);
    let issue = gh.issue(row.issue).await?;
    let mut p = Patch::default();
    let status = status_from_issue(&row.status, &issue);
    if status != row.status {
        p.status = Some(status);
    }
    let effective = p.status.clone().unwrap_or_else(|| row.status.clone());
    let has_sha = |s: &Option<String>| s.as_deref().is_some_and(|s| !s.is_empty());
    if effective == "fixed" && !has_sha(&row.fix_sha) {
        p.fix_sha = Some(gh.closing_commit(row.issue).await?);
        p.closed_at = Some(Some(match &issue.closed_at {
            Some(t) if !t.is_empty() => js_date(t).map_err(fatal)?,
            _ => now,
        }));
    }
    let sha = match &p.fix_sha {
        Some(s) => s.clone(),
        None => row.fix_sha.clone(),
    };
    if effective == "fixed" && has_sha(&sha) && gh.contains(RELEASE_BRANCH, sha.as_deref().unwrap_or("")).await? {
        p.status = Some("live".into());
        p.live_at = Some(Some(now));
    }
    if effective == "in_progress" && row.status != "in_progress" && row.closed_at.is_some() {
        p.closed_at = Some(None);
        p.fix_sha = Some(None);
    }
    let reply = latest_visible_reply(gh.comments(row.issue).await?);
    match reply {
        Some((cid, body, at_)) if Some(&cid) != row.reply_id.as_ref() => {
            p.reply = Some(Some(body));
            p.reply_at = Some(Some(js_date(&at_).map_err(fatal)?));
            p.reply_id = Some(Some(cid));
        }
        Some((_, body, _)) if Some(&body) != row.reply.as_ref() => p.reply = Some(Some(body)),
        None if row.reply_id.is_some() => {
            p.reply = Some(None);
            p.reply_at = Some(None);
            p.reply_id = Some(None);
        }
        _ => {}
    }
    Ok(p)
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let env = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    let Some(token) = env("GITHUB_ISSUES_TOKEN") else { return Ok(json!({ "skipped": 1 })) };
    let api = env("GITHUB_API_URL").unwrap_or_else(|| "https://api.github.com".into());
    let api = api.trim_end_matches('/');
    let repo = env("GITHUB_ISSUES_REPO").unwrap_or_else(|| "Viora-Tech/e-commerce".into());
    let code = env("GITHUB_CODE_REPO").unwrap_or_else(|| "Viora-Tech/e-commerce".into());
    let admin_url = env("ADMIN_URL").unwrap_or_else(|| "http://localhost:3200".into());
    let gh = Github { http: &ctx.http, token, base: format!("{api}/repos/{repo}"), code_base: format!("{api}/repos/{code}") };
    let render = crate::render::Renderer::default();
    let deps = Deps { http: &ctx.http, render: &render };
    let now_ms = now_ms();
    let now = at(now_ms);
    let synced_before = at(now_ms - MIN_AGE_MS);
    let (mut updated, mut notified, mut checked, mut failed, mut stopped) = (0i64, 0i64, 0i64, 0i64, false);
    let stores = crate::db::store_ids(&ctx.pool, "select stores_with_bug_reports(true) as id", &[]).await?;
    'stores: for store in &stores {
        let left = ISSUES_PER_RUN - checked;
        if left <= 0 {
            break;
        }
        for row in open_reports(ctx, store, synced_before, left).await? {
            checked += 1;
            match plan(&gh, &row, now).await {
                Ok(p) => {
                    let (u, n) = write_change(ctx, &deps, store, row.id, &p, now, &admin_url).await?;
                    if !p.is_empty() {
                        updated += u;
                        notified += n;
                    }
                }
                Err(GhErr::Fatal(e)) => return Err(e),
                Err(GhErr::Api(status)) => {
                    failed += 1;
                    if matches!(status, Some(401) | Some(403)) {
                        stopped = true;
                        break 'stores;
                    }
                }
            }
        }
    }
    if updated > 0 || failed > 0 {
        eprintln!("bug reports polled updated={updated} notified={notified} checked={checked} failed={failed} stopped={stopped}");
    }
    Ok(json!({ "updated": updated, "notified": notified, "checked": checked, "failed": failed, "stopped": stopped }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrubs_like_ts() {
        assert_eq!(scrub_secrets(r#"Authorization: Bearer abc.def-123"#), r#"Authorization: [redacted] [redacted]"#);
        assert_eq!(scrub_secrets(r#"my password=hunter2 ok"#), r#"my password=[redacted] ok"#);
        assert_eq!(scrub_secrets(r#"your code is 123456"#), r#"your code is [redacted]"#);
        assert_eq!(scrub_secrets(r#"123456 is the otp"#), r#"[redacted] is the otp"#);
        assert_eq!(scrub_secrets(r#"call 123456 later"#), r#"call 123456 later"#);
        assert_eq!(scrub_secrets(r#"ghp_abcdefghijklmnopqrstuvwxyz12"#), r#"[redacted]"#);
        assert_eq!(scrub_secrets(r#"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"#), r#"[redacted]"#);
        assert_eq!(scrub_secrets(r#"x AbCdEfGh12345678AbCdEfGh12345678ZZ y"#), r#"x [redacted] y"#);
        assert_eq!(scrub_secrets(r#"use Bearer xyz now"#), r#"use Bearer [redacted] now"#);
        assert_eq!(scrub_secrets(r#""api_key": "abc123", next"#), r#""api_key": "[redacted]", next"#);
        assert_eq!(scrub_secrets(r#"pin: 654321 and code 111111x"#), r#"pin: [redacted] and code 111111x"#);
        assert_eq!(scrub_secrets(r#"deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"#), r#"[redacted]"#);
        assert_eq!(scrub_secrets(r#"OTP for login 999999."#), r#"OTP for login [redacted]."#);
        assert_eq!(visible_reply("internal: secret", "OWNER"), None);
        assert_eq!(visible_reply(" Fixed it ", "MEMBER").as_deref(), Some("Fixed it"));
        assert_eq!(visible_reply("hi", "NONE"), None);
    }

    #[test]
    fn status_like_ts() {
        let i = |closed, reason: Option<&str>, labels: &[&str]| Issue { closed, state_reason: reason.map(String::from), labels: labels.iter().map(|s| s.to_string()).collect(), closed_at: None };
        assert_eq!(status_from_issue("received", &i(false, None, &[])), "received");
        assert_eq!(status_from_issue("fixed", &i(false, None, &[])), "in_progress");
        assert_eq!(status_from_issue("received", &i(false, None, &["In-Progress"])), "in_progress");
        assert_eq!(status_from_issue("live", &i(true, None, &[])), "live");
        assert_eq!(status_from_issue("received", &i(true, Some("not_planned"), &[])), "wont_fix");
    }
}
