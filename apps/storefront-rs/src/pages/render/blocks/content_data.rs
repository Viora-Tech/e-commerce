//! The data of the content page blocks (`content.rs`): the route's views made from the loaders
//! the imported-theme path already has (`own::blog`, `own::article`, the page row), and what the
//! blocks' `resolveData` loads (`KitSeries`' posts, `KitPhotoWord`'s products).
use super::content::{ArticleView, BlogView, Content, Near, PageView, ShownPost};
use crate::pages::data::db::{sold_in_catalog, Tx};
use crate::pages::render::own::blog::{article_excerpt, format_article_date, Blog};
use crate::pages::render::own::article::Article;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::Value as Json;

/// As many posts as a series lists, and squares the 404 number fills.
const MOST_POSTS: i64 = 12;
const MOST_PRODUCTS: i64 = 46;

/// `pageView: { title, body }` from the page row (`body::text` of the jsonb column).
pub fn page_view(title: &str, body_text: &str) -> PageView {
    let body = if body_text.is_empty() { Json::Null } else { serde_json::from_str(body_text).unwrap_or(Json::String(body_text.to_string())) };
    PageView { title: title.to_string(), body }
}

/// `blogView` from the blog page's load; `schema` is its JSON-LD.
pub fn blog_view(b: &Blog, schema: Option<String>) -> BlogView {
    BlogView {
        title: b.title.clone(),
        intro: b.intro.clone().unwrap_or_default(),
        path: b.path.clone(),
        posts: b.cards.clone(),
        tags: b.tags.clone(),
        tag: b.tag.clone(),
        page: b.page,
        pages: b.pages,
        schema,
    }
}

/// `articleView` from the blog post's load; `schema` is its JSON-LD.
pub fn article_view(a: &Article, schema: Option<String>) -> ArticleView {
    let blog_handle = a.blog_path.strip_prefix("/blogs/").unwrap_or(&a.blog_path).to_string();
    let path = a.url.find("/blogs/").map(|i| a.url[i..].to_string()).unwrap_or_default();
    let near = |n: &crate::pages::render::own::article::Neighbour| Near { href: format!("{}/{}", a.blog_path, n.handle), title: n.title.clone() };
    ArticleView {
        title: a.title.clone(),
        author: Some(a.author.clone()).filter(|x| !x.is_empty()),
        blog_handle,
        path,
        url: a.url.clone(),
        published_at: a.published_at.clone(),
        date_label: a.date_label.clone(),
        reading_time: a.reading_time.clone(),
        image_url: a.image_url.clone(),
        image_variants: a.image_variants.clone(),
        image_alt: a.image_alt.clone(),
        body: a.body.clone(),
        schema,
        blog_title: Some(a.blog_title.clone()),
        blog_path: Some(a.blog_path.clone()),
        tags: a.tags.clone(),
        previous: a.previous.as_ref().map(near),
        next: a.next.as_ref().map(near),
    }
}

/// Every block of these trees (slots included) that is not hidden, depth first.
fn walk<'a>(item: &'a Json, out: &mut Vec<&'a Json>) {
    if super::hidden(item) {
        return;
    }
    if item.get("type").and_then(Json::as_str).is_some() {
        out.push(item);
    }
    if let Some(props) = item.get("props").and_then(Json::as_object) {
        for v in props.values() {
            if let Some(list) = v.as_array() {
                for child in list.iter().filter(|c| c.get("type").is_some() && c.get("props").is_some()) {
                    walk(child, out);
                }
            }
        }
    }
}

fn prop<'a>(item: &'a Json, k: &str) -> &'a str {
    item.pointer(&format!("/props/{k}")).and_then(Json::as_str).map(str::trim).unwrap_or("")
}

/// The data the template's `KitSeries` and `KitPhotoWord` blocks load (`resolveData`).
pub async fn resolve(tx: &Tx<'_>, content: &mut Content, groups: &[&[Json]]) -> Result<(), AnyErr> {
    let mut blocks = vec![];
    for g in groups {
        for item in g.iter() {
            walk(item, &mut blocks);
        }
    }
    for b in blocks {
        let id = prop(b, "id").to_string();
        match b.get("type").and_then(Json::as_str) {
            Some("KitSeries") => {
                let tag = prop(b, "tag");
                let posts = if tag.is_empty() { vec![] } else { series_posts(tx, content.article.as_ref().map(|a| a.blog_handle.as_str()), tag, prop(b, "numberTag")).await? };
                content.series.insert(id, posts);
            }
            Some("KitPhotoWord") if prop(b, "collection").is_empty() => {
                content.photo_word.insert(id, first_products(tx, MOST_PRODUCTS).await?);
            }
            _ => {}
        }
    }
    Ok(())
}

/// `recentVisibleArticles({ blogHandle, tag, limit: 12 })` as cards, then `orderedPosts` by number.
async fn series_posts(tx: &Tx<'_>, blog: Option<&str>, tag: &str, number_tag: &str) -> Result<Vec<ShownPost>, AnyErr> {
    let rows = tx
        .query(
            "select a.handle, a.title, a.excerpt, a.body, a.published_at, a.tags, b.handle, b.title, s.timezone \
             from article a join blog b on b.id = a.blog_id join store s on s.id = a.store_id \
             where a.status <> 'draft' and a.published_at is not null and a.published_at <= now() \
             and ($1::text is null or b.handle = $1) and $2 = any(a.tags) \
             order by a.published_at desc, a.id desc limit $3",
            &[&blog, &tag, &MOST_POSTS],
        )
        .await?;
    let posts: Vec<ShownPost> = rows
        .iter()
        .map(|r| {
            let tags: Vec<String> = r.get::<_, Option<Vec<String>>>(5).unwrap_or_default();
            let at: Option<DateTime<Utc>> = r.get(4);
            let zone: String = r.get::<_, Option<String>>(8).unwrap_or_default();
            let number = if number_tag.is_empty() { String::new() } else { tags.iter().find(|t| t.starts_with(number_tag)).map(|t| t[number_tag.len()..].to_string()).unwrap_or_default() };
            ShownPost {
                href: format!("/blogs/{}/{}", r.get::<_, String>(6), r.get::<_, String>(0)),
                title: r.get(1),
                excerpt: article_excerpt(r.get::<_, Option<String>>(2).as_deref(), &r.get::<_, Option<Json>>(3).unwrap_or(Json::Null)),
                blog_title: r.get(7),
                date_label: format_article_date(at.unwrap_or(DateTime::<Utc>::UNIX_EPOCH), &zone),
                number,
            }
        })
        .collect();
    Ok(super::content::ordered_by_number(posts, MOST_POSTS as usize))
}

/// `listCardProducts(tx, 46)`: the first active products by title, with their pictures.
pub(super) async fn first_products(tx: &Tx<'_>, limit: i64) -> Result<Vec<super::CardProduct>, AnyErr> {
    let sql = format!("select p.handle from product p where p.status = 'active' and {} order by p.title asc limit $1", sold_in_catalog("p.id"));
    let handles: Vec<String> = tx.query(&sql, &[&limit]).await?.iter().map(|r| r.get(0)).collect();
    super::card_data::load(tx, &handles, super::card_data::COLLECTION_PICTURES).await
}
