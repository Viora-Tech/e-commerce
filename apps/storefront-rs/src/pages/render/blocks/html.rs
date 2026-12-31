//! What every Blocks theme block writer shares: React's escaping and inline-style serialisation,
//! JS number text, and the class and style helpers of `blocks-theme-styles.ts` (`leafBox`,
//! `groupLayout`, `sectionLayout`, `colourVars`, `paddingStyle`) and its class strings.
use super::Props;
use serde_json::Value as Json;

pub use super::super::main_product::html::{esc, safe_href};

/// `String(n)` for a JS number.
pub fn num(v: f64) -> String {
    crate::liquid::value::num_to_string(v)
}

/// `Number(v.toFixed(4))` as text.
pub fn fixed4(v: f64) -> String {
    num(to_fixed(v, 4).parse().unwrap_or(v))
}

/// `Number.prototype.toFixed(digits)`: the exact value rounded half away from zero (Rust's
/// formatting rounds ties to even: 8.65625 → "8.6562", JS writes "8.6563").
pub fn to_fixed(v: f64, digits: usize) -> String {
    if !v.is_finite() {
        return num(v);
    }
    let long = format!("{:.*}", digits + 25, v.abs());
    let (int, frac) = long.split_once('.').unwrap_or((&long, ""));
    let mut ds: Vec<u8> = int.bytes().chain(frac.bytes().take(digits)).map(|b| b - b'0').collect();
    if frac.as_bytes().get(digits).is_some_and(|b| *b >= b'5') {
        let mut i = ds.len();
        loop {
            if i == 0 {
                ds.insert(0, 1);
                break;
            }
            i -= 1;
            if ds[i] == 9 {
                ds[i] = 0;
            } else {
                ds[i] += 1;
                break;
            }
        }
    }
    let split = ds.len() - digits;
    let int: String = ds[..split].iter().map(|d| (b'0' + d) as char).collect();
    let frac: String = ds[split..].iter().map(|d| (b'0' + d) as char).collect();
    let sign = if v < 0.0 && ds.iter().any(|d| *d != 0) { "-" } else { "" };
    if digits == 0 {
        format!("{sign}{int}")
    } else {
        format!("{sign}{int}.{frac}")
    }
}

/// `rem` in blocks-theme-styles.ts: a positive finite px value, capped, as `<n>rem`.
pub fn rem(px: Option<f64>, max: f64) -> Option<String> {
    let px = px?;
    (px.is_finite() && px > 0.0).then(|| format!("{}rem", fixed4(px.min(max) / 16.0)))
}

/// A prop as a JS number (`typeof v === 'number'`).
pub fn n(p: &Props, k: &str) -> Option<f64> {
    p.get(k).and_then(Json::as_f64)
}

/// JS `Number(v)` (`ToNumber`) of a saved value: null is 0, a boolean 0 or 1, text by the
/// `StringNumericLiteral` grammar (blank is 0; `0x`/`0o`/`0b`; `Infinity`; never Rust's `inf` or
/// `nan`), an array by its `join(',')` text, anything else (and a missing value) NaN.
pub fn js_to_number(v: Option<&Json>) -> f64 {
    fn text(v: &Json) -> Option<String> {
        Some(match v {
            Json::Null => String::new(),
            Json::Bool(b) => b.to_string(),
            Json::Number(x) => num(x.as_f64().unwrap_or(f64::NAN)),
            Json::String(t) => t.clone(),
            Json::Array(a) => a.iter().map(text).collect::<Option<Vec<_>>>()?.join(","),
            Json::Object(_) => return None,
        })
    }
    match v {
        None => f64::NAN,
        Some(Json::Null) => 0.0,
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Number(x)) => x.as_f64().unwrap_or(f64::NAN),
        Some(Json::String(t)) => js_string_to_number(t),
        Some(a @ Json::Array(_)) => text(a).map_or(f64::NAN, |t| js_string_to_number(&t)),
        Some(Json::Object(_)) => f64::NAN,
    }
}

/// JS `Number(text)`: trims JS white space and line ends (not U+0085, but U+FEFF).
pub fn js_string_to_number(t: &str) -> f64 {
    let js_space = |c: char| matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}');
    let t = t.trim_matches(js_space);
    if t.is_empty() {
        return 0.0;
    }
    for (prefix, radix) in [("0x", 16), ("0X", 16), ("0o", 8), ("0O", 8), ("0b", 2), ("0B", 2)] {
        if let Some(rest) = t.strip_prefix(prefix) {
            if rest.is_empty() || !rest.chars().all(|c| c.is_digit(radix)) {
                return f64::NAN;
            }
            return rest.chars().fold(0.0, |acc, c| acc * f64::from(radix) + f64::from(c.to_digit(radix).unwrap()));
        }
    }
    let (sign, body) = match t.as_bytes()[0] {
        b'+' => (1.0, &t[1..]),
        b'-' => (-1.0, &t[1..]),
        _ => (1.0, t),
    };
    if body == "Infinity" {
        return sign * f64::INFINITY;
    }
    // Digits with at most one point and an optional exponent: what Rust's parser also reads.
    let ok = {
        let (mantissa, exp) = match body.find(['e', 'E']) {
            Some(i) => (&body[..i], Some(&body[i + 1..])),
            None => (body, None),
        };
        let (int, frac) = mantissa.split_once('.').unwrap_or((mantissa, ""));
        let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
        let exp_ok = exp.is_none_or(|e| {
            let e = e.strip_prefix(['+', '-']).unwrap_or(e);
            !e.is_empty() && digits(e)
        });
        digits(int) && digits(frac) && !(int.is_empty() && frac.is_empty()) && exp_ok
    };
    if !ok {
        return f64::NAN;
    }
    body.parse::<f64>().map_or(f64::NAN, |x| sign * x)
}

/// A prop as a string (`typeof v === 'string'`).
pub fn s<'a>(p: &'a Props, k: &str) -> Option<&'a str> {
    p.get(k).and_then(Json::as_str)
}

/// `v === true`.
pub fn yes(p: &Props, k: &str) -> bool {
    p.get(k) == Some(&Json::Bool(true))
}

/// `v === false`.
pub fn no(p: &Props, k: &str) -> bool {
    p.get(k) == Some(&Json::Bool(false))
}

/// JS truthiness of a prop.
pub fn truthy(p: &Props, k: &str) -> bool {
    match p.get(k) {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(Json::Number(x)) => x.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Json::String(t)) => !t.is_empty(),
        Some(_) => true,
    }
}

/// An inline style object in insertion order, as React serialises it: a key set again keeps its
/// first place (object spread), `None` (undefined) and empty values are left out.
#[derive(Default, Clone, Debug)]
pub struct Style(Vec<(String, Option<String>)>);

impl Style {
    pub fn new() -> Style {
        Style(Vec::new())
    }
    /// `{ ...this, [k]: v }`.
    pub fn set(&mut self, k: &str, v: Option<String>) -> &mut Style {
        match self.0.iter_mut().find(|(x, _)| x == k) {
            Some(slot) => slot.1 = v,
            None => self.0.push((k.to_string(), v)),
        }
        self
    }
    pub fn put(&mut self, k: &str, v: &str) -> &mut Style {
        self.set(k, Some(v.to_string()))
    }
    /// `{ ...this, ...other }`.
    pub fn extend(&mut self, other: &Style) -> &mut Style {
        for (k, v) in &other.0 {
            self.set(k, v.clone());
        }
        self
    }
    pub fn with(mut self, other: &Style) -> Style {
        self.extend(other);
        self
    }
    /// `Object.keys(style).length` (undefined values count, as in JS).
    pub fn keys(&self) -> usize {
        self.0.len()
    }
    pub fn get(&self, k: &str) -> Option<&str> {
        self.0.iter().find(|(x, _)| x == k).and_then(|(_, v)| v.as_deref())
    }
    /// The CSS text React writes (`gap:1rem;--x:2`), not escaped; empty when nothing is set.
    pub fn css(&self) -> String {
        let mut out = String::new();
        for (k, v) in &self.0 {
            let Some(v) = v else { continue };
            if v.is_empty() {
                continue;
            }
            if !out.is_empty() {
                out.push(';');
            }
            out.push_str(&css_name(k));
            out.push(':');
            out.push_str(v.trim());
        }
        out
    }
    /// ` style="…"`, or nothing when no value is set (React writes no empty style).
    pub fn attr(&self) -> String {
        let css = self.css();
        if css.is_empty() {
            String::new()
        } else {
            format!(" style=\"{}\"", esc(&css))
        }
    }
}

/// React's `hyphenateStyleName`: `marginInline` → `margin-inline`; custom properties as written.
fn css_name(k: &str) -> String {
    if k.starts_with("--") {
        return k.to_string();
    }
    let mut out = String::new();
    for c in k.chars() {
        if c.is_ascii_uppercase() {
            out.push('-');
            out.push(c.to_ascii_lowercase());
        } else {
            out.push(c);
        }
    }
    if out.starts_with("ms-") {
        out.insert(0, '-');
    }
    out
}

/// ` name="value"` (escaped), or nothing for `None`.
pub fn attr(name: &str, v: Option<&str>) -> String {
    match v {
        Some(v) => format!(" {name}=\"{}\"", esc(v)),
        None => String::new(),
    }
}

/// `classes.filter(Boolean).join(' ')`.
pub fn join(parts: &[&str]) -> String {
    parts.iter().filter(|p| !p.is_empty()).copied().collect::<Vec<_>>().join(" ")
}

// ---- blocks-theme-styles.ts ----

/// `hexColour`: `#RGB`, `#RRGGBB` or `#RRGGBBAA` (trimmed), else none.
pub fn hex_colour(v: Option<&Json>) -> Option<String> {
    let t = v?.as_str()?.trim();
    let hex = t.strip_prefix('#')?;
    (matches!(hex.len(), 3 | 6 | 8) && hex.chars().all(|c| c.is_ascii_hexdigit())).then(|| t.to_string())
}

/// A block's `colours` object.
pub fn colours(p: &Props) -> Option<&Props> {
    p.get("colours").and_then(Json::as_object)
}

fn colour(c: Option<&Props>, k: &str) -> Option<String> {
    hex_colour(c.and_then(|c| c.get(k)))
}

/// `colourVars`.
pub fn colour_vars(c: Option<&Props>) -> Style {
    let mut st = Style::new();
    if let Some(text) = colour(c, "text") {
        st.put("--foreground", &text);
        st.put("--muted-foreground", &format!("color-mix(in oklab, {text} 72%, transparent)"));
        st.put("color", &text);
    }
    if let Some(b) = colour(c, "background") {
        st.put("--background", &b);
    }
    if let Some(b) = colour(c, "border").or_else(|| colour(c, "line")).or_else(|| colour(c, "pill")) {
        st.put("--border", &b);
    }
    if let Some(b) = colour(c, "button") {
        st.put("--primary", &b);
        st.put("--button", &b);
    }
    if let Some(b) = colour(c, "buttonText") {
        st.put("--primary-foreground", &b);
        st.put("--button-foreground", &b);
    }
    if let Some(b) = colour(c, "input") {
        st.put("--input", &b);
    }
    st
}

/// One side of a `padding` prop (a number pads every side).
pub fn side(padding: Option<&Json>, k: &str) -> Option<f64> {
    match padding? {
        Json::Number(x) => x.as_f64(),
        Json::Object(o) => o.get(k).and_then(Json::as_f64),
        _ => None,
    }
}

/// `paddingStyle`.
pub fn padding_style(padding: Option<&Json>) -> Style {
    let mut st = Style::new();
    for (k, prop) in [("top", "paddingTop"), ("bottom", "paddingBottom"), ("left", "paddingLeft"), ("right", "paddingRight")] {
        if let Some(v) = rem(side(padding, k), 200.0) {
            st.put(prop, &v);
        }
    }
    st
}

/// `leafBox`: whether the block needs a box of its own, and that box's style.
pub fn leaf_box(p: &Props) -> (bool, Style) {
    let c = colours(p);
    let vars = colour_vars(c);
    let background = colour(c, "background");
    let padding = padding_style(p.get("padding"));
    let width_fill = s(p, "width") == Some("fill");
    let align = s(p, "alignment").filter(|a| matches!(*a, "center" | "right"));
    let max = match s(p, "maxWidth") {
        Some("narrow") => Some("30rem"),
        Some("normal") => Some("45rem"),
        _ => None,
    };
    let real = width_fill || align.is_some() || max.is_some() || background.is_some() || padding.keys() > 0;
    if !real {
        if vars.keys() > 0 {
            let mut st = Style::new();
            st.put("display", "contents");
            st.extend(&vars);
            return (false, st);
        }
        return (false, Style::new());
    }
    let mut st = vars;
    st.extend(&padding);
    st.put("display", "flex").put("flexDirection", "column").put("minWidth", "0");
    if width_fill {
        st.put("alignSelf", "stretch").put("width", "100%");
    }
    if let Some(a) = align {
        let selfa = if a == "center" { "center" } else { "flex-end" };
        st.put("alignItems", selfa).put("textAlign", a);
        if !width_fill {
            st.put("alignSelf", selfa);
        }
    }
    if let Some(m) = max {
        st.put("maxWidth", m);
    }
    if let Some(b) = background {
        st.put("backgroundColor", &b);
    }
    (true, st)
}

pub struct Box {
    pub class: String,
    pub style: Style,
}

/// `directionOf`: 'row', 'column' or 'stacked'.
pub fn direction_of(p: &Props) -> &'static str {
    if s(p, "direction") == Some("row") {
        if no(p, "stackOnPhone") || truthy(p, "scrollOnPhone") {
            "row"
        } else {
            "stacked"
        }
    } else {
        "column"
    }
}

pub fn direction_class(d: &str) -> &'static str {
    match d {
        "row" => "flex-row",
        "stacked" => "flex-col md:flex-row",
        _ => "flex-col",
    }
}

fn align_class(v: Option<&str>) -> Option<&'static str> {
    Some(match v? {
        "start" => "items-start",
        "center" => "items-center",
        "end" => "items-end",
        "stretch" => "items-stretch",
        _ => return None,
    })
}

fn justify_class(v: Option<&str>) -> Option<&'static str> {
    Some(match v? {
        "start" => "justify-start",
        "center" => "justify-center",
        "end" => "justify-end",
        "between" => "justify-between",
        _ => return None,
    })
}

const SEPARATOR_DOT: &str = "[&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:top-1/2 [&>*+*]:before:left-[calc(var(--bk-gap,0rem)/-2)] [&>*+*]:before:-translate-x-1/2 [&>*+*]:before:-translate-y-1/2 [&>*+*]:before:size-1 [&>*+*]:before:rounded-full [&>*+*]:before:bg-(--border) [&>*+*]:before:content-['']";
const SEPARATOR_LINE: &str = "[&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:top-1/2 [&>*+*]:before:left-[calc(var(--bk-gap,0rem)/-2)] [&>*+*]:before:-translate-x-1/2 [&>*+*]:before:-translate-y-1/2 [&>*+*]:before:h-4 [&>*+*]:before:w-px [&>*+*]:before:bg-(--border) [&>*+*]:before:content-['']";
const SEPARATOR_MD_DOT: &str = "md:[&>*+*]:relative md:[&>*+*]:before:pointer-events-none md:[&>*+*]:before:absolute md:[&>*+*]:before:top-1/2 md:[&>*+*]:before:left-[calc(var(--bk-gap,0rem)/-2)] md:[&>*+*]:before:-translate-x-1/2 md:[&>*+*]:before:-translate-y-1/2 md:[&>*+*]:before:size-1 md:[&>*+*]:before:rounded-full md:[&>*+*]:before:bg-(--border) md:[&>*+*]:before:content-['']";
const SEPARATOR_MD_LINE: &str = "md:[&>*+*]:relative md:[&>*+*]:before:pointer-events-none md:[&>*+*]:before:absolute md:[&>*+*]:before:top-1/2 md:[&>*+*]:before:left-[calc(var(--bk-gap,0rem)/-2)] md:[&>*+*]:before:-translate-x-1/2 md:[&>*+*]:before:-translate-y-1/2 md:[&>*+*]:before:h-4 md:[&>*+*]:before:w-px md:[&>*+*]:before:bg-(--border) md:[&>*+*]:before:content-['']";
const CELLS: &str = "overflow-hidden rounded-[inherit] md:flex-wrap md:items-stretch! max-md:flex-col! max-md:items-stretch! [&>*]:px-4! [&>*]:py-3! md:[&>*]:flex-[1_1_14rem] md:[&>*]:px-5! md:[&>*]:py-[1.125rem]! max-md:[&>*]:shadow-[inset_0_-0.0625rem_0_var(--border)] md:[&>*]:shadow-[-0.0625rem_0_0_var(--border)] md:[&>[data-slot=group]]:flex [&>*]:items-center [&_[data-slot=icon]]:size-[1.125rem] [&_:is(p,[data-state])]:text-pretty [&_:is(p,[data-state])]:font-medium! [&_:is(p,[data-state])]:leading-normal! [&_:is(p,[data-state])]:text-sm! [&_:is(p,[data-state])]:text-(--foreground)! [&_:is(p,[data-state])]:whitespace-normal!";
const SCROLL_ON_PHONE: &str = "max-md:flex-nowrap! max-md:justify-start! max-md:overflow-x-auto max-md:overscroll-x-contain max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden max-md:[&>*]:shrink-0";
const PICTURE: &str = "[&>*:first-child_[data-slot=image]]:aspect-auto! [&>*:first-child_[data-slot=image]_img]:absolute! [&>*:first-child_[data-slot=image]_img]:inset-0! [&>*:first-child_[data-slot=image]_img]:size-full! [&>*:first-child_[data-slot=image]_img]:object-cover!";

/// `splitClass`.
fn split_class(p: &Props) -> String {
    let split = match s(p, "split") {
        Some("40") => "md:[&>*:first-child]:flex-[2_1_0%]! md:[&>*:last-child]:flex-[3_1_0%]!",
        Some("50") => "md:[&>*:first-child]:flex-[1_1_0%]! md:[&>*:last-child]:flex-[1_1_0%]!",
        Some("60") => "md:[&>*:first-child]:flex-[3_1_0%]! md:[&>*:last-child]:flex-[2_1_0%]!",
        _ => "",
    };
    let height = match s(p, "pictureHeight") {
        Some("small") => format!("{PICTURE} [&>*:first-child_[data-slot=image]]:h-[16rem]! md:[&>*:first-child_[data-slot=image]]:h-[20rem]!"),
        Some("medium") => format!("{PICTURE} [&>*:first-child_[data-slot=image]]:h-[20rem]! md:[&>*:first-child_[data-slot=image]]:h-[28rem]!"),
        Some("large") => format!("{PICTURE} [&>*:first-child_[data-slot=image]]:h-[24rem]! md:[&>*:first-child_[data-slot=image]]:h-[36rem]!"),
        _ => String::new(),
    };
    join(&[split, &height, if no(p, "pictureFirst") { "max-md:flex-col-reverse!" } else { "" }])
}

/// `flowExtras`.
pub fn flow_extras(p: &Props, direction: &str, gap: Option<&str>) -> Box {
    let sep = s(p, "separator").filter(|v| matches!(*v, "dot" | "line"));
    let sep_class = match (sep, direction) {
        (Some("dot"), "row") => SEPARATOR_DOT,
        (Some("line"), "row") => SEPARATOR_LINE,
        (Some("dot"), "stacked") => SEPARATOR_MD_DOT,
        (Some("line"), "stacked") => SEPARATOR_MD_LINE,
        _ => "",
    };
    let class = join(&[
        if s(p, "separator") == Some("cells") { CELLS } else { "" },
        sep_class,
        if truthy(p, "scrollOnPhone") { SCROLL_ON_PHONE } else { "" },
        &split_class(p),
    ]);
    let mut style = Style::new();
    if !sep_class.is_empty() {
        style.put("--bk-gap", gap.unwrap_or("0rem"));
    }
    Box { class, style }
}

/// `radiusOf`: a radius override in px, else `fallback`.
fn radius_of(v: Option<&Json>, fallback: &str) -> String {
    let (n, text) = match v {
        Some(Json::Number(x)) => (x.as_f64(), crate::liquid::value::num_to_string(x.as_f64().unwrap_or(0.0))),
        Some(Json::String(t)) => (js_parse_float(t), t.clone()),
        Some(Json::Null) | None => (None, String::new()),
        Some(other) => (None, other.to_string()),
    };
    match n {
        Some(x) if x.is_finite() && !text.trim().is_empty() => format!("{}rem", fixed4(x.clamp(0.0, 64.0) / 16.0)),
        _ => fallback.to_string(),
    }
}

/// `Number.parseFloat` for the common shapes (leading number).
fn js_parse_float(t: &str) -> Option<f64> {
    let t = t.trim_start();
    let mut end = 0;
    let b = t.as_bytes();
    let mut seen_digit = false;
    let mut seen_dot = false;
    if end < b.len() && (b[end] == b'-' || b[end] == b'+') {
        end += 1;
    }
    while end < b.len() {
        match b[end] {
            b'0'..=b'9' => seen_digit = true,
            b'.' if !seen_dot => seen_dot = true,
            _ => break,
        }
        end += 1;
    }
    if !seen_digit {
        return None;
    }
    t[..end].parse().ok()
}

/// `groupLayout` (with `filled` and `themeRadius` as the Group block passes them).
pub fn group_layout(p: &Props, filled: bool, theme_radius: Option<&str>) -> (Box, Box) {
    let direction = direction_of(p);
    let c = colours(p);
    let border_colour = colour(c, "border").or_else(|| hex_colour(p.get("borderColor")));
    let background = colour(c, "background").or_else(|| hex_colour(p.get("background")));
    let solid = s(p, "borderStyle") == Some("solid") || (p.get("borderStyle").is_none() && border_colour.is_some());
    let line_width = rem(n(p, "borderWidth"), 16.0).unwrap_or_else(|| "var(--border-width, 1px)".into());
    let fill = s(p, "width") == Some("fill") || yes(p, "grow");
    let align = s(p, "align").map_or(Some("items-stretch"), |a| align_class(Some(a))).unwrap_or("items-stretch");
    let justify = s(p, "justify").map_or(Some("justify-start"), |j| justify_class(Some(j))).unwrap_or("justify-start");
    let gap = rem(n(p, "gap"), 200.0);
    let flow = flow_extras(p, direction, gap.as_deref());
    let inner_class = join(&[
        "flex min-w-0",
        direction_class(direction),
        if yes_truthy(p, "wrap") { "flex-wrap" } else { "flex-nowrap" },
        align,
        justify,
        if s(p, "height") == Some("fill") { "h-full" } else { "" },
        &flow.class,
    ]);
    let box_class = join(&[
        "min-w-0",
        if fill { "md:flex-1" } else { "" },
        if s(p, "mobileWidth") == Some("fill") { "max-md:w-full max-md:self-stretch" } else { "" },
        if s(p, "height") == Some("fill") { "self-stretch" } else { "" },
    ]);
    // `colourVars({ ...p.colours, border: borderColour, background })`.
    let mut merged: Props = c.cloned().unwrap_or_default();
    merged.insert("border".into(), border_colour.clone().map_or(Json::Null, Json::String));
    merged.insert("background".into(), background.clone().map_or(Json::Null, Json::String));
    let mut st = colour_vars(Some(&merged));
    st.extend(&padding_style(p.get("padding")));
    st.set("maxWidth", rem(n(p, "maxWidth"), 2400.0));
    if solid {
        st.put("border", &format!("{line_width} solid {}", border_colour.as_deref().unwrap_or("var(--border)")));
    }
    if let Some(b) = &background {
        st.put("backgroundColor", b);
    }
    if solid || background.is_some() || filled || theme_radius.is_some() {
        st.put("borderRadius", &radius_of(p.get("radius"), theme_radius.unwrap_or("var(--radius)")));
    }
    let mut inner_style = Style::new();
    inner_style.set("gap", gap);
    inner_style.extend(&flow.style);
    (Box { class: box_class, style: st }, Box { class: inner_class, style: inner_style })
}

fn yes_truthy(p: &Props, k: &str) -> bool {
    truthy(p, k)
}

/// A section's top or bottom padding (`sectionPadding`).
fn section_padding(v: Option<&Json>, top: bool) -> Box {
    let (class, prop, name) = if top {
        ("pt-(--bk-pt) md:pt-(--bk-pt-md) lg:pt-(--bk-pt-lg)", "paddingTop", "--bk-pt")
    } else {
        ("pb-(--bk-pb) md:pb-(--bk-pb-md) lg:pb-(--bk-pb-lg)", "paddingBottom", "--bk-pb")
    };
    let mut style = Style::new();
    match v {
        Some(Json::Object(o)) => {
            let mobile = o.get("mobile").and_then(Json::as_f64).unwrap_or(0.0);
            let tablet = o.get("tablet").and_then(Json::as_f64).unwrap_or(mobile);
            let desktop = o.get("desktop").and_then(Json::as_f64).unwrap_or(tablet);
            style.put(name, &rem(Some(mobile), 240.0).unwrap_or_else(|| "0rem".into()));
            style.put(&format!("{name}-md"), &rem(Some(tablet), 240.0).unwrap_or_else(|| "0rem".into()));
            style.put(&format!("{name}-lg"), &rem(Some(desktop), 240.0).unwrap_or_else(|| "0rem".into()));
            Box { class: class.into(), style }
        }
        other => {
            style.set(prop, rem(other.and_then(Json::as_f64), 240.0));
            Box { class: String::new(), style }
        }
    }
}

pub const FOOTER_INNER: &str = "w-full max-w-[90rem] px-5 md:px-10 lg:px-20";
pub const WIDE_INNER: &str = "w-full max-w-(--bk-wide,90rem) px-(--bk-wide-sides,clamp(1.25rem,2.5vw,2.5rem))";

/// `sectionLayout`.
pub fn section_layout(p: &Props) -> (Box, Box) {
    let width_prop = s(p, "contentWidth");
    let page = width_prop != Some("full") && width_prop != Some("wide");
    let top = section_padding(p.get("paddingTop"), true);
    let bottom = section_padding(p.get("paddingBottom"), false);
    let padding = top.style.clone().with(&bottom.style);
    let boxc = if width_prop == Some("wide") { WIDE_INNER } else { FOOTER_INNER };
    let width = if page || width_prop == Some("wide") { boxc } else { "w-full" };
    let direction = direction_of(p);
    let reverse = if yes_truthy(p, "reverse") && s(p, "direction") == Some("row") {
        match direction {
            "row" => "flex-row-reverse",
            "stacked" => "md:flex-row-reverse",
            _ => "",
        }
    } else {
        ""
    };
    let align = s(p, "align").filter(|a| *a != "stretch").and_then(|a| align_class(Some(a))).unwrap_or("");
    let justify = s(p, "justify").filter(|a| *a != "start").and_then(|a| justify_class(Some(a))).unwrap_or("");
    let gap = rem(n(p, "gap"), 240.0);
    let flow = flow_extras(p, direction, gap.as_deref());
    let inner_class = join(&["flex", direction_class(direction), reverse, if yes_truthy(p, "wrap") { "flex-wrap" } else { "" }, align, justify, &flow.class]);
    let outer_style = if width == "w-full" {
        padding
    } else {
        let mut st = Style::new();
        st.put("marginInline", "auto");
        st.with(&padding)
    };
    let mut inner_style = Style::new();
    inner_style.set("gap", gap);
    inner_style.extend(&flow.style);
    (
        Box { class: join(&[width, &top.class, &bottom.class]), style: outer_style },
        Box { class: inner_class, style: inner_style },
    )
}

/// `BK`.
pub mod bk {
    pub const BODY: &str = "font-(family-name:--font-body) text-(--foreground)";
    pub const MUTED: &str = "text-(--muted-foreground)";
    pub const HEADING: &str = "m-0 font-(family-name:--font-heading) font-semibold text-(--foreground)";
    pub const LINK: &str = "text-(--muted-foreground) no-underline transition-colors hover:text-(--foreground)";
    pub const FOCUS: &str = "outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-2 focus-visible:ring-offset-(--background)";
}

/// `BUTTON`.
pub mod button {
    pub const BASE: &str = "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-(--radius)! px-4 text-sm font-medium whitespace-nowrap no-underline transition-[background-color,border-color,color,opacity] disabled:pointer-events-none disabled:opacity-50";
    pub const DEFAULT: &str = "border-0! bg-(--button,var(--primary))! text-(--button-foreground,var(--primary-foreground))! hover:opacity-90";
    pub const RAISED: &str = "h-12! border-0! bg-(--button,var(--primary))! bg-[image:linear-gradient(to_bottom,rgb(255_255_255/0.1),transparent)]! px-[1.5625rem]! text-sm! font-semibold! text-(--button-foreground,var(--primary-foreground))! shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.18),0_0.0625rem_0.125rem_rgb(0_0_0/0.3),0_0.5rem_1.5rem_-0.5rem_color-mix(in_oklab,var(--button,var(--primary))_60%,transparent)] transition-[background-color,translate,scale]! hover:bg-[color-mix(in_oklab,var(--button,var(--primary))_88%,white)]! hover:bg-none! active:scale-[0.97] motion-safe:hover:-translate-y-px";
    pub const QUIET: &str = "h-12! border-[length:max(1px,var(--border-width))]! border-solid! border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]! px-6! text-sm! font-semibold! text-(--foreground)! transition-[background-color,translate,scale]! hover:bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)]! active:scale-[0.97] motion-safe:hover:-translate-y-px";
    pub const CLEAR: &str = "h-12! border-[length:max(1px,var(--border-width))]! border-solid! border-(--foreground)! bg-transparent! px-6! text-sm! font-semibold! text-(--foreground)! transition-[background-color,translate,scale]! hover:bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)]! active:scale-[0.97] motion-safe:hover:-translate-y-px";
    pub const BAR: &str = "group/bar relative h-14! w-full max-w-96 justify-start! overflow-hidden border-[length:max(1px,var(--border-width))]! border-solid! border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! bg-(--muted)! pr-15! pl-5! text-[0.9375rem]! font-semibold! text-(--foreground)! shadow-[0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)] hover:border-[color-mix(in_srgb,var(--primary)_60%,transparent)]! hover:text-(--primary)! active:scale-[0.97] motion-safe:hover:-translate-y-px transition-[border-color,color,translate,scale]!";
    pub const BAR_KEY: &str = "absolute top-1/2 right-[0.4375rem] grid size-10 -translate-y-1/2 place-items-center rounded-[calc(var(--radius)*0.85)] bg-(--button,var(--primary)) text-(--button-foreground,var(--primary-foreground)) motion-safe:transition-[translate,scale] motion-safe:duration-200 motion-safe:group-hover/bar:-translate-x-0.5 motion-safe:group-hover/bar:scale-104";
    pub const OUTLINE: &str = "border-[length:max(1px,var(--border-width))]! border-solid! border-[color-mix(in_oklab,var(--foreground)_40%,transparent)]! bg-transparent! text-(--foreground)! hover:bg-[color-mix(in_oklab,var(--foreground)_8%,transparent)]!";
    pub const DARK: &str = "border! border-solid! border-(--foreground)! bg-(--foreground)! text-(--background)! hover:bg-transparent! hover:text-(--foreground)!";
    pub const LINE: &str = "border! border-solid! border-(--foreground)! bg-transparent! text-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)!";
    pub const LARGE: &str = "h-14! px-6!";
    pub const CAPS: &str = "font-(family-name:--font-heading)! uppercase! tracking-[0.01em]!";
    pub const GLOW: &str = "shadow-[0_1.125rem_3.125rem_-1rem_color-mix(in_oklab,var(--primary)_92%,transparent)]";
    pub const LINK: &str = "h-auto border-0! bg-transparent! px-0 text-(--foreground)! underline-offset-4 hover:underline";

    /// `BUTTON[variant] ?? BUTTON.default`.
    pub fn variant(v: &str) -> &'static str {
        match v {
            "raised" => RAISED,
            "quiet" => QUIET,
            "clear" => CLEAR,
            "bar" => BAR,
            "outline" => OUTLINE,
            "dark" => DARK,
            "line" => LINE,
            "link" => LINK,
            _ => DEFAULT,
        }
    }
}

/// `BkButton`: a link when `href` is safe, else a button.
pub fn bk_button(variant: &str, href: Option<&str>, new_tab: bool, class: Option<&str>, disabled: bool, children: &str) -> String {
    let classes = join(&[button::BASE, button::variant(variant), bk::FOCUS, class.unwrap_or("")]);
    match href.and_then(safe_href) {
        Some(link) => format!(
            "<a href=\"{}\" class=\"{}\" data-slot=\"button\"{}>{children}</a>",
            esc(&link),
            esc(&classes),
            if new_tab { " target=\"_blank\" rel=\"noopener noreferrer\"" } else { "" }
        ),
        None => format!(
            "<button type=\"button\"{} class=\"{}\" data-slot=\"button\">{children}</button>",
            if disabled { " disabled=\"\"" } else { "" },
            esc(&classes)
        ),
    }
}

/// `HEADING_SIZE`.
pub fn heading_size(preset: &str) -> &'static str {
    match preset {
        "h1" => "text-4xl leading-tight tracking-tight",
        "h2" => "text-2xl leading-snug tracking-tight",
        "h3" => "text-base leading-normal",
        "h4" => "text-sm leading-normal",
        "h5" => "text-xs leading-normal uppercase tracking-wide",
        "h6" => "text-xs leading-normal",
        _ => "text-sm leading-relaxed font-normal",
    }
}

/// `presetOf`.
pub fn preset_of<'a>(v: Option<&'a str>, fallback: &'a str) -> &'a str {
    match v {
        Some(x @ ("h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "p")) => x,
        _ => fallback,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn style_keeps_first_place_and_drops_undefined() {
        let mut st = Style::new();
        st.put("gap", "1rem").set("maxWidth", None).put("--x", "2").put("gap", "2rem");
        assert_eq!(st.css(), "gap:2rem;--x:2");
        let mut lb = Style::new();
        lb.put("marginInline", "auto").put("paddingTop", "2.5rem");
        assert_eq!(lb.attr(), " style=\"margin-inline:auto;padding-top:2.5rem\"");
    }

    #[test]
    fn rem_matches_js() {
        assert_eq!(rem(Some(6.0), 200.0).as_deref(), Some("0.375rem"));
        assert_eq!(rem(Some(0.0), 200.0), None);
        assert_eq!(rem(Some(43.0), 200.0).as_deref(), Some("2.6875rem"));
        assert_eq!(rem(Some(138.5), 200.0).as_deref(), Some("8.6563rem"));
    }
}
