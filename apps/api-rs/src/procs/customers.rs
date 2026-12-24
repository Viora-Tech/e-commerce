//! Customers reads: `customers.stats`, `customers.tags` (services/customer.service.ts).
use super::{db_err, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{Duration, FixedOffset, TimeZone, Utc};

/// `startOfIstDay(now, daysAgo)`.
fn ist_day_start(days_ago: i64) -> chrono::DateTime<Utc> {
    let ist = FixedOffset::east_opt(5 * 3600 + 1800).expect("ist");
    let wall = Utc::now().with_timezone(&ist).date_naive();
    let midnight = ist.from_local_datetime(&wall.and_hms_opt(0, 0, 0).expect("m")).single().expect("m");
    midnight.with_timezone(&Utc) - Duration::days(days_ago)
}

/// core `allCustomersSpentSql()`, as Drizzle renders it.
const ALL_CUSTOMERS_SPENT: &str = r#"(select coalesce(sum(greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))), 0)::bigint from "order" o
    where o.customer_id is not null and o.status <> 'draft' and not o.is_test)"#;

pub async fn stats(ctx: &Ctx<'_>) -> R<V> {
    let month_ago = Utc::now() - Duration::days(30);
    let week = ist_day_start(6);
    let prev = ist_day_start(13);
    let q = format!(
        r#"select count(*),
          count(*) filter (where "customer"."created_at" < $1)::int,
          count(*) filter (where "customer"."created_at" >= $2)::int,
          count(*) filter (where "customer"."created_at" >= $1)::int,
          count(*) filter (where "customer"."created_at" >= $3 and "customer"."created_at" < $1)::int,
          (select count(*)::int from (
            select 1 from "order" o where o.customer_id is not null and o.status <> 'draft' and not o.is_test
            group by o.customer_id having count(*) > 1) r),
          count(*) filter (where "customer"."accepts_marketing")::int,
          coalesce(round({ALL_CUSTOMERS_SPENT}::numeric / nullif(count(*), 0)), 0)::int
        from "customer" where "customer"."merged_into_id" is null"#
    );
    let r = ctx.tx.query_one(&q, &[&week, &month_ago, &prev]).await.map_err(db_err)?;
    Ok(V::obj()
        .set("total", r.get::<_, i64>(0))
        .set("totalPrevious", r.get::<_, i32>(1))
        .set("newThisMonth", r.get::<_, i32>(2))
        .set("newLast7", r.get::<_, i32>(3))
        .set("newPrevious7", r.get::<_, i32>(4))
        .set("returning", r.get::<_, i32>(5))
        .set("marketing", r.get::<_, i32>(6))
        .set("averageLifetimePaise", r.get::<_, i32>(7))
        .build())
}

/// `customerTags`: distinct tags, sorted like JS `Array.prototype.sort` (UTF-16 code units).
pub async fn tags(ctx: &Ctx<'_>) -> R<V> {
    let rows = ctx
        .tx
        .query(r#"select distinct unnest("customer"."tags") from "customer""#, &[])
        .await
        .map_err(db_err)?;
    let mut tags: Vec<Option<String>> = rows.iter().map(|r| r.get(0)).collect();
    // JS sort puts undefined last; a null tag (never written) would come back as null.
    tags.sort_by(|a, b| match (a, b) {
        (Some(a), Some(b)) => a.encode_utf16().cmp(b.encode_utf16()),
        (None, None) => std::cmp::Ordering::Equal,
        (None, _) => std::cmp::Ordering::Greater,
        (_, None) => std::cmp::Ordering::Less,
    });
    Ok(V::A(tags.into_iter().map(V::from).collect()))
}

// ---- customers.list (listCustomers) -------------------------------------------------------

use super::input::{str_item, uuid_item};
use super::order_where::Sql;
use super::{bad_input, cell, In};

const SEARCH_MAX: usize = 200;
const PAGE_SIZE_MAX: i64 = 100;

/// core `customerSpentSql(c.id)`, as Drizzle renders it.
const SPENT: &str = r#"(select coalesce(sum(greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))), 0)::int from "order" o
    where o.customer_id = c.id and o.status <> 'draft' and not o.is_test)"#;
const ORDER_COUNT: &str = r#"(
  select count(*)::int from "order" o
  where o.customer_id = c.id and o.status <> 'draft' and not o.is_test)"#;
const LAST_ORDER: &str = r#"(
  select max(o.placed_at) from "order" o
  where o.customer_id = c.id and o.status <> 'draft' and not o.is_test)"#;
const STATE: &str = r#"("c"."default_address" ->> 'stateCode')"#;
const HAS_GSTIN: &str = r#"(coalesce(btrim("c"."gstin"), '') <> '')"#;

/// `FiltersSchema` + the list's keys, read like Zod.
struct CustomerQuery {
    search: Option<String>,
    ids: Option<Vec<uuid::Uuid>>,
    segment: Option<String>,
    state_code: Option<String>,
    min_spent: Option<i64>,
    max_spent: Option<i64>,
    min_orders: Option<i64>,
    max_orders: Option<i64>,
    accepts_marketing: Option<bool>,
    tag: Option<String>,
    business: Option<bool>,
    state_codes: Option<Vec<String>>,
    tags: Option<Vec<String>>,
    accepts_sms: Option<bool>,
    accepts_whatsapp: Option<bool>,
    created_from: Option<String>,
    created_to: Option<String>,
    last_order_from: Option<String>,
    last_order_to: Option<String>,
}

fn read_query(i: &In) -> R<CustomerQuery> {
    let big = i64::MAX / 2;
    // z.string().trim().length(2): exactly 2 UTF-16 units after the trim.
    let ids = match i.opt_arr("ids", 0, PAGE_SIZE_MAX as usize, uuid_item)? {
        None => None,
        Some(v) => Some(
            v.iter()
                .map(|s| uuid::Uuid::parse_str(s).map_err(|_| bad_input("ids")))
                .collect::<R<Vec<_>>>()?,
        ),
    };
    Ok(CustomerQuery {
        search: i.opt_str("search", 0, SEARCH_MAX)?,
        ids,
        segment: i.opt_enum("segment", &["new", "returning", "subscribed"])?,
        state_code: i.opt_str("stateCode", 2, 2)?,
        min_spent: i.opt_int("minSpentPaise", 0, big)?,
        max_spent: i.opt_int("maxSpentPaise", 0, big)?,
        min_orders: i.opt_int("minOrders", 0, big)?,
        accepts_marketing: i.opt_bool("acceptsMarketing")?,
        tag: i.opt_str("tag", 1, 40)?,
        business: i.opt_bool("business")?,
        state_codes: i.opt_arr("stateCodes", 0, 40, str_item(2, 2))?,
        tags: i.opt_arr("tags", 0, 50, str_item(1, 40))?,
        max_orders: i.opt_int("maxOrders", 0, big)?,
        accepts_sms: i.opt_bool("acceptsSms")?,
        accepts_whatsapp: i.opt_bool("acceptsWhatsapp")?,
        created_from: i.opt_iso("createdFrom")?,
        created_to: i.opt_iso("createdTo")?,
        last_order_from: i.opt_iso("lastOrderFrom")?,
        last_order_to: i.opt_iso("lastOrderTo")?,
    })
}

/// `filterWhere` (services/customer.service.ts).
fn filter_where(s: &mut Sql, q: &CustomerQuery, secret: &str) -> R<String> {
    // Integer params compare with int columns: postgres-js sends any number, Postgres refuses one
    // past int4 (a 500 in TS); leave those to TS.
    let int = |n: i64| i32::try_from(n).map_err(|_| bad_input("number past int4"));
    let mut parts: Vec<String> = vec![r#""c"."merged_into_id" is null"#.into()];
    if let Some(ids) = &q.ids {
        if ids.is_empty() {
            parts.push("false".into());
        } else {
            parts.push(format!(r#""c"."id" = any({})"#, s.p(ids.clone())));
        }
    }
    if let Some(search) = q.search.as_deref().filter(|x| !x.is_empty()) {
        let like = format!("%{search}%");
        let mut or = vec![
            format!(r#""c"."name" ilike {}"#, s.p(like.clone())),
            format!(r#""c"."email" ilike {}"#, s.p(like)),
        ];
        let digits = crate::crypto::phone_digits(search);
        if digits.len() >= 4 {
            or.push(format!(
                r#""c"."phone_index" = {}"#,
                s.p(crate::crypto::phone_blind_index(&digits, secret))
            ));
        }
        parts.push(format!("({})", or.join(" or ")));
    }
    match q.segment.as_deref() {
        Some("new") => {
            let month_ago = Utc::now() - Duration::days(30);
            parts.push(format!(r#""c"."created_at" >= {}"#, s.p(month_ago)));
        }
        Some("returning") => parts.push(format!("{ORDER_COUNT} > 1")),
        Some("subscribed") => parts.push(r#""c"."accepts_marketing" = true"#.into()),
        _ => {}
    }
    if let Some(sc) = q.state_code.as_deref().filter(|x| !x.is_empty()) {
        parts.push(format!("upper({STATE}) = {}", s.p(js_upper(sc))));
    }
    if let Some(n) = q.min_spent {
        parts.push(format!("{SPENT} >= {}", s.p(int(n)?)));
    }
    if let Some(n) = q.max_spent {
        parts.push(format!("{SPENT} <= {}", s.p(int(n)?)));
    }
    if let Some(n) = q.min_orders {
        parts.push(format!("{ORDER_COUNT} >= {}", s.p(int(n)?)));
    }
    if let Some(b) = q.accepts_marketing {
        parts.push(format!(r#""c"."accepts_marketing" = {}"#, s.p(b)));
    }
    if let Some(t) = q.tag.as_deref().filter(|x| !x.is_empty()) {
        parts.push(format!(r#""c"."tags" @> array[{}]::text[]"#, s.p(t.to_string())));
    }
    match q.business {
        Some(true) => parts.push(HAS_GSTIN.into()),
        Some(false) => parts.push(format!("not {HAS_GSTIN}")),
        None => {}
    }
    if let Some(codes) = q.state_codes.as_ref().filter(|v| !v.is_empty()) {
        let up: Vec<String> = codes.iter().map(|c| js_upper(c)).collect();
        parts.push(format!("upper({STATE}) = any({}::text[])", s.p(up)));
    }
    if let Some(tags) = q.tags.as_ref().filter(|v| !v.is_empty()) {
        parts.push(format!(r#""c"."tags" && {}::text[]"#, s.p(tags.clone())));
    }
    if let Some(n) = q.max_orders {
        parts.push(format!("{ORDER_COUNT} <= {}", s.p(int(n)?)));
    }
    if let Some(b) = q.accepts_sms {
        parts.push(format!(r#""c"."accepts_sms" = {}"#, s.p(b)));
    }
    if let Some(b) = q.accepts_whatsapp {
        parts.push(format!(r#""c"."accepts_whatsapp" = {}"#, s.p(b)));
    }
    let ts = |x: &str| super::order_where::js_date(x).ok_or_else(|| bad_input("date"));
    if let Some(x) = q.created_from.as_deref() {
        parts.push(format!(r#""c"."created_at" >= {}"#, s.p(ts(x)?)));
    }
    if let Some(x) = q.created_to.as_deref() {
        parts.push(format!(r#""c"."created_at" < {}"#, s.p(ts(x)?)));
    }
    if let Some(x) = &q.last_order_from {
        parts.push(format!("{LAST_ORDER} >= {}::text::timestamptz", s.p(x.clone())));
    }
    if let Some(x) = &q.last_order_to {
        parts.push(format!("{LAST_ORDER} < {}::text::timestamptz", s.p(x.clone())));
    }
    Ok(parts.join(" and "))
}

/// JS `toUpperCase` for the two-letter codes (ASCII is what reaches it in practice; Unicode
/// upper-casing via Rust's `to_uppercase` matches JS for the rest).
fn js_upper(s: &str) -> String {
    s.to_uppercase()
}

pub async fn list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let q = read_query(&i)?;
    let page = i.opt_int("page", 1, i64::MAX / 2)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, PAGE_SIZE_MAX)?.unwrap_or(25);
    let sort = i.opt_enum("sort", &["recent", "name", "orders", "spent"])?;
    let Some(secret) = ctx.keys.current.as_deref() else {
        return Err(bad_input("no SETTINGS_SECRET"));
    };
    let mut s = Sql::default();
    let w = filter_where(&mut s, &q, secret)?;
    let total: i64 = ctx
        .tx
        .query_one(&format!(r#"select count(*) from "customer" "c" where {w}"#), &s.refs())
        .await
        .map_err(db_err)?
        .get(0);
    let order_by = match sort.as_deref().unwrap_or("recent") {
        "name" => r#""c"."name" asc, "c"."email" asc"#.to_string(),
        "orders" => format!(r#"{ORDER_COUNT} desc, "c"."created_at" desc"#),
        "spent" => format!(r#"{SPENT} desc, "c"."created_at" desc"#),
        _ => r#""c"."created_at" desc"#.to_string(),
    };
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    let rows = ctx
        .tx
        .query(
            &format!(
                r#"select "c"."id", "c"."name", "c"."email", "c"."phone", ("c"."default_address" ->> 'city'),
                     {STATE}, "c"."tags", "c"."accepts_marketing", {HAS_GSTIN}, {ORDER_COUNT}, {SPENT},
                     {LAST_ORDER}::text, "c"."created_at"
                   from "customer" "c" where {w} order by {order_by} limit {lim} offset {off}"#
            ),
            &s.refs(),
        )
        .await
        .map_err(db_err)?;
    let mut items = Vec::with_capacity(rows.len());
    for r in &rows {
        let phone = crate::crypto::decrypt_phone(r.get(3), ctx.keys).map_err(bad_input)?;
        items.push(
            V::obj()
                .set("id", cell(r, 0))
                .set("name", cell(r, 1))
                .set("email", cell(r, 2))
                .set("phone", phone)
                .set("city", cell(r, 4))
                .set("stateCode", cell(r, 5))
                .set("tags", cell(r, 6))
                .set("acceptsMarketing", cell(r, 7))
                .set("hasGstin", cell(r, 8))
                .set("orderCount", cell(r, 9))
                .set("spentPaise", cell(r, 10))
                .set("lastOrderAt", cell(r, 11))
                .set("createdAt", cell(r, 12))
                .build(),
        );
    }
    Ok(V::obj().set("items", V::A(items)).set("total", total).build())
}
