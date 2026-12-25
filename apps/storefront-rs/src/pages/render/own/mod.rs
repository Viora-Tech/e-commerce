//! Our own sections inside an imported theme's templates, drawn on the plain page byte-equal with
//! Next's `lib/plain-html/own/`: the image banner (anywhere), the blog page's `MainBlog`. Each
//! writer returns `None` where Next's returns null (the page goes to Next).
pub mod blog;
pub mod collection;
pub mod frame;
pub mod image_banner;
pub mod media;
pub mod picture;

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
}

const FRAME_CSS: &str = include_str!("../generated/own-frame.css");
const IMAGE_BANNER_CSS: &str = include_str!("../generated/own-imageBanner.css");
const BLOG_CSS: &str = include_str!("../generated/own-blog.css");
const COLLECTION_CSS: &str = include_str!("../generated/own-collection.css");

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
    if s.is_empty() {
        s
    } else {
        format!("<style>{s}</style>")
    }
}
