//! Orders writes, round 5 part 8: draft orders saved and orders duplicated as drafts.
//!
//! Sources: api routers/order-drafts.ts (`saveDraft`, `duplicateOrder`), services/draft.service.ts
//! (`saveDraft`, `duplicateStoreOrder`, `draftErrorToRpc`), core order/drafts.ts (`createDraft`,
//! `updateDraft`, `resolveLines`, `setDraftNote`), order/duplicate.ts, order/draft-discount.ts
//! (`draftMoney` without a code), order/draft-billing.ts (`writeAddress`, `writeBilling`),
//! order/draft-shipping-rate.ts, order/draft-store-credit.ts, order/draft-reserve.ts,
//! order/order-number.ts (`takeDraftNumber`), store-scope.ts.
//!
//! Handed back to TS: a discount code, a picked shipping rate, custom items, addresses abroad
//! (and any address the schema's refine refuses), a billing GSTIN, store credit (asked for or
//! already on the draft), a draft holding stock until a date still ahead (it holds the new
//! lines again), and a duplicate whose source has more than one draft note.

use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::{uid, uid_at};
use super::writes::{record_change, record_change_noted, Note, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::Value;
use uuid::Uuid;

fn bad(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

const DRAFT_TAG: &str = "draft";

/// A draft's address as the editor sends it (domestic only here).
struct Addr {
    name: String,
    line1: String,
    line2: Option<String>,
    city: String,
    state: String,
    pincode: String,
    phone: String,
}

/// The address of the input, checked as `checkDraftAddress` checks a domestic one.
fn addr_of(v: &Value) -> R<Addr> {
    let country = s_at(v, "countryCode").map(|c| c.trim().to_uppercase());
    if let Some(c) = &country {
        if c.len() == 2 && c.chars().all(|x| x.is_ascii_uppercase()) && c != "IN" {
            return Err(back("draft: address abroad"));
        }
    }
    let state = s_at(v, "stateCode").unwrap_or("").to_string();
    let pincode = s_at(v, "pincode").unwrap_or("").to_string();
    if pincode.len() != 6 || !pincode.bytes().all(|b| b.is_ascii_digit()) {
        return Err(back("draft: PIN code refused (zod refine)"));
    }
    if !(2..=3).contains(&state.len()) || !state.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(back("draft: state refused (zod refine)"));
    }
    let need = |k: &str| s_at(v, k).map(str::to_string).ok_or_else(|| back(format!("draft address: {k}")));
    Ok(Addr {
        name: need("name")?,
        line1: need("line1")?,
        line2: s_at(v, "line2").map(str::to_string),
        city: need("city")?,
        state,
        pincode,
        phone: need("phone")?,
    })
}

/// `writeAddress`: a new snapshot row.
async fn write_address(ctx: &Ctx<'_>, a: &Addr) -> R<Uuid> {
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL or one of two fixed rate clauses)
            r#"insert into "address" ("id", "store_id", "name", "line1", "line2", "city", "state_code", "pincode", "country", "province", "phone") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, 'IN', null, $8) returning "id""#
        ),
        &[&ctx.scope.member.store_id, &a.name, &a.line1, &a.line2, &a.city, &a.state, &a.pincode, &a.phone],
    )
    .await?;
    Ok(row.get(0))
}

/// `writeBilling`'s columns: None leaves them as they are.
struct Billing {
    address: Option<Uuid>,
    gstin: Option<String>,
    business: Option<String>,
}

async fn write_billing(ctx: &Ctx<'_>, same: bool, billing: Option<&Value>) -> R<Option<Billing>> {
    if same {
        return Ok(Some(Billing { address: None, gstin: None, business: None }));
    }
    let Some(b) = billing.filter(|b| !b.is_null()) else { return Ok(None) };
    if s_at(b, "gstin").is_some_and(|g| !g.is_empty()) {
        return Err(back("draft: billing GSTIN"));
    }
    let a = addr_of(b)?;
    let id = write_address(ctx, &a).await?;
    Ok(Some(Billing { address: Some(id), gstin: None, business: s_at(b, "businessName").filter(|s| !s.is_empty()).map(str::to_string) }))
}

/// One draft line asked for: a catalogue variant, its quantity, the price typed (if any).
struct Want {
    variant: Uuid,
    quantity: i32,
    price: Option<i32>,
}

/// A resolved line, as `resolveLines` snapshots it.
struct Line {
    variant: Uuid,
    title: Option<String>,
    variant_title: Option<String>,
    quantity: i32,
    price: i32,
    gift_card: bool,
    requires_shipping: bool,
    gst: Option<i32>,
    hs: Option<String>,
}

fn commerce(msg: String) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, &msg))
}

async fn resolve_lines(ctx: &Ctx<'_>, wants: &[Want]) -> R<Vec<Line>> {
    if wants.is_empty() {
        return Ok(vec![]);
    }
    let mut ids: Vec<Uuid> = Vec::new();
    for w in wants {
        if !ids.contains(&w.variant) {
            ids.push(w.variant);
        }
    }
    let rows = query_c(
        ctx,
        r#"select "variant"."id", "variant"."title", "variant"."price_paise", "variant"."taxable", coalesce("variant"."gst_rate_percent", "product"."gst_rate_percent"), coalesce(nullif("variant"."hs_code", ''), nullif("product"."hs_code", '')), "product"."title", "product"."is_gift_card", "variant"."requires_shipping" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" = any($1)"#,
        &[&ids],
    )
    .await?;
    let mut out = Vec::new();
    for w in wants {
        let Some(v) = rows.iter().find(|r| r.get::<_, Uuid>(0) == w.variant) else {
            return Err(commerce(format!("Variant {} is not in this store", w.variant)));
        };
        let Some(price) = w.price.or(v.get::<_, Option<i32>>(2)) else {
            return Err(commerce(format!("Variant {} has no price yet", w.variant)));
        };
        let taxable: bool = v.get(3);
        out.push(Line {
            variant: w.variant,
            title: v.get(6),
            variant_title: v.get(1),
            quantity: w.quantity,
            price,
            gift_card: v.get(7),
            requires_shipping: v.get(8),
            gst: if taxable { v.get(4) } else { Some(0) },
            hs: v.get(5),
        });
    }
    Ok(out)
}

/// `writeLines`: the draft's lines replaced by the resolved ones.
async fn write_lines(ctx: &Ctx<'_>, order: Uuid, wants: &[Want]) -> R<Vec<Line>> {
    let lines = resolve_lines(ctx, wants).await?;
    exec_c(ctx, r#"delete from "order_line" where "order_line"."order_id" = $1"#, &[&order]).await?;
    for l in &lines {
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(
                // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL or one of two fixed rate clauses)
                r#"insert into "order_line" ("id", "store_id", "order_id", "variant_id", "title", "variant_title", "quantity", "unit_price_paise", "gift_card", "requires_shipping", "gst_rate_percent", "hs_code") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)"#
            ),
            &[&ctx.scope.member.store_id, &order, &l.variant, &l.title, &l.variant_title, &l.quantity, &l.price, &l.gift_card, &l.requires_shipping, &l.gst, &l.hs],
        )
        .await?;
    }
    Ok(lines)
}

/// `draftMoney` without a discount code.
struct Money {
    subtotal: i32,
    discount: i32,
    shipping: i32,
    total: i32,
}

fn money(lines: &[Line], discount: i64, shipping: i64) -> R<Money> {
    let subtotal: i64 = lines.iter().map(|l| i64::from(l.quantity) * i64::from(l.price)).sum();
    let discount = discount.min(subtotal);
    let total = subtotal - discount + shipping;
    let fit = |n: i64| i32::try_from(n).map_err(|_| back("draft: total past an integer"));
    Ok(Money { subtotal: fit(subtotal)?, discount: fit(discount)?, shipping: fit(shipping)?, total: fit(total)? })
}

/// The draft's input, after the schema (the parts this port takes).
pub(super) struct Draft {
    customer: Option<Uuid>,
    email: Option<String>,
    phone: Option<String>,
    shipping: Option<Addr>,
    same: bool,
    billing: Option<Value>,
    wants: Vec<Want>,
    discount: i64,
    discount_label: Option<String>,
    shipping_paise: i64,
    /// `shippingRate`: None left out, Some(()) sent as null (clears the rate columns).
    rate_null: bool,
    payment_method: Option<String>,
    terms: Option<String>,
    due: Option<String>,
    /// `note`: None left out; Some("") for null.
    note: Option<String>,
    /// `storeCreditPaise`: None left out.
    store_credit: Option<i64>,
}

pub(super) fn draft_of(d: &Value) -> R<Draft> {
    if s_at(d, "discountCode").is_some_and(|c| !c.is_empty()) {
        return Err(back("draft: discount code"));
    }
    match d.get("shippingRate") {
        None | Some(Value::Null) => {}
        Some(_) => return Err(back("draft: a picked shipping rate")),
    }
    let customer = match s_at(d, "customerId") {
        Some(c) => Some(uid(c)?),
        None => None,
    };
    let shipping = match d.get("shipping") {
        Some(a) if !a.is_null() => Some(addr_of(a)?),
        _ => None,
    };
    let mut wants = Vec::new();
    for l in d.get("lines").and_then(Value::as_array).ok_or_else(|| back("draft: lines"))? {
        if l.get("custom").is_some() {
            return Err(back("draft: custom item"));
        }
        let Some(v) = s_at(l, "variantId") else { return Err(back("draft: line without a variant (zod refine)")) };
        let quantity = l.get("quantity").and_then(Value::as_i64).and_then(|q| i32::try_from(q).ok()).ok_or_else(|| back("draft: quantity"))?;
        let price = match l.get("unitPricePaise").and_then(Value::as_i64) {
            Some(p) => Some(i32::try_from(p).map_err(|_| back("draft: price past an integer"))?),
            None => None,
        };
        wants.push(Want { variant: uid(v)?, quantity, price });
    }
    Ok(Draft {
        customer,
        email: s_at(d, "email").map(str::to_string),
        phone: s_at(d, "phone").map(str::to_string),
        shipping,
        same: d.get("billingSameAsShipping").and_then(Value::as_bool) == Some(true),
        billing: d.get("billing").cloned(),
        wants,
        discount: d.get("discountPaise").and_then(Value::as_i64).unwrap_or(0),
        discount_label: s_at(d, "discountLabel").map(str::to_string),
        shipping_paise: d.get("shippingPaise").and_then(Value::as_i64).unwrap_or(0),
        rate_null: matches!(d.get("shippingRate"), Some(Value::Null)),
        payment_method: s_at(d, "paymentMethod").map(str::to_string),
        terms: s_at(d, "paymentTerms").map(str::to_string),
        due: s_at(d, "paymentDueDate").map(str::to_string),
        note: match d.get("note") {
            None => None,
            Some(Value::Null) => Some(String::new()),
            Some(v) => Some(v.as_str().unwrap_or("").to_string()),
        },
        store_credit: d.get("storeCreditPaise").and_then(Value::as_i64),
    })
}

/// `draftTerms`: the terms, and a fixed date as the due date.
fn due_at(d: &Draft) -> Option<String> {
    match (d.terms.as_deref(), &d.due) {
        (Some("fixed"), Some(day)) if !day.is_empty() => Some(format!("{day}T00:00:00Z")),
        _ => None,
    }
}

/// `assertCustomerInStore`.
async fn customer_in_store(ctx: &Ctx<'_>, customer: Option<Uuid>) -> R<()> {
    if let Some(c) = customer {
        if query_opt_c(ctx, r#"select "id" from "customer" where "customer"."id" = $1"#, &[&c]).await?.is_none() {
            return Err(commerce(format!("Customer {c} not found")));
        }
    }
    Ok(())
}

/// `takeDraftNumber`: the next draft number from the store's `draft` counter.
async fn take_draft_number(ctx: &Ctx<'_>) -> R<i64> {
    let store = ctx.scope.member.store_id;
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL or one of two fixed rate clauses)
            r#"insert into "store_counter" ("id", "store_id", "name", "value") values ({NEW_ID_SQL}, $1, 'draft', (select coalesce(max("order"."draft_number"), 0) + 1 from "order" where "order"."store_id" = $1)) on conflict ("store_id", "name") do nothing"#
        ),
        &[&store],
    )
    .await?;
    let row = query_opt_c(
        ctx,
        r#"update "store_counter" set "value" = "store_counter"."value" + 1 where ("store_counter"."store_id" = $1 and "store_counter"."name" = 'draft') returning "value""#,
        &[&store],
    )
    .await?;
    let Some(row) = row else { return Err(back("draft counter not visible")) };
    Ok(row.get::<_, i64>(0) - 1)
}

/// `setDraftStoreCredit` with nothing asked: any credit row the draft had goes.
async fn clear_store_credit(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    exec_c(
        ctx,
        r#"delete from "payment" where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit' and "payment"."status" = 'created')"#,
        &[&order],
    )
    .await
    .map(|_| ())
}

/// `setDraftNote`.
async fn set_note(ctx: &Ctx<'_>, order: Uuid, body: &str) -> R<()> {
    exec_c(ctx, r#"delete from "order_note" where ("order_note"."order_id" = $1 and "order_note"."author" = 'draft')"#, &[&order]).await?;
    let body = super::mo_values::js_trim(body);
    if !body.is_empty() {
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
            &[&ctx.scope.member.store_id, &order, &body, &DRAFT_TAG],
        )
        .await?;
    }
    Ok(())
}

/// `createDraft`: Ok((id, draft number)).
pub(super) async fn create_draft(ctx: &Ctx<'_>, d: &Draft) -> R<(Uuid, i64)> {
    customer_in_store(ctx, d.customer).await?;
    let number = take_draft_number(ctx).await?;
    let ship = match &d.shipping {
        Some(a) => Some(write_address(ctx, a).await?),
        None => None,
    };
    let billing = write_billing(ctx, d.same, d.billing.as_ref()).await?;
    let placeholder = i32::try_from(-number).map_err(|_| back("draft number"))?;
    let draft_number = i32::try_from(number).map_err(|_| back("draft number"))?;
    let shipping_paise = i32::try_from(d.shipping_paise).map_err(|_| back("shipping past an integer"))?;
    let due = due_at(d);
    // Billing columns left out of the TS insert keep their defaults (null): the same as null here.
    let (b_addr, b_gstin, b_business) = match &billing {
        Some(b) => (b.address, b.gstin.clone(), b.business.clone()),
        None => (None, None, None),
    };
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL or one of two fixed rate clauses)
            r#"insert into "order" ("id", "store_id", "number", "draft_number", "draft_source", "status", "customer_id", "email", "phone", "shipping_address_id", "billing_address_id", "buyer_gstin", "buyer_business_name", "payment_method", "payment_terms", "payment_due_at", "subtotal_paise", "shipping_paise", "discount_label", "discount_paise", "total_paise", "tags") values ({NEW_ID_SQL}, $1, $2, $3, 'staff', 'draft', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::text::timestamptz, 0, $14, $15, 0, 0, array['draft']) returning "id""#
        ),
        &[&ctx.scope.member.store_id, &placeholder, &draft_number, &d.customer, &d.email, &d.phone, &ship, &b_addr, &b_gstin, &b_business, &d.payment_method, &d.terms, &due, &shipping_paise, &d.discount_label],
    )
    .await?;
    let id: Uuid = row.get(0);
    let lines = write_lines(ctx, id, &d.wants).await?;
    let m = money(&lines, d.discount, d.shipping_paise)?;
    set_money(ctx, id, &m, d).await?;
    draft_credit(ctx, id, d.customer, d.store_credit.unwrap_or(0), m.total).await?;
    if let Some(n) = d.note.as_deref().filter(|n| !n.is_empty()) {
        set_note(ctx, id, n).await?;
    }
    Ok((id, number))
}

/// `setDraftStoreCredit`; its refusal reads as itself (400).
async fn draft_credit(ctx: &Ctx<'_>, id: Uuid, customer: Option<Uuid>, amount: i64, total: i32) -> R<()> {
    match super::kit_writes_money2::set_draft_store_credit(ctx, id, customer, amount, i64::from(total)).await? {
        Ok(()) => Ok(()),
        Err(e) => Err(bad(&e.msg)),
    }
}

/// The money columns (and the rate columns when the rate was sent as null).
async fn set_money(ctx: &Ctx<'_>, id: Uuid, m: &Money, d: &Draft) -> R<()> {
    let rate = if d.rate_null { r#", "shipping_rate_id" = null, "shipping_rate_name" = null, "shipping" = null"# } else { "" };
    exec_c(
        ctx,
        // rust-api-ok: `rate` is one of two fixed fragments
        &format!(
            // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL or one of two fixed rate clauses)
            r#"update "order" set "subtotal_paise" = $1, "discount_id" = null, "discount_code" = null, "discount_label" = $2, "discount_paise" = $3, "shipping_paise" = $4, "total_paise" = $5{rate} where "order"."id" = $6"#
        ),
        &[&m.subtotal, &d.discount_label, &m.discount, &m.shipping, &m.total, &id],
    )
    .await
    .map(|_| ())
}

/// `updateDraft`: Ok(false) when the draft is gone.
async fn update_draft(ctx: &Ctx<'_>, id: Uuid, d: &Draft) -> R<bool> {
    let existing = query_opt_c(
        ctx,
        r#"select "status", "shipping_address_id", "draft_reserved", "reserved_until" from "order" where "order"."id" = $1"#,
        &[&id],
    )
    .await?;
    let Some(existing) = existing else { return Ok(false) };
    let status: String = existing.get(0);
    if status != "draft" {
        return Err(Out::Err(RpcError::new("CONFLICT", 409, "This order has already been placed")));
    }
    let held_until: Option<chrono::DateTime<chrono::Utc>> = existing.get(3);
    if held_until.is_some_and(|u| u > now()) {
        return Err(back("draft: holds stock until a date ahead (holds the new lines again)"));
    }
    customer_in_store(ctx, d.customer).await?;
    let ship = match &d.shipping {
        Some(a) => Some(write_address(ctx, a).await?),
        None => existing.get::<_, Option<Uuid>>(1),
    };
    let billing = write_billing(ctx, d.same, d.billing.as_ref()).await?;
    let lines = write_lines(ctx, id, &d.wants).await?;
    let m = money(&lines, d.discount, d.shipping_paise)?;
    let due = due_at(d);
    exec_c(
        ctx,
        r#"update "order" set "customer_id" = $1, "email" = $2, "phone" = $3, "shipping_address_id" = $4, "payment_method" = $5, "payment_terms" = $6, "payment_due_at" = $7::text::timestamptz where "order"."id" = $8"#,
        &[&d.customer, &d.email, &d.phone, &ship, &d.payment_method, &d.terms, &due, &id],
    )
    .await?;
    if let Some(b) = &billing {
        exec_c(
            ctx,
            r#"update "order" set "billing_address_id" = $1, "buyer_gstin" = $2, "buyer_business_name" = $3 where "order"."id" = $4"#,
            &[&b.address, &b.gstin, &b.business, &id],
        )
        .await?;
    }
    set_money(ctx, id, &m, d).await?;
    // Checked again on every save: the customer, the total or the balance may have moved.
    let kept = super::kit_writes_money2::draft_store_credit_paise(ctx, id).await?;
    draft_credit(ctx, id, d.customer, d.store_credit.unwrap_or(kept), m.total).await?;
    if let Some(n) = &d.note {
        set_note(ctx, id, n).await?;
    }
    // `releaseDraftHold`: a hold that ran out lets its units go.
    let held: Option<Value> = existing.get(2);
    if let Some(Value::Array(held)) = held {
        if !held.is_empty() {
            super::kit_writes_orders5::release_reserved(ctx, &held).await?;
            exec_c(ctx, r#"update "order" set "draft_reserved" = null, "reserved_until" = null where "order"."id" = $1"#, &[&id]).await?;
        }
    }
    Ok(true)
}

/// `orders.saveDraft`: create a draft (no id) or replace a draft's lines, customer and addresses.
pub async fn orders_save_draft(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord8_save_draft"), &i)?;
    let d = draft_of(input.get("draft").ok_or_else(|| back("draft"))?)?;
    let id = match s_at(&input, "id") {
        Some(raw) => {
            let id = uid(raw)?;
            let source = query_opt_c(ctx, r#"select "draft_source" from "order" where "order"."id" = $1"#, &[&id]).await?.and_then(|r| r.get::<_, Option<String>>(0));
            if source.as_deref() == Some("checkout") {
                return Err(bad("Choose Edit on this unpaid checkout first: it stops the old payment link."));
            }
            if !update_draft(ctx, id, &d).await? {
                return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Draft not found")));
            }
            raw.to_string()
        }
        None => create_draft(ctx, &d).await?.0.to_string(),
    };
    let out = V::obj().set("id", V::S(id)).build();
    record_change(ctx, "orders.saveDraft", &i, &out).await;
    Ok(out)
}

/// "Glasspad / Black": the line's name for the skipped list.
fn line_name(title: Option<&str>, variant_title: Option<&str>) -> String {
    match variant_title {
        Some(v) if !v.is_empty() && v != "Default" => format!("{} / {v}", title.unwrap_or("")),
        _ => title.unwrap_or("").to_string(),
    }
}

/// `orders.duplicateOrder` (`duplicateOrderAsDraft`): a new draft prefilled from the order.
pub async fn orders_duplicate_order(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord8_duplicate_order"), &i)?;
    let id = uid_at(&input, "id")?;
    let o = query_opt_c(
        ctx,
        r#"select "number", "customer_id", "email", "phone", "shipping_address_id", "billing_address_id", "shipping_paise", "payment_method", "shipping_rate_id", "shipping_rate_name", "customer_note", "buyer_gstin", "buyer_business_name" from "order" where "order"."id" = $1"#,
        &[&id],
    )
    .await?;
    let Some(o) = o else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Order not found"))) };
    let number: i32 = o.get(0);
    let rows = query_c(
        ctx,
        r#"select "order_line"."variant_id", "order_line"."title", "order_line"."variant_title", "order_line"."quantity", "variant"."id", "product"."status" from "order_line" left join "variant" on "variant"."id" = "order_line"."variant_id" left join "product" on "product"."id" = "variant"."product_id" where "order_line"."order_id" = $1 order by "order_line"."id""#,
        &[&id],
    )
    .await?;
    let notes = query_c(ctx, r#"select "body" from "order_note" where ("order_note"."order_id" = $1 and "order_note"."author" = 'draft')"#, &[&id]).await?;
    if notes.len() > 1 {
        return Err(back("duplicate: several draft notes (TS takes whichever comes first)"));
    }
    let addr_row = |aid: Option<Uuid>| async move {
        match aid {
            None => Ok::<_, Out>(None),
            Some(a) => query_opt_c(ctx, r#"select "name", "line1", "line2", "city", "state_code", "pincode", "phone" from "address" where "address"."id" = $1"#, &[&a]).await,
        }
    };
    let ship = addr_row(o.get(4)).await?;
    let bill = addr_row(o.get(5)).await?;
    let mut skipped: Vec<V> = Vec::new();
    let mut wants: Vec<Want> = Vec::new();
    for r in &rows {
        let live: Option<Uuid> = r.get(4);
        let status: Option<String> = r.get(5);
        if live.is_none() || status.as_deref() == Some("archived") {
            skipped.push(V::S(line_name(r.get::<_, Option<String>>(1).as_deref(), r.get::<_, Option<String>>(2).as_deref())));
            continue;
        }
        let v: Uuid = r.get(0);
        let q: i32 = r.get(3);
        match wants.iter_mut().find(|w| w.variant == v) {
            Some(w) => w.quantity = (w.quantity + q).min(999),
            None => wants.push(Want { variant: v, quantity: q.min(999), price: None }),
        }
    }
    wants.truncate(100);
    let to_addr = |r: &tokio_postgres::Row| Addr {
        name: r.get(0),
        line1: r.get(1),
        line2: r.get(2),
        city: r.get(3),
        state: r.get(4),
        pincode: r.get(5),
        phone: r.get(6),
    };
    let mut note_parts = vec![format!("Duplicated from order #{number}.")];
    if !skipped.is_empty() {
        let names: Vec<String> = skipped.iter().map(|s| if let V::S(s) = s { s.clone() } else { String::new() }).collect();
        note_parts.push(format!("Not copied (no longer available): {}.", names.join(", ")));
    }
    if let Some(n) = notes.first() {
        let body: String = n.get(0);
        if !body.is_empty() {
            note_parts.push(body);
        }
    }
    let o_phone: Option<String> = o.get(3);
    let phone = o_phone.filter(|p| !p.is_empty()).or_else(|| ship.as_ref().map(|s| s.get::<_, String>(6)).filter(|p| !p.is_empty()));
    let payment_method: Option<String> = o.get(7);
    let d = Draft {
        customer: o.get(1),
        email: o.get(2),
        phone,
        shipping: ship.as_ref().map(to_addr),
        same: false,
        billing: None,
        wants,
        discount: 0,
        discount_label: None,
        shipping_paise: i64::from(o.get::<_, i32>(6)),
        rate_null: false,
        payment_method: (payment_method.as_deref() == Some("cod")).then(|| "cod".to_string()),
        terms: None,
        due: None,
        note: Some(note_parts.join("\n")),
        store_credit: None,
    };
    // `createDraft` with the source's billing address (no GSTIN; copied below).
    customer_in_store(ctx, d.customer).await?;
    let (new_id, draft_number) = create_with_billing(ctx, &d, bill.as_ref().map(to_addr)).await?;
    exec_c(
        ctx,
        r#"update "order" set "shipping_rate_id" = $1, "shipping_rate_name" = $2, "customer_note" = $3, "buyer_gstin" = $4, "buyer_business_name" = $5 where "order"."id" = $6"#,
        &[&o.get::<_, Option<Uuid>>(8), &o.get::<_, Option<String>>(9), &o.get::<_, Option<String>>(10), &o.get::<_, Option<String>>(11), &o.get::<_, Option<String>>(12), &new_id],
    )
    .await?;
    let out = V::obj()
        .set("id", V::S(new_id.to_string()))
        .set("number", V::I(draft_number))
        .set("draftNumber", V::I(draft_number))
        .set("skipped", V::A(skipped))
        .build();
    let note = Note { before: Value::Null, after: Value::Null, label: None, resource_id: Some(new_id.to_string()) };
    record_change_noted(ctx, "orders.duplicateOrder", &i, &out, Some(note)).await;
    Ok(out)
}

/// `createDraft` for a duplicate: a billing address copied as is (no country check).
async fn create_with_billing(ctx: &Ctx<'_>, d: &Draft, bill: Option<Addr>) -> R<(Uuid, i64)> {
    let number = take_draft_number(ctx).await?;
    let ship = match &d.shipping {
        Some(a) => Some(write_address(ctx, a).await?),
        None => None,
    };
    let b_addr = match &bill {
        Some(a) => Some(write_address(ctx, a).await?),
        None => None,
    };
    let placeholder = i32::try_from(-number).map_err(|_| back("draft number"))?;
    let draft_number = i32::try_from(number).map_err(|_| back("draft number"))?;
    let shipping_paise = i32::try_from(d.shipping_paise).map_err(|_| back("shipping past an integer"))?;
    let none: Option<String> = None;
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL or one of two fixed rate clauses)
            r#"insert into "order" ("id", "store_id", "number", "draft_number", "draft_source", "status", "customer_id", "email", "phone", "shipping_address_id", "billing_address_id", "buyer_gstin", "buyer_business_name", "payment_method", "payment_terms", "payment_due_at", "subtotal_paise", "shipping_paise", "discount_label", "discount_paise", "total_paise", "tags") values ({NEW_ID_SQL}, $1, $2, $3, 'staff', 'draft', $4, $5, $6, $7, $8, null, null, $9, null, null, 0, $10, $11, 0, 0, array['draft']) returning "id""#
        ),
        &[&ctx.scope.member.store_id, &placeholder, &draft_number, &d.customer, &d.email, &d.phone, &ship, &b_addr, &d.payment_method, &shipping_paise, &none],
    )
    .await?;
    let id: Uuid = row.get(0);
    let lines = write_lines(ctx, id, &d.wants).await?;
    let m = money(&lines, 0, d.shipping_paise)?;
    set_money(ctx, id, &m, d).await?;
    clear_store_credit(ctx, id).await?;
    if let Some(n) = d.note.as_deref().filter(|n| !n.is_empty()) {
        set_note(ctx, id, n).await?;
    }
    Ok((id, number))
}
