//! The header group's blocks, written as React's server render writes them:
//!
//! - here: `BlocksHeader` (the section frame, sticky / divider / crest / float and
//!   `BlocksHeaderState`'s span; blocks-theme-page.tsx), `BlocksLogo` (blocks-logo.tsx), the icon
//!   blocks `BlocksSearchIcon` (with `BlocksSearchPanel`), `BlocksAccountIcon` and `BlocksCartIcon`
//!   (blocks-header-icon.tsx, blocks-search-panel.tsx), the store data they read (`Data`, `load`:
//!   Next's `chromeLoaders` + `loadBrand`), the Puck `resolveData` they run (`menu_of`, `brand`)
//!   and the page script that does what their client components do (`script`).
//! - header_menu.rs: `BlocksMenu` in every look (footer column, folding column, row, policies row,
//!   the header bar with panels), `BlocksMobileMenu` (simple drawer and the rows drawer with its
//!   head and foot slots).
//! - header_kit.rs: `KitDropdown`, `KitMenuRow` (+ `KitThemeRow`) and `KitMarketPicker`.
//! - header_icons.rs: a private copy of the Blocks icon set (`BLOCKS_ICONS`).
use super::chrome::Base;
use super::super::main_product::html::js_trim;
use super::html::{attr, bk, esc, fixed4, s, section_layout, truthy, Style};
use super::{block_defaults, header_kit, header_menu, slot, Cx, Props, Writer};
use crate::pages::data::db::Tx;
use crate::pages::data::localization::{liquid_localization, market_from_headers};
use crate::AnyErr;
use serde_json::{json, Value as Json};
use std::collections::HashMap;

pub(super) use super::super::main_product::html::icon;

/// One menu link with its sub-menu (`BlocksMenuLink`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Link {
    pub label: String,
    pub href: String,
    pub links: Vec<Link>,
}

/// A menu as the blocks draw it (`BlocksMenuLinks`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Menu {
    pub title: String,
    pub links: Vec<Link>,
}

/// The store's name and logos (`BlocksBrand`, `loadBrand`).
#[derive(Clone, Debug, Default)]
pub struct Brand {
    pub name: String,
    pub logo_url: Option<String>,
    pub logo_dark_url: Option<String>,
}

/// The countries the store sells to and the shopper's own (`StoreMarkets`, `loadMarkets`).
#[derive(Clone, Debug, Default)]
pub struct Markets {
    pub current: String,
    /// code, label ("India (INR ₹)").
    pub countries: Vec<(String, String)>,
}

/// What only these blocks read from the store.
#[derive(Clone, Debug, Default)]
pub struct Data {
    /// Every store menu by handle (`layoutData.menus`, `toMenuLinks(toNavLinks(items))`).
    pub menus: HashMap<String, Menu>,
    /// The published policies' links, in `POLICY_TYPES` order (`publishedPolicyLinks`).
    pub policies: Vec<Link>,
    pub brand: Brand,
    /// None for a store selling in one country (`liquidMarketFor`'s NO_MARKET).
    pub markets: Option<Markets>,
}

const POLICY_TYPES: [&str; 5] = ["refund-policy", "privacy-policy", "terms-of-service", "shipping-policy", "contact-information"];

pub async fn load(tx: &Tx<'_>, base: &Base) -> Result<Data, AnyErr> {
    let mut menus = HashMap::new();
    for r in tx.query("select handle, title, items from navigation_menu", &[]).await? {
        let handle: String = r.get(0);
        let items: Json = r.get::<_, Option<Json>>(2).unwrap_or(Json::Null);
        menus.entry(handle).or_insert_with(|| Menu { title: r.get::<_, Option<String>>(1).unwrap_or_default(), links: nav_links(&items) });
    }
    let handles: Vec<String> = POLICY_TYPES.iter().map(|s| s.to_string()).collect();
    let rows = tx
        .query("select handle, title from page where store_id = $1 and handle = any($2) and published_at is not null", &[&tx.store, &handles])
        .await?;
    let policies = POLICY_TYPES
        .iter()
        .filter_map(|t| {
            rows.iter().find(|r| r.get::<_, String>(0) == *t).map(|r| Link { label: r.get::<_, Option<String>>(1).unwrap_or_default(), href: format!("/policies/{t}"), links: vec![] })
        })
        .collect();
    Ok(Data { menus, policies, brand: brand_of(base), markets: markets_of(base) })
}

/// `loadBrand`: the store's name, the theme's logo and (with dark mode on) its dark logo.
fn brand_of(base: &Base) -> Brand {
    let url = |p: &str| base.theme.pointer(p).and_then(Json::as_str).map(str::to_string);
    // `darkMode.enabled` defaults to true in the theme schema.
    let dark_on = base.theme.pointer("/darkMode/enabled").and_then(Json::as_bool).unwrap_or(true);
    Brand { name: base.store_name.clone(), logo_url: url("/brand/logo/url"), logo_dark_url: if dark_on { url("/brand/logoDark/url") } else { None } }
}

/// `loadMarkets`.
fn markets_of(base: &Base) -> Option<Markets> {
    let m = market_from_headers(|k| base.headers.get(k).and_then(|v| v.to_str().ok()).map(str::to_string))?;
    let loc = liquid_localization(&m, "INR").localization;
    let countries = loc["available_countries"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|c| {
                    let code = c["iso_code"].as_str().unwrap_or("").to_string();
                    let label = format!(
                        "{} ({} {})",
                        c["name"].as_str().unwrap_or(""),
                        c["currency"]["iso_code"].as_str().unwrap_or(""),
                        c["currency"]["symbol"].as_str().unwrap_or("")
                    );
                    (code, label)
                })
                .collect()
        })
        .unwrap_or_default();
    Some(Markets { current: m.country.clone(), countries })
}

fn is_script_url(v: &str) -> bool {
    let bare: String = v.chars().filter(|c| (*c as u32) > 0x20).collect::<String>().to_lowercase();
    bare.starts_with("javascript:") || bare.starts_with("data:") || bare.starts_with("vbscript:")
}

/// `itemPath`.
fn item_path(kind: &str, value: Option<&str>) -> Option<String> {
    match kind {
        "home" => return Some("/".into()),
        "search" => return Some("/search".into()),
        "collections" => return Some("/collections".into()),
        _ => {}
    }
    let v = value.map(js_trim).filter(|v| !v.is_empty())?;
    let prefix = match kind {
        "url" => return if is_script_url(v) { None } else { Some(v.to_string()) },
        "product" => "/products/",
        "collection" => "/collections/",
        "page" => "/pages/",
        "blog" | "article" => "/blogs/",
        "policy" => "/policies/",
        _ => "undefined",
    };
    Some(format!("{prefix}{v}"))
}

/// `toMenuLinks(toNavLinks(items))`.
fn nav_links(items: &Json) -> Vec<Link> {
    let mut out = vec![];
    for item in items.as_array().map(Vec::as_slice).unwrap_or(&[]) {
        let kind = item.get("type").and_then(Json::as_str).unwrap_or("");
        let Some(href) = item_path(kind, item.get("value").and_then(Json::as_str)) else { continue };
        let links = item.get("children").map(nav_links).unwrap_or_default();
        out.push(Link { label: item.get("title").and_then(Json::as_str).unwrap_or("").to_string(), href, links });
    }
    out
}

// ---- resolveData ----

/// `String(v ?? '')` for the plain shapes a typed link holds.
pub(super) fn js_string(v: Option<&Json>) -> Option<String> {
    Some(match v {
        None | Some(Json::Null) => String::new(),
        Some(Json::String(t)) => t.clone(),
        Some(Json::Number(x)) => super::html::num(x.as_f64().unwrap_or(0.0)),
        Some(Json::Bool(b)) => b.to_string(),
        Some(_) => return None,
    })
}

/// `menuResolver`: the menu a Menu-like block draws. `policies` (BlocksMenu only) lets
/// `source: 'policies'` list the store's policies; `nested` keeps sub-menus.
pub(super) fn menu_of(p: &Props, cx: Cx<'_>, policies: bool, nested: bool) -> Option<Menu> {
    let chrome = cx.page.chrome;
    match s(p, "source") {
        Some("own") => {
            let mut links = vec![];
            for l in p.get("links").and_then(Json::as_array).map(Vec::as_slice).unwrap_or(&[]) {
                let (Some(label), Some(href)) = (js_string(l.get("label")), js_string(l.get("href"))) else {
                    cx.skip("BlocksMenu:links");
                    continue;
                };
                let (label, href) = (js_trim(&label).to_string(), js_trim(&href).to_string());
                if !label.is_empty() && !href.is_empty() {
                    links.push(Link { label, href, links: vec![] });
                }
            }
            Some(Menu { title: String::new(), links })
        }
        Some("policies") => {
            let c = chrome.filter(|_| policies)?;
            let mut links = c.header.policies.clone();
            links.push(Link { label: "Cookie settings".into(), href: COOKIE_SETTINGS.into(), links: vec![] });
            Some(Menu { title: String::new(), links })
        }
        _ => {
            let handle = s(p, "menu").map(js_trim).unwrap_or("");
            if handle.is_empty() {
                return None;
            }
            let menu = chrome?.header.menus.get(handle)?;
            if nested {
                return Some(menu.clone());
            }
            Some(Menu { title: menu.title.clone(), links: menu.links.iter().map(|l| Link { label: l.label.clone(), href: l.href.clone(), links: vec![] }).collect() })
        }
    }
}

/// `COOKIE_SETTINGS_HASH`.
pub(super) const COOKIE_SETTINGS: &str = "#cookie-settings";

/// `withBrand`'s `resolved`.
fn brand(cx: Cx<'_>) -> Option<&Brand> {
    cx.page.chrome.map(|c| &c.header.brand)
}

// ---- writers ----

/// `leafDefaults(false)` with the block's own defaults, its colours and padding (`block()`).
fn leaf(own: Json, colours: &[&str]) -> Json {
    let mut o = match own {
        Json::Object(o) => o,
        _ => Props::new(),
    };
    o.insert("width".into(), json!("fit"));
    o.insert("alignment".into(), json!("left"));
    block_defaults(Json::Object(o), colours, true)
}

pub fn writer(kind: &str) -> Option<Writer> {
    let w = |defaults: fn() -> Json, own: bool| Some(Writer { defaults, own, render });
    match kind {
        "BlocksHeader" => w(
            || {
                block_defaults(
                    json!({
                        "direction": "row", "align": "center", "justify": "between", "gap": 24, "wrap": false,
                        "stackOnPhone": false, "contentWidth": "page", "paddingTop": 12, "paddingBottom": 12,
                        "sticky": true, "divider": true,
                        // The code default's children (phone menu, logo, menu, icons) are not written out
                        // here: a header saved without content hands back.
                        "content": null
                    }),
                    &["background", "text", "border"],
                    false,
                )
            },
            true,
        ),
        "BlocksMenu" => w(|| leaf(json!({ "menu": "", "heading": "", "layout": "column", "hideOnPhone": false }), &["text"]), false),
        "BlocksLogo" => w(|| leaf(json!({ "image": { "url": "", "alt": "" }, "logoWidth": 140 }), &["text"]), false),
        "BlocksSearchIcon" => w(|| leaf(json!({}), &["text"]), false),
        "BlocksAccountIcon" => w(|| leaf(json!({}), &["text"]), false),
        "BlocksCartIcon" => w(|| leaf(json!({ "showCount": true }), &["text", "button", "buttonText"]), false),
        "BlocksMobileMenu" => w(|| leaf(json!({ "menu": "main-menu" }), &["text"]), false),
        "KitMarketPicker" => w(|| json!({ "opens": "up" }), true),
        "KitDropdown" => w(header_kit::dropdown_defaults, true),
        "KitMenuRow" => w(|| json!({ "kind": "link", "label": "Link", "link": "", "icon": "", "line": false }), true),
        _ => None,
    }
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "BlocksHeader" => header(p, cx, out),
        "BlocksMenu" => header_menu::menu(p, cx, out),
        "BlocksLogo" => logo(p, cx, out),
        "BlocksSearchIcon" => search_icon(p, out),
        "BlocksAccountIcon" => header_icon(s(p, "id"), "account", 0, true, s(p, "look"), out),
        "BlocksCartIcon" => {
            let count = cx.page.chrome.map_or(0, |c| c.base.cart_count);
            header_icon(s(p, "id"), "cart", count, p.get("showCount") != Some(&Json::Bool(false)), s(p, "look"), out)
        }
        "BlocksMobileMenu" => header_menu::mobile_menu(p, cx, out),
        "KitMarketPicker" => header_kit::market_picker(p, cx, out),
        "KitDropdown" => header_kit::dropdown(p, cx, out),
        "KitMenuRow" => header_kit::menu_row(p, cx, out),
        _ => cx.skip(kind),
    }
}

// ---- class strings (blocks-header-float-styles.ts, blocks-header-styles.ts) ----

pub(super) mod float {
    const CARD: &str = "in-data-float:border! in-data-float:border-solid! in-data-float:border-(--bk-edge)! in-data-float:bg-(--bk-raised)! in-data-float:shadow-(--bk-float)!";
    pub const HEADER: &str = "[--bk-float:0_1rem_2.5rem_-0.75rem_rgb(10_10_10/0.2)] in-data-[theme=dark]:[--bk-float:inset_0_0.0625rem_0_rgb(255_255_255/0.08),0_1rem_2.5rem_-0.5rem_rgb(0_0_0/0.7)] [--bk-raised:var(--muted)] in-data-[theme=dark]:[--bk-raised:color-mix(in_srgb,var(--foreground)_3.5%,var(--muted))] [--bk-edge:color-mix(in_srgb,var(--foreground)_15%,transparent)] [--bk-glass:color-mix(in_srgb,var(--muted)_86%,transparent)] in-data-[theme=dark]:[--bk-glass:color-mix(in_srgb,color-mix(in_srgb,var(--foreground)_3%,var(--background))_68%,transparent)] pointer-events-none mt-6! bg-transparent! px-2 md:px-3 [&.sticky]:top-6! [body:has(>.sticky.top-0.z-50)_&.sticky]:top-15! [&>div]:pointer-events-auto [&>div]:mx-auto! [&>div]:flex [&>div]:min-h-14 [&>div]:max-w-[min(100%,calc(var(--bk-wide,90rem)+1.5rem))] [&>div]:items-center [&>div]:px-2 md:[&>div]:min-h-15 md:[&>div]:px-5 lg:data-scrolled:[&>div]:max-w-[min(calc(100%-2rem),60rem)] [&>div]:before:absolute [&>div]:before:inset-0 [&>div]:before:-z-10 [&>div]:before:rounded-[calc(var(--radius)*1.5)] [&>div]:before:border [&>div]:before:border-solid [&>div]:before:border-[color-mix(in_srgb,var(--primary)_28%,transparent)] [&>div]:before:bg-(--bk-glass) [&>div]:before:shadow-(--bk-float) [&>div]:before:backdrop-blur-xl [&>div]:before:backdrop-saturate-150 [&>div]:before:content-[''] motion-safe:[&>div]:transition-[max-width] motion-safe:[&>div]:duration-[360ms] motion-safe:[&>div]:ease-[cubic-bezier(0.22,1,0.36,1)]";
    pub const BUTTON: &str = "in-data-float:size-10";
    pub const LINK: &str = "in-data-float:min-h-[2.375rem] in-data-float:text-(--muted-foreground)! in-data-float:normal-case! in-data-float:font-medium! in-data-float:hover:text-(--primary)! in-data-float:aria-expanded:text-(--primary)!";
    pub const PANEL_CLIP: &str = "in-data-float:rounded-[inherit]";
    pub const PANEL_BOX: &str = "in-data-float:max-w-none in-data-float:p-6";
    pub const PANEL_INNER: &str = "in-data-float:py-0";
    pub const ROW: &str = "in-data-float:rounded-[0.625rem] in-data-float:border-l-0 in-data-float:pr-3 in-data-float:text-[0.9375rem] in-data-float:hover:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)] in-data-float:hover:text-(--primary)! in-data-float:focus-visible:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]";
    pub const ALL: &str = "in-data-float:font-(family-name:--font-body) in-data-float:text-[0.9375rem] in-data-float:font-semibold";
    pub const PREVIEW_GRID: &str = "in-data-float:gap-3";
    pub const PREVIEW_MEDIA: &str = "in-data-float:in-data-[theme=dark]:[&>img]:mix-blend-normal";
    pub const CLOSE: &str = "in-data-float:bg-(--background)! in-data-float:hover:bg-(--foreground)!";
    pub const DRAWER_HEAD: &str = "in-data-float:mb-4! in-data-float:[&>div]:flex";
    pub const DRAWER_SUB: &str = "in-data-float:flex in-data-float:min-h-11 in-data-float:items-center";
    pub fn panel() -> String {
        format!("in-data-float:top-[calc(100%+0.5rem)] in-data-float:rounded-[calc(var(--radius)*2)] {CARD}")
    }
    pub fn dropdown() -> String {
        format!("in-data-float:rounded-[calc(var(--radius)*1.5)] {CARD}")
    }
    pub fn search() -> &'static str {
        CARD
    }
    pub fn drawer() -> String {
        format!("in-data-float:inset-y-auto in-data-float:top-2 in-data-float:left-2 in-data-float:h-[calc(100dvh-5.5rem)] in-data-float:rounded-[calc(var(--radius)*2)] md:in-data-float:h-[calc(100dvh-1rem)] {CARD}")
    }
}

pub(super) const HEADER_CREST: &str = "rounded-t-[clamp(1rem,1.578vw,1.875rem)] data-scrolled:rounded-t-none data-scrolled:shadow-[0_0.375rem_1.25rem_color-mix(in_srgb,var(--foreground)_12%,transparent)] motion-safe:transition-[border-radius,box-shadow] motion-safe:duration-[360ms]";
pub(super) const HEADER_LIP: &str = "pointer-events-none absolute inset-x-0 top-full h-[clamp(1rem,1.578vw,1.875rem)] [--bk-line:color-mix(in_srgb,var(--foreground)_18%,transparent)] [--bk-lip:0rem] in-data-scrolled:[--bk-lip:clamp(1rem,1.578vw,1.875rem)] motion-safe:transition-[--bk-lip] motion-safe:duration-[440ms] motion-safe:delay-75 [background:radial-gradient(circle_var(--bk-lip)_at_100%_100%,transparent_0_calc(var(--bk-lip)-0.0625rem),var(--bk-line)_calc(var(--bk-lip)-0.0625rem)_var(--bk-lip),var(--background)_var(--bk-lip))_left_top/var(--bk-lip)_100%_no-repeat,radial-gradient(circle_var(--bk-lip)_at_0_100%,transparent_0_calc(var(--bk-lip)-0.0625rem),var(--bk-line)_calc(var(--bk-lip)-0.0625rem)_var(--bk-lip),var(--background)_var(--bk-lip))_right_top/var(--bk-lip)_100%_no-repeat,linear-gradient(var(--bk-line),var(--bk-line))_center_top/calc(100%-var(--bk-lip)*2)_0.0625rem_no-repeat]";

/// `HEADER_BUTTON`.
pub(super) fn header_button() -> String {
    format!("relative inline-flex size-9 shrink-0 cursor-pointer list-none items-center justify-center rounded-full border-0! bg-transparent! p-0! text-(--foreground)! no-underline transition-colors hover:bg-(--foreground)! hover:text-(--background)! aria-expanded:bg-(--foreground)! aria-expanded:text-(--background)! [&::-webkit-details-marker]:hidden {}", float::BUTTON)
}

const CART_COUNT: &str = "absolute top-0.5 right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-(--primary) px-[0.1875rem] text-[0.625rem] leading-none font-semibold text-(--primary-foreground) empty:hidden";

mod search_panel {
    pub fn dialog() -> String {
        format!("mx-auto! mt-10! mb-0! max-h-[calc(100dvh-5rem)] w-[calc(100%-4rem)] max-w-[90rem] overflow-hidden rounded-[calc(var(--radius)*2)] border-0 bg-(--background) p-0 text-(--foreground) shadow-[0_1.5rem_4rem_rgb(0_0_0/18%)] backdrop:bg-black/40 open:flex open:flex-col max-md:mt-6! max-md:w-[calc(100%-2rem)] motion-safe:transition-[opacity,scale,translate] motion-safe:duration-300 starting:-translate-y-2 starting:scale-[0.98] starting:opacity-0 {}", super::float::search())
    }
    pub const FORM: &str = "relative flex shrink-0 items-center gap-3 border-0 border-b border-solid border-(--border) pt-8 pr-16 pb-6 pl-8 max-md:pl-5";
    pub const INPUT: &str = "h-auto! min-w-0 flex-1 border-0! bg-transparent! p-0! text-xl! text-(--foreground)! shadow-none! outline-none! placeholder:text-(--muted-foreground)";
    pub fn close() -> String {
        format!("absolute! top-4 right-4 size-10! shadow-[inset_0_0_0_0.0625rem_var(--border)]! {}", super::float::CLOSE)
    }
    pub const BODY: &str = "min-h-0 overflow-y-auto p-8 max-md:p-5";
}

// ---- BlocksHeader ----

/// The Header section: `BlocksSectionFrame` as `<header>` with the header's classes, its content
/// laid out like a group, and `BlocksHeaderState`'s span when it crests or floats.
fn header(p: &Props, cx: Cx<'_>, out: &mut String) {
    if p.get("content").is_none_or(Json::is_null) {
        cx.skip("BlocksHeader:default-content");
        return;
    }
    if s(p, "customCss").is_some_and(|c| !c.trim().is_empty()) {
        cx.skip("BlocksHeader:customCss");
        return;
    }
    if p.get("backgroundImage").and_then(|i| i.get("url")).and_then(Json::as_str).is_some_and(|u| !u.is_empty()) {
        cx.skip("BlocksHeader:backgroundImage");
        return;
    }
    if s(p, "entranceAnimation").is_some_and(|a| a != "none") {
        cx.skip("BlocksHeader:entranceAnimation");
        return;
    }
    if s(p, "tone").is_some() || truthy(p, "href") {
        cx.skip("BlocksHeader:tone-or-link");
        return;
    }
    let crest = truthy(p, "crest");
    let floats = truthy(p, "float");
    let class = [
        if p.get("sticky") != Some(&Json::Bool(false)) { "sticky top-0 z-40" } else { "" },
        if p.get("divider") != Some(&Json::Bool(false)) && !crest && !floats { "border-0 border-b border-solid border-(--border)" } else { "" },
        if floats {
            float::HEADER
        } else if crest {
            HEADER_CREST
        } else {
            ""
        },
    ]
    .join(" ");
    let c = super::html::colours(p);
    let fill = super::html::hex_colour(c.and_then(|c| c.get("background")));
    let mut st: Style = super::html::colour_vars(c);
    if let Some(f) = &fill {
        st.put("backgroundColor", f);
    }
    out.push_str(&format!(
        "<header{} data-slot=\"blocks-header\" data-bk-root=\"\"{} class=\"{}\"{}>",
        attr("data-block-id", s(p, "id")),
        if floats { " data-float=\"\"" } else { "" },
        esc(&format!("relative bg-(--background) {} {class}", bk::BODY)),
        st.attr()
    ));
    let (outer, inner) = section_layout(p);
    out.push_str(&format!("<div class=\"relative\"><div class=\"{}\"{}>", esc(&outer.class), outer.style.attr()));
    slot(p.get("content"), "div", Some(&inner.class), Some(&inner.style), cx, out);
    out.push_str("</div></div>");
    if crest || floats {
        let lip = p.get("crest") == Some(&Json::Bool(true)) && !floats;
        out.push_str(&format!("<span aria-hidden=\"true\" class=\"{}\"></span>", esc(if lip { HEADER_LIP } else { "hidden" })));
    }
    out.push_str("</header>");
}

// ---- BlocksLogo ----

fn rem16(px: f64) -> String {
    format!("{}rem", fixed4(px / 16.0))
}

/// A number prop the way `Math.min`/`||` read it; None (and a hand-back) for other shapes.
fn num_prop(p: &Props, k: &str, cx: Cx<'_>, why: &str) -> Option<f64> {
    match p.get(k) {
        None | Some(Json::Null) => None,
        Some(Json::Number(x)) => x.as_f64(),
        Some(_) => {
            cx.skip(why);
            None
        }
    }
}

fn logo(p: &Props, cx: Cx<'_>, out: &mut String) {
    const BOXED: &str = "h-(--logo-h) w-(--logo-w) max-w-none object-contain md:h-(--logo-h-md) md:w-(--logo-w-md)";
    const ON_DARK: &str = "hidden! [:root[data-theme=dark]_&]:block! [@media(prefers-color-scheme:dark){:root:not([data-theme])_&}]:block!";
    const ON_LIGHT: &str = "[:root[data-theme=dark]_&]:hidden! [@media(prefers-color-scheme:dark){:root:not([data-theme])_&}]:hidden!";
    let resolved = brand(cx);
    let image_url = p.get("image").and_then(|i| i.get("url")).and_then(Json::as_str).unwrap_or("");
    let image_alt = p.get("image").and_then(|i| i.get("alt")).and_then(Json::as_str).unwrap_or("");
    let src = if !image_url.is_empty() { image_url } else { resolved.and_then(|b| b.logo_url.as_deref()).unwrap_or("") };
    let name = resolved.map_or("", |b| b.name.as_str());
    let width = num_prop(p, "logoWidth", cx, "BlocksLogo:logoWidth").filter(|w| *w != 0.0 && !w.is_nan());
    let height = num_prop(p, "logoHeight", cx, "BlocksLogo:logoHeight").filter(|h| *h != 0.0 && !h.is_nan());
    let phone = num_prop(p, "phoneWidth", cx, "BlocksLogo:phoneWidth").filter(|h| *h != 0.0 && !h.is_nan());
    let wide = width.unwrap_or(140.0).min(400.0).max(40.0);
    let small = phone.map_or(wide, |w| w.min(400.0).max(40.0));
    let boxed = height.is_some() || phone.is_some();
    let mut style = Style::new();
    if boxed {
        style.put("--logo-w", &rem16(small));
        style.put("--logo-w-md", &rem16(wide));
        style.put("--logo-h", &height.map_or("auto".into(), |h| rem16(h * small / wide)));
        style.put("--logo-h-md", &height.map_or("auto".into(), rem16));
    } else {
        style.put("width", &rem16(wide));
    }
    let look = if boxed { BOXED } else { "h-auto" };
    let dark_image = p.get("darkImage").and_then(|i| i.get("url")).and_then(Json::as_str).unwrap_or("");
    let dark = if !dark_image.is_empty() {
        dark_image
    } else if !image_url.is_empty() {
        ""
    } else {
        resolved.and_then(|b| b.logo_dark_url.as_deref()).unwrap_or("")
    };
    out.push_str(&format!(
        "<a{} href=\"/\"{} class=\"{}\">",
        attr("data-block-id", s(p, "id")),
        if boxed && !name.is_empty() { attr("aria-label", Some(name)) } else { String::new() },
        esc(&format!("inline-flex self-start no-underline {}", bk::FOCUS))
    ));
    if !src.is_empty() {
        let alt = if image_alt.is_empty() { name } else { image_alt };
        let class = if dark.is_empty() { look.to_string() } else { format!("{look} {ON_LIGHT}") };
        out.push_str(&format!("<img src=\"{}\" alt=\"{}\"{} class=\"{}\"/>", esc(src), esc(alt), style.attr(), esc(&class)));
        if !dark.is_empty() {
            out.push_str(&format!("<img src=\"{}\" alt=\"\" loading=\"lazy\"{} class=\"{}\"/>", esc(dark), style.attr(), esc(&format!("{look} {ON_DARK}"))));
        }
    } else {
        out.push_str(&format!(
            "<span class=\"{}\">{}</span>",
            esc(&format!("{} text-2xl font-bold tracking-tight uppercase", bk::HEADING)),
            esc(if name.is_empty() { "Logo" } else { name })
        ));
    }
    out.push_str("</a>");
}

// ---- header icons ----

/// `BlocksHeaderIcon`. `look` is the block's saved look ('filled', 'trolley'; the search icon
/// passes none).
fn header_icon(id: Option<&str>, kind: &str, count: i64, show_count: bool, look: Option<&str>, out: &mut String) {
    let filled = matches!(look, Some("filled" | "trolley"));
    let trolley = look == Some("trolley");
    let href = match kind {
        "search" => "/search",
        "account" => "/account",
        _ => "/cart",
    };
    let glyph = match kind {
        "search" => "search",
        "account" => "user",
        _ => "bag",
    };
    let label = match kind {
        "search" => "Search".to_string(),
        "account" => "Account".to_string(),
        _ if count > 0 => format!("Cart, {count} {}", if count == 1 { "item" } else { "items" }),
        _ => "Cart".to_string(),
    };
    let class = if filled {
        header_button()
    } else {
        format!("relative inline-flex size-10 shrink-0 items-center justify-center rounded-full text-(--foreground)! no-underline transition-colors hover:bg-(--muted) {}", bk::FOCUS)
    };
    out.push_str(&format!("<a{} href=\"{href}\" aria-label=\"{l}\" title=\"{l}\" class=\"{}\">", attr("data-block-id", id), esc(&class), l = esc(&label)));
    if filled {
        if kind == "cart" && trolley {
            out.push_str(&icon("trolley", 18));
        } else if kind == "cart" {
            out.push_str("<span class=\"inline-flex [&amp;&gt;svg]:size-[1.125rem] [&amp;&gt;svg]:text-inherit!\">");
            out.push_str(&blocks_icon("cart", "size-5"));
            out.push_str("</span>");
        } else {
            out.push_str(&icon(glyph, 20));
        }
        if kind == "cart" && show_count {
            out.push_str(&format!("<span data-cart-count=\"\" class=\"{}\">{}</span>", esc(CART_COUNT), if count > 0 { count.to_string() } else { String::new() }));
        }
    } else {
        out.push_str(&icon(glyph, 20));
        if kind == "cart" && show_count && count > 0 {
            out.push_str(&format!(
                "<span class=\"absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-(--primary) px-1 text-[0.625rem] leading-none font-semibold text-(--primary-foreground)\">{}</span>",
                if count > 99 { "99+".to_string() } else { count.to_string() }
            ));
        }
    }
    out.push_str("</a>");
}

/// `BlocksIcon` with no plate, disc or label, in the text colour: the glyph alone, or "" for an
/// unknown key.
pub(super) fn blocks_icon(name: &str, size_class: &str) -> String {
    match super::header_icons::body(name) {
        Some(body) => format!("<svg data-slot=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" class=\"block shrink-0 text-(--foreground) {size_class}\" aria-hidden=\"true\">{body}</svg>"),
        None => String::new(),
    }
}

/// The search icon: a link to the search page, or `BlocksSearchPanel`'s button and dialog (its
/// ideas and results are drawn by the page script once it opens).
fn search_icon(p: &Props, out: &mut String) {
    if s(p, "opens") != Some("panel") {
        header_icon(s(p, "id"), "search", 0, false, None, out);
        return;
    }
    let placeholder = match p.get("placeholder") {
        Some(Json::String(t)) if !t.is_empty() => t.as_str(),
        _ => "What are you searching for?",
    };
    out.push_str(&format!(
        "<div{} class=\"shrink-0\"><button type=\"button\" aria-label=\"Search\" aria-haspopup=\"dialog\" class=\"{}\">{}</button>",
        attr("data-block-id", s(p, "id")),
        esc(&header_button()),
        icon("search", 22)
    ));
    out.push_str(&format!(
        "<dialog aria-label=\"Search\" class=\"{}\"><form role=\"search\" class=\"{}\" action=\"/search\"><input type=\"text\" enterKeyHint=\"search\" placeholder=\"{}\" aria-label=\"Search\" autoComplete=\"off\" class=\"{}\" name=\"q\" value=\"\"/>",
        esc(&search_panel::dialog()),
        esc(search_panel::FORM),
        esc(placeholder),
        esc(search_panel::INPUT)
    ));
    out.push_str(&format!(
        "<button type=\"button\" aria-label=\"Close search\" class=\"{}\">{}</button></form><div class=\"{}\"></div></dialog></div>",
        esc(&format!("{} {}", header_button(), search_panel::close())),
        icon("close", 18),
        esc(search_panel::BODY)
    ));
}

// ---- the page script ----

/// What the header's client components read beyond the markup, by block id: a search panel's
/// popular searches, brands and products collection; a simple phone menu's links; a bar's preview
/// collection. `items` are the drawn templates' top-level blocks (header and footer groups).
pub fn client_data(items: &[&[Json]], chrome: Option<&super::chrome::Chrome>) -> Json {
    let page = super::Page { browse: None, money_format: None, skips: std::cell::RefCell::new(vec![]), chrome, product: None, pricing: None, content: None };
    let cx = Cx { page: &page, card: None };
    let mut data = serde_json::Map::new();
    fn walk(item: &Json, cx: Cx<'_>, data: &mut serde_json::Map<String, Json>) {
        if super::hidden(item) {
            return;
        }
        let kind = item.get("type").and_then(Json::as_str).unwrap_or("");
        let empty = Props::new();
        let props = item.get("props").and_then(Json::as_object).unwrap_or(&empty);
        let id = s(props, "id").filter(|i| !i.is_empty());
        let links_json = |links: &[Link]| -> Json { Json::Array(links.iter().map(link_json).collect()) };
        match (kind, id) {
            ("BlocksSearchIcon", Some(id)) if s(props, "opens") == Some("panel") => {
                let menu_item = s(props, "menuItem").map(js_trim).unwrap_or("");
                let menu = menu_of(props, cx, false, !menu_item.is_empty());
                let all = menu.map(|m| m.links).unwrap_or_default();
                let brands: Vec<Link> = if menu_item.is_empty() {
                    all
                } else {
                    let want = menu_item.to_lowercase();
                    all.into_iter().find(|l| l.label.to_lowercase() == want).map(|l| l.links).unwrap_or_default()
                };
                let popular: Vec<Json> = js_string(props.get("popular"))
                    .unwrap_or_default()
                    .split(',')
                    .map(|t| js_trim(t).to_string())
                    .filter(|t| !t.is_empty())
                    .map(Json::String)
                    .collect();
                data.insert(
                    id.into(),
                    json!({ "popular": popular, "brands": links_json(&brands), "collection": js_string(props.get("collection")).unwrap_or_default() }),
                );
            }
            ("BlocksMobileMenu", Some(id)) if props.get("rows") != Some(&Json::Bool(true)) => {
                if let Some(m) = menu_of(props, cx, false, false) {
                    data.insert(id.into(), json!({ "title": m.title, "links": links_json(&m.links) }));
                }
            }
            ("BlocksMenu", Some(id)) if s(props, "layout") == Some("row") && props.get("panels") == Some(&Json::Bool(true)) => {
                data.insert(id.into(), json!({ "preview": js_string(props.get("preview")).unwrap_or_default() }));
            }
            _ => {}
        }
        for v in props.values() {
            if let Some(a) = v.as_array() {
                for child in a {
                    if child.get("type").is_some() && child.get("props").is_some() {
                        walk(child, cx, data);
                    }
                }
            }
        }
    }
    for group in items {
        for item in group.iter() {
            walk(item, cx, &mut data);
        }
    }
    Json::Object(data)
}

fn link_json(l: &Link) -> Json {
    json!({ "label": l.label, "href": l.href, "links": l.links.iter().map(link_json).collect::<Vec<_>>() })
}

/// The header blocks' page script, as a JS body (no `<script>` tag): the float / crest state, the
/// search panel (open, close, ideas from `/api/collection-preview`, results from
/// `/api/search/suggest`), both phone drawers, the bar's panels (hover with React's delays,
/// click, keyboard) with its moving line and product preview, the menu button and country picker
/// (close outside / Escape / after a choice), the light and dark row and the footer's folding
/// columns. `data` is `client_data`'s result.
pub fn script(data: &Json) -> String {
    let json = data.to_string().replace('<', "\\u003c").replace("\u{2028}", "\\u2028").replace("\u{2029}", "\\u2029");
    format!("(function(){{var D={json};{}}})();", SCRIPT_BODY)
}

use super::header_script::SCRIPT_BODY;

#[cfg(test)]
#[path = "header_tests.rs"]
mod tests;
