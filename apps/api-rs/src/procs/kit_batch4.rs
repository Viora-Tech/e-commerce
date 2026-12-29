//! Kit batch 4 (bulk round, 25 Dec): app settings views, Inbox, documents, AI runs, blog and
//! social counts. Paths whose TS answer needs logic not ported here (rich-text excerpts, URL
//! normalising, suggestion clamps) hand back to TS instead of guessing.
use super::zparse::{parse_fieldwise, parse_or};
use super::{bad_input, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn precondition(msg: &'static str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

/// `store.apps` parsed (`parseAppsSettings`), then whether `app` is installed and its raw entry.
pub(super) async fn app_entry(ctx: &Ctx<'_>, app: &str) -> R<(bool, Value)> {
    let row = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let apps = parse_or(zprog!("apps_settings"), &raw, &json!({})).map_err(hand_back)?;
    let installed = apps.get("installed").and_then(Value::as_array).is_some_and(|xs| xs.iter().any(|x| x.as_str() == Some(app)));
    let entry = apps.get("settings").and_then(|s| s.get(app)).cloned().unwrap_or(Value::Null);
    Ok((installed, entry))
}

// ---- Inbox -------------------------------------------------------------------------------

/// `inboxState`: installed (else 412), settings (`parseInboxSettings`, field by field) and zone.
pub(super) async fn inbox_state(ctx: &Ctx<'_>) -> R<(Value, String)> {
    let (installed, raw) = app_entry(ctx, "inbox").await?;
    if !installed {
        return Err(precondition("Install the Inbox app first"));
    }
    let raw = if raw.is_null() { json!({}) } else { raw };
    let settings = parse_fieldwise(zprog!("inbox_settings"), &raw, konst!("inbox_default_settings")).map_err(hand_back)?;
    let tz: Option<String> = query_opt_c(ctx, r#"select "timezone" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    Ok((settings, tz.unwrap_or_else(|| "Asia/Kolkata".into())))
}

/// `inbox.settings.get`.
pub async fn inbox_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (settings, tz) = inbox_state(ctx).await?;
    Ok(V::J(json!({ "settings": settings, "timeZone": tz })))
}

/// `inbox.training.progress`: `trainingProgress(examples)` plus the active product count.
pub async fn inbox_training_progress(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (settings, _) = inbox_state(ctx).await?;
    let examples = settings.pointer("/training/examples").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut counts = serde_json::Map::new();
    for c in konst!("inbox_training_categories").as_array().into_iter().flatten() {
        counts.insert(c.as_str().unwrap_or_default().to_string(), json!(0));
    }
    for e in &examples {
        let Some(c) = e.get("category").and_then(Value::as_str) else { return Err(hand_back("training example without a category")) };
        let Some(n) = counts.get_mut(c) else { return Err(hand_back("training category not in the list")) };
        *n = json!(n.as_i64().unwrap_or(0) + 1);
    }
    let per = konst!("inbox_training_per_level").as_i64().unwrap_or(10);
    let total = examples.len() as i64;
    // rust-api-ok: one count over the store's products
    let active: i64 = query_c(ctx, r#"select count(*)::int8 from "product" where "product"."status" = 'active'"#, &[]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    Ok(V::J(json!({ "counts": counts, "total": total, "level": total / per + 1, "intoLevel": total % per, "activeProducts": active })))
}

// ---- Documents ---------------------------------------------------------------------------

const DOCUMENT_KINDS: [&str; 3] = ["packing_slip", "pick_list", "invoice"];

/// `documents.get` (`getDocumentTemplate`): the merchant's HTML for the kind, else the default.
pub async fn documents_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let kind = i.opt_enum("kind", &DOCUMENT_KINDS)?.ok_or_else(|| bad_input("kind"))?;
    let row = query_opt_c(ctx, r#"select "html", "updated_at" from "document_template" where "document_template"."kind" = $1 limit 1"#, &[&kind]).await?;
    let default = konst!("document_templates").get(&kind).cloned().unwrap_or(Value::Null);
    Ok(match row {
        None => V::obj().set("kind", kind).set("html", V::J(default)).set("custom", false).set("updatedAt", V::Null).build(),
        Some(r) => {
            let html: Option<String> = r.get(0);
            V::obj()
                .set("kind", kind)
                .set("html", html.map(V::S).unwrap_or(V::J(default)))
                .set("custom", true)
                .set("updatedAt", super::cell(&r, 1))
                .build()
        }
    })
}

/// `documents.templates`: every kind (the merchant's HTML or the default), the store header
/// they print (`documentStore`) and whether the GST invoices app owns invoices.
pub async fn documents_templates(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let rows = query_c(ctx, r#"select "kind", "html", "updated_at" from "document_template""#, &[]).await?;
    let mut templates = Vec::new();
    for kind in DOCUMENT_KINDS {
        let default = konst!("document_templates").get(kind).cloned().unwrap_or(Value::Null);
        let row = rows.iter().find(|r| r.get::<_, String>(0) == kind);
        templates.push(match row {
            None => V::obj().set("kind", kind).set("html", V::J(default)).set("custom", false).set("updatedAt", V::Null).build(),
            Some(r) => V::obj()
                .set("kind", kind)
                .set("html", r.get::<_, Option<String>>(1).map(V::S).unwrap_or(V::J(default)))
                .set("custom", true)
                .set("updatedAt", super::cell(r, 2))
                .build(),
        });
    }
    let s = query_opt_c(ctx, r#"select "name", "contact_email", "contact_phone", "address", "gstin" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let (name, email, phone, addr, gstin) = match &s {
        Some(r) => (r.get::<_, Option<String>>(0), r.get::<_, Option<String>>(1), r.get::<_, Option<String>>(2), r.get::<_, Option<Value>>(3), r.get::<_, Option<String>>(4)),
        None => (None, None, None, None, None),
    };
    // StoreAddressSchema.safeParse(s.address ?? {}), then line1, line2, city, "State PIN".
    let a = addr.filter(|v| !v.is_null()).unwrap_or_else(|| json!({}));
    let parsed = super::pdf_po::addr_fields(&a, &[("line1", 200), ("line2", 200), ("city", 100), ("state", 100), ("pincode", usize::MAX), ("country", 2)])
        .filter(|_| !matches!(a.get("showInEmails"), Some(v) if !v.is_boolean()));
    let address = parsed
        .map(|p| {
            let st = &p[3];
            let state = konst!("indian_state_names").get(st.to_uppercase()).and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| st.clone());
            let tail = [state, p[4].clone()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" ");
            [p[0].clone(), p[1].clone(), p[2].clone(), tail].into_iter().filter(|x| !x.trim().is_empty()).collect::<Vec<_>>().join(", ")
        })
        .filter(|x| !x.is_empty());
    let gst_app = super::kit::installed(ctx).await?.iter().any(|a| a == "gst-invoices");
    Ok(V::obj()
        .set("templates", V::A(templates))
        .set(
            "store",
            V::obj()
                .set("name", name.unwrap_or_default())
                .set("email", email.map(V::S).unwrap_or(V::Null))
                .set("phone", phone.map(V::S).unwrap_or(V::Null))
                .set("address", address.map(V::S).unwrap_or(V::Null))
                .set("gstin", gstin.map(V::S).unwrap_or(V::Null))
                .build(),
        )
        .set("gstApp", gst_app)
        .build())
}

// ---- Connector apps (Chatwoot, GrowthBook, Umami) ----------------------------------------
// Their views derive flags from a normalised address; with no address saved every derived
// flag is off, which is all Rust answers. A saved address hands back to TS.

// ---- AI runs -----------------------------------------------------------------------------

/// `ai.bulkJob` (`getAiJob`): the run and its items. An item with a suggestion hands back
/// (`clampProductCopy` / keyword parsing stay on TS).
pub async fn ai_bulk_job(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("id")?;
    let job = query_opt_c(
        ctx,
        r#"select "id"::text, "status", "options", "total"::int8, "done"::int8, "failed"::int8, "error", "created_at", "finished_at" from "ai_job" where "ai_job"."id" = $1::text::uuid and "ai_job"."kind" = 'productCopy'"#,
        &[&id],
    )
    .await?;
    let Some(job) = job else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "That AI run was not found."))) };
    // rust-api-ok: one run's items (BULK_MAX products at most)
    let rows = query_c(
        ctx,
        r#"select i."id"::text, i."product_id"::text, p."title", i."status", i."error", i."suggestion" is not null, p."seo_title", p."seo_description", p."seo_keywords", p."tags" from "ai_job_item" i inner join "product" p on p."id" = i."product_id" where i."job_id" = $1::text::uuid order by i."position" asc"#,
        &[&id],
    )
    .await?;
    let mut items = Vec::new();
    for r in &rows {
        if r.get::<_, bool>(5) {
            return Err(hand_back("AI run item with a suggestion: clamping stays on TS"));
        }
        items.push(
            V::obj()
                .set("id", super::cell(r, 0))
                .set("productId", super::cell(r, 1))
                .set("title", super::cell(r, 2))
                .set("status", super::cell(r, 3))
                .set("error", super::cell(r, 4))
                .set("suggestion", V::Null)
                .set("keywords", V::Null)
                .set("current", V::obj().set("seoTitle", super::cell(r, 6)).set("seoDescription", super::cell(r, 7)).set("seoKeywords", super::cell(r, 8)).set("tags", super::cell(r, 9)).build())
                .build(),
        );
    }
    Ok(V::obj()
        .set("id", super::cell(&job, 0))
        .set("status", super::cell(&job, 1))
        .set("options", super::cell(&job, 2))
        .set("total", super::cell(&job, 3))
        .set("done", super::cell(&job, 4))
        .set("failed", super::cell(&job, 5))
        .set("error", super::cell(&job, 6))
        .set("createdAt", super::cell(&job, 7))
        .set("finishedAt", super::cell(&job, 8))
        .set("items", V::A(items))
        .build())
}

// ---- Blog --------------------------------------------------------------------------------

/// `blog.recent`: Rust answers only when no post matches (the card excerpt and date label
/// need TS's rich-text and Intl formatting).
pub async fn blog_recent(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let handle = i.opt_raw_str("blogHandle", 200)?.filter(|h| !h.is_empty());
    let tag = i.opt_raw_str("tag", 200)?.filter(|t| !t.is_empty());
    i.opt_int("limit", 1, 12)?.ok_or_else(|| bad_input("limit"))?;
    let any = query_opt_c(
        ctx,
        r#"select 1 from "article" a inner join "blog" b on b."id" = a."blog_id" inner join "store" s on s."id" = a."store_id" where a."status" <> 'draft' and a."published_at" is not null and a."published_at" <= now() and ($1::text is null or b."handle" = $1) and ($2::text is null or $2 = any(a."tags")) limit 1"#,
        &[&handle, &tag],
    )
    .await?;
    if any.is_some() {
        return Err(hand_back("blog posts match: card excerpts stay on TS"));
    }
    Ok(V::A(vec![]))
}

// ---- Social posting ----------------------------------------------------------------------

/// `TAB_STATUSES` in plugin-social/src/queue.ts (not exported).
const SOCIAL_TABS: [(&str, &[&str]); 4] = [
    ("scheduled", &["draft", "scheduled", "publishing"]),
    ("needs_approval", &["needs_approval"]),
    ("published", &["published", "partly_failed"]),
    ("failed", &["failed", "partly_failed"]),
];

/// `social.stats` (`socialStats`). The month starts at local midnight of the server's zone, as
/// `new Date(y, m, 1)` does in TS.
pub async fn social_stats(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (installed, _) = app_entry(ctx, "social").await?;
    if !installed {
        return Err(precondition("Install the Social posting app first"));
    }
    let now = chrono::Local::now();
    let month_start = chrono::TimeZone::with_ymd_and_hms(&chrono::Local, chrono::Datelike::year(&now), chrono::Datelike::month(&now), 1, 0, 0, 0)
        .earliest()
        .ok_or_else(|| hand_back("no local month start"))?
        .with_timezone(&chrono::Utc)
        .to_rfc3339();
    // rust-api-ok: four counts over the store's social posts
    let r = query_c(
        ctx,
        r#"select
            (select count(*)::int8 from "social_post_target" t where t."status" = 'published' and t."published_at" >= ($1::text)::timestamptz),
            (select count(*)::int8 from "social_post_target" t where t."status" = 'failed' and t."updated_at" >= now() - interval '30 days'),
            (select count(*)::int8 from "social_post_target" t where t."status" = 'ready_manual')"#,
        &[&month_start],
    )
    .await?;
    let r = r.first().ok_or_else(|| hand_back("no counts row"))?;
    // rust-api-ok: one count per post status
    let by = query_c(ctx, r#"select "status", count(*)::int8 from "social_post" group by "status""#, &[]).await?;
    let n = |st: &str| -> i64 { by.iter().find(|x| x.get::<_, String>(0) == st).map(|x| x.get::<_, i64>(1)).unwrap_or(0) };
    let mut tabs = serde_json::Map::new();
    for (tab, sts) in SOCIAL_TABS {
        tabs.insert(tab.into(), json!(sts.iter().map(|x| n(x)).sum::<i64>()));
    }
    Ok(V::J(json!({
        "tabs": tabs,
        "publishedThisMonth": r.get::<_, i64>(0),
        "scheduled": n("scheduled") + n("publishing"),
        "needsApproval": n("needs_approval"),
        "failed": r.get::<_, i64>(1),
        "readyOnX": r.get::<_, i64>(2),
    })))
}

/// Hand back when two neighbours share the sort key: Postgres may order ties either way, so TS
/// and Rust could list them differently.
fn no_ties(keys: impl IntoIterator<Item = String>, what: &str) -> R<()> {
    let mut last: Option<String> = None;
    for k in keys {
        if last.as_deref() == Some(k.as_str()) {
            return Err(hand_back(format!("{what}: equal sort keys")));
        }
        last = Some(k);
    }
    Ok(())
}

// ---- Theme templates ---------------------------------------------------------------------

/// `themes.templates.loopSources` (`loadLoopCatalog`).
pub async fn loop_sources(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // rust-api-ok: the store's storefront-visible content types (a handful)
    let types = query_c(ctx, r#"select "type", "name", "fields" from "metaobject_definition" where "metaobject_definition"."storefront_access" = true order by "metaobject_definition"."name" asc"#, &[]).await?;
    no_ties(types.iter().map(|r| r.get::<_, String>(1)), "content types")?;
    // rust-api-ok: every collection's handle and title, as TS reads them
    let cols = query_c(ctx, r#"select "handle", "title" from "collection" order by "collection"."title" asc"#, &[]).await?;
    no_ties(cols.iter().map(|r| r.get::<_, String>(1)), "collections")?;
    let mut out_types = Vec::new();
    for r in &types {
        let fields: Value = r.get(2);
        let Some(fs) = fields.as_array() else { return Err(hand_back("definition fields not a list")) };
        let fs: Vec<Value> = fs.iter().map(|f| json!({ "key": f.get("key"), "name": f.get("name"), "type": f.get("type") })).collect();
        out_types.push(json!({ "type": r.get::<_, String>(0), "name": r.get::<_, String>(1), "fields": fs }));
    }
    let cols: Vec<Value> = cols.iter().map(|r| json!({ "handle": r.get::<_, String>(0), "title": r.get::<_, String>(1) })).collect();
    Ok(V::J(json!({ "types": out_types, "collections": cols })))
}

// ---- Pre-orders --------------------------------------------------------------------------

/// `preorders.campaigns.list` (`campaignSummaries`): every campaign, newest first, with its
/// product count and counted orders / revenue.
pub async fn preorder_campaigns(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::A(preorder_summaries(ctx, None).await?))
}

/// `preorders.campaigns.get` (`getPreorderCampaign`): the summary, its products and members.
pub async fn preorder_campaign_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("id")?;
    let Some(V::O(mut fields)) = preorder_summaries(ctx, Some(id.clone())).await?.pop() else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Campaign not found")));
    };
    // rust-api-ok: one campaign's products
    let rows = query_c(ctx, r#"select "id"::text, 'limit' = any("preorder_own"), "preorder_limit"::int8, "title" from "product" where "product"."preorder_campaign_id" = $1::text::uuid order by "product"."title" asc"#, &[&id]).await?;
    no_ties(rows.iter().map(|r| r.get::<_, String>(3)), "campaign products")?;
    let pids: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
    // rust-api-ok: those products' live variants
    let vars = query_c(ctx, r#"select "id"::text, "product_id"::text, coalesce(("preorder_override"->'enabled') = 'false'::jsonb, false) from "variant" where "variant"."product_id" = any($1::text[]::uuid[]) and "variant"."archived_at" is null"#, &[&pids]).await?;
    let mut members = Vec::new();
    for r in &rows {
        let pid: String = r.get(0);
        let own: Vec<&tokio_postgres::Row> = vars.iter().filter(|v| v.get::<_, String>(1) == pid).collect();
        let on: Vec<String> = own.iter().filter(|v| !v.get::<_, bool>(2)).map(|v| v.get(0)).collect();
        if on.len() > 1 && on.len() < own.len() {
            return Err(hand_back("some variants off: TS lists them in table order"));
        }
        let limit = if r.get::<_, bool>(1) { super::cell(r, 2) } else { V::Null };
        members.push(V::obj().set("productId", pid).set("variantIds", if on.len() == own.len() { V::Null } else { V::A(on.into_iter().map(V::S).collect()) }).set("limit", limit).build());
    }
    fields.push(("productIds".into(), V::A(pids.into_iter().map(V::S).collect())));
    fields.push(("members".into(), V::A(members)));
    Ok(V::O(fields))
}

pub(super) async fn preorder_summaries(ctx: &Ctx<'_>, one: Option<String>) -> R<Vec<V>> {
    // rust-api-ok: the store's pre-order campaigns (a few), each with two grouped counts
    let rows = query_c(
        ctx,
        r#"select c."id"::text, c."name", c."status", c."ship_date", c."ships_in_days"::int8, c."limit"::int8, c."payment_mode", c."deposit_paise"::int8, c."deposit_percent"::int8, c."discount_type", c."discount_value"::int8, c."market_ids"::text[], c."location_ids"::text[], c."channels", c."mixed_cart", c."sold_out_in_cart", c."content", c."design", c."updated_at",
            (select count(*)::int8 from "product" p where p."preorder_campaign_id" = c."id"),
            (select count(distinct l."order_id")::int8 from "order_line" l inner join "order" o on o."id" = l."order_id" where l."preorder_campaign_id" = c."id" and o."is_test" = false and o."status" <> 'cancelled' and o."status" <> 'draft'),
            (select coalesce(sum(l."quantity" * l."unit_price_paise"), 0)::int8 from "order_line" l inner join "order" o on o."id" = l."order_id" where l."preorder_campaign_id" = c."id" and o."is_test" = false and o."status" <> 'cancelled' and o."status" <> 'draft'),
            c."created_at"::text
          from "preorder_campaign" c where ($1::text is null or c."id" = $1::text::uuid) order by c."created_at" desc"#,
        &[&one],
    )
    .await?;
    no_ties(rows.iter().map(|r| r.get::<_, String>(22)), "pre-order campaigns")?;
    const KEYS: [&str; 22] = ["id", "name", "status", "shipDate", "shipsInDays", "limit", "paymentMode", "depositPaise", "depositPercent", "discountType", "discountValue", "marketIds", "locationIds", "channels", "mixedCart", "soldOutInCart", "content", "design", "updatedAt", "productCount", "orderCount", "revenuePaise"];
    let mut out = Vec::new();
    for r in &rows {
        let mut o = V::obj();
        for (n, k) in KEYS.iter().enumerate() {
            o = o.set(k, super::cell(r, n));
        }
        out.push(o.build());
    }
    Ok(out)
}

// ---- Inbox numbers and knowledge base ----------------------------------------------------

/// `inbox.metrics` (`inboxMetrics`) for the last `days` days (30 when left out).
pub async fn inbox_metrics(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(true)?;
    let days = i.opt_int("days", 1, 366)?.unwrap_or(30);
    inbox_state(ctx).await?;
    let ms = days * 86_400_000;
    let r = query_c(
        ctx,
        r#"select count(*)::int8, count(c."first_response_at")::int8, percentile_cont(0.5) within group (order by extract(epoch from (c."first_response_at" - c."created_at")) / 60)::float8,
            (select count(*)::int8 from "inbox_message" m where m."created_at" >= now() - ($1::int8 * interval '1 millisecond') and m."sender" in ('shopper', 'staff', 'ai'))
          from "inbox_conversation" c where c."created_at" >= now() - ($1::int8 * interval '1 millisecond')"#,
        &[&ms],
    )
    .await?;
    let r = r.first().ok_or_else(|| hand_back("no metrics row"))?;
    let median: Option<f64> = r.get(2);
    Ok(V::J(json!({
        "conversations": r.get::<_, i64>(0),
        "messages": r.get::<_, i64>(3),
        // Math.round: halves go up.
        "medianFirstResponseMinutes": median.map(|m| (m + 0.5).floor() as i64),
        "answered": r.get::<_, i64>(1),
    })))
}

/// `inbox.knowledge.list`: entries, counts and the imported Shopify facts source.
pub async fn inbox_knowledge(ctx: &Ctx<'_>, _i: In) -> R<V> {
    inbox_state(ctx).await?;
    // rust-api-ok: the store's knowledge base (KNOWLEDGE_ENTRIES_MAX at most)
    let rows = query_c(ctx, r#"select "id"::text, "title", "answer", "published", "position"::int8, "source_metaobject_id"::text, "position"::text || chr(1) || "title" from "inbox_knowledge" order by "position" asc, "title" asc"#, &[]).await?;
    no_ties(rows.iter().map(|r| r.get::<_, String>(6)), "knowledge entries")?;
    let mut entries = Vec::new();
    let (mut published, mut copied) = (0i64, std::collections::HashSet::new());
    for r in &rows {
        let src: Option<String> = r.get(5);
        if r.get::<_, bool>(3) {
            published += 1;
        }
        if let Some(s) = &src {
            copied.insert(s.clone());
        }
        entries.push(json!({ "id": r.get::<_, String>(0), "title": r.get::<_, String>(1), "answer": r.get::<_, String>(2), "published": r.get::<_, bool>(3), "position": r.get::<_, i64>(4), "imported": src.is_some() }));
    }
    // rust-api-ok: the store's content type definitions (a handful)
    let defs = query_c(ctx, r#"select "id"::text, "type", "name" from "metaobject_definition""#, &[]).await?;
    let facts: Vec<String> = defs
        .iter()
        .filter(|d| {
            let name = super::input::js_trim(&d.get::<_, String>(2)).to_lowercase();
            d.get::<_, String>(1).contains("knowledge_base_fact") || name == "knowledge base fact" || name == "knowledge base facts"
        })
        .map(|d| d.get::<_, String>(0))
        .collect();
    if facts.len() > 1 {
        return Err(hand_back("several knowledge facts definitions: TS takes the first in table order"));
    }
    let imported = match facts.first() {
        None => Value::Null,
        Some(def) => {
            // rust-api-ok: one definition's entries (ids only)
            let ids = query_c(ctx, r#"select "id"::text from "metaobject" where "metaobject"."definition_id" = $1::text::uuid"#, &[def]).await?;
            if ids.is_empty() {
                Value::Null
            } else {
                let remaining = ids.iter().filter(|r| !copied.contains(&r.get::<_, String>(0))).count();
                json!({ "definitionId": def, "entries": ids.len(), "remaining": remaining })
            }
        }
    };
    Ok(V::J(json!({ "entries": entries, "counts": { "total": rows.len(), "published": published }, "imported": imported })))
}

// ---- Loyalty -----------------------------------------------------------------------------

async fn loyalty_required(ctx: &Ctx<'_>) -> R<()> {
    if !app_entry(ctx, "loyalty").await?.0 {
        return Err(precondition("Install the Loyalty points app first"));
    }
    Ok(())
}

/// `z.coerce.date().nullable().default(null)`: Rust takes null, absent or an ISO instant;
/// any other shape (numbers, other date spellings) hands back to TS's `new Date(x)`.
fn coerce_date(i: &In, k: &str) -> R<Option<String>> {
    match i.raw().get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => i.opt_iso(k).map_err(|_| hand_back(format!("{k}: a date spelling only TS coerces"))),
    }
}

/// `loyalty.activity` (`loyaltyActivity`): points moves and tier changes, newest first.
pub async fn loyalty_activity(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let before = coerce_date(&i, "before")?;
    let limit = i.opt_int("limit", 1, 100)?.unwrap_or(50).clamp(1, 100);
    loyalty_required(ctx).await?;
    // rust-api-ok: one page of points lines (100 at most)
    let entries = query_c(
        ctx,
        r#"select e."id"::text, e."created_at", e."customer_id"::text, c."name", c."email", e."source", e."status", e."points"::int8, e."reason", floor(extract(epoch from e."created_at") * 1000)::int8
          from "loyalty_entry" e inner join "customer" c on c."id" = e."customer_id"
          where ($1::text is null or e."created_at" < ($1::text)::timestamptz)
          order by e."created_at" desc, e."id" desc limit $2"#,
        &[&before, &limit],
    )
    .await?;
    // rust-api-ok: one page of tier changes (100 at most)
    let tiers = query_c(
        ctx,
        r#"select t."id"::text, t."created_at", t."customer_id"::text, c."name", c."email", f."name", n."name", floor(extract(epoch from t."created_at") * 1000)::int8, t."created_at"::text
          from "loyalty_tier_change" t inner join "customer" c on c."id" = t."customer_id"
          left join "loyalty_tier" f on f."id" = t."from_tier_id" left join "loyalty_tier" n on n."id" = t."to_tier_id"
          where ($1::text is null or t."created_at" < ($1::text)::timestamptz)
          order by t."created_at" desc limit $2"#,
        &[&before, &limit],
    )
    .await?;
    no_ties(tiers.iter().map(|r| r.get::<_, String>(8)), "tier changes")?;
    let mut items: Vec<(i64, V)> = Vec::new();
    for r in &entries {
        let v = V::obj()
            .set("kind", "points")
            .set("id", super::cell(r, 0))
            .set("at", super::cell(r, 1))
            .set("customerId", super::cell(r, 2))
            .set("customerName", super::cell(r, 3))
            .set("customerEmail", super::cell(r, 4))
            .set("source", super::cell(r, 5))
            .set("status", super::cell(r, 6))
            .set("points", super::cell(r, 7))
            .set("reason", super::cell(r, 8))
            .build();
        items.push((r.get(9), v));
    }
    for r in &tiers {
        let v = V::obj()
            .set("kind", "tier")
            .set("id", super::cell(r, 0))
            .set("at", super::cell(r, 1))
            .set("customerId", super::cell(r, 2))
            .set("customerName", super::cell(r, 3))
            .set("customerEmail", super::cell(r, 4))
            .set("fromTier", super::cell(r, 5))
            .set("toTier", super::cell(r, 6))
            .build();
        items.push((r.get(7), v));
    }
    // JS's sort is stable: points lines keep their place before tier changes at the same ms.
    items.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(V::A(items.into_iter().take(limit as usize).map(|x| x.1).collect()))
}

// ---- GST invoices ------------------------------------------------------------------------

/// `gstInvoices.gstNumbers` (`listGstNumbers`): default first, cancelled last, then oldest.
pub async fn gst_numbers(ctx: &Ctx<'_>, _i: In) -> R<V> {
    if !app_entry(ctx, "gst-invoices").await?.0 {
        return Err(precondition("Install the GST invoices app first"));
    }
    // rust-api-ok: the store's GST registrations (one per state at most)
    let rows = query_c(
        ctx,
        // rust-api-ok: the store's GST registrations (one per state at most)
        r#"select "id"::text, "gstin", "is_default", "cancelled_at" is null, "is_default"::text || ("cancelled_at" is not null)::text || "created_at"::text from "gst_registration" order by "is_default" desc, "cancelled_at" is not null, "created_at" asc"#,
        &[],
    )
    .await?;
    no_ties(rows.iter().map(|r| r.get::<_, String>(4)), "GST numbers")?;
    let by_code = konst!("gst_state_by_code");
    let names = konst!("indian_state_names");
    let mut numbers = Vec::new();
    let mut default_id = Value::Null;
    for r in &rows {
        let gstin: String = r.get(1);
        let prefix: String = gstin.encode_utf16().take(2).collect::<Vec<u16>>().iter().map(|u| char::from_u32(*u as u32).unwrap_or('\u{fffd}')).collect();
        let code = by_code.get(&prefix).cloned().unwrap_or(Value::Null);
        let name = code.as_str().and_then(|c| names.get(c)).cloned().unwrap_or(Value::Null);
        let id: String = r.get(0);
        let is_default: bool = r.get(2);
        if is_default && default_id.is_null() {
            default_id = json!(id);
        }
        numbers.push(json!({ "id": id, "gstin": gstin, "stateCode": code, "stateName": name, "isDefault": is_default, "active": r.get::<_, bool>(3) }));
    }
    Ok(V::J(json!({ "numbers": numbers, "defaultId": default_id })))
}

// ---- Search & discovery recommendations -------------------------------------------------

async fn search_required(ctx: &Ctx<'_>) -> R<()> {
    if !app_entry(ctx, "search").await?.0 {
        return Err(precondition("Install the Search & discovery app first"));
    }
    Ok(())
}

/// `search.recommendations.list` (`productsWithPicks`).
pub async fn recommendations_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    search_required(ctx).await?;
    // rust-api-ok: at most 500 products, as TS caps it
    let rows = query_c(
        ctx,
        r#"select p.id::text, p.title, p.handle, p.status::text, count(*) filter (where r.intent = 'related')::int8, count(*) filter (where r.intent = 'complementary')::int8
          from product_recommendation r join product p on p.id = r.product_id
          group by p.id, p.title, p.handle, p.status order by p.title limit 501"#,
        &[],
    )
    .await?;
    no_ties(rows.iter().map(|r| r.get::<_, String>(1)), "recommendation products")?;
    Ok(V::A(
        rows.iter()
            .take(500)
            .map(|r| V::obj().set("id", super::cell(r, 0)).set("title", super::cell(r, 1)).set("handle", super::cell(r, 2)).set("status", super::cell(r, 3)).set("related", super::cell(r, 4)).set("complementary", super::cell(r, 5)).build())
            .collect(),
    ))
}

/// `search.recommendations.get`: the product and its picked rows, null when not in the store.
pub async fn recommendations_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("productId")?;
    search_required(ctx).await?;
    let Some(p) = query_opt_c(ctx, r#"select "id"::text, "title", "handle", "status"::text from "product" where "product"."id" = $1::text::uuid"#, &[&id]).await? else {
        return Ok(V::Null);
    };
    // rust-api-ok: one product's picks (MAX_PICKED_RECOMMENDATIONS per row)
    let rows = query_c(
        ctx,
        r#"select r."intent", p."id"::text, p."title", p."handle", p."status"::text, r."intent" || chr(1) || r."position"::text from "product_recommendation" r inner join "product" p on p."id" = r."recommended_id" where r."product_id" = $1::text::uuid order by r."position" asc"#,
        &[&id],
    )
    .await?;
    let mut keys: Vec<String> = rows.iter().map(|r| r.get::<_, String>(5)).collect();
    keys.sort();
    no_ties(keys, "recommendation picks")?;
    let (mut related, mut complementary) = (Vec::new(), Vec::new());
    for r in &rows {
        let v = V::obj().set("id", super::cell(r, 1)).set("title", super::cell(r, 2)).set("handle", super::cell(r, 3)).set("status", super::cell(r, 4)).build();
        match r.get::<_, String>(0).as_str() {
            "related" => related.push(v),
            "complementary" => complementary.push(v),
            _ => return Err(hand_back("unknown recommendation intent")),
        }
    }
    Ok(V::obj()
        .set("product", V::obj().set("id", super::cell(&p, 0)).set("title", super::cell(&p, 1)).set("handle", super::cell(&p, 2)).set("status", super::cell(&p, 3)).build())
        .set("picks", V::obj().set("related", V::A(related)).set("complementary", V::A(complementary)).build())
        .build())
}

// ---- Quantity breaks ---------------------------------------------------------------------

async fn quantity_breaks_required(ctx: &Ctx<'_>) -> R<()> {
    if !app_entry(ctx, "quantity-breaks").await?.0 {
        return Err(precondition("Install the Quantity breaks app first"));
    }
    Ok(())
}

/// `Math.round` (halves up).
fn js_round(x: f64) -> i64 {
    (x + 0.5).floor() as i64
}

fn num(v: Option<&Value>) -> f64 {
    v.and_then(Value::as_f64).filter(|x| x.is_finite()).unwrap_or(0.0)
}

/// `dealTiers(tiers, texts)`: the stored tiers in the texts' order, each with its words.
fn deal_tiers(tiers: &Value, texts: &Value) -> R<Value> {
    let texts = texts.as_array().cloned().unwrap_or_default();
    let at = |q: &Value| texts.iter().position(|t| t.get("quantity") == Some(q)).map(|p| p as i64).unwrap_or(-1);
    let mut ts: Vec<Value> = match tiers {
        Value::Null => vec![],
        Value::Array(xs) => xs.clone(),
        _ => return Err(hand_back("deal tiers not a list")),
    };
    ts.sort_by_key(|t| at(t.get("quantity").unwrap_or(&Value::Null)));
    let mut out = Vec::new();
    for t in ts {
        let Value::Object(mut o) = t else { return Err(hand_back("deal tier not an object")) };
        let w = usize::try_from(at(o.get("quantity").unwrap_or(&Value::Null))).ok().and_then(|i| texts.get(i));
        for k in ["name", "label", "badge"] {
            let v = w.and_then(|w| w.get(k)).filter(|v| !v.is_null()).cloned().unwrap_or(json!(""));
            o.insert(k.into(), v);
        }
        out.push(Value::Object(o));
    }
    Ok(Value::Array(out))
}

/// The deals as `toRecord` shows them, newest first (or the one `one`).
async fn deal_records(ctx: &Ctx<'_>, one: Option<String>) -> R<Vec<V>> {
    // rust-api-ok: the store's quantity break deals (a few)
    let rows = query_c(
        ctx,
        r#"select q."id"::text, d."id"::text, q."name", d."title", d."applies_to", d."applies_to_ids", d."tier_count_mode" = 'together', d."tiers", q."tier_texts", q."default_quantity"::int8, d."starts_at", d."ends_at",
            case when d."status" <> 'active' then 'paused' when d."ends_at" is not null and d."ends_at" <= now() then 'ended' when d."starts_at" is not null and d."starts_at" > now() then 'scheduled' else 'active' end,
            q."gift", q."addon", q."ab_test", q."created_at", q."updated_at", q."created_at"::text
          from "quantity_break_deal" q inner join "discount" d on d."id" = q."discount_id"
          where ($1::text is null or q."id" = $1::text::uuid) order by q."created_at" desc"#,
        &[&one],
    )
    .await?;
    if one.is_none() {
        no_ties(rows.iter().map(|r| r.get::<_, String>(18)), "deals")?;
    }
    let ids_of = |scope: &str| -> Vec<String> {
        let mut v: Vec<String> = Vec::new();
        for r in rows.iter().filter(|r| r.get::<_, String>(4) == scope) {
            for x in r.get::<_, Value>(5).as_array().into_iter().flatten() {
                if let Some(s) = x.as_str() {
                    if !v.iter().any(|y| y == s) {
                        v.push(s.to_string());
                    }
                }
            }
        }
        v
    };
    let (pids, cids) = (ids_of("products"), ids_of("collections"));
    let mut titles: std::collections::HashMap<String, String> = Default::default();
    if !pids.is_empty() {
        // rust-api-ok: titles of the deals' products
        for r in query_c(ctx, r#"select "id"::text, "title" from "product" where "product"."id"::text = any($1)"#, &[&pids]).await? {
            titles.insert(r.get(0), r.get(1));
        }
    }
    if !cids.is_empty() {
        // rust-api-ok: titles of the deals' collections
        for r in query_c(ctx, r#"select "id"::text, "title" from "collection" where "collection"."id"::text = any($1)"#, &[&cids]).await? {
            titles.insert(r.get(0), r.get(1));
        }
    }
    let mut out = Vec::new();
    for r in &rows {
        let ids: Value = r.get(5);
        let targets: Vec<Value> = ids.as_array().into_iter().flatten().filter_map(|x| x.as_str().and_then(|s| titles.get(s).map(|t| json!({ "id": s, "title": t })))).collect();
        out.push(
            V::obj()
                .set("id", super::cell(r, 0))
                .set("discountId", super::cell(r, 1))
                .set("name", super::cell(r, 2))
                .set("title", super::cell(r, 3))
                .set("appliesTo", super::cell(r, 4))
                .set("appliesToIds", V::J(ids.clone()))
                .set("targets", V::J(Value::Array(targets)))
                .set("together", super::cell(r, 6))
                .set("tiers", V::J(deal_tiers(&r.get::<_, Option<Value>>(7).unwrap_or(Value::Null), &r.get::<_, Value>(8))?))
                .set("defaultQuantity", super::cell(r, 9))
                .set("startsAt", super::cell(r, 10))
                .set("endsAt", super::cell(r, 11))
                .set("state", super::cell(r, 12))
                .set("gift", super::cell(r, 13))
                .set("addon", super::cell(r, 14))
                .set("abTest", super::cell(r, 15))
                .set("createdAt", super::cell(r, 16))
                .set("updatedAt", super::cell(r, 17))
                .build(),
        );
    }
    Ok(out)
}

/// Rows of `uses(from, to)`: (order id, deal id, tiers, amount, total). `from_ms` None = epoch.
async fn deal_uses(ctx: &Ctx<'_>, from_ms: Option<i64>, to_ms: i64) -> R<Vec<(String, Option<String>, Value, f64, f64)>> {
    // rust-api-ok: the store's counted quantity-break uses in the window
    let rows = query_c(
        ctx,
        r#"select u.order_id::text, q.id::text, coalesce(u.tiers, 'null'::jsonb), u.amount_paise::float8, o.total_paise::float8
          from discount_usage u
          join discount d on d.id = u.discount_id and d.managed_by = 'quantity-breaks'
          join "order" o on o.id = u.order_id and o.status in ('open', 'completed') and not o.is_test
          left join quantity_break_deal q on q.discount_id = d.id
          where u.store_id = $1 and u.counted and jsonb_array_length(coalesce(u.tiers, '[]'::jsonb)) > 0
            and o.placed_at >= to_timestamp($2::float8 / 1000) and o.placed_at < to_timestamp($3::float8 / 1000)"#,
        &[&ctx.scope.member.store_id, &(from_ms.unwrap_or(0) as f64), &(to_ms as f64)],
    )
    .await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1), r.get(2), r.get::<_, Option<f64>>(3).unwrap_or(0.0), r.get::<_, Option<f64>>(4).unwrap_or(0.0))).collect())
}

fn added_revenue(tiers: &Value) -> i64 {
    tiers.as_array().into_iter().flatten().fold(0i64, |sum, t| {
        let items = num(t.get("items"));
        if items > 1.0 {
            sum + js_round(((num(t.get("grossPaise")) - num(t.get("amountPaise"))) * (items - 1.0)) / items)
        } else {
            sum
        }
    })
}

/// `perDeal(rows)`, keyed by deal id in first-seen order.
fn per_deal(rows: &[(String, Option<String>, Value, f64, f64)]) -> serde_json::Map<String, Value> {
    let mut out = serde_json::Map::new();
    for (_, deal, tiers, amount, _) in rows {
        let Some(d) = deal else { continue };
        let cur = out.get(d).cloned().unwrap_or(json!({ "orders": 0, "addedPaise": 0, "savedPaise": 0 }));
        let saved = num(cur.get("savedPaise")) + amount;
        out.insert(d.clone(), json!({ "orders": cur["orders"].as_i64().unwrap_or(0) + 1, "addedPaise": cur["addedPaise"].as_i64().unwrap_or(0) + added_revenue(tiers), "savedPaise": js_num(saved) }));
    }
    out
}

/// A JS number as JSON (whole numbers without `.0`).
fn js_num(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 9.0e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// `quantityBreaks.get`: one deal and its numbers since it began.
pub async fn quantity_break_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("id")?;
    quantity_breaks_required(ctx).await?;
    let Some(deal) = deal_records(ctx, Some(id.clone())).await?.pop() else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Deal not found")));
    };
    let uses = deal_uses(ctx, None, now_ms()).await?;
    let numbers = per_deal(&uses).get(&id).cloned().unwrap_or(json!({ "orders": 0, "addedPaise": 0, "savedPaise": 0 }));
    Ok(V::obj().set("deal", deal).set("numbers", V::J(numbers)).build())
}

/// `totals(from, to, rows)` of `quantityBreakStats`.
async fn break_totals(ctx: &Ctx<'_>, from_ms: i64, to_ms: i64, rows: &[(String, Option<String>, Value, f64, f64)]) -> R<Value> {
    let r = query_c(
        ctx,
        r#"with o as (
            select id, total_paise, placed_at from "order"
            where store_id = $1 and status in ('open', 'completed') and not is_test
              and placed_at >= to_timestamp($2::float8 / 1000) and placed_at < to_timestamp($3::float8 / 1000)
          ), deals as (
            select d.applies_to, d.applies_to_ids, d.ends_at, coalesce(d.starts_at, q.created_at) as since
            from quantity_break_deal q join discount d on d.id = q.discount_id
            where d.status = 'active'
          )
          select count(*)::float8, coalesce(sum(o.total_paise), 0)::float8,
            (count(*) filter (where exists (
              select 1 from order_line l join variant v on v.id = l.variant_id
              join deals on o.placed_at >= deals.since and (deals.ends_at is null or o.placed_at < deals.ends_at)
                and (deals.applies_to = 'all'
                  or (deals.applies_to = 'products' and deals.applies_to_ids ? v.product_id::text)
                  or (deals.applies_to = 'collections' and exists (
                    select 1 from collection_product cp
                    where cp.product_id = v.product_id and deals.applies_to_ids ? cp.collection_id::text)))
              where l.order_id = o.id and not l.gift_card
            )))::float8
          from o"#,
        &[&ctx.scope.member.store_id, &(from_ms as f64), &(to_ms as f64)],
    )
    .await?;
    let r = r.first().ok_or_else(|| hand_back("no totals row"))?;
    let (orders, total, eligible_all): (f64, f64, f64) = (r.get(0), r.get(1), r.get(2));
    let mut paid: Vec<(String, f64)> = Vec::new();
    for (oid, _, _, _, t) in rows {
        match paid.iter_mut().find(|(o, _)| o == oid) {
            Some(e) => e.1 = *t,
            None => paid.push((oid.clone(), *t)),
        }
    }
    let with_tier: f64 = paid.iter().map(|x| x.1).sum();
    let size = paid.len() as f64;
    let without = orders - size;
    let average = |sum: f64, count: f64| if count > 0.0 { json!(js_round(sum / count)) } else { Value::Null };
    let eligible = eligible_all.max(size);
    Ok(json!({
        "orders": js_num(orders),
        "tierOrders": paid.len(),
        "addedPaise": rows.iter().map(|r| added_revenue(&r.2)).sum::<i64>(),
        "savedPaise": js_num(rows.iter().map(|r| r.3).sum::<f64>()),
        "averageWithPaise": average(with_tier, size),
        "averageWithoutPaise": average(total - with_tier, without),
        "eligibleOrders": js_num(eligible),
        "takeRate": if eligible > 0.0 { js_num(size / eligible) } else { Value::Null },
    }))
}

/// `quantityBreaks.overview`: every deal and the last 30 days against the 30 before.
pub async fn quantity_breaks_overview(ctx: &Ctx<'_>, _i: In) -> R<V> {
    quantity_breaks_required(ctx).await?;
    let deals = deal_records(ctx, None).await?;
    let now = now_ms();
    let back = |d: i64| now - d * 86_400_000;
    let current = deal_uses(ctx, Some(back(30)), now).await?;
    let previous = deal_uses(ctx, Some(back(60)), back(30)).await?;
    let stats = json!({
        "current": break_totals(ctx, back(30), now, &current).await?,
        "previous": break_totals(ctx, back(60), back(30), &previous).await?,
        "byDeal": per_deal(&current),
    });
    Ok(V::obj().set("deals", V::A(deals)).set("stats", V::J(stats)).build())
}

// ---- GST invoices: the Invoices list ---------------------------------------------------

const GST_DOC_KINDS: [&str; 6] = ["tax_invoice", "credit_note", "packing_slip", "order_confirmation", "receipt_voucher", "refund_voucher"];

pub(super) async fn gst_required(ctx: &Ctx<'_>) -> R<()> {
    if !app_entry(ctx, "gst-invoices").await?.0 {
        return Err(precondition("Install the GST invoices app first"));
    }
    Ok(())
}

/// `Filter` (gst-invoices-selection.ts) as the WHERE of `where(filter)` in reports.ts.
pub(super) fn gst_doc_filter(i: &In, s: &mut super::order_where::Sql) -> R<String> {
    let q = i.opt_raw_str("q", 100)?;
    let kinds: Option<Vec<String>> = match i.raw().get("kind") {
        None => None,
        Some(Value::Array(_)) => Some(i.opt_arr("kind", 0, 6, super::input::enum_item(&GST_DOC_KINDS))?.unwrap_or_default()),
        Some(_) => i.opt_enum("kind", &GST_DOC_KINDS)?.map(|k| vec![k]),
    };
    let status = i.opt_enum("status", &["issued", "cancelled"])?;
    if matches!(i.raw().get("from"), Some(Value::Null)) || matches!(i.raw().get("to"), Some(Value::Null)) {
        return Err(hand_back("null date: z.coerce.date() reads it as 1970"));
    }
    let from = coerce_date(i, "from")?;
    let to = coerce_date(i, "to")?;
    let gst: Option<Option<String>> = match i.raw().get("gstRegistrationId") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(_) => Some(i.opt_uuid("gstRegistrationId")?),
    };
    let exports = i.opt_bool("exportsOnly")?.unwrap_or(false);
    let source = i.opt_enum("source", &["koomerce", "external"])?;
    let mut w = vec![r#""invoice"."status" <> 'draft'"#.to_string()];
    match gst {
        None => {}
        Some(None) => w.push(r#""invoice"."gst_registration_id" is null"#.into()),
        Some(Some(g)) => w.push(format!(r#""invoice"."gst_registration_id" = {}::text::uuid"#, s.p(g))),
    }
    if let Some(ks) = kinds.filter(|k| !k.is_empty()) {
        w.push(format!(r#""invoice"."kind" = any({}::text[])"#, s.p(ks)));
    }
    if let Some(st) = status {
        w.push(format!(r#""invoice"."status" = {}"#, s.p(st)));
    }
    if exports {
        w.push(r#""invoice"."supply_type" <> 'domestic'"#.into());
    }
    if let Some(f) = from {
        w.push(format!(r#""invoice"."invoice_date" >= ({}::text)::timestamptz"#, s.p(f)));
    }
    if let Some(t) = to {
        w.push(format!(r#""invoice"."invoice_date" < ({}::text)::timestamptz"#, s.p(t)));
    }
    if let Some(src) = source {
        w.push(format!(r#""invoice"."source" = {}"#, s.p(src)));
    }
    let text = q.as_deref().map(super::input::js_trim).unwrap_or("").to_string();
    if !text.is_empty() {
        let pattern = format!("%{}%", text.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
        let num = regex::Regex::new(r"^#?[\t\n\x0B\x0C\r \u{a0}\u{feff}\u{2028}\u{2029}\u{1680}\u{2000}-\u{200a}\u{202f}\u{205f}\u{3000}]*([0-9]{1,9})$").expect("number").captures(&text).and_then(|c| c[1].parse::<i32>().ok());
        let p = s.p(pattern);
        let mut ors = vec![format!(r#""invoice"."number" ilike {p}"#), format!(r#""invoice"."buyer_name" ilike {p}"#), format!(r#""invoice"."buyer_gstin" ilike {p}"#), format!(r#""invoice"."snapshot"->'order'->>'name' ilike {p}"#)];
        if let Some(n) = num {
            ors.push(format!(r#"exists (select 1 from "order" where "order"."id" = "invoice"."order_id" and "order"."number" = {})"#, s.p(n)));
        }
        w.push(format!("({})", ors.join(" or ")));
    }
    Ok(w.join(" and "))
}

/// `gstInvoices.list` (`listDocuments`): one page of issued and cancelled documents.
pub async fn gst_documents(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let mut s = super::order_where::Sql::default();
    let w = gst_doc_filter(&i, &mut s)?;
    let (by, desc) = match i.raw().get("sort") {
        None => ("date".to_string(), true),
        Some(Value::Object(o)) => {
            let by = o.get("by").and_then(Value::as_str).filter(|b| ["date", "number", "total"].contains(b)).ok_or_else(|| bad_input("sort"))?;
            let d = o.get("desc").and_then(Value::as_bool).ok_or_else(|| bad_input("sort"))?;
            (by.to_string(), d)
        }
        Some(_) => return Err(bad_input("sort")),
    };
    let page = i.opt_int("page", 1, 1000)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 200)?.unwrap_or(25);
    gst_required(ctx).await?;
    let dir = if desc { "desc" } else { "asc" };
    const NUMBER_KEY: &str = r#"coalesce("invoice"."fy_start_year"::bigint * 1000000 + "invoice"."seq", 0)"#;
    const DATE_KEY: &str = r#"coalesce("invoice"."invoice_date", 'epoch'::timestamptz)"#;
    let order = match by.as_str() {
        "number" => format!(r#"{NUMBER_KEY} {dir}, {DATE_KEY} {dir}, "invoice"."id" {dir}"#),
        "total" => format!(r#""invoice"."total_paise" {dir}, {DATE_KEY} {dir}, "invoice"."id" {dir}"#),
        _ => format!(r#"{DATE_KEY} {dir}, {NUMBER_KEY} {dir}, "invoice"."id" {dir}"#),
    };
    // rust-api-ok: the Invoices filter (fixed fragments, values as parameters)
    let total: i64 = query_c(ctx, &format!(r#"select count(*)::int8 from "invoice" where {w}"#), &s.refs()).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let lim = s.p(per + 1);
    let off = s.p((page - 1) * per);
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: one page (200 rows at most) of the Invoices list; offset paging is TS's (page/perPage)
            r#"select "id"::text, "order_id"::text, "kind", "number", "buyer_name", "buyer_gstin", "total_paise", "pdf_status", "source", "printed_at", "status", "reported_period", "issued_at", "invoice_date",
                ("cgst_paise" + "sgst_paise" + "igst_paise")::int8, "snapshot", coalesce(floor(extract(epoch from "invoice_date") * 1000)::int8, 0), {NUMBER_KEY}
              from "invoice" where {w} order by {order} limit {lim}::int8 offset {off}::int8"#
        ),
        &s.refs(),
    )
    .await?;
    const KEYS: [&str; 14] = ["id", "orderId", "kind", "number", "buyerName", "buyerGstin", "totalPaise", "pdfStatus", "source", "printedAt", "status", "reportedPeriod", "issuedAt", "invoiceDate"];
    let mut out = Vec::new();
    for r in rows.iter().take(per as usize) {
        let mut o = V::obj();
        for (n, k) in KEYS.iter().enumerate() {
            o = o.set(k, super::cell(r, n));
        }
        let raw: Value = r.get::<_, Option<Value>>(15).unwrap_or(Value::Null);
        let name = match super::zparse::safe_parse(zprog!("document_snapshot"), &raw) {
            Ok(Some(d)) => d.pointer("/order/name").cloned().unwrap_or(json!("")),
            Ok(None) => json!(""),
            Err(why) => return Err(hand_back(why)),
        };
        out.push(o.set("taxPaise", super::cell(r, 14)).set("orderName", V::J(name)).set("dateKey", super::cell(r, 16)).set("numberKey", super::cell(r, 17)).build());
    }
    Ok(V::obj().set("rows", V::A(out)).set("hasMore", rows.len() as i64 > per).set("total", total).build())
}

/// `gstInvoices.listIds` (`documentIds`, BULK_MAX): matching ids by invoice date.
pub async fn gst_document_ids(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let mut s = super::order_where::Sql::default();
    let w = gst_doc_filter(&i, &mut s)?;
    gst_required(ctx).await?;
    // rust-api-ok: at most 201 ids for "Select all" (BULK_MAX + 1 to see a tie at the edge)
    let rows = query_c(ctx, &format!(r#"select "id"::text, coalesce("invoice_date"::text, '') from "invoice" where {w} order by "invoice"."invoice_date" limit 201"#), &s.refs()).await?;
    no_ties(rows.iter().map(|r| r.get::<_, String>(1)), "documents by date")?;
    Ok(V::A(rows.iter().take(200).map(|r| V::S(r.get(0))).collect()))
}

// ---- Customer privacy, contracts, email designs ----------------------------------------

/// `customerPrivacy.request` (`getDataRequest` + `listPrivacyEvents({ dataRequestId })`).
#[allow(dead_code)] // matched every answer; routed once #1921 (TS logs this read as a change) reaches rust-move
pub async fn privacy_request(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("id")?;
    let cols = super::tables::DATA_REQUEST.cols.iter().map(|(k, c)| format!(r#"{c} as "{k}""#)).collect::<Vec<_>>().join(", ");
    let n = super::tables::DATA_REQUEST.cols.len();
    // rust-api-ok: one row by id (generated columns)
    let sql = format!(r#"select {cols}, "customer"."id", "customer"."name", "customer"."email", "customer"."anonymised_at" from "data_request" left join "customer" on "customer"."id" = "data_request"."customer_id" where "data_request"."id" = $1::text::uuid"#);
    let Some(row) = query_opt_c(ctx, &sql, &[&id]).await? else {
        return Err(RpcError::new("NOT_FOUND", 404, "Request not found").into());
    };
    let mut request = V::obj();
    for (k, (key, _)) in super::tables::DATA_REQUEST.cols.iter().enumerate() {
        request = request.set(key, super::cell(&row, k));
    }
    let customer = match super::cell(&row, n) {
        V::Null => V::Null,
        cid => V::obj().set("id", cid).set("name", super::cell(&row, n + 1)).set("email", super::cell(&row, n + 2)).set("anonymisedAt", super::cell(&row, n + 3)).build(),
    };
    let audit = super::kit::list(
        ctx,
        r#"select "id" as "id", "action" as "action", "actor_type" as "actorType", "actor_label" as "actorLabel", "data_request_id" as "dataRequestId", "customer_id" as "customerId", "detail" as "detail", "created_at" as "createdAt" from "privacy_audit_event" where "privacy_audit_event"."store_id" = $1 and "privacy_audit_event"."data_request_id" = $2::text::uuid order by "privacy_audit_event"."created_at" desc, "privacy_audit_event"."id" desc limit 200"#,
        &[&ctx.scope.member.store_id, &id as &(dyn tokio_postgres::types::ToSql + Sync)],
    )
    .await?;
    Ok(V::obj().set("request", request.set("customer", customer).build()).set("audit", audit).build())
}

/// `companyContracts.get`: null while contracts are off (the usual case); on hands back.
pub async fn contracts_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    i.uuid("id")?;
    let on = super::kit_batch2::contracts_settings(ctx, In::new(json!({}))).await?;
    if matches!(&on, V::O(f) if f.iter().any(|(k, v)| k == "enabled" && matches!(v, V::Bool(true)))) {
        return Err(hand_back("contracts on: the contract with its snapshot, signer and events"));
    }
    Ok(V::Null)
}

/// `notifications.design` (`templateDesignOverview`): the defaults come from
/// consts/email_designs.json (tools/consts.ts); a saved design hands back (its schema has
/// superRefine).
pub async fn notifications_design(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.opt_raw_str("id", 200)?.ok_or_else(|| bad_input("id"))?;
    let Some(entry) = konst!("email_designs").get(&id) else {
        return Err(hand_back("not a designable email: the enum or refine error"));
    };
    let saved = query_opt_c(ctx, r#"select 1 from "email_template_design" where "store_id" = $1 and "template" = $2"#, &[&ctx.scope.member.store_id, &id as &(dyn tokio_postgres::types::ToSql + Sync)]).await?;
    if saved.is_some() {
        return Err(hand_back("saved email design"));
    }
    Ok(V::obj().set("design", V::Null).set("defaultDesign", V::J(entry["defaultDesign"].clone())).set("slots", V::J(entry["slots"].clone())).set("variables", V::J(entry["variables"].clone())).build())
}

/// `themes.lastSaved`: when a theme was last saved and by whom; null for no such theme.
#[allow(dead_code)] // matched every answer; routed once #1921 (TS logs this read as a change) reaches rust-move
pub async fn theme_last_saved(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("id")?;
    let row = query_opt_c(ctx, r#"select "updated_at", "updated_by" from "theme" where "theme"."id" = $1::text::uuid"#, &[&id]).await?;
    Ok(match row {
        None => V::Null,
        Some(r) => V::obj().set("at", super::cell(&r, 0)).set("by", super::cell(&r, 1)).build(),
    })
}

// ---- Reviews: one review with its product, photos, customer and activity ---------------

/// `reviews.get` (`getReview`).
pub async fn reviews_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = i.uuid("id")?;
    super::kit::require_app(ctx, "reviews", "Install the Reviews app first").await?;
    let sql = r#"select "id", "rating", "title", "body", "reviewer_name", "status", "verified_buyer", "source", "reply", "reply_at", "featured", "helpful_count", "created_at", "order_id", "published_at", "hidden_at",
                  "product_id"::text, "customer_id"::text, lower("reviewer_email"), "held_reason", floor(extract(epoch from "created_at") * 1000)::int8, floor(extract(epoch from "published_at") * 1000)::int8,
                  floor(extract(epoch from "hidden_at") * 1000)::int8, floor(extract(epoch from "reply_at") * 1000)::int8
             from "review" where "review"."id" = $1::text::uuid"#;
    let Some(r) = query_opt_c(ctx, sql, &[&id]).await? else {
        return Err(RpcError::new("NOT_FOUND", 404, "Review not found").into());
    };
    let product_id: Option<String> = r.get(16);
    let customer_id: Option<String> = r.get(17);
    let email: Option<String> = r.get(18);
    let held: Option<String> = r.get(19);
    let order_id = super::cell(&r, 13);
    let (product, summary) = match &product_id {
        None => (None, (0.0, 0i64)),
        Some(pid) => {
            let p = query_opt_c(ctx, r#"select "product"."id", "product"."title", "product"."handle", (select m.url from "product_media" pm join "media" m on m.id = pm.media_id where pm.product_id = "product"."id" order by pm.position asc limit 1), (select count(*) from "product_media" pm where pm.product_id = "product"."id" and pm.position = (select min(position) from "product_media" x where x.product_id = "product"."id"))::int8 from "product" where "product"."id" = $1::text::uuid"#, &[pid]).await?;
            if let Some(p) = &p {
                if p.get::<_, i64>(4) > 1 {
                    return Err(hand_back("two product pictures share the first place"));
                }
            }
            let stars = query_c(ctx, r#"select "rating", count(*)::int8 from "review" where "product_id" = $1::text::uuid and "status" = 'published' group by 1"#, &[pid]).await?;
            let (mut count, mut total) = (0i64, 0i64);
            for s in &stars {
                let (rating, n): (i32, i64) = (s.get(0), s.get(1));
                count += n;
                total += n * rating as i64;
            }
            let rating = if count > 0 { ((total as f64 / count as f64) * 10.0 + 0.5).floor() / 10.0 } else { 0.0 };
            (p, (rating, count))
        }
    };
    let photos = query_c(ctx, r#"select "media"."id", "media"."url", "media"."width", "media"."height", "media"."variants", "review_media"."position" from "review_media" inner join "media" on "media"."id" = "review_media"."media_id" where "review_media"."review_id" = $1::text::uuid and "media"."status" = 'ready' order by "review_media"."position""#, &[&id]).await?;
    no_ties(photos.iter().map(|p| p.get::<_, i32>(5).to_string()), "review photos by position")?;
    let photos: Vec<V> = photos.iter().map(|p| V::obj().set("id", super::cell(p, 0)).set("url", super::cell(p, 1)).set("width", super::cell(p, 2)).set("height", super::cell(p, 3)).set("variants", super::cell(p, 4)).build()).collect();
    let waiting: i64 = query_c(ctx, r#"select count(*)::int8 from "review_media" where "review_id" = $1::text::uuid and "media_id" is null"#, &[&id]).await?.first().map(|x| x.get(0)).unwrap_or(0);
    let order_number = match &order_id {
        V::Null => V::Null,
        _ => query_opt_c(ctx, r#"select "number" from "order" where "id" = (select "order_id" from "review" where "id" = $1::text::uuid)"#, &[&id]).await?.map(|o| super::cell(&o, 0)).unwrap_or(V::Null),
    };
    let orders: i64 = if customer_id.is_some() || email.is_some() {
        let cid = customer_id.clone().unwrap_or_default();
        let em = email.clone().unwrap_or_default();
        let sql = r#"select count(*)::int8 from "order" where (($1::text <> '' and "order"."customer_id"::text = $1) or ($2::text <> '' and lower("order"."email") = $2)) and "order"."status" <> 'draft'"#;
        query_c(ctx, sql, &[&cid, &em]).await?.first().map(|x| x.get(0)).unwrap_or(0)
    } else {
        0
    };
    let written: i64 = match &email {
        Some(e) => query_c(ctx, r#"select count(*)::int8 from "review" where lower("reviewer_email") = $1"#, &[e]).await?.first().map(|x| x.get(0)).unwrap_or(0),
        None => 1,
    };
    let requested = match (&order_id, &product_id) {
        (V::Null, _) | (_, None) => None,
        (_, Some(pid)) => query_opt_c(ctx, r#"select "sent_at", floor(extract(epoch from "sent_at") * 1000)::int8 from "review_request" where "order_id" = (select "order_id" from "review" where "id" = $1::text::uuid) and "product_id" = $2::text::uuid"#, &[&id, pid]).await?,
    };
    let cu = match &customer_id {
        Some(c) => query_opt_c(ctx, r#"select "id" from "customer" where "id" = $1::text::uuid"#, &[c]).await?.map(|x| super::cell(&x, 0)),
        None => None,
    };
    // (at in ms, entry), sorted newest first; JS's sort is stable, so is sort_by.
    let mut activity: Vec<(i64, V)> = vec![];
    if let Some(q) = &requested {
        if let Some(at) = q.get::<_, Option<i64>>(1) {
            activity.push((at, V::obj().set("kind", "requested").set("at", super::cell(q, 0)).build()));
        }
    }
    let source: String = r.get(7);
    let created: i64 = r.get(20);
    activity.push((created, V::obj().set("kind", if source == "judgeme" { "imported" } else { "submitted" }).set("at", super::cell(&r, 12)).build()));
    if held.as_deref().is_some_and(|h| !h.is_empty()) {
        activity.push((created, V::obj().set("kind", "held").set("at", super::cell(&r, 12)).set("reason", super::cell(&r, 19)).build()));
    }
    for (kind, col, msi) in [("published", 14usize, 21usize), ("hidden", 15, 22), ("replied", 9, 23)] {
        if let Some(at) = r.get::<_, Option<i64>>(msi) {
            activity.push((at, V::obj().set("kind", kind).set("at", super::cell(&r, col)).build()));
        }
    }
    activity.sort_by(|a, b| b.0.cmp(&a.0));
    let mut review = V::obj();
    for (k, n) in [("id", 0usize), ("rating", 1), ("title", 2), ("body", 3), ("reviewerName", 4), ("status", 5), ("verifiedBuyer", 6), ("source", 7), ("reply", 8), ("replyAt", 9), ("featured", 10), ("helpfulCount", 11), ("createdAt", 12), ("orderId", 13)] {
        review = review.set(k, super::cell(&r, n));
    }
    let product = match product {
        None => V::Null,
        Some(p) => V::obj().set("id", super::cell(&p, 0)).set("title", super::cell(&p, 1)).set("handle", super::cell(&p, 2)).set("image", super::cell(&p, 3)).set("rating", js_num(summary.0)).set("count", summary.1).build(),
    };
    let customer = V::obj().set("id", cu.unwrap_or(V::Null)).set("name", super::cell(&r, 4)).set("orders", orders).set("reviews", written).set("boughtProduct", super::cell(&r, 6)).build();
    Ok(V::obj()
        .set("review", review.set("orderNumber", order_number).build())
        .set("photos", V::A(photos))
        .set("photosWaiting", waiting)
        .set("product", product)
        .set("customer", customer)
        .set("activity", V::A(activity.into_iter().map(|a| a.1).collect()))
        .build())
}

/// `gstInvoices.settings.get`: the saved settings (`parseInvoiceSettings`, superRefines copied in
/// zparse `check_hook`), the store's name and GSTIN, and the logo/signature URLs. A store that never
/// saved settings (defaults drawn from the store row) hands back.
pub async fn gst_settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    gst_required(ctx).await?;
    let store = &ctx.scope.member.store_id;
    let Some(row) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "store_id" = $1"#, &[store]).await? else {
        return Err(hand_back("no saved invoice settings: defaults come from the store row"));
    };
    let raw: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let raw = if raw.is_null() { json!({}) } else { raw };
    let prog = zprog!("invoice_settings");
    let settings = match super::zparse::safe_parse(prog, &raw) {
        Ok(Some(v)) => v,
        Ok(None) => super::zparse::safe_parse(prog, &json!({})).map_err(hand_back)?.ok_or_else(|| hand_back("default settings"))?,
        Err(why) => return Err(hand_back(why)),
    };
    let s = query_opt_c(ctx, r#"select "name", nullif("gstin", '') from "store" where "id" = $1"#, &[store]).await?;
    let name = s.as_ref().map(|r| super::cell(r, 0)).unwrap_or(V::S(String::new()));
    let gstin = s.as_ref().map(|r| super::cell(r, 1)).unwrap_or(V::Null);
    let mut urls: Vec<(String, V)> = vec![];
    let ids: Vec<String> = ["logoMediaId", "signatureMediaId"].iter().filter_map(|k| settings[*k].as_str().filter(|x| !x.is_empty()).map(String::from)).collect();
    if !ids.is_empty() {
        for r in query_c(ctx, r#"select "id"::text, "url" from "media" where "id"::text = any($1)"#, &[&ids]).await? {
            urls.push((r.get(0), super::cell(&r, 1)));
        }
    }
    let url_of = |k: &str| settings[k].as_str().and_then(|id| urls.iter().find(|(u, _)| u == id).map(|x| x.1.clone())).unwrap_or(V::Null);
    let media = V::obj().set("logo", url_of("logoMediaId")).set("signature", url_of("signatureMediaId")).build();
    Ok(V::obj().set("settings", V::J(settings.clone())).set("storeName", name).set("storeGstin", gstin).set("media", media).build())
}

/// `gstInvoices.queue.list` (`queuePage`: listQueue → queueStatus per draft → arrangeQueue).
/// A store that never saved invoice settings hands back (defaults from the store row), as does
/// a draft whose snapshot the schema refuses (TS fails) or two drafts in the same list place.
pub async fn gst_queue(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    if matches!(i.raw().get("from"), Some(Value::Null)) || matches!(i.raw().get("to"), Some(Value::Null)) {
        return Err(hand_back("null date: z.coerce.date() reads it as 1970"));
    }
    let from = coerce_date(&i, "from")?;
    let to = coerce_date(&i, "to")?;
    let q = i.opt_raw_str("q", 100)?;
    let gst: Option<Option<String>> = match i.raw().get("gstRegistrationId") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(_) => Some(i.opt_uuid("gstRegistrationId")?),
    };
    let payment = i.opt_enum("payment", &["cod", "prepaid"])?;
    let view = i.opt_enum("view", &["ready", "fix"])?;
    let (by, desc) = match i.raw().get("sort") {
        None => ("date".to_string(), false),
        Some(Value::Object(o)) => {
            let by = o.get("by").and_then(Value::as_str).filter(|b| ["date", "number", "taxable", "gst"].contains(b)).ok_or_else(|| bad_input("sort"))?;
            let d = o.get("desc").and_then(Value::as_bool).ok_or_else(|| bad_input("sort"))?;
            (by.to_string(), d)
        }
        Some(_) => return Err(bad_input("sort")),
    };
    let page = i.opt_int("page", 1, 1000)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 200)?.unwrap_or(25);
    gst_required(ctx).await?;
    let store = &ctx.scope.member.store_id;
    let Some(srow) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "store_id" = $1"#, &[store]).await? else {
        return Err(hand_back("no saved invoice settings: defaults come from the store row"));
    };
    let raw: Value = srow.get::<_, Option<Value>>(0).filter(|v| !v.is_null()).unwrap_or(json!({}));
    let prog = zprog!("invoice_settings");
    let settings = match super::zparse::safe_parse(prog, &raw) {
        Ok(Some(v)) => v,
        Ok(None) => super::zparse::safe_parse(prog, &json!({})).map_err(hand_back)?.ok_or_else(|| hand_back("default settings"))?,
        Err(why) => return Err(hand_back(why)),
    };
    let default_hsn = settings["defaultHsn"].as_str().unwrap_or("").to_string();
    let digits = settings["hsnDigits"].as_u64().ok_or_else(|| hand_back("hsnDigits"))? as usize;
    // queueConditions
    let mut s = super::order_where::Sql::default();
    let mut w = vec![
        r#""invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'draft' and not exists (select 1 from "order" where "order"."id" = "invoice"."order_id" and "order"."status" = 'cancelled') and not exists (select 1 from "invoice" as done where done.order_id = "invoice"."order_id" and done.kind = 'tax_invoice' and done.status = 'issued' and (done.fulfillment_order_id is null or "invoice"."fulfillment_order_id" is null or done.fulfillment_order_id = "invoice"."fulfillment_order_id"))"#.to_string(),
    ];
    match gst {
        None => {}
        Some(None) => w.push(r#""invoice"."gst_registration_id" is null"#.into()),
        Some(Some(g)) => w.push(format!(r#""invoice"."gst_registration_id" = {}::text::uuid"#, s.p(g))),
    }
    if let Some(f) = from {
        w.push(format!(r#""invoice"."eligible_at" >= ({}::text)::timestamptz"#, s.p(f)));
    }
    if let Some(t) = to {
        w.push(format!(r#""invoice"."eligible_at" < ({}::text)::timestamptz"#, s.p(t)));
    }
    let text = q.as_deref().map(super::input::js_trim).unwrap_or("").to_string();
    if !text.is_empty() {
        let pattern = format!("%{}%", text.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
        let num = regex::Regex::new(r"^#?[\t\n\x0B\x0C\r \u{a0}\u{feff}\u{2028}\u{2029}\u{1680}\u{2000}-\u{200a}\u{202f}\u{205f}\u{3000}]*([0-9]{1,9})$").expect("number").captures(&text).and_then(|c| c[1].parse::<i32>().ok());
        let p = s.p(pattern);
        let mut ors = vec![format!(r#""invoice"."buyer_name" ilike {p}"#), format!(r#""invoice"."snapshot"->'order'->>'name' ilike {p}"#)];
        if let Some(n) = num {
            ors.push(format!(r#"exists (select 1 from "order" where "order"."id" = "invoice"."order_id" and "order"."number" = {})"#, s.p(n)));
        }
        w.push(format!("({})", ors.join(" or ")));
    }
    match payment.as_deref() {
        Some("cod") => w.push(r#"exists (select 1 from "order" where "order"."id" = "invoice"."order_id" and "order"."payment_method" = 'cod')"#.into()),
        Some(_) => w.push(r#"exists (select 1 from "order" where "order"."id" = "invoice"."order_id" and coalesce("order"."payment_method", '') <> 'cod')"#.into()),
        None => {}
    }
    let w = w.join(" and ");
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: every queued draft, as listQueue reads them (the page is cut after the status of each is known)
            r#"select "invoice"."id"::text, "invoice"."order_id"::text, "invoice"."buyer_name", "invoice"."buyer_gstin", "invoice"."taxable_paise"::int8, ("invoice"."cgst_paise" + "invoice"."sgst_paise" + "invoice"."igst_paise")::int8, "invoice"."total_paise"::int8,
                      "invoice"."eligible_at", "invoice"."dispatched_at", "invoice"."snapshot", floor(extract(epoch from "invoice"."eligible_at") * 1000)::int8,
                      coalesce(date_trunc('day', "invoice"."eligible_at" at time zone 'Asia/Kolkata')::text, '') || '|' || coalesce((select "order"."number" from "order" where "order"."id" = "invoice"."order_id")::text, '') || '|' || coalesce("invoice"."eligible_at"::text, '') || '|' || coalesce("invoice"."created_at"::text, ''),
                      coalesce("invoice"."dispatched_at", now())
                 from "invoice" where {w}
                 order by date_trunc('day', "invoice"."eligible_at" at time zone 'Asia/Kolkata'), (select "order"."number" from "order" where "order"."id" = "invoice"."order_id"), "invoice"."eligible_at" asc, "invoice"."created_at" asc"#
        ),
        &s.refs(),
    )
    .await?;
    no_ties(rows.iter().map(|r| r.get::<_, String>(11)), "queued drafts in list order")?;
    let order_ids: Vec<String> = rows.iter().map(|r| r.get::<_, String>(1)).collect::<std::collections::BTreeSet<_>>().into_iter().collect();
    // (orderId, orderLineId, hsn, productId) and order numbers
    let lines = if order_ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "order_line"."order_id"::text, "order_line"."id"::text, coalesce(nullif("order_line"."hs_code", ''), nullif("variant"."hs_code", ''), nullif("product"."hs_code", '')), "product"."id"::text from "order_line" left join "variant" on "variant"."id" = "order_line"."variant_id" left join "product" on "product"."id" = "variant"."product_id" where "order_line"."order_id"::text = any($1) and "order_line"."gift_card" = false"#, &[&order_ids]).await?
    };
    let numbers: std::collections::HashMap<String, i64> = if order_ids.is_empty() {
        Default::default()
    } else {
        query_c(ctx, r#"select "id"::text, "number"::int8 from "order" where "id"::text = any($1)"#, &[&order_ids]).await?.iter().map(|r| (r.get(0), r.get(1))).collect()
    };
    let hsn_for = |raw: Option<&str>| -> String {
        let digits_of = |x: &str| x.chars().filter(char::is_ascii_digit).collect::<String>();
        let code = Some(digits_of(raw.unwrap_or(""))).filter(|c| !c.is_empty()).unwrap_or_else(|| digits_of(&default_hsn));
        code.chars().take(digits).collect()
    };
    struct Q {
        out: V,
        status: &'static str,
        key: i64,
    }
    let mut items: Vec<Q> = vec![];
    for r in &rows {
        let raw: Value = r.get::<_, Option<Value>>(9).unwrap_or(Value::Null);
        let doc = match super::zparse::safe_parse(zprog!("document_snapshot"), &raw) {
            Ok(Some(d)) => d,
            Ok(None) => return Err(hand_back("draft snapshot the schema refuses (TS fails)")),
            Err(why) => return Err(hand_back(why)),
        };
        let order_id: String = r.get(1);
        let billed: Vec<&str> = doc["lines"].as_array().map(|ls| ls.iter().filter_map(|l| l["orderLineId"].as_str().filter(|x| !x.is_empty())).collect()).unwrap_or_default();
        let own: Vec<&tokio_postgres::Row> = lines.iter().filter(|l| l.get::<_, String>(0) == order_id && (billed.is_empty() || billed.contains(&l.get::<_, String>(1).as_str()))).collect();
        let buyer_gstin: Option<String> = r.get(3);
        let exported = !doc["exportSupply"].is_null();
        let total = doc.pointer("/totals/totalPaise").and_then(Value::as_f64).unwrap_or(0.0);
        let buyer = &doc["buyer"];
        let missing = if buyer["gstin"].as_str().is_some_and(|g| !g.is_empty()) || total < 5_000_000.0 {
            false
        } else {
            let name = buyer["name"].as_str().unwrap_or("");
            super::input::js_trim(name).is_empty() || name == "Customer" || buyer["address"].as_array().is_none_or(Vec::is_empty) || buyer["state"].is_null()
        };
        let no_hsn = own.iter().find(|l| hsn_for(l.get::<_, Option<String>>(2).as_deref()).is_empty());
        let (status, fix) = if let Some(l) = no_hsn {
            let fix = match l.get::<_, Option<String>>(3) {
                Some(pid) => V::obj().set("kind", "product").set("productId", pid).build(),
                None => V::obj().set("kind", "order").build(),
            };
            ("hsn_missing", fix)
        } else if missing {
            ("buyer_details", V::obj().set("kind", "order").build())
        } else if exported {
            ("ready_export", V::Null)
        } else if buyer_gstin.as_deref().is_some_and(|g| !g.is_empty()) {
            ("ready_b2b", V::Null)
        } else {
            ("ready", V::Null)
        };
        let number = numbers.get(&order_id).copied().unwrap_or(0);
        let eligible_ms: Option<i64> = r.get(10);
        let date_key = match eligible_ms {
            None => number,
            Some(ms) => ((ms + 330 * 60_000) as f64 / 86_400_000.0).floor() as i64 * 10_000_000 + number,
        };
        let taxable: i64 = r.get(4);
        let gst_paise: i64 = r.get(5);
        let key = match by.as_str() {
            "number" => number,
            "taxable" => taxable,
            "gst" => gst_paise,
            _ => date_key,
        };
        // buyerPlace
        let party = if doc["shipTo"].is_null() { buyer } else { &doc["shipTo"] };
        let last = party["address"].as_array().and_then(|a| a.last()).and_then(Value::as_str).unwrap_or("");
        let six = regex::Regex::new(r"^[0-9]{6}$").expect("pin");
        let parts: Vec<&str> = last.split(',').map(super::input::js_trim).filter(|p| !p.is_empty() && !six.is_match(p)).collect();
        let place = if parts.is_empty() { party.pointer("/state/name").cloned().unwrap_or(json!("")) } else { json!(parts.join(", ")) };
        let items_v: Vec<V> = doc["lines"].as_array().map(|ls| ls.iter().map(|l| V::obj().set("title", V::J(l["description"].clone())).set("quantity", V::J(l["quantity"].clone())).build()).collect()).unwrap_or_default();
        let out = V::obj()
            .set("id", super::cell(r, 0))
            .set("orderId", super::cell(r, 1))
            .set("orderName", V::J(doc.pointer("/order/name").cloned().unwrap_or(Value::Null)))
            .set("orderNumber", number)
            .set("placedAt", V::J(doc.pointer("/order/placedAt").cloned().unwrap_or(Value::Null)))
            .set("buyerName", super::cell(r, 2))
            .set("buyerPlace", V::J(place))
            .set("items", V::A(items_v))
            .set("buyerGstin", super::cell(r, 3))
            .set("export", V::J(doc.pointer("/exportSupply/countryName").cloned().unwrap_or(Value::Null)))
            .set("taxablePaise", taxable)
            .set("gstPaise", gst_paise)
            .set("totalPaise", super::cell(r, 6))
            .set("eligibleAt", super::cell(r, 7))
            .set("dispatchedAt", super::cell(r, 8))
            .set("dateKey", date_key)
            .set("defaultDate", super::cell(r, 12))
            .set("status", status)
            .set("fix", fix)
            .build();
        items.push(Q { out, status, key });
    }
    // arrangeQueue: stable sort by the key (sign), ties in list order.
    let mut idx: Vec<usize> = (0..items.len()).collect();
    idx.sort_by(|a, b| {
        let c = items[*a].key.cmp(&items[*b].key);
        let c = if desc { c.reverse() } else { c };
        c.then(a.cmp(b))
    });
    let ready = |s: &str| s.starts_with("ready");
    let all = idx.len() as i64;
    let n_ready = idx.iter().filter(|k| ready(items[**k].status)).count() as i64;
    let hsn_missing = idx.iter().filter(|k| items[**k].status == "hsn_missing").count() as i64;
    let shown: Vec<usize> = idx
        .into_iter()
        .filter(|k| match view.as_deref() {
            Some("ready") => ready(items[*k].status),
            Some(_) => !ready(items[*k].status),
            None => true,
        })
        .collect();
    let start = ((page.max(1) - 1) * per) as usize;
    let total = shown.len() as i64;
    let page_rows: Vec<V> = shown.into_iter().skip(start).take(per as usize).map(|k| items[k].out.clone()).collect();
    Ok(V::obj()
        .set("total", total)
        .set("counts", V::obj().set("all", all).set("ready", n_ready).set("fix", all - n_ready).set("hsnMissing", hsn_missing).build())
        .set("rows", V::A(page_rows))
        .build())
}
