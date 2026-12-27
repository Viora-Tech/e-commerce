//! Writes, content 4: Themes library `update`, `create` (preset), `createBlank`, `createBlocks`;
//! Growth automations on the legacy runner (`marketing.automations.create`/`update`/`setStatus`/
//! `delete`); saving an email template whose design has no MJML; `automations.setStatus`.
//!
//! What hands back, before anything is written: no live theme (TS creates one first), a live
//! template holding imported Liquid sections (a new look drops them), a store on the new
//! automations engine (Growth then writes workflows and versions), a template design with MJML
//! (compiled by mjml) or a project near the size limit, switching on an Automations workflow that
//! is off (the plan's room is checked), a Growth workflow switched by a non-owner.
use super::kit_writes_a::{back, now, parse_in, s_at, uuid_at};
use super::kit_writes_content3::{card, clean_name, facts_of, js_space, lib_err, parse_theme, saved_by, secret_of, theme_row, Facts, MAX_THEMES, THEME_COLS};
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

// ---- Themes -----------------------------------------------------------------------------------

/// `themes.update` (`updateThemeSettings`): the settings saved (the theme's own packs kept),
/// answered with the library card.
pub async fn themes_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_themes_update"), &i)?;
    let id = uuid_at(&p, "id")?;
    let secret = secret_of(ctx)?;
    let current = theme_row(ctx, &p, &id).await?;
    let raw: Value = current.get::<_, Option<Value>>(4).unwrap_or(Value::Null);
    let own = raw.as_object().and_then(|o| o.get("themePacks")).and_then(Value::as_array).map(|l| {
        let mut out: Vec<Value> = Vec::new();
        for x in l.iter().filter(|x| matches!(x.as_str(), Some("zero-drift" | "blocks"))) {
            if !out.contains(x) {
                out.push(x.clone());
            }
        }
        out
    });
    let mut settings = p.get("settings").cloned().unwrap_or(Value::Null);
    let preset = settings.get("preset").cloned();
    if let Some(list) = own {
        let Some(o) = settings.as_object_mut() else { return Err(back("theme settings not an object")) };
        o.insert("themePacks".into(), Value::Array(list));
    }
    parse_theme(&settings)?;
    let facts = facts_of(ctx, &id).await?;
    // Drizzle leaves out a column set to undefined: a theme without `preset` keeps its own.
    let row = match preset {
        None => query_one_c(
            ctx,
            // rust-api-ok: THEME_COLS is a fixed column list
            &format!(r#"update "theme" set "settings" = $1, "updated_at" = $2, "updated_by" = $3 where "theme"."id" = $4 returning {THEME_COLS}"#),
            &[&settings, &now(), &saved_by(ctx), &id],
        )
        .await?,
        Some(v) => {
            let preset: Option<String> = match v {
                Value::Null => None,
                Value::String(s) => Some(s),
                _ => return Err(back("theme preset not text")),
            };
            query_one_c(
                ctx,
                // rust-api-ok: THEME_COLS is a fixed column list
                &format!(r#"update "theme" set "settings" = $1, "preset" = $2, "updated_at" = $3, "updated_by" = $4 where "theme"."id" = $5 returning {THEME_COLS}"#),
                &[&settings, &preset, &now(), &saved_by(ctx), &id],
            )
            .await?
        }
    };
    let out = card(&row, &facts, secret, &ctx.scope.member.store_id)?;
    record_change(ctx, "themes.update", &i, &out).await;
    Ok(out)
}

/// `assertThemeRoom` and `ensureMainTheme` (only when a live theme exists): its id and brand.
async fn room_and_live(ctx: &Ctx<'_>) -> R<(Uuid, Value)> {
    // rust-api-ok: one count of the store's themes (RLS), as assertThemeRoom
    let n: i64 = query_one_c(ctx, r#"select count(*) from "theme""#, &[]).await?.get(0);
    if n >= MAX_THEMES {
        return Err(lib_err("BAD_REQUEST", 400, format!("A store can keep up to {MAX_THEMES} themes")));
    }
    let live = query_opt_c(ctx, r#"select "id", "settings" from "theme" where "theme"."role" = 'main'"#, &[]).await?;
    let Some(live) = live else { return Err(back("no live theme (ensureMainTheme creates one)")) };
    let settings = parse_theme(&live.get::<_, Option<Value>>(1).unwrap_or(Value::Null))?;
    Ok((live.get(0), settings.get("brand").cloned().unwrap_or(Value::Null)))
}

/// A preset's settings (`applyThemePreset({ ...defaultTheme, brand }, id)`) with the live brand.
fn preset_settings(preset: &str, brand: &Value) -> R<Value> {
    let mut s = konst!("theme_create")["presets"][preset]["settings"].clone();
    let Some(o) = s.as_object_mut() else { return Err(back(format!("unknown preset {preset}"))) };
    o.insert("brand".into(), brand.clone());
    Ok(s)
}

/// `name?.trim() ? name : fallback`.
fn name_or(p: &Value, fallback: &str) -> String {
    match s_at(p, "name") {
        Some(n) if !n.trim_matches(js_space).is_empty() => n.to_string(),
        _ => fallback.to_string(),
    }
}

/// Inserts the new unpublished theme and answers `present` with no facts (a new theme has none).
async fn insert_theme(ctx: &Ctx<'_>, name: &str, preset: &str, mut settings: Value, packs: &[&str]) -> R<(Uuid, tokio_postgres::Row)> {
    let Some(o) = settings.as_object_mut() else { return Err(back("theme settings not an object")) };
    o.insert("themePacks".into(), json!(packs));
    parse_theme(&settings)?;
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL and THEME_COLS are fixed fragments; values are parameters
        &format!(r#"insert into "theme" ("id", "store_id", "name", "role", "preset", "settings", "updated_by") values ({NEW_ID_SQL}, $1, $2, 'unpublished', $3, $4, $5) returning {THEME_COLS}"#),
        &[&ctx.scope.member.store_id, &name, &preset, &settings, &saved_by(ctx)],
    )
    .await?;
    Ok((row.get(0), row))
}

fn no_facts() -> Facts {
    Facts { imported: false, has_draft: false, section_count: None, store_packs: Vec::new(), covers: Vec::new() }
}

async fn insert_templates(ctx: &Ctx<'_>, theme_id: &Uuid, rows: &Value) -> R<()> {
    for pair in rows.as_array().into_iter().flatten() {
        let (Some(t), Some(sections)) = (pair.get(0).and_then(Value::as_str), pair.get(1)) else { return Err(back("template constant")) };
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
            &format!(r#"insert into "theme_template" ("id", "store_id", "theme_id", "template", "suffix", "sections") values ({NEW_ID_SQL}, $1, $2, $3, '', $4)"#),
            &[&ctx.scope.member.store_id, theme_id, &t, sections],
        )
        .await?;
    }
    Ok(())
}

/// `themes.create` (`createThemeFromPreset`): the preset's look with the live brand and the live
/// theme's templates.
pub async fn themes_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_themes_create"), &i)?;
    let secret = secret_of(ctx)?;
    let preset = s_at(&p, "preset").unwrap_or_default().to_string();
    let (live, brand) = room_and_live(ctx).await?;
    let fallback = konst!("theme_create")["presets"][preset.as_str()]["name"].as_str().unwrap_or_default().to_string();
    let name = clean_name(s_at(&p, "name").unwrap_or(&fallback))?;
    let liquid = query_opt_c(
        ctx,
        r#"select 1 from "theme_template" where "theme_template"."theme_id" = $1 and jsonb_typeof("sections" -> 'content') = 'array' and exists (select 1 from jsonb_array_elements("sections" -> 'content') s where s ->> 'type' = 'LiquidSection') limit 1"#,
        &[&live],
    )
    .await?;
    if liquid.is_some() {
        return Err(back("live templates hold imported Liquid sections (withoutLiquidSections)"));
    }
    let settings = preset_settings(&preset, &brand)?;
    let (id, row) = insert_theme(ctx, &name, &preset, settings, &[]).await?;
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "theme_template" ("id", "store_id", "theme_id", "template", "suffix", "sections") select {NEW_ID_SQL}, $1, $2, "template", "suffix", "sections" from "theme_template" where "theme_template"."theme_id" = $3 on conflict do nothing"#),
        &[&ctx.scope.member.store_id, &id, &live],
    )
    .await?;
    let out = card(&row, &no_facts(), secret, &ctx.scope.member.store_id)?;
    record_change(ctx, "themes.create", &i, &out).await;
    Ok(out)
}

/// `themes.createBlank` (`createBlankTheme`): Minimal with the live brand, blank templates.
pub async fn themes_create_blank(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_themes_create_blank"), &i)?;
    let secret = secret_of(ctx)?;
    let (_, brand) = room_and_live(ctx).await?;
    let name = clean_name(&name_or(&p, "Blank theme"))?;
    let settings = preset_settings("minimal", &brand)?;
    let (id, row) = insert_theme(ctx, &name, "minimal", settings, &[]).await?;
    insert_templates(ctx, &id, &konst!("theme_create")["blank"]).await?;
    let out = card(&row, &no_facts(), secret, &ctx.scope.member.store_id)?;
    record_change(ctx, "themes.createBlank", &i, &out).await;
    Ok(out)
}

/// `themes.createBlocks` (`createBlocksTheme`): Minimal plus the Blocks tokens and pack, the
/// Blocks starter templates.
pub async fn themes_create_blocks(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_themes_create_blocks"), &i)?;
    let secret = secret_of(ctx)?;
    let (_, brand) = room_and_live(ctx).await?;
    let name = clean_name(&name_or(&p, "Blocks"))?;
    let mut settings = preset_settings("minimal", &brand)?;
    if let Some(o) = settings.as_object_mut() {
        o.insert("blocks".into(), konst!("theme_create")["blocksTokens"].clone());
    }
    let (id, row) = insert_theme(ctx, &name, "minimal", settings, &["blocks"]).await?;
    insert_templates(ctx, &id, &konst!("theme_create")["blocks"]).await?;
    let out = card(&row, &no_facts(), secret, &ctx.scope.member.store_id)?;
    record_change(ctx, "themes.createBlocks", &i, &out).await;
    Ok(out)
}

// ---- Growth automations (legacy runner) -------------------------------------------------------

/// `automationsEngineMode`: a store on the engine hands back.
async fn legacy_only(ctx: &Ctx<'_>) -> R<()> {
    let row = query_opt_c(ctx, r#"select "preferences" ->> 'automationsEngine' from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    if row.and_then(|r| r.get::<_, Option<String>>(0)).as_deref() == Some("engine") {
        return Err(back("store on the automations engine (Growth writes workflows)"));
    }
    Ok(())
}

/// `{ ...row, editable: true, engine: false }`, or null.
fn growth_row(row: Option<&tokio_postgres::Row>) -> V {
    match row.map(row_v) {
        Some(V::O(mut f)) => {
            f.push(("editable".into(), V::Bool(true)));
            f.push(("engine".into(), V::Bool(false)));
            V::O(f)
        }
        Some(v) => v,
        None => V::Null,
    }
}

/// `marketing.automations.create` (`createAutomationFromTemplate`): paused, from the template.
pub async fn growth_auto_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_growth_auto_create"), &i)?;
    legacy_only(ctx).await?;
    let key = s_at(&p, "template").unwrap_or_default();
    let t = &konst!("growth_automation_templates")[key];
    if !t.is_object() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Unknown automation template")));
    }
    let cols = returning_list(ctx, "marketing_automation").await?;
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments; values are parameters
        &format!(r#"insert into "marketing_automation" ("id", "store_id", "template", "trigger", "name", "status", "steps", "settings") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'paused', $5, $6) returning {cols}"#),
        &[&ctx.scope.member.store_id, &key, &t["trigger"].as_str(), &t["name"].as_str(), &t["steps"], &t["settings"]],
    )
    .await?;
    let out = growth_row(Some(&row));
    record_change(ctx, "marketing.automations.create", &i, &out).await;
    Ok(out)
}

/// `marketing.automations.update` (`updateAutomation`): name, steps and settings; null when gone.
pub async fn growth_auto_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_growth_auto_update"), &i)?;
    legacy_only(ctx).await?;
    let id = uuid_at(&p, "id")?;
    let d = p.get("data").cloned().unwrap_or(Value::Null);
    let cols = returning_list(ctx, "marketing_automation").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: the column list is a fixed fragment
        &format!(r#"update "marketing_automation" set "name" = $1, "steps" = $2, "settings" = $3, "updated_at" = $4 where "marketing_automation"."id" = $5 returning {cols}"#),
        &[&d["name"].as_str(), &d["steps"], &d["settings"], &now(), &id],
    )
    .await?;
    let out = growth_row(row.as_ref());
    record_change(ctx, "marketing.automations.update", &i, &out).await;
    Ok(out)
}

/// `marketing.automations.setStatus` (`setAutomationStatus`): active or paused; null when gone.
pub async fn growth_auto_status(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_growth_auto_status"), &i)?;
    legacy_only(ctx).await?;
    let id = uuid_at(&p, "id")?;
    let cols = returning_list(ctx, "marketing_automation").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: the column list is a fixed fragment
        &format!(r#"update "marketing_automation" set "status" = $1, "updated_at" = $2 where "marketing_automation"."id" = $3 returning {cols}"#),
        &[&s_at(&p, "status"), &now(), &id],
    )
    .await?;
    let out = growth_row(row.as_ref());
    record_change(ctx, "marketing.automations.setStatus", &i, &out).await;
    Ok(out)
}

/// `marketing.automations.delete` (`deleteAutomation`): answers nothing.
pub async fn growth_auto_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_growth_auto_delete"), &i)?;
    legacy_only(ctx).await?;
    let id = uuid_at(&p, "id")?;
    exec_c(ctx, r#"delete from "marketing_automation" where "marketing_automation"."id" = $1"#, &[&id]).await?;
    let out = crate::rpc::undefined();
    record_change(ctx, "marketing.automations.delete", &i, &out).await;
    Ok(out)
}

// ---- Email templates ----------------------------------------------------------------------------

const MAX_DESIGN_PROJECT: usize = 2_000_000;
const MAX_EMAIL_TEMPLATES: i64 = 100;

/// `marketing.emailTemplates.create` for a design with no MJML (`compiled` stores `html: ''`).
pub async fn email_templates_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    // The project's size refine is checked here (JSON text length); the rest is the Zod copy.
    let mut prog = zprog!("in_email_templates_create").clone();
    prog["keys"][1][1]["keys"][0][1] = json!({ "t": "any" });
    let p = parse_in(&prog, &i)?;
    let design = p.get("design").cloned().unwrap_or(Value::Null);
    // `z.unknown().refine(...)` is not optional: Zod refuses a design without `project`.
    if design.get("project").is_none() {
        return Err(back("design without project (zod refuses)"));
    }
    let project_len = serde_json::to_string(design.get("project").unwrap_or(&Value::Null)).map(|s| s.encode_utf16().count()).unwrap_or(usize::MAX);
    if project_len > MAX_DESIGN_PROJECT * 9 / 10 {
        return Err(back("design project near its size limit (JSON.stringify length)"));
    }
    if !design.get("mjml").and_then(Value::as_str).unwrap_or_default().trim_matches(js_space).is_empty() {
        return Err(back("template design with MJML (compiled by mjml)"));
    }
    // rust-api-ok: one count of the store's templates (RLS), as listEmailTemplates' length
    let n: i64 = query_one_c(ctx, r#"select count(*) from "marketing_email_template""#, &[]).await?.get(0);
    if n >= MAX_EMAIL_TEMPLATES {
        return Err(Out::Err(RpcError::new("CONFLICT", 409, format!("A store can keep up to {MAX_EMAIL_TEMPLATES} email templates. Delete one first."))));
    }
    let mut stored = design;
    if let Some(o) = stored.as_object_mut() {
        o.insert("html".into(), Value::String(String::new()));
    }
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "marketing_email_template" ("id", "store_id", "name", "design") values ({NEW_ID_SQL}, $1, $2, $3) returning "id", "name""#),
        &[&ctx.scope.member.store_id, &s_at(&p, "name"), &stored],
    )
    .await?;
    let out = V::obj().set("id", row.get::<_, Uuid>(0).to_string()).set("name", row.get::<_, String>(1)).build();
    record_change(ctx, "marketing.emailTemplates.create", &i, &out).await;
    Ok(out)
}

// ---- Automations app ------------------------------------------------------------------------------

/// `automations.setStatus` (`setWorkflowStatus`): on (published, already on or a Growth one) or
/// off, cancelling waiting runs when asked; answered with the workflow detail.
pub async fn automations_set_status(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_automations_set_status"), &i)?;
    let id = uuid_at(&p, "id")?;
    let row = query_opt_c(ctx, r#"select "status", "origin", "published_version_id" from "automation_workflow" where "automation_workflow"."id" = $1"#, &[&id]).await?;
    if let Some(r) = &row {
        if !ctx.scope.is_owner && r.get::<_, String>(1) == "growth" {
            return Err(back("growth workflow: also needs a marketing grant (TS checks)"));
        }
    }
    let Some(r) = row else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Workflow not found"))) };
    let (status, origin, published): (String, String, Option<Uuid>) = (r.get(0), r.get(1), r.get(2));
    let to = s_at(&p, "status").unwrap_or_default().to_string();
    let at = now();
    if to == "on" {
        if published.is_none() {
            return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Publish it first")));
        }
        if status != "on" && origin != "growth" {
            return Err(back("switching a workflow on: the plan's room is checked (canTurnOnAnother)"));
        }
    }
    // The detail is read (and could hand back) before anything changes.
    super::kit_batch5::automation_get(ctx, In::new(json!({ "id": id.to_string() }))).await?;
    if to != "on" && s_at(&p, "waitingRuns") == Some("cancel") {
        exec_c(
            ctx,
            r#"update "automation_run" set "status" = 'cancelled', "stop_reason" = 'workflow_off', "finished_at" = $1 where ("automation_run"."workflow_id" = $2 and "automation_run"."status" in ('queued', 'running', 'waiting', 'awaiting_approval'))"#,
            &[&at, &id],
        )
        .await?;
    }
    if to == "on" {
        exec_c(ctx, r#"update "automation_workflow" set "status" = $1, "problem" = null, "updated_at" = $2 where "automation_workflow"."id" = $3"#, &[&to, &at, &id]).await?;
    } else {
        exec_c(ctx, r#"update "automation_workflow" set "status" = $1, "updated_at" = $2 where "automation_workflow"."id" = $3"#, &[&to, &at, &id]).await?;
    }
    let out = match super::kit_batch5::automation_get(ctx, In::new(json!({ "id": id.to_string() }))).await? {
        V::Null => return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Workflow not found"))),
        v => v,
    };
    record_change(ctx, "automations.setStatus", &i, &out).await;
    Ok(out)
}
