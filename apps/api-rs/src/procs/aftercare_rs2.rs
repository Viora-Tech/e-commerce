//! Orders → Returns aftercare, part 2 (29 Dec, unswept): the exchange / warranty claim page read
//! and sending the new item.
//!
//! Sources: api routers/aftercare.ts (`get`, `sendNewItem`), services/aftercare.service.ts
//! (`aftercareDetail`, `exchangeSide`, `warrantySide`, `claimGuardView`, `refuseKindly`),
//! services/replacement-gst.service.ts, core returns/replacement-order.ts (`sendNewItem`,
//! `assertMaySend`, `newItems`, `linkOrders`, `liveNewOrder`), returns/exchange-hold.ts
//! (`canSendNow`, `releaseExchangeHold`), returns/swap-options.ts (`swapChoices`), exchange.ts
//! (`swapLines`), warranty.ts (`warrantyState` through kit_batch15, `claimsWithSerial`),
//! brand-claim.ts (`brandClaimView`, `claimItemCost`), warranty-rules.ts (`storeBrands`),
//! claim-guard.ts (`claimsBlock`, `claimRiskFor`), order/routing-service.ts (`previewRoute`),
//! serials/returned.ts (`noteReplacedByReturn`) and serials/replaced.ts (`markUnitsReplaced`,
//! `linkReplacementUnits`).
//!
//! - `aftercare.get`: the whole read. Stock previews go through kit_writes_money18
//!   `preview_routed` (the routing plan without the lock), replacement GST through
//!   kit_writes_money19 `replacement_gst_pair`, the cover through kit_batch15's `warrantyState`.
//! - `aftercare.sendNewItem`: the return locked, the shop's rules checked (`assertMaySend`), the
//!   hold released, a ₹0 staff draft made (kit_writes_orders8 `create_draft`), settled and saved
//!   on the return, then placed as core `convertDraft` places it (kit_writes_money22
//!   `place_draft_as`: routing, GST, cost at sale, `recomputeOrderStatuses`, `return.exchanged`
//!   in the outbox, no `order.placed`), linked (kit_writes_orders5 `mark_replacement_core`, a
//!   refusal leaves `carried_over_paise` 0), the return's serial units marked replaced, and the
//!   return resolved when its item is back.
//!
//! Hands back: input Zod might refuse; `drafts.write` missing or held for approval; a return
//! with no line; an address the draft port hands back (abroad, a refined PIN/state, no phone);
//! a brand credit outside `MarkReplacementSchema`'s range; a sendWhen the policy schema would
//! not give; a claim serial with non-ASCII characters; no warehouse shipping to the state
//! (`CannotShipToState`); and whatever the reused ports hand back (routing without a location
//! that fulfils online orders, the cover's time zone, the convert's date forms). The writes'
//! hand-backs happen inside the request's transaction, which rolls back.
use super::aftercare_rs::{object, uuid_of};
use super::kit_writes_a::{back, now};
use super::kit_writes_orders1::{bad, lock_return, ReturnRow};
use super::writes::{record_change, returning_list, row_v};
use super::{cell, exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use uuid::Uuid;

pub const ROUTES: &[(&str, Spec)] = &[
    ("aftercare.get", Spec { required: Some("orders.read"), any: &[], write: false }),
    ("aftercare.sendNewItem", Spec { required: Some("orders.write"), any: &[], write: true }),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "aftercare.get" => get(ctx, i).await,
        "aftercare.sendNewItem" => send_new_item(ctx, i).await,
        _ => return None,
    })
}

/// A field of an object output.
fn field<'a>(v: &'a V, k: &str) -> Option<&'a V> {
    match v {
        V::O(f) => f.iter().find(|(n, _)| n == k).map(|(_, x)| x),
        _ => None,
    }
}

fn label(n: i32) -> String {
    format!("R-{n}")
}

/// JS `row.heldStock` truthiness: SQL null or JSON null is false, anything else (even []) true.
fn holds(held: &Option<Value>) -> bool {
    !matches!(held, None | Some(Value::Null))
}

/// `feeDue(r)`.
fn fee_due(fee: Option<i32>, paid: Option<DateTime<Utc>>) -> bool {
    fee.unwrap_or(0) > 0 && paid.is_none()
}

// ---- shared reads ------------------------------------------------------------------------------

/// The return columns these steps read.
struct Ret {
    id: Uuid,
    order_id: Uuid,
    kind: String,
    status: String,
    resolution: Option<String>,
    preferred: Option<String>,
    exchange_order: Option<Uuid>,
    held: Option<Value>,
    requested_at: DateTime<Utc>,
    received_at: Option<DateTime<Utc>>,
    fee: Option<i32>,
    fee_paid: Option<DateTime<Utc>>,
    test_result: Option<String>,
    address_id: Option<Uuid>,
    serial: Option<String>,
    number: i32,
}

async fn ret(ctx: &Ctx<'_>, id: Uuid) -> R<Option<Ret>> {
    Ok(query_opt_c(
        ctx,
        r#"select "id", "order_id", "kind", "status", "resolution", "preferred_resolution", "exchange_order_id", "held_stock", "requested_at", "received_at", "fee_paise", "fee_paid_at", "test_result", "address_id", "serial_number", "number" from "return_request" where "return_request"."id" = $1"#,
        &[&id],
    )
    .await?
    .map(|r| Ret {
        id: r.get(0),
        order_id: r.get(1),
        kind: r.get(2),
        status: r.get(3),
        resolution: r.get(4),
        preferred: r.get(5),
        exchange_order: r.get(6),
        held: r.get(7),
        requested_at: r.get(8),
        received_at: r.get(9),
        fee: r.get(10),
        fee_paid: r.get(11),
        test_result: r.get(12),
        address_id: r.get(13),
        serial: r.get(14),
        number: r.get(15),
    }))
}

/// `liveNewOrder`: the order the new item went out on, unless it was cancelled since.
async fn live_new_order(ctx: &Ctx<'_>, exchange_order: Option<Uuid>) -> R<Option<(Uuid, i32, V)>> {
    let Some(id) = exchange_order else { return Ok(None) };
    let Some(o) = query_opt_c(ctx, r#"select "id", "number", "status", "fulfilled_at" from "order" where "order"."id" = $1"#, &[&id]).await? else { return Ok(None) };
    let status: String = o.get(2);
    if status == "cancelled" {
        return Ok(None);
    }
    let v = V::obj().set("id", cell(&o, 0)).set("number", cell(&o, 1)).set("status", cell(&o, 2)).set("sentAt", cell(&o, 3)).build();
    Ok(Some((o.get(0), o.get(1), v)))
}

/// `canSendNow(ctx, r, variantId, quantity)`: routable from stock now to the request's state.
async fn can_send_now(ctx: &Ctx<'_>, return_id: Uuid, variant: Uuid, quantity: i64) -> R<bool> {
    let state = super::aftercare_rs::ship_to_state(ctx, return_id).await?;
    super::kit_writes_money18::preview_routed(ctx, variant, quantity, state.as_deref()).await
}

// ---- aftercare.get -------------------------------------------------------------------------------

/// One `swapLines` row, with the facts the page logic reads.
struct SwapLine {
    order_line: Uuid,
    wanted: Option<Uuid>,
    quantity: i32,
    v: V,
}

/// `swapLines(ctx, returnId)`.
async fn swap_lines(ctx: &Ctx<'_>, id: Uuid) -> R<Vec<SwapLine>> {
    Ok(query_c(
        ctx,
        r#"select "return_request_line"."id", "return_request_line"."order_line_id", "return_request_line"."quantity", "order_line"."title", "order_line"."variant_title", "return_request_line"."exchange_variant_id", (select v.title from variant v where v.id = "return_request_line"."exchange_variant_id") from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = $1 order by "return_request_line"."id" asc"#,
        &[&id],
    )
    .await?
    .iter()
    .map(|r| SwapLine {
        order_line: r.get(1),
        wanted: r.get(5),
        quantity: r.get(2),
        v: V::obj()
            .set("returnLineId", cell(r, 0))
            .set("orderLineId", cell(r, 1))
            .set("quantity", cell(r, 2))
            .set("title", cell(r, 3))
            .set("from", cell(r, 4))
            .set("wantedId", cell(r, 5))
            .set("wanted", cell(r, 6))
            .build(),
    })
    .collect())
}

/// `swapChoices(ctx, orderId).get(lineId)`: the product's variants at the current one's price,
/// None when the line is not offered (a gift card, a product not active, nothing to swap to).
/// Each line's entry depends on that line alone, so only the one asked for is worked out.
async fn swap_choice(ctx: &Ctx<'_>, order: Uuid, line: Uuid) -> R<Option<V>> {
    let lines = query_c(
        ctx,
        r#"select "order_line"."id", "order_line"."variant_id", "variant"."product_id", "variant"."price_paise" from "order_line" inner join "variant" on "variant"."id" = "order_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false and "product"."status" = 'active')"#,
        &[&order],
    )
    .await?;
    let Some(l) = lines.iter().find(|r| r.get::<_, Uuid>(0) == line) else { return Ok(None) };
    let own_variant: Uuid = l.get(1);
    let product: Uuid = l.get(2);
    let own_price: Option<i32> = l.get(3);
    let variants = query_c(
        ctx,
        r#"select "id", "title", "price_paise", "track_inventory", coalesce((select sum(l.on_hand - l.reserved) from "inventory_level" l where l.variant_id = "variant"."id"), 0)::int from "variant" where ("variant"."product_id" = $1 and "variant"."archived_at" is null) order by "variant"."position" asc"#,
        &[&product],
    )
    .await?;
    let options = query_c(ctx, r#"select "id", "name" from "product_option" where "product_option"."product_id" = $1 order by "product_option"."position" asc"#, &[&product]).await?;
    let values = query_c(
        ctx,
        r#"select "variant_option_value"."variant_id", "product_option_value"."option_id", "product_option_value"."value" from "variant_option_value" inner join "product_option_value" on "product_option_value"."id" = "variant_option_value"."option_value_id" inner join "variant" on "variant"."id" = "variant_option_value"."variant_id" where "variant"."product_id" = $1"#,
        &[&product],
    )
    .await?;
    let mut list: Vec<(bool, V)> = vec![];
    for v in &variants {
        let id: Uuid = v.get(0);
        let price: Option<i32> = v.get(2);
        if !(id == own_variant || (price.is_some() && price == own_price)) {
            continue;
        }
        let title: String = v.get(1);
        let free: Option<i64> = if v.get::<_, bool>(3) { Some(i64::from(v.get::<_, i32>(4)).max(0)) } else { None };
        let named: Vec<String> = options
            .iter()
            .map(|o| {
                let oid: Uuid = o.get(0);
                values.iter().find(|x| x.get::<_, Uuid>(0) == id && x.get::<_, Uuid>(1) == oid).map(|x| x.get::<_, String>(2)).unwrap_or_default()
            })
            .collect();
        let shown = if named.iter().any(|n| !n.is_empty()) { named } else { vec![title.clone()] };
        let current = id == own_variant;
        list.push((
            current,
            V::obj()
                .set("variantId", id.to_string())
                .set("title", title)
                .set("values", V::A(shown.into_iter().map(V::S).collect()))
                .set("free", free)
                .set("soldOut", free == Some(0))
                .set("current", current)
                .build(),
        ));
    }
    if !list.iter().any(|(c, _)| !c) {
        return Ok(None);
    }
    Ok(Some(
        V::obj()
            .set("lineId", line.to_string())
            .set("options", V::A(options.iter().map(|o| V::S(o.get(1))).collect()))
            .set("variants", V::A(list.into_iter().map(|(_, v)| v).collect()))
            .build(),
    ))
}

/// `exchangeSide`.
async fn exchange_side(ctx: &Ctx<'_>, r: &Ret) -> R<V> {
    let lines = swap_lines(ctx, r.id).await?;
    let first = lines.first();
    let wanted = first.and_then(|l| l.wanted);
    let open = r.preferred.as_deref() == Some("exchange") && (r.status == "requested" || (r.status == "received" && r.exchange_order.is_none()));
    let choices = match first {
        Some(l) => swap_choice(ctx, r.order_id, l.order_line).await?,
        None => None,
    };
    let expected = match wanted {
        Some(w) => super::aftercare_rs::expected_on(ctx, w).await?,
        None => None,
    };
    let available = match wanted {
        Some(w) if open && !holds(&r.held) => Some(can_send_now(ctx, r.id, w, first.map_or(1, |l| i64::from(l.quantity))).await?),
        _ => None,
    };
    Ok(V::obj()
        .set("lines", V::A(lines.into_iter().map(|l| l.v).collect()))
        .set("choices", choices)
        .set("soldOut", available == Some(false))
        .set("expectedOn", expected)
        .build())
}

/// `claimsWithSerial`: up to 3 other claims naming the same serial number.
async fn claims_with_serial(ctx: &Ctx<'_>, r: &Ret) -> R<V> {
    let serial = r.serial.as_deref().map(|s| super::mo_values::js_trim(s).to_string()).unwrap_or_default();
    if serial.is_empty() {
        return Ok(V::A(vec![]));
    }
    if !serial.is_ascii() {
        return Err(back("claimsWithSerial: a serial with non-ASCII characters (JS toLowerCase)"));
    }
    let serial = serial.to_ascii_lowercase();
    let rows = query_c(
        ctx,
        r#"select "id", "number" from "return_request" where ("return_request"."store_id" = $1 and "return_request"."kind" = 'warranty' and "return_request"."id" <> $2 and lower(trim("return_request"."serial_number")) = $3) order by "return_request"."number" desc limit 3"#,
        &[&ctx.scope.member.store_id, &r.id, &serial],
    )
    .await?;
    Ok(V::A(rows.iter().map(|x| V::obj().set("id", cell(x, 0)).set("label", label(x.get(1))).build()).collect()))
}

/// `brandClaimView`: the brand claim row, and the two orders whose one profit holds its credit.
async fn brand_claim_view(ctx: &Ctx<'_>, r: &Ret) -> R<V> {
    let cols = returning_list(ctx, "brand_claim").await?;
    let Some(claim) = query_opt_c(
        ctx,
        // rust-api-ok: the column list comes from the table itself
        &format!(r#"select {cols} from "brand_claim" where ("brand_claim"."return_request_id" = $1 and "brand_claim"."store_id" = $2)"#),
        &[&r.id, &ctx.scope.member.store_id],
    )
    .await?
    else {
        return Ok(V::Null);
    };
    // `replacementBefore(exchangeOrderId)`: only a saved link carries a credit.
    let saved = match r.exchange_order {
        Some(o) => query_opt_c(ctx, r#"select "order_id", "replaces_order_id", "supplier_credit_paise" from "order_replacement" where "order_replacement"."order_id" = $1"#, &[&o]).await?,
        None => None,
    };
    let numbers: Vec<V> = match saved.filter(|l| l.get::<_, Option<i32>>(2).is_some()) {
        Some(l) => {
            let pair = vec![l.get::<_, Uuid>(0), l.get::<_, Uuid>(1)];
            query_c(ctx, r#"select "number" from "order" where "order"."id" = any($1) order by "order"."number" asc"#, &[&pair]).await?.iter().map(|x| cell(x, 0)).collect()
        }
        None => vec![],
    };
    let mut v = row_v(&claim);
    if let V::O(f) = &mut v {
        super::put(f, "profitOrders", V::A(numbers));
    }
    Ok(v)
}

/// `claimItemCost`: the faulty item's cost at the sale, else its cost now.
async fn claim_item_cost(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let row = query_opt_c(
        ctx,
        r#"select "order_line"."cost_at_sale_paise", "variant"."cost_paise" from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" where "return_request_line"."return_request_id" = $1 limit 1"#,
        &[&id],
    )
    .await?;
    Ok(match row {
        None => V::Null,
        Some(r) => match cell(&r, 0) {
            V::Null => cell(&r, 1),
            v => v,
        },
    })
}

/// `storeBrands`: the shop's vendors, A to Z.
async fn store_brands(ctx: &Ctx<'_>) -> R<V> {
    let rows = query_c(
        ctx,
        r#"select distinct "vendor" from "product" where ("product"."store_id" = $1 and "product"."vendor" is not null and "product"."vendor" <> '') order by "vendor" asc"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    Ok(V::A(rows.iter().filter_map(|r| r.get::<_, Option<String>>(0)).filter(|b| !b.is_empty()).map(V::S).collect()))
}

/// `warrantySide`.
async fn warranty_side(ctx: &Ctx<'_>, r: &Ret) -> R<V> {
    let state = super::kit_batch15::aftercare_claim_order(ctx, In::new(json!({ "orderId": r.order_id.to_string() }))).await?;
    let lines = swap_lines(ctx, r.id).await?;
    let used_on = claims_with_serial(ctx, r).await?;
    let brand = brand_claim_view(ctx, r).await?;
    let cost = claim_item_cost(ctx, r.id).await?;
    let brands = store_brands(ctx).await?;
    let want = lines.first().map(|l| l.order_line.to_string());
    let item = match (field(&state, "lines"), &want) {
        (Some(V::A(ls)), Some(w)) => ls.iter().find(|l| matches!(field(l, "id"), Some(V::S(s)) if s == w)),
        _ => None,
    };
    let Some(item) = item else {
        return Ok(V::obj()
            .set("cover", V::Null)
            .set("free", V::Null)
            .set("canReplace", false)
            .set("usedOn", used_on)
            .set("brand", brand)
            .set("costPaise", cost)
            .set("brands", brands)
            .build());
    };
    let item_id = match field(item, "id") {
        Some(V::S(s)) => Uuid::parse_str(s).map_err(|_| back("warranty line id"))?,
        _ => return Err(back("warranty line id")),
    };
    let choices = swap_choice(ctx, r.order_id, item_id).await?;
    let ends = match field(item, "endsAt") {
        Some(V::Date(d)) => Some(*d),
        Some(V::Null) | None => None,
        Some(_) => return Err(back("warranty endsAt")),
    };
    let covered = ends.is_some_and(|e| r.requested_at.timestamp_millis() <= e.timestamp_millis());
    let get = |v: &V, k: &str| field(v, k).cloned().unwrap_or(V::Null);
    let cover = V::obj()
        .set("startsAt", get(&state, "startsAt"))
        .set("startFrom", get(&state, "startFrom"))
        .set("endsAt", get(item, "endsAt"))
        .set("covered", covered)
        .set("term", get(item, "term"))
        .set("termFrom", get(item, "termFrom"))
        .set("brand", get(item, "brand"))
        .build();
    let free = choices
        .as_ref()
        .and_then(|c| match field(c, "variants") {
            Some(V::A(vs)) => vs.iter().find(|v| matches!(field(v, "current"), Some(V::Bool(true)))).map(|v| get(v, "free")),
            _ => None,
        })
        .unwrap_or(V::Null);
    let variant = match field(item, "variantId") {
        Some(V::S(s)) => Uuid::parse_str(s).map_err(|_| back("warranty line variant"))?,
        _ => return Err(back("warranty line variant")),
    };
    let can_replace = can_send_now(ctx, r.id, variant, 1).await?;
    Ok(V::obj()
        .set("cover", cover)
        .set("free", free)
        .set("canReplace", can_replace)
        .set("usedOn", used_on)
        .set("brand", brand)
        .set("costPaise", cost)
        .set("brands", brands)
        .build())
}

/// `claimGuardView`: blocked from claims, and the claims and returns of the last 12 months.
async fn claim_guard_view(ctx: &Ctx<'_>, customer: Uuid) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let block = query_opt_c(ctx, r#"select "claims_blocked_at", "claims_blocked_by" from "customer" where ("customer"."store_id" = $1 and "customer"."id" = $2)"#, &[&sid, &customer])
        .await?
        .and_then(|r| r.get::<_, Option<DateTime<Utc>>>(0).map(|at| V::obj().set("at", at).set("by", r.get::<_, Option<String>>(1)).build()))
        .unwrap_or(V::Null);
    let risk = query_opt_c(
        ctx,
        r#"select count(*) filter (where "return_request"."kind" = 'warranty')::int, count(*) filter (where "return_request"."kind" in ('return', 'exchange'))::int from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" where ("return_request"."store_id" = $1 and "order"."customer_id" = any($2) and "return_request"."status" <> 'cancelled' and "return_request"."requested_at" >= $3::timestamptz - make_interval(months => 12)) group by "order"."customer_id""#,
        &[&sid, &vec![customer], &super::kit_batch_b::ms(Utc::now())],
    )
    .await?
    .map(|r| {
        let (claims, returns) = (i64::from(r.get::<_, i32>(0)), i64::from(r.get::<_, i32>(1)));
        V::obj().set("claims", claims).set("returns", returns).set("risky", claims >= 2 || returns >= 2).build()
    })
    .unwrap_or(V::Null);
    Ok(V::obj().set("customerId", customer.to_string()).set("block", block).set("risk", risk).build())
}

/// `aftercare.get` (`aftercareDetail`): null for an unknown id, an order gone, or a plain return / RTO.
async fn get(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = uuid_of(object(&i)?, "id")?;
    let Some(r) = ret(ctx, id).await? else { return Ok(V::Null) };
    let o = query_opt_c(
        ctx,
        r#"select "order"."id", "order"."number", "order"."placed_at", "order"."imported_from", "order"."customer_id", "customer"."name", "order"."email", "order"."phone" from "order" left join "customer" on "customer"."id" = "order"."customer_id" where "order"."id" = $1"#,
        &[&r.order_id],
    )
    .await?;
    // `getReturn` is null when the order is gone.
    let Some(o) = o else { return Ok(V::Null) };
    if r.kind != "exchange" && r.kind != "warranty" {
        return Ok(V::Null);
    }
    let customer: Option<Uuid> = o.get(4);
    let order = V::obj()
        .set("id", cell(&o, 0))
        .set("number", cell(&o, 1))
        .set("placedAt", cell(&o, 2))
        .set("importedFrom", cell(&o, 3))
        .set("customerId", cell(&o, 4))
        .set("name", cell(&o, 5))
        .set("email", cell(&o, 6))
        .set("phone", cell(&o, 7))
        .build();
    let new_order = live_new_order(ctx, r.exchange_order).await?;
    let exchange = if r.kind == "exchange" { exchange_side(ctx, &r).await? } else { V::Null };
    let warranty = if r.kind == "warranty" { warranty_side(ctx, &r).await? } else { V::Null };
    let policy = super::kit_batch_b::return_policy(ctx).await?;
    let gst = super::kit_writes_money19::replacement_gst_pair(ctx, new_order.as_ref().map(|n| n.0), r.order_id).await?;
    let guard = match customer {
        Some(c) if r.kind == "warranty" => claim_guard_view(ctx, c).await?,
        _ => V::Null,
    };
    let held = matches!(&r.held, Some(Value::Array(a)) if !a.is_empty());
    Ok(V::obj()
        .set("id", r.id.to_string())
        .set("kind", r.kind.clone())
        .set("order", order)
        .set("newOrder", new_order.map_or(V::Null, |n| n.2))
        .set("feeDue", fee_due(r.fee, r.fee_paid))
        .set("held", held)
        .set("rules", V::J(policy.get("exchange").cloned().unwrap_or(Value::Null)))
        .set("exchange", exchange)
        .set("warranty", warranty)
        .set("gst", gst)
        .set("guard", guard)
        .build())
}

// ---- aftercare.sendNewItem -----------------------------------------------------------------------

/// `WAIT[sendWhen]`.
fn wait_words(send_when: &str) -> &'static str {
    match send_when {
        "arrives" => "Mark the old item received first. Your rules send the new one after it arrives.",
        "picked_up" => "Your rules send the new item after the courier has picked the old one up.",
        _ => "Approve the exchange first.",
    }
}

/// `assertMaySend`: whether the shop's rules let the new item go out at `status`.
fn may_send(r: &Ret, status: &str, send_when: Option<&str>) -> R<()> {
    if r.kind == "warranty" {
        if status != "received" {
            return Err(bad("Mark the item received and test it first."));
        }
        if r.test_result.as_deref().is_none_or(str::is_empty) {
            return Err(bad("Save the test result first."));
        }
    } else if r.kind == "exchange" {
        if r.preferred.as_deref() != Some("exchange") {
            return Err(bad("The customer is not getting a new item."));
        }
        let send_when = send_when.ok_or_else(|| back("return policy: exchange.sendWhen"))?;
        let from = match send_when {
            "arrives" => 0,
            "picked_up" => 1,
            "straight_away" => 2,
            _ => return Err(back("return policy: an unknown exchange.sendWhen")),
        };
        let allowed = &["received", "in_transit", "approved"][..=from];
        if !allowed.contains(&status) {
            return Err(bad(wait_words(send_when)));
        }
    } else {
        return Err(bad("Only an exchange or a warranty claim sends a new item this way."));
    }
    if fee_due(r.fee, r.fee_paid) {
        return Err(bad("The customer has not paid the fee yet. Mark it as paid or remove it."));
    }
    Ok(())
}

fn send_out(order: Uuid, number: i32, created: bool) -> V {
    V::obj().set("orderId", order.to_string()).set("orderNumber", number).set("created", created).build()
}

/// `linkReplacementUnits(ctx, newOrderId)`: each replaced unit still waiting points at a unit
/// packed in the new order, the same variant first, then the same product.
pub(super) async fn link_replacement_units(ctx: &Ctx<'_>, new_order: Uuid) -> R<()> {
    let Some(link) = super::kit_writes_orders5::link_before(ctx, new_order).await? else { return Ok(()) };
    let sid = ctx.scope.member.store_id;
    let request: Option<Uuid> = query_opt_c(ctx, r#"select "id" from "return_request" where "return_request"."exchange_order_id" = $1 limit 1"#, &[&new_order]).await?.map(|r| r.get(0));
    let waiting = match request {
        Some(req) => {
            query_c(
                ctx,
                r#"select "id", "variant_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."order_id" = $2 and "serial_unit"."status" = 'replaced' and "serial_unit"."replaced_by_id" is null and "serial_unit"."return_request_id" = $3) order by "serial_unit"."id" for update"#,
                &[&sid, &link.replaces, &req],
            )
            .await?
        }
        None => {
            query_c(
                ctx,
                r#"select "id", "variant_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."order_id" = $2 and "serial_unit"."status" = 'replaced' and "serial_unit"."replaced_by_id" is null and not exists (select 1 from return_request rr where rr.id = "serial_unit"."return_request_id" and rr.exchange_order_id <> $3)) order by "serial_unit"."id" for update"#,
                &[&sid, &link.replaces, &new_order],
            )
            .await?
        }
    };
    if waiting.is_empty() {
        return Ok(());
    }
    let sent = query_c(
        ctx,
        r#"select "id", "variant_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."order_id" = $2 and "serial_unit"."status" <> 'in_stock' and not exists (select 1 from serial_unit o where o.replaced_by_id = "serial_unit"."id")) order by "serial_unit"."sold_at" asc, "serial_unit"."id" asc"#,
        &[&sid, &new_order],
    )
    .await?;
    let pair = |r: &tokio_postgres::Row| (r.get::<_, Uuid>(0), r.get::<_, Uuid>(1));
    let waiting: Vec<(Uuid, Uuid)> = waiting.iter().map(pair).collect();
    let mut free: Vec<(Uuid, Uuid)> = sent.iter().map(pair).collect();
    let mut variants: Vec<Uuid> = waiting.iter().chain(free.iter()).map(|u| u.1).collect();
    variants.sort();
    variants.dedup();
    let products: Vec<(Uuid, Uuid)> = query_c(ctx, r#"select "id", "product_id" from "variant" where "variant"."id" = any($1)"#, &[&variants]).await?.iter().map(pair).collect();
    let product_of = |v: Uuid| products.iter().find(|p| p.0 == v).map(|p| p.1);
    for (old, old_variant) in waiting {
        let at = free.iter().position(|u| u.1 == old_variant).or_else(|| free.iter().position(|u| product_of(u.1) == product_of(old_variant)));
        let Some(at) = at else { continue };
        let unit = free.remove(at);
        exec_c(ctx, r#"update "serial_unit" set "replaced_by_id" = $1, "updated_at" = $2 where "serial_unit"."id" = $3"#, &[&unit.0, &now(), &old]).await?;
    }
    Ok(())
}

/// `noteReplacedByReturn`: the return's units (sold or back with the shop) are replaced.
async fn note_replaced_by_return(ctx: &Ctx<'_>, r: &ReturnRow, new_order: Uuid, by: &str) -> R<()> {
    let units = super::kit_writes_orders2::identify(ctx, r, &["sold", "returned"], &[]).await?;
    if !units.is_empty() {
        let ids: Vec<Uuid> = units.iter().map(|u| u.id).collect();
        exec_c(ctx, r#"update "serial_unit" set "status" = 'replaced', "return_request_id" = $1, "updated_at" = $2 where "serial_unit"."id" = any($3)"#, &[&r.id, &now(), &ids]).await?;
        let at = now();
        for u in &ids {
            super::kit_writes_orders2::unit_event(ctx, *u, "replaced", Some(new_order), Some(r.id), Some(by), at).await?;
        }
    }
    link_replacement_units(ctx, new_order).await
}

/// `aftercare.sendNewItem`: the free order for the new item, linked to the old order.
async fn send_new_item(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = uuid_of(object(&i)?, "id")?;
    // `can(ORDERS_WRITE, () => [DRAFTS_WRITE])`.
    super::kit_writes_money16::also_needs(ctx, "drafts.write")?;
    let by = ctx.session.email.clone();
    let locked = lock_return(ctx, id).await?;
    let r = ret(ctx, id).await?.ok_or_else(|| bad("Return not found"))?;
    if let Some((order, number, _)) = live_new_order(ctx, r.exchange_order).await? {
        let out = send_out(order, number, false);
        record_change(ctx, "aftercare.sendNewItem", &i, &out).await;
        return Ok(out);
    }
    // Its order was cancelled: the request is open again for a new one.
    let again = r.status == "resolved" && r.resolution.as_deref() == Some("exchange") && r.received_at.is_some();
    let policy = super::kit_batch_b::return_policy(ctx).await?;
    let send_when = policy.get("exchange").and_then(|e| e.get("sendWhen")).and_then(Value::as_str);
    may_send(&r, if again { "received" } else { r.status.as_str() }, send_when)?;
    let Some(o) = query_opt_c(ctx, r#"select "customer_id", "email", "phone", "shipping_address_id", "number", "is_test" from "order" where "order"."id" = $1"#, &[&r.order_id]).await? else {
        return Err(bad("Order not found"));
    };
    let customer: Option<Uuid> = o.get(0);
    let ship_id: Option<Uuid> = o.get(3);
    let number: i32 = o.get(4);
    let is_test: bool = o.get(5);
    let to = match r.address_id.or(ship_id) {
        Some(a) => query_opt_c(ctx, r#"select "name", "line1", "line2", "city", "state_code", "pincode", "phone", "country" from "address" where "address"."id" = $1"#, &[&a]).await?,
        None => None,
    };
    let Some(to) = to else { return Err(bad("This order has no address to send to.")) };
    // `newItems`: the variant asked for, else (a claim) the same item again, at ₹0.
    let items: Vec<Value> = query_c(
        ctx,
        r#"select coalesce("return_request_line"."exchange_variant_id", "order_line"."variant_id"), "return_request_line"."quantity" from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = $1"#,
        &[&id],
    )
    .await?
    .iter()
    .map(|l| json!({ "variantId": l.get::<_, Option<Uuid>>(0).map(|v| v.to_string()), "quantity": l.get::<_, i32>(1), "unitPricePaise": 0 }))
    .collect();
    if items.is_empty() {
        return Err(back("sendNewItem: a return with no line (TS: DraftEmpty)"));
    }
    let what = if r.kind == "warranty" { "Free replacement for warranty claim" } else { "Exchange" };
    let draft_in = json!({
        "customerId": customer.map(|c| c.to_string()),
        "email": o.get::<_, Option<String>>(1),
        "phone": o.get::<_, Option<String>>(2),
        "shipping": {
            "name": to.get::<_, Option<String>>(0),
            "line1": to.get::<_, Option<String>>(1),
            "line2": to.get::<_, Option<String>>(2),
            "city": to.get::<_, Option<String>>(3),
            "stateCode": to.get::<_, Option<String>>(4),
            "pincode": to.get::<_, Option<String>>(5),
            "phone": to.get::<_, Option<String>>(6),
            "countryCode": to.get::<_, Option<String>>(7),
        },
        "lines": items,
        "discountPaise": 0,
        "shippingPaise": 0,
        "paymentMethod": "manual",
        "note": format!("{what} {} of order #{number}", label(r.number)),
    });
    let draft = super::kit_writes_orders8::draft_of(&draft_in)?;
    // `linkOrders` reads: the brand's credit when approved, the day the old item came back.
    let claim = query_opt_c(ctx, r#"select "status", "credit_paise" from "brand_claim" where "brand_claim"."return_request_id" = $1"#, &[&r.id]).await?;
    let credit: Option<i64> = claim.filter(|c| c.get::<_, String>(0) == "approved").and_then(|c| c.get::<_, Option<i32>>(1)).map(i64::from);
    if credit.is_some_and(|c| !(0..=1_000_000_000).contains(&c)) {
        return Err(back("sendNewItem: a brand credit MarkReplacementSchema refuses (TS throws the ZodError)"));
    }
    let received = r.received_at.map(|d| d.format("%Y-%m-%d").to_string());
    if locked.serial_number.as_deref().is_some_and(|s| !s.is_ascii()) {
        return Err(back("sendNewItem: a claim serial with non-ASCII characters"));
    }

    // ---- writes ----
    super::aftercare_rs::release_hold(ctx, id).await?;
    let (draft_id, _) = super::kit_writes_orders8::create_draft(ctx, &draft).await?;
    // Nothing is paid on it, so it is settled already: no "order paid" event, message or app job.
    exec_c(ctx, r#"update "order" set "checkout_paid_at" = $1, "is_test" = $2 where ("order"."id" = $3 and "order"."store_id" = $4)"#, &[&now(), &is_test, &draft_id, &ctx.scope.member.store_id]).await?;
    // Saved first: placing the draft reads it to tell the customer the new item is on its way.
    exec_c(ctx, r#"update "return_request" set "exchange_order_id" = $1, "updated_at" = $2 where "return_request"."id" = $3"#, &[&draft_id, &now(), &id]).await?;
    // `convertDraft`: locked, still a draft of this store with lines and an address.
    let d = query_opt_c(ctx, r#"select "status", "store_id", "shipping_address_id" from "order" where "order"."id" = $1 for update"#, &[&draft_id]).await?;
    let ok = d.as_ref().is_some_and(|d| d.get::<_, String>(0) == "draft" && d.get::<_, Uuid>(1) == ctx.scope.member.store_id && d.get::<_, Option<Uuid>>(2).is_some());
    if !ok {
        return Err(back("sendNewItem: the new draft changed before it was placed"));
    }
    super::kit_writes_money22::place_draft_as(ctx, &json!({}), draft_id, false, super::kit_writes_money22::Caller::SendNewItem).await?;
    let placed: i32 = query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&draft_id]).await?.map(|r| r.get(0)).ok_or_else(|| bad("The new order could not be made."))?;
    // `linkOrders`: an old order is replaced once by a saved link; a refusal keeps the request's own.
    let reason = format!("{} {}", if r.kind == "warranty" { "Warranty claim" } else { "Exchange" }, label(r.number));
    let state = if received.is_some() { "received" } else { "waiting" };
    if super::kit_writes_orders5::mark_replacement_core(ctx, draft_id, r.order_id, Some(reason), credit, state, received.clone(), &by).await?.is_err() {
        exec_c(ctx, r#"update "order" set "carried_over_paise" = 0 where "order"."id" = $1"#, &[&draft_id]).await?;
    }
    note_replaced_by_return(ctx, &locked, draft_id, &by).await?;
    if r.received_at.is_some() {
        let at = now();
        exec_c(
            ctx,
            r#"update "return_request" set "status" = 'resolved', "resolution" = 'exchange', "resolved_at" = $1, "updated_at" = $1 where "return_request"."id" = $2"#,
            &[&at, &id],
        )
        .await?;
    }
    let out = send_out(draft_id, placed, true);
    record_change(ctx, "aftercare.sendNewItem", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ret_of(kind: &str, status: &str) -> Ret {
        Ret {
            id: Uuid::nil(),
            order_id: Uuid::nil(),
            kind: kind.into(),
            status: status.into(),
            resolution: None,
            preferred: Some("exchange".into()),
            exchange_order: None,
            held: None,
            requested_at: Utc::now(),
            received_at: None,
            fee: None,
            fee_paid: None,
            test_result: None,
            address_id: None,
            serial: None,
            number: 7,
        }
    }

    fn msg(r: R<()>) -> String {
        match r {
            Ok(()) => "ok".into(),
            Err(crate::rpc::Out::Err(e)) => e.message.clone(),
            Err(_) => "back".into(),
        }
    }

    #[test]
    fn may_send_follows_the_rules() {
        let mut w = ret_of("warranty", "approved");
        assert_eq!(msg(may_send(&w, "approved", None)), "Mark the item received and test it first.");
        assert_eq!(msg(may_send(&w, "received", None)), "Save the test result first.");
        w.test_result = Some("faulty".into());
        assert_eq!(msg(may_send(&w, "received", None)), "ok");
        w.fee = Some(5000);
        assert_eq!(msg(may_send(&w, "received", None)), "The customer has not paid the fee yet. Mark it as paid or remove it.");
        let e = ret_of("exchange", "approved");
        assert_eq!(msg(may_send(&e, "approved", Some("arrives"))), wait_words("arrives"));
        assert_eq!(msg(may_send(&e, "received", Some("arrives"))), "ok");
        assert_eq!(msg(may_send(&e, "approved", Some("picked_up"))), wait_words("picked_up"));
        assert_eq!(msg(may_send(&e, "in_transit", Some("picked_up"))), "ok");
        assert_eq!(msg(may_send(&e, "approved", Some("straight_away"))), "ok");
        assert_eq!(msg(may_send(&e, "requested", Some("straight_away"))), "Approve the exchange first.");
        assert_eq!(msg(may_send(&e, "received", Some("soon"))), "back");
        let mut n = ret_of("exchange", "received");
        n.preferred = Some("refund".into());
        assert_eq!(msg(may_send(&n, "received", Some("arrives"))), "The customer is not getting a new item.");
        assert_eq!(msg(may_send(&ret_of("return", "received"), "received", None)), "Only an exchange or a warranty claim sends a new item this way.");
    }

    #[test]
    fn small_helpers() {
        assert!(fee_due(Some(1), None));
        assert!(!fee_due(Some(0), None));
        assert!(!fee_due(Some(1), Some(Utc::now())));
        assert!(!holds(&None) && !holds(&Some(Value::Null)) && holds(&Some(json!([]))));
        assert_eq!(label(12), "R-12");
        let out = send_out(Uuid::nil(), 1042, true);
        assert!(matches!(field(&out, "orderNumber"), Some(V::I(1042))));
        assert!(matches!(field(&out, "created"), Some(V::Bool(true))));
    }

    #[test]
    fn routes() {
        assert_eq!(ROUTES[0].0, "aftercare.get");
        assert_eq!(ROUTES[0].1.required, Some("orders.read"));
        assert!(!ROUTES[0].1.write);
        assert_eq!(ROUTES[1].0, "aftercare.sendNewItem");
        assert_eq!(ROUTES[1].1.required, Some("orders.write"));
        assert!(ROUTES[1].1.write);
    }
}
