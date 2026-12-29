//! The Quantity breaks tier cards above the plain buy box's buttons: the Rust side of
//! `apps/storefront/src/lib/plain-html/main-product/breaks.ts` and `breaks-draw.ts`.
//!
//! - `load`: `productBreaks` (quantity-breaks.ts) for a product the box draws: `productDeals` +
//!   `liveDeal` (under a running A/B test the visitor's version, `visitorTiers`), `breakProduct`, `dealExtrasView` and the
//!   card colours (`cartDrawerTheme` on an imported theme: `drawerThemeFromLiquid` with the
//!   merchant's own drawer colours), then the look from the theme's embed (`breaksPlacement`).
//! - `draw`: `qbDraw` for the page's first state (the default tier on the page's variant), and the
//!   island's JSON in Next's key order. Prices are `tier_amount`, the cart's own tier sum
//!   (actions/discounts.rs), so the cards say what the cart charges.
//!
//! Where Rust is unsure (a colour Next would take from its parsed theme, the drawer's own colours)
//! it hands back with `main-product:rust-breaks-*`.

use super::html::{esc, store_money};
use super::PlainProduct;
use crate::actions::discounts::{tier_amount, Line, Tier as MoneyTier};
use crate::pages::data::cart::addon_unit_price;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use regex::Regex;
use serde_json::{Map, Value as Json};
use std::collections::HashSet;
use std::sync::OnceLock;
use uuid::Uuid;

#[derive(Clone, Debug)]
pub struct Tier {
    pub quantity: i64,
    pub method: String,
    pub value: i64,
    pub name: String,
    pub label: String,
    pub badge: String,
}

#[derive(Clone, Debug)]
pub struct Gift {
    pub quantity: i64,
    pub product_id: String,
    pub title: String,
    pub worth: i64,
    pub count: i64,
    pub variants: Vec<(String, String)>,
}

#[derive(Clone, Debug)]
pub struct Addon {
    pub product_id: String,
    pub variant_id: String,
    pub title: String,
    pub price: i64,
    pub deal_price: i64,
}

#[derive(Clone, Debug)]
pub struct Extras {
    pub gifts: Vec<Gift>,
    pub show_locked: bool,
    pub gift_line: String,
    pub gift_tag: String,
    pub addons: Vec<Addon>,
    pub addon_from: Option<i64>,
    pub addon_title: String,
    pub addon_line: String,
    pub addon_tag: String,
}

#[derive(Clone, Debug)]
pub struct BVariant {
    pub id: String,
    pub title: String,
    pub price: i64,
    pub cap: Option<i64>,
    pub purchasable: bool,
    pub option_value_ids: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct Look {
    pub heading: String,
    pub savings: String,
    pub accent_colour: String,
    pub saving_colour: String,
    pub card_colour: String,
    pub corners: String,
    pub show_each: bool,
    pub show_picker: bool,
    pub show_badge: bool,
    pub hide_stepper: bool,
}

/// `PlainBreaks`.
#[derive(Clone, Debug)]
pub struct Breaks {
    pub deal_id: String,
    pub deal_title: String,
    pub tiers: Vec<Tier>,
    pub default_quantity: i64,
    pub extras: Option<Extras>,
    pub product_id: String,
    pub product_title: String,
    pub first_variant_id: String,
    /// `[{id, name, values: [{id, value}]}]`, as the box's own options.
    pub options: Vec<(String, String, Vec<(String, String)>)>,
    pub variants: Vec<BVariant>,
    pub look: Look,
    pub style: String,
}

fn re(cell: &'static OnceLock<Regex>, src: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(src).unwrap())
}

fn s(v: Option<&Json>) -> String {
    v.and_then(Json::as_str).unwrap_or("").to_string()
}

fn int(v: Option<&Json>) -> Option<i64> {
    v.and_then(|n| n.as_i64().or_else(|| n.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64)))
}

// ---- `breakLook` / `breaksPlacement` ----

/// The look of the cards in this theme; None where the embed is switched off.
pub fn placement(theme_settings: &Json) -> Option<Look> {
    let state = theme_settings.get("appEmbeds").and_then(|e| e.get("quantity-breaks/Offer"));
    if state.is_some_and(|s| s.get("enabled") == Some(&Json::Bool(false))) {
        return None;
    }
    let empty = Json::Object(Map::new());
    let p = state.and_then(|s| s.get("settings")).filter(|v| v.is_object()).unwrap_or(&empty);
    static HEX: OnceLock<Regex> = OnceLock::new();
    let colour = |k: &str| p.get(k).and_then(Json::as_str).filter(|v| re(&HEX, "^(?i)#[0-9a-f]{6}$").is_match(v)).unwrap_or("").to_string();
    let corners = p.get("corners").and_then(Json::as_str).filter(|c| ["theme", "square", "small", "medium", "large"].contains(c)).unwrap_or("theme");
    let on = |k: &str| p.get(k) != Some(&Json::Bool(false));
    Some(Look {
        heading: match p.get("heading") {
            Some(Json::String(h)) => h.clone(),
            _ => "Buy more, save more".into(),
        },
        savings: if p.get("savings").and_then(Json::as_str) == Some("amount") { "amount" } else { "percent" }.into(),
        accent_colour: colour("accentColour"),
        saving_colour: colour("savingColour"),
        card_colour: colour("cardColour"),
        corners: corners.into(),
        show_each: on("showEach"),
        show_picker: on("showPicker"),
        show_badge: on("showBadge"),
        hide_stepper: on("hideStepper"),
    })
}

// ---- Colours (`cartDrawerTheme`, `drawerThemeFromLiquid`, `breakStyleVars`) ----

/// `hexOf`: `#rgb` / `#rrggbb` as lower-case `#rrggbb`.
fn hex_of(v: Option<&Json>) -> Option<String> {
    static HEX: OnceLock<Regex> = OnceLock::new();
    let t = super::html::js_trim(v?.as_str()?);
    if !re(&HEX, "^(?i)#([0-9a-f]{3}|[0-9a-f]{6})$").is_match(t) {
        return None;
    }
    if t.len() == 4 {
        return Some(format!("#{}", t[1..].chars().flat_map(|c| [c, c]).collect::<String>()).to_lowercase());
    }
    Some(t.to_lowercase())
}

fn pick(values: &Map<String, Json>, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| hex_of(values.get(*k)))
}

/// `Object.values(o)[0]` of an object read from jsonb: integer keys first (ascending), else the
/// shortest key, then by bytes (Postgres' jsonb key order).
fn first_value(o: &Map<String, Json>) -> Option<&Json> {
    let index = |k: &str| (k == "0" || (!k.starts_with('0') && !k.is_empty() && k.len() < 10 && k.bytes().all(|b| b.is_ascii_digit()))).then(|| k.parse::<u64>().ok()).flatten();
    if let Some((k, _)) = o.iter().filter_map(|(k, _)| index(k).map(|n| (k, n))).min_by_key(|(_, n)| *n) {
        return o.get(k);
    }
    o.iter().min_by(|a, b| (a.0.len(), a.0.as_bytes()).cmp(&(b.0.len(), b.0.as_bytes()))).map(|(_, v)| v)
}

const K_BACKGROUND: [&str; 4] = ["background", "colors_background_1", "color_background", "background_color"];
const K_TEXT: [&str; 6] = ["text", "foreground", "colors_text", "color_text", "color_foreground", "text_color"];
const K_MUTED: [&str; 4] = ["text_muted", "foreground_muted", "muted", "color_text_muted"];
const K_LINE: [&str; 4] = ["line", "border", "color_border", "colors_border"];
const K_ACCENT: [&str; 6] = ["primary_button_background", "button", "button_background", "colors_accent_1", "color_button", "accent_1"];
const K_ACCENT_TEXT: [&str; 5] = ["primary_button_text", "button_text", "button_label", "colors_solid_button_labels", "color_button_text"];
const K_SAVINGS: [&str; 3] = ["colors_success", "color_success", "success"];

/// The seven colours the cards read.
pub struct Colours {
    pub background: String,
    pub text: String,
    pub muted: String,
    pub line: String,
    pub accent: String,
    pub accent_text: String,
    pub savings: String,
}

/// `drawerThemeFromLiquid` (the parts the cards read), or why Rust is unsure. `own` is the
/// store's theme row (`drawerThemeFromTheme` fallbacks: its light scheme, `shared.success`).
fn liquid_colours(settings: &Map<String, Json>, schema: &[Json], own: &Json) -> Result<Colours, &'static str> {
    let group = schema
        .iter()
        .filter_map(|g| g.get("settings").and_then(Json::as_array))
        .flatten()
        .find(|s| s.get("type").and_then(Json::as_str) == Some("color_scheme_group"));
    let id = group.and_then(|g| g.get("id")).and_then(Json::as_str).unwrap_or("color_schemes");
    let first = settings.get(id).and_then(Json::as_object).and_then(first_value);
    let mut scheme = Map::new();
    for d in group.and_then(|g| g.get("definition")).and_then(Json::as_array).into_iter().flatten() {
        if let Some(k) = d.get("id").and_then(Json::as_str) {
            scheme.insert(k.to_string(), d.get("default").cloned().unwrap_or(Json::Null));
        }
    }
    if let Some(Json::Object(own_settings)) = first.and_then(|f| f.get("settings")) {
        for (k, v) in own_settings {
            scheme.insert(k.clone(), v.clone());
        }
    }
    let role = group.and_then(|g| g.get("role")).and_then(Json::as_object);
    let from = |keys: &[&str], roles: &[&str]| -> Option<String> {
        let mut all: Vec<&str> = roles.iter().filter_map(|r| role.and_then(|m| m.get(*r)).and_then(Json::as_str)).collect();
        all.extend_from_slice(keys);
        pick(&scheme, &all).or_else(|| pick(settings, keys))
    };
    // `drawerThemeFromTheme(liveThemeSettings)`: only needed when the theme leaves a colour out.
    let own_scheme = || -> Option<&Json> {
        let schemes = own.get("schemes")?.as_array()?;
        let lid = own.get("lightScheme").and_then(Json::as_str);
        schemes.iter().find(|s| s.get("id").and_then(Json::as_str) == lid).or(schemes.first())
    };
    let own_hex = |v: Option<&Json>| v.and_then(Json::as_str).filter(|h| h.len() == 7 && h.starts_with('#') && h[1..].bytes().all(|b| b.is_ascii_hexdigit())).map(str::to_string);
    let background = match from(&K_BACKGROUND, &["background"]) {
        Some(c) => c,
        None => own_hex(own_scheme().and_then(|s| s.get("background"))).ok_or("main-product:rust-breaks-colours")?,
    };
    let text = match from(&K_TEXT, &["text"]) {
        Some(c) => c,
        None => own_hex(own_scheme().and_then(|s| s.get("text"))).ok_or("main-product:rust-breaks-colours")?,
    };
    let accent = from(&K_ACCENT, &["primary_button"]).unwrap_or_else(|| text.clone());
    let mix = |p: u32| format!("color-mix(in srgb, {text} {p}%, {background})");
    Ok(Colours {
        muted: from(&K_MUTED, &[]).unwrap_or_else(|| mix(65)),
        line: from(&K_LINE, &[]).unwrap_or_else(|| mix(14)),
        accent_text: from(&K_ACCENT_TEXT, &["on_primary_button"]).unwrap_or_else(|| if accent == text { background.clone() } else { "#ffffff".into() }),
        savings: match pick(settings, &K_SAVINGS) {
            Some(c) => c,
            None => own_hex(own.get("shared").and_then(|s| s.get("success"))).ok_or("main-product:rust-breaks-colours")?,
        },
        background,
        text,
        accent,
    })
}

/// `inkOn`: black or white, whichever reads better on a hex colour.
fn ink_on(hex: &str) -> &'static str {
    let part = |i: usize| {
        let c = u8::from_str_radix(&hex[i..i + 2], 16).unwrap_or(0) as f64 / 255.0;
        if c <= 0.03928 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    };
    let light = 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
    if light > 0.179 {
        "#000000"
    } else {
        "#ffffff"
    }
}

/// `breakStyle`: `breakStyleVars` as the style attribute.
pub fn style(look: &Look, c: &Colours) -> String {
    let mut vars: Vec<(&str, String)> = vec![
        ("--qb-bg", c.background.clone()),
        ("--qb-ink", c.text.clone()),
        ("--qb-muted", c.muted.clone()),
        ("--qb-line", c.line.clone()),
        ("--qb-accent", c.accent.clone()),
        ("--qb-accent-ink", c.accent_text.clone()),
        ("--qb-save", c.savings.clone()),
    ];
    let mut set = |k: &'static str, v: String| match vars.iter_mut().find(|(x, _)| *x == k) {
        Some(slot) => slot.1 = v,
        None => vars.push((k, v)),
    };
    if !look.accent_colour.is_empty() {
        set("--qb-accent", look.accent_colour.clone());
        set("--qb-accent-ink", ink_on(&look.accent_colour).into());
    }
    if !look.saving_colour.is_empty() {
        set("--qb-save", look.saving_colour.clone());
    }
    if !look.card_colour.is_empty() {
        let ink = ink_on(&look.card_colour);
        set("--qb-bg", look.card_colour.clone());
        set("--qb-ink", ink.into());
        set("--qb-muted", format!("color-mix(in srgb, {ink} 72%, {})", look.card_colour));
    }
    let corners = match look.corners.as_str() {
        "square" => "0rem",
        "small" => "0.375rem",
        "medium" => "0.75rem",
        "large" => "1.25rem",
        _ => "var(--radius-card, 0.75rem)",
    };
    set("--qb-radius", corners.into());
    vars.iter().map(|(k, v)| format!("{k}:{v}")).collect::<Vec<_>>().join(";")
}

// ---- Loading (`productBreaks`) ----

/// What the loader knows of the product beyond the box's input.
pub struct ProductFacts<'a> {
    pub id: Uuid,
    pub gift_card: bool,
    pub product: &'a PlainProduct,
}

/// The theme the cards are drawn in: its row's settings and the imported theme's settings files.
pub struct ThemeFacts<'a> {
    pub theme_id: Uuid,
    pub settings: &'a Json,
}

/// Who asks, for a deal's A/B test (`dealVisitor`): the visitor id with a yes to analytics, and
/// whether the User-Agent is a crawler.
pub struct Who<'a> {
    pub visitor: Option<&'a str>,
    pub bot: bool,
}

/// A visit to note for a deal's A/B test (`recordDealVisit`), once the page goes out.
#[derive(Clone, Debug, PartialEq)]
pub struct Visit {
    pub deal_id: Uuid,
    pub test_id: String,
    pub visitor: String,
    /// `a` or `b`.
    pub arm: &'static str,
}

/// `dealVersion` + `visitorTiers`'s tiers for version B: None when B is "no deal", Err when the
/// stored test is not the shape TS reads (Next would throw), else B's tiers in A's words with
/// whether A's gift and add-on ride along.
fn version_b(test: &Json, a: &[Tier]) -> Result<Option<(Vec<Tier>, bool, bool)>, &'static str> {
    let b = test.get("b").ok_or("main-product:rust-breaks-ab")?;
    if b.get("kind").and_then(Json::as_str) == Some("none") {
        return Ok(None);
    }
    let list = b.get("tiers").and_then(Json::as_array).ok_or("main-product:rust-breaks-ab")?;
    let mut tiers: Vec<(i64, String, i64)> = Vec::with_capacity(list.len());
    for t in list {
        let (Some(q), Some(v)) = (int(t.get("quantity")), int(t.get("value"))) else { return Err("main-product:rust-breaks-ab") };
        tiers.push((q, s(t.get("method")), v));
    }
    // `dealVersion`: by quantity; then `dealTiers(v.tiers, live.tiers)`: in A's order, A's words.
    tiers.sort_by_key(|t| t.0);
    let at = |q: i64| a.iter().position(|t| t.quantity == q).map_or(-1, |i| i as i64);
    tiers.sort_by_key(|t| at(t.0));
    let tiers = tiers
        .into_iter()
        .map(|(quantity, method, value)| {
            let w = a.iter().find(|t| t.quantity == quantity);
            Tier {
                quantity,
                method,
                value,
                name: w.map(|w| w.name.clone()).unwrap_or_default(),
                label: w.map(|w| w.label.clone()).unwrap_or_default(),
                badge: w.map(|w| w.badge.clone()).unwrap_or_default(),
            }
        })
        .collect();
    let truthy = |k: &str| match b.get(k) {
        None | Some(Json::Null) => false,
        Some(Json::Bool(v)) => *v,
        Some(Json::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Json::String(v)) => !v.is_empty(),
        Some(_) => true,
    };
    Ok(Some((tiers, truthy("gift"), truthy("addon"))))
}

/// `productBreaks` + `breaksPlacement`: the cards' data, None without a deal shown here, or the
/// hand-back reason.
///
/// Under a running A/B test the visitor gets their version (`visitorTiers`), and `visit` is set to
/// the visit Next notes (`recordDealVisit`): the caller writes it once the page goes out.
pub async fn load(
    tx: &Tx<'_>,
    installed: &[String],
    p: ProductFacts<'_>,
    theme: ThemeFacts<'_>,
    who: Who<'_>,
    visit: &mut Option<Visit>,
) -> Result<Result<Option<Breaks>, &'static str>, AnyErr> {
    // `productDeals`: the app installed, switched-on deals covering the product, oldest first.
    if !installed.iter().any(|a| a == "quantity-breaks") || p.gift_card {
        return Ok(Ok(None));
    }
    let rows = tx
        .query(
            "select q.id, d.title, d.tiers, q.tier_texts, q.default_quantity, d.starts_at, d.ends_at, q.gift, q.addon, q.ab_test, d.applies_to, d.applies_to_ids \
             from quantity_break_deal q inner join discount d on d.id = q.discount_id where d.status = 'active' order by q.created_at",
            &[],
        )
        .await?;
    if rows.is_empty() {
        return Ok(Ok(None));
    }
    let mut mine: HashSet<String> = tx
        .query("select collection_id::text from collection_product where product_id = $1", &[&p.id])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    mine.insert(p.id.to_string());
    let now = Utc::now();
    let live = rows.iter().find(|d| {
        let applies: String = d.get(10);
        let ids: Vec<String> = d.get::<_, Option<Json>>(11).as_ref().and_then(Json::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default();
        let starts: Option<DateTime<Utc>> = d.get(5);
        let ends: Option<DateTime<Utc>> = d.get(6);
        (applies == "all" || ids.iter().any(|i| mine.contains(i))) && ends.is_none_or(|e| e > now) && starts.is_none_or(|s| s <= now)
    });
    let Some(live) = live else { return Ok(Ok(None)) };
    // `visitorTiers`: the visitor's version under a running A/B test; their visit is noted.
    let test: Option<Json> = live.get::<_, Option<Json>>(9).filter(|t| !t.is_null());
    let arm = crate::actions::deals::deal_arm(test.as_ref(), who.visitor, who.bot);
    if let (Some(b), Some(t), Some(v)) = (arm, test.as_ref(), who.visitor) {
        *visit = Some(Visit { deal_id: live.get(0), test_id: s(t.get("id")), visitor: v.to_string(), arm: if b { "b" } else { "a" } });
    }
    // `dealTiers`: the stored tiers in the order of their words.
    let texts: Json = live.get::<_, Option<Json>>(3).unwrap_or(Json::Null);
    let texts: &[Json] = texts.as_array().map(Vec::as_slice).unwrap_or(&[]);
    let at = |q: i64| texts.iter().position(|t| int(t.get("quantity")) == Some(q)).map_or(-1, |i| i as i64);
    let stored: Json = live.get::<_, Option<Json>>(2).unwrap_or(Json::Null);
    let mut tiers: Vec<Tier> = stored
        .as_array()
        .into_iter()
        .flatten()
        .map(|t| {
            let quantity = int(t.get("quantity")).unwrap_or(0);
            let w = texts.get(at(quantity).max(0) as usize).filter(|_| at(quantity) >= 0);
            Tier {
                quantity,
                method: s(t.get("method")),
                value: int(t.get("value")).unwrap_or(0),
                name: s(w.and_then(|w| w.get("name"))),
                label: s(w.and_then(|w| w.get("label"))),
                badge: s(w.and_then(|w| w.get("badge"))),
            }
        })
        .collect();
    tiers.sort_by_key(|t| at(t.quantity));
    let (mut with_gift, mut with_addon) = (true, true);
    if arm == Some(true) {
        match version_b(test.as_ref().expect("an arm has a test"), &tiers) {
            Err(why) => return Ok(Err(why)),
            // Version B is "no deal": no cards.
            Ok(None) => return Ok(Ok(None)),
            Ok(Some((b, gift, addon))) => {
                tiers = b;
                (with_gift, with_addon) = (gift, addon);
            }
        }
    }
    if tiers.iter().any(|t| !["percent", "fixed", "price"].contains(&t.method.as_str())) {
        return Ok(Err("main-product:rust-breaks-tiers"));
    }

    // `breakProduct`.
    let product = p.product;
    let variants: Vec<BVariant> = product
        .variants
        .iter()
        .map(|v| BVariant {
            id: v.id.clone(),
            title: v.title.clone(),
            price: v.price_paise.unwrap_or(0),
            cap: (v.available > 0 && v.available < 999).then_some(v.available),
            purchasable: v.purchasable && v.price_paise.is_some(),
            option_value_ids: v.option_value_ids.clone(),
        })
        .collect();
    if !variants.iter().any(|v| v.purchasable) {
        return Ok(Ok(None));
    }
    let first_variant_id = product.variants.iter().find(|v| v.purchasable).or(product.variants.first()).map(|v| v.id.clone()).unwrap_or_default();

    // `dealExtrasView`.
    let gift: Option<Json> = live.get::<_, Option<Json>>(7).filter(|v| !v.is_null() && with_gift);
    let addon: Option<Json> = live.get::<_, Option<Json>>(8).filter(|v| !v.is_null() && with_addon);
    let extras = if gift.is_some() || addon.is_some() { extras_view(tx, gift.as_ref(), addon.as_ref()).await? } else { None };

    let default = live.get::<_, Option<i32>>(4).map_or(1, i64::from);
    let default_quantity = if tiers.iter().any(|t| t.quantity == default) { default } else { tiers.first().map_or(1, |t| t.quantity) };

    let Some(look) = placement(theme.settings) else { return Ok(Ok(None)) };
    // `cartDrawerTheme`: the merchant's own drawer colours are left to Next.
    let apps: Option<Json> = tx.query("select apps from store limit 1", &[]).await?.first().and_then(|r| r.get(0));
    if apps.as_ref().and_then(|a| a.pointer("/settings/cart-upsell/colours")).is_some_and(|c| c.get("useTheme") == Some(&Json::Bool(false))) {
        return Ok(Err("main-product:rust-breaks-drawer-colours"));
    }
    let files = crate::pages::data::settings::load(tx, theme.theme_id).await?;
    let colours = match liquid_colours(&files.values, &files.schema, theme.settings) {
        Ok(c) => c,
        Err(why) => return Ok(Err(why)),
    };
    let style = style(&look, &colours);
    let live_id: Uuid = live.get(0);
    Ok(Ok(Some(Breaks {
        deal_id: live_id.to_string(),
        deal_title: live.get(1),
        tiers,
        default_quantity,
        extras,
        product_id: product.id.clone(),
        product_title: product.title.clone(),
        first_variant_id,
        options: product.options.iter().map(|o| (o.id.clone(), o.name.clone(), o.values.iter().map(|v| (v.id.clone(), v.value.clone())).collect())).collect(),
        variants,
        look,
        style,
    })))
}

/// `dealExtrasView`: each tier's gift with its in-stock colours, each add-on at its deal price.
async fn extras_view(tx: &Tx<'_>, gift: Option<&Json>, addon: Option<&Json>) -> Result<Option<Extras>, AnyErr> {
    let on = |v: Option<&Json>| v.and_then(|v| v.get("enabled")) == Some(&Json::Bool(true));
    let gifts: Vec<&Json> = if on(gift) { gift.and_then(|g| g.get("tiers")).and_then(Json::as_array).map(|a| a.iter().collect()).unwrap_or_default() } else { vec![] };
    let addons: Vec<&Json> = if on(addon) { addon.and_then(|g| g.get("items")).and_then(Json::as_array).map(|a| a.iter().collect()).unwrap_or_default() } else { vec![] };
    if gifts.is_empty() && addons.is_empty() {
        return Ok(None);
    }
    let ids: Vec<Uuid> = gifts.iter().chain(addons.iter()).filter_map(|g| g.get("productId").and_then(Json::as_str)).filter_map(|s| Uuid::parse_str(s).ok()).collect::<HashSet<_>>().into_iter().collect();
    let rows = if ids.is_empty() {
        vec![]
    } else {
        tx.query(
            "select v.id::text, v.product_id::text, p.title, v.title, v.price_paise, v.hidden_on_store, \
               case when v.track_inventory and not p.is_gift_card then greatest(0, coalesce(ss.on_hand, 0) - coalesce(ss.reserved, 0)) end \
             from variant v inner join product p on p.id = v.product_id \
             left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
             where v.product_id = any($1) and v.price_paise is not null order by v.position asc",
            &[&ids],
        )
        .await?
    };
    struct R {
        id: String,
        product: String,
        product_title: String,
        title: String,
        price: i64,
        hidden: bool,
        free: Option<i64>,
    }
    let rows: Vec<R> = rows
        .iter()
        .map(|r| R {
            id: r.get(0),
            product: r.get(1),
            product_title: r.get(2),
            title: r.get(3),
            price: r.get::<_, i32>(4) as i64,
            hidden: r.get(5),
            free: r.get::<_, Option<i32>>(6).map(i64::from),
        })
        .collect();
    let of = |pid: &str| rows.iter().filter(|r| r.product == pid).collect::<Vec<_>>();
    let in_stock = |r: &R, n: i64| !r.hidden && r.free.is_none_or(|f| f >= n);
    let gifts = gifts
        .iter()
        .filter_map(|g| {
            let pid = s(g.get("productId"));
            let mine = of(&pid);
            let first = mine.first()?;
            let count = int(g.get("count")).unwrap_or(1);
            Some(Gift {
                quantity: int(g.get("quantity")).unwrap_or(0),
                product_id: pid,
                title: first.product_title.clone(),
                worth: first.price * count,
                count,
                variants: mine.iter().filter(|r| in_stock(r, count)).map(|r| (r.id.clone(), r.title.clone())).collect(),
            })
        })
        .collect();
    let addons = addons
        .iter()
        .filter_map(|a| {
            let pid = s(a.get("productId"));
            let r = of(&pid).into_iter().find(|x| in_stock(x, 1))?;
            Some(Addon { product_id: pid, variant_id: r.id.clone(), title: r.product_title.clone(), price: r.price, deal_price: addon_unit_price(a, r.price) })
        })
        .collect();
    let get = |v: Option<&Json>, k: &str| s(v.and_then(|v| v.get(k)));
    Ok(Some(Extras {
        gifts,
        show_locked: gift.and_then(|g| g.get("showLocked")).and_then(Json::as_bool).unwrap_or(false),
        gift_line: get(gift, "line"),
        gift_tag: get(gift, "tag"),
        addons,
        addon_from: int(addon.and_then(|a| a.get("fromQuantity"))),
        addon_title: get(addon, "title"),
        addon_line: get(addon, "line"),
        addon_tag: get(addon, "tag"),
    }))
}

// ---- Drawing (`qbDraw`, first state) ----

/// JavaScript `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `String(n)` for the percents the pill shows.
fn js_num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

struct Price {
    gross: i64,
    saved: i64,
    total: i64,
    each: Option<i64>,
    percent: f64,
}

fn tier_price(b: &Breaks, tier: &Tier, picks: &[&BVariant]) -> Price {
    let lines: Vec<Line> = picks.iter().map(|v| Line { product: b.product_id.clone(), variant: Some(v.id.clone()), collections: vec![], quantity: 1.0, unit: v.price as f64 }).collect();
    let gross: i64 = picks.iter().map(|v| v.price).sum();
    let amount = tier_amount(&lines, &MoneyTier { quantity: tier.quantity as f64, method: tier.method.clone(), value: tier.value as f64 });
    let saved = gross.min(amount as i64);
    let total = gross - saved;
    let same = picks.iter().all(|v| Some(v.price) == picks.first().map(|f| f.price));
    Price {
        gross,
        saved,
        total,
        each: same.then(|| js_round(total as f64 / picks.len().max(1) as f64) as i64),
        percent: if tier.method == "percent" { tier.value as f64 / 100.0 } else { js_round(saved as f64 / gross.max(1) as f64 * 100.0) },
    }
}

/// `itemPicks` with nothing chosen yet.
fn item_picks<'a>(b: &'a Breaks, count: i64, page: &'a BVariant) -> Vec<&'a BVariant> {
    let mut picks: Vec<&BVariant> = vec![];
    for _ in 0..count {
        let free = |v: &BVariant, picks: &[&BVariant]| v.purchasable && v.cap.is_none_or(|c| (picks.iter().filter(|p| p.id == v.id).count() as i64) < c);
        let next = if free(page, &picks) { page } else { b.variants.iter().find(|v| free(v, &picks)).unwrap_or(page) };
        picks.push(next);
    }
    picks
}

fn tier_line(label: &str, each: Option<&str>, saved: Option<&str>) -> Option<String> {
    let words: Option<String> = if !label.is_empty() {
        Some(super::html::js_trim(&label.replace("{saved}", saved.unwrap_or(""))).to_string())
    } else {
        saved.map(|s| format!("you save {s}"))
    };
    let Some(saved) = saved else { return words.filter(|w| !w.is_empty()).or(each.map(str::to_string)) };
    let _ = saved;
    let words = words.filter(|w| !w.is_empty());
    let Some(words) = words else { return each.map(str::to_string) };
    let mut c = words.chars();
    let head = c.next().map(|h| h.to_string()).unwrap_or_default();
    let rest: String = c.collect();
    Some(match each {
        Some(e) => format!("{e} \u{b7} {}{rest}", head.to_lowercase()),
        None => format!("{}{rest}", head.to_uppercase()),
    })
}

const GIFT_SVG: &str = "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" class=\"qb-gift-svg\" fill=\"none\" stroke=\"currentColor\"><path stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7Zm0 0h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7Z\"></path></svg>";

fn was(text: &str) -> String {
    format!("<s class=\"qb-was\"><span class=\"qb-sr\">Usual price </span>{}</s>", esc(text))
}

struct View {
    quantity: i64,
    title: String,
    pill: Option<String>,
    line: Option<String>,
    price: String,
    was: Option<String>,
    badge: Option<String>,
    unavailable: Option<String>,
}

/// `breaksHtml`: the cards as the page opens and the island's data; '' with no card to show.
pub fn html(b: &Breaks, money_format: Option<&str>, pricing: Option<&Pricing>) -> String {
    // In a market every amount is `formatPresentment`'s, as React's `useFormatPaise`.
    let money = |p: i64| match pricing {
        Some(m) => super::html::format_presentment(p, m, None),
        None => store_money(p, money_format),
    };
    let look = &b.look;
    let x = b.extras.as_ref();
    let Some(page) = b.variants.iter().find(|v| v.id == b.first_variant_id).filter(|v| v.purchasable) else { return String::new() };
    let pickable = look.show_picker && !b.options.is_empty() && b.variants.len() > 1;
    let left: Option<i64> = {
        let from: Vec<&BVariant> = if pickable { b.variants.iter().filter(|v| v.purchasable).collect() } else { vec![page] };
        if from.iter().any(|v| v.cap.is_none()) {
            None
        } else {
            Some(from.iter().map(|v| v.cap.unwrap_or(0)).sum())
        }
    };
    // A catalog's fixed prices: `formatPresentmentCart` over the picks, and no "each".
    let fixed_of = |v: &BVariant| pricing.and_then(|m| v.id.parse::<uuid::Uuid>().ok().filter(|id| m.fixed_minor.contains_key(id)));
    let has_fixed = pricing.is_some() && b.variants.iter().any(|v| fixed_of(v).is_some());
    let cart = |paise: i64, picks: &[&BVariant], gross: i64| -> String {
        let Some(m) = pricing.filter(|m| has_fixed && crate::pages::data::pricing::is_currency(&m.currency) && picks.iter().any(|v| fixed_of(v).is_some())) else {
            return money(paise);
        };
        use crate::pages::data::pricing::presentment_minor;
        let sub: i64 = picks.iter().map(|v| presentment_minor(v.price, m, fixed_of(v))).sum();
        let shift = sub - presentment_minor(gross, m, None);
        super::html::format_currency((presentment_minor(paise, m, None) + shift).max(0), &m.currency)
    };
    let amounts = |t: &Tier| {
        let picks = item_picks(b, t.quantity, page);
        let p = tier_price(b, t, &picks);
        let saved = if look.savings == "amount" { money(p.saved) } else { format!("{}%", js_num(p.percent)) };
        (picks, p, saved)
    };
    let views: Vec<View> = b
        .tiers
        .iter()
        .map(|t| {
            let (picks, p, saved) = amounts(t);
            let saves = p.saved > 0;
            let fixed = has_fixed && picks.iter().any(|v| fixed_of(v).is_some());
            let each = if look.show_each && !fixed { p.each.map(|e| format!("{} each", money(e))) } else { None };
            let saved_money = saves.then(|| money(p.saved));
            View {
                quantity: t.quantity,
                title: if t.name.is_empty() { if t.quantity == 1 { "Single".into() } else { format!("Pack of {}", t.quantity) } } else { t.name.clone() },
                pill: saves.then(|| format!("Save {saved}")),
                line: tier_line(&t.label, each.as_deref(), saved_money.as_deref()),
                price: cart(p.total, &picks, p.gross),
                was: saves.then(|| cart(p.gross, &picks, p.gross)),
                badge: (look.show_badge && !t.badge.is_empty()).then(|| t.badge.clone()),
                unavailable: left.filter(|l| *l < t.quantity).map(|l| format!("Only {l} left")),
            }
        })
        .collect();
    let open: Vec<&View> = views.iter().filter(|v| v.unavailable.is_none()).collect();
    let want = b.default_quantity;
    let shown = open
        .iter()
        .find(|v| v.quantity == want)
        .or_else(|| open.iter().filter(|v| v.quantity < want).max_by_key(|v| v.quantity))
        .or(open.first())
        .copied();
    let Some(shown) = shown else { return String::new() };
    let tier = b.tiers.iter().find(|t| t.quantity == shown.quantity).expect("shown tier");
    let (now_picks, _, _) = amounts(tier);
    let short = now_picks.iter().find(|v| v.cap.is_some_and(|c| now_picks.iter().filter(|p| p.id == v.id).count() as i64 > c)).copied();

    let gifts: &[Gift] = x.map(|x| x.gifts.as_slice()).unwrap_or(&[]);
    let gift_of = |q: i64| gifts.iter().find(|g| g.quantity == q);
    let show_locked = x.is_some_and(|x| x.show_locked);
    let next_gift = if show_locked { gifts.iter().filter(|g| g.quantity > shown.quantity && !g.variants.is_empty()).min_by_key(|g| g.quantity) } else { None };
    let next_line = next_gift.filter(|_| gift_of(shown.quantity).is_none()).map(|g| format!("Add {} more and get {} free", g.quantity - shown.quantity, g.title));
    let addons_open = x.is_some_and(|x| !x.addons.is_empty() && shown.quantity >= x.addon_from.unwrap_or(1));

    let mut h = format!(
        "<fieldset class=\"qb\" style=\"{}\" data-quantity-breaks=\"{}\"{}>",
        esc(&b.style),
        esc(&b.deal_id),
        if look.hide_stepper { " data-hide-stepper=\"true\"" } else { "" }
    );
    h += &format!("<legend class=\"qb-sr\">{}</legend>", esc(if look.heading.is_empty() { &b.deal_title } else { &look.heading }));
    if !look.heading.is_empty() {
        h += &format!("<p aria-hidden=\"true\" class=\"qb-heading\">{}</p>", esc(&look.heading));
    }
    for v in &views {
        let picked = v.quantity == shown.quantity;
        let off = v.unavailable.is_some();
        let gift = gift_of(v.quantity).filter(|_| v.quantity == shown.quantity || show_locked);
        let tag = gift.filter(|g| !g.variants.is_empty()).map(|_| x.map(|x| x.gift_tag.as_str()).filter(|t| !t.is_empty()).unwrap_or("Free gift"));
        h += &format!("<div class=\"qb-card{}{}\"{}>", if picked { " is-picked" } else { "" }, if off { " is-off" } else { "" }, if picked { " data-picked=\"true\"" } else { "" });
        if let Some(badge) = &v.badge {
            h += &format!("<span class=\"qb-badge\">{}</span>", esc(badge));
        }
        if let Some(tag) = tag {
            h += &format!("<span class=\"qb-badge qb-badge--tag\">{}</span>", esc(tag));
        }
        h += &format!(
            "<label class=\"qb-row\"><input type=\"radio\" class=\"qb-input\" name=\"qb-{}\" value=\"{}\"{}{} data-qb-tier/>",
            esc(&b.deal_id),
            v.quantity,
            if picked { " checked=\"\"" } else { "" },
            if off { " disabled=\"\"" } else { "" }
        );
        h += &format!("<span class=\"qb-radio\" aria-hidden=\"true\"></span><span class=\"qb-count\" aria-hidden=\"true\">\u{d7}{}</span>", v.quantity);
        h += &format!(
            "<span class=\"qb-main\"><span class=\"qb-head\"><span class=\"qb-title\">{}</span>{}</span>",
            esc(&v.title),
            v.pill.as_ref().map(|p| format!("<span class=\"qb-pill\">{}</span>", esc(p))).unwrap_or_default()
        );
        if let Some(sub) = v.unavailable.as_ref().or(v.line.as_ref()) {
            h += &format!("<span class=\"qb-sub\">{}</span>", esc(sub));
        }
        h += &format!("</span><span class=\"qb-prices\"><span class=\"qb-price\">{}</span>{}</span></label>", esc(&v.price), v.was.as_deref().map(was).unwrap_or_default());
        if picked && pickable && v.quantity > 1 {
            let names = b.options.iter().map(|o| o.1.to_lowercase()).collect::<Vec<_>>().join(", ");
            let names = match names.rfind(", ") {
                Some(i) => format!("{} and {}", &names[..i], &names[i + 2..]),
                None => names,
            };
            let many = b.options.len() > 2;
            let sells = |id: &str| b.variants.iter().any(|pv| pv.purchasable && pv.option_value_ids.iter().any(|o| o == id));
            h += &format!("<div class=\"qb-items\"><p class=\"qb-sub\">{}</p>", esc(&format!("Pick {names} for each item")));
            for (i, pick) in now_picks.iter().enumerate() {
                h += &format!("<div class=\"qb-item{}\"><span class=\"qb-sub qb-num\" aria-hidden=\"true\">#{}</span>", if many { " qb-item--many" } else { "" }, i + 1);
                for (oid, oname, values) in &b.options {
                    h += &format!("<select class=\"qb-select\" aria-label=\"{}\" data-qb-item=\"{i}\" data-qb-option=\"{}\">", esc(&format!("{oname} for item {}", i + 1)), esc(oid));
                    for (vid, value) in values {
                        let ok = sells(vid);
                        h += &format!(
                            "<option value=\"{}\"{}{}>{}</option>",
                            esc(vid),
                            if pick.option_value_ids.contains(vid) { " selected=\"\"" } else { "" },
                            if ok { "" } else { " disabled=\"\"" },
                            esc(&if ok { value.clone() } else { format!("{value} (sold out)") })
                        );
                    }
                    h += "</select>";
                }
                h += "</div>";
            }
            h += "</div>";
        }
        if let Some(g) = gift {
            let worth = money(g.worth);
            let title = if g.count > 1 { format!("{} \u{d7} {}", g.count, g.title) } else { g.title.clone() };
            let line = x.map(|x| x.gift_line.clone()).filter(|l| !l.is_empty()).unwrap_or_else(|| format!("Unlocks at {} \u{b7} worth {worth}", g.quantity));
            let out = g.variants.is_empty();
            h += &format!("<div class=\"qb-gift\"><div class=\"qb-gift-row\"><span class=\"qb-gift-icon\">{GIFT_SVG}</span>");
            h += &format!("<span class=\"qb-main\"><span class=\"qb-gift-title\">{}</span><span class=\"qb-sub\">{}</span></span>", esc(&title), esc(if out { "Gift out of stock" } else { &line }));
            if !out {
                h += &format!("<span class=\"qb-prices\"><span class=\"qb-free\">Free</span>{}</span>", was(&worth));
            }
            h += "</div>";
            if g.quantity == shown.quantity && g.variants.len() > 1 {
                h += &format!("<select class=\"qb-select\" aria-label=\"{}\" data-qb-gift=\"{}\">", esc(&format!("Colour or size of the free {title}")), g.quantity);
                for (i, (id, t)) in g.variants.iter().enumerate() {
                    h += &format!("<option value=\"{}\"{}>{}</option>", esc(id), if i == 0 { " selected=\"\"" } else { "" }, esc(t));
                }
                h += "</select>";
            }
            h += "</div>";
        }
        if picked {
            if let Some(n) = &next_line {
                h += &format!("<p class=\"qb-next qb-sub\">{}</p>", esc(n));
            }
        }
        h += "</div>";
    }
    if let (true, Some(x)) = (addons_open, x) {
        let tag = if x.addon_tag.is_empty() { "Add-on deal" } else { &x.addon_tag };
        h += "<fieldset class=\"qb-addons\"><legend class=\"qb-sr\">Add-ons</legend>";
        for a in &x.addons {
            h += &format!("<div class=\"qb-card qb-card--addon\"><span class=\"qb-badge qb-badge--tag\">{}</span>", esc(tag));
            h += &format!("<label class=\"qb-row\"><input type=\"checkbox\" class=\"qb-check\" value=\"{}\" data-qb-addon/>", esc(&a.variant_id));
            let title = if x.addons.len() == 1 && !x.addon_title.is_empty() { x.addon_title.clone() } else { format!("Add {}", a.title) };
            h += &format!(
                "<span class=\"qb-main\"><span class=\"qb-addon-title\">{}</span>{}</span>",
                esc(&title),
                if x.addon_line.is_empty() { String::new() } else { format!("<span class=\"qb-sub\">{}</span>", esc(&x.addon_line)) }
            );
            let was_text = (a.deal_price < a.price).then(|| money(a.price));
            h += &format!("<span class=\"qb-prices\"><span class=\"qb-addon-price\">{}</span>{}</span></label></div>", esc(&money(a.deal_price)), was_text.as_deref().map(was).unwrap_or_default());
        }
        h += "</fieldset>";
    }
    if let Some(v) = short {
        h += &format!("<p role=\"alert\" class=\"qb-short\">{}</p>", esc(&format!("Only {} left in {}. Pick another one.", v.cap.unwrap_or(0), v.title)));
    }
    h += "</fieldset>";
    h + "<script type=\"application/json\" data-qb-data>" + &json(b, money_format, pricing).replace('<', "\\u003c") + "</script>"
}

/// `JSON.stringify` of a string.
fn js(v: &str) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into())
}

type Pricing = crate::pages::data::pricing::MarketPricing;

/// `CURRENCIES[code].defaultLocale` (@commerce/money), for the island's `Intl.NumberFormat`.
const LOCALES: [(&str, &str); 22] = [
    ("INR", "en-IN"), ("USD", "en-US"), ("EUR", "en-IE"), ("AED", "en-AE"), ("GBP", "en-GB"), ("SAR", "en-SA"),
    ("QAR", "en-QA"), ("KWD", "en-KW"), ("OMR", "en-OM"), ("BHD", "en-BH"), ("SGD", "en-SG"), ("AUD", "en-AU"),
    ("CAD", "en-CA"), ("MYR", "en-MY"), ("NPR", "en-NP"), ("LKR", "en-LK"), ("BDT", "en-BD"), ("JPY", "en-JP"),
    ("CHF", "de-CH"), ("NZD", "en-NZ"), ("HKD", "en-HK"), ("ZAR", "en-ZA"),
];

/// `breaksMarket`: the market as the island converts with it; a currency it cannot word stays in
/// rupees. None when the page cannot name the currency's locale (the caller hands back).
pub fn market_json(p: &Pricing, variants: &[BVariant]) -> Option<String> {
    use crate::pages::data::pricing::{is_currency, minor_digits};
    if !is_currency(&p.currency) {
        return Some("{\"currency\":\"INR\",\"rate\":1,\"adjustmentBp\":0,\"rounding\":\"none\",\"digits\":2,\"locale\":\"en-IN\"}".into());
    }
    let locale = LOCALES.iter().find(|(c, _)| *c == p.currency)?.1;
    // The catalog's fixed prices of the product's variants, in the product's order.
    let fixed: Vec<String> = variants
        .iter()
        .filter_map(|v| v.id.parse::<uuid::Uuid>().ok().and_then(|id| p.fixed_minor.get(&id)).map(|m| format!("{}:{m}", js(&v.id))))
        .collect();
    Some(format!(
        "{{\"currency\":{},\"rate\":{},\"adjustmentBp\":{},\"rounding\":{},\"digits\":{},\"locale\":{}{}}}",
        js(&p.currency),
        js_num(p.rate),
        js_num(p.adjustment_bp),
        js(&p.rounding),
        minor_digits(&p.currency),
        js(locale),
        if fixed.is_empty() { String::new() } else { format!(",\"fixed\":{{{}}}", fixed.join(",")) }
    ))
}

/// Whether the market's catalog fixes a price of the product's variants.
pub fn fixed_price(b: &Breaks, p: Option<&Pricing>) -> bool {
    p.is_some_and(|p| b.variants.iter().any(|v| v.id.parse::<uuid::Uuid>().is_ok_and(|id| p.fixed_minor.contains_key(&id))))
}

/// The island's data, in the key order Next writes (`plainBreaksOf`, then `f`, then `m` in a market).
fn json(b: &Breaks, money_format: Option<&str>, pricing: Option<&Pricing>) -> String {
    let tiers: Vec<String> = b
        .tiers
        .iter()
        .map(|t| format!("{{\"quantity\":{},\"method\":{},\"value\":{},\"name\":{},\"label\":{},\"badge\":{}}}", t.quantity, js(&t.method), t.value, js(&t.name), js(&t.label), js(&t.badge)))
        .collect();
    let extras = match &b.extras {
        None => "null".to_string(),
        Some(x) => {
            let gifts: Vec<String> = x
                .gifts
                .iter()
                .map(|g| {
                    let vs: Vec<String> = g.variants.iter().map(|(id, t)| format!("{{\"id\":{},\"title\":{}}}", js(id), js(t))).collect();
                    format!("{{\"quantity\":{},\"productId\":{},\"title\":{},\"worthPaise\":{},\"count\":{},\"variants\":[{}]}}", g.quantity, js(&g.product_id), js(&g.title), g.worth, g.count, vs.join(","))
                })
                .collect();
            let addons: Vec<String> = x
                .addons
                .iter()
                .map(|a| format!("{{\"productId\":{},\"variantId\":{},\"title\":{},\"pricePaise\":{},\"dealPricePaise\":{}}}", js(&a.product_id), js(&a.variant_id), js(&a.title), a.price, a.deal_price))
                .collect();
            format!(
                "{{\"gifts\":[{}],\"showLocked\":{},\"giftLine\":{},\"giftTag\":{},\"addons\":[{}],\"addonFrom\":{},\"addonTitle\":{},\"addonLine\":{},\"addonTag\":{}}}",
                gifts.join(","),
                x.show_locked,
                js(&x.gift_line),
                js(&x.gift_tag),
                addons.join(","),
                x.addon_from.map_or("null".into(), |n| n.to_string()),
                js(&x.addon_title),
                js(&x.addon_line),
                js(&x.addon_tag)
            )
        }
    };
    let options: Vec<String> = b
        .options
        .iter()
        .map(|(id, name, values)| {
            let vs: Vec<String> = values.iter().map(|(vid, v)| format!("{{\"id\":{},\"value\":{}}}", js(vid), js(v))).collect();
            format!("{{\"id\":{},\"name\":{},\"values\":[{}]}}", js(id), js(name), vs.join(","))
        })
        .collect();
    let variants: Vec<String> = b
        .variants
        .iter()
        .map(|v| {
            let ids: Vec<String> = v.option_value_ids.iter().map(|i| js(i)).collect();
            format!(
                "{{\"id\":{},\"title\":{},\"pricePaise\":{},\"cap\":{},\"purchasable\":{},\"optionValueIds\":[{}]}}",
                js(&v.id),
                js(&v.title),
                v.price,
                v.cap.map_or("null".into(), |c| c.to_string()),
                v.purchasable,
                ids.join(",")
            )
        })
        .collect();
    let l = &b.look;
    format!(
        "{{\"deal\":{{\"id\":{},\"title\":{},\"tiers\":[{}],\"defaultQuantity\":{},\"extras\":{}}},\"product\":{{\"id\":{},\"title\":{},\"firstVariantId\":{},\"options\":[{}],\"variants\":[{}]}},\"look\":{{\"heading\":{},\"savings\":{},\"accentColour\":{},\"savingColour\":{},\"cardColour\":{},\"corners\":{},\"showEach\":{},\"showPicker\":{},\"showBadge\":{},\"hideStepper\":{}}},\"style\":{},\"f\":{}{}}}",
        js(&b.deal_id),
        js(&b.deal_title),
        tiers.join(","),
        b.default_quantity,
        extras,
        js(&b.product_id),
        js(&b.product_title),
        js(&b.first_variant_id),
        options.join(","),
        variants.join(","),
        js(&l.heading),
        js(&l.savings),
        js(&l.accent_colour),
        js(&l.saving_colour),
        js(&l.card_colour),
        js(&l.corners),
        l.show_each,
        l.show_picker,
        l.show_badge,
        l.hide_stepper,
        js(&b.style),
        money_format.map_or("null".into(), js),
        pricing.and_then(|p| market_json(p, &b.variants)).map(|m| format!(",\"m\":{m}")).unwrap_or_default()
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// dealArm, isBotUserAgent and visitorTiers' version B from the TS code
    /// (`tools/page_parity/gen_deal_ab.ts`).
    #[test]
    fn ab_cases() {
        let cases: Json = serde_json::from_str(include_str!("../generated/deal-ab-cases.json")).expect("cases");
        for c in cases["arms"].as_array().unwrap() {
            let test = json!({ "id": c[0], "status": c[4] });
            let got = crate::actions::deals::deal_arm(Some(&test), c[1].as_str(), c[2].as_bool().unwrap());
            let want = c[3].as_str().map(|a| a == "b");
            assert_eq!(got, want, "{c}");
        }
        for c in cases["bots"].as_array().unwrap() {
            assert_eq!(crate::actions::visitor::is_bot_user_agent(c[0].as_str()), c[1].as_bool().unwrap(), "{c}");
        }
        let tier = |t: &Json| Tier {
            quantity: t["quantity"].as_i64().unwrap(),
            method: t["method"].as_str().unwrap().into(),
            value: t["value"].as_i64().unwrap(),
            name: t["name"].as_str().unwrap().into(),
            label: t["label"].as_str().unwrap().into(),
            badge: t["badge"].as_str().unwrap().into(),
        };
        for c in cases["versions"].as_array().unwrap() {
            let a: Vec<Tier> = c["a"].as_array().unwrap().iter().map(tier).collect();
            let got = version_b(&json!({ "b": c["b"] }), &a).expect("shape");
            match (&got, c["out"].is_null()) {
                (None, true) => {}
                (Some((tiers, gift, addon)), false) => {
                    let want: Vec<Tier> = c["out"]["tiers"].as_array().unwrap().iter().map(tier).collect();
                    assert_eq!(format!("{tiers:?}"), format!("{want:?}"));
                    assert_eq!(*gift, c["out"]["gift"].as_bool().unwrap());
                    assert_eq!(*addon, c["out"]["addon"].as_bool().unwrap());
                }
                _ => panic!("{c} -> {got:?}"),
            }
        }
        assert_eq!(version_b(&json!({}), &[]).err(), Some("main-product:rust-breaks-ab"));
    }

    #[test]
    fn tier_lines() {
        assert_eq!(tier_line("", Some("₹3,599 each"), Some("₹800")).as_deref(), Some("₹3,599 each \u{b7} you save ₹800"));
        assert_eq!(tier_line("Best value: {saved} off", None, Some("₹1")).as_deref(), Some("Best value: ₹1 off"));
        assert_eq!(tier_line("", Some("₹1 each"), None).as_deref(), Some("₹1 each"));
        assert_eq!(tier_line("Hi", None, None).as_deref(), Some("Hi"));
    }

    #[test]
    fn market_data() {
        let mut p = Pricing {
            currency: "AED".into(),
            rate: 0.0431,
            adjustment_bp: 0.0,
            rounding: "x99".into(),
            fixed_minor: Default::default(),
            compare_at_fixed_minor: Default::default(),
            hide_compare_at: false,
        };
        assert_eq!(market_json(&p, &[]).unwrap(), r#"{"currency":"AED","rate":0.0431,"adjustmentBp":0,"rounding":"x99","digits":2,"locale":"en-AE"}"#);
        p.currency = "KWD".into();
        p.rate = 1.0;
        p.adjustment_bp = 1000.0;
        assert_eq!(market_json(&p, &[]).unwrap(), r#"{"currency":"KWD","rate":1,"adjustmentBp":1000,"rounding":"x99","digits":3,"locale":"en-KW"}"#);
        // The product's fixed prices, in its variants' order; others' are left out.
        let id = |n: u8| format!("01a2ffff-0000-7000-8000-0000000000{n:02}");
        let v = |n: u8| BVariant { id: id(n), title: String::new(), price: 100, cap: None, purchasable: true, option_value_ids: vec![] };
        p.fixed_minor.insert(id(2).parse().unwrap(), 4500);
        p.fixed_minor.insert(id(1).parse().unwrap(), 1250);
        p.fixed_minor.insert(id(9).parse().unwrap(), 1);
        assert_eq!(
            market_json(&p, &[v(1), v(3), v(2)]).unwrap(),
            format!(r#"{{"currency":"KWD","rate":1,"adjustmentBp":1000,"rounding":"x99","digits":3,"locale":"en-KW","fixed":{{"{}":1250,"{}":4500}}}}"#, id(1), id(2))
        );
        p.currency = "XYZ".into();
        assert_eq!(market_json(&p, &[]).unwrap(), r#"{"currency":"INR","rate":1,"adjustmentBp":0,"rounding":"none","digits":2,"locale":"en-IN"}"#);
    }

    #[test]
    fn colours_and_style() {
        let schema = vec![json!({"settings": [{"type": "color_scheme_group", "id": "color_schemes", "definition": [{"id": "background", "default": "#FFF"}]}]})];
        let settings = json!({"color_schemes": {"scheme-2": {"settings": {"text": "#111111"}}, "scheme-10": {"settings": {"text": "#222222"}}}});
        let own = json!({"shared": {"success": "#1F9254"}});
        let c = liquid_colours(settings.as_object().unwrap(), &schema, &own).ok().unwrap();
        assert_eq!((c.background.as_str(), c.text.as_str(), c.savings.as_str()), ("#ffffff", "#111111", "#1F9254"));
        assert_eq!(c.muted, "color-mix(in srgb, #111111 65%, #ffffff)");
        let look = placement(&json!({"appEmbeds": {"quantity-breaks/Offer": {"enabled": true, "settings": {"cardColour": "#fafafa", "corners": "small"}}}})).unwrap();
        assert_eq!(style(&look, &c), "--qb-bg:#fafafa;--qb-ink:#000000;--qb-muted:color-mix(in srgb, #000000 72%, #fafafa);--qb-line:color-mix(in srgb, #111111 14%, #ffffff);--qb-accent:#111111;--qb-accent-ink:#ffffff;--qb-save:#1F9254;--qb-radius:0.375rem");
        assert!(placement(&json!({"appEmbeds": {"quantity-breaks/Offer": {"enabled": false}}})).is_none());
    }
}
