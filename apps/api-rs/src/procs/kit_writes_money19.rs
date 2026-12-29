//! Money round 19 (26 Dec, unswept).
//!
//! - `orders.replacement` (routers/order-replacement.ts): `replacementView` (order/replacement.ts
//!   with replacement-links.ts `replacementFamily` and replacement-profit.ts
//!   `combineReplacementProfit`) plus `replacementGst` (services/replacement-gst.service.ts).
//!   Logged as a change, as TS does (the catalogue misses it).
//!
//! Hands back: two exchanges for one order made in the same millisecond (TS's `limit 1` picks
//! either), a `gstr9FiledOn` Rust cannot read as a day, invoice settings Rust cannot parse.

use super::kit_writes_a::{back, parse_in};
use super::sf_shim::WTx;
use super::profit::{profits_of, store_profit};
use super::{query_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use serde_json::Value;
use uuid::Uuid;

/// JS number as TS would print it.
fn num(x: f64) -> V {
    if x.fract() == 0.0 && x.abs() < 9.0e15 {
        V::I(x as i64)
    } else {
        V::F(x)
    }
}

/// Longest chain read (`FAMILY_MAX`).
const FAMILY_MAX: usize = 20;

#[derive(Clone)]
struct Link {
    saved: bool,
    order_id: Uuid,
    replaces: Uuid,
    reason: Option<String>,
    supplier: Option<i32>,
    item_state: String,
    received_on: Option<String>,
}

impl Link {
    fn to_v(&self) -> V {
        V::obj()
            .set("source", if self.saved { "saved" } else { "return" })
            .set("orderId", self.order_id.to_string())
            .set("replacesOrderId", self.replaces.to_string())
            .set("reason", self.reason.clone().map_or(V::Null, V::S))
            .set("supplierCreditPaise", self.supplier.map_or(V::Null, |x| V::I(i64::from(x))))
            .set("itemState", self.item_state.clone())
            .set("itemReceivedOn", self.received_on.clone().map_or(V::Null, V::S))
            .build()
    }
}

const SAVED_COLS: &str = r#""order_id", "replaces_order_id", "reason", "supplier_credit_paise", "item_state", to_char("item_received_on", 'YYYY-MM-DD')"#;

fn saved_of(r: &tokio_postgres::Row) -> Link {
    Link {
        saved: true,
        order_id: r.get(0),
        replaces: r.get(1),
        reason: r.get(2),
        supplier: r.get(3),
        item_state: r.get(4),
        received_on: r.get(5),
    }
}

/// `exchangeLink(side, orderId)`.
async fn exchange_link(ctx: &Ctx<'_>, new_side: bool, order_id: Uuid) -> R<Option<Link>> {
    let col = if new_side { r#""return_request"."exchange_order_id""# } else { r#""return_request"."order_id""# };
    let rows = query_c(
        ctx,
        // rust-api-ok: `col` is one of two fixed column names
        &format!(
            r#"select "order"."id", "return_request"."order_id", to_char("return_request"."received_at", 'YYYY-MM-DD'), "return_request"."created_at" from "return_request" inner join "order" on "order"."id" = "return_request"."exchange_order_id" where ({col} = $1 and "return_request"."exchange_order_id" is not null and "order"."status" not in ('draft', 'cancelled') and "return_request"."order_id" <> "return_request"."exchange_order_id") order by "return_request"."created_at" desc limit 2"#
        ),
        &[&order_id],
    )
    .await?;
    if rows.len() == 2 {
        let a: DateTime<Utc> = rows[0].get(3);
        let b: DateTime<Utc> = rows[1].get(3);
        let same_pair = rows[0].get::<_, Uuid>(0) == rows[1].get::<_, Uuid>(0) && rows[0].get::<_, Uuid>(1) == rows[1].get::<_, Uuid>(1);
        if a.timestamp_micros() == b.timestamp_micros() && !same_pair {
            return Err(back("replacement: two exchanges at the same moment (TS picks either)"));
        }
    }
    Ok(rows.first().map(|r| {
        let received: Option<String> = r.get(2);
        Link {
            saved: false,
            order_id: r.get(0),
            replaces: r.get(1),
            reason: None,
            supplier: None,
            item_state: if received.is_some() { "received" } else { "waiting" }.to_string(),
            received_on: received,
        }
    }))
}

/// `replacementBefore`: the order this one replaces.
async fn before(ctx: &Ctx<'_>, order_id: Uuid) -> R<Option<Link>> {
    // rust-api-ok: SAVED_COLS is a fixed column list
    let row = query_opt_c(ctx, &format!(r#"select {SAVED_COLS} from "order_replacement" where "order_replacement"."order_id" = $1"#), &[&order_id]).await?;
    match row {
        Some(r) => Ok(Some(saved_of(&r))),
        None => exchange_link(ctx, true, order_id).await,
    }
}

/// `replacementAfter`: the order that replaced this one.
async fn after(ctx: &Ctx<'_>, order_id: Uuid) -> R<Option<Link>> {
    // rust-api-ok: SAVED_COLS is a fixed column list
    let row = query_opt_c(ctx, &format!(r#"select {SAVED_COLS} from "order_replacement" where "order_replacement"."replaces_order_id" = $1"#), &[&order_id]).await?;
    if let Some(r) = row {
        return Ok(Some(saved_of(&r)));
    }
    let Some(made) = exchange_link(ctx, false, order_id).await? else { return Ok(None) };
    let other = Box::pin(before(ctx, made.order_id)).await?;
    Ok(if other.is_some_and(|o| o.replaces == order_id) { Some(made) } else { None })
}

/// `replacementFamily`: every link this order is part of, oldest first.
async fn family(ctx: &Ctx<'_>, order_id: Uuid) -> R<Vec<Link>> {
    let mut seen = vec![order_id];
    let mut links: Vec<Link> = Vec::new();
    let mut at = order_id;
    while links.len() < FAMILY_MAX {
        let Some(link) = before(ctx, at).await? else { break };
        if seen.contains(&link.replaces) {
            break;
        }
        at = link.replaces;
        links.insert(0, link);
        seen.push(at);
    }
    let mut at = order_id;
    while links.len() < FAMILY_MAX {
        let Some(link) = after(ctx, at).await? else { break };
        if seen.contains(&link.order_id) {
            break;
        }
        at = link.order_id;
        links.push(link);
        seen.push(at);
    }
    Ok(links)
}

/// `creditNoteCutoff(invoiceDate, gstr9FiledOn)`.
fn credit_note_cutoff(invoice_date: DateTime<Utc>, gstr9: Option<&str>) -> R<DateTime<Utc>> {
    use chrono::Datelike;
    let ist = invoice_date + chrono::Duration::minutes(330);
    let fy_start = if ist.month() >= 4 { ist.year() } else { ist.year() - 1 };
    let nov30 = Utc.with_ymd_and_hms(fy_start + 1, 11, 30, 18, 29, 59).single().ok_or_else(|| back("credit note cutoff"))?;
    let Some(day) = gstr9.filter(|s| !s.is_empty()) else { return Ok(nov30) };
    let d = NaiveDate::parse_from_str(day, "%Y-%m-%d").map_err(|_| back("gstr9FiledOn Rust cannot read as a day"))?;
    if day.len() != 10 {
        return Err(back("gstr9FiledOn Rust cannot read as a day"));
    }
    let annual = d.and_hms_opt(23, 59, 59).ok_or_else(|| back("gstr9FiledOn"))?.and_utc() - chrono::Duration::minutes(330);
    Ok(if annual < nov30 { annual } else { nov30 })
}

/// `issued(orderId, kind)`: the first live document of the kind that is issued, as
/// (number, invoice_date, issued_at).
async fn issued_doc(ctx: &Ctx<'_>, order_id: Uuid, kind: &str) -> R<Option<(Option<String>, Option<DateTime<Utc>>, Option<DateTime<Utc>>)>> {
    let rows = query_c(
        ctx,
        r#"select "number", "invoice_date", "issued_at", "status" from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = $2 and "invoice"."status" <> 'cancelled') order by "invoice"."created_at", "invoice"."id""#,
        &[&order_id, &kind],
    )
    .await?;
    Ok(rows.iter().find(|r| r.get::<_, String>(3) == "issued").map(|r| (r.get(0), r.get(1), r.get(2))))
}

/// `replacementGst(tx, storeId, link)`: null without the GST invoices app or the old order.
async fn replacement_gst(ctx: &Ctx<'_>, link: &Link) -> R<V> {
    replacement_gst_pair(ctx, Some(link.order_id), link.replaces).await
}

/// `replacementGst(tx, storeId, { orderId, replacesOrderId })`; `made` None: an exchange or claim
/// whose new item has not gone out (aftercare's claim page).
pub(super) async fn replacement_gst_pair(ctx: &Ctx<'_>, made: Option<Uuid>, replaces: Uuid) -> R<V> {
    if !super::kit_batch4::app_entry(ctx, "gst-invoices").await?.0 {
        return Ok(V::Null);
    }
    let Some(old) = query_opt_c(ctx, r#"select "placed_at", "imported_from" from "order" where "order"."id" = $1"#, &[&replaces]).await? else {
        return Ok(V::Null);
    };
    let placed: Option<DateTime<Utc>> = old.get(0);
    let imported: Option<String> = old.get(1);
    let old_invoice = issued_doc(ctx, replaces, "tax_invoice").await?;
    let credit_note = issued_doc(ctx, replaces, "credit_note").await?;
    let settings = super::gst_document::invoice_settings_or_default(ctx).await?;
    let gstr9 = match settings.get("gstr9FiledOn") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s.clone()),
        Some(_) => return Err(back("gstr9FiledOn not a string")),
    };
    let from = old_invoice.as_ref().and_then(|d| d.1.or(d.2)).or(placed).ok_or_else(|| back("replacement gst: old order without a sale date"))?;
    let until = credit_note_cutoff(from, gstr9.as_deref())?;
    let new_invoice = match made {
        Some(m) => issued_doc(ctx, m, "tax_invoice").await?,
        None => None,
    };
    let queued = if new_invoice.is_some() {
        false
    } else if let Some(made) = made {
        !query_c(
            ctx,
            r#"select "id" from "invoice" where ("invoice"."order_id" = $1 and ("invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'draft' and not exists (select 1 from "order" where "order"."id" = "invoice"."order_id" and "order"."status" = 'cancelled') and not exists (select 1 from "invoice" as done where done.order_id = "invoice"."order_id" and done.kind = 'tax_invoice' and done.status = 'issued' and (done.fulfillment_order_id is null or "invoice"."fulfillment_order_id" is null or done.fulfillment_order_id = "invoice"."fulfillment_order_id")))) limit 1"#,
            &[&made],
        )
        .await?
        .is_empty()
    } else {
        false
    };
    let num_v = |d: &Option<(Option<String>, Option<DateTime<Utc>>, Option<DateTime<Utc>>)>| d.as_ref().map_or(V::Null, |d| V::obj().set("number", d.0.clone().map_or(V::Null, V::S)).build());
    Ok(V::obj()
        .set(
            "old",
            V::obj()
                .set("invoice", num_v(&old_invoice))
                .set("creditNote", num_v(&credit_note))
                .set("creditNoteUntil", V::Date(until))
                .set("creditNotePassed", Utc::now() > until)
                .set("placedAt", placed.map_or(V::Null, V::Date))
                .set("importedFrom", imported.map_or(V::Null, V::S))
                .build(),
        )
        .set(
            "made",
            V::obj()
                .set("state", if new_invoice.is_some() { "issued" } else if queued { "queued" } else { "out" })
                .set("number", new_invoice.and_then(|d| d.0).map_or(V::Null, V::S))
                .build(),
        )
        .build())
}

/// `orders.replacement`: the Replacement card; null for an order in no link. The action
/// catalogue does not count it as a read, so TS writes an activity row per call (#1955);
/// Rust writes the same row.
pub async fn orders_replacement(ctx: &Ctx<'_>, i: In) -> R<V> {
    let out = replacement_view(ctx, &i).await?;
    super::writes::record_change(ctx, "orders.replacement", &i, &out).await;
    Ok(out)
}

async fn replacement_view(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let input = parse_in(zprog!("in_m18_replacement"), i)?;
    let order_id = super::kit_writes_d::uid_at(&input, "orderId")?;
    let links = family(ctx, order_id).await?;
    let link = links.iter().find(|l| l.order_id == order_id).or_else(|| links.iter().find(|l| l.replaces == order_id));
    let (Some(link), Some(first)) = (link, links.first()) else { return Ok(V::Null) };
    let link = link.clone();
    let mut ids: Vec<Uuid> = vec![first.replaces];
    ids.extend(links.iter().map(|l| l.order_id));
    let rows = query_c(
        ctx,
        r#"select "id", "number", "status", "placed_at", "total_paise", "imported_from", "carried_over_paise" from "order" where "order"."id" = any($1)"#,
        &[&ids],
    )
    .await?;
    struct O {
        id: Uuid,
        number: i32,
        imported: bool,
        v: V,
    }
    let mut orders: Vec<O> = Vec::new();
    for id in &ids {
        let Some(r) = rows.iter().find(|r| r.get::<_, Uuid>(0) == *id) else { continue };
        let imported = r.get::<_, Option<String>>(5).is_some();
        let number: i32 = r.get(1);
        orders.push(O {
            id: *id,
            number,
            imported,
            v: V::obj()
                .set("id", id.to_string())
                .set("number", V::I(i64::from(number)))
                .set("status", r.get::<_, String>(2))
                .set("placedAt", r.get::<_, Option<DateTime<Utc>>>(3).map_or(V::Null, V::Date))
                .set("totalPaise", V::I(i64::from(r.get::<_, i32>(4))))
                .set("carriedOverPaise", r.get::<_, Option<i32>>(6).map_or(V::Null, |x| V::I(i64::from(x))))
                .set("imported", imported)
                .build(),
        });
    }
    let profit = if ctx.scope.can("analytics.read") {
        let sp = store_profit(ctx).await?;
        let facts = profits_of(ctx, &sp, &ids).await?;
        let no_cost = query_c(
            ctx,
            r#"select distinct "order_id", "title" from "order_line" where ("order_line"."order_id" = any($1) and "order_line"."cost_at_sale_paise" is null and "order_line"."gift_card" = false)"#,
            &[&ids],
        )
        .await?;
        let (mut profit_sum, mut supplier_sum) = (0.0, 0.0);
        let mut out: Vec<V> = Vec::new();
        for o in &orders {
            let Some(f) = facts.iter().find(|x| x.id == o.id) else { continue };
            let p = &f.p;
            let b = p.bits;
            // Sent from the old shop, so nothing was booked here: no guess for its parcel.
            let unrecorded = o.imported && b.live == 0.0;
            let (packing, courier, insurance, messages, estimated) =
                if unrecorded { (0.0, 0.0, 0.0, 0.0, b.estimated_without_parcels) } else { (p.packing, p.courier, p.insurance, p.messages, p.estimated) };
            let profit = p.net + p.supplier - p.goods - packing - courier - messages - insurance - p.fees - p.conversion - p.rto;
            profit_sum += profit;
            supplier_sum += p.supplier;
            let mut missing: Vec<V> = Vec::new();
            if b.cost_missing {
                missing.push(V::S("item_cost".into()));
            }
            if unrecorded {
                missing.push(V::S("imported_costs".into()));
            }
            if !unrecorded && b.packing_missing {
                missing.push(V::S("packing".into()));
            }
            if !unrecorded && b.fee_missing {
                missing.push(V::S("fees".into()));
            }
            let titles: Vec<V> = if b.cost_missing {
                no_cost
                    .iter()
                    .filter(|r| r.get::<_, Uuid>(0) == o.id)
                    .filter_map(|r| r.get::<_, Option<String>>(1))
                    .map(V::S)
                    .collect()
            } else {
                vec![]
            };
            out.push(
                V::obj()
                    .set("id", o.id.to_string())
                    .set("number", V::I(i64::from(o.number)))
                    .set("imported", o.imported)
                    .set("salesPaise", num(p.net))
                    .set("carriedOverPaise", num(p.carried))
                    .set("goodsPaise", num(p.goods))
                    .set("shippingPaise", num(courier + packing + insurance + messages + p.rto))
                    .set("feesPaise", num(p.fees + p.conversion))
                    .set("supplierCreditPaise", num(p.supplier))
                    .set("missing", V::A(missing))
                    .set("noCostItems", V::A(titles))
                    .set("gstEstimated", b.gst_estimated)
                    .set("estimated", estimated)
                    .build(),
            );
        }
        V::obj().set("orders", V::A(out)).set("supplierCreditPaise", num(supplier_sum)).set("profitPaise", num(profit_sum)).build()
    } else {
        V::Null
    };
    let gst = replacement_gst(ctx, &link).await?;
    Ok(V::obj()
        .set("link", link.to_v())
        .set("isReplacement", link.order_id == order_id)
        .set("orders", V::A(orders.into_iter().map(|o| o.v).collect()))
        .set("profit", profit)
        .set("gst", gst)
        .build())
}

// ---- orders.editPreview / orders.edit: order/edit.ts `loadForEdit` + edit-plan.ts `planOrderEdit` ----
//
// `editPreview` is whole. `edit` answers every refusal before the first write (not editable, the
// plan's refusals, a payment on its way online), then saves in kit_writes_money21 (which hands
// back the money settled through a gateway or a pay-link email, before writing).

pub(super) fn edit_refused(msg: impl Into<String>) -> crate::rpc::Out {
    crate::rpc::Out::Err(crate::rpc::RpcError::new("BAD_REQUEST", 400, msg).with_data(serde_json::json!({ "code": "ORDER_EDIT_REFUSED" })))
}

struct CurLine {
    id: Uuid,
    variant: Option<Uuid>,
    title: Option<String>,
    variant_title: Option<String>,
    quantity: i64,
    fulfilled: i64,
    unit: i64,
    gift: bool,
}

struct EditOrderRow {
    id: Uuid,
    totals: [i64; 5],
    discount_label: Option<String>,
    shipping_label: Option<String>,
    checkout_paid: bool,
    email: bool,
    payments: Vec<(String, String, String)>,
}

/// `loadForEdit` + `planOrderEdit`: the order and the plan as JSON, or a refusal.
async fn load_for_edit(ctx: &Ctx<'_>, input: &Value, lock: bool) -> R<(EditOrderRow, V)> {
    let order_id = super::kit_writes_d::uid_at(input, "orderId")?;
    let lock_sql = if lock { " for update" } else { "" };
    let o = query_opt_c(
        ctx,
        // rust-api-ok: lock_sql is one of two fixed strings
        &format!(
            r#"select "id", "status", "imported_from", "subtotal_paise", "discount_paise", "shipping_paise", "payment_adjustment_paise", "total_paise", "discount_label", "shipping_rate_name", "checkout_paid_at" is not null, coalesce("email", '') <> '' from "order" where "order"."id" = $1{lock_sql}"#
        ),
        &[&order_id],
    )
    .await?;
    let editable = o.as_ref().is_some_and(|o| o.get::<_, Option<String>>(2).is_none() && matches!(o.get::<_, String>(1).as_str(), "open" | "completed"));
    let imported = o.as_ref().is_some_and(|o| o.get::<_, Option<String>>(2).is_some());
    let Some(o) = o.filter(|_| editable) else {
        return Err(edit_refused(if imported {
            "This order was imported. Manage it in Koomerce first, then edit it."
        } else {
            "A cancelled order cannot be edited"
        }));
    };
    let id: Uuid = o.get(0);
    let lines: Vec<CurLine> = query_c(
        ctx,
        r#"select "id", "variant_id", "title", "variant_title", "quantity", "fulfilled_quantity", "unit_price_paise", "gift_card" from "order_line" where "order_line"."order_id" = $1"#,
        &[&id],
    )
    .await?
    .iter()
    .map(|r| CurLine {
        id: r.get(0),
        variant: r.get(1),
        title: r.get(2),
        variant_title: r.get(3),
        quantity: i64::from(r.get::<_, i32>(4)),
        fulfilled: i64::from(r.get::<_, i32>(5)),
        unit: i64::from(r.get::<_, i32>(6)),
        gift: r.get(7),
    })
    .collect();
    let adds: Vec<Value> = input.get("add").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut ids: Vec<Uuid> = Vec::new();
    for a in &adds {
        let v = super::kit_writes_d::uid_at(a, "variantId")?;
        if !ids.contains(&v) {
            ids.push(v);
        }
    }
    // (id, product title, variant title, price, gift card)
    let variants: Vec<(Uuid, String, String, Option<i32>, bool)> = if ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "variant"."id", "product"."title", "variant"."title", "variant"."price_paise", "product"."is_gift_card" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = any($1) and "variant"."archived_at" is null)"#,
            &[&ids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4)))
        .collect()
    };
    let pays = query_c(ctx, r#"select "status", "refund_needed", "amount_paise", "purpose", "provider" from "payment" where "payment"."order_id" = $1"#, &[&id]).await?;
    let refunds = query_c(ctx, r#"select "amount_paise" from "refund" where ("refund"."order_id" = $1 and "refund"."status" <> 'failed')"#, &[&id]).await?;
    let kept: i64 = pays
        .iter()
        .filter(|p| matches!(p.get::<_, String>(0).as_str(), "captured" | "refunded") && !p.get::<_, Option<bool>>(1).unwrap_or(false))
        .map(|p| i64::from(p.get::<_, i32>(2)))
        .sum();
    let back_sum: i64 = refunds.iter().map(|r| i64::from(r.get::<_, i32>(0))).sum();
    let paid = (kept - back_sum).max(0);
    let before: [i64; 5] = [3, 4, 5, 6, 7].map(|i| i64::from(o.get::<_, i32>(i)));
    let row = EditOrderRow {
        id,
        totals: before,
        discount_label: o.get(8),
        shipping_label: o.get(9),
        checkout_paid: o.get(10),
        email: o.get(11),
        payments: pays.iter().map(|p| (p.get::<_, String>(3), p.get::<_, String>(4), p.get::<_, String>(0))).collect(),
    };
    let plan = plan_order_edit(input, &lines, &variants, &row, paid)?;
    Ok((row, plan))
}

fn opt_s(s: &Option<String>) -> V {
    s.clone().map_or(V::Null, V::S)
}

fn totals_v(t: &[i64; 5]) -> V {
    V::obj()
        .set("subtotalPaise", V::I(t[0]))
        .set("discountPaise", V::I(t[1]))
        .set("shippingPaise", V::I(t[2]))
        .set("adjustmentPaise", V::I(t[3]))
        .set("totalPaise", V::I(t[4]))
        .build()
}

/// `nextLabel`: absent keeps, null or blank clears.
fn next_label(input: &Value, k: &str, before: &Option<String>) -> Option<String> {
    match input.get(k) {
        None => before.clone(),
        Some(Value::String(s)) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
        Some(_) => None,
    }
}

fn int_of(v: &Value, k: &str) -> Option<i64> {
    v.get(k).and_then(Value::as_f64).map(|x| x as i64)
}

/// `planOrderEdit`.
fn plan_order_edit(input: &Value, current: &[CurLine], variants: &[(Uuid, String, String, Option<i32>, bool)], o: &EditOrderRow, paid: i64) -> R<V> {
    // `new Map(edit.lines.map(...))`: first position, last value.
    let mut changes: Vec<(String, Value)> = Vec::new();
    for l in input.get("lines").and_then(Value::as_array).cloned().unwrap_or_default() {
        let id = l.get("lineId").and_then(Value::as_str).unwrap_or_default().to_string();
        match changes.iter_mut().find(|c| c.0 == id) {
            Some(c) => c.1 = l,
            None => changes.push((id, l)),
        }
    }
    for (id, _) in &changes {
        if !current.iter().any(|l| l.id.to_string() == *id) {
            return Err(edit_refused(format!("Line {id} is not on this order")));
        }
    }
    struct P {
        v: V,
        quantity: i64,
        unit: i64,
        change: &'static str,
    }
    let mut lines: Vec<P> = Vec::new();
    for l in current {
        let asked = changes.iter().find(|c| c.0 == l.id.to_string()).map(|c| &c.1);
        let next = asked.and_then(|a| int_of(a, "quantity")).unwrap_or(l.quantity);
        let price = asked.and_then(|a| int_of(a, "unitPricePaise")).unwrap_or(l.unit);
        if (next != l.quantity || price != l.unit) && l.gift {
            return Err(edit_refused("Gift card lines cannot be changed"));
        }
        let name = l.title.clone().unwrap_or_else(|| "This item".into());
        if next < l.fulfilled {
            return Err(edit_refused(format!("{name}: {} already packed, so it cannot go below that", l.fulfilled)));
        }
        if price != l.unit && l.fulfilled > 0 {
            return Err(edit_refused(format!("{name}: {} already packed, so its price cannot change", l.fulfilled)));
        }
        let change = if next == 0 {
            "removed"
        } else if next == l.quantity && price == l.unit {
            "same"
        } else {
            "changed"
        };
        let unit = if next == 0 { l.unit } else { price };
        let mut obj = V::obj()
            .set("lineId", l.id.to_string())
            .set("variantId", l.variant.map_or(V::Null, |v| V::S(v.to_string())))
            .set("title", opt_s(&l.title))
            .set("variantTitle", opt_s(&l.variant_title))
            .set("unitPricePaise", V::I(unit))
            .set("unitPriceBefore", V::I(l.unit))
            .set("quantityBefore", V::I(l.quantity))
            .set("quantity", V::I(next))
            .set("fulfilledQuantity", V::I(l.fulfilled));
        if next < l.quantity {
            obj = obj.set("restock", asked.and_then(|a| a.get("restock")).and_then(Value::as_bool) != Some(false));
        }
        lines.push(P {
            v: obj.set("change", change).build(),
            quantity: next,
            unit,
            change,
        });
    }
    for a in input.get("add").and_then(Value::as_array).cloned().unwrap_or_default() {
        let vid = a.get("variantId").and_then(Value::as_str).unwrap_or_default().to_string();
        let Some(v) = variants.iter().find(|x| x.0.to_string() == vid) else {
            return Err(edit_refused(format!("Variant {vid} is not for sale here")));
        };
        if v.4 {
            return Err(edit_refused("Gift cards cannot be added to an order"));
        }
        let Some(unit) = int_of(&a, "unitPricePaise").or(v.3.map(i64::from)) else {
            return Err(edit_refused(format!("{} has no price yet. Type one in to add it.", v.1)));
        };
        let q = int_of(&a, "quantity").ok_or_else(|| back("add quantity"))?;
        lines.push(P {
            v: V::obj()
                .set("lineId", V::Null)
                .set("variantId", v.0.to_string())
                .set("title", v.1.clone())
                .set("variantTitle", v.2.clone())
                .set("unitPricePaise", V::I(unit))
                .set("unitPriceBefore", V::I(unit))
                .set("quantityBefore", V::I(0))
                .set("quantity", V::I(q))
                .set("fulfilledQuantity", V::I(0))
                .set("change", "added")
                .build(),
            quantity: q,
            unit,
            change: "added",
        });
    }
    for c in input.get("custom").and_then(Value::as_array).cloned().unwrap_or_default() {
        let unit = int_of(&c, "unitPricePaise").ok_or_else(|| back("custom price"))?;
        let q = int_of(&c, "quantity").ok_or_else(|| back("custom quantity"))?;
        let hs = c.get("hsCode").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
        lines.push(P {
            v: V::obj()
                .set("lineId", V::Null)
                .set("variantId", "")
                .set("title", c.get("title").and_then(Value::as_str).unwrap_or_default().to_string())
                .set("variantTitle", V::Null)
                .set("unitPricePaise", V::I(unit))
                .set("unitPriceBefore", V::I(unit))
                .set("quantityBefore", V::I(0))
                .set("quantity", V::I(q))
                .set("fulfilledQuantity", V::I(0))
                .set("change", "added")
                .set("custom", V::obj().set("taxable", c.get("taxable").and_then(Value::as_bool) != Some(false)).set("hsCode", hs.map_or(V::Null, V::S)).build())
                .build(),
            quantity: q,
            unit,
            change: "added",
        });
    }
    if !lines.iter().any(|l| l.quantity > 0) {
        return Err(edit_refused("An order needs at least one item; cancel it instead"));
    }
    let b = o.totals;
    let kept_sum: i64 = lines.iter().filter(|l| l.quantity > 0).map(|l| l.quantity * l.unit).sum();
    let cur_sum: i64 = current.iter().map(|l| l.quantity * l.unit).sum();
    let subtotal = (b[0] + kept_sum - cur_sum).max(0);
    let shipping = int_of(input, "shippingPaise").unwrap_or(b[2]);
    let discount = int_of(input, "discountPaise").unwrap_or(b[1]).min(subtotal);
    let total = (b[4] + (subtotal - b[0]) - (discount - b[1]) + (shipping - b[2])).max(0);
    let after = [subtotal, discount, shipping, b[3], total];
    let dl = next_label(input, "discountLabel", &o.discount_label);
    let sl = next_label(input, "shippingLabel", &o.shipping_label);
    let changed = lines.iter().any(|l| l.change != "same") || shipping != b[2] || discount != b[1] || dl != o.discount_label || sl != o.shipping_label;
    if !changed {
        return Err(edit_refused("Nothing was changed"));
    }
    let labels = |d: &Option<String>, s: &Option<String>| V::obj().set("discountLabel", opt_s(d)).set("shippingLabel", opt_s(s)).build();
    Ok(V::obj()
        .set("lines", V::A(lines.into_iter().map(|l| l.v).collect()))
        .set("before", totals_v(&b))
        .set("after", totals_v(&after))
        .set("differencePaise", V::I(total - paid))
        .set("paidPaise", V::I(paid))
        .set("labels", V::obj().set("before", labels(&o.discount_label, &o.shipping_label)).set("after", labels(&dl, &sl)).build())
        .build())
}

/// `orders.editPreview` (`previewOrderEdit`): the plan, how money could go back, and whether the
/// customer has an email. Writes nothing (TS's NOT_A_CHANGE: `preview`).
pub async fn orders_edit_preview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m18_edit_preview"), &i)?;
    let (o, plan) = load_for_edit(ctx, &input, false).await?;
    let opts = super::kit_writes_money16::refund_options(ctx, o.id).await?;
    let V::O(mut fields) = plan else { return Err(back("edit plan shape")) };
    fields.push(("paidAtCheckout".into(), V::Bool(o.checkout_paid)));
    fields.push((
        "refund".into(),
        V::obj()
            .set("refundablePaise", opts.refundable)
            .set("original", opts.original)
            .set("providers", V::A(opts.providers.into_iter().map(V::S).collect()))
            .build(),
    ));
    fields.push(("canEmail".into(), V::Bool(o.email)));
    Ok(V::O(fields))
}

/// `orders.edit` (`editOrder`): the refusals TS gives before its first write, then the save
/// (kit_writes_money21 `save_edit`).
pub async fn orders_edit(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m18_edit"), &i)?;
    if super::kit_writes_a::s_at(&input, "refund").is_some_and(|r| r != "none") {
        super::kit_writes_money16::also_needs(ctx, "orders.refund")?;
    }
    let (o, plan) = load_for_edit(ctx, &input, true).await?;
    let waiting_online = o.payments.iter().any(|(purpose, provider, status)| {
        purpose == "order" && provider != "cod" && provider != "manual" && matches!(status.as_str(), "created" | "pending" | "authorized")
    });
    if !o.checkout_paid && waiting_online {
        return Err(edit_refused("The customer is paying for this order online right now; edit it once the payment is in"));
    }
    super::kit_writes_money21::save_edit(ctx, &i, &input, o.id, &plan).await
}

// ---- orders.quoteDraftShipping: order/draft-shipping.ts `quoteDraftShipping` ----------------------
//
// The zone engine is storefront-rs's, copied as sf_zone.rs. Hands back: a custom item (TS books
// the hidden "Custom item" variant first, a write), a line without a variant, a store with no
// default shipping profile (TS throws). Abroad, "Calculated by courier" rates are priced live
// through the courier app (courier_quotes.rs); an adapter branch api-rs lacks hands back.

fn bad_request(msg: impl Into<String>) -> crate::rpc::Out {
    crate::rpc::Out::Err(crate::rpc::RpcError::new("BAD_REQUEST", 400, msg))
}

fn j_v(j: &super::zodish::J) -> V {
    V::J(j.to_value())
}

/// `orders.quoteDraftShipping`: the store's rates for the draft's lines, cheapest first. A read.
pub async fn orders_quote_draft_shipping(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::sf_zone as z;
    let input = parse_in(zprog!("in_m18_quote_draft_shipping"), &i)?;
    let lines: Vec<Value> = input.get("lines").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut ids: Vec<Uuid> = Vec::new();
    for l in &lines {
        if l.get("custom").is_some_and(|c| !c.is_null()) {
            return Err(back("quoteDraftShipping: a custom item (TS books the hidden variant first)"));
        }
        let Some(v) = l.get("variantId").and_then(Value::as_str) else { return Err(back("draft line without a variant (zod refine)")) };
        let v = super::kit_writes_d::uid(v)?;
        if !ids.contains(&v) {
            ids.push(v);
        }
    }
    let not_configured = || V::obj().set("kind", "not_configured").build();
    if lines.is_empty() {
        return Ok(not_configured());
    }
    // `resolveLines`.
    let rows = query_c(
        ctx,
        r#"select "variant"."id", "variant"."price_paise", "product"."is_gift_card", "variant"."product_id", "variant"."weight_grams", "variant"."requires_shipping" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" = any($1)"#,
        &[&ids],
    )
    .await?;
    let mut qlines: Vec<z::QLine> = Vec::new();
    for l in &lines {
        let vid = l.get("variantId").and_then(Value::as_str).unwrap_or_default();
        let Some(r) = rows.iter().find(|r| r.get::<_, Uuid>(0).to_string() == vid) else {
            return Err(bad_request(format!("Variant {vid} is not in this store")));
        };
        let unit = l.get("unitPricePaise").and_then(Value::as_f64).or(r.get::<_, Option<i32>>(1).map(f64::from));
        let Some(unit) = unit else { return Err(bad_request(format!("Variant {vid} has no price yet"))) };
        let gift: bool = r.get(2);
        qlines.push(z::QLine {
            product: r.get(3),
            variant: r.get(0),
            quantity: l.get("quantity").and_then(Value::as_f64).ok_or_else(|| back("line quantity"))?,
            unit,
            weight: r.get::<_, Option<i32>>(4).map(f64::from),
            gift,
            ships: r.get(5),
        });
    }
    let to_in = input.get("to").cloned().unwrap_or(Value::Null);
    let raw_country = to_in.get("countryCode").and_then(Value::as_str).unwrap_or_default().trim().to_uppercase();
    let country = if raw_country.len() == 2 && raw_country.bytes().all(|b| b.is_ascii_uppercase()) { raw_country } else { z::HOME.to_string() };
    let abroad = country != z::HOME;
    let to = z::To {
        state_code: if abroad { None } else { to_in.get("stateCode").and_then(Value::as_str).map(str::to_string) },
        pincode: to_in.get("pincode").and_then(Value::as_str).unwrap_or_default().trim().to_string(),
        country_code: Some(country),
    };
    let value = input.get("valuePaise").and_then(Value::as_f64).unwrap_or(0.0).max(0.0);
    let tx = WTx::of(ctx);
    let engine = |e: super::sf_shim::AnyErr| back(format!("zone engine: {e}"));
    // TS reads the profiles once more inside; the hand-backs are checked on the same rows.
    let profiles = z::load_rate_profiles_pub(&tx).await.map_err(engine)?;
    if !profiles.iter().any(|p| p.is_default) {
        return Err(back("quoteDraftShipping: no default shipping profile (TS throws)"));
    }
    // "Calculated by courier" rates abroad priced live through the courier app (courier_quotes.rs,
    // quotes shared with TS through Redis), as `quoteStoreDraftShipping` passes its quoter.
    let Some(mut prepared) = z::prepare_profile_lines(&tx, &qlines, value).await.map_err(engine)? else {
        return Ok(not_configured());
    };
    let mut failed = false;
    if abroad && super::courier_quotes::any_courier_rate(&prepared.profiles) {
        let parcels = super::courier_quotes::profile_parcels(ctx, &prepared.shipped).await?;
        failed = super::courier_quotes::price_courier_rates(ctx, &mut prepared.profiles, &prepared.parts, &to, &parcels).await?;
    }
    let quote = z::finish_profile_lines(&tx, &prepared, &to).await.map_err(engine)?;
    let opts = match quote {
        z::Quote::NotConfigured => return Ok(not_configured()),
        z::Quote::NoRates => return Ok(V::obj().set("kind", "none").set("courierUnavailable", failed).build()),
        z::Quote::Rates(o) => o,
    };
    let mut out: Vec<(f64, V)> = Vec::new();
    for o in opts.iter().filter(|o| o.get("local").is_none_or(|l| matches!(l, super::zodish::J::Null | super::zodish::J::Bool(false)))) {
        let price = o.get("pricePaise").and_then(|p| p.as_f64()).ok_or_else(|| back("rate without a price"))?;
        let mut obj = V::obj();
        for k in ["rateId", "name", "zoneId", "zoneName", "minTransitDays", "maxTransitDays"] {
            if let Some(x) = o.get(k) {
                obj = obj.set(k, j_v(x));
            }
        }
        obj = obj.set("courier", o.get("courier").map_or(V::Null, j_v));
        out.push((price, obj.set("pricePaise", num(price)).build()));
    }
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    if out.is_empty() {
        return Ok(V::obj().set("kind", "none").set("courierUnavailable", false).build());
    }
    Ok(V::obj().set("kind", "rates").set("options", V::A(out.into_iter().map(|x| x.1).collect())).build())
}
