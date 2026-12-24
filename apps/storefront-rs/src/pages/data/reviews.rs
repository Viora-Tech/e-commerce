//! The Reviews app's data for imported themes (packages/plugin-reviews/src/liquid.ts
//! `reviewsLiquidSource`, core theme-import/data.ts `withReviewMetafields`):
//! - `product.metafields.reviews.rating` / `.rating_count`: Shopify's standard rating fields,
//!   from our published reviews, when "star ratings on product cards" is on;
//! - `shop.metafields.judgeme`: Judge.me's shop data (`reviews_grid`, totals), each `{ value }`.
//!
//! Nothing here is read for a store without the app.
use super::db::Tx;
use super::drops::iso;
use super::model::*;
use super::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::cmp::Ordering;
use std::collections::HashMap;
use uuid::Uuid;

/// The app's storefront settings (`settings.storefront`).
#[derive(Clone, Debug)]
pub struct ReviewsApp {
    pub stars_on_cards: bool,
    pub show_photos: bool,
}

/// `reviewsState`: the app from `store.apps`, None when it is not installed.
pub fn from_apps(apps: Option<&Value>) -> Option<ReviewsApp> {
    let apps = apps?;
    // `parseAppsSettings`: a broken row reads as nothing installed.
    let installed = match apps.get("installed") {
        None | Some(Value::Null) => return None,
        Some(Value::Array(a)) if a.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty())) => a,
        _ => return None,
    };
    if apps.get("settings").is_some_and(|s| !s.is_object()) || !installed.iter().any(|x| x == "reviews") {
        return None;
    }
    // `parseReviewsSettings` (both default to on).
    let storefront = apps.get("settings").and_then(|s| s.get("reviews")).and_then(|r| r.get("storefront"));
    let flag = |k: &str| storefront.and_then(|s| s.get(k)).and_then(Value::as_bool).unwrap_or(true);
    Some(ReviewsApp { stars_on_cards: flag("starsOnCards"), show_photos: flag("showPhotos") })
}

/// Loads the app's state for the transaction's store.
pub async fn load(tx: &Tx<'_>) -> Result<Option<ReviewsApp>, AnyErr> {
    let rows = tx.query("select apps from store where id = $1", &[&tx.store]).await?;
    Ok(from_apps(rows.first().and_then(|r| r.get::<_, Option<Value>>(0)).as_ref()))
}

/// JS `Math.round(n * 10) / 10`.
fn round1(n: f64) -> f64 {
    (n * 10.0 + 0.5).floor() / 10.0
}

/// `ratingSummaries`: product → (average of published reviews to one decimal, count).
pub async fn ratings(tx: &Tx<'_>, ids: &[Uuid]) -> Result<HashMap<Uuid, (f64, i64)>, AnyErr> {
    let mut out = HashMap::new();
    if ids.is_empty() {
        return Ok(out);
    }
    let ids = ids.to_vec();
    let rows = tx
        .query(
            "select product_id, rating, count(*)::int from review \
             where product_id = any($1) and status = 'published' group by product_id, rating",
            &[&ids],
        )
        .await?;
    let mut stars: HashMap<Uuid, (i64, i64)> = HashMap::new();
    for r in rows {
        let Some(id) = r.get::<_, Option<Uuid>>(0) else { continue };
        let (rating, n): (i32, i32) = (r.get(1), r.get(2));
        let s = stars.entry(id).or_default();
        s.0 += i64::from(n);
        s.1 += i64::from(n) * i64::from(rating);
    }
    for (id, (count, total)) in stars {
        out.insert(id, (if count > 0 { round1(total as f64 / count as f64) } else { 0.0 }, count));
    }
    Ok(out)
}

/// `withReviewMetafields`: a product with our reviews gets ours in place of any copied.
pub fn with_review_metafields(metafields: &mut HashMap<Uuid, Vec<MetafieldData>>, ratings: &HashMap<Uuid, (f64, i64)>) {
    for (id, (rating, count)) in ratings {
        if *count <= 0 {
            continue;
        }
        let list = metafields.entry(*id).or_default();
        list.retain(|f| f.namespace != "reviews");
        let field = |key: &str, kind: &str, value: Value| MetafieldData {
            namespace: "reviews".into(),
            field: FieldData { key: key.into(), kind: kind.into(), list: false, measure: None, value },
        };
        list.push(field("rating", "rating", json!({ "value": rating, "max": 5 })));
        list.push(field("rating_count", "number_integer", json!(count)));
    }
}

/// `photoCopy`: the smallest WebP copy at least `width` wide, else the largest, else the photo.
pub fn photo_copy(url: &str, variants: Option<&Value>, width: f64) -> String {
    let mut sized: Vec<(f64, String)> = variants
        .and_then(Value::as_object)
        .map(|m| {
            m.iter()
                .filter_map(|(w, files)| {
                    let t = w.trim();
                    let n: f64 = if t.is_empty() { 0.0 } else { t.parse().ok()? };
                    let file = files.get("webp").and_then(Value::as_str).filter(|f| !f.is_empty())?;
                    n.is_finite().then(|| (n, file.to_string()))
                })
                .collect()
        })
        .unwrap_or_default();
    sized.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(Ordering::Equal));
    sized.iter().find(|(w, _)| *w >= width).or(sized.last()).map(|(_, f)| f.clone()).unwrap_or_else(|| url.to_string())
}

/// A review the store-wide totals and walls count: a store review, or one of an active product.
const ON_LIVE_PRODUCT: &str =
    "(r.product_id is null or exists (select 1 from product where product.id = r.product_id and product.status = 'active'))";

/// `shop.metafields.judgeme` (`judgemeShop(judgemeShopData(storeReviewFeed, storeReviewTotals))`).
pub async fn judgeme(tx: &Tx<'_>, app: &ReviewsApp) -> Result<Value, AnyErr> {
    let feed_sql = format!(
        "select r.id, r.rating, r.title, r.body, r.reviewer_name, r.verified_buyer, r.created_at, p.title, p.handle \
         from review r left join product p on p.id = r.product_id \
         where r.status = 'published' and {ON_LIVE_PRODUCT} order by r.featured desc, r.created_at desc limit 25"
    );
    let totals_sql = format!(
        "select count(*)::int, avg(r.rating)::float, (count(*) filter (where r.verified_buyer))::int \
         from review r where r.status = 'published' and {ON_LIVE_PRODUCT}"
    );
    let (feed, totals) = tokio::try_join!(tx.query(&feed_sql, &[]), tx.query(&totals_sql, &[]))?;
    let ids: Vec<Uuid> = feed.iter().map(|r| r.get(0)).collect();
    let mut photos: HashMap<Uuid, Vec<Value>> = HashMap::new();
    if app.show_photos && !ids.is_empty() {
        for r in tx
            .query(
                "select rm.review_id, m.url, m.variants from review_media rm inner join media m on m.id = rm.media_id \
                 where rm.review_id = any($1) and m.status = 'ready' order by rm.position",
                &[&ids],
            )
            .await?
        {
            let url: String = r.get(1);
            let variants: Option<Value> = r.get(2);
            photos.entry(r.get(0)).or_default().push(json!({
                "original": url,
                "huge": photo_copy(&url, variants.as_ref(), 1280.0),
                "small": photo_copy(&url, variants.as_ref(), 640.0),
            }));
        }
    }
    let reviews: Vec<Value> = feed
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            let name: String = r.get(4);
            let handle: Option<String> = r.get(8);
            let created: DateTime<Utc> = r.get(6);
            json!({
                "id": id.to_string(),
                "rating": r.get::<_, i32>(1),
                "title": r.get::<_, String>(2),
                "body": r.get::<_, String>(3),
                "reviewer_name": name,
                "reviewer_initial": name.trim().chars().next().map(|c| c.to_uppercase().collect::<String>()).unwrap_or_default(),
                "verified_buyer": r.get::<_, bool>(5),
                "product_title": r.get::<_, Option<String>>(7).unwrap_or_default(),
                "product_url": match handle.as_deref() { Some(h) if !h.is_empty() => format!("/products/{h}"), _ => "/".into() },
                "product_handle": handle.clone().unwrap_or_default(),
                "created_at": iso(&created),
                "pictures_urls": photos.get(&id).cloned().unwrap_or_default(),
            })
        })
        .collect();
    let t = totals.first();
    let count = t.map(|t| t.get::<_, i32>(0)).unwrap_or(0);
    let average = t.and_then(|t| t.get::<_, Option<f64>>(1)).filter(|a| count > 0 && *a != 0.0).map(round1).unwrap_or(0.0);
    let verified = t.map(|t| t.get::<_, i32>(2)).unwrap_or(0);
    let media_only: Vec<Value> = reviews.iter().filter(|r| r["pictures_urls"].as_array().is_some_and(|a| !a.is_empty())).cloned().collect();
    Ok(json!({
        "reviews_grid": { "value": {
            "average_rating": average,
            "number_of_reviews": count,
            "all_reviews": { "reviews": reviews, "media_only": { "reviews": media_only } },
        }},
        "all_reviews_rating": { "value": average },
        "all_reviews_count": { "value": count },
        "trust_badge.verified_reviews_count": { "value": verified },
    }))
}
