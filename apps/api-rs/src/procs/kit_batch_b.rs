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
fn zone_offset(tz: &str) -> Option<i64> {
    match tz {
        "" | "Asia/Kolkata" | "Asia/Calcutta" => Some(330),
        "UTC" | "Etc/UTC" => Some(0),
        _ => None,
    }
}

/// JS Date precision.
fn ms(d: DateTime<Utc>) -> DateTime<Utc> {
    Utc.timestamp_millis_opt(d.timestamp_millis()).single().unwrap_or(d)
}

fn local_day(at: DateTime<Utc>, off: i64) -> NaiveDate {
    (ms(at) + Duration::minutes(off)).date_naive()
}

/// `warrantyEndsAt`: the end of the day `term` after the start day, in the shop's zone.
fn warranty_ends(start: DateTime<Utc>, length: i64, unit: &str, off: i64) -> Option<DateTime<Utc>> {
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
async fn first_order_of(ctx: &Ctx<'_>, order_id: Uuid) -> R<Uuid> {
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
async fn delivered_at_for(ctx: &Ctx<'_>, id: Uuid, delivered: Option<DateTime<Utc>>) -> R<Option<DateTime<Utc>>> {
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
    let mut ls: Vec<(Uuid, Uuid, i64)> = vec![];
    for l in &lines {
        let v: Option<Uuid> = l.get(1);
        let Some(v) = v else { return Err(back("order line without variant")) };
        ls.push((l.get(0), v, l.get::<_, i32>(3) as i64));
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
    let tracks: HashSet<Uuid> = if wanted.is_empty() {
        HashSet::new()
    } else {
        query_c(
            ctx,
            r#"select "variant"."id" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = any($1) and "variant"."store_id" = $2) and "product"."track_serials""#,
            &[&wanted, &sid],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect()
    };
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
            let (line, _, packed) = ls[i.0];
            Item {
                line_id: line,
                variant_id: i.1,
                per_unit: i.2,
                packed,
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
