//! The background job: convert an uploaded Shopify theme, check it, and switch the sections that
//! passed (`storefront-rs convert-theme <store> <theme> --write`, run by worker-rs's
//! `theme-convert` queue job).
//!
//! 1. Read the theme's version (`theme_import.updated_at`), convert and check every section on
//!    the store's pages in a read-only transaction (`run::check_all`).
//! 2. One write transaction: lock the `theme_import` row; if the version moved (the merchant
//!    saved or re-imported meanwhile) write nothing, a newer job runs. Else upsert
//!    `sections/<kind>.section` for each section that printed exactly what its Liquid file
//!    printed, and `parts/<name>.part` for the parts they use, as `theme_file` rows of the same
//!    theme. The `.liquid` files stay: they are the backup.
//! 3. The report goes to `config/koomerce-convert.json` in the theme (what converted, why the rest
//!    did not, and the files this job wrote with their checksums).
//! 4. `theme_import.updated_at` moves when anything changed, so the storefront reloads the theme.
//!
//! A file the job wrote and someone edited since (its checksum is not the one in the report) is
//! left alone: it is theirs now. A converted section that no longer passes loses its `.section`
//! row, so the Liquid section draws again. Rollback (`--rollback <section>`) deletes one
//! section's `.section` row and remembers it, so later runs do not switch it back.

use super::run::Checked;
use crate::actions::db::WTx;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::{json, Value as Json};
use sha2::Digest;
use std::collections::{BTreeMap, BTreeSet};
use std::hash::{BuildHasher, Hasher};
use uuid::Uuid;

/// The report file inside the theme (shown in Edit code; the editor can read it).
pub const REPORT_PATH: &str = "config/koomerce-convert.json";

const VERSION_SQL: &str = "select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') from theme_import where theme_id = $1";

/// What the job will write: path → body, and the report.
pub struct Plan {
    /// The theme version the check ran on.
    pub version: String,
    pub files: BTreeMap<String, String>,
    pub report: Json,
}

/// What one write did.
#[derive(Debug, Default, PartialEq)]
pub struct Applied {
    /// The theme changed while the job ran: nothing was written.
    pub stale: bool,
    pub written: Vec<String>,
    pub unchanged: Vec<String>,
    /// Converted files deleted (their section no longer passes, or a part no longer used).
    pub removed: Vec<String>,
    /// Files the job wrote before and someone edited since: left as they are.
    pub kept_edited: Vec<String>,
}

/// The `theme_file` checksum (as packages/core's `checksumOf`: sha256 hex, first 16).
pub fn checksum(body: &str) -> String {
    let d = sha2::Sha256::digest(body.as_bytes());
    d.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// A time-ordered row id (UUID v7, like `newId`).
fn new_id() -> Uuid {
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    let mut bytes = [0u8; 10];
    for (i, chunk) in bytes.chunks_mut(8).enumerate() {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u128(std::time::Instant::now().elapsed().as_nanos() + i as u128);
        let v = h.finish().to_le_bytes();
        chunk.copy_from_slice(&v[..chunk.len()]);
    }
    uuid::Builder::from_unix_timestamp_millis(ms, &bytes).into_uuid()
}

/// The theme's version now (`theme_import.updated_at`), None when it is not an imported theme.
pub async fn theme_version(tx: &Tx<'_>, theme: Uuid) -> Result<Option<String>, AnyErr> {
    Ok(tx.query(VERSION_SQL, &[&theme]).await?.first().map(|r| r.get(0)))
}

/// The previous report's files (path → checksum) and rolled-back sections.
fn previous(report: Option<&Json>) -> (BTreeMap<String, String>, BTreeSet<String>) {
    let files = report
        .and_then(|r| r.get("files"))
        .and_then(Json::as_object)
        .map(|o| o.iter().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string()))).collect())
        .unwrap_or_default();
    let rolled = report
        .and_then(|r| r.get("rolled_back"))
        .and_then(Json::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    (files, rolled)
}

/// The files to write for a check result: each converted section not rolled back, and the parts
/// those sections use.
pub fn plan(checked: &Checked, theme: Uuid, version: &str, rolled_back: &BTreeSet<String>) -> Plan {
    let mut files = BTreeMap::new();
    let mut parts: BTreeSet<String> = BTreeSet::new();
    for kind in checked.converted() {
        if rolled_back.contains(&kind) {
            continue;
        }
        files.insert(format!("sections/{kind}.section"), checked.conv.sections[&kind].text.clone());
        parts.extend(checked.conv.uses.get(&kind).cloned().unwrap_or_default());
    }
    for name in parts {
        if let Some(p) = checked.conv.parts.get(&name) {
            files.insert(format!("parts/{name}.part"), p.text.clone());
        }
    }
    let mut report = checked.report(theme, None);
    report["version"] = json!(version);
    Plan { version: version.to_string(), files, report }
}

fn is_converted_path(path: &str) -> bool {
    (path.starts_with("sections/") && path.ends_with(".section")) || (path.starts_with("parts/") && path.ends_with(".part"))
}

/// Inserts or replaces files (path, body, content type) in one statement.
async fn upsert(tx: &WTx<'_>, theme: Uuid, files: &[(&str, &str, &str)]) -> Result<(), AnyErr> {
    if files.is_empty() {
        return Ok(());
    }
    let ids: Vec<Uuid> = files.iter().map(|_| new_id()).collect();
    let paths: Vec<&str> = files.iter().map(|f| f.0).collect();
    let bodies: Vec<&str> = files.iter().map(|f| f.1).collect();
    let types: Vec<&str> = files.iter().map(|f| f.2).collect();
    let sizes: Vec<i32> = files.iter().map(|f| f.1.len() as i32).collect();
    let sums: Vec<String> = files.iter().map(|f| checksum(f.1)).collect();
    tx.execute(
        "insert into theme_file (id, store_id, theme_id, path, body, encoding, content_type, size, checksum) \
         select f.id, $1, $2, f.path, f.body, 'utf8', f.ct, f.size, f.sum \
         from unnest($3::uuid[], $4::text[], $5::text[], $6::text[], $7::int[], $8::text[]) as f(id, path, body, ct, size, sum) \
         on conflict (theme_id, path) do update set body = excluded.body, size = excluded.size, checksum = excluded.checksum, draft_body = null",
        &[&tx.store, &theme, &ids, &paths, &bodies, &types, &sizes, &sums],
    )
    .await?;
    Ok(())
}

async fn read_report(tx: &WTx<'_>, theme: Uuid) -> Result<Option<Json>, AnyErr> {
    let rows = tx.query("select body from theme_file where theme_id = $1 and path = $2", &[&theme, &REPORT_PATH]).await?;
    Ok(rows.first().and_then(|r| serde_json::from_str(&r.get::<_, String>(0)).ok()))
}

async fn bump(tx: &WTx<'_>, theme: Uuid) -> Result<(), AnyErr> {
    tx.execute("update theme_import set updated_at = now() where theme_id = $1", &[&theme]).await?;
    Ok(())
}

/// Writes the plan in one transaction, only if the theme is still at `plan.version`.
pub async fn apply(client: &deadpool_postgres::ClientWrapper, store: Uuid, theme: Uuid, plan: &Plan) -> Result<Applied, AnyErr> {
    let tx = WTx::begin(client, store, None).await?;
    let out = apply_in(&tx, theme, plan).await;
    match out {
        Ok(a) if !a.stale => {
            tx.commit().await?;
            Ok(a)
        }
        Ok(a) => {
            tx.rollback().await;
            Ok(a)
        }
        Err(e) => {
            tx.rollback().await;
            Err(e)
        }
    }
}

async fn apply_in(tx: &WTx<'_>, theme: Uuid, plan: &Plan) -> Result<Applied, AnyErr> {
    let mut out = Applied::default();
    let now: Option<String> = tx.query(&format!("{VERSION_SQL} for update"), &[&theme]).await?.first().map(|r| r.get(0));
    if now.as_deref() != Some(plan.version.as_str()) {
        out.stale = true;
        return Ok(out);
    }
    let prev_report = read_report(tx, theme).await?;
    let (prev_files, rolled_back) = previous(prev_report.as_ref());
    let existing: BTreeMap<String, String> = tx
        .query("select path, checksum from theme_file where theme_id = $1 and (path like 'sections/%.section' or path like 'parts/%.part')", &[&theme])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let mut ours: BTreeMap<String, String> = BTreeMap::new();
    let mut to_write: Vec<(&str, &str, &str)> = Vec::new();
    for (path, body) in &plan.files {
        let sum = checksum(body);
        match existing.get(path) {
            Some(cur) if *cur == sum => out.unchanged.push(path.clone()),
            Some(cur) if prev_files.get(path) != Some(cur) => {
                out.kept_edited.push(path.clone());
                continue;
            }
            _ => {
                to_write.push((path, body, "text/plain"));
                out.written.push(path.clone());
            }
        }
        ours.insert(path.clone(), sum);
    }
    upsert(tx, theme, &to_write).await?;
    // Ours from before, untouched since, and no longer wanted: the Liquid file draws again.
    out.removed = existing
        .iter()
        .filter(|(path, cur)| !plan.files.contains_key(*path) && is_converted_path(path) && prev_files.get(*path) == Some(*cur))
        .map(|(path, _)| path.clone())
        .collect();
    if !out.removed.is_empty() {
        tx.execute("delete from theme_file where theme_id = $1 and path = any($2)", &[&theme, &out.removed]).await?;
    }
    let mut report = plan.report.clone();
    report["files"] = json!(ours);
    report["rolled_back"] = json!(rolled_back);
    report["kept_edited"] = json!(out.kept_edited);
    let changed = !out.written.is_empty() || !out.removed.is_empty();
    let report_text = format!("{}\n", serde_json::to_string_pretty(&report)?);
    upsert(tx, theme, &[(REPORT_PATH, &report_text, "application/json")]).await?;
    if changed {
        bump(tx, theme).await?;
    }
    Ok(out)
}

/// Puts one section back on its Liquid file: deletes its `.section` row and remembers the
/// rollback in the report, so later runs leave it Liquid. True when there was a row.
pub async fn rollback_section(client: &deadpool_postgres::ClientWrapper, store: Uuid, theme: Uuid, kind: &str) -> Result<bool, AnyErr> {
    let tx = WTx::begin(client, store, None).await?;
    let out = rollback_in(&tx, theme, kind).await;
    match out {
        Ok(v) => {
            tx.commit().await?;
            Ok(v)
        }
        Err(e) => {
            tx.rollback().await;
            Err(e)
        }
    }
}

async fn rollback_in(tx: &WTx<'_>, theme: Uuid, kind: &str) -> Result<bool, AnyErr> {
    let path = format!("sections/{kind}.section");
    let gone = tx.execute("delete from theme_file where theme_id = $1 and path = $2", &[&theme, &path]).await? > 0;
    let mut report = read_report(tx, theme).await?.unwrap_or_else(|| json!({}));
    if let Some(files) = report.get_mut("files").and_then(Json::as_object_mut) {
        files.remove(&path);
    }
    let mut rolled: BTreeSet<String> = previous(Some(&report)).1;
    rolled.insert(kind.to_string());
    report["rolled_back"] = json!(rolled);
    let report_text = format!("{}\n", serde_json::to_string_pretty(&report)?);
    upsert(tx, theme, &[(REPORT_PATH, &report_text, "application/json")]).await?;
    bump(tx, theme).await?;
    Ok(gone)
}

/// The rolled-back sections in the theme's report (read-only).
pub async fn rolled_back(tx: &Tx<'_>, theme: Uuid) -> Result<BTreeSet<String>, AnyErr> {
    let rows = tx.query("select body from theme_file where theme_id = $1 and path = $2", &[&theme, &REPORT_PATH]).await?;
    let report: Option<Json> = rows.first().and_then(|r| serde_json::from_str(&r.get::<_, String>(0)).ok());
    Ok(previous(report.as_ref()).1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checksum_matches_core() {
        // packages/core checksumOf("hello"): sha256 hex, first 16 characters.
        assert_eq!(checksum("hello"), "2cf24dba5fb0a30e");
    }

    #[test]
    fn ids_are_v7_and_differ() {
        let (a, b) = (new_id(), new_id());
        assert_eq!(a.get_version_num(), 7);
        assert_ne!(a, b);
    }

    /// The whole job on a COPY of the local database (never the real one):
    ///
    ///   CONVERT_JOB_TEST_DB=postgres://app:app@localhost:5432/commerce_convert_test \
    ///     cargo test --bin storefront-rs job_on_test_copy -- --nocapture
    ///
    /// Refuses any URL that is not localhost or whose database name has no `_test`. Uses the
    /// Glide theme of the local Waimers store unless CONVERT_JOB_STORE / CONVERT_JOB_THEME say.
    #[test]
    fn job_on_test_copy() {
        let Ok(url) = std::env::var("CONVERT_JOB_TEST_DB") else { return };
        assert!(url.contains("@localhost:") || url.contains("@127.0.0.1:"), "local database only");
        assert!(url.rsplit('/').next().is_some_and(|db| db.contains("_test")), "a test copy only (name with _test)");
        let env = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.to_string());
        let store = Uuid::parse_str(&env("CONVERT_JOB_STORE", "01a291d0-7db4-7741-8351-91fff6736828")).unwrap();
        let theme = Uuid::parse_str(&env("CONVERT_JOB_THEME", "01a291d7-b94e-7090-826b-1c0dda70adfd")).unwrap();
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let mgr = deadpool_postgres::Manager::from_config(
                url.parse::<tokio_postgres::Config>().unwrap(),
                tokio_postgres::NoTls,
                deadpool_postgres::ManagerConfig { recycling_method: deadpool_postgres::RecyclingMethod::Fast },
            );
            let pool = deadpool_postgres::Pool::builder(mgr).max_size(1).build().unwrap();
            let client = pool.get().await.unwrap();
            // Reads run inside a store transaction (row-level security).
            let in_store = |sql: &'static str| {
                let client = &client;
                async move {
                    let tx = crate::pages::data::db::Tx::begin(client, store, None).await.unwrap();
                    let rows = tx.query(sql, &[&theme]).await.unwrap();
                    tx.end().await;
                    rows
                }
            };
            let version = || async { in_store(VERSION_SQL).await.first().map(|r| r.get::<_, String>(0)) };
            let check = |version: String, rolled: BTreeSet<String>| {
                let client = &client;
                async move {
                    let tx = crate::pages::data::db::Tx::begin(client, store, None).await.unwrap();
                    let checked = super::super::run::check_all(&tx, client, store, theme, None).await.unwrap();
                    tx.end().await;
                    plan(&checked, theme, &version, &rolled)
                }
            };
            let count = |sql: &'static str| async move { in_store(sql).await.len() };
            let body_of = |path: String| {
                let client = &client;
                async move {
                    let tx = crate::pages::data::db::Tx::begin(client, store, None).await.unwrap();
                    let rows = tx.query("select body from theme_file where theme_id = $1 and path = $2", &[&theme, &path]).await.unwrap();
                    tx.end().await;
                    rows.first().map(|r| r.get::<_, String>(0))
                }
            };
            let liquid_before = count("select 1 from theme_file where theme_id = $1 and path like 'sections/%.liquid'").await;

            // 1. First run writes every converted section and its parts, and moves the version.
            let v1 = version().await.expect("an imported theme");
            let p1 = check(v1.clone(), BTreeSet::new()).await;
            let sections = p1.files.keys().filter(|k| k.ends_with(".section")).count();
            assert!(sections > 50, "expected most sections to convert, got {sections}");
            let a1 = apply(&client, store, theme, &p1).await.unwrap();
            assert!(!a1.stale);
            assert_eq!(a1.written.len(), p1.files.len());
            assert_eq!(count("select 1 from theme_file where theme_id = $1 and (path like 'sections/%.section' or path like 'parts/%.part')").await, p1.files.len());
            assert_eq!(count("select 1 from theme_file where theme_id = $1 and path like 'sections/%.liquid'").await, liquid_before, "Liquid files stay");
            let v2 = version().await.unwrap();
            assert_ne!(v1, v2, "the storefront must reload the theme");
            let report: Json = serde_json::from_str(&body_of(REPORT_PATH.into()).await.unwrap()).unwrap();
            assert_eq!(report["files"].as_object().unwrap().len(), p1.files.len());

            // The storefront now draws those sections with the section engine.
            let tx = crate::pages::data::db::Tx::begin(&client, store, None).await.unwrap();
            let bundle = crate::liquid::theme::store::load_theme_bundle(&**client, theme).await.unwrap().unwrap();
            tx.end().await;
            let st = crate::jinja::theme::for_bundle(&bundle).expect("section theme");
            let first = p1.files.keys().find(|k| k.ends_with(".section")).unwrap().trim_start_matches("sections/").trim_end_matches(".section").to_string();
            assert!(st.has(&first));

            // 2. A plan made on the old version writes nothing (the theme changed meanwhile).
            let stale = apply(&client, store, theme, &p1).await.unwrap();
            assert!(stale.stale && stale.written.is_empty());

            // 3. Same theme again: nothing to write, the version stays.
            let p2 = check(v2.clone(), BTreeSet::new()).await;
            let a2 = apply(&client, store, theme, &p2).await.unwrap();
            assert!(a2.written.is_empty() && a2.removed.is_empty(), "{a2:?}");
            assert_eq!(version().await.unwrap(), v2);

            // 4. A converted file someone edited is theirs: never overwritten.
            let edited = format!("sections/{first}.section");
            let tx = WTx::begin(&client, store, None).await.unwrap();
            tx.execute("update theme_file set body = body || E'\\n{# mine #}', checksum = 'edited' where theme_id = $1 and path = $2", &[&theme, &edited]).await.unwrap();
            tx.commit().await.unwrap();
            let mut p3 = check(v2.clone(), BTreeSet::new()).await;
            p3.version = v2.clone();
            let a3 = apply(&client, store, theme, &p3).await.unwrap();
            assert_eq!(a3.kept_edited, vec![edited.clone()]);
            assert!(body_of(edited.clone()).await.unwrap().ends_with("{# mine #}"));

            // 5. A section that no longer passes loses its `.section` row (Liquid draws again).
            let v3 = version().await.unwrap();
            let mut p4 = check(v3.clone(), BTreeSet::new()).await;
            let dropped = p4.files.keys().filter(|k| k.ends_with(".section") && **k != edited).nth(1).unwrap().clone();
            p4.files.remove(&dropped);
            let a4 = apply(&client, store, theme, &p4).await.unwrap();
            assert_eq!(a4.removed, vec![dropped.clone()]);
            assert!(body_of(dropped).await.is_none());

            // 6. Rollback: the row goes and later runs leave the section on Liquid.
            let back = p4.files.keys().filter(|k| k.ends_with(".section") && **k != edited).nth(2).unwrap().clone();
            let kind = back.trim_start_matches("sections/").trim_end_matches(".section").to_string();
            assert!(rollback_section(&client, store, theme, &kind).await.unwrap());
            assert!(body_of(back.clone()).await.is_none());
            let tx = Tx::begin(&client, store, None).await.unwrap();
            let rolled = rolled_back(&tx, theme).await.unwrap();
            tx.end().await;
            assert!(rolled.contains(&kind));
            let v4 = version().await.unwrap();
            let p5 = check(v4, rolled).await;
            assert!(!p5.files.contains_key(&back));
            let a5 = apply(&client, store, theme, &p5).await.unwrap();
            assert!(!a5.written.contains(&back));
            println!("job on test copy: {} files first run; edited kept, removal, rollback all fine", p1.files.len());
        });
    }

    #[test]
    fn only_converted_paths_can_be_removed() {
        assert!(is_converted_path("sections/hero.section"));
        assert!(is_converted_path("parts/card.part"));
        assert!(!is_converted_path("sections/hero.liquid"));
        assert!(!is_converted_path(REPORT_PATH));
    }
}
