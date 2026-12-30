//! The footer's own leaf blocks and its frame: `BlocksFooter` (blocks-footer-frame.tsx),
//! Social icons, Icon, Divider (`BkSeparator`), Payment icons, Copyright and the Email signup
//! (blocks-email-signup.tsx, whose form posts to the plain newsletter endpoint, see `script`).
use super::html::{attr, bk, colour_vars, colours, esc, hex_colour, join, s, safe_href, section_layout, yes};
use super::{block_defaults, slot, Cx, Props, Writer};
use crate::pages::render::main_product::html::{icon as zd_icon, js_trim};
use serde_json::{json, Value as Json};
use std::sync::OnceLock;

/// Where every plain-page newsletter form posts (Next's `theme-actions/newsletter`, the same one
/// the Liquid themes' `{% form 'customer' %}` uses): 303 back with `?form_posted=customer`.
pub const NEWSLETTER: &str = "/theme-actions/newsletter";

pub fn writer(kind: &str) -> Option<Writer> {
    let leaf = |defaults: fn() -> Json| Some(Writer { defaults, own: false, render });
    match kind {
        "BlocksFooter" => Some(Writer {
            defaults: || {
                let mut d = json!({
                    "content": [], "direction": "column", "align": "stretch", "justify": "start", "gap": 40, "wrap": false,
                    "stackOnPhone": true, "contentWidth": "page", "paddingTop": 64, "paddingBottom": 48
                });
                d["colours"] = super::colours_default(&["background", "text"]);
                d
            },
            own: true,
            render,
        }),
        "BlocksSocialIcons" => leaf(|| {
            block_defaults(
                json!({ "links": [{ "platform": "instagram", "url": "" }, { "platform": "youtube", "url": "" }, { "platform": "whatsapp", "url": "" }], "width": "fit", "alignment": "left" }),
                &["text"],
                true,
            )
        }),
        "BlocksIcon" => leaf(|| block_defaults(json!({ "icon": "truck", "label": "", "size": "medium", "width": "fit", "alignment": "left" }), &["text"], true)),
        "BlocksDivider" => leaf(|| block_defaults(json!({ "style": "solid", "width": "fit", "alignment": "left" }), &["line"], true)),
        "BlocksPaymentIcons" => leaf(|| {
            block_defaults(
                json!({ "methods": [{ "label": "UPI" }, { "label": "RuPay" }, { "label": "Visa" }, { "label": "Mastercard" }, { "label": "COD" }], "width": "fit", "alignment": "left" }),
                &["text", "pill"],
                true,
            )
        }),
        "BlocksCopyright" => leaf(|| block_defaults(json!({ "text": "© {year} {store}. All rights reserved.", "width": "fit", "alignment": "left" }), &["text"], true)),
        "BlocksEmailSignup" => leaf(|| {
            block_defaults(json!({ "heading": "", "placeholder": "you@email.com", "button": "Join", "width": "fit", "alignment": "left" }), &["button", "buttonText", "input"], true)
        }),
        _ => None,
    }
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "BlocksFooter" => footer(p, cx, out),
        "BlocksSocialIcons" => social(p, out),
        "BlocksIcon" => out.push_str(&blocks_icon(p)),
        "BlocksDivider" => divider(p, out),
        "BlocksPaymentIcons" => payment(p, out),
        "BlocksCopyright" => copyright(p, cx, out),
        "BlocksEmailSignup" => signup(p, out),
        _ => cx.skip(kind),
    }
}

// ---- Footer frame ----

fn footer(p: &Props, cx: Cx<'_>, out: &mut String) {
    if s(p, "customCss").is_some_and(|c| !c.trim().is_empty()) {
        cx.skip("BlocksFooter:customCss");
        return;
    }
    if p.get("backgroundImage").and_then(|i| i.get("url")).and_then(Json::as_str).is_some_and(|u| !u.trim().is_empty()) {
        cx.skip("BlocksFooter:backgroundImage");
        return;
    }
    if s(p, "entranceAnimation").is_some_and(|a| a != "none") {
        cx.skip("BlocksFooter:entranceAnimation");
        return;
    }
    let c = colours(p);
    let fill = hex_colour(c.and_then(|c| c.get("background"))).or_else(|| hex_colour(p.get("background")));
    // `colourVars({ ...colours, background: fill })`, then `backgroundColor: fill`.
    let mut merged: Props = c.cloned().unwrap_or_default();
    merged.insert("background".into(), fill.clone().map_or(Json::Null, Json::String));
    let mut st = colour_vars(Some(&merged));
    st.set("backgroundColor", fill);
    out.push_str(&format!(
        "<footer{} data-slot=\"blocks-footer\" data-bk-root=\"\" class=\"overflow-x-clip bg-(--background) {}\"{}>",
        attr("data-block-id", s(p, "id")),
        esc(bk::BODY),
        st.attr()
    ));
    let (outer, inner) = section_layout(p);
    out.push_str(&format!("<div class=\"{}\"{}>", esc(&outer.class), outer.style.attr()));
    slot(p.get("content"), "div", Some(&inner.class), Some(&inner.style), cx, out);
    out.push_str("</div></footer>");
}

// ---- Social icons ----

fn social_name(platform: &str) -> Option<(&'static str, &'static str)> {
    // (icon, `copy.socialNames`)
    Some(match platform {
        "instagram" => ("instagram", "Instagram"),
        "whatsapp" => ("whatsapp", "WhatsApp"),
        "youtube" => ("youtube", "YouTube"),
        "facebook" => ("facebook", "Facebook"),
        "twitter" => ("twitter", "X"),
        "discord" => ("discord", "Discord"),
        _ => return None,
    })
}

const CIRCLE: &str = "size-10 items-center justify-center border-[length:var(--border-width,0.0625rem)] border-(--border) text-(--foreground) hover:border-(--foreground) hover:bg-(--foreground) hover:text-(--background) motion-safe:transition-[color,background-color,border-color,translate]";
const SMALL: &str = "text-(--foreground) opacity-70 transition-opacity hover:opacity-100";
const BAR: &str = "size-7 items-center justify-center text-(--foreground) opacity-80 transition-opacity hover:opacity-100";

fn social(p: &Props, out: &mut String) {
    let links: Vec<&Json> = p
        .get("links")
        .and_then(Json::as_array)
        .map(|a| a.iter().filter(|l| l.get("platform").and_then(Json::as_str).and_then(social_name).is_some()).collect())
        .unwrap_or_default();
    if links.is_empty() {
        return;
    }
    let size = s(p, "size");
    let circles = yes_truthy(p, "circles");
    let glyph = match size {
        Some("small" | "bar") => 16,
        Some("large") => 32,
        _ if circles => 18,
        _ => 20,
    };
    let gap = match size {
        Some("bar") => "gap-0.5",
        Some("small") => "gap-4",
        Some("large") => "gap-3",
        _ if !circles => "gap-3",
        _ => "gap-2",
    };
    let look = if circles {
        format!("{CIRCLE} {}", if yes_truthy(p, "square") { "rounded-(--radius) motion-safe:hover:-translate-y-0.5" } else { "rounded-full" })
    } else {
        match size {
            Some("small") => SMALL.to_string(),
            Some("bar") => BAR.to_string(),
            _ => bk::LINK.to_string(),
        }
    };
    out.push_str(&format!("<ul{} class=\"m-0 flex list-none flex-wrap items-center {gap} p-0\">", attr("data-block-id", s(p, "id"))));
    for l in links {
        let (icon, name) = social_name(l.get("platform").and_then(Json::as_str).unwrap_or("")).unwrap_or(("", ""));
        let svg = zd_icon(icon, glyph);
        out.push_str("<li class=\"flex\">");
        match l.get("url").and_then(Json::as_str).and_then(safe_href) {
            Some(h) => out.push_str(&format!(
                "<a href=\"{}\" aria-label=\"{}\" target=\"_blank\" rel=\"noreferrer\" class=\"{}\">{svg}</a>",
                esc(&h),
                esc(name),
                esc(&format!("flex {look} {}", bk::FOCUS))
            )),
            None => out.push_str(&format!("<span class=\"flex {}\" title=\"{}\">{svg}</span>", bk::MUTED, esc(name))),
        }
        out.push_str("</li>");
    }
    out.push_str("</ul>");
}

fn yes_truthy(p: &Props, k: &str) -> bool {
    super::html::truthy(p, k)
}

// ---- Icon ----

const GLYPHS_JSON: &str = include_str!("footer_glyphs.json");

/// `BLOCKS_ICONS` and `PAYMENT_MARKS`, generated from blocks-icon-set.ts and payment-marks.ts.
fn glyphs() -> &'static Json {
    static G: OnceLock<Json> = OnceLock::new();
    G.get_or_init(|| serde_json::from_str(GLYPHS_JSON).expect("footer glyphs json"))
}

const DISC: &str = "grid size-11 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]";
const PLATE: &str = "relative inline-flex size-14 items-center justify-center rounded-full border-[length:var(--border-width,0.0625rem)] border-[color-mix(in_srgb,var(--foreground)_18%,transparent)] bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] shadow-[0_0.75rem_2.5rem_-0.875rem_color-mix(in_oklab,var(--primary)_90%,transparent)]";
const SQUARE: &str = "grid size-10 shrink-0 place-items-center rounded-(--radius) bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]";
const TILE: &str = "grid size-[2.125rem] shrink-0 place-items-center rounded-[calc(var(--radius)*0.85)] bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]";
const DOT: &str = "absolute right-px bottom-px size-3 rounded-full bg-[#1f9254] shadow-[0_0_0_0.1875rem_var(--background)] motion-safe:animate-pulse";

/// `BlocksIcon` on the live store (no design-mode block id).
pub(super) fn blocks_icon(p: &Props) -> String {
    let name = s(p, "icon").unwrap_or("");
    let Some(body) = glyphs().get("icons").and_then(|i| i.get(name)).and_then(Json::as_str) else { return String::new() };
    let (plate, dot, disc, tile, square, accent, muted) = (yes(p, "plate"), yes(p, "dot"), yes(p, "disc"), yes(p, "tile"), yes(p, "square"), yes(p, "accent"), yes(p, "muted"));
    let label = s(p, "label").unwrap_or("");
    let size = match s(p, "size").unwrap_or("medium") {
        "tiny" => "size-3",
        "xsmall" => "size-4",
        "small" => "size-5",
        "large" => "size-12",
        _ => "size-8",
    };
    let colour = if disc || square || accent {
        "text-(--primary)"
    } else if muted {
        "text-(--muted-foreground)"
    } else {
        "text-(--foreground)"
    };
    let glyph = format!(
        "<svg data-slot=\"icon\" viewBox=\"0 0 24 24\" fill=\"none\" class=\"block shrink-0 {colour} {}\"{}>{body}</svg>",
        if plate { "size-7" } else { size },
        if label.is_empty() { " aria-hidden=\"true\"".to_string() } else { format!(" role=\"img\" aria-label=\"{}\"", esc(label)) }
    );
    if plate {
        format!("<span data-slot=\"icon-plate\" class=\"{}\">{glyph}{}</span>", esc(PLATE), if dot { format!("<span aria-hidden=\"true\" class=\"{}\"></span>", esc(DOT)) } else { String::new() })
    } else if disc || square || tile {
        let (slot, class) = if disc {
            ("icon-disc", DISC)
        } else if square {
            ("icon-square", SQUARE)
        } else {
            ("icon-tile", TILE)
        };
        format!("<span data-slot=\"{slot}\" class=\"{}\">{glyph}</span>", esc(class))
    } else {
        glyph
    }
}

// ---- Divider ----

fn divider(p: &Props, out: &mut String) {
    let line = if s(p, "style") == Some("dashed") { "border-dashed" } else { "border-solid" };
    out.push_str(&format!(
        "<hr data-slot=\"separator\"{} class=\"w-full shrink-0 border-0 border-t-(length:--border-width) {line} border-(--border){}{}\"/>",
        attr("data-block-id", s(p, "id")),
        if yes(p, "bleed") { " relative left-1/2 w-screen! -translate-x-1/2" } else { "" },
        if yes(p, "strong") { " border-[color-mix(in_srgb,var(--foreground)_18%,transparent)]!" } else { "" }
    ));
}

// ---- Payment icons ----

const PILL: &str = "inline-flex h-7 items-center rounded-full border-(length:--border-width) border-(--border) px-3 text-xs text-(--muted-foreground)";
const CARD: &str = "grid h-6 w-[2.375rem] place-items-center overflow-hidden rounded-[0.25rem] border border-solid border-black/7 bg-white font-[Arial,sans-serif] text-[0.40625rem] font-bold whitespace-nowrap text-[#222]";
const MARK_TILE: &str = "flex h-[1.875rem] w-12 items-center justify-center overflow-hidden rounded-[0.375rem] bg-white px-[0.36rem] py-[0.3rem] font-[Arial,sans-serif] text-[0.5rem] font-bold whitespace-nowrap text-[#222] shadow-[inset_0_0_0_0.0625rem_rgb(0_0_0/0.08)] motion-safe:transition-[translate] motion-safe:hover:-translate-y-0.5";

/// `PAYMENT_MARKS.find((m) => m.match.test(label))?.svg`; the patterns are plain words with an
/// optional space (`ru ?pay`), all case-insensitive.
pub(super) fn mark_of(label: &str) -> Option<&'static str> {
    let low = label.to_lowercase();
    glyphs().get("marks")?.as_array()?.iter().find_map(|m| {
        let src = m.get("source")?.as_str()?;
        let hit = match src.split_once(" ?") {
            Some((a, b)) => low.contains(&format!("{a}{b}")) || low.contains(&format!("{a} {b}")),
            None => low.contains(src),
        };
        if hit {
            m.get("svg")?.as_str()
        } else {
            None
        }
    })
}

fn payment(p: &Props, out: &mut String) {
    let shown: Vec<&str> = p
        .get("methods")
        .and_then(Json::as_array)
        .map(|a| a.iter().filter_map(|m| m.get("label").and_then(Json::as_str)).filter(|l| !js_trim(l).is_empty()).collect())
        .unwrap_or_default();
    if shown.is_empty() {
        return;
    }
    let look = s(p, "look");
    let class = match look.unwrap_or("pills") {
        "cards" => CARD,
        "marks" => MARK_TILE,
        _ => PILL,
    };
    out.push_str(&format!("<ul{} class=\"m-0 flex list-none flex-wrap items-center gap-2 p-0\">", attr("data-block-id", s(p, "id"))));
    for label in shown {
        let mark = if look == Some("marks") { mark_of(label) } else { None };
        match mark {
            Some(svg) => out.push_str(&format!(
                "<li class=\"{}\"><span class=\"sr-only\">{}</span><span aria-hidden=\"true\" class=\"block size-full [&amp;&gt;svg]:block [&amp;&gt;svg]:size-full!\">{svg}</span></li>",
                esc(class),
                esc(label)
            )),
            None => out.push_str(&format!("<li class=\"{}\">{}</li>", esc(class), esc(label))),
        }
    }
    out.push_str("</ul>");
}

// ---- Copyright ----

fn copyright(p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(chrome) = cx.page.chrome else {
        cx.skip("BlocksCopyright:no-chrome");
        return;
    };
    let text = match p.get("text") {
        Some(Json::String(t)) => t.clone(),
        None | Some(Json::Null) => String::new(),
        Some(other) => other.to_string(),
    };
    let line = text.replace("{year}", &chrome.base.year.to_string()).replace("{store}", &chrome.base.store_name);
    if js_trim(&line).is_empty() {
        return;
    }
    out.push_str(&format!("<p{} class=\"m-0 text-xs {}\">{}</p>", attr("data-block-id", s(p, "id")), bk::MUTED, esc(&line)));
}

// ---- Email signup ----

const INPUT: &str = "h-10 w-full min-w-0 rounded-(--radius) border-(length:--border-width) border-(--input) bg-transparent px-3 text-sm text-(--foreground) placeholder:text-(--muted-foreground)";
const PILL_ROOT: &str = "flex w-full flex-col gap-3";
const PILL_FIELD: &str = "flex items-center gap-2 rounded-full border border-solid border-[color-mix(in_srgb,var(--foreground)_20%,transparent)] bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)] p-1 focus-within:border-(--foreground) focus-within:shadow-[0_0_0_0.1875rem_color-mix(in_srgb,var(--foreground)_18%,transparent)] motion-safe:transition-[border-color,box-shadow] max-md:flex-col max-md:items-stretch max-md:rounded-(--radius) max-md:p-2";
const PILL_INPUT: &str = "h-12! flex-1 rounded-none! border-0! bg-transparent! px-4! text-base! focus-visible:ring-0! max-md:flex-none placeholder:text-[color-mix(in_srgb,var(--foreground)_50%,transparent)]!";
const PILL_BUTTON: &str = "h-12! rounded-full! px-6! font-(family-name:--font-heading)! text-sm! tracking-[0.01em]! uppercase! hover:opacity-85";
const NOTE: &str = "m-0 text-xs leading-normal text-[color-mix(in_srgb,var(--foreground)_50%,transparent)]";
const TOPICS: &str = "m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0";
const LEGEND: &str = "mb-2! w-full p-0 text-sm leading-normal text-(--muted-foreground)";
const TICK: &str = "peer absolute inset-0 m-0 cursor-pointer opacity-0";
const CHIP: &str = "inline-flex min-h-9 items-center rounded-full border border-solid border-(--border) px-3 text-sm leading-normal font-semibold transition-colors peer-checked:border-(--primary) peer-checked:bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] peer-focus-visible:ring-2 peer-focus-visible:ring-(--ring)";

/// A prop as React text: strings as they are, numbers as JS writes them; else nothing.
fn text_of(v: Option<&Json>) -> Option<String> {
    match v? {
        Json::String(t) => Some(t.clone()),
        Json::Number(x) => Some(super::html::num(x.as_f64().unwrap_or(0.0))),
        _ => None,
    }
}

/// The id this port gives a signup in place of React's `useId` (which counts the whole tree).
pub fn signup_uid(block_id: Option<&str>) -> String {
    format!("bk-{}", block_id.unwrap_or("signup"))
}

fn signup(p: &Props, out: &mut String) {
    let pill = s(p, "look") == Some("pill");
    let id = s(p, "id");
    let uid = signup_uid(id);
    out.push_str(&format!("<div{} class=\"{}\">", attr("data-block-id", id), if pill { PILL_ROOT } else { "flex flex-col gap-3" }));
    if let Some(h) = text_of(p.get("heading")).filter(|h| !h.is_empty()) {
        out.push_str(&format!("<p class=\"{} text-sm font-medium\">{}</p>", bk::HEADING, esc(&h)));
    }
    let chips: Vec<(String, String)> = p
        .get("topics")
        .and_then(Json::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|t| {
                    let label = t.get("label").and_then(Json::as_str)?;
                    (!js_trim(label).is_empty()).then(|| (label.to_string(), t.get("tag").and_then(Json::as_str).unwrap_or("").to_string()))
                })
                .collect()
        })
        .unwrap_or_default();
    out.push_str(&format!(
        "<form{} action=\"{NEWSLETTER}\" encType=\"multipart/form-data\" method=\"POST\">",
        if chips.is_empty() { "" } else { " class=\"flex flex-col gap-6\"" }
    ));
    if !chips.is_empty() {
        out.push_str(&format!("<fieldset class=\"{TOPICS}\">"));
        if let Some(h) = s(p, "topicsHeading").filter(|h| !h.is_empty()) {
            out.push_str(&format!("<legend class=\"{LEGEND}\">{}</legend>", esc(h)));
        }
        for (label, tag) in &chips {
            out.push_str(&format!(
                "<label class=\"relative\"><input type=\"checkbox\" class=\"{TICK}\" name=\"topics\" value=\"{}\"/><span class=\"{}\">{}</span></label>",
                esc(tag),
                esc(CHIP),
                esc(label)
            ));
        }
        out.push_str("</fieldset>");
    }
    out.push_str(&format!("<div class=\"{}\">", esc(if pill { PILL_FIELD } else { "flex gap-2" })));
    out.push_str(&format!("<label for=\"{}\" class=\"sr-only\">Email address</label>", esc(&format!("{uid}-email"))));
    let input_class = join(&[INPUT, bk::FOCUS, if pill { PILL_INPUT } else { "" }]);
    let placeholder = p.get("placeholder").and_then(Json::as_str);
    out.push_str(&format!(
        "<input data-slot=\"input\" class=\"{}\" id=\"{}\" type=\"email\" required=\"\" autoComplete=\"email\"{} name=\"email\"/>",
        esc(&input_class),
        esc(&format!("{uid}-email")),
        attr("placeholder", placeholder)
    ));
    let button_class = join(&[super::html::button::BASE, super::html::button::variant(if pill { "dark" } else { "default" }), bk::FOCUS, if pill { PILL_BUTTON } else { "" }]);
    let words = text_of(p.get("button")).unwrap_or_default();
    let label = if s(p, "buttonLook") == Some("arrow") {
        format!("<span class=\"sr-only\">{}</span>{}", esc(&words), zd_icon("arrow-right", 16))
    } else {
        esc(&words)
    };
    out.push_str(&format!("<button type=\"submit\" class=\"{}\" data-slot=\"button\">{label}</button></div></form>", esc(&button_class)));
    if let Some(note) = s(p, "note").filter(|n| !n.is_empty()) {
        out.push_str(&format!("<p class=\"{NOTE}\">{}</p>", esc(note)));
    }
    out.push_str("</div>");
}

/// What a signup says once it is sent (`success.trim() || copy.signup.thanks`).
pub fn signup_success(p: &Json) -> String {
    let t = p.get("success").and_then(Json::as_str).map(js_trim).unwrap_or("");
    if t.is_empty() {
        "Thanks. Check your inbox to confirm.".into()
    } else {
        t.to_string()
    }
}
