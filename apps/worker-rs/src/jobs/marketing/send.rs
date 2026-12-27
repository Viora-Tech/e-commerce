//! The campaign send worker (`{marketing}-send`, `RUST_WORKER_JOBS` name `marketing-send`): a copy
//! of `createMarketingWorker().send` (apps/worker/src/marketing.ts) with `sendCampaignBatch`
//! (packages/core/src/marketing/campaigns.ts). One job (`{ storeId, campaignId }`) sends up to 10
//! batches of 50 queued messages, each batch in its own store transaction:
//!
//! - consent is checked again (withdrawn: `skipped`, "unsubscribed"; no customer or no consent:
//!   `skipped`, "no_consent", counted as failed as in TS);
//! - no email / WhatsApp channel: `failed`;
//! - the message is built by the render step (`marketingMessage`: merge tags, blocks or visual
//!   design, open pixel, tracked links, unsubscribe link and headers, or the WhatsApp template
//!   body) and sent here: the store's SES or the platform account (suppressed addresses `skipped`),
//!   or WhatsApp's Graph API;
//! - the row records the outcome (`recordMarketingOutcome`); when nothing is queued any more the
//!   campaign is `sent`, or `failed` when it had an audience and nothing went out.

use super::super::member_alerts::{at, now_ms};
use super::super::Ctx;
use crate::db::{with_store, Cached};
use crate::deliver::{self, Channel};
use crate::ses::{self, SendResult};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

pub const BATCH_SIZE: i64 = 50;
const BATCHES_PER_JOB: usize = 10;

/// JS `s.slice(0, n)` by UTF-16 units (whole characters).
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

async fn mark(tx: &Transaction<'_>, id: Uuid, status: &str, error: &str) -> anyhow::Result<()> {
    tx.exec("update marketing_message set status = $1, error = $2 where id = $3", &[&status, &error, &id]).await?;
    Ok(())
}

/// `recordMarketingOutcome(tx, messageId, channelId, result)`.
pub(super) async fn record(tx: &Transaction<'_>, id: Uuid, channel: &str, r: &SendResult, now: i64) -> anyhow::Result<()> {
    let (status, provider, error) = r.row();
    let error = error.map(|e| slice16(e, 500));
    let sent_at = matches!(r, SendResult::Sent(_)).then(|| at(now));
    tx.exec(
        "update marketing_message set channel = $1, status = $2, provider_ref = $3, error = $4, sent_at = $5 where id = $6",
        &[&channel, &status, &provider, &error, &sent_at, &id],
    )
    .await?;
    Ok(())
}

/// `sendCampaignBatch(tx, storeId, deps, campaignId)`: (sent, failed, done).
pub async fn send_batch(tx: &Transaction<'_>, render: &crate::render::Renderer, http: &reqwest::Client, store: Uuid, campaign: Uuid, fallback: &str, now: i64) -> anyhow::Result<(i64, i64, bool)> {
    let Some(c) = tx.q_opt("select status, kind, audience_count from marketing_campaign where id = $1", &[&campaign]).await? else { return Ok((0, 0, true)) };
    let (status, kind, audience): (String, String, i32) = (c.get(0), c.get(1), c.get(2));
    if status != "sending" {
        return Ok((0, 0, true));
    }
    let batch = tx
        .q(
            "select id, \"to\", customer_id, (select name from customer where customer.id = marketing_message.customer_id) from marketing_message \
             where campaign_id = $1 and status = 'queued' order by id asc limit $2 for update skip locked",
            &[&campaign, &BATCH_SIZE],
        )
        .await?;
    let srow = tx.q_opt("select name, notifications, contact_email from store where id = $1", &[&store]).await?;
    let store_name: String = srow.as_ref().map(|r| r.get(0)).unwrap_or_default();
    let notifications: Option<Json> = srow.as_ref().and_then(|r| r.get(1));
    let contact: Option<String> = srow.as_ref().and_then(|r| r.get(2));
    let channels = deliver::store_channels(tx, store, &store_name, notifications.as_ref(), contact).await?;
    let channel = channels.into_iter().find(|ch| if kind == "email" { ch.is_email() } else { matches!(ch, Channel::Whatsapp(_)) });
    let suppressions = deliver::active_suppressions(tx).await?;
    let storefront = crate::order_notify::storefront_origin(tx, store, fallback).await?;
    let consent_col = if kind == "email" { "accepts_marketing" } else { "accepts_whatsapp" };
    let (mut sent, mut failed) = (0, 0);
    for r in &batch {
        let (id, to, customer, name): (Uuid, String, Option<Uuid>, Option<String>) = (r.get(0), r.get(1), r.get(2), r.get(3));
        // Consent can be withdrawn between scheduling and this batch.
        // rust-api-ok: the consent check per recipient, as TS does (50 a batch)
        let still = tx.q_opt(&format!("select (unsubscribed_at is null and {consent_col}) as ok from customer where id = $1"), &[&customer]).await?;
        if customer.is_some() && still.as_ref().is_some_and(|s| s.get::<_, Option<bool>>(0) != Some(true)) {
            // rust-api-ok: one write per recipient (50 a batch)
            mark(tx, id, "skipped", "unsubscribed").await?;
            continue;
        }
        let Some(ch) = &channel else {
            // rust-api-ok: one write per recipient (50 a batch)
            mark(tx, id, "failed", &format!("no {kind} channel is enabled")).await?;
            failed += 1;
            continue;
        };
        let mut req = json!({ "op": "marketingMessage", "storeId": store.to_string(), "campaignId": campaign.to_string(), "messageId": id.to_string(), "to": to, "customerId": customer.map(|c| c.to_string()), "name": name, "storefrontUrl": storefront });
        if let Channel::Whatsapp(w) = ch {
            req["phoneTo"] = json!(deliver::whatsapp_to(&to));
            req["useTextMessages"] = json!(w.use_text_messages);
            req["templateLanguage"] = json!(w.template_language);
        }
        let built = render.marketing_message(req).await?;
        let result = match built.get("kind").and_then(Json::as_str) {
            Some("email") => {
                let Channel::Email(cfg) = ch else { unreachable!() };
                let key = to.trim().to_lowercase();
                match suppressions.iter().find(|(e, _)| *e == key) {
                    Some((_, reason)) => SendResult::Failed(deliver::suppressed_error(reason)),
                    None => {
                        let s = |k: &str| built.get(k).and_then(Json::as_str).unwrap_or("").to_string();
                        let headers: Vec<(String, String)> = built
                            .get("headers")
                            .and_then(Json::as_array)
                            .into_iter()
                            .flatten()
                            .map(|h| (h.get("name").and_then(Json::as_str).unwrap_or("").to_string(), h.get("value").and_then(Json::as_str).unwrap_or("").to_string()))
                            .collect();
                        // rust-api-ok: one send per recipient, inside the batch as TS does
                        ses::send(http, cfg, &to, &s("subject"), &s("text"), &s("html"), &headers).await
                    }
                }
            }
            Some("whatsapp") => {
                let Channel::Whatsapp(w) = ch else { unreachable!() };
                match deliver::whatsapp_to(&to) {
                    None => SendResult::Failed("recipient has no phone".into()),
                    Some(_) => deliver::graph_post(http, w, built.get("body").and_then(Json::as_str).unwrap_or("").to_string()).await,
                }
            }
            _ => {
                // `skipForConsent`: the row is skipped and the send counts as failed.
                // rust-api-ok: one write per recipient (50 a batch)
                mark(tx, id, "skipped", "no_consent").await?;
                failed += 1;
                continue;
            }
        };
        // rust-api-ok: one write per recipient (50 a batch)
        record(tx, id, ch.id(), &result, now).await?;
        match &result {
            SendResult::Sent(_) => sent += 1,
            SendResult::Failed(e) if !e.starts_with(deliver::SUPPRESSED_PREFIX) => failed += 1,
            SendResult::Failed(_) => {}
        }
    }
    let left: i32 = tx.q_one("select count(*)::int from marketing_message where campaign_id = $1 and status = 'queued'", &[&campaign]).await?.get(0);
    let done = left == 0;
    if done {
        let ok: i32 = tx.q_one("select (count(*) filter (where status = 'sent'))::int from marketing_message where campaign_id = $1", &[&campaign]).await?.get(0);
        let status = if ok == 0 && audience > 0 { "failed" } else { "sent" };
        tx.exec("update marketing_campaign set status = $1, finished_at = $2, updated_at = $2 where id = $3", &[&status, &at(now), &campaign]).await?;
    }
    Ok((sent, failed, done))
}

/// One `{marketing}-send` job: up to 10 batches; `{ sent, failed }`.
pub async fn run_job(ctx: &Ctx, render: &std::sync::Arc<crate::render::Renderer>, data: &Json) -> anyhow::Result<Json> {
    let store = data.get("storeId").and_then(Json::as_str).ok_or_else(|| anyhow::anyhow!("storeId missing"))?.to_string();
    let campaign: Uuid = data.get("campaignId").and_then(Json::as_str).ok_or_else(|| anyhow::anyhow!("campaignId missing"))?.parse()?;
    let sid: Uuid = store.parse()?;
    let fallback = std::env::var("STOREFRONT_URL").unwrap_or_default();
    let (mut sent, mut failed) = (0, 0);
    for _ in 0..BATCHES_PER_JOB {
        let (fb, http, r) = (fallback.clone(), ctx.http.clone(), render.clone());
        let (s, f, done) = with_store(&ctx.pool, &store, move |tx| async move { send_batch(tx, &r, &http, sid, campaign, &fb, now_ms()).await }.boxed()).await?;
        sent += s;
        failed += f;
        if done {
            break;
        }
    }
    Ok(json!({ "sent": sent, "failed": failed }))
}

/// The `{marketing}-send` Worker's processor (fair per store, `QUEUE_LIMITS.marketingSend`).
pub fn queue_processor(ctx: std::sync::Arc<Ctx>, render: std::sync::Arc<crate::render::Renderer>) -> crate::bull::Processor {
    std::sync::Arc::new(move |job: crate::bull::Job| {
        let (ctx, render) = (ctx.clone(), render.clone());
        async move { run_job(&ctx, &render, &job.data).await.map_err(|e| crate::bull::JobError::Fail(format!("{e:#}"))) }.boxed()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cut_like_js() {
        assert_eq!(slice16("abc", 2), "ab");
        assert_eq!(slice16("a😀b", 3), "a😀");
        assert_eq!(slice16("a😀b", 2), "a");
    }
}
