//! The Reviews app on the plain product page: the published figure for the stars and the first
//! reviews for the structured data, as the React page reads them (`productReviews` →
//! `productReviewsFor`, `ratingSummaries`, then `reviews.slice(0, 5)`). The widget itself sits in
//! a section or a theme app block, which hand back on their own.
//!
//! The reviews' order follows the app's `storefront.sort`; settings Rust is unsure Zod would read
//! the same way (it falls back to every default on any error) hand back with
//! `main-product:rust-reviews-settings`.

use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::{Map, Value as Json};
use uuid::Uuid;

pub const APP_ID: &str = "reviews";
const UNSURE: &str = "main-product:rust-reviews-settings";

/// One review in the product's structured data.
#[derive(Clone, Debug, PartialEq)]
pub struct LdReview {
    pub author: String,
    pub rating: i64,
    pub title: String,
    pub body: String,
}

fn one_of(o: &Map<String, Json>, k: &str, values: &[&str]) -> Result<(), ()> {
    match o.get(k) {
        None => Ok(()),
        Some(Json::String(s)) if values.contains(&s.as_str()) => Ok(()),
        _ => Err(()),
    }
}

fn flag(o: &Map<String, Json>, k: &str) -> Result<(), ()> {
    match o.get(k) {
        None | Some(Json::Bool(_)) => Ok(()),
        _ => Err(()),
    }
}

fn int_in(o: &Map<String, Json>, k: &str, lo: f64, hi: f64) -> Result<(), ()> {
    match o.get(k) {
        None => Ok(()),
        Some(v) => v.as_f64().filter(|n| n.fract() == 0.0 && *n >= lo && *n <= hi).map(|_| ()).ok_or(()),
    }
}

fn object<'a>(o: &'a Map<String, Json>, k: &str, empty: &'a Map<String, Json>) -> Result<&'a Map<String, Json>, ()> {
    match o.get(k) {
        None => Ok(empty),
        Some(Json::Object(m)) => Ok(m),
        _ => Err(()),
    }
}

/// The parts of `parseReviewsSettings` the product page reads.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Read {
    pub sort: &'static str,
    /// `whoCanReview === 'verified'`.
    pub only_verified: bool,
    /// `storefront.showPhotos`.
    pub show_photos: bool,
}

const DEFAULTS: Read = Read { sort: "helpful", only_verified: true, show_photos: true };

/// `parseReviewsSettings(…).storefront.sort`.
fn sort(raw: Option<&Json>) -> Result<&'static str, ()> {
    read(raw).map(|r| r.sort)
}

/// `parseReviewsSettings`: Zod's whole schema checked, since any error reads every default.
pub fn read(raw: Option<&Json>) -> Result<Read, ()> {
    let empty = Map::new();
    let o = match raw {
        None | Some(Json::Null) => return Ok(DEFAULTS),
        Some(Json::Object(o)) => o,
        // `safeParse` fails on a non-object: the defaults.
        Some(_) => return Ok(DEFAULTS),
    };
    let valid = (|| -> Result<Read, ()> {
        one_of(o, "publishing", &["all", "high", "none"])?;
        flag(o, "holdPhotos")?;
        one_of(o, "whoCanReview", &["verified", "anyone"])?;
        int_in(o, "maxPerDay", 1.0, 50.0)?;
        let r = object(o, "requestEmail", &empty)?;
        flag(r, "enabled")?;
        int_in(r, "daysAfterDelivery", 0.0, 60.0)?;
        int_in(r, "reminderDays", 0.0, 60.0)?;
        match r.get("subject") {
            None => {}
            Some(Json::String(s)) if s.trim().encode_utf16().count() <= 150 => {}
            _ => return Err(()),
        }
        one_of(r, "channel", &["email", "whatsapp", "both"])?;
        let p = object(o, "photoReward", &empty)?;
        flag(p, "enabled")?;
        int_in(p, "percent", 1.0, 90.0)?;
        int_in(p, "days", 1.0, 365.0)?;
        flag(object(o, "aiSummary", &empty)?, "enabled")?;
        let s = object(o, "storefront", &empty)?;
        flag(s, "starsOnCards")?;
        flag(s, "showPhotos")?;
        let sort = match s.get("sort").and_then(Json::as_str) {
            None => "helpful",
            Some("newest") => "newest",
            Some("highest") => "highest",
            Some("lowest") => "lowest",
            Some("helpful") => "helpful",
            Some(_) => return Err(()),
        };
        Ok(Read {
            sort,
            only_verified: o.get("whoCanReview").and_then(Json::as_str) != Some("anyone"),
            show_photos: s.get("showPhotos").and_then(Json::as_bool) != Some(false),
        })
    })();
    // A value Zod refuses reads the defaults; one Rust cannot be sure about is not in this list,
    // so a refusal here is Zod's too (`helpful`), except where the subject's trim differs: unsure.
    match valid {
        Ok(s) => Ok(s),
        Err(()) if o.get("requestEmail").and_then(|r| r.get("subject")).is_some() => Err(()),
        Err(()) => Ok(DEFAULTS),
    }
}

/// `publicReviews`' order for each sort, first five (the page loads 100 and the graph takes 5).
const LISTS: [(&str, &str); 4] = [
    ("helpful", "select reviewer_name, rating, title, body from review where product_id = $1 and status = 'published' order by helpful_count desc, created_at desc limit 5"),
    ("newest", "select reviewer_name, rating, title, body from review where product_id = $1 and status = 'published' order by created_at desc limit 5"),
    ("highest", "select reviewer_name, rating, title, body from review where product_id = $1 and status = 'published' order by rating desc, created_at desc limit 5"),
    ("lowest", "select reviewer_name, rating, title, body from review where product_id = $1 and status = 'published' order by rating asc, created_at desc limit 5"),
];

/// The Reviews app's rating (None without published reviews) and first five reviews, or why
/// Rust hands back.
pub async fn load(tx: &Tx<'_>, product: Uuid) -> Result<Result<(Option<(f64, i64)>, Vec<LdReview>), &'static str>, AnyErr> {
    let rows = tx.query("select apps from store limit 1", &[]).await?;
    let apps: Option<Json> = rows.first().and_then(|r| r.get(0));
    let Ok(sort) = sort(apps.as_ref().and_then(|a| a.get("settings")).and_then(|s| s.get(APP_ID))) else {
        return Ok(Err(UNSURE));
    };
    // `ratingSummaries`: published reviews per star.
    let counts = tx
        .query("select rating, count(*)::int from review where product_id = $1 and status = 'published' group by rating limit 10", &[&product])
        .await?;
    let mut stars = [0i64; 5];
    for r in &counts {
        let rating: i32 = r.get(0);
        if !(1..=5).contains(&rating) {
            return Ok(Err("main-product:rust-reviews-rating"));
        }
        stars[(rating - 1) as usize] += i64::from(r.get::<_, i32>(1));
    }
    let count: i64 = stars.iter().sum();
    if count == 0 {
        return Ok(Ok((None, vec![])));
    }
    let total: i64 = stars.iter().enumerate().map(|(i, n)| n * (i as i64 + 1)).sum();
    // `round1`: Math.round(x * 10) / 10.
    let rating = ((total as f64 / count as f64) * 10.0 + 0.5).floor() / 10.0;
    let query = LISTS.iter().find(|(k, _)| *k == sort).map_or(LISTS[0].1, |(_, q)| q);
    let list = tx.query(query, &[&product]).await?;
    let reviews = list
        .iter()
        .map(|r| LdReview { author: r.get(0), rating: i64::from(r.get::<_, i32>(1)), title: r.get(2), body: r.get(3) })
        .collect();
    Ok(Ok((Some((rating, count)), reviews)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sort_as_zod_reads_it() {
        assert_eq!(sort(None), Ok("helpful"));
        assert_eq!(sort(Some(&json!({"storefront": {"sort": "newest"}}))), Ok("newest"));
        // Any refused field reads every default.
        assert_eq!(sort(Some(&json!({"maxPerDay": 99, "storefront": {"sort": "newest"}}))), Ok("helpful"));
        assert_eq!(sort(Some(&json!({"storefront": {"sort": "random"}}))), Ok("helpful"));
        assert_eq!(sort(Some(&json!({"requestEmail": {"subject": 5}}))), Err(()));
    }
}
