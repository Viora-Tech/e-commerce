//! The Blocks theme's layout and plain blocks: Group (`blocks-group.tsx`), the Collection page
//! section (`BlocksMainCollection` in blocks-theme-browse.tsx over `blocks-section-frame.tsx`),
//! Columns (`kit-columns.tsx`), the breadcrumb trail (`kit-product-trail.tsx`), Heading, Text,
//! Button, Grid and Empty state.
use super::html::{
    attr, bk, bk_button, button, esc, group_layout, heading_size, n, num, preset_of, s, safe_href, section_layout, truthy, yes, Style,
};
use super::{block_defaults, slot, Cx, Props, Writer};
use serde_json::{json, Value as Json};

pub fn writer(kind: &str) -> Option<Writer> {
    let w = |defaults: fn() -> Json, own: bool| Some(Writer { defaults, own, render });
    match kind {
        "BlocksGroup" => w(group_defaults, true),
        "BlocksMainCollection" => w(
            || {
                let mut d = section_group_defaults();
                d["gap"] = json!(32);
                d["paddingTop"] = json!(40);
                d["paddingBottom"] = json!(64);
                block_defaults(d, &["background", "text"], false)
            },
            true,
        ),
        "KitColumns" => w(|| json!({ "content": [], "columns": 2, "ratio": "1:1", "gap": 24, "phone": "stack" }), true),
        "KitProductTrail" => w(|| json!({}), true),
        "BlocksHeading" => w(
            || block_defaults(json!({ "text": "Heading", "width": "fit", "maxWidth": "none", "alignment": "left", "size": "h3" }), &["text", "background"], true),
            false,
        ),
        "BlocksText" => w(
            || {
                block_defaults(
                    json!({ "body": "<p>Tell shoppers what your store is about.</p>", "width": "fit", "maxWidth": "none", "alignment": "left", "preset": "p" }),
                    &["text", "background"],
                    true,
                )
            },
            false,
        ),
        "BlocksButton" => w(
            || {
                block_defaults(
                    json!({ "label": "Shop now", "href": "/collections/all", "variant": "default", "size": "default", "caps": false, "phoneFull": false, "width": "fit", "alignment": "left" }),
                    &["button", "buttonText"],
                    true,
                )
            },
            false,
        ),
        "BlocksGrid" => w(|| block_defaults(json!({ "content": [], "columns": 3, "phoneColumns": "1", "gap": 24 }), &["text"], true), false),
        "BlocksEmptyState" => w(|| block_defaults(json!({ "content": [] }), &["background", "text", "border"], true), false),
        _ => None,
    }
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "BlocksGroup" => group(p, cx, out),
        "BlocksMainCollection" => main_collection(p, cx, out),
        "KitColumns" => columns(p, cx, out),
        "KitProductTrail" => trail(cx, out),
        "BlocksHeading" => heading(p, out),
        "BlocksText" => text(p, cx, out),
        "BlocksButton" => button_block(p, out),
        "BlocksGrid" => grid(p, cx, out),
        "BlocksEmptyState" => empty_state(p, cx, out),
        _ => cx.skip(kind),
    }
}

/// `GROUP_DEFAULTS` with the Group block's empty colours and zero padding.
fn group_defaults() -> Json {
    block_defaults(
        json!({
            "content": [], "direction": "column", "align": "stretch", "justify": "start", "gap": 16, "wrap": false,
            "stackOnPhone": true, "width": "fit", "mobileWidth": "fit", "height": "fit", "maxWidth": 0,
            "borderStyle": "none", "borderWidth": 1, "radius": "", "link": ""
        }),
        &["background", "text", "border"],
        true,
    )
}

/// `SECTION_GROUP_DEFAULTS`.
pub(super) fn section_group_defaults() -> Json {
    json!({ "direction": "column", "align": "stretch", "justify": "start", "gap": 40, "wrap": false, "stackOnPhone": true, "contentWidth": "page", "paddingTop": 64, "paddingBottom": 48 })
}

// ---- Group ----

const SURFACE_BASE: &str = "border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) bg-(--muted) text-(--foreground) shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.05),0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]";

/// `SURFACE[card]`, and its `SURFACE_RADIUS`.
fn surface(v: Option<&str>) -> Option<(String, &'static str)> {
    Some(match v? {
        "card" => (format!("{SURFACE_BASE} rounded-[calc(var(--radius)*1.5)]"), "calc(var(--radius) * 1.5)"),
        "panel" => (format!("{SURFACE_BASE} rounded-[calc(var(--radius)*2)]"), "calc(var(--radius) * 2)"),
        "button" => (
            "rounded-(--radius) bg-(--button,var(--primary)) text-(--foreground) [--foreground:var(--button-foreground,var(--primary-foreground))]".into(),
            "var(--radius)",
        ),
        "banner" => (
            format!("{SURFACE_BASE} w-full overflow-hidden rounded-[calc(var(--radius)*2)] bg-[radial-gradient(55%_140%_at_92%_0%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%),radial-gradient(40%_90%_at_0%_100%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)] p-[clamp(1.25rem,3vw,3rem)]"),
            "calc(var(--radius) * 2)",
        ),
        "row" => ("rounded-(--radius) border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) bg-(--background) text-(--foreground)".into(), "var(--radius)"),
        _ => return None,
    })
}

/// `glowClass`.
fn glow(v: Option<&str>) -> &'static str {
    match v {
        Some("left") => "bg-[radial-gradient(70%_90%_at_22%_40%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)]",
        Some("right") => "bg-[radial-gradient(60%_120%_at_100%_0%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)]",
        Some("top") => "bg-[radial-gradient(90%_70%_at_50%_18%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)]",
        _ => "",
    }
}

const LIFT: &str = "motion-safe:transition-[border-color,background-color,translate] motion-safe:duration-300 hover:border-[color-mix(in_srgb,var(--primary)_55%,transparent)]! hover:bg-[color-mix(in_srgb,var(--primary)_5%,transparent)] motion-safe:hover:-translate-y-0.5";
const RAISE: &str = "group/raise motion-safe:transition-[border-color,translate] motion-safe:duration-[240ms] hover:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! motion-safe:hover:-translate-y-[0.1875rem] motion-safe:[&_[data-slot=icon]:last-child]:transition-transform motion-safe:hover:[&_[data-slot=icon]:last-child]:translate-x-1";
const BEAM: &str = "relative before:pointer-events-none before:absolute before:-inset-px before:rounded-[inherit] before:p-[0.09375rem] before:content-[''] before:[background:conic-gradient(from_var(--bk-beam-angle),transparent_0_76%,var(--primary)_90%,var(--ring)_100%)] before:[mask:linear-gradient(#000_0_0)_content-box_exclude,linear-gradient(#000_0_0)] motion-safe:before:animate-[bk-beam_4.5s_linear_infinite]";
const STRIPE: &str = "border-l-[0.1875rem]! border-l-[color-mix(in_srgb,var(--foreground)_22%,transparent)]!";
const MARK_GROUP: &str = "relative [&_[data-slot=badge]]:ms-[2.625rem]!";
const MARK_SQUARE: &str = "absolute top-3 left-3 z-[4] grid h-9 min-w-9 place-items-center rounded-(--radius) bg-(--primary) px-2 font-(family-name:--font-heading) text-base leading-none font-bold tracking-[0.04em] text-(--background)";
const FROSTED: &str = "backdrop-blur-lg backdrop-saturate-150";
const PHONE_CENTER: &str = "max-md:items-center! max-md:text-center max-md:[&>a.self-start]:self-center";
const PHONE_GAP: &str = "max-md:gap-(--bk-phone-gap)!";

fn clamp200(px: f64) -> f64 {
    px.clamp(0.0, 200.0)
}

/// `phoneSpace`: the phone padding classes and variables, or none.
fn phone_space(p: &Props) -> Option<(String, Style)> {
    let px = n(p, "phonePadding")?;
    let side = n(p, "phoneSidePadding");
    let bottom = n(p, "phoneBottomPadding");
    let padding = p.get("padding");
    let has = |k: &str| super::html::side(padding, k).unwrap_or(0.0) > 0.0;
    let class: Vec<&str> = ["top", "bottom", "left", "right"]
        .into_iter()
        .filter(|k| has(k))
        .map(|k| match k {
            "bottom" if bottom.is_some() => "max-md:pb-(--bk-phone-bottom)!",
            "left" if side.is_some() => "max-md:pl-(--bk-phone-side)!",
            "right" if side.is_some() => "max-md:pr-(--bk-phone-side)!",
            "top" => "max-md:pt-(--bk-phone-pad)!",
            "bottom" => "max-md:pb-(--bk-phone-pad)!",
            "left" => "max-md:pl-(--bk-phone-pad)!",
            _ => "max-md:pr-(--bk-phone-pad)!",
        })
        .collect();
    let mut st = Style::new();
    st.put("--bk-phone-pad", &format!("{}rem", num(clamp200(px) / 16.0)));
    if let Some(b) = bottom {
        st.put("--bk-phone-bottom", &format!("{}rem", num(clamp200(b) / 16.0)));
    }
    if let Some(sd) = side {
        st.put("--bk-phone-side", &format!("{}rem", num(clamp200(sd) / 16.0)));
    }
    Some((class.join(" "), st))
}

/// `SCHEME_ID` in blocks-kit/scheme.ts: a colour scheme of its own.
fn scheme_id(v: Option<&str>) -> bool {
    v.is_some_and(|v| v.strip_prefix("scheme-").is_some_and(|r| !r.is_empty() && r.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')))
}

fn group(p: &Props, cx: Cx<'_>, out: &mut String) {
    if scheme_id(s(p, "scheme")) || super::scheme::is_scheme(p.get("scheme")) {
        // `schemeBox` paints with the scheme's class and bridge variables (scheme.rs).
        super::scheme::group(p, cx, out);
        return;
    }
    let card = surface(s(p, "surface"));
    let corner = s(p, "mark").map(super::super::main_product::html::js_trim).unwrap_or("");
    let (place, inner) = group_layout(p, false, card.as_ref().map(|c| c.1));
    let phone = phone_space(p);
    let show_on = match s(p, "showOn").unwrap_or("all") {
        "phone" => "md:hidden",
        "phoneTablet" => "lg:hidden",
        "tabletUp" => "max-md:hidden",
        "computer" => "max-lg:hidden",
        _ => "",
    };
    let hover = match s(p, "hover") {
        Some("lift") => LIFT,
        Some("raise") => RAISE,
        Some("underline") => "hover:underline",
        _ => "",
    };
    let extra = super::html::join(&[
        if truthy(p, "frosted") { FROSTED } else { "" },
        if truthy(p, "keepWidth") { "shrink-0" } else { "" },
        if truthy(p, "phoneCenter") || truthy(p, "phoneWide") { "max-md:max-w-none!" } else { "" },
        phone.as_ref().map_or("", |x| x.0.as_str()),
        if truthy(p, "stripe") { STRIPE } else { "" },
        if corner.is_empty() { "" } else { MARK_GROUP },
        if truthy(p, "beam") { BEAM } else { "" },
        card.as_ref().map_or("", |c| c.0.as_str()),
        glow(s(p, "glow")),
        show_on,
        hover,
    ]);
    let (box_class, box_style) = if extra.is_empty() {
        (place.class.clone(), place.style.clone())
    } else {
        let mut st = place.style.clone();
        if let Some((_, ps)) = &phone {
            st.extend(ps);
        }
        (format!("{} {extra}", place.class), st)
    };
    let gap = n(p, "phoneGap").map(|g| format!("{}rem", num(clamp200(g) / 16.0)));
    let flow = super::html::join(&[&inner.class, if gap.is_some() { PHONE_GAP } else { "" }, if truthy(p, "phoneCenter") { PHONE_CENTER } else { "" }]);
    let mut flow_style = inner.style.clone();
    if let Some(g) = &gap {
        flow_style.put("--bk-phone-gap", g);
    }
    let id = s(p, "id");
    let href = s(p, "link").and_then(safe_href);
    match &href {
        Some(h) => {
            out.push_str(&format!("<a href=\"{}\"", esc(h)));
            if truthy(p, "newTab") {
                out.push_str(" target=\"_blank\" rel=\"noopener noreferrer\"");
            }
            out.push_str(&format!(
                "{} data-slot=\"group\" class=\"{}\"{}>",
                attr("data-block-id", id),
                esc(&format!("block text-inherit no-underline {box_class}")),
                box_style.attr()
            ));
        }
        None => out.push_str(&format!("<div{} data-slot=\"group\" class=\"{}\"{}>", attr("data-block-id", id), esc(&box_class), box_style.attr())),
    }
    if !corner.is_empty() {
        out.push_str(&format!("<span class=\"{}\">{}</span>", esc(MARK_SQUARE), esc(corner)));
    }
    slot(p.get("content"), "div", Some(&flow), Some(&flow_style), cx, out);
    out.push_str(if href.is_some() { "</a>" } else { "</div>" });
}

// ---- Sections ----

const FILTERS_WIDE: &str = "[&_:has([data-filters-wide]):has([data-slot=results-grid])]:flex-col! [&_:has([data-filters-wide]):has([data-slot=results-grid])]:items-stretch! [&_:has([data-filters-wide]):not(:has([data-slot=results-grid]))]:max-w-none! [&_:has([data-filters-wide]):not(:has([data-slot=results-grid]))]:w-full!";

/// `BlocksSectionFrame` with no tone, picture, link or entrance: the section element, the theme's
/// colours, then the content laid out like a group (`BlocksSectionGroup`).
pub(super) fn section_frame(p: &Props, tag: &str, slot_name: &str, class: &str, cx: Cx<'_>, out: &mut String) {
    if s(p, "customCss").is_some_and(|c| !c.trim().is_empty()) {
        cx.skip("section:customCss");
        return;
    }
    if p.get("backgroundImage").and_then(|i| i.get("url")).and_then(Json::as_str).is_some_and(|u| !u.is_empty()) {
        cx.skip("section:backgroundImage");
        return;
    }
    if s(p, "entranceAnimation").is_some_and(|a| a != "none") || s(p, "href").is_some_and(|h| !h.is_empty()) {
        cx.skip("section:entrance-or-link");
        return;
    }
    let c = super::html::colours(p);
    let fill = super::html::hex_colour(c.and_then(|c| c.get("background")));
    let mut st = super::html::colour_vars(c);
    if let Some(f) = &fill {
        st.put("backgroundColor", f);
    }
    out.push_str(&format!(
        "<{tag}{} data-slot=\"{slot_name}\" data-bk-root=\"\" class=\"{}\"{}>",
        attr("data-block-id", s(p, "id")),
        esc(&format!("relative bg-(--background) {} {class}", bk::BODY)),
        st.attr()
    ));
    let (outer, inner) = section_layout(p);
    out.push_str(&format!("<div class=\"relative\"><div class=\"{}\"{}>", esc(&outer.class), outer.style.attr()));
    slot(p.get("content"), "div", Some(&inner.class), Some(&inner.style), cx, out);
    out.push_str(&format!("</div></div></{tag}>"));
}

fn main_collection(p: &Props, cx: Cx<'_>, out: &mut String) {
    if cx.page.browse.is_none() {
        return;
    }
    section_frame(p, "section", "blocks-main-collection", FILTERS_WIDE, cx, out);
}

// ---- Columns ----

fn columns(p: &Props, cx: Cx<'_>, out: &mut String) {
    const BASE: &str = "grid w-full gap-(--kit-gap) [&>*]:min-w-0";
    const STACK: &str = "max-md:grid-cols-1";
    const SCROLL: &str = "max-md:flex max-md:snap-x max-md:snap-mandatory max-md:overflow-x-auto max-md:overscroll-x-contain max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden max-md:[&>*]:shrink-0 max-md:[&>*]:basis-[80%] max-md:[&>*]:snap-start";
    let ratio = |r: &str| -> Option<&'static str> {
        Some(match r {
            "1:1" => "md:grid-cols-2",
            "2:1" => "md:grid-cols-[2fr_1fr]",
            "1:2" => "md:grid-cols-[1fr_2fr]",
            "product" => "max-[61.8125rem]:grid-cols-1! min-[61.875rem]:grid-cols-[60%_minmax(0,1fr)] min-[61.875rem]:items-start min-[61.875rem]:[&>*:first-child]:sticky min-[61.875rem]:[&>*:first-child]:top-[calc(var(--header-sticky-height,4.75rem)+1rem)]",
            "picture" => "max-[61.8125rem]:grid-cols-1! min-[61.875rem]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-[clamp(1.5rem,4vw,4.5rem)]!",
            "details" => "max-[61.8125rem]:grid-cols-1! min-[61.875rem]:grid-cols-[minmax(0,1fr)_26rem] items-start",
            "words" => "max-[61.8125rem]:grid-cols-1! min-[61.875rem]:grid-cols-[minmax(0,3fr)_minmax(0,5fr)] items-start",
            "cart" => "max-[61.8125rem]:grid-cols-1! min-[61.875rem]:grid-cols-[minmax(0,3fr)_minmax(18.75rem,2fr)] items-start",
            "filters" => "max-lg:grid-cols-1! lg:items-start lg:has-[>*:first-child_[data-slot=filters]]:grid-cols-[17rem_minmax(0,1fr)] lg:[&>*:first-child]:sticky lg:[&>*:first-child]:top-[calc(var(--header-sticky-height,4.75rem)+0.25rem)] [&>*:first-child:not(:has([data-slot=filters]))]:hidden",
            _ => return None,
        })
    };
    let count = n(p, "columns").map(f64::round);
    let tracks = match count {
        Some(x) if x == 3.0 => "md:grid-cols-3",
        Some(x) if x == 4.0 => "md:grid-cols-2 lg:grid-cols-4",
        _ => ratio(s(p, "ratio").unwrap_or("")).unwrap_or("md:grid-cols-2"),
    };
    // `Math.max(0, Math.min(gap, 96)) / 16`: any saved value, as JS reads it (NaN stays NaN).
    let gap = super::html::js_to_number(p.get("gap"));
    let kept = if gap.is_nan() { f64::NAN } else { gap.min(96.0).max(0.0) };
    let mut st = Style::new();
    st.put("--kit-gap", &format!("{}rem", num(kept / 16.0)));
    let phone = if s(p, "phone") == Some("scroll") { SCROLL } else { STACK };
    out.push_str(&format!("<div{} data-slot=\"columns\" class=\"w-full min-w-0\">", attr("data-block-id", s(p, "id"))));
    slot(p.get("content"), "div", Some(&format!("{BASE} {phone} {tracks}")), Some(&st), cx, out);
    out.push_str("</div>");
}

// ---- Breadcrumb trail ----

/// `KitProductTrail`: a product page's product, a collection page's listing, a page's name.
fn trail(cx: Cx<'_>, out: &mut String) {
    // On a product page every trail is the product's (`meta.product`), inside a Product block
    // or any other section too.
    if let Some(l) = cx.page.product {
        return super::product_parts::trail(&super::product::Pdp::first(l), out);
    }
    let content = cx.page.content;
    let page_name = content.and_then(|c| c.page.as_ref().map(|p| p.title.as_str()).or(c.blog.as_ref().map(|b| b.title.as_str())));
    let steps: Vec<(&str, Option<&str>)> = match (cx.page.browse.filter(|v| v.kind == "collection"), page_name) {
        (Some(view), _) => vec![("Home", Some("/")), ("Collections", Some("/collections")), (view.title.as_str(), None)],
        // A content page's or blog's own name, straight after Home (`page ?? …`: '' still counts).
        (None, Some(name)) => vec![("Home", Some("/")), (name, None)],
        // A page with neither a product, a listing nor a page: the editor's hint only.
        (None, None) => return,
    };
    out.push_str("<div class=\"w-full [&amp;_.breadcrumbs]:m-0! [&amp;_.breadcrumbs]:p-0! [&amp;_ol]:text-sm! [&amp;_li]:min-w-0 [&amp;_li]:wrap-anywhere\">");
    out.push_str("<nav class=\"breadcrumbs\" aria-label=\"Breadcrumb\"><ol class=\"breadcrumbs__list\">");
    for (i, (label, href)) in steps.iter().enumerate() {
        let last = i == steps.len() - 1;
        out.push_str("<li class=\"breadcrumbs__item\">");
        if i > 0 {
            out.push_str("<span class=\"breadcrumbs__separator\" aria-hidden=\"true\"></span>");
        }
        match href.filter(|_| !last) {
            Some(h) => out.push_str(&format!("<a href=\"{}\" class=\"breadcrumbs__link\">{}</a>", esc(h), esc(label))),
            None => out.push_str(&format!("<span class=\"breadcrumbs__current\"{}>{}</span>", if last { " aria-current=\"page\"" } else { "" }, esc(label))),
        }
        out.push_str("</li>");
    }
    out.push_str("</ol></nav></div>");
}

// ---- Heading, Text, Button ----

const TIGHT: &str = "font-bold! tracking-[-0.03em]! normal-case! text-balance";
const SMALL: &str = "font-semibold! tracking-[-0.015em]! normal-case!";

/// `headingType`.
pub(super) fn heading_type(preset: &str, look: Option<&str>) -> String {
    let base = format!("{} {}", bk::HEADING, heading_size(preset));
    let extra = match look {
        Some("cardName") => {
            if preset == "h3" {
                "text-xl! leading-[1.2]! font-bold! tracking-[-0.02em]! normal-case!".to_string()
            } else {
                "text-xl! leading-[1.2]! font-semibold! tracking-[-0.015em]! normal-case!".to_string()
            }
        }
        Some("tightLarge") => format!("{TIGHT} text-[clamp(2.25rem,1.4rem+3.6vw,5rem)]! leading-[1.1]!"),
        Some("tightSmall") => format!("{TIGHT} text-[clamp(1.75rem,1.3rem+2vw,3rem)]! leading-[1.2]!"),
        Some("tightWide") => format!("{TIGHT} text-[clamp(2rem,1.3rem+2.8vw,4rem)]! leading-[1.05]!"),
        Some("tightStage") => format!("{TIGHT} text-[clamp(2.5rem,1.4rem+4.2vw,5.75rem)]! leading-[1.02]! tracking-[-0.04em]!"),
        Some("tight") => match preset {
            "h1" => format!("{TIGHT} text-[clamp(2.25rem,1.5rem+3.2vw,4.5rem)]! leading-[1.08]!"),
            "h2" => format!("{TIGHT} text-[clamp(1.875rem,1.3rem+2.5vw,3.5rem)]! leading-[1.1]!"),
            "h3" => format!("{SMALL} text-lg! leading-[1.3]!"),
            "h4" => format!("{SMALL} text-base! leading-[1.35]!"),
            _ => String::new(),
        },
        _ => String::new(),
    };
    if extra.is_empty() {
        base
    } else {
        format!("{base} {extra}")
    }
}

fn heading(p: &Props, out: &mut String) {
    let text = match p.get("text") {
        Some(Json::String(t)) if !t.is_empty() => t.as_str(),
        _ => return,
    };
    let preset = preset_of(s(p, "size"), "h3");
    let tag = match s(p, "level").filter(|l| !l.is_empty()) {
        Some(l) => preset_of(Some(l), preset),
        None => preset,
    };
    let sized = if tag == preset { String::new() } else { format!(" {preset}") };
    let class = format!(
        "{}{sized}{}{}",
        heading_type(preset, s(p, "look")),
        if truthy(p, "caps") { " uppercase!" } else { "" },
        if truthy(p, "big") { " text-[2.5rem]! leading-[1.2]! md:text-5xl!" } else { "" }
    );
    out.push_str(&format!("<{tag}{} class=\"{}\">{}</{tag}>", attr("data-block-id", s(p, "id")), esc(&class), esc(text)));
}

/// `TEXT_LOOK`.
fn text_look(v: Option<&str>) -> &'static str {
    match v {
        Some("lead") => "text-base leading-normal font-normal",
        Some("reading") => "text-base leading-[1.6] font-normal",
        Some("page") => "text-base leading-[1.7] font-normal [&_p+p]:mt-4! [&_a]:text-(--primary)! [&_a]:underline-offset-3",
        Some("story") => "text-[clamp(1rem,0.95rem+0.2vw,1.125rem)] leading-[1.7] font-normal [&_p+p]:mt-4! [&_strong]:text-(--foreground)",
        Some("caption") => "text-xs leading-normal font-normal tracking-[0.08em] uppercase",
        Some("label") => "font-(family-name:--font-heading) text-sm leading-normal font-medium tracking-[0.01em] uppercase",
        Some("overline") => "font-(family-name:--font-heading) text-xs leading-normal font-medium tracking-[0.12em] uppercase",
        Some("kicker") => "font-(family-name:--font-heading) text-xs leading-normal font-semibold tracking-[0.08em] uppercase",
        Some("small") => "text-xs leading-normal font-normal",
        Some("compact") => "text-sm leading-normal font-normal [&_strong]:font-semibold!",
        Some("ticker") => "text-xs leading-normal font-medium tracking-[0.08em] uppercase",
        Some("tickerPlain") => "text-xs leading-normal font-medium",
        Some("cardTitle") => "font-(family-name:--font-heading) text-[0.9375rem] leading-normal font-bold tracking-[0.02em] uppercase",
        Some("cardText") => "text-[0.8125rem] leading-normal font-normal",
        Some("itemTitle") => "text-[0.9375rem] leading-normal font-semibold tracking-[-0.01em]",
        Some("columnTitle") => "font-(family-name:--font-heading) text-xs leading-normal font-semibold tracking-[0.04em]",
        Some("eyebrow") => "font-(family-name:--font-heading) text-[0.6875rem] leading-normal font-semibold tracking-[0.12em] uppercase",
        _ => "",
    }
}

const DOT: &str = "flex items-center gap-2 before:size-1.5 before:shrink-0 before:rounded-full before:bg-current before:content-[''] motion-safe:before:animate-[pulse_2.6s_ease-in-out_infinite]";
const LISTS: &str = "[&_li]:ml-5! [&_ol]:list-decimal! [&_ul]:list-disc!";

fn text(p: &Props, cx: Cx<'_>, out: &mut String) {
    let preset = preset_of(s(p, "preset"), "p");
    let look = text_look(s(p, "look"));
    let paragraph = if look.is_empty() { heading_size("p") } else { look };
    let colour = match s(p, "tone") {
        Some("full") => "text-(--foreground)",
        Some("accent") => "text-(--primary)",
        Some("faint") => "text-[color-mix(in_srgb,var(--muted-foreground)_75%,var(--background))]",
        Some("tint") => "text-[color-mix(in_oklab,var(--primary)_35%,var(--foreground))]",
        _ => bk::MUTED,
    };
    let classes = if preset == "p" { format!("{paragraph} {colour}") } else { format!("{} {}", bk::HEADING, heading_size(preset)) };
    // `richtextNode` then `RichCopy`: blank copy draws nothing; else the sanitised HTML in a div.
    let body = match p.get("body") {
        None | Some(Json::Null) => String::new(),
        Some(Json::String(t)) if t.trim().is_empty() => String::new(),
        Some(Json::String(t)) => match super::super::main_product::sanitize::richtext_html(t) {
            Some(h) if h.is_empty() => String::new(),
            Some(h) => format!("<div>{h}</div>"),
            None => {
                cx.skip("BlocksText:richtext");
                return;
            }
        },
        Some(_) => {
            cx.skip("BlocksText:lexical");
            return;
        }
    };
    let class = format!("{classes} {LISTS} [&_a]:underline [&_p]:m-0 [&_p+p]:mt-2{}", if yes(p, "dot") { format!(" {DOT}") } else { String::new() });
    out.push_str(&format!("<div{} class=\"{}\">{body}</div>", attr("data-block-id", s(p, "id")), esc(&class)));
}

pub(super) fn button_block(p: &Props, out: &mut String) {
    let label = match p.get("label") {
        Some(Json::String(t)) if !t.is_empty() => t.as_str(),
        _ => return,
    };
    let variant = s(p, "variant").unwrap_or("default");
    let full = yes(p, "full");
    let phone_full = yes(p, "phoneFull");
    let extra = super::html::join(&[
        if s(p, "size") == Some("large") { button::LARGE } else { "" },
        if yes(p, "caps") { button::CAPS } else { "" },
        if full {
            "w-full"
        } else if phone_full {
            "max-md:w-full"
        } else {
            ""
        },
        if yes(p, "glow") { button::GLOW } else { "" },
    ]);
    let bar = variant == "bar";
    let wrap = if bar {
        "flex w-full justify-center"
    } else if full {
        "flex w-full"
    } else if phone_full {
        "flex max-md:w-full"
    } else {
        "flex"
    };
    let mut kids = esc(label);
    if bar {
        kids.push_str(&format!(
            "<span aria-hidden=\"true\" class=\"{}\"><svg aria-hidden=\"true\" viewBox=\"0 0 16 16\" class=\"size-4\" fill=\"none\" stroke=\"currentColor\"><path d=\"M3 8h10M9 4l4 4-4 4\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"></path></svg></span>",
            esc(button::BAR_KEY)
        ));
    }
    let extra = (!extra.is_empty()).then_some(extra);
    out.push_str(&format!(
        "<div{} class=\"{wrap}\">{}</div>",
        attr("data-block-id", s(p, "id")),
        bk_button(variant, s(p, "href"), yes(p, "newTab"), extra.as_deref(), false, &kids)
    ));
}

// ---- Grid ----

fn grid(p: &Props, cx: Cx<'_>, out: &mut String) {
    let columns = n(p, "columns").unwrap_or(3.0);
    // `Number(phoneColumns)`; 2 is two columns, anything else one.
    let phone = match p.get("phoneColumns") {
        Some(Json::String(t)) if t.trim().parse::<f64>().ok() == Some(2.0) => 2,
        Some(Json::Number(x)) if x.as_f64() == Some(2.0) => 2,
        _ => 1,
    };
    let gap = n(p, "gap").unwrap_or(24.0);
    let cols = columns.round().clamp(1.0, 6.0) as i64;
    let tablet = match n(p, "tabletColumns") {
        Some(x) if x == 1.0 => " md:max-lg:grid-cols-1!",
        Some(x) if x == 2.0 => " md:max-lg:grid-cols-2!",
        Some(x) if x == 3.0 => " md:max-lg:grid-cols-3!",
        _ => "",
    };
    let lines = yes(p, "lines");
    const GRID_LINES: &str = "-mt-px! -ml-px! w-[calc(100%_+_1px)]! [&>*]:border-(--border)! [&>*]:[border-style:solid]! [&>*]:[border-width:0.0625rem_0_0_0.0625rem]!";
    const GRID_LINES_PHONE: &str = "max-md:ml-0! max-md:w-full! max-md:gap-x-(--grid-phone-gap)! max-md:[&>*]:border-l-0!";
    const GRID_DIM: &str = "hover:[&>*:not(:hover)]:opacity-45 hover:[&>*:not(:hover)]:blur-[0.125rem] motion-safe:[&>*]:transition-[filter,opacity] motion-safe:[&>*]:duration-350";
    let extra = format!(
        "{tablet}{}{}{}",
        if lines { format!(" {GRID_LINES}") } else { String::new() },
        if yes(p, "dimOthers") { format!(" {GRID_DIM}") } else { String::new() },
        if yes(p, "firstWide") { " lg:[&>*:first-child]:col-span-2" } else { "" }
    );
    let phone_gap = n(p, "phoneGap");
    let mut st = Style::new();
    st.put("--grid-gap", &format!("{}rem", num(gap.min(96.0) / 16.0)));
    if let Some(g) = phone_gap {
        st.put("--grid-phone-gap", &format!("{}rem", num(g.clamp(0.0, 96.0) / 16.0)));
    }
    let columns_class = match cols {
        1 => "md:grid-cols-1",
        2 => "md:grid-cols-2",
        3 => "md:grid-cols-3",
        4 => "md:grid-cols-3 lg:grid-cols-4",
        5 => "md:grid-cols-3 lg:grid-cols-5",
        _ => "md:grid-cols-4 lg:grid-cols-6",
    };
    let class = format!(
        "grid w-full gap-(--grid-gap) {} {columns_class}{extra}{}",
        if phone == 2 { "grid-cols-2" } else { "grid-cols-1" },
        match phone_gap {
            Some(_) if lines => format!(" {GRID_LINES_PHONE}"),
            Some(_) => " max-md:gap-(--grid-phone-gap)!".to_string(),
            None => String::new(),
        }
    );
    out.push_str(&format!(
        "<div{} data-slot=\"blocks-grid\" class=\"{}\">",
        attr("data-block-id", s(p, "id")),
        if lines { "w-full overflow-hidden" } else { "w-full" }
    ));
    slot(p.get("content"), "div", Some(&class), Some(&st), cx, out);
    out.push_str("</div>");
}

// ---- Empty state ----

/// `emptyShows`: None where the page has neither a listing nor a cart.
fn empty_shows(when: Option<&str>, cx: Cx<'_>) -> Option<bool> {
    // `emptyShows` with no listing: over an empty cart only the blank "when" shows.
    let Some(l) = cx.page.browse else {
        return cx.page.content.and_then(|c| c.cart.as_ref()).map(|c| when.is_none() && c.page.as_ref().is_none_or(|p| p.lines.is_empty()));
    };
    let none = l.total == 0;
    let picked = !l.active.is_empty();
    let start = l.kind == "search" && l.q.as_deref().is_none_or(str::is_empty);
    Some(match when {
        Some("start") => start,
        Some("nothing") => none && !picked && !start,
        Some("filtered") => none && picked,
        Some("results") => !none || picked,
        _ => none,
    })
}

fn empty_state(p: &Props, cx: Cx<'_>, out: &mut String) {
    let when = s(p, "when").filter(|w| !w.is_empty());
    match empty_shows(when, cx) {
        Some(true) => {}
        _ => return,
    }
    let bx = s(p, "box");
    let framed = matches!(bx, Some("solid" | "none"));
    let left = s(p, "side") == Some("left");
    let items = if when == Some("results") {
        "items-stretch"
    } else if left {
        "items-start"
    } else if framed {
        "items-center text-center"
    } else {
        "items-center"
    };
    let root = if framed || left {
        let boxc = match bx {
            Some("solid") => "rounded-[calc(var(--radius)*1.35)] border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) p-8",
            Some("none") => "",
            _ => "rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-dashed border-(--border) p-8",
        };
        format!("w-full {boxc}")
    } else {
        "flex w-full flex-col items-center gap-4 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-dashed border-(--border) px-6 py-16 text-center".to_string()
    };
    let gap = n(p, "gap");
    let class = format!("flex flex-col {items} {}", if gap.is_some() { "gap-(--empty-gap)" } else { "gap-3" });
    out.push_str(&format!("<div class=\"{}\" data-slot=\"empty-state\">", esc(&root)));
    match gap {
        Some(g) => {
            let mut st = Style::new();
            st.put("--empty-gap", &format!("{}rem", num(g / 16.0)));
            slot(p.get("content"), "div", Some(&class), Some(&st), cx, out);
        }
        None => slot(p.get("content"), "div", Some(&class), None, cx, out),
    }
    out.push_str("</div>");
}

#[cfg(test)]
mod tests {
    use super::super::{draw, BrowseView, Page};
    use super::*;
    use std::cell::RefCell;

    fn view(total: i64, active: usize) -> BrowseView {
        BrowseView {
            kind: "collection",
            title: "Glasspads".into(),
            total,
            active: (0..active).map(|i| (format!("c{i}"), "/x".into())).collect(),
            ..BrowseView::default()
        }
    }

    fn render(item: Json, v: Option<&BrowseView>) -> (String, Vec<String>) {
        let page = Page { browse: v, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: None };
        let mut out = String::new();
        draw(&item, Cx { page: &page, card: None }, &mut out);
        let skips = page.skips.borrow().clone();
        (out, skips)
    }

    #[test]
    fn group_matches_react() {
        let item = json!({"type":"BlocksGroup","props":{"id":"BlocksGroup-wm-main-32","gap":24,"link":"","wrap":false,"align":"stretch","width":"fill","height":"fit","radius":"","colours":{"text":"","border":"","background":""},"content":[],"justify":"start","padding":{"top":0,"left":0,"right":0,"bottom":0},"maxWidth":0,"phoneGap":16,"direction":"column","borderStyle":"none","borderWidth":1,"mobileWidth":"fill","stackOnPhone":true}});
        let (out, _) = render(item, None);
        assert_eq!(
            out,
            "<div data-block-id=\"BlocksGroup-wm-main-32\" data-slot=\"group\" class=\"min-w-0 md:flex-1 max-md:w-full max-md:self-stretch\"><div class=\"flex min-w-0 flex-col flex-nowrap items-stretch justify-start max-md:gap-(--bk-phone-gap)!\" style=\"gap:1.5rem;--bk-phone-gap:1rem\"></div></div>"
        );
    }

    #[test]
    fn group_show_on_computer() {
        let item = json!({"type":"BlocksGroup","props":{"id":"g","gap":16,"showOn":"computer","width":"fill","mobileWidth":"fill","content":[]}});
        let (out, _) = render(item, None);
        assert_eq!(
            out,
            "<div data-block-id=\"g\" data-slot=\"group\" class=\"min-w-0 md:flex-1 max-md:w-full max-md:self-stretch max-lg:hidden\"><div class=\"flex min-w-0 flex-col flex-nowrap items-stretch justify-start\" style=\"gap:1rem\"></div></div>"
        );
    }

    #[test]
    fn heading_and_text_match_react() {
        let v = view(0, 1);
        let item = json!({"type":"BlocksEmptyState","props":{"id":"e","box":"solid","gap":8,"side":"left","when":"filtered","colours":{"text":"","border":"","background":""},"content":[
            {"type":"BlocksHeading","props":{"id":"BlocksHeading-wm-main-18","look":"cardName","size":"h3","text":"No products match these filters","width":"fit","colours":{"text":"","background":""},"padding":{"top":0,"left":0,"right":0,"bottom":0},"maxWidth":"none","alignment":"left"}},
            {"type":"BlocksText","props":{"id":"BlocksText-wm-main-19","body":"<p>Try removing a filter or two.</p>","look":"lead","width":"fit","preset":"p","colours":{"text":"","background":""},"padding":{"top":0,"left":0,"right":0,"bottom":0},"maxWidth":"none","alignment":"left"}}
        ],"padding":{"top":0,"left":0,"right":0,"bottom":0}}});
        let (out, skips) = render(item, Some(&v));
        assert!(skips.is_empty(), "{skips:?}");
        assert_eq!(
            out,
            "<div class=\"w-full rounded-[calc(var(--radius)*1.35)] border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) p-8\" data-slot=\"empty-state\"><div class=\"flex flex-col items-start gap-(--empty-gap)\" style=\"--empty-gap:0.5rem\"><h3 data-block-id=\"BlocksHeading-wm-main-18\" class=\"m-0 font-(family-name:--font-heading) font-semibold text-(--foreground) text-base leading-normal text-xl! leading-[1.2]! font-bold! tracking-[-0.02em]! normal-case!\">No products match these filters</h3><div data-block-id=\"BlocksText-wm-main-19\" class=\"text-base leading-normal font-normal text-(--muted-foreground) [&amp;_li]:ml-5! [&amp;_ol]:list-decimal! [&amp;_ul]:list-disc! [&amp;_a]:underline [&amp;_p]:m-0 [&amp;_p+p]:mt-2\"><div><p>Try removing a filter or two.</p></div></div></div></div>"
        );
        // Not filtered: nothing.
        let v2 = view(3, 0);
        let (out2, _) = render(json!({"type":"BlocksEmptyState","props":{"when":"filtered","content":[]}}), Some(&v2));
        assert_eq!(out2, "");
    }

    #[test]
    fn trail_matches_react() {
        let v = view(21, 0);
        let (out, _) = render(json!({"type":"KitProductTrail","props":{"id":"t"}}), Some(&v));
        assert_eq!(
            out,
            "<div class=\"w-full [&amp;_.breadcrumbs]:m-0! [&amp;_.breadcrumbs]:p-0! [&amp;_ol]:text-sm! [&amp;_li]:min-w-0 [&amp;_li]:wrap-anywhere\"><nav class=\"breadcrumbs\" aria-label=\"Breadcrumb\"><ol class=\"breadcrumbs__list\"><li class=\"breadcrumbs__item\"><a href=\"/\" class=\"breadcrumbs__link\">Home</a></li><li class=\"breadcrumbs__item\"><span class=\"breadcrumbs__separator\" aria-hidden=\"true\"></span><a href=\"/collections\" class=\"breadcrumbs__link\">Collections</a></li><li class=\"breadcrumbs__item\"><span class=\"breadcrumbs__separator\" aria-hidden=\"true\"></span><span class=\"breadcrumbs__current\" aria-current=\"page\">Glasspads</span></li></ol></nav></div>"
        );
    }

    #[test]
    fn section_frame_matches_react() {
        let v = view(21, 0);
        let (out, _) = render(
            json!({"type":"BlocksMainCollection","props":{"id":"KitSection-wm-main","gap":12,"wrap":false,"align":"stretch","colours":{"text":"","background":""},"content":[],"justify":"start","direction":"column","paddingTop":40,"contentWidth":"wide","stackOnPhone":true,"paddingBottom":64}}),
            Some(&v),
        );
        assert!(out.starts_with("<section data-block-id=\"KitSection-wm-main\" data-slot=\"blocks-main-collection\" data-bk-root=\"\" class=\"relative bg-(--background) font-(family-name:--font-body) text-(--foreground) [&amp;_:has([data-filters-wide]):has([data-slot=results-grid])]:flex-col!"), "{out}");
        assert!(out.ends_with("<div class=\"relative\"><div class=\"w-full max-w-(--bk-wide,90rem) px-(--bk-wide-sides,clamp(1.25rem,2.5vw,2.5rem))\" style=\"margin-inline:auto;padding-top:2.5rem;padding-bottom:4rem\"><div class=\"flex flex-col\" style=\"gap:0.75rem\"></div></div></div></section>"), "{out}");
    }
}
