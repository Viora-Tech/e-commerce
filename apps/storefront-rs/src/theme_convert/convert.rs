//! Converts every section and snippet of a theme bundle and decides which sections can even be
//! tried: a section needs every part it includes (directly or through other parts) converted, and
//! no part may read a variable it would see in MiniJinja but not in Liquid (`render` gives a
//! snippet only the globals and what is passed; `include` in MiniJinja sees the caller's names).

use super::body::{convert, Converted, FileCx, FileKind, Include};
use super::schema::{front_matter, parse_problems, setting_infos};
use crate::liquid::theme::bundle::{normalize_liquid, ThemeBundle};
use crate::liquid::theme::schema::without_schema;
use crate::liquid::value::Value as LValue;
use serde_json::Value as Json;
use std::collections::{BTreeMap, BTreeSet, HashSet};

/// A Liquid value as JSON (schemas are plain data).
pub fn to_json(v: &LValue) -> Json {
    match v {
        LValue::Null | LValue::Undefined | LValue::Lit(_) | LValue::Drop(_) => Json::Null,
        LValue::Bool(b) => Json::Bool(*b),
        LValue::Num(n) => serde_json::Number::from_f64(*n).map(Json::Number).unwrap_or(Json::Null),
        LValue::Str(s) => Json::String(s.to_string()),
        LValue::Array(a) => Json::Array(a.iter().map(to_json).collect()),
        LValue::Object(o) => Json::Object(o.iter().map(|(k, v)| (k.to_string(), to_json(v))).collect()),
    }
}

pub struct FileOut {
    #[allow(dead_code)]
    pub name: String,
    pub conv: Converted,
    /// The file as written (`.section`: front matter + body; `.part`: body).
    pub text: String,
    pub front_matter_problems: Vec<String>,
    pub schema: Json,
}

pub struct ThemeConversion {
    pub sections: BTreeMap<String, FileOut>,
    pub parts: BTreeMap<String, FileOut>,
    /// Section → why it cannot be tried (own reasons, then parts'); empty = try it.
    pub blocked: BTreeMap<String, Vec<String>>,
    /// Section → every part it uses.
    pub uses: BTreeMap<String, BTreeSet<String>>,
}

fn raw(bundle: &ThemeBundle, path: &str) -> Option<String> {
    bundle.text_file(path).map(|t| t.strip_prefix('\u{FEFF}').unwrap_or(&t).to_string())
}

/// Names every page has (`page_globals` + `resource_globals`): a snippet sees these under
/// `render` too, so where the caller has a variable of that name the snippet gets
/// `name=globals.name` (the page's value) instead of `undefined`.
pub const GLOBALS: [&str; 34] = [
    "shop", "settings", "cart", "customer", "request", "routes", "linklists", "localization", "template", "product", "collection", "page",
    "blog", "article", "blogs", "collections", "pages", "all_products", "images", "search", "current_tags", "current_page", "canonical_url",
    "page_title", "page_description", "content_for_header", "content_for_layout", "powered_by_link", "handle", "recommendations",
    "predictive_search", "closest", "metaobjects", "scripts",
];

type Hide = BTreeMap<String, BTreeMap<String, BTreeSet<String>>>;

fn convert_parts(bundle: &ThemeBundle, has_filter: &dyn Fn(&str) -> bool, hide: &Hide, only: Option<&BTreeMap<String, FileOut>>) -> BTreeMap<String, FileOut> {
    let mut parts = BTreeMap::new();
    let mut snippet_names: Vec<&String> = bundle.snippets.keys().collect();
    snippet_names.sort();
    for name in snippet_names {
        let key = format!("part:{name}");
        if let Some(prev) = only {
            if !hide.contains_key(&key) {
                continue;
            }
            let _ = prev;
        }
        let Some(src) = raw(bundle, &format!("snippets/{name}.liquid")) else { continue };
        let source = normalize_liquid(&src);
        let cx = FileCx {
            kind: FileKind::Part,
            settings: Default::default(),
            block_settings: HashSet::new(),
            has_filter,
            locale: &bundle.locale,
            hide: hide.get(&key).cloned().unwrap_or_default(),
        };
        let conv = convert(&source, &cx);
        let text = conv.body.clone();
        parts.insert(name.clone(), FileOut { name: name.clone(), conv, text, front_matter_problems: vec![], schema: Json::Null });
    }
    parts
}

fn convert_section(bundle: &ThemeBundle, name: &str, has_filter: &dyn Fn(&str) -> bool, hide: &Hide) -> Option<FileOut> {
    let src = raw(bundle, &format!("sections/{name}.liquid"))?;
    let schema = bundle.sections[name].schema.as_ref().map(to_json).unwrap_or(Json::Null);
    let (settings, block_settings) = setting_infos(&schema);
    let source = without_schema(&normalize_liquid(&src));
    let cx = FileCx {
        kind: FileKind::Section,
        settings,
        block_settings,
        has_filter,
        locale: &bundle.locale,
        hide: hide.get(&format!("section:{name}")).cloned().unwrap_or_default(),
    };
    let conv = convert(&source, &cx);
    let fm = front_matter(&schema, &bundle.schema_locale);
    let problems = parse_problems(&fm);
    let text = format!("---\n{fm}\n---\n{}", conv.body);
    Some(FileOut { name: name.to_string(), conv, text, front_matter_problems: problems, schema })
}

pub fn convert_theme(bundle: &std::sync::Arc<ThemeBundle>) -> ThemeConversion {
    let entry = crate::liquid::theme::bundle::engine_for(bundle);
    let has_filter = |n: &str| entry.engine.filter(n).is_some();
    let empty = Hide::new();
    let mut parts = convert_parts(bundle, &has_filter, &empty, None);
    let mut section_names: Vec<String> = bundle.sections.keys().cloned().collect();
    section_names.sort();
    let mut sections: BTreeMap<String, FileOut> = section_names.iter().filter_map(|n| convert_section(bundle, n, &has_filter, &empty).map(|f| (n.clone(), f))).collect();
    // Round two: snippets that read a name their caller has but does not pass get it as
    // `undefined` at that `render` (what Liquid's `render` shows them).
    let mut hide = Hide::new();
    for (name, s) in &sections {
        let visible = section_visible(s);
        collect_hide(&parts, &format!("section:{name}"), &s.conv.includes, &visible, &mut hide, 0);
    }
    if !hide.is_empty() {
        for (k, f) in convert_parts(bundle, &has_filter, &hide, Some(&parts)) {
            parts.insert(k, f);
        }
        for name in &section_names {
            if hide.contains_key(&format!("section:{name}")) {
                if let Some(f) = convert_section(bundle, name, &has_filter, &hide) {
                    sections.insert(name.clone(), f);
                }
            }
        }
    }
    let mut blocked = BTreeMap::new();
    let mut uses = BTreeMap::new();
    for (name, s) in &sections {
        let mut why: BTreeSet<String> = s.conv.reasons.iter().cloned().collect();
        for odd in ["size", "first", "last"] {
            if s.conv.free.contains(odd) {
                why.insert(format!("reads-scope-property:{odd}"));
            }
        }
        let mut used = BTreeSet::new();
        let settings: BTreeSet<String> = setting_infos(&s.schema).0.into_keys().collect();
        walk(&parts, &s.conv.includes, &section_visible(s), &settings, &mut used, &mut why, 0);
        blocked.insert(name.clone(), why.into_iter().collect());
        uses.insert(name.clone(), used);
    }
    ThemeConversion { sections, parts, blocked, uses }
}

fn section_visible(s: &FileOut) -> BTreeSet<String> {
    let mut visible: BTreeSet<String> = s.conv.locals.clone();
    visible.extend(setting_infos(&s.schema).0.into_keys());
    visible.insert("section".into());
    visible.insert("blocks".into());
    visible
}

fn collect_hide(parts: &BTreeMap<String, FileOut>, caller: &str, includes: &[Include], visible: &BTreeSet<String>, hide: &mut Hide, depth: usize) {
    if depth > 12 {
        return;
    }
    for inc in includes {
        let Some(p) = parts.get(&inc.name) else { continue };
        if !inc.shares {
            for f in &p.conv.free {
                // A bare `size` with no `size` argument reads the page globals' count in Liquid.
                if (visible.contains(f) || f == "size") && !inc.params.contains(f) {
                    hide.entry(caller.to_string()).or_default().entry(inc.name.clone()).or_default().insert(f.clone());
                }
            }
        }
        let mut inner = visible.clone();
        inner.extend(inc.params.iter().cloned());
        inner.extend(p.conv.locals.iter().cloned());
        collect_hide(parts, &format!("part:{}", inc.name), &p.conv.includes, &inner, hide, depth + 1);
    }
}

fn walk(
    parts: &BTreeMap<String, FileOut>,
    includes: &[Include],
    visible: &BTreeSet<String>,
    settings: &BTreeSet<String>,
    used: &mut BTreeSet<String>,
    why: &mut BTreeSet<String>,
    depth: usize,
) {
    if depth > 12 {
        why.insert("parts-too-deep".into());
        return;
    }
    for inc in includes {
        let Some(p) = parts.get(&inc.name) else {
            why.insert(format!("part-missing:{}", inc.name));
            continue;
        };
        used.insert(inc.name.clone());
        // LiquidJS reads a bare `size` / `first` / `last` from the scope object itself (the
        // number of variables...), which no readable template can say.
        for odd in ["size", "first", "last"] {
            // `render` passes `size` (the globals' count, `shopify_globals_size()`).
            if odd == "size" && !inc.shares {
                continue;
            }
            if p.conv.free.contains(odd) && !inc.params.contains(odd) {
                why.insert(format!("part-reads-scope-property:{}:{odd}", inc.name));
            }
        }
        for r in &p.conv.reasons {
            why.insert(format!("part:{}:{r}", inc.name));
        }
        if inc.shares {
            // Liquid `include` shares the caller's variables both ways.
            if !p.conv.locals.is_empty() {
                why.insert(format!("include-sets-variables:{}", inc.name));
            }
            for f in &p.conv.free {
                if settings.contains(f) && !inc.params.contains(f) {
                    why.insert(format!("part-reads-caller-variable:{}:{f}", inc.name));
                }
            }
        } else {
            for f in &p.conv.free {
                if visible.contains(f) && !inc.params.contains(f) {
                    why.insert(format!("part-reads-caller-variable:{}:{f}", inc.name));
                }
            }
        }
        let mut inner = visible.clone();
        inner.extend(inc.params.iter().cloned());
        inner.extend(p.conv.locals.iter().cloned());
        walk(parts, &p.conv.includes, &inner, settings, used, why, depth + 1);
    }
}
