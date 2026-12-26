//! Finance wave C (finance5): the COD & RTO app's procedures (`cod-rto.ts`, core cod-rto/
//! risk.ts, score.ts, confirm.ts, overview.ts, settings.ts and returns/report.ts).
//!
//! - `codRto.orders` (`listRiskOrders`) and `codRto.returnReasons` (`returnReasonsReport`):
//!   reads. Rows tied on the sort key hand back (Postgres leaves their order open).
//! - `codRto.rescore` / `codRto.scoreOpen` (`rescoreOrder`, `scoreOpenOrders`): the score is pure
//!   maths over this store's own shipments and orders (`scoreRtoRisk`), ported in full.
//! - `codRto.markConfirmed` (`markCodConfirmed`) and `codRto.settings.save`
//!   (`saveCodRtoSettings`): ported in full.
//!
//! Every procedure first runs the router's `requireInstalled` (PRECONDITION_FAILED until the app
//! is installed). Uppercase uuids hand back.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::uid_at;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use uuid::Uuid;

const REFUSE: &str = "Install the COD & RTO app first";
const DAY_MS: i64 = 86_400_000;
const TAG_HIGH: &str = "rto-risk-high";
const TAG_UNCONFIRMED: &str = "cod-unconfirmed";

/// The router's `requireInstalled`: the app's settings, defaults filled in.
async fn require_installed(ctx: &Ctx<'_>) -> R<Value> {
    super::kit_batch3::app_settings(ctx, "cod-rto", REFUSE, zprog!("cod_rto_settings")).await
}

/// JS `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `Math.round((part / whole) * 1000) / 10` as the number JS prints.
fn share(part: i64, whole: i64) -> V {
    if whole <= 0 {
        return V::I(0);
    }
    let r = js_round(part as f64 / whole as f64 * 1000.0) / 10.0;
    if r.fract() == 0.0 {
        V::I(r as i64)
    } else {
        V::F(r)
    }
}

/// A `days` window the pages offer (7, 30, 90); any other hands back (TS answers Zod's 400).
fn period(input: &Value) -> R<i64> {
    match input.get("days").and_then(Value::as_i64) {
        Some(d) if [7, 30, 90].contains(&d) => Ok(d),
        _ => Err(back("input: days not 7, 30 or 90 (TS answers the refine)")),
    }
}

fn since(days: i64) -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp_millis(now().timestamp_millis() - days * DAY_MS).unwrap_or_default()
}

// ---- Risky orders -------------------------------------------------------------------------------

/// `codRto.orders` (`listRiskOrders`): scored or COD-checked orders, newest first.
pub async fn cod_rto_orders(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_cod_rto_orders"), &i)?;
    let filter = s_at(&input, "filter").ok_or_else(|| back("input: filter"))?.to_string();
    let open_only = input.get("openOnly").and_then(Value::as_bool).ok_or_else(|| back("input: openOnly"))?;
    let page = input.get("page").and_then(Value::as_i64).ok_or_else(|| back("input: page"))?;
    let per = input.get("perPage").and_then(Value::as_i64).ok_or_else(|| back("input: perPage"))?;
    require_installed(ctx).await?;
    let cond: &str = match filter.as_str() {
        "medium" => r#"o."rto_risk"->>'level' = 'medium'"#,
        "high" => r#"o."rto_risk"->>'level' = 'high'"#,
        "unconfirmed" => r#"o."cod_verification" = 'unconfirmed'"#,
        "pending" => r#"o."cod_verification" = 'pending'"#,
        "all" => r#"(o."rto_risk" is not null or o."cod_verification" is not null)"#,
        _ => return Err(back("input: filter")),
    };
    let open = if open_only { r#" and o."status" = 'open'"# } else { "" };
    let where_ = format!(
        // rust-api-ok: the filter and the open-only clause are fixed strings picked above
        r#"o."status" <> 'draft' and {cond}{open}"#
    );
    let off = (page - 1) * per;
    // One row either side of the page, to see a tie on placed_at at its edges.
    let pre = if off > 0 { 1 } else { 0 };
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: the where clause is built from fixed strings; limit and offset are bound
            r#"select o."id", o."number", o."placed_at", o."total_paise", o."payment_method", o."status", o."fulfillment_status", o."email", o."customer_id", c."name",
                 o."cod_verification", o."rto_risk"->'score', o."rto_risk"->'level'
               from "order" o left join "customer" c on c."id" = o."customer_id"
               where {where_} order by o."placed_at" desc limit $1 offset $2"#
        ),
        &[&(per + 1 + pre), &(off - pre)],
    )
    .await?;
    let placed: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get(2)).collect();
    if placed.windows(2).any(|w| w[0] == w[1]) {
        return Err(back("two orders placed at the same moment (TS order is not fixed)"));
    }
    let total = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: the where clause is built from fixed strings
            r#"select count(*)::int8 from "order" o where {where_}"#
        ),
        &[],
    )
    .await?
    .get::<_, i64>(0);
    let page_rows = rows.iter().skip(pre as usize).take(per as usize);
    let items: Vec<V> = page_rows
        .map(|r| {
            let id: Uuid = r.get(0);
            let customer: Option<Uuid> = r.get(8);
            let jv = |k: usize| r.get::<_, Option<Value>>(k).map(V::J).unwrap_or(V::Null);
            V::obj()
                .set("id", V::S(id.to_string()))
                .set("number", V::I(r.get::<_, i32>(1) as i64))
                .set("placedAt", V::Date(r.get(2)))
                .set("totalPaise", V::I(r.get::<_, i32>(3) as i64))
                .set("paymentMethod", V::from(r.get::<_, Option<String>>(4)))
                .set("status", V::S(r.get(5)))
                .set("fulfillmentStatus", V::S(r.get(6)))
                .set("email", V::from(r.get::<_, Option<String>>(7)))
                .set("customerId", customer.map(|u| V::S(u.to_string())).unwrap_or(V::Null))
                .set("customerName", V::from(r.get::<_, Option<String>>(9)))
                .set("verification", V::from(r.get::<_, Option<String>>(10)))
                .set("score", jv(11))
                .set("level", jv(12))
                .build()
        })
        .collect();
    Ok(V::obj().set("items", V::A(items)).set("total", V::I(total)).set("page", V::I(page)).set("perPage", V::I(per)).build())
}

// ---- Return reasons -----------------------------------------------------------------------------

/// `codRto.returnReasons` (`returnReasonsReport`): customer returns by reason and product.
pub async fn cod_rto_return_reasons(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_cod_rto_return_reasons"), &i)?;
    let days = period(&input)?;
    require_installed(ctx).await?;
    let from = since(days);
    let reasons = query_c(
        ctx,
        // rust-api-ok: grouped by reason, so at most one row per reason
        r#"select rr."reason", count(distinct rr."id")::int, coalesce(sum(rl."quantity"), 0)::int, coalesce(sum(rl."quantity" * ol."unit_price_paise"), 0)::int
           from "return_request" rr
           inner join "return_request_line" rl on rl."return_request_id" = rr."id"
           inner join "order_line" ol on ol."id" = rl."order_line_id"
           where (rr."kind" = 'return' and rr."requested_at" >= $1)
           group by rr."reason" order by count(distinct rr."id") desc, rr."reason" asc"#,
        &[&from],
    )
    .await?;
    let products = query_c(
        ctx,
        r#"select v."product_id", min(ol."title"), count(distinct rr."id")::int, coalesce(sum(rl."quantity"), 0)::int, coalesce(sum(rl."quantity" * ol."unit_price_paise"), 0)::int,
             mode() within group (order by rr."reason")
           from "return_request" rr
           inner join "return_request_line" rl on rl."return_request_id" = rr."id"
           inner join "order_line" ol on ol."id" = rl."order_line_id"
           inner join "variant" v on v."id" = ol."variant_id"
           where (rr."kind" = 'return' and rr."requested_at" >= $1)
           group by v."product_id" order by count(distinct rr."id") desc limit 11"#,
        &[&from],
    )
    .await?;
    let counts: Vec<i32> = products.iter().map(|r| r.get(2)).collect();
    if counts.windows(2).any(|w| w[0] == w[1]) {
        return Err(back("two products with the same return count (TS order is not fixed)"));
    }
    let totals = query_one_c(
        ctx,
        r#"select count(*)::int8, (count(*) filter (where "return_request"."preferred_resolution" = 'exchange'))::int8, (count(*) filter (where "return_request"."auto_approved"))::int8
           from "return_request" where ("return_request"."kind" = 'return' and "return_request"."requested_at" >= $1)"#,
        &[&from],
    )
    .await?;
    let total: i64 = totals.get(0);
    let reasons: Vec<V> = reasons
        .iter()
        .map(|r| {
            let n = r.get::<_, i32>(1) as i64;
            V::obj()
                .set("reason", V::S(r.get::<_, Option<String>>(0).unwrap_or_else(|| "other".into())))
                .set("returns", V::I(n))
                .set("units", V::I(r.get::<_, i32>(2) as i64))
                .set("valuePaise", V::I(r.get::<_, i32>(3) as i64))
                .set("sharePercent", share(n, total))
                .build()
        })
        .collect();
    let products: Vec<V> = products
        .iter()
        .take(10)
        .map(|r| {
            let pid: Uuid = r.get(0);
            V::obj()
                .set("productId", V::S(pid.to_string()))
                .set("title", V::from(r.get::<_, Option<String>>(1)))
                .set("returns", V::I(r.get::<_, i32>(2) as i64))
                .set("units", V::I(r.get::<_, i32>(3) as i64))
                .set("valuePaise", V::I(r.get::<_, i32>(4) as i64))
                .set("topReason", V::from(r.get::<_, Option<String>>(5)))
                .build()
        })
        .collect();
    Ok(V::obj()
        .set("days", V::I(days))
        .set("returns", V::I(total))
        .set("exchanges", V::I(totals.get::<_, i64>(1)))
        .set("autoApproved", V::I(totals.get::<_, i64>(2)))
        .set("reasons", V::A(reasons))
        .set("products", V::A(products))
        .build())
}

// ---- The score (core cod-rto/score.ts, pure) ----------------------------------------------------

struct PinHistory {
    finished: i64,
    rto: i64,
}

struct ShopperHistory {
    orders: i64,
    cancelled: i64,
    delivered: i64,
    rto: i64,
}

struct Factor {
    code: &'static str,
    points: i64,
}

struct Score {
    score: i64,
    level: &'static str,
    factors: Vec<Factor>,
}

/// `addressIssues`: (too short, no house number).
fn address_issues(line1: &str, line2: Option<&str>) -> (bool, bool) {
    let text = format!("{line1} {}", line2.unwrap_or(""));
    let non_word = regex::Regex::new(r"[^\p{L}\p{N}]").expect("re");
    let number = regex::Regex::new(r"\p{N}").expect("re");
    let kept = non_word.replace_all(&text, "");
    (kept.encode_utf16().count() < 15, !number.is_match(&text))
}

fn pincode_factor(h: &PinHistory) -> Option<Factor> {
    if h.finished >= 5 {
        let rate = h.rto as f64 / h.finished as f64;
        if rate >= 0.3 {
            return Some(Factor { code: "pincode_rto_high", points: 35 });
        }
        if rate >= 0.15 {
            return Some(Factor { code: "pincode_rto_some", points: 20 });
        }
        return None;
    }
    (h.rto >= 2).then_some(Factor { code: "pincode_rto_few", points: 10 })
}

fn shopper_factors(h: &ShopperHistory) -> Vec<Factor> {
    if h.orders == 0 {
        return vec![Factor { code: "first_order", points: 10 }];
    }
    let mut out = Vec::new();
    if h.rto >= 2 {
        out.push(Factor { code: "shopper_rto_repeat", points: 45 });
    } else if h.rto == 1 {
        out.push(Factor { code: "shopper_rto", points: 30 });
    }
    if h.cancelled >= 2 {
        out.push(Factor { code: "shopper_cancellations", points: 10 });
    }
    if h.delivered >= 2 && h.rto == 0 {
        out.push(Factor { code: "shopper_delivered", points: -15 });
    }
    out
}

/// `scoreRtoRisk`.
fn score_rto_risk(pin: &PinHistory, shopper: &ShopperHistory, line1: &str, line2: Option<&str>, value: i64, method: Option<&str>, medium_at: i64, high_at: i64) -> Score {
    let mut factors: Vec<Factor> = Vec::new();
    if let Some(p) = pincode_factor(pin) {
        factors.push(p);
    }
    factors.extend(shopper_factors(shopper));
    let (short, no_number) = address_issues(line1, line2);
    if short {
        factors.push(Factor { code: "address_short", points: 10 });
    }
    if no_number {
        factors.push(Factor { code: "address_no_number", points: 10 });
    }
    if value > 1_000_000 {
        factors.push(Factor { code: "order_value_very_high", points: 15 });
    } else if value > 500_000 {
        factors.push(Factor { code: "order_value_high", points: 10 });
    }
    let raw = factors.iter().map(|f| f.points).sum::<i64>().max(0);
    let prepaid = method.is_some_and(|m| m != "cod");
    let capped = raw.min(100);
    // Math.round(capped / 2) for a whole capped: halves round up.
    let score = if prepaid { (capped + 1) / 2 } else { capped };
    if prepaid && capped > 0 {
        factors.push(Factor { code: "prepaid", points: score - capped });
    }
    // The codes are ASCII words with `_`; where two tie on points they differ at a letter, so
    // byte order is `localeCompare`'s order.
    factors.sort_by(|a, b| b.points.abs().cmp(&a.points.abs()).then_with(|| a.code.cmp(b.code)));
    let level = if score >= high_at {
        "high"
    } else if score >= medium_at {
        "medium"
    } else {
        "low"
    };
    Score { score, level, factors }
}

// ---- Scoring orders (core cod-rto/risk.ts) ------------------------------------------------------

async fn pincode_history(ctx: &Ctx<'_>, pincode: &str, exclude: Uuid) -> R<PinHistory> {
    let r = query_one_c(
        ctx,
        r#"select count(*)::int8, (count(*) filter (where s."status" = 'rto'))::int8 from "shipment" s
           inner join "order" o on o."id" = s."order_id" inner join "address" a on a."id" = o."shipping_address_id"
           where (a."pincode" = $1 and s."status" in ('delivered', 'rto') and o."id" <> $2)"#,
        &[&pincode, &exclude],
    )
    .await?;
    Ok(PinHistory { finished: r.get(0), rto: r.get(1) })
}

async fn shopper_history(ctx: &Ctx<'_>, phone: Option<&str>, email: Option<&str>, exclude: Uuid) -> R<ShopperHistory> {
    let phone = phone.filter(|p| !p.is_empty()).map(String::from);
    let email = email.map(|e| super::ai_client::js_trim(e).to_lowercase()).filter(|e| !e.is_empty());
    if phone.is_none() && email.is_none() {
        return Ok(ShopperHistory { orders: 0, cancelled: 0, delivered: 0, rto: 0 });
    }
    let r = query_one_c(
        ctx,
        r#"select count(*)::int8,
             (count(*) filter (where o."status" = 'cancelled' and not exists (select 1 from "return_request" r where r.order_id = o."id" and r.kind = 'rto')))::int8,
             (count(*) filter (where o."fulfillment_status" = 'delivered' or o."status" = 'completed'))::int8,
             (count(*) filter (where exists (select 1 from "return_request" r where r.order_id = o."id" and r.kind = 'rto')))::int8
           from "order" o
           where ((($1::text is not null and o."phone" = $1::text) or ($2::text is not null and lower(o."email") = $2::text)) and o."status" <> 'draft' and o."id" <> $3)"#,
        &[&phone, &email, &exclude],
    )
    .await?;
    Ok(ShopperHistory { orders: r.get(0), cancelled: r.get(1), delivered: r.get(2), rto: r.get(3) })
}

fn risk_json(s: &Score, scored_at: &str) -> Value {
    json!({
        "score": s.score,
        "level": s.level,
        "factors": s.factors.iter().map(|f| json!({ "code": f.code, "points": f.points })).collect::<Vec<_>>(),
        "scoredAt": scored_at,
    })
}

/// `rescoreOrder`: the order's new score (None for no order or no shipping address).
async fn rescore_order(ctx: &Ctx<'_>, settings: &Value, order: Uuid) -> R<Option<Value>> {
    let row = query_opt_c(
        ctx,
        r#"select o."phone", o."email", o."total_paise", o."payment_method", o."import_meta"->'paymentMethod', o."tags", a."pincode", a."line1", a."line2"
           from "order" o left join "address" a on a."id" = o."shipping_address_id" where o."id" = $1"#,
        &[&order],
    )
    .await?;
    let Some(row) = row else { return Ok(None) };
    let pincode: Option<String> = row.get(6);
    let Some(pincode) = pincode else { return Ok(None) };
    let phone: Option<String> = row.get(0);
    let email: Option<String> = row.get(1);
    let total = row.get::<_, i32>(2) as i64;
    let method: Option<String> = match row.get::<_, Option<String>>(3) {
        Some(m) => Some(m),
        None => match row.get::<_, Option<Value>>(4) {
            None | Some(Value::Null) => None,
            Some(Value::String(g)) => super::analytics_overview::imported_method(Some(&g)),
            Some(_) => return Err(back("import_meta.paymentMethod is not text")),
        },
    };
    let tags: Vec<String> = row.get(5);
    let line1: String = row.get(7);
    let line2: Option<String> = row.get(8);
    let pin = pincode_history(ctx, &pincode, order).await?;
    let shopper = shopper_history(ctx, phone.as_deref(), email.as_deref(), order).await?;
    let risk = settings.get("risk");
    let medium_at = risk.and_then(|r| r.get("mediumAt")).and_then(Value::as_i64).ok_or_else(|| back("settings.risk.mediumAt"))?;
    let high_at = risk.and_then(|r| r.get("highAt")).and_then(Value::as_i64).ok_or_else(|| back("settings.risk.highAt"))?;
    let tag_orders = risk.and_then(|r| r.get("tagOrders")).and_then(Value::as_bool).ok_or_else(|| back("settings.risk.tagOrders"))?;
    let s = score_rto_risk(&pin, &shopper, &line1, line2.as_deref(), total, method.as_deref(), medium_at, high_at);
    let scored_at = now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
    let out = risk_json(&s, &scored_at);
    let mut next: Vec<String> = tags.into_iter().filter(|t| t != TAG_HIGH).collect();
    if tag_orders && s.level == "high" {
        next.push(TAG_HIGH.to_string());
    }
    exec_c(ctx, r#"update "order" set "rto_risk" = $1, "tags" = $2 where "order"."id" = $3"#, &[&out, &next, &order]).await?;
    Ok(Some(out))
}

/// `codRto.rescore`: "Score again" on the order page; null for no order or no address.
pub async fn cod_rto_rescore(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_cod_rto_rescore"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let settings = require_installed(ctx).await?;
    let out = rescore_order(ctx, &settings, order).await?.map(V::J).unwrap_or(V::Null);
    record_change(ctx, "codRto.rescore", &i, &out).await;
    Ok(out)
}

/// How many open orders "Score open orders" takes in one press.
const SCORE_OPEN_LIMIT: i64 = 300;

const OPEN_UNSCORED: &str = r#""order"."status" = 'open' and "order"."fulfillment_status" = 'unfulfilled' and "order"."rto_risk" is null and "order"."shipping_address_id" is not null"#;

/// `codRto.scoreOpen` (`scoreOpenOrders`): `{ scored, left }`.
pub async fn cod_rto_score_open(ctx: &Ctx<'_>, i: In) -> R<V> {
    let settings = require_installed(ctx).await?;
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: a fixed where clause; one row past the batch to see a tie at the cut
            r#"select "order"."id", "order"."placed_at" from "order" where ({OPEN_UNSCORED}) order by "order"."placed_at" limit {}"#,
            SCORE_OPEN_LIMIT + 1
        ),
        &[],
    )
    .await?;
    if rows.len() as i64 > SCORE_OPEN_LIMIT {
        let a: DateTime<Utc> = rows[SCORE_OPEN_LIMIT as usize - 1].get(1);
        let b: DateTime<Utc> = rows[SCORE_OPEN_LIMIT as usize].get(1);
        if a == b {
            return Err(back("two open orders at the batch's cut placed at the same moment"));
        }
    }
    let mut scored = 0i64;
    for r in rows.iter().take(SCORE_OPEN_LIMIT as usize) {
        let id: Uuid = r.get(0);
        if rescore_order(ctx, &settings, id).await?.is_some() {
            scored += 1;
        }
    }
    let left = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: a fixed where clause
            r#"select count(*)::int8 from "order" where ({OPEN_UNSCORED})"#
        ),
        &[],
    )
    .await?
    .get::<_, i64>(0);
    let out = V::obj().set("scored", V::I(scored)).set("left", V::I(left)).build();
    record_change(ctx, "codRto.scoreOpen", &i, &out).await;
    Ok(out)
}

// ---- Confirmed by phone, settings ---------------------------------------------------------------

/// `codRto.markConfirmed` (`markCodConfirmed`): `{ status: 'confirmed' }`, null for a non-COD order.
pub async fn cod_rto_mark_confirmed(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_cod_rto_mark_confirmed"), &i)?;
    let order = uid_at(&input, "orderId")?;
    require_installed(ctx).await?;
    let row = query_opt_c(ctx, r#"select "payment_method", "tags" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let out = match row {
        Some(r) if r.get::<_, Option<String>>(0).as_deref() == Some("cod") => {
            let tags: Vec<String> = r.get::<_, Vec<String>>(1).into_iter().filter(|t| t != TAG_UNCONFIRMED).collect();
            let at = now();
            exec_c(
                ctx,
                r#"update "order" set "cod_verification" = 'confirmed', "cod_verified_at" = $1, "tags" = $2 where "order"."id" = $3"#,
                &[&at, &tags, &order],
            )
            .await?;
            exec_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#
                ),
                &[&ctx.scope.member.store_id, &order, &"Cash on delivery confirmed with the customer by phone.", &ctx.session.email],
            )
            .await?;
            V::obj().set("status", V::S("confirmed".into())).build()
        }
        _ => V::Null,
    };
    record_change(ctx, "codRto.markConfirmed", &i, &out).await;
    Ok(out)
}

/// `codRto.settings.save` (`saveCodRtoSettings`): the parsed settings, saved under the apps lock.
pub async fn cod_rto_settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let next = parse_in(zprog!("in_fin_cod_rto_settings_save"), &i)?;
    require_installed(ctx).await?;
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    super::kit_writes_apps1::put_app(ctx, apps, "cod-rto", next.clone()).await?;
    let out = V::J(next);
    record_change(ctx, "codRto.settings.save", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn score_like_ts() {
        let pin = PinHistory { finished: 10, rto: 4 };
        let shopper = ShopperHistory { orders: 0, cancelled: 0, delivered: 0, rto: 0 };
        let s = score_rto_risk(&pin, &shopper, "Near temple", None, 600_000, Some("cod"), 30, 60);
        // pincode high 35, first order 10, short 10, no number 10, value high 10 = 75
        assert_eq!(s.score, 75);
        assert_eq!(s.level, "high");
        assert_eq!(s.factors[0].code, "pincode_rto_high");
        assert_eq!(s.factors[1].code, "address_no_number");
        let p = score_rto_risk(&pin, &shopper, "Flat 12, Tower B, Sector 45", None, 100, Some("razorpay"), 30, 60);
        // 35 + 10 = 45 → prepaid 23 (Math.round(22.5)), prepaid -22
        assert_eq!(p.score, 23);
        assert!(p.factors.iter().any(|f| f.code == "prepaid" && f.points == -22));
        assert!(matches!(share(1, 3), V::F(f) if (f - 33.3).abs() < 1e-9));
    }
}
