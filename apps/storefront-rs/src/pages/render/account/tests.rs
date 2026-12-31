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
    let page = rest.replace(REACT_ACTION, &format!("action=\"{SIGN_OUT_ACTION}\" method=\"post\""));
    (page, preloads)
}

#[test]
fn orders_page_matches_react() {
    let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
    assert!(cases.len() >= 5);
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
fn buy_again_hands_back_only_where_shown() {
    let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
    let mut v = view(&cases[1]);
    let mut cancelled = v.orders[0].clone();
    cancelled.status = "cancelled".into();
    v.orders.push(cancelled);
    // Active tab: the cancelled order sits in Completed.
    assert_eq!(hand_back(&v), None);
    v.completed_tab = true;
    assert_eq!(hand_back(&v), Some("account:buy-again"));
    // Delivered with nothing left to review is Buy again too.
    let mut d = view(&cases[2]);
    d.reviewable.clear();
    assert_eq!(hand_back(&d), Some("account:buy-again"));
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
