//! The Blocks kit blocks of the "Waimers native v2" home page (and the About page's photo grid):
//! Badge and Image (`sections/blocks-theme-commerce.tsx`, `blocks-theme-media.tsx`), Slide in its
//! panel and film looks (`blocks-theme-content.tsx` over `blocks-slide*.tsx`), Headline,
//! Mosaic and Tile, Brand tile, Expanding panels, Carousel and its slide number, Tabs heading,
//! Countdown, Social post, Posts (with Post card and Post text), Stock count and Photos.
//!
//! What `resolveData` loads for them (a tile's collection picture, a brand's name, the posts, a
//! count) is put in their props before they are drawn, as `resolveAllData` does
//! (`Content::inject`, filled by `home_data.rs`). What their client parts do in the browser
//! (carousel arrows, dots and autoplay, the rolling word, the countdown ticking, the slide
//! number, the photo viewer) is `home_script.rs`.
//!
//! Hands back (`blocks:...`): a picture the server would draw with a ThumbHash blur (an eager one
//! with a hash), an Image with a phone picture, and a slide or tab that loads later (its piece
//! comes from Next's server action, not ported).
use super::html::{attr, bk, esc, fixed4, join, num, s, safe_href, yes, Style};
use super::{children, slot, Cx, Props, Writer};
use crate::pages::render::main_product::html::{icon, js_trim};
use regex::Regex;
use serde_json::{json, Map, Value as Json};
use std::sync::OnceLock;

pub fn writer(kind: &str) -> Option<Writer> {
    let leaf = |defaults: fn() -> Json| Some(Writer { defaults, own: false, render });
    let own = |defaults: fn() -> Json| Some(Writer { defaults, own: true, render });
    match kind {
        "BlocksBadge" => leaf(|| super::block_defaults(json!({ "text": "New", "variant": "default", "width": "fit", "alignment": "left" }), &["button", "buttonText"], true)),
        "BlocksImage" => leaf(|| {
            super::block_defaults(
                json!({
                    "image": { "url": "", "alt": "" }, "phoneImage": { "url": "", "alt": "" }, "ratio": "auto", "fit": "cover",
                    "radius": "theme", "href": "", "priority": false, "width": "fill", "alignment": "left",
                }),
                &["background"],
                true,
            )
        }),
        "BlocksSlide" => leaf(|| {
            super::block_defaults(
                json!({
                    "content": [], "image": { "url": "", "alt": "" }, "look": "panel", "video": "", "mobileVideo": "", "showPoster": false,
                    "hiddenTitle": "", "align": "left", "pinLast": false, "overlay": 40, "height": "medium",
                }),
                &["background", "text"],
                true,
            )
        }),
        "KitHeadline" => own(|| json!({ "text": "Find your perfect [match]", "words": "", "size": "big" })),
        "KitMosaic" => own(|| {
            let tile = |size: &str| json!({ "type": "KitTile", "props": tile_defaults_with(size) });
            json!({ "content": [tile("tall"), tile("wide"), tile("wide"), tile("tall")], "rowHeight": 300, "gap": 16 })
        }),
        "KitTile" => own(|| tile_defaults_with("small")),
        "KitBrandTile" => own(|| json!({ "collection": "", "image": { "url": "", "alt": "" }, "name": "", "link": "" })),
        "KitPanels" => own(|| {
            let panel = json!({ "type": "KitPanel", "props": panel_defaults() });
            json!({ "content": [panel.clone(), panel.clone(), panel], "minHeight": 520, "maxHeight": 680, "phoneHeight": 170, "gap": 12, "grow": 3.2 })
        }),
        "KitPanel" => own(panel_defaults),
        "KitCarousel" => own(|| {
            json!({
                "content": [], "perView": 3, "perViewPhone": 1, "gap": 16, "autoplay": false, "interval": 6, "arrows": true,
                "dots": false, "controls": "over", "screen": false, "scrollCue": "",
            })
        }),
        "KitSlideNumber" => own(|| json!({})),
        "KitTabsHeading" => own(|| json!({ "text": "Shop the range" })),
        "KitCountdown" => own(|| json!({ "mode": "daily", "deadline": "", "cutoffHour": 12, "before": "Ships today if you order in the next {time}", "after": "", "look": "text" })),
        "KitSocialPost" => own(|| json!({ "image": { "url": "", "alt": "" }, "caption": "", "link": "", "network": "instagram" })),
        "KitPosts" => own(|| {
            let piece = |shows: &str, words: &str| json!({ "type": "KitPostText", "props": { "shows": shows, "letters": 0, "words": words } });
            json!({
                "content": [{ "type": "KitPostCard", "props": { "content": [piece("label", ""), piece("title", ""), piece("excerpt", ""), piece("more", "Read")] } }],
                "blog": "", "tag": "", "order": "newest", "numberTag": "", "limit": 4, "columns": 4, "gap": 16,
            })
        }),
        "KitPostCard" => own(|| json!({ "content": [] })),
        "KitPostText" => own(|| json!({ "shows": "title", "words": "", "letters": 0 })),
        "KitStockCount" => own(|| json!({ "collection": "all", "counts": "stock", "text": "{count} products in stock", "icon": "box", "link": true, "strong": true })),
        "KitPhotos" => own(|| json!({ "photos": [], "layout": "feature" })),
        _ => None,
    }
}

fn tile_defaults_with(size: &str) -> Json {
    json!({
        "content": [], "size": size, "collection": "", "link": "", "image": { "url": "", "alt": "" }, "video": "", "mobileVideo": "",
        "fit": "cover", "shade": "dark", "bigTitle": true, "onHover": false,
    })
}

fn panel_defaults() -> Json {
    json!({ "content": [], "image": { "url": "", "alt": "" }, "link": "", "shade": true, "justify": "end", "padding": 24, "gap": 8 })
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "BlocksBadge" => badge(p, out),
        "BlocksImage" => image(p, cx, out),
        "BlocksSlide" => {
            if s(p, "look") == Some("film") {
                film_slide(p, cx, out)
            } else {
                panel_slide(p, cx, out)
            }
        }
        "KitHeadline" => headline(p, out),
        "KitMosaic" => mosaic(p, cx, out),
        "KitTile" => tile(p, cx, out),
        "KitBrandTile" => brand_tile(p, cx, out),
        "KitPanels" => panels(p, cx, out),
        "KitPanel" => panel(p, cx, out),
        "KitCarousel" => carousel(p, cx, out),
        "KitSlideNumber" => out.push_str(&format!("<p{} data-slide-number=\"\" class=\"{}\"></p>", attr("data-block-id", s(p, "id")), esc(SLIDE_NUMBER))),
        "KitTabsHeading" => tabs_heading(p, out),
        "KitCountdown" => countdown(p, out),
        "KitSocialPost" => social_post(p, cx, out),
        "KitPosts" => posts(p, cx, out),
        "KitPostCard" => post_card(p, cx, out),
        "KitPostText" => post_text(p, cx, out),
        "KitStockCount" => stock_count(p, out),
        "KitPhotos" => photos(p, cx, out),
        _ => cx.skip(kind),
    }
}

// ---- Shared ----

/// `/^(https?:\/\/|\/(?![/\\]))[^\s"'<>]*$/`: a whole plain address.
fn plain_url(v: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r#"^(https?://|/[^/\\]|/$)[^\s"'<>]*$"#).unwrap());
    re.is_match(v)
}

/// `/^(https?:\/\/|\/(?![/\\]))/i`: starts like a plain address.
fn plain_start(v: &str) -> bool {
    let low = v.to_ascii_lowercase();
    low.starts_with("http://") || low.starts_with("https://") || (v.starts_with('/') && !matches!(v.as_bytes().get(1), Some(b'/') | Some(b'\\')))
}

fn st<'a>(v: Option<&'a Json>) -> &'a str {
    v.and_then(Json::as_str).unwrap_or("")
}

/// A JS number prop (`typeof v === 'number' && Number.isFinite(v)`).
fn finite(v: Option<&Json>) -> Option<f64> {
    v.and_then(Json::as_f64).filter(|f| f.is_finite())
}

/// `Number(v)` for a prop as JS reads it (NaN for anything not a number or numeric text).
fn number(v: Option<&Json>) -> f64 {
    match v {
        Some(Json::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Null) => 0.0,
        Some(Json::String(t)) => {
            let t = js_trim(t);
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        }
        _ => f64::NAN,
    }
}

/// `Math.round` (halves up).
fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

/// One picture as `components/picture.tsx` draws it (no hover picture).
pub(super) struct Pic<'a> {
    pub url: &'a str,
    pub variants: Option<&'a Map<String, Json>>,
    pub thumbhash: Option<&'a str>,
    pub width: Option<f64>,
}

impl<'a> Pic<'a> {
    /// An image setting (`{ url, alt, variants, thumbhash, width }`) with another address.
    pub fn of(v: Option<&'a Json>, url: &'a str) -> Pic<'a> {
        Pic {
            url,
            variants: v.and_then(|i| i.get("variants")).and_then(Json::as_object),
            thumbhash: v.and_then(|i| i.get("thumbhash")).and_then(Json::as_str),
            width: v.and_then(|i| i.get("width")).and_then(Json::as_f64),
        }
    }
}

#[derive(Default)]
pub(super) struct PicOpts<'a> {
    pub alt: &'a str,
    pub class: Option<&'a str>,
    pub fill: bool,
    /// False draws no blur (`placeholder={false}`).
    pub no_blur: bool,
    pub eager: bool,
    pub sizes: Option<&'a str>,
    pub aria_hidden: bool,
    /// `fetchPriority="high"`.
    pub high: bool,
    /// The phone's own picture (`phone`, under 48rem), when it has an address.
    pub phone: Option<Pic<'a>>,
}

/// `NO_BLUR_FILE`.
fn no_blur_file(url: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\.(png|webp|gif|svg)(\?|$)").unwrap()).is_match(url)
}

/// `Picture`, or None when React would draw a ThumbHash blur under it (not ported).
pub(super) fn picture(img: &Pic, o: &PicOpts) -> Option<String> {
    if o.eager && !o.no_blur {
        if let Some(hash) = img.thumbhash.filter(|h| !h.is_empty()) {
            if !no_blur_file(img.url) {
                use base64::Engine;
                let see_through = base64::engine::general_purpose::STANDARD.decode(hash).ok().and_then(|b| b.get(2).copied()).map(|b| b & 0x80 != 0);
                // A hash that does not decode draws no blur; a see-through one neither.
                if see_through == Some(false) {
                    return None;
                }
            }
        }
    }
    let tag = |src: &str| {
        format!(
            "<img{}{}{}{}{}{}{}/>",
            attr("class", o.class),
            attr("src", Some(src)),
            attr("alt", Some(o.alt)),
            attr("loading", Some(if o.eager { "eager" } else { "lazy" })),
            if o.high { " fetchPriority=\"high\"" } else { "" },
            attr("sizes", o.sizes),
            if o.aria_hidden { " aria-hidden=\"true\"" } else { "" }
        )
    };
    let fill = if o.fill { " style=\"display:contents\"" } else { "" };
    // `phoneSources`: under 48rem the phone's own picture.
    let phone = o.phone.as_ref().filter(|ph| !ph.url.is_empty()).map(|ph| {
        const MEDIA: &str = "(max-width: 47.99rem)";
        match ph.variants.filter(|v| !v.is_empty()) {
            None => format!("<source media=\"{MEDIA}\" srcSet=\"{}\"/>", esc(ph.url)),
            Some(v) => {
                let (avif, webp) = (src_set(v, "avif", ph), src_set(v, "webp", ph));
                format!(
                    "<source media=\"{MEDIA}\" type=\"image/avif\" srcSet=\"{}\"{}/><source media=\"{MEDIA}\" type=\"image/webp\" srcSet=\"{}\"{}/>",
                    esc(&avif),
                    attr("sizes", o.sizes),
                    esc(&webp),
                    attr("sizes", o.sizes)
                )
            }
        }
    });
    let Some(v) = img.variants.filter(|v| !v.is_empty()) else {
        return Some(match phone {
            Some(ph) => format!("<picture{fill}>{ph}{}</picture>", tag(img.url)),
            None => tag(img.url),
        });
    };
    let widths = widths_of(v);
    let original = img.width.filter(|w| *w > widths.last().copied().unwrap_or(0.0));
    let fallback = widths.last().and_then(|w| v.get(&num(*w))).and_then(|e| e.get("webp")).and_then(Json::as_str);
    let src = if original.is_some() { img.url } else { fallback.unwrap_or(img.url) };
    Some(format!(
        "<picture{fill}>{}<source type=\"image/avif\" srcSet=\"{}\"{}/><source type=\"image/webp\" srcSet=\"{}\"{}/>{}</picture>",
        phone.unwrap_or_default(),
        esc(&src_set(v, "avif", img)),
        attr("sizes", o.sizes),
        esc(&src_set(v, "webp", img)),
        attr("sizes", o.sizes),
        tag(src)
    ))
}

/// `widthsOf`: the variants' widths, smallest first.
fn widths_of(v: &Map<String, Json>) -> Vec<f64> {
    let mut widths: Vec<f64> = v
        .keys()
        .map(|k| {
            let t = k.trim();
            if t.is_empty() {
                0.0
            } else {
                t.parse::<f64>().unwrap_or(f64::NAN)
            }
        })
        .filter(|w| w.is_finite())
        .collect();
    widths.sort_by(|a, b| a.partial_cmp(b).unwrap());
    widths
}

/// `srcSet` with `originalCandidate`: each width's copy, then the file when it is wider.
fn src_set(v: &Map<String, Json>, format: &str, img: &Pic) -> String {
    let widths = widths_of(v);
    let original = img.width.filter(|w| *w > widths.last().copied().unwrap_or(0.0));
    let mut parts: Vec<String> = widths.iter().filter_map(|w| v.get(&num(*w)).and_then(|e| e.get(format)).and_then(Json::as_str).map(|u| format!("{u} {}w", num(*w)))).collect();
    if let Some(w) = original {
        parts.push(format!("{} {}w", img.url, num(w)));
    }
    parts.join(", ")
}

/// `picture`, noting a blur this port cannot draw.
fn pic_or_skip(img: &Pic, o: &PicOpts, cx: Cx<'_>, why: &str) -> String {
    picture(img, o).unwrap_or_else(|| {
        cx.skip(why);
        String::new()
    })
}

/// `sizedCopy(image, width)`: the WebP copy at least `width` wide, else the widest, else the file.
pub(super) fn sized_copy(image: Option<&Json>, width: f64) -> String {
    let url = image.and_then(|i| i.get("url")).and_then(Json::as_str).unwrap_or("");
    let variants = image.and_then(|i| i.get("variants")).and_then(Json::as_object);
    let mut widths: Vec<f64> = variants.map(|v| v.keys().map(|k| if k.trim().is_empty() { 0.0 } else { k.trim().parse::<f64>().unwrap_or(f64::NAN) }).filter(|w| w.is_finite()).collect()).unwrap_or_default();
    widths.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let wanted = widths.iter().copied().find(|w| *w >= width).or(widths.last().copied());
    wanted
        .filter(|w| *w != 0.0)
        .and_then(|w| variants?.get(&num(w))?.get("webp")?.as_str().filter(|u| !u.is_empty()).map(str::to_string))
        .unwrap_or_else(|| url.to_string())
}

const MEDIA_TONE: [(&str, &str); 5] = [
    ("--foreground", "#ffffff"),
    ("--muted-foreground", "rgb(255 255 255 / 0.85)"),
    ("--border", "rgb(255 255 255 / 0.7)"),
    ("--muted", "rgb(255 255 255 / 0.12)"),
    ("color", "#ffffff"),
];

fn media_tone() -> Style {
    let mut st = Style::new();
    for (k, v) in MEDIA_TONE {
        st.put(k, v);
    }
    st
}

/// `BlocksSlideVideo` on the shop (no editor).
fn slide_video(src: &str, mobile: Option<&str>, poster: Option<&str>, poster_later: bool, whole: bool, to_end: bool) -> String {
    let mut o = format!("<video class=\"{}\"", esc(if whole { FILM_WHOLE } else { FILM_FILL }));
    if !poster_later {
        o.push_str(&attr("poster", poster));
    }
    if to_end {
        o.push_str(" data-to-end=\"\"");
    }
    o.push_str(" muted=\"\"");
    if !to_end {
        o.push_str(" loop=\"\"");
    }
    o.push_str(" playsInline=\"\" preload=\"none\"");
    o.push('>');
    if let Some(m) = mobile {
        o.push_str(&format!("<source src=\"{}\" type=\"video/mp4\" media=\"(max-width: 749px)\"/>", esc(m)));
    }
    o.push_str(&format!("<source src=\"{}\" type=\"video/mp4\"/></video>", esc(src)));
    o
}

// ---- Badge ----

const BADGE_BASE: &str = "inline-flex w-fit shrink-0 items-center justify-center gap-1 rounded-full border-(length:--border-width) border-solid px-2 py-0.5 text-xs font-medium whitespace-nowrap";
const STATUS_BASE: &str = "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-(family-name:--font-heading) text-[0.6875rem] leading-normal font-semibold tracking-[0.08em] whitespace-nowrap uppercase";

fn badge(p: &Props, out: &mut String) {
    let text = st(p.get("text"));
    if js_trim(text).is_empty() {
        return;
    }
    let variant = s(p, "variant").unwrap_or("default");
    let status = match variant {
        "neutral" => Some("bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] text-(--muted-foreground)"),
        "success" => Some("bg-[color-mix(in_srgb,var(--color-success,#1f9254)_14%,transparent)] text-(--color-success,#1f9254)"),
        "accent" => Some("bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-(--primary)"),
        _ => None,
    };
    if let Some(tone) = status {
        out.push_str(&format!(
            "<span data-slot=\"badge\" class=\"{STATUS_BASE} {tone}\"><span aria-hidden=\"true\" class=\"size-1.5 shrink-0 rounded-full bg-current\"></span>{}</span>",
            esc(text)
        ));
        return;
    }
    let look = match variant {
        "secondary" => "border-transparent bg-(--muted) text-(--foreground)",
        "outline" => "border-(--border) bg-transparent text-(--foreground)",
        "pill" => "border-0! bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] px-3.5! py-1.5! leading-normal! font-bold! tracking-[0.12em] text-(--primary) uppercase max-md:whitespace-normal",
        _ => "border-transparent bg-(--primary) text-(--primary-foreground)",
    };
    out.push_str(&format!("<span data-slot=\"badge\" class=\"{}\">{}</span>", esc(&format!("{BADGE_BASE} {look}")), esc(text)));
}

// ---- Image ----

const IMG_BOX: &str = "relative block w-full overflow-hidden no-underline";
const IMG_SHAPED: &str = "[&_img]:absolute [&_img]:inset-0 [&_img]:size-full";
const IMG_NATURAL: &str = "[&_img]:block [&_img]:h-auto [&_img]:w-full";
const IMG_LOGO: &str = "block w-fit max-w-full no-underline [&_img]:block [&_img]:h-(--bk-image-height)! [&_img]:w-auto! [&_img]:max-w-full [&_img]:object-contain";
const IMG_QUIET: &str = "[&_img]:opacity-75 [&_img]:grayscale motion-safe:[&_img]:transition-[filter,opacity] motion-safe:[&_img]:duration-200 hover:[&_img]:opacity-100 hover:[&_img]:grayscale-0 [a:hover_&_img]:opacity-100 [a:hover_&_img]:grayscale-0";

fn image(p: &Props, cx: Cx<'_>, out: &mut String) {
    let img = p.get("image").filter(|v| v.is_object());
    let url = js_trim(st(img.and_then(|i| i.get("url"))));
    if img.is_none() || url.is_empty() {
        return;
    }
    let ratio = s(p, "ratio").unwrap_or("auto");
    let shape = match ratio {
        "square" => "aspect-square",
        "portrait" => "aspect-[4/5]",
        "landscape" => "aspect-[4/3]",
        "wide" => "aspect-video",
        "fill" => "h-full min-h-[12rem] self-stretch",
        "panel" => "h-full min-h-[clamp(20rem,38vw,38rem)] self-stretch [&_img]:size-full! rounded-[calc(var(--radius)*2)]! border-[length:var(--border-width,0.0625rem)] border-solid border-(--border)",
        _ => "",
    };
    let contain = s(p, "fit") == Some("contain");
    let tall = finite(p.get("height")).filter(|h| *h > 0.0).map(|h| h.min(400.0));
    let mut style = Style::new();
    if let Some(t) = tall {
        style.put("--bk-image-height", &format!("{}rem", num(t / 16.0)));
    }
    let class = if tall.is_some() {
        join(&[IMG_LOGO, if yes(p, "quiet") { IMG_QUIET } else { "" }])
    } else {
        join(&[
            IMG_BOX,
            shape,
            if shape.is_empty() { IMG_NATURAL } else { IMG_SHAPED },
            if contain { "[&_img]:object-contain" } else { "[&_img]:object-cover" },
            if s(p, "radius") == Some("none") { "" } else { "rounded-(--radius)" },
            if yes(p, "quiet") { IMG_QUIET } else { "" },
        ])
    };
    let alt = st(img.and_then(|i| i.get("alt")));
    let priority = yes(p, "priority");
    let sizes = s(p, "sizes").filter(|v| !v.is_empty()).unwrap_or("(min-width: 80rem) 80rem, 100vw");
    let raw_url = st(img.and_then(|i| i.get("url")));
    // `phone={phoneImage?.url ? …}`: any address that is not blank text.
    let phone_img = p.get("phoneImage").filter(|i| i.get("url").and_then(Json::as_str).is_some_and(|u| !u.is_empty()));
    let phone = phone_img.map(|i| Pic::of(Some(i), st(i.get("url"))));
    // A "load first" picture with no copies and no phone picture is a bare eager `<img>`. React's
    // server render asks for it early too, but on the page Next sends that request as an HTTP
    // `Link` header (`onHeaders`, `reactMaxHeadersLength`), not as a `<link>` in the head, so the
    // page's HTML is the same `<img>` either way (as for every other eager bare picture).
    let opts = PicOpts { alt, sizes: Some(sizes), no_blur: contain || tall.is_some(), eager: priority, high: priority, phone, ..Default::default() };
    let pic = pic_or_skip(&Pic::of(img, raw_url), &opts, cx, "BlocksImage:blur");
    let href = s(p, "href").filter(|h| !h.is_empty()).and_then(safe_href);
    match href {
        Some(link) => out.push_str(&format!("<a href=\"{}\" data-slot=\"image\" class=\"{}\"{}>{pic}</a>", esc(&link), esc(&class), style.attr())),
        None => out.push_str(&format!("<div data-slot=\"image\" class=\"{}\"{}>{pic}</div>", esc(&class), style.attr())),
    }
}

// ---- Slide ----

fn panel_slide(p: &Props, cx: Cx<'_>, out: &mut String) {
    let img = p.get("image").filter(|v| v.is_object());
    let url = js_trim(st(img.and_then(|i| i.get("url"))));
    let media = !url.is_empty();
    let height = match s(p, "height") {
        Some("small") => "min-h-[20rem]",
        Some("large") => "min-h-[36rem]",
        _ => "min-h-[28rem]",
    };
    let style = if media { media_tone() } else { Style::new() };
    out.push_str(&format!(
        "<div{} data-slot=\"slide\" class=\"relative isolate flex w-full flex-col justify-center overflow-hidden rounded-(--radius) px-6 py-12 md:px-16 {} {height}\"{}>",
        attr("data-block-id", s(p, "id")),
        if media { "" } else { "bg-(--muted)" },
        style.attr()
    ));
    if media {
        let alt = js_trim(st(img.and_then(|i| i.get("alt"))));
        let overlay = finite(p.get("overlay")).unwrap_or(40.0).clamp(0.0, 90.0) / 100.0;
        let pic = pic_or_skip(
            &Pic { url, variants: img.and_then(|i| i.get("variants")).and_then(Json::as_object), thumbhash: None, width: None },
            &PicOpts { alt, class: Some("size-full object-cover"), fill: true, no_blur: true, eager: true, sizes: Some(BACKDROP_SIZES), aria_hidden: alt.is_empty(), high: false, phone: None },
            cx,
            "BlocksSlide:blur",
        );
        out.push_str(&format!(
            "<div class=\"absolute inset-0 overflow-hidden\">{pic}<div aria-hidden=\"true\" class=\"absolute inset-0 bg-black\" style=\"opacity:{}\"></div></div>",
            num(overlay)
        ));
    }
    slot(p.get("content"), "div", Some("relative flex w-full flex-col items-center gap-4 text-center"), None, cx, out);
    out.push_str("</div>");
}

const BACKDROP_SIZES: &str = "max(100vw, 134vh)";
const FILM_SLIDE: &str = "group/film relative isolate flex min-h-[28rem] w-full flex-col overflow-hidden bg-[var(--color-dark-band,#1f1f21)]";
const FILM_DRIFT: &str = "absolute inset-0 scale-[1.04] transform-[translate3d(calc(var(--film-x,0)*-0.5rem),calc(var(--film-y,0)*-0.5rem),0)] transition-transform duration-450 ease-(--ease-out) motion-reduce:scale-100 motion-reduce:transform-none";
const FILM_FILL: &str = "absolute inset-0 size-full! max-w-none! object-cover";
const FILM_WHOLE: &str = "absolute inset-0 size-full! object-contain md:mx-auto! md:w-auto! md:max-w-full! md:[mask-image:linear-gradient(90deg,transparent,#000_3%,#000_97%,transparent)]";
const FILM_CORNER_SCRIM: &str = "in-data-film-corner:bg-[linear-gradient(to_top,rgb(0_0_0/calc(var(--film-shade)*1.2)),transparent_32%),linear-gradient(to_bottom,rgb(0_0_0/calc(var(--film-shade)*0.9)),transparent_18%)]!";
const FILM_CONTENT: &str = "flex w-full flex-1 flex-col justify-center gap-3 px-24! py-8! max-md:px-18! [&>*]:transition-[opacity,translate] [&>*]:duration-600 [&>*]:ease-out [[data-off]>&>*]:translate-y-3.5 [[data-off]>&>*]:opacity-0! motion-reduce:[&>*]:transition-none";
const FILM_PIN_LAST: &str = "[&>:last-child]:absolute! [&>:last-child]:bottom-16 [&>:last-child]:left-24 [&>:last-child]:w-max [&>:last-child]:max-w-[28.75rem] max-md:[&>:last-child]:inset-x-5 max-md:[&>:last-child]:bottom-18 max-md:[&>:last-child]:w-auto max-md:[&>:last-child]:max-w-none";
const FILM_PIN_CORNER: &str = "max-md:in-data-film-corner:[&>:last-child:not([data-slide-number])]:inset-x-3! max-md:in-data-film-corner:[&>:last-child:not([data-slide-number])]:bottom-22! md:in-data-film-corner:[&>:last-child:not([data-slide-number])]:bottom-7! md:in-data-film-corner:[&>:last-child:not([data-slide-number])]:left-7! md:in-data-film-corner:[&>:last-child:not([data-slide-number])]:min-w-96 in-data-film-corner:[&>:last-child_h3]:leading-[1.3]! in-data-film-corner:[&>:last-child_h3]:font-bold! in-data-film-corner:[&>:last-child_h3]:tracking-[-0.015em]! in-data-film-corner:[&>:last-child_.price>*]:text-[0.8125rem]!";
const GRAIN: &str = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23g)'/%3E%3C/svg%3E\")";

fn scrim(align: &str) -> &'static str {
    match align {
        "center" => "absolute inset-0 bg-[linear-gradient(to_top,rgb(0_0_0/var(--film-shade)),rgb(0_0_0/calc(var(--film-shade)*0.5))_34%,transparent_66%)] after:absolute after:inset-0 after:bg-[radial-gradient(120%_90%_at_50%_100%,var(--primary),transparent_62%)] after:opacity-10 after:content-[\"\"]",
        "right" => "absolute inset-0 bg-[linear-gradient(260deg,rgb(0_0_0/var(--film-shade)),rgb(0_0_0/calc(var(--film-shade)*0.45))_42%,transparent_74%)] after:absolute after:inset-0 after:bg-[radial-gradient(130%_100%_at_100%_100%,var(--primary),transparent_62%)] after:opacity-10 after:content-[\"\"]",
        _ => "absolute inset-0 bg-[linear-gradient(100deg,rgb(0_0_0/var(--film-shade)),rgb(0_0_0/calc(var(--film-shade)*0.45))_42%,transparent_74%)] after:absolute after:inset-0 after:bg-[radial-gradient(130%_100%_at_0%_100%,var(--primary),transparent_62%)] after:opacity-10 after:content-[\"\"]",
    }
}

fn film_align(align: &str) -> &'static str {
    match align {
        "center" => "mx-auto! items-center text-center md:max-w-[40rem]",
        "right" => "ms-auto! items-end text-right md:max-w-[35rem]",
        _ => "items-start md:max-w-[35rem]",
    }
}

/// `link`: a trimmed plain address, else "".
fn film_link(v: Option<&Json>) -> &str {
    let t = js_trim(st(v));
    if plain_start(t) {
        t
    } else {
        ""
    }
}

fn film_slide(p: &Props, cx: Cx<'_>, out: &mut String) {
    let img = p.get("image").filter(|v| v.is_object());
    let src = film_link(p.get("video"));
    let still = film_link(img.and_then(|i| i.get("url")));
    let overlay = finite(p.get("overlay")).unwrap_or(45.0);
    let shade = overlay.clamp(0.0, 90.0) / 100.0;
    let entire = !src.is_empty() && yes(p, "whole");
    let align = match s(p, "align") {
        Some(a @ ("center" | "right")) => a,
        _ => "left",
    };
    let mut style = media_tone();
    style.put("--film-shade", &num(shade));
    out.push_str(&format!("<div{} data-slot=\"slide\" data-heading-no-mask=\"\" class=\"{FILM_SLIDE}\"{}>", attr("data-block-id", s(p, "id")), style.attr()));
    out.push_str("<div class=\"absolute inset-0 -z-10 overflow-hidden\" aria-hidden=\"true\">");
    if entire {
        out.push_str("<div class=\"absolute inset-0 bg-[color-mix(in_srgb,var(--primary)_14%,#000)]\"></div>");
    }
    out.push_str(&format!("<div class=\"{}\">", if entire { "absolute inset-0" } else { FILM_DRIFT }));
    if !src.is_empty() {
        let mobile = film_link(p.get("mobileVideo"));
        let poster = (!still.is_empty() && yes(p, "showPoster")).then(|| sized_copy(img, 1920.0));
        out.push_str(&slide_video(src, (!mobile.is_empty()).then_some(mobile), poster.as_deref(), yes(p, "posterLater"), entire, yes(p, "toEnd")));
    } else if !still.is_empty() {
        let pic = Pic { url: still, variants: img.and_then(|i| i.get("variants")).and_then(Json::as_object), thumbhash: None, width: None };
        out.push_str(&pic_or_skip(&pic, &PicOpts { alt: "", class: Some(FILM_FILL), fill: true, no_blur: true, eager: true, sizes: Some(BACKDROP_SIZES), aria_hidden: false, high: false, phone: None }, cx, "BlocksSlide:blur"));
    }
    if !entire {
        let mut g = Style::new();
        g.put("backgroundImage", GRAIN);
        out.push_str(&format!("<div class=\"pointer-events-none absolute inset-0 bg-size-[8.75rem_8.75rem] opacity-6\"{}></div>", g.attr()));
    }
    out.push_str("</div>");
    if !entire {
        out.push_str(&format!("<div class=\"{}\"></div>", esc(&format!("{} {FILM_CORNER_SCRIM}", scrim(align)))));
    }
    out.push_str("</div>");
    let hidden = st(p.get("hiddenTitle"));
    if !hidden.is_empty() {
        out.push_str(&format!("<h1 class=\"sr-only\">{}</h1>", esc(hidden)));
    }
    let mut class = format!("{FILM_CONTENT} {}", film_align(align));
    if yes(p, "pinLast") {
        class.push_str(&format!(" {FILM_PIN_LAST} {FILM_PIN_CORNER}"));
    }
    slot(p.get("content"), "div", Some(&class), None, cx, out);
    out.push_str("</div>");
}

// ---- Headline ----

const HEADLINE_BOX: &str = "m-0! w-full font-(family-name:--font-heading) text-(--foreground)";
const HEADLINE_MARK: &str = "inline-block -rotate-1 bg-linear-to-r from-(--primary) to-(--primary) bg-no-repeat px-2 text-(--primary-foreground) motion-safe:supports-[animation-timeline:view()]:animate-[kit-marker_linear_both] motion-safe:supports-[animation-timeline:view()]:[animation-range:entry_30%_entry_90%] motion-safe:supports-[animation-timeline:view()]:[animation-timeline:view()]";
const HEADLINE_WORDS: &str = "inline-grid overflow-hidden align-bottom [&>*]:[grid-area:1/1] [&>*]:whitespace-nowrap";

fn headline(p: &Props, out: &mut String) {
    let text = st(p.get("text"));
    if js_trim(text).is_empty() {
        return;
    }
    // `/^([^[]*)\[([^\]]*)\](.*)$/s`.
    let parts = text.find('[').and_then(|open| {
        let close = text[open + 1..].find(']')? + open + 1;
        Some((&text[..open], js_trim(&text[open + 1..close]), &text[close + 1..]))
    });
    let (before, mark, after) = parts.unwrap_or((text, "", ""));
    let words = st(p.get("words"));
    let mut list: Vec<&str> = vec![mark];
    list.extend(words.split('|').map(js_trim));
    let list: Vec<&str> = list.into_iter().filter(|w| !w.is_empty()).collect();
    let size = match s(p, "look").filter(|l| !l.is_empty()) {
        Some(look) => super::layout::heading_type("h1", Some(look)),
        None => if s(p, "size") == Some("medium") { "text-2xl leading-tight" } else { "text-[2.5rem]! leading-[1.2]! md:text-[3rem]!" }.to_string(),
    };
    out.push_str(&format!("<h2{} data-heading-no-mask=\"\" class=\"{}\">{}", attr("data-block-id", s(p, "id")), esc(&format!("{HEADLINE_BOX} {size}")), esc(before)));
    if !mark.is_empty() {
        let first = list.first().copied().unwrap_or("");
        out.push_str(&format!(
            "<span class=\"{}\"><span class=\"sr-only\">{}</span><span aria-hidden=\"true\" class=\"{}\"><span data-in=\"\">{}</span></span></span>",
            esc(HEADLINE_MARK),
            esc(first),
            esc(HEADLINE_WORDS),
            esc(first)
        ));
    }
    out.push_str(&esc(after));
    out.push_str("</h2>");
}

// ---- Mosaic and Tile ----

const MOSAIC_BLACK: &str = "[&_[data-slot=tile]]:[container-type:inline-size] [&_[data-slot=tile]]:rounded-[calc(var(--radius)*2)] [&_[data-slot=tile]]:bg-black [&_.kit-tile-words]:p-[clamp(1.25rem,2.5vw,2.25rem)] motion-safe:[&_.kit-tile-words]:transition-transform motion-safe:[&_.kit-tile-words]:duration-300 motion-safe:[&_[data-slot=tile]:hover_.kit-tile-words]:-translate-y-1 [&_[data-slot=tile]_:is(h1,h2,h3)]:text-[min(11cqi,clamp(1.75rem,1.2rem+2.2vw,3.5rem))]! [&_[data-slot=tile]_:is(h1,h2,h3)]:tracking-[-0.03em]! [&_[data-slot=tile]_:is(h1,h2,h3)]:overflow-x-visible!";
const MOSAIC_GRID: &str = "grid w-full grid-cols-1 gap-(--km-gap) md:auto-rows-[calc(var(--km-row)*0.8667)] md:grid-flow-row-dense md:grid-cols-2 lg:auto-rows-[var(--km-row)] lg:grid-cols-4";
const TILE: &str = "group/tile relative block aspect-[4/3] min-w-0 overflow-hidden rounded-(--radius) border border-solid border-(--border) bg-(--muted) text-inherit no-underline transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-(--primary) md:aspect-auto";
const TILE_MEDIA: &str = "absolute inset-0 motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-(--ease-out) [a:hover>&]:scale-[1.04] [a:focus-visible>&]:scale-[1.04]";
const TILE_WORDS: &str = "kit-tile-words absolute inset-x-0 bottom-0 z-[1] flex flex-col gap-1 p-6 before:pointer-events-none before:absolute before:inset-x-0 before:-top-10 before:bottom-0 before:-z-[1] empty:hidden";
const TILE_BIG_TITLE: &str = "[&_:is(h1,h2,h3,h4,h5,h6)]:text-[clamp(1.25rem,2.2vw,1.875rem)]! [&_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.1]! [&_:is(h1,h2,h3,h4,h5,h6)]:font-bold! [&_:is(h1,h2,h3,h4,h5,h6)]:tracking-[-0.01em]! [&_:is(h1,h2,h3,h4,h5,h6)]:text-balance";
const TILE_ON_HOVER: &str = "[@media(hover:hover)]:translate-y-2 [@media(hover:hover)]:opacity-0 transition-[opacity,translate] duration-240 group-hover/tile:translate-y-0 group-hover/tile:opacity-100 group-focus-within/tile:translate-y-0 group-focus-within/tile:opacity-100";

/// `Number((clamp(px ?? fallback, 0, max) / 16).toFixed(4))` rem.
fn rem_of(v: Option<&Json>, fallback: f64, max: f64) -> String {
    format!("{}rem", fixed4(finite(v).unwrap_or(fallback).min(max).max(0.0) / 16.0))
}

fn mosaic(p: &Props, cx: Cx<'_>, out: &mut String) {
    let mut style = Style::new();
    style.put("--km-row", &rem_of(p.get("rowHeight"), 300.0, 800.0));
    style.put("--km-gap", &rem_of(p.get("gap"), 16.0, 96.0));
    out.push_str(&format!(
        "<div{} data-slot=\"mosaic\"{}{}>",
        attr("data-block-id", s(p, "id")),
        if yes(p, "black") { format!(" class=\"{}\"", esc(MOSAIC_BLACK)) } else { String::new() },
        style.attr()
    ));
    slot(p.get("content"), "div", Some(MOSAIC_GRID), None, cx, out);
    out.push_str("</div>");
}

fn plain(v: Option<&Json>) -> &str {
    let t = st(v);
    if plain_url(t) {
        t
    } else {
        ""
    }
}

fn tile(p: &Props, cx: Cx<'_>, out: &mut String) {
    let handle = js_trim(st(p.get("collection")));
    let href = safe_href(st(p.get("link"))).or_else(|| (!handle.is_empty()).then(|| safe_href(&format!("/collections/{handle}"))).flatten());
    let img = p.get("image").filter(|v| v.is_object());
    let own = plain(img.and_then(|i| i.get("url")));
    let clip = plain(p.get("video"));
    let size = match s(p, "size") {
        Some("wide") => "md:col-span-2",
        Some("tall") => "md:row-span-2",
        Some("large") => "md:col-span-2 md:row-span-2",
        _ => "",
    };
    let shade = s(p, "shade").unwrap_or("dark");
    let shade_class = match shade {
        "dark" => "before:bg-linear-to-t before:from-black/85 before:via-black/62 before:via-62% before:to-transparent",
        "light" => "before:bg-linear-to-t before:from-white/94 before:via-white/74 before:via-62% before:to-transparent",
        _ => "",
    };
    let class = format!("{TILE} {size} {}", if href.is_some() { "hover:border-(--foreground)" } else { "" });
    let mut media = String::new();
    let look = if s(p, "fit") == Some("whole") { "absolute inset-0 size-full object-contain p-8" } else { "absolute inset-0 size-full object-cover" };
    let resolved = p.get("resolved").filter(|r| r.is_object());
    let still: Option<(Pic, &str)> = if !own.is_empty() {
        Some((Pic { url: own, variants: None, thumbhash: None, width: None }, st(img.and_then(|i| i.get("alt")))))
    } else {
        resolved.map(|r| (Pic::of(Some(r), st(r.get("url"))), st(r.get("alt"))))
    };
    if let Some((pic, alt)) = still {
        let alt = if clip.is_empty() { alt } else { "" };
        media.push_str(&pic_or_skip(&pic, &PicOpts { alt, class: Some(look), fill: true, sizes: Some("(min-width: 990px) 50vw, 100vw"), ..Default::default() }, cx, "KitTile:blur"));
    }
    if !clip.is_empty() {
        let mobile = plain(p.get("mobileVideo"));
        media.push_str(&slide_video(clip, (!mobile.is_empty()).then_some(mobile), None, false, false, false));
    }
    let words = join(&[TILE_WORDS, shade_class, if yes(p, "bigTitle") { TILE_BIG_TITLE } else { "" }, if yes(p, "onHover") { TILE_ON_HOVER } else { "" }]);
    let mut light = Style::new();
    if shade == "dark" {
        light.put("--foreground", "#ffffff").put("--muted-foreground", "rgb(255 255 255 / 0.82)").put("color", "#ffffff");
    }
    let mut kids = String::new();
    slot(p.get("content"), "div", Some(&words), Some(&light), cx, &mut kids);
    let body = format!("<span class=\"{}\">{media}</span>{kids}", esc(TILE_MEDIA));
    let id = attr("data-block-id", s(p, "id"));
    match href {
        Some(h) => out.push_str(&format!("<a{id} href=\"{}\" data-slot=\"tile\" class=\"{}\">{body}</a>", esc(&h), esc(&class))),
        None => out.push_str(&format!("<div{id} data-slot=\"tile\" class=\"{}\">{body}</div>", esc(&class))),
    }
}

// ---- Brand tile ----

fn brand_tile(p: &Props, cx: Cx<'_>, out: &mut String) {
    const ROOT: &str = "group/brand flex w-[9.375rem] shrink-0 flex-col gap-3 text-inherit no-underline md:w-[12.5rem]";
    const MEDIA: &str = "block aspect-square overflow-hidden rounded-(--radius) border-[length:var(--border-width,0.0625rem)] border-(--border) bg-(--background) group-hover/brand:border-(--foreground) group-hover/brand:shadow-[0_0.875rem_1.875rem_-1.125rem_color-mix(in_srgb,var(--foreground)_30%,transparent)] group-focus-visible/brand:border-(--foreground) motion-safe:transition-[border-color,box-shadow,transform] motion-safe:duration-200 motion-safe:group-hover/brand:-translate-y-0.5 [&_img]:size-full [&_img]:object-cover [&_svg]:size-full";
    const NAME: &str = "text-center font-(family-name:--font-heading) text-[0.8125rem] leading-normal font-bold tracking-[0.04em] uppercase underline-offset-[0.1875rem] group-hover/brand:underline";
    let img = p.get("image").filter(|v| v.is_object());
    let own_url = st(img.and_then(|i| i.get("url")));
    let resolved = p.get("resolved").filter(|r| r.is_object());
    let picture_v = if !own_url.is_empty() { None } else { resolved.and_then(|r| r.get("picture")).filter(|v| v.is_object()) };
    let pic = if !own_url.is_empty() {
        Some(Pic { url: own_url, variants: None, thumbhash: None, width: None })
    } else {
        picture_v.map(|v| Pic::of(Some(v), st(v.get("url"))))
    };
    let Some(pic) = pic else { return };
    let name = js_trim(st(p.get("name")));
    let label = if !name.is_empty() { name } else { st(resolved.and_then(|r| r.get("title"))) };
    let collection = st(p.get("collection"));
    let href = safe_href(st(p.get("link"))).or_else(|| (!collection.is_empty()).then(|| format!("/collections/{collection}")));
    let picture = pic_or_skip(&pic, &PicOpts { alt: "", fill: true, sizes: Some("12.5rem"), ..Default::default() }, cx, "KitBrandTile:blur");
    let body = format!("<span class=\"{}\">{picture}</span><span class=\"{}\">{}</span>", esc(MEDIA), esc(NAME), esc(if label.is_empty() { "Choose a brand" } else { label }));
    let id = attr("data-block-id", s(p, "id"));
    match href {
        Some(h) => out.push_str(&format!("<a{id} data-slot=\"brand-tile\" href=\"{}\" class=\"{}\">{body}</a>", esc(&h), esc(ROOT))),
        None => out.push_str(&format!("<div{id} data-slot=\"brand-tile\" class=\"{}\">{body}</div>", esc(ROOT))),
    }
}

// ---- Expanding panels ----

const PANELS_ROW: &str = "flex flex-col gap-(--kp-gap) md:h-(--kp-height) md:flex-row [&>*]:h-(--kp-phone) md:[&>*]:h-auto md:[&>*]:min-w-0 md:[&>*]:flex-[1_1_0%] motion-safe:md:[&>*]:transition-[flex-grow] motion-safe:md:[&>*]:duration-600 motion-safe:md:[&>*]:ease-[cubic-bezier(0.2,0.8,0.2,1)] md:[&:not(:has(>:hover,>:focus-within))>*:first-child]:grow-(--kp-grow) md:[&>*:hover]:grow-(--kp-grow) md:[&>*:focus-within]:grow-(--kp-grow) motion-safe:md:[&:not(:has(>:hover,>:focus-within))>*:first-child_img]:scale-[1.04] motion-safe:md:[&>*:hover_img]:scale-[1.04] motion-safe:md:[&>*:focus-within_img]:scale-[1.04] [&_:is(h1,h2,h3,h4,h5,h6)]:m-0! [&_:is(h1,h2,h3,h4,h5,h6)]:text-[1.375rem]! [&_:is(h1,h2,h3,h4,h5,h6)]:leading-normal! [&_:is(h1,h2,h3,h4,h5,h6)]:font-bold! [&_:is(h1,h2,h3,h4,h5,h6)]:uppercase [&_:is(h1,h2,h3,h4,h5,h6)]:whitespace-nowrap [&_:is(h1,h2,h3,h4,h5,h6)]:text-white md:[&_:is(h1,h2,h3,h4,h5,h6)]:text-[clamp(1.5rem,2.4vw,2.125rem)]! [&_p]:m-0! [&_p]:text-[0.8125rem]! [&_p]:leading-normal! md:[&:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(p,svg)]:opacity-0 md:[&:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(p,svg)]:opacity-0 md:[&:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:[writing-mode:vertical-rl] md:[&:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:[writing-mode:vertical-rl] md:[&:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:rotate-180 md:[&:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:rotate-180 md:[&:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:text-[1.25rem]! md:[&:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:text-[1.25rem]! motion-safe:md:[&_:is(p,svg)]:transition-opacity motion-safe:md:[&_:is(p,svg)]:delay-200";
const PANELS_BIG_ROW: &str = "max-md:gap-[calc(var(--kp-gap)*0.67)]! [&_:is(h1,h2,h3,h4,h5,h6)]:normal-case! [&_:is(h1,h2,h3,h4,h5,h6)]:tracking-[-0.02em]! md:[&_:is(h1,h2,h3,h4,h5,h6)]:text-[clamp(1.75rem,1rem+2.6vw,3.5rem)]! md:[&_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.45]! md:[&_:is(h1,h2,h3,h4,h5,h6)]:tracking-[-0.03em]! md:[&[class]:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:text-lg! md:[&[class]:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:text-lg! md:[&[class]:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:tracking-[-0.01em]! md:[&[class]:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:tracking-[-0.01em]! md:[&[class]:not(:has(>:hover,>:focus-within))>*:not(:first-child)_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.95]! md:[&[class]:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.95]! [--kp-accent:color-mix(in_srgb,var(--primary)_45%,transparent)] md:[&:not(:has(>:hover,>:focus-within))>*:first-child]:border-(--kp-accent)! md:[&>*:hover]:border-(--kp-accent)! md:[&>*:focus-within]:border-(--kp-accent)! [&>*>:last-child>:first-child_p]:text-xs! [&>*>:last-child>:first-child_p]:font-medium! md:[&:not(:has(>:hover,>:focus-within))>*:not(:first-child)_[data-slot=group]:not(:has(:is(h1,h2,h3,h4,h5,h6)))]:opacity-0 md:[&:has(>:hover,>:focus-within)>*:not(:hover):not(:focus-within)_[data-slot=group]:not(:has(:is(h1,h2,h3,h4,h5,h6)))]:opacity-0 motion-safe:md:[&_[data-slot=group]]:transition-opacity motion-safe:md:[&_[data-slot=group]]:delay-200";
const PANEL: &str = "relative flex flex-col overflow-hidden rounded-[var(--radius,0.5rem)] bg-[#17171b] text-white no-underline in-data-panels-big:rounded-[calc(var(--radius)*1.5)] in-data-panels-big:border-[length:var(--border-width,0.0625rem)] in-data-panels-big:border-solid in-data-panels-big:border-(--border) in-data-panels-big:bg-(--muted) md:in-data-panels-big:rounded-[calc(var(--radius)*2)] max-md:in-data-panels-big:px-4! max-md:in-data-panels-big:py-3.5! in-data-panels-big:[&>:last-child>:first-child]:self-start max-md:in-data-panels-big:[&>:last-child>:first-child]:self-end max-md:in-data-panels-big:[&>:last-child>:first-child]:-mt-0.5! max-md:in-data-panels-big:[&>:last-child>:first-child]:-mr-1!";
const PANEL_PICTURE: &str = "absolute inset-0 size-full object-cover motion-safe:transition-transform motion-safe:duration-800 in-data-panels-big:size-full! in-data-panels-big:max-w-none!";
const PANEL_SHADE: &str = "pointer-events-none absolute inset-0 bg-linear-to-b from-black/5 from-30% to-black/70 in-data-panels-big:bg-[linear-gradient(to_top,rgb(0_0_0/0.72),rgb(0_0_0/0.08)_55%,transparent)]!";

fn panels(p: &Props, cx: Cx<'_>, out: &mut String) {
    let big = yes(p, "big");
    let min = finite(p.get("minHeight"));
    let low = rem_of(p.get("minHeight"), 520.0, 1600.0);
    // `Math.max(minHeight, maxHeight)`: NaN when either is not a number.
    let high_v = match (min, finite(p.get("maxHeight"))) {
        (Some(a), Some(b)) => Some(json!(a.max(b))),
        _ => None,
    };
    let high = rem_of(high_v.as_ref(), 680.0, 1600.0);
    let grow = number(p.get("grow"));
    let grow = if grow.is_nan() || grow == 0.0 { 1.0 } else { grow };
    let mut style = Style::new();
    style.put("--kp-height", &format!("clamp({low}, {}, {high})", if big { "40vw" } else { "46vw" }));
    style.put("--kp-phone", &rem_of(p.get("phoneHeight"), 170.0, 800.0));
    style.put("--kp-gap", &rem_of(p.get("gap"), 12.0, 96.0));
    style.put("--kp-grow", &num(grow.min(8.0).max(1.0)));
    out.push_str(&format!("<div{} data-slot=\"panels\"{}{}>", attr("data-block-id", s(p, "id")), if big { " data-panels-big=\"\"" } else { "" }, style.attr()));
    let row = if big { format!("{PANELS_ROW} {PANELS_BIG_ROW}") } else { PANELS_ROW.to_string() };
    slot(p.get("content"), "div", Some(&row), None, cx, out);
    out.push_str("</div>");
}

fn panel(p: &Props, cx: Cx<'_>, out: &mut String) {
    let href = safe_href(st(p.get("link")));
    let img = p.get("image").filter(|v| v.is_object());
    let url = st(img.and_then(|i| i.get("url")));
    let pad = |v: Option<&Json>, fallback: f64| format!("{}rem", fixed4(finite(v).map(|x| x.min(96.0).max(0.0)).unwrap_or(fallback) / 16.0));
    let mut style = Style::new();
    style.put("--foreground", "#ffffff").put("--muted-foreground", "#ffffff").put("--primary", "#ffffff").put("padding", &pad(p.get("padding"), 24.0));
    let mut body = String::new();
    if !url.is_empty() && plain_url(url) {
        let alt = st(img.and_then(|i| i.get("alt")));
        let pic = Pic { url, variants: img.and_then(|i| i.get("variants")).and_then(Json::as_object), thumbhash: None, width: None };
        body.push_str(&pic_or_skip(&pic, &PicOpts { alt, class: Some(PANEL_PICTURE), fill: true, no_blur: true, sizes: Some("(min-width: 48rem) 62vw, 100vw"), ..Default::default() }, cx, "KitPanel:blur"));
    }
    if yes(p, "shade") {
        body.push_str(&format!("<span aria-hidden=\"true\" class=\"{}\"></span>", esc(PANEL_SHADE)));
    }
    let justify = if s(p, "justify") == Some("between") { "justify-between" } else { "justify-end" };
    let mut gap = Style::new();
    gap.put("gap", &pad(p.get("gap"), 8.0));
    slot(p.get("content"), "div", Some(&format!("relative flex h-full flex-col {justify}")), Some(&gap), cx, &mut body);
    let id = attr("data-block-id", s(p, "id"));
    match href {
        Some(h) => out.push_str(&format!("<a{id} href=\"{}\" class=\"{}\"{}>{body}</a>", esc(&h), esc(PANEL), style.attr())),
        None => out.push_str(&format!("<div{id} class=\"{}\"{}>{body}</div>", esc(PANEL), style.attr())),
    }
}

// ---- Carousel ----

const TRACK: &str = "flex snap-x snap-mandatory overflow-x-auto scroll-smooth gap-(--kit-gap) [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 [&>*]:snap-start [&>*]:basis-[calc((100%-(var(--kit-per-phone)-1)*var(--kit-gap))/var(--kit-per-phone))] md:[&>*]:basis-[calc((100%-(var(--kit-per)-1)*var(--kit-gap))/var(--kit-per))]";
const FILM_SCREEN: &str = "[&>*]:min-h-[calc(100svh-var(--film-above,9rem))]!";
const FILM_SCREEN_CORNER: &str = "[&>*]:min-h-[calc(100svh-3rem)]! md:[&>*]:min-h-[calc(100svh-var(--film-above,2.75rem))]!";
const BELOW_ROW: &str = "mt-8 flex items-center justify-center gap-4";
const BELOW_CORNER_ROW: &str = "flex items-center pt-9 gap-4";
const BELOW_ARROW: &str = "inline-flex size-10 cursor-pointer items-center justify-center rounded-full! border! border-solid! border-(--border)! bg-transparent! p-0! text-(--foreground)! transition-colors hover:border-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)!";
const BELOW_CORNER_ARROW: &str = "inline-flex size-11 cursor-pointer items-center justify-center rounded-(--radius)! border! border-solid! border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! bg-transparent! p-0! text-(--foreground)! transition-colors hover:border-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)!";
const SCROLL_CUE: &str = "absolute! bottom-4 left-1/2 z-[2] flex -translate-x-1/2 cursor-pointer items-center gap-2 rounded-full! border-0! bg-black/25! px-3! py-2! text-xs! leading-normal! tracking-[0.08em]! text-white! uppercase transition-colors hover:bg-white! hover:text-[#1f1f21]!";
const SLIDE_NUMBER: &str = "m-0 min-h-[1.125rem] font-(family-name:--font-heading) text-xs leading-normal tracking-[0.14em] text-(--foreground) uppercase tabular-nums opacity-75! max-md:in-data-film-corner:hidden md:in-data-film-corner:absolute md:in-data-film-corner:right-34! md:in-data-film-corner:bottom-10! md:in-data-film-corner:left-auto! md:in-data-film-corner:text-[0.8125rem]!";

/// `clamp` in kit-carousel.tsx: a finite number rounded into the range, else the fallback.
fn clamp_int(v: Option<&Json>, min: f64, max: f64, fallback: f64) -> f64 {
    finite(v).map(|n| js_round(n).max(min).min(max)).unwrap_or(fallback)
}

/// `holdsProducts`: a block whose products are worth loading later.
pub(super) fn holds_products(block: &Json, cx: Cx<'_>) -> bool {
    let kind = st(block.get("type"));
    let props = block.get("props").and_then(Json::as_object);
    let id = props.and_then(|p| p.get("id")).and_then(Json::as_str).unwrap_or("");
    let injected = cx.page.content.and_then(|c| c.inject.get(id));
    let resolved = injected.and_then(|i| i.get("resolved")).or_else(|| props.and_then(|p| p.get("resolved")));
    if kind == "KitProduct" && resolved == Some(&Json::Null) {
        return false;
    }
    if kind == "KitProduct" || kind == "BlocksProductGrid" {
        return true;
    }
    props.is_some_and(|p| {
        p.values().any(|v| v.as_array().is_some_and(|a| a.iter().any(|c| c.get("type").is_some_and(Json::is_string) && holds_products(c, cx))))
    })
}

/// A slot's children with `laterFrom(first)`: from `first` on, a child that holds products is a
/// stand-in that loads later. Such a piece comes from Next's server action, not ported, so the
/// page hands back when there is one.
pub(super) fn later_children(content: Option<&Json>, first: usize, cx: Cx<'_>, out: &mut String) {
    let Some(items) = content.and_then(Json::as_array) else { return };
    for (i, item) in items.iter().enumerate() {
        if super::hidden(item) {
            continue;
        }
        let id = item.pointer("/props/id").and_then(Json::as_str);
        if i >= first && id.is_some() && holds_products(item, cx) {
            later_place(cx, id.unwrap_or(""), out);
            continue;
        }
        super::draw(item, cx, out);
    }
}

/// `KitLaterPiece`: the kept place of a block that comes later. Its piece is drawn by Next's
/// server action (not ported), so the page hands back.
pub(super) fn later_place(cx: Cx<'_>, id: &str, out: &mut String) {
    // A page Rust drew asks Rust for its pieces (`pages/later_piece.rs`); otherwise React's page
    // asks Next's server action, so the page is Next's.
    match cx.page.content.filter(|c| c.rs_pieces) {
        Some(c) => c.later_ids.borrow_mut().push(id.to_string()),
        None => cx.skip("later-piece"),
    }
    out.push_str("<div data-kit-later=\"waiting\" aria-busy=\"true\" class=\"min-w-0 grid-cols-[minmax(0,1fr)] [&amp;:not([hidden])]:grid\"><span class=\"block min-h-24 rounded-(--radius) bg-(--muted) motion-safe:animate-pulse\"></span></div>");
}

/// Whether the page loads slides and tabs later (`metadata.loadLater`: the home and plain pages).
pub(super) fn loads_later(cx: Cx<'_>) -> bool {
    cx.page.content.is_some_and(|c| c.later)
}

fn carousel(p: &Props, cx: Cx<'_>, out: &mut String) {
    let controls = match s(p, "controls") {
        Some(c @ ("below" | "film")) => c,
        _ => "over",
    };
    let film = controls == "film";
    let corner = yes(p, "corner");
    let cornered = film && corner;
    let screen = yes(p, "screen");
    let later = !film && loads_later(cx);
    let per = clamp_int(p.get("perView"), 1.0, 6.0, 1.0);
    let per_phone = clamp_int(p.get("perViewPhone"), 1.0, 3.0, 1.0);
    let gap = clamp_int(p.get("gap"), 0.0, 96.0, 16.0);
    let mut style = Style::new();
    style.put("--kit-per", &num(per)).put("--kit-per-phone", &num(per_phone)).put("--kit-gap", &format!("{}rem", num(gap / 16.0)));
    let arrows = yes(p, "arrows");
    let dots = yes(p, "dots");
    let scroll_cue = st(p.get("scrollCue"));
    out.push_str(&format!(
        "<div{} data-kit-carousel=\"\"{} class=\"{}\"{}>",
        attr("data-block-id", s(p, "id")),
        if cornered { " data-film-corner=\"\"" } else { "" },
        if cornered { "relative overflow-clip rounded-b-[calc(var(--radius)*2)] bg-black" } else { "relative" },
        style.attr()
    ));
    let track = if film && screen { format!("{TRACK} {}", if cornered { FILM_SCREEN_CORNER } else { FILM_SCREEN }) } else { TRACK.to_string() };
    out.push_str(&format!("<div class=\"{}\">", esc(&track)));
    if later {
        later_children(p.get("content"), per.max(per_phone) as usize, cx, out);
    } else {
        children(p.get("content"), cx, out);
    }
    out.push_str("</div>");
    if film {
        out.push_str("<div class=\"contents\">");
        if !scroll_cue.is_empty() {
            out.push_str(&format!(
                "<button type=\"button\" class=\"{}\">{}<span class=\"inline-flex animate-bounce motion-reduce:animate-none\">{}</span></button>",
                esc(&format!("{SCROLL_CUE} {}", bk::FOCUS)),
                esc(scroll_cue),
                icon("arrow-down", 16)
            ));
        }
        out.push_str("</div>");
    } else if controls == "below" {
        // One page until the script measures the track: the row stays hidden.
        out.push_str("<div class=\"hidden\">");
        let arrow = format!("{} {}", if corner { BELOW_CORNER_ARROW } else { BELOW_ARROW }, bk::FOCUS);
        if arrows {
            out.push_str(&format!("<button type=\"button\" aria-label=\"Previous slide\" class=\"{}\"><span class=\"inline-flex rotate-180\">{}</span></button>", esc(&arrow), icon("arrow", 16)));
        }
        if dots {
            out.push_str(&format!(
                "<div class=\"flex items-center gap-2\"><button type=\"button\" aria-label=\"Go to slide 1\" aria-current=\"true\" class=\"{}\"></button></div>",
                esc(&format!("h-2 cursor-pointer rounded-full border-0! p-0 transition-all w-[1.375rem] bg-(--primary)! {}", bk::FOCUS))
            ));
        }
        if arrows {
            out.push_str(&format!("<button type=\"button\" aria-label=\"Next slide\" class=\"{}\">{}</button>", esc(&arrow), icon("arrow", 16)));
        }
        out.push_str("</div>");
    } else {
        out.push_str("<div class=\"contents\"></div>");
    }
    if later {
        out.push_str("<span hidden=\"\"></span>");
    }
    out.push_str("</div>");
}

/// The classes the page script gives the carousel controls it draws (`home_script.rs`).
pub(super) const CONTROL_CLASSES: &[(&str, &str)] = &[
    ("belowRow", BELOW_ROW),
    ("belowCornerRow", BELOW_CORNER_ROW),
    ("belowArrow", BELOW_ARROW),
    ("belowCornerArrow", BELOW_CORNER_ARROW),
];

// ---- Tabs heading ----

fn tabs_heading(p: &Props, out: &mut String) {
    let text = st(p.get("text"));
    if text.is_empty() {
        return;
    }
    let look = s(p, "look").filter(|l| !l.is_empty());
    let class = format!(
        "{} w-full overflow-hidden {} {}",
        super::layout::heading_type("h2", look),
        if look.is_some() { "-mb-[0.15em]! pb-[0.15em]! [&]:leading-[1.2]!" } else { "" },
        if s(p, "alignment") == Some("left") { "text-left" } else { "text-center" }
    );
    out.push_str(&format!("<h2{} data-heading-no-mask=\"\" class=\"{}\"><span>{}</span></h2>", attr("data-block-id", s(p, "id")), esc(&class), esc(text)));
}

// ---- Countdown ----

fn countdown(p: &Props, out: &mut String) {
    const STRIP: &str = "text-sm leading-relaxed font-semibold data-[state=after]:font-medium data-[state=after]:text-(--muted-foreground)";
    let look = st(p.get("look"));
    let row = match look {
        "boxes" => "gap-2",
        "tiles" => "gap-3",
        _ => "gap-2",
    };
    let before = st(p.get("before"));
    // The server and the first paint show the placeholder; the page script ticks it.
    let shown = before.replacen("{time}", "…", 1);
    out.push_str(&format!(
        "<span{} data-state=\"before\" class=\"{}\"><span class=\"tabular-nums\">{}</span></span>",
        attr("data-block-id", s(p, "id")),
        esc(&format!("{} inline-flex items-center {row} {}", bk::BODY, if look == "strip" { STRIP } else { "" })),
        esc(&shown)
    ));
}

// ---- Social post ----

fn social_post(p: &Props, cx: Cx<'_>, out: &mut String) {
    const ROOT: &str = "group/social relative block aspect-[9/16] w-[62vw] shrink-0 overflow-hidden rounded-[calc(var(--radius)*1.2)] border-[length:var(--border-width,0.0625rem)] border-(--border) bg-(--background) text-inherit no-underline hover:border-[color-mix(in_srgb,var(--foreground)_25%,var(--border))] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--primary) md:w-[clamp(12.5rem,22vw,17.5rem)] [&_img]:absolute [&_img]:inset-0 [&_img]:size-full! [&_img]:object-cover motion-safe:[&_img]:transition-transform motion-safe:[&_img]:duration-500 motion-safe:hover:[&_img]:scale-105";
    const LIFT: &str = "[&]:rounded-[calc(var(--radius)*1.5)] motion-safe:transition-transform motion-safe:duration-200 motion-safe:hover:-translate-y-1";
    const BADGE: &str = "absolute top-3 right-3 z-[2] inline-flex size-[1.875rem] items-center justify-center rounded-full bg-white/92 text-[#1f1f21] shadow-[0_0.125rem_0.5rem_rgb(0_0_0/12%)] group-hover/social:bg-[#1f1f21] group-hover/social:text-white motion-safe:transition-colors motion-safe:duration-200";
    const CAPTION: &str = "absolute inset-x-0 bottom-0 z-[2] line-clamp-2 bg-[linear-gradient(to_top,rgb(0_0_0/72%)_0%,rgb(0_0_0/0%)_100%)] px-3! pt-8! pb-3! text-sm leading-[1.4] text-white";
    let img = p.get("image").filter(|v| v.is_object());
    let url = st(img.and_then(|i| i.get("url")));
    if url.is_empty() {
        return;
    }
    let network = st(p.get("network"));
    let name = match network {
        "instagram" => "Instagram",
        "whatsapp" => "WhatsApp",
        "youtube" => "YouTube",
        "facebook" => "Facebook",
        "twitter" => "X",
        "discord" => "Discord",
        _ => {
            cx.skip("KitSocialPost:network");
            return;
        }
    };
    let text = js_trim(st(p.get("caption")));
    let alt = if text.is_empty() { st(img.and_then(|i| i.get("alt"))) } else { "" };
    let pic = pic_or_skip(&Pic { url, variants: None, thumbhash: None, width: None }, &PicOpts { alt, fill: true, sizes: Some("(min-width: 48rem) 17.5rem, 62vw"), ..Default::default() }, cx, "KitSocialPost:blur");
    let mut body = format!("{pic}<span class=\"{}\">{}</span>", esc(BADGE), icon(network, 16));
    if !text.is_empty() {
        body.push_str(&format!("<span class=\"{}\">{}</span>", esc(CAPTION), esc(text)));
    }
    body.push_str(&format!("<span class=\"sr-only\">{name}</span>"));
    let class = if yes(p, "lift") { format!("{ROOT} {LIFT}") } else { ROOT.to_string() };
    let id = attr("data-block-id", s(p, "id"));
    match safe_href(st(p.get("link"))) {
        Some(h) => out.push_str(&format!("<a{id} data-slot=\"social-post\" href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"{}\">{body}</a>", esc(&h), esc(&class))),
        None => out.push_str(&format!("<div{id} data-slot=\"social-post\" class=\"{}\">{body}</div>", esc(&class))),
    }
}

// ---- Posts ----

const POSTS_SHELF: &str = "m-0! grid w-full list-none auto-cols-[min(72vw,17.5rem)] auto-rows-fr grid-flow-col gap-(--post-gap) overflow-x-auto p-0! pb-3! snap-x snap-mandatory [scrollbar-width:none] md:auto-cols-auto md:grid-flow-row md:grid-cols-2 md:overflow-visible [&::-webkit-scrollbar]:hidden";
const POST_CARD: &str = "group/post relative flex min-h-[13.75rem] w-full flex-col gap-3 rounded-(--radius) border-[length:var(--border-width,0.0625rem)] border-(--border) bg-[color-mix(in_srgb,var(--foreground)_3%,var(--background))] p-6! transition-[transform,border-color,box-shadow] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] focus-within:border-[color-mix(in_srgb,var(--primary)_55%,transparent)] hover:border-[color-mix(in_srgb,var(--primary)_55%,transparent)] hover:shadow-[0_1rem_2rem_-1.125rem_rgb(0_0_0/45%)] motion-safe:hover:-translate-y-1 motion-reduce:transition-none";
const POST_CARD_RAISED: &str = "rounded-[calc(var(--radius)*1.5)]! bg-(--muted)! shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.05),0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]! hover:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_h3]:text-lg! [&_h3]:leading-[1.2]! [&_h3]:font-bold! [&_h3]:tracking-[-0.02em]! [&_h3]:capitalize! [&>p:last-child]:transition-transform motion-safe:hover:[&>p:last-child]:translate-x-1 motion-safe:[&>p:last-child]:tracking-normal! [&>p:first-child]:tracking-normal! [&>p:first-child]:normal-case!";

/// `within(value, least, most)`: `Math.round(Number(value)) || least`, clamped.
fn within(v: Option<&Json>, least: f64, most: f64) -> f64 {
    let r = js_round(number(v));
    let r = if r.is_nan() || r == 0.0 { least } else { r };
    r.max(least).min(most)
}

fn posts(p: &Props, cx: Cx<'_>, out: &mut String) {
    let found: Vec<&Json> = p.get("resolved").and_then(Json::as_array).map(|a| a.iter().collect()).unwrap_or_default();
    if found.is_empty() {
        return;
    }
    let columns = match within(p.get("columns"), 2.0, 4.0) as i64 {
        3 => "lg:grid-cols-3",
        4 => "lg:grid-cols-4",
        _ => "",
    };
    let mut style = Style::new();
    style.put("--post-gap", &format!("{}rem", num(within(p.get("gap"), 0.0, 96.0) / 16.0)));
    // `within(gap, 0, 96)` reads 0 as "not set": `|| least` is 0 again.
    out.push_str(&format!(
        "<div{} data-slot=\"posts\" class=\"w-full\"><ol class=\"{}\"{}>",
        attr("data-block-id", s(p, "id")),
        esc(&format!("{POSTS_SHELF} {columns}")),
        style.attr()
    ));
    let Some(content) = cx.page.content else {
        cx.skip("KitPosts:scope");
        return;
    };
    for post in found {
        out.push_str("<li class=\"relative flex snap-start\">");
        let before = content.post.replace(Some(post.clone()));
        slot(p.get("content"), "div", Some("contents"), None, cx, out);
        content.post.replace(before);
        out.push_str("</li>");
    }
    out.push_str("</ol></div>");
}

fn post_card(p: &Props, cx: Cx<'_>, out: &mut String) {
    out.push_str(&format!("<div{} data-slot=\"post-card\" class=\"flex w-full\">", attr("data-block-id", s(p, "id"))));
    let class = if yes(p, "raised") { format!("{POST_CARD} {POST_CARD_RAISED}") } else { POST_CARD.to_string() };
    slot(p.get("content"), "div", Some(&class), None, cx, out);
    out.push_str("</div>");
}

fn post_text(p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(post) = cx.page.content.and_then(|c| c.post.borrow().clone()) else { return };
    let field = |k: &str| st(post.get(k)).to_string();
    let named = js_trim(st(p.get("words"))).to_string();
    let series = if named.is_empty() { field("blogTitle") } else { named.clone() };
    let shows = st(p.get("shows"));
    let letters = number(p.get("letters"));
    let letters = if letters.is_nan() { 0.0 } else { letters };
    let text = match shows {
        "label" => {
            let n = field("number");
            if n.is_empty() {
                series
            } else {
                format!("{series} - {n}")
            }
        }
        "title" => field("title"),
        "excerpt" => {
            let e = field("excerpt");
            let len = e.encode_utf16().count() as f64;
            if letters > 3.0 && len > letters {
                format!("{}...", crate::liquid::value::utf16_slice(&e, 0, (letters - 3.0) as usize))
            } else {
                e
            }
        }
        "date" => field("dateLabel"),
        "more" => {
            if named.is_empty() {
                String::new()
            } else {
                format!("{named} →")
            }
        }
        _ => String::new(),
    };
    if text.is_empty() {
        return;
    }
    let id = attr("data-block-id", s(p, "id"));
    if shows == "title" {
        out.push_str(&format!(
            "<h3{id} class=\"{}\"><a href=\"{}\" class=\"{}\">{}</a></h3>",
            esc("m-0! line-clamp-2 font-(family-name:--font-heading)! text-xl! leading-[1.2]! font-normal! tracking-normal! uppercase! [text-wrap:wrap]!"),
            esc(&field("href")),
            esc("text-inherit no-underline after:absolute after:inset-0 after:z-[1] after:content-[\"\"]"),
            esc(&text)
        ));
        return;
    }
    let class = match shows {
        "label" => "text-xs leading-[1.4] font-bold tracking-widest text-(--primary) uppercase",
        "excerpt" => "line-clamp-3 text-sm leading-normal text-(--muted-foreground)",
        "date" => "text-xs leading-normal text-(--muted-foreground)",
        _ => "mt-auto! pt-3 text-sm leading-[1.4] font-semibold group-hover/post:text-(--primary) motion-safe:transition-[letter-spacing,color] motion-safe:duration-300 motion-safe:group-hover/post:tracking-[0.03em]",
    };
    out.push_str(&format!("<p{id} class=\"{}\"{}>{}</p>", esc(class), if shows == "more" { " aria-hidden=\"true\"" } else { "" }, esc(&text)));
}

// ---- Stock count ----

fn stock_count(p: &Props, out: &mut String) {
    let count = finite(p.get("total")).filter(|t| *t > 0.0).unwrap_or(0.0);
    if count == 0.0 {
        return;
    }
    let text = st(p.get("text"));
    let line = (if text.is_empty() { "{count} products in stock" } else { text }).replace("{count}", &num(count));
    let collection = st(p.get("collection"));
    let href = (yes(p, "link") && !collection.is_empty())
        .then(|| safe_href(&format!("/collections/{}{}", encode_uri_component(collection), if s(p, "counts") == Some("all") { "" } else { "?filter.v.availability=1" })))
        .flatten();
    let strong = p.get("strong") != Some(&Json::Bool(false)) && !matches!(p.get("strong"), Some(Json::Null));
    let words = if strong { "font-semibold text-(--foreground)" } else { "text-(--muted-foreground)" };
    let icon_name = st(p.get("icon"));
    out.push_str(&format!(
        "<p{} class=\"m-0 inline-flex items-center gap-2 text-sm whitespace-nowrap has-data-[slot=icon-tile]:gap-3\">",
        attr("data-block-id", s(p, "id"))
    ));
    if !icon_name.is_empty() {
        if truthy_prop(p.get("tile")) {
            let mut ip = Props::new();
            ip.insert("icon".into(), json!(icon_name));
            ip.insert("size".into(), json!("small"));
            ip.insert("accent".into(), json!(true));
            ip.insert("tile".into(), json!(true));
            out.push_str(&super::footer_leaves::blocks_icon(&ip));
        } else {
            let mut ip = Props::new();
            ip.insert("icon".into(), json!(icon_name));
            ip.insert("size".into(), json!("small"));
            out.push_str(&format!("<span class=\"contents [&amp;_svg]:size-[1.125rem] [&amp;_svg]:text-(--primary)\">{}</span>", super::footer_leaves::blocks_icon(&ip)));
        }
    }
    match href {
        Some(h) => out.push_str(&format!("<a href=\"{}\" class=\"{words} no-underline hover:underline\">{}</a>", esc(&h), esc(&line))),
        None => out.push_str(&format!("<span class=\"{words}\">{}</span>", esc(&line))),
    }
    out.push_str("</p>");
}

fn truthy_prop(v: Option<&Json>) -> bool {
    match v {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(Json::Number(x)) => x.as_f64().is_some_and(|f| f != 0.0),
        Some(Json::String(t)) => !t.is_empty(),
        Some(_) => true,
    }
}

/// `encodeURIComponent`.
fn encode_uri_component(v: &str) -> String {
    let mut out = String::new();
    for b in v.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

// ---- Photos ----

fn photos(p: &Props, cx: Cx<'_>, out: &mut String) {
    const FEATURE: &str = "grid w-full auto-rows-[8.5rem] grid-cols-2 grid-rows-[13rem] gap-2 md:auto-rows-[clamp(10rem,18vw,19rem)] md:grid-cols-3 md:grid-rows-none md:gap-3 [&>li:first-child]:col-span-2 md:[&>li:first-child]:row-span-2";
    const EVEN: &str = "grid w-full grid-cols-2 gap-2 md:grid-cols-3 md:gap-3 [&>li]:aspect-[4/3]";
    const TILE: &str = "group/photo block size-full cursor-zoom-in overflow-hidden rounded-[calc(var(--radius)*2)]! border-[length:var(--border-width,0.0625rem)]! border-solid! border-(--border)! bg-(--muted)! p-0! outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-2 focus-visible:ring-offset-(--background)";
    const IMAGE: &str = "size-full! object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover/photo:scale-[1.03]";
    const BUTTON: &str = "inline-flex size-11 items-center justify-center rounded-full! border-0! bg-white/15! text-white! outline-none hover:bg-white/25! focus-visible:ring-2 focus-visible:ring-white";
    let rows: Vec<&Json> = p.get("photos").and_then(Json::as_array).map(|a| a.iter().filter(|r| r.get("photo").and_then(|ph| ph.get("url")).and_then(Json::as_str).is_some_and(|u| !u.is_empty())).collect()).unwrap_or_default();
    if rows.is_empty() {
        return;
    }
    let even = s(p, "layout") == Some("even");
    out.push_str(&format!("<div{} class=\"w-full\"><ul class=\"m-0 list-none p-0 {}\">", attr("data-block-id", s(p, "id")), esc(if even { EVEN } else { FEATURE })));
    for (i, row) in rows.iter().enumerate() {
        let ph = row.get("photo");
        let url = st(ph.and_then(|x| x.get("url")));
        let alt = js_trim(st(ph.and_then(|x| x.get("alt"))));
        let label = if alt.is_empty() { format!("Enlarge photo {}", i + 1) } else { format!("Enlarge photo: {alt}") };
        let sizes = if i == 0 && !even { "(min-width: 48rem) 66vw, 100vw" } else { "(min-width: 48rem) 33vw, 50vw" };
        let pic = pic_or_skip(&Pic::of(ph, url), &PicOpts { alt, class: Some(IMAGE), fill: true, sizes: Some(sizes), ..Default::default() }, cx, "KitPhotos:blur");
        out.push_str(&format!(
            "<li class=\"min-w-0\"><button type=\"button\" class=\"{}\" aria-label=\"{}\" aria-haspopup=\"dialog\">{pic}</button></li>",
            esc(TILE),
            esc(&label)
        ));
    }
    out.push_str("</ul>");
    out.push_str(&format!(
        "<dialog class=\"m-auto! h-dvh max-h-none w-dvw max-w-none flex-col border-0 bg-black/90 p-0 text-white backdrop:bg-black/60 open:flex\" aria-label=\"Photos\"><div class=\"flex items-center justify-between gap-4 p-4\"><p class=\"m-0! text-sm\" aria-live=\"polite\"></p><button type=\"button\" class=\"{}\" aria-label=\"Close\">{}</button></div><div class=\"flex min-h-0 flex-1 items-center justify-center px-4 md:px-20\"></div>",
        esc(BUTTON),
        icon("close", 18)
    ));
    if rows.len() > 1 {
        out.push_str(&format!(
            "<div class=\"flex items-center justify-center gap-4 p-4\"><button type=\"button\" class=\"{b}\" aria-label=\"Previous photo\"><span aria-hidden=\"true\" class=\"rotate-180\">{a}</span></button><button type=\"button\" class=\"{b}\" aria-label=\"Next photo\">{a}</button></div>",
            b = esc(BUTTON),
            a = icon("arrow-right", 18)
        ));
    }
    out.push_str("</dialog></div>");
}
