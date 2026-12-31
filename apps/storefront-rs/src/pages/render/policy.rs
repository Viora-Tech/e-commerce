//! A store policy (`/policies/<type>`) on a plain HTML page: the Rust side of
//! `apps/storefront/src/lib/plain-html/policy-page.ts` (`policyMainHtml`): the title, "Last updated
//! …" (`en-IN`, long date, India time) and the text (`parseRichText` then `richTextHtml`) in the
//! theme's `.rte`, with the same small scoped stylesheet.

use crate::rich::rich_text_html;
use chrono::{DateTime, Datelike, FixedOffset, Utc};
use serde_json::{json, Value};

const CSS: &str = ".wc-policy{display:flex;flex-direction:column;gap:0.5rem;padding-top:3rem;padding-bottom:3rem}.wc-policy__updated{padding-bottom:1.5rem;font-size:0.875rem;color:var(--color-muted,#6b6b6e)}";

fn escape_html(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// `plainTextToRichText`: one paragraph per line.
fn plain_text_rich(text: &str) -> Value {
    let paragraphs: Vec<Value> = text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .map(|line| {
            let children = if line.is_empty() {
                vec![]
            } else {
                vec![json!({"type": "text", "text": line, "format": 0, "detail": 0, "mode": "normal", "style": "", "version": 1})]
            };
            json!({"type": "paragraph", "format": "", "indent": 0, "version": 1, "direction": null, "textFormat": 0, "textStyle": "", "children": children})
        })
        .collect();
    json!({"root": {"type": "root", "format": "", "indent": 0, "version": 1, "direction": null, "children": paragraphs}})
}

/// `parseRichText` over the page's `body` jsonb (an object with `root`, or a string).
pub fn parse_rich_text(raw: &Value) -> Option<Value> {
    match raw {
        Value::Object(o) if o.contains_key("root") => Some(raw.clone()),
        Value::String(s) => {
            let t = s.trim();
            if s.is_empty() {
                return None;
            }
            if t.starts_with('{') {
                return serde_json::from_str::<Value>(t).ok().filter(|v| v.is_object() && v.get("root").is_some());
            }
            Some(plain_text_rich(t))
        }
        _ => None,
    }
}

/// `new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' })`.
fn long_date_ist(at: &DateTime<Utc>) -> String {
    const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    let ist = at.with_timezone(&FixedOffset::east_opt(5 * 3600 + 1800).unwrap());
    format!("{} {} {}", ist.day(), MONTHS[ist.month0() as usize], ist.year())
}

/// `policyMainHtml`.
pub fn policy_main_html(title: &str, body: &Value, updated_at: &DateTime<Utc>) -> String {
    let text = rich_text_html(parse_rich_text(body).as_ref());
    format!(
        "<style>{CSS}</style><article class=\"page-width wc-policy\"><h1 class=\"section-title\">{}</h1><p class=\"wc-policy__updated\">{}</p><div class=\"rte\">{text}</div></article>",
        escape_html(title),
        escape_html(&format!("Last updated {}", long_date_ist(updated_at)))
    )
}

/// A policy on a Blocks theme: React's own page (`components/policies/policy-page.tsx`, in the
/// layout's `<main>`), as `renderToString` writes it. Next's plain route cannot draw a Blocks
/// theme, so the reference is the React page itself; the page's Tailwind sheet is the one every
/// Blocks page links (`blocks::document_parts`), so no scoped stylesheet here.
pub fn blocks_policy_main_html(title: &str, body: &Value, updated_at: &DateTime<Utc>) -> String {
    use super::main_product::html::esc;
    format!(
        "<article class=\"page-width flex flex-col gap-2 py-12\"><h1 class=\"section-title\">{}</h1><p class=\"pb-6 text-small text-muted\">{}</p>{}</article>",
        esc(title),
        esc(&format!("Last updated {}", long_date_ist(updated_at))),
        super::own::richtext::block_html(body, "rte")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_in_india_time() {
        let at = DateTime::parse_from_rfc3339("2026-09-05T20:00:00Z").unwrap().with_timezone(&Utc);
        assert_eq!(long_date_ist(&at), "6 September 2026");
    }

    /// React's `PolicyPage` cases (`tools/page_parity/gen_blocks_policy.tsx`): byte-equal.
    #[test]
    fn blocks_policy_is_the_react_page() {
        let cases: Vec<Value> = serde_json::from_str(include_str!("testdata/blocks_policy_cases.json")).unwrap();
        assert!(cases.len() >= 5);
        for c in &cases {
            let at = DateTime::parse_from_rfc3339(c["updatedAt"].as_str().unwrap()).unwrap().with_timezone(&Utc);
            let got = blocks_policy_main_html(c["title"].as_str().unwrap(), &c["body"], &at);
            assert_eq!(got, c["html"].as_str().unwrap(), "{}", c["name"]);
        }
    }

    #[test]
    fn plain_text_body_is_paragraphs() {
        let html = policy_main_html("Refunds <30d>", &json!("Line one\r\n\nLine & two"), &Utc::now());
        assert!(html.contains("<h1 class=\"section-title\">Refunds &lt;30d&gt;</h1>"));
        assert!(html.contains("Line &amp; two"));
        assert_eq!(parse_rich_text(&json!("")), None);
        assert_eq!(parse_rich_text(&json!("{bad")), None);
    }
}
