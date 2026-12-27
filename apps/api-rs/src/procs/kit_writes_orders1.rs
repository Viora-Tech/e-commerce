//! Writes, orders area (round 1): the pure database steps of orders, returns, serials and lost
//! parcels. `orders.tagMany`, `orders.archiveMany` (the list's bulk tags and archive),
//! `returns.reject`, `returns.close`, `returns.setCourierCost` (state changes of a return that move
//! no money and book no courier), `serials.correct`, `serials.writeOff`, `shipments.markLost`,
//! `shipments.updateClaim`. None of them refunds, books or cancels a courier, prints, or sends a
//! message; the outbox rows TS writes (`return.rejected`) are written the same way.
//! A step that would touch stock (a return holding exchange stock) hands back to TS.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_c::outbox;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};
use tokio_postgres::Row;
use uuid::Uuid;

pub(super) fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn ids_of(input: &Value, k: &str) -> R<Vec<Uuid>> {
    let mut out = Vec::new();
    for v in input.get(k).and_then(Value::as_array).cloned().unwrap_or_default() {
        out.push(uid(v.as_str().unwrap_or_default())?);
    }
    Ok(out)
}

async fn order_note(ctx: &Ctx<'_>, order: Uuid, body: &str, author: Option<&str>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&ctx.scope.member.store_id, &order, &body, &author],
    )
    .await?;
    Ok(())
}

// ---- Orders list: bulk tags and archive ------------------------------------------------------

/// Most tags one order carries (`MAX_ORDER_TAGS`).
const MAX_ORDER_TAGS: usize = 20;

/// `orders.tagMany` (`tagOrders`): every given tag on (or off) every order, without regard to case.
pub async fn orders_tag_many(ctx: &Ctx<'_>, i: In) -> R<V> {
    super::heavy::heavy(ctx, "bulk").await?;
    let input = parse_in(zprog!("in_ord2_tag_many"), &i)?;
    let ids = ids_of(&input, "ids")?;
    let mut wanted: Vec<(String, String)> = Vec::new();
    for t in input.get("tags").and_then(Value::as_array).cloned().unwrap_or_default() {
        let t = t.as_str().unwrap_or_default().to_string();
        if !t.is_ascii() {
            return Err(back("non-ASCII tag (JS lower-casing)"));
        }
        let t = t.trim_matches(|c: char| c.is_ascii_whitespace()).to_string();
        if t.is_empty() {
            continue;
        }
        let key = t.to_ascii_lowercase();
        // A Map keeps the first key's place and the last value.
        match wanted.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = t,
            None => wanted.push((key, t)),
        }
    }
    let add = s_at(&input, "action") == Some("add");
    let mut updated = 0i64;
    if !ids.is_empty() && !wanted.is_empty() {
        let rows = query_c(ctx, r#"select "id", "tags" from "order" where "order"."id" = any($1)"#, &[&ids]).await?;
        let mut plan: Vec<(Uuid, Vec<String>)> = Vec::new();
        for r in &rows {
            let id: Uuid = r.get(0);
            let current: Vec<String> = r.get::<_, Option<Vec<String>>>(1).unwrap_or_default();
            if current.iter().any(|t| !t.is_ascii()) {
                return Err(back("non-ASCII tags on an order (JS lower-casing)"));
            }
            let has: Vec<String> = current.iter().map(|t| t.to_ascii_lowercase()).collect();
            let next: Vec<String> = if add {
                let mut n = current.clone();
                n.extend(wanted.iter().filter(|(k, _)| !has.contains(k)).map(|(_, t)| t.clone()));
                n.truncate(MAX_ORDER_TAGS.max(current.len()));
                n
            } else {
                current.iter().filter(|t| !wanted.iter().any(|(k, _)| *k == t.to_ascii_lowercase())).cloned().collect()
            };
            if next.len() != current.len() {
                plan.push((id, next));
            }
        }
        for (id, next) in plan {
            exec_c(ctx, r#"update "order" set "tags" = $1 where "order"."id" = $2"#, &[&next, &id]).await?;
            updated += 1;
        }
    }
    let out = V::obj().set("updated", updated).build();
    record_change(ctx, "orders.tagMany", &i, &out).await;
    Ok(out)
}

/// `orders.archiveMany` (`setOrdersArchived`): placed orders off the working tabs, or back.
pub async fn orders_archive_many(ctx: &Ctx<'_>, i: In) -> R<V> {
    super::heavy::heavy(ctx, "bulk").await?;
    let input = parse_in(zprog!("in_ord2_archive_many"), &i)?;
    let ids = ids_of(&input, "ids")?;
    let archived = input.get("archived").and_then(Value::as_bool).unwrap_or(false);
    let changed = if archived {
        query_c(
            ctx,
            r#"update "order" set "archived_at" = $1 where ("order"."id" = any($2) and "order"."status" <> 'draft' and "order"."archived_at" is null) returning "id""#,
            &[&now(), &ids],
        )
        .await?
        .len()
    } else {
        query_c(
            ctx,
            r#"update "order" set "archived_at" = null where ("order"."id" = any($1) and "order"."status" <> 'draft' and "order"."archived_at" is not null) returning "id""#,
            &[&ids],
        )
        .await?
        .len()
    };
    let out = V::obj().set("updated", changed as i64).set("skipped", ids.len() as i64 - changed as i64).build();
    record_change(ctx, "orders.archiveMany", &i, &out).await;
    Ok(out)
}

// ---- Returns: decisions that move no money ---------------------------------------------------

pub(super) struct ReturnRow {
    pub(super) id: Uuid,
    pub(super) order_id: Uuid,
    pub(super) number: i32,
    pub(super) kind: String,
    pub(super) status: String,
    pub(super) exchange_order: Option<Uuid>,
    pub(super) holds_stock: bool,
    pub(super) resolution: Option<String>,
    pub(super) serial_number: Option<String>,
}

/// `lockReturn`: the return, locked; unknown → "Return not found".
pub(super) async fn lock_return(ctx: &Ctx<'_>, id: Uuid) -> R<ReturnRow> {
    let Some(r) = query_opt_c(
        ctx,
        r#"select "id", "order_id", "number", "kind", "status", "exchange_order_id", "held_stock", "resolution", "serial_number" from "return_request" where "return_request"."id" = $1 for update"#,
        &[&id],
    )
    .await?
    else {
        return Err(bad("Return not found"));
    };
    let held: Option<Value> = r.get(6);
    Ok(ReturnRow {
        id: r.get(0),
        order_id: r.get(1),
        number: r.get(2),
        kind: r.get(3),
        status: r.get(4),
        exchange_order: r.get(5),
        // JS `row.heldStock &&`: SQL null or JSON null is false, anything else (even []) is true.
        holds_stock: !matches!(held, None | Some(Value::Null)),
        resolution: r.get(7),
        serial_number: r.get(8),
    })
}

/// `expect(ctx, r, allowed, action)`.
pub(super) fn expect(r: &ReturnRow, allowed: &[&str], action: &str) -> R<()> {
    if allowed.contains(&r.status.as_str()) {
        return Ok(());
    }
    Err(bad(format!("Return R-{} is {}, so it can not be {action}.", r.number, r.status.replacen('_', " ", 1))))
}

const CLOSED_STATUSES: &[&str] = &["rejected", "resolved", "cancelled"];

/// `setReturn`'s hold release (`releaseExchangeHold`) moves stock: that one hands back.
pub(super) fn guard_hold(r: &ReturnRow, status_after: &str) -> R<()> {
    if r.holds_stock && CLOSED_STATUSES.contains(&status_after) {
        return Err(back("a return holding exchange stock (TS releases the hold)"));
    }
    Ok(())
}

/// The whole updated row, as Drizzle's `returning()` hands it back.
pub(super) async fn return_row(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let cols = returning_list(ctx, "return_request").await?;
    // rust-api-ok: the column list is built from the table's own columns
    let q = format!(r#"select {cols} from "return_request" where "return_request"."id" = $1"#);
    let row = query_opt_c(ctx, &q, &[&id]).await?.ok_or_else(|| bad("Return not found"))?;
    Ok(row_v(&row))
}

/// `returns.reject`: refused with the reason the customer is told.
pub async fn returns_reject(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ret2_reject"), &i)?;
    let id = uid_at(&input, "id")?;
    let r = lock_return(ctx, id).await?;
    if r.kind == "rto" {
        return Err(bad("An RTO can not be rejected"));
    }
    let mut allowed = vec!["requested", "approved"];
    if r.kind == "warranty" {
        allowed.push("received");
    }
    expect(&r, &allowed, "declined")?;
    if r.exchange_order.is_some() {
        return Err(bad("The new item is already on its way."));
    }
    let reason = s_at(&input, "note").unwrap_or_default().to_string();
    if reason.is_empty() {
        return Err(bad("Tell the customer why."));
    }
    guard_hold(&r, "rejected")?;
    let at = now();
    exec_c(
        ctx,
        r#"update "return_request" set "status" = 'rejected', "rejected_at" = $1, "decision_note" = $2, "updated_at" = $1 where "return_request"."id" = $3"#,
        &[&at, &reason, &id],
    )
    .await?;
    let out = return_row(ctx, id).await?;
    outbox(ctx, "return.rejected", json!({ "orderId": r.order_id.to_string(), "returnId": r.id.to_string() })).await?;
    record_change(ctx, "returns.reject", &i, &out).await;
    Ok(out)
}

/// `returns.close`: a received return finished with nothing further.
pub async fn returns_close(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ret2_close"), &i)?;
    let id = uid_at(&input, "id")?;
    let r = lock_return(ctx, id).await?;
    expect(&r, &["received"], "closed")?;
    guard_hold(&r, "resolved")?;
    let at = now();
    exec_c(
        ctx,
        r#"update "return_request" set "status" = 'resolved', "resolution" = 'none', "resolved_at" = $1, "updated_at" = $1 where "return_request"."id" = $2"#,
        &[&at, &id],
    )
    .await?;
    let out = return_row(ctx, id).await?;
    record_change(ctx, "returns.close", &i, &out).await;
    Ok(out)
}

/// `returns.setCourierCost`: what the courier charged for an RTO (null: not known).
pub async fn returns_set_courier_cost(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ret2_courier_cost"), &i)?;
    let id = uid_at(&input, "id")?;
    let paise: Option<i32> = match input.get("paise") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_i64().ok_or_else(|| back("input: paise"))? as i32),
    };
    let r = lock_return(ctx, id).await?;
    guard_hold(&r, &r.status.clone())?;
    exec_c(ctx, r#"update "return_request" set "courier_cost_paise" = $1, "updated_at" = $2 where "return_request"."id" = $3"#, &[&paise, &now(), &id]).await?;
    let out = return_row(ctx, id).await?;
    record_change(ctx, "returns.setCourierCost", &i, &out).await;
    Ok(out)
}

// ---- Serial numbers: correct and write off ---------------------------------------------------

pub(super) const SERIAL_LENGTH_MAX: usize = 100;

/// `serialRefusal`: NOT_FOUND for an unknown unit, BAD_REQUEST otherwise, with `{ code, serial }`.
pub(super) fn serial_err(code: &str, message: impl Into<String>, serial: Option<&str>) -> Out {
    let data = json!({ "code": code, "serial": serial });
    if code == "SERIAL_NOT_FOUND" {
        Out::Err(RpcError::new("NOT_FOUND", 404, message).with_data(data))
    } else {
        Out::Err(RpcError::new("BAD_REQUEST", 400, message).with_data(data))
    }
}

/// `cleanSerial` for ASCII: control characters out, spaces around trimmed.
pub(super) fn clean_serial(raw: &str) -> String {
    let s: String = raw.chars().filter(|c| !c.is_ascii_control()).collect();
    s.trim_matches(|c: char| c.is_ascii_whitespace()).to_string()
}

/// `serialKey` for ASCII: upper case, no spaces.
pub(super) fn serial_key(raw: &str) -> String {
    clean_serial(raw).chars().filter(|c| !c.is_ascii_whitespace()).collect::<String>().to_ascii_uppercase()
}

async fn serial_event(ctx: &Ctx<'_>, unit: Uuid, kind: &str, note: Option<&str>, at: chrono::DateTime<chrono::Utc>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "serial_event" ("id", "store_id", "serial_unit_id", "kind", "note", "author", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6)"#),
        &[&ctx.scope.member.store_id, &unit, &kind, &note, &ctx.session.email, &at],
    )
    .await?;
    Ok(())
}

/// `serials.correct` (`correctSerial`): the same unit under the serial it really has.
pub async fn serials_correct(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ser2_correct"), &i)?;
    let id = uid_at(&input, "id")?;
    let raw = s_at(&input, "serial").unwrap_or_default();
    if !raw.is_ascii() {
        return Err(back("non-ASCII serial (\\p{C} and JS case rules)"));
    }
    let serial = clean_serial(raw);
    let key = serial_key(raw);
    if key.is_empty() {
        return Err(serial_err("SERIAL_EMPTY", "Type the serial number.", Some(&serial)));
    }
    if serial.len() > SERIAL_LENGTH_MAX {
        return Err(serial_err("SERIAL_EMPTY", format!("A serial can be {SERIAL_LENGTH_MAX} characters."), Some(&serial)));
    }
    let store = ctx.scope.member.store_id;
    let Some(unit) = query_opt_c(
        ctx,
        r#"select "id", "serial", "variant_id" from "serial_unit" where ("serial_unit"."id" = $1 and "serial_unit"."store_id" = $2) for update"#,
        &[&id, &store],
    )
    .await?
    else {
        return Err(serial_err("SERIAL_NOT_FOUND", "Serial number not found.", None));
    };
    let unit_id: Uuid = unit.get(0);
    let old: String = unit.get(1);
    let variant: Uuid = unit.get(2);
    if old == serial {
        let out = V::obj().set("id", unit_id.to_string()).set("serial", serial).build();
        record_change(ctx, "serials.correct", &i, &out).await;
        return Ok(out);
    }
    let other = query_opt_c(
        ctx,
        r#"select "id" from "serial_unit" where ("serial_unit"."variant_id" = $1 and "serial_unit"."serial_key" = $2)"#,
        &[&variant, &key],
    )
    .await?;
    if other.is_some_and(|o| o.get::<_, Uuid>(0) != unit_id) {
        return Err(serial_err("SERIAL_TAKEN", format!("Serial {serial} is already used by another unit."), Some(&serial)));
    }
    let at = now();
    exec_c(ctx, r#"update "serial_unit" set "serial" = $1, "serial_key" = $2, "updated_at" = $3 where "serial_unit"."id" = $4"#, &[&serial, &key, &at, &unit_id]).await?;
    serial_event(ctx, unit_id, "corrected", Some(&old), now()).await?;
    let out = V::obj().set("id", unit_id.to_string()).set("serial", serial).build();
    record_change(ctx, "serials.correct", &i, &out).await;
    Ok(out)
}

/// `notInStockMessage` for a unit that cannot be written off.
pub(super) async fn not_in_stock_message(ctx: &Ctx<'_>, u: &Row) -> R<String> {
    let serial: String = u.get(1);
    let status: String = u.get(2);
    let order: Option<Uuid> = u.get(3);
    let number: Option<i32> = match order {
        Some(o) => query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&o]).await?.and_then(|r| r.get(0)),
        None => None,
    };
    if status == "sold" {
        return Ok(match number {
            None => format!("Serial {serial} was already sold."),
            Some(n) => format!("Serial {serial} was already sold with order #{n}."),
        });
    }
    let why = match status.as_str() {
        "in_stock" => "is already in stock",
        "returned" => "came back from a customer and is not in stock",
        "replaced" => "was replaced for a customer and is not in stock",
        "written_off" => "was removed from your serial numbers",
        _ => return Err(back("unknown serial status")),
    };
    Ok(format!("Serial {serial} {why}."))
}

/// `serials.writeOff` (`writeOffSerials`): units lost or damaged; one a customer has is refused alone.
pub async fn serials_write_off(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ser2_write_off"), &i)?;
    let ids = ids_of(&input, "ids")?;
    let store = ctx.scope.member.store_id;
    let units = query_c(
        ctx,
        r#"select "id", "serial", "status", "order_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."id" = any($2)) order by "serial_unit"."id" for update"#,
        &[&store, &ids],
    )
    .await?;
    if units.is_empty() {
        return Err(serial_err("SERIAL_NOT_FOUND", "Serial number not found.", None));
    }
    let mut refused = Vec::new();
    let mut gone: Vec<Uuid> = Vec::new();
    for u in &units {
        let status: String = u.get(2);
        if status == "in_stock" || status == "returned" {
            gone.push(u.get(0));
        } else {
            let msg = not_in_stock_message(ctx, u).await?;
            refused.push(V::obj().set("id", u.get::<_, Uuid>(0).to_string()).set("serial", u.get::<_, String>(1)).set("message", msg).build());
        }
    }
    if !gone.is_empty() {
        exec_c(ctx, r#"update "serial_unit" set "status" = 'written_off', "updated_at" = $1 where "serial_unit"."id" = any($2)"#, &[&now(), &gone]).await?;
        let note = s_at(&input, "reason").map(|s| super::mo_values::js_trim(s)).filter(|s| !s.is_empty()).map(String::from);
        let at = now();
        for g in &gone {
            serial_event(ctx, *g, "written_off", note.as_deref(), at).await?;
        }
    }
    let out = V::obj().set("writtenOff", gone.len() as i64).set("refused", V::A(refused)).build();
    record_change(ctx, "serials.writeOff", &i, &out).await;
    Ok(out)
}

// ---- Lost parcels: mark lost, the courier claim ----------------------------------------------

fn precondition(msg: &str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

const MOVING_STATUSES: &[&str] = &["picked_up", "in_transit", "out_for_delivery"];

struct ShipRow {
    order_id: Uuid,
    provider: String,
    waybill: String,
    status: String,
    declared: Option<i32>,
    insured: bool,
    claim_status: Option<String>,
}

/// `loadShipment`: unknown → NOT_FOUND with oRPC's own words.
async fn load_shipment(ctx: &Ctx<'_>, id: Uuid) -> R<ShipRow> {
    let Some(r) = query_opt_c(
        ctx,
        r#"select "order_id", "provider", "waybill", "status", "declared_value_paise", "insured", "claim_status" from "shipment" where "shipment"."id" = $1"#,
        &[&id],
    )
    .await?
    else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found")));
    };
    Ok(ShipRow { order_id: r.get(0), provider: r.get(1), waybill: r.get(2), status: r.get(3), declared: r.get(4), insured: r.get(5), claim_status: r.get(6) })
}

/// `claimEstimatePaise` with the default Protect card (`DEFAULT_COURIER_COVER`).
fn claim_estimate(provider: &str, value: Option<i32>, insured: bool) -> Option<i64> {
    let v = value? as i64;
    if v <= 0 {
        return None;
    }
    // (cover cap, uninsured limit, excess in basis points)
    let (cap, limit, bps): (Option<i64>, Option<i64>, i64) = match provider {
        "delhivery" => (Some(3_000_000), None, 0),
        "shiprocket" => (Some(47_500_000), Some(250_000), 50),
        "rapidshyp" => (None, Some(250_000), 0),
        "shipway" => (Some(5_000_000), None, 0),
        _ => (None, None, 0),
    };
    if insured {
        let Some(cap) = cap else { return Some(v) };
        let capped = v.min(cap);
        // Math.round of a non-negative number: half up.
        return Some(capped - (capped * bps + 5_000) / 10_000);
    }
    limit.map(|l| v.min(l))
}

pub(super) async fn shipment_row(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let cols = returning_list(ctx, "shipment").await?;
    // rust-api-ok: the column list is built from the table's own columns
    let q = format!(r#"select {cols} from "shipment" where "shipment"."id" = $1"#);
    let row = query_opt_c(ctx, &q, &[&id]).await?.ok_or_else(|| Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found")))?;
    Ok(row_v(&row))
}

/// `shipments.markLost` (`markShipmentLost`): a parcel the courier has, marked lost; the claim opens.
pub async fn shipments_mark_lost(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_shp2_mark_lost"), &i)?;
    let id = uid_at(&input, "shipmentId")?;
    let row = load_shipment(ctx, id).await?;
    if !MOVING_STATUSES.contains(&row.status.as_str()) {
        return Err(precondition(if row.status == "lost" {
            "This parcel is already marked lost."
        } else {
            "Only a parcel the courier has collected can be marked lost."
        }));
    }
    let estimate: Option<i32> = claim_estimate(&row.provider, row.declared, row.insured).map(|n| n as i32);
    let at = now();
    exec_c(
        ctx,
        r#"update "shipment" set "status" = 'lost', "lost_at" = coalesce("lost_at", $1), "claim_status" = coalesce("claim_status", 'not_filed'), "claim_amount_paise" = coalesce("claim_amount_paise", $2), "updated_at" = $1 where "shipment"."id" = $3"#,
        &[&at, &estimate, &id],
    )
    .await?;
    let out = shipment_row(ctx, id).await?;
    let body = format!("Marked AWB {} as lost. Reship it from Shipments › Lost, and track the courier claim there.", row.waybill);
    order_note(ctx, row.order_id, &body, Some(&ctx.session.email)).await?;
    record_change(ctx, "shipments.markLost", &i, &out).await;
    Ok(out)
}

/// `shipments.updateClaim` (`updateShipmentClaim`): the courier claim on a lost parcel.
pub async fn shipments_update_claim(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_shp2_update_claim"), &i)?;
    let id = uid_at(&input, "shipmentId")?;
    let status = s_at(&input, "status").unwrap_or_default().to_string();
    let words = match status.as_str() {
        "not_filed" => "not filed",
        "filed" => "filed",
        "paid" => "paid",
        "rejected" => "rejected",
        _ => return Err(back("input: status")),
    };
    let set_amount = input.get("amountPaise").is_some();
    let amount: Option<i32> = match input.get("amountPaise") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_i64().ok_or_else(|| back("input: amountPaise"))? as i32),
    };
    let set_note = input.get("note").is_some();
    let note: Option<String> = s_at(&input, "note").map(|s| super::mo_values::js_trim(s)).filter(|s| !s.is_empty()).map(String::from);
    let row = load_shipment(ctx, id).await?;
    if row.status != "lost" {
        return Err(precondition("A claim is kept only on a lost parcel."));
    }
    exec_c(
        ctx,
        r#"update "shipment" set "claim_status" = $1, "claim_amount_paise" = case when $2 then $3 else "claim_amount_paise" end, "claim_note" = case when $4 then $5 else "claim_note" end, "updated_at" = $6 where "shipment"."id" = $7"#,
        &[&status, &set_amount, &amount, &set_note, &note, &now(), &id],
    )
    .await?;
    let out = shipment_row(ctx, id).await?;
    if row.claim_status.as_deref() != Some(status.as_str()) {
        let body = format!("Courier claim for lost AWB {}: {words}.", row.waybill);
        order_note(ctx, row.order_id, &body, Some(&ctx.session.email)).await?;
    }
    record_change(ctx, "shipments.updateClaim", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serial_rules() {
        assert_eq!(clean_serial(" hl24k 00871\t\n"), "hl24k 00871");
        assert_eq!(serial_key(" hl24k 00871 "), "HL24K00871");
        assert_eq!(serial_key("\u{7}"), "");
    }

    #[test]
    fn claim_estimates() {
        assert_eq!(claim_estimate("shiprocket", Some(100_000), true), Some(99_500));
        assert_eq!(claim_estimate("shiprocket", Some(500_000), false), Some(250_000));
        assert_eq!(claim_estimate("delhivery", Some(4_000_000), true), Some(3_000_000));
        assert_eq!(claim_estimate("delhivery", Some(4_000_000), false), None);
        assert_eq!(claim_estimate("indiapost", Some(1_000), true), Some(1_000));
        assert_eq!(claim_estimate("shipway", Some(0), true), None);
        assert_eq!(claim_estimate("shiprocket", Some(101), true), Some(100));
    }
}
