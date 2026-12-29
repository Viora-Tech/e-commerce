//! Exact-HTML tests of the content page blocks against React's server render
//! (`testdata/content_cases.json`, from `tools/page_parity/gen_blocks_content.tsx`: the real
//! "Waimers native v2" article, notes, blog, page and 404 sections plus single blocks, each with
//! the views the route hands them).
use super::{ArticleView, BlogView, Content, Near, PageView, ShownPost};
use super::super::{draw, CardProduct, Cx, Media, Page};
use crate::pages::render::own::blog::Card;
use serde_json::Value as Json;
use std::cell::RefCell;

fn st(v: &Json, k: &str) -> String {
    v.get(k).and_then(Json::as_str).unwrap_or("").to_string()
}

fn opt(v: &Json, k: &str) -> Option<String> {
    v.get(k).and_then(Json::as_str).map(str::to_string)
}

fn near(v: Option<&Json>) -> Option<Near> {
    v.filter(|n| n.is_object()).map(|n| Near { href: st(n, "href"), title: st(n, "title") })
}

fn content_of(meta: &Json) -> Content {
    let mut c = Content::default();
    if let Some(p) = meta.get("page") {
        c.page = Some(PageView { title: st(p, "title"), body: p.get("body").cloned().unwrap_or(Json::Null) });
    }
    if let Some(b) = meta.get("blog") {
        c.blog = Some(BlogView {
            title: st(b, "title"),
            intro: st(b, "intro"),
            path: st(b, "path"),
            posts: b["posts"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| Card {
                    href: st(p, "href"),
                    title: st(p, "title"),
                    excerpt: st(p, "excerpt"),
                    author: st(p, "author"),
                    published_at: st(p, "publishedAt"),
                    date_label: st(p, "dateLabel"),
                    image_url: opt(p, "imageUrl"),
                    image_variants: p.get("imageVariants").and_then(Json::as_object).cloned(),
                    image_alt: opt(p, "imageAlt"),
                })
                .collect(),
            tags: b["tags"].as_array().unwrap().iter().map(|t| t.as_str().unwrap().to_string()).collect(),
            tag: opt(b, "tag"),
            page: b["page"].as_i64().unwrap(),
            pages: b["pages"].as_i64().unwrap(),
            schema: opt(b, "schema"),
        });
    }
    if let Some(a) = meta.get("article") {
        c.article = Some(ArticleView {
            title: st(a, "title"),
            author: opt(a, "author"),
            blog_handle: st(a, "blogHandle"),
            path: st(a, "path"),
            url: st(a, "url"),
            published_at: st(a, "publishedAt"),
            date_label: st(a, "dateLabel"),
            reading_time: st(a, "readingTime"),
            image_url: opt(a, "imageUrl"),
            image_variants: a.get("imageVariants").and_then(Json::as_object).cloned(),
            image_alt: opt(a, "imageAlt"),
            body: a.get("body").cloned().unwrap_or(Json::Null),
            schema: opt(a, "schema"),
            blog_title: opt(a, "blogTitle"),
            blog_path: opt(a, "blogPath"),
            tags: a["tags"].as_array().unwrap().iter().map(|t| t.as_str().unwrap().to_string()).collect(),
            previous: near(a.get("previous")),
            next: near(a.get("next")),
        });
    }
    for (id, list) in meta.get("series").and_then(Json::as_object).into_iter().flatten() {
        let posts = list
            .as_array()
            .unwrap()
            .iter()
            .map(|p| ShownPost { href: st(p, "href"), title: st(p, "title"), excerpt: st(p, "excerpt"), blog_title: st(p, "blogTitle"), date_label: st(p, "dateLabel"), number: st(p, "number") })
            .collect();
        c.series.insert(id.clone(), posts);
    }
    for (id, list) in meta.get("photoWord").and_then(Json::as_object).into_iter().flatten() {
        let products = list
            .as_array()
            .unwrap()
            .iter()
            .map(|p| CardProduct {
                handle: st(p, "handle"),
                title: st(p, "title"),
                images: p["images"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|i| Media { url: st(i, "url"), alt: opt(i, "alt"), variants: i.get("variants").cloned(), thumbhash: None, width: i.get("width").and_then(Json::as_f64) })
                    .collect(),
                ..Default::default()
            })
            .collect();
        c.photo_word.insert(id.clone(), products);
    }
    c
}

#[test]
fn content_blocks_match_react() {
    let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/content_cases.json")).unwrap();
    let mut failed = vec![];
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let content = content_of(&case["meta"]);
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: Some(&content) };
        let mut out = String::new();
        draw(&case["item"], Cx { page: &page, card: None }, &mut out);
        // React hoists a preload for each eager plain `<img>` into the head; the page's blocks
        // are compared without them (see the handoff note).
        let raw = case["html"].as_str().unwrap();
        let want = regex::Regex::new(r#"^(<link rel="preload" as="image"[^>]*/>)+"#).unwrap().replace(raw, "").into_owned();
        let want = want.as_str();
        let skips = page.skips.borrow().clone();
        if out != want || !skips.is_empty() {
            let at = out.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(out.len().min(want.len()));
            let lo = at.saturating_sub(120);
            failed.push(format!(
                "{name} skips={skips:?} at {at}\n  rust:  {}\n  react: {}",
                out.get(lo..(at + 200).min(out.len())).unwrap_or(""),
                want.get(lo..(at + 200).min(want.len())).unwrap_or("")
            ));
        }
    }
    assert!(failed.is_empty(), "{} of {} cases differ:\n{}", failed.len(), cases.len(), failed.join("\n"));
}

#[test]
fn series_orders_by_number() {
    let p = |n: &str| ShownPost { number: n.into(), ..Default::default() };
    let got: Vec<String> = super::ordered_by_number(vec![p(""), p("10"), p("2"), p("01")], 12).into_iter().map(|x| x.number).collect();
    assert_eq!(got, vec!["01", "2", "10", ""]);
}
