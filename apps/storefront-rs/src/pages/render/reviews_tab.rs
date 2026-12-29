//! The Reviews app's floating tab on a plain HTML page: the Rust side of
//! `apps/storefront/src/lib/plain-html/reviews-tab.ts` (`reviewsTabHtml`, `reviewsTabProps`) and
//! of its data (`appEmbedData` for `reviews/FloatingTab`: `storeWidgetReviews` with the embed's
//! lowest rating, 10 reviews, photo copies 1280 wide). No script: the tab opens its panel as a
//! popover. Byte-equal to Next's output; `generated/reviews-tab-cases.json` (written by
//! `tools/page_parity/gen_reviews_tab.ts`) holds TS-written cases the tests below compare.

use crate::pages::data::db::Tx;
use crate::pages::data::reviews::{photo_copy, ReviewsApp};
use crate::AnyErr;
use chrono::{DateTime, Datelike, Utc};
use serde_json::Value as Json;
use std::collections::HashMap;
use uuid::Uuid;

/// The embed's type (`FLOATING_TAB`).
pub const FLOATING_TAB: &str = "reviews/FloatingTab";
/// How many reviews the panel lists (`FLOATING_TAB_REVIEWS`).
const FLOATING_TAB_REVIEWS: i64 = 10;
/// The panel's review text cut (`clip={220}`).
const CLIP: usize = 220;
/// `WIDGET_PHOTO_WIDTH`.
const WIDGET_PHOTO_WIDTH: f64 = 1280.0;

/// `reviewsTabProps` over the embed's resolved settings.
#[derive(Debug, Clone, PartialEq)]
pub struct TabProps {
    pub label: String,
    pub heading: String,
    pub left: bool,
    pub show_product: bool,
}

#[derive(Debug, Clone)]
pub struct TabReview {
    pub rating: i32,
    pub title: String,
    pub body: String,
    pub name: String,
    pub verified: bool,
    pub created_at: DateTime<Utc>,
    pub product: Option<(String, String)>,
    pub photo: Option<String>,
    pub photo_set: Option<String>,
}

#[derive(Debug, Clone)]
pub struct TabData {
    pub rating: f64,
    pub count: i64,
    pub reviews: Vec<TabReview>,
}

/// The embed's defaults (`reviewsEmbeds[0].defaultProps`).
fn defaults() -> serde_json::Map<String, Json> {
    serde_json::from_str(r#"{"label":"Reviews","heading":"What customers say","position":"right","minRating":4,"showProduct":true}"#).unwrap()
}

/// `resolveAppEmbeds` for this embed: its defaults with the merchant's saved settings on top
/// (only keys the defaults have).
pub fn resolved_props(theme_settings: &Json) -> serde_json::Map<String, Json> {
    let mut props = defaults();
    if let Some(saved) = theme_settings.pointer("/appEmbeds/reviews~1FloatingTab/settings").and_then(Json::as_object) {
        for (k, v) in saved {
            if props.contains_key(k) {
                props.insert(k.clone(), v.clone());
            }
        }
    }
    props
}

/// `reviewsTabProps`.
pub fn tab_props(raw: &serde_json::Map<String, Json>) -> TabProps {
    let text = |k: &str| raw.get(k).and_then(Json::as_str).unwrap_or("").to_string();
    TabProps {
        label: text("label"),
        heading: text("heading"),
        left: raw.get("position").and_then(Json::as_str) == Some("left"),
        show_product: raw.get("showProduct") != Some(&Json::Bool(false)),
    }
}

/// The lowest rating the loader asks for (`typeof props.minRating === 'number' ? … : 1`).
pub fn min_rating(raw: &serde_json::Map<String, Json>) -> f64 {
    raw.get("minRating").and_then(Json::as_f64).unwrap_or(1.0)
}

/// `widgetQuery`'s clamp of the lowest rating (`Math.trunc`, 1..=5; not finite → 1).
fn clamp_min(v: f64) -> i32 {
    if !v.is_finite() {
        return 1;
    }
    (v.trunc() as i64).clamp(1, 5) as i32
}

/// `photoSrcSet`: the WebP copies up to the one `photoCopy` gives, as `srcset` text.
pub(crate) fn photo_src_set(url: &str, variants: Option<&Json>, width: f64) -> Option<String> {
    let largest = photo_copy(url, variants, width);
    let mut sized: Vec<(f64, String, String)> = variants
        .and_then(Json::as_object)
        .map(|m| {
            m.iter()
                .filter_map(|(w, files)| {
                    let t = w.trim();
                    let n: f64 = if t.is_empty() { 0.0 } else { t.parse().ok()? };
                    let file = files.get("webp").and_then(Json::as_str).filter(|f| !f.is_empty())?;
                    n.is_finite().then(|| (n, w.clone(), file.to_string()))
                })
                .collect()
        })
        .unwrap_or_default();
    sized.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let end = sized.iter().position(|(_, _, f)| *f == largest)?;
    Some(sized[..=end].iter().map(|(n, _, f)| format!("{f} {}w", js_number(*n))).collect::<Vec<_>>().join(", "))
}

/// JS `String(n)` for the numbers here (whole numbers and one decimal).
fn js_number(n: f64) -> String {
    format!("{n}")
}

/// `displayName`: first name and last initial.
pub(crate) fn display_name(raw: &str) -> String {
    let parts: Vec<&str> = raw.split_whitespace().collect();
    let first = parts.first().copied().unwrap_or("");
    match parts.len() {
        0 | 1 => first.to_string(),
        n => {
            let initial: String = parts[n - 1].chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
            format!("{first} {initial}.")
        }
    }
}

/// `storeWidgetReviews(tx, settings, { limit: 10, minRating })` for the tab; None when the
/// store has no published review the tab counts.
pub async fn load(tx: &Tx<'_>, app: &ReviewsApp, min: f64) -> Result<Option<TabData>, AnyErr> {
    const LIVE: &str = "(r.product_id is null or exists (select 1 from product p2 where p2.id = r.product_id and p2.status = 'active'))";
    let counts = tx
        .query(&format!("select r.rating, count(*)::int from review r where r.status = 'published' and {LIVE} group by r.rating"), &[])
        .await?;
    let mut stars = [0i64; 5];
    for r in counts {
        let (rating, n): (i32, i32) = (r.get(0), r.get(1));
        if (1..=5).contains(&rating) {
            stars[(rating - 1) as usize] = i64::from(n);
        }
    }
    let count: i64 = stars.iter().sum();
    if count == 0 {
        return Ok(None);
    }
    let total: i64 = stars.iter().enumerate().map(|(i, n)| n * (i as i64 + 1)).sum();
    let rating = ((total as f64 / count as f64) * 10.0 + 0.5).floor() / 10.0;
    let min = clamp_min(min);
    let rows = tx
        .query(
            &format!(
                "select r.id, r.rating, r.title, r.body, r.reviewer_name, r.verified_buyer, r.created_at, p.title, p.handle \
                 from review r left join product p on p.id = r.product_id \
                 where r.status = 'published' and {LIVE} and ($1::int <= 1 or r.rating >= $1::int) \
                 order by r.featured desc, r.created_at desc limit {FLOATING_TAB_REVIEWS}"
            ),
            &[&min],
        )
        .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let mut photos: HashMap<Uuid, Vec<(String, Option<String>)>> = HashMap::new();
    if app.show_photos && !ids.is_empty() {
        for r in tx
            .query(
                "select rm.review_id, m.url, m.variants from review_media rm inner join media m on m.id = rm.media_id \
                 where rm.review_id = any($1) and m.status = 'ready' order by rm.position",
                &[&ids],
            )
            .await?
        {
            let url: String = r.get(1);
            let variants: Option<Json> = r.get(2);
            photos
                .entry(r.get(0))
                .or_default()
                .push((photo_copy(&url, variants.as_ref(), WIDGET_PHOTO_WIDTH), photo_src_set(&url, variants.as_ref(), WIDGET_PHOTO_WIDTH)));
        }
    }
    let reviews = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            let name = display_name(&r.get::<_, String>(4));
            let product = match (r.get::<_, Option<String>>(7), r.get::<_, Option<String>>(8)) {
                (Some(t), Some(h)) if !t.is_empty() && !h.is_empty() => Some((t, h)),
                _ => None,
            };
            let first = photos.get(&id).and_then(|p| p.first()).cloned();
            TabReview {
                rating: r.get(1),
                title: r.get(2),
                body: r.get(3),
                name: if name.is_empty() { "Customer".into() } else { name },
                verified: r.get(5),
                created_at: r.get(6),
                product,
                photo: first.as_ref().map(|p| p.0.clone()),
                photo_set: first.and_then(|p| p.1),
            }
        })
        .collect();
    Ok(Some(TabData { rating, count, reviews }))
}

fn escape_html(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn star(size: u32) -> String {
    format!(
        "<svg class=\"icon icon--star\" width=\"{size}\" height=\"{size}\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M12 2.75L14.976 8.78L21.63 9.75L16.815 14.443L17.952 21.07L12 17.94L6.048 21.07L7.185 14.443L2.37 9.75L9.024 8.78L12 2.75Z\" fill=\"currentColor\"/></svg>"
    )
}

const CLOSE: &str = "<svg class=\"icon icon--close\" width=\"14\" height=\"14\" viewBox=\"0 0 13 13\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M12.5 0.5L0.5 12.5\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M0.5 0.5L12.5 12.5\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>";

/// JS `Math.round(x)` (halves up).
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `oneDecimal`.
fn one_decimal(v: f64) -> String {
    js_number(js_round(v * 10.0) / 10.0)
}

/// `ratingStarsHtml`.
pub fn rating_stars_html(rating: f64) -> String {
    if !rating.is_finite() || rating <= 0.0 {
        return String::new();
    }
    let value = rating.min(5.0);
    let rounded = js_round(value * 2.0) / 2.0;
    let full = rounded.floor() as usize;
    let half = rounded > full as f64;
    let stars: String = (0..5)
        .map(|i| {
            let kind = if i < full { "full" } else if half && i == full { "half" } else { "empty" };
            let over = if kind == "half" { format!("<span class=\"wc-rt-half\">{}</span>", star(16)) } else { String::new() };
            format!("<span class=\"rating-stars__star rating-stars__star--{}\">{}{over}</span>", if kind == "half" { "empty" } else { kind }, star(16))
        })
        .collect();
    format!(
        "<div class=\"rating-stars\" role=\"img\" aria-label=\"{}\"><span class=\"rating-stars__icons\" aria-hidden=\"true\">{stars}</span></div>",
        escape_html(&format!("Rated {} out of 5 stars", one_decimal(value)))
    )
}

/// `clipText`: whitespace folded, cut on a word near `max` (UTF-16 units, as JS counts).
fn clip_text(text: &str, max: usize) -> String {
    let clean = text.split(|c: char| c.is_whitespace()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
    let units: Vec<u16> = clean.encode_utf16().collect();
    if units.len() <= max {
        return clean;
    }
    let cut = String::from_utf16_lossy(&units[..max]);
    let cut_units: Vec<u16> = cut.encode_utf16().collect();
    let space = cut_units.iter().rposition(|u| *u == u16::from(b' '));
    let kept = match space {
        Some(i) if i as f64 > max as f64 * 0.6 => String::from_utf16_lossy(&cut_units[..i]),
        _ => cut,
    };
    let trimmed = kept.trim_end_matches(|c: char| c.is_whitespace() || ".,;:!?-".contains(c));
    format!("{trimmed}…")
}

/// `reviewDate`: "5 Sept 2026" (`en-GB`, UTC).
fn review_date(at: &DateTime<Utc>) -> String {
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
    format!("{} {} {}", at.day(), MONTHS[at.month0() as usize], at.year())
}

fn card_html(r: &TabReview, show_product: bool) -> String {
    let mut out = String::from("<li><article class=\"wc-rt-card\">");
    out.push_str(&rating_stars_html(f64::from(r.rating)));
    if !r.title.is_empty() {
        out.push_str(&format!("<h3 class=\"wc-rt-title\">{}</h3>", escape_html(&r.title)));
    }
    if !r.body.is_empty() {
        out.push_str(&format!("<p class=\"wc-rt-body\">{}</p>", escape_html(&clip_text(&r.body, CLIP))));
    }
    if let Some(photo) = r.photo.as_deref().filter(|p| !p.is_empty()) {
        let set = r.photo_set.as_deref().filter(|s| !s.is_empty()).map(|s| format!(" srcset=\"{}\"", escape_html(s))).unwrap_or_default();
        out.push_str(&format!(
            "<img src=\"{}\"{set} sizes=\"7.5rem\" alt=\"{}\" loading=\"lazy\" decoding=\"async\" class=\"wc-rt-photo\">",
            escape_html(photo),
            escape_html(&format!("Photo from {}'s review", r.name))
        ));
    }
    out.push_str("<footer class=\"wc-rt-foot\">");
    out.push_str(&format!("<span class=\"wc-rt-name\">{}</span>", escape_html(&r.name)));
    if r.verified {
        out.push_str("<span class=\"wc-rt-verified\">Verified buyer</span>");
    }
    out.push_str(&format!("<span>{}</span>", review_date(&r.created_at)));
    if let (true, Some((title, handle))) = (show_product, &r.product) {
        out.push_str(&format!("<a href=\"/products/{}\" class=\"wc-rt-product\">{}</a>", escape_html(handle), escape_html(&format!("on {title}"))));
    }
    out.push_str("</footer></article></li>");
    out
}

fn css(left: bool) -> String {
    let side = if left { "left" } else { "right" };
    let corners = if left {
        "border-radius:0 var(--radius-m,0.5rem) var(--radius-m,0.5rem) 0!important;"
    } else {
        "border-radius:var(--radius-m,0.5rem) 0 0 var(--radius-m,0.5rem)!important;"
    };
    [
        format!("#wc-reviews-tab{{all:initial;position:fixed!important;top:50%!important;{side}:0!important;z-index:40!important;transform:translateY(-50%)!important;display:flex!important;flex-direction:column!important;align-items:center!important;gap:0.5rem!important;box-sizing:border-box!important;padding:1rem 0.625rem!important;margin:0!important;border:0!important;{corners}background:var(--color-brand,#1f1f21)!important;color:var(--color-on-brand,var(--color-bg,#fff))!important;font-family:var(--font-body,inherit)!important;font-size:0.75rem!important;line-height:1rem!important;cursor:pointer!important;touch-action:manipulation!important;box-shadow:0 10px 15px -3px rgb(0 0 0/0.1),0 4px 6px -4px rgb(0 0 0/0.1)!important;transition:scale var(--duration-press,0.14s) ease-out!important;-webkit-tap-highlight-color:transparent}}"),
        "#wc-reviews-tab:active{scale:0.97}".into(),
        "#wc-reviews-tab:focus-visible{outline:2px solid currentColor!important;outline-offset:2px!important}".into(),
        "#wc-reviews-tab svg{display:block!important;fill:none!important}".into(),
        "#wc-reviews-tab .wc-rt-score{font-weight:600!important;font-variant-numeric:tabular-nums!important}".into(),
        "#wc-reviews-tab .wc-rt-label{font-weight:500!important;writing-mode:vertical-rl!important}".into(),
        format!("#wc-reviews-panel{{position:fixed!important;inset:auto!important;top:50%!important;{side}:3.5rem!important;z-index:40!important;transform:translateY(-50%)!important;margin:0!important;padding:0!important;box-sizing:border-box!important;flex-direction:column!important;max-height:70dvh!important;width:min(22rem,calc(100vw - 5rem))!important;overflow:hidden!important;border:1px solid var(--color-line,#e5e5e5)!important;border-radius:var(--radius-m,0.5rem)!important;background:var(--color-bg,#fff)!important;color:var(--color-ink,#1f1f21)!important;font-family:var(--font-body,inherit)!important;box-shadow:0 20px 25px -5px rgb(0 0 0/0.1),0 8px 10px -6px rgb(0 0 0/0.1)!important}}"),
        "#wc-reviews-panel:popover-open{display:flex!important}".into(),
        "#wc-reviews-panel::backdrop{background:transparent}".into(),
        "#wc-reviews-panel .wc-rt-head{display:flex!important;align-items:flex-start!important;justify-content:space-between!important;gap:0.75rem!important;border-bottom:1px solid var(--color-line,#e5e5e5)!important;padding:0.75rem 1rem!important}".into(),
        "#wc-reviews-panel .wc-rt-heads{display:flex!important;flex-direction:column!important;gap:0.25rem!important}".into(),
        "#wc-reviews-panel .wc-rt-heading{font-size:1rem!important;line-height:1.5rem!important;font-weight:600!important}".into(),
        "#wc-reviews-panel .wc-rt-based{display:flex!important;align-items:center!important;gap:0.5rem!important;font-size:0.75rem!important;line-height:1rem!important;color:var(--color-muted,#6b6b6e)!important}".into(),
        "#wc-reviews-panel .wc-rt-close{all:initial;display:inline-flex!important;width:2rem!important;height:2rem!important;flex-shrink:0!important;align-items:center!important;justify-content:center!important;border-radius:9999px!important;color:var(--color-ink,#1f1f21)!important;cursor:pointer!important}".into(),
        "#wc-reviews-panel .wc-rt-close:hover{background:var(--color-surface,#f4f4f6)!important}".into(),
        "#wc-reviews-panel .wc-rt-close:focus-visible{outline:2px solid currentColor!important}".into(),
        "#wc-reviews-panel .wc-rt-list{margin:0!important;display:flex!important;flex-direction:column!important;gap:0.75rem!important;overflow-y:auto!important;overscroll-behavior:contain!important;padding:1rem!important;list-style:none!important}".into(),
        "#wc-reviews-panel .wc-rt-card{display:flex!important;height:100%!important;flex-direction:column!important;gap:0.75rem!important;text-align:left!important;color:var(--color-ink,#1f1f21)!important;border-radius:var(--radius-m,0.5rem)!important;background:var(--color-surface,#f4f4f6)!important;padding:1.25rem!important}".into(),
        "#wc-reviews-panel .wc-rt-title{margin:0!important;font-size:1rem!important;line-height:1.5rem!important;font-weight:600!important}".into(),
        "#wc-reviews-panel .wc-rt-body{margin:0!important;font-size:0.875rem!important;line-height:1.625!important}".into(),
        "#wc-reviews-panel .wc-rt-photo{display:block!important;aspect-ratio:1/1!important;width:5rem!important;height:auto!important;border-radius:0.375rem!important;object-fit:cover!important}".into(),
        "#wc-reviews-panel .wc-rt-foot{margin-top:auto!important;display:flex!important;flex-wrap:wrap!important;align-items:center!important;gap:0.25rem 0.5rem!important;padding-top:0.25rem!important;font-size:0.75rem!important;line-height:1rem!important;color:var(--color-muted,#6b6b6e)!important}".into(),
        "#wc-reviews-panel .wc-rt-name{font-weight:500!important;color:var(--color-ink,#1f1f21)!important}".into(),
        "#wc-reviews-panel .wc-rt-verified{border-radius:0.125rem!important;background:var(--color-bg,#fff)!important;padding:0.125rem 0.375rem!important;font-weight:500!important;color:var(--color-ink,#1f1f21)!important}".into(),
        "#wc-reviews-panel .wc-rt-product{width:100%!important;overflow:hidden!important;text-overflow:ellipsis!important;white-space:nowrap!important;color:var(--color-muted,#6b6b6e)!important;text-underline-offset:2px!important}".into(),
        "#wc-reviews-panel .wc-rt-product:hover{color:var(--color-ink,#1f1f21)!important;text-decoration:underline!important}".into(),
        "#wc-reviews-panel .rating-stars,#wc-reviews-panel .rating-stars__icons{display:inline-flex!important;gap:0.125rem!important;color:var(--color-brand,#1f1f21)!important}".into(),
        "#wc-reviews-panel .rating-stars__star{position:relative!important;display:inline-flex!important}".into(),
        "#wc-reviews-panel .rating-stars__star--empty{color:var(--color-line,#e5e5e5)!important}".into(),
        "#wc-reviews-panel .wc-rt-half{position:absolute!important;top:0!important;bottom:0!important;left:0!important;width:50%!important;overflow:hidden!important;color:var(--color-brand,#1f1f21)!important}".into(),
        "#wc-reviews-panel .rating-stars svg{display:block!important;flex:none!important;max-width:none!important}".into(),
    ]
    .concat()
}

/// `reviewsTabHtml`: the tab and its panel; empty without reviews.
pub fn tab_html(props: &TabProps, data: Option<&TabData>) -> String {
    let Some(data) = data.filter(|d| !d.reviews.is_empty()) else { return String::new() };
    let cards: String = data.reviews.iter().map(|r| card_html(r, props.show_product)).collect();
    let based = if data.count == 1 { "Based on 1 review".to_string() } else { format!("Based on {} reviews", data.count) };
    [
        format!("<style>{}</style>", css(props.left)),
        "<button type=\"button\" id=\"wc-reviews-tab\" popovertarget=\"wc-reviews-panel\" aria-controls=\"wc-reviews-panel\" aria-label=\"Open customer reviews\">".into(),
        star(14),
        format!("<span class=\"wc-rt-score\">{:.1}</span>", data.rating),
        format!("<span class=\"wc-rt-label\">{}</span>", escape_html(&props.label)),
        "</button>".into(),
        format!("<section id=\"wc-reviews-panel\" popover aria-label=\"{}\">", escape_html(&props.heading)),
        "<header class=\"wc-rt-head\"><span class=\"wc-rt-heads\">".into(),
        format!("<span class=\"wc-rt-heading\">{}</span>", escape_html(&props.heading)),
        format!("<span class=\"wc-rt-based\">{}{}</span>", rating_stars_html(data.rating), escape_html(&based)),
        "</span>".into(),
        format!("<button type=\"button\" class=\"wc-rt-close\" popovertarget=\"wc-reviews-panel\" popovertargetaction=\"hide\" aria-label=\"Close\">{CLOSE}</button>"),
        "</header>".into(),
        format!("<ul class=\"wc-rt-list\">{cards}</ul>"),
        "</section>".into(),
    ]
    .concat()
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("generated/reviews-tab-cases.json");

    fn review_of(v: &Json) -> TabReview {
        let s = |k: &str| v.get(k).and_then(Json::as_str).unwrap_or("").to_string();
        TabReview {
            rating: v["rating"].as_i64().unwrap() as i32,
            title: s("title"),
            body: s("body"),
            name: s("name"),
            verified: v["verified"].as_bool().unwrap(),
            created_at: DateTime::parse_from_rfc3339(&s("createdAt")).unwrap().with_timezone(&Utc),
            product: v.get("product").filter(|p| !p.is_null()).map(|p| (p["title"].as_str().unwrap().into(), p["handle"].as_str().unwrap().into())),
            photo: v["photos"].as_array().and_then(|a| a.first()).and_then(Json::as_str).map(str::to_string),
            photo_set: v.get("photoSets").and_then(Json::as_array).and_then(|a| a.first()).and_then(Json::as_str).map(str::to_string),
        }
    }

    /// Next's own `reviewsTabHtml` output for the same inputs (`gen_reviews_tab.ts`).
    #[test]
    fn matches_next() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        assert!(!cases.is_empty());
        for c in &cases {
            let props = tab_props(c["props"].as_object().unwrap());
            let data = c.get("data").filter(|d| !d.is_null()).map(|d| TabData {
                rating: d["summary"]["rating"].as_f64().unwrap(),
                count: d["summary"]["count"].as_i64().unwrap(),
                reviews: d["reviews"].as_array().unwrap().iter().map(review_of).collect(),
            });
            assert_eq!(tab_html(&props, data.as_ref()), c["html"].as_str().unwrap(), "case {}", c["name"]);
        }
    }

    #[test]
    fn text_helpers() {
        assert_eq!(display_name("  asha  rao kumar "), "asha K.");
        assert_eq!(display_name("Asha"), "Asha");
        assert_eq!(clip_text("one two", 220), "one two");
        assert_eq!(one_decimal(4.0), "4");
        assert_eq!(one_decimal(4.25), "4.3");
        assert_eq!(clamp_min(4.7), 4);
        assert_eq!(clamp_min(9.0), 5);
    }
}
