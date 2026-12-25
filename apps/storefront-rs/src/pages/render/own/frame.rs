//! `frameHtml` (own/frame.ts): `<SectionFrame settings>` for the common settings; `None` for
//! the rest.
use super::num;
use serde_json::{Map, Value as Json};

fn scheme_id(v: &str) -> bool {
    (1..=40).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn anchor_id(v: &str) -> bool {
    let b = v.as_bytes();
    !b.is_empty() && b.len() <= 41 && b[0].is_ascii_alphabetic() && b[1..].iter().all(|c| c.is_ascii_alphanumeric() || *c == b'-')
}

pub struct Frame {
    pub open: String,
    pub close: &'static str,
}

/// `frameHtml(props, {})`.
pub fn html(props: &Map<String, Json>) -> Option<Frame> {
    let legacy_scheme = props.get("scheme").and_then(Json::as_str).filter(|s| scheme_id(s));
    let legacy_top = props.get("padTop").and_then(Json::as_f64);
    let legacy_bottom = props.get("padBottom").and_then(Json::as_f64);
    let empty = Map::new();
    let s = props.get("settings").and_then(Json::as_object).unwrap_or(&empty);
    let o = |k: &str| s.get(k).and_then(Json::as_object);
    let (layout, spacing, style, advanced) = (o("layout"), o("spacing"), o("style"), o("advanced"));
    if s.contains_key("experiment") {
        return None;
    }
    fn get<'m>(m: Option<&'m Map<String, Json>>, k: &str) -> Option<&'m Json> {
        m.and_then(|m| m.get(k)).filter(|v| !v.is_null())
    }
    // `?? default`: a stored null counts as missing, any other value as given.
    let content_width = match get(layout, "contentWidth") {
        None => "normal",
        Some(Json::String(v)) if ["narrow", "normal", "wide", "full"].contains(&v.as_str()) => v.as_str(),
        _ => return None,
    };
    let alignment = match get(layout, "alignment") {
        None => "center",
        Some(Json::String(v)) if ["left", "center", "right"].contains(&v.as_str()) => v.as_str(),
        _ => return None,
    };
    let gap = get(layout, "gap").and_then(Json::as_f64).unwrap_or(0.0);
    let top = legacy_top.unwrap_or(48.0);
    let bottom = legacy_bottom.unwrap_or(48.0);
    let pad = |fallback: f64, v: Option<&Json>| {
        let p = v.and_then(Json::as_object);
        let at = |k: &str| p.and_then(|p| p.get(k)).and_then(Json::as_f64).unwrap_or(fallback);
        (at("mobile"), at("tablet"), at("desktop"))
    };
    let pt = pad(top, spacing.and_then(|m| m.get("paddingTop")));
    let pb = pad(bottom, spacing.and_then(|m| m.get("paddingBottom")));
    let base_scheme = legacy_scheme.unwrap_or("scheme-1");
    let scheme = style.and_then(|m| m.get("colorScheme")).and_then(Json::as_str).filter(|s| scheme_id(s)).unwrap_or(base_scheme);
    let st = |k: &str| style.and_then(|m| m.get(k));
    if st("backgroundColor").is_some_and(|v| v.as_str() != Some("")) {
        return None;
    }
    if st("backgroundImage").and_then(Json::as_object).and_then(|b| b.get("url")).is_some_and(|v| v.as_str() != Some("")) {
        return None;
    }
    let is_none = |v: Option<&Json>| v.is_none_or(|v| v.is_null() || v.as_str() == Some("none"));
    if !is_none(st("cornerRadius")) || !is_none(st("shadow")) {
        return None;
    }
    if st("border").and_then(Json::as_bool) == Some(true) {
        return None;
    }
    let ad = |k: &str| advanced.and_then(|m| m.get(k));
    if ad("showOnMobile").and_then(Json::as_bool) == Some(false) || ad("showOnDesktop").and_then(Json::as_bool) == Some(false) {
        return None;
    }
    if !is_none(ad("entranceAnimation")) {
        return None;
    }
    if ad("customCss").and_then(Json::as_str).is_some_and(|c| !super::super::main_product::html::js_trim(c).is_empty()) {
        return None;
    }
    let anchor = ad("anchorId").and_then(Json::as_str).filter(|a| anchor_id(a)).unwrap_or("");

    let outer = if scheme != "scheme-1" { format!("section-frame relative color-{scheme}") } else { "section-frame relative".to_string() };
    let vars = format!(
        "--section-pt-mobile:{}px;--section-pt-tablet:{}px;--section-pt-desktop:{}px;--section-pb-mobile:{}px;--section-pb-tablet:{}px;--section-pb-desktop:{}px",
        num(pt.0),
        num(pt.1),
        num(pt.2),
        num(pb.0),
        num(pb.1),
        num(pb.2)
    );
    let align = match alignment {
        "left" => "items-start text-left",
        "right" => "items-end text-right",
        _ => "items-center text-center",
    };
    let width = match content_width {
        "narrow" => "max-w-[48rem]",
        "wide" => "max-w-[90rem]",
        "full" => "max-w-none",
        _ => "",
    };
    let content = if content_width == "full" {
        format!("relative flex flex-col {align}")
    } else if width.is_empty() {
        format!("page-width relative flex flex-col {align}")
    } else {
        format!("page-width relative flex flex-col {width} {align}")
    };
    let gap_style = if gap != 0.0 { format!(" style=\"gap:{}rem\"", num(gap * 0.25)) } else { String::new() };
    Some(Frame {
        open: format!(
            "<div class=\"{outer}\" style=\"{vars}\"{} data-content-width=\"{content_width}\"><div><div class=\"{content}\"{gap_style}>",
            if anchor.is_empty() { String::new() } else { format!(" id=\"{anchor}\"") }
        ),
        close: "</div></div></div>",
    })
}
