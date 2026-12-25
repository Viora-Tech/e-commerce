//! Writes, content 5: the Customize editor's plain database writes and the Automations app's run
//! cancel. `themes.templates.delete`, `themes.customSections.delete`, `themes.versions.restore`,
//! `navigation.delete`, `pages.delete` (with the IndexNow outbox event), `automations.runs.cancel`.
//! Nothing is sent, compiled, imported, published or stored as a file.
//!
//! What hands back, before anything is written: a version holding a template key the code does not
//! know or the same template twice, a run whose detail the read port hands back.
use super::kit_writes_a::{back, now, ok_true, parse_in, s_at, to_json, uuid_at};
use super::kit_writes_c::outbox;
use super::kit_writes_content3::lib_err;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

/// `encodeURIComponent` over UTF-8.
fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

// ---- Theme templates, sections, versions ---------------------------------------------------------

/// `themes.templates.delete` (`deleteTemplateAlternate`): resources assigned to it fall back.
pub async fn templates_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c5_tpl_delete"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
    let suffix = s_at(&p, "suffix").unwrap_or_default();
    if suffix.is_empty() {
        return Err(lib_err("BAD_REQUEST", 400, "The default template cannot be deleted"));
    }
    exec_c(
        ctx,
        r#"delete from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."template" = $2 and "theme_template"."suffix" = $3)"#,
        &[&theme, &s_at(&p, "template"), &suffix],
    )
    .await?;
    let out = ok_true();
    record_change(ctx, "themes.templates.delete", &i, &out).await;
    Ok(out)
}

/// `isStoredBlock`.
fn is_stored_block(v: &Value) -> bool {
    v.get("type").is_some_and(Value::is_string) && matches!(v.get("props"), Some(Value::Object(p)) if p.get("id").is_some_and(Value::is_string))
}

/// `themes.customSections.delete` (`deleteCustomSection`): the list rewritten without it (only
/// the entries `parseCustomSections` keeps), even when it was not there.
pub async fn sections_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c5_section_delete"), &i)?;
    let id = s_at(&p, "id").unwrap_or_default().to_string();
    let row = query_opt_c(ctx, r#"select "preferences" -> 'customSections' from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let list: Vec<Value> = raw
        .as_array()
        .map(|xs| {
            xs.iter()
                .filter(|s| s.get("id").is_some_and(Value::is_string) && s.get("name").is_some_and(Value::is_string) && s.get("block").is_some_and(is_stored_block))
                .filter(|s| s_at(s, "id") != Some(id.as_str()))
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let next = Value::Array(list);
    exec_c(
        ctx,
        r#"update "store" set "preferences" = jsonb_set(coalesce("store"."preferences", '{}'::jsonb), '{customSections}', $1::jsonb, true) where "store"."id" = $2"#,
        &[&next, &ctx.scope.member.store_id],
    )
    .await?;
    let out = ok_true();
    record_change(ctx, "themes.customSections.delete", &i, &out).await;
    Ok(out)
}

/// `themes.versions.restore` (`restoreThemeVersion`): each template of the version becomes the
/// theme's draft; a template the theme lacks is created with the code default saved.
pub async fn versions_restore(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c5_version_restore"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
    let batch = uuid_at(&p, "batchId")?;
    if query_opt_c(ctx, r#"select "id" from "theme" where "theme"."id" = $1"#, &[&theme]).await?.is_none() {
        return Err(lib_err("NOT_FOUND", 404, format!("No theme {}", s_at(&p, "themeId").unwrap_or_default())));
    }
    let rows = query_c(
        ctx,
        // rust-api-ok: one version batch (a template each), as restoreThemeVersion
        r#"select "template", "suffix", "sections" from "theme_version" where ("theme_version"."theme_id" = $1 and "theme_version"."batch_id" = $2)"#,
        &[&theme, &batch],
    )
    .await?;
    if rows.is_empty() {
        return Err(lib_err("NOT_FOUND", 404, "That version no longer exists"));
    }
    let wanted: Vec<(String, String, Value)> = rows.iter().map(|r| (r.get(0), r.get(1), r.get::<_, Option<Value>>(2).unwrap_or(Value::Null))).collect();
    let defaults = konst!("default_templates");
    for (n, (t, s, _)) in wanted.iter().enumerate() {
        if wanted[..n].iter().any(|(t2, s2, _)| t2 == t && s2 == s) {
            return Err(back("version holds a template twice"));
        }
        if !defaults.get(t.as_str()).is_some_and(Value::is_object) {
            return Err(back(format!("version template {t} has no code default")));
        }
    }
    let keys: Vec<String> = wanted.iter().map(|w| w.0.clone()).collect();
    let existing = query_c(
        ctx,
        // rust-api-ok: the theme's rows for the version's templates (a handful)
        r#"select "id", "template", "suffix", "draft" from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."template" = any($2))"#,
        &[&theme, &keys],
    )
    .await?;
    let at = now();
    let mut replaced: Vec<V> = Vec::new();
    for (t, s, sections) in &wanted {
        let row = existing.iter().find(|e| e.get::<_, String>(1) == *t && e.get::<_, String>(2) == *s);
        let draft = row.and_then(|r| r.get::<_, Option<Value>>(3));
        replaced.push(
            V::obj()
                .set("template", t.clone())
                .set("suffix", s.clone())
                .set("draft", draft.map(V::from).unwrap_or(V::Null))
                .set("created", row.is_none())
                .build(),
        );
        match row {
            Some(r) => {
                let rid: Uuid = r.get(0);
                exec_c(ctx, r#"update "theme_template" set "draft" = $1, "updated_at" = $2 where "theme_template"."id" = $3"#, &[sections, &at, &rid]).await?;
            }
            None => {
                exec_c(
                    ctx,
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
                    &format!(r#"insert into "theme_template" ("id", "store_id", "theme_id", "template", "suffix", "sections", "draft") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6)"#),
                    &[&ctx.scope.member.store_id, &theme, t, s, &defaults[t.as_str()], sections],
                )
                .await?;
            }
        }
    }
    let out = V::obj().set("restored", wanted.len() as i64).set("replaced", V::A(replaced)).build();
    record_change(ctx, "themes.versions.restore", &i, &out).await;
    Ok(out)
}

// ---- Navigation and pages --------------------------------------------------------------------------

/// `navigation.delete` (`deleteMenu` + `forgetNavigationHandle`): true when a menu went.
pub async fn navigation_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c5_nav_delete"), &i)?;
    let id = uuid_at(&p, "id")?;
    let settings = to_json(&super::content::nav_settings(ctx, In::new(json!({}))).await?);
    let gone = query_opt_c(ctx, r#"delete from "navigation_menu" where "navigation_menu"."id" = $1 returning "handle""#, &[&id]).await?;
    let handle: Option<String> = gone.map(|r| r.get(0));
    if let Some(h) = &handle {
        let main = settings.get("main").and_then(Value::as_str);
        let footer: Vec<&str> = settings.get("footer").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        if main == Some(h.as_str()) || footer.contains(&h.as_str()) {
            let next = json!({
                "main": if main == Some(h.as_str()) { Value::Null } else { main.map_or(Value::Null, |m| Value::String(m.into())) },
                "footer": footer.iter().filter(|f| **f != h.as_str()).collect::<Vec<_>>(),
            });
            exec_c(ctx, r#"update "store" set "navigation" = $1 where "store"."id" = $2"#, &[&next, &ctx.scope.member.store_id]).await?;
        }
    }
    let out = V::Bool(handle.is_some());
    record_change(ctx, "navigation.delete", &i, &out).await;
    Ok(out)
}

/// `pages.delete` (`deletePage`): a live page leaves a `seo.paths_removed` outbox event.
pub async fn pages_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c5_page_delete"), &i)?;
    let id = uuid_at(&p, "id")?;
    let gone = query_opt_c(ctx, r#"delete from "page" where "page"."id" = $1 returning "handle", "published_at""#, &[&id]).await?;
    let removed = gone.is_some();
    if let Some(g) = gone {
        if g.get::<_, Option<chrono::DateTime<chrono::Utc>>>(1).is_some() {
            let path = format!("/pages/{}", encode_uri_component(&g.get::<_, String>(0)));
            outbox(ctx, "seo.paths_removed", json!({ "paths": [path] })).await?;
        }
    }
    let out = V::Bool(removed);
    record_change(ctx, "pages.delete", &i, &out).await;
    Ok(out)
}

// ---- Automations runs ---------------------------------------------------------------------------------

/// `automations.runs.cancel` (`cancelRun`): an open run cancelled with its waiting approvals;
/// answered with the run detail.
pub async fn runs_cancel(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c5_run_cancel"), &i)?;
    let id = uuid_at(&p, "id")?;
    let Some(r) = query_opt_c(ctx, r#"select "status" from "automation_run" where "automation_run"."id" = $1"#, &[&id]).await? else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Run not found")));
    };
    let status: String = r.get(0);
    if !matches!(status.as_str(), "queued" | "running" | "waiting" | "awaiting_approval") {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "This run already finished")));
    }
    let detail_in = || In::new(json!({ "id": id.to_string() }));
    // The detail is read (and could hand back) before anything changes.
    super::kit_batch10::automation_run_get(ctx, detail_in()).await?;
    let at = now();
    exec_c(
        ctx,
        r#"update "automation_run" set "status" = 'cancelled', "stop_reason" = 'cancelled_by_member', "finished_at" = $1 where "automation_run"."id" = $2"#,
        &[&at, &id],
    )
    .await?;
    exec_c(
        ctx,
        r#"update "automation_step_run" set "status" = 'cancelled', "finished_at" = $1 where ("automation_step_run"."run_id" = $2 and "automation_step_run"."status" = 'awaiting_approval')"#,
        &[&at, &id],
    )
    .await?;
    let out = match super::kit_batch10::automation_run_get(ctx, detail_in()).await? {
        V::Null => return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Run not found"))),
        v => v,
    };
    record_change(ctx, "automations.runs.cancel", &i, &out).await;
    Ok(out)
}
