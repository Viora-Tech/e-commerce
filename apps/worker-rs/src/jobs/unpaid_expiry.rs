//! The `unpaid-order-expiry` sweep (apps/worker/src/payments-expiry.ts `createUnpaidOrderExpiry`,
//! every minute), step by step in the same order as TS:
//!
//! 1. Checkout drafts the gateway says were paid become orders (`recoverPaidCheckoutDrafts`):
//!    **TS step** (`money:draftRecover`: the gateway is asked, `applyPaymentStatus` converts).
//! 2. Per store with unpaid online orders or open checkout drafts:
//!    - the one "payment not finished" nudge (`queuePaymentPendingNudges`): **Rust**;
//!    - unpaid orders past the store's window expired (`expireUnpaidOrders`): **TS step**
//!      (`money:unpaidExpire`: the gateway is asked first, then `cancelOrder` gives stock, store
//!      credit, gift cards and code uses back and recomputes the order).
//! 3. Manual UPI / bank transfer follow-up (`runManualFollowUp`): **TS step** (it cancels).
//! 4. COD confirmation deadlines (`runCodConfirmationSweep`): **TS step** (it cancels).
//! 5. "Ask to pay online" reminders (`runPayOnlineReminders`): **TS step** (it sends).
//! 6. Draft holds past their date (`releaseExpiredDraftHolds`): **Rust**.
//! 7. Exchange holds past their date (`releaseExpiredExchangeHolds`): **Rust**.
//! 8. Checkout drafts quiet for 7 days stop waiting (`expireCheckoutDrafts`): **Rust**.
//!
//! The TS steps run in the render step's TS process (render/money.ts) with the providers TS
//! resolves itself, so money, stock and order status are written by the same code as on TS.
//! One store failing a step is logged and skipped; the next tick tries again.

use super::prune::js_now;
use super::shipping_tracker::recompute::{note, outbox};
use super::Ctx;
use crate::db::{store_ids, with_store, Cached};
use chrono::{DateTime, Duration, Utc};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

/// `EXPIRY_EXEMPT_METHODS`: COD, transfers, gift cards and store credit.
const EXEMPT: [&str; 4] = ["cod", "manual", "gift_card", "store_credit"];
/// `SPLIT_TENDER_PROVIDERS`.
const SPLIT: [&str; 2] = ["gift_card", "store_credit"];
/// `KEYS_REFUSED_PREFIX` (packages/payments failure-reasons.ts).
const KEYS_REFUSED_PREFIX: &str = "The payment gateway rejected the store’s API keys";
const PAYMENT_PENDING_AFTER_MINUTES: i64 = 30;
const NUDGE_WINDOW_MS: i64 = 86_400_000;
const NUDGE_BATCH: i64 = 50;
const CHECKOUT_DRAFT_EXPIRY_DAYS: i64 = 7;
const DAY_MS: i64 = 86_400_000;

// ---- stock held by drafts and exchanges --------------------------------------------------------

/// `releaseReserved(ctx, held)`: held units back on sale, a bundle's on its components.
pub async fn release_reserved(tx: &Transaction<'_>, held: &[Json]) -> anyhow::Result<()> {
    for h in held {
        let variant: Uuid = h.get("variantId").and_then(Json::as_str).unwrap_or("").parse()?;
        let location: Uuid = h.get("locationId").and_then(Json::as_str).unwrap_or("").parse()?;
        let quantity = h.get("quantity").and_then(Json::as_i64).ok_or_else(|| anyhow::anyhow!("held stock without a quantity"))?;
        let rows = tx
            .q(
                "select vc.component_variant_id, vc.quantity from variant_component vc \
                 inner join variant v on v.id = vc.variant_id inner join product p on p.id = v.product_id \
                 where vc.variant_id = $1 order by vc.variant_id, vc.component_variant_id",
                &[&variant],
            )
            .await?;
        let moves: Vec<(Uuid, i64)> = if rows.is_empty() {
            vec![(variant, quantity)]
        } else {
            rows.iter().filter_map(|r| r.get::<_, Option<Uuid>>(0).map(|c| (c, quantity * i64::from(r.get::<_, i32>(1))))).collect()
        };
        for (v, q) in moves {
            let q = i32::try_from(q)?;
            tx.exec("update inventory_level set reserved = greatest(0, reserved - $1) where variant_id = $2 and location_id = $3", &[&q, &v, &location]).await?;
        }
    }
    Ok(())
}

/// `releaseDraftHold(ctx, draft)`: a draft's held stock back, its hold cleared.
async fn release_draft_hold(tx: &Transaction<'_>, id: Uuid, held: Option<&Json>) -> anyhow::Result<()> {
    let Some(list) = held.and_then(Json::as_array).filter(|l| !l.is_empty()) else { return Ok(()) };
    release_reserved(tx, list).await?;
    tx.exec("update \"order\" set draft_reserved = null, reserved_until = null where id = $1", &[&id]).await?;
    Ok(())
}

/// `releaseExpiredDraftHolds(ctx)`.
async fn release_expired_draft_holds(tx: &Transaction<'_>, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let rows = tx.q("select id, draft_reserved from \"order\" where status = 'draft' and reserved_until is not null and reserved_until < $1 for update", &[&now]).await?;
    for r in &rows {
        let held: Option<Json> = r.get(1);
        release_draft_hold(tx, r.get(0), held.as_ref()).await?;
    }
    Ok(rows.len() as i64)
}

/// `releaseExpiredExchangeHolds(ctx)`.
async fn release_expired_exchange_holds(tx: &Transaction<'_>, store: Uuid, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let rows = tx
        .q(
            "select id, held_stock from return_request where store_id = $1 and kind <> 'rto' and held_stock is not null and held_until < $2 for update",
            &[&store, &now],
        )
        .await?;
    for r in &rows {
        let id: Uuid = r.get(0);
        let held: Option<Json> = r.get(1);
        // `releaseExchangeHold`: a JSON null reads as no hold.
        let Some(held) = held.filter(|h| !h.is_null()) else { continue };
        if let Some(list) = held.as_array().filter(|l| !l.is_empty()) {
            release_reserved(tx, list).await?;
        }
        tx.exec("update return_request set held_stock = null where id = $1", &[&id]).await?;
    }
    Ok(rows.len() as i64)
}

/// `expireCheckoutDrafts(ctx)` with `retireCheckoutDraft` for each.
async fn expire_checkout_drafts(tx: &Transaction<'_>, store: Uuid, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let cutoff = now - Duration::milliseconds(CHECKOUT_DRAFT_EXPIRY_DAYS * DAY_MS);
    let rows = tx
        .q(
            "select id, draft_reserved from \"order\" \
             where status = 'draft' and draft_source = 'checkout' and draft_expired_at is null and last_activity_at < $1 \
               and not exists (select 1 from payment p where p.order_id = \"order\".\"id\" and p.status in ('authorized', 'captured')) \
             limit 50 for update",
            &[&cutoff],
        )
        .await?;
    let note_body = format!("Expired: no payment within {CHECKOUT_DRAFT_EXPIRY_DAYS} days. Held stock was released.");
    for r in &rows {
        let id: Uuid = r.get(0);
        let held: Option<Json> = r.get(1);
        release_draft_hold(tx, id, held.as_ref()).await?;
        // `releaseOrderDiscountUses`.
        let uses = tx.q("delete from discount_usage where order_id = $1 returning discount_id, counted", &[&id]).await?;
        for u in &uses {
            if u.get::<_, bool>(1) {
                let d: Uuid = u.get(0);
                tx.exec("update discount set used_count = greatest(used_count - 1, 0) where id = $1", &[&d]).await?;
            }
        }
        // `cancelOpenAttempts`.
        tx.exec(
            "update payment set status = 'cancelled', error = $2 where order_id = $1 and status in ('created', 'pending') and provider <> all($3)",
            &[&id, &"Draft expired unpaid", &&SPLIT[..]],
        )
        .await?;
        tx.exec("update \"order\" set draft_expired_at = $2 where id = $1", &[&id, &now]).await?;
        note(tx, store, id, &note_body, Some("system")).await?;
    }
    Ok(rows.len() as i64)
}

// ---- the "payment not finished" nudge ---------------------------------------------------------

/// `paymentNudgeAfterMinutes(expireAfterMinutes)`.
fn nudge_after_minutes(expire: i64) -> i64 {
    if expire == 0 {
        return PAYMENT_PENDING_AFTER_MINUTES;
    }
    PAYMENT_PENDING_AFTER_MINUTES.min(expire.div_euclid(2)).max(1)
}

/// `queuePaymentPendingNudges(ctx)`: one `order.payment_pending` row per order, at most once.
async fn queue_nudges(tx: &Transaction<'_>, store: Uuid, message_on: bool, now: DateTime<Utc>) -> anyhow::Result<i64> {
    if !message_on {
        return Ok(0);
    }
    // rust-api-ok: one store row inside the store's own transaction
    let s = tx.q_opt("select payments from store where id = $1", &[&store]).await?;
    let payments: Option<Json> = s.as_ref().and_then(|r| r.get(0));
    let expire = crate::payment_settings::parse_or_default(payments.as_ref()).get("expireUnpaidAfterMinutes").and_then(Json::as_i64).unwrap_or(30);
    let due = now - Duration::minutes(nudge_after_minutes(expire));
    let oldest = now - Duration::milliseconds(NUDGE_WINDOW_MS);
    let like = format!("{KEYS_REFUSED_PREFIX}%");
    let rows = tx
        .q(
            "select o.id from \"order\" o \
             where (o.status = 'open' or (o.status = 'draft' and o.draft_source = 'checkout' and o.draft_expired_at is null)) \
               and o.checkout_paid_at is null and o.cart_id is not null and o.imported_from is null \
               and o.payment_method <> all($1) and o.placed_at < $2 and o.placed_at > $3 \
               and not exists (select 1 from payment p where p.order_id = o.id and p.error like $4 \
                   and not exists (select 1 from payment q where q.order_id = p.order_id and q.attempt > p.attempt)) \
               and not exists (select 1 from outbox_event e where e.type = 'order.payment_pending' and e.payload->>'orderId' = o.id::text) \
             order by o.placed_at asc limit $5",
            &[&&EXEMPT[..], &due, &oldest, &like, &NUDGE_BATCH],
        )
        .await?;
    for r in &rows {
        let id: Uuid = r.get(0);
        outbox(tx, store, "order.payment_pending", json!({ "orderId": id.to_string() })).await?;
    }
    Ok(rows.len() as i64)
}

/// `messageOn(ctx, 'payment_pending')`: off only when the store switched it off and it may be.
async fn payment_pending_on(ctx: &Ctx, render: &crate::render::Renderer, store: &str) -> anyhow::Result<bool> {
    let sid: Uuid = store.parse()?;
    let raw = with_store(&ctx.pool, store, move |tx| {
        async move {
            // rust-api-ok: one store row inside the store's own transaction
            Ok(tx.q_opt("select notifications from store where id = $1", &[&sid]).await?.and_then(|r| r.get::<_, Option<Json>>(0)))
        }
        .boxed()
    })
    .await?;
    let (_, off) = crate::deliver::notification_settings(raw.as_ref());
    if !off.iter().any(|t| t == "payment_pending") {
        return Ok(true);
    }
    Ok(!render.switchable().await?.iter().any(|t| t == "payment_pending"))
}

// ---- TS steps ----------------------------------------------------------------------------------

/// Outcomes (`{ orderId, result, reason? }`) from a TS step; skipped ones are logged like TS.
fn outcomes(out: &Json, store: &str, what: &str) -> Vec<(String, String)> {
    let mut v = Vec::new();
    for o in out.get("outcomes").and_then(Json::as_array).into_iter().flatten() {
        let result = o.get("result").and_then(Json::as_str).unwrap_or("").to_string();
        let order = o.get("orderId").and_then(Json::as_str).unwrap_or("").to_string();
        if let Some(reason) = o.get("reason").and_then(Json::as_str) {
            if result == "skipped" || what == "manual transfer follow-up" {
                eprintln!("[unpaid-order-expiry] {what} skipped store={store} order={order} reason={reason}");
            }
        }
        v.push((order, result));
    }
    v
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let render = crate::render::Renderer::default();
    let drafted = store_ids(&ctx.pool, "select stores_with_open_checkout_drafts() as id", &[]).await?;
    let mut stores: Vec<String> = Vec::new();
    for s in store_ids(&ctx.pool, "select stores_with_unpaid_online_orders() as id", &[]).await?.into_iter().chain(drafted.iter().cloned()) {
        if !stores.contains(&s) {
            stores.push(s);
        }
    }
    let (mut cancelled, mut paid, mut nudged, mut drafts_paid) = (0i64, 0i64, 0i64, 0i64);

    // 1. Paid checkout drafts recovered.
    for store in &drafted {
        match render.money(json!({ "op": "money:draftRecover", "storeId": store })).await {
            Ok(out) => drafts_paid += outcomes(&out, store, "checkout draft payment check").iter().filter(|(_, r)| r == "paid").count() as i64,
            Err(e) => eprintln!("[unpaid-order-expiry] checkout draft payment check failed store={store}: {e:#}"),
        }
    }
    // 2. Nudges, then the expiry.
    for store in &stores {
        let nudge = async {
            let on = payment_pending_on(ctx, &render, store).await?;
            let sid: Uuid = store.parse()?;
            let now = js_now();
            with_store(&ctx.pool, store, move |tx| async move { queue_nudges(tx, sid, on, now).await }.boxed()).await
        }
        .await;
        match nudge {
            Ok(n) => nudged += n,
            Err(e) => eprintln!("[unpaid-order-expiry] payment pending nudge failed store={store}: {e:#}"),
        }
        match render.money(json!({ "op": "money:unpaidExpire", "storeId": store })).await {
            Ok(out) => {
                for (_, r) in outcomes(&out, store, "unpaid order expiry") {
                    if r == "cancelled" {
                        cancelled += 1;
                    }
                    if r == "paid" {
                        paid += 1;
                    }
                }
            }
            Err(e) => eprintln!("[unpaid-order-expiry] unpaid order expiry failed store={store}: {e:#}"),
        }
    }
    if cancelled > 0 || paid > 0 {
        eprintln!("[unpaid-order-expiry] unpaid orders expired cancelled={cancelled} paid={paid}");
    }
    // 3. Manual transfers.
    let (mut noticed, mut transfers_cancelled) = (0i64, 0i64);
    for store in store_ids(&ctx.pool, "select stores_with_pending_manual_orders() as id", &[]).await? {
        match render.money(json!({ "op": "money:manualFollowUp", "storeId": store })).await {
            Ok(out) => {
                for (_, r) in outcomes(&out, &store, "manual transfer follow-up") {
                    if r == "noticed" {
                        noticed += 1;
                    }
                    if r == "cancelled" {
                        transfers_cancelled += 1;
                    }
                }
            }
            Err(e) => eprintln!("[unpaid-order-expiry] manual transfer follow-up failed store={store}: {e:#}"),
        }
    }
    // 4. COD confirmations.
    let (mut cod_flagged, mut cod_cancelled) = (0i64, 0i64);
    for store in store_ids(&ctx.pool, "select stores_with_pending_cod_checks() as id", &[]).await? {
        match render.money(json!({ "op": "money:codSweep", "storeId": store })).await {
            Ok(out) => {
                cod_flagged += out.get("flagged").and_then(Json::as_i64).unwrap_or(0);
                cod_cancelled += out.get("cancelled").and_then(Json::as_i64).unwrap_or(0);
            }
            Err(e) => eprintln!("[unpaid-order-expiry] cod confirmation sweep failed store={store}: {e:#}"),
        }
    }
    // 5. Pay online reminders.
    let mut pay_online = 0i64;
    for store in store_ids(&ctx.pool, "select stores_with_pay_online_requests() as id", &[]).await? {
        match render.money(json!({ "op": "money:payOnline", "storeId": store })).await {
            Ok(out) => pay_online += out.get("reminded").and_then(Json::as_i64).unwrap_or(0),
            Err(e) => eprintln!("[unpaid-order-expiry] pay online reminder failed store={store}: {e:#}"),
        }
    }
    // 6. Draft holds.
    let mut draft_holds = 0i64;
    for store in store_ids(&ctx.pool, "select stores_with_expired_draft_holds() as id", &[]).await? {
        let now = js_now();
        match with_store(&ctx.pool, &store, move |tx| async move { release_expired_draft_holds(tx, now).await }.boxed()).await {
            Ok(n) => draft_holds += n,
            Err(e) => eprintln!("[unpaid-order-expiry] draft hold release failed store={store}: {e:#}"),
        }
    }
    // 7. Exchange holds.
    let mut exchange_holds = 0i64;
    for store in store_ids(&ctx.pool, "select stores_with_expired_exchange_holds() as id", &[]).await? {
        let now = js_now();
        let sid: Uuid = store.parse()?;
        match with_store(&ctx.pool, &store, move |tx| async move { release_expired_exchange_holds(tx, sid, now).await }.boxed()).await {
            Ok(n) => exchange_holds += n,
            Err(e) => eprintln!("[unpaid-order-expiry] exchange hold release failed store={store}: {e:#}"),
        }
    }
    // 8. Quiet checkout drafts.
    let mut drafts_expired = 0i64;
    for store in &drafted {
        let now = js_now();
        let sid: Uuid = store.parse()?;
        match with_store(&ctx.pool, store, move |tx| async move { expire_checkout_drafts(tx, sid, now).await }.boxed()).await {
            Ok(n) => drafts_expired += n,
            Err(e) => eprintln!("[unpaid-order-expiry] checkout draft expiry failed store={store}: {e:#}"),
        }
    }
    Ok(json!({
        "stores": stores.len(),
        "cancelled": cancelled,
        "paid": paid,
        "draftsPaid": drafts_paid,
        "nudged": nudged,
        "noticed": noticed,
        "transfersCancelled": transfers_cancelled,
        "codFlagged": cod_flagged,
        "codCancelled": cod_cancelled,
        "payOnlineReminded": pay_online,
        "draftHoldsReleased": draft_holds,
        "exchangeHoldsReleased": exchange_holds,
        "checkoutDraftsExpired": drafts_expired,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nudge_delay() {
        assert_eq!(nudge_after_minutes(0), 30);
        assert_eq!(nudge_after_minutes(30), 15);
        assert_eq!(nudge_after_minutes(1), 1);
        assert_eq!(nudge_after_minutes(600), 30);
    }
}
