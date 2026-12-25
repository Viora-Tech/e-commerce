//! A theme's one-file sections, ready to draw: every `sections/<name>.section` parsed (front
//! matter, body, scoped CSS) and compiled with the `parts/<name>.part` files into one MiniJinja
//! environment per theme version. Built once per version and kept in a small LRU like the Liquid
//! engines (`engine_for`): a publish changes the version (the theme row's `updated_at` and the
//! files' checksums for our own themes, `theme_import.updated_at` for imported ones), so the next
//! page builds a new one and the old one falls out.
//!
//! A file with mistakes never takes the page down: front matter problems are kept in `problems`
//! (the section still draws with the settings that parsed), a template that does not compile is
//! kept as `broken` with its message and line, and drawing it gives an HTML comment instead.

use super::env::{base, rewrite_includes};
use super::front_matter::{FormatError, SectionSchema};
use super::section_file::{parse_section_file, scope_class, scope_css};
use super::shopify::nonce_scripts;
use crate::liquid::theme::bundle::ThemeBundle;
use indexmap::IndexMap;
use minijinja::Environment;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

/// One `.section` file, parsed.
pub struct SectionDef {
    /// `hero` for `sections/hero.section`.
    pub kind: String,
    pub path: String,
    pub schema: SectionSchema,
    /// `s-hero`: the wrapper class its CSS is scoped to.
    pub scope: String,
    /// The `<style>` at the end, scoped (empty when none).
    pub css: String,
    /// File line the HTML starts on: template errors are moved by it.
    pub body_line: usize,
    /// Why the HTML does not compile, with the file line (`sections/hero.section:12: ...`).
    pub broken: Option<String>,
    /// The section (or a part) mentions `customer` / `cart`: its output depends on the shopper.
    pub reads_customer: bool,
    pub reads_cart: bool,
}

/// A theme's sections and parts, compiled.
pub struct SectionTheme {
    pub theme_id: String,
    pub version: String,
    pub env: Environment<'static>,
    pub sections: HashMap<String, SectionDef>,
    /// Front matter problems, by file (shown to the theme's developer, never on the page).
    pub problems: Vec<(String, FormatError)>,
}

/// The template name a section is compiled under (parts use their bare name for `include`).
pub fn section_template(kind: &str) -> String {
    format!("sections/{kind}.section")
}

fn mentions(src: &str, word: &str) -> bool {
    src.match_indices(word).any(|(i, _)| {
        let before = src[..i].chars().next_back();
        let after = src[i + word.len()..].chars().next();
        let ident = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
        !ident(before) && !ident(after)
    })
}

/// Moves a MiniJinja error's line from the body to the file.
pub fn file_error(path: &str, body_line: usize, e: &minijinja::Error) -> String {
    let detail = e.detail().map(|d| format!(": {d}")).unwrap_or_default();
    let what = format!("{}{detail}", e.kind());
    match e.line() {
        Some(l) => format!("{path}:{}: {what}", body_line + l - 1),
        None => format!("{path}: {what}"),
    }
}

impl SectionTheme {
    /// Builds from a theme's text files (`path` → text). Parts first, so sections can include them.
    pub fn build<'a>(theme_id: &str, version: &str, files: impl Iterator<Item = (&'a str, &'a str)>) -> SectionTheme {
        let mut env = base().clone();
        let mut sections_src: IndexMap<String, (String, &'a str)> = IndexMap::new();
        let mut parts_text = String::new();
        for (path, text) in files {
            if let Some(name) = path.strip_prefix("parts/").and_then(|p| p.strip_suffix(".part")) {
                let src = nonce_scripts(&rewrite_includes(text.strip_prefix('\u{FEFF}').unwrap_or(text)));
                parts_text.push_str(&src);
                // A part that does not compile fails where it is included (the error names it).
                if let Err(e) = env.add_template_owned(name.to_string(), src) {
                    eprintln!("jinja theme {theme_id}: {}", file_error(path, 1, &e));
                }
            } else if let Some(name) = path.strip_prefix("sections/").and_then(|p| p.strip_suffix(".section")) {
                sections_src.insert(name.to_string(), (path.to_string(), text));
            }
        }
        let parts_customer = mentions(&parts_text, "customer");
        let parts_cart = mentions(&parts_text, "cart");
        let mut sections = HashMap::new();
        let mut problems = Vec::new();
        for (kind, (path, text)) in sections_src {
            let file = parse_section_file(text);
            for e in &file.errors {
                problems.push((path.clone(), e.clone()));
            }
            let body = nonce_scripts(&rewrite_includes(&file.body));
            let scope = scope_class(&path);
            let broken = env.add_template_owned(section_template(&kind), body.clone()).err().map(|e| file_error(&path, file.body_line, &e));
            sections.insert(
                kind.clone(),
                SectionDef {
                    css: if file.style.is_empty() { String::new() } else { scope_css(&file.style, &scope) },
                    reads_customer: parts_customer || mentions(&body, "customer"),
                    reads_cart: parts_cart || mentions(&body, "cart"),
                    kind,
                    path,
                    schema: file.schema,
                    scope,
                    body_line: file.body_line,
                    broken,
                },
            );
        }
        SectionTheme { theme_id: theme_id.to_string(), version: version.to_string(), env, sections, problems }
    }

    pub fn has(&self, kind: &str) -> bool {
        self.sections.contains_key(kind)
    }
}

/// Section themes kept at once, by theme (as `MAX_ENGINES`).
const MAX_THEMES: usize = 8;

fn themes() -> &'static Mutex<IndexMap<String, Arc<SectionTheme>>> {
    static T: OnceLock<Mutex<IndexMap<String, Arc<SectionTheme>>>> = OnceLock::new();
    T.get_or_init(|| Mutex::new(IndexMap::new()))
}

/// The compiled sections of a theme version: built once, least recently built first out.
pub fn theme_for<'a>(theme_id: &str, version: &str, files: impl FnOnce() -> Vec<(&'a str, &'a str)>) -> Arc<SectionTheme> {
    if let Ok(map) = themes().lock() {
        if let Some(hit) = map.get(theme_id).filter(|t| t.version == version) {
            return hit.clone();
        }
    }
    let built = Arc::new(SectionTheme::build(theme_id, version, files().into_iter()));
    if let Ok(mut map) = themes().lock() {
        map.shift_remove(theme_id);
        map.insert(theme_id.to_string(), built.clone());
        while map.len() > MAX_THEMES {
            map.shift_remove_index(0);
        }
    }
    built
}

/// Drops a theme's compiled sections now (the next page rebuilds them).
pub fn invalidate(theme_id: &str) {
    if let Ok(mut map) = themes().lock() {
        map.shift_remove(theme_id);
    }
}

/// Which store each loaded theme belongs to (`jinja::store` notes it), so a store change can drop
/// that store's compiled themes.
fn owners() -> &'static Mutex<HashMap<String, uuid::Uuid>> {
    static O: OnceLock<Mutex<HashMap<String, uuid::Uuid>>> = OnceLock::new();
    O.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Notes that `theme_id` belongs to `store`.
pub fn note_owner(theme_id: &str, store: uuid::Uuid) {
    if let Ok(mut m) = owners().lock() {
        m.insert(theme_id.to_string(), store);
    }
}

/// A store changed (the store-changes listener, e.g. a theme published): its compiled themes go
/// now instead of waiting to fall out of the cache. Versions already keep pages right; this
/// frees the memory at once.
pub fn invalidate_store(store: uuid::Uuid) {
    let ids: Vec<String> = owners().lock().map(|m| m.iter().filter(|(_, s)| **s == store).map(|(t, _)| t.clone()).collect()).unwrap_or_default();
    for id in &ids {
        invalidate(id);
    }
}

/// Changes may have been missed (listener down): drop every compiled theme.
pub fn invalidate_all() {
    if let Ok(mut map) = themes().lock() {
        map.clear();
    }
}

/// The one-file sections of a page's theme bundle, or None when it has none (a plain Liquid
/// theme): imported themes being converted section by section, and our own themes.
pub fn for_bundle(bundle: &ThemeBundle) -> Option<Arc<SectionTheme>> {
    let has_any = bundle.text_files().any(|(p, _)| p.starts_with("sections/") && p.ends_with(".section"));
    if !has_any {
        return None;
    }
    Some(theme_for(&bundle.theme_id, &bundle.version, || bundle.text_files().map(|(p, t)| (p, &**t)).collect()))
}
