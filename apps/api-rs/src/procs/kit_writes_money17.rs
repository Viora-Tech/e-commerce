//! Money round 17 (26 Dec, unswept): `orders.draftMarket`, `orders.takeOverCheckoutDraft`,
//! `orders.reserveDraft` (no stock to route), `orders.fulfil` (through orders7's packing),
//! `returns.exchange` and the refusals of `returns.reship`.
//!
//! Sources: routers/order-drafts.ts (`draftMarket`), services/draft-abroad.service.ts
//! (`storeDraftMarket`), core order/draft-market.ts (`draftMarket`, `storeMarkets`,
//! `unsoldVariants`), markets/client.ts (`marketForCountry`), markets/rates.ts
//! (`storeMarketPricing`, `latestRupeeRates`), markets/presentment.ts (`marketPricing`),
//! markets/catalog-rules.ts (`withCatalogPricing`, `combineAdjustments`),
//! markets/catalog-storefront.ts (`storeMarketCatalogs`, `unsoldInMarket`), markets/catalogs.ts
//! (`chosenProducts`), shipping/rates-service.ts (`sellingCountries`), checkout/address-abroad.ts
//! (`isAbroad`).
//!
//! `draftMarket` is not in TS's read list (READ_PREFIXES / READ_NAMES), so every call writes a
//! `store_activity` row; Rust answers it as a write with the same row, as `purchaseOrders.soldLines`.
//!
//! Hands back: a country code that is not ASCII (JS `toUpperCase` of other letters).

use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_money16::{also_needs, assert_resolvable, guard_hold, refusal, returns_err};
use super::kit_writes_orders1::{lock_return, return_row};
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;
use uuid::Uuid;

const HOME: &str = "IN";
const CUSTOM_ITEM_HANDLE: &str = "__custom-item";

pub(super) struct Market {
    pub id: Uuid,
    pub name: String,
    pub handle: String,
    pub currency: String,
    pub is_primary: bool,
    pub enabled: bool,
    pub countries: Vec<String>,
}

/// `storeMarkets`: the primary first, then A–Z, with their countries.
pub(super) async fn store_markets(ctx: &Ctx<'_>) -> R<Vec<Market>> {
    let rows = query_c(
        ctx,
        r#"select "id", "name", "handle", "currency", "is_primary", "enabled" from "market" order by "market"."is_primary" desc, "market"."name" asc, "market"."id" asc"#,
        &[],
    )
    .await?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let regions = query_c(ctx, r#"select "market_id", "country_code" from "market_region""#, &[]).await?;
    Ok(rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            Market {
                id,
                name: r.get(1),
                handle: r.get(2),
                currency: r.get(3),
                is_primary: r.get(4),
                enabled: r.get(5),
                countries: regions.iter().filter(|g| g.get::<_, Uuid>(0) == id).map(|g| g.get::<_, String>(1)).collect(),
            }
        })
        .collect())
}

/// `checkoutCountry(c) !== 'IN'`.
fn is_abroad(c: &str) -> bool {
    let code = c.trim().to_ascii_uppercase();
    let ok = code.len() == 2 && code.bytes().all(|b| b.is_ascii_uppercase());
    ok && code != HOME
}

/// JS `Number(text)` of a Postgres numeric's text.
fn num(text: &str) -> f64 {
    text.trim().parse::<f64>().unwrap_or(f64::NAN)
}

/// `storeMarketPricing(tx).get(market) ?? null`, as the JSON TS answers.
async fn market_pricing(ctx: &Ctx<'_>, market: Uuid) -> R<V> {
    let Some(m) = query_c(
        ctx,
        r#"select "currency", "manual_rate"::text, "price_adjustment_bp", "rounding" from "market" where "market"."id" = $1"#,
        &[&market],
    )
    .await?
    .into_iter()
    .next() else {
        return Ok(V::Null);
    };
    let currency: String = m.get(0);
    let manual: Option<f64> = m.get::<_, Option<String>>(1).map(|t| num(&t));
    let bp = i64::from(m.get::<_, i32>(2));
    let rounding: String = m.get(3);
    // `latestRupeeRates` is asked only for markets without a manual rate, never for INR.
    let reference: Option<f64> = if manual.is_none() && currency != "INR" {
        query_c(
            ctx,
            r#"select distinct on ("exchange_rate"."quote") "rate"::text from "exchange_rate" where ("exchange_rate"."base" = 'INR' and "exchange_rate"."quote" = $1) order by "exchange_rate"."quote", "exchange_rate"."as_of" desc"#,
            &[&currency],
        )
        .await?
        .first()
        .map(|r| num(&r.get::<_, String>(0)))
    } else {
        None
    };
    let rate = if currency == "INR" {
        Some(1.0)
    } else if let Some(x) = manual.filter(|x| *x > 0.0) {
        Some(x)
    } else {
        reference
    };
    let Some(rate) = rate.filter(|r| *r > 0.0) else { return Ok(V::Null) };
    let base = || V::obj().set("currency", currency.clone()).set("rate", V::F(rate));
    if currency == "INR" {
        return Ok(base().set("adjustmentBp", bp).set("rounding", rounding.clone()).build());
    }
    // `storeMarketCatalogs`: the market's active catalog, its prices in the market's currency.
    let cat = query_c(
        ctx,
        r#"select "catalog"."id", "catalog"."price_adjustment_bp", "catalog"."include_compare_at" from "market" inner join "catalog" on "catalog"."id" = "market"."catalog_id" where ("catalog"."status" = 'active' and "market"."id" = $1)"#,
        &[&market],
    )
    .await?;
    let Some(c) = cat.first() else {
        return Ok(base().set("adjustmentBp", bp).set("rounding", rounding).build());
    };
    let (cid, cat_bp, include): (Uuid, i32, bool) = (c.get(0), c.get(1), c.get(2));
    let prices = query_c(
        ctx,
        r#"select "variant_id", "amount_minor"::int8, "compare_at_minor"::int8 from "catalog_price" where ("catalog_price"."catalog_id" = $1 and "catalog_price"."currency" = $2)"#,
        &[&cid, &currency],
    )
    .await?;
    // Object.fromEntries: a later row for the same variant keeps the first key's place.
    let mut fixed: Vec<(String, V)> = Vec::new();
    let mut compare: Vec<(String, V)> = Vec::new();
    let put = |list: &mut Vec<(String, V)>, k: String, v: i64| match list.iter_mut().find(|(x, _)| *x == k) {
        Some(slot) => slot.1 = V::I(v),
        None => list.push((k, V::I(v))),
    };
    for p in &prices {
        let vid: Uuid = p.get(0);
        put(&mut fixed, vid.to_string(), p.get::<_, i64>(1));
        if let Some(cmp) = p.get::<_, Option<i64>>(2) {
            put(&mut compare, vid.to_string(), cmp);
        }
    }
    let hide = !include;
    if cat_bp == 0 && fixed.is_empty() && !hide {
        return Ok(base().set("adjustmentBp", bp).set("rounding", rounding).build());
    }
    let combined = bp as f64 + f64::from(cat_bp) + (bp as f64 * f64::from(cat_bp)) / 10_000.0;
    let mut o = base().set("adjustmentBp", V::F(combined)).set("rounding", rounding);
    if !fixed.is_empty() {
        o = o.set("fixedMinor", V::O(fixed));
    }
    if !compare.is_empty() {
        o = o.set("compareAtFixedMinor", V::O(compare));
    }
    if hide {
        o = o.set("hideCompareAt", true);
    }
    Ok(o.build())
}

/// `unsoldVariants`: the variants whose product the market's active "chosen" catalog leaves out.
pub(super) async fn unsold_variants(ctx: &Ctx<'_>, market: Uuid, variant_ids: &[Uuid]) -> R<Vec<String>> {
    let mut ids: Vec<Uuid> = Vec::new();
    for v in variant_ids {
        if !ids.contains(v) {
            ids.push(*v);
        }
    }
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let rows = query_c(
        ctx,
        r#"select "variant"."id", "variant"."product_id" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = any($1) and "product"."handle" <> $2)"#,
        &[&ids, &CUSTOM_ITEM_HANDLE],
    )
    .await?;
    let products: Vec<Uuid> = rows.iter().map(|r| r.get(1)).collect();
    if products.is_empty() {
        return Ok(vec![]);
    }
    let cat = query_c(
        ctx,
        r#"select "catalog"."id" from "market" inner join "catalog" on "catalog"."id" = "market"."catalog_id" where ("market"."id" = $1 and "catalog"."status" = 'active' and "catalog"."scope" = 'chosen')"#,
        &[&market],
    )
    .await?;
    let Some(catalog) = cat.first().map(|r| r.get::<_, Uuid>(0)) else { return Ok(vec![]) };
    let mut wanted: Vec<Uuid> = Vec::new();
    for p in &products {
        if !wanted.contains(p) {
            wanted.push(*p);
        }
    }
    let sold: Vec<Uuid> = query_c(
        ctx,
        r#"select "id" from "product" where ("product"."id" = any($1) and "product"."id" in (select cp.product_id from "catalog_product" cp where cp.catalog_id = $2 union select col.product_id from "catalog_collection" cc join "collection_product" col on col.collection_id = cc.collection_id where cc.catalog_id = $2))"#,
        &[&wanted, &catalog],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    let unsold: HashMap<Uuid, ()> = wanted.into_iter().filter(|p| !sold.contains(p)).map(|p| (p, ())).collect();
    Ok(rows.iter().filter(|r| unsold.contains_key(&r.get::<_, Uuid>(1))).map(|r| r.get::<_, Uuid>(0).to_string()).collect())
}

/// `sellingCountries` (India and the enabled markets' countries; None with no markets), sorted.
async fn selling_countries(ctx: &Ctx<'_>) -> R<Vec<String>> {
    let rows = query_c(
        ctx,
        r#"select "market_region"."country_code", "market"."enabled" from "market" left join "market_region" on "market_region"."market_id" = "market"."id""#,
        &[],
    )
    .await?;
    let mut set = vec![HOME.to_string()];
    for r in &rows {
        let (c, on): (Option<String>, bool) = (r.get(0), r.get(1));
        if let Some(c) = c.filter(|c| on && !c.is_empty()) {
            if !set.contains(&c) {
                set.push(c);
            }
        }
    }
    set.sort();
    Ok(set)
}

/// `orders.draftMarket` (`storeDraftMarket`): the market a draft to this country sells under, its
/// display pricing, the lines its catalog leaves out, and the countries the store sells to.
pub async fn orders_draft_market(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m17_draft_market"), &i)?;
    let raw = s_at(&input, "countryCode").unwrap_or_default();
    if !raw.is_ascii() {
        return Err(back("draftMarket: a country code that is not ASCII (JS toUpperCase)"));
    }
    let mut variant_ids: Vec<Uuid> = Vec::new();
    for v in input.get("variantIds").and_then(Value::as_array).cloned().unwrap_or_default() {
        variant_ids.push(uid(v.as_str().unwrap_or_default())?);
    }
    let up = raw.trim().to_ascii_uppercase();
    let country = if up.is_empty() { HOME.to_string() } else { up };
    let markets = store_markets(ctx).await?;
    let found = markets.iter().find(|m| (m.enabled || m.is_primary) && m.countries.contains(&country));
    let countries = V::A(selling_countries(ctx).await?.into_iter().map(V::S).collect());
    let out = match found {
        None => V::obj()
            .set("country", country.clone())
            .set("market", V::Null)
            .set("pricing", V::Null)
            .set("blocked", is_abroad(&country))
            .set("unsoldVariantIds", V::A(vec![]))
            .set("countries", countries)
            .build(),
        Some(m) => {
            let pricing = market_pricing(ctx, m.id).await?;
            let unsold = unsold_variants(ctx, m.id, &variant_ids).await?;
            V::obj()
                .set("country", country.clone())
                .set(
                    "market",
                    V::obj()
                        .set("id", m.id.to_string())
                        .set("name", m.name.clone())
                        .set("handle", m.handle.clone())
                        .set("currency", m.currency.clone())
                        .set("isPrimary", m.is_primary)
                        .build(),
                )
                .set("pricing", pricing)
                .set("blocked", false)
                .set("unsoldVariantIds", V::A(unsold.into_iter().map(V::S).collect()))
                .set("countries", countries)
                .build()
        }
    };
    record_change(ctx, "orders.draftMarket", &i, &out).await;
    Ok(out)
}

// ---- orders.takeOverCheckoutDraft ----------------------------------------------------------------

/// `TAKEN_OVER_ATTEMPT_ERROR` (payments/confirm.ts).
const TAKEN_OVER_ATTEMPT_ERROR: &str = "Stopped: staff took over the checkout to edit it";

/// `CheckoutDraftNotTakeable` as takeOverStoreCheckoutDraft answers it: 404 for not_found, else
/// 409, both with `data.reason`.
fn not_takeable(reason: &str) -> Out {
    let msg = match reason {
        "not_found" => "Draft not found",
        "not_checkout" => "This is no longer an unpaid checkout: it was paid, converted or already taken over",
        "paid" => "A payment was captured on this checkout, so it cannot be edited. Convert it or refund the payment first.",
        "in_progress" => "A payment on this checkout is going through right now. Wait a few minutes and refresh the page.",
        "shopper_paid" => "The shopper says they have paid by UPI or bank transfer. Check your bank and mark it paid instead.",
        _ => "A gift card or store credit is held on this checkout, so it cannot be edited. Convert it to an order instead.",
    };
    let (code, status) = if reason == "not_found" { ("NOT_FOUND", 404) } else { ("CONFLICT", 409) };
    Out::Err(RpcError::new(code, status, msg).with_data(json!({ "reason": reason })))
}

/// `readShopperPaid(checkoutSession) !== null`: a `shopperPaid` object whose `at` is a string.
fn shopper_paid(session: &Option<Value>) -> bool {
    session.as_ref().and_then(|s| s.get("shopperPaid")).filter(|c| c.is_object()).and_then(|c| c.get("at")).is_some_and(Value::is_string)
}

/// `orders.takeOverCheckoutDraft` (`takeOverStoreCheckoutDraft` → `takeOverCheckoutDraft`).
/// Hands back when any try would be asked at its gateway (`gatewayRefusal` calls `fetchStatus`).
pub async fn orders_take_over_checkout_draft(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m17_take_over_checkout_draft"), &i)?;
    let id_s = s_at(&input, "id").unwrap_or_default().to_string();
    let order = uid_at(&input, "id")?;
    let at = now();
    let author = ctx.session.email.clone();
    let Some(o) = query_opt_c(
        ctx,
        r#"select "status", "draft_source", "payment_adjustment_paise", "payment_adjustment_label", "discount_code", "discount_label", "discount_paise", "total_paise" from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?
    else {
        return Err(not_takeable("not_found"));
    };
    let status: String = o.get(0);
    let source: Option<String> = o.get(1);
    if status != "draft" || source.as_deref() != Some("checkout") {
        return Err(not_takeable("not_checkout"));
    }
    // `paymentAttempts` (no gift card or store credit rows), then only the order's own tries.
    let attempts = query_c(
        ctx,
        r#"select "id", "status", "checkout_session" from "payment" where ("payment"."order_id" = $1 and "payment"."provider" not in ('gift_card', 'store_credit') and "payment"."purpose" = 'order') order by "payment"."attempt" desc, "payment"."id" desc"#,
        &[&order],
    )
    .await?;
    let tries: Vec<(Uuid, String, Option<Value>)> = attempts.iter().map(|r| (r.get(0), r.get(1), r.get(2))).collect();
    if tries.iter().any(|t| t.1 == "captured" || t.1 == "refunded") {
        return Err(not_takeable("paid"));
    }
    if tries.iter().any(|t| t.1 == "authorized") {
        return Err(not_takeable("in_progress"));
    }
    let open: Vec<&(Uuid, String, Option<Value>)> = tries.iter().filter(|t| t.1 == "created" || t.1 == "pending").collect();
    if open.iter().any(|t| shopper_paid(&t.2)) {
        return Err(not_takeable("shopper_paid"));
    }
    let split = query_opt_c(
        ctx,
        r#"select "id" from "payment" where ("payment"."order_id" = $1 and "payment"."provider" in ('gift_card', 'store_credit') and "payment"."status" in ('created', 'pending', 'authorized', 'captured')) limit 1"#,
        &[&order],
    )
    .await?;
    if split.is_some() {
        return Err(not_takeable("split_tender"));
    }
    // `gatewayRefusal`: every try the gateway answered is asked about at the gateway.
    if tries.iter().any(|t| matches!(&t.2, Some(v) if !v.is_null()) && t.1 != "refunded" && t.1 != "captured") {
        return Err(back("takeOverCheckoutDraft: a try the gateway would be asked about (fetchStatus)"));
    }
    let stoppable: Vec<Uuid> = tries.iter().filter(|t| ["created", "pending", "failed", "cancelled"].contains(&t.1.as_str())).map(|t| t.0).collect();
    if !stoppable.is_empty() {
        exec_c(
            ctx,
            r#"update "payment" set "status" = 'cancelled', "error" = case when "payment"."error" is null then $1::text else $1::text || ' (was: ' || "payment"."error" || ')' end where "payment"."id" = any($2)"#,
            &[&TAKEN_OVER_ATTEMPT_ERROR, &stoppable],
        )
        .await?;
    }
    // `releaseOrderDiscountUses`: the rows go; counted ones give their use back.
    let uses = query_c(ctx, r#"delete from "discount_usage" where "discount_usage"."order_id" = $1 returning "discount_id", "counted""#, &[&order]).await?;
    for u in &uses {
        if !u.get::<_, bool>(1) {
            continue;
        }
        let d: Uuid = u.get(0);
        exec_c(ctx, r#"update "discount" set "used_count" = greatest("discount"."used_count" - 1, 0) where "discount"."id" = $1"#, &[&d]).await?;
    }
    // `foldPaymentAdjustment`.
    let adj: i32 = o.get(2);
    let adj_label: Option<String> = o.get(3);
    let code: Option<String> = o.get(4);
    let d_label: Option<String> = o.get(5);
    let d_paise: i32 = o.get(6);
    let total: i32 = o.get(7);
    let keeps = adj < 0 && code.as_deref().is_none_or(str::is_empty);
    if adj == 0 {
        exec_c(
            ctx,
            r#"update "order" set "draft_source" = 'staff', "draft_expired_at" = null, "last_activity_at" = $1 where "order"."id" = $2"#,
            &[&at, &order],
        )
        .await?;
    } else if keeps {
        let labels: Vec<String> = [if d_paise > 0 { d_label.clone() } else { None }, adj_label.clone()].into_iter().flatten().filter(|l| !l.is_empty()).collect();
        let label = if labels.is_empty() { None } else { Some(labels.join(" + ")) };
        let discount = d_paise - adj;
        exec_c(
            ctx,
            r#"update "order" set "draft_source" = 'staff', "draft_expired_at" = null, "last_activity_at" = $1, "payment_adjustment_paise" = 0, "payment_adjustment_label" = null, "discount_id" = null, "discount_paise" = $2, "discount_label" = $3 where "order"."id" = $4"#,
            &[&at, &discount, &label, &order],
        )
        .await?;
    } else {
        let new_total = total - adj;
        exec_c(
            ctx,
            r#"update "order" set "draft_source" = 'staff', "draft_expired_at" = null, "last_activity_at" = $1, "payment_adjustment_paise" = 0, "payment_adjustment_label" = null, "total_paise" = $2 where "order"."id" = $3"#,
            &[&at, &new_total, &order],
        )
        .await?;
    }
    let store = ctx.scope.member.store_id;
    let note = format!("{author} took over unpaid checkout to edit; old payment link stopped");
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5)"#),
        &[&store, &order, &note, &author, &at],
    )
    .await?;
    if adj != 0 && !keeps {
        let named = adj_label.as_deref().filter(|l| !l.is_empty()).map(|l| format!("\"{l}\" ")).unwrap_or_default();
        let body = format!("The payment method's {named}fee or discount was taken off: staff drafts price without one.");
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, 'system', $4)"#),
            &[&store, &order, &body, &at],
        )
        .await?;
    }
    let out = V::obj().set("id", id_s).set("cancelledAttempts", open.len() as i64).build();
    record_change(ctx, "orders.takeOverCheckoutDraft", &i, &out).await;
    Ok(out)
}

// ---- orders.reserveDraft ---------------------------------------------------------------------------

/// `new Date(until)` for a zod `iso.datetime({ offset: true })` string: None hands back (a form
/// chrono does not read, or more than milliseconds).
fn js_date(s: &str) -> Option<DateTime<Utc>> {
    if let Some(dot) = s.find('.') {
        let digits = s[dot + 1..].bytes().take_while(u8::is_ascii_digit).count();
        if digits > 3 {
            return None;
        }
    }
    DateTime::parse_from_rfc3339(s).ok().map(|d| d.with_timezone(&Utc))
}

/// `orders.reserveDraft` (`reserveDraft`): the draft's lines routed and held like a checkout
/// (kit_writes_money18 `route_and_reserve`); its hand-backs apply (bundles, pre-orders).
pub async fn orders_reserve_draft(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m17_reserve_draft"), &i)?;
    let order = uid_at(&input, "id")?;
    let until = js_date(s_at(&input, "until").unwrap_or_default()).ok_or_else(|| back("reserveDraft: a date form JS reads differently"))?;
    if until <= now() {
        return Err(back("reserveDraft: a date in the past (DraftHoldInPast, a TS 500)"));
    }
    let o = query_opt_c(ctx, r#"select "status", "draft_reserved", "shipping_address_id" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let Some(o) = o.filter(|o| o.get::<_, String>(0) == "draft") else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Draft not found")));
    };
    // `releaseDraftHold`: a hold already on it is given back first.
    let held: Option<Value> = o.get(1);
    if let Some(list) = held.as_ref().and_then(Value::as_array).filter(|a| !a.is_empty()) {
        super::kit_writes_orders5::release_reserved(ctx, list).await?;
        exec_c(ctx, r#"update "order" set "draft_reserved" = null, "reserved_until" = null where "order"."id" = $1"#, &[&order]).await?;
    }
    let lines = query_c(ctx, r#"select "id", "variant_id", "gift_card", "quantity" from "order_line" where "order_line"."order_id" = $1"#, &[&order]).await?;
    let ship_to: Option<Uuid> = o.get(2);
    let state: Option<String> = match ship_to {
        Some(a) => query_opt_c(ctx, r#"select "state_code" from "address" where "address"."id" = $1"#, &[&a]).await?.map(|r| r.get(0)),
        None => None,
    };
    let route: Vec<super::kit_writes_money18::RouteLine> = lines
        .iter()
        .filter_map(|l| {
            l.get::<_, Option<Uuid>>(1).map(|v| super::kit_writes_money18::RouteLine { key: l.get::<_, Uuid>(0).to_string(), variant: v, quantity: i64::from(l.get::<_, i32>(3)), gift_card: l.get(2) })
        })
        .collect();
    let reserved = match super::kit_writes_money18::route_and_reserve(ctx, &route, state.as_deref()).await? {
        Ok(r) => r,
        Err(code) => return Err(back(format!("reserveDraft: {code} (TS throws it unmapped, a 500)"))),
    };
    let held_json: Vec<Value> = reserved.iter().map(|(v, l, q)| json!({ "variantId": v.to_string(), "locationId": l.to_string(), "quantity": q })).collect();
    let units: i64 = reserved.iter().map(|r| r.2).sum();
    exec_c(ctx, r#"update "order" set "draft_reserved" = $1, "reserved_until" = $2 where "order"."id" = $3"#, &[&Value::Array(held_json), &until, &order]).await?;
    let out = V::obj().set("reservedUntil", V::Date(until)).set("units", units).build();
    record_change(ctx, "orders.reserveDraft", &i, &out).await;
    Ok(out)
}

// ---- orders.fulfil -----------------------------------------------------------------------------------

/// `orders.fulfil`: the lines asked for, through the same packing as `orders.fulfilAll`
/// (kit_writes_orders7 `fulfil_lines`). Hands back "Same box as #A" and a courier app named by
/// `providerId` (asserted connected, then used as the provider as typed).
pub async fn orders_fulfil(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m17_fulfil"), &i)?;
    if input.get("sameBoxAs").is_some_and(|v| !v.is_null()) {
        return Err(back("fulfil: same box as another order (shared parcel)"));
    }
    if input.get("providerId").is_some_and(|v| !v.is_null()) {
        return Err(back("fulfil: providerId (assertCourierConnected, provider as typed)"));
    }
    let order = uid_at(&input, "orderId")?;
    // `assertNotImported` runs first in the router.
    super::kit_writes_orders4::not_imported(ctx, order).await?;
    let mut wanted: Vec<(Uuid, i32)> = Vec::new();
    for l in input.get("lines").and_then(Value::as_array).cloned().unwrap_or_default() {
        let line_s = s_at(&l, "lineId").unwrap_or_default();
        if line_s.chars().any(|c| c.is_ascii_uppercase()) {
            return Err(back("fulfil: upper-case lineId (TS names it as typed)"));
        }
        let q = l.get("quantity").and_then(Value::as_i64).ok_or_else(|| back("fulfil: quantity"))?;
        if q <= 0 {
            continue;
        }
        let q = i32::try_from(q).map_err(|_| back("fulfil: quantity past an integer"))?;
        wanted.push((uid(line_s)?, q));
    }
    super::kit_writes_orders7::fulfil_lines(ctx, i, input, "orders.fulfil", Some(wanted)).await
}

// ---- returns.exchange ----------------------------------------------------------------------------------

/// `returns.exchange` (`exchangeReturn`): a free staff draft with the same items (or the size the
/// shopper asked for, or the lines given), and the return settled as an exchange.
pub async fn returns_exchange(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m17_returns_exchange"), &i)?;
    also_needs(ctx, "drafts.write")?;
    let id = uid_at(&input, "id")?;
    let r = lock_return(ctx, id).await?;
    assert_resolvable(&r).map_err(returns_err)?;
    if r.kind == "exchange" || r.kind == "warranty" {
        return Err(returns_err(refusal("RETURN_NOT_ALLOWED", "Use \"Send the new item\" for this request.")));
    }
    let Some(o) = query_opt_c(
        ctx,
        r#"select "number", "customer_id", "email", "phone", "shipping_address_id" from "order" where "order"."id" = $1"#,
        &[&r.order_id],
    )
    .await?
    else {
        return Err(returns_err(refusal("RETURN_NOT_ALLOWED", "Order not found")));
    };
    let number: i32 = o.get(0);
    let customer: Option<Uuid> = o.get(1);
    let given: Vec<Value> = input.get("lines").and_then(Value::as_array).cloned().unwrap_or_default();
    if given.iter().any(|l| s_at(l, "variantId").is_some_and(|v| v.chars().any(|c| c.is_ascii_uppercase()))) {
        return Err(back("exchange: upper-case variantId (TS names it as typed)"));
    }
    let lines: Vec<Value> = if !given.is_empty() {
        given.iter().map(|l| json!({ "variantId": l.get("variantId"), "quantity": l.get("quantity"), "unitPricePaise": 0 })).collect()
    } else {
        // `exchangeLinesFor` (the size asked for on the form), else the returned items again.
        let rows = query_c(
            ctx,
            r#"select "return_request_line"."exchange_variant_id", "order_line"."variant_id", "return_request_line"."quantity" from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = $1"#,
            &[&id],
        )
        .await?;
        let wished = rows.iter().any(|r| r.get::<_, Option<Uuid>>(0).is_some());
        let mut out = Vec::new();
        for row in &rows {
            let v: Option<Uuid> = if wished { row.get::<_, Option<Uuid>>(0).or(row.get(1)) } else { row.get(1) };
            let Some(v) = v else { return Err(back("exchange: a returned line without a variant")) };
            out.push(json!({ "variantId": v.to_string(), "quantity": row.get::<_, i32>(2), "unitPricePaise": 0 }));
        }
        out
    };
    let shipping = match o.get::<_, Option<Uuid>>(4) {
        Some(a) => {
            let addr = query_opt_c(ctx, r#"select "name", "line1", "line2", "city", "state_code", "pincode", "phone" from "address" where "address"."id" = $1"#, &[&a]).await?;
            match addr {
                Some(a) => {
                    let mut m = serde_json::Map::new();
                    m.insert("name".into(), json!(a.get::<_, Option<String>>(0)));
                    m.insert("line1".into(), json!(a.get::<_, Option<String>>(1)));
                    if let Some(l2) = a.get::<_, Option<String>>(2) {
                        m.insert("line2".into(), json!(l2));
                    }
                    m.insert("city".into(), json!(a.get::<_, Option<String>>(3)));
                    m.insert("stateCode".into(), json!(a.get::<_, Option<String>>(4)));
                    m.insert("pincode".into(), json!(a.get::<_, Option<String>>(5)));
                    m.insert("phone".into(), json!(a.get::<_, Option<String>>(6)));
                    Value::Object(m)
                }
                None => Value::Null,
            }
        }
        None => Value::Null,
    };
    guard_hold(&r)?;
    let draft_in = json!({
        "customerId": customer.map(|c| c.to_string()),
        "email": o.get::<_, Option<String>>(2),
        "phone": o.get::<_, Option<String>>(3),
        "shipping": shipping,
        "lines": lines,
        "discountPaise": 0,
        "shippingPaise": 0,
        "paymentMethod": "manual",
        "note": format!("Exchange for return R-{} of order #{number}", r.number),
    });
    let d = super::kit_writes_orders8::draft_of(&draft_in)?;
    let (draft_id, draft_number) = super::kit_writes_orders8::create_draft(ctx, &d).await?;
    let at = now();
    exec_c(
        ctx,
        r#"update "return_request" set "status" = 'resolved', "resolution" = 'exchange', "exchange_order_id" = $1, "resolved_at" = $2, "updated_at" = $2 where "return_request"."id" = $3"#,
        &[&draft_id, &at, &id],
    )
    .await?;
    let row = return_row(ctx, id).await?;
    let out = V::obj().set("row", row).set("draftId", draft_id.to_string()).set("draftNumber", draft_number).build();
    record_change(ctx, "returns.exchange", &i, &out).await;
    Ok(out)
}

// ---- returns.reship ------------------------------------------------------------------------------------

/// `returns.reship` (`reshipStoreReturn` → `reshipReturn`): only its refusals are answered. The
/// re-ship itself books a courier (`createShipmentForOrder`), which hands back (courier_booking.rs).
pub async fn returns_reship(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m17_returns_reship"), &i)?;
    let id = uid_at(&input, "id")?;
    // `getReturn`: the return and its order, else a bare NOT_FOUND.
    let found = query_opt_c(
        ctx,
        r#"select 1 from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" where "return_request"."id" = $1"#,
        &[&id],
    )
    .await?;
    if found.is_none() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found")));
    }
    // `couriersForNewWork`: active couriers only.
    if super::courier_core::providers(ctx, true).await?.is_empty() {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Connect a courier in Apps, or switch one on, then try again.")));
    }
    let r = lock_return(ctx, id).await?;
    if r.kind != "rto" {
        return Err(returns_err(refusal("RETURN_NOT_ALLOWED", "Only an RTO can be re-shipped.")));
    }
    assert_resolvable(&r).map_err(returns_err)?;
    Err(back("reship: books a courier (createShipmentForOrder, after-rollback refusal note)"))
}
