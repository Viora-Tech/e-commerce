//! `shipments.bulkBook` with the bulk drawer's per-order picks: api services/
//! shipments-workspace.service.ts `bookOrders` (the loop after the single-courier shortcut), with
//! bulk-book-split.ts `splitBeforeBooking` (core order/parcel-split.ts `splitFulfillmentOrder`),
//! delivery-booking.service.ts `parcelsToBook`, shipment-choices.ts `bookingFor`, core
//! serials/pack.ts `serialsForParcel`, shipment-state.ts `shipmentLabelUrl` and
//! courier-refusal.service.ts `refusalWriter` (written in the call's own transaction, as bulk does).
//! Each booking is courier_book.rs `prepare` + `book` (Create shipment's, proven row by row).
//!
//! What the drawer sends: every order with the courier picked for it (`courierOverrides`), its
//! service and name, the parcel quoted (`parcelIds`), and `perOrder` (weight, box, payment, cash
//! to collect, insurance, quoted charge, part of the parcel to ship now, scans). With a courier
//! picked TS reads no Delivery options route and compares no rates, so neither is needed here.
//!
//! Like TS, one transaction and no savepoints per order: what an order wrote before it failed
//! stays (a split, `separateShippedUnits`, the refusal note), and the next order goes on.
//!
//! Hand-backs, all before any courier is asked:
//! - anything zod would read otherwise (unknown keys too), an imported order, an order with no
//!   courier picked (rate comparison or the saved route: not here), one courier and nothing else
//!   picked (TS takes `bulkCreateShipments`, which ignores the picks);
//! - whatever a booking would hand back: every order is first walked in a savepoint that is
//!   rolled back (the splits and the checks, no courier), and any hand-back there hands the whole
//!   call back. After the first courier was asked, a hand-back becomes a 500 (never a second
//!   booking), as courier_book.rs does.
//!
//! Order of the orders: TS walks them in the order Postgres returns `loadOrderShippingContexts`
//! (an IN list, no ORDER BY); the very same query is run here, so the same plan returns them in
//! the same order. Orders with no shipping address come last, in the order they were sent.
use super::after_rollback::{Arg, Stmt};
use super::courier_book::{self as cb, Asked, Plan, Stop};
use super::courier_core::{self as cc, Courier, CourierErr};
use super::courier_js::{js_trim, truthy};
use super::courier_serials::{self as cs, Scans};
use super::kit_writes_a::{back, now};
use super::writes::NEW_ID_SQL;
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// `BULK_MAX`.
const BULK_MAX: usize = 200;
/// `keep` at most this many lines.
const KEEP_MAX: usize = 500;
/// `Number.MAX_SAFE_INTEGER` (zod's `.int()`).
const SAFE: i64 = 9_007_199_254_740_991;

/// `PARCEL_SPLIT_REASONS` with the timeline's words (`REASON_NOTE`).
const REASONS: &[(&str, &str)] = &[
    ("not_ready", "some items not ready"),
    ("preorder", "pre-order items not arrived"),
    ("out_of_stock", "waiting for stock"),
    ("customer_asked", "the customer asked"),
    ("other", "other"),
];

/// One order's `perOrder` entry, as zod parsed it.
#[derive(Default)]
struct Own {
    weight: Option<i64>,
    dims: Option<(f64, f64, f64)>,
    payment_mode: Option<String>,
    insured: Option<bool>,
    quoted: Option<i64>,
    cod: Option<i64>,
    keep: Option<Vec<(Uuid, i64)>>,
    reason: Option<&'static str>,
    notify: Option<bool>,
    scans: Option<Scans>,
}

/// The input, as zod parsed it.
#[derive(Default)]
pub(super) struct Input {
    ids: Vec<Uuid>,
    weight: Option<i64>,
    dims: Option<(f64, f64, f64)>,
    insured: Option<bool>,
    couriers: Option<HashMap<Uuid, String>>,
    services: Option<HashMap<Uuid, String>>,
    labels: Option<HashMap<Uuid, String>>,
    parcels: Option<HashMap<Uuid, Uuid>>,
    per_order: Option<HashMap<Uuid, Own>>,
}

/// `z.uuid()` as Postgres prints it (lower case): anything else hands back (TS compares the
/// text as sent with column text in places).
fn zuuid(v: &Value) -> Option<Uuid> {
    let s = v.as_str()?;
    let b = s.as_bytes();
    let ok = s.len() == 36 && b.iter().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(c) || *c == b'-') && matches!(b[14], b'1'..=b'8') && matches!(b[19], b'8' | b'9' | b'a' | b'b');
    ok.then(|| cb::plain_uuid(s)).flatten()
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `z.number().int().min(min)`.
fn int_min(v: &Value, min: i64, what: &str) -> R<i64> {
    v.as_i64().filter(|n| *n >= min && n.abs() <= SAFE).ok_or_else(|| back(format!("bulkBook: {what} (zod)")))
}

fn boolean(v: &Value, what: &str) -> R<bool> {
    v.as_bool().ok_or_else(|| back(format!("bulkBook: {what} (zod)")))
}

/// `dimensionsCm`: three numbers of at least 1, nothing else.
fn dims(v: &Value) -> R<(f64, f64, f64)> {
    let Value::Object(m) = v else { return Err(back("bulkBook: dimensionsCm (zod)")) };
    if m.keys().any(|k| !matches!(k.as_str(), "length" | "width" | "height")) {
        return Err(back("bulkBook: dimensionsCm with another key"));
    }
    let n = |k: &str| m.get(k).and_then(Value::as_f64).filter(|x| x.is_finite() && *x >= 1.0);
    match (n("length"), n("width"), n("height")) {
        (Some(l), Some(w), Some(h)) => Ok((l, w, h)),
        _ => Err(back("bulkBook: dimensionsCm (zod)")),
    }
}

/// `z.record(z.uuid(), value)`.
fn record<T>(v: &Value, what: &str, mut value: impl FnMut(&Value) -> R<T>) -> R<HashMap<Uuid, T>> {
    let Value::Object(m) = v else { return Err(back(format!("bulkBook: {what} (zod)"))) };
    let mut out = HashMap::new();
    for (k, x) in m {
        let id = zuuid(&Value::String(k.clone())).ok_or_else(|| back(format!("bulkBook: a key of {what} not a plain lower-case uuid")))?;
        out.insert(id, value(x)?);
    }
    Ok(out)
}

fn text(v: &Value, min: usize, max: usize, what: &str) -> R<String> {
    let s = v.as_str().ok_or_else(|| back(format!("bulkBook: {what} (zod)")))?;
    let n = utf16_len(s);
    if n < min || n > max {
        return Err(back(format!("bulkBook: {what} length (zod)")));
    }
    Ok(s.to_string())
}

fn own(v: &Value) -> R<Own> {
    let Value::Object(m) = v else { return Err(back("bulkBook: perOrder entry (zod)")) };
    let mut o = Own::default();
    for (k, x) in m {
        match k.as_str() {
            "weightGrams" => o.weight = Some(int_min(x, 1, "perOrder.weightGrams")?),
            "dimensionsCm" => o.dims = Some(dims(x)?),
            "paymentMode" => {
                o.payment_mode = Some(match x.as_str() {
                    Some(p @ ("cod" | "prepaid")) => p.to_string(),
                    _ => return Err(back("bulkBook: perOrder.paymentMode (zod)")),
                })
            }
            "insured" => o.insured = Some(boolean(x, "perOrder.insured")?),
            "quotedChargePaise" => o.quoted = Some(int_min(x, 0, "perOrder.quotedChargePaise")?),
            "codAmountPaise" => o.cod = Some(int_min(x, 0, "perOrder.codAmountPaise")?),
            "keep" => {
                let a = x.as_array().filter(|a| !a.is_empty() && a.len() <= KEEP_MAX).ok_or_else(|| back("bulkBook: perOrder.keep (zod)"))?;
                let mut keep = Vec::new();
                for l in a {
                    let Value::Object(lm) = l else { return Err(back("bulkBook: perOrder.keep line (zod)")) };
                    if lm.keys().any(|k| !matches!(k.as_str(), "orderLineId" | "quantity")) {
                        return Err(back("bulkBook: perOrder.keep line with another key"));
                    }
                    let line = lm.get("orderLineId").and_then(zuuid).ok_or_else(|| back("bulkBook: keep orderLineId not a plain lower-case uuid"))?;
                    let q = int_min(lm.get("quantity").unwrap_or(&Value::Null), 0, "perOrder.keep quantity")?;
                    keep.push((line, q));
                }
                o.keep = Some(keep);
            }
            "splitReason" => o.reason = Some(x.as_str().and_then(|r| REASONS.iter().find(|(k, _)| *k == r)).map(|(k, _)| *k).ok_or_else(|| back("bulkBook: perOrder.splitReason (zod)"))?),
            "notifyCustomer" => o.notify = Some(boolean(x, "perOrder.notifyCustomer")?),
            "serials" => o.scans = cs::parse(&json!({ "serials": x }))?,
            other => return Err(back(format!("bulkBook: perOrder.{other} (zod strips it)"))),
        }
    }
    Ok(o)
}

/// The input as zod reads it; anything it would read otherwise hands back.
pub(super) fn parse(raw: &Value) -> R<Input> {
    let Value::Object(m) = raw else { return Err(back("bulkBook: input")) };
    let mut input = Input::default();
    for (k, v) in m {
        match k.as_str() {
            "orderIds" => {
                let a = v.as_array().filter(|a| !a.is_empty() && a.len() <= BULK_MAX).ok_or_else(|| back("bulkBook: orderIds (zod)"))?;
                for x in a {
                    let id = zuuid(x).ok_or_else(|| back("bulkBook: orderId not a plain lower-case uuid"))?;
                    if input.ids.contains(&id) {
                        return Err(back("bulkBook: an order named twice"));
                    }
                    input.ids.push(id);
                }
            }
            "weightGrams" => input.weight = Some(int_min(v, 1, "weightGrams")?),
            "dimensionsCm" => input.dims = Some(dims(v)?),
            "insured" => input.insured = Some(boolean(v, "insured")?),
            "courierOverrides" => input.couriers = Some(record(v, k, |x| text(x, 1, usize::MAX, "courierOverrides"))?),
            "serviceOverrides" => input.services = Some(record(v, k, |x| text(x, 1, 64, "serviceOverrides"))?),
            // `z.string().trim()`: the trimmed name is what TS keeps.
            "serviceLabels" => input.labels = Some(record(v, k, |x| text(&json!(js_trim(x.as_str().unwrap_or_default())), 1, 80, "serviceLabels").and_then(|t| if x.is_string() { Ok(t) } else { Err(back("bulkBook: serviceLabels (zod)")) }))?),
            "parcelIds" => input.parcels = Some(record(v, k, |x| zuuid(x).ok_or_else(|| back("bulkBook: a parcelIds value not a plain lower-case uuid")))?),
            "perOrder" => input.per_order = Some(record(v, k, own)?),
            other => return Err(back(format!("bulkBook: {other} (zod strips it)"))),
        }
    }
    if input.ids.is_empty() {
        return Err(back("bulkBook: orderIds (zod)"));
    }
    Ok(input)
}

/// An order of `loadOrderShippingContexts` (only what the loop reads here).
struct Context {
    order: Uuid,
    /// `order.shipping` (the checkout courier pick, the Delivery options route).
    shipping: Option<Value>,
}

/// `loadOrderShippingContexts`: the drizzle query as TS sends it, so Postgres returns the orders
/// in the order TS walks them.
async fn contexts(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<Vec<Context>> {
    let marks: Vec<String> = (1..=ids.len()).map(|k| format!("${k}")).collect();
    let sql = format!(
        r#"select "order"."id", "order"."number", "order"."total_paise", "order"."payment_method", "address"."pincode", "address"."state_code", "address"."country", "address"."city", "order"."shipping" from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" where "order"."id" in ({})"#,
        marks.join(", ")
    );
    let params: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = ids.iter().map(|u| u as &(dyn tokio_postgres::types::ToSql + Sync)).collect();
    // rust-api-ok: the IN list is placeholders only, every id is bound
    Ok(query_c(ctx, &sql, &params).await?.iter().map(|r| Context { order: r.get(0), shipping: r.get(8) }).collect())
}

/// `parcelsToBook`: the quoted parcel; else, for a cart split across places at checkout (its saved
/// `delivery.parcels`), each parcel still to ship; else the whole order (`None`).
async fn parcels_to_book(ctx: &Ctx<'_>, order: Uuid, pinned: Option<Uuid>) -> R<Vec<Option<Uuid>>> {
    if let Some(p) = pinned {
        return Ok(vec![Some(p)]);
    }
    let shipping: Option<Value> = query_opt_c(ctx, r#"select "shipping" from "order" where "order"."id" = $1"#, &[&order]).await?.and_then(|r| r.get(0));
    let saved = shipping.as_ref().and_then(|s| s.get("delivery")).filter(|d| !d.is_null()).and_then(|d| d.get("parcels"));
    match saved {
        None | Some(Value::Null) => return Ok(vec![None]),
        Some(Value::Array(a)) if a.is_empty() => return Ok(vec![None]),
        Some(Value::Array(_)) => {}
        // `.length` of anything else: a string's is truthy, an object's is not.
        Some(_) => return Err(back("bulkBook: the saved delivery parcels are not a list")),
    }
    let open = query_c(
        ctx,
        r#"select "id", "position" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" in ('open', 'on_hold') and "fulfillment_order"."held_at" is null) order by "fulfillment_order"."position" asc"#,
        &[&order],
    )
    .await?;
    let positions: Vec<i32> = open.iter().map(|r| r.get(1)).collect();
    if positions.windows(2).any(|w| w[0] == w[1]) {
        return Err(back("bulkBook: two parcels at the same position (Postgres returns them in any order)"));
    }
    let labels = query_c(ctx, r#"select "fulfillment_order_id", "status" from "shipment" where "shipment"."order_id" = $1"#, &[&order]).await?;
    let live: HashSet<Option<Uuid>> = labels.iter().filter(|r| !matches!(r.get::<_, String>(1).as_str(), "cancelled" | "rto")).map(|r| r.get(0)).collect();
    let ids: Vec<Option<Uuid>> = open.iter().map(|r| r.get::<_, Uuid>(0)).filter(|id| !live.contains(&Some(*id))).map(Some).collect();
    Ok(if ids.is_empty() { vec![None] } else { ids })
}

/// `serialsForParcel`: the part of the scans that belongs to one parcel, recorded ones left out.
async fn serials_for_parcel(ctx: &Ctx<'_>, order: Uuid, input: Option<&Scans>, parcel: Uuid) -> R<Option<Scans>> {
    let Some(input) = input else { return Ok(None) };
    let left = cs::left_to_pack(ctx, order, Some(parcel)).await?;
    let items = super::kit_batch_b::serial_lines(ctx, order).await?;
    let mut lines = Vec::new();
    for (line, serials) in &input.lines {
        let takes: Vec<_> = items.iter().filter(|i| i.line_id == *line).collect();
        let room: i64 = takes.iter().map(|i| left.get(line).copied().unwrap_or(0) * i.per_unit).sum();
        if room == 0 {
            continue;
        }
        let done: HashSet<&str> = takes.iter().flat_map(|i| i.recorded.iter().map(|u| u.2.as_str())).collect();
        let fresh: Vec<String> = cs::unique_serials(serials).into_iter().filter(|(key, _)| !done.contains(key.as_str())).map(|(_, s)| s).collect();
        let n = usize::try_from(room).unwrap_or(0).min(fresh.len());
        lines.push((*line, fresh[..n].to_vec()));
    }
    Ok(Some(Scans { lines }))
}

/// `splitFulfillmentOrder` for `splitBeforeBooking`: `Ok(Err(message))` is what TS throws (the
/// bulk result then says it).
async fn split(ctx: &Ctx<'_>, order: Uuid, parcel: Uuid, keep: &[(Uuid, i64)], reason: &'static str, notify: bool) -> R<Result<(), String>> {
    let store = ctx.scope.member.store_id;
    let fo = query_opt_c(
        ctx,
        r#"select "location_id", "gst_registration_id", "position", "status", "held_at" is not null, "needs_transfer", "tax_origin", "delivery_estimate" from "fulfillment_order" where ("fulfillment_order"."id" = $1 and "fulfillment_order"."order_id" = $2) for update"#,
        &[&parcel, &order],
    )
    .await?;
    let Some(fo) = fo else { return Ok(Err("This parcel no longer exists.".into())) };
    let status: String = fo.get(3);
    if (status != "open" && status != "on_hold") || fo.get::<_, bool>(4) {
        return Ok(Err("Only an open parcel that is not on hold can be split.".into()));
    }
    let lines = query_c(
        ctx,
        r#"select "id", "order_line_id", "quantity", "fulfilled_quantity" from "fulfillment_order_line" where "fulfillment_order_line"."fulfillment_order_id" = $1 for update"#,
        &[&parcel],
    )
    .await?;
    // `new Map(keep)`: a line named twice keeps its last quantity.
    let mut wanted: HashMap<Uuid, i64> = HashMap::new();
    for (l, q) in keep {
        wanted.insert(*l, *q);
    }
    let (mut kept, mut moved) = (0i64, 0i64);
    let mut moves: Vec<(Uuid, Uuid, i32, i64)> = Vec::new();
    for l in &lines {
        let (id, ol, q, f): (Uuid, Uuid, i32, i32) = (l.get(0), l.get(1), l.get(2), l.get(3));
        let open = i64::from(q - f);
        let stay = wanted.get(&ol).copied().unwrap_or(0);
        if stay < 0 || stay > open {
            return Ok(Err("A quantity is more than the parcel holds.".into()));
        }
        kept += stay;
        moved += open - stay;
        if open - stay > 0 {
            moves.push((id, ol, q, open - stay));
        }
    }
    if kept == 0 {
        return Ok(Err("Pick at least one item to ship now.".into()));
    }
    if moved == 0 {
        return Ok(Err("Nothing is left for a second parcel.".into()));
    }
    let last: Option<i32> = query_opt_c(ctx, r#"select "position" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" desc limit 1"#, &[&order]).await?.map(|r| r.get(0));
    let rest_status = if status == "on_hold" { "on_hold" } else { "open" };
    let (location, gst, position): (Uuid, Option<Uuid>, i32) = (fo.get(0), fo.get(1), fo.get(2));
    let (needs_transfer, tax_origin, estimate): (bool, Option<Value>, Option<Value>) = (fo.get(5), fo.get(6), fo.get(7));
    let rest: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "fulfillment_order" ("id", "store_id", "order_id", "location_id", "gst_registration_id", "position", "status", "needs_transfer", "tax_origin", "delivery_estimate", "split_reason") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning "id""#),
        &[&store, &order, &location, &gst, &(last.unwrap_or(position) + 1), &rest_status, &needs_transfer, &tax_origin, &estimate, &reason],
    )
    .await?
    .get(0);
    for (_, ol, _, m) in &moves {
        let m = i32::try_from(*m).map_err(|_| back("bulkBook: split quantity"))?;
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "fulfillment_order_line" ("id", "store_id", "fulfillment_order_id", "order_line_id", "quantity") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
            &[&store, &rest, ol, &m],
        )
        .await?;
    }
    for (id, _, q, m) in &moves {
        let left = i64::from(*q) - m;
        if left == 0 {
            exec_c(ctx, r#"delete from "fulfillment_order_line" where "fulfillment_order_line"."id" = $1"#, &[id]).await?;
        } else {
            let left = i32::try_from(left).map_err(|_| back("bulkBook: split quantity"))?;
            exec_c(ctx, r#"update "fulfillment_order_line" set "quantity" = $1 where "fulfillment_order_line"."id" = $2"#, &[&left, id]).await?;
        }
    }
    let (none_i, none_j): (Option<i32>, Option<Value>) = (None, None);
    exec_c(
        ctx,
        r#"update "fulfillment_order" set "subtotal_paise" = $1, "discount_paise" = $1, "adjustment_paise" = $1, "shipping_paise" = $1, "total_paise" = $1, "tax_paise" = $1, "tax_breakdown" = $2, "updated_at" = $3 where "fulfillment_order"."id" = $4"#,
        &[&none_i, &none_j, &now(), &parcel],
    )
    .await?;
    // `tellCustomer`.
    let mut told = false;
    if notify {
        let o = query_opt_c(ctx, r#"select "email", "phone", "imported_from" from "order" where "order"."id" = $1"#, &[&order]).await?;
        if let Some(o) = o {
            let (email, phone, imported): (Option<String>, Option<String>, Option<String>) = (o.get(0), o.get(1), o.get(2));
            let reachable = email.as_deref().is_some_and(|e| !js_trim(e).is_empty()) || phone.as_deref().is_some_and(|p| !js_trim(p).is_empty());
            if imported.is_none() && reachable {
                let at = now();
                super::kit_writes_c::outbox(ctx, "order.split", json!({ "orderId": order.to_string() })).await?;
                exec_c(ctx, r#"update "fulfillment_order" set "customer_told_at" = $1 where "fulfillment_order"."id" = $2"#, &[&at, &rest]).await?;
                told = true;
            }
        }
    }
    let words = REASONS.iter().find(|(k, _)| *k == reason).map_or("", |(_, w)| w);
    let body = format!(
        "Split to ship in parts: {kept} item{} now, {moved} in a new parcel that ships later ({words}).{}",
        if kept == 1 { "" } else { "s" },
        if told { " The customer was told." } else { "" },
    );
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&store, &order, &body, &ctx.session.email],
    )
    .await?;
    Ok(Ok(()))
}

/// `shipmentLabelUrl` of a shipment row.
async fn label_url_of(ctx: &Ctx<'_>, shipment: Uuid) -> R<(String, Option<String>)> {
    let r = query_opt_c(ctx, r#"select "waybill", "label_url", "provider", "status" from "shipment" where "shipment"."id" = $1"#, &[&shipment]).await?.ok_or_else(|| back("bulkBook: the shipment is gone"))?;
    let (waybill, label, provider, status): (String, Option<String>, String, String) = (r.get(0), r.get(1), r.get(2), r.get(3));
    let stored = format!("/api/shipments/{shipment}/label");
    let url = if provider == "rapidshyp" && status != "cancelled" {
        Some(stored)
    } else {
        match label.filter(|l| !l.is_empty()) {
            None => None,
            Some(l) => {
                let lower = l.to_ascii_lowercase();
                let keyed = lower.strip_prefix("https://").is_some_and(|rest| {
                    let end = rest.find('/').unwrap_or(rest.len());
                    rest[..end].ends_with("delhivery.com") && rest[end..].starts_with("/api/p/packing_slip")
                });
                Some(if keyed { stored } else { l })
            }
        }
    };
    Ok((waybill, url))
}

fn failed(order: Uuid, parcel: Option<Uuid>, error: String) -> V {
    let o = V::obj().set("orderId", order.to_string());
    let o = match parcel {
        Some(p) => o.set("fulfillmentOrderId", p.to_string()),
        None => o,
    };
    o.set("ok", false).set("error", error).build()
}

async fn booked(ctx: &Ctx<'_>, order: Uuid, parcel: Option<Uuid>, shipment: Uuid) -> R<V> {
    let (waybill, url) = label_url_of(ctx, shipment).await?;
    let o = V::obj().set("orderId", order.to_string());
    let o = match parcel {
        Some(p) => o.set("fulfillmentOrderId", p.to_string()),
        None => o,
    };
    Ok(o.set("ok", true).set("shipmentId", shipment.to_string()).set("waybill", waybill).set("labelUrl", url.map_or(V::Null, V::S)).build())
}

/// `refusalWriter(..)(tx)` in the call's own transaction.
async fn write_refusal(ctx: &Ctx<'_>, order: Uuid, err: &CourierErr, tried: &Asked) -> R<()> {
    let work: Vec<Stmt> = cb::refusal_work(ctx, order, err, tried).await?;
    for s in &work {
        let params: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = s
            .args
            .iter()
            .map(|a| match a {
                Arg::Uuid(u) => u as &(dyn tokio_postgres::types::ToSql + Sync),
                Arg::Text(t) => t as &(dyn tokio_postgres::types::ToSql + Sync),
            })
            .collect();
        exec_c(ctx, &s.sql, &params).await?;
    }
    Ok(())
}

/// The walk over the orders: `check` runs every step but the courier (in a savepoint the caller
/// rolls back), to find any hand-back before a courier is asked.
async fn walk(ctx: &Ctx<'_>, input: &Input, providers: &[Box<dyn Courier>], list: &[Context], check: bool) -> R<Vec<V>> {
    let mut results: Vec<V> = Vec::new();
    // Whether any courier was asked yet: after that, nothing may hand back.
    let mut asked_any = false;
    let sealed = |o: Out, asked_any: bool| match o {
        Out::Fallback(why) if asked_any => {
            eprintln!("[courier-bulk] after a courier was asked: {why}");
            Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
        }
        other => other,
    };
    let none = Own::default();
    for c in list {
        let order = c.order;
        let over = input.couriers.as_ref().and_then(|m| m.get(&order)).ok_or_else(|| back("bulkBook: an order with no courier picked"))?;
        let pinned = input.parcels.as_ref().and_then(|m| m.get(&order)).copied();
        let own = input.per_order.as_ref().and_then(|m| m.get(&order)).unwrap_or(&none);
        // `splitBeforeBooking`.
        if let Some(keep) = &own.keep {
            let Some(p) = pinned else {
                results.push(failed(order, None, "Pick the parcel to ship part of.".into()));
                continue;
            };
            match split(ctx, order, p, keep, own.reason.unwrap_or("not_ready"), own.notify.unwrap_or(false)).await.map_err(|o| sealed(o, asked_any))? {
                Ok(()) => {}
                Err(msg) => {
                    results.push(failed(order, None, msg));
                    continue;
                }
            }
        }
        let parcels = parcels_to_book(ctx, order, pinned).await.map_err(|o| sealed(o, asked_any))?;
        for parcel in &parcels {
            let serials = match parcel {
                Some(p) if parcels.len() > 1 => serials_for_parcel(ctx, order, own.scans.as_ref(), *p).await.map_err(|o| sealed(o, asked_any))?,
                _ => own.scans.clone(),
            };
            let Some(provider) = providers.iter().find(|p| p.id() == over) else {
                let (label, _) = cc::capabilities(ctx, over).await?;
                results.push(failed(order, *parcel, format!("{} is switched off or not connected. Pick another courier.", label.unwrap_or_else(|| over.clone()))));
                continue;
            };
            // `bookingFor` with the courier's service picked for it.
            let asked = Asked {
                weight_grams: own.weight.or(input.weight),
                dimensions: own.dims.or(input.dims),
                insured: own.insured.or(input.insured),
                payment_mode: own.payment_mode.clone(),
                quoted_charge: own.quoted.map(|q| q as f64),
                cod_amount: own.cod,
                service_id: input.services.as_ref().and_then(|m| m.get(&order)).cloned(),
                service_label: input.labels.as_ref().and_then(|m| m.get(&order)).cloned(),
                parcel: *parcel,
                scans: serials,
                ..Asked::default()
            };
            let plan = match cb::prepare(ctx, provider.as_ref(), order, &asked, false).await {
                Ok(p) => p,
                Err(Stop::Plain(m)) => {
                    results.push(failed(order, *parcel, m));
                    continue;
                }
                Err(Stop::Out(Out::Err(e))) if e.code != "INTERNAL_SERVER_ERROR" => {
                    results.push(failed(order, *parcel, e.message.clone()));
                    continue;
                }
                Err(Stop::Out(o)) => return Err(sealed(o, asked_any)),
            };
            let p = match plan {
                Plan::Existing(sid) => {
                    // `recordPackedSerials` on the live booking, then it is handed back as booked.
                    match cb::record_on_live(ctx, order, sid, asked.scans.as_ref()).await {
                        Ok(()) => {}
                        Err(Out::Err(e)) if e.code != "INTERNAL_SERVER_ERROR" => {
                            results.push(failed(order, *parcel, e.message.clone()));
                            continue;
                        }
                        Err(o) => return Err(sealed(o, asked_any)),
                    }
                    // `noteShipmentBooked(row.provider)`: the live booking's own courier.
                    let theirs: String = query_one_c(ctx, r#"select "provider" from "shipment" where "shipment"."id" = $1"#, &[&sid]).await?.get(0);
                    super::courier_booking::note_shipment_booked(ctx, &theirs, order).await?;
                    results.push(booked(ctx, order, *parcel, sid).await?);
                    continue;
                }
                Plan::Book(p) => p,
            };
            if check {
                continue;
            }
            match cb::book(ctx, provider.as_ref(), &p).await {
                Ok(b) => {
                    asked_any = true;
                    super::courier_booking::note_shipment_booked(ctx, provider.id(), order).await?;
                    results.push(booked(ctx, order, *parcel, b.id).await?);
                }
                Err(Err(out)) => return Err(out),
                Err(Ok(CourierErr::Port(why))) if !asked_any => return Err(back(why)),
                Err(Ok(e)) => {
                    asked_any = true;
                    // The courier's refusal stays on the order's timeline (#2627).
                    let tried = Asked { service_id: asked.service_id.clone(), service_label: asked.service_label.clone(), ..Asked::default() };
                    write_refusal(ctx, order, &e, &tried).await?;
                    let msg = match e {
                        CourierErr::Courier { message, .. } => message,
                        CourierErr::Plain(m) => m,
                        CourierErr::Port(why) => format!("This booking could not be finished here ({why}). Book this order on its own."),
                    };
                    results.push(failed(order, *parcel, msg));
                }
            }
        }
    }
    Ok(results)
}

/// `bookOrders` after the single-courier shortcut, without the heavy budget and the audit row
/// (the scratch-database test calls this).
pub(super) async fn run(ctx: &Ctx<'_>, input: &Input, heavy: bool) -> R<V> {
    // `takeOverImportedForBooking`: imported orders are taken over first (not in api-rs).
    let imported = query_opt_c(ctx, r#"select 1 from "order" where ("order"."id" = any($1) and "order"."imported_from" is not null) limit 1"#, &[&input.ids]).await?;
    if imported.is_some() {
        return Err(back("bulkBook: an imported order (taken over first)"));
    }
    let providers = cc::providers(ctx, true).await?;
    if providers.is_empty() {
        if heavy {
            super::heavy::heavy(ctx, "bulk").await?;
        }
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Connect a courier in Apps, or switch one on, first.")));
    }
    // `activeDeliveryConfig(...) !== null`: the Delivery options app installed with an option on.
    let app_on = super::ship_quotes::sf_delivery_db::active_delivery_config(&super::ship_quotes::sf_delivery_db::WTx::of(ctx))
        .await
        .map_err(|e| back(format!("bulkBook: delivery config ({e})")))?
        .is_some();
    let plain = input.services.is_none() && input.parcels.is_none() && input.per_order.as_ref().is_none_or(HashMap::is_empty);
    let list = contexts(ctx, &input.ids).await?;
    // `contexts.some((c) => c.shipping?.courier)`: JS truthiness of the checkout courier pick.
    let picked = list.iter().any(|c| c.shipping.as_ref().and_then(|s| s.get("courier")).is_some_and(|v| truthy(Some(v))));
    if providers.len() == 1 && plain && !app_on && !picked {
        return Err(back("bulkBook: one courier and nothing else picked (bulkCreateShipments, which reads no courier pick)"));
    }
    if list.iter().any(|c| input.couriers.as_ref().is_none_or(|m| !m.contains_key(&c.order))) {
        return Err(back("bulkBook: an order with no courier picked (rate comparison or the saved route, not in api-rs)"));
    }
    // Every hand-back is found before the heavy budget is spent and before any courier is asked.
    exec_c(ctx, "savepoint api_rs_bulk_check", &[]).await?;
    let dry = walk(ctx, input, &providers, &list, true).await;
    let undo = exec_c(ctx, "rollback to savepoint api_rs_bulk_check", &[]).await;
    match (dry, undo) {
        (_, Err(o)) => return Err(o),
        (Err(Out::Err(e)), _) => return Err(back(format!("bulkBook: the dry run failed ({} {})", e.code, e.message))),
        (Err(o), _) => return Err(o),
        (Ok(_), Ok(_)) => {}
    }
    exec_c(ctx, "release savepoint api_rs_bulk_check", &[]).await?;
    if heavy {
        super::heavy::heavy(ctx, "bulk").await?;
    }
    let mut results = walk(ctx, input, &providers, &list, false).await?;
    let found: HashSet<Uuid> = list.iter().map(|c| c.order).collect();
    for id in &input.ids {
        if !found.contains(id) {
            results.push(failed(*id, None, "Order has no shipping address.".into()));
        }
    }
    Ok(V::A(results))
}

/// `shipments.bulkBook` with per-order picks.
pub(super) async fn bulk_book(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse(i.raw())?;
    let out = run(ctx, &input, true).await?;
    super::writes::record_change(ctx, "shipments.bulkBook", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "01a291d0-8f59-70a5-b4fc-0d8db306a541";
    const P: &str = "01a2992a-fed8-73a8-a386-a553e33d8bc5";

    #[test]
    fn the_drawer_input_parses() {
        let raw = json!({
            "orderIds": [A],
            "insured": true,
            "courierOverrides": { A: "delhivery" },
            "serviceOverrides": { A: "E" },
            "serviceLabels": { A: "  Delhivery Express " },
            "parcelIds": { A: P },
            "perOrder": { A: { "insured": false, "weightGrams": 750, "quotedChargePaise": 9000, "keep": [{ "orderLineId": P, "quantity": 1 }], "splitReason": "not_ready", "notifyCustomer": true } },
        });
        let i = parse(&raw).unwrap_or_else(|_| panic!("parses"));
        let a: Uuid = A.parse().unwrap();
        assert_eq!(i.labels.unwrap()[&a], "Delhivery Express");
        let own = &i.per_order.as_ref().unwrap()[&a];
        assert_eq!((own.insured, own.weight, own.quoted), (Some(false), Some(750), Some(9000)));
        assert_eq!(own.reason, Some("not_ready"));
    }

    #[test]
    fn anything_zod_reads_otherwise_hands_back() {
        let bad = [
            json!({ "orderIds": [] }),
            json!({ "orderIds": [A.to_uppercase()] }),
            json!({ "orderIds": [A, A] }),
            json!({ "orderIds": [A], "courierOverrides": { A: "" } }),
            json!({ "orderIds": [A], "serviceLabels": { A: "   " } }),
            json!({ "orderIds": [A], "perOrder": { A: { "weightGrams": 0 } } }),
            json!({ "orderIds": [A], "perOrder": { A: { "weightGrams": 1.5 } } }),
            json!({ "orderIds": [A], "perOrder": { A: { "paymentMode": "card" } } }),
            json!({ "orderIds": [A], "perOrder": { A: { "keep": [] } } }),
            json!({ "orderIds": [A], "perOrder": { A: { "splitReason": "late" } } }),
            json!({ "orderIds": [A], "perOrder": { A: { "colour": "red" } } }),
            json!({ "orderIds": [A], "rush": true }),
        ];
        for b in bad {
            assert!(matches!(parse(&b), Err(Out::Fallback(_))), "{b}");
        }
    }
}
