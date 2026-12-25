//! `imageBannerHtml` (own/image-banner.ts): our `ImageBanner` section.
use super::super::main_product::html::{esc, js_trim, safe_href};
use super::super::main_product::sanitize::richtext_html;
use super::{frame, num, picture};
use serde_json::{json, Map, Value as Json};

/// The section's `defaultProps` under the saved props (`renderBlock`'s merge).
fn defaults() -> Map<String, Json> {
    let v = json!({
        "settings": {
            "layout": { "contentWidth": "normal", "alignment": "center", "gap": 0 },
            "spacing": {
                "paddingTop": { "mobile": 0, "tablet": 0, "desktop": 0 },
                "paddingBottom": { "mobile": 0, "tablet": 0, "desktop": 0 }
            }
        },
        "image": { "url": "", "alt": "" },
        "eyebrow": "New season",
        "heading": "Built for the grind",
        "text": "Glass pads, skates and grips tuned by players.",
        "button": { "label": "Shop the range", "href": "/collections/all" },
        "secondaryButton": { "label": "See all", "href": "/collections/all" },
        "height": "medium",
        "align": "left",
        "overlay": 30
    });
    match v {
        Json::Object(m) => m,
        _ => Map::new(),
    }
}

/// `richCopy`: `Some("")` for nothing, `None` for what the port does not draw.
fn rich_copy(v: Option<&Json>, class: &str) -> Option<String> {
    match v {
        None | Some(Json::Null) | Some(Json::Bool(false)) => Some(String::new()),
        Some(Json::String(s)) => {
            if js_trim(s).is_empty() {
                return Some(String::new());
            }
            if s.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}').starts_with('{') {
                return None;
            }
            let html = richtext_html(s)?;
            Some(if html.is_empty() { String::new() } else { format!("<div class=\"{class}\">{html}</div>") })
        }
        Some(_) => None,
    }
}

struct Link {
    label: String,
    href: String,
    new_tab: bool,
}

fn link_of(v: Option<&Json>) -> Option<Link> {
    let r = v?.as_object()?;
    let s = |k: &str| r.get(k).and_then(Json::as_str).unwrap_or("").to_string();
    Some(Link { label: s("label"), href: s("href"), new_tab: r.get("newTab") == Some(&Json::Bool(true)) })
}

/// The banner; `Some("")` for a hidden one, `None` when the page goes to Next.
pub fn html(props: &Map<String, Json>, above_fold: bool) -> Option<String> {
    if props.get("_hidden") == Some(&Json::Bool(true)) {
        return Some(String::new());
    }
    if props.contains_key("_showOn") {
        return None;
    }
    let mut p = defaults();
    for (k, v) in props {
        p.insert(k.clone(), v.clone());
    }
    let frame = frame::html(&p)?;
    let s = |k: &str| p.get(k).and_then(Json::as_str);
    let height = s("height").filter(|h| ["small", "medium", "large"].contains(h))?;
    let align = s("align").filter(|a| ["left", "center", "right"].contains(a))?;
    let overlay = p.get("overlay").and_then(Json::as_f64)?;
    let overlay = overlay.clamp(0.0, 90.0) / 100.0;
    let eyebrow = s("eyebrow")?;
    let heading = s("heading")?;

    let mut media = String::new();
    if let Some(image) = p.get("image").and_then(Json::as_object) {
        let url = image.get("url").and_then(Json::as_str).unwrap_or("");
        if !url.is_empty() {
            if let Some(f) = image.get("focal").and_then(Json::as_object) {
                let centre = f.get("x").and_then(Json::as_f64) == Some(50.0) && f.get("y").and_then(Json::as_f64) == Some(50.0);
                if !centre {
                    return None;
                }
            }
            media = picture::html(
                &picture::Image {
                    url,
                    variants: image.get("variants").and_then(Json::as_object),
                    thumbhash: image.get("thumbhash").and_then(Json::as_str),
                    width: image.get("width").and_then(Json::as_f64),
                },
                &picture::Opts {
                    alt: image.get("alt").and_then(Json::as_str).unwrap_or(""),
                    class: Some("image-banner__media"),
                    fill: true,
                    eager: above_fold,
                    high: above_fold,
                    sizes: Some("100vw"),
                },
            )?;
        }
    }
    let text = rich_copy(p.get("text"), "hero-copy__text")?;
    let mut primary = link_of(p.get("button"))?;
    primary.href = safe_href(&primary.href).unwrap_or_else(|| "/collections/all".into());
    let secondary = link_of(p.get("secondaryButton"));
    let mut buttons = String::new();
    for (link, variant) in [(Some(&primary), "btn--primary"), (secondary.as_ref(), "btn--secondary")] {
        let Some(l) = link.filter(|l| !l.label.is_empty()) else { continue };
        buttons.push_str(&format!(
            "<a class=\"btn {variant} hero-copy__button\" href=\"{}\"{}>{}</a>",
            esc(&safe_href(&l.href).unwrap_or_else(|| "#".into())),
            if l.new_tab { " target=\"_blank\" rel=\"noopener noreferrer\"" } else { "" },
            esc(&l.label)
        ));
    }
    let buttons = if buttons.is_empty() { buttons } else { format!("<div class=\"hero-copy__buttons\">{buttons}</div>") };
    let copy = format!(
        "<div class=\"hero-copy hero-copy--display{}\"><div class=\"hero-copy__heading-block\">{}{}{text}</div>{buttons}</div>",
        if align == "left" { String::new() } else { format!(" hero-copy--{align}") },
        if eyebrow.is_empty() { String::new() } else { format!("<p class=\"hero-copy__eyebrow\">{}</p>", esc(eyebrow)) },
        if heading.is_empty() { String::new() } else { format!("<h2 class=\"hero-copy__heading\">{}</h2>", esc(heading)) },
    );
    Some(format!(
        "{}<div class=\"image-banner image-banner--{height} image-banner--{align}\" style=\"--banner-overlay:{}\">{media}<div class=\"image-banner__content page-width\">{copy}</div></div>{}",
        frame.open,
        num(overlay),
        frame.close
    ))
}
