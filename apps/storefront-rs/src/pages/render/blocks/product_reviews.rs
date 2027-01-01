//! The Blocks product page's Reviews block (`KitProductReviews`) with the Reviews app on: React's
//! `ReviewsWidget` (packages/blocks/src/components/reviews/: `reviews-widget.tsx`,
//! `reviews-summary.tsx`, `review-card.tsx`, `review-form.tsx`, `star-picker.tsx`,
//! `review-photo-input.tsx`, and `rating-stars.tsx`) as its server render writes it: the summary
//! with per-star bars, "Write a review" / "Sign in to review", the filter chips, the first six
//! cards, "Show more reviews" and the closed form dialog.
//!
//! The data is the plain product page's loader (`main_product/reviews_widget.rs::load`, Next's
//! `productReviews`: published reviews only, the app's sort, 100 at most, the shopper's write
//! state). A review request link (`?review=`) stays on Next.
//!
//! What the widget does in the browser (chips, more, helpful votes, the form with its photo
//! uploads, posting to the storefront's `/reviews/submit`, `/reviews/photo` and `/reviews/helpful`
//! routes as React does) is `product_reviews_script.js`; every card's HTML rides in its data so
//! the cards a chip or "Show more" adds are these same bytes. Checked against React by
//! `testdata/product_below_reviews.json` (`tools/page_parity/gen_blocks_reviews.tsx`).

use super::html::{num, to_fixed};
use crate::pages::render::main_product::html::{esc, icon, js_trim};
use crate::pages::render::main_product::reviews_widget::{Review, Summary, Widget};
use serde_json::{json, Value as Json};

const PAGE: usize = 6;

const CHIP: &str = "inline-flex min-h-9 touch-manipulation items-center rounded-full border! border-solid! px-3.5 text-sm transition-[color,background-color,border-color,scale] duration-(--duration-press) ease-out active:scale-(--motion-press-scale)";
const CHIP_ON: &str = "border-ink! bg-ink! text-bg!";
const CHIP_OFF: &str = "border-line! bg-surface! text-ink! hover:border-ink!";
const FIELD: &str = "w-full rounded-md border border-line bg-bg px-3 py-2.5 text-base text-ink outline-none transition-[border-color] focus-visible:border-brand md:text-sm";
const STAR_LABEL: &str = "flex size-11 cursor-pointer touch-manipulation items-center justify-center rounded-md transition-[color,scale] duration-(--duration-press) ease-out active:scale-(--motion-press-scale) has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand";
const DIALOG: &str = "m-auto! max-h-[92dvh] w-[min(32.5rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-[var(--radius-m)] border border-line bg-surface p-0 text-ink backdrop:bg-black/55";
const LABEL: &str = "flex flex-col gap-1.5 text-sm font-medium text-ink";

/// `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `RatingStars` (16 px stars), nothing for a rating not above zero.
pub fn rating_stars(rating: f64, hide_value: bool) -> String {
    if !rating.is_finite() || rating <= 0.0 {
        return String::new();
    }
    let value = rating.min(5.0);
    let rounded = js_round(value * 2.0) / 2.0;
    let full = rounded.floor() as usize;
    let half = rounded > full as f64;
    let shown = num(js_round(value * 10.0) / 10.0);
    let star = icon("star", 16);
    let stars: String = (0..5)
        .map(|i| {
            let kind = if i < full { "full" } else if half && i == full { "half" } else { "empty" };
            let over = if kind == "half" { format!("<span class=\"absolute inset-y-0 left-0 w-1/2 overflow-hidden text-[var(--color-brand)]\">{star}</span>") } else { String::new() };
            format!("<span class=\"rating-stars__star rating-stars__star--{} relative\">{star}{over}</span>", if kind == "half" { "empty" } else { kind })
        })
        .collect();
    let value_html = if hide_value { String::new() } else { format!("<span class=\"rating-stars__value\">{shown}</span>") };
    format!(
        "<div class=\"rating-stars\" role=\"img\" aria-label=\"{}\"><span class=\"rating-stars__icons\" aria-hidden=\"true\">{stars}</span>{value_html}</div>",
        esc(&format!("Rated {shown} out of 5 stars"))
    )
}

/// `ReviewsSummary`.
fn summary(s: &Summary) -> String {
    if s.count == 0 {
        return "<p class=\"m-0 text-muted\">No reviews yet. Bought this? Tell other buyers how it went.</p>".into();
    }
    let top = s.stars.iter().copied().max().unwrap_or(0).max(1);
    let rows: String = [5i64, 4, 3, 2, 1]
        .iter()
        .map(|&n| {
            let c = s.stars.get((n - 1) as usize).copied().unwrap_or(0);
            format!(
                "<li class=\"grid grid-cols-[2rem_1fr_2rem] items-center gap-2 text-sm text-muted\" aria-label=\"{n} stars: {c} reviews\"><span aria-hidden=\"true\">{n}★</span><span class=\"h-2 overflow-hidden rounded-full bg-line\" aria-hidden=\"true\"><span class=\"block h-full rounded-full bg-ink\" style=\"width:{}%\"></span></span><span class=\"text-right tabular-nums\" aria-hidden=\"true\">{c}</span></li>",
                num(c as f64 / top as f64 * 100.0)
            )
        })
        .collect();
    format!(
        "<div class=\"flex flex-col gap-4\"><div class=\"flex items-center gap-3\"><span class=\"font-heading text-5xl leading-none font-bold text-ink tabular-nums\">{}</span><span class=\"flex flex-col gap-1\">{}<span class=\"text-sm text-muted\">Based on {} {}</span></span></div><ul class=\"m-0 flex list-none flex-col gap-2 p-0\">{rows}</ul></div>",
        to_fixed(s.rating, 1),
        rating_stars(s.rating, true),
        s.count,
        if s.count == 1 { "review" } else { "reviews" }
    )
}

/// `name.trim().charAt(0).toUpperCase()`.
fn initial(name: &str) -> String {
    js_trim(name).chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default()
}

/// `ReviewCard` as it first draws (no vote yet).
pub fn card(r: &Review, store_name: &str, show_photos: bool) -> String {
    let mut out = String::from("<article class=\"flex flex-col gap-3 border-t border-line pt-6\"><header class=\"flex flex-wrap items-center gap-x-3 gap-y-1\">");
    out.push_str(&format!(
        "<span class=\"flex size-9 shrink-0 items-center justify-center rounded-full bg-bg text-sm font-semibold text-ink\" aria-hidden=\"true\">{}</span><span class=\"font-medium text-ink\">{}</span>",
        esc(&initial(&r.name)),
        esc(&r.name)
    ));
    if r.verified {
        out.push_str("<span class=\"rounded-sm bg-surface px-2 py-0.5 text-xs font-medium text-ink\">Verified buyer</span>");
    }
    out.push_str(&format!("<span class=\"ml-auto text-xs text-muted\">{}</span></header>", esc(&r.when_label)));
    out.push_str(&rating_stars(r.rating as f64, true));
    if !r.title.is_empty() {
        out.push_str(&format!("<h3 class=\"m-0 text-base font-semibold text-ink\">{}</h3>", esc(&r.title)));
    }
    out.push_str(&format!("<p class=\"m-0 whitespace-pre-line text-ink\">{}</p>", esc(&r.body)));
    if show_photos && !r.photos.is_empty() {
        let alt = esc(&format!("Photo from {}'s review", r.name));
        out.push_str("<div class=\"flex flex-wrap gap-2\">");
        for p in &r.photos {
            out.push_str(&format!(
                "<a href=\"{}\" target=\"_blank\" rel=\"noreferrer\" class=\"block size-20 overflow-hidden rounded-md border border-line transition-[scale] duration-(--duration-press) ease-out active:scale-(--motion-card-press-scale)\"><img src=\"{}\" alt=\"{alt}\" loading=\"lazy\" decoding=\"async\" class=\"size-full object-cover\"/></a>",
                esc(&p.url),
                esc(p.thumb.as_deref().unwrap_or(&p.url))
            ));
        }
        out.push_str("</div>");
    }
    if let Some(reply) = r.reply.as_deref().filter(|s| !s.is_empty()) {
        out.push_str(&format!(
            "<div class=\"rounded-md bg-bg px-4 py-3\"><p class=\"m-0 text-sm font-medium text-ink\">{}</p><p class=\"m-0 mt-1 whitespace-pre-line text-sm text-muted\">{}</p></div>",
            esc(&format!("Reply from {store_name}")),
            esc(reply)
        ));
    }
    out.push_str(&format!(
        "<footer class=\"flex flex-wrap items-center gap-2 text-xs text-muted\"><span>Was this helpful?</span><button type=\"button\" aria-pressed=\"false\" class=\"inline-flex min-h-8 touch-manipulation items-center gap-1 rounded-md px-2 transition-colors hover:text-ink disabled:text-ink\"><span aria-hidden=\"true\">\u{1F44D}</span> <!-- -->{}</button></footer></article>",
        r.helpful
    ));
    out
}

/// `ReviewForm` before anything is typed.
fn form(w: &Widget) -> String {
    let mut out = String::from("<form class=\"flex flex-col gap-5 p-6\" noValidate=\"\"><header class=\"flex items-start gap-3\">");
    if let Some(img) = w.product_image.as_deref().filter(|s| !s.is_empty()) {
        out.push_str(&format!(
            "<img src=\"{}\" alt=\"\" width=\"48\" height=\"48\" loading=\"lazy\" decoding=\"async\" class=\"size-12 shrink-0 rounded-md border border-line object-cover\"/>",
            esc(img)
        ));
    }
    out.push_str(&format!(
        "<div class=\"flex min-w-0 flex-1 flex-col\"><h2 class=\"m-0 text-xl font-semibold text-ink\">Write a review</h2><p class=\"m-0 truncate text-sm text-muted\">{}</p></div><button type=\"button\" aria-label=\"Close\" class=\"flex size-9 touch-manipulation items-center justify-center rounded-md text-muted hover:text-ink\">{}</button></header>",
        esc(&w.product_title),
        icon("close", 16)
    ));
    out.push_str("<fieldset class=\"m-0 flex flex-col gap-1 border-0 p-0\"><legend class=\"mb-2 text-sm font-medium text-ink\">Your rating</legend><div class=\"flex items-center gap-1\">");
    for n in 1..=5 {
        out.push_str(&format!(
            "<label class=\"{STAR_LABEL} text-line\"><input type=\"radio\" class=\"sr-only\" aria-label=\"{n} {}\" name=\"rating\" value=\"{n}\"/>{}</label>",
            if n == 1 { "star" } else { "stars" },
            icon("star", 28)
        ));
    }
    out.push_str("</div><p class=\"m-0 text-sm text-muted\" aria-live=\"polite\">Tap a star</p></fieldset>");
    out.push_str(&format!("<label class=\"{LABEL}\">Title<input maxLength=\"150\" placeholder=\"Sum it up in a few words\" class=\"{FIELD}\" name=\"title\"/></label>"));
    out.push_str(&format!("<label class=\"{LABEL}\">Your review<textarea name=\"body\" required=\"\" rows=\"4\" maxLength=\"5000\" placeholder=\"What did you like? How are you using it?\" class=\"{FIELD}\"></textarea></label>"));
    out.push_str("<div class=\"flex flex-col gap-2\"><span class=\"text-sm font-medium text-ink\">Photos (optional)</span><input type=\"file\" accept=\"image/jpeg,image/png,image/webp\" multiple=\"\" class=\"sr-only\" tabindex=\"-1\"/><div class=\"flex flex-wrap gap-2\"></div><button type=\"button\" class=\"flex min-h-14 w-full touch-manipulation items-center justify-center rounded-md border! border-dashed! border-line! text-sm text-muted transition-colors hover:text-ink\">Add up to 5 photos</button></div>");
    let value = format!(" value=\"{}\"", esc(&w.known_name));
    out.push_str(&format!("<label class=\"{LABEL}\">Your name<input required=\"\" maxLength=\"80\" autoComplete=\"name\" class=\"{FIELD}\" name=\"name\"{value}/><span class=\"font-normal text-muted\">We show your first name and last initial.</span></label>"));
    if !w.email_known {
        out.push_str(&format!("<label class=\"{LABEL}\">Your email<input type=\"email\" required=\"\" autoComplete=\"email\" class=\"{FIELD}\" name=\"email\"/><span class=\"font-normal text-muted\">Never shown. We use it only if we need to reach you about your review.</span></label>"));
    }
    out.push_str("<div hidden=\"\" aria-hidden=\"true\"><input type=\"text\" tabindex=\"-1\" autoComplete=\"off\" name=\"review_website\" value=\"\"/></div>");
    if let Some(order) = w.verified_order {
        out.push_str(&format!(
            "<p class=\"m-0 rounded-md bg-success/10 px-3 py-2.5 text-sm text-success\">You bought this in order #{order}, so your review gets a Verified buyer badge.</p>"
        ));
    }
    out.push_str("<button type=\"submit\" class=\"btn btn--primary w-full\">Send review</button></form>");
    out
}

/// The chips on offer (`chips`), with their filter keys.
fn chips(w: &Widget) -> Vec<(&'static str, String)> {
    let with_photos = w.reviews.iter().filter(|r| !r.photos.is_empty()).count();
    let mut out = vec![("all", "All".to_string())];
    if w.show_photos && with_photos > 0 {
        out.push(("photos", format!("With photos ({with_photos})")));
    }
    out.extend([("five", "5★".to_string()), ("four", "4★".to_string()), ("low", "3★ and below".to_string())]);
    out
}

/// `ReviewsWidget`'s first render.
pub fn widget(w: &Widget) -> String {
    let mut out = String::from("<div class=\"grid grid-cols-1 gap-8 text-left md:grid-cols-[18rem_1fr] md:gap-12\"><div class=\"flex flex-col gap-4\">");
    out.push_str(&summary(&w.summary));
    match w.write.as_str() {
        "open" => out.push_str("<button type=\"button\" class=\"btn btn--secondary w-full\">Write a review</button>"),
        "signin" => out.push_str(&format!("<a class=\"btn btn--secondary w-full\" href=\"{}\" rel=\"nofollow\">Sign in to review</a>", esc(&w.sign_in_url))),
        _ => {}
    }
    if w.only_verified {
        let say = if w.write == "not_buyer" { "Reviews come from customers who bought this product." } else { "Only customers who bought this product can review it." };
        out.push_str(&format!("<p class=\"m-0 text-sm text-muted\">{say}</p>"));
    }
    out.push_str("</div>");
    if !w.reviews.is_empty() {
        out.push_str("<div class=\"flex min-w-0 flex-col gap-4\"><div class=\"flex flex-wrap gap-2\">");
        for (i, (_, label)) in chips(w).iter().enumerate() {
            out.push_str(&format!(
                "<button type=\"button\" aria-pressed=\"{}\" class=\"{CHIP} {}\">{}</button>",
                i == 0,
                if i == 0 { CHIP_ON } else { CHIP_OFF },
                esc(label)
            ));
        }
        out.push_str("</div>");
        for r in w.reviews.iter().take(PAGE) {
            out.push_str(&card(r, &w.store_name, w.show_photos));
        }
        if w.reviews.len() > PAGE {
            out.push_str("<button type=\"button\" class=\"btn btn--secondary self-start\">Show more reviews</button>");
        }
        out.push_str("</div>");
    }
    out.push_str(&format!("<dialog aria-label=\"Write a review\" class=\"{DIALOG}\">{}</dialog></div>", form(w)));
    out
}

/// What the page script needs (`product_reviews_script.js`): the write state, the chips' keys,
/// every card's HTML with what the chips filter on, and the photo tile's close glyph.
pub fn script_data(w: &Widget) -> Json {
    json!({
        "productId": w.product_id,
        "write": w.write,
        "chips": chips(w).iter().map(|(k, _)| *k).collect::<Vec<_>>(),
        "cards": w.reviews.iter().map(|r| json!({
            "id": r.id,
            "rating": r.rating,
            "photos": !r.photos.is_empty(),
            "helpful": r.helpful,
            "html": card(r, &w.store_name, w.show_photos),
        })).collect::<Vec<_>>(),
        "close": icon("close", 12),
    })
}

pub const SCRIPT: &str = include_str!("product_reviews_script.js");
