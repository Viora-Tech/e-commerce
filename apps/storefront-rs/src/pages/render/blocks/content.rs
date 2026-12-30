//! The Blocks theme's content page blocks: the page, blog and blog post kit blocks
//! (`sections/kit-added/pages.tsx` over `components/blocks-kit/content-page/`), the blog post
//! section and its leaves (`sections/blocks-theme-article.tsx` over `blocks-article-*.tsx`) and
//! the 404's number in product pictures (`KitPhotoWord`). Their data is `Content` (the route's
//! `pageView`, `blogView` and `articleView`, and what `resolveData` loads, in `content_data.rs`).
use super::html::{bk, button, esc, s};
use super::{block_defaults, CardProduct, Cx, Media, Props, Writer};
use crate::pages::render::main_product::html::icon;
use crate::pages::render::own::article::encode_uri_component;
use crate::pages::render::own::blog::Card;
use crate::pages::render::own::{picture, richtext};
use serde_json::{json, Value as Json};
use std::collections::HashMap;

/// `BlocksPageView`: a content page (Content › Pages).
#[derive(Clone, Debug, Default)]
pub struct PageView {
    pub title: String,
    pub body: Json,
}

/// `BlocksBlogView`: this page of a blog's posts.
#[derive(Clone, Debug, Default)]
pub struct BlogView {
    pub title: String,
    pub intro: String,
    pub path: String,
    pub posts: Vec<Card>,
    pub tags: Vec<String>,
    pub tag: Option<String>,
    pub page: i64,
    pub pages: i64,
    /// The blog's JSON-LD (escaped), drawn with its posts.
    pub schema: Option<String>,
}

/// `ArticleLink`.
#[derive(Clone, Debug, Default)]
pub struct Near {
    pub href: String,
    pub title: String,
}

/// `BlocksArticleView`: the open blog post.
#[derive(Clone, Debug, Default)]
pub struct ArticleView {
    pub title: String,
    pub author: Option<String>,
    pub blog_handle: String,
    pub path: String,
    pub url: String,
    pub published_at: String,
    pub date_label: String,
    pub reading_time: String,
    pub image_url: Option<String>,
    pub image_variants: Option<serde_json::Map<String, Json>>,
    pub image_alt: Option<String>,
    pub body: Json,
    pub schema: Option<String>,
    pub blog_title: Option<String>,
    pub blog_path: Option<String>,
    pub tags: Vec<String>,
    pub previous: Option<Near>,
    pub next: Option<Near>,
}

/// `ShownPost`: a post as a list of posts shows it, with its number in the series.
#[derive(Clone, Debug, Default)]
pub struct ShownPost {
    pub href: String,
    pub title: String,
    pub excerpt: String,
    pub blog_title: String,
    pub date_label: String,
    pub number: String,
}

/// What the content page blocks read: the route's views and each block's resolved data.
#[derive(Default)]
pub struct Content {
    pub page: Option<PageView>,
    pub blog: Option<BlogView>,
    pub article: Option<ArticleView>,
    /// `KitSeries`' posts, by block id.
    pub series: HashMap<String, Vec<ShownPost>>,
    /// `KitPhotoWord`'s products, by block id.
    pub photo_word: HashMap<String, Vec<CardProduct>>,
    /// The cart page's `cartView` (`blocks/cart.rs`).
    pub cart: Option<CartView>,
    /// Props `resolveData` adds, by block id, merged over the saved ones before a block is drawn
    /// (`resolveAllData`): the home page's blocks (`home_data.rs`).
    pub inject: HashMap<String, super::Props>,
    /// `metadata.loadLater` is set: slides and tabs that hold products load later (home, plain pages).
    pub later: bool,
    /// A Product grid's collection products, by block id (`gridProducts`, `home_data.rs`).
    pub grids: HashMap<String, Vec<CardProduct>>,
    /// The post a `KitPosts` cell is drawing (`KitPostProvider`), for its Post text blocks.
    pub post: std::cell::RefCell<Option<Json>>,
    /// The page came through `STOREFRONT_RS_PAGES` (`x-rs-page`), so its later pieces are asked of
    /// Rust (`pages/later_piece.rs`) instead of handing the page back.
    pub rs_pieces: bool,
    /// The ids of the later places drawn, in page order (for the page script).
    pub later_ids: std::cell::RefCell<Vec<String>>,
    /// A kit Product block's chosen product (`loadProductDetail`), by block id (`home_data.rs`).
    pub chosen: HashMap<String, crate::pages::render::main_product::load::Loaded>,
    /// The Back in stock app is on: a Product block's sold out buttons would hold its form.
    pub notify_app: bool,
    /// The page is a product page (`metadata.product` is set): a Product grid's related,
    /// recommended and closest products are the product page's, not the store's.
    pub product_page: bool,
    /// The shopper's recently viewed handles, newest first (`parseRecentlyViewed` of the
    /// `recently_viewed` cookie).
    pub recent: Vec<String>,
}

/// `BlocksCartView`: the cart's lines and totals (the Liquid cart page's load, `own::cart`), or
/// None for an empty cart (no lines, nothing counted, so nothing else is read).
#[derive(Clone, Debug, Default)]
pub struct CartView {
    pub page: Option<crate::pages::render::own::cart::CartPage>,
}

pub fn writer(kind: &str) -> Option<Writer> {
    let own = |defaults: fn() -> Json| Some(Writer { defaults, own: true, render });
    let leaf = |defaults: fn() -> Json| Some(Writer { defaults, own: false, render });
    match kind {
        "KitPageTitle" => own(|| json!({ "alignment": "left" })),
        "KitPageText" | "KitBlogTags" | "KitBlogPosts" | "KitArticleBack" | "KitArticleTags" | "KitArticleNeighbours" => own(|| json!({})),
        "KitSeries" => own(|| json!({ "tag": "", "numberTag": "", "letters": 90 })),
        "KitPhotoWord" => own(|| json!({ "word": "404", "collection": "" })),
        "BlocksMainArticle" => own(|| {
            let mut d = super::layout::section_group_defaults();
            d["gap"] = json!(24);
            d["paddingTop"] = json!(40);
            d["paddingBottom"] = json!(64);
            d["content"] = json!([]);
            block_defaults(d, &["background", "text"], false)
        }),
        "BlocksArticleTitle" => leaf(|| block_defaults(json!({ "size": "large", "width": "fit", "alignment": "left" }), &["text"], true)),
        "BlocksArticleMeta" => leaf(|| {
            block_defaults(json!({ "showDate": true, "showAuthor": true, "showReadingTime": false, "width": "fit", "alignment": "left" }), &["text"], true)
        }),
        "BlocksArticleImage" => leaf(|| block_defaults(json!({ "ratio": "wide", "width": "fill", "alignment": "left" }), &["text"], true)),
        "BlocksArticleBody" => leaf(|| block_defaults(json!({ "width": "fill", "alignment": "left" }), &["text"], true)),
        "BlocksArticleShare" => leaf(|| block_defaults(json!({ "shareLabel": "Share", "width": "fit", "alignment": "left" }), &["text", "border"], true)),
        _ => None,
    }
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let c = cx.page.content;
    let page = c.and_then(|c| c.page.as_ref());
    let blog = c.and_then(|c| c.blog.as_ref());
    let post = c.and_then(|c| c.article.as_ref());
    match kind {
        "KitPageTitle" => {
            let title = page.map(|p| p.title.as_str()).or(blog.map(|b| b.title.as_str())).unwrap_or("");
            page_title(title, s(p, "alignment") == Some("center"), out);
        }
        "KitPageText" => page_text(page, blog, out),
        "KitBlogTags" => {
            if let Some(b) = blog {
                blog_tags(b, out);
            }
        }
        "KitBlogPosts" => {
            if let Some(b) = blog {
                blog_posts(b, out);
            }
        }
        "KitArticleBack" => {
            if let Some(a) = post {
                article_back(a, out);
            }
        }
        "KitArticleTags" => {
            if let Some(a) = post {
                article_tags(a, out);
            }
        }
        "KitArticleNeighbours" => {
            if let Some(a) = post {
                article_neighbours(a, out);
            }
        }
        "KitSeries" => {
            let id = s(p, "id").unwrap_or("");
            let posts = c.and_then(|c| c.series.get(id)).map(Vec::as_slice).unwrap_or(&[]);
            if posts.len() > 1 {
                let letters = super::html::n(p, "letters").filter(|v| v.is_finite()).unwrap_or(0.0).max(0.0);
                series(posts, post.map(|a| a.path.as_str()), letters as usize, out);
            }
        }
        "KitPhotoWord" => {
            if s(p, "collection").is_some_and(|c| !c.trim().is_empty()) {
                cx.skip("KitPhotoWord:collection");
                return;
            }
            let word = s(p, "word").map(str::trim).filter(|w| !w.is_empty()).unwrap_or("404");
            let id = s(p, "id").unwrap_or("");
            let products = c.and_then(|c| c.photo_word.get(id)).map(Vec::as_slice).unwrap_or(&[]);
            photo_word(word, products, out);
        }
        "BlocksMainArticle" => {
            let Some(a) = post else { return };
            if let Some(schema) = &a.schema {
                out.push_str(&ld_script(schema));
            }
            let class = if s(p, "measure") == Some("wider") { ARTICLE_WIDER } else { ARTICLE_COLUMN };
            super::layout::section_frame(p, "section", "blocks-main-article", class, cx, out);
        }
        "BlocksArticleTitle" => {
            if let Some(a) = post {
                let class = if s(p, "look") == Some("tight") {
                    format!("{} wrap-anywhere", super::layout::heading_type("h1", Some("tight")))
                } else {
                    let size = match s(p, "size") {
                        Some("small") => "text-xl! md:text-2xl!",
                        Some("medium") => "text-2xl! md:text-3xl!",
                        _ => "text-3xl! md:text-4xl!",
                    };
                    format!("{} {size} leading-tight text-balance", bk::HEADING)
                };
                out.push_str(&format!("<h1 class=\"{}\">{}</h1>", esc(&class), esc(&a.title)));
            }
        }
        "BlocksArticleMeta" => {
            if let Some(a) = post {
                article_meta(a, p, out);
            }
        }
        "BlocksArticleImage" => {
            if let Some(a) = post {
                article_image(a, s(p, "ratio").unwrap_or(""), out);
            }
        }
        "BlocksArticleBody" => {
            if let Some(a) = post.filter(|a| !rich_empty(&a.body)) {
                out.push_str(&richtext::block_html(&a.body, ARTICLE_BODY));
            }
        }
        "BlocksArticleShare" => {
            if let Some(a) = post {
                let label = match p.get("shareLabel") {
                    Some(Json::String(t)) => t.as_str(),
                    _ => "",
                };
                article_share(a, label, s(p, "look") == Some("pills"), out);
            }
        }
        _ => cx.skip(kind),
    }
}

/// `!view.body`: null, undefined or ''.
fn rich_empty(v: &Json) -> bool {
    matches!(v, Json::Null) || v.as_str() == Some("")
}

/// `<JsonLd data={…} />` as the HTML has it (the slot id left out).
pub fn ld_script(json: &str) -> String {
    format!("<script type=\"application/ld+json\">{json}</script>")
}

// ---- classes (content-page-styles.ts, blocks-article-styles.ts) ----

const LINE: &str = "border-[length:var(--border-width,0.0625rem)] border-solid border-(--border)";
const RING: &str = "outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-2 focus-visible:ring-offset-(--background)";

fn card_class() -> String {
    format!("{LINE} rounded-[calc(var(--radius)*1.5)] bg-(--muted)")
}

const PAGE_TEXT: &str = "rte w-full max-w-[45rem] text-base leading-[1.7] text-(--foreground)! font-(family-name:--font-body) wrap-anywhere [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto";
const ARTICLE_COLUMN: &str = "[&>.relative>*]:mx-auto [&>.relative>*]:max-w-[51rem]!";
const ARTICLE_WIDER: &str = "[&>.relative>*]:mx-auto [&>.relative>*]:w-[calc(100%-2rem)]! [&>.relative>*]:max-w-[52rem]! [&>.relative>*]:px-0! [&_.rte]:max-w-none! [&_.rte]:leading-[1.7]!";
const ARTICLE_TAG: &str = "rounded-[calc(var(--radius)*0.67)] border-[length:var(--border-width,0.0625rem)] border-solid border-[color-mix(in_srgb,var(--foreground)_15%,transparent)] bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)] px-2.5 py-1 text-(--primary)";
const ARTICLE_META: &str = "flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-(--muted-foreground)";
const ARTICLE_IMAGE: &str = "block w-full rounded-(--radius) bg-(--muted) object-cover";
const ARTICLE_BODY: &str = "rte text-(--foreground)! font-(family-name:--font-body) leading-relaxed [&_a]:underline";
const SHARE_ROOT: &str = "flex flex-wrap items-center gap-2 text-sm text-(--muted-foreground)";
const SHARE_PILL: &str = "inline-flex items-center rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) px-3 py-1 text-sm leading-5 text-(--foreground)! no-underline outline-none hover:border-(--foreground) focus-visible:ring-2 focus-visible:ring-(--ring)";
const SHARE_LINK: &str = "inline-flex size-9 items-center justify-center rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-transparent text-(--foreground) transition-[border-color] hover:border-(--foreground) [&_svg]:size-4";

// ---- page ----

fn page_title(title: &str, center: bool, out: &mut String) {
    if title.is_empty() {
        return;
    }
    let class = format!("{} wrap-anywhere {}", super::layout::heading_type("h1", Some("tight")), if center { "w-full text-center!" } else { "" });
    out.push_str(&format!("<h1 class=\"{}\">{}</h1>", esc(&class), esc(title)));
}

/// `body` as `page?.body` reads truthy.
fn truthy_body(v: &Json) -> bool {
    match v {
        Json::Null | Json::Bool(false) => false,
        Json::String(t) => !t.is_empty(),
        Json::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        _ => true,
    }
}

fn page_text(page: Option<&PageView>, blog: Option<&BlogView>, out: &mut String) {
    if let Some(p) = page.filter(|p| truthy_body(&p.body)) {
        out.push_str(&richtext::block_html(&p.body, PAGE_TEXT));
        return;
    }
    if let Some(b) = blog.filter(|b| !b.intro.is_empty()) {
        out.push_str(&format!("<p class=\"m-0 max-w-[44rem] text-base text-(--muted-foreground)\">{}</p>", esc(&b.intro)));
    }
}

// ---- blog ----

fn blog_tags(b: &BlogView, out: &mut String) {
    if b.tags.is_empty() {
        return;
    }
    let tag = format!("inline-flex min-h-[2.125rem] items-center rounded-(--radius) px-3 py-1.5 text-sm leading-5 no-underline motion-safe:transition-colors {LINE} {RING}");
    out.push_str("<nav aria-label=\"Filter posts by tag\"><ul class=\"m-0! flex list-none flex-wrap gap-2 p-0\">");
    let chips = std::iter::once(None).chain(b.tags.iter().map(Some));
    for t in chips {
        let label = t.map(String::as_str).unwrap_or("All posts");
        let href = match t {
            Some(t) => format!("{}?tag={}", b.path, encode_uri_component(t)),
            None => b.path.clone(),
        };
        let on = t.map(String::as_str) == b.tag.as_deref();
        let state = if on { "border-(--foreground)! bg-(--foreground) text-(--background)!" } else { "text-(--muted-foreground)! hover:border-(--foreground) hover:text-(--foreground)!" };
        out.push_str(&format!(
            "<li><a href=\"{}\"{} class=\"{}\">{}</a></li>",
            esc(&href),
            if on { " aria-current=\"page\"" } else { "" },
            esc(&format!("{tag} {state}")),
            esc(label)
        ));
    }
    out.push_str("</ul></nav>");
}

fn blog_posts(b: &BlogView, out: &mut String) {
    out.push_str("<div data-slot=\"blog-posts\" class=\"flex w-full flex-col gap-8\">");
    if let Some(schema) = &b.schema {
        out.push_str(&ld_script(schema));
    }
    if b.posts.is_empty() {
        let words = match &b.tag {
            Some(t) => format!("No posts tagged {t} yet."),
            None => "No posts here yet.".to_string(),
        };
        out.push_str(&format!("<p class=\"m-0! text-base text-(--muted-foreground)\">{}</p>", esc(&words)));
    } else {
        let card = format!(
            "group/post flex h-full flex-col overflow-hidden text-(--foreground)! no-underline! motion-safe:transition-colors hover:border-[color-mix(in_srgb,var(--foreground)_35%,transparent)] {} {RING}",
            card_class()
        );
        out.push_str("<div class=\"grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-4 min-[61.875rem]:grid-cols-3 min-[75rem]:grid-cols-4\">");
        for (i, post) in b.posts.iter().enumerate() {
            out.push_str(&format!("<article class=\"min-w-0\"><a href=\"{}\" class=\"{}\">", esc(&post.href), esc(&card)));
            out.push_str("<div class=\"block aspect-[16/10] overflow-hidden bg-[color-mix(in_srgb,var(--foreground)_5%,var(--muted))] bg-[radial-gradient(90%_70%_at_50%_18%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)]\">");
            if let Some(url) = &post.image_url {
                let img = picture::Image { url, variants: post.image_variants.as_ref(), thumbhash: None, width: None };
                let o = picture::Opts {
                    alt: post.image_alt.as_deref().unwrap_or(""),
                    class: Some("size-full! object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover/post:scale-[1.03]"),
                    fill: true,
                    eager: i <= 3,
                    high: false,
                    sizes: Some("(min-width: 61.875rem) 34vw, (min-width: 48rem) 50vw, 100vw"),
                };
                out.push_str(&react_picture(&img, &o));
            }
            out.push_str("</div><div class=\"flex flex-col gap-2 px-4 pt-[1.625rem] pb-[1.125rem]\">");
            out.push_str(&format!("<p class=\"m-0! text-xs text-(--muted-foreground)\"><time dateTime=\"{}\">{}</time>", esc(&post.published_at), esc(&post.date_label)));
            if !post.author.is_empty() {
                out.push_str(&esc(&format!(" · {}", post.author)));
            }
            out.push_str("</p>");
            out.push_str(&format!(
                "<h2 class=\"m-0! text-lg! leading-[1.3]! font-bold! tracking-[-0.02em]! normal-case! text-(--foreground) wrap-anywhere\">{}</h2>",
                esc(&post.title)
            ));
            if !post.excerpt.is_empty() {
                out.push_str(&format!("<p class=\"m-0! line-clamp-3 text-sm leading-normal text-(--muted-foreground)\">{}</p>", esc(&post.excerpt)));
            }
            out.push_str("</div></a></article>");
        }
        out.push_str("</div>");
    }
    // `KitBlogPages`: the tag kept in each page's link.
    let query = b.tag.as_ref().map(|t| format!("tag={}&", encode_uri_component(t))).unwrap_or_default();
    let view = super::BrowseView { page: b.page, pages: b.pages, page_href: format!("{}?{query}page={{page}}", b.path), ..Default::default() };
    out.push_str(&super::browse::pages_html(&view, "squares"));
    out.push_str("</div>");
}

// ---- blog post ----

fn back_class() -> String {
    format!("inline-flex w-fit items-center gap-2 rounded-sm text-sm text-(--muted-foreground)! no-underline hover:text-(--foreground)! [&_svg]:rotate-180 {RING}")
}

fn blog_path_of(a: &ArticleView) -> String {
    a.blog_path.clone().unwrap_or_else(|| format!("/blogs/{}", a.blog_handle))
}

fn article_back(a: &ArticleView, out: &mut String) {
    let words = format!("Back to {}", a.blog_title.as_deref().unwrap_or("All posts"));
    out.push_str(&format!("<a href=\"{}\" class=\"{}\">{}{}</a>", esc(&blog_path_of(a)), esc(&back_class()), icon("arrow-right", 14), esc(&words)));
}

fn article_tags(a: &ArticleView, out: &mut String) {
    if a.tags.is_empty() {
        return;
    }
    let blog = blog_path_of(a);
    let tag = format!("inline-flex items-center rounded-full px-3 py-1 leading-5 text-(--foreground)! no-underline hover:border-(--foreground) {LINE} {RING}");
    out.push_str("<p class=\"m-0! flex flex-wrap items-center gap-2 text-sm text-(--muted-foreground)\"><span>Tagged</span>");
    for t in &a.tags {
        out.push_str(&format!("<a href=\"{}\" class=\"{}\">{}</a>", esc(&format!("{blog}?tag={}", encode_uri_component(t))), esc(&tag), esc(t)));
    }
    out.push_str("</p>");
}

fn article_neighbours(a: &ArticleView, out: &mut String) {
    if a.previous.is_none() && a.next.is_none() {
        return;
    }
    let link = format!("flex min-w-0 flex-col gap-1 rounded-sm text-sm leading-5 text-(--foreground)! no-underline hover:underline {RING}");
    const LABEL: &str = "text-xs leading-[1.125rem] text-(--muted-foreground)";
    out.push_str("<nav class=\"grid w-full gap-4 sm:grid-cols-2\" aria-label=\"More posts in this blog\">");
    match &a.previous {
        Some(n) => out.push_str(&format!("<a href=\"{}\" class=\"{}\"><span class=\"{LABEL}\">Older post</span>{}</a>", esc(&n.href), esc(&link), esc(&n.title))),
        None => out.push_str("<span class=\"max-sm:hidden\"></span>"),
    }
    if let Some(n) = &a.next {
        out.push_str(&format!("<a href=\"{}\" class=\"{}\"><span class=\"{LABEL}\">Newer post</span>{}</a>", esc(&n.href), esc(&format!("{link} text-end")), esc(&n.title)));
    }
    out.push_str("</nav>");
}

/// `short`: the first letters of an excerpt (counted in UTF-16 units, as JS does), then `…`.
fn short(text: &str, letters: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    if letters == 0 || units.len() <= letters {
        return text.to_string();
    }
    let head = String::from_utf16_lossy(&units[..letters - 1]);
    format!("{}…", head.trim_end_matches(|c: char| c.is_whitespace() || c == '\u{feff}'))
}

fn series(posts: &[ShownPost], current: Option<&str>, letters: usize, out: &mut String) {
    let card = card_class();
    let item = format!("{card} relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 px-4 py-3 motion-safe:transition-colors hover:border-[color-mix(in_srgb,var(--foreground)_35%,transparent)]");
    let plain = format!("{card} relative px-4 py-3");
    const CURRENT: &str = "bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]!";
    const TITLE: &str = "font-semibold text-(--foreground)! no-underline wrap-anywhere outline-none";
    const COVER: &str = "after:absolute after:inset-0 after:rounded-[calc(var(--radius)*1.5)] after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-(--ring)";
    const STEP: &str = "h-auto! min-h-12 max-w-full min-w-0! shrink! wrap-anywhere py-2.5! text-center whitespace-normal! max-md:w-full";
    let at = posts.iter().position(|p| Some(p.href.as_str()) == current);
    let previous = at.filter(|i| *i > 0).map(|i| &posts[i - 1]);
    let next = at.and_then(|i| posts.get(i + 1));
    out.push_str("<div data-slot=\"series\" class=\"flex w-full flex-col gap-8\"><ol class=\"m-0! grid w-full list-none gap-3 p-0\">");
    for post in posts {
        let here = Some(post.href.as_str()) == current;
        let base = if post.number.is_empty() { &plain } else { &item };
        out.push_str(&format!("<li class=\"{}\">", esc(&format!("{base} {}", if here { CURRENT } else { "" }))));
        if !post.number.is_empty() {
            out.push_str(&format!("<span class=\"font-bold text-(--primary)\">{}</span>", esc(&post.number)));
        }
        out.push_str("<div class=\"min-w-0\">");
        if here {
            out.push_str(&format!("<span class=\"{TITLE}\" aria-current=\"page\">{}</span>", esc(&post.title)));
        } else {
            out.push_str(&format!("<a href=\"{}\" class=\"{}\">{}</a>", esc(&post.href), esc(&format!("{TITLE} {COVER}")), esc(&post.title)));
        }
        if !post.excerpt.is_empty() {
            out.push_str(&format!("<p class=\"m-0! text-sm text-(--muted-foreground)\">{}</p>", esc(&short(&post.excerpt, letters))));
        }
        out.push_str("</div></li>");
    }
    out.push_str("</ol>");
    if previous.is_some() || next.is_some() {
        out.push_str("<nav class=\"flex w-full flex-col gap-4 md:flex-row md:justify-between\" aria-label=\"Posts in this series\">");
        if let Some(p) = previous {
            out.push_str(&format!(
                "<a href=\"{}\" rel=\"prev\" class=\"{}\">{}{}</a>",
                esc(&p.href),
                esc(&format!("{} {} {STEP} [&_svg]:rotate-180", button::BASE, button::QUIET)),
                icon("arrow-right", 14),
                esc(&p.title)
            ));
        }
        if let Some(n) = next {
            out.push_str(&format!(
                "<a href=\"{}\" rel=\"next\" class=\"{}\">{}{}</a>",
                esc(&n.href),
                esc(&format!("{} {} {STEP} md:ms-auto!", button::BASE, button::RAISED)),
                esc(&n.title),
                icon("arrow-right", 14)
            ));
        }
        out.push_str("</nav>");
    }
    out.push_str("</div>");
}

fn article_meta(a: &ArticleView, p: &Props, out: &mut String) {
    let show_date = p.get("showDate") != Some(&Json::Bool(false));
    let show_author = p.get("showAuthor") != Some(&Json::Bool(false));
    let show_time = p.get("showReadingTime") == Some(&Json::Bool(true));
    let tag_look = s(p, "look") == Some("tag");
    let mut parts: Vec<String> = vec![];
    if show_date {
        parts.push(format!("<time dateTime=\"{}\">{}</time>", esc(&a.published_at), esc(&a.date_label)));
    }
    if let Some(author) = a.author.as_deref().filter(|x| show_author && !x.is_empty()) {
        parts.push(format!("<span>{}</span>", esc(&format!("By {author}"))));
    }
    if show_time {
        parts.push(format!("<span>{}</span>", esc(&a.reading_time)));
    }
    let tag = if tag_look { a.tags.first() } else { None };
    if parts.is_empty() && tag.is_none() {
        return;
    }
    out.push_str(&format!("<p class=\"{}\">", esc(&format!("m-0 {ARTICLE_META} {}", if tag_look { "text-xs!" } else { "" }))));
    if let Some(t) = tag {
        out.push_str(&format!("<span class=\"{ARTICLE_TAG}\">{}</span>", esc(t)));
    }
    for (i, part) in parts.iter().enumerate() {
        if i > 0 {
            out.push_str("<span aria-hidden=\"true\">·</span>");
        }
        out.push_str(part);
    }
    out.push_str("</p>");
}

fn article_image(a: &ArticleView, ratio: &str, out: &mut String) {
    let Some(url) = a.image_url.as_deref().filter(|u| !u.is_empty()) else { return };
    let r = match ratio {
        "square" => "aspect-square",
        "natural" => "h-auto",
        _ => "aspect-video",
    };
    let class = format!("{ARTICLE_IMAGE} {r}");
    let img = picture::Image { url, variants: a.image_variants.as_ref(), thumbhash: None, width: None };
    let o = picture::Opts { alt: a.image_alt.as_deref().unwrap_or(""), class: Some(&class), fill: true, eager: true, high: false, sizes: Some("(min-width: 80rem) 80rem, 100vw") };
    out.push_str(&react_picture(&img, &o));
}

fn article_share(a: &ArticleView, label: &str, pills: bool, out: &mut String) {
    let url = encode_uri_component(&a.url);
    let title = encode_uri_component(&a.title);
    out.push_str(&format!("<div class=\"{SHARE_ROOT}\" data-slot=\"article-share\">"));
    if !label.is_empty() {
        out.push_str(&format!("<span>{}</span>", esc(label)));
    }
    if pills {
        let links = [
            ("X", format!("https://x.com/intent/post?url={url}&text={title}")),
            ("Facebook", format!("https://www.facebook.com/sharer/sharer.php?u={url}")),
            ("WhatsApp", format!("https://wa.me/?text={title}%20{url}")),
        ];
        for (name, href) in links {
            out.push_str(&format!(
                "<a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"{SHARE_PILL}\" aria-label=\"Share on {name}\">{name}</a>",
                esc(&href)
            ));
        }
        out.push_str(&format!("<a href=\"{}\" class=\"{SHARE_PILL}\" aria-label=\"Share by email\">Email</a>", esc(&format!("mailto:?subject={title}&body={url}"))));
    } else {
        let links = [
            ("WhatsApp", "whatsapp", format!("https://wa.me/?text={title}%20{url}")),
            ("Facebook", "facebook", format!("https://www.facebook.com/sharer/sharer.php?u={url}")),
            ("X", "twitter", format!("https://x.com/intent/post?url={url}&text={title}")),
        ];
        for (name, glyph, href) in links {
            out.push_str(&format!(
                "<a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"{}\" aria-label=\"Share on {name}\">{}</a>",
                esc(&href),
                esc(SHARE_LINK),
                icon(glyph, 16)
            ));
        }
    }
    out.push_str("</div>");
}

// ---- 404: a number in product pictures ----

const DIGITS: [(char, &str); 10] = [
    ('0', "01110100011001110101110011000101110"),
    ('1', "00100011000010000100001000010001110"),
    ('2', "01110100010000100110010001000011111"),
    ('3', "11110000010000101110000010000111110"),
    ('4', "10010100101001011111000100001000010"),
    ('5', "11111100001111000001000011000101110"),
    ('6', "01110100001000011110100011000101110"),
    ('7', "11111000010001000100010000100001000"),
    ('8', "01110100011000101110100011000101110"),
    ('9', "01110100011000101111000010000101110"),
];

/// `Picture` as React writes it (`srcSet` in camel case); never the blur (no ThumbHash given).
pub fn react_picture(img: &picture::Image, o: &picture::Opts) -> String {
    picture::html(img, o).unwrap_or_default().replace(" srcset=\"", " srcSet=\"")
}

/// `Picture` for a product's first picture: lazy (never a blur), `fill`, with a class.
pub fn media_picture(img: &Media, alt: &str, class: &str, sizes: &str) -> String {
    let variants = img.variants.as_ref().and_then(Json::as_object);
    let i = picture::Image { url: &img.url, variants, thumbhash: None, width: img.width };
    let o = picture::Opts { alt, class: Some(class), fill: true, eager: false, high: false, sizes: Some(sizes) };
    react_picture(&i, &o)
}

fn photo_word(word: &str, products: &[CardProduct], out: &mut String) {
    const ROOT: &str = "flex w-full items-start justify-center gap-[clamp(0.75rem,3vw,2.5rem)]";
    const LETTER: &str = "grid w-[clamp(5rem,26vw,20rem)] grid-cols-5 gap-[clamp(0.125rem,0.3vw,0.25rem)]";
    let pictured: Vec<&CardProduct> = products.iter().filter(|p| p.images.first().is_some_and(|i| !i.url.is_empty())).collect();
    if pictured.is_empty() {
        out.push_str(&format!(
            "<h1 class=\"m-0! text-center text-[clamp(6rem,24vw,16rem)] leading-none font-bold tracking-[-0.04em] text-(--foreground)\">{}</h1>",
            esc(word)
        ));
        return;
    }
    let tile = format!("block aspect-square overflow-hidden rounded-[clamp(0.25rem,0.6vw,0.625rem)] bg-(--muted) outline-none hover:z-[1] hover:border-(--primary) focus-visible:ring-2 focus-visible:ring-(--ring) motion-safe:transition-transform motion-safe:duration-200 motion-safe:hover:scale-110 {LINE}");
    out.push_str(&format!("<div class=\"{ROOT}\"><h1 class=\"sr-only\">{}</h1>", esc(word)));
    let mut at = 0usize;
    for d in word.chars() {
        let Some((_, bits)) = DIGITS.iter().find(|(c, _)| *c == d) else { continue };
        out.push_str(&format!("<div class=\"{LETTER}\">"));
        for bit in bits.chars() {
            if bit != '1' {
                out.push_str("<span aria-hidden=\"true\"></span>");
                continue;
            }
            let n = at;
            at += 1;
            let product = pictured[n % pictured.len()];
            let image = &product.images[0];
            let again = if n >= pictured.len() { " tabindex=\"-1\" aria-hidden=\"true\"" } else { "" };
            out.push_str(&format!(
                "<a href=\"{}\" class=\"{}\" aria-label=\"{}\"{again}>{}</a>",
                esc(&format!("/products/{}", product.handle)),
                esc(&tile),
                esc(&product.title),
                media_picture(image, "", "size-full! object-cover", "4rem")
            ));
        }
        out.push_str("</div>");
    }
    out.push_str("</div>");
}

/// `orderedPosts` with `order: 'number'`: each post's number from its tag, numbered ones first in
/// natural order (`localeCompare(…, { numeric: true })`), then the first `limit`.
pub fn ordered_by_number(mut posts: Vec<ShownPost>, limit: usize) -> Vec<ShownPost> {
    posts.sort_by(|a, b| a.number.is_empty().cmp(&b.number.is_empty()).then_with(|| natural(&a.number, &b.number)));
    posts.truncate(limit);
    posts
}

/// A numeric-aware comparison: runs of digits by value, the rest case-insensitively.
fn natural(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let (mut x, mut y) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (x.peek().copied(), y.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(c), Some(d)) if c.is_ascii_digit() && d.is_ascii_digit() => {
                let mut m = String::new();
                while let Some(c) = x.peek().copied().filter(char::is_ascii_digit) {
                    m.push(c);
                    x.next();
                }
                let mut n = String::new();
                while let Some(d) = y.peek().copied().filter(char::is_ascii_digit) {
                    n.push(d);
                    y.next();
                }
                let (mt, nt) = (m.trim_start_matches('0'), n.trim_start_matches('0'));
                let o = mt.len().cmp(&nt.len()).then_with(|| mt.cmp(nt));
                if o != Ordering::Equal {
                    return o;
                }
            }
            (Some(c), Some(d)) => {
                let o = c.to_lowercase().cmp(d.to_lowercase());
                if o != Ordering::Equal {
                    return o;
                }
                x.next();
                y.next();
            }
        }
    }
}

#[cfg(test)]
#[path = "content_tests.rs"]
mod tests;
