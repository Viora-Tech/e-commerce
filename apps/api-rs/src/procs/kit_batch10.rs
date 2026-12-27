//! Kit batch 10 (bulk round, 26 Dec): purchase orders (list and one order, with goods and
//! charges in paise) and the automation run log (`automations.runs.list` / `.get`). Anything
//! whose TS order is not fixed (equal sort keys), a value JS would print or parse differently,
//! or an error TS would throw hands back.
use super::kit::{self, id};
use super::order_where::Sql;
use super::tables::{PURCHASE_ORDER, PURCHASE_ORDER_LINE};
use super::{query_c, In, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

const SAFE: i128 = 9_007_199_254_740_991;

/// `Date#toISOString()`.
fn iso(d: &DateTime<Utc>) -> String {
    d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// `new Date(s)` for a `z.iso.datetime()` value, to the millisecond like JS.
fn iso_instant(s: &str) -> R<DateTime<Utc>> {
    let full = if s.len() == 17 && s.ends_with('Z') { format!("{}:00Z", &s[..16]) } else { s.to_string() };
    let d = DateTime::parse_from_rfc3339(&full).map_err(|_| hand_back("date TS reads differently"))?;
    let ms = d.timestamp_millis();
    DateTime::<Utc>::from_timestamp_millis(ms).ok_or_else(|| hand_back("date out of range"))
}

// ---------------------------------------------------------------- purchase orders

/// `PURCHASE_CURRENCIES` minor digits (2 when unknown).
fn currency_digits(c: &str) -> u32 {
    if c == "JPY" {
        0
    } else {
        2
    }
}

/// `parseFxRate`: millionths of a rupee per unit; None when invalid or zero.
fn parse_fx(text: &str) -> Option<i128> {
    let t = super::input::js_trim(text);
    let (whole, frac) = t.split_once('.').map_or((t, ""), |(a, b)| (a, b));
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || whole.len() > 9 || (t.contains('.') && (!digits(frac) || frac.len() > 6)) {
        return None;
    }
    let micro = whole.parse::<i128>().ok()? * 1_000_000 + format!("{frac:0<6}").parse::<i128>().ok()?;
    (micro > 0).then_some(micro)
}

/// `divRound`: halves away from zero.
pub(super) fn div_round(num: i128, den: i128) -> i128 {
    if num >= 0 {
        (2 * num + den) / (2 * den)
    } else {
        -((-2 * num + den) / (2 * den))
    }
}

/// `convertToPaise`: TS throws on a bad rate (a 500), so that hands back.
pub(super) fn to_paise(amount_minor: i128, currency: &str, fx: &str) -> R<i64> {
    if amount_minor.abs() > SAFE {
        return Err(hand_back("amount past 2^53"));
    }
    if currency == "INR" {
        return Ok(amount_minor as i64);
    }
    let micro = parse_fx(fx).ok_or_else(|| hand_back(format!("invalid exchange rate {fx:?} (TS throws)")))?;
    let den = 10i128.pow(currency_digits(currency)) * 1_000_000;
    let out = div_round(amount_minor * micro * 100, den);
    if out.abs() > SAFE {
        return Err(hand_back("paise past 2^53"));
    }
    Ok(out as i64)
}

/// `chargesByOrder`: each order's own charges in paise, GST included.
async fn charges_by_order(ctx: &Ctx<'_>, ids: &[uuid::Uuid]) -> R<HashMap<String, i64>> {
    let mut out = HashMap::new();
    if ids.is_empty() {
        return Ok(out);
    }
    // rust-api-ok: the page's orders' charges (bounded by the page)
    let rows = query_c(ctx, r#"select "purchase_order_id"::text, "amount_minor", "currency", "fx_rate"::text, "gst_paise" from "purchase_charge" where "purchase_charge"."purchase_order_id" = any($1)"#, &[&ids]).await?;
    for r in &rows {
        let Some(po) = r.get::<_, Option<String>>(0) else { continue };
        let paise = to_paise(r.get::<_, i64>(1) as i128, &r.get::<_, String>(2), &r.get::<_, String>(3))? + r.get::<_, i64>(4);
        *out.entry(po).or_insert(0) += paise;
    }
    Ok(out)
}

struct LineMoney {
    order: String,
    quantity: i64,
    received: i64,
    unit_price: i64,
}

/// `purchaseOrderTotals` over goods in paise.
fn totals(lines: &[&LineMoney], currency: &str, fx: &str, charges: i64) -> R<Vec<(String, V)>> {
    let mut units = 0i64;
    let mut received = 0i64;
    let mut subtotal = 0i64;
    for l in lines {
        units += l.quantity;
        received += l.received.min(l.quantity);
        subtotal += to_paise(l.quantity as i128 * l.unit_price as i128, currency, fx)?;
    }
    Ok(vec![
        ("units".into(), V::I(units)),
        ("receivedUnits".into(), V::I(received)),
        ("subtotalPaise".into(), V::I(subtotal)),
        ("chargesPaise".into(), V::I(charges)),
        ("totalPaise".into(), V::I(subtotal + charges)),
    ])
}

const PO_STATUSES: &[&str] = &["draft", "ordered", "partially_received", "received", "closed", "cancelled"];

/// `purchaseOrderNumberFromSearch`: `12`, `#12`, `PO12`, `#PO12`, `po 12` → 12.
fn po_number(term: &str) -> R<Option<i64>> {
    if term.chars().any(|c| !c.is_ascii() && (c.is_whitespace() || c == '\u{feff}')) {
        return Err(hand_back("non-ASCII space in the search"));
    }
    let re = regex::Regex::new(r"(?i)^#?[\t\n\x0B\x0C\r ]*(?:po)?[\t\n\x0B\x0C\r ]*#?[\t\n\x0B\x0C\r ]*(\d{1,9})$").expect("po number");
    Ok(re.captures(super::input::js_trim(term)).and_then(|c| c[1].parse::<i64>().ok()))
}

/// `purchaseOrders.list` (`listPurchaseOrders`): a page, newest number first, with totals.
pub async fn purchase_orders_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let mut statuses_all = vec!["all"];
    statuses_all.extend_from_slice(PO_STATUSES);
    let status = i.opt_enum("status", &statuses_all)?;
    let search = i.opt_str("search", 0, 200)?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let statuses = i.opt_arr("statuses", 0, 6, super::input::enum_item(PO_STATUSES))?;
    let suppliers = i.opt_arr("supplierIds", 0, 50, super::input::uuid_item)?;
    let locations = i.opt_arr("locationIds", 0, 50, super::input::uuid_item)?;
    let dates = [("expectedFrom", "expected_at", ">="), ("expectedTo", "expected_at", "<"), ("createdFrom", "created_at", ">="), ("createdTo", "created_at", "<")];
    let mut date_vals = Vec::new();
    for (k, col, op) in dates {
        if let Some(d) = i.opt_iso(k)? {
            date_vals.push((col, op, d));
        }
    }
    let mut s = Sql::default();
    let mut w: Vec<String> = Vec::new();
    if let Some(st) = status.filter(|x| x != "all") {
        w.push(format!(r#""purchase_order"."status" = {}"#, s.p(st)));
    }
    // `q.search?.trim()`: an empty search is no search.
    if let Some(term) = search.filter(|t| !t.is_empty()) {
        let num = po_number(&term)?;
        let like = format!("%{term}%");
        let (a, b) = (s.p(like.clone()), s.p(like));
        match num {
            Some(n) => {
                let c = s.p(n as i32);
                w.push(format!(r#"("purchase_order"."supplier_name" ilike {a} or "purchase_order"."name" ilike {b} or "purchase_order"."number" = {c})"#));
            }
            None => w.push(format!(r#"("purchase_order"."supplier_name" ilike {a} or "purchase_order"."name" ilike {b})"#)),
        }
    }
    let uuids = |xs: Vec<String>| xs.iter().filter_map(|x| uuid::Uuid::parse_str(x).ok()).collect::<Vec<_>>();
    if let Some(xs) = statuses.filter(|x| !x.is_empty()) {
        w.push(format!(r#""purchase_order"."status" = any({})"#, s.p(xs)));
    }
    if let Some(xs) = suppliers.filter(|x| !x.is_empty()) {
        w.push(format!(r#""purchase_order"."supplier_id" = any({})"#, s.p(uuids(xs))));
    }
    if let Some(xs) = locations.filter(|x| !x.is_empty()) {
        w.push(format!(r#""purchase_order"."location_id" = any({})"#, s.p(uuids(xs))));
    }
    for (col, op, d) in date_vals {
        let p = s.p(iso_instant(&d)?);
        w.push(format!(r#""purchase_order"."{col}" {op} {p}"#));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let n = s.params.len();
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    let refs = s.refs();
    // rust-api-ok: fixed fragments with placeholders; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"select "purchase_order"."id" as "id", "purchase_order"."number" as "number", "purchase_order"."name" as "name", "purchase_order"."supplier_name" as "supplierName", "purchase_order"."status" as "status", "location"."name" as "locationName", "purchase_order"."expected_at" as "expectedAt", "purchase_order"."currency" as "currency", "purchase_order"."fx_rate"::text as "fxRate", "purchase_order"."inbound_shipment_id" as "inboundShipmentId", "inbound_shipment"."number" as "inboundShipmentNumber", "inbound_shipment"."reference" as "inboundShipmentReference", "purchase_order"."created_at" as "createdAt" from "purchase_order" inner join "location" on "location"."id" = "purchase_order"."location_id" left join "inbound_shipment" on "inbound_shipment"."id" = "purchase_order"."inbound_shipment_id"{wh} order by "purchase_order"."number" desc limit {lim} offset {off}"#), &refs).await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total: i64 = query_c(ctx, &format!(r#"select count(*) from "purchase_order"{wh}"#), &refs[..n]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get::<_, uuid::Uuid>(0)).collect();
    let lines = if ids.is_empty() {
        vec![]
    } else {
        // rust-api-ok: the page's orders' lines (bounded by the page)
        query_c(ctx, r#"select "purchase_order_id"::text, "quantity"::int8, "received"::int8, "unit_price_minor"::int8 from "purchase_order_line" where "purchase_order_line"."purchase_order_id" = any($1)"#, &[&ids]).await?
    };
    let lines: Vec<LineMoney> = lines.iter().map(|l| LineMoney { order: l.get(0), quantity: l.get(1), received: l.get(2), unit_price: l.get(3) }).collect();
    let charges = charges_by_order(ctx, &ids).await?;
    let mut out = Vec::new();
    for r in &rows {
        let oid = r.get::<_, uuid::Uuid>(0).to_string();
        let mine: Vec<&LineMoney> = lines.iter().filter(|l| l.order == oid).collect();
        let V::O(mut f) = kit::obj(r) else { return Err(hand_back("row")) };
        let t = totals(&mine, &r.get::<_, String>(7), &r.get::<_, String>(8), charges.get(&oid).copied().unwrap_or(0))?;
        for (k, v) in t {
            super::put(&mut f, &k, v);
        }
        out.push(V::O(f));
    }
    Ok(V::obj().set("rows", V::A(out)).set("total", total).build())
}

/// `lineDetails`: product, variant, SKU, cover picture, weight and serial tracking per variant.
pub(super) async fn line_details(ctx: &Ctx<'_>, variants: &[uuid::Uuid]) -> R<HashMap<String, Vec<(String, V)>>> {
    let mut out = HashMap::new();
    if variants.is_empty() {
        return Ok(out);
    }
    // rust-api-ok: one order's variants (bounded by its lines)
    let rows = query_c(ctx, r#"select "variant"."id"::text, "product"."id" as "productId", "product"."title" as "productTitle", "variant"."title" as "variantTitle", "variant"."sku" as "sku", "variant"."weight_grams" as "weightGrams", ("product"."track_serials" and not exists (select 1 from variant_component c where c.variant_id = "variant"."id")) as "trackSerials" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" = any($1)"#, &[&variants]).await?;
    let products: Vec<uuid::Uuid> = {
        let mut seen = Vec::new();
        for r in &rows {
            let p: uuid::Uuid = r.get(1);
            if !seen.contains(&p) {
                seen.push(p);
            }
        }
        seen
    };
    // rust-api-ok: the covers of one order's products
    let covers = query_c(ctx, r#"select "product_media"."product_id"::text, "media"."url" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where ("product_media"."product_id" = any($1) and "product_media"."position" = 0)"#, &[&products]).await?;
    let mut cover: HashMap<String, Option<String>> = HashMap::new();
    for c in &covers {
        if cover.insert(c.get(0), c.get(1)).is_some() {
            return Err(hand_back("two covers at position 0 (TS keeps whichever comes last)"));
        }
    }
    for r in &rows {
        let pid = r.get::<_, uuid::Uuid>(1).to_string();
        let img = cover.get(&pid).cloned().flatten().map(V::S).unwrap_or(V::Null);
        out.insert(
            r.get::<_, String>(0),
            vec![
                ("productId".into(), V::S(pid)),
                ("productTitle".into(), super::cell(r, 2)),
                ("variantTitle".into(), super::cell(r, 3)),
                ("sku".into(), super::cell(r, 4)),
                ("imageUrl".into(), img),
                ("weightGrams".into(), super::cell(r, 5)),
                ("trackSerials".into(), super::cell(r, 6)),
            ],
        );
    }
    Ok(out)
}

/// `purchaseOrders.get` (`getPurchaseOrder`): the order, its supplier and shipment, lines with
/// product details, and totals; NOT_FOUND when there is none.
pub async fn purchase_order_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let oid = id(&i.uuid("id")?)?;
    // rust-api-ok: one order by id (generated column list)
    let po = query_c(ctx, &format!(r#"{} where "purchase_order"."id" = $1"#, PURCHASE_ORDER.select()), &[&oid]).await?;
    let Some(po) = po.first() else { return Err(kit::not_found("This purchase order was not found")) };
    let mut f = PURCHASE_ORDER.fields(po);
    let col = |k: &str| PURCHASE_ORDER.cols.iter().position(|(n, _)| *n == k).unwrap_or(0);
    let currency: String = po.get(col("currency"));
    let fx: String = po.get(col("fxRate"));
    let supplier_id: Option<uuid::Uuid> = po.get(col("supplierId"));
    let shipment_id: Option<uuid::Uuid> = po.get(col("inboundShipmentId"));
    // rust-api-ok: one order's lines (generated column list)
    let lines = query_c(ctx, &format!(r#"{} where "purchase_order_line"."purchase_order_id" = $1 order by "purchase_order_line"."id" asc"#, PURCHASE_ORDER_LINE.select()), &[&oid]).await?;
    let lcol = |k: &str| PURCHASE_ORDER_LINE.cols.iter().position(|(n, _)| *n == k).unwrap_or(0);
    let variants: Vec<uuid::Uuid> = lines.iter().map(|l| l.get::<_, uuid::Uuid>(lcol("variantId"))).collect();
    let details = line_details(ctx, &variants).await?;
    let supplier = match supplier_id {
        // rust-api-ok: one supplier by id
        Some(s) => kit::rows(ctx, r#"select "id" as "id", "name" as "name", "currency" as "currency" from "supplier" where "supplier"."id" = $1"#, &[&s]).await?.into_iter().next().unwrap_or(V::Null),
        None => V::Null,
    };
    let shipment = match shipment_id {
        // rust-api-ok: one shipment by id
        Some(s) => kit::rows(ctx, r#"select "id" as "id", "number" as "number", "reference" as "reference" from "inbound_shipment" where "inbound_shipment"."id" = $1"#, &[&s]).await?.into_iter().next().unwrap_or(V::Null),
        None => V::Null,
    };
    let charges = charges_by_order(ctx, &[oid]).await?;
    let money: Vec<LineMoney> = lines
        .iter()
        .map(|l| LineMoney { order: String::new(), quantity: l.get::<_, i32>(lcol("quantity")) as i64, received: l.get::<_, i32>(lcol("received")) as i64, unit_price: l.get::<_, i32>(lcol("unitPriceMinor")) as i64 })
        .collect();
    let mut line_out = Vec::new();
    for l in &lines {
        let mut lf = PURCHASE_ORDER_LINE.fields(l);
        let vid = l.get::<_, uuid::Uuid>(lcol("variantId")).to_string();
        let d = details.get(&vid);
        let pick = |k: &str, dflt: V| d.and_then(|xs| xs.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone())).unwrap_or(dflt);
        super::put(&mut lf, "productId", pick("productId", V::Null));
        super::put(&mut lf, "productTitle", pick("productTitle", V::S(String::new())));
        super::put(&mut lf, "variantTitle", pick("variantTitle", V::S(String::new())));
        super::put(&mut lf, "sku", pick("sku", V::Null));
        super::put(&mut lf, "imageUrl", pick("imageUrl", V::Null));
        super::put(&mut lf, "weightGrams", pick("weightGrams", V::Null));
        // `?? false`: a null trackSerials also reads false.
        let ts = match pick("trackSerials", V::Bool(false)) {
            V::Null => V::Bool(false),
            v => v,
        };
        super::put(&mut lf, "trackSerials", ts);
        line_out.push(V::O(lf));
    }
    let refs: Vec<&LineMoney> = money.iter().collect();
    let t = totals(&refs, &currency, &fx, charges.get(&oid.to_string()).copied().unwrap_or(0))?;
    super::put(&mut f, "supplier", supplier);
    super::put(&mut f, "shipment", shipment);
    super::put(&mut f, "lines", V::A(line_out));
    super::put(&mut f, "totals", V::O(t));
    Ok(V::O(f))
}

// ---------------------------------------------------------------- automation runs

const RUN_STATUSES: &[&str] = &["queued", "running", "waiting", "awaiting_approval", "completed", "failed", "cancelled", "skipped", "converted", "stopped"];

/// The joined run columns `toSummary` reads (`joinedRuns`), ISO strings already.
const RUN_COLS: &str = r#"r."id"::text, r."workflow_id"::text, w."name", v."number"::int8, r."status", r."trigger_type", r."subject_type", r."subject_id"::text, r."is_test", r."requested_by" is not null, r."stop_reason", r."error", to_char(r."started_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(r."finished_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(r."next_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), r."version_id"::text, r."started_at"::text"#;
const RUN_FROM: &str = r#" from "automation_run" r inner join "automation_workflow" w on w."id" = r."workflow_id" inner join "automation_version" v on v."id" = r."version_id""#;

/// `subjectLabels`: "#1042", "Asha Rao", "Cotton kurta" per subject id.
pub(super) async fn subject_labels(ctx: &Ctx<'_>, runs: &[tokio_postgres::Row]) -> R<HashMap<String, String>> {
    let ids = |t: &str| -> Vec<uuid::Uuid> {
        let mut out: Vec<uuid::Uuid> = Vec::new();
        for r in runs {
            if r.get::<_, String>(6) == t {
                if let Some(s) = r.get::<_, Option<String>>(7).and_then(|s| uuid::Uuid::parse_str(&s).ok()) {
                    if !out.contains(&s) {
                        out.push(s);
                    }
                }
            }
        }
        out
    };
    let mut labels = HashMap::new();
    let (o, c, p) = (ids("order"), ids("customer"), ids("product"));
    if !o.is_empty() {
        // rust-api-ok: one page's subjects
        for r in query_c(ctx, r#"select "id"::text, '#' || "number"::text from "order" where "order"."id" = any($1)"#, &[&o]).await? {
            labels.insert(r.get::<_, String>(0), r.get::<_, String>(1));
        }
    }
    if !c.is_empty() {
        // rust-api-ok: one page's subjects
        for r in query_c(ctx, r#"select "id"::text, "name", "email" from "customer" where "customer"."id" = any($1)"#, &[&c]).await? {
            let name: Option<String> = r.get(1);
            let email: Option<String> = r.get(2);
            let label = name.filter(|x| !x.is_empty()).or(email.filter(|x| !x.is_empty())).unwrap_or_else(|| "Customer".into());
            labels.insert(r.get::<_, String>(0), label);
        }
    }
    if !p.is_empty() {
        // rust-api-ok: one page's subjects
        for r in query_c(ctx, r#"select "id"::text, "title" from "product" where "product"."id" = any($1)"#, &[&p]).await? {
            labels.insert(r.get::<_, String>(0), r.get::<_, String>(1));
        }
    }
    Ok(labels)
}

/// `toSummary`.
fn run_summary(r: &tokio_postgres::Row, labels: &HashMap<String, String>) -> Vec<(String, V)> {
    let subject_id: Option<String> = r.get(7);
    let label = match &subject_id {
        Some(s) if !s.is_empty() => labels.get(s).cloned().unwrap_or_else(|| "Deleted record".into()),
        _ => String::new(),
    };
    let status: String = r.get(4);
    let next = if status == "waiting" { super::cell(r, 14) } else { V::Null };
    vec![
        ("id".into(), super::cell(r, 0)),
        ("workflowId".into(), super::cell(r, 1)),
        ("workflowName".into(), super::cell(r, 2)),
        ("versionNumber".into(), super::cell(r, 3)),
        ("status".into(), V::S(status)),
        ("triggerType".into(), super::cell(r, 5)),
        ("subject".into(), V::obj().set("type", super::cell(r, 6)).set("id", subject_id.map(V::S).unwrap_or(V::Null)).set("label", label).build()),
        ("isTest".into(), super::cell(r, 8)),
        ("manual".into(), super::cell(r, 9)),
        ("stopReason".into(), super::cell(r, 10)),
        ("error".into(), super::cell(r, 11)),
        ("startedAt".into(), super::cell(r, 12)),
        ("finishedAt".into(), super::cell(r, 13)),
        ("nextAt".into(), next),
    ]
}

/// `automations.runs.list` (`listRuns`): runs newest first; the cursor is `startedAt|id`.
pub async fn automation_runs_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let workflow = i.opt_uuid("workflowId")?;
    let status = i.opt_enum("status", RUN_STATUSES)?;
    let record = match i.raw().get("record") {
        None => None,
        Some(Value::Object(_)) => {
            let ri = In::new(i.raw()["record"].clone());
            let t = ri.opt_str("type", 1, 60)?.ok_or_else(|| super::bad_input("record.type"))?;
            Some((t, ri.uuid("id")?))
        }
        Some(_) => return Err(super::bad_input("record")),
    };
    let cursor = i.opt_raw_str("cursor", 200)?;
    let limit = i.opt_int("limit", 1, 100)?.unwrap_or(50);
    let mut s = Sql::default();
    let mut w: Vec<String> = Vec::new();
    if let Some(wf) = workflow {
        w.push(format!(r#"r."workflow_id" = {}"#, s.p(id(&wf)?)));
    }
    if let Some(st) = status {
        w.push(format!(r#"r."status" = {}"#, s.p(st)));
    }
    if let Some((t, rid)) = record {
        let (a, b) = (s.p(t), s.p(id(&rid)?));
        w.push(format!(r#"r."id" in (select "run_id" from "automation_run_record" where ("automation_run_record"."record_type" = {a} and "automation_run_record"."record_id" = {b}))"#));
    }
    if let Some(c) = cursor {
        let mut parts = c.split('|');
        let at = parts.next().unwrap_or("");
        let cid = parts.next().unwrap_or("");
        if !at.is_empty() && !cid.is_empty() {
            let strict = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$").expect("cursor date");
            if !strict.is_match(at) || super::input::uuid_item(&Value::String(cid.to_string())).is_none() {
                return Err(hand_back("cursor JS would read differently (or throw)"));
            }
            let d = iso_instant(at)?;
            if iso(&d) != at {
                return Err(hand_back("cursor date JS would roll over"));
            }
            let (a, b) = (s.p(d), s.p(id(cid)?));
            w.push(format!(r#"(r."started_at", r."id") < ({a}, {b})"#));
        }
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let lim = s.p(limit + 1);
    let refs = s.refs();
    // rust-api-ok: fixed fragments with placeholders; one page (limit <= 100)
    let rows = query_c(ctx, &format!(r#"select {RUN_COLS}{RUN_FROM}{wh} order by r."started_at" desc, r."id" desc limit {lim}"#), &refs).await?;
    let page = &rows[..rows.len().min(limit as usize)];
    let labels = subject_labels(ctx, page).await?;
    let next = if rows.len() > limit as usize {
        page.last().map(|l| V::S(format!("{}|{}", l.get::<_, String>(12), l.get::<_, String>(0)))).unwrap_or(V::Null)
    } else {
        V::Null
    };
    Ok(V::obj().set("runs", V::A(page.iter().map(|r| V::O(run_summary(r, &labels))).collect())).set("nextCursor", next).build())
}

/// Any object key JS would list first (a canonical array index), anywhere inside.
fn index_keys_inside(v: &Value) -> bool {
    match v {
        Value::Object(m) => m.iter().any(|(k, x)| super::kit_batch5::js_index_key(k) || index_keys_inside(x)),
        Value::Array(a) => a.iter().any(index_keys_inside),
        _ => false,
    }
}

/// `automations.runs.get` (`getRun`): the run, the definition it ran on, its steps (input and
/// output only for members who read customers), path and what can be done next; null when none.
pub async fn automation_run_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let rid = id(&i.uuid("id")?)?;
    // rust-api-ok: one run by id
    let rows = query_c(ctx, &format!(r#"select {RUN_COLS}{RUN_FROM} where r."id" = $1"#), &[&rid]).await?;
    let Some(j) = rows.first() else { return Ok(V::Null) };
    let version_id = id(&j.get::<_, String>(15))?;
    // rust-api-ok: one version by id
    let def_rows = query_c(ctx, r#"select "definition" from "automation_version" where "automation_version"."id" = $1"#, &[&version_id]).await?;
    let raw: Value = def_rows.first().and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let parsed = super::zparse::safe_parse(crate::zprog!("workflow_def"), &raw).map_err(hand_back)?;
    let trigger: String = j.get(5);
    let definition = parsed.unwrap_or_else(|| json!({ "schemaVersion": 1, "trigger": { "type": trigger, "config": {} }, "start": null, "nodes": {}, "settings": {} }));
    if index_keys_inside(&definition) {
        return Err(hand_back("definition keys JS would reorder"));
    }
    // rust-api-ok: one run's steps
    let steps = query_c(ctx, r#"select "id"::text, "node_id", "iteration", "kind", "action_id", "status", "attempt", "input", "output", "summary", "error", to_char("started_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char("finished_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char("approval_expires_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), "decided_by", to_char("decided_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), "started_at"::text from "automation_step_run" where "automation_step_run"."run_id" = $1 order by "automation_step_run"."started_at" asc"#, &[&rid]).await?;
    super::kit_batch8::ties(&steps, 16, "steps")?;
    let show = ctx.scope.can("customers.read");
    let mut step_out = Vec::new();
    let mut path = Vec::new();
    for s in &steps {
        let data = |k: usize| -> R<V> {
            if !show {
                return Ok(V::Null);
            }
            match s.get::<_, Option<Value>>(k) {
                Some(v) if index_keys_inside(&v) => Err(hand_back("step data keys JS would reorder")),
                Some(v) => Ok(V::J(v)),
                None => Ok(V::Null),
            }
        };
        let approval = if s.get::<_, Option<String>>(13).is_some() || s.get::<_, Option<String>>(15).is_some() {
            V::obj().set("expiresAt", super::cell(s, 13)).set("decidedBy", super::cell(s, 14)).set("decidedAt", super::cell(s, 15)).build()
        } else {
            V::Null
        };
        path.push(super::cell(s, 1));
        step_out.push(
            V::obj()
                .set("id", super::cell(s, 0))
                .set("nodeId", super::cell(s, 1))
                .set("iteration", super::cell(s, 2))
                .set("kind", super::cell(s, 3))
                .set("actionId", super::cell(s, 4))
                .set("status", super::cell(s, 5))
                .set("attempt", super::cell(s, 6))
                .set("input", data(7)?)
                .set("output", data(8)?)
                .set("summary", super::cell(s, 9))
                .set("error", super::cell(s, 10))
                .set("startedAt", super::cell(s, 11))
                .set("finishedAt", super::cell(s, 12))
                .set("approval", approval)
                .build(),
        );
    }
    let labels = subject_labels(ctx, &rows).await?;
    let status: String = j.get(4);
    let mut f = run_summary(j, &labels);
    f.push(("definition".into(), V::J(definition)));
    f.push(("steps".into(), V::A(step_out)));
    f.push(("path".into(), V::A(path)));
    f.push(("canRetry".into(), V::Bool(status == "failed")));
    f.push(("canCancel".into(), V::Bool(["queued", "running", "waiting", "awaiting_approval"].contains(&status.as_str()))));
    Ok(V::O(f))
}
