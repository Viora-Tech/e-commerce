//! Finance, purchasing (finance3): purchase documents, purchase charges, the purchase order
//! email's refusals, monthly expenses and the profit cost rates.
//!
//! - `purchaseCharges.add` / `.update` / `.remove` (core inventory/charges.ts) with the full
//!   `recost` of inventory/costing.ts: the group's charges split again (`landed_cost::compute`),
//!   the splits stored, each line's goods and landed unit cost written and received stock
//!   revalued (`revalueVariant`). `InventoryError`s answer 400 with `data.code`, as the routers'
//!   `friendly` does.
//! - `purchaseDocuments.apply` (inventory/document-apply.ts): the refusals, the rate onto the
//!   document's order (or a shipment's one order), the Bill of Entry, the charges and the
//!   applied mark. Draft lines go through `savePurchaseOrder` and hand back; so does a rate onto a
//!   shipment holding several orders (TS recosts them in the order Postgres returns them).
//! - `purchaseDocuments.reset`, `.delete` (the file removed from the store's S3/R2 bucket,
//!   storage.rs; the local folder hands back), `.review` for a document the AI has not read
//!   (`extracted` empty; a read one hands back: `parseExtracted` and the matching stay in TS),
//!   `.download` (the refusal only; reading the file hands back), `.read` (AI and a queue:
//!   hands back whole). `.upload` is in purchase_upload.rs.
//! - `purchaseOrders.email`: PO_NOT_FOUND and PO_CANCELLED; the send hands back. `.pdf` hands
//!   back whole (no PDF renderer here).
//! - `monthlyExpenses.create` / `.update` / `.delete` (finance/monthly-expense-service.ts): a
//!   `CommerceError` there is not mapped by the router, so it is a 500.
//! - `profitCosts.save` (`saveProfitCosts`): the rates under `store.apps.settings.core.profit`.
//!
//! Refines the Zod programs cannot express (the exchange rate, one owner, credits only for goods
//! adjustments, split lines picked, unique products, a rate with its currency) are checked here
//! and hand back when refused: TS answers Zod's own 400.
use super::kit_writes_a::{back, now, or_null, parse_in, s_at, uuid_at};
use super::kit_writes_c::inventory_error;
use super::landed_cost::{self, Group};
use super::writes::{record_change, NEW_ID_SQL};
use super::{cell, exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::{undefined, Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use uuid::Uuid;

const SAFE: i128 = 9_007_199_254_740_991;

/// A plain thrown `Error` (here a `CommerceError` the router does not map): a 500.
fn internal() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

/// A Zod `.int()` value from the parsed input (`5.0` reads as 5, as in JS).
fn int_of(v: Option<&Value>) -> Option<i64> {
    let v = v?;
    if let Some(n) = v.as_i64() {
        return Some(n);
    }
    let f = v.as_f64()?;
    (f.fract() == 0.0 && f.abs() <= SAFE as f64).then_some(f as i64)
}

fn int_at(v: &Value, k: &str) -> R<i64> {
    int_of(v.get(k)).ok_or_else(|| back(format!("input: {k}")))
}

/// `FxRateSchema`'s refine: `/^\d{1,9}(\.\d{1,6})?$/` and above zero (`parseFxRate`).
fn fx_ok(t: &str) -> bool {
    let (whole, frac) = match t.split_once('.') {
        Some((a, b)) => (a, Some(b)),
        None => (t, None),
    };
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || whole.len() > 9 {
        return false;
    }
    if let Some(f) = frac {
        if !digits(f) || f.len() > 6 {
            return false;
        }
    }
    let w: i128 = whole.parse().unwrap_or(0);
    let f: i128 = format!("{:0<6}", frac.unwrap_or("")).parse().unwrap_or(0);
    w * 1_000_000 + f > 0
}

/// A month key as text (`2026-10`) from a stored date (`2026-10-01`): JS `slice(0, 7)`.
fn month_of(d: &str) -> String {
    d.get(..7).unwrap_or(d).to_string()
}

// ---- Costing (inventory/costing.ts) -----------------------------------------------------------

#[derive(Clone, Copy)]
enum Owner {
    Po(Uuid),
    Shipment(Uuid),
}

/// `lockCostingGroup`: the order (or shipment) read, the shipment row locked, then its orders by
/// id; cancelled orders are left out of the group.
async fn lock_group(ctx: &Ctx<'_>, owner: &Owner) -> R<Group> {
    let (shipment, solo) = match owner {
        Owner::Po(p) => {
            let row = query_opt_c(ctx, r#"select "id", "inbound_shipment_id" from "purchase_order" where "purchase_order"."id" = $1"#, &[p])
                .await?
                .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
            (row.get::<_, Option<Uuid>>(1), Some(row.get::<_, Uuid>(0)))
        }
        Owner::Shipment(s) => (Some(*s), None),
    };
    if let Some(s) = shipment {
        if query_opt_c(ctx, r#"select "id" from "inbound_shipment" where "inbound_shipment"."id" = $1 for update"#, &[&s]).await?.is_none() {
            return Err(inventory_error("SHIPMENT_NOT_FOUND", "Inbound shipment not found"));
        }
    }
    let rows = match shipment {
        Some(s) => {
            query_c(
                ctx,
                // rust-api-ok: one shipment's orders
                r#"select "id", "status" from "purchase_order" where "purchase_order"."inbound_shipment_id" = $1 order by "purchase_order"."id" asc for update"#,
                &[&s],
            )
            .await?
        }
        None => query_c(ctx, r#"select "id", "status" from "purchase_order" where "purchase_order"."id" = $1 order by "purchase_order"."id" asc for update"#, &[&solo]).await?,
    };
    Ok(Group { shipment, orders: rows.iter().filter(|r| r.get::<_, String>(1) != "cancelled").map(|r| r.get(0)).collect() })
}

/// `revalueVariant` (a null cost stays null, so no sale cost is ever filled from here).
async fn revalue(ctx: &Ctx<'_>, variant: &Uuid, delta: i64, units: i64) -> R<()> {
    let div_round = super::kit_batch10::div_round;
    let Some(v) = query_opt_c(ctx, r#"select "cost_paise" from "variant" where "variant"."id" = $1 for update"#, &[variant]).await? else {
        return Ok(());
    };
    let cost: Option<i32> = v.get(0);
    let on_hand: i64 = query_one_c(ctx, r#"select coalesce(sum("inventory_level"."on_hand"), 0)::bigint from "inventory_level" where "inventory_level"."variant_id" = $1"#, &[variant]).await?.get(0);
    let Some(c) = cost else { return Ok(()) };
    if delta == 0 || units <= 0 || on_hand <= 0 {
        return Ok(());
    }
    let covered = i128::from(on_hand.min(units));
    let applied = div_round(i128::from(delta) * covered, i128::from(units));
    let next = div_round(i128::from(on_hand) * i128::from(c) + applied, i128::from(on_hand)).max(0);
    let next = i32::try_from(next).map_err(|_| back("cost outside int"))?;
    if next != c {
        exec_c(ctx, r#"update "variant" set "cost_paise" = $1 where "variant"."id" = $2"#, &[&next, variant]).await?;
    }
    Ok(())
}

/// `recost`: split the group's charges again, store the splits, each line's goods and landed
/// unit cost, and revalue stock already received at another cost.
async fn recost(ctx: &Ctx<'_>, g: &Group) -> R<()> {
    let (lines, charges) = landed_cost::load_costing(ctx, g).await?;
    let (costs, allocs, _warnings) = landed_cost::compute(&lines, &charges)?;
    let store = ctx.scope.member.store_id;
    if !charges.is_empty() {
        let ids: Vec<Uuid> = charges.iter().map(|c| c.id.parse::<Uuid>()).collect::<Result<_, _>>().map_err(|_| back("charge id"))?;
        exec_c(ctx, r#"delete from "purchase_charge_split" where "purchase_charge_split"."charge_id" = any($1)"#, &[&ids]).await?;
        let sql = format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are bound
            r#"insert into "purchase_charge_split" ("id", "store_id", "charge_id", "purchase_order_line_id", "amount_paise") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#
        );
        for (cid, a) in ids.iter().zip(&allocs) {
            for (lid, amt) in &a.splits {
                if *amt == 0 {
                    continue;
                }
                let l: Uuid = lid.parse().map_err(|_| back("line id"))?;
                exec_c(ctx, &sql, &[&store, cid, &l, amt]).await?;
            }
        }
    }
    let line_ids: Vec<Uuid> = lines.iter().map(|l| l.id.parse::<Uuid>()).collect::<Result<_, _>>().map_err(|_| back("line id"))?;
    let mut state: HashMap<Uuid, (i64, Option<i64>, i64, i64)> = HashMap::new();
    if !line_ids.is_empty() {
        let rows = query_c(
            ctx,
            // rust-api-ok: one costing group's lines
            r#"select "id", "unit_cost_paise", "landed_unit_cost_paise", "costed_units", "booked_cost_paise" from "purchase_order_line" where "purchase_order_line"."id" = any($1)"#,
            &[&line_ids],
        )
        .await?;
        for r in &rows {
            state.insert(r.get(0), (i64::from(r.get::<_, i32>(1)), r.get::<_, Option<i32>>(2).map(i64::from), i64::from(r.get::<_, i32>(3)), r.get::<_, i64>(4)));
        }
    }
    for ((l, c), id) in lines.iter().zip(&costs).zip(&line_ids) {
        let (unit_was, landed_was, costed, booked_was) = state.get(id).copied().ok_or_else(|| back("line state"))?;
        if l.quantity <= 0 {
            return Err(back("divRound by a quantity of 0 (TS throws)"));
        }
        let unit = super::kit_batch10::div_round(i128::from(l.goods), i128::from(l.quantity)) as i64;
        let booked = costed * c.landed_unit;
        let delta = booked - booked_was;
        if delta != 0 && costed > 0 {
            revalue(ctx, &l.variant, delta, costed).await?;
        }
        if unit != unit_was || Some(c.landed_unit) != landed_was || booked != booked_was {
            let u = i32::try_from(unit).map_err(|_| back("cost outside int"))?;
            let ld = i32::try_from(c.landed_unit).map_err(|_| back("cost outside int"))?;
            exec_c(
                ctx,
                r#"update "purchase_order_line" set "unit_cost_paise" = $1, "landed_unit_cost_paise" = $2, "booked_cost_paise" = $3 where "purchase_order_line"."id" = $4"#,
                &[&u, &ld, &booked, id],
            )
            .await?;
        }
    }
    Ok(())
}

// ---- Purchase charges (inventory/charges.ts) --------------------------------------------------

/// One charge's fields after `ChargeFieldsSchema` (with its refines checked).
struct ChargeIn {
    kind: String,
    amount_minor: i64,
    currency: String,
    fx_rate: String,
    gst_paise: i64,
    recoverable: Option<bool>,
    split_method: Option<String>,
    split_line_ids: Option<Vec<String>>,
    manual: Option<Vec<(String, i64)>>,
    payee: Option<String>,
    note: Option<String>,
    incurred_at: Option<String>,
}

fn charge_in(v: &Value) -> R<ChargeIn> {
    let kind = s_at(v, "kind").ok_or_else(|| back("input: kind"))?.to_string();
    let amount_minor = int_at(v, "amountMinor")?;
    let currency = s_at(v, "currency").unwrap_or("INR").to_string();
    let fx_rate = s_at(v, "fxRate").unwrap_or("1").to_string();
    if !fx_ok(&fx_rate) {
        return Err(back("input: zod refuses the exchange rate (TS answers)"));
    }
    let split_line_ids = match v.get("splitLineIds") {
        Some(Value::Array(xs)) => Some(xs.iter().map(|x| x.as_str().map(String::from).ok_or_else(|| back("input: splitLineIds"))).collect::<R<Vec<_>>>()?),
        _ => None,
    };
    let manual = match v.get("manualSplits") {
        Some(Value::Array(xs)) => Some(
            xs.iter()
                .map(|x| -> R<(String, i64)> { Ok((s_at(x, "lineId").ok_or_else(|| back("input: manualSplits"))?.to_string(), int_at(x, "amountPaise")?)) })
                .collect::<R<Vec<_>>>()?,
        ),
        _ => None,
    };
    let c = ChargeIn {
        kind,
        amount_minor,
        currency,
        fx_rate,
        gst_paise: int_of(v.get("gstPaise")).unwrap_or(0),
        recoverable: v.get("recoverable").and_then(Value::as_bool),
        split_method: s_at(v, "splitMethod").map(String::from),
        split_line_ids,
        manual,
        payee: or_null(v, "payee"),
        note: or_null(v, "note"),
        incurred_at: s_at(v, "incurredAt").map(String::from),
    };
    // creditOnlyForGoods, splitHasLines.
    if c.amount_minor < 0 && c.kind != "goods_adjustment" {
        return Err(back("input: zod refuses a credit that is not a goods adjustment (TS answers)"));
    }
    let method = c.split_method.as_deref();
    if (method == Some("specific_lines") && c.split_line_ids.as_ref().map_or(0, Vec::len) == 0) || (method == Some("manual") && c.manual.as_ref().map_or(0, Vec::len) == 0) {
        return Err(back("input: zod refuses a split with no lines (TS answers)"));
    }
    Ok(c)
}

/// `assertOwner`: read under RLS, so another store's id is "not found".
async fn assert_owner(ctx: &Ctx<'_>, owner: &Owner) -> R<()> {
    match owner {
        Owner::Po(p) => {
            let row = query_opt_c(ctx, r#"select "status" from "purchase_order" where "purchase_order"."id" = $1"#, &[p])
                .await?
                .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
            if row.get::<_, String>(0) == "cancelled" {
                return Err(inventory_error("PO_CANCELLED", "This purchase order is cancelled"));
            }
        }
        Owner::Shipment(s) => {
            if query_opt_c(ctx, r#"select "id" from "inbound_shipment" where "inbound_shipment"."id" = $1"#, &[s]).await?.is_none() {
                return Err(inventory_error("SHIPMENT_NOT_FOUND", "Inbound shipment not found"));
            }
        }
    }
    Ok(())
}

/// `reachableLineIds`: the lines of the order, or of the shipment's live orders (as text, the
/// way TS compares them with the ids it was sent).
async fn reachable(ctx: &Ctx<'_>, owner: &Owner) -> R<Vec<String>> {
    let rows = match owner {
        Owner::Po(p) => {
            query_c(
                ctx,
                // rust-api-ok: one order's lines
                r#"select "purchase_order_line"."id"::text from "purchase_order_line" inner join "purchase_order" on "purchase_order"."id" = "purchase_order_line"."purchase_order_id" where ("purchase_order"."id" = $1 and "purchase_order"."status" <> 'cancelled')"#,
                &[p],
            )
            .await?
        }
        Owner::Shipment(s) => {
            query_c(
                ctx,
                // rust-api-ok: one shipment's lines
                r#"select "purchase_order_line"."id"::text from "purchase_order_line" inner join "purchase_order" on "purchase_order"."id" = "purchase_order_line"."purchase_order_id" where ("purchase_order"."inbound_shipment_id" = $1 and "purchase_order"."status" <> 'cancelled')"#,
                &[s],
            )
            .await?
        }
    };
    Ok(rows.iter().map(|r| r.get(0)).collect())
}

struct Fields {
    fx: String,
    method: String,
    recoverable: bool,
    split_line_ids: Option<Value>,
    manual: Option<Value>,
}

/// `chargeFields`: defaults by kind, INR at rate 1, and split lines the charge can reach.
async fn charge_fields(ctx: &Ctx<'_>, owner: &Owner, c: &ChargeIn) -> R<Fields> {
    let fx = if c.currency == "INR" { "1".to_string() } else { c.fx_rate.clone() };
    let method = c.split_method.clone().unwrap_or_else(|| if c.kind == "freight_insurance" { "by_weight".into() } else { "by_value".into() });
    let reach = reachable(ctx, owner).await?;
    let split_ids: Option<Vec<String>> = (method == "specific_lines").then(|| c.split_line_ids.clone().unwrap_or_default());
    let manual: Option<Vec<(String, i64)>> = (method == "manual").then(|| c.manual.clone().unwrap_or_default());
    let named = split_ids.iter().flatten().chain(manual.iter().flatten().map(|m| &m.0));
    if named.into_iter().any(|id| !reach.contains(id)) {
        return Err(inventory_error("CHARGE_LINE_NOT_FOUND", "One of the lines is not on this order"));
    }
    if let Some(m) = &manual {
        let expected = super::kit_batch10::to_paise(i128::from(c.amount_minor), &c.currency, &fx)?;
        let mut got: i128 = 0;
        for (_, a) in m {
            got += i128::from(*a);
            if got.abs() > SAFE {
                return Err(back("manual splits past 2^53 (JS sums them as floats)"));
            }
        }
        if got != i128::from(expected) {
            return Err(inventory_error("CHARGE_SPLIT_MISMATCH", "The amounts per line must add up to the charge"));
        }
    }
    Ok(Fields {
        fx,
        recoverable: c.recoverable.unwrap_or(c.kind == "customs_igst"),
        split_line_ids: split_ids.map(|v| Value::Array(v.into_iter().map(Value::String).collect())),
        manual: manual.map(|m| Value::Array(m.into_iter().map(|(l, a)| json!({ "lineId": l, "amountPaise": a })).collect())),
        method,
    })
}

/// `addPurchaseCharge`: answers the new charge's id.
async fn add_charge(ctx: &Ctx<'_>, owner: &Owner, c: &ChargeIn) -> R<Uuid> {
    assert_owner(ctx, owner).await?;
    let group = lock_group(ctx, owner).await?;
    let f = charge_fields(ctx, owner, c).await?;
    let (po, shipment) = match owner {
        Owner::Po(p) => (Some(*p), None),
        Owner::Shipment(s) => (None, Some(*s)),
    };
    let sql = format!(
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are bound
        r#"insert into "purchase_charge" ("id", "store_id", "purchase_order_id", "inbound_shipment_id", "kind", "amount_minor", "currency", "fx_rate", "gst_paise", "recoverable", "split_method", "split_line_ids", "manual_splits", "payee", "note", "incurred_at", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7::text::numeric, $8, $9, $10, $11, $12, $13, $14, $15::text::date, $16) returning "id""#
    );
    let row = query_one_c(
        ctx,
        &sql,
        &[
            &ctx.scope.member.store_id,
            &po,
            &shipment,
            &c.kind,
            &c.amount_minor,
            &c.currency,
            &f.fx,
            &c.gst_paise,
            &f.recoverable,
            &f.method,
            &f.split_line_ids,
            &f.manual,
            &c.payee,
            &c.note,
            &c.incurred_at,
            &now(),
        ],
    )
    .await?;
    recost(ctx, &group).await?;
    Ok(row.get(0))
}

/// `loadCharge`: the charge's owner.
async fn load_charge(ctx: &Ctx<'_>, id: &Uuid) -> R<Owner> {
    let row = query_opt_c(ctx, r#"select "purchase_order_id", "inbound_shipment_id" from "purchase_charge" where "purchase_charge"."id" = $1"#, &[id])
        .await?
        .ok_or_else(|| inventory_error("CHARGE_NOT_FOUND", "Charge not found"))?;
    match (row.get::<_, Option<Uuid>>(0), row.get::<_, Option<Uuid>>(1)) {
        (Some(p), _) => Ok(Owner::Po(p)),
        (None, Some(s)) => Ok(Owner::Shipment(s)),
        (None, None) => Err(back("charge without an owner")),
    }
}

/// `purchaseCharges.add`.
pub async fn purchase_charges_add(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_pcharge_add"), &i)?;
    let po = s_at(&p, "purchaseOrderId").filter(|s| !s.is_empty());
    let sh = s_at(&p, "inboundShipmentId").filter(|s| !s.is_empty());
    if u8::from(po.is_some()) + u8::from(sh.is_some()) != 1 {
        return Err(back("input: zod refuses a charge without exactly one owner (TS answers)"));
    }
    let c = charge_in(&p)?;
    let owner = if po.is_some() { Owner::Po(uuid_at(&p, "purchaseOrderId")?) } else { Owner::Shipment(uuid_at(&p, "inboundShipmentId")?) };
    let id = add_charge(ctx, &owner, &c).await?;
    let out = V::S(id.to_string());
    record_change(ctx, "purchaseCharges.add", &i, &out).await;
    Ok(out)
}

/// `purchaseCharges.update`: in place; on received stock the difference revalues what is left.
pub async fn purchase_charges_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_pcharge_update"), &i)?;
    let c = charge_in(&p)?;
    let id = uuid_at(&p, "id")?;
    let owner = load_charge(ctx, &id).await?;
    assert_owner(ctx, &owner).await?;
    let group = lock_group(ctx, &owner).await?;
    let f = charge_fields(ctx, &owner, &c).await?;
    exec_c(
        ctx,
        r#"update "purchase_charge" set "kind" = $1, "amount_minor" = $2, "currency" = $3, "fx_rate" = $4::text::numeric, "gst_paise" = $5, "recoverable" = $6, "split_method" = $7, "split_line_ids" = $8, "manual_splits" = $9, "payee" = $10, "note" = $11, "incurred_at" = $12::text::date, "updated_at" = $13 where "purchase_charge"."id" = $14"#,
        &[&c.kind, &c.amount_minor, &c.currency, &f.fx, &c.gst_paise, &f.recoverable, &f.method, &f.split_line_ids, &f.manual, &c.payee, &c.note, &c.incurred_at, &now(), &id],
    )
    .await?;
    recost(ctx, &group).await?;
    let out = undefined();
    record_change(ctx, "purchaseCharges.update", &i, &out).await;
    Ok(out)
}

/// `purchaseCharges.remove` (no owner check: a cancelled order's charge can still go).
pub async fn purchase_charges_remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_pcharge_remove"), &i)?;
    let id = uuid_at(&p, "id")?;
    let owner = load_charge(ctx, &id).await?;
    let group = lock_group(ctx, &owner).await?;
    exec_c(ctx, r#"delete from "purchase_charge" where "purchase_charge"."id" = $1"#, &[&id]).await?;
    recost(ctx, &group).await?;
    let out = undefined();
    record_change(ctx, "purchaseCharges.remove", &i, &out).await;
    Ok(out)
}

// ---- Purchase documents (inventory/documents.ts, document-apply.ts) ---------------------------

fn doc_not_found() -> Out {
    inventory_error("DOC_NOT_FOUND", "Document not found")
}

/// `purchaseDocuments.reset`: an applied document may be applied again; nothing is undone.
pub async fn purchase_documents_reset(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_pdoc_reset"), &i)?;
    let id = uuid_at(&p, "id")?;
    let row = query_opt_c(ctx, r#"select "status" from "purchase_document" where "purchase_document"."id" = $1 for update"#, &[&id]).await?.ok_or_else(doc_not_found)?;
    if row.get::<_, String>(0) != "applied" {
        return Err(inventory_error("DOC_NOT_APPLIED", "This document has not been applied"));
    }
    exec_c(
        ctx,
        r#"update "purchase_document" set "status" = 'ready', "applied_at" = null, "applied_by" = null, "updated_at" = $1 where "purchase_document"."id" = $2"#,
        &[&now(), &id],
    )
    .await?;
    let out = undefined();
    record_change(ctx, "purchaseDocuments.reset", &i, &out).await;
    Ok(out)
}

/// `purchaseDocuments.delete`: the record, then the file (a bucket that cannot delete it now
/// leaves an orphan in TS; here any storage failure hands back and TS does it again).
pub async fn purchase_documents_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_pdoc_delete"), &i)?;
    let id = uuid_at(&p, "id")?;
    let row = query_opt_c(ctx, r#"select "file_key" from "purchase_document" where "purchase_document"."id" = $1 for update"#, &[&id]).await?.ok_or_else(doc_not_found)?;
    let key: String = row.get(0);
    exec_c(ctx, r#"delete from "purchase_document" where "purchase_document"."id" = $1"#, &[&id]).await?;
    let provider = super::storage::provider_for(ctx).await?;
    if matches!(provider, super::storage::Provider::Local { .. }) {
        return Err(back("local storage delete (TS removes from its own folder)"));
    }
    provider.delete(&key).await?;
    let out = undefined();
    record_change(ctx, "purchaseDocuments.delete", &i, &out).await;
    Ok(out)
}

/// `purchaseDocuments.download`: the refusal; reading the file from storage hands back.
pub async fn purchase_documents_download(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_pdoc_download"), &i)?;
    let id = uuid_at(&p, "id")?;
    if query_opt_c(ctx, r#"select "id" from "purchase_document" where "purchase_document"."id" = $1"#, &[&id]).await?.is_none() {
        return Err(doc_not_found());
    }
    Err(back("document file read from storage (TS)"))
}

/// `purchaseDocuments.review` for a document the AI has not read: the orders and lines it can
/// change, no proposed matches. No writes.
pub async fn purchase_documents_review(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_pdoc_review"), &i)?;
    let id = uuid_at(&p, "id")?;
    let doc = query_opt_c(
        ctx,
        r#"select "id", "kind", "status", "file_name", "mime_type", "size_bytes", "error", "applied_at", "created_at", "purchase_order_id", "inbound_shipment_id", "extracted" from "purchase_document" where "purchase_document"."id" = $1"#,
        &[&id],
    )
    .await?
    .ok_or_else(doc_not_found)?;
    let extracted: Option<Value> = doc.get(11);
    if matches!(extracted, Some(Value::Object(_))) {
        return Err(back("document read by AI (parseExtracted and the line matching stay in TS)"));
    }
    let po: Option<Uuid> = doc.get(9);
    let shipment_id: Option<Uuid> = doc.get(10);
    let orders = match (po, shipment_id) {
        (Some(p), _) => {
            query_c(
                ctx,
                r#"select "id", "number", "status", "supplier_name", "currency", "fx_rate"::text from "purchase_order" where "purchase_order"."id" = $1 order by "purchase_order"."number" asc"#,
                &[&p],
            )
            .await?
        }
        (None, Some(s)) => {
            query_c(
                ctx,
                // rust-api-ok: one shipment's orders
                r#"select "id", "number", "status", "supplier_name", "currency", "fx_rate"::text from "purchase_order" where ("purchase_order"."inbound_shipment_id" = $1 and "purchase_order"."status" <> 'cancelled') order by "purchase_order"."number" asc"#,
                &[&s],
            )
            .await?
        }
        (None, None) => return Err(back("document without an owner")),
    };
    let shipment = match shipment_id {
        Some(s) => match query_opt_c(
            ctx,
            r#"select "id", "number", "bill_of_entry_no", "bill_of_entry_date"::text, "port" from "inbound_shipment" where "inbound_shipment"."id" = $1"#,
            &[&s],
        )
        .await?
        {
            Some(r) => V::obj()
                .set("id", cell(&r, 0))
                .set("number", cell(&r, 1))
                .set("billOfEntryNo", cell(&r, 2))
                .set("billOfEntryDate", cell(&r, 3))
                .set("port", cell(&r, 4))
                .build(),
            None => V::Null,
        },
        None => V::Null,
    };
    let order_ids: Vec<Uuid> = orders.iter().map(|r| r.get(0)).collect();
    let line_rows = if order_ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            // rust-api-ok: the lines of one document's orders
            r#"select "id", "purchase_order_id", "variant_id", "quantity", "received", "rejected", "unit_price_minor", "hsn_code" from "purchase_order_line" where "purchase_order_line"."purchase_order_id" = any($1) order by "purchase_order_line"."id" asc"#,
            &[&order_ids],
        )
        .await?
    };
    let mut variants: Vec<Uuid> = Vec::new();
    for r in &line_rows {
        let v: Uuid = r.get(2);
        if !variants.contains(&v) {
            variants.push(v);
        }
    }
    let details = super::kit_batch10::line_details(ctx, &variants).await?;
    let detail = |v: &Uuid, k: &str| details.get(&v.to_string()).and_then(|d| d.iter().find(|(x, _)| x == k)).map(|(_, v)| v.clone()).filter(|v| !matches!(v, V::Null));
    let lines: Vec<V> = line_rows
        .iter()
        .map(|r| {
            let v: Uuid = r.get(2);
            V::obj()
                .set("lineId", cell(r, 0))
                .set("purchaseOrderId", cell(r, 1))
                .set("variantId", cell(r, 2))
                .set("quantity", cell(r, 3))
                .set("received", cell(r, 4))
                .set("rejected", cell(r, 5))
                .set("unitPriceMinor", cell(r, 6))
                .set("hsnCode", cell(r, 7))
                .set("productTitle", detail(&v, "productTitle").unwrap_or(V::S(String::new())))
                .set("variantTitle", detail(&v, "variantTitle").unwrap_or(V::S(String::new())))
                .set("sku", detail(&v, "sku").unwrap_or(V::Null))
                .set("imageUrl", detail(&v, "imageUrl").unwrap_or(V::Null))
                .build()
        })
        .collect();
    let orders_v: Vec<V> = orders
        .iter()
        .map(|r| {
            V::obj()
                .set("id", cell(r, 0))
                .set("number", cell(r, 1))
                .set("status", cell(r, 2))
                .set("supplierName", cell(r, 3))
                .set("currency", cell(r, 4))
                .set("fxRate", V::S(r.get::<_, String>(5)))
                .build()
        })
        .collect();
    let document = V::obj()
        .set("id", cell(&doc, 0))
        .set("kind", cell(&doc, 1))
        .set("status", cell(&doc, 2))
        .set("fileName", cell(&doc, 3))
        .set("mimeType", cell(&doc, 4))
        .set("sizeBytes", cell(&doc, 5))
        .set("error", cell(&doc, 6))
        .set("appliedAt", cell(&doc, 7))
        .set("createdAt", cell(&doc, 8))
        .set("purchaseOrderId", cell(&doc, 9))
        .set("inboundShipmentId", cell(&doc, 10))
        .build();
    Ok(V::obj()
        .set("document", document)
        .set("extracted", V::Null)
        .set("orders", V::A(orders_v))
        .set("shipment", shipment)
        .set("lines", V::A(lines))
        .set("extraVariants", V::A(vec![]))
        .set("matches", V::A(vec![]))
        .build())
}

/// `rateOrder`: the rate (and on a draft the currency) for one order; finished orders and
/// orders in another currency keep theirs. True when it changed.
async fn rate_order(ctx: &Ctx<'_>, order: Uuid, currency: &str, fx: Option<&str>, can_switch: bool) -> R<bool> {
    let group = lock_group(ctx, &Owner::Po(order)).await?;
    let po = query_opt_c(ctx, r#"select "status", "currency", "fx_rate"::text from "purchase_order" where "purchase_order"."id" = $1 for update"#, &[&order])
        .await?
        .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
    let (status, cur, po_fx): (String, String, String) = (po.get(0), po.get(1), po.get(2));
    if matches!(status.as_str(), "received" | "closed" | "cancelled") {
        return Ok(false);
    }
    if cur != currency && !(can_switch && status == "draft") {
        return Ok(false);
    }
    let rate = if currency == "INR" { "1".to_string() } else { fx.map(String::from).unwrap_or(po_fx) };
    exec_c(
        ctx,
        r#"update "purchase_order" set "currency" = $1, "fx_rate" = $2::text::numeric, "updated_at" = $3 where "purchase_order"."id" = $4"#,
        &[&currency, &rate, &now(), &order],
    )
    .await?;
    recost(ctx, &group).await?;
    Ok(true)
}

/// `purchaseDocuments.apply`: what the merchant ticked, in one transaction; once per document.
pub async fn purchase_documents_apply(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_pdoc_apply"), &i)?;
    let lines: Vec<Value> = p.get("lines").and_then(Value::as_array).cloned().unwrap_or_default();
    let charges: Vec<ChargeIn> = p.get("charges").and_then(Value::as_array).map(|xs| xs.iter().map(charge_in).collect::<R<Vec<_>>>()).transpose()?.unwrap_or_default();
    // hasUniqueVariants, then a rate needs its currency.
    let mut seen: Vec<&str> = Vec::new();
    for l in &lines {
        let v = s_at(l, "variantId").unwrap_or("");
        if seen.contains(&v) {
            return Err(back("input: zod refuses a product twice (TS answers)"));
        }
        seen.push(v);
    }
    let currency = s_at(&p, "currency").map(String::from);
    let fx = s_at(&p, "fxRate").map(String::from);
    if let Some(f) = &fx {
        if !fx_ok(f) {
            return Err(back("input: zod refuses the exchange rate (TS answers)"));
        }
        if !f.is_empty() && currency.is_none() {
            return Err(back("input: zod refuses a rate without its currency (TS answers)"));
        }
    }
    let id = uuid_at(&p, "id")?;
    let doc = query_opt_c(
        ctx,
        r#"select "status", "applied_at" is not null, "purchase_order_id", "inbound_shipment_id" from "purchase_document" where "purchase_document"."id" = $1 for update"#,
        &[&id],
    )
    .await?
    .ok_or_else(doc_not_found)?;
    let (status, applied): (String, bool) = (doc.get(0), doc.get(1));
    if status == "applied" || applied {
        return Err(inventory_error("DOC_APPLIED", "This document was already applied"));
    }
    if status != "ready" {
        return Err(inventory_error("DOC_NOT_READY", "This document has not been read yet"));
    }
    let owner = match (doc.get::<_, Option<Uuid>>(2), doc.get::<_, Option<Uuid>>(3)) {
        (Some(p), _) => Owner::Po(p),
        (None, Some(s)) => Owner::Shipment(s),
        (None, None) => return Err(back("document without an owner")),
    };

    // 1. Draft lines: the refusals here; the rewrite goes through `savePurchaseOrder` in TS.
    let named: Vec<String> = lines.iter().filter_map(|l| s_at(l, "lineId").map(String::from)).collect();
    if !named.is_empty() {
        if named.iter().any(|s| s.chars().any(|c| c.is_ascii_uppercase())) {
            return Err(back("input: uppercase line id (TS compares raw strings)"));
        }
        let ids: Vec<Uuid> = named.iter().map(|s| s.parse::<Uuid>()).collect::<Result<_, _>>().map_err(|_| back("input: lineId"))?;
        let rows = query_c(
            ctx,
            // rust-api-ok: the lines named on one document (at most 500)
            r#"select "purchase_order_line"."id", "purchase_order_line"."purchase_order_id", "purchase_order"."inbound_shipment_id" from "purchase_order_line" inner join "purchase_order" on "purchase_order"."id" = "purchase_order_line"."purchase_order_id" where "purchase_order_line"."id" = any($1)"#,
            &[&ids],
        )
        .await?;
        let ok = rows
            .iter()
            .filter(|r| match owner {
                Owner::Po(p) => r.get::<_, Uuid>(1) == p,
                Owner::Shipment(s) => r.get::<_, Option<Uuid>>(2) == Some(s),
            })
            .count();
        let mut unique: Vec<&String> = Vec::new();
        for n in &named {
            if !unique.contains(&n) {
                unique.push(n);
            }
        }
        if ok != unique.len() {
            return Err(inventory_error("DOC_LINE_NOT_FOUND", "One of the lines is not on this order"));
        }
    }
    if matches!(owner, Owner::Shipment(_)) && lines.iter().any(|l| s_at(l, "lineId").is_none()) {
        return Err(inventory_error("DOC_NEW_LINE_ON_SHIPMENT", "Add new products on the order itself"));
    }
    if !lines.is_empty() {
        return Err(back("draft lines are rewritten through savePurchaseOrder (TS)"));
    }

    // 2. Currency and rate.
    let mut rated = 0i64;
    if let Some(cur) = &currency {
        let targets: Vec<Uuid> = match owner {
            Owner::Po(p) => vec![p],
            Owner::Shipment(s) => query_c(
                ctx,
                // rust-api-ok: one shipment's orders
                r#"select "id" from "purchase_order" where "purchase_order"."inbound_shipment_id" = $1"#,
                &[&s],
            )
            .await?
            .iter()
            .map(|r| r.get(0))
            .collect(),
        };
        if targets.len() > 1 {
            return Err(back("a rate onto several orders of a shipment (TS recosts them in row order)"));
        }
        for t in targets {
            if rate_order(ctx, t, cur, fx.as_deref(), matches!(owner, Owner::Po(_))).await? {
                rated += 1;
            }
        }
    }

    // 3. Bill of Entry details on the shipment (a blank one keeps what is there).
    if let (Some(be), Owner::Shipment(s)) = (p.get("billOfEntry").filter(|v| v.is_object()), owner) {
        let given = |k: &str| s_at(be, k).filter(|x| !x.is_empty()).map(String::from);
        exec_c(
            ctx,
            r#"update "inbound_shipment" set "bill_of_entry_no" = coalesce($1::text, "inbound_shipment"."bill_of_entry_no"), "bill_of_entry_date" = coalesce($2::text::date, "inbound_shipment"."bill_of_entry_date"), "port" = coalesce($3::text, "inbound_shipment"."port"), "updated_at" = $4 where "inbound_shipment"."id" = $5"#,
            &[&given("number"), &given("date"), &given("port"), &now(), &s],
        )
        .await?;
    }

    // 4. Charges on the document's owner; each one recosts the group.
    for c in &charges {
        add_charge(ctx, &owner, c).await?;
    }

    let at = now();
    exec_c(
        ctx,
        r#"update "purchase_document" set "status" = 'applied', "applied_at" = $1, "applied_by" = $2, "updated_at" = $1 where "purchase_document"."id" = $3"#,
        &[&at, &ctx.scope.member.user_id, &id],
    )
    .await?;
    match owner {
        Owner::Po(p) => exec_c(ctx, r#"update "purchase_order" set "updated_at" = $1 where "purchase_order"."id" = $2"#, &[&now(), &p]).await?,
        Owner::Shipment(s) => exec_c(ctx, r#"update "inbound_shipment" set "updated_at" = $1 where "inbound_shipment"."id" = $2"#, &[&now(), &s]).await?,
    };
    let out = V::obj().set("linesChanged", lines.len() as i64).set("ordersRated", rated).set("chargesAdded", charges.len() as i64).build();
    record_change(ctx, "purchaseDocuments.apply", &i, &out).await;
    Ok(out)
}

// ---- Purchase orders: email and PDF ------------------------------------------------------------

/// `purchaseOrders.email`: the refusals before the PDF is made; the send hands back.
pub async fn purchase_orders_email(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_po_email"), &i)?;
    let id = uuid_at(&p, "id")?;
    let row = query_opt_c(ctx, r#"select "status" from "purchase_order" where "purchase_order"."id" = $1 for update"#, &[&id])
        .await?
        .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
    if row.get::<_, String>(0) == "cancelled" {
        return Err(inventory_error("PO_CANCELLED", "A cancelled purchase order cannot be sent"));
    }
    Err(back("purchase order email (PDF and send stay in TS)"))
}

// ---- Monthly expenses (finance/monthly-expense-service.ts) ------------------------------------

const EXPENSE_COLS: &str = r#""id", "series_id", "name", "category", "amount_paise", "starts_on"::text, "ends_on"::text"#;

/// `versionOf`: months as keys.
fn version_of(r: &tokio_postgres::Row) -> V {
    V::obj()
        .set("id", cell(r, 0))
        .set("seriesId", cell(r, 1))
        .set("name", cell(r, 2))
        .set("category", cell(r, 3))
        .set("amountPaise", cell(r, 4))
        .set("startsOn", month_of(&r.get::<_, String>(5)))
        .set("endsOn", r.get::<_, Option<String>>(6).map(|d| month_of(&d)))
        .build()
}

struct ExpenseIn {
    name: String,
    category: String,
    amount: i32,
    ends_on: Option<String>,
}

fn expense_in(p: &Value) -> R<ExpenseIn> {
    let amount = int_at(p, "amountPaise")?;
    Ok(ExpenseIn {
        name: s_at(p, "name").ok_or_else(|| back("input: name"))?.to_string(),
        category: s_at(p, "category").unwrap_or("other").to_string(),
        amount: i32::try_from(amount).map_err(|_| back("amount outside int"))?,
        ends_on: s_at(p, "endsOn").map(String::from),
    })
}

/// `liveRow`: not deleted; none is a 500 (`MonthlyExpenseNotFound`).
async fn live_row(ctx: &Ctx<'_>, id: &Uuid) -> R<tokio_postgres::Row> {
    let sql = format!(
        // rust-api-ok: EXPENSE_COLS is a fixed column list
        r#"select {EXPENSE_COLS} from "monthly_expense" where ("monthly_expense"."id" = $1 and "monthly_expense"."archived_at" is null)"#
    );
    query_opt_c(ctx, &sql, &[id]).await?.ok_or_else(internal)
}

/// `shiftMonth(month, -1)`; years before 1000 hand back (JS `Date.UTC` maps 0–99 to 1900s and
/// prints shorter years).
fn month_before(month: &str) -> R<String> {
    let (y, m) = month.split_once('-').ok_or_else(|| back("month"))?;
    let (y, m): (i32, i32) = (y.parse().map_err(|_| back("month"))?, m.parse().map_err(|_| back("month"))?);
    let (y, m) = if m == 1 { (y - 1, 12) } else { (y, m - 1) };
    if y < 1000 {
        return Err(back("year before 1000 (JS Date maths)"));
    }
    Ok(format!("{y}-{m:02}"))
}

/// `monthlyExpenses.create`.
pub async fn monthly_expenses_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_mexp_create"), &i)?;
    let e = expense_in(&p)?;
    let starts = s_at(&p, "startsOn").ok_or_else(|| back("input: startsOn"))?.to_string();
    if e.ends_on.as_deref().is_some_and(|end| end < starts.as_str()) {
        return Err(internal());
    }
    let sql = format!(
        // rust-api-ok: NEW_ID_SQL and EXPENSE_COLS are fixed fragments; values are bound
        r#"with "n" as (select {NEW_ID_SQL} as "id") insert into "monthly_expense" ("id", "series_id", "store_id", "name", "category", "amount_paise", "starts_on", "ends_on") select "n"."id", "n"."id", $1::uuid, $2::text, $3::text, $4::int4, ($5::text || '-01')::date, ($6::text || '-01')::date from "n" returning {EXPENSE_COLS}"#
    );
    let row = query_one_c(ctx, &sql, &[&ctx.scope.member.store_id, &e.name, &e.category, &e.amount, &starts, &e.ends_on]).await?;
    let out = version_of(&row);
    record_change(ctx, "monthlyExpenses.create", &i, &out).await;
    Ok(out)
}

/// `monthlyExpenses.update` (`planExpenseEdit`): in place from its first month or earlier, else
/// the old version ends the month before and a new version carries the new values.
pub async fn monthly_expenses_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_mexp_update"), &i)?;
    let e = expense_in(&p)?;
    let id = uuid_at(&p, "id")?;
    let from = s_at(&p, "fromMonth").ok_or_else(|| back("input: fromMonth"))?.to_string();
    let cur = live_row(ctx, &id).await?;
    let series: Uuid = cur.get(1);
    let cur_start = month_of(&cur.get::<_, String>(5));
    let cur_end = cur.get::<_, Option<String>>(6).map(|d| month_of(&d));
    if cur_end.as_deref().is_some_and(|end| from.as_str() > end) {
        return Err(internal());
    }
    let starts = if from <= cur_start { cur_start.clone() } else { from.clone() };
    if e.ends_on.as_deref().is_some_and(|end| end < starts.as_str()) {
        return Err(internal());
    }
    let row = if starts == cur_start {
        let sql = format!(
            // rust-api-ok: EXPENSE_COLS is a fixed column list
            r#"update "monthly_expense" set "name" = $1, "category" = $2, "amount_paise" = $3, "updated_at" = $4, "ends_on" = ($5::text || '-01')::date where "monthly_expense"."id" = $6 returning {EXPENSE_COLS}"#
        );
        query_one_c(ctx, &sql, &[&e.name, &e.category, &e.amount, &now(), &e.ends_on, &id]).await?
    } else {
        let close = month_before(&from)?;
        exec_c(
            ctx,
            r#"update "monthly_expense" set "ends_on" = ($1::text || '-01')::date, "updated_at" = $2 where "monthly_expense"."id" = $3"#,
            &[&close, &now(), &id],
        )
        .await?;
        let sql = format!(
            // rust-api-ok: NEW_ID_SQL and EXPENSE_COLS are fixed fragments; values are bound
            r#"insert into "monthly_expense" ("id", "store_id", "series_id", "name", "category", "amount_paise", "updated_at", "starts_on", "ends_on") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, ($7::text || '-01')::date, ($8::text || '-01')::date) returning {EXPENSE_COLS}"#
        );
        query_one_c(ctx, &sql, &[&ctx.scope.member.store_id, &series, &e.name, &e.category, &e.amount, &now(), &starts, &e.ends_on]).await?
    };
    let out = version_of(&row);
    record_change(ctx, "monthlyExpenses.update", &i, &out).await;
    Ok(out)
}

/// `monthlyExpenses.delete`: every live version of the expense, so no month counts it.
pub async fn monthly_expenses_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_fin_mexp_delete"), &i)?;
    let id = uuid_at(&p, "id")?;
    let cur = live_row(ctx, &id).await?;
    let series: Uuid = cur.get(1);
    let at = now();
    exec_c(
        ctx,
        r#"update "monthly_expense" set "archived_at" = $1, "updated_at" = $1 where ("monthly_expense"."series_id" = $2 and "monthly_expense"."archived_at" is null)"#,
        &[&at, &series],
    )
    .await?;
    let out = undefined();
    record_change(ctx, "monthlyExpenses.delete", &i, &out).await;
    Ok(out)
}

// ---- Profit cost rates (order/profit-service.ts) ----------------------------------------------

/// `profitCosts.save`: `withProfitCosts` under the `store.apps` row lock; answers the rates.
pub async fn profit_costs_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let costs = parse_in(zprog!("in_fin_profit_costs_save"), &i)?;
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    // CoreEntrySchema: any plain object keeps every key; anything else reads as {}.
    let mut entry: Map<String, Value> = apps.get("settings").and_then(|s| s.get("core")).and_then(Value::as_object).cloned().unwrap_or_default();
    entry.insert("profit".into(), costs.clone());
    super::kit_writes_apps1::put_app(ctx, apps, "core", Value::Object(entry)).await?;
    let out = V::J(costs);
    record_change(ctx, "profitCosts.save", &i, &out).await;
    Ok(out)
}
