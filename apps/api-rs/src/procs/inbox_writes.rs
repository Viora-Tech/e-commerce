//! Inbox, the staff side (routers/inbox.ts + packages/core/src/inbox): the list, one thread, the
//! customer panel, replies and notes, read marks, assignment, take-over, Open/Closed/Blocked,
//! "Typing…", settings and practice-scenario picks, the Shopify facts copy and the AI switch.
//! Each runs in the store transaction `main.rs` opens; a change writes its activity row like
//! `recordChange` (the paths TS's catalogue counts as changes, see [`RECORDED`]).
//!
//! Live updates go out on Redis pub/sub after the transaction commits, on the channels and with
//! the JSON TS's `publishInboxEvents` sends (`inbox:{storeId}` for staff, `conv:{id}` for the
//! shopper; see [`super::inbox_pub`]).
//!
//! Hands back before writing (and before any rate-limit hit): input Zod would refuse, a missing
//! `SETTINGS_SECRET` (TS reads it up front), no Redis where TS counts a rate limit, a template
//! reply (WhatsApp template schema), an open cart in the panel (`getCart` is not ported), text
//! whose JS slicing or case folding Rust cannot copy byte for byte.
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};

use super::inbox_pub::{publish_after_commit, Event};
use super::tables::{INBOX_CONVERSATION as CONV, INBOX_MESSAGE as MSG};
use super::writes::{record_change, NEW_ID_SQL};
use super::zparse::{parse_fieldwise, safe_parse};
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::{encode, Out, RpcError, V};
use crate::{konst, zprog, Ctx};

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}
const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("inbox.list", read("inbox.read")),
    ("inbox.get", read("inbox.read")),
    ("inbox.panel", read("inbox.read")),
    ("inbox.markSeen", write("inbox.read")),
    ("inbox.assign", write("inbox.reply")),
    ("inbox.takeOver", write("inbox.reply")),
    ("inbox.setStatus", write("inbox.reply")),
    ("inbox.typing", read("inbox.reply")),
    ("inbox.send", write("inbox.reply")),
    ("inbox.settings.save", write("inbox.manage")),
    ("inbox.training.choose", write("inbox.manage")),
    ("inbox.knowledge.bringOver", write("inbox.manage")),
    // canDetached on TS: never queued for approval.
    ("inbox.aiAvailable", Spec { required: None, any: &["inbox.read"], write: true }),
];

/// The paths TS's activity log keeps (`recordedPath`): the rest are reads or `NOT_A_CHANGE`.
const RECORDED: &[&str] = &["inbox.assign", "inbox.takeOver", "inbox.setStatus", "inbox.send", "inbox.settings.save", "inbox.training.choose", "inbox.knowledge.bringOver"];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    let r = match path {
        "inbox.list" => list(ctx, &i).await,
        "inbox.get" => get(ctx, &i).await,
        "inbox.panel" => panel(ctx, &i).await,
        "inbox.markSeen" => mark_seen(ctx, &i).await,
        "inbox.assign" => assign(ctx, &i).await,
        "inbox.takeOver" => take_over(ctx, &i).await,
        "inbox.setStatus" => set_status(ctx, &i).await,
        "inbox.typing" => typing(ctx, &i).await,
        "inbox.send" => send(ctx, &i).await,
        "inbox.settings.save" => settings_save(ctx, &i).await,
        "inbox.training.choose" => training_choose(ctx, &i).await,
        "inbox.knowledge.bringOver" => bring_over(ctx).await,
        "inbox.aiAvailable" => ai_available(ctx).await,
        _ => return None,
    };
    if let Ok(v) = &r {
        if RECORDED.contains(&path) {
            record_change(ctx, path, &i, v).await;
        }
    }
    Some(r)
}

// ---- small helpers --------------------------------------------------------------------------

fn fb(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}
fn err(code: &'static str, status: u16, msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}
/// `refusal`: an `InboxError` reaches the admin as its own words (`*_NOT_FOUND` → 404, else 412).
fn not_found(msg: &str) -> Out {
    err("NOT_FOUND", 404, msg)
}
fn refused(msg: &str) -> Out {
    err("PRECONDITION_FAILED", 412, msg)
}
fn now_ms() -> DateTime<Utc> {
    let n = Utc::now();
    DateTime::from_timestamp_millis(n.timestamp_millis()).unwrap_or(n)
}
fn ok() -> V {
    V::obj().set("ok", true).build()
}
fn to_json(v: &V) -> Value {
    encode(v, &mut vec![], &mut vec![])
}
fn store_id(ctx: &Ctx<'_>) -> String {
    ctx.scope.member.store_id.to_string()
}
fn uid(s: &str) -> R<uuid::Uuid> {
    s.parse().map_err(|_| fb("input: uuid"))
}
fn is_ws(c: char) -> bool {
    super::ai_client::is_js_ws(c)
}
fn js_trim(s: &str) -> &str {
    s.trim_matches(is_ws)
}
fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}
/// `s.slice(0, n)`; None when the cut would split a surrogate pair (TS keeps half of it).
fn js_slice(s: &str, n: usize) -> Option<String> {
    let mut out = String::new();
    let mut used = 0usize;
    for ch in s.chars() {
        let w = ch.len_utf16();
        if used + w > n {
            return if used == n { Some(out) } else { None };
        }
        used += w;
        out.push(ch);
    }
    Some(out)
}

const UUID_RE: &str = r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$";

fn uuid_node() -> Value {
    json!({ "t": "str", "ops": [{ "re": UUID_RE }] })
}

/// The input through a Zod program; anything Zod refuses (or Rust cannot run) goes to TS.
fn parse_with(prog: &Value, i: &In) -> R<Value> {
    match safe_parse(prog, i.raw()) {
        Ok(Some(v)) => Ok(v),
        Ok(None) => Err(fb("input: Zod refuses it (TS answers its own 400)")),
        Err(why) => Err(fb(format!("input: {why}"))),
    }
}

/// `z.object({ id: z.uuid() })`.
fn id_input(i: &In) -> R<uuid::Uuid> {
    let v = parse_with(&json!({ "t": "obj", "mode": "strip", "keys": [["id", uuid_node()]] }), i)?;
    uid(v["id"].as_str().unwrap_or(""))
}

/// `requireInstalled`.
async fn installed(ctx: &Ctx<'_>) -> R<()> {
    super::kit::require_app(ctx, "inbox", "Install the Inbox app first").await
}

/// `settingsSecret()`, which TS reads before the handler's first query.
fn secret(ctx: &Ctx<'_>) -> R<String> {
    ctx.keys.current.clone().ok_or_else(|| fb("no SETTINGS_SECRET in api-rs"))
}

/// `decryptCustomerPhone(value, secret)`: the current key only (no previous keys, as TS passes none).
fn decrypt_current(ctx: &Ctx<'_>, value: Option<String>) -> R<V> {
    let ring = crate::crypto::Keyring { current: ctx.keys.current.clone(), previous: vec![] };
    match crate::crypto::decrypt_phone(value, &ring) {
        Ok(v) => Ok(v.map(V::S).unwrap_or(V::Null)),
        Err(why) => Err(fb(format!("phone: {why}"))),
    }
}

/// `checkRateLimit(context.rateLimit, key, rule)`: Ok(None) inside, Ok(Some(retry ms)) over.
async fn hit_limit(ctx: &Ctx<'_>, key: &str, max: i64, window_ms: i64) -> R<Option<i64>> {
    let rd = ctx.redis.ok_or_else(|| fb("no REDIS_URL (Inbox rate limit)"))?;
    crate::ba::limit::sliding(rd, key, max, window_ms).await.map_err(|e| fb(format!("Inbox rate limit: {e}")))
}

// ---- rows -----------------------------------------------------------------------------------

/// `loadConversation`: the whole row, or `Conversation not found`.
async fn load(ctx: &Ctx<'_>, id: &uuid::Uuid) -> R<tokio_postgres::Row> {
    let sql = format!(r#"{} where "inbox_conversation"."id" = $1"#, CONV.select());
    query_opt_c(ctx, &sql, &[id]).await?.ok_or_else(|| not_found("Conversation not found"))
}

fn conv_field<'a>(fields: &'a [(String, V)], k: &str) -> &'a V {
    super::field(fields, k)
}
fn vstr(v: &V) -> Option<&str> {
    match v {
        V::S(s) => Some(s),
        _ => None,
    }
}

/// `messageView`.
pub(super) fn message_view(m: &tokio_postgres::Row) -> V {
    let f = MSG.fields(m);
    let g = |k: &str| super::field(&f, k).clone();
    V::obj()
        .set("id", g("id"))
        .set("conversationId", g("conversationId"))
        .set("sender", g("sender"))
        .set("memberUserId", g("memberUserId"))
        .set("kind", g("kind"))
        .set("body", g("body"))
        .set("payload", g("payload"))
        .set("clientId", g("clientId"))
        .set("deliveryStatus", g("deliveryStatus"))
        .set("createdAt", g("createdAt"))
        .build()
}

/// `shopperMessageOf`.
fn shopper_message(m: &tokio_postgres::Row) -> V {
    let f = MSG.fields(m);
    let g = |k: &str| super::field(&f, k).clone();
    V::obj()
        .set("id", g("id"))
        .set("sender", g("sender"))
        .set("kind", g("kind"))
        .set("body", g("body"))
        .set("payload", g("payload"))
        .set("clientId", g("clientId"))
        .set("createdAt", g("createdAt"))
        .build()
}

fn store_channel(ctx: &Ctx<'_>) -> String {
    format!("inbox:{}", store_id(ctx))
}
fn conv_channel(id: &str) -> String {
    format!("conv:{id}")
}

/// `conversationEvent(c)` on the store channel (`statusEvents`).
fn status_event(ctx: &Ctx<'_>, c: &[(String, V)]) -> Event {
    let ev = V::obj()
        .set("type", "conversation")
        .set("conversationId", conv_field(c, "id").clone())
        .set("status", conv_field(c, "status").clone())
        .set("unreadStaff", conv_field(c, "unreadStaff").clone())
        .build();
    (store_channel(ctx), to_json(&ev))
}

// ---- appendMessage ----------------------------------------------------------------------------

struct Append<'a> {
    sender: &'a str,
    kind: &'a str,
    body: String,
    payload: Option<Value>,
    member: Option<String>,
    client_id: Option<String>,
    delivery: Option<&'a str>,
}

/// `previewOf(body)`; None when the cut would split a surrogate pair.
fn preview_of(body: &str) -> Option<String> {
    let mut line = String::new();
    let mut ws = false;
    for ch in body.chars() {
        if is_ws(ch) {
            ws = true;
        } else {
            if ws && !line.is_empty() {
                line.push(' ');
            }
            ws = false;
            line.push(ch);
        }
    }
    if js_len(&line) > 140 {
        Some(format!("{}…", js_slice(&line, 139)?))
    } else {
        Some(line)
    }
}

/// `previewFor(m)`: the text, else a label for a card.
fn preview_for(kind: &str, body: &str) -> Option<String> {
    if !js_trim(body).is_empty() {
        return preview_of(body);
    }
    Some(match kind {
        "product" => "[Product]",
        "discount" => "[Discount]",
        "image" => "[Image]",
        "cart_event" => "[Cart]",
        _ => "",
    }.to_string())
}

/// `appendMessage` for staff and system lines (the only senders here): the message row and
/// whether it is new. Pure checks (length, preview) are the caller's, done before any write.
async fn append(ctx: &Ctx<'_>, conv_id: &uuid::Uuid, first_response: bool, m: &Append<'_>, preview: Option<String>, now: DateTime<Utc>) -> R<(tokio_postgres::Row, bool)> {
    let sql = format!(
        r#"insert into "inbox_message" ("id", "store_id", "conversation_id", "sender", "member_user_id", "kind", "body", "payload", "client_id", "external_id", "delivery_status", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, null, $9, $10) on conflict ("conversation_id", "client_id") do nothing returning {}"#,
        MSG.cols.iter().map(|(_, e)| *e).collect::<Vec<_>>().join(", ")
    );
    let inserted = query_opt_c(ctx, &sql, &[&ctx.scope.member.store_id, conv_id, &m.sender, &m.member, &m.kind, &m.body, &m.payload, &m.client_id, &m.delivery, &now]).await?;
    let Some(row) = inserted else {
        let sql = format!(r#"{} where ("inbox_message"."conversation_id" = $1 and "inbox_message"."client_id" = $2)"#, MSG.select());
        let cid = m.client_id.clone().unwrap_or_default();
        let existing = query_opt_c(ctx, &sql, &[conv_id, &cid]).await?;
        return match existing {
            Some(r) => Ok((r, false)),
            None => Err(refused("Message could not be stored")),
        };
    };
    let message_id: uuid::Uuid = row.get(0);
    let visible = m.kind != "note";
    let counts = m.sender == "staff" && visible;
    if counts {
        let preview = preview.ok_or_else(|| fb("preview"))?;
        exec_c(
            ctx,
            r#"update "inbox_conversation" set "updated_at" = $2, "last_message_at" = $2, "last_message_preview" = $3, "last_sender" = $4, "unread_shopper" = "inbox_conversation"."unread_shopper" + 1, "unread_staff" = 0, "needs_human" = false, "staff_seen_message_id" = $5, "first_response_at" = case when $6 then "inbox_conversation"."first_response_at" else $2 end where "inbox_conversation"."id" = $1"#,
            &[conv_id, &now, &preview, &m.sender, &message_id, &first_response],
        )
        .await?;
    } else {
        // A note or a system line: only `updatedAt` (no preview, no counters).
        exec_c(ctx, r#"update "inbox_conversation" set "updated_at" = $2 where "inbox_conversation"."id" = $1"#, &[conv_id, &now]).await?;
    }
    Ok((row, true))
}

/// A system line (`assigned`, `closed`, …): no client id, so always new.
async fn system_line(ctx: &Ctx<'_>, conv_id: &uuid::Uuid, first_response: bool, payload: Value, now: DateTime<Utc>) -> R<()> {
    let m = Append { sender: "system", kind: "system", body: String::new(), payload: Some(payload), member: None, client_id: None, delivery: None };
    append(ctx, conv_id, first_response, &m, None, now).await.map(|_| ())
}

// ---- inbox.list -------------------------------------------------------------------------------

const VIEWS: [&str; 8] = ["open", "needs_person", "mine", "unassigned", "unread", "closed", "all", "blocked"];
const CHANNELS: [&str; 4] = ["web", "whatsapp", "instagram", "messenger"];

const SUMMARY_COLS: &str = r#"c."id", c."channel", c."status", c."blocked_reason", c."customer_id", c."contact_name", c."contact_email", cu."name", cu."email", c."contact_verified", c."assignee_user_id", c."last_message_at", c."last_message_preview", c."last_sender", c."unread_staff", c."needs_human", c."handoff_summary", c."created_at""#;

/// `summaryOf`: the list row (columns as [`SUMMARY_COLS`]).
fn summary_of(r: &tokio_postgres::Row) -> Vec<(String, V)> {
    let c = |i: usize| super::cell(r, i);
    let or = |a: V, b: V| if matches!(a, V::Null) { b } else { a };
    vec![
        ("id".into(), c(0)),
        ("channel".into(), c(1)),
        ("status".into(), c(2)),
        ("blockedReason".into(), c(3)),
        ("customerId".into(), c(4)),
        ("name".into(), or(c(7), c(5))),
        ("email".into(), or(c(8), c(6))),
        ("contactVerified".into(), c(9)),
        ("assigneeUserId".into(), c(10)),
        ("lastMessageAt".into(), c(11)),
        ("lastMessagePreview".into(), c(12)),
        ("lastSender".into(), c(13)),
        ("unreadStaff".into(), c(14)),
        ("needsHuman".into(), c(15)),
        ("handoffSummary".into(), c(16)),
        ("createdAt".into(), c(17)),
    ]
}

/// `inbox.list` (`listConversations`): one page of a tab, newest activity first, with search.
async fn list(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let prog = json!({ "t": "obj", "mode": "strip", "keys": [
        ["view", { "t": "def", "inner": { "t": "enum", "vals": VIEWS }, "val": "open" }],
        ["search", { "t": "opt", "inner": { "t": "str", "ops": [{ "max": 200 }] } }],
        ["channel", { "t": "opt", "inner": { "t": "enum", "vals": CHANNELS } }],
        ["cursor", { "t": "opt", "inner": { "t": "obj", "mode": "strip", "keys": [["lastMessageAt", { "t": "date" }], ["id", uuid_node()]] } }],
    ]});
    let input = parse_with(&prog, i)?;
    let secret = secret(ctx)?;
    installed(ctx).await?;
    let view = input["view"].as_str().unwrap_or("open").to_string();
    let user = ctx.scope.member.user_id.clone();
    let mut sql = format!(r#"select {SUMMARY_COLS} from "inbox_conversation" c left join "customer" cu on cu."id" = c."customer_id" where "#);
    let mut ps: Vec<Box<dyn tokio_postgres::types::ToSql + Sync + Send>> = Vec::new();
    let p = |v: Box<dyn tokio_postgres::types::ToSql + Sync + Send>, ps: &mut Vec<Box<dyn tokio_postgres::types::ToSql + Sync + Send>>| {
        ps.push(v);
        format!("${}", ps.len())
    };
    let mut parts: Vec<String> = Vec::new();
    parts.push(match view.as_str() {
        "open" => r#"c."status" = 'open'"#.to_string(),
        "needs_person" => r#"(c."status" = 'open' and c."needs_human" = true)"#.to_string(),
        "mine" => format!(r#"(c."status" = 'open' and c."assignee_user_id" = {})"#, p(Box::new(user.clone()), &mut ps)),
        "unassigned" => r#"(c."status" = 'open' and c."assignee_user_id" is null)"#.to_string(),
        "unread" => r#"(c."status" = 'open' and c."unread_staff" > 0)"#.to_string(),
        "closed" => r#"c."status" = 'closed'"#.to_string(),
        "all" => r#"c."status" in ('open', 'closed')"#.to_string(),
        _ => r#"c."status" = 'blocked'"#.to_string(),
    });
    if let Some(ch) = input.get("channel").and_then(Value::as_str) {
        parts.push(format!(r#"c."channel" = {}"#, p(Box::new(ch.to_string()), &mut ps)));
    }
    if let Some(raw) = input.get("search").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        let q = js_trim(raw).to_string();
        if !q.is_empty() {
            let like = format!("%{}%", q.chars().filter(|c| !matches!(c, '%' | '_' | '\\')).collect::<String>());
            let l = p(Box::new(like), &mut ps);
            let mut or = vec![
                format!(r#"c."contact_name" ilike {l}"#),
                format!(r#"c."contact_email" ilike {l}"#),
                format!(r#"cu."name" ilike {l}"#),
                format!(r#"cu."email" ilike {l}"#),
                format!(r#"exists (select 1 from "inbox_message" where "inbox_message"."conversation_id" = c."id" and "inbox_message"."body" ilike {l})"#),
            ];
            let order_no = {
                let t = q.strip_prefix('#').unwrap_or(&q);
                (!t.is_empty() && t.len() <= 9 && t.bytes().all(|b| b.is_ascii_digit())).then(|| t.parse::<i32>().ok()).flatten()
            };
            if let Some(n) = order_no {
                or.push(format!(r#"exists (select 1 from "order" where "order"."customer_id" = c."customer_id" and "order"."number" = {})"#, p(Box::new(n), &mut ps)));
            }
            let digits = crate::crypto::phone_digits(&q);
            if digits.len() >= 6 {
                let last10: String = digits.chars().skip(digits.len().saturating_sub(10)).collect();
                let a = p(Box::new(crate::crypto::phone_blind_index(&last10, &secret)), &mut ps);
                let b = p(Box::new(crate::crypto::phone_blind_index(&digits, &secret)), &mut ps);
                or.push(format!(r#"c."contact_phone_index" = {a}"#));
                or.push(format!(r#"cu."phone_index" = {b}"#));
            }
            parts.push(format!("({})", or.join(" or ")));
        }
    }
    if let Some(cur) = input.get("cursor").filter(|c| c.is_object()) {
        let at = cur["lastMessageAt"].as_str().and_then(|s| DateTime::parse_from_rfc3339(s).ok()).map(|d| d.with_timezone(&Utc)).ok_or_else(|| fb("cursor date"))?;
        let id = uid(cur["id"].as_str().unwrap_or(""))?;
        let a = p(Box::new(at), &mut ps);
        let b = p(Box::new(id), &mut ps);
        parts.push(format!(r#"(c."last_message_at" < {a} or (c."last_message_at" = {a} and c."id" < {b}))"#));
    }
    sql.push_str(&parts.join(" and "));
    sql.push_str(r#" order by c."last_message_at" desc, c."id" desc limit 31"#);
    let refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = ps.iter().map(|b| b.as_ref() as &(dyn tokio_postgres::types::ToSql + Sync)).collect();
    // rust-api-ok: built from fixed fragments; every value is a parameter
    let rows = query_c(ctx, &sql, &refs).await?;
    let page: Vec<Vec<(String, V)>> = rows.iter().take(30).map(summary_of).collect();
    let next = match (rows.len() > 30, page.last()) {
        (true, Some(last)) => V::obj().set("lastMessageAt", super::field(last, "lastMessageAt").clone()).set("id", super::field(last, "id").clone()).build(),
        _ => V::Null,
    };
    Ok(V::obj().set("rows", V::A(page.into_iter().map(V::O).collect())).set("nextCursor", next).build())
}

// ---- inbox.get --------------------------------------------------------------------------------

/// `inbox.get`: one conversation with the newest page of its thread (notes included), or older.
async fn get(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let prog = json!({ "t": "obj", "mode": "strip", "keys": [["id", uuid_node()], ["beforeId", { "t": "opt", "inner": uuid_node() }]] });
    let input = parse_with(&prog, i)?;
    let _ = secret(ctx)?;
    installed(ctx).await?;
    let id = uid(input["id"].as_str().unwrap_or(""))?;
    let before = match input.get("beforeId").and_then(Value::as_str) {
        Some(b) => Some(uid(b)?),
        None => None,
    };
    let sql = format!(
        r#"select {SUMMARY_COLS}, c."contact_phone", c."started_url", c."first_response_at", c."closed_at", c."shopper_seen_message_id", c."ai_paused_at", c."session_expires_at" from "inbox_conversation" c left join "customer" cu on cu."id" = c."customer_id" where c."id" = $1"#
    );
    let Some(row) = query_opt_c(ctx, &sql, &[&id]).await? else { return Err(not_found("Conversation not found")) };
    let msql = format!(
        r#"{} where ("inbox_message"."conversation_id" = $1 and ($2::uuid is null or "inbox_message"."id" < $2)) order by "inbox_message"."id" desc limit 51"#,
        MSG.select()
    );
    let mut msgs = query_c(ctx, &msql, &[&id, &before]).await?;
    let has_more = msgs.len() > 50;
    msgs.truncate(50);
    msgs.reverse();
    let senders = query_c(ctx, r#"select distinct "sender" from "inbox_message" where ("inbox_message"."conversation_id" = $1 and "inbox_message"."sender" in ('ai', 'staff'))"#, &[&id]).await?;
    let has = |s: &str| senders.iter().any(|r| r.get::<_, String>(0) == s);
    let mut conv = summary_of(&row);
    let ai_active = row.get::<_, String>(2) == "open" && !row.get::<_, bool>(15) && row.get::<_, Option<DateTime<Utc>>>(23).is_none() && has("ai") && !has("staff");
    conv.push(("contactPhone".into(), decrypt_current(ctx, row.get(18))?));
    conv.push(("startedUrl".into(), super::cell(&row, 19)));
    conv.push(("firstResponseAt".into(), super::cell(&row, 20)));
    conv.push(("closedAt".into(), super::cell(&row, 21)));
    conv.push(("shopperSeenMessageId".into(), super::cell(&row, 22)));
    conv.push(("replyWindowEndsAt".into(), super::cell(&row, 24)));
    conv.push(("aiActive".into(), V::Bool(ai_active)));
    // `messageCards(found.messages)`: the products and codes the thread's cards point at.
    let card_in: Vec<Value> = msgs
        .iter()
        .map(|m| json!({ "kind": m.get::<_, String>(5), "payload": m.get::<_, Option<Value>>(7).unwrap_or(Value::Null) }))
        .collect();
    let cards = super::kit_batch15::inbox_cards(ctx, In::new(json!({ "messages": card_in }))).await?;
    Ok(V::obj()
        .set("conversation", V::O(conv))
        .set("messages", V::A(msgs.iter().map(message_view).collect()))
        .set("hasMore", has_more)
        .set("cards", cards)
        .build())
}

// ---- read marks, assignment, take-over, status --------------------------------------------------

/// `inbox.markSeen` (`markStaffSeen`): nothing in the thread is unread for staff any more.
async fn mark_seen(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let id = id_input(i)?;
    installed(ctx).await?;
    let last: Option<uuid::Uuid> = query_opt_c(ctx, r#"select "id" from "inbox_message" where "inbox_message"."conversation_id" = $1 order by "inbox_message"."id" desc limit 1"#, &[&id]).await?.map(|r| r.get(0));
    exec_c(ctx, r#"update "inbox_conversation" set "unread_staff" = 0, "staff_seen_message_id" = $2 where "inbox_conversation"."id" = $1"#, &[&id, &last]).await?;
    let ev = json!({ "type": "seen", "conversationId": id.to_string(), "by": "staff", "messageId": last.map(|l| l.to_string()) });
    publish_after_commit(vec![(conv_channel(&id.to_string()), ev.clone()), (store_channel(ctx), ev)]);
    Ok(ok())
}

/// `inbox.assign` (`assignConversation`): to a member of the store (only they are told), or nobody.
async fn assign(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let prog = json!({ "t": "obj", "mode": "strip", "keys": [["id", uuid_node()], ["assigneeUserId", { "t": "nullable", "inner": { "t": "str", "ops": [{ "min": 1 }, { "max": 64 }] } }]] });
    let input = parse_with(&prog, i)?;
    installed(ctx).await?;
    let id = uid(input["id"].as_str().unwrap_or(""))?;
    let to: Option<String> = input.get("assigneeUserId").and_then(Value::as_str).map(String::from);
    if !input.as_object().is_some_and(|o| o.contains_key("assigneeUserId")) {
        return Err(fb("input: assigneeUserId missing"));
    }
    let row = load(ctx, &id).await?;
    if let Some(u) = &to {
        let m = query_opt_c(ctx, r#"select "id" from "store_member" where ("store_member"."user_id" = $1 and "store_member"."status" = 'active')"#, &[u]).await?;
        if m.is_none() {
            return Err(refused("That person is not on this store"));
        }
    }
    let fields = CONV.fields(&row);
    let current = vstr(conv_field(&fields, "assigneeUserId")).map(String::from);
    let out = if current == to {
        fields
    } else {
        let now = now_ms();
        exec_c(ctx, r#"update "inbox_conversation" set "assignee_user_id" = $2, "updated_at" = $3 where "inbox_conversation"."id" = $1"#, &[&id, &to, &now]).await?;
        let first = !matches!(conv_field(&fields, "firstResponseAt"), V::Null);
        let payload = json!({ "event": if to.is_some() { "assigned" } else { "unassigned" }, "to": to, "by": ctx.scope.member.user_id });
        system_line(ctx, &id, first, payload, now).await?;
        CONV.fields(&load(ctx, &id).await?)
    };
    publish_after_commit(vec![status_event(ctx, &out)]);
    Ok(V::O(out))
}

/// `inbox.takeOver` (`takeOverConversation`): the AI agent stays quiet in this chat from now on.
async fn take_over(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let id = id_input(i)?;
    installed(ctx).await?;
    let now = now_ms();
    let sql = format!(
        r#"update "inbox_conversation" set "ai_paused_at" = $2, "updated_at" = $2 where ("inbox_conversation"."id" = $1 and "inbox_conversation"."ai_paused_at" is null) returning {}"#,
        CONV.cols.iter().map(|(_, e)| *e).collect::<Vec<_>>().join(", ")
    );
    let row = match query_opt_c(ctx, &sql, &[&id, &now]).await? {
        Some(r) => r,
        None => load(ctx, &id).await?,
    };
    let out = CONV.fields(&row);
    publish_after_commit(vec![status_event(ctx, &out)]);
    Ok(V::O(out))
}

/// `inboxHash('email', value, secret)`: keyed hash of the lower-cased address.
fn inbox_email_hash(email: &str, secret: &str) -> R<String> {
    use hmac::{Hmac, Mac};
    use sha2::Sha256;
    let t = js_trim(email);
    if !t.is_ascii() {
        return Err(fb("non-ASCII email (JS lower-casing)"));
    }
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes()).map_err(|_| fb("hmac key"))?;
    mac.update(format!("inbox:email:{}", t.to_ascii_lowercase()).as_bytes());
    Ok(mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect())
}

/// `blockSender` (visitor and email blocks never expire).
async fn block_sender(ctx: &Ctx<'_>, kind: &str, hash: &str, conv_id: &uuid::Uuid) -> R<()> {
    exec_c(
        ctx,
        &format!(
            r#"insert into "inbox_block" ("id", "store_id", "kind", "value_hash", "reason", "conversation_id", "created_by", "expires_at") values ({NEW_ID_SQL}, $1, $2, $3, 'staff', $4, $5, null) on conflict ("store_id", "kind", "value_hash") do update set "reason" = 'staff', "expires_at" = null, "created_by" = $5"#
        ),
        &[&ctx.scope.member.store_id, &kind, &hash, conv_id, &ctx.scope.member.user_id],
    )
    .await?;
    Ok(())
}

/// `inbox.setStatus` (`setConversationStatus`): close, reopen or block.
async fn set_status(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let prog = json!({ "t": "obj", "mode": "strip", "keys": [["id", uuid_node()], ["status", { "t": "enum", "vals": ["open", "closed", "blocked"] }]] });
    let input = parse_with(&prog, i)?;
    let secret = secret(ctx)?;
    installed(ctx).await?;
    let id = uid(input["id"].as_str().unwrap_or(""))?;
    let status = input["status"].as_str().unwrap_or("").to_string();
    let row = load(ctx, &id).await?;
    let fields = CONV.fields(&row);
    let was = vstr(conv_field(&fields, "status")).unwrap_or("").to_string();
    if was == status {
        publish_after_commit(vec![status_event(ctx, &fields)]);
        return Ok(V::O(fields));
    }
    let visitor = vstr(conv_field(&fields, "visitorKeyHash")).map(String::from);
    let email = vstr(conv_field(&fields, "contactEmail")).map(String::from);
    let has_customer = !matches!(conv_field(&fields, "customerId"), V::Null);
    // The email hash first: a non-ASCII address hands back before anything is written.
    let email_hash = match (&email, status.as_str(), has_customer) {
        (Some(e), "blocked", false) if !e.is_empty() => Some(inbox_email_hash(e, &secret)?),
        _ => None,
    };
    let now = now_ms();
    let user = ctx.scope.member.user_id.clone();
    if status == "blocked" {
        if let Some(v) = visitor.as_deref().filter(|v| !v.is_empty()) {
            block_sender(ctx, "visitor", v, &id).await?;
        }
        if let Some(h) = &email_hash {
            block_sender(ctx, "email", h, &id).await?;
        }
    }
    if was == "blocked" {
        exec_c(ctx, r#"delete from "inbox_block" where "inbox_block"."conversation_id" = $1"#, &[&id]).await?;
    }
    if status == "open" {
        if let Some(v) = visitor.as_deref().filter(|v| !v.is_empty()) {
            // Only one open thread per browser: reopening an older one closes any newer open one.
            exec_c(
                ctx,
                r#"update "inbox_conversation" set "status" = 'closed', "closed_at" = $2, "closed_by" = $3 where ("inbox_conversation"."visitor_key_hash" = $1 and "inbox_conversation"."status" = 'open')"#,
                &[&v, &now, &user],
            )
            .await?;
        }
    }
    let sql = match status.as_str() {
        "closed" => r#"update "inbox_conversation" set "status" = 'closed', "updated_at" = $2, "closed_at" = $2, "closed_by" = $3, "needs_human" = false where "inbox_conversation"."id" = $1"#,
        "open" => r#"update "inbox_conversation" set "status" = 'open', "updated_at" = $2, "closed_at" = null, "closed_by" = null, "blocked_reason" = null where ("inbox_conversation"."id" = $1 and $3::text is not null)"#,
        _ => r#"update "inbox_conversation" set "status" = 'blocked', "updated_at" = $2, "blocked_reason" = 'staff' where ("inbox_conversation"."id" = $1 and $3::text is not null)"#,
    };
    exec_c(ctx, sql, &[&id, &now, &user]).await?;
    let first = !matches!(conv_field(&fields, "firstResponseAt"), V::Null);
    system_line(ctx, &id, first, json!({ "event": status, "by": user }), now).await?;
    let out = CONV.fields(&load(ctx, &id).await?);
    publish_after_commit(vec![status_event(ctx, &out)]);
    Ok(V::O(out))
}

/// `inbox.typing`: "Typing…" to the shopper, at most one every 3 seconds; never stored.
async fn typing(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let id = id_input(i)?;
    let key = format!("ratelimit:inbox-typing:{}:{}:staff", store_id(ctx), id);
    if hit_limit(ctx, &key, 1, 3000).await?.is_none() {
        let ev = json!({ "type": "typing", "conversationId": id.to_string(), "sender": "staff" });
        publish_after_commit(vec![(conv_channel(&id.to_string()), ev)]);
    }
    Ok(ok())
}

// ---- inbox.send -------------------------------------------------------------------------------

const STAFF_KINDS: [&str; 6] = ["text", "note", "product", "discount", "image", "template"];

/// `inbox.send` (`staffSend`): a reply or a staff-only note (text, product, discount, image).
async fn send(ctx: &Ctx<'_>, i: &In) -> R<V> {
    if i.raw().get("template").is_some_and(|t| !t.is_null()) || i.raw().get("kind").and_then(Value::as_str) == Some("template") {
        return Err(fb("template reply (WhatsApp template schema stays on TS)"));
    }
    let prog = json!({ "t": "obj", "mode": "strip", "keys": [
        ["conversationId", uuid_node()],
        ["kind", { "t": "def", "inner": { "t": "enum", "vals": STAFF_KINDS }, "val": "text" }],
        ["body", { "t": "def", "inner": { "t": "str", "ops": [{ "max": 2000 }] }, "val": "" }],
        ["productIds", { "t": "opt", "inner": { "t": "arr", "el": uuid_node(), "min": 1, "max": 3 } }],
        ["discountId", { "t": "opt", "inner": uuid_node() }],
        ["mediaId", { "t": "opt", "inner": uuid_node() }],
        ["clientId", { "t": "opt", "inner": { "t": "str", "ops": [{ "min": 8 }, { "max": 64 }] } }],
    ]});
    let input = parse_with(&prog, i)?;
    let kind = input["kind"].as_str().unwrap_or("text").to_string();
    let raw_body = input["body"].as_str().unwrap_or("").to_string();
    let body = js_trim(&raw_body).to_string();
    // Pure checks first: nothing hands back once the rate limit has counted this call.
    let preview = preview_for(&kind, &body).ok_or_else(|| fb("preview would split an emoji (JS slice)"))?;
    let key = format!("ratelimit:inbox-staffPerMinute:{}:{}", store_id(ctx), ctx.scope.member.user_id);
    if ctx.redis.is_none() {
        return Err(fb("no REDIS_URL (Inbox rate limit)"));
    }
    installed(ctx).await?;
    // `requireCardPermission`.
    if kind == "product" && !ctx.scope.can("products.read") {
        return Err(err("FORBIDDEN", 403, "You need access to products"));
    }
    if kind == "discount" && !ctx.scope.can("discounts.read") {
        return Err(err("FORBIDDEN", 403, "You need access to discounts"));
    }
    if let Some(retry) = hit_limit(ctx, &key, 60, 60_000).await? {
        let secs = ((retry + 999) / 1000).max(1);
        return Err(err("TOO_MANY_REQUESTS", 429, format!("Too many messages. Try again in {secs} seconds.")));
    }
    let conv_id = uid(input["conversationId"].as_str().unwrap_or(""))?;
    let row = load(ctx, &conv_id).await?;
    let fields = CONV.fields(&row);
    let status = vstr(conv_field(&fields, "status")).unwrap_or("").to_string();
    let channel = vstr(conv_field(&fields, "channel")).unwrap_or("").to_string();
    if status == "blocked" && kind != "note" {
        return Err(refused("Unblock this conversation to reply"));
    }
    // `assertWhatsappSendable` (templates never get here).
    let to_whatsapp = channel == "whatsapp" && kind != "note";
    if to_whatsapp {
        if kind != "text" {
            return Err(refused("Only text replies can be sent on WhatsApp for now."));
        }
        let open = match conv_field(&fields, "sessionExpiresAt") {
            V::Date(d) => d.timestamp_millis() > Utc::now().timestamp_millis(),
            _ => false,
        };
        if !open {
            return Err(refused("More than 24 hours since the customer's last message. Send an approved template instead."));
        }
    }
    // `cardPayload`.
    let payload: Option<Value> = match kind.as_str() {
        "product" => {
            let mut ids: Vec<String> = Vec::new();
            for v in input.get("productIds").and_then(Value::as_array).into_iter().flatten() {
                let s = v.as_str().unwrap_or("").to_string();
                if !ids.contains(&s) {
                    ids.push(s);
                }
            }
            if ids.is_empty() {
                return Err(refused("Pick at least one product"));
            }
            let uids: Vec<uuid::Uuid> = ids.iter().map(|s| uid(s)).collect::<R<_>>()?;
            let found = query_c(ctx, r#"select "id" from "product" where ("product"."id" = any($1) and "product"."status" = 'active')"#, &[&uids]).await?;
            if found.len() != ids.len() {
                return Err(refused("Only active products can be shared"));
            }
            Some(json!({ "productIds": ids }))
        }
        "discount" => {
            let Some(did) = input.get("discountId").and_then(Value::as_str) else { return Err(refused("Pick a discount code")) };
            let did = uid(did)?;
            let d = query_opt_c(ctx, r#"select "id", "kind", "code", "status", "starts_at", "ends_at" from "discount" where "discount"."id" = $1"#, &[&did]).await?;
            let now = Utc::now();
            let shareable = d.as_ref().is_some_and(|d| {
                let code: Option<String> = d.get(2);
                let starts: Option<DateTime<Utc>> = d.get(4);
                let ends: Option<DateTime<Utc>> = d.get(5);
                d.get::<_, String>(1) == "code" && code.as_deref().is_some_and(|c| !c.is_empty()) && d.get::<_, String>(3) == "active" && starts.is_none_or(|s| s <= now) && ends.is_none_or(|e| e > now)
            });
            let Some(d) = d.filter(|_| shareable) else { return Err(refused("Only active discount codes can be shared")) };
            Some(json!({ "discountId": d.get::<_, uuid::Uuid>(0).to_string(), "code": d.get::<_, Option<String>>(2) }))
        }
        "image" => {
            let Some(mid) = input.get("mediaId").and_then(Value::as_str) else { return Err(refused("Pick an image")) };
            let mid = uid(mid)?;
            let Some(m) = query_opt_c(ctx, r#"select "id", "url" from "media" where "media"."id" = $1"#, &[&mid]).await? else { return Err(refused("Image not found")) };
            Some(json!({ "mediaId": m.get::<_, uuid::Uuid>(0).to_string(), "url": m.get::<_, String>(1) }))
        }
        _ => {
            if body.is_empty() {
                return Err(refused("Write a message"));
            }
            None
        }
    };
    let now = now_ms();
    let first = !matches!(conv_field(&fields, "firstResponseAt"), V::Null);
    let m = Append {
        sender: "staff",
        kind: &kind,
        body,
        payload,
        member: Some(ctx.scope.member.user_id.clone()),
        client_id: input.get("clientId").and_then(Value::as_str).map(String::from),
        delivery: if to_whatsapp { Some("sending") } else { None },
    };
    let (message, created) = append(ctx, &conv_id, first, &m, Some(preview), now).await?;
    if created && to_whatsapp {
        let mid: uuid::Uuid = message.get(0);
        super::kit_writes_c::outbox(ctx, "inbox.whatsapp_reply", json!({ "conversationId": conv_id.to_string(), "messageId": mid.to_string() })).await?;
    }
    if created && status == "closed" && kind != "note" {
        exec_c(ctx, r#"update "inbox_conversation" set "status" = 'open', "closed_at" = null, "closed_by" = null where "inbox_conversation"."id" = $1"#, &[&conv_id]).await?;
    }
    let after = CONV.fields(&load(ctx, &conv_id).await?);
    if created {
        // `messageEvents`: the message and the list row to staff; the shopper's view to the shopper.
        let sc = store_channel(ctx);
        let mut evs: Vec<Event> = vec![
            (sc.clone(), to_json(&V::obj().set("type", "message").set("conversationId", conv_id.to_string()).set("message", message_view(&message)).build())),
            status_event(ctx, &after),
        ];
        let after_status = vstr(conv_field(&after, "status")).unwrap_or("");
        if kind != "note" && after_status != "blocked" {
            evs.push((conv_channel(&conv_id.to_string()), to_json(&V::obj().set("type", "message").set("conversationId", conv_id.to_string()).set("message", shopper_message(&message)).build())));
        }
        publish_after_commit(evs);
    }
    Ok(V::obj().set("conversation", V::O(after)).set("message", message_view(&message)).build())
}

// ---- inbox.panel ------------------------------------------------------------------------------

/// `cleanPagePath`: a plain same-site path without query or hash, at most 200 UTF-16 units.
pub(super) fn clean_page(raw: Option<&Value>) -> R<Option<String>> {
    let Some(Value::String(raw)) = raw else { return Ok(None) };
    let t = js_trim(raw);
    let path = t.split(['?', '#']).next().unwrap_or("");
    if !path.starts_with('/') || path.starts_with("//") || path.chars().any(is_ws) {
        return Ok(None);
    }
    js_slice(path, 200).map(Some).ok_or_else(|| fb("page path would split an emoji"))
}

/// `productHandleOf(path)`.
pub(super) fn product_handle(path: &str) -> R<Option<String>> {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"^(?:/[a-zA-Z]{2}(?:-[a-zA-Z]{2})?)?/[pP][rR][oO][dD][uU][cC][tT][sS]/([^/]+)/?$").expect("handle regex"));
    let Some(m) = re.captures(path).and_then(|c| c.get(1)) else { return Ok(None) };
    let raw = m.as_str();
    // decodeURIComponent: every `%` must start a valid escape of valid UTF-8, else it throws.
    let bytes = raw.as_bytes();
    let mut k = 0;
    while k < bytes.len() {
        if bytes[k] == b'%' {
            if !(k + 2 < bytes.len() && bytes[k + 1].is_ascii_hexdigit() && bytes[k + 2].is_ascii_hexdigit()) {
                return Ok(None);
            }
            k += 3;
        } else {
            k += 1;
        }
    }
    let Ok(decoded) = percent_encoding::percent_decode_str(raw).decode_utf8() else { return Ok(None) };
    if !decoded.is_ascii() {
        return Err(fb("non-ASCII product handle (JS lower-casing)"));
    }
    Ok(Some(decoded.to_ascii_lowercase()))
}

/// `customerSpentSql(customer.id)` for the panel's customer (`cu`).
const SPENT: &str = r#"(select coalesce(sum(greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))), 0)::int from "order" o
    where o.customer_id = cu.id and o.status <> 'draft' and not o.is_test)"#;

/// `locationOf(defaultAddress)`.
fn location_of(addr: Option<Value>) -> R<V> {
    let Some(Value::Object(a)) = addr else { return Ok(V::Null) };
    let s = |k: &str| -> R<Option<String>> {
        match a.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(v)) => Ok(Some(js_trim(v).to_string())),
            Some(_) => Err(fb("address field that is not text (TS throws)")),
        }
    };
    let (city, state, pin) = (s("city")?, s("stateCode")?, s("pincode")?);
    match (city.filter(|c| !c.is_empty()), state.filter(|c| !c.is_empty())) {
        (Some(c), Some(st)) => Ok(V::obj().set("city", c).set("stateCode", st).set("pincode", pin.filter(|p| !p.is_empty()).map(V::S).unwrap_or(V::Null)).build()),
        _ => Ok(V::Null),
    }
}

/// `inbox.panel` (`customerPanel`): verified customer or possible match, recent orders, pages.
async fn panel(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let id = id_input(i)?;
    let _ = secret(ctx)?;
    installed(ctx).await?;
    let row = load(ctx, &id).await?;
    let c = CONV.fields(&row);
    let customer_id: Option<uuid::Uuid> = vstr(conv_field(&c, "customerId")).and_then(|s| s.parse().ok());
    let mut panel_customer = V::Null;
    let mut possible = V::Null;
    let mut orders: Vec<V> = Vec::new();
    let mut phone = V::Null;
    let mut location = V::Null;
    let mut order_count = 0i64;
    if let Some(cid) = customer_id {
        let sql = format!(
            r#"select cu."id", cu."name", cu."email", cu."note", cu."tags", cu."created_at", cu."phone", cu."default_address", (select count(*)::int from "order" where "order"."customer_id" = $1 and "order"."status" <> 'draft'), {SPENT} from "customer" cu where cu."id" = $1"#
        );
        let found = query_opt_c(ctx, &sql, &[&cid]).await?;
        if let Some(f) = &found {
            order_count = f.get::<_, i32>(8) as i64;
            panel_customer = V::obj()
                .set("id", super::cell(f, 0))
                .set("name", super::cell(f, 1))
                .set("email", super::cell(f, 2))
                .set("note", super::cell(f, 3))
                .set("tags", super::cell(f, 4))
                .set("createdAt", super::cell(f, 5))
                .set("orderCount", super::cell(f, 8))
                .set("totalSpentPaise", super::cell(f, 9))
                .build();
            let stored: Option<String> = f.get(6);
            phone = match stored {
                Some(s) if !s.is_empty() => decrypt_current(ctx, Some(s))?,
                _ => V::Null,
            };
            location = location_of(f.get(7))?;
            if ctx.scope.can("orders.read") {
                let rows = query_c(
                    ctx,
                    r#"select "id", "number", "total_paise", "placed_at", "status", "payment_status", "fulfillment_status" from "order" where ("order"."customer_id" = $1 and "order"."status" <> 'draft') order by "order"."placed_at" desc limit 5"#,
                    &[&cid],
                )
                .await?;
                const KEYS: [&str; 7] = ["id", "number", "totalPaise", "placedAt", "status", "paymentStatus", "fulfillmentStatus"];
                for r in &rows {
                    let mut o = V::obj();
                    for (n, k) in KEYS.iter().enumerate() {
                        o = o.set(k, super::cell(r, n));
                    }
                    orders.push(o.build());
                }
            }
        }
    } else if let Some(email) = vstr(conv_field(&c, "contactEmail")).filter(|e| !e.is_empty()) {
        let r = query_opt_c(ctx, r#"select "id", "name", "email" from "customer" where ("customer"."email" = $1 and "customer"."anonymised_at" is null)"#, &[&email]).await?;
        if let Some(r) = r {
            possible = V::obj().set("id", super::cell(&r, 0)).set("name", super::cell(&r, 1)).set("email", super::cell(&r, 2)).build();
        }
    }
    // `conversationCart`: the customer's open cart, else the one a cart line in the thread named.
    let open_cart = match customer_id {
        Some(cid) => query_opt_c(ctx, r#"select "id" from "cart" where ("cart"."customer_id" = $1 and "cart"."status" = 'open') order by "cart"."updated_at" desc limit 1"#, &[&cid]).await?.map(|r| r.get::<_, uuid::Uuid>(0).to_string()),
        None => None,
    };
    let cart_id = match open_cart {
        Some(c) => Some(c),
        None => query_opt_c(
            ctx,
            r#"select "inbox_message"."payload" ->> 'cartId' from "inbox_message" where ("inbox_message"."conversation_id" = $1 and "inbox_message"."kind" = 'cart_event' and "inbox_message"."payload" ? 'cartId') order by "inbox_message"."id" desc limit 1"#,
            &[&id],
        )
        .await?
        .and_then(|r| r.get::<_, Option<String>>(0)),
    };
    if let Some(cart) = cart_id {
        // `getCart` is not ported: a cart that is still open hands the panel back to TS.
        let Ok(cart_uuid) = cart.parse::<uuid::Uuid>() else { return Err(fb("cart id that is not a uuid")) };
        let st = query_opt_c(ctx, r#"select "status" from "cart" where "cart"."id" = $1"#, &[&cart_uuid]).await?;
        // A cart that is gone or no longer open reads as no cart (`getCart` then `status === 'open'`).
        if st.is_some_and(|r| r.get::<_, String>(0) == "open") {
            return Err(fb("open cart in the panel (getCart is not ported)"));
        }
    }
    let vkh = vstr(conv_field(&c, "visitorKeyHash")).unwrap_or("").to_string();
    let earlier: i32 = match customer_id {
        Some(cid) => query_c(ctx, r#"select count(*)::int from "inbox_conversation" where ("inbox_conversation"."customer_id" = $1 and "inbox_conversation"."id" <> $2)"#, &[&cid, &id]).await?[0].get(0),
        None => query_c(ctx, r#"select count(*)::int from "inbox_conversation" where ("inbox_conversation"."visitor_key_hash" = $1 and "inbox_conversation"."id" <> $2)"#, &[&vkh, &id]).await?[0].get(0),
    };
    // `shopperPages`: the pages of the shopper's newest 50 messages, then the starting page.
    let rows = query_c(ctx, r#"select "payload" from "inbox_message" where ("inbox_message"."conversation_id" = $1 and "inbox_message"."sender" = 'shopper') order by "inbox_message"."id" desc limit 50"#, &[&id]).await?;
    let mut pages: Vec<String> = Vec::new();
    let started = vstr(conv_field(&c, "startedUrl")).map(|s| Value::String(s.to_string()));
    let mut candidates: Vec<Option<String>> = Vec::new();
    for r in &rows {
        let p: Option<Value> = r.get(0);
        candidates.push(match p {
            Some(Value::Object(o)) => clean_page(o.get("page"))?,
            _ => None,
        });
    }
    candidates.push(clean_page(started.as_ref())?);
    for page in candidates.into_iter().flatten() {
        if !pages.contains(&page) {
            pages.push(page);
        }
        if pages.len() == 5 {
            break;
        }
    }
    let viewing = match pages.first() {
        None => V::Null,
        Some(p) => match product_handle(p)? {
            None => V::Null,
            Some(h) => match query_opt_c(ctx, r#"select "id" from "product" where "product"."handle" = $1"#, &[&h]).await? {
                None => V::Null,
                Some(pr) => {
                    let pid: uuid::Uuid = pr.get(0);
                    let cards = super::kit_batch15::inbox_cards(ctx, In::new(json!({ "messages": [{ "kind": "product", "payload": { "productIds": [pid.to_string()] } }] }))).await?;
                    to_json(&cards).pointer(&format!("/products/{pid}")).cloned().map(V::J).unwrap_or(V::Null)
                }
            },
        },
    };
    Ok(V::obj()
        .set("customer", panel_customer)
        .set("possibleMatch", possible)
        .set("returning", order_count > 0 || earlier > 0)
        .set("orders", V::A(orders))
        .set("cart", V::Null)
        .set("phone", phone)
        .set("location", location)
        .set("pages", V::A(pages.into_iter().map(V::S).collect()))
        .set("viewing", viewing)
        .build())
}

// ---- settings, training, knowledge, AI switch ---------------------------------------------------

/// `inbox.settings.save` (`InboxSettingsPatchSchema` → `saveInboxSettings`). Zod 4's
/// `.partial()` keeps each field's default when the key is missing (only `widget`, a
/// preprocess, is left out), so a patch with one field resets the others: TS bug, copied.
async fn settings_save(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let full = zprog!("inbox_settings");
    let keys = full["keys"].as_array().ok_or_else(|| fb("settings program"))?;
    let mut patch_keys: Vec<Value> = Vec::new();
    for kv in keys {
        let k = kv[0].as_str().unwrap_or("");
        if k == "training" {
            continue;
        }
        let node = &kv[1];
        let t = node["t"].as_str().unwrap_or("");
        patch_keys.push(if t == "def" { json!([k, node]) } else { json!([k, { "t": "opt", "inner": node }]) });
    }
    let patch = parse_with(&json!({ "t": "obj", "mode": "strip", "keys": patch_keys }), i)?;
    installed(ctx).await?;
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    let entry = super::kit_writes_apps1::entry_of(&apps, "inbox").cloned().unwrap_or(Value::Null);
    let entry = if entry.is_null() { json!({}) } else { entry };
    let default = konst!("inbox_default_settings");
    let current = parse_fieldwise(full, &entry, default).map_err(fb)?;
    let mut merged: Map<String, Value> = current.as_object().cloned().unwrap_or_default();
    for (k, v) in patch.as_object().into_iter().flatten() {
        merged.insert(k.clone(), v.clone());
    }
    let next = parse_fieldwise(full, &Value::Object(merged), default).map_err(fb)?;
    super::kit_writes_apps1::put_app(ctx, apps, "inbox", next.clone()).await?;
    Ok(V::J(next))
}

/// `trainingProgress(examples)`.
fn training_progress(examples: &[Value]) -> R<V> {
    let mut counts = Map::new();
    for c in ["support", "store_policies", "sales"] {
        counts.insert(c.into(), json!(0));
    }
    for e in examples {
        let Some(c) = e.get("category").and_then(Value::as_str) else { return Err(fb("training example without a category")) };
        let Some(n) = counts.get_mut(c) else { return Err(fb("training category not in the list")) };
        *n = json!(n.as_i64().unwrap_or(0) + 1);
    }
    let total = examples.len() as i64;
    Ok(V::J(json!({ "counts": counts, "total": total, "level": total / 10 + 1, "intoLevel": total % 10 })))
}

/// `inbox.training.choose` (`saveTrainingExample`): keeps the picked or written reply.
async fn training_choose(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let prog = json!({ "t": "obj", "mode": "strip", "keys": [
        ["category", { "t": "enum", "vals": ["support", "store_policies", "sales"] }],
        ["question", { "t": "str", "ops": ["trim", { "min": 1 }, { "max": 400 }] }],
        ["answer", { "t": "str", "ops": ["trim", { "min": 1 }, { "max": 1000 }] }],
        ["source", { "t": "enum", "vals": ["a", "b", "written"] }],
    ]});
    let choice = parse_with(&prog, i)?;
    installed(ctx).await?;
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    let entry = super::kit_writes_apps1::entry_of(&apps, "inbox").cloned().unwrap_or(Value::Null);
    let entry = if entry.is_null() { json!({}) } else { entry };
    let mut current = parse_fieldwise(zprog!("inbox_settings"), &entry, konst!("inbox_default_settings")).map_err(fb)?;
    let mut examples: Vec<Value> = current.pointer("/training/examples").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut next = choice.as_object().cloned().unwrap_or_default();
    next.insert("at".into(), json!(Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()));
    examples.push(Value::Object(next));
    let skip = examples.len().saturating_sub(60);
    let examples: Vec<Value> = examples.into_iter().skip(skip).collect();
    let Some(obj) = current.as_object_mut() else { return Err(fb("settings")) };
    obj.insert("training".into(), json!({ "examples": examples.clone() }));
    super::kit_writes_apps1::put_app(ctx, apps, "inbox", current).await?;
    training_progress(&examples)
}

/// `valueText(v)`: text, a list joined with commas, Yes/No, or a whole number.
fn value_text(v: Option<&Value>) -> R<String> {
    Ok(match v {
        Some(Value::String(s)) => js_trim(s).to_string(),
        Some(Value::Number(n)) => match n.as_i64() {
            Some(x) if x.unsigned_abs() < (1u64 << 53) => x.to_string(),
            _ => return Err(fb("a fact number that is not a safe whole number (JS String(n))")),
        },
        Some(Value::Bool(b)) => if *b { "Yes" } else { "No" }.to_string(),
        Some(Value::Array(xs)) => {
            let mut parts = Vec::new();
            for x in xs {
                let t = value_text(Some(x))?;
                if !t.is_empty() {
                    parts.push(t);
                }
            }
            parts.join(", ")
        }
        _ => String::new(),
    })
}

fn text_of(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => js_trim(s).to_string(),
        _ => String::new(),
    }
}

/// `categoryTitle`: `shipping_info` → `Shipping`.
fn category_title(category: &str) -> R<String> {
    if !category.is_ascii() {
        return Err(fb("non-ASCII fact category (JS regex word bounds)"));
    }
    let words = category.replace('_', " ");
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"(?-u)\binfo\b").expect("info regex"));
    let words = re.replacen(&words, 1, "").to_string();
    let words = js_trim(&words);
    let mut ch = words.chars();
    Ok(match ch.next() {
        None => String::new(),
        Some(f) => format!("{}{}", f.to_ascii_uppercase(), ch.as_str()),
    })
}

/// `factFromMetaobject(fields, status)`.
fn fact_from(fields: &Value, status: &str) -> R<Option<(String, String, bool)>> {
    let g = |k: &str| fields.get(k);
    let mut confirmed = String::new();
    for k in ["value_string", "value_string_list", "value_boolean", "value_number"] {
        if confirmed.is_empty() {
            confirmed = value_text(g(k))?;
        }
    }
    let mut suggested = String::new();
    for k in ["suggested_value_string", "suggested_value_string_list", "suggested_value_boolean", "suggested_value_number"] {
        if suggested.is_empty() {
            suggested = value_text(g(k))?;
        }
    }
    let source = if confirmed.is_empty() { &suggested } else { &confirmed };
    let answer = js_slice(source, 2000).ok_or_else(|| fb("fact answer cut inside an emoji"))?;
    if answer.is_empty() {
        return Ok(None);
    }
    let mut title = text_of(g("title"));
    if title.is_empty() {
        title = category_title(&text_of(g("category")))?;
    }
    if title.is_empty() {
        title = answer.clone();
    }
    let title = js_slice(&title, 200).ok_or_else(|| fb("fact title cut inside an emoji"))?;
    let published_flag = matches!(g("published"), Some(Value::Bool(true))) || matches!(g("published"), Some(Value::String(s)) if s == "true");
    Ok(Some((title, answer, !confirmed.is_empty() && published_flag && status == "active")))
}

/// `inbox.knowledge.bringOver` (`bringOverImportedFacts`): copies imported facts not copied yet.
async fn bring_over(ctx: &Ctx<'_>) -> R<V> {
    installed(ctx).await?;
    let none = || V::obj().set("added", 0).set("skipped", 0).build();
    // rust-api-ok: the store's content type definitions (a handful)
    let defs = query_c(ctx, r#"select "id"::text, "type", "name" from "metaobject_definition""#, &[]).await?;
    let facts: Vec<String> = defs
        .iter()
        .filter(|d| {
            let name = js_trim(&d.get::<_, String>(2)).to_ascii_lowercase();
            d.get::<_, String>(1).contains("knowledge_base_fact") || name == "knowledge base fact" || name == "knowledge base facts"
        })
        .map(|d| d.get::<_, String>(0))
        .collect();
    if facts.len() > 1 {
        return Err(fb("several knowledge facts definitions: TS takes the first in table order"));
    }
    let Some(def) = facts.first() else { return Ok(none()) };
    // rust-api-ok: one definition's entries
    let entries = query_c(ctx, r#"select "id", "fields", "status" from "metaobject" where "metaobject"."definition_id" = $1::text::uuid order by "metaobject"."handle" asc"#, &[def]).await?;
    let copied: std::collections::HashSet<uuid::Uuid> = query_c(ctx, r#"select "source_metaobject_id" from "inbox_knowledge" where "inbox_knowledge"."source_metaobject_id" is not null"#, &[])
        .await?
        .iter()
        .filter_map(|r| r.get::<_, Option<uuid::Uuid>>(0))
        .collect();
    let fresh: Vec<&tokio_postgres::Row> = entries.iter().filter(|e| !copied.contains(&e.get::<_, uuid::Uuid>(0))).collect();
    let count: i64 = query_c(ctx, r#"select count(*)::int8 from "inbox_knowledge""#, &[]).await?[0].get(0);
    let room = 200 - count;
    let last: Option<i32> = query_c(ctx, r#"select max("position") from "inbox_knowledge""#, &[]).await?[0].get(0);
    let mut position = last.unwrap_or(-1) + 1;
    let mut values: Vec<(String, String, bool, i32, uuid::Uuid)> = Vec::new();
    for e in &fresh {
        let fields: Value = e.get::<_, Option<Value>>(1).unwrap_or(Value::Null);
        let status: String = e.get(2);
        let Some((title, answer, published)) = fact_from(&fields, &status)? else { continue };
        if values.len() as i64 >= room {
            continue;
        }
        values.push((title, answer, published, position, e.get(0)));
        position += 1;
    }
    for (title, answer, published, pos, src) in &values {
        exec_c(
            ctx,
            &format!(
                r#"insert into "inbox_knowledge" ("id", "store_id", "title", "answer", "published", "position", "source_metaobject_id", "created_by") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7) on conflict do nothing"#
            ),
            &[&ctx.scope.member.store_id, title, answer, published, pos, src, &ctx.scope.member.user_id],
        )
        .await?;
    }
    Ok(V::obj().set("added", values.len() as i64).set("skipped", (fresh.len() - values.len()) as i64).build())
}

/// `inbox.aiAvailable` (`inboxAiAvailable`): AI set up and the store's assistant on.
async fn ai_available(ctx: &Ctx<'_>) -> R<V> {
    if super::ai_client::provider()?.is_none() {
        return Ok(V::obj().set("available", false).build());
    }
    // `loadAiSettings(...).features.assistant` (`parseFeatureToggles`): on unless switched off,
    // and the old `askStore: false` switch still counts when `assistant` was never set.
    let row = query_opt_c(ctx, r#"select "features" from "ai_settings" where "ai_settings"."store_id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let features: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let empty = Map::new();
    let src = features.as_object().unwrap_or(&empty);
    let on = if src.get("assistant").is_none() && src.get("askStore") == Some(&Value::Bool(false)) { false } else { src.get("assistant") != Some(&Value::Bool(false)) };
    Ok(V::obj().set("available", on).build())
}
