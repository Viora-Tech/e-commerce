//! Discounts reads: `discounts.list`, `discounts.stats`, `discounts.get`
//! (services/discount.service.ts + discount-usage.service.ts).
use super::input::{enum_item, str_item};
use super::order_where::Sql;
use super::tables::DISCOUNT;
use super::{bad_input, cell, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;
use std::collections::HashMap;

const SEARCH_MAX: usize = 200;
const PAGE_SIZE_MAX: i64 = 100;
const LIFECYCLES: &[&str] = &["active", "scheduled", "expired", "disabled"];
const TYPES: &[&str] = &["products", "order", "bxgy", "shipping", "combo", "gift"];

/// `lifecycleWhere(lifecycle, now)`; `now` is the placeholder of the call's clock.
fn lifecycle_where(l: &str, now: &str) -> String {
    match l {
        "active" => format!(
            r#"("discount"."status" = 'active' and ("discount"."starts_at" is null or "discount"."starts_at" <= {now}) and ("discount"."ends_at" is null or "discount"."ends_at" >= {now}))"#
        ),
        "scheduled" => format!(r#"("discount"."status" = 'active' and "discount"."starts_at" > {now})"#),
        "expired" => format!(r#"("discount"."status" = 'active' and "discount"."ends_at" is not null and "discount"."ends_at" < {now})"#),
        _ => r#""discount"."status" = 'disabled'"#.to_string(),
    }
}

/// `lifecycleOf(d, now)`.
fn lifecycle_of(status: &str, starts: Option<DateTime<Utc>>, ends: Option<DateTime<Utc>>, now: DateTime<Utc>) -> &'static str {
    if status != "active" {
        return "disabled";
    }
    let ms = now.timestamp_millis();
    if starts.is_some_and(|s| s.timestamp_millis() > ms) {
        return "scheduled";
    }
    if ends.is_some_and(|e| e.timestamp_millis() < ms) {
        return "expired";
    }
    "active"
}

struct Usage {
    orders: i64,
    revenue: i64,
    amount: i64,
    last: Option<DateTime<Utc>>,
}
impl Usage {
    fn v(&self) -> Vec<(String, V)> {
        vec![
            ("orders".into(), V::I(self.orders)),
            ("revenuePaise".into(), V::I(self.revenue)),
            ("amountPaise".into(), V::I(self.amount)),
            ("lastUsedAt".into(), self.last.map(V::Date).unwrap_or(V::Null)),
        ]
    }
}
const EMPTY: Usage = Usage { orders: 0, revenue: 0, amount: 0, last: None };

/// `usageOf(ids)`: counted uses on real orders, plus orders imported with the code.
async fn usage_of(ctx: &Ctx<'_>, ids: &[uuid::Uuid]) -> R<HashMap<uuid::Uuid, Usage>> {
    let mut by: HashMap<uuid::Uuid, Usage> = HashMap::new();
    if ids.is_empty() {
        return Ok(by);
    }
    for r in query_c(
        ctx,
        r#"select "discount_usage"."discount_id", count(*), coalesce(sum("order"."total_paise") filter (where "order"."status" <> 'cancelled'), 0)::bigint, coalesce(sum("discount_usage"."amount_paise") filter (where "order"."status" <> 'cancelled'), 0)::bigint, max("discount_usage"."created_at") from "discount_usage" inner join "order" on "order"."id" = "discount_usage"."order_id" where ("discount_usage"."discount_id" = any($1) and "order"."is_test" = false and "discount_usage"."counted" = true) group by "discount_usage"."discount_id""#,
        &[&ids],
    )
    .await?
    {
        by.insert(r.get(0), Usage { orders: r.get(1), revenue: r.get(2), amount: r.get(3), last: r.get(4) });
    }
    // addImportedUsage.
    let codes = query_c(ctx, r#"select "id", "code" from "discount" where ("discount"."id" = any($1) and "discount"."code" is not null)"#, &[&ids]).await?;
    let mut id_by_code: Vec<(String, uuid::Uuid)> = vec![];
    for c in &codes {
        let code: String = c.get(1);
        if code.is_empty() {
            continue;
        }
        let up = code.to_uppercase();
        match id_by_code.iter_mut().find(|(k, _)| *k == up) {
            Some(e) => e.1 = c.get(0),
            None => id_by_code.push((up, c.get(0))),
        }
    }
    if id_by_code.is_empty() {
        return Ok(by);
    }
    let keys: Vec<String> = id_by_code.iter().map(|(k, _)| k.clone()).collect();
    for r in query_c(
        ctx,
        r#"select c.code, count(*), coalesce(sum("order"."total_paise") filter (where "order"."status" <> 'cancelled'), 0)::bigint, coalesce(sum("order"."discount_paise") filter (where "order"."status" <> 'cancelled'), 0)::bigint, max("order"."placed_at") from "order" inner join unnest($1::text[]) as c(code) on c.code = any(string_to_array(upper(replace("order"."discount_code", ' ', '')), ',')) where ("order"."imported_from" is not null and "order"."discount_code" is not null and "order"."is_test" = false) group by c.code"#,
        &[&keys],
    )
    .await?
    {
        let code: String = r.get(0);
        let Some((_, id)) = id_by_code.iter().find(|(k, _)| *k == code) else { continue };
        let now = by.remove(id).unwrap_or(EMPTY);
        let last_imp: Option<DateTime<Utc>> = r.get(4);
        let last = match (now.last, last_imp) {
            (Some(a), Some(b)) => Some(if b.timestamp_millis() > a.timestamp_millis() { b } else { a }),
            (a, b) => a.or(b),
        };
        by.insert(*id, Usage { orders: now.orders + r.get::<_, i64>(1), revenue: now.revenue + r.get::<_, i64>(2), amount: now.amount + r.get::<_, i64>(3), last });
    }
    Ok(by)
}

/// JS `.length` of a JSON value read as an array; None where TS would leave the key out.
fn js_len(v: &V) -> Option<i64> {
    match v {
        V::J(Value::Array(a)) => Some(a.len() as i64),
        V::J(Value::String(s)) => Some(s.encode_utf16().count() as i64),
        _ => None,
    }
}

/// `discounts.list`.
pub async fn list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, PAGE_SIZE_MAX)?.unwrap_or(25);
    let offset = (page - 1).checked_mul(per).ok_or_else(|| bad_input("page"))?;
    let search = i.opt_str("search", 0, SEARCH_MAX)?.filter(|s| !s.is_empty());
    let lifecycle = i.opt_enum("lifecycle", LIFECYCLES)?;
    let lifecycles = i.opt_arr("lifecycles", 0, LIFECYCLES.len(), enum_item(LIFECYCLES))?.unwrap_or_default();
    let types = i.opt_arr("types", 0, TYPES.len(), enum_item(TYPES))?.unwrap_or_default();
    let kinds = i.opt_arr("kinds", 0, 2, enum_item(&["code", "automatic"]))?.unwrap_or_default();
    let active_from = i.opt_iso("activeFrom")?;
    let active_to = i.opt_iso("activeTo")?;
    let used_min = i.opt_int("usedMin", 0, 9_007_199_254_740_991)?;
    let used_max = i.opt_int("usedMax", 0, 9_007_199_254_740_991)?;
    let limit_reached = i.opt_bool("limitReached")?;
    let managed_by = i.opt_arr("managedBy", 0, 10, str_item(1, 64))?.unwrap_or_default();
    let int4 = |n: i64, k: &str| i32::try_from(n).map_err(|_| bad_input(k));

    let now = Utc::now();
    let mut s = Sql { params: vec![] };
    let needs_now = lifecycle.iter().chain(lifecycles.iter()).any(|l| l != "disabled");
    let np = if needs_now { s.p(now) } else { String::new() };
    let mut parts: Vec<String> = vec![];
    if let Some(q) = &search {
        let p = s.p(format!("%{q}%"));
        parts.push(format!(r#"("discount"."title" ilike {p} or "discount"."code" ilike {p})"#));
    }
    if let Some(l) = &lifecycle {
        parts.push(lifecycle_where(l, &np));
    }
    if !lifecycles.is_empty() {
        parts.push(format!("({})", lifecycles.iter().map(|l| lifecycle_where(l, &np)).collect::<Vec<_>>().join(" or ")));
    }
    if !types.is_empty() {
        let p = s.p(types.clone());
        parts.push(format!(r#""discount"."type" = any({p})"#));
    }
    if !kinds.is_empty() {
        let p = s.p(kinds.clone());
        parts.push(format!(r#""discount"."kind" = any({p})"#));
    }
    if !managed_by.is_empty() {
        let p = s.p(managed_by.clone());
        parts.push(format!(r#""discount"."managed_by" = any({p})"#));
    }
    let iso = |v: &str| DateTime::parse_from_rfc3339(v).map(|d| d.with_timezone(&Utc)).map_err(|_| bad_input("date"));
    if let Some(t) = &active_to {
        let p = s.p(iso(t)?);
        parts.push(format!(r#"("discount"."starts_at" is null or "discount"."starts_at" < {p})"#));
    }
    if let Some(f) = &active_from {
        let p = s.p(iso(f)?);
        parts.push(format!(r#"("discount"."ends_at" is null or "discount"."ends_at" >= {p})"#));
    }
    if let Some(n) = used_min {
        let p = s.p(int4(n, "usedMin")?);
        parts.push(format!(r#""discount"."used_count" >= {p}"#));
    }
    if let Some(n) = used_max {
        let p = s.p(int4(n, "usedMax")?);
        parts.push(format!(r#""discount"."used_count" <= {p}"#));
    }
    const REACHED: &str = r#"("discount"."usage_limit" is not null and "discount"."used_count" >= "discount"."usage_limit")"#;
    match limit_reached {
        Some(true) => parts.push(REACHED.into()),
        Some(false) => parts.push(format!("not coalesce({REACHED}, false)")),
        None => {}
    }
    let wh = if parts.is_empty() { "true".to_string() } else { parts.join(" and ") };
    let total: i64 = ctx
        .tx // rust-api-ok: filters change the SQL shape per call
        .query_one(&format!(r#"select count(*) from "discount" where ({wh})"#), &s.refs()) // rust-api-ok: filters change the SQL shape per call (values are $n)
        .await
        .map_err(super::db_err)?
        .get(0);
    let lim = s.p(per);
    let off = s.p(offset);
    let rows = ctx
        .tx // rust-api-ok: filters change the SQL shape per call
        .query( // rust-api-ok: filters change the SQL shape per call; the TS API pages with `page` (parity)
            &format!(r#"{} where ({wh}) order by "discount"."created_at" desc limit {lim} offset {off}"#, DISCOUNT.select()), // rust-api-ok: filters change the SQL shape per call; the TS API pages with `page` (parity)
            &s.refs(),
        )
        .await
        .map_err(super::db_err)?;
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let usage = usage_of(ctx, &ids).await?;
    let mut items = vec![];
    for r in &rows {
        let f = DISCOUNT.fields(r);
        let g = |k: &str| super::field(&f, k).clone();
        let id: uuid::Uuid = r.get(0);
        let applies_all = matches!(g("appliesTo"), V::S(ref a) if a == "all");
        let eligibility = g("customerEligibility");
        let lists_ids = matches!(eligibility, V::S(ref e) if e == "segments" || e == "customers");
        let tier_count = match g("tiers") {
            V::Null => V::Null,
            v => js_len(&v).map(V::I).unwrap_or(V::Null),
        };
        let len_or_fallback = |k: &str| js_len(&g(k)).ok_or_else(|| Out::Fallback(format!("discount {k} is not a list")));
        let applies_count = if applies_all { 0 } else { len_or_fallback("appliesToIds")? };
        let states = len_or_fallback("shippingStates")?;
        let eligible = if lists_ids { len_or_fallback("eligibleIds")? } else { 0 };
        let status = match g("status") {
            V::S(x) => x,
            _ => String::new(),
        };
        let starts: Option<DateTime<Utc>> = r.get(27);
        let ends: Option<DateTime<Utc>> = r.get(28);
        let mut o = V::obj();
        for k in ["id", "title", "kind", "code", "method", "value", "appliesTo", "productValues", "type", "combos"] {
            o = o.set(k, g(k));
        }
        o = o
            .set("tierCount", tier_count)
            .set("appliesToCount", V::I(applies_count))
            .set("minSubtotalPaise", g("minSubtotalPaise"))
            .set("minQuantity", g("minQuantity"))
            .set("bxgy", g("bxgy"))
            .set("shippingStateCount", V::I(states))
            .set("maxShippingPaise", g("maxShippingPaise"))
            .set("customerEligibility", eligibility.clone())
            .set("eligibleCount", V::I(eligible));
        for k in ["combinesWith", "usagePerCustomer", "usedCount", "usageLimit", "startsAt", "endsAt", "status", "managedBy"] {
            o = o.set(k, g(k));
        }
        o = o
            .set("lifecycle", V::S(lifecycle_of(&status, starts, ends, now).into()))
            .set("createdAt", g("createdAt"))
            .set("usage", V::O(usage.get(&id).unwrap_or(&EMPTY).v()));
        items.push(o.build());
    }
    Ok(V::obj().set("total", V::I(total)).set("items", V::A(items)).build())
}

/// `discounts.stats`.
pub async fn stats(ctx: &Ctx<'_>) -> R<V> {
    let now = Utc::now();
    let q = format!(
        r#"select count(*) filter (where {})::int, count(*) filter (where {})::int, count(*) filter (where {})::int from "discount""#, // rust-api-ok: fixed fragments, one text, cached
        lifecycle_where("active", "$1"),
        lifecycle_where("scheduled", "$1"),
        lifecycle_where("expired", "$1")
    );
    let c = query_one_c(ctx, &q, &[&now]).await?;
    let month_ago = now - Duration::days(30);
    let used: i64 = query_one_c(
        ctx,
        r#"select count(*) from "discount_usage" where ("discount_usage"."created_at" >= $1 and "discount_usage"."counted" = true)"#,
        &[&month_ago],
    )
    .await?
    .get(0);
    Ok(V::obj()
        .set("active", V::I(c.get::<_, i32>(0) as i64))
        .set("scheduled", V::I(c.get::<_, i32>(1) as i64))
        .set("expired", V::I(c.get::<_, i32>(2) as i64))
        .set("usedThisMonth", V::I(used))
        .build())
}

/// `discounts.get`.
pub async fn get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("id")?).map_err(|_| bad_input("id"))?;
    let q = format!(r#"{} where "discount"."id" = $1"#, DISCOUNT.select());
    let Some(r) = query_opt_c(ctx, &q, &[&id]).await? else { return Ok(V::Null) };
    let mut f = DISCOUNT.fields(&r);
    let status = match super::field(&f, "status") {
        V::S(x) => x.clone(),
        _ => String::new(),
    };
    let lifecycle = lifecycle_of(&status, r.get(27), r.get(28), Utc::now());
    let usage = usage_of(ctx, &[id]).await?;
    let recent = query_c(
        ctx,
        r#"select "order"."id", "order"."number", "order"."status", "order"."total_paise", "discount_usage"."amount_paise", "discount_usage"."created_at" from "discount_usage" inner join "order" on "order"."id" = "discount_usage"."order_id" where ("discount_usage"."discount_id" = $1 and "order"."is_test" = false and "discount_usage"."counted" = true) order by "discount_usage"."created_at" desc limit 10"#,
        &[&id],
    )
    .await?;
    const K: [&str; 6] = ["orderId", "number", "status", "totalPaise", "amountPaise", "usedAt"];
    let recent: Vec<V> = recent.iter().map(|x| V::O(K.iter().enumerate().map(|(n, k)| (k.to_string(), cell(x, n))).collect())).collect();
    let mut u = usage.get(&id).unwrap_or(&EMPTY).v();
    u.push(("recent".into(), V::A(recent)));
    super::put(&mut f, "lifecycle", V::S(lifecycle.into()));
    super::put(&mut f, "usage", V::O(u));
    Ok(V::O(f))
}
