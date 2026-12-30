//! The Blocks theme's page sections (`sections/blocks-theme-page.tsx`, `blocks-theme-page-store.tsx`,
//! `blocks-theme-content.tsx`): Announcement bar, Hero, Featured products, Collection list, Image
//! with text, Features, Newsletter, Slideshow, Logo list, Testimonials, FAQ, Rich text, Video,
//! Multirow, Related products, Recently viewed, Sale banner and Contact form. Each is a "section
//! is a Group" wrapper drawn by `BlocksSectionFrame` (`frame` here: its tone, muted surface,
//! backdrop, whole-section link and trailing button); what sits inside is ordinary blocks.
//! Also the kit's Video, Pop-up and Sticky bar (`sections/blocks-kit.tsx`, `blocks-kit-frames.tsx`).
//!
//! Defaults: every block here starts from its `defaultProps` as the generator wrote them
//! (`generated/blocks-defaults.json`), so a section saved with only some settings draws the same.
//!
//! Hands back (`blocks:section:...`): the merchant's own CSS and an entrance animation.
use super::home::{picture, sized_copy, Pic, PicOpts};
use super::html::{attr, bk, colour_vars, colours, esc, hex_colour, s, safe_href, section_layout, truthy, yes, Style};
use super::{slot, Cx, Props, Writer};
use crate::pages::render::main_product::html::icon;
use serde_json::{Map, Value as Json};
use std::sync::OnceLock;

/// `defaultProps` of the blocks drawn here and in `more.rs`, by type.
pub(super) fn defaults_of(kind: &str) -> Json {
    static ALL: OnceLock<Map<String, Json>> = OnceLock::new();
    let all = ALL.get_or_init(|| serde_json::from_str(include_str!("../generated/blocks-defaults.json")).expect("blocks-defaults.json"));
    let mut d = all.get(kind).cloned().unwrap_or_else(|| Json::Object(Map::new()));
    // A slot never saved is an empty list on the shop (`resolveAllData` fills it before the
    // defaults are merged): the starting blocks are only the editor's.
    if let Some(c) = d.get_mut("content") {
        *c = Json::Array(vec![]);
    }
    d
}

/// A writer's defaults function for one type (a non-capturing closure per literal).
#[macro_export]
macro_rules! blocks_defaults {
    ($k:literal) => {
        || $crate::pages::render::blocks::sections::defaults_of($k)
    };
}

pub fn writer(kind: &str) -> Option<Writer> {
    let own = |defaults: fn() -> Json| Some(Writer { defaults, own: true, render });
    match kind {
        "BlocksAnnouncementBar" => own(blocks_defaults!("BlocksAnnouncementBar")),
        "BlocksHero" => own(blocks_defaults!("BlocksHero")),
        "BlocksFeaturedProducts" => own(blocks_defaults!("BlocksFeaturedProducts")),
        "BlocksCollectionList" => own(blocks_defaults!("BlocksCollectionList")),
        "BlocksImageWithText" => own(blocks_defaults!("BlocksImageWithText")),
        "BlocksFeatures" => own(blocks_defaults!("BlocksFeatures")),
        "BlocksNewsletter" => own(blocks_defaults!("BlocksNewsletter")),
        "BlocksSlideshow" => own(blocks_defaults!("BlocksSlideshow")),
        "BlocksLogoList" => own(blocks_defaults!("BlocksLogoList")),
        "BlocksTestimonials" => own(blocks_defaults!("BlocksTestimonials")),
        "BlocksFaq" => own(blocks_defaults!("BlocksFaq")),
        "BlocksRichText" => own(blocks_defaults!("BlocksRichText")),
        "BlocksVideo" => own(blocks_defaults!("BlocksVideo")),
        "BlocksMultirow" => own(blocks_defaults!("BlocksMultirow")),
        "BlocksRelatedProducts" => own(blocks_defaults!("BlocksRelatedProducts")),
        "BlocksRecentlyViewed" => own(blocks_defaults!("BlocksRecentlyViewed")),
        "BlocksSaleBanner" => own(blocks_defaults!("BlocksSaleBanner")),
        "BlocksContactForm" => own(blocks_defaults!("BlocksContactForm")),
        "KitVideo" => own(blocks_defaults!("KitVideo")),
        "KitPopup" => own(blocks_defaults!("KitPopup")),
        "KitSticky" => own(blocks_defaults!("KitSticky")),
        _ => None,
    }
}

/// `HIDE_EMPTY`: a section with no product left in it hides.
const HIDE_EMPTY: &str = "not-has-[[data-slot^=product-]]:hidden";

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let plain = |slot_name: &str, out: &mut String| frame(p, &Frame { tag: "section", slot: slot_name, ..Frame::default() }, cx, out);
    match kind {
        "BlocksAnnouncementBar" => announcement(p, cx, out),
        "BlocksHero" => hero(p, cx, out),
        "BlocksFeaturedProducts" => plain("blocks-featured-products", out),
        "BlocksCollectionList" => plain("blocks-collection-list", out),
        "BlocksImageWithText" => {
            // `reverse: imageSide === 'right'` replaces the saved one.
            let mut q = p.clone();
            q.insert("reverse".into(), Json::Bool(s(p, "imageSide") == Some("right")));
            frame(&q, &Frame { tag: "section", slot: "blocks-image-with-text", ..Frame::default() }, cx, out)
        }
        "BlocksFeatures" => plain("blocks-features", out),
        "BlocksNewsletter" => plain("blocks-newsletter", out),
        "BlocksSlideshow" => plain("blocks-slideshow", out),
        "BlocksLogoList" => plain("blocks-logo-list", out),
        "BlocksTestimonials" => plain("blocks-testimonials", out),
        "BlocksFaq" => plain("blocks-faq", out),
        "BlocksRichText" => plain("blocks-rich-text", out),
        "BlocksVideo" => plain("blocks-video", out),
        "BlocksMultirow" => plain("blocks-multirow", out),
        "BlocksRelatedProducts" => {
            let class = if yes(p, "hideEmpty") { HIDE_EMPTY } else { "" };
            frame(p, &Frame { tag: "section", slot: "blocks-related-products", class, ..Frame::default() }, cx, out)
        }
        "BlocksRecentlyViewed" => plain("blocks-recently-viewed", out),
        "BlocksSaleBanner" => frame(p, &Frame { tag: "section", slot: "blocks-sale-banner", tone: Tone::Inverse, ..Frame::default() }, cx, out),
        "BlocksContactForm" => plain("blocks-contact-form", out),
        "KitVideo" => video(p, out),
        "KitPopup" => popup(p, cx, out),
        "KitSticky" => sticky(p, cx, out),
        _ => cx.skip(kind),
    }
}

// ---- The section frame ----

#[derive(Default, Clone, Copy, PartialEq)]
pub(super) enum Tone {
    #[default]
    Base,
    Inverse,
    Media,
}

/// `BlocksSectionFrameProps` beside the saved settings.
#[derive(Default)]
pub(super) struct Frame<'a> {
    pub tag: &'a str,
    pub slot: &'a str,
    pub tone: Tone,
    pub muted: bool,
    /// The whole section's link (`href`), already read from the props by the caller.
    pub href: Option<&'a str>,
    pub class: &'a str,
    /// Written instead of the background picture (`backdrop`).
    pub backdrop: Option<String>,
    pub trailing: Option<String>,
    /// `data-dismissible`.
    pub dismissible: bool,
}

/// `toneVars`.
fn tone_vars(t: Tone) -> Style {
    let mut st = Style::new();
    match t {
        Tone::Media => {
            st.put("--foreground", "#ffffff").put("--muted-foreground", "rgb(255 255 255 / 0.85)").put("--border", "rgb(255 255 255 / 0.7)").put("--muted", "rgb(255 255 255 / 0.12)").put("color", "#ffffff");
        }
        Tone::Inverse => {
            st.put("--background", "var(--primary)")
                .put("--foreground", "var(--primary-foreground)")
                .put("--muted-foreground", "color-mix(in oklab, var(--primary-foreground) 80%, transparent)")
                .put("color", "var(--primary-foreground)");
        }
        Tone::Base => {}
    }
    st
}

/// `/^https?:\/\//i.test(v) || /^\/(?![/\\])/.test(v)` after a trim: the hero's video link.
fn video_src(v: Option<&Json>) -> &str {
    let t = crate::pages::render::main_product::html::js_trim(v.and_then(Json::as_str).unwrap_or(""));
    let low = t.get(..8).unwrap_or(t).to_ascii_lowercase();
    let b = t.as_bytes();
    if low.starts_with("http://") || low.starts_with("https://") || (b.first() == Some(&b'/') && !matches!(b.get(1), Some(b'/') | Some(b'\\'))) {
        t
    } else {
        ""
    }
}

/// `BlocksHeroBackdrop`: the picture, the video over it and the shade; empty without either.
fn backdrop(image: Option<&Json>, video: &str, overlay: Option<&Json>, lazy: bool) -> String {
    let js = crate::pages::render::main_product::html::js_trim;
    let url = js(image.and_then(|i| i.get("url")).and_then(Json::as_str).unwrap_or(""));
    if url.is_empty() && video.is_empty() {
        return String::new();
    }
    let opacity = match overlay {
        Some(Json::Number(n)) => n.as_f64().unwrap_or(40.0),
        _ => 40.0,
    }
    .clamp(0.0, 90.0)
        / 100.0;
    let alt = js(image.and_then(|i| i.get("alt")).and_then(Json::as_str).unwrap_or(""));
    let mut o = String::from("<div class=\"absolute inset-0 overflow-hidden\">");
    if !url.is_empty() {
        let pic = Pic { url, variants: image.and_then(|i| i.get("variants")).and_then(Json::as_object), thumbhash: None, width: None };
        let opts = PicOpts {
            alt,
            class: Some("size-full object-cover"),
            fill: true,
            no_blur: true,
            eager: !lazy,
            sizes: Some("max(100vw, 134vh)"),
            aria_hidden: alt.is_empty(),
            ..Default::default()
        };
        o.push_str(&picture(&pic, &opts).unwrap_or_default());
    }
    if !video.is_empty() {
        o.push_str(&format!(
            "<video src=\"{}\" autoPlay=\"\" muted=\"\" loop=\"\" playsInline=\"\" aria-hidden=\"true\" class=\"absolute inset-0 size-full object-cover motion-reduce:hidden\"></video>",
            esc(video)
        ));
    }
    let mut st = Style::new();
    st.put("opacity", &super::html::num(opacity));
    o.push_str(&format!("<div aria-hidden=\"true\" class=\"absolute inset-0 bg-black\"{}></div></div>", st.attr()));
    o
}

/// `BlocksSectionFrame`: the section element with its tone and colours, the backdrop, the
/// content laid out like a group (in the section's link when it has one) and the trailing part.
pub(super) fn frame(p: &Props, f: &Frame, cx: Cx<'_>, out: &mut String) {
    if s(p, "customCss").is_some_and(|c| !c.trim().is_empty()) {
        cx.skip("section:customCss");
        return;
    }
    // `href` comes with the saved settings (`...p`) unless the section sets its own.
    let link = f.href.or(s(p, "href")).and_then(safe_href);
    let entrance = s(p, "entranceAnimation").unwrap_or("none");
    if link.is_none() && entrance != "none" {
        cx.skip("section:entrance");
        return;
    }
    let c = colours(p);
    let fill = hex_colour(c.and_then(|c| c.get("background")));
    let mut st = tone_vars(f.tone);
    st.extend(&colour_vars(c));
    if let Some(x) = &fill {
        st.put("backgroundColor", x);
    }
    out.push_str(&format!(
        "<{}{} data-slot=\"{}\" data-bk-root=\"\"{} class=\"{}\"{}>",
        f.tag,
        attr("data-block-id", s(p, "id")),
        f.slot,
        if f.dismissible { " data-dismissible=\"\"" } else { "" },
        esc(&format!("relative {} {} {}", if f.muted { "bg-(--muted)" } else { "bg-(--background)" }, bk::BODY, f.class)),
        st.attr()
    ));
    match &f.backdrop {
        Some(b) => out.push_str(b),
        None => {
            // `overlay ?? 0`.
            let overlay = match p.get("overlay") {
                None | Some(Json::Null) => Json::from(0),
                Some(v) => v.clone(),
            };
            out.push_str(&backdrop(p.get("backgroundImage"), "", Some(&overlay), true));
        }
    }
    let (outer, inner) = section_layout(p);
    match &link {
        Some(h) => out.push_str(&format!("<a href=\"{}\" class=\"relative block text-inherit no-underline\">", esc(h))),
        None => out.push_str("<div class=\"relative\">"),
    }
    out.push_str(&format!("<div class=\"{}\"{}>", esc(&outer.class), outer.style.attr()));
    slot(p.get("content"), "div", Some(&inner.class), Some(&inner.style), cx, out);
    out.push_str("</div>");
    out.push_str(if link.is_some() { "</a>" } else { "</div>" });
    if let Some(t) = &f.trailing {
        out.push_str(t);
    }
    out.push_str(&format!("</{}>", f.tag));
}

fn announcement(p: &Props, cx: Cx<'_>, out: &mut String) {
    let dismissible = truthy(p, "dismissible");
    let trailing = dismissible.then(|| {
        format!(
            "<button type=\"button\" aria-label=\"Close\" title=\"Close\" class=\"{}\">{}</button>",
            esc(&format!("absolute top-1/2 right-3 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-0! bg-transparent! text-(--foreground)! opacity-80 hover:opacity-100 {}", bk::FOCUS)),
            icon("close", 16)
        )
    });
    let f = Frame { tag: "aside", slot: "announcement-bar", tone: Tone::Inverse, href: s(p, "href"), class: "text-center [&_p]:text-sm", trailing, dismissible, ..Frame::default() };
    frame(p, &f, cx, out)
}

fn hero(p: &Props, cx: Cx<'_>, out: &mut String) {
    let image = p.get("backgroundImage");
    let video = video_src(p.get("backgroundVideo"));
    let has_url = image.and_then(|i| i.get("url")).and_then(Json::as_str).is_some_and(|u| !crate::pages::render::main_product::html::js_trim(u).is_empty());
    let media = has_url || !video.is_empty();
    let tall = match s(p, "height") {
        Some("small") => "min-h-[24rem]",
        Some("large") => "min-h-[40rem]",
        _ => "min-h-[32rem]",
    };
    let class = format!("flex flex-col justify-center overflow-hidden {tall}");
    let f = Frame {
        tag: "section",
        slot: "blocks-hero",
        tone: if media { Tone::Media } else { Tone::Base },
        muted: !media,
        href: s(p, "href"),
        class: &class,
        backdrop: Some(backdrop(image, video, p.get("overlay"), false)),
        ..Frame::default()
    };
    frame(p, &f, cx, out)
}

// ---- Kit Video ----

/// `/^(https?:\/\/|\/(?![/\\]))/` (case-sensitive).
fn plain_url(v: &str) -> bool {
    let b = v.as_bytes();
    v.starts_with("http://") || v.starts_with("https://") || (b.first() == Some(&b'/') && !matches!(b.get(1), Some(b'/') | Some(b'\\')))
}

/// `videoLinkId`: a YouTube or Vimeo address's service and id.
fn video_link_id(url: &str) -> Option<(bool, String)> {
    static YT: OnceLock<regex::Regex> = OnceLock::new();
    static VIMEO: OnceLock<regex::Regex> = OnceLock::new();
    let yt = YT.get_or_init(|| regex::Regex::new(r"(?:youtube\.com/(?:watch\?v=|shorts/|embed/)|youtu\.be/)([\w-]{11})").unwrap());
    if let Some(c) = yt.captures(url) {
        return Some((true, c[1].to_string()));
    }
    let vimeo = VIMEO.get_or_init(|| regex::Regex::new(r"vimeo\.com/(?:video/)?(\d+)").unwrap());
    vimeo.captures(url).map(|c| (false, c[1].to_string()))
}

/// `videoEmbedUrl(url, { autoplay, loop, controls })`; `sound` is `autoplay: 'sound'`.
fn embed_url(url: &str, autoplay: bool, sound: bool, looped: bool, controls: Option<bool>) -> Option<String> {
    let (youtube, id) = video_link_id(url)?;
    let mut q: Vec<String> = vec![];
    if !youtube {
        q.push("dnt=1".into());
    }
    if autoplay || sound {
        q.push("autoplay=1".into());
    }
    if autoplay && !sound {
        q.push(if youtube { "mute=1" } else { "muted=1" }.into());
    }
    if looped {
        q.push("loop=1".into());
        if youtube {
            q.push(format!("playlist={id}"));
        }
    }
    if let Some(c) = controls {
        q.push(format!("controls={}", if c { 1 } else { 0 }));
    }
    let base = if youtube { format!("https://www.youtube-nocookie.com/embed/{id}") } else { format!("https://player.vimeo.com/video/{id}") };
    Some(if q.is_empty() { base } else { format!("{base}?{}", q.join("&")) })
}

/// `safeVideoFile`.
fn safe_video_file(url: &str) -> Option<&str> {
    let t = crate::pages::render::main_product::html::js_trim(url);
    let low = t.get(..8).unwrap_or(t).to_ascii_lowercase();
    let b = t.as_bytes();
    (low.starts_with("http://") || low.starts_with("https://") || (b.first() == Some(&b'/') && b.get(1) != Some(&b'/'))).then_some(t)
}

/// `escaped` in video-embed.tsx.
fn escaped(s: &str) -> String {
    s.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

fn video(p: &Props, out: &mut String) {
    let src = s(p, "src").unwrap_or("");
    let poster = p.get("poster");
    let poster_url = poster.and_then(|i| i.get("url")).and_then(Json::as_str).filter(|u| !u.is_empty() && plain_url(u)).map(|_| sized_copy(poster, 1920.0));
    let ratio = match s(p, "ratio") {
        Some("16/9") => Some("aspect-video"),
        Some("4/5") => Some("aspect-[4/5]"),
        Some("1/1") => Some("aspect-square"),
        Some("natural") => Some(""),
        Some("fill") => Some("h-full"),
        _ => None,
    };
    if !plain_url(src) {
        // Off the editor: nothing.
        return;
    }
    let autoplay = truthy(p, "autoplay");
    // `loop = true` when unset; `autoplay && loop`.
    let looped = autoplay && (p.get("loop").is_none() || truthy(p, "loop"));
    let controls = truthy(p, "controls");
    let id = s(p, "id");
    let alt = poster.and_then(|i| i.get("alt")).and_then(Json::as_str).filter(|a| !a.is_empty());
    if let Some(embed) = embed_url(src, autoplay, false, looped, Some(controls)) {
        let box_class = super::html::join(&["block w-full rounded-(--radius) bg-(--muted)", ratio.filter(|r| !r.is_empty()).unwrap_or("aspect-video"), "relative overflow-hidden"]);
        let title = alt.unwrap_or("Video");
        let picture = if autoplay { None } else { poster_url.as_deref().and_then(safe_video_file) };
        let player = embed_url(src, false, true, looped, Some(controls)).unwrap_or_else(|| embed.clone());
        let src_doc = picture.map(|pic| {
            format!(
                "<body style=\"margin:0;background:#000\"><a href=\"{}\" aria-label=\"{}\" style=\"position:absolute;inset:0;display:block\"><img src=\"{}\" alt=\"\" style=\"width:100%;height:100%;object-fit:cover\"><svg aria-hidden=\"true\" width=\"64\" height=\"64\" viewBox=\"0 0 64 64\" style=\"position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)\"><circle cx=\"32\" cy=\"32\" r=\"32\" fill=\"rgba(0,0,0,.65)\"/><path d=\"M26 20v24l19-12z\" fill=\"#fff\"/></svg></a></body>",
                escaped(&player),
                escaped(title),
                escaped(pic)
            )
        });
        out.push_str(&format!(
            "<div{} class=\"{}\"><iframe src=\"{}\"{} title=\"{}\" loading=\"lazy\" allow=\"autoplay; encrypted-media; picture-in-picture; fullscreen\" allowFullScreen=\"\" sandbox=\"allow-scripts allow-same-origin allow-presentation allow-popups\" referrerPolicy=\"strict-origin-when-cross-origin\" class=\"absolute inset-0 size-full border-0\"></iframe></div>",
            attr("data-block-id", id),
            esc(&box_class),
            esc(&embed),
            attr("srcDoc", src_doc.as_deref()),
            esc(title)
        ));
        return;
    }
    let phone = s(p, "mobileSrc").filter(|m| plain_url(m));
    let look = super::html::join(&[
        "block w-full rounded-(--radius) bg-(--muted)",
        if s(p, "fit") == Some("contain") { "object-contain" } else { "object-cover" },
        ratio.unwrap_or(""),
    ]);
    let mut sources = String::new();
    if let Some(m) = phone {
        sources.push_str(&format!("<source src=\"{}\" media=\"(max-width: 749px)\"/>", esc(m)));
    }
    sources.push_str(&format!("<source src=\"{}\"/>", esc(src)));
    let mut o = format!("<video{} class=\"{}\"{}{}", attr("data-block-id", id), esc(&look), attr("poster", poster_url.as_deref()), attr("aria-label", alt));
    if truthy(p, "priority") {
        if autoplay {
            o.push_str(" autoPlay=\"\" muted=\"\"");
        }
        if looped {
            o.push_str(" loop=\"\"");
        }
        o.push_str(" playsInline=\"\"");
        if controls {
            o.push_str(" controls=\"\"");
        }
        o.push_str(" preload=\"auto\"");
    } else {
        if looped {
            o.push_str(" loop=\"\"");
        }
        o.push_str(" playsInline=\"\"");
        if controls {
            o.push_str(" controls=\"\"");
        }
        if autoplay {
            o.push_str(" muted=\"\"");
        }
        o.push_str(if poster_url.is_some() { " preload=\"none\"" } else { " preload=\"metadata\"" });
    }
    out.push_str(&format!("{o}>{sources}</video>"));
}

// ---- Pop-up and sticky bar ----

/// `Math.max(lo, Math.min(hi, Number(v) || 0))`.
fn clamp_number(v: Option<&Json>, lo: f64, hi: f64) -> f64 {
    let x = super::kit_section::js_number(v);
    let x = if x.is_nan() || x == 0.0 { 0.0 } else { x };
    x.min(hi).max(lo)
}

fn popup(p: &Props, cx: Cx<'_>, out: &mut String) {
    let width = match s(p, "size") {
        Some("small") => "max-w-sm",
        Some("large") => "max-w-3xl",
        _ => "max-w-lg",
    };
    out.push_str(&format!(
        "<div{} data-kit-popup=\"\" hidden=\"\" class=\"fixed inset-0 z-50 grid place-items-center bg-black/50 p-4\"><div role=\"dialog\" aria-modal=\"true\" class=\"relative w-full rounded-(--radius) border-(length:--border-width) border-(--border) bg-(--background) p-6 shadow-xl {width}\">",
        attr("data-block-id", s(p, "id"))
    ));
    slot(p.get("content"), "div", Some("flex flex-col gap-4"), None, cx, out);
    out.push_str(&format!(
        "<button type=\"button\" aria-label=\"Close\" class=\"{}\">{}</button></div></div>",
        esc(&format!("absolute top-3 right-3 flex size-8 cursor-pointer items-center justify-center rounded-full border-0! bg-transparent! text-(--muted-foreground)! hover:text-(--foreground)! {}", bk::FOCUS)),
        icon("close", 16)
    ));
}

fn sticky(p: &Props, cx: Cx<'_>, out: &mut String) {
    let top = s(p, "position") == Some("top");
    let scrolled = s(p, "show") == Some("scrolled");
    let class = super::html::join(&[
        "flex items-center justify-between gap-3 bg-(--background) px-4 py-3",
        "fixed inset-x-0 z-40 shadow-lg transition-transform duration-300",
        if top { "top-0 border-b-(length:--border-width) border-(--border)" } else { "bottom-0 border-t-(length:--border-width) border-(--border) pb-[max(0.75rem,env(safe-area-inset-bottom))]" },
        if s(p, "devices") == Some("phone") { "md:hidden" } else { "" },
        if scrolled {
            if top {
                "-translate-y-full"
            } else {
                "translate-y-full"
            }
        } else {
            ""
        },
    ]);
    out.push_str(&format!("<div{} data-kit-sticky=\"\" class=\"{}\">", attr("data-block-id", s(p, "id")), esc(&class)));
    slot(p.get("content"), "div", Some("flex w-full flex-wrap items-center gap-3"), None, cx, out);
    if scrolled {
        out.push_str("<span hidden=\"\"></span>");
    }
    out.push_str("</div>");
}

/// What the browser does for these blocks (`BlocksDismiss`, `KitPopupControls`,
/// `KitStickyControls`, `InViewVideo`), when the page has any of them.
pub fn script_body(groups: &[&[Json]]) -> String {
    let mut kinds = std::collections::HashSet::new();
    let mut popups = Map::new();
    for g in groups {
        for item in g.iter() {
            collect(item, &mut kinds, &mut popups);
        }
    }
    let wanted = ["BlocksAnnouncementBar", "KitPopup", "KitSticky", "KitVideo", "BlocksVideo"];
    if !wanted.iter().any(|k| kinds.contains(*k)) {
        return String::new();
    }
    let data = Json::Object(popups).to_string().replace('<', "\\u003c");
    format!("({})({data});", SCRIPT.trim().trim_end_matches(';'))
}

/// Every block type met, and each pop-up's `KitPopupControls` settings by block id.
fn collect(v: &Json, kinds: &mut std::collections::HashSet<String>, popups: &mut Map<String, Json>) {
    match v {
        Json::Array(a) => a.iter().for_each(|x| collect(x, kinds, popups)),
        Json::Object(o) => {
            if let (Some(Json::String(t)), Some(Json::Object(props))) = (o.get("type"), o.get("props")) {
                kinds.insert(t.clone());
                if t == "KitPopup" {
                    let mut p = match defaults_of("KitPopup") {
                        Json::Object(d) => d,
                        _ => Map::new(),
                    };
                    for (k, v) in props {
                        p.insert(k.clone(), v.clone());
                    }
                    let id = s(&p, "id").unwrap_or("popup").to_string();
                    let trigger = match s(&p, "trigger") {
                        Some(t @ ("exit" | "scroll")) => t,
                        _ => "delay",
                    };
                    popups.insert(
                        id.clone(),
                        serde_json::json!({
                            "key": format!("kit-popup:{id}"),
                            "trigger": trigger,
                            "delay": clamp_number(p.get("delay"), 0.0, 120.0),
                            "again": clamp_number(p.get("againDays"), 0.0, 365.0),
                        }),
                    );
                }
            }
            o.values().for_each(|x| collect(x, kinds, popups));
        }
        _ => {}
    }
}

const SCRIPT: &str = include_str!("sections_script.js");
