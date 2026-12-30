//! `purchaseDocuments.upload` (30 Dec; routers/purchase-documents.ts → core
//! inventory/documents.ts `uploadPurchaseDocument`): a supplier or import document stored
//! privately in the store's bucket and recorded, waiting to be read.
//!
//! The file comes as oRPC multipart (`main.rs` `rpc_upload` → `rpc::multipart_input`), so the
//! input holds it as a `rpc::FILE_KEY` object (name, type, size, bytes). In TS's order:
//! - the Zod checks (optional uuids, the kind, a file of 1 byte to 15 MB, exactly one owner):
//!   anything refused hands back, so TS gives its own 400;
//! - `DOC_TYPE` for anything but PDF, JPG or PNG (by the type the browser sent, lower-cased);
//! - the owner read under RLS: `PO_NOT_FOUND` / `SHIPMENT_NOT_FOUND`;
//! - the row (`pending`), then the file PUT to `stores/<store>/private/purchase-documents/<id>.<ext>`
//!   in the store's S3/R2 bucket (`storage.rs`, as `documentStorage` resolves it). A failed PUT
//!   answers 500 and the row rolls back, as in TS.
//! - Answer `{ id, status }`; the activity row records the input with the file as `{ file: name }`
//!   (`scrubAudit` on a `File`).
//!
//! Hands back: the local upload folder (TS writes its own disk; the row is rolled back first),
//! a file name `slice(0, 120)` would cut inside a surrogate pair.
use super::kit_writes_a::back;
use super::kit_writes_c::inventory_error;
use super::writes::{record_change, NEW_ID_SQL};
use super::{query_one_c, query_opt_c, In, Spec, R};
use crate::rpc::{Out, RpcError, FILE_KEY, V};
use crate::Ctx;
use serde_json::{Map, Value};
use uuid::Uuid;

pub const ROUTES: &[(&str, Spec)] = &[("purchaseDocuments.upload", Spec { required: Some("inventory.write"), any: &[], write: true })];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "purchaseDocuments.upload" => upload(ctx, i).await,
        _ => return None,
    })
}

/// `PURCHASE_DOCUMENT_KINDS`.
const KINDS: [&str; 6] = ["supplier_invoice", "bill_of_entry", "freight_bill", "cha_bill", "bank_advice", "other"];
/// `PURCHASE_DOCUMENT_MAX_BYTES`.
const MAX_BYTES: u64 = 15 * 1024 * 1024;

fn zod(why: &str) -> Out {
    back(format!("input: {why} (TS gives the Zod error)"))
}

/// `PURCHASE_DOCUMENT_TYPES[mime]`.
fn ext_of(mime: &str) -> Option<&'static str> {
    match mime {
        "application/pdf" => Some("pdf"),
        "image/jpeg" => Some("jpg"),
        "image/png" => Some("png"),
        _ => None,
    }
}

/// `z.uuid().optional()`: absent is fine, anything else must be a uuid string.
fn opt_uuid(o: &Map<String, Value>, k: &str) -> R<Option<String>> {
    match o.get(k) {
        None => Ok(None),
        Some(Value::String(s)) if super::kit_writes_a::is_uuid(s) => Ok(Some(s.clone())),
        Some(_) => Err(zod(k)),
    }
}

/// `cleanName(name, ext)`: `/[\\/:*?"<>|\p{Cc}]+/gu` → one space, trimmed, the first 120 UTF-16
/// units, else `document.<ext>`.
pub(super) fn clean_name(name: &str, ext: &str) -> R<String> {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r#"[\\/:*?"<>|\p{Cc}]+"#).expect("re"));
    let replaced = re.replace_all(name, " ");
    let trimmed = super::input::js_trim(&replaced);
    let units: Vec<u16> = trimmed.encode_utf16().collect();
    let base = if units.len() > 120 {
        String::from_utf16(&units[..120]).map_err(|_| back("file name cut inside a surrogate pair (TS keeps half of it)"))?
    } else {
        trimmed.to_string()
    };
    Ok(if base.is_empty() { format!("document.{ext}") } else { base })
}

async fn upload(ctx: &Ctx<'_>, i: In) -> R<V> {
    use base64::Engine;
    let Value::Object(o) = i.raw() else { return Err(zod("not an object")) };
    let po = opt_uuid(o, "purchaseOrderId")?;
    let shipment = opt_uuid(o, "inboundShipmentId")?;
    let kind = match o.get("kind") {
        Some(Value::String(k)) if KINDS.contains(&k.as_str()) => k.clone(),
        _ => return Err(zod("kind")),
    };
    let Some(file) = o.get("file").and_then(|f| f.get(FILE_KEY)) else { return Err(zod("file is not a File")) };
    let name = file.get("name").and_then(Value::as_str).unwrap_or_default().to_string();
    let ftype = file.get("type").and_then(Value::as_str).unwrap_or_default().to_string();
    let size = file.get("size").and_then(Value::as_u64).unwrap_or(0);
    if size == 0 || size > MAX_BYTES {
        return Err(zod("file size"));
    }
    // `.refine`: exactly one owner (an empty string never passes z.uuid()).
    if po.is_some() == shipment.is_some() {
        return Err(zod("one owner"));
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(file.get("b64").and_then(Value::as_str).unwrap_or_default()).map_err(|_| back("file bytes"))?;
    if bytes.len() as u64 != size {
        return Err(back("file size disagrees"));
    }

    let mime = ftype.to_lowercase();
    let Some(ext) = ext_of(&mime) else { return Err(inventory_error("DOC_TYPE", "Upload a PDF, JPG or PNG file")) };
    // `assertDocumentOwner`, under RLS.
    match (&po, &shipment) {
        (Some(p), _) => {
            let id: Uuid = p.parse().map_err(|_| zod("purchaseOrderId"))?;
            if query_opt_c(ctx, r#"select "id" from "purchase_order" where "purchase_order"."id" = $1"#, &[&id]).await?.is_none() {
                return Err(inventory_error("PO_NOT_FOUND", "Purchase order not found"));
            }
        }
        (None, Some(s)) => {
            let id: Uuid = s.parse().map_err(|_| zod("inboundShipmentId"))?;
            if query_opt_c(ctx, r#"select "id" from "inbound_shipment" where "inbound_shipment"."id" = $1"#, &[&id]).await?.is_none() {
                return Err(inventory_error("SHIPMENT_NOT_FOUND", "Inbound shipment not found"));
            }
        }
        (None, None) => return Err(zod("one owner")),
    }
    let file_name = clean_name(&name, ext)?;
    let store_id = ctx.scope.member.store_id;
    let id: Uuid = query_one_c(ctx, &format!("select {NEW_ID_SQL}"), &[]).await?.get(0);
    let key = format!("stores/{store_id}/private/purchase-documents/{id}.{ext}");
    let po_id: Option<Uuid> = po.as_deref().map(str::parse).transpose().map_err(|_| zod("purchaseOrderId"))?;
    let ship_id: Option<Uuid> = shipment.as_deref().map(str::parse).transpose().map_err(|_| zod("inboundShipmentId"))?;
    let size_i32 = size as i32;
    let row = query_one_c(
        ctx,
        r#"insert into "purchase_document" ("id", "store_id", "purchase_order_id", "inbound_shipment_id", "kind", "file_key", "file_name", "mime_type", "size_bytes", "uploaded_by") values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning "id", "status""#,
        &[&id, &store_id, &po_id, &ship_id, &kind, &key, &file_name, &mime, &size_i32, &ctx.session.user_id],
    )
    .await?;
    let status: String = row.get(1);
    // After the insert: a storage failure throws and the row rolls back with it.
    let provider = super::storage::provider_for(ctx).await?;
    if matches!(provider, super::storage::Provider::Local { .. }) {
        return Err(back("local storage write (TS writes its own folder)"));
    }
    if let Err(e) = provider.put(&key, &bytes, &mime).await {
        // TS: the SDK's error is thrown (500); here the reason stays in the log.
        if let Out::Fallback(why) = &e {
            eprintln!("api-rs purchaseDocuments.upload: {why}");
        }
        return Err(Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error")));
    }
    let out = V::obj().set("id", id.to_string()).set("status", status).build();
    // What `scrubAudit` keeps of the input: the file as its name, the schema's keys only.
    let mut logged = Map::new();
    for (k, v) in o {
        match k.as_str() {
            "purchaseOrderId" | "inboundShipmentId" | "kind" => {
                logged.insert(k.clone(), v.clone());
            }
            "file" => {
                logged.insert(k.clone(), serde_json::json!({ "file": name }));
            }
            _ => {}
        }
    }
    record_change(ctx, "purchaseDocuments.upload", &In::new(Value::Object(logged)), &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn name(n: &str, ext: &str) -> String {
        clean_name(n, ext).unwrap_or_else(|_| panic!("handed back"))
    }

    #[test]
    fn purchase_upload_clean_name() {
        assert_eq!(name("BoE: 12/2026 \"final\".pdf", "pdf"), "BoE  12 2026  final .pdf");
        assert_eq!(name("a\u{0}\u{1f}\u{7f}\u{9f}b", "pdf"), "a b");
        assert_eq!(name(" \u{1}|/ ", "png"), "document.png");
        assert_eq!(name(&"x".repeat(130), "pdf"), "x".repeat(120));
        assert_eq!(name(&format!("{}😀", "x".repeat(118)), "pdf"), format!("{}😀", "x".repeat(118)));
        assert!(clean_name(&format!("{}😀", "x".repeat(119)), "pdf").is_err());
        assert_eq!(name("  inv.PDF  ", "pdf"), "inv.PDF");
    }

    #[test]
    fn purchase_upload_types() {
        assert_eq!(ext_of("application/pdf"), Some("pdf"));
        assert_eq!(ext_of(&"IMAGE/JPEG".to_lowercase()), Some("jpg"));
        assert_eq!(ext_of("image/webp"), None);
        assert_eq!(ext_of("application/octet-stream"), None);
    }
}
