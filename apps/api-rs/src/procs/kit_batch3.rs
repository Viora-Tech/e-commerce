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
pub(super) async fn app_settings(ctx: &Ctx<'_>, app: &str, refuse: &'static str, prog: &Value) -> R<Value> {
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

const MEDIA_USE_COUNT: &str = include_str!("sql/media_use_count.sql");
const MEDIA_TYPE_OF: &str = include_str!("sql/media_type_of.sql");

/// core `libraryColumns` (+ extra), aliased to their keys.
fn media_columns() -> String {
    format!(
        r#""media"."id" as "id", "media"."url" as "url", "media"."key" as "key", "media"."alt" as "alt", "media"."name" as "name", "media"."folder_id" as "folderId", "media"."content_type" as "contentType", "media"."size" as "size", "media"."width" as "width", "media"."height" as "height", "media"."variants" as "variants", "media"."thumbhash" as "thumbhash", "media"."status" as "status", "media"."created_at" as "createdAt", {} as "usedBy""#,
        MEDIA_USE_COUNT.trim()
    )
}

fn media_kind() -> String {
    let t = MEDIA_TYPE_OF.trim();
    format!("case when {t} ilike 'image/%' then 'image' when {t} ilike 'video/%' then 'video' else 'document' end")
}

/// core `libraryWhere` (status, search, file type, folder).
fn library_where(s: &mut super::order_where::Sql, search: Option<String>, file_type: Option<String>, folder: Option<uuid::Uuid>) -> Vec<String> {
    let mut w = vec![r#""media"."status" in ('processing', 'ready')"#.to_string()];
    if let Some(q) = search.filter(|q| !q.is_empty()) {
        let like = format!("%{q}%");
        let (a, b, c) = (s.p(like.clone()), s.p(like.clone()), s.p(like));
        w.push(format!(r#"("media"."alt" ilike {a} or "media"."key" ilike {b} or "media"."name" ilike {c})"#));
    }
    let t = MEDIA_TYPE_OF.trim();
    match file_type.as_deref() {
        Some("document") => w.push(format!("coalesce({t}, '') not ilike 'image/%' and coalesce({t}, '') not ilike 'video/%'")),
        Some(k) => w.push(format!("{t} ilike {}", s.p(format!("{k}/%")))),
        None => {}
    }
    if let Some(f) = folder {
        w.push(format!(r#""media"."folder_id" = {}"#, s.p(f)));
    }
    w
}

/// `media.list` (`listMedia`).
pub async fn media_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(40);
    let search = i.opt_str("search", 0, 200)?;
    let sort = i.opt_enum("sort", &["newest", "oldest", "name", "nameDesc", "size", "smallest"])?;
    let file_type = i.opt_enum("fileType", &["image", "video", "document"])?;
    let size = i.opt_enum("size", &["small", "medium", "large"])?;
    let used = i.opt_enum("used", &["used", "unused"])?;
    let alt = i.opt_enum("alt", &["with", "without"])?;
    let folder = i.opt_uuid("folderId")?.map(|f| id(&f)).transpose()?;
    let mut s = super::order_where::Sql::default();
    let mut w = library_where(&mut s, search, file_type, folder);
    let (lo, hi): (Option<i32>, Option<i32>) = match size.as_deref() {
        Some("small") => (Some(0), Some(200_000)),
        Some("medium") => (Some(200_000), Some(2_000_000)),
        Some("large") => (Some(2_000_000), None),
        _ => (None, None),
    };
    if let Some(x) = lo {
        w.push(format!(r#""media"."size" >= {}"#, s.p(x)));
    }
    if let Some(x) = hi {
        w.push(format!(r#""media"."size" < {}"#, s.p(x)));
    }
    let uses = MEDIA_USE_COUNT.trim();
    match used.as_deref() {
        Some("used") => w.push(format!("{uses} > 0")),
        Some("unused") => w.push(format!("{uses} = 0")),
        _ => {}
    }
    match alt.as_deref() {
        Some("with") => w.push(r#"coalesce(trim("media"."alt"), '') <> ''"#.into()),
        Some("without") => w.push(r#"coalesce(trim("media"."alt"), '') = ''"#.into()),
        _ => {}
    }
    let order = match sort.as_deref() {
        Some("oldest") => r#""media"."created_at" asc, "media"."id" asc"#,
        Some("name") => r#"coalesce("media"."name", "media"."key") asc, "media"."id" asc"#,
        Some("nameDesc") => r#"coalesce("media"."name", "media"."key") desc, "media"."id" desc"#,
        Some("size") => r#""media"."size" desc, "media"."id" desc"#,
        Some("smallest") => r#""media"."size" asc, "media"."id" asc"#,
        _ => r#""media"."created_at" desc, "media"."id" desc"#,
    };
    let wh = w.join(" and ");
    let n = s.refs().len();
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    let refs = s.refs();
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total = query_c(ctx, &format!(r#"select count(*)::int from "media" where {wh}"#), &refs[..n]).await?.first().map(|r| r.get::<_, i32>(0) as i64).unwrap_or(0);
    // rust-api-ok: generated columns + fixed fragments; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"select {} from "media" where {wh} order by {order} limit {lim} offset {off}"#, media_columns()), &refs).await?;
    Ok(kit::page(rows.iter().map(kit::obj).collect(), total))
}

/// `media.get` (`getMedia`): the file with `missing` when storage lost it.
pub async fn media_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let m = id(&i.uuid("id")?)?;
    // rust-api-ok: generated columns; one row by id
    let row = query_opt_c(ctx, &format!(r#"select {}, "media"."process_error" = 'File missing from storage' and "media"."process_error" is not null as "missing" from "media" where "media"."id" = $1"#, media_columns()), &[&m]).await?;
    let Some(r) = row else { return Err(kit::not_found("This file was not found")) };
    let V::O(mut f) = kit::obj(&r) else { return Err(kit::not_found("This file was not found")) };
    if let Some(x) = f.iter_mut().find(|(k, _)| k == "missing") {
        if matches!(x.1, V::Null) {
            x.1 = V::Bool(false);
        }
    }
    Ok(V::O(f))
}

/// `media.neighbours` (`mediaNeighbours`): the files before and after one, under the same filters.
pub async fn media_neighbours(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let m = id(&i.uuid("id")?)?;
    let search = i.opt_str("search", 0, 200)?;
    let file_type = i.opt_enum("fileType", &["image", "video", "document"])?;
    let mut s = super::order_where::Sql::default();
    let w = library_where(&mut s, search, file_type, None);
    let me = s.p(m);
    let wh = w.join(" and ");
    let refs = s.refs();
    let this = format!("(select m.created_at, m.id from media m where m.id = {me}::uuid)");
    // rust-api-ok: fixed fragments with placeholders; one row
    let prev = query_c(ctx, &format!(r#"select "id" from "media" where {wh} and (media.created_at, media.id) > {this} order by "media"."created_at" asc, "media"."id" asc limit 1"#), &refs).await?;
    // rust-api-ok: fixed fragments with placeholders; one row
    let next = query_c(ctx, &format!(r#"select "id" from "media" where {wh} and (media.created_at, media.id) < {this} order by "media"."created_at" desc, "media"."id" desc limit 1"#), &refs).await?;
    let idv = |rows: &Vec<tokio_postgres::Row>| rows.first().map(|r| super::cell(r, 0)).unwrap_or(V::Null);
    Ok(V::obj().set("previous", idv(&prev)).set("next", idv(&next)).build())
}

/// `media.usage` (`mediaUsage`): files and bytes per kind, and the four largest files.
pub async fn media_usage(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let kind = media_kind();
    // rust-api-ok: grouped by kind (three rows at most)
    let by = query_c(ctx, &format!(r#"select {kind}, count(*)::int, coalesce(sum("size"), 0)::bigint from "media" where "media"."status" in ('processing', 'ready') group by {kind}"#), &[]).await?;
    let sum = |k: &str| {
        let r = by.iter().find(|r| r.get::<_, String>(0) == k);
        let files = r.map(|r| r.get::<_, i32>(1) as i64).unwrap_or(0);
        let bytes = r.map(|r| r.get::<_, i64>(2)).unwrap_or(0);
        (files, bytes)
    };
    let (img, vid, doc) = (sum("image"), sum("video"), sum("document"));
    // rust-api-ok: the four largest files
    let big = query_c(
        ctx,
        // rust-api-ok: fixed fragments (core SQL text); bounded rows
        &format!(r#"select "id" as "id", "key" as "key", "content_type" as "contentType", "size" as "size", "created_at" as "createdAt", {kind} as "kind", {} as "usedBy" from "media" where ("media"."status" in ('processing', 'ready') and "media"."size" is not null) order by "media"."size" desc, "media"."id" desc limit 4"#, MEDIA_USE_COUNT.trim()),
        &[],
    )
    .await?;
    let part = |(f, b): (i64, i64)| V::obj().set("files", f).set("bytes", b).build();
    Ok(V::obj()
        .set("files", img.0 + vid.0 + doc.0)
        .set("totalBytes", img.1 + vid.1 + doc.1)
        .set("image", part(img))
        .set("video", part(vid))
        .set("document", part(doc))
        .set("largest", V::A(big.iter().map(kit::obj).collect()))
        .build())
}

/// `media.backgroundWork`: images still optimising, a time estimate, and a running import.
/// `media.folders` (`listMediaFolders`): every folder with its usable file count, by lower(name).
pub async fn media_folders(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: a store's folders (a handful)
    let rows = query_c(
        ctx,
        r#"select "media_folder"."id" as "id", "media_folder"."name" as "name", count("media"."id")::int as "files" from "media_folder" left join "media" on ("media"."folder_id" = "media_folder"."id" and "media"."status" in ('processing', 'ready')) group by "media_folder"."id", "media_folder"."name" order by lower("media_folder"."name") asc"#,
        &[],
    )
    .await?;
    Ok(V::A(rows.iter().map(kit::obj).collect()))
}

pub async fn media_background(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let since = chrono::Utc::now() - chrono::Duration::minutes(10);
    let row = query_c(
        ctx,
        r#"select count(*) filter (where "media"."status" = 'processing')::int, count(*) filter (where ("media"."status" in ('ready', 'failed') and "media"."processed_at" > $1))::int from "media""#,
        &[&since],
    )
    .await?;
    let waiting = row.first().map(|r| r.get::<_, i32>(0) as i64).unwrap_or(0);
    let recent = row.first().map(|r| r.get::<_, i32>(1) as i64).unwrap_or(0);
    let importing = query_opt_c(ctx, r#"select "id" from "shopify_import_run" where ("shopify_import_run"."status" = 'running' and "shopify_import_run"."dry_run" = false) limit 1"#, &[]).await?.is_some();
    let per_minute = recent as f64 / 10.0;
    let minutes = if waiting == 0 {
        V::Null
    } else {
        let m = if per_minute > 0.0 { waiting as f64 / per_minute } else { (waiting as f64 * 6.0) / 60.0 };
        V::I((m.ceil() as i64).max(1))
    };
    Ok(V::obj().set("busy", importing || waiting > 50).set("images", waiting).set("importing", importing).set("minutesLeft", minutes).build())
}

const NOT_TEST_ORDER: &str = include_str!("sql/not_test_order.sql");
const COUNTS_AS_ORDER: &str = include_str!("sql/counts_as_order.sql");
/// core `newMoney(order.totalPaise)`.
const NEW_MONEY_TOTAL: &str = r#"(case when "order"."carried_over_paise" is null then "order"."total_paise" else coalesce("order"."total_paise" - round("order"."total_paise"::numeric * "order"."carried_over_paise" / nullif("order"."total_paise", 0))::int, 0) end)"#;

/// `shortLinkStats`: clicks, counted orders and their new money per link id.
async fn short_link_stats(ctx: &Ctx<'_>, ids: &[uuid::Uuid]) -> R<Vec<(String, i64, i64, i64)>> {
    let texts: Vec<String> = ids.iter().map(|u| u.to_string()).collect();
    // rust-api-ok: one row per link of the page
    let clicks = query_c(ctx, r#"select "link_id"::text, coalesce(sum("clicks"), 0)::int8 from "short_link_click_day" where "short_link_click_day"."link_id" = any($1) group by "short_link_click_day"."link_id""#, &[&ids]).await?;
    // rust-api-ok: fixed fragments (core SQL); one row per link of the page
    let orders = query_c(
        ctx,
        &format!(
            // rust-api-ok: fixed fragments (core SQL text); bounded rows
            r#"select "order"."attribution"->>'linkId', count(*)::int8, coalesce(sum({NEW_MONEY_TOTAL}), 0)::int8 from "order" where ("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and {} and {}) and "order"."attribution"->>'linkId' = any($1) group by "order"."attribution"->>'linkId'"#,
            NOT_TEST_ORDER.trim(),
            COUNTS_AS_ORDER.trim()
        ),
        &[&texts],
    )
    .await?;
    Ok(texts
        .iter()
        .map(|t| {
            let c = clicks.iter().find(|r| r.get::<_, String>(0) == *t).map(|r| r.get::<_, i64>(1)).unwrap_or(0);
            let o = orders.iter().find(|r| r.get::<_, Option<String>>(0).as_deref() == Some(t.as_str()));
            (t.clone(), c, o.map(|r| r.get::<_, i64>(1)).unwrap_or(0), o.map(|r| r.get::<_, i64>(2)).unwrap_or(0))
        })
        .collect())
}

/// `shortLinks.list` (`listShortLinks`).
pub async fn short_links(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let search = i.opt_str("search", 0, 200)?.filter(|q| !q.is_empty());
    let mut s = super::order_where::Sql::default();
    let wh = match search {
        Some(q) => {
            let like = format!("%{q}%");
            let (a, b, c) = (s.p(like.clone()), s.p(like.clone()), s.p(like));
            format!(r#" where ("short_link"."name" ilike {a} or "short_link"."slug" ilike {b} or "short_link"."utm_campaign" ilike {c})"#)
        }
        None => String::new(),
    };
    let n = s.refs().len();
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    let refs = s.refs();
    let t = &super::tables::SHORT_LINK;
    // rust-api-ok: generated columns + fixed fragments; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"{}{wh} order by "short_link"."created_at" desc limit {lim} offset {off}"#, t.select()), &refs).await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total = query_c(ctx, &format!(r#"select count(*)::int8 from "short_link"{wh}"#), &refs[..n]).await?.first().map(|r| r.get::<_, i64>(0)).unwrap_or(0);
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get::<_, uuid::Uuid>(0)).collect();
    let stats = short_link_stats(ctx, &ids).await?;
    let items = rows
        .iter()
        .zip(stats)
        .map(|(r, (_, c, o, m))| {
            let mut f = t.fields(r);
            super::put(&mut f, "clicks", c);
            super::put(&mut f, "orders", o);
            super::put(&mut f, "revenuePaise", m);
            V::O(f)
        })
        .collect();
    Ok(kit::page(items, total))
}

/// `shortLinks.totals` (`shortLinkTotals`): every link's figures added up.
pub async fn short_link_totals(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: the store's links (marketing-sized), as shortLinkTotals reads them
    let ids: Vec<uuid::Uuid> = query_c(ctx, r#"select "id" from "short_link""#, &[]).await?.iter().map(|r| r.get(0)).collect();
    let stats = short_link_stats(ctx, &ids).await?;
    let (c, o, m) = stats.iter().fold((0, 0, 0), |(a, b, d), (_, c, o, m)| (a + c, b + o, d + m));
    Ok(V::obj().set("links", ids.len() as i64).set("clicks", c).set("orders", o).set("revenuePaise", m).build())
}

/// Loyalty's `requireInstalled`: 412 unless the store installed the app.
pub(super) async fn loyalty_installed(ctx: &Ctx<'_>) -> R<()> {
    if app_state(ctx, "loyalty").await?.0 {
        Ok(())
    } else {
        Err(Out::Err(crate::rpc::RpcError::new("PRECONDITION_FAILED", 412, "Install the Loyalty points app first")))
    }
}

/// `loyalty.rewards.list` (`listRewards`).
pub async fn loyalty_rewards(ctx: &Ctx<'_>, _i: In) -> R<V> {
    loyalty_installed(ctx).await?;
    // rust-api-ok: the store's rewards (settings-sized)
    let rows = kit::table_rows(ctx, &super::tables::LOYALTY_REWARD, r#"order by "loyalty_reward"."position" asc, "loyalty_reward"."created_at" asc, "loyalty_reward"."id" asc"#, &[]).await?;
    Ok(V::A(rows))
}

/// `loyalty.tiers.list` (`listTiers`).
pub async fn loyalty_tiers(ctx: &Ctx<'_>, _i: In) -> R<V> {
    loyalty_installed(ctx).await?;
    // rust-api-ok: the store's tiers (settings-sized)
    let rows = kit::table_rows(ctx, &super::tables::LOYALTY_TIER, r#"order by "loyalty_tier"."threshold" asc, "loyalty_tier"."position" asc, "loyalty_tier"."created_at" asc"#, &[]).await?;
    Ok(V::A(rows))
}

/// `loyalty.campaigns.list` (`listLoyaltyCampaigns`): latest start first. Two campaigns with the
/// same start have no set order in TS either, so that case hands back.
pub async fn loyalty_campaigns(ctx: &Ctx<'_>, _i: In) -> R<V> {
    loyalty_installed(ctx).await?;
    // rust-api-ok: the store's campaigns (settings-sized)
    let tie = query_opt_c(ctx, r#"select 1 from "loyalty_campaign" group by "starts_at" having count(*) > 1 limit 1"#, &[]).await?;
    if tie.is_some() {
        return Err(Out::Fallback("two loyalty campaigns start at the same time (TS order is not fixed)".into()));
    }
    // rust-api-ok: the store's campaigns (settings-sized)
    let rows = kit::table_rows(ctx, &super::tables::LOYALTY_CAMPAIGN, r#"order by "loyalty_campaign"."starts_at" desc"#, &[]).await?;
    Ok(V::A(rows))
}

fn loyalty_page(i: &In) -> R<(i64, i64)> {
    let page = i.opt_int("page", 1, 10_000)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    Ok((page, per))
}

/// `loyalty.redemptions.list` (`listRedemptions`): rows with the customer's name and email.
pub async fn loyalty_redemptions(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let customer = i.opt_uuid("customerId")?.map(|c| id(&c)).transpose()?;
    let status = i.opt_enum("status", &["issued", "used", "cancelled", "expired"])?;
    let (page, per) = loyalty_page(&i)?;
    loyalty_installed(ctx).await?;
    let mut s = super::order_where::Sql::default();
    let mut w = Vec::new();
    if let Some(c) = customer {
        w.push(format!(r#""loyalty_redemption"."customer_id" = {}"#, s.p(c)));
    }
    if let Some(st) = status {
        w.push(format!(r#""loyalty_redemption"."status" = {}"#, s.p(st)));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let n = s.refs().len();
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let refs = s.refs();
    let t = &super::tables::LOYALTY_REDEMPTION;
    let cols: Vec<&str> = t.cols.iter().map(|(_, c)| *c).collect();
    // rust-api-ok: generated columns + fixed fragments; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"select {}, "customer"."name", "customer"."email" from "loyalty_redemption" inner join "customer" on "customer"."id" = "loyalty_redemption"."customer_id"{wh} order by "loyalty_redemption"."created_at" desc, "loyalty_redemption"."id" desc limit {lim} offset {off}"#, cols.join(", ")), &refs).await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total = query_c(ctx, &format!(r#"select count(*)::int8 from "loyalty_redemption"{wh}"#), &refs[..n]).await?.first().map(|r| r.get::<_, i64>(0)).unwrap_or(0);
    let k = cols.len();
    let items = rows
        .iter()
        .map(|r| {
            let mut f = t.fields(r);
            super::put(&mut f, "customerName", super::cell(r, k));
            super::put(&mut f, "customerEmail", super::cell(r, k + 1));
            V::O(f)
        })
        .collect();
    Ok(V::obj().set("rows", V::A(items)).set("total", total).build())
}

/// `loyalty.referrals.list` (`listReferrals`): rows with both people's names and emails.
pub async fn loyalty_referrals(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let status = i.opt_enum("status", &["pending", "friend_ordered", "completed", "rejected"])?;
    let (page, per) = loyalty_page(&i)?;
    loyalty_installed(ctx).await?;
    let mut s = super::order_where::Sql::default();
    let wh = match status {
        Some(st) => format!(r#" where "loyalty_referral"."status" = {}"#, s.p(st)),
        None => String::new(),
    };
    let n = s.refs().len();
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let refs = s.refs();
    let t = &super::tables::LOYALTY_REFERRAL;
    let cols: Vec<&str> = t.cols.iter().map(|(_, c)| *c).collect();
    // rust-api-ok: generated columns + fixed fragments; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"select {}, "customer"."name", "customer"."email", "friend"."name", "friend"."email" from "loyalty_referral" inner join "customer" on "customer"."id" = "loyalty_referral"."referrer_id" inner join "customer" "friend" on "friend"."id" = "loyalty_referral"."friend_id"{wh} order by "loyalty_referral"."created_at" desc, "loyalty_referral"."id" desc limit {lim} offset {off}"#, cols.join(", ")), &refs).await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total = query_c(ctx, &format!(r#"select count(*)::int8 from "loyalty_referral"{wh}"#), &refs[..n]).await?.first().map(|r| r.get::<_, i64>(0)).unwrap_or(0);
    let k = cols.len();
    let items = rows
        .iter()
        .map(|r| {
            let mut f = t.fields(r);
            for (j, key) in ["referrerName", "referrerEmail", "friendName", "friendEmail"].iter().enumerate() {
                super::put(&mut f, key, super::cell(r, k + j));
            }
            V::O(f)
        })
        .collect();
    Ok(V::obj().set("rows", V::A(items)).set("total", total).build())
}

/// The Affiliates app's `program(context)`: its settings (parsed like `parseAffiliateSettings`)
/// after the install check.
pub(super) async fn affiliates_program(ctx: &Ctx<'_>) -> R<Value> {
    app_settings(ctx, "affiliates", "Install the Affiliates app first", zprog!("affiliate_settings")).await
}

/// Rows whose sort key (last column, as text) repeats next to each other: TS gives no fixed
/// order for them, so the call hands back.
fn tie_or(rows: &[tokio_postgres::Row], what: &str) -> R<()> {
    let keys: Vec<Option<String>> = rows.iter().map(|r| r.get::<_, Option<String>>(r.len() - 1)).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(Out::Fallback(format!("two {what} share the sort time (TS order is not fixed)")));
    }
    Ok(())
}

/// `affiliates.settings.get` (`storePart(program)`).
pub async fn affiliates_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let s = affiliates_program(ctx).await?;
    let mut out = serde_json::Map::new();
    for k in ["active", "cookieDays", "holdDays", "minPayoutPaise", "tds", "gst", "requirePanAboveThreshold", "autoEnrol", "fraud"] {
        if let Some(v) = s.get(k) {
            out.insert(k.to_string(), v.clone());
        }
    }
    Ok(V::J(Value::Object(out)))
}

/// `affiliates.programs.get` (`getProgram`): the row with its rules parsed.
pub async fn affiliates_program_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let pid = id(&i.uuid("id")?)?;
    affiliates_program(ctx).await?;
    let t = &super::tables::AFFILIATE_PROGRAM;
    // rust-api-ok: one row by id
    let row = query_opt_c(ctx, &format!(r#"{} where "affiliate_program"."id" = $1"#, t.select()), &[&pid]).await?;
    let Some(r) = row else { return Err(kit::not_found("Program not found")) };
    let mut f = t.fields(&r);
    let raw = r.get::<_, Option<Value>>("rules").filter(|v| !v.is_null()).unwrap_or(json!({}));
    let rules = parse_or(zprog!("program_rules"), &raw, &json!({})).map_err(hand_back)?;
    super::put(&mut f, "rules", V::J(rules));
    Ok(V::O(f))
}

/// `affiliates.blocklist.list` (`listBlocklist`), newest first.
pub async fn affiliates_blocklist(ctx: &Ctx<'_>, _i: In) -> R<V> {
    affiliates_program(ctx).await?;
    // rust-api-ok: the store's blocklist (settings-sized), as listBlocklist reads it
    let rows = query_c(ctx, r#"select "id" as "id", "kind" as "kind", "hint" as "hint", "note" as "note", "created_at" as "createdAt", "created_at"::text from "affiliate_blocklist" order by "affiliate_blocklist"."created_at" desc"#, &[]).await?;
    tie_or(&rows, "blocklist entries")?;
    Ok(V::A(rows.iter().map(|r| strip_last(kit::obj(r))).collect()))
}

/// `kit::obj` of a row whose last column is only the tie check.
fn strip_last(v: V) -> V {
    match v {
        V::O(mut f) => {
            f.pop();
            V::O(f)
        }
        v => v,
    }
}

/// `affiliates.creatives.list` (`listCreatives(..., { archived: true })`).
pub async fn affiliates_creatives(ctx: &Ctx<'_>, _i: In) -> R<V> {
    affiliates_program(ctx).await?;
    // rust-api-ok: the store's creatives (marketing-sized), as listCreatives reads them
    let rows = query_c(ctx, r#"select "affiliate_creative"."id" as "id", "affiliate_creative"."program_id" as "programId", "affiliate_creative"."media_id" as "mediaId", "media"."url" as "url", "media"."content_type" as "contentType", "affiliate_creative"."title" as "title", "affiliate_creative"."caption" as "caption", "affiliate_creative"."sort" as "sort", "affiliate_creative"."archived_at" as "archivedAt", "affiliate_creative"."sort"::text || ' ' || "affiliate_creative"."created_at"::text from "affiliate_creative" inner join "media" on "media"."id" = "affiliate_creative"."media_id" order by "affiliate_creative"."sort" asc, "affiliate_creative"."created_at" asc"#, &[]).await?;
    tie_or(&rows, "creatives")?;
    Ok(V::A(rows.iter().map(|r| strip_last(kit::obj(r))).collect()))
}

/// `affiliates.payouts.list` (`listPayouts`, 500 newest) with the affiliate's name, code and hint.
pub async fn affiliates_payouts(ctx: &Ctx<'_>, _i: In) -> R<V> {
    affiliates_program(ctx).await?;
    let t = &super::tables::AFFILIATE_PAYOUT;
    let cols: Vec<&str> = t.cols.iter().map(|(_, c)| *c).collect();
    // rust-api-ok: generated columns; 500 rows at most, as listPayouts reads them
    let rows = query_c(ctx, &format!(r#"select {}, "affiliate"."name", "affiliate"."code", "affiliate"."payout_hint", "affiliate_payout"."created_at"::text from "affiliate_payout" inner join "affiliate" on "affiliate"."id" = "affiliate_payout"."affiliate_id" order by "affiliate_payout"."created_at" desc limit 501"#, cols.join(", ")), &[]).await?;
    if rows.len() > 500 {
        return Err(Out::Fallback("more than 500 payouts".into()));
    }
    tie_or(&rows, "payouts")?;
    let k = cols.len();
    Ok(V::A(
        rows.iter()
            .map(|r| {
                let mut f = t.fields(r);
                super::put(&mut f, "name", super::cell(r, k));
                super::put(&mut f, "code", super::cell(r, k + 1));
                super::put(&mut f, "payoutHint", super::cell(r, k + 2));
                V::O(f)
            })
            .collect(),
    ))
}

/// `affiliates.commissions.list` (`commissionLedger`, 1000 newest) under the ledger filters.
pub async fn affiliates_commissions(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let search = i.opt_str("search", 0, 200)?;
    let statuses = i.opt_arr("statuses", 0, 4, super::input::enum_item(&["pending", "approved", "paid", "reversed"]))?;
    let sources = i.opt_arr("sources", 0, 3, super::input::enum_item(&["link", "coupon", "lifetime"]))?;
    let aff_ids = i.opt_arr("affiliateIds", 0, 50, super::input::uuid_item)?;
    let from = i.opt_iso("placedFrom")?;
    let to = i.opt_iso("placedTo")?;
    let min = i.opt_int("minCommissionPaise", 0, 9_007_199_254_740_991)?;
    let max = i.opt_int("maxCommissionPaise", 0, 9_007_199_254_740_991)?;
    let flagged = i.opt_bool("flagged")?;
    affiliates_program(ctx).await?;
    let parse_date = |s: &str| chrono::DateTime::parse_from_rfc3339(s).map(|d| d.with_timezone(&chrono::Utc)).map_err(|_| Out::Fallback("date TS reads differently".into()));
    let mut s = super::order_where::Sql::default();
    let mut w: Vec<String> = Vec::new();
    if let Some(term) = search.filter(|t| !t.is_empty()) {
        let number = term.strip_prefix('#').unwrap_or(&term).to_string();
        let like = format!("%{term}%");
        let (a, b) = (s.p(like.clone()), s.p(like));
        let num = if !number.is_empty() && number.len() <= 9 && number.bytes().all(|c| c.is_ascii_digit()) {
            format!(r#" or "order"."number" = {}"#, s.p(number.parse::<i32>().unwrap_or(0)))
        } else {
            String::new()
        };
        w.push(format!(r#"("affiliate"."name" ilike {a} or "affiliate"."code" ilike {b}{num})"#));
    }
    if let Some(xs) = statuses.filter(|x| !x.is_empty()) {
        w.push(format!(r#""affiliate_commission"."status" = any({})"#, s.p(xs)));
    }
    if let Some(xs) = sources.filter(|x| !x.is_empty()) {
        w.push(format!(r#""affiliate_commission"."source" = any({})"#, s.p(xs)));
    }
    if let Some(xs) = aff_ids.filter(|x| !x.is_empty()) {
        let ids: Vec<uuid::Uuid> = xs.iter().filter_map(|x| uuid::Uuid::parse_str(x).ok()).collect();
        w.push(format!(r#""affiliate_commission"."affiliate_id" = any({})"#, s.p(ids)));
    }
    if let Some(d) = from {
        w.push(format!(r#""affiliate_commission"."placed_at" >= {}"#, s.p(parse_date(&d)?)));
    }
    if let Some(d) = to {
        w.push(format!(r#""affiliate_commission"."placed_at" < {}"#, s.p(parse_date(&d)?)));
    }
    if let Some(x) = min {
        w.push(format!(r#""affiliate_commission"."commission_paise" >= {}"#, s.p(x as i32)));
    }
    if let Some(x) = max {
        w.push(format!(r#""affiliate_commission"."commission_paise" <= {}"#, s.p(x as i32)));
    }
    match flagged {
        Some(true) => w.push(r#""affiliate_commission"."flag" is not null"#.into()),
        Some(false) => w.push(r#""affiliate_commission"."flag" is null"#.into()),
        None => {}
    }
    if min.is_some_and(|x| x > i32::MAX as i64) || max.is_some_and(|x| x > i32::MAX as i64) {
        return Err(Out::Fallback("commission bound past int4".into()));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let refs = s.refs();
    // rust-api-ok: fixed fragments with placeholders; 1000 rows at most, as commissionLedger reads them
    let rows = query_c(ctx, &format!(r#"select "affiliate_commission"."id" as "id", "affiliate_commission"."affiliate_id" as "affiliateId", "affiliate"."name" as "affiliateName", "affiliate"."code" as "affiliateCode", "affiliate_commission"."order_id" as "orderId", "order"."number" as "orderNumber", "affiliate_commission"."source" as "source", "affiliate_commission"."status" as "status", "affiliate_commission"."base_paise" as "basePaise", "affiliate_commission"."commission_paise" as "commissionPaise", "affiliate_commission"."tds_paise" as "tdsPaise", "affiliate_commission"."flag" as "flag", "affiliate_commission"."reversed_reason" as "reversedReason", "affiliate_commission"."placed_at" as "placedAt", "affiliate_commission"."eligible_at" as "eligibleAt", "affiliate_commission"."payout_id" as "payoutId", "affiliate_commission"."placed_at"::text from "affiliate_commission" inner join "affiliate" on "affiliate"."id" = "affiliate_commission"."affiliate_id" inner join "order" on "order"."id" = "affiliate_commission"."order_id"{wh} order by "affiliate_commission"."placed_at" desc limit 1001"#), &refs).await?;
    if rows.len() > 1000 {
        return Err(Out::Fallback("more than 1000 commissions".into()));
    }
    tie_or(&rows, "commissions")?;
    Ok(V::A(rows.iter().map(|r| strip_last(kit::obj(r))).collect()))
}

/// `themes.templates.live`: the live theme's templates, or none without a live theme.
pub async fn theme_templates_live(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: one row (the store's live theme)
    let live = query_c(ctx, r#"select "id" from "theme" where "theme"."role" = 'main'"#, &[]).await?;
    let Some(t) = live.first().map(|r| r.get::<_, uuid::Uuid>(0)) else { return Ok(V::A(vec![])) };
    kit::list(
        ctx,
        r#"select "template" as "template", "suffix" as "suffix", "draft" is not null as "hasDraft", "updated_at" as "updatedAt" from "theme_template" where "theme_template"."theme_id" = $1 order by "theme_template"."template", "theme_template"."suffix""#,
        &[&t],
    )
    .await
}

/// JS `String(n)` for a JSON number; `None` where Rust and JS could print it differently.
fn js_string_of(n: &serde_json::Number) -> Option<String> {
    if let Some(i) = n.as_i64() {
        return Some(i.to_string());
    }
    let f = n.as_f64()?;
    if f.fract() == 0.0 && f.abs() < 1e21 {
        return Some(format!("{f:.0}"));
    }
    (f.is_finite() && f.abs() >= 1e-6 && f.abs() < 1e21).then(|| format!("{f}"))
}

/// core `entryDisplayName`; `None` for a number JS may print differently.
pub(super) fn entry_display_name(key: Option<&str>, fields: &Value, handle: &str) -> Option<String> {
    let v = key.and_then(|k| fields.get(k));
    match v {
        Some(Value::String(s)) if !super::input::js_trim(s).is_empty() => Some(super::input::js_trim(s).to_string()),
        Some(Value::Number(n)) => js_string_of(n),
        _ => Some(handle.to_string()),
    }
}

/// `metaobjects.entries` (`listEntries`).
pub async fn metaobject_entries(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let def = id(&i.uuid("definitionId")?)?;
    let page = i.opt_int("page", 1, 10_000)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let q = i.opt_str("query", 0, 200)?.filter(|q| !q.is_empty());
    let d = query_opt_c(ctx, r#"select "display_name_key" from "metaobject_definition" where "metaobject_definition"."id" = $1"#, &[&def]).await?;
    let Some(d) = d else { return Ok(V::obj().set("rows", V::A(vec![])).set("total", 0i64).build()) };
    let key: Option<String> = d.get(0);
    let mut s = super::order_where::Sql::default();
    let me = s.p(def);
    let mut wh = format!(r#""metaobject"."definition_id" = {me}"#);
    if let Some(q) = q {
        let like = format!("%{q}%");
        let (a, b) = (s.p(like.clone()), s.p(like));
        wh.push_str(&format!(r#" and ("metaobject"."handle" ilike {a} or "metaobject"."fields"::text ilike {b})"#));
    }
    let n = s.refs().len();
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let refs = s.refs();
    // rust-api-ok: fixed fragments; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"select "id", "handle", "status", "fields", "updated_at", "updated_at"::text from "metaobject" where {wh} order by "metaobject"."updated_at" desc limit {lim} offset {off}"#), &refs).await?;
    tie_or(&rows, "entries")?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total = query_c(ctx, &format!(r#"select count(*)::int8 from "metaobject" where {wh}"#), &refs[..n]).await?.first().map(|r| r.get::<_, i64>(0)).unwrap_or(0);
    let mut items = Vec::with_capacity(rows.len());
    for r in &rows {
        let handle: String = r.get(1);
        let fields: Value = r.get::<_, Option<Value>>(3).unwrap_or(Value::Null);
        let name = entry_display_name(key.as_deref(), &fields, &handle).ok_or_else(|| Out::Fallback("display name number JS prints differently".into()))?;
        items.push(
            V::obj()
                .set("id", super::cell(r, 0))
                .set("handle", handle)
                .set("status", super::cell(r, 2))
                .set("displayName", name)
                .set("fields", V::J(fields))
                .set("updatedAt", super::cell(r, 4))
                .build(),
        );
    }
    Ok(V::obj().set("rows", V::A(items)).set("total", total).build())
}

/// `marketing.campaigns.list` (`listCampaigns`): newest first with segment name and stats.
pub async fn marketing_campaigns(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let kind = i.opt_enum("kind", &["email", "whatsapp"])?;
    let rows = campaign_rows(ctx, kind, None).await?;
    Ok(V::A(
        rows.into_iter()
            .map(|(mut f, seg, stats)| {
                super::put(&mut f, "segmentName", seg);
                super::put(&mut f, "stats", stats);
                V::O(f)
            })
            .collect(),
    ))
}

/// `marketing.campaigns.get` (`campaignDetail`): a campaign that never started (a started one
/// has a report, which stays on TS), its stats, segment and latest orders; null when unknown.
pub async fn marketing_campaign_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let cid = id(&i.uuid("id")?)?;
    let Some((mut f, seg, stats)) = campaign_rows(ctx, None, Some(cid)).await?.pop() else { return Ok(V::Null) };
    if !matches!(f.iter().find(|(k, _)| k == "startedAt").map(|x| &x.1), Some(V::Null)) {
        return Err(hand_back("started campaign: its report stays on TS".into()));
    }
    let cs = cid.to_string();
    // rust-api-ok: the campaign's five latest orders
    let orders = query_c(ctx, r#"select o."id"::text, o."number", a."name", o."email", o."total_paise", o."placed_at" from "order" o left join "address" a on a."id" = o."shipping_address_id" where o."attribution" ->> 'campaignId' = $1 and o."status" not in ('draft', 'cancelled') and o."is_test" = false order by o."placed_at" desc limit 6"#, &[&cs]).await?;
    let keys: Vec<String> = orders.iter().map(|r| format!("{:?}", r.get::<_, Option<chrono::DateTime<chrono::Utc>>>(5))).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("campaign orders share a placed time".into()));
    }
    let recent: Vec<V> = orders
        .iter()
        .take(5)
        .map(|r| {
            let customer = match super::cell(r, 2) {
                V::Null => super::cell(r, 3),
                v => v,
            };
            V::obj().set("id", super::cell(r, 0)).set("number", super::cell(r, 1)).set("totalPaise", super::cell(r, 4)).set("placedAt", super::cell(r, 5)).set("customer", customer).build()
        })
        .collect();
    super::put(&mut f, "stats", stats);
    super::put(&mut f, "segmentName", seg);
    super::put(&mut f, "recentOrders", V::A(recent));
    super::put(&mut f, "report", V::Null);
    Ok(V::O(f))
}

type CampaignRow = (Vec<(String, V)>, V, V);

/// The campaigns as `listCampaigns` reads them, each with its segment name and stats.
async fn campaign_rows(ctx: &Ctx<'_>, kind: Option<String>, one: Option<uuid::Uuid>) -> R<Vec<CampaignRow>> {
    let t = &super::tables::MARKETING_CAMPAIGN;
    let cols: Vec<&str> = t.cols.iter().map(|(_, c)| *c).collect();
    let k = kind.clone().unwrap_or_default();
    let mut p: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = Vec::new();
    let mut conds: Vec<String> = Vec::new();
    if kind.is_some() {
        p.push(&k);
        conds.push(format!(r#""marketing_campaign"."kind" = ${}"#, p.len()));
    }
    if let Some(u) = one.as_ref() {
        p.push(u);
        conds.push(format!(r#""marketing_campaign"."id" = ${}"#, p.len()));
    }
    let wh = if conds.is_empty() { String::new() } else { format!(" where {}", conds.join(" and ")) };
    // rust-api-ok: generated columns; the store's campaigns (marketing-sized), as listCampaigns reads them
    let rows = query_c(ctx, &format!(r#"select {}, "customer_segment"."name", "marketing_campaign"."created_at"::text from "marketing_campaign" left join "customer_segment" on "customer_segment"."id" = "marketing_campaign"."segment_id"{wh} order by "marketing_campaign"."created_at" desc"#, cols.join(", ")), &p).await?;
    tie_or(&rows, "campaigns")?;
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get::<_, uuid::Uuid>(0)).collect();
    let texts: Vec<String> = ids.iter().map(|u| u.to_string()).collect();
    // rust-api-ok: one row per campaign listed
    let msgs = query_c(ctx, r#"select "campaign_id", count(*)::int, count(*) filter (where "marketing_message"."status" = 'sent')::int, count(*) filter (where "marketing_message"."status" = 'failed')::int, count(*) filter (where "marketing_message"."status" = 'queued')::int, count("marketing_message"."opened_at")::int, count("marketing_message"."clicked_at")::int from "marketing_message" where "marketing_message"."campaign_id" = any($1) group by "marketing_message"."campaign_id""#, &[&ids]).await?;
    // rust-api-ok: fixed fragments (core SQL); one row per campaign listed
    let orders = query_c(ctx, &format!(r#"select "order"."attribution" ->> 'campaignId', count(*)::int, coalesce(sum({NEW_MONEY_TOTAL}), 0)::int from "order" where ("order"."attribution" ->> 'campaignId' = any($1) and "order"."status" not in ('draft', 'cancelled') and "order"."is_test" = false and {}) group by "order"."attribution" ->> 'campaignId'"#, COUNTS_AS_ORDER.trim()), &[&texts]).await?;
    let kc = cols.len();
    let items = rows
        .iter()
        .map(|r| {
            let cid: uuid::Uuid = r.get(0);
            let cs = cid.to_string();
            let m = msgs.iter().find(|m| m.get::<_, Option<uuid::Uuid>>(0) == Some(cid));
            let o = orders.iter().find(|o| o.get::<_, Option<String>>(0).as_deref() == Some(cs.as_str()));
            let g = |j: usize| m.map(|m| m.get::<_, i32>(j) as i64).unwrap_or(0);
            let stats = V::obj()
                .set("recipients", g(1))
                .set("sent", g(2))
                .set("failed", g(3))
                .set("queued", g(4))
                .set("opened", g(5))
                .set("clicked", g(6))
                .set("orders", o.map(|o| o.get::<_, i32>(1) as i64).unwrap_or(0))
                .set("revenuePaise", o.map(|o| o.get::<_, i32>(2) as i64).unwrap_or(0))
                .build();
            (t.fields(r), super::cell(r, kc), stats)
        })
        .collect();
    Ok(items)
}

/// `giftCards.get` (`getGiftCard`): the card, its sale order number, today in the store's zone,
/// its state and transactions; null when there is no such card.
pub async fn gift_card_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let gid = id(&i.uuid("id")?)?;
    let row = query_opt_c(
        ctx,
        r#"select "gift_card"."id" as "id", "gift_card"."last_characters" as "lastCharacters", "gift_card"."initial_value_paise" as "initialValuePaise", "gift_card"."balance_paise" as "balancePaise", "gift_card"."expires_on"::text as "expiresOn", "gift_card"."disabled_at" as "disabledAt", "gift_card"."source" as "source", "gift_card"."recipient_email" as "recipientEmail", "gift_card"."recipient_name" as "recipientName", "gift_card"."created_at" as "createdAt", "gift_card"."customer_id" as "customerId", "customer"."name" as "customerName", "customer"."email" as "customerEmail", "gift_card"."order_id" as "orderId", "gift_card"."note" as "note", "gift_card"."message" as "message", "gift_card"."delivered_at" as "deliveredAt", "gift_card"."created_by" as "createdBy", "gift_card"."code_cipher" is not null as "canResend", "gift_card"."usage_limit" as "usageLimit", "gift_card"."use_count" as "useCount" from "gift_card" left join "customer" on "customer"."id" = "gift_card"."customer_id" where "gift_card"."id" = $1"#,
        &[&gid],
    )
    .await?;
    let Some(r) = row else { return Ok(V::Null) };
    let today: String = query_c(ctx, r#"select to_char(now() at time zone coalesce("timezone", 'Asia/Kolkata'), 'YYYY-MM-DD') from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .first()
        .map(|x| x.get(0))
        .ok_or_else(|| Out::Fallback("no store row".into()))?;
    // rust-api-ok: one card's transactions
    let tx = kit::rows(ctx, r#"select "gift_card_transaction"."id" as "id", "gift_card_transaction"."kind" as "kind", "gift_card_transaction"."amount_paise" as "amountPaise", "gift_card_transaction"."balance_after_paise" as "balanceAfterPaise", "gift_card_transaction"."note" as "note", "gift_card_transaction"."author" as "author", "gift_card_transaction"."created_at" as "createdAt", "gift_card_transaction"."order_id" as "orderId", "order"."number" as "orderNumber" from "gift_card_transaction" left join "order" on "order"."id" = "gift_card_transaction"."order_id" where "gift_card_transaction"."gift_card_id" = $1 order by "gift_card_transaction"."created_at" desc, "gift_card_transaction"."id" desc"#, &[&gid]).await?;
    let order_id: Option<uuid::Uuid> = r.get("orderId");
    let sold = match order_id {
        Some(o) => query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&o]).await?.map(|x| super::cell(&x, 0)).unwrap_or(V::Null),
        None => V::Null,
    };
    let disabled = r.get::<_, Option<chrono::DateTime<chrono::Utc>>>("disabledAt").is_some();
    let expires: Option<String> = r.get("expiresOn");
    let balance: i32 = r.get("balancePaise");
    let state = if disabled {
        "disabled"
    } else if expires.as_deref().is_some_and(|e| e < today.as_str()) {
        "expired"
    } else if balance <= 0 {
        "empty"
    } else {
        "active"
    };
    let V::O(mut f) = kit::obj(&r) else { return Ok(V::Null) };
    super::put(&mut f, "orderNumber", sold);
    super::put(&mut f, "today", today);
    super::put(&mut f, "state", state);
    super::put(&mut f, "transactions", V::A(tx));
    Ok(V::O(f))
}

/// `themes.import.report` (`themeImportReport`).
pub async fn theme_import_report(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let t = id(&i.uuid("id")?)?;
    let row = query_opt_c(ctx, r#"select "file_name", coalesce("theme_info", '{}'::jsonb), "report", "created_at" from "theme_import" where "theme_import"."theme_id" = $1"#, &[&t]).await?;
    let Some(r) = row else { return Err(kit::not_found("This theme was not imported")) };
    Ok(V::obj().set("fileName", super::cell(&r, 0)).set("themeInfo", super::cell(&r, 1)).set("report", super::cell(&r, 2)).set("importedAt", super::cell(&r, 3)).build())
}

/// `themes.import.editor` (`liquidEditorInfo`): null for our own themes (no `theme_import` row).
/// An imported theme needs its Liquid layout rendered: TS answers.
/// "editor" is no read name in TS's action catalogue, so the activity middleware records every
/// successful call (`recordChange`, note `{}`): the input as the change, `themeId` as the id.
pub async fn theme_import_editor(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let t = id(&i.uuid("themeId")?)?;
    if query_opt_c(ctx, r#"select 1 from "theme_import" where "theme_import"."theme_id" = $1"#, &[&t]).await?.is_none() {
        super::writes::record_change(ctx, "themes.import.editor", &i, &V::Null).await;
        return Ok(V::Null);
    }
    Err(hand_back("imported theme: the Liquid layout render (TS answers)".to_string()))
}

/// `metaobjects.definition`: the definition by id or type, its entry count and filled keys.
pub async fn metaobject_definition(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    // z.union([{ id: uuid }, { type: string max 64 }]): the first branch that parses wins.
    let by_id = match i.raw().get("id") {
        Some(Value::String(s)) => uuid::Uuid::parse_str(s).ok().filter(|_| i.opt_uuid("id").is_ok()),
        _ => None,
    };
    let t = &super::tables::METAOBJECT_DEFINITION;
    let row = match by_id {
        Some(d) => query_opt_c(ctx, &format!(r#"{} where "metaobject_definition"."id" = $1"#, t.select()), &[&d]).await?,
        None => {
            let ty = i.opt_raw_str("type", 64)?.ok_or_else(|| super::bad_input("type"))?;
            // rust-api-ok: generated columns; type is unique per store
            query_opt_c(ctx, &format!(r#"{} where "metaobject_definition"."type" = $1"#, t.select()), &[&ty]).await?
        }
    };
    let Some(r) = row else { return Err(kit::not_found("This content type no longer exists. Go back to Content types and open another")) };
    let did: uuid::Uuid = r.get(0);
    let n: i64 = query_c(ctx, r#"select count(*)::int8 from "metaobject" where "metaobject"."definition_id" = $1"#, &[&did]).await?.first().map(|x| x.get(0)).unwrap_or(0);
    // rust-api-ok: one row per field key of the definition
    let filled = query_c(ctx, r#"select k.key, count(*)::int from "metaobject" inner join jsonb_object_keys("metaobject"."fields") as k(key) on true where "metaobject"."definition_id" = $1 group by k.key"#, &[&did]).await?;
    let mut fm = serde_json::Map::new();
    for x in &filled {
        fm.insert(x.get::<_, String>(0), json!(x.get::<_, i32>(1)));
    }
    let mut f = t.fields(&r);
    super::put(&mut f, "entries", n);
    super::put(&mut f, "filled", V::J(Value::Object(fm)));
    Ok(V::O(f))
}

/// `giftCards.forCustomer` (`giftCardsForCustomer`), newest first with each card's state.
pub async fn gift_cards_for_customer(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let c = id(&i.uuid("customerId")?)?;
    let today: String = query_c(ctx, r#"select to_char(now() at time zone coalesce("timezone", 'Asia/Kolkata'), 'YYYY-MM-DD') from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .first()
        .map(|x| x.get(0))
        .ok_or_else(|| Out::Fallback("no store row".into()))?;
    // rust-api-ok: one customer's cards
    let rows = query_c(ctx, r#"select "id" as "id", "last_characters" as "lastCharacters", "balance_paise" as "balancePaise", "initial_value_paise" as "initialValuePaise", "expires_on"::text as "expiresOn", "disabled_at" as "disabledAt", "created_at"::text from "gift_card" where "gift_card"."customer_id" = $1 order by "gift_card"."created_at" desc"#, &[&c]).await?;
    tie_or(&rows, "gift cards")?;
    Ok(V::A(
        rows.iter()
            .map(|r| {
                let disabled = r.get::<_, Option<chrono::DateTime<chrono::Utc>>>(5).is_some();
                let expires: Option<String> = r.get(4);
                let balance: i32 = r.get(2);
                let state = if disabled {
                    "disabled"
                } else if expires.as_deref().is_some_and(|e| e < today.as_str()) {
                    "expired"
                } else if balance <= 0 {
                    "empty"
                } else {
                    "active"
                };
                let mut v = strip_last(kit::obj(r));
                if let V::O(f) = &mut v {
                    super::put(f, "state", state);
                }
                v
            })
            .collect(),
    ))
}

/// `rollouts.holds` (`rolloutHolds`): which unended rollout holds each theme, discount, catalog
/// and the checkout branding (the most advanced status wins; first seen on a tie).
pub async fn rollout_holds(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: changes of unended rollouts (a handful)
    let rows = query_c(ctx, r#"select "rollout"."id", "rollout"."name", "rollout"."status", "rollout_change"."kind", "rollout_change"."target_id", "rollout"."starts_at"::text from "rollout_change" inner join "rollout" on "rollout"."id" = "rollout_change"."rollout_id" where "rollout"."status" in ('draft', 'scheduled', 'active', 'paused') order by "rollout"."starts_at" asc"#, &[]).await?;
    // Equal start times across different rollouts leave TS's order open.
    let keys: Vec<(Option<String>, uuid::Uuid)> = rows.iter().map(|r| (r.get(5), r.get(0))).collect();
    if keys.windows(2).any(|w| w[0].0 == w[1].0 && w[0].1 != w[1].1) {
        return Err(Out::Fallback("two rollouts share a start time (TS order is not fixed)".into()));
    }
    let rank = |s: &str| match s {
        "active" => 0,
        "paused" => 1,
        "scheduled" => 2,
        "draft" => 3,
        _ => 9,
    };
    type Hold = (V, String);
    let mut maps: [Vec<(String, Hold)>; 3] = [vec![], vec![], vec![]];
    let mut checkout: Option<Hold> = None;
    for r in &rows {
        let status: String = r.get(2);
        let hold = V::obj().set("id", super::cell(r, 0)).set("name", super::cell(r, 1)).set("status", status.clone()).build();
        let kind: String = r.get(3);
        if kind == "checkout_branding" {
            if checkout.as_ref().is_none_or(|(_, s)| rank(&status) < rank(s)) {
                checkout = Some((hold, status));
            }
            continue;
        }
        let m = &mut maps[match kind.as_str() {
            "theme" => 0,
            "catalog" => 2,
            _ => 1,
        }];
        let Some(target) = r.get::<_, Option<uuid::Uuid>>(4).map(|t| t.to_string()) else { continue };
        match m.iter_mut().find(|(k, _)| *k == target) {
            Some((_, now)) => {
                if rank(&status) < rank(&now.1) {
                    *now = (hold, status);
                }
            }
            None => m.push((target, (hold, status))),
        }
    }
    let obj = |m: &Vec<(String, Hold)>| {
        let mut b = V::obj();
        for (k, (h, _)) in m {
            b = b.set(k, h.clone());
        }
        b.build()
    };
    Ok(V::obj().set("themes", obj(&maps[0])).set("discounts", obj(&maps[1])).set("catalogs", obj(&maps[2])).set("checkout", checkout.map(|c| c.0).unwrap_or(V::Null)).build())
}

/// `purchaseOrders.counts` (`purchaseOrderCounts`).
pub async fn purchase_order_counts(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: grouped by status (a handful of rows)
    let by = query_c(ctx, r#"select "status", count(*)::int8 from "purchase_order" group by "purchase_order"."status""#, &[]).await?;
    let n = |s: &str| by.iter().find(|r| r.get::<_, String>(0) == s).map(|r| r.get::<_, i64>(1)).unwrap_or(0);
    let units: i64 = query_c(ctx, r#"select coalesce(sum(greatest(0, "purchase_order_line"."quantity" - "purchase_order_line"."received" - "purchase_order_line"."rejected")), 0)::int8 from "purchase_order_line" inner join "purchase_order" on "purchase_order"."id" = "purchase_order_line"."purchase_order_id" where "purchase_order"."status" in ('ordered', 'partially_received')"#, &[])
        .await?
        .first()
        .map(|r| r.get(0))
        .unwrap_or(0);
    Ok(V::obj()
        .set("draft", n("draft"))
        .set("open", n("ordered") + n("partially_received"))
        .set("received", n("received"))
        .set("closed", n("closed"))
        .set("cancelled", n("cancelled"))
        .set("incomingUnits", units)
        .build())
}

/// `suppliers.facets` (`supplierFacets`): distinct countries and currencies.
pub async fn supplier_facets(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: distinct values (a handful)
    let c = query_c(ctx, r#"select distinct "country" from "supplier" order by "supplier"."country" asc"#, &[]).await?;
    // rust-api-ok: distinct values (a handful)
    let k = query_c(ctx, r#"select distinct "currency" from "supplier" order by "supplier"."currency" asc"#, &[]).await?;
    let col = |rows: &Vec<tokio_postgres::Row>| V::A(rows.iter().map(|r| super::cell(r, 0)).collect());
    Ok(V::obj().set("countries", col(&c)).set("currencies", col(&k)).build())
}

/// `suppliers.get` (`getSupplier`): the row and its 20 latest purchase orders.
pub async fn supplier_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let sid = id(&i.uuid("id")?)?;
    let t = &super::tables::SUPPLIER;
    let row = kit::table_one(ctx, t, r#"where "supplier"."id" = $1"#, &[&sid]).await?;
    let V::O(mut f) = row else { return Err(kit::not_found("This supplier was not found")) };
    let orders = kit::rows(ctx, r#"select "id" as "id", "number" as "number", "status" as "status", "currency" as "currency", "created_at" as "createdAt" from "purchase_order" where "purchase_order"."supplier_id" = $1 order by "purchase_order"."number" desc limit 20"#, &[&sid]).await?;
    super::put(&mut f, "orders", V::A(orders));
    Ok(V::O(f))
}

/// `inboundShipments.get` (`getInboundShipment`): the row and its purchase orders with units.
pub async fn inbound_shipment_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let sid = id(&i.uuid("id")?)?;
    let row = kit::table_one(ctx, &super::tables::INBOUND_SHIPMENT, r#"where "inbound_shipment"."id" = $1"#, &[&sid]).await?;
    let V::O(mut f) = row else { return Err(kit::not_found("This inbound shipment was not found")) };
    // rust-api-ok: one shipment's purchase orders
    let orders = query_c(ctx, r#"select "id" as "id", "number" as "number", "supplier_name" as "supplierName", "status" as "status", "currency" as "currency", (select coalesce(sum(l."quantity"), 0)::int8 from "purchase_order_line" l where l."purchase_order_id" = "purchase_order"."id") as "units" from "purchase_order" where "purchase_order"."inbound_shipment_id" = $1 order by "purchase_order"."number" asc"#, &[&sid]).await?;
    super::put(&mut f, "orders", V::A(orders.iter().map(kit::obj).collect()));
    Ok(V::O(f))
}

/// `returns.rtoSummary` (`rtoSummary`): RTOs in the window, their value and the rate per shipment.
pub async fn rto_summary(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let days = i.opt_int("sinceDays", 1, 365)?.unwrap_or(30);
    let since = chrono::Utc::now() - chrono::Duration::days(days);
    let sid = ctx.scope.member.store_id;
    let rto = query_c(ctx, r#"select count(*)::int8, coalesce(sum("order"."total_paise"), 0)::int, coalesce(sum("return_request"."courier_cost_paise"), 0)::int, count(*) filter (where "return_request"."courier_cost_paise" is null)::int from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" where ("return_request"."store_id" = $1 and "return_request"."kind" = 'rto' and "return_request"."requested_at" >= $2)"#, &[&sid, &since]).await?;
    let shipped: i64 = query_c(ctx, r#"select count(*)::int8 from "shipment" where ("shipment"."store_id" = $1 and "shipment"."created_at" >= $2)"#, &[&sid, &since]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let open: i64 = query_c(ctx, r#"select count(*)::int8 from "return_request" where ("return_request"."store_id" = $1 and "return_request"."kind" = 'rto' and "return_request"."status" = 'received')"#, &[&sid]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let r = rto.first();
    let count: i64 = r.map(|r| r.get(0)).unwrap_or(0);
    let g = |j: usize| r.map(|r| r.get::<_, i32>(j) as i64).unwrap_or(0);
    let rate = if shipped > 0 { ((count as f64 / shipped as f64) * 1000.0 + 0.5).floor() / 10.0 } else { 0.0 };
    Ok(V::obj()
        .set("sinceDays", days)
        .set("count", count)
        .set("shipments", shipped)
        .set("ratePercent", V::F(rate))
        .set("goodsPaise", g(1))
        .set("courierPaise", g(2))
        .set("missingCost", g(3))
        .set("open", open)
        .build())
}

/// `serials.totals` (`serialTotals`): units by status and units missing from the shelf.
pub async fn serial_totals(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let u = query_c(ctx, r#"select count(*) filter (where "serial_unit"."status" = 'in_stock')::int, count(*) filter (where "serial_unit"."status" = 'sold')::int, min("serial_unit"."sold_at") filter (where "serial_unit"."status" = 'sold'), count(*) filter (where "serial_unit"."status" = 'replaced')::int, count(*) filter (where "serial_unit"."status" = 'replaced' and exists (select 1 from brand_claim b where b.return_request_id = "serial_unit"."return_request_id" and b.status = 'waiting'))::int, count(*) filter (where "serial_unit"."status" = 'returned')::int, count(*) filter (where "serial_unit"."status" = 'written_off')::int from "serial_unit" where "serial_unit"."store_id" = $1"#, &[&sid]).await?;
    // core `trackedSql` without its numbering column (unused by the totals).
    let shelf = query_c(ctx, r#"select coalesce(sum(greatest(0, t.on_hand - t.in_stock)), 0)::int as missing, count(distinct t.product_id)::int as products from (select v.id as variant_id, p.id as product_id, greatest(0, coalesce((select sum(l.on_hand) from inventory_level l where l.variant_id = v.id), 0))::int as on_hand, (select count(*) from serial_unit u where u.variant_id = v.id and u.status = 'in_stock')::int as in_stock from variant v join product p on p.id = v.product_id where v.store_id = $1 and p.track_serials and not p.is_system_test and v.archived_at is null and not exists (select 1 from variant_component c where c.variant_id = v.id) and true) t"#, &[&sid]).await?;
    let r = u.first();
    let g = |j: usize| r.map(|r| r.get::<_, i32>(j) as i64).unwrap_or(0);
    let since = r.map(|r| super::cell(r, 2)).unwrap_or(V::Null);
    let s = shelf.first();
    Ok(V::obj()
        .set("inStock", g(0))
        .set("withCustomers", g(1))
        .set("soldSince", since)
        .set("replaced", g(3))
        .set("waitingForBrand", g(4))
        .set("returned", g(5))
        .set("writtenOff", g(6))
        .set("missing", s.map(|s| s.get::<_, i32>(0) as i64).unwrap_or(0))
        .set("trackedProducts", s.map(|s| s.get::<_, i32>(1) as i64).unwrap_or(0))
        .build())
}

/// `policies.list`: the five policies (page or default title) and the policy settings.
pub async fn policies_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    const TYPES: [(&str, &str); 5] = [
        ("refund-policy", "Refund and returns policy"),
        ("privacy-policy", "Privacy policy"),
        ("terms-of-service", "Terms of service"),
        ("shipping-policy", "Shipping policy"),
        ("contact-information", "Contact information"),
    ];
    let handles: Vec<&str> = TYPES.iter().map(|t| t.0).collect();
    // rust-api-ok: five handles at most
    let rows = query_c(ctx, r#"select "id", "handle", "title", "body", "published_at", "updated_at" from "page" where ("page"."store_id" = $1 and "page"."handle" = any($2))"#, &[&ctx.scope.member.store_id, &handles]).await?;
    let policies = TYPES
        .iter()
        .map(|(ty, title)| {
            let row = rows.iter().find(|r| r.get::<_, String>(1) == *ty);
            V::obj()
                .set("type", *ty)
                .set("title", row.map(|r| super::cell(r, 2)).unwrap_or(V::S(title.to_string())))
                .set("pageId", row.map(|r| super::cell(r, 0)).unwrap_or(V::Null))
                .set("published", row.is_some_and(|r| r.get::<_, Option<chrono::DateTime<chrono::Utc>>>(4).is_some()))
                .set("body", row.map(|r| super::cell(r, 3)).unwrap_or(V::Null))
                .set("updatedAt", row.map(|r| super::cell(r, 5)).unwrap_or(V::Null))
                .build()
        })
        .collect();
    if rows.iter().map(|r| r.get::<_, String>(1)).collect::<std::collections::HashSet<_>>().len() != rows.len() {
        return Err(Out::Fallback("two pages share a policy handle".into()));
    }
    let raw = store_json(ctx, r#""preferences" -> 'policies'"#).await?.filter(|v| !v.is_null()).unwrap_or(json!({}));
    let settings = parse_or(zprog!("policy_settings"), &raw, &json!({})).map_err(hand_back)?;
    Ok(V::obj().set("policies", V::A(policies)).set("settings", V::J(settings)).build())
}

/// `aftercare.summary` (`aftercareSummary`): exchanges/warranty switches and waiting brand claims.
pub async fn aftercare_summary(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let raw = store_json(ctx, r#""returns""#).await?.unwrap_or(Value::Null);
    let policy = parse_or(zprog!("return_policy"), &raw, &json!({})).map_err(hand_back)?;
    let waiting: i64 = query_c(ctx, r#"select count(*)::int8 from "brand_claim" where ("brand_claim"."store_id" = $1 and "brand_claim"."status" = 'waiting')"#, &[&ctx.scope.member.store_id]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    Ok(V::obj()
        .set("exchanges", V::J(policy.get("exchanges").cloned().unwrap_or(Value::Null)))
        .set("warranty", V::J(policy.pointer("/warranty/enabled").cloned().unwrap_or(Value::Null)))
        .set("waitingBrands", waiting)
        .build())
}

/// `customerPrivacy.sendableChannels`: email, plus WhatsApp when its app is installed and on.
pub async fn sendable_channels(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let notif = store_json(ctx, r#""notifications""#).await?.unwrap_or(Value::Null);
    let settings = parse_or(zprog!("notification_settings"), &notif, &json!({})).map_err(hand_back)?;
    let (installed, _) = app_state(ctx, "whatsapp").await?;
    let enabled = settings.get("enabled").and_then(Value::as_array).is_some_and(|xs| xs.iter().any(|x| x.as_str() == Some("whatsapp")));
    let mut out = vec![V::S("email".into())];
    if installed && enabled {
        out.push(V::S("whatsapp".into()));
    }
    Ok(V::A(out))
}

/// `storeCredit.listGiftCards` (`storeCreditGiftCards`): manual INR cards that look like store
/// credit (Shopify import or our own refund notes), oldest first, with what to do with each.
pub async fn store_credit_gift_cards(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let today: String = query_c(ctx, r#"select to_char(now() at time zone coalesce("timezone", 'Asia/Kolkata'), 'YYYY-MM-DD') from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .first()
        .map(|x| x.get(0))
        .ok_or_else(|| Out::Fallback("no store row".into()))?;
    // rust-api-ok: manual store-credit cards (a migration list)
    let rows = query_c(ctx, r#"select "gift_card"."id", "gift_card"."last_characters", "gift_card"."balance_paise", "gift_card"."initial_value_paise", "gift_card"."expires_on"::text, "gift_card"."note", "gift_card"."created_by", "gift_card"."customer_id", "customer"."name", "customer"."email", "gift_card"."recipient_email", "gift_card"."recipient_name" from "gift_card" left join "customer" on "customer"."id" = "gift_card"."customer_id" where ("gift_card"."source" = 'manual' and "gift_card"."disabled_at" is null and "gift_card"."balance_paise" > 0 and "gift_card"."currency" = 'INR' and ("gift_card"."created_by" = 'Shopify import' or "gift_card"."note" ilike 'Store credit refund for order #%' or "gift_card"."note" ilike 'Store credit for return %')) order by "gift_card"."created_at" asc, "gift_card"."id" asc"#, &[]).await?;
    let looks = regex::Regex::new("(?i)store credit|refund").map_err(|_| Out::Fallback("regex".into()))?;
    Ok(V::A(
        rows.iter()
            .map(|r| {
                let created_by: Option<String> = r.get(6);
                let origin = if created_by.as_deref() == Some("Shopify import") { "shopify" } else { "refund" };
                let note: Option<String> = r.get(5);
                let expires: Option<String> = r.get(4);
                let expired = expires.as_deref().is_some_and(|e| !e.is_empty() && e < today.as_str());
                let cust: Option<uuid::Uuid> = r.get(7);
                let email: Option<String> = r.get::<_, Option<String>>(9).or(r.get(10));
                let name: Option<String> = r.get::<_, Option<String>>(8).or(r.get(11));
                let suggested = !expired && (origin == "refund" || note.as_deref().is_some_and(|n| !n.is_empty() && looks.is_match(n)));
                let problem = if expired {
                    V::S("expired".into())
                } else if cust.is_none() && email.is_none() {
                    V::S("no_customer".into())
                } else {
                    V::Null
                };
                V::obj()
                    .set("id", super::cell(r, 0))
                    .set("lastCharacters", super::cell(r, 1))
                    .set("balancePaise", super::cell(r, 2))
                    .set("initialValuePaise", super::cell(r, 3))
                    .set("expiresOn", super::cell(r, 4))
                    .set("note", super::cell(r, 5))
                    .set("origin", origin)
                    .set("suggested", suggested)
                    .set("customerId", super::cell(r, 7))
                    .set("customerName", name.map(V::S).unwrap_or(V::Null))
                    .set("email", email.map(V::S).unwrap_or(V::Null))
                    .set("problem", problem)
                    .build()
            })
            .collect(),
    ))
}

/// `gstInvoices.periods.list`: the periods of one GST number (picked, default, or none).
pub async fn gst_periods(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    // z.uuid().nullable().optional(): missing = the default number, null = no number.
    let picked: Option<Option<uuid::Uuid>> = match i.raw().get("gstRegistrationId") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(_)) => Some(Some(id(&i.uuid("gstRegistrationId")?)?)),
        Some(_) => return Err(super::bad_input("gstRegistrationId")),
    };
    if !app_state(ctx, "gst-invoices").await?.0 {
        return Err(Out::Err(crate::rpc::RpcError::new("PRECONDITION_FAILED", 412, "Install the GST invoices app first")));
    }
    let gst: Option<uuid::Uuid> = match picked {
        Some(None) => None,
        Some(Some(p)) => match query_opt_c(ctx, r#"select "id" from "gst_registration" where "gst_registration"."id" = $1"#, &[&p]).await? {
            Some(r) => Some(r.get(0)),
            None => return Err(kit::not_found("GST number not found")),
        },
        // rust-api-ok: the default number (one row)
        None => query_c(ctx, r#"select "id" from "gst_registration" where "gst_registration"."is_default" = true"#, &[]).await?.first().map(|r| r.get(0)),
    };
    let t = &super::tables::INVOICE_PERIOD;
    let sid = ctx.scope.member.store_id;
    // rust-api-ok: one GST number's periods (months)
    let rows = match gst {
        Some(g) => kit::table_rows(ctx, t, r#"where ("invoice_period"."store_id" = $1 and "invoice_period"."gst_registration_id" = $2) order by "invoice_period"."period""#, &[&sid, &g]).await?,
        None => kit::table_rows(ctx, t, r#"where ("invoice_period"."store_id" = $1 and "invoice_period"."gst_registration_id" is null) order by "invoice_period"."period""#, &[&sid]).await?,
    };
    Ok(V::A(rows))
}

/// `search.boosts.get`: boost rules and pinned products grouped by term.
pub async fn search_boosts(ctx: &Ctx<'_>, _i: In) -> R<V> {
    if !app_state(ctx, "search").await?.0 {
        return Err(Out::Err(crate::rpc::RpcError::new("PRECONDITION_FAILED", 412, "Install the Search & discovery app first")));
    }
    // rust-api-ok: the store's boost rules (settings-sized)
    let rules = kit::rows(ctx, r#"select "field" as "field", "value" as "value", "action" as "action" from "search_boost" order by "search_boost"."created_at" asc, "search_boost"."id" asc"#, &[]).await?;
    // rust-api-ok: the store's pins (settings-sized)
    let pins = query_c(ctx, r#"select "search_pin"."term", "product"."id", "product"."title", "product"."handle", "product"."status", "search_pin"."term" || ' ' || "search_pin"."position"::text from "search_pin" inner join "product" on "product"."id" = "search_pin"."product_id" order by "search_pin"."term" asc, "search_pin"."position" asc"#, &[]).await?;
    tie_or(&pins, "pins")?;
    let mut groups: Vec<(String, Vec<V>)> = Vec::new();
    for r in &pins {
        let term: String = r.get(0);
        let p = V::obj().set("id", super::cell(r, 1)).set("title", super::cell(r, 2)).set("handle", super::cell(r, 3)).set("status", super::cell(r, 4)).build();
        match groups.iter_mut().find(|(t, _)| *t == term) {
            Some((_, ps)) => ps.push(p),
            None => groups.push((term, vec![p])),
        }
    }
    let pins = V::A(groups.into_iter().map(|(t, ps)| V::obj().set("term", t).set("products", V::A(ps)).build()).collect());
    Ok(V::obj().set("rules", V::A(rules)).set("pins", pins).build())
}

/// `transfers.get` (`getTransfer`): the transfer and its lines with product details; null when
/// there is no such transfer.
pub async fn transfer_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let tid = id(&i.uuid("id")?)?;
    let t = kit::table_one(ctx, &super::tables::TRANSFER, r#"where "transfer"."id" = $1"#, &[&tid]).await?;
    let V::O(mut f) = t else { return Ok(V::Null) };
    let lt = &super::tables::TRANSFER_LINE;
    let cols: Vec<&str> = lt.cols.iter().map(|(_, c)| *c).collect();
    // rust-api-ok: one transfer's lines, with lineDetails' columns joined in
    let lines = query_c(
        ctx,
        &format!(
            // rust-api-ok: generated columns + fixed fragments; bounded rows (one transfer / the store's workflows)
            r#"select {}, "product"."title", "variant"."title", "variant"."sku", (select m.url from "product_media" pm inner join "media" m on m.id = pm.media_id where pm.product_id = "product"."id" and pm.position = 0 limit 1), (select count(*) from "product_media" pm where pm.product_id = "product"."id" and pm.position = 0)::int, "variant"."id" is not null from "transfer_line" left join "variant" on "variant"."id" = "transfer_line"."variant_id" left join "product" on "product"."id" = "variant"."product_id" where "transfer_line"."transfer_id" = $1 order by "transfer_line"."id" asc"#,
            cols.join(", ")
        ),
        &[&tid],
    )
    .await?;
    let k = cols.len();
    let mut out = Vec::with_capacity(lines.len());
    for r in &lines {
        // Two cover pictures at position 0: TS's Map keeps the last one read, in no set order.
        if r.get::<_, i32>(k + 4) > 1 {
            return Err(Out::Fallback("product has two position-0 pictures".into()));
        }
        let found: bool = r.get(k + 5);
        let mut lf = lt.fields(r);
        super::put(&mut lf, "productTitle", if found { super::cell(r, k) } else { V::S(String::new()) });
        super::put(&mut lf, "variantTitle", if found { super::cell(r, k + 1) } else { V::S(String::new()) });
        super::put(&mut lf, "sku", super::cell(r, k + 2));
        super::put(&mut lf, "imageUrl", super::cell(r, k + 3));
        out.push(V::O(lf));
    }
    super::put(&mut f, "lines", V::A(out));
    Ok(V::O(f))
}

/// `automations.list` (`listWorkflows`): summaries, newest change first. Its times are ISO
/// strings (`toISOString`), not dates, so the wire meta has none.
pub async fn automations_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let origin = i.opt_enum("origin", &["automations", "growth"])?;
    let status = i.opt_enum("status", &["on", "off"])?;
    let q = i.opt_str("query", 0, 100)?.filter(|q| !q.is_empty());
    let mut s = super::order_where::Sql::default();
    let mut w = vec![format!(r#""automation_workflow"."store_id" = {}"#, s.p(ctx.scope.member.store_id))];
    if let Some(o) = origin {
        w.push(format!(r#""automation_workflow"."origin" = {}"#, s.p(o)));
    }
    if let Some(st) = status {
        w.push(format!(r#""automation_workflow"."status" = {}"#, s.p(st)));
    }
    if let Some(q) = q {
        w.push(format!(r#""automation_workflow"."name" ilike {}"#, s.p(format!("%{q}%"))));
    }
    let since = chrono::Utc::now() - chrono::Duration::days(30);
    let sp = s.p(since);
    let refs = s.refs();
    // rust-api-ok: fixed fragments; the store's workflows (settings-sized)
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: generated columns + fixed fragments; bounded rows (one transfer / the store's workflows)
            r#"select w."id" as "id", w."name" as "name", w."description" as "description", w."status" as "status", w."origin" as "origin", w."template_id" as "templateId", w."trigger_type" as "triggerType", w."draft_definition" is not null as "hasDraft", (select v."number" from "automation_version" v where v."id" = w."published_version_id") as "publishedVersion", w."problem" as "problem", (select count(*) filter (where r."started_at" >= {sp})::int from "automation_run" r where r."workflow_id" = w."id") as "runsLast30Days", (select count(*) filter (where r."started_at" >= {sp} and r."status" = 'failed')::int from "automation_run" r where r."workflow_id" = w."id") as "errorRuns30d", to_char((select max(r."started_at") from "automation_run" r where r."workflow_id" = w."id") at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "lastRunAt", to_char(w."updated_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "updatedAt", w."updated_at"::text from "automation_workflow" w where {} order by w."updated_at" desc"#,
            w.join(" and ").replace("\"automation_workflow\".", "w.")
        ),
        &refs,
    )
    .await?;
    tie_or(&rows, "workflows")?;
    Ok(V::A(rows.iter().map(|r| strip_last(kit::obj(r))).collect()))
}

const METAFIELD_OWNERS: &[&str] = &["product", "variant", "collection", "customer", "order", "page", "article", "shop"];

/// `assertOwnerAccess(scope, ownerType, 'read')`: the owner's read grant, or Custom data's.
pub(super) fn metafield_read_access(ctx: &Ctx<'_>, owner: &str) -> R<()> {
    let needed = match owner {
        "product" | "variant" | "collection" => "products.read",
        "customer" => "customers.read",
        "order" => "orders.read",
        "page" => "online_store.read",
        "article" => "content.read",
        _ => "settings.read",
    };
    if ctx.scope.can(needed) || ctx.scope.can("content.manage_types") {
        return Ok(());
    }
    Err(Out::Err(crate::rpc::RpcError::forbidden(format!("Your role does not allow {needed}"))))
}

/// `listMetafieldDefinitions`: one owner type's definitions with their value counts.
pub(super) async fn metafield_definition_rows(ctx: &Ctx<'_>, owner: &str) -> R<Vec<V>> {
    // rust-api-ok: one owner type's definitions (settings-sized)
    let rows = query_c(ctx, r#"select "id" as "id", "owner_type" as "ownerType", "namespace" as "namespace", "key" as "key", "name" as "name", "description" as "description", "type" as "type", "list" as "list", "validations" as "validations", "storefront_access" as "storefrontAccess", "filterable" as "filterable", "position" as "position", (select count(*)::int from metafield v where v.definition_id = "metafield_definition"."id") as "values", "position"::text || ' ' || "created_at"::text from "metafield_definition" where "metafield_definition"."owner_type"::text = $1 order by "metafield_definition"."position" asc, "metafield_definition"."created_at" asc"#, &[&owner]).await?;
    tie_or(&rows, "definitions")?;
    Ok(rows.iter().map(|r| strip_last(kit::obj(r))).collect())
}

/// `metaobjects.metafieldDefinitions` (`canAny` of the owners' read grants).
pub async fn metafield_definitions(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let owner = i.opt_enum("ownerType", METAFIELD_OWNERS)?.ok_or_else(|| super::bad_input("ownerType"))?;
    metafield_read_access(ctx, &owner)?;
    Ok(V::A(metafield_definition_rows(ctx, &owner).await?))
}

/// `metaobjects.metafields` (`getMetafields`): the definitions and one record's values by
/// definition id (the shop's are the store's own).
pub async fn metafields(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let owner = i.opt_enum("ownerType", METAFIELD_OWNERS)?.ok_or_else(|| super::bad_input("ownerType"))?;
    let given = i.opt_uuid("ownerId")?;
    if owner != "shop" && given.is_none() {
        return Err(super::bad_input("ownerId"));
    }
    metafield_read_access(ctx, &owner)?;
    let owner_id = if owner == "shop" {
        ctx.scope.member.store_id
    } else {
        uuid::Uuid::parse_str(given.as_deref().unwrap_or_default()).map_err(|_| super::bad_input("ownerId"))?
    };
    let definitions = metafield_definition_rows(ctx, &owner).await?;
    // rust-api-ok: one record's values (one per definition)
    let rows = query_c(ctx, r#"select "metafield"."definition_id"::text, "metafield"."value" from "metafield" where ("metafield"."owner_type"::text = $1 and "metafield"."owner_id" = $2)"#, &[&owner, &owner_id]).await?;
    let mut values: Vec<(String, V)> = Vec::new();
    for r in &rows {
        super::put(&mut values, &r.get::<_, String>(0), super::cell(r, 1));
    }
    Ok(V::obj().set("definitions", V::A(definitions)).set("values", V::O(values)).build())
}

/// `z.iso.date()`: a real calendar day written YYYY-MM-DD.
fn opt_iso_date(i: &In, k: &str) -> R<Option<String>> {
    match i.raw().get(k) {
        None => Ok(None),
        Some(Value::String(s)) if s.len() == 10 && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok() && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-' => Ok(Some(s.clone())),
        _ => Err(super::bad_input(k)),
    }
}

/// `giftCards.list` (`listGiftCards`): a page of cards under the filters, the total, and the
/// outstanding balance of active cards.
pub async fn gift_cards_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let q = i.opt_str("q", 0, 200)?.filter(|q| !q.is_empty());
    let state = i.opt_enum("state", &["active", "disabled", "expired", "empty"])?;
    let source = i.opt_arr("source", 0, 2, super::input::enum_item(&["manual", "purchase"]))?;
    let min = i.opt_int("minBalancePaise", 0, 9_007_199_254_740_991)?;
    let max = i.opt_int("maxBalancePaise", 0, 9_007_199_254_740_991)?;
    let ef = opt_iso_date(&i, "expiresFrom")?;
    let et = opt_iso_date(&i, "expiresTo")?;
    let cf = i.opt_iso("createdFrom")?;
    let ct = i.opt_iso("createdTo")?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(50);
    if min.is_some_and(|x| x > i32::MAX as i64) || max.is_some_and(|x| x > i32::MAX as i64) {
        return Err(Out::Fallback("balance bound past int4".into()));
    }
    let today: String = query_c(ctx, r#"select to_char(now() at time zone coalesce("timezone", 'Asia/Kolkata'), 'YYYY-MM-DD') from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .first()
        .map(|x| x.get(0))
        .ok_or_else(|| Out::Fallback("no store row".into()))?;
    let parse_dt = |s: &str| chrono::DateTime::parse_from_rfc3339(s).map(|d| d.with_timezone(&chrono::Utc)).map_err(|_| Out::Fallback("date TS reads differently".into()));
    let mut s = super::order_where::Sql::default();
    let state_sql = |s: &mut super::order_where::Sql, st: &str| -> String {
        let mut live = || format!(r#"("gift_card"."expires_on" is null or "gift_card"."expires_on" >= ({}::text)::date)"#, s.p(today.clone()));
        match st {
            "disabled" => r#""gift_card"."disabled_at" is not null"#.to_string(),
            "expired" => {
                drop(live);
                format!(r#""gift_card"."disabled_at" is null and "gift_card"."expires_on" < ({}::text)::date"#, s.p(today.clone()))
            }
            "empty" => format!(r#""gift_card"."disabled_at" is null and {} and "gift_card"."balance_paise" = 0"#, live()),
            _ => format!(r#""gift_card"."disabled_at" is null and {} and "gift_card"."balance_paise" > 0"#, live()),
        }
    };
    let mut w: Vec<String> = Vec::new();
    if let Some(st) = &state {
        w.push(state_sql(&mut s, st));
    }
    if let Some(xs) = source.filter(|x| !x.is_empty()) {
        w.push(format!(r#""gift_card"."source" = any({})"#, s.p(xs)));
    }
    if let Some(x) = min {
        w.push(format!(r#""gift_card"."balance_paise" >= {}"#, s.p(x as i32)));
    }
    if let Some(x) = max {
        w.push(format!(r#""gift_card"."balance_paise" <= {}"#, s.p(x as i32)));
    }
    if let Some(d) = ef {
        w.push(format!(r#""gift_card"."expires_on" >= ({}::text)::date"#, s.p(d)));
    }
    if let Some(d) = et {
        w.push(format!(r#""gift_card"."expires_on" <= ({}::text)::date"#, s.p(d)));
    }
    if let Some(d) = cf {
        w.push(format!(r#""gift_card"."created_at" >= {}"#, s.p(parse_dt(&d)?)));
    }
    if let Some(d) = ct {
        w.push(format!(r#""gift_card"."created_at" < {}"#, s.p(parse_dt(&d)?)));
    }
    if let Some(q) = q {
        let code: String = q.to_uppercase().chars().filter(|c| c.is_ascii_uppercase() || c.is_ascii_digit()).collect();
        let tail: String = code.chars().skip(code.chars().count().saturating_sub(4)).collect();
        let last = if tail.is_empty() { q.clone() } else { tail };
        let a = s.p(format!("%{last}%"));
        let like = format!("%{q}%");
        let (b, c, d, e) = (s.p(like.clone()), s.p(like.clone()), s.p(like.clone()), s.p(like));
        w.push(format!(r#"("gift_card"."last_characters" ilike {a} or "gift_card"."recipient_email" ilike {b} or "gift_card"."recipient_name" ilike {c} or "customer"."email" ilike {d} or "customer"."name" ilike {e})"#));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let n = s.refs().len();
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    let refs = s.refs();
    // rust-api-ok: fixed fragments with placeholders; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"select "gift_card"."id" as "id", "gift_card"."last_characters" as "lastCharacters", "gift_card"."initial_value_paise" as "initialValuePaise", "gift_card"."balance_paise" as "balancePaise", "gift_card"."expires_on"::text as "expiresOn", "gift_card"."disabled_at" as "disabledAt", "gift_card"."source" as "source", "gift_card"."recipient_email" as "recipientEmail", "gift_card"."recipient_name" as "recipientName", "gift_card"."created_at" as "createdAt", "gift_card"."customer_id" as "customerId", "customer"."name" as "customerName", "customer"."email" as "customerEmail", "gift_card"."order_id" as "orderId", "order"."number" as "orderNumber", "gift_card"."created_at"::text from "gift_card" left join "customer" on "customer"."id" = "gift_card"."customer_id" left join "order" on "order"."id" = "gift_card"."order_id"{wh} order by "gift_card"."created_at" desc limit {lim} offset {off}"#), &refs).await?;
    tie_or(&rows, "gift cards")?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total: i32 = query_c(ctx, &format!(r#"select count(*)::int from "gift_card" left join "customer" on "customer"."id" = "gift_card"."customer_id"{wh}"#), &refs[..n]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let mut s2 = super::order_where::Sql::default();
    let act = state_sql(&mut s2, "active");
    let r2 = s2.refs();
    // rust-api-ok: one aggregate row
    let totals = query_c(ctx, &format!(r#"select coalesce(sum("gift_card"."balance_paise"), 0)::int, count(*)::int from "gift_card" where {act}"#), &r2).await?;
    let items = rows
        .iter()
        .map(|r| {
            let disabled = r.get::<_, Option<chrono::DateTime<chrono::Utc>>>(5).is_some();
            let expires: Option<String> = r.get(4);
            let balance: i32 = r.get(3);
            let st = if disabled {
                "disabled"
            } else if expires.as_deref().is_some_and(|e| e < today.as_str()) {
                "expired"
            } else if balance <= 0 {
                "empty"
            } else {
                "active"
            };
            let mut v = strip_last(kit::obj(r));
            if let V::O(f) = &mut v {
                super::put(f, "state", st);
            }
            v
        })
        .collect();
    let t = totals.first();
    Ok(V::obj()
        .set("today", today.clone())
        .set("total", total as i64)
        .set("outstandingPaise", t.map(|r| r.get::<_, i32>(0) as i64).unwrap_or(0))
        .set("activeCount", t.map(|r| r.get::<_, i32>(1) as i64).unwrap_or(0))
        .set("rows", V::A(items))
        .build())
}

/// `normaliseAccent`: `#rgb` / `#rrggbb` (the `#` optional), lowercased to `#rrggbb`.
fn normalise_accent(v: Option<String>) -> V {
    let Some(raw) = v else { return V::Null };
    let t = super::input::js_trim(&raw);
    let d = t.strip_prefix('#').unwrap_or(t);
    if !(d.len() == 3 || d.len() == 6) || !d.chars().all(|c| c.is_ascii_hexdigit()) {
        return V::Null;
    }
    let d = d.to_ascii_lowercase();
    let six: String = if d.len() == 3 { d.chars().flat_map(|c| [c, c]).collect() } else { d };
    V::S(format!("#{six}"))
}

/// `appearance.get` (`present`): this member's admin accent, the store default, the one shown.
pub async fn appearance(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let m = &ctx.scope.member;
    let s: Option<String> = query_c(ctx, r#"select "admin_accent" from "store" where "store"."id" = $1"#, &[&m.store_id]).await?.first().and_then(|r| r.get(0));
    let mine: Option<String> = query_c(ctx, r#"select "admin_accent" from "store_member" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#, &[&m.store_id, &m.user_id]).await?.first().and_then(|r| r.get(0));
    let mine = normalise_accent(mine);
    let store_default = normalise_accent(s);
    let effective = if matches!(mine, V::Null) { store_default.clone() } else { mine.clone() };
    Ok(V::obj()
        .set("mine", mine)
        .set("storeDefault", store_default)
        .set("effective", effective)
        .set("storeId", m.store_id.to_string())
        .set("organizationId", m.organization_id.clone())
        .set("canSetStoreDefault", ctx.scope.is_owner)
        .build())
}

fn iso_param(s: &mut super::order_where::Sql, d: &str) -> R<String> {
    let t = chrono::DateTime::parse_from_rfc3339(d).map_err(|_| Out::Fallback("date TS reads differently".into()))?;
    Ok(s.p(t.with_timezone(&chrono::Utc)))
}

/// `transfers.list` (`listTransfers`): a page of transfers, newest number first, with units.
pub async fn transfers_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let status = i.opt_enum("status", &["all", "draft", "in_transit", "received"])?;
    let search = i.opt_str("search", 0, 200)?.filter(|x| !x.is_empty());
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let statuses = i.opt_arr("statuses", 0, 3, super::input::enum_item(&["draft", "in_transit", "received"]))?;
    let from_ids = i.opt_arr("fromLocationIds", 0, 50, super::input::uuid_item)?;
    let to_ids = i.opt_arr("toLocationIds", 0, 50, super::input::uuid_item)?;
    let cf = i.opt_iso("createdFrom")?;
    let ct = i.opt_iso("createdTo")?;
    let rf = i.opt_iso("receivedFrom")?;
    let rt = i.opt_iso("receivedTo")?;
    let mut s = super::order_where::Sql::default();
    let mut w: Vec<String> = Vec::new();
    if let Some(st) = status.filter(|x| x != "all") {
        w.push(format!(r#""transfer"."status"::text = {}"#, s.p(st)));
    }
    if let Some(t) = search {
        let num = t.strip_prefix('#').unwrap_or(&t);
        let num = num.strip_prefix('T').or_else(|| num.strip_prefix('t')).unwrap_or(num).to_string();
        let like = format!("%{t}%");
        let (a, b, c) = (s.p(like.clone()), s.p(like), s.p(num));
        w.push(format!(r#"("from_location"."name" ilike {a} or "to_location"."name" ilike {b} or "transfer"."number"::text = {c})"#));
    }
    if let Some(xs) = statuses.filter(|x| !x.is_empty()) {
        w.push(format!(r#""transfer"."status"::text = any({})"#, s.p(xs)));
    }
    let uuids = |xs: Vec<String>| xs.iter().filter_map(|x| uuid::Uuid::parse_str(x).ok()).collect::<Vec<_>>();
    if let Some(xs) = from_ids.filter(|x| !x.is_empty()) {
        w.push(format!(r#""transfer"."from_location_id" = any({})"#, s.p(uuids(xs))));
    }
    if let Some(xs) = to_ids.filter(|x| !x.is_empty()) {
        w.push(format!(r#""transfer"."to_location_id" = any({})"#, s.p(uuids(xs))));
    }
    for (v, col, op) in [(cf, "created_at", ">="), (ct, "created_at", "<"), (rf, "received_at", ">="), (rt, "received_at", "<")] {
        if let Some(d) = v {
            let p = iso_param(&mut s, &d)?;
            w.push(format!(r#""transfer"."{col}" {op} {p}"#));
        }
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let n = s.params.len();
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    let refs = s.refs();
    let joins = r#" from "transfer" inner join "location" "from_location" on "from_location"."id" = "transfer"."from_location_id" inner join "location" "to_location" on "to_location"."id" = "transfer"."to_location_id""#;
    // rust-api-ok: fixed fragments with placeholders; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"select "transfer"."id" as "id", "transfer"."number" as "number", "transfer"."status"::text as "status", "from_location"."name" as "fromName", "to_location"."name" as "toName", "transfer"."created_at" as "createdAt", "transfer"."shipped_at" as "shippedAt", "transfer"."received_at" as "receivedAt", (select coalesce(sum("transfer_line"."quantity"), 0)::int8 from "transfer_line" where "transfer_line"."transfer_id" = "transfer"."id") as "units"{joins}{wh} order by "transfer"."number" desc limit {lim} offset {off}"#), &refs).await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total: i64 = query_c(ctx, &format!(r#"select count(*){joins}{wh}"#), &refs[..n]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    Ok(V::obj().set("rows", V::A(rows.iter().map(kit::obj).collect())).set("total", total).build())
}

/// `suppliers.list` (`listSuppliers`): a page of suppliers A–Z with their purchase order counts.
pub async fn suppliers_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let search = i.opt_str("search", 0, 200)?.filter(|x| !x.is_empty());
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let countries = i.opt_arr("countries", 0, 50, super::input::str_item(0, 2))?;
    let currencies = i.opt_arr("currencies", 0, 50, super::input::str_item(0, 3))?;
    let has_gstin = i.opt_bool("hasGstin")?;
    let has_orders = i.opt_bool("hasOrders")?;
    let mut s = super::order_where::Sql::default();
    let mut w: Vec<String> = Vec::new();
    if let Some(t) = search {
        let like = format!("%{t}%");
        let (a, b, c) = (s.p(like.clone()), s.p(like.clone()), s.p(like));
        w.push(format!(r#"("supplier"."name" ilike {a} or "supplier"."gstin" ilike {b} or "supplier"."email" ilike {c})"#));
    }
    if let Some(xs) = countries.filter(|x| !x.is_empty()) {
        w.push(format!(r#""supplier"."country" = any({})"#, s.p(xs)));
    }
    if let Some(xs) = currencies.filter(|x| !x.is_empty()) {
        w.push(format!(r#""supplier"."currency" = any({})"#, s.p(xs)));
    }
    let gst = r#"coalesce("supplier"."gstin", '') <> ''"#;
    match has_gstin {
        Some(true) => w.push(gst.to_string()),
        Some(false) => w.push(format!("not {gst}")),
        None => {}
    }
    let ords = r#"exists (select 1 from "purchase_order" po where po.supplier_id = "supplier"."id")"#;
    match has_orders {
        Some(true) => w.push(ords.to_string()),
        Some(false) => w.push(format!("not {ords}")),
        None => {}
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let n = s.params.len();
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    let refs = s.refs();
    // rust-api-ok: fixed fragments with placeholders; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"select "supplier"."id" as "id", "supplier"."name" as "name", "supplier"."country" as "country", "supplier"."currency" as "currency", "supplier"."gstin" as "gstin", "supplier"."email" as "email", "supplier"."phone" as "phone", "supplier"."payment_terms" as "paymentTerms", "supplier"."address" as "address", (select count(*)::int8 from "purchase_order" where "purchase_order"."supplier_id" = "supplier"."id") as "orders" from "supplier"{wh} order by "supplier"."name" asc, "supplier"."id" asc limit {lim} offset {off}"#), &refs).await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total: i64 = query_c(ctx, &format!(r#"select count(*) from "supplier"{wh}"#), &refs[..n]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    Ok(V::obj().set("rows", V::A(rows.iter().map(kit::obj).collect())).set("total", total).build())
}

/// `inboundShipments.list` (`listInboundShipments`): a page of shipments, newest number first,
/// with their purchase order and charge counts.
pub async fn inbound_shipments_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    const ST: &[&str] = &["planned", "in_transit", "at_port", "cleared", "delivered", "cancelled"];
    i.object(false)?;
    let status = i.opt_enum("status", &["all", "planned", "in_transit", "at_port", "cleared", "delivered", "cancelled"])?;
    let search = i.opt_str("search", 0, 200)?.filter(|x| !x.is_empty());
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let statuses = i.opt_arr("statuses", 0, ST.len(), super::input::enum_item(ST))?;
    let ef = i.opt_iso("expectedFrom")?;
    let et = i.opt_iso("expectedTo")?;
    let af = i.opt_iso("arrivedFrom")?;
    let at = i.opt_iso("arrivedTo")?;
    let boe = i.opt_bool("hasBillOfEntry")?;
    let mut s = super::order_where::Sql::default();
    let mut w: Vec<String> = Vec::new();
    if let Some(st) = status.filter(|x| x != "all") {
        w.push(format!(r#""inbound_shipment"."status"::text = {}"#, s.p(st)));
    }
    if let Some(xs) = statuses.filter(|x| !x.is_empty()) {
        w.push(format!(r#""inbound_shipment"."status"::text = any({})"#, s.p(xs)));
    }
    let day = r#"("inbound_shipment"."expected_at"::timestamp at time zone 'Asia/Kolkata')"#;
    if let Some(d) = ef {
        w.push(format!(r#"{day} >= ({}::text)::timestamptz"#, s.p(d)));
    }
    if let Some(d) = et {
        w.push(format!(r#"{day} < ({}::text)::timestamptz"#, s.p(d)));
    }
    if let Some(d) = af {
        let p = iso_param(&mut s, &d)?;
        w.push(format!(r#""inbound_shipment"."arrived_at" >= {p}"#));
    }
    if let Some(d) = at {
        let p = iso_param(&mut s, &d)?;
        w.push(format!(r#""inbound_shipment"."arrived_at" < {p}"#));
    }
    let has = r#"coalesce("inbound_shipment"."bill_of_entry_no", '') <> ''"#;
    match boe {
        Some(true) => w.push(has.to_string()),
        Some(false) => w.push(format!("not {has}")),
        None => {}
    }
    if let Some(t) = search {
        let like = format!("%{t}%");
        let (a, b, c) = (s.p(like.clone()), s.p(like.clone()), s.p(like));
        w.push(format!(r#"("inbound_shipment"."reference" ilike {a} or "inbound_shipment"."bill_of_entry_no" ilike {b} or "inbound_shipment"."port" ilike {c})"#));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let n = s.params.len();
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    let refs = s.refs();
    // rust-api-ok: fixed fragments with placeholders; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"select "inbound_shipment"."id" as "id", "inbound_shipment"."number" as "number", "inbound_shipment"."reference" as "reference", "inbound_shipment"."bill_of_entry_no" as "billOfEntryNo", "inbound_shipment"."port" as "port", "inbound_shipment"."status"::text as "status", "inbound_shipment"."arrived_at" as "arrivedAt", "inbound_shipment"."created_at" as "createdAt", (select count(*) from "purchase_order" where "purchase_order"."inbound_shipment_id" = "inbound_shipment"."id") as "orders", (select count(*) from "purchase_charge" where "purchase_charge"."inbound_shipment_id" = "inbound_shipment"."id") as "charges" from "inbound_shipment"{wh} order by "inbound_shipment"."number" desc limit {lim} offset {off}"#), &refs).await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total: i64 = query_c(ctx, &format!(r#"select count(*) from "inbound_shipment"{wh}"#), &refs[..n]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    Ok(V::obj().set("rows", V::A(rows.iter().map(kit::obj).collect())).set("total", total).build())
}

/// `purchaseDocuments.list` (`listPurchaseDocuments`): a purchase order's or inbound
/// shipment's documents, newest first (the first union branch wins, like `z.union`).
pub async fn purchase_documents_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let po = i.opt_uuid("purchaseOrderId").ok().flatten();
    let (col, id) = match po {
        Some(x) => ("purchase_order_id", x),
        None => match i.opt_uuid("inboundShipmentId").ok().flatten() {
            Some(x) => ("inbound_shipment_id", x),
            None => return Err(super::bad_input("purchaseOrderId")),
        },
    };
    let id = uuid::Uuid::parse_str(&id).map_err(|_| super::bad_input(col))?;
    // rust-api-ok: one record's documents (a handful)
    let rows = query_c(ctx, &format!(r#"select "id" as "id", "kind"::text as "kind", "file_name" as "fileName", "mime_type" as "mimeType", "size_bytes" as "sizeBytes", "status"::text as "status", "error" as "error", "applied_at" as "appliedAt", "created_at" as "createdAt", "created_at"::text from "purchase_document" where "purchase_document"."{col}" = $1 order by "purchase_document"."created_at" desc"#), &[&id]).await?;
    tie_or(&rows, "documents")?;
    Ok(V::A(rows.iter().map(|r| strip_last(kit::obj(r))).collect()))
}

/// `storeCredit.get` (`storeCreditOf`): the spendable balance and the newest ledger lines. A
/// customer who ever had a credit with an expiry date hands back (TS works out which lots
/// expired, `openLots`); for everyone else nothing is due and no line has an expiry day.
pub async fn store_credit_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let cid = uuid::Uuid::parse_str(&i.uuid("customerId")?).map_err(|_| super::bad_input("customerId"))?;
    let limit = i.opt_int("limit", 1, 200)?.unwrap_or(50);
    let expiring = query_c(ctx, r#"select 1 from "store_credit_entry" where ("store_credit_entry"."customer_id" = $1 and "store_credit_entry"."expires_at" is not null) limit 1"#, &[&cid]).await?;
    if !expiring.is_empty() {
        return Err(Out::Fallback("store credit with an expiry date (TS works out the lots)".into()));
    }
    let balance: i64 = query_c(ctx, r#"select "balance_paise"::int8 from "store_credit_account" where "store_credit_account"."customer_id" = $1"#, &[&cid]).await?.first().map(|r| r.get::<_, i64>(0).max(0)).unwrap_or(0);
    // rust-api-ok: one customer's newest lines (limit <= 200)
    let rows = query_c(ctx, r#"select "id" as "id", "amount_paise" as "amountPaise", "balance_after_paise" as "balanceAfterPaise", "kind"::text as "kind", "reason" as "reason", "staff_email" as "staffEmail", "order_id" as "orderId", "created_at" as "createdAt" from "store_credit_entry" where "store_credit_entry"."customer_id" = $1 order by "store_credit_entry"."created_at" desc, "store_credit_entry"."id" desc limit $2"#, &[&cid, &limit]).await?;
    let entries = rows
        .iter()
        .map(|r| {
            let mut v = kit::obj(r);
            if let V::O(f) = &mut v {
                f.push(("expiresOn".into(), V::Null));
            }
            v
        })
        .collect();
    Ok(V::obj().set("balancePaise", balance).set("entries", V::A(entries)).build())
}

/// `monthlyExpenses.list`: every live expense version, today (India), what this month carries
/// so far (`expensesForMonth`), and whether amounts are typed before GST (`feeGstClaimable`).
pub async fn monthly_expenses_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: the store's running costs (a few dozen versions at most)
    let rows = query_c(ctx, r#"select "id"::text, "series_id"::text, "name", "category"::text, "amount_paise"::int8, left("starts_on"::text, 7), left("ends_on"::text, 7) from "monthly_expense" where "monthly_expense"."archived_at" is null order by "monthly_expense"."name" asc, "monthly_expense"."starts_on" asc"#, &[]).await?;
    let today: String = query_c(ctx, r#"select to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD')"#, &[]).await?.first().map(|r| r.get(0)).unwrap_or_default();
    let month = today[..7].to_string();
    let day: u32 = today[8..10].parse().unwrap_or(1);
    let (y, m): (i32, u32) = (today[..4].parse().unwrap_or(1970), today[5..7].parse().unwrap_or(1));
    let first_next = if m == 12 { chrono::NaiveDate::from_ymd_opt(y + 1, 1, 1) } else { chrono::NaiveDate::from_ymd_opt(y, m + 1, 1) };
    let total = first_next.and_then(|d| d.pred_opt()).map(|d| chrono::Datelike::day(&d)).unwrap_or(30);
    let mut full: i64 = 0;
    let mut expenses = Vec::new();
    for r in &rows {
        let amount: i64 = r.get(4);
        let starts: String = r.get(5);
        let ends: Option<String> = r.get(6);
        if starts.as_str() <= month.as_str() && ends.as_deref().is_none_or(|e| month.as_str() <= e) {
            full += amount.max(0);
        }
        expenses.push(
            V::obj()
                .set("id", r.get::<_, String>(0))
                .set("seriesId", r.get::<_, String>(1))
                .set("name", r.get::<_, String>(2))
                .set("category", super::cell(r, 3))
                .set("amountPaise", amount)
                .set("startsOn", starts)
                .set("endsOn", ends.map(V::S).unwrap_or(V::Null))
                .build(),
        );
    }
    if full > 9_007_199_254_740_991 / 31 {
        return Err(Out::Fallback("expense total past exact JS maths".into()));
    }
    let counted = day.min(total);
    let counted_paise = if counted >= total { full } else { ((full * counted as i64) as f64 / total as f64 + 0.5).floor() as i64 };
    // rust-api-ok: the store's live GST registrations (one or two)
    let regs = query_c(ctx, r#"select "registration_type"::text from "gst_registration" where ("gst_registration"."store_id" = $1 and "gst_registration"."cancelled_at" is null)"#, &[&ctx.scope.member.store_id]).await?;
    let claimable = if !regs.is_empty() {
        regs.iter().any(|r| r.get::<_, Option<String>>(0).as_deref() == Some("regular"))
    } else {
        query_c(ctx, r#"select "gstin" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.first().and_then(|r| r.get::<_, Option<String>>(0)).is_some_and(|g| !g.is_empty())
    };
    Ok(V::obj()
        .set("expenses", V::A(expenses))
        .set("today", today.clone())
        .set(
            "thisMonth",
            V::obj()
                .set("month", month)
                .set("fullPaise", full)
                .set("countedPaise", counted_paise)
                .set("daysCounted", counted as i64)
                .set("daysInMonth", total as i64)
                .set("inProgress", true)
                .build(),
        )
        .set("gstClaimable", claimable)
        .build())
}

/// `gstInvoices.snapshot`: the printed document's saved snapshot through `DocumentSnapshotSchema`
/// (a snapshot that schema refuses makes TS fail; that hands back).
pub async fn gst_invoice_snapshot(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("id")?).map_err(|_| super::bad_input("id"))?;
    let row = query_opt_c(ctx, r#"select "snapshot" from "invoice" where "invoice"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else { return Err(kit::not_found("Document not found")) };
    let raw: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    match super::zparse::safe_parse(zprog!("document_snapshot"), &raw) {
        Ok(Some(v)) => Ok(V::J(v)),
        Ok(None) => Err(Out::Fallback("snapshot the schema refuses (TS fails)".into())),
        Err(why) => Err(hand_back(why)),
    }
}

/// `gstInvoices.get`: one document with its status, its snapshot, and the order's email.
pub async fn gst_invoice_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("id")?).map_err(|_| super::bad_input("id"))?;
    if !app_state(ctx, "gst-invoices").await?.0 {
        return Err(Out::Err(crate::rpc::RpcError::new("PRECONDITION_FAILED", 412, "Install the GST invoices app first")));
    }
    let row = query_opt_c(ctx, r#"select "invoice"."id" as "id", "invoice"."order_id" as "orderId", "invoice"."kind" as "kind", "invoice"."status" as "status", "invoice"."number" as "number", "invoice"."series_id" as "seriesId", "invoice"."invoice_date" as "invoiceDate", "invoice"."reported_period" as "reportedPeriod", "invoice"."cancel_reason" as "cancelReason", "invoice"."pdf_status" as "pdfStatus", "invoice"."source" as "source", "invoice"."snapshot", (select "order"."email" from "order" where "order"."id" = "invoice"."order_id") from "invoice" where "invoice"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else { return Err(kit::not_found("Document not found")) };
    let raw: Value = row.get::<_, Option<Value>>(11).unwrap_or(Value::Null);
    let snapshot = match super::zparse::safe_parse(zprog!("document_snapshot"), &raw) {
        Ok(Some(v)) => v,
        Ok(None) => return Err(Out::Fallback("snapshot the schema refuses (TS fails)".into())),
        Err(why) => return Err(hand_back(why)),
    };
    let email = row.get::<_, Option<String>>(12).map(|e| super::input::js_trim(&e).to_string()).filter(|e| !e.is_empty());
    let mut f: Vec<(String, V)> = (0..11).map(|c| (row.columns()[c].name().to_string(), super::cell(&row, c))).collect();
    f.push(("snapshot".into(), V::J(snapshot)));
    f.push(("buyerEmail".into(), email.map(V::S).unwrap_or(V::Null)));
    Ok(V::O(f))
}

/// `FileRef`: `themeId` (uuid) and `path` (1–300, no trim); a theme that is gone is NOT_FOUND
/// (`themeKind`); an imported theme (a `theme_import` row) edits its own files.
async fn code_file_ref(ctx: &Ctx<'_>, i: &In) -> R<(uuid::Uuid, String, bool)> {
    i.object(false)?;
    let tid = i.uuid("themeId")?;
    let path = i.opt_raw_str("path", 300)?.filter(|p| !p.is_empty()).ok_or_else(|| super::bad_input("path"))?;
    let id = uuid::Uuid::parse_str(&tid).map_err(|_| super::bad_input("themeId"))?;
    let row = query_opt_c(ctx, r#"select exists (select 1 from "theme_import" where "theme_import"."theme_id" = "theme"."id") from "theme" where "theme"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else {
        return Err(Out::Err(crate::rpc::RpcError::new("NOT_FOUND", 404, format!("No theme {tid}"))));
    };
    Ok((id, path, row.get(0)))
}

/// `themes.code.versions` (`listCodeFileVersions`): an imported theme file's saved versions,
/// newest first. A native theme's template versions hand back.
pub async fn theme_code_versions(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (id, path, imported) = code_file_ref(ctx, &i).await?;
    if !imported {
        // No native theme in the parity copy to prove the template branch against.
        return Err(Out::Fallback("native theme versions (not proven here yet)".into()));
    }
    // rust-api-ok: one file's versions
    let rows = query_c(ctx, r#"select "id" as "id", "reason" as "reason", "created_by" as "createdBy", "created_at" as "createdAt", "created_at"::text from "theme_file_version" where ("theme_file_version"."theme_id" = $1 and "theme_file_version"."path" = $2) order by "theme_file_version"."created_at" desc"#, &[&id, &path]).await?;
    tie_or(&rows, "versions")?;
    Ok(V::A(
        rows.iter()
            .map(|r| {
                let mut v = strip_last(kit::obj(r));
                if let V::O(f) = &mut v {
                    // `{ ...r, batchId: null, reason }`: batchId after createdAt, reason stays in place.
                    f.push(("batchId".into(), V::Null));
                }
                v
            })
            .collect(),
    ))
}

/// `themes.code.version` (`readCodeFileVersion`): one saved version's text. A native theme's
/// version is re-printed JSON in TS (`prettyJson(parseTemplateData(...))`); that hands back.
pub async fn theme_code_version(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    i.uuid("themeId")?;
    i.opt_raw_str("path", 300)?.filter(|p| !p.is_empty()).ok_or_else(|| super::bad_input("path"))?;
    let vid = uuid::Uuid::parse_str(&i.uuid("versionId")?).map_err(|_| super::bad_input("versionId"))?;
    let (id, path, imported) = code_file_ref(ctx, &i).await?;
    if !imported {
        return Err(Out::Fallback("native template version (TS re-prints the JSON)".into()));
    }
    let row = query_opt_c(ctx, r#"select "body" from "theme_file_version" where ("theme_file_version"."id" = $1 and "theme_file_version"."theme_id" = $2 and "theme_file_version"."path" = $3)"#, &[&vid, &id, &path]).await?;
    let Some(row) = row else {
        return Err(Out::Err(crate::rpc::RpcError::new("NOT_FOUND", 404, "That version no longer exists")));
    };
    Ok(V::obj().set("body", super::cell(&row, 0)).build())
}

/// `loyalty.overview` (`loyaltyOverview`): points given and taken back in the last 7/30/90
/// days, customers credited, points on the way, and the newest 25 lines.
pub async fn loyalty_overview(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let days: i64 = match i.raw().get("days") {
        None => 30,
        Some(Value::Number(n)) => match n.as_f64() {
            Some(x) if x == 7.0 || x == 30.0 || x == 90.0 => x as i64,
            _ => return Err(super::bad_input("days")),
        },
        _ => return Err(super::bad_input("days")),
    };
    loyalty_installed(ctx).await?;
    let since = chrono::Utc::now() - chrono::Duration::days(days);
    let row = query_c(ctx, r#"select coalesce(sum("loyalty_entry"."points") filter (where "loyalty_entry"."status" = 'credited' and "loyalty_entry"."points" > 0), 0)::int, coalesce(-sum("loyalty_entry"."points") filter (where "loyalty_entry"."status" = 'credited' and "loyalty_entry"."points" < 0), 0)::int, count(distinct "loyalty_entry"."customer_id") filter (where "loyalty_entry"."status" = 'credited')::int from "loyalty_entry" where "loyalty_entry"."created_at" > $1"#, &[&since]).await?;
    let pending: i32 = query_c(ctx, r#"select coalesce(sum("loyalty_entry"."points"), 0)::int from "loyalty_entry" where "loyalty_entry"."status" = 'pending'"#, &[]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let recent = query_c(ctx, r#"select "loyalty_entry"."id" as "id", "loyalty_entry"."customer_id" as "customerId", "customer"."name" as "customerName", "customer"."email" as "customerEmail", "loyalty_entry"."source" as "source", "loyalty_entry"."status" as "status", "loyalty_entry"."points" as "points", "loyalty_entry"."reason" as "reason", "loyalty_entry"."created_at" as "createdAt" from "loyalty_entry" inner join "customer" on "customer"."id" = "loyalty_entry"."customer_id" order by "loyalty_entry"."created_at" desc, "loyalty_entry"."id" desc limit 25"#, &[]).await?;
    let r = row.first();
    let n = |c: usize| r.map(|r| r.get::<_, i32>(c) as i64).unwrap_or(0);
    Ok(V::obj()
        .set("days", days)
        .set("earnedPoints", n(0))
        .set("takenBackPoints", n(1))
        .set("customers", n(2))
        .set("pendingPoints", pending as i64)
        .set("recent", V::A(recent.iter().map(kit::obj).collect()))
        .build())
}

/// `rollouts.list` (`listRollouts`): every rollout with its changes (`changeView`, labelled by
/// the theme / discount / catalog name), the newest first; `statuses` narrows the list.
pub async fn rollouts_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    const ST: &[&str] = &["draft", "scheduled", "active", "paused", "ended", "archived"];
    i.object(true)?;
    let statuses = i.opt_arr("statuses", 0, ST.len(), super::input::enum_item(ST))?.unwrap_or_default();
    Ok(V::A(rollout_views(ctx, statuses, None).await?))
}

/// `rollouts.get` (`getRollout`): one rollout's view, as the list shows it.
pub async fn rollout_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("id")?;
    let mut views = rollout_views(ctx, Vec::new(), Some(id)).await?;
    match views.pop() {
        Some(v) => Ok(v),
        None => Err(Out::Err(crate::rpc::RpcError::new("NOT_FOUND", 404, "Rollout not found"))),
    }
}

/// `listRollouts` / `getRollout`: the rollouts' views with their changes and labels.
async fn rollout_views(ctx: &Ctx<'_>, statuses: Vec<String>, one: Option<String>) -> R<Vec<V>> {
    let all = statuses.is_empty();
    // rust-api-ok: a store's rollouts (a handful of events and tests)
    let rows = query_c(ctx, r#"select "id", "name", "kind", "status", "starts_at", "ends_at", "end_action", "started_at", "ended_at", "error", "notes", "audience", "ab_outcome", "created_at", "created_at"::text from "rollout" where ($1 or "rollout"."status" = any($2)) and ($3::text is null or "rollout"."id" = $3::text::uuid) order by "rollout"."created_at" desc"#, &[&all, &statuses, &one]).await?;
    tie_or(&rows, "rollouts")?;
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    // rust-api-ok: the listed rollouts' changes (a few each)
    let changes = query_c(ctx, r#"select c."rollout_id", c."id"::text, c."kind", c."target_id"::text, c."value", c."applied_at" is not null, case c."kind" when 'theme' then (select t."name" from "theme" t where t."id" = c."target_id") when 'discount' then (select d."title" from "discount" d where d."id" = c."target_id") when 'catalog' then (select k."name" from "catalog" k where k."id" = c."target_id") end from "rollout_change" c where c."rollout_id" = any($1) order by c."created_at" asc, c."id" asc"#, &[&ids]).await?;
    let out = rows
        .iter()
        .map(|r| {
            let rid: uuid::Uuid = r.get(0);
            let cs: Vec<V> = changes
                .iter()
                .filter(|c| c.get::<_, uuid::Uuid>(0) == rid)
                .map(|c| {
                    let id: String = c.get(1);
                    let kind: String = c.get(2);
                    let target: Option<String> = c.get(3);
                    let value: Option<Value> = c.get(4);
                    let applied: bool = c.get(5);
                    let label = match (&target, c.get::<_, Option<String>>(6)) {
                        (Some(_), Some(l)) => V::S(l),
                        _ => V::Null,
                    };
                    let t = || target.clone().map(V::S).unwrap_or(V::Null);
                    match kind.as_str() {
                        "theme" => V::obj().set("id", id).set("kind", "theme").set("themeId", t()).set("label", label).set("applied", applied).build(),
                        "checkout_branding" => V::obj().set("id", id).set("kind", "checkout_branding").set("branding", V::J(value.unwrap_or(Value::Null))).set("applied", applied).build(),
                        "catalog" => {
                            let v = value.unwrap_or(Value::Null);
                            let status = if v.get("status").and_then(Value::as_str) == Some("draft") { "draft" } else { "active" };
                            let bp = v.get("priceAdjustmentBp").filter(|x| x.is_number()).cloned().unwrap_or(json!(0));
                            let compare = v.get("includeCompareAt") != Some(&Value::Bool(false));
                            V::obj().set("id", id).set("kind", "catalog").set("catalogId", t()).set("status", status).set("priceAdjustmentBp", V::J(bp)).set("includeCompareAt", compare).set("label", label).set("applied", applied).build()
                        }
                        _ => {
                            let status = if value.as_ref().and_then(|v| v.get("status")).and_then(Value::as_str) == Some("disabled") { "disabled" } else { "active" };
                            V::obj().set("id", id).set("kind", "discount").set("discountId", t()).set("status", status).set("label", label).set("applied", applied).build()
                        }
                    }
                })
                .collect();
            V::obj()
                .set("id", rid.to_string())
                .set("name", super::cell(r, 1))
                .set("kind", super::cell(r, 2))
                .set("status", super::cell(r, 3))
                .set("startsAt", super::cell(r, 4))
                .set("endsAt", super::cell(r, 5))
                .set("endAction", super::cell(r, 6))
                .set("startedAt", super::cell(r, 7))
                .set("endedAt", super::cell(r, 8))
                .set("error", super::cell(r, 9))
                .set("notes", super::cell(r, 10))
                .set("audience", super::cell(r, 11))
                .set("abOutcome", super::cell(r, 12))
                .set("changes", V::A(cs))
                .set("createdAt", super::cell(r, 13))
                .build()
        })
        .collect();
    Ok(out)
}

/// Whether `localeCompare` orders these ISO strings like a byte compare: every string has the
/// same non-digit characters at the same places (the first difference is then a digit).
fn same_shape(xs: &[&str]) -> bool {
    let shape = |s: &str| s.chars().map(|c| if c.is_ascii_digit() { '0' } else { c }).collect::<String>();
    xs.windows(2).all(|w| shape(w[0]) == shape(w[1]))
}

/// `marketing.autopilot.get` (`autopilotView`): the saved Autopilot state (`parseAutopilotState`)
/// with waiting proposals soonest first, the rest newest first, each with its draft campaign.
pub async fn autopilot_get(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let prefs = store_json(ctx, r#""preferences""#).await?.unwrap_or(Value::Null);
    let raw = match prefs.get("growthAutopilot") {
        Some(v) if prefs.is_object() && !v.is_null() => v.clone(),
        _ => json!({}),
    };
    let state = parse_or(zprog!("autopilot_state"), &raw, &json!({})).map_err(hand_back)?;
    let proposals: Vec<Value> = state.get("proposals").and_then(Value::as_array).cloned().unwrap_or_default();
    let key = |p: &Value, k: &str| p.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let mut waiting: Vec<Value> = proposals.iter().filter(|p| key(p, "status") == "proposed").cloned().collect();
    let mut done: Vec<Value> = proposals.iter().filter(|p| key(p, "status") != "proposed").cloned().collect();
    let ws: Vec<String> = waiting.iter().map(|p| key(p, "sendAt")).collect();
    let ds: Vec<String> = done.iter().map(|p| key(p, "createdAt")).collect();
    if !same_shape(&ws.iter().map(String::as_str).collect::<Vec<_>>()) || !same_shape(&ds.iter().map(String::as_str).collect::<Vec<_>>()) {
        return Err(Out::Fallback("proposal times in mixed formats (localeCompare order)".into()));
    }
    waiting.sort_by_key(|p| key(p, "sendAt"));
    done.sort_by(|a, b| key(b, "createdAt").cmp(&key(a, "createdAt")));
    let visible: Vec<Value> = waiting.into_iter().chain(done).collect();
    let ids: Vec<uuid::Uuid> = visible.iter().filter_map(|p| p.get("campaignId").and_then(Value::as_str)).filter_map(|s| uuid::Uuid::parse_str(s).ok()).collect();
    let campaigns = if ids.is_empty() {
        vec![]
    } else {
        // rust-api-ok: the proposals' draft campaigns (at most the stored proposal limit)
        query_c(ctx, r#"select "marketing_campaign"."id"::text, "marketing_campaign"."name", "marketing_campaign"."subject", "marketing_campaign"."preview_text", "marketing_campaign"."status"::text, "customer_segment"."name" from "marketing_campaign" left join "customer_segment" on "customer_segment"."id" = "marketing_campaign"."segment_id" where "marketing_campaign"."id" = any($1)"#, &[&ids]).await?
    };
    let out: Vec<V> = visible
        .into_iter()
        .map(|p| {
            let cid = p.get("campaignId").and_then(Value::as_str).map(str::to_string);
            let c = cid.and_then(|id| campaigns.iter().find(|r| r.get::<_, String>(0) == id));
            let campaign = match c {
                Some(r) => V::obj().set("name", super::cell(r, 1)).set("subject", super::cell(r, 2)).set("previewText", super::cell(r, 3)).set("status", super::cell(r, 4)).set("segmentName", super::cell(r, 5)).build(),
                None => V::Null,
            };
            let mut f: Vec<(String, V)> = p.as_object().map(|o| o.iter().map(|(k, v)| (k.clone(), V::J(v.clone()))).collect()).unwrap_or_default();
            f.push(("campaign".into(), campaign));
            V::O(f)
        })
        .collect();
    Ok(V::obj()
        .set("settings", V::J(state.get("settings").cloned().unwrap_or(Value::Null)))
        .set("plannedAt", V::J(state.get("plannedAt").cloned().unwrap_or(Value::Null)))
        .set("proposals", V::A(out))
        .build())
}

const ISO_MS: &str = r#"'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'"#;

/// `activity.feed` (`loadActivityFeed`, canAny orders/inventory/content read): what needs the
/// merchant now, each part only with its own permission, and the newest events of the week.
pub async fn activity_feed(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let sc = ctx.scope;
    let (orders, stock, files, inbox) = (sc.can("orders.read"), sc.can("inventory.read"), sc.can("content.read"), sc.can("inbox.read"));
    let now = chrono::Utc::now();
    let since = now - chrono::Duration::days(7);
    let count = |sql: &'static str| async move {
        R::Ok(query_c(ctx, sql, &[]).await?.first().map(|r| r.get::<_, i32>(0) as i64).unwrap_or(0))
    };
    let month_ago = now - chrono::Duration::days(30);
    let refunds_failed = if orders { query_c(ctx, r#"select count(*)::int from "refund" where ("refund"."status" = 'failed' and "refund"."created_at" >= $1)"#, &[&month_ago]).await?.first().map(|r| r.get::<_, i32>(0) as i64).unwrap_or(0) } else { 0 };
    let refunds_needed = if orders { count(r#"select count(*)::int from "payment" where ("payment"."refund_needed" = true and "payment"."status" = 'captured')"#).await? } else { 0 };
    let returns = if orders { count(r#"select count(*)::int from "return_request" where "return_request"."status" = 'requested'"#).await? } else { 0 };
    let media_failed = if files { count(r#"select count(*)::int from "media" where "media"."status" = 'failed'"#).await? } else { 0 };
    let unread = if inbox { count(r#"select count(*)::int from "inbox_conversation" where ("inbox_conversation"."status" = 'open' and "inbox_conversation"."unread_staff" > 0)"#).await? } else { 0 };
    let stopped = if orders {
        let at = now - chrono::Duration::hours(12);
        let n: i32 = query_c(ctx, r#"select count(*)::int from "notification" where ("notification"."template" = 'emails_stopped_alert' and "notification"."created_at" >= $1)"#, &[&at]).await?.first().map(|r| r.get(0)).unwrap_or(0);
        i64::from(n > 0)
    } else {
        0
    };
    let (out, low) = if stock {
        let threshold: i32 = query_c(ctx, r#"select "low_stock_threshold" from "store" where "store"."id" = $1 limit 1"#, &[&sc.member.store_id]).await?.first().and_then(|r| r.get::<_, Option<i32>>(0)).unwrap_or(5);
        let r = query_c(ctx, r#"select count(*) filter (where "available"."left" <= 0)::int, count(*) filter (where "available"."left" > 0 and "available"."left" <= $1)::int from (select "inventory_level"."variant_id", sum("inventory_level"."on_hand" - "inventory_level"."reserved")::int as "left" from "inventory_level" group by "inventory_level"."variant_id") "available" inner join "variant" on "variant"."id" = "available"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."track_inventory" = true and "product"."status" = 'active' and "product"."is_gift_card" = false and "product"."is_system_test" = false)"#, &[&threshold]).await?;
        let r = r.first();
        (r.map(|r| r.get::<_, i32>(0) as i64).unwrap_or(0), r.map(|r| r.get::<_, i32>(1) as i64).unwrap_or(0))
    } else {
        (0, 0)
    };
    let attention = V::obj()
        .set("refundsFailed", refunds_failed)
        .set("refundsNeeded", refunds_needed)
        .set("returnsRequested", returns)
        .set("mediaFailed", media_failed)
        .set("inboxUnread", unread)
        .set("emailsStopped", stopped)
        .set("outOfStock", out)
        .set("lowStock", low)
        .build();
    let mut events: Vec<(String, V)> = Vec::new();
    if orders {
        // rust-api-ok: the week's newest 25 orders
        let rows = query_c(ctx, &format!(r#"select "order"."id"::text, "order"."number", "order"."total_paise", to_char("order"."placed_at" at time zone 'UTC', {ISO_MS}), "customer"."name" from "order" left join "customer" on "customer"."id" = "order"."customer_id" where ("order"."status" <> 'draft' and "order"."placed_at" >= $1) order by "order"."placed_at" desc limit 25"#), &[&since]).await?;
        for r in &rows {
            let at: String = r.get(3);
            events.push((at.clone(), V::obj().set("kind", "order").set("id", r.get::<_, String>(0)).set("number", super::cell(r, 1)).set("totalPaise", super::cell(r, 2)).set("at", at).set("customerName", super::cell(r, 4)).build()));
        }
        // rust-api-ok: the newest 25 payments to refund
        let rows = query_c(ctx, &format!(r#"select "payment"."id"::text, "payment"."order_id"::text, "order"."number", "payment"."amount_paise", to_char("payment"."created_at" at time zone 'UTC', {ISO_MS}) from "payment" inner join "order" on "order"."id" = "payment"."order_id" where ("payment"."refund_needed" = true and "payment"."status" = 'captured') order by "payment"."created_at" desc limit 25"#), &[]).await?;
        for r in &rows {
            let at: String = r.get(4);
            events.push((at.clone(), V::obj().set("kind", "refund_needed").set("id", r.get::<_, String>(0)).set("orderId", super::cell(r, 1)).set("number", super::cell(r, 2)).set("amountPaise", super::cell(r, 3)).set("at", at).build()));
        }
        // rust-api-ok: the week's newest 25 return requests
        let rows = query_c(ctx, &format!(r#"select "return_request"."id"::text, "return_request"."number", to_char("return_request"."requested_at" at time zone 'UTC', {ISO_MS}) from "return_request" where "return_request"."requested_at" >= $1 order by "return_request"."requested_at" desc limit 25"#), &[&since]).await?;
        for r in &rows {
            let at: String = r.get(2);
            events.push((at.clone(), V::obj().set("kind", "return").set("id", r.get::<_, String>(0)).set("number", super::cell(r, 1)).set("at", at).build()));
        }
    }
    // rust-api-ok: the member's own reports fixed this week (at most 10)
    let rows = query_c(ctx, &format!(r#"select "bug_report"."id"::text, "bug_report"."title", "bug_report"."status", to_char("bug_report"."status_changed_at" at time zone 'UTC', {ISO_MS}) from "bug_report" where ("bug_report"."reporter_user_id" = $1 and "bug_report"."status" in ('fixed', 'live') and "bug_report"."status_changed_at" > $2) order by "bug_report"."status_changed_at" desc limit 10"#), &[&sc.member.user_id, &since]).await?;
    for r in &rows {
        let at: String = r.get(3);
        events.push((at.clone(), V::obj().set("kind", "bug_report").set("id", r.get::<_, String>(0)).set("at", at).set("title", super::cell(r, 1)).set("status", super::cell(r, 2)).build()));
    }
    // `b.at.localeCompare(a.at)`, stable: the strings share one shape, so a byte compare agrees.
    events.sort_by(|a, b| b.0.cmp(&a.0));
    events.truncate(25);
    Ok(V::obj().set("attention", attention).set("events", V::A(events.into_iter().map(|e| e.1).collect())).build())
}

/// `catalogs.list` (`listCatalogs`): every catalog A–Z with its product count, fixed prices and
/// the markets that use it.
pub async fn catalogs_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::A(catalog_summaries(ctx, None).await?))
}

/// `catalogs.get` (`getCatalog`): the summary, its products and collections, fixed prices.
pub async fn catalog_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("id")?;
    let Some(V::O(mut fields)) = catalog_summaries(ctx, Some(id.clone())).await?.pop() else {
        return Err(Out::Err(crate::rpc::RpcError::new("NOT_FOUND", 404, "Catalog not found")));
    };
    // rust-api-ok: one catalog's chosen products
    let ps = query_c(ctx, r#"select "product_id"::text from "catalog_product" where "catalog_product"."catalog_id" = $1::text::uuid order by "catalog_product"."created_at" asc, "catalog_product"."id" asc"#, &[&id]).await?;
    // rust-api-ok: one catalog's chosen collections
    let cs = query_c(ctx, r#"select "collection_id"::text from "catalog_collection" where "catalog_collection"."catalog_id" = $1::text::uuid order by "catalog_collection"."created_at" asc, "catalog_collection"."id" asc"#, &[&id]).await?;
    // rust-api-ok: one catalog's fixed prices
    let prices = query_c(ctx, r#"select k."variant_id"::text, p."id"::text, p."title", v."title", k."currency", k."amount_minor"::int8, k."compare_at_minor"::int8, v."price_paise"::int8 from "catalog_price" k inner join "variant" v on v."id" = k."variant_id" inner join "product" p on p."id" = v."product_id" where k."catalog_id" = $1::text::uuid order by p."title" asc, v."position" asc, k."variant_id" asc, k."currency" asc"#, &[&id]).await?;
    fields.push(("productIds".into(), V::A(ps.iter().map(|r| V::S(r.get(0))).collect())));
    fields.push(("collectionIds".into(), V::A(cs.iter().map(|r| V::S(r.get(0))).collect())));
    const PK: [&str; 8] = ["variantId", "productId", "title", "variantTitle", "currency", "amountMinor", "compareAtMinor", "pricePaise"];
    fields.push((
        "prices".into(),
        V::A(prices.iter().map(|r| PK.iter().enumerate().fold(V::obj(), |o, (n, k)| o.set(k, super::cell(r, n))).build()).collect()),
    ));
    Ok(V::O(fields))
}

/// `summaries(tx, id?)`: catalogs by name, each with its product count and markets.
async fn catalog_summaries(ctx: &Ctx<'_>, one: Option<String>) -> R<Vec<V>> {
    // rust-api-ok: a store's catalogs (a handful, one per market group)
    let rows = query_c(ctx, r#"select c."id", c."name", c."status", c."scope", c."price_adjustment_bp", c."include_compare_at", case when c."scope" = 'chosen' then (select count(*) from "product" p where p."status" = 'active' and p."is_system_test" = false and p."id" in (select cp.product_id from "catalog_product" cp where cp.catalog_id = c."id" union select col.product_id from "catalog_collection" cc join "collection_product" col on col.collection_id = cc.collection_id where cc.catalog_id = c."id")) end, (select count(*) from "catalog_price" k where k."catalog_id" = c."id") from "catalog" c where ($1::text is null or c."id" = $1::text::uuid) order by c."name" asc, c."id" asc"#, &[&one]).await?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let all: i64 = query_c(ctx, r#"select count(*) from "product" where ("product"."status" = 'active' and "product"."is_system_test" = false)"#, &[]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    // rust-api-ok: the markets on these catalogs (a few)
    let markets = query_c(ctx, r#"select "market"."id"::text, "market"."name", "market"."currency", "market"."is_primary", "market"."catalog_id" from "market" where "market"."catalog_id" = any($1) order by "market"."name" asc"#, &[&ids]).await?;
    let mut out = Vec::new();
    for r in &rows {
        let id: uuid::Uuid = r.get(0);
        let scope: String = r.get(3);
        let mine: Vec<&tokio_postgres::Row> = markets.iter().filter(|m| m.get::<_, Option<uuid::Uuid>>(4) == Some(id)).collect();
        if mine.windows(2).any(|w| w[0].get::<_, String>(1) == w[1].get::<_, String>(1)) {
            return Err(Out::Fallback("two markets of a catalog share a name (TS order is not fixed)".into()));
        }
        let count = if scope == "all" { all } else { r.get::<_, Option<i64>>(6).unwrap_or(0) };
        out.push(
            V::obj()
                .set("id", id.to_string())
                .set("name", super::cell(r, 1))
                .set("status", super::cell(r, 2))
                .set("scope", scope)
                .set("priceAdjustmentBp", super::cell(r, 4))
                .set("includeCompareAt", super::cell(r, 5))
                .set("productCount", count)
                .set("fixedPriceCount", r.get::<_, i64>(7))
                .set("markets", V::A(mine.iter().map(|m| V::obj().set("id", m.get::<_, String>(0)).set("name", super::cell(m, 1)).set("currency", super::cell(m, 2)).set("isPrimary", super::cell(m, 3)).build()).collect()))
                .build(),
        );
    }
    Ok(out)
}

/// `salesChannels.controls` (`loadAgentControls`): what AI agents may show, each agent's
/// connection, and how many live products they can see.
pub async fn sales_channel_controls(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let prefs = store_json(ctx, r#""preferences""#).await?.unwrap_or(Value::Null);
    let raw = match prefs.get("salesChannels") {
        Some(v) if prefs.is_object() && !v.is_null() => v.clone(),
        _ => json!({}),
    };
    let s = parse_or(zprog!("sales_channels"), &raw, &json!({})).map_err(hand_back)?;
    let agents = s.get("agents").cloned().unwrap_or(Value::Null);
    let not_connected = json!({ "status": "not_connected", "requestedAt": null, "shares": [], "account": null, "catalog": "all", "sync": { "sent": null, "total": null, "startedAt": null, "lastTriedAt": null, "endedAt": null, "message": null, "rejected": null, "rejectedItems": [], "reconciledAt": null, "cleanedUp": null } });
    let list: Vec<V> = ["chatgpt", "google_ai", "perplexity", "copilot"]
        .iter()
        .map(|a| {
            let st = s.get("channels").and_then(|c| c.get(*a)).cloned().unwrap_or_else(|| not_connected.clone());
            V::obj().set("agent", *a).set("state", V::J(st)).build()
        })
        .collect();
    let hide = agents.get("hideTagged") == Some(&Value::Bool(true));
    let tags: Vec<String> = agents.get("hiddenTags").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
    let by_coll = agents.get("visibility").and_then(Value::as_str) == Some("collections");
    let colls: Vec<uuid::Uuid> = agents.get("collectionIds").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str()).filter_map(|x| uuid::Uuid::parse_str(x).ok()).collect()).unwrap_or_default();
    let hidden_on = hide && !tags.is_empty();
    let coll_mode = if !by_coll { 0i32 } else if colls.is_empty() { 1 } else { 2 };
    let r = query_c(ctx, r#"select count(*)::int, count(*) filter (where (case $3::int when 0 then true when 1 then false else exists (select 1 from "collection_product" where "collection_product"."product_id" = "product"."id" and "collection_product"."collection_id" = any($4)) end) and not ($1 and "product"."tags" && $2::text[]))::int, count(*) filter (where $1 and "product"."tags" && $2::text[])::int from "product" where ("product"."status" = 'active' and "product"."is_system_test" = false)"#, &[&hidden_on, &tags, &coll_mode, &colls]).await?;
    let r = r.first();
    let n = |c: usize| r.map(|r| r.get::<_, i32>(c) as i64).unwrap_or(0);
    Ok(V::obj()
        .set("controls", V::J(agents))
        .set("agents", V::A(list))
        .set("products", V::obj().set("active", n(0)).set("visible", n(1)).set("hiddenByTag", n(2)).build())
        .build())
}

/// `IMPORT_ONLY` in theme-code/files.ts: shown in Edit code, never saved there.
fn import_only(path: &str) -> bool {
    let re = regex::Regex::new(r"^(templates/.+\.json|sections/(?:header|footer)-group\.json|config/settings_data\.json)$").expect("import-only");
    re.is_match(path)
}

/// `themes.code.files` (`listCodeFiles`): an imported theme's files; a native theme hands back.
pub async fn theme_code_files(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let tid = i.uuid("themeId")?;
    let id = uuid::Uuid::parse_str(&tid).map_err(|_| super::bad_input("themeId"))?;
    let row = query_opt_c(ctx, r#"select exists (select 1 from "theme_import" where "theme_import"."theme_id" = "theme"."id") from "theme" where "theme"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else {
        return Err(Out::Err(crate::rpc::RpcError::new("NOT_FOUND", 404, format!("No theme {tid}"))));
    };
    if !row.get::<_, bool>(0) {
        return Err(hand_back("native theme files (template rendering stays on TS)".into()));
    }
    // rust-api-ok: one theme's files (a Shopify theme: a few hundred)
    let rows = query_c(ctx, r#"select "path", "size", "encoding", "draft_body" is not null from "theme_file" where "theme_file"."theme_id" = $1 order by "theme_file"."path""#, &[&id]).await?;
    let mut drafts = 0i64;
    let files: Vec<V> = rows
        .iter()
        .map(|r| {
            let path: String = r.get(0);
            let binary = r.get::<_, String>(2) != "utf8";
            let draft: bool = r.get(3);
            if draft {
                drafts += 1;
            }
            let reason = if binary { V::S("binary".into()) } else if import_only(&path) { V::S("import-source".into()) } else { V::Null };
            let editable = matches!(reason, V::Null);
            V::obj().set("path", path).set("size", super::cell(r, 1)).set("binary", binary).set("editable", editable).set("readOnlyReason", reason).set("draft", draft).build()
        })
        .collect();
    Ok(V::obj().set("kind", "imported").set("drafts", drafts).set("libraryUse", V::J(json!({}))).set("files", V::A(files)).build())
}

/// `themes.code.read` (`readCodeFile`): an imported theme's file with its unpublished save.
pub async fn theme_code_read(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (id, path, imported) = code_file_ref(ctx, &i).await?;
    if !imported {
        return Err(hand_back("native theme file (template rendering stays on TS)".into()));
    }
    let row = query_opt_c(ctx, r#"select "encoding", "size", "body", "draft_body" from "theme_file" where "theme_file"."theme_id" = $1 and "theme_file"."path" = $2"#, &[&id, &path]).await?;
    let Some(r) = row else {
        return Err(Out::Err(crate::rpc::RpcError::new("NOT_FOUND", 404, format!("No file {path}"))));
    };
    let binary = r.get::<_, String>(0) != "utf8";
    let draft: Option<String> = r.get(3);
    let body: String = draft.clone().unwrap_or_else(|| r.get::<_, Option<String>>(2).unwrap_or_default());
    let reason = if binary { V::S("binary".into()) } else if import_only(&path) { V::S("import-source".into()) } else { V::Null };
    let editable = matches!(reason, V::Null);
    Ok(V::obj()
        .set("path", path)
        .set("size", if binary { super::cell(&r, 1) } else { V::I(body.len() as i64) })
        .set("binary", binary)
        .set("editable", editable)
        .set("readOnlyReason", reason)
        .set("draft", draft.is_some())
        .set("body", if binary { String::new() } else { body })
        .build())
}
