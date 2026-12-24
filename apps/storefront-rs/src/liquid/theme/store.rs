//! Reading an imported theme from the database (`theme_import` + `theme_file` rows), cached per
//! theme version. Port of `loadThemeBundle`, `loadThemeDraftBundle`, `draftDigest` and
//! `peekThemeBundle` in `packages/core/src/theme-import/bundle-store.ts`.
//!
//! The caller runs these inside the store's transaction (`app.store_id` set, row-level security
//! does the rest), like TS's `StoreTx`. Read-only.

use super::bundle::{build_theme_bundle, ThemeBundle, ThemeBundleInput};
use crate::liquid::json::parse_json;
use crate::liquid::value::*;
use base64::Engine as _;
use indexmap::IndexMap;
use sha2::Digest;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use tokio_postgres::GenericClient;
use uuid::Uuid;

type AnyErr = Box<dyn std::error::Error + Send + Sync>;

/// Bundles kept at once (`MAX_BUNDLES`), least recently built first out.
const MAX_BUNDLES: usize = 6;

fn bundles() -> &'static Mutex<IndexMap<Uuid, Arc<ThemeBundle>>> {
    static B: OnceLock<Mutex<IndexMap<Uuid, Arc<ThemeBundle>>>> = OnceLock::new();
    B.get_or_init(|| Mutex::new(IndexMap::new()))
}

/// The import row of a theme: its version (`updated_at` as ISO text, TS `toISOString()`) and settings.
struct ImportRecord {
    version: String,
    settings: Value,
}

async fn import_record<C: GenericClient>(tx: &C, theme_id: Uuid) -> Result<Option<ImportRecord>, AnyErr> {
    let rows = tx
        .query(
            "select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') as version, settings::text as settings from theme_import where theme_id = $1",
            &[&theme_id],
        )
        .await?;
    let Some(row) = rows.first() else { return Ok(None) };
    let version: String = row.try_get("version")?;
    let settings: String = row.try_get("settings")?;
    Ok(Some(ImportRecord { version, settings: parse_json(&settings).unwrap_or_else(|_| Value::from(Obj::new())) }))
}

struct FileRow {
    path: String,
    body: String,
    draft: Option<String>,
    encoding: String,
    checksum: String,
}

async fn file_rows<C: GenericClient>(tx: &C, theme_id: Uuid) -> Result<Vec<FileRow>, AnyErr> {
    let rows = tx
        .query("select path, body, draft_body, encoding, checksum from theme_file where theme_id = $1", &[&theme_id])
        .await?;
    rows.iter()
        .map(|r| {
            Ok(FileRow {
                path: r.try_get("path")?,
                body: r.try_get("body")?,
                draft: r.try_get("draft_body")?,
                encoding: r.try_get("encoding")?,
                checksum: r.try_get("checksum")?,
            })
        })
        .collect()
}

fn input_of(theme_id: Uuid, version: String, settings: Value, files: &[FileRow], drafts: bool) -> ThemeBundleInput {
    let mut text_files = IndexMap::new();
    let mut asset_checksums = HashMap::new();
    for f in files {
        if f.encoding == "utf8" {
            let body = if drafts { f.draft.clone().unwrap_or_else(|| f.body.clone()) } else { f.body.clone() };
            text_files.insert(f.path.clone(), body);
        }
        if let Some(name) = f.path.strip_prefix("assets/") {
            asset_checksums.insert(name.to_string(), f.checksum.clone());
        }
    }
    ThemeBundleInput { theme_id: theme_id.to_string(), version, text_files, asset_checksums, settings }
}

/// The renderable bundle of an imported theme (`None` for our own themes), read once per version.
pub async fn load_theme_bundle<C: GenericClient>(tx: &C, theme_id: Uuid) -> Result<Option<Arc<ThemeBundle>>, AnyErr> {
    let Some(record) = import_record(tx, theme_id).await? else { return Ok(None) };
    if let Some(hit) = peek_theme_bundle(theme_id, &record.version) {
        return Ok(Some(hit));
    }
    let files = file_rows(tx, theme_id).await?;
    let bundle = Arc::new(build_theme_bundle(input_of(theme_id, record.version, record.settings, &files, false)));
    if let Ok(mut map) = bundles().lock() {
        map.shift_remove(&theme_id);
        map.insert(theme_id, bundle.clone());
        while map.len() > MAX_BUNDLES {
            map.shift_remove_index(0);
        }
    }
    Ok(Some(bundle))
}

/// The bundle already built for this theme version, without a query (`peekThemeBundle`).
pub fn peek_theme_bundle(theme_id: Uuid, version: &str) -> Option<Arc<ThemeBundle>> {
    let map = bundles().lock().ok()?;
    map.get(&theme_id).filter(|b| b.version == version).cloned()
}

/// A digest of every unpublished save, path and text, sorted by path (`draftDigest`; SHA-256
/// here, SHA-1 in TS: it is only a cache key).
pub fn draft_digest(drafts: &[(&str, &str)]) -> String {
    let mut sorted: Vec<&(&str, &str)> = drafts.iter().collect();
    sorted.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    let mut hash = sha2::Sha256::new();
    for (path, body) in sorted {
        hash.update(path.as_bytes());
        hash.update(b"\0");
        hash.update(body.as_bytes());
        hash.update(b"\0");
    }
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(hash.finalize())
}

/// The bundle with Edit code's unpublished saves in place of the live files (`None` when there
/// are none). Never cached: its version changes with every draft save.
pub async fn load_theme_draft_bundle<C: GenericClient>(tx: &C, theme_id: Uuid) -> Result<Option<Arc<ThemeBundle>>, AnyErr> {
    let Some(record) = import_record(tx, theme_id).await? else { return Ok(None) };
    let files = file_rows(tx, theme_id).await?;
    let drafts: Vec<(&str, &str)> =
        files.iter().filter_map(|f| f.draft.as_deref().map(|d| (f.path.as_str(), d))).collect();
    if drafts.is_empty() {
        return Ok(None);
    }
    let version = format!("{}|draft:{}", record.version, draft_digest(&drafts));
    Ok(Some(Arc::new(build_theme_bundle(input_of(theme_id, version, record.settings, &files, true)))))
}
