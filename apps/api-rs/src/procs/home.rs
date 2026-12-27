//! Home page reads that need no visitor counts (Redis): `dashboard.tiles` (loadHomeTiles),
//! `dashboard.todos` (loadHomeTodos), `dashboard.summaryExtras` (homeFacts). `dashboard.summary`,
//! `charts` and `analytics` read live/daily visitors from Redis and stay on TS for now.
use super::order_where::{not_test_order, view_filter, COUNTS_AS_ORDER};
use super::{db_err, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Duration, FixedOffset, TimeZone, Utc};
use serde_json::Value;

pub(super) const HOME_METRICS: &[&str] = &[
    "sales", "orders", "aov", "sessions", "visitors", "conversion", "returning", "gross", "refunds",
    "discounts", "gst", "codShare", "abandoned", "shipping", "topProducts",
];
const DEFAULT_HOME_TILES: [&str; 4] = ["sessions", "sales", "orders", "conversion"];
const PREVIOUS_DEFAULT_TILES: [&str; 4] = ["sales", "orders", "visitors", "conversion"];
pub(super) const HOME_TODOS: &[&str] = &["ship", "unpaid", "upi", "balance", "preorderShip", "returns", "gst", "stock"];

/// `parseHomeTiles`.
pub fn parse_home_tiles(v: Option<&Value>) -> Vec<&'static str> {
    let empty = vec![];
    let list = v.and_then(|x| x.as_array()).unwrap_or(&empty);
    if list.len() == 4 && list.iter().zip(PREVIOUS_DEFAULT_TILES).all(|(m, p)| m.as_str() == Some(p)) {
        return DEFAULT_HOME_TILES.to_vec();
    }
    DEFAULT_HOME_TILES
        .iter()
        .enumerate()
        .map(|(i, fallback)| {
            list.get(i)
                .and_then(|m| m.as_str())
                .and_then(|m| HOME_METRICS.iter().find(|x| **x == m).copied())
                .unwrap_or(fallback)
        })
        .collect()
}

/// `parseHomeTodos`: `{ hidden }`, known items only, in HOME_TODOS order.
pub fn parse_home_todos(v: Option<&Value>) -> Vec<&'static str> {
    let raw = match v {
        Some(Value::Object(o)) => o.get("hidden"),
        _ => None,
    };
    let list: Vec<&Value> = raw.and_then(|x| x.as_array()).map(|a| a.iter().collect()).unwrap_or_default();
    HOME_TODOS.iter().copied().filter(|t| list.iter().any(|x| x.as_str() == Some(*t))).collect()
}

pub async fn tiles(ctx: &Ctx<'_>) -> R<V> {
    let m = &ctx.scope.member;
    let row = ctx
        .tx
        .query_opt(
            r#"select "home_tiles" from "store_member" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#,
            &[&m.store_id, &m.user_id],
        )
        .await
        .map_err(db_err)?;
    let v: Option<Value> = row.and_then(|r| r.get(0));
    Ok(V::A(parse_home_tiles(v.as_ref()).into_iter().map(V::from).collect()))
}

pub async fn todos(ctx: &Ctx<'_>) -> R<V> {
    let row = ctx
        .tx
        .query_opt(
            r#"select "store"."preferences" -> 'homeTodos' from "store" where "store"."id" = $1"#,
            &[&ctx.scope.member.store_id],
        )
        .await
        .map_err(db_err)?;
    let v: Option<Value> = row.and_then(|r| r.get(0));
    let hidden = parse_home_todos(v.as_ref());
    Ok(V::obj().set("hidden", V::A(hidden.into_iter().map(V::from).collect())).build())
}

pub(super) fn ist() -> FixedOffset {
    FixedOffset::east_opt(5 * 3600 + 1800).expect("ist")
}

/// `startOfDay(now, daysAgo)`: IST midnight `days_ago` days back.
pub(super) fn start_of_day(now: DateTime<Utc>, days_ago: i64) -> DateTime<Utc> {
    let wall = now.with_timezone(&ist()).date_naive() - Duration::days(days_ago);
    ist().from_local_datetime(&wall.and_hms_opt(0, 0, 0).expect("m")).single().expect("m").with_timezone(&Utc)
}

/// `paymentMixMethod(method, kind)`.
fn payment_mix_method(method: Option<&str>, kind: Option<&str>) -> &'static str {
    let from_kind = match kind.unwrap_or("") {
        "upi" => Some("upi"),
        "card" => Some("card"),
        "netbanking" => Some("netbanking"),
        "wallet" => Some("wallet"),
        "emi" | "cardless_emi" => Some("emi"),
        "paylater" => Some("pay_later"),
        "other" => Some("online"),
        _ => None,
    };
    if let Some(m) = from_kind {
        return m;
    }
    match method {
        None | Some("") => "other",
        Some("cod") => "cod",
        Some("manual") | Some("razorpay_upi") => "upi",
        Some("store_credit") => "store_credit",
        Some("gift_card") => "gift_card",
        Some(_) => "online",
    }
}

/// `homeFacts`: old to-ship orders, products out of stock, the 30-day payment mix.
pub async fn summary_extras(ctx: &Ctx<'_>) -> R<V> {
    let now = Utc::now();
    let stale_before = start_of_day(now, 30);
    let mix_from = start_of_day(now, 29);
    let unf = view_filter("unfulfilled").expect("view");
    let stale: i64 = ctx
        .tx
        .query_one(&format!(r#"select count(*) from "order" where ({unf} and "order"."placed_at" < $1)"#), &[&stale_before])
        .await
        .map_err(db_err)?
        .get(0);
    let out: i64 = ctx
        .tx
        .query_one(
            r#"select count(distinct "product"."id") from (select "variant_id", sum("on_hand")::int as "on_hand", sum("reserved")::int as "reserved" from "inventory_level" where "inventory_level"."fulfils_online" = true group by "inventory_level"."variant_id") "sellable_stock"
               inner join "variant" on "variant"."id" = "sellable_stock"."variant_id" inner join "product" on "product"."id" = "variant"."product_id"
               where (("variant"."track_inventory" = true and "variant"."archived_at" is null and "product"."status" <> 'archived') and "on_hand" - "reserved" < 1)"#,
            &[],
        )
        .await
        .map_err(db_err)?
        .get(0);
    let nt = not_test_order();
    let rows = ctx
        .tx
        .query(
            &format!(
                r#"select "order"."payment_method", "kind", count(*) from "order" left join (select distinct on ("payment"."order_id") "order_id", "method_detail" ->> 'kind' as "kind" from "payment" where ("payment"."method_detail" is not null and "payment"."created_at" >= $1) order by "payment"."order_id", "payment"."attempt" desc) "method_of" on "method_of"."order_id" = "order"."id"
                   where ("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and {nt} and {COUNTS_AS_ORDER} and "order"."placed_at" >= $1)
                   group by "order"."payment_method", "kind""#
            ),
            &[&mix_from],
        )
        .await
        .map_err(db_err)?;
    let mut counts: Vec<(&'static str, i64)> = Vec::new();
    for r in &rows {
        let m = payment_mix_method(r.get::<_, Option<&str>>(0), r.get::<_, Option<&str>>(1));
        let n: i64 = r.get(2);
        match counts.iter_mut().find(|(k, _)| *k == m) {
            Some(e) => e.1 += n,
            None => counts.push((m, n)),
        }
    }
    counts.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| crate::collate::locale_cmp(a.0, b.0)));
    let last_day = (stale_before - Duration::milliseconds(1)).with_timezone(&ist()).format("%Y-%m-%d").to_string();
    Ok(V::obj()
        .set("staleToShip", V::obj().set("count", stale).set("lastDay", last_day).build())
        .set("outOfStock", out)
        .set(
            "paymentMix",
            V::A(counts.into_iter().map(|(m, n)| V::obj().set("method", m).set("count", n).build()).collect()),
        )
        .build())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_like_ts() {
        assert_eq!(parse_home_tiles(None), DEFAULT_HOME_TILES.to_vec());
        assert_eq!(parse_home_tiles(Some(&json!(["sales", "orders", "visitors", "conversion"]))), DEFAULT_HOME_TILES.to_vec());
        assert_eq!(parse_home_tiles(Some(&json!(["gst", 3, "nope"]))), vec!["gst", "sales", "orders", "conversion"]);
        assert_eq!(parse_home_todos(Some(&json!({ "hidden": ["stock", "x", "ship"] }))), vec!["ship", "stock"]);
        assert_eq!(parse_home_todos(Some(&json!(["ship"]))), Vec::<&str>::new());
    }
}
