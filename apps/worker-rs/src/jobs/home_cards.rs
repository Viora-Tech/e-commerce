//! home-cards: a copy of `createHomeCardsRefresh` (apps/worker/src/home-cards.ts) with
//! `refreshHomeCards`, `homeCardFacts`, `productPages`, `salesBetween`, `firstImages`
//! (packages/core/src/home-cards/service.ts), `buildHomeCards` / `staleCollectionReason`
//! (home-cards/rules.ts) and `abandonedStats` (cart/abandoned.ts). The SQL is the SQL drizzle
//! sends for those queries (captured with `onStatement`), so counts and sums are Postgres's own.

use crate::db::Cached;
use super::affiliates::js_round;
use super::prune::js_now;
use super::Ctx;
use crate::db::{store_ids, with_store};
use chrono::{DateTime, Datelike, Duration, Utc};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const DAY_MS: i64 = 86_400_000;
const DISMISS_MS: i64 = 30 * DAY_MS;
const PAGE_ROWS: i64 = 20;
const BEST_SELLER_ROWS: usize = 10;
const SALES_ROWS: i64 = 30;
const LOW_STOCK_THRESHOLD: i64 = 5;
const ABANDONED_AFTER_MS: i64 = 60 * 60_000;

const HOME_CARD_LIMIT: usize = 6;
const MIN_PAGE_SESSIONS: i64 = 100;
const WEAK_ADD_TO_CART_RATE: f64 = 0.01;
const MIN_REPEAT_BUYERS: i64 = 10;
const MIN_BESTSELLER_UNITS: i64 = 5;
const OLD_UNFULFILLED_DAYS: i64 = 3;
const MIN_ABANDONED_CARTS: i64 = 3;
const MIN_TREND_PERCENT: i64 = 100;
const MIN_TREND_UNITS: i64 = 3;

/// `paymentNotFinished` (order/test-orders.ts).
const PAYMENT_NOT_FINISHED: &str = "(\"order\".\"cart_id\" is not null and \"order\".\"checkout_paid_at\" is null and \"order\".\"imported_from\" is null and coalesce(\"order\".\"payment_method\", 'manual') not in ('cod', 'manual') and \"order\".\"payment_status\" <> 'authorized' and \"order\".\"status\" in ('open', 'cancelled'))";
/// `NET_UNITS` (order/net-units.ts).
const NET_UNITS: &str = "(\"order_line\".\"quantity\" - least((select coalesce(sum(\"return_request_line\".\"quantity\"), 0)
  from \"return_request_line\" join \"return_request\" on \"return_request\".\"id\" = \"return_request_line\".\"return_request_id\"
  where \"return_request_line\".\"order_line_id\" = \"order_line\".\"id\"
    and \"return_request\".\"status\" not in ('rejected', 'cancelled')
    and (\"return_request\".\"kind\" <> 'warranty' or \"return_request\".\"resolution\" in ('refund', 'store_credit', 'exchange'))), \"order_line\".\"quantity\"))";

fn real_order() -> String {
    // realOrder: not a draft, not cancelled, notTestOrder, countsAsOrder.
    format!(
        "(\"order\".\"status\" <> 'draft' and \"order\".\"status\" <> 'cancelled' and (\"order\".\"is_test\" = false and not {PAYMENT_NOT_FINISHED}) and (\"order\".\"carried_over_paise\" is null or \"order\".\"carried_over_paise\" < \"order\".\"total_paise\"))"
    )
}

#[derive(Clone, Debug)]
struct ProductRef {
    id: Uuid,
    title: String,
    image: Option<String>,
}

#[derive(Clone, Debug)]
struct Page {
    p: ProductRef,
    sessions: i64,
    add_to_carts: i64,
}

#[derive(Clone, Debug)]
struct Best {
    p: ProductRef,
    units_sold: i64,
    available: Option<i64>,
}

#[derive(Clone, Debug)]
struct Sale {
    p: ProductRef,
    units: i64,
    revenue: i64,
    previous: i64,
}

#[derive(Clone, Debug, Default)]
pub struct Facts {
    pages: Vec<Page>,
    collections: Vec<(Uuid, String, Option<String>)>,
    repeat_buyers: i64,
    has_repeat_segment: bool,
    best: Vec<Best>,
    low_stock_threshold: i64,
    unfulfilled: (i64, i64),
    abandoned: (i64, i64),
    sales: Vec<Sale>,
}

async fn first_images(tx: &Transaction<'_>, ids: &[Uuid]) -> anyhow::Result<Vec<(Uuid, String)>> {
    let mut out: Vec<(Uuid, String)> = Vec::new();
    if ids.is_empty() {
        return Ok(out);
    }
    for r in tx
        .q(
            "select \"product_media\".\"product_id\", \"media\".\"url\" from \"product_media\" inner join \"media\" on \"media\".\"id\" = \"product_media\".\"media_id\" where \"product_media\".\"product_id\" in (select unnest($1::uuid[])) order by \"product_media\".\"position\" asc",
            &[&ids],
        )
        .await?
    {
        let id: Uuid = r.get(0);
        if !out.iter().any(|(p, _)| *p == id) {
            out.push((id, r.get(1)));
        }
    }
    Ok(out)
}

fn image_of(images: &[(Uuid, String)], id: Uuid) -> Option<String> {
    images.iter().find(|(p, _)| *p == id).map(|(_, u)| u.clone())
}

/// A numeric / bigint aggregate read as JS `Number`.
fn num(r: &tokio_postgres::Row, i: usize) -> i64 {
    // Sums come back as numeric (text cast) so no precision is lost before the conversion.
    r.get::<_, Option<String>>(i).and_then(|s| s.parse::<f64>().ok()).map(|f| f as i64).unwrap_or(0)
}

async fn product_pages(tx: &Transaction<'_>, since: DateTime<Utc>) -> anyhow::Result<Vec<Page>> {
    let visits = tx
        .q(
            "select substring(\"landing_path\" from '/products/([^/?#]+)'), count(*) from \"marketing_session\" where (\"marketing_session\".\"started_at\" >= $1 and \"marketing_session\".\"landing_path\" like '%/products/%') group by substring(\"marketing_session\".\"landing_path\" from '/products/([^/?#]+)') order by count(*) desc limit $2",
            &[&since, &PAGE_ROWS],
        )
        .await?;
    let visits: Vec<(Option<String>, i64)> = visits.iter().map(|r| (r.get(0), r.get(1))).collect();
    let handles: Vec<String> = visits.iter().filter_map(|(h, _)| h.clone().filter(|h| !h.is_empty())).collect();
    if handles.is_empty() {
        return Ok(vec![]);
    }
    let products = tx
        .q(
            "select \"id\", \"handle\", \"title\" from \"product\" where (\"product\".\"handle\" in (select unnest($1::text[])) and \"product\".\"status\" = 'active' and \"product\".\"is_system_test\" = false)",
            &[&handles],
        )
        .await?;
    let ids: Vec<Uuid> = products.iter().map(|r| r.get(0)).collect();
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let carts = tx
        .q(
            "select \"variant\".\"product_id\", count(distinct \"cart\".\"id\") from \"cart_line\" inner join \"cart\" on \"cart\".\"id\" = \"cart_line\".\"cart_id\" inner join \"variant\" on \"variant\".\"id\" = \"cart_line\".\"variant_id\" where (\"variant\".\"product_id\" in (select unnest($1::uuid[])) and \"cart\".\"created_at\" >= $2) group by \"variant\".\"product_id\"",
            &[&ids, &since],
        )
        .await?;
    let images = first_images(tx, &ids).await?;
    Ok(products
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            let handle: String = r.get(1);
            Page {
                p: ProductRef { id, title: r.get(2), image: image_of(&images, id) },
                // Map semantics: the last row for a key wins.
                sessions: visits.iter().rev().find(|(h, _)| h.as_deref() == Some(handle.as_str())).map(|(_, n)| *n).unwrap_or(0),
                add_to_carts: carts.iter().rev().find(|c| c.get::<_, Uuid>(0) == id).map(|c| c.get::<_, i64>(1)).unwrap_or(0),
            }
        })
        .collect())
}

/// `salesBetween(ctx, from, to, limit, only)`: (product, title, units, revenue).
async fn sales_between(tx: &Transaction<'_>, from: DateTime<Utc>, to: DateTime<Utc>, limit: i64, only: Option<&[Uuid]>) -> anyhow::Result<Vec<(Uuid, String, i64, i64)>> {
    let only_sql = if only.is_some() { " and \"variant\".\"product_id\" in (select unnest($4::uuid[]))" } else { "" };
    let sql = format!(
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        "select \"variant\".\"product_id\", \"product\".\"title\", sum({NET_UNITS})::text, sum((case when \"order\".\"carried_over_paise\" is null then (\"order_line\".\"quantity\" * \"order_line\".\"unit_price_paise\") else coalesce((\"order_line\".\"quantity\" * \"order_line\".\"unit_price_paise\") - round((\"order_line\".\"quantity\" * \"order_line\".\"unit_price_paise\")::numeric * \"order\".\"carried_over_paise\" / nullif(\"order\".\"total_paise\", 0))::int, 0) end))::text \
         from \"order_line\" inner join \"order\" on \"order\".\"id\" = \"order_line\".\"order_id\" inner join \"variant\" on \"variant\".\"id\" = \"order_line\".\"variant_id\" inner join \"product\" on \"product\".\"id\" = \"variant\".\"product_id\" \
         where ({} and \"order_line\".\"gift_card\" = false and \"order\".\"placed_at\" >= $1 and \"order\".\"placed_at\" < $2{only_sql}) \
         group by \"variant\".\"product_id\", \"product\".\"title\" order by sum({NET_UNITS}) desc limit $3",
        real_order()
    );
    let rows = match only {
        Some(ids) => tx.q(&sql, &[&from, &to, &limit, &ids]).await?,
        None => tx.q(&sql, &[&from, &to, &limit]).await?,
    };
    Ok(rows.iter().map(|r| (r.get(0), r.get(1), num(r, 2), num(r, 3))).collect())
}

/// JS `Number(v)` for a segment condition's value.
fn js_number(v: Option<&Json>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Json::Null) => 0.0,
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Json::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        Some(_) => f64::NAN,
    }
}

async fn home_card_facts(tx: &Transaction<'_>, store: Uuid, now: DateTime<Utc>) -> anyhow::Result<Facts> {
    let month = now - Duration::milliseconds(30 * DAY_MS);
    let month_before = now - Duration::milliseconds(60 * DAY_MS);
    let pages = product_pages(tx, month).await?;
    let collections = tx
        .q("select \"collection\".\"id\", \"collection\".\"title\", \"media\".\"url\" from \"collection\" left join \"media\" on \"media\".\"id\" = \"collection\".\"image_media_id\" where \"collection\".\"status\" = 'active'", &[])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect();
    let repeat: i64 = tx
        .q_one(
            // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
            &format!("select count(*) from (select \"customer_id\" from \"order\" where ({} and \"order\".\"customer_id\" is not null) group by \"order\".\"customer_id\" having count(*) >= 2) \"repeat_buyers\"", real_order()),
            &[],
        )
        .await?
        .get(0);
    let mut has_repeat_segment = false;
    // rust-api-ok: per-store table under row-level security; a store has few segments
    for r in tx.q("select \"rules\" from \"customer_segment\"", &[]).await? {
        let rules: Json = r.get(0);
        let Some(conds) = rules.get("conditions").and_then(Json::as_array) else { anyhow::bail!("customer segment without conditions") };
        if conds.iter().any(|c| {
            c.get("field").and_then(Json::as_str) == Some("orders") && matches!(c.get("op").and_then(Json::as_str), Some("gte" | "eq")) && js_number(c.get("value")) >= 2.0
        }) {
            has_repeat_segment = true;
        }
    }
    let this_month = sales_between(tx, month, now, SALES_ROWS, None).await?;
    let ids: Vec<Uuid> = this_month.iter().map(|r| r.0).collect();
    let before = if ids.is_empty() { vec![] } else { sales_between(tx, month_before, month, SALES_ROWS, Some(&ids)).await? };
    let best: Vec<&(Uuid, String, i64, i64)> = this_month.iter().take(BEST_SELLER_ROWS).collect();
    let best_ids: Vec<Uuid> = best.iter().map(|r| r.0).collect();
    let stock: Vec<(Uuid, i64)> = if best_ids.is_empty() {
        vec![]
    } else {
        tx.q(
            "select \"variant\".\"product_id\", sum(\"sellable_stock\".\"on_hand\" - \"sellable_stock\".\"reserved\")::text from \
             (select \"variant_id\", sum(\"on_hand\")::int as \"on_hand\", sum(\"reserved\")::int as \"reserved\" from \"inventory_level\" where \"inventory_level\".\"fulfils_online\" = true group by \"inventory_level\".\"variant_id\") \"sellable_stock\" \
             inner join \"variant\" on \"variant\".\"id\" = \"sellable_stock\".\"variant_id\" \
             where (\"variant\".\"product_id\" in (select unnest($1::uuid[])) and \"variant\".\"track_inventory\" = true and \"variant\".\"archived_at\" is null) group by \"variant\".\"product_id\"",
            &[&best_ids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), num(r, 1)))
        .collect()
    };
    let images = first_images(tx, &ids).await?;
    let w = tx
        .q_one(
            &format!(
                // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
                "select count(*), min(\"placed_at\") from \"order\" where (\"order\".\"status\" = 'open' and (\"order\".\"is_test\" = false and not {PAYMENT_NOT_FINISHED}) and \"order\".\"fulfillment_status\" in ('unfulfilled', 'partially_fulfilled') and \"order\".\"placed_at\" < $1)"
            ),
            &[&(now - Duration::milliseconds(DAY_MS))],
        )
        .await?;
    let waiting: i64 = w.get(0);
    let oldest: Option<DateTime<Utc>> = w.get(1);
    let oldest_days = oldest.map(|o| (now - o).num_milliseconds().div_euclid(DAY_MS)).unwrap_or(0);
    let abandoned = abandoned_stats(tx, now, now - Duration::milliseconds(7 * DAY_MS)).await?;
    let threshold = tx
        .q_opt("select \"low_stock_threshold\" from \"store\" where \"store\".\"id\" = $1 limit 1", &[&store])
        .await?
        .and_then(|r| r.get::<_, Option<i32>>(0))
        .map(i64::from)
        .unwrap_or(LOW_STOCK_THRESHOLD);
    let pref = |id: Uuid, title: &str| ProductRef { id, title: title.to_string(), image: image_of(&images, id) };
    Ok(Facts {
        pages,
        collections,
        repeat_buyers: repeat,
        has_repeat_segment,
        best: best
            .iter()
            .map(|r| Best { p: pref(r.0, &r.1), units_sold: r.2, available: stock.iter().rev().find(|s| s.0 == r.0).map(|s| s.1) })
            .collect(),
        low_stock_threshold: threshold,
        unfulfilled: (waiting, oldest_days),
        abandoned,
        sales: this_month
            .iter()
            .map(|r| Sale { p: pref(r.0, &r.1), units: r.2, revenue: r.3, previous: before.iter().rev().find(|b| b.0 == r.0).map(|b| b.3).unwrap_or(0) })
            .collect(),
    })
}

/// `abandonedStats(ctx, { days: 7, now })`: (notRecovered, valuePaise).
async fn abandoned_stats(tx: &Transaction<'_>, now: DateTime<Utc>, since: DateTime<Utc>) -> anyhow::Result<(i64, i64)> {
    let elsewhere = |extra: &str| {
        format!(
            "exists (select 1 from \"order\" where \"order\".\"store_id\" = \"cart\".\"store_id\"
    and \"order\".\"status\" not in ('draft', 'cancelled') and \"order\".\"is_test\" = false
    and \"order\".\"imported_from\" is null and not {PAYMENT_NOT_FINISHED}
    and (\"order\".\"cart_id\" is null or \"order\".\"cart_id\" <> \"cart\".\"id\")
    and \"order\".\"placed_at\" >= \"cart\".\"updated_at\"
    and \"order\".\"placed_at\" < \"cart\".\"updated_at\" + interval '7 days'
    and ((\"cart\".\"customer_id\" is not null and \"order\".\"customer_id\" = \"cart\".\"customer_id\")
      or (\"cart\".\"email\" is not null and lower(\"order\".\"email\") = lower(\"cart\".\"email\"))
      or (\"cart\".\"phone\" is not null and \"order\".\"phone\" = \"cart\".\"phone\"))
    {extra})"
        )
    };
    let converted = format!("(\"cart\".\"status\" = 'converted' and not exists (select 1 from \"order\" where \"order\".\"cart_id\" = \"cart\".\"id\" and {PAYMENT_NOT_FINISHED}))");
    let recovered = format!("({converted} or {})", elsewhere("and \"cart\".\"recovery_sent_at\" is not null and \"order\".\"placed_at\" >= \"cart\".\"recovery_sent_at\""));
    let bought = elsewhere("and (\"cart\".\"recovery_sent_at\" is null or \"order\".\"placed_at\" < \"cart\".\"recovery_sent_at\")");
    let sql = format!(
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        "select {recovered}, (select coalesce(sum(cl.quantity * cl.unit_price_paise), 0)::int from cart_line cl where cl.cart_id = cart.id) from \"cart\" \
         where ((\"cart\".\"email\" is not null or \"cart\".\"phone\" is not null) and coalesce(\"cart\".\"email\", '') not ilike $1 and \"cart\".\"updated_at\" >= $2 and \"cart\".\"updated_at\" < $3 \
         and (select coalesce(sum(cl.quantity), 0)::int from cart_line cl where cl.cart_id = cart.id) > 0 and (not {converted} or \"cart\".\"recovery_sent_at\" is not null) and not {bought})"
    );
    let until = now - Duration::milliseconds(ABANDONED_AFTER_MS);
    let rows = tx.q(&sql, &[&"%@simulator.amazonses.com", &since, &until]).await?;
    let mut not_recovered = 0;
    let mut value = 0i64;
    for r in rows {
        if !r.get::<_, bool>(0) {
            not_recovered += 1;
            value += r.get::<_, i32>(1) as i64;
        }
    }
    Ok((not_recovered, value))
}

// ---- rules.ts ---------------------------------------------------------------------------------

const SEASONS: [(&[&str], &[u32]); 18] = [
    (&["raksha bandhan", "rakshabandhan", "rakhi"], &[7, 8]),
    (&["independence day"], &[7, 8]),
    (&["ganesh", "ganpati", "onam"], &[8, 9]),
    (&["navratri", "dussehra", "durga puja", "garba"], &[9, 10]),
    (&["karwa chauth"], &[9, 10]),
    (&["diwali", "deepavali", "dhanteras", "bhai dooj"], &[9, 10, 11]),
    (&["black friday", "cyber monday"], &[11]),
    (&["christmas", "xmas"], &[11, 12]),
    (&["new year"], &[12, 1]),
    (&["lohri", "pongal", "sankranti", "republic day"], &[12, 1]),
    (&["valentine"], &[1, 2]),
    (&["holi"], &[2, 3]),
    (&["mother's day", "mothers day"], &[4, 5]),
    (&["father's day", "fathers day"], &[5, 6]),
    (&["back to school"], &[5, 6, 7]),
    (&["summer"], &[3, 4, 5, 6]),
    (&["monsoon"], &[6, 7, 8, 9]),
    (&["winter"], &[10, 11, 12, 1, 2]),
];

/// `new RegExp('(^|[^a-z])(words)([^a-z]|$)', 'i').test(title)`. Without the `u` flag JS folds
/// case for ASCII letters only, so an ASCII-lowercased title matched case-sensitively is the same.
fn season_hit(title_lower: &[u8], words: &[&str]) -> bool {
    let letter = |b: u8| b.is_ascii_lowercase();
    words.iter().any(|w| {
        let w = w.as_bytes();
        (0..title_lower.len()).any(|i| {
            title_lower[i..].starts_with(w) && (i == 0 || !letter(title_lower[i - 1])) && title_lower.get(i + w.len()).is_none_or(|b| !letter(*b))
        })
    })
}

/// `staleCollectionReason(title, month, year)`.
pub fn stale_collection_reason(title: &str, month: u32, year: i32) -> Option<&'static str> {
    // /(?:^|\D)(20\d{2})(?!\d)/g
    let b = title.as_bytes();
    let mut years = Vec::new();
    for i in 0..b.len() {
        if i + 4 <= b.len() && b[i] == b'2' && b[i + 1] == b'0' && b[i + 2].is_ascii_digit() && b[i + 3].is_ascii_digit() && (i == 0 || !b[i - 1].is_ascii_digit()) && b.get(i + 4).is_none_or(|c| !c.is_ascii_digit()) {
            years.push(std::str::from_utf8(&b[i..i + 4]).unwrap().parse::<i32>().unwrap());
        }
    }
    if years.iter().max().is_some_and(|m| *m < year) {
        return Some("year");
    }
    // ASCII lowercase keeps byte positions, so a non-ASCII byte is never a letter here.
    let lower = title.to_ascii_lowercase();
    let hits: Vec<&[u32]> = SEASONS.iter().filter(|(w, _)| season_hit(lower.as_bytes(), w)).map(|(_, m)| *m).collect();
    if !hits.is_empty() && !hits.iter().any(|m| m.contains(&month)) {
        return Some("season");
    }
    None
}

fn percent_up(now: i64, before: i64) -> i64 {
    js_round((now - before) as f64 / before as f64 * 100.0)
}

fn pref_json(p: &ProductRef) -> (String, Json, Json, Json) {
    (p.id.to_string(), json!(p.id.to_string()), json!(p.title), json!(p.image))
}

/// `buildHomeCards(facts, { month, year })`.
fn build_home_cards(f: &Facts, month: u32, year: i32) -> Vec<Json> {
    let mut cards: Vec<(i64, Json)> = Vec::new();
    if f.unfulfilled.0 > 0 && f.unfulfilled.1 > OLD_UNFULFILLED_DAYS {
        cards.push((100, json!({ "key": "old_unfulfilled", "priority": 100, "kind": "old_unfulfilled", "orders": f.unfulfilled.0, "oldestDays": f.unfulfilled.1 })));
    }
    let mut restock: Vec<&Best> = f.best.iter().filter(|p| p.available.is_some_and(|a| p.units_sold >= MIN_BESTSELLER_UNITS && a <= f.low_stock_threshold)).collect();
    restock.sort_by(|a, b| b.units_sold.cmp(&a.units_sold));
    for p in restock.into_iter().take(2) {
        let available = p.available.unwrap_or(0).max(0);
        let (id, pid, title, img) = pref_json(&p.p);
        let days_left = (available as f64 / (p.units_sold as f64 / 30.0)).floor() as i64;
        cards.push((90, json!({ "key": format!("restock_bestseller:{id}"), "priority": 90, "kind": "restock_bestseller", "productId": pid, "title": title, "imageUrl": img, "available": available, "unitsSold": p.units_sold, "daysLeft": days_left })));
    }
    let mut weak: Vec<&Page> = f.pages.iter().filter(|p| p.sessions >= MIN_PAGE_SESSIONS && (p.add_to_carts as f64 / p.sessions as f64) < WEAK_ADD_TO_CART_RATE).collect();
    weak.sort_by(|a, b| b.sessions.cmp(&a.sessions));
    for p in weak.into_iter().take(2) {
        let (id, pid, title, img) = pref_json(&p.p);
        cards.push((80, json!({ "key": format!("weak_product_page:{id}"), "priority": 80, "kind": "weak_product_page", "productId": pid, "title": title, "imageUrl": img, "sessions": p.sessions, "addToCarts": p.add_to_carts })));
    }
    for (id, title, img) in &f.collections {
        if let Some(reason) = stale_collection_reason(title, month, year) {
            cards.push((70, json!({ "key": format!("stale_collection:{id}"), "priority": 70, "kind": "stale_collection", "collectionId": id.to_string(), "title": title, "imageUrl": img, "reason": reason })));
        }
    }
    if f.abandoned.0 >= MIN_ABANDONED_CARTS {
        cards.push((60, json!({ "key": "abandoned_checkouts", "priority": 60, "kind": "abandoned_checkouts", "carts": f.abandoned.0, "valuePaise": f.abandoned.1 })));
    }
    let mut trending: Vec<&Sale> = f.sales.iter().filter(|p| p.previous > 0 && p.units >= MIN_TREND_UNITS && percent_up(p.revenue, p.previous) >= MIN_TREND_PERCENT).collect();
    trending.sort_by(|a, b| (b.revenue - b.previous).cmp(&(a.revenue - a.previous)));
    if let Some(t) = trending.first() {
        let (id, pid, title, img) = pref_json(&t.p);
        cards.push((50, json!({ "key": format!("product_trending:{id}"), "priority": 50, "kind": "product_trending", "productId": pid, "title": title, "imageUrl": img, "percent": percent_up(t.revenue, t.previous), "revenuePaise": t.revenue })));
    }
    if f.repeat_buyers >= MIN_REPEAT_BUYERS && !f.has_repeat_segment {
        cards.push((40, json!({ "key": "repeat_buyers", "priority": 40, "kind": "repeat_buyers", "customers": f.repeat_buyers })));
    }
    cards.sort_by(|a, b| b.0.cmp(&a.0));
    cards.into_iter().take(HOME_CARD_LIMIT).map(|c| c.1).collect()
}

/// `refreshHomeCards(ctx, now)`: the number of cards.
pub async fn refresh(tx: &Transaction<'_>, store: Uuid, now: DateTime<Utc>) -> anyhow::Result<usize> {
    let local = now + Duration::minutes(330);
    let cards = build_home_cards(&home_card_facts(tx, store, now).await?, local.month(), local.year());
    let keys: Vec<String> = cards.iter().map(|c| c["key"].as_str().unwrap_or_default().to_string()).collect();
    if keys.is_empty() {
        tx.exec("delete from \"home_card\" where \"home_card\".\"dismissed_at\" is null", &[]).await?;
    } else {
        tx.exec("delete from \"home_card\" where (\"home_card\".\"dismissed_at\" is null and \"home_card\".\"key\" not in (select unnest($1::text[])))", &[&keys]).await?;
    }
    tx.exec("delete from \"home_card\" where \"home_card\".\"dismissed_at\" < $1", &[&(now - Duration::milliseconds(DISMISS_MS))]).await?;
    if !cards.is_empty() {
        // One upsert for every card (keys are unique: one card per key).
        let ids: Vec<Uuid> = cards.iter().map(|_| Uuid::now_v7()).collect();
        tx.exec(
            "insert into \"home_card\" (\"id\", \"store_id\", \"key\", \"data\", \"refreshed_at\") select u.id, $1, u.key, u.data, $2 from unnest($3::uuid[], $4::text[], $5::jsonb[]) as u(id, key, data) on conflict (\"store_id\", \"key\") do update set \"data\" = excluded.\"data\", \"refreshed_at\" = excluded.\"refreshed_at\"",
            &[&store, &now, &ids, &keys, &cards],
        )
        .await?;
    }
    tx.exec(
        "insert into \"home_card_run\" (\"store_id\", \"refreshed_at\") values ($1, $2) on conflict (\"store_id\") do update set \"refreshed_at\" = excluded.\"refreshed_at\"",
        &[&store, &now],
    )
    .await?;
    Ok(cards.len())
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = store_ids(&ctx.pool, "select stores_with_home_cards_due($1) as id", &[&js_now()]).await?;
    let mut cards = 0;
    for store in &stores {
        let sid: Uuid = store.parse()?;
        let out = with_store(&ctx.pool, store, move |tx| async move { refresh(tx, sid, js_now()).await }.boxed()).await;
        match out {
            Ok(n) => cards += n,
            Err(e) => eprintln!("home cards refresh failed {store}: {e:#}"),
        }
    }
    Ok(json!({ "stores": stores.len(), "cards": cards }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_collections_like_ts() {
        assert_eq!(stale_collection_reason("Diwali Sale 2025", 12, 2026), Some("year"));
        assert_eq!(stale_collection_reason("Diwali picks", 12, 2026), Some("season"));
        assert_eq!(stale_collection_reason("Diwali picks", 10, 2026), None);
        assert_eq!(stale_collection_reason("CHRISTMAS gifts", 12, 2026), None);
        assert_eq!(stale_collection_reason("Holiday", 12, 2026), None);
        assert_eq!(stale_collection_reason("Winterwear", 6, 2026), None);
        assert_eq!(stale_collection_reason("Winter-wear", 6, 2026), Some("season"));
        assert_eq!(stale_collection_reason("Model 12026", 6, 2026), None);
        assert_eq!(stale_collection_reason("Best of 2026", 6, 2026), None);
        assert_eq!(stale_collection_reason("New Year + summer", 6, 2026), None);
    }
}
