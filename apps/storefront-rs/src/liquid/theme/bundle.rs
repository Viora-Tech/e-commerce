//! An imported theme's files as the renderer needs them, and one engine (with its parsed
//! templates) per theme version. Port of `packages/core/src/theme-import/bundle.ts`:
//! `normalizeLiquid`, `nonceThemeScripts`, `buildThemeBundle`, `engineFor`, `parsed`.
//!
//! Snippets are what `{% render 'x' %}` / `{% include 'x' %}` read (`snippets/x.liquid`, exact
//! name, like LiquidJS's `templates` map with `extname: '.liquid'`); sections and theme blocks
//! are rendered by `theme::render` with their `{% schema %}` taken off.

use super::schema::{extract_schema, field, parse_theme_json, without_schema};
use crate::liquid::engine::{Engine, PartialSource, Template};
use crate::liquid::error::Result;
use crate::liquid::tags::shopify::SCRIPT_NONCE_TAG;
use crate::liquid::value::*;
use indexmap::IndexMap;
use regex::Regex;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

/// A section or theme block: its renderable source (schema removed) and its schema.
#[derive(Clone)]
pub struct ThemeFile {
    pub source: Arc<str>,
    pub schema: Option<Value>,
}

/// A theme's files as the renderer needs them (`ThemeBundle`); built once per theme version.
pub struct ThemeBundle {
    pub theme_id: String,
    /// Changes whenever the theme's files or settings change; part of every cache key.
    pub version: String,
    pub sections: HashMap<String, ThemeFile>,
    pub blocks: HashMap<String, ThemeFile>,
    pub snippets: HashMap<String, Arc<str>>,
    pub layout: Option<Arc<str>>,
    /// `locales/<default>.json`.
    pub locale: Value,
    /// `locales/<default>.schema.json`.
    pub schema_locale: Value,
    /// `config/settings_schema.json` (a list of setting groups).
    pub settings_schema: Value,
    /// Current theme settings (`settings_data.json`), as imported.
    pub settings: Value,
    /// `assets/<file>` → checksum, for versioned URLs.
    pub assets: HashMap<String, String>,
    text_files: IndexMap<String, Arc<str>>,
}

impl ThemeBundle {
    /// Text assets (`.css`, `.js`, `.svg`) for `inline_asset_content`.
    pub fn asset_text(&self, file: &str) -> Option<Arc<str>> {
        self.text_files.get(&format!("assets/{file}")).cloned()
    }
    /// Any text file of the theme by path (`templates/product.json`, `sections/header-group.json`).
    pub fn text_file(&self, path: &str) -> Option<Arc<str>> {
        self.text_files.get(path).cloned()
    }
    /// Every text file by path, in stored order (our one-file sections read theirs: `crate::jinja`).
    pub fn text_files(&self) -> impl Iterator<Item = (&str, &Arc<str>)> {
        self.text_files.iter().map(|(k, v)| (k.as_str(), v))
    }
    /// Whether any of the theme's Liquid calls `file_url` (`usesFileUrl`).
    pub fn uses_file_url(&self) -> bool {
        let has = |s: &str| s.contains("file_url") || s.contains("file_img_url");
        self.sections.values().any(|f| has(&f.source))
            || self.blocks.values().any(|f| has(&f.source))
            || self.snippets.values().any(|s| has(s))
            || self.layout.as_deref().is_some_and(has)
    }
}

/// What `buildThemeBundle` reads: text files by path (in stored order), asset checksums, settings.
pub struct ThemeBundleInput {
    pub theme_id: String,
    pub version: String,
    pub text_files: IndexMap<String, String>,
    pub asset_checksums: HashMap<String, String>,
    pub settings: Value,
}

fn name_of<'a>(path: &'a str, folder: &str, ext: &str) -> Option<&'a str> {
    let rest = path.strip_prefix(folder)?.strip_prefix('/')?;
    rest.strip_suffix(ext)
}

/// The default locale file among `locales/*.json` (`en.default.json`), or its schema twin.
fn default_locale(files: &IndexMap<String, String>, schema: bool) -> Value {
    let suffix = if schema { ".default.schema.json" } else { ".default.json" };
    for (path, text) in files {
        if path.starts_with("locales/") && path.ends_with(suffix) {
            return parse_theme_json(text).unwrap_or_else(|| Value::from(Obj::new()));
        }
    }
    Value::from(Obj::new())
}

fn powered_by_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r",(\s*)(\{\{-?\s*powered_by_link\b[^}]*\}\})").expect("powered_by"))
}
fn liquid_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\{%-?\s*liquid\b([\s\S]*?)-?%\}").expect("liquid tag"))
}
fn comment_line_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^\s*comment\s*$").expect("comment line"))
}

/// `normalizeLiquid`: drops the comma before `powered_by_link` (it prints nothing here) and the
/// `comment … endcomment` lines inside `{% liquid %}` (LiquidJS reads each line there as a tag).
pub fn normalize_liquid(source: &str) -> String {
    let s = powered_by_re().replace_all(source, "$1$2");
    liquid_tag_re()
        .replace_all(&s, |c: &regex::Captures| {
            let whole = c.get(0).map_or("", |m| m.as_str());
            let body = c.get(1).map_or("", |m| m.as_str());
            if !comment_line_re().is_match(body) {
                return whole.to_string();
            }
            let mut kept = Vec::new();
            let mut depth = 0usize;
            for line in body.split('\n') {
                let t = line.trim();
                if t == "comment" {
                    depth += 1;
                } else if t == "endcomment" && depth > 0 {
                    depth -= 1;
                } else if depth == 0 {
                    kept.push(line);
                }
            }
            whole.replacen(body, &kept.join("\n"), 1)
        })
        .into_owned()
}

fn script_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)<script(?-u:\b)").expect("script"))
}
fn raw_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\{%-?\s*raw\s*-?%\}$").expect("raw"))
}
fn endraw_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\{%-?\s*endraw\s*-?%\}").expect("endraw"))
}

/// `nonceThemeScripts`: every `<script` the theme's markup spells out gets the request's CSP nonce
/// tag; Liquid tags, outputs and `{% raw %}` blocks are left exactly as written.
pub fn nonce_theme_scripts(source: &str) -> String {
    let nonce = format!("{{% {SCRIPT_NONCE_TAG} %}}");
    let markup = |text: &str| script_re().replace_all(text, |c: &regex::Captures| format!("{}{nonce}", &c[0])).into_owned();
    let find = |pat: &str, from: usize| source.get(from..).and_then(|s| s.find(pat)).map(|i| i + from);
    let mut out = String::with_capacity(source.len() + 64);
    let mut at = 0usize;
    let mut next_tag = find("{%", 0);
    let mut next_output = find("{{", 0);
    while at < source.len() {
        if matches!(next_tag, Some(t) if t < at) {
            next_tag = find("{%", at);
        }
        if matches!(next_output, Some(o) if o < at) {
            next_output = find("{{", at);
        }
        let open = match (next_tag, next_output) {
            (None, o) => o,
            (t, None) => t,
            (Some(t), Some(o)) => Some(t.min(o)),
        };
        let Some(open) = open else { break };
        out.push_str(&markup(&source[at..open]));
        let is_tag = Some(open) == next_tag;
        let closer = if is_tag { "%}" } else { "}}" };
        let mut end = match find(closer, open + 2) {
            None => source.len(),
            Some(c) => c + 2,
        };
        if is_tag && raw_re().is_match(&source[open..end]) {
            end = match endraw_re().find(&source[end..]) {
                None => source.len(),
                Some(m) => end + m.start(),
            };
        }
        out.push_str(&source[open..end]);
        at = end;
    }
    out.push_str(&markup(&source[at.min(source.len())..]));
    out
}

/// `buildThemeBundle`.
pub fn build_theme_bundle(input: ThemeBundleInput) -> ThemeBundle {
    let mut sections = HashMap::new();
    let mut blocks = HashMap::new();
    let mut snippets = HashMap::new();
    for (path, raw) in &input.text_files {
        let text = if path.ends_with(".liquid") { normalize_liquid(raw) } else { raw.clone() };
        let renderable = || ThemeFile {
            source: Arc::from(nonce_theme_scripts(&without_schema(&text))),
            schema: extract_schema(&text),
        };
        if let Some(name) = name_of(path, "sections", ".liquid") {
            sections.insert(name.to_string(), renderable());
        }
        if let Some(name) = name_of(path, "blocks", ".liquid") {
            blocks.insert(name.to_string(), renderable());
        }
        if let Some(name) = name_of(path, "snippets", ".liquid") {
            snippets.insert(name.to_string(), Arc::from(nonce_theme_scripts(&text)));
        }
    }
    let layout = normalize_liquid(input.text_files.get("layout/theme.liquid").map_or("", |s| s.as_str()));
    let settings_schema = input
        .text_files
        .get("config/settings_schema.json")
        .and_then(|t| parse_theme_json(t))
        .unwrap_or_else(|| Value::from(Vec::<Value>::new()));
    ThemeBundle {
        theme_id: input.theme_id,
        version: input.version,
        sections,
        blocks,
        snippets,
        layout: if layout.is_empty() { None } else { Some(Arc::from(nonce_theme_scripts(&layout))) },
        locale: default_locale(&input.text_files, false),
        schema_locale: default_locale(&input.text_files, true),
        settings_schema,
        settings: input.settings,
        assets: input.asset_checksums,
        text_files: input.text_files.into_iter().map(|(k, v)| (k, Arc::from(v))).collect(),
    }
}

/// The bundle's snippets as the engine's `render`/`include` source.
pub struct ThemeSnippets(pub Arc<ThemeBundle>);

impl PartialSource for ThemeSnippets {
    fn source(&self, name: &str) -> Option<Arc<str>> {
        self.0.snippets.get(name).cloned()
    }
}

/// One theme version's engine and parsed templates (`EngineEntry`).
pub struct EngineEntry {
    pub version: String,
    pub engine: Engine,
    parsed: Mutex<HashMap<String, Arc<Template>>>,
}

impl EngineEntry {
    pub fn new(bundle: &Arc<ThemeBundle>) -> EngineEntry {
        EngineEntry {
            version: bundle.version.clone(),
            engine: Engine::theme(Some(Arc::new(ThemeSnippets(bundle.clone())))),
            parsed: Mutex::new(HashMap::new()),
        }
    }

    /// A template parsed once per version under `key` (`parsed`).
    pub fn parsed(&self, key: &str, source: &str) -> Result<Arc<Template>> {
        if let Some(t) = self.parsed.lock().ok().and_then(|m| m.get(key).cloned()) {
            return Ok(t);
        }
        let tpl = Arc::new(self.engine.parse(source)?);
        if let Ok(mut m) = self.parsed.lock() {
            m.insert(key.to_string(), tpl.clone());
        }
        Ok(tpl)
    }
}

/// Engines kept at once, by theme (`MAX_ENGINES`).
const MAX_ENGINES: usize = 8;

fn engines() -> &'static Mutex<IndexMap<String, Arc<EngineEntry>>> {
    static E: OnceLock<Mutex<IndexMap<String, Arc<EngineEntry>>>> = OnceLock::new();
    E.get_or_init(|| Mutex::new(IndexMap::new()))
}

/// The engine for a bundle's theme version, built once (`engineFor`): least recently built first out.
pub fn engine_for(bundle: &Arc<ThemeBundle>) -> Arc<EngineEntry> {
    let Ok(mut map) = engines().lock() else { return Arc::new(EngineEntry::new(bundle)) };
    if let Some(hit) = map.get(&bundle.theme_id) {
        if hit.version == bundle.version {
            return hit.clone();
        }
    }
    let entry = Arc::new(EngineEntry::new(bundle));
    map.shift_remove(&bundle.theme_id);
    map.insert(bundle.theme_id.clone(), entry.clone());
    while map.len() > MAX_ENGINES {
        map.shift_remove_index(0);
    }
    entry
}

/// A schema's `class`, `tag`, `settings` and `blocks` read from a section's file.
pub fn schema_of<'a>(file: Option<&'a ThemeFile>) -> Option<&'a Value> {
    file.and_then(|f| f.schema.as_ref()).filter(|s| matches!(s, Value::Object(_)))
}

pub fn schema_field<'a>(file: Option<&'a ThemeFile>, key: &str) -> Option<&'a Value> {
    schema_of(file).and_then(|s| field(s, key))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scripts_get_the_nonce_tag_outside_liquid() {
        let src = "<SCRIPT src=a>{{ '<script>' }}{% raw %}<script>{% endraw %}<scripts><script>";
        assert_eq!(
            nonce_theme_scripts(src),
            "<SCRIPT{% commerce_script_nonce %} src=a>{{ '<script>' }}{% raw %}<script>{% endraw %}<scripts><script{% commerce_script_nonce %}>"
        );
    }

    #[test]
    fn comments_in_liquid_tags_are_dropped() {
        let src = "{%- liquid\n  assign a = 1\n  comment\n  x\n  endcomment\n  echo a\n-%}";
        assert_eq!(normalize_liquid(src), "{%- liquid\n  assign a = 1\n  echo a\n-%}");
        assert_eq!(normalize_liquid("© {{ shop.name }}, {{ powered_by_link }}"), "© {{ shop.name }} {{ powered_by_link }}");
    }

    #[test]
    fn bundle_splits_files() {
        let mut files = IndexMap::new();
        files.insert("sections/a.liquid".into(), "A{% schema %}{\"class\":\"x\"}{% endschema %}".into());
        files.insert("snippets/s.liquid".into(), "S".into());
        files.insert("locales/en.default.json".into(), "{\"a\":1}".into());
        let b = build_theme_bundle(ThemeBundleInput {
            theme_id: "t".into(),
            version: "1".into(),
            text_files: files,
            asset_checksums: HashMap::new(),
            settings: Value::Null,
        });
        assert_eq!(&*b.sections["a"].source, "A");
        assert_eq!(schema_field(b.sections.get("a"), "class").and_then(|v| v.as_str()), Some("x"));
        assert_eq!(b.snippets.get("s").map(|s| s.to_string()), Some("S".into()));
        assert!(b.layout.is_none());
    }
}
