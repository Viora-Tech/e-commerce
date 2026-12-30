//! The Forms app's own forms (`forms.custom.*`, packages/api/src/routers/forms.ts over
//! packages/plugin-forms/src/custom-forms.ts and custom-form-types.ts). `forms.submissions.list`
//! (the theme's contact messages) stays in kit_routes / kit_batch2.
//! - `list` (`listCustomForms` with the submission counts), `get` (`getCustomForm`, the whole row).
//! - `create` / `update`: the input schema (zod/in_forms_custom_update.json for update), then
//!   `checked` (title, `formSlug`, `cleanSettings` + notify address, `cleanFields`, "no fields"
//!   for a live form, slug taken) and the insert / update. `FormError` answers as `friendly` does:
//!   NOT_FOUND or BAD_REQUEST with the app's own words.
//! - `delete` (`deleteCustomForm`): the row (submissions cascade), then each uploaded file off the
//!   store's storage, failures ignored, as TS does.
//! - `submissions` (`listSubmissions`, newest 500), `exportCsv` (`submissionsCsv` with the BOM,
//!   `<slug>-submissions.csv`, `text/csv;charset=utf-8`), `file` (`submissionFile` from private
//!   storage, the file's own name and type).
//!
//! Hands back (before any write): storage that is the local folder when a file must be read or
//! deleted (TS reads its own disk), storage settings Rust cannot resolve, a cut through a UTF-16
//! surrogate pair (JS would keep half a character), CSV cells that are not text.
use super::writes::{record_change, NEW_ID_SQL};
use super::zparse::safe_parse;
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use tokio_postgres::Row;
use uuid::Uuid;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

// `write` is `!isReadPath(path)`: list, get and exportCsv read by their names.
pub const ROUTES: &[(&str, Spec)] = &[
    ("forms.custom.list", spec("customers.read", false)),
    ("forms.custom.get", spec("customers.read", false)),
    ("forms.custom.create", spec("customers.write", true)),
    ("forms.custom.update", spec("customers.write", true)),
    ("forms.custom.delete", spec("customers.write", true)),
    ("forms.custom.submissions", spec("customers.read", true)),
    ("forms.custom.exportCsv", spec("customers.read", false)),
    ("forms.custom.file", spec("customers.read", true)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "forms.custom.list" => list(ctx).await,
        "forms.custom.get" => get(ctx, i).await,
        "forms.custom.create" => create(ctx, i).await,
        "forms.custom.update" => update(ctx, i).await,
        "forms.custom.delete" => delete(ctx, i).await,
        "forms.custom.submissions" => submissions(ctx, i).await,
        "forms.custom.exportCsv" => export_csv(ctx, i).await,
        "forms.custom.file" => file(ctx, i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

/// A `FormError` through `friendly`.
fn form_err(code: &str, msg: &str) -> Out {
    if code == "NOT_FOUND" {
        Out::Err(RpcError::new("NOT_FOUND", 404, msg))
    } else {
        Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
    }
}

fn not_found(msg: &str) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

async fn require_installed(ctx: &Ctx<'_>) -> R<()> {
    super::kit::require_app(ctx, "forms", "Install the Forms app first").await
}

/// `z.object({ id: z.uuid() })`.
fn by_id(i: &In) -> R<Uuid> {
    i.object(false)?;
    let id = i.uuid("id")?;
    Uuid::parse_str(&id).map_err(|_| bad("id"))
}

// ---- text rules (custom-form-types.ts) ---------------------------------------------------------

const LIM_TITLE: usize = 120;
const LIM_SLUG: usize = 60;
const LIM_DESCRIPTION: usize = 2000;
const LIM_FIELDS: usize = 40;
const LIM_LABEL: usize = 120;
const LIM_KEY: usize = 50;
const LIM_PLACEHOLDER: usize = 200;
const LIM_HELP: usize = 300;
const LIM_OPTIONS: usize = 30;
const LIM_OPTION: usize = 100;
const LIM_SUBMIT: usize = 40;
const LIM_SUCCESS: usize = 500;
/// `FORM_LIMITS.maxFilesPerField` / `maxFileMb`: the most a file field may take.
const LIM_MAX_FILES: f64 = 10.0;
const LIM_MAX_FILE_MB: f64 = 20.0;
const FIELD_TYPES: [&str; 9] = ["text", "textarea", "email", "phone", "select", "url", "file", "agreement", "signature"];
const DEFAULT_SUBMIT: &str = "Submit";
const DEFAULT_SUCCESS: &str = "Thank you! We have received your details.";

/// JS `s.slice(0, n)` in UTF-16 units; a cut through a surrogate pair hands back.
fn js_slice(s: &str, n: usize) -> R<String> {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= n {
        return Ok(s.to_string());
    }
    if n > 0 && (0xD800..0xDC00).contains(&units[n - 1]) {
        return Err(back("text cut through a surrogate pair (JS keeps half a character)"));
    }
    Ok(String::from_utf16_lossy(&units[..n]))
}

/// `clip(v, max)`: a trimmed, cut string, '' for anything else.
fn clip(v: Option<&Value>, max: usize) -> R<String> {
    match v {
        Some(Value::String(s)) => js_slice(super::input::js_trim(s), max),
        _ => Ok(String::new()),
    }
}

/// `whole(v, min, max)`: a number (or a numeric string) rounded and clamped, None for anything else.
/// A string JS's `Number` would read but Rust would not (hex, `Infinity`) hands back.
fn whole(v: Option<&Value>, min: f64, max: f64) -> R<Option<f64>> {
    let n = match v {
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => {
            let t = super::input::js_trim(s);
            if t.is_empty() {
                None
            } else {
                match t.parse::<f64>() {
                    Ok(n) if n.is_finite() => Some(n),
                    _ => return Err(back("file limit given as an unusual number string")),
                }
            }
        }
        _ => None,
    };
    // Math.round: halves go up (floor of n + 0.5), then the clamp.
    Ok(n.filter(|n| n.is_finite()).map(|n| (n + 0.5).floor().clamp(min, max)))
}

/// `formSlug`.
fn form_slug(text: &str) -> String {
    let s = super::kit_writes_a::slugify(text);
    let cut: String = s.chars().take(LIM_SLUG).collect();
    cut.trim_end_matches('-').to_string()
}

/// `keyFromLabel`.
fn key_from_label(label: &str) -> String {
    let k: String = super::kit_writes_a::slugify(label).replace('-', "_").chars().take(LIM_KEY).collect();
    if k.is_empty() {
        "field".into()
    } else {
        k
    }
}

/// `isEmail`: `^[^\s@]+@[^\s@]+\.[^\s@]+$` with JS whitespace.
fn is_email(v: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^[^\s@\x{FEFF}]+@[^\s@\x{FEFF}]+\.[^\s@\x{FEFF}]+$").expect("email re")).is_match(v)
}

/// `cleanFields`: known types, a label each, unique keys, options only on a select.
fn clean_fields(input: &Value) -> R<Value> {
    let Some(list) = input.as_array() else { return Ok(json!([])) };
    let mut out: Vec<Value> = vec![];
    let mut used: Vec<String> = vec![];
    for raw in list.iter().take(LIM_FIELDS) {
        let Some(r) = raw.as_object() else { continue };
        let label = clip(r.get("label"), LIM_LABEL)?;
        let ty = r.get("type").and_then(Value::as_str).and_then(|t| FIELD_TYPES.iter().find(|x| **x == t)).copied();
        let Some(ty) = ty.filter(|_| !label.is_empty()) else { continue };
        let k = clip(r.get("key"), LIM_KEY)?;
        let mut key = key_from_label(if k.is_empty() { &label } else { &k });
        let mut n = 2;
        while used.contains(&key) {
            let base: String = key_from_label(&label).chars().take(45).collect();
            key = format!("{base}_{n}");
            n += 1;
        }
        used.push(key.clone());
        let mut options: Vec<String> = vec![];
        if ty == "select" {
            if let Some(Value::Array(os)) = r.get("options") {
                for o in os {
                    let c = clip(Some(o), LIM_OPTION)?;
                    if !c.is_empty() && !options.contains(&c) {
                        options.push(c);
                    }
                }
                options.truncate(LIM_OPTIONS);
            }
            if options.is_empty() {
                continue;
            }
        }
        let mut f = Map::new();
        f.insert("key".into(), json!(key));
        f.insert("label".into(), json!(label));
        f.insert("type".into(), json!(ty));
        f.insert("required".into(), json!(r.get("required") == Some(&Value::Bool(true))));
        let placeholder = clip(r.get("placeholder"), LIM_PLACEHOLDER)?;
        let help = clip(r.get("help"), LIM_HELP)?;
        if !placeholder.is_empty() && ty != "file" && ty != "select" && ty != "agreement" {
            f.insert("placeholder".into(), json!(placeholder));
        }
        if !help.is_empty() {
            f.insert("help".into(), json!(help));
        }
        if ty == "select" {
            f.insert("options".into(), json!(options));
        }
        if ty == "file" {
            if let Some(n) = whole(r.get("maxFiles"), 1.0, LIM_MAX_FILES)? {
                f.insert("maxFiles".into(), json!(n as i64));
            }
            if let Some(n) = whole(r.get("maxFileMb"), 1.0, LIM_MAX_FILE_MB)? {
                f.insert("maxFileMb".into(), json!(n as i64));
            }
        }
        out.push(Value::Object(f));
    }
    Ok(Value::Array(out))
}

/// `cleanSettings`.
fn clean_settings(input: &Value) -> R<Value> {
    let empty = Map::new();
    let r = input.as_object().unwrap_or(&empty);
    let submit = clip(r.get("submitLabel"), LIM_SUBMIT)?;
    let success = clip(r.get("successMessage"), LIM_SUCCESS)?;
    let notify = clip(r.get("notifyEmail"), 254)?.to_lowercase();
    Ok(json!({
        "submitLabel": if submit.is_empty() { DEFAULT_SUBMIT.to_string() } else { submit },
        "successMessage": if success.is_empty() { DEFAULT_SUCCESS.to_string() } else { success },
        "notifyEmail": notify,
    }))
}

struct Values {
    title: String,
    slug: String,
    description: String,
    fields: Value,
    settings: Value,
    status: String,
}

/// `checked(tx, input, id)`.
async fn checked(ctx: &Ctx<'_>, input: &Value, id: Option<&Uuid>) -> R<Values> {
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let title = js_slice(super::input::js_trim(&s("title")), LIM_TITLE)?;
    if title.is_empty() {
        return Err(form_err("TITLE", "Give the form a title"));
    }
    let slug_in = s("slug");
    let slug = form_slug(if slug_in.is_empty() { &title } else { &slug_in });
    let slug = if slug.is_empty() { "form".to_string() } else { slug };
    let settings = clean_settings(input.get("settings").unwrap_or(&Value::Null))?;
    let notify = settings["notifyEmail"].as_str().unwrap_or("");
    if !notify.is_empty() && !is_email(notify) {
        return Err(form_err("NOTIFY_EMAIL", "Enter a valid notification email"));
    }
    let fields = clean_fields(input.get("fields").unwrap_or(&Value::Null))?;
    let status = s("status");
    if status == "active" && fields.as_array().is_some_and(Vec::is_empty) {
        return Err(form_err("NO_FIELDS", "Add at least one field before making the form live"));
    }
    let sid = &ctx.scope.member.store_id;
    let taken = match id {
        Some(id) => query_opt_c(ctx, r#"select "id" from "custom_form" where ("custom_form"."store_id" = $1 and "custom_form"."slug" = $2 and "custom_form"."id" <> $3)"#, &[sid, &slug, id]).await?,
        None => query_opt_c(ctx, r#"select "id" from "custom_form" where ("custom_form"."store_id" = $1 and "custom_form"."slug" = $2)"#, &[sid, &slug]).await?,
    };
    if taken.is_some() {
        return Err(form_err("SLUG_TAKEN", "Another form already uses this link"));
    }
    let description = js_slice(super::input::js_trim(&s("description")), LIM_DESCRIPTION)?;
    Ok(Values { title, slug, description, fields, settings, status })
}

// ---- rows --------------------------------------------------------------------------------------

const FORM_COLS: &str = r#""id", "store_id", "title", "slug", "description", "fields", "settings", "status", "created_at", "updated_at""#;

/// A `custom_form` row as Drizzle hands it over (`$inferSelect`, schema order).
fn form_v(r: &Row) -> V {
    let keys = ["id", "storeId", "title", "slug", "description", "fields", "settings", "status", "createdAt", "updatedAt"];
    V::O(keys.iter().enumerate().map(|(n, k)| (k.to_string(), super::cell(r, n))).collect())
}

async fn form_row(ctx: &Ctx<'_>, id: &Uuid) -> R<Option<Row>> {
    let sql = format!(r#"select {FORM_COLS} from "custom_form" where ("custom_form"."store_id" = $1 and "custom_form"."id" = $2)"#);
    // rust-api-ok: FORM_COLS is a fixed column list
    query_opt_c(ctx, &sql, &[&ctx.scope.member.store_id, id]).await
}

// ---- list / get ----------------------------------------------------------------------------------

async fn list(ctx: &Ctx<'_>) -> R<V> {
    require_installed(ctx).await?;
    let sid = &ctx.scope.member.store_id;
    let forms = query_c(ctx, r#"select "id", "title", "slug", "status", "created_at" from "custom_form" where "custom_form"."store_id" = $1 order by "custom_form"."created_at" desc"#, &[sid]).await?;
    if forms.is_empty() {
        return Ok(V::A(vec![]));
    }
    let ids: Vec<Uuid> = forms.iter().map(|r| r.get(0)).collect();
    let counts = query_c(ctx, r#"select "form_id", count(*)::int8 from "custom_form_submission" where ("custom_form_submission"."store_id" = $1 and "custom_form_submission"."form_id" = any($2)) group by "custom_form_submission"."form_id""#, &[sid, &ids]).await?;
    let by: std::collections::HashMap<Uuid, i64> = counts.iter().map(|r| (r.get(0), r.get(1))).collect();
    Ok(V::A(
        forms
            .iter()
            .map(|r| {
                let id: Uuid = r.get(0);
                V::obj()
                    .set("id", id.to_string())
                    .set("title", r.get::<_, String>(1))
                    .set("slug", r.get::<_, String>(2))
                    .set("status", r.get::<_, String>(3))
                    .set("submissions", by.get(&id).copied().unwrap_or(0))
                    .set("createdAt", r.get::<_, DateTime<Utc>>(4))
                    .build()
            })
            .collect(),
    ))
}

async fn get(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = by_id(&i)?;
    require_installed(ctx).await?;
    let row = form_row(ctx, &id).await?.ok_or_else(|| not_found("Form not found"))?;
    Ok(form_v(&row))
}

// ---- create / update / delete ----------------------------------------------------------------------

async fn create(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let title = match i.raw().get("title") {
        Some(Value::String(s)) if !s.is_empty() && s.encode_utf16().count() <= 200 => s.clone(),
        _ => return Err(bad("title")),
    };
    require_installed(ctx).await?;
    let input = json!({
        "title": title, "slug": "", "description": "", "fields": [],
        "settings": { "submitLabel": DEFAULT_SUBMIT, "successMessage": DEFAULT_SUCCESS, "notifyEmail": "" },
        "status": "draft",
    });
    let v = checked(ctx, &input, None).await?;
    let sql = format!(
        r#"insert into "custom_form" ("id", "store_id", "title", "slug", "description", "fields", "settings", "status") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7) returning {FORM_COLS}"#
    );
    // rust-api-ok: NEW_ID_SQL and FORM_COLS are fixed fragments
    let rows = query_c(ctx, &sql, &[&ctx.scope.member.store_id, &v.title, &v.slug, &v.description, &v.fields, &v.settings, &v.status]).await?;
    let row = rows.first().ok_or_else(|| back("form not saved"))?;
    let out = form_v(row);
    record_change(ctx, "forms.custom.create", &i, &out).await;
    Ok(out)
}

async fn update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let parsed = safe_parse(crate::zprog!("in_forms_custom_update"), i.raw()).map_err(back)?.ok_or_else(|| bad("form"))?;
    let id = Uuid::parse_str(parsed["id"].as_str().unwrap_or("")).map_err(|_| bad("id"))?;
    require_installed(ctx).await?;
    let v = checked(ctx, &parsed, Some(&id)).await?;
    let now = DateTime::from_timestamp_millis(Utc::now().timestamp_millis()).unwrap_or_default();
    let sql = format!(
        r#"update "custom_form" set "title" = $1, "slug" = $2, "description" = $3, "fields" = $4, "settings" = $5, "status" = $6, "updated_at" = $7 where ("custom_form"."store_id" = $8 and "custom_form"."id" = $9) returning {FORM_COLS}"#
    );
    // rust-api-ok: FORM_COLS is a fixed column list
    let rows = query_c(ctx, &sql, &[&v.title, &v.slug, &v.description, &v.fields, &v.settings, &v.status, &now, &ctx.scope.member.store_id, &id]).await?;
    let row = rows.first().ok_or_else(|| form_err("NOT_FOUND", "Form not found"))?;
    let out = form_v(row);
    record_change(ctx, "forms.custom.update", &i, &out).await;
    Ok(out)
}

/// The uploaded files' storage paths, as `files[].path` holds them.
fn file_paths(files: &Value) -> Vec<String> {
    files.as_array().map(|a| a.iter().filter_map(|f| f.get("path").and_then(Value::as_str).map(String::from)).collect()).unwrap_or_default()
}

async fn delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = by_id(&i)?;
    require_installed(ctx).await?;
    // storageOf(context).catch(() => null): Rust hands back where it cannot resolve the storage.
    let storage = super::storage::provider_for(ctx).await?;
    let sid = &ctx.scope.member.store_id;
    let rows = query_c(ctx, r#"select "files" from "custom_form_submission" where ("custom_form_submission"."store_id" = $1 and "custom_form_submission"."form_id" = $2)"#, &[sid, &id]).await?;
    let paths: Vec<String> = rows.iter().flat_map(|r| file_paths(&r.get::<_, Value>(0))).collect();
    if !paths.is_empty() && matches!(storage, super::storage::Provider::Local { .. }) {
        return Err(back("local storage delete (TS removes from its own folder)"));
    }
    let gone = exec_c(ctx, r#"delete from "custom_form" where ("custom_form"."store_id" = $1 and "custom_form"."id" = $2)"#, &[sid, &id]).await?;
    if gone == 0 {
        return Err(form_err("NOT_FOUND", "Form not found"));
    }
    // After the delete: a file left behind is harmless; failures are ignored like TS's catch.
    for p in &paths {
        let _ = storage.delete(p).await;
    }
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "forms.custom.delete", &i, &out).await;
    Ok(out)
}

// ---- submissions / exportCsv / file ------------------------------------------------------------------

async fn submission_rows(ctx: &Ctx<'_>, form: &Uuid, limit: i64) -> R<Vec<Row>> {
    query_c(
        ctx,
        r#"select "id", "submitter_name", "submitter_email", "data", "files", "created_at" from "custom_form_submission" where ("custom_form_submission"."store_id" = $1 and "custom_form_submission"."form_id" = $2) order by "custom_form_submission"."created_at" desc limit $3"#,
        &[&ctx.scope.member.store_id, form, &limit],
    )
    .await
}

async fn submissions(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = by_id(&i)?;
    require_installed(ctx).await?;
    let rows = submission_rows(ctx, &id, 500).await?;
    let list: Vec<V> = rows
        .iter()
        .map(|r| {
            let files: Value = r.get(4);
            let files: Vec<V> = files
                .as_array()
                .map(|a| {
                    a.iter()
                        .enumerate()
                        .map(|(n, f)| {
                            let g = |k: &str| f.get(k).cloned().map(V::from).unwrap_or(V::Null);
                            V::obj().set("index", n as i64).set("key", g("key")).set("filename", g("filename")).set("size", g("size")).build()
                        })
                        .collect()
                })
                .unwrap_or_default();
            V::obj()
                .set("id", r.get::<_, Uuid>(0).to_string())
                .set("submitterName", r.get::<_, String>(1))
                .set("submitterEmail", r.get::<_, String>(2))
                .set("data", r.get::<_, Value>(3))
                .set("files", files)
                .set("createdAt", r.get::<_, DateTime<Utc>>(5))
                .build()
        })
        .collect();
    let out = V::A(list);
    record_change(ctx, "forms.custom.submissions", &i, &out).await;
    Ok(out)
}

/// `csvCell`: a leading = + - @ tab or CR is quoted as text; quotes, commas and line breaks quoted.
fn csv_cell(v: &str) -> String {
    let safe = if v.starts_with(['=', '+', '-', '@', '\t', '\r']) { format!("'{v}") } else { v.to_string() };
    if safe.contains(['"', ',', '\n', '\r']) {
        format!("\"{}\"", safe.replace('"', "\"\""))
    } else {
        safe
    }
}

/// `answerLine(v)`: "Agreed at <at>" for a ticked agreement, "Signed by <name> at <at>" for a
/// signature, the text itself, '' for anything else. A name or time that is not text hands back.
fn answer_line(v: Option<&Value>) -> R<String> {
    let text = |o: &Map<String, Value>, k: &str| -> R<String> {
        match o.get(k) {
            Some(Value::String(s)) => Ok(s.clone()),
            _ => Err(back(format!("CSV answer {k} is not text"))),
        }
    };
    match v {
        Some(Value::String(s)) => Ok(s.clone()),
        Some(Value::Object(o)) if o.get("agreed") == Some(&Value::Bool(true)) => Ok(format!("Agreed at {}", text(o, "at")?)),
        Some(Value::Object(o)) if o.get("strokes").is_some_and(Value::is_array) => Ok(format!("Signed by {} at {}", text(o, "name")?, text(o, "at")?)),
        _ => Ok(String::new()),
    }
}

/// `submissionsCsv(fields, rows)`: one column per field (files by name, `answerLine` for the
/// rest), then the date.
fn submissions_csv(fields: &Value, rows: &[(Value, Value, DateTime<Utc>)]) -> R<String> {
    let fields = fields.as_array().cloned().unwrap_or_default();
    let text = |v: Option<&Value>, what: &str| -> R<String> {
        match v {
            Some(Value::String(s)) => Ok(s.clone()),
            _ => Err(back(format!("CSV cell {what} is not text"))),
        }
    };
    let mut lines: Vec<Vec<String>> = vec![];
    let mut head = vec![];
    for f in &fields {
        head.push(text(f.get("label"), "label")?);
    }
    head.push("Submitted at".into());
    lines.push(head);
    for (data, files, created) in rows {
        let mut cells = vec![];
        for f in &fields {
            let key = f.get("key").and_then(Value::as_str);
            if f.get("type").and_then(Value::as_str) == Some("file") {
                let mut names = vec![];
                for x in files.as_array().into_iter().flatten() {
                    if x.get("key").and_then(Value::as_str) == key && key.is_some() {
                        names.push(text(x.get("filename"), "filename")?);
                    }
                }
                cells.push(names.join("; "));
            } else {
                cells.push(answer_line(key.and_then(|k| data.get(k)))?);
            }
        }
        cells.push(created.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string());
        lines.push(cells);
    }
    Ok(lines.iter().map(|c| c.iter().map(|x| csv_cell(x)).collect::<Vec<_>>().join(",")).collect::<Vec<_>>().join("\r\n"))
}

async fn export_csv(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = by_id(&i)?;
    require_installed(ctx).await?;
    let form = form_row(ctx, &id).await?.ok_or_else(|| not_found("Form not found"))?;
    let slug: String = form.get(3);
    let fields: Value = form.get(5);
    let rows = submission_rows(ctx, &id, 10_000).await?;
    let rows: Vec<(Value, Value, DateTime<Utc>)> = rows.iter().map(|r| (r.get(3), r.get(4), r.get(5))).collect();
    let csv = submissions_csv(&fields, &rows)?;
    Ok(V::file(format!("{slug}-submissions.csv"), "text/csv;charset=utf-8", format!("\u{feff}{csv}").into_bytes()))
}

async fn file(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let sub = Uuid::parse_str(&i.uuid("submissionId")?).map_err(|_| bad("submissionId"))?;
    let index = i.opt_int("index", 0, 100)?.ok_or_else(|| bad("index"))? as usize;
    require_installed(ctx).await?;
    let storage = super::storage::provider_for(ctx).await?;
    let row = query_opt_c(ctx, r#"select "files" from "custom_form_submission" where ("custom_form_submission"."store_id" = $1 and "custom_form_submission"."id" = $2)"#, &[&ctx.scope.member.store_id, &sub]).await?;
    let files: Value = row.map(|r| r.get(0)).unwrap_or(Value::Null);
    let Some(f) = files.as_array().and_then(|a| a.get(index)).cloned() else { return Err(not_found("File not found")) };
    let path = f.get("path").and_then(Value::as_str).ok_or_else(|| back("file without a path"))?;
    let Some(bytes) = storage.get(path).await? else { return Err(not_found("File not found")) };
    let name = f.get("filename").and_then(Value::as_str).ok_or_else(|| back("file without a name"))?;
    let ty = f.get("contentType").and_then(Value::as_str).ok_or_else(|| back("file without a type"))?;
    let out = V::file(name, ty, bytes);
    record_change(ctx, "forms.custom.file", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_limits_kept_and_capped_like_ts() {
        let f = clean_fields(&json!([
            { "label": "Report", "type": "file", "maxFiles": 5, "maxFileMb": 15 },
            { "label": "Big", "type": "file", "maxFiles": 99, "maxFileMb": "200" },
            { "label": "Low", "type": "file", "maxFiles": 0, "maxFileMb": 2.5 },
            { "label": "Name", "type": "text", "maxFiles": 5 },
        ]))
        .ok()
        .expect("clean");
        assert_eq!(f[0]["maxFiles"], json!(5));
        assert_eq!(f[0]["maxFileMb"], json!(15));
        assert_eq!(f[1]["maxFiles"], json!(10));
        assert_eq!(f[1]["maxFileMb"], json!(20));
        assert_eq!(f[2]["maxFiles"], json!(1));
        assert_eq!(f[2]["maxFileMb"], json!(3));
        assert!(f[3].get("maxFiles").is_none());
        assert!(clean_fields(&json!([{ "label": "X", "type": "file", "maxFiles": "0x10" }])).is_err());
    }

    #[test]
    fn fields_cleaned_like_ts() {
        let f = clean_fields(&json!([
            { "key": "", "label": " Company Name ", "type": "text", "placeholder": "Acme", "required": true },
            { "key": "", "label": "Company Name", "type": "email" },
            { "key": "x", "label": "", "type": "text" },
            { "key": "", "label": "Kind", "type": "select", "options": [" A ", "A", "", "B"], "placeholder": "p" },
            { "key": "", "label": "Empty select", "type": "select", "options": [] },
            { "key": "", "label": "Upload", "type": "file", "placeholder": "nope", "help": " PDF only " },
            { "key": "", "label": "Bad", "type": "date" },
        ]))
        .ok()
        .expect("clean");
        assert_eq!(
            f,
            json!([
                { "key": "company_name", "label": "Company Name", "type": "text", "required": true, "placeholder": "Acme" },
                { "key": "company_name_2", "label": "Company Name", "type": "email", "required": false },
                { "key": "kind", "label": "Kind", "type": "select", "required": false, "options": ["A", "B"] },
                { "key": "upload", "label": "Upload", "type": "file", "required": false, "help": "PDF only" },
            ])
        );
    }

    #[test]
    fn settings_slug_email() {
        assert_eq!(clean_settings(&json!({ "submitLabel": " ", "successMessage": "Ok", "notifyEmail": " A@B.IN " })).ok(), Some(json!({ "submitLabel": "Submit", "successMessage": "Ok", "notifyEmail": "a@b.in" })));
        assert_eq!(form_slug("WPC Authorization!"), "wpc-authorization");
        assert_eq!(form_slug(&"ab-".repeat(30)).len(), 59);
        assert_eq!(key_from_label("!!!"), "field");
        assert!(is_email("a@b.in"));
        assert!(!is_email("a b@c.in"));
        assert!(!is_email("a@bin"));
        assert!(js_slice("😀😀", 1).is_err());
        assert_eq!(js_slice("😀😀", 2).ok().as_deref(), Some("😀"));
    }

    #[test]
    fn csv_like_ts() {
        let fields = json!([{ "key": "name", "label": "Name", "type": "text" }, { "key": "doc", "label": "Doc, file", "type": "file" }]);
        let at = DateTime::from_timestamp_millis(1_767_225_600_123).expect("t");
        let rows = vec![(json!({ "name": "=SUM(1)" }), json!([{ "key": "doc", "filename": "a.pdf" }, { "key": "doc", "filename": "b \"x\".png" }]), at), (json!({}), json!([]), at)];
        let csv = submissions_csv(&fields, &rows).ok().expect("csv");
        assert_eq!(csv, "Name,\"Doc, file\",Submitted at\r\n'=SUM(1),\"a.pdf; b \"\"x\"\".png\",2026-01-01T00:00:00.123Z\r\n,,2026-01-01T00:00:00.123Z");
        // answerLine: anything but text or the two answer objects is a blank cell.
        assert_eq!(submissions_csv(&fields, &[(json!({ "name": 3 }), json!([]), at)]).ok().as_deref(), Some("Name,\"Doc, file\",Submitted at\r\n,,2026-01-01T00:00:00.123Z"));
    }

    #[test]
    fn agreement_and_signature_fields_like_ts() {
        let f = clean_fields(&json!([
            { "label": "Authorization", "type": "agreement", "required": true, "placeholder": "x", "help": " I confirm {company_name} " },
            { "label": "Signature", "type": "signature", "placeholder": "Full name", "maxFiles": 3 },
        ]))
        .ok()
        .expect("clean");
        assert_eq!(
            f,
            json!([
                { "key": "authorization", "label": "Authorization", "type": "agreement", "required": true, "help": "I confirm {company_name}" },
                { "key": "signature", "label": "Signature", "type": "signature", "required": false, "placeholder": "Full name" },
            ])
        );
        let fields = json!([{ "key": "ok", "label": "OK", "type": "agreement" }, { "key": "sig", "label": "Sign", "type": "signature" }]);
        let at = DateTime::from_timestamp_millis(1_767_225_600_123).expect("t");
        let data = json!({
            "ok": { "agreed": true, "text": "I agree", "at": "2026-01-01T00:00:00.000Z" },
            "sig": { "name": "Li Wei", "strokes": [[[0, 0], [100, 0]]], "at": "2026-01-01T00:00:01.000Z" },
        });
        let csv = submissions_csv(&fields, &[(data, json!([]), at)]).ok().expect("csv");
        assert_eq!(csv, "OK,Sign,Submitted at\r\nAgreed at 2026-01-01T00:00:00.000Z,Signed by Li Wei at 2026-01-01T00:00:01.000Z,2026-01-01T00:00:00.123Z");
        let odd = json!({ "sig": { "name": 1, "strokes": [], "at": "t" } });
        assert!(submissions_csv(&fields, &[(odd, json!([]), at)]).is_err());
    }

    #[test]
    fn update_input_program() {
        let ok = json!({
            "id": "0f0e0d0c-0b0a-4909-8807-060504030201", "title": "T", "slug": "", "description": "", "status": "draft",
            "fields": [{ "key": "a", "label": "A", "type": "text", "extra": 1 }],
            "settings": { "submitLabel": "S", "successMessage": "M", "notifyEmail": "" }
        });
        let p = safe_parse(crate::zprog!("in_forms_custom_update"), &ok).ok().flatten().expect("parses");
        assert!(p["fields"][0].get("extra").is_none());
        let mut limits = ok.clone();
        limits["fields"][0] = json!({ "key": "f", "label": "F", "type": "file", "maxFiles": 5, "maxFileMb": 20 });
        let lp = safe_parse(crate::zprog!("in_forms_custom_update"), &limits).ok().flatten().expect("parses");
        assert_eq!(lp["fields"][0]["maxFiles"], json!(5));
        assert_eq!(lp["fields"][0]["maxFileMb"], json!(20));
        limits["fields"][0]["maxFiles"] = json!(11);
        assert!(safe_parse(crate::zprog!("in_forms_custom_update"), &limits).ok().flatten().is_none());
        let mut kinds = ok.clone();
        kinds["fields"] = json!([{ "key": "a", "label": "A", "type": "agreement", "help": "I agree" }, { "key": "s", "label": "S", "type": "signature" }]);
        let kp = safe_parse(crate::zprog!("in_forms_custom_update"), &kinds).ok().flatten().expect("parses");
        assert_eq!(kp["fields"][0]["type"], json!("agreement"));
        assert_eq!(kp["fields"][1]["type"], json!("signature"));
        let mut bad_status = ok.clone();
        bad_status["status"] = json!("live");
        assert!(safe_parse(crate::zprog!("in_forms_custom_update"), &bad_status).ok().flatten().is_none());
        let mut null_help = ok.clone();
        null_help["fields"][0]["help"] = Value::Null;
        assert!(safe_parse(crate::zprog!("in_forms_custom_update"), &null_help).ok().flatten().is_none());
    }
}
