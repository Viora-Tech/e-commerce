//! Apps wave "apps rest" (unswept, 26 Dec): the affiliate bank file and TDS report (PAN and bank
//! details decrypted under `SETTINGS_SECRET`, only into the answer, never a log), review requests
//! (`reviews.ask`, `askPastOrders`, `pastOrdersPreview`: rows planned, the worker sends them),
//! review QR links (signed request links on the storefront origin), the Reviews theme widgets,
//! Quantity breaks A/B results, Back in stock's restock tags, the theme's menu placements,
//! variants' extra fields and the bulk editor's sheet. (The search writes went to
//! `notify_search.rs` in a parallel wave.)
//!
//! Several of these are reads TS's activity log treats as changes (`isReadPath` is false), so they
//! write the `store_activity` row too, as TS does: `reviews.qrLinks`, `reviews.widgets`,
//! `reviews.pastOrdersPreview`, `quantityBreaks.testResults`, `navigation.themePlacements`,
//! `metaobjects.variantMetafields` (#1918), `products.bulkEditSheet`, `affiliates.payouts.tdsReport`.
//! `affiliates.payouts.exportCsv` is a read in TS's list: no row.
use super::kit_writes_a::{back, is_uuid, now, parse_in, s_at};
use super::kit_writes_apps4::js_slice;
use super::kit_writes_apps8::rupees;
use super::writes::{record_change, NEW_ID_SQL};
use super::zparse::parse_or;
use super::{query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use uuid::Uuid;

type Dt = DateTime<Utc>;
const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 86_400_000;

fn bad(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn precondition(msg: &str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

fn iso(at: Dt) -> String {
    at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn js_ws(c: char) -> bool {
    super::ai_client::is_js_ws(c)
}

/// `s.replace(/\s+/g, ' ')` with JS's `\s`.
fn fold_ws(s: &str) -> String {
    let mut out = String::new();
    let mut in_ws = false;
    for c in s.chars() {
        if js_ws(c) {
            if !in_ws {
                out.push(' ');
            }
            in_ws = true;
        } else {
            out.push(c);
            in_ws = false;
        }
    }
    out
}

/// `n` fresh uuid v7 ids in ascending order (TS's `newId()` is monotonic, so rows of one insert
/// sort by id in the order they were listed).
pub(super) async fn ordered_ids(ctx: &Ctx<'_>, n: usize) -> R<Vec<Uuid>> {
    if n == 0 {
        return Ok(Vec::new());
    }
    let n = n as i32;
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let rows = query_c(ctx, &format!("select {NEW_ID_SQL} from generate_series(1, $1::int)"), &[&n]).await?;
    let mut ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    ids.sort();
    Ok(ids)
}

fn uuid_list(v: &Value, k: &str) -> R<Vec<Uuid>> {
    let Some(a) = v.get(k).and_then(Value::as_array) else { return Ok(Vec::new()) };
    a.iter()
        .map(|x| match x.as_str() {
            Some(s) if is_uuid(s) => s.parse().map_err(|_| back("input: uuid")),
            _ => Err(back(format!("input: {k} not uuids"))),
        })
        .collect()
}

fn dedupe<T: PartialEq + Clone>(xs: &[T]) -> Vec<T> {
    let mut out: Vec<T> = Vec::new();
    for x in xs {
        if !out.contains(x) {
            out.push(x.clone());
        }
    }
    out
}

/// A JS number as JSON prints it; tiny fractions JS writes without an exponent hand back.
fn js_num(f: f64) -> R<V> {
    if f != 0.0 && f.abs() < 1e-6 {
        return Err(back("a tiny fraction (JS number text)"));
    }
    Ok(V::F(f))
}

// ---- affiliates: the bank file and the TDS report --------------------------------------------

/// `readPayoutDetails`: the decrypted, parsed payout details, or None where TS gets null.
struct Payout {
    method: String,
    account_name: String,
    account_number: String,
    ifsc: String,
    upi_id: String,
    pan: Option<String>,
    gstin: Option<String>,
}

fn re(p: &str) -> regex::Regex {
    regex::Regex::new(p).expect("regex")
}

/// One `.trim()` (and `.toUpperCase()`) string field; Err(None) is a Zod refusal (TS: null).
fn detail_str(o: &Map<String, Value>, k: &str, upper: bool) -> Result<Option<String>, Option<Out>> {
    match o.get(k) {
        None => Ok(None),
        Some(Value::String(s)) => {
            if !s.is_ascii() {
                return Err(Some(back("payout details with non-ASCII text (JS case and length rules)")));
            }
            let t = super::ai_client::js_trim(s);
            Ok(Some(if upper { t.to_ascii_uppercase() } else { t.to_string() }))
        }
        Some(_) => Err(None),
    }
}

fn read_payout(blob: Option<&str>, ctx: &Ctx<'_>) -> R<Option<Payout>> {
    let Some(blob) = blob else { return Ok(None) };
    // Never put the blob or what it says into an error: the reason names the rule only.
    let plain = match crate::crypto::decrypt_secret(blob, ctx.keys) {
        Ok(Some(p)) => p,
        Ok(None) => return Ok(None),
        Err(_) => return Err(back("payout details: secret shape")),
    };
    let Ok(Value::Object(o)) = serde_json::from_str::<Value>(&plain) else { return Ok(None) };
    let got = |k: &str, upper: bool| detail_str(&o, k, upper);
    let parsed: Result<Payout, Option<Out>> = (|| {
        let method = match o.get("method").and_then(Value::as_str) {
            Some(m @ ("upi" | "bank")) => m.to_string(),
            _ => return Err(None),
        };
        let pan = got("pan", true)?;
        if let Some(p) = &pan {
            if !re(r"^[A-Z]{5}\d{4}[A-Z]$").is_match(p) {
                return Err(None);
            }
        }
        let gstin = got("gstin", true)?;
        if let Some(g) = &gstin {
            if super::edits::validate_gstin(g).is_err() {
                return Err(None);
            }
        }
        let mut d = Payout { method: method.clone(), account_name: String::new(), account_number: String::new(), ifsc: String::new(), upi_id: String::new(), pan, gstin };
        if method == "upi" {
            let upi = got("upiId", false)?.ok_or(None)?;
            if upi.len() > 100 || !re(r"^[\w.-]{2,64}@[a-zA-Z][a-zA-Z0-9.-]{1,40}$").is_match(&upi) {
                return Err(None);
            }
            d.upi_id = upi;
        } else {
            let name = got("accountName", false)?.ok_or(None)?;
            if name.len() < 2 || name.len() > 100 {
                return Err(None);
            }
            let number = got("accountNumber", false)?.ok_or(None)?;
            if !re(r"^\d{9,18}$").is_match(&number) {
                return Err(None);
            }
            let ifsc = got("ifsc", true)?.ok_or(None)?;
            if !re(r"^[A-Z]{4}0[A-Z0-9]{6}$").is_match(&ifsc) {
                return Err(None);
            }
            d.account_name = name;
            d.account_number = number;
            d.ifsc = ifsc;
        }
        Ok(d)
    })();
    match parsed {
        Ok(d) => Ok(Some(d)),
        Err(None) => Ok(None),
        Err(Some(out)) => Err(out),
    }
}

/// The payouts module's `csvCell`: formula starts get a quote mark, every cell is quoted.
fn csv_q(s: &str) -> String {
    let safe = if s.starts_with(['=', '+', '-', '@']) { format!("'{s}") } else { s.to_string() };
    format!("\"{}\"", safe.replace('"', "\"\""))
}

fn need_secret(ctx: &Ctx<'_>) -> R<()> {
    if ctx.keys.current.is_none() {
        return Err(back("no SETTINGS_SECRET (TS throws)"));
    }
    Ok(())
}

/// `affiliates.payouts.exportCsv` (`payoutsCsv`): pending payouts (or the ones asked for) as the
/// bank bulk-upload file, details decrypted into the file only.
pub async fn aff_export_csv(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_export_csv"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    need_secret(ctx)?;
    let ids = uuid_list(&input, "ids")?;
    let rows = query_c(
        ctx,
        r#"select "affiliate_payout"."id", "affiliate_payout"."gross_paise"::int8, "affiliate_payout"."tds_paise"::int8, "affiliate_payout"."clawback_paise"::int8, "affiliate_payout"."gst_paise"::int8, "affiliate_payout"."net_paise"::int8, "affiliate"."name", "affiliate"."email", "affiliate"."payout_details", "affiliate_payout"."created_at"
           from "affiliate_payout" inner join "affiliate" on "affiliate"."id" = "affiliate_payout"."affiliate_id"
           where (case when cardinality($1::uuid[]) > 0 then "affiliate_payout"."id" = any($1) else "affiliate_payout"."status" = 'pending' end)
           order by "affiliate_payout"."created_at""#,
        &[&ids],
    )
    .await?;
    let made: Vec<Dt> = rows.iter().map(|r| r.get(9)).collect();
    if made.windows(2).any(|w| w[0] == w[1]) {
        return Err(back("two payouts share the made time (TS order is not fixed)"));
    }
    let head = ["Payout reference", "Beneficiary name", "Method", "Account number", "IFSC", "UPI ID", "PAN", "GSTIN", "Gross (INR)", "TDS (INR)", "Clawback (INR)", "GST (INR)", "Amount to pay (INR)", "Email"];
    let mut lines = vec![head.iter().map(|h| csv_q(h)).collect::<Vec<_>>().join(",")];
    for r in &rows {
        let id: Uuid = r.get(0);
        let id_s = id.to_string();
        let d = read_payout(r.get::<_, Option<String>>(8).as_deref(), ctx)?;
        let name: String = r.get::<_, Option<String>>(6).unwrap_or_default();
        let bank = d.as_ref().is_some_and(|d| d.method == "bank");
        let upi = d.as_ref().is_some_and(|d| d.method == "upi");
        let cells = [
            format!("AFF-{}", id_s[id_s.len() - 8..].to_ascii_uppercase()),
            if bank { d.as_ref().map(|d| d.account_name.clone()).unwrap_or_default() } else { name },
            d.as_ref().map(|d| d.method.clone()).unwrap_or_else(|| "missing".into()),
            if bank { d.as_ref().map(|d| d.account_number.clone()).unwrap_or_default() } else { String::new() },
            if bank { d.as_ref().map(|d| d.ifsc.clone()).unwrap_or_default() } else { String::new() },
            if upi { d.as_ref().map(|d| d.upi_id.clone()).unwrap_or_default() } else { String::new() },
            d.as_ref().and_then(|d| d.pan.clone()).unwrap_or_default(),
            d.as_ref().and_then(|d| d.gstin.clone()).unwrap_or_default(),
            rupees(r.get(1)),
            rupees(r.get(2)),
            rupees(r.get(3)),
            rupees(r.get(4)),
            rupees(r.get(5)),
            r.get::<_, Option<String>>(7).unwrap_or_default(),
        ];
        lines.push(cells.iter().map(|c| csv_q(c)).collect::<Vec<_>>().join(","));
    }
    Ok(V::obj().set("csv", format!("{}\r\n", lines.join("\r\n"))).build())
}

/// `quarterRange`: the IST instants a 26Q quarter starts and ends.
fn quarter_range(fy: i64, quarter: i64) -> R<(Dt, Dt)> {
    const MONTHS: [u32; 4] = [4, 7, 10, 1];
    let ist = |y: i64, m: u32| -> R<Dt> {
        let d = chrono::NaiveDate::from_ymd_opt(y as i32, m, 1).ok_or_else(|| back("quarter date"))?;
        Ok(d.and_hms_opt(0, 0, 0).ok_or_else(|| back("quarter date"))?.and_utc() - Duration::minutes(330))
    };
    let q = (quarter - 1) as usize;
    let start_year = if quarter == 4 { fy + 1 } else { fy };
    let from = ist(start_year, MONTHS[q])?;
    let to = if quarter == 4 { ist(fy + 1, 4)? } else { ist(if quarter == 3 { fy + 1 } else { fy }, MONTHS[q + 1])? };
    Ok((from, to))
}

/// `affiliates.payouts.tdsReport` (`tdsReportCsv`): every commission credited in the quarter, PAN
/// decrypted (or PANNOTAVBL); ones reversed after credit listed again under their own heading.
pub async fn aff_tds_report(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_tds_report"), &i)?;
    let settings = super::kit_batch3::affiliates_program(ctx).await?;
    need_secret(ctx)?;
    let fy = input.get("fy").and_then(Value::as_i64).ok_or_else(|| back("input: fy"))?;
    let quarter = input.get("quarter").and_then(Value::as_i64).filter(|q| (1..=4).contains(q)).ok_or_else(|| back("input: quarter"))?;
    let tds = settings.get("tds").cloned().unwrap_or(Value::Null);
    let bp = tds.get("bp").and_then(Value::as_i64).ok_or_else(|| back("tds settings"))?;
    let no_pan_bp = tds.get("noPanBp").and_then(Value::as_i64).ok_or_else(|| back("tds settings"))?;
    let section = tds.get("section").and_then(Value::as_str).ok_or_else(|| back("tds settings"))?.to_string();
    let (from, to) = quarter_range(fy, quarter)?;
    let rows = query_c(
        ctx,
        r#"select "affiliate_commission"."approved_at", "affiliate_commission"."status", "affiliate_commission"."earned_paise"::int8, "affiliate_commission"."commission_paise"::int8, "affiliate_commission"."tds_paise"::int8, "affiliate"."name", "affiliate"."code", "affiliate"."payout_details", "order"."number"::int8, to_char("affiliate_commission"."approved_at" at time zone 'Asia/Kolkata', 'DD-MM-YYYY')
           from "affiliate_commission" inner join "affiliate" on "affiliate"."id" = "affiliate_commission"."affiliate_id" inner join "order" on "order"."id" = "affiliate_commission"."order_id"
           where ("affiliate_commission"."approved_at" is not null and "affiliate_commission"."approved_at" >= $1 and "affiliate_commission"."approved_at" < $2 and "affiliate_commission"."status" in ('approved', 'paid', 'reversed'))
           order by "affiliate_commission"."approved_at" asc"#,
        &[&from, &to],
    )
    .await?;
    let at: Vec<Dt> = rows.iter().map(|r| r.get(0)).collect();
    if at.windows(2).any(|w| w[0] == w[1]) {
        return Err(back("two commissions share the credit time (TS order is not fixed)"));
    }
    let pct = |bp: i64| -> String {
        let sign = if bp < 0 { "-" } else { "" };
        format!("{sign}{}.{:02}", bp.unsigned_abs() / 100, bp.unsigned_abs() % 100)
    };
    let head = ["Deductee name", "PAN", "Section", "Credit date", "Amount credited (INR)", "TDS rate (%)", "TDS (INR)", "Order", "Affiliate code"];
    let head_line = head.iter().map(|h| csv_q(h)).collect::<Vec<_>>().join(",");
    let (mut credited, mut reversed) = (Vec::new(), Vec::new());
    for r in &rows {
        let status: String = r.get(1);
        let tds_paise: i64 = r.get(4);
        let pan = read_payout(r.get::<_, Option<String>>(7).as_deref(), ctx)?.and_then(|d| d.pan);
        let rate = if tds_paise > 0 { if pan.is_some() { bp } else { no_pan_bp } } else { 0 };
        let name: String = r.get::<_, Option<String>>(5).unwrap_or_default();
        let code: String = r.get::<_, Option<String>>(6).unwrap_or_default();
        let cells = [
            if name.is_empty() { code.clone() } else { name },
            pan.unwrap_or_else(|| "PANNOTAVBL".into()),
            section.clone(),
            r.get::<_, String>(9),
            rupees(if status == "reversed" { r.get(2) } else { r.get(3) }),
            pct(rate),
            rupees(tds_paise),
            format!("#{}", r.get::<_, i64>(8)),
            code,
        ];
        let line = cells.iter().map(|c| csv_q(c)).collect::<Vec<_>>().join(",");
        if status == "reversed" { reversed.push(line) } else { credited.push(line) }
    }
    let mut out = vec![head_line.clone()];
    out.extend(credited);
    if !reversed.is_empty() {
        out.push(String::new());
        out.push(csv_q("Reversed after credit"));
        out.push(head_line);
        out.extend(reversed);
    }
    let res = V::obj().set("csv", format!("{}\r\n", out.join("\r\n"))).build();
    record_change(ctx, "affiliates.payouts.tdsReport", &i, &res).await;
    Ok(res)
}

// ---- reviews: requests, QR links, widgets ---------------------------------------------------

const REVIEWS_REFUSE: &str = "Install the Reviews app first";
const PAST_ORDERS_MAX: usize = 2000;
const PAST_ORDERS_PER_HOUR: i64 = 200;
const PAST_ORDERS_MAX_DAYS: i64 = 366;

async fn reviews_settings(ctx: &Ctx<'_>) -> R<Value> {
    super::kit_batch3::app_settings(ctx, "reviews", REVIEWS_REFUSE, zprog!("reviews_settings")).await
}

struct ReqCfg {
    enabled: bool,
    channel: String,
    days_after: i64,
}

fn req_cfg(s: &Value) -> ReqCfg {
    let r = s.get("requestEmail").cloned().unwrap_or(Value::Null);
    ReqCfg {
        enabled: r.get("enabled").and_then(Value::as_bool).unwrap_or(false),
        channel: r.get("channel").and_then(Value::as_str).unwrap_or("email").to_string(),
        days_after: r.get("daysAfterDelivery").and_then(Value::as_i64).unwrap_or(0),
    }
}

/// `requestContact(channel, contact)`: who a request can reach, or None.
fn request_contact(channel: &str, email: Option<&str>, phone: Option<&str>) -> R<Option<(Option<String>, Option<String>)>> {
    let email = if channel == "whatsapp" {
        None
    } else {
        match email {
            Some(e) => {
                let t = super::ai_client::js_trim(e);
                if !t.is_ascii() {
                    return Err(back("non-ASCII email (JS lower casing)"));
                }
                Some(t.to_ascii_lowercase()).filter(|s| !s.is_empty())
            }
            None => None,
        }
    };
    let phone = if channel == "email" { None } else { phone.map(|p| p.chars().filter(|c| c.is_ascii_digit() || *c == '+').collect::<String>()).filter(|s| !s.is_empty()) };
    Ok(if email.is_some() || phone.is_some() { Some((email, phone)) } else { None })
}

/// `scheduleReviewRequests`: one request per product of a delivered order (never twice).
async fn schedule_requests(ctx: &Ctx<'_>, order: &Uuid, cfg: &ReqCfg, at: Dt, due: Option<Dt>) -> R<i64> {
    if !cfg.enabled {
        return Ok(0);
    }
    let Some(o) = query_opt_c(ctx, r#"select "email", "phone", "customer_id", "status" from "order" where "order"."id" = $1"#, &[order]).await? else {
        return Ok(0);
    };
    let status: String = o.get(3);
    if status == "cancelled" || status == "draft" {
        return Ok(0);
    }
    let (email, phone): (Option<String>, Option<String>) = (o.get(0), o.get(1));
    let Some((to_email, to_phone)) = request_contact(&cfg.channel, email.as_deref(), phone.as_deref())? else { return Ok(0) };
    let stopped = query_opt_c(
        ctx,
        r#"select "id" from "review_request" where ((($1::text is not null and lower("review_request"."email") = $1) or ($2::text is not null and "review_request"."phone" = $2)) and "review_request"."opted_out_at" is not null) limit 1"#,
        &[&to_email, &to_phone],
    )
    .await?;
    if stopped.is_some() {
        return Ok(0);
    }
    if let Some(c) = o.get::<_, Option<Uuid>>(2) {
        if let Some(cu) = query_opt_c(ctx, r#"select "unsubscribed_at" is not null or "anonymised_at" is not null from "customer" where "customer"."id" = $1"#, &[&c]).await? {
            if cu.get::<_, bool>(0) {
                return Ok(0);
            }
        }
    }
    let (saved_email, saved_phone) = request_contact("both", email.as_deref(), phone.as_deref())?.unwrap_or((None, None));
    let lines = query_c(
        ctx,
        r#"select distinct "variant"."product_id" from "order_line" inner join "variant" on "variant"."id" = "order_line"."variant_id" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false)"#,
        &[order],
    )
    .await?;
    if lines.is_empty() {
        return Ok(0);
    }
    let products: Vec<Uuid> = lines.iter().map(|r| r.get(0)).collect();
    let due = due.unwrap_or(at + Duration::milliseconds(cfg.days_after * DAY_MS));
    let ids = ordered_ids(ctx, products.len()).await?;
    let made = query_c(
        ctx,
        r#"insert into "review_request" ("id", "store_id", "order_id", "product_id", "email", "phone", "due_at") select m.id, $1, $2, m.pid, $3, $4, $5 from unnest($6::uuid[], $7::uuid[]) with ordinality as m(id, pid, n) order by m.n on conflict do nothing returning "id""#,
        &[&ctx.scope.member.store_id, order, &saved_email, &saved_phone, &due, &ids, &products],
    )
    .await?;
    Ok(made.len() as i64)
}

/// `reviews.ask` (`askForRecentReviews`): requests due now for orders delivered in 60 days.
pub async fn rev_ask(ctx: &Ctx<'_>, i: In) -> R<V> {
    let settings = reviews_settings(ctx).await?;
    let cfg = req_cfg(&settings);
    if !cfg.enabled {
        return Err(precondition("Turn on review request emails in Settings first"));
    }
    let at = now();
    let since = at - Duration::milliseconds(60 * DAY_MS);
    let delivered = query_c(
        ctx,
        r#"select "id" from "order" where ("order"."fulfillment_status" in ('delivered', 'partially_delivered') and "order"."placed_at" > $1 and ("order"."email" is not null or "order"."phone" is not null)) limit 1000"#,
        &[&since],
    )
    .await?;
    if delivered.len() >= 1000 {
        return Err(back("1,000 delivered orders (TS takes an unordered first 1,000)"));
    }
    let (mut orders, mut requests) = (0i64, 0i64);
    for r in &delivered {
        let n = schedule_requests(ctx, &r.get(0), &cfg, at, Some(at)).await?;
        if n > 0 {
            orders += 1;
        }
        requests += n;
    }
    let out = V::obj().set("orders", orders).set("requests", requests).build();
    record_change(ctx, "reviews.ask", &i, &out).await;
    Ok(out)
}

fn parse_instant(v: &Value, k: &str) -> R<Dt> {
    let s = s_at(v, k).ok_or_else(|| back(format!("input: {k}")))?;
    let d = DateTime::parse_from_rfc3339(s).map_err(|_| back(format!("input: {k} (JS date text)")))?.with_timezone(&Utc);
    // A JS Date keeps whole milliseconds.
    Ok(DateTime::from_timestamp_millis(d.timestamp_millis()).ok_or_else(|| back("date range"))?)
}

/// `checkPastOrdersRange`.
fn check_range(from: Dt, to: Dt, at: Dt) -> R<()> {
    if from > to {
        return Err(bad("The start date is after the end date"));
    }
    if from > at {
        return Err(bad("The start date is in the future"));
    }
    if (to - from).num_milliseconds() > PAST_ORDERS_MAX_DAYS * DAY_MS {
        return Err(bad("Pick a range of one year or less"));
    }
    Ok(())
}

/// `candidates`: delivered orders in the range never asked and never reviewed, newest first.
async fn past_candidates(ctx: &Ctx<'_>, channel: &str, from: Dt, to: Dt) -> R<Vec<(Uuid, Dt)>> {
    let reachable = match channel {
        "email" => r#"nullif(trim("order"."email"), '') is not null"#,
        "whatsapp" => r#"nullif(trim("order"."phone"), '') is not null"#,
        _ => r#"(nullif(trim("order"."email"), '') is not null or nullif(trim("order"."phone"), '') is not null)"#,
    };
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: reachable is one of three fixed fragments
            r#"select "order"."id", coalesce("order"."delivered_at", "order"."placed_at") from "order" where ("order"."fulfillment_status" in ('delivered', 'partially_delivered') and "order"."status" in ('open', 'completed') and coalesce("order"."delivered_at", "order"."placed_at") >= $1::text::timestamptz and coalesce("order"."delivered_at", "order"."placed_at") <= $2::text::timestamptz and {reachable} and not exists (select 1 from "review_request" where "review_request"."order_id" = "order"."id") and not exists (select 1 from "review" where "review"."order_id" = "order"."id")) order by coalesce("order"."delivered_at", "order"."placed_at") desc limit 2001"#
        ),
        &[&iso(from), &iso(to)],
    )
    .await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1))).collect())
}

/// `queuedUntil`: now, or later by an hour per 200 orders still waiting in the next day.
async fn queued_until(ctx: &Ctx<'_>, at: Dt) -> R<Dt> {
    let until = at + Duration::milliseconds(DAY_MS);
    let n: i32 = query_c(
        ctx,
        r#"select count(distinct "review_request"."order_id")::int from "review_request" where ("review_request"."sent_at" is null and "review_request"."opted_out_at" is null and "review_request"."due_at" >= $1 and "review_request"."due_at" <= $2)"#,
        &[&at, &until],
    )
    .await?
    .first()
    .map(|r| r.get(0))
    .unwrap_or(0);
    if n == 0 {
        return Ok(at);
    }
    let hours = (n as i64 + PAST_ORDERS_PER_HOUR - 1) / PAST_ORDERS_PER_HOUR;
    Ok(at + Duration::milliseconds(hours * HOUR_MS))
}

fn staggered(start: Dt, index: i64) -> Dt {
    start + Duration::milliseconds((index / PAST_ORDERS_PER_HOUR) * HOUR_MS)
}

/// `reviews.pastOrdersPreview` (`previewPastOrders`).
pub async fn rev_past_orders_preview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_past_range"), &i)?;
    let settings = reviews_settings(ctx).await?;
    let cfg = req_cfg(&settings);
    let (from, to) = (parse_instant(&input, "from")?, parse_instant(&input, "to")?);
    let at = now();
    check_range(from, to, at)?;
    let rows = past_candidates(ctx, &cfg.channel, from, to).await?;
    let orders = rows.len().min(PAST_ORDERS_MAX) as i64;
    let start = queued_until(ctx, at).await?;
    let end = if orders > 0 { staggered(start, orders - 1) } else { start };
    let ms = (end - at).num_milliseconds();
    let hours = (ms + HOUR_MS - 1).div_euclid(HOUR_MS);
    let out = V::obj().set("orders", orders).set("capped", rows.len() > PAST_ORDERS_MAX).set("hours", hours).build();
    record_change(ctx, "reviews.pastOrdersPreview", &i, &out).await;
    Ok(out)
}

/// `reviews.askPastOrders` (`askPastOrders`): requests for the preview's orders, 200 an hour.
pub async fn rev_ask_past_orders(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_past_range"), &i)?;
    let settings = reviews_settings(ctx).await?;
    let cfg = req_cfg(&settings);
    if !cfg.enabled {
        return Err(precondition("Turn on review requests in Settings first"));
    }
    let (from, to) = (parse_instant(&input, "from")?, parse_instant(&input, "to")?);
    let at = now();
    check_range(from, to, at)?;
    let rows = past_candidates(ctx, &cfg.channel, from, to).await?;
    let take = &rows[..rows.len().min(PAST_ORDERS_MAX)];
    if take.len() > PAST_ORDERS_PER_HOUR as usize && take.windows(2).any(|w| w[0].1 == w[1].1) {
        return Err(back("orders share a delivery time across the hourly batches (TS order is not fixed)"));
    }
    let start = queued_until(ctx, at).await?;
    let (mut orders, mut requests) = (0i64, 0i64);
    for (id, _) in take {
        let n = schedule_requests(ctx, id, &cfg, at, Some(staggered(start, orders))).await?;
        if n > 0 {
            orders += 1;
        }
        requests += n;
    }
    let out = V::obj().set("orders", orders).set("requests", requests).set("capped", rows.len() > PAST_ORDERS_MAX).build();
    record_change(ctx, "reviews.askPastOrders", &i, &out).await;
    Ok(out)
}

/// `encodeURIComponent`.
pub(super) fn encode_uri_component(s: &str) -> String {
    use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
    const SET: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'!').remove(b'~').remove(b'*').remove(b'\'').remove(b'(').remove(b')');
    utf8_percent_encode(s, SET).to_string()
}

/// `signToken(payload, secret, 'review')` for a request link.
fn request_link_token(secret: &str, store: &Uuid, order: &Uuid, product: &Uuid) -> String {
    use base64::Engine;
    use hmac::{Hmac, Mac};
    let e = Utc::now().timestamp_millis() + 60 * DAY_MS;
    let body = format!(r#"{{"k":"req","s":"{store}","o":"{order}","p":"{product}","e":{e}}}"#);
    let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let body = b64.encode(body.as_bytes());
    let mut k = Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).expect("hmac");
    k.update(b"shopper-login:review");
    let key = k.finalize().into_bytes();
    let mut m = Hmac::<sha2::Sha256>::new_from_slice(&key).expect("hmac");
    m.update(body.as_bytes());
    format!("{body}.{}", b64.encode(m.finalize().into_bytes()))
}

fn review_page_url(base: &str, handle: &str, token: Option<&str>) -> String {
    let params = match token {
        Some(t) => format!("review={t}"),
        None => "write=1".into(),
    };
    format!("{}/products/{}?{params}#reviews", base.trim_end_matches('/'), encode_uri_component(handle))
}

/// `reviews.qrLinks` (`reviewQrLinks`): a product's review form, or a signed link per product of
/// an order so the buyer reviews as a verified buyer.
pub async fn rev_qr_links(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_qr_links"), &i)?;
    reviews_settings(ctx).await?;
    let raw = s_at(&input, "target").unwrap_or_default();
    let m = regex::Regex::new(r"(?i)^(order|product)-([0-9a-f-]{36})$").expect("qr target").captures(raw).map(|c| (c[1].to_ascii_lowercase(), c[2].to_ascii_lowercase()));
    let Some((kind, id)) = m else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Nothing to make a card for")));
    };
    let Ok(id) = id.parse::<Uuid>() else { return Err(back("target id is not a uuid (TS fails in SQL)")) };
    let Some(secret) = ctx.keys.current.clone() else { return Err(back("no SETTINGS_SECRET (TS throws)")) };
    let base = super::drafts::storefront_origin(ctx).await?;
    let store = ctx.scope.member.store_id;
    let store_name: String = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&store]).await?.map(|r| r.get(0)).unwrap_or_default();
    let link = |pid: Uuid, title: String, url: String| V::obj().set("productId", pid.to_string()).set("title", title).set("url", url).build();
    let out = if kind == "product" {
        let p = query_opt_c(ctx, r#"select "id", "title", "handle" from "product" where "product"."id" = $1"#, &[&id]).await?;
        let links = p.map(|p| vec![link(p.get(0), p.get(1), review_page_url(&base, &p.get::<_, String>(2), None))]).unwrap_or_default();
        V::obj().set("storeName", store_name).set("orderNumber", V::Null).set("links", V::A(links)).build()
    } else {
        match query_opt_c(ctx, r#"select "number"::int8 from "order" where "order"."id" = $1"#, &[&id]).await? {
            None => V::obj().set("storeName", store_name).set("orderNumber", V::Null).set("links", V::A(vec![])).build(),
            Some(o) => {
                let rows = query_c(
                    ctx,
                    r#"select distinct "product"."id", "product"."title", "product"."handle" from "order_line" inner join "variant" on "variant"."id" = "order_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false)"#,
                    &[&id],
                )
                .await?;
                let links = rows
                    .iter()
                    .map(|p| {
                        let pid: Uuid = p.get(0);
                        let token = request_link_token(&secret, &store, &id, &pid);
                        link(pid, p.get(1), review_page_url(&base, &p.get::<_, String>(2), Some(&token)))
                    })
                    .collect();
                V::obj().set("storeName", store_name).set("orderNumber", o.get::<_, i64>(0)).set("links", V::A(links)).build()
            }
        }
    };
    record_change(ctx, "reviews.qrLinks", &i, &out).await;
    Ok(out)
}

/// `displayName`: first name and last initial.
fn display_name(raw: &str) -> R<String> {
    let parts: Vec<&str> = raw.split(js_ws).filter(|p| !p.is_empty()).collect();
    let first = parts.first().copied().unwrap_or("");
    if parts.len() < 2 {
        return Ok(first.to_string());
    }
    let last = parts[parts.len() - 1];
    let c = last.chars().next().unwrap_or(' ');
    if !c.is_ascii() {
        return Err(back("a reviewer name starting with non-ASCII (JS upper casing)"));
    }
    Ok(format!("{first} {}.", c.to_ascii_uppercase()))
}

/// The photo's sized WebP copies, smallest first.
fn sized_copies(variants: &Value) -> Vec<(f64, String)> {
    let mut out: Vec<(f64, String)> = variants
        .as_object()
        .map(|o| {
            o.iter()
                .filter_map(|(w, files)| {
                    let n: f64 = w.trim().parse().ok().or(if w.trim().is_empty() { Some(0.0) } else { None })?;
                    let file = files.get("webp").and_then(Value::as_str).filter(|s| !s.is_empty())?;
                    n.is_finite().then(|| (n, file.to_string()))
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    out
}

/// `reviews.widgets` (`storeWidgetReviews`): published reviews for the theme sections, null when
/// the app is not installed.
pub async fn rev_widgets(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_widgets"), &i)?;
    let (installed, raw) = super::kit_batch4::app_entry(ctx, "reviews").await?;
    if !installed {
        let out = V::Null;
        record_change(ctx, "reviews.widgets", &i, &out).await;
        return Ok(out);
    }
    let raw = if raw.is_null() { json!({}) } else { raw };
    let settings = parse_or(zprog!("reviews_settings"), &raw, &json!({})).map_err(back)?;
    let limit = input.get("limit").and_then(Value::as_i64).unwrap_or(1).clamp(1, 200);
    let min_rating = input.get("minRating").and_then(Value::as_i64).unwrap_or(1).clamp(1, 5);
    let with_photos = input.get("withPhotos").and_then(Value::as_bool) == Some(true);
    let handles: Vec<String> = dedupe(&input.get("productHandles").and_then(Value::as_array).map(|a| a.iter().filter_map(|h| h.as_str().map(|s| super::ai_client::js_trim(s).to_string())).filter(|s| !s.is_empty()).collect::<Vec<_>>()).unwrap_or_default());
    let handles: Vec<String> = handles.into_iter().take(50).collect();
    let show_photos = settings.get("storefront").and_then(|s| s.get("showPhotos")).and_then(Value::as_bool).unwrap_or(false);
    let empty = || V::obj().set("summary", V::obj().set("rating", 0i64).set("count", 0i64).set("stars", V::A(vec![V::I(0); 5])).build()).set("reviews", V::A(vec![])).build();
    let finish = |out: V| async move {
        record_change(ctx, "reviews.widgets", &i, &out).await;
        Ok::<V, Out>(out)
    };
    if with_photos && !show_photos {
        return finish(empty()).await;
    }
    let ids: Option<Vec<Uuid>> = if handles.is_empty() {
        None
    } else {
        Some(query_c(ctx, r#"select "id" from "product" where "product"."handle" = any($1)"#, &[&handles]).await?.iter().map(|r| r.get(0)).collect())
    };
    if ids.as_ref().is_some_and(Vec::is_empty) {
        return finish(empty()).await;
    }
    let scope = r#""review"."status" = 'published' and ("review"."product_id" is null or exists (select 1 from "product" where "product"."id" = "review"."product_id" and "product"."status" = 'active')) and ($1::uuid[] is null or "review"."product_id" = any($1))"#;
    let counts = query_c(
        ctx,
        // rust-api-ok: scope is a fixed fragment
        &format!(r#"select "review"."rating"::int, count(*)::int from "review" where ({scope}) group by "review"."rating""#),
        &[&ids],
    )
    .await?;
    let mut stars = [0i64; 5];
    for c in &counts {
        let r: i32 = c.get(0);
        if !(1..=5).contains(&r) {
            return Err(back("a rating outside 1 to 5"));
        }
        stars[(r - 1) as usize] = c.get::<_, i32>(1) as i64;
    }
    let count: i64 = stars.iter().sum();
    if count == 0 {
        return finish(empty()).await;
    }
    let total: i64 = stars.iter().enumerate().map(|(k, n)| n * (k as i64 + 1)).sum();
    let rating = ((total as f64 / count as f64) * 10.0).round() / 10.0;
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: scope is a fixed fragment
            r#"select "review"."id", "review"."rating"::int, "review"."title", "review"."body", "review"."reviewer_name", "review"."verified_buyer", "review"."created_at", "product"."title", "product"."handle", "review"."featured" from "review" left join "product" on "product"."id" = "review"."product_id" where ({scope} and "review"."rating" >= $2 and ($3 = false or exists (select 1 from "review_media" rm join "media" m on m.id = rm.media_id where rm.review_id = "review"."id" and m.status = 'ready'))) order by "review"."featured" desc, "review"."created_at" desc limit $4"#
        ),
        &[&ids, &(min_rating as i32), &with_photos, &limit],
    )
    .await?;
    let keys: Vec<(bool, Dt)> = rows.iter().map(|r| (r.get(9), r.get(6))).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(back("two reviews share the sort time (TS order is not fixed)"));
    }
    let review_ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let mut photos: Vec<(Uuid, String, Option<String>)> = Vec::new();
    if show_photos && !review_ids.is_empty() {
        let ph = query_c(
            ctx,
            r#"select "review_media"."review_id", "media"."url", "media"."variants", "review_media"."position" from "review_media" inner join "media" on "media"."id" = "review_media"."media_id" where ("review_media"."review_id" = any($1) and "media"."status" = 'ready') order by "review_media"."position""#,
            &[&review_ids],
        )
        .await?;
        let mut seen: HashSet<(Uuid, i64)> = HashSet::new();
        for p in &ph {
            let rid: Uuid = p.get(0);
            let pos: i64 = super::cell(p, 3).as_i64_lossy();
            if !seen.insert((rid, pos)) {
                return Err(back("two photos share a position (TS order is not fixed)"));
            }
            let url: String = p.get(1);
            let variants: Value = p.get::<_, Option<Value>>(2).unwrap_or(Value::Null);
            let sized = sized_copies(&variants);
            let copy = sized.iter().find(|(w, _)| *w >= 1280.0).or(sized.last()).map(|(_, f)| f.clone()).unwrap_or_else(|| url.clone());
            let set = sized.iter().position(|(_, f)| *f == copy).map(|end| sized[..=end].iter().map(|(w, f)| format!("{f} {}w", w_text(*w))).collect::<Vec<_>>().join(", "));
            if set.is_none() {
                return Err(back("a review photo without sized copies (TS puts undefined in the list)"));
            }
            photos.push((rid, copy, set));
        }
    }
    let mut list = Vec::new();
    for r in &rows {
        let rid: Uuid = r.get(0);
        let name: String = r.get::<_, Option<String>>(4).unwrap_or_default();
        let shown = display_name(&name)?;
        let (pt, ph): (Option<String>, Option<String>) = (r.get(7), r.get(8));
        let product = match (pt, ph) {
            (Some(t), Some(h)) if !t.is_empty() && !h.is_empty() => V::obj().set("title", t).set("handle", h).build(),
            _ => V::Null,
        };
        let mine: Vec<&(Uuid, String, Option<String>)> = photos.iter().filter(|p| p.0 == rid).collect();
        list.push(
            V::obj()
                .set("id", rid.to_string())
                .set("rating", r.get::<_, i32>(1) as i64)
                .set("title", super::cell(r, 2))
                .set("body", super::cell(r, 3))
                .set("name", if shown.is_empty() { "Customer".to_string() } else { shown })
                .set("verified", super::cell(r, 5))
                .set("createdAt", iso(r.get(6)))
                .set("product", product)
                .set("photos", V::A(mine.iter().map(|p| V::S(p.1.clone())).collect()))
                .set("photoSets", V::A(mine.iter().map(|p| V::from(p.2.clone())).collect()))
                .build(),
        );
    }
    let summary = V::obj().set("rating", js_num(rating)?).set("count", count).set("stars", V::A(stars.iter().map(|n| V::I(*n)).collect())).build();
    finish(V::obj().set("summary", summary).set("reviews", V::A(list)).build()).await
}

/// A width key as JS prints the number (`${w}w`).
fn w_text(w: f64) -> String {
    if w.fract() == 0.0 && w.abs() < 1e15 {
        format!("{}", w as i64)
    } else {
        format!("{w}")
    }
}

trait LossyInt {
    fn as_i64_lossy(&self) -> i64;
}

impl LossyInt for V {
    fn as_i64_lossy(&self) -> i64 {
        match self {
            V::I(n) => *n,
            V::F(f) => *f as i64,
            _ => 0,
        }
    }
}

// ---- Quantity breaks: A/B results -----------------------------------------------------------

#[derive(Clone, Copy, Default)]
struct Arm {
    visitors: i64,
    orders: i64,
    revenue: i64,
    squares: f64,
}

fn per_visitor(s: &Arm) -> i64 {
    if s.visitors > 0 {
        (s.revenue as f64 / s.visitors as f64).round() as i64
    } else {
        0
    }
}

fn two_sided_p(z: f64) -> f64 {
    let x = z.abs();
    let t = 1.0 / (1.0 + 0.2316419 * x);
    let d = 0.3989422804014327 * (-x * x / 2.0).exp();
    let tail = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    (2.0 * tail).min(1.0)
}

fn revenue_z(a: &Arm, b: &Arm) -> f64 {
    if a.visitors < 2 || b.visitors < 2 {
        return 0.0;
    }
    let stats = |s: &Arm| {
        let n = s.visitors as f64;
        let mean = s.revenue as f64 / 100.0 / n;
        let variance = if s.visitors > 1 { ((s.squares - n * mean * mean) / (n - 1.0)).max(0.0) } else { 0.0 };
        (n, mean, variance)
    };
    let (xn, xm, xv) = stats(a);
    let (yn, ym, yv) = stats(b);
    let se = (xv / xn + yv / yn).sqrt();
    if se == 0.0 {
        0.0
    } else {
        (ym - xm) / se
    }
}

fn two_proportion_z(c: (i64, i64), t: (i64, i64)) -> f64 {
    let (n1, n2) = (c.0 as f64, t.0 as f64);
    if c.0 <= 0 || t.0 <= 0 {
        return 0.0;
    }
    let p1 = c.1 as f64 / n1;
    let p2 = t.1 as f64 / n2;
    let pooled = (c.1 + t.1) as f64 / (n1 + n2);
    let se = (pooled * (1.0 - pooled) * (1.0 / n1 + 1.0 / n2)).sqrt();
    if se == 0.0 {
        0.0
    } else {
        (p2 - p1) / se
    }
}

fn deal_verdict(a: &Arm, b: &Arm, metric: &str) -> R<V> {
    if a.visitors < 100 || b.visitors < 100 || a.orders + b.orders < 10 {
        return Ok(V::obj().set("kind", "not_enough").build());
    }
    let ahead = |arm: &str, lift: f64, confident: bool| -> R<V> { Ok(V::obj().set("kind", "ahead").set("arm", arm).set("lift", js_num(lift)?).set("confident", confident).build()) };
    if metric == "orders" {
        let ra = a.orders as f64 / a.visitors as f64;
        let rb = b.orders as f64 / b.visitors as f64;
        let lift = if ra > 0.0 { rb / ra - 1.0 } else { 0.0 };
        let z = two_proportion_z((a.visitors, a.orders), (b.visitors, b.orders));
        let size = z.abs();
        let confidence = if size >= 2.576 { 99 } else if size >= 1.96 { 95 } else if size >= 1.645 { 90 } else { 0 };
        if confidence == 0 {
            if ra == rb {
                return Ok(V::obj().set("kind", "no_difference").set("lift", js_num(lift)?).build());
            }
            return ahead(if rb > ra { "b" } else { "a" }, lift, false);
        }
        return ahead(if z > 0.0 { "b" } else { "a" }, lift, confidence >= 95);
    }
    let pa = a.revenue as f64 / a.visitors as f64;
    let pb = b.revenue as f64 / b.visitors as f64;
    let lift = if pa > 0.0 { pb / pa - 1.0 } else { 0.0 };
    if pa == pb {
        return Ok(V::obj().set("kind", "no_difference").set("lift", js_num(lift)?).build());
    }
    ahead(if pb > pa { "b" } else { "a" }, lift, two_sided_p(revenue_z(a, b)) < 0.05)
}

/// `quantityBreaks.testResults` (`dealTestResults`): each version's visitors, orders and revenue,
/// the verdict, how sure, the chart by day and the tier table; null before any test.
pub async fn qb_test_results(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_qb_test_results"), &i)?;
    super::kit::require_app(ctx, "quantity-breaks", "Install the Quantity breaks app first").await?;
    let id = super::kit_writes_d::uid_at(&input, "id")?;
    let Some(d) = query_opt_c(
        ctx,
        r#"select "quantity_break_deal"."discount_id", "quantity_break_deal"."ab_test" from "quantity_break_deal" inner join "discount" on "discount"."id" = "quantity_break_deal"."discount_id" where "quantity_break_deal"."id" = $1"#,
        &[&id],
    )
    .await?
    else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Deal not found")));
    };
    let discount: Uuid = d.get(0);
    let test: Option<Value> = d.get(1);
    let Some(test) = test.filter(|t| !t.is_null()) else {
        let out = V::Null;
        record_change(ctx, "quantityBreaks.testResults", &i, &out).await;
        return Ok(out);
    };
    let test_id = test.get("id").and_then(Value::as_str).ok_or_else(|| back("test id"))?.to_string();
    let until: Dt = match test.get("endedAt").and_then(Value::as_str) {
        Some(s) => DateTime::parse_from_rfc3339(s).map_err(|_| back("test end (JS date text)"))?.with_timezone(&Utc),
        None if test.get("endedAt").is_none_or(Value::is_null) => now(),
        None => return Err(back("test end not text")),
    };
    let until_s = iso(until);
    let store = ctx.scope.member.store_id;
    let list = query_c(
        ctx,
        r#"with per as (
            select v.arm, v.visitor_id, count(o.id)::int as orders, coalesce(sum(o.total_paise), 0)::bigint as revenue
            from quantity_break_ab_visit v
            left join "order" o on o.store_id = v.store_id and o.visitor_id = v.visitor_id and o.placed_at >= v.created_at and o.placed_at <= $3::text::timestamptz and o.status in ('open', 'completed') and not o.is_test
            where v.store_id = $1 and v.test_id = $2
            group by v.arm, v.visitor_id
          )
          select arm::text, count(*)::int, coalesce(sum(orders), 0)::int, coalesce(sum(revenue), 0)::bigint, coalesce(sum((revenue / 100.0) ^ 2), 0)::float8 from per group by arm"#,
        &[&store, &test_id, &until_s],
    )
    .await?;
    let of = |arm: &str| -> Arm {
        list.iter()
            .find(|r| r.get::<_, String>(0) == arm)
            .map(|r| Arm { visitors: r.get::<_, i32>(1) as i64, orders: r.get::<_, i32>(2) as i64, revenue: r.get(3), squares: r.get(4) })
            .unwrap_or_default()
    };
    let (a, b) = (of("a"), of("b"));
    let metric = test.get("metric").and_then(Value::as_str).unwrap_or("revenue").to_string();
    let verdict = deal_verdict(&a, &b, &metric)?;
    let sure = if a.visitors < 2 || b.visitors < 2 { 0 } else { ((1.0 - two_sided_p(revenue_z(&a, &b))) * 100.0).round() as i64 };
    // dealTestDetail
    let zone: Option<String> = query_opt_c(ctx, r#"select "timezone" from "store" where "store"."id" = $1"#, &[&store]).await?.and_then(|r| r.get(0));
    let zone = zone.unwrap_or_else(|| "Asia/Kolkata".into());
    if query_opt_c(ctx, "select 1 from pg_timezone_names where name = $1", &[&zone]).await?.is_none() {
        return Err(back("store time zone Postgres does not know"));
    }
    let orders_cte = r#"select v.arm, v.created_at as seen, o.id, o.placed_at, o.total_paise from quantity_break_ab_visit v join "order" o on o.store_id = v.store_id and o.visitor_id = v.visitor_id and o.placed_at >= v.created_at and o.placed_at <= $3::text::timestamptz and o.status in ('open', 'completed') and not o.is_test where v.store_id = $1 and v.test_id = $2"#;
    let days = query_c(
        ctx,
        &format!(
            // rust-api-ok: orders_cte is a fixed fragment
            r#"with o as ({orders_cte}),
            seen as (select arm, to_char(created_at at time zone $4, 'YYYY-MM-DD') as day, count(*)::int as visitors, 0::bigint as revenue from quantity_break_ab_visit where store_id = $1 and test_id = $2 group by 1, 2),
            paid as (select arm, to_char(placed_at at time zone $4, 'YYYY-MM-DD') as day, 0 as visitors, sum(total_paise)::bigint as revenue from o group by 1, 2)
            select arm::text, day, visitors::int8, revenue::int8 from seen union all select arm::text, day, visitors::int8, revenue::int8 from paid"#
        ),
        &[&store, &test_id, &until_s, &zone],
    )
    .await?;
    let day_rows: Vec<(String, String, i64, i64)> = days.iter().map(|r| (r.get(0), r.get(1), r.get(2), r.get(3))).collect();
    let mut uniq: Vec<String> = dedupe(&day_rows.iter().map(|r| r.1.clone()).collect::<Vec<_>>());
    uniq.sort();
    let mut points = Vec::new();
    if let (Some(first), Some(last)) = (uniq.first(), uniq.last()) {
        let parse = |s: &str| chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| back("chart day"));
        let (mut d, end) = (parse(first)?, parse(last)?);
        let (mut sa, mut sb) = ((0i64, 0i64), (0i64, 0i64));
        while d <= end {
            let day = d.format("%Y-%m-%d").to_string();
            for r in day_rows.iter().filter(|r| r.1 == day) {
                match r.0.as_str() {
                    "a" => {
                        sa.0 += r.2;
                        sa.1 += r.3;
                    }
                    "b" => {
                        sb.0 += r.2;
                        sb.1 += r.3;
                    }
                    _ => {}
                }
            }
            let per = |s: (i64, i64)| if s.0 > 0 { (s.1 as f64 / s.0 as f64).round() as i64 } else { 0 };
            points.push(V::obj().set("day", day).set("a", per(sa)).set("b", per(sb)).build());
            d = d.succ_opt().ok_or_else(|| back("chart day"))?;
        }
    }
    let picks = query_c(
        ctx,
        &format!(
            // rust-api-ok: orders_cte is a fixed fragment
            r#"with o as ({orders_cte})
            select o.arm::text, coalesce((select max((t->>'tierQuantity')::int) from discount_usage u, jsonb_array_elements(coalesce(u.tiers, '[]'::jsonb)) t where u.order_id = o.id and u.discount_id = $4), 0)::int8 as tier,
              exists (select 1 from order_line l where l.order_id = o.id and l.deal_extra->>'dealId' = $5 and l.deal_extra->>'kind' = 'addon') as addon
            from o"#
        ),
        &[&store, &test_id, &until_s, &discount, &id.to_string()],
    )
    .await?;
    let pr: Vec<(String, i64, bool)> = picks.iter().map(|r| (r.get(0), r.get(1), r.get(2))).collect();
    let total = |arm: &str| pr.iter().filter(|r| r.0 == arm).count();
    let share = |arm: &str, f: &dyn Fn(&(String, i64, bool)) -> bool| -> R<V> {
        let n = total(arm);
        js_num(if n > 0 { pr.iter().filter(|r| r.0 == arm && f(r)).count() as f64 / n as f64 } else { 0.0 })
    };
    let mut tiers: Vec<i64> = dedupe(&pr.iter().map(|r| r.1).collect::<Vec<_>>());
    tiers.sort();
    let mut tier_rows = Vec::new();
    for q in &tiers {
        tier_rows.push(V::obj().set("quantity", *q).set("a", share("a", &|r| r.1 == *q)?).set("b", share("b", &|r| r.1 == *q)?).build());
    }
    let addon = V::obj().set("a", share("a", &|r| r.2)?).set("b", share("b", &|r| r.2)?).build();
    let arm_v = |s: &Arm| -> R<V> { Ok(V::obj().set("visitors", s.visitors).set("orders", s.orders).set("revenuePaise", s.revenue).set("revenueSquares", js_num(s.squares)?).set("perVisitorPaise", per_visitor(s)).build()) };
    let out = V::obj()
        .set("test", V::J(test.clone()))
        .set("a", arm_v(&a)?)
        .set("b", arm_v(&b)?)
        .set("verdict", verdict)
        .set("sure", sure)
        .set("detail", V::obj().set("days", V::A(points)).set("tiers", V::A(tier_rows)).set("addon", addon).build())
        .build();
    record_change(ctx, "quantityBreaks.testResults", &i, &out).await;
    Ok(out)
}

// ---- Back in stock: restock tags ------------------------------------------------------------

/// `backInStock.signups.importRestockTags` (`importRestockTags`): Shopify restock-app customer
/// tags (`restock-<handle>`) become confirmed signups on the product's sold-out variants.
pub async fn bis_import_restock_tags(ctx: &Ctx<'_>, i: In) -> R<V> {
    super::kit::require_app(ctx, "back-in-stock", "Install the Back in stock app first").await?;
    let tagged = query_c(
        ctx,
        r#"select "email", "tags" from "customer" where ("customer"."email" is not null and exists (select 1 from unnest("customer"."tags") t where t ilike 'restock-%'))"#,
        &[],
    )
    .await?;
    let products: Vec<(Uuid, String)> = query_c(ctx, r#"select "id", "handle" from "product""#, &[]).await?.iter().map(|r| (r.get(0), r.get(1))).collect();
    let mut waiting: Vec<(String, Vec<String>)> = Vec::new();
    for c in &tagged {
        let email: Option<String> = c.get(0);
        let email = super::ai_client::js_trim(email.as_deref().unwrap_or(""));
        if !email.is_ascii() {
            return Err(back("non-ASCII email (JS lower casing)"));
        }
        let email = email.to_ascii_lowercase();
        if email.is_empty() {
            continue;
        }
        let tags: Vec<Option<String>> = c.get::<_, Option<Vec<Option<String>>>>(1).unwrap_or_default();
        for tag in tags.into_iter().flatten() {
            let t = super::ai_client::js_trim(&tag);
            let b = t.as_bytes();
            if b.len() <= 8 || !b[..8].eq_ignore_ascii_case(b"restock-") {
                continue;
            }
            let rest = &t[8..];
            // `.` stops at a line break: `(.+)$` needs the whole rest free of them.
            if rest.chars().any(|ch| matches!(ch, '\n' | '\r' | '\u{2028}' | '\u{2029}')) {
                continue;
            }
            if !rest.is_ascii() {
                return Err(back("non-ASCII restock tag (JS lower casing)"));
            }
            let key = rest.to_ascii_lowercase();
            match waiting.iter_mut().find(|w| w.0 == key) {
                Some(w) => {
                    if !w.1.contains(&email) {
                        w.1.push(email.clone());
                    }
                }
                None => waiting.push((key, vec![email.clone()])),
            }
        }
    }
    let at = now();
    let mut added = 0i64;
    let mut unmatched: Vec<(String, i64)> = Vec::new();
    for (handle, emails) in &waiting {
        let p = products.iter().find(|p| &p.1 == handle).or_else(|| {
            let pre: Vec<&(Uuid, String)> = products.iter().filter(|p| p.1.starts_with(handle.as_str())).collect();
            if pre.len() == 1 { Some(pre[0]) } else { None }
        });
        let Some((pid, _)) = p else {
            unmatched.push((format!("restock-{handle}"), emails.len() as i64));
            continue;
        };
        let variants = query_c(
            ctx,
            r#"select "variant"."id", "product"."preorder_enabled" and not coalesce(jsonb_typeof("variant"."preorder_override") = 'object' and "variant"."preorder_override"->'enabled' = 'false'::jsonb, false), coalesce((select sum("inventory_level"."on_hand" - "inventory_level"."reserved") from "inventory_level" where "inventory_level"."variant_id" = "variant"."id"), 0)::int8 from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."product_id" = $1"#,
            &[pid],
        )
        .await?;
        let sold_out: Vec<Uuid> = variants.iter().filter(|v| !v.get::<_, bool>(1) && v.get::<_, i64>(2) <= 0).map(|v| v.get(0)).collect();
        for v in &sold_out {
            for email in emails {
                let token = random_token(24);
                let made = query_c(
                    ctx,
                    &format!(
                        // rust-api-ok: NEW_ID_SQL is a fixed fragment
                        r#"insert into "back_in_stock_signup" ("id", "store_id", "variant_id", "product_id", "email", "status", "consent_at", "confirmed_at", "unsubscribe_token") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'confirmed', $5, $5, $6) on conflict do nothing returning "id""#
                    ),
                    &[&ctx.scope.member.store_id, v, pid, email, &at, &token],
                )
                .await?;
                added += made.len() as i64;
            }
        }
    }
    unmatched.sort_by(|a, b| b.1.cmp(&a.1));
    let out = V::obj()
        .set("added", added)
        .set("unmatched", V::A(unmatched.into_iter().map(|(t, n)| V::obj().set("tag", t).set("customers", n).build()).collect()))
        .build();
    record_change(ctx, "backInStock.signups.importRestockTags", &i, &out).await;
    Ok(out)
}

/// `randomBytes(n).toString('base64url')`.
fn random_token(n: usize) -> String {
    use aes_gcm::aead::rand_core::RngCore;
    use base64::Engine;
    let mut b = vec![0u8; n];
    aes_gcm::aead::OsRng.fill_bytes(&mut b);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

// ---- Navigation: where the live theme picks each menu -----------------------------------------

/// A key JS would order first in an object (a canonical array index).
fn index_like(k: &str) -> bool {
    !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit()) && (k == "0" || !k.starts_with('0')) && k.parse::<u64>().is_ok_and(|n| n < 4_294_967_295)
}

fn collect_menus(v: &Value, handles: &HashSet<String>, into: &mut Vec<String>, key: &str, menu_key: &regex::Regex) -> R<()> {
    match v {
        Value::String(s) => {
            if menu_key.is_match(key) && handles.contains(s) && !into.contains(s) {
                into.push(s.clone());
            }
        }
        Value::Array(a) => {
            for x in a {
                collect_menus(x, handles, into, key, menu_key)?;
            }
        }
        Value::Object(o) => {
            // JS walks index-like keys first (ascending), then the rest in insertion order.
            let mut idx: Vec<(&String, &Value)> = o.iter().filter(|(k, _)| index_like(k)).collect();
            idx.sort_by_key(|(k, _)| k.parse::<u64>().unwrap_or(0));
            for (k, x) in idx.into_iter().chain(o.iter().filter(|(k, _)| !index_like(k))) {
                collect_menus(x, handles, into, k, menu_key)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn placement_of(name: &str) -> &'static str {
    let l = name.to_lowercase();
    if l.contains("header") {
        "header"
    } else if l.contains("footer") {
        "footer"
    } else {
        "page"
    }
}

/// The body with Shopify's leading `/* … */` notice removed.
fn strip_notice(body: &str) -> &str {
    let t = body.trim_start_matches(js_ws);
    if let Some(rest) = t.strip_prefix("/*") {
        if let Some(end) = rest.find("*/") {
            return &rest[end + 2..];
        }
    }
    body
}

/// `navigation.themePlacements` (`menuThemePlacements`): per menu handle, where the live theme's
/// sections pick it (header, footer or a page).
pub async fn nav_theme_placements(ctx: &Ctx<'_>, i: In) -> R<V> {
    let handles: HashSet<String> = query_c(ctx, r#"select "handle" from "navigation_menu""#, &[]).await?.iter().map(|r| r.get(0)).collect();
    let live = query_opt_c(ctx, r#"select "id" from "theme" where "theme"."role" = 'main'"#, &[]).await?;
    let mut out: Vec<(String, Vec<&'static str>)> = Vec::new();
    if let (Some(live), false) = (live, handles.is_empty()) {
        let theme: Uuid = live.get(0);
        let templates = query_c(ctx, r#"select "template", "sections" from "theme_template" where "theme_template"."theme_id" = $1"#, &[&theme]).await?;
        let files = query_c(ctx, r#"select "path", "body" from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."encoding" = 'utf8' and "theme_file"."path" like '%.json')"#, &[&theme]).await?;
        let mut sources: Vec<(&'static str, Value)> = templates.iter().map(|t| (placement_of(&t.get::<_, String>(0)), t.get::<_, Option<Value>>(1).unwrap_or(Value::Null))).collect();
        for f in &files {
            let path: String = f.get(0);
            let body: String = f.get::<_, Option<String>>(1).unwrap_or_default();
            match serde_json::from_str::<Value>(strip_notice(&body)) {
                Ok(v) => sources.push((placement_of(&path), v)),
                Err(_) if body.to_ascii_lowercase().contains("\\ud") => return Err(back("theme JSON with a surrogate escape (JSON.parse may take it)")),
                Err(_) => {}
            }
        }
        let menu_key = regex::Regex::new(r"(?i)menu|link_?list").expect("menu key");
        for (place, value) in &sources {
            let mut found = Vec::new();
            collect_menus(value, &handles, &mut found, "", &menu_key)?;
            for h in found {
                match out.iter_mut().find(|o| o.0 == h) {
                    Some(o) => {
                        if !o.1.contains(place) {
                            o.1.push(place);
                        }
                    }
                    None => out.push((h, vec![place])),
                }
            }
        }
    }
    if out.iter().any(|o| index_like(&o.0)) {
        return Err(back("a number-like menu handle (JS object key order)"));
    }
    let res = V::O(out.into_iter().map(|(h, ps)| (h, V::A(ps.into_iter().map(V::from).collect()))).collect());
    record_change(ctx, "navigation.themePlacements", &i, &res).await;
    Ok(res)
}

// ---- Variants' extra fields, the bulk editor's sheet ------------------------------------------

/// `metaobjects.variantMetafields` (`getMetafieldsForOwners('variant', ids)`), with the activity
/// row TS writes until #1918 reaches this branch.
pub async fn mo_variant_metafields(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_mo_variant_metafields"), &i)?;
    super::kit_batch3::metafield_read_access(ctx, "variant")?;
    let ids: Vec<Uuid> = dedupe(&uuid_list(&input, "variantIds")?);
    let definitions = super::kit_batch3::metafield_definition_rows(ctx, "variant").await?;
    let rows = if ids.is_empty() {
        Vec::new()
    } else {
        query_c(ctx, r#"select "metafield"."owner_id", "metafield"."definition_id"::text, "metafield"."value" from "metafield" where ("metafield"."owner_type"::text = 'variant' and "metafield"."owner_id" = any($1))"#, &[&ids]).await?
    };
    let mut values: Vec<(String, Vec<(String, V)>)> = ids.iter().map(|x| (x.to_string(), Vec::new())).collect();
    for r in &rows {
        let owner: Uuid = r.get(0);
        if let Some(v) = values.iter_mut().find(|v| v.0 == owner.to_string()) {
            super::put(&mut v.1, &r.get::<_, String>(1), super::cell(r, 2));
        }
    }
    let out = V::obj().set("definitions", V::A(definitions)).set("values", V::O(values.into_iter().map(|(k, f)| (k, V::O(f))).collect())).build();
    record_change(ctx, "metaobjects.variantMetafields", &i, &out).await;
    Ok(out)
}

/// `previewText`: a Lexical document's text, blocks joined by spaces, at most 400 characters.
fn preview_text(doc: Option<&Value>) -> R<String> {
    let cut = |s: &str| js_slice(s, 400).ok_or_else(|| back("description cut inside an emoji"));
    match doc {
        Some(Value::String(s)) => cut(s),
        Some(d) => {
            fn walk(n: &Value, out: &mut String) {
                let Value::Object(o) = n else { return };
                if let Some(Value::String(t)) = o.get("text") {
                    out.push_str(t);
                }
                if let Some(Value::Array(cs)) = o.get("children") {
                    for c in cs {
                        walk(c, out);
                    }
                    out.push(' ');
                }
            }
            let mut out = String::new();
            if let Some(root) = d.get("root") {
                walk(root, &mut out);
            }
            let folded = fold_ws(&out);
            cut(super::ai_client::js_trim(&folded))
        }
        None => Ok(String::new()),
    }
}

/// `products.bulkEditSheet` (`loadBulkEditSheet`): every live variant of the chosen products,
/// stock per location, the manual collections.
pub async fn products_bulk_edit_sheet(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_bulk_edit_sheet"), &i)?;
    let ids = uuid_list(&input, "ids")?;
    let locations = super::kit::rows(ctx, r#"select "id"::text as "id", "name" as "name", "is_default" as "isDefault" from "location" where "location"."active" = true order by "location"."name" asc"#, &[]).await?;
    let collections = super::kit::rows(ctx, r#"select "id"::text as "id", "title" as "title" from "collection" where "collection"."kind" = 'manual' order by "collection"."title" asc"#, &[]).await?;
    let links = query_c(
        ctx,
        r#"select "collection_product"."product_id"::text, "collection_product"."collection_id"::text from "collection_product" inner join "collection" on "collection"."id" = "collection_product"."collection_id" where ("collection_product"."product_id" = any($1) and "collection"."kind" = 'manual')"#,
        &[&ids],
    )
    .await?;
    let variants = query_c(
        ctx,
        r#"select "variant"."id"::text as "variantId", "product"."id"::text as "productId", "product"."title" as "title", "product"."status" as "status", "product"."vendor" as "vendor", "product"."product_type" as "productType", "product"."tags" as "tags", "product"."handle" as "handle", "product"."description" as "description", "product"."seo_title" as "seoTitle", "product"."seo_description" as "seoDescription", "product"."featured" as "featured", "product"."tax_included" as "taxIncluded", "product"."template_suffix" as "templateSuffix", "variant"."title" as "variantTitle", "variant"."price_paise" as "pricePaise", "variant"."mrp_paise" as "mrpPaise", "variant"."cost_paise" as "costPaise", "variant"."sku" as "sku", "variant"."barcode" as "barcode", "variant"."weight_grams" as "weightGrams", "variant"."hs_code" as "hsCode", "variant"."gst_rate_percent" as "gstRatePercent", "variant"."track_inventory" as "trackInventory", "variant"."country_of_origin" as "countryOfOrigin", "variant"."package_length_cm" as "packageLengthCm", "variant"."package_width_cm" as "packageWidthCm", "variant"."package_height_cm" as "packageHeightCm"
           from "variant" inner join "product" on "product"."id" = "variant"."product_id"
           where ("product"."id" = any($1) and "variant"."archived_at" is null and "product"."is_system_test" = false)
           order by "product"."title" asc, "product"."id" asc, "variant"."position" asc, "variant"."id" asc limit 501"#,
        &[&ids],
    )
    .await?;
    let truncated = variants.len() > 500;
    let rows = &variants[..variants.len().min(500)];
    let vids: Vec<Uuid> = rows.iter().map(|r| r.get::<_, String>(0).parse().unwrap_or_default()).collect();
    let levels = if vids.is_empty() {
        Vec::new()
    } else {
        query_c(ctx, r#"select "variant_id"::text, "location_id"::text, "on_hand"::int8 from "inventory_level" where "inventory_level"."variant_id" = any($1)"#, &[&vids]).await?
    };
    let mut stock: Vec<(String, Vec<(String, V)>)> = Vec::new();
    for l in &levels {
        let Some(loc) = l.get::<_, Option<String>>(1) else { continue };
        let vid: String = l.get(0);
        let n: i64 = l.get(2);
        match stock.iter_mut().find(|s| s.0 == vid) {
            Some(s) => super::put(&mut s.1, &loc, n),
            None => stock.push((vid, vec![(loc, V::I(n))])),
        }
    }
    let mut in_cols: Vec<(String, Vec<V>)> = Vec::new();
    for l in &links {
        let (p, c): (String, String) = (l.get(0), l.get(1));
        match in_cols.iter_mut().find(|x| x.0 == p) {
            Some(x) => x.1.push(V::S(c)),
            None => in_cols.push((p, vec![V::S(c)])),
        }
    }
    let mut out_rows = Vec::new();
    for r in rows {
        let V::O(fields) = super::kit::obj(r) else { continue };
        let desc: Option<Value> = r.get(8);
        let mut kept: Vec<(String, V)> = fields.into_iter().filter(|(k, _)| k != "description").collect();
        let pid: String = r.get(1);
        let vid: String = r.get(0);
        kept.push(("descriptionText".into(), V::S(preview_text(desc.as_ref())?)));
        kept.push(("collectionIds".into(), V::A(in_cols.iter().find(|x| x.0 == pid).map(|x| x.1.clone()).unwrap_or_default())));
        kept.push(("stock".into(), V::O(stock.iter().find(|s| s.0 == vid).map(|s| s.1.clone()).unwrap_or_default())));
        out_rows.push(V::O(kept));
    }
    let out = V::obj().set("locations", V::A(locations)).set("collections", V::A(collections)).set("rows", V::A(out_rows)).set("truncated", truncated).build();
    record_change(ctx, "products.bulkEditSheet", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_cells() {
        assert_eq!(display_name("  asha   kumar ").ok(), Some("asha K.".to_string()));
        assert_eq!(display_name("Asha").ok(), Some("Asha".to_string()));
        assert_eq!(csv_q("=1"), "\"'=1\"");
        assert_eq!(csv_q("a\"b"), "\"a\"\"b\"");
        assert_eq!(encode_uri_component("a b/ç"), "a%20b%2F%C3%A7");
    }

    #[test]
    fn quarters() {
        let (f, t) = quarter_range(2026, 4).unwrap_or_default();
        assert_eq!(iso(f), "2026-12-31T18:30:00.000Z");
        assert_eq!(iso(t), "2027-03-31T18:30:00.000Z");
    }

    #[test]
    fn ab_maths() {
        // 10 and 30 orders of Rs 100 among 200 visitors each: squares = orders * 100^2.
        let a = Arm { visitors: 200, orders: 10, revenue: 100_000, squares: 100_000.0 };
        let b = Arm { visitors: 200, orders: 30, revenue: 300_000, squares: 300_000.0 };
        assert!(two_sided_p(revenue_z(&a, &b)) < 0.05);
        assert_eq!(per_visitor(&a), 500);
    }
}
