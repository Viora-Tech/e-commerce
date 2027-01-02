//! Where the store-origin checkout buttons send the shopper: the store and checkout origins
//! (`storefrontOrigin`, `checkoutOrigin`, `checkoutOriginFor`, `primaryStoreHostname` in
//! `packages/core/src/domains/origin.ts`), the signed hand-off token (`signHandoffToken`,
//! `packages/core/src/checkout/handoff.ts`) and the target itself (`checkoutHandoffTarget`,
//! `apps/storefront/src/lib/checkout-handoff.ts`). Pure apart from `primary_store_hostname`
//! and the environment read; used by the step 9 plans (back_start.rs, return_routes.rs) and
//! Buy it now (buy_now.rs).
//!
//! Environment, as Next's `loadEnv` reads it (the Rust server must have the same values):
//! `CHECKOUT_SUBDOMAIN` (blank = unset; not one DNS label = Next refuses to start, so Rust hands
//! back) and `STOREFRONT_URL`. Next defaults an unset `STOREFRONT_URL` to
//! `http://localhost:3100`; Rust does not guess: when the URL is needed (a subdomain and a live
//! primary domain) and unset here, it hands back.

use super::super::db::WTx;
use crate::AnyErr;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hmac::{Hmac, Mac};
use sha2::Sha256;

/// `CHECKOUT_HANDOFF_TTL_MS`: two minutes, redeemed once.
pub const HANDOFF_TTL_MS: i64 = 2 * 60_000;
/// `BUY_NOW_PATH` (lib/buy-now-cookie.ts).
pub const BUY_NOW_PATH: &str = "/checkout/now";
/// `EMI_PAY_CHOICES` (blocks app-blocks/emi-offers-view.ts), what `parseCheckoutPay` accepts.
pub const PAY_CHOICES: [&str; 4] = ["snapmint", "velocity", "razorpay_emi", "cashfree_emi"];

/// `parseCheckoutPay`: a known value exactly (case and all), else None.
pub fn parse_checkout_pay(raw: Option<&str>) -> Option<&'static str> {
    let s = raw?;
    PAY_CHOICES.iter().find(|p| **p == s).copied()
}

/// `signHandoffToken` (`sign('checkout-handoff', …)`): `<store>.<cart>.<customer|->.<expiresMs>.<mac>`,
/// the mac HMAC-SHA256(secret, `checkout-handoff:<body>`) as base64url without padding.
pub fn sign_handoff_token(store: &str, cart: &str, customer: Option<&str>, secret: &str, now_ms: i64) -> String {
    let body = format!("{store}.{cart}.{}.{}", customer.unwrap_or("-"), now_ms + HANDOFF_TTL_MS);
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("checkout-handoff:{body}").as_bytes());
    format!("{body}.{}", URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

/// `LOCAL = /(^|\.)localhost$/` on a URL's (already lower-cased) hostname.
fn local(host: &str) -> bool {
    host == "localhost" || host.ends_with(".localhost")
}

/// `new URL(fallback)`: Next's `loadEnv` only starts with a valid URL; None here for one it would refuse.
fn parse_fallback(fallback: &str) -> Option<url::Url> {
    url::Url::parse(fallback).ok()
}

/// `storefrontOrigin(primaryHostname, fallback)`: `https://<primary>`, or the fallback's origin
/// when there is no primary hostname (`!primaryHostname`: null or empty) or the fallback is a
/// localhost URL. Err for a fallback `new URL` would throw on.
pub fn storefront_origin(primary: Option<&str>, fallback: &str) -> Result<String, &'static str> {
    let base = parse_fallback(fallback).ok_or("bad STOREFRONT_URL")?;
    match primary.filter(|p| !p.is_empty()) {
        Some(p) if !local(base.host_str().unwrap_or("")) => Ok(format!("https://{p}")),
        _ => Ok(base.origin().ascii_serialization()),
    }
}

/// `checkoutOrigin(primaryHostname, subdomain, fallback)`: `https://<subdomain>.<primary>`, or
/// `storefrontOrigin` when the subdomain or the primary hostname is missing (or empty), or the
/// fallback is a localhost URL.
pub fn checkout_origin(primary: Option<&str>, subdomain: Option<&str>, fallback: &str) -> Result<String, &'static str> {
    let (Some(sub), Some(p)) = (subdomain.filter(|s| !s.is_empty()), primary.filter(|p| !p.is_empty())) else {
        return storefront_origin(primary, fallback);
    };
    let base = parse_fallback(fallback).ok_or("bad STOREFRONT_URL")?;
    if local(base.host_str().unwrap_or("")) {
        return storefront_origin(primary, fallback);
    }
    Ok(format!("https://{sub}.{p}"))
}

/// The two origins `checkoutHandoffTarget` is given. `Same` whenever TS's two strings are equal;
/// with no subdomain or no primary hostname they always are (both are `storefrontOrigin` of the
/// same inputs), so no `STOREFRONT_URL` is needed to know it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Origins {
    Same,
    /// The branded checkout origin differs from the store origin.
    Split { store: String, checkout: String },
}

/// `storefrontOriginFor` and `checkoutOriginFor` for one store, from its live primary hostname.
/// Err: Rust cannot tell (no or a bad `STOREFRONT_URL` where it matters).
pub fn origins(primary: Option<&str>, subdomain: Option<&str>, fallback: Option<&str>) -> Result<Origins, &'static str> {
    let primary = primary.filter(|p| !p.is_empty());
    if subdomain.filter(|s| !s.is_empty()).is_none() || primary.is_none() {
        return Ok(Origins::Same);
    }
    let fallback = fallback.ok_or("no STOREFRONT_URL")?;
    let store = storefront_origin(primary, fallback)?;
    let checkout = checkout_origin(primary, subdomain, fallback)?;
    Ok(if store == checkout { Origins::Same } else { Origins::Split { store, checkout } })
}

/// `checkoutHandoffTarget`:
/// - no cart → `/cart`;
/// - the checkout origin is the store origin → `/checkout` (or `BUY_NOW_PATH` for Buy it now's
///   own cart), plus `payQuery`;
/// - otherwise → `<checkoutOrigin>/c/<signHandoffToken>` plus `payQuery`.
#[allow(clippy::too_many_arguments)]
pub fn handoff_target(
    store: &str,
    cart: Option<&str>,
    customer: Option<&str>,
    origins: &Origins,
    secret: &str,
    pay: Option<&str>,
    buy_now: bool,
    now_ms: i64,
) -> String {
    // `if (!opts.cartId)`: null or empty.
    let Some(cart) = cart.filter(|c| !c.is_empty()) else { return "/cart".into() };
    // `payQuery`: `?pay=<value>` for a truthy value.
    let query = pay.filter(|p| !p.is_empty()).map(|p| format!("?pay={p}")).unwrap_or_default();
    match origins {
        Origins::Same => format!("{}{query}", if buy_now { BUY_NOW_PATH } else { "/checkout" }),
        Origins::Split { checkout, .. } => format!("{checkout}/c/{}{query}", sign_handoff_token(store, cart, customer, secret, now_ms)),
    }
}

/// `CHECKOUT_SUBDOMAIN`: blank is unset; anything not one DNS label makes Next refuse to start,
/// so Rust hands back rather than guess.
pub fn subdomain_env() -> Result<Option<String>, &'static str> {
    let Ok(v) = std::env::var("CHECKOUT_SUBDOMAIN") else { return Ok(None) };
    subdomain_value(&v)
}

fn subdomain_value(v: &str) -> Result<Option<String>, &'static str> {
    if v.is_empty() {
        return Ok(None);
    }
    let b = v.as_bytes();
    let label = b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-') && b[0] != b'-' && b[b.len() - 1] != b'-';
    if label {
        Ok(Some(v.to_string()))
    } else {
        Err("bad CHECKOUT_SUBDOMAIN")
    }
}

/// `primaryStoreHostname`: the store's primary domain when it is live, else None.
pub async fn primary_store_hostname(tx: &WTx<'_>) -> Result<Option<String>, AnyErr> {
    let rows = tx
        .query("select hostname from store_domain where store_id = $1 and is_primary = true and status = 'active' limit 1", &[&tx.store])
        .await?;
    Ok(rows.first().map(|r| r.get(0)))
}

/// Both origins for this store, from the environment and its primary domain. `Ok(Err(why))`:
/// Rust cannot tell, the caller hands back.
pub async fn store_origins(tx: &WTx<'_>) -> Result<Result<Origins, &'static str>, AnyErr> {
    let sub = match subdomain_env() {
        Ok(s) => s,
        Err(why) => return Ok(Err(why)),
    };
    // The primary host only matters with a subdomain: `Same` without one.
    let primary = if sub.is_some() { primary_store_hostname(tx).await? } else { None };
    let fallback = std::env::var("STOREFRONT_URL").ok().filter(|v| !v.is_empty());
    Ok(origins(primary.as_deref(), sub.as_deref(), fallback.as_deref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "settings-secret";
    const NOW: i64 = 1_767_225_600_000;
    const STORE: &str = "0190cccc-0000-7000-8000-000000000003";
    const CART: &str = "0190bbbb-0000-7000-8000-000000000002";

    #[test]
    fn handoff_token_is_pinned_to_node() {
        // Node: createHmac('sha256','settings-secret')
        //   .update('checkout-handoff:0190cccc-0000-7000-8000-000000000003.0190bbbb-0000-7000-8000-000000000002.-.1767225720000')
        //   .digest('base64url')
        let t = sign_handoff_token(STORE, CART, None, SECRET, NOW);
        let body = format!("{STORE}.{CART}.-.1767225720000");
        assert!(t.starts_with(&format!("{body}.")));
        let mac = &t[body.len() + 1..];
        assert_eq!(mac.len(), 43);
        assert!(!mac.contains('=') && !mac.contains('+') && !mac.contains('/'));
        assert_eq!(mac, "CVYhh8U4CCFKQ2Ajrs0A49NzpGe2M304Z7TPr5SCHCs");
        // A customer rides in the third part; a session token's purpose never matches.
        let c = sign_handoff_token(STORE, CART, Some("0190dddd-0000-7000-8000-000000000004"), SECRET, NOW);
        assert_eq!(c.split('.').nth(2), Some("0190dddd-0000-7000-8000-000000000004"));
        // Another secret, another mac.
        assert_ne!(sign_handoff_token(STORE, CART, None, "other", NOW), t);
    }

    #[test]
    fn storefront_origin_like_typescript() {
        assert_eq!(storefront_origin(Some("shop.in"), "https://shops.koomerce.app").unwrap(), "https://shop.in");
        assert_eq!(storefront_origin(None, "https://shops.koomerce.app/some/path?x=1").unwrap(), "https://shops.koomerce.app");
        assert_eq!(storefront_origin(Some(""), "https://shops.koomerce.app").unwrap(), "https://shops.koomerce.app");
        // Development: the localhost fallback wins over a primary domain.
        assert_eq!(storefront_origin(Some("shop.in"), "http://localhost:3100").unwrap(), "http://localhost:3100");
        assert_eq!(storefront_origin(Some("shop.in"), "http://waimers.localhost:3100").unwrap(), "http://waimers.localhost:3100");
        assert_eq!(storefront_origin(Some("shop.in"), "http://LOCALHOST:3100/").unwrap(), "http://localhost:3100");
        // Not localhost: `notlocalhost` has no dot before it.
        assert_eq!(storefront_origin(Some("shop.in"), "http://notlocalhost:3100").unwrap(), "https://shop.in");
        // The default port drops out of the origin, as `URL.origin`.
        assert_eq!(storefront_origin(None, "https://shops.koomerce.app:443").unwrap(), "https://shops.koomerce.app");
        assert!(storefront_origin(None, "not a url").is_err());
    }

    #[test]
    fn checkout_origin_like_typescript() {
        let f = "https://shops.koomerce.app";
        assert_eq!(checkout_origin(Some("shop.in"), Some("checkout"), f).unwrap(), "https://checkout.shop.in");
        assert_eq!(checkout_origin(Some("shop.in"), None, f).unwrap(), "https://shop.in");
        assert_eq!(checkout_origin(Some("shop.in"), Some(""), f).unwrap(), "https://shop.in");
        assert_eq!(checkout_origin(None, Some("checkout"), f).unwrap(), "https://shops.koomerce.app");
        assert_eq!(checkout_origin(Some("shop.in"), Some("checkout"), "http://localhost:3100").unwrap(), "http://localhost:3100");
    }

    #[test]
    fn origins_are_same_unless_the_branded_host_differs() {
        let f = Some("https://shops.koomerce.app");
        assert_eq!(origins(Some("shop.in"), None, f), Ok(Origins::Same));
        assert_eq!(origins(None, Some("checkout"), f), Ok(Origins::Same));
        // No subdomain or no primary: no URL needed to know they are equal.
        assert_eq!(origins(Some("shop.in"), None, None), Ok(Origins::Same));
        assert_eq!(origins(None, Some("checkout"), None), Ok(Origins::Same));
        assert_eq!(
            origins(Some("shop.in"), Some("checkout"), f),
            Ok(Origins::Split { store: "https://shop.in".into(), checkout: "https://checkout.shop.in".into() })
        );
        assert_eq!(origins(Some("shop.in"), Some("checkout"), Some("http://localhost:3100")), Ok(Origins::Same));
        // Needed and missing or bad: Rust cannot tell.
        assert!(origins(Some("shop.in"), Some("checkout"), None).is_err());
        assert!(origins(Some("shop.in"), Some("checkout"), Some("::")).is_err());
    }

    #[test]
    fn handoff_target_like_typescript() {
        let split = Origins::Split { store: "https://shop.in".into(), checkout: "https://checkout.shop.in".into() };
        // No cart: the cart page, whatever else.
        assert_eq!(handoff_target(STORE, None, None, &split, SECRET, Some("snapmint"), true, NOW), "/cart");
        assert_eq!(handoff_target(STORE, Some(""), None, &Origins::Same, SECRET, None, false, NOW), "/cart");
        // Same origin.
        assert_eq!(handoff_target(STORE, Some(CART), None, &Origins::Same, SECRET, None, false, NOW), "/checkout");
        assert_eq!(handoff_target(STORE, Some(CART), None, &Origins::Same, SECRET, None, true, NOW), "/checkout/now");
        assert_eq!(handoff_target(STORE, Some(CART), None, &Origins::Same, SECRET, Some("razorpay_emi"), false, NOW), "/checkout?pay=razorpay_emi");
        assert_eq!(handoff_target(STORE, Some(CART), None, &Origins::Same, SECRET, Some("snapmint"), true, NOW), "/checkout/now?pay=snapmint");
        // Branded: the token names the cart (Buy it now or not) and the shopper.
        let t = handoff_target(STORE, Some(CART), Some("0190dddd-0000-7000-8000-000000000004"), &split, SECRET, Some("velocity"), true, NOW);
        let token = sign_handoff_token(STORE, CART, Some("0190dddd-0000-7000-8000-000000000004"), SECRET, NOW);
        assert_eq!(t, format!("https://checkout.shop.in/c/{token}?pay=velocity"));
        assert_eq!(handoff_target(STORE, Some(CART), None, &split, SECRET, None, false, NOW), format!("https://checkout.shop.in/c/{}", sign_handoff_token(STORE, CART, None, SECRET, NOW)));
    }

    #[test]
    fn pay_and_subdomain_values() {
        assert_eq!(parse_checkout_pay(Some("cashfree_emi")), Some("cashfree_emi"));
        assert_eq!(parse_checkout_pay(Some("Snapmint")), None);
        assert_eq!(parse_checkout_pay(Some("")), None);
        assert_eq!(parse_checkout_pay(None), None);
        assert_eq!(subdomain_value(""), Ok(None));
        assert_eq!(subdomain_value("checkout"), Ok(Some("checkout".into())));
        assert!(subdomain_value("pay.secure").is_err());
        assert!(subdomain_value("has space").is_err());
        assert!(subdomain_value("-x").is_err());
        assert!(subdomain_value("Checkout").is_err());
    }
}
