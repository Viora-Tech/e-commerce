//! Kit batch 3: reads whose answer is a saved setting parsed by its Zod schema (`zparse`), and
//! the markets / packages pages.
use super::kit::{self, id};
use super::tables::MARKET;
use super::zparse::parse_or;
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, V};
use crate::zprog;
use crate::Ctx;
use serde_json::{json, Value};

fn hand_back(why: String) -> Out {
    Out::Fallback(format!("setting TS parses differently: {why}"))
}

/// One `store` column (or JSON path) as JSON; `None` for SQL null or no row.
async fn store_json(ctx: &Ctx<'_>, expr: &'static str) -> R<Option<Value>> {
    // rust-api-ok: a fixed column expression of the store row
    let row = query_opt_c(ctx, &format!(r#"select {expr} from "store" where "store"."id" = $1"#), &[&ctx.scope.member.store_id]).await?;
    Ok(row.and_then(|r| r.get::<_, Option<Value>>(0)))
}

/// `returns.policy` (`parseReturnPolicy(store.returns)`).
pub async fn return_policy(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let raw = store_json(ctx, r#""returns""#).await?.unwrap_or(json!({}));
    let raw = if raw.is_null() { json!({}) } else { raw };
    Ok(V::J(parse_or(zprog!("return_policy"), &raw, &json!({})).map_err(hand_back)?))
}

/// `markets.settings` (`parseMarketSettings(store.preferences)`).
pub async fn market_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let prefs = store_json(ctx, r#""preferences""#).await?;
    // `preferences && typeof preferences === 'object' ? preferences.markets : undefined`, then `?? {}`.
    let raw = match prefs {
        Some(Value::Object(o)) => o.get("markets").cloned().filter(|v| !v.is_null()),
        _ => None,
    }
    .unwrap_or(json!({}));
    Ok(V::J(parse_or(zprog!("market_settings"), &raw, &json!({})).map_err(hand_back)?))
}

/// `views(tx, id?)`: markets with their countries and domain, primary first.
async fn market_views(ctx: &Ctx<'_>, one: Option<uuid::Uuid>) -> R<Vec<V>> {
    let cols = MARKET.cols.iter().filter(|(k, _)| !matches!(*k, "storeId" | "createdAt" | "updatedAt")).map(|(k, c)| format!(r#"{c} as "{k}""#)).collect::<Vec<_>>().join(", ");
    let tail = r#"order by "market"."is_primary" desc, "market"."name" asc, "market"."id" asc"#;
    let sql = format!(
        // rust-api-ok: generated columns + fixed fragments; the store's markets (settings-sized)
        r#"select {cols}, coalesce((select json_agg(r."country_code" order by r."country_code" asc) from "market_region" r where r."market_id" = "market"."id"), '[]'::json) as "countries", "store_domain"."hostname" as "hostname" from "market" left join "store_domain" on "store_domain"."id" = "market"."store_domain_id" {} {tail}"#,
        if one.is_some() { r#"where "market"."id" = $1"# } else { "" }
    );
    let rows = match one {
        Some(m) => query_c(ctx, &sql, &[&m]).await?,
        None => query_c(ctx, &sql, &[]).await?,
    };
    Ok(rows.iter().map(kit::obj).collect())
}

/// `markets.list` (`listMarkets`). With no primary market TS creates "India" first (a write):
/// hand those back.
pub async fn markets_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let has_primary = query_opt_c(ctx, r#"select "id" from "market" where "market"."is_primary" = true limit 1"#, &[]).await?.is_some();
    if !has_primary {
        return Err(Out::Fallback("no primary market: TS creates one".into()));
    }
    Ok(V::A(market_views(ctx, None).await?))
}

/// `markets.get` (`getMarket`).
pub async fn market_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let m = id(&i.uuid("id")?)?;
    market_views(ctx, Some(m)).await?.into_iter().next().ok_or_else(|| kit::not_found("Market not found"))
}

/// `shipping.packages.list` (`listPackages`): saved boxes, the main one first, with product counts.
pub async fn packages(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let raw = store_json(ctx, r#""shipping""#).await?.unwrap_or(Value::Null);
    let settings = parse_or(zprog!("shipping_settings"), &raw, &json!({})).map_err(hand_back)?;
    let boxes: Vec<Value> = settings.get("boxPresets").and_then(Value::as_array).cloned().unwrap_or_default();
    let box_id = |b: &Value| b.get("id").and_then(Value::as_str).map(str::to_string);
    let main = boxes.iter().find(|b| b.get("isDefault") == Some(&Value::Bool(true))).or(boxes.first()).and_then(box_id);
    let used = query_c(
        ctx,
        r#"select distinct "variant"."box_preset_id", "variant"."product_id"::text from "variant" where ("variant"."store_id" = $1 and "variant"."box_preset_id" is not null and "variant"."archived_at" is null)"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let mut sets: Vec<(String, std::collections::HashSet<String>)> = boxes.iter().filter_map(box_id).map(|i| (i, Default::default())).collect();
    for r in &used {
        let b: String = r.get(0);
        let p: String = r.get(1);
        let target = if sets.iter().any(|(k, _)| *k == b) { Some(b) } else { main.clone().filter(|m| sets.iter().any(|(k, _)| k == m)) };
        if let Some(t) = target {
            if let Some((_, s)) = sets.iter_mut().find(|(k, _)| *k == t) {
                s.insert(p);
            }
        }
    }
    let mut mains = vec![];
    let mut rest = vec![];
    for b in boxes {
        let Value::Object(mut o) = b else { return Err(Out::Fallback("box preset is not an object".into())) };
        let bid = o.get("id").and_then(Value::as_str).map(str::to_string);
        let is_main = bid.is_some() && bid == main;
        let n = bid.as_ref().and_then(|i| sets.iter().find(|(k, _)| k == i)).map(|(_, s)| s.len()).unwrap_or(0);
        o.insert("isMain".into(), Value::Bool(is_main));
        o.insert("products".into(), json!(n));
        if is_main { mains.push(Value::Object(o)) } else { rest.push(Value::Object(o)) }
    }
    mains.extend(rest);
    Ok(V::obj().set("packages", V::J(Value::Array(mains))).set("limit", 100i64).build())
}

/// `parseAppsSettings(store.apps)`: whether `app` is installed, and `apps.settings[app]`
/// (undefined as `None`).
async fn app_state(ctx: &Ctx<'_>, app: &str) -> R<(bool, Option<Value>)> {
    let raw = store_json(ctx, r#""apps""#).await?.unwrap_or(Value::Null);
    let apps = parse_or(zprog!("apps_settings"), &raw, &json!({})).map_err(hand_back)?;
    let installed = apps.get("installed").and_then(Value::as_array).is_some_and(|xs| xs.iter().any(|x| x.as_str() == Some(app)));
    let settings = apps.get("settings").and_then(|s| s.get(app)).cloned();
    Ok((installed, settings))
}

/// An app's settings as its parser gives them (`Schema.safeParse(raw ?? {})`, defaults when
/// invalid), after its install check.
async fn app_settings(ctx: &Ctx<'_>, app: &str, refuse: &'static str, prog: &Value) -> R<Value> {
    let (installed, raw) = app_state(ctx, app).await?;
    if !installed {
        return Err(Out::Err(crate::rpc::RpcError::new("PRECONDITION_FAILED", 412, refuse)));
    }
    let raw = raw.filter(|v| !v.is_null()).unwrap_or(json!({}));
    parse_or(prog, &raw, &json!({})).map_err(hand_back)
}

/// `reviews.settings.get` (`loadReviewsSettings`).
pub async fn reviews_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::J(app_settings(ctx, "reviews", "Install the Reviews app first", zprog!("reviews_settings")).await?))
}

/// `reviews.summary`: whether AI summaries are on, and the product's saved summary.
pub async fn reviews_summary(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let p = id(&i.uuid("productId")?)?;
    let s = app_settings(ctx, "reviews", "Install the Reviews app first", zprog!("reviews_settings")).await?;
    let enabled = s.get("aiSummary").and_then(|a| a.get("enabled")).cloned().unwrap_or(Value::Null);
    let row = query_opt_c(
        ctx,
        r#"select "summary" as "summary", "review_count" as "reviewCount", "stale" as "stale", "error" as "error", "generated_at" as "generatedAt" from "review_summary" where "review_summary"."product_id" = $1"#,
        &[&p],
    )
    .await?;
    Ok(V::obj().set("enabled", V::J(enabled)).set("summary", row.map(|r| kit::obj(&r)).unwrap_or(V::Null)).build())
}

/// `loyalty.settings.get` (`loyaltyState(...).settings`).
pub async fn loyalty_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (installed, raw) = app_state(ctx, "loyalty").await?;
    if !installed {
        return Err(Out::Err(crate::rpc::RpcError::new("PRECONDITION_FAILED", 412, "Install the Loyalty points app first")));
    }
    // `parseLoyaltySettings(apps.settings?.[id])`: `raw ?? {}` inside.
    let raw = raw.filter(|v| !v.is_null()).unwrap_or(json!({}));
    Ok(V::J(parse_or(zprog!("loyalty_settings"), &raw, &json!({})).map_err(hand_back)?))
}

/// `codRto.settings.get` (`codRtoState(...).settings`).
pub async fn cod_rto_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::J(app_settings(ctx, "cod-rto", "Install the COD & RTO app first", zprog!("cod_rto_settings")).await?))
}

/// `quantityBreaks.settings` (`quantityBreaksState(...).settings`).
pub async fn quantity_breaks_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::J(app_settings(ctx, "quantity-breaks", "Install the Quantity breaks app first", zprog!("quantity_breaks_settings")).await?))
}

/// `backInStock.settings.get` (`loadStoreSettings`): its own table, after the install check.
pub async fn back_in_stock_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (installed, _) = app_state(ctx, "back-in-stock").await?;
    if !installed {
        return Err(Out::Err(crate::rpc::RpcError::new("PRECONDITION_FAILED", 412, "Install the Back in stock app first")));
    }
    let row = query_opt_c(ctx, r#"select "settings" from "back_in_stock_settings" where "back_in_stock_settings"."store_id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Option<Value> = row.and_then(|r| r.get(0));
    let raw = raw.filter(|v| !v.is_null()).unwrap_or(json!({}));
    Ok(V::J(parse_or(zprog!("back_in_stock_settings"), &raw, &json!({})).map_err(hand_back)?))
}
