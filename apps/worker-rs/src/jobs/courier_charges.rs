//! The `courier-charges` sweep (apps/worker/src/courier-charges.ts `createCourierChargeSync`,
//! hourly): every store with Shiprocket or RapidShyp (`stores_with_order_push_couriers`) reads
//! back what its couriers billed.
//!
//! - `syncActualCharges` (core shipping/actual-charge.ts) asks couriers with `actualCharge` and
//!   no `billedCharges`. No courier is like that today (Shiprocket has both, RapidShyp neither),
//!   so it asks nothing; a courier that gains `actualCharge` alone needs porting here.
//! - `syncBilledCharges` (core shipping/billed-charges.ts) asks Shiprocket for the bill of each
//!   parcel booked 3 h to 30 days ago, in the run that lands in the hour after 3 h, 27 h, 51 h...
//!   (`dueForBillAsk`), 20 waybills per batch, and records it (`applyBilledCharges`): the charge,
//!   the figure it replaced (`booked_charge_paise`, once), the charged weight and zone.
//!
//! The couriers are the store's connected ones (switched off included), built from its saved
//! shipping settings as the tracker builds them. One store failing is logged and skipped.

use super::shipping_tracker::couriers::{create, plugin_of, Provider};
use super::shipping_tracker::{decrypt_providers, parse_settings};
use super::apps::parse_installed;
use super::prune::js_now;
use super::Ctx;
use crate::db::{store_ids, with_store, Cached};
use chrono::{DateTime, Duration, Utc};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

/// `COURIER_CHARGES_EVERY_MS`: the run interval the due rule uses.
const RUN_EVERY_MS: i64 = 60 * 60_000;
const HOUR_MS: i64 = 3_600_000;
const BILL_FIRST_ASK_MS: i64 = 3 * HOUR_MS;
const BILL_EVERY_MS: i64 = 24 * HOUR_MS;
const BILL_GIVE_UP_MS: i64 = 30 * 24 * HOUR_MS;
const BATCH: usize = 20;
const HISTORY_MAX: usize = 40;

#[derive(Default)]
struct Totals {
    asked: i64,
    recorded: i64,
    failed: i64,
    bills_asked: i64,
    bills_updated: i64,
}

/// A Shiprocket bill (`BilledCharge` from `billedChargeOf`).
#[derive(Debug, Clone, PartialEq)]
struct Bill {
    freight: i64,
    initial: Option<i64>,
    grams: Option<i64>,
    zone: Option<String>,
}

/// `dueForBillAsk(bookedAt, now, runEveryMs)`.
fn due_for_bill_ask(booked: DateTime<Utc>, now: DateTime<Utc>) -> bool {
    let age = now.timestamp_millis() - booked.timestamp_millis();
    if !(BILL_FIRST_ASK_MS..BILL_GIVE_UP_MS).contains(&age) {
        return false;
    }
    (age - BILL_FIRST_ASK_MS) % BILL_EVERY_MS < RUN_EVERY_MS
}

/// JS `Number(v)` for the values Shiprocket sends (numbers, numeric text, null).
fn js_number(v: Option<&Json>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Json::Null) => 0.0,
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Json::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else if t.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | 'e' | 'E')) {
                t.parse().unwrap_or(f64::NAN)
            } else {
                f64::NAN
            }
        }
        Some(_) => f64::NAN,
    }
}

fn rupees(v: Option<&Json>) -> i64 {
    let n = js_number(v);
    if n.is_finite() && n > 0.0 {
        (n * 100.0 + 0.5).floor() as i64
    } else {
        0
    }
}

fn kg_to_grams(v: Option<&Json>) -> Option<i64> {
    let n = js_number(v);
    (n.is_finite() && n > 0.0).then(|| (n * 1000.0 + 0.5).floor() as i64)
}

/// `billedChargeOf(answer)`.
fn billed_charge_of(answer: &Json) -> Option<Bill> {
    let awb = answer.get("data").filter(|d| !d.is_null()).and_then(|d| d.get("awb_data")).filter(|a| !a.is_null());
    let c = awb.and_then(|a| a.get("charges")).filter(|c| !c.is_null());
    let g = |k: &str| c.and_then(|c| c.get(k));
    let applied = match rupees(g("freight_charges")) {
        0 => rupees(g("applied_weight_amount")),
        v => v,
    };
    let freight = match rupees(g("charged_weight_amount")) {
        0 => applied,
        v => v,
    };
    if freight <= 0 {
        return None;
    }
    let rto = match rupees(g("charged_weight_amount_rto")) {
        0 => rupees(g("applied_weight_amount_rto")),
        v => v,
    };
    let zone = g("zone").and_then(Json::as_str).map(str::trim).filter(|z| !z.is_empty()).map(String::from);
    Some(Bill {
        freight: freight + rupees(g("cod_charges")) + rto,
        initial: (applied > 0).then(|| applied + rupees(g("cod_charges"))),
        grams: kg_to_grams(g("charged_weight")).or_else(|| kg_to_grams(awb.and_then(|a| a.get("charged_weight")))),
        zone,
    })
}

/// A positive integer id (`Number.isInteger(n) && n > 0`) as its text.
fn int_id(v: Option<&Json>) -> Option<String> {
    let n = js_number(v);
    (n.is_finite() && n.fract() == 0.0 && n > 0.0).then(|| format!("{}", n as i64))
}

/// `billedChargesOf(get, refs)`: each parcel's bill by its Shiprocket shipment id, in order.
async fn billed_charges(ctx: &Ctx, provider: &mut Provider, batch: &[(String, Option<String>)]) -> anyhow::Result<Vec<(String, Option<Bill>)>> {
    let mut out: Vec<(String, Option<Bill>)> = Vec::new();
    for (waybill, provider_ref) in batch {
        let bill = match int_id(provider_ref.as_ref().map(|r| Json::String(r.clone())).as_ref().or(Some(&Json::Null))) {
            None => None,
            Some(id) => {
                let shown = provider.shiprocket_get(&ctx.http, &format!("/shipments/{id}")).await.map_err(|e| anyhow::anyhow!("{e}"))?;
                match int_id(shown.get("data").filter(|d| !d.is_null()).and_then(|d| d.get("order_id")).or(Some(&Json::Null))) {
                    None => None,
                    Some(order) => billed_charge_of(&provider.shiprocket_get(&ctx.http, &format!("/orders/show/{order}")).await.map_err(|e| anyhow::anyhow!("{e}"))?),
                }
            }
        };
        // A Map keyed by waybill: a repeat keeps its first place, the later value wins.
        match out.iter_mut().find(|(w, _)| w == waybill) {
            Some(slot) => slot.1 = bill,
            None => out.push((waybill.clone(), bill)),
        }
    }
    Ok(out)
}

/// `entryKey(e)`.
fn entry_key(e: &Json) -> String {
    match e.get("ref").filter(|r| super::gateways::js_truthy(Some(r))) {
        Some(Json::String(r)) => r.clone(),
        Some(r) => r.to_string(),
        None => {
            let part = |k: &str| match e.get(k) {
                None => "undefined".to_string(),
                Some(Json::Null) => "null".to_string(),
                Some(Json::String(s)) => s.clone(),
                Some(other) => other.to_string(),
            };
            format!("{}|{}|{}", part("at"), part("paise"), part("kind"))
        }
    }
}

/// `mergeChargeHistory(old, undefined)`: the old entries, each once, oldest first, capped.
fn merge_history(old: Option<&Json>) -> Vec<Json> {
    let list: Vec<Json> = old.and_then(Json::as_array).cloned().unwrap_or_default();
    let mut by_key: Vec<(String, Json)> = Vec::new();
    for e in list {
        let k = entry_key(&e);
        match by_key.iter_mut().find(|(x, _)| *x == k) {
            Some(slot) => slot.1 = e,
            None => by_key.push((k, e)),
        }
    }
    let mut values: Vec<Json> = by_key.into_iter().map(|(_, e)| e).collect();
    values.sort_by(|a, b| commerce_rules::collate::locale_cmp(a.get("at").and_then(Json::as_str).unwrap_or(""), b.get("at").and_then(Json::as_str).unwrap_or("")));
    let skip = values.len().saturating_sub(HISTORY_MAX);
    values.into_iter().skip(skip).collect()
}

/// `applyBilledCharges(tx, provider, bills, { source: 'api', now })`: shipments changed.
async fn apply_bills(tx: &Transaction<'_>, provider: &str, bills: &[(String, Option<Bill>)], now: DateTime<Utc>) -> anyhow::Result<i64> {
    let waybills: Vec<String> = bills.iter().map(|(w, _)| w.clone()).collect();
    if waybills.is_empty() {
        return Ok(0);
    }
    let rows = tx
        .q(
            "select id, waybill, courier_charge_paise, booked_charge_paise, billed_charge_paise, billed_insurance_paise, \
                    charged_weight_grams, billed_zone, billed_mode, billed_at, charge_history \
             from shipment where provider = $1 and waybill = any($2)",
            &[&provider, &waybills],
        )
        .await?;
    let mut updated = 0;
    for (waybill, bill) in bills {
        let Some(row) = rows.iter().find(|r| r.get::<_, String>(1) == *waybill) else { continue };
        let Some(bill) = bill else { continue };
        let id: Uuid = row.get(0);
        let courier: Option<i32> = row.get(2);
        let booked: Option<i32> = row.get(3);
        let billed: Option<i32> = row.get(4);
        let grams_now: Option<i32> = row.get(6);
        let zone_now: Option<String> = row.get(7);
        let mode_now: Option<String> = row.get(8);
        let billed_at: Option<DateTime<Utc>> = row.get(9);
        let history_now: Option<Json> = row.get(10);
        let freight = i32::try_from(bill.freight).ok().filter(|f| *f >= 0);
        let grams = bill.grams.filter(|g| *g > 0).and_then(|g| i32::try_from(g).ok());
        let first_bill = billed.is_none() && freight.is_some();
        let next_booked = if first_bill { bill.initial.and_then(|i| i32::try_from(i).ok()).or(courier) } else { booked };
        let next_grams = grams.or(grams_now);
        let next_zone = bill.zone.clone().or(zone_now.clone());
        let history = merge_history(history_now.as_ref());
        let old_len = history_now.as_ref().and_then(Json::as_array).map_or(0, Vec::len);
        let changed = (freight.is_some() && freight != billed) || next_grams != grams_now || next_zone != zone_now || history.len() != old_len;
        if !changed {
            continue;
        }
        let at = billed_at.unwrap_or(now);
        let history = Json::Array(history);
        match freight {
            Some(f) => {
                tx.exec(
                    "update shipment set courier_charge_paise = $2, billed_charge_paise = $2, booked_charge_paise = $3, \
                       charged_weight_grams = $4, billed_zone = $5, billed_mode = $6, billed_at = $7, billed_source = 'api', \
                       charge_history = $8, updated_at = $9 where id = $1",
                    &[&id, &f, &next_booked, &next_grams, &next_zone, &mode_now, &at, &history, &now],
                )
                .await?;
            }
            None => {
                tx.exec(
                    "update shipment set charged_weight_grams = $2, billed_zone = $3, billed_mode = $4, billed_at = $5, \
                       billed_source = 'api', charge_history = $6, updated_at = $7 where id = $1",
                    &[&id, &next_grams, &next_zone, &mode_now, &at, &history, &now],
                )
                .await?;
            }
        }
        updated += 1;
    }
    Ok(updated)
}

/// The store's connected couriers that have `billedCharges` (Shiprocket), built from its saved
/// settings (`connectedShippingProviders`).
async fn billing_couriers(ctx: &Ctx, store: &str) -> anyhow::Result<Vec<Provider>> {
    let sid: Uuid = store.parse()?;
    let (shipping, apps) = with_store(&ctx.pool, store, move |tx| {
        async move {
            // rust-api-ok: one store row inside the store's own transaction
            let r = tx.q_opt("select shipping, apps from store where id = $1", &[&sid]).await?;
            Ok((r.as_ref().and_then(|r| r.get::<_, Option<Json>>(0)), r.as_ref().and_then(|r| r.get::<_, Option<Json>>(1))))
        }
        .boxed()
    })
    .await?;
    let (enabled, providers) = parse_settings(shipping.as_ref());
    let installed = parse_installed(apps.as_ref());
    let decrypted = decrypt_providers(&providers, &crate::secrets::keyring_from_env())?;
    let empty = Map::new();
    let mut out = Vec::new();
    for id in &enabled {
        if id != "shiprocket" {
            continue;
        }
        let Some((plugin, _, _)) = plugin_of(id) else { continue };
        if plugin != "core" && !installed.iter().any(|p| p == plugin) {
            continue;
        }
        if out.iter().any(|p: &Provider| &p.id == id) {
            continue;
        }
        let cfg = decrypted.get(id).and_then(Json::as_object).unwrap_or(&empty);
        if let Some(p) = create(id, cfg) {
            out.push(p);
        }
    }
    Ok(out)
}

/// `syncBilledCharges(db, storeId, providers, { runEveryMs })`.
async fn sync_bills(ctx: &Ctx, store: &str, mut couriers: Vec<Provider>, t: &mut Totals) -> anyhow::Result<()> {
    if couriers.is_empty() {
        return Ok(());
    }
    let sid: Uuid = store.parse()?;
    let now = js_now();
    let ids: Vec<String> = couriers.iter().map(|p| p.id.clone()).collect();
    let give_up = now - Duration::milliseconds(BILL_GIVE_UP_MS);
    let first = now - Duration::milliseconds(BILL_FIRST_ASK_MS);
    let rows = with_store(&ctx.pool, store, move |tx| {
        async move {
            Ok(tx
                .q(
                    "select provider, waybill, provider_ref, created_at from shipment \
                     where store_id = $1 and provider = any($2) and status <> 'cancelled' and created_at > $3 and created_at <= $4",
                    &[&sid, &ids, &give_up, &first],
                )
                .await?
                .iter()
                .map(|r| (r.get::<_, String>(0), r.get::<_, String>(1), r.get::<_, Option<String>>(2), r.get::<_, DateTime<Utc>>(3)))
                .collect::<Vec<_>>())
        }
        .boxed()
    })
    .await?;
    let due: Vec<_> = rows.into_iter().filter(|r| due_for_bill_ask(r.3, now)).collect();
    for provider in couriers.iter_mut() {
        let mine: Vec<(String, Option<String>)> = due.iter().filter(|r| r.0 == provider.id).map(|r| (r.1.clone(), r.2.clone())).collect();
        for batch in mine.chunks(BATCH) {
            t.bills_asked += batch.len() as i64;
            let bills = match billed_charges(ctx, provider, batch).await {
                Ok(b) => b,
                Err(e) => {
                    t.failed += batch.len() as i64;
                    eprintln!("[courier-charges] courier bill lookup failed store={store} provider={}: {e:#}", provider.id);
                    continue;
                }
            };
            let pid = provider.id.clone();
            t.bills_updated += with_store(&ctx.pool, store, move |tx| async move { apply_bills(tx, &pid, &bills, now).await }.boxed()).await?;
        }
    }
    Ok(())
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = store_ids(&ctx.pool, "select stores_with_order_push_couriers() as id", &[]).await?;
    let mut t = Totals::default();
    for store in &stores {
        let res = async {
            let couriers = billing_couriers(ctx, store).await?;
            // `syncActualCharges`: no connected courier has `actualCharge` without `billedCharges`.
            sync_bills(ctx, store, couriers, &mut t).await
        }
        .await;
        if let Err(e) = res {
            eprintln!("[courier-charges] courier charge sync failed store={store}: {e:#}");
        }
    }
    if t.asked > 0 || t.bills_asked > 0 {
        eprintln!("[courier-charges] courier charges synced asked={} recorded={} failed={} billsAsked={} billsUpdated={}", t.asked, t.recorded, t.failed, t.bills_asked, t.bills_updated);
    }
    Ok(json!({ "stores": stores.len(), "asked": t.asked, "recorded": t.recorded, "failed": t.failed, "billsAsked": t.bills_asked, "billsUpdated": t.bills_updated }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bill_from_order_show() {
        let a = json!({ "data": { "awb_data": { "charged_weight": "0.75", "charges": { "zone": " z_b ", "cod_charges": "30", "freight_charges": "", "applied_weight_amount": "80.5", "charged_weight_amount": 120, "charged_weight": "" } } } });
        assert_eq!(billed_charge_of(&a), Some(Bill { freight: 15000, initial: Some(11050), grams: Some(750), zone: Some("z_b".into()) }));
        assert_eq!(billed_charge_of(&json!({ "data": { "awb_data": { "charges": { "freight_charges": "" } } } })), None);
    }

    #[test]
    fn due_rule() {
        let now = Utc::now();
        assert!(due_for_bill_ask(now - Duration::minutes(3 * 60 + 10), now));
        assert!(!due_for_bill_ask(now - Duration::minutes(4 * 60 + 10), now));
        assert!(due_for_bill_ask(now - Duration::minutes(27 * 60 + 59), now));
        assert!(!due_for_bill_ask(now - Duration::minutes(2 * 60), now));
    }
}
