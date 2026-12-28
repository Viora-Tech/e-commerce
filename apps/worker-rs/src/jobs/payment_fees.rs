//! The `payment-fees` sweep (apps/worker/src/payment-fees.ts `createPaymentFeeSync`, every 30
//! minutes): every store with a recent Razorpay or Cashfree capture whose fee is not known asks
//! the gateway (`syncPaymentFees`, core payments/charges.ts) and records it
//! (`recordPaymentCharges`): the merchant's part of the fee (`merchantFee`), the way the shopper
//! paid and, for a payment in another currency, the rupees it settled at. Up to 100 payments per
//! store, newest first, 250 ms apart, each written in its own short transaction; gateway calls
//! never sit inside a transaction (the Razorpay Connect token refresh does, as in TS). One store
//! failing is logged and skipped.

use super::gateways::{method_detail, refresh_credentials, started_providers, Charges, Gateway};
use super::prune::js_now;
use super::Ctx;
use crate::db::{store_ids, with_store, Cached};
use chrono::{DateTime, Duration, Utc};
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

/// `PER_STORE_LIMIT`.
const PER_STORE_LIMIT: i64 = 100;
const DAY_MS: i64 = 86_400_000;
/// Gateways with `fetchCharges`.
const FEE_GATEWAYS: [&str; 3] = ["razorpay", "razorpay_upi", "cashfree"];

#[derive(Default)]
struct Totals {
    checked: i64,
    recorded: i64,
    pending: i64,
    failed: i64,
}

/// `providersFor(db, storeId, secret)`: OAuth tokens renewed, then the started providers.
pub async fn providers_for(ctx: &Ctx, store: &str, wanted: &'static [&'static str]) -> anyhow::Result<Vec<Gateway>> {
    let sid: Uuid = store.parse()?;
    let http = ctx.http.clone();
    with_store(&ctx.pool, store, move |tx| {
        async move {
            refresh_credentials(tx, sid, &http).await?;
            started_providers(tx, sid, wanted).await
        }
        .boxed()
    })
    .await
}

/// `merchantFee(charges, attemptPaise)`: the part of the fee the merchant bore.
fn merchant_fee(fee: Option<f64>, fee_tax: Option<f64>, gross: Option<i64>, attempt: i64) -> Option<(i64, Option<i64>)> {
    let fee = fee.filter(|f| f.is_finite())?;
    let fee = fee.round().max(0.0) as i64;
    let surplus = match gross {
        Some(g) if g != 0 => (g - attempt).max(0),
        _ => 0,
    };
    let borne = (fee - surplus).max(0);
    let Some(tax) = fee_tax.filter(|t| t.is_finite()) else { return Some((borne, None)) };
    let tax = fee.min((tax.round() as i64).max(0));
    let fee_tax = if fee > 0 { ((tax as f64 * borne as f64) / fee as f64).round() as i64 } else { 0 };
    Some((borne, Some(fee_tax)))
}

/// `recordPaymentCharges(tx, paymentId, charges, checkedAt)`.
async fn record(tx: &deadpool_postgres::Transaction<'_>, payment: Uuid, c: &Charges, checked_at: DateTime<Utc>) -> anyhow::Result<()> {
    let Some(p) = tx.q_opt("select amount_paise, currency from payment where id = $1", &[&payment]).await? else { return Ok(()) };
    let amount = i64::from(p.get::<_, i32>(0));
    let currency: String = p.get(1);
    let foreign = currency.to_uppercase() != "INR";
    let fee = merchant_fee(c.fee, c.fee_tax, if foreign { None } else { c.gross }, amount);
    let method = c.method.as_ref().and_then(method_detail);
    let settled = c.settled_base.filter(|s| foreign && *s > 0);
    let (fee_paise, fee_tax) = match fee {
        Some((f, t)) => (Some(f as i32), t.map(|t| t as i32)),
        None => (None, None),
    };
    // Each part only when there is one; `fee_checked_at` always (the sync asked).
    tx.exec(
        "update payment set \
           fee_paise = case when $2 then $3 else fee_paise end, \
           fee_tax_paise = case when $2 then $4 else fee_tax_paise end, \
           method_detail = coalesce($5, method_detail), \
           settled_base_paise = coalesce($6, settled_base_paise), \
           fee_checked_at = $7 \
         where id = $1",
        &[&payment, &fee.is_some(), &fee_paise, &fee_tax, &method, &settled.map(|s| s as i32), &checked_at],
    )
    .await?;
    Ok(())
}

/// `syncPaymentFees(db, storeId, providers, { limit })`.
async fn sync_store(ctx: &Ctx, store: &str, totals: &mut Totals) -> anyhow::Result<()> {
    let providers = providers_for(ctx, store, &FEE_GATEWAYS).await?;
    if providers.is_empty() {
        return Ok(());
    }
    let now = js_now();
    let since = now - Duration::milliseconds(90 * DAY_MS);
    let recheck_before = now - Duration::milliseconds(6 * 3_600_000);
    let ids: Vec<String> = providers.iter().map(|p| p.id.clone()).collect();
    let rows = with_store(&ctx.pool, store, move |tx| {
        async move {
            Ok(tx
                .q(
                    "select id, provider, provider_ref, provider_payment_id from payment \
                     where (fee_paise is null or (currency <> 'INR' and settled_base_paise is null)) \
                       and provider_payment_id is not null and status in ('captured', 'refunded') \
                       and provider = any($1) and created_at > $2 \
                       and (fee_checked_at is null or fee_checked_at < $3) \
                     order by created_at desc limit $4",
                    &[&ids, &since, &recheck_before, &PER_STORE_LIMIT],
                )
                .await?
                .iter()
                .map(|r| (r.get::<_, Uuid>(0), r.get::<_, String>(1), r.get::<_, String>(2), r.get::<_, String>(3)))
                .collect::<Vec<_>>())
        }
        .boxed()
    })
    .await?;
    for (i, (id, provider, provider_ref, provider_payment_id)) in rows.into_iter().enumerate() {
        let Some(gw) = providers.iter().find(|p| p.id == provider).filter(|_| !provider_payment_id.is_empty()) else { continue };
        if i > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        }
        totals.checked += 1;
        let charges = match gw.fetch_charges(&ctx.http, &provider_ref, &provider_payment_id).await {
            Ok(c) => c,
            Err(e) => {
                totals.failed += 1;
                eprintln!("[payment-fees] payment fee lookup failed store={store} payment={id} provider={provider}: {e:#}");
                None
            }
        };
        let written = charges.clone().unwrap_or_default();
        with_store(&ctx.pool, store, move |tx| async move { record(tx, id, &written, now).await }.boxed()).await?;
        match charges {
            Some(c) if c.fee.is_some() => totals.recorded += 1,
            Some(_) => totals.pending += 1,
            None => {}
        }
    }
    Ok(())
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = store_ids(&ctx.pool, "select stores_with_unknown_payment_fees() as id", &[]).await?;
    let mut t = Totals::default();
    for store in &stores {
        if let Err(e) = sync_store(ctx, store, &mut t).await {
            eprintln!("[payment-fees] payment fee sync failed store={store}: {e:#}");
        }
    }
    if t.checked > 0 {
        eprintln!("[payment-fees] payment fees synced checked={} recorded={} pending={} failed={}", t.checked, t.recorded, t.pending, t.failed);
    }
    Ok(json!({ "stores": stores.len(), "checked": t.checked, "recorded": t.recorded, "pending": t.pending, "failed": t.failed }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merchant_fee_like_ts() {
        assert_eq!(merchant_fee(Some(236.0), Some(36.0), Some(10000), 10000), Some((236, Some(36))));
        // The shopper paid 100 on top: that much of the fee was theirs.
        assert_eq!(merchant_fee(Some(236.0), Some(36.0), Some(10100), 10000), Some((136, Some(21))));
        assert_eq!(merchant_fee(None, None, None, 1), None);
        assert_eq!(merchant_fee(Some(50.0), None, None, 1), Some((50, None)));
    }
}
