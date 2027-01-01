use super::*;
use serde_json::json;
use uuid::Uuid;

const CASES: &str = include_str!("testdata/thank_you_cases.json");

/// React's page with its hoisted image preloads taken off and `useId`'s id written as Rust's;
/// and the preloads' addresses.
fn react(html: &str) -> (String, Vec<String>) {
    let mut rest = html;
    let mut preloads = vec![];
    while let Some(tail) = rest.strip_prefix("<link rel=\"preload\" as=\"image\" href=\"") {
        let end = tail.find("\"/>").unwrap();
        preloads.push(tail[..end].replace("&amp;", "&"));
        rest = &tail[end + 3..];
    }
    let id = regex::Regex::new(r#"aria-controls="([^"]+)""#).unwrap();
    let react_id = id.captures(rest).unwrap()[1].to_string();
    (rest.replace(&format!("\"{react_id}\""), &format!("\"{SUMMARY_ID}\"")), preloads)
}

fn style(c: &Json) -> String {
    super::super::account::frame::branding_style(&super::super::account::frame::branding_of(Some(&c["look"]["branding"])).unwrap())
}

#[test]
fn matches_react_on_every_case() {
    let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
    assert!(cases.len() >= 6);
    for c in &cases {
        let name = c["name"].as_str().unwrap();
        assert_eq!(hand_back(c), None, "{name}: drawn by Rust");
        let (want, want_preloads) = react(c["html"].as_str().unwrap());
        let got = main_html(c, &style(c)).unwrap();
        if got != want {
            let at = got.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(got.len().min(want.len()));
            let from = at.saturating_sub(160);
            panic!("{name}: differs at byte {at}\n rust: {}\nreact: {}", &got[from..(at + 200).min(got.len())], &want[from..(at + 200).min(want.len())]);
        }
        assert_eq!(preloads(c), want_preloads, "{name}: preloads");
    }
}

fn base() -> Json {
    let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
    cases.into_iter().find(|c| c["name"] == "paid-online-signed-in").unwrap()
}

#[test]
fn hands_back_every_state_with_a_form_or_island() {
    let mut failed = base();
    failed["order"]["checkoutPaidAt"] = Json::Null;
    failed["payments"][0]["status"] = json!("failed");
    assert_eq!(hand_back(&failed), Some("thank-you:failed"));

    // Transfer details, the UPI QR and Pay now (a gateway page not finished) stay Next's.
    for session in [json!({ "kind": "manual", "instructions": {} }), json!({ "kind": "upi_qr", "qr": {} }), json!({ "kind": "client" }), json!({ "kind": "redirect", "url": "https://gw" })] {
        let mut awaiting = base();
        awaiting["order"]["checkoutPaidAt"] = Json::Null;
        awaiting["payments"][0]["status"] = json!("pending");
        awaiting["payments"][0]["checkoutSession"] = session;
        assert_eq!(hand_back(&awaiting), Some("thank-you:awaiting"));
    }
    // A link's attempt nobody started (`created`): Pay now.
    let mut created = base();
    created["order"]["checkoutPaidAt"] = Json::Null;
    created["payments"][0]["status"] = json!("created");
    assert_eq!(hand_back(&created), Some("thank-you:awaiting"));
    // Confirming: no session, or back from the gateway's own page.
    let mut confirming = base();
    confirming["order"]["checkoutPaidAt"] = Json::Null;
    confirming["payments"][0]["status"] = json!("pending");
    assert_eq!(hand_back(&confirming), None);
    assert!(script(&confirming, true).contains("location.reload()"));
    confirming["payments"][0]["checkoutSession"] = json!({ "kind": "client" });
    confirming["paidAtGateway"] = json!(true);
    assert_eq!(hand_back(&confirming), None);
    assert!(!script(&base(), true).contains("location.reload()"));

    let mut draft = base();
    draft["order"]["status"] = json!("draft");
    assert_eq!(hand_back(&draft), Some("thank-you:draft"));

    let mut cod_online = base();
    cod_online["order"]["paymentMethod"] = json!("cod");
    cod_online["order"]["checkoutPaidAt"] = Json::Null;
    cod_online["order"]["payOnlineRequestedAt"] = json!(true);
    cod_online["payments"][0]["provider"] = json!("cod");
    cod_online["payments"][0]["status"] = json!("pending");
    assert_eq!(hand_back(&cod_online), Some("thank-you:pay-online"));

    // A cart's checkout back from the gateway unpaid (cancelled attempt): it opens again.
    let mut reopen = base();
    reopen["order"]["checkoutPaidAt"] = Json::Null;
    reopen["order"]["status"] = json!("completed");
    reopen["order"]["cartId"] = json!(true);
    reopen["payments"][0]["status"] = json!("cancelled");
    assert_eq!(hand_back(&reopen), None, "not open: no reopen, no retry");
    reopen["order"]["status"] = json!("open");
    assert_eq!(hand_back(&reopen), Some("thank-you:failed"));

    let mut lender = base();
    lender["order"]["checkoutPaidAt"] = Json::Null;
    lender["order"]["status"] = json!("completed");
    lender["payments"][0]["provider"] = json!("snapmint");
    lender["payments"][0]["status"] = json!("failed");
    assert_eq!(hand_back(&lender), None);
    lender["order"]["status"] = json!("open");
    assert_eq!(hand_back(&lender), Some("thank-you:failed"));

    let mut balance = base();
    balance["order"]["balanceDuePaise"] = json!(150000);
    assert_eq!(hand_back(&balance), Some("thank-you:balance"));
    balance["order"]["balancePaidAt"] = json!(true);
    assert_eq!(hand_back(&balance), None);

    let mut abroad = base();
    abroad["shipTo"]["country"] = json!("AE");
    assert_eq!(hand_back(&abroad), None, "the Delivery card never names the country");
    abroad["order"]["status"] = json!("cancelled");
    assert_eq!(hand_back(&abroad), Some("thank-you:abroad"));
}

#[test]
fn reopen_and_pay_another_way_rules() {
    // Unpaid, nothing attempted yet on a cart's order: checkout opens again.
    let mut o = base();
    o["order"]["checkoutPaidAt"] = Json::Null;
    o["order"]["cartId"] = json!(true);
    o["order"]["paymentMethod"] = json!("cod");
    o["payments"] = json!([{ "id": "p-1", "provider": "razorpay", "status": "failed", "purpose": "order", "attempt": 1, "amountPaise": 100 }]);
    // Cash on delivery method with a failed gateway attempt: not awaiting, failed.
    assert_eq!(hand_back(&o), Some("thank-you:failed"));
}

#[test]
fn order_view_access() {
    let secret = "s3cret";
    let order = "0f7c3f7e-1111-4222-8333-944455556666";
    let sign = |purpose: &str, body: &str| {
        use base64::Engine as _;
        use hmac::{Hmac, Mac};
        let mut m = <Hmac<sha2::Sha256> as Mac>::new_from_slice(secret.as_bytes()).unwrap();
        m.update(format!("{purpose}:{body}").as_bytes());
        format!("{body}.{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(m.finalize().into_bytes()))
    };
    let now = 1_800_000_000_000.0;
    let good = sign("order-view", &format!("{order}.1900000000000"));
    let me = Some(Uuid::parse_str("0f7c3f7e-aaaa-4222-8333-944455556666").unwrap());
    assert_eq!(load::may_view(order, None, None, Some(&good), secret, now), (false, true));
    // Another order's token, a balance token, an expired one, no secret: never.
    assert!(!load::may_view("other", None, None, Some(&good), secret, now).1);
    assert!(!load::may_view(order, None, None, Some(&sign("balance", &format!("{order}.1900000000000"))), secret, now).1);
    assert!(!load::may_view(order, None, None, Some(&sign("order-view", &format!("{order}.1700000000000"))), secret, now).1);
    assert!(!load::may_view(order, None, None, Some(&good), "", now).1);
    // The signed-in owner, with or without a token; someone else signed in, never.
    assert_eq!(load::may_view(order, me, me, None, secret, now), (true, true));
    assert!(!load::may_view(order, me, Some(Uuid::nil()), None, secret, now).1);
    assert!(!load::may_view(order, None, None, None, secret, now).1);
}

#[test]
fn purchase_events_only_for_a_real_sale() {
    let c = base();
    let shell = script(&c, false);
    assert!(!shell.contains("commerce:track") && shell.contains("ty-summary"));
    let mut test = c.clone();
    test["order"]["isTest"] = json!(true);
    assert!(!script(&test, true).contains("Purchase"));
    let sale = script(&c, true);
    assert!(sale.contains("\"eventId\":\"ord_o-1\""));
    assert!(sale.contains("\"numItems\":3"));
    assert!(sale.contains("\"transaction_id\":\"2441\""));
    assert!(sale.contains("\"value\":4998") && sale.contains("\"price\":1499.5"));
    assert!(sale.contains("wc_gpurchase:o-1"));
    assert!(!sale.contains("</script"));
}

#[test]
fn signs_document_links_like_the_invoices_package() {
    // `documentLinkPath('s', { storeId: 'st', documentId: 'd' }, new Date(100_000))`, by Node's crypto.
    assert_eq!(load::document_link_path("s", "st", "d", 100), "/documents/d?e=2592100&t=nmplwTjksBrZuKfQMpX8NXrBXjVHVP9O");
}
