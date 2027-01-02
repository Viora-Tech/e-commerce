//! The whole document around the rendered sections: the head (`headWith` in plain-html/render.ts:
//! meta, title, canonical, Open Graph, theme colours, fonts, favicon, the shim), the body (layout
//! parts, `<main>`, the home heading, JSON-LD, the island script), and the theme stylesheet
//! bundling over the result. Also `seoFor`, `storeShareImages`, `themeViewport`, `storeGraph`,
//! `ourFontsHref` (theme-fonts.ts), `fallbackHomeHeading` (home-heading.ts), `liquidShim`'s and
//! `islandScript`'s configs (the scripts themselves are Next's exact output, `generated/`).

use super::{html, islands::IslandApps, Own};
use crate::liquid::theme::bundle::ThemeBundle;
use crate::liquid::theme::render::LayoutParts;
use crate::liquid::value::Value;
use crate::pages::routes::Kind;
use axum::http::HeaderMap;
use indexmap::IndexMap;
use regex::Regex;
use serde_json::Value as Json;
use std::sync::OnceLock;

const THEME_COMPAT_CSS: &str = include_str!("generated/theme-compat.css");
const SHIM: &str = include_str!("generated/shim.js");
const ISLANDS: &str = include_str!("generated/islands.js");
const CONSENT_COPY: &str = include_str!("generated/consent-copy.json");
const CONFIG_MARK: &str = "@@RS_CONFIG@@";
/// `islandModuleUrl('consent')` (generated/island-constants.json).
const CONSENT_MODULE: &str = "/api/islands/consent.js?v=PaO_ecafRb";
const SEO_DESCRIPTION_MAX: usize = 160;

pub fn escape_html(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn js(v: &str) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into())
}

/// `JSON.stringify(...).replace(/</g, '\\u003c')`.
fn safe_json(v: &str) -> String {
    v.replace('<', "\\u003c")
}

/// `attrs`: theme layout attributes as written, inline handlers and bad names dropped.
fn attrs(list: &IndexMap<String, String>) -> String {
    static NAME: OnceLock<Regex> = OnceLock::new();
    let name = NAME.get_or_init(|| Regex::new(r"^[a-zA-Z_:][-a-zA-Z0-9_:.]*$").unwrap());
    list.iter()
        .filter(|(k, _)| name.is_match(k) && !k.to_lowercase().starts_with("on"))
        .map(|(k, v)| if v.is_empty() { format!(" {k}") } else { format!(" {k}=\"{}\"", escape_html(v)) })
        .collect()
}

fn meta(name: &str, content: Option<&str>, key: &str) -> String {
    match content {
        Some(c) if !c.is_empty() => format!("<meta {key}=\"{}\" content=\"{}\">", escape_html(name), escape_html(c)),
        _ => String::new(),
    }
}

fn s<'a>(v: &'a Json, ptr: &str) -> &'a str {
    v.pointer(ptr).and_then(Json::as_str).unwrap_or("")
}

/// `metaDescription`: one line, cut on a word near the limit.
pub(super) fn meta_description(text: &str) -> Option<String> {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() {
        return None;
    }
    let chars: Vec<char> = flat.chars().collect();
    if chars.len() <= SEO_DESCRIPTION_MAX {
        return Some(flat);
    }
    let cut: String = chars[..SEO_DESCRIPTION_MAX - 1].iter().collect();
    let space = cut.rfind(' ');
    let kept = match space {
        Some(i) if cut[..i].chars().count() as f64 > SEO_DESCRIPTION_MAX as f64 * 0.6 => &cut[..i],
        _ => cut.as_str(),
    };
    Some(format!("{}…", kept.trim_end()))
}

/// `richTextToPlainText(parseRichText(raw))`.
pub(super) fn rich_plain(raw: &str) -> String {
    fn collect(n: &Json, out: &mut String) {
        if let Some(t) = n.get("text").and_then(Json::as_str) {
            out.push_str(t);
        }
        let kind = n.get("type").and_then(Json::as_str).unwrap_or("");
        if kind == "linebreak" {
            out.push('\n');
        }
        for c in n.get("children").and_then(Json::as_array).into_iter().flatten() {
            collect(c, out);
        }
        if matches!(kind, "paragraph" | "heading" | "quote" | "listitem" | "tablerow" | "code" | "collapsible-title" | "collapsible-content") {
            out.push('\n');
        }
    }
    let t = raw.trim();
    if t.is_empty() {
        return String::new();
    }
    let parsed: Option<Json> = serde_json::from_str(t).ok();
    let root = match &parsed {
        Some(Json::String(inner)) => return rich_plain(inner),
        Some(v) if v.get("root").is_some() => v.get("root"),
        Some(_) if t.starts_with('{') => return String::new(),
        _ => return t.to_string(),
    };
    let mut out = String::new();
    if let Some(r) = root {
        collect(r, &mut out);
    }
    out.trim().to_string()
}

pub struct Document<'a> {
    pub kind: &'a Kind,
    pub store_name: &'a str,
    pub email: Option<&'a str>,
    pub phone: Option<&'a str>,
    pub prefs: &'a Json,
    pub theme: &'a Json,
    pub bundle: &'a ThemeBundle,
    pub header_items: &'a [Json],
    pub own: &'a Own,
    pub origin: &'a str,
    pub headers: &'a HeaderMap,
    pub nonce: &'a str,
    pub layout: &'a LayoutParts,
    pub fonts_href: Option<&'a str>,
    pub theme_banner: bool,
    pub page_title: String,
    pub main: String,
    pub header: String,
    pub footer: String,
    pub theme_cookie: Option<&'a str>,
    pub consent_cookie: Option<&'a str>,
    pub consent_pending: bool,
    pub country: Option<&'a str>,
    pub lang: &'a str,
    /// Parity runs: the theme's stylesheet links left as the sections wrote them, as on Next's
    /// React page (which bundles only the layout head).
    pub unbundled: bool,
    /// The island apps (Inbox chat, Chatwoot, Pixels, Umami, the market pop-up).
    pub apps: IslandApps,
    /// A product page's own head (`productSeo`) and buy box script.
    pub product: Option<super::main_product::seo::ProductSeo>,
    /// The home page's store facts (`homeIdentity`): address and rupee policies.
    pub home: Option<super::merchant_ld::StoreFacts>,
    /// The listing's `?page` (`parsePage`): a collection's page 2+ title says so.
    pub page_no: i64,
    /// Our own sections' rules (`ownCss`), right after the compat stylesheet.
    pub own_css: String,
    /// A blog page drawn with our `MainBlog`: its head (`loadPlainBlog`'s seo).
    pub blog: Option<super::own::blog::Seo>,
    /// A collection page drawn with our `MainCollection`: its head (`loadPlainCollection`'s seo).
    pub collection: Option<super::own::collection::Seo>,
    /// A page our own writer draws whole or in its main section (an article, the collections
    /// list, the 404): its head.
    pub own_page: Option<super::own::OwnSeo>,
    /// A page of our native Blocks theme (`blocks/`): its stylesheets and scripts.
    pub blocks: Option<BlocksParts>,
    /// The subfolder market's prefix (`/ae`, '' for none): the shim's `prefix`, the page's own
    /// canonical when no loader gave one (`marketCanonical`) and, outside a Blocks page (which
    /// brings its own), the `MarketLinks` script.
    pub market_prefix: &'a str,
    /// The shim's `cartFrame`: the Cart drawer app's drawer opens in Next's frame (storefront
    /// `lib/cart-frame.ts`); false sends an add to the cart page, except on a Blocks page (the
    /// shim's `cartStay`, `blocks.is_some()`), where the shopper stays and the animation plays.
    pub cart_frame: bool,
}

/// What a Blocks theme page adds to the document. Its blocks are drawn with the real stylesheet,
/// so the compat rules for imported themes (`THEME_COMPAT_CSS`) are left out.
pub struct BlocksParts {
    /// The stylesheet links and the theme's Blocks tokens (`BlocksShellStyle`), in the head.
    pub head: String,
    /// `emiRootAttrs(theme)` on `<html>`.
    pub html_attrs: Vec<(String, String)>,
    /// The blocks' small scripts (bodies, no tag), after the footer.
    pub scripts: Vec<String>,
}

struct Seo {
    title: String,
    description: Option<String>,
    canonical: String,
    json_ld: Option<String>,
    noindex: bool,
    /// `noindex, follow` when the page is otherwise indexable (a filtered collection view).
    noindex_follow: bool,
}

/// The alt text of a share picture by its address.
fn _alt_of<'a>(images: &'a [(String, String)], url: &str) -> &'a str {
    images.iter().find(|(u, _)| u == url).map_or("", |(_, a)| a.as_str())
}

/// `consentRegion` / `requestRegion`.
pub(super) fn region(pending: bool, regions: &str, country: Option<&str>) -> &'static str {
    const REQUIRED: [&str; 32] = [
        "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI",
        "ES", "SE", "IS", "LI", "NO", "GB", "CH",
    ];
    if pending {
        return "pending";
    }
    let c = country.map(|c| c.trim().to_uppercase()).filter(|c| c.len() == 2 && c.bytes().all(|b| b.is_ascii_uppercase()));
    if regions == "everyone" || c.is_some_and(|c| REQUIRED.contains(&c.as_str())) {
        "ask"
    } else {
        "open"
    }
}

/// Settings › Customer privacy: (banner version, regions, message).
pub(super) fn privacy(prefs: &Json) -> (u64, String, String) {
    let c = prefs.get("customerPrivacy");
    let version = c.and_then(|c| c.get("bannerVersion")).and_then(Json::as_u64).filter(|v| *v >= 1).unwrap_or(1);
    let regions = c.and_then(|c| c.get("bannerRegions")).and_then(Json::as_str).filter(|r| *r == "everyone").unwrap_or("consent_required");
    let message = c.and_then(|c| c.get("bannerMessage")).and_then(Json::as_str).map(str::trim).unwrap_or("");
    (version, regions.to_string(), message.to_string())
}

/// The saved answer of the current banner version, and `effectiveConsent` (what counts).
type Answer = Option<(bool, bool)>;
fn consent_of(cookie: Option<&str>, version: u64, region: &str) -> (Answer, Answer) {
    let stored = if region == "pending" { None } else { decode_consent(cookie) };
    let current = stored.filter(|s| s.2 >= version).map(|s| (s.0, s.1));
    let effective = if region == "open" { Some(stored.map(|s| (s.0, s.1)).unwrap_or((true, true))) } else { current };
    (current, effective)
}

/// `analyticsAllowed`: the request's consent counts a yes to analytics.
pub(super) fn analytics_allowed(prefs: &Json, pending: bool, country: Option<&str>, cookie: Option<&str>) -> bool {
    let (version, regions, _) = privacy(prefs);
    consent_of(cookie, version, region(pending, &regions, country)).1.is_some_and(|c| c.0)
}

/// `decodeConsent`: (analytics, marketing, version).
fn decode_consent(raw: Option<&str>) -> Option<(bool, bool, u64)> {
    static R: OnceLock<Regex> = OnceLock::new();
    let m = R.get_or_init(|| Regex::new(r"^a([01])m([01])(?:\.v(\d{1,6})\.t(\d{1,12}))?$").unwrap()).captures(raw?)?;
    Some((&m[1] == "1", &m[2] == "1", m.get(3).map_or(0, |v| v.as_str().parse().unwrap_or(0))))
}

/// `liquidThemeLogoUrl`: the header's logo setting, else the theme settings'.
fn liquid_logo(header: &[Json], bundle: &ThemeBundle) -> Option<String> {
    static VARIANT: OnceLock<Regex> = OnceLock::new();
    let variant = VARIANT.get_or_init(|| Regex::new(r"(?i)transparent|inverse|invert|mobile|sticky|footer|white|light|dark|alt|secondary").unwrap());
    let found = theme_logos(header, bundle);
    found.iter().find(|(id, _)| !variant.is_match(id)).or(found.first()).map(|(_, u)| u.clone())
}

/// `liquidThemeLogoUrl` and `liquidThemeDarkLogoUrl` (theme-import/logo.ts) together: the
/// imported theme's header logo and its logo for dark backgrounds (`withThemeLogo`).
pub(crate) fn liquid_logo_pair(header: &[Json], bundle: &ThemeBundle) -> (Option<String>, Option<String>) {
    static DARK: OnceLock<Regex> = OnceLock::new();
    let dark = DARK.get_or_init(|| Regex::new(r"(?i)dark").unwrap());
    let found = theme_logos(header, bundle);
    (liquid_logo(header, bundle), found.iter().find(|(id, _)| dark.is_match(id)).map(|(_, u)| u.clone()))
}

/// `themeLogos`: every logo image setting with a usable url, header sections first (in order),
/// then the theme settings.
fn theme_logos(header: &[Json], bundle: &ThemeBundle) -> Vec<(String, String)> {
    static LOGO: OnceLock<Regex> = OnceLock::new();
    let logo = LOGO.get_or_init(|| Regex::new(r"(?i)logo").unwrap());
    let url_of = |v: Option<&Json>| -> Option<String> {
        let raw = match v? {
            Json::String(s) => s.clone(),
            Json::Object(o) => o.get("url")?.as_str()?.to_string(),
            _ => return None,
        };
        let u = raw.trim();
        if u.is_empty() || u.starts_with("shopify://") {
            return None;
        }
        let ok = u.to_lowercase().starts_with("http://") || u.to_lowercase().starts_with("https://") || u.starts_with("//") || u.starts_with('/');
        ok.then(|| u.to_string())
    };
    let settings_of = |schema: Option<&Value>| -> Vec<(String, String)> {
        let Some(Value::Object(o)) = schema else { return vec![] };
        let Some(Value::Array(list)) = o.get("settings") else { return vec![] };
        list.iter()
            .filter_map(|s| {
                let Value::Object(s) = s else { return None };
                let (Some(Value::Str(t)), Some(Value::Str(id))) = (s.get("type"), s.get("id")) else { return None };
                (&**t == "image_picker" && logo.is_match(id)).then(|| (id.to_string(), String::new()))
            })
            .collect()
    };
    let mut found: Vec<(String, String)> = Vec::new();
    for item in header {
        let Some(kind) = item.pointer("/props/sectionType").and_then(Json::as_str) else { continue };
        for (id, _) in settings_of(bundle.sections.get(kind).and_then(|f| f.schema.as_ref())) {
            if let Some(u) = url_of(item.get("props").and_then(|p| p.get(super::prop_key(&id)))) {
                found.push((id, u));
            }
        }
    }
    if let Value::Array(groups) = &bundle.settings_schema {
        for g in groups.iter() {
            for (id, _) in settings_of(Some(g)) {
                let v = match &bundle.settings {
                    Value::Object(o) => o.get(&id).and_then(|v| match v {
                        Value::Str(t) => Some(Json::String(t.to_string())),
                        Value::Object(i) => match i.get("url") {
                            Some(Value::Str(u)) => Some(serde_json::json!({ "url": u.to_string() })),
                            _ => None,
                        },
                        _ => None,
                    }),
                    _ => None,
                };
                if let Some(u) = url_of(v.as_ref()) {
                    found.push((id, u));
                }
            }
        }
    }
    found
}

/// `new URL(url, origin).href` for the addresses we see (absolute, protocol-relative, rooted).
fn absolute(url: &str, origin: &str) -> String {
    if url.starts_with("http://") || url.starts_with("https://") {
        url.to_string()
    } else if let Some(rest) = url.strip_prefix("//") {
        format!("{}//{rest}", origin.split("//").next().unwrap_or("https:"))
    } else if url.starts_with('/') {
        format!("{origin}{url}")
    } else {
        format!("{origin}/{url}")
    }
}

/// `ourFontsHref` (theme-fonts.ts).
fn our_fonts_href(html: &str, theme_head: &str) -> Option<String> {
    const FAMILIES: [(&str, &str); 17] = [
        ("Archivo", "wght@400;500;600;700"),
        ("Figtree", "ital,wght@0,400;0,500;0,600;0,700;1,400;1,500;1,600;1,700"),
        ("Inter", "wght@100..900"),
        ("Manrope", "wght@200..800"),
        ("DM Sans", "wght@100..1000"),
        ("Geist", "wght@100..900"),
        ("Plus Jakarta Sans", "wght@200..800"),
        ("Space Grotesk", "wght@300..700"),
        ("Sora", "wght@100..800"),
        ("Outfit", "wght@100..900"),
        ("Lexend", "wght@100..900"),
        ("Work Sans", "wght@100..900"),
        ("IBM Plex Sans", "wght@400;500;600;700"),
        ("Playfair Display", "wght@400..900"),
        ("Fraunces", "wght@100..900"),
        ("Lora", "wght@400..700"),
        ("Instrument Serif", "wght@400"),
    ];
    static DECL: OnceLock<Regex> = OnceLock::new();
    static HREF: OnceLock<Regex> = OnceLock::new();
    static FAM: OnceLock<Regex> = OnceLock::new();
    let mut linked = std::collections::HashSet::new();
    for h in HREF.get_or_init(|| Regex::new(r#"(?i)https://fonts\.googleapis\.com/css2?\?[^"'\s>]*"#).unwrap()).find_iter(theme_head) {
        let href = h.as_str().replace("&amp;", "&");
        for m in FAM.get_or_init(|| Regex::new(r"[?&]family=([^&:]+)").unwrap()).captures_iter(&href) {
            let raw = &m[1];
            let name = crate::pages::data::drops::percent_decode(raw).unwrap_or_else(|| raw.to_string());
            linked.insert(name.replace('+', " ").trim().to_string());
        }
    }
    let text: Vec<&str> = DECL.get_or_init(|| Regex::new(r"(?i)(?:font-family|--font[\w-]*)\s*:[^;}<]*").unwrap()).find_iter(html).map(|m| m.as_str()).collect();
    let text = text.join("\n");
    let named: Vec<&(&str, &str)> = FAMILIES
        .iter()
        .filter(|(f, _)| {
            let r = Regex::new(&format!(r#"(?im)(^|[\s,:'"]){}(['"]|\s*[,;]|\s*$)"#, regex::escape(f))).unwrap();
            r.is_match(&text) && !linked.contains(*f)
        })
        .collect();
    if named.is_empty() {
        return None;
    }
    let q: Vec<String> = named.iter().map(|(f, w)| format!("family={}:{w}", f.replace(' ', "+"))).collect();
    Some(format!("https://fonts.googleapis.com/css2?{}&display=swap", q.join("&")))
}

impl Document<'_> {
    fn seo(&self) -> Seo {
        if let Some(ps) = &self.product {
            return Seo { title: ps.title.clone(), description: ps.description.clone(), canonical: ps.canonical.clone(), json_ld: Some(ps.json_ld.clone()), noindex: false, noindex_follow: false };
        }
        if let Some(b) = &self.blog {
            return Seo { title: format!("{} | {}", b.title, self.store_name), description: b.description.clone(), canonical: b.canonical.clone(), json_ld: Some(b.json_ld.clone()).filter(|j| !j.is_empty()), noindex: false, noindex_follow: false };
        }
        if let Some(o) = &self.own_page {
            return Seo {
                title: format!("{} | {}", o.title, self.store_name),
                description: o.description.clone(),
                canonical: o.canonical.clone(),
                json_ld: o.json_ld.clone(),
                noindex: o.noindex,
                noindex_follow: o.noindex_follow,
            };
        }
        if let Some(c) = &self.collection {
            return Seo {
                title: format!("{} | {}", c.title, self.store_name),
                description: c.description.clone(),
                canonical: c.canonical.clone(),
                json_ld: Some(c.json_ld.clone()),
                noindex: false,
                noindex_follow: c.noindex_follow,
            };
        }
        let p = self.prefs;
        let seo_title = s(p, "/seo/title");
        let seo_desc = s(p, "/seo/description");
        let fallback_desc = (!seo_desc.is_empty()).then(|| seo_desc.to_string());
        let named = |t: &str| format!("{t} | {}", self.store_name);
        let o = self.own;
        let body_text = rich_plain(&o.body);
        let resource = |path: String| Seo {
            title: named(if o.seo_title.is_empty() { &o.title } else { &o.seo_title }),
            description: meta_description(if o.seo_description.is_empty() { &body_text } else { &o.seo_description }).or(fallback_desc.clone()),
            canonical: path,
            json_ld: None,
            noindex: false, noindex_follow: false,
        };
        let mut seo = match self.kind {
            Kind::Home => Seo {
                title: if seo_title.is_empty() { self.store_name.to_string() } else { seo_title.to_string() },
                description: fallback_desc.clone(),
                canonical: "/".into(),
                json_ld: Some(self.store_graph(fallback_desc.as_deref())),
                noindex: false, noindex_follow: false,
            },
            Kind::Page(_) => resource(format!("/pages/{}", o.handle)),
            Kind::Product(_) => resource(format!("/products/{}", o.handle)),
            Kind::Collection(_) => {
                let mut seo = resource(format!("/collections/{}", o.handle));
                let own = if o.seo_title.is_empty() { &o.title } else { &o.seo_title };
                seo.title = named(&super::merchant_ld::paged_title(own, self.page_no));
                seo
            }
            Kind::Blog(_) => resource(format!("/blogs/{}", o.handle)),
            Kind::Article(b, _) => resource(format!("/blogs/{b}/{}", o.handle)),
            Kind::Search => Seo { title: named("Search"), description: fallback_desc, canonical: "/search".into(), json_ld: None, noindex: true, noindex_follow: false },
            Kind::Cart => Seo { title: named("Cart"), description: None, canonical: "/cart".into(), json_ld: None, noindex: true, noindex_follow: false },
            Kind::Collections => Seo { title: named("Collections"), description: fallback_desc, canonical: "/collections".into(), json_ld: None, noindex: false, noindex_follow: false },
            // A 404 points nowhere: no canonical, no `og:url` (as Next's 404).
            Kind::NotFound => Seo { title: named("Page not found"), description: None, canonical: String::new(), json_ld: None, noindex: true, noindex_follow: false },
            // The Help page brings its own (`own_page`, `pageShare`); this is never what shows.
            Kind::Help => Seo { title: named("Help"), description: None, canonical: "/help".into(), json_ld: None, noindex: false, noindex_follow: false },
            // The emailed-link pages and the lookup bring their own too (`token_pages::seo`).
            Kind::Token(_) => Seo { title: named("Page"), description: None, canonical: String::new(), json_ld: None, noindex: true, noindex_follow: false },
            // The Orders page brings its own (`account_view`); this is never what shows.
            Kind::Account => Seo { title: named("Orders"), description: None, canonical: String::new(), json_ld: None, noindex: true, noindex_follow: false },
            // The order page brings its own (`account_order_view`); this is never what shows.
            Kind::AccountAddresses => Seo { title: named("Addresses"), description: None, canonical: String::new(), json_ld: None, noindex: true, noindex_follow: false },
            Kind::AccountStoreCredit => Seo { title: named("Store credit"), description: None, canonical: String::new(), json_ld: None, noindex: true, noindex_follow: false },
            Kind::AccountPage(p) => Seo { title: named(p.title()), description: None, canonical: String::new(), json_ld: None, noindex: true, noindex_follow: false },
            Kind::AccountRequest(n, _) => Seo { title: named(&format!("Order #{n}")), description: None, canonical: String::new(), json_ld: None, noindex: true, noindex_follow: false },
            Kind::AccountForm(n, _) => Seo { title: named(&format!("Order #{n}")), description: None, canonical: String::new(), json_ld: None, noindex: true, noindex_follow: false },
            Kind::AccountOrder(n) => Seo { title: named(&format!("Order #{n}")), description: None, canonical: String::new(), json_ld: None, noindex: true, noindex_follow: false },
            // The thank-you page sets no title of its own (the layout's default) and the checkout
            // layout keeps it out of every index (`NO_INDEX`).
            Kind::ThankYou(_) | Kind::Invoice(_) | Kind::Balance(_) => Seo {
                title: if seo_title.is_empty() { self.store_name.to_string() } else { seo_title.to_string() },
                description: fallback_desc.clone(),
                canonical: String::new(),
                json_ld: None,
                noindex: true,
                noindex_follow: false,
            },
            // `policySeo` (render.ts): no store description to fall back on.
            Kind::Policy(t) => Seo {
                title: named(if o.seo_title.is_empty() { &o.title } else { &o.seo_title }),
                description: meta_description(if o.seo_description.is_empty() { &body_text } else { &o.seo_description }),
                canonical: format!("/policies/{t}"),
                json_ld: None,
                noindex: false, noindex_follow: false,
            },
        };
        if !seo.canonical.is_empty() {
            seo.canonical = super::market_path(self.market_prefix, &seo.canonical);
        }
        seo
    }

    /// `storeGraph` over `homeIdentity`, keys in the TS order.
    fn store_graph(&self, description: Option<&str>) -> String {
        let o = self.origin;
        let org = format!("{o}/#organization");
        // An imported theme's header logo first, as the share picture picks it.
        let logo = liquid_logo(self.header_items, self.bundle)
            .or_else(|| Some(s(self.theme, "/brand/logo/url").to_string()).filter(|u| !u.is_empty()))
            .map(|u| absolute(&u, o))
            .unwrap_or_default();
        let same_as: Vec<String> = self
            .theme
            .pointer("/social/links")
            .and_then(Json::as_array)
            .into_iter()
            .flatten()
            .filter_map(|l| {
                let url = l.get("url").and_then(Json::as_str).unwrap_or("");
                (l.get("platform").and_then(Json::as_str) != Some("whatsapp") && !url.is_empty()).then(|| js(url))
            })
            .collect();
        let mut first = format!("{{\"@type\":\"OnlineStore\",\"@id\":{},\"name\":{},\"url\":{}", js(&org), js(self.store_name), js(&format!("{o}/")));
        if !logo.is_empty() {
            first.push_str(&format!(",\"logo\":{}", js(&logo)));
        }
        if !same_as.is_empty() {
            first.push_str(&format!(",\"sameAs\":[{}]", same_as.join(",")));
        }
        let email = self.email.filter(|e| !e.is_empty());
        let phone = self.phone.filter(|e| !e.is_empty());
        if email.is_some() || phone.is_some() {
            first.push_str(",\"contactPoint\":{\"@type\":\"ContactPoint\",\"contactType\":\"customer service\"");
            if let Some(e) = email {
                first.push_str(&format!(",\"email\":{}", js(e)));
            }
            if let Some(p) = phone {
                first.push_str(&format!(",\"telephone\":{}", js(p)));
            }
            first.push('}');
        }
        if let Some(h) = &self.home {
            if let Some(a) = &h.address {
                first.push_str(&format!(",\"address\":{a}"));
            }
            if let Some(p) = &h.policies {
                first.push_str(&format!(",\"hasMerchantReturnPolicy\":{}", super::merchant_ld::return_ld(p)));
                if let Some(service) = super::merchant_ld::shipping_service_ld(&p.shipping) {
                    first.push_str(&format!(",\"hasShippingService\":{service}"));
                }
            }
        }
        first.push('}');
        let mut site = format!("{{\"@type\":\"WebSite\",\"@id\":{},\"name\":{},\"url\":{}", js(&format!("{o}/#website")), js(self.store_name), js(&format!("{o}/")));
        if let Some(d) = description {
            site.push_str(&format!(",\"description\":{}", js(d)));
        }
        site.push_str(&format!(
            ",\"publisher\":{{\"@id\":{}}},\"inLanguage\":\"en-IN\",\"potentialAction\":{{\"@type\":\"SearchAction\",\"target\":{{\"@type\":\"EntryPoint\",\"urlTemplate\":{}}},\"query-input\":\"required name=search_term_string\"}}}}",
            js(&org),
            js(&format!("{o}/search?q={{search_term_string}}"))
        ));
        safe_json(&format!("{{\"@context\":\"https://schema.org\",\"@graph\":[{first},{site}]}}"))
    }

    /// `storeShareImages`: (url, alt).
    fn share_images(&self) -> Vec<(String, String)> {
        if let Some(ps) = &self.product {
            return ps.images.clone();
        }
        if let Some(images) = self.own_page.as_ref().and_then(|o| o.images.clone()) {
            return images;
        }
        if let Some(images) = self.collection.as_ref().and_then(|c| c.images.clone()) {
            return images;
        }
        let p = self.prefs;
        let image = s(p, "/seo/image/url");
        if !image.is_empty() {
            let alt = [s(p, "/seo/imageAlt"), s(p, "/seo/title"), self.store_name].into_iter().find(|v| !v.is_empty()).unwrap_or("");
            return vec![(image.to_string(), alt.to_string())];
        }
        let logo = liquid_logo(self.header_items, self.bundle).or_else(|| Some(s(self.theme, "/brand/logo/url").to_string()).filter(|u| !u.is_empty()));
        logo.map(|u| vec![(u, self.store_name.to_string())]).unwrap_or_default()
    }

    /// `themeViewport` over `resolveThemeMode`: (color-scheme, [(media, colour)]).
    fn viewport(&self) -> (String, Vec<(Option<&'static str>, String)>) {
        let t = self.theme;
        let enabled = t.pointer("/darkMode/enabled").and_then(Json::as_bool).unwrap_or(false);
        let default = s(t, "/darkMode/default");
        let default = if ["light", "dark", "system"].contains(&default) { default } else { "system" };
        let mode = if !enabled {
            "light"
        } else {
            match self.theme_cookie {
                Some(c) if ["light", "dark", "system"].contains(&c) => c,
                _ => default,
            }
        };
        let bg = |dark: bool| -> Option<String> {
            let id = if dark && enabled { s(t, "/darkScheme") } else { s(t, "/lightScheme") };
            let schemes = t.get("schemes").and_then(Json::as_array)?;
            let found = schemes.iter().find(|x| x.get("id").and_then(Json::as_str) == Some(id)).or(schemes.first())?;
            found.get("background").and_then(Json::as_str).filter(|c| !c.is_empty()).map(str::to_string)
        };
        match mode {
            "system" => {
                let mut list = Vec::new();
                if let Some(l) = bg(false) {
                    list.push((Some("(prefers-color-scheme: light)"), l));
                }
                if let Some(d) = bg(true) {
                    list.push((Some("(prefers-color-scheme: dark)"), d));
                }
                ("light dark".into(), list)
            }
            m => (m.to_string(), bg(m == "dark").map(|c| vec![(None, c)]).unwrap_or_default()),
        }
    }

    fn privacy(&self) -> (u64, String, String) {
        privacy(self.prefs)
    }

    /// `liquidShim({...shimConsentOf(...), prefix })`: the subfolder market's (React's store layout).
    fn shim(&self, version: u64, region: &str) -> String {
        let (current, effective) = consent_of(self.consent_cookie, version, region);
        let ask = region == "ask" && current.is_none();
        let (a, m) = effective.unwrap_or((false, false));
        let config = format!("{{\"askConsent\":{ask},\"consentPending\":{},\"granted\":{{\"analytics\":{a},\"marketing\":{m}}},\"prefix\":{},\"cartFrame\":{},\"cartStay\":{}}}", region == "pending", js(self.market_prefix), self.cart_frame, self.blocks.is_some());
        SHIM.replacen(CONFIG_MARK, &config, 1)
    }

    /// `islandScript`'s config.
    fn island(&self, version: u64, region: &str, message: &str) -> String {
        let p = self.prefs;
        let id = |ptr: &str| -> String {
            let v = s(p, ptr);
            if v.is_empty() {
                "null".into()
            } else {
                js(v)
            }
        };
        let gtm = s(p, "/tracking/gtm");
        let gtm = if gtm.is_empty() {
            "null".into()
        } else {
            js(&format!("(function(w,d,s,l,i){{w[l]=w[l]||[];w[l].push({{'gtm.start':new Date().getTime(),event:'gtm.js'}});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;var n=d.querySelector('[nonce]');n&&j.setAttribute('nonce',n.nonce||n.getAttribute('nonce'));j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);}})(window,document,'script','dataLayer','{gtm}');"))
        };
        let pixel = s(p, "/tracking/metaPixel");
        // With the Pixels app installed its pixels replace the legacy one, as on the React page.
        let meta = if pixel.is_empty() || self.apps.pixels.is_some() {
            "null".into()
        } else {
            js(&format!("!function(f,b,e,v,n,t,s){{if(f.fbq)return;n=f.fbq=function(){{n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)}};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','{pixel}');fbq('track','PageView');"))
        };
        let banner = if self.theme_banner {
            "null".into()
        } else {
            format!("{{\"src\":{},\"config\":{{\"copy\":{CONSENT_COPY},\"message\":{}}}}}", js(CONSENT_MODULE), js(message))
        };
        let a = &self.apps;
        let or_null = |v: &Option<String>| v.clone().unwrap_or_else(|| "null".into());
        let pixels = match &a.pixels {
            Some(list) if !list.is_empty() => super::islands::pixels_island(list, &a.pixel_ids),
            _ => "null".into(),
        };
        // `experiments`: only a shopper GrowthBook assigns has any, and Rust hands those back.
        let config = format!(
            "{{\"v\":{version},\"region\":{},\"fallback\":\"open\",\"regionTimeout\":3000,\"cookie\":\"wc_consent\",\"maxAge\":15552000,\"ga4\":{},\"ads\":{},\"gtm\":{gtm},\"meta\":{meta},\"umami\":{},\"pixels\":{pixels},\"experiments\":null,\"chat\":{},\"chatwoot\":{},\"consentBanner\":{banner},\"market\":{}}}",
            js(region),
            id("/tracking/ga4"),
            id("/tracking/googleAds"),
            or_null(&a.umami),
            or_null(&a.chat),
            or_null(&a.chatwoot),
            or_null(&a.market),
        );
        ISLANDS.replacen(CONFIG_MARK, &safe_json(&config), 1)
    }

    /// The whole document (`renderPlainPage`'s `html`).
    pub fn html(&self) -> String {
        let seo = self.seo();
        let l = self.layout;
        let (version, regions, message) = self.privacy();
        let region = region(self.consent_pending, &regions, self.country);
        let n = format!(" nonce=\"{}\"", escape_html(self.nonce));
        let favicon = l.favicon.clone().or_else(|| Some(s(self.theme, "/brand/favicon/url").to_string()).filter(|u| !u.is_empty()));

        let wrapped_header = match &l.header_wrapper {
            Some((tag, a)) => format!("<{tag}{}>{}</{tag}>", attrs(a), self.header),
            None => self.header.clone(),
        };
        let graph = seo.json_ld.as_ref().map(|j| format!("<script type=\"application/ld+json\">{j}</script>")).unwrap_or_default();
        let heading = if matches!(self.kind, Kind::Home) {
            static H1: OnceLock<Regex> = OnceLock::new();
            let h1 = H1.get_or_init(|| Regex::new(r"(?i)<h1[\s>]").unwrap());
            let name = self.store_name.trim();
            let drawn = [&l.before_header, &wrapped_header, &self.main, &self.footer, &l.after_footer].iter().any(|p| h1.is_match(p));
            if name.is_empty() || drawn {
                String::new()
            } else {
                format!("<h1 style=\"position:absolute;width:0.0625rem;height:0.0625rem;margin:-0.0625rem;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0\">{}</h1>", escape_html(name))
            }
        } else {
            String::new()
        };
        let mut main_attrs = l.main_attrs.clone();
        main_attrs.shift_remove("id");
        main_attrs.shift_remove("tabindex");
        // `sectionFilesAttr`: a page whose sections use our section files (the error screen reads it).
        if self.blocks.is_some() {
            main_attrs.shift_insert(0, "data-section-files".into(), String::new());
        }
        let blocks_scripts: String = self.blocks.iter().flat_map(|b| b.scripts.iter()).map(|js| format!("<script{n}>{js}</script>")).collect();
        let body = [
            format!("<body{}>", attrs(&l.body_attrs)),
            l.before_header.clone(),
            wrapped_header,
            format!("<main id=\"MainContent\" tabindex=\"-1\"{}>", attrs(&main_attrs)),
            self.main.clone(),
            heading,
            graph,
            // The buy box's script (variant picking, gallery, Add to cart), after its markup.
            // A Blocks product page brings its own scripts (`blocks_scripts`).
            if self.product.is_some() && self.blocks.is_none() { format!("<script{n}>{}</script>", super::main_product::seo::ISLAND) } else { String::new() },
            if self.blocks.is_none() && self.product.as_ref().is_some_and(|p| p.breaks) { format!("<script{n}>{}</script>", super::main_product::seo::BREAKS_ISLAND) } else { String::new() },
            match self.product.as_ref().and_then(|p| p.emi.as_ref()).filter(|_| self.blocks.is_none()) {
                Some(data) => format!("{data}<script{n}>{}</script>", super::main_product::seo::EMI_ISLAND),
                None => String::new(),
            },
            // The PIN code delivery check's script, when the box draws the check (`DELIVERY_ISLAND`).
            if self.blocks.is_none() && self.product.as_ref().is_some_and(|p| p.delivery) { format!("<script{n}>{}</script>", super::main_product::seo::DELIVERY_ISLAND) } else { String::new() },
            // The reviews widget's script, when the page has the widget (`REVIEWS_ISLAND`).
            if self.blocks.is_none() && self.product.as_ref().is_some_and(|p| p.reviews) { format!("<script{n}>{}</script>", super::main_product::reviews_widget::ISLAND) } else { String::new() },
            // The listing's filters, sort menu and drawer (`COLLECTION_ISLAND`).
            if self.own_css.contains(".browse__filters") { format!("<script{n}>{}</script>", super::own::collection::ISLAND) } else { String::new() },
            "</main>".into(),
            self.footer.clone(),
            blocks_scripts,
            l.after_footer.clone(),
            self.apps.embeds.clone(),
            self.apps.launcher.clone(),
            format!("<script{n}>{}</script>", self.island(version, region, &message)),
            // `MarketLinks` in a subfolder market (a Blocks page has it among its scripts).
            if self.market_prefix.is_empty() || self.blocks.is_some() { String::new() } else { format!("<script{n}>{}</script>", super::market_links::script(self.market_prefix)) },
            "</body></html>".into(),
        ]
        .concat();
        let compat = if self.blocks.is_some() { "" } else { THEME_COMPAT_CSS };
        let our_fonts = our_fonts_href(&format!("{compat}{}{body}", l.head), &format!("{} {}", self.fonts_href.unwrap_or(""), l.head));

        let origin = self.origin;
        let images = self.share_images();
        let (scheme, colors) = self.viewport();
        let p = self.prefs;
        let indexable = !p.pointer("/password/enabled").and_then(Json::as_bool).unwrap_or(false)
            && p.pointer("/indexing/searchEngines").and_then(Json::as_bool).unwrap_or(true)
            && !seo.noindex;
        let desc = seo.description.as_deref();
        // A Blocks page is React's: its share title is the page's own, without the store name
        // (the layout's `%s | store` template only touches `<title>`).
        let blocks_title = match (&self.blocks, &self.collection, &self.product) {
            (Some(_), Some(c), _) => Some(c.title.clone()),
            (Some(_), None, Some(ps)) => Some(ps.title.strip_suffix(&format!(" | {}", self.store_name)).unwrap_or(&ps.title).to_string()),
            // A content page, blog, blog post or 404: the page's own title (`openGraph.title`).
            (Some(_), None, None) => Some(seo.title.strip_suffix(&format!(" | {}", self.store_name)).unwrap_or(&seo.title).to_string()),
            _ => None,
        };
        let share_title: &str = blocks_title.as_deref().unwrap_or(&seo.title);
        let mut head: Vec<String> = vec![
            "<meta charset=\"utf-8\">".into(),
            "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">".into(),
            if self.blocks.is_some() { String::new() } else { format!("<style>{THEME_COMPAT_CSS}</style>") },
            self.own_css.clone(),
            self.blocks.as_ref().map(|b| b.head.clone()).unwrap_or_default(),
            format!("<title>{}</title>", escape_html(&seo.title)),
            meta("description", desc, "name"),
            if seo.canonical.is_empty() { String::new() } else { format!("<link rel=\"canonical\" href=\"{}\">", escape_html(&format!("{origin}{}", seo.canonical))) },
            if !indexable {
                meta("robots", Some("noindex, nofollow"), "name")
            } else if seo.noindex_follow {
                meta("robots", Some("noindex, follow"), "name")
            } else {
                String::new()
            },
            meta("google-site-verification", Some(s(p, "/verification/google")), "name"),
            meta("msvalidate.01", Some(s(p, "/verification/bing")), "name"),
            meta("facebook-domain-verification", Some(s(p, "/verification/meta")), "name"),
            meta("p:domain_verify", Some(s(p, "/verification/pinterest")), "name"),
            meta("og:type", Some(if self.product.is_some() { "product" } else { self.own_page.as_ref().map_or("website", |o| o.og_type) }), "property"),
            // A Blocks page is React's page: its own `openGraph` replaces the layout's (no site name)
            // and its share title is the page's own, without the store name.
            // The 404's and the collections list's `pageShare` name the store again.
            if self.blocks.is_some() && !matches!(self.kind, Kind::NotFound | Kind::Collections) { String::new() } else { meta("og:site_name", Some(self.store_name), "property") },
            meta("og:title", Some(share_title), "property"),
            meta("og:description", desc, "property"),
            if seo.canonical.is_empty() { String::new() } else { meta("og:url", Some(&format!("{origin}{}", seo.canonical)), "property") },
        ];
        for (u, alt) in &images {
            head.push(meta("og:image", Some(&absolute(u, origin)), "property"));
            head.push(meta("og:image:alt", Some(alt), "property"));
        }
        // A Blocks page is React's: a large card only for the collection's own picture.
        let large = match (&self.blocks, &self.collection) {
            (Some(_), Some(c)) => c.images.is_some(),
            // A blog post's own `twitter.card`: large only for its own picture.
            (Some(_), None) if matches!(self.kind, Kind::Article(..)) => self.own_page.as_ref().is_some_and(|o| o.images.is_some()),
            _ => !images.is_empty(),
        };
        head.push(meta("twitter:card", Some(if large { "summary_large_image" } else { "summary" }), "name"));
        head.push(meta("twitter:title", Some(share_title), "name"));
        head.push(meta("twitter:description", desc, "name"));
        for (u, _) in &images {
            head.push(meta("twitter:image", Some(&absolute(u, origin)), "name"));
            if self.blocks.is_some() {
                head.push(meta("twitter:image:alt", Some(_alt_of(&images, u)), "name"));
            }
        }
        if let Some(ps) = &self.product {
            head.push(ps.extra_head.clone());
        }
        if let Some(o) = &self.own_page {
            head.push(o.extra_head.clone());
        }
        head.push(meta("color-scheme", Some(&scheme), "name"));
        for (media, color) in &colors {
            head.push(match media {
                Some(m) => format!("<meta name=\"theme-color\" media=\"{}\" content=\"{}\">", escape_html(m), escape_html(color)),
                None => meta("theme-color", Some(color), "name"),
            });
        }
        if self.fonts_href.is_some() || our_fonts.is_some() || l.head.contains("fonts.googleapis.com") {
            head.push("<link rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin>".into());
        }
        if let Some(f) = self.fonts_href {
            head.push(format!("<link rel=\"stylesheet\" href=\"{}\">", escape_html(f)));
        }
        if let Some(f) = &our_fonts {
            head.push(format!("<link rel=\"stylesheet\" href=\"{}\">", escape_html(f)));
        }
        if let Some(f) = &favicon {
            head.push(format!("<link rel=\"icon\" href=\"{}\">", escape_html(f)));
        }
        head.push(format!("<script{n}>{}</script>", self.shim(version, region)));
        head.push(l.head.clone());

        let mut html_attrs: IndexMap<String, String> = IndexMap::new();
        html_attrs.insert("lang".into(), self.lang.to_string());
        for (k, v) in &l.html_attrs {
            html_attrs.insert(k.clone(), v.clone());
        }
        // `themeHtmlLang`: the market's country (`en-IN`), unless the theme names its own.
        let own = self.headers.get("x-market-own-countries").and_then(|v| v.to_str().ok());
        let lang = super::merchant_ld::theme_html_lang(l.html_attrs.get("lang").map(String::as_str), self.lang, own);
        html_attrs.insert("lang".into(), lang);
        for (k, v) in self.blocks.iter().flat_map(|b| b.html_attrs.iter()) {
            html_attrs.insert(k.clone(), v.clone());
        }
        let _ = &self.page_title;
        let doc = format!("<!DOCTYPE html><html{}><head>{}</head>{body}", attrs(&html_attrs), head.concat());
        if self.unbundled {
            return doc;
        }
        html::bundle_theme_stylesheets(&doc)
    }
}
