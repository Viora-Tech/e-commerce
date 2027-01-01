//! The draft invoice link page (`/checkout/invoice/<token>`, `checkout/invoice/[token]/page.tsx`),
//! read-only. The token is checked exactly as `verifyInvoiceToken` does (`draft-invoice` purpose,
//! HMAC-SHA256 with `SETTINGS_SECRET`, expiry), and the order is read inside the store's
//! transaction, so another store's order is never found.
//!
//! - A token that fails, or an order that is gone: the calm "no longer valid" page, drawn here.
//! - An invoice already paid or no longer payable: 307 to the order's thank-you page with a fresh
//!   order-view token (`thankYouPath(number, orderViewToken(id))`), as Next's `redirect`.
//! - A payable invoice hands back (`invoice:payable`): its Pay button is a server action that
//!   turns the draft into an order and starts the gateway (the payment steps stay Next's).
//!
//! Also hands back `invoice:branding`, `invoice:theme-colour` and `invoice:logo`, as the thank-you
//! page does for the checkout look.

use super::load::{checkout_look, Miss, Store};
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::Value as Json;
use uuid::Uuid;

/// `ORDER_LINK_TTL_MS`: ten years.
const ORDER_LINK_TTL_MS: i64 = 10 * 365 * 86_400_000;

/// What the page does.
pub enum View {
    /// The "no longer valid" page inside `CheckoutShell` (the look already read).
    Unavailable(Json),
    /// Where the shopper goes instead (a store path with its `?t=`).
    Redirect(String),
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// `linkRef`: the order number, or `D57` for a draft's placeholder.
fn link_ref(number: i64) -> String {
    if number < 0 {
        format!("D{}", -number)
    } else {
        number.to_string()
    }
}

pub async fn load(tx: &Tx<'_>, secret: &str, token: &str, store: &Store<'_>) -> Result<Result<View, &'static str>, AnyErr> {
    let verified = if secret.is_empty() { None } else { super::super::token_pages::verify_order_token("draft-invoice", token, secret, now_ms() as f64) };
    let order = match verified.as_deref().and_then(|id| Uuid::parse_str(id).ok()) {
        // `loadDraftInvoice`: `where id = $1` under the store's row-level security.
        Some(id) => tx
            .query("select id, number::int8, status, checkout_paid_at is not null from \"order\" where store_id = $1 and id = $2", &[&tx.store, &id])
            .await?
            .first()
            .map(|r| (r.get::<_, Uuid>(0), r.get::<_, i64>(1), r.get::<_, String>(2), r.get::<_, bool>(3))),
        // A text id Postgres would refuse as a uuid: Next's query throws (500). Rust is unsure.
        None if verified.is_some() => return Ok(Err("invoice:odd-id")),
        None => None,
    };
    if let Some((id, number, status, paid)) = order {
        // `invoicePayable`: a draft, or the order it became, not paid yet.
        if status == "draft" || (status == "open" && !paid) {
            return Ok(Err("invoice:payable"));
        }
        let t = super::super::token_pages::sign_order_token("order-view", &id.to_string(), secret, ORDER_LINK_TTL_MS, now_ms());
        return Ok(Ok(View::Redirect(format!("/checkout/thank-you/{}?t={t}", link_ref(number)))));
    }
    match checkout_look(store) {
        Ok(look) => Ok(Ok(View::Unavailable(look))),
        Err(Miss::Branding) => Ok(Err("invoice:branding")),
        Err(Miss::ThemeColour) => Ok(Err("invoice:theme-colour")),
        Err(Miss::Logo) => Ok(Err("invoice:logo")),
    }
}

/// The page inside the layout's `<main>`: `CheckoutShell` without a summary, its one paragraph.
/// `style` is `checkoutBrandingVars` as React writes it.
pub fn main_html(look: &Json, style: &str) -> String {
    format!(
        "<div class=\"ck min-h-dvh bg-ck-bg font-ck text-[0.9375rem] leading-normal text-ck-ink antialiased [font-feature-settings:&#x27;cv11&#x27;,&#x27;ss01&#x27;] [text-rendering:optimizeLegibility]\" style=\"{}\"><div class=\"mx-auto! flex min-h-dvh w-full max-w-[30rem] flex-col gap-10 px-5 py-8 sm:py-14\"><div class=\"text-ck-ink [--ck-summary-ink:var(--ck-ink)]\">{}</div><p class=\"rounded-ck bg-ck-soft px-4 py-3 text-[0.9375rem] text-ck-ink\">This invoice link is no longer valid. Ask the store for a new one.</p></div></div>",
        super::esc(style),
        super::brand(look, "Back to the shop"),
    )
}

/// The logo pictures React preloads in the head.
pub fn preloads(look: &Json) -> Vec<String> {
    super::preloads(&serde_json::json!({ "look": look }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("testdata/invoice_cases.json");

    #[test]
    fn matches_react_on_every_case() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() >= 5);
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let mut rest = c["html"].as_str().unwrap();
            let mut want_preloads = vec![];
            while let Some(tail) = rest.strip_prefix("<link rel=\"preload\" as=\"image\" href=\"") {
                let end = tail.find("\"/>").unwrap();
                want_preloads.push(tail[..end].replace("&amp;", "&"));
                rest = &tail[end + 3..];
            }
            let frame = super::super::super::account::frame::branding_of(Some(&c["look"]["branding"])).unwrap();
            let got = main_html(&c["look"], &super::super::super::account::frame::branding_style(&frame));
            if got != rest {
                let at = got.bytes().zip(rest.bytes()).position(|(a, b)| a != b).unwrap_or(got.len().min(rest.len()));
                let from = at.saturating_sub(160);
                panic!("{name}: differs at byte {at}\n rust: {}\nreact: {}", &got[from..(at + 200).min(got.len())], &rest[from..(at + 200).min(rest.len())]);
            }
            assert_eq!(preloads(&c["look"]), want_preloads, "{name}: preloads");
        }
    }

    #[test]
    fn link_refs() {
        assert_eq!(link_ref(2441), "2441");
        assert_eq!(link_ref(-57), "D57");
    }

    #[test]
    fn signs_like_typescript() {
        // `signOrderToken('order-view', 'o1', 's', 1000, new Date(5))`.
        let t = super::super::super::token_pages::sign_order_token("order-view", "o1", "s", 1000, 5);
        assert!(t.starts_with("o1.1005."));
        assert_eq!(super::super::super::token_pages::verify_order_token("order-view", &t, "s", 6.0).as_deref(), Some("o1"));
        assert_eq!(super::super::super::token_pages::verify_order_token("draft-invoice", &t, "s", 6.0), None);
    }
}
