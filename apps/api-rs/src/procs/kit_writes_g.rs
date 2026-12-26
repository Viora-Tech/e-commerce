//! Writes, group G (discounts and order edits, pure database): `discounts.create`, `update`,
//! `toggle`, `duplicate`; `orders.updateNote`, `holdFulfillment`, `releaseFulfillment`,
//! `setCourierCharge`, `markDraftSeen`, `changeCustomer` (without copying the contact) and
//! `releaseDraft` (a draft holding no stock). Nothing calls a courier, a gateway, email or
//! WhatsApp. What hands back: whatever Zod's refines on a discount refuse (TS answers the
//! issues), dates (`z.coerce.date`), combo deals, an order with no parcels yet (TS makes them),
//! an order whose loyalty points would move, a draft holding stock, copying the contact on a
//! customer change, a shipment TS cannot find, uppercase uuids. Every success writes the
//! activity row.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::uid_at;
use super::kit_writes_f::{not_found, staff_label};
use super::mo_values::js_trim;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{undefined, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use uuid::Uuid;

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

// ---- Discounts -------------------------------------------------------------------------------

fn num(d: &Value, k: &str) -> Option<i64> {
    d.get(k).and_then(Value::as_i64)
}

fn ids_of(d: &Value, k: &str) -> Vec<String> {
    d.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
}

/// `DiscountInputSchema`'s superRefine (with `checkProductValues` and `checkType`): any issue
/// hands back, TS answers it.
pub(super) fn discount_refine(d: &Value) -> R<()> {
    let refuse = |why: &str| Err(back(format!("discount: {why} (Zod's superRefine, TS answers)")));
    let kind = s_at(d, "kind").unwrap_or_default();
    let method = s_at(d, "method").unwrap_or_default();
    let applies = s_at(d, "appliesTo").unwrap_or("all");
    let ty = s_at(d, "type");
    let value = num(d, "value").unwrap_or(0);
    let chosen = ids_of(d, "appliesToIds");
    if kind == "code" && s_at(d, "code").unwrap_or_default().is_empty() {
        return refuse("code missing");
    }
    let per: Vec<(String, i64)> = d
        .get("productValues")
        .and_then(Value::as_object)
        .map(|m| m.iter().map(|(k, v)| (k.clone(), v.as_i64().unwrap_or(0))).collect())
        .unwrap_or_default();
    if per.len() > 500 {
        return refuse("more than 500 products");
    }
    if !per.is_empty() {
        if applies != "products" || method == "free_shipping" {
            return refuse("amounts per product");
        }
        for (id, v) in &per {
            if !chosen.contains(id) || *v < 1 || (method == "percent" && *v > 10_000) {
                return refuse("an amount per product");
            }
        }
        if chosen.iter().any(|id| !per.iter().any(|(k, _)| k == id)) {
            return refuse("a chosen product without an amount");
        }
    } else if ty != Some("combo") {
        if method == "percent" && !(1..=10_000).contains(&value) {
            return refuse("percent range");
        }
        if method == "fixed" && value < 1 {
            return refuse("amount");
        }
    }
    if applies != "all" && chosen.is_empty() {
        return refuse("nothing picked");
    }
    // checkType
    if ty == Some("shipping") && method != "free_shipping" {
        return refuse("type shipping");
    }
    if ty.is_some_and(|t| t != "shipping") && method == "free_shipping" {
        return refuse("free shipping on another type");
    }
    if ty == Some("order") && applies != "all" {
        return refuse("order type");
    }
    if ty == Some("products") && applies == "all" {
        return refuse("products type");
    }
    if ty == Some("gift") && (applies != "products" || method == "free_shipping") {
        return refuse("gift type");
    }
    if ty == Some("combo") && d.get("combos").and_then(Value::as_array).map_or(true, |a| a.is_empty()) {
        return refuse("combo without combos");
    }
    if ty == Some("bxgy") {
        let Some(b) = d.get("bxgy").filter(|b| b.is_object()) else {
            return refuse("bxgy missing");
        };
        let buys = &b["buys"];
        let low = if buys["kind"] == "quantity" { buys["quantity"].as_i64().unwrap_or(0) < 1 } else { buys["amountPaise"].as_i64().unwrap_or(0) < 1 };
        if low {
            return refuse("bxgy buys");
        }
    }
    let elig = s_at(d, "customerEligibility").unwrap_or("all");
    if (elig == "segments" || elig == "customers") && ids_of(d, "eligibleIds").is_empty() {
        return refuse("eligibility");
    }
    if d.get("minSubtotalPaise").is_some_and(|v| !v.is_null()) && d.get("minQuantity").is_some_and(|v| !v.is_null()) {
        return refuse("minimum amount and quantity");
    }
    if d.get("combos").is_some_and(|c| c.as_array().is_some_and(|a| !a.is_empty())) {
        return Err(back("combo deal (its refine)"));
    }
    Ok(())
}

/// The `discount` columns `toRow` writes, in order, with their values.
pub(super) struct DiscountRow {
    pub(super) title: String,
    pub(super) kind: String,
    pub(super) code: Option<String>,
    pub(super) method: String,
    pub(super) value: i32,
    pub(super) min_subtotal: Option<i32>,
    pub(super) min_quantity: Option<i32>,
    pub(super) applies_to: String,
    pub(super) applies_to_ids: Value,
    pub(super) product_values: Option<Value>,
    pub(super) ty: String,
    pub(super) bxgy: Option<Value>,
    pub(super) combos: Option<Value>,
    pub(super) shipping_states: Value,
    pub(super) max_shipping: Option<i32>,
    pub(super) eligibility: String,
    pub(super) eligible_ids: Value,
    pub(super) combines_with: Value,
    pub(super) usage_limit: Option<i32>,
    pub(super) usage_per_customer: Option<i32>,
    pub(super) status: String,
}

fn opt_i32(d: &Value, k: &str) -> Option<i32> {
    d.get(k).and_then(Value::as_i64).map(|n| n as i32)
}

/// `toRow` (services/discount.service.ts).
pub(super) fn to_row(d: &Value) -> DiscountRow {
    let method = s_at(d, "method").unwrap_or_default().to_string();
    let applies = s_at(d, "appliesTo").unwrap_or("all").to_string();
    let chosen = ids_of(d, "appliesToIds");
    let product_values = if applies != "products" || method == "free_shipping" {
        None
    } else {
        d.get("productValues").and_then(Value::as_object).filter(|m| !m.is_empty()).map(|m| {
            Value::Object(m.iter().filter(|(k, _)| chosen.contains(k)).map(|(k, v)| (k.clone(), v.clone())).collect::<Map<_, _>>())
        })
    };
    let ty = match s_at(d, "type") {
        Some(t) => t.to_string(),
        None if method == "free_shipping" => "shipping".into(),
        None if applies == "all" => "order".into(),
        None => "products".into(),
    };
    let kind = s_at(d, "kind").unwrap_or_default().to_string();
    let code = if kind == "code" { s_at(d, "code").filter(|c| !c.is_empty()).map(|c| js_trim(c).to_ascii_uppercase()) } else { None };
    let value = if method == "free_shipping" || product_values.is_some() || ty == "combo" { 0 } else { num(d, "value").unwrap_or(0) as i32 };
    let elig = s_at(d, "customerEligibility").unwrap_or("all").to_string();
    let lists = elig == "segments" || elig == "customers";
    DiscountRow {
        title: s_at(d, "title").unwrap_or_default().to_string(),
        kind,
        code,
        method,
        value,
        min_subtotal: opt_i32(d, "minSubtotalPaise"),
        min_quantity: opt_i32(d, "minQuantity"),
        applies_to_ids: if applies == "all" { json!([]) } else { json!(chosen) },
        applies_to: applies,
        product_values,
        bxgy: if ty == "bxgy" { d.get("bxgy").filter(|b| !b.is_null()).cloned() } else { None },
        combos: if ty == "combo" { d.get("combos").filter(|b| !b.is_null()).cloned() } else { None },
        shipping_states: if ty == "shipping" { d.get("shippingStates").cloned().unwrap_or(json!([])) } else { json!([]) },
        max_shipping: if ty == "shipping" { opt_i32(d, "maxShippingPaise") } else { None },
        ty,
        eligible_ids: if lists { d.get("eligibleIds").cloned().unwrap_or(json!([])) } else { json!([]) },
        eligibility: elig,
        combines_with: d.get("combinesWith").cloned().unwrap_or(json!({ "products": false, "order": false, "shipping": false })),
        usage_limit: opt_i32(d, "usageLimit"),
        usage_per_customer: opt_i32(d, "usagePerCustomer"),
        status: s_at(d, "status").unwrap_or("active").to_string(),
    }
}

/// `assertCodeFree`: CONFLICT "Code X is already in use".
pub(super) async fn assert_code_free(ctx: &Ctx<'_>, code: &Option<String>, except: Option<Uuid>) -> R<()> {
    let Some(code) = code else { return Ok(()) };
    let clash = query_opt_c(ctx, r#"select "id" from "discount" where "discount"."code" = $1 limit 1"#, &[code]).await?;
    if let Some(r) = clash {
        if Some(r.get::<_, Uuid>(0)) != except {
            return Err(Out::Err(RpcError::new("CONFLICT", 409, format!("Code {code} is already in use"))));
        }
    }
    Ok(())
}

/// `assertNotManaged`: an app's discount is changed in that app (PRECONDITION_FAILED).
pub(super) async fn assert_not_managed(ctx: &Ctx<'_>, id: Uuid) -> R<()> {
    let managed: Option<String> = query_opt_c(ctx, r#"select "managed_by" from "discount" where "discount"."id" = $1"#, &[&id]).await?.and_then(|r| r.get(0));
    if let Some(m) = managed.filter(|m| !m.is_empty()) {
        let app = if m == "quantity-breaks" { "Quantity breaks" } else { "Cart drawer" };
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, format!("This discount belongs to the {app} app. Change it there."))));
    }
    Ok(())
}

async fn write_discount(ctx: &Ctx<'_>, d: &Value, id: Option<Uuid>) -> R<V> {
    discount_refine(d)?;
    let r = to_row(d);
    assert_code_free(ctx, &r.code, id).await?;
    let cols = returning_list(ctx, "discount").await?;
    let store = ctx.scope.member.store_id;
    let at = now();
    let none_ts: Option<chrono::DateTime<chrono::Utc>> = None;
    let p: [&(dyn tokio_postgres::types::ToSql + Sync); 25] = [
        &store, &r.title, &r.kind, &r.code, &r.method, &r.value, &r.min_subtotal, &r.min_quantity, &r.applies_to, &r.applies_to_ids, &r.product_values, &r.ty, &r.bxgy, &r.combos,
        &r.shipping_states, &r.max_shipping, &r.eligibility, &r.eligible_ids, &r.combines_with, &r.usage_limit, &r.usage_per_customer, &none_ts, &none_ts, &r.status, &at,
    ];
    let row = match id {
        None => Some(
            query_one_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
                &format!(r#"insert into "discount" ("id", "store_id", "title", "kind", "code", "method", "value", "min_subtotal_paise", "min_quantity", "applies_to", "applies_to_ids", "product_values", "type", "bxgy", "combos", "shipping_states", "max_shipping_paise", "customer_eligibility", "eligible_ids", "combines_with", "usage_limit", "usage_per_customer", "starts_at", "ends_at", "status", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25) returning {cols}"#),
                &p,
            )
            .await?,
        ),
        Some(id) => {
            let mut q: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = p.to_vec();
            q.push(&id);
            query_opt_c(
                ctx,
                // rust-api-ok: the column list is built from the table
                &format!(r#"update "discount" set "store_id" = $1, "title" = $2, "kind" = $3, "code" = $4, "method" = $5, "value" = $6, "min_subtotal_paise" = $7, "min_quantity" = $8, "applies_to" = $9, "applies_to_ids" = $10, "product_values" = $11, "type" = $12, "bxgy" = $13, "combos" = $14, "shipping_states" = $15, "max_shipping_paise" = $16, "customer_eligibility" = $17, "eligible_ids" = $18, "combines_with" = $19, "usage_limit" = $20, "usage_per_customer" = $21, "starts_at" = $22, "ends_at" = $23, "status" = $24, "updated_at" = $25 where "discount"."id" = $26 returning {cols}"#),
                &q,
            )
            .await?
        }
    };
    Ok(row.map(|r| row_v(&r)).unwrap_or(V::Null))
}

/// `discounts.create`.
pub async fn discounts_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let d = parse_in(zprog!("in_discounts_create"), &i)?;
    let out = write_discount(ctx, &d, None).await?;
    record_change(ctx, "discounts.create", &i, &out).await;
    Ok(out)
}

/// `discounts.update`.
pub async fn discounts_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_discounts_update"), &i)?;
    let id = uid_at(&input, "id")?;
    assert_not_managed(ctx, id).await?;
    let out = write_discount(ctx, input.get("data").unwrap_or(&Value::Null), Some(id)).await?;
    record_change(ctx, "discounts.update", &i, &out).await;
    Ok(out)
}

/// `discounts.toggle`: active or disabled; the row, or null.
pub async fn discounts_toggle(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_discounts_toggle"), &i)?;
    let id = uid_at(&input, "id")?;
    let status = s_at(&input, "status").unwrap_or_default().to_string();
    assert_not_managed(ctx, id).await?;
    let cols = returning_list(ctx, "discount").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: the column list is built from the table
        &format!(r#"update "discount" set "status" = $1, "updated_at" = $2 where "discount"."id" = $3 returning {cols}"#),
        &[&status, &now(), &id],
    )
    .await?;
    let out = row.map(|r| row_v(&r)).unwrap_or(V::Null);
    record_change(ctx, "discounts.toggle", &i, &out).await;
    Ok(out)
}

/// `discounts.duplicate`: a paused copy, "(copy)" on the title, the code suffixed until free.
pub async fn discounts_duplicate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_po_id"), &i)?;
    let id = uid_at(&input, "id")?;
    let src = query_opt_c(ctx, r#"select "title", "code", "managed_by", jsonb_array_length(coalesce("tiers", '[]'::jsonb)) from "discount" where "discount"."id" = $1"#, &[&id]).await?;
    let out = match src {
        None => V::Null,
        Some(s) => {
            let managed: Option<String> = s.get(2);
            if managed.is_some_and(|m| !m.is_empty()) && s.get::<_, i32>(3) > 0 {
                return Err(back("a quantity deal's tiers (TS throws DiscountManaged)"));
            }
            let title: String = s.get(0);
            let code = match s.get::<_, Option<String>>(1).filter(|c| !c.is_empty()) {
                None => None,
                Some(c) => {
                    let base = format!("{c}-COPY");
                    let mut code = base.clone();
                    let mut n = 2;
                    while query_opt_c(ctx, r#"select "id" from "discount" where "discount"."code" = $1 limit 1"#, &[&code]).await?.is_some() {
                        code = format!("{base}{n}");
                        n += 1;
                    }
                    Some(code)
                }
            };
            // rust-api-ok: no rows (limit 0), only the column names for the copy
            let st = ctx.tx.prepare(r#"select * from "discount" limit 0"#).await.map_err(super::db_err)?;
            let skip = ["id", "used_count", "created_at", "title", "code", "managed_by", "status", "updated_at"];
            let kept: Vec<String> = st.columns().iter().map(|c| c.name().to_string()).filter(|n| !skip.contains(&n.as_str())).map(|n| format!(r#""{n}""#)).collect();
            let kept = kept.join(", ");
            let cols = returning_list(ctx, "discount").await?;
            let row = query_one_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL and the column lists are built from the table
                &format!(r#"insert into "discount" ("id", {kept}, "title", "code", "managed_by", "used_count", "status", "updated_at") select {NEW_ID_SQL}, {kept}, $2, $3, null, 0, 'disabled', $4 from "discount" where "discount"."id" = $1 returning {cols}"#),
                &[&id, &format!("{title} (copy)"), &code, &now()],
            )
            .await?;
            row_v(&row)
        }
    };
    record_change(ctx, "discounts.duplicate", &i, &out).await;
    Ok(out)
}

// ---- Order notes, holds, charges ------------------------------------------------------------

/// `orders.updateNote`: add, change or clear the order's note, with a timeline line.
pub async fn orders_update_note(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_update_note"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let raw = s_at(&input, "note").unwrap_or_default();
    if !raw.is_ascii() {
        return Err(back("non-ASCII note (JS trims and slices by UTF-16)"));
    }
    let store = ctx.scope.member.store_id;
    let o = query_opt_c(ctx, r#"select "customer_note", "status" from "order" where ("order"."store_id" = $1 and "order"."id" = $2) for update"#, &[&store, &order]).await?;
    let Some(o) = o.filter(|o| o.get::<_, String>(1) != "draft") else {
        return Err(not_found("Order not found"));
    };
    let t = js_trim(raw);
    let note = Some(t[..t.len().min(1000)].to_string()).filter(|s| !s.is_empty());
    let before: Option<String> = o.get(0);
    if before.as_deref().map(js_trim).filter(|s| !s.is_empty()) == note.as_deref() {
        let out = V::obj().set("note", note.map(V::S).unwrap_or(V::Null)).set("changed", false).build();
        record_change(ctx, "orders.updateNote", &i, &out).await;
        return Ok(out);
    }
    exec_c(ctx, r#"update "order" set "customer_note" = $1 where ("order"."store_id" = $2 and "order"."id" = $3)"#, &[&note, &store, &order]).await?;
    let body = if note.is_some() { "Note updated" } else { "Note removed" };
    order_note(ctx, order, body, &ctx.session.email).await?;
    let out = V::obj().set("note", note.map(V::S).unwrap_or(V::Null)).set("changed", true).build();
    record_change(ctx, "orders.updateNote", &i, &out).await;
    Ok(out)
}

async fn order_note(ctx: &Ctx<'_>, order: Uuid, body: &str, author: &str) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&ctx.scope.member.store_id, &order, &body, &author],
    )
    .await?;
    Ok(())
}

fn hold_words(code: &str, note: Option<&str>) -> String {
    let picked = match code {
        "awaiting_stock" => "Awaiting stock",
        "address_check" => "Address check",
        "payment_check" => "Payment check",
        "customer_request" => "Customer request",
        _ => "Other",
    };
    match note {
        Some(n) => format!("{picked}: {n}"),
        None => picked.to_string(),
    }
}

/// `orders.holdFulfillment`: every unshipped parcel held with a reason.
pub async fn orders_hold(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_hold"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let imported: Option<String> = query_opt_c(ctx, r#"select "imported_from" from "order" where "order"."id" = $1"#, &[&order]).await?.and_then(|r| r.get(0));
    if imported.is_some() {
        return Err(bad("This order was imported and is read-only. Notes and tags can still be changed."));
    }
    let Some(o) = query_opt_c(ctx, r#"select "number", "status", "fulfillment_status", "imported_from" from "order" where "order"."id" = $1 for update"#, &[&order]).await? else {
        return Err(bad("This order cannot be put on hold: it was not found"));
    };
    let number: i32 = o.get(0);
    let status: String = o.get(1);
    let fulfil: String = o.get(2);
    let imp: Option<String> = o.get(3);
    let holdable = imp.is_none() && status == "open" && (fulfil == "unfulfilled" || fulfil == "partially_fulfilled");
    if !holdable {
        return Err(bad(format!("Order #{number} cannot be put on hold: nothing is left to ship")));
    }
    if query_opt_c(ctx, r#"select "id" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 limit 1"#, &[&order]).await?.is_none() {
        return Err(back("an order without parcels (TS makes them first)"));
    }
    let code = s_at(&input, "reason").unwrap_or_default().to_string();
    let note = s_at(&input, "note").map(js_trim).filter(|s| !s.is_empty()).map(String::from);
    let author = staff_label(ctx);
    let at = now();
    let held = query_c(
        ctx,
        r#"update "fulfillment_order" set "held_at" = $1, "hold_reason" = $2, "hold_code" = $3, "held_by" = $4, "updated_at" = $1 where ("fulfillment_order"."order_id" = $5 and "fulfillment_order"."status" in ('open', 'on_hold') and "fulfillment_order"."held_at" is null) returning "id""#,
        &[&at, &note, &code, &author, &order],
    )
    .await?;
    if held.is_empty() {
        return Err(bad(format!("Order #{number} cannot be put on hold: it is already on hold")));
    }
    order_note(ctx, order, &format!("Fulfilment put on hold: {}", hold_words(&code, note.as_deref())), &author).await?;
    outbox(ctx, "order.fulfillment_held", json!({ "orderId": order.to_string() })).await?;
    let out = V::obj().set("held", held.len() as i64).build();
    record_change(ctx, "orders.holdFulfillment", &i, &out).await;
    Ok(out)
}

/// `orders.releaseFulfillment`: every hold lifted.
pub async fn orders_release(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_release"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let mut n = 0i64;
    if query_opt_c(ctx, r#"select "id" from "order" where "order"."id" = $1 for update"#, &[&order]).await?.is_some() {
        let released = query_c(
            ctx,
            r#"update "fulfillment_order" set "held_at" = null, "hold_reason" = null, "hold_code" = null, "held_by" = null, "updated_at" = $1 where ("fulfillment_order"."order_id" = $2 and "fulfillment_order"."held_at" is not null) returning "id""#,
            &[&now(), &order],
        )
        .await?;
        if !released.is_empty() {
            order_note(ctx, order, "Fulfilment hold released", &staff_label(ctx)).await?;
            outbox(ctx, "order.fulfillment_released", json!({ "orderId": order.to_string() })).await?;
            n = released.len() as i64;
        }
    }
    let out = V::obj().set("released", n).build();
    record_change(ctx, "orders.releaseFulfillment", &i, &out).await;
    Ok(out)
}

/// `orders.setCourierCharge`: what the courier charged for a parcel (null: not known).
pub async fn orders_set_courier_charge(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_set_courier_charge"), &i)?;
    let shipment = uid_at(&input, "shipmentId")?;
    let charge: Option<i32> = input.get("chargePaise").and_then(Value::as_i64).map(|n| n as i32);
    let row = query_opt_c(ctx, r#"update "shipment" set "courier_charge_paise" = $1, "updated_at" = $2 where "shipment"."id" = $3 returning "id""#, &[&charge, &now(), &shipment]).await?;
    if row.is_none() {
        return Err(back("shipment not found (TS throws ShipmentNotFound)"));
    }
    let out = undefined();
    record_change(ctx, "orders.setCourierCharge", &i, &out).await;
    Ok(out)
}

/// `unseenCheckoutDrafts` for the signed-in member.
async fn unseen_drafts(ctx: &Ctx<'_>) -> R<i64> {
    let store = ctx.scope.member.store_id;
    let user = &ctx.scope.member.user_id;
    let seen: Option<chrono::DateTime<chrono::Utc>> = query_opt_c(
        ctx,
        r#"select "drafts_seen_at" from "store_member" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#,
        &[&store, user],
    )
    .await?
    .and_then(|r| r.get(0));
    let n: i64 = query_one_c(
        ctx,
        r#"select count(*) from "order" where ("order"."status" = 'draft' and "order"."draft_source" = 'checkout' and "order"."draft_expired_at" is null and ($1::timestamptz is null or "order"."last_activity_at" > $1) and not exists (select 1 from "draft_seen" s where s.order_id = "order"."id" and s.user_id = $2 and s.seen_at >= "order"."last_activity_at"))"#,
        &[&seen, user],
    )
    .await?
    .get(0);
    Ok(n)
}

/// `orders.markDraftSeen`: true when the member's Drafts badge went down.
pub async fn orders_mark_draft_seen(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_mark_draft_seen"), &i)?;
    let order = uid_at(&input, "id")?;
    let store = ctx.scope.member.store_id;
    let own = query_opt_c(ctx, r#"select "id" from "order" where ("order"."id" = $1 and "order"."store_id" = $2)"#, &[&order, &store]).await?;
    let out = if own.is_none() {
        V::Bool(false)
    } else {
        let before = unseen_drafts(ctx).await?;
        exec_c(
            ctx,
            r#"insert into "draft_seen" ("store_id", "user_id", "order_id", "seen_at") values ($1, $2, $3, $4) on conflict ("store_id", "user_id", "order_id") do update set "seen_at" = $4"#,
            &[&store, &ctx.scope.member.user_id, &order, &now()],
        )
        .await?;
        V::Bool(unseen_drafts(ctx).await? < before)
    };
    record_change(ctx, "orders.markDraftSeen", &i, &out).await;
    Ok(out)
}

/// `orders.releaseDraft` for a draft that holds no stock (one that does hands back).
pub async fn orders_release_draft(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_release_draft"), &i)?;
    let order = uid_at(&input, "id")?;
    let o = query_opt_c(ctx, r#"select "status", "draft_reserved" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let released = match o {
        Some(o) if o.get::<_, String>(0) == "draft" => {
            let held: Option<Value> = o.get(1);
            if held.as_ref().and_then(Value::as_array).is_some_and(|a| !a.is_empty()) {
                return Err(back("a draft holding stock (TS releases it)"));
            }
            true
        }
        _ => false,
    };
    let out = V::obj().set("released", released).build();
    record_change(ctx, "orders.releaseDraft", &i, &out).await;
    Ok(out)
}

// ---- Change customer -------------------------------------------------------------------------

fn label_of(name: Option<String>, email: Option<String>) -> String {
    let n = name.as_deref().map(js_trim).unwrap_or("");
    if !n.is_empty() {
        return n.to_string();
    }
    email.filter(|e| !e.is_empty()).unwrap_or_else(|| "a guest".into())
}

/// `orders.changeCustomer` without `copyContact` (copying hands back).
pub async fn orders_change_customer(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_change_customer"), &i)?;
    if input.get("copyContact").and_then(Value::as_bool) == Some(true) {
        return Err(back("copyContact (TS decrypts the phone and may re-tax the order)"));
    }
    // The "also" grant on customers, and any approval tick on it, as TS's guard sees them.
    if !ctx.scope.can("customers.write") {
        return Err(back("also-needs: customers.write is missing (TS answers FORBIDDEN)"));
    }
    if ctx.scope.must_ask("customers.write") {
        return Err(back("needs approval (TS queues it)"));
    }
    let order = uid_at(&input, "orderId")?;
    let to_id = uid_at(&input, "customerId")?;
    let Some(o) = query_opt_c(ctx, r#"select "number", "customer_id" from "order" where "order"."id" = $1 for update"#, &[&order]).await? else {
        return Err(not_found("Order not found"));
    };
    let number: i32 = o.get(0);
    let from_id: Option<Uuid> = o.get(1);
    let Some(to) = query_opt_c(
        ctx,
        r#"select "id", "name", "email" from "customer" where ("customer"."id" = $1 and "customer"."anonymised_at" is null and "customer"."merged_into_id" is null)"#,
        &[&to_id],
    )
    .await?
    else {
        return Err(not_found("Customer not found"));
    };
    let from_v = from_id.map(|f| V::S(f.to_string())).unwrap_or(V::Null);
    if from_id == Some(to_id) {
        let out = V::obj().set("changed", false).set("fromCustomerId", from_v).set("copied", V::A(vec![])).build();
        record_change(ctx, "orders.changeCustomer", &i, &out).await;
        return Ok(out);
    }
    if let Some(f) = from_id {
        let credit = query_opt_c(ctx, r#"select "id" from "store_credit_entry" where ("store_credit_entry"."order_id" = $1 and "store_credit_entry"."customer_id" = $2) limit 1"#, &[&order, &f]).await?;
        if credit.is_some() {
            return Err(bad("This order used the current customer's store credit, so it stays with them. Merge the two customers instead."));
        }
    }
    let from = match from_id {
        Some(f) => query_opt_c(ctx, r#"select "name", "email" from "customer" where "customer"."id" = $1"#, &[&f]).await?,
        None => None,
    };
    let from_label = label_of(from.as_ref().and_then(|r| r.get(0)), from.as_ref().and_then(|r| r.get(1)));
    let to_label = label_of(to.get(1), to.get(2));
    exec_c(ctx, r#"update "order" set "customer_id" = $1 where "order"."id" = $2"#, &[&to_id, &order]).await?;
    exec_c(ctx, r#"update "discount_usage" set "customer_id" = $1 where "discount_usage"."order_id" = $2"#, &[&to_id, &order]).await?;
    if let Some(f) = from_id {
        exec_c(
            ctx,
            r#"update "loyalty_referral" set "status" = 'pending', "friend_order_id" = null, "available_at" = null where ("loyalty_referral"."friend_order_id" = $1 and "loyalty_referral"."friend_id" = $2 and "loyalty_referral"."status" = 'friend_ordered')"#,
            &[&order, &f],
        )
        .await?;
        let waiting = query_opt_c(
            ctx,
            r#"select "id" from "loyalty_entry" where ("loyalty_entry"."order_id" = $1 and "loyalty_entry"."customer_id" = $2 and "loyalty_entry"."status" = 'pending') limit 1"#,
            &[&order, &f],
        )
        .await?;
        if waiting.is_some() {
            return Err(back("loyalty points waiting on the order (TS moves them)"));
        }
    }
    let store = ctx.scope.member.store_id;
    exec_c(ctx, "update affiliate_commission set customer_id = $1 where store_id = $2 and order_id = $3", &[&to_id, &store, &order]).await?;
    let author = ctx.session.email.clone();
    order_note(ctx, order, &format!("Customer changed from {from_label} to {to_label}"), &author).await?;
    let to_note = format!("Order #{number} moved here from {from_label}");
    match from_id {
        Some(f) => {
            let from_note = format!("Order #{number} moved to {to_label}");
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "customer_note" ("id", "store_id", "customer_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $6), ({NEW_ID_SQL}, $1, $4, $5, $6)"#),
                &[&store, &to_id, &to_note, &f, &from_note, &author],
            )
            .await?;
        }
        None => {
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "customer_note" ("id", "store_id", "customer_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
                &[&store, &to_id, &to_note, &author],
            )
            .await?;
        }
    }
    outbox(ctx, "customer.updated", json!({ "customerId": to_id.to_string() })).await?;
    if let Some(f) = from_id {
        outbox(ctx, "customer.updated", json!({ "customerId": f.to_string() })).await?;
    }
    let out = V::obj().set("changed", true).set("fromCustomerId", from_v).set("copied", V::A(vec![])).build();
    record_change(ctx, "orders.changeCustomer", &i, &out).await;
    Ok(out)
}

// ---- WhatsApp chat notes ---------------------------------------------------------------------

/// `noteWhatsappChat`: "Opened WhatsApp chat (…)" on an order's or a customer's timeline.
async fn note_whatsapp(ctx: &Ctx<'_>, kind: &str, id: Uuid, template: &str) -> R<bool> {
    let label = match template {
        "payment" => "payment link",
        "order_confirmation" => "order confirmation",
        "shipping_update" => "shipping update",
        "cart_recovery" => "cart recovery",
        "blank" => "blank message",
        _ => return Err(back("template")),
    };
    let body = format!("Opened WhatsApp chat ({label}).");
    let author = ctx.session.email.clone();
    if kind == "order" {
        if query_opt_c(ctx, r#"select "id" from "order" where "order"."id" = $1"#, &[&id]).await?.is_none() {
            return Ok(false);
        }
        order_note(ctx, id, &body, &author).await?;
        return Ok(true);
    }
    let customer: Option<Uuid> = if kind == "checkout" {
        query_opt_c(ctx, r#"select "customer_id" from "cart" where "cart"."id" = $1"#, &[&id]).await?.and_then(|r| r.get(0))
    } else {
        query_opt_c(ctx, r#"select "id" from "customer" where "customer"."id" = $1"#, &[&id]).await?.map(|r| r.get(0))
    };
    let Some(customer) = customer else { return Ok(false) };
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "customer_note" ("id", "store_id", "customer_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&ctx.scope.member.store_id, &customer, &body, &author],
    )
    .await?;
    Ok(true)
}

/// `customers.noteWhatsappChat`.
pub async fn customers_note_whatsapp(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_customers_note_whatsapp"), &i)?;
    let id = uid_at(&input, "id")?;
    let noted = note_whatsapp(ctx, "customer", id, s_at(&input, "template").unwrap_or_default()).await?;
    let out = V::obj().set("noted", noted).build();
    record_change(ctx, "customers.noteWhatsappChat", &i, &out).await;
    Ok(out)
}

/// `orders.noteWhatsappChat` (an order, or a checkout's signed-in customer).
pub async fn orders_note_whatsapp(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_note_whatsapp"), &i)?;
    let id = uid_at(&input, "id")?;
    let kind = s_at(&input, "kind").unwrap_or_default().to_string();
    let noted = note_whatsapp(ctx, &kind, id, s_at(&input, "template").unwrap_or_default()).await?;
    let out = V::obj().set("noted", noted).build();
    record_change(ctx, "orders.noteWhatsappChat", &i, &out).await;
    Ok(out)
}
