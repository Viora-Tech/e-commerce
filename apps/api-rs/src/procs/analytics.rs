//! Analytics reads: `analytics.live` (`analyticsLive`) and `analytics.bigSaleDays`
//! (`bigSaleDays`), services/analytics.service.ts. SQL as Drizzle renders it.
use super::dashboard::{js_trim, ms, num};
use super::home::start_of_day;
use super::{cell, db_err, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use chrono::{DateTime, Duration, Utc};

const LIVE_EVENTS: i64 = 12;
const NOT_TEST: &str = r#"("order"."is_test" = false and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled')))"#;
const NEW_MONEY: &str = r#"(case when "order"."carried_over_paise" is null then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)"#;
const COUNTS_AS_ORDER: &str = r#"("order"."carried_over_paise" is null or "order"."carried_over_paise" < "order"."total_paise")"#;

fn counted() -> String {
    format!(r#"(("order"."status" <> 'draft' and {NOT_TEST}) and "order"."status" <> 'cancelled')"#)
}

/// `analytics.live`: visitors now (Redis), open carts touched in the last hour, today's orders
/// and carts as one event list, and the last hour's orders and money.
pub async fn live(ctx: &Ctx<'_>) -> R<V> {
    let rd = ctx.redis.ok_or_else(|| Out::Fallback("no REDIS_URL (visitor counts)".into()))?;
    let sid = ctx.scope.member.store_id.to_string();
    let now = ms(Utc::now());
    let hour_ago = now - Duration::milliseconds(3_600_000);
    let today = start_of_day(now, 0);
    let v = rd.live(&sid, now).await;
    let tx = ctx.tx;
    let carts: i64 = tx
        .query_one(r#"select count(*) from "cart" where ("cart"."status" = 'open' and "cart"."updated_at" >= $1)"#, &[&hour_ago])
        .await
        .map_err(db_err)?
        .get(0);
    let orders = tx
        .query(
            &format!(
                r#"select "order"."id", "order"."number", "order"."total_paise", "order"."placed_at", "customer"."name", "order"."email" from "order" left join "customer" on "customer"."id" = "order"."customer_id" where ({} and "order"."placed_at" >= $1) order by "order"."placed_at" desc limit {LIVE_EVENTS}"#,
                counted()
            ),
            &[&today],
        )
        .await
        .map_err(db_err)?;
    let cart_rows = tx
        .query(
            &format!(r#"select "id", "created_at", "email" from "cart" where "cart"."created_at" >= $1 order by "cart"."created_at" desc limit {LIVE_EVENTS}"#),
            &[&today],
        )
        .await
        .map_err(db_err)?;
    let last = tx
        .query_one(
            &format!(
                r#"select count(*), sum({NEW_MONEY})::text from "order" where (({} and {COUNTS_AS_ORDER}) and "order"."placed_at" >= $1)"#,
                counted()
            ),
            &[&hour_ago],
        )
        .await
        .map_err(db_err)?;
    let mut events: Vec<(i64, V)> = Vec::new();
    for o in &orders {
        let at: DateTime<Utc> = o.get(3);
        let id: uuid::Uuid = o.get(0);
        let number: i32 = o.get(1);
        let name: Option<String> = o.get(4);
        let email: Option<String> = o.get(5);
        let who = name.or(email).unwrap_or_default();
        let label = js_trim(&format!("#{number} {who}")).to_string();
        events.push((
            at.timestamp_millis(),
            V::obj()
                .set("id", format!("order-{id}"))
                .set("kind", "order")
                .set("at", V::Date(at))
                .set("label", label)
                .set("valuePaise", cell(o, 2))
                .build(),
        ));
    }
    for c in &cart_rows {
        let at: DateTime<Utc> = c.get(1);
        let id: uuid::Uuid = c.get(0);
        let email: Option<String> = c.get(2);
        events.push((
            at.timestamp_millis(),
            V::obj()
                .set("id", format!("cart-{id}"))
                .set("kind", "cart")
                .set("at", V::Date(at))
                .set("label", email.unwrap_or_default())
                .set("valuePaise", V::Null)
                .build(),
        ));
    }
    // Array.prototype.sort is stable: equal times keep orders before carts.
    events.sort_by(|a, b| b.0.cmp(&a.0));
    events.truncate(LIVE_EVENTS as usize);
    let revenue: Option<String> = last.get(1);
    let revenue = revenue.and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
    Ok(V::obj()
        .set(
            "visitors",
            V::obj()
                .set("last30", v.last30)
                .set("now", v.now)
                .set("perMinute", V::A(v.per_minute.iter().map(|n| V::I(*n)).collect()))
                .build(),
        )
        .set("activeCarts", carts)
        .set("ordersLastHour", last.get::<_, i64>(0))
        .set("revenueLastHourPaise", if revenue.fract() == 0.0 { V::I(revenue as i64) } else { V::F(revenue) })
        .set("events", V::A(events.into_iter().map(|(_, e)| e).collect()))
        .build())
}

/// `analytics.bigSaleDays`: the five biggest IST sales days of the last 365 days.
pub async fn big_sale_days(ctx: &Ctx<'_>) -> R<V> {
    let q = format!(
        r#"select to_char("placed_at" at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), coalesce(sum({NEW_MONEY}), 0)::bigint, count(*)::int from "order" where ("order"."status" not in ('draft', 'cancelled') and {NOT_TEST} and {COUNTS_AS_ORDER} and "order"."placed_at" >= now() - interval '365 days') group by to_char("order"."placed_at" at time zone 'Asia/Kolkata', 'YYYY-MM-DD') order by 2 desc limit 5"#
    );
    let rows = ctx.tx.query(&q, &[]).await.map_err(db_err)?;
    Ok(V::A(
        rows.iter()
            .map(|r| {
                V::obj()
                    .set("day", cell(r, 0))
                    .set("revenuePaise", num(r, 1).unwrap_or(0))
                    .set("orders", cell(r, 2))
                    .build()
            })
            .collect(),
    ))
}
