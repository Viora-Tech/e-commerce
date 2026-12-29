//! A Blocks section's or group's colour scheme (`schemeBox` in blocks-kit/scheme.ts): the box
//! wears the theme's `.color-<id>` class and re-reads the Blocks colour variables from it
//! (`SCHEME_BRIDGE`), and a Group in a scheme of its own (`BlocksGroup` in blocks-group.tsx).
//!
//! The Group here is the whole of `BlocksGroup` with its scheme painted: layout.rs hands a group
//! with a scheme to `group`. Its private tables (surfaces, hovers, phone spacing) are copies of
//! layout.rs's, kept equal by hand.
use super::html::{attr, esc, group_layout, n, num, s, safe_href, truthy, Style};
use super::{slot, Cx, Props};
use serde_json::Value as Json;

/// `SCHEME_BRIDGE`: Blocks colour variable → the scheme variable it reads.
pub const BRIDGE: [(&str, &str); 11] = [
    ("--background", "var(--color-bg)"),
    ("--foreground", "var(--color-ink)"),
    ("--muted-foreground", "var(--color-muted)"),
    ("--muted", "var(--color-surface)"),
    ("--primary", "var(--color-brand)"),
    ("--primary-foreground", "var(--color-on-brand)"),
    ("--border", "var(--color-line)"),
    ("--input", "var(--color-line)"),
    ("--ring", "var(--color-accent)"),
    ("--button", "var(--color-button,var(--color-brand))"),
    ("--button-foreground", "var(--color-on-button,var(--color-on-brand))"),
];

/// `SCHEME_ID`: `^[a-z0-9-]{1,40}$`.
pub fn is_scheme(v: Option<&Json>) -> bool {
    v.and_then(Json::as_str).is_some_and(|t| (1..=40).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
}

/// `schemeBox`: the class and variables a box wears for `scheme`; empty for "same as the page".
pub fn scheme_box(v: Option<&Json>) -> (String, Style) {
    if !is_scheme(v) {
        return (String::new(), Style::new());
    }
    let mut st = Style::new();
    for (k, val) in BRIDGE {
        st.put(k, val);
    }
    (format!("color-{}", v.and_then(Json::as_str).unwrap_or("")), st)
}

// ---- Group (copies of layout.rs's tables) ----

const SURFACE_BASE: &str = "border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) bg-(--muted) text-(--foreground) shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.05),0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]";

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

/// `BlocksGroup` with its `scheme` painted (an id that is no scheme paints nothing, as React).
pub fn group(p: &Props, cx: Cx<'_>, out: &mut String) {
    let (paint_class, paint_style) = scheme_box(p.get("scheme"));
    let card = surface(s(p, "surface"));
    let corner = s(p, "mark").map(super::super::main_product::html::js_trim).unwrap_or("");
    let (place, inner) = group_layout(p, !paint_class.is_empty(), card.as_ref().map(|c| c.1));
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
    let paint = if paint_class.is_empty() {
        String::new()
    } else {
        format!("{paint_class} {} text-(--foreground)", if card.is_some() { "" } else { "bg-(--background)" })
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
        &paint,
    ]);
    let (box_class, box_style) = if extra.is_empty() {
        (place.class.clone(), place.style.clone())
    } else {
        let mut st = paint_style.clone();
        st.extend(&place.style);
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

#[cfg(test)]
mod tests {
    use super::super::{draw, Page};
    use super::*;
    use serde_json::json;
    use std::cell::RefCell;

    #[test]
    fn scheme_box_matches_react() {
        let (c, st) = scheme_box(Some(&json!("scheme-4")));
        assert_eq!(c, "color-scheme-4");
        assert_eq!(st.attr(), " style=\"--background:var(--color-bg);--foreground:var(--color-ink);--muted-foreground:var(--color-muted);--muted:var(--color-surface);--primary:var(--color-brand);--primary-foreground:var(--color-on-brand);--border:var(--color-line);--input:var(--color-line);--ring:var(--color-accent);--button:var(--color-button,var(--color-brand));--button-foreground:var(--color-on-button,var(--color-on-brand))\"");
        assert_eq!(scheme_box(Some(&json!(""))).0, "");
        assert_eq!(scheme_box(Some(&json!("Scheme-1"))).0, "");
    }

    #[test]
    fn group_in_a_scheme() {
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: None };
        let mut out = String::new();
        draw(&json!({"type":"BlocksGroup","props":{"id":"g","scheme":"scheme-2","gap":8,"content":[]}}), Cx { page: &page, card: None }, &mut out);
        assert!(page.skips.borrow().is_empty());
        assert_eq!(
            out,
            "<div data-block-id=\"g\" data-slot=\"group\" class=\"min-w-0 color-scheme-2 bg-(--background) text-(--foreground)\" style=\"--background:var(--color-bg);--foreground:var(--color-ink);--muted-foreground:var(--color-muted);--muted:var(--color-surface);--primary:var(--color-brand);--primary-foreground:var(--color-on-brand);--border:var(--color-line);--input:var(--color-line);--ring:var(--color-accent);--button:var(--color-button,var(--color-brand));--button-foreground:var(--color-on-button,var(--color-on-brand));border-radius:var(--radius)\"><div class=\"flex min-w-0 flex-col flex-nowrap items-stretch justify-start\" style=\"gap:0.5rem\"></div></div>"
        );
    }
}
