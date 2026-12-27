//! Writes, apps group 6 (unswept): affiliate money and the settings-secret blocklist.
//!
//! - `affiliates.payouts.create` (`createPayouts` over `payoutCandidates`: approved commissions
//!   not in a payout, less open clawbacks, GST for registered affiliates, TDS already deducted),
//!   `payouts.markPaid` (commissions paid, `affiliate.payout_paid` outbox row) and
//!   `payouts.cancel` (commissions back to waiting, TDS scaled to what they are worth now).
//! - `affiliates.commissions.decide` (clear a flag, or reverse: a clawback when it is in a
//!   payout) and `commissions.approveDue` (TDS for the financial year so far, late reversals).
//! - `affiliates.blocklist.add`: the HMAC index and the encrypted value under `SETTINGS_SECRET`
//!   (`crypto.rs`); without the secret it hands back.
//!
//! No money moves anywhere: these are the platform's own ledger rows, the same rows TS writes.
//! Hand-backs: a due commission whose order came back (RTO) asks the returns module whether it
//! was swapped (TS), and two due commissions with the same hold end (TS order is not fixed, and
//! the order changes the TDS).
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_apps1::{ok_true, precondition};
use super::kit_writes_apps4::js_slice;
use super::kit_writes_c::outbox;
use super::kit_writes_d::uid_at;
use super::kit_writes_f::not_found;
use super::mo_values::js_trim;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use chrono::{DateTime, Datelike, Duration, TimeZone, Utc};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use std::collections::HashMap;
use uuid::Uuid;

type Ts = DateTime<Utc>;

fn int(v: &Value, path: &[&str]) -> i64 {
    let mut cur = v;
    for k in path {
        cur = &cur[*k];
    }
    cur.as_i64().unwrap_or(0)
}

fn flag(v: &Value, path: &[&str]) -> bool {
    let mut cur = v;
    for k in path {
        cur = &cur[*k];
    }
    cur.as_bool().unwrap_or(false)
}

/// `Math.round(a * bp / 10_000)` for a, bp >= 0.
fn bp_of(a: i64, bp: i64) -> i64 {
    (a * bp + 5_000).div_euclid(10_000)
}

/// `financialYearStart`: 1 April, 00:00 in Asia/Kolkata (+05:30, no daylight saving), of the
/// financial year `at` falls in.
fn financial_year_start(at: Ts) -> Ts {
    let ist = at + Duration::minutes(330);
    let year = if ist.month0() >= 3 { ist.year() } else { ist.year() - 1 };
    Utc.with_ymd_and_hms(year, 4, 1, 0, 0, 0).single().unwrap_or(at) - Duration::minutes(330)
}

/// `payoutGstPaise`.
fn gst_paise(settings: &Value, registered: bool, commission: i64) -> i64 {
    if !flag(settings, &["gst", "enabled"]) || !registered || commission <= 0 {
        return 0;
    }
    bp_of(commission, int(settings, &["gst", "bp"]))
}

/// `payoutNetPaise`.
fn net_paise(gross: i64, clawback: i64, gst: i64, tds: i64) -> i64 {
    std::cmp::max(0, gross - clawback + gst - tds)
}

/// `tdsForCredit`.
fn tds_for_credit(settings: &Value, year_credited: i64, year_tds: i64, credit: i64, has_pan: bool) -> i64 {
    let s = &settings["tds"];
    if !flag(s, &["enabled"]) || credit <= 0 {
        return 0;
    }
    let total = year_credited + credit;
    if total <= int(s, &["thresholdPaise"]) {
        return 0;
    }
    let bp = if has_pan { int(s, &["bp"]) } else { int(s, &["noPanBp"]) };
    let due = bp_of(total, bp) - year_tds;
    std::cmp::max(0, std::cmp::min(due, credit))
}

// ---- payouts ----------------------------------------------------------------------------------

struct Candidate {
    affiliate: Uuid,
    name: String,
    code: String,
    hint: Option<String>,
    commissions: i64,
    blocker: Option<&'static str>,
    gross: i64,
    tds: i64,
    clawback: i64,
    gst: i64,
    net: i64,
    registered: bool,
    ready: bool,
}

/// `payoutCandidates(tx, settings)` for every affiliate.
async fn candidates(ctx: &Ctx<'_>, settings: &Value, at: Ts) -> R<Vec<Candidate>> {
    // openClawbacks
    let owed: Vec<(Uuid, i64)> = query_c(
        ctx,
        r#"select "affiliate_commission"."affiliate_id", sum("affiliate_commission"."clawback_paise")::int from "affiliate_commission" inner join "affiliate_payout" on "affiliate_payout"."id" = "affiliate_commission"."payout_id" where ("affiliate_payout"."status" = 'paid' and "affiliate_commission"."clawback_paise" > 0) group by "affiliate_commission"."affiliate_id""#,
        &[],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get::<_, i32>(1) as i64))
    .collect();
    let recovered: HashMap<Uuid, i64> = query_c(ctx, r#"select "affiliate_id", sum("clawback_paise")::int from "affiliate_payout" where "affiliate_payout"."clawback_paise" > 0 group by "affiliate_payout"."affiliate_id""#, &[])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get::<_, i32>(1) as i64))
        .collect();
    let clawbacks: HashMap<Uuid, i64> = owed.into_iter().map(|(a, t)| (a, std::cmp::max(0, t - recovered.get(&a).copied().unwrap_or(0)))).collect();
    let require_pan = flag(settings, &["requirePanAboveThreshold"]);
    let credited: HashMap<Uuid, i64> = if require_pan {
        query_c(
            ctx,
            r#"select "affiliate_id", coalesce(sum("commission_paise"), 0)::int from "affiliate_commission" where ("affiliate_commission"."status" in ('approved', 'paid') and "affiliate_commission"."approved_at" >= $1) group by "affiliate_commission"."affiliate_id""#,
            &[&financial_year_start(at)],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get::<_, i32>(1) as i64))
        .collect()
    } else {
        HashMap::new()
    };
    // rust-api-ok: one row per affiliate with approved commissions, as payoutCandidates reads them
    let rows = query_c(
        ctx,
        r#"select "affiliate_commission"."affiliate_id", "affiliate"."payout_hint", "affiliate"."has_pan", "affiliate"."gst_registered", "affiliate"."review_reasons", sum("affiliate_commission"."commission_paise")::int, sum("affiliate_commission"."tds_paise")::int, "affiliate"."name", "affiliate"."code", count(*)::int from "affiliate_commission" inner join "affiliate" on "affiliate"."id" = "affiliate_commission"."affiliate_id" where ("affiliate_commission"."status" = 'approved' and "affiliate_commission"."payout_id" is null) group by "affiliate_commission"."affiliate_id", "affiliate"."name", "affiliate"."code", "affiliate"."payout_hint", "affiliate"."has_pan", "affiliate"."gst_registered", "affiliate"."review_reasons""#,
        &[],
    )
    .await?;
    let min_payout = int(settings, &["minPayoutPaise"]);
    let threshold = int(settings, &["tds", "thresholdPaise"]);
    let mut out = Vec::new();
    for r in rows {
        let affiliate: Uuid = r.get(0);
        let hint: Option<String> = r.get(1);
        let has_pan: bool = r.get(2);
        let registered: bool = r.get(3);
        let review: Value = r.get(4);
        let gross = r.get::<_, i32>(5) as i64;
        let tds = r.get::<_, i32>(6) as i64;
        let clawback = std::cmp::min(clawbacks.get(&affiliate).copied().unwrap_or(0), gross);
        let owed = gross - clawback;
        let gst = gst_paise(settings, registered, owed);
        let pan_needed = require_pan && !has_pan && credited.get(&affiliate).copied().unwrap_or(0) > threshold;
        let blocker = if owed <= 0 || owed < min_payout {
            Some("below_minimum")
        } else if hint.as_deref().map_or(true, str::is_empty) {
            Some("no_details")
        } else if pan_needed {
            Some("no_pan")
        } else if review.as_array().is_some_and(|a| !a.is_empty()) {
            Some("review")
        } else {
            None
        };
        out.push(Candidate { affiliate, name: r.get(7), code: r.get(8), hint, commissions: r.get::<_, i32>(9) as i64, blocker, gross, tds, clawback, gst, net: net_paise(gross, clawback, gst, tds), registered, ready: blocker.is_none() });
    }
    Ok(out)
}

/// `affiliates.payouts.create` (`createPayouts`): one pending payout per ready affiliate.
pub async fn aff_payouts_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_payouts_create"), &i)?;
    let settings = super::kit_batch3::affiliates_program(ctx).await?;
    let wanted: Option<Vec<String>> = input.get("affiliateIds").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect());
    let at = now();
    let ready: Vec<Candidate> = candidates(ctx, &settings, at).await?.into_iter().filter(|c| c.ready && wanted.as_ref().map_or(true, |w| w.contains(&c.affiliate.to_string()))).collect();
    let mut made = 0i64;
    for c in ready {
        let p = query_one_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "affiliate_payout" ("id", "store_id", "affiliate_id", "gross_paise", "tds_paise", "clawback_paise", "gst_paise", "net_paise") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7) returning "id""#),
            &[&ctx.scope.member.store_id, &c.affiliate, &(c.gross as i32), &(c.tds as i32), &(c.clawback as i32), &(c.gst as i32), &(c.net as i32)],
        )
        .await?;
        let pid: Uuid = p.get(0);
        let claimed = query_c(
            ctx,
            r#"update "affiliate_commission" set "payout_id" = $1, "clawback_paise" = 0, "updated_at" = $2 where ("affiliate_commission"."affiliate_id" = $3 and "affiliate_commission"."status" = 'approved' and "affiliate_commission"."payout_id" is null) returning "commission_paise", "tds_paise""#,
            &[&pid, &now(), &c.affiliate],
        )
        .await?;
        if claimed.is_empty() {
            exec_c(ctx, r#"delete from "affiliate_payout" where "affiliate_payout"."id" = $1"#, &[&pid]).await?;
            continue;
        }
        let gross: i64 = claimed.iter().map(|r| r.get::<_, i32>(0) as i64).sum();
        let tds: i64 = claimed.iter().map(|r| r.get::<_, i32>(1) as i64).sum();
        let mut clawback = c.clawback;
        if gross != c.gross || tds != c.tds {
            clawback = std::cmp::min(c.clawback, gross);
            let gst = gst_paise(&settings, c.registered, gross - clawback);
            let net = net_paise(gross, clawback, gst, tds);
            exec_c(
                ctx,
                r#"update "affiliate_payout" set "gross_paise" = $1, "tds_paise" = $2, "clawback_paise" = $3, "gst_paise" = $4, "net_paise" = $5 where "affiliate_payout"."id" = $6"#,
                &[&(gross as i32), &(tds as i32), &(clawback as i32), &(gst as i32), &(net as i32), &pid],
            )
            .await?;
        }
        if clawback > 0 {
            exec_c(
                ctx,
                r#"update "affiliate_commission" set "clawback_payout_id" = $1, "updated_at" = $2 where ("affiliate_commission"."affiliate_id" = $3 and "affiliate_commission"."clawback_paise" > 0 and "affiliate_commission"."clawback_payout_id" is null)"#,
                &[&pid, &now(), &c.affiliate],
            )
            .await?;
        }
        made += 1;
    }
    let out = V::obj().set("created", made).build();
    record_change(ctx, "affiliates.payouts.create", &i, &out).await;
    Ok(out)
}

/// `affiliates.payouts.markPaid` (`markPayoutPaid`).
pub async fn aff_payout_mark_paid(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_payout_mark_paid"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let reference = js_slice(js_trim(s_at(&input, "reference").unwrap_or("")), 120).ok_or_else(|| back("reference cut inside a surrogate pair"))?;
    let at = now();
    let Some(p) = query_opt_c(
        ctx,
        r#"update "affiliate_payout" set "status" = 'paid', "paid_at" = $1, "reference" = $2 where ("affiliate_payout"."id" = $3 and "affiliate_payout"."status" = 'pending') returning "id", "affiliate_id", "status""#,
        &[&at, &reference, &id],
    )
    .await?
    else {
        return Err(precondition("This payout is not waiting to be paid"));
    };
    let affiliate: Uuid = p.get(1);
    exec_c(ctx, r#"update "affiliate_commission" set "status" = 'paid', "updated_at" = $1 where ("affiliate_commission"."payout_id" = $2 and "affiliate_commission"."status" = 'approved')"#, &[&at, &id]).await?;
    outbox(ctx, "affiliate.payout_paid", json!({ "affiliateId": affiliate.to_string(), "payoutId": id.to_string() })).await?;
    let out = V::obj().set("id", id.to_string()).set("status", p.get::<_, String>(2)).build();
    record_change(ctx, "affiliates.payouts.markPaid", &i, &out).await;
    Ok(out)
}

/// `affiliates.payouts.cancel` (`cancelPayout`).
pub async fn aff_payout_cancel(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    if query_opt_c(ctx, r#"select "id" from "affiliate_payout" where ("affiliate_payout"."id" = $1 and "affiliate_payout"."status" = 'pending') for update"#, &[&id]).await?.is_none() {
        return Err(precondition("This payout is not waiting to be paid"));
    }
    exec_c(
        ctx,
        r#"update "affiliate_commission" set "payout_id" = null, "clawback_paise" = 0, "tds_paise" = case when "affiliate_commission"."clawback_paise" > 0 then round("affiliate_commission"."tds_paise"::numeric * "affiliate_commission"."commission_paise" / (case when "affiliate_commission"."status" = 'reversed' then "affiliate_commission"."clawback_paise" else "affiliate_commission"."commission_paise" + "affiliate_commission"."clawback_paise" end))::int else "affiliate_commission"."tds_paise" end, "updated_at" = $1 where "affiliate_commission"."payout_id" = $2"#,
        &[&now(), &id],
    )
    .await?;
    exec_c(ctx, r#"update "affiliate_commission" set "clawback_payout_id" = null, "updated_at" = $1 where "affiliate_commission"."clawback_payout_id" = $2"#, &[&now(), &id]).await?;
    exec_c(ctx, r#"delete from "affiliate_payout" where "affiliate_payout"."id" = $1"#, &[&id]).await?;
    let out = ok_true();
    record_change(ctx, "affiliates.payouts.cancel", &i, &out).await;
    Ok(out)
}

// ---- commissions -------------------------------------------------------------------------------

/// `reverseCommission(orderId, reason)`: the commission is never paid; one in a payout becomes a
/// clawback. Returns (id, status) of the reversed row, or None (nothing to reverse).
async fn reverse_commission(ctx: &Ctx<'_>, order: &Uuid, reason: &str) -> R<Option<(Uuid, String)>> {
    let Some(c) = query_opt_c(ctx, r#"select "id", "status", "payout_id", "commission_paise", "clawback_paise" from "affiliate_commission" where "affiliate_commission"."order_id" = $1 for update"#, &[order]).await? else {
        return Ok(None);
    };
    let status: String = c.get(1);
    if status == "reversed" {
        return Ok(None);
    }
    let in_payout = c.get::<_, Option<Uuid>>(2).is_some();
    if !in_payout && status != "pending" && status != "approved" {
        return Ok(None);
    }
    let clawback = c.get::<_, i32>(4) + if in_payout { c.get::<_, i32>(3) } else { 0 };
    let at = now();
    let row = query_one_c(
        ctx,
        r#"update "affiliate_commission" set "status" = 'reversed', "reversed_at" = $1, "reversed_reason" = $2, "updated_at" = $1, "clawback_paise" = $3 where "affiliate_commission"."id" = $4 returning "id", "affiliate_id", "status""#,
        &[&at, &reason, &clawback, &c.get::<_, Uuid>(0)],
    )
    .await?;
    let (rid, affiliate): (Uuid, Uuid) = (row.get(0), row.get(1));
    outbox(ctx, "affiliate.commission_reversed", json!({ "affiliateId": affiliate.to_string(), "commissionId": rid.to_string(), "orderId": order.to_string() })).await?;
    Ok(Some((rid, row.get(2))))
}

/// `affiliates.commissions.decide` (`decideCommission`).
pub async fn aff_commission_decide(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_commission_decide"), &i)?;
    let settings = super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let missing = || not_found("Commission not found");
    let Some(c) = query_opt_c(ctx, r#"select "id", "status", "payout_id", "reversed_reason", "order_id" from "affiliate_commission" where "affiliate_commission"."id" = $1"#, &[&id]).await? else {
        return Err(missing());
    };
    let order: Uuid = c.get(4);
    let status: String = c.get(1);
    let answer = if s_at(&input, "decision") == Some("reverse") {
        reverse_commission(ctx, &order, "manual").await?.ok_or_else(missing)?
    } else if c.get::<_, Option<Uuid>>(2).is_some() || status == "paid" || status == "approved" || (status == "reversed" && c.get::<_, Option<String>>(3).as_deref() != Some("self_referral")) {
        (id, status)
    } else {
        let at = now();
        let Some(row) = query_opt_c(
            ctx,
            r#"update "affiliate_commission" set "status" = 'pending', "flag" = null, "reversed_at" = null, "reversed_reason" = null, "updated_at" = $1 where "affiliate_commission"."id" = $2 returning "id", "status", "delivered_at", "order_id""#,
            &[&at, &id],
        )
        .await?
        else {
            return Err(missing());
        };
        let delivered: Option<Ts> = row.get(2);
        let f = query_opt_c(ctx, r#"select "fulfillment_status", "delivered_at" from "order" where "order"."id" = $1"#, &[&order]).await?;
        if let Some(f) = f.filter(|f| f.get::<_, Option<String>>(0).as_deref() == Some("delivered")) {
            if delivered.is_none() {
                // startHold
                let when: Ts = f.get::<_, Option<Ts>>(1).unwrap_or_else(now);
                let hold = int(&settings, &["holdDays"]);
                exec_c(
                    ctx,
                    r#"update "affiliate_commission" set "delivered_at" = $1, "eligible_at" = $2, "updated_at" = $3 where ("affiliate_commission"."order_id" = $4 and "affiliate_commission"."status" = 'pending' and "affiliate_commission"."delivered_at" is null)"#,
                    &[&when, &(when + Duration::milliseconds(hold * 86_400_000)), &now(), &order],
                )
                .await?;
            }
        }
        (row.get(0), row.get(1))
    };
    let out = V::obj().set("id", answer.0.to_string()).set("status", answer.1).build();
    record_change(ctx, "affiliates.commissions.decide", &i, &out).await;
    Ok(out)
}

/// `affiliates.commissions.approveDue` (`approveDueCommissions`).
pub async fn aff_commissions_approve_due(ctx: &Ctx<'_>, i: In) -> R<V> {
    let settings = super::kit_batch3::affiliates_program(ctx).await?;
    let at = now();
    // rust-api-ok: 500 at most, as approveDueCommissions reads them
    let due = query_c(
        ctx,
        r#"select "id", "affiliate_id", "order_id", "commission_paise", "eligible_at" from "affiliate_commission" where ("affiliate_commission"."status" = 'pending' and "affiliate_commission"."flag" is null and "affiliate_commission"."eligible_at" <= $1) order by "affiliate_commission"."eligible_at" asc limit 500"#,
        &[&at],
    )
    .await?;
    let ends: Vec<Ts> = due.iter().map(|r| r.get(4)).collect();
    if ends.windows(2).any(|w| w[0] == w[1]) {
        return Err(back("two due commissions share a hold end (TS order is not fixed; it changes the TDS)"));
    }
    let fy = financial_year_start(at);
    let (mut approved, mut reversed) = (0i64, 0i64);
    for c in &due {
        let (cid, affiliate, order): (Uuid, Uuid, Uuid) = (c.get(0), c.get(1), c.get(2));
        let o = query_opt_c(ctx, r#"select "status", "fulfillment_status", "payment_status", "payment_method", "checkout_paid_at" is not null from "order" where "order"."id" = $1"#, &[&order]).await?;
        let reason = match &o {
            None => Some("cancelled"),
            Some(o) if o.get::<_, Option<String>>(0).as_deref() == Some("cancelled") => Some("cancelled"),
            Some(o) if o.get::<_, Option<String>>(1).as_deref() == Some("returned") => Some("rto"),
            Some(o) if o.get::<_, Option<String>>(2).as_deref() == Some("refunded") => Some("refunded"),
            _ => None,
        };
        if reason == Some("rto") {
            return Err(back("a due commission's order came back: TS asks returns whether it was swapped"));
        }
        if let Some(r) = reason {
            if reverse_commission(ctx, &order, r).await?.is_some() {
                reversed += 1;
            }
            continue;
        }
        if let Some(o) = &o {
            let method: Option<String> = o.get(3);
            let paid: Option<String> = o.get(2);
            let earns = method.as_deref() == Some("cod") || o.get::<_, bool>(4) || matches!(paid.as_deref(), Some("paid" | "partially_refunded" | "refunded"));
            if !earns {
                continue;
            }
        }
        let has_pan = query_opt_c(ctx, r#"select "has_pan" from "affiliate" where "affiliate"."id" = $1"#, &[&affiliate]).await?.is_some_and(|r| r.get::<_, bool>(0));
        let year = query_one_c(
            ctx,
            r#"select coalesce(sum("commission_paise"), 0)::int, coalesce(sum("tds_paise"), 0)::int from "affiliate_commission" where ("affiliate_commission"."affiliate_id" = $1 and "affiliate_commission"."status" in ('approved', 'paid') and "affiliate_commission"."approved_at" >= $2)"#,
            &[&affiliate, &fy],
        )
        .await?;
        let tds = tds_for_credit(&settings, year.get::<_, i32>(0) as i64, year.get::<_, i32>(1) as i64, c.get::<_, i32>(3) as i64, has_pan);
        let row = query_opt_c(
            ctx,
            r#"update "affiliate_commission" set "status" = 'approved', "approved_at" = $1, "tds_paise" = $2, "updated_at" = $1 where ("affiliate_commission"."id" = $3 and "affiliate_commission"."status" = 'pending') returning "id""#,
            &[&at, &(tds as i32), &cid],
        )
        .await?;
        if row.is_none() {
            continue;
        }
        approved += 1;
        outbox(ctx, "affiliate.commission_approved", json!({ "affiliateId": affiliate.to_string(), "commissionId": cid.to_string(), "orderId": order.to_string() })).await?;
    }
    let out = V::obj().set("approved", approved).set("reversed", reversed).build();
    record_change(ctx, "affiliates.commissions.approveDue", &i, &out).await;
    Ok(out)
}

// ---- blocklist ---------------------------------------------------------------------------------

/// `fraudIndex(kind, key, secret)`: HMAC-SHA256 of `affiliate-<kind>:<key>`, hex.
pub(super) fn fraud_index(kind: &str, key: &str, secret: &str) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(format!("affiliate-{kind}:{key}").as_bytes());
    mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

fn all_of(s: &str, ok: impl Fn(char) -> bool) -> bool {
    !s.is_empty() && s.chars().all(ok)
}

/// `blocklistKey(kind, raw)`: the one spelling a value is compared in, or None. Non-ASCII hands
/// back (JS case mapping).
pub(super) fn blocklist_key(kind: &str, raw: &str) -> R<Option<String>> {
    let v = js_trim(raw);
    if !v.is_ascii() {
        return Err(back("non-ASCII blocklist value (JS case mapping)"));
    }
    let ws = |c: char| c.is_ascii_whitespace() || c == '\u{000b}';
    Ok(match kind {
        "email" => {
            // /^[^\s@]+@[^\s@]+\.[^\s@]+$/
            let ok = v.split_once('@').is_some_and(|(user, rest)| {
                let plain = |s: &str| all_of(s, |c| !ws(c) && c != '@');
                plain(user) && !rest.contains('@') && rest.char_indices().any(|(i, c)| c == '.' && plain(&rest[..i]) && plain(&rest[i + 1..]))
            });
            ok.then(|| v.to_ascii_lowercase())
        }
        "email_domain" => {
            let lower = v.to_ascii_lowercase();
            let d = lower.strip_prefix('@').unwrap_or(&lower).to_string();
            let label = |s: &str| all_of(s, |c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
            let parts: Vec<&str> = d.split('.').collect();
            (parts.len() >= 2 && parts.iter().all(|p| label(p))).then_some(d)
        }
        "phone" => {
            let digits: String = v.chars().filter(char::is_ascii_digit).collect();
            (digits.len() >= 10).then(|| digits[digits.len() - 10..].to_string())
        }
        "ip" => (v.len() >= 3 && v.len() <= 45 && v.chars().all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.')).then(|| v.to_ascii_lowercase()),
        "pan" => {
            let pan = v.to_ascii_uppercase();
            let b = pan.as_bytes();
            let ok = b.len() == 10 && b[..5].iter().all(u8::is_ascii_uppercase) && b[5..9].iter().all(u8::is_ascii_digit) && b[9].is_ascii_uppercase();
            ok.then_some(pan)
        }
        _ => {
            let payee: String = v.to_ascii_lowercase().chars().filter(|c| !ws(*c)).collect();
            let ok = payee.split_once('@').is_some_and(|(user, host)| {
                (2..=64).contains(&user.len()) && all_of(user, |c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-') && (2..=40).contains(&host.len()) && all_of(host, |c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
            });
            ok.then_some(payee)
        }
    })
}

/// `blocklistHint(kind, key)`.
fn blocklist_hint(kind: &str, key: &str) -> String {
    match kind {
        "email_domain" | "ip" => key.to_string(),
        "email" | "payee" => {
            let (user, rest) = key.split_once('@').unwrap_or((key, ""));
            format!("{}•••@{rest}", &user[..user.len().min(2)])
        }
        _ => format!("•••{}", &key[key.len().saturating_sub(4)..]),
    }
}

/// `affiliates.blocklist.add` (`addToBlocklist`): adding one already there returns it.
pub async fn aff_blocklist_add(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_blocklist_add"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let Some(secret) = ctx.keys.current.as_deref() else { return Err(back("no SETTINGS_SECRET")) };
    let kind = s_at(&input, "kind").unwrap_or("").to_string();
    let Some(key) = blocklist_key(&kind, s_at(&input, "value").unwrap_or(""))? else {
        return Err(precondition("Enter a valid value for this kind"));
    };
    let index = fraud_index(&kind, &key, secret);
    let note = js_slice(js_trim(s_at(&input, "note").unwrap_or("")), 200).ok_or_else(|| back("note cut inside a surrogate pair"))?;
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "affiliate_blocklist" ("id", "store_id", "kind", "value", "value_index", "hint", "note", "created_by") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7) on conflict do nothing"#),
        &[&ctx.scope.member.store_id, &kind, &crate::crypto::encrypt_secret(&key, secret), &index, &blocklist_hint(&kind, &key), &note, &ctx.scope.member.user_id],
    )
    .await?;
    let Some(row) = query_opt_c(ctx, r#"select "id", "kind", "hint", "note", "created_at" as "createdAt" from "affiliate_blocklist" where ("affiliate_blocklist"."kind" = $1 and "affiliate_blocklist"."value_index" = $2)"#, &[&kind, &index]).await? else {
        return Err(precondition("Not saved"));
    };
    let out = super::kit::obj(&row);
    record_change(ctx, "affiliates.blocklist.add", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fy_start() {
        let at = Utc.with_ymd_and_hms(2026, 3, 31, 18, 29, 0).unwrap();
        assert_eq!(financial_year_start(at), Utc.with_ymd_and_hms(2025, 3, 31, 18, 30, 0).unwrap());
        let at = Utc.with_ymd_and_hms(2026, 3, 31, 18, 30, 0).unwrap();
        assert_eq!(financial_year_start(at), Utc.with_ymd_and_hms(2026, 3, 31, 18, 30, 0).unwrap());
    }

    #[test]
    fn tds_rules() {
        let s = json!({ "tds": { "enabled": true, "thresholdPaise": 2_000_000, "bp": 1000, "noPanBp": 2000 } });
        assert_eq!(tds_for_credit(&s, 1_900_000, 0, 200_000, true), 210_000.min(200_000));
        assert_eq!(tds_for_credit(&s, 0, 0, 100_000, true), 0);
        assert_eq!(bp_of(15, 5000), 8);
    }

    #[test]
    fn keys_and_hints() {
        assert_eq!(blocklist_key("email", " A.B@Ex.com ").ok().flatten(), Some("a.b@ex.com".into()));
        assert_eq!(blocklist_key("email", "a@b").ok().flatten(), None);
        assert_eq!(blocklist_key("email_domain", "@Ex.co.in").ok().flatten(), Some("ex.co.in".into()));
        assert_eq!(blocklist_key("phone", "+91 98765 43210").ok().flatten(), Some("9876543210".into()));
        assert_eq!(blocklist_key("pan", "abcde1234f").ok().flatten(), Some("ABCDE1234F".into()));
        assert_eq!(blocklist_hint("email", "ab.c@ex.com"), "ab•••@ex.com");
        assert_eq!(blocklist_hint("pan", "ABCDE1234F"), "•••234F");
    }
}

/// `affiliates.payouts.candidates` (`payoutCandidates`).
pub async fn aff_payouts_candidates(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let settings = super::kit_batch3::affiliates_program(ctx).await?;
    let list = candidates(ctx, &settings, now()).await?;
    Ok(V::A(
        list.into_iter()
            .map(|c| {
                V::obj()
                    .set("affiliateId", c.affiliate.to_string())
                    .set("name", c.name)
                    .set("code", c.code)
                    .set("payoutHint", c.hint.map(V::S).unwrap_or(V::Null))
                    .set("grossPaise", c.gross)
                    .set("tdsPaise", c.tds)
                    .set("clawbackPaise", c.clawback)
                    .set("gstPaise", c.gst)
                    .set("gstRegistered", c.registered)
                    .set("netPaise", c.net)
                    .set("commissions", c.commissions)
                    .set("ready", c.ready)
                    .set("blocker", c.blocker.map(|b| V::S(b.into())).unwrap_or(V::Null))
                    .build()
            })
            .collect(),
    ))
}

/// `affiliates.commissions.dueCount` (`countDueCommissions`).
pub async fn aff_commissions_due_count(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::kit_batch3::affiliates_program(ctx).await?;
    let n: i32 = query_one_c(
        ctx,
        r#"select count(*)::int from "affiliate_commission" inner join "order" on "order"."id" = "affiliate_commission"."order_id" where ("affiliate_commission"."status" = 'pending' and "affiliate_commission"."flag" is null and "affiliate_commission"."eligible_at" <= $1 and ("order"."payment_method" = 'cod' or "order"."checkout_paid_at" is not null or "order"."payment_status" = any($2)))"#,
        &[&now(), &vec!["paid", "partially_refunded", "refunded"]],
    )
    .await?
    .get(0);
    let out = V::J(json!(n));
    record_change(ctx, "affiliates.commissions.dueCount", &_i, &out).await;
    Ok(out)
}
