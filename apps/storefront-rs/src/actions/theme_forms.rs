//! An imported theme's plain form posts that are not cart actions, under
//! `/rs/actions/theme/<name>`, while `STOREFRONT_RS_ACTIONS` names `theme`
//! (`apps/storefront/src/lib/storefront-rs/theme.ts` asks; Next keeps its own code as the fallback):
//!
//! - `POST theme/contact`: `{% form 'contact' %}` (Next's `theme-actions/contact` branch in
//!   `app/-s/[storeId]/theme-actions/[action]/route.ts` → `submitContact` in
//!   `lib/contact-actions.ts` → `parseContactForm` / `saveContactMessage` in
//!   `packages/plugin-forms/src/messages.ts`).
//! - `POST theme/newsletter`: the email signup form (the route's `newsletter` branch →
//!   `subscribeAction` in `lib/newsletter-actions.ts` → `requestNewsletterSignup` in
//!   `packages/core/src/customers/newsletter.ts`).
//!
//! - `POST theme/review-stop`: the stop-review-emails button (Reviews app) on the page Rust
//!   draws (`plainFormAction`'s `review-stop` in `lib/plain-form-actions.ts` → `stopReviewEmails`
//!   in `lib/token-page-answers.ts` → `openUnsubscribeToken` / `optOutOfReviewEmails` in
//!   `packages/plugin-reviews`); Next checks the same origin before asking. 303 (or `{location}`
//!   for `accept: application/json`) to `/reviews/unsubscribe?t=<token>&done=1`.
//!
//! Same answers as Next: a 303 back to the page the form was on (`backTo`: the referer on this
//! host, else `/`) with Shopify's `form_posted` flag (`contact` / `contact_error`, `customer` /
//! `customer_error`); the same rate limits on the same Redis sorted sets (`contact:ip` 5 per 10
//! minutes per store and IP; `newsletter:ip` 10 per 10 minutes per IP, `newsletter:email` 3 a day
//! per store and address); the same rows (`contact_message`, `newsletter_signup`) and outbox
//! events (`contact.message_received`, `newsletter.confirm_requested`) in one transaction. After
//! an outbox row Rust answers `x-rs-outbox: 1` so Next nudges the relay (`nudgeOutbox`), as the
//! TypeScript does after its own write.
//!
//! Hands back (`501` + `x-rs-fallback`) before anything is counted or written when it cannot be
//! sure to act like Next: a referer `new URL` would throw on (Next answers 500 there), a body
//! `formData()` reads differently (a multipart post the strict reader refuses, any file part, a
//! byte order mark), a `__proto__` field name, a cut inside a surrogate pair, an address with
//! non-ASCII text (JavaScript's case rules), or Redis failing.

use super::db::write_tx;
use super::{fallback, Ctx};
use crate::actions::checkout::delivery_db::apps_settings;
use crate::actions::forms::{self, js_object, js_slice, PartValue};
use crate::actions::zodish::js_trim;
use crate::feeds::ratelimit;
use crate::AnyErr;
use axum::body::Body;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use indexmap::IndexMap;
use regex::Regex;
use serde_json::json;
use std::sync::OnceLock;
use url::Url;

/// `CONTACT_RULE` (`contact-actions.ts`): per IP and store.
const CONTACT_LIMIT: i64 = 5;
const CONTACT_WINDOW_MS: i64 = 10 * 60_000;
/// `HONEYPOT_FIELD` (`contact-actions.ts`).
const CONTACT_HONEYPOT: &str = "contact_website";
/// `MAX` in `messages.ts`.
const MAX_NAME: usize = 200;
const MAX_EMAIL: usize = 254;
const MAX_PHONE: usize = 40;
const MAX_BODY: usize = 5000;
const MAX_FIELD: usize = 1000;
const MAX_KEY: usize = 60;
const MAX_FIELDS: usize = 30;
const MAX_PATH: usize = 200;
/// `NEWSLETTER_IP_RULE` / `NEWSLETTER_EMAIL_RULE` (`newsletter-actions.ts`).
const NEWSLETTER_IP_LIMIT: i64 = 10;
const NEWSLETTER_IP_WINDOW_MS: i64 = 10 * 60_000;
const NEWSLETTER_EMAIL_LIMIT: i64 = 3;
const NEWSLETTER_EMAIL_WINDOW_MS: i64 = 24 * 60 * 60_000;
/// `CONFIRM_TTL_MS` / `RESEND_AFTER_MS` (`customers/newsletter.ts`).
const CONFIRM_TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const RESEND_AFTER_MS: i64 = 2 * 60 * 1000;
/// `FORMS_ID` (`@commerce/plugin-forms`).
const FORMS_ID: &str = "forms";

// ---------- the post ----------

/// `req.formData()`'s string fields. `Ok(None)` where it throws (the route's `.catch(() => null)`:
/// neither a urlencoded nor a multipart type), `Err(why)` where Rust cannot read it like undici.
pub(crate) fn form_data(ctype: &str, body: &[u8]) -> Result<Option<Vec<(String, String)>>, &'static str> {
    let essence = ctype.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if essence == "application/x-www-form-urlencoded" {
        // `body.text()` drops a leading BOM before `URLSearchParams` reads it.
        if body.starts_with(&[0xEF, 0xBB, 0xBF]) {
            return Err("theme:bom");
        }
        return Ok(Some(form_urlencoded::parse(body).into_owned().collect()));
    }
    if essence == "multipart/form-data" {
        let parts = forms::parse_multipart(ctype, body).map_err(|forms::Unsure(why)| why)?;
        let mut out = Vec::with_capacity(parts.len());
        for (k, v) in parts {
            match v {
                PartValue::Text(t) => out.push((k, t)),
                // A `File` where a string was looked for changes what `get` answers: Next's.
                PartValue::File { .. } => return Err("theme:file"),
            }
        }
        return Ok(Some(out));
    }
    Ok(None)
}

/// `form.get(name)`: the first value.
pub(crate) fn get<'a>(form: &'a [(String, String)], name: &str) -> Option<&'a str> {
    form.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
}

/// The referer as `new URL(referer)` reads it: `Ok(None)` without one, `Err` where it throws.
fn referer(headers: &HeaderMap) -> Result<Option<Url>, &'static str> {
    match headers.get(header::REFERER) {
        None => Ok(None),
        Some(v) => {
            let s = v.to_str().map_err(|_| "theme:referer")?;
            Url::parse(s).map(Some).map_err(|_| "theme:referer")
        }
    }
}

/// WHATWG `url.host`: the host, and the port when it is not the scheme's default.
fn host_of(u: &Url) -> String {
    let h = u.host_str().unwrap_or("");
    match u.port() {
        Some(p) => format!("{h}:{p}"),
        None => h.to_string(),
    }
}

/// `backTo(req, posted)` (the route): back to the page the form was on (same host only), with
/// `form_posted` set as `URLSearchParams.set` sets it (the query serialized again).
pub(crate) fn back_posted(headers: &HeaderMap, from: Option<&Url>, posted: &str) -> Response {
    let location = back_location(headers.get(header::HOST).and_then(|v| v.to_str().ok()), from, posted);
    Response::builder().status(StatusCode::SEE_OTHER).header(header::LOCATION, location).body(Body::empty()).unwrap()
}

fn back_location(host: Option<&str>, from: Option<&Url>, posted: &str) -> String {
    // `req.url` is Next's own; only the path and query of the result are answered.
    let base = Url::parse("http://rs.invalid/").unwrap();
    let mut target = base.clone();
    if let (Some(from), Some(host)) = (from, host) {
        if host_of(from) == host {
            let rel = format!("{}{}", from.path(), from.query().map(|q| format!("?{q}")).unwrap_or_default());
            target = base.join(&rel).unwrap_or(base);
        }
    }
    let mut pairs: Vec<(String, String)> = Vec::new();
    let mut set = false;
    for (k, v) in target.query_pairs().into_owned() {
        if k == "form_posted" {
            if !set {
                pairs.push((k, posted.to_string()));
                set = true;
            }
        } else {
            pairs.push((k, v));
        }
    }
    if !set {
        pairs.push(("form_posted".into(), posted.into()));
    }
    let query = form_urlencoded::Serializer::new(String::new()).extend_pairs(pairs).finish();
    format!("{}?{query}", target.path())
}

fn with_outbox(mut res: Response) -> Response {
    res.headers_mut().insert("x-rs-outbox", HeaderValue::from_static("1"));
    res
}

pub(crate) fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// `Date#toISOString()` of a millisecond time.
pub(crate) fn iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms).unwrap_or_default().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

// ---------- contact ----------

#[derive(Debug, PartialEq)]
pub(crate) struct Contact {
    pub name: String,
    pub email: String,
    pub phone: String,
    pub body: String,
    pub fields: IndexMap<String, String>,
}

/// `value.trim().slice(0, max)` (`clip`).
fn clip(v: &str, max: usize) -> Result<String, &'static str> {
    js_slice(js_trim(v), max).map(str::to_string).map_err(|_| "theme:surrogate")
}

/// `/^contact\[(.{1,80})\]$/`: `.` is one UTF-16 unit that is not a line terminator.
fn contact_key(raw: &str) -> Option<&str> {
    let inner = raw.strip_prefix("contact[")?.strip_suffix(']')?;
    let units = inner.encode_utf16().count();
    let ok = (1..=80).contains(&units) && !inner.chars().any(|c| matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}'));
    ok.then_some(inner)
}

/// `parseContactForm`: `Ok(Ok(contact))`, `Ok(Err(error))` (`email` / `body`), `Err(why)` for Next.
pub(crate) fn parse_contact(form: &[(String, String)]) -> Result<Result<Contact, &'static str>, &'static str> {
    let mut out = Contact { name: String::new(), email: String::new(), phone: String::new(), body: String::new(), fields: IndexMap::new() };
    for (raw, value) in form {
        let Some(key) = contact_key(raw) else { continue };
        // `toLowerCase()` only turns ASCII into these words.
        match key.to_ascii_lowercase().as_str() {
            "email" => out.email = clip(value, MAX_EMAIL)?,
            "name" => out.name = clip(value, MAX_NAME)?,
            "phone" => out.phone = clip(value, MAX_PHONE)?,
            "body" => out.body = clip(value, MAX_BODY)?,
            _ if out.fields.len() < MAX_FIELDS => {
                let text = clip(value, MAX_FIELD)?;
                if !text.is_empty() {
                    let k = js_slice(key, MAX_KEY).map_err(|_| "theme:surrogate")?;
                    // `fields['__proto__'] = text` sets no key in JavaScript.
                    if k == "__proto__" {
                        return Err("theme:key");
                    }
                    out.fields.insert(k.to_string(), text);
                }
            }
            _ => {}
        }
    }
    if out.email.is_empty() && out.phone.is_empty() {
        return Ok(Err("email"));
    }
    if !out.email.is_empty() && !forms::email_re().is_match(&out.email) {
        return Ok(Err("email"));
    }
    if out.body.is_empty() && out.fields.is_empty() {
        return Ok(Err("body"));
    }
    Ok(Ok(out))
}

enum Done {
    Back(&'static str),
    Posted(&'static str, bool),
}

/// `POST theme/contact`.
pub(super) async fn contact(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let from = match referer(&ctx.headers) {
        Ok(u) => u,
        Err(why) => return Ok(fallback(why)),
    };
    let ctype = ctx.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    let form = match form_data(ctype, body) {
        Ok(f) => f,
        Err(why) => return Ok(fallback(why)),
    };
    let Some(form) = form else { return Ok(back_posted(&ctx.headers, from.as_ref(), "contact_error")) };
    // `referer ? new URL(referer).pathname : ''`, kept to 200 (ASCII: a parsed path is escaped).
    let path: String = from.as_ref().map(|u| u.path().chars().take(MAX_PATH).collect()).unwrap_or_default();
    let parsed = match parse_contact(&form) {
        Ok(p) => p,
        Err(why) => return Ok(fallback(why)),
    };
    let trapped = get(&form, CONTACT_HONEYPOT).is_some_and(|v| !js_trim(v).is_empty());
    let store = ctx.store;
    let ip = ratelimit::client_ip(Some(&ctx.headers));
    let verdict = match ratelimit::hit(format!("ratelimit:contact:ip:{store}:{ip}"), CONTACT_LIMIT, CONTACT_WINDOW_MS).await {
        Ok(v) => v,
        Err(_) => return Ok(fallback("theme:redis")),
    };
    if !verdict.ok {
        return Ok(back_posted(&ctx.headers, from.as_ref(), "contact_error"));
    }
    let c = ctx.st.pool.get().await?;
    let done: Done = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let apps: Option<serde_json::Value> = tx.query("select apps from store where store.id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
        let installed = apps_settings(&apps.unwrap_or(serde_json::Value::Null)).0.iter().any(|i| i == FORMS_ID);
        if !installed {
            return Ok::<_, AnyErr>(Done::Back("contact_error"));
        }
        if trapped {
            return Ok(Done::Posted("contact", false));
        }
        let Ok(m) = parsed else { return Ok(Done::Back("contact_error")) };
        let sql = format!(
            "insert into contact_message (id, store_id, name, email, phone, body, fields, path) \
             values ({}, $1, $2, $3, $4, $5, $6, $7) returning id",
            super::NEW_ID
        );
        let fields = js_object(&m.fields);
        let id: uuid::Uuid = tx.query(&sql, &[&tx.store, &m.name, &m.email, &m.phone, &m.body, &fields, &path]).await?[0].get(0);
        let sql = format!("insert into outbox_event (id, store_id, type, payload) values ({}, $1, $2, $3)", super::NEW_ID);
        let payload = json!({ "contactMessageId": id.to_string() });
        tx.execute(&sql, &[&tx.store, &"contact.message_received", &payload]).await?;
        Ok(Done::Posted("contact", true))
    })?;
    Ok(match done {
        Done::Back(p) => back_posted(&ctx.headers, from.as_ref(), p),
        Done::Posted(p, false) => back_posted(&ctx.headers, from.as_ref(), p),
        Done::Posted(p, true) => with_outbox(back_posted(&ctx.headers, from.as_ref(), p)),
    })
}

// ---------- newsletter ----------

/// zod 4.6's `email` pattern (`v4/core/regexes.js`).
fn zod_email() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$").unwrap())
}

/// `z.string().trim().toLowerCase().email().max(254)` on an ASCII value (the caller hands back
/// anything else).
pub(crate) fn newsletter_email(raw: &str) -> Option<String> {
    let e = js_trim(raw).to_ascii_lowercase();
    (zod_email().is_match(&e) && e.chars().count() <= 254).then_some(e)
}

/// `POST theme/newsletter`.
pub(super) async fn newsletter(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let from = match referer(&ctx.headers) {
        Ok(u) => u,
        Err(why) => return Ok(fallback(why)),
    };
    let ctype = ctx.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    let form = match form_data(ctype, body) {
        Ok(f) => f,
        Err(why) => return Ok(fallback(why)),
    };
    // `form?.get('contact[email]') ?? form?.get('email')`.
    let email: Option<String> = form.as_ref().and_then(|f| get(f, "contact[email]").or_else(|| get(f, "email"))).map(str::to_string);
    if let Some(e) = &email {
        if !js_trim(e).is_ascii() {
            return Ok(fallback("theme:email-text"));
        }
    }
    let back = |posted: &str| back_posted(&ctx.headers, from.as_ref(), posted);
    let store = ctx.store;
    let ip = ratelimit::client_ip(Some(&ctx.headers));
    match ratelimit::hit(format!("ratelimit:newsletter:ip:{ip}"), NEWSLETTER_IP_LIMIT, NEWSLETTER_IP_WINDOW_MS).await {
        Err(_) => return Ok(fallback("theme:redis")),
        Ok(v) if !v.ok => return Ok(back("customer_error")),
        Ok(_) => {}
    }
    if let Some(e) = &email {
        let key = format!("ratelimit:newsletter:email:{store}:{}", js_trim(e).to_ascii_lowercase());
        match ratelimit::hit(key, NEWSLETTER_EMAIL_LIMIT, NEWSLETTER_EMAIL_WINDOW_MS).await {
            Err(_) => return Ok(fallback("theme:redis")),
            // "Check your inbox" either way: the form must not reveal who already signed up.
            Ok(v) if !v.ok => return Ok(back("customer")),
            Ok(_) => {}
        }
    }
    let Some(email) = email.as_deref().and_then(newsletter_email) else { return Ok(back("customer_error")) };
    let now = now_ms();
    let c = ctx.st.pool.get().await?;
    let sent: bool = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let rows = tx
            .query(
                "select status, floor(extract(epoch from expires_at) * 1000)::float8, floor(extract(epoch from updated_at) * 1000)::float8 \
                 from newsletter_signup where store_id = $1 and email = $2",
                &[&tx.store, &email],
            )
            .await?;
        if let Some(r) = rows.first() {
            let status: String = r.get(0);
            let expires: f64 = r.get(1);
            let updated: f64 = r.get(2);
            if status == "pending" && expires > now as f64 && (now as f64) - updated < RESEND_AFTER_MS as f64 {
                return Ok::<_, AnyErr>(false);
            }
        }
        let (at, expires) = (iso(now), iso(now + CONFIRM_TTL_MS));
        // The route's signup carries no interests (it copies only the address), so `[]`, which
        // also replaces any kept from an earlier form, as `set: { interests }` does.
        let sql = format!(
            "insert into newsletter_signup (id, store_id, email, status, expires_at, interests, created_at, updated_at) \
             values ({}, $1, $2, 'pending', $3::text::timestamptz, '{{}}'::text[], $4::text::timestamptz, $4::text::timestamptz) \
             on conflict (store_id, email) do update set status = 'pending', expires_at = excluded.expires_at, \
             confirmed_at = null, interests = excluded.interests, updated_at = excluded.updated_at returning id",
            super::NEW_ID
        );
        let id: uuid::Uuid = tx.query(&sql, &[&tx.store, &email, &expires, &at]).await?[0].get(0);
        let sql = format!("insert into outbox_event (id, store_id, type, payload) values ({}, $1, $2, $3)", super::NEW_ID);
        let payload = json!({ "signupId": id.to_string() });
        tx.execute(&sql, &[&tx.store, &"newsletter.confirm_requested", &payload]).await?;
        Ok(true)
    })?;
    Ok(if sent { with_outbox(back("customer")) } else { back("customer") })
}

// ---------- stop review emails ----------

/// JS `encodeURIComponent`.
pub(crate) fn encode_uri_component(s: &str) -> String {
    const KEEP: &[u8] = b"-_.!~*'()";
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || KEEP.contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `go(req, location)` (`plain-form-actions.ts`): `{ location }` for a script, else a 303.
pub(crate) fn go(headers: &HeaderMap, location: &str) -> Response {
    let wants_json = headers.get(header::ACCEPT).and_then(|v| v.to_str().ok()).unwrap_or("").contains("application/json");
    if wants_json {
        return super::json_res(StatusCode::OK, &json!({ "location": location }));
    }
    Response::builder().status(StatusCode::SEE_OTHER).header(header::LOCATION, location).body(Body::empty()).unwrap()
}

/// `POST theme/review-stop`.
pub(super) async fn review_stop(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let ctype = ctx.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    // `(await req.formData().catch(() => null)) ?? new FormData()`, then `field(form, 'token')`.
    let form = match form_data(ctype, body) {
        Ok(f) => f.unwrap_or_default(),
        Err(why) => return Ok(fallback(why)),
    };
    let token = match js_slice(get(&form, "token").unwrap_or(""), 512) {
        Ok(t) => t.to_string(),
        Err(_) => return Ok(fallback("theme:surrogate")),
    };
    let now = now_ms() as f64;
    let request = crate::pages::render::token_pages::open_review_unsubscribe(&ctx.st.secret, &token, &ctx.store.to_string(), now);
    let request: Option<uuid::Uuid> = match request {
        None => None,
        Some(serde_json::Value::String(r)) if r.is_empty() => None,
        Some(serde_json::Value::String(r)) if crate::actions::visitor::is_uuid_text(&r) => Some(uuid::Uuid::parse_str(&r)?),
        // Not one of our tokens' shapes (Postgres would read the id its own way): Next's.
        Some(_) => return Ok(fallback("theme:review-request")),
    };
    if let Some(id) = request {
        let c = ctx.st.pool.get().await?;
        let back: Option<&'static str> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
            let rows = tx.query("select email, phone from review_request where id = $1", &[&id]).await?;
            let Some(r) = rows.first() else { return Ok::<_, AnyErr>(None) };
            let email: Option<String> = r.get(0);
            let phone: Option<String> = r.get(1);
            // `r.email?.toLowerCase()` against SQL `lower()`: the same only for ASCII.
            if email.as_deref().is_some_and(|e| !e.is_ascii()) {
                return Ok(Some("theme:review-email"));
            }
            let email = email.map(|e| e.to_ascii_lowercase()).filter(|e| !e.is_empty());
            let phone = phone.filter(|p| !p.is_empty());
            let at = iso(now_ms());
            tx.execute(
                "update review_request set opted_out_at = $1::text::timestamptz where (id = $2 \
                 or ($3::text is not null and lower(email) = $3) or ($4::text is not null and phone = $4)) \
                 and opted_out_at is null",
                &[&at, &id, &email, &phone],
            )
            .await?;
            Ok(None)
        })?;
        if let Some(why) = back {
            return Ok(fallback(why));
        }
    }
    Ok(go(&ctx.headers, &format!("/reviews/unsubscribe?t={}&done=1", encode_uri_component(&token))))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn back_to_like_the_route() {
        let u = |s: &str| Url::parse(s).unwrap();
        let h = Some("shop.test");
        assert_eq!(back_location(h, Some(&u("https://shop.test/pages/contact")), "contact"), "/pages/contact?form_posted=contact");
        // Another host, or none: home.
        assert_eq!(back_location(h, Some(&u("https://evil.test/x")), "contact"), "/?form_posted=contact");
        assert_eq!(back_location(h, None, "customer_error"), "/?form_posted=customer_error");
        assert_eq!(back_location(None, Some(&u("mailto:x")), "contact"), "/?form_posted=contact");
        // A port is part of the host.
        assert_eq!(back_location(Some("shop.test:3000"), Some(&u("http://shop.test:3000/a")), "c"), "/a?form_posted=c");
        assert_eq!(back_location(Some("shop.test"), Some(&u("http://shop.test:3000/a")), "c"), "/?form_posted=c");
        // `searchParams.set`: replaces the first, drops the rest, serializes the query again.
        assert_eq!(
            back_location(h, Some(&u("https://shop.test/p?a=b%20c&form_posted=x&q=1&form_posted=y#top")), "contact"),
            "/p?a=b+c&form_posted=contact&q=1"
        );
        assert_eq!(back_location(h, Some(&u("https://shop.test/p?")), "c"), "/p?form_posted=c");
        assert_eq!(back_location(h, Some(&u("https://shop.test/p?k=%E0%A4%85*~")), "c"), "/p?k=%E0%A4%85*%7E&form_posted=c");
        // `new URL(pathname + search, self)`: a path starting `//` names another host there.
        assert_eq!(back_location(h, Some(&u("https://shop.test//evil.test/x?a=1")), "c"), "/x?a=1&form_posted=c");
    }

    #[test]
    fn contact_like_parse_contact_form() {
        let ok = parse_contact(&f(&[("contact[Name]", " Asha "), ("contact[email]", "A@B.co"), ("contact[body]", "hi"), ("x", "y")])).unwrap().unwrap();
        assert_eq!((ok.name.as_str(), ok.email.as_str(), ok.body.as_str()), ("Asha", "A@B.co", "hi"));
        assert!(ok.fields.is_empty());
        // Other fields, in JS key order; blank ones left out; keys cut to 60.
        let long = format!("contact[{}]", "k".repeat(70));
        let m = parse_contact(&f(&[("contact[phone]", "98"), ("contact[order]", "12"), ("contact[2]", "b"), ("contact[empty]", "  "), (&long, "v")])).unwrap().unwrap();
        assert_eq!(js_object(&m.fields), format!(r#"{{"2":"b","order":"12","{}":"v"}}"#, "k".repeat(60)));
        assert_eq!(parse_contact(&f(&[("contact[body]", "hi")])).unwrap(), Err("email"));
        assert_eq!(parse_contact(&f(&[("contact[email]", "a@b"), ("contact[body]", "hi")])).unwrap(), Err("email"));
        assert_eq!(parse_contact(&f(&[("contact[email]", "a@b.c")])).unwrap(), Err("body"));
        assert!(parse_contact(&f(&[("contact[phone]", "1"), ("contact[o]", "x")])).unwrap().is_ok());
        // Later values win for the same key; the key keeps its first place.
        let m = parse_contact(&f(&[("contact[phone]", "1"), ("contact[a]", "1"), ("contact[b]", "2"), ("contact[a]", "3")])).unwrap().unwrap();
        assert_eq!(js_object(&m.fields), r#"{"a":"3","b":"2"}"#);
        // The key pattern: 1 to 80 units, no line breaks, greedy up to the last `]`.
        assert_eq!(contact_key("contact[a]b]"), Some("a]b"));
        assert_eq!(contact_key("contact[]"), None);
        assert_eq!(contact_key("contact[a\nb]"), None);
        assert_eq!(contact_key(&format!("contact[{}]", "x".repeat(81))), None);
        assert_eq!(parse_contact(&f(&[("contact[phone]", "1"), ("contact[__proto__]", "x")])), Err("theme:key"));
        let cut = format!("{}😀", "a".repeat(199));
        assert_eq!(parse_contact(&f(&[("contact[name]", &cut)])), Err("theme:surrogate"));
        // The 31st other field is dropped.
        let mut many = vec![("contact[phone]".to_string(), "1".to_string())];
        for i in 0..31 {
            many.push((format!("contact[f{i}]"), "v".into()));
        }
        assert_eq!(parse_contact(&many).unwrap().unwrap().fields.len(), 30);
    }

    #[test]
    fn newsletter_email_like_zod() {
        assert_eq!(newsletter_email("  Asha@Example.COM "), Some("asha@example.com".into()));
        assert_eq!(newsletter_email("a.b+c@x-y.co.in"), Some("a.b+c@x-y.co.in".into()));
        assert_eq!(newsletter_email("a@b.c"), None);
        assert_eq!(newsletter_email(".a@b.co"), None);
        assert_eq!(newsletter_email("a..b@b.co"), None);
        assert_eq!(newsletter_email("a.@b.co"), None);
        assert_eq!(newsletter_email("a@-b.co"), None);
        assert_eq!(newsletter_email(""), None);
        let long = format!("{}@b.co", "a".repeat(250));
        assert_eq!(newsletter_email(&long), None);
    }

    #[test]
    fn uri_component_like_js() {
        assert_eq!(encode_uri_component("eyJ.a-b_c~"), "eyJ.a-b_c~");
        assert_eq!(encode_uri_component("a b/&=é"), "a%20b%2F%26%3D%C3%A9");
    }

    #[test]
    fn form_data_like_undici() {
        assert_eq!(form_data("application/x-www-form-urlencoded; charset=UTF-8", b"a=1+2&b=%E0%A4%85").unwrap().unwrap(), f(&[("a", "1 2"), ("b", "अ")]));
        assert_eq!(form_data("application/json", b"{}").unwrap(), None);
        assert_eq!(form_data("", b"a=1").unwrap(), None);
        assert_eq!(form_data("application/x-www-form-urlencoded", b"\xEF\xBB\xBFa=1"), Err("theme:bom"));
        let file = b"--X\r\nContent-Disposition: form-data; name=\"f\"; filename=\"\"\r\nContent-Type: application/octet-stream\r\n\r\n\r\n--X--\r\n";
        assert_eq!(form_data("multipart/form-data; boundary=X", file), Err("theme:file"));
        let text = b"--X\r\nContent-Disposition: form-data; name=\"email\"\r\n\r\na@b.co\r\n--X--\r\n";
        assert_eq!(form_data("multipart/form-data; boundary=X", text).unwrap().unwrap(), f(&[("email", "a@b.co")]));
    }
}
