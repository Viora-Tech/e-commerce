//! What the order page reads about returns and warranty claims, ported from `@commerce/core`
//! returns: the store's return rules (`parseReturnPolicy` over `store.returns`), the return
//! window (`orderReturnState` → `returnEligibility`, with `deliveredAtFor`, `alreadyReturning` and
//! the lines' sent quantities) and each item's cover (`warrantyState`: `coverStart`,
//! `warrantyRuleRows`, `aftercareRuleFor`, `warrantyEndsAt`). Read-only.
//!
//! The policy check is `ReturnPolicySchema` field by field: a stored value the schema refuses makes
//! TS use every default (returns on, 7 days, warranty and exchanges off), so Rust does the same.
//! `Unsure` (the page hands back) is a value Rust cannot read the way JavaScript would: a date
//! string that is not RFC 3339, a reason with unusual white space.

use crate::pages::data::db::Tx;
use crate::AnyErr;
use chrono::{DateTime, Datelike, Duration, NaiveDate, Offset, TimeZone, Utc};
use chrono_tz::Tz;
use serde_json::{Map, Value as Json};
use std::collections::HashMap;
use uuid::Uuid;

/// A value Rust is not sure it reads as TS does: the page hands back.
#[derive(Debug, PartialEq)]
pub struct Unsure(pub &'static str);

// ---- The policy (`ReturnPolicySchema`) ----

/// The parts of `ReturnPolicy` the order page reads.
#[derive(Clone, Debug, PartialEq)]
pub struct Policy {
    pub enabled: bool,
    pub window_days: i64,
    pub exchanges: bool,
    /// `exchange.windowDays`: days after delivery a shopper can ask for a swap.
    pub exchange_window_days: i64,
    /// The rest of `exchange`: the free ones, the fee, when the new item goes and how long it is kept.
    pub exchange_rules: ExchangeRules,
    pub warranty: Warranty,
    pub self_cancel: bool,
    pub self_address: bool,
    /// `reasons`: the built-in codes the store takes, in `RETURN_REASONS` order.
    pub reasons: Vec<String>,
    /// `customReasons`: the store's own words, trimmed, each once.
    pub custom_reasons: Vec<String>,
}

/// `ExchangeRules` past `windowDays`.
#[derive(Clone, Debug, PartialEq)]
pub struct ExchangeRules {
    pub free_per_order: i64,
    pub fee_paise: i64,
    /// `arrives`, `picked_up` or `straight_away`.
    pub send_when: &'static str,
    pub hold_days: i64,
}

impl ExchangeRules {
    /// `exchangeFeePaise`: what the next exchange costs after `used` earlier ones.
    pub fn fee_after(&self, used: i64) -> i64 {
        if used < self.free_per_order { 0 } else { self.fee_paise }
    }
}

/// `WarrantyRules` as the order page reads them.
#[derive(Clone, Debug, PartialEq)]
pub struct Warranty {
    pub enabled: bool,
    pub length: i64,
    pub unit: String,
    pub ask_serial: bool,
    /// `proof.photos` / `proof.video`: what a claim must carry.
    pub proof_photos: bool,
    pub proof_video: bool,
    /// `limit`: at most `claims` claims in `months` months, when on.
    pub limit: Option<(i64, i64)>,
}

pub const DEFAULT_POLICY: Policy = Policy {
    enabled: true,
    window_days: 7,
    exchanges: false,
    exchange_window_days: 7,
    exchange_rules: ExchangeRules { free_per_order: 1, fee_paise: 9900, send_when: "arrives", hold_days: 7 },
    warranty: Warranty { enabled: false, length: 12, unit: String::new(), ask_serial: true, proof_photos: true, proof_video: true, limit: None },
    self_cancel: false,
    self_address: false,
    reasons: Vec::new(),
    custom_reasons: Vec::new(),
};

fn default_policy() -> Policy {
    let mut p = DEFAULT_POLICY;
    p.warranty.unit = "months".into();
    p.reasons = DEFAULT_REASONS.iter().map(|r| r.to_string()).collect();
    p
}

const RETURN_REASONS: [&str; 7] = ["damaged", "wrong_item", "not_as_described", "quality", "size", "changed_mind", "other"];

/// `DEFAULT_RETURN_REASONS`.
const DEFAULT_REASONS: [&str; 5] = ["damaged", "wrong_item", "not_as_described", "quality", "other"];

/// JavaScript's `trim()` on a reason `custom_reasons` already let through (no unusual white space).
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c == ' ' || c == '\t' || c == '\n' || c == '\r')
}

/// `z.number().int().min(lo).max(hi)`.
fn int_in(v: &Json, lo: f64, hi: f64) -> bool {
    v.as_f64().is_some_and(|n| n.fract() == 0.0 && n >= lo && n <= hi)
}

/// `z.number().min(lo).max(hi)`.
fn num_in(v: &Json, lo: f64, hi: f64) -> bool {
    v.as_f64().is_some_and(|n| n >= lo && n <= hi)
}

/// Each present key of `o` passes its check (absent: the default). Extra keys are stripped.
fn fields(o: &Map<String, Json>, checks: &[(&str, &dyn Fn(&Json) -> bool)]) -> bool {
    checks.iter().all(|(k, ok)| o.get(*k).is_none_or(|v| ok(v)))
}

/// `.prefault({})`: absent is the defaults; present must be an object whose fields pass.
fn sub(v: &Json, checks: &[(&str, &dyn Fn(&Json) -> bool)]) -> bool {
    v.as_object().is_some_and(|o| fields(o, checks))
}

fn is_bool(v: &Json) -> bool {
    v.is_boolean()
}

fn one_of(v: &Json, list: &[&str]) -> bool {
    v.as_str().is_some_and(|s| list.contains(&s))
}

fn reasons(v: &Json) -> bool {
    v.as_array().is_some_and(|a| !a.is_empty() && a.iter().all(|r| one_of(r, &RETURN_REASONS)))
}

/// `z.string().trim().min(1).max(60)`, at most 8. Err: white space JavaScript trims differently.
fn custom_reasons(v: &Json) -> Result<bool, Unsure> {
    let Some(a) = v.as_array() else { return Ok(false) };
    if a.len() > 8 {
        return Ok(false);
    }
    for r in a {
        let Some(s) = r.as_str() else { return Ok(false) };
        let t = js_trim(s);
        if t.chars().next().is_some_and(char::is_whitespace) || t.chars().last().is_some_and(char::is_whitespace) || t.contains('\u{feff}') {
            return Err(Unsure("account-order:returns-policy"));
        }
        let n = t.encode_utf16().count();
        if n < 1 || n > 60 {
            return Ok(false);
        }
    }
    Ok(true)
}

/// `parseReturnPolicy(store.returns)`.
pub fn parse_policy(raw: Option<&Json>) -> Result<Policy, Unsure> {
    let empty = Map::new();
    let o = match raw {
        None | Some(Json::Null) => &empty,
        Some(Json::Object(o)) => o,
        Some(_) => return Ok(default_policy()),
    };
    if let Some(c) = o.get("customReasons") {
        if !custom_reasons(c)? {
            return Ok(default_policy());
        }
    }
    let exchange = |v: &Json| {
        sub(v, &[
            ("windowDays", &|x| int_in(x, 1.0, 90.0)),
            ("freePerOrder", &|x| int_in(x, 0.0, 20.0)),
            ("feePaise", &|x| int_in(x, 0.0, 10_000_000.0)),
            ("sendWhen", &|x| one_of(x, &["arrives", "picked_up", "straight_away"])),
            ("holdDays", &|x| int_in(x, 1.0, 30.0)),
        ])
    };
    let warranty = |v: &Json| {
        sub(v, &[
            ("enabled", &is_bool),
            ("length", &|x| int_in(x, 0.0, 3650.0)),
            ("unit", &|x| one_of(x, &["days", "months", "years"])),
            ("askSerial", &is_bool),
            ("proof", &|x| sub(x, &[("photos", &is_bool), ("video", &is_bool), ("invoice", &is_bool)])),
            ("limit", &|x| sub(x, &[("enabled", &is_bool), ("claims", &|y| int_in(y, 1.0, 50.0)), ("months", &|y| int_in(y, 1.0, 36.0))])),
        ])
    };
    let auto = |v: &Json| sub(v, &[("enabled", &is_bool), ("reasons", &|x| x.as_array().is_some_and(|a| a.iter().all(|r| one_of(r, &RETURN_REASONS)))), ("maxValuePaise", &|x| int_in(x, 0.0, f64::MAX))]);
    let fee = |v: &Json| sub(v, &[("codPaise", &|x| int_in(x, 0.0, 10_000_000.0)), ("prepaidPercent", &|x| num_in(x, 0.0, 100.0))]);
    let self_service = |v: &Json| sub(v, &[("cancel", &is_bool), ("changeAddress", &is_bool)]);
    let nullable = |ok: &dyn Fn(&Json) -> bool, v: &Json| v.is_null() || ok(v);
    let google = |v: &Json| {
        nullable(
            &|g| {
                sub(g, &[
                    ("accepts", &is_bool),
                    ("windowDays", &|x| int_in(x, 1.0, 365.0)),
                    ("refundType", &|x| x.is_null() || one_of(x, &["full", "store_credit", "exchange"])),
                    ("returnMethod", &|x| x.is_null() || one_of(x, &["mail", "in_store", "kiosk"])),
                    ("returnFees", &|x| x.is_null() || one_of(x, &["free", "customer"])),
                ])
            },
            v,
        )
    };
    let ok = fields(o, &[
        ("enabled", &is_bool),
        ("windowDays", &|x| int_in(x, 1.0, 90.0)),
        ("reasons", &reasons),
        ("restockAutomatically", &is_bool),
        ("refundMethod", &|x| one_of(x, &["original", "store_credit"])),
        ("exchanges", &is_bool),
        ("exchange", &exchange),
        ("warranty", &warranty),
        ("autoApprove", &auto),
        ("reviewEvery", &is_bool),
        ("onePerOrder", &is_bool),
        ("unboxingVideo", &is_bool),
        ("showLink", &is_bool),
        ("refundFee", &fee),
        ("selfService", &self_service),
        ("shownToGoogle", &google),
    ]);
    if !ok {
        return Ok(default_policy());
    }
    let b = |v: Option<&Json>, d: bool| v.and_then(Json::as_bool).unwrap_or(d);
    let w = o.get("warranty");
    let ss = o.get("selfService");
    Ok(Policy {
        enabled: b(o.get("enabled"), true),
        window_days: o.get("windowDays").and_then(Json::as_f64).map_or(7, |n| n as i64),
        exchanges: b(o.get("exchanges"), false),
        exchange_window_days: o.get("exchange").and_then(|x| x.get("windowDays")).and_then(Json::as_f64).map_or(7, |n| n as i64),
        exchange_rules: {
            let x = o.get("exchange");
            let int = |k: &str, d: i64| x.and_then(|x| x.get(k)).and_then(Json::as_f64).map_or(d, |n| n as i64);
            ExchangeRules {
                free_per_order: int("freePerOrder", 1),
                fee_paise: int("feePaise", 9900),
                send_when: match x.and_then(|x| x.get("sendWhen")).and_then(Json::as_str) {
                    Some("picked_up") => "picked_up",
                    Some("straight_away") => "straight_away",
                    _ => "arrives",
                },
                hold_days: int("holdDays", 7),
            }
        },
        warranty: Warranty {
            enabled: b(w.and_then(|w| w.get("enabled")), false),
            length: w.and_then(|w| w.get("length")).and_then(Json::as_f64).map_or(12, |n| n as i64),
            unit: w.and_then(|w| w.get("unit")).and_then(Json::as_str).unwrap_or("months").to_string(),
            ask_serial: b(w.and_then(|w| w.get("askSerial")), true),
            proof_photos: b(w.and_then(|w| w.get("proof")).and_then(|p| p.get("photos")), true),
            proof_video: b(w.and_then(|w| w.get("proof")).and_then(|p| p.get("video")), true),
            limit: {
                let l = w.and_then(|w| w.get("limit"));
                let int = |k: &str, d: i64| l.and_then(|l| l.get(k)).and_then(Json::as_f64).map_or(d, |n| n as i64);
                b(l.and_then(|l| l.get("enabled")), false).then(|| (int("claims", 3), int("months", 12)))
            },
        },
        self_cancel: b(ss.and_then(|s| s.get("cancel")), false),
        self_address: b(ss.and_then(|s| s.get("changeAddress")), false),
        reasons: match o.get("reasons").and_then(Json::as_array) {
            Some(a) => RETURN_REASONS.iter().filter(|c| a.iter().any(|r| r.as_str() == Some(**c))).map(|c| c.to_string()).collect(),
            None => DEFAULT_REASONS.iter().map(|r| r.to_string()).collect(),
        },
        custom_reasons: {
            let mut out: Vec<String> = Vec::new();
            for r in o.get("customReasons").and_then(Json::as_array).map_or(&[][..], Vec::as_slice) {
                let t = js_trim(r.as_str().unwrap_or("")).to_string();
                if !out.contains(&t) {
                    out.push(t);
                }
            }
            out
        },
    })
}

// ---- Dates (`@commerce/dates`) ----

const DAY_MS: i64 = 86_400_000;

/// `zoneOffsetMs`: milliseconds to add to UTC to read the zone's wall clock at `at`.
fn offset_ms(at: DateTime<Utc>, tz: Tz) -> i64 {
    tz.offset_from_utc_datetime(&at.naive_utc()).fix().local_minus_utc() as i64 * 1000
}

fn from_ms(ms: i64) -> DateTime<Utc> {
    DateTime::from_timestamp_millis(ms).unwrap_or_default()
}

/// `dayKey`: the zone's calendar day of `at`.
fn day_key(at: DateTime<Utc>, tz: Tz) -> NaiveDate {
    from_ms(at.timestamp_millis() + offset_ms(at, tz)).date_naive()
}

/// `dayStart`: the instant the zone's calendar day starts (offset read at UTC midnight).
fn day_start(day: NaiveDate, tz: Tz) -> DateTime<Utc> {
    let utc = Utc.from_utc_datetime(&day.and_hms_opt(0, 0, 0).unwrap_or_default());
    from_ms(utc.timestamp_millis() - offset_ms(utc, tz))
}

/// `startOfDay(at, tz, days)`.
fn start_of_day(at: DateTime<Utc>, tz: Tz, days: i64) -> DateTime<Utc> {
    let wall = day_key(at, tz);
    let midnight = Utc.from_utc_datetime(&wall.and_hms_opt(0, 0, 0).unwrap_or_default()).timestamp_millis();
    from_ms(midnight + days * DAY_MS - offset_ms(at, tz))
}

/// `addMonths` on a civil day: the same day `months` later, or that month's last day.
fn add_months(from: NaiveDate, months: i64) -> NaiveDate {
    let total = from.year() as i64 * 12 + from.month0() as i64 + months;
    let (y, m0) = (total.div_euclid(12) as i32, total.rem_euclid(12) as u32);
    let first = NaiveDate::from_ymd_opt(y, m0 + 1, 1).unwrap_or(from);
    let last = (first + chrono::Months::new(1) - Duration::days(1)).day();
    NaiveDate::from_ymd_opt(y, m0 + 1, from.day().min(last)).unwrap_or(first)
}

/// `warrantyEndsAt`: `term` after the day cover started, to the end of that day in the zone.
pub fn warranty_ends_at(start: DateTime<Utc>, length: i64, unit: &str, tz: Tz) -> DateTime<Utc> {
    let from = day_key(start, tz);
    let day = if unit == "days" {
        day_key(start_of_day(day_start(from, tz), tz, length), tz)
    } else {
        add_months(from, if unit == "years" { length * 12 } else { length })
    };
    from_ms(start_of_day(day_start(day, tz), tz, 1).timestamp_millis() - 1)
}

/// `new Date(s)` for a stored ISO instant; Err for a string JavaScript may read another way.
pub fn js_instant(s: &str) -> Result<Option<DateTime<Utc>>, Unsure> {
    match DateTime::parse_from_rfc3339(s) {
        Ok(d) => Ok(Some(d.with_timezone(&Utc))),
        Err(_) => Err(Unsure("account-order:date")),
    }
}

// ---- Facts (`returns/order-facts.ts`) ----

/// One line as the return window and the cover read it.
#[derive(Clone, Debug)]
pub struct Line {
    pub id: Uuid,
    pub product_id: Uuid,
    pub quantity: i64,
    pub fulfilled: i64,
    pub gift_card: bool,
}

/// The order row's fields these read.
#[derive(Clone, Debug)]
pub struct OrderFacts {
    pub id: Uuid,
    pub status: String,
    pub delivered_at: Option<DateTime<Utc>>,
    pub placed_at: DateTime<Utc>,
    pub imported: bool,
    pub import_meta: Option<Json>,
}

pub(crate) async fn facts(tx: &Tx<'_>, id: Uuid) -> Result<Option<OrderFacts>, AnyErr> {
    let rows = tx.query("select id, status::text, delivered_at, placed_at, imported_from is not null, import_meta from \"order\" where id = $1", &[&id]).await?;
    Ok(rows.first().map(|r| OrderFacts { id: r.get(0), status: r.get(1), delivered_at: r.get(2), placed_at: r.get(3), imported: r.get(4), import_meta: r.get(5) }))
}

/// `deliveredAtFor`: "mark as delivered", else the courier's delivered scan, else when the
/// delivered shipment was last written.
pub async fn delivered_at(tx: &Tx<'_>, o: &OrderFacts) -> Result<Result<Option<DateTime<Utc>>, Unsure>, AnyErr> {
    if let Some(d) = o.delivered_at {
        return Ok(Ok(Some(d)));
    }
    let rows = tx.query("select tracking, updated_at from shipment where order_id = $1 and status = 'delivered' order by updated_at desc limit 1", &[&o.id]).await?;
    let Some(row) = rows.first() else { return Ok(Ok(None)) };
    let tracking: Option<Json> = row.get(0);
    let updated: DateTime<Utc> = row.get(1);
    let events = tracking.as_ref().and_then(|t| t.get("events")).and_then(Json::as_array).cloned().unwrap_or_default();
    let scan = events.iter().rev().find(|e| e.get("status").and_then(Json::as_str) == Some("delivered"));
    let Some(scan) = scan else { return Ok(Ok(Some(updated))) };
    let at = match scan.get("at") {
        Some(Json::String(s)) => match js_instant(s) {
            Ok(d) => d,
            Err(u) => return Ok(Err(u)),
        },
        _ => return Ok(Err(Unsure("account-order:date"))),
    };
    Ok(Ok(Some(at.filter(|d| d.timestamp_millis() > 0).unwrap_or(updated))))
}

/// `alreadyReturning`: units of each line in a live return, exchange or claim.
pub(crate) async fn already_returning(tx: &Tx<'_>, order: Uuid) -> Result<HashMap<Uuid, i64>, AnyErr> {
    let rows = tx
        .query(
            "select l.order_line_id, l.quantity::int8 from return_request_line l join return_request r on r.id = l.return_request_id \
             where r.order_id = $1 and r.kind in ('return', 'exchange', 'warranty') \
             and r.status in ('requested', 'approved', 'in_transit', 'received', 'resolved') \
             and (r.kind not in ('warranty') or r.status not in ('resolved') or r.resolution in ('refund', 'store_credit', 'exchange'))",
            &[&order],
        )
        .await?;
    let mut out = HashMap::new();
    for r in rows {
        *out.entry(r.get::<_, Uuid>(0)).or_insert(0) += r.get::<_, i64>(1);
    }
    Ok(out)
}

pub(crate) async fn lines(tx: &Tx<'_>, order: Uuid) -> Result<Vec<Line>, AnyErr> {
    Ok(tx
        .query(
            "select l.id, v.product_id, l.quantity::int8, l.fulfilled_quantity::int8, l.gift_card from order_line l \
             join variant v on v.id = l.variant_id where l.order_id = $1 order by l.id asc",
            &[&order],
        )
        .await?
        .iter()
        .map(|r| Line { id: r.get(0), product_id: r.get(1), quantity: r.get(2), fulfilled: r.get(3), gift_card: r.get(4) })
        .collect())
}

// ---- The return window (`returnEligibility`) ----

/// `Eligibility` as the page reads it.
#[derive(Clone, Debug, PartialEq)]
pub struct Eligibility {
    pub open: bool,
    pub why: &'static str,
    pub closes_at: Option<DateTime<Utc>>,
    pub days_left: Option<i64>,
}

pub fn eligibility(policy: &Policy, status: &str, delivered: Option<DateTime<Utc>>, lines: &[Line], returning: &HashMap<Uuid, i64>, now: DateTime<Utc>) -> Eligibility {
    let left: Vec<i64> = lines.iter().map(|l| returnable(l, returning)).collect();
    let closes_at = delivered.map(|d| from_ms(d.timestamp_millis() + policy.window_days * DAY_MS));
    let days_left = closes_at.map(|c| ((c.timestamp_millis() - now.timestamp_millis()) as f64 / DAY_MS as f64).floor().max(0.0) as i64);
    let closed = |why| Eligibility { open: false, why, closes_at, days_left };
    if !policy.enabled {
        return closed("disabled");
    }
    if status == "cancelled" || status == "draft" {
        return closed("cancelled");
    }
    let Some(c) = closes_at else { return closed("not_delivered") };
    if now > c {
        return closed("window_closed");
    }
    if !left.iter().any(|n| *n > 0) {
        return closed("nothing_left");
    }
    Eligibility { open: true, why: "ok", closes_at, days_left }
}

// ---- Warranty cover (`warrantyState`) ----

/// One item's cover as the help column reads it.
#[derive(Clone, Debug, PartialEq)]
pub struct CoverLine {
    pub id: Uuid,
    /// The rule's (or the store's) "Ask for the serial number".
    pub ask_serial: bool,
    pub ends_at: Option<DateTime<Utc>>,
    pub covered: bool,
    pub claimable: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Cover {
    pub open: bool,
    /// No delivery day on record: cover counts from the order day (`startFrom === 'ordered'`).
    pub from_order: bool,
    pub lines: Vec<CoverLine>,
}

/// A `warranty_rule` row.
#[derive(Clone, Debug)]
pub struct Rule {
    pub kind: String,
    pub brand: Option<String>,
    pub product: Option<Uuid>,
    pub collection: Option<Uuid>,
    pub length: Option<i64>,
    pub unit: Option<String>,
    pub ask_serial: bool,
}

/// `aftercareRuleFor(...).term`: (length, unit) or no warranty.
pub fn term_for(w: &Warranty, rules: &[Rule], product: Uuid, brand: Option<&str>, collections: &[Uuid]) -> Option<(i64, String)> {
    rule_for(w, rules, product, brand, collections).0
}

/// `warrantyFor`: the term and whether the serial number is asked.
pub fn rule_for(w: &Warranty, rules: &[Rule], product: Uuid, brand: Option<&str>, collections: &[Uuid]) -> (Option<(i64, String)>, bool) {
    let brand = brand.map(|b| b.trim().to_lowercase());
    let rule = rules
        .iter()
        .find(|r| r.kind == "product" && r.product == Some(product))
        .or_else(|| rules.iter().find(|r| r.kind == "collection" && r.collection.is_some_and(|c| collections.contains(&c))))
        .or_else(|| brand.as_ref().filter(|b| !b.is_empty()).and_then(|b| rules.iter().find(|r| r.kind == "brand" && r.brand.as_ref().map(|x| x.trim().to_lowercase()).as_ref() == Some(b))));
    let (length, unit, ask) = match rule {
        Some(r) => (r.length, r.unit.clone(), r.ask_serial),
        None => (Some(w.length), Some(w.unit.clone()), w.ask_serial),
    };
    let term = match (length, unit) {
        (Some(l), Some(u)) if l > 0 && !u.is_empty() => Some((l, u)),
        _ => None,
    };
    (term, ask)
}

/// `firstOrderOf`: the order this one replaced, back to the first (at most 10 steps).
pub(crate) async fn first_order_of(tx: &Tx<'_>, order: Uuid) -> Result<Uuid, AnyErr> {
    let mut seen = vec![order];
    let mut at = order;
    for _ in 0..10 {
        let rows = tx.query("select order_id from return_request where exchange_order_id = $1 and kind in ('exchange', 'warranty') limit 1", &[&at]).await?;
        let Some(r) = rows.first() else { break };
        let from: Uuid = r.get(0);
        if seen.contains(&from) {
            break;
        }
        at = from;
        seen.push(at);
    }
    Ok(at)
}

/// `importedDelivered`.
fn imported_delivered(meta: Option<&Json>) -> bool {
    let Some(m) = meta else { return false };
    m.get("deliveryStatuses").and_then(Json::as_array).is_some_and(|a| a.iter().any(|s| s.as_str() == Some("delivered")))
        || m.get("fulfillmentStatus").and_then(Json::as_str).is_some_and(|s| s.to_lowercase() == "fulfilled")
}

/// `warrantyState(ctx, orderId)` as the help column reads it.
pub async fn cover(tx: &Tx<'_>, policy: &Policy, o: &OrderFacts, now: DateTime<Utc>) -> Result<Result<Cover, Unsure>, AnyErr> {
    let first_id = first_order_of(tx, o.id).await?;
    let inherited = first_id != o.id;
    let start = if inherited { facts(tx, first_id).await?.unwrap_or_else(|| o.clone()) } else { o.clone() };
    let delivered = match delivered_at(tx, &start).await? {
        Ok(d) => d,
        Err(u) => return Ok(Err(u)),
    };
    let (starts_at, from_delivery) = (delivered.unwrap_or(start.placed_at), delivered.is_some());
    let rules: Vec<Rule> = tx
        .query("select kind, brand, product_id, collection_id, length::int8, unit, ask_serial from warranty_rule where store_id = $1 order by created_at asc, id asc", &[&tx.store])
        .await?
        .iter()
        .map(|r| Rule { kind: r.get(0), brand: r.get(1), product: r.get(2), collection: r.get(3), length: r.get(4), unit: r.get(5), ask_serial: r.get(6) })
        .collect();
    let lines = lines(tx, o.id).await?;
    let returning = already_returning(tx, o.id).await?;
    let reached = if inherited {
        match delivered_at(tx, o).await? {
            Ok(d) => d,
            Err(u) => return Ok(Err(u)),
        }
    } else {
        None
    };
    let tz_name: Option<String> = tx.query("select timezone from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    let tz_name = tz_name.filter(|t| !t.is_empty()).unwrap_or_else(|| "Asia/Kolkata".into());
    let Ok(tz) = tz_name.parse::<Tz>() else { return Ok(Err(Unsure("account-order:time-zone"))) };
    let mut products: Vec<Uuid> = lines.iter().map(|l| l.product_id).collect();
    products.sort();
    products.dedup();
    let brands: HashMap<Uuid, Option<String>> = if products.is_empty() {
        HashMap::new()
    } else {
        tx.query("select id, vendor from product where id = any($1)", &[&products]).await?.iter().map(|r| (r.get(0), r.get(1))).collect()
    };
    let mut collections: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    if rules.iter().any(|r| r.kind == "collection") && !products.is_empty() {
        for r in tx.query("select product_id, collection_id from collection_product where store_id = $1 and product_id = any($2)", &[&tx.store, &products]).await? {
            collections.entry(r.get(0)).or_default().push(r.get(1));
        }
    }
    let views: Vec<CoverLine> = lines
        .iter()
        .filter(|l| !l.gift_card)
        .map(|l| {
            let brand = brands.get(&l.product_id).cloned().flatten().filter(|b| !b.is_empty());
            let (term, ask_serial) = rule_for(&policy.warranty, &rules, l.product_id, brand.as_deref(), collections.get(&l.product_id).map_or(&[][..], |v| v.as_slice()));
            let ends_at = term.map(|(len, unit)| warranty_ends_at(starts_at, len, &unit, tz));
            let sent = if o.imported { l.quantity } else { l.fulfilled.min(l.quantity) };
            CoverLine { id: l.id, ask_serial, ends_at, covered: ends_at.is_some_and(|e| now <= e), claimable: (sent - returning.get(&l.id).copied().unwrap_or(0)).max(0) }
        })
        .collect();
    let live = o.status != "cancelled" && o.status != "draft";
    let arrived = if inherited { reached.is_some() } else { from_delivery };
    let open = policy.warranty.enabled && live && (arrived || (o.imported && imported_delivered(o.import_meta.as_ref()))) && views.iter().any(|l| l.covered && l.claimable > 0);
    Ok(Ok(Cover { open, from_order: !from_delivery, lines: views }))
}

// ---- The exchange window (`exchangeState`) ----

/// `ExchangeState` as the help column reads it (`why`, `closesAt`).
#[derive(Clone, Debug, PartialEq)]
pub struct Exchange {
    pub why: &'static str,
    pub closes_at: Option<DateTime<Utc>>,
}

/// `returnEligibility`'s per-line `returnable`: units sent and not already in a live request
/// (gift cards never go back).
pub(crate) fn returnable(l: &Line, returning: &HashMap<Uuid, i64>) -> i64 {
    if l.gift_card {
        return 0;
    }
    let shipped = l.fulfilled.min(l.quantity).max(0);
    (shipped - returning.get(&l.id).copied().unwrap_or(0)).max(0)
}

/// `exchangeState` (`returns/exchange.ts`) without what only the exchange form reads: the return
/// window over `exchange.windowDays`, on only while exchanges are on and the order was not brought
/// over from elsewhere; `nothing_to_swap` when no line left to send back has a swap
/// (`swapChoices`).
pub fn exchange(policy: &Policy, o: &OrderFacts, delivered: Option<DateTime<Utc>>, lines: &[Line], returning: &HashMap<Uuid, i64>, swappable: &[Uuid], now: DateTime<Utc>) -> Exchange {
    let mut p = policy.clone();
    p.enabled = policy.exchanges && !o.imported;
    p.window_days = policy.exchange_window_days;
    let e = eligibility(&p, &o.status, delivered, lines, returning, now);
    let open = lines.iter().any(|l| swappable.contains(&l.id) && returnable(l, returning) > 0);
    let why = if e.why == "ok" && !open { "nothing_to_swap" } else { e.why };
    Exchange { why, closes_at: e.closes_at }
}

/// `swapChoices`' lines: the order's lines (not gift cards, product active) whose product has
/// another variant, not archived, at the current variant's price (a null price matches nothing).
async fn swappable(tx: &Tx<'_>, order: Uuid) -> Result<Vec<Uuid>, AnyErr> {
    Ok(tx
        .query(
            "select l.id from order_line l join variant v on v.id = l.variant_id join product p on p.id = v.product_id \
             where l.order_id = $1 and l.gift_card = false and p.status = 'active' \
             and exists (select 1 from variant w where w.product_id = v.product_id and w.archived_at is null \
             and w.id <> l.variant_id and w.price_paise is not null and w.price_paise = v.price_paise)",
            &[&order],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect())
}

/// The order's facts, return window, (exchanges on) exchange window and (warranty claims on) cover.
pub struct Aftercare {
    pub eligibility: Eligibility,
    pub exchange: Option<Exchange>,
    pub cover: Option<Cover>,
}

pub async fn load(tx: &Tx<'_>, policy: &Policy, order: Uuid, now: DateTime<Utc>) -> Result<Result<Aftercare, Unsure>, AnyErr> {
    let Some(o) = facts(tx, order).await? else { return Ok(Err(Unsure("account-order:not-found"))) };
    let delivered = match delivered_at(tx, &o).await? {
        Ok(d) => d,
        Err(u) => return Ok(Err(u)),
    };
    let lines = lines(tx, order).await?;
    let returning = already_returning(tx, order).await?;
    let eligibility = eligibility(policy, &o.status, delivered, &lines, &returning, now);
    let exchange = if policy.exchanges {
        let swaps = swappable(tx, order).await?;
        Some(exchange(policy, &o, delivered, &lines, &returning, &swaps, now))
    } else {
        None
    };
    let cover = if policy.warranty.enabled {
        match cover(tx, policy, &o, now).await? {
            Ok(c) => Some(c),
            Err(u) => return Ok(Err(u)),
        }
    } else {
        None
    };
    Ok(Ok(Aftercare { eligibility, exchange, cover }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn at(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc)
    }

    #[test]
    fn policy_defaults_and_refusals() {
        assert_eq!(parse_policy(None).unwrap(), default_policy());
        assert_eq!(parse_policy(Some(&json!("x"))).unwrap(), default_policy());
        let p = parse_policy(Some(&json!({"enabled": false, "warranty": {"enabled": true, "length": 24, "unit": "months"}, "selfService": {"cancel": true}}))).unwrap();
        assert!(!p.enabled && p.warranty.enabled && p.warranty.length == 24 && p.self_cancel && !p.self_address);
        // One refused field: every default (returns on again).
        let bad = parse_policy(Some(&json!({"enabled": false, "windowDays": 91}))).unwrap();
        assert_eq!(bad, default_policy());
        assert_eq!(parse_policy(Some(&json!({"enabled": false, "reasons": []}))).unwrap(), default_policy());
        assert_eq!(parse_policy(Some(&json!({"enabled": false, "warranty": {"unit": "weeks"}}))).unwrap(), default_policy());
        assert_eq!(parse_policy(Some(&json!({"enabled": false, "customReasons": ["  "]}))).unwrap(), default_policy());
        assert!(!parse_policy(Some(&json!({"enabled": false, "customReasons": [" Too big "], "extra": 1}))).unwrap().enabled);
        assert_eq!(parse_policy(Some(&json!({"customReasons": ["\u{a0}x"]}))), Err(Unsure("account-order:returns-policy")));
        // The local store's saved rules.
        let local = json!({"enabled": true, "reasons": ["damaged", "wrong_item", "not_as_described", "quality", "other"], "exchange": {"feePaise": 9900, "holdDays": 7, "sendWhen": "arrives", "windowDays": 7, "freePerOrder": 1}, "warranty": {"unit": "months", "proof": {"video": true, "photos": true, "invoice": false}, "length": 12, "enabled": true, "askSerial": true}, "exchanges": false, "windowDays": 7, "autoApprove": {"enabled": false, "reasons": ["damaged", "wrong_item"], "maxValuePaise": 0}, "refundMethod": "original", "customReasons": [], "restockAutomatically": true});
        let p = parse_policy(Some(&local)).unwrap();
        assert!(p.enabled && p.warranty.enabled && !p.exchanges && p.window_days == 7);
    }

    /// Values from `warrantyEndsAt` in TS (bun, `@commerce/core` returns/aftercare-rules.ts).
    #[test]
    fn warranty_end_matches_ts() {
        let ist: Tz = "Asia/Kolkata".parse().unwrap();
        let ny: Tz = "America/New_York".parse().unwrap();
        let cases = [
            ("2026-12-24T09:12:00.000Z", 12, "months", ist, "2027-12-24T18:29:59.999Z"),
            ("2026-01-31T20:00:00.000Z", 1, "months", ist, "2026-03-01T18:29:59.999Z"),
            ("2026-01-31T10:00:00.000Z", 1, "months", ist, "2026-02-28T18:29:59.999Z"),
            ("2026-12-24T20:00:00.000Z", 10, "days", ist, "2027-01-04T18:29:59.999Z"),
            ("2024-02-29T10:00:00.000Z", 1, "years", ist, "2025-02-28T18:29:59.999Z"),
            ("2026-03-01T03:00:00.000Z", 30, "days", ny, "2026-03-31T03:59:59.999Z"),
            ("2026-10-31T12:00:00.000Z", 6, "months", ny, "2027-05-01T03:59:59.999Z"),
            ("2026-06-15T12:00:00.000Z", 2, "weeks", ist, "2026-08-15T18:29:59.999Z"),
        ];
        for (start, len, unit, tz, want) in cases {
            assert_eq!(warranty_ends_at(at(start), len, unit, tz), at(want), "{start} {len} {unit}");
        }
    }

    #[test]
    fn window_rules() {
        let p = default_policy();
        let l = |q, f| Line { id: Uuid::nil(), product_id: Uuid::nil(), quantity: q, fulfilled: f, gift_card: false };
        let none = HashMap::new();
        let now = at("2026-12-28T10:00:00Z");
        let e = eligibility(&p, "open", Some(at("2026-12-24T09:12:00Z")), &[l(1, 1)], &none, now);
        assert_eq!((e.open, e.why, e.days_left), (true, "ok", Some(2)));
        assert_eq!(e.closes_at, Some(at("2026-12-31T09:12:00Z")));
        assert_eq!(eligibility(&p, "open", None, &[l(1, 1)], &none, now).why, "not_delivered");
        assert_eq!(eligibility(&p, "cancelled", None, &[l(1, 1)], &none, now).why, "cancelled");
        assert_eq!(eligibility(&p, "open", Some(at("2026-12-01T00:00:00Z")), &[l(1, 1)], &none, now).why, "window_closed");
        assert_eq!(eligibility(&p, "open", Some(at("2026-12-24T00:00:00Z")), &[l(1, 0)], &none, now).why, "nothing_left");
        let mut off = default_policy();
        off.enabled = false;
        assert_eq!(eligibility(&off, "cancelled", None, &[], &none, now).why, "disabled");
    }

    #[test]
    fn exchange_rules() {
        let mut p = default_policy();
        p.exchanges = true;
        p.exchange_window_days = 14;
        let id = Uuid::from_u128(7);
        let l = |q, f| Line { id, product_id: Uuid::nil(), quantity: q, fulfilled: f, gift_card: false };
        let o = |imported| OrderFacts { id: Uuid::nil(), status: "open".into(), delivered_at: None, placed_at: at("2026-12-20T00:00:00Z"), imported, import_meta: None };
        let none = HashMap::new();
        let now = at("2026-12-28T10:00:00Z");
        let d = Some(at("2026-12-20T09:00:00Z"));
        // 14 days, not the return window's 7.
        let e = exchange(&p, &o(false), d, &[l(1, 1)], &none, &[id], now);
        assert_eq!(e, Exchange { why: "ok", closes_at: Some(at("2027-01-03T09:00:00Z")) });
        assert_eq!(exchange(&p, &o(false), d, &[l(1, 1)], &none, &[], now).why, "nothing_to_swap");
        assert_eq!(exchange(&p, &o(true), d, &[l(1, 1)], &none, &[id], now).why, "disabled");
        // Nothing left to send back reads as such, not as nothing to swap.
        assert_eq!(exchange(&p, &o(false), d, &[l(1, 0)], &none, &[id], now).why, "nothing_left");
        assert_eq!(exchange(&p, &o(false), Some(at("2026-12-01T00:00:00Z")), &[l(1, 1)], &none, &[], now).why, "window_closed");
        assert_eq!(parse_policy(Some(&json!({"exchanges": true, "exchange": {"windowDays": 30}}))).unwrap().exchange_window_days, 30);
    }

    #[test]
    fn rule_order() {
        let w = Warranty { enabled: true, length: 12, unit: "months".into(), ask_serial: true, proof_photos: true, proof_video: true, limit: None };
        let (p, c) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let rule = |kind: &str, len: Option<i64>| Rule { kind: kind.into(), brand: Some(" ZeRo ".into()), product: Some(p), collection: Some(c), length: len, unit: Some("years".into()), ask_serial: false };
        assert_eq!(term_for(&w, &[], p, None, &[]), Some((12, "months".into())));
        assert_eq!(term_for(&w, &[rule("brand", Some(2))], p, Some("zero"), &[]), Some((2, "years".into())));
        assert_eq!(term_for(&w, &[rule("brand", Some(2)), rule("collection", Some(3))], p, Some("zero"), &[c]), Some((3, "years".into())));
        assert_eq!(term_for(&w, &[rule("collection", Some(3)), rule("product", Some(0))], p, None, &[c]), None);
        let none = Warranty { length: 0, ..w };
        assert_eq!(term_for(&none, &[], p, None, &[]), None);
    }
}
