//! The footer group's Zero Drift sections: `MobileDock` (mobile-dock.tsx), `SignupPopup`
//! (signup-popup.tsx + signup-popup-body.tsx, server markup only: hidden until `script` opens it)
//! and `CookieBanner` (drawn by Next as `<ConsentManager>`, a client island whose server HTML is
//! empty: nothing here either).
use super::html::{esc, s};
use super::{CardProduct, Cx, Props, Writer};
use crate::pages::render::main_product::html::{has_copy, icon, is_icon_name, js_trim, safe_href};
use crate::pages::render::own::picture;
use serde_json::{json, Value as Json};

pub fn writer(kind: &str) -> Option<Writer> {
    match kind {
        "MobileDock" => Some(Writer {
            defaults: || {
                json!({ "links": [
                    { "icon": "bag", "label": "Shop", "url": "/collections/all" },
                    { "icon": "search", "label": "Search", "url": "/search" },
                    { "icon": "heart", "label": "Wishlist", "url": "/pages/wishlist" },
                    { "icon": "user", "label": "Account", "url": "/account" }
                ] })
            },
            own: true,
            render,
        }),
        "SignupPopup" => Some(Writer { defaults: popup_defaults, own: true, render }),
        "CookieBanner" => Some(Writer { defaults: || json!({}), own: true, render }),
        _ => None,
    }
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "MobileDock" => dock(p, cx, out),
        "SignupPopup" => popup(p, cx, out),
        // `<ConsentManager>` writes no server HTML; the plain page's own consent island asks.
        "CookieBanner" => {}
        _ => cx.skip(kind),
    }
}

// ---- Mobile dock ----

fn dock(p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(chrome) = cx.page.chrome else {
        cx.skip("MobileDock:no-chrome");
        return;
    };
    let tight = p.get("tight") == Some(&Json::Bool(true));
    let count = chrome.base.cart_count.max(0);
    out.push_str(&format!("<nav class=\"mobile-dock{}\" aria-label=\"Quick links\"><ul class=\"mobile-dock__list\">", if tight { " mobile-dock--tight" } else { "" }));
    let links = p.get("links").and_then(Json::as_array).cloned().unwrap_or_default();
    let mut kept = 0;
    for l in &links {
        // `hasCopy(label)` then the first four (`maxLinks`).
        let label = match l.get("label") {
            Some(Json::String(t)) if has_copy(t) => t.clone(),
            Some(Json::String(_)) | None | Some(Json::Null) | Some(Json::Bool(false)) => continue,
            Some(_) => {
                cx.skip("MobileDock:label");
                return;
            }
        };
        if kept == 4 {
            break;
        }
        kept += 1;
        let Some(href) = l.get("url").and_then(Json::as_str).and_then(safe_href) else { continue };
        let name = l.get("icon").and_then(Json::as_str).filter(|n| is_icon_name(n)).unwrap_or("search");
        out.push_str(&format!(
            "<li class=\"mobile-dock__item\"><a href=\"{}\" class=\"mobile-dock__link\"><span class=\"mobile-dock__icon\">{}</span><span class=\"mobile-dock__label text-caption\">{}</span></a></li>",
            esc(&href),
            icon(name, 22),
            esc(&label)
        ));
    }
    out.push_str(&format!(
        "<li class=\"mobile-dock__item\"><a href=\"/cart\" class=\"mobile-dock__link\"><span class=\"mobile-dock__icon\">{}{}</span><span class=\"mobile-dock__label text-caption\">Cart</span><span class=\"visually-hidden\">{count} {} in cart</span></a></li></ul></nav>",
        icon(if tight { "trolley" } else { "cart" }, 22),
        if count > 0 { format!("<span class=\"mobile-dock__cart-count\">{count}</span>") } else { String::new() },
        if count == 1 { "item" } else { "items" }
    ));
}

// ---- Signup popup ----

fn popup_defaults() -> Json {
    json!({
        "style": "split", "image": { "url": "", "alt": "" }, "figureProduct": "", "feedProducts": [],
        "where": "all", "collections": "", "trigger": "engaged", "delay": 20, "delayMobile": 30, "scroll": 50,
        "repeatDays": 14, "kicker": "Drop list", "heading": "Get [₹100 off] your first order",
        "text": "Early access to every drop and restock, straight to your inbox. No spam.", "buttonLabel": "Join",
        "finePrint": "₹100 off first orders over ₹999. Unsubscribe anytime.", "successHeading": "You're [in]",
        "successText": "Use this code on your first order over ₹999:", "discountCode": "WELCOME100"
    })
}

const MAX_FEED: usize = 3;

/// The handles a popup's `resolveData` loads (`loadProduct` each): the figure's, or the feed's.
pub fn wanted_handles(p: &Json) -> Vec<String> {
    let style = p.get("style").and_then(Json::as_str).unwrap_or("split");
    match style {
        "figure" => p.get("figureProduct").and_then(Json::as_str).filter(|h| !h.is_empty()).map(|h| vec![h.to_string()]).unwrap_or_default(),
        "feed" => p
            .get("feedProducts")
            .and_then(Json::as_array)
            .map(|a| a.iter().filter_map(|x| x.get("handle").and_then(Json::as_str)).filter(|h| !h.is_empty()).take(MAX_FEED).map(str::to_string).collect())
            .unwrap_or_default(),
        _ => vec![],
    }
}

/// A popup's `sectionId` (`id`, else its style): its storage key and this port's heading id.
pub fn section_id(p: &Json) -> String {
    p.get("id").and_then(Json::as_str).map(str::to_string).unwrap_or_else(|| p.get("style").and_then(Json::as_str).unwrap_or("split").to_string())
}

/// The heading id this port gives a popup in place of React's `useId`.
pub fn heading_id(section: &str) -> String {
    format!("sp-{section}-heading")
}

/// `accented`: "Get [₹100 off]" with the bracketed words in `<em>`.
pub fn accented(v: &str) -> String {
    let mut out = String::new();
    let mut rest = v;
    while let Some(open) = rest.find('[') {
        let Some(close) = rest[open..].find(']') else { break };
        out.push_str(&esc(&rest[..open]));
        out.push_str(&format!("<em>{}</em>", esc(&rest[open + 1..open + close])));
        rest = &rest[open + close + 1..];
    }
    out.push_str(&esc(rest));
    out
}

/// A popup setting as React text (strings; a number as JS writes it).
fn text(p: &Props, k: &str) -> String {
    match p.get(k) {
        Some(Json::String(t)) => t.clone(),
        Some(Json::Number(x)) => super::html::num(x.as_f64().unwrap_or(0.0)),
        _ => String::new(),
    }
}

fn media_picture(m: &super::Media, sizes: &str, fill: bool) -> String {
    let img = picture::Image { url: &m.url, variants: m.variants.as_ref().and_then(Json::as_object), thumbhash: None, width: m.width };
    picture::html(&img, &picture::Opts { alt: "", fill, sizes: Some(sizes), ..Default::default() }).unwrap_or_default()
}

fn popup(p: &Props, cx: Cx<'_>, out: &mut String) {
    let style = s(p, "style").unwrap_or("split");
    if !matches!(style, "split" | "simple" | "corner" | "figure" | "feed") {
        cx.skip("SignupPopup:style");
        return;
    }
    let as_json = Json::Object(p.clone());
    // `resolved`: the products `footer::load_for` looked up.
    let wanted = wanted_handles(&as_json);
    let mut found: Vec<&CardProduct> = vec![];
    if !wanted.is_empty() {
        let Some(chrome) = cx.page.chrome else {
            cx.skip("SignupPopup:no-chrome");
            return;
        };
        for h in &wanted {
            match chrome.footer.products.get(h) {
                Some(Some(prod)) => found.push(prod),
                Some(None) => {}
                None => {
                    cx.skip("SignupPopup:products");
                    return;
                }
            }
        }
    }
    let modal = matches!(style, "figure" | "split" | "simple");
    let hid = heading_id(&section_id(&as_json));
    out.push_str(&format!("<div class=\"signup-popup signup-popup--{style}\" hidden=\"\">"));
    if modal {
        out.push_str("<div class=\"signup-popup__scrim\" aria-hidden=\"true\"></div>");
    }
    out.push_str(&format!(
        "<div class=\"signup-popup__card\" role=\"dialog\"{} aria-labelledby=\"{}\" tabindex=\"-1\"><button type=\"button\" class=\"signup-popup__close\" aria-label=\"Close\">{}</button>",
        if modal { " aria-modal=\"true\"" } else { "" },
        esc(&hid),
        icon("close", 16)
    ));
    let image = p.get("image");
    let image_url = image.and_then(|i| i.get("url")).and_then(Json::as_str).unwrap_or("");
    if (style == "corner" && !image_url.is_empty()) || style == "split" {
        out.push_str("<div class=\"signup-popup__media\">");
        if !image_url.is_empty() {
            let i = image.unwrap();
            let img = picture::Image { url: image_url, variants: i.get("variants").and_then(Json::as_object), thumbhash: None, width: i.get("width").and_then(Json::as_f64) };
            out.push_str(&picture::html(&img, &picture::Opts { alt: "", fill: true, sizes: Some("22.5rem"), ..Default::default() }).unwrap_or_default());
        }
        out.push_str("</div>");
    }
    if style == "figure" {
        out.push_str("<div class=\"signup-popup__ring\" aria-hidden=\"true\"></div>");
        if let Some(first) = found.first().and_then(|f| f.images.first()) {
            out.push_str(&format!("<div class=\"signup-popup__figure\" aria-hidden=\"true\">{}</div>", media_picture(first, "16.25rem", false)));
        }
    }
    // `SignupPopupBody`.
    out.push_str("<div class=\"signup-popup__body\">");
    let kicker = text(p, "kicker");
    if !kicker.is_empty() {
        out.push_str(&format!("<span class=\"signup-popup__kicker\"><i aria-hidden=\"true\"></i>{}</span>", esc(&kicker)));
    }
    if style == "feed" && !found.is_empty() {
        out.push_str("<ul class=\"signup-popup__feed\">");
        for (i, prod) in found.iter().enumerate() {
            let live = prod.available > 0;
            let pic = match prod.images.first() {
                Some(m) => media_picture(m, "2.375rem", false),
                None => "<span></span>".into(),
            };
            out.push_str(&format!(
                "<li class=\"signup-popup__feed-item\" style=\"--i:{i}\"><a href=\"/products/{}\">{pic}<span><strong>{}</strong><small>{}</small></span><span class=\"signup-popup__tag signup-popup__tag--{}\">{}</span></a></li>",
                esc(&prod.handle),
                esc(&prod.title),
                if live { "Ready to ship" } else { "Back soon" },
                if live { "live" } else { "soon" },
                if live { "In stock" } else { "Notify" }
            ));
        }
        out.push_str("</ul>");
    }
    out.push_str(&format!(
        "<form class=\"signup-popup__form\" action=\"{}\" encType=\"multipart/form-data\" method=\"POST\"><h2 class=\"signup-popup__heading\" id=\"{}\">{}</h2>",
        super::footer_leaves::NEWSLETTER,
        esc(&hid),
        accented(&text(p, "heading"))
    ));
    let body = text(p, "text");
    if !body.is_empty() {
        out.push_str(&format!("<p class=\"signup-popup__text\">{}</p>", esc(&body)));
    }
    let placeholder = s(p, "placeholder").map(js_trim).filter(|t| !t.is_empty()).unwrap_or("Email address");
    out.push_str(&format!(
        "<div class=\"signup-popup__field\"><label for=\"{0}-email\" class=\"visually-hidden\">Email</label><input id=\"{0}-email\" type=\"email\" autoComplete=\"email\" autoCapitalize=\"off\" autoCorrect=\"off\" placeholder=\"{1}\" required=\"\" name=\"email\"/><button type=\"submit\" class=\"btn btn--primary\"><span>{2}</span></button></div>",
        esc(&hid),
        esc(placeholder),
        esc(&text(p, "buttonLabel"))
    ));
    let fine = text(p, "finePrint");
    if !fine.is_empty() {
        out.push_str(&format!("<p class=\"signup-popup__fine\">{}</p>", esc(&fine)));
    }
    if matches!(style, "split" | "simple") {
        out.push_str("<button type=\"button\" class=\"signup-popup__dismiss\">No thanks</button>");
    }
    out.push_str("</form></div></div></div>");
}
