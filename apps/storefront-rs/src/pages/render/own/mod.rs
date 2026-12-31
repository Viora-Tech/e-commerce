//! Our own sections inside an imported theme's templates, drawn on the plain page byte-equal with
//! Next's `lib/plain-html/own/`: the image banner (anywhere), the blog page's `MainBlog`. Each
//! writer returns `None` where Next's returns null (the page goes to Next).
pub mod article;
pub mod blog;
pub mod cart;
pub mod collection;
pub mod frame;
pub mod image_banner;
pub mod media;
pub mod pages;
pub mod picture;
pub mod richtext;
pub mod search;

use serde_json::Value as Json;

pub(crate) fn num(v: f64) -> String {
    crate::liquid::value::num_to_string(v)
}

/// Which own stylesheets a page uses (`ownCss`, own/css.ts), in Next's order.
#[derive(Default, Clone, Copy)]
pub struct Pieces {
    pub frame: bool,
    pub image_banner: bool,
    pub blog: bool,
    pub collection: bool,
    pub article: bool,
    pub collections: bool,
    pub not_found: bool,
    /// The search page's own parts (Rust only: Next draws `/search` with React).
    pub search: bool,
    /// The empty cart (Rust only: Next draws `/cart` with React).
    pub cart: bool,
    /// The cart summary's EMI line: the EMI widget's rules (`main_product::seo::EMI_CSS`).
    pub emi: bool,
}

/// The head of a page drawn by our own writer (an article, the collections list, the 404):
/// `title` without the store's name, which the document adds.
pub struct OwnSeo {
    pub title: String,
    pub description: Option<String>,
    /// Empty for none (a 404).
    pub canonical: String,
    pub json_ld: Option<String>,
    pub og_type: &'static str,
    pub extra_head: String,
    /// The page's own share pictures, else the store's.
    pub images: Option<Vec<(String, String)>>,
    pub noindex: bool,
    /// `noindex, follow` (the search page), when `noindex` is not set.
    pub noindex_follow: bool,
}

const FRAME_CSS: &str = include_str!("../generated/own-frame.css");
const IMAGE_BANNER_CSS: &str = include_str!("../generated/own-imageBanner.css");
const BLOG_CSS: &str = include_str!("../generated/own-blog.css");
const COLLECTION_CSS: &str = include_str!("../generated/own-collection.css");
const ARTICLE_CSS: &str = include_str!("../generated/own-article.css");
const COLLECTIONS_CSS: &str = include_str!("../generated/own-collections.css");
const NOT_FOUND_CSS: &str = include_str!("../generated/own-notFound.css");
const SEARCH_CSS: &str = include_str!("../generated/own-search.css");
const CART_CSS: &str = include_str!("../generated/own-cart.css");

/// `ownCss`: one `<style>` with the pieces' rules, or nothing.
pub fn css(p: Pieces) -> String {
    let mut s = String::new();
    if p.frame {
        s.push_str(FRAME_CSS);
    }
    if p.image_banner {
        s.push_str(IMAGE_BANNER_CSS);
    }
    if p.blog {
        s.push_str(BLOG_CSS);
    }
    if p.collection {
        s.push_str(COLLECTION_CSS);
    }
    if p.article {
        s.push_str(ARTICLE_CSS);
    }
    if p.collections {
        s.push_str(COLLECTIONS_CSS);
    }
    if p.not_found {
        s.push_str(NOT_FOUND_CSS);
    }
    if p.search {
        s.push_str(SEARCH_CSS);
    }
    if p.cart {
        s.push_str(CART_CSS);
    }
    if p.emi {
        s.push_str(super::main_product::seo::EMI_CSS);
    }
    if s.is_empty() {
        s
    } else {
        format!("<style>{s}</style>")
    }
}
