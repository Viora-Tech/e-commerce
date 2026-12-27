//! Money round 21 (26 Dec, unswept): saving an order edit (`orders.edit` after the refusals that
//! stay in kit_writes_money19 `orders_edit`).
//!
//! Sources: core order/edit.ts (`editOrder`, `editNote`), order/edit-stock.ts
//! (`releaseLineUnits`, `holdAddedUnits`, `settleEditedParcels`, `retaxOrder`),
//! order/fulfillment-hold.ts (`heldParcels`, `holdFulfillment`), order/custom-item.ts
//! (`ensureCustomItemVariant`), order/edit-settle.ts (`settleEditMoney`), order/committed-stock.ts
//! (`releaseCommittedStock`, `writeOffCommittedStock` with a location or the primary selling row),
//! order/fulfillment-orders.ts (`createFulfillmentOrders` without money). The GST engine is
//! kit_writes_money20's; routing is kit_writes_money18's; refunds are kit_writes_money16's.
//!
//! Money safety (round 22). "Email the payment link" runs `requestBalance` (the balance request
//! goes on the outbox as `order.balance_requested`; the worker sends the email, as for
//! orders.requestBalance in kit_writes_wave_o1). "Refund to the original payment" refunds through
//! money16's gateway adapters (Razorpay, Cashfree, Snapmint, Velocity, Decentro). Hands back
//! BEFORE the first write only when a payment the refund would draw on is on a gateway Rust has no
//! adapter for. After the first gateway call every hand-back is sealed into a 500 (money16 `seal`):
//! the transaction rolls back as a later throw does in TS, and TS never runs the refund again.
//!
//! Hands back after writes (the transaction rolls back whole, nothing outside was asked): an
//! order with no parcels yet (money16 `ensure_parcels`), no location fulfils online orders
//! (routing), held parcels with different hold reasons (TS takes whichever row Postgres returns
//! first), a packed parcel's stored GST Rust cannot read exactly, a store credit holder TS would
//! create, amounts past an integer.

use super::kit_writes_a::back;
use super::kit_writes_money16 as m16;
use super::kit_writes_money20::{merge_order_gst, tax_parcels, unit_cost_sql, GstLine, OrderGst, RateRow};
use super::kit_writes_orders4::{bundle_note, bundle_of};
use super::mo_values::js_trim;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use serde_json::{json, Value};
use uuid::Uuid;

fn store_of(ctx: &Ctx<'_>) -> Uuid {
    ctx.scope.member.store_id
}

fn i32_of(x: i64, what: &str) -> R<i32> {
    i32::try_from(x).map_err(|_| back(format!("edit: {what} past an integer")))
}

const OPEN_ATTEMPT: [&str; 3] = ["created", "pending", "authorized"];

/// `formatMoney(paise, 'INR', { showZeroDecimals: true })`.
fn rupees(paise: i64) -> String {
    let s = super::kit_writes_money::format_inr(paise);
    if paise % 100 == 0 {
        format!("{s}.00")
    } else {
        s
    }
}

// ---- the plan (kit_writes_money19 `plan_order_edit`, read back as JSON) --------------------------

struct PLine {
    line_id: Option<Uuid>,
    variant_id: Option<Uuid>,
    title: Option<String>,
    variant_title: Option<String>,
    unit: i64,
    unit_before: i64,
    quantity_before: i64,
    quantity: i64,
    change: String,
    restock: Option<bool>,
    /// (taxable, hsCode) of a custom item.
    custom: Option<(bool, Option<String>)>,
}

struct Plan {
    lines: Vec<PLine>,
    before: [i64; 5],
    after: [i64; 5],
    difference: i64,
    labels_before: (Option<String>, Option<String>),
    labels_after: (Option<String>, Option<String>),
}

fn opt_str(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::to_string)
}

fn int(v: &Value, k: &str) -> R<i64> {
    v.get(k).and_then(Value::as_f64).map(|x| x as i64).ok_or_else(|| back(format!("edit plan: {k}")))
}

fn totals(v: &Value) -> R<[i64; 5]> {
    Ok([int(v, "subtotalPaise")?, int(v, "discountPaise")?, int(v, "shippingPaise")?, int(v, "adjustmentPaise")?, int(v, "totalPaise")?])
}

fn read_plan(plan: &V) -> R<Plan> {
    let j = crate::rpc::encode(plan, &mut Vec::new(), &mut Vec::new());
    let mut lines = Vec::new();
    for l in j.get("lines").and_then(Value::as_array).cloned().unwrap_or_default() {
        let uid_opt = |k: &str| -> R<Option<Uuid>> {
            match l.get(k).and_then(Value::as_str) {
                None | Some("") => Ok(None),
                Some(s) => super::kit_writes_d::uid(s).map(Some),
            }
        };
        lines.push(PLine {
            line_id: uid_opt("lineId")?,
            variant_id: uid_opt("variantId")?,
            title: opt_str(&l, "title"),
            variant_title: opt_str(&l, "variantTitle"),
            unit: int(&l, "unitPricePaise")?,
            unit_before: int(&l, "unitPriceBefore")?,
            quantity_before: int(&l, "quantityBefore")?,
            quantity: int(&l, "quantity")?,
            change: opt_str(&l, "change").unwrap_or_default(),
            restock: l.get("restock").and_then(Value::as_bool),
            custom: l.get("custom").filter(|c| c.is_object()).map(|c| (c.get("taxable").and_then(Value::as_bool).unwrap_or(true), opt_str(c, "hsCode"))),
        });
    }
    let labels = |k: &str| {
        let o = j.get("labels").and_then(|x| x.get(k)).cloned().unwrap_or(Value::Null);
        (opt_str(&o, "discountLabel"), opt_str(&o, "shippingLabel"))
    };
    Ok(Plan {
        lines,
        before: totals(j.get("before").unwrap_or(&Value::Null))?,
        after: totals(j.get("after").unwrap_or(&Value::Null))?,
        difference: int(&j, "differencePaise")?,
        labels_before: labels("before"),
        labels_after: labels("after"),
    })
}

// ---- editNote ------------------------------------------------------------------------------------

/// `qty(l)`: the line's name with its variant.
fn qty(l: &PLine) -> String {
    let base = l.title.clone().unwrap_or_else(|| "Item".into());
    match l.variant_title.as_deref() {
        Some(v) if !v.is_empty() && v != "Default Title" => format!("{base} ({v})"),
        _ => base,
    }
}

enum Settlement {
    None,
    Owed(i64),
    Requested { amount: i64, emailed: bool },
    Refunded { amount: i64, manual: bool, route: &'static str, ids: Vec<Uuid> },
    Kept(i64),
}

impl Settlement {
    fn to_v(&self) -> V {
        match self {
            Settlement::None => V::obj().set("kind", "none").set("amountPaise", V::I(0)).build(),
            Settlement::Owed(a) => V::obj().set("kind", "owed").set("amountPaise", V::I(*a)).build(),
            Settlement::Requested { amount, emailed } => V::obj().set("kind", "requested").set("amountPaise", V::I(*amount)).set("emailed", *emailed).build(),
            Settlement::Kept(a) => V::obj().set("kind", "kept").set("amountPaise", V::I(*a)).build(),
            Settlement::Refunded { amount, route, ids, .. } => V::obj()
                .set("kind", "refunded")
                .set("amountPaise", V::I(*amount))
                .set("route", *route)
                .set("refundIds", V::A(ids.iter().map(|u| V::S(u.to_string())).collect()))
                .build(),
        }
    }
}

/// `editNote`.
fn edit_note(plan: &Plan, s: &Settlement, note: Option<&str>, after_shipping: bool) -> String {
    let mut parts: Vec<String> = Vec::new();
    for l in &plan.lines {
        let kept = if l.restock == Some(false) { " (not restocked)" } else { "" };
        if l.change == "added" {
            parts.push(format!("+ Added {} \u{d7} {}{}", l.quantity, qty(l), if l.custom.is_some() { " (custom item)" } else { "" }));
        }
        if l.change == "removed" {
            parts.push(format!("\u{2212} Removed {}{kept}", qty(l)));
        }
        if l.change != "changed" {
            continue;
        }
        if l.quantity != l.quantity_before {
            parts.push(format!("{} {} \u{2192} {}{kept}", qty(l), l.quantity_before, l.quantity));
        }
        if l.unit != l.unit_before {
            parts.push(format!("{} price {} \u{2192} {}", qty(l), rupees(l.unit_before), rupees(l.unit)));
        }
    }
    let (b, a) = (&plan.before, &plan.after);
    if a[2] != b[2] {
        parts.push(format!("shipping {} \u{2192} {}", rupees(b[2]), rupees(a[2])));
    }
    if a[1] != b[1] {
        parts.push(format!("discount {} \u{2192} {}", rupees(b[1]), rupees(a[1])));
    }
    let quoted = |l: &Option<String>| match l {
        Some(x) if !x.is_empty() => format!("\"{x}\""),
        _ => "none".to_string(),
    };
    let ((lb_d, lb_s), (la_d, la_s)) = (&plan.labels_before, &plan.labels_after);
    if la_s != lb_s {
        parts.push(format!("shipping label {} \u{2192} {}", quoted(lb_s), quoted(la_s)));
    }
    if la_d != lb_d {
        parts.push(format!("discount label {} \u{2192} {}", quoted(lb_d), quoted(la_d)));
    }
    let money = match s {
        Settlement::Owed(x) => format!("{} more due from the customer.", rupees(*x)),
        Settlement::Requested { amount, emailed } => format!("{} more due from the customer{}.", rupees(*amount), if *emailed { "; payment link emailed" } else { "" }),
        Settlement::Refunded { amount, manual, .. } => {
            format!("{} {}.", rupees(*amount), if *manual { "marked as refunded by hand" } else { "refunded to the original payment" })
        }
        Settlement::Kept(x) => format!("{} owed back, not refunded.", rupees(*x)),
        Settlement::None => String::new(),
    };
    let mut out: Vec<String> = vec![format!("Order edited{}:", if after_shipping { " after shipping (the shipment was not changed)" } else { "" })];
    out.extend(parts);
    out.push(format!("Total {} \u{2192} {}.", rupees(b[4]), rupees(a[4])));
    out.push(money);
    let n = note.map(js_trim).unwrap_or("");
    out.push(if n.is_empty() { String::new() } else { format!("Note: {n}") });
    out.into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join("\n")
}

// ---- committed stock -----------------------------------------------------------------------------

const PRIMARY_SELLING: &str = r#""inventory_level"."id" = (select il.id from inventory_level il join location l on l.id = il.location_id where il.variant_id = $2 and il.fulfils_online order by l.is_default desc, l.priority, l.id limit 1)"#;

/// `releaseCommittedStock` (restock) or `writeOffCommittedStock(move, note)` (no restock), at the
/// parcel's location or, without one, the variant's primary selling row.
async fn free_units(ctx: &Ctx<'_>, variant: Uuid, quantity: i64, location: Option<Uuid>, restock: bool) -> R<()> {
    const NOTE: &str = "Removed in an order edit without restocking";
    if quantity <= 0 {
        return Ok(());
    }
    let tracked = query_opt_c(ctx, r#"select "track_inventory" from "variant" where "variant"."id" = $1"#, &[&variant])
        .await?
        .and_then(|x| x.get::<_, Option<bool>>(0))
        .unwrap_or(false);
    if !tracked {
        return Ok(());
    }
    let q = i32_of(quantity, "quantity")?;
    let note: Option<&str> = if restock { None } else { Some(NOTE) };
    let lands: Vec<(Uuid, i32, Option<String>)> = match bundle_of(ctx, variant).await? {
        None => vec![(variant, q, note.map(String::from))],
        Some(b) => b.components.iter().map(|(c, per)| (*c, q * per, Some(bundle_note(note, &b.title, *per)))).collect(),
    };
    for (v, n, text) in lands {
        let level = match location {
            Some(_) => r#"("inventory_level"."variant_id" = $2 and "inventory_level"."location_id" = $3)"#.to_string(),
            None => format!(r#"("inventory_level"."variant_id" = $2 and {PRIMARY_SELLING})"#),
        };
        let set = if restock {
            r#""reserved" = greatest(0, "inventory_level"."reserved" - $1)"#
        } else {
            r#""on_hand" = greatest(0, "inventory_level"."on_hand" - $1), "reserved" = greatest(0, "inventory_level"."reserved" - $1)"#
        };
        // rust-api-ok: set and level are fixed fragments; values are bound
        let q_sql = format!(r#"update "inventory_level" set {set} where {level} returning "location_id""#);
        let row = match location {
            Some(loc) => query_opt_c(ctx, &q_sql, &[&n, &v, &loc]).await?,
            None => query_opt_c(ctx, &q_sql, &[&n, &v]).await?,
        };
        if restock {
            continue;
        }
        let Some(row) = row else { continue };
        let loc: Uuid = row.get(0);
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "inventory_adjustment" ("id", "store_id", "variant_id", "location_id", "delta", "reason", "note") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'other', $5)"#),
            &[&store_of(ctx), &v, &loc, &(-n), &text],
        )
        .await?;
    }
    Ok(())
}

/// `releaseLineUnits`.
async fn release_line_units(ctx: &Ctx<'_>, order: Uuid, line: Uuid, variant: Option<Uuid>, quantity: i64, remove: bool, restock: Option<bool>) -> R<()> {
    let restock = restock != Some(false);
    let rows = query_c(
        ctx,
        r#"select "fulfillment_order_line"."id", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity", "fulfillment_order"."location_id" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order_line"."order_line_id" = $2 and "fulfillment_order"."status" <> 'cancelled') order by "fulfillment_order"."position" desc for update of "fulfillment_order_line""#,
        &[&order, &line],
    )
    .await?;
    // TS passes `line.variantId` (a line whose variant was deleted moves nothing: no tracked row).
    let mut left = quantity;
    for r in &rows {
        let id: Uuid = r.get(0);
        let q = i64::from(r.get::<_, i32>(1));
        let done = i64::from(r.get::<_, i32>(2));
        let loc: Option<Uuid> = r.get(3);
        let take = left.min(q - done);
        if take > 0 {
            if let Some(v) = variant {
                free_units(ctx, v, take, loc, restock).await?;
            }
            left -= take;
        }
        if remove {
            exec_c(ctx, r#"delete from "fulfillment_order_line" where "fulfillment_order_line"."id" = $1"#, &[&id]).await?;
        } else if take > 0 {
            exec_c(ctx, r#"update "fulfillment_order_line" set "quantity" = $1 where "fulfillment_order_line"."id" = $2"#, &[&i32_of(q - take, "quantity")?, &id]).await?;
        }
    }
    if left > 0 {
        if let Some(v) = variant {
            free_units(ctx, v, left, None, restock).await?;
        }
    }
    Ok(())
}

// ---- holdAddedUnits ------------------------------------------------------------------------------

/// `holdAddedUnits`: (order line, variant, quantity) routed and held like a checkout.
async fn hold_added_units(ctx: &Ctx<'_>, order: Uuid, units: &[(Uuid, Uuid, i64)], registration: Option<Uuid>) -> R<()> {
    if units.is_empty() {
        return Ok(());
    }
    let ship = query_opt_c(
        ctx,
        r#"select "address"."state_code" from "order" left join "address" on "address"."id" = "order"."shipping_address_id" where "order"."id" = $1"#,
        &[&order],
    )
    .await?
    .and_then(|r| r.get::<_, Option<String>>(0));
    let lines: Vec<super::kit_writes_money18::RouteLine> = units
        .iter()
        .map(|(l, v, q)| super::kit_writes_money18::RouteLine { key: l.to_string(), variant: *v, quantity: *q, gift_card: false })
        .collect();
    // dev 27 Dec (edit-stock.ts): a pre-order variant sells past stock in an edit too (a size swap
    // on a pre-order), and its line is marked pre-order. Not copied yet: hand those edits back.
    let added: Vec<Uuid> = units.iter().map(|u| u.1).collect();
    if super::kit_writes_money22::draft_preorders(ctx, &added).await?.iter().any(|(_, p)| p.enabled) {
        return Err(back("edit: adds a pre-order variant (TS routes it past stock and marks the line)"));
    }
    // Every other line: `preorder: null`, an edit never sells past stock.
    let parcels = match super::kit_writes_money18::route_reserve(ctx, &lines, &[], ship.as_deref()).await? {
        Ok((_, p)) => p,
        Err(super::kit_writes_money18::RouteErr::NoLocation(state)) => {
            return Err(m16::edit_err(m16::refusal("CANNOT_SHIP_TO_STATE", format!("No location may ship to {}", state.as_deref().unwrap_or("this state")))));
        }
        Err(super::kit_writes_money18::RouteErr::OutOfStock(v)) => return Err(m16::edit_err(m16::refusal("OUT_OF_STOCK", format!("Variant {v} has insufficient stock")))),
        Err(super::kit_writes_money18::RouteErr::PreorderLimit(v)) => return Err(m16::edit_err(m16::refusal("PREORDER_LIMIT_REACHED", format!("Variant {v} has reached its pre-order limit")))),
    };
    let open: Vec<(Uuid, Option<Uuid>)> = query_c(
        ctx,
        r#"select "id", "location_id" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" = 'open') order by "fulfillment_order"."position" asc"#,
        &[&order],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect();
    let store = store_of(ctx);
    let mut fresh: Vec<&super::kit_writes_money18::Parcel> = Vec::new();
    for parcel in &parcels {
        // Every routed parcel is `open` (an edit routes with no pre-orders).
        let Some(into) = open.iter().find(|p| p.1 == Some(parcel.location)).filter(|_| !parcel.on_hold) else {
            fresh.push(parcel);
            continue;
        };
        for (key, q) in &parcel.lines {
            let line = super::kit_writes_d::uid(key)?;
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "fulfillment_order_line" ("id", "store_id", "fulfillment_order_id", "order_line_id", "quantity", "fulfilled_quantity") values ({NEW_ID_SQL}, $1, $2, $3, $4, 0) on conflict ("fulfillment_order_id", "order_line_id") do update set "quantity" = "fulfillment_order_line"."quantity" + $4"#),
                &[&store, &into.0, &line, &i32_of(*q, "quantity")?],
            )
            .await?;
        }
    }
    // `createFulfillmentOrders` without money: billed under the location's GSTIN, else the order's.
    if fresh.is_empty() {
        return Ok(());
    }
    let mut position: i32 = query_opt_c(ctx, r#"select "position" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" desc limit 1"#, &[&order])
        .await?
        .map_or(0, |r| r.get(0));
    let loc_ids: Vec<Uuid> = fresh.iter().map(|p| p.location).collect();
    let regs: Vec<(Uuid, Uuid)> = query_c(
        ctx,
        r#"select "location"."id", "gst_registration"."id" from "location" inner join "gst_registration" on "gst_registration"."id" = "location"."gst_registration_id" where ("location"."id" = any($1) and "gst_registration"."cancelled_at" is null)"#,
        &[&loc_ids],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect();
    for p in fresh {
        position += 1;
        let reg = regs.iter().find(|r| r.0 == p.location).map(|r| r.1).or(registration);
        let fo: Uuid = query_opt_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "fulfillment_order" ("id", "store_id", "order_id", "location_id", "gst_registration_id", "position", "status", "needs_transfer", "delivery_estimate") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, 'open', $6, null) returning "id""#),
            &[&store, &order, &p.location, &reg, &position, &p.needs_transfer],
        )
        .await?
        .ok_or_else(|| back("fulfilment order insert returned nothing"))?
        .get(0);
        for (key, q) in &p.lines {
            let line = super::kit_writes_d::uid(key)?;
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "fulfillment_order_line" ("id", "store_id", "fulfillment_order_id", "order_line_id", "quantity", "fulfilled_quantity") values ({NEW_ID_SQL}, $1, $2, $3, $4, 0)"#),
                &[&store, &fo, &line, &i32_of(*q, "quantity")?],
            )
            .await?;
        }
    }
    Ok(())
}

// ---- heldParcels / holdFulfillment / settleEditedParcels -----------------------------------------

/// A held order stays held: a parcel the edit opened waits for the same release (#1011).
async fn keep_hold(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    let held = query_c(
        ctx,
        r#"select "hold_reason", "hold_code", "held_by" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" in ('open', 'on_hold') and "fulfillment_order"."held_at" is not null)"#,
        &[&order],
    )
    .await?;
    let rows: Vec<(Option<String>, Option<String>, Option<String>)> = held.iter().map(|r| (r.get(0), r.get(1), r.get(2))).collect();
    let Some(first) = rows.first().cloned() else { return Ok(()) };
    if rows.iter().any(|r| *r != first) {
        return Err(back("edit: held parcels with different holds (TS keeps whichever row comes first)"));
    }
    let reason = first.0.filter(|r| !r.is_empty());
    exec_c(
        ctx,
        r#"update "fulfillment_order" set "held_at" = $1, "hold_reason" = $2, "hold_code" = $3, "held_by" = $4, "updated_at" = $1 where ("fulfillment_order"."order_id" = $5 and "fulfillment_order"."status" in ('open', 'on_hold') and "fulfillment_order"."held_at" is null)"#,
        &[&super::kit_writes_a::now(), &reason, &first.1, &first.2, &order],
    )
    .await?;
    Ok(())
}

/// `settleEditedParcels`.
async fn settle_edited_parcels(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    exec_c(
        ctx,
        r#"update "fulfillment_order" set "status" = case
        when coalesce((select sum(l.quantity) from "fulfillment_order_line" l
          where l.fulfillment_order_id = "fulfillment_order"."id"), 0) = 0 then 'cancelled'
        when not exists (select 1 from "fulfillment_order_line" l
          where l.fulfillment_order_id = "fulfillment_order"."id" and l.fulfilled_quantity < l.quantity)
          then 'fulfilled'
        else "fulfillment_order"."status" end, "updated_at" = $1 where ("fulfillment_order"."order_id" = $2 and "fulfillment_order"."status" <> 'cancelled')"#,
        &[&super::kit_writes_a::now(), &order],
    )
    .await?;
    Ok(())
}

// ---- retaxOrder ----------------------------------------------------------------------------------

/// A stored `OrderGst` read exactly (`isGst` passed); None when it holds anything Rust would not
/// copy the same way (TS spreads each by-rate row, extra keys and all).
fn stored_gst(v: &Value) -> Option<OrderGst> {
    let o = v.as_object()?;
    let n = |x: &serde_json::Map<String, Value>, k: &str| -> Option<i64> {
        let f = x.get(k)?.as_f64()?;
        (f.fract() == 0.0 && f.abs() < 9.0e15).then_some(f as i64)
    };
    const ROW: [&str; 7] = ["ratePercent", "amountPaise", "taxablePaise", "taxPaise", "cgstPaise", "sgstPaise", "igstPaise"];
    let mut by_rate = Vec::new();
    for r in o.get("byRate")?.as_array()? {
        let r = r.as_object()?;
        if r.keys().any(|k| !ROW.contains(&k.as_str())) {
            return None;
        }
        by_rate.push(RateRow {
            rate: n(r, "ratePercent")?,
            amount: n(r, "amountPaise")?,
            taxable: n(r, "taxablePaise")?,
            tax: n(r, "taxPaise")?,
            cgst: n(r, "cgstPaise")?,
            sgst: n(r, "sgstPaise")?,
            igst: n(r, "igstPaise")?,
        });
    }
    Some(OrderGst {
        tax: n(o, "taxPaise")?,
        cgst: n(o, "cgstPaise")?,
        sgst: n(o, "sgstPaise")?,
        igst: n(o, "igstPaise")?,
        rate: n(o, "ratePercent")?,
        inter_state: o.get("interState")?.as_bool()?,
        by_rate,
    })
}

struct ParcelRow {
    id: Uuid,
    location: Option<Uuid>,
    status: String,
    money: [Option<i32>; 5],
    tax: Option<Value>,
}

/// `retaxOrder(ctx, orderId, { repriced })`.
async fn retax_order(ctx: &Ctx<'_>, order: Uuid, repriced: &[Uuid]) -> R<()> {
    let Some(o) = query_opt_c(ctx, r#"select "discount_paise", "payment_adjustment_paise", "shipping_paise", "shipping_address_id" from "order" where "order"."id" = $1"#, &[&order]).await? else {
        return Ok(());
    };
    let (o_disc, o_adj, o_ship) = (i64::from(o.get::<_, i32>(0)), i64::from(o.get::<_, i32>(1)), i64::from(o.get::<_, i32>(2)));
    let ship_id: Option<Uuid> = o.get(3);
    let all: Vec<ParcelRow> = query_c(
        ctx,
        r#"select "id", "location_id", "status", "subtotal_paise", "discount_paise", "adjustment_paise", "shipping_paise", "total_paise", "tax_breakdown" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" <> 'cancelled') order by "fulfillment_order"."position" asc"#,
        &[&order],
    )
    .await?
    .iter()
    .map(|r| ParcelRow { id: r.get(0), location: r.get(1), status: r.get(2), money: [r.get(3), r.get(4), r.get(5), r.get(6), r.get(7)], tax: r.get(8) })
    .collect();
    if all.is_empty() {
        return Ok(());
    }
    // (parcel, order line, quantity): every parcel of the order, cancelled ones too, as TS reads.
    let parcel_lines: Vec<(Uuid, Uuid, i64)> = query_c(
        ctx,
        r#"select "fulfillment_order_line"."fulfillment_order_id", "fulfillment_order_line"."order_line_id", "fulfillment_order_line"."quantity" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" where "fulfillment_order"."order_id" = $1"#,
        &[&order],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1), i64::from(r.get::<_, i32>(2))))
    .collect();
    // (id, unit price, gift card, gst rate)
    let lines: Vec<(Uuid, i64, bool, Option<i32>)> = query_c(ctx, r#"select "id", "unit_price_paise", "gift_card", "gst_rate_percent" from "order_line" where "order_line"."order_id" = $1"#, &[&order])
        .await?
        .iter()
        .map(|r| (r.get(0), i64::from(r.get::<_, i32>(1)), r.get(2), r.get(3)))
        .collect();
    let unit_of = |id: &Uuid| lines.iter().find(|l| l.0 == *id).map_or(0, |l| l.1);
    let frozen = |p: &ParcelRow| {
        p.status == "fulfilled"
            && p.money.iter().all(Option::is_some)
            && p.tax.as_ref().is_some_and(|t| t.get("byRate").is_some_and(Value::is_array))
            && !parcel_lines.iter().any(|l| l.0 == p.id && repriced.contains(&l.1))
    };
    let kept: Vec<&ParcelRow> = all.iter().filter(|p| frozen(p)).collect();
    let sum = |i: usize| kept.iter().map(|p| i64::from(p.money[i].unwrap_or(0))).sum::<i64>();
    let rest = (o_disc - sum(1), o_adj - sum(2), o_ship - sum(3));
    let rest_gross: i64 = parcel_lines.iter().filter(|l| !kept.iter().any(|p| p.id == l.0)).map(|l| l.2 * unit_of(&l.1)).sum();
    let split = !kept.is_empty() && kept.len() < all.len() && rest.0 >= 0 && rest.0 <= rest_gross && rest.2 >= 0 && (rest.1 == 0 || rest.1.signum() == o_adj.signum());
    let parcels: Vec<&ParcelRow> = if split { all.iter().filter(|p| !kept.iter().any(|k| k.id == p.id)).collect() } else { all.iter().collect() };
    let kept_gst: Vec<OrderGst> = if split {
        let mut out = Vec::new();
        for p in &kept {
            match p.tax.as_ref().and_then(stored_gst) {
                Some(g) => out.push(g),
                None => return Err(back("edit: a packed parcel's stored GST Rust cannot copy exactly")),
            }
        }
        out
    } else {
        vec![]
    };
    let s = query_opt_c(ctx, r#"select "address", "gst_rate_percent", "apps" from "store" where "store"."id" = $1"#, &[&store_of(ctx)]).await?;
    let store_rate: Option<i32> = s.as_ref().and_then(|r| r.get(1));
    let composition = super::products::tax_composition(s.as_ref().and_then(|r| r.get::<_, Option<Value>>(2)).as_ref());
    let store_state: Option<String> = match super::store_reads::store_address(s.as_ref().and_then(|r| r.get::<_, Option<Value>>(0)).as_ref()) {
        Some(V::O(kv)) => kv.into_iter().find(|(k, _)| k == "state").and_then(|(_, v)| if let V::S(s) = v { Some(s) } else { None }),
        _ => None,
    };
    let ship_to: Option<String> = match ship_id {
        Some(a) => query_opt_c(ctx, r#"select "state_code" from "address" where "address"."id" = $1"#, &[&a]).await?.and_then(|r| r.get(0)),
        None => None,
    };
    let charged_store = if composition { 0 } else { i64::from(store_rate.unwrap_or(18)).max(0) };
    let line_of = |key: &Uuid, q: i64| -> GstLine {
        let line = lines.iter().find(|l| l.0 == *key);
        GstLine {
            gross: q * line.map_or(0, |l| l.1),
            rate: match line {
                None => 0,
                Some(l) if l.2 => 0,
                Some(l) => l.3.map_or(charged_store, i64::from),
            },
        }
    };
    let mut tax_in: Vec<(Uuid, Vec<GstLine>)> = Vec::new();
    for p in &parcels {
        let Some(loc) = p.location else { return Err(back("edit: a parcel with no location")) };
        tax_in.push((loc, parcel_lines.iter().filter(|l| l.0 == p.id && l.2 > 0).map(|l| line_of(&l.1, l.2)).collect()));
    }
    let (disc, adj, shp) = if split { rest } else { (o_disc, o_adj, o_ship) };
    let (_, billed, money) = tax_parcels(ctx, &tax_in, disc, adj, shp, ship_to.as_deref(), store_state.as_deref()).await?;
    let now = super::kit_writes_a::now();
    for (i, p) in parcels.iter().enumerate() {
        let Some(m) = money.get(i) else { continue };
        exec_c(
            ctx,
            r#"update "fulfillment_order" set "subtotal_paise" = $1, "discount_paise" = $2, "adjustment_paise" = $3, "shipping_paise" = $4, "total_paise" = $5, "tax_paise" = $6, "tax_breakdown" = $7, "tax_origin" = $8, "gst_registration_id" = $9, "updated_at" = $10 where "fulfillment_order"."id" = $11"#,
            &[
                &i32_of(m.share.subtotal, "parcel subtotal")?,
                &i32_of(m.share.discount, "parcel discount")?,
                &i32_of(m.share.adjustment, "parcel adjustment")?,
                &i32_of(m.share.shipping, "parcel shipping")?,
                &i32_of(m.share.total, "parcel total")?,
                &i32_of(m.share.gst.tax, "parcel tax")?,
                &m.share.gst.to_json(),
                &m.origin.to_json(),
                &m.origin.registration_id,
                &now,
                &p.id,
            ],
        )
        .await?;
    }
    let tax = match billed {
        Some(t) if split => {
            let mut parts = kept_gst;
            parts.push(t);
            Some(merge_order_gst(&parts))
        }
        other => other,
    };
    if let Some(t) = tax {
        exec_c(ctx, r#"update "order" set "tax_paise" = $1, "tax_breakdown" = $2 where "order"."id" = $3"#, &[&i32_of(t.tax, "tax")?, &t.to_json(), &order]).await?;
    }
    Ok(())
}

// ---- ensureCustomItemVariant ---------------------------------------------------------------------

/// `ensureCustomItemVariant`: the hidden "Custom item" variant, made on first use.
async fn ensure_custom_item_variant(ctx: &Ctx<'_>) -> R<Uuid> {
    let store = store_of(ctx);
    if let Some(r) = query_opt_c(
        ctx,
        r#"select "variant"."id" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("product"."store_id" = $1 and "product"."handle" = '__custom-item' and "product"."is_system_test" = true) limit 1"#,
        &[&store],
    )
    .await?
    {
        return Ok(r.get(0));
    }
    let p: Uuid = query_opt_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "product" ("id", "store_id", "handle", "title", "status", "tags", "is_system_test") values ({NEW_ID_SQL}, $1, '__custom-item', 'Custom item', 'archived', array['custom-item']::text[], true) returning "id""#),
        &[&store],
    )
    .await?
    .ok_or_else(|| back("custom item insert returned nothing"))?
    .get(0);
    let v: Uuid = query_opt_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "variant" ("id", "store_id", "product_id", "title", "price_paise", "track_inventory", "hidden_on_store") values ({NEW_ID_SQL}, $1, $2, 'Default', null, false, true) returning "id""#),
        &[&store, &p],
    )
    .await?
    .ok_or_else(|| back("custom item insert returned nothing"))?
    .get(0);
    Ok(v)
}

// ---- editOrder (the save) ------------------------------------------------------------------------

struct OrderFacts {
    email: Option<String>,
    checkout_paid: bool,
    payment_method: Option<String>,
    balance_due: Option<i32>,
    balance_paid: bool,
    fulfillment_status: String,
    registration: Option<Uuid>,
}

/// `editOrder` after its refusals (kit_writes_money19 `orders_edit`: the order row is locked, the
/// plan is made, nothing is written yet).
pub(super) async fn save_edit(ctx: &Ctx<'_>, i: &In, input: &Value, order: Uuid, plan_v: &V) -> R<V> {
    let plan = read_plan(plan_v)?;
    let route = m16::route_of(super::kit_writes_a::s_at(input, "refund"))?;
    let request_payment = input.get("requestPayment").and_then(Value::as_bool).unwrap_or(false);
    let f = query_opt_c(
        ctx,
        r#"select "checkout_paid_at" is not null, "payment_method", "balance_due_paise", "balance_paid_at" is not null, "fulfillment_status", "gst_registration_id", "email" from "order" where "order"."id" = $1"#,
        &[&order],
    )
    .await?
    .ok_or_else(|| back("edit: the order went away"))?;
    let o = OrderFacts { email: f.get(6), checkout_paid: f.get(0), payment_method: f.get(1), balance_due: f.get(2), balance_paid: f.get(3), fulfillment_status: f.get(4), registration: f.get(5) };

    // ---- every money hand-back first (reads only) ----
    let diff = plan.difference;
    if o.checkout_paid && diff < 0 && route == m16::Route::Original {
        let held = m16::held_payments(ctx, order).await?;
        let mut left = -diff;
        for p in &held {
            if left <= 0 {
                break;
            }
            let adapter = p.provider == "razorpay" || p.provider == "razorpay_upi" || super::kit_writes_money3::OTHER_GATEWAYS.contains(&p.provider.as_str());
            if !m16::OFFLINE.contains(&p.provider.as_str()) && !m16::is_split(&p.provider) && !adapter {
                return Err(back(format!("edit: refund to the original {} payment (Rust has no adapter for it)", p.provider)));
            }
            left -= p.remaining.min(left);
        }
    }
    // Lines as loaded before any change: (id, variant, quantity, unit price, gift card).
    let current: Vec<(Uuid, Option<Uuid>, i64, i64, bool)> = query_c(ctx, r#"select "id", "variant_id", "quantity", "unit_price_paise", "gift_card" from "order_line" where "order_line"."order_id" = $1"#, &[&order])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), i64::from(r.get::<_, i32>(2)), i64::from(r.get::<_, i32>(3)), r.get(4)))
        .collect();
    let add_ids: Vec<Uuid> = plan.lines.iter().filter(|l| l.line_id.is_none() && l.custom.is_none()).filter_map(|l| l.variant_id).collect();
    // (id, product title, variant title, taxable, gst rate, hs code, cost, requires shipping)
    type Var = (Uuid, String, String, bool, Option<i32>, Option<String>, Option<i32>, bool);
    let variants: Vec<Var> = if add_ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            // rust-api-ok: unitCostSql is a fixed fragment; values are bound
            &format!(
                r#"select "variant"."id", "product"."title", "variant"."title", "variant"."taxable", coalesce("variant"."gst_rate_percent", "product"."gst_rate_percent"), coalesce(nullif("variant"."hs_code", ''), nullif("product"."hs_code", '')), {}, "variant"."requires_shipping" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = any($1) and "variant"."archived_at" is null)"#,
                unit_cost_sql(r#""variant"."id""#)
            ),
            &[&add_ids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4), r.get(5), r.get(6), r.get(7)))
        .collect()
    };

    // ---- writes ----
    // Orders older than parcels get theirs before any stock moves (planning new ones hands back).
    m16::ensure_parcels(ctx, order).await?;
    let s = query_opt_c(ctx, r#"select "gst_rate_percent", "apps" from "store" where "store"."id" = $1"#, &[&store_of(ctx)]).await?;
    let store_rate: Option<i32> = s.as_ref().and_then(|r| r.get(0));
    let composition = super::products::tax_composition(s.as_ref().and_then(|r| r.get::<_, Option<Value>>(1)).as_ref());
    let charged = |rate: i64| if composition { 0 } else { rate.max(0) };
    let store = store_of(ctx);
    let mut added: Vec<(Uuid, Uuid, i64)> = Vec::new();
    let mut repriced: Vec<Uuid> = Vec::new();
    for l in &plan.lines {
        if l.change == "same" {
            continue;
        }
        if let Some(lid) = l.line_id {
            let Some(line) = current.iter().find(|c| c.0 == lid) else { continue };
            let remove = l.quantity == 0;
            let new_price = !remove && l.unit != line.3;
            if new_price {
                repriced.push(line.0);
            }
            // A line on a return was refunded at its price: removing or repricing it would not add up.
            if remove || new_price {
                let returned = query_opt_c(ctx, r#"select "id" from "return_request_line" where "return_request_line"."order_line_id" = $1 limit 1"#, &[&line.0]).await?;
                if returned.is_some() {
                    return Err(super::kit_writes_money19::edit_refused(format!("{} is on a return and cannot be {}", qty(l), if remove { "removed" } else { "repriced" })));
                }
            }
            if l.quantity < line.2 {
                release_line_units(ctx, order, line.0, line.1, line.2 - l.quantity, remove, l.restock).await?;
            } else if l.quantity > line.2 && !line.4 {
                let Some(v) = line.1 else { return Err(back("edit: more units of a line without a variant")) };
                added.push((line.0, v, l.quantity - line.2));
            }
            if remove {
                exec_c(ctx, r#"delete from "order_line" where "order_line"."id" = $1"#, &[&line.0]).await?;
            } else {
                exec_c(
                    ctx,
                    r#"update "order_line" set "quantity" = $1, "unit_price_paise" = $2 where "order_line"."id" = $3"#,
                    &[&i32_of(l.quantity, "quantity")?, &i32_of(l.unit, "price")?, &line.0],
                )
                .await?;
            }
            continue;
        }
        if let Some((taxable, hs)) = &l.custom {
            // Booked against the hidden "Custom item" variant, which tracks no stock.
            let cv = ensure_custom_item_variant(ctx).await?;
            let rate = if *taxable { charged(i64::from(store_rate.unwrap_or(18))) } else { 0 };
            let row = query_opt_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "order_line" ("id", "store_id", "order_id", "variant_id", "title", "variant_title", "quantity", "unit_price_paise", "gst_rate_percent", "hs_code") values ({NEW_ID_SQL}, $1, $2, $3, $4, null, $5, $6, $7, $8) returning "id""#),
                &[&store, &order, &cv, &l.title, &i32_of(l.quantity, "quantity")?, &i32_of(l.unit, "price")?, &i32_of(rate, "rate")?, hs],
            )
            .await?;
            if let Some(r) = row {
                added.push((r.get(0), cv, l.quantity));
            }
            continue;
        }
        let Some(v) = l.variant_id.and_then(|id| variants.iter().find(|x| x.0 == id)) else { continue };
        let rate = if v.3 { charged(i64::from(v.4.or(store_rate).unwrap_or(18))) } else { 0 };
        let row = query_opt_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "order_line" ("id", "store_id", "order_id", "variant_id", "title", "variant_title", "quantity", "unit_price_paise", "gst_rate_percent", "hs_code", "cost_at_sale_paise", "requires_shipping") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning "id""#),
            &[&store, &order, &v.0, &v.1, &v.2, &i32_of(l.quantity, "quantity")?, &i32_of(l.unit, "price")?, &i32_of(rate, "rate")?, &v.5, &v.6, &v.7],
        )
        .await?;
        if let Some(r) = row {
            added.push((r.get(0), v.0, l.quantity));
        }
    }
    hold_added_units(ctx, order, &added, o.registration).await?;
    keep_hold(ctx, order).await?;
    settle_edited_parcels(ctx, order).await?;
    let a = plan.after;
    exec_c(
        ctx,
        r#"update "order" set "subtotal_paise" = $1, "discount_paise" = $2, "shipping_paise" = $3, "total_paise" = $4, "discount_label" = $5, "shipping_rate_name" = $6 where "order"."id" = $7"#,
        &[&i32_of(a[0], "subtotal")?, &i32_of(a[1], "discount")?, &i32_of(a[2], "shipping")?, &i32_of(a[4], "total")?, &plan.labels_after.0, &plan.labels_after.1, &order],
    )
    .await?;
    retax_order(ctx, order, &repriced).await?;
    let (settlement, outside) = settle_edit_money(ctx, order, &o, &plan, route, request_payment).await?;
    // After a gateway refund nothing may hand back (TS would refund again): sealed into a 500.
    let seal = |r| m16::seal(r, outside);
    let note = super::kit_writes_a::s_at(input, "note");
    let after_shipping = !matches!(o.fulfillment_status.as_str(), "unfulfilled" | "partially_fulfilled");
    seal(
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
            &[&store, &order, &edit_note(&plan, &settlement, note, after_shipping), &ctx.session.email],
        )
        .await
        .map(|_| ()),
    )?;
    seal(super::order_recompute::recompute(ctx, order).await.map(|_| ()))?;
    let changed = plan.lines.iter().any(|l| l.change != "same") || a[4] != plan.before[4];
    // `toldByRequest`: the balance request's email already told them.
    let told = matches!(settlement, Settlement::Requested { emailed: true, .. });
    let notify = input.get("notifyCustomer").and_then(Value::as_bool) != Some(false) && changed && !told;
    let payload = if notify { json!({ "orderId": order.to_string() }) } else { json!({ "orderId": order.to_string(), "notifyCustomer": false }) };
    seal(super::kit_writes_c::outbox(ctx, "order.edited", payload).await.map(|_| ()))?;
    let cols = m16::seal(returning_list(ctx, "order").await, outside)?;
    // rust-api-ok: the column list comes from the table itself
    let row = m16::seal(query_opt_c(ctx, &format!(r#"select {cols} from "order" where "order"."id" = $1"#), &[&order]).await, outside)?;
    let row = row.as_ref().map(row_v).ok_or_else(|| back("edit: the order went away"))?;
    let out = V::obj().set("order", row).set("settlement", settlement.to_v()).set("totalPaise", V::I(a[4])).build();
    record_change(ctx, "orders.edit", i, &out).await;
    Ok(out)
}

/// `settleEditMoney`: (the settlement, whether a gateway was asked).
async fn settle_edit_money(ctx: &Ctx<'_>, order: Uuid, o: &OrderFacts, plan: &Plan, route: m16::Route, request_payment: bool) -> R<(Settlement, bool)> {
    let open: Vec<String> = OPEN_ATTEMPT.iter().map(|s| s.to_string()).collect();
    if !o.checkout_paid {
        exec_c(
            ctx,
            r#"update "payment" set "amount_paise" = $1 where ("payment"."order_id" = $2 and "payment"."purpose" = 'order' and "payment"."provider" in ('cod', 'manual') and "payment"."status" = any($3))"#,
            &[&i32_of(plan.after[4], "total")?, &order, &open],
        )
        .await?;
        if o.payment_method.as_deref() == Some("cod") {
            exec_c(
                ctx,
                r#"update "payment" set "status" = 'cancelled', "error" = 'Order edited: amount changed' where ("payment"."order_id" = $1 and "payment"."purpose" = 'order' and "payment"."provider" not in ('cod', 'manual', 'gift_card', 'store_credit') and "payment"."status" = any($2))"#,
                &[&order, &open],
            )
            .await?;
        }
        return Ok((Settlement::None, false));
    }
    let diff = plan.difference;
    exec_c(
        ctx,
        r#"update "payment" set "status" = 'cancelled', "error" = 'Order edited: amount changed' where ("payment"."order_id" = $1 and "payment"."purpose" = 'balance' and "payment"."status" = any($2))"#,
        &[&order, &open],
    )
    .await?;
    if diff > 0 {
        exec_c(ctx, r#"update "payment" set "purpose" = 'order' where ("payment"."order_id" = $1 and "payment"."purpose" = 'balance' and "payment"."status" = 'captured')"#, &[&order]).await?;
        exec_c(
            ctx,
            r#"update "order" set "balance_due_paise" = $1, "balance_paid_at" = null, "balance_requested_at" = null, "balance_reminders_sent" = 0 where "order"."id" = $2"#,
            &[&i32_of(diff, "balance")?, &order],
        )
        .await?;
        if !request_payment {
            return Ok((Settlement::Owed(diff), false));
        }
        request_balance(ctx, order).await?;
        return Ok((Settlement::Requested { amount: diff, emailed: o.email.as_deref().is_some_and(|e| !e.is_empty()) }, false));
    }
    if o.balance_due.unwrap_or(0) > 0 && !o.balance_paid {
        exec_c(ctx, r#"update "order" set "balance_due_paise" = 0 where "order"."id" = $1"#, &[&order]).await?;
    }
    if diff == 0 {
        return Ok((Settlement::None, false));
    }
    let owed_back = -diff;
    if route == m16::Route::None {
        return Ok((Settlement::Kept(owed_back), false));
    }
    let mut outside = false;
    let (manual, name) = match route {
        m16::Route::Manual => (true, "manual"),
        m16::Route::Original => (false, "original"),
        _ => return Err(back("edit: store credit route (the router refuses it)")),
    };
    // refund_order_amount seals its own hand-backs once a gateway was asked.
    let ids = match m16::refund_order_amount(ctx, order, owed_back, route, "Order edited", None, None, &mut outside).await? {
        Ok(ids) => ids,
        // A refusal (also after an earlier gateway call): TS throws and its transaction rolls back too.
        Err(r) => return Err(m16::edit_err(r)),
    };
    Ok((Settlement::Refunded { amount: owed_back, manual, route: name, ids }, outside))
}

/// `requestBalance(ctx, orderId, { author })` right after the edit opened the balance: the first
/// request's time, `order.balance_requested` on the outbox (the worker sends the pay link), and
/// the timeline note.
async fn request_balance(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    let o = query_opt_c(
        ctx,
        r#"select "imported_from", "status", "balance_due_paise", "balance_paid_at" is not null, "checkout_paid_at" is not null, "balance_requested_at" from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?;
    let refuse = |reason: &str| m16::edit_err(m16::refusal("BALANCE_NOT_PAYABLE", format!("Order {order} has no balance to pay: {reason}")));
    let Some(o) = o else { return Err(refuse("not found")) };
    if o.get::<_, Option<String>>(0).is_some() {
        return Err(refuse("imported order"));
    }
    let status: String = o.get(1);
    let paid: bool = o.get(3);
    let owed = if status == "cancelled" || status == "draft" || paid { 0 } else { i64::from(o.get::<_, Option<i32>>(2).unwrap_or(0)).max(0) };
    if owed <= 0 {
        return Err(refuse(if paid {
            "already paid"
        } else if status == "cancelled" {
            "cancelled"
        } else {
            "none due"
        }));
    }
    if !o.get::<_, bool>(4) {
        return Err(refuse("deposit not paid yet"));
    }
    let first: Option<chrono::DateTime<chrono::Utc>> = o.get(5);
    if first.is_none() {
        exec_c(ctx, r#"update "order" set "balance_requested_at" = $1 where "order"."id" = $2"#, &[&super::kit_writes_a::now(), &order]).await?;
    }
    super::kit_writes_c::outbox(ctx, "order.balance_requested", json!({ "orderId": order.to_string() })).await?;
    let author = ctx.session.email.clone();
    let automatic = author.is_empty() || author == "system";
    let body = format!("{}: {} due.", if automatic { "Balance requested automatically" } else { "Balance requested" }, rupees(owed));
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&store_of(ctx), &order, &body, &author],
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rupees_like_format_money() {
        assert_eq!(rupees(150000), "₹1,500.00");
        assert_eq!(rupees(4950), "₹49.50");
    }
}
