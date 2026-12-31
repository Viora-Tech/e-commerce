//! `AccountFrame`'s look: the store's checkout branding (`storeCheckoutLook`) as the frame's
//! `style` (`checkoutBrandingVars`). The same port as `render/help.rs` on `feat/rust-system-pages`
//! (not on `dev` yet); once both are merged, the Help page should read it from here.

use serde_json::Value as Json;

fn hex6(v: &str) -> bool {
    v.len() == 7 && v.starts_with('#') && v[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

fn channel(c: f64) -> f64 {
    let s = c / 255.0;
    if s <= 0.03928 {
        s / 12.92
    } else {
        ((s + 0.055) / 1.055).powf(2.4)
    }
}

fn luminance(hex: &str) -> f64 {
    let n = i64::from_str_radix(&hex[1..], 16).unwrap_or(0);
    0.2126 * channel(((n >> 16) & 255) as f64) + 0.7152 * channel(((n >> 8) & 255) as f64) + 0.0722 * channel((n & 255) as f64)
}

/// `contrastRatio`.
fn contrast(a: &str, b: &str) -> f64 {
    let (x, y) = (luminance(a), luminance(b));
    let (hi, lo) = if x >= y { (x, y) } else { (y, x) };
    (hi + 0.05) / (lo + 0.05)
}

/// `readableInk`: white or near-black, whichever reads better on `background`.
fn readable_ink(background: &str) -> &'static str {
    if contrast(background, "#FFFFFF") >= contrast(background, "#111111") {
        "#FFFFFF"
    } else {
        "#111111"
    }
}

/// `THEME_FONTS[id].label` for the checkout's faces (`CHECKOUT_FONT_IDS`).
fn font_label(id: &str) -> Option<&'static str> {
    Some(match id {
        "plus-jakarta-sans" => "Plus Jakarta Sans",
        "geist" => "Geist",
        "inter" => "Inter",
        "figtree" => "Figtree",
        "manrope" => "Manrope",
        "dm-sans" => "DM Sans",
        "ibm-plex-sans" => "IBM Plex Sans",
        _ => return None,
    })
}

/// The branding as `CheckoutBrandingSchema` gives it, from what the store saved; None for a saved
/// value the schema would refuse (`account:branding`: Next then uses every default, Rust hands back).
pub fn branding_of(raw: Option<&Json>) -> Option<Json> {
    let empty = serde_json::Map::new();
    let o = match raw {
        None | Some(Json::Null) => &empty,
        Some(Json::Object(o)) => o,
        Some(_) => return None,
    };
    let colour = |v: Option<&Json>, d: &str| -> Option<String> {
        match v {
            None => Some(d.to_string()),
            Some(Json::String(s)) if hex6(s) => Some(s.clone()),
            _ => None,
        }
    };
    let pick = |v: Option<&Json>, d: &str, ok: &[&str]| -> Option<String> {
        match v {
            None => Some(d.to_string()),
            Some(Json::String(s)) if ok.contains(&s.as_str()) => Some(s.clone()),
            _ => None,
        }
    };
    let accent = colour(o.get("accent"), "#171717")?;
    let button = colour(o.get("button"), "#171717")?;
    let font = pick(o.get("font"), "plus-jakarta-sans", &["plus-jakarta-sans", "geist", "inter", "figtree", "manrope", "dm-sans", "ibm-plex-sans"])?;
    let corners = pick(o.get("corners"), "soft", &["sharp", "soft", "round"])?;
    let summary_empty = serde_json::Map::new();
    let s = match o.get("summary") {
        None => &summary_empty,
        Some(Json::Object(s)) => s,
        Some(_) => return None,
    };
    let kind = pick(s.get("kind"), "solid", &["solid", "image"])?;
    let summary_colour = colour(s.get("colour"), "#FFFFFF")?;
    let image = match s.get("image") {
        None | Some(Json::Null) => Json::Null,
        Some(Json::Object(i)) if i.get("url").is_some_and(Json::is_string) => Json::Object(i.clone()),
        Some(_) => return None,
    };
    Some(serde_json::json!({ "accent": accent, "button": button, "font": font, "corners": corners, "summary": { "kind": kind, "colour": summary_colour, "image": image } }))
}

/// `savedColours`: a colour the store picked (a stored stock colour counts as not picked).
fn saved_colour(raw: Option<&Json>, key: &str) -> bool {
    raw.and_then(|b| b.get(key)).and_then(Json::as_str).is_some_and(|v| hex6(v) && !v.eq_ignore_ascii_case("#171717"))
}

/// `storeCheckoutLook(...).branding`: the saved branding, with the live theme's brand colour (its
/// light scheme's button) for an accent or Pay button colour the store never picked.
pub fn look_branding(preferences: &Json, theme: &Json) -> Result<Json, &'static str> {
    let raw = preferences.get("checkout").and_then(|c| c.get("branding"));
    let mut branding = branding_of(raw).ok_or("account:branding")?;
    let (accent, button) = (saved_colour(raw, "accent"), saved_colour(raw, "button"));
    if accent && button {
        return Ok(branding);
    }
    let Some(schemes) = theme.get("schemes").and_then(Json::as_array) else { return Err("account:theme-colour") };
    let light = theme.get("lightScheme").and_then(Json::as_str);
    let scheme = schemes.iter().find(|s| light.is_some() && s.get("id").and_then(Json::as_str) == light).or(schemes.first());
    let Some(scheme) = scheme else { return Ok(branding) };
    let Some(brand) = scheme.get("button").and_then(Json::as_str) else { return Err("account:theme-colour") };
    if !hex6(brand) {
        return Err("account:theme-colour");
    }
    if !accent {
        branding["accent"] = Json::String(brand.to_string());
    }
    if !button {
        branding["button"] = Json::String(brand.to_string());
    }
    Ok(branding)
}

/// `checkoutBrandingVars` as React writes the `style` object (`--k:v;--k:v`, not escaped).
pub fn branding_style(b: &Json) -> String {
    let s = |p: &str| b.pointer(p).and_then(Json::as_str).unwrap_or("");
    let (radius, button_radius) = match s("/corners") {
        "sharp" => ("0.25rem", "0.25rem"),
        "round" => ("0.875rem", "62.5rem"),
        _ => ("0.625rem", "0.75rem"),
    };
    let font = s("/font");
    let image = (s("/summary/kind") == "image").then(|| s("/summary/image/url")).filter(|u| !u.is_empty());
    let image = image.map(|u| format!("url(\"{}\")", u.replace(['"', '\\', '\n', '\r'], ""))).unwrap_or_else(|| "none".into());
    let (accent, button, summary) = (s("/accent"), s("/button"), s("/summary/colour"));
    [
        ("--ck-accent", accent.to_string()),
        ("--ck-accent-ink", readable_ink(accent).into()),
        ("--ck-button", button.to_string()),
        ("--ck-button-ink", readable_ink(button).into()),
        ("--ck-radius", radius.into()),
        ("--ck-radius-button", button_radius.into()),
        ("--ck-font", format!("var(--font-{font}, \"{}\"), sans-serif", font_label(font).unwrap_or(""))),
        ("--ck-summary-light", summary.to_string()),
        ("--ck-summary-ink-light", readable_ink(summary).into()),
        ("--ck-summary-image", image),
    ]
    .iter()
    .map(|(k, v)| format!("{k}:{v}"))
    .collect::<Vec<_>>()
    .join(";")
}
