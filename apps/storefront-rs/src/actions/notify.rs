//! Back in stock's "Notify me" sign-up from a product page drawn without React (Rust's
//! `blocks/product_script.rs`, the plain page): Next's `theme-actions/island-notify` →
//! `islandAction` (`lib/hono-island/actions.ts`) → `notifyMeAction` (`lib/back-in-stock-actions.ts`)
//! → `loadStoreSettings` (`plugin-back-in-stock/src/settings.ts`, the whole
//! `BackInStockStoreSettingsSchema` or its defaults) and `createSignup` (`signups.ts`, with
//! `variantIsEligible` from `eligibility.ts`). Served at `POST /rs/actions/theme/notify` while
//! `STOREFRONT_RS_ACTIONS` names `theme`; Next checks the same origin before asking.
//!
//! Same answers (`{status:"done"}` or `{status:"error", error}` with `invalid`,
//! `rate_limited:<seconds>`, `not_found`, `preorder`, `race`), the same limits on the same Redis
//! sorted sets (`back-in-stock:ip` 10 an hour per IP, `back-in-stock:email` 5 an hour per address),
//! the same row (status, tokens of 24 random bytes in base64url, consent and confirm times) and
//! the `back_in_stock.confirm_requested` outbox event for a double opt-in email. The island route
//! copies only `email` and `phone` into the form, so the pop-up's newsletter box never applies
//! here, and `notifyMeAction` nudges the relay only after a newsletter signup: none here either.
//!
//! Hands back before anything is counted when it is not sure: a body `JSON.parse` would read
//! differently or not at all, a cut inside a surrogate pair, non-ASCII in the address (JavaScript's
//! case rules), a variant id that is not a canonical UUID (Postgres' own reading decides there),
//! or Redis failing.

use super::db::write_tx;
use super::zodish::{J, Z};
use super::{fallback, json_res, Ctx};
use crate::actions::forms::js_slice;
use crate::actions::visitor::is_uuid_text;
use crate::feeds::ratelimit;
use crate::AnyErr;
use axum::http::StatusCode;
use axum::response::Response;
use base64::Engine as _;
use regex::Regex;
use serde_json::{json, Value};
use std::sync::OnceLock;
use uuid::Uuid;

const HOUR_MS: i64 = 60 * 60 * 1000;
const IP_LIMIT: i64 = 10;
const EMAIL_LIMIT: i64 = 5;

fn s(v: &str) -> J {
    J::Str(v.to_string())
}

fn hex(v: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^#[0-9a-fA-F]{6}$").unwrap()).is_match(v)
}

/// zod 4.6's `z.uuid()` pattern.
fn zod_uuid(v: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$").unwrap()
    })
    .is_match(v)
}

/// `BackInStockStoreSettingsSchema` (`settings-schema.ts`), field for field.
fn settings_schema() -> Z {
    let words = |max: usize, d: fn() -> J| Z::trimmed(0, max).def(d);
    let any = || Z::str(0, usize::MAX);
    let uuid = || Z::Str { trim: false, upper: false, min: 0, max: usize::MAX, test: Some(zod_uuid) };
    let color = || Z::Str { trim: false, upper: false, min: 0, max: usize::MAX, test: Some(hex) };
    Z::obj(vec![
        ("enabled", Z::Bool.def(|| J::Bool(true))),
        ("title", words(80, || s("Back in stock campaign"))),
        ("emailEnabled", Z::Bool.def(|| J::Bool(true))),
        ("whatsappEnabled", Z::Bool.def(|| J::Bool(false))),
        ("batchSize", Z::int(1.0, 2000.0).def(|| J::Num(200.0))),
        ("confirmSubject", any().def(|| s(""))),
        ("confirmBody", any().def(|| s(""))),
        ("alertSubject", any().def(|| s(""))),
        ("alertBody", any().def(|| s(""))),
        ("buttonText", Z::trimmed(0, 60).def(|| s(""))),
        ("buttonStyle", Z::Enum(&["theme", "custom"]).def(|| s("theme"))),
        ("buttonBackground", color().def(|| s("#008060"))),
        ("buttonTextColor", color().def(|| s("#ffffff"))),
        ("buttonRadius", Z::Enum(&["none", "small", "medium", "large", "full"]).def(|| s("medium"))),
        ("display", Z::Enum(&["popup", "inline"]).def(|| s("popup"))),
        ("popupHeading", words(80, || s("Notify me"))),
        ("popupDescription", words(300, || s("Would you like us to let you know when {product} becomes available?"))),
        ("emailPlaceholder", words(60, || s("Email"))),
        ("emailError", words(120, || s("Enter a valid email address"))),
        ("submitText", words(60, || s("Notify me"))),
        ("disclaimer", words(300, || s("We'll only email you when the product becomes available."))),
        ("successHeading", words(80, || s("Thank you!"))),
        ("successMessage", words(300, || s("We'll let you know as soon as it's back."))),
        ("newsletter", Z::Enum(&["off", "ask"]).def(|| s("off"))),
        ("newsletterText", words(200, || s("Also send me news and offers"))),
        ("newsletterPrechecked", Z::Bool.def(|| J::Bool(false))),
        ("doubleOptIn", Z::Bool.def(|| J::Bool(true))),
        ("showOn", Z::Enum(&["all", "collections", "products"]).def(|| s("all"))),
        ("collectionIds", Z::arr(uuid(), 0, 500).def(|| J::Arr(vec![]))),
        ("productIds", Z::arr(uuid(), 0, 2000).def(|| J::Arr(vec![]))),
        ("askPhone", Z::Bool.def(|| J::Bool(true))),
        ("unlimited", Z::Bool.def(|| J::Bool(false))),
    ])
}

/// `parseBackInStockStoreSettings(raw).doubleOptIn`: the stored settings when the whole schema
/// accepts them (`raw ?? {}`), else the defaults (on).
pub(crate) fn double_opt_in(raw: Option<&Value>) -> bool {
    let input = match raw {
        None | Some(Value::Null) => J::obj(),
        Some(v) => J::from_value(v),
    };
    match settings_schema().parse(Some(&input)) {
        Ok(Some(out)) => !matches!(out.get("doubleOptIn"), Some(J::Bool(false))),
        _ => true,
    }
}

/// `str(v, max)` in `islandAction`; None when the cut would split a surrogate pair (Next's).
fn str_of(v: Option<&Value>, max: usize) -> Result<Option<String>, &'static str> {
    match v {
        Some(Value::String(t)) => js_slice(t, max).map(|x| Some(x.to_string())).map_err(|_| "notify:surrogate"),
        _ => Ok(None),
    }
}

/// `normalisePhone`: the ASCII digits.
fn digits(p: &str) -> String {
    p.chars().filter(|c| c.is_ascii_digit()).collect()
}

fn answer(error: Option<String>) -> Response {
    match error {
        None => json_res(StatusCode::OK, &json!({ "status": "done" })),
        Some(e) => json_res(StatusCode::OK, &json!({ "status": "error", "error": e })),
    }
}

/// 24 random bytes in base64url (`randomBytes(24).toString('base64url')`), from Postgres'
/// `gen_random_uuid` (a strong source), the version and variant bits left out.
async fn token(tx: &super::db::WTx<'_>) -> Result<String, AnyErr> {
    let rows = tx.query("select gen_random_uuid(), gen_random_uuid()", &[]).await?;
    let mut bytes = Vec::with_capacity(24);
    for i in 0..2 {
        let u: Uuid = rows[0].get(i);
        let b = u.as_bytes();
        bytes.extend_from_slice(&[b[0], b[1], b[2], b[3], b[4], b[5], b[7], b[9], b[10], b[11], b[12], b[13]]);
    }
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

/// `POST theme/notify` (`{variantId, email?, phone?}` as JSON).
pub(super) async fn notify(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    // `(await req.json().catch(() => null)) ?? {}`: a body serde reads differently is Next's.
    let parsed: Value = match serde_json::from_slice::<Value>(body) {
        Ok(v) => v,
        Err(_) => return Ok(fallback("notify:json")),
    };
    let b = if parsed.is_null() { json!({}) } else { parsed };
    let (email, phone, variant_raw) = match (str_of(b.get("email"), 320), str_of(b.get("phone"), 32), str_of(b.get("variantId"), 64)) {
        (Ok(e), Ok(p), Ok(v)) => (e, p, v.unwrap_or_default()),
        _ => return Ok(fallback("notify:surrogate")),
    };
    if email.is_none() && phone.is_none() {
        return Ok(answer(Some("invalid".into())));
    }
    if email.as_deref().is_some_and(|e| !e.is_ascii()) {
        return Ok(fallback("notify:email-text"));
    }
    if !is_uuid_text(&variant_raw) {
        return Ok(fallback("notify:variant-id"));
    }
    let variant = Uuid::parse_str(&variant_raw)?;
    let ip = ratelimit::client_ip(Some(&ctx.headers));
    match ratelimit::hit(format!("ratelimit:back-in-stock:ip:{ip}"), IP_LIMIT, HOUR_MS).await {
        Err(_) => return Ok(fallback("notify:redis")),
        Ok(v) if !v.ok => return Ok(answer(Some(format!("rate_limited:{}", v.retry_after_secs)))),
        Ok(_) => {}
    }
    if let Some(e) = email.as_deref().filter(|e| !e.is_empty()) {
        match ratelimit::hit(format!("ratelimit:back-in-stock:email:{}", e.to_ascii_lowercase()), EMAIL_LIMIT, HOUR_MS).await {
            Err(_) => return Ok(fallback("notify:redis")),
            Ok(v) if !v.ok => return Ok(answer(Some(format!("rate_limited:{}", v.retry_after_secs)))),
            Ok(_) => {}
        }
    }
    // `createSignup`'s input: an empty value is left out; then normalised.
    let email: Option<String> = email.filter(|e| !e.is_empty()).map(|e| super::zodish::js_trim(&e).to_ascii_lowercase());
    let phone: Option<String> = phone.filter(|p| !p.is_empty()).map(|p| digits(&p));
    let has_email = email.as_deref().is_some_and(|e| !e.is_empty());
    let has_phone = phone.as_deref().is_some_and(|p| !p.is_empty());
    if !has_email && !has_phone {
        return Ok(answer(Some("invalid".into())));
    }
    let c = ctx.st.pool.get().await?;
    let error: Option<String> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let raw: Option<Value> = tx.query("select settings from back_in_stock_settings where store_id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
        let double = double_opt_in(raw.as_ref());
        let v = tx.query("select product_id from variant where id = $1", &[&variant]).await?;
        let Some(product) = v.first().map(|r| r.get::<_, Uuid>(0)) else { return Ok::<_, AnyErr>(Some("not_found".to_string())) };
        // `variantIsEligible`: not on pre-order (the product's switch; the variant's override
        // only turns it off).
        let on: Option<bool> = tx
            .query(
                "select p.preorder_enabled and coalesce((v.preorder_override -> 'enabled') <> 'false'::jsonb, true) \
                 from variant v join product p on p.id = v.product_id where v.id = $1",
                &[&variant],
            )
            .await?
            .first()
            .map(|r| r.get(0));
        if on != Some(false) {
            return Ok(Some("preorder".to_string()));
        }
        let e = email.as_deref().filter(|_| has_email);
        let p = phone.as_deref().filter(|_| has_phone);
        let existing = tx
            .query(
                "select status from back_in_stock_signup where store_id = $1 and variant_id = $2 \
                 and (($3::text is not null and email = $3) or ($4::text is not null and phone = $4))",
                &[&tx.store, &variant, &e, &p],
            )
            .await?;
        if existing.iter().any(|r| r.get::<_, String>(0) != "unsubscribed") {
            return Ok(None);
        }
        let confirm_first = has_email && double;
        let status = if confirm_first { "pending_confirmation" } else { "confirmed" };
        let confirm_token = if confirm_first { Some(token(tx).await?) } else { None };
        let unsubscribe_token = token(tx).await?;
        let at = chrono::DateTime::from_timestamp_millis(chrono::Utc::now().timestamp_millis()).unwrap_or_default().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
        let confirmed_at: Option<&str> = if confirm_first { None } else { Some(at.as_str()) };
        let sql = format!(
            "insert into back_in_stock_signup (id, store_id, variant_id, product_id, email, phone, status, consent_at, ip, \
             confirm_token, confirmed_at, unsubscribe_token) values ({}, $1, $2, $3, $4, $5, $6, $7::text::timestamptz, $8, $9, \
             $10::text::timestamptz, $11) on conflict do nothing returning id",
            super::NEW_ID
        );
        // The row keeps the values as `createSignup` normalised them ('' stays '').
        let (row_email, row_phone) = (email.as_deref(), phone.as_deref());
        let rows = tx
            .query(&sql, &[&tx.store, &variant, &product, &row_email, &row_phone, &status, &at, &ip, &confirm_token, &confirmed_at, &unsubscribe_token])
            .await?;
        if let Some(r) = rows.first() {
            if confirm_first {
                let id: Uuid = r.get(0);
                let sql = format!("insert into outbox_event (id, store_id, type, payload) values ({}, $1, $2, $3)", super::NEW_ID);
                let payload = json!({ "backInStockSignupId": id.to_string() });
                tx.execute(&sql, &[&tx.store, &"back_in_stock.confirm_requested", &payload]).await?;
            }
            return Ok(None);
        }
        // Raced with an identical signup: what landed (by email when there is one, else phone).
        let again = if has_email {
            tx.query("select 1 from back_in_stock_signup where store_id = $1 and variant_id = $2 and email = $3", &[&tx.store, &variant, &e]).await?
        } else {
            tx.query("select 1 from back_in_stock_signup where store_id = $1 and variant_id = $2 and phone = $3", &[&tx.store, &variant, &phone.as_deref()]).await?
        };
        Ok(if again.is_empty() { Some("race".to_string()) } else { None })
    })?;
    Ok(answer(error))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_like_the_schema() {
        assert!(double_opt_in(None));
        assert!(double_opt_in(Some(&Value::Null)));
        assert!(!double_opt_in(Some(&json!({ "doubleOptIn": false }))));
        assert!(!double_opt_in(Some(&json!({ "doubleOptIn": false, "title": "  Restock  ", "batchSize": 60, "extra": 1 }))));
        // One bad field and the whole row falls back to the defaults (double opt-in on).
        assert!(double_opt_in(Some(&json!({ "doubleOptIn": false, "batchSize": 0 }))));
        assert!(double_opt_in(Some(&json!({ "doubleOptIn": false, "buttonBackground": "red" }))));
        assert!(double_opt_in(Some(&json!({ "doubleOptIn": false, "productIds": ["not-a-uuid"] }))));
        assert!(double_opt_in(Some(&json!({ "doubleOptIn": false, "title": "x".repeat(81) }))));
        assert!(double_opt_in(Some(&json!({ "doubleOptIn": "no" }))));
        assert!(double_opt_in(Some(&json!([]))));
        assert!(!double_opt_in(Some(&json!({ "doubleOptIn": false, "productIds": ["0192f0a1-0000-7000-8000-000000000001"], "display": "inline" }))));
    }

    #[test]
    fn island_fields() {
        assert_eq!(str_of(Some(&json!("abc")), 2).unwrap(), Some("ab".into()));
        assert_eq!(str_of(Some(&json!(5)), 2).unwrap(), None);
        assert!(str_of(Some(&json!("a😀")), 2).is_err());
        assert_eq!(digits("+91 98765-43210"), "919876543210");
        assert_eq!(digits("٣٤"), "");
    }
}
