//! More Customers reads: `customers.sheet` (services/customer-sheet.service.ts),
//! `customers.segment` (customer-segment.service.ts getSegment) and `customers.overview`
//! (customer.service.ts customerOverview + customer-overview.ts).
use super::input::uuid_item;
use super::{bad_input, cell, query_c, query_opt_c, In, Out, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Duration, FixedOffset, TimeZone, Utc};
use std::collections::{HashMap, HashSet};

/// `customers.sheet`: the bulk-edit rows, in the order the ids were given (unknown ids skipped).
pub async fn sheet(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let ids: Vec<String> = i.opt_arr("ids", 1, 5000, uuid_item)?.ok_or_else(|| bad_input("ids"))?;
    let uuids: Vec<uuid::Uuid> = ids.iter().map(|s| uuid::Uuid::parse_str(s).map_err(|_| bad_input("ids"))).collect::<R<_>>()?;
    let rows = query_c(
        ctx,
        r#"select "id", "email", "name", "phone", "tags", "note", "gstin", "business_name", "accepts_marketing", "accepts_whatsapp", "accepts_sms", "anonymised_at" is not null from "customer" where "customer"."id" = any($1)"#,
        &[&uuids],
    )
    .await?;
    let addresses = query_c(
        ctx,
        r#"select "customer_id", "id", "name", "line1", "line2", "city", "state_code", "pincode", "phone" from "customer_address" where ("customer_address"."customer_id" = any($1) and "customer_address"."is_default" = true)"#,
        &[&uuids],
    )
    .await?;
    let mut address_of: HashMap<uuid::Uuid, V> = HashMap::new();
    for a in &addresses {
        const K: [&str; 8] = ["id", "name", "line1", "line2", "city", "stateCode", "pincode", "phone"];
        let v = V::O(K.iter().enumerate().map(|(n, k)| (k.to_string(), cell(a, n + 1))).collect());
        address_of.insert(a.get(0), v);
    }
    let by_id: HashMap<uuid::Uuid, &tokio_postgres::Row> = rows.iter().map(|r| (r.get(0), r)).collect();
    let text = |r: &tokio_postgres::Row, n: usize| V::S(r.get::<_, Option<String>>(n).unwrap_or_default());
    let mut out = vec![];
    for id in &uuids {
        let Some(r) = by_id.get(id) else { continue };
        let phone = crate::crypto::decrypt_phone(r.get(3), ctx.keys).map_err(bad_input)?;
        let tags: Option<Vec<String>> = r.get(4);
        out.push(
            V::obj()
                .set("id", cell(r, 0))
                .set("email", text(r, 1))
                .set("name", text(r, 2))
                .set("phone", V::S(phone.unwrap_or_default()))
                .set("tags", V::A(tags.unwrap_or_default().into_iter().map(V::S).collect()))
                .set("note", text(r, 5))
                .set("gstin", text(r, 6))
                .set("businessName", text(r, 7))
                .set("defaultAddress", address_of.get(id).cloned().unwrap_or(V::Null))
                .set("acceptsMarketing", cell(r, 8))
                .set("acceptsWhatsapp", cell(r, 9))
                .set("acceptsSms", cell(r, 10))
                .set("anonymised", cell(r, 11))
                .build(),
        );
    }
    Ok(V::A(out))
}

/// `customers.segment`: one saved segment, or null.
pub async fn segment(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("id")?).map_err(|_| bad_input("id"))?;
    let row = query_opt_c(
        ctx,
        r#"select "id", "store_id", "name", "rules", "created_at", "updated_at" from "customer_segment" where "customer_segment"."id" = $1"#,
        &[&id],
    )
    .await?;
    Ok(match row {
        None => V::Null,
        Some(r) => {
            const K: [&str; 6] = ["id", "storeId", "name", "rules", "createdAt", "updatedAt"];
            V::O(K.iter().enumerate().map(|(n, k)| (k.to_string(), cell(&r, n))).collect())
        }
    })
}

const WINDOW_DAYS: i64 = 7;

fn ist() -> FixedOffset {
    FixedOffset::east_opt(5 * 3600 + 1800).expect("ist")
}
/// `startOfIstDay(now, daysAgo)`.
fn ist_day_start(now: DateTime<Utc>, days_ago: i64) -> DateTime<Utc> {
    let wall = now.with_timezone(&ist()).date_naive();
    let midnight = ist().from_local_datetime(&wall.and_hms_opt(0, 0, 0).expect("m")).single().expect("m");
    midnight.with_timezone(&Utc) - Duration::days(days_ago)
}
fn ist_iso(d: DateTime<Utc>) -> String {
    d.with_timezone(&ist()).format("%Y-%m-%d").to_string()
}
/// JS `Math.round(n * 10) / 10`.
fn round1(n: f64) -> f64 {
    (n * 10.0 + 0.5).floor() / 10.0
}
fn num(x: f64) -> V {
    if x.fract() == 0.0 {
        V::I(x as i64)
    } else {
        V::F(x)
    }
}
/// core `conversionRate(orders, sessions)`.
fn conversion(orders: f64, sessions: f64) -> f64 {
    if sessions > 0.0 {
        (orders / sessions).min(1.0)
    } else {
        0.0
    }
}

struct O {
    at: DateTime<Utc>,
    day: String,
    customer: Option<uuid::Uuid>,
    repeat: bool,
}

/// `buildCustomerOverviewSeries`.
fn series(days: &[String], orders: &[O], visitors: &[i64]) -> V {
    let index: HashMap<&str, usize> = days.iter().enumerate().map(|(i, d)| (d.as_str(), i)).collect();
    let mut per_day = vec![0f64; days.len()];
    let mut active: Vec<HashSet<String>> = vec![HashSet::new(); days.len()];
    let mut repeat: Vec<HashSet<String>> = vec![HashSet::new(); days.len()];
    for (pos, o) in orders.iter().enumerate() {
        let Some(&i) = index.get(o.day.as_str()) else { continue };
        per_day[i] += 1.0;
        let key = o.customer.map(|c| c.to_string()).unwrap_or_else(|| format!("guest:{pos}"));
        active[i].insert(key.clone());
        if o.repeat {
            repeat[i].insert(key);
        }
    }
    let shop: Vec<i64> = (0..days.len()).map(|i| visitors.get(i).copied().unwrap_or(0)).collect();
    V::obj()
        .set("days", V::A(days.iter().cloned().map(V::S).collect()))
        .set("activeCustomers", V::A(active.iter().map(|s| V::I(s.len() as i64)).collect()))
        .set("repeatCustomers", V::A(repeat.iter().map(|s| V::I(s.len() as i64)).collect()))
        .set("shopVisitors", V::A(shop.iter().map(|n| V::I(*n)).collect()))
        .set("conversionRate", V::A((0..days.len()).map(|i| num(round1(conversion(per_day[i], shop[i] as f64) * 100.0))).collect()))
        .build()
}

/// `customers.overview`.
pub async fn overview(ctx: &Ctx<'_>) -> R<V> {
    let rd = ctx.redis.ok_or_else(|| Out::Fallback("no REDIS_URL (visitor counts)".into()))?;
    let now = Utc::now();
    let this_start = ist_day_start(now, WINDOW_DAYS - 1);
    let last_start = ist_day_start(now, WINDOW_DAYS * 2 - 1);
    let all_days: Vec<String> = (0..WINDOW_DAYS * 2).map(|i| ist_iso(last_start + Duration::days(i))).collect();
    let not_draft = format!(r#"("order"."status" <> 'draft' and {})"#, super::order_where::not_test_order());
    let rows = query_c(
        ctx,
        &format!(r#"select "placed_at", "customer_id" from "order" where ({not_draft} and "order"."placed_at" >= $1)"#), // rust-api-ok: fixed fragment (not_test_order), cached
        &[&last_start],
    )
    .await?;
    let ids: Vec<uuid::Uuid> = rows.iter().filter_map(|r| r.get::<_, Option<uuid::Uuid>>(1)).collect::<HashSet<_>>().into_iter().collect();
    let repeat_ids: HashSet<uuid::Uuid> = if ids.is_empty() {
        HashSet::new()
    } else {
        query_c(
            ctx,
            &format!(r#"select "customer_id", count(*) from "order" where ({not_draft} and "order"."customer_id" = any($1)) group by "order"."customer_id""#), // rust-api-ok: fixed fragment (not_test_order), cached
            &[&ids],
        )
        .await?
        .iter()
        .filter(|r| r.get::<_, i64>(1) > 1)
        .filter_map(|r| r.get::<_, Option<uuid::Uuid>>(0))
        .collect()
    };
    let orders: Vec<O> = rows
        .iter()
        .map(|r| {
            let at: DateTime<Utc> = r.get(0);
            let customer: Option<uuid::Uuid> = r.get(1);
            O { at, day: ist_iso(at), customer, repeat: customer.is_some_and(|c| repeat_ids.contains(&c)) }
        })
        .collect();
    let sid = ctx.scope.member.store_id.to_string();
    let (per_day, _) = rd.daily(&sid, &all_days).await;
    let w = WINDOW_DAYS as usize;
    let last_week = series(&all_days[..w], &orders, &per_day[..w.min(per_day.len())]);
    let this_week = series(&all_days[w..], &orders, per_day.get(w..).unwrap_or(&[]));
    let mut active: HashSet<String> = HashSet::new();
    let mut repeat: HashSet<String> = HashSet::new();
    let recent: Vec<&O> = orders.iter().filter(|o| o.at >= this_start).collect();
    for (i, o) in recent.iter().enumerate() {
        active.insert(o.customer.map(|c| c.to_string()).unwrap_or_else(|| format!("guest:{i}")));
    }
    for (i, o) in recent.iter().filter(|o| o.repeat).enumerate() {
        repeat.insert(o.customer.map(|c| c.to_string()).unwrap_or_else(|| format!("repeat-guest:{i}")));
    }
    let visitors_this: i64 = per_day.get(w..).map(|s| s.iter().sum()).unwrap_or(0);
    let visitors_last: i64 = per_day.get(..w).map(|s| s.iter().sum()).unwrap_or(0);
    let rate = if visitors_this > 0 {
        num(((conversion(recent.len() as f64, visitors_this as f64) * 1000.0) + 0.5).floor() / 10.0)
    } else {
        V::Null
    };
    Ok(V::obj()
        .set("activeCustomers", V::I(active.len() as i64))
        .set("repeatCustomers", V::I(repeat.len() as i64))
        .set("shopVisitors", V::I(visitors_this))
        .set("conversionRate", rate)
        .set("visitors", V::obj().set("value", V::I(visitors_this)).set("previous", V::I(visitors_last)).build())
        .set("thisWeek", this_week)
        .set("lastWeek", last_week)
        .build())
}
