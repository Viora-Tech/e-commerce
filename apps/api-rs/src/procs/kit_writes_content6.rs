//! Writes, content 6 (unswept when written): the Customize editor's `themes.templates.saveDraft`,
//! `themes.templates.create` and `themes.templates.commit` (nothing to save), Growth's
//! `marketing.recommendations` read with `marketing.dismissRecommendation`, and the
//! `marketing.automations.mode` read.
//!
//! What hands back, before anything is written: Custom HTML in a template (TS runs its embed
//! sanitiser), keys JS would reorder or treat specially (array-index keys, `__proto__`, control or
//! non-ASCII characters), drafts with connected sources at Save (checked against the store's catalog), quiet links
//! tied on clicks where the order decides which one is shown.
use super::kit_writes_a::{back, now, ok_true, parse_in, s_at, uuid_at};
use super::kit_writes_content3::lib_err;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::{konst, zprog, Ctx};
use serde_json::{json, Map, Value};
use uuid::Uuid;

// ---- Template data (core theme/templates-data.ts) -------------------------------------------------

/// A key JS would order first (canonical array index), `__proto__`, or one whose collation is odd.
fn odd_key(k: &str) -> bool {
    let index = !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit()) && (k == "0" || !k.starts_with('0')) && k.parse::<u64>().is_ok_and(|n| n < 4_294_967_295);
    index || k == "__proto__" || k.chars().any(|c| (c as u32) < 0x20 || c as u32 > 0x7e)
}

fn has_odd_key(v: &Value) -> bool {
    match v {
        Value::Object(o) => o.iter().any(|(k, x)| odd_key(k) || has_odd_key(x)),
        Value::Array(a) => a.iter().any(has_odd_key),
        _ => false,
    }
}

/// Any object typed `CustomHtml` (the embed sanitiser's input).
fn has_custom_html(v: &Value) -> bool {
    match v {
        Value::Object(o) => o.get("type").and_then(Value::as_str) == Some("CustomHtml") || o.values().any(has_custom_html),
        Value::Array(a) => a.iter().any(has_custom_html),
        _ => false,
    }
}

/// `isStoredBlock` (kit_writes_b keeps a private copy over `&Value`).
fn is_stored_block(v: &Map<String, Value>) -> bool {
    v.get("type").is_some_and(Value::is_string) && matches!(v.get("props"), Some(Value::Object(p)) if p.get("id").is_some_and(Value::is_string))
}

/// `mapNestedBlocks`: children first.
fn map_nested(v: &Value, f: &dyn Fn(Map<String, Value>) -> Map<String, Value>) -> Value {
    match v {
        Value::Array(a) => Value::Array(a.iter().map(|x| map_nested(x, f)).collect()),
        Value::Object(o) => {
            let out: Map<String, Value> = o.iter().map(|(k, x)| (k.clone(), map_nested(x, f))).collect();
            if is_stored_block(&out) {
                Value::Object(f(out))
            } else {
                Value::Object(out)
            }
        }
        _ => v.clone(),
    }
}

/// `stripResolved` then `withoutComputed` on one block.
fn strip_block(mut b: Map<String, Value>) -> Map<String, Value> {
    b.remove("readOnly");
    let ty = b.get("type").and_then(Value::as_str).unwrap_or_default().to_string();
    if let Some(Value::Object(props)) = b.get_mut("props") {
        props.remove("resolved");
        let computed: &[&str] = match ty.as_str() {
            "BlocksProductGrid" => &["hasCard"],
            "KitStockCount" => &["total"],
            "KitTabs" => &["labels"],
            "KitReviewCards" | "KitReviewPhotos" => &["reviews"],
            "KitReviewers" => &["reviews", "total"],
            "KitRating" if props.get("source").and_then(Value::as_str) != Some("fixed") => &["rating", "count"],
            _ => &[],
        };
        props.retain(|k, v| !computed.contains(&k.as_str()) && !matches!(v, Value::Array(a) if a.is_empty()));
    }
    b
}

/// `comparableTemplate`.
fn comparable(d: &Value) -> Value {
    let mut out = d.as_object().cloned().unwrap_or_default();
    if let Some(Value::Array(c)) = out.get("content") {
        let mapped: Vec<Value> = c.iter().map(|s| map_nested(s, &strip_block)).collect();
        out.insert("content".into(), Value::Array(mapped));
    }
    let keep = match out.get("zones") {
        Some(Value::Object(z)) => !z.is_empty(),
        Some(Value::Array(z)) => !z.is_empty(),
        Some(Value::String(z)) => !z.is_empty(),
        _ => false,
    };
    if !keep {
        out.remove("zones");
    }
    Value::Object(out)
}

/// Equality of `stableTemplateJson` texts: keys as sets, numbers as JS numbers.
fn same_json(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same_json(p, q)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same_json(v, w))),
        _ => a == b,
    }
}

fn same_template(a: &Value, b: &Value) -> bool {
    same_json(&comparable(a), &comparable(b))
}

fn is_section(s: &Value) -> bool {
    s.as_object().is_some_and(|m| m.get("type").is_some_and(Value::is_string) && matches!(m.get("props"), Some(Value::Object(p)) if p.get("id").is_some_and(Value::is_string)))
}

/// `parseTemplateData`: `{ root, content }` or None.
fn parse_template(v: &Value) -> Option<Value> {
    let o = v.as_object()?;
    let content = o.get("content")?.as_array()?;
    let sections: Vec<Value> = content.iter().filter(|s| is_section(s)).cloned().collect();
    let root = match o.get("root") {
        Some(r @ (Value::Object(_) | Value::Array(_))) => r.clone(),
        _ => json!({ "props": {} }),
    };
    Some(json!({ "root": root, "content": sections }))
}

fn default_of(key: &str) -> R<Value> {
    let d = &konst!("default_templates")[key];
    if d.is_object() {
        Ok(d.clone())
    } else {
        Err(back(format!("template {key} has no code default")))
    }
}

/// `codeDefault`: a Blocks theme's own section for the pages that have one, else the default.
async fn code_default(ctx: &Ctx<'_>, theme: &Uuid, key: &str) -> R<Value> {
    let blocks = &konst!("blocks_page_templates")[key];
    if blocks.is_object() {
        let row = query_opt_c(ctx, r#"select "settings" from "theme" where "theme"."id" = $1"#, &[theme]).await?;
        let settings: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
        let is_blocks = settings.get("themePacks").and_then(Value::as_array).is_some_and(|l| l.iter().any(|x| x.as_str() == Some("blocks")));
        if is_blocks {
            return Ok(blocks.clone());
        }
    }
    default_of(key)
}

async fn assert_theme(ctx: &Ctx<'_>, p: &Value, theme: &Uuid) -> R<()> {
    if query_opt_c(ctx, r#"select "id" from "theme" where "theme"."id" = $1"#, &[theme]).await?.is_none() {
        return Err(lib_err("NOT_FOUND", 404, format!("No theme {}", s_at(p, "themeId").unwrap_or_default())));
    }
    Ok(())
}

struct TemplateRow {
    id: Uuid,
    suffix: String,
    sections: Value,
    draft: Option<Value>,
}

async fn find_row(ctx: &Ctx<'_>, theme: &Uuid, key: &str, suffix: &str) -> R<Option<TemplateRow>> {
    let row = query_opt_c(
        ctx,
        r#"select "id", "suffix", "sections", "draft" from "theme_template" where ("theme_template"."theme_id" = $1 and "theme_template"."template" = $2 and "theme_template"."suffix" = $3)"#,
        &[theme, &key, &suffix],
    )
    .await?;
    let Some(r) = row else { return Ok(None) };
    let t = TemplateRow { id: r.get(0), suffix: r.get(1), sections: r.get::<_, Option<Value>>(2).unwrap_or(Value::Null), draft: r.get(3) };
    if has_odd_key(&t.sections) || t.draft.as_ref().is_some_and(has_odd_key) {
        return Err(back("stored template keys JS would reorder"));
    }
    Ok(Some(t))
}

// ---- Dynamic source bindings (core dynamic-sources/format.ts, no catalog) ---------------------------

const SETTING_KINDS: [&str; 7] = ["text", "richtext", "image", "link", "url", "number", "color"];
const PRODUCT_FIELDS: [(&str, &str); 12] = [
    ("title", "single_line_text"),
    ("price", "money"),
    ("compare_at_price", "money"),
    ("vendor", "single_line_text"),
    ("type", "single_line_text"),
    ("category", "single_line_text"),
    ("description", "rich_text"),
    ("featured_image", "file"),
    ("images.1", "file"),
    ("images.2", "file"),
    ("images.3", "file"),
    ("url", "url"),
];
const COLLECTION_FIELDS: [(&str, &str); 4] = [("title", "single_line_text"), ("description", "rich_text"), ("image", "file"), ("url", "url")];
const SHOP_FIELDS: [(&str, &str); 5] = [("name", "single_line_text"), ("logo", "file"), ("email", "single_line_text"), ("phone", "single_line_text"), ("address", "multi_line_text")];
const LINKABLE: [&str; 7] = ["url", "link", "product_reference", "collection_reference", "page_reference", "variant_reference", "article_reference"];

fn compatible(kind: &str, ty: &str) -> bool {
    match kind {
        "text" => ["single_line_text", "multi_line_text", "number_integer", "number_decimal", "money", "date", "date_time", "url", "choice", "rating", "measurement"].contains(&ty),
        "richtext" => ["rich_text", "single_line_text", "multi_line_text"].contains(&ty),
        "image" => ty == "file",
        "link" | "url" => LINKABLE.contains(&ty),
        "number" => ["number_integer", "number_decimal", "rating"].contains(&ty),
        "color" => ["color", "single_line_text"].contains(&ty),
        _ => false,
    }
}

fn is_key(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty() && b.len() <= 64 && b[0].is_ascii_lowercase() && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
}

fn is_handle(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty() && b.len() <= 200 && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit()) && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

fn field_type(table: &[(&str, &'static str)], f: &str) -> Option<&'static str> {
    table.iter().find(|(k, _)| *k == f).map(|(_, t)| *t)
}

/// `parseSourcePath`: (scope, the fixed field's type when it is one).
fn parse_source(path: &str) -> Option<(&'static str, Option<&'static str>)> {
    if path.encode_utf16().count() > 300 {
        return None;
    }
    let parts: Vec<&str> = path.split('.').collect();
    let (head, rest) = (parts[0], &parts[1..]);
    match head {
        "product" | "collection" => {
            let scope = if head == "product" { "product" } else { "collection" };
            if rest.first() == Some(&"metafields") {
                return (rest.len() == 3 && is_key(rest[1]) && is_key(rest[2])).then_some((scope, None));
            }
            let field = rest.join(".");
            let table: &[(&str, &'static str)] = if scope == "product" { &PRODUCT_FIELDS } else { &COLLECTION_FIELDS };
            field_type(table, &field).map(|t| (scope, Some(t)))
        }
        "shop" => field_type(&SHOP_FIELDS, &rest.join(".")).map(|t| ("shop", Some(t))),
        "metaobjects" => (rest.len() == 3 && is_key(rest[0]) && is_handle(rest[1]) && is_key(rest[2])).then_some(("metaobject", None)),
        _ => None,
    }
}

struct Found {
    section: String,
    /// Object keys on the way (array positions dropped: `settingName` skips numbers).
    keys: Vec<String>,
    source: String,
    kind: Option<String>,
}

fn walk(v: &Value, section: &str, keys: &[String], out: &mut Vec<Found>) {
    match v {
        Value::Object(o) if o.get("$source").is_some_and(Value::is_string) => {
            out.push(Found {
                section: section.to_string(),
                keys: keys.to_vec(),
                source: o.get("$source").and_then(Value::as_str).unwrap_or_default().to_string(),
                kind: o.get("kind").and_then(Value::as_str).map(str::to_string),
            });
        }
        Value::Object(o) => {
            if o.contains_key("$$typeof") {
                return;
            }
            if let (Some(Value::String(ty)), Some(props @ (Value::Object(_) | Value::Array(_)))) = (o.get("type"), o.get("props")) {
                walk(props, ty, &[], out);
                return;
            }
            for (k, x) in o {
                let mut next = keys.to_vec();
                next.push(k.clone());
                walk(x, section, &next, out);
            }
        }
        Value::Array(a) => {
            for x in a {
                walk(x, section, keys, out);
            }
        }
        _ => {}
    }
}

/// `sectionName`: `ImageBanner` → `Image banner`.
fn section_name(ty: &str) -> String {
    if ty == "root" {
        return "Page settings".into();
    }
    let chars: Vec<char> = ty.chars().collect();
    let mut spaced: Vec<char> = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        spaced.push(chars[i]);
        if i + 1 < chars.len() && (chars[i].is_ascii_lowercase() || chars[i].is_ascii_digit()) && chars[i + 1].is_ascii_uppercase() {
            spaced.push(' ');
            spaced.push(chars[i + 1]);
            i += 2;
            continue;
        }
        i += 1;
    }
    let mut out = String::new();
    let mut j = 0;
    while j < spaced.len() {
        if spaced[j] == ' ' && j + 1 < spaced.len() && spaced[j + 1].is_ascii_uppercase() {
            out.push(' ');
            out.push(spaced[j + 1].to_ascii_lowercase());
            j += 2;
            continue;
        }
        out.push(spaced[j]);
        j += 1;
    }
    out
}

fn setting_name(keys: &[String]) -> String {
    keys.iter().filter(|k| *k != "settings" && *k != "style").last().cloned().unwrap_or_else(|| "a setting".into())
}

/// `bindingProblems(data, template)` without a catalog (the draft checks).
fn binding_problems(data: &Value, template: &str) -> Vec<String> {
    let mut found = Vec::new();
    let root_props = data.get("root").and_then(|r| r.get("props")).cloned().unwrap_or_else(|| json!({}));
    walk(&root_props, "root", &[], &mut found);
    for item in data.get("content").and_then(Value::as_array).into_iter().flatten() {
        walk(item.get("props").unwrap_or(&Value::Null), item.get("type").and_then(Value::as_str).unwrap_or_default(), &[], &mut found);
    }
    if let Some(Value::Object(zones)) = data.get("zones") {
        for zone in zones.values() {
            let Value::Array(items) = zone else { continue };
            for item in items {
                let ty = item.get("type").and_then(Value::as_str).unwrap_or("section");
                walk(item.get("props").unwrap_or(&Value::Null), ty, &[], &mut found);
            }
        }
    }
    let mut problems = Vec::new();
    for f in found {
        let place = format!("{} \u{203a} {}", section_name(&f.section), setting_name(&f.keys));
        let kind = f.kind.as_deref().filter(|k| SETTING_KINDS.contains(k));
        let (Some((scope, fixed)), Some(kind)) = (parse_source(&f.source), kind) else {
            problems.push(format!("{place} is connected to an unknown source ({})", f.source));
            continue;
        };
        let allowed = match scope {
            "product" => template == "product",
            "collection" => template == "collection",
            _ => true,
        };
        if !allowed {
            problems.push(format!("{place} reads {}, which this template does not have", f.source));
            continue;
        }
        if fixed.is_some_and(|t| !compatible(kind, t)) {
            problems.push(format!("{place} cannot show {} (wrong type)", f.source));
        }
    }
    problems
}

// ---- Theme template writes ------------------------------------------------------------------------------

/// `themes.templates.saveDraft` (`saveTemplateDraft`): the edit stored as the template's draft (none
/// when it matches the saved template); a default template with no row gets one.
pub async fn templates_save_draft(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c6_tpl_save"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
    let key = s_at(&p, "template").unwrap_or_default().to_string();
    let suffix = s_at(&p, "suffix").unwrap_or_default().to_string();
    let data = p.get("data").cloned().unwrap_or(Value::Null);
    if has_odd_key(&data) {
        return Err(back("template keys JS would reorder"));
    }
    if has_custom_html(&data) {
        return Err(back("Custom HTML (TS runs the embed sanitiser)"));
    }
    assert_theme(ctx, &p, &theme).await?;
    let problems = binding_problems(&data, &key);
    if !problems.is_empty() {
        return Err(lib_err("BAD_REQUEST", 400, problems.join(". ")));
    }
    let at = now();
    match find_row(ctx, &theme, &key, &suffix).await? {
        Some(row) => {
            let same = parse_template(&row.sections).is_some_and(|saved| same_template(&saved, &data));
            let draft: Option<Value> = if same { None } else { Some(data) };
            exec_c(ctx, r#"update "theme_template" set "draft" = $1, "updated_at" = $2 where "theme_template"."id" = $3"#, &[&draft, &at, &row.id]).await?;
        }
        None => {
            if !suffix.is_empty() {
                return Err(lib_err("NOT_FOUND", 404, "Create the template before editing it"));
            }
            let sections = code_default(ctx, &theme, &key).await?;
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
                &format!(r#"insert into "theme_template" ("id", "store_id", "theme_id", "template", "suffix", "sections", "draft") values ({NEW_ID_SQL}, $1, $2, $3, '', $4, $5)"#),
                &[&ctx.scope.member.store_id, &theme, &key, &sections, &data],
            )
            .await?;
        }
    }
    let out = ok_true();
    record_change(ctx, "themes.templates.saveDraft", &i, &out).await;
    Ok(out)
}

struct Loaded {
    data: Value,
    saved: Option<Value>,
    /// The row's suffix ('' with no row).
    suffix: String,
    /// A row was found.
    stored: bool,
}

/// `loadTemplate(..., { withDraft: true })`, the parts `createTemplateAlternate` answers with.
async fn load_template(ctx: &Ctx<'_>, theme: &Uuid, key: &str, suffix: &str) -> R<Loaded> {
    let first = if suffix.is_empty() { None } else { find_row(ctx, theme, key, suffix).await? };
    let row = match first {
        Some(r) => Some(r),
        None => find_row(ctx, theme, key, "").await?,
    };
    let Some(row) = row else {
        return Ok(Loaded { data: code_default(ctx, theme, key).await?, saved: None, suffix: String::new(), stored: false });
    };
    let default = default_of(key)?;
    let saved = match parse_template(&row.sections) {
        Some(p) if !same_template(&p, &default) => p,
        _ => code_default(ctx, theme, key).await?,
    };
    let raw = row.draft.as_ref().and_then(parse_template);
    let has_blocks = konst!("blocks_page_templates")[key].is_object();
    let first_type = default["content"].get(0).and_then(|s| s.get("type")).cloned();
    let only_main = |d: &Value| -> bool {
        let c = d["content"].as_array().map(Vec::as_slice).unwrap_or_default();
        has_blocks && c.len() == 1 && c[0].get("type").cloned() == first_type
    };
    let plain_saved = same_template(&saved, &default);
    let stored = match raw {
        Some(r) if only_main(&r) && !plain_saved && !only_main(&saved) => None,
        other => other,
    };
    let suffix = row.suffix.clone();
    Ok(match stored.filter(|s| !same_template(s, &saved)) {
        Some(d) => Loaded { data: d, saved: Some(saved), suffix, stored: true },
        None => Loaded { data: saved, saved: None, suffix, stored: true },
    })
}

/// `themes.templates.create` (`createTemplateAlternate`): a new alternate copied from the template it
/// is based on (the default when blank).
pub async fn templates_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c6_tpl_create"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
    let key = s_at(&p, "template").unwrap_or_default().to_string();
    let suffix = s_at(&p, "suffix").unwrap_or_default().to_string();
    if suffix.is_empty() {
        return Err(lib_err("BAD_REQUEST", 400, "Give the template a name"));
    }
    assert_theme(ctx, &p, &theme).await?;
    if find_row(ctx, &theme, &key, &suffix).await?.is_some() {
        return Err(lib_err("BAD_REQUEST", 400, "A template with that name already exists"));
    }
    let based_on = s_at(&p, "basedOn").unwrap_or_default().to_string();
    let source = load_template(ctx, &theme, &key, &based_on).await?;
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"insert into "theme_template" ("id", "store_id", "theme_id", "template", "suffix", "sections") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5)"#),
        &[&ctx.scope.member.store_id, &theme, &key, &suffix, &source.data],
    )
    .await?;
    let mut out = V::obj().set("template", key.as_str()).set("suffix", suffix.as_str()).set("data", V::from(source.data)).set("draft", false);
    if let Some(s) = source.saved {
        out = out.set("saved", V::from(s));
    }
    let out = out.set("stored", true).build();
    record_change(ctx, "themes.templates.create", &i, &out).await;
    Ok(out)
}

/// `themes.templates.commit` (`commitTemplateDrafts` + `touchTheme` + `snapshotTheme`): every draft
/// becomes the saved template; with any saved, the theme is marked saved and a version taken.
/// TS also calls `queueThemeScreenshot`, but its job id `theme-shot:<id>` has one ':' and BullMQ
/// refuses it ("Custom Id cannot contain :"), which the helper swallows: no job is ever queued, so
/// none is queued here either. Drafts with connected sources or lists (`$source`, `$loop`) hand
/// back: Save checks them against the store's catalog.
pub async fn templates_commit(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c6_tpl_commit"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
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
    let at = now();
    let saved = query_c(
        ctx,
        r#"update "theme_template" set "sections" = "theme_template"."draft", "draft" = null, "updated_at" = $1 where ("theme_template"."theme_id" = $2 and "theme_template"."draft" is not null) returning "id""#,
        &[&at, &theme],
    )
    .await?
    .len() as i64;
    if saved > 0 {
        let by = super::kit_writes_content3::saved_by(ctx);
        if by.is_empty() {
            exec_c(ctx, r#"update "theme" set "updated_at" = $1 where "theme"."id" = $2"#, &[&at, &theme]).await?;
        } else {
            exec_c(ctx, r#"update "theme" set "updated_at" = $1, "updated_by" = $2 where "theme"."id" = $3"#, &[&at, &by, &theme]).await?;
        }
        let by_opt: Option<String> = if by.is_empty() { None } else { Some(by) };
        snapshot_theme(ctx, &theme, "save", &by_opt).await?;
    }
    let out = V::obj().set("saved", saved).build();
    record_change(ctx, "themes.templates.commit", &i, &out).await;
    Ok(out)
}

/// `snapshotTheme`: one batch of every saved template of the theme (`reason` save or publish),
/// then the newest 20 versions per template kept. No saved templates: nothing is inserted.
pub(super) async fn snapshot_theme(ctx: &Ctx<'_>, theme: &Uuid, reason: &str, by: &Option<String>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment; values are parameters
        &format!(r#"with b as (select {NEW_ID_SQL} as batch) insert into "theme_version" ("id", "store_id", "theme_id", "batch_id", "reason", "template", "suffix", "sections", "created_by") select {NEW_ID_SQL}, $1, $2, b.batch, $3, t."template", t."suffix", t."sections", $4 from "theme_template" t, b where t."theme_id" = $2"#),
        &[&ctx.scope.member.store_id, theme, &reason, by],
    )
    .await?;
    exec_c(
        ctx,
        r#"delete from "theme_version" where "theme_version"."id" in (select id from (select id, row_number() over (partition by template, suffix order by created_at desc, id desc) as n from "theme_version" where "theme_version"."theme_id" = $1) ranked where n > 20)"#,
        &[theme],
    )
    .await?;
    Ok(())
}

// ---- Growth recommendations (api growth-recommendations.service.ts, core marketing/recommendations.ts) --

const RECOMMENDATION_IDS: [&str; 6] = ["abandoned_checkout", "cod_confirmation", "win_back", "welcome", "campaign", "links_no_orders"];
const DAY_MS: i64 = 86_400_000;

/// An automation's state: None = missing, Some((status, id)).
type AutoState = Option<(String, String)>;

fn field<'a>(v: &'a V, k: &str) -> Option<&'a V> {
    match v {
        V::O(f) => f.iter().find(|(n, _)| n == k).map(|(_, x)| x),
        _ => None,
    }
}

fn int_of(v: Option<&V>) -> R<i64> {
    match v {
        Some(V::I(n)) => Ok(*n),
        _ => Err(back("abandoned stats shape")),
    }
}

fn automation_action(state: &AutoState, template: &str) -> V {
    match state {
        None => V::obj().set("kind", "create_automation").set("template", template).build(),
        Some((_, id)) => V::obj().set("kind", "open").set("href", format!("/growth/automations/{id}")).build(),
    }
}

fn off(state: &AutoState) -> bool {
    state.as_ref().is_none_or(|(s, _)| s != "active")
}

/// `growthRecommendationPrefs`: dismissed id → ISO text, valid entries only, in stored order.
async fn dismissed_of(ctx: &Ctx<'_>) -> R<Vec<(String, String)>> {
    let row = query_opt_c(ctx, r#"select "preferences" -> 'growthRecommendations' -> 'dismissed' from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let Value::Object(o) = raw else { return Ok(Vec::new()) };
    Ok(o.into_iter().filter(|(k, _)| RECOMMENDATION_IDS.contains(&k.as_str())).filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string()))).collect())
}

fn rec(id: &str, numbers: V, name: Option<&str>, action: V) -> V {
    let mut o = V::obj().set("id", id).set("numbers", numbers);
    if let Some(n) = name {
        o = o.set("name", n);
    }
    o.set("action", action).build()
}

/// `recommendationsFor`: the store's facts through the rules, minus the dismissed, at most three.
async fn recommendations_for(ctx: &Ctx<'_>) -> R<V> {
    type At = chrono::DateTime<chrono::Utc>;
    let now_ms = now().timestamp_millis();
    let ago = |days: i64| At::from_timestamp_millis(now_ms - days * DAY_MS).unwrap_or_default();
    let at_now = At::from_timestamp_millis(now_ms).unwrap_or_default();
    let rows = query_c(
        ctx,
        // rust-api-ok: the store's Growth automations for four triggers (a handful)
        r#"select "id", "trigger", "status" from "marketing_automation" where "marketing_automation"."trigger" in ('checkout_abandoned', 'customer_subscribed', 'customer_lapsed', 'cod_order_placed') order by "marketing_automation"."updated_at" desc"#,
        &[],
    )
    .await?;
    let mut states: Vec<(&str, AutoState)> = vec![("checkout_abandoned", None), ("customer_subscribed", None), ("customer_lapsed", None), ("cod_order_placed", None)];
    for r in &rows {
        let (id, trigger, status): (Uuid, String, String) = (r.get(0), r.get(1), r.get(2));
        let Some(slot) = states.iter_mut().find(|s| s.0 == trigger) else { continue };
        if slot.1.as_ref().is_some_and(|(s, _)| s == "active") {
            continue;
        }
        if status == "active" || slot.1.is_none() {
            slot.1 = Some((status, id.to_string()));
        }
    }
    let state = |t: &str| states.iter().find(|s| s.0 == t).and_then(|s| s.1.clone());
    let abandoned = super::drafts::abandoned_stats(ctx, In::new(json!({ "days": 7 }))).await?;
    let carts = int_of(field(&abandoned, "notRecovered"))?;
    let value = int_of(field(&abandoned, "valuePaise"))?;
    let subs = query_one_c(
        ctx,
        // rust-api-ok: one aggregate over subscribed customers, as growthFacts
        r#"select count(*) filter (where "customer"."marketing_consent_at" >= $1)::int, count(*) filter (where "customer"."marketing_consent_at" >= $2 and "customer"."marketing_consent_at" < $1)::int from "customer" where ("customer"."accepts_marketing" = true and "customer"."unsubscribed_at" is null)"#,
        &[&ago(30), &ago(60)],
    )
    .await?;
    let (last30, previous30): (i32, i32) = (subs.get(0), subs.get(1));
    let lapsed: i32 = query_one_c(
        ctx,
        // rust-api-ok: one count, as growthFacts
        r#"select count(*)::int from "customer" where ("customer"."accepts_marketing" = true and "customer"."unsubscribed_at" is null and (select max(o.placed_at) from "order" o where o.customer_id = "customer"."id" and o.status not in ('draft', 'cancelled') and o.is_test = false) < $1)"#,
        &[&ago(90)],
    )
    .await?
    .get(0);
    let orders = query_one_c(
        ctx,
        // rust-api-ok: one aggregate over 30 days of orders, as growthFacts
        r#"select count(*)::int, count(*) filter (where "order"."payment_method" = 'cod')::int from "order" where ("order"."status" not in ('draft', 'cancelled') and "order"."is_test" = false and "order"."placed_at" >= $1 and "order"."placed_at" < $2)"#,
        &[&ago(30), &at_now],
    )
    .await?;
    let (total, cod): (i32, i32) = (orders.get(0), orders.get(1));
    let last_at: Option<At> = query_one_c(ctx, r#"select max("marketing_campaign"."finished_at") from "marketing_campaign" where "marketing_campaign"."status" = 'sent'"#, &[]).await?.get(0);
    // rust-api-ok: one count, as growthFacts
    let pending: i32 = query_one_c(ctx, r#"select count(*)::int from "marketing_campaign" where "marketing_campaign"."status" in ('scheduled', 'sending')"#, &[]).await?.get(0);
    // rust-api-ok: one count, as growthFacts
    let subscribers: i32 = query_one_c(ctx, r#"select count(*)::int from "customer" where ("customer"."accepts_marketing" = true and "customer"."unsubscribed_at" is null)"#, &[]).await?.get(0);
    let day0 = ago(30).format("%Y-%m-%d").to_string();
    let links = query_c(
        ctx,
        r#"select "short_link"."id", "short_link"."name", sum("short_link_click_day"."clicks")::int from "short_link_click_day" inner join "short_link" on "short_link"."id" = "short_link_click_day"."link_id" where ("short_link_click_day"."day" >= $1::text::date and not exists (select 1 from "order" o where o.attribution ->> 'linkId' = "short_link"."id"::text and o.status not in ('draft', 'cancelled'))) group by "short_link"."id", "short_link"."name" order by sum("short_link_click_day"."clicks") desc limit 5"#,
        &[&day0],
    )
    .await?;
    let quiet: Vec<(String, i32)> = links.iter().map(|r| (r.get(1), r.get(2))).collect();
    let days_since = last_at.map(|t| (now_ms - t.timestamp_millis()).div_euclid(DAY_MS));

    let mut all: Vec<(&str, V)> = Vec::new();
    let a_ab = state("checkout_abandoned");
    if off(&a_ab) && carts > 0 {
        all.push(("abandoned_checkout", rec("abandoned_checkout", V::obj().set("carts", carts).set("valuePaise", value).build(), None, automation_action(&a_ab, "abandoned_checkout"))));
    }
    let a_cod = state("cod_order_placed");
    if off(&a_cod) && total >= 10 && cod as f64 / total as f64 >= 0.4 {
        let share = cod as f64 / total as f64;
        all.push(("cod_confirmation", rec("cod_confirmation", V::obj().set("cod", cod as i64).set("total", total as i64).set("share", V::F(share)).build(), None, automation_action(&a_cod, "cod_confirmation"))));
    }
    let a_wb = state("customer_lapsed");
    if off(&a_wb) && lapsed >= 5 {
        all.push(("win_back", rec("win_back", V::obj().set("customers", lapsed as i64).build(), None, automation_action(&a_wb, "win_back"))));
    }
    let a_wel = state("customer_subscribed");
    if off(&a_wel) && last30 > 0 && last30 >= previous30 {
        all.push(("welcome", rec("welcome", V::obj().set("last30", last30 as i64).set("previous30", previous30 as i64).build(), None, automation_action(&a_wel, "welcome_subscriber"))));
    }
    if days_since.is_none_or(|d| d >= 30) && pending == 0 && subscribers >= 10 {
        all.push(("campaign", rec("campaign", V::obj().set("subscribers", subscribers as i64).set("days", days_since.unwrap_or(-1)).build(), None, V::obj().set("kind", "open").set("href", "/growth/campaigns/new").build())));
    }
    if let Some((name, clicks)) = quiet.iter().find(|l| l.1 >= 20) {
        if quiet.iter().filter(|l| l.1 == *clicks).count() > 1 {
            return Err(back("quiet links tied on clicks (the order picks the one shown)"));
        }
        all.push(("links_no_orders", rec("links_no_orders", V::obj().set("clicks", *clicks as i64).set("links", quiet.len() as i64).build(), Some(name), V::obj().set("kind", "open").set("href", "/growth/links").build())));
    }
    let dismissed = dismissed_of(ctx).await?;
    let visible: Vec<V> = all.into_iter().filter(|(id, _)| !dismissed.iter().any(|(d, _)| d == id)).take(3).map(|(_, v)| v).collect();
    Ok(V::A(visible))
}

/// `marketing.recommendations`.
pub async fn marketing_recommendations(ctx: &Ctx<'_>, _i: In) -> R<V> {
    recommendations_for(ctx).await
}

/// `marketing.dismissRecommendation`: remembered for the store (the first time kept), then the cards.
pub async fn marketing_dismiss(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c6_dismiss"), &i)?;
    let id = s_at(&p, "id").unwrap_or_default().to_string();
    let current = dismissed_of(ctx).await?;
    let mut dismissed = Map::new();
    dismissed.insert(id, Value::String(now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()));
    for (k, v) in current {
        dismissed.insert(k, Value::String(v));
    }
    let next = json!({ "dismissed": dismissed });
    exec_c(
        ctx,
        r#"update "store" set "preferences" = jsonb_set(coalesce("store"."preferences", '{}'::jsonb), '{growthRecommendations}', $1::jsonb, true) where "store"."id" = $2"#,
        &[&next, &ctx.scope.member.store_id],
    )
    .await?;
    let out = recommendations_for(ctx).await?;
    record_change(ctx, "marketing.dismissRecommendation", &i, &out).await;
    Ok(out)
}

/// `marketing.automations.mode` (`automationsEngineMode`).
pub async fn automations_mode(ctx: &Ctx<'_>, i: In) -> R<V> {
    let row = query_opt_c(ctx, r#"select "preferences" ->> 'automationsEngine' from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let engine = row.and_then(|r| r.get::<_, Option<String>>(0)).as_deref() == Some("engine");
    let out = V::S(if engine { "engine" } else { "legacy" }.into());
    // Not a read path in the action catalogue, so TS's activity middleware notes it.
    record_change(ctx, "marketing.automations.mode", &i, &out).await;
    Ok(out)
}

// ---- Content round 11: template reads ------------------------------------------------------------

/// `themes.templates.get` (`loadTemplate(..., { withDraft: true })`): the template the editor opens.
/// A read: no activity row.
pub async fn templates_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c11_tpl_ref"), &i)?;
    let theme = uuid_at(&p, "themeId")?;
    let key = s_at(&p, "template").unwrap_or_default().to_string();
    let suffix = s_at(&p, "suffix").unwrap_or_default().to_string();
    let t = load_template(ctx, &theme, &key, &suffix).await?;
    let mut out = V::obj().set("template", key.as_str()).set("suffix", t.suffix.as_str()).set("data", V::from(t.data)).set("draft", t.saved.is_some());
    if let Some(s) = t.saved {
        out = out.set("saved", V::from(s));
    }
    Ok(out.set("stored", t.stored).build())
}

/// Connectable at all: a single value some setting kind can show (catalog.ts `usable`).
fn usable(ty: &str, list: bool) -> bool {
    !list && SETTING_KINDS.iter().any(|k| compatible(k, ty))
}

/// `entryDisplayName`: the display field when it is text or a whole number, else the handle.
fn entry_display_name(key: Option<&str>, fields: &Value, handle: &str) -> Result<String, super::Out> {
    let v = key.and_then(|k| fields.get(k));
    match v {
        Some(Value::String(s)) if !super::ai_client::js_trim(s).is_empty() => Ok(super::ai_client::js_trim(s).to_string()),
        Some(Value::Number(n)) => match n.as_i64() {
            Some(x) if x.unsigned_abs() < 1 << 53 => Ok(x.to_string()),
            _ => Err(back("display field is a number JS would format")),
        },
        _ => Ok(handle.to_string()),
    }
}

/// `themes.templates.sources` (`loadSourceCatalog` + `buildSourceCatalog`): every source the template
/// can connect to, in picker order. A read: no activity row.
pub async fn templates_sources(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c11_tpl_sources"), &i)?;
    let template = s_at(&p, "template").unwrap_or_default().to_string();
    let field_defs = query_c(
        ctx,
        // rust-api-ok: storefront metafield definitions (a handful per store)
        r#"select "owner_type", "namespace", "key", "name", "type", "list" from "metafield_definition" where "metafield_definition"."storefront_access" = true order by "metafield_definition"."position" asc, "metafield_definition"."name" asc"#,
        &[],
    )
    .await?;
    let object_defs = query_c(
        ctx,
        // rust-api-ok: storefront metaobject definitions (a handful per store)
        r#"select "id", "type", "name", "fields", "display_name_key" from "metaobject_definition" where "metaobject_definition"."storefront_access" = true order by "metaobject_definition"."name" asc"#,
        &[],
    )
    .await?;
    let ids: Vec<Uuid> = object_defs.iter().map(|r| r.get(0)).collect();
    let entries = if ids.is_empty() {
        Vec::new()
    } else {
        query_c(
            ctx,
            // rust-api-ok: active entries of the storefront definitions (picker list)
            r#"select "definition_id", "handle", "fields" from "metaobject" where ("metaobject"."definition_id" = any($1) and "metaobject"."status" = 'active') order by "metaobject"."created_at" asc"#,
            &[&ids],
        )
        .await?
    };
    let mut out: Vec<V> = Vec::new();
    let opt = |path: String, ty: &str, group: &str| V::obj().set("path", V::S(path)).set("type", ty).set("group", group);
    let metafields = |prefix: &str, out: &mut Vec<V>| {
        for r in field_defs.iter().filter(|r| r.get::<_, String>(0) == prefix) {
            let (ns, key, name, ty, list): (String, String, String, String, bool) = (r.get(1), r.get(2), r.get(3), r.get(4), r.get(5));
            if usable(&ty, list) {
                out.push(opt(format!("{prefix}.metafields.{ns}.{key}"), &ty, &format!("{prefix}_metafields")).set("label", V::S(name)).build());
            }
        }
    };
    if template == "product" {
        for (f, t) in PRODUCT_FIELDS {
            out.push(opt(format!("product.{f}"), t, "product").build());
        }
        metafields("product", &mut out);
    }
    if template == "collection" {
        for (f, t) in COLLECTION_FIELDS {
            out.push(opt(format!("collection.{f}"), t, "collection").build());
        }
        metafields("collection", &mut out);
    }
    for (f, t) in SHOP_FIELDS {
        out.push(opt(format!("shop.{f}"), t, "shop").build());
    }
    for d in &object_defs {
        let (id, ty, name): (Uuid, String, String) = (d.get(0), d.get(1), d.get(2));
        let defs: Value = d.get::<_, Option<Value>>(3).unwrap_or(Value::Null);
        let display_key: Option<String> = d.get(4);
        let Value::Array(defs) = defs else { return Err(back("metaobject fields not a list")) };
        let mut fields: Vec<(String, String, String)> = Vec::new();
        for f in &defs {
            let (Some(k), Some(n), Some(t)) = (f.get("key").and_then(Value::as_str), f.get("name").and_then(Value::as_str), f.get("type").and_then(Value::as_str)) else {
                return Err(back("metaobject field without key, name or type"));
            };
            let list = match f.get("list") {
                None | Some(Value::Null) | Some(Value::Bool(false)) => false,
                Some(Value::Bool(true)) => true,
                Some(_) => return Err(back("metaobject field list not a boolean")),
            };
            if usable(t, list) {
                fields.push((k.to_string(), n.to_string(), t.to_string()));
            }
        }
        let mine = entries.iter().filter(|e| e.get::<_, Uuid>(0) == id).take(100);
        for e in mine {
            let handle: String = e.get(1);
            let values: Value = e.get::<_, Option<Value>>(2).unwrap_or(Value::Null);
            let shown = entry_display_name(display_key.as_deref(), &values, &handle)?;
            for (k, n, t) in &fields {
                out.push(
                    opt(format!("metaobjects.{ty}.{handle}.{k}"), t, "metaobject")
                        .set("label", V::S(n.clone()))
                        .set("entry", V::S(shown.clone()))
                        .set("definition", V::S(name.clone()))
                        .build(),
                );
            }
        }
    }
    Ok(V::A(out))
}
