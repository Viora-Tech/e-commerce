//! Kit batch B (second helper): the shared-service reads of Stock › Serial numbers (list, export,
//! one unit, a claim's serial, a return's units, the number plan) and the draft editor's GST
//! estimate. Copies of packages/core serials/{list,view,claim-check,returned,numbers}.ts,
//! returns/{warranty,aftercare-rules,order-facts,exchange}.ts and tax/{draft-gst,gst}.ts.
//! Anything the copy cannot be sure of hands back to TS.
use super::order_where::Sql;
use super::zparse::parse_or;
use super::{cell, db_err, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::zprog;
use crate::Ctx;
use chrono::{DateTime, Duration, NaiveDate, TimeZone, Utc};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use tokio_postgres::Row;
use uuid::Uuid;

fn back(why: &str) -> Out {
    Out::Fallback(format!("batch b: {why}"))
}

fn uid(s: &str) -> R<Uuid> {
    s.parse().map_err(|_| super::bad_input("uuid"))
}

/// `serialRefusal(new SerialError(code, message))`.
fn serial_refusal(code: &'static str, message: String) -> Out {
    let (c, status) = if code == "SERIAL_NOT_FOUND" { ("NOT_FOUND", 404) } else { ("BAD_REQUEST", 400) };
    Out::Err(RpcError::new(c, status, message).with_data(json!({ "code": code, "serial": null })))
}

// ---------------------------------------------------------------- serial keys (serials/rules.ts)

/// `cleanSerial`: without control/format characters (`\p{C}`), trimmed.
fn clean_serial(raw: &str) -> String {
    let re = regex::Regex::new(r"\p{C}").expect("re");
    super::input::js_trim(&re.replace_all(raw, "")).to_string()
}

/// `serialKey`: upper case, no spaces.
fn serial_key(raw: &str) -> String {
    clean_serial(raw).chars().filter(|c| !c.is_whitespace()).collect::<String>().to_uppercase()
}

fn escape_like(s: &str) -> String {
    let mut o = String::new();
    for c in s.chars() {
        if matches!(c, '\\' | '%' | '_') {
            o.push('\\');
        }
        o.push(c);
    }
    o
}

/// `/^(default( title)?)?$/i` on the trimmed title.
fn default_title(t: &str) -> bool {
    let t = super::input::js_trim(t).to_lowercase();
    t.is_empty() || t == "default" || t == "default title"
}

// ---------------------------------------------------------------- units (serials/view.ts)

/// `unitQuery`'s select and joins. Column order is read by [`Unit::of`].
const UNIT_FROM: &str = r#"select su.id, su.serial, su.status, su.variant_id, su.location_id, su.created_at, su.sold_at, su.fulfillment_order_id,
  p.id, p.title, p.vendor, v.title, v.sku,
  coalesce((select m.url from media m where m.id = v.media_id), (select m.url from product_media pm join media m on m.id = pm.media_id where pm.product_id = p.id order by pm.position limit 1)),
  l.name, po.id, po.number, po.supplier_id, po.supplier_name, por.received_at,
  o.id, o.number, o.placed_at, o.delivered_at, o.total_paise, o.payment_status, o.payment_method,
  coalesce(o.phone, a.phone), o.customer_id,
  coalesce(nullif(trim(c.name), ''), nullif(trim(a.name), ''), o.email, o.phone),
  ol.unit_price_paise,
  (select json_build_object('id', x.id, 'serial', x.serial) from serial_unit x where x.replaced_by_id = su.id and x.status = 'replaced' limit 1),
  (select json_build_object('id', n.id, 'serial', n.serial) from serial_unit n where n.id = su.replaced_by_id)
from serial_unit su
join variant v on v.id = su.variant_id
join product p on p.id = v.product_id
left join location l on l.id = su.location_id
left join purchase_order_line pol on pol.id = su.purchase_order_line_id
left join purchase_order po on po.id = pol.purchase_order_id
left join purchase_order_receipt por on por.id = su.purchase_order_receipt_id
left join "order" o on o.id = su.order_id and su.status <> 'in_stock'
left join order_line ol on ol.id = su.order_line_id
left join customer c on c.id = o.customer_id
left join address a on a.id = o.shipping_address_id"#;

/// The tally's joins (`listSerials`): the same filters work on them.
// rust-api-ok: the caller adds the store filter; grouped by status, at most 5 rows
const TALLY_FROM: &str = r#"select su.status, count(*)::int from serial_unit su
join variant v on v.id = su.variant_id
left join "order" o on o.id = su.order_id and su.status <> 'in_stock'
left join customer c on c.id = o.customer_id
left join address a on a.id = o.shipping_address_id"#;

struct Order {
    id: Uuid,
    number: V,
    placed_at: DateTime<Utc>,
    delivered_at: Option<DateTime<Utc>>,
    total: V,
    payment_status: V,
    payment_method: V,
}

struct Unit {
    id: Uuid,
    serial: String,
    status: String,
    variant_id: Uuid,
    location_id: Option<Uuid>,
    created_at: DateTime<Utc>,
    sold_at: Option<DateTime<Utc>>,
    fulfillment_order_id: Option<Uuid>,
    product_id: Uuid,
    title: String,
    vendor: Option<String>,
    variant_title: String,
    sku: V,
    image: V,
    location_name: Option<String>,
    po_id: Option<Uuid>,
    po_number: V,
    supplier_id: V,
    supplier_name: Option<String>,
    received_at: V,
    order: Option<Order>,
    phone: V,
    customer_id: V,
    customer_name: V,
    unit_price: V,
    replaces: V,
    replaced_by: V,
}

impl Unit {
    fn of(r: &Row) -> Unit {
        let order = r.get::<_, Option<Uuid>>(20).map(|id| Order {
            id,
            number: cell(r, 21),
            placed_at: r.get(22),
            delivered_at: r.get(23),
            total: cell(r, 24),
            payment_status: cell(r, 25),
            payment_method: cell(r, 26),
        });
        Unit {
            id: r.get(0),
            serial: r.get(1),
            status: r.get(2),
            variant_id: r.get(3),
            location_id: r.get(4),
            created_at: r.get(5),
            sold_at: r.get(6),
            fulfillment_order_id: r.get(7),
            product_id: r.get(8),
            title: r.get(9),
            vendor: r.get(10),
            variant_title: r.get(11),
            sku: cell(r, 12),
            image: cell(r, 13),
            location_name: r.get(14),
            po_id: r.get(15),
            po_number: cell(r, 16),
            supplier_id: cell(r, 17),
            supplier_name: r.get(18),
            received_at: cell(r, 19),
            order,
            phone: cell(r, 27),
            customer_id: cell(r, 28),
            customer_name: cell(r, 29),
            unit_price: cell(r, 30),
            replaces: cell(r, 31),
            replaced_by: cell(r, 32),
        }
    }
}

#[derive(Clone, Copy)]
struct Viewer {
    customers: bool,
}

fn viewer(ctx: &Ctx<'_>) -> Viewer {
    Viewer { customers: ctx.scope.can("orders.read") }
}

/// The filters of the list and the export (`SerialListFilter`).
struct Filter {
    tab: String,
    search: Option<String>,
    product_id: Option<String>,
    location_id: Option<String>,
    purchase_order_id: Option<String>,
    sort: Option<String>,
}

const TABS: [&str; 5] = ["all", "in_stock", "sold", "replaced", "returned"];

fn read_filter(i: &In) -> R<Filter> {
    // `z.object(...)` with no `.optional()`: no input at all is refused.
    i.object(false)?;
    Ok(Filter {
        tab: i.opt_enum("tab", &TABS)?.unwrap_or_else(|| "all".into()),
        search: i.opt_str("search", 0, 200)?,
        product_id: i.opt_uuid("productId")?,
        location_id: i.opt_uuid("locationId")?,
        purchase_order_id: i.opt_uuid("purchaseOrderId")?,
        sort: i.opt_enum("sort", &["newest", "oldest", "serial", "serial_desc"])?,
    })
}

/// `searchSql`; None when the search has no key.
fn search_sql(s: &mut Sql, search: &str, v: Viewer) -> Option<String> {
    let text = super::input::js_trim(search).to_string();
    let key = serial_key(&text);
    if key.is_empty() {
        return None;
    }
    let mut parts = vec![format!("su.serial_key like {}", s.p(format!("%{}%", escape_like(&key))))];
    let num = regex::Regex::new(r"^#?(\d{1,9})$").expect("re");
    if let Some(m) = num.captures(&text) {
        let n: i32 = m[1].parse().unwrap_or(0);
        parts.push(format!("o.number = {}", s.p(n)));
    }
    if v.customers {
        let like = format!("%{}%", escape_like(&text));
        parts.push(format!("c.name ilike {}", s.p(like.clone())));
        parts.push(format!("a.name ilike {}", s.p(like.clone())));
        parts.push(format!("o.email ilike {}", s.p(like)));
        let digits: String = text.chars().filter(|c| c.is_ascii_digit()).collect();
        let shape = regex::Regex::new(r"^[0-9\s+()-]+$").expect("re");
        if digits.len() >= 6 && shape.is_match(&text) {
            let tail = &digits[digits.len().saturating_sub(10)..];
            parts.push(format!(r"regexp_replace(coalesce(o.phone, a.phone, ''), '\D', '', 'g') like {}", s.p(format!("%{tail}%"))));
        }
    }
    Some(format!("({})", parts.join(" or ")))
}

/// `filterSql` as a where clause (without the tab).
fn filter_sql(ctx: &Ctx<'_>, s: &mut Sql, f: &Filter, v: Viewer) -> R<String> {
    let mut w = vec![format!("su.store_id = {}", s.p(ctx.scope.member.store_id))];
    if let Some(p) = &f.product_id {
        w.push(format!("v.product_id = {}", s.p(uid(p)?)));
    }
    if let Some(l) = &f.location_id {
        w.push(format!("su.location_id = {}", s.p(uid(l)?)));
    }
    if let Some(po) = &f.purchase_order_id {
        w.push(format!("su.purchase_order_line_id in (select pl.id from purchase_order_line pl where pl.purchase_order_id = {})", s.p(uid(po)?)));
    }
    if let Some(q) = &f.search {
        if !q.is_empty() {
            if let Some(x) = search_sql(s, q, v) {
                w.push(x);
            }
        }
    }
    Ok(w.join(" and "))
}

fn order_by(sort: Option<&str>) -> &'static str {
    match sort {
        Some("serial") => "su.serial_key asc, su.id asc",
        Some("serial_desc") => "su.serial_key desc, su.id desc",
        Some("oldest") => "su.created_at asc, su.id asc",
        _ => "su.created_at desc, su.id desc",
    }
}

async fn units_where(ctx: &Ctx<'_>, s: &Sql, tail: &str) -> R<Vec<Unit>> {
    // rust-api-ok: fixed joins plus a where built from fixed fragments with placeholders
    let sql = format!("{UNIT_FROM} where {tail}");
    // rust-api-ok: the where changes per call (filters), so a one-off prepare like query_once
    let rows = ctx.tx.query(&sql, &s.refs()).await.map_err(db_err)?;
    Ok(rows.iter().map(Unit::of).collect())
}

// ---------------------------------------------------------------- warranty

/// Store time zones the copy can do day math in: a fixed offset (minutes). Others hand back.
pub(super) fn zone_offset(tz: &str) -> Option<i64> {
    match tz {
        "" | "Asia/Kolkata" | "Asia/Calcutta" => Some(330),
        "UTC" | "Etc/UTC" => Some(0),
        _ => None,
    }
}

/// JS Date precision.
pub(super) fn ms(d: DateTime<Utc>) -> DateTime<Utc> {
    Utc.timestamp_millis_opt(d.timestamp_millis()).single().unwrap_or(d)
}

fn local_day(at: DateTime<Utc>, off: i64) -> NaiveDate {
    (ms(at) + Duration::minutes(off)).date_naive()
}

/// `warrantyEndsAt`: the end of the day `term` after the start day, in the shop's zone.
pub(super) fn warranty_ends(start: DateTime<Utc>, length: i64, unit: &str, off: i64) -> Option<DateTime<Utc>> {
    let from = local_day(start, off);
    let day = match unit {
        "days" => from.checked_add_signed(Duration::days(length))?,
        "months" => from.checked_add_months(chrono::Months::new(u32::try_from(length).ok()?))?,
        "years" => from.checked_add_months(chrono::Months::new(u32::try_from(length * 12).ok()?))?,
        _ => return None,
    };
    let next = day.succ_opt()?.and_hms_opt(0, 0, 0)?.and_utc();
    Some(next - Duration::minutes(off) - Duration::milliseconds(1))
}

/// `warrantyDaysLeft`.
fn days_left(ends: DateTime<Utc>, now: DateTime<Utc>, off: i64) -> i64 {
    (local_day(ends, off) - local_day(now, off)).num_days().max(0)
}

struct Rule {
    id: Uuid,
    kind: String,
    brand: Option<String>,
    product_id: Option<Uuid>,
    collection_id: Option<Uuid>,
    length: Option<i32>,
    unit: Option<String>,
}

/// `{ term, from }` of `warrantyFor`: (length, unit) or none, and whether a rule said so.
fn warranty_for(
    defaults: &Value,
    rules: &[Rule],
    product: Uuid,
    brand: Option<&str>,
    collections: Option<&Vec<Uuid>>,
) -> (Option<(i64, String)>, bool) {
    let term = |len: Option<i64>, unit: Option<&str>| match (len, unit) {
        (Some(l), Some(u)) if l > 0 && !u.is_empty() => Some((l, u.to_string())),
        _ => None,
    };
    let brand = brand.map(|b| super::input::js_trim(b).to_lowercase()).filter(|b| !b.is_empty());
    let rule = rules
        .iter()
        .find(|r| r.kind == "product" && r.product_id == Some(product))
        .or_else(|| {
            rules.iter().find(|r| {
                r.kind == "collection" && r.collection_id.map(|c| collections.map(|cs| cs.contains(&c)).unwrap_or(false)).unwrap_or(false)
            })
        })
        .or_else(|| {
            brand.as_ref().and_then(|b| {
                rules.iter().find(|r| r.kind == "brand" && r.brand.as_deref().map(|x| super::input::js_trim(x).to_lowercase()) == Some(b.clone()))
            })
        });
    match rule {
        Some(r) => {
            let _ = r.id;
            (term(r.length.map(i64::from), r.unit.as_deref()), true)
        }
        None => (term(defaults.get("length").and_then(|x| x.as_i64()), defaults.get("unit").and_then(|x| x.as_str())), false),
    }
}

/// `firstOrderOf`: the order an exchange or claim chain started from.
pub(super) async fn first_order_of(ctx: &Ctx<'_>, order_id: Uuid) -> R<Uuid> {
    let mut seen = HashSet::from([order_id]);
    let mut at = order_id;
    for _ in 0..10 {
        let row = query_opt_c(
            ctx,
            r#"select "order_id" from "return_request" where ("return_request"."exchange_order_id" = $1 and "return_request"."kind" in ('exchange', 'warranty')) limit 1"#,
            &[&at],
        )
        .await?;
        let Some(from) = row.map(|r| r.get::<_, Uuid>(0)) else { break };
        if seen.contains(&from) {
            break;
        }
        at = from;
        seen.insert(at);
    }
    Ok(at)
}

/// A tracking scan's time as JS `new Date(at)` reads it; None: not a usable time (TS then takes
/// the shipment's update time); Err: a shape the copy does not read like JS.
fn scan_time(at: Option<&Value>) -> R<Option<DateTime<Utc>>> {
    match at {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => {
            let f = n.as_f64().ok_or_else(|| back("scan time"))?;
            if f.fract() != 0.0 {
                return Err(back("scan time fraction"));
            }
            Ok(Utc.timestamp_millis_opt(f as i64).single().filter(|d| d.timestamp_millis() > 0))
        }
        Some(Value::String(s)) => {
            let re = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$").expect("re");
            if !re.is_match(s) {
                return Err(back("scan time text"));
            }
            let d = DateTime::parse_from_rfc3339(s).map_err(|_| back("scan time parse"))?.with_timezone(&Utc);
            Ok(Some(ms(d)).filter(|d| d.timestamp_millis() > 0))
        }
        Some(_) => Err(back("scan time type")),
    }
}

/// `deliveredAtFor`.
pub(super) async fn delivered_at_for(ctx: &Ctx<'_>, id: Uuid, delivered: Option<DateTime<Utc>>) -> R<Option<DateTime<Utc>>> {
    if let Some(d) = delivered {
        return Ok(Some(d));
    }
    let rows = query_c(
        ctx,
        r#"select "tracking", "updated_at" from "shipment" where ("shipment"."order_id" = $1 and "shipment"."status" = 'delivered') order by "shipment"."updated_at" desc"#,
        &[&id],
    )
    .await?;
    let Some(row) = rows.first() else { return Ok(None) };
    let tracking: Option<Value> = row.get(0);
    let updated: DateTime<Utc> = row.get(1);
    let events = match tracking.as_ref() {
        None | Some(Value::Null) => vec![],
        Some(Value::Object(o)) => match o.get("events") {
            None | Some(Value::Null) => vec![],
            Some(Value::Array(a)) => a.clone(),
            Some(_) => return Err(back("tracking events")),
        },
        Some(_) => return Err(back("tracking")),
    };
    let mut scan = None;
    for e in events.iter().rev() {
        match e {
            Value::Object(o) => {
                if o.get("status").and_then(|s| s.as_str()) == Some("delivered") {
                    scan = Some(o);
                    break;
                }
            }
            _ => return Err(back("tracking event")),
        }
    }
    Ok(Some(match scan {
        Some(o) => scan_time(o.get("at"))?.unwrap_or(updated),
        None => updated,
    }))
}

/// `coverStart`: (startsAt, startFrom).
async fn cover_start(ctx: &Ctx<'_>, o: &Order) -> R<(DateTime<Utc>, &'static str)> {
    let first = first_order_of(ctx, o.id).await?;
    let (id, delivered, placed) = if first == o.id {
        (o.id, o.delivered_at, o.placed_at)
    } else {
        match query_opt_c(ctx, r#"select "id", "delivered_at", "placed_at" from "order" where "order"."id" = $1"#, &[&first]).await? {
            Some(r) => (r.get(0), r.get(1), r.get(2)),
            None => (o.id, o.delivered_at, o.placed_at),
        }
    };
    Ok(match delivered_at_for(ctx, id, delivered).await? {
        Some(d) => (d, "delivered"),
        None => (placed, "ordered"),
    })
}

fn warranty_obj(state: &str, ends: Option<DateTime<Utc>>, left: Option<i64>, starts: Option<DateTime<Utc>>, from: Option<&str>) -> V {
    V::obj()
        .set("state", state)
        .set("endsAt", ends)
        .set("daysLeft", left)
        .set("startsAt", starts.map(ms))
        .set("startFrom", from)
        .build()
}

/// `unitWarranties`.
async fn unit_warranties(ctx: &Ctx<'_>, units: &[Unit]) -> R<HashMap<Uuid, V>> {
    let mut out = HashMap::new();
    if units.is_empty() {
        return Ok(out);
    }
    let sid = ctx.scope.member.store_id;
    let st = query_opt_c(ctx, r#"select "returns", "timezone" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let (returns, tz): (Option<Value>, Option<String>) = match &st {
        Some(r) => (r.get(0), r.get(1)),
        None => (None, None),
    };
    let raw = returns.filter(|v| !v.is_null()).unwrap_or(json!({}));
    let policy = parse_or(zprog!("return_policy"), &raw, &json!({})).map_err(|e| back(&format!("return policy: {e}")))?;
    let defaults = policy.get("warranty").cloned().unwrap_or(json!({}));
    let enabled = defaults.get("enabled").and_then(|x| x.as_bool()).unwrap_or(false);
    let rules: Vec<Rule> = query_c(
        ctx,
        r#"select "id", "kind", "brand", "product_id", "collection_id", "length", "unit" from "warranty_rule" where "warranty_rule"."store_id" = $1 order by "warranty_rule"."created_at" asc, "warranty_rule"."id" asc"#,
        &[&sid],
    )
    .await?
    .iter()
    .map(|r| Rule { id: r.get(0), kind: r.get(1), brand: r.get(2), product_id: r.get(3), collection_id: r.get(4), length: r.get(5), unit: r.get(6) })
    .collect();
    let mut collections: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    if rules.iter().any(|r| r.kind == "collection") {
        let mut ids: Vec<Uuid> = vec![];
        for u in units {
            if !ids.contains(&u.product_id) {
                ids.push(u.product_id);
            }
        }
        for r in query_c(
            ctx,
            r#"select "product_id", "collection_id" from "collection_product" where ("collection_product"."store_id" = $1 and "collection_product"."product_id" = any($2))"#,
            &[&sid, &ids],
        )
        .await?
        {
            collections.entry(r.get(0)).or_default().push(r.get(1));
        }
    }
    let mut starts: HashMap<Uuid, (DateTime<Utc>, &'static str)> = HashMap::new();
    for u in units {
        if let Some(o) = &u.order {
            if !starts.contains_key(&o.id) {
                let s = cover_start(ctx, o).await?;
                starts.insert(o.id, s);
            }
        }
    }
    let now = ms(Utc::now());
    let blank = |state: &str| warranty_obj(state, None, None, None, None);
    for u in units {
        let (term, by_rule) = warranty_for(&defaults, &rules, u.product_id, u.vendor.as_deref(), collections.get(&u.product_id));
        let set = enabled || by_rule;
        let start = u.order.as_ref().and_then(|o| starts.get(&o.id));
        let w = match (&term, set) {
            (None, _) | (_, false) => blank("none"),
            (Some((len, unit)), true) => {
                if u.status == "in_stock" {
                    blank("not_sold")
                } else if let Some((at, from)) = start {
                    let off = zone_offset(tz.as_deref().unwrap_or("")).ok_or_else(|| back("store time zone"))?;
                    let ends = warranty_ends(*at, *len, unit, off).ok_or_else(|| back("warranty term"))?;
                    let covered = now <= ends;
                    warranty_obj(if covered { "covered" } else { "ended" }, Some(ends), Some(days_left(ends, now, off)), Some(*at), Some(from))
                } else if u.status == "written_off" && u.sold_at.is_none() {
                    blank("not_sold")
                } else {
                    blank("unknown")
                }
            }
        };
        out.insert(u.id, w);
    }
    Ok(out)
}

/// `serialRows`.
async fn serial_rows(ctx: &Ctx<'_>, units: &[Unit], v: Viewer) -> R<Vec<V>> {
    let warranties = unit_warranties(ctx, units).await?;
    Ok(units
        .iter()
        .map(|u| {
            let location = match (&u.location_id, &u.location_name) {
                (Some(id), Some(n)) => V::obj().set("id", id.to_string()).set("name", n.clone()).build(),
                _ => V::Null,
            };
            let came = match (&u.po_id, &u.po_number) {
                (Some(id), n) if !matches!(n, V::Null) => {
                    V::obj().set("purchaseOrderId", id.to_string()).set("number", n.clone()).set("receivedAt", u.received_at.clone()).build()
                }
                _ => V::Null,
            };
            let order = match &u.order {
                Some(o) => V::obj()
                    .set("id", o.id.to_string())
                    .set("number", o.number.clone())
                    .set("placedAt", o.placed_at)
                    .set("soldAt", u.sold_at)
                    .set("customerName", if v.customers { u.customer_name.clone() } else { V::Null })
                    .build(),
                None => V::Null,
            };
            V::obj()
                .set("id", u.id.to_string())
                .set("serial", u.serial.clone())
                .set("status", u.status.clone())
                .set(
                    "product",
                    V::obj()
                        .set("id", u.product_id.to_string())
                        .set("title", u.title.clone())
                        .set("variantId", u.variant_id.to_string())
                        .set("variantTitle", if default_title(&u.variant_title) { V::Null } else { V::S(u.variant_title.clone()) })
                        .set("sku", u.sku.clone())
                        .set("imageUrl", u.image.clone())
                        .build(),
                )
                .set("location", location)
                .set("cameInWith", came)
                .set("addedAt", u.created_at)
                .set("order", order)
                .set("replaces", if u.order.is_some() { u.replaces.clone() } else { V::Null })
                .set("replacedBy", if u.status == "replaced" { u.replaced_by.clone() } else { V::Null })
                .set("warranty", warranties.get(&u.id).cloned().unwrap_or_else(|| warranty_obj("not_sold", None, None, None, None)))
                .build()
        })
        .collect())
}

/// `rowsByIds`.
async fn rows_by_ids(ctx: &Ctx<'_>, ids: &[Uuid], v: Viewer) -> R<Vec<V>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let mut s = Sql::default();
    let w = format!("su.id = any({})", s.p(ids.to_vec()));
    let units = units_where(ctx, &s, &w).await?;
    let views = serial_rows(ctx, &units, v).await?;
    Ok(ids
        .iter()
        .filter_map(|id| units.iter().position(|u| u.id == *id).map(|i| views[i].clone()))
        .collect())
}

// ---------------------------------------------------------------- serials.list / exportRows

/// `serials.list` (`listSerials`).
pub async fn serials_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    let f = read_filter(&i)?;
    let page = i.opt_int("page", 1, 10_000)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let v = viewer(ctx);
    let mut s = Sql::default();
    let w = filter_sql(ctx, &mut s, &f, v)?;
    let mut s2 = Sql { params: vec![] };
    let w2 = filter_sql(ctx, &mut s2, &f, v)?;
    let tab = if f.tab == "all" { String::new() } else { format!(" and su.status = {}", s.p(f.tab.clone())) };
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let tail = format!("{w}{tab} order by {} limit {lim} offset {off}", order_by(f.sort.as_deref()));
    let units = units_where(ctx, &s, &tail).await?;
    // rust-api-ok: fixed joins plus the same filters
    let tally = ctx.tx.query(&format!("{TALLY_FROM} where {w2} group by su.status"), &s2.refs()).await.map_err(db_err)?;
    let mut counts: Vec<(String, i64)> = vec![];
    let n = |st: &str| tally.iter().find(|r| r.get::<_, String>(0) == st).map(|r| r.get::<_, i32>(1) as i64).unwrap_or(0);
    let all: i64 = tally.iter().map(|r| r.get::<_, i32>(1) as i64).sum();
    for t in TABS {
        counts.push((t.to_string(), if t == "all" { all } else { n(t) }));
    }
    let total = counts.iter().find(|(t, _)| *t == f.tab).map(|(_, n)| *n).unwrap_or(0);
    let rows = serial_rows(ctx, &units, v).await?;
    Ok(V::obj()
        .set("rows", V::A(rows))
        .set("total", total)
        .set("counts", V::O(counts.into_iter().map(|(k, n)| (k, V::I(n))).collect()))
        .build())
}

/// `serials.exportRows` (`exportSerials`, behind `heavy('export')`).
pub async fn serials_export(ctx: &Ctx<'_>, i: In) -> R<V> {
    let f = read_filter(&i)?;
    super::heavy::heavy(ctx, "export").await?;
    let v = viewer(ctx);
    let mut s = Sql::default();
    let w = filter_sql(ctx, &mut s, &f, v)?;
    let tab = if f.tab == "all" { String::new() } else { format!(" and su.status = {}", s.p(f.tab.clone())) };
    let tail = format!("{w}{tab} order by {} limit 10000", order_by(f.sort.as_deref()));
    let units = units_where(ctx, &s, &tail).await?;
    Ok(V::A(
        units
            .iter()
            .map(|u| {
                let replaced = if u.status == "replaced" {
                    match &u.replaced_by {
                        V::J(Value::Object(o)) => o.get("serial").cloned().map(V::J).unwrap_or(V::Null),
                        _ => V::Null,
                    }
                } else {
                    V::Null
                };
                V::obj()
                    .set("product", u.title.clone())
                    .set("variant", u.variant_title.clone())
                    .set("sku", u.sku.clone())
                    .set("serial", u.serial.clone())
                    .set("status", u.status.clone())
                    .set("location", u.location_name.clone())
                    .set("purchaseOrder", u.po_number.clone())
                    .set("supplier", u.supplier_name.clone())
                    .set("receivedAt", u.received_at.clone())
                    .set("order", u.order.as_ref().map(|o| o.number.clone()).unwrap_or(V::Null))
                    .set("customer", if v.customers && u.order.is_some() { u.customer_name.clone() } else { V::Null })
                    .set("soldAt", if u.order.is_some() { u.sold_at } else { None })
                    .set("replacedBy", replaced)
                    .set("addedAt", u.created_at)
                    .build()
            })
            .collect(),
    ))
}

// ---------------------------------------------------------------- serials.get

/// `serials.get` (`serialUnitDetail`).
pub async fn serials_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uid(&i.uuid("id")?)?;
    let v = viewer(ctx);
    let mut s = Sql::default();
    let w = format!("su.id = {} and su.store_id = {}", s.p(id), s.p(ctx.scope.member.store_id));
    let units = units_where(ctx, &s, &w).await?;
    let Some(u) = units.first() else {
        return Err(serial_refusal("SERIAL_NOT_FOUND", "Serial number not found.".into()));
    };
    let row = serial_rows(ctx, &units[..1], v).await?.remove(0);
    let V::O(mut fields) = row else { return Err(back("row")) };
    let o = u.order.as_ref();
    let supplier = match &u.supplier_name {
        Some(n) if !n.is_empty() => V::obj().set("id", u.supplier_id.clone()).set("name", n.clone()).build(),
        _ => V::Null,
    };
    let customer = match o {
        Some(_) if v.customers => V::obj().set("id", u.customer_id.clone()).set("name", u.customer_name.clone()).set("phone", u.phone.clone()).build(),
        _ => V::Null,
    };
    let payment = match o {
        Some(o) if v.customers => V::obj().set("totalPaise", o.total.clone()).set("status", o.payment_status.clone()).set("method", o.payment_method.clone()).build(),
        _ => V::Null,
    };
    let shipment = match o {
        Some(o) => {
            let r = query_opt_c(
                ctx,
                r#"select "id", "provider", "carrier", "waybill", "tracking_url", "status" from "shipment" where ("shipment"."order_id" = $1 and "shipment"."status" <> 'cancelled') order by "shipment"."fulfillment_order_id" is not distinct from $2::uuid desc, "shipment"."created_at" desc limit 1"#,
                &[&o.id, &u.fulfillment_order_id],
            )
            .await?;
            match r {
                None => V::Null,
                Some(r) => {
                    let status: String = r.get(5);
                    let delivered = if status == "delivered" { delivered_at_for(ctx, o.id, o.delivered_at).await?.map(ms) } else { None };
                    V::obj()
                        .set("id", cell(&r, 0))
                        .set("provider", cell(&r, 1))
                        .set("carrier", cell(&r, 2))
                        .set("waybill", cell(&r, 3))
                        .set("trackingUrl", cell(&r, 4))
                        .set("status", status)
                        .set("deliveredAt", delivered)
                        .build()
                }
            }
        }
        None => V::Null,
    };
    let life = query_c(
        ctx,
        r#"select e.id, e.kind, e.created_at, e.order_id, o.number, e.purchase_order_id, po.number, e.return_request_id, rr.number, rr.kind, e.note, e.author
           from serial_event e left join "order" o on o.id = e.order_id left join purchase_order po on po.id = e.purchase_order_id left join return_request rr on rr.id = e.return_request_id
           where e.serial_unit_id = $1 order by e.created_at desc, e.id desc"#,
        &[&id],
    )
    .await?
    .iter()
    .map(|r| {
        let link = |idc: usize, nc: usize| match (r.get::<_, Option<Uuid>>(idc), r.get::<_, Option<i32>>(nc)) {
            (Some(x), Some(n)) => V::obj().set("id", x.to_string()).set("number", n).build(),
            _ => V::Null,
        };
        let ret = match (r.get::<_, Option<Uuid>>(7), r.get::<_, Option<i32>>(8), r.get::<_, Option<String>>(9)) {
            (Some(x), Some(n), Some(k)) if !k.is_empty() => V::obj().set("id", x.to_string()).set("label", format!("R-{n}")).set("kind", k).build(),
            _ => V::Null,
        };
        V::obj()
            .set("id", cell(r, 0))
            .set("kind", cell(r, 1))
            .set("at", cell(r, 2))
            .set("order", link(3, 4))
            .set("purchaseOrder", link(5, 6))
            .set("return", ret)
            .set("note", cell(r, 10))
            .set("author", cell(r, 11))
            .build()
    })
    .collect::<Vec<V>>();
    super::put(&mut fields, "supplier", supplier);
    super::put(&mut fields, "unitPricePaise", if o.is_some() { u.unit_price.clone() } else { V::Null });
    super::put(&mut fields, "customer", customer);
    super::put(&mut fields, "payment", payment);
    super::put(&mut fields, "shipment", shipment);
    super::put(&mut fields, "life", V::A(life));
    Ok(V::O(fields))
}

// ---------------------------------------------------------------- serials.checkClaim

struct Item {
    line_id: Uuid,
    variant_id: Uuid,
    per_unit: i64,
    packed: i64,
    quantity: i64,
    name: String,
    sku: Option<String>,
    /// (id, serial, serialKey, variant)
    recorded: Vec<(Uuid, String, String, Uuid)>,
}

/// `serialLines`: tracked items of an order with the units recorded on them.
async fn serial_lines(ctx: &Ctx<'_>, order_id: Uuid) -> R<Vec<Item>> {
    let sid = ctx.scope.member.store_id;
    let lines = query_c(
        ctx,
        r#"select "id", "variant_id", "quantity", "fulfilled_quantity" from "order_line" where ("order_line"."order_id" = $1 and "order_line"."store_id" = $2 and "order_line"."gift_card" = false) order by "order_line"."id" asc"#,
        &[&order_id, &sid],
    )
    .await?;
    if lines.is_empty() {
        return Ok(vec![]);
    }
    let mut ls: Vec<(Uuid, Uuid, i64, i64)> = vec![];
    for l in &lines {
        let v: Option<Uuid> = l.get(1);
        let Some(v) = v else { return Err(back("order line without variant")) };
        ls.push((l.get(0), v, l.get::<_, i32>(3) as i64, l.get::<_, i32>(2) as i64));
    }
    let vids: Vec<Uuid> = ls.iter().map(|l| l.1).collect();
    // bundlesOf: components per bundle, a missing component makes it broken (left out).
    let mut bundles: HashMap<Uuid, Vec<(Uuid, i64)>> = HashMap::new();
    for r in query_c(
        ctx,
        r#"select "variant_component"."variant_id", "variant_component"."component_variant_id", "variant_component"."quantity" from "variant_component" inner join "variant" on "variant"."id" = "variant_component"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where "variant_component"."variant_id" = any($1) order by "variant_component"."variant_id", "variant_component"."component_variant_id""#,
        &[&vids],
    )
    .await?
    {
        let e = bundles.entry(r.get(0)).or_default();
        if let Some(c) = r.get::<_, Option<Uuid>>(1) {
            e.push((c, r.get::<_, i32>(2) as i64));
        }
    }
    let mut items: Vec<(usize, Uuid, i64)> = vec![];
    for (k, l) in ls.iter().enumerate() {
        match bundles.get(&l.1) {
            Some(parts) => items.extend(parts.iter().map(|(v, q)| (k, *v, *q))),
            None => items.push((k, l.1, 1)),
        }
    }
    let wanted: Vec<Uuid> = items.iter().map(|i| i.1).collect::<HashSet<_>>().into_iter().collect();
    // variantNames: what each variant is called and whether its product tracks serials.
    let mut names: HashMap<Uuid, (String, Option<String>)> = HashMap::new();
    let mut tracks: HashSet<Uuid> = HashSet::new();
    if !wanted.is_empty() {
        for r in query_c(
            ctx,
            r#"select "variant"."id", "variant"."title", "variant"."sku", "product"."title", "product"."track_serials" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = any($1) and "variant"."store_id" = $2)"#,
            &[&wanted, &sid],
        )
        .await?
        {
            let id: Uuid = r.get(0);
            let vt: String = r.get(1);
            let pt: String = r.get(3);
            let name = if default_title(&vt) { pt } else { format!("{pt} / {vt}") };
            names.insert(id, (name, r.get(2)));
            if r.get::<_, bool>(4) {
                tracks.insert(id);
            }
        }
    }
    let tracked: Vec<&(usize, Uuid, i64)> = items.iter().filter(|i| tracks.contains(&i.1)).collect();
    if tracked.is_empty() {
        return Ok(vec![]);
    }
    let line_ids: Vec<Uuid> = tracked.iter().map(|i| ls[i.0].0).collect();
    let recorded = query_c(
        ctx,
        r#"select "id", "serial", "serial_key", "variant_id", "order_line_id" from "serial_unit" where ("serial_unit"."order_line_id" = any($1) and "serial_unit"."status" <> 'in_stock') order by "serial_unit"."sold_at" asc, "serial_unit"."id" asc"#,
        &[&line_ids],
    )
    .await?;
    Ok(tracked
        .iter()
        .map(|i| {
            let (line, _, packed, quantity) = ls[i.0];
            let (name, sku) = names.get(&i.1).cloned().unwrap_or_default();
            Item {
                line_id: line,
                variant_id: i.1,
                per_unit: i.2,
                packed,
                quantity,
                name,
                sku,
                recorded: recorded
                    .iter()
                    .filter(|u| u.get::<_, Option<Uuid>>(4) == Some(line) && u.get::<_, Uuid>(3) == i.1)
                    .map(|u| (u.get(0), u.get(1), u.get(2), u.get(3)))
                    .collect(),
            }
        })
        .collect())
}

/// `serials.checkClaim` (`checkClaimSerial`).
pub async fn serials_check_claim(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let return_id = i.opt_uuid("returnId")?;
    let mut order_id = i.opt_uuid("orderId")?;
    let line_in = i.opt_uuid("orderLineId")?;
    let mut typed = i.opt_raw_str("serial", 200)?;
    if return_id.is_none() && order_id.is_none() {
        return Err(super::bad_input("Choose the claim."));
    }
    let not_found = || Out::Err(RpcError::new("NOT_FOUND", 404, "Claim not found."));
    let sid = ctx.scope.member.store_id;
    let mut line_ids: Option<Vec<Uuid>> = match &line_in {
        Some(l) => Some(vec![uid(l)?]),
        None => None,
    };
    let mut came_back: Vec<V> = vec![];
    if let Some(rid) = &return_id {
        let rid = uid(rid)?;
        let rows = query_c(
            ctx,
            r#"select "return_request"."order_id", "return_request"."serial_number", "return_request_line"."order_line_id" from "return_request" left join "return_request_line" on "return_request_line"."return_request_id" = "return_request"."id" where ("return_request"."id" = $1 and "return_request"."store_id" = $2)"#,
            &[&rid, &sid],
        )
        .await?;
        let Some(first) = rows.first() else { return Err(not_found()) };
        order_id = Some(first.get::<_, Uuid>(0).to_string());
        if line_ids.is_none() {
            line_ids = Some(rows.iter().filter_map(|r| r.get::<_, Option<Uuid>>(2)).collect());
        }
        if typed.is_none() {
            typed = first.get::<_, Option<String>>(1);
        }
        came_back = query_c(
            ctx,
            r#"select distinct "serial_unit"."serial" from "serial_event" inner join "serial_unit" on "serial_unit"."id" = "serial_event"."serial_unit_id" where ("serial_event"."store_id" = $1 and "serial_event"."return_request_id" = $2 and "serial_event"."kind" in ('returned', 'restocked')) order by "serial_unit"."serial""#,
            &[&sid, &rid],
        )
        .await?
        .iter()
        .map(|r| V::S(r.get(0)))
        .collect();
    }
    let Some(order_id) = order_id else { return Err(not_found()) };
    let order_id = uid(&order_id)?;
    let items: Vec<Item> = serial_lines(ctx, order_id)
        .await?
        .into_iter()
        .filter(|it| line_ids.as_ref().map(|ls| ls.contains(&it.line_id)).unwrap_or(true))
        .collect();
    let recorded: Vec<&(Uuid, String, String, Uuid)> = items.iter().flat_map(|i| i.recorded.iter()).collect();
    let sent: Vec<V> = recorded.iter().map(|u| V::S(u.1.clone())).collect();
    let t = typed.unwrap_or_default();
    let key = serial_key(&t);
    let cleaned = clean_serial(&t);
    let serial = if cleaned.is_empty() { V::Null } else { V::S(cleaned) };
    let answer = |result: &str, unit: V| {
        V::obj().set("result", result).set("serial", serial.clone()).set("unit", unit).set("sent", V::A(sent.clone())).set("cameBack", V::A(came_back.clone())).build()
    };
    if key.is_empty() {
        return Ok(answer(if items.is_empty() { "not_tracked" } else { "no_serial" }, V::Null));
    }
    let found: Vec<(Uuid, Uuid)> = query_c(
        ctx,
        r#"select "id", "variant_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."serial_key" = any($2)) order by "serial_unit"."id""#,
        &[&sid, &vec![key.clone()]],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect();
    let mine = recorded.iter().find(|u| u.2 == key).map(|u| u.0);
    let other = found.iter().find(|u| items.iter().any(|i| i.variant_id == u.1)).or(found.first()).map(|u| u.0);
    let unit = match mine.or(other) {
        Some(id) => rows_by_ids(ctx, &[id], viewer(ctx)).await?.into_iter().next().unwrap_or(V::Null),
        None => V::Null,
    };
    if mine.is_some() {
        return Ok(answer("match", unit));
    }
    if other.is_some() {
        return Ok(answer("other_order", unit));
    }
    if items.is_empty() {
        return Ok(answer("not_tracked", V::Null));
    }
    let packed: i64 = items.iter().map(|i| i.packed * i.per_unit).sum();
    Ok(answer(if recorded.is_empty() || (recorded.len() as i64) < packed { "none_recorded" } else { "not_ours" }, V::Null))
}

// ---------------------------------------------------------------- serials.getForReturn

/// `serials.getForReturn` (`unitsForReturn`).
pub async fn serials_for_return(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let rid = uid(&i.uuid("returnId")?)?;
    let sid = ctx.scope.member.store_id;
    let r = query_opt_c(
        ctx,
        r#"select "id", "serial_number" from "return_request" where ("return_request"."id" = $1 and "return_request"."store_id" = $2)"#,
        &[&rid, &sid],
    )
    .await?;
    let Some(r) = r else {
        return Ok(V::obj().set("units", V::A(vec![])).set("mustPick", false).set("quantity", 0i64).build());
    };
    let claim: Option<String> = r.get(1);
    // returnLines: (orderLineId, quantity, packed, cameBack)
    let rows = query_c(
        ctx,
        r#"select "return_request_line"."order_line_id", "return_request_line"."quantity", "order_line"."fulfilled_quantity" from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = $1"#,
        &[&rid],
    )
    .await?;
    let mut lines: Vec<(Uuid, i64, i64, i64)> = rows.iter().map(|x| (x.get(0), x.get::<_, i32>(1) as i64, x.get::<_, i32>(2) as i64, 0)).collect();
    if !lines.is_empty() {
        let ids: Vec<Uuid> = lines.iter().map(|l| l.0).collect();
        let others = query_c(
            ctx,
            r#"select "return_request_line"."order_line_id", sum("return_request_line"."quantity")::int from "return_request_line" inner join "return_request" on "return_request"."id" = "return_request_line"."return_request_id" where ("return_request_line"."order_line_id" = any($1) and "return_request"."id" <> $2 and "return_request"."received_at" is not null and "return_request"."resolution" is distinct from 'reship' and "return_request"."sent_back_at" is null) group by "return_request_line"."order_line_id""#,
            &[&ids, &rid],
        )
        .await?;
        for l in lines.iter_mut() {
            l.3 = others.iter().find(|o| o.get::<_, Uuid>(0) == l.0).map(|o| o.get::<_, Option<i32>>(1).unwrap_or(0) as i64).unwrap_or(0);
        }
    }
    // candidates: (id, orderLineId, serial, status, serialKey, returnRequestId)
    let units: Vec<(Uuid, Option<Uuid>, String, String, String, Option<Uuid>)> = if lines.is_empty() {
        vec![]
    } else {
        let ids: Vec<Uuid> = lines.iter().map(|l| l.0).collect();
        query_c(
            ctx,
            r#"select "id", "order_line_id", "serial", "status", "serial_key", "return_request_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."order_line_id" = any($2) and "serial_unit"."status" in ('sold', 'returned', 'replaced') and ("serial_unit"."return_request_id" is null or "serial_unit"."return_request_id" = $3)) order by "serial_unit"."id""#,
            &[&sid, &ids, &rid],
        )
        .await?
        .iter()
        .map(|x| (x.get(0), x.get(1), x.get(2), x.get(3), x.get(4), x.get(5)))
        .collect()
    };
    // identify (no scans): this return's units, the claim's serial, or all of lines that came back.
    let known: Vec<Uuid> = units.iter().filter(|u| u.5 == Some(rid)).map(|u| u.0).collect();
    let worked: HashSet<Uuid> = if !known.is_empty() {
        known.into_iter().collect()
    } else {
        let ck = serial_key(claim.as_deref().unwrap_or(""));
        let claimed: Vec<Uuid> = units.iter().filter(|u| u.4 == ck).map(|u| u.0).collect();
        if claimed.len() == 1 {
            claimed.into_iter().collect()
        } else {
            units
                .iter()
                .filter(|u| lines.iter().find(|l| Some(l.0) == u.1).map(|l| l.2 - l.3 <= l.1).unwrap_or(false))
                .map(|u| u.0)
                .collect()
        }
    };
    let out: Vec<V> = units
        .iter()
        .map(|u| {
            V::obj()
                .set("id", u.0.to_string())
                .set("orderLineId", u.1.map(|x| x.to_string()))
                .set("serial", u.2.clone())
                .set("status", u.3.clone())
                .set("onThisReturn", worked.contains(&u.0))
                .build()
        })
        .collect();
    Ok(V::obj()
        .set("mustPick", !units.is_empty() && worked.is_empty())
        .set("units", V::A(out))
        .set("quantity", lines.iter().map(|l| l.1).sum::<i64>())
        .build())
}

// ---------------------------------------------------------------- serials.getNumberPlan

/// `cleanPrefix`.
fn clean_prefix(raw: &str) -> String {
    raw.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_uppercase()
}

/// `prefixProblem(raw) === null`.
fn prefix_ok(raw: &str) -> bool {
    let p = clean_prefix(raw);
    let re = regex::Regex::new(r"^[A-Z0-9][A-Z0-9-]*$").expect("re");
    !p.is_empty() && re.is_match(&p) && p.encode_utf16().count() <= 12
}

/// `firstPart`.
fn first_part(text: Option<&str>) -> Option<String> {
    let up = text.unwrap_or("").to_uppercase();
    up.split(|c: char| !(c.is_ascii_uppercase() || c.is_ascii_digit()))
        .find(|p| p.len() >= 2)
        .map(|p| format!("{}-", &p[..p.len().min(8)]))
}

/// `serials.getNumberPlan` (`serialNumberPlan`).
pub async fn serials_number_plan(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let vid = uid(&i.uuid("variantId")?)?;
    let prefix_in = i.opt_str("prefix", 0, 40)?;
    let count = i.opt_int("count", 1, 1000)?.unwrap_or(1);
    let sid = ctx.scope.member.store_id;
    let found = query_opt_c(
        ctx,
        r#"select "product"."id", "product"."title", "variant"."sku" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = $1 and "variant"."store_id" = $2)"#,
        &[&vid, &sid],
    )
    .await?;
    let Some(found) = found else {
        return Err(serial_refusal("SERIAL_NOT_FOUND", "Product not found.".into()));
    };
    let (pid, title, sku): (Uuid, String, Option<String>) = (found.get(0), found.get(1), found.get(2));
    let mut prefix = match &prefix_in {
        Some(p) if !p.is_empty() && prefix_ok(p) => Some(clean_prefix(p)),
        _ => None,
    };
    if prefix.is_none() {
        let used = query_opt_c(
            ctx,
            r#"select "serial_batch"."prefix" from "serial_batch" inner join "variant" on "variant"."id" = "serial_batch"."variant_id" where ("serial_batch"."store_id" = $1 and "variant"."product_id" = $2) order by "variant"."id" = $3 desc, "serial_batch"."created_at" desc limit 1"#,
            &[&sid, &pid, &vid],
        )
        .await?;
        prefix = Some(match used {
            Some(r) => r.get(0),
            None => first_part(sku.as_deref()).or_else(|| first_part(Some(&title))).unwrap_or_else(|| "SN-".into()),
        });
    }
    let prefix = prefix.unwrap_or_default();
    // freeNumbers
    let last: Option<i32> = query_opt_c(
        ctx,
        r#"select max("last_number") from "serial_batch" where ("serial_batch"."store_id" = $1 and "serial_batch"."prefix" = $2)"#,
        &[&sid, &prefix],
    )
    .await?
    .and_then(|r| r.get(0));
    let mut next = last.unwrap_or(0) as i64 + 1;
    let mut free: Vec<String> = vec![];
    let mut done = false;
    for _ in 0..100 {
        let block: Vec<String> = (0..count).map(|k| format!("{prefix}{:0>5}", next + k)).collect();
        next += count;
        let keys: Vec<String> = block.iter().map(|b| serial_key(b)).collect();
        let mut used: HashSet<String> = HashSet::new();
        for r in query_c(ctx, r#"select "serial_key" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."serial_key" = any($2))"#, &[&sid, &keys]).await? {
            used.insert(r.get(0));
        }
        for r in query_c(ctx, r#"select "serial_key" from "serial_number" where ("serial_number"."store_id" = $1 and "serial_number"."serial_key" = any($2))"#, &[&sid, &keys]).await? {
            used.insert(r.get(0));
        }
        free.extend(block.into_iter().filter(|b| !used.contains(&serial_key(b))));
        if free.len() as i64 >= count {
            free.truncate(count as usize);
            done = true;
            break;
        }
    }
    if !done {
        return Err(serial_refusal("SERIAL_TAKEN", format!("Too many numbers start with {prefix}. Use another prefix.")));
    }
    let printed = query_opt_c(
        ctx,
        r#"select "sticker_size", "paper" from "serial_batch" where "serial_batch"."store_id" = $1 order by "serial_batch"."printed_at" desc, "serial_batch"."id" desc limit 1"#,
        &[&sid],
    )
    .await?
    .map(|r| V::obj().set("size", cell(&r, 0)).set("paper", cell(&r, 1)).build())
    .unwrap_or(V::Null);
    Ok(V::obj()
        .set("prefix", prefix)
        .set("first", free.first().cloned().unwrap_or_default())
        .set("last", free.last().cloned().unwrap_or_default())
        .set("lastPrint", printed)
        .build())
}

// ---------------------------------------------------------------- orders.estimateDraftGst

const MAX_SAFE: f64 = 9007199254740991.0;

/// A Zod `z.number().int().min(lo).max(MAX_SAFE)` value.
fn int_of(v: &Value, lo: f64, hi: f64) -> Option<f64> {
    let f = v.as_f64()?;
    (f.fract() == 0.0 && f >= lo && f <= hi).then_some(f)
}

/// `allocatePaise`.
fn allocate(total: f64, weights: &[f64]) -> Vec<f64> {
    if weights.is_empty() {
        return vec![];
    }
    let sum: f64 = weights.iter().map(|w| w.max(0.0)).sum();
    if sum == 0.0 {
        return weights.iter().enumerate().map(|(i, _)| if i == 0 { total } else { 0.0 }).collect();
    }
    let exact: Vec<f64> = weights.iter().map(|w| (w.max(0.0) * total) / sum).collect();
    let mut parts: Vec<f64> = exact.iter().map(|x| x.floor()).collect();
    let mut left = total - parts.iter().sum::<f64>();
    let mut by: Vec<(usize, f64)> = exact.iter().enumerate().map(|(i, x)| (i, x - x.floor())).collect();
    by.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then(a.0.cmp(&b.0)));
    for (i, _) in by {
        if left <= 0.0 {
            break;
        }
        parts[i] += 1.0;
        left -= 1.0;
    }
    parts
}

/// JS `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `computeOrderGst(...).taxPaise`.
fn order_tax(lines: &[(f64, f64)], total: f64, reduction: f64) -> f64 {
    let grosses: Vec<f64> = lines.iter().map(|l| l.0.max(0.0)).collect();
    let rates: Vec<f64> = lines.iter().map(|l| l.1.max(0.0)).collect();
    let goods: f64 = grosses.iter().sum();
    let red = goods.min(reduction.max(0.0));
    let line_red = allocate(red, &grosses);
    let charges = total - goods + red;
    let mut distinct: Vec<f64> = vec![];
    for (i, r) in rates.iter().enumerate() {
        if grosses[i] > 0.0 && !distinct.contains(r) {
            distinct.push(*r);
        }
    }
    distinct.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    if distinct.is_empty() {
        distinct.push(0.0);
    }
    let group: Vec<f64> = distinct.iter().map(|r| grosses.iter().enumerate().filter(|(i, _)| rates[*i] == *r).map(|(_, g)| g).sum()).collect();
    let max = group.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let principal = group.iter().rposition(|g| *g == max).unwrap_or(0);
    let mut tax = 0.0;
    for (gi, r) in distinct.iter().enumerate() {
        let net: f64 = grosses.iter().enumerate().filter(|(i, _)| rates[*i] == *r).map(|(i, g)| g - line_red[i]).sum();
        let amount = net + if gi == principal { charges } else { 0.0 };
        if amount > 0.0 && *r > 0.0 {
            tax += js_round((amount * r) / (100.0 + r));
        }
    }
    tax
}

/// `orders.estimateDraftGst` (`previewDraftGst`). Custom items hand back: TS makes the store's
/// custom-item variant on first use (`ensureCustomItemVariant`), a write.
pub async fn estimate_draft_gst(ctx: &Ctx<'_>, i: In) -> R<V> {
    if ctx.scope.must_ask("drafts.write") {
        return Err(back("drafts.write needs approval"));
    }
    i.object(false)?;
    let raw = i.raw();
    let total = raw.get("totalPaise").and_then(|v| int_of(v, 0.0, MAX_SAFE)).ok_or_else(|| super::bad_input("totalPaise"))?;
    let reduction = match raw.get("reductionPaise") {
        None => 0.0,
        Some(v) => int_of(v, 0.0, MAX_SAFE).ok_or_else(|| super::bad_input("reductionPaise"))?,
    };
    let nullish_str = |k: &str, min: usize, max: usize| -> R<Option<String>> {
        match raw.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => {
                let t = super::input::js_trim(s);
                let n = t.encode_utf16().count();
                if n < min || n > max {
                    return Err(super::bad_input(k));
                }
                Ok(Some(t.to_string()))
            }
            _ => Err(super::bad_input(k)),
        }
    };
    let _state = nullish_str("stateCode", 0, 3)?;
    let country = nullish_str("countryCode", 2, 2)?;
    // lines: [{ variantId?, custom?, quantity, unitPricePaise? }], at most 100.
    let mut lines: Vec<(Uuid, f64, Option<f64>)> = vec![];
    match raw.get("lines") {
        None => {}
        Some(Value::Array(a)) if a.len() <= 100 => {
            for l in a {
                let Value::Object(o) = l else { return Err(super::bad_input("lines")) };
                if o.contains_key("custom") {
                    return Err(back("custom item line"));
                }
                let q = o.get("quantity").and_then(|v| int_of(v, 1.0, 999.0)).ok_or_else(|| super::bad_input("quantity"))?;
                let price = match o.get("unitPricePaise") {
                    None => None,
                    Some(v) => Some(int_of(v, 0.0, MAX_SAFE).ok_or_else(|| super::bad_input("unitPricePaise"))?),
                };
                let vid = match o.get("variantId") {
                    None => return Err(back("line without variant")),
                    Some(Value::String(s)) => {
                        let ok = regex::Regex::new(r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$").expect("re").is_match(s);
                        if !ok {
                            return Err(super::bad_input("variantId"));
                        }
                        uid(s)?
                    }
                    Some(_) => return Err(super::bad_input("variantId")),
                };
                lines.push((vid, q, price));
            }
        }
        Some(_) => return Err(super::bad_input("lines")),
    }
    let sid = ctx.scope.member.store_id;
    // exportTaxRegime
    let code = country.as_deref().map(|c| super::input::js_trim(c).to_uppercase()).unwrap_or_default();
    let abroad = code.len() == 2 && code.chars().all(|c| c.is_ascii_uppercase()) && code != "IN";
    let regime = if abroad {
        let mode: Option<String> = query_opt_c(ctx, r#"select settings ->> 'exportMode' as mode from invoice_settings where store_id = $1 limit 1"#, &[&sid])
            .await?
            .and_then(|r| r.get(0));
        if mode.as_deref() == Some("igst") { "export_igst" } else { "export_lut" }
    } else {
        "domestic_gst"
    };
    if regime == "export_lut" {
        return Ok(V::obj().set("taxPaise", 0i64).set("ratePercent", 0i64).set("inclusive", true).set("regime", regime).build());
    }
    let st = query_opt_c(ctx, r#"select "gst_rate_percent", "apps" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let (store_rate, apps): (Option<i32>, Option<Value>) = match &st {
        Some(r) => (r.get(0), r.get(1)),
        None => (None, None),
    };
    let composition = super::products::tax_composition(apps.as_ref());
    let store_rate = store_rate.unwrap_or(18) as f64;
    let ids: Vec<Uuid> = lines.iter().map(|l| l.0).collect::<HashSet<_>>().into_iter().collect();
    let found: HashMap<Uuid, (Option<i32>, bool, Option<i32>, bool)> = if ids.is_empty() {
        HashMap::new()
    } else {
        query_c(
            ctx,
            r#"select "variant"."id", "variant"."price_paise", "variant"."taxable", coalesce("variant"."gst_rate_percent", "product"."gst_rate_percent"), "product"."is_gift_card" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" = any($1)"#,
            &[&ids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), (r.get(1), r.get(2), r.get(3), r.get(4))))
        .collect()
    };
    let mut gl: Vec<(f64, f64)> = vec![];
    for (vid, q, price) in &lines {
        let Some((vprice, taxable, rate, gift)) = found.get(vid) else {
            return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, format!("Variant {vid} is not in this store"))));
        };
        let unit = match price.or(vprice.map(f64::from)) {
            Some(p) => p,
            None => return Err(back("variant without a price")),
        };
        let line_rate: Option<f64> = if *taxable { rate.map(f64::from) } else { Some(0.0) };
        let gross = q * unit;
        if gross > MAX_SAFE {
            return Err(back("amount too large"));
        }
        let charged = if *gift { 0.0 } else if composition { 0.0 } else { line_rate.unwrap_or(store_rate).max(0.0) };
        gl.push((gross, charged));
    }
    if gl.is_empty() || total <= 0.0 {
        return Ok(V::obj().set("taxPaise", 0i64).set("ratePercent", V::Null).set("inclusive", true).set("regime", regime).build());
    }
    let tax = order_tax(&gl, total, reduction);
    let mut rates: Vec<f64> = vec![];
    for (g, r) in &gl {
        if *g > 0.0 && !rates.contains(r) {
            rates.push(*r);
        }
    }
    let rate = if rates.len() == 1 { V::I(rates[0] as i64) } else { V::Null };
    Ok(V::obj().set("taxPaise", tax as i64).set("ratePercent", rate).set("inclusive", true).set("regime", regime).build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_and_prefixes() {
        assert_eq!(serial_key(" hl24k 00871\u{200b} "), "HL24K00871");
        assert_eq!(first_part(Some("veil-blk")), Some("VEIL-".into()));
        assert_eq!(first_part(Some("a b")), None);
        assert_eq!(first_part(Some("superlongname x")), Some("SUPERLON-".into()));
        assert!(prefix_ok("ab-1"));
        assert!(!prefix_ok("-ab"));
    }

    #[test]
    fn warranty_end_clamps_months() {
        let start = Utc.with_ymd_and_hms(2026, 1, 31, 6, 0, 0).unwrap();
        let ends = warranty_ends(start, 1, "months", 330).unwrap();
        assert_eq!(ends.to_rfc3339(), "2026-02-28T18:29:59.999+00:00");
        assert_eq!(days_left(ends, start, 330), 28);
    }

    #[test]
    fn tax_split() {
        // ₹1,180 at 18% inclusive: ₹180.
        assert_eq!(order_tax(&[(118000.0, 18.0)], 118000.0, 0.0), 18000.0);
        assert_eq!(allocate(10.0, &[1.0, 1.0, 1.0]), vec![4.0, 3.0, 3.0]);
    }
}

// ================================================================ wave 2: the rest of the plain reads

const DAY: i64 = 86_400_000;

fn vget<'a>(v: &'a V, k: &str) -> Option<&'a V> {
    match v {
        V::O(f) => f.iter().find(|(x, _)| x == k).map(|(_, v)| v),
        _ => None,
    }
}

fn vstr(v: Option<&V>) -> Option<&str> {
    match v {
        Some(V::S(s)) => Some(s.as_str()),
        _ => None,
    }
}

/// `z.iso.datetime()` as the routers have it (seconds required, `Z`), as `new Date(s)`.
fn iso_strict(i: &In, k: &str) -> R<Option<DateTime<Utc>>> {
    let raw = match i.raw().get(k) {
        None => return Ok(None),
        Some(Value::String(s)) => s.clone(),
        Some(_) => return Err(super::bad_input(k)),
    };
    let re = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?Z$").expect("re");
    if !re.is_match(&raw) {
        return Err(super::bad_input(k));
    }
    DateTime::parse_from_rfc3339(&raw).map(|d| Some(ms(d.with_timezone(&Utc)))).map_err(|_| super::bad_input(k))
}

// ---------------------------------------------------------------- serials.find / getReceivingNumbers

/// `serials.find` (`findSerial`): the units with this serial's key.
pub async fn serials_find(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let serial = i.opt_raw_str("serial", 200)?.ok_or_else(|| super::bad_input("serial"))?;
    let key = serial_key(&serial);
    if key.is_empty() {
        return Ok(V::A(vec![]));
    }
    let sid = ctx.scope.member.store_id;
    let ids: Vec<Uuid> = query_c(
        ctx,
        r#"select "id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."serial_key" = any($2)) order by "serial_unit"."id""#,
        &[&sid, &vec![key]],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    Ok(V::A(rows_by_ids(ctx, &ids, viewer(ctx)).await?))
}

/// `serials.getReceivingNumbers` (`numbersForReceiving`).
pub async fn serials_receiving_numbers(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let po = uid(&i.uuid("purchaseOrderId")?)?;
    let sid = ctx.scope.member.store_id;
    let lines = query_c(
        ctx,
        r#"select "purchase_order_line"."id", coalesce(
  (select case when exists (
      select 1 from serial_number n where n.store_id = u.store_id and n.serial_key = u.serial_key
    ) then 'made' else 'scanned' end
    from serial_unit u where u.variant_id = purchase_order_line.variant_id order by u.created_at desc, u.id desc limit 1),
  (select 'made' from serial_batch b where b.variant_id = purchase_order_line.variant_id limit 1)) from "purchase_order_line" where ("purchase_order_line"."store_id" = $1 and "purchase_order_line"."purchase_order_id" = $2)"#,
        &[&sid, &po],
    )
    .await?;
    let ids: Vec<Uuid> = lines.iter().map(|r| r.get(0)).collect();
    let waiting: Vec<(Uuid, String)> = if ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "serial_batch"."purchase_order_line_id", "serial_number"."serial" from "serial_number" inner join "serial_batch" on "serial_batch"."id" = "serial_number"."batch_id" where ("serial_batch"."store_id" = $1 and "serial_batch"."purchase_order_line_id" = any($2) and not exists (select 1 from serial_unit u
          where u.store_id = serial_number.store_id and u.serial_key = serial_number.serial_key)) order by "serial_batch"."created_at" asc, "serial_batch"."id" asc, "serial_number"."position" asc"#,
            &[&sid, &ids],
        )
        .await?
        .iter()
        .filter_map(|r| r.get::<_, Option<Uuid>>(0).map(|l| (l, r.get(1))))
        .collect()
    };
    Ok(V::A(
        lines
            .iter()
            .map(|l| {
                let id: Uuid = l.get(0);
                V::obj()
                    .set("lineId", id.to_string())
                    .set("numbering", cell(l, 1))
                    .set("made", V::A(waiting.iter().filter(|w| w.0 == id).map(|w| V::S(w.1.clone())).collect()))
                    .build()
            })
            .collect(),
    ))
}

// ---------------------------------------------------------------- serials.getForOrder / checkPackScan

struct PackRow {
    line_id: Uuid,
    variant_id: Uuid,
    name: String,
    to_scan: i64,
    scanned: i64,
    v: V,
}

/// `uniqueSerials(...).keys()`: the keys in first-seen order, blanks left out.
fn unique_keys(serials: &[String]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for s in serials {
        let k = serial_key(s);
        if !k.is_empty() && !out.contains(&k) {
            out.push(k);
        }
    }
    out
}

type Scanned = Vec<(Uuid, Vec<String>)>;

/// The packing input: `orderId`, `fulfillmentOrderId?`, `scanned?` (anything odd hands back).
fn read_pack(i: &In) -> R<(Uuid, Option<Uuid>, Scanned)> {
    i.object(false)?;
    let order = uid(&i.uuid("orderId")?)?;
    let fo = match i.opt_uuid("fulfillmentOrderId")? {
        Some(f) => Some(uid(&f)?),
        None => None,
    };
    let bad = || super::bad_input("scanned");
    let scanned = match i.raw().get("scanned") {
        None => vec![],
        Some(Value::Array(a)) if a.len() <= 200 => {
            let mut out = vec![];
            for l in a {
                let line = l.get("lineId").and_then(Value::as_str).filter(|s| super::input::uuid_item(&json!(s)).is_some()).ok_or_else(bad)?;
                let Some(Value::Array(ss)) = l.get("serials") else { return Err(bad()) };
                if ss.len() > 1000 {
                    return Err(bad());
                }
                let ss: Vec<String> = ss.iter().map(super::input::raw_str_item(200)).collect::<Option<_>>().ok_or_else(bad)?;
                out.push((uid(line)?, ss));
            }
            out
        }
        Some(_) => return Err(bad()),
    };
    Ok((order, fo, scanned))
}

/// `orderLinesWithImages`: (line id, variant id, title, image url).
async fn lines_with_images(ctx: &Ctx<'_>, order_id: Uuid) -> R<Vec<(Uuid, Uuid, String, V)>> {
    let lines = query_c(
        ctx,
        r#"select "order_line"."id", "order_line"."variant_id", "order_line"."title", "media"."url", "variant"."product_id" from "order_line" inner join "variant" on "variant"."id" = "order_line"."variant_id" left join "media" on "media"."id" = "variant"."media_id" where "order_line"."order_id" = $1 order by "order_line"."id" asc"#,
        &[&order_id],
    )
    .await?;
    let products: Vec<Uuid> = lines.iter().map(|r| r.get::<_, Uuid>(4)).collect::<HashSet<_>>().into_iter().collect();
    let images: Vec<(Uuid, String)> = if products.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "product_media"."product_id", "media"."url" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where ("product_media"."product_id" = any($1) and "product_media"."position" = 0)"#,
            &[&products],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect()
    };
    Ok(lines
        .iter()
        .map(|r| {
            let p: Uuid = r.get(4);
            let own: Option<String> = r.get(3);
            let img = own.or_else(|| images.iter().find(|x| x.0 == p).map(|x| x.1.clone()));
            (r.get(0), r.get(1), r.get::<_, Option<String>>(2).unwrap_or_default(), V::from(img))
        })
        .collect())
}

/// `packingSerials`: (order, its number, items); None when the order is not in the store.
async fn packing(ctx: &Ctx<'_>, order_id: Uuid, fo: Option<Uuid>, scanned: &Scanned, v: Viewer) -> R<Option<(V, V, Vec<PackRow>)>> {
    let sid = ctx.scope.member.store_id;
    let Some(o) = query_opt_c(
        ctx,
        r#"select "order"."id", "order"."number", coalesce(nullif(trim("customer"."name"), ''), nullif(trim("address"."name"), ''), "order"."email", "order"."phone"), "address"."city" from "order" left join "customer" on "customer"."id" = "order"."customer_id" left join "address" on "address"."id" = "order"."shipping_address_id" where ("order"."id" = $1 and "order"."store_id" = $2)"#,
        &[&order_id, &sid],
    )
    .await?
    else {
        return Ok(None);
    };
    let number = cell(&o, 1);
    let who = V::obj()
        .set("id", cell(&o, 0))
        .set("number", number.clone())
        .set("customerName", if v.customers { cell(&o, 2) } else { V::Null })
        .set("city", if v.customers { cell(&o, 3) } else { V::Null })
        .build();
    let items = serial_lines(ctx, order_id).await?;
    if items.is_empty() {
        return Ok(Some((who, number, vec![])));
    }
    let views = lines_with_images(ctx, order_id).await?;
    let left: HashMap<Uuid, i64> = match fo {
        None => items.iter().map(|i| (i.line_id, (i.quantity - i.packed).max(0))).collect(),
        Some(f) => query_c(
            ctx,
            r#"select "fulfillment_order_line"."order_line_id", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" where "fulfillment_order"."id" = $1"#,
            &[&f],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), (r.get::<_, i32>(1) as i64 - r.get::<_, i32>(2) as i64).max(0)))
        .collect(),
    };
    let mut keys: Vec<String> = vec![];
    for (_, ss) in scanned {
        for k in unique_keys(ss) {
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
    }
    let units: Vec<(String, Uuid)> = if keys.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "serial_key", "variant_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."serial_key" = any($2)) order by "serial_unit"."id""#,
            &[&sid, &keys],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect()
    };
    let mut on: HashMap<(Uuid, Uuid), i64> = HashMap::new();
    for (line, ss) in scanned {
        for key in unique_keys(ss) {
            if let Some(it) = items.iter().find(|i| i.line_id == *line && units.iter().any(|u| u.0 == key && u.1 == i.variant_id)) {
                *on.entry((it.line_id, it.variant_id)).or_default() += 1;
            }
        }
    }
    let rows = items
        .iter()
        .map(|i| {
            let line = views.iter().find(|l| l.0 == i.line_id);
            let own = line.map(|l| l.1 == i.variant_id).unwrap_or(false);
            let to_scan = left.get(&i.line_id).copied().unwrap_or(0) * i.per_unit;
            let scanned = on.get(&(i.line_id, i.variant_id)).copied().unwrap_or(0);
            let v = V::obj()
                .set("lineId", i.line_id.to_string())
                .set("variantId", i.variant_id.to_string())
                .set("name", i.name.clone())
                .set("partOf", if own { V::Null } else { V::from(line.map(|l| l.2.clone())) })
                .set("sku", i.sku.clone())
                .set("imageUrl", line.map(|l| l.3.clone()).unwrap_or(V::Null))
                .set("toScan", to_scan)
                .set("scanned", scanned)
                .set("packed", V::A(i.recorded.iter().map(|u| V::S(u.1.clone())).collect()))
                .set("packedWithout", (i.packed * i.per_unit - i.recorded.len() as i64).max(0))
                .build();
            PackRow { line_id: i.line_id, variant_id: i.variant_id, name: i.name.clone(), to_scan, scanned, v }
        })
        .collect();
    Ok(Some((who, number, rows)))
}

/// `serials.getForOrder` (`packingSerials`).
pub async fn serials_for_order(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (order, fo, scanned) = read_pack(&i)?;
    let Some((who, _, rows)) = packing(ctx, order, fo, &scanned, viewer(ctx)).await? else {
        return Err(super::kit::not_found("Order not found."));
    };
    Ok(V::obj().set("order", who).set("items", V::A(rows.into_iter().map(|r| r.v).collect())).build())
}

/// `serials.checkPackScan` (`checkPackScan`).
pub async fn serials_check_pack_scan(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (order, fo, scanned) = read_pack(&i)?;
    let raw = i.opt_raw_str("serial", 200)?.ok_or_else(|| super::bad_input("serial"))?;
    let key = serial_key(&raw);
    let serial = clean_serial(&raw);
    if key.is_empty() {
        return Err(serial_refusal("SERIAL_EMPTY", "Scan or type a serial number.".into()));
    }
    let v = viewer(ctx);
    let Some((who, number, items)) = packing(ctx, order, fo, &scanned, v).await? else {
        return Err(super::kit::not_found("Order not found."));
    };
    let sid = ctx.scope.member.store_id;
    // (id, variant, status, serial, order)
    let units: Vec<(Uuid, Uuid, String, String, Option<Uuid>)> = query_c(
        ctx,
        r#"select "id", "variant_id", "status", "serial", "order_id" from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."serial_key" = any($2)) order by "serial_unit"."id""#,
        &[&sid, &vec![key.clone()]],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4)))
    .collect();
    let open: Vec<&PackRow> = items.iter().filter(|i| i.to_scan > i.scanned).collect();
    let mut needs: Vec<String> = vec![];
    for i in &open {
        if !needs.contains(&i.name) {
            needs.push(i.name.clone());
        }
    }
    let on_order: Vec<&(Uuid, Uuid, String, String, Option<Uuid>)> = units.iter().filter(|u| items.iter().any(|i| i.variant_id == u.1)).collect();
    let unit = on_order.iter().find(|u| u.2 == "in_stock").copied().or(on_order.first().copied()).or(units.first());
    let unit_row = match unit {
        Some(u) => rows_by_ids(ctx, &[u.0], v).await?.into_iter().next().unwrap_or(V::Null),
        None => V::Null,
    };
    let num = match &number {
        V::I(n) => n.to_string(),
        _ => return Err(back("order number")),
    };
    let answer = |result: &str, message: Option<String>, line: Option<Uuid>| {
        V::obj()
            .set("order", who.clone())
            .set("items", V::A(items.iter().map(|r| r.v.clone()).collect()))
            .set("result", result)
            .set("message", message)
            .set("serial", serial.clone())
            .set("unit", unit_row.clone())
            .set("lineId", line.map(|l| l.to_string()))
            .set("needs", V::A(needs.iter().map(|n| V::S(n.clone())).collect()))
            .build()
    };
    let Some(unit) = unit else {
        return Ok(answer("unknown", Some(format!("Serial {serial} is not in your serial numbers. Add it first.")), None));
    };
    if on_order.is_empty() {
        let is = match vget(&unit_row, "product") {
            Some(p) => [vstr(vget(p, "title")), vstr(vget(p, "variantTitle"))].iter().flatten().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join(" / "),
            None => "another product".to_string(),
        };
        let msg = if needs.is_empty() { format!("You scanned {is}. #{num} does not need it.") } else { format!("You scanned {is}. #{num} needs {}.", needs.join(" or ")) };
        return Ok(answer("wrong_product", Some(msg), None));
    }
    if scanned.iter().any(|(_, ss)| unique_keys(ss).contains(&key)) {
        return Ok(answer("scanned", Some(format!("Serial {serial} is already scanned.")), None));
    }
    if unit.2 != "in_stock" {
        let msg = if unit.2 == "sold" {
            let n = match unit.4 {
                Some(o) => query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&o]).await?.map(|r| r.get::<_, i32>(0)),
                None => None,
            };
            match n {
                None => format!("Serial {} was already sold.", unit.3),
                Some(n) => format!("Serial {} was already sold with order #{n}.", unit.3),
            }
        } else {
            let why = match unit.2.as_str() {
                "returned" => "came back from a customer and is not in stock",
                "replaced" => "was replaced for a customer and is not in stock",
                "written_off" => "was removed from your serial numbers",
                _ => return Err(back("unit status")),
            };
            format!("Serial {} {why}.", unit.3)
        };
        return Ok(answer(if unit.2 == "sold" { "already_sold" } else { "not_in_stock" }, Some(msg), None));
    }
    match open.iter().find(|i| i.variant_id == unit.1) {
        Some(line) => Ok(answer("ok", None, Some(line.line_id))),
        None => {
            let name = items.iter().find(|i| i.variant_id == unit.1).map(|i| i.name.clone()).unwrap_or_default();
            Ok(answer("enough", Some(format!("#{num} already has every {name} it needs.")), None))
        }
    }
}

// ---------------------------------------------------------------- orders: sessions, same box, replacements

/// Not routed: TS's activity log records a call to it as a change (its name reads like one and it
/// is not in `NOT_A_CHANGE`), and api-rs writes nothing. Ready once TS stops logging it.
#[allow(dead_code)]
/// `orders.sessions` (`orderSessions`).
pub async fn order_sessions(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uid(&i.uuid("orderId")?)?;
    let sid = ctx.scope.member.store_id;
    let Some(o) = query_opt_c(ctx, r#"select "visitor_id", "placed_at" from "order" where ("order"."store_id" = $1 and "order"."id" = $2)"#, &[&sid, &id]).await? else {
        return Ok(V::Null);
    };
    let Some(visitor) = o.get::<_, Option<String>>(0) else { return Ok(V::Null) };
    let placed = ms(o.get::<_, DateTime<Utc>>(1));
    let n = query_opt_c(
        ctx,
        r#"select count(*)::int from "marketing_session" where ("marketing_session"."store_id" = $1 and "marketing_session"."visitor_id" = $2 and "marketing_session"."started_at" <= $3)"#,
        &[&sid, &visitor, &placed],
    )
    .await?
    .map(|r| r.get::<_, i32>(0))
    .unwrap_or(0);
    let first = query_opt_c(
        ctx,
        r#"select "channel", "source", "referrer", "started_at" from "marketing_session" where ("marketing_session"."store_id" = $1 and "marketing_session"."visitor_id" = $2 and "marketing_session"."started_at" <= $3) order by "marketing_session"."started_at" asc limit 1"#,
        &[&sid, &visitor, &placed],
    )
    .await?;
    let Some(first) = first else { return Ok(V::Null) };
    if n == 0 {
        return Ok(V::Null);
    }
    let started = ms(first.get::<_, DateTime<Utc>>(3));
    let days = (((placed - started).num_milliseconds() as f64) / DAY as f64).ceil().max(1.0) as i64;
    Ok(V::obj()
        .set("sessions", n as i64)
        .set("days", days)
        .set("first", V::obj().set("channel", cell(&first, 0)).set("source", cell(&first, 1)).set("referrer", cell(&first, 2)).build())
        .build())
}

/// Not routed: TS's activity log records a call to it as a change (its name reads like one and it
/// is not in `NOT_A_CHANGE`), and api-rs writes nothing. Ready once TS stops logging it.
#[allow(dead_code)]
/// `orders.sameBoxChoices` (`sameBoxChoices`): this customer's other parcels still joinable.
pub async fn same_box_choices(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uid(&i.uuid("orderId")?)?;
    let Some(who) = query_opt_c(ctx, r#"select "customer_id", "email" from "order" where "order"."id" = $1"#, &[&id]).await? else {
        return Ok(V::A(vec![]));
    };
    let customer: Option<Uuid> = who.get(0);
    let email = who.get::<_, Option<String>>(1).map(|e| super::input::js_trim(&e).to_lowercase()).filter(|e| !e.is_empty());
    let rows = match (customer, email) {
        (Some(c), _) => super::kit::rows(
            ctx,
            r#"select "shipment"."id" as "shipmentId", "order"."id" as "orderId", "order"."number" as "orderNumber", "shipment"."waybill" as "waybill", coalesce(nullif("shipment"."carrier", ''), "shipment"."provider") as "courier", "shipment"."status" as "status" from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" where ("order"."id" <> $1 and "order"."status" not in ('cancelled', 'draft') and "shipment"."status" in ('created', 'picked_up', 'in_transit', 'out_for_delivery') and "order"."customer_id" = $2 and not exists (select 1 from "shipment_shared_order" sso where sso.shipment_id = "shipment"."id" and sso.order_id = $1)) order by "shipment"."created_at" desc limit 20"#,
            &[&id, &c],
        )
        .await?,
        (None, Some(e)) => super::kit::rows(
            ctx,
            r#"select "shipment"."id" as "shipmentId", "order"."id" as "orderId", "order"."number" as "orderNumber", "shipment"."waybill" as "waybill", coalesce(nullif("shipment"."carrier", ''), "shipment"."provider") as "courier", "shipment"."status" as "status" from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" where ("order"."id" <> $1 and "order"."status" not in ('cancelled', 'draft') and "shipment"."status" in ('created', 'picked_up', 'in_transit', 'out_for_delivery') and lower("order"."email") = $2 and not exists (select 1 from "shipment_shared_order" sso where sso.shipment_id = "shipment"."id" and sso.order_id = $1)) order by "shipment"."created_at" desc limit 20"#,
            &[&id, &e],
        )
        .await?,
        (None, None) => vec![],
    };
    Ok(V::A(rows))
}

/// Not routed: TS's activity log records a call to it as a change (its name reads like one and it
/// is not in `NOT_A_CHANGE`), and api-rs writes nothing. Ready once TS stops logging it.
#[allow(dead_code)]
/// `orders.replacementCandidates` (`replacementCandidates`): older orders this one may replace.
pub async fn replacement_candidates(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uid(&i.uuid("orderId")?)?;
    let query = i.opt_str("query", 0, 20)?;
    let sid = ctx.scope.member.store_id;
    let Some(o) = query_opt_c(
        ctx,
        r#"select "id", "customer_id", "email", "phone" from "order" where ("order"."id" = $1 and "order"."store_id" = $2)"#,
        &[&id, &sid],
    )
    .await?
    else {
        return Ok(V::A(vec![]));
    };
    let customer: Option<Uuid> = o.get(1);
    let email = o.get::<_, Option<String>>(2).map(|e| super::input::js_trim(&e).to_lowercase()).filter(|e| !e.is_empty());
    let phone: Option<String> = o.get::<_, Option<String>>(3).map(|p| {
        let d: Vec<char> = p.chars().filter(|c| c.is_ascii_digit()).collect();
        d[d.len().saturating_sub(10)..].iter().collect()
    });
    let mut s = Sql::default();
    let mut parts: Vec<String> = vec![];
    if let Some(c) = customer {
        parts.push(format!(r#""order"."customer_id" = {}"#, s.p(c)));
    }
    if let Some(e) = email {
        parts.push(format!(r#"lower("order"."email") = {}"#, s.p(e)));
    }
    if let Some(p) = phone.filter(|p| p.len() == 10) {
        parts.push(format!(r#"right(regexp_replace("order"."phone", '\D', '', 'g'), 10) = {}"#, s.p(p)));
    }
    let same = if parts.is_empty() { "coalesce(false, false)".to_string() } else { format!("coalesce(({}), false)", parts.join(" or ")) };
    let digits: String = query.unwrap_or_default().chars().filter(|c| c.is_ascii_digit()).take(9).collect();
    let matched = if digits.is_empty() { same.clone() } else { format!(r#"cast("order"."number" as text) like {}"#, s.p(format!("{digits}%"))) };
    let order = if digits.is_empty() { r#""order"."placed_at" desc"# } else { r#""order"."number" asc"# };
    let st = s.p(sid);
    let me = s.p(id);
    let sql = format!(
        // rust-api-ok: fixed columns; customer match parts are bound parameters
        r#"select "order"."id" as "id", "order"."number" as "number", "order"."placed_at" as "placedAt", "order"."total_paise" as "totalPaise", ("order"."imported_from" is not null) as "imported", "customer"."name" as "name", {same} as "sameCustomer", (select l.title from order_line l where l.order_id = "order"."id" order by l.id limit 1) as "item" from "order" left join "customer" on "customer"."id" = "order"."customer_id" where ("order"."store_id" = {st} and "order"."id" <> {me} and "order"."status" <> 'draft' and "order"."is_test" = false and "order"."placed_at" <= (select x.placed_at from "order" x where x.id = {me}) and not exists (select 1 from order_replacement r where r.replaces_order_id = "order"."id") and {matched}) order by {same} desc, {order} limit 20"#
    );
    // rust-api-ok: fixed columns; the customer match parts are bound parameters
    let rows = ctx.tx.query(&sql, &s.refs()).await.map_err(db_err)?;
    Ok(V::A(rows.iter().map(super::kit::obj).collect()))
}

// ---------------------------------------------------------------- checkout funnel (cart/checkout-funnel.ts)

const NOT_TEST_CART: &str = r#"coalesce("cart"."email", '') not ilike '%@simulator.amazonses.com'"#;
const ADDRESS_STEP_FIELDS: [&str; 9] = ["pincode", "name", "lastName", "businessName", "line1", "line2", "city", "stateCode", "phone"];

/// `checkoutFunnel` over `[since, until)`.
async fn checkout_funnel(ctx: &Ctx<'_>, since: DateTime<Utc>, until: Option<DateTime<Utc>>) -> R<V> {
    let sql = format!(
        // rust-api-ok: fixed SQL with the shared paymentFinished fragment
        r#"select count(*)::int, count(*) filter (where "cart"."email" is not null or "cart"."phone" is not null or "placed"."cart_id" is not null)::int, count(*) filter (where "cart"."shipping_quoted_at" is not null or "placed"."cart_id" is not null)::int, count("placed"."cart_id")::int, count(*) filter (where "placed"."paid")::int from "cart" left join (select "order"."cart_id", bool_or({}) as "paid" from "order" where ("order"."cart_id" is not null and "order"."status" <> 'draft') group by "order"."cart_id") "placed" on "placed"."cart_id" = "cart"."id" where ("cart"."checkout_opened_at" >= $1 and ($2::timestamptz is null or "cart"."checkout_opened_at" < $2) and {NOT_TEST_CART})"#,
        super::order_where::payment_finished()
    );
    let r = query_opt_c(ctx, &sql, &[&since, &until]).await?;
    let n = |k: usize| r.as_ref().map(|r| r.get::<_, i32>(k) as i64).unwrap_or(0);
    Ok(V::obj().set("opened", n(0)).set("contact", n(1)).set("shipping", n(2)).set("paymentStarted", n(3)).set("paid", n(4)).build())
}

/// `addressStepStops` over `[since, until)`.
async fn address_step_stops(ctx: &Ctx<'_>, since: DateTime<Utc>, until: Option<DateTime<Utc>>) -> R<V> {
    let sql = format!(
        // rust-api-ok: fixed SQL with the test-contact constant
        r#"select "cart"."checkout_address_field", count(*)::int, count(*) filter (where "cart"."checkout_pin_filled")::int from "cart" where ("cart"."checkout_opened_at" >= $1 and ($2::timestamptz is null or "cart"."checkout_opened_at" < $2) and "cart"."checkout_address_field" is not null and not exists (select 1 from "order" o where o.cart_id = "cart"."id" and o.status <> 'draft') and {NOT_TEST_CART}) group by "cart"."checkout_address_field""#
    );
    let rows = query_c(ctx, &sql, &[&since, &until]).await?;
    let mut fields: Vec<(String, i64, i64)> = rows
        .iter()
        .filter_map(|r| r.get::<_, Option<String>>(0).filter(|f| ADDRESS_STEP_FIELDS.contains(&f.as_str())).map(|f| (f, r.get::<_, i32>(1) as i64, r.get::<_, i32>(2) as i64)))
        .collect();
    let idx = |f: &str| ADDRESS_STEP_FIELDS.iter().position(|x| *x == f).unwrap_or(0);
    fields.sort_by(|a, b| b.1.cmp(&a.1).then(idx(&a.0).cmp(&idx(&b.0))));
    Ok(V::obj()
        .set("total", fields.iter().map(|f| f.1).sum::<i64>())
        .set("pinFilled", fields.iter().map(|f| f.2).sum::<i64>())
        .set("fields", V::A(fields.iter().map(|f| V::obj().set("field", f.0.clone()).set("count", f.1).build()).collect()))
        .build())
}

/// Not routed: TS's activity log records a call to it as a change (its name reads like one and it
/// is not in `NOT_A_CHANGE`), and api-rs writes nothing. Ready once TS stops logging it.
#[allow(dead_code)]
/// `orders.checkoutDropOff` (`storeCheckoutDropOff`): the funnel over 7 and 30 days.
pub async fn order_checkout_drop_off(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let now = ms(Utc::now());
    let week = checkout_funnel(ctx, now - Duration::milliseconds(7 * DAY), None).await?;
    let month = checkout_funnel(ctx, now - Duration::milliseconds(30 * DAY), None).await?;
    Ok(V::obj().set("week", week).set("month", month).build())
}

/// Not routed: TS's activity log records a call to it as a change (its name reads like one and it
/// is not in `NOT_A_CHANGE`), and api-rs writes nothing. Ready once TS stops logging it.
#[allow(dead_code)]
/// `analytics.checkoutDropOff`: the funnel and the address-step stops over the range.
pub async fn analytics_checkout_drop_off(ctx: &Ctx<'_>, i: In) -> R<V> {
    let Value::Object(o) = i.raw() else { return Err(super::bad_input("not an object")) };
    let o = o.clone();
    let (key, from, to, compare) = super::analytics_overview::parse_range(&o)?;
    let r = super::analytics_overview::resolve(&key, from, to, compare.as_deref(), Utc::now());
    use chrono::Datelike;
    if r.from.year() < 1000 || r.to.year() > 9000 {
        return Err(back("range far out"));
    }
    Ok(V::obj()
        .set("funnel", checkout_funnel(ctx, r.from, Some(r.to)).await?)
        .set("addressStops", address_step_stops(ctx, r.from, Some(r.to)).await?)
        .build())
}

// ---------------------------------------------------------------- shipments: courier, recharges, unpicked

fn ist_month_start(now: DateTime<Utc>) -> DateTime<Utc> {
    use chrono::Datelike;
    let ist = super::home::ist();
    let wall = now.with_timezone(&ist).date_naive();
    let first = NaiveDate::from_ymd_opt(wall.year(), wall.month(), 1).expect("month");
    ist.from_local_datetime(&first.and_hms_opt(0, 0, 0).expect("m")).single().expect("m").with_timezone(&Utc)
}

/// Not routed: TS's activity log records a call to it as a change (its name reads like one and it
/// is not in `NOT_A_CHANGE`), and api-rs writes nothing. Ready once TS stops logging it.
#[allow(dead_code)]
/// `shipments.courierOverview` (`courierActivity`).
pub async fn courier_overview(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let provider = i.opt_str("provider", 1, 60)?.ok_or_else(|| super::bad_input("provider"))?;
    let now = ms(Utc::now());
    let today = super::home::start_of_day(now, 0);
    let month = ist_month_start(now);
    let day = super::dashboard::iso_day(now);
    let sid = ctx.scope.member.store_id;
    let r = query_opt_c(
        ctx,
        r#"select (count(*) filter (where "shipment"."status" in ('picked_up', 'in_transit', 'out_for_delivery')))::int, (count(*) filter (where ("shipment"."status" in ('picked_up', 'in_transit', 'out_for_delivery') and "shipment"."tracking"->>'expectedDate' < $3)))::int, (count(*) filter (where ("shipment"."status" <> 'cancelled' and "shipment"."created_at" >= $4)))::int, (coalesce(sum("shipment"."courier_charge_paise") filter (where ("shipment"."status" <> 'cancelled' and "shipment"."created_at" >= $4)), 0))::int, (count(*) filter (where ("shipment"."status" <> 'cancelled' and "shipment"."created_at" >= $5)))::int, (count(*) filter (where (("shipment"."status" <> 'cancelled' and "shipment"."created_at" >= $5) and "shipment"."status" = 'rto')))::int, max("shipment"."updated_at") from "shipment" where ("shipment"."store_id" = $1 and "shipment"."provider" = $2)"#,
        &[&sid, &provider, &day, &today, &month],
    )
    .await?;
    let n = |k: usize| r.as_ref().map(|r| r.get::<_, i32>(k) as i64).unwrap_or(0);
    Ok(V::obj()
        .set("moving", n(0))
        .set("delayed", n(1))
        .set("bookedToday", n(2))
        .set("chargedTodayPaise", n(3))
        .set("bookedThisMonth", n(4))
        .set("rtoThisMonth", n(5))
        .set("lastUpdate", r.as_ref().map(|r| cell(r, 6)).unwrap_or(V::Null))
        .build())
}

/// Not routed: TS's activity log records a call to it as a change (its name reads like one and it
/// is not in `NOT_A_CHANGE`), and api-rs writes nothing. Ready once TS stops logging it.
#[allow(dead_code)]
/// `shipments.courierPickupPlaces` (`courierPickupPlaces`).
pub async fn courier_pickup_places(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let provider = i.opt_str("provider", 1, 60)?.ok_or_else(|| super::bad_input("provider"))?;
    let sid = ctx.scope.member.store_id;
    let raw: Value = query_opt_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&sid])
        .await?
        .and_then(|r| r.get::<_, Option<Value>>(0))
        .unwrap_or(Value::Null);
    let settings = parse_or(zprog!("shipping_settings"), &raw, &json!({})).map_err(|e| back(&e))?;
    let saved = settings.get("providers").and_then(|p| p.get(&provider));
    let pick = |k: &str| saved.and_then(|s| s.get(k)).filter(|v| !v.is_null());
    let own_name = match pick("pickupLocationName").or_else(|| pick("pickupAddressName")) {
        None => String::new(),
        Some(Value::String(s)) => super::input::js_trim(s).to_string(),
        Some(_) => return Err(back("pickup name not text")),
    };
    let wh = settings.pointer("/policy/warehouse");
    let wh_s = |k: &str| wh.and_then(|w| w.get(k)).and_then(Value::as_str).map(str::to_string).unwrap_or_default();
    let (wh_name, wh_city) = (wh_s("name"), wh_s("city"));
    let origin = settings.pointer("/policy/originPincode").and_then(Value::as_str).unwrap_or("").to_string();
    let places = query_c(
        ctx,
        r#"select "id", "name", "city", "pincode", "courier_pickup" from "location" where ("location"."store_id" = $1 and "location"."courier_pickup" is not null) order by "location"."name""#,
        &[&sid],
    )
    .await?;
    let day = super::dashboard::iso_day(Utc::now());
    let pickups: Vec<(String, V, V, V)> = query_c(
        ctx,
        r#"select "pickup_location_name", "scheduled_for"::text, "time_from", "expected_package_count" from "shipment_pickup" where ("shipment_pickup"."store_id" = $1 and "shipment_pickup"."provider" = $2 and "shipment_pickup"."status" in ('scheduled', 'requested') and "shipment_pickup"."scheduled_for" >= ($3::text)::date) order by "shipment_pickup"."scheduled_for" asc, "shipment_pickup"."time_from" asc"#,
        &[&sid, &provider, &day],
    )
    .await?
    .iter()
    .map(|r| (r.get::<_, Option<String>>(0).unwrap_or_default(), cell(r, 1), cell(r, 2), cell(r, 3)))
    .collect();
    let next_at = |name: &str| match pickups.iter().find(|p| p.0 == name) {
        Some(p) => V::obj().set("date", p.1.clone()).set("timeFrom", p.2.clone()).set("parcels", p.3.clone()).build(),
        None => V::Null,
    };
    let own_pickup = if own_name.is_empty() { wh_name.clone() } else { own_name };
    let mut out: Vec<V> = vec![];
    if !own_pickup.is_empty() {
        out.push(
            V::obj()
                .set("locationId", V::Null)
                .set("pickupName", own_pickup.clone())
                .set("label", if wh_name.is_empty() { own_pickup.clone() } else { wh_name.clone() })
                .set("city", if wh_city.is_empty() { V::Null } else { V::S(wh_city) })
                .set("pincode", if origin.is_empty() { V::Null } else { V::S(origin) })
                .set("isDefault", true)
                .set("nextPickup", next_at(&own_pickup))
                .build(),
        );
    }
    for l in &places {
        let name: String = l.get(1);
        let pickup: Option<Value> = l.get(4);
        let pn = match pickup.as_ref().map(|p| p.get("pickupName")) {
            None | Some(None) => return Err(back("courier pickup without a name")),
            Some(Some(Value::String(s))) => super::input::js_trim(s).to_string(),
            Some(Some(_)) => return Err(back("courier pickup name not text")),
        };
        let pickup_name = if pn.is_empty() { name.clone() } else { pn };
        out.push(
            V::obj()
                .set("locationId", cell(l, 0))
                .set("pickupName", pickup_name.clone())
                .set("label", name)
                .set("city", cell(l, 2))
                .set("pincode", cell(l, 3))
                .set("isDefault", false)
                .set("nextPickup", next_at(&pickup_name))
                .build(),
        );
    }
    Ok(V::A(out))
}

const RECHARGED: &str = r#"("shipment"."billed_charge_paise" is not null and "shipment"."status" <> 'cancelled' and ("shipment"."billed_charge_paise" - "shipment"."booked_charge_paise" >= 100 or "shipment"."charged_weight_grams" - "shipment"."weight_grams" > 50))"#;
const RECHARGE_COLS: &str = r#""shipment"."id" as "id", "shipment"."order_id" as "orderId", "order"."number" as "orderNumber", "shipment"."fulfillment_order_id" as "fulfillmentOrderId", "shipment"."provider" as "provider", "shipment"."waybill" as "waybill", "shipment"."status" as "status", "shipment"."weight_grams" as "weightGrams", "shipment"."charged_weight_grams" as "chargedWeightGrams", "shipment"."booked_charge_paise" as "bookedChargePaise", "shipment"."billed_charge_paise" as "billedChargePaise", "shipment"."billed_at" as "billedAt", "shipment"."billed_zone" as "billedZone", "shipment"."billed_mode" as "billedMode", "shipment"."billed_source" as "billedSource", "shipment"."created_at" as "createdAt""#;

/// `withRecharge`: the row plus `rechargeOf` (extraPaise, weightUpGrams, recharged).
fn with_recharge(row: V) -> (V, i64) {
    let V::O(mut f) = row else { return (row, 0) };
    let g = |f: &Vec<(String, V)>, k: &str| match f.iter().find(|(x, _)| x == k) {
        Some((_, V::I(n))) => Some(*n),
        _ => None,
    };
    let extra = match (g(&f, "billedChargePaise"), g(&f, "bookedChargePaise")) {
        (Some(b), Some(k)) => b - k,
        _ => 0,
    };
    let up = match (g(&f, "chargedWeightGrams"), g(&f, "weightGrams")) {
        (Some(c), Some(w)) if w > 0 => c - w,
        _ => 0,
    };
    super::put(&mut f, "extraPaise", extra.max(0));
    super::put(&mut f, "weightUpGrams", up.max(0));
    super::put(&mut f, "recharged", extra >= 100 || up > 50);
    (V::O(f), extra.max(0))
}

/// Not routed: TS's activity log records a call to it as a change (its name reads like one and it
/// is not in `NOT_A_CHANGE`), and api-rs writes nothing. Ready once TS stops logging it.
#[allow(dead_code)]
/// `shipments.weightDisputes` (`listWeightDisputes`).
pub async fn weight_disputes(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, MAX_SAFE as i64)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let search = i.opt_str("search", 0, 200)?;
    let provider = i.opt_str("provider", 1, 60)?;
    let billed_from = iso_strict(&i, "billedFrom")?;
    let mut s = Sql::default();
    let mut w = vec![RECHARGED.to_string()];
    if let Some(p) = provider {
        w.push(format!(r#""shipment"."provider" = {}"#, s.p(p)));
    }
    if let Some(b) = billed_from {
        w.push(format!(r#""shipment"."billed_at" >= {}"#, s.p(b)));
    }
    if let Some(q) = search.filter(|q| !q.is_empty()) {
        let re = regex::Regex::new(r"^#?(\d{1,9})$").expect("re");
        let number = re.captures(super::input::js_trim(&q)).and_then(|c| c.get(1)).map(|m| m.as_str().parse::<i32>().unwrap_or(0));
        let like = s.p(format!("%{q}%"));
        let mut or = vec![format!(r#""shipment"."waybill" ilike {like}"#), format!(r#""address"."name" ilike {like}"#)];
        if let Some(n) = number {
            or.push(format!(r#""order"."number" = {}"#, s.p(n)));
        }
        w.push(format!("({})", or.join(" or ")));
    }
    let wh = w.join(" and ");
    let joins = r#"from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" left join "address" on "address"."id" = "order"."shipping_address_id""#;
    // rust-api-ok: fixed joins; filters are bound parameters
    let total: i64 = ctx.tx.query_one(&format!("select count(*) {joins} where ({wh})"), &s.refs()).await.map_err(db_err)?.get(0);
    // rust-api-ok: fixed joins; filters are bound parameters
    let extra: i32 = ctx
        // rust-api-ok: fixed joins; filters are bound parameters
        .tx
        // rust-api-ok: fixed joins; filters are bound parameters
        .query_one(&format!(r#"select coalesce(sum(greatest("shipment"."billed_charge_paise" - coalesce("shipment"."booked_charge_paise", "shipment"."billed_charge_paise"), 0)), 0)::int {joins} where ({wh})"#), &s.refs())
        .await
        .map_err(db_err)?
        .get(0);
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let sql = format!(
        // rust-api-ok: TS pages this list with limit/offset; fixed columns, bound filters
        r#"select {RECHARGE_COLS}, coalesce("address"."name", "customer"."name") as "shipToName" {joins} left join "customer" on "customer"."id" = "order"."customer_id" where ({wh}) order by "shipment"."billed_at" desc, "shipment"."created_at" desc limit {lim} offset {off}"#
    );
    // rust-api-ok: fixed columns and joins; filters are bound parameters
    let rows = ctx.tx.query(&sql, &s.refs()).await.map_err(db_err)?;
    Ok(V::obj()
        .set("items", V::A(rows.iter().map(|r| with_recharge(super::kit::obj(r)).0).collect()))
        .set("total", total)
        .set("extraPaise", extra as i64)
        .build())
}

/// Not routed: TS's activity log records a call to it as a change (its name reads like one and it
/// is not in `NOT_A_CHANGE`), and api-rs writes nothing. Ready once TS stops logging it.
#[allow(dead_code)]
/// `shipments.productRecharges` (`productRecharges`): one product's re-charged parcels, 60 days.
pub async fn product_recharges(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let product = uid(&i.uuid("productId")?)?;
    let since = ms(Utc::now()) - Duration::milliseconds(60 * DAY);
    let sql = format!(
        // rust-api-ok: fixed columns with the recharged constant
        r#"select {RECHARGE_COLS} from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" where ({RECHARGED} and "shipment"."created_at" >= $1 and "shipment"."order_id" in (select distinct "order_line"."order_id" from "order_line" inner join "variant" on "variant"."id" = "order_line"."variant_id" where "variant"."product_id" = $2)) order by "shipment"."billed_at" desc limit 20"#
    );
    let rows = query_c(ctx, &sql, &[&since, &product]).await?;
    let mut sum = 0;
    let items: Vec<V> = rows
        .iter()
        .map(|r| {
            let (v, e) = with_recharge(super::kit::obj(r));
            sum += e;
            v
        })
        .collect();
    Ok(V::obj().set("warn", items.len() >= 2).set("items", V::A(items)).set("days", 60).set("extraPaise", sum).build())
}

/// `shipments.listUnpicked` (`listUnpickedForStore`): booked parcels free for a new pickup,
/// less those whose courier already holds a pickup it booked itself.
pub async fn list_unpicked(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let day = super::dashboard::iso_day(Utc::now());
    let rows = super::kit::table_rows(
        ctx,
        &super::tables::SHIPMENT,
        r#"where ("shipment"."store_id" = $1 and "shipment"."status" = 'created' and ("shipment"."pickup_id" is null or ("shipment"."status" = 'created' and "shipment"."pickup_id" in (select "id" from "shipment_pickup" where ("shipment_pickup"."store_id" = $1 and "shipment_pickup"."scheduled_for" < ($2::text)::date)))))"#,
        &[&sid, &day],
    )
    .await?;
    let reg = super::orders_get::Registry(super::kit::installed(ctx).await?);
    Ok(V::A(
        rows.into_iter()
            .filter(|r| {
                let held = !matches!(vget(r, "pickupId"), None | Some(V::Null));
                !(held && vstr(vget(r, "provider")).map(|p| reg.has(p, "pickup_at_booking")).unwrap_or(false))
            })
            .collect(),
    ))
}

// ---------------------------------------------------------------- returns.list

const RETURN_STATUSES: &[&str] = &["requested", "approved", "rejected", "in_transit", "received", "resolved", "cancelled"];
const RETURN_REASONS: &[&str] = &["damaged", "wrong_item", "not_as_described", "quality", "size", "changed_mind", "other"];
const RETURN_RESOLUTIONS: &[&str] = &["refund", "exchange", "store_credit", "reship", "none", "repair", "send_back"];

/// `returns.list` (`listReturns`).
pub async fn returns_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::input::enum_item;
    i.object(false)?;
    let page = i.opt_int("page", 1, MAX_SAFE as i64)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let status = i.opt_arr("status", 0, 7, enum_item(RETURN_STATUSES))?;
    let kind = i.opt_enum("kind", &["return", "rto", "exchange", "warranty"])?;
    let search = i.opt_str("search", 0, 200)?;
    let reasons = i.opt_arr("reasons", 0, 7, enum_item(RETURN_REASONS))?;
    let resolutions = i.opt_arr("resolutions", 0, 7, enum_item(RETURN_RESOLUTIONS))?;
    let from = iso_strict(&i, "requestedFrom")?;
    let to = iso_strict(&i, "requestedTo")?;
    let sid = ctx.scope.member.store_id;
    let mut s = Sql::default();
    let mut w = vec![format!(r#""return_request"."store_id" = {}"#, s.p(sid))];
    if let Some(st) = status.filter(|x| !x.is_empty()) {
        w.push(format!(r#""return_request"."status" in (select unnest({}::text[]))"#, s.p(st)));
    }
    if let Some(k) = kind {
        w.push(format!(r#""return_request"."kind" = {}"#, s.p(k)));
    }
    if let Some(r) = reasons.filter(|x| !x.is_empty()) {
        w.push(format!(r#""return_request"."reason" in (select unnest({}::text[]))"#, s.p(r)));
    }
    if let Some(r) = resolutions.filter(|x| !x.is_empty()) {
        w.push(format!(r#""return_request"."resolution" in (select unnest({}::text[]))"#, s.p(r)));
    }
    if let Some(f) = from {
        w.push(format!(r#""return_request"."requested_at" >= {}"#, s.p(f)));
    }
    if let Some(t) = to {
        w.push(format!(r#""return_request"."requested_at" < {}"#, s.p(t)));
    }
    let q = search.map(|q| {
        let t = super::input::js_trim(&q).to_string();
        if let Some(r) = t.strip_prefix('#') {
            r.to_string()
        } else if t.get(..2).map(|x| x.eq_ignore_ascii_case("r-")).unwrap_or(false) {
            t[2..].to_string()
        } else {
            t
        }
    });
    if let Some(q) = q.filter(|q| !q.is_empty()) {
        let t = super::input::js_trim(&q);
        let n: Option<i32> = if !t.is_empty() && t.chars().all(|c| c.is_ascii_digit()) {
            match t.parse::<i64>() {
                Ok(n) if n <= i32::MAX as i64 => Some(n as i32),
                _ => return Err(back("search number too big")),
            }
        } else {
            let l = t.to_ascii_lowercase();
            if t.is_empty() || t.parse::<f64>().is_ok() || l.starts_with("0x") || l.starts_with("0o") || l.starts_with("0b") || l.contains("infinity") {
                return Err(back("search reads as a JS number"));
            }
            None
        };
        let like = s.p(format!("%{q}%"));
        let mut or = vec![format!(r#""order"."email" ilike {like}"#), format!(r#""customer"."name" ilike {like}"#), format!(r#""address"."name" ilike {like}"#)];
        if let Some(n) = n.filter(|n| *n > 0) {
            let p = s.p(n);
            or.push(format!(r#""order"."number" = {p}"#));
            or.push(format!(r#""return_request"."number" = {p}"#));
        }
        w.push(format!("({})", or.join(" or ")));
    }
    let wh = w.join(" and ");
    let joins = r#"from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" left join "customer" on "customer"."id" = "order"."customer_id" left join "address" on "address"."id" = "order"."shipping_address_id""#;
    // rust-api-ok: fixed joins; filters are bound parameters
    let total: i64 = ctx.tx.query_one(&format!("select count(*) {joins} where ({wh})"), &s.refs()).await.map_err(db_err)?.get(0);
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let sql = format!(
        // rust-api-ok: TS pages this list with limit/offset; fixed columns, bound filters
        r#"select "return_request"."id", "return_request"."number", "return_request"."kind", "return_request"."status", "return_request"."resolution", "return_request"."reason", "return_request"."requested_at", "order"."id", "order"."number", "order"."customer_id", "order"."email", coalesce("customer"."name", "address"."name"), "return_request"."fee_paise", "return_request"."fee_paid_at", "brand_claim"."status", (select coalesce(sum("return_request_line"."quantity"), 0)::int from "return_request_line" where "return_request_line"."return_request_id" = "return_request"."id"), (select coalesce(sum("return_request_line"."quantity" * "order_line"."unit_price_paise"), 0)::int from "return_request_line" join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = "return_request"."id"), (select count(*)::int from "claim_message" where "claim_message"."claim_id" = "return_request"."id" and "claim_message"."author" = 'customer' and "claim_message"."read_by_shop_at" is null) {joins} left join "brand_claim" on "brand_claim"."return_request_id" = "return_request"."id" where ({wh}) order by "return_request"."requested_at" desc limit {lim} offset {off}"#
    );
    // rust-api-ok: fixed columns and joins; filters are bound parameters
    let rows = ctx.tx.query(&sql, &s.refs()).await.map_err(db_err)?;
    // claimRiskFor: claims and returns in the last 12 months of the warranty rows' customers.
    let ids: Vec<Uuid> = rows
        .iter()
        .filter(|r| r.get::<_, String>(2) == "warranty")
        .filter_map(|r| r.get::<_, Option<Uuid>>(9))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let mut risk: HashMap<Uuid, V> = HashMap::new();
    if !ids.is_empty() {
        let now = ms(Utc::now());
        for r in query_c(
            ctx,
            r#"select "order"."customer_id", count(*) filter (where "return_request"."kind" = 'warranty')::int, count(*) filter (where "return_request"."kind" in ('return', 'exchange'))::int from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" where ("return_request"."store_id" = $1 and "order"."customer_id" = any($2) and "return_request"."status" <> 'cancelled' and "return_request"."requested_at" >= $3::timestamptz - make_interval(months => 12)) group by "order"."customer_id""#,
            &[&sid, &ids, &now],
        )
        .await?
        {
            let Some(c) = r.get::<_, Option<Uuid>>(0) else { continue };
            let (claims, returns) = (r.get::<_, i32>(1) as i64, r.get::<_, i32>(2) as i64);
            risk.insert(c, V::obj().set("claims", claims).set("returns", returns).set("risky", claims >= 2 || returns >= 2).build());
        }
    }
    let items: Vec<V> = rows
        .iter()
        .map(|r| {
            let kind: String = r.get(2);
            let status: String = r.get(3);
            let customer: Option<Uuid> = r.get(9);
            let fee: Option<i32> = r.get(12);
            let fee_paid: Option<DateTime<Utc>> = r.get(13);
            let brand: Option<String> = r.get(14);
            let number: i32 = r.get(1);
            let fee_due = fee.unwrap_or(0) > 0 && fee_paid.is_none();
            let waiting = if status == "cancelled" || status == "rejected" {
                V::Null
            } else if status != "requested" && status != "resolved" && fee_due {
                V::S("payment".into())
            } else if status == "received" && brand.as_deref() == Some("waiting") {
                V::S("brand".into())
            } else {
                V::Null
            };
            let rk = if kind == "warranty" { customer.and_then(|c| risk.get(&c).cloned()).unwrap_or(V::Null) } else { V::Null };
            V::obj()
                .set("id", cell(r, 0))
                .set("number", number as i64)
                .set("kind", kind)
                .set("status", status)
                .set("resolution", cell(r, 4))
                .set("reason", cell(r, 5))
                .set("requestedAt", cell(r, 6))
                .set("orderId", cell(r, 7))
                .set("orderNumber", cell(r, 8))
                .set("customerId", cell(r, 9))
                .set("email", cell(r, 10))
                .set("customerName", cell(r, 11))
                .set("items", cell(r, 15))
                .set("valuePaise", cell(r, 16))
                .set("unreadMessages", cell(r, 17))
                .set("risk", rk)
                .set("waitingFor", waiting)
                .set("label", format!("R-{number}"))
                .build()
        })
        .collect();
    Ok(V::obj().set("items", V::A(items)).set("total", total).set("page", page).set("perPage", per).build())
}

// ---------------------------------------------------------------- products.generateHandle

/// `products.generateHandle` (`uniqueHandle`); a title outside ASCII hands back (NFKD).
pub async fn generate_handle(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let title = i.opt_str("title", 1, 200)?.ok_or_else(|| super::bad_input("title"))?;
    let except = match i.opt_uuid("exceptId")? {
        Some(e) => Some(uid(&e)?),
        None => None,
    };
    if !title.is_ascii() {
        return Err(back("title outside ASCII"));
    }
    let mut slug = String::new();
    let mut dash = false;
    for c in title.to_ascii_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if dash && !slug.is_empty() {
                slug.push('-');
            }
            dash = false;
            slug.push(c);
        } else {
            dash = true;
        }
    }
    slug.truncate(200);
    let slug = if slug.is_empty() { "product".to_string() } else { slug };
    let taken: HashSet<String> = query_c(
        ctx,
        r#"select "id", "handle" from "product" where "product"."handle" = $1 OR "product"."handle" LIKE $2"#,
        &[&slug, &format!("{slug}-%")],
    )
    .await?
    .iter()
    .filter(|r| Some(r.get::<_, Uuid>(0)) != except)
    .map(|r| r.get(1))
    .collect();
    if !taken.contains(&slug) {
        return Ok(V::obj().set("handle", slug).build());
    }
    let mut n = 2;
    loop {
        let c = format!("{slug}-{n}");
        if !taken.contains(&c) {
            return Ok(V::obj().set("handle", c).build());
        }
        n += 1;
    }
}

// ================================================================ wave 3: returns.forOrder / returns.get

fn vuuid(v: Option<&V>) -> Option<Uuid> {
    vstr(v).and_then(|s| s.parse().ok())
}

fn vint(v: Option<&V>) -> i64 {
    match v {
        Some(V::I(n)) => *n,
        _ => 0,
    }
}

/// `loadReturnPolicy`.
pub(super) async fn return_policy(ctx: &Ctx<'_>) -> R<Value> {
    let raw: Value = query_opt_c(ctx, r#"select "returns" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get::<_, Option<Value>>(0))
        .unwrap_or(Value::Null);
    parse_or(zprog!("return_policy"), &raw, &json!({})).map_err(|e| back(&format!("return policy: {e}")))
}

pub(super) struct LineView {
    pub(super) id: Uuid,
    pub(super) quantity: i64,
    pub(super) fulfilled: i64,
    pub(super) gift: bool,
    pub(super) v: V,
}

/// `orderLinesWithImages`, every field.
pub(super) async fn line_views(ctx: &Ctx<'_>, order_id: Uuid) -> R<Vec<LineView>> {
    let lines = query_c(
        ctx,
        r#"select "order_line"."id", "order_line"."variant_id", "order_line"."title", "order_line"."variant_title", "order_line"."quantity", "order_line"."fulfilled_quantity", "order_line"."unit_price_paise", "order_line"."gift_card", "variant"."product_id", "media"."url" from "order_line" inner join "variant" on "variant"."id" = "order_line"."variant_id" left join "media" on "media"."id" = "variant"."media_id" where "order_line"."order_id" = $1 order by "order_line"."id" asc"#,
        &[&order_id],
    )
    .await?;
    let products: Vec<Uuid> = lines.iter().map(|r| r.get::<_, Uuid>(8)).collect::<HashSet<_>>().into_iter().collect();
    let images: Vec<(Uuid, String)> = if products.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "product_media"."product_id", "media"."url" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where ("product_media"."product_id" = any($1) and "product_media"."position" = 0)"#,
            &[&products],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect()
    };
    Ok(lines
        .iter()
        .map(|r| {
            let p: Uuid = r.get(8);
            let own: Option<String> = r.get(9);
            let img = own.or_else(|| images.iter().find(|x| x.0 == p).map(|x| x.1.clone()));
            let (quantity, fulfilled) = (r.get::<_, i32>(4) as i64, r.get::<_, i32>(5) as i64);
            let gift: bool = r.get(7);
            LineView {
                id: r.get(0),
                quantity,
                fulfilled,
                gift,
                v: V::obj()
                    .set("id", cell(r, 0))
                    .set("variantId", cell(r, 1))
                    .set("productId", p.to_string())
                    .set("title", r.get::<_, Option<String>>(2).unwrap_or_default())
                    .set("variantTitle", cell(r, 3))
                    .set("quantity", quantity)
                    .set("fulfilledQuantity", fulfilled)
                    .set("unitPricePaise", cell(r, 6))
                    .set("giftCard", gift)
                    .set("imageUrl", V::from(img))
                    .build(),
            }
        })
        .collect())
}

/// `returnsWithLines`: each return with its lines (the order line views) and their value.
async fn returns_with_lines(ctx: &Ctx<'_>, rows: Vec<V>, lines: &[LineView]) -> R<Vec<V>> {
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<Uuid> = rows.iter().filter_map(|r| vuuid(vget(r, "id"))).collect();
    let line_rows = super::kit::table_rows(ctx, &super::tables::RETURN_REQUEST_LINE, r#"where "return_request_line"."return_request_id" = any($1)"#, &[&ids]).await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let rid = vstr(vget(&r, "id")).unwrap_or("").to_string();
            let mut value = 0i64;
            let ls: Vec<V> = line_rows
                .iter()
                .filter(|l| vstr(vget(l, "returnRequestId")) == Some(rid.as_str()))
                .filter_map(|l| {
                    let ol = lines.iter().find(|x| Some(x.id.to_string().as_str()) == vstr(vget(l, "orderLineId")))?;
                    let V::O(mut f) = ol.v.clone() else { return None };
                    let q = vint(vget(l, "quantity"));
                    value += q * vint(vget(&ol.v, "unitPricePaise"));
                    super::put(&mut f, "returnLineId", vget(l, "id").cloned().unwrap_or(V::Null));
                    super::put(&mut f, "returnQuantity", q);
                    super::put(&mut f, "restockedQuantity", vget(l, "restockedQuantity").cloned().unwrap_or(V::Null));
                    Some(V::O(f))
                })
                .collect();
            let number = vint(vget(&r, "number"));
            let V::O(mut f) = r else { return V::Null };
            super::put(&mut f, "label", format!("R-{number}"));
            super::put(&mut f, "lines", V::A(ls));
            super::put(&mut f, "valuePaise", value);
            V::O(f)
        })
        .collect())
}

/// `returns.forOrder` (`orderReturns`): what can still go back and every return so far.
pub async fn returns_for_order(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let order_id = uid(&i.uuid("orderId")?)?;
    let Some(o) = query_opt_c(ctx, r#"select "status", "delivered_at" from "order" where "order"."id" = $1"#, &[&order_id]).await? else {
        return Ok(V::Null);
    };
    let status: String = o.get(0);
    let policy = return_policy(ctx).await?;
    let delivered = delivered_at_for(ctx, order_id, o.get(1)).await?.map(ms);
    let lines = line_views(ctx, order_id).await?;
    let mut returning: HashMap<Uuid, i64> = HashMap::new();
    for r in query_c(
        ctx,
        r#"select "return_request_line"."order_line_id", "return_request_line"."quantity" from "return_request_line" inner join "return_request" on "return_request"."id" = "return_request_line"."return_request_id" where ("return_request"."order_id" = $1 and "return_request"."kind" in ('return', 'exchange', 'warranty') and "return_request"."status" in ('requested', 'approved', 'in_transit', 'received', 'resolved') and ("return_request"."kind" not in ('warranty') or "return_request"."status" not in ('resolved') or "return_request"."resolution" in ('refund', 'store_credit', 'exchange')))"#,
        &[&order_id],
    )
    .await?
    {
        *returning.entry(r.get(0)).or_default() += r.get::<_, i32>(1) as i64;
    }
    // returnEligibility
    let elig_lines: Vec<(Uuid, i64, &str)> = lines
        .iter()
        .map(|l| {
            if l.gift {
                return (l.id, 0, "gift_card");
            }
            let shipped = l.fulfilled.min(l.quantity).max(0);
            if shipped == 0 {
                return (l.id, 0, "not_shipped");
            }
            let left = shipped - returning.get(&l.id).copied().unwrap_or(0);
            if left > 0 { (l.id, left, "ok") } else { (l.id, 0, "already_returning") }
        })
        .collect();
    let window = match policy.get("windowDays").and_then(Value::as_f64) {
        Some(w) if w.fract() == 0.0 => w as i64,
        _ => return Err(back("windowDays")),
    };
    let now = ms(Utc::now());
    let closes = delivered.map(|d| d + Duration::milliseconds(window * DAY));
    let days_left = closes.map(|c| ((c - now).num_milliseconds().div_euclid(DAY)).max(0));
    let enabled = policy.get("enabled").and_then(Value::as_bool).unwrap_or(false);
    let why = if !enabled {
        "disabled"
    } else if status == "cancelled" || status == "draft" {
        "cancelled"
    } else if closes.is_none() {
        "not_delivered"
    } else if closes.map(|c| now > c).unwrap_or(false) {
        "window_closed"
    } else if !elig_lines.iter().any(|l| l.1 > 0) {
        "nothing_left"
    } else {
        "ok"
    };
    let eligibility = V::obj()
        .set("open", why == "ok")
        .set("why", why)
        .set("closesAt", closes)
        .set("daysLeft", days_left)
        .set("lines", V::A(elig_lines.iter().map(|l| V::obj().set("lineId", l.0.to_string()).set("returnable", l.1).set("why", l.2).build()).collect()))
        .build();
    let rows = super::kit::table_rows(ctx, &super::tables::RETURN_REQUEST, r#"where "return_request"."order_id" = $1 order by "return_request"."requested_at" desc"#, &[&order_id]).await?;
    let returns = returns_with_lines(ctx, rows, &lines).await?;
    // newOrdersOf: the exchanges' new orders with their newest live parcel.
    let ids: Vec<Uuid> = returns.iter().filter_map(|r| vuuid(vget(r, "exchangeOrderId"))).collect();
    let mut made: HashMap<Uuid, V> = HashMap::new();
    if !ids.is_empty() {
        let reg = super::orders_get::Registry(super::kit::installed(ctx).await?);
        let parcels: Vec<(Uuid, String, V, Option<Value>)> = query_c(
            ctx,
            r#"select "order_id", "provider", "status", "tracking" from "shipment" where ("shipment"."order_id" = any($1) and "shipment"."status" <> 'cancelled') order by "shipment"."created_at" desc"#,
            &[&ids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), cell(r, 2), r.get(3)))
        .collect();
        for r in query_c(
            ctx,
            r#"select "id", "number", "placed_at", "fulfilled_at" from "order" where ("order"."id" = any($1) and "order"."status" not in ('draft', 'cancelled'))"#,
            &[&ids],
        )
        .await?
        {
            let id: Uuid = r.get(0);
            let parcel = match parcels.iter().find(|p| p.0 == id) {
                Some(p) => V::obj()
                    .set("courier", reg.get(&p.1).map(|(l, _)| l.to_string()).unwrap_or_else(|| p.1.clone()))
                    .set("status", p.2.clone())
                    .set("expectedDate", p.3.as_ref().and_then(|t| t.get("expectedDate")).filter(|v| !v.is_null()).cloned().map(V::J).unwrap_or(V::Null))
                    .build(),
                None => V::Null,
            };
            made.insert(id, V::obj().set("id", id.to_string()).set("number", cell(&r, 1)).set("createdAt", cell(&r, 2)).set("sentAt", cell(&r, 3)).set("parcel", parcel).build());
        }
    }
    let returns: Vec<V> = returns
        .into_iter()
        .map(|r| {
            let n = vuuid(vget(&r, "exchangeOrderId")).and_then(|x| made.get(&x).cloned()).unwrap_or(V::Null);
            let V::O(mut f) = r else { return V::Null };
            super::put(&mut f, "newOrder", n);
            V::O(f)
        })
        .collect();
    Ok(V::obj()
        .set("policy", V::J(policy))
        .set("deliveredAt", delivered)
        .set("eligibility", eligibility)
        .set("lines", V::A(lines.into_iter().map(|l| l.v).collect()))
        .set("returns", V::A(returns))
        .build())
}

/// `refundablePayments`: (id, provider, left) of captured payments, most left first.
async fn refundable_payments(ctx: &Ctx<'_>, order_id: Uuid) -> R<Vec<(Uuid, String, i64)>> {
    let mut out = vec![];
    for p in query_c(
        ctx,
        r#"select "id", "provider", "amount_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."status" in ('captured', 'refunded') and "payment"."refund_needed" = false)"#,
        &[&order_id],
    )
    .await?
    {
        let id: Uuid = p.get(0);
        let done: i64 = query_opt_c(ctx, r#"select coalesce(sum("amount_paise"), 0)::int8 from "refund" where ("refund"."payment_id" = $1 and "refund"."status" <> 'failed')"#, &[&id])
            .await?
            .map(|r| r.get(0))
            .unwrap_or(0);
        let left = p.get::<_, i32>(2) as i64 - done;
        if left > 0 {
            out.push((id, p.get(1), left));
        }
    }
    out.sort_by(|a, b| b.2.cmp(&a.2));
    Ok(out)
}

/// `returns.get` (`returnDetail`). The pickup couriers need each courier built with its
/// decrypted login: a store with an active courier that collects returns hands back to TS.
pub async fn returns_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uid(&i.uuid("id")?)?;
    let sid = ctx.scope.member.store_id;
    let r = super::kit::table_one(ctx, &super::tables::RETURN_REQUEST, r#"where "return_request"."id" = $1"#, &[&id]).await?;
    if matches!(r, V::Null) {
        return Ok(V::Null);
    }
    let order_id = vuuid(vget(&r, "orderId")).ok_or_else(|| back("return order"))?;
    let Some(o) = query_opt_c(
        ctx,
        r#"select "id", "number", "status", "payment_status", "fulfillment_status", "payment_method", "total_paise", "subtotal_paise", "discount_paise", "shipping_paise", "email", "phone", "customer_id", "shipping_address_id" from "order" where "order"."id" = $1"#,
        &[&order_id],
    )
    .await?
    else {
        return Ok(V::Null);
    };
    // pickupCouriers: only safe to answer when no active courier can collect returns.
    let raw: Value = query_opt_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&sid])
        .await?
        .and_then(|r| r.get::<_, Option<Value>>(0))
        .unwrap_or(Value::Null);
    let settings = parse_or(zprog!("shipping_settings"), &raw, &json!({})).map_err(|e| back(&e))?;
    let strs = |k: &str| -> Vec<String> { settings.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default() };
    let inactive = strs("inactive");
    let reg = super::orders_get::Registry(super::kit::installed(ctx).await?);
    if strs("enabled").iter().any(|c| !inactive.contains(c) && reg.has(c, "reverse_pickup")) {
        return Err(back("an active courier collects returns (its login is decrypted in TS)"));
    }
    let lines = line_views(ctx, order_id).await?;
    let mut view = returns_with_lines(ctx, vec![r.clone()], &lines).await?.into_iter().next().unwrap_or(V::Null);
    let customer: Option<Uuid> = o.get(12);
    let customer_name = match customer {
        Some(c) => query_opt_c(ctx, r#"select "name" from "customer" where "customer"."id" = $1"#, &[&c]).await?.map(|r| cell(&r, 0)).unwrap_or(V::Null),
        None => V::Null,
    };
    let address_id = vuuid(vget(&r, "addressId")).or(o.get::<_, Option<Uuid>>(13));
    let address = match address_id {
        Some(a) => query_opt_c(ctx, r#"select "name", "line1", "line2", "city", "state_code", "pincode", "phone" from "address" where "address"."id" = $1"#, &[&a])
            .await?
            .map(|a| {
                V::obj()
                    .set("name", cell(&a, 0))
                    .set("line1", cell(&a, 1))
                    .set("line2", cell(&a, 2))
                    .set("city", cell(&a, 3))
                    .set("stateCode", cell(&a, 4))
                    .set("pincode", cell(&a, 5))
                    .set("phone", cell(&a, 6))
                    .build()
            })
            .unwrap_or(V::Null),
        None => V::Null,
    };
    let exchange = match vuuid(vget(&r, "exchangeOrderId")) {
        Some(x) => super::kit::one(ctx, r#"select "id" as "id", "number" as "number", "draft_number" as "draftNumber", "status" as "status" from "order" where "order"."id" = $1"#, &[&x]).await?,
        None => V::Null,
    };
    let order = V::obj()
        .set("id", cell(&o, 0))
        .set("number", cell(&o, 1))
        .set("status", cell(&o, 2))
        .set("paymentStatus", cell(&o, 3))
        .set("fulfillmentStatus", cell(&o, 4))
        .set("paymentMethod", cell(&o, 5))
        .set("totalPaise", cell(&o, 6))
        .set("subtotalPaise", cell(&o, 7))
        .set("discountPaise", cell(&o, 8))
        .set("shippingPaise", cell(&o, 9))
        .set("email", cell(&o, 10))
        .set("phone", cell(&o, 11))
        .set("customerId", cell(&o, 12))
        .set("customerName", customer_name)
        .set("address", address)
        .build();
    let payments = refundable_payments(ctx, order_id).await?;
    let available: i64 = payments.iter().map(|p| p.2).sum();
    let policy = return_policy(ctx).await?;
    let wishes = super::kit::rows(
        ctx,
        r#"select "return_request_line"."order_line_id" as "orderLineId", "return_request_line"."quantity" as "quantity", "variant"."id" as "variantId", "variant"."title" as "variantTitle", "order_line"."variant_title" as "from", "order_line"."title" as "title" from "return_request_line" inner join "variant" on "variant"."id" = "return_request_line"."exchange_variant_id" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = $1"#,
        &[&id],
    )
    .await?;
    // suggestedRefund (received returns only)
    let (suggested, fee) = if vstr(vget(&r, "status")) == Some("received") {
        let value: i64 = query_c(
            ctx,
            r#"select "return_request_line"."quantity", "order_line"."unit_price_paise" from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = $1"#,
            &[&id],
        )
        .await?
        .iter()
        .map(|l| l.get::<_, i32>(0) as i64 * l.get::<_, i32>(1) as i64)
        .sum();
        let sub = o.get::<_, i32>(7) as f64;
        let disc = o.get::<_, i32>(8) as f64;
        let share = if sub > 0.0 { (sub - disc) / sub } else { 1.0 };
        let goods = (value as f64 * share + 0.5).floor() as i64;
        let mut kind = vstr(vget(&r, "kind")).unwrap_or("").to_string();
        if kind == "rto" {
            let shipped: Vec<(Uuid, i64)> = query_c(ctx, r#"select "id", "fulfilled_quantity" from "order_line" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false)"#, &[&order_id])
                .await?
                .iter()
                .map(|l| (l.get(0), l.get::<_, i32>(1) as i64))
                .collect();
            let mut back_by: HashMap<Uuid, i64> = HashMap::new();
            for b in query_c(ctx, r#"select "order_line_id", "quantity" from "return_request_line" where "return_request_line"."return_request_id" = $1"#, &[&id]).await? {
                back_by.insert(b.get(0), b.get::<_, i32>(1) as i64);
            }
            if !shipped.iter().all(|(l, q)| *q <= 0 || back_by.get(l).copied().unwrap_or(0) >= *q) {
                kind = "return".into();
            }
        }
        if kind == "rto" {
            (V::I(available), 0)
        } else {
            let cod = o.get::<_, Option<String>>(5).as_deref() == Some("cod");
            let rf = policy.get("refundFee");
            let fee = if kind != "return" || goods <= 0 {
                0
            } else {
                let raw = if cod {
                    rf.and_then(|f| f.get("codPaise")).and_then(Value::as_f64).unwrap_or(0.0)
                } else {
                    let pct = rf.and_then(|f| f.get("prepaidPercent")).and_then(Value::as_f64).unwrap_or(0.0);
                    (goods as f64 * pct / 100.0 + 0.5).floor()
                };
                (raw.max(0.0) as i64).min(goods)
            };
            (V::I((goods - fee).min(available).max(0)), fee)
        }
    } else {
        (V::Null, 0)
    };
    let gift = match vuuid(vget(&r, "giftCardId")) {
        Some(g) => super::kit::one(ctx, r#"select "id" as "id", "last_characters" as "lastCharacters" from "gift_card" where "gift_card"."id" = $1"#, &[&g]).await?,
        None => V::Null,
    };
    let rto = match vuuid(vget(&r, "shipmentId")) {
        Some(s) => super::kit::one(ctx, r#"select "waybill" as "waybill", "provider" as "provider" from "shipment" where "shipment"."id" = $1"#, &[&s]).await?,
        None => V::Null,
    };
    if let V::O(f) = &mut view {
        super::put(f, "order", order);
        super::put(f, "exchangeOrder", exchange);
        super::put(f, "refundable", V::A(payments.iter().map(|p| V::obj().set("id", p.0.to_string()).set("provider", p.1.clone()).set("availablePaise", p.2).build()).collect()));
        super::put(f, "refundablePaise", available);
        super::put(f, "suggestedRefundPaise", suggested);
        super::put(f, "refundFeePaise", fee);
        super::put(f, "pickupCouriers", V::A(vec![]));
        super::put(f, "policy", V::J(policy));
        super::put(f, "giftCard", gift);
        super::put(f, "rtoShipment", rto);
        super::put(f, "exchangeWishes", V::A(wishes));
    }
    Ok(view)
}
