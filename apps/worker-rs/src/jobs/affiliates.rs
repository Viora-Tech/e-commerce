//! affiliate-commissions: a copy of `createAffiliateCommissionSweep` (apps/worker/src/affiliates.ts)
//! with `approveDueCommissions`, `reverseCommission`, `lateReversal`, `earnsNow`, `tdsForCredit`,
//! `financialYearStart` (packages/plugin-affiliates) and `swappedNotReturned` (core returns).
//!
//! Money: TDS per approval must match TS to the paisa, and each approval / reversal writes the same
//! `affiliate.commission_approved` / `affiliate.commission_reversed` outbox row in the same
//! transaction. The store settings are read the way `parseAffiliateSettings` reads them: the whole
//! stored entry must pass the zod schema (store part + program rules), else every default applies
//! (`valid_settings` below copies each rule of that schema).

use std::collections::HashMap;
use crate::db::Cached;
use super::apps::installed_apps;
use super::prune::js_now;
use super::Ctx;
use crate::db::{store_ids, with_store};
use chrono::{DateTime, Datelike, Duration, NaiveDate, TimeZone, Utc};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

pub const AFFILIATES_ID: &str = "affiliates";
const IST_OFFSET_MS: i64 = 330 * 60_000;
const SETTLED: [&str; 3] = ["paid", "partially_refunded", "refunded"];

#[derive(Clone, Debug, PartialEq)]
pub struct Tds {
    pub enabled: bool,
    pub bp: i64,
    pub no_pan_bp: i64,
    pub threshold_paise: i64,
}

impl Default for Tds {
    fn default() -> Self {
        Tds { enabled: true, bp: 200, no_pan_bp: 2000, threshold_paise: 20_000_00 }
    }
}

/// `tdsForCredit`.
pub fn tds_for_credit(s: &Tds, year_credited: i64, year_tds: i64, credit: i64, has_pan: bool) -> i64 {
    if !s.enabled || credit <= 0 {
        return 0;
    }
    let total = year_credited + credit;
    if total <= s.threshold_paise {
        return 0;
    }
    let bp = if has_pan { s.bp } else { s.no_pan_bp };
    let due = js_round((total * bp) as f64 / 10_000.0) - year_tds;
    due.min(credit).max(0)
}

/// JS `Math.round` (halves go up).
pub fn js_round(x: f64) -> i64 {
    (x + 0.5).floor() as i64
}

/// `financialYearStart`: 1 April, midnight IST, of the Indian financial year `at` falls in.
pub fn financial_year_start(at: DateTime<Utc>) -> DateTime<Utc> {
    let wall = at + Duration::milliseconds(IST_OFFSET_MS);
    let year = if wall.month0() >= 3 { wall.year() } else { wall.year() - 1 };
    let midnight = Utc.from_utc_datetime(&NaiveDate::from_ymd_opt(year, 4, 1).unwrap().and_hms_opt(0, 0, 0).unwrap());
    midnight - Duration::milliseconds(IST_OFFSET_MS)
}

// ---- parseAffiliateSettings: the zod schema's rules ------------------------------------------

pub(crate) fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}
/// JS `String.prototype.trim` (Unicode white space plus the BOM).
pub(crate) fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
pub(crate) fn int_in(v: &Json, lo: i64, hi: i64) -> bool {
    match v.as_f64() {
        Some(f) if f.fract() == 0.0 && f.abs() <= 9_007_199_254_740_991.0 => (f as i64) >= lo && (f as i64) <= hi,
        _ => false,
    }
}
fn is_uuid(v: &Json) -> bool {
    let Some(s) = v.as_str() else { return false };
    if s == "00000000-0000-0000-0000-000000000000" || s == "ffffffff-ffff-ffff-ffff-ffffffffffff" {
        return true;
    }
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    for (i, c) in b.iter().enumerate() {
        let ok = match i {
            8 | 13 | 18 | 23 => *c == b'-',
            14 => (b'1'..=b'8').contains(c),
            19 => matches!(c, b'8' | b'9' | b'a' | b'b' | b'A' | b'B'),
            _ => c.is_ascii_hexdigit(),
        };
        if !ok {
            return false;
        }
    }
    true
}
pub(crate) fn one_of(v: &Json, options: &[&str]) -> bool {
    v.as_str().is_some_and(|s| options.contains(&s))
}
/// A string field: `trim` first when the schema trims, then the length rules.
pub(crate) fn string(v: &Json, trim: bool, min: usize, max: usize) -> bool {
    let Some(s) = v.as_str() else { return false };
    let s = if trim { js_trim(s) } else { s };
    let n = js_len(s);
    n >= min && n <= max
}
/// An optional field (zod `.default(..)`): absent is fine, present must pass.
pub(crate) fn opt(o: &Map<String, Json>, k: &str, ok: impl Fn(&Json) -> bool) -> bool {
    o.get(k).is_none_or(ok)
}
pub(crate) fn req(o: &Map<String, Json>, k: &str, ok: impl Fn(&Json) -> bool) -> bool {
    o.get(k).is_some_and(ok)
}
pub(crate) fn obj(v: &Json, ok: impl Fn(&Map<String, Json>) -> bool) -> bool {
    v.as_object().is_some_and(ok)
}
pub(crate) fn arr(v: &Json, max: usize, ok: impl Fn(&Json) -> bool) -> bool {
    v.as_array().is_some_and(|a| a.len() <= max && a.iter().all(ok))
}
pub(crate) fn bool_(v: &Json) -> bool {
    v.is_boolean()
}
/// `CommissionRuleSchema` (discriminated on `type`).
fn rule(v: &Json) -> bool {
    obj(v, |o| match o.get("type").and_then(Json::as_str) {
        Some("percent") => req(o, "bp", |x| int_in(x, 0, 10_000)),
        Some("flat") => req(o, "paise", |x| int_in(x, 0, 10_000_000)),
        _ => false,
    })
}
fn target_kind(v: &Json) -> bool {
    one_of(v, &["product", "collection"])
}

/// Whether the stored entry passes `AffiliateSettingsSchema` (store part + program rules).
pub fn valid_settings(raw: &Json) -> bool {
    obj(raw, |o| {
        opt(o, "active", bool_)
            && opt(o, "cookieDays", |v| int_in(v, 1, 30))
            && opt(o, "holdDays", |v| int_in(v, 0, 90))
            && opt(o, "minPayoutPaise", |v| int_in(v, 0, 10_000_000))
            && opt(o, "tds", |v| {
                obj(v, |t| {
                    opt(t, "enabled", bool_)
                        && opt(t, "bp", |x| int_in(x, 0, 10_000))
                        && opt(t, "noPanBp", |x| int_in(x, 0, 10_000))
                        && opt(t, "thresholdPaise", |x| int_in(x, 0, 1_000_000_00))
                        && opt(t, "section", |x| string(x, true, 0, 80))
                })
            })
            && opt(o, "gst", |v| obj(v, |g| opt(g, "enabled", bool_) && opt(g, "bp", |x| int_in(x, 0, 10_000))))
            && opt(o, "requirePanAboveThreshold", bool_)
            && opt(o, "autoEnrol", |v| {
                obj(v, |a| {
                    opt(a, "mode", |x| one_of(x, &["off", "invite"]))
                        && opt(a, "programId", |x| x.is_null() || is_uuid(x))
                        && opt(a, "minOrderPaise", |x| int_in(x, 0, 10_000_000))
                })
            })
            && opt(o, "fraud", |v| {
                obj(v, |f| {
                    opt(f, "couponSites", |x| arr(x, 100, |s| string(s, true, 3, 100)))
                        && opt(f, "spikeMultiple", |x| int_in(x, 2, 20))
                })
            })
            // ProgramRulesSchema
            && opt(o, "commission", rule)
            && opt(o, "overrides", |v| {
                arr(v, 200, |x| obj(x, |r| req(r, "target", target_kind) && req(r, "id", is_uuid) && opt(r, "label", |l| string(l, false, 0, 200)) && req(r, "rule", rule)))
            })
            && opt(o, "excludes", |v| arr(v, 200, |x| obj(x, |r| req(r, "target", target_kind) && req(r, "id", is_uuid) && opt(r, "label", |l| string(l, false, 0, 200)))))
            && opt(o, "levels", |v| arr(v, 10, |x| obj(x, |r| req(r, "minOrderPaise", |m| int_in(m, 0, 1_000_000_000_00)) && req(r, "rule", rule))))
            && opt(o, "scope", |v| one_of(v, &["first_order", "lifetime"]))
            && opt(o, "lifetimeDays", |v| int_in(v, 1, 3650))
            && opt(o, "approval", |v| one_of(v, &["auto", "manual"]))
            && opt(o, "coupon", |v| {
                obj(v, |c| {
                    opt(c, "enabled", bool_)
                        && opt(c, "bp", |x| int_in(x, 1, 10_000))
                        && opt(c, "appliesTo", |x| one_of(x, &["all", "products", "collections"]))
                        && opt(c, "targets", |x| {
                            arr(x, 200, |t| obj(t, |r| req(r, "target", target_kind) && req(r, "id", is_uuid) && opt(r, "label", |l| string(l, false, 0, 200)) && opt(r, "bp", |b| int_in(b, 1, 10_000))))
                        })
                })
            })
            && opt(o, "tiers", |v| arr(v, 10, |x| obj(x, |t| req(t, "name", |n| string(n, true, 1, 40)) && req(t, "minSalesPaise", |m| int_in(m, 0, 1_000_000_000_00)) && req(t, "bp", |b| int_in(b, 0, 10_000)))))
            && opt(o, "pitch", |v| string(v, false, 0, 2000))
            && opt(o, "terms", |v| string(v, false, 0, 10_000))
            && opt(o, "form", |v| {
                arr(v, 10, |x| {
                    obj(x, |f| {
                        req(f, "id", |i| i.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 32 && s.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')))
                            && req(f, "label", |l| string(l, true, 1, 120))
                            && opt(f, "kind", |k| one_of(k, &["text", "textarea", "url", "number", "select", "checkbox"]))
                            && opt(f, "required", bool_)
                            && opt(f, "options", |op| arr(op, 20, |s| string(s, true, 1, 80)))
                    })
                })
            })
    })
}

/// `loadAffiliateSettings(..).tds`: the stored entry's TDS when the whole entry is valid, else defaults.
pub fn tds_settings(apps: Option<&Json>) -> Tds {
    let raw = apps.and_then(|a| a.get("settings")).and_then(|s| s.get(AFFILIATES_ID)).cloned().unwrap_or(json!({}));
    // `parseAppsSettings` first: an unreadable store.apps is `{ installed: [] }` (no entry).
    let apps_ok = match apps {
        Some(Json::Object(o)) => o.get("settings").is_none_or(Json::is_object) && o.get("installed").is_none_or(|i| i.as_array().is_some_and(|a| a.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty())))),
        _ => false,
    };
    let raw = if apps_ok { raw } else { json!({}) };
    // `raw ?? {}`: a stored null reads as `{}`.
    let raw = if raw.is_null() { json!({}) } else { raw };
    if !valid_settings(&raw) {
        return Tds::default();
    }
    let d = Tds::default();
    let Some(t) = raw.get("tds") else { return d };
    let i = |k: &str, dv: i64| t.get(k).and_then(Json::as_f64).map(|f| f as i64).unwrap_or(dv);
    Tds {
        enabled: t.get("enabled").and_then(Json::as_bool).unwrap_or(d.enabled),
        bp: i("bp", d.bp),
        no_pan_bp: i("noPanBp", d.no_pan_bp),
        threshold_paise: i("thresholdPaise", d.threshold_paise),
    }
}

// ---- the sweep ---------------------------------------------------------------------------------

struct OrderFacts {
    status: String,
    fulfillment: String,
    payment_status: String,
    payment_method: Option<String>,
    checkout_paid: bool,
}

/// `lateReversal`.
fn late_reversal(o: &OrderFacts) -> Option<&'static str> {
    if o.status == "cancelled" {
        return Some("cancelled");
    }
    if o.fulfillment == "returned" {
        return Some("rto");
    }
    if o.payment_status == "refunded" {
        return Some("refunded");
    }
    None
}

/// `earnsNow`.
fn earns_now(o: &OrderFacts) -> bool {
    o.payment_method.as_deref() == Some("cod") || o.checkout_paid || SETTLED.contains(&o.payment_status.as_str())
}

/// `insertOutboxEvent` (no automation cause): app-made uuidv7 id.
pub async fn insert_outbox(tx: &Transaction<'_>, store: Uuid, kind: &str, payload: Json) -> anyhow::Result<()> {
    tx.exec("insert into outbox_event (id, store_id, type, payload) values ($1, $2, $3, $4)", &[&Uuid::now_v7(), &store, &kind, &payload]).await?;
    Ok(())
}

/// `swappedNotReturned`: every received/resolved return of the order was a size swap kept as one.
async fn swapped_not_returned(tx: &Transaction<'_>, order: Uuid) -> anyhow::Result<bool> {
    let rows = tx.q("select kind, resolution from return_request where order_id = $1 and status = any($2)", &[&order, &vec!["received", "resolved"]]).await?;
    Ok(!rows.is_empty()
        && rows.iter().all(|r| {
            let kind: String = r.get(0);
            let res: Option<String> = r.get(1);
            kind == "exchange" && res.as_deref().unwrap_or("exchange") == "exchange"
        }))
}

/// `reverseCommission`: true when a row was reversed.
async fn reverse_commission(tx: &Transaction<'_>, store: Uuid, order: Uuid, reason: &str) -> anyhow::Result<bool> {
    let Some(cur) = tx.q_opt("select id, status, payout_id, clawback_paise, commission_paise from affiliate_commission where order_id = $1 for update", &[&order]).await? else {
        return Ok(false);
    };
    let status: String = cur.get(1);
    if status == "reversed" {
        return Ok(false);
    }
    let in_payout = cur.get::<_, Option<Uuid>>(2).is_some();
    if !in_payout && !(status == "pending" || status == "approved") {
        return Ok(false);
    }
    let id: Uuid = cur.get(0);
    let clawback: i32 = cur.get(3);
    let commission: i32 = cur.get(4);
    let now = js_now();
    let row = tx
        .q_opt(
            "update affiliate_commission set status = 'reversed', reversed_at = $1, reversed_reason = $2, updated_at = $1, \
             clawback_paise = case when $3 then $4 else clawback_paise end where id = $5 returning affiliate_id, id",
            &[&now, &reason, &in_payout, &(clawback + commission), &id],
        )
        .await?;
    let Some(row) = row else { return Ok(false) };
    let (aff, cid): (Uuid, Uuid) = (row.get(0), row.get(1));
    insert_outbox(tx, store, "affiliate.commission_reversed", json!({ "affiliateId": aff.to_string(), "commissionId": cid.to_string(), "orderId": order.to_string() })).await?;
    Ok(true)
}

/// `approveDueCommissions`: (approved, reversed).
pub async fn approve_due(tx: &Transaction<'_>, store: Uuid, tds: &Tds, now: DateTime<Utc>) -> anyhow::Result<(u64, u64)> {
    let due = tx
        .q(
            "select id, affiliate_id, order_id, commission_paise, status, eligible_at, flag from affiliate_commission \
             where status = 'pending' and flag is null and eligible_at <= $1 order by eligible_at asc limit 500",
            &[&now],
        )
        .await?;
    let (mut approved, mut reversed) = (0, 0);
    let fy_start = financial_year_start(now);
    // Every due commission's order in one read (commission writes never touch the order).
    let order_ids: Vec<Uuid> = due.iter().map(|c| c.get(2)).collect();
    let mut orders: HashMap<Uuid, OrderFacts> = HashMap::new();
    if !order_ids.is_empty() {
        for r in tx
            .q("select id, status, fulfillment_status, payment_status, payment_method, checkout_paid_at is not null from \"order\" where id = any($1)", &[&order_ids])
            .await?
        {
            orders.insert(r.get(0), OrderFacts { status: r.get(1), fulfillment: r.get(2), payment_status: r.get(3), payment_method: r.get(4), checkout_paid: r.get(5) });
        }
    }
    for c in due {
        let (id, aff, order): (Uuid, Uuid, Uuid) = (c.get(0), c.get(1), c.get(2));
        let commission: i32 = c.get(3);
        // isDue: the query already holds it (pending, eligible, no flag).
        let o = orders.get(&order);
        let reason = match &o {
            Some(o) => late_reversal(o),
            None => Some("cancelled"),
        };
        let late = if reason == Some("rto") && swapped_not_returned(tx, order).await? { None } else { reason };
        if let Some(late) = late {
            if reverse_commission(tx, store, order, late).await? {
                reversed += 1;
            }
            continue;
        }
        if let Some(o) = &o {
            if !earns_now(o) {
                continue;
            }
        }
        // rust-api-ok: the year's TDS total grows with each approval, so commissions are read and approved one by one, as TS
        let has_pan = tx.q_opt("select has_pan from affiliate where id = $1", &[&aff]).await?.map(|r| r.get::<_, bool>(0)).unwrap_or(false);
        let year = tx
            .q_one(
                "select coalesce(sum(commission_paise), 0)::int, coalesce(sum(tds_paise), 0)::int from affiliate_commission \
                 where affiliate_id = $1 and status = any($2) and approved_at >= $3",
                &[&aff, &vec!["approved", "paid"], &fy_start],
            )
            .await?;
        let (credited, year_tds): (i32, i32) = (year.get(0), year.get(1));
        let tds_paise = tds_for_credit(tds, credited as i64, year_tds as i64, commission as i64, has_pan) as i32;
        let row = tx
            .q_opt(
                "update affiliate_commission set status = 'approved', approved_at = $1, tds_paise = $2, updated_at = $1 \
                 where id = $3 and status = 'pending' returning id",
                &[&now, &tds_paise, &id],
            )
            .await?;
        if row.is_none() {
            continue;
        }
        approved += 1;
        insert_outbox(tx, store, "affiliate.commission_approved", json!({ "affiliateId": aff.to_string(), "commissionId": id.to_string(), "orderId": order.to_string() })).await?;
    }
    Ok((approved, reversed))
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = store_ids(&ctx.pool, "select stores_with_due_affiliate_commissions() as id", &[]).await?;
    let (mut approved, mut reversed) = (0, 0);
    for store in &stores {
        let out: anyhow::Result<(u64, u64)> = async {
            if !installed_apps(ctx, store).await?.iter().any(|a| a == AFFILIATES_ID) {
                return Ok((0, 0));
            }
            let sid: Uuid = store.parse()?;
            with_store(&ctx.pool, store, move |tx| {
                async move {
                    // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
                    let apps: Option<Json> = tx.q_opt("select apps from store where id = $1", &[&sid]).await?.and_then(|r| r.get(0));
                    let tds = tds_settings(apps.as_ref());
                    approve_due(tx, sid, &tds, js_now()).await
                }
                .boxed()
            })
            .await
        }
        .await;
        match out {
            Ok((a, r)) => {
                approved += a;
                reversed += r;
            }
            Err(e) => eprintln!("affiliate commission sweep failed {store}: {e:#}"),
        }
    }
    if approved > 0 || reversed > 0 {
        eprintln!("affiliate commissions approved {approved} reversed {reversed}");
    }
    Ok(json!({ "stores": stores.len(), "approved": approved, "reversed": reversed }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tds_catches_up_over_the_threshold() {
        let s = Tds::default();
        assert_eq!(tds_for_credit(&s, 0, 0, 10_000_00, true), 0);
        // 15k earlier + 10k now = 25k > 20k: 2% of 25k = 500, nothing deducted yet.
        assert_eq!(tds_for_credit(&s, 15_000_00, 0, 10_000_00, true), 500_00);
        // No PAN: 20% of 25k = 5000, capped at the credit itself? 5000 < 10000.
        assert_eq!(tds_for_credit(&s, 15_000_00, 0, 10_000_00, false), 5_000_00);
        // 30,001 at 2% = 600.02: 2 paise more than already deducted.
        assert_eq!(tds_for_credit(&s, 30_000_00, 600_00, 1_00, true), 2);
        assert_eq!(tds_for_credit(&Tds { enabled: false, ..s.clone() }, 30_000_00, 0, 1_000_00, true), 0);
    }

    #[test]
    fn financial_year_starts_1_april_ist() {
        let at = Utc.with_ymd_and_hms(2026, 3, 31, 18, 29, 0).unwrap();
        assert_eq!(financial_year_start(at), Utc.with_ymd_and_hms(2025, 3, 31, 18, 30, 0).unwrap());
        let at = Utc.with_ymd_and_hms(2026, 3, 31, 18, 30, 0).unwrap();
        assert_eq!(financial_year_start(at), Utc.with_ymd_and_hms(2026, 3, 31, 18, 30, 0).unwrap());
    }

    #[test]
    fn settings_fall_back_when_any_field_is_bad() {
        let apps = |entry: Json| json!({ "installed": ["affiliates"], "settings": { "affiliates": entry } });
        let custom = json!({ "tds": { "bp": 100, "thresholdPaise": 0 } });
        assert_eq!(tds_settings(Some(&apps(custom))).bp, 100);
        let bad = json!({ "tds": { "bp": 100 }, "tiers": [{ "name": " ", "minSalesPaise": 0, "bp": 1 }] });
        assert_eq!(tds_settings(Some(&apps(bad))), Tds::default());
        let bad_uuid = json!({ "tds": { "bp": 100 }, "excludes": [{ "target": "product", "id": "not-a-uuid" }] });
        assert_eq!(tds_settings(Some(&apps(bad_uuid))), Tds::default());
        assert!(valid_settings(&json!({ "commission": { "type": "flat", "paise": 500 } })));
        assert!(!valid_settings(&json!({ "commission": { "type": "flat" } })));
        assert!(!valid_settings(&json!({ "holdDays": 7.5 })));
    }
}
