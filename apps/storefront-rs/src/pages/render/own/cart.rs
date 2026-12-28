//! The cart page's `MainCart` (`apps/storefront/src/app/-s/[storeId]/cart/cart-contents.tsx`) on
//! a plain page, for an empty cart only. Next has no plain version of this page: this is a port
//! of the React page's server HTML for that case.
//!
//! A cart with lines hands back (`own:MainCart:lines`): its quantity steppers, discount code
//! field, order note, checkout link and the Quantity breaks nudge are React parts that post to
//! Next's server actions, with no plain island yet.
use super::super::main_product::html::{esc, icon};

/// `CartContents` with no cart, or no lines in an open one. `collections`: the back-to-shop link
/// in the shopper's market (`marketPath(prefix, '/collections')`; Rust draws no subfolder market).
pub fn empty_html(collections: &str) -> String {
    format!(
        "<section class=\"section-cart page-width\"><h1 class=\"cart-page__title\">Cart</h1><div class=\"empty-state\"><span class=\"empty-state__icon\" aria-hidden=\"true\">{}</span><p class=\"empty-state__title\">Your cart is empty</p><p class=\"empty-state__body\">Find something worth gliding on.</p><a href=\"{}\" class=\"btn btn--primary empty-state__action\">Continue shopping</a></div></section>",
        icon("bag", 20),
        esc(collections)
    )
}

/// The head: `cartContent.title`, `NO_INDEX` (noindex, nofollow).
pub fn seo() -> super::OwnSeo {
    super::OwnSeo {
        title: "Your cart".into(),
        description: None,
        canonical: String::new(),
        json_ld: None,
        og_type: "website",
        extra_head: String::new(),
        images: None,
        noindex: true,
        noindex_follow: false,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn empty_cart() {
        let h = super::empty_html("/collections");
        assert!(h.starts_with("<section class=\"section-cart page-width\"><h1 class=\"cart-page__title\">Cart</h1>"));
        assert!(h.contains("icon--bag") && h.contains("href=\"/collections\""));
    }
}
