//! A small element tree and the HTML React 19's server renderer writes for it, plus the
//! `@react-email/components` parts (1.0.12) the emails use, copied prop for prop.
//!
//! What matters for byte equality, all taken from React's Fizz renderer:
//! - attributes and style keys keep JS object order: spreading an existing key keeps its place;
//!   `undefined` values are left out; numbers in styles get `px` unless the property is unitless;
//! - text is escaped `& < > " '` (`&#x27;`), and two text nodes in a row get `<!-- -->` between;
//! - void tags close as `/>`;
//! - `<html>`, `<head>` and `<body>` are hoisted: the document is the shell, then `<!--$-->`,
//!   markers where those tags stood, the content, `<!--/$-->` (see `document`).
use super::js::{num, ulen, uslice};

/// A style or attribute value.
#[derive(Clone, Debug, PartialEq)]
pub enum SV {
    S(String),
    N(f64),
    B(bool),
    /// `undefined`: keeps a key's place but is not written.
    U,
}

impl From<&str> for SV {
    fn from(s: &str) -> Self {
        SV::S(s.to_string())
    }
}
impl From<String> for SV {
    fn from(s: String) -> Self {
        SV::S(s)
    }
}
impl From<&String> for SV {
    fn from(s: &String) -> Self {
        SV::S(s.clone())
    }
}
impl From<f64> for SV {
    fn from(n: f64) -> Self {
        SV::N(n)
    }
}
impl From<i32> for SV {
    fn from(n: i32) -> Self {
        SV::N(n as f64)
    }
}
impl From<bool> for SV {
    fn from(b: bool) -> Self {
        SV::B(b)
    }
}
impl<T: Into<SV>> From<Option<T>> for SV {
    fn from(o: Option<T>) -> Self {
        o.map(Into::into).unwrap_or(SV::U)
    }
}

/// A JS object of string keys, in insertion order (style objects and props).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct OMap(pub Vec<(String, SV)>);

impl OMap {
    pub fn new() -> Self {
        OMap(Vec::new())
    }
    pub fn put(&mut self, k: &str, v: impl Into<SV>) {
        let v = v.into();
        match self.0.iter_mut().find(|(x, _)| x == k) {
            Some(e) => e.1 = v,
            None => self.0.push((k.to_string(), v)),
        }
    }
    pub fn set(mut self, k: &str, v: impl Into<SV>) -> Self {
        self.put(k, v);
        self
    }
    /// `{ ...self, ...o }`.
    pub fn spread(mut self, o: &OMap) -> Self {
        for (k, v) in &o.0 {
            self.put(k, v.clone());
        }
        self
    }
    /// The value as JS reads it: `undefined` when absent.
    pub fn get(&self, k: &str) -> &SV {
        self.0.iter().find(|(x, _)| x == k).map(|(_, v)| v).unwrap_or(&SV::U)
    }
    pub fn has(&self, k: &str) -> bool {
        self.0.iter().any(|(x, _)| x == k)
    }
}

pub type Style = OMap;

/// `{ k: v, … }` for a style or props object.
#[macro_export]
macro_rules! st {
    ($($k:expr => $v:expr),* $(,)?) => {
        $crate::mail::html::OMap::new()$(.set($k, $v))*
    };
}
pub use st;

#[derive(Clone, Debug)]
pub enum Node {
    El(Box<El>),
    Text(String),
    Frag(Vec<Node>),
    None,
}

#[derive(Clone, Debug)]
pub struct El {
    pub tag: &'static str,
    /// Props in order; `style` sits in it like any prop (value `SV::U` there, styles in `style`).
    pub attrs: Vec<(String, AttrV)>,
    pub children: Vec<Node>,
    /// `dangerouslySetInnerHTML`.
    pub inner: Option<String>,
}

#[derive(Clone, Debug)]
pub enum AttrV {
    V(SV),
    Style(Style),
}

impl El {
    pub fn attr(&mut self, k: &str, v: AttrV) {
        match self.attrs.iter_mut().find(|(x, _)| x == k) {
            Some(e) => e.1 = v,
            None => self.attrs.push((k.to_string(), v)),
        }
    }
}

pub fn el(tag: &'static str) -> ElB {
    ElB(El { tag, attrs: Vec::new(), children: Vec::new(), inner: None })
}

/// Builder for an element.
pub struct ElB(pub El);

impl ElB {
    pub fn a(mut self, k: &str, v: impl Into<SV>) -> Self {
        self.0.attr(k, AttrV::V(v.into()));
        self
    }
    /// Spreads a props object in.
    pub fn props(mut self, p: &OMap) -> Self {
        for (k, v) in &p.0 {
            self.0.attr(k, AttrV::V(v.clone()));
        }
        self
    }
    pub fn style(mut self, s: Option<Style>) -> Self {
        match s {
            Some(s) => self.0.attr("style", AttrV::Style(s)),
            None => self.0.attr("style", AttrV::V(SV::U)),
        }
        self
    }
    pub fn s(self, s: Style) -> Self {
        self.style(Some(s))
    }
    pub fn kids(mut self, c: Vec<Node>) -> Self {
        self.0.children = c;
        self
    }
    pub fn kid(mut self, c: Node) -> Self {
        self.0.children = vec![c];
        self
    }
    pub fn text(mut self, t: impl Into<String>) -> Self {
        self.0.children = vec![Node::Text(t.into())];
        self
    }
    pub fn inner(mut self, h: String) -> Self {
        self.0.inner = Some(h);
        self
    }
    pub fn n(self) -> Node {
        Node::El(Box::new(self.0))
    }
}

pub fn t(s: impl Into<String>) -> Node {
    Node::Text(s.into())
}

pub fn frag(v: Vec<Node>) -> Node {
    Node::Frag(v)
}

pub fn when(c: bool, f: impl FnOnce() -> Node) -> Node {
    if c {
        f()
    } else {
        Node::None
    }
}

// ---- writer ----

pub fn escape(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&#x27;"),
            c => o.push(c),
        }
    }
    o
}

const VOID: &[&str] = &["area", "base", "br", "col", "embed", "hr", "img", "input", "keygen", "link", "meta", "param", "source", "track", "wbr"];

/// React's `isUnitlessNumber` list.
const UNITLESS: &[&str] = &[
    "animationIterationCount", "aspectRatio", "borderImageOutset", "borderImageSlice", "borderImageWidth", "boxFlex", "boxFlexGroup", "boxOrdinalGroup", "columnCount", "columns", "flex", "flexGrow", "flexPositive", "flexShrink", "flexNegative", "flexOrder", "gridArea", "gridRow", "gridRowEnd", "gridRowSpan", "gridRowStart", "gridColumn", "gridColumnEnd", "gridColumnSpan", "gridColumnStart", "fontWeight", "lineClamp", "lineHeight", "opacity", "order", "orphans", "scale", "tabSize", "widows", "zIndex", "zoom", "fillOpacity", "floodOpacity", "stopOpacity", "strokeDasharray", "strokeDashoffset", "strokeMiterlimit", "strokeOpacity", "strokeWidth", "MozAnimationIterationCount", "MozBoxFlex", "MozBoxFlexGroup", "MozLineClamp", "msAnimationIterationCount", "msFlex", "msZoom", "msFlexGrow", "msFlexNegative", "msFlexOrder", "msFlexPositive", "msFlexShrink", "msGridColumn", "msGridColumnSpan", "msGridRow", "msGridRowSpan", "WebkitAnimationIterationCount", "WebkitBoxFlex", "WebKitBoxFlexGroup", "WebkitBoxOrdinalGroup", "WebkitColumnCount", "WebkitColumns", "WebkitFlex", "WebkitFlexGrow", "WebkitFlexPositive", "WebkitFlexShrink", "WebkitLineClamp",
];

fn hyphenate(name: &str) -> String {
    if name.starts_with("--") {
        return name.to_string();
    }
    let mut o = String::with_capacity(name.len() + 4);
    for c in name.chars() {
        if c.is_ascii_uppercase() {
            o.push('-');
            o.push(c.to_ascii_lowercase());
        } else {
            o.push(c);
        }
    }
    if let Some(rest) = o.strip_prefix("ms-") {
        return format!("-ms-{rest}");
    }
    o
}

pub fn style_string(s: &Style) -> String {
    let mut parts: Vec<String> = Vec::new();
    for (k, v) in &s.0 {
        let val = match v {
            SV::U | SV::B(_) => continue,
            SV::S(x) if x.is_empty() => continue,
            SV::S(x) => escape(super::js::trim(x)),
            SV::N(n) => {
                if *n != 0.0 && !UNITLESS.contains(&k.as_str()) && !k.starts_with("--") {
                    format!("{}px", num(*n))
                } else {
                    num(*n)
                }
            }
        };
        parts.push(format!("{}:{}", hyphenate(k), val));
    }
    parts.join(";")
}

fn attr_name(k: &str) -> &str {
    match k {
        "className" => "class",
        "htmlFor" => "for",
        "httpEquiv" => "http-equiv",
        "acceptCharset" => "accept-charset",
        _ => k,
    }
}

fn write_attrs(e: &El, o: &mut String) {
    for (k, v) in &e.attrs {
        match (k.as_str(), v) {
            ("children" | "key" | "ref" | "dangerouslySetInnerHTML", _) => {}
            (_, AttrV::Style(s)) => {
                let css = style_string(s);
                if !css.is_empty() {
                    o.push_str(" style=\"");
                    o.push_str(&css);
                    o.push('"');
                }
            }
            (_, AttrV::V(SV::U)) => {}
            (k, AttrV::V(SV::B(b))) => {
                // Booleans only write on data-/aria- attributes (as "true"/"false").
                if k.starts_with("data-") || k.starts_with("aria-") {
                    o.push_str(&format!(" {}=\"{b}\"", attr_name(k)));
                }
            }
            (k, AttrV::V(SV::S(s))) => {
                o.push_str(&format!(" {}=\"{}\"", attr_name(k), escape(s)));
            }
            (k, AttrV::V(SV::N(n))) => {
                o.push_str(&format!(" {}=\"{}\"", attr_name(k), num(*n)));
            }
        }
    }
}

pub fn write(n: &Node, o: &mut String, last_text: &mut bool) {
    match n {
        Node::None => {}
        Node::Text(s) => {
            if s.is_empty() {
                return;
            }
            if *last_text {
                o.push_str("<!-- -->");
            }
            o.push_str(&escape(s));
            *last_text = true;
        }
        Node::Frag(v) => {
            for c in v {
                write(c, o, last_text);
            }
        }
        Node::El(e) => {
            o.push('<');
            o.push_str(e.tag);
            write_attrs(e, o);
            if VOID.contains(&e.tag) {
                o.push_str("/>");
                *last_text = false;
                return;
            }
            o.push('>');
            *last_text = false;
            if let Some(h) = &e.inner {
                o.push_str(h);
            } else {
                for c in &e.children {
                    write(c, o, last_text);
                }
            }
            o.push_str("</");
            o.push_str(e.tag);
            o.push('>');
            *last_text = false;
        }
    }
}

pub fn to_html(n: &Node) -> String {
    let mut o = String::new();
    write(n, &mut o, &mut false);
    o
}

/// What `render()` writes for `<Html><Head>{head}</Head>{pre}<Body style>{body}</Body></Html>`
/// inside its `<Suspense>`: React hoists the three tags into the shell and leaves markers.
pub fn document(head: Vec<Node>, pre: Vec<Node>, body_style: Style, body: Vec<Node>) -> String {
    let mut o = String::from("<!DOCTYPE html PUBLIC \"-//W3C//DTD XHTML 1.0 Transitional//EN\" \"http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd\">");
    o.push_str("<html dir=\"ltr\" lang=\"en\"><head>");
    let mut lt = false;
    let head_el = vec![
        el("meta").a("content", "text/html; charset=UTF-8").a("httpEquiv", "Content-Type").n(),
        el("meta").a("name", "x-apple-disable-message-reformatting").n(),
    ];
    for n in head_el.iter().chain(head.iter()) {
        write(n, &mut o, &mut lt);
    }
    o.push_str("</head>");
    // `<Body>`: the body tag takes only the background and zeroes the margins and paddings it had;
    // the style itself goes on the inner cell.
    let mut bs = OMap::new().set("background", body_style.get("background").clone()).set("backgroundColor", body_style.get("backgroundColor").clone());
    for p in MARGIN_PROPS.iter().chain(PADDING_PROPS.iter()) {
        let v = if matches!(body_style.get(p), SV::U) { SV::U } else { SV::N(0.0) };
        bs.put(p, v);
    }
    let css = style_string(&bs);
    o.push_str("<body");
    if !css.is_empty() {
        o.push_str(&format!(" style=\"{css}\""));
    }
    o.push_str("><!--$--><!--html--><!--head-->");
    let mut lt = false;
    for n in &pre {
        write(n, &mut o, &mut lt);
    }
    o.push_str("<!--body-->");
    let table = el("table")
        .a("border", 0)
        .a("width", "100%")
        .a("cellPadding", "0")
        .a("cellSpacing", "0")
        .a("role", "presentation")
        .a("align", "center")
        .kid(el("tbody").kid(el("tr").kid(el("td").s(body_style).kids(body).n()).n()).n())
        .n();
    let mut lt = false;
    write(&table, &mut o, &mut lt);
    o.push_str("<!--/$--></body></html>");
    o
}

const MARGIN_PROPS: &[&str] = &["margin", "marginTop", "marginBottom", "marginRight", "marginLeft", "marginInline", "marginBlock", "marginBlockStart", "marginBlockEnd", "marginInlineStart", "marginInlineEnd"];
const PADDING_PROPS: &[&str] = &["padding", "paddingTop", "paddingBottom", "paddingRight", "paddingLeft", "paddingInline", "paddingBlock", "paddingBlockStart", "paddingBlockEnd", "paddingInlineStart", "paddingInlineEnd"];

// ---- @react-email/components ----

const TABLE_BASE: &[(&str, &str)] = &[("align", "center"), ("width", "100%")];

fn table_shell(props: &OMap) -> ElB {
    let mut b = el("table");
    for (k, v) in TABLE_BASE {
        b = b.a(k, *v);
    }
    b.a("border", 0).a("cellPadding", "0").a("cellSpacing", "0").a("role", "presentation").props(props)
}

/// `<Section {props} style>`.
pub fn section(props: OMap, style: Option<Style>, children: Vec<Node>) -> Node {
    table_shell(&props).style(style).kid(el("tbody").kid(el("tr").kid(el("td").kids(children).n()).n()).n()).n()
}

/// `<Row {props} style>`.
pub fn row(props: OMap, style: Option<Style>, children: Vec<Node>) -> Node {
    table_shell(&props)
        .style(style)
        .kid(el("tbody").s(st! {"width" => "100%"}).kid(el("tr").s(st! {"width" => "100%"}).kids(children).n()).n())
        .n()
}

/// `<Column {props} style>`.
pub fn column(props: OMap, style: Option<Style>, children: Vec<Node>) -> Node {
    el("td").props(&props).a("data-id", "__react-email-column").style(style).kids(children).n()
}

/// `<Container style>`.
pub fn container(style: Style, children: Vec<Node>) -> Node {
    let s = st! {"maxWidth" => "37.5em"}.spread(&style);
    table_shell(&OMap::new()).s(s).kid(el("tbody").kid(el("tr").s(st! {"width" => "100%"}).kid(el("td").kids(children).n()).n()).n()).n()
}

fn parse_margin(v: &SV) -> OMap {
    match v {
        SV::N(_) => st! {"marginTop" => v.clone(), "marginBottom" => v.clone(), "marginLeft" => v.clone(), "marginRight" => v.clone()},
        SV::S(s) => {
            let p: Vec<String> = super::js::trim(s).split(super::js::is_js_space).filter(|x| !x.is_empty()).map(str::to_string).collect();
            let g = |i: usize| SV::S(p[i].clone());
            match p.len() {
                1 => st! {"marginTop" => g(0), "marginBottom" => g(0), "marginLeft" => g(0), "marginRight" => g(0)},
                2 => st! {"marginTop" => g(0), "marginRight" => g(1), "marginBottom" => g(0), "marginLeft" => g(1)},
                3 => st! {"marginTop" => g(0), "marginRight" => g(1), "marginBottom" => g(2), "marginLeft" => g(1)},
                4 => st! {"marginTop" => g(0), "marginRight" => g(1), "marginBottom" => g(2), "marginLeft" => g(3)},
                _ => st! {"marginTop" => SV::U, "marginBottom" => SV::U, "marginLeft" => SV::U, "marginRight" => SV::U},
            }
        }
        _ => st! {"marginTop" => SV::U, "marginBottom" => SV::U, "marginLeft" => SV::U, "marginRight" => SV::U},
    }
}

/// `<Text {props} style>`: a `<p>` with 14px/24px and the margins written out.
pub fn text_p(props: OMap, style: Option<Style>, children: Vec<Node>) -> Node {
    let s = style.clone().unwrap_or_default();
    let mut defaults = OMap::new();
    if matches!(s.get("marginTop"), SV::U) {
        defaults.put("marginTop", "16px");
    }
    if matches!(s.get("marginBottom"), SV::U) {
        defaults.put("marginBottom", "16px");
    }
    let merged = defaults.spread(&s);
    let mut margins = st! {"marginTop" => SV::U, "marginRight" => SV::U, "marginBottom" => SV::U, "marginLeft" => SV::U};
    for (k, v) in &merged.0 {
        match k.as_str() {
            "margin" => margins = parse_margin(v),
            "marginTop" | "marginRight" | "marginBottom" | "marginLeft" => margins.put(k, v.clone()),
            _ => {}
        }
    }
    let fin = st! {"fontSize" => "14px", "lineHeight" => "24px"}.spread(&s).spread(&margins);
    el("p").props(&props).s(fin).kids(children).n()
}

/// `<Text style>{children}</Text>`, the common case.
pub fn text(style: Style, children: Vec<Node>) -> Node {
    text_p(OMap::new(), Some(style), children)
}

/// `<Link href style>`.
pub fn link(props: OMap, style: Option<Style>, children: Vec<Node>) -> Node {
    let s = st! {"color" => "#067df7", "textDecorationLine" => "none"}.spread(&style.unwrap_or_default());
    let target = match props.get("target") {
        SV::U => SV::S("_blank".into()),
        v => v.clone(),
    };
    let mut p = props.clone();
    p.0.retain(|(k, _)| k != "target");
    el("a").props(&p).s(s).a("target", target).kids(children).n()
}

/// `<Img {props} alt src width height style>`.
pub fn img(props: OMap, alt: SV, src: SV, width: SV, height: SV, style: Option<Style>) -> Node {
    let s = st! {"display" => "block", "outline" => "none", "border" => "none", "textDecoration" => "none"}.spread(&style.unwrap_or_default());
    el("img").props(&props).a("alt", alt).a("height", height).a("src", src).s(s).a("width", width).n()
}

fn convert_to_px(v: &SV) -> f64 {
    match v {
        SV::N(n) => *n,
        SV::S(s) if s.is_empty() => 0.0,
        SV::S(s) => {
            let unit = ["px", "rem", "em", "%"].iter().find(|u| s.ends_with(*u));
            let Some(unit) = unit else { return 0.0 };
            let numpart = &s[..s.len() - unit.len()];
            if numpart.is_empty() || !numpart.chars().all(|c| c.is_ascii_digit() || c == '.') {
                return 0.0;
            }
            // `[\d.]+` then parseFloat.
            let f = parse_float(numpart);
            match *unit {
                "px" => f,
                "em" | "rem" => f * 16.0,
                "%" => f / 100.0 * 600.0,
                _ => f,
            }
        }
        _ => 0.0,
    }
}

fn parse_float(s: &str) -> f64 {
    // The longest prefix that is a number ("1.2.3" → 1.2).
    let mut end = 0;
    let mut dot = false;
    for (i, c) in s.char_indices() {
        if c == '.' {
            if dot {
                break;
            }
            dot = true;
        }
        end = i + 1;
    }
    s[..end].parse().unwrap_or(f64::NAN)
}

fn sv_truthy(v: &SV) -> bool {
    match v {
        SV::U => false,
        SV::S(s) => !s.is_empty(),
        SV::N(n) => *n != 0.0 && !n.is_nan(),
        SV::B(b) => *b,
    }
}

fn parse_padding(style: &Style) -> [SV; 4] {
    let (mut t, mut r, mut b, mut l) = (SV::U, SV::U, SV::U, SV::U);
    for (k, v) in &style.0 {
        match k.as_str() {
            "padding" => match v {
                SV::N(_) => {
                    t = v.clone();
                    b = v.clone();
                    l = v.clone();
                    r = v.clone();
                }
                SV::S(s) => {
                    let p: Vec<SV> = super::js::trim(s).split(super::js::is_js_space).filter(|x| !x.is_empty()).map(|x| SV::S(x.into())).collect();
                    (t, r, b, l) = match p.len() {
                        1 => (p[0].clone(), p[0].clone(), p[0].clone(), p[0].clone()),
                        2 => (p[0].clone(), p[1].clone(), p[0].clone(), p[1].clone()),
                        3 => (p[0].clone(), p[1].clone(), p[2].clone(), p[1].clone()),
                        4 => (p[0].clone(), p[1].clone(), p[2].clone(), p[3].clone()),
                        _ => (SV::U, SV::U, SV::U, SV::U),
                    };
                }
                _ => (t, r, b, l) = (SV::U, SV::U, SV::U, SV::U),
            },
            "paddingTop" => t = v.clone(),
            "paddingRight" => r = v.clone(),
            "paddingBottom" => b = v.clone(),
            "paddingLeft" => l = v.clone(),
            _ => {}
        }
    }
    let px = |v: &SV| if sv_truthy(v) { SV::N(convert_to_px(v)) } else { SV::U };
    [px(&t), px(&r), px(&b), px(&l)]
}

fn font_width(expected: f64) -> (f64, usize) {
    if expected == 0.0 {
        return (0.0, 0);
    }
    let mut count = 0usize;
    let req = |c: usize| if c > 0 { expected / c as f64 / 2.0 } else { f64::INFINITY };
    while req(count) > 5.0 {
        count += 1;
    }
    (req(count), count)
}

fn n0(v: &SV) -> f64 {
    match v {
        SV::N(n) => *n,
        _ => 0.0,
    }
}

/// `<Button href style>`.
pub fn button(href: &str, style: Style, children: Vec<Node>) -> Node {
    let [pt, pr, pb, pl] = parse_padding(&style);
    let raise = (n0(&pt) + n0(&pb)) * 3.0 / 4.0;
    let (plw, plc) = font_width(n0(&pl));
    let (prw, prc) = font_width(n0(&pr));
    let s = st! {"lineHeight" => "100%", "textDecoration" => "none", "display" => "inline-block", "maxWidth" => "100%", "msoPaddingAlt" => "0px"}
        .spread(&style)
        .set("paddingTop", pt)
        .set("paddingRight", pr)
        .set("paddingBottom", pb.clone())
        .set("paddingLeft", pl);
    let left = format!("<!--[if mso]><i style=\"mso-font-width:{}%;mso-text-raise:{}\" hidden>{}</i><![endif]-->", num(plw * 100.0), num(raise), "&#8202;".repeat(plc));
    let right = format!("<!--[if mso]><i style=\"mso-font-width:{}%\" hidden>{}&#8203;</i><![endif]-->", num(prw * 100.0), "&#8202;".repeat(prc));
    let raise_b = match pb {
        SV::N(n) => SV::N(n * 3.0 / 4.0),
        _ => SV::U,
    };
    el("a")
        .a("href", href)
        .s(s)
        .a("target", "_blank")
        .kids(vec![
            el("span").inner(left).n(),
            el("span").s(st! {"maxWidth" => "100%", "display" => "inline-block", "lineHeight" => "120%", "msoPaddingAlt" => "0px", "msoTextRaise" => raise_b}).kids(children).n(),
            el("span").inner(right).n(),
        ])
        .n()
}

/// `<Hr style>`.
pub fn hr(style: Style) -> Node {
    el("hr").s(st! {"width" => "100%", "border" => "none", "borderTop" => "1px solid #eaeaea"}.spread(&style)).n()
}

/// `<Preview>{text}</Preview>`: the hidden inbox line, cut to 150 UTF-16 units and padded.
pub fn preview(text: &str) -> Node {
    let cut = uslice(text, 0, 150);
    let len = ulen(&cut);
    let pad = if len >= 150 { Node::None } else { el("div").text("\u{A0}\u{200C}\u{200B}\u{200D}\u{200E}\u{200F}\u{FEFF}".repeat(150 - len)).n() };
    el("div")
        .s(st! {"display" => "none", "overflow" => "hidden", "lineHeight" => "1px", "opacity" => 0, "maxHeight" => 0, "maxWidth" => 0})
        .a("data-skip-in-text", true)
        .kids(vec![t(cut), pad])
        .n()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_margins_like_react_email() {
        let h = to_html(&text(st! {"margin" => "0 0 12px", "fontSize" => "11px"}, vec![t("A & B")]));
        assert_eq!(h, "<p style=\"font-size:11px;line-height:24px;margin:0 0 12px;margin-top:0;margin-right:0;margin-bottom:12px;margin-left:0\">A &amp; B</p>");
        let h = to_html(&text(st! {"margin" => 0}, vec![t("a"), t("b")]));
        assert_eq!(h, "<p style=\"font-size:14px;line-height:24px;margin:0;margin-top:0;margin-bottom:0;margin-left:0;margin-right:0\">a<!-- -->b</p>");
    }

    #[test]
    fn button_like_react_email() {
        let h = to_html(&button("https://x", st! {"padding" => "13px 28px"}, vec![t("Go")]));
        assert!(h.contains("mso-font-width:466.6666666666667%;mso-text-raise:19.5"), "{h}");
        assert!(h.contains("padding:13px 28px;padding-top:13px;padding-right:28px;padding-bottom:13px;padding-left:28px"), "{h}");
        assert!(h.contains("mso-text-raise:9.75px"), "{h}");
    }
}
