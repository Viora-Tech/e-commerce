//! Kit batch 8 (bulk round, 26 Dec): loyalty people and figures, the Affiliates lists, the
//! claim thread, the GST Products tab, catalog readiness, the pre-order overview and the
//! legacy Growth automations. Balances count the store-credit side through kit_batch9; reads
//! whose TS writes first hand back.
use super::kit::{self, id};
use super::tables::{AFFILIATE, LOYALTY_REDEMPTION, LOYALTY_TIER, MARKETING_AUTOMATION};
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use tokio_postgres::Row;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

const DAY_MS: i64 = 86_400_000;
const YEAR_MS: i64 = 365 * DAY_MS;
const PAGE_MAX: i64 = 10_000;
const PAGE_SIZE_MAX: i64 = 100;
const SEARCH_MAX: usize = 200;

pub(super) fn ms(d: &DateTime<Utc>) -> i64 {
    d.timestamp_millis()
}

/// `dayKey(d)` in Asia/Kolkata (UTC+5:30, no daylight saving).
pub(super) fn day_key_ist(ms: i64) -> String {
    let d = DateTime::<Utc>::from_timestamp_millis(ms + 330 * 60_000).unwrap_or_default();
    d.format("%Y-%m-%d").to_string()
}

/// JS `Math.round`.
pub(super) fn js_round(x: f64) -> i64 {
    (x + 0.5).floor() as i64
}

/// Hand back when the last column (a text sort key) repeats next to itself.
pub(super) fn ties(rows: &[Row], col: usize, what: &str) -> R<()> {
    let keys: Vec<Option<String>> = rows.iter().map(|r| r.get::<_, Option<String>>(col)).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back(format!("two {what} sort the same (TS order is not fixed)")));
    }
    Ok(())
}

pub(super) fn obj_without_last(r: &Row) -> Vec<(String, V)> {
    let n = r.len() - 1;
    r.columns().iter().take(n).enumerate().map(|(i, c)| (c.name().to_string(), super::cell(r, i))).collect()
}

/// The store's time zone for store-credit days; only Asia/Kolkata is worked out here.
pub(super) async fn ist_only(ctx: &Ctx<'_>) -> R<()> {
    let row = query_opt_c(ctx, r#"select "timezone" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let tz: Option<String> = row.and_then(|r| r.get(0));
    match tz.as_deref() {
        None | Some("") | Some("Asia/Kolkata") => Ok(()),
        Some(_) => Err(hand_back("store time zone other than Asia/Kolkata")),
    }
}

// ---- Loyalty -------------------------------------------------------------------------------

/// `requireInstalled` (loyalty-common): the parsed settings after the install check.
async fn loyalty_cfg(ctx: &Ctx<'_>) -> R<Value> {
    match super::kit_batch3::loyalty_settings(ctx, In::new(json!({}))).await? {
        V::J(v) => Ok(v),
        _ => Err(hand_back("loyalty settings")),
    }
}

/// `pointsSummary(ctx, customerId, soonDays)`: the store-credit part (`backedPointsSummary`,
/// kit_batch9) plus points held only in the ledger.
pub(super) async fn points_summary(ctx: &Ctx<'_>, customer: &uuid::Uuid, soon_days: i64) -> R<(i64, V, i64)> {
    let now = Utc::now().timestamp_millis();
    let backed = super::kit_batch9::backed_points(ctx, customer, soon_days, now).await?;
    let pending = query_c(ctx, r#"select coalesce(sum("points"), 0)::int8 from "loyalty_entry" where ("loyalty_entry"."customer_id" = $1 and "loyalty_entry"."status" = 'pending')"#, &[customer]).await?;
    let pending: i64 = pending.first().map(|r| r.get(0)).unwrap_or(0);
    let lines = query_c(
        ctx,
        // rust-api-ok: one customer's credited ledger lines, as ledgerLots replays them
        r#"select "id"::text, "points"::int8, "source", "earn_key", "expires_at", "created_at" from "loyalty_entry" where ("loyalty_entry"."customer_id" = $1 and "loyalty_entry"."status" = 'credited' and "loyalty_entry"."store_credit_entry_id" is null)"#,
        &[customer],
    )
    .await?;
    struct Line {
        id: String,
        points: i64,
        source: String,
        earn_key: Option<String>,
        expires: Option<i64>,
        created: i64,
    }
    let mut ls: Vec<Line> = lines
        .iter()
        .map(|r| Line {
            id: r.get(0),
            points: r.get(1),
            source: r.get(2),
            earn_key: r.get(3),
            expires: r.get::<_, Option<DateTime<Utc>>>(4).map(|d| ms(&d)),
            created: ms(&r.get::<_, DateTime<Utc>>(5)),
        })
        .collect();
    ls.sort_by(|a, b| a.created.cmp(&b.created).then_with(|| crate::collate::locale_cmp(&a.id, &b.id)));
    struct Lot {
        entry: String,
        remaining: i64,
        expires: Option<i64>,
    }
    const EXPIRY_KEY: &str = "expiry:";
    let mut lots: Vec<Lot> = vec![];
    for l in &ls {
        if l.points > 0 {
            lots.push(Lot { entry: l.id.clone(), remaining: l.points, expires: l.expires });
            continue;
        }
        if l.source == "expiry" && l.earn_key.as_deref().is_some_and(|k| k.starts_with(EXPIRY_KEY)) {
            let key = &l.earn_key.as_deref().unwrap_or("")[EXPIRY_KEY.len()..];
            if let Some(lot) = lots.iter_mut().find(|x| x.entry == key) {
                lot.remaining = (lot.remaining + l.points).max(0);
            }
            continue;
        }
        let mut owed = -l.points;
        let mut alive: Vec<usize> = (0..lots.len()).filter(|&i| lots[i].remaining > 0 && lots[i].expires.is_none_or(|e| e > l.created)).collect();
        alive.sort_by_key(|&i| lots[i].expires.unwrap_or(i64::MAX));
        for i in alive {
            if owed <= 0 {
                break;
            }
            let take = owed.min(lots[i].remaining);
            lots[i].remaining -= take;
            owed -= take;
        }
    }
    let lots: Vec<Lot> = lots.into_iter().filter(|l| l.remaining > 0 && l.expires.is_none_or(|e| e > now)).collect();
    let soon_of = |x: &Option<(i64, String)>| x.as_ref().map(|(p, d)| V::obj().set("points", *p).set("lastDay", d.clone()).build()).unwrap_or(V::Null);
    if lots.is_empty() {
        return Ok((backed.0, soon_of(&backed.1), pending));
    }
    let points: i64 = backed.0 + lots.iter().map(|l| l.remaining).sum::<i64>();
    let soon_by = now + soon_days * DAY_MS;
    let mut by_day: Vec<(String, i64)> = vec![];
    let mut tz_checked = false;
    for l in &lots {
        let Some(e) = l.expires.filter(|&e| e <= soon_by) else { continue };
        if !tz_checked {
            ist_only(ctx).await?;
            tz_checked = true;
        }
        let day = day_key_ist(e - 1);
        match by_day.iter_mut().find(|(d, _)| *d == day) {
            Some(x) => x.1 += l.remaining,
            None => by_day.push((day, l.remaining)),
        }
    }
    if let Some((p, d)) = &backed.1 {
        match by_day.iter_mut().find(|(x, _)| x == d) {
            Some(x) => x.1 += *p,
            None => by_day.push((d.clone(), *p)),
        }
    }
    by_day.sort_by(|a, b| a.0.cmp(&b.0));
    let soon = by_day.first().map(|(d, p)| V::obj().set("points", *p).set("lastDay", d.clone()).build()).unwrap_or(V::Null);
    Ok((points, soon, pending))
}

/// `loyalty.forCustomer` (`customerPoints`): balance, birthday and the newest ledger lines.
pub async fn for_customer(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let cid = id(&i.uuid("customerId")?)?;
    let limit = i.opt_int("limit", 1, 200)?.unwrap_or(50);
    loyalty_cfg(ctx).await?;
    let Some(c) = query_opt_c(ctx, r#"select "birthday" from "customer" where "customer"."id" = $1"#, &[&cid]).await? else {
        return Err(kit::not_found("Customer not found"));
    };
    let (points, soon, pending) = points_summary(ctx, &cid, 30).await?;
    let rows = query_c(
        ctx,
        r#"select "loyalty_entry"."id" as "id", "loyalty_entry"."source" as "source", "loyalty_entry"."status" as "status", "loyalty_entry"."points" as "points", "loyalty_entry"."reason" as "reason", "loyalty_entry"."staff_email" as "staffEmail", "loyalty_entry"."order_id" as "orderId", "order"."number" as "orderNumber", "loyalty_entry"."available_at" as "availableAt", "loyalty_entry"."created_at" as "createdAt", "loyalty_entry"."expires_at"
           from "loyalty_entry" left join "order" on "order"."id" = "loyalty_entry"."order_id" where "loyalty_entry"."customer_id" = $1 order by "loyalty_entry"."created_at" desc, "loyalty_entry"."id" desc limit $2"#,
        &[&cid, &limit],
    )
    .await?;
    let mut entries = vec![];
    for r in &rows {
        let mut f = obj_without_last(r);
        let exp: Option<DateTime<Utc>> = r.get(10);
        let on = match exp {
            Some(d) => {
                ist_only(ctx).await?;
                V::S(day_key_ist(ms(&d) - 1))
            }
            None => V::Null,
        };
        f.push(("expiresOn".into(), on));
        entries.push(V::O(f));
    }
    Ok(V::obj()
        .set("points", points)
        .set("expiringSoon", soon)
        .set("pendingPoints", pending)
        .set("birthday", super::cell(&c, 0))
        .set("entries", V::A(entries))
        .build())
}

const NET_PAID: &str = r#"greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))"#;

/// `loyalty.members.list` (`listLoyaltyMembers`).
pub async fn members_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    if !i.raw().is_object() {
        return Err(super::bad_input("input"));
    }
    i.object(true)?;
    let page = i.opt_int("page", 1, PAGE_MAX)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, PAGE_SIZE_MAX)?.unwrap_or(25);
    let search = i.opt_str("search", 0, SEARCH_MAX)?;
    let tier = match i.raw().get("tierId") {
        Some(Value::String(s)) if s == "none" => Some(None),
        Some(_) => Some(Some(id(&i.uuid("tierId")?)?)),
        None => None,
    };
    let status = i.opt_enum("status", &["active", "excluded", "all"])?.unwrap_or_else(|| "all".into());
    let sort = i.opt_enum("sort", &["joined", "lifetime_points", "total_spent", "name"])?.unwrap_or_else(|| "joined".into());
    let dir = i.opt_enum("dir", &["asc", "desc"])?.unwrap_or_else(|| "desc".into());
    let settings = loyalty_cfg(ctx).await?;
    let tags: Vec<String> = settings.get("excludeTags").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect()).unwrap_or_default();
    let mut s = super::order_where::Sql::default();
    let excluded = if tags.is_empty() { "false".to_string() } else { format!(r#"("customer"."tags" && {}::text[])"#, s.p(tags)) };
    let mut w = vec![r#""customer"."anonymised_at" is null"#.to_string()];
    if let Some(q) = search.filter(|q| !q.is_empty()) {
        let like = format!("%{q}%");
        let (a, b, c) = (s.p(like.clone()), s.p(like), s.p(q.to_uppercase()));
        w.push(format!(r#"("customer"."name" ilike {a} or "customer"."email" ilike {b} or "loyalty_member"."referral_code" = {c})"#));
    }
    match tier {
        Some(None) => w.push(r#""loyalty_member"."tier_id" is null"#.into()),
        Some(Some(t)) => w.push(format!(r#""loyalty_member"."tier_id" = {}"#, s.p(t))),
        None => {}
    }
    match status.as_str() {
        "excluded" => w.push(excluded.clone()),
        "active" => w.push(format!("not {excluded}")),
        _ => {}
    }
    let lifetime = r#"(select coalesce(sum(le.points), 0)::int from loyalty_entry le where le.customer_id = "loyalty_member"."customer_id" and le.status = 'credited' and le.points > 0 and le.source not in ('redemption_refund', 'import'))"#;
    let spent = format!(r#"(select coalesce(sum({NET_PAID}), 0)::int from "order" o where o.customer_id = "customer"."id" and o.status <> 'draft' and not o.is_test)"#);
    let d = if dir == "asc" { "asc" } else { "desc" };
    let order = match sort.as_str() {
        "lifetime_points" => format!("{lifetime} {d}"),
        "total_spent" => format!("{spent} {d}"),
        "name" => format!(r#""customer"."name" {d}"#),
        _ => format!(r#""loyalty_member"."joined_at" {d}"#),
    };
    let wh = w.join(" and ");
    let n = s.refs().len();
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let refs = s.refs();
    let rows = query_c(
        ctx,
        // rust-api-ok: fixed fragments with placeholders; one page (perPage <= 100)
        &format!(r#"select "loyalty_member"."customer_id", "customer"."name", "customer"."email", {excluded}, "loyalty_member"."tier_id", "loyalty_tier"."name", {lifetime}, {spent}, "loyalty_member"."joined_at" from "loyalty_member" inner join "customer" on "customer"."id" = "loyalty_member"."customer_id" left join "loyalty_tier" on "loyalty_tier"."id" = "loyalty_member"."tier_id" where {wh} order by {order}, "loyalty_member"."id" asc limit {lim} offset {off}"#),
        &refs,
    )
    .await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total = query_c(ctx, &format!(r#"select count(*)::int8 from "loyalty_member" inner join "customer" on "customer"."id" = "loyalty_member"."customer_id" where {wh}"#), &refs[..n]).await?;
    let total: i64 = total.first().map(|r| r.get(0)).unwrap_or(0);
    let mut out = vec![];
    for r in &rows {
        let cid: uuid::Uuid = r.get(0);
        let (points, _, _) = points_summary(ctx, &cid, 0).await?;
        let ex: bool = r.get(3);
        out.push(
            V::obj()
                .set("customerId", super::cell(r, 0))
                .set("name", super::cell(r, 1))
                .set("email", super::cell(r, 2))
                .set("status", if ex { "excluded" } else { "active" })
                .set("tierId", super::cell(r, 4))
                .set("tierName", super::cell(r, 5))
                .set("points", points)
                .set("lifetimePoints", super::cell(r, 6))
                .set("totalSpentPaise", super::cell(r, 7))
                .set("joinedAt", super::cell(r, 8))
                .build(),
        );
    }
    Ok(V::obj().set("rows", V::A(out)).set("total", total).set("page", page).set("perPage", per).build())
}

/// `z.coerce.date()` for an ISO string (`YYYY-MM-DD` or a full date-time); other values hand back.
pub(super) fn coerce_date(i: &In, k: &str) -> R<DateTime<Utc>> {
    let Some(Value::String(s)) = i.raw().get(k) else { return Err(hand_back(format!("{k}: not a date string"))) };
    let d = if s.len() == 10 {
        chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(0, 0, 0)).map(|d| d.and_utc())
    } else if s.contains('T') && (s.ends_with('Z') || s[s.len().saturating_sub(6)..].starts_with(['+', '-'])) {
        DateTime::parse_from_rfc3339(s).ok().map(|d| d.with_timezone(&Utc))
    } else {
        None
    };
    let d = d.ok_or_else(|| hand_back(format!("{k}: a date JS may read differently")))?;
    DateTime::<Utc>::from_timestamp_millis(d.timestamp_millis()).ok_or_else(|| hand_back("date range"))
}

/// `loyalty.analytics` (`loyaltyAnalytics`).
pub async fn loyalty_analytics(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let from = coerce_date(&i, "from")?;
    let to = coerce_date(&i, "to")?;
    loyalty_cfg(ctx).await?;
    if to <= from {
        return Err(kit::bad_request("The end must be after the start"));
    }
    let (f, t) = (from.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(), to.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string());
    let store = &ctx.scope.member.store_id;
    let o = query_c(
        ctx,
        r#"select coalesce(sum(o.total_paise), 0)::bigint::int as revenue, count(*)::int as orders,
             count(*) filter (where exists (select 1 from discount_usage du join loyalty_redemption lr on lr.discount_id = du.discount_id where du.order_id = o.id))::int as with_rewards
           from "order" o join loyalty_member m on m.customer_id = o.customer_id and m.joined_at <= o.placed_at
           where o.store_id = $1 and o.status not in ('draft', 'cancelled') and not o.is_test and o.placed_at >= $2::text::timestamptz and o.placed_at < $3::text::timestamptz"#,
        &[store, &f, &t],
    )
    .await?;
    let p = query_c(
        ctx,
        r#"select coalesce(sum(points) filter (where points > 0 and source not in ('redemption_refund')), 0)::int as issued,
             coalesce(-sum(points) filter (where source in ('redemption', 'redemption_refund')), 0)::int as redeemed,
             coalesce(-sum(points) filter (where source = 'expiry'), 0)::int as expired
           from loyalty_entry where store_id = $1 and status = 'credited' and coalesce(credited_at, created_at) >= $2::text::timestamptz and coalesce(credited_at, created_at) < $3::text::timestamptz"#,
        &[store, &f, &t],
    )
    .await?;
    let m = query_c(
        ctx,
        r#"select (select count(distinct c) from (
              select customer_id as c from loyalty_entry where store_id = $1 and status = 'credited' and created_at >= $2::text::timestamptz and created_at < $3::text::timestamptz
              union
              select o.customer_id from "order" o join loyalty_member m on m.customer_id = o.customer_id
              where o.store_id = $1 and o.status not in ('draft', 'cancelled') and not o.is_test and o.placed_at >= $2::text::timestamptz and o.placed_at < $3::text::timestamptz
            ) x)::int as active,
            (select count(*) from loyalty_member where store_id = $1 and joined_at >= $2::text::timestamptz and joined_at < $3::text::timestamptz)::int as joined"#,
        &[store, &f, &t],
    )
    .await?;
    let red = query_c(ctx, r#"select count(*)::int from "loyalty_redemption" where ("loyalty_redemption"."created_at" >= $1::text::timestamptz and "loyalty_redemption"."created_at" < $2::text::timestamptz and "loyalty_redemption"."status" <> 'cancelled')"#, &[&f, &t]).await?;
    let g = |rows: &[Row], i: usize| -> i64 { rows.first().map(|r| r.get::<_, i32>(i) as i64).unwrap_or(0) };
    let issued = g(&p, 0);
    let redeemed = g(&p, 1).max(0);
    let rate = if issued > 0 { (redeemed as f64 / issued as f64).min(1.0) } else { 0.0 };
    Ok(V::obj()
        .set("from", V::Date(from))
        .set("to", V::Date(to))
        .set("memberRevenuePaise", g(&o, 0))
        .set("memberOrders", g(&o, 1))
        .set("ordersWithRewards", g(&o, 2))
        .set("pointsIssued", issued)
        .set("pointsRedeemed", redeemed)
        .set("pointsExpired", g(&p, 2).max(0))
        .set("redemptionRate", if rate.fract() == 0.0 { V::I(rate as i64) } else { V::F(rate) })
        .set("activeMembers", g(&m, 0))
        .set("newMembers", g(&m, 1))
        .set("redemptions", g(&red, 0))
        .build())
}

/// `tierValue(ctx, customerId, { tierBasis, tierWindow })`.
async fn tier_value(ctx: &Ctx<'_>, cid: &uuid::Uuid, basis: &str, window: &str) -> R<i64> {
    let since = (window == "rolling_12m").then(|| DateTime::<Utc>::from_timestamp_millis(Utc::now().timestamp_millis() - YEAR_MS).unwrap_or_default());
    let since_s = since.map(|d| d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string());
    if basis == "spend" {
        let sql = format!(
            // rust-api-ok: one customer; NET_PAID is a fixed fragment
            r#"select (select coalesce(sum({NET_PAID}), 0)::int from "order" o where o.customer_id = "customer"."id" and o.status <> 'draft' and not o.is_test and ($2::text is null or o.placed_at >= $2::text::timestamptz)) from "customer" where "customer"."id" = $1"#
        );
        // rust-api-ok: one customer; NET_PAID is a fixed fragment
        let row = query_opt_c(ctx, &sql, &[cid, &since_s]).await?;
        return Ok(row.map(|r| r.get::<_, i32>(0) as i64).unwrap_or(0));
    }
    let row = query_c(
        ctx,
        r#"select coalesce(sum("points"), 0)::int from "loyalty_entry" where ("loyalty_entry"."customer_id" = $1 and "loyalty_entry"."status" = 'credited' and "loyalty_entry"."source" not in ('redemption', 'redemption_refund', 'expiry', 'reset') and ($2::text is null or "loyalty_entry"."created_at" >= $2::text::timestamptz))"#,
        &[cid, &since_s],
    )
    .await?;
    Ok(row.first().map(|r| r.get::<_, i32>(0) as i64).unwrap_or(0).max(0))
}

/// `loyalty.customer`: tier progress, lifetime points, reward codes and the referral card. A
/// customer who is not a member yet hands back (`ensureMember` makes the row).
pub async fn loyalty_customer(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let cid = id(&i.uuid("customerId")?)?;
    let settings = loyalty_cfg(ctx).await?;
    let basis = settings.get("tierBasis").and_then(|v| v.as_str()).unwrap_or("points").to_string();
    let window = settings.get("tierWindow").and_then(|v| v.as_str()).unwrap_or("lifetime").to_string();
    let member = query_opt_c(ctx, r#"select "referral_code", "tier_id" from "loyalty_member" where "loyalty_member"."customer_id" = $1"#, &[&cid]).await?;
    let Some(member) = member else { return Err(hand_back("not a member yet (TS makes the row)")) };
    let n = LOYALTY_TIER.cols.len();
    // rust-api-ok: the store's tiers (a handful), as listTiers reads them; generated columns
    let tiers = query_c(ctx, &format!(r#"{}, "loyalty_tier"."threshold"::text || '|' || "loyalty_tier"."position"::text || '|' || "loyalty_tier"."created_at"::text from "loyalty_tier" order by "loyalty_tier"."threshold" asc, "loyalty_tier"."position" asc, "loyalty_tier"."created_at" asc"#, LOYALTY_TIER.select().trim_end_matches(r#" from "loyalty_tier""#)), &[]).await?;
    ties(&tiers, n, "tiers")?;
    let value = tier_value(ctx, &cid, &basis, &window).await?;
    let current_id: Option<uuid::Uuid> = member.get(1);
    let current = current_id.and_then(|t| tiers.iter().find(|r| r.get::<_, uuid::Uuid>("id") == t));
    let next = tiers.iter().find(|r| {
        let th: i64 = match super::cell(r, LOYALTY_TIER.cols.iter().position(|(k, _)| *k == "threshold").unwrap_or(0)) {
            V::I(x) => x,
            _ => i64::MIN,
        };
        th > value && Some(r.get::<_, uuid::Uuid>("id")) != current_id
    });
    let threshold = |r: &Row| match super::cell(r, LOYALTY_TIER.cols.iter().position(|(k, _)| *k == "threshold").unwrap_or(0)) {
        V::I(x) => x,
        _ => 0,
    };
    let tier = V::obj()
        .set("basis", basis.clone())
        .set("window", window.clone())
        .set("value", value)
        .set("current", current.map(|r| LOYALTY_TIER.obj(r)).unwrap_or(V::Null))
        .set("next", next.map(|r| LOYALTY_TIER.obj(r)).unwrap_or(V::Null))
        .set("toNext", next.map(|r| threshold(r) - value).unwrap_or(0))
        .build();
    let lifetime = tier_value(ctx, &cid, "points", "lifetime").await?;
    let k = LOYALTY_REDEMPTION.cols.len();
    let cols: Vec<&str> = LOYALTY_REDEMPTION.cols.iter().map(|(_, c)| *c).collect();
    // rust-api-ok: 50 rows at most; generated columns
    let reds = query_c(ctx, &format!(r#"select {}, "customer"."name", "customer"."email" from "loyalty_redemption" inner join "customer" on "customer"."id" = "loyalty_redemption"."customer_id" where "loyalty_redemption"."customer_id" = $1 order by "loyalty_redemption"."created_at" desc, "loyalty_redemption"."id" desc limit 50"#, cols.join(", ")), &[&cid]).await?;
    let reds: Vec<V> = reds
        .iter()
        .map(|r| {
            let mut f = LOYALTY_REDEMPTION.fields(r);
            super::put(&mut f, "customerName", super::cell(r, k));
            super::put(&mut f, "customerEmail", super::cell(r, k + 1));
            V::O(f)
        })
        .collect();
    let refs = query_c(
        ctx,
        r#"select "loyalty_referral"."id" as "id", "customer"."name" as "friendName", "loyalty_referral"."status" as "status", "loyalty_referral"."reject_reason" as "rejectReason", "loyalty_referral"."created_at" as "createdAt", "loyalty_referral"."completed_at" as "completedAt", "loyalty_referral"."created_at"::text
           from "loyalty_referral" inner join "customer" on "customer"."id" = "loyalty_referral"."friend_id" where "loyalty_referral"."referrer_id" = $1 order by "loyalty_referral"."created_at" desc limit 101"#,
        &[&cid],
    )
    .await?;
    ties(&refs, 6, "referrals")?;
    let refs: Vec<&Row> = refs.iter().take(100).collect();
    let completed = refs.iter().filter(|r| r.get::<_, String>(2) == "completed").count() as i64;
    let code: String = member.get(0);
    let referral = V::obj()
        .set("code", code.clone())
        .set("path", format!("/?ref={code}"))
        .set("completed", completed)
        .set("referrals", V::A(refs.iter().map(|r| V::O(obj_without_last(r))).collect()))
        .build();
    Ok(V::obj().set("tier", tier).set("lifetimePoints", lifetime).set("redemptions", V::A(reds)).set("referral", referral).build())
}

// ---- Affiliates ----------------------------------------------------------------------------

const PUBLIC_AFFILIATE: [&str; 26] = [
    "id", "customerId", "code", "name", "email", "status", "programId", "rateOverride", "social", "message", "note", "couponCode", "discountId", "payoutMethod", "payoutHint", "hasPan", "gstRegistered", "reviewReasons", "codeRequest", "answers", "rejectReason", "source", "clicks", "approvedAt", "createdAt", "createdAt",
];

/// `publicAffiliate(a)` from an `AFFILIATE.fields` row.
fn public_affiliate(f: &[(String, V)]) -> Vec<(String, V)> {
    let mut out: Vec<(String, V)> = vec![];
    for k in PUBLIC_AFFILIATE {
        if out.iter().any(|(x, _)| x == k) {
            continue;
        }
        out.push((k.to_string(), super::field(f, k).clone()));
    }
    out
}

/// `listPrograms` (through `affiliates.programs.list`): id, name, isDefault, archivedAt, rules.
async fn programs(ctx: &Ctx<'_>) -> R<Vec<V>> {
    match super::kit_batch6::affiliate_programs(ctx, In::new(json!({}))).await? {
        V::A(xs) => Ok(xs),
        _ => Err(hand_back("programs")),
    }
}

fn pf<'a>(p: &'a V, k: &str) -> &'a V {
    match p {
        V::O(f) => super::field(f, k),
        _ => &V::Null,
    }
}

fn pid(p: &V) -> String {
    match pf(p, "id") {
        V::S(s) => s.clone(),
        _ => String::new(),
    }
}

fn is_default(p: &V) -> bool {
    matches!(pf(p, "isDefault"), V::Bool(true))
}

/// Affiliates as `listAffiliates` reads them (newest first, 1000 at most), with filters.
struct AffFilter {
    search: Option<String>,
    statuses: Option<Vec<String>>,
    program_ids: Option<Vec<String>>,
    without_program: bool,
    from: Option<DateTime<Utc>>,
    to: Option<DateTime<Utc>>,
}

async fn list_affiliates(ctx: &Ctx<'_>, f: &AffFilter) -> R<Vec<Vec<(String, V)>>> {
    let mut s = super::order_where::Sql::default();
    let mut w: Vec<String> = vec![];
    if let Some(t) = f.search.as_ref().filter(|t| !t.is_empty()) {
        let like = format!("%{t}%");
        let ps: Vec<String> = (0..5).map(|_| s.p(like.clone())).collect();
        w.push(format!(r#"("affiliate"."name" ilike {} or "affiliate"."email" ilike {} or "affiliate"."code" ilike {} or "affiliate"."coupon_code" ilike {} or "affiliate"."social" ilike {})"#, ps[0], ps[1], ps[2], ps[3], ps[4]));
    }
    if let Some(xs) = f.statuses.as_ref().filter(|x| !x.is_empty()) {
        w.push(format!(r#""affiliate"."status" = any({})"#, s.p(xs.clone())));
    }
    if let Some(xs) = f.program_ids.as_ref().filter(|x| !x.is_empty()) {
        let ids: Vec<uuid::Uuid> = xs.iter().filter_map(|x| x.parse().ok()).collect();
        let p = s.p(ids);
        w.push(if f.without_program { format!(r#"("affiliate"."program_id" = any({p}) or "affiliate"."program_id" is null)"#) } else { format!(r#""affiliate"."program_id" = any({p})"#) });
    }
    if let Some(d) = f.from {
        w.push(format!(r#""affiliate"."created_at" >= {}"#, s.p(d)));
    }
    if let Some(d) = f.to {
        w.push(format!(r#""affiliate"."created_at" < {}"#, s.p(d)));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let n = AFFILIATE.cols.len();
    let refs = s.refs();
    let rows = query_c(
        ctx,
        // rust-api-ok: generated columns plus fixed fragments; 1000 rows at most, as listAffiliates reads them
        &format!(r#"{}, "affiliate"."created_at"::text from "affiliate"{wh} order by "affiliate"."created_at" desc limit 1001"#, AFFILIATE.select().trim_end_matches(r#" from "affiliate""#)),
        &refs,
    )
    .await?;
    if rows.len() > 1000 {
        return Err(hand_back("more than 1000 affiliates"));
    }
    ties(&rows, n, "affiliates")?;
    Ok(rows.iter().map(|r| AFFILIATE.fields(r)).collect())
}

fn parse_iso(s: &str) -> R<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(s).map(|d| d.with_timezone(&Utc)).map_err(|_| hand_back("date TS reads differently"))
}

/// `affiliates.list`.
pub async fn affiliates_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    let i = if i.raw().is_null() { In::new(json!({})) } else { i };
    i.object(true)?;
    let search = i.opt_str("search", 0, SEARCH_MAX)?;
    let statuses = i.opt_arr("statuses", 0, 4, super::input::enum_item(&["pending", "approved", "rejected", "suspended"]))?;
    let program_ids = i.opt_arr("programIds", 0, 50, super::input::uuid_item)?;
    let from = i.opt_iso("joinedFrom")?;
    let to = i.opt_iso("joinedTo")?;
    let min = i.opt_int("minEarnedPaise", 0, 9_007_199_254_740_991)?;
    let max = i.opt_int("maxEarnedPaise", 0, 9_007_199_254_740_991)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let progs = programs(ctx).await?;
    let fallback = progs.iter().find(|p| is_default(p));
    let without = fallback.is_some_and(|fb| program_ids.as_ref().is_some_and(|xs| xs.contains(&pid(fb))));
    let f = AffFilter {
        search,
        statuses,
        program_ids,
        without_program: without,
        from: from.as_deref().map(parse_iso).transpose()?,
        to: to.as_deref().map(parse_iso).transpose()?,
    };
    let rows = list_affiliates(ctx, &f).await?;
    // rust-api-ok: one row per affiliate with commission
    let totals = query_c(ctx, r#"select "affiliate_id"::text, count(*) filter (where "status" <> 'reversed')::int8, coalesce(sum("commission_paise") filter (where "status" in ('approved', 'paid')), 0)::int8, coalesce(sum("commission_paise") filter (where "status" = 'pending'), 0)::int8 from "affiliate_commission" group by "affiliate_commission"."affiliate_id""#, &[]).await?;
    let tot = |a: &str| totals.iter().find(|r| r.get::<_, String>(0) == a).map(|r| (r.get::<_, i64>(1), r.get::<_, i64>(2), r.get::<_, i64>(3))).unwrap_or((0, 0, 0));
    let name_of = |pidv: &V| -> String {
        let id = match pidv {
            V::S(s) => Some(s.clone()),
            _ => None,
        };
        let p = id.and_then(|id| progs.iter().find(|p| pid(p) == id)).or(fallback);
        p.and_then(|p| match pf(p, "name") {
            V::S(s) => Some(s.clone()),
            _ => None,
        })
        .unwrap_or_default()
    };
    let mut out = vec![];
    for f in &rows {
        let aid = match super::field(f, "id") {
            V::S(s) => s.clone(),
            _ => String::new(),
        };
        let (orders, earned, pending) = tot(&aid);
        if min.is_some_and(|m| earned < m) || max.is_some_and(|m| earned > m) {
            continue;
        }
        let mut o = public_affiliate(f);
        o.push(("programName".into(), V::S(name_of(super::field(f, "programId")))));
        o.push(("orders".into(), V::I(orders)));
        o.push(("earnedPaise".into(), V::I(earned)));
        o.push(("pendingPaise".into(), V::I(pending)));
        out.push(V::O(o));
    }
    Ok(V::A(out))
}

/// `affiliateTotals(tx, affiliateId?)`.
async fn affiliate_totals(ctx: &Ctx<'_>, aff: Option<uuid::Uuid>) -> R<V> {
    let c = query_c(
        ctx,
        r#"select count(*) filter (where "status" <> 'reversed')::int8, coalesce(sum("base_paise") filter (where "status" <> 'reversed'), 0)::int8,
             coalesce(sum("commission_paise") filter (where "status" = 'pending'), 0)::int8, coalesce(sum("commission_paise") filter (where "status" = 'approved'), 0)::int8,
             coalesce(sum("commission_paise") filter (where "status" = 'paid'), 0)::int8, coalesce(sum("tds_paise") filter (where "status" in ('approved', 'paid')), 0)::int8
           from "affiliate_commission" where ($1::uuid is null or "affiliate_commission"."affiliate_id" = $1)"#,
        &[&aff],
    )
    .await?;
    let k = query_c(ctx, r#"select coalesce(sum("clicks"), 0)::int8 from "affiliate" where ($1::uuid is null or "affiliate"."id" = $1)"#, &[&aff]).await?;
    let g = |i: usize| c.first().map(|r| r.get::<_, i64>(i)).unwrap_or(0);
    Ok(V::obj()
        .set("clicks", k.first().map(|r| r.get::<_, i64>(0)).unwrap_or(0))
        .set("orders", g(0))
        .set("salesPaise", g(1))
        .set("pendingPaise", g(2))
        .set("approvedPaise", g(3))
        .set("paidPaise", g(4))
        .set("tdsPaise", g(5))
        .build())
}

/// `affiliates.get`.
pub async fn affiliates_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let aid = id(&i.uuid("id")?)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    // rust-api-ok: one row by id; generated columns
    let row = query_opt_c(ctx, &format!(r#"{} where "affiliate"."id" = $1"#, AFFILIATE.select()), &[&aid]).await?;
    let Some(row) = row else { return Err(kit::not_found("Affiliate not found")) };
    let a = AFFILIATE.fields(&row);
    let totals = affiliate_totals(ctx, Some(aid)).await?;
    let ledger = query_c(
        ctx,
        r#"select "affiliate_commission"."id" as "id", "affiliate_commission"."affiliate_id" as "affiliateId", "affiliate"."name" as "affiliateName", "affiliate"."code" as "affiliateCode", "affiliate_commission"."order_id" as "orderId", "order"."number" as "orderNumber", "affiliate_commission"."source" as "source", "affiliate_commission"."status" as "status", "affiliate_commission"."base_paise" as "basePaise", "affiliate_commission"."commission_paise" as "commissionPaise", "affiliate_commission"."tds_paise" as "tdsPaise", "affiliate_commission"."flag" as "flag", "affiliate_commission"."reversed_reason" as "reversedReason", "affiliate_commission"."placed_at" as "placedAt", "affiliate_commission"."eligible_at" as "eligibleAt", "affiliate_commission"."payout_id" as "payoutId", "affiliate_commission"."placed_at"::text
           from "affiliate_commission" inner join "affiliate" on "affiliate"."id" = "affiliate_commission"."affiliate_id" inner join "order" on "order"."id" = "affiliate_commission"."order_id" where "affiliate_commission"."affiliate_id" = $1 order by "affiliate_commission"."placed_at" desc limit 201"#,
        &[&aid],
    )
    .await?;
    ties(&ledger, 16, "commissions")?;
    let ledger: Vec<V> = ledger.iter().take(200).map(|r| V::O(obj_without_last(r))).collect();
    let progs = programs(ctx).await?;
    let codes = query_c(
        ctx,
        // rust-api-ok: one affiliate's code history (a few rows), as listCodes reads it
        r#"select "kind" as "kind", "code" as "code", "status" as "status", "created_at" as "createdAt", "retired_at" as "retiredAt", "created_at"::text from "affiliate_code" where "affiliate_code"."affiliate_id" = $1 order by "affiliate_code"."created_at" desc"#,
        &[&aid],
    )
    .await?;
    ties(&codes, 5, "codes")?;
    let codes: Vec<V> = codes.iter().map(|r| V::O(obj_without_last(r))).collect();
    let own_id = match super::field(&a, "programId") {
        V::S(s) => Some(s.clone()),
        _ => None,
    };
    let own = own_id.and_then(|o| progs.iter().find(|p| pid(p) == o)).or_else(|| progs.iter().find(|p| is_default(p)));
    let program = own.map(|p| V::obj().set("id", pf(p, "id").clone()).set("name", pf(p, "name").clone()).set("rules", pf(p, "rules").clone()).build()).unwrap_or(V::Null);
    let list: Vec<V> = progs
        .iter()
        .filter(|p| matches!(pf(p, "archivedAt"), V::Null))
        .map(|p| V::obj().set("id", pf(p, "id").clone()).set("name", pf(p, "name").clone()).set("isDefault", pf(p, "isDefault").clone()).build())
        .collect();
    Ok(V::obj()
        .set("affiliate", V::O(public_affiliate(&a)))
        .set("totals", totals)
        .set("ledger", V::A(ledger))
        .set("codes", V::A(codes))
        .set("program", program)
        .set("programs", V::A(list))
        .set("signedTerms", signed_terms_view(super::field(&a, "signedTerms"))?)
        .build())
}

/// `signedTermsView(a.signedTerms)`: name, time, signature and text; never the address or
/// device. A copy TS would not read (its zod check) hands back, so TS answers with its null.
fn signed_terms_view(v: &V) -> R<V> {
    let j = match v {
        V::Null => return Ok(V::Null),
        V::J(Value::Null) => return Ok(V::Null),
        V::J(j) => j,
        _ => return Err(hand_back("signed terms not json")),
    };
    let s = |k: &str| j.get(k).and_then(Value::as_str).map(str::to_string);
    let strokes = j.get("signature").and_then(Value::as_array).filter(|x| {
        !x.is_empty() && x.iter().all(|st| st.as_array().is_some_and(|ps| !ps.is_empty() && ps.iter().all(|p| p.as_array().is_some_and(|xy| xy.len() == 2 && xy.iter().all(|n| n.as_i64().is_some_and(|n| n >= 0))))))
    });
    let one = j.get("v").and_then(Value::as_i64) == Some(1);
    match (one, s("name"), s("at"), strokes, s("text"), s("sha256")) {
        (true, Some(name), Some(at), Some(sig), Some(text), Some(_)) => Ok(V::obj().set("name", name).set("at", at).set("signature", V::J(Value::Array(sig.clone()))).set("text", text).build()),
        _ => Err(hand_back("signed terms shape")),
    }
}

/// `financialYearStart(now)` (Indian financial year, IST).
fn fy_start() -> DateTime<Utc> {
    use chrono::Datelike;
    let wall = Utc::now() + chrono::Duration::minutes(330);
    let year = if wall.month() >= 4 { wall.year() } else { wall.year() - 1 };
    let d = chrono::NaiveDate::from_ymd_opt(year, 4, 1).and_then(|d| d.and_hms_opt(0, 0, 0)).map(|d| d.and_utc()).unwrap_or_default();
    d - chrono::Duration::minutes(330)
}

/// `affiliates.overview`.
pub async fn affiliates_overview(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let settings = super::kit_batch3::affiliates_program(ctx).await?;
    let totals = affiliate_totals(ctx, None).await?;
    let top = query_c(
        ctx,
        r#"select "affiliate"."id" as "id", "affiliate"."name" as "name", "affiliate"."code" as "code", count("affiliate_commission"."id")::int as "orders", coalesce(sum("affiliate_commission"."base_paise"), 0)::int as "salesPaise", coalesce(sum("affiliate_commission"."commission_paise"), 0)::int as "commissionPaise", sum("affiliate_commission"."base_paise")::text
           from "affiliate_commission" inner join "affiliate" on "affiliate"."id" = "affiliate_commission"."affiliate_id" where "affiliate_commission"."status" <> 'reversed' group by "affiliate"."id", "affiliate"."name", "affiliate"."code" order by sum("affiliate_commission"."base_paise") desc limit 6"#,
        &[],
    )
    .await?;
    ties(&top, 6, "top affiliates")?;
    let top: Vec<V> = top.iter().take(5).map(|r| V::O(obj_without_last(r))).collect();
    // payoutCandidates: only whether each is ready.
    let owed = query_c(ctx, r#"select "affiliate_commission"."affiliate_id"::text, sum("affiliate_commission"."clawback_paise")::int8 from "affiliate_commission" inner join "affiliate_payout" on "affiliate_payout"."id" = "affiliate_commission"."payout_id" where ("affiliate_payout"."status" = 'paid' and "affiliate_commission"."clawback_paise" > 0) group by "affiliate_commission"."affiliate_id""#, &[]).await?;
    let back = query_c(ctx, r#"select "affiliate_id"::text, sum("clawback_paise")::int8 from "affiliate_payout" where "affiliate_payout"."clawback_paise" > 0 group by "affiliate_payout"."affiliate_id""#, &[]).await?;
    let clawback = |a: &str| -> i64 {
        let o = owed.iter().find(|r| r.get::<_, String>(0) == a).map(|r| r.get::<_, i64>(1));
        let b = back.iter().find(|r| r.get::<_, String>(0) == a).map(|r| r.get::<_, i64>(1)).unwrap_or(0);
        o.map(|o| (o - b).max(0)).unwrap_or(0)
    };
    let pan_rule = settings.get("requirePanAboveThreshold").and_then(|v| v.as_bool()).unwrap_or(false);
    let threshold = settings.pointer("/tds/thresholdPaise").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let min_payout = settings.get("minPayoutPaise").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let credited = if pan_rule {
        let fy = fy_start();
        query_c(ctx, r#"select "affiliate_id"::text, coalesce(sum("commission_paise"), 0)::int8 from "affiliate_commission" where ("affiliate_commission"."status" in ('approved', 'paid') and "affiliate_commission"."approved_at" >= $1) group by "affiliate_commission"."affiliate_id""#, &[&fy]).await?
    } else {
        vec![]
    };
    let cands = query_c(
        ctx,
        r#"select "affiliate_commission"."affiliate_id"::text, "affiliate"."payout_hint", "affiliate"."has_pan", "affiliate"."review_reasons", sum("affiliate_commission"."commission_paise")::int8
           from "affiliate_commission" inner join "affiliate" on "affiliate"."id" = "affiliate_commission"."affiliate_id" where ("affiliate_commission"."status" = 'approved' and "affiliate_commission"."payout_id" is null)
           group by "affiliate_commission"."affiliate_id", "affiliate"."name", "affiliate"."code", "affiliate"."payout_hint", "affiliate"."has_pan", "affiliate"."gst_registered", "affiliate"."review_reasons""#,
        &[],
    )
    .await?;
    let mut ready = 0i64;
    for r in &cands {
        let a: String = r.get(0);
        let hint: Option<String> = r.get(1);
        let has_pan: bool = r.get(2);
        let review = match r.get::<_, Option<Value>>(3) {
            Some(Value::Array(a)) => a.len() as i64,
            _ => return Err(hand_back("review reasons not a list")),
        };
        let gross: i64 = r.get(4);
        let owed = gross - clawback(&a).min(gross);
        let credited_a = credited.iter().find(|c| c.get::<_, String>(0) == a).map(|c| c.get::<_, i64>(1)).unwrap_or(0);
        let pan_needed = pan_rule && !has_pan && (credited_a as f64) > threshold;
        let blocked = owed <= 0 || (owed as f64) < min_payout || hint.as_deref().is_none_or(str::is_empty) || pan_needed || review > 0;
        if !blocked {
            ready += 1;
        }
    }
    let all = list_affiliates(ctx, &AffFilter { search: None, statuses: None, program_ids: None, without_program: false, from: None, to: None }).await?;
    let count = |s: &str| all.iter().filter(|f| matches!(super::field(f, "status"), V::S(x) if x == s)).count() as i64;
    Ok(V::obj()
        .set("totals", totals)
        .set("top", V::A(top))
        .set("readyToPay", ready)
        .set("waitingApproval", count("pending"))
        .set("approved", count("approved"))
        .set("active", V::J(settings.get("active").cloned().unwrap_or(Value::Null)))
        .build())
}

// ---- Claims --------------------------------------------------------------------------------

/// `claimMessages.list` (`claimThread`, shop side): messages and status lines, oldest first.
pub async fn claim_thread(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let cid = id(&i.uuid("claimId")?)?;
    let store = &ctx.scope.member.store_id;
    let r = query_opt_c(
        ctx,
        r#"select "return_request"."status", "return_request"."resolution", "return_request"."approved_at", "return_request"."rejected_at", "return_request"."received_at", "return_request"."resolved_at", "return_request"."sent_back_at"
           from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" where ("return_request"."store_id" = $1 and "return_request"."id" = $2 and "return_request"."kind" = 'warranty')"#,
        &[store, &cid],
    )
    .await?;
    let Some(r) = r else { return Err(kit::bad_request("Claim not found")) };
    let rows = query_c(
        ctx,
        // rust-api-ok: one claim's thread (a conversation), as claimThread reads it
        r#"select "id", "author", "body", "created_at", "read_by_shop_at" is null, "created_at"::text from "claim_message" where ("claim_message"."store_id" = $1 and "claim_message"."claim_id" = $2) order by "claim_message"."created_at" asc"#,
        &[store, &cid],
    )
    .await?;
    ties(&rows, 5, "claim messages")?;
    let mut entries: Vec<(i64, V)> = vec![];
    let mut unread = 0i64;
    for m in &rows {
        let author: String = m.get(1);
        let un = author == "customer" && m.get::<_, bool>(4);
        if un {
            unread += 1;
        }
        let at: DateTime<Utc> = m.get(3);
        entries.push((ms(&at), V::obj().set("kind", "message").set("id", super::cell(m, 0)).set("author", author).set("body", super::cell(m, 2)).set("at", V::Date(at)).set("unread", un).build()));
    }
    let status: String = r.get(0);
    let resolution: Option<String> = r.get(1);
    let t = |i: usize| r.get::<_, Option<DateTime<Utc>>>(i);
    let settled = match resolution.as_deref().unwrap_or("none") {
        "repair" => "repaired",
        "exchange" | "reship" => "replaced",
        "refund" | "store_credit" => "refunded",
        _ => "settled",
    };
    let mut lines: Vec<(&str, Option<DateTime<Utc>>)> = vec![
        ("approved", t(2)),
        ("refused", if status == "rejected" { t(3) } else { None }),
        ("received", t(4)),
        ("sent_back", t(6)),
        (if status == "cancelled" { "cancelled" } else { settled }, if status == "resolved" || status == "cancelled" { t(5) } else { None }),
    ];
    lines.retain(|l| l.1.is_some());
    lines.sort_by_key(|l| l.1.map(|d| ms(&d)).unwrap_or(0));
    for (key, at) in lines {
        let at = at.unwrap_or_default();
        entries.push((ms(&at), V::obj().set("kind", "status").set("key", key).set("at", V::Date(at)).build()));
    }
    entries.sort_by_key(|e| e.0);
    Ok(V::obj().set("entries", V::A(entries.into_iter().map(|e| e.1).collect())).set("unread", unread).build())
}

// ---- GST invoices: Products tab ------------------------------------------------------------

/// `gstInvoicesProducts.list` (`listProductTax`).
pub async fn product_tax(ctx: &Ctx<'_>, i: In) -> R<V> {
    if !i.raw().is_object() {
        return Err(super::bad_input("input"));
    }
    i.object(true)?;
    let filter = i.opt_enum("filter", &["all", "missing_hsn", "missing_rate", "gst_off"])?.unwrap_or_else(|| "all".into());
    let search = i.opt_raw_str("search", SEARCH_MAX)?;
    let page = i.opt_int("page", 1, PAGE_MAX)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, PAGE_SIZE_MAX)?.unwrap_or(50);
    if !super::kit_batch4::app_entry(ctx, "gst-invoices").await?.0 {
        return Err(Out::Err(crate::rpc::RpcError::new("PRECONDITION_FAILED", 412, "Install the GST invoices app first")));
    }
    let eff = r#"coalesce(nullif("variant"."hs_code", ''), nullif("product"."hs_code", ''))"#;
    let having = match filter.as_str() {
        "missing_hsn" => format!(" having count(*) filter (where {eff} is null) > 0"),
        "missing_rate" => r#" having count(*) filter (where coalesce("variant"."gst_rate_percent", "product"."gst_rate_percent") is null) > 0"#.to_string(),
        "gst_off" => r#" having count(*) filter (where not "variant"."taxable") > 0"#.to_string(),
        _ => String::new(),
    };
    let q = search.as_deref().map(super::input::js_trim).filter(|s| !s.is_empty()).map(|s| format!("%{s}%"));
    let grouped = format!(
        // rust-api-ok: fixed fragments; paged or counted below
        r#"select "product"."id", "product"."title", "product"."hs_code", "product"."gst_rate_percent", count("variant"."id")::int8, (count(*) filter (where "variant"."taxable"))::int8, min(nullif("variant"."hs_code", '')), count(distinct nullif("variant"."hs_code", ''))::int8, (count(*) filter (where {eff} is null))::int8, min("variant"."gst_rate_percent"), count(distinct "variant"."gst_rate_percent")::int8
           from "product" inner join "variant" on "variant"."product_id" = "product"."id"
           where ("product"."is_gift_card" = false and "product"."is_system_test" = false and "product"."status" <> 'archived' and "variant"."archived_at" is null and ($1::text is null or "product"."title" ilike $1)) group by "product"."id"{having}"#
    );
    let off = (page - 1) * per;
    // rust-api-ok: fixed fragments; one page (perPage <= 100) plus one row past it for the tie check
    let rows = query_c(ctx, &format!(r#"{grouped} order by "product"."title" asc limit $2 offset $3"#), &[&q, &(per + 1), &off]).await?;
    let titles: Vec<String> = rows.iter().map(|r| r.get::<_, String>(1)).collect();
    if titles.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two products share a title (TS order is not fixed)"));
    }
    // rust-api-ok: count over the same grouped query
    let total = query_c(ctx, &format!(r#"select count(*)::int8 from ({grouped}) t"#), &[&q]).await?;
    let total: i64 = total.first().map(|r| r.get(0)).unwrap_or(0);
    let rate = query_c(ctx, r#"select "gst_rate_percent" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let rate = rate.first().map(|r| super::cell(r, 0)).unwrap_or(V::I(18));
    let rows: Vec<&Row> = rows.iter().take(per as usize).collect();
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let imgs = if ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "product_media"."product_id", "media"."url", "product_media"."position"::text from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where "product_media"."product_id" = any($1) order by "product_media"."position" asc"#, &[&ids]).await?
    };
    let mut items = vec![];
    for r in rows {
        let pid: uuid::Uuid = r.get(0);
        let mine: Vec<&Row> = imgs.iter().filter(|m| m.get::<_, uuid::Uuid>(0) == pid).collect();
        if mine.len() > 1 && mine[0].get::<_, String>(2) == mine[1].get::<_, String>(2) {
            return Err(hand_back("two first photos share a position"));
        }
        let image = mine.first().map(|m| super::cell(m, 1)).unwrap_or(V::Null);
        let hs: Option<String> = r.get(2);
        let variants: i64 = r.get(4);
        let taxed: i64 = r.get(5);
        let hsn_kinds: i64 = r.get(7);
        let rate_kinds: i64 = r.get(10);
        let own_rate = super::cell(r, 3);
        let hsn_mixed = hs.as_deref().is_none_or(str::is_empty) && hsn_kinds > 1;
        let rate_mixed = matches!(own_rate, V::Null) && rate_kinds > 1;
        let trimmed = hs.as_deref().map(super::input::js_trim).filter(|s| !s.is_empty());
        let hs_code = match trimmed {
            Some(t) => V::S(t.to_string()),
            None if hsn_mixed => V::Null,
            None => super::cell(r, 6),
        };
        let gst = match own_rate {
            V::Null if rate_mixed => V::Null,
            V::Null => super::cell(r, 9),
            v => v,
        };
        items.push(
            V::obj()
                .set("id", super::cell(r, 0))
                .set("title", super::cell(r, 1))
                .set("imageUrl", image)
                .set("variants", variants)
                .set("charge", if taxed == variants { "on" } else if taxed == 0 { "off" } else { "mixed" })
                .set("hsCode", hs_code)
                .set("hsnMixed", hsn_mixed)
                .set("missingHsn", super::cell(r, 8))
                .set("gstRatePercent", gst)
                .set("rateMixed", rate_mixed)
                .build(),
        );
    }
    Ok(V::obj().set("items", V::A(items)).set("total", total).set("storeRatePercent", rate).build())
}

// ---- Sales channels ------------------------------------------------------------------------

/// `salesChannels.readiness` (`loadCatalogReadiness`).
pub async fn readiness(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let products = super::kit_batch5::seo_product_facts(ctx).await?;
    let handles = ["refund-policy", "privacy-policy", "terms-of-service", "shipping-policy", "contact-information"];
    // rust-api-ok: five handles at most
    let pages = query_c(ctx, r#"select "handle", "published_at" is not null from "page" where ("page"."store_id" = $1 and "page"."handle" = any($2))"#, &[&ctx.scope.member.store_id, &handles.to_vec()]).await?;
    let hs: Vec<String> = pages.iter().map(|r| r.get::<_, String>(0)).collect();
    if hs.iter().collect::<std::collections::HashSet<_>>().len() != hs.len() {
        return Err(hand_back("two pages share a policy handle"));
    }
    let published: Vec<String> = pages.iter().filter(|r| r.get::<_, bool>(1)).map(|r| r.get(0)).collect();
    struct Issue {
        rank: u8,
        title: String,
        v: V,
    }
    let rank = |s: &str| match s {
        "high" => 0u8,
        "medium" => 1,
        _ => 2,
    };
    let mut issues: Vec<Issue> = vec![];
    let mut ai: Vec<V> = vec![];
    let (mut details, mut descs, mut images) = (vec![], vec![], vec![]);
    let words = |t: &str| t.split(|c: char| c.is_whitespace() || c == '\u{feff}').filter(|w| !w.is_empty()).count() as i64;
    for p in &products {
        let base = |id: String, sev: &str, rule: &str, fix: &str, n: Option<i64>| {
            let mut o = V::obj().set("kind", "product").set("title", p.title.clone()).set("ref", p.id.clone()).set("id", id).set("severity", sev).set("rule", rule).set("fix", fix);
            if let Some(n) = n {
                o = o.set("n", n);
            }
            Issue { rank: rank(sev), title: p.title.clone(), v: o.build() }
        };
        let n = words(&p.body_text);
        descs.push(if n >= 40 { 1.0 } else if n >= 15 { 0.5 } else { 0.0 });
        if n < 40 {
            ai.push(V::S(p.id.clone()));
        }
        if n == 0 {
            issues.push(base(format!("{}:desc", p.id), "high", "no_description", "ai", None));
        } else if n < 15 {
            issues.push(base(format!("{}:desc", p.id), "high", "short_description", "ai", Some(n)));
        } else if n < 40 {
            issues.push(base(format!("{}:desc", p.id), "medium", "short_description", "ai", Some(n)));
        }
        let brand = p.vendor.as_deref().is_some_and(|v| !super::input::js_trim(v).is_empty());
        details.push(((brand as i64 + p.has_barcode as i64 + p.has_category as i64) as f64) / 3.0);
        if !brand && !p.has_barcode {
            issues.push(base(format!("{}:gtin", p.id), "high", "no_identifier", "gtin", None));
        }
        if !p.has_category {
            issues.push(base(format!("{}:cat", p.id), "low", "no_category", "attributes", None));
        }
        images.push((p.image_count.min(3) as f64) / 3.0);
        if p.image_count == 0 {
            issues.push(base(format!("{}:img", p.id), "high", "no_images", "images", None));
        } else if p.image_count < 3 {
            issues.push(base(format!("{}:img", p.id), "medium", "few_images", "images", Some(p.image_count)));
        }
    }
    let mut policies = vec![];
    for (ty, rule, sev, fix) in [("refund-policy", "no_refund_policy", "high", "policy"), ("shipping-policy", "no_shipping_policy", "medium", "shipping"), ("terms-of-service", "no_terms", "low", "policy")] {
        let has = published.iter().any(|p| p == ty);
        policies.push(if has { 1.0 } else { 0.0 });
        if !has {
            issues.push(Issue { rank: rank(sev), title: ty.to_string(), v: V::obj().set("id", format!("policy:{ty}")).set("kind", "policy").set("title", ty).set("ref", ty).set("severity", sev).set("rule", rule).set("fix", fix).build() });
        }
    }
    let mean = |xs: &[f64]| if xs.is_empty() { 1.0 } else { xs.iter().sum::<f64>() / xs.len() as f64 };
    let (d, de, im, po) = (js_round(mean(&details) * 100.0), js_round(mean(&descs) * 100.0), js_round(mean(&images) * 100.0), js_round(mean(&policies) * 100.0));
    issues.sort_by(|a, b| a.rank.cmp(&b.rank).then_with(|| crate::collate::locale_cmp(&a.title, &b.title)));
    let (mut hi, mut me, mut lo) = (0i64, 0i64, 0i64);
    for x in &issues {
        match x.rank {
            0 => hi += 1,
            1 => me += 1,
            _ => lo += 1,
        }
    }
    let score = (d + de + im + po) as f64 / 4.0;
    Ok(V::obj()
        .set("score", js_round(score))
        .set("parts", V::obj().set("details", d).set("descriptions", de).set("images", im).set("policies", po).build())
        .set("products", products.len() as i64)
        .set("counts", V::obj().set("high", hi).set("medium", me).set("low", lo).build())
        .set("issues", V::A(issues.into_iter().map(|x| x.v).collect()))
        .set("aiFixable", V::A(ai))
        .build())
}

// ---- Pre-orders ----------------------------------------------------------------------------

/// `preorders.overview` (`preorderOverview`).
pub async fn preorder_overview(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let pre_line = r#"("order_line"."preorder" = true or exists (select 1 from unnest("order"."tags") as t(tag) where t.tag ~* 'pre-?order'))"#;
    let counted = r#"("order"."is_test" = false and "order"."status" <> 'cancelled' and "order"."status" <> 'draft')"#;
    let since = DateTime::<Utc>::from_timestamp_millis(Utc::now().timestamp_millis() - 30 * DAY_MS).unwrap_or_default();
    // rust-api-ok: fixed fragments; one aggregate row
    let recent = query_c(ctx, &format!(r#"select count(distinct "order_line"."order_id")::int8, coalesce(sum("order_line"."quantity" * "order_line"."unit_price_paise"), 0)::int8, coalesce(sum("order_line"."quantity"), 0)::int8 from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" where ({pre_line} and {counted} and "order"."placed_at" >= $1)"#), &[&since]).await?;
    let campaigns = super::kit_batch4::preorder_summaries(ctx, None).await?;
    let products = query_c(
        ctx,
        r#"select "id", "title", "preorder_campaign_id", "preorder_enabled", "preorder_limit", coalesce('limit' = any("preorder_own"), false), "title"
           from "product" where ("product"."is_system_test" = false and "product"."status" <> 'archived' and ("product"."preorder_enabled" = true or "product"."preorder_campaign_id" is not null)) order by "product"."title" asc limit 501"#,
        &[],
    )
    .await?;
    if products.len() > 500 {
        return Err(hand_back("more than 500 pre-order products"));
    }
    ties(&products, 6, "products")?;
    // rust-api-ok: the store's markets (a handful)
    let markets = query_c(ctx, r#"select "id" as "id", "name" as "name", "is_primary" as "isPrimary", "is_primary"::text || '|' || "name" from "market" order by "market"."is_primary" desc, "market"."name" asc"#, &[]).await?;
    ties(&markets, 3, "markets")?;
    // rust-api-ok: the store's active locations (a handful)
    let locations = query_c(ctx, r#"select "id" as "id", "name" as "name", "name" from "location" where "location"."active" = true order by "location"."name" asc"#, &[]).await?;
    ties(&locations, 2, "locations")?;
    let ids: Vec<uuid::Uuid> = products.iter().map(|r| r.get(0)).collect();
    let stock = super::dashboard::SELLABLE_STOCK;
    // rust-api-ok: these products' live variants (500 products at most)
    let variants = query_c(ctx, &format!(r#"select "variant"."product_id", "variant"."preorder_override", "variant"."track_inventory", "sellable_stock"."on_hand"::int8, "sellable_stock"."reserved"::int8 from "variant" left join {stock} on "sellable_stock"."variant_id" = "variant"."id" where ("variant"."product_id" = any($1) and "variant"."archived_at" is null)"#), &[&ids]).await?;
    // rust-api-ok: fixed fragments; one row per product
    let sales = query_c(ctx, &format!(r#"select "variant"."product_id", count(distinct "order_line"."order_id")::int8 from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" inner join "variant" on "variant"."id" = "order_line"."variant_id" where ({pre_line} and {counted} and "variant"."product_id" = any($1)) group by "variant"."product_id""#), &[&ids]).await?;
    let camp = |cid: &str| campaigns.iter().find(|c| matches!(pf(c, "id"), V::S(s) if s == cid));
    let mut rows = vec![];
    for p in &products {
        let pid: uuid::Uuid = p.get(0);
        let cid: Option<uuid::Uuid> = p.get(2);
        let campaign = cid.and_then(|c| camp(&c.to_string()));
        let live = campaign.filter(|c| matches!(pf(c, "status"), V::S(s) if s == "active"));
        let p_enabled: bool = p.get(3);
        let p_limit: Option<i32> = p.get(4);
        let keeps_limit: bool = p.get(5);
        let (base_enabled, base_limit): (bool, Option<i64>) = match live {
            Some(c) => (
                true,
                if keeps_limit {
                    p_limit.map(i64::from)
                } else {
                    match pf(c, "limit") {
                        V::I(x) => Some(*x),
                        V::Null => None,
                        _ => return Err(hand_back("campaign limit")),
                    }
                },
            ),
            None => (p_enabled, p_limit.map(i64::from)),
        };
        let (mut limit, mut left, mut enabled): (Option<i64>, Option<i64>, bool) = (Some(0), Some(0), false);
        for v in variants.iter().filter(|v| v.get::<_, uuid::Uuid>(0) == pid) {
            let ov: Option<Value> = v.get(1);
            let (en, lim) = match ov.filter(|o| !o.is_null()) {
                None => (base_enabled, base_limit),
                Some(o) => {
                    if !o.is_object() {
                        return Err(hand_back("variant override not an object"));
                    }
                    let lim = match o.get("limit") {
                        None | Some(Value::Null) => base_limit,
                        Some(Value::Number(n)) => Some(n.as_i64().ok_or_else(|| hand_back("override limit"))?),
                        Some(_) => return Err(hand_back("override limit")),
                    };
                    (base_enabled && o.get("enabled") != Some(&Value::Bool(false)), lim)
                }
            };
            if !en {
                continue;
            }
            enabled = true;
            let tracked: bool = v.get(2);
            match (lim, limit, left) {
                (Some(l), Some(a), Some(b)) if tracked => {
                    let committed = (v.get::<_, Option<i64>>(4).unwrap_or(0) - v.get::<_, Option<i64>>(3).unwrap_or(0)).max(0);
                    limit = Some(a + l);
                    left = Some(b + (l - committed).max(0));
                }
                _ => {
                    limit = None;
                    left = None;
                }
            }
        }
        let orders = sales.iter().find(|s| s.get::<_, uuid::Uuid>(0) == pid).map(|s| s.get::<_, i64>(1)).unwrap_or(0);
        let status = if !enabled {
            "off"
        } else if left == Some(0) && limit.is_some_and(|l| l > 0) {
            "full"
        } else {
            "active"
        };
        let on = |x: Option<i64>| if enabled { x.map(V::I).unwrap_or(V::Null) } else { V::Null };
        rows.push(
            V::obj()
                .set("id", super::cell(p, 0))
                .set("title", super::cell(p, 1))
                .set("campaignId", super::cell(p, 2))
                .set("campaignName", campaign.map(|c| pf(c, "name").clone()).unwrap_or(V::Null))
                .set("orderCount", orders)
                .set("limit", on(limit))
                .set("left", on(left))
                .set("status", status)
                .build(),
        );
    }
    let g = |i: usize| recent.first().map(|r| r.get::<_, i64>(i)).unwrap_or(0);
    Ok(V::obj()
        .set("last30", V::obj().set("orderCount", g(0)).set("revenuePaise", g(1)).set("units", g(2)).build())
        .set("products", V::A(rows))
        .set("campaigns", V::A(campaigns))
        .set("markets", V::A(markets.iter().map(|r| V::O(obj_without_last(r))).collect()))
        .set("locations", V::A(locations.iter().map(|r| V::O(obj_without_last(r))).collect()))
        .build())
}

// ---- Growth automations --------------------------------------------------------------------

/// `marketing.automations.list` (`listGrowthAutomations`) for a store still on the legacy
/// tables; a store on the Automations engine hands back.
pub async fn growth_automations(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let mode = query_opt_c(ctx, r#"select "preferences"->>'automationsEngine' from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    if mode.and_then(|r| r.get::<_, Option<String>>(0)).as_deref() == Some("engine") {
        return Err(hand_back("store on the Automations engine"));
    }
    let n = MARKETING_AUTOMATION.cols.len();
    // rust-api-ok: the store's automations (a handful); generated columns
    let rows = query_c(ctx, &format!(r#"{}, "marketing_automation"."created_at"::text from "marketing_automation" order by "marketing_automation"."created_at" desc"#, MARKETING_AUTOMATION.select().trim_end_matches(r#" from "marketing_automation""#)), &[]).await?;
    ties(&rows, n, "automations")?;
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get("id")).collect();
    let (runs, msgs) = if ids.is_empty() {
        (vec![], vec![])
    } else {
        (
            query_c(ctx, r#"select "marketing_automation_run"."automation_id", count(*)::int8, (count(*) filter (where "marketing_automation_run"."status" = 'active'))::int8, (count(*) filter (where "marketing_automation_run"."status" = 'converted'))::int8, coalesce(sum(o.total_paise) filter (where "marketing_automation_run"."status" = 'converted' and not o.is_test), 0)::int8 from "marketing_automation_run" left join "order" o on o.id = "marketing_automation_run"."converted_order_id" where "marketing_automation_run"."automation_id" = any($1) group by "marketing_automation_run"."automation_id""#, &[&ids]).await?,
            query_c(ctx, r#"select "automation_id", (count(*) filter (where "status" = 'sent'))::int8, count("opened_at")::int8, count("clicked_at")::int8 from "marketing_message" where "marketing_message"."automation_id" = any($1) group by "marketing_message"."automation_id""#, &[&ids]).await?,
        )
    };
    let mut out = vec![];
    for r in &rows {
        let aid: uuid::Uuid = r.get("id");
        let run = runs.iter().find(|x| x.get::<_, uuid::Uuid>(0) == aid);
        let msg = msgs.iter().find(|x| x.get::<_, Option<uuid::Uuid>>(0) == Some(aid));
        let rg = |i: usize| run.map(|x| x.get::<_, i64>(i)).unwrap_or(0);
        let mg = |i: usize| msg.map(|x| x.get::<_, i64>(i)).unwrap_or(0);
        let stats = V::obj()
            .set("runs", rg(1))
            .set("active", rg(2))
            .set("converted", rg(3))
            .set("sent", mg(1))
            .set("opened", mg(2))
            .set("clicked", mg(3))
            .set("orders", rg(3))
            .set("revenuePaise", rg(4))
            .build();
        let mut f = MARKETING_AUTOMATION.fields(r);
        super::put(&mut f, "stats", stats);
        super::put(&mut f, "editable", true);
        super::put(&mut f, "engine", false);
        out.push(V::O(f));
    }
    Ok(V::A(out))
}
