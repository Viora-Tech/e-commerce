//! `{inbox}-whatsapp-send`: one staff (or AI) reply in a WhatsApp thread,
//! `sendInboxWhatsappReply` with `inboxWhatsappDbIo` (packages/core/src/inbox/whatsapp-send.ts)
//! and apps/worker/src/inbox-whatsapp-send.ts, fair per store (`QUEUE_LIMITS.inboxWhatsapp`).
//!
//! Native in Rust: loading the reply (skip reasons in the same order as TS), the store's WhatsApp
//! channel (src/deliver.rs channels), the Graph call (`sendText`: free-form text with link
//! preview; `sendTemplate` for a template message), the outcome rule (`whatsappSendOutcome`:
//! retryable codes / 429 / 5xx / no answer are retried while tries are left, 131047 is the closed
//! window text), saving `sent` + the wamid or `failed` + `payload.whatsappError`, and the staff
//! inbox event published on `inbox:<storeId>` (`publishInboxEvents`, failures ignored).
//! From the render step: the template message's zod check (`InboxTemplateSchema`) and its exact
//! `buildTemplatePayload` body (op `inboxTemplate`).

use super::{s, Attempt};
use crate::bull::JobError;
use crate::db::{with_store, Cached};
use crate::deliver::{store_channels, whatsapp_to, Channel, WhatsappConfig};
use crate::jobs::Ctx;
use crate::render::Renderer;
use chrono::{DateTime, SecondsFormat, Utc};
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

pub const WHATSAPP_NOT_CONNECTED: &str = "WhatsApp is not connected. Connect it in Apps \u{2192} WhatsApp.";
const WINDOW_CLOSED_CODE: i64 = 131047;
const WINDOW_CLOSED: &str = "More than 24 hours since the customer's last message. Send an approved template instead.";
const NO_TEMPLATES: &str = "This WhatsApp connection cannot send templates.";
const RETRYABLE: [i64; 9] = [1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004];

struct Pending {
    to: String,
    body: String,
    template: Option<Json>,
}

/// `WhatsappTextResult`.
enum TextResult {
    Ok(String),
    Err { error: String, code: Option<i64>, retryable: bool },
}

fn graph_retryable(status: Option<u16>, code: Option<i64>) -> bool {
    if code.is_some_and(|c| RETRYABLE.contains(&c)) {
        return true;
    }
    match status {
        None => true,
        Some(s) => s == 429 || s >= 500,
    }
}

/// `postGraph`.
async fn post_graph(http: &reqwest::Client, w: &WhatsappConfig, body: String) -> TextResult {
    let base = std::env::var("WHATSAPP_GRAPH_URL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "https://graph.facebook.com/v26.0".into());
    let url = format!("{}/{}/messages", base.trim_end_matches('/'), w.phone_number_id);
    let res = http
        .post(url)
        .header("authorization", format!("Bearer {}", w.access_token))
        .header("content-type", "application/json")
        .timeout(std::time::Duration::from_secs(15))
        .body(body)
        .send()
        .await;
    let res = match res {
        Ok(r) => r,
        Err(e) => return TextResult::Err { error: e.to_string(), code: None, retryable: true },
    };
    let status = res.status().as_u16();
    let parsed: Json = res.json().await.unwrap_or(json!({}));
    if !(200..300).contains(&status) {
        let code = parsed.pointer("/error/code").filter(|c| c.is_number()).and_then(Json::as_f64).map(|f| f as i64);
        let error = parsed.pointer("/error/message").and_then(Json::as_str).map(String::from).unwrap_or_else(|| format!("HTTP {status}"));
        return TextResult::Err { error, code, retryable: graph_retryable(Some(status), code) };
    }
    match parsed.pointer("/messages/0/id").and_then(Json::as_str) {
        Some(id) if !id.is_empty() => TextResult::Ok(id.into()),
        _ => TextResult::Err { error: "no message id in response".into(), code: None, retryable: false },
    }
}

/// `loadReply`: the reply, or why there is nothing to send.
async fn load(ctx: &Ctx, render: &Renderer, store: &str, message: Uuid) -> anyhow::Result<Result<Pending, String>> {
    let sid: Uuid = store.parse()?;
    let row = with_store(&ctx.pool, store, move |tx| {
        async move {
            let Some(m) = tx
                .q_opt("select sender, kind, payload, external_id, delivery_status, conversation_id, body from inbox_message where id = $1 and store_id = $2", &[&message, &sid])
                .await?
            else {
                return Ok(None);
            };
            let conv: Uuid = m.get(5);
            let c = tx.q_opt("select channel, external_thread_id from inbox_conversation where id = $1", &[&conv]).await?;
            Ok(Some((m, c)))
        }
        .boxed()
    })
    .await?;
    let Some((m, c)) = row else { return Ok(Err("no_message".into())) };
    let (sender, kind): (String, String) = (m.get(0), m.get(1));
    if (sender != "staff" && sender != "ai") || (kind != "text" && kind != "template") {
        return Ok(Err("not_a_reply".into()));
    }
    let mut template = None;
    if kind == "template" {
        let payload: Option<Json> = m.get(2);
        let raw = payload.as_ref().and_then(|p| p.get("template")).cloned().unwrap_or(Json::Null);
        let out = render.queue_op(json!({ "op": "inboxTemplate", "template": raw }), 60).await?;
        if out.get("valid").and_then(Json::as_bool) != Some(true) {
            return Ok(Err("no_template".into()));
        }
        template = out.get("template").cloned();
    }
    let external: Option<String> = m.get(3);
    if external.is_some_and(|e| !e.is_empty()) {
        return Ok(Err("already_sent".into()));
    }
    let status: Option<String> = m.get(4);
    if status.as_deref() != Some("sending") {
        return Ok(Err("not_pending".into()));
    }
    let thread = c.and_then(|c| if c.get::<_, String>(0) == "whatsapp" { c.get::<_, Option<String>>(1) } else { None }).filter(|t| !t.is_empty());
    let Some(to) = thread else { return Ok(Err("not_whatsapp".into())) };
    Ok(Ok(Pending { to, body: m.get(6), template }))
}

/// The store's WhatsApp channel that sends free-form text (`whatsappTextChannel`).
async fn channel(ctx: &Ctx, store: &str) -> anyhow::Result<Option<WhatsappConfig>> {
    let sid: Uuid = store.parse()?;
    with_store(&ctx.pool, store, move |tx| {
        async move {
            let row = tx.q_opt("select name, notifications, contact_email from store where id = $1", &[&sid]).await?;
            let name: String = row.as_ref().map(|r| r.get(0)).unwrap_or_default();
            let notifications: Option<Json> = row.as_ref().and_then(|r| r.get(1));
            let contact: Option<String> = row.as_ref().and_then(|r| r.get(2));
            let channels = store_channels(tx, sid, &name, notifications.as_ref(), contact).await?;
            Ok(channels.into_iter().find_map(|c| match c {
                Channel::Whatsapp(w) => Some(w),
                _ => None,
            }))
        }
        .boxed()
    })
    .await
}

/// `sendPending`: the template when the message carries one, else the text. Never fails.
async fn send(ctx: &Ctx, render: &Renderer, w: &WhatsappConfig, p: &Pending) -> TextResult {
    let digits: String = p.to.chars().filter(char::is_ascii_digit).collect();
    let Some(to) = whatsapp_to(&format!("+{digits}")) else {
        return TextResult::Err { error: "recipient has no phone".into(), code: None, retryable: false };
    };
    let body = match &p.template {
        None => json!({ "messaging_product": "whatsapp", "recipient_type": "individual", "to": to, "type": "text", "text": { "preview_url": true, "body": p.body } }).to_string(),
        Some(t) => {
            let out = render.queue_op(json!({ "op": "inboxTemplate", "template": t, "to": to, "useTextMessages": w.use_text_messages, "templateLanguage": w.template_language }), 60).await;
            match out.ok().and_then(|o| o.get("body").and_then(Json::as_str).map(String::from)) {
                Some(b) => b,
                None => return TextResult::Err { error: NO_TEMPLATES.into(), code: None, retryable: false },
            }
        }
    };
    post_graph(&ctx.http, w, body).await
}

fn iso(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub async fn run(ctx: &Ctx, render: &Renderer, data: &Json, attempt: &Attempt) -> Result<Json, JobError> {
    let fail = |e: anyhow::Error| JobError::Fail(format!("{e:#}"));
    let store = s(data, "storeId").to_string();
    let message: Uuid = s(data, "messageId").parse().map_err(|e: uuid::Error| JobError::Fail(e.to_string()))?;
    let pending = match load(ctx, render, &store, message).await.map_err(fail)? {
        Err(why) => return Ok(json!(format!("skipped: {why}"))),
        Ok(p) => p,
    };
    let attempts = attempt.attempts.unwrap_or(1.0);
    // (sent wamid) or (failed code, message)
    let outcome: Result<String, (Option<i64>, String)> = match channel(ctx, &store).await.map_err(fail)? {
        None => Err((None, WHATSAPP_NOT_CONNECTED.into())),
        Some(w) => match send(ctx, render, &w, &pending).await {
            TextResult::Ok(id) => Ok(id),
            TextResult::Err { error, retryable, .. } if retryable && ((attempt.made + 1) as f64) < attempts => {
                return Err(JobError::Fail(format!("WhatsApp send will retry: {error}")));
            }
            TextResult::Err { error, code, .. } => {
                let m = if code == Some(WINDOW_CLOSED_CODE) { WINDOW_CLOSED.to_string() } else { error };
                let units: Vec<u16> = m.encode_utf16().take(500).collect();
                Err((code, String::from_utf16_lossy(&units)))
            }
        },
    };
    let done = if outcome.is_ok() { "sent" } else { "failed" };
    let sid = store.clone();
    let row = with_store(&ctx.pool, &store, move |tx| {
        async move {
            let sql_tail = "where id = $1 and delivery_status = 'sending' and external_id is null \
                 returning id, conversation_id, sender, member_user_id, kind, body, payload, client_id, delivery_status, created_at";
            let r = match &outcome {
                Ok(id) => tx.q_opt(&format!("update inbox_message set external_id = $2, delivery_status = 'sent' {sql_tail}"), &[&message, id]).await?,
                Err((code, msg)) => {
                    let patch = json!({ "whatsappError": { "code": code, "message": msg } }).to_string();
                    tx.q_opt(&format!("update inbox_message set delivery_status = 'failed', payload = coalesce(payload, '{{}}'::jsonb) || $2::text::jsonb {sql_tail}"), &[&message, &patch]).await?
                }
            };
            Ok(r.map(|r| {
                let conv: Uuid = r.get(1);
                json!({
                    "channel": format!("inbox:{sid}"),
                    "event": {
                        "type": "message",
                        "conversationId": conv.to_string(),
                        "message": {
                            "id": r.get::<_, Uuid>(0).to_string(),
                            "conversationId": conv.to_string(),
                            "sender": r.get::<_, String>(2),
                            "memberUserId": r.get::<_, Option<String>>(3),
                            "kind": r.get::<_, String>(4),
                            "body": r.get::<_, String>(5),
                            "payload": r.get::<_, Option<Json>>(6),
                            "clientId": r.get::<_, Option<String>>(7),
                            "deliveryStatus": r.get::<_, Option<String>>(8),
                            "createdAt": iso(r.get::<_, DateTime<Utc>>(9)),
                        }
                    }
                })
            }))
        }
        .boxed()
    })
    .await
    .map_err(fail)?;
    if let Some(e) = row {
        // `publishInboxEvents`: a hint only; a failure is ignored (clients replay or poll).
        let mut conn = ctx.redis.clone();
        let channel = e["channel"].as_str().unwrap_or("").to_string();
        let _: Result<i64, _> = redis::cmd("PUBLISH").arg(channel).arg(e["event"].to_string()).query_async(&mut conn).await;
        if std::env::var("WRS_SHOW_EVENTS").is_ok() {
            eprintln!("inbox event {e}");
        }
    }
    Ok(json!(done))
}
