//! The full store export (`{store}-export`, `store-export` on RUST_WORKER_JOBS): `runStoreExport`
//! and `buildStoreExport` (packages/core/src/store-data/service.ts and export.ts), the job of
//! apps/worker/src/store-export.ts. Settings → General → "Your store's data" asks for one; this
//! builds it:
//! - every table with a `store_id` column (read from the catalogue, sorted) as
//!   `tables/<name>.ndjson`, one `row_to_json` row per line, then `README.txt`, `manifest.json`
//!   (row counts) and `store.json` (the store row), in one zip (deflate, level 6);
//! - secrets made safe as TS does: encrypted values become `[encrypted]`, values under a key named
//!   like a token, secret, password, passcode or hash become `[redacted]`; a customer's phone is
//!   decrypted (SETTINGS_SECRET and SETTINGS_SECRET_PREVIOUS);
//! - the zip stored at `stores/<id>/private/exports/<exportId>-<32 hex>.zip` in the store's own
//!   storage, through the TS render step (render/storage.ts), so the bucket code stays TS;
//! - the export row moved queued/failed → running → ready (key, size, counts, finished, expires in
//!   7 days), expired exports' files deleted on the way; a failure is written on the row (first
//!   500 characters) and the job fails, so BullMQ retries it.
//!
//! The rows are written byte for byte as TS writes them: each `row_to_json` row is read and
//! written with JS's own JSON rules (js_json.rs). The zip's own bytes differ from fflate's (the
//! compressor and the entry times), so `size_bytes` differs; the files inside are the same.

pub mod js_json;

use super::Ctx;
use crate::db::{with_store, Cached};
use crate::render::Renderer;
use chrono::{DateTime, Duration, Utc};
use futures_util::FutureExt;
use js_json::{Js, Obj};
use serde_json::{json, Value as Json};
use std::io::Write;
use std::sync::{Arc, OnceLock};
use tokio_postgres::types::Type;
use uuid::Uuid;

pub const STORE_EXPORT_QUEUE: &str = "{store}-export";
/// `STORE_EXPORT_TTL_DAYS`.
const TTL_DAYS: i64 = 7;
const ENCRYPTED: &str = "[encrypted]";
const REDACTED: &str = "[redacted]";

const README: &str = "Your store's data

This file has everything your store keeps, one file per kind of record:
products, orders, customers, discounts, pages and the rest.

- store.json: your store's own settings.
- tables/<name>.ndjson: one record per line. Open it in a text editor, or load
  it in a spreadsheet or database tool that reads JSON lines.
- manifest.json: how many records each file has, and when this was made.

Photos, videos and invoice PDFs are not inside this file. Each one is listed
with its web address in tables/media.ndjson and the related tables.

Passwords, payment keys and gift card codes are not included. They show as
[encrypted] or [redacted].
";

/// `SENSITIVE_KEY` (JS `/i` without `u`: ASCII case only).
fn sensitive_key(key: &str) -> bool {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r"(?i-u)(^|_)(token|secret|password|passcode)(_|$)|(^|_)hash$|^phone_index$").expect("regex")
    })
    .is_match(key)
}

fn is_encrypted(v: &[u16]) -> bool {
    let p = |s: &str| v.len() >= 3 && v[..3].iter().copied().eq(s.encode_utf16());
    p("v1.") || p("v2.")
}

/// `clean(value, key, phoneSecret)`: `ring` only for the customer table's own `phone`.
fn clean(v: Js, key: &[u16], ring: Option<&[String]>) -> Js {
    match v {
        Js::Str(s) => {
            let key_str = String::from_utf16_lossy(key);
            if let Some(ring) = ring {
                if key_str == "phone" && is_encrypted(&s) {
                    // decryptCustomerPhone: null on a key that does not open it.
                    return match crate::secrets::decrypt(&String::from_utf16_lossy(&s), ring) {
                        Ok(plain) => js_json::s(&plain),
                        Err(_) => js_json::s(ENCRYPTED),
                    };
                }
            }
            if is_encrypted(&s) {
                return js_json::s(ENCRYPTED);
            }
            if sensitive_key(&key_str) {
                return js_json::s(REDACTED);
            }
            Js::Str(s)
        }
        Js::Arr(a) => Js::Arr(a.into_iter().map(|x| clean(x, key, None)).collect()),
        Js::Obj(o) => {
            let mut out = Obj::new();
            for (k, x) in o.into_entries() {
                let x = clean(x, &k, None);
                out.set(k, x);
            }
            Js::Obj(out)
        }
        other => other,
    }
}

/// `redactRow(table, row, secret)`.
pub fn redact_row(table: &str, row: Obj, ring: &[String]) -> Js {
    let phone_ring = (table == "customer").then_some(ring);
    let mut out = Obj::new();
    for (k, v) in row.into_entries() {
        let v = clean(v, &k, phone_ring);
        out.set(k, v);
    }
    Js::Obj(out)
}

/// `String(value ?? '')` for the manifest's store slug and name.
fn js_string(v: Option<&Js>) -> String {
    match v {
        None | Some(Js::Null) => String::new(),
        Some(Js::Str(s)) => String::from_utf16_lossy(s),
        Some(Js::Bool(b)) => b.to_string(),
        Some(Js::Num(n)) => js_json::js_num(*n),
        Some(Js::Arr(a)) => a.iter().map(|x| if matches!(x, Js::Null) { String::new() } else { js_string(Some(x)) }).collect::<Vec<_>>().join(","),
        Some(Js::Obj(_)) => "[object Object]".into(),
    }
}

fn ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// `readRows`: `select row_to_json(t) as row from <table> t where t.<col> = $1`, each row parsed
/// as JS parses it. The parameter is bound as the column's type, as postgres.js does.
async fn read_rows(tx: &deadpool_postgres::Transaction<'_>, table: &str, col: &str, store: Uuid) -> anyhow::Result<Vec<Obj>> {
    let sql = format!("select row_to_json(t)::text as row from {} t where t.{col} = $1", ident(table));
    // rust-api-ok: one statement per store table, made from the catalogue; not worth caching
    let st = tx.prepare(&sql).await?;
    let ty = st.params().first().cloned().unwrap_or(Type::UUID);
    let rows = if ty == Type::UUID { tx.query(&st, &[&store]).await? } else { tx.query(&st, &[&store.to_string()]).await? };
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let text: String = r.get(0);
        match js_json::parse(&text)? {
            Js::Obj(o) => out.push(o),
            _ => anyhow::bail!("row_to_json gave a non-object"),
        }
    }
    Ok(out)
}

/// `listStoreTables(tx).tables`: every public table with a `store_id` column, sorted by name.
async fn store_tables(tx: &deadpool_postgres::Transaction<'_>) -> anyhow::Result<Vec<String>> {
    let rows = tx
        .q(
            "select c.relname::text as name
             from pg_class c
             join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
             where c.relkind = 'r'
               and exists (
                 select 1 from pg_attribute a
                 where a.attrelid = c.oid and a.attname = 'store_id' and not a.attisdropped
               )
             order by c.relname",
            &[],
        )
        .await?;
    Ok(rows.iter().map(|r| r.get(0)).collect())
}

/// What `buildStoreExport` makes: the files in zip order, and the counts.
pub struct Built {
    pub files: Vec<(String, Vec<u8>)>,
    pub table_count: i32,
    pub row_count: i64,
}

/// `toISOString()`.
fn iso(t: DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// `buildStoreExport(tx, storeId, { secret, now })` without the zip step.
pub async fn build(tx: &deadpool_postgres::Transaction<'_>, store: Uuid, ring: &[String], now: DateTime<Utc>) -> anyhow::Result<Built> {
    let store_row = read_rows(tx, "store", "id", store).await?.into_iter().next().ok_or_else(|| anyhow::anyhow!("store not found"))?;
    let tables = store_tables(tx).await?;
    let mut files = Vec::with_capacity(tables.len() + 3);
    let mut counts = Obj::new();
    let mut row_count: i64 = 0;
    for table in &tables {
        let rows = read_rows(tx, table, "store_id", store).await?;
        counts.set_str(table, Js::Num(rows.len() as f64));
        row_count += rows.len() as i64;
        let mut body = String::new();
        for r in rows {
            body.push_str(&js_json::stringify(&redact_row(table, r, ring)));
            body.push('\n');
        }
        files.push((format!("tables/{table}.ndjson"), body.into_bytes()));
    }
    let mut manifest = Obj::new();
    manifest.set_str("format", js_json::s("ndjson"));
    manifest.set_str("version", Js::Num(1.0));
    manifest.set_str("storeId", js_json::s(&store.to_string()));
    manifest.set_str("storeSlug", js_json::s(&js_string(store_row.get("slug"))));
    manifest.set_str("storeName", js_json::s(&js_string(store_row.get("name"))));
    manifest.set_str("exportedAt", js_json::s(&iso(now)));
    manifest.set_str("tables", Js::Obj(counts));
    files.push(("README.txt".into(), README.as_bytes().to_vec()));
    files.push(("manifest.json".into(), format!("{}\n", js_json::stringify_pretty(&Js::Obj(manifest))).into_bytes()));
    let store_json = js_json::stringify_pretty(&redact_row("store", store_row, ring));
    files.push(("store.json".into(), format!("{store_json}\n").into_bytes()));
    Ok(Built { files, table_count: tables.len() as i32, row_count })
}

/// `zipSync(files, { level: 6 })`: the files in order, deflated.
pub fn zip(files: &[(String, Vec<u8>)]) -> anyhow::Result<Vec<u8>> {
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).compression_level(Some(6));
    for (name, body) in files {
        w.start_file(name.as_str(), opts)?;
        w.write_all(body)?;
    }
    Ok(w.finish()?.into_inner())
}

/// `randomBytes(16).toString('hex')`.
fn random_hex() -> String {
    use aes_gcm::aead::rand_core::RngCore;
    let mut b = [0u8; 16];
    aes_gcm::aead::OsRng.fill_bytes(&mut b);
    hex::encode(b)
}

/// `message.slice(0, 500)`: 500 UTF-16 units, never half a character.
fn first_500(message: &str) -> String {
    let mut units = 0;
    message
        .chars()
        .take_while(|c| {
            units += c.len_utf16();
            units <= 500
        })
        .collect()
}

/// One storage call through the render step; its error is the provider's own message.
async fn storage(render: &Renderer, req: Json) -> anyhow::Result<()> {
    match render.queue_op(req, 600).await {
        Ok(_) => Ok(()),
        Err(e) => {
            let m = e.to_string();
            Err(anyhow::anyhow!("{}", m.strip_prefix("render step: ").unwrap_or(&m).to_string()))
        }
    }
}

/// The job: `{ storeId, exportId }`. Returns null like the TS processor.
pub async fn run(ctx: &Ctx, render: &Arc<Renderer>, data: &Json) -> anyhow::Result<Json> {
    let store_id = super::queue_workers::s(data, "storeId").to_string();
    let store: Uuid = store_id.parse()?;
    let export: Uuid = super::queue_workers::s(data, "exportId").parse()?;
    let started = with_store(&ctx.pool, &store_id, move |tx| {
        async move {
            let row = tx
                .q_opt(
                    "update store_export set status = 'running', error = null
                     where id = $1 and status in ('queued', 'failed') returning id",
                    &[&export],
                )
                .await?;
            Ok(row.is_some())
        }
        .boxed()
    })
    .await?;
    if !started {
        return Ok(Json::Null); // already built (a retried job) or gone with its store
    }
    match build_and_store(ctx, render, &store_id, store, export).await {
        Ok(()) => Ok(Json::Null),
        Err(e) => {
            let message = e.to_string();
            let error = first_500(&message);
            let finished = super::prune::js_now();
            with_store(&ctx.pool, &store_id, move |tx| {
                async move {
                    tx.exec("update store_export set status = 'failed', error = $1, finished_at = $2 where id = $3", &[&error, &finished, &export]).await?;
                    Ok(())
                }
                .boxed()
            })
            .await?;
            Err(e)
        }
    }
}

async fn build_and_store(ctx: &Ctx, render: &Arc<Renderer>, store_id: &str, store: Uuid, export: Uuid) -> anyhow::Result<()> {
    let ring = crate::secrets::keyring_from_env();
    let now = super::prune::js_now();
    let (key, size, tables, rows) = {
        let (render, sid) = (render.clone(), store_id.to_string());
        with_store(&ctx.pool, store_id, move |tx| {
            async move {
                let built = build(tx, store, &ring, now).await?;
                let bytes = zip(&built.files)?;
                drop(built.files);
                let key = format!("stores/{store}/private/exports/{export}-{}.zip", random_hex());
                // The provider reads the zip from a file: no big JSON line to the render step.
                let path = std::env::temp_dir().join(format!("wrs-store-export-{export}-{}.zip", random_hex()));
                std::fs::write(&path, &bytes)?;
                let put = storage(&render, json!({ "op": "storagePut", "storeId": sid, "key": key, "file": path.to_string_lossy(), "contentType": "application/zip" })).await;
                let _ = std::fs::remove_file(&path);
                put?;
                Ok((key, bytes.len() as i32, built.table_count, built.row_count as i32))
            }
            .boxed()
        })
        .await?
    };
    let (render, sid) = (render.clone(), store_id.to_string());
    with_store(&ctx.pool, store_id, move |tx| {
        async move {
            let finished = super::prune::js_now();
            let expires = finished + Duration::milliseconds(TTL_DAYS * 86_400_000);
            tx.exec(
                "update store_export set status = 'ready', key = $1, size_bytes = $2, table_count = $3, row_count = $4,
                 finished_at = $5, expires_at = $6 where id = $7",
                &[&key, &size, &tables, &rows, &finished, &expires, &export],
            )
            .await?;
            // purgeExpiredExports: the files of exports past their expiry; the rows stay.
            let expired = tx.q("select id, key from store_export where key is not null and expires_at < $1", &[&finished]).await?;
            for e in expired {
                let (id, old): (Uuid, Option<String>) = (e.get(0), e.get(1));
                if let Some(old) = old.filter(|k| !k.is_empty()) {
                    storage(&render, json!({ "op": "storageDelete", "storeId": sid, "key": old })).await?;
                }
                tx.exec("update store_export set key = null where id = $1", &[&id]).await?;
            }
            Ok(())
        }
        .boxed()
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(text: &str) -> Obj {
        match js_json::parse(text).unwrap() {
            Js::Obj(o) => o,
            _ => unreachable!(),
        }
    }

    #[test]
    fn redacts_as_ts() {
        let ring = vec!["x".repeat(32)];
        let phone = crate::secrets::encrypt("+91 98765 43210", &ring[0]).unwrap();
        let other = crate::secrets::encrypt("+1", "another key that does not open it").unwrap();
        let text = format!(
            r#"{{"id":"c1","phone":"{phone}","phone_index":"abc","api_token":"t","tokens":"kept","secret":["a",{{"x":"y"}}],"password_hash":"h","hash":"h","code":"v2.x","meta":{{"Secret":"s","list":["a","v1.b"],"n":1,"refresh_token":null}},"secrets":["a",{{"x":"y"}}]}}"#
        );
        let out = js_json::stringify(&redact_row("customer", row(&text), &ring));
        assert_eq!(
            out,
            r#"{"id":"c1","phone":"+91 98765 43210","phone_index":"[redacted]","api_token":"[redacted]","tokens":"kept","secret":["[redacted]",{"x":"y"}],"password_hash":"[redacted]","hash":"[redacted]","code":"[encrypted]","meta":{"Secret":"[redacted]","list":["a","[encrypted]"],"n":1,"refresh_token":null},"secrets":["a",{"x":"y"}]}"#
        );
        // A phone the key does not open, and a phone outside the customer table.
        let out = js_json::stringify(&redact_row("customer", row(&format!(r#"{{"phone":"{other}"}}"#)), &ring));
        assert_eq!(out, r#"{"phone":"[encrypted]"}"#);
        let out = js_json::stringify(&redact_row("address", row(&format!(r#"{{"phone":"{phone}"}}"#)), &ring));
        assert_eq!(out, r#"{"phone":"[encrypted]"}"#);
    }

    #[test]
    fn sensitive_keys_ascii_only() {
        for k in ["token", "TOKEN", "api_token", "token_x", "a_secret_b", "password", "passcode", "hash", "x_hash", "phone_index"] {
            assert!(sensitive_key(k), "{k}");
        }
        for k in ["tokens", "mytoken", "hashed", "hash_x", "phone_index_x", "ſecret", "\u{212a}"] {
            assert!(!sensitive_key(k), "{k}");
        }
    }

    #[test]
    fn slices_errors_like_js() {
        assert_eq!(first_500(&"a".repeat(600)).len(), 500);
        let s = format!("{}😀b", "a".repeat(499));
        assert_eq!(first_500(&s), "a".repeat(499));
    }

    #[test]
    fn zips_in_order() {
        let files = vec![("tables/a.ndjson".to_string(), b"{}\n".to_vec()), ("README.txt".to_string(), README.as_bytes().to_vec())];
        let bytes = zip(&files).unwrap();
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        assert_eq!(z.len(), 2);
        assert_eq!(z.by_index(0).unwrap().name().unwrap(), "tables/a.ndjson");
        let mut out = String::new();
        std::io::Read::read_to_string(&mut z.by_index(1).unwrap(), &mut out).unwrap();
        assert_eq!(out, README);
    }
}
