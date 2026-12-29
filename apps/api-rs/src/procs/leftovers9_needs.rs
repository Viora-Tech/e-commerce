//! `themes.checkNeeds` (core theme-file/needs.ts `themeNeeds`): what a theme's templates (saved
//! and draft), settings and imported Liquid sections point at that this shop does not have:
//! menus, collections, products, blogs, pages, alternate templates nobody uses, apps, pictures and
//! videos. The Liquid section schemas are read with the same `{% schema %}` rule as TS
//! (`extractSchema`: the last `endschema`, the last `schema` before it) and `parseThemeJson`.
//!
//! Hands back (read only, nothing written): a template with connected settings or loops
//! (`"$source"` / `"$loop"`, checked by `assertTemplateBindings` against the source catalogue,
//! which stays in TS), a section file without a body, and data shaped so TS would throw (a
//! schema's `settings` or `blocks` that is not a list, a null setting or group).
use crate::procs::ai_client::JS_WS;
use crate::procs::{query_c, query_opt_c, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

const LIQUID_SECTION: &str = "LiquidSection";
const THEME_ASSETS_PATH: &str = "/theme-assets/";
const ALTERNATE_KINDS: [&str; 5] = ["product", "collection", "page", "blog", "article"];
/// Props a `LiquidSection` keeps for itself (`settingPropKey` prefixes these).
const RESERVED: [&str; 10] = ["id", "puck", "editMode", "sectionType", "sectionKey", "_name", "blocks", "resolved", "_hidden", "_aboveFold"];
/// `MAX_BLOCK_DEPTH` only bounds nested blocks, which `fromTemplate` never reads.
const PROTO: [&str; 8] = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString"];

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn re(cell: &'static OnceLock<Regex>, pattern: impl FnOnce() -> String) -> &'static Regex {
    cell.get_or_init(|| Regex::new(&pattern()).expect("needs regex"))
}

/// `Found`.
#[derive(Default, Debug)]
pub(super) struct Found {
    menus: HashSet<String>,
    collections: HashSet<String>,
    products: HashSet<String>,
    blogs: HashSet<String>,
    pages: HashSet<String>,
    apps: HashSet<String>,
    media: HashSet<String>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum List {
    Menus,
    Collections,
    Products,
    Blogs,
    Pages,
}

impl Found {
    fn list(&mut self, l: List) -> &mut HashSet<String> {
        match l {
            List::Menus => &mut self.menus,
            List::Collections => &mut self.collections,
            List::Products => &mut self.products,
            List::Blogs => &mut self.blogs,
            List::Pages => &mut self.pages,
        }
    }
}

/// `HANDLE`: `/^[a-z0-9][a-z0-9_-]{0,254}$/i`.
fn handle_ok(h: &str) -> bool {
    let b = h.as_bytes();
    !b.is_empty() && b.len() <= 255 && b[0].is_ascii_alphanumeric() && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'-')
}

/// `addHandles(value, into)`: one, a list, or a typed list (`preorder, holidays-sale`).
fn add_handles(value: Option<&Value>, into: &mut HashSet<String>) {
    let one = |v: &Value, into: &mut HashSet<String>| {
        if let Value::String(s) = v {
            for h in s.split(',') {
                let h = crate::procs::ai_client::js_trim(h);
                if handle_ok(h) {
                    into.insert(h.to_string());
                }
            }
        }
    };
    match value {
        Some(Value::Array(a)) => a.iter().for_each(|v| one(v, into)),
        Some(v) => one(v, into),
        None => {}
    }
}

/// `pickedBy(key, listKey)`: what one of our own sections' settings picks, by its name.
fn picked_by(key: &str, list_key: &str) -> Option<List> {
    static MENU: OnceLock<Regex> = OnceLock::new();
    static COLL: OnceLock<Regex> = OnceLock::new();
    static PROD: OnceLock<Regex> = OnceLock::new();
    static BLOG: OnceLock<Regex> = OnceLock::new();
    static TILE: OnceLock<Regex> = OnceLock::new();
    if re(&MENU, || r"(?i-u)^(main|footer|header)?menu(handle)?$".into()).is_match(key) {
        return Some(List::Menus);
    }
    if re(&COLL, || r"(?i-u)collection(handle)?s?$".into()).is_match(key) {
        return Some(List::Collections);
    }
    if re(&PROD, || r"(?i-u)product(handle)?s?$".into()).is_match(key) {
        return Some(List::Products);
    }
    if re(&BLOG, || r"(?i-u)^blog(handle)?$".into()).is_match(key) {
        return Some(List::Blogs);
    }
    if key == "handle" {
        return Some(if re(&TILE, || r"(?i-u)collection|brand".into()).is_match(list_key) { List::Collections } else { List::Products });
    }
    None
}

/// `PICKER_TYPES[s.type]`.
fn picker(t: &str) -> Option<List> {
    Some(match t {
        "link_list" => List::Menus,
        "collection" | "collection_list" => List::Collections,
        "product" | "product_list" => List::Products,
        "blog" => List::Blogs,
        _ => return None,
    })
}

/// `values[key]` on whatever the values are (an object, a list, anything else).
fn lookup<'a>(values: &'a Value, key: &str) -> Option<&'a Value> {
    match values {
        Value::Object(o) => o.get(key),
        Value::Array(a) => key.parse::<usize>().ok().filter(|_| !key.starts_with('+')).and_then(|i| a.get(i)),
        _ => None,
    }
}

/// A setting's `id` as a property key; None when it is falsy.
fn id_key(id: Option<&Value>) -> R<Option<String>> {
    Ok(match id {
        None | Some(Value::Null) | Some(Value::Bool(false)) => None,
        Some(Value::String(s)) if s.is_empty() => None,
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Number(n)) if n.as_f64() == Some(0.0) => None,
        Some(Value::Number(n)) if n.is_i64() || n.is_u64() => Some(n.to_string()),
        _ => return Err(back("setting id that is not text")),
    })
}

/// The settings list of a schema: None when absent; Err where `for…of` would throw.
fn settings_of(schema: Option<&Value>) -> R<&[Value]> {
    match schema.and_then(|s| s.get("settings")) {
        None | Some(Value::Null) => Ok(&[]),
        Some(Value::Array(a)) => Ok(a),
        Some(_) => Err(back("section schema settings that are not a list")),
    }
}

/// `fromSchema(settings, values, found)`.
fn from_schema(settings: &[Value], values: &Value, found: &mut Found) -> R<()> {
    for s in settings {
        let Value::Object(o) = s else {
            if s.is_null() {
                return Err(back("null setting in a schema (TS throws)"));
            }
            continue;
        };
        let t = match o.get("type") {
            Some(Value::String(t)) => t.as_str(),
            _ => continue,
        };
        if PROTO.contains(&t) {
            return Err(back("setting type named like an Object property"));
        }
        let Some(list) = picker(t) else { continue };
        if let Some(id) = id_key(o.get("id"))? {
            add_handles(lookup(values, &id), found.list(list));
        }
    }
    Ok(())
}

/// `isValueSetting`.
fn is_value_setting(s: &Value) -> R<Option<&str>> {
    match s {
        Value::Null => Err(back("null setting in a schema (TS throws)")),
        Value::Object(o) => Ok(match (o.get("id"), o.get("type").and_then(Value::as_str)) {
            (Some(Value::String(id)), t) if !matches!(t, Some("header" | "paragraph")) => Some(id.as_str()),
            _ => None,
        }),
        _ => Ok(None),
    }
}

/// `settingsFromProps(props, schema)`.
fn settings_from_props(props: &Value, schema: Option<&Value>) -> R<Value> {
    let mut out = serde_json::Map::new();
    for s in settings_of(schema)? {
        let Some(id) = is_value_setting(s)? else { continue };
        let key = if RESERVED.contains(&id) { format!("setting_{id}") } else { id.to_string() };
        if let Some(v) = props.get(&key) {
            out.insert(id.to_string(), v.clone());
        }
    }
    Ok(Value::Object(out))
}

/// `walk(value, found, native, key, listKey)`: every text's links and media, and what it picks.
fn walk(value: &Value, found: &mut Found, native: bool, key: &str, list_key: &str) {
    static LINK: OnceLock<Regex> = OnceLock::new();
    static MEDIA: OnceLock<Regex> = OnceLock::new();
    static APP: OnceLock<Regex> = OnceLock::new();
    match value {
        Value::String(s) => {
            let link = re(&LINK, || format!(r#"(?:^|["'{JS_WS}(=])/((?i-u:collections|products|blogs|pages))/((?i-u:[a-z0-9][a-z0-9_-]*))"#));
            for c in link.captures_iter(s) {
                let kind = c[1].to_ascii_lowercase();
                let list = match kind.as_str() {
                    "collections" => List::Collections,
                    "products" => List::Products,
                    "blogs" => List::Blogs,
                    _ => List::Pages,
                };
                found.list(list).insert(c[2].to_string());
            }
            let ws = &JS_WS[1..JS_WS.len() - 1];
            let media = re(&MEDIA, || {
                format!(r#"(?:(?i-u:https?)://|/)[^{ws}"'<>()\\]+\.(?i-u:png|jpe?g|gif|webp|avif|svg|mp4|webm|mov)(?:\?[^{ws}"'<>()\\]*)?"#)
            });
            for m in media.find_iter(s) {
                found.media.insert(m.as_str().to_string());
            }
            if native {
                if let Some(list) = picked_by(key, list_key) {
                    add_handles(Some(value), found.list(list));
                }
            }
        }
        Value::Array(a) => {
            for v in a {
                walk(v, found, native, key, key);
            }
        }
        Value::Object(node) => {
            if node.get("props").and_then(|p| p.get("_hidden")) == Some(&Value::Bool(true)) && node.get("props").is_some_and(Value::is_object) {
                return;
            }
            let props_truthy = match node.get("props") {
                None | Some(Value::Null) | Some(Value::Bool(false)) => false,
                Some(Value::String(s)) => !s.is_empty(),
                Some(Value::Number(n)) => n.as_f64() != Some(0.0),
                Some(_) => true,
            };
            if props_truthy {
                if let Some(Value::String(t)) = node.get("type") {
                    let app = re(&APP, || r"^([a-z0-9][a-z0-9-]*)/[A-Z][A-Za-z0-9_]*$".into());
                    if let Some(c) = app.captures(t) {
                        found.apps.insert(c[1].to_string());
                    }
                }
            }
            for (k, v) in node {
                walk(v, found, native, k, list_key);
            }
        }
        _ => {}
    }
}

/// `parseTemplateData(value).content`: sections with a string `type` and a string `props.id`.
fn template_sections(raw: &Value) -> Option<Vec<&Value>> {
    let content = raw.as_object()?.get("content")?.as_array()?;
    Some(content.iter().filter(|s| s.get("type").is_some_and(Value::is_string) && s.get("props").and_then(|p| p.get("id")).is_some_and(Value::is_string)).collect())
}

/// `String(v)` for a `sectionType` (undefined reads "undefined").
fn js_key(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// `fromTemplate(data, schemas, found)`.
fn from_template(sections: &[&Value], schemas: &HashMap<String, Option<Value>>, found: &mut Found) -> R<()> {
    for section in sections {
        if section.get("type").and_then(Value::as_str) != Some(LIQUID_SECTION) {
            walk(section, found, true, "", "");
            continue;
        }
        let props = &section["props"];
        if props.get("_hidden") == Some(&Value::Bool(true)) {
            continue;
        }
        walk(props, found, false, "", "");
        let schema = schemas.get(&js_key(props.get("sectionType"))).and_then(|s| s.as_ref());
        from_schema(settings_of(schema)?, &settings_from_props(props, schema)?, found)?;
        // `blocksFromProps`: the top level only, each with a string `type`.
        let Some(Value::Array(blocks)) = props.get("blocks") else { continue };
        let own_blocks = match schema.and_then(|s| s.get("blocks")) {
            None | Some(Value::Null) => None,
            Some(Value::Array(a)) => Some(a),
            Some(_) => return Err(back("section schema blocks that are not a list")),
        };
        for b in blocks {
            let Value::Object(item) = b else { continue };
            let Some(Value::String(btype)) = item.get("type") else { continue };
            if item.get("disabled") == Some(&Value::Bool(true)) {
                continue;
            }
            let own = match own_blocks {
                None => None,
                Some(list) => {
                    let mut hit = None;
                    for x in list {
                        match x {
                            Value::Null => return Err(back("null block in a schema (TS throws)")),
                            Value::Object(o) if o.get("type") == Some(&Value::String(btype.clone())) => {
                                hit = Some(x);
                                break;
                            }
                            _ => {}
                        }
                    }
                    hit
                }
            };
            let settings = match item.get("settings") {
                Some(v @ (Value::Object(_) | Value::Array(_))) => v.clone(),
                _ => Value::Object(serde_json::Map::new()),
            };
            from_schema(settings_of(own)?, &settings, found)?;
        }
    }
    Ok(())
}

/// `[...new Set(values)].sort()`: JS order (UTF-16 code units).
fn sorted<'a>(values: impl IntoIterator<Item = &'a String>) -> Vec<String> {
    let mut v: Vec<String> = values.into_iter().cloned().collect::<HashSet<_>>().into_iter().collect();
    v.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    v
}

fn strs(v: Vec<String>) -> V {
    V::A(v.into_iter().map(V::S).collect())
}

/// `extractSchema(source)`.
pub(super) fn extract_schema(source: &str) -> Option<Value> {
    static OPEN: OnceLock<Regex> = OnceLock::new();
    static CLOSE: OnceLock<Regex> = OnceLock::new();
    let close_re = re(&CLOSE, || format!(r"\{{%-?{JS_WS}*endschema{JS_WS}*-?%\}}"));
    let open_re = re(&OPEN, || format!(r"\{{%-?{JS_WS}*schema{JS_WS}*-?%\}}"));
    let close = close_re.find_iter(source).last()?;
    let open = open_re.find_iter(&source[..close.start()]).last()?;
    crate::procs::kit_writes_liquid::parse_theme_json(&source[open.end()..close.start()]).filter(|v| v.is_object() || v.is_array())
}

/// `isLocal(url)`.
fn is_local(url: &str) -> bool {
    static L: OnceLock<Regex> = OnceLock::new();
    re(&L, || r"(?i-u)^https?://(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|\[?::1)".into()).is_match(url)
}

fn without_query(url: &str) -> &str {
    url.split('?').next().unwrap_or(url)
}

/// `checkMedia`: (brokenMedia, mediaElsewhere).
async fn check_media(ctx: &Ctx<'_>, theme: &uuid::Uuid, theme_id: &str, urls: &HashSet<String>) -> R<(Vec<String>, Vec<String>)> {
    let rows = query_c(ctx, r#"select "path" from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."path" like 'assets/%')"#, &[theme]).await?;
    let assets: HashSet<String> = rows.iter().map(|r| format!("{THEME_ASSETS_PATH}{theme_id}/{}", &r.get::<_, String>(0)["assets/".len()..])).collect();
    let mut broken: Vec<String> = Vec::new();
    let mut web: Vec<String> = Vec::new();
    for url in urls {
        if url.starts_with(THEME_ASSETS_PATH) {
            if !assets.contains(without_query(url)) {
                broken.push(url.clone());
            }
        } else if is_local(url) || url.starts_with("/uploads/") {
            broken.push(url.clone());
        } else if url.get(..5).is_some_and(|p| p.eq_ignore_ascii_case("http:")) || url.get(..6).is_some_and(|p| p.eq_ignore_ascii_case("https:")) {
            web.push(url.clone());
        }
    }
    let mut have: HashSet<String> = HashSet::new();
    if !web.is_empty() {
        let wanted: Vec<String> = web.iter().flat_map(|u| [u.clone(), without_query(u).to_string()]).collect();
        let wanted = sorted(&wanted);
        for r in query_c(ctx, r#"select "url" from "media" where "media"."url" = any($1)"#, &[&wanted]).await? {
            have.insert(r.get(0));
        }
    }
    let elsewhere: Vec<String> = web.iter().filter(|u| !have.contains(*u) && !have.contains(without_query(u))).cloned().collect();
    Ok((sorted(&broken), sorted(&elsewhere)))
}

/// `missingHandles`'s `have`: the handles of `list` the table lacks, sorted.
async fn missing(ctx: &Ctx<'_>, table: &str, list: &HashSet<String>) -> R<Vec<String>> {
    if list.is_empty() {
        return Ok(vec![]);
    }
    let wanted: Vec<String> = list.iter().cloned().collect();
    // rust-api-ok: one of four fixed table names; the handles a theme points at
    let rows = query_c(ctx, &format!(r#"select "handle" from "{table}" where "{table}"."handle" = any($1)"#), &[&wanted]).await?;
    let found: HashSet<String> = rows.iter().map(|r| r.get(0)).collect();
    Ok(sorted(list.iter().filter(|h| !found.contains(*h))))
}

/// `APP_CATALOGUE_DATA` (id, name), from leftovers9_catalogue.json (catalogue.generated.ts).
fn catalogue() -> &'static [(String, String)] {
    static C: OnceLock<Vec<(String, String)>> = OnceLock::new();
    C.get_or_init(|| {
        let v: Value = serde_json::from_str(include_str!("leftovers9_catalogue.json")).expect("catalogue json");
        v.as_array().map(|a| a.iter().map(|x| (x["id"].as_str().unwrap_or("").to_string(), x["name"].as_str().unwrap_or("").to_string())).collect()).unwrap_or_default()
    })
}

/// `themes.checkNeeds`.
pub(super) async fn theme_needs(ctx: &Ctx<'_>, theme_id: &str) -> R<V> {
    let tid: uuid::Uuid = theme_id.parse().map_err(|_| back("theme id"))?;
    // getTheme: parseTheme + carryEmi.
    let Some(row) = query_opt_c(ctx, r#"select "settings" from "theme" where "theme"."id" = $1"#, &[&tid]).await? else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Theme not found")));
    };
    let raw_settings: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let parsed = crate::procs::kit_batch6::parse_theme(&raw_settings)?;
    let settings = crate::procs::kit_batch6::carry_emi(ctx, &tid, parsed).await?;
    let rows = query_c(
        ctx,
        r#"select "template", "suffix", "sections", "draft" from "theme_template" where "theme_template"."theme_id" = $1 order by "theme_template"."template", "theme_template"."suffix""#,
        &[&tid],
    )
    .await?;
    let code = query_c(ctx, r#"select "path", "body" from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."path" like 'sections/%.liquid')"#, &[&tid]).await?;
    let mut schemas: HashMap<String, Option<Value>> = HashMap::new();
    for f in &code {
        let path: String = f.get(0);
        let Some(body) = f.get::<_, Option<String>>(1) else { return Err(back("section file without a body")) };
        let name = path.get("sections/".len()..path.len().saturating_sub(".liquid".len())).unwrap_or("").to_string();
        schemas.insert(name, extract_schema(&body));
    }
    let mut uses = Found::default();
    let mut templates: Vec<Value> = Vec::new();
    for r in &rows {
        for i in [2usize, 3] {
            let raw: Option<Value> = r.get(i);
            if let Some(raw) = raw {
                if template_sections(&raw).is_some() {
                    templates.push(raw);
                }
            }
        }
    }
    // `assertTemplateBindings`: connected settings and loops are checked against the source
    // catalogue in TS.
    for t in &templates {
        let text = serde_json::to_string(t).unwrap_or_default();
        if text.contains("\"$source\"") || text.contains("\"$loop\"") {
            return Err(back("template with connected settings or loops (assertTemplateBindings stays in TS)"));
        }
    }
    for t in &templates {
        let sections = template_sections(t).unwrap_or_default();
        from_template(&sections, &schemas, &mut uses)?;
    }
    if let Some(brand) = settings.get("brand") {
        walk(brand, &mut uses, false, "", "");
    }
    if let Some(Value::Object(embeds)) = settings.get("appEmbeds") {
        for (ty, embed) in embeds {
            let app = ty.split('/').next().unwrap_or("");
            let on = match embed.get("enabled") {
                None | Some(Value::Null) | Some(Value::Bool(false)) => false,
                Some(Value::String(s)) => !s.is_empty(),
                Some(Value::Number(n)) => n.as_f64() != Some(0.0),
                Some(_) => true,
            };
            if on && !app.is_empty() {
                uses.apps.insert(app.to_string());
            }
        }
    }
    // `themeImportFor`: an imported theme's own settings and settings_schema.json.
    if let Some(rec) = query_opt_c(ctx, r#"select "settings" from "theme_import" where "theme_import"."theme_id" = $1"#, &[&tid]).await? {
        let rs: Value = match rec.get::<_, Option<Value>>(0) {
            None | Some(Value::Null) => Value::Object(serde_json::Map::new()),
            Some(v) => v,
        };
        walk(&rs, &mut uses, false, "", "");
        let file = query_opt_c(ctx, r#"select "body" from "theme_file" where ("theme_file"."theme_id" = $1 and "theme_file"."path" = 'config/settings_schema.json')"#, &[&tid]).await?;
        let body = file.and_then(|f| f.get::<_, Option<String>>(0)).unwrap_or_else(|| "[]".into());
        if let Some(Value::Array(groups)) = crate::procs::kit_writes_liquid::parse_theme_json(&body) {
            for g in &groups {
                if g.is_null() {
                    return Err(back("null group in settings_schema.json (TS throws)"));
                }
                let list = match g.get("settings") {
                    None | Some(Value::Null) => &[][..],
                    Some(Value::Array(a)) => a.as_slice(),
                    Some(_) => return Err(back("settings_schema.json group settings that are not a list")),
                };
                from_schema(list, &rs, &mut uses)?;
            }
        }
    }
    let page_have: HashSet<String> = if uses.pages.is_empty() {
        HashSet::new()
    } else {
        let wanted: Vec<String> = uses.pages.iter().cloned().collect();
        query_c(ctx, r#"select "handle" from "page" where "page"."handle" = any($1)"#, &[&wanted]).await?.iter().map(|r| r.get(0)).collect()
    };
    // `templateAssignments`: whether any resource of the kind uses the alternate.
    let mut unused: Vec<String> = Vec::new();
    let mut assigned: HashMap<&str, HashSet<String>> = HashMap::new();
    for r in &rows {
        let template: String = r.get(0);
        let suffix: String = r.get(1);
        let Some(kind) = ALTERNATE_KINDS.iter().find(|k| **k == template) else { continue };
        if suffix.is_empty() {
            continue;
        }
        if !assigned.contains_key(kind) {
            // rust-api-ok: one of five fixed table names; grouped by suffix (a few rows)
            let used = query_c(ctx, &format!(r#"select "template_suffix" from "{kind}" where "{kind}"."template_suffix" is not null group by "{kind}"."template_suffix""#), &[]).await?;
            assigned.insert(kind, used.iter().filter_map(|r| r.get::<_, Option<String>>(0)).filter(|s| !s.is_empty()).collect());
        }
        if !assigned[kind].contains(&suffix) {
            unused.push(format!("{template}.{suffix}"));
        }
    }
    let row = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let installed: HashSet<String> = crate::procs::dashboard::apps_installed(row.and_then(|r| r.get::<_, Option<Value>>(0)).as_ref()).into_iter().collect();
    let apps: Vec<String> = catalogue().iter().filter(|(id, _)| uses.apps.contains(id) && !installed.contains(id)).map(|(_, n)| n.clone()).collect();
    let collections: HashSet<String> = uses.collections.iter().filter(|h| *h != "all").cloned().collect();
    let (broken, elsewhere) = check_media(ctx, &tid, theme_id, &uses.media).await?;
    Ok(V::obj()
        .set("menus", strs(missing(ctx, "navigation_menu", &uses.menus).await?))
        .set("collections", strs(missing(ctx, "collection", &collections).await?))
        .set("products", strs(missing(ctx, "product", &uses.products).await?))
        .set("blogs", strs(missing(ctx, "blog", &uses.blogs).await?))
        .set("pages", strs(sorted(uses.pages.iter().filter(|h| !page_have.contains(*h)))))
        .set("unusedTemplates", strs(unused))
        .set("apps", strs(sorted(&apps)))
        .set("sources", V::A(vec![]))
        .set("brokenMedia", strs(broken))
        .set("mediaElsewhere", strs(elsewhere))
        .build())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn schema_is_the_last_block() {
        let src = "{% comment %}{% schema %}{% endcomment %}<div></div>{%- schema -%}\n{ \"name\": \"A\", // note\n \"settings\": [{\"type\":\"product\",\"id\":\"p\"},], }\n{% endschema %}";
        let s = extract_schema(src).unwrap();
        assert_eq!(s["name"], "A");
        assert_eq!(s["settings"][0]["id"], "p");
        assert_eq!(extract_schema("no schema"), None);
        assert_eq!(extract_schema("{% schema %}not json{% endschema %}"), None);
    }

    #[test]
    fn walk_finds_links_media_apps_and_picks() {
        let mut f = Found::default();
        let v = json!({
            "type": "reviews/FloatingTab",
            "props": { "id": "x", "html": "<a href=\"/collections/Mice\">x</a> see /pages/faq and https://cdn.x/a/b.PNG?w=1 /uploads/c.jpg", "productHandle": "g-pro, bad handle!", "items": [{ "handle": "pad-1" }], "brands": [{ "handle": "logi" }] }
        });
        walk(&v, &mut f, true, "", "");
        assert!(f.collections.contains("Mice"));
        assert!(f.pages.contains("faq"));
        assert!(f.apps.contains("reviews"));
        assert!(f.products.contains("g-pro") && !f.products.contains("bad handle!"));
        assert!(f.products.contains("pad-1"));
        assert!(f.collections.contains("logi"));
        assert!(f.media.contains("https://cdn.x/a/b.PNG?w=1") && f.media.contains("/uploads/c.jpg"));
        // Hidden sections are left alone; an imported theme's text picks nothing by name.
        let mut g = Found::default();
        walk(&json!({ "type": "Hero", "props": { "_hidden": true, "x": "/products/a" } }), &mut g, true, "", "");
        assert!(g.products.is_empty());
        walk(&json!({ "productHandle": "abc" }), &mut g, false, "", "");
        assert!(g.products.is_empty());
    }

    #[test]
    fn liquid_sections_use_their_schema() {
        let mut schemas = HashMap::new();
        schemas.insert(
            "featured".to_string(),
            Some(json!({ "settings": [{ "type": "collection", "id": "id" }, { "type": "header", "content": "x" }], "blocks": [{ "type": "item", "settings": [{ "type": "product", "id": "p" }] }] })),
        );
        let data = json!({ "content": [
            { "type": "LiquidSection", "props": { "id": "1", "sectionType": "featured", "setting_id": "shoes", "blocks": [{ "type": "item", "settings": { "p": "boot" } }, { "type": "item", "disabled": true, "settings": { "p": "sock" } }] } },
            { "type": "LiquidSection", "props": { "id": "2", "sectionType": "featured", "_hidden": true, "setting_id": "hats" } },
            { "type": "Bad" }
        ]});
        let sections = template_sections(&data).unwrap();
        assert_eq!(sections.len(), 2);
        let mut f = Found::default();
        from_template(&sections, &schemas, &mut f).ok().unwrap();
        assert_eq!(sorted(&f.collections), vec!["shoes"]);
        assert_eq!(sorted(&f.products), vec!["boot"]);
        // A schema whose settings are not a list hands back.
        schemas.insert("featured".into(), Some(json!({ "settings": { "a": 1 } })));
        assert!(from_template(&sections, &schemas, &mut Found::default()).is_err());
    }

    #[test]
    fn sorting_and_locals() {
        assert_eq!(sorted(&["b".to_string(), "a".into(), "b".into(), "B".into()]), vec!["B", "a", "b"]);
        assert!(is_local("http://localhost:3000/x.png") && is_local("https://172.20.1.1/x.png") && !is_local("https://172.40.1.1/x.png"));
        assert_eq!(without_query("https://a/b.png?x=1?y"), "https://a/b.png");
    }
}
