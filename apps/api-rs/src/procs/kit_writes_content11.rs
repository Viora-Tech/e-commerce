//! Content round 11: printed-document templates (documents.save / reset), the store's data page
//! (storeData.overview / requestExport) and the short-link trend (shortLinks.trend).
//! Byte parity with TS or a hand-back (`back`) before any write.
use super::ai_client::js_trim;
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::writes::{record_change, NEW_ID_SQL};
use super::{bull_writer, exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::{konst, zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;

// ---- documents (core documents/service.ts) ----------------------------------------------------

/// `getDocumentTemplate`: the merchant's HTML for the kind, else the default.
async fn document_view(ctx: &Ctx<'_>, kind: &str) -> R<V> {
    let row = query_opt_c(ctx, r#"select "html", "updated_at" from "document_template" where "document_template"."kind" = $1 limit 1"#, &[&kind]).await?;
    let default = konst!("document_templates").get(kind).cloned().unwrap_or(Value::Null);
    Ok(match row {
        None => V::obj().set("kind", kind).set("html", V::J(default)).set("custom", false).set("updatedAt", V::Null).build(),
        Some(r) => {
            let html: String = r.get(0);
            let at: DateTime<Utc> = r.get(1);
            V::obj().set("kind", kind).set("html", V::S(html)).set("custom", true).set("updatedAt", V::Date(at)).build()
        }
    })
}

/// `resetDocumentTemplate`: back to the built-in template.
async fn document_reset(ctx: &Ctx<'_>, kind: &str) -> R<V> {
    exec_c(ctx, r#"delete from "document_template" where "document_template"."kind" = $1"#, &[&kind]).await?;
    document_view(ctx, kind).await
}

/// `documents.save` (`saveDocumentTemplate`): the merchant's HTML for one kind; blank or the
/// default's exact text goes back to the default.
pub async fn documents_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c11_doc_save"), &i)?;
    let kind = s_at(&p, "kind").unwrap_or_default().to_string();
    let html = s_at(&p, "html").unwrap_or_default().to_string();
    let default = konst!("document_templates").get(kind.as_str()).and_then(Value::as_str).map(str::to_string);
    let Some(default) = default else { return Err(back("document kind without a default")) };
    let out = if js_trim(&html).is_empty() || html == default {
        document_reset(ctx, &kind).await?
    } else {
        let at = now();
        exec_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
                r#"insert into "document_template" ("id", "store_id", "kind", "html", "created_at", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, default, default) on conflict ("store_id","kind") do update set "html" = $3, "updated_at" = $4"#
            ),
            &[&ctx.scope.member.store_id, &kind, &html, &at],
        )
        .await?;
        document_view(ctx, &kind).await?
    };
    record_change(ctx, "documents.save", &i, &out).await;
    Ok(out)
}

/// `documents.reset` (`resetDocumentTemplate`).
pub async fn documents_reset(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c11_doc_kind"), &i)?;
    let kind = s_at(&p, "kind").unwrap_or_default().to_string();
    let out = document_reset(ctx, &kind).await?;
    record_change(ctx, "documents.reset", &i, &out).await;
    Ok(out)
}

// ---- store data (core store-data/service.ts, routers/store-data.ts) ---------------------------

/// `STORE_EXPORT_TTL_DAYS`.
const KEPT_DAYS: i64 = 7;
/// `STALE_EXPORT_MS`: a queued or running export older than this no longer blocks a new one.
const STALE_EXPORT_MS: i64 = 60 * 60_000;

fn is_platform_store(ctx: &Ctx<'_>) -> bool {
    std::env::var("PLATFORM_SALES_STORE_ID").is_ok_and(|v| v == ctx.scope.member.store_id.to_string())
}

/// `storeData.overview`: the store's name, what this member may do, and the latest exports.
pub async fn store_data_overview(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let name = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .map(|r| r.get::<_, String>(0))
        .unwrap_or_default();
    let can_export = ctx.scope.can("settings.manage");
    let mut exports = Vec::new();
    if can_export {
        let at = Utc::now();
        let rows = query_c(
            ctx,
            // rust-api-ok: listStoreExports reads the newest 10
            r#"select "id"::text, "status", "size_bytes", "table_count", "row_count", "error", "requested_by_email", "created_at", "finished_at", "expires_at", "key" is not null from "store_export" order by "store_export"."created_at" desc limit 10"#,
            &[],
        )
        .await?;
        for r in rows {
            let status: String = r.get(1);
            let int = |k: usize| r.get::<_, Option<i32>>(k).map(|n| V::I(n as i64)).unwrap_or(V::Null);
            let text = |k: usize| r.get::<_, Option<String>>(k).map(V::S).unwrap_or(V::Null);
            let date = |k: usize| r.get::<_, Option<DateTime<Utc>>>(k).map(V::Date).unwrap_or(V::Null);
            let expires: Option<DateTime<Utc>> = r.get(9);
            let has_key: bool = r.get(10);
            let downloadable = status == "ready" && has_key && expires.is_none_or(|e| e.timestamp_millis() > at.timestamp_millis());
            exports.push(
                V::obj()
                    .set("id", V::S(r.get(0)))
                    .set("status", V::S(status.clone()))
                    .set("sizeBytes", int(2))
                    .set("tableCount", int(3))
                    .set("rowCount", int(4))
                    .set("error", text(5))
                    .set("requestedByEmail", text(6))
                    .set("createdAt", V::Date(r.get(7)))
                    .set("finishedAt", date(8))
                    .set("expiresAt", date(9))
                    .set("downloadable", downloadable)
                    .build(),
            );
        }
    }
    Ok(V::obj()
        .set("storeName", V::S(name))
        .set("canExport", can_export)
        .set("canDelete", ctx.scope.is_owner && !is_platform_store(ctx))
        .set("keptDays", V::I(KEPT_DAYS))
        .set("exports", V::A(exports))
        .build())
}

/// `storeData.requestExport` (`heavy('storeData')` + `requestStoreExport` + the queue): one export
/// at a time; a new one is queued as `export` on `{store}-export`. With no queue TS builds the zip
/// inside the request, which stays on TS.
pub async fn store_data_request_export(ctx: &Ctx<'_>, i: In) -> R<V> {
    if !bull_writer::configured() {
        return Err(back("no BullMQ connection (TS builds the export inside the request)"));
    }
    super::heavy::heavy(ctx, "storeData").await?;
    let since = Utc::now() - chrono::Duration::milliseconds(STALE_EXPORT_MS);
    let pending = query_opt_c(
        ctx,
        r#"select "id"::text from "store_export" where ("store_export"."status" in ('queued', 'running') and "store_export"."created_at" > $1) limit 1"#,
        &[&since],
    )
    .await?;
    let out_of = |id: &str| V::obj().set("exportId", V::S(id.to_string())).build();
    if let Some(r) = pending {
        let id: String = r.get(0);
        let out = out_of(&id);
        record_change(ctx, "storeData.requestExport", &i, &out).await;
        return Ok(out);
    }
    let user = ctx.session.user_id.clone();
    let email = ctx.session.email.clone();
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "store_export" ("id", "store_id", "requested_by", "requested_by_email") values ({NEW_ID_SQL}, $1, $2, $3) returning "id"::text"#),
        &[&ctx.scope.member.store_id, &user, &email],
    )
    .await?;
    let id: String = row.get(0);
    let label = query_opt_c(ctx, r#"select "slug", "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let (slug, name): (Option<String>, Option<String>) = match label {
        Some(r) => (r.get(0), r.get(1)),
        None => (None, None),
    };
    let detail = json!({ "exportId": id });
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
            r#"insert into "platform_audit_event" ("id", "subject_store_id", "subject_store_slug", "subject_store_name", "actor_user_id", "actor_email", "action", "detail") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, 'store.export_requested', $6)"#
        ),
        &[&ctx.scope.member.store_id, &slug, &name, &user, &email, &detail],
    )
    .await?;
    let job_id = format!("store-export-{id}");
    bull_writer::after_commit(bull_writer::OwnedJob {
        queue: "{store}-export",
        name: "export",
        data_json: json!({ "storeId": ctx.scope.member.store_id.to_string(), "exportId": id }).to_string(),
        job_id: job_id.clone(),
        delay: 0,
        opts: vec![("jobId", bull_writer::P::s(job_id)), ("attempts", bull_writer::P::n(3)), ("removeOnComplete", bull_writer::P::Bool(true))],
    });
    let out = out_of(&id);
    record_change(ctx, "storeData.requestExport", &i, &out).await;
    Ok(out)
}

// ---- short links (api services/short-links.service.ts) ----------------------------------------

/// `shortLinks.trend` (`shortLinkTrend`): clicks, orders and sales from short links per IST day of
/// the last 30 days. In NOT_A_CHANGE: no activity row.
pub async fn short_links_trend(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let range = super::analytics_overview::resolve("30d", None, None, None, Utc::now());
    let first = range.days.first().cloned().unwrap_or_else(|| super::dashboard::iso_day(range.from));
    let clicks = query_c(
        ctx,
        // rust-api-ok: one row per day of the last 30
        r#"select "day"::text, coalesce(sum("clicks"), 0)::int from "short_link_click_day" where "short_link_click_day"."day" >= $1::text::date group by "short_link_click_day"."day""#,
        &[&first],
    )
    .await?;
    let by_day: HashMap<String, i64> = clicks.iter().map(|r| (r.get::<_, String>(0), r.get::<_, i32>(1) as i64)).collect();
    let orders = query_c(
        ctx,
        &format!(
            // rust-api-ok: short-link orders of 30 days (one store)
            r#"select "order"."placed_at", ({})::int8 from "order" where (("order"."is_test" = false and "order"."status" <> 'cancelled' and "order"."status" <> 'draft') and "order"."attribution"->>'linkId' is not null and "order"."placed_at" >= $1 and "order"."placed_at" < $2)"#,
            super::order_where::NEW_MONEY
        ),
        &[&range.from, &range.to],
    )
    .await?;
    let index: HashMap<&str, usize> = range.days.iter().enumerate().map(|(k, d)| (d.as_str(), k)).collect();
    let mut count = vec![0i64; range.days.len()];
    let mut revenue = vec![0i64; range.days.len()];
    for r in &orders {
        let Some(at) = r.get::<_, Option<DateTime<Utc>>>(0) else { continue };
        if let Some(&k) = index.get(super::dashboard::iso_day(at).as_str()) {
            count[k] += 1;
            revenue[k] += r.get::<_, Option<i64>>(1).unwrap_or(0);
        }
    }
    let days = range
        .days
        .iter()
        .enumerate()
        .map(|(k, d)| {
            V::obj()
                .set("day", V::S(d.clone()))
                .set("clicks", V::I(by_day.get(d).copied().unwrap_or(0)))
                .set("orders", V::I(count[k]))
                .set("revenuePaise", V::I(revenue[k]))
                .build()
        })
        .collect();
    Ok(V::A(days))
}
