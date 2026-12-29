//! The Reviews app's data for the kit's proof blocks: `loadReviews` in storefront
//! lib/template-render.tsx (`reviewsState` + `storeWidgetReviews`, packages/plugin-reviews
//! widgets.ts), and what each block's `resolveData` takes from it
//! (`sections/blocks-kit-social.tsx`). Published reviews only; nothing for a store without the app.
use crate::pages::data::db::Tx;
use crate::pages::data::reviews::{self, photo_copy, ReviewsApp};
use crate::pages::reviews_tab::{display_name, photo_src_set};
use crate::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value as Json};
use std::collections::HashMap;
use uuid::Uuid;

/// `WIDGET_PHOTO_WIDTH`.
const PHOTO_WIDTH: f64 = 1280.0;
/// `WIDGET_REVIEWS_MAX`.
const MOST: i64 = 200;

/// `onLiveProductSql` over `review r`.
const ON_LIVE: &str = "(r.product_id is null or exists (select 1 from product where product.id = r.product_id and product.status = 'active'))";

/// The store's Reviews app and its whole-store summary (`rating`, `count`), read once per page.
pub struct Store {
    app: Option<ReviewsApp>,
    pub rating: f64,
    pub count: i64,
}

/// JS `Math.round(n * 10) / 10`.
fn round1(n: f64) -> f64 {
    (n * 10.0 + 0.5).floor() / 10.0
}

pub async fn store(tx: &Tx<'_>) -> Result<Store, AnyErr> {
    let Some(app) = reviews::load(tx).await? else { return Ok(Store { app: None, rating: 0.0, count: 0 }) };
    let rows = tx.query(&format!("select r.rating, count(*)::int from review r where r.status = 'published' and {ON_LIVE} group by r.rating"), &[]).await?;
    let mut stars = [0i64; 5];
    for r in rows {
        let (rating, n): (i32, i32) = (r.get(0), r.get(1));
        if (1..=5).contains(&rating) {
            stars[(rating - 1) as usize] = i64::from(n);
        }
    }
    let count: i64 = stars.iter().sum();
    let total: i64 = stars.iter().enumerate().map(|(i, n)| n * (i as i64 + 1)).sum();
    let rating = if count > 0 { round1(total as f64 / count as f64) } else { 0.0 };
    Ok(Store { app: Some(app), rating, count })
}

/// `clamp` in blocks-kit-social.tsx: a finite number rounded into the range, else the fallback.
pub fn clamp(v: Option<&Json>, min: f64, max: f64, fallback: f64) -> f64 {
    match v.and_then(Json::as_f64).filter(|x| x.is_finite()) {
        Some(x) => (x + 0.5).floor().max(min).min(max),
        None => fallback,
    }
}

/// `storeWidgetReviews(tx, settings, { limit, minRating, withPhotos })`'s reviews, as
/// `StoreReviewCard`s. Empty without the app, with no published review, or for photos on a store
/// that hides them.
pub async fn reviews(tx: &Tx<'_>, store: &Store, limit: f64, min_rating: f64, with_photos: bool) -> Result<Vec<Json>, AnyErr> {
    let Some(app) = store.app.as_ref() else { return Ok(vec![]) };
    if (with_photos && !app.show_photos) || store.count == 0 {
        return Ok(vec![]);
    }
    let limit = (limit.trunc() as i64).clamp(1, MOST);
    let min = (min_rating.trunc() as i32).clamp(1, 5);
    let photo_only = if with_photos { " and exists (select 1 from review_media rm join media m on m.id = rm.media_id where rm.review_id = r.id and m.status = 'ready')" } else { "" };
    let sql = format!(
        "select r.id, r.rating, r.title, r.body, r.reviewer_name, r.verified_buyer, r.created_at, p.title, p.handle \
         from review r left join product p on p.id = r.product_id \
         where r.status = 'published' and {ON_LIVE} and ($1::int <= 1 or r.rating >= $1){photo_only} \
         order by r.featured desc, r.created_at desc limit $2"
    );
    let rows = tx.query(&sql, &[&min, &limit]).await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let mut photos: HashMap<Uuid, Vec<(String, Option<Json>)>> = HashMap::new();
    if app.show_photos && !ids.is_empty() {
        for r in tx
            .query(
                "select rm.review_id, m.url, m.variants from review_media rm inner join media m on m.id = rm.media_id \
                 where rm.review_id = any($1) and m.status = 'ready' order by rm.position",
                &[&ids],
            )
            .await?
        {
            photos.entry(r.get(0)).or_default().push((r.get(1), r.get(2)));
        }
    }
    Ok(rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            let name = display_name(&r.get::<_, String>(4));
            let created: DateTime<Utc> = r.get(6);
            let product = match (r.get::<_, Option<String>>(7).filter(|t| !t.is_empty()), r.get::<_, Option<String>>(8).filter(|h| !h.is_empty())) {
                (Some(title), Some(handle)) => json!({ "title": title, "handle": handle }),
                _ => Json::Null,
            };
            let mine = photos.get(&id).map(Vec::as_slice).unwrap_or(&[]);
            json!({
                "id": id.to_string(),
                "rating": r.get::<_, i32>(1),
                "title": r.get::<_, String>(2),
                "body": r.get::<_, String>(3),
                "name": if name.is_empty() { "Customer".to_string() } else { name },
                "verified": r.get::<_, bool>(5),
                "createdAt": created.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                "product": product,
                "photos": mine.iter().map(|(u, v)| photo_copy(u, v.as_ref(), PHOTO_WIDTH)).collect::<Vec<_>>(),
                "photoSets": mine.iter().map(|(u, v)| photo_src_set(u, v.as_ref(), PHOTO_WIDTH).map(Json::String).unwrap_or(Json::Null)).collect::<Vec<_>>(),
            })
        })
        .collect())
}

/// What one proof block's `resolveData` adds to its props; None for other blocks.
pub async fn resolve_block(tx: &Tx<'_>, kind: &str, b: &Json, store: &Store) -> Result<Option<Map<String, Json>>, AnyErr> {
    let prop = |k: &str| b.pointer(&format!("/props/{k}"));
    let mut add = Map::new();
    match kind {
        "KitRating" => {
            if prop("source").and_then(Json::as_str) == Some("fixed") {
                return Ok(None);
            }
            add.insert("rating".into(), json!(store.rating));
            add.insert("count".into(), json!(store.count));
        }
        "KitReviewCards" => {
            let got = reviews(tx, store, clamp(prop("limit"), 1.0, 24.0, 6.0), clamp(prop("minRating"), 1.0, 5.0, 4.0), prop("withPhotos") == Some(&Json::Bool(true))).await?;
            add.insert("reviews".into(), Json::Array(got));
        }
        "KitReviewers" => {
            let got = reviews(tx, store, clamp(prop("limit"), 1.0, 12.0, 6.0), 1.0, false).await?;
            add.insert("total".into(), json!(if store.app.is_some() { store.count } else { 0 }));
            add.insert("reviews".into(), Json::Array(got));
        }
        "KitReviewPhotos" => {
            let got = reviews(tx, store, clamp(prop("limit"), 1.0, 20.0, 10.0), 1.0, true).await?;
            add.insert("reviews".into(), Json::Array(got));
        }
        _ => return Ok(None),
    }
    Ok(Some(add))
}
