//! The `refund-sync` sweep (apps/worker/src/refund-sync.ts `createRefundSync`, daily): gateways
//! that send no refund webhooks (Decentro, Snapmint) are asked about refunds still `pending`
//! (`syncPendingRefunds`, core payments/refund-sync.ts): 1 hour to 60 days old, oldest first,
//! up to 100 per store, each asked outside any transaction and recorded in a short one of its
//! own through `settleRefunds` (core payments/refund-settle.ts): the refund row, the payment's
//! `refunded` / `captured` status (`syncRefundedStatus`), the order's statuses
//! (`recomputeOrderStatuses`) and one `refund.settled` outbox row per refund that turned
//! processed. One store failing is logged and skipped.

use super::payment_fees::providers_for;
use super::prune::js_now;
use super::shipping_tracker::recompute::{outbox, recompute};
use super::Ctx;
use crate::db::{store_ids, with_store, Cached};
use chrono::Duration;
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const PER_STORE_LIMIT: i64 = 100;
const DAY_MS: i64 = 86_400_000;
/// Gateways with `fetchRefundStatus`.
const REFUND_GATEWAYS: [&str; 2] = ["decentro", "snapmint"];

#[derive(Default)]
struct Totals {
    checked: i64,
    processed: i64,
    failed: i64,
    errors: i64,
}

/// `refundedPaise(ctx, paymentId)`: refunds that did not fail.
pub async fn refunded_paise(tx: &Transaction<'_>, payment: Uuid) -> anyhow::Result<i64> {
    let r = tx.q_one("select coalesce(sum(amount_paise), 0)::bigint from refund where payment_id = $1 and status <> 'failed'", &[&payment]).await?;
    Ok(r.get(0))
}

/// `syncRefundedStatus(ctx, paymentId)`.
async fn sync_refunded_status(tx: &Transaction<'_>, payment: Uuid) -> anyhow::Result<()> {
    let Some(p) = tx.q_opt("select status, amount_paise from payment where id = $1 for update", &[&payment]).await? else { return Ok(()) };
    let status: String = p.get(0);
    if status != "captured" && status != "refunded" {
        return Ok(());
    }
    let back = refunded_paise(tx, payment).await?;
    let next = if back >= i64::from(p.get::<_, i32>(1)) { "refunded" } else { "captured" };
    if next != status {
        tx.exec("update payment set status = $1 where id = $2", &[&next, &payment]).await?;
    }
    Ok(())
}

/// `settleRefunds(ctx, eq(refund.id, id), status)`: true when the refund row changed.
pub async fn settle_refund(tx: &Transaction<'_>, store: Uuid, refund: Uuid, status: &str) -> anyhow::Result<bool> {
    let rows = tx.q("select id, order_id from refund where id = $1 and status <> $2", &[&refund, &status]).await?;
    if rows.is_empty() {
        return Ok(false);
    }
    let mut order_ids: Vec<Uuid> = Vec::new();
    for r in &rows {
        let o: Uuid = r.get(1);
        if !order_ids.contains(&o) {
            order_ids.push(o);
        }
    }
    tx.q("select id from \"order\" where id = any($1) for update", &[&order_ids]).await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let changed = tx.q("update refund set status = $1 where id = any($2) and status <> $1 returning id, order_id, payment_id", &[&status, &ids]).await?;
    if changed.is_empty() {
        return Ok(false);
    }
    let mut payments: Vec<Uuid> = Vec::new();
    let mut orders: Vec<Uuid> = Vec::new();
    for r in &changed {
        let p: Uuid = r.get(2);
        let o: Uuid = r.get(1);
        if !payments.contains(&p) {
            payments.push(p);
        }
        if !orders.contains(&o) {
            orders.push(o);
        }
    }
    for p in payments {
        sync_refunded_status(tx, p).await?;
    }
    for o in orders {
        recompute(tx, store, o).await?;
    }
    if status == "processed" {
        for r in &changed {
            let (id, order): (Uuid, Uuid) = (r.get(0), r.get(1));
            outbox(tx, store, "refund.settled", json!({ "orderId": order.to_string(), "refundId": id.to_string() })).await?;
        }
    }
    Ok(true)
}

/// `syncPendingRefunds(db, storeId, providers, { limit: 100 })`.
async fn sync_store(ctx: &Ctx, store: &str, t: &mut Totals) -> anyhow::Result<()> {
    let providers = providers_for(ctx, store, &REFUND_GATEWAYS).await?;
    if providers.is_empty() {
        return Ok(());
    }
    let sid: Uuid = store.parse()?;
    let now = js_now();
    let since = now - Duration::milliseconds(60 * DAY_MS);
    let before = now - Duration::milliseconds(3_600_000);
    let ids: Vec<String> = providers.iter().map(|p| p.id.clone()).collect();
    let rows = with_store(&ctx.pool, store, move |tx| {
        async move {
            Ok(tx
                .q(
                    "select r.id, r.provider_refund_id, p.provider from refund r inner join payment p on p.id = r.payment_id \
                     where r.status = 'pending' and r.provider_refund_id is not null and p.provider = any($1) \
                       and r.created_at > $2 and r.created_at < $3 \
                     order by r.created_at asc limit $4",
                    &[&ids, &since, &before, &PER_STORE_LIMIT],
                )
                .await?
                .iter()
                .map(|r| (r.get::<_, Uuid>(0), r.get::<_, Option<String>>(1), r.get::<_, String>(2)))
                .collect::<Vec<_>>())
        }
        .boxed()
    })
    .await?;
    for (id, provider_refund_id, provider) in rows {
        let Some(gw) = providers.iter().find(|p| p.id == provider) else { continue };
        let Some(prid) = provider_refund_id.filter(|s| !s.is_empty()) else { continue };
        t.checked += 1;
        let state = match gw.fetch_refund_status(&ctx.http, &prid).await {
            Ok(s) => s,
            Err(e) => {
                t.errors += 1;
                eprintln!("[refund-sync] refund status lookup failed store={store} refund={id} provider={provider}: {e:#}");
                continue;
            }
        };
        if state == "pending" {
            continue;
        }
        let changed = with_store(&ctx.pool, store, move |tx| async move { settle_refund(tx, sid, id, state).await }.boxed()).await?;
        if changed {
            if state == "processed" {
                t.processed += 1;
            } else {
                t.failed += 1;
            }
        }
    }
    Ok(())
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = store_ids(&ctx.pool, "select stores_with_pending_gateway_refunds() as id", &[]).await?;
    let mut t = Totals::default();
    for store in &stores {
        if let Err(e) = sync_store(ctx, store, &mut t).await {
            eprintln!("[refund-sync] refund status sync failed store={store}: {e:#}");
        }
    }
    if t.checked > 0 {
        eprintln!("[refund-sync] pending refunds synced checked={} processed={} failed={} errors={}", t.checked, t.processed, t.failed, t.errors);
    }
    Ok(json!({ "stores": stores.len(), "checked": t.checked, "processed": t.processed, "failed": t.failed, "errors": t.errors }))
}
