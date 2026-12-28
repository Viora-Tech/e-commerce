//! `{notifications}-send`: `createNotificationWorker`'s processor (apps/worker/src/notifications.ts),
//! fair per store (`QUEUE_LIMITS.notifications`).
//!
//! Native in Rust, for order messages (every template with an order):
//! - the team's new-order alert (`notifyMembersOfNewOrder`: members who turned "New order" on
//!   and may read orders, the order's data with the admin link), first attempt only, never a
//!   staff resend, only with `ADMIN_URL`; a failure is logged and never fails the job;
//! - the app lifecycle event (`order.paid` / `order.fulfilled` on `{apps}-events`, its own job id);
//! - the order message itself (`deliverNotification`, src/order_notify.rs), one row per channel;
//!   a channel failure throws so BullMQ retries.
//!
//! Handed to the TS render step:
//! - gift cards bought on a paid order (`fulfilGiftCardsForOrder`: issue codes, email them), only
//!   when the order has gift card lines or undelivered cards (op `giftCards`);
//! - the messages without an order (newsletter and back-in-stock confirms, contact form, Reviews
//!   and Affiliates messages): apps/worker's own `notificationJobRunner` (op `notificationJob`),
//!   including Reviews' "email went, WhatsApp failed" `sentChannels` save;
//! - an order message the Rust path refuses (a transfer abroad with an amount): `deliverNotification`
//!   in TS (op `notificationDeliver`).

use super::{add, backoff, s, truthy, Attempt, APP_EVENTS_QUEUE, NOTIFICATIONS_QUEUE};
use crate::bull::pack::P;
use crate::bull::JobError;
use crate::db::{with_store, Cached};
use crate::deliver::{DeliveryResult, Deps};
use crate::jobs::member_alerts::{alert_members, deliver_to_member};
use crate::jobs::Ctx;
use crate::order_notify::{build_template_data, deliver_notification, NotifyInput};
use crate::render::Renderer;
use std::sync::Arc;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

/// Templates with no order: their branches run in TS (`notificationJobRunner`).
const WITHOUT_ORDER: [&str; 11] = [
    "newsletter_confirm",
    "contact_message",
    "back_in_stock_confirm",
    "review_request",
    "review_reminder",
    "affiliate_update",
    "affiliate_application",
    "review_reply",
    "question_answered",
    "question_asked",
    "review_reward",
];

/// `appEventForTemplate`.
fn app_event(template: &str) -> Option<&'static str> {
    match template {
        "payment_received" => Some("order.paid"),
        "order_shipped" => Some("order.fulfilled"),
        _ => None,
    }
}

fn failures(results: &[Json]) -> Vec<String> {
    results
        .iter()
        .filter(|r| r.get("ok").and_then(Json::as_bool) != Some(true) && r.get("skipped").and_then(Json::as_bool) != Some(true))
        .map(|r| format!("{}: {}", r.get("channel").and_then(Json::as_str).unwrap_or(""), r.get("error").and_then(Json::as_str).unwrap_or("undefined")))
        .collect()
}

pub async fn run(ctx: &Ctx, render: &Arc<Renderer>, data: &Json, attempt: &Attempt) -> Result<Json, JobError> {
    let template = s(data, "template");
    if WITHOUT_ORDER.contains(&template) {
        let out = render
            .queue_op(json!({ "op": "notificationJob", "data": data, "attemptsMade": attempt.made }), 300)
            .await
            .map_err(|e| JobError::Fail(format!("{e:#}")))?;
        if let Some(saved) = out.get("data").filter(|d| d.is_object()) {
            super::update_data(ctx, NOTIFICATIONS_QUEUE, &attempt.id, saved).await.map_err(|e| JobError::Fail(format!("{e:#}")))?;
        }
        if let Some(err) = out.get("error").and_then(Json::as_str) {
            return Err(JobError::Fail(err.to_string()));
        }
        return Ok(out.get("results").cloned().unwrap_or(json!([])));
    }
    run_order(ctx, render, data, attempt).await.map_err(|e| JobError::Fail(format!("{e:#}")))?
}

/// The order path; the outer error is an infrastructure failure, the inner one a channel failure.
async fn run_order(ctx: &Ctx, render: &Arc<Renderer>, data: &Json, attempt: &Attempt) -> anyhow::Result<Result<Json, JobError>> {
    let store = s(data, "storeId").to_string();
    let template = s(data, "template").to_string();
    let order: Uuid = s(data, "orderId").parse()?;
    let resend = truthy(data.get("resend"));
    let admin_url = std::env::var("ADMIN_URL").ok().filter(|a| !a.is_empty());

    if template == "order_placed" && !resend && attempt.made == 0 {
        if let Some(admin) = admin_url.as_deref() {
            match members_new_order(ctx, render, &store, order, admin).await {
                Ok(sent) => {
                    for r in sent {
                        log_delivery("staff_new_order", &store, &r);
                    }
                }
                Err(e) => eprintln!("new order member alert failed store={store} order={order}: {e:#}"),
            }
        }
    }
    if let Some(event) = app_event(&template).filter(|_| !resend) {
        // `enqueueAppEvent`: queued before delivery, its job id makes a retry's repeat a no-op.
        let job = json!({ "storeId": store, "event": event, "orderId": order.to_string() });
        let id = format!("{store}:{event}:{order}");
        add(ctx, APP_EVENTS_QUEUE, event, &job, Some(&id), vec![("jobId", P::s(id.clone())), ("attempts", P::n(5)), ("backoff", backoff("exponential", 10_000.0))]).await?;
    }
    if template == "payment_received" && !resend && has_gift_cards(ctx, &store, order).await? {
        let out = render.queue_op(json!({ "op": "giftCards", "storeId": store, "orderId": order.to_string() }), 300).await?;
        for d in out.get("deliveries").and_then(Json::as_array).into_iter().flatten() {
            eprintln!("gift_card store={store} order={order} channel={} ok={}", d.get("channel").and_then(Json::as_str).unwrap_or(""), d.get("ok").and_then(Json::as_bool).unwrap_or(false));
        }
    }

    let input = NotifyInput {
        order,
        template: template.clone(),
        custom: data.get("custom").filter(|c| truthy(Some(c))).cloned(),
        requires: data.get("requires").and_then(Json::as_str).map(String::from),
        // A keyed job is one of several of the same template: send it even though it went before.
        resend: data.get("key").is_some(),
        return_id: data.get("returnId").and_then(Json::as_str).map(str::parse).transpose()?,
        refund_id: data.get("refundId").and_then(Json::as_str).map(str::parse).transpose()?,
        shipment_id: data.get("shipmentId").and_then(Json::as_str).map(str::parse).transpose()?,
    };
    let http = ctx.http.clone();
    let owned = render.clone();
    let sid: Uuid = store.parse()?;
    let delivered = with_store(&ctx.pool, &store, |tx| {
        async move {
            let deps = Deps { http: &http, render: &owned };
            deliver_notification(tx, &deps, sid, &input).await
        }
        .boxed()
    })
    .await;
    let results: Vec<Json> = match delivered {
        Ok(rs) => rs.iter().map(DeliveryResult::to_json).collect(),
        // The one order message the Rust path refuses: TS sends it (same rows, same retry rule).
        Err(e) if format!("{e:#}").contains("not ported to worker-rs") => {
            let out = render.queue_op(json!({ "op": "notificationDeliver", "data": data }), 300).await?;
            out.get("results").and_then(Json::as_array).cloned().unwrap_or_default()
        }
        Err(e) => return Err(e),
    };
    for r in &results {
        eprintln!(
            "notification {} store={store} order={order} channel={} ok={}",
            template,
            r.get("channel").and_then(Json::as_str).unwrap_or(""),
            r.get("ok").and_then(Json::as_bool).unwrap_or(false)
        );
    }
    let bad = failures(&results);
    if !bad.is_empty() {
        return Ok(Err(JobError::Fail(bad.join("; "))));
    }
    Ok(Ok(Json::Array(results)))
}

fn log_delivery(template: &str, store: &str, r: &DeliveryResult) {
    if r.ok {
        eprintln!("notification sent {template} store={store} channel={}", r.channel);
    } else {
        eprintln!("notification failed {template} store={store} channel={} error={}", r.channel, r.error.as_deref().unwrap_or(""));
    }
}

/// `fulfilGiftCardsForOrder` has work: gift card lines on the order, or cards not yet emailed.
async fn has_gift_cards(ctx: &Ctx, store: &str, order: Uuid) -> anyhow::Result<bool> {
    with_store(&ctx.pool, store, move |tx| {
        async move {
            let row = tx
                .q_one(
                    "select exists(select 1 from order_line where order_id = $1 and gift_card) or exists(select 1 from gift_card where order_id = $1 and delivered_at is null)",
                    &[&order],
                )
                .await?;
            Ok(row.get::<_, bool>(0))
        }
        .boxed()
    })
    .await
}

/// `notifyMembersOfNewOrder`: one `staff_new_order` per member who wants it.
async fn members_new_order(ctx: &Ctx, render: &Arc<Renderer>, store: &str, order: Uuid, admin_url: &str) -> anyhow::Result<Vec<DeliveryResult>> {
    let http = ctx.http.clone();
    let sid: Uuid = store.parse()?;
    let action = format!("{}/orders/{}", admin_url.trim_end_matches('/'), order);
    let render = render.clone();
    with_store(&ctx.pool, store, move |tx| {
        async move {
            let members = alert_members(tx, sid, "newOrder", "orders.read").await?;
            if members.is_empty() {
                return Ok(vec![]);
            }
            let deps = Deps { http: &http, render: &render };
            let Some(built) = build_template_data(tx, &deps, sid, order, None, None, crate::bull::now_ms()).await? else { return Ok(vec![]) };
            let mut d = built.data;
            // The shopper's thank-you link is not for staff; theirs opens the order in the admin.
            d.remove("orderUrl");
            d.insert("actionUrl".into(), json!(action));
            let data = Json::Object(d);
            let mut out = Vec::new();
            for m in &members {
                out.extend(deliver_to_member(tx, &deps, sid, "staff_new_order", &m.email, m.phone.as_deref(), m.prefs.get("newOrder"), &data).await?);
            }
            Ok(out)
        }
        .boxed()
    })
    .await
}
