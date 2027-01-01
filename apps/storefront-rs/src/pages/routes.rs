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
}

impl Kind {
    /// The template row key (`TemplateKey`); `None` when themes keep no template for it
    /// (`/collections` is drawn by Next's own list page).
    pub fn template_key(&self) -> Option<&'static str> {
        Some(match self {
            Kind::Home => "home",
            Kind::Product(_) => "product",
            Kind::Collection(_) => "collection",
            Kind::Collections | Kind::Policy(_) | Kind::Help | Kind::Token(_) | Kind::Account => return None,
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
            Kind::NotFound | Kind::Policy(_) | Kind::Help | Kind::Token(_) | Kind::Account => "404",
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
    match path {
        "/search" => Some(Kind::Search),
        "/cart" => Some(Kind::Cart),
        "/help" => Some(Kind::Help),
        "/account" => Some(Kind::Account),
        _ => TokenPage::of(path).map(Kind::Token),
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
        assert_eq!(kind_of("/account/"), None);
        assert_eq!(kind_of("/account/orders"), None);
        assert_eq!(kind_of("/products/a/b"), None);
        assert_eq!(kind_of("/policies/refund-policy"), Some(Kind::Policy("refund-policy".into())));
        assert_eq!(kind_of("/policies/other"), None);
    }
}
