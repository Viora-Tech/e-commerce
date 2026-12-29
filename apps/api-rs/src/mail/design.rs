//! A merchant's saved design for one email (packages/notifications/src/design): read it like
//! `parseEmailDesign`, lay it over the message's own blocks like `resolveDesign`, fill
//! `{{variables}}` like `fillVariables`, draw it like `DesignedEmail` / `FreeBlockView`.
use super::compose::compose;
use super::html::{img, link, section, st, t, text, text_p, Node, OMap, SV};
use super::js::{is_js_space, j, trim, uslice, ulen, J};
use super::view::{self, theme, Shell};
use serde_json::{json, Map, Value};

const L_BLOCKS: usize = 60;
const L_TEXT: usize = 2000;
const L_LABEL: usize = 120;
const L_SUBJECT: usize = 200;
const L_URL: usize = 2000;
const L_ID: usize = 40;
const L_BYTES: usize = 64_000;

/// One design block after reading, as the parser's object (`type` plus its fields).
#[derive(Clone, Debug)]
pub struct Block(pub Map<String, Value>);

impl Block {
    fn ty(&self) -> &str {
        self.0.get("type").and_then(Value::as_str).unwrap_or("")
    }
    fn s(&self, k: &str) -> Option<&str> {
        self.0.get(k).and_then(Value::as_str)
    }
    fn b(&self, k: &str) -> bool {
        self.0.get(k).and_then(Value::as_bool).unwrap_or(false)
    }
}

#[derive(Clone, Debug)]
pub enum Resolved {
    Free(Block),
    Intro(Block),
    Slot(String, Value),
}

pub struct Design {
    pub subject: Option<String>,
    pub blocks: Vec<Resolved>,
}

fn is_control(c: char) -> bool {
    matches!(c as u32, 0..=8 | 0x0b | 0x0c | 0x0e..=0x1f | 0x7f)
}

/// `str(v, max)`: control characters out, cut to `max` UTF-16 units.
fn str_of(v: Option<&Value>, max: usize) -> Option<String> {
    let s = v?.as_str()?;
    let clean: String = s.chars().filter(|c| !is_control(*c)).collect();
    Some(if ulen(&clean) > max { uslice(&clean, 0, max) } else { clean })
}

fn no_bad(c: char) -> bool {
    !is_js_space(c) && !matches!(c, '"' | '\'' | '<' | '>')
}

/// `^(https?:\/\/[^\s"'<>]+|mailto:[^\s"'<>]+)$`i.
fn link_shape(u: &str) -> bool {
    let low = u.to_ascii_lowercase();
    let rest = if low.starts_with("https://") {
        &u[8..]
    } else if low.starts_with("http://") {
        &u[7..]
    } else if low.starts_with("mailto:") {
        &u[7..]
    } else {
        return false;
    };
    !rest.is_empty() && rest.chars().all(no_bad)
}

pub fn is_safe_link(url: &str) -> bool {
    link_shape(&fill_for_check(trim(url)))
}

pub fn is_safe_image(src: &str) -> bool {
    if src.len() >= 8 && src[..8].eq_ignore_ascii_case("https://") && src.len() > 8 && src[8..].chars().all(no_bad) {
        return true;
    }
    let mut ch = src.chars();
    ch.next() == Some('/') && ch.next().is_some_and(|c| c.is_ascii_alphanumeric()) && ch.all(no_bad)
}

/// Every `{{ name }}` match in order: (start byte, end byte, name).
fn vars(text: &str) -> Vec<(usize, usize, &str)> {
    let b = text.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i + 1 < b.len() {
        if b[i] == b'{' && b[i + 1] == b'{' {
            let mut k = i + 2;
            let skip = |k: &mut usize| {
                while *k < text.len() {
                    let c = text[*k..].chars().next().unwrap();
                    if is_js_space(c) {
                        *k += c.len_utf8();
                    } else {
                        break;
                    }
                }
            };
            skip(&mut k);
            let ns = k;
            while k < b.len() && (b[k].is_ascii_lowercase() || b[k] == b'_') {
                k += 1;
            }
            let ne = k;
            if ne > ns {
                skip(&mut k);
                if k + 1 < b.len() + 1 && b.get(k) == Some(&b'}') && b.get(k + 1) == Some(&b'}') {
                    out.push((i, k + 2, &text[ns..ne]));
                    i = k + 2;
                    continue;
                }
            }
        }
        i += 1;
    }
    out
}

fn replace_vars(text: &str, f: impl Fn(&str) -> String) -> String {
    let mut o = String::with_capacity(text.len());
    let mut last = 0;
    for (s, e, name) in vars(text) {
        o.push_str(&text[last..s]);
        o.push_str(&f(name));
        last = e;
    }
    o.push_str(&text[last..]);
    o
}

pub fn fill_for_check(text: &str) -> String {
    replace_vars(text, |n| if n.ends_with("_url") { "https://example.com".into() } else { "x".into() })
}

fn opt_t(v: J) -> Option<String> {
    v.some().then(|| v.t())
}

fn variable(name: &str, d: J) -> Option<String> {
    let has_lines = d.k("lines").len() > 0;
    match name {
        "customer_name" => opt_t(d.k("customerName")),
        "store_name" => opt_t(d.k("storeName")),
        "shop_url" => opt_t(d.k("brand").k("shopUrl")),
        "support_email" => opt_t(d.k("brand").k("supportEmail")),
        "support_phone" => opt_t(d.k("brand").k("supportPhone")),
        "order_number" => {
            if d.k("orderNumber").some() {
                Some(d.k("orderNumber").t())
            } else if d.k("draftNumber").some() {
                Some(format!("D{}", d.k("draftNumber").t()))
            } else {
                None
            }
        }
        "order_total" => has_lines.then(|| opt_t(d.k("totalLabel"))).flatten(),
        "payment_method" => has_lines.then(|| d.k("paymentMethodLabel").st().map(str::to_string)).flatten(),
        "order_url" => opt_t(d.k("orderUrl")),
        "order_date" => opt_t(d.k("placedLabel")),
        "tracking_url" => opt_t(d.k("trackingUrl")),
        "tracking_number" => opt_t(d.k("waybill")),
        "courier" => opt_t(d.k("courierLabel")),
        "delivered_on" => opt_t(d.k("deliveredLabel")),
        "return_number" => opt_t(d.k("returnInfo").k("label")),
        "coupon_value" => opt_t(d.k("welcome").k("valueLabel")),
        _ => None,
    }
}

/// `fillVariables(text, d)`.
pub fn fill_variables(text: &str, d: J) -> String {
    replace_vars(text, |n| variable(n, d).unwrap_or_default())
}

fn slot_key(s: &str) -> bool {
    let Some((a, n)) = s.split_once('#') else { return false };
    (2..=20).contains(&a.len()) && a.bytes().all(|c| c.is_ascii_lowercase()) && (1..=2).contains(&n.len()) && n.bytes().all(|c| c.is_ascii_digit())
}

fn parse_block(b: &Value) -> Option<Block> {
    let o = b.as_object()?;
    let id = str_of(o.get("id"), L_ID).filter(|s| !s.is_empty())?;
    let text = |k: &str, max: usize| str_of(o.get(k), max).unwrap_or_default();
    let mut m = Map::new();
    m.insert("id".into(), json!(id));
    let ty = o.get("type").and_then(Value::as_str).unwrap_or("");
    m.insert("type".into(), json!(ty));
    let mut put = |k: &str, v: Value| {
        m.insert(k.into(), v);
    };
    match ty {
        "intro" => {
            for (k, max) in [("eyebrow", L_LABEL), ("heading", L_LABEL), ("lead", L_TEXT)] {
                if let Some(v) = str_of(o.get(k), max) {
                    put(k, json!(v));
                }
            }
        }
        "slot" => {
            let slot = str_of(o.get("slot"), 30).filter(|s| !s.is_empty() && slot_key(s))?;
            put("slot", json!(slot));
        }
        "logo" => put("menu", json!(o.get("menu") != Some(&Value::Bool(false)))),
        "heading" => {
            put("text", json!(text("text", L_LABEL)));
            put("size", json!(if o.get("size").and_then(Value::as_str) == Some("small") { "small" } else { "large" }));
        }
        "text" => {
            put("text", json!(text("text", L_TEXT)));
            put("align", json!(if o.get("align").and_then(Value::as_str) == Some("left") { "left" } else { "center" }));
            put("muted", json!(o.get("muted") == Some(&Value::Bool(true))));
        }
        "image" => {
            let src = text("src", L_URL);
            if !is_safe_image(&src) {
                return None;
            }
            let href = str_of(o.get("href"), L_URL).filter(|h| !h.is_empty() && is_safe_link(h));
            let width = o.get("width").and_then(Value::as_f64).filter(|w| w.is_finite()).unwrap_or(100.0);
            put("src", json!(src));
            put("alt", json!(text("alt", L_LABEL)));
            if let Some(h) = href {
                put("href", json!(h));
            }
            put("width", json!((width + 0.5).floor().clamp(20.0, 100.0)));
        }
        "button" => {
            let url = text("url", L_URL);
            let label = text("label", L_LABEL);
            if label.is_empty() || !is_safe_link(&url) {
                return None;
            }
            put("label", json!(label));
            put("url", json!(url));
        }
        "divider" => put("label", json!(text("label", L_LABEL))),
        "spacer" => {
            let s = o.get("size").and_then(Value::as_str);
            put("size", json!(match s {
                Some("small") => "small",
                Some("large") => "large",
                _ => "medium",
            }));
        }
        "social" | "help" => {}
        "footer" => put("social", json!(o.get("social") != Some(&Value::Bool(false)))),
        _ => return None,
    }
    Some(Block(m))
}

pub struct Parsed {
    pub subject: Option<String>,
    pub blocks: Vec<Block>,
    pub removed: Vec<String>,
}

/// `parseEmailDesign(raw)`.
pub fn parse(raw: &Value) -> Option<Parsed> {
    let o = raw.as_object()?;
    if o.get("version").and_then(Value::as_f64) != Some(1.0) {
        return None;
    }
    let list = o.get("blocks")?.as_array()?;
    if ulen(&serde_json::to_string(raw).ok()?) > L_BYTES {
        return None;
    }
    let mut ids: Vec<String> = vec![];
    let mut blocks: Vec<Block> = vec![];
    for b in list.iter().take(L_BLOCKS) {
        let Some(block) = parse_block(b) else { continue };
        let id = block.s("id").unwrap_or("").to_string();
        if ids.contains(&id) {
            continue;
        }
        ids.push(id);
        blocks.push(block);
    }
    let first_intro = blocks.iter().position(|b| b.ty() == "intro");
    let blocks: Vec<Block> = blocks.into_iter().enumerate().filter(|(i, b)| b.ty() != "intro" || Some(*i) == first_intro).map(|(_, b)| b).collect();
    let removed = o
        .get("removed")
        .and_then(Value::as_array)
        .map(|r| r.iter().filter_map(Value::as_str).filter(|k| slot_key(k)).take(L_BLOCKS).map(str::to_string).collect())
        .unwrap_or_default();
    let subject = str_of(o.get("subject"), L_SUBJECT).map(|s| trim(&s).to_string()).filter(|s| !s.is_empty());
    Some(Parsed { subject, blocks, removed })
}

fn slot_locked(key: &str) -> bool {
    let kind = key.split('#').next().unwrap_or(key);
    !matches!(kind, "text" | "divider")
}

/// `keyBlocks`.
pub fn key_blocks(blocks: &[Value]) -> Vec<(String, Value)> {
    let mut seen: Vec<(String, usize)> = vec![];
    blocks
        .iter()
        .map(|b| {
            let kind = j(b).k("kind").t();
            let n = match seen.iter_mut().find(|(k, _)| *k == kind) {
                Some(e) => {
                    e.1 += 1;
                    e.1 - 1
                }
                None => {
                    seen.push((kind.clone(), 1));
                    0
                }
            };
            (format!("{kind}#{n}"), b.clone())
        })
        .collect()
}

/// `resolveDesign(design, composed)`.
pub fn resolve(design: &Parsed, composed: &[Value]) -> Vec<Resolved> {
    let keyed = key_blocks(composed);
    let mut used: Vec<String> = vec![];
    let mut out: Vec<Resolved> = vec![];
    for b in &design.blocks {
        match b.ty() {
            "slot" => {
                let slot = b.s("slot").unwrap_or("");
                if let Some((_, block)) = keyed.iter().find(|(k, _)| k == slot) {
                    if !used.iter().any(|u| u == slot) {
                        used.push(slot.to_string());
                        out.push(Resolved::Slot(slot.to_string(), block.clone()));
                    }
                }
            }
            "intro" => {
                if !out.iter().any(|r| matches!(r, Resolved::Intro(_))) {
                    out.push(Resolved::Intro(b.clone()));
                }
            }
            _ => out.push(Resolved::Free(b.clone())),
        }
    }
    if !out.iter().any(|r| matches!(r, Resolved::Intro(_))) {
        let at = out.iter().position(|r| !matches!(r, Resolved::Free(b) if b.ty() == "logo")).unwrap_or(out.len());
        let mut m = Map::new();
        m.insert("id".into(), json!("intro"));
        m.insert("type".into(), json!("intro"));
        out.insert(at, Resolved::Intro(Block(m)));
    }
    for (i, (key, block)) in keyed.iter().enumerate() {
        if used.contains(key) {
            continue;
        }
        if !slot_locked(key) && design.removed.contains(key) {
            continue;
        }
        let pos_of = |out: &Vec<Resolved>, k: &str| out.iter().position(|r| matches!(r, Resolved::Slot(sk, _) if sk == k));
        let entry = Resolved::Slot(key.clone(), block.clone());
        let mut placed = false;
        for jx in (0..i).rev() {
            if let Some(p) = pos_of(&out, &keyed[jx].0) {
                out.insert(p + 1, entry.clone());
                placed = true;
                break;
            }
        }
        if !placed {
            for jx in i + 1..keyed.len() {
                if let Some(p) = pos_of(&out, &keyed[jx].0) {
                    out.insert(p, entry.clone());
                    placed = true;
                    break;
                }
            }
        }
        if !placed {
            let intro = out.iter().position(|r| matches!(r, Resolved::Intro(_))).map(|x| x as isize).unwrap_or(-1);
            out.insert((intro + 1) as usize, entry);
        }
        used.push(key.clone());
    }
    out
}

/// `designFor(template, d)`: None for the built-in email.
pub fn design_for(id: &str, dv: &Value) -> Option<Design> {
    let d = j(dv);
    let raw = d.k("design");
    if raw.nullish() || !super::designable(id) || d.k("report").some() {
        return None;
    }
    compose(id, dv, None)?;
    let parsed = parse(raw.v()?)?;
    let blocks = composed_blocks(id, dv);
    Some(Design { subject: parsed.subject.clone(), blocks: resolve(&parsed, &blocks) })
}

/// `composedBlocks(template, d)`: the composer's blocks plus the links an app adds.
pub fn composed_blocks(id: &str, dv: &Value) -> Vec<Value> {
    let d = j(dv);
    let action = super::primary_action(id, d);
    let Some(composed) = compose(id, dv, action.as_ref()) else { return vec![] };
    let mut blocks = composed.blocks;
    let extra: Vec<Value> = d.k("links").arr().iter().filter(|l| Some(j(l).k("url").t()) != action.as_ref().map(|a| a.url.clone())).cloned().collect();
    if !extra.is_empty() {
        blocks.push(json!({"kind": "links", "items": extra}));
    }
    blocks
}

/// `defaultEmailDesign(template)` over this sample: exactly the built-in email as blocks.
pub fn default_design(id: &str, sample: &Value) -> Value {
    let internal = super::internal(id);
    let mut blocks = vec![json!({"id": "logo", "type": "logo", "menu": !internal}), json!({"id": "intro", "type": "intro"})];
    for (key, _) in key_blocks(&composed_blocks(id, sample)) {
        blocks.push(json!({"id": key, "type": "slot", "slot": key}));
    }
    if !internal {
        blocks.push(json!({"id": "help", "type": "help"}));
    }
    blocks.push(json!({"id": "footer", "type": "footer", "social": !internal}));
    json!({"version": 1, "blocks": blocks, "removed": []})
}

/// `introOverride`: (heading, lead).
pub fn intro_override(blocks: &[Resolved], d: J) -> (Option<String>, Option<String>) {
    let Some(Resolved::Intro(b)) = blocks.iter().find(|r| matches!(r, Resolved::Intro(_))) else { return (None, None) };
    let own = |v: Option<&str>| v.filter(|s| !s.is_empty()).map(|s| trim(&fill_variables(s, d)).to_string()).filter(|s| !s.is_empty());
    (own(b.s("heading")), own(b.s("lead")))
}

/// `designTextLines`.
pub fn design_text_lines(blocks: &[Resolved], d: J) -> Vec<String> {
    let mut lines = vec![];
    let mut push = |l: Vec<String>| {
        let kept: Vec<String> = l.iter().map(|x| trim(x).to_string()).filter(|x| !x.is_empty()).collect();
        if !kept.is_empty() {
            lines.push(String::new());
            lines.extend(kept);
        }
    };
    for r in blocks {
        let Resolved::Free(b) = r else { continue };
        match b.ty() {
            "heading" | "text" => push(vec![fill_variables(b.s("text").unwrap_or(""), d)]),
            "button" => {
                let url = trim(&fill_variables(b.s("url").unwrap_or(""), d)).to_string();
                if !url.is_empty() {
                    push(vec![format!("{}: {url}", fill_variables(b.s("label").unwrap_or(""), d))]);
                }
            }
            "image" => {
                if let Some(h) = b.s("href").filter(|h| !h.is_empty()) {
                    let url = trim(&fill_variables(h, d)).to_string();
                    if !url.is_empty() {
                        let alt = b.s("alt").unwrap_or("");
                        push(vec![if alt.is_empty() { url } else { format!("{}: {url}", fill_variables(alt, d)) }]);
                    }
                }
            }
            _ => {}
        }
    }
    lines
}

fn filled_link(url: Option<&str>, d: J) -> Option<String> {
    let u = url.filter(|u| !u.is_empty())?;
    let u = trim(&fill_variables(u, d)).to_string();
    link_shape(&u).then_some(u)
}

fn image_src(src: &str, brand: J) -> Option<String> {
    if !is_safe_image(src) {
        return None;
    }
    if src.starts_with("https://") {
        return Some(src.to_string());
    }
    brand.k("shopUrl").st().map(|s| format!("{}{src}", s.strip_suffix('/').unwrap_or(s)))
}

/// `/\n{2,}/` split, trimmed, empties dropped.
fn paragraphs(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut nl = 0usize;
    let flush = |cur: &mut String, out: &mut Vec<String>| {
        let p = trim(cur).to_string();
        if !p.is_empty() {
            out.push(p);
        }
        cur.clear();
    };
    for c in s.chars() {
        if c == '\n' {
            nl += 1;
            continue;
        }
        if nl >= 2 {
            flush(&mut cur, &mut out);
        } else if nl == 1 {
            cur.push('\n');
        }
        nl = 0;
        cur.push(c);
    }
    if nl == 1 {
        cur.push('\n');
    }
    flush(&mut cur, &mut out);
    out
}

fn cls(c: &str) -> OMap {
    OMap::new().set("className", c)
}

fn free_block(b: &Block, d: J, shell: &Shell) -> Node {
    let brand = shell.brand;
    let pad_center = || st! {"padding" => "24px 48px 0", "textAlign" => "center"};
    match b.ty() {
        "logo" => view::header(shell.store_name, brand, b.b("menu")),
        "heading" => {
            let text_ = trim(&fill_variables(b.s("text").unwrap_or(""), d)).to_string();
            if text_.is_empty() {
                return Node::None;
            }
            let large = b.s("size") == Some("large");
            section(
                cls("k-pad"),
                Some(pad_center()),
                vec![text_p(
                    if large { cls("k-title") } else { OMap::new() },
                    Some(st! {"margin" => 0, "fontSize" => if large { "34px" } else { "22px" }, "lineHeight" => if large { "40px" } else { "28px" }, "fontWeight" => 400, "color" => theme::INK}),
                    vec![t(text_)],
                )],
            )
        }
        "text" => {
            let ps = paragraphs(&fill_variables(b.s("text").unwrap_or(""), d));
            if ps.is_empty() {
                return Node::None;
            }
            let align = b.s("align").unwrap_or("center");
            let kids = ps
                .into_iter()
                .map(|p| {
                    if b.b("muted") {
                        text(st! {"margin" => 0, "fontSize" => "13.5px", "lineHeight" => "20px", "fontStyle" => "italic", "color" => theme::MUTED, "textAlign" => align, "whiteSpace" => "pre-line"}, vec![t(p)])
                    } else {
                        view::body_text(vec![t(p)], align)
                    }
                })
                .collect();
            section(cls("k-pad"), Some(st! {"padding" => "24px 48px 0"}), kids)
        }
        "image" => {
            let Some(src) = image_src(b.s("src").unwrap_or(""), brand) else { return Node::None };
            let href = filled_link(b.s("href"), d);
            let w = b.0.get("width").and_then(Value::as_f64).unwrap_or(100.0);
            let pic = img(
                OMap::new(),
                fill_variables(b.s("alt").unwrap_or(""), d).into(),
                src.into(),
                SV::N((524.0 * w / 100.0 + 0.5).floor()),
                SV::U,
                Some(st! {"margin" => "0 auto", "maxWidth" => "100%", "height" => "auto", "display" => "block"}),
            );
            let inner = match href {
                Some(h) => link(OMap::new().set("href", h), None, vec![pic]),
                None => pic,
            };
            section(cls("k-pad"), Some(pad_center()), vec![inner])
        }
        "button" => {
            let href = filled_link(b.s("url"), d);
            let label = trim(&fill_variables(b.s("label").unwrap_or(""), d)).to_string();
            match href {
                Some(h) if !label.is_empty() => view::primary_button(&h, &label),
                _ => Node::None,
            }
        }
        "divider" => {
            let label = trim(&fill_variables(b.s("label").unwrap_or(""), d)).to_string();
            if !label.is_empty() {
                return view::divider_label(&label);
            }
            section(
                cls("k-pad"),
                Some(st! {"padding" => "28px 48px 0"}),
                vec![super::html::el("div").s(st! {"borderTop" => format!("1px solid {}", theme::BORDER), "fontSize" => "1px", "lineHeight" => "1px"}).text("\u{a0}").n()],
            )
        }
        "spacer" => {
            let h = match b.s("size") {
                Some("small") => "12px",
                Some("large") => "48px",
                _ => "28px",
            };
            section(OMap::new(), Some(st! {"height" => h, "lineHeight" => h, "fontSize" => "1px"}), vec![t("\u{a0}")])
        }
        "social" => section(cls("k-pad"), Some(pad_center()), vec![view::social_row(brand, &view::social_links(brand))]),
        "help" => view::help_box(brand),
        "footer" => view::footer(brand, shell.store_address, shell.footer_note, None, b.b("social")),
        _ => Node::None,
    }
}

/// `DesignedEmail`.
#[allow(clippy::too_many_arguments)]
pub fn designed_email(blocks: &[Resolved], d: J, shell: &Shell, accent: &str, eyebrow: &str, heading: &str, lead: &str, paras: &[String]) -> Option<String> {
    let own = |v: Option<&str>, fallback: &str| -> String {
        let filled = v.filter(|s| !s.is_empty()).map(|s| trim(&fill_variables(s, d)).to_string()).unwrap_or_default();
        if filled.is_empty() {
            fallback.to_string()
        } else {
            filled
        }
    };
    let kids = blocks
        .iter()
        .map(|r| match r {
            Resolved::Intro(b) => {
                let ps = paras.iter().map(|p| view::body_text(vec![t(p.clone())], "center")).collect();
                view::intro(&own(b.s("eyebrow"), eyebrow), &own(b.s("heading"), heading), Some(&own(b.s("lead"), lead)), accent, ps)
            }
            Resolved::Slot(_, block) => view::block_list(std::slice::from_ref(block), accent),
            Resolved::Free(b) => free_block(b, d, shell),
        })
        .collect();
    let bare = Shell { bare: true, ..*shell };
    Some(view::layout(&bare, kids))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn variables_and_links() {
        let d = json!({"storeName": "Waimers", "orderNumber": 12, "lines": []});
        assert_eq!(fill_variables("Hi {{ store_name }} #{{order_number}} {{nope}} {{Bad}}", j(&d)), "Hi Waimers #12  {{Bad}}");
        assert!(is_safe_link("{{order_url}}"));
        assert!(!is_safe_link("javascript:alert(1)"));
        assert!(is_safe_image("/media/a.png"));
        assert!(!is_safe_image("http://x"));
        assert_eq!(paragraphs("a\n\n\nb\nc\n"), vec!["a", "b\nc"]);
    }
}
