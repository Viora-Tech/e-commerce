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

/// React's stream split in two: the page, and the content of each out-of-order segment
/// (`<div hidden id="S:n">…</div>`) after it. React's own scripts around them are left out.
fn split_segments(html: &str) -> (String, Vec<String>) {
    let Some(end) = html.find("<script>requestAnimationFrame(") else { return (html.to_string(), vec![]) };
    let (page, tail) = html.split_at(end);
    let mut segments = vec![];
    let mut rest = tail;
    while let Some(at) = rest.find("<div hidden id=\"S:") {
        let open = &rest[at..];
        let body = &open[open.find("\">").unwrap() + 2..];
        let stop = body.find("</div><script>").expect("a segment ends before React's swap script");
        segments.push(body[..stop].to_string());
        rest = &body[stop..];
    }
    (page.to_string(), segments)
}

/// The page's `?step=`.
fn step_of(c: &Json) -> Option<String> {
    let search = c["search"].as_str().unwrap_or("");
    search.trim_start_matches('?').split('&').find_map(|kv| kv.strip_prefix("step=")).map(str::to_string)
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
    assert!(cases.len() >= 19);
    for c in &cases {
        let name = c["name"].as_str().unwrap();
        let path = c["path"].as_str().unwrap();
        let p = &c["props"];
        let step = step_of(c);
        let step = step.as_deref();
        assert_eq!(hand_back(p, path, step), None, "{name}: drawn by Rust");
        let (page, want_segments) = split_segments(c["html"].as_str().unwrap());
        let (want, want_preloads) = react(&page);
        assert_eq!(segments(p, path, step), want_segments, "{name}: late segments");
        let got = main_html(p, path, step, &style(c));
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
        hand_back(&q, &path, None)
    };
    // Signed in: the account and the saved addresses must be in the shapes the page reads.
    assert_eq!(back(&|q| { q["customer"] = json!({ "id": "c-1" }); q["addresses"] = Json::Null }), Some("checkout-page:shape"));
    assert_eq!(back(&|q| q["customer"] = json!({ "id": "c-1" })), None, "an account with nothing filled in");
    assert_eq!(back(&|q| { q["customer"] = json!({ "email": "a@b.in" }); q["addresses"] = json!([{ "id": "a-1" }]) }), Some("checkout-page:shape"));
    assert_eq!(back(&|q| { q["customer"] = json!({ "email": 5 }); q["addresses"] = json!([]) }), Some("checkout-page:shape"));
    assert_eq!(back(&|q| { q["customer"] = json!({ "email": "a@b.in", "phone": "+14155550100" }); q["addresses"] = json!([]) }), Some("checkout-page:phone"));
    assert_eq!(back(&|q| { q["customer"] = json!({ "email": "a@b.in", "phone": "+919812345670" }); q["addresses"] = json!([]) }), None);
    assert_eq!(back(&|q| q["addresses"] = json!([{ "id": "a-1" }])), Some("checkout-page:addresses"));
    assert_eq!(back(&|q| q["returned"] = json!({ "provider": "razorpay" })), Some("checkout-page:returned"));
    assert_eq!(back(&|q| q["phoneCode"] = json!({ "locale": "en" })), Some("checkout-page:phone-code"));
    assert_eq!(back(&|q| q["countries"] = json!(["IN", "US"])), Some("checkout-page:abroad"));
    assert_eq!(back(&|q| q["countries"] = json!(["US"])), Some("checkout-page:abroad"));
    assert_eq!(back(&|q| q["abroadStore"] = json!("https://us.shop")), Some("checkout-page:abroad"));
    assert_eq!(back(&|q| q["deposit"]["laterPaise"] = json!(5000)), Some("checkout-page:deposit"));
    assert_eq!(back(&|q| q["deposit"]["nonRefundableDays"] = json!(7)), Some("checkout-page:deposit"));
    assert_eq!(back(&|q| q["emiOffers"] = json!({ "enabled": true })), Some("checkout-page:emi-shape"));
    assert_eq!(back(&|q| q["emiOffers"] = json!({ "minPricePaise": 100000, "providers": [{ "id": "cashfree" }] })), None);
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
    assert_eq!(hand_back(&p, "/en-us/checkout", None), Some("checkout-page:path"));
    assert_eq!(hand_back(&p, "/checkout", None), None);
    assert_eq!(hand_back(&p, "/checkout/now", None), None);
    // A guest always starts on Contact, whatever the link asks.
    assert_eq!(hand_back(&p, "/checkout", Some("payment")), None);
}

#[test]
fn hands_back_a_signed_in_shopper_sent_to_payment() {
    let c = cases().into_iter().find(|c| c["name"] == "signed-in-many-addresses-lenders").unwrap();
    let (p, path) = (&c["props"], c["path"].as_str().unwrap());
    assert_eq!(hand_back(p, path, None), None);
    assert_eq!(hand_back(p, path, Some("payment")), Some("checkout-page:payment-step"));
    assert_eq!(hand_back(p, path, Some("delivery")), None);
}

#[test]
fn opens_on_the_way_to_pay_the_page_offers() {
    // `?pay=` names a way to pay that is on offer: it is picked, else the first in rank order.
    let (mut p, _) = base();
    p["pay"] = json!("razorpay_emi");
    assert_eq!(model(&p, "/checkout", None).totals["payment"], "razorpay");
    p["pay"] = json!("cashfree_emi");
    assert_eq!(model(&p, "/checkout", None).totals["payment"], "razorpay");
    p["pay"] = json!("not-a-plan");
    assert_eq!(model(&p, "/checkout", None).totals["payment"], "razorpay");
    // A lender picked first falls back: it stays hidden until the shopper's phone is known.
    p["methods"] = json!([{ "id": "snapmint", "label": "Snapmint" }, { "id": "cod", "label": "Cash on delivery" }]);
    p["pay"] = json!("snapmint");
    let ck = model(&p, "/checkout", None);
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
