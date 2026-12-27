//! `attachImageMedia`'s image half (section-images.ts + media-lookup.ts `mediaByUrl`): each image
//! setting (`{ url, alt }`) the media library knows gains its `variants` and `thumbhash`.
use crate::pages::data::db::Tx;
use crate::AnyErr;
use regex::Regex;
use serde_json::{Map, Value as Json};
use std::collections::HashMap;
use std::sync::OnceLock;

const MAX_LOOKUP_URLS: usize = 200;

fn is_image(v: &Map<String, Json>) -> bool {
    matches!(v.get("url"), Some(Json::String(u)) if !u.is_empty()) && v.contains_key("alt")
}

/// `collectImageUrls`.
pub fn collect(value: &Json, found: &mut Vec<String>) {
    if found.len() >= MAX_LOOKUP_URLS {
        return;
    }
    match value {
        Json::Array(a) => a.iter().for_each(|i| collect(i, found)),
        Json::Object(o) => {
            if is_image(o) && !o.contains_key("variants") {
                let u = o["url"].as_str().unwrap_or("").to_string();
                if !found.contains(&u) {
                    found.push(u);
                }
            }
            o.values().for_each(|c| collect(c, found));
        }
        _ => {}
    }
}

fn sized() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"-w\d+\.(?:webp|avif)$").unwrap())
}

/// `mediaByUrl`: url -> (variants, thumbhash).
pub async fn lookup(tx: &Tx<'_>, urls: &[String]) -> Result<HashMap<String, (Json, Json)>, AnyErr> {
    let wanted: Vec<String> = urls.iter().take(MAX_LOOKUP_URLS).cloned().collect();
    let mut found = HashMap::new();
    if wanted.is_empty() {
        return Ok(found);
    }
    for r in tx.query("select url, variants, thumbhash from media where url = any($1) limit 200", &[&wanted]).await? {
        let v: Option<Json> = r.get(1);
        let t: Option<String> = r.get(2);
        found.insert(r.get::<_, String>(0), (v.unwrap_or(Json::Null), t.map_or(Json::Null, Json::String)));
    }
    let sized_urls: Vec<(String, String)> = wanted.iter().filter(|u| !found.contains_key(*u) && sized().is_match(u)).map(|u| (u.clone(), sized().replace(u, "").into_owned())).collect();
    if sized_urls.is_empty() {
        return Ok(found);
    }
    let patterns: Vec<String> = sized_urls.iter().map(|(_, p)| format!("{}.%", p.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))).collect();
    let rows = tx.query("select url, variants, thumbhash from media where url like any($1) limit 200", &[&patterns]).await?;
    for (u, prefix) in sized_urls {
        let dot = format!("{prefix}.");
        if let Some(r) = rows.iter().find(|r| r.get::<_, String>(0).starts_with(&dot)) {
            let v: Option<Json> = r.get(1);
            let t: Option<String> = r.get(2);
            found.insert(u, (v.unwrap_or(Json::Null), t.map_or(Json::Null, Json::String)));
        }
    }
    Ok(found)
}

/// `withImageMedia`, in place.
pub fn attach(value: &mut Json, media: &HashMap<String, (Json, Json)>) {
    match value {
        Json::Array(a) => a.iter_mut().for_each(|i| attach(i, media)),
        Json::Object(o) => {
            if is_image(o) && !o.contains_key("variants") {
                if let Some((v, t)) = o["url"].as_str().and_then(|u| media.get(u)) {
                    let truthy = |j: &Json| !matches!(j, Json::Null) && j.as_str() != Some("");
                    if truthy(v) || truthy(t) {
                        o.insert("variants".into(), v.clone());
                        o.insert("thumbhash".into(), t.clone());
                    }
                }
            }
            o.values_mut().for_each(|c| attach(c, media));
        }
        _ => {}
    }
}
