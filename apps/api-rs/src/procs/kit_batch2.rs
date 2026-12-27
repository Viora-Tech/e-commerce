//! Kit batch 2: activity log, theme counts, returns counts, shipping zones, contracts switch.
use super::kit::{self, id};
use super::order_where::Sql;
use super::tables::{SHIPPING_RATE, SHIPPING_ZONE, STORE_ACTIVITY};
use super::{cell, query_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Utc};

const SOURCES: &[&str] = &["admin", "assistant", "mcp", "api", "worker", "storefront"];

/// `z.string().min(min).max(max).optional()` without trim (UTF-16 length).
fn raw_len(i: &In, k: &str, min: usize, max: usize) -> R<Option<String>> {
    match i.opt_raw_str(k, max)? {
        Some(s) if s.encode_utf16().count() < min => Err(super::bad_input(k)),
        x => Ok(x),
    }
}

/// `activityLog.list` (`listStoreActivity`). `from`/`to` with an offset (allowed by the schema)
/// hand back; the `Z` form is read here.
pub async fn activity_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let actor = raw_len(&i, "actorUserId", 1, 120)?;
    let area = raw_len(&i, "area", 1, 60)?;
    let resource = raw_len(&i, "resourceId", 1, 120)?;
    let source = i.opt_enum("source", SOURCES)?;
    let search = i.opt_str("search", 0, 200)?;
    // The schema also takes "+05:30" offsets, which opt_iso (UTC only) refuses: hand those back.
    for k in ["from", "to"] {
        if let Some(serde_json::Value::String(v)) = i.raw().get(k) {
            if !v.ends_with('Z') {
                return Err(crate::rpc::Out::Fallback("date with an offset".into()));
            }
        }
    }
    let from = i.opt_iso("from")?;
    let to = i.opt_iso("to")?;
    let limit = i.opt_int("limit", 1, 100)?.unwrap_or(50);
    let offset = i.opt_int("offset", 0, 100_000)?.unwrap_or(0);
    let mut s = Sql::default();
    let mut w: Vec<String> = vec![];
    if let Some(a) = actor {
        w.push(format!(r#""store_activity"."actor_user_id" = {}"#, s.p(a)));
    }
    if let Some(a) = area {
        w.push(format!(r#""store_activity"."area" = {}"#, s.p(a)));
    }
    if let Some(r) = resource {
        w.push(format!(r#""store_activity"."resource_id" = {}"#, s.p(r)));
    }
    if let Some(x) = source {
        w.push(format!(r#""store_activity"."source" = {}"#, s.p(x)));
    }
    let at = |v: String| DateTime::parse_from_rfc3339(&v).map(|d| d.with_timezone(&Utc)).map_err(|_| super::bad_input("date"));
    if let Some(f) = from {
        w.push(format!(r#""store_activity"."created_at" >= {}"#, s.p(at(f)?)));
    }
    if let Some(t) = to {
        w.push(format!(r#""store_activity"."created_at" < {}"#, s.p(at(t)?)));
    }
    if let Some(q) = search.filter(|q| !q.is_empty()) {
        let mut esc = String::new();
        for c in q.chars() {
            if matches!(c, '\\' | '%' | '_') {
                esc.push('\\');
            }
            esc.push(c);
        }
        let like = format!("%{esc}%");
        w.push(format!(r#"("store_activity"."action" ilike {} or "store_activity"."summary" ilike {})"#, s.p(like.clone()), s.p(like)));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let lim = s.p(limit);
    let off = s.p(offset);
    // rust-api-ok: generated columns + fixed fragments with placeholders; one page (limit)
    let sql = format!(r#"{}{wh} order by "store_activity"."created_at" desc, "store_activity"."id" desc limit {lim} offset {off}"#, STORE_ACTIVITY.select());
    let refs = s.refs();
    let rows = query_c(ctx, &sql, &refs).await?;
    let n = refs.len() - 2;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total: i64 = query_c(ctx, &format!(r#"select count(*) from "store_activity"{wh}"#), &refs[..n]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let items = rows
        .iter()
        .map(|r| V::O(STORE_ACTIVITY.fields(r).into_iter().filter(|(k, _)| k != "storeId").collect()))
        .collect();
    Ok(V::obj().set("rows", V::A(items)).set("total", total).build())
}

/// `activityLog.listPeople` (`listStoreActivityPeople`): latest name per member, by name.
pub async fn activity_people(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let rows = query_c(
        ctx,
        r#"select distinct on ("store_activity"."actor_user_id") "actor_user_id", "actor_name", "actor_email" from "store_activity" where "store_activity"."actor_user_id" is not null order by "store_activity"."actor_user_id", "store_activity"."created_at" desc limit 500"#,
        &[],
    )
    .await?;
    let mut people: Vec<(String, Option<String>, Option<String>)> =
        rows.iter().filter_map(|r| r.get::<_, Option<String>>(0).map(|u| (u, r.get(1), r.get(2)))).collect();
    let key = |p: &(String, Option<String>, Option<String>)| p.1.clone().or_else(|| p.2.clone()).unwrap_or_default();
    people.sort_by(|a, b| crate::collate::locale_cmp(&key(a), &key(b)));
    Ok(V::A(
        people
            .into_iter()
            .map(|(u, n, e)| V::obj().set("userId", u).set("name", n.map(V::S).unwrap_or(V::Null)).set("email", e.map(V::S).unwrap_or(V::Null)).build())
            .collect(),
    ))
}

/// `themes.templates.list` (`listTemplates`).
pub async fn theme_templates(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let t = id(&i.uuid("themeId")?)?;
    kit::list(
        ctx,
        r#"select "template" as "template", "suffix" as "suffix", "draft" is not null as "hasDraft", "updated_at" as "updatedAt" from "theme_template" where "theme_template"."theme_id" = $1 order by "theme_template"."template", "theme_template"."suffix""#,
        &[&t],
    )
    .await
}

/// `themes.code.counts` (`themeDraftCounts`).
pub async fn theme_draft_counts(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let t = id(&i.uuid("themeId")?)?;
    kit::one(
        ctx,
        r#"select (select count(*)::int from "theme_template" where "theme_template"."theme_id" = $1 and "theme_template"."draft" is not null) as "templates", (select count(*)::int from "theme_file" where "theme_file"."theme_id" = $1 and "theme_file"."draft_body" is not null) as "code""#,
        &[&t],
    )
    .await
}

/// `themes.logo` (`liveThemeLogoUrl`).
pub async fn theme_logo(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let row = super::query_opt_c(ctx, r#"select "settings" #>> '{brand,logo,url}' from "theme" where "theme"."role" = 'main'"#, &[]).await?;
    Ok(row.map(|r| cell(&r, 0)).unwrap_or(V::Null))
}

/// `returns.counts` (`returnCounts`).
pub async fn return_counts(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::one(
        ctx,
        r#"select count(*)::int as "all", count(*) filter (where "status" = 'requested')::int as "requested", count(*) filter (where "status" in ('approved', 'in_transit'))::int as "inProgress", count(*) filter (where "status" = 'received')::int as "received", count(*) filter (where "kind" = 'rto')::int as "rto", count(*) filter (where "kind" = 'return')::int as "return", count(*) filter (where "kind" = 'exchange')::int as "exchange", count(*) filter (where "kind" = 'warranty')::int as "warranty", count(*) filter (where "kind" = 'rto' and "status" = 'received')::int as "rtoOpen" from "return_request" where "return_request"."store_id" = $1"#,
        &[&ctx.scope.member.store_id],
    )
    .await
}

pub(super) async fn zones_with_rates(ctx: &Ctx<'_>, zones: Vec<V>) -> R<Vec<V>> {
    if zones.is_empty() {
        return Ok(zones);
    }
    let ids: Vec<uuid::Uuid> = zones.iter().filter_map(|z| if let V::O(f) = z { f.iter().find(|(k, _)| k == "id").and_then(|(_, v)| if let V::S(s) = v { s.parse().ok() } else { None }) } else { None }).collect();
    let rates = kit::table_rows(ctx, &SHIPPING_RATE, r#"where "shipping_rate"."zone_id" = any($1) order by "shipping_rate"."position" asc, "shipping_rate"."id" asc"#, &[&ids]).await?;
    let text = |v: &V, key: &str| if let V::O(f) = v { f.iter().find(|(k, _)| k == key).and_then(|(_, v)| if let V::S(s) = v { Some(s.clone()) } else { None }) } else { None };
    let zone_of = |v: &V| text(v, "zoneId");
    let id_of = |v: &V| text(v, "id");
    Ok(zones
        .into_iter()
        .map(|z| {
            let mine: Vec<V> = rates.iter().filter(|r| zone_of(r).is_some() && zone_of(r) == id_of(&z)).cloned().collect();
            match z {
                V::O(mut f) => {
                    super::put(&mut f, "rates", V::A(mine));
                    V::O(f)
                }
                x => x,
            }
        })
        .collect())
}

/// `shipping.zones.list` (`listShippingZones`).
pub async fn zones(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: one store's shipping zones (settings-sized)
    let z = kit::table_rows(ctx, &SHIPPING_ZONE, r#"order by "shipping_zone"."position" asc, "shipping_zone"."id" asc"#, &[]).await?;
    Ok(V::A(zones_with_rates(ctx, z).await?))
}

/// `shipping.zones.get` (`getShippingZone`): the zone with its rates, or null.
pub async fn zone(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let z = id(&i.uuid("id")?)?;
    let found = kit::table_rows(ctx, &SHIPPING_ZONE, r#"where "shipping_zone"."id" = $1"#, &[&z]).await?;
    Ok(zones_with_rates(ctx, found).await?.into_iter().next().unwrap_or(V::Null))
}

/// `companyContracts.settings`: `{ enabled }` from `store.preferences.contracts`.
pub async fn contracts_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let row = super::query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let prefs: Option<serde_json::Value> = row.and_then(|r| r.get(0));
    let raw = prefs.as_ref().filter(|p| p.is_object()).and_then(|p| p.get("contracts")).filter(|c| !c.is_null());
    let enabled = match raw {
        None => false,
        Some(serde_json::Value::Object(o)) => match o.get("enabled") {
            None => false,
            Some(serde_json::Value::Bool(b)) => *b,
            Some(_) => false,
        },
        Some(_) => false,
    };
    Ok(V::obj().set("enabled", enabled).build())
}

/// `metaobjects.definitions` (`listDefinitions`).
pub async fn metaobject_definitions(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: every definition, as listDefinitions reads them (settings-sized)
    kit::list(
        ctx,
        r#"select "id" as "id", "type" as "type", "name" as "name", "description" as "description", "fields" as "fields", "display_name_key" as "displayNameKey", "storefront_access" as "storefrontAccess", "updated_at" as "updatedAt", (select count(*)::int from metaobject m where m.definition_id = "metaobject_definition"."id") as "entries" from "metaobject_definition" order by "metaobject_definition"."name" asc"#,
        &[],
    )
    .await
}

/// `metaobjects.entry` (`getEntry`).
pub async fn metaobject_entry(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let e = id(&i.uuid("id")?)?;
    match kit::table_one(ctx, &super::tables::METAOBJECT, r#"where "metaobject"."id" = $1"#, &[&e]).await? {
        V::Null => Err(kit::not_found("This entry was deleted. Go back to the list and open another")),
        v => Ok(v),
    }
}

/// `marketing.emailTemplates.list` (`listEmailTemplates`).
pub async fn email_templates(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: every saved template, as listEmailTemplates reads them
    kit::list(ctx, r#"select "id" as "id", "name" as "name", "updated_at" as "updatedAt" from "marketing_email_template" order by "marketing_email_template"."updated_at" desc"#, &[]).await
}

/// `marketing.emailTemplates.get` (`getEmailTemplate`): the row, or nothing.
pub async fn email_template(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let t = id(&i.uuid("id")?)?;
    match kit::table_one(ctx, &super::tables::MARKETING_EMAIL_TEMPLATE, r#"where "marketing_email_template"."id" = $1"#, &[&t]).await? {
        // TS returns `undefined` (no body); hand back rather than guess the wire form.
        V::Null => Err(crate::rpc::Out::Fallback("unknown template: TS answers undefined".into())),
        v => Ok(v),
    }
}

/// `giftCards.settings` (`getGiftCardSettings`): `{ expiryMonths }`, null when unset or invalid.
pub async fn gift_card_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let row = super::query_opt_c(ctx, r#"select "gift_cards" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Option<serde_json::Value> = row.and_then(|r| r.get(0));
    let months = match raw.unwrap_or(serde_json::json!({})) {
        serde_json::Value::Null => None,
        serde_json::Value::Object(o) => match o.get("expiryMonths") {
            None | Some(serde_json::Value::Null) => None,
            Some(serde_json::Value::Number(n)) => n.as_f64().filter(|f| f.fract() == 0.0 && (12.0..=120.0).contains(f)).map(|f| f as i64),
            Some(_) => None,
        },
        _ => None,
    };
    Ok(V::obj().set("expiryMonths", months.map(V::I).unwrap_or(V::Null)).build())
}

/// `companies.list` (`listCompanies`): name or GSTIN search, by name, at most 500.
pub async fn companies(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let search = i.opt_raw_str("search", 200)?;
    let term = search.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let mut s = Sql::default();
    let wh = match term {
        Some(t) => {
            let mut esc = String::new();
            for c in t.chars() {
                if matches!(c, '\\' | '%' | '_') {
                    esc.push('\\');
                }
                esc.push(c);
            }
            let like = format!("%{esc}%");
            format!(r#" where ("company"."name" ilike {} or "company"."gstin" ilike {})"#, s.p(like.clone()), s.p(like))
        }
        None => String::new(),
    };
    let sql = format!(
        // rust-api-ok: fixed fragments with placeholders; capped at 500 like LIST_MAX
        r#"select "company"."id" as "id", "company"."name" as "name", "company"."gstin" as "gstin", "company"."created_at" as "createdAt", (select count(*)::int from "customer" c where c.company_id = "company"."id") as "contactCount", (select count(*)::int from "order" o join "customer" c on c.id = o.customer_id where c.company_id = "company"."id" and o.status <> 'draft' and not o.is_test) as "orderCount", (select coalesce(sum({NET}), 0)::bigint from "order" o join "customer" c on c.id = o.customer_id where c.company_id = "company"."id" and o.status not in ('draft', 'cancelled') and not o.is_test)::float8 as "spentPaise" from "company"{wh} order by "company"."name" asc limit 500"#,
        NET = ORDER_NET_PAID
    );
    let rows = query_c(ctx, &sql, &s.refs()).await?;
    Ok(V::A(rows.iter().map(kit::obj).collect()))
}

/// core `ORDER_NET_PAID` (customers/spent.ts), for an `"order" o` row.
const ORDER_NET_PAID: &str = r#"greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))"#;

/// `rollouts.listThemes` (`rolloutThemeOptions`): the live theme first, then newest.
pub async fn rollout_themes(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: every theme of the store (a handful)
    kit::list(ctx, r#"select "id" as "id", "name" as "name", "role" = 'main' as "live" from "theme" order by case when "theme"."role" = 'main' then 0 else 1 end, "theme"."updated_at" desc"#, &[]).await
}

/// `rollouts.listMarkets` (`rolloutMarketOptions`): enabled markets, primary first.
pub async fn rollout_markets(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: the store's markets (settings-sized)
    kit::list(ctx, r#"select "id" as "id", "name" as "name" from "market" where "market"."enabled" = true order by "market"."is_primary" desc, "market"."name" asc"#, &[]).await
}

/// `rollouts.listCatalogs` (`rolloutCatalogOptions`): each catalog with its markets' names.
pub async fn rollout_catalogs(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: the store's catalogs with their markets (settings-sized)
    kit::list(
        ctx,
        r#"select c."id" as "id", c."name" as "name", c."status" as "status", c."price_adjustment_bp" as "priceAdjustmentBp", c."include_compare_at" as "includeCompareAt",
             coalesce((select json_agg(m."name" order by m."name" asc) from "market" m where m."catalog_id" = c."id"), '[]'::json) as "markets",
             exists (select 1 from "market" m where m."catalog_id" = c."id" and m."currency" = 'INR') as "rupee"
           from "catalog" c order by c."name" asc, c."id" asc"#,
        &[],
    )
    .await
}

/// `rollouts.listDiscounts` (`rolloutDiscountOptions`): by title, a page at a time.
pub async fn rollout_discounts(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(30);
    let search = i.opt_str("search", 0, 200)?.filter(|s| !s.is_empty());
    let mut s = Sql::default();
    let wh = match search {
        Some(t) => {
            let like = format!("%{t}%");
            format!(r#" where ("discount"."title" ilike {} or "discount"."code" ilike {})"#, s.p(like.clone()), s.p(like))
        }
        None => String::new(),
    };
    let n = s.refs().len();
    let lim = s.p(per);
    let off = s.p((page - 1).saturating_mul(per));
    let refs = s.refs();
    // rust-api-ok: fixed fragments with placeholders; one page (perPage <= 100)
    let rows = query_c(ctx, &format!(r#"select "id" as "id", "title" as "title", "code" as "code", "status" as "status" from "discount"{wh} order by "discount"."title" asc limit {lim} offset {off}"#), &refs).await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total: i64 = query_c(ctx, &format!(r#"select count(*)::int8 from "discount"{wh}"#), &refs[..n]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    Ok(kit::page(rows.iter().map(kit::obj).collect(), total))
}

/// `automations.history` (`recordHistory`): runs that touched one record, newest first.
pub async fn automation_history(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let kind = i.opt_str("type", 1, 60)?.ok_or_else(|| super::bad_input("type"))?;
    let rec = id(&i.uuid("id")?)?;
    let limit = i.opt_int("limit", 1, 100)?.unwrap_or(20);
    kit::list(
        ctx,
        r#"select "automation_run"."id" as "runId", "automation_run"."workflow_id" as "workflowId", "automation_workflow"."name" as "workflowName", "automation_run"."status" as "status", "automation_run_record"."role" as "role",
             to_char("automation_run"."started_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "startedAt"
           from "automation_run_record"
           inner join "automation_run" on "automation_run"."id" = "automation_run_record"."run_id"
           inner join "automation_workflow" on "automation_workflow"."id" = "automation_run"."workflow_id"
           where ("automation_run_record"."record_type" = $1 and "automation_run_record"."record_id" = $2)
           order by "automation_run"."started_at" desc limit $3"#,
        &[&kind, &rec, &limit],
    )
    .await
}

/// `reviews.products` (`reviewedProducts`): products with a review, by title, at most 300.
pub async fn reviewed_products(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::require_app(ctx, "reviews", "Install the Reviews app first").await?;
    kit::list(ctx, r#"select distinct "product"."id" as "id", "product"."title" as "title" from "review" inner join "product" on "product"."id" = "review"."product_id" order by "product"."title" limit 300"#, &[]).await
}

/// `giftCards.products` (`listGiftCardProducts`): gift card products with their prices.
pub async fn gift_card_products(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: gift card products only (a handful)
    kit::list(
        ctx,
        r#"select p."id" as "id", p."title" as "title", p."status" as "status", p."handle" as "handle",
             coalesce((select json_agg(v."price_paise" order by v."price_paise" asc) from "variant" v where v."product_id" = p."id" and v."archived_at" is null and v."price_paise" is not null), '[]'::json) as "denominationsPaise"
           from "product" p where p."is_gift_card" = true order by p."title" asc"#,
        &[],
    )
    .await
}

/// `inbox.assignees` (`inboxAssignees`): active members who may reply, by name.
pub async fn inbox_assignees(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::require_app(ctx, "inbox", "Install the Inbox app first").await?;
    // rust-api-ok: the store's members (staff-sized)
    kit::list(
        ctx,
        r#"select distinct "store_member"."user_id" as "userId", "user"."name" as "name", "user"."email" as "email" from "store_member"
           inner join "user" on "user"."id" = "store_member"."user_id"
           inner join "role" on "role"."id" = "store_member"."role_id"
           left join "role_permission" on ("role_permission"."role_id" = "role"."id" and "role_permission"."permission" = 'inbox.reply')
           where ("store_member"."status" = 'active' and ("role"."slug" = 'owner' or "role_permission"."id" is not null))
           order by "user"."name" asc"#,
        &[],
    )
    .await
}

/// `inbox.quickReplies.list` (`listQuickReplies`).
pub async fn inbox_quick_replies(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::require_app(ctx, "inbox", "Install the Inbox app first").await?;
    // rust-api-ok: the store's saved replies (settings-sized)
    kit::list(ctx, r#"select "id" as "id", "title" as "title", "body" as "body", "shortcut" as "shortcut", "position" as "position" from "inbox_quick_reply" order by "inbox_quick_reply"."position" asc, "inbox_quick_reply"."title" asc"#, &[]).await
}

/// `inbox.blocks.list` (`listBlocks`): blocks that have not run out, newest first.
pub async fn inbox_blocks(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::require_app(ctx, "inbox", "Install the Inbox app first").await?;
    let now = chrono::Utc::now();
    // rust-api-ok: active blocks only (moderation-sized)
    kit::list(
        ctx,
        r#"select "inbox_block"."id" as "id", "inbox_block"."kind" as "kind", "inbox_block"."reason" as "reason", "inbox_block"."conversation_id" as "conversationId", "inbox_conversation"."contact_name" as "contactName", "inbox_conversation"."contact_email" as "contactEmail", "inbox_block"."expires_at" as "expiresAt", "inbox_block"."created_at" as "createdAt"
           from "inbox_block" left join "inbox_conversation" on "inbox_conversation"."id" = "inbox_block"."conversation_id"
           where ("inbox_block"."expires_at" is null or "inbox_block"."expires_at" > $1) order by "inbox_block"."created_at" desc"#,
        &[&now],
    )
    .await
}

/// `ai.bulkJobs` (`listAiJobs`): the last 5 product-copy jobs.
pub async fn ai_bulk_jobs(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let rows = query_c(
        ctx,
        r#"select (select count(*)::int from "ai_job_item" i where i.job_id = "ai_job"."id" and i.status = 'ready') as "ready", "id" as "id", "status" as "status", "total" as "total", "done" as "done", "failed" as "failed", "error" as "error", "created_at" as "createdAt", "finished_at" as "finishedAt", "options"
           from "ai_job" where "ai_job"."kind" = 'productCopy' order by "ai_job"."created_at" desc limit 5"#,
        &[],
    )
    .await?;
    let mut out = Vec::new();
    for r in &rows {
        let opts: Option<serde_json::Value> = r.get("options");
        let fields = match opts {
            Some(serde_json::Value::Object(o)) => match o.get("fields") {
                None | Some(serde_json::Value::Null) => V::A(vec![]),
                Some(f) => V::J(f.clone()),
            },
            // `(null).fields` throws in TS: hand back.
            _ => return Err(crate::rpc::Out::Fallback("ai job without options".into())),
        };
        let V::O(mut f) = kit::obj(r) else { continue };
        f.retain(|(k, _)| k != "options");
        f.push(("fields".into(), fields));
        out.push(V::O(f));
    }
    Ok(V::A(out))
}

/// `themes.templates.assignments` (`templateAssignments`): alternate template use per kind.
pub async fn template_assignments(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let mut out = V::obj();
    for kind in ["product", "collection", "page", "blog", "article"] {
        // rust-api-ok: one of five fixed table names; grouped by suffix (a few rows)
        let rows = query_c(ctx, &format!(r#"select "template_suffix", count(*)::int from "{kind}" where "{kind}"."template_suffix" is not null group by "{kind}"."template_suffix" order by 1"#), &[]).await?;
        let mut by = V::obj();
        for r in &rows {
            let s: Option<String> = r.get(0);
            if let Some(s) = s.filter(|s| !s.is_empty()) {
                by = by.set(&s, r.get::<_, i32>(1) as i64);
            }
        }
        out = out.set(kind, by.build());
    }
    Ok(out.build())
}

/// `customerPrivacy.requests` (`listDataRequests`).
pub async fn privacy_requests(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let status = i.opt_enum("status", &["open", "closed", "all"])?.unwrap_or_else(|| "open".into());
    let (wh, order) = match status.as_str() {
        "open" => (r#" and "data_request"."status" in ('open', 'in_progress')"#, r#""data_request"."due_at" asc"#),
        "closed" => (r#" and "data_request"."status" in ('completed', 'rejected')"#, r#""data_request"."created_at" desc"#),
        _ => ("", r#""data_request"."created_at" desc"#),
    };
    let cols = super::tables::DATA_REQUEST.cols.iter().map(|(k, c)| format!(r#"{c} as "{k}""#)).collect::<Vec<_>>().join(", ");
    // rust-api-ok: generated columns + fixed fragments; at most 500 like TS
    let sql = format!(r#"select {cols}, "customer"."name" as "customerName" from "data_request" left join "customer" on "customer"."id" = "data_request"."customer_id" where "data_request"."store_id" = $1{wh} order by {order}, "data_request"."number" desc limit 500"#);
    kit::list(ctx, &sql, &[&ctx.scope.member.store_id]).await
}

/// `customerPrivacy.audit` (`listPrivacyEvents`): newest 200, optionally one customer's.
pub async fn privacy_audit(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let customer = i.opt_uuid("customerId")?.map(|s| id(&s)).transpose()?;
    let base = r#"select "id" as "id", "action" as "action", "actor_type" as "actorType", "actor_label" as "actorLabel", "data_request_id" as "dataRequestId", "customer_id" as "customerId", "detail" as "detail", "created_at" as "createdAt" from "privacy_audit_event" where "privacy_audit_event"."store_id" = $1"#;
    match customer {
        // rust-api-ok: fixed fragments; at most 200 like TS
        Some(c) => kit::list(ctx, &format!(r#"{base} and "privacy_audit_event"."customer_id" = $2 order by "privacy_audit_event"."created_at" desc, "privacy_audit_event"."id" desc limit 200"#), &[&ctx.scope.member.store_id, &c]).await,
        // rust-api-ok: fixed fragments; at most 200 like TS
        None => kit::list(ctx, &format!(r#"{base} order by "privacy_audit_event"."created_at" desc, "privacy_audit_event"."id" desc limit 200"#), &[&ctx.scope.member.store_id]).await,
    }
}

fn int_item(min: i64, max: i64) -> impl Fn(&serde_json::Value) -> Option<i64> {
    // `z.number().int()`: 3 and 3.0 are the same number in JSON.
    move |v| v.as_f64().filter(|f| f.fract() == 0.0 && (min as f64..=max as f64).contains(f)).map(|f| f as i64)
}

const HAS_PHOTOS: &str = r#"exists (select 1 from "review_media" rm where rm.review_id = "review"."id")"#;

/// `reviews.list` (`listReviews` + `reviewStats`).
pub async fn reviews_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, 10_000)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(20);
    let q = i.opt_str("q", 0, 200)?;
    let status = i.opt_enum("status", &["pending", "published", "hidden"])?;
    let rating = i.opt_int("rating", 1, 5)?;
    let product = i.opt_uuid("productId")?.map(|s| id(&s)).transpose()?;
    let photos = i.opt_bool("hasPhotos")?;
    let ratings = i.opt_arr("ratings", 0, 5, int_item(1, 5))?;
    let products = i.opt_arr("productIds", 0, 200, super::input::uuid_item)?;
    let sources = i.opt_arr("sources", 0, 2, super::input::enum_item(&["storefront", "judgeme"]))?;
    let verified = i.opt_bool("verifiedBuyer")?;
    let featured = i.opt_bool("featured")?;
    let replied = i.opt_bool("replied")?;
    let from = i.opt_iso("createdFrom")?;
    let to = i.opt_iso("createdTo")?;
    kit::require_app(ctx, "reviews", "Install the Reviews app first").await?;
    let at = |v: String| DateTime::parse_from_rfc3339(&v).map(|d| d.with_timezone(&Utc)).map_err(|_| super::bad_input("date"));
    let mut s = Sql::default();
    let mut w: Vec<String> = vec![];
    if let Some(x) = status {
        w.push(format!(r#""review"."status" = {}"#, s.p(x)));
    }
    if let Some(x) = rating {
        w.push(format!(r#""review"."rating" = {}"#, s.p(x as i32)));
    }
    if let Some(x) = product {
        w.push(format!(r#""review"."product_id" = {}"#, s.p(x)));
    }
    match photos {
        Some(true) => w.push(HAS_PHOTOS.into()),
        Some(false) => w.push(format!("not {HAS_PHOTOS}")),
        None => {}
    }
    if let Some(x) = ratings.filter(|x| !x.is_empty()) {
        w.push(format!(r#""review"."rating" = any({})"#, s.p(x.into_iter().map(|n| n as i32).collect::<Vec<i32>>())));
    }
    if let Some(x) = products.filter(|x| !x.is_empty()) {
        let ids: Vec<uuid::Uuid> = x.iter().filter_map(|u| u.parse().ok()).collect();
        w.push(format!(r#""review"."product_id" = any({})"#, s.p(ids)));
    }
    if let Some(x) = sources.filter(|x| !x.is_empty()) {
        w.push(format!(r#""review"."source" = any({})"#, s.p(x)));
    }
    if let Some(x) = verified {
        w.push(format!(r#""review"."verified_buyer" = {}"#, s.p(x)));
    }
    if let Some(x) = featured {
        w.push(format!(r#""review"."featured" = {}"#, s.p(x)));
    }
    match replied {
        Some(true) => w.push(r#"coalesce("review"."reply", '') <> ''"#.into()),
        Some(false) => w.push(r#"not coalesce("review"."reply", '') <> ''"#.into()),
        None => {}
    }
    if let Some(f) = from {
        w.push(format!(r#""review"."created_at" >= {}"#, s.p(at(f)?)));
    }
    if let Some(t) = to {
        w.push(format!(r#""review"."created_at" < {}"#, s.p(at(t)?)));
    }
    if let Some(q) = q.filter(|q| !q.is_empty()) {
        let like = format!("%{q}%");
        let a = s.p(like.clone());
        let b = s.p(like.clone());
        let c = s.p(like.clone());
        let d = s.p(like);
        w.push(format!(r#"("review"."title" ilike {a} or "review"."body" ilike {b} or "review"."reviewer_name" ilike {c} or "product"."title" ilike {d})"#));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let n = s.refs().len();
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let refs = s.refs();
    // rust-api-ok: fixed fragments with placeholders; one page (perPage <= 100)
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: fixed fragments with placeholders; one page as TS pages it
            r#"select "review"."id" as "id", "review"."product_id" as "productId", "product"."title" as "productTitle",
                 (select m.url from "product_media" pm join "media" m on m.id = pm.media_id where pm.product_id = "product"."id" order by pm.position asc limit 1) as "productImage",
                 "review"."rating" as "rating", "review"."title" as "title", "review"."body" as "body", "review"."reviewer_name" as "reviewerName", "review"."verified_buyer" as "verifiedBuyer", "review"."featured" as "featured", "review"."status" as "status", "review"."source" as "source", {HAS_PHOTOS} as "hasPhotos", "review"."created_at" as "createdAt"
               from "review" left join "product" on "product"."id" = "review"."product_id"{wh}
               order by "review"."created_at" desc, "review"."id" desc limit {lim} offset {off}"#
        ),
        &refs,
    )
    .await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total: i32 = query_c(ctx, &format!(r#"select count(*)::int from "review" left join "product" on "product"."id" = "review"."product_id"{wh}"#), &refs[..n]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let st = query_c(
        ctx,
        &format!(
            // rust-api-ok: fixed fragments with placeholders; one page as TS pages it
            r#"select count(*)::int, count(*) filter (where "review"."status" = 'pending')::int, count(*) filter (where "review"."status" = 'published')::int, count(*) filter (where "review"."status" = 'hidden')::int, avg("review"."rating") filter (where "review"."status" = 'published')::float, count(*) filter (where {HAS_PHOTOS})::int from "review""#
        ),
        &[],
    )
    .await?;
    let r0 = st.first();
    let g = |k: usize| r0.map(|r| r.get::<_, i32>(k) as i64).unwrap_or(0);
    let avg: Option<f64> = r0.and_then(|r| r.get(4));
    let stats = V::obj()
        .set("all", g(0))
        .set("pending", g(1))
        .set("published", g(2))
        .set("hidden", g(3))
        .set("average", avg.map(|a| V::F((a * 10.0).round() / 10.0)).unwrap_or(V::Null))
        .set("withPhotos", g(5))
        .build();
    Ok(V::obj().set("rows", V::A(rows.iter().map(kit::obj).collect())).set("total", total as i64).set("stats", stats).build())
}

/// `reviews.questions.list` (`listQuestions`).
pub async fn review_questions(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, 10_000)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(20);
    let status = i.opt_enum("status", &["pending", "published", "hidden"])?;
    let unanswered = i.opt_bool("unanswered")?;
    let product = i.opt_uuid("productId")?.map(|s| id(&s)).transpose()?;
    let q = i.opt_str("q", 0, 200)?;
    kit::require_app(ctx, "reviews", "Install the Reviews app first").await?;
    let mut s = Sql::default();
    let mut w: Vec<String> = vec![];
    if let Some(x) = status {
        w.push(format!(r#""review_question"."status" = {}"#, s.p(x)));
    }
    if unanswered == Some(true) {
        w.push(r#""review_question"."answer" is null"#.into());
    }
    if let Some(x) = product {
        w.push(format!(r#""review_question"."product_id" = {}"#, s.p(x)));
    }
    if let Some(q) = q.filter(|q| !q.is_empty()) {
        let like = format!("%{q}%");
        let a = s.p(like.clone());
        let b = s.p(like);
        w.push(format!(r#"("review_question"."question" ilike {a} or "product"."title" ilike {b})"#));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    let n = s.refs().len();
    let lim = s.p(per);
    let off = s.p((page - 1) * per);
    let refs = s.refs();
    // rust-api-ok: fixed fragments with placeholders; one page (perPage <= 100)
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: fixed fragments with placeholders; one page as TS pages it
            r#"select "review_question"."id" as "id", "review_question"."question" as "question", "review_question"."asker_name" as "askerName", "review_question"."status" as "status", "review_question"."answer" as "answer", "review_question"."answered_at" as "answeredAt", "review_question"."created_at" as "createdAt", "review_question"."product_id" as "productId", "product"."title" as "productTitle", "product"."handle" as "productHandle"
               from "review_question" inner join "product" on "product"."id" = "review_question"."product_id"{wh}
               order by "review_question"."created_at" desc limit {lim} offset {off}"#
        ),
        &refs,
    )
    .await?;
    // rust-api-ok: the count shares the filter's placeholders (the first n)
    let total: i64 = query_c(ctx, &format!(r#"select count(*) from "review_question" inner join "product" on "product"."id" = "review_question"."product_id"{wh}"#), &refs[..n]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    // rust-api-ok: one row per status (three at most)
    let by = query_c(ctx, r#"select "status", count(*) from "review_question" group by "review_question"."status""#, &[]).await?;
    let mut counts = vec![("pending", 0i64), ("published", 0), ("hidden", 0)];
    for r in &by {
        let st: String = r.get(0);
        let n: i64 = r.get(1);
        match counts.iter_mut().find(|(k, _)| *k == st) {
            Some(c) => c.1 = n,
            None => return Err(crate::rpc::Out::Fallback("question status outside the three".into())),
        }
    }
    let open: i64 = query_c(ctx, r#"select count(*) from "review_question" where "review_question"."answer" is null and "review_question"."status" <> 'hidden'"#, &[]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let mut c = V::obj();
    for (k, n) in counts {
        c = c.set(k, n);
    }
    Ok(V::obj().set("rows", V::A(rows.iter().map(kit::obj).collect())).set("total", total).set("counts", c.build()).set("unanswered", open).build())
}

/// `inbox.counts` (`inboxCounts`): one number per Inbox view, "mine" for the signed-in member.
pub async fn inbox_counts(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::require_app(ctx, "inbox", "Install the Inbox app first").await?;
    let me = ctx.session.user_id.clone();
    kit::one(
        ctx,
        r#"select count(*) filter (where "status" = 'open')::int as "open", count(*) filter (where "status" = 'open' and "needs_human")::int as "needs_person", count(*) filter (where "status" = 'open' and "assignee_user_id" = $1)::int as "mine", count(*) filter (where "status" = 'open' and "assignee_user_id" is null)::int as "unassigned", count(*) filter (where "status" = 'closed')::int as "closed", count(*) filter (where "status" in ('open', 'closed'))::int as "all", count(*) filter (where "status" = 'blocked')::int as "blocked", count(*) filter (where "status" = 'open' and "unread_staff" > 0)::int as "unread" from "inbox_conversation""#,
        &[&me],
    )
    .await
}

const IMPORT_RESOURCES: &[&str] = &[
    "products", "collections", "customers", "orders", "pages", "articles", "menus", "redirects", "files", "metaobjects", "metafields", "discounts", "gift_cards", "store_credit",
];

/// `shopifyImport.issues` (`listIssues`): one run's problems, a page at a time.
pub async fn import_issues(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let run = id(&i.uuid("runId")?)?;
    let page = i.opt_int("page", 1, 10_000)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(50);
    let resource = i.opt_enum("resource", IMPORT_RESOURCES)?;
    kit::require_app(ctx, "shopify-import", "Install the Shopify importer first").await?;
    let off = (page - 1) * per;
    let (total, rows) = match resource {
        Some(r) => (
            kit::int(ctx, r#"select count(*)::int from "shopify_import_issue" where ("shopify_import_issue"."run_id" = $1 and "shopify_import_issue"."resource" = $2)"#, &[&run, &r]).await?,
            // rust-api-ok: one page (perPage <= 100)
            kit::rows(ctx, r#"select "id" as "id", "resource" as "resource", "row" as "row", "ref" as "ref", "message" as "message" from "shopify_import_issue" where ("shopify_import_issue"."run_id" = $1 and "shopify_import_issue"."resource" = $2) order by "shopify_import_issue"."row" asc, "shopify_import_issue"."created_at" asc, "shopify_import_issue"."id" asc limit $3 offset $4"#, &[&run, &r, &per, &off]).await?,
        ),
        None => (
            kit::int(ctx, r#"select count(*)::int from "shopify_import_issue" where "shopify_import_issue"."run_id" = $1"#, &[&run]).await?,
            // rust-api-ok: one page (perPage <= 100)
            kit::rows(ctx, r#"select "id" as "id", "resource" as "resource", "row" as "row", "ref" as "ref", "message" as "message" from "shopify_import_issue" where "shopify_import_issue"."run_id" = $1 order by "shopify_import_issue"."row" asc, "shopify_import_issue"."created_at" asc, "shopify_import_issue"."id" asc limit $2 offset $3"#, &[&run, &per, &off]).await?,
        ),
    };
    Ok(kit::page(rows, total))
}

/// `forms.submissions.list`: the latest 200 contact form messages, extra fields in the text.
pub async fn form_submissions(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::require_app(ctx, "forms", "Install the Forms app first").await?;
    let rows = query_c(ctx, r#"select "id", "name", "email", "phone", "body", "fields", "path", "created_at" from "contact_message" order by "contact_message"."created_at" desc limit 200"#, &[]).await?;
    let mut out = Vec::new();
    for r in &rows {
        let body: String = r.get("body");
        let fields: String = r.get("fields");
        let mut parts: Vec<String> = vec![];
        if !body.is_empty() {
            parts.push(body);
        }
        if let Ok(serde_json::Value::Object(o)) = serde_json::from_str::<serde_json::Value>(&fields) {
            for (k, v) in o {
                // JS lists integer-like keys first: hand back rather than reorder.
                if !k.is_empty() && k.chars().all(|c| c.is_ascii_digit()) {
                    return Err(crate::rpc::Out::Fallback("form field with a number key".into()));
                }
                if let serde_json::Value::String(s) = v {
                    let line = format!("{k}: {s}");
                    parts.push(line);
                }
            }
        } else if serde_json::from_str::<serde_json::Value>(&fields).is_err() {
            // JSON.parse and serde differ on edge cases (big numbers, lone surrogates): only plain failures are equal.
            if !fields.trim().is_empty() && fields.trim_start().starts_with('{') {
                return Err(crate::rpc::Out::Fallback("form fields TS may read differently".into()));
            }
        }
        out.push(
            V::obj()
                .set("id", cell(r, 0))
                .set("name", cell(r, 1))
                .set("email", cell(r, 2))
                .set("phone", cell(r, 3))
                .set("text", parts.join("\n"))
                .set("path", cell(r, 6))
                .set("createdAt", cell(r, 7))
                .build(),
        );
    }
    Ok(V::A(out))
}

/// `search.synonyms.get` (`getSearchSynonyms` + `cleanSynonymGroups`).
pub async fn search_synonyms(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::require_app(ctx, "search", "Install the Search & discovery app first").await?;
    let row = super::query_opt_c(ctx, r#"select "preferences" -> 'searchSynonyms' from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Option<serde_json::Value> = row.and_then(|r| r.get(0));
    let trim = super::input::js_trim;
    let groups: Option<Vec<Vec<String>>> = match raw.unwrap_or(serde_json::json!([])) {
        serde_json::Value::Array(gs) if gs.len() <= 200 => gs
            .iter()
            .map(|g| match g {
                serde_json::Value::Array(ws) if ws.len() <= 20 => ws
                    .iter()
                    .map(|w| match w {
                        serde_json::Value::String(s) => {
                            let t = trim(s);
                            let n = t.encode_utf16().count();
                            (1..=60).contains(&n).then(|| t.to_string())
                        }
                        _ => None,
                    })
                    .collect::<Option<Vec<String>>>(),
                _ => None,
            })
            .collect(),
        _ => None,
    };
    let js_space = |c: char| c.is_whitespace() || c == '\u{feff}';
    let mut out = Vec::new();
    for g in groups.unwrap_or_default() {
        let mut words: Vec<String> = Vec::new();
        for w in g {
            let lower = trim(&w).to_lowercase();
            let mut norm = String::new();
            let mut in_space = false;
            for c in lower.chars() {
                if js_space(c) {
                    if !in_space {
                        norm.push(' ');
                    }
                    in_space = true;
                } else {
                    norm.push(c);
                    in_space = false;
                }
            }
            if !norm.is_empty() && !words.contains(&norm) {
                words.push(norm);
            }
        }
        if words.len() >= 2 {
            out.push(V::A(words.into_iter().map(V::S).collect()));
        }
    }
    Ok(V::A(out))
}
