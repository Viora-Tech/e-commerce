//! The Blocks kit's proof blocks that read the Reviews app (`sections/blocks-kit-social.tsx`):
//! Rating (`kit-rating.tsx`, its huge size `kit-score.tsx`), Review cards (grid, swiping row and
//! the moving wall: `kit-review-cards.tsx`, `kit-review-card.tsx`, `kit-review-wall.tsx`,
//! `kit-wall-card.tsx`), Reviewers (`kit-reviewers.tsx`), Review photos (`kit-review-photos.tsx`
//! over `kit-photo-browser.tsx`) and the Write a review button (`kit-review-write.tsx`).
//!
//! Their reviews are loaded before the page draws (`home_data.rs`, the Reviews app's
//! `storeWidgetReviews`) and put in their props (`reviews`, `total`, `rating`, `count`), as
//! `resolveAllData` does. What their client parts do (the wall's loop copies, the photo slideshow,
//! the score counting up, the review pop-up's product search) is in `home_script.rs`.
use super::html::{attr, bk, button, esc, join, num, s, to_fixed, truthy};
use super::{Cx, Props, Writer};
use crate::pages::render::main_product::html::{icon, js_trim};
use serde_json::{json, Value as Json};

pub fn writer(kind: &str) -> Option<Writer> {
    let defaults: fn() -> Json = match kind {
        "KitRating" => || json!({ "source": "store", "rating": 4.8, "count": 0, "showNumber": true, "showCount": true, "size": "small", "alignment": "left" }),
        "KitReviewCards" => || json!({ "limit": 6, "minRating": 4, "withPhotos": false, "layout": "grid", "columns": 3, "showProduct": true, "showPhoto": false, "reviews": [] }),
        "KitReviewers" => || json!({ "limit": 6 }),
        "KitReviewPhotos" => || json!({ "limit": 10, "address": "" }),
        "KitReviewWrite" => || {
            json!({
                "label": WRITE_LABEL, "title": "Which product are you reviewing?", "placeholder": "Type the product name",
                "note": "You will land on that product, at its reviews. Photos welcome.", "variant": "dark", "caps": false, "phoneFull": false,
            })
        },
        _ => return None,
    };
    Some(Writer { defaults, own: true, render })
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "KitRating" => rating(p, out),
        "KitReviewCards" => review_cards(p, out),
        "KitReviewers" => reviewers(p, out),
        "KitReviewPhotos" => review_photos(p, out),
        "KitReviewWrite" => review_write(p, out),
        _ => cx.skip(kind),
    }
}

const WRITE_LABEL: &str = "Write a review";
const VERIFIED: &str = "Verified buyer";
const HINT: &str = "Sample reviews. Published reviews from the Reviews app show here.";

/// A number prop as `Number.isFinite` reads it (strings are not numbers).
fn finite(v: Option<&Json>) -> Option<f64> {
    v.and_then(Json::as_f64).filter(|x| x.is_finite())
}

/// JS `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `copy.rating.label`.
fn rated(n: &str) -> String {
    format!("Rated {n} out of 5")
}

/// `n.toLocaleString('en-IN')` for a whole number.
pub(super) fn en_in(v: f64) -> String {
    super::browse::en_in(v)
}

// ---- Stars ----

/// `KitStars`: five stars, full, half or empty; `label` is read out.
fn stars(rating: f64, size: u32, label: &str) -> String {
    let rounded = js_round(rating.max(0.0).min(5.0) * 2.0) / 2.0;
    let full = rounded.floor();
    let half = rounded > full;
    let star = icon("star", size);
    let mut h = format!("<span role=\"img\" aria-label=\"{}\" class=\"inline-flex items-center gap-0.5\">", esc(label));
    for i in 0..5 {
        let i = f64::from(i);
        h.push_str(&format!("<span aria-hidden=\"true\" class=\"relative inline-flex {}\">{star}", if i < full { "text-(--primary)" } else { "text-(--border)" }));
        if half && i == full {
            h.push_str(&format!("<span class=\"absolute inset-y-0 left-0 w-1/2 overflow-hidden text-(--primary)\">{star}</span>"));
        }
        h.push_str("</span>");
    }
    h.push_str("</span>");
    h
}

// ---- Rating ----

mod score {
    pub const BOX: &str = "flex flex-col items-center gap-2 text-center";
    pub const LINE: &str = "flex items-baseline gap-2 font-(family-name:--font-heading) leading-none font-bold";
    pub const NUMBER: &str = "bg-[linear-gradient(135deg,var(--foreground)_30%,var(--primary))] bg-clip-text text-[clamp(4rem,10vw,7.5rem)] tracking-[-0.03em] text-transparent tabular-nums";
    pub const OUT_OF: &str = "text-[clamp(1.375rem,3vw,2.125rem)] text-(--muted-foreground)";
    pub const STARS: &str = "relative inline-block text-[1.625rem] leading-none tracking-[0.25rem]";
    pub const STARS_BASE: &str = "text-(--border)";
    pub const STARS_FILL: &str = "absolute inset-y-0 left-0 overflow-hidden whitespace-nowrap text-[#f5b301]";
    pub const PART: &str = "flex flex-col items-start gap-2 text-left";
    pub const GIANT: &str = "text-[clamp(5rem,3rem+8vw,11rem)] tracking-[-0.05em] text-(--foreground) tabular-nums leading-none";
    pub const PART_COUNT: &str = "m-0! text-[0.9375rem] text-(--muted-foreground)";
    pub const COUNT: &str = "mt-2! mb-0! text-[0.9375rem] text-(--muted-foreground)";
}

fn rating(p: &Props, out: &mut String) {
    let value = finite(p.get("rating")).map(|r| r.max(0.0).min(5.0)).unwrap_or(0.0);
    if value <= 0.0 {
        return;
    }
    let shown = to_fixed(value, 1);
    let label = rated(&shown);
    let count = match p.get("count") {
        Some(Json::Number(n)) => n.as_f64().unwrap_or(0.0),
        _ => 0.0,
    };
    let counted = if truthy(p, "showCount") && count > 0.0 {
        match s(p, "countText").filter(|t| !js_trim(t).is_empty()) {
            Some(t) => t.replace("[count]", &en_in(count)),
            None => format!("From {} {}", en_in(count), if count == 1.0 { "review" } else { "reviews" }),
        }
    } else {
        String::new()
    };
    let id = attr("data-block-id", s(p, "id"));
    let show_number = truthy(p, "showNumber");
    let center = s(p, "alignment") == Some("center");
    let number: f64 = shown.parse().unwrap_or(0.0);
    match s(p, "size") {
        Some("huge") => score_html(&id, number, show_number, &counted, s(p, "part").or(if p.get("part").is_some_and(|v| !v.is_null()) { Some("?") } else { None }), out),
        Some("big") => {
            out.push_str(&format!("<div{id} class=\"{}\">", esc(&join(&["flex flex-col gap-2", if center { "items-center text-center" } else { "" }]))));
            if show_number {
                out.push_str(&format!(
                    "<p class=\"font-(family-name:--font-heading) text-6xl text-(--foreground) leading-none\">{}<span class=\"text-2xl {}\"> <!-- -->/ 5</span></p>",
                    esc(&shown),
                    bk::MUTED
                ));
            }
            out.push_str(&stars(number, 22, &label));
            if !counted.is_empty() {
                out.push_str(&format!("<p class=\"text-sm {}\">{}</p>", bk::MUTED, esc(&counted)));
            }
            out.push_str("</div>");
        }
        _ => {
            out.push_str(&format!("<div{id} class=\"{}\">", esc(&join(&["flex items-center gap-2 text-sm", if center { "justify-center" } else { "" }]))));
            out.push_str(&stars(number, 16, &label));
            if show_number {
                out.push_str(&format!("<span class=\"text-(--foreground)\">{}</span>", esc(&shown)));
            }
            if !counted.is_empty() {
                out.push_str(&format!("<span class=\"{}\">{}</span>", bk::MUTED, esc(&counted)));
            }
            out.push_str("</div>");
        }
    }
}

/// `KitScore`: the headline score counting up over gold stars, whole or in parts. `part` is None
/// when not saved (`'all'`).
fn score_html(id: &str, rating: f64, show_number: bool, line: &str, part: Option<&str>, out: &mut String) {
    let shown = to_fixed(rating, 1);
    let stars = "★★★★★";
    let split = matches!(part, Some("number") | Some("stars"));
    let is_stars = part == Some("stars");
    let is_number = part == Some("number");
    out.push_str(&format!("<div{id} class=\"{}\">", if split { score::PART } else { score::BOX }));
    if is_stars {
        out.push_str("<div aria-hidden=\"true\"");
    } else {
        out.push_str(&format!("<div role=\"img\" aria-label=\"{}\"", esc(&rated(&shown))));
    }
    out.push_str(&format!(" class=\"{}\">", if split { score::PART } else { "flex flex-col items-center gap-2" }));
    if show_number && !is_stars {
        out.push_str(&format!(
            "<span aria-hidden=\"true\" class=\"{}\"><span class=\"{}\">{}</span><span class=\"{}\">/ 5</span></span>",
            score::LINE,
            if split { score::GIANT } else { score::NUMBER },
            esc(&shown),
            score::OUT_OF
        ));
    }
    if !is_number {
        out.push_str(&format!(
            "<span aria-hidden=\"true\" class=\"{}\"><span class=\"{}\">{stars}</span><span class=\"{}\" style=\"width:{}%\">{stars}</span></span>",
            score::STARS,
            score::STARS_BASE,
            esc(score::STARS_FILL),
            num(rating / 5.0 * 100.0)
        ));
    }
    out.push_str("</div>");
    if !line.is_empty() && !is_number {
        out.push_str(&format!("<p class=\"{}\">{}</p>", if split { score::PART_COUNT } else { score::COUNT }, esc(line)));
    }
    out.push_str("</div>");
}

// ---- Review cards ----

/// A `StoreReviewCard`'s parts the cards read.
struct Review<'a> {
    rating: f64,
    title: &'a str,
    body: &'a str,
    name: &'a str,
    verified: bool,
    product: Option<(&'a str, &'a str)>,
    photo: Option<&'a str>,
    photo_set: Option<&'a str>,
    photos: Vec<&'a str>,
}

fn review_of(r: &Json) -> Review<'_> {
    let st = |k: &str| r.get(k).and_then(Json::as_str).unwrap_or("");
    let photos: Vec<&str> = r.get("photos").and_then(Json::as_array).map(|a| a.iter().filter_map(Json::as_str).collect()).unwrap_or_default();
    Review {
        rating: r.get("rating").and_then(Json::as_f64).unwrap_or(0.0),
        title: st("title"),
        body: st("body"),
        name: st("name"),
        verified: r.get("verified") == Some(&Json::Bool(true)),
        product: r.get("product").filter(|p| p.is_object()).map(|p| (p.get("title").and_then(Json::as_str).unwrap_or(""), p.get("handle").and_then(Json::as_str).unwrap_or(""))),
        photo: photos.first().copied(),
        photo_set: r.pointer("/photoSets/0").and_then(Json::as_str),
        photos,
    }
}

/// The editor's stand-in cards (`SAMPLES`), drawn only while editing; never on the shop.
fn reviews_of(p: &Props) -> Vec<Review<'_>> {
    p.get("reviews").and_then(Json::as_array).map(|a| a.iter().map(review_of).collect()).unwrap_or_default()
}

fn review_card(r: &Review<'_>, show_product: bool, show_photo: bool) -> String {
    let mut h = String::from("<article class=\"flex h-full flex-col gap-3 rounded-(--radius) border-(length:--border-width) border-(--border) bg-(--background) p-5\">");
    if let (true, Some(photo)) = (show_photo, r.photo) {
        h.push_str(&format!(
            "<img src=\"{}\"{} sizes=\"(min-width: 48rem) 30rem, 100vw\" alt=\"\" loading=\"lazy\" class=\"aspect-square w-full rounded-[calc(var(--radius)*0.75)] object-cover\"/>",
            esc(photo),
            attr("srcSet", r.photo_set)
        ));
    }
    h.push_str(&stars(r.rating, 16, &rated(&num(r.rating))));
    if !r.title.is_empty() {
        h.push_str(&format!("<h3 class=\"font-(family-name:--font-heading) text-base text-(--foreground)\">{}</h3>", esc(r.title)));
    }
    h.push_str(&format!("<p class=\"line-clamp-5 text-sm {}\">{}</p>", bk::BODY, esc(r.body)));
    h.push_str(&format!("<div class=\"mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-xs {}\"><span class=\"text-(--foreground)\">{}</span>", bk::MUTED, esc(r.name)));
    if r.verified {
        h.push_str(&format!("<span class=\"inline-flex items-center gap-1\">{}{VERIFIED}</span>", icon("check", 12)));
    }
    if let (true, Some((title, _))) = (show_product, r.product) {
        h.push_str(&format!("<span>· <!-- -->{}</span>", esc(title)));
    }
    h.push_str("</div></article>");
    h
}

mod wall {
    const MOVE: &str = "motion-safe:animate-[marquee_var(--wall-time)_linear_infinite] [--gap:0rem]";
    const RISE: &str = "motion-safe:animate-[marquee-vertical_var(--wall-time)_linear_infinite] [--gap:0rem]";
    pub const ROWS: &str = "grid gap-4 [mask-image:linear-gradient(90deg,transparent,#000_6%,#000_94%,transparent)] max-md:mx-[calc(50%_-_50vw)]! max-md:w-screen md:hidden";
    pub const ROW: &str = "group/row flex overflow-hidden motion-reduce:overflow-x-auto";
    pub fn row_cards() -> String {
        format!("flex shrink-0 items-stretch gap-4 pr-4 group-focus-within/row:[animation-play-state:paused] group-hover/row:[animation-play-state:paused] {MOVE}")
    }
    pub const ROW_CARD: &str = "w-[min(78vw,20rem)]";
    pub const STAGE: &str = "group/wall flex h-[35rem] items-center justify-center overflow-hidden [mask-composite:intersect] [mask-image:linear-gradient(to_bottom,transparent,#000_18%,#000_82%,transparent),linear-gradient(to_right,transparent,#000_14%,#000_86%,transparent)] [perspective:56.25rem] max-md:hidden";
    pub const PLANE: &str = "flex gap-4 [transform-style:preserve-3d] [transform:translateX(-2.5rem)_translateZ(-5rem)_rotateX(18deg)_rotateY(-10deg)_rotateZ(16deg)]";
    pub const COLUMN: &str = "h-[55rem] overflow-hidden";
    pub fn column_cards() -> String {
        format!("flex flex-col gap-4 pb-4 group-hover/wall:[animation-play-state:paused] {RISE}")
    }
    pub const BACK: &str = "[animation-direction:reverse]";
}

mod wall_card {
    pub const ROOT: &str = "flex flex-col overflow-hidden rounded-(--radius) border border-solid border-(--border) bg-(--background) text-(--foreground) transition-[border-color,transform] duration-300 hover:border-(--foreground) motion-safe:hover:-translate-y-0.5";
    pub const RAISED: &str = "[&]:rounded-[calc(var(--radius)*1.5)] [&]:bg-(--muted) shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.05),0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]";
    pub const BIG: &str = "h-full gap-3 p-6";
    pub const SMALL: &str = "w-[14.375rem] gap-2 p-4";
    pub const PHOTO: &str = "max-w-none! border-b border-solid border-(--border) object-cover";
    pub const PHOTO_BIG: &str = "-mx-6! -mt-6! mb-0! h-40! w-[calc(100%+3rem)]!";
    pub const PHOTO_SMALL: &str = "-mx-4! -mt-4! mb-0! h-[6.875rem]! w-[calc(100%+2rem)]!";
    pub const STARS: &str = "flex h-4 items-center gap-1 text-sm font-medium";
    pub const TITLE: &str = "m-0! font-(family-name:--font-heading) text-base! leading-tight! font-medium! uppercase";
    pub const BODY: &str = "m-0! leading-[1.6] text-(--muted-foreground)";
    pub const BODY_BIG: &str = "line-clamp-5 text-sm";
    pub const BODY_SMALL: &str = "line-clamp-4 text-[0.8125rem]";
    pub const FOOT: &str = "mt-auto! flex items-center gap-3 border-t border-solid border-(--border) pt-3";
    pub const AVATAR: &str = "grid size-8 flex-none place-items-center rounded-full bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] text-[0.8125rem] font-bold uppercase";
    pub const WHO: &str = "grid min-w-0 gap-px";
    pub const NAME: &str = "truncate text-sm leading-normal font-semibold";
    pub const VERIFIED: &str = "inline-flex items-center gap-1 text-xs leading-normal text-(--muted-foreground) [&amp;_svg]:text-(--primary)";
    pub const PRODUCT: &str = "block truncate text-[0.78125rem] leading-7 text-(--muted-foreground)! no-underline hover:text-(--foreground)! hover:underline";
}

/// JS `charAt(0)`: the first UTF-16 unit (the first character for every name met here).
fn first_char(v: &str) -> String {
    v.chars().next().filter(|c| c.len_utf16() == 1).map(String::from).unwrap_or_default()
}

/// `KitWallCard`.
fn wall_card(r: &Review<'_>, show_product: bool, show_photo: bool, small: bool, raised: bool) -> String {
    use wall_card as w;
    let mut h = format!("<article class=\"{}\">", esc(&join(&[w::ROOT, if raised { w::RAISED } else { "" }, if small { w::SMALL } else { w::BIG }])));
    if let (true, Some(photo)) = (show_photo, r.photo) {
        h.push_str(&format!(
            "<img src=\"{}\"{} sizes=\"{}\" alt=\"\" loading=\"lazy\" decoding=\"async\" class=\"{}\"/>",
            esc(photo),
            attr("srcSet", r.photo_set),
            if small { "15rem" } else { "20rem" },
            esc(&join(&[w::PHOTO, if small { w::PHOTO_SMALL } else { w::PHOTO_BIG }]))
        ));
    }
    h.push_str(&format!("<div class=\"{}\">{}<span aria-hidden=\"true\">{}</span></div>", w::STARS, stars(r.rating, 16, &rated(&num(r.rating))), num(r.rating)));
    if !r.title.is_empty() {
        h.push_str(&format!("<h3 class=\"{}\">{}</h3>", w::TITLE, esc(r.title)));
    }
    h.push_str(&format!("<p class=\"{}\">{}</p>", esc(&join(&[w::BODY, if small { w::BODY_SMALL } else { w::BODY_BIG }])), esc(r.body)));
    h.push_str(&format!(
        "<footer class=\"{}\"><span aria-hidden=\"true\" class=\"{}\">{}</span><span class=\"{}\"><span class=\"{}\">{}</span>",
        w::FOOT,
        esc(w::AVATAR),
        esc(&first_char(js_trim(r.name))),
        w::WHO,
        w::NAME,
        esc(r.name)
    ));
    if r.verified {
        h.push_str(&format!("<span class=\"{}\">{}{VERIFIED}</span>", w::VERIFIED, icon("check", 10)));
    }
    h.push_str("</span></footer>");
    if let (false, true, Some((title, handle))) = (small, show_product, r.product) {
        h.push_str(&format!("<a href=\"/products/{}\" class=\"{}\">{}</a>", esc(handle), esc(w::PRODUCT), esc(title)));
    }
    h.push_str("</article>");
    h
}

fn review_cards(p: &Props, out: &mut String) {
    let reviews = reviews_of(p);
    // The editor's samples never show on the shop.
    if reviews.is_empty() {
        return;
    }
    let show_product = truthy(p, "showProduct");
    let show_photo = truthy(p, "showPhoto");
    let id = attr("data-block-id", s(p, "id"));
    if s(p, "layout") == Some("wall") {
        let raised = truthy(p, "raised");
        let cards = |half: usize, small: bool| -> String {
            reviews
                .iter()
                .enumerate()
                .filter(|(i, _)| i % 2 == half)
                .map(|(_, r)| format!("<div{}>{}</div>", if small { String::new() } else { format!(" class=\"{}\"", wall::ROW_CARD) }, wall_card(r, show_product, show_photo, small, raised)))
                .collect()
        };
        let odd = (cards(0, false), cards(0, true));
        let even = if reviews.len() > 1 { (cards(1, false), cards(1, true)) } else { odd.clone() };
        let speed = match p.get("speed") {
            Some(Json::Number(x)) => x.as_f64().filter(|v| *v != 0.0 && !v.is_nan()).unwrap_or(70.0),
            Some(Json::String(t)) => js_trim(t).parse::<f64>().ok().filter(|v| *v != 0.0 && !v.is_nan()).unwrap_or(70.0),
            Some(Json::Bool(true)) => 1.0,
            _ => 70.0,
        };
        let speed = speed.min(240.0).max(10.0);
        let time = |slower: f64| format!("--wall-time:{}s", num(speed * slower));
        out.push_str(&format!("<div{id} class=\"w-full min-w-0\"><div class=\"w-full\"><div class=\"{}\"><div class=\"{}\">", esc(wall::STAGE), esc(wall::PLANE)));
        let column = |cards: &str, back: bool, slow: bool, first: bool| -> String {
            let class = join(&[&wall::column_cards(), if back { wall::BACK } else { "" }]);
            let inner = if first { format!("<div class=\"{}\">{cards}</div>", esc(&class)) } else { String::new() };
            format!("<div class=\"{}\" style=\"{}\">{inner}</div>", wall::COLUMN, time(if slow { 1.3 } else { 1.0 }))
        };
        out.push_str(&column(&odd.1, false, false, true));
        out.push_str(&column(&even.1, true, false, false));
        out.push_str(&column(&odd.1, false, true, false));
        out.push_str(&column(&even.1, true, true, false));
        out.push_str(&format!("</div></div><div class=\"{}\">", esc(wall::ROWS)));
        let row = |cards: &str, back: bool| -> String {
            let class = join(&[&wall::row_cards(), if back { wall::BACK } else { "" }]);
            format!("<div class=\"{}\" style=\"{}\"><div class=\"{}\">{cards}</div></div>", wall::ROW, time(if back { 1.15 } else { 1.0 }), esc(&class))
        };
        out.push_str(&row(&odd.0, false));
        out.push_str(&row(&even.0, true));
        out.push_str("</div></div></div>");
        return;
    }
    let list = if s(p, "layout") == Some("row") {
        "flex snap-x snap-mandatory gap-4 overflow-x-auto [scrollbar-width:none] [&amp;&gt;*]:w-[min(20rem,80%)] [&amp;&gt;*]:shrink-0 [&amp;&gt;*]:snap-start".to_string()
    } else {
        let cols = match p.get("columns").and_then(Json::as_f64) {
            Some(c) if c == 2.0 => "md:grid-cols-2",
            Some(c) if c == 4.0 => "md:grid-cols-4",
            _ => "md:grid-cols-3",
        };
        format!("grid grid-cols-1 gap-4 {cols}")
    };
    out.push_str(&format!("<div{id} class=\"w-full\"><div class=\"{list}\">"));
    for r in &reviews {
        out.push_str(&review_card(r, show_product, show_photo));
    }
    out.push_str("</div></div>");
    let _ = HINT;
}

// ---- Reviewers ----

mod who {
    pub const ROW: &str = "flex justify-center max-md:overflow-x-clip";
    pub const LEFT: &str = "flex justify-start max-md:overflow-x-clip";
    pub const ITEM: &str = "group/who relative -ml-2! grid size-10 cursor-default place-items-center rounded-full! border-2! border-solid! border-(--background)! p-0! text-sm! font-bold! first:ml-0! hover:z-2 focus-visible:z-2 motion-safe:transition-transform motion-safe:hover:-translate-y-1 motion-safe:hover:scale-[1.08]";
    pub const PERSON: &str = "text-white!";
    pub const MORE: &str = "bg-[color-mix(in_srgb,var(--foreground)_18%,var(--background))] text-xs! text-(--foreground)";
    pub const TIP: &str = "pointer-events-none absolute bottom-[calc(100%+0.625rem)] left-1/2 z-3 -translate-x-1/2 translate-y-1.5 rounded-lg bg-(--foreground) px-2.5 py-1.5 text-center text-xs leading-[1.3] font-medium whitespace-nowrap text-(--background) opacity-0 group-hover/who:translate-y-0 group-hover/who:opacity-100 group-focus-visible/who:translate-y-0 group-focus-visible/who:opacity-100 motion-safe:transition-[opacity,translate]";
    pub const TIP_NAME: &str = "block text-[0.8125rem] font-bold";
}

fn reviewers(p: &Props, out: &mut String) {
    let reviews = reviews_of(p);
    if reviews.is_empty() {
        return;
    }
    let total = p.get("total").and_then(Json::as_f64).unwrap_or(0.0);
    let more = total - reviews.len() as f64;
    out.push_str(&format!("<div{} class=\"{}\">", attr("data-block-id", s(p, "id")), if s(p, "alignment") == Some("left") { who::LEFT } else { who::ROW }));
    for (i, r) in reviews.iter().enumerate() {
        let initial: String = first_char(js_trim(r.name)).to_uppercase();
        let mut tip = vec![format!("{}★", num(r.rating))];
        if let Some((title, _)) = r.product.filter(|(t, _)| !t.is_empty()) {
            tip.push(title.to_string());
        }
        out.push_str(&format!(
            "<button type=\"button\" class=\"{} {}\" style=\"background:hsl({} 45% 45%)\"><span aria-hidden=\"true\">{}</span><span class=\"{}\"><b class=\"{}\">{}</b>{}</span></button>",
            esc(who::ITEM),
            who::PERSON,
            ((i + 1) * 53) % 360,
            esc(&initial),
            esc(who::TIP),
            who::TIP_NAME,
            esc(r.name),
            esc(&tip.join(" · "))
        ));
    }
    if more > 0.0 {
        out.push_str(&format!("<span class=\"{} {}\">+{}</span>", esc(who::ITEM), esc(who::MORE), num(more)));
    }
    out.push_str("</div>");
}

// ---- Review photos ----

mod browser {
    pub const RAISED: &str = "rounded-[calc(var(--radius)*2)]! bg-(--muted)!";
    pub const BOX: &str = "w-full overflow-hidden rounded-[0.875rem] border border-solid border-(--border) bg-(--background) shadow-[0_1.875rem_3.75rem_-2.1875rem_rgb(0_0_0/55%)]";
    pub const BAR: &str = "grid h-11 grid-cols-[auto_1fr_auto] items-center gap-4 border-b border-solid border-(--border) bg-[color-mix(in_srgb,var(--foreground)_4%,var(--background))] px-4";
    pub const DOT: &str = "size-[0.6875rem] rounded-full bg-[color-mix(in_srgb,var(--foreground)_16%,transparent)]";
    pub const ADDRESS: &str = "inline-flex h-7 w-[min(100%,20rem)] items-center justify-center gap-1.5 justify-self-center rounded-lg bg-[color-mix(in_srgb,var(--foreground)_7%,transparent)] text-xs text-(--muted-foreground)";
    pub const COUNT: &str = "min-w-11 text-right text-xs text-(--muted-foreground) tabular-nums";
    pub const SCREEN: &str = "relative aspect-[4/3] cursor-pointer overflow-hidden bg-(--muted)";
    pub const SLIDE: &str = "invisible absolute inset-0 m-0! opacity-0 motion-safe:transition-[opacity,visibility] motion-safe:duration-[800ms] data-active:visible data-active:opacity-100";
    pub const IMAGE: &str = "size-full! object-cover motion-safe:group-data-active/slide:animate-[kit-settle_6s_ease-out_both]";
    pub const CAPTION: &str = "absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-x-3 gap-y-1 bg-linear-to-b from-transparent to-black/72 px-6 pt-12 pb-4 text-sm text-white";
    pub const STARS: &str = "tracking-[0.125rem] text-[#f5b301]";
    pub const NAME: &str = "font-bold";
    pub const PRODUCT: &str = "basis-full text-[0.8125rem] text-white/80! underline underline-offset-[0.1875rem]";
    pub const PROGRESS: &str = "relative -mt-[0.1875rem]! h-[0.1875rem] bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]";
    pub const FILL: &str = "block size-full origin-left scale-x-0 bg-(--primary) motion-safe:animate-[kit-fill_var(--photo-time,4.5s)_linear_both]";
}

fn review_photos(p: &Props, out: &mut String) {
    let reviews = reviews_of(p);
    // `slice(0, Math.max(1, limit))`: a limit that is not a number keeps none.
    let limit = match p.get("limit") {
        Some(Json::Number(x)) => x.as_f64().unwrap_or(f64::NAN).max(1.0),
        _ => f64::NAN,
    };
    let keep = if limit.is_nan() { 0 } else { limit.trunc() as usize };
    let slides: Vec<(&Review<'_>, &str)> = reviews.iter().flat_map(|r| r.photos.iter().map(move |ph| (r, *ph))).take(keep).collect();
    if slides.is_empty() {
        return;
    }
    let seconds = p.get("seconds").and_then(Json::as_f64).filter(|x| *x > 0.0);
    let address = s(p, "address").unwrap_or("");
    out.push_str(&format!(
        "<div{} class=\"w-full\"><div class=\"{}\"{}>",
        attr("data-block-id", s(p, "id")),
        if truthy(p, "raised") { format!("{} {}", browser::BOX, esc(browser::RAISED)) } else { browser::BOX.to_string() },
        seconds.map(|x| format!(" style=\"--photo-time:{}s\"", num(x.min(60.0)))).unwrap_or_default()
    ));
    out.push_str(&format!(
        "<div aria-hidden=\"true\" class=\"{}\"><span class=\"flex gap-[0.4375rem]\"><i class=\"{d}\"></i><i class=\"{d}\"></i><i class=\"{d}\"></i></span><span class=\"{}\">{}{}</span><span class=\"{}\">1 / {}</span></div><div class=\"{}\">",
        browser::BAR,
        browser::ADDRESS,
        icon("shield", 12),
        if address.is_empty() { "/reviews".to_string() } else { esc(address) },
        browser::COUNT,
        slides.len(),
        browser::SCREEN,
        d = browser::DOT
    ));
    for (i, (r, photo)) in slides.iter().enumerate() {
        let alt = match r.product {
            Some((t, _)) if !t.is_empty() => format!("Photo from {}'s review of {t}", r.name),
            _ => format!("Photo from {}'s review", r.name),
        };
        out.push_str(&format!(
            "<figure{} class=\"group/slide {}\"><img src=\"{}\" alt=\"{}\" loading=\"lazy\" decoding=\"async\" class=\"{}\"/><figcaption class=\"{}\"><span aria-hidden=\"true\" class=\"{}\">{}</span><span class=\"{}\">{}</span>",
            if i == 0 { " data-active=\"\"" } else { "" },
            browser::SLIDE,
            esc(photo),
            esc(&alt),
            browser::IMAGE,
            browser::CAPTION,
            browser::STARS,
            "★".repeat(r.rating.max(0.0) as usize),
            browser::NAME,
            esc(r.name)
        ));
        if let Some((title, handle)) = r.product {
            out.push_str(&format!("<a href=\"/products/{}\" class=\"{}\">{}</a>", esc(handle), browser::PRODUCT, esc(title)));
        }
        out.push_str("</figcaption></figure>");
    }
    out.push_str(&format!("</div><div aria-hidden=\"true\" class=\"{}\"><span class=\"{}\"></span></div></div></div>", browser::PROGRESS, browser::FILL));
}

// ---- Write a review ----

mod write {
    pub const DIALOG: &str = "fixed inset-0 m-auto! h-fit max-h-[min(40rem,calc(100svh-3rem))] w-[min(35rem,calc(100vw-2rem))] rounded-[calc(var(--radius)*1.5)] border border-solid border-(--border) bg-(--background) p-0! text-(--foreground) shadow-[0_1.875rem_5rem_-1.875rem_rgb(0_0_0/60%)] backdrop:bg-[rgb(10_10_12/55%)] backdrop:backdrop-blur-xs";
    pub const PANEL: &str = "relative grid gap-3 p-8";
    pub const CLOSE: &str = "absolute top-3 right-3 grid size-9 cursor-pointer place-items-center rounded-full border-0! bg-transparent! text-inherit! hover:bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]!";
    pub const EYEBROW: &str = "m-0! text-xs font-bold tracking-[0.12em] text-(--primary) uppercase";
    pub const TITLE: &str = "mt-0! mb-2! font-(family-name:--font-heading) text-2xl! leading-tight!";
    pub const FIELD: &str = "flex items-center gap-2 rounded-full border border-solid border-(--border) px-4 text-(--muted-foreground) focus-within:border-(--primary)";
    pub const INPUT: &str = "h-12! min-w-0 flex-1 border-0! bg-transparent! p-0! text-base! text-(--foreground)! shadow-none! outline-none!";
    pub const RESULTS: &str = "m-0! grid max-h-80 list-none gap-1 overflow-y-auto p-0!";
    pub const NOTE: &str = "m-0! text-sm text-(--muted-foreground)";
}

/// `BUTTON[variant] ?? BUTTON.dark`.
fn write_variant(v: &str) -> &'static str {
    match v {
        "base" => button::BASE,
        "default" | "raised" | "quiet" | "clear" | "bar" | "outline" | "dark" | "line" | "link" => button::variant(v),
        "barKey" => button::BAR_KEY,
        "large" => button::LARGE,
        "caps" => button::CAPS,
        "glow" => button::GLOW,
        _ => button::DARK,
    }
}

fn review_write(p: &Props, out: &mut String) {
    let label = s(p, "label").unwrap_or("");
    if js_trim(label).is_empty() {
        return;
    }
    let variant = s(p, "variant").unwrap_or("");
    let mut classes = vec![button::BASE, write_variant(variant)];
    if variant != "raised" && variant != "quiet" {
        classes.push(button::LARGE);
    }
    classes.push("cursor-pointer text-sm!");
    if truthy(p, "caps") {
        classes.push(button::CAPS);
    }
    let phone_full = truthy(p, "phoneFull");
    if phone_full {
        classes.push("max-md:w-full");
    }
    let title = s(p, "title").unwrap_or("");
    let placeholder = s(p, "placeholder");
    let note = s(p, "note").unwrap_or("");
    out.push_str(&format!(
        "<div{} class=\"{}\"><button type=\"button\" class=\"{}\">{}</button><dialog aria-label=\"{}\" class=\"{}\"><div class=\"{}\"><button type=\"button\" aria-label=\"Close\" class=\"{}\">{}</button><p class=\"{}\">{}</p>",
        attr("data-block-id", s(p, "id")),
        if phone_full { "flex max-md:w-full" } else { "flex" },
        esc(&classes.join(" ")),
        esc(label),
        esc(if title.is_empty() { label } else { title }),
        esc(write::DIALOG),
        write::PANEL,
        esc(write::CLOSE),
        icon("close", 18),
        esc(write::EYEBROW),
        esc(label)
    ));
    if !title.is_empty() {
        out.push_str(&format!("<h2 class=\"{}\">{}</h2>", esc(write::TITLE), esc(title)));
    }
    out.push_str(&format!(
        "<div class=\"{}\">{}<input type=\"search\" autoComplete=\"off\" aria-label=\"Search products\"{} class=\"{}\" value=\"\"/></div><ul aria-live=\"polite\" class=\"{}\"><li class=\"p-3 {}\">Start typing to find your product.</li></ul>",
        write::FIELD,
        icon("search", 18),
        attr("placeholder", placeholder),
        esc(write::INPUT),
        esc(write::RESULTS),
        esc(write::NOTE)
    ));
    if !note.is_empty() {
        out.push_str(&format!("<p class=\"{}\">{}</p>", esc(write::NOTE), esc(note)));
    }
    out.push_str("</div></dialog></div>");
}
