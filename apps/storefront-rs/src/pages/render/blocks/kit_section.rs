//! The kit's page section and marquee: `KitSection` (kit-section.tsx over
//! blocks-section-frame.tsx, in its colour scheme box) and `KitMarquee` (kit-marquee.tsx).
use super::html::{attr, bk, colour_vars, colours, esc, hex_colour, join, num, s, section_layout, truthy, Style};
use super::scheme::scheme_box;
use super::{slot, Cx, Props, Writer};
use serde_json::{json, Value as Json};

pub fn writer(kind: &str) -> Option<Writer> {
    match kind {
        "KitSection" => Some(Writer { defaults: section_defaults, own: true, render }),
        "KitMarquee" => Some(Writer { defaults: || json!({ "content": [], "speed": 40, "reverse": false, "pauseOnHover": true, "gap": 32 }), own: true, render }),
        _ => None,
    }
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "KitSection" => kit_section(p, cx, out),
        "KitMarquee" => marquee(p, cx, out),
        _ => cx.skip(kind),
    }
}

/// `{ content: [], ...SECTION_GROUP_DEFAULTS, scheme, backdrop, wash, minHeight, lines }`.
fn section_defaults() -> Json {
    json!({
        "content": [], "direction": "column", "align": "stretch", "justify": "start", "gap": 40, "wrap": false,
        "stackOnPhone": true, "contentWidth": "page", "paddingTop": 64, "paddingBottom": 48,
        "scheme": "", "backdrop": { "url": "", "alt": "" }, "wash": 0, "minHeight": "none", "lines": false
    })
}

const LINES: &str = "border-y-[length:var(--border-width,0.0625rem)] border-(--border)";
const CREST: &str = "rounded-t-[clamp(1rem,1.578vw,1.875rem)] overflow-clip";
const INSET: &str = "mx-2! overflow-clip rounded-[calc(var(--radius)*2)] border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) md:mx-3!";
const BEHIND_HEADER: &str = "-mt-16! md:-mt-18!";
const UNDERLAP: &str = "after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[clamp(1rem,1.578vw,1.875rem)] after:bg-(--background) after:content-['']";
const WITH_REVIEWS: &str = "not-has-[article]:hidden";
const STAGE_BOX: &str = "overflow-clip rounded-b-[calc(var(--radius)*2)]";

/// `PLAIN_URL`: an http(s) or same-site address with no spaces or quotes.
fn plain_url(u: &str) -> bool {
    let rest = if let Some(r) = u.strip_prefix("https://").or_else(|| u.strip_prefix("http://")) {
        r
    } else if let Some(r) = u.strip_prefix('/') {
        if r.starts_with('/') || r.starts_with('\\') {
            return false;
        }
        r
    } else {
        return false;
    };
    !rest.chars().any(|c| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>'))
}

fn kit_section(p: &Props, cx: Cx<'_>, out: &mut String) {
    let backdrop = p.get("backdrop").and_then(|b| b.get("url")).and_then(Json::as_str).unwrap_or("");
    let backdrop = (!backdrop.is_empty() && plain_url(backdrop)).then_some(backdrop);
    // A stage: the picture fills a tall section, words in the media tone over a deep shade.
    let tall = backdrop.is_some() && p.get("stage") == Some(&Json::Bool(true));
    // `KitStarField`: a canvas the page script draws rising stars on (`home_script.rs`).
    let sky = if truthy(p, "stars") { "<canvas data-slot=\"stars\" aria-hidden=\"true\" class=\"pointer-events-none absolute inset-0 size-full!\"></canvas>" } else { "" };
    let (scheme_class, scheme_style) = scheme_box(p.get("scheme"));
    let wrap = join(&[
        &scheme_class,
        if truthy(p, "needsReviews") { WITH_REVIEWS } else { "" },
        if truthy(p, "crest") { CREST } else { "" },
        if truthy(p, "inset") { INSET } else { "" },
        if truthy(p, "behindHeader") { BEHIND_HEADER } else { "" },
        if truthy(p, "stage") { STAGE_BOX } else { "" },
    ]);
    let height = match s(p, "minHeight") {
        Some("half") => "min-h-[50svh]",
        Some("screen") => "min-h-svh",
        _ => "",
    };
    let height = if tall { STAGE_ROOT } else { height };
    let class = format!("{height} {} {}", if truthy(p, "lines") { LINES } else { "" }, if truthy(p, "underlap") { UNDERLAP } else { "" });
    let class = class.trim();
    out.push_str(&format!("<div class=\"{}\"{}>", esc(&wrap), scheme_style.attr()));
    // The backdrop: the picture (lazy, no blur) under a wash of 0 to 90 %.
    let mut picture = String::new();
    if let Some(url) = backdrop {
        let image = p.get("backdrop");
        let pic = super::home::Pic { url, variants: image.and_then(|i| i.get("variants")).and_then(Json::as_object), thumbhash: None, width: None };
        let img = super::home::picture(&pic, &super::home::PicOpts { alt: "", class: Some("size-full! object-cover"), fill: true, no_blur: true, eager: tall, sizes: Some("max(100vw, 134vh)"), ..Default::default() }).unwrap_or_default();
        let wash = match p.get("wash") {
            Some(Json::Number(n)) => n.as_f64().unwrap_or(0.0),
            Some(Json::String(t)) => t.trim().parse::<f64>().unwrap_or(0.0),
            Some(Json::Bool(true)) => 1.0,
            _ => 0.0,
        };
        let dim = if wash.is_finite() { wash.clamp(0.0, 90.0) / 100.0 } else { 0.0 };
        picture.push_str(&format!("<div aria-hidden=\"true\" class=\"absolute inset-0 overflow-hidden\">{img}"));
        if tall {
            picture.push_str(&format!("<div class=\"{}\"></div>", esc(STAGE_SHADE)));
        } else if dim > 0.0 {
            picture.push_str(&format!(
                "<div class=\"absolute inset-0 {}\" style=\"opacity:{}\"></div>",
                if s(p, "washTone") == Some("page") { "bg-(--background)" } else { "bg-black" },
                super::html::num(dim)
            ));
        }
        picture.push_str(sky);
        picture.push_str("</div>");
    } else {
        picture.push_str(sky);
    }
    if !framed(p, "section", "kit-section", class, &picture, tall, cx, out) {
        // Handed back: what was written is thrown away with the page.
        return;
    }
    out.push_str("</div>");
}

/// `BlocksSectionFrame` with no tone, picture, link or entrance (a copy of layout.rs's, which is
/// private). False when it handed the page back.
pub(super) fn section_frame(p: &Props, tag: &str, slot_name: &str, class: &str, cx: Cx<'_>, out: &mut String) -> bool {
    framed(p, tag, slot_name, class, "", false, cx, out)
}

/// `section_frame` with a backdrop drawn under the blocks (`backdrop`).
fn framed(p: &Props, tag: &str, slot_name: &str, class: &str, backdrop: &str, media: bool, cx: Cx<'_>, out: &mut String) -> bool {
    if s(p, "customCss").is_some_and(|c| !c.trim().is_empty()) {
        cx.skip("section:customCss");
        return false;
    }
    if p.get("backgroundImage").and_then(|i| i.get("url")).and_then(Json::as_str).is_some_and(|u| !u.trim().is_empty()) {
        cx.skip("section:backgroundImage");
        return false;
    }
    if s(p, "entranceAnimation").is_some_and(|a| a != "none") || s(p, "href").is_some_and(|h| !h.is_empty()) {
        cx.skip("section:entrance-or-link");
        return false;
    }
    let c = colours(p);
    let fill = hex_colour(c.and_then(|c| c.get("background")));
    // `toneVars('media')` first, then the colours.
    let mut st = Style::new();
    if media {
        st.put("--foreground", "#ffffff").put("--muted-foreground", "rgb(255 255 255 / 0.85)").put("--border", "rgb(255 255 255 / 0.7)").put("--muted", "rgb(255 255 255 / 0.12)").put("color", "#ffffff");
    }
    st.extend(&colour_vars(c));
    if let Some(f) = &fill {
        st.put("backgroundColor", f);
    }
    out.push_str(&format!(
        "<{tag}{} data-slot=\"{slot_name}\" data-bk-root=\"\" class=\"{}\"{}>",
        attr("data-block-id", s(p, "id")),
        esc(&format!("relative bg-(--background) {} {class}", bk::BODY)),
        st.attr()
    ));
    out.push_str(backdrop);
    let (outer, inner) = section_layout(p);
    out.push_str(&format!("<div class=\"relative\"><div class=\"{}\"{}>", esc(&outer.class), outer.style.attr()));
    slot(p.get("content"), "div", Some(&inner.class), Some(&inner.style), cx, out);
    out.push_str(&format!("</div></div></{tag}>"));
    true
}

const STAGE_ROOT: &str = "flex min-h-[max(38rem,92svh)] flex-col justify-end bg-[#0a0a0a]! md:min-h-[max(36rem,calc(100svh-3.5rem))]";
const STAGE_SHADE: &str = "absolute inset-0 bg-[linear-gradient(to_top,rgb(10_10_10/0.96)_8%,rgb(10_10_10/0.78)_52%,rgb(10_10_10/0.66))] md:bg-[linear-gradient(90deg,rgb(10_10_10/0.94)_0%,rgb(10_10_10/0.74)_60%,rgb(10_10_10/0.62)_80%,rgb(10_10_10/0.2)),linear-gradient(to_top,rgb(10_10_10/0.55),transparent_30%),linear-gradient(to_bottom,rgb(10_10_10/0.5),transparent_20%)] xl:bg-[linear-gradient(90deg,rgb(10_10_10/0.94)_0%,rgb(10_10_10/0.74)_36%,rgb(10_10_10/0.62)_56%,rgb(10_10_10/0.1)_80%,transparent),linear-gradient(to_top,rgb(10_10_10/0.55),transparent_30%),linear-gradient(to_bottom,rgb(10_10_10/0.5),transparent_20%)]";

// ---- Marquee ----

const COPY: &str = "flex shrink-0 items-center gap-(--kit-gap) pr-(--kit-gap)";
const COPY_IN: &str = "flex shrink-0 items-center gap-(--kit-gap) pl-(--kit-gap)";
const STAR: &str = "whitespace-nowrap [&>*>*]:flex [&>*>*]:items-center [&>*>*]:after:ml-(--kit-gap) [&>*>*]:after:text-[0.625rem] [&>*>*]:after:opacity-50 [&>*>*]:after:content-['✦'/'']";
const MOVING: &str = "animate-[marquee_var(--kit-duration)_linear_infinite] motion-reduce:animate-none";
const FADED_ENDS: &str = "[mask-image:linear-gradient(90deg,transparent,#000_2rem,#000_calc(100%-2rem),transparent)]";
const SOFT_EDGES: &str = "relative motion-safe:[mask-image:linear-gradient(to_right,transparent,#000_8%,#000_92%,transparent)] motion-reduce:before:hidden motion-reduce:after:hidden before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:z-[2] before:w-[14%] before:backdrop-blur-[0.3125rem] before:[mask-image:linear-gradient(90deg,#000,transparent)] before:content-[''] after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:z-[2] after:w-[14%] after:backdrop-blur-[0.3125rem] after:[mask-image:linear-gradient(-90deg,#000,transparent)] after:content-['']";

/// `Number(v)` for a saved setting.
pub(super) fn js_number(v: Option<&Json>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Json::Null) => 0.0,
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Number(x)) => x.as_f64().unwrap_or(f64::NAN),
        Some(Json::String(t)) => {
            let t = t.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse().unwrap_or(f64::NAN)
            }
        }
        Some(_) => f64::NAN,
    }
}

/// `Number(v) || fallback`.
fn or(v: Option<&Json>, fallback: f64) -> f64 {
    let x = js_number(v);
    if x.is_nan() || x == 0.0 {
        fallback
    } else {
        x
    }
}

fn marquee(p: &Props, cx: Cx<'_>, out: &mut String) {
    // `KitMarqueeMotion`: the row speeds up with the page's scroll (the page script, `home_script.rs`).
    let follow = truthy(p, "followScroll");
    let soft = truthy(p, "softEdges");
    let mut st = Style::new();
    st.put("--kit-duration", &format!("{}s", num(or(p.get("speed"), 40.0).clamp(4.0, 240.0))));
    st.put("--kit-gap", &format!("{}rem", num(or(p.get("gap"), 0.0).clamp(0.0, 96.0) / 16.0)));
    st.put("--gap", "0rem");
    let copy = if truthy(p, "fadedEnds") { COPY_IN } else { COPY };
    let star = if s(p, "separator") == Some("star") { STAR } else { "" };
    let motion = join(&[
        MOVING,
        if truthy(p, "reverse") { "[animation-direction:reverse]" } else { "" },
        if truthy(p, "pauseOnHover") { "group-hover:[animation-play-state:paused]" } else { "" },
        if follow { "group-data-away:[animation-play-state:paused]" } else { "" },
    ]);
    let root = join(&[
        "group flex overflow-hidden",
        if soft { SOFT_EDGES } else { "" },
        if truthy(p, "fadedEnds") { FADED_ENDS } else { "" },
        if soft || follow { "motion-reduce:overflow-x-auto [scrollbar-width:none]" } else { "" },
    ]);
    out.push_str(&format!("<div{} class=\"{}\"{}>", attr("data-block-id", s(p, "id")), esc(&root), st.attr()));
    if follow {
        out.push_str("<span hidden=\"\"></span>");
    }
    let row = join(&[copy, star, &motion]);
    out.push_str(&format!("<div class=\"{}\">", esc(&row)));
    slot(p.get("content"), "div", Some("contents"), None, cx, out);
    out.push_str(&format!("</div><div aria-hidden=\"true\" inert=\"\" class=\"{}\">", esc(&join(&[&row, "motion-reduce:hidden"]))));
    slot(p.get("content"), "div", Some("contents"), None, cx, out);
    out.push_str("</div></div>");
}
