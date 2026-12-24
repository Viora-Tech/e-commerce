//! An imported theme's own product card on our collection grid: port of
//! `packages/core/src/theme-import/theme-cards.ts` and `renderThemeCards` (`render.ts`).
//!
//! Finds, in the theme's main collection section, the `{% render %}` call (or Horizon's
//! `content_for 'block'` card) that draws each product of `collection.products`, with the
//! section's own `assign`s it reads, and builds one template that draws that card for a list of
//! product handles (`all_products[handle]`), split per card by a marker.

use super::bundle::ThemeBundle;
use super::passes::{render_until_complete, PassData};
use super::render::{shopify_section_id, BlockInput, PageRender, SectionInput};
use crate::liquid::value::{Obj, Value};
use regex::Regex;
use std::sync::{Arc, OnceLock};

/// A main collection section as the import kept it on our `MainCollection` (`_themeSections`).
#[derive(Clone, Default)]
pub struct ThemeCardSection {
    /// The section's type (`main-collection-product-grid`).
    pub kind: String,
    /// Its key in the theme's template (`product-grid`), for Shopify's `section.id`.
    pub key: String,
    pub settings: Obj,
    /// Its theme blocks: Horizon's card is one, with the gallery, title and price inside.
    pub blocks: Vec<BlockInput>,
}

/// The section the card comes from and the template drawing the cards.
pub struct ThemeCardTemplate {
    pub section: ThemeCardSection,
    /// Parse-cache key for the built template.
    pub cache_key: String,
    pub source: String,
}

/// Shopify's built-in card snippets, tried when no section's loop names one we can read.
const FALLBACK_SNIPPETS: [&str; 4] = ["card-product", "product-card", "product-item", "card-product-grid"];
/// Separates one card's markup from the next in the built template's output.
pub const CARD_MARK: &str = "<!--commerce-theme-card-->";
/// The list of handles the built template walks.
pub const CARD_HANDLES: &str = "_commerce_card_handles";
/// Longest render tag read: real ones are a few hundred characters.
const TAG_MAX: usize = 2000;

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).expect("valid regex"))
}

/// JS `.replace(/-\s*$/, '')`.
fn strip_dash(s: &str) -> &str {
    let t = s.trim_end();
    t.strip_suffix('-').unwrap_or(s)
}

/// JS `.replace(/\s+/g, ' ').trim()`.
fn squash(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn word_re(word: &str) -> Regex {
    Regex::new(&format!(r"\b{}\b", regex::escape(word))).expect("valid regex")
}

/// `renderCall`: the render call inside the loop that passes the loop variable.
fn render_call(source: &str, from: usize, loop_var: &str, bundle: &ThemeBundle) -> Option<String> {
    static R: OnceLock<Regex> = OnceLock::new();
    let r = re(&R, r#"\brender\s+(?:'([\w.-]+)'|"([\w.-]+)")"#);
    let var = word_re(loop_var);
    for m in r.captures_iter(&source[from..]) {
        let whole = m.get(0).expect("match");
        let name = m.get(1).or(m.get(2)).map_or("", |x| x.as_str());
        if !bundle.snippets.contains_key(name) {
            continue;
        }
        let at = from + whole.start();
        let open = source[..(at + 2).min(source.len())].rfind("{%");
        let in_tag = open.is_some_and(|o| {
            let between = &source[o..at];
            let rest = between.strip_prefix("{%").unwrap_or(between);
            let rest = rest.strip_prefix('-').unwrap_or(rest);
            rest.chars().all(char::is_whitespace)
        });
        let stop = if in_tag { source[at..].find("%}") } else { source[at..].find('\n') }.map(|s| at + s);
        let end = stop.unwrap_or_else(|| source.len().min(at + TAG_MAX));
        if end - at > TAG_MAX {
            continue;
        }
        let call = squash(strip_dash(&source[at..end]));
        let after = call.get(whole.len()..).unwrap_or("");
        if var.is_match(after) {
            return Some(call);
        }
    }
    None
}

/// `settingAssigns`: the section's `assign x = section.settings.y` lines the card may read.
fn setting_assigns(source: &str) -> Vec<String> {
    static R: OnceLock<Regex> = OnceLock::new();
    let r = re(&R, r"\bassign\s+(\w+)\s*=\s*((?:section\.)?settings\.\w+[^\n%}]*)");
    r.captures_iter(source)
        .filter_map(|m| {
            let expr = strip_dash(m.get(2).map_or("", |x| x.as_str())).trim().to_string();
            (!expr.is_empty()).then(|| format!("{{%- assign {} = {expr} -%}}", &m[1]))
        })
        .collect()
}

/// `sectionAssets`: the section's stylesheets (and the card's own scripts).
fn section_assets(source: &str) -> Vec<String> {
    static TAG: OnceLock<Regex> = OnceLock::new();
    static LINK: OnceLock<Regex> = OnceLock::new();
    static SCRIPT: OnceLock<Regex> = OnceLock::new();
    static CARD_SCRIPT: OnceLock<Regex> = OnceLock::new();
    let mut out: Vec<String> = Vec::new();
    let tag = re(&TAG, r#"\{\{-?\s*(?:'[^'"]+'|"[^'"]+")\s*\|\s*asset_url\s*\|\s*stylesheet_tag[^}]{0,200}\}\}"#);
    out.extend(tag.find_iter(source).map(|m| m.as_str().to_string()));
    let link = re(&LINK, r"<link\b[^<>]{0,400}asset_url[^<>]{0,400}>");
    out.extend(link.find_iter(source).map(|m| m.as_str()).filter(|t| t.contains("stylesheet")).map(String::from));
    let script = re(&SCRIPT, r"<script\b[^<>]{0,400}asset_url[^<>]{0,400}></script>");
    let card = re(&CARD_SCRIPT, r"(?i)quick[-_]?add|product[-_]form");
    out.extend(script.find_iter(source).map(|m| m.as_str()).filter(|t| card.is_match(t)).map(String::from));
    out
}

/// `mainProductStylesheets`: the theme's stylesheets for the product section ours replaces.
pub fn main_product_stylesheets(bundle: &ThemeBundle) -> Vec<String> {
    static CSS: OnceLock<Regex> = OnceLock::new();
    let css = re(&CSS, r"[\w.-]+\.css");
    let source = bundle.sections.get("main-product").map(|s| s.source.to_string()).unwrap_or_default();
    let mut names: Vec<String> = Vec::new();
    for tag in section_assets(&source) {
        for m in css.find_iter(&tag) {
            if !names.iter().any(|n| n == m.as_str()) {
                names.push(m.as_str().to_string());
            }
        }
    }
    names.into_iter().filter(|f| bundle.assets.contains_key(f)).collect()
}

/// The main collection sections to look in: the ones the import kept, then the theme's own.
fn candidates(bundle: &ThemeBundle, kept: &[ThemeCardSection]) -> Vec<ThemeCardSection> {
    static R: OnceLock<Regex> = OnceLock::new();
    let r = re(&R, r"^main-collection|^collection-template|^main-product-grid");
    let mut own: Vec<&String> = bundle.sections.keys().filter(|t| r.is_match(t)).collect();
    own.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    let mut out = kept.to_vec();
    out.extend(own.into_iter().map(|t| ThemeCardSection { kind: t.clone(), key: t.clone(), ..Default::default() }));
    out
}

/// Horizon's card: `{% content_for 'block', type: '_product-card', id: 'x', closest.product: p %}`.
fn block_card_call(source: &str, from: usize, loop_var: &str) -> Option<String> {
    let at = from + source[from..].find("content_for")?;
    let end = at + source[at..].find("%}")?;
    if end - at > TAG_MAX {
        return None;
    }
    let call = squash(strip_dash(&source[at..end]));
    call.contains(&format!("closest.product: {loop_var}")).then_some(call)
}

/// Whether a card snippet draws a card by itself (Horizon's `product-card` only wraps `children`).
fn draws_card(source: Option<&Arc<str>>) -> bool {
    source.is_some_and(|s| !s.contains("{{ children }}") && !s.contains("{{- children"))
}

fn build(assets: &[String], assigns: &[String], loop_var: &str, call: &str) -> String {
    let mut lines: Vec<String> = assets.to_vec();
    lines.extend(assigns.iter().cloned());
    lines.push(format!("{{%- for _commerce_handle in {CARD_HANDLES} -%}}"));
    lines.push(format!("{{%- assign {loop_var} = all_products[_commerce_handle] -%}}"));
    lines.push(format!("{CARD_MARK}{{%- if {loop_var} -%}}{{%- {call} -%}}{{%- endif -%}}"));
    lines.push("{%- endfor -%}".into());
    lines.join("\n")
}

/// `themeCardTemplate`: the template drawing the theme's product card for `CARD_HANDLES`, each
/// card after a `CARD_MARK`; `None` when the theme draws no card we can find (our card stays).
pub fn theme_card_template(bundle: &ThemeBundle, kept: &[ThemeCardSection]) -> Option<ThemeCardTemplate> {
    static LOOP: OnceLock<Regex> = OnceLock::new();
    static NAME: OnceLock<Regex> = OnceLock::new();
    let product_loop = re(&LOOP, r"\bfor\s+(\w+)\s+in\s+collection\.products\b");
    let name_re = re(&NAME, r#"\brender\s+['"]([\w.-]+)"#);
    for section in candidates(bundle, kept) {
        let Some(def) = bundle.sections.get(&section.kind) else { continue };
        let source: &str = &def.source;
        let Some(m) = product_loop.captures(source) else { continue };
        let (at, loop_var) = (m.get(0).expect("match").start(), m[1].to_string());
        let cache_key = format!("theme-cards/{}", section.kind);
        if let Some(call) = block_card_call(source, at, &loop_var) {
            // Without the template's blocks the card would be empty: ours stays.
            if section.blocks.is_empty() {
                continue;
            }
            let src = build(&section_assets(source), &setting_assigns(source), &loop_var, &call);
            return Some(ThemeCardTemplate { section, cache_key, source: src });
        }
        let Some(call) = render_call(source, at, &loop_var, bundle) else { continue };
        if let Some(n) = name_re.captures(&call) {
            if !draws_card(bundle.snippets.get(&n[1])) {
                continue;
            }
        }
        let src = build(&section_assets(source), &setting_assigns(source), &loop_var, &call);
        return Some(ThemeCardTemplate { section, cache_key, source: src });
    }
    let snippet = FALLBACK_SNIPPETS.iter().find(|s| draws_card(bundle.snippets.get(**s)))?;
    let call = format!(
        "render '{snippet}', card_product: product, product: product, show_quick_add: true, quick_add: 'standard', show_rating: true"
    );
    Some(ThemeCardTemplate {
        section: ThemeCardSection { key: "main".into(), ..Default::default() },
        cache_key: format!("theme-cards/@{snippet}"),
        source: build(&[], &[], "product", &call),
    })
}

/// `splitThemeCards`: the head (stylesheets) and one card's markup per handle.
pub fn split_theme_cards(html: &str, count: usize) -> (String, Vec<String>) {
    let mut parts = html.split(CARD_MARK);
    let head = parts.next().unwrap_or("").trim().to_string();
    let cards: Vec<&str> = parts.collect();
    (head, (0..count).map(|i| cards.get(i).map_or(String::new(), |c| c.trim().to_string())).collect())
}

impl PageRender {
    /// `renderThemeCards`: the theme's own card for each handle (with the page's data loop),
    /// as `(head, cards)`; `None` when the theme has no card we can draw, there are no handles,
    /// or the render fails.
    pub async fn render_theme_cards(
        self: &Arc<Self>,
        handles: &[String],
        sections: &[ThemeCardSection],
        data: &dyn PassData,
    ) -> Option<(String, Vec<String>)> {
        let card = theme_card_template(&self.bundle, sections)?;
        if handles.is_empty() {
            return None;
        }
        let section = SectionInput {
            id: shopify_section_id(&card.section.key, "template"),
            kind: card.section.kind.clone(),
            settings: card.section.settings.clone(),
            blocks: card.section.blocks.clone(),
            location: "template".into(),
            index: 0,
        };
        let list = Value::from(handles.iter().map(|h| Value::from(h.as_str())).collect::<Vec<_>>());
        let html = render_until_complete(data, || {
            let mut env = Obj::new();
            env.insert("section", Value::from(self.section_object(&section)));
            env.insert(CARD_HANDLES, list.clone());
            self.render_top(&card.cache_key, &card.source, env, false).map(|r| r.html)
        })
        .await
        .ok()?;
        Some(split_theme_cards(&html, handles.len()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::liquid::theme::bundle::{build_theme_bundle, ThemeBundleInput};
    use indexmap::IndexMap;
    use std::collections::HashMap;

    const MAIN_COLLECTION: &str = r#"{{ 'section-collection.css' | asset_url | stylesheet_tag }}
<script src="{{ 'facets.js' | asset_url }}" defer="defer"></script>
{%- liquid
  assign show_rating = section.settings.show_rating
  assign show_quick_add = section.settings.show_quick_add
-%}
<div class="collection-grid">
  {%- for product in collection.products -%}
    {%- render 'product-card', product: product, show_quick_add: show_quick_add, show_rating: show_rating, lazy: true -%}
  {%- endfor -%}
</div>
{% schema %}
{ "name": "Collection", "settings": [
  { "type": "checkbox", "id": "show_rating", "label": "Rating", "default": true },
  { "type": "checkbox", "id": "show_quick_add", "label": "Quick add", "default": true }
] }
{% endschema %}"#;

    fn bundle(files: &[(&str, &str)]) -> ThemeBundle {
        let mut text_files = IndexMap::new();
        for (k, v) in files {
            text_files.insert(k.to_string(), v.to_string());
        }
        build_theme_bundle(ThemeBundleInput {
            theme_id: "cards".into(),
            version: "1".into(),
            text_files,
            asset_checksums: HashMap::new(),
            settings: Value::from(Obj::new()),
        })
    }

    #[test]
    fn finds_the_card_call_with_the_sections_assigns() {
        let b = bundle(&[
            ("sections/main-collection.liquid", MAIN_COLLECTION),
            ("snippets/product-card.liquid", "<div>{{ product.title }}</div>"),
        ]);
        let t = theme_card_template(&b, &[]).expect("a card");
        assert_eq!(t.cache_key, "theme-cards/main-collection");
        assert_eq!(
            t.source,
            [
                "{{ 'section-collection.css' | asset_url | stylesheet_tag }}",
                "{%- assign show_rating = section.settings.show_rating -%}",
                "{%- assign show_quick_add = section.settings.show_quick_add -%}",
                "{%- for _commerce_handle in _commerce_card_handles -%}",
                "{%- assign product = all_products[_commerce_handle] -%}",
                "<!--commerce-theme-card-->{%- if product -%}{%- render 'product-card', product: product, show_quick_add: show_quick_add, show_rating: show_rating, lazy: true -%}{%- endif -%}",
                "{%- endfor -%}",
            ]
            .join("\n")
        );
    }

    #[test]
    fn falls_back_to_a_card_snippet_and_skips_wrappers() {
        let b = bundle(&[("snippets/card-product.liquid", "<c>{{ card_product.title }}</c>")]);
        let t = theme_card_template(&b, &[]).expect("fallback");
        assert_eq!(t.cache_key, "theme-cards/@card-product");
        let none = bundle(&[("snippets/product-card.liquid", "<c>{{ children }}</c>")]);
        assert!(theme_card_template(&none, &[]).is_none());
    }

    #[test]
    fn splits_cards() {
        let (head, cards) = split_theme_cards(&format!(" <link> {CARD_MARK} a {CARD_MARK}b"), 3);
        assert_eq!(head, "<link>");
        assert_eq!(cards, vec!["a".to_string(), "b".into(), String::new()]);
    }
}
