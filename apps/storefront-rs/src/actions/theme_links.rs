//! The plain POST twins of the emailed-link pages' buttons and the track-order form, under
//! `/rs/actions/theme/<name>`, while `STOREFRONT_RS_ACTIONS` names `theme`
//! (`apps/storefront/src/lib/plain-form-actions.ts` asks after its own `sameOriginForm` check;
//! Next keeps its own code as the fallback):
//!
//! - `POST theme/unsubscribe`, `theme/resubscribe`: the unsubscribe page's buttons
//!   (`changeSubscription` in `lib/token-page-answers.ts` → `verifyUnsubscribeToken` +
//!   `unsubscribeCustomer` / `resubscribeCustomer` in `packages/core/src/marketing/tracking.ts`
//!   → `withdrawAllMarketing` / `setMarketingConsent` in `privacy/marketing-consent.ts`). 303 (or
//!   `{location}` for `accept: application/json`) to `/unsubscribe/<encodeURIComponent(token)>`.
//!   Same rows: the customer's flags, `unsubscribed_at`, one `marketing_consent_event` per change,
//!   and `customer.subscribed` in the outbox on a resubscribe. TS does not nudge the relay there,
//!   so neither does Rust (no `x-rs-outbox`). Its `revalidatePath` is for a page drawn per
//!   request (the token page reads the row each time), so nothing is lost.
//! - `POST theme/track-order`: `findTrackedOrder` (`track-order:ip` 10 a minute per IP,
//!   `orderNumberFrom` / `contactMatches` in `lib/track-order.ts`, `orderViewToken` +
//!   `thankYouPath`), then `rememberOrderPage` (`lib/order-view-cookie.ts`): the token goes into
//!   the `wc_ov` cookie scoped to that order page, and the browser goes to the page without it.
//!
//! Hands back (`501` + `x-rs-fallback`) before anything is counted or written when it cannot be
//! sure to act like Next: a body `formData()` reads differently, a cut inside a surrogate pair,
//! a customer id Postgres would refuse (Next answers 500), typed contact text outside ASCII,
//! no settings secret, or Redis failing.

use super::db::write_tx;
use super::theme_forms::{encode_uri_component, form_data, get, go, iso, now_ms};
use super::{fallback, Ctx};
use crate::actions::forms::js_slice;
use crate::actions::zodish::js_trim;
use crate::feeds::ratelimit;
use crate::AnyErr;
use axum::body::Body;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use serde_json::json;

/// `MAX_FIELD` (`plain-form-actions.ts`).
const MAX_FIELD: usize = 512;
/// `LOOKUP_IP_RULE` (`token-page-answers.ts`).
const LOOKUP_LIMIT: i64 = 10;
const LOOKUP_WINDOW_MS: i64 = 60_000;
/// `ORDER_VIEW_COOKIE` / `ORDER_VIEW_MAX_AGE` (`lib/order-token-swap.ts`).
const ORDER_VIEW_COOKIE: &str = "wc_ov";
const ORDER_VIEW_MAX_AGE: i64 = 30 * 60;
/// `CONSENT_CHANNELS` and `CONSENT_FLAG` (`privacy/client.ts`), in that order.
const CHANNELS: [(&str, &str); 3] = [("email", "accepts_marketing"), ("whatsapp", "accepts_whatsapp"), ("sms", "accepts_sms")];

fn ctype(h: &HeaderMap) -> &str {
    h.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("")
}

/// `(await req.formData().catch(() => null)) ?? new FormData()`.
fn read_form(ctx: &Ctx, body: &[u8]) -> Result<Vec<(String, String)>, &'static str> {
    form_data(ctype(&ctx.headers), body).map(Option::unwrap_or_default)
}

/// `field(form, name)`: the string cut to 512 UTF-16 units.
fn field(form: &[(String, String)], name: &str) -> Result<String, &'static str> {
    js_slice(get(form, name).unwrap_or(""), MAX_FIELD).map(str::to_string).map_err(|_| "theme:surrogate")
}

// ---------- unsubscribe / resubscribe ----------

/// One `setMarketingConsent` call (actor `customer`, no `needsContact`): whether it changed.
async fn set_consent(tx: &super::db::WTx<'_>, customer: uuid::Uuid, channel: &str, flag: &str, granted: bool, source: &str, at: &str) -> Result<bool, AnyErr> {
    let sql = format!("select {flag}, anonymised_at is not null, unsubscribed_at is not null from customer where id = $1");
    let rows = tx.query(&sql, &[&customer]).await?;
    let Some(r) = rows.first() else { return Ok(false) };
    let (current, anonymised, unsubscribed): (bool, bool, bool) = (r.get(0), r.get(1), r.get(2));
    if anonymised {
        return Ok(false);
    }
    // Already so. (A yes over an old unsubscribe still counts as a fresh opt in.)
    if current == granted && !(granted && unsubscribed) {
        return Ok(false);
    }
    if granted {
        let sql = format!(
            "update customer set {flag} = true, marketing_consent_at = $2::text::timestamptz, marketing_consent_source = $3, \
             unsubscribed_at = null, updated_at = $2::text::timestamptz where id = $1"
        );
        tx.execute(&sql, &[&customer, &at, &source]).await?;
    } else {
        let sql = format!("update customer set {flag} = false, updated_at = $2::text::timestamptz where id = $1");
        tx.execute(&sql, &[&customer, &at]).await?;
    }
    let sql = format!(
        "insert into marketing_consent_event (id, store_id, customer_id, channel, granted, source, actor_type, actor_id, created_at) \
         values ({}, $1, $2, $3, $4, $5, 'customer', null, $6::text::timestamptz)",
        super::NEW_ID
    );
    tx.execute(&sql, &[&tx.store, &customer, &channel, &granted, &source, &at]).await?;
    // A fresh email or WhatsApp opt in starts the "Customer subscribed" automations.
    if granted && channel != "sms" {
        let sql = format!("insert into outbox_event (id, store_id, type, payload) values ({}, $1, $2, $3)", super::NEW_ID);
        let payload = json!({ "customerId": customer.to_string() });
        tx.execute(&sql, &[&tx.store, &"customer.subscribed", &payload]).await?;
    }
    Ok(true)
}

/// `POST theme/unsubscribe` and `theme/resubscribe`.
pub(super) async fn subscription(ctx: &Ctx, body: &[u8], unsubscribe: bool) -> Result<Response, AnyErr> {
    let form = match read_form(ctx, body) {
        Ok(f) => f,
        Err(why) => return Ok(fallback(why)),
    };
    let token = match field(&form, "token") {
        Ok(t) => t,
        Err(why) => return Ok(fallback(why)),
    };
    if ctx.st.secret.is_empty() {
        return Ok(fallback("theme:secret"));
    }
    let verified = crate::pages::render::token_pages::verify_unsubscribe_token(&token, &ctx.st.secret);
    // `v && v.storeId === storeId`: a link from one store never changes another's customer.
    if let Some((_, customer)) = verified.filter(|(s, _)| *s == ctx.store.to_string()) {
        // `eq(customer.id, <text>)`: Postgres refuses a non-uuid (Next's 500).
        if !crate::actions::visitor::is_uuid_text(&customer) {
            return Ok(fallback("theme:customer-id"));
        }
        let customer = uuid::Uuid::parse_str(&customer)?;
        let at = iso(now_ms());
        let c = ctx.st.pool.get().await?;
        write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
            let found = !tx.query("select 1 from customer where id = $1", &[&customer]).await?.is_empty();
            if !found {
                return Ok::<_, AnyErr>(());
            }
            if unsubscribe {
                // `withdrawAllMarketing(tx, id, 'unsubscribe_link')`.
                for (channel, flag) in CHANNELS {
                    set_consent(tx, customer, channel, flag, false, "unsubscribe_link", &at).await?;
                }
                tx.execute(
                    "update customer set unsubscribed_at = coalesce(unsubscribed_at, $2::text::timestamptz), \
                     updated_at = $2::text::timestamptz where id = $1",
                    &[&customer, &at],
                )
                .await?;
            } else {
                // `resubscribeCustomer`: email consent back on (`unsubscribe_page`).
                set_consent(tx, customer, "email", "accepts_marketing", true, "unsubscribe_page", &at).await?;
            }
            Ok(())
        })?;
    }
    Ok(go(&ctx.headers, &format!("/unsubscribe/{}", encode_uri_component(&token))))
}

// ---------- track order ----------

/// `orderNumberFrom`: "#1042", " 1042 " and "W1042" all read as 1042.
pub(crate) fn order_number_from(input: &str) -> Option<i32> {
    let digits: String = input.chars().filter(char::is_ascii_digit).collect();
    if digits.is_empty() || digits.len() > 9 {
        return None;
    }
    let n: i32 = digits.parse().ok()?;
    (n > 0).then_some(n)
}

fn last_ten(v: &str) -> String {
    let d: Vec<char> = v.chars().filter(char::is_ascii_digit).collect();
    d[d.len().saturating_sub(10)..].iter().collect()
}

/// `contactMatches` (the caller hands back typed text outside ASCII).
pub(crate) fn contact_matches(typed: &str, email: Option<&str>, phone: Option<&str>) -> bool {
    let value = js_trim(typed);
    if value.is_empty() {
        return false;
    }
    if value.contains('@') {
        // `toLowerCase()`: Rust's full Unicode lower case for the stored address.
        return email.is_some_and(|e| !e.is_empty() && js_trim(e).to_lowercase() == value.to_ascii_lowercase());
    }
    let mobile = last_ten(value);
    mobile.len() == 10 && phone.is_some_and(|p| !p.is_empty() && last_ten(p) == mobile)
}

/// `go(req, location, extra)` with `{ location, status }` for a script.
fn go_status(headers: &HeaderMap, location: &str, status: &str) -> Response {
    let wants_json = headers.get(header::ACCEPT).and_then(|v| v.to_str().ok()).unwrap_or("").contains("application/json");
    if wants_json {
        return super::json_res(StatusCode::OK, &json!({ "location": location, "status": status }));
    }
    Response::builder().status(StatusCode::SEE_OTHER).header(header::LOCATION, location).body(Body::empty()).unwrap()
}

/// `orderTokenSwap` on `thankYouPath(...)`: `(page, token)`; the token is ours, so it always has
/// the cookie's shape.
fn swap(href: &str) -> (&str, &str) {
    href.split_once("?t=").unwrap_or((href, ""))
}

/// `rememberOrderPage`'s cookie.
pub(crate) fn order_view_cookie(page: &str, token: &str, secure: bool) -> String {
    format!("{ORDER_VIEW_COOKIE}={token}; Path={page}; Max-Age={ORDER_VIEW_MAX_AGE}; HttpOnly;{} SameSite=Lax", if secure { " Secure;" } else { "" })
}

/// `POST theme/track-order`.
pub(super) async fn track_order(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let form = match read_form(ctx, body) {
        Ok(f) => f,
        Err(why) => return Ok(fallback(why)),
    };
    // `String(form.get('number') ?? '')`, `String(form.get('contact') ?? '')`: not cut.
    let number = get(&form, "number").unwrap_or("").to_string();
    let contact = get(&form, "contact").unwrap_or("").to_string();
    if !js_trim(&contact).is_ascii() {
        return Ok(fallback("theme:contact-text"));
    }
    if ctx.st.secret.is_empty() {
        return Ok(fallback("theme:secret"));
    }
    let ip = ratelimit::client_ip(Some(&ctx.headers));
    match ratelimit::hit(format!("ratelimit:track-order:ip:{ip}"), LOOKUP_LIMIT, LOOKUP_WINDOW_MS).await {
        Err(_) => return Ok(fallback("theme:redis")),
        Ok(v) if !v.ok => return Ok(go_status(&ctx.headers, "/track-order?error=limited", "limited")),
        Ok(_) => {}
    }
    let not_found = || go_status(&ctx.headers, "/track-order?error=not-found", "not-found");
    let Some(n) = order_number_from(&number) else { return Ok(not_found()) };
    if js_trim(&contact).is_empty() {
        return Ok(not_found());
    }
    let c = ctx.st.pool.get().await?;
    let found: Option<uuid::Uuid> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let rows = tx.query(r#"select id, email, phone from "order" where store_id = $1 and number = $2 limit 1"#, &[&tx.store, &n]).await?;
        let Some(r) = rows.first() else { return Ok::<_, AnyErr>(None) };
        let (id, email, phone): (uuid::Uuid, Option<String>, Option<String>) = (r.get(0), r.get(1), r.get(2));
        Ok(contact_matches(&contact, email.as_deref(), phone.as_deref()).then_some(id))
    })?;
    let Some(id) = found else { return Ok(not_found()) };
    let href = crate::actions::checkout::back_start::thank_you_location(n, &id.to_string(), &ctx.st.secret, now_ms());
    let (page, token) = swap(&href);
    let mut res = go(&ctx.headers, page);
    let secure = ctx.headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok()) == Some("https");
    res.headers_mut().append(header::SET_COOKIE, HeaderValue::from_str(&order_view_cookie(page, token, secure))?);
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn order_number_like_ts() {
        assert_eq!(order_number_from("#1042"), Some(1042));
        assert_eq!(order_number_from(" W10-42 "), Some(1042));
        assert_eq!(order_number_from("abc"), None);
        assert_eq!(order_number_from("0"), None);
        assert_eq!(order_number_from("000"), None);
        assert_eq!(order_number_from("1234567890"), None);
        assert_eq!(order_number_from("999999999"), Some(999_999_999));
        // `\D` is any non-ASCII-digit: other scripts' digits are dropped.
        assert_eq!(order_number_from("१२3"), Some(3));
    }

    #[test]
    fn contact_like_ts() {
        assert!(contact_matches(" Asha@X.in ", Some(" asha@x.in"), None));
        assert!(!contact_matches("asha@x.in", None, Some("9876543210")));
        assert!(!contact_matches("asha@x.in", Some(""), None));
        assert!(contact_matches("+91 98765 43210", None, Some("09876543210")));
        assert!(!contact_matches("98765 4321", None, Some("9876543210")));
        assert!(!contact_matches("   ", Some("a@b.c"), Some("9876543210")));
        assert!(!contact_matches("9876543210", Some("a@b.c"), None));
        // The Kelvin sign lower-cases to `k`, in JavaScript and Rust alike.
        assert!(contact_matches("k@x.in", Some("\u{212A}@x.in"), None));
    }

    #[test]
    fn order_page_cookie_like_remember_order_page() {
        let href = crate::actions::checkout::back_start::thank_you_location(1042, "0190aaaa-0000-7000-8000-000000000001", "s", 1_000);
        let (page, token) = swap(&href);
        assert_eq!(page, "/checkout/thank-you/1042");
        assert!(token.starts_with("0190aaaa-0000-7000-8000-000000000001."));
        assert_eq!(
            order_view_cookie(page, "t.1.m", true),
            "wc_ov=t.1.m; Path=/checkout/thank-you/1042; Max-Age=1800; HttpOnly; Secure; SameSite=Lax"
        );
        assert_eq!(order_view_cookie(page, "t.1.m", false), "wc_ov=t.1.m; Path=/checkout/thank-you/1042; Max-Age=1800; HttpOnly; SameSite=Lax");
    }

    #[test]
    fn field_like_plain_form_actions() {
        let f = vec![("token".to_string(), "a".repeat(600))];
        assert_eq!(field(&f, "token").unwrap().len(), 512);
        assert_eq!(field(&f, "other").unwrap(), "");
        let cut = vec![("token".to_string(), format!("{}😀", "a".repeat(511)))];
        assert_eq!(field(&cut, "token"), Err("theme:surrogate"));
    }
}
