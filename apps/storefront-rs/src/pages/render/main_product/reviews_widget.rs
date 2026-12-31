//! The Reviews app's product widget in a theme's reviews slot (Judge.me's block) on the plain
//! product page: the Rust side of `apps/storefront/src/lib/plain-html/main-product/reviews-widget.ts`
//! (`reviewsWidgetHtml`, `fillReviewsSlot`, `appBlockSlots`) and of its data (`productReviews`:
//! `productReviewsFor` with 100 reviews and their photo copies, the shopper's write state from
//! their account, `purchaseOf`). Byte-equal to Next's output, checked by
//! `generated/main-product-reviews-cases.json` and `tools/page_parity/whole.py`.

use super::reviews::read as read_settings;
use super::PlainImage;
use crate::pages::data::db::Tx;
use crate::pages::reviews_tab::rating_stars_html;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::Value as Json;
use std::collections::HashMap;
use uuid::Uuid;

pub const CSS: &str = include_str!("../generated/main-product-reviews.css");
pub const ISLAND: &str = include_str!("../generated/main-product-reviews-island.js");

const PAGE: usize = 6;
const MAX_PHOTOS: usize = 5;
const ACCEPT: &str = "image/jpeg,image/png,image/webp";
/// `PRODUCT_PAGE_REVIEWS`.
const PRODUCT_PAGE_REVIEWS: i64 = 100;
/// The form's thumbnail (`thumbnailOf`: `pickVariantUrls(…, 160)`).
const THUMB_WIDTH: f64 = 160.0;
const UNSURE: &str = "main-product:rust-reviews-settings";

#[derive(Clone, Debug, Deserialize)]
pub struct Photo {
    pub url: String,
    #[serde(default)]
    pub thumb: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub id: String,
    pub rating: i64,
    pub title: String,
    pub body: String,
    pub name: String,
    pub verified: bool,
    pub helpful: i64,
    pub reply: Option<String>,
    pub when_label: String,
    pub photos: Vec<Photo>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Summary {
    pub rating: f64,
    pub count: i64,
    pub stars: Vec<i64>,
}

/// `PlainReviewsWidget`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Widget {
    pub product_id: String,
    pub product_title: String,
    pub product_image: Option<String>,
    pub store_name: String,
    pub summary: Summary,
    pub reviews: Vec<Review>,
    pub write: String,
    pub sign_in_url: String,
    pub verified_order: Option<i64>,
    pub known_name: String,
    pub email_known: bool,
    pub only_verified: bool,
    pub show_photos: bool,
}

/// The shopper as the widget needs them (`SignedInCustomer`).
pub struct Shopper<'a> {
    pub id: Uuid,
    pub email: Option<&'a str>,
    pub name: Option<&'a str>,
}

fn esc(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn star(size: u32) -> String {
    format!("<svg class=\"icon icon--star\" width=\"{size}\" height=\"{size}\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M12 2.75L14.976 8.78L21.63 9.75L16.815 14.443L17.952 21.07L12 17.94L6.048 21.07L7.185 14.443L2.37 9.75L9.024 8.78L12 2.75Z\" fill=\"currentColor\"/></svg>")
}

const CLOSE: &str = "<svg class=\"icon icon--close\" width=\"16\" height=\"16\" viewBox=\"0 0 13 13\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M12.5 0.5L0.5 12.5\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M0.5 0.5L12.5 12.5\" stroke=\"currentColor\" stroke-width=\"1.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>";

/// `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `fixed1`.
fn fixed1(v: f64) -> String {
    format!("{:.1}", js_round(v * 10.0) / 10.0)
}

/// JS `String.prototype.trim`'s white space (Rust's adds U+0085 and lacks U+FEFF).
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/// `initialOf`.
fn initial_of(name: &str) -> String {
    js_trim(name).chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default()
}

fn based_on(n: i64) -> String {
    format!("Based on {n} {}", if n == 1 { "review" } else { "reviews" })
}

/// `summaryHtml`.
fn summary_html(s: &Summary) -> String {
    if s.count == 0 {
        return "<p class=\"wc-rv-muted wc-rv-m0\">No reviews yet. Bought this? Tell other buyers how it went.</p>".into();
    }
    let top = s.stars.iter().copied().max().unwrap_or(0).max(1);
    let rows: String = [5i64, 4, 3, 2, 1]
        .iter()
        .map(|&n| {
            let c = s.stars.get((n - 1) as usize).copied().unwrap_or(0);
            let width = js_round(c as f64 / top as f64 * 10000.0) / 100.0;
            format!(
                "<li class=\"wc-rv-bar\" aria-label=\"{n} stars: {c} reviews\"><span aria-hidden=\"true\">{n}★</span><span class=\"wc-rv-track\" aria-hidden=\"true\"><span class=\"wc-rv-fill\" style=\"width:{width}%\"></span></span><span class=\"wc-rv-num\" aria-hidden=\"true\">{c}</span></li>"
            )
        })
        .collect();
    format!(
        "<div class=\"wc-rv-sum\"><div class=\"wc-rv-avg\"><span class=\"wc-rv-big\">{}</span><span class=\"wc-rv-col\">{}<span class=\"wc-rv-small wc-rv-muted\">{}</span></span></div><ul class=\"wc-rv-bars\">{rows}</ul></div>",
        fixed1(s.rating),
        rating_stars_html(s.rating),
        based_on(s.count)
    )
}

/// `cardHtml`.
fn card_html(r: &Review, w: &Widget, i: usize) -> String {
    let photos = w.show_photos && !r.photos.is_empty();
    let mut out = String::new();
    out.push_str(&format!(
        "<article class=\"wc-rv-card\" data-rv-rating=\"{}\"{}{}>",
        r.rating,
        if photos { " data-rv-photos" } else { "" },
        if i >= PAGE { " hidden" } else { "" }
    ));
    out.push_str("<header class=\"wc-rv-who\">");
    out.push_str(&format!("<span class=\"wc-rv-initial\" aria-hidden=\"true\">{}</span>", esc(&initial_of(&r.name))));
    out.push_str(&format!("<span class=\"wc-rv-name\">{}</span>", esc(&r.name)));
    if r.verified {
        out.push_str("<span class=\"wc-rv-verified\">Verified buyer</span>");
    }
    out.push_str(&format!("<span class=\"wc-rv-when\">{}</span>", esc(&r.when_label)));
    out.push_str("</header>");
    out.push_str(&rating_stars_html(r.rating as f64));
    if !r.title.is_empty() {
        out.push_str(&format!("<h3 class=\"wc-rv-title\">{}</h3>", esc(&r.title)));
    }
    out.push_str(&format!("<p class=\"wc-rv-body\">{}</p>", esc(&r.body)));
    if photos {
        let alt = esc(&format!("Photo from {}'s review", r.name));
        out.push_str("<div class=\"wc-rv-photos\">");
        for p in &r.photos {
            out.push_str(&format!(
                "<a href=\"{}\" target=\"_blank\" rel=\"noreferrer\" class=\"wc-rv-photo\"><img src=\"{}\" alt=\"{alt}\" loading=\"lazy\" decoding=\"async\"></a>",
                esc(&p.url),
                esc(p.thumb.as_deref().unwrap_or(&p.url))
            ));
        }
        out.push_str("</div>");
    }
    if let Some(reply) = r.reply.as_deref().filter(|s| !s.is_empty()) {
        out.push_str(&format!(
            "<div class=\"wc-rv-reply\"><p class=\"wc-rv-reply-from\">{}</p><p class=\"wc-rv-reply-text\">{}</p></div>",
            esc(&format!("Reply from {}", w.store_name)),
            esc(reply)
        ));
    }
    out.push_str(&format!(
        "<footer class=\"wc-rv-foot\"><span>Was this helpful?</span><button type=\"button\" class=\"wc-rv-help\" data-rv-help=\"{}\" aria-pressed=\"false\"><span aria-hidden=\"true\">\u{1F44D}</span> <span data-rv-count>{}</span></button><span role=\"status\" data-rv-failed hidden>Your vote did not go through. Please try again in a moment.</span></footer>",
        esc(&r.id),
        r.helpful
    ));
    out.push_str("</article>");
    out
}

/// `formHtml`.
fn form_html(w: &Widget) -> String {
    let stars: String = (1..=5)
        .map(|n| {
            format!(
                "<label class=\"wc-rv-star\"><input type=\"radio\" name=\"rating\" value=\"{n}\" class=\"wc-rv-sr\" aria-label=\"{n} {}\">{}</label>",
                if n == 1 { "star" } else { "stars" },
                star(28)
            )
        })
        .collect();
    let mut out = String::new();
    out.push_str("<dialog class=\"wc-rv-dialog\" aria-label=\"Write a review\" data-rv-dialog>");
    out.push_str("<form class=\"wc-rv-form\" novalidate data-rv-form>");
    out.push_str("<header class=\"wc-rv-fhead\">");
    if let Some(img) = w.product_image.as_deref().filter(|s| !s.is_empty()) {
        out.push_str(&format!(
            "<img src=\"{}\" alt=\"\" width=\"48\" height=\"48\" loading=\"lazy\" decoding=\"async\" class=\"wc-rv-thumb\">",
            esc(img)
        ));
    }
    out.push_str(&format!(
        "<div class=\"wc-rv-ftitles\"><h2 class=\"wc-rv-ftitle\">Write a review</h2><p class=\"wc-rv-fsub\">{}</p></div>",
        esc(&w.product_title)
    ));
    out.push_str(&format!("<button type=\"button\" class=\"wc-rv-x\" aria-label=\"Close\" data-rv-close>{CLOSE}</button>"));
    out.push_str("</header>");
    out.push_str(&format!(
        "<fieldset class=\"wc-rv-stars\"><legend class=\"wc-rv-flabel\">Your rating</legend><div class=\"wc-rv-starrow\">{stars}</div><p class=\"wc-rv-small wc-rv-muted wc-rv-m0\" aria-live=\"polite\" data-rv-rating-text>Tap a star</p></fieldset>"
    ));
    out.push_str("<label class=\"wc-rv-field\">Title<input name=\"title\" maxlength=\"150\" placeholder=\"Sum it up in a few words\" class=\"wc-rv-input\"></label>");
    out.push_str("<label class=\"wc-rv-field\">Your review<textarea name=\"body\" required rows=\"4\" maxlength=\"5000\" placeholder=\"What did you like? How are you using it?\" class=\"wc-rv-input\"></textarea></label>");
    out.push_str(&format!(
        "<div class=\"wc-rv-upload\"><span class=\"wc-rv-flabel\">Photos (optional)</span><input type=\"file\" accept=\"{ACCEPT}\" multiple class=\"wc-rv-sr\" tabindex=\"-1\" data-rv-file><div class=\"wc-rv-tiles\" data-rv-tiles></div><button type=\"button\" class=\"wc-rv-add\" data-rv-add>Add up to {MAX_PHOTOS} photos</button></div>"
    ));
    out.push_str(&format!(
        "<label class=\"wc-rv-field\">Your name<input name=\"name\" required maxlength=\"80\" autocomplete=\"name\" value=\"{}\" class=\"wc-rv-input\"><span class=\"wc-rv-hint\">We show your first name and last initial.</span></label>",
        esc(&w.known_name)
    ));
    if !w.email_known {
        out.push_str("<label class=\"wc-rv-field\">Your email<input name=\"email\" type=\"email\" required autocomplete=\"email\" class=\"wc-rv-input\"><span class=\"wc-rv-hint\">Never shown. We use it only if we need to reach you about your review.</span></label>");
    }
    out.push_str("<div hidden aria-hidden=\"true\"><input type=\"text\" name=\"review_website\" tabindex=\"-1\" autocomplete=\"off\" value=\"\"></div>");
    if let Some(order) = w.verified_order.filter(|o| *o != 0) {
        out.push_str(&format!(
            "<p class=\"wc-rv-ok\">You bought this in order #{order}, so your review gets a Verified buyer badge.</p>"
        ));
    }
    out.push_str("<p class=\"wc-rv-error\" role=\"alert\" data-rv-error hidden></p>");
    out.push_str("<button type=\"submit\" class=\"btn btn--primary wc-rv-wide\" data-rv-send>Send review</button>");
    out.push_str("</form>");
    out.push_str("<div class=\"wc-rv-thanks\" data-rv-thanks hidden><h2 class=\"wc-rv-ftitle\">Thank you!</h2><p class=\"wc-rv-m0\" data-rv-thanks-text></p><button type=\"button\" class=\"btn btn--primary\" data-rv-done>Done</button></div>");
    out.push_str("</dialog>");
    out
}

/// `reviewsWidgetHtml`.
pub fn html(w: &Widget) -> String {
    let with_photos = w.reviews.iter().filter(|r| !r.photos.is_empty()).count();
    let mut chips: Vec<(&str, String)> = vec![("all", "All".into())];
    if w.show_photos && with_photos > 0 {
        chips.push(("photos", format!("With photos ({with_photos})")));
    }
    chips.push(("five", "5★".into()));
    chips.push(("four", "4★".into()));
    chips.push(("low", "3★ and below".into()));
    let mut side = String::from("<div class=\"wc-rv-side\">");
    side.push_str(&summary_html(&w.summary));
    match w.write.as_str() {
        "open" => side.push_str("<button type=\"button\" class=\"btn btn--secondary wc-rv-wide\" data-rv-compose>Write a review</button>"),
        "signin" => side.push_str(&format!(
            "<a class=\"btn btn--secondary wc-rv-wide\" href=\"{}\" rel=\"nofollow\">Sign in to review</a>",
            esc(&w.sign_in_url)
        )),
        _ => {}
    }
    if w.only_verified {
        side.push_str(&format!(
            "<p class=\"wc-rv-small wc-rv-muted wc-rv-m0\">{}</p>",
            if w.write == "not_buyer" {
                "Reviews come from customers who bought this product."
            } else {
                "Only customers who bought this product can review it."
            }
        ));
    }
    side.push_str("</div>");
    let mut list = String::new();
    if !w.reviews.is_empty() {
        list.push_str("<div class=\"wc-rv-main\"><div class=\"wc-rv-chips\">");
        for (key, label) in &chips {
            list.push_str(&format!(
                "<button type=\"button\" class=\"wc-rv-chip\" data-rv-chip=\"{key}\" aria-pressed=\"{}\">{}</button>",
                *key == "all",
                esc(label)
            ));
        }
        list.push_str("</div><p class=\"wc-rv-muted wc-rv-m0\" data-rv-nomatch hidden>No reviews match this filter yet.</p>");
        for (i, r) in w.reviews.iter().enumerate() {
            list.push_str(&card_html(r, w, i));
        }
        if w.reviews.len() > PAGE {
            list.push_str("<button type=\"button\" class=\"btn btn--secondary wc-rv-more\" data-rv-more>Show more reviews</button>");
        }
        list.push_str("</div>");
    }
    format!(
        "<style>{CSS}</style><div class=\"wc-rv\" data-rv data-rv-product=\"{}\" data-rv-write=\"{}\">{side}{list}{}</div>",
        esc(&w.product_id),
        w.write,
        if w.write == "open" { form_html(w) } else { String::new() }
    )
}

const SLOT_ATTR: &str = "data-commerce-app-block=\"reviews\"";
const SLOT_HEADING: &str = "<h2 class=\"commerce-app-block__heading h4\">Customer reviews</h2>";

/// `fillReviewsSlot`.
pub fn fill_slot(html: &str, widget: &str) -> Option<String> {
    let at = html.find(SLOT_ATTR)?;
    let close = at + html[at..].find('>')?;
    if !html[close + 1..].starts_with(SLOT_HEADING) {
        return None;
    }
    let end = close + 1 + SLOT_HEADING.len();
    Some(format!("{}{widget}{}", &html[..end], &html[end..]))
}

/// `appBlockSlots`.
pub fn app_block_slots(html: &str) -> Vec<String> {
    const OPEN: &str = "data-commerce-app-block=\"";
    let mut out = vec![];
    let mut rest = html;
    while let Some(i) = rest.find(OPEN) {
        rest = &rest[i + OPEN.len()..];
        match rest.find('"') {
            Some(j) => {
                out.push(rest[..j].to_string());
                rest = &rest[j + 1..];
            }
            None => break,
        }
    }
    out
}

/// `encodeURIComponent`.
fn encode_uri_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A copy's width as `Number(key)` reads it; None where JS gets NaN.
fn key_width(k: &str) -> Option<f64> {
    let t = js_trim(k);
    if t.is_empty() {
        return Some(0.0);
    }
    t.parse::<f64>().ok().filter(|w| w.is_finite())
}

/// `pickVariantUrls(…, width).webp ?? url`: the narrowest copy at least that wide, else the widest.
fn pick_webp(image: &PlainImage, width: f64) -> String {
    let Some(v) = image.variants.as_ref().filter(|v| !v.is_empty()) else { return image.url.clone() };
    let mut widths: Vec<(f64, &str)> = v.iter().filter_map(|(k, _)| key_width(k).map(|w| (w, k.as_str()))).collect();
    widths.sort_by(|a, b| a.0.total_cmp(&b.0));
    let Some((_, key)) = widths.iter().find(|(w, _)| *w >= width).or(widths.last()) else { return image.url.clone() };
    v.get(*key).map_or_else(|| image.url.clone(), |c| c.webp.clone())
}

/// `photoCopy(photo, thumbWidth(photo))`.
fn photo_copy(url: &str, variants: Option<&Json>, w: Option<i32>, h: Option<i32>) -> String {
    let ratio = match (w, h) {
        (Some(w), Some(h)) if w != 0 && h != 0 => w as f64 / h as f64,
        _ => 1.5,
    };
    let want = (240.0 * ratio.max(1.0)).ceil();
    let mut sized: Vec<(f64, &str)> = variants
        .and_then(Json::as_object)
        .map(|o| {
            o.iter()
                .filter_map(|(k, files)| {
                    let w = key_width(k)?;
                    let webp = files.get("webp").and_then(Json::as_str).filter(|s| !s.is_empty())?;
                    Some((w, webp))
                })
                .collect()
        })
        .unwrap_or_default();
    sized.sort_by(|a, b| a.0.total_cmp(&b.0));
    sized.iter().find(|(w, _)| *w >= want).or(sized.last()).map_or_else(|| url.to_string(), |(_, f)| f.to_string())
}

const DAY_MS: f64 = 86_400_000.0;

/// `ageLabel`.
fn age_label(at: &DateTime<Utc>, now: &DateTime<Utc>) -> String {
    let days = ((now.timestamp_millis() - at.timestamp_millis()) as f64 / DAY_MS).floor().max(0.0) as i64;
    match days {
        0 => "Today".into(),
        1 => "Yesterday".into(),
        d if d < 7 => format!("{d} days ago"),
        d if d < 30 => format!("{} {} ago", d / 7, if d < 14 { "week" } else { "weeks" }),
        d if d < 365 => format!("{} {} ago", d / 30, if d < 60 { "month" } else { "months" }),
        d => {
            let y = d / 365;
            format!("{y} {} ago", if y == 1 { "year" } else { "years" })
        }
    }
}

/// `publicReviews`' order for each sort.
const LISTS: [(&str, &str); 4] = [
    ("helpful", "select id, rating, title, body, reviewer_name, verified_buyer, helpful_count, reply, created_at from review where product_id = $1 and status = 'published' order by helpful_count desc, created_at desc limit $2"),
    ("newest", "select id, rating, title, body, reviewer_name, verified_buyer, helpful_count, reply, created_at from review where product_id = $1 and status = 'published' order by created_at desc limit $2"),
    ("highest", "select id, rating, title, body, reviewer_name, verified_buyer, helpful_count, reply, created_at from review where product_id = $1 and status = 'published' order by rating desc, created_at desc limit $2"),
    ("lowest", "select id, rating, title, body, reviewer_name, verified_buyer, helpful_count, reply, created_at from review where product_id = $1 and status = 'published' order by rating asc, created_at desc limit $2"),
];

/// The product as the widget names it.
pub struct ProductFacts<'a> {
    pub id: Uuid,
    pub handle: &'a str,
    pub title: &'a str,
    pub images: &'a [PlainImage],
}

/// `productReviews(…).widget` for the plain page (no review request link: those stay on React),
/// or why Rust hands back.
pub async fn load(
    tx: &Tx<'_>,
    product: &ProductFacts<'_>,
    store_name: &str,
    shopper: Option<&Shopper<'_>>,
) -> Result<Result<Widget, &'static str>, AnyErr> {
    let rows = tx.query("select apps from store limit 1", &[]).await?;
    let apps: Option<Json> = rows.first().and_then(|r| r.get(0));
    let Ok(settings) = read_settings(apps.as_ref().and_then(|a| a.get("settings")).and_then(|s| s.get(super::reviews::APP_ID))) else {
        return Ok(Err(UNSURE));
    };
    // `ratingSummaries`.
    let counts = tx
        .query("select rating, count(*)::int from review where product_id = $1 and status = 'published' group by rating limit 10", &[&product.id])
        .await?;
    let mut stars = vec![0i64; 5];
    for r in &counts {
        let rating: i32 = r.get(0);
        if !(1..=5).contains(&rating) {
            return Ok(Err("main-product:rust-reviews-rating"));
        }
        stars[(rating - 1) as usize] += i64::from(r.get::<_, i32>(1));
    }
    let count: i64 = stars.iter().sum();
    let total: i64 = stars.iter().enumerate().map(|(i, n)| n * (i as i64 + 1)).sum();
    let rating = if count > 0 { js_round(total as f64 / count as f64 * 10.0) / 10.0 } else { 0.0 };
    let now = Utc::now();
    let mut reviews = vec![];
    if count > 0 {
        let query = LISTS.iter().find(|(k, _)| *k == settings.sort).map_or(LISTS[0].1, |(_, q)| q);
        let list = tx.query(query, &[&product.id, &PRODUCT_PAGE_REVIEWS]).await?;
        let ids: Vec<Uuid> = list.iter().map(|r| r.get(0)).collect();
        let mut photos: HashMap<Uuid, Vec<Photo>> = HashMap::new();
        if settings.show_photos && !ids.is_empty() {
            let rows = tx
                .query(
                    "select rm.review_id, m.url, m.width, m.height, m.variants from review_media rm \
                     inner join media m on m.id = rm.media_id \
                     where rm.review_id = any($1) and m.status = 'ready' order by rm.position limit 1000",
                    &[&ids],
                )
                .await?;
            for r in rows {
                let url: String = r.get(1);
                let variants: Option<Json> = r.get(4);
                let thumb = photo_copy(&url, variants.as_ref(), r.get(2), r.get(3));
                photos.entry(r.get(0)).or_default().push(Photo { url, thumb: Some(thumb) });
            }
        }
        for r in &list {
            let id: Uuid = r.get(0);
            let at: DateTime<Utc> = r.get(8);
            reviews.push(Review {
                id: id.to_string(),
                rating: i64::from(r.get::<_, i32>(1)),
                title: r.get(2),
                body: r.get(3),
                name: r.get(4),
                verified: r.get(5),
                helpful: i64::from(r.get::<_, i32>(6)),
                reply: r.get(7),
                when_label: age_label(&at, &now),
                photos: photos.remove(&id).unwrap_or_default(),
            });
        }
    }
    // `purchaseOf`: the shopper's latest open or completed order holding this product.
    let verified_order = match shopper {
        Some(me) => {
            let email = me.email.map(|e| js_trim(e).to_lowercase()).filter(|e| !e.is_empty());
            let rows = tx
                .query(
                    "select o.number from \"order\" o \
                     where (o.customer_id = $2 or ($3::text is not null and lower(o.email) = $3)) \
                       and o.status in ('open', 'completed') \
                       and exists (select 1 from order_line l inner join variant v on v.id = l.variant_id where l.order_id = o.id and v.product_id = $1) \
                     order by o.placed_at desc limit 1",
                    &[&product.id, &me.id, &email],
                )
                .await?;
            rows.first().map(|r| i64::from(r.get::<_, i32>(0)))
        }
        None => None,
    };
    let write = if !settings.only_verified || verified_order.is_some() {
        "open"
    } else if shopper.is_some() {
        "not_buyer"
    } else {
        "signin"
    };
    let image = product.images.iter().find(|i| !i.is_video());
    Ok(Ok(Widget {
        product_id: product.id.to_string(),
        product_title: product.title.to_string(),
        product_image: image.map(|i| pick_webp(i, THUMB_WIDTH)),
        store_name: store_name.to_string(),
        summary: Summary { rating, count, stars },
        reviews,
        write: write.into(),
        sign_in_url: format!("/account/login?return_to={}", encode_uri_component(&format!("/products/{}#reviews", product.handle))),
        verified_order,
        known_name: shopper.and_then(|s| s.name).unwrap_or("").to_string(),
        email_known: shopper.and_then(|s| s.email).is_some_and(|e| !e.is_empty()),
        only_verified: settings.only_verified,
        show_photos: settings.show_photos,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_next() {
        let cases: Json = serde_json::from_str(include_str!("../generated/main-product-reviews-cases.json")).expect("cases");
        let slot = "<div class=\"x\"><div class=\"commerce-app-block commerce-app-block--reviews\" data-commerce-app-block=\"reviews\"><h2 class=\"commerce-app-block__heading h4\">Customer reviews</h2></div></div>";
        let mut bad = vec![];
        for c in cases.as_array().unwrap() {
            let w: Widget = serde_json::from_value(c["widget"].clone()).expect("widget");
            let ours = html(&w);
            if ours != c["html"].as_str().unwrap() {
                let next = c["html"].as_str().unwrap();
                let at = ours.bytes().zip(next.bytes()).position(|(a, b)| a != b).unwrap_or(ours.len().min(next.len()));
                let from = at.saturating_sub(80);
                bad.push(format!("{}\n rust: {}\n next: {}", c["name"], ours.get(from..(at + 160).min(ours.len())).unwrap_or(""), next.get(from..(at + 160).min(next.len())).unwrap_or("")));
            }
            assert_eq!(fill_slot(slot, "W").as_deref(), c["filled"].as_str());
        }
        assert!(bad.is_empty(), "{} differ:\n{}", bad.len(), bad.join("\n\n"));
    }

    /// Hidden, pending and rejected reviews never reach a page (`publicReviews`, `ratingSummaries`).
    #[test]
    fn only_published_reviews() {
        for (_, q) in LISTS {
            assert!(q.contains("status = 'published'"), "{q}");
        }
    }

    #[test]
    fn slots_and_words() {
        assert_eq!(app_block_slots("<div data-commerce-app-block=\"reviews\"></div><i data-commerce-app-block=\"product-offers\">"), vec!["reviews", "product-offers"]);
        assert_eq!(encode_uri_component("/products/a b#reviews"), "%2Fproducts%2Fa%20b%23reviews");
        let now = Utc::now();
        assert_eq!(age_label(&(now - chrono::Duration::days(13)), &now), "1 week ago");
        assert_eq!(age_label(&(now - chrono::Duration::days(400)), &now), "1 year ago");
        assert_eq!(initial_of(" émile"), "É");
    }
}
