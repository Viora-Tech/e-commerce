//! Writes, orders area (round 2): steps that move stock or units but no money.
//! `returns.restock`, `returns.receive` (core returns/service.ts, with the serial side in
//! serials/returned.ts and `recomputeOrderStatuses` in order_recompute.rs), `serials.add`,
//! `serials.importRows` (serials/add.ts) and `shipments.joinParcels` (order/parcel-join.ts).
//! Hands back to TS: stock of a bundle or a bundle's component, an exchange whose new item already
//! went out (receive resolves it and marks the old item back), a held exchange item released on a
//! closed return, a GST invoice draft on the order (joinParcels rebuilds it), parcel money shares
//! that need GST merged, every refused join (TS throws it unmapped), and non-ASCII serials.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::{adjust_stock, outbox};
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_orders1::{
    bad, clean_serial, expect, guard_hold, lock_return, not_in_stock_message, return_row, serial_err, serial_key, ReturnRow, SERIAL_LENGTH_MAX,
};
use super::mo_values::js_trim;
use super::part_shipping::{lines_availability, Ask};
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;
use uuid::Uuid;

const SERIALS_PER_CALL: usize = 1000;

fn strings_at(input: &Value, k: &str) -> Option<Vec<String>> {
    input.get(k).and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_str().unwrap_or_default().to_string()).collect())
}

pub(super) fn ascii_only(xs: &[String]) -> R<()> {
    if xs.iter().any(|s| !s.is_ascii()) {
        return Err(back("a serial with non-ASCII characters (TS cleans it)"));
    }
    Ok(())
}

// ---- Where returned units go ------------------------------------------------------------------

/// `lineLocation`: the location the order line's parcel left from.
async fn line_location(ctx: &Ctx<'_>, order_line: Uuid) -> R<Option<Uuid>> {
    Ok(query_opt_c(
        ctx,
        r#"select "fulfillment_order"."location_id" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" where "fulfillment_order_line"."order_line_id" = $1 order by "fulfillment_order_line"."fulfilled_quantity" desc, "fulfillment_order"."position" asc limit 1"#,
        &[&order_line],
    )
    .await?
    .map(|r| r.get(0)))
}

/// `sellingLocation`: where the variant sells from (`primarySellingLevel`).
async fn selling_location(ctx: &Ctx<'_>, variant: Uuid) -> R<Option<Uuid>> {
    Ok(query_opt_c(
        ctx,
        r#"select "location_id" from "inventory_level" where ("inventory_level"."variant_id" = $1 and "inventory_level"."id" = (select il.id from inventory_level il join location l on l.id = il.location_id where il.variant_id = $1 and il.fulfils_online order by l.is_default desc, l.priority, l.id limit 1))"#,
        &[&variant],
    )
    .await?
    .and_then(|r| r.get::<_, Option<Uuid>>(0)))
}

pub(super) async fn default_location(ctx: &Ctx<'_>) -> R<Uuid> {
    query_one_c(ctx, "select ensure_default_location($1) as id", &[&ctx.scope.member.store_id])
        .await?
        .get::<_, Option<Uuid>>(0)
        .ok_or_else(|| back("no default location (TS answers)"))
}

/// Stock that `adjustStock` routes through a bundle's recipe stays with TS.
async fn plain_variant(ctx: &Ctx<'_>, variant: Uuid) -> R<()> {
    let bundled = query_opt_c(
        ctx,
        r#"select 1 from "variant_component" where "variant_component"."variant_id" = $1 or "variant_component"."component_variant_id" = $1 limit 1"#,
        &[&variant],
    )
    .await?;
    if bundled.is_some() {
        return Err(back("stock of a bundle or a bundle's component (TS routes it)"));
    }
    Ok(())
}

// ---- Serial units on a return (serials/returned.ts) -------------------------------------------

struct RetLine {
    order_line: Uuid,
    quantity: i64,
    packed: i64,
    came_back: i64,
}

struct Unit {
    id: Uuid,
    key: String,
    order_line: Option<Uuid>,
    return_id: Option<Uuid>,
}

/// `returnLines`.
async fn return_lines(ctx: &Ctx<'_>, ret: Uuid) -> R<Vec<RetLine>> {
    let rows = query_c(
        ctx,
        r#"select "return_request_line"."order_line_id", "return_request_line"."quantity", "order_line"."fulfilled_quantity" from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = $1"#,
        &[&ret],
    )
    .await?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let others: Vec<(Uuid, i64)> = query_c(
        ctx,
        r#"select "return_request_line"."order_line_id", sum("return_request_line"."quantity")::int from "return_request_line" inner join "return_request" on "return_request"."id" = "return_request_line"."return_request_id" where ("return_request_line"."order_line_id" = any($1) and "return_request"."id" <> $2 and "return_request"."received_at" is not null and "return_request"."resolution" is distinct from 'reship' and "return_request"."sent_back_at" is null) group by "return_request_line"."order_line_id""#,
        &[&ids, &ret],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), i64::from(r.get::<_, Option<i32>>(1).unwrap_or(0))))
    .collect();
    Ok(rows
        .iter()
        .map(|r| {
            let order_line: Uuid = r.get(0);
            RetLine {
                order_line,
                quantity: i64::from(r.get::<_, i32>(1)),
                packed: i64::from(r.get::<_, i32>(2)),
                came_back: others.iter().find(|o| o.0 == order_line).map(|o| o.1).unwrap_or(0),
            }
        })
        .collect())
}

/// `candidates`: units on these lines this return could be about, locked.
async fn candidates(ctx: &Ctx<'_>, ret: Uuid, lines: &[RetLine], statuses: &[&str]) -> R<Vec<Unit>> {
    if lines.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<Uuid> = lines.iter().map(|l| l.order_line).collect();
    let st: Vec<String> = statuses.iter().map(|s| s.to_string()).collect();
    Ok(query_c(
        ctx,
        r#"select "id", "serial_key", "order_line_id", "return_request_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."order_line_id" = any($2) and "serial_unit"."status" = any($3) and ("serial_unit"."return_request_id" is null or "serial_unit"."return_request_id" = $4)) order by "serial_unit"."id" for update"#,
        &[&ctx.scope.member.store_id, &ids, &st, &ret],
    )
    .await?
    .iter()
    .map(|r| Unit { id: r.get(0), key: r.get(1), order_line: r.get(2), return_id: r.get(3) })
    .collect())
}

/// `uniqueSerials`: [key, as scanned], blanks dropped, first scan kept.
fn unique_serials(serials: &[String]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = vec![];
    for s in serials {
        let key = serial_key(s);
        if !key.is_empty() && !out.iter().any(|(k, _)| *k == key) {
            out.push((key, s.clone()));
        }
    }
    out
}

/// `identify`: scanned, the return's own units, the claim's serial, or every unit of a line that came back.
async fn identify(ctx: &Ctx<'_>, r: &ReturnRow, statuses: &[&str], serials: &[String]) -> R<Vec<Unit>> {
    ascii_only(serials)?;
    let lines = return_lines(ctx, r.id).await?;
    let units = candidates(ctx, r.id, &lines, statuses).await?;
    let scanned = unique_serials(serials);
    if !scanned.is_empty() {
        let mut picked: Vec<Unit> = vec![];
        for (key, serial) in &scanned {
            match units.iter().find(|u| u.key == *key) {
                Some(u) => picked.push(Unit { id: u.id, key: u.key.clone(), order_line: u.order_line, return_id: u.return_id }),
                None => {
                    return Err(serial_err("SERIAL_NOT_ON_RETURN", format!("Serial {serial} is not one of the units sent with this order."), Some(serial.as_str())));
                }
            }
        }
        for l in &lines {
            let n = picked.iter().filter(|u| u.order_line == Some(l.order_line)).count() as i64;
            if n <= l.quantity {
                continue;
            }
            let unit = if l.quantity == 1 { "unit" } else { "units" };
            return Err(serial_err("SERIAL_TOO_MANY", format!("This return is for {} {unit} of the item, but {n} serials are picked.", l.quantity), None));
        }
        return Ok(picked);
    }
    let mut units = units;
    if units.iter().any(|u| u.return_id == Some(r.id)) {
        units.retain(|u| u.return_id == Some(r.id));
        return Ok(units);
    }
    let claim = r.serial_number.clone().unwrap_or_default();
    if !claim.is_ascii() {
        return Err(back("a claim serial with non-ASCII characters"));
    }
    let claim_key = serial_key(&claim);
    if units.iter().filter(|u| u.key == claim_key).count() == 1 {
        units.retain(|u| u.key == claim_key);
        return Ok(units);
    }
    units.retain(|u| {
        let line = lines.iter().find(|l| Some(l.order_line) == u.order_line);
        line.is_some_and(|l| l.packed - l.came_back <= l.quantity)
    });
    Ok(units)
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn unit_event(ctx: &Ctx<'_>, unit: Uuid, kind: &str, order: Option<Uuid>, ret: Option<Uuid>, author: Option<&str>, at: DateTime<Utc>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "serial_event" ("id", "store_id", "serial_unit_id", "kind", "order_id", "purchase_order_id", "return_request_id", "note", "author", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, null, $5, null, $6, $7)"#),
        &[&ctx.scope.member.store_id, &unit, &kind, &order, &ret, &author, &at],
    )
    .await?;
    Ok(())
}

/// `noteReturnedUnits`: the units are back with the shop, not in stock.
async fn note_returned_units(ctx: &Ctx<'_>, r: &ReturnRow, serials: &[String], author: Option<&str>) -> R<()> {
    let units = identify(ctx, r, &["sold", "replaced"], serials).await?;
    if units.is_empty() {
        return Ok(());
    }
    let ids: Vec<Uuid> = units.iter().map(|u| u.id).collect();
    exec_c(
        ctx,
        r#"update "serial_unit" set "status" = case when "serial_unit"."status" = 'replaced' then 'replaced' else 'returned' end, "return_request_id" = $1, "updated_at" = $2 where "serial_unit"."id" = any($3)"#,
        &[&r.id, &now(), &ids],
    )
    .await?;
    let at = now();
    for u in &units {
        unit_event(ctx, u.id, "returned", Some(r.order_id), Some(r.id), author, at).await?;
    }
    Ok(())
}

/// `noteRestockedUnits`: the return's items went back in stock, so its units did too.
async fn note_restocked_units(ctx: &Ctx<'_>, r: &ReturnRow, serials: &[String], author: Option<&str>) -> R<()> {
    let units = identify(ctx, r, &["sold", "returned", "replaced"], serials).await?;
    for u in &units {
        let loc = match u.order_line {
            Some(l) => line_location(ctx, l).await?,
            None => None,
        };
        exec_c(
            ctx,
            r#"update "serial_unit" set "status" = 'in_stock', "return_request_id" = $1, "location_id" = coalesce($2, "location_id"), "updated_at" = $3 where "serial_unit"."id" = $4"#,
            &[&r.id, &loc, &now(), &u.id],
        )
        .await?;
    }
    let at = now();
    for u in &units {
        unit_event(ctx, u.id, "restocked", Some(r.order_id), Some(r.id), author, at).await?;
    }
    Ok(())
}

// ---- returns.restock / returns.receive --------------------------------------------------------

/// `restockReturn`: the units not restocked yet go back on the shelf, logged as "returned".
async fn restock_return(ctx: &Ctx<'_>, id: Uuid, serials: &[String], by: Option<&str>) -> R<i64> {
    let r = lock_return(ctx, id).await?;
    expect(&r, &["received", "resolved"], "restocked before it arrives")?;
    if r.resolution.as_deref() == Some("reship") {
        return Err(bad("These items were sent out again, so they are not in stock."));
    }
    let lines = query_c(
        ctx,
        r#"select "return_request_line"."id", "return_request_line"."quantity", "return_request_line"."restocked_quantity", "return_request_line"."order_line_id", "order_line"."variant_id" from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = $1"#,
        &[&id],
    )
    .await?;
    let label = format!("{} R-{}", if r.kind == "rto" { "RTO" } else { "Return" }, r.number);
    let mut moved = 0i64;
    for l in &lines {
        let line_id: Uuid = l.get(0);
        let quantity = i64::from(l.get::<_, i32>(1));
        let remaining = quantity - i64::from(l.get::<_, i32>(2));
        if remaining <= 0 {
            continue;
        }
        let order_line: Uuid = l.get(3);
        let Some(variant) = l.get::<_, Option<Uuid>>(4) else {
            return Err(back("a returned line without a variant (TS answers)"));
        };
        plain_variant(ctx, variant).await?;
        let location = match line_location(ctx, order_line).await? {
            Some(x) => x,
            None => match selling_location(ctx, variant).await? {
                Some(x) => x,
                None => default_location(ctx).await?,
            },
        };
        adjust_stock(ctx, &variant, &location, remaining, "returned", Some(&label)).await?;
        exec_c(ctx, r#"update "return_request_line" set "restocked_quantity" = $1 where "return_request_line"."id" = $2"#, &[&(quantity as i32), &line_id]).await?;
        moved += remaining;
    }
    if moved > 0 {
        note_restocked_units(ctx, &r, serials, by).await?;
    }
    guard_hold(&r, &r.status)?;
    let at = now();
    exec_c(
        ctx,
        r#"update "return_request" set "restock" = true, "restocked_at" = coalesce("restocked_at", $1), "updated_at" = $1 where "return_request"."id" = $2"#,
        &[&at, &id],
    )
    .await?;
    Ok(moved)
}

/// `returns.restock`: answers `{ row, moved }`.
pub async fn returns_restock(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ret2_restock"), &i)?;
    let id = uid_at(&input, "id")?;
    let serials = strings_at(&input, "serials").unwrap_or_default();
    let by = ctx.session.email.clone();
    let moved = restock_return(ctx, id, &serials, Some(&by)).await?;
    let row = return_row(ctx, id).await?;
    let out = V::obj().set("row", row).set("moved", V::I(moved)).build();
    record_change(ctx, "returns.restock", &i, &out).await;
    Ok(out)
}

/// `restockAutomatically` of the saved return policy (`parseReturnPolicy`, default on).
async fn restocks_automatically(ctx: &Ctx<'_>) -> R<bool> {
    let raw: Option<Value> = query_opt_c(ctx, r#"select "returns" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let raw = match raw {
        None | Some(Value::Null) => json!({}),
        Some(v) => v,
    };
    match super::zparse::safe_parse(zprog!("ret2_policy"), &raw).map_err(|e| back(format!("return policy: {e}")))? {
        Some(p) => p.get("restockAutomatically").and_then(Value::as_bool).ok_or_else(|| back("return policy: restockAutomatically")),
        None => Ok(true),
    }
}

/// `returns.receive`: the parcel arrived; good items go back in stock by the shop's rule.
pub async fn returns_receive(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ret2_receive"), &i)?;
    let id = uid_at(&input, "id")?;
    let condition = s_at(&input, "condition").unwrap_or_default().to_string();
    let note: Option<String> = s_at(&input, "note").map(|n| js_trim(n).to_string()).filter(|n| !n.is_empty());
    let asked: Option<bool> = input.get("restock").and_then(Value::as_bool);
    let serials = strings_at(&input, "serials").unwrap_or_default();
    let by = ctx.session.email.clone();
    let r = lock_return(ctx, id).await?;
    if r.kind == "rto" {
        return Err(bad("An RTO is already received"));
    }
    expect(&r, &["approved", "in_transit"], "marked received")?;
    let restock = match asked {
        Some(b) => b,
        None => restocks_automatically(ctx).await? && condition == "good",
    };
    if r.kind == "exchange" {
        if let Some(sent) = r.exchange_order {
            let st = query_opt_c(ctx, r#"select "status" from "order" where "order"."id" = $1"#, &[&sent]).await?;
            if st.is_some_and(|s| s.get::<_, String>(0) != "cancelled") {
                return Err(back("the exchange's new item already went out (TS resolves it)"));
            }
        }
    }
    guard_hold(&r, "received")?;
    let at = now();
    exec_c(
        ctx,
        r#"update "return_request" set "status" = 'received', "received_at" = $1, "condition" = $2, "condition_note" = $3, "restock" = $4, "updated_at" = $1 where "return_request"."id" = $5"#,
        &[&at, &condition, &note, &restock, &id],
    )
    .await?;
    note_returned_units(ctx, &r, &serials, Some(&by)).await?;
    if restock {
        restock_return(ctx, id, &[], Some(&by)).await?;
    }
    super::order_recompute::recompute(ctx, r.order_id).await?;
    outbox(ctx, "return.received", json!({ "orderId": r.order_id.to_string(), "returnId": r.id.to_string() })).await?;
    let out = return_row(ctx, id).await?;
    record_change(ctx, "returns.receive", &i, &out).await;
    Ok(out)
}

// ---- serials.add / serials.importRows (serials/add.ts) ----------------------------------------

pub(super) struct Refused {
    serial: String,
    reason: &'static str,
    message: String,
}

#[derive(Default)]
pub(super) struct Added {
    pub(super) added: Vec<(Uuid, String)>,
    pub(super) refused: Vec<Refused>,
}

/// A `SerialError` thrown before anything is written, or `assertLocations` refusing the place.
pub(super) enum SerialFail {
    Serial(&'static str, String),
    NoLocation,
}

impl Added {
    fn refuse(&mut self, serial: impl Into<String>, reason: &'static str, message: impl Into<String>) {
        self.refused.push(Refused { serial: serial.into(), reason, message: message.into() });
    }

    pub(super) fn to_v(&self) -> V {
        V::obj()
            .set("added", V::A(self.added.iter().map(|(id, s)| V::obj().set("id", V::S(id.to_string())).set("serial", V::S(s.clone())).build()).collect()))
            .set(
                "refused",
                V::A(
                    self.refused
                        .iter()
                        .map(|r| V::obj().set("serial", V::S(r.serial.clone())).set("reason", V::S(r.reason.into())).set("message", V::S(r.message.clone())).build())
                        .collect(),
                ),
            )
            .build()
    }
}

/// `addUnits` without a purchase-order receipt: each good serial added or put back in stock.
pub(super) async fn add_units(ctx: &Ctx<'_>, variant: Uuid, serials: &[String], location: Uuid, author: &str) -> R<Added> {
    let mut out = Added::default();
    let mut wanted: Vec<(String, String)> = vec![];
    for raw in serials {
        let serial = clean_serial(raw);
        let key = serial_key(raw);
        if key.is_empty() {
            continue;
        }
        if serial.len() > SERIAL_LENGTH_MAX {
            out.refuse(&serial[..40], "too_long", format!("A serial can be {SERIAL_LENGTH_MAX} characters."));
        } else if wanted.iter().any(|(k, _)| *k == key) {
            out.refuse(serial.clone(), "twice", format!("Serial {serial} is in the list twice."));
        } else {
            wanted.push((key, serial));
        }
    }
    let keys: Vec<String> = wanted.iter().map(|(k, _)| k.clone()).collect();
    let before = if keys.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "id", "serial", "status", "order_id", "serial_key", "variant_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."serial_key" = any($2)) order by "serial_unit"."id" for update"#,
            &[&ctx.scope.member.store_id, &keys],
        )
        .await?
    };
    let mine: Vec<&tokio_postgres::Row> = before.iter().filter(|u| u.get::<_, Uuid>(5) == variant).collect();
    let mut insert: Vec<(String, String)> = vec![];
    let mut revive: Vec<(Uuid, String)> = vec![];
    for (key, serial) in &wanted {
        // `new Map(...)`: the last row of a key wins.
        let unit = mine.iter().rev().find(|u| u.get::<_, String>(4) == *key);
        match unit {
            Some(u) => {
                let status: String = u.get(2);
                if status == "returned" || status == "written_off" {
                    revive.push((u.get(0), u.get(1)));
                } else {
                    let reason = match status.as_str() {
                        "sold" => "sold",
                        "replaced" => "replaced",
                        _ => "in_stock",
                    };
                    let msg = not_in_stock_message(ctx, u).await?;
                    out.refuse(serial.clone(), reason, msg);
                }
            }
            None => insert.push((serial.clone(), key.clone())),
        }
    }
    if !insert.is_empty() {
        let mut made: Vec<String> = vec![];
        for (serial, key) in &insert {
            let row = query_opt_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "serial_unit" ("id", "store_id", "variant_id", "serial", "serial_key", "status", "location_id", "purchase_order_line_id", "purchase_order_receipt_id") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'in_stock', $5, null, null) on conflict do nothing returning "id", "serial", "serial_key""#),
                &[&ctx.scope.member.store_id, &variant, serial, key, &location],
            )
            .await?;
            if let Some(r) = row {
                made.push(r.get(2));
                out.added.push((r.get(0), r.get(1)));
            }
        }
        for (serial, key) in &insert {
            if !made.contains(key) {
                out.refuse(serial.clone(), "in_stock", format!("Serial {serial} is already in stock."));
            }
        }
    }
    if !revive.is_empty() {
        let ids: Vec<Uuid> = revive.iter().map(|(id, _)| *id).collect();
        exec_c(
            ctx,
            r#"update "serial_unit" set "status" = 'in_stock', "location_id" = $1, "updated_at" = $2 where "serial_unit"."id" = any($3)"#,
            &[&location, &now(), &ids],
        )
        .await?;
        out.added.extend(revive);
    }
    let at = now();
    for (id, _) in &out.added {
        unit_event(ctx, *id, "added", None, None, Some(author), at).await?;
    }
    Ok(out)
}

/// `itemLabel`.
fn item_label(product: &str, variant: &str) -> String {
    let t = js_trim(variant).to_ascii_lowercase();
    if t.is_empty() || t == "default" || t == "default title" {
        product.to_string()
    } else {
        format!("{product} / {variant}")
    }
}

/// `addSerials`.
pub(super) async fn add_serials(ctx: &Ctx<'_>, variant: Uuid, serials: &[String], location: Option<Uuid>, author: &str) -> R<Result<Added, SerialFail>> {
    let found = query_opt_c(
        ctx,
        r#"select "variant"."title", "product"."title", "product"."track_serials" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = $1 and "variant"."store_id" = $2)"#,
        &[&variant, &ctx.scope.member.store_id],
    )
    .await?;
    let Some(found) = found else { return Ok(Err(SerialFail::Serial("SERIAL_NOT_FOUND", "Product not found.".into()))) };
    let name = item_label(&found.get::<_, String>(1), &found.get::<_, String>(0));
    if !found.get::<_, bool>(2) {
        return Ok(Err(SerialFail::Serial("SERIALS_OFF", format!("Turn on serial numbers for {name} first."))));
    }
    if query_opt_c(ctx, r#"select 1 from "variant_component" where "variant_component"."variant_id" = $1 limit 1"#, &[&variant]).await?.is_some() {
        return Ok(Err(SerialFail::Serial("SERIALS_OFF", format!("{name} is made from other items. Add the serials on those items."))));
    }
    if !serials.iter().any(|s| !serial_key(s).is_empty()) {
        return Ok(Err(SerialFail::Serial("SERIAL_EMPTY", "Scan or type at least one serial number.".into())));
    }
    let location = match location {
        Some(l) => {
            if query_opt_c(ctx, r#"select 1 from "location" where "location"."id" = $1"#, &[&l]).await?.is_none() {
                return Ok(Err(SerialFail::NoLocation));
            }
            l
        }
        None => default_location(ctx).await?,
    };
    Ok(Ok(add_units(ctx, variant, serials, location, author).await?))
}

/// `parseSerialList` for ASCII text.
fn parse_serial_list(text: &str) -> Vec<String> {
    text.split(['\r', '\n', ',', ';', '\t']).map(clean_serial).filter(|s| !s.is_empty()).collect()
}

/// `serials.add`: typed, scanned or pasted units on the shelf.
pub async fn serials_add(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ser2_add"), &i)?;
    let variant = uid_at(&input, "variantId")?;
    let typed = strings_at(&input, "serials").unwrap_or_default();
    let list = s_at(&input, "list").unwrap_or_default().to_string();
    if typed.is_empty() && js_trim(&list).is_empty() {
        return Err(back("no serials (TS answers the input error)"));
    }
    ascii_only(&typed)?;
    if !list.is_ascii() {
        return Err(back("a pasted list with non-ASCII characters (TS cleans it)"));
    }
    let mut serials = typed;
    serials.extend(parse_serial_list(&list));
    if serials.len() > SERIALS_PER_CALL {
        return Err(bad(format!("Add at most {SERIALS_PER_CALL} serials at a time.")));
    }
    let location = match s_at(&input, "locationId") {
        Some(l) => Some(uid(l)?),
        None => None,
    };
    let by = ctx.session.email.clone();
    let out = match add_serials(ctx, variant, &serials, location, &by).await? {
        Ok(a) => a.to_v(),
        Err(SerialFail::Serial(code, msg)) => return Err(serial_err(code, msg, None)),
        Err(SerialFail::NoLocation) => return Err(back("location not found (TS throws it unmapped)")),
    };
    record_change(ctx, "serials.add", &i, &out).await;
    Ok(out)
}

/// `serials.importRows`: a file of SKU and serial; each row stands alone.
pub async fn serials_import_rows(ctx: &Ctx<'_>, i: In) -> R<V> {
    super::heavy::heavy(ctx, "bulk").await?;
    let input = parse_in(zprog!("in_ser2_import_rows"), &i)?;
    let rows: Vec<(String, String)> = input
        .get("rows")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|r| (s_at(r, "sku").unwrap_or_default().to_string(), s_at(r, "serial").unwrap_or_default().to_string()))
        .collect();
    if rows.iter().any(|(sku, serial)| !sku.is_ascii() || !serial.is_ascii()) {
        return Err(back("a SKU or serial with non-ASCII characters"));
    }
    let location = match s_at(&input, "locationId") {
        Some(l) => Some(uid(l)?),
        None => None,
    };
    let by = ctx.session.email.clone();
    let norm = |s: &str| js_trim(s).to_ascii_lowercase();
    let mut skus: Vec<String> = vec![];
    for (sku, _) in &rows {
        let k = norm(sku);
        if !k.is_empty() && !skus.contains(&k) {
            skus.push(k);
        }
    }
    let found: Vec<(Uuid, String)> = if skus.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "id", lower(trim("sku")) from "variant" where ("variant"."store_id" = $1 and "variant"."archived_at" is null and lower(trim("variant"."sku")) = any($2))"#,
            &[&ctx.scope.member.store_id, &skus],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect()
    };
    let mut out = Added::default();
    let mut lists: Vec<(Uuid, Vec<String>)> = vec![];
    for (sku, serial) in &rows {
        let k = norm(sku);
        let matches: Vec<&(Uuid, String)> = found.iter().filter(|v| v.1 == k).collect();
        if matches.len() != 1 {
            let why = if matches.is_empty() { "was not found" } else { "is on more than one product" };
            let shown = if js_trim(sku).is_empty() { "(empty)".to_string() } else { js_trim(sku).to_string() };
            out.refuse(clean_serial(serial), "unknown_sku", format!("SKU {shown} {why}."));
        } else {
            let id = matches[0].0;
            match lists.iter_mut().find(|(v, _)| *v == id) {
                Some((_, xs)) => xs.push(serial.clone()),
                None => lists.push((id, vec![serial.clone()])),
            }
        }
    }
    for (variant, serials) in &lists {
        match add_serials(ctx, *variant, serials, location, &by).await? {
            Ok(a) => {
                out.added.extend(a.added);
                out.refused.extend(a.refused);
            }
            Err(SerialFail::NoLocation) => return Err(back("location not found (TS throws it unmapped)")),
            Err(SerialFail::Serial(_, msg)) => {
                for s in serials {
                    out.refuse(clean_serial(s), "serials_off", msg.clone());
                }
            }
        }
    }
    let v = out.to_v();
    record_change(ctx, "serials.importRows", &i, &v).await;
    Ok(v)
}

// ---- shipments.joinParcels (order/parcel-join.ts) ---------------------------------------------

struct Parcel {
    id: Uuid,
    position: i32,
    status: String,
    location: Uuid,
    gst: Option<Uuid>,
    needs_transfer: bool,
    held: bool,
    money: [Option<i32>; 6],
    tax_breakdown: Option<Value>,
    estimate: Option<Value>,
}

struct PLine {
    id: Uuid,
    parcel: Uuid,
    order_line: Uuid,
    variant: Option<Uuid>,
    quantity: i32,
    fulfilled: i32,
}

/// `parcelRouteOf`: the index of the saved route entry a parcel reads.
fn route_of(routes: &[Value], id: Uuid, location: Uuid, status: &str) -> Option<usize> {
    let s = |r: &Value, k: &str| r.get(k).and_then(Value::as_str).map(String::from);
    let (id, location) = (id.to_string(), location.to_string());
    let by_id = routes.iter().position(|r| s(r, "fulfillmentOrderId").as_deref() == Some(id.as_str()));
    if by_id.is_some() {
        return by_id;
    }
    let here: Vec<usize> = (0..routes.len()).filter(|&i| s(&routes[i], "locationId").as_deref() == Some(location.as_str())).collect();
    let on_hold = status == "on_hold";
    here.iter().copied().find(|&i| routes[i].get("onHold") == Some(&Value::Bool(on_hold))).or_else(|| here.first().copied())
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `total`: the sum, null when one is null (or missing: JS gives NaN, written as null).
fn total(vals: &[Option<&Value>]) -> R<Value> {
    let mut n = 0i64;
    for v in vals {
        match v {
            Some(Value::Number(x)) => n += x.as_i64().ok_or_else(|| back("a saved route amount that is not whole"))?,
            None | Some(Value::Null) => return Ok(Value::Null),
            Some(_) => return Err(back("an odd saved route amount")),
        }
    }
    Ok(json!(n))
}

/// `joinParcelRoutes`.
fn join_routes(delivery: &Value, kept: Uuid, joined: &[(Uuid, Uuid, String, Vec<Option<Uuid>>)], others: &[(Uuid, Uuid, String)]) -> R<Value> {
    let mut base = delivery.clone();
    let ids: Vec<String> = joined.iter().map(|j| j.0.to_string()).collect();
    if let Some(late) = base.get_mut("lateQuote").filter(|l| l.is_object()) {
        if let Some(Value::Array(ps)) = late.get_mut("parcels") {
            for p in ps.iter_mut() {
                let hit = p.get("fulfillmentOrderId").and_then(Value::as_str).is_some_and(|f| !f.is_empty() && ids.iter().any(|i| i == f));
                if hit {
                    p["fulfillmentOrderId"] = json!(kept.to_string());
                }
            }
        } else if late.get("parcels").is_some_and(|p| !p.is_null()) {
            return Err(back("odd late quote parcels"));
        }
    }
    let routes: Vec<Value> = match delivery.get("parcels") {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.clone(),
        Some(_) => return Err(back("odd saved delivery parcels")),
    };
    let mut own: Vec<usize> = vec![];
    for j in joined {
        if let Some(i) = route_of(&routes, j.0, j.1, &j.2) {
            if !own.contains(&i) {
                own.push(i);
            }
        }
    }
    let Some(&first) = own.first() else { return Ok(base) };
    let elsewhere: Vec<usize> = others.iter().filter_map(|o| route_of(&routes, o.0, o.1, &o.2)).collect();
    let replaced: Vec<usize> = own.iter().copied().filter(|i| !elsewhere.contains(i)).collect();
    let insured = own.iter().any(|&i| truthy(routes[i].get("insured")));
    let latest = |i: usize| routes[i].get("promisedLatest").and_then(Value::as_str).unwrap_or("").to_string();
    let mut by_promise = own.clone();
    by_promise.sort_by_key(|&i| std::cmp::Reverse(latest(i)));
    let promise = by_promise.first().map(|&i| &routes[i]);
    let insurance = if insured {
        total(&replaced.iter().filter(|&&i| truthy(routes[i].get("insured"))).map(|&i| routes[i].get("insurancePaise")).collect::<Vec<_>>())?
    } else {
        Value::Null
    };
    let mut markup: Option<i64> = Some(0);
    for &i in &replaced {
        match routes[i].get("markupPaise") {
            Some(Value::Number(x)) => markup = markup.map(|m| m + x.as_i64().unwrap_or(0)),
            Some(Value::Null) => {}
            _ => markup = None,
        }
        if routes[i].get("markupPaise").and_then(Value::as_number).is_some_and(|x| x.as_i64().is_none()) {
            return Err(back("a saved markup that is not whole"));
        }
    }
    let mut variant_ids: Vec<Value> = vec![];
    for j in joined {
        for v in &j.3 {
            let v = v.map(|u| json!(u.to_string())).unwrap_or(Value::Null);
            if !variant_ids.contains(&v) {
                variant_ids.push(v);
            }
        }
    }
    let pick = |k: &str| promise.and_then(|p| p.get(k)).filter(|v| !v.is_null()).cloned().unwrap_or(Value::Null);
    let mut merged = json!({
        "locationId": routes[first].get("locationId").cloned().unwrap_or(Value::Null),
        "onHold": false,
        "fulfillmentOrderId": kept.to_string(),
        "variantIds": variant_ids,
        "insured": insured,
        "insurancePaise": insurance,
        "markupPaise": markup.map(|m| json!(m)).unwrap_or(Value::Null),
        "courierCostPaise": total(&replaced.iter().map(|&i| routes[i].get("courierCostPaise")).collect::<Vec<_>>())?,
        "promisedEarliest": pick("promisedEarliest"),
        "promisedLatest": pick("promisedLatest"),
    });
    if routes[first].get("locationId").is_none() {
        if let Some(m) = merged.as_object_mut() {
            m.remove("locationId");
        }
    }
    if let Some(route) = routes[first].get("route") {
        merged["route"] = route.clone();
    }
    let at = (0..routes.len()).find(|i| replaced.contains(i));
    let mut rest: Vec<Value> = (0..routes.len()).filter(|i| !replaced.contains(i)).map(|i| routes[i].clone()).collect();
    let at = at.unwrap_or(rest.len()).min(rest.len());
    rest.insert(at, merged);
    base["parcels"] = Value::Array(rest);
    Ok(base)
}

/// `shipments.joinParcels` ("Ship together"): the named parcels become the first of them.
pub async fn shipments_join_parcels(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_shp2_join_parcels"), &i)?;
    let order_id = uid_at(&input, "orderId")?;
    let mut wanted: Vec<Uuid> = vec![];
    for v in input.get("fulfillmentOrderIds").and_then(Value::as_array).cloned().unwrap_or_default() {
        let u = uid(v.as_str().unwrap_or_default())?;
        if !wanted.contains(&u) {
            wanted.push(u);
        }
    }
    let Some(o) = query_opt_c(ctx, r#"select "status", "imported_from", "shipping" from "order" where "order"."id" = $1 for update"#, &[&order_id]).await? else {
        return Err(back("order not found (TS throws it unmapped)"));
    };
    let status: String = o.get(0);
    if status == "draft" || status == "cancelled" || o.get::<_, Option<String>>(1).is_some() {
        return Err(back("order cannot be shipped from here (TS throws it unmapped)"));
    }
    let shipping: Option<Value> = o.get(2);
    let drafts = query_opt_c(ctx, "select 1 from invoice where order_id = $1 and kind = 'tax_invoice' and status = 'draft' limit 1", &[&order_id]).await?;
    if drafts.is_some() {
        return Err(back("a GST invoice draft on the order (TS rebuilds it)"));
    }
    let parcels: Vec<Parcel> = query_c(
        ctx,
        r#"select "id", "position", "status", "location_id", "gst_registration_id", "needs_transfer", "held_at" is not null, "subtotal_paise", "discount_paise", "adjustment_paise", "shipping_paise", "total_paise", "tax_paise", "tax_breakdown", "delivery_estimate" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" asc for update"#,
        &[&order_id],
    )
    .await?
    .iter()
    .map(|r| Parcel {
        id: r.get(0),
        position: r.get(1),
        status: r.get(2),
        location: r.get(3),
        gst: r.get(4),
        needs_transfer: r.get(5),
        held: r.get(6),
        money: [r.get(7), r.get(8), r.get(9), r.get(10), r.get(11), r.get(12)],
        tax_breakdown: r.get(13),
        estimate: r.get(14),
    })
    .collect();
    let lines: Vec<PLine> = query_c(
        ctx,
        r#"select "fulfillment_order_line"."id", "fulfillment_order_line"."fulfillment_order_id", "fulfillment_order_line"."order_line_id", "order_line"."variant_id", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity" from "fulfillment_order_line" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where "order_line"."order_id" = $1 order by "fulfillment_order_line"."id" asc for update of "fulfillment_order_line""#,
        &[&order_id],
    )
    .await?
    .iter()
    .map(|r| PLine { id: r.get(0), parcel: r.get(1), order_line: r.get(2), variant: r.get(3), quantity: r.get(4), fulfilled: r.get(5) })
    .collect();
    let labels: Vec<Option<Uuid>> = query_c(ctx, r#"select "fulfillment_order_id" from "shipment" where ("shipment"."order_id" = $1 and "shipment"."status" <> 'cancelled')"#, &[&order_id])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let invoiced: Vec<Uuid> = query_c(
        ctx,
        "select fulfillment_order_id as parcel_id from invoice where order_id = $1 and kind = 'tax_invoice' and status = 'issued' and fulfillment_order_id is not null",
        &[&order_id],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    let delivery: Option<Value> = shipping.as_ref().and_then(|s| s.get("delivery")).filter(|d| !d.is_null()).cloned();
    let routes: Vec<Value> = match delivery.as_ref().and_then(|d| d.get("parcels")) {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.clone(),
        Some(_) => return Err(back("odd saved delivery parcels")),
    };
    let route_key = |p: &Parcel| -> R<Option<String>> {
        Ok(match route_of(&routes, p.id, p.location, &p.status).and_then(|i| routes[i].get("route")).and_then(|r| r.get("key")) {
            None | Some(Value::Null) => None,
            Some(Value::String(k)) => Some(k.clone()),
            Some(_) => return Err(back("odd saved route key")),
        })
    };
    // The shelf: one ask per variant and place for the order's unsent units in open parcels.
    let mut keys: Vec<String> = vec![];
    let mut asks: Vec<Ask> = vec![];
    for p in parcels.iter().filter(|p| p.status == "open" || p.status == "on_hold") {
        for l in lines.iter().filter(|l| l.parcel == p.id) {
            let key = format!("{}:{}", l.variant.map(|v| v.to_string()).unwrap_or_else(|| "null".into()), p.location);
            let unsent = i64::from(l.quantity - l.fulfilled);
            match keys.iter().position(|k| *k == key) {
                Some(i) => {
                    asks[i].quantity += unsent;
                    asks[i].order_line_id = l.order_line.to_string();
                }
                None => {
                    keys.push(key);
                    asks.push(Ask { order_line_id: l.order_line.to_string(), quantity: unsent, location_id: Some(p.location.to_string()) });
                }
            }
        }
    }
    let found = lines_availability(ctx, &asks).await?;
    let shelf: HashMap<String, i64> = keys.iter().enumerate().map(|(i, k)| (k.clone(), found.get(i).map(|a| a.in_stock).unwrap_or(0))).collect();

    // `joinBlock` over the picked parcels, in parcel order.
    let picked: Vec<&Parcel> = parcels.iter().filter(|p| wanted.contains(&p.id)).collect();
    if picked.len() < wanted.len() || picked.len() < 2 {
        return Err(back("a parcel is gone or too few (TS refuses it unmapped)"));
    }
    for p in &picked {
        let pl: Vec<&PLine> = lines.iter().filter(|l| l.parcel == p.id).collect();
        let shipped = labels.iter().any(|l| l.is_none() || *l == Some(p.id));
        if p.status == "cancelled" || pl.is_empty() || p.status == "fulfilled" || shipped || pl.iter().any(|l| l.fulfilled > 0) || p.held || p.needs_transfer || invoiced.contains(&p.id) {
            return Err(back("a parcel that cannot join (TS refuses it unmapped)"));
        }
    }
    let first = picked[0];
    let first_key = route_key(first)?;
    for p in &picked {
        if p.location != first.location || p.gst != first.gst {
            return Err(back("different places (TS refuses it unmapped)"));
        }
        if route_key(p)? != first_key {
            return Err(back("different couriers (TS refuses it unmapped)"));
        }
    }
    let mut want: Vec<(String, i64)> = vec![];
    for l in lines.iter().filter(|l| picked.iter().any(|p| p.id == l.parcel)) {
        let v = l.variant.map(|v| v.to_string()).unwrap_or_else(|| "null".into());
        match want.iter_mut().find(|w| w.0 == v) {
            Some(w) => w.1 += i64::from(l.quantity),
            None => want.push((v, i64::from(l.quantity))),
        }
    }
    if !want.iter().all(|(v, q)| shelf.get(&format!("{v}:{}", first.location)).copied().unwrap_or(0) >= *q) {
        return Err(back("items not arrived (TS refuses it unmapped)"));
    }
    let _ = first.position;

    // `joinedMoney`: shares that add up need GST merged, which stays with TS.
    let others: Vec<&Parcel> = parcels.iter().filter(|p| !wanted.contains(&p.id) && p.status != "cancelled").collect();
    let whole = others.is_empty();
    let all_gst = picked.iter().all(|p| p.tax_breakdown.as_ref().is_some_and(|t| t.get("byRate").is_some_and(Value::is_array)));
    let all_totals = picked.iter().all(|p| p.money[4].is_some());
    if !whole && all_gst && all_totals {
        return Err(back("parcel money shares to add up (TS merges the GST)"));
    }
    // The later window.
    let mut estimates: Vec<&Value> = vec![];
    for p in &picked {
        match &p.estimate {
            None | Some(Value::Null) => {}
            Some(Value::Array(_)) => return Err(back("odd delivery estimate")),
            Some(e) => {
                if e.get("latest").and_then(Value::as_str).is_none() {
                    return Err(back("delivery estimate without latest"));
                }
                estimates.push(e);
            }
        }
    }
    estimates.sort_by_key(|e| std::cmp::Reverse(e.get("latest").and_then(Value::as_str).unwrap_or("").to_string()));
    let estimate: Option<Value> = estimates.first().map(|e| (*e).clone());

    let kept = first.id;
    let emptied: Vec<Uuid> = picked.iter().skip(1).map(|p| p.id).collect();
    // `moveLines`.
    let mut row_of: Vec<(Uuid, Uuid)> = lines.iter().filter(|l| l.parcel == kept).map(|l| (l.order_line, l.id)).collect();
    for line in lines.iter().filter(|l| emptied.contains(&l.parcel)) {
        match row_of.iter().find(|(ol, _)| *ol == line.order_line).map(|(_, id)| *id) {
            Some(into) => {
                exec_c(ctx, r#"update "fulfillment_order_line" set "quantity" = "fulfillment_order_line"."quantity" + $1 where "fulfillment_order_line"."id" = $2"#, &[&line.quantity, &into]).await?;
                exec_c(ctx, r#"delete from "fulfillment_order_line" where "fulfillment_order_line"."id" = $1"#, &[&line.id]).await?;
            }
            None => {
                exec_c(ctx, r#"update "fulfillment_order_line" set "fulfillment_order_id" = $1 where "fulfillment_order_line"."id" = $2"#, &[&kept, &line.id]).await?;
                row_of.push((line.order_line, line.id));
            }
        }
    }
    let none_i: Option<i32> = None;
    let none_j: Option<Value> = None;
    exec_c(
        ctx,
        r#"update "fulfillment_order" set "subtotal_paise" = $1, "discount_paise" = $1, "adjustment_paise" = $1, "shipping_paise" = $1, "total_paise" = $1, "tax_paise" = $1, "tax_breakdown" = $2, "status" = 'cancelled', "updated_at" = $3 where "fulfillment_order"."id" = any($4)"#,
        &[&none_i, &none_j, &now(), &emptied],
    )
    .await?;
    exec_c(
        ctx,
        r#"update "fulfillment_order" set "subtotal_paise" = $1, "discount_paise" = $1, "adjustment_paise" = $1, "shipping_paise" = $1, "total_paise" = $1, "tax_paise" = $1, "tax_breakdown" = $2, "status" = 'open', "delivery_estimate" = $3, "updated_at" = $4 where "fulfillment_order"."id" = $5"#,
        &[&none_i, &none_j, &estimate, &now(), &kept],
    )
    .await?;
    exec_c(ctx, r#"update "shipment" set "fulfillment_order_id" = $1 where "shipment"."fulfillment_order_id" = any($2)"#, &[&kept, &emptied]).await?;

    if let (Some(ship), Some(d)) = (shipping.as_ref(), delivery.as_ref()) {
        if truthy(Some(d)) {
            let vids = |id: Uuid| lines.iter().filter(|l| l.parcel == id).map(|l| l.variant).collect::<Vec<_>>();
            let joined: Vec<(Uuid, Uuid, String, Vec<Option<Uuid>>)> = picked.iter().map(|p| (p.id, p.location, p.status.clone(), vids(p.id))).collect();
            let rest: Vec<(Uuid, Uuid, String)> = others.iter().map(|p| (p.id, p.location, p.status.clone())).collect();
            let next = join_routes(d, kept, &joined, &rest)?;
            let mut ship = ship.clone();
            ship["delivery"] = next;
            exec_c(ctx, r#"update "order" set "shipping" = $1 where "order"."id" = $2"#, &[&ship, &order_id]).await?;
        }
    }
    let units: i64 = lines.iter().filter(|l| picked.iter().any(|p| p.id == l.parcel)).map(|l| i64::from(l.quantity)).sum();
    let body = format!("Ships together: {} parcels joined into one with {units} items, for one label.", picked.len());
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&ctx.scope.member.store_id, &order_id, &body, &ctx.session.email],
    )
    .await?;
    let out = V::obj().set("parcelId", V::S(kept.to_string())).build();
    record_change(ctx, "shipments.joinParcels", &i, &out).await;
    Ok(out)
}
