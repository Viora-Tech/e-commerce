use super::*;
use serde_json::json;

const CASES: &str = include_str!("testdata/checkout_page_cases.json");

/// React's page with its hoisted image preloads taken off and `useId`'s ids written as Rust's;
/// and the preloads' addresses.
fn react(html: &str) -> (String, Vec<String>) {
    let mut rest = html;
    let mut preloads = vec![];
    while let Some(tail) = rest.strip_prefix("<link rel=\"preload\" as=\"image\" href=\"") {
        let end = tail.find("\"/>").unwrap();
        preloads.push(tail[..end].replace("&amp;", "&"));
        rest = &tail[end + 3..];
    }
    let mut out = rest.to_string();
    let summary = regex::Regex::new(r#"aria-controls="([^"]+)""#).unwrap();
    let id = summary.captures(&out).unwrap()[1].to_string();
    out = out.replace(&format!("\"{id}\""), &format!("\"{SUMMARY_ID}\""));
    let discount = regex::Regex::new(r#"<label for="([^"]+)" class="sr-only">Discount code"#).unwrap();
    if let Some(c) = discount.captures(&out.clone()) {
        out = out.replace(&c[1], DISCOUNT_ID);
    }
    (out, preloads)
}

fn style(c: &Json) -> String {
    super::super::account::frame::branding_style(&super::super::account::frame::branding_of(Some(&c["props"]["look"]["branding"])).unwrap())
}

fn cases() -> Vec<Json> {
    serde_json::from_str(CASES).unwrap()
}

#[test]
fn matches_react_on_every_case() {
    let cases = cases();
    assert!(cases.len() >= 7);
    for c in &cases {
        let name = c["name"].as_str().unwrap();
        let path = c["path"].as_str().unwrap();
        let p = &c["props"];
        assert_eq!(hand_back(p, path), None, "{name}: drawn by Rust");
        let (want, want_preloads) = react(c["html"].as_str().unwrap());
        let got = main_html(p, path, &style(c));
        if got != want {
            let at = got.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(got.len().min(want.len()));
            let from = at.saturating_sub(200);
            let cut = |s: &str, i: usize| {
                let mut i = i.min(s.len());
                while !s.is_char_boundary(i) {
                    i -= 1;
                }
                i
            };
            panic!(
                "{name}: differs at byte {at}\n rust: {}\nreact: {}",
                &got[cut(&got, from)..cut(&got, at + 240)],
                &want[cut(&want, from)..cut(&want, at + 240)]
            );
        }
        assert_eq!(preloads(p), want_preloads, "{name}: preloads");
    }
}

fn base() -> (Json, String) {
    let c = cases().into_iter().find(|c| c["name"] == "guest-razorpay-cod").unwrap();
    (c["props"].clone(), c["path"].as_str().unwrap().to_string())
}

#[test]
fn hands_back_what_it_does_not_draw() {
    let (p, path) = base();
    let back = |f: &dyn Fn(&mut Json)| {
        let mut q = p.clone();
        f(&mut q);
        hand_back(&q, &path)
    };
    assert_eq!(back(&|q| q["customer"] = json!({ "id": "c-1" })), Some("checkout-page:signed-in"));
    assert_eq!(back(&|q| q["addresses"] = json!([{ "id": "a-1" }])), Some("checkout-page:addresses"));
    assert_eq!(back(&|q| q["returned"] = json!({ "provider": "razorpay" })), Some("checkout-page:returned"));
    assert_eq!(back(&|q| q["phoneCode"] = json!({ "locale": "en" })), Some("checkout-page:phone-code"));
    assert_eq!(back(&|q| q["countries"] = json!(["IN", "US"])), Some("checkout-page:abroad"));
    assert_eq!(back(&|q| q["countries"] = json!(["US"])), Some("checkout-page:abroad"));
    assert_eq!(back(&|q| q["abroadStore"] = json!("https://us.shop")), Some("checkout-page:abroad"));
    assert_eq!(back(&|q| q["deposit"]["laterPaise"] = json!(5000)), Some("checkout-page:deposit"));
    assert_eq!(back(&|q| q["deposit"]["nonRefundableDays"] = json!(7)), Some("checkout-page:deposit"));
    assert_eq!(back(&|q| q["emiOffers"] = json!({ "enabled": true })), Some("checkout-page:emi-offers"));
    assert_eq!(back(&|q| q["storeCreditPaise"] = json!(100)), Some("checkout-page:store-credit"));
    assert_eq!(back(&|q| q["cart"]["lines"] = json!([])), Some("checkout-page:empty-cart"));
    assert_eq!(
        back(&|q| {
            for l in q["cart"]["lines"].as_array_mut().unwrap() {
                l["giftCard"] = json!(true);
            }
        }),
        Some("checkout-page:digital-only")
    );
    assert_eq!(back(&|q| q["cart"]["lines"][0]["available"] = json!(0)), Some("checkout-page:sold-out"));
    // A pre-order may be at zero stock: that is what it is for.
    assert_eq!(
        back(&|q| {
            q["cart"]["lines"][0]["available"] = json!(0);
            q["cart"]["lines"][0]["preorder"] = json!(true);
        }),
        None
    );
    assert_eq!(back(&|q| q["methods"][0]["abroad"] = json!({ "currency": "USD" })), Some("checkout-page:abroad"));
    assert_eq!(back(&|q| q["methods"][0]["blocked"] = json!("declined")), Some("checkout-page:lender-blocked"));
    assert_eq!(back(&|q| q["signIn"]["methods"] = json!(["email", "passkey"])), Some("checkout-page:sign-in"));
    assert_eq!(back(&|q| q["signIn"]["options"] = json!({ "social": ["github"] })), Some("checkout-page:sign-in"));
    assert_eq!(back(&|q| q["look"] = Json::Null), Some("checkout-page:shape"));
    assert_eq!(hand_back(&p, "/en-us/checkout"), Some("checkout-page:path"));
    assert_eq!(hand_back(&p, "/checkout"), None);
    assert_eq!(hand_back(&p, "/checkout/now"), None);
}

#[test]
fn opens_on_the_way_to_pay_the_page_offers() {
    // `?pay=` names a way to pay that is on offer: it is picked, else the first in rank order.
    let (mut p, _) = base();
    p["pay"] = json!("razorpay_emi");
    assert_eq!(model(&p, "/checkout").totals["payment"], "razorpay");
    p["pay"] = json!("cashfree_emi");
    assert_eq!(model(&p, "/checkout").totals["payment"], "razorpay");
    p["pay"] = json!("not-a-plan");
    assert_eq!(model(&p, "/checkout").totals["payment"], "razorpay");
    // A lender picked first falls back: it stays hidden until the shopper's phone is known.
    p["methods"] = json!([{ "id": "snapmint", "label": "Snapmint" }, { "id": "cod", "label": "Cash on delivery" }]);
    p["pay"] = json!("snapmint");
    let ck = model(&p, "/checkout");
    assert_eq!(ck.totals["payment"], "cod");
    assert!(ck.pay_label.starts_with("Place order · "));
}

#[test]
fn every_icon_and_logo_is_there() {
    for name in ["back", "chevron", "lock", "check", "alert", "truck", "tag", "gift", "key", "bag", "shield", "refresh", "whatsapp", "cash", "bank", "phone", "card"] {
        assert!(!icon(name, "x").contains("class=\"inline-block! h-auto shrink-0 x\"></svg>"), "{name}");
    }
    for name in ["razorpay", "upi", "visa", "mastercard", "rupay"] {
        assert!(logo(name).starts_with("data:image/"), "{name}");
    }
}
