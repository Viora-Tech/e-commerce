//! What the home page's product blocks load before the page draws (`resolveData`), put in their
//! props by block id (`Content::inject`):
//!
//! - Orbit places (`blocksKitOrbit`'s `findAll` and `orbitProduct`): the named products first,
//!   then for every other place one in stock product with a picture out of its collection's first
//!   40, the first or another each day, never two places the same while the collection has more.
//! - A Product grid of a collection (`gridProducts` → `collectionCards`).
use super::{CardProduct, Media};
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::{json, Map, Value as Json};
use std::collections::{HashMap, HashSet};

/// `CHOICE`: how many of a collection's products one place chooses from.
const CHOICE: i64 = 40;
const DAY_MS: i64 = 86_400_000;

fn word(v: Option<&Json>) -> String {
    v.and_then(Json::as_str).map(|t| crate::pages::render::main_product::html::js_trim(t).to_string()).unwrap_or_default()
}

/// `collectionCards(tx, handle, limit)`: a collection's products in its order (every product for
/// the built-in `all`). Err names what this port does not read.
pub async fn collection_cards(tx: &Tx<'_>, handle: &str, limit: i64) -> Result<Result<Vec<CardProduct>, &'static str>, AnyErr> {
    match super::product_below_data::collection_cards_up_to(tx, handle, limit).await? {
        Ok(c) => Ok(Ok(c)),
        Err("blocks:KitAddOns:all") => Ok(Ok(super::content_data::first_products(tx, limit).await?)),
        Err(_) => Ok(Err("blocks:collection-sort")),
    }
}

/// `listCardProducts(tx, 1, undefined, [handle])[0]`.
pub(super) async fn one_product(tx: &Tx<'_>, handle: &str) -> Result<Option<CardProduct>, AnyErr> {
    Ok(super::card_data::load(tx, &[handle.to_string()], super::card_data::COLLECTION_PICTURES).await?.into_iter().next())
}

fn media_json(m: &Media) -> Json {
    let mut o = Map::new();
    o.insert("url".into(), json!(m.url));
    o.insert("alt".into(), json!(m.alt));
    if let Some(v) = &m.variants {
        o.insert("variants".into(), v.clone());
    }
    if let Some(h) = &m.thumbhash {
        o.insert("thumbhash".into(), json!(h));
    }
    if let Some(w) = m.width {
        o.insert("width".into(), json!(w));
    }
    Json::Object(o)
}

/// An Orbit place's product as `KitOrbitItem` reads it (`handle`, `title`, `images`).
fn orbit_json(p: &CardProduct) -> Json {
    json!({ "handle": p.handle, "title": p.title, "images": p.images.iter().map(media_json).collect::<Vec<_>>() })
}

/// `textSum`.
fn text_sum(v: &str) -> i64 {
    v.chars().fold(7i64, |sum, c| {
        let mut buf = [0u16; 2];
        let unit = c.encode_utf16(&mut buf)[0];
        (sum * 31 + i64::from(unit)) % 9973
    })
}

/// `orbitProduct(products, picks, id, now, taken)`.
pub fn orbit_product<'a>(products: &'a [CardProduct], picks: Option<&Json>, id: &str, now_ms: i64, taken: &HashSet<String>) -> Option<&'a CardProduct> {
    let ready: Vec<&CardProduct> = products.iter().filter(|p| p.available > 0 && !p.images.is_empty()).collect();
    if ready.is_empty() {
        return None;
    }
    let start = if picks.and_then(Json::as_str) == Some("first") { 0 } else { ((now_ms.div_euclid(DAY_MS) + text_sum(id)) % ready.len() as i64) as usize };
    let turn: Vec<&CardProduct> = ready[start..].iter().chain(ready[..start].iter()).copied().collect();
    turn.iter().find(|p| !taken.contains(&p.handle)).or(turn.first()).copied()
}

/// `findAll(places)` of one Orbit: each place's product (or null), by place id.
async fn find_all(tx: &Tx<'_>, places: &[&Json], now_ms: i64) -> Result<Result<HashMap<String, Json>, &'static str>, AnyErr> {
    let mut found = HashMap::new();
    let mut lists: HashMap<String, Vec<CardProduct>> = HashMap::new();
    let prop = |p: &Json, k: &str| p.pointer(&format!("/props/{k}")).cloned();
    let id_of = |p: &Json| match p.pointer("/props/id") {
        Some(Json::String(s)) => s.clone(),
        Some(Json::Null) | None => "undefined".to_string(),
        Some(v) => v.to_string(),
    };
    let open: Vec<&&Json> = places.iter().filter(|p| word(prop(p, "productHandle").as_ref()).is_empty()).collect();
    for p in &open {
        let mut handle = word(prop(p, "collection").as_ref());
        if handle.is_empty() {
            handle = "all".into();
        }
        if !lists.contains_key(&handle) {
            match collection_cards(tx, &handle, CHOICE).await? {
                Ok(c) => lists.insert(handle, c),
                Err(why) => return Ok(Err(why)),
            };
        }
    }
    let mut taken = HashSet::new();
    for p in places.iter().filter(|p| !word(prop(p, "productHandle").as_ref()).is_empty()) {
        let product = one_product(tx, &word(prop(p, "productHandle").as_ref())).await?;
        if let Some(pr) = &product {
            taken.insert(pr.handle.clone());
        }
        found.insert(id_of(p), product.as_ref().map(orbit_json).unwrap_or(Json::Null));
    }
    for p in open {
        let mut handle = word(prop(p, "collection").as_ref());
        if handle.is_empty() {
            handle = "all".into();
        }
        let list = lists.get(&handle).map(Vec::as_slice).unwrap_or(&[]);
        let id = id_of(p);
        let product = orbit_product(list, prop(p, "picks").as_ref(), &id, now_ms, &taken);
        if let Some(pr) = product {
            taken.insert(pr.handle.clone());
        }
        found.insert(id, product.map(orbit_json).unwrap_or(Json::Null));
    }
    Ok(Ok(found))
}

/// Fills `inject` with every Orbit place's `resolved`, one Orbit at a time. `blocks` is every
/// block of the page that is not hidden (depth first).
pub async fn orbits(tx: &Tx<'_>, blocks: &[&Json], inject: &mut HashMap<String, super::Props>) -> Result<Result<(), &'static str>, AnyErr> {
    let now_ms = chrono::Utc::now().timestamp_millis();
    let mut done: HashSet<String> = HashSet::new();
    for b in blocks.iter().filter(|b| b.get("type").and_then(Json::as_str) == Some("KitOrbit")) {
        let places: Vec<&Json> = b
            .pointer("/props/content")
            .and_then(Json::as_array)
            .map(|a| a.iter().filter(|p| p.get("type").and_then(Json::as_str) == Some("KitOrbitItem") && !super::hidden(p)).collect())
            .unwrap_or_default();
        if places.is_empty() {
            continue;
        }
        let found = match find_all(tx, &places, now_ms).await? {
            Ok(f) => f,
            Err(why) => return Ok(Err(why)),
        };
        for (id, product) in found {
            done.insert(id.clone());
            inject.entry(id).or_default().insert("resolved".into(), product);
        }
    }
    // A place outside an Orbit looks on its own.
    for b in blocks.iter().filter(|b| b.get("type").and_then(Json::as_str) == Some("KitOrbitItem")) {
        let Some(id) = b.pointer("/props/id").and_then(Json::as_str) else { continue };
        if done.contains(id) {
            continue;
        }
        let found = match find_all(tx, &[*b], now_ms).await? {
            Ok(f) => f,
            Err(why) => return Ok(Err(why)),
        };
        if let Some(product) = found.get(id) {
            inject.entry(id.to_string()).or_default().insert("resolved".into(), product.clone());
        }
    }
    Ok(Ok(()))
}
