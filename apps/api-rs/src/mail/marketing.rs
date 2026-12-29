//! The block email composer (`renderMarketingEmail`, packages/core/src/marketing/email.ts) for a
//! campaign test send: the same HTML and plain text, string for string. Blocks come in already
//! parsed by `EmailBlocksSchema` (defaults filled, strings trimmed where the schema trims).
//! Click tracking, the open pixel and the unsubscribe link only exist on real sends, so they are
//! left out here (a test send has none of them). The cart block draws nothing without a cart.
use serde_json::Value;

pub const MERGE_TAGS: [&str; 11] = ["first_name", "name", "store_name", "shop_url", "discount_code", "checkout_url", "cart_total", "order_number", "product_title", "product_url", "product_price"];

/// `applyMergeTags`: `{tag}` for known tags (missing values empty); unknown braces stay.
pub fn apply_merge_tags(input: &str, merge: &[(&str, String)]) -> String {
    let re = regex_lite();
    re.replace_all(input, |c: &regex::Captures| {
        let tag = &c[1];
        if MERGE_TAGS.contains(&tag) {
            merge.iter().rev().find(|(k, _)| *k == tag).map(|(_, v)| v.clone()).unwrap_or_default()
        } else {
            c[0].to_string()
        }
    })
    .into_owned()
}

fn regex_lite() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"\{([a-z_]+)\}").expect("merge re"))
}

pub fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

/// `safeUrl`: only http(s) and mailto.
pub fn safe_url(url: &str) -> Option<String> {
    let t = super::js::trim(url);
    let l = t.to_ascii_lowercase();
    (l.starts_with("http://") || l.starts_with("https://") || l.starts_with("mailto:")).then(|| t.to_string())
}

/// `encodeURIComponent`.
fn encode_component(s: &str) -> String {
    const SET: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'!').remove(b'~').remove(b'*').remove(b'\'').remove(b'(').remove(b')');
    percent_encoding::utf8_percent_encode(s, SET).to_string()
}

pub struct Ctx<'a> {
    pub store_name: &'a str,
    pub store_address: Option<&'a str>,
    pub shop_url: &'a str,
    pub preview_text: &'a str,
    /// The merge values, `{ store_name, shop_url, ...input.merge }` order (later wins).
    pub merge: Vec<(&'static str, String)>,
}

const FONT: &str = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK: &str = "#1a1a1a";
const MUTED: &str = "#6b6b6b";
const LINE: &str = "#e6e6e6";
const DISCOUNT_HEADING: &str = "Your code";

fn s<'a>(b: &'a Value, k: &str) -> Option<&'a str> {
    b.get(k).and_then(Value::as_str)
}

fn paragraphs(text: &str) -> Vec<String> {
    let re = {
        static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
        RE.get_or_init(|| regex::Regex::new(r"\n{2,}").expect("re"))
    };
    re.split(text).map(super::js::trim).filter(|p| !p.is_empty()).map(|p| escape_html(p).replace('\n', "<br>")).collect()
}

fn row(inner: &str, padding: &str) -> String {
    format!("<tr><td style=\"padding:{padding}\">{inner}</td></tr>")
}

fn strip_one_slash(u: &str) -> &str {
    u.strip_suffix('/').unwrap_or(u)
}

fn block_html(b: &Value, c: &Ctx) -> String {
    let accent = INK;
    let merge = |x: &str| apply_merge_tags(x, &c.merge);
    let link = |url: &str| safe_url(&merge(url));
    let pad = "0 32px 24px";
    match s(b, "type").unwrap_or("") {
        "header" => {
            let logo = s(b, "logoUrl").filter(|l| !l.is_empty()).and_then(safe_url);
            let inner = match logo {
                Some(l) => format!("<img src=\"{}\" alt=\"{}\" height=\"40\" style=\"display:block;height:40px;width:auto;border:0\">", escape_html(&l), escape_html(c.store_name)),
                None => format!("<span style=\"font-size:20px;font-weight:700;letter-spacing:-0.01em;color:{INK}\">{}</span>", escape_html(c.store_name)),
            };
            let inner = match link(c.shop_url) {
                Some(h) => format!("<a href=\"{}\" style=\"text-decoration:none\">{inner}</a>", escape_html(&h)),
                None => inner,
            };
            row(&inner, "28px 32px 24px")
        }
        "text" => {
            let align = if s(b, "align") == Some("center") { "center" } else { "left" };
            let heading = match s(b, "heading").filter(|h| !h.is_empty()) {
                Some(h) => format!("<h1 style=\"margin:0 0 12px;font-size:24px;line-height:1.25;font-weight:700;color:{INK}\">{}</h1>", escape_html(&merge(h))),
                None => String::new(),
            };
            let body: String = paragraphs(&merge(s(b, "text").unwrap_or(""))).iter().map(|p| format!("<p style=\"margin:0 0 12px;font-size:16px;line-height:1.55;color:{INK}\">{p}</p>")).collect();
            row(&format!("<div style=\"text-align:{align}\">{heading}{body}</div>"), pad)
        }
        "image" => {
            let Some(src) = safe_url(s(b, "url").unwrap_or("")) else { return String::new() };
            let img = format!("<img src=\"{}\" alt=\"{}\" width=\"536\" style=\"display:block;width:100%;max-width:536px;height:auto;border:0;border-radius:8px\">", escape_html(&src), escape_html(s(b, "alt").unwrap_or("")));
            let href = s(b, "href").filter(|h| !h.is_empty()).and_then(link);
            row(&match href {
                Some(h) => format!("<a href=\"{}\">{img}</a>", escape_html(&h)),
                None => img,
            }, pad)
        }
        "button" => {
            let label = s(b, "label").unwrap_or("");
            let Some(href) = link(s(b, "url").unwrap_or("")) else { return String::new() };
            if super::js::trim(label).is_empty() {
                return String::new();
            }
            row(&format!(
                "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:0 auto\"><tr><td style=\"background:{};border-radius:6px\"><a href=\"{}\" style=\"display:inline-block;padding:14px 28px;font-size:16px;font-weight:600;color:#ffffff;text-decoration:none\">{}</a></td></tr></table>",
                escape_html(accent),
                escape_html(&href),
                escape_html(&merge(label))
            ), pad)
        }
        "products" => {
            let items = b.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
            if items.is_empty() {
                return String::new();
            }
            let heading = match s(b, "heading").filter(|h| !h.is_empty()) {
                Some(h) => format!("<h2 style=\"margin:0 0 16px;font-size:18px;font-weight:700;color:{INK}\">{}</h2>", escape_html(&merge(h))),
                None => String::new(),
            };
            let cells: Vec<String> = items
                .iter()
                .map(|p| {
                    let href = link(&format!("{}/products/{}", strip_one_slash(c.shop_url), encode_component(s(p, "handle").unwrap_or(""))));
                    let img = s(p, "imageUrl").filter(|i| !i.is_empty()).and_then(safe_url);
                    let title = s(p, "title").unwrap_or("");
                    format!(
                        "<td width=\"50%\" valign=\"top\" style=\"padding:0 8px 16px\"><a href=\"{}\" style=\"text-decoration:none;color:{INK}\">{}<span style=\"display:block;font-size:14px;font-weight:600\">{}</span><span style=\"display:block;font-size:14px;color:{MUTED};margin-top:2px\">{}</span></a></td>",
                        escape_html(href.as_deref().unwrap_or("#")),
                        match img {
                            Some(i) => format!("<img src=\"{}\" alt=\"{}\" width=\"252\" style=\"display:block;width:100%;height:auto;border:0;border-radius:8px;margin-bottom:8px\">", escape_html(&i), escape_html(title)),
                            None => String::new(),
                        },
                        escape_html(title),
                        escape_html(s(p, "priceLabel").unwrap_or(""))
                    )
                })
                .collect();
            let rows: String = cells.chunks(2).map(|pair| format!("<tr>{}{}</tr>", pair[0], pair.get(1).map(String::as_str).unwrap_or("<td width=\"50%\"></td>"))).collect();
            row(&format!("{heading}<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:0 -8px\">{rows}</table>"), pad)
        }
        "discount" => {
            let merged = merge(s(b, "code").unwrap_or(""));
            let t = super::js::trim(&merged);
            let code = if !t.is_empty() {
                t.to_string()
            } else if b.get("unique").is_some_and(|u| !u.is_null()) {
                "WELCOME-7K2QX9FD".into()
            } else {
                String::new()
            };
            if code.is_empty() {
                return String::new();
            }
            let heading = escape_html(&merge(s(b, "heading").filter(|h| !h.is_empty()).unwrap_or(DISCOUNT_HEADING)));
            let note = match s(b, "note").filter(|n| !n.is_empty()) {
                Some(n) => format!("<p style=\"margin:8px 0 0;font-size:14px;color:{MUTED}\">{}</p>", escape_html(&merge(n))),
                None => String::new(),
            };
            row(&format!(
                "<div style=\"border:1px dashed {};border-radius:8px;padding:20px;text-align:center\"><p style=\"margin:0 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:0.08em;color:{MUTED}\">{heading}</p><p style=\"margin:0;font-size:24px;font-weight:700;letter-spacing:0.06em;color:{INK}\">{}</p>{note}</div>",
                escape_html(accent),
                escape_html(&code)
            ), pad)
        }
        "cart" => String::new(),
        "divider" => row(&format!("<div style=\"border-top:1px solid {LINE};font-size:0;line-height:0\">&nbsp;</div>"), pad),
        _ => String::new(),
    }
}

fn block_text(b: &Value, c: &Ctx) -> String {
    let merge = |x: &str| apply_merge_tags(x, &c.merge);
    match s(b, "type").unwrap_or("") {
        "header" => c.store_name.to_string(),
        "text" => {
            let h = s(b, "heading").filter(|h| !h.is_empty()).map(merge).unwrap_or_default();
            [h, merge(s(b, "text").unwrap_or(""))].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join("\n\n")
        }
        "image" => s(b, "alt").unwrap_or("").to_string(),
        "button" => {
            let label = s(b, "label").unwrap_or("");
            match safe_url(&merge(s(b, "url").unwrap_or(""))) {
                Some(u) if !label.is_empty() => format!("{}: {u}", merge(label)),
                _ => String::new(),
            }
        }
        "products" => b
            .get("items")
            .and_then(Value::as_array)
            .map(|a| a.iter().map(|p| format!("{} ({}) {}/products/{}", s(p, "title").unwrap_or(""), s(p, "priceLabel").unwrap_or(""), strip_one_slash(c.shop_url), s(p, "handle").unwrap_or(""))).collect::<Vec<_>>().join("\n"))
            .unwrap_or_default(),
        "discount" => {
            let code = s(b, "code").unwrap_or("");
            if code.is_empty() {
                String::new()
            } else {
                format!("{}: {}", merge(s(b, "heading").filter(|h| !h.is_empty()).unwrap_or(DISCOUNT_HEADING)), merge(code))
            }
        }
        "cart" => String::new(),
        "divider" => "---".into(),
        _ => String::new(),
    }
}

/// `renderMarketingEmail(blocks, ctx)` with no cart, tracking, pixel or unsubscribe link.
pub fn render(blocks: &[Value], input: &Ctx) -> (String, String) {
    let mut merge: Vec<(&'static str, String)> = vec![("store_name", input.store_name.to_string()), ("shop_url", input.shop_url.to_string())];
    merge.extend(input.merge.iter().cloned());
    let c = Ctx { store_name: input.store_name, store_address: input.store_address, shop_url: input.shop_url, preview_text: input.preview_text, merge };
    let reason = format!("You are receiving this because you subscribed to emails from {}.", c.store_name);
    let body: String = blocks.iter().map(|b| block_html(b, &c)).collect();
    let preview = if c.preview_text.is_empty() {
        String::new()
    } else {
        format!("<div style=\"display:none;max-height:0;overflow:hidden;opacity:0\">{}{}</div>", escape_html(&apply_merge_tags(c.preview_text, &c.merge)), "&#8199;&#65279;&#847; ".repeat(40))
    };
    let address = c.store_address.filter(|a| !a.is_empty());
    let footer = format!(
        "<tr><td style=\"padding:24px 32px 32px;border-top:1px solid {LINE};font-size:12px;line-height:1.5;color:{MUTED}\">{}{}</td></tr>",
        escape_html(&reason),
        address.map(|a| format!("<br>{}, {}", escape_html(c.store_name), escape_html(a))).unwrap_or_default()
    );
    let html = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"color-scheme\" content=\"light\"></head><body style=\"margin:0;padding:0;background:#f4f4f4;font-family:{FONT}\">{preview}<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:#f4f4f4\"><tr><td align=\"center\" style=\"padding:24px 12px\"><table role=\"presentation\" width=\"600\" cellpadding=\"0\" cellspacing=\"0\" style=\"width:100%;max-width:600px;background:#ffffff;border-radius:12px\">{body}{footer}</table></td></tr></table></body></html>"
    );
    let parts: Vec<String> = blocks.iter().map(|b| block_text(b, &c)).filter(|t| !t.is_empty()).collect();
    let text_footer = [reason, address.unwrap_or("").to_string()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join("\n");
    (html, format!("{}\n\n--\n{text_footer}", parts.join("\n\n")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn merge_tags_and_blocks() {
        let m = vec![("first_name", "Asha".to_string())];
        assert_eq!(apply_merge_tags("Hi {first_name} {x} {order_number}", &m), "Hi Asha {x} ");
        let blocks = vec![
            json!({ "id": "a", "type": "text", "heading": "Hello {first_name}", "text": "One\n\nTwo <b>", "align": "left" }),
            json!({ "id": "b", "type": "button", "label": "Shop", "url": "{shop_url}" }),
            json!({ "id": "c", "type": "divider" }),
        ];
        let ctx = Ctx { store_name: "Waimers", store_address: Some("Delhi"), shop_url: "https://waimers.in", preview_text: "", merge: m };
        let (html, text) = render(&blocks, &ctx);
        assert!(html.contains("<h1 style=\"margin:0 0 12px;font-size:24px;line-height:1.25;font-weight:700;color:#1a1a1a\">Hello Asha</h1>"));
        assert!(html.contains("Two &lt;b&gt;"));
        assert!(html.contains("<a href=\"https://waimers.in\" style=\"display:inline-block"));
        assert!(html.contains("<br>Waimers, Delhi</td></tr>"));
        assert_eq!(text, "Hello Asha\n\nOne\n\nTwo <b>\n\nShop: https://waimers.in\n\n---\n\n--\nYou are receiving this because you subscribed to emails from Waimers.\nDelhi");
        assert_eq!(encode_component("a b/é"), "a%20b%2F%C3%A9");
    }
}
