//! `POST checkout/page-plan` `{path, step, marketPricing, props}`: the checkout form page in
//! shadow (Rust checkout step 10, `STOREFRONT_RS_CHECKOUT_PAGE_SHADOW` in Next). Next still
//! serves the page; after it has answered, it sends the props it gave `CheckoutForm` here, the
//! page's `?step=` (a signed-in shopper may open on it), and whether the layout's market prices
//! are on (they are not in the props; on, Rust hands back).
//!
//! A signed-in shopper's props carry their account and saved addresses (names, phones, emails,
//! addresses). They come only over the signed internal call, are never logged, and never come
//! back: on a signed-in page the HTML snippets are cut down to tag and attribute names
//! (`masked`).
//!
//! Rust then
//! - hands back (501 + `x-rs-fallback: checkout-page:<why>`) what it does not draw
//!   (`render::checkout_page::hand_back`);
//! - reads the two props it has its own reads for, on one read-only snapshot that is always
//!   rolled back: the ways to pay (`methods::checkout_methods`, as `checkout/methods`) and the
//!   discount line for the checkout's cart and its captured contact
//!   (`discount_view::cart_discount_view`, as `checkout/discount`);
//! - draws the page twice, from Next's props and from Next's props with its own two reads in
//!   them, and says whether the reads and the two drawings agree.
//!
//! The drawing itself is proven byte-equal with React on the parity cases
//! (`render/checkout_page/tests.rs`); the rest of the props (cart, settings, look, policies,
//! sign-in, words) are Next's, named in `borrowed`.
//!
//! Nothing here writes, calls a gateway or a courier, or returns a key: the methods read answers
//! with what the page shows shoppers (no credentials), and only HTML snippets and field names
//! come back.

use super::super::db::WTx;
use super::super::{cookie, fallback, json_res, parse_json, visitor, Ctx};
use super::{discount_view, methods, store_credit};
use crate::pages::render::account::frame::{branding_of, branding_style};
use crate::pages::render::checkout_page;
use crate::AnyErr;
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Value};

/// The props this plan takes from Next as they are.
pub const BORROWED: [&str; 11] =
    ["cart", "settings", "look", "policies", "signIn", "text", "methodRules", "emiMinPaise", "emiOffers", "customer", "addresses"];

/// A cut of the two drawings around where they part, for the shadow row.
const SNIPPET: usize = 120;

/// Numbers written one way (`1` and `1.0` are the same amount) so a compare sees values only.
fn canon(v: &Value) -> Value {
    match v {
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 9e15 => json!(f as i64),
            _ => v.clone(),
        },
        Value::Array(a) => Value::Array(a.iter().map(canon).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), canon(x))).collect()),
        _ => v.clone(),
    }
}

fn short(v: &Value) -> String {
    let t = v.to_string();
    let mut end = t.len().min(SNIPPET);
    while !t.is_char_boundary(end) {
        end -= 1;
    }
    t[..end].to_string()
}

fn cut(s: &str, from: usize, to: usize) -> &str {
    let mut a = from.min(s.len());
    while !s.is_char_boundary(a) {
        a -= 1;
    }
    let mut b = to.min(s.len());
    while !s.is_char_boundary(b) {
        b -= 1;
    }
    &s[a..b.max(a)]
}

/// A piece of a signed-in page with nothing of the shopper left: each tag as its name and its
/// attribute names (`<input type id value>`), text and attribute values dropped, a tag cut at
/// either end left out.
fn masked(s: &str) -> String {
    static TAG: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static ATTR: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let tag = TAG.get_or_init(|| regex::Regex::new(r"<(/?[A-Za-z][A-Za-z0-9-]*)([^<>]*)>").unwrap());
    let attr = ATTR.get_or_init(|| regex::Regex::new(r#"\s([A-Za-z][A-Za-z0-9:-]*)(?:="[^"]*")?"#).unwrap());
    tag.captures_iter(s)
        .map(|c| {
            let names: Vec<&str> = attr.captures_iter(&c[2]).map(|a| a.get(1).unwrap().as_str()).collect();
            if names.is_empty() {
                format!("<{}>", &c[1])
            } else {
                format!("<{} {}>", &c[1], names.join(" "))
            }
        })
        .collect()
}

/// The compare, pure: Next's props against Rust's own reads (None = Rust has no read of it here).
pub fn compare(props: &Value, path: &str, step: Option<&str>, rust_methods: Option<&Value>, rust_discount: Option<&Value>) -> Result<Value, &'static str> {
    if let Some(why) = checkout_page::hand_back(props, path, step) {
        return Err(why);
    }
    let Some(branding) = branding_of(props.pointer("/look/branding")) else { return Err("checkout-page:branding") };
    let style = branding_style(&branding);
    let mut ours = props.clone();
    let mut differs = vec![];
    let mut read = vec![];
    for (field, rs) in [("methods", rust_methods), ("discount", rust_discount)] {
        let Some(rs) = rs else { continue };
        read.push(field);
        let ts = props.get(field).cloned().unwrap_or(Value::Null);
        if canon(&ts) != canon(rs) {
            differs.push(json!({ "field": field, "ts": short(&ts), "rs": short(rs) }));
        }
        ours[field] = rs.clone();
    }
    let next_html = checkout_page::main_html(props, path, step, &style);
    // Rust's own reads may move the page out of what it draws (a way to pay abroad, say).
    let rust_html = match checkout_page::hand_back(&ours, path, step) {
        None => checkout_page::main_html(&ours, path, step, &style),
        Some(why) => format!("hand-back {why}"),
    };
    let private = props.get("customer").is_some_and(|c| !c.is_null() && c != &Value::Bool(false));
    // A hand-back reason is one of ours, never the shopper's: it stays readable.
    let show = |s: &str| if private && !s.starts_with("hand-back ") { masked(s) } else { s.to_string() };
    let html = if next_html == rust_html {
        json!({ "same": true })
    } else {
        let at = next_html.bytes().zip(rust_html.bytes()).position(|(a, b)| a != b).unwrap_or(next_html.len().min(rust_html.len()));
        let from = at.saturating_sub(SNIPPET / 2);
        json!({
            "same": false,
            "at": at,
            "ts": show(cut(&next_html, from, at + SNIPPET / 2)),
            "rs": show(cut(&rust_html, from, at + SNIPPET / 2)),
        })
    };
    let same = differs.is_empty() && html["same"] == true;
    Ok(json!({
        "same": same,
        "differs": differs,
        "html": html,
        "bytes": next_html.len(),
        "read": read,
        "borrowed": BORROWED,
    }))
}

/// The route: Rust's two reads on a snapshot (rolled back), then `compare`.
pub(super) async fn route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let Some(input) = parse_json(body).filter(Value::is_object) else { return Ok(fallback("body not an object")) };
    let path = input.get("path").and_then(Value::as_str).unwrap_or("");
    let step = input.get("step").and_then(Value::as_str);
    let props = input.get("props").cloned().unwrap_or(Value::Null);
    // Hand back before any read: nothing is read for a page Rust does not draw. The layout's
    // market prices are not in the props: Next says whether they are on.
    if input.get("marketPricing") != Some(&Value::Bool(false)) {
        return Ok(fallback("checkout-page:market-pricing"));
    }
    if let Some(why) = checkout_page::hand_back(&props, path, step) {
        return Ok(fallback(why));
    }
    let marker = cookie(&ctx.headers, "wc_staff_as") == Some("1");
    let token = cookie(&ctx.headers, "wc_customer").map(str::to_string);
    let cart = visitor::checkout_cart_id(&ctx.headers, &ctx.st.secret)?;
    let secret = ctx.st.secret.clone();
    let c = ctx.st.pool.get().await?;
    let tx = WTx::begin_snapshot(&c, ctx.store, ctx.catalog).await?;
    let reads = read(&tx, ctx, marker, token.as_deref(), cart, &secret).await;
    tx.rollback().await;
    let (rust_methods, rust_discount) = reads?;
    Ok(match compare(&props, path, step, rust_methods.as_ref(), rust_discount.as_ref()) {
        Ok(v) => json_res(StatusCode::OK, &v),
        Err(why) => fallback(why),
    })
}

/// The ways to pay (no market currency: the page's India checkout) and the discount line for the
/// checkout's cart, each None when Rust hands that read back.
async fn read(tx: &WTx<'_>, ctx: &Ctx, marker: bool, token: Option<&str>, cart: Option<uuid::Uuid>, secret: &str) -> Result<(Option<Value>, Option<Value>), AnyErr> {
    let inputs = methods::read_inputs(tx, ctx.store, marker).await?;
    let rust_methods = match methods::checkout_methods(&inputs, None, secret) {
        methods::Methods::Answer(j) => serde_json::from_str::<Value>(&j.stringify()).ok(),
        methods::Methods::Fallback(_) => None,
    };
    let rust_discount = match cart {
        None => None,
        Some(cart) => {
            // The page asks with the cart's captured contact (`cartContact`), as `checkout/discount` is asked.
            let rows = tx.query("select email, phone from cart where id = $1", &[&cart]).await?;
            let contact = rows.first().map(|r| discount_view::Contact { email: r.get(0), phone: r.get(1) });
            let me = store_credit::session_shopper(tx, token, secret).await?.map(|(_, email)| email);
            match discount_view::cart_discount_view(tx, cart, contact.as_ref(), me).await {
                Ok(discount_view::View::Answer(j)) => serde_json::from_str::<Value>(&j.stringify()).ok(),
                Ok(discount_view::View::Fallback(_)) => None,
                Err(e) if e.to_string() == super::super::deals::NOT_PORTED_DISPLACED => None,
                Err(e) => return Err(e),
            }
        }
    };
    Ok((rust_methods, rust_discount))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn case(name: &str) -> (Value, String) {
        let cases: Vec<Value> = serde_json::from_str(include_str!("../../pages/render/checkout_page/testdata/checkout_page_cases.json")).unwrap();
        let c = cases.into_iter().find(|c| c["name"] == name).unwrap();
        (c["props"].clone(), c["path"].as_str().unwrap().to_string())
    }

    #[test]
    fn same_when_the_reads_agree() {
        let (p, path) = case("guest-razorpay-cod");
        let v = compare(&p, &path, None, Some(&p["methods"]), Some(&p["discount"])).unwrap();
        assert_eq!(v["same"], true, "{v}");
        assert_eq!(v["read"], json!(["methods", "discount"]));
        // `1.0` and `1` are one amount.
        let mut floats = p["methods"].clone();
        floats[0]["adjustment"] = json!({ "type": "percent", "value": -200.0 });
        let mut ints = p.clone();
        ints["methods"][0]["adjustment"] = json!({ "type": "percent", "value": -200 });
        assert_eq!(compare(&ints, &path, None, Some(&floats), None).unwrap()["same"], true);
    }

    #[test]
    fn names_a_differing_read_and_where_the_page_parts() {
        let (p, path) = case("guest-razorpay-cod");
        let mut methods = p["methods"].clone();
        methods.as_array_mut().unwrap().pop();
        let v = compare(&p, &path, None, Some(&methods), None).unwrap();
        assert_eq!(v["same"], false);
        assert_eq!(v["differs"][0]["field"], "methods");
        assert_eq!(v["html"]["same"], false);
        assert!(v["html"]["at"].as_u64().unwrap() > 0);
        // No read is not a difference.
        assert_eq!(compare(&p, &path, None, None, None).unwrap()["same"], true);
    }

    #[test]
    fn hands_back_before_comparing() {
        let (mut p, path) = case("guest-razorpay-cod");
        p["customer"] = json!({ "id": "c" });
        p["addresses"] = Value::Null;
        assert_eq!(compare(&p, &path, None, None, None), Err("checkout-page:shape"));
        let (mut p, path) = case("guest-razorpay-cod");
        p["look"]["branding"] = json!("not an object");
        assert_eq!(compare(&p, &path, None, None, None), Err("checkout-page:branding"));
        // A read that moves the page out of what Rust draws is a difference, not a crash.
        let (p, path) = case("guest-razorpay-cod");
        let abroad = json!([{ "id": "razorpay", "label": "Razorpay", "abroad": { "currency": "USD" } }]);
        let v = compare(&p, &path, None, Some(&abroad), None).unwrap();
        assert_eq!(v["same"], false);
        assert!(v["html"]["rs"].as_str().unwrap().contains("hand-back"), "{v}");
    }

    #[test]
    fn keeps_the_shopper_out_of_a_signed_in_row() {
        let (p, path) = case("signed-in-many-addresses-lenders");
        assert_eq!(compare(&p, &path, None, Some(&p["methods"]), None).unwrap()["same"], true);
        // A read that changes the page: the parting is named by tags only.
        let mut methods = p["methods"].clone();
        methods.as_array_mut().unwrap().pop();
        let v = compare(&p, &path, None, Some(&methods), None).unwrap();
        assert_eq!(v["html"]["same"], false);
        let text = v["html"].to_string();
        for private in ["Asha", "Verma", "asha.v", "98123", "9812345670", "Rajpath", "Jaipur", "302001"] {
            assert!(!text.contains(private), "{private} in {text}");
        }
        // The whole page masked keeps no shopper detail either.
        let page = checkout_page::main_html(&p, &path, None, "");
        let all = masked(&page);
        assert!(all.contains("<input "), "{}", &all[..200.min(all.len())]);
        for private in ["Asha", "asha.v", "98123", "Rajpath", "Jaipur", "302001"] {
            assert!(page.contains(private) && !all.contains(private), "{private}");
        }
        assert_eq!(masked(r#"ut" id="x">Asha <b class="a">V</b><input value="9" readOnly=""/><sp"#), "<b class></b><input value readOnly>");
    }
}
