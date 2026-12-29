//! Theme code and Liquid writes (26 Dec, unswept), with the `liquid` and `ammonia` crates:
//! `themes.code.save`, `themes.code.create`, `themes.code.publish`, `themes.code.publishAll`,
//! `themes.customSections.save`, `themes.import.saveSettings`.
//!
//! Sources: api `routers/theme-code.ts`, `routers/theme-templates.ts` (customSections),
//! `routers/themes.ts` (import.saveSettings); core `theme-code/{files,drafts,check,paths}.ts`,
//! `theme/custom-sections{,-service}.ts`, `theme/embeds.ts`, `theme-import/theme-settings{,-store}.ts`.
//!
//! Hands back (TS answers), before anything is written:
//! - a Liquid file the `liquid` crate cannot read (TS words LiquidJS's error), see `liquid_check.rs`;
//! - Custom HTML sanitize-html would change, see `embed_clean.rs`;
//! - native (our own) themes' template and settings saves and alternate-template creation
//!   (`saveTemplateDraft` + bindings + `ThemeSchema`); their JSON check errors are answered here;
//! - template drafts with connected sources or lists at publishAll (catalog check), as content6;
//! - keys JS orders differently (array-index keys, `__proto__`), numbers JS prints differently,
//!   a schema file serde cannot read, a settings schema shape that makes TS throw;
//! - an imported theme's publish with no BullMQ connection (TS queues the convert job).
//!
//! The screenshot job TS asks for never reaches Redis (job id `theme-shot:<id>` has a ':', see
//! content6), so none is queued here. The convert job (`{themes}-convert`, id = theme id, 10 min
//! delay) is queued after commit; TS adds it inside the call.
use super::ai_client::{js_trim, u16len, u16slice};
use super::embed_clean::{is_stored_block, map_nested, sanitize_embeds};
use super::kit_writes_a::{back, now, parse_in, s_at, uuid_at};
use super::kit_writes_content3::{lib_err, saved_by};
use super::liquid_check::{check_json, code_problems, Problem, Undecided};
use super::writes::{record_change, NEW_ID_SQL};
use super::{bull_writer, exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::OnceLock;
use uuid::Uuid;

fn und(u: Undecided) -> Out {
    back(u.0)
}

fn bad(msg: impl Into<String>) -> Out {
    lib_err("BAD_REQUEST", 400, msg)
}

fn not_found(msg: impl Into<String>) -> Out {
    lib_err("NOT_FOUND", 404, msg)
}

fn byte_len(s: &str) -> i32 {
    i32::try_from(s.len()).unwrap_or(i32::MAX)
}

/// `checksumOf`: SHA-256 of the UTF-8 bytes, hex, first 16.
fn checksum_of(s: &str) -> String {
    let d = Sha256::digest(s.as_bytes());
    d.iter().map(|b| format!("{b:02x}")).collect::<String>()[..16].to_string()
}

/// `themeKind`: true for an imported theme; 404 `No theme <id>` (id as sent) when it is missing.
async fn theme_kind(ctx: &Ctx<'_>, raw: &str, theme: &Uuid) -> R<bool> {
    if query_opt_c(ctx, r#"select "id" from "theme" where "theme"."id" = $1"#, &[theme]).await?.is_none() {
        return Err(not_found(format!("No theme {raw}")));
    }
    Ok(query_opt_c(ctx, r#"select "id" from "theme_import" where "theme_import"."theme_id" = $1"#, &[theme]).await?.is_some())
}

/// `touchTheme(tx, id, by)`.
async fn touch_theme(ctx: &Ctx<'_>, theme: &Uuid, by: &str) -> R<()> {
    let at = now();
    if by.is_empty() {
        exec_c(ctx, r#"update "theme" set "updated_at" = $1 where "theme"."id" = $2"#, &[&at, theme]).await?;
    } else {
        exec_c(ctx, r#"update "theme" set "updated_at" = $1, "updated_by" = $2 where "theme"."id" = $3"#, &[&at, &by, theme]).await?;
    }
    Ok(())
}

/// `queueThemeConvert` for an imported theme, added once the call commits.
fn queue_convert(ctx: &Ctx<'_>, theme: &Uuid) {
    let tid = theme.to_string();
    let data = json!({ "storeId": ctx.scope.member.store_id.to_string(), "themeId": tid }).to_string();
    bull_writer::after_commit(bull_writer::OwnedJob {
        queue: "{themes}-convert",
        name: "theme.convert",
        data_json: data,
        job_id: tid.clone(),
        delay: 600_000,
        opts: vec![
            ("jobId", bull_writer::P::s(tid)),
            ("delay", bull_writer::P::n(600_000)),
            ("attempts", bull_writer::P::n(2)),
            ("removeOnComplete", bull_writer::P::Bool(true)),
            ("removeOnFail", bull_writer::P::Bool(true)),
        ],
    });
}

fn import_only(path: &str) -> bool {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| regex::Regex::new(r"^(templates/.+\.json|sections/(?:header|footer)-group\.json|config/settings_data\.json)$").expect("re")).is_match(path)
}

fn problem_at_line(p: &Problem) -> String {
    format!("Line {}, column {}: {}", p.line, p.column, p.message)
}

// ---- themes.code.save -----------------------------------------------------------------------------

/// `themes.code.save` (`saveCodeFile`): an imported theme's file saved as a draft (none when it is
/// the published text again); refused with the first problem when it does not read.
pub async fn code_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_lq_code_save"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
    let raw = s_at(&p, "themeId").unwrap_or_default().to_string();
    let path = s_at(&p, "path").unwrap_or_default().to_string();
    let body = s_at(&p, "body").unwrap_or_default().to_string();
    let imported = theme_kind(ctx, &raw, &theme).await?;
    if !imported {
        if let Some(pr) = check_json(&body, false).map_err(und)? {
            return Err(bad(problem_at_line(&pr)));
        }
        return Err(back("native theme saves (templates, theme settings) stay on TS"));
    }
    if let Some(pr) = code_problems(&path, &body).map_err(und)? {
        return Err(bad(problem_at_line(&pr)));
    }
    let row = query_opt_c(
        ctx,
        r#"select "id", "body", "draft_body", "encoding" from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."path" = $2)"#,
        &[&theme, &path],
    )
    .await?
    .ok_or_else(|| not_found(format!("No file {path}")))?;
    let id: Uuid = row.get(0);
    let saved: String = row.get(1);
    let draft_now: Option<String> = row.get(2);
    let encoding: String = row.get(3);
    if encoding != "utf8" || import_only(&path) {
        return Err(bad("This file cannot be changed in Edit code"));
    }
    let draft: Option<String> = if saved == body { None } else { Some(body) };
    if draft_now != draft {
        exec_c(ctx, r#"update "theme_file" set "draft_body" = $1 where "theme_file"."id" = $2"#, &[&draft, &id]).await?;
    }
    let out = V::obj().set("path", path.as_str()).set("savedAt", V::Date(now())).set("draft", draft.is_some()).build();
    record_change(ctx, "themes.code.save", &i, &out).await;
    Ok(out)
}

// ---- themes.code.create ---------------------------------------------------------------------------

/// `NEW_FILE_KINDS`: folder and extension.
fn new_file_kind(kind: &str) -> Option<(&'static str, &'static str)> {
    Some(match kind {
        "section" => ("sections", ".liquid"),
        "snippet" => ("snippets", ".liquid"),
        "block" => ("blocks", ".liquid"),
        "template" => ("templates", ".json"),
        "stylesheet" => ("assets", ".css"),
        "script" => ("assets", ".js"),
        "layout" => ("layout", ".liquid"),
        "locale" => ("locales", ".json"),
        _ => return None,
    })
}

/// `themeContentType(path).type` for the extensions a new file can have.
fn text_type(ext: &str) -> &'static str {
    match ext {
        ".liquid" => "text/x-liquid",
        ".json" => "application/json",
        ".css" => "text/css",
        _ => "text/javascript",
    }
}

/// `NEW_FILE_NAME`: `/^[a-z0-9][a-z0-9-]{0,59}$/`.
fn new_file_name_ok(part: &str) -> bool {
    let b = part.as_bytes();
    !b.is_empty() && b.len() <= 60 && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit()) && b[1..].iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// `newFileBody`.
fn new_file_body(kind: &str, name: &str) -> String {
    let spaced = name.replace('-', " ");
    let mut cs = spaced.chars();
    let title = match cs.next() {
        Some(c) if c.is_ascii_alphanumeric() || c == '_' => format!("{}{}", c.to_ascii_uppercase(), cs.as_str()),
        _ => spaced.clone(),
    };
    match kind {
        "section" => format!("<section class=\"{name} page-width\">\n  <h2>{{{{ section.settings.heading | escape }}}}</h2>\n</section>\n\n{{% schema %}}\n{{\n  \"name\": \"{title}\",\n  \"settings\": [\n    {{ \"type\": \"text\", \"id\": \"heading\", \"label\": \"Heading\", \"default\": \"{title}\" }}\n  ],\n  \"presets\": [{{ \"name\": \"{title}\" }}]\n}}\n{{% endschema %}}\n"),
        "block" => format!("<div {{{{ block.shopify_attributes }}}}>\n  {{{{ block.settings.text }}}}\n</div>\n\n{{% schema %}}\n{{\n  \"name\": \"{title}\",\n  \"settings\": [{{ \"type\": \"text\", \"id\": \"text\", \"label\": \"Text\" }}]\n}}\n{{% endschema %}}\n"),
        "template" => "{\n  \"sections\": {},\n  \"order\": []\n}\n".to_string(),
        "locale" => "{}\n".to_string(),
        "stylesheet" => format!("/* {title} */\n"),
        "script" => format!("// {title}\n"),
        _ => String::new(),
    }
}

/// `themes.code.create` (`createCodeFile`): "Add a new file" in an imported theme.
pub async fn code_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_lq_code_create"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
    let raw = s_at(&p, "themeId").unwrap_or_default().to_string();
    let kind = s_at(&p, "kind").unwrap_or_default().to_string();
    let name = s_at(&p, "name").unwrap_or_default().to_string();
    let imported = theme_kind(ctx, &raw, &theme).await?;
    if !imported && kind != "template" {
        return Err(bad("This theme cannot have that kind of file"));
    }
    if !imported {
        return Err(back("native alternate templates (createTemplateAlternate) stay on TS"));
    }
    let (folder, ext) = new_file_kind(&kind).ok_or_else(|| back("input: kind"))?;
    let parts: Vec<&str> = name.split('.').collect();
    if !parts.iter().all(|p| new_file_name_ok(p)) || parts.len() > 2 {
        return Err(bad("Use lowercase letters, numbers and hyphens"));
    }
    let path = format!("{folder}/{name}{ext}");
    if query_opt_c(ctx, r#"select "id" from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."path" = $2)"#, &[&theme, &path]).await?.is_some() {
        return Err(bad("A file with that name already exists"));
    }
    let body = new_file_body(&kind, parts[0]);
    let at = now();
    let by = saved_by(ctx);
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "theme_file" ("id", "store_id", "theme_id", "path", "body", "encoding", "content_type", "size", "checksum", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'utf8', $5, $6, $7, $8)"#),
        &[&ctx.scope.member.store_id, &theme, &path, &body, &text_type(ext), &byte_len(&body), &checksum_of(&body), &at],
    )
    .await?;
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "theme_file_version" ("id", "store_id", "theme_id", "path", "body", "reason", "created_by", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'create', $5, $6)"#),
        &[&ctx.scope.member.store_id, &theme, &path, &body, &by, &at],
    )
    .await?;
    exec_c(ctx, r#"update "theme_import" set "updated_at" = $1 where "theme_import"."theme_id" = $2"#, &[&at, &theme]).await?;
    touch_theme(ctx, &theme, &by).await?;
    let out = V::obj().set("path", path.as_str()).build();
    record_change(ctx, "themes.code.create", &i, &out).await;
    Ok(out)
}

// ---- themes.code.publish / publishAll ---------------------------------------------------------------

struct DraftFile {
    id: Uuid,
    path: String,
    body: String,
    draft: String,
    created_at: chrono::DateTime<chrono::Utc>,
}

async fn draft_files(ctx: &Ctx<'_>, theme: &Uuid) -> R<Vec<DraftFile>> {
    Ok(query_c(
        ctx,
        // rust-api-ok: one theme's unpublished Edit code saves (a handful)
        r#"select "id", "path", "body", "draft_body", "created_at" from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."draft_body" is not null)"#,
        &[theme],
    )
    .await?
    .iter()
    .map(|r| DraftFile { id: r.get(0), path: r.get(1), body: r.get(2), draft: r.get::<_, Option<String>>(3).unwrap_or_default(), created_at: r.get(4) })
    .collect())
}

/// The check `publishCodeDrafts` runs on every draft before anything goes live.
fn check_drafts(rows: &[DraftFile]) -> R<()> {
    for row in rows {
        if let Some(pr) = code_problems(&row.path, &row.draft).map_err(und)? {
            return Err(bad(format!("{}, line {}: {}", row.path, pr.line, pr.message)));
        }
    }
    Ok(())
}

/// `publishCodeDrafts` after its checks: every draft goes live, with its import copy kept the
/// first time and a `save` version each; the newest 30 versions per file kept.
async fn publish_drafts(ctx: &Ctx<'_>, theme: &Uuid, rows: &[DraftFile], by: &str) -> R<i64> {
    if rows.is_empty() {
        return Ok(0);
    }
    let at = now();
    let store = ctx.scope.member.store_id;
    for row in rows {
        let earlier = query_opt_c(ctx, r#"select "id" from "theme_file_version" where ("theme_file_version"."theme_id" = $1 and "theme_file_version"."path" = $2) limit $3"#, &[theme, &row.path, &1i64]).await?;
        if earlier.is_none() {
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
                &format!(r#"insert into "theme_file_version" ("id", "store_id", "theme_id", "path", "body", "reason", "created_by", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'import', null, $5)"#),
                &[&store, theme, &row.path, &row.body, &row.created_at],
            )
            .await?;
        }
        exec_c(
            ctx,
            r#"update "theme_file" set "body" = $1, "draft_body" = null, "size" = $2, "checksum" = $3 where "theme_file"."id" = $4"#,
            &[&row.draft, &byte_len(&row.draft), &checksum_of(&row.draft), &row.id],
        )
        .await?;
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
            &format!(r#"insert into "theme_file_version" ("id", "store_id", "theme_id", "path", "body", "reason", "created_by", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'save', $5, $6)"#),
            &[&store, theme, &row.path, &row.draft, &by, &at],
        )
        .await?;
        exec_c(
            ctx,
            r#"delete from "theme_file_version" where "theme_file_version"."id" in (select id from (select id, row_number() over (order by created_at desc, id desc) as n from "theme_file_version" where "theme_file_version"."theme_id" = $1 and "theme_file_version"."path" = $2) ranked where n > 30)"#,
            &[theme, &row.path],
        )
        .await?;
    }
    exec_c(ctx, r#"update "theme_import" set "updated_at" = $1 where "theme_import"."theme_id" = $2"#, &[&at, theme]).await?;
    touch_theme(ctx, theme, by).await?;
    Ok(rows.len() as i64)
}

/// `themes.code.publish` (`publishCodeDrafts`): every Edit code save of an imported theme goes
/// live together; then the convert job.
pub async fn code_publish(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_lq_theme_id"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
    let raw = s_at(&p, "themeId").unwrap_or_default().to_string();
    let imported = theme_kind(ctx, &raw, &theme).await?;
    let mut published = 0;
    if imported {
        if !bull_writer::configured() {
            return Err(back("no BullMQ connection for the theme convert job"));
        }
        let rows = draft_files(ctx, &theme).await?;
        check_drafts(&rows)?;
        published = publish_drafts(ctx, &theme, &rows, &saved_by(ctx)).await?;
        queue_convert(ctx, &theme);
    }
    let out = V::obj().set("published", published).build();
    record_change(ctx, "themes.code.publish", &i, &out).await;
    Ok(out)
}

/// `snapshotTheme`, answering the batch id (None when the theme has no saved templates).
async fn snapshot(ctx: &Ctx<'_>, theme: &Uuid, by: &str) -> R<Option<Uuid>> {
    let has = query_opt_c(ctx, r#"select 1 from "theme_template" where "theme_template"."theme_id" = $1 limit 1"#, &[theme]).await?;
    if has.is_none() {
        return Ok(None);
    }
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let batch: Uuid = query_one_c(ctx, &format!("select {NEW_ID_SQL}"), &[]).await?.get(0);
    let by_opt: Option<&str> = Some(by);
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "theme_version" ("id", "store_id", "theme_id", "batch_id", "reason", "template", "suffix", "sections", "created_by") select {NEW_ID_SQL}, $1, $2, $3, 'save', t."template", t."suffix", t."sections", $4 from "theme_template" t where t."theme_id" = $2"#),
        &[&ctx.scope.member.store_id, theme, &batch, &by_opt],
    )
    .await?;
    exec_c(
        ctx,
        r#"delete from "theme_version" where "theme_version"."id" in (select id from (select id, row_number() over (partition by template, suffix order by created_at desc, id desc) as n from "theme_version" where "theme_version"."theme_id" = $1) ranked where n > 20)"#,
        &[theme],
    )
    .await?;
    Ok(Some(batch))
}

/// `themes.code.publishAll` (`publishThemeDrafts`): Customize's template drafts saved and Edit
/// code's files live in one step, one version entry for a live theme; then the convert job.
pub async fn code_publish_all(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_lq_theme_id"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
    let raw = s_at(&p, "themeId").unwrap_or_default().to_string();
    let imported = theme_kind(ctx, &raw, &theme).await?;
    let drafts = query_c(
        ctx,
        // rust-api-ok: the theme's drafts (one per edited template)
        r#"select "draft"::text from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."draft" is not null)"#,
        &[&theme],
    )
    .await?;
    if drafts.iter().any(|r| {
        let t: String = r.get(0);
        t.contains("\"$source\"") || t.contains("\"$loop\"")
    }) {
        return Err(back("drafts with connected sources (Save checks the store's catalog)"));
    }
    let rows = if imported { draft_files(ctx, &theme).await? } else { Vec::new() };
    check_drafts(&rows)?;
    let will_queue = imported && (!drafts.is_empty() || !rows.is_empty());
    if will_queue && !bull_writer::configured() {
        return Err(back("no BullMQ connection for the theme convert job"));
    }
    let at = now();
    let saved = query_c(
        ctx,
        r#"update "theme_template" set "sections" = "theme_template"."draft", "draft" = null, "updated_at" = $1 where ("theme_template"."theme_id" = $2 and "theme_template"."draft" is not null) returning "id""#,
        &[&at, &theme],
    )
    .await?
    .len() as i64;
    let by = saved_by(ctx);
    let published = publish_drafts(ctx, &theme, &rows, &by).await?;
    if saved > 0 {
        touch_theme(ctx, &theme, &by).await?;
    }
    let live = query_opt_c(ctx, r#"select 1 from "theme" where "theme"."id" = $1 and "theme"."role" = 'main'"#, &[&theme]).await?.is_some();
    let version = if live && saved > 0 { snapshot(ctx, &theme, &by).await? } else { None };
    if imported && (saved > 0 || published > 0) {
        queue_convert(ctx, &theme);
    }
    let out = V::obj().set("saved", saved).set("published", published).set("versionId", version.map(|v| V::S(v.to_string())).unwrap_or(V::Null)).build();
    record_change(ctx, "themes.code.publishAll", &i, &out).await;
    Ok(out)
}

// ---- JS number and key rules ------------------------------------------------------------------------

/// A key JS orders first (canonical array index) or treats specially (`__proto__`).
fn odd_key(k: &str) -> bool {
    let index = !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit()) && (k == "0" || !k.starts_with('0')) && k.parse::<u64>().is_ok_and(|n| n < 4_294_967_295);
    index || k == "__proto__"
}

/// A number as `JSON.stringify` writes it after JS read it, or None where the two may differ.
fn js_f64(f: f64) -> Option<Value> {
    if !f.is_finite() {
        return None;
    }
    if f == 0.0 {
        return Some(json!(0));
    }
    if f.fract() == 0.0 {
        return (f.abs() <= 9_007_199_254_740_992.0).then(|| json!(f as i64));
    }
    if f.abs() < 0.001 {
        return None;
    }
    serde_json::Number::from_f64(f).map(Value::Number)
}

fn js_number(n: &serde_json::Number) -> Option<Value> {
    if let Some(i) = n.as_i64() {
        return (i.unsigned_abs() <= 1 << 53).then(|| json!(i));
    }
    if let Some(u) = n.as_u64() {
        return (u <= 1 << 53).then(|| json!(u));
    }
    js_f64(n.as_f64()?)
}

/// The value as JS would hold and write it: numbers re-written; None for an odd key or number.
fn js_value(v: &Value) -> Option<Value> {
    Some(match v {
        Value::Number(n) => js_number(n)?,
        Value::Array(a) => Value::Array(a.iter().map(js_value).collect::<Option<_>>()?),
        Value::Object(o) => {
            let mut out = Map::new();
            for (k, x) in o {
                if odd_key(k) {
                    return None;
                }
                out.insert(k.clone(), js_value(x)?);
            }
            Value::Object(out)
        }
        _ => v.clone(),
    })
}

fn js_values(v: &Value) -> R<Value> {
    js_value(v).ok_or_else(|| back("keys or numbers JS orders or writes differently"))
}

/// JS truthiness of a JSON value.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `JSON.stringify(value).length` in UTF-8 bytes, for a value already passed through `js_value`.
fn json_bytes(v: &Value) -> usize {
    serde_json::to_string(v).map(|s| s.len()).unwrap_or(usize::MAX)
}

// ---- themes.customSections.save ------------------------------------------------------------------------

/// `blockDepth`.
fn block_depth(v: &Value) -> usize {
    match v {
        Value::Array(a) => a.iter().map(block_depth).max().unwrap_or(0),
        Value::Object(o) => {
            let inner = o.values().map(block_depth).max().unwrap_or(0);
            if is_stored_block(o) {
                inner + 1
            } else {
                inner
            }
        }
        _ => 0,
    }
}

/// `firstImageUrl`: the first `{ url, alt }` whose url is https or a site path, depth first.
fn first_image_url(v: &Value) -> Option<String> {
    match v {
        Value::Array(a) => a.iter().find_map(first_image_url),
        Value::Object(o) => {
            if let (Some(Value::String(url)), Some(Value::String(_))) = (o.get("url"), o.get("alt")) {
                if url.starts_with("https://") || (url.starts_with('/') && !url.starts_with("//")) {
                    return Some(url.clone());
                }
            }
            o.values().find_map(first_image_url)
        }
        _ => None,
    }
}

fn has_liquid_section(v: &Value) -> bool {
    match v {
        Value::Array(a) => a.iter().any(has_liquid_section),
        Value::Object(o) => (is_stored_block(o) && o.get("type").and_then(Value::as_str) == Some("LiquidSection")) || o.values().any(has_liquid_section),
        _ => false,
    }
}

/// `parseCustomSections`: the stored list without malformed entries.
fn parse_custom_sections(raw: Option<Value>) -> Vec<Value> {
    let Some(Value::Array(list)) = raw else { return Vec::new() };
    list.into_iter()
        .filter(|s| s.as_object().is_some_and(|o| o.get("id").is_some_and(Value::is_string) && o.get("name").is_some_and(Value::is_string) && o.get("block").and_then(Value::as_object).is_some_and(is_stored_block)))
        .collect()
}

/// `themes.customSections.save` (`saveCustomSection`): a copy of the selected section in the
/// store's "My sections", editor-only keys removed and Custom HTML sanitised.
pub async fn custom_sections_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_lq_custom_save"), &i)?;
    let block_in = p.get("block").cloned().unwrap_or(Value::Null);
    let block_in = js_values(&block_in)?;
    let name = u16slice(js_trim(s_at(&p, "name").unwrap_or_default()), 60).ok_or_else(|| back("name cut inside an emoji"))?;
    if name.is_empty() {
        return Err(bad("Give the section a name"));
    }
    let clean = map_nested(&block_in, &mut |mut b| {
        if let Some(Value::Object(props)) = b.get_mut("props") {
            props.remove("resolved");
            props.remove("_hidden");
        }
        Ok(b)
    })
    .map_err(und)?;
    let block = sanitize_embeds(&clean).map_err(und)?;
    if block_depth(&block) > 8 {
        return Err(bad("This section is nested too deeply to save"));
    }
    if json_bytes(&block) > 64_000 {
        return Err(bad("This section is too large to save. Remove a few blocks first."));
    }
    let thumbnail = first_image_url(&block);
    let row = query_opt_c(ctx, r#"select ("store"."preferences" -> 'customSections') from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let stored: Option<Value> = row.and_then(|r| r.get::<_, Option<Value>>(0));
    let list = parse_custom_sections(match stored {
        Some(v) => Some(js_values(&v)?),
        None => None,
    });
    if list.len() >= 40 {
        return Err(bad("You can keep 40 sections. Delete one to save another."));
    }
    let id: Uuid = query_one_c(ctx, "select gen_random_uuid()", &[]).await?.get(0);
    let created = now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let mut section = Map::new();
    section.insert("id".into(), json!(id.to_string()));
    section.insert("name".into(), json!(name));
    section.insert("thumbnail".into(), thumbnail.map(Value::String).unwrap_or(Value::Null));
    section.insert("block".into(), block.clone());
    section.insert("createdAt".into(), json!(created));
    if let Some(t) = s_at(&p, "themeId").filter(|t| !t.is_empty()) {
        if has_liquid_section(&block) {
            section.insert("themeId".into(), json!(t));
        }
    }
    let section = Value::Object(section);
    let mut next = vec![section.clone()];
    next.extend(list);
    let next = Value::Array(next);
    if json_bytes(&next) > 1_000_000 {
        return Err(bad("Your saved sections are full. Delete one to save another."));
    }
    exec_c(
        ctx,
        r#"update "store" set "preferences" = jsonb_set(coalesce("store"."preferences", '{}'::jsonb), '{customSections}', $1::jsonb, true) where "store"."id" = $2"#,
        &[&next, &ctx.scope.member.store_id],
    )
    .await?;
    let out = V::J(section);
    record_change(ctx, "themes.customSections.save", &i, &out).await;
    Ok(out)
}

// ---- themes.import.saveSettings ---------------------------------------------------------------------

/// `stripJsonComments`.
fn strip_json_comments(text: &str) -> String {
    let c: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut in_string = false;
    let mut i = 0;
    while i < c.len() {
        let ch = c[i];
        let next = c.get(i + 1).copied();
        if in_string {
            out.push(ch);
            if ch == '\\' {
                if let Some(n) = next {
                    out.push(n);
                }
                i += 1;
            } else if ch == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        if ch == '"' {
            in_string = true;
            out.push(ch);
        } else if ch == '/' && next == Some('*') {
            let rest: String = c[i + 2..].iter().collect();
            match rest.find("*/") {
                None => i = c.len(),
                Some(b) => i = i + 2 + rest[..b].chars().count() + 1,
            }
        } else if ch == '/' && next == Some('/') {
            match c[i + 2..].iter().position(|&x| x == '\n') {
                None => i = c.len(),
                Some(p) => i = i + 2 + p - 1,
            }
        } else {
            out.push(ch);
        }
        i += 1;
    }
    out
}

/// `parseThemeJson`, where serde and `JSON.parse` agree; None = TS may read it differently.
pub(super) fn parse_theme_json(text: &str) -> Option<Value> {
    static TRAIL: OnceLock<regex::Regex> = OnceLock::new();
    let clean = strip_json_comments(text);
    if let Ok(v) = serde_json::from_str::<Value>(&clean) {
        return Some(v);
    }
    let re = TRAIL.get_or_init(|| regex::Regex::new(r"(?s),([\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]*[}\]])").expect("re"));
    serde_json::from_str::<Value>(&re.replace_all(&clean, "$1")).ok()
}

/// `isValueSetting`; Err where TS throws (a null entry).
fn is_value_setting(s: &Value) -> Result<bool, ()> {
    match s {
        Value::Null => Err(()),
        Value::Object(o) => Ok(o.get("id").is_some_and(Value::is_string) && !matches!(o.get("type").and_then(Value::as_str), Some("header" | "paragraph"))),
        _ => Ok(false),
    }
}

const MAX_TEXT: usize = 20_000;

fn is_js_ws(c: char) -> bool {
    super::ai_client::is_js_ws(c)
}

/// `HANDLE`: `/^[\w-]{1,200}$/`.
fn handle_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 200 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `safeUrl`: '' or an http(s) / site-path address without quotes, spaces or brackets.
fn safe_url(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?;
    if s.is_empty() {
        return Some(String::new());
    }
    if u16len(s) > 2000 {
        return None;
    }
    let lower = s.get(..8).map(str::to_ascii_lowercase).unwrap_or_default();
    let rest = if lower.starts_with("https://") {
        &s[8..]
    } else if lower.starts_with("http://") {
        &s[7..]
    } else if let Some(r) = s.strip_prefix('/') {
        r
    } else {
        return None;
    };
    rest.chars().all(|c| !is_js_ws(c) && !matches!(c, '"' | '\'' | '<' | '>' | '\\' | '`')).then(|| s.to_string())
}

/// `size`: a positive dimension under 100,000, rounded.
fn size_of(v: Option<&Value>) -> Option<i64> {
    let f = v?.as_f64()?;
    (f.is_finite() && f > 0.0 && f < 100_000.0).then(|| f.round() as i64)
}

fn clamp_num(f: f64, lo: f64, hi: f64) -> f64 {
    hi.min(lo.max(f))
}

type Clean = Result<Option<Value>, Out>;

/// `cleanImage`.
fn clean_image(value: &Value) -> Clean {
    match value {
        Value::Null => return Ok(Some(json!({ "url": "", "alt": "" }))),
        Value::String(s) if s.is_empty() => return Ok(Some(json!({ "url": "", "alt": "" }))),
        Value::Object(_) | Value::Array(_) => {}
        _ => return Ok(None),
    }
    let empty = Map::new();
    let v = value.as_object().unwrap_or(&empty);
    let url_in = match v.get("url") {
        None | Some(Value::Null) => Value::String(String::new()),
        Some(x) => x.clone(),
    };
    let Some(url) = safe_url(Some(&url_in)) else { return Ok(None) };
    let alt = match v.get("alt") {
        Some(Value::String(a)) => u16slice(a, 500).ok_or_else(|| back("alt cut inside an emoji"))?,
        _ => String::new(),
    };
    let mut out = Map::new();
    out.insert("url".into(), json!(url));
    out.insert("alt".into(), json!(alt));
    if let Some(w) = size_of(v.get("width")).filter(|w| *w != 0) {
        out.insert("width".into(), json!(w));
    }
    if let Some(h) = size_of(v.get("height")).filter(|h| *h != 0) {
        out.insert("height".into(), json!(h));
    }
    if let Some(Value::Object(f)) = v.get("focal") {
        if let (Some(x), Some(y)) = (f.get("x").and_then(Value::as_f64), f.get("y").and_then(Value::as_f64)) {
            let fx = js_f64(clamp_num(x, 0.0, 100.0)).ok_or_else(|| back("focal number"))?;
            let fy = js_f64(clamp_num(y, 0.0, 100.0)).ok_or_else(|| back("focal number"))?;
            out.insert("focal".into(), json!({ "x": fx, "y": fy }));
        }
    }
    Ok(Some(Value::Object(out)))
}

/// `cleanSchemes`.
fn clean_schemes(setting: &Map<String, Value>, value: &Value) -> Clean {
    let Value::Object(schemes) = value else { return Ok(None) };
    let definition: Vec<Value> = match setting.get("definition") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(d)) => {
            let mut keep = Vec::new();
            for s in d {
                if is_value_setting(s).map_err(|_| back("a null setting (TS throws)"))? {
                    keep.push(s.clone());
                }
            }
            keep
        }
        Some(_) => return Err(back("a definition that is not a list (TS throws)")),
    };
    let mut out = Map::new();
    for (id, scheme) in schemes.iter().take(30) {
        if odd_key(id) {
            return Err(back("scheme keys JS orders differently"));
        }
        if !handle_ok(id) || !truthy(Some(scheme)) || !(scheme.is_object() || scheme.is_array()) {
            continue;
        }
        let values = match scheme.get("settings") {
            Some(Value::Object(o)) => Value::Object(o.clone()),
            Some(Value::Array(a)) if !a.is_empty() => return Err(back("scheme settings as a list")),
            _ => json!({}),
        };
        out.insert(id.clone(), json!({ "settings": clean_settings(&definition, &values)? }));
    }
    Ok(Some(Value::Object(out)))
}

/// `cleanThemeSetting`.
fn clean_setting(setting: &Map<String, Value>, value: &Value) -> Clean {
    let text: Option<&str> = value.as_str().filter(|s| u16len(s) <= MAX_TEXT);
    let ty = setting.get("type").and_then(Value::as_str).unwrap_or("\u{0}not-a-type");
    let out = |s: &str| Ok(Some(Value::String(s.to_string())));
    match ty {
        "checkbox" => Ok(value.as_bool().map(Value::Bool)),
        "number" | "range" => {
            if value.is_null() && ty == "number" {
                return Ok(Some(Value::Null));
            }
            let Some(f) = value.as_f64() else { return Ok(None) };
            let bound = |k: &str, dflt: f64| -> Result<f64, Out> {
                match setting.get(k) {
                    None | Some(Value::Null) => Ok(dflt),
                    Some(Value::Number(n)) => n.as_f64().ok_or_else(|| back("bound")),
                    Some(_) => Err(back("a min/max that is not a number (JS coerces it)")),
                }
            };
            let lo = bound("min", f64::NEG_INFINITY)?;
            let hi = bound("max", f64::INFINITY)?;
            Ok(Some(js_f64(clamp_num(f, lo, hi)).ok_or_else(|| back("a number JS writes differently"))?))
        }
        "select" | "radio" | "text_alignment" => {
            let Some(t) = text else { return Ok(None) };
            match setting.get("options") {
                None => out(t),
                o if !truthy(o) => out(t),
                Some(Value::Array(opts)) => {
                    let mut found = false;
                    for o in opts {
                        match o {
                            Value::Null => return Err(back("a null option (TS throws)")),
                            Value::Object(m) => found |= m.get("value").and_then(Value::as_str) == Some(t),
                            _ => {}
                        }
                    }
                    if found {
                        out(t)
                    } else {
                        Ok(None)
                    }
                }
                Some(_) => Err(back("options that are not a list (TS throws)")),
            }
        }
        "color" => match text {
            Some("") => out(""),
            Some(t) if t.len() >= 4 && t.len() <= 9 && t.starts_with('#') && t[1..].bytes().all(|b| b.is_ascii_hexdigit()) => out(t),
            _ => Ok(None),
        },
        "color_background" => match text {
            Some(t) if !t.contains(['<', '>', ';', '{', '}', '"', '\\']) => out(t),
            _ => Ok(None),
        },
        "image_picker" => clean_image(value),
        "font_picker" => match text {
            Some(t) if !t.is_empty() && t.len() <= 80 && t.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_') => out(t),
            _ => Ok(None),
        },
        "color_scheme" => match text {
            Some(t) if t.is_empty() || handle_ok(t) => out(t),
            _ => Ok(None),
        },
        "color_scheme_group" => clean_schemes(setting, value),
        "url" => match text {
            Some(t) if safe_url(Some(value)).is_some() || shopify_ref(t) => out(t),
            _ => Ok(None),
        },
        "video" => {
            if value.is_null() || value.as_str() == Some("") {
                return Ok(Some(Value::Null));
            }
            if !truthy(Some(value)) || !(value.is_object() || value.is_array()) {
                return Ok(None);
            }
            let empty = Map::new();
            let v = value.as_object().unwrap_or(&empty);
            let or_empty = |k: &str| match v.get(k) {
                None | Some(Value::Null) => Value::String(String::new()),
                Some(x) => x.clone(),
            };
            let Some(url) = safe_url(Some(&or_empty("url"))) else { return Ok(None) };
            let mobile = safe_url(Some(&or_empty("mobileUrl"))).unwrap_or_default();
            let mut o = Map::new();
            o.insert("url".into(), json!(url));
            o.insert("mobileUrl".into(), json!(mobile));
            if truthy(v.get("poster")) {
                if let Some(poster) = clean_image(&v["poster"])? {
                    if truthy(poster.get("url")) {
                        o.insert("poster".into(), poster);
                    }
                }
            }
            Ok(Some(Value::Object(o)))
        }
        "product_list" | "collection_list" => Ok(value.as_array().map(|a| Value::Array(a.iter().filter(|h| h.as_str().is_some_and(handle_ok)).take(50).cloned().collect()))),
        "metaobject" | "metaobject_list" => Ok(None),
        _ => Ok(text.map(|t| Value::String(t.to_string()))),
    }
}

/// `SHOPIFY_REF`: `/^shopify:\/\/[\w./-]*$/`.
fn shopify_ref(t: &str) -> bool {
    t.strip_prefix("shopify://").is_some_and(|r| r.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'/' | b'-')))
}

/// `cleanThemeSettings(schema, values)`: only the schema's own settings, each cleaned.
fn clean_settings(schema: &[Value], values: &Value) -> Result<Value, Out> {
    let mut by_id: HashMap<&str, &Map<String, Value>> = HashMap::new();
    for s in schema {
        if is_value_setting(s).map_err(|_| back("a null setting (TS throws)"))? {
            if let (Some(o), Some(id)) = (s.as_object(), s.get("id").and_then(Value::as_str)) {
                by_id.insert(id, o);
            }
        }
    }
    let mut out = Map::new();
    if let Value::Object(vals) = values {
        for (id, value) in vals {
            if odd_key(id) {
                return Err(back("setting keys JS orders differently"));
            }
            let Some(setting) = by_id.get(id.as_str()) else { continue };
            if let Some(clean) = clean_setting(setting, value)? {
                out.insert(id.clone(), clean);
            }
        }
    }
    Ok(Value::Object(out))
}

/// `themes.import.saveSettings` (`saveImportedThemeSettings`): the imported theme's own Theme
/// settings, cleaned by its `settings_schema.json`, over what the import record holds.
pub async fn import_save_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_lq_save_settings"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
    let values = js_values(&p.get("values").cloned().unwrap_or_else(|| json!({})))?;
    if values.as_object().is_some_and(|o| o.len() > 500) {
        return Err(back("input: too many settings (zod answers)"));
    }
    let record = query_opt_c(ctx, r#"select "settings" from "theme_import" where "theme_import"."theme_id" = $1"#, &[&theme])
        .await?
        .ok_or_else(|| not_found("This theme was not imported"))?;
    let stored: Value = record.get::<_, Option<Value>>(0).unwrap_or_else(|| json!({}));
    let stored = js_values(&stored)?;
    let file = query_opt_c(
        ctx,
        r#"select "body", "encoding" from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."path" = 'config/settings_schema.json')"#,
        &[&theme],
    )
    .await?;
    let mut schema: Vec<Value> = Vec::new();
    if let Some(f) = file {
        let body: String = f.get(0);
        let encoding: String = f.get(1);
        if encoding == "utf8" {
            let parsed = parse_theme_json(&body).ok_or_else(|| back("settings_schema.json serde cannot read (JSON.parse may)"))?;
            if let Value::Array(groups) = parsed {
                for g in groups.iter().filter(|g| truthy(Some(g)) && (g.is_object() || g.is_array())) {
                    match g.get("settings") {
                        None | Some(Value::Null) => {}
                        Some(Value::Array(list)) => schema.extend(list.iter().cloned()),
                        Some(Value::String(s)) if s.is_empty() => {}
                        Some(_) => return Err(back("a settings group whose settings are not a list (TS iterates it)")),
                    }
                }
            }
        }
    }
    let clean = clean_settings(&schema, &values)?;
    let mut settings = match stored {
        Value::Object(o) => o,
        _ => return Err(back("stored settings that are not an object")),
    };
    if let Value::Object(c) = clean {
        for (k, v) in c {
            settings.insert(k, v);
        }
    }
    let settings = Value::Object(settings);
    let at = now();
    exec_c(ctx, r#"update "theme_import" set "settings" = $1, "updated_at" = $2 where "theme_import"."theme_id" = $3"#, &[&settings, &at, &theme]).await?;
    touch_theme(ctx, &theme, &saved_by(ctx)).await?;
    let out = V::obj().set("settings", V::J(settings)).build();
    record_change(ctx, "themes.import.saveSettings", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_file_bodies() {
        assert_eq!(new_file_body("stylesheet", "my-style"), "/* My style */\n");
        assert!(new_file_body("section", "hero-banner").starts_with("<section class=\"hero-banner page-width\">\n  <h2>{{ section.settings.heading | escape }}</h2>"));
        assert!(new_file_body("section", "hero-banner").contains("\"name\": \"Hero banner\""));
        assert!(new_file_name_ok("a-1") && !new_file_name_ok("-a") && !new_file_name_ok("A"));
    }

    #[test]
    fn checksums_and_comments() {
        assert_eq!(checksum_of("").len(), 16);
        assert_eq!(strip_json_comments("/* c */{\"a\": \"//x\" // y\n}"), "{\"a\": \"//x\" \n}");
        assert!(parse_theme_json("[{\"a\": 1,},]").is_some());
    }

    #[test]
    fn settings_clean_like_ts() {
        let schema = vec![json!({"type":"range","id":"r","min":0,"max":10}), json!({"type":"color","id":"c"}), json!({"type":"select","id":"s","options":[{"value":"a"}]}), json!({"type":"header","id":"h"})];
        let out = clean_settings(&schema, &json!({"r": 12.5, "c": "#fff", "s": "b", "h": "x", "zz": 1})).ok().unwrap();
        assert_eq!(out, json!({"r": 10, "c": "#fff"}));
    }
}
