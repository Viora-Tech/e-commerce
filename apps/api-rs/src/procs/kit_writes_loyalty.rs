//! Writes, loyalty points (unswept): `loyalty.adjust`, `loyalty.members.import`,
//! `loyalty.members.resetAll` and `loyalty.redemptions.cancel` (core/src/loyalty: `adjustPoints`,
//! `importPointBalances`, `resetAllPoints`, `cancelRedemption`, through `addPoints` /
//! `takePoints` in balance.ts). Points held as store credit move through `kit_writes_money`'s
//! `change_store_credit` and `lock_balance`; the balance is `kit_batch8::points_summary`.
//!
//! Hand-backs: a customer with no `loyalty_member` row yet (TS makes one with a random referral
//! code), text whose UTF-16 cut or JS case folding Rust cannot copy, CSV numbers JS reads in ways
//! other than plain decimals, two customers whose emails fold to the same text (TS keeps whichever
//! row Postgres returns last), and `loyalty.adjust` with 0 points (zod's refine message).
//! `loyalty.redemptions.redeemFor` stays on TS: it issues a random discount code.
use super::kit_writes_a::{back, now, parse_in};
use super::kit_writes_apps4::js_slice;
use super::kit_writes_d::uid_at;
use super::kit_writes_money::{change_store_credit, lock_balance, Change, ScErr};
use super::mo_values::js_trim;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Datelike, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;
use uuid::Uuid;

type Dt = DateTime<Utc>;

/// `POINT_PAISE`: one point is ₹1.
const POINT_PAISE: i64 = 100;
const IMPORT_ROWS_MAX: usize = 20_000;

/// `LoyaltyError` through `surface`: the mapped code, the message, `data.reason`.
fn loy_err(reason: &str, msg: &str) -> Out {
    let (code, status) = match reason {
        "not_found" => ("NOT_FOUND", 404),
        "not_eligible" => ("FORBIDDEN", 403),
        "limit_reached" | "used" => ("CONFLICT", 409),
        "closed" => ("PRECONDITION_FAILED", 412),
        _ => ("BAD_REQUEST", 400),
    };
    Out::Err(RpcError::new(code, status, msg).with_data(json!({ "reason": reason })))
}

/// `StoreCreditError` through `surface`: NOT_FOUND or BAD_REQUEST, no data.
fn sc_out(e: ScErr) -> Out {
    if e.not_found {
        Out::Err(RpcError::new("NOT_FOUND", 404, &e.msg))
    } else {
        Out::Err(RpcError::new("BAD_REQUEST", 400, &e.msg))
    }
}

fn cut200(s: &str) -> R<String> {
    js_slice(s, 200).ok_or_else(|| back("reason cut inside an emoji"))
}

/// `pointsExpiryAt(from, months)`: same day `months` later (clamped to the month's last day),
/// same time of day; null for 0 months.
fn points_expiry_at(from: Dt, months: i64) -> Option<Dt> {
    if months <= 0 {
        return None;
    }
    let total = from.year() as i64 * 12 + from.month0() as i64 + months;
    let (y, m0) = (total.div_euclid(12) as i32, total.rem_euclid(12) as u32);
    let first = chrono::NaiveDate::from_ymd_opt(y, m0 + 1, 1)?;
    let next = if m0 == 11 { chrono::NaiveDate::from_ymd_opt(y + 1, 1, 1)? } else { chrono::NaiveDate::from_ymd_opt(y, m0 + 2, 1)? };
    let last = (next - first).num_days() as u32;
    let day = from.day().min(last);
    let date = chrono::NaiveDate::from_ymd_opt(y, m0 + 1, day)?;
    Some(date.and_time(from.time()).and_utc())
}

struct Cfg {
    expiry_months: i64,
    as_credit: bool,
}

/// `requireInstalled`: the loyalty settings after the install check.
async fn cfg(ctx: &Ctx<'_>) -> R<Cfg> {
    let s = match super::kit_batch3::loyalty_settings(ctx, In::new(json!({}))).await? {
        V::J(v) => v,
        _ => return Err(back("loyalty settings")),
    };
    Ok(Cfg { expiry_months: s.get("expiryMonths").and_then(Value::as_i64).unwrap_or(12), as_credit: s.get("pointsAsStoreCredit").and_then(Value::as_bool).unwrap_or(true) })
}

/// `lockMember` (`ensureMember` first): a missing member row hands back (random referral code).
async fn lock_member(ctx: &Ctx<'_>, customer: Uuid) -> R<()> {
    match query_opt_c(ctx, r#"select "id" from "loyalty_member" where "loyalty_member"."customer_id" = $1 for update"#, &[&customer]).await? {
        Some(_) => Ok(()),
        None => Err(back("no loyalty member row yet (TS makes one with a random referral code)")),
    }
}

/// `ensureMember` without the lock.
async fn ensure_member(ctx: &Ctx<'_>, customer: Uuid) -> R<()> {
    match query_opt_c(ctx, r#"select "id" from "loyalty_member" where "loyalty_member"."customer_id" = $1"#, &[&customer]).await? {
        Some(_) => Ok(()),
        None => Err(back("no loyalty member row yet (TS makes one with a random referral code)")),
    }
}

/// A `PointsMove`.
#[derive(Default)]
struct Move {
    customer: Uuid,
    points: i64,
    source: &'static str,
    reason: String,
    staff_email: Option<String>,
    redemption: Option<Uuid>,
}

#[allow(clippy::too_many_arguments)]
async fn insert_entry(ctx: &Ctx<'_>, m: &Move, points: i64, reason: &str, earn_key: Option<&str>, sc_entry: Option<Uuid>, expires: Option<Dt>, at: Dt) -> R<()> {
    let points = i32::try_from(points).map_err(|_| back("points out of range"))?;
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "loyalty_entry" ("id", "store_id", "customer_id", "source", "status", "points", "reason", "staff_email", "order_id", "redemption_id", "referral_id", "rule_id", "earn_key", "available_at", "credited_at", "store_credit_entry_id", "expires_at", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, 'credited', $4, $5, $6, null, $7, null, null, $8, $9, $9, $10, $11, $9)"#
        ),
        &[&ctx.scope.member.store_id, &m.customer, &m.source, &points, &reason, &m.staff_email, &m.redemption, &earn_key, &at, &sc_entry, &expires],
    )
    .await?;
    Ok(())
}

/// `addPoints`.
async fn add_points(ctx: &Ctx<'_>, m: &Move, c: &Cfg, at: Dt) -> R<()> {
    if m.points <= 0 {
        return Err(loy_err("invalid", "Points to add must be a whole number above 0"));
    }
    lock_member(ctx, m.customer).await?;
    let expires = points_expiry_at(at, c.expiry_months);
    let mut sc_entry = None;
    if c.as_credit {
        let ch = Change { customer: m.customer, amount: m.points * POINT_PAISE, kind: "loyalty".into(), reason: m.reason.clone(), expires, ..Default::default() };
        let (_, entry) = change_store_credit(ctx, &ch, at).await?.map_err(sc_out)?;
        sc_entry = Some(entry);
    }
    insert_entry(ctx, m, m.points, &cut200(&m.reason)?, None, sc_entry, expires, at).await
}

/// `takePoints`: returns how many were taken.
async fn take_points(ctx: &Ctx<'_>, m: &Move, up_to: bool, at: Dt) -> R<i64> {
    if m.points <= 0 {
        return Err(loy_err("invalid", "Points to take must be a whole number above 0"));
    }
    // lockedHoldings
    lock_member(ctx, m.customer).await?;
    lock_balance(ctx, m.customer, at).await?;
    let backed = super::kit_batch9::backed_points(ctx, &m.customer, 0, at.timestamp_millis()).await?.0;
    let ledger = super::kit_batch8::points_summary(ctx, &m.customer, 0).await?.0 - backed;
    let want = if up_to { m.points.min(backed + ledger) } else { m.points };
    if want > backed + ledger {
        return Err(loy_err("insufficient", "Not enough points"));
    }
    let from_ledger = want.min(ledger);
    let from_credit = want - from_ledger;
    let reason = cut200(&m.reason)?;
    if from_ledger > 0 {
        insert_entry(ctx, m, -from_ledger, &reason, None, None, None, at).await?;
    }
    if from_credit > 0 {
        let ch = Change { customer: m.customer, amount: -from_credit * POINT_PAISE, kind: "loyalty".into(), reason: reason.clone(), staff_email: m.staff_email.clone(), ..Default::default() };
        let (_, entry) = change_store_credit(ctx, &ch, at).await?.map_err(sc_out)?;
        insert_entry(ctx, m, -from_credit, &reason, None, Some(entry), None, at).await?;
    }
    Ok(want)
}

/// `PointsSummary` as the API answers it.
async fn summary(ctx: &Ctx<'_>, customer: Uuid) -> R<V> {
    let (points, soon, pending) = super::kit_batch8::points_summary(ctx, &customer, 30).await?;
    Ok(V::obj().set("points", points).set("expiringSoon", soon).set("pendingPoints", pending).build())
}

/// `loyalty.adjust` (`adjustPoints`).
pub async fn loyalty_adjust(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_adjust"), &i)?;
    let points = input.get("points").and_then(Value::as_i64).unwrap_or(0);
    if points == 0 {
        return Err(back("0 points: zod refine message"));
    }
    let c = cfg(ctx).await?;
    let customer = uid_at(&input, "customerId")?;
    let reason = cut200(js_trim(input.get("reason").and_then(Value::as_str).unwrap_or("")))?;
    if reason.is_empty() {
        return Err(sc_out(ScErr { not_found: false, msg: "Give a reason".into() }));
    }
    let at = now();
    let m = Move { customer, points: points.abs(), source: "adjustment", reason, staff_email: Some(ctx.session.email.clone()), ..Default::default() };
    if points > 0 {
        add_points(ctx, &m, &c, at).await?;
    } else {
        lock_member(ctx, customer).await?;
        lock_balance(ctx, customer, at).await?;
        let (have, _, _) = super::kit_batch8::points_summary(ctx, &customer, 0).await?;
        if -points > have {
            return Err(sc_out(ScErr { not_found: false, msg: "That is more points than they have.".into() }));
        }
        take_points(ctx, &m, false, at).await?;
    }
    let out = summary(ctx, customer).await?;
    record_change(ctx, "loyalty.adjust", &i, &out).await;
    Ok(out)
}

/// JS `Number(cell)` for a trimmed CSV cell: Some(n), None for NaN; odd forms hand back.
fn js_number(v: &str) -> R<Option<f64>> {
    if v.is_empty() {
        return Ok(Some(0.0));
    }
    let body = v.strip_prefix(['+', '-']).unwrap_or(v);
    let b = body.as_bytes();
    let mut i = 0;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i;
    if i < b.len() && b[i] == b'.' {
        i += 1;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
    }
    let mantissa_ok = int_digits > 0 || i > int_digits + 1;
    if mantissa_ok && i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let start = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > start {
            i = j;
        }
    }
    if mantissa_ok && i == b.len() {
        return Ok(v.parse::<f64>().ok());
    }
    let l = v.to_ascii_lowercase();
    if l.contains("infinity") || (b.len() > 1 && b[0] == b'0' && matches!(b[1], b'x' | b'X' | b'o' | b'O' | b'b' | b'B')) || !v.is_ascii() {
        return Err(back("CSV number JS reads differently"));
    }
    Ok(None)
}

fn strip_quotes(s: &str) -> &str {
    let s = s.strip_prefix('"').unwrap_or(s);
    s.strip_suffix('"').unwrap_or(s)
}

fn js_lower(s: &str) -> R<String> {
    if s.is_ascii() {
        Ok(s.to_ascii_lowercase())
    } else {
        Err(back("non-ASCII CSV text (JS case folding)"))
    }
}

/// `parsePointsCsv`: (rows, errors as (line, message)).
#[allow(clippy::type_complexity)]
fn parse_points_csv(text: &str) -> R<(Vec<(String, i64)>, Vec<(usize, &'static str)>)> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let lines: Vec<&str> = text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).filter(|l| !js_trim(l).is_empty()).collect();
    let head: Vec<String> = lines.first().copied().unwrap_or("").split(',').map(|h| js_lower(js_trim(h)).map(|h| strip_quotes(&h).to_string())).collect::<R<_>>()?;
    let (Some(ei), Some(pi)) = (head.iter().position(|h| h == "email"), head.iter().position(|h| h == "points")) else {
        return Ok((vec![], vec![(1, "Needs email and points columns")]));
    };
    let (mut rows, mut errors) = (Vec::new(), Vec::new());
    for (i, l) in lines.iter().skip(1).enumerate() {
        let cells: Vec<&str> = l.split(',').map(|c| strip_quotes(js_trim(c))).collect();
        let email = js_lower(cells.get(ei).copied().unwrap_or(""))?;
        let n = js_number(cells.get(pi).copied().unwrap_or(""))?;
        if !email.contains('@') {
            errors.push((i + 2, "No email"));
        } else {
            match n {
                Some(n) if n.is_finite() && n.fract() == 0.0 && n >= 0.0 => {
                    if n > 1e15 {
                        return Err(back("points beyond a safe integer"));
                    }
                    rows.push((email, n as i64));
                }
                _ => errors.push((i + 2, "Points must be a whole number")),
            }
        }
    }
    Ok((rows, errors))
}

/// `loyalty.members.import` (`parsePointsCsv` + `importPointBalances`).
pub async fn loyalty_members_import(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_members_import"), &i)?;
    let c = cfg(ctx).await?;
    let set = input.get("mode").and_then(Value::as_str) == Some("set");
    let (rows, errors) = parse_points_csv(input.get("csv").and_then(Value::as_str).unwrap_or(""))?;
    if rows.len() > IMPORT_ROWS_MAX {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, &format!("At most {IMPORT_ROWS_MAX} rows per file"))));
    }
    let mut emails: Vec<String> = Vec::new();
    for (e, _) in &rows {
        if !emails.contains(e) {
            emails.push(e.clone());
        }
    }
    let mut by_email: HashMap<String, Uuid> = HashMap::new();
    if !emails.is_empty() {
        for r in query_c(ctx, r#"select "id", "email" from "customer" where lower("customer"."email") = any($1)"#, &[&emails]).await? {
            let (id, email): (Uuid, Option<String>) = (r.get(0), r.get(1));
            let key = js_lower(email.as_deref().unwrap_or(""))?;
            if by_email.insert(key, id).is_some_and(|old| old != id) {
                return Err(back("two customers share an email (TS keeps whichever row comes last)"));
            }
        }
    }
    let at = now();
    let (mut updated, mut unchanged) = (0i64, 0i64);
    let mut skipped: Vec<V> = Vec::new();
    // rust-api-ok: one customer per CSV row, as importPointBalances (at most 20,000 rows)
    for (email, points) in &rows {
        let Some(&customer) = by_email.get(email) else {
            skipped.push(V::obj().set("email", email.clone()).set("reason", "No customer with this email").build());
            continue;
        };
        ensure_member(ctx, customer).await?;
        let current = if set { super::kit_batch8::points_summary(ctx, &customer, 0).await?.0 } else { 0 };
        let delta = if set { points - current } else { *points };
        let m = Move { customer, points: delta.abs(), source: "import", reason: "Points imported".into(), staff_email: Some(ctx.session.email.clone()), ..Default::default() };
        if delta > 0 {
            add_points(ctx, &m, &c, at).await?;
        } else if delta < 0 {
            take_points(ctx, &m, true, at).await?;
        }
        if delta == 0 {
            unchanged += 1;
        } else {
            updated += 1;
        }
    }
    let errs: Vec<V> = errors.iter().map(|(l, m)| V::obj().set("line", *l as i64).set("message", *m).build()).collect();
    let out = V::obj().set("updated", updated).set("unchanged", unchanged).set("skipped", V::A(skipped)).set("errors", V::A(errs)).build();
    record_change(ctx, "loyalty.members.import", &i, &out).await;
    Ok(out)
}

/// `loyalty.members.resetAll` (`resetAllPoints`).
pub async fn loyalty_members_reset_all(ctx: &Ctx<'_>, i: In) -> R<V> {
    parse_in(zprog!("in_loyalty_members_reset_all"), &i)?;
    cfg(ctx).await?;
    exec_c(ctx, r#"update "loyalty_entry" set "status" = 'cancelled' where "loyalty_entry"."status" = 'pending'"#, &[]).await?;
    // rust-api-ok: every member, as resetAllPoints walks them (same query, same order)
    let members: Vec<Uuid> = query_c(ctx, r#"select "customer_id" from "loyalty_member""#, &[]).await?.iter().map(|r| r.get(0)).collect();
    let at = now();
    let (mut n, mut total) = (0i64, 0i64);
    // rust-api-ok: one member at a time, as TS (each takes its own locks)
    for customer in members {
        let (points, _, _) = super::kit_batch8::points_summary(ctx, &customer, 0).await?;
        if points <= 0 {
            continue;
        }
        let m = Move { customer, points, source: "reset", reason: "All points reset".into(), staff_email: Some(ctx.session.email.clone()), ..Default::default() };
        let taken = take_points(ctx, &m, true, at).await?;
        if taken > 0 {
            n += 1;
            total += taken;
        }
    }
    let out = V::obj().set("members", n).set("points", total).build();
    record_change(ctx, "loyalty.members.resetAll", &i, &out).await;
    Ok(out)
}

/// `codeInUse`.
async fn code_in_use(ctx: &Ctx<'_>, discount: Uuid) -> R<bool> {
    let used = query_opt_c(ctx, r#"select "used_count" from "discount" where "discount"."id" = $1"#, &[&discount]).await?.map(|r| r.get::<_, i32>(0)).unwrap_or(0);
    if used > 0 {
        return Ok(true);
    }
    Ok(query_opt_c(
        ctx,
        r#"select "discount_usage"."id" from "discount_usage" inner join "order" on "order"."id" = "discount_usage"."order_id" where ("discount_usage"."discount_id" = $1 and ("discount_usage"."counted" = true or "order"."status" <> 'cancelled')) limit 1"#,
        &[&discount],
    )
    .await?
    .is_some())
}

/// `loyalty.redemptions.cancel` (`cancelRedemption`).
pub async fn loyalty_redemptions_cancel(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_redemptions_cancel"), &i)?;
    let c = cfg(ctx).await?;
    let id = uid_at(&input, "id")?;
    let Some(r) = query_opt_c(ctx, r#"select "status", "discount_id", "points", "customer_id", "title", "reward_id" from "loyalty_redemption" where "loyalty_redemption"."id" = $1 for update"#, &[&id]).await? else {
        return Err(loy_err("not_found", "Redemption not found"));
    };
    let status: String = r.get(0);
    if status != "issued" && status != "expired" {
        return Err(loy_err(if status == "used" { "used" } else { "invalid" }, "Only an unused code can be cancelled"));
    }
    let at = now();
    let staff = ctx.session.email.clone();
    if let Some(d) = r.get::<_, Option<Uuid>>(1) {
        query_opt_c(ctx, r#"select "id" from "discount" where "discount"."id" = $1 for update"#, &[&d]).await?;
        if code_in_use(ctx, d).await? {
            // TS marks it used, then throws: the throw rolls the mark back too.
            return Err(loy_err("used", "An order already used this code"));
        }
        exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $2 where "discount"."id" = $1"#, &[&d, &at]).await?;
    }
    let points = r.get::<_, i32>(2) as i64;
    if points > 0 {
        let title: String = r.get(4);
        let m = Move { customer: r.get(3), points, source: "redemption_refund", reason: format!("Reward cancelled: {title}"), staff_email: Some(staff.clone()), redemption: Some(id) };
        add_points(ctx, &m, &c, at).await?;
    }
    if let Some(reward) = r.get::<_, Option<Uuid>>(5) {
        exec_c(ctx, r#"update "loyalty_reward" set "used_count" = greatest("loyalty_reward"."used_count" - 1, 0) where "loyalty_reward"."id" = $1"#, &[&reward]).await?;
    }
    let t = &super::tables::LOYALTY_REDEMPTION;
    let cols: Vec<&str> = t.cols.iter().map(|(_, c)| *c).collect();
    let row = query_opt_c(
        ctx,
        // rust-api-ok: generated column list
        &format!(r#"update "loyalty_redemption" set "status" = 'cancelled', "cancelled_at" = $2, "cancelled_by" = $3 where "loyalty_redemption"."id" = $1 returning {}"#, cols.join(", ")),
        &[&id, &at, &staff],
    )
    .await?
    .ok_or_else(|| back("redemption vanished"))?;
    let out = V::O(t.fields(&row));
    record_change(ctx, "loyalty.redemptions.cancel", &i, &out).await;
    Ok(out)
}

const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/// `newReferralCode`: 8 random letters and digits (no look-alikes).
fn new_reward_code() -> String {
    use aes_gcm::aead::rand_core::RngCore;
    let mut b = [0u8; 8];
    aes_gcm::aead::OsRng.fill_bytes(&mut b);
    b.iter().map(|x| CODE_ALPHABET[(*x as usize) % CODE_ALPHABET.len()] as char).collect()
}

/// `programOpenTo`: excluded tags shut a customer out; a paused program lets only test emails in.
fn program_open_to(s: &Value, email: Option<&str>, tags: &[String]) -> R<bool> {
    let mut excluded = Vec::new();
    for t in s.get("excludeTags").and_then(Value::as_array).cloned().unwrap_or_default() {
        excluded.push(js_lower(t.as_str().unwrap_or_default())?);
    }
    for t in tags {
        if excluded.contains(&js_lower(t)?) {
            return Ok(false);
        }
    }
    if s.get("programStatus").and_then(Value::as_str) == Some("paused") {
        let e = js_lower(js_trim(email.unwrap_or("")))?;
        let tests: Vec<&str> = s.get("testEmails").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        return Ok(!e.is_empty() && tests.contains(&e.as_str()));
    }
    Ok(true)
}

/// `loyalty.redemptions.redeemFor` (`redeemReward`): staff spend a customer's points on a
/// reward; the points go (oldest expiry first), then the one-use code or the store credit.
pub async fn loyalty_redemptions_redeem_for(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_redeem_for"), &i)?;
    let settings = match super::kit_batch3::loyalty_settings(ctx, In::new(json!({}))).await? {
        V::J(v) => v,
        _ => return Err(back("loyalty settings")),
    };
    let customer = uid_at(&input, "customerId")?;
    let reward_id = uid_at(&input, "rewardId")?;
    let chosen = input.get("points").and_then(Value::as_i64);
    let at = now();
    // canUseProgram
    let open = match query_opt_c(ctx, r#"select "email", "tags", "anonymised_at" is not null or "merged_into_id" is not null from "customer" where "customer"."id" = $1"#, &[&customer]).await? {
        None => false,
        Some(c) if c.get::<_, bool>(2) => false,
        Some(c) => {
            let tags: Vec<String> = c.get::<_, Option<Vec<Option<String>>>>(1).unwrap_or_default().into_iter().flatten().collect();
            program_open_to(&settings, c.get::<_, Option<String>>(0).as_deref(), &tags)?
        }
    };
    if !open {
        return Err(loy_err("not_eligible", "This customer is not in the program"));
    }
    let Some(rw) = query_opt_c(
        ctx,
        r#"select "type", "title", "points_cost"::int8, "value"::int8, "min_points"::int8, "max_points"::int8, "product_id", "min_order_paise"::int8, "min_tier_id", "usage_limit"::int8, "used_count"::int8, "once_per_customer", "code_days"::int8, "active" from "loyalty_reward" where "loyalty_reward"."id" = $1 for update"#,
        &[&reward_id],
    )
    .await?
    else {
        return Err(loy_err("not_found", "Reward not found"));
    };
    let kind: String = rw.get(0);
    let title: String = rw.get(1);
    let (step, value): (i64, i64) = (rw.get(2), rw.get(3));
    let (min_p, max_p): (Option<i64>, Option<i64>) = (rw.get(4), rw.get(5));
    // rewardPrice
    let price = if kind != "custom_amount_off" {
        Some((step, value))
    } else {
        match chosen {
            Some(p) if p != 0 && step > 0 && p % step == 0 && min_p.is_none_or(|m| p >= m) && max_p.is_none_or(|m| p <= m) => Some((p, (p / step) * value)),
            _ => None,
        }
    };
    let Some((cost, worth)) = price else {
        return Err(loy_err("invalid", "Pick a number of points this reward takes"));
    };
    // lockMember
    let Some(member) = query_opt_c(ctx, r#"select "tier_id" from "loyalty_member" where "loyalty_member"."customer_id" = $1 for update"#, &[&customer]).await? else {
        return Err(back("no loyalty member row yet (TS makes one with a random referral code)"));
    };
    let tier: Option<Uuid> = member.get(0);
    let held = super::kit_batch8::points_summary(ctx, &customer, 0).await?.0;
    // rewardBlock
    let block: Option<&str> = 'b: {
        if !rw.get::<_, bool>(13) {
            break 'b Some("inactive");
        }
        if let Some(min_tier) = rw.get::<_, Option<Uuid>>(8) {
            let ids: Vec<Uuid> = [Some(min_tier), tier].into_iter().flatten().collect();
            let t = query_c(ctx, r#"select "id", "threshold"::int8 from "loyalty_tier" where "loyalty_tier"."id" = any($1)"#, &[&ids]).await?;
            let of = |x: Uuid| t.iter().find(|r| r.get::<_, Uuid>(0) == x).map(|r| r.get::<_, i64>(1));
            if let Some(need) = of(min_tier) {
                if tier.and_then(of).is_none_or(|have| have < need) {
                    break 'b Some("tier");
                }
            }
        }
        if let Some(limit) = rw.get::<_, Option<i64>>(9) {
            if rw.get::<_, i64>(10) >= limit {
                break 'b Some("sold_out");
            }
        }
        if rw.get::<_, bool>(11) {
            let n: i64 = query_c(
                ctx,
                r#"select count(*)::int8 from "loyalty_redemption" where ("loyalty_redemption"."reward_id" = $1 and "loyalty_redemption"."customer_id" = $2 and "loyalty_redemption"."status" <> 'cancelled')"#,
                &[&reward_id, &customer],
            )
            .await?
            .first()
            .map(|r| r.get(0))
            .unwrap_or(0);
            if n > 0 {
                break 'b Some("already_redeemed");
            }
        }
        if held < cost {
            break 'b Some("points");
        }
        None
    };
    match block {
        Some("points") => return Err(loy_err("insufficient", "Not enough points")),
        Some("sold_out" | "already_redeemed") => return Err(loy_err("limit_reached", "This reward cannot be taken again")),
        Some(_) => return Err(loy_err("not_eligible", "This reward is not open to them")),
        None => {}
    }
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let id: Uuid = query_c(ctx, &format!("select {NEW_ID_SQL}"), &[]).await?.first().map(|r| r.get(0)).ok_or_else(|| back("new id"))?;
    if cost > 0 {
        let m = Move { customer, points: cost, source: "redemption", reason: format!("Redeemed: {title}"), staff_email: None, redemption: Some(id) };
        take_points(ctx, &m, false, at).await?;
    }
    exec_c(ctx, r#"update "loyalty_reward" set "used_count" = "loyalty_reward"."used_count" + 1 where "loyalty_reward"."id" = $1"#, &[&reward_id]).await?;
    // issueRedemption
    let (mut discount, mut code, mut ends, mut sc_entry): (Option<Uuid>, Option<String>, Option<Dt>, Option<Uuid>) = (None, None, None, None);
    if kind == "store_credit" {
        let ch = Change { customer, amount: worth, kind: "adjustment".into(), reason: cut200(&format!("Loyalty reward: {title}"))?, ..Default::default() };
        let (_, entry) = change_store_credit(ctx, &ch, at).await?.map_err(sc_out)?;
        sc_entry = Some(entry);
    } else {
        let days: Option<i64> = rw.get(12);
        ends = days.filter(|d| *d != 0).map(|d| at + chrono::Duration::milliseconds(d * 86_400_000));
        let product: Option<Uuid> = rw.get(6);
        let ids: Vec<String> = product.map(|p| vec![p.to_string()]).unwrap_or_default();
        let (dtype, method, dvalue, bxgy): (&str, &str, i64, Option<Value>) = match kind.as_str() {
            "percent_off" => ("order", "percent", worth, None),
            "free_shipping" => ("shipping", "free_shipping", 0, None),
            "free_product" => (
                "bxgy",
                "percent",
                10_000,
                Some(json!({ "buys": { "kind": "amount", "quantity": 0, "amountPaise": 1, "appliesTo": "products", "ids": ids }, "gets": { "quantity": 1, "appliesTo": "products", "ids": ids }, "maxUsesPerOrder": 1 })),
            ),
            _ => ("order", "fixed", worth, None),
        };
        let dvalue = i32::try_from(dvalue).map_err(|_| back("reward value out of range"))?;
        let min_order: Option<i32> = rw.get::<_, Option<i64>>(7).map(|n| i32::try_from(n).map_err(|_| back("min order out of range"))).transpose()?;
        let dtitle = js_slice(&format!("Loyalty reward · {title}"), 120).ok_or_else(|| back("title cut inside an emoji"))?;
        for _ in 0..5 {
            let c = format!("REWARD-{}", new_reward_code());
            let made = query_opt_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    r#"insert into "discount" ("id", "store_id", "title", "kind", "code", "type", "method", "value", "bxgy", "min_subtotal_paise", "usage_limit", "usage_per_customer", "customer_eligibility", "eligible_ids", "starts_at", "ends_at", "status") values ({NEW_ID_SQL}, $1, $2, 'code', $3, $4, $5, $6, $7, $8, 1, 1, 'customers', $9, $10, $11, 'active') on conflict do nothing returning "id""#
                ),
                &[&ctx.scope.member.store_id, &dtitle, &c, &dtype, &method, &dvalue, &bxgy, &min_order, &json!([customer.to_string()]), &at, &ends],
            )
            .await?;
            if let Some(r) = made {
                discount = Some(r.get(0));
                code = Some(c);
                break;
            }
        }
        if discount.is_none() {
            return Err(back("could not make a reward code"));
        }
    }
    let t = &super::tables::LOYALTY_REDEMPTION;
    let cols: Vec<&str> = t.cols.iter().map(|(_, c)| *c).collect();
    let rtitle = js_slice(&title, 120).ok_or_else(|| back("title cut inside an emoji"))?;
    let (cost32, worth32) = (i32::try_from(cost).map_err(|_| back("points out of range"))?, i32::try_from(worth).map_err(|_| back("value out of range"))?);
    let status = if kind == "store_credit" { "used" } else { "issued" };
    let row = query_opt_c(
        ctx,
        // rust-api-ok: generated column list
        &format!(
            r#"insert into "loyalty_redemption" ("id", "store_id", "customer_id", "reward_id", "reward_type", "title", "points", "value", "discount_id", "code", "store_credit_entry_id", "status", "via", "expires_at", "created_at") values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'redeem', $13, $14) returning {}"#,
            cols.join(", ")
        ),
        &[&id, &ctx.scope.member.store_id, &customer, &reward_id, &kind, &rtitle, &cost32, &worth32, &discount, &code, &sc_entry, &status, &ends, &at],
    )
    .await?
    .ok_or_else(|| back("could not record the redemption"))?;
    // queueLoyaltyEmail with storeCreditLastDay in the store's zone
    let last_day: Option<String> = match ends {
        None => None,
        Some(e) => {
            let zone: Option<String> = query_opt_c(ctx, r#"select "timezone" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
            let zone = zone.filter(|z| !z.is_empty()).unwrap_or_else(|| "Asia/Kolkata".into());
            let r = query_opt_c(ctx, "select to_char(($1::timestamptz - interval '1 millisecond') at time zone name, 'YYYY-MM-DD') from pg_timezone_names where name = $2", &[&e, &zone]).await?;
            Some(r.map(|r| r.get::<_, String>(0)).ok_or_else(|| back("store time zone Postgres does not know"))?)
        }
    };
    let data = json!({ "title": rtitle, "points": cost, "code": code, "lastDay": last_day });
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "loyalty_notification" ("id", "store_id", "customer_id", "template", "dedupe_key", "data", "created_at") values ({NEW_ID_SQL}, $1, $2, 'loyalty_reward_redeemed', $3, $4, $5) on conflict do nothing"#),
        &[&ctx.scope.member.store_id, &customer, &format!("redeemed:{id}"), &data, &at],
    )
    .await?;
    let out = V::O(t.fields(&row));
    record_change(ctx, "loyalty.redemptions.redeemFor", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reward_codes() {
        let c = new_reward_code();
        assert_eq!(c.len(), 8);
        assert!(c.bytes().all(|b| CODE_ALPHABET.contains(&b)));
    }

    #[test]
    fn expiry_months() {
        let d = |s: &str| DateTime::parse_from_rfc3339(s).ok().map(|x| x.with_timezone(&Utc));
        assert_eq!(points_expiry_at(d("2027-01-31T10:00:00Z").unwrap_or_default(), 1), d("2027-02-28T10:00:00Z"));
        assert_eq!(points_expiry_at(d("2026-12-26T00:00:00Z").unwrap_or_default(), 12), d("2027-12-26T00:00:00Z"));
        assert_eq!(points_expiry_at(d("2026-12-26T00:00:00Z").unwrap_or_default(), 0), None);
    }

    #[test]
    fn csv() {
        let (rows, errs) = parse_points_csv("Email,Points\r\na@x.com,10\nb@x.com,1.5\nnope,3\nc@x.com,\n").ok().unwrap_or_default();
        assert_eq!(rows, vec![("a@x.com".to_string(), 10), ("c@x.com".to_string(), 0)]);
        assert_eq!(errs, vec![(3, "Points must be a whole number"), (4, "No email")]);
        assert!(js_number("0x10").is_err());
        assert_eq!(js_number("1e3").ok().flatten(), Some(1000.0));
        assert_eq!(js_number("abc").ok().flatten(), None);
    }
}
