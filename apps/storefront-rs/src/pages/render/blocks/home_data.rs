//! What the home page's kit blocks load for themselves (`resolveData`, run by `resolveAllData`
//! before the page draws), put in their props by block id (`Content::inject`):
//!
//! - Tile and Brand tile: a collection's picture (`collectionPicture`: its own image, else the
//!   first of its first 8 products that has one) and a brand's name (`listCollections`).
//! - Posts: the newest visible posts (`recentVisibleArticles`), in order (`orderedPosts`).
//! - Stock count: the collection page's in-stock (or all) number (`collectionProductCount`).
//! - Product: whether its product is found (`resolved: null` when not); a found one's detail
//!   (`loadProductDetail`) is loaded by `resolve_products`, with the product page's own load
//!   (`main_product::load::load_chosen`), into `Content::chosen`.
use super::content::{ordered_by_number, Content, ShownPost};
use super::product_below_data::collection_cards_up_to;
use crate::pages::data::db::Tx;
use crate::pages::data::listing;
use crate::pages::render::main_product::html::js_trim;
use crate::pages::render::own::blog::{article_excerpt, format_article_date};
use crate::pages::render::own::collection as own;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value as Json};
use std::collections::HashMap;

/// `LOOK`: how many of a collection's products are looked through for one with a picture.
const LOOK: i64 = 8;
/// `MOST`: as many posts as the store hands out at once.
const MOST: i64 = 12;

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

/// A trimmed text prop (`typeof v === 'string' ? v.trim() : ''`).
fn word<'a>(item: &'a Json, k: &str) -> &'a str {
    item.pointer(&format!("/props/{k}")).and_then(Json::as_str).map(js_trim).unwrap_or("")
}

/// `listCollections`: each active collection's title and own picture, by handle.
async fn collections(tx: &Tx<'_>) -> Result<HashMap<String, (String, Option<String>)>, AnyErr> {
    let rows = tx
        .query(
            "select c.handle, c.title, m.url from collection c left join media m on m.id = c.image_media_id where c.status = 'active' order by c.title",
            &[],
        )
        .await?;
    let mut out = HashMap::new();
    for r in rows {
        // `all.filter(...)` then `find`: the first by title wins.
        out.entry(r.get::<_, String>(0)).or_insert((r.get::<_, String>(1), r.get::<_, Option<String>>(2)));
    }
    Ok(out)
}

/// `collectionPicture(handle)`: `{ url, alt }` of the collection's own picture, else the first of
/// its products that has one, else null. Err when the products cannot be read here.
async fn collection_picture(tx: &Tx<'_>, handle: &str, all: &HashMap<String, (String, Option<String>)>) -> Result<Result<Json, &'static str>, AnyErr> {
    if let Some(url) = all.get(handle).and_then(|c| c.1.clone()).filter(|u| !u.is_empty()) {
        return Ok(Ok(json!({ "url": url, "alt": null })));
    }
    let cards = match collection_cards_up_to(tx, handle, LOOK).await? {
        Ok(c) => c,
        Err(_) => return Ok(Err("blocks:KitTile:collection")),
    };
    let picture = cards.iter().find_map(|c| c.images.first());
    Ok(Ok(match picture {
        Some(m) => json!({ "url": m.url, "alt": m.alt, "variants": m.variants.clone().unwrap_or(Json::Null) }),
        None => Json::Null,
    }))
}

/// `collectionProductCount(tx, handle, counts)`: zero for a collection that is not there.
async fn product_count(tx: &Tx<'_>, handle: &str, all: bool) -> Result<i64, AnyErr> {
    if handle.is_empty() {
        return Ok(0);
    }
    let mut tries: Vec<String> = vec![];
    for t in [handle.to_string(), handle.to_lowercase(), own::slugify(handle)] {
        if !t.is_empty() && !tries.contains(&t) {
            tries.push(t);
        }
    }
    let rows = tx.query("select c.id::text, c.handle from collection c where c.handle = any($1) and c.status = 'active' limit 10", &[&tries]).await?;
    let best = rows.iter().filter_map(|r| tries.iter().position(|t| *t == r.get::<_, String>(1)).map(|i| (i, r.get::<_, String>(0)))).min_by_key(|(i, _)| *i).map(|(_, id)| id);
    let id = match best {
        Some(id) => Some(id),
        None if handle == "all" => None,
        None => return Ok(0),
    };
    let data = listing::browse_with(tx, id.as_deref(), &vec![], 1, None, Some(("title-ascending", 1))).await?;
    Ok(if all { data.facets.in_stock + data.facets.out_of_stock } else { data.facets.in_stock })
}

/// `recentVisibleArticles({ blogHandle, tag, limit })` as cards, numbered by `numberTag`.
async fn recent_posts(tx: &Tx<'_>, blog: &str, tag: &str, number_tag: &str, limit: i64) -> Result<Vec<ShownPost>, AnyErr> {
    let blog = (!blog.is_empty()).then_some(blog);
    let tag = (!tag.is_empty()).then_some(tag);
    let rows = tx
        .query(
            "select a.handle, a.title, a.excerpt, a.body, a.published_at, a.tags, b.handle, b.title, s.timezone \
             from article a join blog b on b.id = a.blog_id join store s on s.id = a.store_id \
             where a.status <> 'draft' and a.published_at is not null and a.published_at <= now() \
             and ($1::text is null or b.handle = $1) and ($2::text is null or $2 = any(a.tags)) \
             order by a.published_at desc, a.id desc limit $3",
            &[&blog, &tag, &limit],
        )
        .await?;
    Ok(rows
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
        .collect())
}

/// A post as the Post text blocks read it (`ShownPost`).
pub fn post_json(p: &ShownPost) -> Json {
    json!({ "href": p.href, "title": p.title, "excerpt": p.excerpt, "blogTitle": p.blog_title, "dateLabel": p.date_label, "number": p.number })
}

/// `Math.max(1, Math.min(MOST, Math.round(Number(limit)) || 4))`.
fn posts_limit(v: Option<&Json>) -> i64 {
    let n = match v {
        Some(Json::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Json::String(t)) if js_trim(t).is_empty() => 0.0,
        Some(Json::String(t)) => js_trim(t).parse::<f64>().unwrap_or(f64::NAN),
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Null) => 0.0,
        _ => f64::NAN,
    };
    let r = (n + 0.5).floor();
    let r = if r.is_nan() || r == 0.0 { 4.0 } else { r };
    r.min(MOST as f64).max(1.0) as i64
}

/// Fills `content.inject` for the kit blocks in these trees. Err names a block whose data this
/// port does not load.
pub async fn resolve(tx: &Tx<'_>, content: &mut Content, groups: &[&[Json]]) -> Result<Result<(), &'static str>, AnyErr> {
    let mut blocks = vec![];
    for g in groups {
        for item in g.iter() {
            walk(item, &mut blocks);
        }
    }
    if let Err(why) = super::kit_products_data::orbits(tx, &blocks, &mut content.inject).await? {
        return Ok(Err(why));
    }
    let mut known: Option<HashMap<String, (String, Option<String>)>> = None;
    let mut reviews: Option<super::kit_reviews_data::Store> = None;
    let mut cards_list: Option<Vec<Json>> = None;
    for b in blocks {
        let Some(id) = b.pointer("/props/id").and_then(Json::as_str) else { continue };
        let kind = b.get("type").and_then(Json::as_str).unwrap_or("");
        let mut add = Map::new();
        match kind {
            "KitTile" => {
                let handle = word(b, "collection");
                let own_url = b.pointer("/props/image/url").and_then(Json::as_str).unwrap_or("");
                if !handle.is_empty() && own_url.is_empty() {
                    if known.is_none() {
                        known = Some(collections(tx).await?);
                    }
                    match collection_picture(tx, handle, known.as_ref().unwrap()).await? {
                        Ok(p) => add.insert("resolved".into(), p),
                        Err(why) => return Ok(Err(why)),
                    };
                }
            }
            "KitBrandTile" => {
                let handle = word(b, "collection");
                if handle.is_empty() {
                    add.insert("resolved".into(), Json::Null);
                } else {
                    if known.is_none() {
                        known = Some(collections(tx).await?);
                    }
                    let all = known.as_ref().unwrap();
                    let picture = match collection_picture(tx, handle, all).await? {
                        Ok(p) => p,
                        Err(_) => return Ok(Err("blocks:KitBrandTile:collection")),
                    };
                    let title = all.get(handle).map(|c| c.0.clone()).unwrap_or_default();
                    add.insert("resolved".into(), json!({ "title": title, "picture": picture }));
                }
            }
            "KitPosts" => {
                let limit = posts_limit(b.pointer("/props/limit"));
                let by_number = b.pointer("/props/order").and_then(Json::as_str) == Some("number");
                let posts = recent_posts(tx, word(b, "blog"), word(b, "tag"), word(b, "numberTag"), if by_number { MOST } else { limit }).await?;
                let shown = if by_number {
                    ordered_by_number(posts, limit as usize)
                } else {
                    posts.into_iter().take(limit as usize).collect()
                };
                add.insert("resolved".into(), Json::Array(shown.iter().map(post_json).collect()));
            }
            "KitStockCount" => {
                // `String(props.collection ?? '').trim()`; the saved default is `all`.
                let handle = match b.pointer("/props/collection") {
                    None => "all".to_string(),
                    Some(Json::Null) => String::new(),
                    Some(Json::String(t)) => js_trim(t).to_string(),
                    Some(v) => js_trim(&v.to_string()).to_string(),
                };
                let all = b.pointer("/props/counts").and_then(Json::as_str) == Some("all");
                add.insert("total".into(), json!(product_count(tx, &handle, all).await?));
            }
            // `loadProductDetail`: here only whether there is one (`resolve_products` loads it).
            "KitProduct" => {
                let handle = word(b, "productHandle");
                let found = if handle.is_empty() {
                    false
                } else {
                    !tx.query("select 1 from product where handle = $1 and status = 'active' limit 1", &[&handle]).await?.is_empty()
                };
                add.insert("resolved".into(), if found { json!({ "handle": handle }) } else { Json::Null });
            }
            // `gridProducts` for a collection: its products (the store's first ones without one).
            "BlocksProductGrid" if matches!(b.pointer("/props/source"), None | Some(Json::String(_))) && b.pointer("/props/source").and_then(Json::as_str).is_none_or(|s| s == "collection") => {
                let wanted = super::card_data::pictures_wanted(b.pointer("/props/content").unwrap_or(&Json::Null));
                if wanted > 2 {
                    return Ok(Err("blocks:BlocksProductGrid:pictures"));
                }
                let limit = super::product_below_parts::clamp_limit(b.pointer("/props/limit"));
                let handle = word(b, "collectionHandle");
                let cards = if handle.is_empty() {
                    super::content_data::first_products(tx, limit).await?
                } else {
                    match super::kit_products_data::collection_cards(tx, handle, limit).await? {
                        Ok(c) => c,
                        Err(why) => return Ok(Err(why)),
                    }
                };
                content.grids.insert(id.to_string(), cards);
                continue;
            }
            // `gridProducts` for related, recommended or closest on a page with no product: the
            // store's products (`load(undefined, limit + 1)`), the first `limit`.
            "BlocksProductGrid" if !content.product_page && matches!(b.pointer("/props/source").and_then(Json::as_str), Some("related" | "recommended" | "closest")) => {
                if super::card_data::pictures_wanted(b.pointer("/props/content").unwrap_or(&Json::Null)) > 2 {
                    return Ok(Err("blocks:BlocksProductGrid:pictures"));
                }
                let limit = super::product_below_parts::clamp_limit(b.pointer("/props/limit"));
                let mut cards = super::content_data::first_products(tx, (limit + 1).min(24)).await?;
                cards.truncate(limit as usize);
                content.grids.insert(id.to_string(), cards);
                continue;
            }
            // `gridProducts` for recently viewed (off a product page) and picked products: by
            // handle, in the order given (`listCardProducts(..., handles)`).
            "BlocksProductGrid" if matches!(b.pointer("/props/source").and_then(Json::as_str), Some("picked")) || (!content.product_page && b.pointer("/props/source").and_then(Json::as_str) == Some("recent")) => {
                let want = super::card_data::pictures_wanted(b.pointer("/props/content").unwrap_or(&Json::Null));
                let limit = super::product_below_parts::clamp_limit(b.pointer("/props/limit")) as usize;
                let picked = b.pointer("/props/source").and_then(Json::as_str) == Some("picked");
                let handles: Vec<String> = if picked {
                    let list = b.pointer("/props/products").and_then(Json::as_str).unwrap_or("");
                    list.split(',').map(|h| js_trim(h).to_string()).filter(|h| !h.is_empty()).take(limit).collect()
                } else {
                    // `loadRecentlyViewed(limit + 1)` (two pictures each, whatever the card asks):
                    // the first `limit`.
                    content.recent.iter().take(limit + 1).cloned().collect()
                };
                // A picked card loads one product each (`loadProduct(handle, pictures)`).
                let found = super::card_data::load(tx, &handles, if picked && want > 2 { want } else { 2 }).await?;
                let mut cards: Vec<_> = handles.iter().filter_map(|h| found.iter().find(|c| &c.handle == h).cloned()).collect();
                cards.truncate(limit);
                content.grids.insert(id.to_string(), cards);
                continue;
            }
            // `BlocksCollectionCard`: the chosen collection, else the store's Nth (`fallback`).
            "BlocksCollectionCard" => {
                let handle = match b.pointer("/props/collectionHandle") {
                    Some(Json::String(t)) => js_trim(t).to_string(),
                    _ => String::new(),
                };
                let nth = match b.pointer("/props/fallback") {
                    Some(Json::Number(n)) => n.as_f64().map(|f| (f + 0.5).floor()).unwrap_or(0.0),
                    _ => 0.0,
                };
                if handle.is_empty() && nth <= 0.0 {
                    continue;
                }
                if cards_list.is_none() {
                    cards_list = Some(collection_list(tx).await?);
                }
                let list = cards_list.as_ref().unwrap();
                let found = if !handle.is_empty() { list.iter().find(|c| c["handle"] == handle.as_str()) } else { list.get(nth as usize - 1) };
                add.insert("resolved".into(), found.cloned().unwrap_or(Json::Null));
            }
            // `BlocksPostGrid`: the open post's blog without the post, every blog's newest elsewhere.
            "BlocksPostGrid" => {
                let limit = post_grid_limit(b.pointer("/props/limit"));
                let open = content.article.as_ref();
                let posts = card_articles(tx, open.map(|a| a.blog_handle.as_str()), limit + 1).await?;
                let shown: Vec<Json> = posts.into_iter().filter(|p| open.is_none_or(|a| p["href"].as_str() != Some(a.path.as_str()))).take(limit as usize).collect();
                add.insert("resolved".into(), Json::Array(shown));
            }
            // A Product card with a product of its own (`loadProduct`; none found draws nothing).
            "BlocksProductCard" if !word(b, "productHandle").is_empty() => {
                if super::card_data::pictures_wanted(b.pointer("/props/content").unwrap_or(&Json::Null)) > 2 {
                    return Ok(Err("blocks:BlocksProductCard:pictures"));
                }
                let found = super::kit_products_data::one_product(tx, word(b, "productHandle")).await?;
                content.grids.insert(id.to_string(), found.into_iter().collect());
            }
            "KitRating" | "KitReviewCards" | "KitReviewers" | "KitReviewPhotos" => {
                if reviews.is_none() {
                    reviews = Some(super::kit_reviews_data::store(tx).await?);
                }
                match super::kit_reviews_data::resolve_block(tx, kind, b, reviews.as_ref().unwrap()).await? {
                    Some(a) => add = a,
                    None => continue,
                }
            }
            _ => continue,
        }
        if !add.is_empty() {
            content.inject.insert(id.to_string(), add);
        }
    }
    Ok(Ok(()))
}

/// `parseRecentlyViewed`: the cookie's handles (URI-decoded), malformed ones dropped, at most 12.
pub(crate) fn recently_viewed(value: Option<&str>) -> Vec<String> {
    let Some(v) = value.filter(|v| !v.is_empty()) else { return vec![] };
    let Ok(text) = percent_encoding::percent_decode_str(v).decode_utf8() else { return vec![] };
    let ok = |h: &&str| !h.is_empty() && h.len() <= 120 && h.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    text.split(',').filter(ok).take(12).map(str::to_string).collect()
}

/// `listCollections` as `CardCollection`s: every active collection by title, with its picture and
/// how many products it holds.
async fn collection_list(tx: &Tx<'_>) -> Result<Vec<Json>, AnyErr> {
    let rows = tx
        .query(
            "select c.handle, c.title, m.url, m.variants, (select count(*) from collection_product cp where cp.collection_id = c.id) \
             from collection c left join media m on m.id = c.image_media_id where c.status = 'active' order by c.title asc",
            &[],
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let mut o = Map::new();
            o.insert("handle".into(), json!(r.get::<_, String>(0)));
            o.insert("title".into(), json!(r.get::<_, String>(1)));
            o.insert("imageUrl".into(), json!(r.get::<_, Option<String>>(2)));
            if let Some(v) = r.get::<_, Option<Json>>(3).filter(|v| !v.is_null()) {
                o.insert("imageVariants".into(), v);
            }
            o.insert("productCount".into(), json!(r.get::<_, i64>(4)));
            Json::Object(o)
        })
        .collect())
}

/// `Math.max(1, Math.min(12, Math.round(Number(value)) || 3))`.
fn post_grid_limit(v: Option<&Json>) -> i64 {
    let x = super::kit_section::js_number(v);
    let r = (x + 0.5).floor();
    let r = if r.is_nan() || r == 0.0 { 3.0 } else { r };
    r.clamp(1.0, MOST as f64) as i64
}

/// `recentVisibleArticles({ blogHandle, limit })` as `CardArticle`s (`toCardArticle`).
async fn card_articles(tx: &Tx<'_>, blog: Option<&str>, limit: i64) -> Result<Vec<Json>, AnyErr> {
    let rows = tx
        .query(
            "select a.id::text, a.handle, a.title, a.author, a.excerpt, a.body, a.published_at, m.url, m.variants, a.image_alt, b.handle, b.title, s.timezone, a.tags \
             from article a join blog b on b.id = a.blog_id join store s on s.id = a.store_id left join media m on m.id = a.image_media_id \
             where a.status <> 'draft' and a.published_at is not null and a.published_at <= now() \
             and ($1::text is null or b.handle = $1) \
             order by a.published_at desc, a.id desc limit $2",
            &[&blog, &limit],
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let at: DateTime<Utc> = r.get::<_, Option<DateTime<Utc>>>(6).unwrap_or(DateTime::<Utc>::UNIX_EPOCH);
            let zone: String = r.get::<_, Option<String>>(12).unwrap_or_default();
            let mut o = Map::new();
            o.insert("id".into(), json!(r.get::<_, String>(0)));
            o.insert("href".into(), json!(format!("/blogs/{}/{}", r.get::<_, String>(10), r.get::<_, String>(1))));
            o.insert("title".into(), json!(r.get::<_, String>(2)));
            o.insert("excerpt".into(), json!(article_excerpt(r.get::<_, Option<String>>(4).as_deref(), &r.get::<_, Option<Json>>(5).unwrap_or(Json::Null))));
            o.insert("author".into(), json!(r.get::<_, Option<String>>(3).unwrap_or_default()));
            o.insert("publishedAt".into(), json!(at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()));
            o.insert("dateLabel".into(), json!(format_article_date(at, &zone)));
            o.insert("imageUrl".into(), json!(r.get::<_, Option<String>>(7)));
            if let Some(v) = r.get::<_, Option<Json>>(8).filter(|v| !v.is_null()) {
                o.insert("imageVariants".into(), v);
            }
            o.insert("imageAlt".into(), json!(r.get::<_, Option<String>>(9)));
            o.insert("blogTitle".into(), json!(r.get::<_, String>(11)));
            if let Some(t) = r.get::<_, Option<Vec<String>>>(13) {
                o.insert("tags".into(), json!(t));
            }
            Json::Object(o)
        })
        .collect())
}

/// What a kit Product's product load needs of the request (`resolve_products`).
pub struct ChosenCx<'a> {
    pub store: uuid::Uuid,
    pub pricing: Option<&'a crate::pages::data::pricing::MarketPricing>,
    pub country: Option<&'a str>,
    /// The store's installed apps.
    pub apps: &'a [String],
    pub theme_id: uuid::Uuid,
    pub theme_settings: &'a Json,
}

/// `loadProductDetail` for each found kit Product (after `resolve`): its product as its own page
/// reads it, by block id. A load this port is unsure of hands the page back
/// (`blocks:KitProduct:<why>`).
pub async fn resolve_products(tx: &Tx<'_>, content: &mut Content, groups: &[&[Json]], c: ChosenCx<'_>) -> Result<Result<(), &'static str>, AnyErr> {
    content.notify_app = c.apps.iter().any(|a| a == "back-in-stock");
    let mut blocks = vec![];
    for g in groups {
        for item in g.iter() {
            walk(item, &mut blocks);
        }
    }
    for b in blocks {
        if b.get("type").and_then(Json::as_str) != Some("KitProduct") {
            continue;
        }
        let Some(id) = b.pointer("/props/id").and_then(Json::as_str) else { continue };
        if content.chosen.contains_key(id) || content.inject.get(id).and_then(|p| p.get("resolved")).is_none_or(Json::is_null) {
            continue;
        }
        let handle = word(b, "productHandle").to_string();
        match crate::pages::render::main_product::load::load_chosen(tx, c.store, &handle, c.pricing, c.country, c.theme_id, c.theme_settings).await? {
            Ok(l) => {
                content.chosen.insert(id.to_string(), l);
            }
            Err("not-found") => {
                content.inject.entry(id.to_string()).or_default().insert("resolved".into(), Json::Null);
            }
            Err(why) => return Ok(Err(super::intern(format!("blocks:KitProduct:{why}")))),
        }
    }
    Ok(Ok(()))
}

/// `collectVideoUrls`' `VIDEO_URL`: a string that names an MP4/MOV/M4V/WebM file.
fn is_video_url(v: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"(?i)^https?://[^\s]+\.(mp4|mov|m4v|webm)(\?|#|$)").unwrap()).is_match(v)
}

fn video_urls(v: &Json, found: &mut Vec<String>) {
    if found.len() >= 200 {
        return;
    }
    match v {
        Json::String(t) if is_video_url(t) && !found.contains(t) => found.push(t.clone()),
        Json::Array(a) => a.iter().for_each(|i| video_urls(i, found)),
        Json::Object(o) => o.values().for_each(|i| video_urls(i, found)),
        _ => {}
    }
}

fn empty_poster(v: &Json) -> bool {
    match v {
        Json::Array(a) => a.iter().any(empty_poster),
        Json::Object(o) => o.get("poster").is_some_and(|p| p.as_str() == Some("")) || o.values().any(empty_poster),
        _ => false,
    }
}

fn swap_videos(v: &mut Json, copies: &HashMap<String, String>) {
    match v {
        Json::String(t) => {
            if let Some(c) = copies.get(t.as_str()) {
                *t = c.clone();
            }
        }
        Json::Array(a) => a.iter_mut().for_each(|i| swap_videos(i, copies)),
        Json::Object(o) => o.values_mut().for_each(|i| swap_videos(i, copies)),
        _ => {}
    }
}

/// `attachImageMedia`'s video steps on a Blocks template: every video playing its smaller copy
/// once the worker has made it (`withSmallVideos`). Err when a video waits for its poster from
/// Files (`withVideoPosters`, not ported).
pub async fn small_videos(tx: &Tx<'_>, items: &mut [Json]) -> Result<Result<(), &'static str>, AnyErr> {
    if items.iter().any(empty_poster) {
        return Ok(Err("blocks:video-poster"));
    }
    let mut urls = vec![];
    for item in items.iter() {
        video_urls(item, &mut urls);
    }
    if urls.is_empty() {
        return Ok(Ok(()));
    }
    let rows = tx.query("select url, compact_url from media where url = any($1) and compact_url is not null", &[&urls]).await?;
    let copies: HashMap<String, String> = rows.iter().map(|r| (r.get::<_, String>(0), r.get::<_, String>(1))).collect();
    if !copies.is_empty() {
        for item in items.iter_mut() {
            swap_videos(item, &copies);
        }
    }
    Ok(Ok(()))
}
