//! The two copies of the bench theme and their settings.
//!
//! - Liquid (`themes/liquid`): Shopify layout, as an imported theme looks. Each section has its
//!   HTML, then `{% stylesheet %}` and `{% schema %}` JSON; snippets live in `snippets/`.
//! - MiniJinja (`themes/jinja`): our own one-file layout. Front matter at the top lists the
//!   settings in short form, then the HTML, then an optional `<style>`.
//!
//! Both are read into the same `SectionSchema`, and `check_same_settings` makes sure the two
//! copies offer the same settings with the same defaults, so the editor is the same for both.

use serde::Serialize;
use serde_json::{json, Map, Value as Json};

pub const SECTION_TYPES: &[&str] = &["header", "hero", "product-grid", "collection-list", "rich-text", "footer"];

const LIQUID_SECTIONS: &[(&str, &str)] = &[
    ("header", include_str!("../themes/liquid/sections/header.liquid")),
    ("hero", include_str!("../themes/liquid/sections/hero.liquid")),
    ("product-grid", include_str!("../themes/liquid/sections/product-grid.liquid")),
    ("collection-list", include_str!("../themes/liquid/sections/collection-list.liquid")),
    ("rich-text", include_str!("../themes/liquid/sections/rich-text.liquid")),
    ("footer", include_str!("../themes/liquid/sections/footer.liquid")),
];
const LIQUID_SNIPPETS: &[(&str, &str)] = &[("product-card", include_str!("../themes/liquid/snippets/product-card.liquid"))];

const JINJA_SECTIONS: &[(&str, &str)] = &[
    ("header", include_str!("../themes/jinja/sections/header.section")),
    ("hero", include_str!("../themes/jinja/sections/hero.section")),
    ("product-grid", include_str!("../themes/jinja/sections/product-grid.section")),
    ("collection-list", include_str!("../themes/jinja/sections/collection-list.section")),
    ("rich-text", include_str!("../themes/jinja/sections/rich-text.section")),
    ("footer", include_str!("../themes/jinja/sections/footer.section")),
];
const JINJA_SNIPPETS: &[(&str, &str)] = &[("product-card", include_str!("../themes/jinja/snippets/product-card.snippet"))];

const PAGE: &str = include_str!("../themes/page.json");
const LOCALE: &str = include_str!("../themes/locale.json");
pub const FIXTURE: &str = include_str!("../data/fixture.json");

/// What the editor shows for one setting. `kind`: text, textarea, link, image, color, number,
/// checkbox, select.
#[derive(Serialize, Clone, Debug)]
pub struct Setting {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub default: Json,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<String>,
    pub min: Option<f64>,
    pub max: Option<f64>,
}

#[derive(Serialize, Clone, Debug)]
pub struct BlockType {
    pub kind: String,
    pub name: String,
    /// (id, kind) of each block field.
    pub fields: Vec<(String, String)>,
}

#[derive(Serialize, Clone, Debug)]
pub struct SectionSchema {
    pub name: String,
    pub settings: Vec<Setting>,
    pub block_types: Vec<BlockType>,
    /// Blocks a new section starts with: (type, settings).
    pub presets: Vec<(String, Map<String, Json>)>,
}

/// One section file after the host pulled its parts apart.
#[derive(Clone, Debug)]
pub struct SectionFile {
    pub kind: String,
    /// The file as written (shown in the editor's "code" box).
    pub source: String,
    /// What the engine parses: the HTML part only.
    pub body: String,
    pub css: String,
    pub schema: SectionSchema,
}

pub struct ThemeCopy {
    pub sections: Vec<SectionFile>,
    /// name → template source as the engine reads it.
    pub snippets: Vec<(String, String)>,
}

impl ThemeCopy {
    pub fn section(&self, kind: &str) -> Option<&SectionFile> {
        self.sections.iter().find(|s| s.kind == kind)
    }
    pub fn css(&self) -> String {
        self.sections.iter().map(|s| s.css.as_str()).collect::<Vec<_>>().join("\n")
    }
}

pub struct Theme {
    pub liquid: ThemeCopy,
    pub jinja: ThemeCopy,
    pub locale: Json,
    pub data: Json,
    pub page_order: Vec<(String, String)>,
}

fn lf(s: &str) -> String {
    s.replace("\r\n", "\n")
}

impl Theme {
    pub fn load() -> Result<Theme, String> {
        let liquid = ThemeCopy {
            sections: LIQUID_SECTIONS.iter().map(|(k, s)| liquid_section(k, &lf(s))).collect::<Result<_, _>>()?,
            // Snippets: as the file is, minus the editor's final new line.
            snippets: LIQUID_SNIPPETS.iter().map(|(k, s)| (k.to_string(), lf(s).trim_end().to_string())).collect(),
        };
        let jinja = ThemeCopy {
            sections: JINJA_SECTIONS.iter().map(|(k, s)| jinja_section(k, &lf(s))).collect::<Result<_, _>>()?,
            snippets: JINJA_SNIPPETS.iter().map(|(k, s)| (k.to_string(), lf(s))).collect(),
        };
        let page: Vec<Json> = serde_json::from_str(PAGE).map_err(|e| e.to_string())?;
        let page_order = page
            .iter()
            .map(|p| (p["id"].as_str().unwrap_or("").to_string(), p["type"].as_str().unwrap_or("").to_string()))
            .collect();
        let theme = Theme {
            liquid,
            jinja,
            locale: serde_json::from_str(LOCALE).map_err(|e| e.to_string())?,
            data: serde_json::from_str(FIXTURE).map_err(|e| e.to_string())?,
            page_order,
        };
        theme.check_same_settings()?;
        Ok(theme)
    }

    /// Both copies must offer the same settings (id, kind, default, options, range) and presets.
    pub fn check_same_settings(&self) -> Result<(), String> {
        for kind in SECTION_TYPES {
            let a = &self.liquid.section(kind).ok_or(format!("liquid: no {kind}"))?.schema;
            let b = &self.jinja.section(kind).ok_or(format!("jinja: no {kind}"))?.schema;
            let key = |s: &SectionSchema| {
                let settings: Vec<_> = s
                    .settings
                    .iter()
                    .map(|x| (x.id.clone(), x.kind.clone(), x.default.clone(), x.options.clone(), x.min, x.max))
                    .collect();
                let blocks: Vec<_> = s.block_types.iter().map(|b| (b.kind.clone(), b.fields.clone())).collect();
                format!("{settings:?} {blocks:?} {:?}", s.presets)
            };
            if key(a) != key(b) {
                return Err(format!("section {kind}: Liquid and MiniJinja settings differ\n  liquid: {}\n  jinja:  {}", key(a), key(b)));
            }
        }
        Ok(())
    }

    /// The default page: each section in `page.json` with its schema defaults and preset blocks.
    pub fn default_page(&self) -> Json {
        let sections: Vec<Json> = self
            .page_order
            .iter()
            .map(|(id, kind)| {
                let schema = &self.liquid.section(kind).expect("section in page.json").schema;
                let settings: Map<String, Json> = schema.settings.iter().map(|s| (s.id.clone(), s.default.clone())).collect();
                let blocks: Vec<Json> = schema
                    .presets
                    .iter()
                    .enumerate()
                    .map(|(i, (t, s))| json!({ "id": format!("{id}-b{}", i + 1), "type": t, "settings": s }))
                    .collect();
                json!({ "id": id, "type": kind, "hidden": false, "settings": settings, "blocks": blocks })
            })
            .collect();
        Json::Array(sections)
    }
}

/// `"show_view_all"` → `"Show view all"`.
fn humanise(id: &str) -> String {
    let s = id.replace('_', " ");
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => s,
    }
}

/// Cuts `{% tag %}...{% endtag %}` out of a Liquid file, returning the inside.
fn take_tag(src: &mut String, tag: &str) -> Option<String> {
    let open = format!("{{% {tag} %}}");
    let close = format!("{{% end{tag} %}}");
    let a = src.find(&open)?;
    let b = src[a..].find(&close)? + a;
    let inner = src[a + open.len()..b].to_string();
    src.replace_range(a..b + close.len(), "");
    Some(inner)
}

fn liquid_section(kind: &str, source: &str) -> Result<SectionFile, String> {
    let mut rest = source.to_string();
    let schema_src = take_tag(&mut rest, "schema").ok_or(format!("{kind}.liquid: no schema"))?;
    let css = take_tag(&mut rest, "stylesheet").unwrap_or_default().trim().to_string();
    let schema: Json = serde_json::from_str(&schema_src).map_err(|e| format!("{kind}.liquid schema: {e}"))?;
    let setting = |s: &Json| -> Setting {
        let t = s["type"].as_str().unwrap_or("text");
        let kind = match t {
            "image_picker" => "image",
            "url" => "link",
            "range" => "number",
            other => other,
        };
        let options = s["options"]
            .as_array()
            .map(|o| o.iter().map(|x| x["value"].as_str().unwrap_or("").to_string()).collect())
            .unwrap_or_default();
        Setting {
            id: s["id"].as_str().unwrap_or("").to_string(),
            kind: kind.to_string(),
            label: s["label"].as_str().unwrap_or("").to_string(),
            default: s.get("default").cloned().unwrap_or(Json::Null),
            options,
            min: s["min"].as_f64(),
            max: s["max"].as_f64(),
        }
    };
    let settings = schema["settings"].as_array().map(|a| a.iter().map(setting).collect()).unwrap_or_default();
    let block_types = schema["blocks"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|b| BlockType {
                    kind: b["type"].as_str().unwrap_or("").to_string(),
                    name: b["name"].as_str().unwrap_or("").to_string(),
                    fields: b["settings"]
                        .as_array()
                        .map(|f| f.iter().map(|x| { let s = setting(x); (s.id, s.kind) }).collect())
                        .unwrap_or_default(),
                })
                .collect()
        })
        .unwrap_or_default();
    let presets = schema["presets"][0]["blocks"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|b| (b["type"].as_str().unwrap_or("").to_string(), b["settings"].as_object().cloned().unwrap_or_default()))
                .collect()
        })
        .unwrap_or_default();
    Ok(SectionFile {
        kind: kind.to_string(),
        source: source.to_string(),
        body: rest.trim_end().to_string(),
        css,
        schema: SectionSchema { name: schema["name"].as_str().unwrap_or(kind).to_string(), settings, block_types, presets },
    })
}

/// Splits `a, "b, c", d` on commas outside quotes.
fn split_top(s: &str, sep: char) -> Vec<String> {
    let (mut out, mut cur, mut q, mut esc) = (Vec::new(), String::new(), false, false);
    for c in s.chars() {
        if esc {
            cur.push(c);
            esc = false;
            continue;
        }
        match c {
            '\\' if q => {
                cur.push(c);
                esc = true;
            }
            '"' => {
                q = !q;
                cur.push(c);
            }
            c if c == sep && !q => out.push(std::mem::take(&mut cur)),
            c => cur.push(c),
        }
    }
    if !cur.trim().is_empty() {
        out.push(cur);
    }
    out.into_iter().map(|x| x.trim().to_string()).collect()
}

/// `text = "x"  # Label` → (`text = "x"`, Some("Label")): a `#` after two spaces, outside quotes.
fn split_label(s: &str) -> (String, Option<String>) {
    let mut q = false;
    let b = s.as_bytes();
    for i in 0..b.len() {
        match b[i] {
            b'"' if i == 0 || b[i - 1] != b'\\' => q = !q,
            b'#' if !q && i >= 2 && &s[i - 2..i] == "  " => {
                return (s[..i].trim().to_string(), Some(s[i + 1..].trim().to_string()));
            }
            _ => {}
        }
    }
    (s.trim().to_string(), None)
}

/// A front-matter value: `"json string"`, `true`/`false`, a number, or a bare word.
fn fm_value(s: &str) -> Result<Json, String> {
    let s = s.trim();
    if s.starts_with('"') {
        return serde_json::from_str::<String>(s).map(Json::String).map_err(|e| format!("bad string {s}: {e}"));
    }
    Ok(match s {
        "true" => Json::Bool(true),
        "false" => Json::Bool(false),
        _ => match s.parse::<i64>() {
            Ok(n) => Json::from(n),
            Err(_) => Json::String(s.to_string()),
        },
    })
}

/// `select(a, b)`, `number(1..12)`, `text` → (kind, options, min, max).
fn fm_kind(s: &str) -> (String, Vec<String>, Option<f64>, Option<f64>) {
    let s = s.trim();
    let Some(open) = s.find('(') else { return (s.to_string(), vec![], None, None) };
    let kind = s[..open].trim().to_string();
    let inner = s[open + 1..].trim_end_matches(')');
    if kind == "number" {
        let (a, b) = inner.split_once("..").unwrap_or((inner, ""));
        return (kind, vec![], a.trim().parse().ok(), b.trim().parse().ok());
    }
    (kind, inner.split(',').map(|x| x.trim().to_string()).collect(), None, None)
}

/// Our one-file section: `---` front matter, HTML, optional `<style>`.
///
/// ```text
/// name: Hero banner
/// settings:
///   heading: text = "Glass pads"        # label (optional; else from the name)
///   height: select(small, large) = large
///   limit: number(1..12) = 12
/// blocks:
///   link: label: text, url: link  # Menu link
/// presets:
///   - link: label = "Mice", url = "/collections/mice"
/// ```
fn jinja_section(kind: &str, source: &str) -> Result<SectionFile, String> {
    let rest = source.strip_prefix("---\n").ok_or(format!("{kind}.section: no front matter"))?;
    let end = rest.find("\n---\n").ok_or(format!("{kind}.section: front matter not closed"))?;
    let (front, mut body) = (&rest[..end], rest[end + 5..].to_string());
    let mut css = String::new();
    if let (Some(a), Some(b)) = (body.find("<style>"), body.find("</style>")) {
        css = body[a + 7..b].trim().to_string();
        body.replace_range(a..b + 8, "");
    }
    let mut name = kind.to_string();
    let (mut settings, mut block_types, mut presets) = (Vec::new(), Vec::new(), Vec::new());
    let mut part = "";
    for line in front.lines() {
        if line.trim().is_empty() {
            continue;
        }
        if !line.starts_with(' ') {
            let (k, v) = line.split_once(':').ok_or(format!("{kind}.section: bad line {line}"))?;
            part = match k.trim() {
                "name" => {
                    name = v.trim().to_string();
                    ""
                }
                "settings" => "settings",
                "blocks" => "blocks",
                "presets" => "presets",
                other => return Err(format!("{kind}.section: unknown key {other}")),
            };
            continue;
        }
        let line = line.trim();
        match part {
            "settings" => {
                let (id, rest) = line.split_once(':').ok_or(format!("{kind}.section: bad setting {line}"))?;
                let (rest, label) = split_label(rest);
                let (k, default) = match rest.split_once('=') {
                    Some((k, d)) => (k, fm_value(d)?),
                    None => (rest.as_str(), Json::Null),
                };
                let (k, options, min, max) = fm_kind(k);
                settings.push(Setting {
                    id: id.trim().to_string(),
                    label: label.unwrap_or_else(|| humanise(id.trim())),
                    kind: k,
                    default,
                    options,
                    min,
                    max,
                });
            }
            "blocks" => {
                let (rest, label) = split_label(line);
                let (t, fields) = rest.split_once(':').ok_or(format!("{kind}.section: bad block {line}"))?;
                let fields = split_top(fields, ',')
                    .iter()
                    .filter_map(|f| f.split_once(':').map(|(a, b)| (a.trim().to_string(), b.trim().to_string())))
                    .collect();
                block_types.push(BlockType { kind: t.trim().to_string(), name: label.unwrap_or_else(|| humanise(t.trim())), fields });
            }
            "presets" => {
                let line = line.trim_start_matches('-').trim();
                let (t, vals) = line.split_once(':').ok_or(format!("{kind}.section: bad preset {line}"))?;
                let mut m = Map::new();
                for kv in split_top(vals, ',') {
                    let (k, v) = kv.split_once('=').ok_or(format!("{kind}.section: bad preset value {kv}"))?;
                    m.insert(k.trim().to_string(), fm_value(v)?);
                }
                presets.push((t.trim().to_string(), m));
            }
            _ => return Err(format!("{kind}.section: indented line outside a list: {line}")),
        }
    }
    Ok(SectionFile {
        kind: kind.to_string(),
        source: source.to_string(),
        body: body.trim_end().to_string(),
        css,
        schema: SectionSchema { name, settings, block_types, presets },
    })
}

/// The wrapper the host puts around every section (the editor finds sections by this id).
pub fn wrap(id: &str, html: &str) -> String {
    format!("<div id=\"shopify-section-{id}\" class=\"shopify-section\">{html}</div>")
}

pub const BASE_CSS: &str = "*{box-sizing:border-box}body{margin:0;font-family:ui-sans-serif,system-ui,sans-serif;color:#18181b;background:#fff}h2{font-size:1.5rem;margin:0 0 0.5rem}";

pub fn document(css: &str, body: &str) -> String {
    format!("<!doctype html><html><head><meta charset=\"utf-8\"><style>{BASE_CSS}\n{css}</style></head><body>\n{body}\n</body></html>")
}

/// Visible sections of a page JSON, in order.
pub fn visible(page: &Json) -> impl Iterator<Item = &Json> {
    page.as_array().into_iter().flatten().filter(|s| !s["hidden"].as_bool().unwrap_or(false))
}
