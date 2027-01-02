//! Step 9, second half: the `back` and `start` checkout routes as plans Next compares in shadow
//! (`STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1`, the same switch as return_routes.rs). Nothing here
//! writes, calls a gateway or changes what the shopper gets: each plan runs on one read-only
//! snapshot that is always rolled back, after Next has answered the shopper.
//!
//! - `POST /rs/actions/checkout/back-plan` `{number, query}`: the redirect
//!   `GET /checkout/back/<number>` chose (`apps/storefront/src/app/-s/[storeId]/checkout/back/[number]/route.ts`).
//!   The access check is `accessibleOrderId` (the signed-in owner, or the order-view token from
//!   `?t=` else the `wc_ov` cookie, `orderPageToken`). TS then asks every gateway attempt's status
//!   API (`leaveUnpaidPayment`, core payments/return-unpaid.ts), records money it finds, and marks
//!   an unpaid try; Rust never calls a gateway, so it decides from the **stored** rows, which TS has
//!   just written: money recorded → paid; not an unpaid checkout (`unpaidCheckoutAttempt`) → stay;
//!   an asked attempt whose gateway is not connected (TS throws) → stay; else reopen. Rust cannot
//!   see a gateway that was down (TS: stay); Next logs its own `left` beside a difference.
//! - `POST /rs/actions/checkout/start-plan` `{query}`: the redirect `GET /checkout/start` chose
//!   (`.../checkout/start/route.ts`): `checkoutHandoffTarget` (handoff.rs) for the `wc_cart`
//!   cart (`readCartId`), the signed-in shopper and `?pay=` (`parseCheckoutPay`). A typed
//!   `?discount=` is applied by TS first (a write); it never changes the target, so it is not read.
//!
//! Secrets: the gateway keys are decrypted in memory only to know which gateways are connected
//! (`webhooks_pay::providers::resolve`) and never logged or returned.

use super::super::db::WTx;
use super::handoff::{self, Origins};
use super::pay_actions::accessible_order;
use super::return_routes::Plan;
use super::store_credit::session_customer;
use crate::webhooks_pay::providers::{self, NoProvider};
use crate::pages::render::token_pages::sign_order_token;
use crate::AnyErr;
use serde_json::{json, Value};
use uuid::Uuid;

/// `ORDER_LINK_TTL_MS` (preorder/balance-link.ts): ten years, as `orderViewToken`.
const ORDER_LINK_TTL_MS: i64 = 10 * 365 * 86_400_000;
/// `SPLIT_TENDER_PROVIDERS` (payments/split-tender.ts).
const SPLIT_TENDER: [&str; 2] = ["gift_card", "store_credit"];
/// `OFFLINE` / `UNPAID` (order/checkout-reopen.ts).
const OFFLINE: [&str; 2] = ["cod", "manual"];
const UNPAID: [&str; 4] = ["created", "pending", "failed", "cancelled"];

/// The order fields `unpaidCheckoutAttempt` reads.
#[derive(Debug, Clone)]
pub struct Checkout {
    pub cart_id: Option<Uuid>,
    pub number: i32,
    pub status: String,
    pub draft_source: Option<String>,
    pub draft_expired: bool,
    pub checkout_paid: bool,
    pub fulfillment_status: String,
}

/// One payment row, newest first (`orderBy(desc(attempt), desc(id))`).
#[derive(Debug, Clone)]
pub struct Pay {
    pub provider: String,
    pub status: String,
    pub purpose: String,
    pub refund_needed: bool,
    /// `checkoutSession !== null`.
    pub has_session: bool,
}

/// `isOpenCheckoutDraft`: a checkout draft that has not expired.
fn open_checkout_draft(o: &Checkout) -> bool {
    o.status == "draft" && o.draft_source.as_deref() == Some("checkout") && !o.draft_expired
}

/// `unpaidCheckoutAttempt` (order/checkout-reopen.ts): the latest order attempt of a checkout the
/// shopper may check out again, or None.
pub fn unpaid_checkout_attempt<'a>(o: &Checkout, pays: &'a [Pay]) -> Option<&'a Pay> {
    if o.cart_id.is_none() || o.checkout_paid || o.fulfillment_status != "unfulfilled" {
        return None;
    }
    if o.status != "open" && !open_checkout_draft(o) {
        return None;
    }
    if pays.iter().any(|p| SPLIT_TENDER.contains(&p.provider.as_str())) {
        return None;
    }
    if pays.iter().any(|p| !UNPAID.contains(&p.status.as_str())) {
        return None;
    }
    let latest = pays.iter().find(|p| p.purpose == "order")?;
    (!OFFLINE.contains(&latest.provider.as_str())).then_some(latest)
}

/// `leaveUnpaidPayment`'s first check: an order attempt (not split tender) authorized, or captured
/// and not waiting for a refund.
pub fn paid_already(pays: &[Pay]) -> bool {
    pays.iter().any(|a| {
        a.purpose == "order" && !SPLIT_TENDER.contains(&a.provider.as_str()) && (a.status == "authorized" || (a.status == "captured" && !a.refund_needed))
    })
}

/// What `leaveUnpaidPayment` returned (`LeftPayment`), as the stored rows tell it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Left {
    Paid,
    Stay,
    Reopen(Uuid),
}

impl Left {
    fn kind(&self) -> &'static str {
        match self {
            Left::Paid => "paid",
            Left::Stay => "stay",
            Left::Reopen(_) => "reopen",
        }
    }
}

/// `leaveUnpaidPayment` without the gateway: money already recorded → paid; not an unpaid checkout
/// → stay; an asked attempt (`purpose = 'order'` with a checkout session) whose gateway is not
/// among the store's (`providers.find` misses: TS throws and stays) → stay; else reopen on the
/// order's cart. The gateway's own answer is not known here: TS records a capture it finds, so
/// when Rust reads after TS that capture is already in `pays`.
pub fn leave_from_stored(o: &Checkout, pays: &[Pay], connected: impl Fn(&str) -> bool) -> Left {
    if paid_already(pays) {
        return Left::Paid;
    }
    if unpaid_checkout_attempt(o, pays).is_none() {
        return Left::Stay;
    }
    if pays.iter().filter(|a| a.purpose == "order" && a.has_session).any(|a| !connected(&a.provider)) {
        return Left::Stay;
    }
    // Under TS's lock: `!now.o.cartId || !latest` → stay; the same snapshot here, so the same latest.
    match o.cart_id {
        Some(cart) => Left::Reopen(cart),
        None => Left::Stay,
    }
}

/// `linkRef`: a draft's placeholder number (negative) reads `D<n>`.
fn link_ref(number: i32) -> String {
    if number < 0 {
        format!("D{}", -(number as i64))
    } else {
        number.to_string()
    }
}

/// The back route's redirect for a non-reopen answer: `thankYouPath(number, orderViewToken(id))`.
pub fn thank_you_location(number: i32, order_id: &str, secret: &str, now_ms: i64) -> String {
    let token = sign_order_token("order-view", order_id, secret, ORDER_LINK_TTL_MS, now_ms);
    format!("/checkout/thank-you/{}?t={token}", link_ref(number))
}

/// The back route's redirect on reopen: the branded hand-off as it is, else the same-origin target
/// plus `?step=payment` (the typed details are still in the tab).
pub fn reopen_location(target: String) -> (&'static str, String) {
    if target.starts_with("http") {
        ("handoff", target)
    } else {
        ("checkout", format!("{target}?step=payment"))
    }
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// `URLSearchParams.get(name)`: the first value, None when absent. `query` is `nextUrl.search`.
pub fn query_get(query: &str, name: &str) -> Option<String> {
    let q = query.strip_prefix('?').unwrap_or(query);
    form_urlencoded::parse(q.as_bytes()).find(|(k, _)| k == name).map(|(_, v)| v.into_owned())
}

/// `orderPageToken(searchParams.get('t') ?? undefined)`: `?t=` when non-empty, else a non-empty cookie.
pub fn page_token(query: &str, cookie: Option<&str>) -> Option<String> {
    query_get(query, "t").filter(|t| !t.is_empty()).or_else(|| cookie.filter(|c| !c.is_empty()).map(str::to_string))
}

/// The cookies the plans read from the forwarded request.
pub struct Cookies<'a> {
    /// `wc_ov`: the order page's token.
    pub order_view: Option<&'a str>,
    /// `wc_customer`: the shopper's session.
    pub customer: Option<&'a str>,
    /// `wc_cart`, already checked as `readCartId` does (return_routes::own_cart_cookie).
    pub cart: Option<&'a str>,
}

fn back_answer(go: &str, left: Option<&Left>, location: String) -> Plan {
    Plan::Answer(json!({ "go": go, "left": left.map(Left::kind), "location": location }))
}

/// `POST checkout/back-plan`: the redirect the back route chose, from the stored state.
pub async fn back_plan(tx: &WTx<'_>, input: &Value, cookies: &Cookies<'_>, secret: &str, now_ms: i64) -> Result<Plan, AnyErr> {
    if secret.is_empty() {
        return Ok(Plan::Fallback("no settings secret".into()));
    }
    let token = page_token(s(input, "query"), cookies.order_view);
    let Some(order_id) = accessible_order(tx, s(input, "number"), cookies.customer, token.as_deref(), secret).await? else {
        return Ok(back_answer("home", None, "/".into()));
    };
    // `storeStartedPaymentProviders` opens every stored key first; one that does not open is a 500 in TS.
    let st = tx.query("select payments, apps from store where id = $1", &[&tx.store]).await?;
    let (payments, apps) = match st.first() {
        Some(r) => (r.get::<_, Option<Value>>(0).unwrap_or(Value::Null), r.get::<_, Option<Value>>(1).unwrap_or(Value::Null)),
        None => (Value::Null, Value::Null),
    };
    let installed = providers::installed_apps(&apps);
    if let Err(NoProvider::Decrypt(_)) = providers::resolve(&payments, &installed, "", secret) {
        return Ok(Plan::Fallback("back: a stored key does not open".into()));
    }
    let rows = tx
        .query(
            "select cart_id, number, status, draft_source, draft_expired_at is not null, checkout_paid_at is not null, fulfillment_status \
             from \"order\" where store_id = $1 and id = $2",
            &[&tx.store, &order_id],
        )
        .await?;
    // `readCheckout` finds nothing: stay, then the re-read finds no order either → home.
    let Some(r) = rows.first() else { return Ok(back_answer("home", Some(&Left::Stay), "/".into())) };
    let o = Checkout {
        cart_id: r.get(0),
        number: r.get(1),
        status: r.get(2),
        draft_source: r.get(3),
        draft_expired: r.get(4),
        checkout_paid: r.get(5),
        fulfillment_status: r.get(6),
    };
    let pays: Vec<Pay> = tx
        .query(
            "select provider, status, purpose, refund_needed, checkout_session from payment \
             where store_id = $1 and order_id = $2 order by attempt desc, id desc",
            &[&tx.store, &order_id],
        )
        .await?
        .iter()
        .map(|r| Pay {
            provider: r.get(0),
            status: r.get(1),
            purpose: r.get(2),
            refund_needed: r.get(3),
            has_session: r.get::<_, Option<Value>>(4).is_some_and(|v| !v.is_null()),
        })
        .collect();
    // `providers.find((p) => p.id === a.provider)`: the exact id.
    let connected = |id: &str| providers::resolve(&payments, &installed, id, secret).is_ok_and(|p| p.id == id);
    let left = leave_from_stored(&o, &pays, connected);
    let Left::Reopen(cart) = left else {
        return Ok(back_answer("order-page", Some(&left), thank_you_location(o.number, &order_id.to_string(), secret, now_ms)));
    };
    let origins = match handoff::store_origins(tx).await? {
        Ok(o) => o,
        Err(why) => return Ok(Plan::Fallback(format!("back: {why}"))),
    };
    // `currentCustomer`: only a branded hand-off carries the shopper.
    let customer = match origins {
        Origins::Same => None,
        Origins::Split { .. } => session_customer(tx, cookies.customer, secret).await?.map(|c| c.to_string()),
    };
    let target = handoff::handoff_target(&tx.store.to_string(), Some(&cart.to_string()), customer.as_deref(), &origins, secret, None, true, now_ms);
    let (go, location) = reopen_location(target);
    Ok(back_answer(go, Some(&left), location))
}

/// `POST checkout/start-plan`: the redirect the start route chose.
pub async fn start_plan(tx: &WTx<'_>, input: &Value, cookies: &Cookies<'_>, secret: &str, now_ms: i64) -> Result<Plan, AnyErr> {
    if secret.is_empty() {
        return Ok(Plan::Fallback("no settings secret".into()));
    }
    let query = s(input, "query");
    let pay = handoff::parse_checkout_pay(query_get(query, "pay").as_deref());
    let answer = |go: &str, location: String| Plan::Answer(json!({ "go": go, "location": location }));
    let Some(cart) = cookies.cart else { return Ok(answer("cart", "/cart".into())) };
    let origins = match handoff::store_origins(tx).await? {
        Ok(o) => o,
        Err(why) => return Ok(Plan::Fallback(format!("start: {why}"))),
    };
    let customer = match origins {
        Origins::Same => None,
        Origins::Split { .. } => session_customer(tx, cookies.customer, secret).await?.map(|c| c.to_string()),
    };
    let target = handoff::handoff_target(&tx.store.to_string(), Some(cart), customer.as_deref(), &origins, secret, pay, false, now_ms);
    Ok(answer(if target.starts_with("http") { "handoff" } else { "checkout" }, target))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pages::render::token_pages::verify_order_token;

    const SECRET: &str = "settings-secret";
    const NOW: i64 = 1_767_225_600_000;
    const CART: &str = "0190bbbb-0000-7000-8000-000000000002";

    fn open_order() -> Checkout {
        Checkout {
            cart_id: Some(Uuid::parse_str(CART).unwrap()),
            number: 2441,
            status: "open".into(),
            draft_source: None,
            draft_expired: false,
            checkout_paid: false,
            fulfillment_status: "unfulfilled".into(),
        }
    }

    fn pay(provider: &str, status: &str) -> Pay {
        Pay { provider: provider.into(), status: status.into(), purpose: "order".into(), refund_needed: false, has_session: true }
    }

    fn all(_: &str) -> bool {
        true
    }

    // ---- routes_parity.json: the same cases routes-parity.test.ts runs through the TS functions ----

    fn parity() -> Value {
        serde_json::from_str(include_str!("routes_parity.json")).unwrap()
    }

    fn opt<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
        v.get(k).and_then(Value::as_str)
    }

    #[test]
    fn parity_origins() {
        let f = parity();
        for c in f["origins"].as_array().unwrap() {
            let (primary, sub, fallback) = (opt(c, "primary"), opt(c, "subdomain"), opt(c, "fallback").unwrap());
            assert_eq!(handoff::storefront_origin(primary, fallback).unwrap(), c["store"], "{c}");
            assert_eq!(handoff::checkout_origin(primary, sub, fallback).unwrap(), c["checkout"], "{c}");
            let want = if c["store"] == c["checkout"] {
                Origins::Same
            } else {
                Origins::Split { store: c["store"].as_str().unwrap().into(), checkout: c["checkout"].as_str().unwrap().into() }
            };
            assert_eq!(handoff::origins(primary, sub, Some(fallback)).unwrap(), want, "{c}");
        }
    }

    #[test]
    fn parity_handoff_targets() {
        let f = parity();
        let (secret, now, store) = (f["secret"].as_str().unwrap(), f["nowMs"].as_i64().unwrap(), f["store"].as_str().unwrap());
        for c in f["handoff"].as_array().unwrap() {
            let (so, co) = (opt(c, "storeOrigin").unwrap(), opt(c, "checkoutOrigin").unwrap());
            let origins = if so == co { Origins::Same } else { Origins::Split { store: so.into(), checkout: co.into() } };
            let got = handoff::handoff_target(store, opt(c, "cart"), opt(c, "customer"), &origins, secret, opt(c, "pay"), c["buyNow"].as_bool().unwrap(), now);
            assert_eq!(got, c["target"].as_str().unwrap(), "{c}");
        }
    }

    #[test]
    fn parity_unpaid_attempts() {
        let f = parity();
        for c in f["unpaid"].as_array().unwrap() {
            let o = &c["order"];
            let order = Checkout {
                cart_id: opt(o, "cartId").map(|s| Uuid::parse_str(s).unwrap()),
                number: 1,
                status: opt(o, "status").unwrap().into(),
                draft_source: opt(o, "draftSource").map(str::to_string),
                draft_expired: o["draftExpired"].as_bool().unwrap(),
                checkout_paid: o["checkoutPaid"].as_bool().unwrap(),
                fulfillment_status: opt(o, "fulfillmentStatus").unwrap().into(),
            };
            let pays: Vec<Pay> = c["pays"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| Pay {
                    provider: opt(p, "provider").unwrap().into(),
                    status: opt(p, "status").unwrap().into(),
                    purpose: opt(p, "purpose").unwrap().into(),
                    refund_needed: false,
                    has_session: true,
                })
                .collect();
            let got = unpaid_checkout_attempt(&order, &pays).map(|l| pays.iter().position(|p| std::ptr::eq(p, l)).unwrap());
            assert_eq!(got, c["latest"].as_u64().map(|i| i as usize), "{}", c["name"]);
        }
    }

    // ---- unpaidCheckoutAttempt ----

    #[test]
    fn unpaid_attempt_is_the_latest_gateway_try_of_an_open_checkout() {
        let o = open_order();
        let pays = [pay("snapmint", "failed"), pay("razorpay", "cancelled")];
        assert_eq!(unpaid_checkout_attempt(&o, &pays).unwrap().provider, "snapmint");
        // A balance attempt before it is skipped for the latest order one.
        let mut bal = pay("razorpay", "created");
        bal.purpose = "balance".into();
        let pays = [bal, pay("velocity", "pending")];
        assert_eq!(unpaid_checkout_attempt(&o, &pays).unwrap().provider, "velocity");
    }

    #[test]
    fn unpaid_attempt_refuses_what_typescript_refuses() {
        let pays = [pay("snapmint", "failed")];
        let mut o = open_order();
        o.cart_id = None;
        assert!(unpaid_checkout_attempt(&o, &pays).is_none());
        let mut o = open_order();
        o.checkout_paid = true;
        assert!(unpaid_checkout_attempt(&o, &pays).is_none());
        let mut o = open_order();
        o.fulfillment_status = "fulfilled".into();
        assert!(unpaid_checkout_attempt(&o, &pays).is_none());
        for status in ["cancelled", "closed", "archived"] {
            let mut o = open_order();
            o.status = status.into();
            assert!(unpaid_checkout_attempt(&o, &pays).is_none(), "{status}");
        }
        // Drafts: only an open checkout draft.
        let mut o = open_order();
        o.status = "draft".into();
        o.draft_source = Some("checkout".into());
        assert!(unpaid_checkout_attempt(&o, &pays).is_some());
        o.draft_expired = true;
        assert!(unpaid_checkout_attempt(&o, &pays).is_none());
        o.draft_expired = false;
        o.draft_source = Some("staff".into());
        assert!(unpaid_checkout_attempt(&o, &pays).is_none());
        // Gift card or store credit on it, anything paid or held, offline, no order attempt.
        let o = open_order();
        assert!(unpaid_checkout_attempt(&o, &[pay("snapmint", "failed"), pay("gift_card", "failed")]).is_none());
        assert!(unpaid_checkout_attempt(&o, &[pay("snapmint", "failed"), pay("store_credit", "created")]).is_none());
        for held in ["captured", "authorized", "refunded", "partially_refunded"] {
            assert!(unpaid_checkout_attempt(&o, &[pay("snapmint", "failed"), pay("razorpay", held)]).is_none(), "{held}");
        }
        assert!(unpaid_checkout_attempt(&o, &[pay("cod", "created")]).is_none());
        assert!(unpaid_checkout_attempt(&o, &[pay("manual", "pending")]).is_none());
        assert!(unpaid_checkout_attempt(&o, &[]).is_none());
    }

    // ---- leaveUnpaidPayment from stored rows ----

    #[test]
    fn money_already_recorded_is_paid() {
        let o = open_order();
        assert_eq!(leave_from_stored(&o, &[pay("snapmint", "captured")], all), Left::Paid);
        assert_eq!(leave_from_stored(&o, &[pay("snapmint", "failed"), pay("razorpay", "authorized")], all), Left::Paid);
        // Captured but flagged to refund (money on a replaced try): not paid, and not reopened.
        let mut p = pay("razorpay", "captured");
        p.refund_needed = true;
        assert_eq!(leave_from_stored(&o, &[p], all), Left::Stay);
        // A captured gift card alone is not the order paid.
        assert_eq!(leave_from_stored(&o, &[pay("gift_card", "captured")], all), Left::Stay);
        // A paid balance is not the checkout paid either (and holds the order: stay).
        let mut b = pay("razorpay", "captured");
        b.purpose = "balance".into();
        assert_eq!(leave_from_stored(&o, &[b], all), Left::Stay);
    }

    #[test]
    fn an_unpaid_checkout_reopens_on_its_cart() {
        let o = open_order();
        let cart = Uuid::parse_str(CART).unwrap();
        for status in ["created", "pending", "failed", "cancelled"] {
            assert_eq!(leave_from_stored(&o, &[pay("snapmint", status)], all), Left::Reopen(cart), "{status}");
        }
        // No checkout session on the try: nothing to ask, still reopens.
        let mut p = pay("snapmint", "created");
        p.has_session = false;
        assert_eq!(leave_from_stored(&o, &[p], |_| false), Left::Reopen(cart));
    }

    #[test]
    fn a_gateway_no_longer_connected_stays() {
        let o = open_order();
        // TS: `payment provider … is gone` is thrown and caught: nothing changes.
        assert_eq!(leave_from_stored(&o, &[pay("snapmint", "failed")], |id| id != "snapmint"), Left::Stay);
        // Any asked try counts, not only the latest.
        let pays = [pay("razorpay", "failed"), pay("snapmint", "cancelled")];
        assert_eq!(leave_from_stored(&o, &pays, |id| id == "razorpay"), Left::Stay);
        // A balance try is never asked.
        let mut b = pay("velocity", "created");
        b.purpose = "balance".into();
        assert_eq!(leave_from_stored(&o, &[pay("razorpay", "failed"), b], |id| id == "razorpay"), Left::Reopen(Uuid::parse_str(CART).unwrap()));
    }

    #[test]
    fn a_return_never_makes_an_order_paid() {
        // A try the shopper says they paid but the store has not recorded: never paid here. Only
        // a stored capture (the webhook, or TS's status check) is.
        let o = open_order();
        for status in ["created", "pending"] {
            assert_ne!(leave_from_stored(&o, &[pay("snapmint", status)], all), Left::Paid);
        }
    }

    #[test]
    fn replaying_back_decides_the_same() {
        // After TS marked the try (cancelled, with its note), the stored rows still reopen.
        let o = open_order();
        let before = leave_from_stored(&o, &[pay("snapmint", "pending")], all);
        let after = leave_from_stored(&o, &[pay("snapmint", "cancelled")], all);
        assert_eq!(before, after);
    }

    // ---- locations ----

    #[test]
    fn thank_you_location_mints_an_order_view_token() {
        let id = "0190aaaa-0000-7000-8000-000000000001";
        let loc = thank_you_location(2441, id, SECRET, NOW);
        let t = loc.strip_prefix("/checkout/thank-you/2441?t=").unwrap();
        assert_eq!(verify_order_token("order-view", t, SECRET, NOW as f64).as_deref(), Some(id));
        assert!(verify_order_token("order-view", t, "other", NOW as f64).is_none());
        assert!(thank_you_location(-57, id, SECRET, NOW).starts_with("/checkout/thank-you/D57?t="));
    }

    #[test]
    fn reopen_goes_to_buy_now_checkout_on_the_payment_step() {
        let target = handoff::handoff_target("s", Some(CART), None, &Origins::Same, SECRET, None, true, NOW);
        assert_eq!(reopen_location(target), ("checkout", "/checkout/now?step=payment".to_string()));
        let split = Origins::Split { store: "https://shop.in".into(), checkout: "https://checkout.shop.in".into() };
        let target = handoff::handoff_target("s", Some(CART), Some("c1"), &split, SECRET, None, true, NOW);
        let (go, loc) = reopen_location(target.clone());
        assert_eq!((go, loc.as_str()), ("handoff", target.as_str()));
        assert!(loc.starts_with("https://checkout.shop.in/c/s.0190bbbb-0000-7000-8000-000000000002.c1.") && !loc.contains("step="));
    }

    #[test]
    fn page_token_prefers_a_non_empty_query() {
        assert_eq!(page_token("?t=abc", Some("ck")).as_deref(), Some("abc"));
        assert_eq!(page_token("?t=&x=1", Some("ck")).as_deref(), Some("ck"));
        assert_eq!(page_token("", Some("ck")).as_deref(), Some("ck"));
        assert_eq!(page_token("", Some("")), None);
        assert_eq!(page_token("?t=a&t=b", None).as_deref(), Some("a"));
        assert_eq!(page_token("t=a%2Eb", None).as_deref(), Some("a.b"));
    }

    #[test]
    fn query_get_is_the_first_value() {
        assert_eq!(query_get("?pay=snapmint&pay=velocity", "pay").as_deref(), Some("snapmint"));
        assert_eq!(query_get("?x=1", "pay"), None);
        assert_eq!(handoff::parse_checkout_pay(query_get("?pay=SNAPMINT", "pay").as_deref()), None);
        assert_eq!(handoff::parse_checkout_pay(query_get("?pay=velocity", "pay").as_deref()), Some("velocity"));
    }
}
