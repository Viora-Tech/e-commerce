//! What TS would ask the gateway when it starts the Pay press's payment (Rust checkout step 11,
//! shadow), computed read only and never sent. `claimAttempt` / `paymentRequestFor`
//! (packages/core/src/payments/attempts.ts) builds one `CreatePaymentInput`; each adapter turns it
//! into its own create call (Razorpay `orders.create`, Cashfree `POST /orders`, Snapmint
//! `POST /api/pub/carts`, Velocity `POST /merchant/api/orders`, Decentro `POST /v3/payments/upi/link`).
//!
//! Both are answered here as a **view**: the same shape Next builds from what TS really sent
//! (`apps/storefront/src/lib/storefront-rs/gateway-start-view.ts`), so the shadow compares them
//! leaf by leaf. The view never holds personal data or keys:
//! - name, phone, email, IP and every address field are `*` (given) or null (not given);
//! - the order id, order and draft numbers and the attempt key are shapes (`uuid`, `#`, `uuid:2`):
//!   the order does not exist yet when Rust is asked;
//! - nothing from a gateway's saved settings is read (keys, merchant ids, notify URL, display name,
//!   EMI type): those parts of a call are left out on both sides.
//!
//! Nothing here reads the database, the network or a key: `place_decision.rs` gathers the facts.
use super::gst::state_name;
use super::methods::Settings;
use serde_json::{json, Map, Value};

/// The delivery address as the order row will hold it (`paymentAddress`). Kept in memory only.
#[derive(Clone, Debug, Default)]
pub struct Addr {
    pub name: String,
    pub line1: String,
    pub line2: Option<String>,
    pub city: String,
    pub state: String,
    pub postal: String,
    pub country: String,
}

/// One order line as `paymentRequestFor` lists it.
#[derive(Clone, Debug)]
pub struct Line {
    pub title: String,
    pub variant_title: Option<String>,
    pub quantity: i64,
    pub unit: i64,
    pub sku: Option<String>,
}

impl Line {
    /// `Title / Variant`, or the title alone for `Default` (and no variant title).
    pub fn shown_title(&self) -> String {
        match self.variant_title.as_deref() {
            Some(v) if !v.is_empty() && v != "Default" => format!("{} / {v}", self.title),
            _ => self.title.clone(),
        }
    }
}

/// The facts one gateway start is built from.
#[derive(Clone, Debug, Default)]
pub struct Start {
    pub provider: String,
    pub amount: i64,
    /// A checkout draft: the gateway is told its draft number, not an order number.
    pub draft: bool,
    /// The attempt number in `<orderId>:<attempt>` (1 for a new order).
    pub attempt: i64,
    pub email: Option<String>,
    pub phone: Option<String>,
    /// `shopperIp ?? order.tracking.ip`.
    pub ip: Option<String>,
    pub ship: Option<Addr>,
    pub lines: Vec<Line>,
    /// `storefrontOriginFor`; None when Rust cannot tell.
    pub origin: Option<String>,
    /// Razorpay and Cashfree only (`isGatewayProvider`): the store's name.
    pub merchant_name: Option<String>,
    /// Razorpay and Cashfree only: `methodsForGateway` (None: whatever the account offers).
    pub methods: Option<Vec<String>>,
    pub capture_manual: bool,
}

/// `GATEWAY_PROVIDER_IDS`.
pub const GATEWAYS: [&str; 2] = ["razorpay", "cashfree"];
/// `MANUAL_CAPTURE_GATEWAYS`.
const MANUAL_CAPTURE: [&str; 1] = ["razorpay"];

/// What `gatewayOptions` adds for a gateway: (merchant name, methods, manual capture).
pub fn gateway_options(provider: &str, store_name: Option<&str>, settings: &Settings) -> (Option<String>, Option<Vec<String>>, bool) {
    if !GATEWAYS.contains(&provider) {
        return (None, None, false);
    }
    // `methodsForGateway(settings, id)` is asked without `supports`: every gateway can take all.
    let on = settings.methods_for_gateway(provider, &|_| None);
    let methods = on.filter(|m| !m.is_empty()).map(|m| m.into_iter().map(String::from).collect());
    let manual = MANUAL_CAPTURE.contains(&provider) && settings.j.get("capture").and_then(|c| c.get(provider)).and_then(|m| m.as_str()) == Some("manual");
    (store_name.map(String::from), methods, manual)
}

fn given<T>(v: Option<T>) -> Value {
    if v.is_some() {
        json!("*")
    } else {
        Value::Null
    }
}

/// `*` for a non-empty text (JavaScript truthiness), else null.
fn truthy(v: Option<&str>) -> Value {
    given(v.filter(|s| !s.is_empty()))
}

/// JavaScript `.length`: UTF-16 code units.
fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// JavaScript `s.slice(0, n)` on UTF-16 code units.
fn js_clip(s: &str, n: usize) -> String {
    if js_len(s) <= n {
        return s.to_string();
    }
    String::from_utf16_lossy(&s.encode_utf16().take(n).collect::<Vec<u16>>())
}

fn js_trim(s: &str) -> &str {
    crate::actions::zodish::js_trim(s)
}

/// `Number((paise / 100).toFixed(2))` printed as JavaScript prints it (`1234.5`, `99`, `0.05`).
pub fn rupees(paise: i64) -> String {
    let sign = if paise < 0 { "-" } else { "" };
    let (whole, frac) = (paise.unsigned_abs() / 100, paise.unsigned_abs() % 100);
    match frac {
        0 => format!("{sign}{whole}"),
        f if f % 10 == 0 => format!("{sign}{whole}.{}", f / 10),
        f => format!("{sign}{whole}.{f:02}"),
    }
}

/// `(paise / 100).toFixed(2)`.
pub fn fixed2(paise: i64) -> String {
    let sign = if paise < 0 { "-" } else { "" };
    format!("{sign}{}.{:02}", paise.unsigned_abs() / 100, paise.unsigned_abs() % 100)
}

fn digits(s: &str) -> String {
    s.chars().filter(char::is_ascii_digit).collect()
}

/// `snapmintMobile` / `velocityMobile`: a 10-digit Indian mobile (6-9 first), +91 or 0 taken off.
pub fn indian_mobile(raw: Option<&str>) -> bool {
    let d = digits(raw.unwrap_or(""));
    let local = if d.len() == 12 && d.starts_with("91") { &d[2..] } else { &d[..] };
    let t = if local.len() == 11 && local.starts_with('0') { &local[1..] } else { local };
    t.len() == 10 && t.starts_with(['6', '7', '8', '9'])
}

/// Snapmint's `isIp`: `^\d{1,3}(\.\d{1,3}){3}$`, or hex, `:` and `.` only with a `:`.
pub fn is_ip(v: &str) -> bool {
    let parts: Vec<&str> = v.split('.').collect();
    let v4 = parts.len() == 4 && parts.iter().all(|p| (1..=3).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()));
    let v6 = !v.is_empty() && v.contains(':') && v.bytes().all(|b| b.is_ascii_hexdigit() || b == b':' || b == b'.');
    v4 || v6
}

/// `splitName` presence: (first, middle, last) given.
fn name_parts(full: &str) -> (bool, bool, bool) {
    let n = js_trim(full).split_whitespace().count();
    (n >= 1, n >= 3, n >= 2)
}

/// `CASHFREE_METHOD_CODES`.
fn cashfree_codes(m: &str) -> &'static [&'static str] {
    match m {
        "upi" => &["upi"],
        "card" => &["cc", "dc", "ccc", "ppc"],
        "netbanking" => &["nb"],
        "wallet" => &["app"],
        "emi" => &["paylater", "cardlessemi", "dcemi", "ccemi"],
        _ => &[],
    }
}

fn number_part(draft: bool) -> &'static str {
    if draft {
        "d#"
    } else {
        "o#"
    }
}

fn address_view(a: &Addr) -> Value {
    json!({
        "name": "*", "line1": "*", "line2": given(a.line2.as_ref()), "city": "*", "state": "*",
        "stateName": given(state_name(Some(&a.state.to_uppercase()))),
        "postalCode": "*", "country": "*",
    })
}

/// A line as the views list it (sorted: TS reads order lines back in no set order).
fn line_key(l: &Line) -> String {
    format!("{}x {} @{} {}", l.quantity, l.shown_title(), l.unit, l.sku.as_deref().unwrap_or("-"))
}

fn sorted(mut v: Vec<String>) -> Vec<String> {
    v.sort();
    v
}

/// The `CreatePaymentInput` view.
pub fn start_view(s: &Start) -> Value {
    json!({
        "provider": s.provider,
        "amountPaise": s.amount,
        "currency": "INR",
        // Rust hands back an order in another currency, so it never has a market charge.
        "presentment": Value::Null,
        "ref": if s.draft { "draft" } else { "order" },
        "key": format!("uuid:{}", s.attempt),
        "customer": {
            "email": given(s.email.as_ref()),
            "phone": given(s.phone.as_ref()),
            "name": given(s.ship.as_ref()),
            "ip": given(s.ip.as_ref()),
        },
        "shipping": s.ship.as_ref().map(address_view),
        // Checkout never writes a billing address of its own.
        "billing": Value::Null,
        "storefrontOrigin": s.origin,
        "lines": sorted(s.lines.iter().map(line_key).collect()),
        "merchantName": s.merchant_name,
        "methods": s.methods.as_ref().map(|m| m.join(",")),
        "capture": if s.capture_manual { json!("manual") } else { Value::Null },
    })
}

/// Razorpay `orders.create` (`buildReceipt`, `buildOrderNotes`, `payment_capture`).
fn razorpay(s: &Start) -> Value {
    let base = if s.draft { "draft-D#" } else { "order-#" };
    let receipt = if s.attempt != 1 { format!("{base}-{}", s.attempt) } else { base.to_string() };
    let mut notes = Map::new();
    notes.insert("orderId".into(), json!("uuid"));
    if s.draft {
        notes.insert("draft_id".into(), json!("uuid"));
        notes.insert("draftNumber".into(), json!("D#"));
    } else {
        notes.insert("orderNumber".into(), json!("#"));
    }
    notes.insert("idempotencyKey".into(), json!(format!("uuid:{}", s.attempt)));
    if let Some(a) = &s.ship {
        let fields = [
            ("shipping_name", Some(&a.name)),
            ("shipping_line1", Some(&a.line1)),
            ("shipping_line2", a.line2.as_ref()),
            ("shipping_city", Some(&a.city)),
            ("shipping_state", Some(&a.state)),
            ("shipping_postal_code", Some(&a.postal)),
            ("shipping_country", Some(&a.country)),
        ];
        for (k, v) in fields {
            if v.is_some_and(|v| !v.is_empty()) {
                notes.insert(k.into(), json!("*"));
            }
        }
    }
    let basket = s.lines.iter().map(|l| format!("{}x {} @{}", l.quantity, l.shown_title(), fixed2(l.unit))).collect::<Vec<_>>().join("; ");
    if !basket.is_empty() {
        notes.insert("basket".into(), json!(js_clip(&basket, 256)));
    }
    json!({
        "amount": s.amount,
        "currency": "INR",
        "receipt": receipt,
        "paymentCapture": !s.capture_manual,
        "notes": notes,
    })
}

/// Cashfree `POST /orders` (`buildCashfreeOrder`).
fn cashfree(s: &Start) -> Value {
    if digits(s.phone.as_deref().unwrap_or("")).len() < 10 {
        return json!({ "error": "Cashfree needs a 10-digit phone number" });
    }
    let mut customer = vec!["customer_id", "customer_phone"];
    let fits = |v: Option<&str>| v.is_some_and(|v| (3..=100).contains(&js_len(v)));
    if fits(s.email.as_deref()) {
        customer.push("customer_email");
    }
    if fits(s.ship.as_ref().map(|a| a.name.as_str())) {
        customer.push("customer_name");
    }
    let methods = s.methods.as_ref().filter(|m| !m.is_empty()).map(|m| m.iter().flat_map(|x| cashfree_codes(x).iter().copied()).collect::<Vec<_>>().join(","));
    let tags = if s.draft { "orderId,idempotencyKey" } else { "orderId,orderNumber,idempotencyKey" };
    json!({
        "orderId": format!("{}_hex8_{}", number_part(s.draft), s.attempt),
        "orderAmount": rupees(s.amount),
        "orderCurrency": "INR",
        "customer": customer.join(","),
        // `returnUrl` is never set by `paymentRequestFor`; the notify URL is the saved settings'.
        "returnUrl": Value::Null,
        "paymentMethods": methods,
        "tags": tags,
        "orderNote": if s.draft { Value::Null } else { json!("Order #") },
        "idempotencyHeader": true,
    })
}

/// Snapmint `POST /api/pub/carts` (`buildSnapmintCart`, less `merchantId`).
fn snapmint(s: &Start) -> Value {
    if !indian_mobile(s.phone.as_deref()) {
        return json!({ "error": "Snapmint needs a 10-digit Indian mobile number" });
    }
    // Local development's loopback stand-in (NODE_ENV=development) is not followed.
    if !s.ip.as_deref().map(js_trim).is_some_and(is_ip) {
        return json!({ "error": "Snapmint needs the shopper's IP address" });
    }
    let Some(ship) = &s.ship else { return json!({ "error": "Snapmint needs a delivery address" }) };
    let Some(origin) = s.origin.as_deref().filter(|o| !o.is_empty()) else { return json!({ "error": "Snapmint needs the store address" }) };
    let back = |outcome: &str| format!("{}/checkout/return/snapmint?outcome={outcome}", origin.strip_suffix('/').unwrap_or(origin));
    let (first, middle, last) = name_parts(&ship.name);
    let products = s.lines.iter().map(|l| format!("{}|{}|{}|{}", l.sku.as_deref().unwrap_or(""), l.shown_title(), rupees(l.unit), l.quantity)).collect();
    json!({
        "merchantOrderId": format!("{}_hex8_{}", number_part(s.draft), s.attempt),
        "orderValue": fixed2(s.amount),
        "ip": "*",
        "products": sorted(products),
        "merchantConfirmationUrl": back("success"),
        "merchantFailureUrl": back("failure"),
        "mobile": "*",
        "firstName": if first { json!("*") } else { Value::Null },
        "middleName": if middle { json!("*") } else { Value::Null },
        "lastName": if last { json!("*") } else { Value::Null },
        "email": truthy(s.email.as_deref()),
        "billingAddress": "shipping",
        "shippingAddress": "*",
    })
}

/// Velocity `POST /merchant/api/orders` (`buildVelocityOrder`, less `emi_type`).
fn velocity(s: &Start) -> Value {
    if !indian_mobile(s.phone.as_deref()) {
        return json!({ "error": "Velocity needs a 10-digit Indian mobile number" });
    }
    let Some(ship) = &s.ship else { return json!({ "error": "Velocity needs a delivery address" }) };
    if s.origin.as_deref().is_none_or(str::is_empty) {
        return json!({ "error": "Velocity needs the store address" });
    }
    let mut items: Vec<String> = s.lines.iter().map(|l| format!("{}|{}|{}|{}", l.shown_title(), rupees(l.unit), l.quantity, rupees(l.unit * l.quantity))).collect();
    let gap = s.amount - s.lines.iter().map(|l| l.unit * l.quantity).sum::<i64>();
    if gap > 0 {
        items.push(format!("Shipping and other charges|{}|1|{}", rupees(gap), rupees(gap)));
    }
    json!({
        "orderId": format!("{}_hex32_{}_{}", number_part(s.draft), s.attempt, s.amount),
        "customer": {
            "name": truthy(Some(js_trim(&ship.name))),
            "phone": "*",
            "email": truthy(s.email.as_deref()),
            "address": "*",
        },
        "totalPrice": rupees(s.amount),
        "totalDiscount": if gap < 0 { rupees(-gap) } else { "0".into() },
        "lineItems": sorted(items),
    })
}

/// Decentro `POST /v3/payments/upi/link` (`decentroReferenceId`, amount, purpose).
fn decentro(s: &Start) -> Value {
    if s.amount < 500 {
        return json!({ "error": "Decentro takes UPI payments of \u{20b9}5 or more." });
    }
    json!({
        "referenceId": format!("uuid-{}", s.attempt),
        "amount": rupees(s.amount),
        "purposeMessage": if s.draft { "Order payment" } else { "Order #" },
        "expiryMinutes": 30,
    })
}

/// The gateway's own create call, for the gateways this covers; None for the rest (cash on
/// delivery, bank transfer, the QR-only providers).
pub fn params_view(s: &Start) -> Option<Value> {
    Some(match s.provider.as_str() {
        "razorpay" => razorpay(s),
        "cashfree" => cashfree(s),
        "snapmint" => snapmint(s),
        "velocity" => velocity(s),
        "decentro" => decentro(s),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::actions::checkout::pay_settings::parse_payment_settings;

    fn addr() -> Addr {
        Addr {
            name: "Asha Rani Verma".into(),
            line1: "12 MG Road".into(),
            line2: None,
            city: "Pune".into(),
            state: "mh".into(),
            postal: "411001".into(),
            country: "IN".into(),
        }
    }

    fn start(provider: &str) -> Start {
        Start {
            provider: provider.into(),
            amount: 123_450,
            draft: false,
            attempt: 1,
            email: Some("asha@example.in".into()),
            phone: Some("+91 98765 43210".into()),
            ip: Some("203.0.113.9".into()),
            ship: Some(addr()),
            lines: vec![
                Line { title: "Kunai mouse".into(), variant_title: Some("Black".into()), quantity: 1, unit: 100_000, sku: Some("KUN-BLK".into()) },
                Line { title: "Glass pad".into(), variant_title: Some("Default".into()), quantity: 2, unit: 10_000, sku: None },
            ],
            origin: Some("https://shop.example.in".into()),
            merchant_name: None,
            methods: None,
            capture_manual: false,
        }
    }

    /// No personal data, in any view of any gateway: the fake's name, phone, email, IP, street,
    /// city and PIN code never appear.
    fn assert_private(v: &Value) {
        let text = v.to_string();
        for secret in ["Asha", "Verma", "98765", "asha@", "203.0.113", "MG Road", "Pune", "411001"] {
            assert!(!text.contains(secret), "{secret} leaked: {text}");
        }
    }

    /// The shared fake (`gateway_start_fixture.json`): Next's view of the same start must match it
    /// too (`gateway-start-view.test.ts`).
    #[test]
    fn every_gateway_matches_the_shared_fixture() {
        let fx: Value = serde_json::from_str(include_str!("gateway_start_fixture.json")).unwrap();
        let mut s = start("razorpay");
        s.attempt = 2;
        s.merchant_name = Some("Waimers".into());
        s.methods = Some(vec!["upi".into(), "card".into()]);
        assert_eq!(start_view(&s), fx["start"]);
        for provider in ["razorpay", "cashfree", "snapmint", "velocity", "decentro"] {
            s.provider = provider.into();
            let v = params_view(&s).unwrap();
            assert_private(&v);
            assert_eq!(v, fx["params"][provider], "{provider}");
        }
    }

    #[test]
    fn money_prints_as_javascript_does() {
        assert_eq!(rupees(123_450), "1234.5");
        assert_eq!(rupees(123_405), "1234.05");
        assert_eq!(rupees(9_900), "99");
        assert_eq!(rupees(5), "0.05");
        assert_eq!(rupees(0), "0");
        assert_eq!(fixed2(123_450), "1234.50");
        assert_eq!(fixed2(9_900), "99.00");
        assert_eq!(js_clip("ab\u{1F600}c", 3), "ab\u{FFFD}");
        assert_eq!(js_clip("abc", 5), "abc");
    }

    #[test]
    fn the_common_request_is_masked_and_shaped() {
        let mut s = start("razorpay");
        s.merchant_name = Some("Waimers".into());
        s.methods = Some(vec!["upi".into(), "card".into()]);
        let v = start_view(&s);
        assert_private(&v);
        assert_eq!(v["amountPaise"], 123_450);
        assert_eq!(v["ref"], "order");
        assert_eq!(v["key"], "uuid:1");
        assert_eq!(v["customer"], json!({ "email": "*", "phone": "*", "name": "*", "ip": "*" }));
        assert_eq!(v["shipping"]["stateName"], "*", "a known state code, any case");
        assert_eq!(v["shipping"]["line2"], Value::Null);
        assert_eq!(v["billing"], Value::Null);
        assert_eq!(v["lines"], json!(["1x Kunai mouse / Black @100000 KUN-BLK", "2x Glass pad @10000 -"]));
        assert_eq!(v["methods"], "upi,card");
        assert_eq!(v["capture"], Value::Null);
        // A draft retried: its draft number, the next attempt.
        s.draft = true;
        s.attempt = 3;
        s.ship = None;
        let v = start_view(&s);
        assert_eq!((v["ref"].as_str(), v["key"].as_str()), (Some("draft"), Some("uuid:3")));
        assert_eq!(v["customer"]["name"], Value::Null, "the name comes from the delivery address");
        assert_eq!(v["shipping"], Value::Null);
    }

    #[test]
    fn razorpay_receipt_notes_and_capture() {
        let mut s = start("razorpay");
        let v = params_view(&s).unwrap();
        assert_private(&v);
        assert_eq!(v["amount"], 123_450);
        assert_eq!(v["receipt"], "order-#");
        assert_eq!(v["paymentCapture"], true);
        assert_eq!(v["notes"]["orderNumber"], "#");
        assert_eq!(v["notes"]["shipping_name"], "*");
        assert!(v["notes"].get("shipping_line2").is_none(), "an empty line is left out");
        assert!(v["notes"].get("draftNumber").is_none());
        assert_eq!(v["notes"]["basket"], "1x Kunai mouse / Black @1000.00; 2x Glass pad @100.00");
        s.draft = true;
        s.attempt = 2;
        s.capture_manual = true;
        let v = params_view(&s).unwrap();
        assert_eq!(v["receipt"], "draft-D#-2");
        assert_eq!(v["paymentCapture"], false);
        assert_eq!((v["notes"]["draftNumber"].as_str(), v["notes"]["draft_id"].as_str()), (Some("D#"), Some("uuid")));
        assert!(v["notes"].get("orderNumber").is_none());
        // A long basket is cut at 256 UTF-16 units, as Razorpay's note limit.
        s.lines = vec![Line { title: "x".repeat(300), variant_title: None, quantity: 1, unit: 100, sku: None }];
        assert_eq!(js_len(params_view(&s).unwrap()["notes"]["basket"].as_str().unwrap()), 256);
    }

    #[test]
    fn cashfree_order_customer_and_methods() {
        let mut s = start("cashfree");
        s.methods = Some(vec!["upi".into(), "card".into()]);
        let v = params_view(&s).unwrap();
        assert_private(&v);
        assert_eq!(v["orderId"], "o#_hex8_1");
        assert_eq!(v["orderAmount"], "1234.5");
        assert_eq!(v["customer"], "customer_id,customer_phone,customer_email,customer_name");
        assert_eq!(v["paymentMethods"], "upi,cc,dc,ccc,ppc");
        assert_eq!(v["tags"], "orderId,orderNumber,idempotencyKey");
        assert_eq!(v["orderNote"], "Order #");
        // A two-letter name and no methods row; a draft has no order note or number tag.
        s.ship.as_mut().unwrap().name = "Al".into();
        s.methods = None;
        s.draft = true;
        let v = params_view(&s).unwrap();
        assert_eq!(v["customer"], "customer_id,customer_phone,customer_email");
        assert_eq!(v["paymentMethods"], Value::Null);
        assert_eq!(v["orderId"], "d#_hex8_1");
        assert_eq!(v["orderNote"], Value::Null);
        assert_eq!(v["tags"], "orderId,idempotencyKey");
        s.phone = Some("12345".into());
        assert_eq!(params_view(&s).unwrap(), json!({ "error": "Cashfree needs a 10-digit phone number" }));
    }

    #[test]
    fn snapmint_cart_and_its_refusals() {
        let mut s = start("snapmint");
        let v = params_view(&s).unwrap();
        assert_private(&v);
        assert_eq!(v["merchantOrderId"], "o#_hex8_1");
        assert_eq!(v["orderValue"], "1234.50");
        assert_eq!(v["merchantConfirmationUrl"], "https://shop.example.in/checkout/return/snapmint?outcome=success");
        assert_eq!(v["merchantFailureUrl"], "https://shop.example.in/checkout/return/snapmint?outcome=failure");
        assert_eq!(v["products"], json!(["KUN-BLK|Kunai mouse / Black|1000|1", "|Glass pad|100|2"]));
        assert_eq!((v["firstName"].as_str(), v["middleName"].as_str(), v["lastName"].as_str()), (Some("*"), Some("*"), Some("*")));
        s.ship.as_mut().unwrap().name = "Asha".into();
        let v = params_view(&s).unwrap();
        assert_eq!((v["middleName"].clone(), v["lastName"].clone()), (Value::Null, Value::Null));
        s.ip = Some("unknown".into());
        assert_eq!(params_view(&s).unwrap()["error"], "Snapmint needs the shopper's IP address");
        s.ip = Some(" 2001:db8::1 ".into());
        assert!(params_view(&s).unwrap().get("error").is_none(), "IPv6, trimmed");
        s.phone = Some("+91 12345 67890".into());
        assert_eq!(params_view(&s).unwrap()["error"], "Snapmint needs a 10-digit Indian mobile number");
        s.phone = Some("09876543210".into());
        s.origin = None;
        assert_eq!(params_view(&s).unwrap()["error"], "Snapmint needs the store address");
        s.ship = None;
        assert_eq!(params_view(&s).unwrap()["error"], "Snapmint needs a delivery address");
    }

    #[test]
    fn velocity_order_lines_and_the_gap() {
        let mut s = start("velocity");
        let v = params_view(&s).unwrap();
        assert_private(&v);
        assert_eq!(v["orderId"], "o#_hex32_1_123450");
        assert_eq!(v["totalPrice"], "1234.5");
        assert_eq!(v["totalDiscount"], "0");
        // ₹1,200 of goods for ₹1,234.50: the rest is a shipping line.
        assert_eq!(v["lineItems"], json!(["Glass pad|100|2|200", "Kunai mouse / Black|1000|1|1000", "Shipping and other charges|34.5|1|34.5"]));
        s.amount = 110_000;
        let v = params_view(&s).unwrap();
        assert_eq!(v["totalDiscount"], "100");
        assert_eq!(v["lineItems"].as_array().unwrap().len(), 2);
        s.email = None;
        assert_eq!(params_view(&s).unwrap()["customer"]["email"], Value::Null);
        s.phone = None;
        assert_eq!(params_view(&s).unwrap()["error"], "Velocity needs a 10-digit Indian mobile number");
    }

    #[test]
    fn decentro_reference_amount_and_minimum() {
        let mut s = start("decentro");
        s.attempt = 2;
        let v = params_view(&s).unwrap();
        assert_eq!(v, json!({ "referenceId": "uuid-2", "amount": "1234.5", "purposeMessage": "Order #", "expiryMinutes": 30 }));
        s.draft = true;
        assert_eq!(params_view(&s).unwrap()["purposeMessage"], "Order payment");
        s.amount = 499;
        assert_eq!(params_view(&s).unwrap()["error"], "Decentro takes UPI payments of \u{20b9}5 or more.");
    }

    #[test]
    fn offline_ways_have_no_gateway_call() {
        assert!(params_view(&start("cod")).is_none());
        assert!(params_view(&start("manual")).is_none());
        assert!(params_view(&start("razorpay_upi")).is_none());
    }

    #[test]
    fn gateway_options_read_routing_and_capture_without_keys() {
        let raw = json!({
            "enabled": ["razorpay", "cashfree", "cod"],
            "methods": [{ "id": "upi", "on": true }, { "id": "card", "on": true }, { "id": "emi", "on": false }],
            "routing": { "methods": { "card": "cashfree" } },
            "capture": { "razorpay": "manual", "cashfree": "manual" },
        });
        let settings = Settings { j: parse_payment_settings(Some(&raw)) };
        let (name, methods, manual) = gateway_options("razorpay", Some("Waimers"), &settings);
        assert_eq!(name.as_deref(), Some("Waimers"));
        assert_eq!(methods, Some(vec!["upi".to_string()]));
        assert!(manual);
        let (_, methods, manual) = gateway_options("cashfree", Some("Waimers"), &settings);
        assert_eq!(methods, Some(vec!["card".to_string()]));
        assert!(!manual, "Cashfree cannot capture later");
        assert_eq!(gateway_options("snapmint", Some("Waimers"), &settings), (None, None, false));
        // No saved methods and no routing: whatever the account offers.
        let bare = Settings { j: parse_payment_settings(Some(&json!({ "enabled": ["razorpay"] }))) };
        assert_eq!(gateway_options("razorpay", None, &bare).1, None);
    }

    #[test]
    fn mobiles_and_ips() {
        assert!(indian_mobile(Some("+91 98765 43210")));
        assert!(indian_mobile(Some("09876543210")));
        assert!(!indian_mobile(Some("5876543210")));
        assert!(!indian_mobile(None));
        assert!(is_ip("10.0.0.1"));
        assert!(!is_ip("1000.0.0.1"));
        assert!(!is_ip("unknown"));
        assert!(is_ip("::1"));
        assert!(!is_ip(""));
    }
}
