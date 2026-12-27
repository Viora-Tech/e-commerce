//! Port of lib/shopify-json/markdown.ts (productMarkdown) and core marketing/email-design.ts
//! htmlToPlainText + decodeEntities.
use super::load::{Loaded, Variant};
use crate::products::{numeric_id, rupees, NumId};
use regex::{Captures, Regex};
use std::sync::LazyLock;

/// JS `\s` (Unicode White_Space plus U+FEFF).
const WS: &str = r"[\s\u{feff}]";

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

static RE_CELL_WS: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!("{WS}+")).unwrap());

/// A value that cannot break a Markdown table row or heading.
fn cell(text: &str) -> String {
    let t = text.replace('|', "/");
    js_trim(&RE_CELL_WS.replace_all(&t, " ")).to_string()
}

fn money(paise: i64) -> String {
    format!("₹{}", rupees(paise))
}

fn num_id(n: &NumId) -> String {
    match n {
        NumId::N(n) => n.to_string(),
        NumId::S(s) => s.clone(),
    }
}

fn stock(v: &Variant) -> &'static str {
    if v.available {
        if v.preorder && v.inventory_quantity <= 0 {
            "Pre-order"
        } else {
            "In stock"
        }
    } else {
        "Sold out"
    }
}

static RE_ENTITY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)&(#x[0-9a-f]+|#[0-9]+|[a-z0-9]+);").unwrap());

pub fn decode_entities(s: &str) -> String {
    RE_ENTITY
        .replace_all(s, |c: &Captures| {
            let whole = c.get(0).unwrap().as_str();
            let lower = c[1].to_ascii_lowercase();
            // String.fromCodePoint throws past U+10FFFF (Next answers 500); a lone surrogate
            // has no UTF-8 form. Both keep the entity as written here.
            let from = |n: Option<u32>| n.and_then(char::from_u32).map(|ch| ch.to_string());
            if let Some(hex) = lower.strip_prefix("#x") {
                return from(u32::from_str_radix(hex, 16).ok()).unwrap_or_else(|| whole.to_string());
            }
            if lower.starts_with('#') && lower != "#39" {
                return from(lower[1..].parse::<u32>().ok()).unwrap_or_else(|| whole.to_string());
            }
            match lower.as_str() {
                "amp" => "&",
                "lt" => "<",
                "gt" => ">",
                "quot" => "\"",
                "apos" | "#39" => "'",
                "nbsp" => "\u{a0}",
                _ => whole,
            }
            .to_string()
        })
        .into_owned()
}

macro_rules! re {
    ($name:ident, $pat:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pat).unwrap());
    };
}
re!(RE_COMMENT, r"<!--[\s\S]*?-->");
re!(RE_HEAD, r"(?i)<head\b[\s\S]*?</head>");
re!(RE_STYLE, r"(?i)<style\b[\s\S]*?</style>");
re!(RE_SCRIPT, r"(?i)<script\b[\s\S]*?</script>");
re!(RE_TITLE, r"(?i)<title\b[\s\S]*?</title>");
re!(RE_HIDDEN_DIV, r"(?i)<div\b[^>]*display\s*:\s*none[^>]*>[\s\S]*?</div>");
re!(RE_IMG, r"(?i)<img\b[^>]*>");
re!(RE_ALT, r#"(?i)\balt\s*=\s*"([^"]*)""#);
re!(RE_LINK, r#"(?i)<a\b[^>]*\bhref\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)</a>"#);
re!(RE_TAG, r"<[^>]+>");
re!(RE_WEB, r"(?i)^(https?:|mailto:)");
re!(RE_BR, r"(?i)<br\s*/?>");
re!(RE_HR, r"(?i)<hr\b[^>]*>");
re!(RE_LI, r"(?i)<li\b[^>]*>");
re!(RE_CLOSE, r"(?i)</(p|div|tr|table|h[1-6]|li|ul|ol|section)>");
re!(RE_TD, r"(?i)</td>");
re!(RE_SPACES, "[\u{a0}\u{200b}\u{200c}\u{2007}\u{feff}\u{34f}]");
re!(RE_TABS, r"[ \t]+");
re!(RE_BLANKS, r"\n{3,}");

/// The style/script/title removal uses a backreference in JS (`<(style|script|title)\b…</\1>`);
/// one leftmost-first pass over the three is the same as JS's single regex.
fn strip_blocks(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut at = 0;
    loop {
        let next = [&*RE_STYLE, &*RE_SCRIPT, &*RE_TITLE]
            .iter()
            .filter_map(|r| r.find_at(s, at))
            .min_by_key(|m| m.start());
        match next {
            Some(m) => {
                out.push_str(&s[at..m.start()]);
                at = m.end();
            }
            None => {
                out.push_str(&s[at..]);
                return out;
            }
        }
    }
}

pub fn html_to_plain_text(html: &str) -> String {
    let t = RE_COMMENT.replace_all(html, "");
    let t = RE_HEAD.replace_all(&t, "");
    let t = strip_blocks(&t);
    let t = RE_HIDDEN_DIV.replace_all(&t, "");
    let t = RE_IMG.replace_all(&t, |c: &Captures| {
        let alt = RE_ALT.captures(&c[0]).map(|a| a[1].to_string()).unwrap_or_default();
        if alt.is_empty() {
            String::new()
        } else {
            format!(" {alt} ")
        }
    });
    let t = RE_LINK.replace_all(&t, |c: &Captures| {
        let label_raw = RE_TAG.replace_all(&c[2], " ");
        let label = js_trim(&RE_CELL_WS.replace_all(&label_raw, " ")).to_string();
        let url = decode_entities(&c[1]);
        if !RE_WEB.is_match(&url) {
            return label;
        }
        if label.is_empty() || decode_entities(&label) == url {
            return url;
        }
        format!("{label} ({url})")
    });
    let t = RE_BR.replace_all(&t, "\n");
    let t = RE_HR.replace_all(&t, "\n---\n");
    let t = RE_LI.replace_all(&t, "\n- ");
    let t = RE_CLOSE.replace_all(&t, "\n");
    let t = RE_TD.replace_all(&t, " ");
    let t = RE_TAG.replace_all(&t, "");
    let d = decode_entities(&t);
    let d = RE_SPACES.replace_all(&d, " ");
    let joined = d
        .split('\n')
        .map(|l| js_trim(&RE_TABS.replace_all(l, " ")).to_string())
        .collect::<Vec<_>>()
        .join("\n");
    js_trim(&RE_BLANKS.replace_all(&joined, "\n\n")).to_string()
}

pub fn product_markdown(l: &Loaded, origin: &str) -> String {
    let p = &l.p;
    let url = format!("{origin}/products/{}", p.handle);
    let prices: Vec<i64> = l.variants.iter().map(|v| v.price).collect();
    let price = match (prices.iter().min(), prices.iter().max()) {
        (Some(lo), Some(hi)) if lo == hi => Some(money(*lo)),
        (Some(lo), Some(hi)) => Some(format!("{} to {}", money(*lo), money(*hi))),
        _ => None,
    };
    let one = if l.variants.len() == 1 { l.variants.first() } else { None };
    let mrp = one.and_then(|v| v.compare_at.filter(|c| *c != 0 && *c > v.price));
    let mut lines: Vec<String> = vec![format!("# {}", cell(&p.title)), String::new(), url.clone(), String::new()];
    if !p.vendor.is_empty() {
        lines.push(format!("- Brand: {}", cell(&p.vendor)));
    }
    if !p.kind.is_empty() {
        lines.push(format!("- Type: {}", cell(&p.kind)));
    }
    if let Some(pr) = price {
        lines.push(format!("- Price: {pr}"));
    }
    if let Some(m) = mrp {
        lines.push(format!("- MRP: {}", money(m)));
    }
    let any = l.variants.iter().any(|v| v.available);
    lines.push(format!("- Availability: {}", if any { "In stock" } else { "Sold out" }));
    for o in p.options.iter().filter(|o| o.values.len() > 1) {
        let vals: Vec<String> = o.values.iter().map(|v| cell(v)).collect();
        lines.push(format!("- {}: {}", cell(&o.name), vals.join(", ")));
    }
    lines.push(String::new());
    if l.variants.len() > 1 {
        lines.push("## Variants".into());
        lines.push(String::new());
        lines.push("| Variant | Price | Availability | SKU | Add to cart link |".into());
        lines.push("| --- | --- | --- | --- | --- |".into());
        for v in &l.variants {
            lines.push(format!(
                "| {} | {} | {} | {} | {}?variant={} |",
                cell(&v.title),
                money(v.price),
                stock(v),
                cell(v.sku.as_deref().unwrap_or("")),
                url,
                num_id(&numeric_id(&v.id))
            ));
        }
        lines.push(String::new());
    }
    let description = js_trim(&html_to_plain_text(&p.description_html)).to_string();
    if !description.is_empty() {
        lines.push("## Description".into());
        lines.push(String::new());
        lines.push(description);
        lines.push(String::new());
    }
    lines.push("## Store policies".into());
    lines.push(String::new());
    lines.push(format!("- [Shipping policy]({origin}/policies/shipping-policy)"));
    lines.push(format!("- [Refund policy]({origin}/policies/refund-policy)"));
    lines.push(String::new());
    lines.join("\n")
}
