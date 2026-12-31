//! Serial numbers scanned with a courier booking: core serials/pack.ts `assertPackSerials` (before
//! the courier is asked) and `recordPackedSerials` (once the parcel's lines are packed), with
//! `resolve`, `leftToPack`, `uniqueSerials`, `notInStockMessage` and `linkReplacementUnits`.
//!
//! A refusal is TS's `SerialError` through `serialRefusal` (400, `{ code, serial }`). Handed back:
//! a scan that is not plain ASCII (`cleanSerial` strips every Unicode control and format
//! character; only the ASCII ones are read here), a line id not in the lower-case form, anything
//! zod would refuse, an order line without a variant, and a variant whose name is not found.
use super::kit_writes_a::{back, now};
use super::kit_writes_orders1::{clean_serial, serial_err, serial_key};
use super::{query_c, query_opt_c, R};
use crate::Ctx;
use serde_json::Value;
use std::collections::HashMap;
use uuid::Uuid;

/// `lineSerialsInput` at most this many lines (`BULK_MAX`), each at most `SERIALS_PER_CALL`
/// scans of at most 200 characters.
const LINES_MAX: usize = 200;
const SERIALS_MAX: usize = 1000;
const SERIAL_INPUT_MAX: usize = 200;

/// `PackSerials`: the scans of each order line (`by` is the session's email).
#[derive(Clone, Debug, Default)]
pub(super) struct Scans {
    pub lines: Vec<(Uuid, Vec<String>)>,
}

impl Scans {
    /// `input.lines.some((l) => l.serials.length > 0)`: blanks count here.
    fn any(&self) -> bool {
        self.lines.iter().any(|l| !l.1.is_empty())
    }
}

/// `serials` of a Create shipment input, as `packSerials` passes it on (none when no lines).
pub(super) fn parse(input: &Value) -> R<Option<Scans>> {
    let lines = match input.get("serials") {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Array(a)) => a,
        Some(_) => return Err(back("createShipment: serials not a list")),
    };
    if lines.len() > LINES_MAX {
        return Err(back("createShipment: too many serial lines (zod)"));
    }
    let mut out = Vec::new();
    for l in lines {
        let line = l.get("lineId").and_then(Value::as_str).and_then(super::courier_book::plain_uuid);
        let Some(line) = line else { return Err(back("createShipment: serial lineId not a plain lower-case uuid")) };
        let Some(list) = l.get("serials").and_then(Value::as_array) else { return Err(back("createShipment: serials of a line")) };
        if list.len() > SERIALS_MAX {
            return Err(back("createShipment: too many serials on a line (zod)"));
        }
        let mut serials = Vec::new();
        for s in list {
            let Some(s) = s.as_str() else { return Err(back("createShipment: a serial not text")) };
            if !s.is_ascii() || s.len() > SERIAL_INPUT_MAX {
                return Err(back("createShipment: a serial not plain ASCII, or too long"));
            }
            serials.push(s.to_string());
        }
        out.push((line, serials));
    }
    Ok(if out.is_empty() { None } else { Some(Scans { lines: out }) })
}

/// `uniqueSerials`: [key, as scanned] in scan order, blanks dropped.
pub(super) fn unique_serials(serials: &[String]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for s in serials {
        let key = serial_key(s);
        if !key.is_empty() && !out.iter().any(|(k, _)| *k == key) {
            out.push((key, s.clone()));
        }
    }
    out
}

/// A `serial_unit` row as `resolve` reads it.
struct Unit {
    id: Uuid,
    serial: String,
    key: String,
    variant: Uuid,
    status: String,
    order: Option<Uuid>,
    order_line: Option<Uuid>,
    location: Option<Uuid>,
}

async fn order_number(ctx: &Ctx<'_>, order: Uuid) -> R<Option<i32>> {
    Ok(query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&order]).await?.map(|r| r.get(0)))
}

/// `notInStockMessage`.
async fn not_in_stock_message(ctx: &Ctx<'_>, unit: &Unit) -> R<String> {
    let number = match unit.order {
        Some(o) => order_number(ctx, o).await?,
        None => None,
    };
    let serial = &unit.serial;
    if unit.status == "sold" {
        return Ok(match number {
            None => format!("Serial {serial} was already sold."),
            Some(n) => format!("Serial {serial} was already sold with order #{n}."),
        });
    }
    let why = match unit.status.as_str() {
        "in_stock" => "is already in stock",
        "returned" => "came back from a customer and is not in stock",
        "replaced" => "was replaced for a customer and is not in stock",
        "written_off" => "was removed from your serial numbers",
        _ => return Err(back("serials: unknown unit status")),
    };
    Ok(format!("Serial {serial} {why}."))
}

/// `resolve`: reads and locks every scanned unit and refuses the first that cannot go out.
/// `packing`: units of each line this call packs. A unit already sold on its line is left out.
async fn resolve(ctx: &Ctx<'_>, order: Uuid, scans: &Scans, packing: &HashMap<Uuid, i64>) -> R<Vec<(Unit, Uuid)>> {
    let scanned: Vec<(Uuid, Vec<(String, String)>)> = scans.lines.iter().map(|(l, s)| (*l, unique_serials(s))).filter(|(_, u)| !u.is_empty()).collect();
    if scanned.is_empty() {
        return Ok(vec![]);
    }
    let mut line_ids: Vec<Uuid> = scanned.iter().map(|l| l.0).collect();
    line_ids.sort();
    line_ids.dedup();
    let own: i32 = query_c(ctx, r#"select count(*)::int from "order_line" where ("order_line"."order_id" = $1 and "order_line"."id" = any($2))"#, &[&order, &line_ids]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    if own as usize != line_ids.len() {
        return Err(serial_err("SERIAL_LINE_NOT_FOUND", "That item is not on this order.", None));
    }
    let items = super::kit_batch_b::serial_lines(ctx, order).await?;
    let keys: Vec<&String> = scanned.iter().flat_map(|l| l.1.iter().map(|(k, _)| k)).collect();
    // `keys.find((k, i) => keys.indexOf(k) !== i)`: the first key seen again.
    let twice = keys.iter().enumerate().find(|(i, k)| keys.iter().position(|x| x == *k) != Some(*i)).map(|(_, k)| (*k).clone());
    let mut wanted: Vec<String> = keys.iter().map(|k| (*k).clone()).collect();
    wanted.sort();
    wanted.dedup();
    let units: Vec<Unit> = query_c(
        ctx,
        r#"select "id", "serial", "serial_key", "variant_id", "status"::text, "order_id", "order_line_id", "location_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."serial_key" = any($2)) order by "serial_unit"."id" for update"#,
        &[&ctx.scope.member.store_id, &wanted],
    )
    .await?
    .iter()
    .map(|r| Unit { id: r.get(0), serial: r.get(1), key: r.get(2), variant: r.get(3), status: r.get(4), order: r.get(5), order_line: r.get(6), location: r.get(7) })
    .collect();
    let mut units: Vec<Option<Unit>> = units.into_iter().map(Some).collect();

    let mut out: Vec<(Unit, Uuid)> = Vec::new();
    for (line, serials) in &scanned {
        let takes: Vec<&super::kit_batch_b::Item> = items.iter().filter(|i| i.line_id == *line).collect();
        // The product does not track serials: whatever was scanned for it is left out.
        if takes.is_empty() {
            continue;
        }
        let mut fresh: HashMap<Uuid, i64> = HashMap::new();
        for (key, raw) in serials {
            let serial = clean_serial(raw);
            if Some(key) == twice.as_ref() {
                return Err(serial_err("SERIAL_TWICE", format!("Serial {serial} was scanned for two items."), Some(&serial)));
            }
            let same: Vec<usize> = (0..units.len()).filter(|&i| units[i].as_ref().is_some_and(|u| u.key == *key)).collect();
            let at = same.iter().copied().find(|&i| units[i].as_ref().is_some_and(|u| takes.iter().any(|t| t.variant_id == u.variant)));
            let Some(at) = at else {
                let Some(&other) = same.first() else {
                    return Err(serial_err("SERIAL_UNKNOWN", format!("Serial {serial} is not in your serial numbers. Add it first, or pack without a serial."), Some(&serial)));
                };
                let other = units[other].as_ref().map(|u| u.variant);
                let is = query_opt_c(
                    ctx,
                    r#"select "variant"."title", "product"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = $1 and "variant"."store_id" = $2)"#,
                    &[&other, &ctx.scope.member.store_id],
                )
                .await?;
                let Some(is) = is else { return Err(back("serials: the scanned unit's variant has no name")) };
                let is = super::kit_batch_b::item_name(&is.get::<_, String>(1), &is.get::<_, String>(0));
                let whose = match order_number(ctx, order).await? {
                    None => "This order".to_string(),
                    Some(n) => format!("Order #{n}"),
                };
                let mut names: Vec<&str> = Vec::new();
                for t in &takes {
                    if !names.contains(&t.name.as_str()) {
                        names.push(&t.name);
                    }
                }
                return Err(serial_err("SERIAL_WRONG_PRODUCT", format!("You scanned {is} ({serial}). {whose} needs {}.", names.join(" or ")), Some(&serial)));
            };
            let unit = units[at].as_ref().unwrap();
            if unit.status != "in_stock" {
                let here = unit.status == "sold" && unit.order_line == Some(*line);
                if here {
                    continue;
                }
                let code = if unit.status == "sold" { "SERIAL_ALREADY_SOLD" } else { "SERIAL_NOT_IN_STOCK" };
                let message = not_in_stock_message(ctx, unit).await?;
                return Err(serial_err(code, message, Some(&serial)));
            }
            *fresh.entry(unit.variant).or_default() += 1;
            let unit = units[at].take().unwrap();
            out.push((unit, *line));
        }
        for item in &takes {
            let n = fresh.get(&item.variant_id).copied().unwrap_or(0);
            let room = (item.packed + packing.get(line).copied().unwrap_or(0)) * item.per_unit - item.recorded.len() as i64;
            if n > room {
                let s = if n == 1 { "" } else { "s" };
                let verb = if room == 1 { "is" } else { "are" };
                return Err(serial_err("SERIAL_TOO_MANY", format!("You scanned {n} serial{s} of {}, but {} {verb} being packed.", item.name, room.max(0)), None));
            }
        }
    }
    Ok(out)
}

/// `leftToPack`: units of each line still to pack, of one parcel or of the whole order.
pub(super) async fn left_to_pack(ctx: &Ctx<'_>, order: Uuid, parcel: Option<Uuid>) -> R<HashMap<Uuid, i64>> {
    let rows = match parcel {
        Some(p) => {
            query_c(
                ctx,
                r#"select "fulfillment_order_line"."order_line_id", ("fulfillment_order_line"."quantity" - "fulfillment_order_line"."fulfilled_quantity")::int from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" where ("fulfillment_order"."id" = $1 and "fulfillment_order"."order_id" = $2)"#,
                &[&p, &order],
            )
            .await?
        }
        None => query_c(ctx, r#"select "id", ("quantity" - "fulfilled_quantity")::int from "order_line" where "order_line"."order_id" = $1"#, &[&order]).await?,
    };
    Ok(rows.iter().map(|r| (r.get::<_, Uuid>(0), (r.get::<_, i32>(1) as i64).max(0))).collect())
}

/// `assertPackSerials(ctx, orderId, serials, { fulfillmentOrderId })`: a bad scan is refused
/// before the courier is asked; the good units stay locked.
pub(super) async fn assert_pack(ctx: &Ctx<'_>, order: Uuid, scans: Option<&Scans>, parcel: Option<Uuid>) -> R<()> {
    let Some(scans) = scans.filter(|s| s.any()) else { return Ok(()) };
    let packing = left_to_pack(ctx, order, parcel).await?;
    resolve(ctx, order, scans, &packing).await?;
    Ok(())
}

/// `recordPackedSerials`: the scanned units are sold on their line, each in the parcel that holds
/// packed units without a serial yet (the booked parcel first), then `linkReplacementUnits`.
pub(super) async fn record_packed(ctx: &Ctx<'_>, order: Uuid, scans: Option<&Scans>, booked: Option<Uuid>) -> R<()> {
    let Some(scans) = scans.filter(|s| s.any()) else { return Ok(()) };
    let resolved = resolve(ctx, order, scans, &HashMap::new()).await?;
    if resolved.is_empty() {
        return Ok(());
    }
    let items = super::kit_batch_b::serial_lines(ctx, order).await?;
    let mut parcels: Vec<(Uuid, Uuid, Uuid, i64)> = query_c(
        ctx,
        r#"select "fulfillment_order"."id", "fulfillment_order"."location_id", "fulfillment_order_line"."order_line_id", "fulfillment_order_line"."fulfilled_quantity" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" <> 'cancelled') order by "fulfillment_order"."position" asc"#,
        &[&order],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1), r.get(2), r.get::<_, i32>(3) as i64))
    .collect();
    // A stable sort, as JS's: the booked parcel first, the rest in position order.
    parcels.sort_by_key(|p| Some(p.0) != booked);
    let recorded: Vec<Uuid> = items.iter().flat_map(|i| i.recorded.iter().map(|u| u.0)).collect();
    let parcel_of: HashMap<Uuid, Option<Uuid>> = query_c(ctx, r#"select "id", "fulfillment_order_id" from "serial_unit" where "serial_unit"."id" = any($1)"#, &[&recorded]).await?.iter().map(|r| (r.get(0), r.get(1))).collect();
    let mut taken: HashMap<(Option<Uuid>, Uuid, Uuid), i64> = HashMap::new();
    for i in &items {
        for u in &i.recorded {
            let fo = parcel_of.get(&u.0).copied().flatten();
            *taken.entry((fo, i.line_id, i.variant_id)).or_default() += 1;
        }
    }
    let at = now();
    for (unit, line) in &resolved {
        let per_unit = items.iter().find(|i| i.line_id == *line && i.variant_id == unit.variant).map(|i| i.per_unit).unwrap_or(1);
        let slot = |p: Uuid| (Some(p), *line, unit.variant);
        let parcel = parcels.iter().find(|p| p.2 == *line && taken.get(&slot(p.0)).copied().unwrap_or(0) < p.3 * per_unit).map(|p| (p.0, p.1));
        if let Some((p, _)) = parcel {
            *taken.entry(slot(p)).or_default() += 1;
        }
        let location = parcel.map(|p| p.1).or(unit.location);
        let sold = query_opt_c(
            ctx,
            r#"update "serial_unit" set "status" = 'sold', "order_id" = $1, "order_line_id" = $2, "fulfillment_order_id" = $3, "location_id" = $4, "sold_at" = $5, "return_request_id" = null, "replaced_by_id" = null, "updated_at" = $5 where ("serial_unit"."id" = $6 and "serial_unit"."status" = 'in_stock') returning "id""#,
            &[&order, line, &parcel.map(|p| p.0), &location, &at, &unit.id],
        )
        .await?;
        if sold.is_none() {
            return Err(serial_err("SERIAL_ALREADY_SOLD", format!("Serial {} was already sold.", unit.serial), Some(&unit.serial)));
        }
    }
    // `addEvents`: one clock for the call.
    let at = now();
    for (unit, _) in &resolved {
        super::kit_writes_orders2::unit_event(ctx, unit.id, "packed", Some(order), None, Some(ctx.session.email.as_str()), at).await?;
    }
    super::aftercare_rs2::link_replacement_units(ctx, order).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unique_serials_keep_the_first_scan_of_a_key() {
        let got = unique_serials(&["ab 1".into(), " ".into(), "AB1".into(), "c2".into()]);
        assert_eq!(got, vec![("AB1".to_string(), "ab 1".to_string()), ("C2".to_string(), "c2".to_string())]);
    }

    #[test]
    fn scans_parse_as_pack_serials_passes_them() {
        let line = "01a291d0-8f5c-7244-9cd5-a58bac614a7b";
        assert!(parse(&serde_json::json!({})).unwrap().is_none());
        assert!(parse(&serde_json::json!({ "serials": [] })).unwrap().is_none());
        let s = parse(&serde_json::json!({ "serials": [{ "lineId": line, "serials": [] }] })).unwrap().unwrap();
        assert!(!s.any());
        assert!(parse(&serde_json::json!({ "serials": [{ "lineId": line.to_uppercase(), "serials": ["a"] }] })).is_err());
        assert!(parse(&serde_json::json!({ "serials": [{ "lineId": line, "serials": ["é"] }] })).is_err());
    }
}
