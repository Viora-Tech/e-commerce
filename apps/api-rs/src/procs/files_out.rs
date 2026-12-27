//! File answers shared by the download procedures (files_gst.rs, files_misc.rs): zip archives
//! (`zip`), merged PDFs (`lopdf`), `JSON.stringify(v, null, 2)` as JS prints it, and the JS number
//! text the CSVs and notes print. Crates OK'd by the owner on 26 Dec 2026.
//!
//! Parity is by content, not bytes (the harness reads both answers back): a zip's file names and
//! each file's contents, a PDF's page count and text, an xlsx's sheet names and cell values.
use super::R;
use crate::rpc::Out;
use serde_json::Value;
use std::io::{Cursor, Write};

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// One zip entry: its name, its bytes and whether it is compressed (fflate `level: 0` stores).
pub(super) struct Entry {
    pub name: String,
    pub bytes: Vec<u8>,
    pub deflate: bool,
}

/// `zipSync(entries)`: the entries in order. A name used twice (a JS object would keep the last
/// one) hands back.
pub(super) fn zip(entries: &[Entry]) -> R<Vec<u8>> {
    let mut seen = std::collections::HashSet::new();
    for e in entries {
        if !seen.insert(e.name.as_str()) {
            return Err(back("a zip entry name used twice (the JS object keeps the last)"));
        }
    }
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for e in entries {
        let method = if e.deflate { zip::CompressionMethod::Deflated } else { zip::CompressionMethod::Stored };
        let opts = zip::write::SimpleFileOptions::default().compression_method(method).large_file(e.bytes.len() >= u32::MAX as usize);
        w.start_file(e.name.as_str(), opts).map_err(|err| back(format!("zip: {err}")))?;
        w.write_all(&e.bytes).map_err(|err| back(format!("zip: {err}")))?;
    }
    let cur = w.finish().map_err(|err| back(format!("zip: {err}")))?;
    Ok(cur.into_inner())
}

/// `zipFiles` (invoices render.ts): names cleaned of `/:*?"<>|`, a repeated name numbered
/// `-2`, `-3` before `.pdf`; stored, not compressed (PDFs are compressed already).
pub(super) fn zip_files(files: Vec<(String, Vec<u8>)>) -> R<Vec<u8>> {
    let bad = regex::Regex::new(r#"[/:*?"<>|]+"#).expect("re");
    let mut used: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut entries = Vec::with_capacity(files.len());
    for (name, bytes) in files {
        let base = bad.replace_all(&name, "-").to_string();
        let n = *used.get(&base).unwrap_or(&0);
        used.insert(base.clone(), n + 1);
        let name = if n == 0 {
            base
        } else if let Some(stem) = base.strip_suffix(".pdf") {
            format!("{stem}-{}.pdf", n + 1)
        } else {
            format!("{base}-{}", n + 1)
        };
        entries.push(Entry { name, bytes, deflate: false });
    }
    zip(&entries)
}

/// A page attribute the page inherits from its page tree (`MediaBox`, `Resources`, ...).
fn inherited(doc: &lopdf::Document, page: lopdf::ObjectId, key: &[u8]) -> Option<lopdf::Object> {
    let mut cur = page;
    let mut seen = std::collections::HashSet::new();
    loop {
        if !seen.insert(cur) {
            return None;
        }
        let node = doc.get_dictionary(cur).ok()?;
        if let Ok(v) = node.get(key) {
            match doc.dereference(v) {
                Ok((_, lopdf::Object::Null)) | Err(_) => {}
                Ok(_) => return Some(v.clone()),
            }
        }
        cur = node.get(b"Parent").ok()?.as_reference().ok()?;
    }
}

/// `mergePdfs`: one PDF holding every page of `files`, in order (pdf-lib `copyPages`). Each
/// source's page attributes are written onto its pages, its objects renumbered past the ones
/// before it, and one new page tree and catalog made. A file lopdf cannot read hands back.
pub(super) fn merge_pdfs(files: &[Vec<u8>]) -> R<Vec<u8>> {
    use lopdf::{Dictionary, Document, Object};
    if files.is_empty() {
        return Err(back("mergePdfs needs at least one PDF"));
    }
    let mut out = Document::with_version("1.7");
    let mut pages: Vec<(lopdf::ObjectId, Dictionary)> = vec![];
    let mut next_id = 1u32;
    for bytes in files {
        let mut doc = Document::load_mem(bytes).map_err(|e| back(format!("a stored PDF lopdf cannot read: {e}")))?;
        for page in doc.get_pages().into_values() {
            let mut d = doc.get_dictionary(page).map_err(|e| back(format!("pdf page: {e}")))?.clone();
            let media = inherited(&doc, page, b"MediaBox").ok_or_else(|| back("a PDF page without a MediaBox"))?;
            let crop = inherited(&doc, page, b"CropBox").unwrap_or_else(|| media.clone());
            let res = inherited(&doc, page, b"Resources").unwrap_or_else(|| Object::Dictionary(Dictionary::new()));
            let rot = inherited(&doc, page, b"Rotate").unwrap_or(Object::Integer(0));
            d.set("MediaBox", media);
            d.set("CropBox", crop);
            d.set("Resources", res);
            d.set("Rotate", rot);
            doc.objects.insert(page, Object::Dictionary(d));
        }
        doc.renumber_objects_with(next_id);
        next_id = doc.max_id + 1;
        // get_pages is keyed by page number: the pages in reading order.
        let order: Vec<lopdf::ObjectId> = doc.get_pages().into_values().collect();
        for id in &order {
            let d = doc.get_dictionary(*id).map_err(|e| back(format!("pdf page: {e}")))?.clone();
            pages.push((*id, d));
        }
        let page_ids: std::collections::HashSet<lopdf::ObjectId> = order.into_iter().collect();
        for (id, obj) in doc.objects {
            if page_ids.contains(&id) {
                continue;
            }
            match obj.type_name().unwrap_or(b"") {
                b"Catalog" | b"Pages" | b"Page" | b"Outlines" | b"Outline" => {}
                _ => {
                    out.objects.insert(id, obj);
                }
            }
        }
    }
    let pages_id = (next_id, 0);
    let catalog_id = (next_id + 1, 0);
    let mut kids = Vec::with_capacity(pages.len());
    let count = pages.len() as i64;
    for (id, mut d) in pages {
        d.set("Parent", Object::Reference(pages_id));
        out.objects.insert(id, Object::Dictionary(d));
        kids.push(Object::Reference(id));
    }
    let mut tree = Dictionary::new();
    tree.set("Type", Object::Name(b"Pages".to_vec()));
    tree.set("Kids", Object::Array(kids));
    tree.set("Count", Object::Integer(count));
    out.objects.insert(pages_id, Object::Dictionary(tree));
    let mut cat = Dictionary::new();
    cat.set("Type", Object::Name(b"Catalog".to_vec()));
    cat.set("Pages", Object::Reference(pages_id));
    out.objects.insert(catalog_id, Object::Dictionary(cat));
    out.trailer.set("Root", Object::Reference(catalog_id));
    out.max_id = next_id + 1;
    let mut buf = Vec::new();
    out.save_to(&mut buf).map_err(|e| back(format!("pdf save: {e}")))?;
    Ok(buf)
}

/// A JS number as `String(n)` prints it, for the values these files hold (rates, quantities,
/// amounts): whole numbers bare, else Rust's shortest round-trip digits (the same as JS's for
/// numbers between 1e-6 and 1e21). Anything outside that range hands back.
pub(super) fn js_num(n: f64) -> R<String> {
    if !n.is_finite() {
        return Err(back("a number JS prints as NaN or Infinity"));
    }
    if n == 0.0 {
        return Ok("0".into());
    }
    let a = n.abs();
    if !(1e-6..1e21).contains(&a) {
        return Err(back("a number JS prints with an exponent"));
    }
    if n.fract() == 0.0 {
        return Ok(format!("{}", n as i64));
    }
    Ok(format!("{n}"))
}

/// A JSON number as `JSON.stringify` prints it.
fn json_num(n: &serde_json::Number) -> R<String> {
    const SAFE: u64 = 9_007_199_254_740_992;
    if let Some(i) = n.as_i64() {
        if i.unsigned_abs() <= SAFE {
            return Ok(i.to_string());
        }
    } else if let Some(u) = n.as_u64() {
        if u <= SAFE {
            return Ok(u.to_string());
        }
    }
    js_num(n.as_f64().ok_or_else(|| back("a JSON number"))?)
}

/// JS own-key order: integer-like keys (canonical array indices) ascending first, then the rest in
/// insertion order.
fn js_keys(m: &serde_json::Map<String, Value>) -> Vec<&String> {
    let index = |k: &str| -> Option<u32> {
        if k == "0" {
            return Some(0);
        }
        if k.is_empty() || k.starts_with('0') || !k.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        k.parse::<u32>().ok().filter(|n| *n < u32::MAX)
    };
    let mut ints: Vec<(&String, u32)> = m.keys().filter_map(|k| index(k).map(|n| (k, n))).collect();
    ints.sort_by_key(|x| x.1);
    let mut out: Vec<&String> = ints.into_iter().map(|x| x.0).collect();
    out.extend(m.keys().filter(|k| index(k).is_none()));
    out
}

fn str_json(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

/// `JSON.stringify(v, null, 2)`.
pub(super) fn pretty(v: &Value) -> R<String> {
    let mut out = String::new();
    write_pretty(v, 0, &mut out)?;
    Ok(out)
}

fn write_pretty(v: &Value, depth: usize, out: &mut String) -> R<()> {
    let pad = |d: usize| "  ".repeat(d);
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => out.push_str(&json_num(n)?),
        Value::String(s) => out.push_str(&str_json(s)),
        Value::Array(a) if a.is_empty() => out.push_str("[]"),
        Value::Array(a) => {
            out.push_str("[\n");
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push_str(",\n");
                }
                out.push_str(&pad(depth + 1));
                write_pretty(x, depth + 1, out)?;
            }
            out.push('\n');
            out.push_str(&pad(depth));
            out.push(']');
        }
        Value::Object(m) if m.is_empty() => out.push_str("{}"),
        Value::Object(m) => {
            out.push_str("{\n");
            for (i, k) in js_keys(m).into_iter().enumerate() {
                if i > 0 {
                    out.push_str(",\n");
                }
                out.push_str(&pad(depth + 1));
                out.push_str(&str_json(k));
                out.push_str(": ");
                write_pretty(&m[k.as_str()], depth + 1, out)?;
            }
            out.push('\n');
            out.push_str(&pad(depth));
            out.push('}');
        }
    }
    Ok(())
}

/// An Excel date serial for a UTC-midnight day (write-excel-file: days since 1899-12-30).
pub(super) fn excel_day(d: chrono::NaiveDate) -> f64 {
    let base = chrono::NaiveDate::from_ymd_opt(1899, 12, 30).expect("epoch");
    (d - base).num_days() as f64
}
