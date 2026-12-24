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
