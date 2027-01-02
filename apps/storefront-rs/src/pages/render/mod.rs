//! Whole storefront pages for a store on an imported Shopify (Liquid) theme with Preferences ›
//! Storefront speed (`plainHtml`) on: the Rust side of `apps/storefront/src/lib/plain-html/render.ts`
//! (`renderPlainPage`) and the section loop of `liquid-theme.ts` (`renderLiquidSections`,
//! `liquidLayoutFor`).
//!
//! A page either goes out whole, or comes back as a skip with the reason Next's plain route would
//! give (`x-plain-skip-reason`), and Next draws it: one of our own sections in the template or
//! groups, an app embed that is on, a theme A/B test, a subfolder market. The island apps (Inbox
//! chat, Chatwoot, Pixels, Umami, the market pop-up) are drawn as Next draws them (`islands.rs`),
//! except two cases Rust hands back: `chatwoot-identity` and `experiments` (see there).
//!
//! Local parity runs only (`RS_ALLOW_UNSIGNED=1` and `RS_PAGES_FORCE=1`): the skip reasons are
//! ignored, our own sections are left out, and the reasons go in `x-rs-ignored`, so a store whose
//! Next page is not plain can still be compared section by section.
//!
//! Not ported yet (TODO): `attachImageMedia`'s video posters and small
//! copies on template settings (images it fills come from `SettingData::image`), and the shared
//! page cache (the trace's TTL is sent as `x-rs-cache-ttl` for it).

/// Set by Next's proxy on a page `STOREFRONT_RS_PAGES` sends to Rust: the plain HTML switch is not asked.
pub const RS_PAGE_HEADER: &str = "x-rs-page";

pub mod account;
pub mod blocks;
pub mod document;
pub mod globals;
pub mod help;
pub mod html;
pub mod islands;
pub mod main_product;
pub mod market_links;
pub mod own;
pub mod merchant_ld;
pub mod broken_links;
pub mod policy;
pub mod token_pages;
pub mod thank_you;
pub mod checkout_page;
pub mod product_ld;

use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::theme::bundle::ThemeBundle;
use crate::liquid::theme::lazy_data::{json_value, CacheFill, LazySettingData};
use crate::liquid::theme::render::{google_fonts_href, liquid_placement, section_wrapper, setting_prop_key, LayoutParts, PageRender, SettingValues};
use crate::liquid::theme::settings::{theme_settings_value, DataSettingValues};
use crate::liquid::theme::store::load_theme_bundle;
use crate::liquid::value::{Obj, Value};
use crate::pages::data::cache::DataCache;
use crate::pages::data::db::Tx;
use crate::pages::data::listing::{listing_query, Query};
use crate::pages::data::localization::{market_from_headers, money_format_of, LiquidMarket};
use crate::pages::data::pricing::{is_currency, market_pricing_for};
use crate::pages::data::products::collection_list;
use crate::pages::data::{cart, customer, source, LazyData};
use crate::pages::routes::{kind_of, Form, Kind};
use crate::{AnyErr, AppState};
use axum::body::Body;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::Response;
use crate::liquid::drops::globals::{resource_globals, PageResource};
use globals::{page_globals, Loaded, PageAbout};
use serde_json::Value as Json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use uuid::Uuid;

/// `COLLECTION_PER_PAGE` (storefront data/collections.ts): Next's 404 past the last page.
const COLLECTION_PER_PAGE: i64 = 24;
/// `PAYMENT_TYPES` (liquid-context.ts).
const PAYMENT_TYPES: [&str; 5] = ["upi", "visa", "master", "rupay", "american_express"];
const CART_COOKIE: &str = "wc_cart";
/// The Cart drawer app's preview link cookie (`CART_PREVIEW_COOKIE`, cart-upsell-request.ts).
const CART_PREVIEW_COOKIE: &str = "wc_cart_preview";
const CONSENT_COOKIE: &str = "wc_consent";
const THEME_COOKIE: &str = "theme";
const NONCE_HEADER: &str = "x-nonce";
const CONSENT_PENDING_HEADER: &str = "x-consent-pending";
const EDGE_CACHE_HEADER: &str = "x-edge-cache-control";
const NO_STORE: &str = "private, no-cache, no-store, max-age=0";
/// `STOREFRONT_EAGER_SECTIONS`: template sections drawn above the fold.
fn eager_sections() -> usize {
    std::env::var("STOREFRONT_EAGER_SECTIONS").ok().and_then(|v| v.parse().ok()).unwrap_or(html::DEFAULT_EAGER_SECTIONS)
}

/// Parity mode: skip reasons ignored (only with unsigned requests allowed, never in production).
fn forced() -> bool {
    static F: OnceLock<bool> = OnceLock::new();
    *F.get_or_init(|| {
        let on = |k: &str| std::env::var(k).ok().as_deref() == Some("1");
        on("RS_PAGES_FORCE") && on("RS_ALLOW_UNSIGNED")
    })
}

/// The embeds our apps ship (`appEmbedSourcesForStore`), from `generated/app-embeds.json`
/// (`gen_static.ts`, from `commerce.blocks.config.ts`): app id, embed type, on by default, and
/// the page kinds each draws on (`drawsOn`).
const APP_EMBEDS_JSON: &str = include_str!("generated/app-embeds.json");

struct AppEmbed {
    app: String,
    kind: String,
    default_on: bool,
    /// None: every page (`'every-page'`, or a value we cannot read: the safe side).
    draws_on: Option<Vec<String>>,
    /// The page draws it itself (`PLAIN_EMBEDS`, plain-html/embeds.ts): never a reason to skip.
    plain: bool,
}

fn app_embeds() -> &'static [AppEmbed] {
    static E: OnceLock<Vec<AppEmbed>> = OnceLock::new();
    E.get_or_init(|| {
        let list: Vec<Json> = serde_json::from_str(APP_EMBEDS_JSON).expect("app-embeds.json");
        list.iter()
            .map(|e| AppEmbed {
                app: e["app"].as_str().unwrap_or_default().to_string(),
                kind: e["type"].as_str().unwrap_or_default().to_string(),
                default_on: e["enabledByDefault"].as_bool().unwrap_or(false),
                draws_on: e["drawsOn"].as_array().map(|a| a.iter().filter_map(|k| k.as_str().map(str::to_string)).collect()),
                plain: e["plain"].as_bool().unwrap_or(false),
            })
            .collect()
    })
}

/// The page kind as `StorefrontPageKind` names it (`@commerce/plugins`).
fn page_kind_name(kind: &Kind) -> &'static str {
    match kind {
        Kind::Home => "home",
        Kind::Page(_) => "page",
        Kind::Product(_) => "product",
        Kind::Collection(_) => "collection",
        Kind::Collections => "collections",
        Kind::Search => "search",
        Kind::Cart => "cart",
        Kind::Blog(_) => "blog",
        Kind::Article(..) => "article",
        Kind::NotFound => "not-found",
        // A policy is a content page as far as embeds go (render.ts).
        Kind::Policy(_) => "page",
        // The Help page counts as a content page too: an embed that draws on content pages hands
        // it back (React draws every embed on it).
        Kind::Help => "page",
        // So do the emailed-link pages and the order lookup (React draws every embed on them).
        Kind::Token(_) => "page",
        // The Orders page too: React draws every embed on the account pages.
        Kind::Account => "page",
        Kind::AccountOrder(_) | Kind::AccountForm(..) | Kind::AccountRequest(..) => "page",
        Kind::AccountStoreCredit | Kind::AccountAddresses | Kind::AccountPage(_) => "page",
        // The thank-you page too: the store layout draws every embed around the checkout.
        Kind::ThankYou(_) | Kind::Invoice(_) | Kind::Balance(_) => "page",
    }
}

/// `embedOnFor(resolveAppEmbeds(...), kind)`: an installed app's embed that is on (the theme's
/// switch, else its default) and draws on this kind of page.
fn embed_on_for(installed: &[String], theme_embeds: Option<&Json>, kind: &str) -> bool {
    app_embeds().iter().any(|e| {
        !e.plain
            // On a product page these draw inside the buy box, which the page writes itself
            // (`MAIN_PRODUCT_EMBEDS`): it draws them, or hands back.
            && !(kind == "product" && MAIN_PRODUCT_EMBEDS.contains(&e.kind.as_str()))
            // On a listing these draw nothing (`LISTING_SILENT_EMBEDS`, embeds.ts).
            && !(kind == "collection" && LISTING_SILENT_EMBEDS.contains(&e.kind.as_str()))
            // The EMI embed draws nothing itself: on a listing only its "on cards" line shows
            // (`emiPlacement(theme).onCards`), which these cards do not write yet.
            && !(kind == "collection" && e.kind == EMI_EMBED_KIND && !emi_on_cards(theme_embeds))
            // The search page and the cart draw these only on product cards (the EMI line, the
            // tier cards' nudge) and cart lines: Rust draws a search page with no products and an
            // empty cart only (`own::search`, `own::cart`), and hands back the rest.
            && !((kind == "search" || kind == "cart") && MAIN_PRODUCT_EMBEDS.contains(&e.kind.as_str()))
            && embed_enabled(e, installed, theme_embeds)
            && e.draws_on.as_ref().is_none_or(|k| k.iter().any(|k| k == kind))
    })
}

/// The EMI & pay later app's embed (`EMI_EMBED`, emi-embed.ts).
const EMI_EMBED_KIND: &str = "emi-pay-later/Offers";

/// `emiPlacement(theme).onCards`: the embed is on and its "On product cards" is not `false`.
fn emi_on_cards(theme_embeds: Option<&Json>) -> bool {
    let state = theme_embeds.and_then(|t| t.get(EMI_EMBED_KIND));
    state.and_then(|s| s.get("enabled")) == Some(&Json::Bool(true)) && state.and_then(|s| s.pointer("/settings/onCards")) != Some(&Json::Bool(false))
}

/// App embeds that draw inside the buy box on a product page (`MAIN_PRODUCT_EMBEDS`, page.ts).
const MAIN_PRODUCT_EMBEDS: [&str; 2] = ["quantity-breaks/Offer", "emi-pay-later/Offers"];

/// App embeds that draw nothing on a collection page (`LISTING_SILENT_EMBEDS`, embeds.ts).
const LISTING_SILENT_EMBEDS: [&str; 1] = ["quantity-breaks/Offer"];

fn is_main_product(item: &Json) -> bool {
    item.get("type").and_then(Json::as_str) == Some("MainProduct")
}

/// An installed app's embed that is on: the theme's switch, else its default.
fn embed_enabled(e: &AppEmbed, installed: &[String], theme_embeds: Option<&Json>) -> bool {
    installed.iter().any(|a| *a == e.app) && theme_embeds.and_then(|t| t.get(&e.kind)).and_then(|t| t.get("enabled")).and_then(Json::as_bool).unwrap_or(e.default_on)
}

/// The embeds this page draws itself (`plainEmbeds` in render.ts), in app order, as HTML for after
/// the footer.
async fn plain_embeds(tx: &Tx<'_>, installed: &[String], theme_settings: &Json) -> Result<String, AnyErr> {
    let mut out = String::new();
    for e in app_embeds().iter().filter(|e| e.plain && embed_enabled(e, installed, theme_settings.get("appEmbeds"))) {
        if e.kind == crate::pages::reviews_tab::FLOATING_TAB {
            use crate::pages::reviews_tab as tab;
            let raw = tab::resolved_props(theme_settings);
            let data = match crate::pages::data::reviews::load(tx).await? {
                Some(app) => tab::load(tx, &app, tab::min_rating(&raw)).await?,
                None => None,
            };
            out.push_str(&tab::tab_html(&tab::tab_props(&raw), data.as_ref()));
        }
    }
    Ok(out)
}

/// What one request asks for, with what `main.rs` already resolved.
pub struct PageRequest<'a> {
    pub store: Uuid,
    pub origin: &'a str,
    pub path: &'a str,
    pub query: &'a str,
    pub headers: &'a HeaderMap,
    pub market: Option<Uuid>,
    pub catalog: Option<Uuid>,
}

/// The answer for a storefront page path: the page, or a 404 that says why Next must draw it.
/// None when the path is not a storefront page.
pub async fn route(st: &AppState, req: &PageRequest<'_>) -> Option<Result<Response, AnyErr>> {
    // Our wishlist page (`/pages/wishlist`, also `/wishlist`'s target): the server sends only a
    // "Loading" line and the browser fills the list from the saved handles with our own
    // `ProductCard` (`WishlistGrid`), which no plain writer or island draws yet.
    if is_wishlist(req.path) {
        return Some(Ok(skipped("own:wishlist")));
    }
    // The Loyalty app's landing page (`/pages/rewards`): Next's own page, its member view React's.
    if req.path.strip_suffix('/').unwrap_or(req.path).eq_ignore_ascii_case("/pages/rewards") {
        return Some(Ok(skipped("own:rewards")));
    }
    let kind = kind_of(req.path)?;
    Some(match render(st, req, kind).await {
        // A path whose page does not exist gets the theme's 404 page with status 404, counted
        // for the Broken links tab (`renderPlainPage` / `noteNotFoundRequest`). When that page
        // cannot be drawn plain, Next draws (and counts) it.
        Ok(Err("not-found")) => match render(st, req, Kind::NotFound).await {
            Ok(Ok(res)) => {
                broken_links::note(&st.pool, req.store, req.path, header_str(req.headers, "referer"));
                Ok(res)
            }
            Ok(Err(_)) => Ok(skipped("not-found")),
            Err(e) => Err(e),
        },
        Ok(Ok(res)) => Ok(res),
        Ok(Err(reason)) => Ok(skipped(reason)),
        Err(e) => Err(e),
    })
}

/// `/pages/wishlist` (any case, with or without a trailing slash), and `/wishlist`, which Next
/// redirects there.
fn is_wishlist(path: &str) -> bool {
    let p = path.strip_suffix('/').unwrap_or(path).to_ascii_lowercase();
    p == "/pages/wishlist" || p == "/wishlist"
}

fn skipped(reason: &str) -> Response {
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "text/plain")
        .header("x-plain-skip-reason", reason)
        .body(Body::from("Not found"))
        .unwrap()
}

fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')).find_map(|c| {
        let (k, v) = c.trim().split_once('=')?;
        (k == name).then_some(v)
    })
}

/// `StoreChrome` on a checkout page: the theme's part kept, hidden.
fn chrome_hidden(part: &str) -> String {
    format!("<div class=\"hidden\" hidden=\"\">{part}</div>")
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

/// `newNonce`: 16 random bytes, base64url. `RandomState` keys come from the OS.
fn new_nonce() -> String {
    use base64::Engine as _;
    use std::hash::{BuildHasher, Hasher};
    let mut bytes = Vec::with_capacity(16);
    for i in 0..2u8 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u8(i);
        h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos()));
        bytes.extend_from_slice(&h.finish().to_le_bytes());
    }
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// One template row's visible top-level items (`templateSections`: hidden ones left out).
fn template_items(sections: &Json) -> Vec<Json> {
    sections
        .get("content")
        .and_then(Json::as_array)
        .map(|a| a.iter().filter(|i| i.pointer("/props/_hidden") != Some(&Json::Bool(true))).cloned().collect())
        .unwrap_or_default()
}

fn item_type(item: &Json) -> &str {
    item.get("type").and_then(Json::as_str).unwrap_or("")
}

/// Our own sections a plain page draws anywhere in a template (`OWN_SECTIONS`, render.ts).
const OWN_SECTIONS: [&str; 1] = ["ImageBanner"];

/// JavaScript falsiness of a JSON value.
fn falsy(v: &Json) -> bool {
    match v {
        Json::Null => true,
        Json::Bool(b) => !b,
        Json::Number(n) => n.as_f64() == Some(0.0),
        Json::String(s) => s.is_empty(),
        _ => false,
    }
}

fn is_liquid(item: &Json) -> bool {
    item.get("type").and_then(Json::as_str) == Some("LiquidSection")
}

async fn template_row(tx: &Tx<'_>, theme: Uuid, key: &str, suffix: &str) -> Result<Option<Json>, AnyErr> {
    const SQL: &str = "select sections from theme_template where theme_id = $1 and template = $2 and coalesce(suffix, '') = $3 limit 1";
    if !suffix.is_empty() {
        if let Some(r) = tx.query(SQL, &[&theme, &key, &suffix]).await?.first() {
            return Ok(Some(r.get(0)));
        }
    }
    Ok(tx.query(SQL, &[&theme, &key, &""]).await?.first().map(|r| r.get(0)))
}

/// The page's own row: title, SEO fields, body (pages) and template suffix.
#[derive(Default)]
pub struct Own {
    pub title: String,
    pub seo_title: String,
    pub seo_description: String,
    pub body: String,
    pub suffix: String,
    pub handle: String,
    /// A policy's body (jsonb) and when it last changed.
    pub policy: Option<(Json, chrono::DateTime<chrono::Utc>)>,
}

async fn own_row(tx: &Tx<'_>, kind: &Kind) -> Result<Option<Own>, AnyErr> {
    let s = |r: &tokio_postgres::Row, i: usize| r.get::<_, Option<String>>(i).unwrap_or_default();
    let (sql, args): (&str, Vec<&str>) = match kind {
        Kind::Product(h) => ("select title, seo_title, seo_description, '' , template_suffix, handle from product where handle = $1", vec![h]),
        Kind::Collection(h) => ("select title, seo_title, seo_description, '', template_suffix, handle from collection where handle = $1", vec![h]),
        Kind::Page(h) => (
            "select title, seo_title, seo_description, body::text, template_suffix, handle from page where handle = $1 and published_at is not null",
            vec![h],
        ),
        Kind::Blog(h) => ("select title, seo_title, seo_description, '', template_suffix, handle from blog where handle = $1", vec![h]),
        Kind::Article(b, a) => (
            "select a.title, a.seo_title, a.seo_description, '', a.template_suffix, a.handle from article a join blog b on b.id = a.blog_id where b.handle = $1 and a.handle = $2",
            vec![b, a],
        ),
        Kind::Policy(t) => {
            let rows = tx
                .query("select title, seo_title, seo_description, body, updated_at from page where handle = $1 and published_at is not null", &[t])
                .await?;
            return Ok(rows.first().map(|r| {
                let body: Option<Json> = r.get(3);
                let body = body.unwrap_or(Json::Null);
                Own {
                    title: s(r, 0),
                    seo_title: s(r, 1),
                    seo_description: s(r, 2),
                    body: match &body {
                        Json::String(t) => t.clone(),
                        Json::Null => String::new(),
                        other => other.to_string(),
                    },
                    suffix: String::new(),
                    handle: t.clone(),
                    policy: Some((body, r.get(4))),
                }
            }));
        }
        _ => return Ok(Some(Own::default())),
    };
    let params: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = args.iter().map(|a| a as &(dyn tokio_postgres::types::ToSql + Sync)).collect();
    let rows = tx.query(sql, &params).await?;
    // `/collections/all` without a collection of that handle: every product (`ALL_PRODUCTS`).
    if rows.is_empty() && matches!(kind, Kind::Collection(h) if h == "all") {
        return Ok(Some(Own { title: "All products".into(), handle: "all".into(), ..Own::default() }));
    }
    Ok(rows.first().map(|r| Own {
        title: s(r, 0),
        seo_title: s(r, 1),
        seo_description: s(r, 2),
        body: s(r, 3),
        suffix: s(r, 4),
        handle: s(r, 5),
        policy: None,
    }))
}

/// Each theme's asset texts (`assetText`), kept per theme version.
fn asset_texts(bundle: &ThemeBundle) -> HashMap<String, Arc<str>> {
    static KEPT: OnceLock<Mutex<HashMap<String, (String, HashMap<String, Arc<str>>)>>> = OnceLock::new();
    let kept = KEPT.get_or_init(Default::default);
    if let Some((v, m)) = kept.lock().unwrap().get(&bundle.theme_id) {
        if *v == bundle.version {
            return m.clone();
        }
    }
    let m: HashMap<String, Arc<str>> = bundle.assets.keys().filter_map(|f| bundle.asset_text(f).map(|t| (f.clone(), t))).collect();
    kept.lock().unwrap().insert(bundle.theme_id.clone(), (bundle.version.clone(), m.clone()));
    m
}

/// `loadImportedFiles`, for a theme that calls `file_url`.
async fn imported_files(tx: &Tx<'_>) -> Result<HashMap<String, String>, AnyErr> {
    let rows = tx
        .query(
            "select m.resource, m.source_id, md.url from shopify_import_mapping m join media md on md.id = m.local_id \
             where m.resource in ('media', 'file_name') and md.status <> 'failed'",
            &[],
        )
        .await?;
    let mut out = HashMap::new();
    for r in rows {
        let (resource, source_id, url): (String, String, String) = (r.get(0), r.get(1), r.get(2));
        let last = source_id.split(['?', '#']).next().unwrap_or("").rsplit('/').next().unwrap_or("").to_string();
        let name = crate::pages::data::drops::percent_decode(&last).unwrap_or(last);
        let key = crate::liquid::filters::shopify_assets::imported_file_key(if resource == "file_name" { &source_id } else { &name });
        if !key.is_empty() {
            out.entry(key).or_insert(url);
        }
    }
    Ok(out)
}

/// A drawn section: its wrapper and HTML (`LiquidSectionHtml`).
pub struct Placed {
    pub tag: String,
    pub id: String,
    pub class: String,
    pub html: String,
    /// Our own section drawn as plain HTML (the product buy box): written as it is, unwrapped.
    pub raw: bool,
}

/// `placed` in render.ts.
fn draw(list: &[Placed]) -> String {
    list.iter()
        .map(|s| {
            if s.raw {
                s.html.clone()
            } else {
                format!("<{t} id=\"{}\" class=\"{}\">{}</{t}>", document::escape_html(&s.id), document::escape_html(&s.class), s.html, t = s.tag)
            }
        })
        .collect()
}

struct Group<'a> {
    key: &'a str,
    items: Vec<Json>,
}

/// `renderLiquidSections` for one template: each Liquid section placed, rendered until its data
/// is all there, and passed through the same steps as on Next.
#[allow(clippy::too_many_arguments)]
/// `prefix`: the Liquid market's subfolder (`/ae`, '' for none): each theme section's links move
/// under it last (`finish` → `withMarketPrefix`); our own sections keep theirs (`MarketLinks`
/// moves them in the browser, as on React's page).
#[allow(clippy::too_many_arguments)]
async fn render_group(page: &Arc<PageRender>, fill: &CacheFill<'_>, g: &Group<'_>, nonce: &str, cookie_label: &str, buy_box: Option<&str>, own: &HashMap<usize, String>, base: usize, prefix: &str) -> Vec<Placed> {
    let location = match g.key {
        "header" => "header-group",
        "footer" => "footer-group",
        _ => "template",
    };
    let fold = if location == "template" { eager_sections() } else { usize::MAX };
    let mut out: Vec<Placed> = Vec::new();
    let mut video_before = false;
    let mut index = 0;
    let first_main = g.items.iter().position(is_main_product);
    for (position, item) in g.items.iter().enumerate() {
        if Some(position) == first_main {
            if let Some(html) = buy_box {
                out.push(Placed { tag: String::new(), id: String::new(), class: String::new(), html: html.to_string(), raw: true });
            }
            continue;
        }
        if !is_liquid(item) {
            if let Some(html) = own.get(&(base + position)) {
                out.push(Placed { tag: String::new(), id: String::new(), class: String::new(), html: html.clone(), raw: true });
            }
            continue;
        }
        let props = json_value(item.get("props").unwrap_or(&Json::Null));
        let section = liquid_placement(&page.bundle, &props, location, index);
        index += 1;
        let below = position >= fold;
        // A section with a one-file `.section` (our own themes, converted ones) draws with MiniJinja.
        let (tag, id, class, done) = match crate::jinja::render::draw(page, &section, &props, location, fill).await {
            Some(((tag, id, class), done)) => (tag, id, class, done),
            None => {
                let (tag, id, class) = section_wrapper(&page.bundle, &section.id, &section.kind, location);
                (tag, id, class, page.render_section_complete(&section, fill).await)
            }
        };
        // A video from Files plays its smaller copy, and one without a poster gets its first
        // frame; one query each, only for a section with videos.
        let sources = html::video_sources(&done.html);
        let (sized, posters) = if sources.is_empty() {
            (done.html, HashMap::new())
        } else {
            let small = compact_videos(fill.tx, &sources).await.unwrap_or_default();
            let posters = poster_addresses(fill.tx, &sources, &small).await.unwrap_or_default();
            (html::with_compact_videos(&done.html, &small), posters)
        };
        let parked = html::reveal_consent_early(&html::defer_theme_scripts(&sized), nonce);
        let folded = if below { html::below_the_fold(&parked) } else { html::without_video_covers(&parked) };
        let lcp = location == "template" && !below && !video_before;
        let mut placed = html::compact_theme_html(&html::with_video_posters(&folded, &posters, lcp, nonce));
        video_before |= placed.to_ascii_lowercase().contains("<video");
        let kind = item.pointer("/props/sectionType").and_then(Json::as_str).unwrap_or("");
        if kind == "footer" && item.pointer(&format!("/props/{}", "_cookieSettingsLink")) != Some(&Json::Bool(false)) {
            placed = html::with_cookie_settings_link(&placed, cookie_label);
        }
        if !prefix.is_empty() {
            placed = market_links::with_market_prefix(&placed, prefix);
        }
        out.push(Placed { tag, id, class, html: placed, raw: false });
    }
    out
}

/// At most this many addresses per lookup (`MAX_LOOKUP`).
const MAX_LOOKUP: usize = 50;
/// A video poster's width when it has sized copies (`POSTER_PICK_WIDTH`).
const POSTER_PICK_WIDTH: i64 = 1280;

fn wanted(urls: &[String]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    urls.iter().filter(|u| seen.insert(u.as_str())).take(MAX_LOOKUP).cloned().collect()
}

/// `compactVideosByUrl`: each video's smaller copy the worker made.
async fn compact_videos(tx: &Tx<'_>, urls: &[String]) -> Result<HashMap<String, String>, AnyErr> {
    let rows = tx.query("select url, compact_url from media where url = any($1) and compact_url is not null", &[&wanted(urls)]).await?;
    Ok(rows.into_iter().map(|r| (r.get(0), r.get(1))).collect())
}

/// `posterAddresses`: each video's poster (its 1280 WebP copy when it has one), by the video's
/// address and its smaller copy's.
async fn poster_addresses(tx: &Tx<'_>, urls: &[String], small: &HashMap<String, String>) -> Result<HashMap<String, String>, AnyErr> {
    let rows = tx
        .query(
            "select v.url, p.url, p.variants from media v join media p on p.id = v.poster_media_id where v.url = any($1)",
            &[&wanted(urls)],
        )
        .await?;
    let mut out = HashMap::new();
    for r in rows {
        let (video, poster, variants): (String, String, Option<Json>) = (r.get(0), r.get(1), r.get(2));
        // `pickVariantUrls`: the narrowest copy at least that wide, else the widest.
        let picked = variants.as_ref().and_then(Json::as_object).and_then(|v| {
            let mut widths: Vec<i64> = v.keys().filter_map(|k| k.parse().ok()).collect();
            widths.sort_unstable();
            let w = widths.iter().find(|w| **w >= POSTER_PICK_WIDTH).or(widths.last())?;
            v.get(&w.to_string())?.get("webp")?.as_str().map(str::to_string)
        });
        let url = picked.unwrap_or(poster);
        if let Some(copy) = small.get(&video) {
            out.insert(copy.clone(), url.clone());
        }
        out.insert(video, url);
    }
    Ok(out)
}

/// What the store row holds for a page.
struct StoreRow {
    name: String,
    prefs: Json,
    apps: Vec<String>,
    /// `store.apps` as parsed (`parseAppsSettings`), for the island apps.
    parsed_apps: islands::Apps,
    /// `store.apps` as saved (the Blocks theme's blocks read app settings from it).
    raw_apps: Json,
    email: Option<String>,
    phone: Option<String>,
}

async fn store_row(tx: &Tx<'_>, store: Uuid) -> Result<Option<StoreRow>, AnyErr> {
    let rows = tx.query("select name, preferences, apps, contact_email, contact_phone from store where id = $1", &[&store]).await?;
    Ok(rows.first().map(|r| {
        let apps: Option<Json> = r.get(2);
        let parsed_apps = islands::Apps::parse(apps.as_ref());
        StoreRow {
            name: r.get(0),
            prefs: r.get::<_, Option<Json>>(1).unwrap_or(Json::Null),
            apps: parsed_apps.installed.clone(),
            parsed_apps,
            raw_apps: apps.clone().unwrap_or(Json::Null),
            email: r.get(3),
            phone: r.get(4),
        }
    }))
}

/// The page, or the reason Next draws it.
async fn render(st: &AppState, req: &PageRequest<'_>, kind: Kind) -> Result<Result<Response, &'static str>, AnyErr> {
    let started = Instant::now();
    let force = forced();
    let mut ignored: Vec<&'static str> = Vec::new();
    // A policy has no template of its own: only the header and footer groups are the theme's.
    // A policy and the collections list have no template of their own (`template_key` none).
    let no_template = matches!(kind, Kind::Policy(_) | Kind::Collections | Kind::Help | Kind::Token(_) | Kind::Account | Kind::AccountOrder(_) | Kind::AccountForm(..) | Kind::AccountRequest(..) | Kind::AccountStoreCredit | Kind::AccountAddresses | Kind::AccountPage(_) | Kind::ThankYou(_) | Kind::Invoice(_) | Kind::Balance(_));
    let Some(template_key) = kind.template_key().or(no_template.then_some("page")) else { return Ok(Err("own-section")) };
    // A market needs Next's market headers. One with a single country and language has no Liquid
    // market (`liquidMarketFor`'s NO_MARKET) but still prices in its currency. In a subfolder market
    // (`/ae`, `x-market-prefix`) an imported theme's links move under the prefix (`render_group`,
    // the layout's parts) and our own blocks' links move in the browser (`MarketLinks`).
    let market: Option<LiquidMarket> = match req.market {
        None => None,
        Some(_) => match market_from_headers(|k| header_str(req.headers, k).map(str::to_string)) {
            Some(m) => Some(m),
            None if header_str(req.headers, "x-market-id").is_some_and(|v| !v.is_empty()) => None,
            None => return Ok(Err("market")),
        },
    };
    let client = st.pool.get().await?;
    let tx = Tx::begin(&client, req.store, req.catalog).await?;
    let mut visit = None;
    let mut discovery = None;
    let out = render_in(&tx, &client, &st.pool, &st.secret, req, kind, template_key, market, force, &mut ignored, started, &mut visit, &mut discovery).await;
    tx.end().await;
    // The thank-you page's Search & discovery order (`recordDiscoveryOrder` in Next's `after()`).
    if let (Ok(Ok(_)), Some(v)) = (&out, discovery) {
        tokio::spawn(note_discovery_order(st.pool.clone(), req.store, v));
    }
    // A deal's A/B test visit, noted only when this page goes out (Next's `after()`).
    if let (Ok(Ok(_)), Some(v)) = (&out, visit) {
        let ip = crate::feeds::ratelimit::client_ip(Some(req.headers));
        tokio::spawn(note_deal_visit(st.pool.clone(), req.store, v, ip));
    }
    out
}

/// `productBreaks`' visit note: one row per visitor per deal a day at most, and at most 30 new
/// visitors a day per deal from one address (`visitAllowed`, the same Redis keys as Next's; a
/// limiter that cannot be reached lets the visit through), then `recordDealVisit`.
async fn note_deal_visit(pool: deadpool_postgres::Pool, store: Uuid, v: main_product::breaks::Visit, ip: String) {
    const DAY_MS: i64 = 24 * 60 * 60 * 1000;
    let deal = format!("{store}:{}", v.deal_id);
    let allowed = async {
        use crate::feeds::ratelimit::hit;
        if !hit(format!("ratelimit:qb-visit:{deal}:{}", v.visitor), 1, DAY_MS).await?.ok {
            return Ok::<bool, AnyErr>(false);
        }
        Ok(hit(format!("ratelimit:qb-visit:ip:{deal}:{ip}"), 30, DAY_MS).await?.ok)
    }
    .await
    .unwrap_or(true);
    if !allowed {
        return;
    }
    let r: Result<(), AnyErr> = async {
        let c = pool.get().await?;
        crate::actions::db::write_tx!(&c, store, None, |tx| async {
            tx.execute(
                &format!(
                    "insert into quantity_break_ab_visit (id, store_id, deal_id, test_id, visitor_id, arm) \
                     values ({}, $1, $2, $3::text::uuid, $4, $5) on conflict (store_id, test_id, visitor_id) do nothing",
                    crate::actions::NEW_ID
                ),
                &[&store, &v.deal_id, &v.test_id, &v.visitor, &v.arm],
            )
            .await?;
            Ok::<(), AnyErr>(())
        })
    }
    .await;
    if let Err(e) = r {
        eprintln!("could not note a deal test visit: {e}");
    }
}

/// `recordDiscoveryOrder`: a failure is logged and dropped, as Next does.
async fn note_discovery_order(pool: deadpool_postgres::Pool, store: Uuid, visitor: String) {
    let r: Result<(), AnyErr> = async {
        let c = pool.get().await?;
        crate::actions::db::write_tx!(&c, store, None, |tx| async {
            crate::actions::visitor::record_discovery_checkout(&tx, &visitor).await?;
            Ok::<(), AnyErr>(())
        })
    }
    .await;
    if let Err(e) = r {
        eprintln!("could not record a search & discovery order: {e}");
    }
}

/// `decryptCustomerPhone(value, SETTINGS_SECRET)` for an encrypted `customer.phone`: the number,
/// or None when no key (this secret or `SETTINGS_SECRET_PREVIOUS`) opens it, as TypeScript reads it.
fn phone_decryptor(secret: &str) -> impl Fn(&str) -> Option<String> + Send + Sync + '_ {
    move |blob| crate::webhooks_pay::secrets::decrypt(blob, secret, &[]).ok()
}

#[allow(clippy::too_many_arguments)]
async fn render_in(
    tx: &Tx<'_>,
    client: &deadpool_postgres::Client,
    pool: &deadpool_postgres::Pool,
    secret: &str,
    req: &PageRequest<'_>,
    kind: Kind,
    template_key: &'static str,
    market: Option<LiquidMarket>,
    force: bool,
    ignored: &mut Vec<&'static str>,
    started: Instant,
    visit_out: &mut Option<main_product::breaks::Visit>,
    discovery_out: &mut Option<String>,
) -> Result<Result<Response, &'static str>, AnyErr> {
    macro_rules! skip {
        ($r:expr) => {
            if force {
                ignored.push($r);
            } else {
                return Ok(Err($r));
            }
        };
    }
    let Some(store) = store_row(tx, req.store).await? else { return Ok(Err("store")) };
    let prefs = &store.prefs;
    // Next's `STOREFRONT_RS_PAGES` sends these page kinds here whatever the store's plain HTML
    // switch says (`x-rs-page: 1`, set by the proxy; only Next's signed forward reaches this).
    let rs_page = header_str(req.headers, RS_PAGE_HEADER) == Some("1");
    if !rs_page && prefs.pointer("/delivery/plainHtml") != Some(&Json::Bool(true)) {
        skip!("switch-off");
    }
    // Preferences > Sale prices: "Lowest price in the last 30 days" under a sale price is not
    // drawn here yet; Next draws such a store's product pages (`withLowestPrices`).
    if matches!(kind, Kind::Product(_)) && prefs.pointer("/pricing/lowestPrice30Days") == Some(&Json::Bool(true)) {
        skip!("lowest-price-30d");
    }
    // Our widgets, drawn by the island's modules (`parseMarketSettings`: a broken value is the default).
    let suggest_market = match prefs.pointer("/markets") {
        Some(Json::Object(m)) => match m.get("suggestMarket") {
            None => true,
            Some(Json::Bool(b)) => *b,
            Some(_) => true,
        },
        _ => true,
    };
    let market_banner = suggest_market && tx.query("select count(*) from market where enabled", &[]).await?.first().map_or(0, |r| r.get::<_, i64>(0)) > 1;
    let inbox_chat = islands::inbox_launcher(&store.parsed_apps);
    // The Inbox app's chat wins over Chatwoot's, as on the React page.
    let chatwoot = if inbox_chat.is_some() { None } else { islands::chatwoot(&store.parsed_apps) };
    let ab = tx
        .query(
            "select 1 from rollout r join rollout_change c on c.rollout_id = r.id and c.kind = 'theme' \
             where r.status = 'active' and r.audience is not null limit 1",
            &[],
        )
        .await?;
    if !ab.is_empty() {
        skip!("theme-ab-test");
    }
    // The Cart drawer app (storefront `lib/cart-frame.ts`): its sticky button and a draft opened
    // through the preview link are React's; a published Version A opens here in Next's cart frame
    // (the shim's `cartFrame`). With none, an add on a Blocks page leaves the shopper on the page
    // (`cartStay`, owner 31 Dec 2026); on an imported theme's page it opens the cart page.
    let cart_app = store.parsed_apps.has("cart-upsell");
    if store.parsed_apps.cart_sticky_on() {
        skip!("cart-sticky");
    }
    if cart_app && cookie(req.headers, CART_PREVIEW_COOKIE).is_some() {
        skip!("cart-preview");
    }
    let cart_frame = cart_app && !tx.query("select 1 from cart_drawer where role = 'a' and live is not null limit 1", &[]).await?.is_empty();
    // Local parity runs only (`force`): `x-rs-theme: <id>` draws another theme of the store, e.g.
    // the one-file sample theme (`tools/jinja_page/run.py`).
    let theme_rows = match header_str(req.headers, "x-rs-theme").filter(|_| force).and_then(|t| Uuid::parse_str(t).ok()) {
        Some(id) => tx.query("select id, settings from theme where id = $1", &[&id]).await?,
        None => tx.query("select id, settings from theme where role = 'main' limit 1", &[]).await?,
    };
    let Some(theme_row) = theme_rows.into_iter().next() else {
        return Ok(Err("no-theme"));
    };
    let theme_id: Uuid = theme_row.get(0);
    let theme_settings: Json = theme_row.get::<_, Option<Json>>(1).unwrap_or(Json::Null);
    let embeds = theme_settings.get("appEmbeds");
    // Only an embed that draws on this kind of page sends it to Next (`drawsOn`).
    if embed_on_for(&store.apps, embeds, page_kind_name(&kind)) {
        skip!("app-embed");
    }

    // The page's own row. A missing one is a 404, which Next draws (its own not-found page, as
    // the plain route hands back `not-found`).
    let Some(own) = own_row(tx, &kind).await? else { return Ok(Err("not-found")) };
    // Our native Blocks theme (a Puck tree of groups and blocks, `blocks/`), inside the imported
    // theme's shell it was converted from (`layout/theme.liquid`). Collection pages only for now.
    let blocks_theme = blocks::is_blocks_theme(&theme_settings);
    if blocks_theme {
        if !matches!(kind, Kind::Home | Kind::Collection(_) | Kind::Product(_) | Kind::Page(_) | Kind::Blog(_) | Kind::Article(..) | Kind::NotFound | Kind::Cart | Kind::Search | Kind::Policy(_) | Kind::Help | Kind::Token(_) | Kind::Account | Kind::AccountOrder(_) | Kind::AccountForm(..) | Kind::AccountRequest(..) | Kind::AccountStoreCredit | Kind::AccountAddresses | Kind::AccountPage(_) | Kind::ThankYou(_) | Kind::Invoice(_) | Kind::Balance(_) | Kind::Collections) {
            return Ok(Err(blocks::intern(format!("blocks:page:{}", page_kind_name(&kind)))));
        }
    }
    // The Help page only on a Blocks theme: an imported theme's page links no sheet for its
    // classes (React's `PageStyles page="page:help"`).
    if kind == Kind::Help && !blocks_theme {
        return Ok(Err("help:liquid"));
    }
    // The same for the emailed-link pages (`PageStyles page="page:system"`) and the lookup.
    if let (Kind::Token(page), false) = (&kind, blocks_theme) {
        return Ok(Err(page.liquid_reason()));
    }
    // The thank-you page too (`PageStyles page="page:checkout"`): its classes are in the Blocks
    // page's sheet only.
    if matches!(kind, Kind::ThankYou(_)) && !blocks_theme {
        return Ok(Err("thank-you:liquid"));
    }
    if matches!(kind, Kind::Invoice(_)) && !blocks_theme {
        return Ok(Err("invoice:liquid"));
    }
    if matches!(kind, Kind::Balance(_)) && !blocks_theme {
        return Ok(Err("balance:liquid"));
    }
    // An imported theme, else one of our own one-file section themes (`crate::jinja::store`).
    let bundle = match load_theme_bundle(&***client, theme_id).await? {
        Some(b) => b,
        // A Blocks theme with no imported shell draws our own (`themeToCss`): not ported yet.
        None if blocks_theme => return Ok(Err("blocks:no-liquid-layout")),
        None => match crate::jinja::store::load_section_bundle(&***client, theme_id).await? {
            Some(b) => b,
            None => return Ok(Err("not-imported")),
        },
    };
    if blocks_theme && bundle.layout.is_none() {
        return Ok(Err("blocks:no-liquid-layout"));
    }
    if bundle.layout.is_none() && !crate::jinja::render::is_section_theme(&bundle) {
        return Ok(Err("not-imported"));
    }

    // Data shared by every render of the page (`tracedContext`).
    let pricing = market_pricing_for(tx, req.market).await?;
    let currency = pricing.as_ref().map(|p| p.currency.clone()).filter(|c| is_currency(c)).unwrap_or_else(|| "INR".into());
    let store_money = source::money_format(tx).await?;
    let money_format = if currency == "INR" { store_money.clone() } else { money_format_of(&currency) };
    // The Blocks theme's prices read the store's own format and convert in a market with its
    // pricing (`MoneyFormatProvider format={store.moneyFormat} pricing={…}`), not the currency's.
    let blocks_money = if blocks_theme { store_money.clone() } else { money_format.clone() };
    let shop_currency = pricing.as_ref().map(|p| p.currency.clone()).unwrap_or_else(|| "INR".into());
    let host = header_str(req.headers, "host").unwrap_or("");
    let cart_id = cookie(req.headers, CART_COOKIE).and_then(|v| Uuid::parse_str(v).ok());
    let token = header_str(req.headers, "cookie").and_then(customer::token_from_cookie);
    // Every phone checkout saves is encrypted: without a decryptor a signed-in shopper's page
    // was an error (500), which Next counts against the Rust breaker.
    let decrypt_phone = phone_decryptor(secret);
    let (shop, cart_data, collections, shopper) = tokio::try_join!(
        source::shop(tx, host, req.origin, &shop_currency),
        cart::cart(tx, cart_id, pricing.as_ref()),
        collection_list(tx),
        customer::load(tx, token.as_deref(), pricing.as_ref(), Some(&decrypt_phone as customer::PhoneDecrypt)),
    )?;
    let cache = Arc::new(DataCache::new(collections, pricing.clone()));
    let set = Arc::new(LazySettingData::new(cache.clone() as Arc<dyn LazyData>));
    let values: Arc<dyn SettingValues> = Arc::new(DataSettingValues::new(set.clone()));
    let fill = CacheFill { cache: &cache, tx };

    // The blog page's data (`loadPlainBlog`), or why it is Next's.
    let blog_page = match &kind {
        Kind::Blog(handle) => match own::blog::load(tx, handle, req.query, req.origin).await? {
            Ok(b) => Some(b),
            Err(why) => return Ok(Err(why)),
        },
        _ => None,
    };
    // The collection page's data (`loadPlainCollection`), or why it is Next's.
    // A Blocks theme's listing (`blocks-browse-view.ts`) and head (`generateMetadata`).
    let mut blocks_listing = match &kind {
        Kind::Collection(handle) if blocks_theme => match blocks::browse::load(tx, handle, req.query, req.origin, &store.name, blocks_money.as_deref()).await? {
            Ok(l) => Some(l),
            Err(why) => return Ok(Err(why)),
        },
        _ => None,
    };
    let collection_page = match &kind {
        Kind::Collection(_) if blocks_theme => None,
        Kind::Collection(handle) => match own::collection::load(tx, handle, req.query, req.origin, &store.name, money_format.as_deref(), pricing.is_some()).await? {
            Ok(c) => Some(c),
            Err(why) => return Ok(Err(why)),
        },
        _ => None,
    };
    // The article page's data (`loadPlainArticle`), or why it is Next's.
    let article_page = match &kind {
        Kind::Article(blog, handle) => match own::article::load(tx, blog, handle, req.query, req.origin).await? {
            Ok(a) => Some(a),
            Err(why) => return Ok(Err(why)),
        },
        _ => None,
    };
    // `/collections`: Next's own list (no theme template) between the theme's header and footer.
    let tiles = if kind == Kind::Collections { Some(own::pages::tiles(tx).await?) } else { None };
    // On a Blocks theme the list is React's page (`next/image` pictures), or Next's when it cannot be.
    let blocks_tiles = match &tiles {
        Some(t) if blocks_theme => match own::pages::blocks_collections_index_html(t) {
            Some(h) => Some(h),
            None => return Ok(Err("blocks:collections:inline-image")),
        },
        _ => None,
    };
    // Templates: the page's, then the header and footer groups.
    let no_template = matches!(kind, Kind::Policy(_) | Kind::Collections | Kind::Help | Kind::Token(_) | Kind::Account | Kind::AccountOrder(_) | Kind::AccountForm(..) | Kind::AccountRequest(..) | Kind::AccountStoreCredit | Kind::AccountAddresses | Kind::AccountPage(_) | Kind::ThankYou(_) | Kind::Invoice(_) | Kind::Balance(_));
    // The Orders page (`account::`): on a Blocks theme only (an imported theme's page links no
    // sheet for its classes), and only while the `account` template is its plain `MainAccount`
    // (none saved is that default); its main is drawn in place of the template.
    let account_view = if kind == Kind::Account {
        if !blocks_theme {
            return Ok(Err("account:liquid"));
        }
        // Staff signed in as this shopper: Next's layout draws its "Signed in as … by staff" bar.
        if cookie(req.headers, "wc_staff_as") == Some("1") {
            return Ok(Err("account:staff"));
        }
        if let Some(row) = template_row(tx, theme_id, "account", "").await? {
            let items = template_items(&row);
            let plain = items.len() == 1
                && item_type(&items[0]) == "MainAccount"
                && items[0].get("props").and_then(Json::as_object).is_some_and(|p| p.iter().all(|(k, v)| k == "id" || (k == "settings" && falsy(v))));
            if !plain {
                skip!("account:template");
            }
        }
        let bits = account::StoreBits { preferences: &store.prefs, installed: &store.apps };
        // `requireCustomer`: the `wc_customer` session's shopper, already read for the page.
        match account::load(tx, shopper.as_ref(), &bits, &theme_settings, req.query).await? {
            Ok(v) => match account::hand_back(&v) {
                Some(why) => return Ok(Err(why)),
                None => Some(v),
            },
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // The account's order page (`account::order`): the same template and staff rules as the
    // Orders page, then the session shopper's own order, or why Next draws it (`account-order:*`).
    let account_order_view = if let Kind::AccountOrder(number) = &kind {
        if !blocks_theme {
            return Ok(Err("account-order:liquid"));
        }
        if cookie(req.headers, "wc_staff_as") == Some("1") {
            return Ok(Err("account-order:staff"));
        }
        if let Some(row) = template_row(tx, theme_id, "account", "").await? {
            let items = template_items(&row);
            let plain = items.len() == 1
                && item_type(&items[0]) == "MainAccount"
                && items[0].get("props").and_then(Json::as_object).is_some_and(|p| p.iter().all(|(k, v)| k == "id" || (k == "settings" && falsy(v))));
            if !plain {
                skip!("account-order:template");
            }
        }
        let bits = account::order::StoreBits { preferences: &store.prefs, installed: &store.apps, locale: header_str(req.headers, "x-market-locale") };
        match account::order::load(tx, secret, shopper.as_ref(), *number, req.query, &bits, &theme_settings).await? {
            Ok(v) => Some(v),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // The order's request forms (`account::forms`): the same template and staff rules as the
    // order page, then the session shopper's own order, or why Next draws it (`account-<form>:*`).
    let form_view = if let Kind::AccountForm(number, form) = &kind {
        let why = |w: &str| match (form, w) {
            (Form::Return, "liquid") => "account-return:liquid",
            (Form::Return, "staff") => "account-return:staff",
            (Form::Return, _) => "account-return:template",
            (Form::Exchange, "liquid") => "account-exchange:liquid",
            (Form::Exchange, "staff") => "account-exchange:staff",
            (Form::Exchange, _) => "account-exchange:template",
            (Form::Warranty, "liquid") => "account-warranty:liquid",
            (Form::Warranty, "staff") => "account-warranty:staff",
            (Form::Warranty, _) => "account-warranty:template",
        };
        if !blocks_theme {
            return Ok(Err(why("liquid")));
        }
        if cookie(req.headers, "wc_staff_as") == Some("1") {
            return Ok(Err(why("staff")));
        }
        if let Some(row) = template_row(tx, theme_id, "account", "").await? {
            let items = template_items(&row);
            let plain = items.len() == 1
                && item_type(&items[0]) == "MainAccount"
                && items[0].get("props").and_then(Json::as_object).is_some_and(|p| p.iter().all(|(k, v)| k == "id" || (k == "settings" && falsy(v))));
            if !plain {
                skip!(why("template"));
            }
        }
        let bits = account::forms::StoreBits { preferences: &store.prefs, installed: &store.apps };
        let loaded = match form {
            Form::Return => account::forms::load_return(tx, shopper.as_ref(), *number, &bits, &theme_settings).await?,
            Form::Exchange => account::forms::load_exchange(tx, shopper.as_ref(), *number, &bits, &theme_settings).await?,
            Form::Warranty => account::forms::load_warranty(tx, shopper.as_ref(), *number, &bits, &theme_settings).await?,
        };
        match loaded {
            Ok((input, style)) => Some((*form, input, style)),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // One of the order's exchanges or claims (`account::request`): the same template and staff
    // rules as the order page, then the session shopper's own request, or why Next draws it
    // (`account-request:*`).
    let request_view = if let Kind::AccountRequest(number, request) = &kind {
        if !blocks_theme {
            return Ok(Err("account-request:liquid"));
        }
        if cookie(req.headers, "wc_staff_as") == Some("1") {
            return Ok(Err("account-request:staff"));
        }
        if let Some(row) = template_row(tx, theme_id, "account", "").await? {
            let items = template_items(&row);
            let plain = items.len() == 1
                && item_type(&items[0]) == "MainAccount"
                && items[0].get("props").and_then(Json::as_object).is_some_and(|p| p.iter().all(|(k, v)| k == "id" || (k == "settings" && falsy(v))));
            if !plain {
                skip!("account-request:template");
            }
        }
        let bits = account::StoreBits { preferences: &store.prefs, installed: &store.apps };
        match account::request::load(tx, shopper.as_ref(), *number, *request, req.query, &bits, &theme_settings).await? {
            Ok(v) => Some(v),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // The account's Store credit page (`account::store_credit`): the same rules as the Orders page.
    let store_credit_view = if kind == Kind::AccountStoreCredit {
        if !blocks_theme {
            return Ok(Err("store-credit:liquid"));
        }
        if cookie(req.headers, "wc_staff_as") == Some("1") {
            return Ok(Err("store-credit:staff"));
        }
        if let Some(row) = template_row(tx, theme_id, "account", "").await? {
            let items = template_items(&row);
            let plain = items.len() == 1
                && item_type(&items[0]) == "MainAccount"
                && items[0].get("props").and_then(Json::as_object).is_some_and(|p| p.iter().all(|(k, v)| k == "id" || (k == "settings" && falsy(v))));
            if !plain {
                skip!("store-credit:template");
            }
        }
        let bits = account::StoreBits { preferences: &store.prefs, installed: &store.apps };
        match account::store_credit::load(tx, shopper.as_ref(), req.query, &bits, &theme_settings).await? {
            Ok(v) => Some(v),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // The account's Addresses page (`account::addresses`): the same rules as the Orders page.
    let addresses_view = if kind == Kind::AccountAddresses {
        if !blocks_theme {
            return Ok(Err("addresses:liquid"));
        }
        if cookie(req.headers, "wc_staff_as") == Some("1") {
            return Ok(Err("addresses:staff"));
        }
        if let Some(row) = template_row(tx, theme_id, "account", "").await? {
            let items = template_items(&row);
            let plain = items.len() == 1
                && item_type(&items[0]) == "MainAccount"
                && items[0].get("props").and_then(Json::as_object).is_some_and(|p| p.iter().all(|(k, v)| k == "id" || (k == "settings" && falsy(v))));
            if !plain {
                skip!("addresses:template");
            }
        }
        let bits = account::StoreBits { preferences: &store.prefs, installed: &store.apps };
        match account::addresses::load(tx, shopper.as_ref(), req.query, &bits, &theme_settings).await? {
            Ok(v) => Some(v),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // The account's other pages (`Kind::AccountPage`: `account::points`...): the same rules as the
    // Orders page; each drawn whole here from its input, or why Next draws it (`<page>:*`).
    let account_page_view: Option<(&'static str, String, Option<String>)> = if let Kind::AccountPage(p) = &kind {
        let p = *p;
        use crate::pages::routes::AccountPage as Ap;
        let why = |rest: &str| -> &'static str {
            match (p, rest) {
                (Ap::Points, "liquid") => "points:liquid",
                (Ap::Points, "staff") => "points:staff",
                (Ap::Points, _) => "points:template",
                (Ap::Profile, "liquid") => "profile:liquid",
                (Ap::Profile, "staff") => "profile:staff",
                (Ap::Profile, _) => "profile:template",
                (Ap::Data, "liquid") => "privacy:liquid",
                (Ap::Data, "staff") => "privacy:staff",
                (Ap::Data, _) => "privacy:template",
            }
        };
        if !blocks_theme {
            return Ok(Err(why("liquid")));
        }
        if cookie(req.headers, "wc_staff_as") == Some("1") {
            return Ok(Err(why("staff")));
        }
        if let Some(row) = template_row(tx, theme_id, "account", "").await? {
            let items = template_items(&row);
            let plain = items.len() == 1
                && item_type(&items[0]) == "MainAccount"
                && items[0].get("props").and_then(Json::as_object).is_some_and(|p| p.iter().all(|(k, v)| k == "id" || (k == "settings" && falsy(v))));
            if !plain {
                skip!(why("template"));
            }
        }
        let bits = account::StoreBits { preferences: &store.prefs, installed: &store.apps };
        let drawn = match p {
            Ap::Points => match account::points::load(tx, shopper.as_ref(), req.query, &bits, &theme_settings).await? {
                Ok((input, style)) => account::points::main_html(&input, &style).map(|h| (h, account::points::script(&input))),
                Err(why) => Err(why),
            },
            Ap::Profile => match account::profile::load(tx, shopper.as_ref(), &bits, &theme_settings).await? {
                Ok((input, style)) => account::profile::main_html(&input, &style).map(|h| (h, Some(account::profile::script()))),
                Err(why) => Err(why),
            },
            Ap::Data => match account::privacy::load(tx, shopper.as_ref(), &bits, &theme_settings).await? {
                Ok((input, style)) => account::privacy::main_html(&input, &style).map(|h| (h, Some(account::privacy::script()))),
                Err(why) => Err(why),
            },
        };
        match drawn {
            Ok((html, script)) => Some((p.title(), html, script)),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // `withThemeLogo`'s fallback for the checkout pages: the imported theme's own header logo
    // (its header template's raw content, hidden sections too, as `loadTemplate` gives it).
    let theme_logos = if matches!(kind, Kind::ThankYou(_) | Kind::Invoice(_) | Kind::Balance(_)) {
        let header = template_row(tx, theme_id, "header", "").await?;
        let items = header.as_ref().and_then(|h| h.get("content")).and_then(Json::as_array).cloned().unwrap_or_default();
        document::liquid_logo_pair(&items, &bundle)
    } else {
        (None, None)
    };
    // The order confirmation page (`thank_you::`): a settled order the viewer may see, or why
    // Next draws it (`thank-you:*`).
    let thank_you_view = if let Kind::ThankYou(number) = &kind {
        // Staff signed in as this shopper: Next's layout draws its "Signed in as … by staff" bar.
        if cookie(req.headers, "wc_staff_as") == Some("1") {
            return Ok(Err("thank-you:staff"));
        }
        let ask = thank_you::load::Request {
            query: req.query,
            order_cookie: cookie(req.headers, "wc_ov"),
            visitor: crate::actions::visitor::discovery_visitor_by(Some(&store.prefs), req.headers),
            ab: cookie(req.headers, "wc_ab") == Some("1") && cookie(req.headers, "wc_vid").is_some_and(crate::actions::visitor::is_uuid_text),
            cart_preview: cookie(req.headers, "wc_cart_preview").is_some_and(|v| !v.is_empty()),
            shopper: shopper.as_ref().map(|c| c.id),
        };
        let bits = thank_you::load::Store { name: &store.name, phone: store.phone.as_deref(), preferences: &store.prefs, theme: &theme_settings, installed: &store.apps, theme_logos: &theme_logos };
        match thank_you::load::load(tx, secret, *number, &ask, &bits).await? {
            Ok(v) => {
                discovery_out.clone_from(&v.discovery);
                Some(v)
            }
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // A draft invoice's link (`thank_you::invoice`): the "no longer valid" page, or the paid
    // invoice's way to its order page, or why Next draws it (`invoice:*`).
    let link = match &kind {
        Kind::Invoice(token) => Some((thank_you::invoice::Link::Invoice, token)),
        Kind::Balance(token) => Some((thank_you::invoice::Link::Balance, token)),
        _ => None,
    };
    let invoice_view = if let Some((link, token)) = link {
        if cookie(req.headers, "wc_staff_as") == Some("1") {
            return Ok(Err(link.reason("staff")));
        }
        let bits = thank_you::load::Store { name: &store.name, phone: store.phone.as_deref(), preferences: &store.prefs, theme: &theme_settings, installed: &store.apps, theme_logos: &theme_logos };
        match thank_you::invoice::load(tx, secret, link, token, &bits).await? {
            Ok(thank_you::invoice::View::Redirect(to)) => {
                return Ok(Ok(Response::builder()
                    .status(StatusCode::TEMPORARY_REDIRECT)
                    .header(header::LOCATION, to)
                    .header(header::CACHE_CONTROL, NO_STORE)
                    .body(Body::empty())?));
            }
            Ok(thank_you::invoice::View::Unavailable(look)) => Some(look),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    let mut groups: Vec<Group> = Vec::new();
    for key in [template_key, "header", "footer"] {
        if no_template && key == template_key {
            groups.push(Group { key, items: vec![] });
            continue;
        }
        let suffix = match (&collection_page, &article_page) {
            _ if key == template_key && blocks_listing.as_ref().is_some_and(|b| !b.suffix.is_empty()) => blocks_listing.as_ref().map_or("", |b| b.suffix.as_str()),
            (Some(c), _) if key == template_key => c.suffix.as_str(),
            (_, Some(a)) if key == template_key => a.suffix.as_str(),
            _ if key == template_key => own.suffix.as_str(),
            _ => "",
        };
        let row = match template_row(tx, theme_id, key, suffix).await? {
            Some(r) => r,
            // No search or cart row on an imported theme: Next draws the code default, our main
            // section alone (`loadTemplate` → `defaultTemplate`).
            None if bundle.layout.is_some() && key == template_key && matches!(kind, Kind::Search | Kind::Cart) => {
                let main = if kind == Kind::Search { "MainSearch" } else { "MainCart" };
                serde_json::json!({ "content": [{ "type": main, "props": { "id": "main" } }] })
            }
            None if blocks_theme => return Ok(Err(blocks::intern(format!("blocks:no-template:{key}")))),
            None => return Ok(Err("own-section")),
        };
        let items = template_items(&row);
        // A product template's first `MainProduct` (our buy box) is drawn plain too.
        let first_main = if key == "product" { items.iter().position(is_main_product) } else { None };
        // A blog template's first `MainBlog`, and our image banner anywhere (`own/`).
        let first_blog = if key == "blog" { items.iter().position(|i| item_type(i) == "MainBlog") } else { None };
        // A collection template's first `MainCollection`, unless its section frame is set.
        let first_collection = if key == "collection" {
            items.iter().position(|i| item_type(i) == "MainCollection").filter(|p| items[*p].pointer("/props/settings").is_none_or(falsy))
        } else {
            None
        };
        // An article template's first `MainArticle`, and the 404 template's first `MainNotFound`.
        let first_article = if key == "article" { items.iter().position(|i| item_type(i) == "MainArticle") } else { None };
        let first_not_found = if key == "not_found" { items.iter().position(|i| item_type(i) == "MainNotFound") } else { None };
        // The search and cart templates' main sections (`own::search`, `own::cart`).
        let first_search = if key == "search" { items.iter().position(|i| item_type(i) == "MainSearch") } else { None };
        let first_cart = if key == "cart" { items.iter().position(|i| item_type(i) == "MainCart") } else { None };
        let ours = |i: usize| [first_main, first_blog, first_collection, first_article, first_not_found, first_search, first_cart].contains(&Some(i));
        // On a Blocks theme every block is ours (`blocks/`); it hands back what it cannot draw.
        if !blocks_theme && !items.iter().enumerate().all(|(i, item)| is_liquid(item) || ours(i) || OWN_SECTIONS.contains(&item_type(item))) {
            skip!("own-section");
        }
        groups.push(Group { key, items });
    }
    // The search page's `MainSearch` (Rust only: a port of the React page), or why it is Next's.
    let search_page = match groups[0].items.iter().position(|i| kind == Kind::Search && item_type(i) == "MainSearch") {
        Some(i) => {
            let empty = serde_json::Map::new();
            let props = groups[0].items[i].get("props").and_then(Json::as_object).unwrap_or(&empty);
            match own::search::load(tx, req.query, props, money_format.as_deref(), pricing.is_some()).await? {
                Ok(s) => Some((i, s)),
                Err(why) => {
                    skip!(why);
                    None
                }
            }
        }
        None => None,
    };
    // The cart page's `MainCart` (`own::cart`): empty, or the cart's lines (None for empty).
    let cart_main = groups[0].items.iter().position(|i| kind == Kind::Cart && item_type(i) == "MainCart");
    let mut cart_page: Option<own::cart::CartPage> = None;
    if cart_main.is_some() {
        // `?view=` is not read: Next takes it only in a theme preview (`(preview && view) ||
        // suffix`), and the proxy never sends a preview here (`personal`).
        // React's `cart.status === 'open' ? cart.lines : []`, on the cookie's cart.
        let open_lines = match cart_id {
            Some(id) => !tx.query("select 1 from cart c join cart_line l on l.cart_id = c.id where c.id = $1 and c.status = 'open' limit 1", &[&id]).await?.is_empty(),
            None => false,
        };
        if let (true, Some(id)) = (open_lines, cart_id) {
            let ctx = own::cart::LoadCtx {
                query: req.query,
                money_format: money_format.as_deref(),
                locale: header_str(req.headers, "x-market-locale"),
                country: header_str(req.headers, "x-market-country"),
                prefix: Some(market_prefix(req)),
                pricing: pricing.as_ref(),
                installed: &store.apps,
                theme_settings: &theme_settings,
                me: shopper.as_ref().map(|c| c.email.clone()),
                blocks: false,
                emi_shown: true,
                reprice: Some((pool, req.catalog)),
            };
            match own::cart::load(tx, id, &ctx).await? {
                Ok(c) => cart_page = Some(c),
                Err(why) => skip!(why),
            }
        }
    }
    // The Help page's questions, contact details and checkout look (`help::load`).
    let help_view = if kind == Kind::Help {
        let bits = help::StoreBits { preferences: &store.prefs, apps: &store.raw_apps, installed: &store.apps, email: store.email.as_deref(), phone: store.phone.as_deref() };
        match help::load(tx, &bits, &theme_settings, header_str(req.headers, "x-market-locale"), Some(req.query)).await? {
            Ok(v) => Some(v),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // An emailed-link page's token checked and its row read, or the lookup's form state.
    let token_view = if let Kind::Token(page) = &kind {
        match token_pages::load(tx, secret, page, req.query, token.is_some()).await? {
            Ok(v) => Some(v),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // A Blocks theme's cart page: an empty cart, or the cart's lines (`blocks/cart.rs`) read as the
    // Liquid cart page reads them, handing back for the same reasons (`blocks:cart:...`).
    let blocks_cart = blocks_theme && kind == Kind::Cart;
    let mut blocks_cart_page: Option<own::cart::CartPage> = None;
    if blocks_cart {
        // `?view=` is not read: Next takes it only in a theme preview (`(preview && view) ||
        // suffix`), and the proxy never sends a preview here (`personal`).
        let open_lines = match cart_id {
            Some(id) => !tx.query("select 1 from cart c join cart_line l on l.cart_id = c.id where c.id = $1 and c.status = 'open' limit 1", &[&id]).await?.is_empty(),
            None => false,
        };
        if let (true, Some(id)) = (open_lines, cart_id) {
            let ctx = own::cart::LoadCtx {
                query: req.query,
                money_format: blocks_money.as_deref(),
                locale: header_str(req.headers, "x-market-locale"),
                country: header_str(req.headers, "x-market-country"),
                prefix: Some(market_prefix(req)),
                pricing: pricing.as_ref(),
                installed: &store.apps,
                theme_settings: &theme_settings,
                me: shopper.as_ref().map(|c| c.email.clone()),
                blocks: true,
                emi_shown: blocks::cart::shows_emi(&groups[0].items),
                reprice: Some((pool, req.catalog)),
            };
            match own::cart::load(tx, id, &ctx).await? {
                Ok(c) => blocks_cart_page = Some(c),
                Err(why) => skip!(blocks::intern(format!("blocks:{why}"))),
            }
        }
    }
    // A Blocks theme's search page: the start view before any words, else the search's listing
    // (`blocks::search::load`, as the search route builds `blocksBrowseView`).
    let mut blocks_search = if blocks_theme && kind == Kind::Search {
        let query = listing_query(req.query);
        if query.iter().any(|(k, _)| k == "view") {
            skip!("blocks:search-view");
        }
        // Next's `text(query.q).trim()`: the first value of a repeated key.
        if blocks::search::words(&query).is_empty() {
            Some(blocks::search::start_view())
        } else {
            match blocks::search::load(tx, req.query, blocks_money.as_deref()).await? {
                Ok(v) => Some(v),
                Err(why) => {
                    skip!(why);
                    None
                }
            }
        }
    } else {
        None
    };
    // Image settings gain the media library's sizes (`attachImageMedia`), for our own sections.
    // On a Blocks theme, the home and plain pages' template too (their kit blocks read the sizes;
    // `attachImageMedia` runs before `resolveAllData`), and its videos' small copies.
    let blocks_media = blocks_theme && matches!(kind, Kind::Home | Kind::Page(_));
    if blocks_media {
        if let Err(why) = blocks::home_data::small_videos(tx, &mut groups[0].items).await? {
            return Ok(Err(why));
        }
    }
    let mut urls = Vec::new();
    for g in groups.iter().enumerate().filter(|(gi, _)| !blocks_theme || (blocks_media && *gi == 0)).map(|(_, g)| g) {
        for item in g.items.iter().filter(|i| !is_liquid(i)) {
            own::media::collect(item, &mut urls);
        }
    }
    if !urls.is_empty() {
        let found = own::media::lookup(tx, &urls).await?;
        for g in groups.iter_mut() {
            for item in g.items.iter_mut().filter(|i| !is_liquid(i)) {
                own::media::attach(item, &found);
            }
        }
    }
    // Our own sections, written now so one this port cannot draw sends the page to Next.
    let mut own_html: HashMap<usize, String> = HashMap::new();
    let mut own_pieces = own::Pieces::default();
    for (gi, g) in groups.iter().enumerate() {
        for (i, item) in g.items.iter().enumerate() {
            let props = item.get("props").and_then(Json::as_object);
            let drawn = match item_type(item) {
                "ImageBanner" => {
                    own_pieces.frame = true;
                    own_pieces.image_banner = true;
                    props.and_then(|p| own::image_banner::html(p, gi == 0 && i == 0))
                }
                "MainBlog" if gi == 0 && blog_page.is_some() => {
                    own_pieces.blog = true;
                    blog_page.as_ref().and_then(|b| own::blog::html(&b.blog))
                }
                "MainArticle" if gi == 0 && article_page.is_some() => {
                    own_pieces.article = true;
                    article_page.as_ref().and_then(|a| own::article::html(&a.article))
                }
                "MainNotFound" if gi == 0 && kind == Kind::NotFound => {
                    own_pieces.not_found = true;
                    Some(own::pages::not_found_html())
                }
                _ => continue,
            };
            match drawn {
                Some(h) => {
                    own_html.insert(gi * 1_000_000 + i, h);
                }
                None => skip!(match item_type(item) {
                    "ImageBanner" => "own:ImageBanner",
                    "MainArticle" => "own:MainArticle",
                    _ => "own:MainBlog",
                }),
            }
        }
    }
    // The product page's buy box: its data, or why it is Next's for now.
    let mut buy_box: Option<main_product::load::Loaded> = None;
    if let Kind::Product(handle) = &kind {
        // The Blocks theme's product blocks read the same buy box data (Next's page loads it the
        // same way for either theme); the box's own settings are not read there, so the ones the
        // plain writer refuses (`unsupported`) are off.
        let blocks_props = blocks_theme.then(|| serde_json::json!({ "showDescription": false, "galleryLayout": "rail" }));
        if let Some(props) = blocks_props.or_else(|| groups[0].items.iter().find(|i| is_main_product(i)).map(|item| item.get("props").cloned().unwrap_or(Json::Null))) {
            // `dealVisitor`: the visitor id with a yes to analytics (`discoveryVisitor`).
            let deal_visitor = crate::actions::visitor::discovery_visitor_by(Some(prefs), req.headers);
            match main_product::load::load(
                tx,
                req.store,
                handle,
                &props,
                pricing.as_ref(),
                header_str(req.headers, "x-market-country"),
                &store.apps,
                theme_id,
                &theme_settings,
                main_product::breaks::Who {
                    visitor: deal_visitor.as_deref(),
                    bot: crate::actions::visitor::is_bot_user_agent(header_str(req.headers, "user-agent")),
                },
            )
            .await?
            {
                // The plain MainProduct box does not draw Back in stock's form yet (the Blocks
                // theme's buy buttons do, `blocks/product_parts.rs`).
                Ok(l) if !blocks_theme && l.notify.is_some() && !force => return Ok(Err("main-product:notify")),
                Ok(l) => {
                    visit_out.clone_from(&l.visit);
                    buy_box = Some(l);
                }
                Err(why) => {
                    if !force {
                        return Ok(Err(why));
                    }
                    ignored.push(why);
                }
            }
        }
    }
    // The Blocks theme's blocks, each top-level one drawn in its place among the Liquid sections.
    let mut blocks_parts: Option<document::BlocksParts> = None;
    if blocks_theme {
        // A Card image that scrubs through more pictures than the route loaded (Next's second load,
        // `withCardPictures`, for the collection's and the search's listing alike).
        if let Some(view) = blocks_listing.as_mut().map(|l| &mut l.view).or(blocks_search.as_mut()) {
            let want = blocks::card_data::pictures_wanted(&Json::Array(groups[0].items.clone()));
            if want > blocks::card_data::COLLECTION_PICTURES && !view.products.is_empty() {
                let handles: Vec<String> = view.products.iter().map(|p| p.handle.clone()).collect();
                let more = blocks::card_data::load(tx, &handles, want).await?;
                for p in view.products.iter_mut() {
                    if let Some(m) = more.iter().find(|m| m.id == p.id) {
                        p.images = m.images.clone();
                    }
                }
            }
        }
        let base = blocks::chrome::Base {
            store_name: store.name.clone(),
            origin: req.origin.to_string(),
            path: req.path.to_string(),
            query: req.query.to_string(),
            cart_count: cart_data.item_count,
            theme: theme_settings.clone(),
            prefs: prefs.clone(),
            apps: store.raw_apps.clone(),
            headers: req.headers.clone(),
            year: blocks::this_year(),
        };
        let mut chrome = blocks::chrome::Chrome::load(tx, base, &groups[2].items).await?;
        if let Some(p) = buy_box.as_ref() {
            let me = shopper.as_ref().map(|s| main_product::reviews_widget::Shopper { id: s.id, email: s.email.as_deref(), name: s.name.as_deref() });
            chrome.load_product(tx, p, &groups[0].items, me.as_ref()).await?;
        }
        let view = blocks_listing.as_ref().map(|l| &l.view).or(blocks_search.as_ref());
        // The content page blocks' data: the route's page, blog or blog post (`pageView`,
        // `blogView`, `articleView`, with their JSON-LD drawn by the blocks), and what the
        // blocks load for themselves (`resolveData`).
        let mut content = blocks::content::Content::default();
        content.product_page = matches!(kind, Kind::Product(_));
        content.recent = blocks::home_data::recently_viewed(cookie(req.headers, "recently_viewed"));
        match &kind {
            Kind::Page(_) => content.page = Some(blocks::content_data::page_view(&own.title, &own.body)),
            Kind::Blog(_) => content.blog = blog_page.as_ref().map(|b| blocks::content_data::blog_view(&b.blog, Some(b.seo.json_ld.clone()))),
            Kind::Article(..) => content.article = article_page.as_ref().map(|a| blocks::content_data::article_view(&a.article, a.seo.json_ld.clone())),
            Kind::Cart => content.cart = Some(blocks::content::CartView { page: blocks_cart_page.take() }),
            _ => {}
        }
        blocks::content_data::resolve(tx, &mut content, &[&groups[0].items, &groups[1].items, &groups[2].items]).await?;
        // The home and plain pages load tabs and slides that hold products later (`loadLater`),
        // and the kit blocks' own data (`resolveData`).
        content.later = matches!(kind, Kind::Home | Kind::Page(_));
        content.rs_pieces = rs_page;
        if let Err(why) = blocks::home_data::resolve(tx, &mut content, &[&groups[0].items, &groups[1].items, &groups[2].items]).await? {
            return Ok(Err(why));
        }
        // A kit Product's chosen product, as its own page reads it (`loadProductDetail`).
        let chosen_cx = blocks::home_data::ChosenCx {
            store: req.store,
            pricing: pricing.as_ref(),
            country: header_str(req.headers, "x-market-country"),
            apps: &store.apps,
            theme_id,
            theme_settings: &theme_settings,
        };
        if let Err(why) = blocks::home_data::resolve_products(tx, &mut content, &[&groups[0].items, &groups[1].items, &groups[2].items], chosen_cx).await? {
            return Ok(Err(why));
        }
        // `?_later=<ids>`: the page's own tabs and slides, drawn as the page draws them in place
        // but without later loading of their own (`renderLaterBlocks`), answered as JSON.
        if let Some(ids) = crate::pages::later_piece::wanted(req.query).filter(|_| rs_page && content.later) {
            content.later = false;
            let want: std::collections::HashSet<String> = ids.into_iter().collect();
            let mut found = Vec::new();
            crate::pages::later_piece::find(&groups[0].items, &want, &mut found);
            let bpage = blocks::Page { browse: view, money_format: blocks_money.as_deref(), skips: std::cell::RefCell::new(vec![]), chrome: Some(&chrome), product: buy_box.as_ref(), pricing: pricing.as_ref(), content: Some(&content) };
            let cx = blocks::Cx { page: &bpage, card: None };
            let mut pieces = Vec::new();
            for block in found {
                let mut html = String::new();
                blocks::draw(block, cx, &mut html);
                pieces.push((block.pointer("/props/id").and_then(Json::as_str).unwrap_or("").to_string(), html));
            }
            if let Some(why) = bpage.skips.borrow().first() {
                return Ok(Err(blocks::intern(why.clone())));
            }
            return Ok(Ok(crate::pages::later_piece::answer(pieces)));
        }
        let bpage = blocks::Page { browse: view, money_format: blocks_money.as_deref(), skips: std::cell::RefCell::new(vec![]), chrome: Some(&chrome), product: buy_box.as_ref(), pricing: pricing.as_ref(), content: Some(&content) };
        let cx = blocks::Cx { page: &bpage, card: None };
        for (gi, g) in groups.iter().enumerate() {
            for (i, item) in g.items.iter().enumerate().filter(|(_, it)| !is_liquid(it)) {
                let mut html = String::new();
                blocks::draw(item, cx, &mut html);
                own_html.insert(gi * 1_000_000 + i, html);
            }
        }
        let skips = bpage.skips.borrow().clone();
        for why in skips {
            skip!(blocks::intern(why));
        }
        // The header's search and menu rows price on the client: in a market with the rate and
        // locale React's `formatPresentment` uses; a currency whose locale is unknown is Next's.
        let header_market = match pricing.as_ref() {
            Some(p) => match main_product::breaks::market_json(p, &[]) {
                Some(m) => Some(m),
                None => {
                    skip!("blocks:market-currency");
                    None
                }
            },
            None => None,
        };
        blocks_parts = Some(blocks::document_parts(
            &theme_settings,
            view,
            buy_box.as_ref(),
            &content,
            blocks_money.as_deref(),
            header_market.as_deref(),
            &chrome,
            [&groups[0].items, &groups[1].items, &groups[2].items],
        ));
        // `SearchBeacon` and `PixelTrack` after a search with words (the same island as the plain
        // search page): the Search & discovery count and the Pixels app's Search event.
        if let (Some(parts), Some(v)) = (blocks_parts.as_mut(), blocks_search.as_ref()) {
            if let Some(q) = v.q.as_deref().filter(|q| !q.is_empty()) {
                parts.scripts.push(own::search::island(q, Some(v.total)));
            }
        }
        // The Help page's FAQ chips and search (`HelpFaq`'s state).
        if let (Some(parts), Some(js)) = (blocks_parts.as_mut(), help_view.as_ref().and_then(help::script)) {
            parts.scripts.push(js);
        }
        // `MarketLinks`: our blocks' store paths move under the subfolder after load.
        if let Some(parts) = blocks_parts.as_mut().filter(|_| !market_prefix(req).is_empty()) {
            parts.scripts.push(market_links::script(market_prefix(req)));
        }
        // The thank-you page's client parts and, for a real sale, its Purchase events; the logo
        // pictures React preloads in the head.
        if let (Some(parts), Some(look)) = (blocks_parts.as_mut(), invoice_view.as_ref()) {
            for href in thank_you::invoice::preloads(look) {
                parts.head.push_str(&format!("<link rel=\"preload\" as=\"image\" href=\"{}\"/>", document::escape_html(&href)));
            }
        }
        // The order page's "Show all updates" (`TrackingEvents` state).
        if let (Some(parts), Some(js)) = (blocks_parts.as_mut(), account_order_view.as_ref().and_then(|(input, _)| account::order::script(input))) {
            parts.scripts.push(js);
        }
        // The request form's client parts (`return_form.js`, `exchange_form.js`, `warranty_form.js`).
        if let (Some(parts), Some((form, input, _))) = (blocks_parts.as_mut(), form_view.as_ref()) {
            parts.scripts.push(match form {
                Form::Return => account::forms::return_script(input),
                Form::Exchange => account::forms::exchange_script(input),
                Form::Warranty => account::forms::warranty_script(input),
            });
        }
        // The request page's offer answer and reply box (`request.js`).
        if let (Some(parts), Some((input, _))) = (blocks_parts.as_mut(), request_view.as_ref()) {
            parts.scripts.push(account::request::script(input));
        }
        // The Addresses page's client parts (`AddressBook` / `AddressForm` state).
        if let (Some(parts), Some((input, _))) = (blocks_parts.as_mut(), addresses_view.as_ref()) {
            parts.scripts.push(account::addresses::script(input));
        }
        // The other account pages' client parts (the Points page's birthday card...).
        if let (Some(parts), Some((_, _, Some(js)))) = (blocks_parts.as_mut(), account_page_view.as_ref()) {
            parts.scripts.push(js.clone());
        }
        if let (Some(parts), Some(v)) = (blocks_parts.as_mut(), thank_you_view.as_ref()) {
            parts.scripts.push(thank_you::script(&v.input, v.sale));
            for href in thank_you::preloads(&v.input) {
                parts.head.push_str(&format!("<link rel=\"preload\" as=\"image\" href=\"{}\"/>", document::escape_html(&href)));
            }
        }
        // The kept places of tabs and slides, filled from `?_later=` (`pages/later_piece.rs`).
        let later_ids = content.later_ids.borrow().clone();
        if let Some(parts) = blocks_parts.as_mut().filter(|_| !later_ids.is_empty()) {
            parts.scripts.push(crate::pages::later_piece::script(&later_ids));
        }
    }
    // A Blocks CookieBanner draws nothing on the server: the page's own consent banner asks.
    let theme_banner = groups[2].items.iter().any(|i| i.pointer("/props/sectionType").and_then(Json::as_str) == Some("cookie-banner"));

    // `/collections/all/` is the same page as `/collections/all` to the theme (Next's `request.path` has no slash).
    let path = req.path.strip_suffix('/').filter(|p| !p.is_empty()).unwrap_or(req.path);
    // A 404 keeps the listing of the path it stands in for (Next reads `x-listing` by path), so a
    // collection page past its end lists nothing rather than its first products.
    let path_kind = match kind {
        Kind::NotFound => kind_of(path).filter(|k| *k != Kind::NotFound),
        _ => Some(kind.clone()),
    };
    let listing: Option<Query> = path_kind.as_ref().is_some_and(|k| k.listed()).then(|| listing_query(req.query));
    // Next names the Liquid template from the path (`liquidTemplateFor`), so a missing article's
    // 404 still renders as `article` (with its blog, when that exists).
    let liquid_template = path_kind.as_ref().map_or("404", |k| k.liquid_template());
    let theme_id_s = theme_id.to_string();
    let payment: Vec<String> = PAYMENT_TYPES.iter().map(|s| s.to_string()).collect();
    let about = PageAbout {
        template: liquid_template,
        path,
        host,
        origin: req.origin,
        theme_id: &theme_id_s,
        market: market.as_ref(),
        payment_types: &payment,
    };
    // `themeSettingsFor` and `resourceGlobals` read before the first render: fill until loaded.
    let schema: Vec<Value> = match &bundle.settings_schema {
        Value::Array(a) => a.as_ref().clone(),
        _ => vec![],
    };
    let setting_values: Obj = match &bundle.settings {
        Value::Object(o) => o.as_ref().clone(),
        _ => Obj::new(),
    };
    let mut settings = Value::Null;
    for _ in 0..8 {
        settings = theme_settings_value(&schema, &setting_values, &*values);
        if !LazyData::missing(&*cache) {
            break;
        }
        cache.fill(tx).await?;
    }
    let drop_globals = resource_globals(
        &PageResource { template: liquid_template, path, listing: listing.as_ref() },
        cache.clone() as Arc<dyn LazyData>,
        cache.collection_list.clone(),
        &fill,
    )
    .await;
    let own_key = match &kind {
        Kind::Product(_) => Some("product"),
        Kind::Collection(_) => Some("collection"),
        Kind::Page(_) => Some("page"),
        Kind::Blog(_) => Some("blog"),
        Kind::Article(..) => Some("article"),
        _ => None,
    };
    // Outside the market's catalog Next still draws the page, with no Liquid `product` (its
    // batched product read leaves unsold products out): the same here, not a 404.
    let unsold_page = buy_box.as_ref().is_some_and(|b| b.input.not_sold_here) && !drop_globals.contains_key("product");
    if !unsold_page && own_key.is_some_and(|k| !drop_globals.contains_key(k)) {
        // Hidden or unpublished: a 404 (Next's).
        return Ok(Err("not-found"));
    }
    // `pastLastPage`: a collection page past the last one is a 404, not an empty copy.
    if let (Kind::Collection(handle), Some(q)) = (&kind, &listing) {
        let page_no = q.iter().find(|(k, _)| k == "page").and_then(|(_, v)| v.first()).and_then(|v| v.parse::<i64>().ok()).unwrap_or(1);
        if page_no > 1 {
            let id = cache.collection(handle).map(|c| c.id.clone());
            let filter = id.as_deref().filter(|i| *i != "all");
            let mut listed = cache.listing(filter, q);
            if listed.is_none() && LazyData::missing(&*cache) {
                cache.fill(tx).await?;
                listed = cache.listing(filter, q);
            }
            // Next counts its own 24-a-page listing (`COLLECTION_PER_PAGE`), not the theme's.
            if listed.is_some_and(|l| l.total <= (page_no - 1) * COLLECTION_PER_PAGE) {
                return Ok(Err("not-found"));
            }
        }
    }
    // Chatwoot identifying a signed-in shopper, and a shopper GrowthBook may assign: Next's.
    if chatwoot.as_ref().is_some_and(|c| c.identifies) && shopper.is_some() {
        skip!("chatwoot-identity");
    }
    if islands::growthbook_connected(&store.parsed_apps)
        && islands::test_visitor(cookie(req.headers, "wc_ab"), cookie(req.headers, "wc_vid"))
        && document::analytics_allowed(prefs, header_str(req.headers, CONSENT_PENDING_HEADER) == Some("1"), header_str(req.headers, "cf-ipcountry"), cookie(req.headers, CONSENT_COOKIE))
    {
        skip!("experiments");
    }
    let (pixels, pixel_ids) = match islands::pixels(tx, &store.parsed_apps).await? {
        Some((items, ids)) => (Some(items), ids),
        None => (None, vec![]),
    };
    let lang = header_str(req.headers, "x-market-locale").unwrap_or("en");
    let island_apps = islands::IslandApps {
        umami: islands::umami(&store.parsed_apps),
        pixels,
        pixel_ids,
        chat: inbox_chat.as_ref().map(|w| islands::chat_spec(w, &store.name)),
        chatwoot: chatwoot.as_ref().map(islands::Chatwoot::island),
        market: market_banner.then(|| islands::market_island(lang)),
        launcher: inbox_chat.as_ref().map(islands::chat_launcher_html).unwrap_or_default(),
        embeds: plain_embeds(tx, &store.apps, &theme_settings).await?,
    };
    let customer_value = json_value(&customer::drop(shopper.as_ref()));
    let loaded = Loaded {
        shop: &shop,
        cart: &cart_data,
        currency: &currency,
        money_format: money_format.as_deref(),
        settings,
        customer: customer_value,
    };
    let g = page_globals(&about, &loaded, &drop_globals);

    let nonce = header_str(req.headers, NONCE_HEADER).map(str::to_string).unwrap_or_else(new_nonce);
    let forwarded_nonce = req.headers.contains_key(NONCE_HEADER);
    let runtime = ThemeRuntime {
        nonce: nonce.clone(),
        locale: bundle.locale.clone(),
        currency: currency.clone(),
        money_format: money_format.clone(),
        asset_base: format!("/theme-assets/{theme_id}"),
        asset_sums: bundle.assets.clone(),
        asset_url_fn: None,
        asset_texts: asset_texts(&bundle),
        shopify_host: shopify_host(tx, theme_id).await?,
        imported_files: if bundle.uses_file_url() { Some(imported_files(tx).await?) } else { None },
        posted_form: None,
        forms_available: Some(store.apps.iter().any(|a| a == "forms")),
    };
    let mut page = PageRender::new(bundle.clone(), g, Some(Arc::new(runtime) as Arc<dyn std::any::Any + Send + Sync>), values);
    page.reviews_ready = store.apps.iter().any(|a| a == "reviews");
    let page = Arc::new(page);

    // The layout first (its fonts are its own), then the template, header and footer.
    let mut layout: LayoutParts = page.render_layout_complete(&fill).await;
    let fonts_href = google_fonts_href(&layout.fonts);
    let head = if template_key == "product" { html::avif_image_preloads(&layout.head) } else { layout.head.clone() };
    layout.head = html::bundle_theme_stylesheets(&html::compact_theme_html(&html::defer_theme_scripts(&head)));
    layout.before_header = html::compact_theme_html(&html::defer_theme_scripts(&layout.before_header));
    layout.after_footer = html::compact_theme_html(&html::defer_theme_scripts(&layout.after_footer));
    // In a subfolder market the theme's own links stay in it (`finish` → `withMarketPrefix`).
    if let Some(prefix) = market.as_ref().map(|m| m.prefix.as_str()).filter(|p| !p.is_empty()) {
        layout.head = market_links::with_market_prefix(&layout.head, prefix);
        layout.before_header = market_links::with_market_prefix(&layout.before_header, prefix);
        layout.after_footer = market_links::with_market_prefix(&layout.after_footer, prefix);
    }
    // One-file sections: our theme's theme.css and each used section's scoped CSS, once.
    let items: Vec<&Json> = groups.iter().flat_map(|g| g.items.iter()).collect();
    layout.head.push_str(&crate::jinja::render::page_head_for(&bundle, &items));

    let cookie_label = "Cookie settings";
    // The buy box, after the theme's own product stylesheets (as the React page links them).
    let box_html = buy_box.as_ref().filter(|_| !blocks_theme).map(|b| {
        let sheets: String = crate::liquid::theme::theme_cards::main_product_stylesheets(&bundle)
            .iter()
            .map(|f| format!("<link rel=\"stylesheet\" href=\"{}\">", document::escape_html(&format!("/theme-assets/{theme_id}/{f}?v={}", bundle.assets.get(f).cloned().unwrap_or_default()))))
            .collect();
        // The Quantity breaks cards above the buttons, as Next's `breaksHtml`.
        // The EMI & offers widget under each variant's price, as Next's `emiCardsHtml`.
        let emi_cards = |v: &main_product::PlainVariant| b.emi.as_ref().map_or(String::new(), |e| main_product::emi::cards(e, v.price_paise.unwrap_or(0)));
        let slots = main_product::html::Slots {
            above_buy: b.breaks.as_ref().map(|q| main_product::breaks::html(q, b.input.money_format.as_deref(), b.input.pricing.as_ref())),
            under_price: b.emi.as_ref().map(|_| &emi_cards as &dyn Fn(&main_product::PlainVariant) -> String),
        };
        sheets + &main_product::html::main_product_html(&b.input, &slots)
    });
    // The collection page's `MainCollection`, with the theme's own card for each product.
    if let Some(c) = &collection_page {
        if let Some((i, item)) = groups[0].items.iter().enumerate().find(|(_, i)| item_type(i) == "MainCollection") {
            let empty = serde_json::Map::new();
            let props = item.get("props").and_then(Json::as_object).unwrap_or(&empty);
            if props.get("_themeSections").and_then(Json::as_array).is_some_and(|a| !a.is_empty()) {
                skip!("own:MainCollection:theme-sections");
            }
            let handles = &c.collection.handles;
            let cards = if handles.is_empty() {
                None
            } else {
                page.render_theme_cards(handles, &[], &fill).await.map(|(head, list)| {
                    let tidy = |h: &str| html::compact_theme_html(&html::defer_theme_scripts(h));
                    (tidy(&head), list.iter().map(|c| tidy(c)).collect::<Vec<_>>())
                })
            };
            own_pieces.collection = true;
            match own::collection::html(&c.collection, &own::collection::Settings::of(props), cards.as_ref()) {
                Some(h) => {
                    own_html.insert(i, h);
                }
                None => skip!("own:MainCollection"),
            }
        }
    }
    // `/search` and an empty `/cart`: our own main section between the theme's header and footer.
    if let Some((i, s)) = &search_page {
        if s.search.listing.is_some() {
            own_pieces.collection = true;
        }
        own_pieces.search = true;
        let mut h = own::search::html(&s.search);
        if !s.search.q.is_empty() {
            let results = s.search.listing.as_ref().map(|l| l.view.total);
            h.push_str(&format!("<script nonce=\"{}\">{}</script>", document::escape_html(&nonce), own::search::island(&s.search.q, results)));
        }
        own_html.insert(*i, h);
    }
    if let Some(i) = cart_main {
        own_pieces.cart = true;
        own_pieces.emi = cart_page.as_ref().is_some_and(own::cart::shows_emi_line);
        let h = match &cart_page {
            // The lines, then their script (`own::cart::island`), as the search page adds its own.
            Some(c) => format!("{}<script nonce=\"{}\">{}</script>", own::cart::html(c), document::escape_html(&nonce), own::cart::island(c)),
            // `marketPath(prefix, '/collections')`: the way back stays in the market.
            None => own::cart::empty_html(&market_path(market_prefix(req), "/collections")),
        };
        own_html.insert(i, h);
    }
    let liquid_prefix = market.as_ref().map(|m| m.prefix.as_str()).unwrap_or("");
    let mut main = render_group(&page, &fill, &groups[0], &nonce, cookie_label, box_html.as_deref(), &own_html, 0, liquid_prefix).await;
    let mut header_html = render_group(&page, &fill, &groups[1], &nonce, cookie_label, None, &own_html, 1_000_000, liquid_prefix).await;
    let mut footer_html = render_group(&page, &fill, &groups[2], &nonce, cookie_label, None, &own_html, 2_000_000, liquid_prefix).await;
    let mut product_seo = match &buy_box {
        Some(b) => Some(main_product::seo::product_seo(tx, req.store, req.origin, &store.name, b).await?),
        None => None,
    };
    // A subfolder market's copy of the page is its own page (`marketCanonical`): `/ae/products/x`,
    // and its Markdown twin `/ae/products/x.md`.
    let prefix = market_prefix(req);
    if let Some(seo) = product_seo.as_mut().filter(|_| !prefix.is_empty()) {
        let md = |c: &str| document::escape_html(&format!("{}{c}.md", req.origin));
        let moved = market_path(prefix, &seo.canonical);
        seo.extra_head = seo.extra_head.replace(&md(&seo.canonical), &md(&moved));
        seo.canonical = moved;
    }
    if let Some(l) = blocks_listing.as_mut().filter(|_| !prefix.is_empty()) {
        l.seo.canonical = market_path(prefix, &l.seo.canonical);
    }
    // The Reviews app's widget in a theme's reviews slot on a product page (Judge.me's block),
    // written into the first one in document order (`reviewsWidgetHtml` / `fillReviewsSlot`).
    let slot_attr = crate::liquid::theme::app_blocks::APP_BLOCK_SLOT_ATTR;
    let has_slot = |list: &[Placed]| list.iter().any(|s| s.html.contains(slot_attr));
    let mut reviews_filled = false;
    if let Some(b) = buy_box.as_ref().filter(|_| store.apps.iter().any(|a| a == main_product::reviews::APP_ID)) {
        if has_slot(&main) || has_slot(&header_html) || has_slot(&footer_html) {
            // A review request link makes the shopper a verified buyer: Next's (React) page.
            if listing_query(req.query).iter().any(|(k, _)| k == "review") {
                skip!("main-product:reviews-link");
            }
            let facts = main_product::reviews_widget::ProductFacts {
                id: b.product_id,
                handle: &b.input.product.handle,
                title: &b.input.product.title,
                images: &b.input.product.images,
            };
            let me = shopper.as_ref().map(|s| main_product::reviews_widget::Shopper { id: s.id, email: s.email.as_deref(), name: s.name.as_deref() });
            match main_product::reviews_widget::load(tx, &facts, &store.name, me.as_ref()).await? {
                Ok(w) => {
                    let widget = main_product::reviews_widget::html(&w);
                    'fill: for list in [&mut header_html, &mut main, &mut footer_html] {
                        for s in list.iter_mut() {
                            if let Some(filled) = main_product::reviews_widget::fill_slot(&s.html, &widget) {
                                s.html = filled;
                                reviews_filled = true;
                                break 'fill;
                            }
                        }
                    }
                }
                Err(why) => skip!(why),
            }
        }
    }
    if let Some(seo) = product_seo.as_mut() {
        seo.reviews = reviews_filled;
    }
    let parts = [&main, &header_html, &footer_html];
    let slots: Vec<String> = parts
        .iter()
        .flat_map(|p| p.iter().filter(|s| s.html.contains(slot_attr)).flat_map(|s| main_product::reviews_widget::app_block_slots(&s.html)))
        .collect();
    if slots.iter().any(|s| s != "reviews") || (!slots.is_empty() && !reviews_filled) {
        skip!("app-block");
    }
    // A pre-order note under a theme's own product form (`LiquidPreorderNote`) is Next's for now.
    if buy_box.as_ref().is_some_and(|b| b.input.preorder.as_ref().is_some_and(|p| p.note.is_some()))
        && parts.iter().any(|p| p.iter().any(|s| s.html.contains("/cart/add")))
    {
        skip!("main-product:preorder-liquid-note");
    }

    // The home page's store markup: address and the store-wide policies (`homeIdentity`).
    let page_no = merchant_ld::parse_page(listing.as_ref().and_then(|q| q.iter().find(|(k, _)| k == "page")).and_then(|(_, v)| v.first()).map(String::as_str));
    let home_facts = if kind == Kind::Home { Some(merchant_ld::store_facts(tx, req.store).await?) } else { None };
    // The head of a page our own writer draws (`articlePage.seo`, `collectionsSeo`, the 404's).
    if tiles.is_some() {
        own_pieces.collections = true;
    }
    let plain_seo = |title: &str, description: String, canonical: &str, noindex: bool| own::OwnSeo {
        title: title.to_string(),
        description: Some(description),
        canonical: canonical.to_string(),
        json_ld: None,
        og_type: "website",
        extra_head: String::new(),
        images: None,
        noindex,
        noindex_follow: false,
    };
    // On a Blocks theme the blog's and the post's JSON-LD sit in their blocks, not after `main`.
    let mut blog_page = blog_page;
    let mut article_page = article_page;
    if blocks_theme {
        if let Some(b) = blog_page.as_mut() {
            b.seo.json_ld.clear();
        }
        if let Some(a) = article_page.as_mut() {
            a.seo.json_ld = None;
        }
    }
    let own_page = if let Some(a) = article_page {
        Some(a.seo)
    } else if let Some((_, s)) = search_page {
        Some(s.seo)
    } else if let Some(v) = &blocks_search {
        // `generateMetadata`: "Search" or "Search: <words>", kept out of the index, links followed.
        // The Blocks search section writes no `SearchResultsPage` graph (only `MainSearch` does).
        Some(own::OwnSeo { title: v.title.clone(), description: None, canonical: String::new(), json_ld: None, og_type: "website", extra_head: String::new(), images: None, noindex: false, noindex_follow: true })
    } else if let Some(v) = &account_view {
        // The account layout's `robots: noindex, nofollow`; React hoists each card picture's preload.
        let mut seo = own::OwnSeo { title: "Orders".into(), description: None, canonical: String::new(), json_ld: None, og_type: "website", extra_head: String::new(), images: None, noindex: true, noindex_follow: false };
        for href in account::preloads(v) {
            seo.extra_head.push_str(&format!("<link rel=\"preload\" as=\"image\" href=\"{}\"/>", document::escape_html(&href)));
        }
        Some(seo)
    } else if let Some((title, _, _)) = &account_page_view {
        // `metadata`: the page's title, under the account layout's `noindex, nofollow`.
        Some(own::OwnSeo { title: (*title).into(), description: None, canonical: String::new(), json_ld: None, og_type: "website", extra_head: String::new(), images: None, noindex: true, noindex_follow: false })
    } else if addresses_view.is_some() {
        // `metadata`: "Addresses", under the account layout's `noindex, nofollow`.
        Some(own::OwnSeo { title: "Addresses".into(), description: None, canonical: String::new(), json_ld: None, og_type: "website", extra_head: String::new(), images: None, noindex: true, noindex_follow: false })
    } else if store_credit_view.is_some() {
        // `metadata`: "Store credit", under the account layout's `noindex, nofollow`.
        Some(own::OwnSeo { title: "Store credit".into(), description: None, canonical: String::new(), json_ld: None, og_type: "website", extra_head: String::new(), images: None, noindex: true, noindex_follow: false })
    } else if let Some((form, input, _)) = &form_view {
        // `generateMetadata` / `metadata`, under the account layout's `noindex, nofollow`; React
        // hoists the item pictures' preloads.
        let number = input["order"]["number"].as_i64().unwrap_or(0);
        let (title, preloads) = match form {
            Form::Return => (format!("Return items from order #{number}"), account::forms::return_preloads(input)),
            Form::Exchange => ("Exchange an item".to_string(), account::forms::exchange_preloads(input)),
            Form::Warranty => ("Warranty claim".to_string(), account::forms::warranty_preloads(input)),
        };
        let mut seo = own::OwnSeo { title, description: None, canonical: String::new(), json_ld: None, og_type: "website", extra_head: String::new(), images: None, noindex: true, noindex_follow: false };
        for href in preloads {
            seo.extra_head.push_str(&format!("<link rel=\"preload\" as=\"image\" href=\"{}\"/>", document::escape_html(&href)));
        }
        Some(seo)
    } else if let Some((input, _)) = &request_view {
        // `metadata`: "Your requests", under the account layout's `noindex, nofollow`; React hoists
        // the item's picture.
        let mut seo = own::OwnSeo { title: "Your requests".into(), description: None, canonical: String::new(), json_ld: None, og_type: "website", extra_head: String::new(), images: None, noindex: true, noindex_follow: false };
        for href in account::request::preloads(input) {
            seo.extra_head.push_str(&format!("<link rel=\"preload\" as=\"image\" href=\"{}\"/>", document::escape_html(&href)));
        }
        Some(seo)
    } else if let Some((input, _)) = &account_order_view {
        // `generateMetadata`: "Order #<n>", under the account layout's `noindex, nofollow`.
        let number = input["order"]["number"].as_i64().unwrap_or(0);
        let mut seo = own::OwnSeo { title: format!("Order #{number}"), description: None, canonical: String::new(), json_ld: None, og_type: "website", extra_head: String::new(), images: None, noindex: true, noindex_follow: false };
        for href in account::order::preloads(input) {
            seo.extra_head.push_str(&format!("<link rel=\"preload\" as=\"image\" href=\"{}\"/>", document::escape_html(&href)));
        }
        Some(seo)
    } else if cart_main.is_some() || blocks_cart {
        // The lines' pictures: React hoists a preload for each into the head.
        let mut seo = own::cart::seo();
        if let Some(c) = &cart_page {
            for href in own::cart::preloads(c) {
                seo.extra_head.push_str(&format!("<link rel=\"preload\" as=\"image\" href=\"{}\"/>", document::escape_html(&href)));
            }
        }
        Some(seo)
    } else if let Some(v) = &token_view {
        let (title, description, canonical, noindex) = token_pages::seo(v, &store.name);
        Some(own::OwnSeo { title: title.to_string(), description, canonical: canonical.to_string(), json_ld: None, og_type: "website", extra_head: String::new(), images: None, noindex, noindex_follow: false })
    } else if help_view.is_some() {
        // `pageShare` with the Help page's title and description.
        Some(plain_seo("Help", format!("Answers about {} orders, delivery, payments, returns and warranty, and how to reach us.", store.name), "/help", false))
    } else if tiles.is_some() {
        Some(plain_seo("Collections", format!("See every collection at {} and pick the one you want to shop.", store.name), "/collections", false))
    } else if kind == Kind::NotFound {
        // A 404 points nowhere: no canonical, no `og:url` (as Next's 404).
        Some(plain_seo("Page not found", format!("This page does not exist or has moved. Search {} or go back to the shop.", store.name), "", true))
    } else {
        None
    };
    // Every loader's canonical moves under the subfolder (`marketCanonical`); a Blocks listing's
    // and the product's already did above.
    let moved = |c: String| if c.is_empty() { c } else { market_path(prefix, &c) };
    let own_page = own_page.map(|mut o| {
        o.canonical = moved(o.canonical);
        o
    });
    let blog_seo = blog_page.map(|b| {
        let mut seo = b.seo;
        seo.canonical = moved(seo.canonical);
        seo
    });
    let collection_seo = collection_page.map(|c| {
        let mut seo = c.seo;
        seo.canonical = moved(seo.canonical);
        seo
    });
    let doc = document::Document {
        kind: &kind,
        store_name: &store.name,
        email: store.email.as_deref(),
        phone: store.phone.as_deref(),
        prefs,
        theme: &theme_settings,
        bundle: &bundle,
        header_items: &groups[1].items,
        own: &own,
        origin: req.origin,
        headers: req.headers,
        nonce: &nonce,
        layout: &layout,
        fonts_href: fonts_href.as_deref(),
        theme_banner,
        page_title: g_title(&page),
        main: match (&own.policy, &tiles) {
            // On a Blocks theme Next has no plain policy page: React's own page is the reference.
            (Some((body, updated)), _) if blocks_theme => policy::blocks_policy_main_html(&own.title, body, updated),
            (Some((body, updated)), _) => policy::policy_main_html(&own.title, body, updated),
            (_, Some(_)) if blocks_tiles.is_some() => blocks_tiles.unwrap_or_default(),
            (_, Some(t)) => own::pages::collections_index_html(t),
            _ if help_view.is_some() => help_view.as_ref().map(help::main_html).unwrap_or_default(),
            _ if token_view.is_some() => token_view.as_ref().map(token_pages::main_html).unwrap_or_default(),
            _ if account_view.is_some() => account_view.as_ref().map(account::main_html).unwrap_or_default(),
            _ if account_page_view.is_some() => account_page_view.as_ref().map(|(_, html, _)| html.clone()).unwrap_or_default(),
            _ if addresses_view.is_some() => addresses_view.as_ref().map(|(input, style)| account::addresses::main_html(input, style)).unwrap_or_default(),
            _ if store_credit_view.is_some() => match store_credit_view.as_ref().map(|(input, style)| account::store_credit::main_html(input, style)) {
                Some(Ok(h)) => h,
                Some(Err(why)) => return Ok(Err(why)),
                None => String::new(),
            },
            _ if form_view.is_some() => match form_view.as_ref().map(|(form, input, style)| match form {
                Form::Return => account::forms::return_html(input, style),
                Form::Exchange => account::forms::exchange_html(input, style),
                Form::Warranty => account::forms::warranty_html(input, style),
            }) {
                Some(Ok(h)) => h,
                Some(Err(why)) => return Ok(Err(why)),
                None => String::new(),
            },
            _ if request_view.is_some() => match request_view.as_ref().map(|(input, style)| account::request::main_html(input, style)) {
                Some(Ok(h)) => h,
                Some(Err(why)) => return Ok(Err(why)),
                None => String::new(),
            },
            _ if account_order_view.is_some() => match account_order_view.as_ref().map(|(input, style)| account::order::main_html(input, style)) {
                Some(Ok(h)) => h,
                Some(Err(why)) => return Ok(Err(why)),
                None => String::new(),
            },
            _ if invoice_view.is_some() => invoice_view.as_ref().map(|l| thank_you::invoice::main_html(l, matches!(kind, Kind::Balance(_)), &account::frame::branding_style(&l["branding"]))).unwrap_or_default(),
            _ if thank_you_view.is_some() => match thank_you_view.as_ref().map(|v| thank_you::main_html(&v.input, &v.style)) {
                Some(Ok(h)) => h,
                Some(Err(why)) => return Ok(Err(why)),
                None => String::new(),
            },
            _ => draw(&main),
        },
        // `StoreChrome`: on the checkout's pages the theme's header and footer stay in the page,
        // hidden (the consent banner and the tags it gates keep running).
        header: if thank_you_view.is_some() || invoice_view.is_some() { chrome_hidden(&draw(&header_html)) } else { draw(&header_html) },
        footer: if thank_you_view.is_some() || invoice_view.is_some() { chrome_hidden(&draw(&footer_html)) } else { draw(&footer_html) },
        theme_cookie: cookie(req.headers, THEME_COOKIE),
        consent_cookie: cookie(req.headers, CONSENT_COOKIE),
        consent_pending: header_str(req.headers, CONSENT_PENDING_HEADER) == Some("1"),
        country: header_str(req.headers, "cf-ipcountry"),
        lang,
        unbundled: force && header_str(req.headers, "x-rs-unbundled") == Some("1"),
        apps: island_apps,
        product: product_seo,
        home: home_facts,
        page_no,
        own_css: own::css(own_pieces),
        blog: blog_seo,
        collection: collection_seo.or(blocks_listing.map(|b| b.seo)),
        own_page,
        blocks: blocks_parts,
        market_prefix: prefix,
        cart_frame,
    };
    let body = doc.html();

    let trace = page.trace();
    let status = if kind == Kind::NotFound { StatusCode::NOT_FOUND } else { StatusCode::OK };
    let mut res = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        // A cart with lines is this shopper's own page: never kept, whatever the edge asked.
        .header(header::CACHE_CONTROL, if cart_page.is_some() || matches!(kind, Kind::Help | Kind::Token(_) | Kind::Account | Kind::AccountOrder(_) | Kind::AccountForm(..) | Kind::AccountRequest(..) | Kind::AccountStoreCredit | Kind::AccountAddresses | Kind::AccountPage(_) | Kind::ThankYou(_) | Kind::Invoice(_) | Kind::Balance(_)) { NO_STORE } else { header_str(req.headers, EDGE_CACHE_HEADER).unwrap_or(NO_STORE) })
        .header("x-rs-render-ms", format!("{:.1}", started.elapsed().as_secs_f64() * 1000.0));
    // The Help page reads the request (its tab, the market's language): Next's answer is private.
    // So do the emailed-link pages (a token, a shopper's own order or subscription): never kept.
    // So is the signed-in shopper's account page.
    if !matches!(kind, Kind::Help | Kind::Token(_) | Kind::Account | Kind::AccountOrder(_) | Kind::AccountForm(..) | Kind::AccountRequest(..) | Kind::AccountStoreCredit | Kind::AccountAddresses | Kind::AccountPage(_) | Kind::ThankYou(_) | Kind::Invoice(_) | Kind::Balance(_)) && trace.keepable(cart_data.item_count == 0 && cart_page.is_none(), shopper.is_some()) {
        res = res.header("x-rs-cache-ttl", trace.ttl(Duration::from_secs(3600)).as_secs().to_string());
    }
    if doc.consent_pending {
        res = res.header(CONSENT_PENDING_HEADER, "1");
    }
    if !forwarded_nonce {
        // Standalone: our own CSP for the nonce we wrote (`scriptCsp`, production form).
        res = res.header(
            header::CONTENT_SECURITY_POLICY,
            format!(
                "script-src 'self' 'nonce-{nonce}' 'strict-dynamic' https: 'unsafe-inline'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
            ),
        );
    }
    if !ignored.is_empty() {
        res = res.header("x-rs-ignored", ignored.join(","));
    }
    Ok(Ok(res.body(Body::from(body)).unwrap()))
}

/// The subfolder market's prefix Next's proxy sends (`/ae`; '' on the primary market's own URL
/// and on a market's own domain), for a request in a market.
pub fn market_prefix<'a>(req: &PageRequest<'a>) -> &'a str {
    if req.market.is_none() {
        return "";
    }
    header_str(req.headers, "x-market-prefix").filter(|p| p.starts_with('/') && *p != "/").unwrap_or("")
}

/// `marketPath`: an own-site path inside the subfolder market (`/products/x` → `/ae/products/x`).
pub fn market_path(prefix: &str, path: &str) -> String {
    if prefix.is_empty() || !path.starts_with('/') || path.starts_with("//") {
        return path.to_string();
    }
    if path == "/" {
        prefix.to_string()
    } else {
        format!("{prefix}{path}")
    }
}

/// The page's `page_title` global as the globals set it.
fn g_title(page: &PageRender) -> String {
    match page.globals.get("page_title") {
        Some(Value::Str(s)) => s.to_string(),
        _ => String::new(),
    }
}

/// The Shopify shop the theme came from (`themeInfo.shopifyHost`).
async fn shopify_host(tx: &Tx<'_>, theme: Uuid) -> Result<Option<String>, AnyErr> {
    let rows = tx.query("select theme_info from theme_import where theme_id = $1 order by created_at desc limit 1", &[&theme]).await?;
    Ok(rows
        .first()
        .and_then(|r| r.get::<_, Option<Json>>(0))
        .and_then(|i| i.get("shopifyHost").and_then(Json::as_str).map(str::to_string)))
}

/// Keeps `setting_prop_key` reachable for `document.rs` (the logo lookup).
pub fn prop_key(id: &str) -> String {
    setting_prop_key(id)
}


#[cfg(test)]
mod tests {
    /// Encrypted shopper phones open with the store's secret (TS `encryptSecret` blobs), and a
    /// secret that does not fit reads as no phone instead of an error.
    #[test]
    fn phone_decryptor_reads_ts_blobs() {
        let cases: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../../tools/actions_parity/secret-cases.json")).unwrap();
        let c = cases.iter().find(|c| c["previous"].as_array().is_some_and(|p| p.is_empty()) && c["plain"].is_string()).expect("a case without previous secrets");
        let blob = c["blob"].as_str().unwrap();
        assert_eq!(super::phone_decryptor(c["secret"].as_str().unwrap())(blob).as_deref(), c["plain"].as_str());
        assert_eq!(super::phone_decryptor("not-the-secret")(blob), None);
        assert_eq!(super::phone_decryptor("")(blob), None);
    }

    use super::*;

    #[test]
    fn emi_embed_is_silent_on_listings_without_cards() {
        let installed = vec!["emi-pay-later".to_string()];
        let off = serde_json::json!({"emi-pay-later/Offers": {"enabled": true, "settings": {"onCards": false, "underPrice": true}}});
        let on = serde_json::json!({"emi-pay-later/Offers": {"enabled": true, "settings": {"onCards": true}}});
        assert!(!embed_on_for(&installed, Some(&off), "collection"));
        assert!(embed_on_for(&installed, Some(&on), "collection"));
        // Search and cart: drawn only without cards and lines, where the offer shows nothing.
        assert!(!embed_on_for(&installed, Some(&off), "cart"));
        assert!(!embed_on_for(&installed, Some(&on), "search"));
        // The product page writes it in the buy box either way.
        assert!(!embed_on_for(&installed, Some(&off), "product"));
    }

    /// Waimers' live Blocks theme: Quantity breaks on by default, EMI on with "On product cards"
    /// off. Neither draws on a listing, so a collection page is not handed back for them.
    #[test]
    fn waimers_embeds_keep_collection_pages() {
        let installed = vec!["quantity-breaks".to_string(), "emi-pay-later".to_string(), "reviews".to_string()];
        let live = serde_json::json!({
            "loyalty/Widget": {"enabled": false},
            "reviews/FloatingTab": {"enabled": false},
            "emi-pay-later/Offers": {"enabled": true, "settings": {"onCards": false, "underPrice": true}}
        });
        assert!(!embed_on_for(&installed, Some(&live), "collection"));
        assert!(!embed_on_for(&installed, Some(&live), "product"));
    }

    #[test]
    fn app_embeds_match_the_manifests() {
        let e = app_embeds();
        let qb = e.iter().find(|e| e.kind == "quantity-breaks/Offer").expect("quantity breaks");
        assert!(qb.default_on);
        assert_eq!(qb.app, "quantity-breaks");
        assert!(e.iter().any(|e| e.kind == "loyalty/ReferralPopup" && e.draws_on.is_none()));
        assert!(e.iter().any(|e| e.kind == "emi-pay-later/Offers" && !e.default_on));
    }

    #[test]
    fn embed_on_only_where_it_draws() {
        let qb = vec!["quantity-breaks".to_string()];
        // Quantity breaks on by default: nothing on home, content pages and blogs.
        for k in ["home", "page", "blog", "article"] {
            assert!(!embed_on_for(&qb, None, k), "{k}");
        }
        // Search and cart: drawn only with no product cards and no cart lines (else handed back).
        for k in ["search", "cart"] {
            assert!(!embed_on_for(&qb, None, k), "{k}");
        }
        // A listing draws no tier cards (`LISTING_SILENT_EMBEDS`).
        assert!(!embed_on_for(&qb, None, "collection"));
        // On a product page the buy box draws it (or hands back): not a page-level skip.
        assert!(!embed_on_for(&qb, None, "product"));
        // Switched off in the theme: nowhere.
        let off = serde_json::json!({"quantity-breaks/Offer": {"enabled": false}});
        assert!(!embed_on_for(&qb, Some(&off), "product"));
        // Not installed: nowhere, even when the theme says on.
        let on = serde_json::json!({"reviews/FloatingTab": {"enabled": true}});
        assert!(!embed_on_for(&qb, Some(&on), "page"));
        // The Reviews tab is drawn by the page itself (`plain`): never a reason to skip.
        let reviews = vec!["reviews".to_string()];
        assert!(!embed_on_for(&reviews, Some(&on), "page"));
        assert!(!embed_on_for(&reviews, Some(&on), "product"));
        // An every-page embed the page cannot draw (Loyalty) that is on: everywhere.
        let loyalty = vec!["loyalty".to_string()];
        let lon = serde_json::json!({"loyalty/Widget": {"enabled": true}});
        assert!(embed_on_for(&loyalty, Some(&lon), "page"));
        assert!(embed_on_for(&loyalty, Some(&lon), "home"));
        assert!(!embed_on_for(&loyalty, None, "page"));
    }

    #[test]
    fn market_paths_and_prefix() {
        assert_eq!(market_path("/ae", "/products/x"), "/ae/products/x");
        assert_eq!(market_path("/ae", "/"), "/ae");
        assert_eq!(market_path("", "/products/x"), "/products/x");
        assert_eq!(market_path("/ae", "//cdn.example.com/x"), "//cdn.example.com/x");
        let mut h = HeaderMap::new();
        h.insert("x-market-prefix", "/en-us".parse().unwrap());
        let req = |market: Option<Uuid>, headers: &HeaderMap| market_prefix(&PageRequest { store: Uuid::nil(), origin: "", path: "/", query: "", headers, market, catalog: None }).to_string();
        assert_eq!(req(Some(Uuid::nil()), &h), "/en-us");
        // No market (the store has no market rows): never a prefix.
        assert_eq!(req(None, &h), "");
        assert_eq!(req(Some(Uuid::nil()), &HeaderMap::new()), "");
    }

    #[test]
    fn page_kind_names() {
        assert_eq!(page_kind_name(&Kind::Home), "home");
        assert_eq!(page_kind_name(&Kind::Page("x".into())), "page");
        assert_eq!(page_kind_name(&Kind::Article("b".into(), "a".into())), "article");
        assert_eq!(page_kind_name(&Kind::NotFound), "not-found");
    }
}
