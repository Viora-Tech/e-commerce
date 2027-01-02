//! Which storefront pages Rust draws for a store on an imported Liquid theme, and with which
//! template: home, `/products/<h>`, `/collections/<h>` (with paging, sort and filters),
//! `/collections`, `/pages/<h>`, `/blogs/<b>`, `/blogs/<b>/<a>`, `/search`, `/cart`, and the 404
//! a missing resource gets. Anything else (account, checkout, API, theme actions, policies, our
//! own `/pages/wishlist`) is not a page here: Next answers it.
//!
//! The template names follow `liquidTemplateFor` (`apps/storefront/src/lib/liquid-scope.ts`), the
//! template keys `TEMPLATE_KINDS` (`packages/core/src/theme/templates-data.ts`).

use crate::pages::data::drops::percent_decode;
pub use crate::pages::render::token_pages::TokenPage;

#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Home,
    Product(String),
    Collection(String),
    Collections,
    Page(String),
    Blog(String),
    Article(String, String),
    Search,
    Cart,
    NotFound,
    /// `/policies/<type>`: our own policy page between the theme's header and footer
    /// (`policy-page.ts`); no theme template.
    Policy(String),
    /// `/help`: Next's own Help page (FAQ and Contact us in the account's look), drawn by Rust on
    /// a Blocks theme only (`render/help.rs`); no theme template.
    Help,
    /// The emailed-link pages and the guest order lookup (`/cod/<t>`, `/newsletter/confirm/<t>`,
    /// `/unsubscribe/<t>`, `/reviews/unsubscribe`, `/track-order`): Next's own pages, drawn by Rust
    /// on a Blocks theme only (`render/token_pages.rs`); no theme template.
    Token(TokenPage),
    /// `/account`: the signed-in Orders page (`render/account/`), drawn by Rust on a Blocks theme
    /// only, inside the theme's `account` template when that is its plain `MainAccount`.
    Account,
    /// `/account/orders/<n>`: one of the signed-in shopper's orders (`render/account/order.rs`),
    /// drawn by Rust on a Blocks theme only, inside the plain `account` template; the order's
    /// forms and self-service parts stay Next's.
    AccountOrder(i64),
    /// `/account/orders/<n>/return` (and the other request forms): one of the order's request
    /// forms (`render/account/forms.rs`), on a Blocks theme only, inside the plain `account`
    /// template.
    AccountForm(i64, Form),
    /// `/account/orders/<n>/requests/<r>`: one of the order's exchanges or warranty claims
    /// (`render/account/request.rs`), on a Blocks theme only, inside the plain `account` template.
    AccountRequest(i64, i64),
    /// `/account/store-credit`: the signed-in shopper's store credit balance and history
    /// (`render/account/store_credit.rs`), read-only, on a Blocks theme only.
    AccountStoreCredit,
    /// `/account/addresses`: the shopper's address book (`account::addresses`).
    AccountAddresses,
    /// The account's other signed-in pages (`account::points`...), each its own
    /// `STOREFRONT_RS_PAGES` kind; on a Blocks theme only.
    AccountPage(AccountPage),
    /// `/checkout/thank-you/<n>`: the order confirmation page of a settled order
    /// (`render/thank_you/`), drawn by Rust on a Blocks theme only; a draft's `D57`, an unpaid or
    /// failed payment and every state with a form stay Next's.
    ThankYou(i64),
    /// `/checkout/invoice/<token>`: a draft invoice's signed link (`render/thank_you/invoice.rs`),
    /// drawn by Rust on a Blocks theme only when the link no longer works or the invoice is paid;
    /// a payable invoice (its Pay button) stays Next's.
    Invoice(String),
    /// `/checkout/balance/<token>`: a pre-order's signed "pay your balance" link, the same
    /// way: drawn only when the link no longer works or nothing is owed.
    Balance(String),
}

/// A signed-in account page drawn from one JSON input (`render/account/`), by its path.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AccountPage {
    /// `/account/points`: the Loyalty points app's page (`account::points`).
    Points,
    /// `/account/profile`: name, mobile and offers (`account::profile`).
    Profile,
    /// `/account/privacy`: "Your data", data requests and account deletion (`account::privacy`).
    Data,
}

impl AccountPage {
    /// Its exact path (as `kind_of` reads it).
    pub fn of(path: &str) -> Option<AccountPage> {
        match path {
            "/account/points" => Some(AccountPage::Points),
            "/account/profile" => Some(AccountPage::Profile),
            "/account/privacy" => Some(AccountPage::Data),
            _ => None,
        }
    }

    /// The page's `metadata.title`.
    pub fn title(self) -> &'static str {
        match self {
            AccountPage::Points => "Points",
            AccountPage::Profile => "Profile",
            AccountPage::Data => "Your data",
        }
    }
}

/// The account order's request forms Rust draws (`STOREFRONT_RS_PAGES`: `account-<name>`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Form {
    /// `/return`: `ReturnForm`.
    Return,
    /// `/exchange`: `ExchangeForm`.
    Exchange,
    /// `/warranty`: `WarrantyForm`.
    Warranty,
}

impl Form {
    /// The form of the path's last segment.
    fn of(seg: &str) -> Option<Form> {
        match seg {
            "return" => Some(Form::Return),
            "exchange" => Some(Form::Exchange),
            "warranty" => Some(Form::Warranty),
            _ => None,
        }
    }
}

impl Kind {
    /// The template row key (`TemplateKey`); `None` when themes keep no template for it
    /// (`/collections` is drawn by Next's own list page).
    pub fn template_key(&self) -> Option<&'static str> {
        Some(match self {
            Kind::Home => "home",
            Kind::Product(_) => "product",
            Kind::Collection(_) => "collection",
            Kind::Collections | Kind::Policy(_) | Kind::Help | Kind::Token(_) | Kind::Account | Kind::AccountOrder(_) | Kind::AccountForm(..) | Kind::AccountRequest(..) | Kind::AccountStoreCredit | Kind::AccountAddresses | Kind::AccountPage(_) | Kind::ThankYou(_) | Kind::Invoice(_) | Kind::Balance(_) => return None,
            Kind::Page(_) => "page",
            Kind::Blog(_) => "blog",
            Kind::Article(..) => "article",
            Kind::Search => "search",
            Kind::Cart => "cart",
            Kind::NotFound => "not_found",
        })
    }

    /// Shopify's `template.name` (`liquidTemplateFor`).
    pub fn liquid_template(&self) -> &'static str {
        match self {
            Kind::Home => "index",
            Kind::Product(_) => "product",
            Kind::Collection(_) => "collection",
            Kind::Collections => "list-collections",
            Kind::Page(_) => "page",
            Kind::Blog(_) => "blog",
            Kind::Article(..) => "article",
            Kind::Search => "search",
            Kind::Cart => "cart",
            Kind::NotFound | Kind::Policy(_) | Kind::Help | Kind::Token(_) | Kind::Account | Kind::AccountOrder(_) | Kind::AccountForm(..) | Kind::AccountRequest(..) | Kind::AccountStoreCredit | Kind::AccountAddresses | Kind::AccountPage(_) | Kind::ThankYou(_) | Kind::Invoice(_) | Kind::Balance(_) => "404",
        }
    }

    /// Collection and search pages read the request's listing params.
    pub fn listed(&self) -> bool {
        matches!(self, Kind::Collection(_) | Kind::Search)
    }
}

/// Our own routes under `/pages/` (`OWN_PAGES` in plain-html/route.ts): the wishlist and the
/// Loyalty app's landing page, never a theme page of that handle.
const OWN_PAGES: [&str; 2] = ["wishlist", "rewards"];

/// Policy pages live at `/policies/<type>`; a page with that handle redirects there (Next).
pub const POLICY_TYPES: [&str; 5] = ["refund-policy", "privacy-policy", "terms-of-service", "shipping-policy", "contact-information"];

fn one(rest: &str) -> Option<String> {
    let seg = rest.strip_suffix('/').unwrap_or(rest);
    if seg.is_empty() || seg.contains('/') {
        return None;
    }
    percent_decode(seg)
}

/// `2441` of `/checkout/thank-you/2441` (an order number, 1 to 9 digits, above zero); None for a
/// draft's `D57`, a placeholder's `-57` or anything else (Next's).
fn thank_you_number(rest: &str) -> Option<i64> {
    let seg = rest.strip_suffix('/').unwrap_or(rest);
    if seg.is_empty() || seg.len() > 9 || !seg.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    seg.parse::<i64>().ok().filter(|n| *n > 0)
}

/// `2441` of `/account/orders/2441`: 1 to 9 digits, no leading zero, nothing after (Next reads
/// `0012` as order 12 too; Rust leaves those to it).
fn account_order_number(rest: &str) -> Option<i64> {
    if rest.is_empty() || rest.len() > 9 || rest.starts_with('0') || !rest.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    rest.parse::<i64>().ok()
}

/// The page a store path is, when Rust may draw it.
pub fn kind_of(path: &str) -> Option<Kind> {
    if path == "/" {
        return Some(Kind::Home);
    }
    if let Some(rest) = path.strip_prefix("/products/") {
        return one(rest).map(Kind::Product);
    }
    if path == "/collections" || path == "/collections/" {
        return Some(Kind::Collections);
    }
    if let Some(rest) = path.strip_prefix("/collections/") {
        return one(rest).map(Kind::Collection);
    }
    if let Some(rest) = path.strip_prefix("/pages/") {
        let h = one(rest)?;
        if OWN_PAGES.contains(&h.to_lowercase().as_str()) || POLICY_TYPES.contains(&h.as_str()) {
            return None;
        }
        return Some(Kind::Page(h));
    }
    if let Some(rest) = path.strip_prefix("/blogs/") {
        let rest = rest.strip_suffix('/').unwrap_or(rest);
        let mut parts = rest.split('/');
        let blog = percent_decode(parts.next().filter(|s| !s.is_empty())?)?;
        return match (parts.next(), parts.next()) {
            (None, _) => Some(Kind::Blog(blog)),
            (Some(a), None) if !a.is_empty() => Some(Kind::Article(blog, percent_decode(a)?)),
            _ => None,
        };
    }
    if let Some(rest) = path.strip_prefix("/policies/") {
        let t = rest.strip_suffix('/').unwrap_or(rest);
        return POLICY_TYPES.contains(&t).then(|| Kind::Policy(t.to_string()));
    }
    if let Some(rest) = path.strip_prefix("/account/orders/") {
        if let Some((number, form)) = rest.split_once('/') {
            if let Some(request) = form.strip_prefix("requests/") {
                return Some(Kind::AccountRequest(account_order_number(number)?, account_order_number(request)?));
            }
            return Some(Kind::AccountForm(account_order_number(number)?, Form::of(form)?));
        }
        return account_order_number(rest).map(Kind::AccountOrder);
    }
    if let Some(rest) = path.strip_prefix("/checkout/thank-you/") {
        return thank_you_number(rest).map(Kind::ThankYou);
    }
    if let Some(rest) = path.strip_prefix("/checkout/invoice/") {
        return one(rest).map(Kind::Invoice);
    }
    if let Some(rest) = path.strip_prefix("/checkout/balance/") {
        return one(rest).map(Kind::Balance);
    }
    match path {
        "/search" => Some(Kind::Search),
        "/cart" => Some(Kind::Cart),
        "/help" => Some(Kind::Help),
        "/account" => Some(Kind::Account),
        "/account/store-credit" => Some(Kind::AccountStoreCredit),
        "/account/addresses" => Some(Kind::AccountAddresses),
        _ => AccountPage::of(path).map(Kind::AccountPage).or_else(|| TokenPage::of(path).map(Kind::Token)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths() {
        assert_eq!(kind_of("/"), Some(Kind::Home));
        assert_eq!(kind_of("/products/a%20b"), Some(Kind::Product("a b".into())));
        assert_eq!(kind_of("/collections"), Some(Kind::Collections));
        assert_eq!(kind_of("/collections/mice/"), Some(Kind::Collection("mice".into())));
        assert_eq!(kind_of("/pages/wishlist"), None);
        assert_eq!(kind_of("/pages/rewards"), None);
        assert_eq!(kind_of("/pages/Rewards"), None);
        assert_eq!(kind_of("/help"), Some(Kind::Help));
        assert_eq!(kind_of("/help/"), None);
        assert_eq!(kind_of("/cod/abc"), Some(Kind::Token(TokenPage::Cod("abc".into()))));
        assert_eq!(kind_of("/track-order"), Some(Kind::Token(TokenPage::Track)));
        assert_eq!(kind_of("/reviews/unsubscribe"), Some(Kind::Token(TokenPage::ReviewStop)));
        assert_eq!(kind_of("/pages/privacy-policy"), None);
        assert_eq!(kind_of("/blogs/news/hello"), Some(Kind::Article("news".into(), "hello".into())));
        assert_eq!(kind_of("/account"), Some(Kind::Account));
        assert_eq!(kind_of("/account/orders/2441"), Some(Kind::AccountOrder(2441)));
        assert_eq!(kind_of("/account/store-credit"), Some(Kind::AccountStoreCredit));
        assert_eq!(kind_of("/account/addresses"), Some(Kind::AccountAddresses));
        assert_eq!(kind_of("/account/points"), Some(Kind::AccountPage(AccountPage::Points)));
        assert_eq!(kind_of("/account/points/"), None);
        assert_eq!(kind_of("/account/profile"), Some(Kind::AccountPage(AccountPage::Profile)));
        assert_eq!(kind_of("/account/privacy"), Some(Kind::AccountPage(AccountPage::Data)));
        assert_eq!(kind_of("/account/store-credit/"), None);
        assert_eq!(kind_of("/account/orders/2441/"), None);
        assert_eq!(kind_of("/account/orders/0012"), None);
        assert_eq!(kind_of("/account/orders/1234567890"), None);
        assert_eq!(kind_of("/account/orders/12/return"), Some(Kind::AccountForm(12, Form::Return)));
        assert_eq!(kind_of("/account/orders/12/exchange"), Some(Kind::AccountForm(12, Form::Exchange)));
        assert_eq!(kind_of("/account/orders/12/warranty"), Some(Kind::AccountForm(12, Form::Warranty)));
        assert_eq!(kind_of("/account/orders/12/return/"), None);
        assert_eq!(kind_of("/account/orders/012/return"), None);
        assert_eq!(kind_of("/account/orders/12/requests"), None);
        assert_eq!(kind_of("/account/orders/12/requests/1007"), Some(Kind::AccountRequest(12, 1007)));
        assert_eq!(kind_of("/account/orders/12/requests/1007/"), None);
        assert_eq!(kind_of("/account/orders/12/requests/01"), None);
        assert_eq!(kind_of("/account/orders/012/requests/1"), None);
        assert_eq!(kind_of("/account/orders/"), None);
        assert_eq!(kind_of("/checkout/thank-you/2441"), Some(Kind::ThankYou(2441)));
        assert_eq!(kind_of("/checkout/thank-you/2441/"), Some(Kind::ThankYou(2441)));
        assert_eq!(kind_of("/checkout/invoice/a.1.b"), Some(Kind::Invoice("a.1.b".into())));
        assert_eq!(kind_of("/checkout/invoice/"), None);
        assert_eq!(kind_of("/checkout/invoice/a/b"), None);
        assert_eq!(kind_of("/checkout/balance/a.1.b"), Some(Kind::Balance("a.1.b".into())));
        assert_eq!(kind_of("/checkout/balance/"), None);
        assert_eq!(kind_of("/checkout/balance/a/b"), None);
        assert_eq!(kind_of("/checkout/thank-you/D57"), None);
        assert_eq!(kind_of("/checkout/thank-you/-57"), None);
        assert_eq!(kind_of("/checkout/thank-you/0"), None);
        assert_eq!(kind_of("/checkout/thank-you/1234567890"), None);
        assert_eq!(kind_of("/checkout/thank-you/12/x"), None);
        assert_eq!(kind_of("/checkout/pay/12"), None);
        assert_eq!(kind_of("/account/"), None);
        assert_eq!(kind_of("/account/orders"), None);
        assert_eq!(kind_of("/products/a/b"), None);
        assert_eq!(kind_of("/policies/refund-policy"), Some(Kind::Policy("refund-policy".into())));
        assert_eq!(kind_of("/policies/other"), None);
    }
}
