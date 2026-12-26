//! Writes, apps group 1: the apps' own switches and rows that only touch the store's tables.
//! Cart drawer (sticky button, drawer colours, suggestion switches, discount combinations,
//! renaming a cart, the A/B test's traffic and ending it without keeping B, an app discount on or
//! off, Never suggest, keeping approved picks), Affiliates (store settings, restoring a program,
//! suspending, creatives), Loyalty (settings, a birthday), Reviews (status, featured, reply,
//! summaries, questions, settings), Quantity breaks settings and Aftercare (warranty rules,
//! blocking a customer from claims).
//!
//! Nothing here sends a message, calls anyone or makes a coupon: every TS path that would (an
//! outbox event that emails, a photo reward code, an affiliate's coupon) hands back first, as
//! does anything TS's own checks refuse (Zod, an error TS answers with a 500).
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_f::not_found;
use super::mo_values::js_trim;
use super::writes::{record_change, NEW_ID_SQL};
use super::zparse::{parse_or, safe_parse};
use super::{exec_c, kit, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

// ---- shared -----------------------------------------------------------------------------------

pub(super) fn ok_true() -> V {
    V::obj().set("ok", true).build()
}

pub(super) fn precondition(msg: &str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

fn bad(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// The router's install check (`parseAppsSettings(store.apps).installed`).
pub(super) async fn require(ctx: &Ctx<'_>, app: &str, msg: &str) -> R<Value> {
    let (installed, entry) = super::kit_batch4::app_entry(ctx, app).await?;
    if !installed {
        return Err(precondition(msg));
    }
    Ok(entry)
}

/// `lockStoreApps` + `parseAppsSettings`: `store.apps` under the row lock.
pub(super) async fn lock_apps(ctx: &Ctx<'_>) -> R<Value> {
    let row = query_one_c(ctx, r#"select "apps" from "store" where "store"."id" = $1 for update"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    parse_or(zprog!("apps_settings"), &raw, &json!({ "installed": [] })).map_err(back)
}

/// `withAppSettings(apps, app, value)` written back to `store.apps`.
pub(super) async fn put_app(ctx: &Ctx<'_>, mut apps: Value, app: &str, value: Value) -> R<()> {
    let Some(o) = apps.as_object_mut() else { return Err(back("store.apps")) };
    let mut settings = o.get("settings").and_then(Value::as_object).cloned().unwrap_or_default();
    settings.insert(app.to_string(), value);
    o.insert("settings".into(), Value::Object(settings));
    exec_c(ctx, r#"update "store" set "apps" = $1 where "store"."id" = $2"#, &[&apps, &ctx.scope.member.store_id]).await?;
    Ok(())
}

pub(super) fn entry_of<'a>(apps: &'a Value, app: &str) -> Option<&'a Value> {
    apps.get("settings").and_then(|s| s.get(app))
}

/// `Schema.parse(value)` on a value the input program already took (the services parse again).
fn reparse(prog: &Value, v: &Value) -> R<Value> {
    safe_parse(prog, v).map_err(back)?.ok_or_else(|| back("parse again refused"))
}

pub(super) fn uuids(v: &Value, k: &str) -> R<Vec<Uuid>> {
    v.get(k).and_then(Value::as_array).ok_or_else(|| back(format!("input: {k}")))?.iter().map(|x| uid(x.as_str().unwrap_or(""))).collect()
}

/// `[...new Set(list)]`.
fn dedup<T: PartialEq + Clone>(list: &[T]) -> Vec<T> {
    let mut out: Vec<T> = Vec::new();
    for x in list {
        if !out.contains(x) {
            out.push(x.clone());
        }
    }
    out
}

/// A JS truthy string field (`Boolean(x)` on string | null | undefined).
fn truthy_str(v: &Value, k: &str) -> bool {
    v.get(k).and_then(Value::as_str).is_some_and(|s| !s.is_empty())
}

// ---- Cart drawer ------------------------------------------------------------------------------

const CART_APP: &str = "cart-upsell";
pub(super) const CART_MANAGER: &str = "cart-upsell-discount";

pub(super) async fn cart_required(ctx: &Ctx<'_>) -> R<()> {
    require(ctx, CART_APP, "Install the Cart drawer app first").await.map(|_| ())
}

/// `parseCartUpsellSettings(raw)`: the three parts with their defaults (any part refused: all
/// defaults), and the drawer colours (`.optional().catch(undefined)`: a bad value is absent).
pub(super) fn parse_cart_settings(raw: Option<&Value>) -> R<(Value, Option<Value>)> {
    let raw = raw.filter(|v| !v.is_null()).cloned().unwrap_or(json!({}));
    match safe_parse(zprog!("cart_upsell_settings"), &raw).map_err(back)? {
        Some(parts) => {
            let colours = match raw.get("colours") {
                None => None,
                Some(c) => safe_parse(zprog!("in_cu_colours"), c).map_err(back)?,
            };
            Ok((parts, colours))
        }
        None => Ok((reparse(zprog!("cart_upsell_settings"), &json!({}))?, None)),
    }
}

/// `saveCartUpsellSettings(tx, storeId, { [key]: value })`: one part replaced under the apps
/// lock; the whole next settings back.
async fn save_cart_settings(ctx: &Ctx<'_>, key: &str, value: Value) -> R<Value> {
    let apps = lock_apps(ctx).await?;
    let (now_parts, now_colours) = parse_cart_settings(entry_of(&apps, CART_APP))?;
    let mut next = serde_json::Map::new();
    for k in ["combinesWith", "sticky", "suggestions"] {
        let v = if k == key { value.clone() } else { now_parts.get(k).cloned().unwrap_or(Value::Null) };
        next.insert(k.to_string(), v);
    }
    let colours = if key == "colours" { Some(value) } else { now_colours };
    if let Some(c) = colours {
        next.insert("colours".into(), c);
    }
    let next = Value::Object(next);
    put_app(ctx, apps, CART_APP, next.clone()).await?;
    Ok(next)
}

/// `cartUpsell.saveStickyCart`.
pub async fn cu_save_sticky(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_sticky"), &i)?;
    cart_required(ctx).await?;
    let next = save_cart_settings(ctx, "sticky", reparse(zprog!("in_cu_sticky"), &input)?).await?;
    let out = V::J(next.get("sticky").cloned().unwrap_or(Value::Null));
    record_change(ctx, "cartUpsell.saveStickyCart", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.saveDrawerColours`.
pub async fn cu_save_colours(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_colours"), &i)?;
    cart_required(ctx).await?;
    let next = save_cart_settings(ctx, "colours", reparse(zprog!("in_cu_colours"), &input)?).await?;
    let out = V::J(next.get("colours").cloned().unwrap_or(Value::Null));
    record_change(ctx, "cartUpsell.saveDrawerColours", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.saveSuggestionSettings`.
pub async fn cu_save_suggestion_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_suggestion_settings"), &i)?;
    cart_required(ctx).await?;
    let next = save_cart_settings(ctx, "suggestions", reparse(zprog!("in_cu_suggestion_settings"), &input)?).await?;
    let out = V::J(next.get("suggestions").cloned().unwrap_or(Value::Null));
    record_change(ctx, "cartUpsell.saveSuggestionSettings", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.saveCombinations`: saved, then written onto every app discount.
pub async fn cu_save_combinations(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_combinations"), &i)?;
    cart_required(ctx).await?;
    let combines = json!({
        "products": input.get("products").cloned().unwrap_or(json!(false)),
        "order": input.get("order").cloned().unwrap_or(json!(false)),
        "shipping": input.get("shipping").cloned().unwrap_or(json!(false)),
    });
    let next = save_cart_settings(ctx, "combinesWith", combines).await?;
    let cw = next.get("combinesWith").cloned().unwrap_or(Value::Null);
    exec_c(ctx, r#"update "discount" set "combines_with" = $1, "updated_at" = $2 where "discount"."managed_by" = $3"#, &[&cw, &now(), &CART_MANAGER]).await?;
    let out = V::J(cw);
    record_change(ctx, "cartUpsell.saveCombinations", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.renameCart`.
pub async fn cu_rename_cart(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_rename_cart"), &i)?;
    cart_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let name = s_at(&input, "name").unwrap_or_default();
    if name.encode_utf16().count() > 60 || name.is_empty() {
        return Err(back("cart name"));
    }
    exec_c(ctx, r#"update "cart_drawer" set "name" = $1, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&name, &now(), &id]).await?;
    let out = ok_true();
    record_change(ctx, "cartUpsell.renameCart", &i, &out).await;
    Ok(out)
}

/// `drawerRows`: the main cart's and Version B's ids.
pub(super) async fn drawer_roles(ctx: &Ctx<'_>) -> R<(Option<Uuid>, Option<Uuid>)> {
    let rows = query_c(ctx, r#"select "id", "role" from "cart_drawer" where "cart_drawer"."role" is not null"#, &[]).await?;
    let find = |r: &str| rows.iter().find(|x| x.get::<_, Option<String>>(1).as_deref() == Some(r)).map(|x| x.get::<_, Uuid>(0));
    Ok((find("a"), find("b")))
}

/// `cartUpsell.setTraffic`.
pub async fn cu_set_traffic(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_set_traffic"), &i)?;
    cart_required(ctx).await?;
    let (_, b) = drawer_roles(ctx).await?;
    let Some(b) = b else { return Err(precondition("Start an A/B test first")) };
    let p = input.get("percent").and_then(Value::as_i64).ok_or_else(|| back("percent"))?.clamp(1, 99) as i32;
    exec_c(ctx, r#"update "cart_drawer" set "traffic_percent" = $1, "updated_at" = $2 where "cart_drawer"."id" = $3"#, &[&p, &now(), &b]).await?;
    let out = ok_true();
    record_change(ctx, "cartUpsell.setTraffic", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.endTest`; keeping Version B's look (its config merged into A's draft) hands back.
pub async fn cu_end_test(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_end_test"), &i)?;
    cart_required(ctx).await?;
    let keep = input.get("keep").and_then(Value::as_bool).unwrap_or(false);
    if let (Some(_), Some(b)) = drawer_roles(ctx).await? {
        if keep {
            return Err(back("keep merges the drawer configs (TS)"));
        }
        exec_c(ctx, r#"update "cart_drawer" set "role" = null, "live" = null, "traffic_percent" = null, "updated_at" = $1 where "cart_drawer"."id" = $2"#, &[&now(), &b]).await?;
    }
    let out = ok_true();
    record_change(ctx, "cartUpsell.endTest", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.setDiscountLive`: one of the app's own discounts on or off.
pub async fn cu_discount_live(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_discount_live"), &i)?;
    cart_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let status = if input.get("live").and_then(Value::as_bool).unwrap_or(false) { "active" } else { "disabled" };
    exec_c(
        ctx,
        r#"update "discount" set "status" = $1, "updated_at" = $2 where ("discount"."id" = $3 and "discount"."managed_by" = $4)"#,
        &[&status, &now(), &id, &CART_MANAGER],
    )
    .await?;
    let out = ok_true();
    record_change(ctx, "cartUpsell.setDiscountLive", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.keepApprovedSuggestion`: newer picks dropped, the approved ones stay.
pub async fn cu_keep_approved(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_keep_approved"), &i)?;
    cart_required(ctx).await?;
    let p = uid_at(&input, "productId")?;
    exec_c(
        ctx,
        r#"update "cart_suggestion" set "status" = 'live', "picks" = "cart_suggestion"."live", "check_note" = null, "updated_at" = $1 where ("cart_suggestion"."product_id" = $2 and "cart_suggestion"."live" is not null)"#,
        &[&now(), &p],
    )
    .await?;
    let out = ok_true();
    record_change(ctx, "cartUpsell.keepApprovedSuggestion", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.saveNeverSuggest` (`saveNeverSuggest`): the list replaced, then read back.
pub async fn cu_save_never(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_never"), &i)?;
    cart_required(ctx).await?;
    let wanted: Vec<Uuid> = dedup(&uuids(&input, "productIds")?).into_iter().take(200).collect();
    let known: Vec<Uuid> = if wanted.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "id" from "product" where "product"."id" = any($1)"#, &[&wanted]).await?.iter().map(|r| r.get(0)).collect()
    };
    // rust-api-ok: the Never suggest list (at most 200 rows), as neverSuggestIds reads it
    let now_ids: Vec<Uuid> = query_c(ctx, r#"select "product_id" from "cart_suggestion_never""#, &[]).await?.iter().map(|r| r.get(0)).collect();
    let gone: Vec<Uuid> = now_ids.iter().filter(|id| !known.contains(id)).cloned().collect();
    let added: Vec<Uuid> = wanted.iter().filter(|id| known.contains(id) && !now_ids.contains(id)).cloned().collect();
    if !gone.is_empty() {
        exec_c(ctx, r#"delete from "cart_suggestion_never" where "cart_suggestion_never"."product_id" = any($1)"#, &[&gone]).await?;
    }
    if !added.is_empty() {
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "cart_suggestion_never" ("id", "store_id", "product_id") select {NEW_ID_SQL}, $1, t.x from unnest($2::uuid[]) with ordinality as t(x, n) order by t.n on conflict do nothing"#),
            &[&ctx.scope.member.store_id, &added],
        )
        .await?;
    }
    let out = kit::list(
        ctx,
        r#"select "product"."id" as "id", "product"."title" as "title" from "cart_suggestion_never" inner join "product" on "product"."id" = "cart_suggestion_never"."product_id" order by "cart_suggestion_never"."created_at" asc, "product"."title" asc limit 1000"#,
        &[],
    )
    .await?;
    record_change(ctx, "cartUpsell.saveNeverSuggest", &i, &out).await;
    Ok(out)
}

// ---- Affiliates -------------------------------------------------------------------------------

const STORE_PART: [&str; 9] = ["active", "cookieDays", "holdDays", "minPayoutPaise", "tds", "gst", "requirePanAboveThreshold", "autoEnrol", "fraud"];

/// `affiliates.settings.save` (`saveAffiliateSettings`): the store-wide keys over the stored
/// entry (any v1 program keys in it kept).
pub async fn aff_settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_settings_save"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let mut part = serde_json::Map::new();
    for k in STORE_PART {
        if let Some(v) = input.get(k) {
            part.insert(k.to_string(), v.clone());
        }
    }
    let next = reparse(zprog!("in_aff_settings_save"), &Value::Object(part))?;
    let apps = lock_apps(ctx).await?;
    let mut merged = match entry_of(&apps, "affiliates") {
        Some(Value::Object(o)) => o.clone(),
        Some(Value::Array(_)) => return Err(back("affiliates entry is an array (JS spreads its indexes)")),
        _ => serde_json::Map::new(),
    };
    for (k, v) in next.as_object().cloned().unwrap_or_default() {
        merged.insert(k, v);
    }
    put_app(ctx, apps, "affiliates", Value::Object(merged)).await?;
    let out = V::J(next);
    record_change(ctx, "affiliates.settings.save", &i, &out).await;
    Ok(out)
}

/// `affiliates.programs.restore`.
pub async fn aff_program_restore(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    exec_c(ctx, r#"update "affiliate_program" set "archived_at" = null, "updated_at" = $1 where "affiliate_program"."id" = $2"#, &[&now(), &id]).await?;
    let out = ok_true();
    record_change(ctx, "affiliates.programs.restore", &i, &out).await;
    Ok(out)
}

/// `publicAffiliate(row)` columns, in the router's order.
pub(super) const PUBLIC_AFFILIATE: &str = r#""id", "customer_id" as "customerId", "code", "name", "email", "status", "program_id" as "programId", "rate_override" as "rateOverride", "social", "message", "note", "coupon_code" as "couponCode", "discount_id" as "discountId", "payout_method" as "payoutMethod", "payout_hint" as "payoutHint", "has_pan" as "hasPan", "gst_registered" as "gstRegistered", "review_reasons" as "reviewReasons", "code_request" as "codeRequest", "answers", "reject_reason" as "rejectReason", "source", "clicks", "approved_at" as "approvedAt", "created_at" as "createdAt""#;

/// `affiliates.setStatus`: suspending only (a rejection queues the email that tells them).
pub async fn aff_set_status(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_set_status"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    if s_at(&input, "status") != Some("suspended") {
        return Err(back("rejecting emails the affiliate (outbox)"));
    }
    let id = uid_at(&input, "id")?;
    let Some(row) = query_opt_c(
        ctx,
        // rust-api-ok: PUBLIC_AFFILIATE is a fixed column list
        &format!(r#"update "affiliate" set "status" = 'suspended', "updated_at" = $1 where "affiliate"."id" = $2 returning {PUBLIC_AFFILIATE}"#),
        &[&now(), &id],
    )
    .await?
    else {
        return Err(not_found("Affiliate not found"));
    };
    let discount: Option<Uuid> = row.get("discountId");
    if let Some(d) = discount {
        exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&now(), &d]).await?;
    }
    let out = kit::obj(&row);
    record_change(ctx, "affiliates.setStatus", &i, &out).await;
    Ok(out)
}

/// `affiliates.creatives.save` (`saveCreative`): a new one at the end, or one saved.
pub async fn aff_creative_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_creative_save"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let media = uid_at(&input, "mediaId")?;
    let program = match input.get("programId").and_then(Value::as_str) {
        Some(p) => Some(uid(p)?),
        None => None,
    };
    // An unknown picture or program is a foreign-key error in TS (500): TS answers it.
    if query_opt_c(ctx, r#"select "id" from "media" where "media"."id" = $1"#, &[&media]).await?.is_none() {
        return Err(back("unknown media (TS: foreign key error)"));
    }
    if let Some(p) = program {
        if query_opt_c(ctx, r#"select "id" from "affiliate_program" where "affiliate_program"."id" = $1"#, &[&p]).await?.is_none() {
            return Err(back("unknown program (TS: foreign key error)"));
        }
    }
    let title = js_trim(s_at(&input, "title").unwrap_or_default()).to_string();
    let caption = js_trim(s_at(&input, "caption").unwrap_or_default()).to_string();
    let id: Uuid = match input.get("id").and_then(Value::as_str) {
        Some(s) => {
            let id = uid(s)?;
            let row = query_opt_c(
                ctx,
                r#"update "affiliate_creative" set "media_id" = $1, "program_id" = $2, "title" = $3, "caption" = $4 where "affiliate_creative"."id" = $5 returning "id""#,
                &[&media, &program, &title, &caption, &id],
            )
            .await?;
            match row {
                Some(r) => r.get(0),
                None => return Err(not_found("Creative not found")),
            }
        }
        None => {
            // rust-api-ok: the store's creatives (marketing-sized), as saveCreative reads them
            let sorts: Vec<i32> = query_c(ctx, r#"select "sort" from "affiliate_creative""#, &[]).await?.iter().map(|r| r.get(0)).collect();
            let sort = sorts.iter().fold(0i32, |m, s| m.max(s + 1));
            query_one_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "affiliate_creative" ("id", "store_id", "program_id", "media_id", "title", "caption", "sort") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6) returning "id""#),
                &[&ctx.scope.member.store_id, &program, &media, &title, &caption, &sort],
            )
            .await?
            .get(0)
        }
    };
    let out = V::obj().set("id", id.to_string()).build();
    record_change(ctx, "affiliates.creatives.save", &i, &out).await;
    Ok(out)
}

/// `affiliates.creatives.archive`.
pub async fn aff_creative_archive(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_creative_archive"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let at = input.get("archived").and_then(Value::as_bool).unwrap_or(false).then(now);
    exec_c(ctx, r#"update "affiliate_creative" set "archived_at" = $1 where "affiliate_creative"."id" = $2"#, &[&at, &id]).await?;
    let out = ok_true();
    record_change(ctx, "affiliates.creatives.archive", &i, &out).await;
    Ok(out)
}

// ---- Loyalty ----------------------------------------------------------------------------------

/// `loyalty.settings.save` (`saveLoyaltySettings`): saved under the apps lock, then the v1 rule
/// numbers synced onto the matching earn rules.
pub async fn loyalty_settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_settings_save"), &i)?;
    super::kit_batch3::loyalty_installed(ctx).await?;
    let next = reparse(zprog!("in_loyalty_settings_save"), &input)?;
    let apps = lock_apps(ctx).await?;
    let raw = entry_of(&apps, "loyalty").filter(|v| !v.is_null()).cloned().unwrap_or(json!({}));
    let prev = parse_or(zprog!("loyalty_settings"), &raw, &json!({})).map_err(back)?;
    put_app(ctx, apps, "loyalty", next.clone()).await?;
    let at = now();
    for (kind, key) in [("order_spend", "pointsPer100"), ("product_review", "reviewPoints"), ("birthday", "birthdayPoints")] {
        let (before, after) = (prev.get(key).and_then(Value::as_i64), next.get(key).and_then(Value::as_i64));
        if before == after {
            continue;
        }
        let after = after.ok_or_else(|| back("loyalty number"))? as i32;
        exec_c(
            ctx,
            r#"update "loyalty_earn_rule" set "points" = $1, "enabled" = $2, "updated_at" = $3 where ("loyalty_earn_rule"."type" = $4 and "loyalty_earn_rule"."key" = '')"#,
            &[&after, &(after > 0), &at, &kind],
        )
        .await?;
    }
    let out = V::J(next);
    record_change(ctx, "loyalty.settings.save", &i, &out).await;
    Ok(out)
}

const DAYS_IN_MONTH: [u32; 12] = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/// `normaliseBirthday`: `MM-DD`, or `YYYY-MM-DD` with the year dropped; None when not a day.
fn normalise_birthday(raw: &str) -> Option<String> {
    let v = js_trim(raw);
    let b = v.as_bytes();
    let full = b.len() == 10 && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() });
    let mmdd = if full { &v[5..] } else { v };
    let m = mmdd.as_bytes();
    if m.len() != 5 || m[2] != b'-' || !m.iter().enumerate().all(|(i, c)| i == 2 || c.is_ascii_digit()) {
        return None;
    }
    let month: u32 = mmdd[0..2].parse().ok()?;
    let day: u32 = mmdd[3..5].parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    (day <= DAYS_IN_MONTH[(month - 1) as usize]).then(|| mmdd.to_string())
}

/// `loyalty.setBirthday` (staff: may change or clear it).
pub async fn loyalty_set_birthday(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_set_birthday"), &i)?;
    super::kit_batch3::loyalty_installed(ctx).await?;
    let customer = uid_at(&input, "customerId")?;
    let raw = s_at(&input, "birthday");
    let blank = raw.map_or(true, |r| js_trim(r).is_empty());
    let birthday = if blank { None } else { normalise_birthday(raw.unwrap_or_default()) };
    if !blank && birthday.is_none() {
        return Err(bad("Pick a real day of the year"));
    }
    if query_opt_c(ctx, r#"select "id", "birthday" from "customer" where "customer"."id" = $1 for update"#, &[&customer]).await?.is_none() {
        return Err(not_found("Customer not found"));
    }
    exec_c(ctx, r#"update "customer" set "birthday" = $1, "updated_at" = $2 where "customer"."id" = $3"#, &[&birthday, &now(), &customer]).await?;
    let out = V::obj().set("ok", true).set("birthday", birthday.map(V::S).unwrap_or(V::Null)).build();
    record_change(ctx, "loyalty.setBirthday", &i, &out).await;
    Ok(out)
}

// ---- Reviews ----------------------------------------------------------------------------------

pub(super) async fn reviews_required(ctx: &Ctx<'_>) -> R<Value> {
    require(ctx, "reviews", "Install the Reviews app first").await
}

/// `markSummariesStale`: the store's own products among these get a summary row marked stale.
pub(super) async fn mark_summaries_stale(ctx: &Ctx<'_>, store: Uuid, products: &[Option<Uuid>], at: chrono::DateTime<chrono::Utc>) -> R<()> {
    let wanted: Vec<Uuid> = dedup(&products.iter().flatten().cloned().collect::<Vec<_>>());
    if wanted.is_empty() {
        return Ok(());
    }
    let own: Vec<Uuid> = query_c(ctx, r#"select "id" from "product" where ("product"."store_id" = $1 and "product"."id" = any($2))"#, &[&store, &wanted])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    if own.is_empty() {
        return Ok(());
    }
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "review_summary" ("id", "store_id", "product_id", "stale", "updated_at") select {NEW_ID_SQL}, $1, t.x, true, $3 from unnest($2::uuid[]) with ordinality as t(x, n) order by t.n
               on conflict ("store_id", "product_id") do update set "stale" = true, "updated_at" = $3"#
        ),
        &[&store, &own, &at],
    )
    .await?;
    Ok(())
}

/// `reviews.setStatus`; publishing while photo rewards are on hands back (it issues codes).
pub async fn rev_set_status(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_set_status"), &i)?;
    let entry = reviews_required(ctx).await?;
    let ids = uuids(&input, "ids")?;
    let status = s_at(&input, "status").unwrap_or_default().to_string();
    if status == "published" {
        let raw = if entry.is_null() { json!({}) } else { entry };
        let settings = parse_or(zprog!("reviews_settings"), &raw, &json!({})).map_err(back)?;
        if settings.get("photoReward").and_then(|p| p.get("enabled")).and_then(Value::as_bool) != Some(false) {
            return Err(back("photo rewards are on (TS issues reward codes)"));
        }
    }
    let at = now();
    let set = match status.as_str() {
        "published" => r#", "published_at" = coalesce("review"."published_at", $2), "hidden_at" = null"#,
        "hidden" => r#", "hidden_at" = $2"#,
        _ => "",
    };
    let rows = query_c(
        ctx,
        // rust-api-ok: one of three fixed fragments
        &format!(r#"update "review" set "status" = $1, "updated_at" = $2{set} where "review"."id" = any($3) returning "store_id", "product_id""#),
        &[&status, &at, &ids],
    )
    .await?;
    if let Some(first) = rows.first() {
        let store: Uuid = first.get(0);
        let products: Vec<Option<Uuid>> = rows.iter().map(|r| r.get(1)).collect();
        mark_summaries_stale(ctx, store, &products, at).await?;
    }
    let out = V::obj().set("updated", rows.len() as i64).build();
    record_change(ctx, "reviews.setStatus", &i, &out).await;
    Ok(out)
}

/// `reviews.setFeatured`.
pub async fn rev_set_featured(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_set_featured"), &i)?;
    reviews_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let featured = input.get("featured").and_then(Value::as_bool).unwrap_or(false);
    if query_opt_c(ctx, r#"update "review" set "featured" = $1, "updated_at" = $2 where "review"."id" = $3 returning "id""#, &[&featured, &now(), &id]).await?.is_none() {
        return Err(not_found("Review not found"));
    }
    let out = ok_true();
    record_change(ctx, "reviews.setFeatured", &i, &out).await;
    Ok(out)
}

/// `reviews.reply`; a first reply that would email the customer hands back.
pub async fn rev_reply(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_reply"), &i)?;
    reviews_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let Some(r) = query_opt_c(ctx, r#"select "reply_at", "reviewer_email", "status" from "review" where "review"."id" = $1"#, &[&id]).await? else {
        return Err(not_found("Review not found"));
    };
    let reply_at: Option<chrono::DateTime<chrono::Utc>> = r.get(0);
    let email: Option<String> = r.get(1);
    let status: String = r.get(2);
    let reply = js_trim(s_at(&input, "text").unwrap_or_default()).to_string();
    if !reply.is_empty() && reply_at.is_none() && email.as_deref().is_some_and(|e| !e.is_empty()) && status != "hidden" {
        return Err(back("first reply emails the customer (outbox)"));
    }
    let at = now();
    let (text, when) = if reply.is_empty() { (None, None) } else { (Some(reply), Some(reply_at.unwrap_or(at))) };
    exec_c(ctx, r#"update "review" set "reply" = $1, "reply_at" = $2, "updated_at" = $3 where "review"."id" = $4"#, &[&text, &when, &at, &id]).await?;
    let out = V::obj().set("emailed", false).build();
    record_change(ctx, "reviews.reply", &i, &out).await;
    Ok(out)
}

/// `reviews.refreshSummary`.
pub async fn rev_refresh_summary(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_refresh"), &i)?;
    reviews_required(ctx).await?;
    let p = uid_at(&input, "productId")?;
    mark_summaries_stale(ctx, ctx.scope.member.store_id, &[Some(p)], now()).await?;
    let out = ok_true();
    record_change(ctx, "reviews.refreshSummary", &i, &out).await;
    Ok(out)
}

/// `reviews.questions.answer`; the first publish of a question with an asker email hands back.
pub async fn rev_q_answer(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_q_answer"), &i)?;
    reviews_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let answer = js_trim(s_at(&input, "answer").unwrap_or_default()).to_string();
    let publish = input.get("publish").and_then(Value::as_bool).unwrap_or(false);
    let status = if !answer.is_empty() && publish { "published" } else { "pending" };
    let Some(before) =
        query_opt_c(ctx, r#"select "published_at", "asker_email" from "review_question" where "review_question"."id" = $1 for update"#, &[&id]).await?
    else {
        return Err(not_found("Question not found"));
    };
    let published_at: Option<chrono::DateTime<chrono::Utc>> = before.get(0);
    let asker: Option<String> = before.get(1);
    let first = status == "published" && published_at.is_none();
    if first && asker.as_deref().is_some_and(|e| !e.is_empty()) {
        return Err(back("first publish emails the asker (outbox)"));
    }
    let at = now();
    let (text, answered) = if answer.is_empty() { (None, None) } else { (Some(answer), Some(at)) };
    let pub_at = if first { Some(at) } else { published_at };
    let row = query_opt_c(
        ctx,
        r#"update "review_question" set "answer" = $1, "answered_at" = $2, "status" = $3, "published_at" = $4, "updated_at" = $5 where "review_question"."id" = $6 returning "status""#,
        &[&text, &answered, &status, &pub_at, &at, &id],
    )
    .await?;
    let Some(row) = row else { return Err(not_found("Question not found")) };
    let out = V::obj().set("status", row.get::<_, String>(0)).build();
    record_change(ctx, "reviews.questions.answer", &i, &out).await;
    Ok(out)
}

/// `reviews.questions.setStatus`; a question going live for the first time with an asker email
/// hands back (TS emails them the answer).
pub async fn rev_q_set_status(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_q_set_status"), &i)?;
    reviews_required(ctx).await?;
    let ids = uuids(&input, "ids")?;
    let status = s_at(&input, "status").unwrap_or_default().to_string();
    let published = status == "published";
    if published {
        let first = query_c(
            ctx,
            r#"select "id" from "review_question" where ("review_question"."id" = any($1) and "review_question"."answer" is not null and "review_question"."published_at" is null and "review_question"."asker_email" is not null)"#,
            &[&ids],
        )
        .await?;
        if !first.is_empty() {
            return Err(back("first publish emails the askers (outbox)"));
        }
    }
    let sql = if published {
        r#"update "review_question" set "status" = $1, "updated_at" = $2, "published_at" = coalesce("review_question"."published_at", $2) where ("review_question"."id" = any($3) and "review_question"."answer" is not null) returning "id""#
    } else {
        r#"update "review_question" set "status" = $1, "updated_at" = $2 where "review_question"."id" = any($3) returning "id""#
    };
    let n = query_c(ctx, sql, &[&status, &now(), &ids]).await?.len();
    let out = V::obj().set("updated", n as i64).build();
    record_change(ctx, "reviews.questions.setStatus", &i, &out).await;
    Ok(out)
}

/// `reviews.settings.save` (`saveReviewsSettings`): the whole settings object.
pub async fn rev_settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_settings_save"), &i)?;
    reviews_required(ctx).await?;
    let next = reparse(zprog!("in_rev_settings_save"), &input)?;
    let apps = lock_apps(ctx).await?;
    put_app(ctx, apps, "reviews", next.clone()).await?;
    let out = V::J(next);
    record_change(ctx, "reviews.settings.save", &i, &out).await;
    Ok(out)
}

// ---- Quantity breaks --------------------------------------------------------------------------

/// `quantityBreaks.saveSettings`.
pub async fn qb_save_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_qb_save_settings"), &i)?;
    require(ctx, "quantity-breaks", "Install the Quantity breaks app first").await?;
    let next = reparse(zprog!("in_qb_save_settings"), &input)?;
    let apps = lock_apps(ctx).await?;
    put_app(ctx, apps, "quantity-breaks", next.clone()).await?;
    let out = V::J(next);
    record_change(ctx, "quantityBreaks.saveSettings", &i, &out).await;
    Ok(out)
}

// ---- Aftercare --------------------------------------------------------------------------------

/// `aftercare.blockClaims` (`setClaimsBlocked`): who blocked them and when, or null.
pub async fn ac_block_claims(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_block_claims"), &i)?;
    let customer = uid_at(&input, "customerId")?;
    let blocked = input.get("blocked").and_then(Value::as_bool).unwrap_or(false);
    let at = now();
    let (when, by) = if blocked { (Some(at), Some(ctx.session.email.clone())) } else { (None, None) };
    let row = query_opt_c(
        ctx,
        r#"update "customer" set "claims_blocked_at" = $1, "claims_blocked_by" = $2, "updated_at" = $3 where ("customer"."store_id" = $4 and "customer"."id" = $5) returning "claims_blocked_at", "claims_blocked_by""#,
        &[&when, &by, &at, &ctx.scope.member.store_id, &customer],
    )
    .await?;
    let Some(row) = row else { return Err(bad("Customer not found")) };
    let got: Option<chrono::DateTime<chrono::Utc>> = row.get(0);
    let out = match got {
        Some(a) => V::obj().set("at", a).set("by", row.get::<_, Option<String>>(1).map(V::S).unwrap_or(V::Null)).build(),
        None => V::Null,
    };
    record_change(ctx, "aftercare.blockClaims", &i, &out).await;
    Ok(out)
}

/// `aftercare.saveWarrantyRule` (`saveWarrantyRule`): one rule per brand, collection or product.
pub async fn ac_save_warranty_rule(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_warranty_rule"), &i)?;
    let kind = s_at(&input, "kind").unwrap_or_default().to_string();
    // WarrantyRuleSchema's two refines (Zod's 400: TS answers).
    let picked = match kind.as_str() {
        "brand" => truthy_str(&input, "brand"),
        "product" => truthy_str(&input, "productId"),
        _ => truthy_str(&input, "collectionId"),
    };
    let length = input.get("length").and_then(Value::as_i64);
    let unit = s_at(&input, "unit").map(str::to_string);
    if !picked || (length.unwrap_or(0) != 0 && unit.is_none()) {
        return Err(back("warranty rule refused by its refines (TS answers)"));
    }
    let sid = ctx.scope.member.store_id;
    let brand = (kind == "brand").then(|| s_at(&input, "brand").unwrap_or_default().to_string());
    let product = if kind == "product" { input.get("productId").and_then(Value::as_str).map(uid).transpose()? } else { None };
    let collection = if kind == "collection" { input.get("collectionId").and_then(Value::as_str).map(uid).transpose()? } else { None };
    let id = input.get("id").and_then(Value::as_str).map(uid).transpose()?;
    if let Some(c) = collection {
        if query_opt_c(ctx, r#"select "id" from "collection" where ("collection"."id" = $1 and "collection"."store_id" = $2)"#, &[&c, &sid]).await?.is_none() {
            return Err(bad("Collection not found."));
        }
    }
    if let Some(p) = product {
        if query_opt_c(ctx, r#"select "id" from "product" where ("product"."id" = $1 and "product"."store_id" = $2)"#, &[&p, &sid]).await?.is_none() {
            return Err(bad("Product not found."));
        }
    }
    let taken = if let Some(b) = &brand {
        if !b.is_ascii() {
            return Err(back("non-ASCII brand (JS toLowerCase vs Postgres lower)"));
        }
        query_opt_c(
            ctx,
            r#"select "id" from "warranty_rule" where ("warranty_rule"."store_id" = $1 and lower("warranty_rule"."brand") = $2 and ($3::uuid is null or "warranty_rule"."id" <> $3))"#,
            &[&sid, &b.to_ascii_lowercase(), &id],
        )
        .await?
    } else if let Some(c) = collection {
        query_opt_c(
            ctx,
            r#"select "id" from "warranty_rule" where ("warranty_rule"."store_id" = $1 and "warranty_rule"."collection_id" = $2 and ($3::uuid is null or "warranty_rule"."id" <> $3))"#,
            &[&sid, &c, &id],
        )
        .await?
    } else {
        query_opt_c(
            ctx,
            r#"select "id" from "warranty_rule" where ("warranty_rule"."store_id" = $1 and "warranty_rule"."product_id" = $2 and ($3::uuid is null or "warranty_rule"."id" <> $3))"#,
            &[&sid, &product, &id],
        )
        .await?
    };
    if taken.is_some() {
        return Err(bad(&match (&brand, collection) {
            (Some(b), _) => format!("{b} already has a rule."),
            (None, Some(_)) => "This collection already has a rule.".to_string(),
            _ => "This product already has one.".to_string(),
        }));
    }
    let none = length.unwrap_or(0) == 0;
    let len: Option<i32> = if none { None } else { length.map(|l| l as i32) };
    let unit: Option<String> = if none { None } else { unit };
    let ask = !none && input.get("askSerial").and_then(Value::as_bool).unwrap_or(false);
    let refund = input.get("refundAllowed").and_then(Value::as_bool).unwrap_or(true);
    let exchange = input.get("exchangeAllowed").and_then(Value::as_bool).unwrap_or(true);
    let row = match id {
        Some(id) => {
            query_opt_c(
                ctx,
                r#"update "warranty_rule" set "kind" = $1, "brand" = $2, "product_id" = $3, "collection_id" = $4, "length" = $5, "unit" = $6, "ask_serial" = $7, "refund_allowed" = $8, "exchange_allowed" = $9, "updated_at" = $10 where ("warranty_rule"."id" = $11 and "warranty_rule"."store_id" = $12) returning "id""#,
                &[&kind, &brand, &product, &collection, &len, &unit, &ask, &refund, &exchange, &now(), &id, &sid],
            )
            .await?
        }
        None => {
            query_opt_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "warranty_rule" ("id", "store_id", "kind", "brand", "product_id", "collection_id", "length", "unit", "ask_serial", "refund_allowed", "exchange_allowed") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning "id""#),
                &[&sid, &kind, &brand, &product, &collection, &len, &unit, &ask, &refund, &exchange],
            )
            .await?
        }
    };
    let Some(row) = row else { return Err(bad("This rule is gone. Reload the page.")) };
    let out = V::obj().set("id", row.get::<_, Uuid>(0).to_string()).build();
    record_change(ctx, "aftercare.saveWarrantyRule", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn birthdays() {
        assert_eq!(normalise_birthday(" 1990-02-29 ").as_deref(), Some("02-29"));
        assert_eq!(normalise_birthday("04-31"), None);
        assert_eq!(normalise_birthday("13-01"), None);
        assert_eq!(normalise_birthday("12-25").as_deref(), Some("12-25"));
        assert_eq!(normalise_birthday("1-1"), None);
    }
}
