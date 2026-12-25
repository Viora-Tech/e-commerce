//! `inbox-chat-emails` (apps/worker/src/inbox-chat-emails.ts, packages/core/src/inbox/
//! chat-emails.ts and chat-email-rules.ts): the shopper's email when the store answered and
//! they had left (`chat_reply`), the chat's transcript after it closed (`chat_transcript`), and
//! the team's "chats waiting" email (`staff_chat_waiting`). Each conversation is claimed before
//! a send (the timestamp it was last emailed must still be what was read), so ticks never
//! double-send.

use crate::db::Cached;
use super::member_alerts::{alert_members, at, deliver_to_member, now_ms, plain_data, Switches};
use super::Ctx;
use crate::deliver::{message_on, send_one, store_channels, Deps, Notes, SendCache};
use chrono::{TimeZone, Timelike};
use serde_json::{json, Value as Json};
use deadpool_postgres::Transaction;
use tokio_postgres::Row;
use uuid::Uuid;

const MINUTE: i64 = 60_000;
const REPLY_AWAY: i64 = 5 * MINUTE;
const REPLY_GAP: i64 = 30 * MINUTE;
const STAFF_WAIT: i64 = 5 * MINUTE;
const STAFF_GAP: i64 = 30 * MINUTE;
const TRANSCRIPT_SETTLE: i64 = 2 * MINUTE;
const MAX_AGE: i64 = 24 * 60 * MINUTE;
const REPLY_LINES: i64 = 10;
const TRANSCRIPT_LINES: i64 = 60;
const WAITING_LINES: usize = 3;
const WAITING_THREADS: usize = 10;
const INBOX_READ: &str = "inbox.read";

type Ts = chrono::DateTime<chrono::Utc>;

/// The conversation as drizzle reads it: timestamps to the millisecond.
struct Conv {
    id: Uuid,
    status: String,
    last_sender: Option<String>,
    last_message_at: i64,
    unread_shopper: i32,
    unread_staff: i32,
    first_response_at: Option<i64>,
    closed_at: Option<i64>,
    shopper_emailed_at: Option<i64>,
    unanswered_alerted_at: Option<i64>,
    anonymised_at: Option<i64>,
    customer_id: Option<Uuid>,
    contact_name: Option<String>,
    contact_email: Option<String>,
    assignee: Option<String>,
}

fn ms(t: Option<Ts>) -> Option<i64> {
    t.map(|t| t.timestamp_millis())
}

impl Conv {
    fn from_row(r: &Row) -> Conv {
        Conv {
            id: r.get("id"),
            status: r.get("status"),
            last_sender: r.get("last_sender"),
            last_message_at: r.get::<_, Ts>("last_message_at").timestamp_millis(),
            unread_shopper: r.get("unread_shopper"),
            unread_staff: r.get("unread_staff"),
            first_response_at: ms(r.get("first_response_at")),
            closed_at: ms(r.get("closed_at")),
            shopper_emailed_at: ms(r.get("shopper_emailed_at")),
            unanswered_alerted_at: ms(r.get("unanswered_alerted_at")),
            anonymised_at: ms(r.get("anonymised_at")),
            customer_id: r.get("customer_id"),
            contact_name: r.get("contact_name"),
            contact_email: r.get("contact_email"),
            assignee: r.get("assignee_user_id"),
        }
    }
    fn name(&self) -> String {
        self.contact_name.as_deref().map(str::trim).unwrap_or("").to_string()
    }
}

fn quiet_since(emailed: Option<i64>, at: i64, now: i64, gap: i64) -> bool {
    match emailed {
        None => true,
        Some(e) => e < at && now - e >= gap,
    }
}

fn shopper_reply_due(c: &Conv, now: i64) -> bool {
    if c.status != "open" || c.anonymised_at.is_some() {
        return false;
    }
    if !matches!(c.last_sender.as_deref(), Some("staff") | Some("ai")) || c.unread_shopper <= 0 {
        return false;
    }
    let age = now - c.last_message_at;
    if !(REPLY_AWAY..=MAX_AGE).contains(&age) {
        return false;
    }
    quiet_since(c.shopper_emailed_at, c.last_message_at, now, REPLY_GAP)
}

fn transcript_due(c: &Conv, now: i64) -> bool {
    let Some(closed) = c.closed_at else { return false };
    if c.status != "closed" || c.anonymised_at.is_some() {
        return false;
    }
    if c.first_response_at.is_none() && c.last_sender.as_deref() != Some("ai") {
        return false;
    }
    let since = now - closed;
    if !(TRANSCRIPT_SETTLE..=MAX_AGE).contains(&since) {
        return false;
    }
    c.shopper_emailed_at.is_none_or(|e| e < c.last_message_at)
}

fn staff_alert_due(c: &Conv, now: i64) -> bool {
    if c.status != "open" || c.anonymised_at.is_some() {
        return false;
    }
    if c.last_sender.as_deref() != Some("shopper") || c.unread_staff <= 0 {
        return false;
    }
    let age = now - c.last_message_at;
    if !(STAFF_WAIT..=MAX_AGE).contains(&age) {
        return false;
    }
    quiet_since(c.unanswered_alerted_at, c.last_message_at, now, STAFF_GAP)
}

/// JS `Math.round` (half up).
fn js_round(x: f64) -> i64 {
    (x + 0.5).floor() as i64
}

/// `waitingLabel(since, now)`.
fn waiting_label(since: i64, now: i64) -> String {
    let minutes = js_round((now - since) as f64 / MINUTE as f64).max(1);
    if minutes < 60 {
        format!("Waiting {minutes} min")
    } else {
        format!("Waiting {} h", js_round(minutes as f64 / 60.0))
    }
}

/// `formatInZone(at, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' },
/// { timeZone, locale: 'en-IN' })`: "5 Sept, 12:05 pm".
fn time_label(at_ms: i64, zone: chrono_tz::Tz) -> String {
    let t = zone.timestamp_millis_opt(at_ms).single().unwrap_or_else(|| chrono_tz::Asia::Kolkata.timestamp_millis_opt(0).unwrap());
    let month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"][chrono::Datelike::month0(&t) as usize];
    let (pm, h12) = t.hour12();
    format!("{} {month}, {h12}:{:02} {}", chrono::Datelike::day(&t), t.minute(), if pm { "pm" } else { "am" })
}

struct Line {
    from_shopper: bool,
    json: Json,
    at: i64,
}

/// `chatLines`: the newest `limit` visible messages, oldest first, and how many came earlier.
async fn chat_lines(tx: &Transaction<'_>, c: &Conv, limit: i64, shopper: &str, store: &str, zone: chrono_tz::Tz) -> anyhow::Result<(Vec<Line>, i64)> {
    const VISIBLE: &str = r#""inbox_message"."conversation_id" = $1 and "inbox_message"."sender" <> 'system' and "inbox_message"."kind" not in ('note', 'system', 'cart_event')"#;
    let mut rows = tx
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        .q(&format!(r#"select sender, kind, body, payload, created_at from "inbox_message" where {VISIBLE} order by "inbox_message"."id" desc limit $2"#), &[&c.id, &limit])
        .await?;
    let n_rows = rows.len() as i64;
    rows.reverse();
    let mut out = Vec::new();
    for m in &rows {
        let sender: String = m.get(0);
        let kind: String = m.get(1);
        let body: String = m.get(2);
        let payload: Option<Json> = m.get(3);
        let created: i64 = m.get::<_, Ts>(4).timestamp_millis();
        // `chatEmailLine`
        if sender == "system" || ["note", "system", "cart_event"].contains(&kind.as_str()) {
            continue;
        }
        let code = if kind == "discount" { payload.as_ref().and_then(|p| p.get("code")).and_then(Json::as_str).unwrap_or("").to_string() } else { String::new() };
        let label = if !code.is_empty() {
            format!("[Discount code {code}]")
        } else {
            match kind.as_str() {
                "product" => "[Shared a product]".into(),
                "discount" => "[Shared a discount code]".into(),
                "image" => "[Sent a photo]".into(),
                _ => String::new(),
            }
        };
        let trimmed = body.trim();
        let text = if trimmed.is_empty() { label } else { trimmed.to_string() };
        if text.is_empty() {
            continue;
        }
        let from_shopper = sender == "shopper";
        out.push(Line {
            from_shopper,
            json: json!({ "from": if from_shopper { "shopper" } else { "store" }, "name": if from_shopper { shopper } else { store }, "timeLabel": time_label(created, zone), "text": text }),
            at: created,
        });
    }
    let mut earlier = 0;
    if n_rows == limit {
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        let n: i64 = tx.q_one(&format!(r#"select count(*) from "inbox_message" where {VISIBLE}"#), &[&c.id]).await?.get(0);
        earlier = (n - n_rows).max(0);
    }
    Ok((out, earlier))
}

/// `claim`: set the column to now where it still holds what was read (to the millisecond).
async fn claim(tx: &Transaction<'_>, c: &Conv, column: &str, before: Option<i64>, now: i64) -> anyhow::Result<bool> {
    let rows = match before {
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        Some(b) => tx.q(&format!("update inbox_conversation set {column} = $1 where id = $2 and {column} = $3 returning id"), &[&at(now), &c.id, &at(b)]).await?,
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        None => tx.q(&format!("update inbox_conversation set {column} = $1 where id = $2 and {column} is null returning id"), &[&at(now), &c.id]).await?,
    };
    Ok(!rows.is_empty())
}

async fn send_counts(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, now: i64) -> anyhow::Result<(u64, u64, u64)> {
    let srow = tx.q_opt("select apps, timezone, name, notifications, contact_email from store where id = $1", &[&store]).await?;
    let apps: Option<Json> = srow.as_ref().and_then(|r| r.get(0));
    if !super::apps::parse_installed(apps.as_ref()).iter().any(|a| a == "inbox") {
        return Ok((0, 0, 0));
    }
    let zone_name: String = srow.as_ref().and_then(|r| r.get::<_, Option<String>>(1)).unwrap_or_else(|| "Asia/Kolkata".into());
    let zone: chrono_tz::Tz = zone_name.parse().map_err(|_| anyhow::anyhow!("Incorrect time zone {zone_name}"))?;
    let store_name: String = srow.as_ref().and_then(|r| r.get::<_, Option<String>>(2)).unwrap_or_default();
    let notifications: Option<Json> = srow.as_ref().and_then(|r| r.get(3));
    let contact: Option<String> = srow.as_ref().and_then(|r| r.get(4));

    let since = at(now - MAX_AGE);
    let candidates: Vec<Conv> = tx
        .q(
            r#"select id, status, last_sender, last_message_at, unread_shopper, unread_staff, first_response_at, closed_at, shopper_emailed_at, unanswered_alerted_at, anonymised_at, customer_id, contact_name, contact_email, assignee_user_id from "inbox_conversation" where ("inbox_conversation"."anonymised_at" is null and ("inbox_conversation"."last_message_at" > $1 or "inbox_conversation"."closed_at" > $1))
               order by greatest("inbox_conversation"."last_message_at", coalesce("inbox_conversation"."closed_at", "inbox_conversation"."last_message_at")) desc limit 200"#,
            &[&since],
        )
        .await?
        .iter()
        .map(Conv::from_row)
        .collect();

    let fallback = std::env::var("STOREFRONT_URL").unwrap_or_default();
    let origin = crate::order_notify::storefront_origin(tx, store, &fallback).await?;
    let continue_url = format!("{origin}/?chat=open");
    let reply_on = message_on(deps, notifications.as_ref(), "chat_reply").await?;
    let transcript_on = message_on(deps, notifications.as_ref(), "chat_transcript").await?;
    let (mut replies, mut transcripts) = (0, 0);
    let sid = store.to_string();
    // `shopperAddress` reads: every candidate's customer email in one query.
    let customer_ids: Vec<Uuid> = candidates.iter().filter_map(|c| c.customer_id).collect();
    let emails: std::collections::HashMap<Uuid, Option<String>> = if customer_ids.is_empty() {
        Default::default()
    } else {
        tx.q("select id, email from customer where id = any($1)", &[&customer_ids]).await?.iter().map(|r| (r.get(0), r.get(1))).collect()
    };
    for c in &candidates {
        let template = if shopper_reply_due(c, now) {
            "chat_reply"
        } else if transcript_due(c, now) {
            "chat_transcript"
        } else {
            continue;
        };
        if !(if template == "chat_reply" { reply_on } else { transcript_on }) {
            continue;
        }
        // `shopperAddress`: the customer's email, else the chat's contact email.
        let mut to: Option<String> = None;
        if let Some(cu) = c.customer_id {
            to = emails.get(&cu).cloned().flatten().filter(|e| !e.is_empty());
        }
        let to = to.or_else(|| c.contact_email.as_deref().map(str::trim).filter(|e| !e.is_empty()).map(String::from));
        let Some(to) = to else { continue };
        if !claim(tx, c, "shopper_emailed_at", c.shopper_emailed_at, now).await? {
            continue;
        }
        let name = c.name();
        let shopper = if name.is_empty() { "You".to_string() } else { name.clone() };
        let limit = if template == "chat_reply" { REPLY_LINES } else { TRANSCRIPT_LINES };
        let (lines, earlier) = chat_lines(tx, c, limit, &shopper, &store_name, zone).await?;
        if lines.is_empty() {
            continue;
        }
        let mut data = plain_data(&store_name);
        data.insert("customerName".into(), json!(name));
        data.insert("chat".into(), json!({ "contactName": name, "messages": lines.iter().map(|l| l.json.clone()).collect::<Vec<_>>(), "earlier": earlier }));
        data.insert("actionUrl".into(), json!(continue_url));
        let data = Json::Object(data);
        // `sendToShopper`: email channels only.
        let channels = store_channels(tx, store, &store_name, notifications.as_ref(), contact.clone()).await?;
        let mut cache = SendCache::default();
        let mut notes = Notes::default();
        for channel in channels.iter().filter(|ch| ch.is_email()) {
            let r = send_one(tx, deps, &mut cache, &sid, channel, template, &data, &to).await?;
            notes.push(None, channel.id(), template, &to, r.row());
        }
        notes.write(tx, store, false).await?;
        if template == "chat_reply" {
            replies += 1;
        } else {
            transcripts += 1;
        }
    }
    let staff = send_staff_waiting(tx, deps, store, &candidates, now, &store_name, zone, notifications.as_ref()).await?;
    Ok((replies, transcripts, staff))
}

#[allow(clippy::too_many_arguments)]
async fn send_staff_waiting(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, candidates: &[Conv], now: i64, store_name: &str, zone: chrono_tz::Tz, notifications: Option<&Json>) -> anyhow::Result<u64> {
    let due: Vec<&Conv> = candidates.iter().filter(|c| staff_alert_due(c, now)).collect();
    if due.is_empty() || !message_on(deps, notifications, "staff_chat_waiting").await? {
        return Ok(0);
    }
    let members: Vec<_> = alert_members(tx, store, "inboxMessage", INBOX_READ).await?.into_iter().filter(|m| m.prefs.get("inboxMessage").email).collect();
    if members.is_empty() {
        return Ok(0);
    }
    let admin = std::env::var("ADMIN_URL").unwrap_or_default();
    let admin = admin.trim_end_matches('/');
    let mut threads: Vec<(&Conv, Json)> = Vec::new();
    for c in due {
        if !claim(tx, c, "unanswered_alerted_at", c.unanswered_alerted_at, now).await? {
            continue;
        }
        let name = [c.contact_name.as_deref(), c.contact_email.as_deref()].into_iter().flatten().map(str::trim).find(|s| !s.is_empty()).unwrap_or("A visitor").to_string();
        let (lines, _) = chat_lines(tx, c, (WAITING_LINES * 3) as i64, &name, store_name, zone).await?;
        let last_store = lines.iter().rposition(|l| !l.from_shopper);
        let start = last_store.map(|i| i + 1).unwrap_or(0);
        let after = &lines[start.min(lines.len())..];
        let waiting: Vec<Json> = after[after.len().saturating_sub(WAITING_LINES)..].iter().map(|l| l.json.clone()).collect();
        let since = lines.get(start).map(|l| l.at).unwrap_or(c.last_message_at);
        threads.push((
            c,
            json!({ "name": name, "messages": waiting, "waitingLabel": waiting_label(since, now), "url": format!("{admin}/sales-channels/inbox/conversations?id={}", c.id) }),
        ));
    }
    let mut sent = 0;
    for m in &members {
        let mine: Vec<&Json> = threads.iter().filter(|(c, _)| c.assignee.as_deref().is_none_or(|a| a.is_empty() || a == m.user_id)).map(|(_, t)| t).collect();
        if mine.is_empty() {
            continue;
        }
        let shown: Vec<Json> = mine.iter().take(WAITING_THREADS).map(|t| (*t).clone()).collect();
        let mut data = plain_data(store_name);
        data.insert("chatWaiting".into(), json!({ "threads": shown, "more": mine.len() - shown.len() }));
        data.insert("actionUrl".into(), json!(format!("{admin}/sales-channels/inbox/conversations")));
        deliver_to_member(tx, deps, store, "staff_chat_waiting", &m.email, m.phone.as_deref(), Switches { email: true, whatsapp: false, push: false }, &Json::Object(data)).await?;
        sent += 1;
    }
    Ok(sent)
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = crate::db::store_ids(&ctx.pool, "select stores_with_inbox_chat_emails() as id", &[]).await?;
    let render = crate::render::Renderer::default();
    let deps = Deps { http: &ctx.http, render: &render };
    let now = now_ms();
    let (mut replies, mut transcripts, mut staff) = (0, 0, 0);
    for store in &stores {
        let out: anyhow::Result<(u64, u64, u64)> = async {
            let sid: Uuid = store.parse()?;
            let mut client = ctx.pool.get().await?;
            let tx = client.transaction().await?;
            // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
            tx.exec("select set_config('app.store_id', $1, true)", &[&store]).await?;
            let n = send_counts(&tx, &deps, sid, now).await?;
            tx.commit().await?;
            Ok(n)
        }
        .await;
        match out {
            Ok((a, b, c)) => {
                replies += a;
                transcripts += b;
                staff += c;
            }
            Err(e) => eprintln!("inbox chat emails failed {store}: {e:#}"),
        }
    }
    if replies + transcripts + staff > 0 {
        eprintln!("inbox chat emails sent replies {replies} transcripts {transcripts} staff {staff}");
    }
    Ok(json!({ "stores": stores.len(), "replies": replies, "transcripts": transcripts, "staff": staff }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_like_ts() {
        let t = |s: &str| chrono::DateTime::parse_from_rfc3339(s).unwrap().timestamp_millis();
        let ist = chrono_tz::Asia::Kolkata;
        assert_eq!(time_label(t("2026-12-05T18:30:00Z"), ist), "6 Dec, 12:00 am");
        assert_eq!(time_label(t("2026-09-05T06:35:00Z"), ist), "5 Sept, 12:05 pm");
        assert_eq!(time_label(t("2026-12-05T07:05:00Z"), ist), "5 Dec, 12:35 pm");
        assert_eq!(waiting_label(0, 30_000), "Waiting 1 min");
        assert_eq!(waiting_label(0, 90 * MINUTE), "Waiting 2 h");
    }
}
