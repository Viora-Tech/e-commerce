//! `applyTracking` (packages/core/src/shipping/apply-tracking.ts) and what it calls: the lost
//! scan (shipment-lost.ts), the RTO task (returns/rto.ts + serials/returned.ts `noteRtoUnits`),
//! the delivery-problem flag (shipping/ndr.ts `syncNdrFromTracking`) and the untracked-booking
//! note (shipping/untracked-flag.ts). Same SQL order and the same outbox rows and notes.

use super::couriers::Tracking;
use super::dates::js_now;
use super::recompute::{note, outbox, recompute};
use crate::db::Cached;
use chrono::{DateTime, Utc};
use deadpool_postgres::Transaction;
use serde_json::{json, Value as Json};
use tokio_postgres::Row;
use uuid::Uuid;

/// The shipment columns the tracker reads (`ShipmentRow`).
#[derive(Clone, Debug)]
pub struct Shipment {
    pub id: Uuid,
    pub order_id: Uuid,
    pub fulfillment_order_id: Option<Uuid>,
    pub provider: String,
    pub waybill: String,
    pub status: String,
    pub tracking_url: Option<String>,
    pub delivered_at: Option<DateTime<Utc>>,
    pub lost_at: Option<DateTime<Utc>>,
    pub claim_status: Option<String>,
    pub claim_amount_paise: Option<i32>,
    pub declared_value_paise: Option<i32>,
    pub insured: bool,
    pub ndr_status: String,
    pub ndr_reason: Option<String>,
    pub created_at: DateTime<Utc>,
}

pub const SHIPMENT_COLS: &str = "id, order_id, fulfillment_order_id, provider, waybill, status, tracking_url, delivered_at, lost_at, \
    claim_status, claim_amount_paise, declared_value_paise, insured, ndr_status, ndr_reason, created_at";

pub fn shipment_of(r: &Row) -> Shipment {
    Shipment {
        id: r.get(0),
        order_id: r.get(1),
        fulfillment_order_id: r.get(2),
        provider: r.get(3),
        waybill: r.get(4),
        status: r.get(5),
        tracking_url: r.get(6),
        delivered_at: r.get(7),
        lost_at: r.get(8),
        claim_status: r.get(9),
        claim_amount_paise: r.get(10),
        declared_value_paise: r.get(11),
        insured: r.get(12),
        ndr_status: r.get(13),
        ndr_reason: r.get(14),
        created_at: r.get(15),
    }
}

/// `claimEstimatePaise(provider, value, insured)` with the default cover card.
fn claim_estimate(provider: &str, value: Option<i32>, insured: bool) -> Option<i32> {
    let value = value.filter(|v| *v > 0)?;
    // (cover cap, uninsured limit, deductible bps) per courier (`DEFAULT_COURIER_COVER`).
    let (cap, uninsured, bps): (Option<i64>, Option<i64>, Option<i64>) = match provider {
        "delhivery" => (Some(3_000_000), None, None),
        "shiprocket" => (Some(47_500_000), Some(250_000), Some(50)),
        "rapidshyp" => (None, Some(250_000), None),
        "shipway" => (Some(5_000_000), None, None),
        _ => (None, None, None),
    };
    let v = i64::from(value);
    let out = if insured {
        match cap {
            None => v,
            Some(c) => {
                let capped = v.min(c);
                // Math.round of a non-negative number: half up.
                capped - ((capped * bps.unwrap_or(0)) as f64 / 10_000.0).round() as i64
            }
        }
    } else {
        v.min(uninsured?)
    };
    Some(out as i32)
}

/// The delivered scan's time (the latest delivered event), now when it gave none.
fn delivered_at(t: &Tracking) -> DateTime<Utc> {
    t.events
        .iter()
        .filter(|e| e.status == "delivered")
        .last()
        .and_then(|e| DateTime::parse_from_rfc3339(&e.at).ok())
        .map(|d| d.with_timezone(&Utc))
        .unwrap_or_else(js_now)
}

/// `applyTracking(ctx, shipmentId, answer)`: true when this scan delivered the parcel.
pub async fn apply_tracking(tx: &Transaction<'_>, store: Uuid, shipment_id: Uuid, answer: Tracking) -> anyhow::Result<bool> {
    let tracking = answer.storable();
    let before = tx
        // rust-api-ok: fixed column list (a const), the id is a $1 parameter
        .q_opt(&format!("select {SHIPMENT_COLS} from shipment where id = $1"), &[&shipment_id])
        .await?
        .map(|r| shipment_of(&r))
        .ok_or_else(|| anyhow::anyhow!("shipment not found"))?;
    // A lost parcel stays lost on an ordinary scan; only delivered or back moves it on.
    let found = tracking.status == "delivered" || tracking.status == "rto";
    let status = if before.status == "lost" && !found { "lost" } else { tracking.status };
    let became_lost = before.status != "lost" && status == "lost";
    let now = js_now();
    let (lost_at, claim_status, claim_amount) = if became_lost {
        (
            Some(before.lost_at.unwrap_or(now)),
            Some(before.claim_status.clone().unwrap_or_else(|| "not_filed".into())),
            before.claim_amount_paise.or_else(|| claim_estimate(&before.provider, before.declared_value_paise, before.insured)),
        )
    } else {
        (before.lost_at, before.claim_status.clone(), before.claim_amount_paise)
    };
    // `tracking.trackingUrl ?? before.trackingUrl`: a null from the courier keeps the old one.
    let tracking_url = tracking.tracking_url.as_ref().and_then(Json::as_str).map(String::from).or(before.tracking_url.clone());
    let delivered = if tracking.status == "delivered" && before.delivered_at.is_none() { Some(delivered_at(&tracking)) } else { before.delivered_at };
    let row = tx
        .q_opt(
            &format!( // rust-api-ok: fixed column list (a const), every value a $n parameter
                "update shipment set status = $2, tracking = $3, tracking_url = $4, delivered_at = $5, lost_at = $6, claim_status = $7, \
                 claim_amount_paise = $8, updated_at = $9 where id = $1 returning {SHIPMENT_COLS}"
            ),
            &[&shipment_id, &status, &tracking.to_json(), &tracking_url, &delivered, &lost_at, &claim_status, &claim_amount, &now],
        )
        .await?
        .map(|r| shipment_of(&r))
        .ok_or_else(|| anyhow::anyhow!("shipment not found"))?;
    if became_lost {
        let who = if row.provider == "delhivery" { "Delhivery" } else { "The courier" };
        let body = format!("{who} marked AWB {} as lost. Reship it from Shipments › Lost, and track the courier claim there.", row.waybill);
        note(tx, store, row.order_id, &body, None).await?;
    }
    let became_delivered = before.status != "delivered" && tracking.status == "delivered";
    let became_ofd = before.status != "out_for_delivery" && row.status == "out_for_delivery";
    let mut orders: Vec<(Uuid, Option<Uuid>)> = Vec::new();
    if before.status != row.status {
        orders.push((row.order_id, row.fulfillment_order_id));
        for r in tx.q("select order_id, fulfillment_order_id from shipment_shared_order where shipment_id = $1", &[&row.id]).await? {
            orders.push((r.get(0), r.get(1)));
        }
    }
    // rust-api-ok: each order in the box is recomputed and told in turn, as TS (a box holds one or two)
    for (order, fo) in &orders {
        recompute(tx, store, *order).await?;
        if became_ofd {
            outbox(tx, store, "shipment.out_for_delivery", json!({ "orderId": order.to_string() })).await?;
        }
        if became_delivered {
            outbox(tx, store, "order.delivered", json!({ "orderId": order.to_string() })).await?;
        }
        if before.status != "rto" && row.status == "rto" {
            record_rto(tx, store, &row, *order, *fo).await?;
        }
    }
    sync_ndr(tx, store, &row, &tracking).await?;
    Ok(became_delivered)
}

// ---- RTO (returns/rto.ts) -----------------------------------------------------------------------

/// `parcelUnits`: what the returned parcel carried, by order line.
async fn parcel_units(tx: &Transaction<'_>, order: Uuid, fo: Option<Uuid>) -> anyhow::Result<Vec<(Uuid, i32)>> {
    if let Some(fo) = fo {
        let units = tx
            .q(
                "select fol.order_line_id, fol.fulfilled_quantity, fol.quantity from fulfillment_order_line fol \
                 inner join order_line ol on ol.id = fol.order_line_id where fol.fulfillment_order_id = $1 and ol.gift_card = false",
                &[&fo],
            )
            .await?;
        if !units.is_empty() {
            let packed = units.iter().any(|u| u.get::<_, i32>(1) > 0);
            return Ok(units.iter().map(|u| (u.get(0), if packed { u.get(1) } else { u.get(2) })).collect());
        }
    }
    Ok(tx
        .q("select id, fulfilled_quantity from order_line where order_id = $1 and gift_card = false", &[&order])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect())
}

/// `recordRtoForShipment(ctx, row, carried)`: one received RTO task per shipment and order.
async fn record_rto(tx: &Transaction<'_>, store: Uuid, row: &Shipment, order: Uuid, fo: Option<Uuid>) -> anyhow::Result<()> {
    let existing = tx
        .q_opt("select id from return_request where shipment_id = $1 and order_id = $2 and kind = 'rto'", &[&row.id, &order])
        .await?;
    if existing.is_some() {
        return Ok(());
    }
    let now = js_now();
    tx.exec("update shipment set rto_delivered_at = $2 where id = $1 and rto_delivered_at is null", &[&row.id, &now]).await?;
    let shipped: Vec<(Uuid, i32)> = parcel_units(tx, order, fo).await?.into_iter().filter(|(_, q)| *q > 0).collect();
    // `nextReturnNumber`.
    tx.exec("select pg_advisory_xact_lock(hashtextextended($1, 0))", &[&format!("return_number:{store}")]).await?;
    let number: i32 = tx.q_one("select coalesce(max(number), 0)::int from return_request where store_id = $1", &[&store]).await?.get(0);
    let number = number + 1;
    let task = tx
        .q_opt(
            "insert into return_request (id, store_id, order_id, number, kind, status, shipment_id, restock, requested_by, requested_at, received_at) \
             values ($1, $2, $3, $4, 'rto', 'received', $5, false, 'system', $6, $6) on conflict do nothing returning id",
            &[&Uuid::now_v7(), &store, &order, &number, &row.id, &now],
        )
        .await?;
    let Some(task) = task else { return Ok(()) };
    let task: Uuid = task.get(0);
    if !shipped.is_empty() {
        let ids: Vec<Uuid> = shipped.iter().map(|_| Uuid::now_v7()).collect();
        let lines: Vec<Uuid> = shipped.iter().map(|s| s.0).collect();
        let qty: Vec<i32> = shipped.iter().map(|s| s.1).collect();
        tx.exec(
            "insert into return_request_line (id, store_id, return_request_id, order_line_id, quantity) \
             select u.id, $1, $2, u.line, u.qty from unnest($3::uuid[], $4::uuid[], $5::int[]) as u(id, line, qty)",
            &[&store, &task, &ids, &lines, &qty],
        )
        .await?;
    }
    note_rto_units(tx, store, task, order, fo).await?;
    let body = format!("Parcel {} came back to you (RTO). Task R-{number}: restock the items, then refund or re-ship.", row.waybill);
    note(tx, store, order, &body, None).await?;
    outbox(tx, store, "order.rto", json!({ "orderId": order.to_string(), "returnId": task.to_string() })).await
}

/// `noteRtoUnits`: the serial units the parcel carried read `returned` (a replaced one stays
/// `replaced`), each with a `returned` event.
async fn note_rto_units(tx: &Transaction<'_>, store: Uuid, task: Uuid, order: Uuid, fo: Option<Uuid>) -> anyhow::Result<()> {
    // `returnLines`: the task's lines, with what came back on other returns.
    let rows = tx
        .q(
            "select l.order_line_id, l.quantity, ol.fulfilled_quantity from return_request_line l inner join order_line ol on ol.id = l.order_line_id \
             where l.return_request_id = $1",
            &[&task],
        )
        .await?;
    if rows.is_empty() {
        return Ok(());
    }
    let line_ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let others: Vec<(Uuid, i32)> = tx
        .q(
            "select l.order_line_id, sum(l.quantity)::int from return_request_line l inner join return_request r on r.id = l.return_request_id \
             where l.order_line_id = any($1) and r.id <> $2 and r.received_at is not null and r.resolution is distinct from 'reship' \
             and r.sent_back_at is null group by l.order_line_id",
            &[&line_ids, &task],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    // `candidates`: sold units on these lines no other return holds, locked.
    let units: Vec<(Uuid, Option<Uuid>, Option<Uuid>, Option<Uuid>, String)> = tx
        .q(
            "select id, order_line_id, fulfillment_order_id, return_request_id, serial_key from serial_unit where store_id = $1 \
             and order_line_id = any($2) and status = any($3) and (return_request_id is null or return_request_id = $4) order by id for update",
            &[&store, &line_ids, &vec!["sold"], &task],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4)))
        .collect();
    let picked: Vec<Uuid> = match fo {
        Some(fo) => units.iter().filter(|u| u.2.unwrap_or(fo) == fo).map(|u| u.0).collect(),
        None => {
            let known: Vec<Uuid> = units.iter().filter(|u| u.3 == Some(task)).map(|u| u.0).collect();
            // The task has no serial of its own: `serialKey('')`.
            let claimed: Vec<Uuid> = units.iter().filter(|u| u.4.is_empty()).map(|u| u.0).collect();
            if !known.is_empty() {
                known
            } else if claimed.len() == 1 {
                claimed
            } else {
                units
                    .iter()
                    .filter(|u| {
                        rows.iter().find(|r| Some(r.get::<_, Uuid>(0)) == u.1).is_some_and(|r| {
                            let (q, packed): (i32, i32) = (r.get(1), r.get(2));
                            let back = others.iter().find(|o| Some(o.0) == u.1).map_or(0, |o| o.1);
                            packed - back <= q
                        })
                    })
                    .map(|u| u.0)
                    .collect()
            }
        }
    };
    if picked.is_empty() {
        return Ok(());
    }
    let now = js_now();
    tx.exec(
        "update serial_unit set status = case when status = 'replaced' then 'replaced' else 'returned' end, return_request_id = $2, updated_at = $3 where id = any($1)",
        &[&picked, &task, &now],
    )
    .await?;
    let ids: Vec<Uuid> = picked.iter().map(|_| Uuid::now_v7()).collect();
    tx.exec(
        "insert into serial_event (id, store_id, serial_unit_id, kind, order_id, return_request_id, author, created_at) \
         select u.id, $1, u.unit, 'returned', $2, $3, null, $4 from unnest($5::uuid[], $6::uuid[]) as u(id, unit)",
        &[&store, &order, &task, &now, &ids, &picked],
    )
    .await?;
    Ok(())
}

// ---- NDR (shipping/ndr.ts) ----------------------------------------------------------------------

const NDR_PHRASES: [&str; 24] = [
    "ndr",
    "non-delivery",
    "non delivery",
    "undelivered",
    "not delivered",
    "delivery attempt failed",
    "failed delivery attempt",
    "consignee not available",
    "consignee unavailable",
    "consignee refused",
    "customer refused",
    "refused to accept",
    "refused delivery",
    "address incorrect",
    "incomplete address",
    "address not found",
    "incorrect address",
    "not reachable",
    "unreachable",
    "no response from consignee",
    "cod not ready",
    "cod amount not ready",
    "door locked",
    "shop closed",
];

/// `String.prototype.trim` (JS whitespace, which Rust's `trim` matches for these strings).
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `syncNdrFromTracking`: raises the flag from the latest scan, clears it on delivered or RTO.
async fn sync_ndr(tx: &Transaction<'_>, store: Uuid, current: &Shipment, tracking: &Tracking) -> anyhow::Result<()> {
    let open = current.ndr_status == "pending" || current.ndr_status == "action_taken";
    if tracking.status == "delivered" || tracking.status == "rto" {
        if !open {
            return Ok(());
        }
        let updated = tx
            .q_opt(
                "update shipment set ndr_status = 'resolved', updated_at = $3 where id = $1 and store_id = $2 and ndr_status in ('pending', 'action_taken') returning order_id",
                &[&current.id, &store, &js_now()],
            )
            .await?;
        if let Some(u) = updated {
            let order: Uuid = u.get(0);
            outbox(tx, store, "shipment.ndr_resolved", json!({ "orderId": order.to_string() })).await?;
        }
        return Ok(());
    }
    if tracking.status == "cancelled" {
        return Ok(());
    }
    let Some(latest) = tracking.events.last() else { return Ok(()) };
    let description = js_trim(&latest.description);
    let text = description.to_lowercase();
    if text.is_empty() || !NDR_PHRASES.iter().any(|p| text.contains(p)) {
        return Ok(());
    }
    if open && current.ndr_reason.as_deref() == Some(description) {
        return Ok(());
    }
    let now = js_now();
    tx.exec(
        "update shipment set ndr_status = 'pending', ndr_reason = $3, ndr_raised_at = $4, updated_at = $4 where id = $1 and store_id = $2",
        &[&current.id, &store, &description, &now],
    )
    .await?;
    let Some(u) = tx.q_opt("select order_id from shipment where id = $1", &[&current.id]).await? else { return Ok(()) };
    let order: Uuid = u.get(0);
    outbox(tx, store, "shipment.ndr_raised", json!({ "orderId": order.to_string() })).await
}

// ---- untracked bookings (shipping/untracked-flag.ts) --------------------------------------------

/// `untrackedCreatedShipment`: still `created` 30 minutes after booking.
pub fn untracked_created(row: &Shipment, now: DateTime<Utc>) -> bool {
    row.status == "created" && (now - row.created_at).num_milliseconds() >= 30 * 60_000
}

/// `flagUntrackedShipment`: the note once per courier and waybill; true when written.
pub async fn flag_untracked(tx: &Transaction<'_>, store: Uuid, row: &Shipment, courier: &str) -> anyhow::Result<bool> {
    let body = format!(
        "{courier} has no record of waybill {}, though it was booked over 30 minutes ago and still reads Label created. The booking may not have gone through: check it in {courier}'s panel, then cancel this shipment here and book again.",
        row.waybill
    );
    if tx.q_opt("select id from order_note where order_id = $1 and body = $2 limit 1", &[&row.order_id, &body]).await?.is_some() {
        return Ok(false);
    }
    note(tx, store, row.order_id, &body, None).await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claims() {
        assert_eq!(claim_estimate("shiprocket", Some(1_000_000), true), Some(995_000));
        assert_eq!(claim_estimate("shiprocket", Some(1_000_000), false), Some(250_000));
        assert_eq!(claim_estimate("delhivery", Some(5_000_000), true), Some(3_000_000));
        assert_eq!(claim_estimate("delhivery", Some(500), false), None);
        assert_eq!(claim_estimate("fedex", Some(500), true), Some(500));
    }
}
