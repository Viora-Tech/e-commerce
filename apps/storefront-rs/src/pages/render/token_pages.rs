//! The emailed-link pages on a Blocks theme: React's own small system pages (`SystemPanel`) and the
//! guest order lookup, byte-equal with their server render inside the layout's `<main>` on
//! `testdata/blocks_token_cases.json` (`tools/page_parity/gen_blocks_token_pages.tsx`):
//!
//! - `/cod/<token>` (COD & RTO app's confirm page, `cod/[token]/page.tsx`)
//! - `/newsletter/confirm/<token>` (double opt-in, `newsletter/confirm/[token]/page.tsx`)
//! - `/unsubscribe/<token>` (marketing email preferences, `unsubscribe/[token]/page.tsx`)
//! - `/reviews/unsubscribe?t=` (stop review emails, `reviews/unsubscribe/page.tsx`)
//! - `/track-order` (the lookup form for a shopper who is not signed in, `track-order/page.tsx`)
//!
//! The one difference from React: its buttons post to server actions (sealed with the Next
//! build's key), Rust's are plain forms posting to `/theme-actions/<name>` (`plain-form-actions.ts`,
//! the same shared bodies, same-origin only, 303 back to the page). The parity test swaps each
//! React form's action for the plain one before comparing.
//!
//! The token checks are ports of the TypeScript ones (`verifyOrderToken`, `openToken`,
//! `verifyUnsubscribeToken`, `openUnsubscribeToken`), tested against tokens the TypeScript
//! functions made. Opening a page changes nothing; every page is private and never kept.

use super::main_product::html::esc;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use base64::Engine as _;
use hmac::{Hmac, Mac};
use serde_json::Value as Json;
use sha2::Sha256;
use uuid::Uuid;

/// Which emailed-link page a path is. The token is the path segment as sent (decoded in `load`).
#[derive(Clone, Debug, PartialEq)]
pub enum TokenPage {
    Cod(String),
    Newsletter(String),
    Unsubscribe(String),
    ReviewStop,
    Track,
}

impl TokenPage {
    /// The page from a store path (exact, as Next's routes match: no trailing slash, case kept).
    pub fn of(path: &str) -> Option<TokenPage> {
        let seg = |rest: &str| (!rest.is_empty() && !rest.contains('/')).then(|| rest.to_string());
        if let Some(rest) = path.strip_prefix("/cod/") {
            return seg(rest).map(TokenPage::Cod);
        }
        if let Some(rest) = path.strip_prefix("/newsletter/confirm/") {
            return seg(rest).map(TokenPage::Newsletter);
        }
        if let Some(rest) = path.strip_prefix("/unsubscribe/") {
            return seg(rest).map(TokenPage::Unsubscribe);
        }
        match path {
            "/reviews/unsubscribe" => Some(TokenPage::ReviewStop),
            "/track-order" => Some(TokenPage::Track),
            _ => None,
        }
    }

    /// An imported theme hands back: its Rust page links no sheet for these classes.
    pub fn liquid_reason(&self) -> &'static str {
        match self {
            TokenPage::Cod(_) => "cod:liquid",
            TokenPage::Newsletter(_) => "newsletter:liquid",
            TokenPage::Unsubscribe(_) => "unsubscribe:liquid",
            TokenPage::ReviewStop => "review-emails:liquid",
            TokenPage::Track => "track:liquid",
        }
    }
}

// ---- Token checks (ports of the TypeScript functions) ----

fn hmac(key: &[u8], body: &str) -> Vec<u8> {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("any key length");
    m.update(body.as_bytes());
    m.finalize().into_bytes().to_vec()
}

fn b64url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

use crate::actions::webhooks::safe_equal;

/// `signOrderToken(purpose, orderId, secret, ttlMs, now)` (`preorder/balance-link.ts`):
/// `<orderId>.<expiresMs>.<mac>`, the mac over `<purpose>:<orderId>.<expiresMs>`.
pub fn sign_order_token(purpose: &str, order_id: &str, secret: &str, ttl_ms: i64, now_ms: i64) -> String {
    let body = format!("{order_id}.{}", now_ms + ttl_ms);
    let mac = b64url(&hmac(secret.as_bytes(), &format!("{purpose}:{body}")));
    format!("{body}.{mac}")
}

/// `verifyOrderToken(purpose, token, secret, now)` (`preorder/balance-link.ts`): the order id of a
/// `<orderId>.<expiresMs>.<mac>` token, or None (malformed, bad signature, expired).
pub fn verify_order_token(purpose: &str, token: &str, secret: &str, now_ms: f64) -> Option<String> {
    let parts: Vec<&str> = token.split('.').collect();
    let [order_id, expires, mac] = parts[..] else { return None };
    let expires_at = crate::webhooks_pay::gw::js_str_number(expires);
    if order_id.is_empty() || !expires_at.is_finite() {
        return None;
    }
    let expected = b64url(&hmac(secret.as_bytes(), &format!("{purpose}:{order_id}.{expires}")));
    if !safe_equal(mac, &expected) {
        return None;
    }
    if expires_at < now_ms {
        return None;
    }
    Some(order_id.to_string())
}

/// `openToken(token, secret, purpose, now)` (`shopper-login/tokens.ts`): the payload of a
/// `base64url(json).signature` token whose signature holds and whose `e` is still ahead, or None.
pub fn open_token(token: &str, secret: &str, purpose: &str, now_ms: f64) -> Option<serde_json::Map<String, Json>> {
    // `token.length > 4096` counts UTF-16 units.
    if token.encode_utf16().count() > 4096 {
        return None;
    }
    let mut parts = token.split('.');
    let (body, sig, extra) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next());
    if body.is_empty() || sig.is_empty() || extra.is_some() {
        return None;
    }
    let key = hmac(secret.as_bytes(), &format!("shopper-login:{purpose}"));
    if !safe_equal(sig, &b64url(&hmac(&key, body))) {
        return None;
    }
    // A signed body is always ours (`Buffer.from(JSON.stringify(p)).toString('base64url')`).
    let raw = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(body.trim_end_matches('=')).ok()?;
    let payload: Json = serde_json::from_str(&String::from_utf8_lossy(&raw)).ok()?;
    // `!payload || typeof payload.e !== 'number'`: only an object can carry `e`.
    let Json::Object(map) = payload else { return None };
    let e = map.get("e").and_then(Json::as_f64)?;
    if e <= now_ms {
        return None;
    }
    Some(map)
}

/// `verifyUnsubscribeToken(token, secret)` (`marketing/tokens.ts`): `(storeId, customerId)`.
pub fn verify_unsubscribe_token(token: &str, secret: &str) -> Option<(String, String)> {
    let parts: Vec<&str> = token.split('.').collect();
    let [store, customer, sig] = parts[..] else { return None };
    if store.is_empty() || customer.is_empty() {
        return None;
    }
    let mac = b64url(&hmac(format!("marketing:{secret}").as_bytes(), &format!("u.{store}.{customer}")));
    // `.slice(0, MAC_LENGTH)`: the MAC is base64url, so 22 characters are 22 bytes.
    safe_equal(sig, &mac[..22]).then(|| (store.to_string(), customer.to_string()))
}

/// `openUnsubscribeToken(secret, token, storeId, now)` (`plugin-reviews/src/tokens.ts`): the review
/// request id of a stop-review-emails link for this store.
pub fn open_review_unsubscribe(secret: &str, token: &str, store: &str, now_ms: f64) -> Option<Json> {
    let p = open_token(token, secret, "review", now_ms)?;
    (p.get("k").and_then(Json::as_str) == Some("unsub") && p.get("s").and_then(Json::as_str) == Some(store)).then(|| p.get("r").cloned().unwrap_or(Json::Null))
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
}

// ---- The query, as Next's `searchParams` gives it ----

/// One search parameter: absent, one value, or several (Next gives an array, which is truthy and
/// never equals a string).
#[derive(Clone, Debug, PartialEq)]
pub enum Param {
    None,
    One(String),
    Many,
}

impl Param {
    pub fn read(query: &str, key: &str) -> Param {
        let mut found = Param::None;
        for (k, v) in form_urlencoded::parse(query.as_bytes()) {
            if k == key {
                found = match found {
                    Param::None => Param::One(v.into_owned()),
                    _ => Param::Many,
                };
            }
        }
        found
    }

    /// JavaScript truthiness (`done ? ... : ...`).
    fn truthy(&self) -> bool {
        match self {
            Param::None => false,
            Param::One(v) => !v.is_empty(),
            Param::Many => true,
        }
    }

    fn is(&self, v: &str) -> bool {
        matches!(self, Param::One(x) if x == v)
    }
}

// ---- What each page draws ----

/// `CodConfirmView`.
#[derive(Clone, Debug, PartialEq)]
pub struct CodOrder {
    pub number: i64,
    pub total_paise: i64,
    pub items: i64,
    pub status: Option<String>,
    pub can_cancel: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Subscription {
    pub email: String,
    pub subscribed: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum View {
    Cod { token: String, done: Param, order: Option<CodOrder> },
    /// The signup's email and whether it is confirmed; None for a bad link.
    Newsletter { token: String, signup: Option<(String, bool)> },
    Unsubscribe { token: String, state: Option<Subscription> },
    ReviewStop { token: String, valid: bool, done: bool },
    /// `?error=` after a failed lookup (`not-found`, `limited`).
    Track { error: Param },
}

/// What the page reads, or the reason Next draws it instead. `signed_in`: a session cookie came
/// with the request (the lookup then lists the shopper's orders above it: React's).
pub async fn load(tx: &Tx<'_>, secret: &str, page: &TokenPage, query: &str, signed_in: bool) -> Result<Result<View, &'static str>, AnyErr> {
    let store = tx.store;
    let store_str = store.to_string();
    let now = now_ms();
    // Next decodes the path segment (`decodeURIComponent`); one it cannot decode is its own answer.
    let decoded = |raw: &str| crate::pages::data::drops::percent_decode(raw);
    Ok(Ok(match page {
        TokenPage::Cod(raw) => {
            let Some(token) = decoded(raw) else { return Ok(Err("cod:path")) };
            let order = match verify_order_token("cod-confirm", &token, secret, now) {
                None => None,
                Some(id) => {
                    // A signed id is always one of ours; anything else is Next's (its query fails).
                    let Ok(id) = Uuid::parse_str(&id) else { return Ok(Err("cod:order-id")) };
                    cod_order(tx, store, id).await?
                }
            };
            View::Cod { token, done: Param::read(query, "done"), order }
        }
        TokenPage::Newsletter(raw) => {
            let Some(token) = decoded(raw) else { return Ok(Err("newsletter:path")) };
            let signup = match open_token(&token, secret, "newsletter", now) {
                Some(p) if p.get("s").and_then(Json::as_str) == Some(store_str.as_str()) => {
                    let Some(id) = p.get("i").and_then(Json::as_str).and_then(|i| Uuid::parse_str(i).ok()) else { return Ok(Err("newsletter:signup-id")) };
                    let rows = tx.query("select email, status from newsletter_signup where id = $1 and store_id = $2", &[&id, &store]).await?;
                    rows.first().map(|r| (r.get::<_, String>(0), r.get::<_, String>(1) == "confirmed"))
                }
                _ => None,
            };
            View::Newsletter { token, signup }
        }
        TokenPage::Unsubscribe(raw) => {
            let Some(token) = decoded(raw) else { return Ok(Err("unsubscribe:path")) };
            let state = match verify_unsubscribe_token(&token, secret) {
                Some((s, customer)) if s == store_str => {
                    let Ok(id) = Uuid::parse_str(&customer) else { return Ok(Err("unsubscribe:customer-id")) };
                    let rows = tx.query("select email, accepts_marketing, unsubscribed_at is not null from customer where id = $1 and store_id = $2", &[&id, &store]).await?;
                    // `!state?.email`: no customer, or none or an empty email, is a bad link.
                    rows.first().and_then(|r| {
                        let email: Option<String> = r.get(0);
                        email.filter(|e| !e.is_empty()).map(|email| Subscription { email, subscribed: r.get::<_, bool>(1) && !r.get::<_, bool>(2) })
                    })
                }
                _ => None,
            };
            View::Unsubscribe { token, state }
        }
        TokenPage::ReviewStop => {
            // `const { t = '', done } = await searchParams`: several `t` are an array, never a token.
            let (token, valid) = match Param::read(query, "t") {
                Param::None => (String::new(), open_review_unsubscribe(secret, "", &store_str, now).is_some()),
                Param::One(t) => {
                    let valid = open_review_unsubscribe(secret, &t, &store_str, now).is_some();
                    (t, valid)
                }
                Param::Many => return Ok(Err("review-emails:token-array")),
            };
            View::ReviewStop { token, valid, done: Param::read(query, "done").truthy() }
        }
        TokenPage::Track => {
            if signed_in {
                return Ok(Err("track:signed-in"));
            }
            View::Track { error: Param::read(query, "error") }
        }
    }))
}

/// `codConfirmView`: the order a COD link names, when it is a cash on delivery order.
async fn cod_order(tx: &Tx<'_>, store: Uuid, id: Uuid) -> Result<Option<CodOrder>, AnyErr> {
    let rows = tx
        .query(
            "select o.number, o.total_paise, o.cod_verification, o.status = 'open' and o.fulfillment_status = 'unfulfilled', \
             (select coalesce(sum(l.quantity), 0)::int from order_line l where l.order_id = o.id) \
             from \"order\" o where o.id = $1 and o.store_id = $2 and o.payment_method = 'cod'",
            &[&id, &store],
        )
        .await?;
    Ok(rows.first().map(|r| CodOrder {
        number: i64::from(r.get::<_, i32>(0)),
        total_paise: i64::from(r.get::<_, i32>(1)),
        status: r.get(2),
        can_cancel: r.get(3),
        items: i64::from(r.get::<_, i32>(4)),
    }))
}

// ---- Words (`data/cod.ts`, `data/marketing.ts`, `data/reviews.ts`, `data/track-order.ts`) ----

mod words {
    pub mod cod {
        pub const TITLE: &str = "Confirm your order";
        pub fn ask(n: i64, total: &str, items: i64) -> String {
            format!("You chose cash on delivery for order #{n}: {items} {}, {total} to pay at the door. Is this order yours?", if items == 1 { "item" } else { "items" })
        }
        pub const CONFIRM: &str = "Yes, confirm my order";
        pub const CANCEL: &str = "No, cancel this order";
        pub const CANCEL_HELP: &str = "Only cancel if you did not mean to place it. Nothing is charged.";
        pub fn confirmed(n: i64) -> String {
            format!("Thank you. Order #{n} is confirmed and will be packed soon.")
        }
        pub fn cancelled(n: i64) -> String {
            format!("Order #{n} is cancelled. You will not be charged.")
        }
        pub const SHIPPED: &str = "This order has already been sent, so it can not be cancelled here. Please contact the shop.";
        pub const INVALID: &str = "This link is not valid any more. If you need help with an order, contact the shop.";
        pub const HOME: &str = "Continue shopping";
    }
    pub mod unsubscribe {
        pub const TITLE: &str = "Email preferences";
        pub fn subscribed(email: &str) -> String {
            format!("{email} gets news and offers from us.")
        }
        pub const CONFIRM: &str = "Unsubscribe from marketing emails";
        pub const KEEP: &str = "Keep me subscribed";
        pub fn unsubscribed(email: &str) -> String {
            format!("{email} is unsubscribed. You will still get emails about your orders.")
        }
        pub const RESUBSCRIBE: &str = "Subscribe again";
        pub const INVALID: &str = "This link is not valid any more.";
        pub const HOME: &str = "Back to the store";
    }
    pub mod newsletter {
        pub const TITLE: &str = "Confirm your email";
        pub fn ask(email: &str) -> String {
            format!("Tap the button to start getting news and offers at {email}.")
        }
        pub const CONFIRM: &str = "Yes, subscribe me";
        pub fn done(email: &str) -> String {
            format!("Thanks, {email} is subscribed. You can unsubscribe from any email we send.")
        }
        pub const INVALID: &str = "This link has expired or is not valid. Sign up again from the store to get a new one.";
        pub const HOME: &str = "Back to the store";
    }
    pub mod review {
        pub const TITLE: &str = "Review emails";
        pub const QUESTION: &str = "Stop emails asking you to review your orders from this store?";
        pub const CONFIRM: &str = "Stop review emails";
        pub const KEEP: &str = "Keep them";
        pub const DONE: &str = "Done. We will not ask you for reviews by email again.";
        pub const INVALID: &str = "This link is not valid any more. You can still write a review on any product page.";
        pub const HOME: &str = "Back to the store";
    }
    pub mod track {
        pub const META_TITLE: &str = "Track your order";
        pub fn meta_description(store: &str) -> String {
            format!("See where your {store} order is. You need the order number and the email or mobile number you used at checkout.")
        }
        pub const TITLE: &str = "Track your order";
        pub const BODY: &str = "Enter your order number and the email or mobile number you used at checkout.";
        pub const NUMBER: &str = "Order number";
        pub const NUMBER_PLACEHOLDER: &str = "#1042";
        pub const CONTACT: &str = "Email or mobile number";
        pub const CONTACT_PLACEHOLDER: &str = "you@email.com or 98765 43210";
        pub const SUBMIT: &str = "Track order";
        pub const NOT_FOUND: &str = "We could not find an order with those details. Check the number on your confirmation email and try again.";
        pub const LIMITED: &str = "Too many tries. Wait a minute and try again.";
        pub const ACCOUNT: &str = "Have an account?";
        pub const SIGN_IN: &str = "Sign in to see all orders";
    }
}

/// The page's title and description for the head: the system pages set only a title and keep
/// out of the index (`robots: { index: false }`); the lookup is `pageShare`'d.
pub fn seo(view: &View, store_name: &str) -> (&'static str, Option<String>, &'static str, bool) {
    match view {
        View::Cod { .. } => (words::cod::TITLE, None, "", true),
        View::Newsletter { .. } => (words::newsletter::TITLE, None, "", true),
        View::Unsubscribe { .. } => (words::unsubscribe::TITLE, None, "", true),
        View::ReviewStop { .. } => (words::review::TITLE, None, "", true),
        View::Track { .. } => (words::track::META_TITLE, Some(words::track::meta_description(store_name)), "/track-order", false),
    }
}

// ---- HTML ----

/// `SYSTEM_PAGE` + `SYSTEM_PANEL` (`components/system/system-panel.tsx`; its `PageStyles` link is
/// hoisted into the head, and a Blocks page links the whole sheet).
fn panel(inner: &str) -> String {
    format!(
        "<div class=\"page-width flex justify-center py-16 md:py-24\"><section class=\"flex w-full max-w-[28rem] flex-col gap-4 rounded-[var(--radius-card,var(--radius-m,0.5rem))] bg-surface p-6 md:p-8\">{inner}</section></div>"
    )
}

fn head(title: &str, text: &str, role: bool) -> String {
    let role = if role { " role=\"status\"" } else { "" };
    format!("<h1 class=\"h3\">{}</h1><p class=\"text-body text-muted\"{role}>{}</p>", esc(title), esc(text))
}

fn link(class: &str, text: &str) -> String {
    format!("<a href=\"/\" class=\"{class}\">{}</a>", esc(text))
}

/// A plain form posting to `/theme-actions/<action>` (the server action's twin), its fields hidden.
/// Attributes in React's order: the element's own `class`, then `action` and `method`.
fn form(class: Option<&str>, action: &str, fields: &[(&str, &str)]) -> String {
    let class = class.map(|c| format!(" class=\"{c}\"")).unwrap_or_default();
    let mut s = format!("<form{class} action=\"/theme-actions/{action}\" method=\"post\">");
    for (name, value) in fields {
        s.push_str(&format!("<input type=\"hidden\" name=\"{name}\" value=\"{}\"/>", esc(value)));
    }
    s
}

fn invalid(title: &str, text: &str, home: &str) -> String {
    panel(&format!("{}{}", head(title, text, false), link("btn btn--primary", home)))
}

/// What the layout's `<main>` holds.
pub fn main_html(view: &View) -> String {
    match view {
        View::Cod { token, done, order } => {
            use words::cod as w;
            let Some(o) = order else { return invalid(w::TITLE, w::INVALID, w::HOME) };
            let answered = matches!(o.status.as_deref(), Some("confirmed" | "cancelled"));
            let message = if done.is("shipped") {
                w::SHIPPED.to_string()
            } else {
                match o.status.as_deref() {
                    Some("confirmed") => w::confirmed(o.number),
                    Some("cancelled") => w::cancelled(o.number),
                    _ => w::ask(o.number, &crate::llms::js::format_inr(o.total_paise), o.items),
                }
            };
            let rest = if answered {
                link("btn btn--primary", w::HOME)
            } else {
                let mut s = String::from("<div class=\"flex flex-col gap-3\">");
                s.push_str(&form(None, "cod-answer", &[("token", token), ("answer", "confirm")]));
                s.push_str(&format!("<button type=\"submit\" class=\"btn btn--primary w-full\">{}</button></form>", esc(w::CONFIRM)));
                if o.can_cancel {
                    s.push_str(&form(Some("flex flex-col gap-2"), "cod-answer", &[("token", token), ("answer", "cancel")]));
                    s.push_str(&format!(
                        "<button type=\"submit\" class=\"btn btn--secondary w-full\">{}</button><span class=\"text-small text-muted\">{}</span></form>",
                        esc(w::CANCEL),
                        esc(w::CANCEL_HELP)
                    ));
                }
                s.push_str("</div>");
                s
            };
            panel(&format!("{}{rest}", head(w::TITLE, &message, done.truthy())))
        }
        View::Newsletter { token, signup } => {
            use words::newsletter as w;
            let Some((email, confirmed)) = signup else { return invalid(w::TITLE, w::INVALID, w::HOME) };
            if *confirmed {
                return panel(&format!("{}{}", head(w::TITLE, &w::done(email), false), link("btn btn--primary", w::HOME)));
            }
            panel(&format!(
                "{}{}<button type=\"submit\" class=\"btn btn--primary\">{}</button></form>",
                head(w::TITLE, &w::ask(email), false),
                form(None, "newsletter-confirm", &[("token", token)]),
                esc(w::CONFIRM)
            ))
        }
        View::Unsubscribe { token, state } => {
            use words::unsubscribe as w;
            let Some(s) = state else { return invalid(w::TITLE, w::INVALID, w::HOME) };
            let (text, action, button, button_class, second) = if s.subscribed {
                (w::subscribed(&s.email), "unsubscribe", w::CONFIRM, "btn btn--primary", link("btn btn--secondary", w::KEEP))
            } else {
                (w::unsubscribed(&s.email), "resubscribe", w::RESUBSCRIBE, "btn btn--secondary", link("btn btn--primary", w::HOME))
            };
            panel(&format!(
                "{}<div class=\"flex flex-col gap-3\">{}<button type=\"submit\" class=\"{button_class}\">{}</button></form>{second}</div>",
                head(w::TITLE, &text, false),
                form(None, action, &[("token", token)]),
                esc(button)
            ))
        }
        View::ReviewStop { token, valid, done } => {
            use words::review as w;
            if !valid {
                return invalid(w::TITLE, w::INVALID, w::HOME);
            }
            if *done {
                return panel(&format!("{}{}", head(w::TITLE, w::DONE, false), link("btn btn--primary", w::HOME)));
            }
            panel(&format!(
                "{}<div class=\"flex flex-col gap-3\">{}<button type=\"submit\" class=\"btn btn--primary\">{}</button></form>{}</div>",
                head(w::TITLE, w::QUESTION, false),
                form(None, "review-stop", &[("token", token)]),
                esc(w::CONFIRM),
                link("btn btn--secondary", w::KEEP)
            ))
        }
        View::Track { error } => {
            use words::track as w;
            // `useId()` in React's server render of the page alone; the label and its input only
            // need to agree on this page (no React runs on it).
            const ID: &str = "_R_2_";
            let error = if error.is("not-found") {
                Some(w::NOT_FOUND)
            } else if error.is("limited") {
                Some(w::LIMITED)
            } else {
                None
            };
            let mut s = String::from("<section class=\"page-width track-order-page\">");
            s.push_str(&form(Some("track-order"), "track-order", &[]));
            s.push_str(&format!("<div class=\"track-order__head\"><h1 class=\"track-order__title\">{}</h1><p class=\"track-order__body\">{}</p></div>", esc(w::TITLE), esc(w::BODY)));
            s.push_str(&format!(
                "<label class=\"track-order__field\" for=\"{ID}-number\"><span class=\"track-order__label\">{}</span><input id=\"{ID}-number\" class=\"track-order__input\" inputMode=\"numeric\" autoComplete=\"off\" placeholder=\"{}\" required=\"\" name=\"number\"/></label>",
                esc(w::NUMBER),
                esc(w::NUMBER_PLACEHOLDER)
            ));
            s.push_str(&format!(
                "<label class=\"track-order__field\" for=\"{ID}-contact\"><span class=\"track-order__label\">{}</span><input id=\"{ID}-contact\" class=\"track-order__input\" autoComplete=\"email\" placeholder=\"{}\" required=\"\" name=\"contact\"/></label>",
                esc(w::CONTACT),
                esc(w::CONTACT_PLACEHOLDER)
            ));
            if let Some(e) = error {
                s.push_str(&format!("<p class=\"track-order__error\" role=\"alert\">{}</p>", esc(e)));
            }
            s.push_str(&format!("<button type=\"submit\" class=\"btn btn--primary track-order__submit\">{}</button>", esc(w::SUBMIT)));
            s.push_str(&format!("<p class=\"track-order__account\">{}<!-- --> <a href=\"/account\">{}</a></p>", esc(w::ACCOUNT), esc(w::SIGN_IN)));
            s.push_str("</form></section>");
            s
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// React's form in a server render: a server action, which Rust cannot write.
    const REACT_ACTION: &str = " action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\">";
    /// React's form replaying runtime, written once after the first server-action form.
    const REPLAY_START: &str = "<script>addEventListener(\"submit\"";

    /// React's page with each server-action form swapped for the plain form it stands for
    /// (`forms`, recorded by the generator's action stubs in render order) and the replaying
    /// script dropped: what Rust must write.
    fn plain(html: &str, forms: &[Json]) -> String {
        let mut html = html.to_string();
        if let Some(at) = html.find(REPLAY_START) {
            let end = html[at..].find("</script>").unwrap() + at + "</script>".len();
            html.replace_range(at..end, "");
        }
        for f in forms {
            let at = html.find(REACT_ACTION).expect("a React form for each recorded action");
            let fields: Vec<(String, String)> = f["fields"].as_array().unwrap().iter().map(|p| (p[0].as_str().unwrap().to_string(), p[1].as_str().unwrap().to_string())).collect();
            let mut with = format!(" action=\"/theme-actions/{}\" method=\"post\">", f["action"].as_str().unwrap());
            for (n, v) in &fields {
                with.push_str(&format!("<input type=\"hidden\" name=\"{n}\" value=\"{}\"/>", esc(v)));
            }
            html.replace_range(at..at + REACT_ACTION.len(), &with);
        }
        assert!(!html.contains("javascript:throw"), "a React form was not swapped");
        html
    }

    fn query(c: &Json) -> String {
        let mut q = form_urlencoded::Serializer::new(String::new());
        for (k, v) in c["query"].as_object().unwrap() {
            match v {
                Json::Array(a) => a.iter().for_each(|v| {
                    q.append_pair(k, v.as_str().unwrap());
                }),
                v => {
                    q.append_pair(k, v.as_str().unwrap());
                }
            }
        }
        q.finish()
    }

    /// The case's data helpers' answers as Rust's `View` (what `load` reads from the database).
    fn view_of(c: &Json) -> View {
        let token = c["token"].as_str().unwrap().to_string();
        let q = query(c);
        match c["page"].as_str().unwrap() {
            "cod" => View::Cod {
                token,
                done: Param::read(&q, "done"),
                order: c["view"].as_object().map(|v| CodOrder {
                    number: v["orderNumber"].as_i64().unwrap(),
                    total_paise: v["totalPaise"].as_i64().unwrap(),
                    items: v["items"].as_i64().unwrap(),
                    status: v["status"].as_str().map(str::to_string),
                    can_cancel: v["canCancel"].as_bool().unwrap(),
                }),
            },
            "newsletter" => View::Newsletter { token, signup: c["signup"].as_object().map(|s| (s["email"].as_str().unwrap().to_string(), s["status"] == "confirmed")) },
            "unsubscribe" => View::Unsubscribe {
                token,
                state: c["verified"]
                    .as_object()
                    .filter(|v| v["storeId"] == "store")
                    .and_then(|_| c["sub"].as_object())
                    .and_then(|s| s["email"].as_str().filter(|e| !e.is_empty()).map(|e| Subscription { email: e.into(), subscribed: s["acceptsMarketing"] == true && s["unsubscribedAt"].is_null() })),
            },
            "review" => View::ReviewStop { token, valid: c["valid"] == true, done: Param::read(&q, "done").truthy() },
            "track" => View::Track { error: Param::read(&q, "error") },
            p => panic!("{p}"),
        }
    }

    #[test]
    fn token_pages_are_the_react_pages() {
        let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/blocks_token_cases.json")).unwrap();
        assert!(cases.len() >= 30);
        for c in &cases {
            let want = plain(c["html"].as_str().unwrap(), c["forms"].as_array().unwrap());
            assert_eq!(main_html(&view_of(c)), want, "{}", c["name"]);
        }
    }

    #[test]
    fn paths() {
        assert_eq!(TokenPage::of("/cod/abc"), Some(TokenPage::Cod("abc".into())));
        assert_eq!(TokenPage::of("/cod/"), None);
        assert_eq!(TokenPage::of("/cod/a/b"), None);
        assert_eq!(TokenPage::of("/cod/abc/"), None);
        assert_eq!(TokenPage::of("/COD/abc"), None);
        assert_eq!(TokenPage::of("/newsletter/confirm/t"), Some(TokenPage::Newsletter("t".into())));
        assert_eq!(TokenPage::of("/newsletter/confirm"), None);
        assert_eq!(TokenPage::of("/unsubscribe/t"), Some(TokenPage::Unsubscribe("t".into())));
        assert_eq!(TokenPage::of("/reviews/unsubscribe"), Some(TokenPage::ReviewStop));
        assert_eq!(TokenPage::of("/reviews/unsubscribe/"), None);
        assert_eq!(TokenPage::of("/track-order"), Some(TokenPage::Track));
        assert_eq!(TokenPage::of("/track-order/"), None);
    }

    #[test]
    fn params_read_like_next() {
        assert_eq!(Param::read("done=shipped", "done"), Param::One("shipped".into()));
        assert_eq!(Param::read("done=a&done=b", "done"), Param::Many);
        assert_eq!(Param::read("t=a%2Bb+c", "t"), Param::One("a+b c".into()));
        assert!(!Param::read("done=", "done").truthy());
        assert!(Param::read("done=0", "done").truthy());
        assert!(Param::read("done=&done=", "done").truthy());
        assert!(!Param::read("", "done").truthy());
    }

    // Tokens below were made by the TypeScript functions (`signOrderToken`, `unsubscribeToken`,
    // `signToken`, the Reviews app's `unsubscribeToken`) with secret `test-secret` at
    // now = 1_800_000_000_000 ms, and their answers read back from the TypeScript checks.
    const SECRET: &str = "test-secret";
    const NOW: f64 = 1_800_000_000_000.0;
    const STORE: &str = "11111111-1111-4111-8111-111111111111";
    const COD: &str = "22222222-2222-4222-8222-222222222222.1800604800000.eWxy8niIvhmC6RILAWmlU8Z3YEv3D-hOR6HBnBxA50Q";
    const UNSUB: &str = "11111111-1111-4111-8111-111111111111.33333333-3333-4333-8333-333333333333.Vfk6K159wiam7IM2LJLS5g";
    const NEWSLETTER: &str = "eyJzIjoiMTExMTExMTEtMTExMS00MTExLTgxMTEtMTExMTExMTExMTExIiwiaSI6IjQ0NDQ0NDQ0LTQ0NDQtNDQ0NC04NDQ0LTQ0NDQ0NDQ0NDQ0NCIsImUiOjE4MDAwMDAxMDAwMDB9.a-1mh82xWGd-7dyGtWZXrW0Su-Gje4JLD_wbMGkOzqw";
    const REVIEW: &str = "eyJrIjoidW5zdWIiLCJzIjoiMTExMTExMTEtMTExMS00MTExLTgxMTEtMTExMTExMTExMTExIiwiciI6IjU1NTU1NTU1LTU1NTUtNDU1NS04NTU1LTU1NTU1NTU1NTU1NSIsImUiOjE4NjMwNzIwMDAwMDB9.67LgUfHekhI6Bp1QAeAyaEsgQgur9xPcEZ3y4XLcO-c";
    /// `{ i: 'x', s: STORE, e: 1800000000000.5, z: 'é' }`: a fractional `e`, a non-ASCII value.
    const ODD: &str = "eyJpIjoieCIsInMiOiIxMTExMTExMS0xMTExLTQxMTEtODExMS0xMTExMTExMTExMTEiLCJlIjoxODAwMDAwMDAwMDAwLjUsInoiOiLDqSJ9.KYsTUJPpHVo_4vXt3S7pSE2kaGNgapLO353YS9mzcXc";
    /// `e` as a string: `typeof payload.e !== 'number'`, malformed.
    const E_STRING: &str = "eyJzIjoiMTExMTExMTEtMTExMS00MTExLTgxMTEtMTExMTExMTExMTExIiwiaSI6IngiLCJlIjoiMTkwMDAwMDAwMDAwMCJ9.QAfdb-RDkUAR4-DBRavXRT3bFixr3MRYWq46Lp7JOMU";

    #[test]
    fn cod_token_matches_typescript() {
        const DAY7: f64 = 7.0 * 86_400_000.0;
        assert_eq!(verify_order_token("cod-confirm", COD, SECRET, NOW).as_deref(), Some("22222222-2222-4222-8222-222222222222"));
        // `expiresAt < now`: good up to the very millisecond.
        assert!(verify_order_token("cod-confirm", COD, SECRET, NOW + DAY7).is_some());
        assert!(verify_order_token("cod-confirm", COD, SECRET, NOW + DAY7 + 1.0).is_none());
        // Another purpose, another secret, a changed id or expiry, a cut MAC: refused.
        assert!(verify_order_token("balance", COD, SECRET, NOW).is_none());
        assert!(verify_order_token("cod-confirm", COD, "other", NOW).is_none());
        assert!(verify_order_token("cod-confirm", &COD.replacen("22222222-2222", "22222222-2223", 1), SECRET, NOW).is_none());
        assert!(verify_order_token("cod-confirm", &COD.replacen("1800604800000", "1900604800000", 1), SECRET, NOW).is_none());
        assert!(verify_order_token("cod-confirm", &COD[..COD.len() - 1], SECRET, NOW).is_none());
        assert!(verify_order_token("cod-confirm", &format!("{COD}.x"), SECRET, NOW).is_none());
        assert!(verify_order_token("cod-confirm", "", SECRET, NOW).is_none());
        assert!(verify_order_token("cod-confirm", "..", SECRET, NOW).is_none());
    }

    #[test]
    fn unsubscribe_token_matches_typescript() {
        let (s, c) = verify_unsubscribe_token(UNSUB, SECRET).unwrap();
        assert_eq!((s.as_str(), c.as_str()), (STORE, "33333333-3333-4333-8333-333333333333"));
        assert!(verify_unsubscribe_token(UNSUB, "other").is_none());
        assert!(verify_unsubscribe_token(&UNSUB.replacen("3333-4333", "3333-4334", 1), SECRET).is_none());
        assert!(verify_unsubscribe_token(&format!("{UNSUB}x"), SECRET).is_none());
        assert!(verify_unsubscribe_token(&UNSUB[..UNSUB.len() - 1], SECRET).is_none());
        assert!(verify_unsubscribe_token("..x", SECRET).is_none());
    }

    #[test]
    fn newsletter_token_matches_typescript() {
        let p = open_token(NEWSLETTER, SECRET, "newsletter", NOW).unwrap();
        assert_eq!(p["s"], STORE);
        assert_eq!(p["i"], "44444444-4444-4444-8444-444444444444");
        // Signed for another purpose: tampered.
        assert!(open_token(NEWSLETTER, SECRET, "review", NOW).is_none());
        // `e <= now` is expired.
        assert!(open_token(NEWSLETTER, SECRET, "newsletter", 1_800_000_100_000.0).is_none());
        assert!(open_token(NEWSLETTER, SECRET, "newsletter", 1_800_000_099_999.0).is_some());
        assert!(open_token(NEWSLETTER, "other", "newsletter", NOW).is_none());
        assert!(open_token(&format!("{NEWSLETTER}.x"), SECRET, "newsletter", NOW).is_none());
        assert!(open_token(&format!("x{NEWSLETTER}"), SECRET, "newsletter", NOW).is_none());
        assert!(open_token(".", SECRET, "newsletter", NOW).is_none());
        let p = open_token(ODD, SECRET, "newsletter", NOW).unwrap();
        assert_eq!(p["z"], "é");
        assert!(open_token(ODD, SECRET, "newsletter", NOW + 0.5).is_none());
        assert!(open_token(E_STRING, SECRET, "newsletter", NOW).is_none());
        assert!(open_token(&"a".repeat(4097), SECRET, "newsletter", NOW).is_none());
    }

    #[test]
    fn review_token_matches_typescript() {
        assert_eq!(open_review_unsubscribe(SECRET, REVIEW, STORE, NOW), Some(Json::from("55555555-5555-4555-8555-555555555555")));
        // Another store's link, or a newsletter token in its place.
        assert!(open_review_unsubscribe(SECRET, REVIEW, "other", NOW).is_none());
        assert!(open_review_unsubscribe(SECRET, NEWSLETTER, STORE, NOW).is_none());
        assert!(open_review_unsubscribe(SECRET, "", STORE, NOW).is_none());
        // Two years after signing.
        assert!(open_review_unsubscribe(SECRET, REVIEW, STORE, 1_863_072_000_000.0).is_none());
    }

    #[test]
    fn hidden_token_is_escaped() {
        let html = main_html(&View::ReviewStop { token: "\"><script>".into(), valid: true, done: false });
        assert!(html.contains("value=\"&quot;&gt;&lt;script&gt;\""));
        assert!(!html.contains("<script>"));
    }
}
