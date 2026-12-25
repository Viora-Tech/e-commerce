//! Our own themes' files from the database. They live where imported themes' files live
//! (`theme_file` rows of the theme: `sections/hero.section`, `parts/price.part`,
//! `locales/en.json`, `assets/theme.css`), so Edit code, asset serving and versions work the same.
//! No new table or column: what marks a theme as ours is the file `config/theme.json` with
//! `{ "format": "section" }`. An imported Shopify theme keeps its `theme_import` row and Liquid
//! files; a `.section` file added next to a `.liquid` one (the converter) takes over that section.
//!
//! Read-only, inside the store's transaction (row-level security), like `liquid::theme::store`.

use crate::liquid::json::parse_json;
use crate::liquid::theme::bundle::{build_theme_bundle, ThemeBundle, ThemeBundleInput};
use crate::liquid::value::{Obj, Value};
use base64::Engine as _;
use indexmap::IndexMap;
use sha2::Digest;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use tokio_postgres::GenericClient;
use uuid::Uuid;

type AnyErr = Box<dyn std::error::Error + Send + Sync>;

/// The marker file and what it says.
pub const MARKER_PATH: &str = "config/theme.json";

const MAX_BUNDLES: usize = 6;

fn bundles() -> &'static Mutex<IndexMap<Uuid, Arc<ThemeBundle>>> {
    static B: OnceLock<Mutex<IndexMap<Uuid, Arc<ThemeBundle>>>> = OnceLock::new();
    B.get_or_init(|| Mutex::new(IndexMap::new()))
}

/// The version of our own theme: the theme row's `updated_at` plus a digest of every file's path
/// and checksum, so saving a file or publishing makes a new one.
pub fn version_of(updated: &str, files: &[(String, String)]) -> String {
    let mut sorted: Vec<&(String, String)> = files.iter().collect();
    sorted.sort();
    let mut h = sha2::Sha256::new();
    for (p, c) in sorted {
        h.update(p.as_bytes());
        h.update(b"\0");
        h.update(c.as_bytes());
        h.update(b"\0");
    }
    format!("{updated}|{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&h.finalize()[..12]))
}

/// The marker says this is one of our own (one-file section) themes.
pub fn marker_says_section(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(text).ok().is_some_and(|j| j.get("format").and_then(|f| f.as_str()) == Some("section"))
}

/// A theme's default words: `locales/<lang>.default.json`, else `locales/en.json`, else the first
/// `locales/*.json` (schema files left out).
pub fn default_locale(files: &IndexMap<String, String>) -> Value {
    let pick = files
        .iter()
        .find(|(p, _)| p.starts_with("locales/") && p.ends_with(".default.json"))
        .or_else(|| files.get_key_value("locales/en.json"))
        .or_else(|| files.iter().find(|(p, _)| p.starts_with("locales/") && p.ends_with(".json") && !p.ends_with(".schema.json")));
    pick.and_then(|(_, t)| parse_json(t).ok()).unwrap_or_else(|| Value::from(Obj::new()))
}

/// Builds our own theme's bundle from its files (tests use this directly).
pub fn bundle_from_files(theme_id: &str, version: &str, files: Vec<(String, String, String, String)>, settings: Value) -> ThemeBundle {
    let mut text_files = IndexMap::new();
    let mut sums = HashMap::new();
    for (path, body, encoding, checksum) in files {
        if let Some(name) = path.strip_prefix("assets/") {
            sums.insert(name.to_string(), checksum);
        }
        if encoding == "utf8" {
            text_files.insert(path, body);
        }
    }
    let locale = default_locale(&text_files);
    let mut b = build_theme_bundle(ThemeBundleInput { theme_id: theme_id.to_string(), version: version.to_string(), text_files, asset_checksums: sums, settings });
    b.locale = locale;
    b
}

/// Our own theme's bundle (None when the theme has no marker saying it is one), read once per
/// version: a cheap query for paths and checksums first, the file bodies only on a new version.
pub async fn load_section_bundle<C: GenericClient>(tx: &C, theme_id: Uuid) -> Result<Option<Arc<ThemeBundle>>, AnyErr> {
    let marker = tx.query("select body from theme_file where theme_id = $1 and path = $2", &[&theme_id, &MARKER_PATH]).await?;
    let Some(m) = marker.first() else { return Ok(None) };
    if !marker_says_section(&m.get::<_, String>(0)) {
        return Ok(None);
    }
    let Some(theme) = tx
        .query(
            "select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'), settings, store_id from theme where id = $1",
            &[&theme_id],
        )
        .await?
        .into_iter()
        .next()
    else {
        return Ok(None);
    };
    let updated: String = theme.get(0);
    super::theme::note_owner(&theme_id.to_string(), theme.get::<_, Uuid>(2));
    let sums: Vec<(String, String)> = tx
        .query("select path, checksum from theme_file where theme_id = $1", &[&theme_id])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let version = version_of(&updated, &sums);
    if let Ok(map) = bundles().lock() {
        if let Some(hit) = map.get(&theme_id).filter(|b| b.version == version) {
            return Ok(Some(hit.clone()));
        }
    }
    let rows = tx.query("select path, body, encoding, checksum from theme_file where theme_id = $1 order by path", &[&theme_id]).await?;
    let files = rows.iter().map(|r| (r.get(0), r.get(1), r.get(2), r.get(3))).collect();
    let settings = theme.get::<_, Option<serde_json::Value>>(1).map(|j| crate::liquid::theme::lazy_data::json_value(&j)).unwrap_or(Value::Null);
    let bundle = Arc::new(bundle_from_files(&theme_id.to_string(), &version, files, settings));
    if let Ok(mut map) = bundles().lock() {
        map.shift_remove(&theme_id);
        map.insert(theme_id, bundle.clone());
        while map.len() > MAX_BUNDLES {
            map.shift_remove_index(0);
        }
    }
    Ok(Some(bundle))
}
