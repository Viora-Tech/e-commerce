//! emails-stopped: a copy of `createEmailsStoppedWatch` (apps/worker/src/emails-stopped.ts) and
//! `checkEmailsStopped` (packages/core/src/notifications/emails-stopped.ts). The first class B
//! job in Rust: it sends the owners' alert through the platform SES account itself (src/ses.rs)
//! and writes one `emails_stopped_alert` notification row per owner. The message is plain text in
//! a `<div>`, so it needs no React Email render step.
//!
//! The TS watch also reports each alert to Sentry; here it is a log line (worker-rs has no Sentry).

use super::prune::js_now;
use super::Ctx;
use crate::db::{store_ids, with_store};
use crate::ses::{self, SendResult};
use chrono::{DateTime, Duration, Utc};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

pub const TEMPLATE: &str = "emails_stopped_alert";
const WINDOW_MS: i64 = 6 * 60 * 60 * 1000;
const REPEAT_MS: i64 = 12 * 60 * 60 * 1000;
const MIN_ORDERS: i32 = 2;

/// `escapeHtml` (packages/core/src/marketing/email.ts).
pub fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

fn alert_message(orders: i32, admin_url: &str) -> (String, String) {
    let link = format!("{}/settings/notifications", admin_url.strip_suffix('/').unwrap_or(admin_url));
    (
        "Your store has stopped sending order emails".into(),
        format!(
            "{orders} orders were placed on your store in the last 6 hours, and not one order email or message was sent for any of them. Your customers may not be getting their order confirmations.\n\nCheck your sender email and messages here: {link}\n\n{}",
            super::BRAND_NAME
        ),
    )
}

/// `ownerEmails`: active owners' sign-in emails (first seen order), else the store's contact email.
pub async fn owner_emails(tx: &Transaction<'_>, store: Uuid) -> anyhow::Result<Vec<String>> {
    let rows = tx
        .query(
            "select u.email from store_member m join role r on r.id = m.role_id join \"user\" u on u.id = m.user_id \
             where m.store_id = $1 and m.status = 'active' and r.slug = 'owner'",
            &[&store],
        )
        .await?;
    let mut emails: Vec<String> = Vec::new();
    for r in rows {
        let e: Option<String> = r.get(0);
        if let Some(e) = e.filter(|e| !e.is_empty()) {
            if !emails.contains(&e) {
                emails.push(e);
            }
        }
    }
    if !emails.is_empty() {
        return Ok(emails);
    }
    let contact: Option<String> = tx.query_opt("select contact_email from store where id = $1", &[&store]).await?.and_then(|r| r.get(0));
    Ok(contact.filter(|e| !e.is_empty()).into_iter().collect())
}

struct Facts {
    orders: i32,
    attempts: i32,
    alerted_recently: bool,
}

async fn facts(tx: &Transaction<'_>, now: DateTime<Utc>) -> anyhow::Result<Facts> {
    let since = now - Duration::milliseconds(WINDOW_MS);
    let repeat = now - Duration::milliseconds(REPEAT_MS);
    let orders: i32 = tx
        .query_one("select count(*)::int from \"order\" where placed_at >= $1 and status <> 'draft' and is_test = false and imported_from is null", &[&since])
        .await?
        .get(0);
    let attempts: i32 = tx.query_one("select count(*)::int from notification where order_id is not null and created_at >= $1", &[&since]).await?.get(0);
    let alerted: i32 = tx.query_one("select count(*)::int from notification where template = $1 and created_at >= $2", &[&TEMPLATE, &repeat]).await?.get(0);
    Ok(Facts { orders, attempts, alerted_recently: alerted > 0 })
}

async fn insert_row(tx: &Transaction<'_>, store: Uuid, to: &str, status: &str, provider_ref: Option<&str>, error: Option<&str>, now: DateTime<Utc>) -> anyhow::Result<()> {
    tx.execute(
        "insert into notification (id, store_id, channel, template, \"to\", status, provider_ref, error, created_at) values ($1, $2, 'platform_email', $3, $4, $5, $6, $7, $8)",
        &[&Uuid::now_v7(), &store, &TEMPLATE, &to, &status, &provider_ref, &error, &now],
    )
    .await?;
    Ok(())
}

/// `checkEmailsStopped` for one store: (alerted, orders, emailed).
async fn check(ctx: &Ctx, store: &str, admin_url: &str, now: DateTime<Utc>) -> anyhow::Result<(bool, i32, u32)> {
    let sid: Uuid = store.parse()?;
    let platform = ses::platform_ses(store);
    let http = ctx.http.clone();
    let admin_url = admin_url.to_string();
    with_store(&ctx.pool, store, move |tx| {
        async move {
            let f = facts(tx, now).await?;
            if !(f.orders >= MIN_ORDERS && f.attempts == 0 && !f.alerted_recently) {
                return Ok((false, f.orders, 0));
            }
            let (subject, text) = alert_message(f.orders, &admin_url);
            let html = format!("<div style=\"white-space:pre-wrap;font-family:sans-serif\">{}</div>", escape_html(&text));
            let platform = platform?;
            let owners = owner_emails(tx, sid).await?;
            let mut emailed = 0;
            for to in &owners {
                let r = match &platform {
                    Some(cfg) => Some(ses::send(&http, cfg, to, &subject, &text, &html, &[]).await),
                    None => None,
                };
                match &r {
                    None => insert_row(tx, sid, to, "skipped", None, Some("platform email is not configured"), now).await?,
                    Some(SendResult::Sent(id)) => {
                        emailed += 1;
                        insert_row(tx, sid, to, "sent", Some(id), None, now).await?
                    }
                    Some(SendResult::Failed(e)) => insert_row(tx, sid, to, "failed", None, Some(e), now).await?,
                }
            }
            if owners.is_empty() {
                insert_row(tx, sid, "", "skipped", None, Some("no owner email"), now).await?;
            }
            Ok((true, f.orders, emailed))
        }
        .boxed()
    })
    .await
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let now = js_now();
    let since = now - Duration::milliseconds(WINDOW_MS);
    let admin_url = std::env::var("ADMIN_URL").unwrap_or_default();
    let stores = store_ids(&ctx.pool, "select stores_with_recent_orders($1::timestamptz, $2::int) as id", &[&since, &MIN_ORDERS]).await?;
    let mut alerted = 0;
    for store in &stores {
        match check(ctx, store, &admin_url, now).await {
            Ok((true, orders, emailed)) => {
                alerted += 1;
                eprintln!("store customer emails stopped {store}: {orders} orders, emailed {emailed}");
            }
            Ok(_) => {}
            Err(e) => eprintln!("emails stopped check failed {store}: {e:#}"),
        }
    }
    Ok(json!({ "stores": stores.len(), "alerted": alerted }))
}
