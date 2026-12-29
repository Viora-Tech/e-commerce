//! Buy it now on a plain product page: Next's `theme-actions/buy-now` and `break-buy-now` routes
//! (`openBuyNow`, lib/buy-now.ts; `buyBreakNowAction`, lib/quantity-break-actions.ts).
//!
//! A cart of its own holding only these lines (`createBuyNowCart`, core cart/buy-now.ts: the
//! shopper's open cart lends its tracking, attribution, visitor, customer and country, and is never
//! changed), then where its checkout opens (`checkoutHandoffTarget`): same origin `/checkout/now`
//! with the cart in `wc_buy_now` (`writeBuyNowCartId`), or the branded checkout origin with a
//! signed hand-off token (`signHandoffToken`). The add counts for A/B rollouts and Search &
//! discovery like an add to cart.
//!
//! Environment read like Next's `loadEnv`: `CHECKOUT_SUBDOMAIN` (blank = same origin) and
//! `STOREFRONT_URL` (only needed with a subdomain; unset then hands back), `NODE_ENV` for the
//! cookie's `Secure`. They must be the same as the Next storefront's.
use super::cart::{self, CartErr};
use super::checkout::store_credit;
use super::db::write_tx;
use super::{
    break_request, cookie, cart_cookie, discovery_adds, fallback, json_res, note_ab_add, parse_json, refusal, theme_variant, visitor, words, BreakReq, Ctx,
    QB_CHANGED, QB_FAILED, QB_SOLD_OUT_NOW,
};
use crate::{text, AnyErr};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use uuid::Uuid;

const BUY_NOW_COOKIE: &str = "wc_buy_now";
const BUY_NOW_PATH: &str = "/checkout/now";
const BUY_NOW_MAX_AGE: i64 = 60 * 60 * 24;
const HANDOFF_TTL_MS: i64 = 2 * 60_000;
/// `EMI_PAY_CHOICES` (blocks app-blocks/emi-offers-view.ts).
const PAY_CHOICES: [&str; 4] = ["snapmint", "velocity", "razorpay_emi", "cashfree_emi"];

/// `parseCheckoutPay`.
fn checkout_pay(raw: Option<&Value>) -> Option<&'static str> {
    let s = raw?.as_str()?;
    PAY_CHOICES.iter().find(|p| **p == s).copied()
}

/// `buyNowCookiePaths`: `/checkout/now`, and the market folder's copy.
fn cookie_paths(prefix: Option<&str>) -> Vec<String> {
    let p = prefix.unwrap_or("").trim_end_matches('/');
    let ok = p.len() >= 2 && p.len() <= 41 && p.starts_with('/') && p[1..].bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if ok {
        vec![BUY_NOW_PATH.into(), format!("{p}{BUY_NOW_PATH}")]
    } else {
        vec![BUY_NOW_PATH.into()]
    }
}

/// `signHandoffToken`: `<store>.<cart>.<customer|->.<expiresMs>.<mac>`.
fn handoff_token(store: Uuid, cart: Uuid, customer: Option<Uuid>, secret: &str, now_ms: i64) -> String {
    let customer = customer.map_or("-".to_string(), |c| c.to_string());
    let body = format!("{store}.{cart}.{customer}.{}", now_ms + HANDOFF_TTL_MS);
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length");
    mac.update(format!("checkout-handoff:{body}").as_bytes());
    format!("{body}.{}", URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

/// `(^|\.)localhost$`
fn local(host: &str) -> bool {
    host == "localhost" || host.ends_with(".localhost")
}

/// `storefrontOrigin` / `checkoutOrigin` (core domains/origin.ts): (store origin, checkout origin),
/// or why Rust cannot tell.
fn origins(primary: Option<&str>, subdomain: Option<&str>, fallback_url: Option<&str>) -> Result<(String, String), &'static str> {
    let Some(sub) = subdomain else {
        // No branded checkout: both are the store origin, whatever it is.
        return Ok(("same".into(), "same".into()));
    };
    let base = url::Url::parse(fallback_url.ok_or("no STOREFRONT_URL")?).map_err(|_| "bad STOREFRONT_URL")?;
    let host = base.host_str().unwrap_or("");
    let store = match primary {
        Some(p) if !local(host) => format!("https://{p}"),
        _ => base.origin().ascii_serialization(),
    };
    let checkout = match primary {
        Some(p) if !local(host) => format!("https://{sub}.{p}"),
        _ => store.clone(),
    };
    Ok((store, checkout))
}

/// `CHECKOUT_SUBDOMAIN`: blank is unset; anything not one DNS label makes Next refuse to start,
/// so Rust hands back rather than guess.
fn subdomain_env() -> Result<Option<String>, &'static str> {
    let Ok(v) = std::env::var("CHECKOUT_SUBDOMAIN") else { return Ok(None) };
    if v.is_empty() {
        return Ok(None);
    }
    let b = v.as_bytes();
    let label = b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-') && b[0] != b'-' && b[b.len() - 1] != b'-';
    if label {
        Ok(Some(v))
    } else {
        Err("bad CHECKOUT_SUBDOMAIN")
    }
}

/// What opening the cart did.
enum Opened {
    Cart(Uuid, Option<Uuid>),
    Refused(String),
    Fallback(String),
}

/// What to add: plain lines (Buy it now), or a checked tier with its extras.
enum Lines {
    Plain(Vec<(Uuid, i64)>),
    Tier { req: BreakReq },
}

/// `openBuyNow` up to the new cart: `createBuyNowCart` (+ the tier's stock check and extras) in
/// one transaction, then the A/B and Search & discovery notes.
async fn open_cart(ctx: &Ctx, lines: Lines) -> Result<Opened, AnyErr> {
    let attribution = match visitor::read_attribution(&ctx.headers) {
        Ok(a) => a,
        Err(visitor::Unsure(why)) => return Ok(Opened::Fallback(why.into())),
    };
    let own = cart_cookie(&ctx.headers);
    let token = cookie(&ctx.headers, "wc_customer").map(str::to_string);
    let secret = ctx.st.secret.clone();
    let market = ctx.market;
    let headers = &ctx.headers;
    let tier = matches!(lines, Lines::Tier { .. });
    let c = ctx.st.pool.get().await?;
    let out: Result<(Uuid, Option<String>, Option<Uuid>, Uuid), CartErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let visitor_id = visitor::discovery_visitor(tx, headers).await?;
        let customer = store_credit::session_customer(tx, token.as_deref(), &secret).await?;
        // `buyBreakNowAction`: the tier is checked against the deal running now first.
        let plain = match &lines {
            Lines::Plain(l) => l.clone(),
            Lines::Tier { req } => super::tier::tier_lines(tx, req.deal, req.product, &req.lines, visitor_id.as_deref()).await?,
        };
        let Some(&(first, _)) = plain.first() else { return Err(CartErr::Other("Buy it now without a line".into())) };
        // `createBuyNowCart`.
        let id = cart::create_cart(tx, None).await?;
        if let Some(from) = own {
            tx.execute(
                "update cart set (tracking, attribution, visitor_id, customer_id, country_code) = \
                   (select f.tracking, f.attribution, f.visitor_id, f.customer_id, f.country_code from cart f where f.id = $2 and f.status = 'open') \
                 where cart.id = $1 and exists (select 1 from cart f where f.id = $2 and f.status = 'open')",
                &[&id, &from],
            )
            .await?;
        }
        visitor::set_cart_attribution(tx, id, attribution.as_ref()).await?;
        visitor::set_cart_visitor(tx, id, visitor_id.as_deref()).await?;
        match &lines {
            Lines::Plain(_) => {
                for &(v, q) in &plain {
                    cart::add_to_cart(tx, id, v, q, market).await?;
                }
            }
            Lines::Tier { req } => {
                // `assertTierInStock` on the new cart, then `addDealExtras`.
                super::tier::add_tier_to_cart(tx, id, &plain, market).await?;
                if let Some((gift, addons)) = &req.extras {
                    super::tier::add_deal_extras(tx, id, req.deal, *gift, addons).await?;
                }
            }
        }
        Ok::<_, CartErr>((id, visitor_id, customer, first))
    });
    match out {
        Ok((id, visitor_id, customer, first)) => {
            note_ab_add(ctx).await;
            if let Some(v) = &visitor_id {
                discovery_adds(ctx, v, &[first]).await;
            }
            Ok(Opened::Cart(id, customer))
        }
        Err(CartErr::Other(e)) if e.to_string() == super::deals::NOT_PORTED_DISPLACED => Ok(Opened::Fallback("discount segments".into())),
        Err(e) if tier => Ok(Opened::Refused(match e {
            CartErr::DealChanged => QB_CHANGED.to_string(),
            CartErr::TierOutOfStock { title, left } => format!("Only {left} left in {title}. Pick another one."),
            CartErr::OutOfStock | CartErr::PreorderLimitReached => QB_SOLD_OUT_NOW.to_string(),
            e => match refusal(&e, words(&ctx.headers)) {
                Some(w) => w,
                None => {
                    eprintln!("quantity break buy now failed: {e}");
                    QB_FAILED.to_string()
                }
            },
        })),
        Err(e) => match refusal(&e, words(&ctx.headers)) {
            Some(w) => Ok(Opened::Refused(w)),
            None => Err(e.to_string().into()),
        },
    }
}

/// `openBuyNow` after the cart: the origins, the cookie, and `{ href }`.
async fn hand_off(ctx: &Ctx, cart: Uuid, customer: Option<Uuid>, pay: Option<&str>) -> Result<Result<Response, String>, AnyErr> {
    let sub = match subdomain_env() {
        Ok(s) => s,
        Err(why) => return Ok(Err(why.into())),
    };
    let primary: Option<String> = if sub.is_some() {
        let c = ctx.st.pool.get().await?;
        let tx = crate::pages::data::db::Tx::begin(&c, ctx.store, ctx.catalog).await?;
        let rows = tx
            .query("select hostname from store_domain where store_id = $1 and is_primary = true and status = 'active'", &[&ctx.store])
            .await;
        tx.end().await;
        rows?.first().map(|r| r.get(0))
    } else {
        None
    };
    let fallback_url = std::env::var("STOREFRONT_URL").ok().filter(|v| !v.is_empty());
    let (store_origin, checkout_origin) = match origins(primary.as_deref(), sub.as_deref(), fallback_url.as_deref()) {
        Ok(o) => o,
        Err(why) => return Ok(Err(why.into())),
    };
    let query = pay.map(|p| format!("?pay={p}")).unwrap_or_default();
    let mut res;
    if checkout_origin == store_origin {
        res = json_res(StatusCode::OK, &json!({ "href": format!("{BUY_NOW_PATH}{query}") }));
        let proto = ctx.headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok());
        let secure = proto == Some("https") || std::env::var("NODE_ENV").as_deref() == Ok("production");
        let prefix = ctx.headers.get("x-market-prefix").and_then(|v| v.to_str().ok());
        for path in cookie_paths(prefix) {
            let v = format!(
                "{BUY_NOW_COOKIE}={cart}; Path={path}; Max-Age={BUY_NOW_MAX_AGE}; HttpOnly;{} SameSite=Lax",
                if secure { " Secure;" } else { "" }
            );
            res.headers_mut().append(header::SET_COOKIE, HeaderValue::from_str(&v)?);
        }
    } else {
        let token = handoff_token(ctx.store, cart, customer, &ctx.st.secret, Utc::now().timestamp_millis());
        res = json_res(StatusCode::OK, &json!({ "href": format!("{checkout_origin}/c/{token}{query}") }));
    }
    Ok(Ok(res))
}

/// `Math.min(99, Math.max(1, Math.floor(Number(q)) || 1))`; None for a value `Number` reads in a
/// way not copied here (an array or object).
fn buy_quantity(q: Option<&Value>) -> Option<i64> {
    let n = match q {
        None | Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => super::js_number(s),
        Some(_) => return None,
    };
    let f = n.floor();
    let f = if f == 0.0 || f.is_nan() { 1.0 } else { f };
    Some(f.max(1.0).min(99.0) as i64)
}

/// Next's `theme-actions/buy-now`: `{ href }`, or 422 `{ status, description }`.
pub(super) async fn buy_now(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let refused = |w: &str| json_res(StatusCode::UNPROCESSABLE_ENTITY, &json!({ "status": 422, "description": w }));
    let b = parse_json(body).unwrap_or(Value::Null);
    let raw = match b.get("id") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => super::js_num_string(n),
        _ => String::new(),
    };
    let variant = if raw.is_empty() { None } else { theme_variant(ctx, &raw).await? };
    let Some(variant) = variant else { return Ok(text(StatusCode::UNPROCESSABLE_ENTITY, "text/plain", "Choose a product".into())) };
    let Some(quantity) = buy_quantity(b.get("quantity")) else { return Ok(fallback("buy now quantity")) };
    let pay = checkout_pay(b.get("pay"));
    let failed = words(&ctx.headers).failed;
    let opened = match open_cart(ctx, Lines::Plain(vec![(variant, quantity)])).await {
        Ok(o) => o,
        Err(e) => {
            eprintln!("buy it now failed: {e}");
            return Ok(refused(failed));
        }
    };
    match opened {
        Opened::Fallback(why) => Ok(fallback(&why)),
        Opened::Refused(w) => Ok(refused(&w)),
        Opened::Cart(id, customer) => match hand_off(ctx, id, customer, pay).await {
            Ok(Ok(res)) => Ok(res),
            // The cart is made: Next would make another, which is harmless (an abandoned cart).
            Ok(Err(why)) => Ok(fallback(&why)),
            Err(e) => {
                eprintln!("buy it now failed: {e}");
                Ok(refused(failed))
            }
        },
    }
}

/// Next's `theme-actions/break-buy-now` (`buyBreakNowAction`): `{ href }` or `{ error }`, both 200.
pub(super) async fn break_buy_now(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let error = |w: &str| json_res(StatusCode::OK, &json!({ "error": w }));
    let Some(req) = break_request(body) else { return Ok(error(QB_FAILED)) };
    let pay = checkout_pay(parse_json(body).as_ref().and_then(|b| b.get("pay")));
    let opened = match open_cart(ctx, Lines::Tier { req }).await {
        Ok(o) => o,
        Err(e) => {
            eprintln!("quantity break buy now failed: {e}");
            return Ok(error(QB_FAILED));
        }
    };
    match opened {
        Opened::Fallback(why) => Ok(fallback(&why)),
        Opened::Refused(w) => Ok(error(&w)),
        Opened::Cart(id, customer) => match hand_off(ctx, id, customer, pay).await {
            Ok(Ok(res)) => Ok(res),
            Ok(Err(why)) => Ok(fallback(&why)),
            Err(e) => {
                eprintln!("quantity break buy now failed: {e}");
                Ok(error(QB_FAILED))
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quantities() {
        let q = |v: Value| buy_quantity(Some(&v));
        assert_eq!(buy_quantity(None), Some(1));
        assert_eq!(q(json!(null)), Some(1));
        assert_eq!(q(json!(3)), Some(3));
        assert_eq!(q(json!(2.7)), Some(2));
        assert_eq!(q(json!(0.5)), Some(1));
        assert_eq!(q(json!(-3)), Some(1));
        assert_eq!(q(json!(500)), Some(99));
        assert_eq!(q(json!(" 4 ")), Some(4));
        assert_eq!(q(json!("x")), Some(1));
        assert_eq!(q(json!(true)), Some(1));
        assert_eq!(q(json!([5])), None);
    }

    #[test]
    fn paths_and_pay() {
        assert_eq!(cookie_paths(None), vec!["/checkout/now"]);
        assert_eq!(cookie_paths(Some("/ae/")), vec!["/checkout/now", "/ae/checkout/now"]);
        assert_eq!(cookie_paths(Some("ae")), vec!["/checkout/now"]);
        assert_eq!(cookie_paths(Some("/a/b")), vec!["/checkout/now"]);
        assert_eq!(checkout_pay(Some(&json!("snapmint"))), Some("snapmint"));
        assert_eq!(checkout_pay(Some(&json!("Snapmint"))), None);
        assert_eq!(checkout_pay(Some(&json!(1))), None);
    }

    #[test]
    fn origin_rules() {
        assert_eq!(origins(Some("shop.in"), None, None).unwrap().0, "same");
        let (s, c) = origins(Some("shop.in"), Some("checkout"), Some("https://shops.koomerce.app")).unwrap();
        assert_eq!((s.as_str(), c.as_str()), ("https://shop.in", "https://checkout.shop.in"));
        let (s, c) = origins(None, Some("checkout"), Some("https://shops.koomerce.app/x")).unwrap();
        assert_eq!((s.as_str(), c.as_str()), ("https://shops.koomerce.app", "https://shops.koomerce.app"));
        let (s, c) = origins(Some("shop.in"), Some("checkout"), Some("http://localhost:3100")).unwrap();
        assert_eq!((s.as_str(), c.as_str()), ("http://localhost:3100", "http://localhost:3100"));
        assert!(origins(Some("shop.in"), Some("checkout"), None).is_err());
    }
}
