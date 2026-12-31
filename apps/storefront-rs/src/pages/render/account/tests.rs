use super::*;
use serde_json::Value as Json;

const CASES: &str = include_str!("testdata/account_orders_cases.json");

/// React's throwing stand-in for a server action, which Rust writes as a plain post.
const REACT_ACTION: &str = "action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\"";

fn picture(v: &Json) -> Option<Picture> {
    v.as_object().map(|p| Picture { url: p["url"].as_str().unwrap().to_string(), alt: p["alt"].as_str().map(str::to_string) })
}

fn order(v: &Json) -> Order {
    let s = |k: &str| v[k].as_str().unwrap().to_string();
    Order {
        id: s("id"),
        number: v["number"].as_i64().unwrap(),
        placed_at: DateTime::parse_from_rfc3339(v["placedAt"].as_str().unwrap()).unwrap().with_timezone(&Utc),
        status: s("status"),
        fulfillment_status: s("fulfillmentStatus"),
        total_paise: v["totalPaise"].as_i64().unwrap(),
        payment: s("payment"),
        shipment: s("shipment"),
        first_image: picture(&v["firstImage"]),
        thumbnails: v["thumbnails"].as_array().unwrap().iter().filter_map(picture).collect(),
        first_title: v["firstTitle"].as_str().map(str::to_string),
        product_count: v["productCount"].as_i64().unwrap(),
        open_request: v["openRequest"].as_bool().unwrap(),
    }
}

/// The view `load` builds from the case's inputs (the page's own `reviewable` rule included).
fn view(c: &Json) -> View {
    let orders: Vec<Order> = c["orders"].as_array().unwrap().iter().map(order).collect();
    let mut reviewable = HashSet::new();
    if c["reviewsOn"].as_bool().unwrap() {
        for o in orders.iter().filter(|o| o.shipment == "delivered") {
            let written = c["written"].as_array().unwrap().iter().filter(|w| w["orderId"].as_str() == Some(o.id.as_str())).count() as i64;
            if written < o.product_count {
                reviewable.insert(o.id.clone());
            }
        }
    }
    // The Loyalty points app: the nav entry, and the card as `OrdersPage` decides it.
    let l = &c["loyalty"];
    let points_nav = l["account"].as_bool().unwrap_or(false);
    let card = l.is_object() && l["accountStatus"].as_bool().unwrap() && l["live"].as_bool().unwrap() && l["member"].is_object();
    let loyalty = card.then(|| loyalty::Status {
        points: l["member"]["points"].as_i64().unwrap(),
        rewards: l["rewards"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| loyalty::Offer {
                kind: r["type"].as_str().unwrap().to_string(),
                points_cost: r["pointsCost"].as_i64().unwrap(),
                min_points: r["minPoints"].as_i64(),
                block: r["block"].as_str().map(str::to_string),
            })
            .collect(),
    });
    let me = &c["me"];
    let tab = c["tab"].as_str().map(|t| format!("tab={t}")).unwrap_or_default();
    View {
        style: frame::branding_style(&frame::branding_of(Some(&c["branding"])).unwrap()),
        email: me["email"].as_str().or(me["phone"].as_str()).unwrap_or("").to_string(),
        name: me["name"].as_str().map(str::to_string),
        completed_tab: tab_completed(&tab),
        time_zone: c["timeZone"].as_str().unwrap().parse().unwrap(),
        credit_paise: c["creditPaise"].as_i64().unwrap(),
        orders,
        reviewable,
        points_nav,
        loyalty,
    }
}

/// React's page with its hoisted preloads and form-replay script taken off, and its server
/// action form written as Rust writes it; and the preloads' addresses.
fn react(html: &str) -> (String, Vec<String>) {
    let mut rest = html;
    let mut preloads = Vec::new();
    while let Some(tail) = rest.strip_prefix("<link rel=\"preload\" as=\"image\" href=\"") {
        let end = tail.find("\"/>").unwrap();
        preloads.push(tail[..end].replace("&amp;", "&"));
        rest = &tail[end + 3..];
    }
    let rest = match rest.find("<script>addEventListener(\"submit\"") {
        Some(at) => &rest[..at],
        None => rest,
    };
    // A card's Buy again: its form posts the order number (the card's own link names it).
    let buy_again = format!("<form class=\"relative z-10\" {REACT_ACTION}>");
    let mut page = String::new();
    let mut tail = rest;
    while let Some(at) = tail.find(&buy_again) {
        let before = &tail[..at];
        let from = before.rfind("href=\"/account/orders/").unwrap() + "href=\"/account/orders/".len();
        let number: String = before[from..].chars().take_while(char::is_ascii_digit).collect();
        page.push_str(before);
        page.push_str(&format!("<form class=\"relative z-10\" action=\"{REORDER_ACTION}\" method=\"post\"><input type=\"hidden\" name=\"number\" value=\"{number}\"/>"));
        tail = &tail[at + buy_again.len()..];
    }
    page.push_str(tail);
    let page = page.replace(REACT_ACTION, &format!("action=\"{SIGN_OUT_ACTION}\" method=\"post\""));
    (page, preloads)
}

#[test]
fn orders_page_matches_react() {
    let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
    assert!(cases.len() >= 14);
    for c in &cases {
        let v = view(c);
        let name = c["name"].as_str().unwrap();
        assert_eq!(hand_back(&v), None, "{name}");
        let (want, want_preloads) = react(c["html"].as_str().unwrap());
        assert_eq!(main_html(&v), want, "{name}");
        assert_eq!(preloads(&v), want_preloads, "{name}");
    }
}

#[test]
fn tab_reads_one_exact_word() {
    assert!(tab_completed("tab=completed"));
    assert!(tab_completed("x=1&tab=completed"));
    assert!(!tab_completed(""));
    assert!(!tab_completed("tab=Completed"));
    assert!(!tab_completed("tab=completed&tab=completed"));
    assert!(!tab_completed("tab=active"));
}

#[test]
fn buy_again_posts_the_order_number() {
    let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
    let c = cases.iter().find(|c| c["name"] == "completed-buy-again").unwrap();
    let v = view(c);
    let html = main_html(&v);
    let shown: Vec<&Order> = v.orders.iter().filter(|o| completed(o) && card_action(o, v.reviewable.contains(&o.id)) == "buyAgain").collect();
    assert_eq!(shown.len(), 2);
    for o in shown {
        assert!(html.contains(&format!("action=\"/theme-actions/reorder\" method=\"post\"><input type=\"hidden\" name=\"number\" value=\"{}\"/>", o.number)));
    }
    assert_eq!(hand_back(&v), None);
}

#[test]
fn dates_in_the_store_time_zone() {
    let at = DateTime::parse_from_rfc3339("2026-09-03T20:10:00Z").unwrap().with_timezone(&Utc);
    assert_eq!(account_date(at, "Asia/Kolkata".parse().unwrap()), "4 Sept 2026");
    assert_eq!(account_date(at, "America/New_York".parse().unwrap()), "3 Sept 2026");
}

#[test]
fn text_is_escaped() {
    let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
    let mut v = view(&cases[1]);
    v.name = Some("<b>".into());
    v.orders[0].first_title = Some("\"x\" & <y>".into());
    let html = main_html(&v);
    assert!(html.contains("&lt;b&gt;"));
    assert!(html.contains("&quot;x&quot; &amp; &lt;y&gt;"));
    assert!(!html.contains("<b>"));
}

#[test]
fn loyalty_cases_cover_every_part() {
    let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
    let drawn: Vec<View> = cases.iter().map(view).collect();
    assert!(drawn.iter().any(|v| v.points_nav && v.loyalty.is_some()));
    assert!(drawn.iter().any(|v| v.points_nav && v.loyalty.is_none()));
    assert!(drawn.iter().any(|v| !v.points_nav && v.loyalty.is_some()));
    assert!(drawn.iter().any(|v| v.loyalty.as_ref().is_some_and(|l| l.points == 0)));
    assert!(drawn.iter().any(|v| v.loyalty.as_ref().is_some_and(|l| loyalty::ready_count(&l.rewards, l.points) > 1)));
}

#[test]
fn loyalty_settings_as_zod_reads_them() {
    use loyalty::settings;
    let on = settings(None);
    assert!(on.account && on.account_status && on.live && on.exclude_tags.is_empty());
    let s = settings(Some(&serde_json::json!({"pages": {"account": false}, "programStatus": "paused", "excludeTags": [" vip "]})));
    assert!(!s.account && s.account_status && !s.live);
    assert_eq!(s.exclude_tags, vec!["vip".to_string()]);
    // One refused field anywhere: all defaults, as `parseLoyaltySettings` falls back.
    for bad in [
        serde_json::json!({"pages": {"account": false}, "pointsPer100": 101}),
        serde_json::json!({"pages": {"account": false}, "pointsPer100": 1.5}),
        serde_json::json!({"pages": {"account": false}, "pointsNamePlural": "   "}),
        serde_json::json!({"pages": {"account": false}, "programStatus": "off"}),
        serde_json::json!({"pages": {"account": false}, "referrals": {"friendReward": {"kind": "percent", "value": 95}}}),
        serde_json::json!({"pages": {"account": false}, "referrals": {"shareChannels": ["sms"]}}),
        serde_json::json!({"pages": {"account": false}, "emailsOff": [""]}),
        serde_json::json!({"pages": {"account": "no"}}),
        serde_json::json!({"pages": {"account": false}, "excludeTags": null}),
        serde_json::json!("loyalty"),
    ] {
        assert_eq!(settings(Some(&bad)), on, "{bad}");
    }
    // Unknown keys are dropped, not refused; whole-number floats are numbers.
    let s = settings(Some(&serde_json::json!({"pages": {"account": false}, "somethingNew": 1, "pointsPer100": 2.0})));
    assert!(!s.account);
}

#[test]
fn en_in_grouping() {
    assert_eq!(loyalty::en_in(0), "0");
    assert_eq!(loyalty::en_in(999), "999");
    assert_eq!(loyalty::en_in(1234), "1,234");
    assert_eq!(loyalty::en_in(100000), "1,00,000");
    assert_eq!(loyalty::en_in(12345678), "1,23,45,678");
}

fn credit(id: u128, amount: i64, kind: &str, expires_ms: Option<i64>, expired: Option<u128>) -> loyalty::CreditLine {
    loyalty::CreditLine { id: Uuid::from_u128(id), amount, kind: kind.into(), expires_ms, expired_entry: expired.map(Uuid::from_u128) }
}

#[test]
fn backed_points_as_backed_points_summary() {
    use loyalty::backed_points;
    let now = 1_000_000;
    // 500 points expiring later, 300 already past their date (not swept yet), 200 never expiring.
    let lines = vec![
        credit(1, 50_000, "loyalty", Some(now + 10), None),
        credit(2, 30_000, "loyalty", Some(now - 10), None),
        credit(3, 20_000, "loyalty", None, None),
        credit(4, 10_000, "refund", None, None),
    ];
    // The spendable balance drops the 300 due; the loyalty part is 500 + 200.
    assert_eq!(backed_points(&lines, 80_000, now), 700);
    // Capped by what the shopper can spend.
    assert_eq!(backed_points(&lines, 45_050, now), 450);
    // A purchase spends the soonest-expiring lot first (the past-due one), then the later one.
    let mut spent = lines;
    spent.push(credit(5, -40_000, "purchase", None, None));
    assert_eq!(backed_points(&spent, 40_000, now), 400);
    // A swept expiry line empties the lot it names.
    let swept = vec![credit(1, 50_000, "loyalty", Some(now + 10), None), credit(2, -50_000, "expiry", None, Some(1))];
    assert_eq!(backed_points(&swept, 0, now), 0);
}

fn entry(id: &str, points: i64, source: &str, key: Option<&str>, created_ms: i64, expires_ms: Option<i64>) -> loyalty::LedgerLine {
    loyalty::LedgerLine { id: id.into(), points, source: source.into(), earn_key: key.map(str::to_string), created_ms, expires_ms }
}

#[test]
fn ledger_points_as_replay_ledger_lots() {
    use loyalty::ledger_points;
    let now = 1_000;
    let lines = vec![
        entry("a", 100, "order", None, 1, Some(500)),
        entry("b", 50, "review", None, 2, None),
        entry("c", 70, "order", None, 3, Some(2_000)),
        // Spends the soonest expiry first: 100 from `a`, then 20 from `c`.
        entry("d", -120, "redemption", None, 4, None),
    ];
    assert_eq!(ledger_points(&lines, now), 50 + 50);
    // An expired lot is left out even unrecorded; an expiry line empties its own lot.
    let lines = vec![entry("a", 100, "order", None, 1, Some(500)), entry("b", 40, "order", None, 2, Some(5_000)), entry("x", -40, "expiry", Some("expiry:b"), 3, None)];
    assert_eq!(ledger_points(&lines, now), 0);
    // A debit never spends a lot already past its date at the debit's time.
    let lines = vec![entry("a", 100, "order", None, 1, Some(5)), entry("b", 30, "order", None, 2, None), entry("d", -20, "redemption", None, 10, None)];
    assert_eq!(ledger_points(&lines, 3), 100 + 10);
}

#[test]
fn ready_count_as_next_reward_of() {
    use loyalty::{ready_count, Offer};
    let o = |kind: &str, cost: i64, min: Option<i64>, block: Option<&str>| Offer { kind: kind.into(), points_cost: cost, min_points: min, block: block.map(str::to_string) };
    let rewards = vec![o("fixed_amount_off", 100, None, None), o("custom_amount_off", 100, Some(500), None), o("free_shipping", 50, None, Some("tier"))];
    assert_eq!(ready_count(&rewards, 100), 1);
    assert_eq!(ready_count(&rewards, 500), 2);
    assert_eq!(ready_count(&rewards, 99), 0);
}
