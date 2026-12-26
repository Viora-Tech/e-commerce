//! GST invoices app file downloads (unswept): `gstInvoices.gstr1` (the GSTR-1 CSVs as a zip,
//! invoices gstr1.ts `buildGstr1` + plugin reports.ts `gstr1Inputs`), `gstInvoices.returns.
//! salesRegister` (the CA's xlsx, plugin sales-register.ts + sales-register-xlsx.ts), and the
//! stored-PDF answers of `gstInvoices.download`, `bulkDownload` (zip) and `bulkPrint` (merged).
//!
//! Hands back before any write: a PDF that is not stored yet (TS draws it with react-pdf and
//! stores it: fonts, Devanagari and layout are not copied here), storage that is the local
//! folder, a sales register month whose numbering note could print (a series carried over from a
//! previous system this financial year), and anything whose reading order TS decides by row order
//! (two documents at one date and number, two at one issue instant in a bulk selection).
use super::files_out::{excel_day, js_num, zip_files};
use super::kit_writes_a::parse_in;
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::collate::locale_cmp;
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde_json::{json, Value};
use std::cmp::Ordering;

const BRAND: &str = "Koomerce";
/// `B2CL_THRESHOLD_PAISE`: ₹1 lakh.
const B2CL_THRESHOLD_PAISE: i64 = 10_000_000;
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG_MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn missing(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

fn installed_first() -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install the GST invoices app first"))
}

// ---- shared readers ----------------------------------------------------------------------------

/// `DocumentSnapshotSchema.parse`: a snapshot TS would throw on hands back.
fn snapshot(raw: &Value) -> R<Value> {
    match super::zparse::safe_parse(zprog!("document_snapshot"), raw) {
        Ok(Some(v)) => Ok(v),
        _ => Err(back("a stored snapshot DocumentSnapshotSchema refuses (TS throws)")),
    }
}

fn int(v: &Value, k: &str) -> R<i64> {
    v.get(k).and_then(Value::as_i64).ok_or_else(|| back(format!("snapshot {k}")))
}

fn num(v: &Value, k: &str) -> R<f64> {
    v.get(k).and_then(Value::as_f64).ok_or_else(|| back(format!("snapshot {k}")))
}

fn text_at<'a>(v: &'a Value, ptr: &str) -> Option<&'a str> {
    v.pointer(ptr).and_then(Value::as_str)
}

/// `new Date(text)` for the ISO forms the snapshots hold; anything else hands back.
fn js_date(text: &str) -> R<DateTime<Utc>> {
    let iso = regex::Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?Z$").expect("iso");
    let day = regex::Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$").expect("day");
    if iso.is_match(text) {
        return DateTime::parse_from_rfc3339(text).map(|d| d.with_timezone(&Utc)).map_err(|_| back("a date JS reads differently"));
    }
    if day.is_match(text) {
        return NaiveDate::parse_from_str(text, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(0, 0, 0)).map(|d| d.and_utc()).ok_or_else(|| back("a date JS reads differently"));
    }
    Err(back("a date text only JS's Date parser reads"))
}

/// `wallClock(at)` (IST) as a calendar day.
fn ist_day(at: DateTime<Utc>) -> NaiveDate {
    (at + Duration::minutes(330)).date_naive()
}

/// `05-Sep-2026` (the offline tool's and the CA's date format), IST.
fn dd_mon_yyyy(at: DateTime<Utc>) -> String {
    let d = ist_day(at);
    format!("{:02}-{}-{}", chrono::Datelike::day(&d), MONTHS[chrono::Datelike::month0(&d) as usize], chrono::Datelike::year(&d))
}

/// `(p / 100).toFixed(2)` for whole paise.
fn amount(p: i64) -> String {
    let sign = if p < 0 { "-" } else { "" };
    format!("{sign}{}.{:02}", p.unsigned_abs() / 100, p.unsigned_abs() % 100)
}

/// `documentSeriesKey`.
fn series_key(series_id: Option<&str>, kind: &str, source: &str, number: Option<&str>) -> String {
    if let Some(s) = series_id.filter(|s| !s.is_empty()) {
        return s.to_string();
    }
    if let Some(n) = number.filter(|n| source == "external" && !n.is_empty()) {
        let stem = regex::Regex::new(r"[0-9]+$").expect("digits").replace(n, "").to_string();
        return format!("{stem}… (outside {BRAND})");
    }
    kind.to_string()
}

/// `documentIssuer(gst)`'s GSTIN: the registration by id (cancelled too), else the default one;
/// None without a registration.
async fn issuer_gstin(ctx: &Ctx<'_>, gst: Option<uuid::Uuid>) -> R<Option<String>> {
    let Some(g) = gst else { return Ok(None) };
    // rust-api-ok: one registration by id or the default
    let sel = r#"select "gst_registration"."gstin" from "gst_registration" inner join "business" on "business"."id" = "gst_registration"."business_id""#;
    if let Some(r) = query_opt_c(ctx, &format!(r#"{sel} where "gst_registration"."id" = $1"#), &[&g]).await? {
        return Ok(Some(r.get(0)));
    }
    let rows = query_c(ctx, &format!(r#"{sel} where "gst_registration"."is_default" = true limit 2"#), &[]).await?;
    if rows.len() > 1 {
        return Err(back("two default GST registrations"));
    }
    Ok(rows.first().map(|r| r.get(0)))
}

/// `periodRange`: the month in IST as instants.
fn period_range(period: &str) -> R<(DateTime<Utc>, DateTime<Utc>, i32, u32)> {
    let y: i32 = period.get(..4).and_then(|s| s.parse().ok()).ok_or_else(|| back("period"))?;
    let m: u32 = period.get(5..7).and_then(|s| s.parse().ok()).ok_or_else(|| back("period"))?;
    let first = |y: i32, m: u32| NaiveDate::from_ymd_opt(y, m, 1).and_then(|d| d.and_hms_opt(0, 0, 0)).map(|d| d.and_utc() - Duration::minutes(330));
    let from = first(y, m).ok_or_else(|| back("period"))?;
    let to = (if m == 12 { first(y + 1, 1) } else { first(y, m + 1) }).ok_or_else(|| back("period"))?;
    Ok((from, to, y, m))
}

/// JS default sort (UTF-16 code units).
fn utf16_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

// ---- GSTR-1 (gstr1.ts) -------------------------------------------------------------------------

struct Tax {
    rate: f64,
    taxable: i64,
}

#[derive(Clone)]
struct Line {
    hsn: String,
    quantity: i64,
    rate: f64,
    taxable: i64,
    cgst: i64,
    sgst: i64,
    igst: i64,
    charge: bool,
}

struct Exp {
    wpay: bool,
    port: Option<String>,
    sb_number: Option<String>,
    sb_date: Option<String>,
}

struct GInv {
    number: String,
    issued_at: DateTime<Utc>,
    buyer_name: String,
    buyer_gstin: Option<String>,
    /// `${gstCode}-${name}`, or "" without a place of supply.
    pos: String,
    inter: bool,
    total: i64,
    tax: Vec<Tax>,
    lines: Vec<Line>,
    export: Option<Exp>,
}

struct GNote {
    number: String,
    issued_at: DateTime<Utc>,
    invoice: GInv,
    total: i64,
    tax: Vec<Tax>,
    lines: Vec<Line>,
}

struct GDoc {
    kind: String,
    series: String,
    number: String,
    seq: i32,
    cancelled: bool,
}

fn taxes(v: &Value) -> R<Vec<Tax>> {
    v.as_array().ok_or_else(|| back("snapshot taxSummary"))?.iter().map(|r| Ok(Tax { rate: num(r, "ratePercent")?, taxable: int(r, "taxablePaise")? })).collect()
}

fn lines(v: &Value) -> R<Vec<Line>> {
    v.as_array()
        .ok_or_else(|| back("snapshot lines"))?
        .iter()
        .map(|l| {
            Ok(Line {
                hsn: l["hsn"].as_str().unwrap_or("").to_string(),
                quantity: int(l, "quantity")?,
                rate: num(l, "ratePercent")?,
                taxable: int(l, "taxablePaise")?,
                cgst: int(l, "cgstPaise")?,
                sgst: int(l, "sgstPaise")?,
                igst: int(l, "igstPaise")?,
                charge: l["charge"].as_bool().unwrap_or(false),
            })
        })
        .collect()
}

/// `gstr1Invoice`.
fn gstr1_invoice(doc: &Value) -> R<GInv> {
    let pos = match doc.get("placeOfSupply") {
        Some(p) if p.is_object() => format!("{}-{}", p["gstCode"].as_str().unwrap_or(""), p["name"].as_str().unwrap_or("")),
        _ => String::new(),
    };
    Ok(GInv {
        number: doc["number"].as_str().unwrap_or("").to_string(),
        issued_at: js_date(doc["issuedAt"].as_str().ok_or_else(|| back("snapshot issuedAt"))?)?,
        buyer_name: text_at(doc, "/buyer/name").unwrap_or("").to_string(),
        buyer_gstin: text_at(doc, "/buyer/gstin").map(String::from),
        pos,
        inter: doc["interState"].as_bool().unwrap_or(false),
        total: doc.pointer("/totals/totalPaise").and_then(Value::as_i64).ok_or_else(|| back("snapshot total"))?,
        tax: taxes(&doc["taxSummary"])?,
        lines: lines(&doc["lines"])?,
        export: match doc.get("exportSupply") {
            Some(x) if x.is_object() => Some(Exp {
                wpay: x["mode"] == "igst",
                port: x["portCode"].as_str().map(String::from),
                sb_number: x["shippingBillNumber"].as_str().map(String::from),
                sb_date: x["shippingBillDate"].as_str().map(String::from),
            }),
            _ => None,
        },
    })
}

#[derive(PartialEq, Clone, Copy)]
enum Bucket {
    Exp,
    B2b,
    B2cl,
    B2cs,
}

fn bucket(inv: &GInv) -> Bucket {
    if inv.export.is_some() {
        Bucket::Exp
    } else if inv.buyer_gstin.as_deref().is_some_and(|g| !g.is_empty()) {
        Bucket::B2b
    } else if inv.inter && inv.total > B2CL_THRESHOLD_PAISE {
        Bucket::B2cl
    } else {
        Bucket::B2cs
    }
}

/// A CSV cell: text, or a number printed as JS `String(n)`.
enum Cell {
    T(String),
    N(f64),
}

fn t(s: impl Into<String>) -> Cell {
    Cell::T(s.into())
}

/// `csv(header, rows)` (gstr1.ts).
fn csv(header: &[&str], rows: &[Vec<Cell>]) -> R<String> {
    let formula = regex::Regex::new(r"^[=+\-@\t\r]").expect("formula");
    let number = regex::Regex::new(r"^-?[0-9]+(\.[0-9]+)?$").expect("number");
    let cell = |s: String| -> String {
        let s = if formula.is_match(&s) && !number.is_match(&s) { format!("'{s}") } else { s };
        if s.contains(['"', ',', '\n']) {
            format!("\"{}\"", s.replace('"', "\"\""))
        } else {
            s
        }
    };
    let mut out = vec![header.iter().map(|h| cell(h.to_string())).collect::<Vec<_>>().join(",")];
    for r in rows {
        let mut cells = Vec::with_capacity(r.len());
        for c in r {
            cells.push(cell(match c {
                Cell::T(s) => s.clone(),
                Cell::N(n) => js_num(*n)?,
            }));
        }
        out.push(cells.join(","));
    }
    Ok(out.join("\n"))
}

/// `buildGstr1`: the eight CSVs, in the object's key order.
fn build_gstr1(invoices: &[GInv], notes: &[GNote], docs: &[GDoc]) -> R<Vec<(&'static str, String)>> {
    let mut b2b: Vec<Vec<Cell>> = vec![];
    let mut b2cl: Vec<Vec<Cell>> = vec![];
    let mut exp: Vec<Vec<Cell>> = vec![];
    // (pos, rate, taxable), insertion order, keyed by `${pos}|${rate}`.
    let mut b2cs: Vec<(String, f64, i64)> = vec![];
    let mut hsn_lines: Vec<Line> = vec![];
    let add_small = |b2cs: &mut Vec<(String, f64, i64)>, pos: &str, rows: &[Tax], sign: i64| {
        for r in rows {
            if r.rate <= 0.0 {
                continue;
            }
            match b2cs.iter_mut().find(|x| x.0 == pos && x.1 == r.rate) {
                Some(x) => x.2 += sign * r.taxable,
                None => b2cs.push((pos.to_string(), r.rate, sign * r.taxable)),
            }
        }
    };
    for inv in invoices {
        hsn_lines.extend(inv.lines.iter().cloned());
        let bk = bucket(inv);
        if let Some(x) = &inv.export {
            for r in &inv.tax {
                let sb = match &x.sb_date {
                    Some(d) if !d.is_empty() => dd_mon_yyyy(js_date(d)?),
                    _ => String::new(),
                };
                exp.push(vec![
                    t(if x.wpay { "WPAY" } else { "WOPAY" }),
                    t(inv.number.clone()),
                    t(dd_mon_yyyy(inv.issued_at)),
                    t(amount(inv.total)),
                    t(x.port.clone().unwrap_or_default()),
                    t(x.sb_number.clone().unwrap_or_default()),
                    t(sb),
                    Cell::N(if x.wpay { r.rate } else { 0.0 }),
                    t(amount(r.taxable)),
                    t("0.00"),
                ]);
            }
            continue;
        }
        for r in &inv.tax {
            if r.rate <= 0.0 {
                continue;
            }
            if bk == Bucket::B2b {
                b2b.push(vec![
                    t(inv.buyer_gstin.clone().unwrap_or_default()),
                    t(inv.buyer_name.clone()),
                    t(inv.number.clone()),
                    t(dd_mon_yyyy(inv.issued_at)),
                    t(amount(inv.total)),
                    t(inv.pos.clone()),
                    t("N"),
                    t(""),
                    t("Regular B2B"),
                    t(""),
                    Cell::N(r.rate),
                    t(amount(r.taxable)),
                    t("0.00"),
                ]);
            } else if bk == Bucket::B2cl {
                b2cl.push(vec![t(inv.number.clone()), t(dd_mon_yyyy(inv.issued_at)), t(amount(inv.total)), t(inv.pos.clone()), t(""), Cell::N(r.rate), t(amount(r.taxable)), t("0.00"), t("")]);
            }
        }
        if bk == Bucket::B2cs {
            add_small(&mut b2cs, &inv.pos, &inv.tax, 1);
        }
    }
    let mut cdnr: Vec<Vec<Cell>> = vec![];
    let mut cdnur: Vec<Vec<Cell>> = vec![];
    for cn in notes {
        hsn_lines.extend(cn.lines.iter().map(|l| Line { quantity: -l.quantity, taxable: -l.taxable, cgst: -l.cgst, sgst: -l.sgst, igst: -l.igst, ..l.clone() }));
        let bk = bucket(&cn.invoice);
        if bk == Bucket::B2cs {
            add_small(&mut b2cs, &cn.invoice.pos, &cn.tax, -1);
            continue;
        }
        for r in &cn.tax {
            if r.rate <= 0.0 {
                continue;
            }
            let head = || vec![t(cn.number.clone()), t(dd_mon_yyyy(cn.issued_at)), t("C"), t(cn.invoice.pos.clone())];
            let tail = || vec![Cell::N(r.rate), t(amount(r.taxable)), t("0.00")];
            if bk == Bucket::B2b {
                let mut row = vec![t(cn.invoice.buyer_gstin.clone().unwrap_or_default()), t(cn.invoice.buyer_name.clone())];
                row.extend(head());
                row.extend([t("N"), t("Regular B2B"), t(amount(cn.total)), t("")]);
                row.extend(tail());
                cdnr.push(row);
            } else {
                let ur = match &cn.invoice.export {
                    Some(x) if x.wpay => "EXPWP",
                    Some(_) => "EXPWOP",
                    None => "B2CL",
                };
                let mut row = vec![t(ur)];
                row.extend(head());
                row.extend([t(amount(cn.total)), t("")]);
                row.extend(tail());
                cdnur.push(row);
            }
        }
    }
    // summariseByHsn: keyed by `${hsn}|${rate}`, then sorted (stable) by hsn and rate.
    struct H {
        hsn: String,
        rate: f64,
        qty: i64,
        taxable: i64,
        cgst: i64,
        sgst: i64,
        igst: i64,
    }
    let mut hsn: Vec<H> = vec![];
    for l in &hsn_lines {
        let k = match hsn.iter().position(|h| h.hsn == l.hsn && h.rate == l.rate) {
            Some(k) => k,
            None => {
                hsn.push(H { hsn: l.hsn.clone(), rate: l.rate, qty: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 });
                hsn.len() - 1
            }
        };
        let h = &mut hsn[k];
        if !l.charge {
            h.qty += l.quantity;
        }
        h.taxable += l.taxable;
        h.cgst += l.cgst;
        h.sgst += l.sgst;
        h.igst += l.igst;
    }
    hsn.sort_by(|a, b| locale_cmp(&a.hsn, &b.hsn).then(a.rate.partial_cmp(&b.rate).unwrap_or(Ordering::Equal)));
    let mut small: Vec<&(String, f64, i64)> = b2cs.iter().filter(|r| r.2 != 0).collect();
    small.sort_by(|a, b| locale_cmp(&a.0, &b.0).then(a.1.partial_cmp(&b.1).unwrap_or(Ordering::Equal)));
    // documentsIssued.
    let mut doc_rows: Vec<Vec<Cell>> = vec![];
    for (kind, nature) in [("tax_invoice", "Invoices for outward supply"), ("credit_note", "Credit Note"), ("receipt_voucher", "Receipt Voucher"), ("refund_voucher", "Refund Voucher")] {
        let mut names: Vec<&str> = vec![];
        for d in docs.iter().filter(|d| d.kind == kind) {
            if !names.contains(&d.series.as_str()) {
                names.push(&d.series);
            }
        }
        names.sort_by(|a, b| utf16_cmp(a, b));
        for name in names {
            let mut s: Vec<&GDoc> = docs.iter().filter(|d| d.kind == kind && d.series == name).collect();
            s.sort_by_key(|d| d.seq);
            let (Some(first), Some(last)) = (s.first(), s.last()) else { continue };
            let cancelled = s.iter().filter(|d| d.cancelled).count();
            doc_rows.push(vec![t(nature), t(first.number.clone()), t(last.number.clone()), Cell::N(s.len() as f64), Cell::N(cancelled as f64), Cell::N((s.len() - cancelled) as f64)]);
        }
    }
    Ok(vec![
        ("b2b", csv(&["GSTIN/UIN of Recipient", "Receiver Name", "Invoice Number", "Invoice date", "Invoice Value", "Place Of Supply", "Reverse Charge", "Applicable % of Tax Rate", "Invoice Type", "E-Commerce GSTIN", "Rate", "Taxable Value", "Cess Amount"], &b2b)?),
        ("b2cl", csv(&["Invoice Number", "Invoice date", "Invoice Value", "Place Of Supply", "Applicable % of Tax Rate", "Rate", "Taxable Value", "Cess Amount", "E-Commerce GSTIN"], &b2cl)?),
        ("exp", csv(&["Export Type", "Invoice Number", "Invoice date", "Invoice Value", "Port Code", "Shipping Bill Number", "Shipping Bill Date", "Rate", "Taxable Value", "Cess Amount"], &exp)?),
        (
            "b2cs",
            csv(
                &["Type", "Place Of Supply", "Applicable % of Tax Rate", "Rate", "Taxable Value", "Cess Amount", "E-Commerce GSTIN"],
                &small.iter().map(|r| vec![t("OE"), t(r.0.clone()), t(""), Cell::N(r.1), t(amount(r.2)), t("0.00"), t("")]).collect::<Vec<_>>(),
            )?,
        ),
        (
            "hsn",
            csv(
                &["HSN", "Description", "UQC", "Total Quantity", "Total Value", "Rate", "Taxable Value", "Integrated Tax Amount", "Central Tax Amount", "State/UT Tax Amount", "Cess Amount"],
                &hsn.iter()
                    .map(|r| vec![t(r.hsn.clone()), t(""), t("NOS-NUMBERS"), Cell::N(r.qty as f64), t(amount(r.taxable + r.cgst + r.sgst + r.igst)), Cell::N(r.rate), t(amount(r.taxable)), t(amount(r.igst)), t(amount(r.cgst)), t(amount(r.sgst)), t("0.00")])
                    .collect::<Vec<_>>(),
            )?,
        ),
        ("cdnr", csv(&["GSTIN/UIN of Recipient", "Receiver Name", "Note Number", "Note Date", "Note Type", "Place Of Supply", "Reverse Charge", "Note Supply Type", "Note Value", "Applicable % of Tax Rate", "Rate", "Taxable Value", "Cess Amount"], &cdnr)?),
        ("docs", csv(&["Nature of Document", "Sr. No. From", "Sr. No. To", "Total Number", "Cancelled", "Net Issued"], &doc_rows)?),
        ("cdnur", csv(&["UR Type", "Note Number", "Note Date", "Note Type", "Place Of Supply", "Note Value", "Applicable % of Tax Rate", "Rate", "Taxable Value", "Cess Amount"], &cdnur)?),
    ])
}

/// `gstInvoices.gstr1` after its install and GSTIN checks (fin_gst1.rs): `gstr1ForPeriod` for
/// [from, to) as `gstr1-<GSTIN>.zip`.
pub(super) async fn gstr1(ctx: &Ctx<'_>, v: &Value, gst: Option<uuid::Uuid>) -> R<V> {
    let date = |k: &str| -> R<DateTime<Utc>> {
        let s = v[k].as_str().ok_or_else(|| back(format!("input {k}")))?;
        DateTime::parse_from_rfc3339(s).map(|d| d.with_timezone(&Utc)).map_err(|_| back(format!("input {k}")))
    };
    let (from, to) = (date("from")?, date("to")?);
    let rows = query_c(
        ctx,
        r#"select "order_id", "kind", "status", "number", "series_id", "seq", "source", "snapshot", "invoice_date" from "invoice" where (("invoice"."gst_registration_id" = $1 or ($1::uuid is null and "invoice"."gst_registration_id" is null)) and "invoice"."kind" in ('tax_invoice', 'credit_note', 'receipt_voucher', 'refund_voucher') and "invoice"."status" in ('issued', 'cancelled') and "invoice"."invoice_date" >= $2 and "invoice"."invoice_date" < $3) order by "invoice"."invoice_date" asc, "invoice"."seq" asc"#,
        &[&gst, &from, &to],
    )
    .await?;
    for w in rows.windows(2) {
        if w[0].get::<_, Option<DateTime<Utc>>>(8) == w[1].get::<_, Option<DateTime<Utc>>>(8) && w[0].get::<_, Option<i32>>(5) == w[1].get::<_, Option<i32>>(5) {
            return Err(back("two documents at one date and number (TS keeps row order)"));
        }
    }
    let mut invoices: Vec<GInv> = vec![];
    let mut note_rows = vec![];
    for r in &rows {
        if r.get::<_, String>(2) != "issued" {
            continue;
        }
        match r.get::<_, String>(1).as_str() {
            "tax_invoice" => invoices.push(gstr1_invoice(&snapshot(&r.get::<_, Value>(7))?)?),
            "credit_note" => note_rows.push(r),
            _ => {}
        }
    }
    let mut order_ids: Vec<uuid::Uuid> = vec![];
    for n in &note_rows {
        let o: uuid::Uuid = n.get(0);
        if !order_ids.contains(&o) {
            order_ids.push(o);
        }
    }
    let originals = if order_ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "order_id", "number", "snapshot" from "invoice" where ("invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued' and "invoice"."order_id" = any($1))"#, &[&order_ids]).await?
    };
    let mut notes: Vec<GNote> = vec![];
    for n in &note_rows {
        let s = snapshot(&n.get::<_, Value>(7))?;
        let printed = text_at(&s, "/original/number").filter(|p| !p.is_empty());
        let oid: uuid::Uuid = n.get(0);
        let of: Vec<&tokio_postgres::Row> = originals.iter().filter(|o| o.get::<_, uuid::Uuid>(0) == oid).collect();
        let by_number: Vec<&&tokio_postgres::Row> = match printed {
            Some(p) => of.iter().filter(|o| o.get::<_, Option<String>>(1).as_deref() == Some(p)).collect(),
            None => vec![],
        };
        let orig = match (by_number.len(), of.len()) {
            (1, _) => Some(*by_number[0]),
            (0, 0) => None,
            (0, 1) => Some(of[0]),
            _ => return Err(back("a credit note whose invoice TS picks by row order")),
        };
        // An orphan note (no invoice) is left out of the CSVs, as gstr1ForPeriod does.
        if let Some(o) = orig {
            notes.push(GNote {
                number: s["number"].as_str().unwrap_or("").to_string(),
                issued_at: js_date(s["issuedAt"].as_str().ok_or_else(|| back("snapshot issuedAt"))?)?,
                invoice: gstr1_invoice(&snapshot(&o.get::<_, Value>(2))?)?,
                total: s.pointer("/totals/totalPaise").and_then(Value::as_i64).ok_or_else(|| back("snapshot total"))?,
                tax: taxes(&s["taxSummary"])?,
                lines: lines(&s["lines"])?,
            });
        }
    }
    let docs: Vec<GDoc> = rows
        .iter()
        .filter_map(|r| {
            let number: Option<String> = r.get(3);
            let seq: Option<i32> = r.get(5);
            let kind: String = r.get(1);
            match (number.filter(|n| !n.is_empty()), seq) {
                (Some(n), Some(seq)) => Some(GDoc {
                    series: series_key(r.get::<_, Option<String>>(4).as_deref(), &kind, &r.get::<_, String>(6), Some(&n)),
                    kind,
                    number: n,
                    seq,
                    cancelled: r.get::<_, String>(2) == "cancelled",
                }),
                _ => None,
            }
        })
        .collect();
    let files = build_gstr1(&invoices, &notes, &docs)?;
    let name = match issuer_gstin(ctx, gst).await? {
        Some(g) => format!("gstr1-{g}.zip"),
        None => "gstr1.zip".to_string(),
    };
    let bytes = zip_files(files.into_iter().map(|(n, body)| (format!("{n}.csv"), body.into_bytes())).collect())?;
    Ok(V::file(name, "application/zip", bytes))
}

// ---- sales register (sales-register.ts + sales-register-xlsx.ts) --------------------------------

/// One register line in paise (the sheet prints `Math.round(p) / 100`).
struct RegLine {
    date: NaiveDate,
    number: String,
    party: String,
    gstin: String,
    hsn: String,
    quantity: f64,
    rate: f64,
    line_total: i64,
    taxable: i64,
    cgst: i64,
    sgst: i64,
    igst: i64,
    b2b: &'static str,
    state: String,
    note: String,
    invoice_total: Option<i64>,
    /// International only: country, currency, exchange rate, LUT, export type, port, bill no, bill date.
    export: Option<ExportCols>,
}

struct ExportCols {
    country: String,
    currency: String,
    rate: Option<f64>,
    lut: String,
    kind: &'static str,
    port: String,
    bill_no: String,
    bill_date: Option<NaiveDate>,
}

struct RegNote {
    date: NaiveDate,
    number: String,
    original_number: String,
    original_date: Option<NaiveDate>,
    party: String,
    gstin: String,
    pos: String,
    supply: &'static str,
    taxable: i64,
    cgst: i64,
    sgst: i64,
    igst: i64,
    total: i64,
    reason: String,
}

struct Totals {
    label: &'static str,
    count: i64,
    taxable: f64,
    cgst: f64,
    sgst: f64,
    igst: f64,
    total: f64,
}

struct RRow {
    kind: String,
    status: String,
    number: Option<String>,
    series_id: Option<String>,
    seq: Option<i32>,
    source: String,
    doc: Value,
    supply_type: String,
    currency: Option<String>,
    exchange_rate: Option<String>,
    port_code: Option<String>,
    shipping_bill_no: Option<String>,
    shipping_bill_date: Option<String>,
    taxable: i64,
    cgst: i64,
    sgst: i64,
    igst: i64,
    total: i64,
    date: DateTime<Utc>,
}

fn rupees(p: i64) -> f64 {
    p as f64 / 100.0
}

/// `isDelivery`: a charge line whose description matches `/^shipping|deliver|freight/i` (ASCII
/// case folding, as JS's non-unicode `/i`).
fn is_delivery(charge: bool, desc: &str) -> bool {
    let d = desc.to_ascii_lowercase();
    charge && (d.starts_with("shipping") || d.contains("deliver") || d.contains("freight"))
}

fn line_rows(r: &RRow) -> R<Vec<RegLine>> {
    let doc = &r.doc;
    let gstin = text_at(doc, "/buyer/gstin").unwrap_or("").to_string();
    let state = text_at(doc, "/placeOfSupply/name").unwrap_or("").to_string();
    let mut out = vec![];
    for (i, l) in doc["lines"].as_array().ok_or_else(|| back("snapshot lines"))?.iter().enumerate() {
        let charge = l["charge"].as_bool().unwrap_or(false);
        let desc = l["description"].as_str().unwrap_or("");
        let hsn = l["hsn"].as_str().unwrap_or("");
        let rate = num(l, "ratePercent")?;
        let freight = is_delivery(charge, desc);
        let note = if freight {
            format!("Delivery / freight ({}%){}", js_num(rate)?, if hsn == "996819" { String::new() } else { format!(", billed under HSN {hsn} on the invoice") })
        } else if charge {
            desc.to_string()
        } else {
            String::new()
        };
        out.push(RegLine {
            date: ist_day(r.date),
            number: r.number.clone().unwrap_or_default(),
            party: text_at(doc, "/buyer/name").unwrap_or("").to_string(),
            gstin: gstin.clone(),
            hsn: if freight { "996819".into() } else { hsn.to_string() },
            quantity: num(l, "quantity")?,
            rate: rate / 100.0,
            line_total: int(l, "totalPaise")?,
            taxable: int(l, "taxablePaise")?,
            cgst: int(l, "cgstPaise")?,
            sgst: int(l, "sgstPaise")?,
            igst: int(l, "igstPaise")?,
            b2b: if gstin.is_empty() { "B2C" } else { "B2B" },
            state: state.clone(),
            note,
            invoice_total: (i == 0).then_some(r.total),
            export: None,
        });
    }
    Ok(out)
}

fn export_rows(r: &RRow, settings: &Value) -> R<Vec<RegLine>> {
    let exp = r.doc.get("exportSupply").filter(|x| x.is_object());
    let es = |k: &str| exp.and_then(|x| x.get(k)).and_then(Value::as_str).map(String::from);
    let lut = r.supply_type == "export_lut" || es("mode").as_deref() == Some("lut");
    let bill = r.shipping_bill_date.clone().or_else(|| es("shippingBillDate"));
    let bill_date = match bill {
        None => None,
        Some(b) => {
            let day = b.get(..10).ok_or_else(|| back("shipping bill date JS reads as Invalid Date"))?;
            Some(NaiveDate::parse_from_str(day, "%Y-%m-%d").map_err(|_| back("shipping bill date JS reads as Invalid Date"))?)
        }
    };
    let rate = match &r.exchange_rate {
        Some(t) => Some(t.parse::<f64>().map_err(|_| back("exchange rate"))?),
        None => exp.and_then(|x| x.get("exchangeRate")).and_then(Value::as_f64),
    };
    let lut_number = if lut {
        es("lutNumber").filter(|s| !s.is_empty()).or_else(|| settings["lutNumber"].as_str().map(String::from)).unwrap_or_default()
    } else {
        String::new()
    };
    let state = text_at(&r.doc, "/placeOfSupply/name").unwrap_or("Outside India").to_string();
    let mut out = line_rows(r)?;
    for l in &mut out {
        l.state = state.clone();
        l.export = Some(ExportCols {
            country: es("countryName").or_else(|| es("country")).unwrap_or_default(),
            currency: r.currency.clone().or_else(|| es("currency")).unwrap_or_default(),
            rate,
            lut: lut_number.clone(),
            kind: if lut { "Without payment of IGST (LUT)" } else { "With payment of IGST" },
            port: r.port_code.clone().or_else(|| es("portCode")).unwrap_or_default(),
            bill_no: r.shipping_bill_no.clone().or_else(|| es("shippingBillNumber")).unwrap_or_default(),
            bill_date,
        });
    }
    Ok(out)
}

fn totals_of(label: &'static str, rows: &[&RRow], sign: f64) -> Totals {
    let sum = |f: &dyn Fn(&RRow) -> i64| (sign * rows.iter().map(|r| f(r)).sum::<i64>() as f64) / 100.0;
    Totals { label, count: rows.len() as i64, taxable: sum(&|r| r.taxable), cgst: sum(&|r| r.cgst), sgst: sum(&|r| r.sgst), igst: sum(&|r| r.igst), total: sum(&|r| r.total) }
}

/// A sheet cell as write-excel-file is given it.
#[derive(Clone)]
enum X {
    Null,
    S(String),
    N(f64, Option<&'static str>),
    D(NaiveDate),
}

#[derive(Clone)]
struct XCell {
    v: X,
    bold: bool,
    header: bool,
    size14: bool,
}

fn xc(v: X) -> XCell {
    XCell { v, bold: false, header: false, size14: false }
}

fn xt(s: &str) -> XCell {
    xc(if s.is_empty() { X::Null } else { X::S(s.to_string()) })
}

fn xmoney(p: Option<i64>) -> XCell {
    xc(p.map(|p| X::N(rupees(p), Some("#,##0.00"))).unwrap_or(X::Null))
}

fn xmoney_f(v: f64) -> XCell {
    xc(X::N(v, Some("#,##0.00")))
}

fn xn(n: f64) -> XCell {
    xc(X::N(n, None))
}

fn xday(d: Option<NaiveDate>) -> XCell {
    xc(d.map(X::D).unwrap_or(X::Null))
}

fn bold(mut c: XCell) -> XCell {
    if !matches!(c.v, X::Null) {
        c.bold = true;
    }
    c
}

fn header(labels: &[&str]) -> Vec<XCell> {
    labels.iter().map(|l| XCell { v: X::S(l.to_string()), bold: true, header: true, size14: false }).collect()
}

fn hsn_cell(h: &str) -> R<XCell> {
    let digits = !h.is_empty() && !h.starts_with('0') && h.bytes().all(|b| b.is_ascii_digit());
    if digits {
        let n: f64 = h.parse().map_err(|_| back("hsn"))?;
        return Ok(xn(n));
    }
    Ok(xt(h))
}

fn line_cells(l: &RegLine, n: usize, with_note: bool) -> R<Vec<XCell>> {
    let mut c = vec![
        xn(n as f64),
        xday(Some(l.date)),
        xt(&l.number),
        xt(&l.party),
        xt(&l.gstin),
        hsn_cell(&l.hsn)?,
        xn(l.quantity),
        xc(X::N(l.rate, Some("0%"))),
        xmoney(Some(l.line_total)),
        xmoney(Some(l.taxable)),
        xmoney(Some(l.cgst)),
        xmoney(Some(l.sgst)),
        xmoney(Some(l.igst)),
        xt(l.b2b),
        xt(&l.state),
    ];
    if with_note {
        c.push(xt(&l.note));
    }
    c.push(xmoney(l.invoice_total));
    Ok(c)
}

/// The TOTAL row: label under TAX RATE, sums under the amount columns and the invoice total.
fn total_row(lines: &[RegLine], width: usize, with_note: bool) -> Vec<XCell> {
    let mut row = vec![xc(X::Null); width];
    row[7] = XCell { v: X::S("TOTAL".into()), bold: true, header: false, size14: false };
    let sums: [i64; 5] = [
        lines.iter().map(|l| l.line_total).sum(),
        lines.iter().map(|l| l.taxable).sum(),
        lines.iter().map(|l| l.cgst).sum(),
        lines.iter().map(|l| l.sgst).sum(),
        lines.iter().map(|l| l.igst).sum(),
    ];
    for (k, s) in sums.iter().enumerate() {
        row[8 + k] = bold(xmoney_f(*s as f64 / 100.0));
    }
    row[if with_note { 16 } else { 15 }] = bold(xmoney_f(lines.iter().map(|l| l.invoice_total.unwrap_or(0)).sum::<i64>() as f64 / 100.0));
    row
}

struct Sheet {
    name: &'static str,
    rows: Vec<Vec<XCell>>,
    widths: Vec<f64>,
    sticky: bool,
}

const GOODS_HEADERS: [&str; 17] = [
    "S. No.",
    "INVOICE DATE",
    "INVOICE NO",
    "PARTY NAME",
    "PARTY GST NO",
    "HSN/SAC CODE",
    "QTY.",
    "TAX RATE",
    "LINE TOTAL (TAXABLE + GST)",
    "TAXABLE VALUE",
    "CGST",
    "SGST",
    "IGST",
    "B2B/B2C",
    "STATE",
    "AUDIT NOTES",
    "INVOICE TOTAL",
];
const EXTRA_HEADERS: [&str; 8] = ["COUNTRY", "CURRENCY", "EXCHANGE RATE", "LUT NUMBER", "EXPORT TYPE", "PORT CODE", "SHIPPING BILL NO.", "SHIPPING BILL DATE"];
const CREDIT_NOTE_HEADERS: [&str; 15] = [
    "S. No.",
    "CREDIT NOTE DATE",
    "CREDIT NOTE NO",
    "ORIGINAL INVOICE NO",
    "ORIGINAL INVOICE DATE",
    "PARTY NAME",
    "PARTY GST NO",
    "PLACE OF SUPPLY",
    "DOMESTIC/EXPORT",
    "TAXABLE VALUE",
    "CGST",
    "SGST",
    "IGST",
    "TOTAL",
    "REASON",
];
const GOODS_WIDTHS: [f64; 17] = [6.0, 13.0, 15.0, 26.0, 19.0, 13.0, 6.0, 9.0, 18.0, 15.0, 12.0, 12.0, 12.0, 9.0, 22.0, 34.0, 15.0];
const EXTRA_WIDTHS: [f64; 8] = [16.0, 10.0, 13.0, 20.0, 30.0, 10.0, 16.0, 16.0];
const NOTE_WIDTHS: [f64; 15] = [6.0, 14.0, 16.0, 18.0, 16.0, 26.0, 19.0, 18.0, 14.0, 15.0, 12.0, 12.0, 12.0, 14.0, 30.0];

fn line_sheet(name: &'static str, service: bool, lines: &[RegLine], empty: &str) -> R<Sheet> {
    let with_note = !service;
    let headers: Vec<&str> = if service {
        let mut h = vec!["S.No"];
        h.extend_from_slice(&GOODS_HEADERS[1..15]);
        h.push("INVOICE TOTAL");
        h
    } else {
        GOODS_HEADERS.to_vec()
    };
    let mut rows = vec![header(&headers)];
    if lines.is_empty() {
        rows.push(vec![xt(empty)]);
    } else {
        for (i, l) in lines.iter().enumerate() {
            rows.push(line_cells(l, i + 1, with_note)?);
        }
        rows.push(total_row(lines, headers.len(), with_note));
    }
    let widths = GOODS_WIDTHS.iter().enumerate().filter(|(i, _)| with_note || *i != 15).map(|(_, w)| *w).collect();
    Ok(Sheet { name, rows, widths, sticky: true })
}

fn international_sheet(lines: &[RegLine], empty: &str) -> R<Sheet> {
    let mut headers: Vec<&str> = GOODS_HEADERS.to_vec();
    headers.extend_from_slice(&EXTRA_HEADERS);
    let mut rows = vec![header(&headers)];
    if lines.is_empty() {
        rows.push(vec![xt(empty)]);
    } else {
        for (i, l) in lines.iter().enumerate() {
            let mut c = line_cells(l, i + 1, true)?;
            let x = l.export.as_ref().ok_or_else(|| back("export columns"))?;
            c.extend([
                xt(&x.country),
                xt(&x.currency),
                xc(x.rate.map(|r| X::N(r, Some("0.0000"))).unwrap_or(X::Null)),
                xt(&x.lut),
                xt(x.kind),
                xt(&x.port),
                xt(&x.bill_no),
                xday(x.bill_date),
            ]);
            rows.push(c);
        }
        rows.push(total_row(lines, headers.len(), true));
    }
    let widths = GOODS_WIDTHS.iter().chain(EXTRA_WIDTHS.iter()).copied().collect();
    Ok(Sheet { name: "International", rows, widths, sticky: true })
}

fn credit_note_sheet(notes: &[RegNote], empty: &str) -> Sheet {
    let mut rows = vec![header(&CREDIT_NOTE_HEADERS)];
    if notes.is_empty() {
        rows.push(vec![xt(empty)]);
    } else {
        for (i, c) in notes.iter().enumerate() {
            rows.push(vec![
                xn((i + 1) as f64),
                xday(Some(c.date)),
                xt(&c.number),
                xt(&c.original_number),
                xday(c.original_date),
                xt(&c.party),
                xt(&c.gstin),
                xt(&c.pos),
                xt(c.supply),
                xmoney(Some(c.taxable)),
                xmoney(Some(c.cgst)),
                xmoney(Some(c.sgst)),
                xmoney(Some(c.igst)),
                xmoney(Some(c.total)),
                xt(&c.reason),
            ]);
        }
        let mut total = vec![xc(X::Null); CREDIT_NOTE_HEADERS.len()];
        total[8] = XCell { v: X::S("TOTAL".into()), bold: true, header: false, size14: false };
        let sums: [i64; 5] = [notes.iter().map(|n| n.taxable).sum(), notes.iter().map(|n| n.cgst).sum(), notes.iter().map(|n| n.sgst).sum(), notes.iter().map(|n| n.igst).sum(), notes.iter().map(|n| n.total).sum()];
        for (k, s) in sums.iter().enumerate() {
            total[9 + k] = bold(xmoney_f(*s as f64 / 100.0));
        }
        rows.push(total);
    }
    Sheet { name: "Credit Notes", rows, widths: NOTE_WIDTHS.to_vec(), sticky: true }
}

fn write_xlsx(sheets: Vec<Sheet>) -> R<Vec<u8>> {
    use rust_xlsxwriter::{Color, Format, FormatAlign, Workbook};
    let err = |e: rust_xlsxwriter::XlsxError| back(format!("xlsx: {e}"));
    let mut wb = Workbook::new();
    for s in sheets {
        let ws = wb.add_worksheet();
        ws.set_name(s.name).map_err(err)?;
        for (c, w) in s.widths.iter().enumerate() {
            ws.set_column_width(c as u16, *w).map_err(err)?;
        }
        if s.sticky {
            ws.set_freeze_panes(1, 0).map_err(err)?;
        }
        for (r, row) in s.rows.iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                let mut f = Format::new();
                if cell.bold {
                    f = f.set_bold();
                }
                if cell.header {
                    f = f.set_background_color(Color::RGB(0xD9E1F2)).set_align(FormatAlign::Center).set_text_wrap();
                }
                if cell.size14 {
                    f = f.set_font_size(14);
                }
                let (r, c) = (r as u32, c as u16);
                match &cell.v {
                    X::Null => {}
                    X::S(s) => {
                        ws.write_string_with_format(r, c, s, &f).map_err(err)?;
                    }
                    X::N(n, fmt) => {
                        if let Some(fm) = fmt {
                            f = f.set_num_format(*fm);
                        }
                        ws.write_number_with_format(r, c, *n, &f).map_err(err)?;
                    }
                    X::D(d) => {
                        f = f.set_num_format("dd-mmm-yyyy");
                        ws.write_number_with_format(r, c, excel_day(*d), &f).map_err(err)?;
                    }
                }
            }
        }
    }
    wb.save_to_buffer().map_err(err)
}

/// `gstInvoices.returns.salesRegister` after its install and GSTIN checks (fin_gst1.rs).
pub(super) async fn sales_register(ctx: &Ctx<'_>, v: &Value, gst: Option<uuid::Uuid>) -> R<V> {
    let period = v["period"].as_str().ok_or_else(|| back("period"))?.to_string();
    let (from, to, y, m) = period_range(&period)?;
    let sid = ctx.scope.member.store_id;
    // `loadSettings`: a store with no saved settings builds them from the store row (TS).
    let Some(srow) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "store_id" = $1"#, &[&sid]).await? else {
        return Err(back("no saved invoice settings: the seller comes from the store row"));
    };
    let raw: Value = srow.get::<_, Option<Value>>(0).filter(|v| !v.is_null()).unwrap_or(json!({}));
    let settings = super::zparse::parse_or(zprog!("invoice_settings"), &raw, &json!({})).map_err(back)?;
    // `numberingNote` prints only for a series carried over from a previous system this
    // financial year: hand back whenever any series is (TS works out the note and next number).
    let fy_start = if m >= 4 { y } else { y - 1 };
    let carried = settings["series"].as_array().is_some_and(|xs| xs.iter().any(|s| s.pointer("/carriedFrom/fyStartYear").and_then(Value::as_i64) == Some(fy_start as i64)));
    if carried {
        return Err(back("the numbering note (a series carried over this financial year)"));
    }
    let issuer = issuer_gstin(ctx, gst).await?;
    let rows = query_c(
        ctx,
        r#"select "kind", "status", "number", "series_id", "seq", "source", "snapshot", "supply_type", "currency", "exchange_rate"::text, "port_code", "shipping_bill_no", "shipping_bill_date"::text, "taxable_paise", "cgst_paise", "sgst_paise", "igst_paise", "total_paise", "invoice_date" from "invoice" where (("invoice"."gst_registration_id" = $1 or ($1::uuid is null and "invoice"."gst_registration_id" is null)) and "invoice"."kind" in ('tax_invoice', 'credit_note') and "invoice"."status" in ('issued', 'cancelled') and "invoice"."invoice_date" >= $2 and "invoice"."invoice_date" < $3) order by "invoice"."invoice_date" asc, "invoice"."seq" asc"#,
        &[&gst, &from, &to],
    )
    .await?;
    let mut list: Vec<RRow> = vec![];
    for r in &rows {
        list.push(RRow {
            kind: r.get(0),
            status: r.get(1),
            number: r.get(2),
            series_id: r.get(3),
            seq: r.get(4),
            source: r.get(5),
            doc: snapshot(&r.get::<_, Value>(6))?,
            supply_type: r.get(7),
            currency: r.get(8),
            exchange_rate: r.get(9),
            port_code: r.get(10),
            shipping_bill_no: r.get(11),
            shipping_bill_date: r.get(12),
            taxable: r.get::<_, i32>(13) as i64,
            cgst: r.get::<_, i32>(14) as i64,
            sgst: r.get::<_, i32>(15) as i64,
            igst: r.get::<_, i32>(16) as i64,
            total: r.get::<_, i32>(17) as i64,
            date: r.get(18),
        });
    }
    for w in list.windows(2) {
        if w[0].date == w[1].date && w[0].seq == w[1].seq {
            return Err(back("two documents at one date and number (TS keeps row order)"));
        }
    }
    let live: Vec<&RRow> = list.iter().filter(|r| r.status == "issued").collect();
    let invoices: Vec<&RRow> = live.iter().copied().filter(|r| r.kind == "tax_invoice").collect();
    let notes: Vec<&RRow> = live.iter().copied().filter(|r| r.kind == "credit_note").collect();
    let is_export = |r: &RRow| r.supply_type != "domestic" || r.doc.get("exportSupply").is_some_and(|x| !x.is_null());
    let is_service = |doc: &Value| {
        let goods: Vec<&Value> = doc["lines"].as_array().map(|a| a.iter().filter(|l| !l["charge"].as_bool().unwrap_or(false)).collect()).unwrap_or_default();
        !goods.is_empty() && goods.iter().all(|l| l["hsn"].as_str().unwrap_or("").starts_with("99"))
    };
    let export_in: Vec<&RRow> = invoices.iter().copied().filter(|r| is_export(r)).collect();
    let domestic: Vec<&RRow> = invoices.iter().copied().filter(|r| !is_export(r)).collect();
    let service: Vec<&RRow> = domestic.iter().copied().filter(|r| is_service(&r.doc)).collect();
    let goods: Vec<&RRow> = domestic.iter().copied().filter(|r| !is_service(&r.doc)).collect();
    let mut credit: Vec<RegNote> = vec![];
    for r in &notes {
        let doc = &r.doc;
        let original = doc.get("original").filter(|o| o.is_object());
        credit.push(RegNote {
            date: ist_day(r.date),
            number: r.number.clone().unwrap_or_default(),
            original_number: original.and_then(|o| o["number"].as_str()).unwrap_or("").to_string(),
            original_date: match original {
                Some(o) => Some(ist_day(js_date(o["issuedAt"].as_str().ok_or_else(|| back("original issuedAt"))?)?)),
                None => None,
            },
            party: text_at(doc, "/buyer/name").unwrap_or("").to_string(),
            gstin: text_at(doc, "/buyer/gstin").unwrap_or("").to_string(),
            pos: text_at(doc, "/placeOfSupply/name").unwrap_or("").to_string(),
            supply: if is_export(r) { "Export" } else { "Domestic" },
            taxable: r.taxable,
            cgst: r.cgst,
            sgst: r.sgst,
            igst: r.igst,
            total: r.total,
            reason: doc["reason"].as_str().unwrap_or("").to_string(),
        });
    }
    let parts = [totals_of("Goods", &goods, 1.0), totals_of("Service", &service, 1.0), totals_of("International", &export_in, 1.0)];
    let less = totals_of("Less: credit notes", &notes, -1.0);
    let sum_of = |f: &dyn Fn(&Totals) -> f64| parts.iter().chain(std::iter::once(&less)).map(|p| (f(p) * 100.0).round() as i64).sum::<i64>() as f64 / 100.0;
    let net = Totals {
        label: "Net of credit notes",
        count: parts.iter().map(|p| p.count).sum(),
        taxable: sum_of(&|p| p.taxable),
        cgst: sum_of(&|p| p.cgst),
        sgst: sum_of(&|p| p.sgst),
        igst: sum_of(&|p| p.igst),
        total: sum_of(&|p| p.total),
    };
    let mut goods_lines = vec![];
    for r in &goods {
        goods_lines.extend(line_rows(r)?);
    }
    let mut service_lines = vec![];
    for r in &service {
        service_lines.extend(line_rows(r)?);
    }
    let mut intl = vec![];
    for r in &export_in {
        intl.extend(export_rows(r, &settings)?);
    }
    // rangesOf: by series key in row order.
    let mut ranges: Vec<(String, Vec<&RRow>)> = vec![];
    for r in &list {
        if r.number.as_deref().is_none_or(str::is_empty) || r.seq.is_none() {
            continue;
        }
        let key = series_key(r.series_id.as_deref(), &r.kind, &r.source, r.number.as_deref());
        match ranges.iter_mut().find(|x| x.0 == key) {
            Some(x) => x.1.push(r),
            None => ranges.push((key, vec![r])),
        }
    }
    let series_name = |id: &str| -> String {
        settings["series"].as_array().and_then(|xs| xs.iter().find(|s| s["id"].as_str() == Some(id))).and_then(|s| s["name"].as_str()).map(String::from).unwrap_or_else(|| id.to_string())
    };
    let gstin = issuer.unwrap_or_else(|| settings.pointer("/seller/gstin").and_then(Value::as_str).unwrap_or("").to_string());
    let legal = settings.pointer("/seller/legalName").and_then(Value::as_str).unwrap_or("").to_string();
    let month = format!("{} {y}", LONG_MONTHS[(m - 1) as usize]);
    let totals: Vec<&Totals> = parts.iter().chain([&less, &net]).collect();
    // Summary sheet.
    let mut sum_rows: Vec<Vec<XCell>> = vec![
        vec![XCell { v: X::S(format!("Sales register, {month}")), bold: true, header: false, size14: true }],
        vec![xt(&[legal.clone(), if gstin.is_empty() { String::new() } else { format!("GSTIN {gstin}") }].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" · "))],
        vec![],
        header(&["TAB", "DOCUMENTS", "TAXABLE VALUE", "CGST", "SGST", "IGST", "TOTAL"]),
    ];
    for (i, tt) in totals.iter().enumerate() {
        let row = vec![xt(tt.label), xn(tt.count as f64), xmoney_f(tt.taxable), xmoney_f(tt.cgst), xmoney_f(tt.sgst), xmoney_f(tt.igst), xmoney_f(tt.total)];
        sum_rows.push(if i == totals.len() - 1 { row.into_iter().map(bold).collect() } else { row });
    }
    sum_rows.push(vec![]);
    sum_rows.push(header(&["SERIES", "FROM", "TO", "NUMBERS USED", "CANCELLED"]));
    if ranges.is_empty() {
        sum_rows.push(vec![xt("No numbers used this month")]);
    }
    for (id, mut l) in ranges {
        l.sort_by_key(|r| r.seq.unwrap_or(0));
        let first = l.first().and_then(|r| r.number.clone()).unwrap_or_default();
        let last = l.last().and_then(|r| r.number.clone()).unwrap_or_default();
        let cancelled = l.iter().filter(|r| r.status == "cancelled").count();
        sum_rows.push(vec![xt(&series_name(&id)), xt(&first), xt(&last), xn(l.len() as f64), xn(cancelled as f64)]);
    }
    sum_rows.push(vec![]);
    sum_rows.push(header(&["CANCELLED INVOICES (LEFT OUT OF THE TABS AND TOTALS)"]));
    let cancelled: Vec<&RRow> = list.iter().filter(|r| r.status == "cancelled" && r.number.as_deref().is_some_and(|n| !n.is_empty())).collect();
    if cancelled.is_empty() {
        sum_rows.push(vec![xt("None")]);
    }
    for r in cancelled {
        sum_rows.push(vec![xt(r.number.as_deref().unwrap_or(""))]);
    }
    let sheets = vec![
        line_sheet("Goods", false, &goods_lines, &format!("No goods invoices dated in {month}."))?,
        line_sheet("Service", true, &service_lines, &format!("No service invoices dated in {month}."))?,
        international_sheet(&intl, &format!("No export invoices dated in {month}."))?,
        credit_note_sheet(&credit, &format!("No credit notes dated in {month}.")),
        Sheet { name: "Summary", rows: sum_rows, widths: vec![26.0, 20.0, 20.0, 14.0, 12.0, 14.0, 16.0], sticky: false },
    ];
    let bytes = write_xlsx(sheets)?;
    let name = format!("SalesRegister_{}_{}{}.xlsx", if gstin.is_empty() { "store" } else { gstin.as_str() }, &period[5..7], &period[..4]);
    Ok(V::file(name, XLSX, bytes))
}

// ---- stored invoice PDFs (gst-invoices-files.ts, plugin render.ts pdfBytes) --------------------

struct PdfRow {
    id: uuid::Uuid,
    kind: String,
    number: Option<String>,
    snapshot: Value,
    source: String,
    pdf_status: String,
    pdf_key: Option<String>,
    issued_at: DateTime<Utc>,
}

/// `documentsByIds`: the rows, oldest issue first.
async fn documents_by_ids(ctx: &Ctx<'_>, ids: &[uuid::Uuid]) -> R<Vec<PdfRow>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let rows = query_c(
        ctx,
        r#"select "id", "kind", "number", "snapshot", "source", "pdf_status", "pdf_key", "issued_at" from "invoice" where "invoice"."id" = any($1) order by "invoice"."issued_at" asc"#,
        &[&ids],
    )
    .await?;
    Ok(rows
        .iter()
        .map(|r| PdfRow { id: r.get(0), kind: r.get(1), number: r.get(2), snapshot: r.get::<_, Option<Value>>(3).unwrap_or(Value::Null), source: r.get(4), pdf_status: r.get(5), pdf_key: r.get(6), issued_at: r.get(7) })
        .collect())
}

fn has_pdf(r: &PdfRow) -> bool {
    r.source != "external" || r.pdf_status != "none"
}

/// `pdfFilename`.
fn pdf_filename(r: &PdfRow) -> R<String> {
    if let Some(n) = r.number.as_deref().filter(|n| !n.is_empty()) {
        return Ok(format!("{}.pdf", n.replace('/', "-")));
    }
    let order = match super::zparse::safe_parse(zprog!("document_snapshot"), &r.snapshot) {
        Ok(Some(doc)) => doc.pointer("/order/name").and_then(Value::as_str).unwrap_or("").replacen('#', "", 1),
        Ok(None) => "order".to_string(),
        Err(w) => return Err(back(format!("snapshot: {w}"))),
    };
    let label = if r.kind == "packing_slip" { "Packing-slip" } else { "Order-confirmation" };
    Ok(format!("{label}-{order}.pdf"))
}

/// A document's PDF as `pdfBytes` finds it: the stored file, or one to draw now (`renderAndStore`).
/// Planning writes nothing, so every hand-back comes before the first write.
enum Pdf {
    Stored(Vec<u8>),
    Drawn { bytes: Vec<u8>, key: String, updated_at: DateTime<Utc> },
}

impl Pdf {
    fn bytes(&self) -> &[u8] {
        match self {
            Pdf::Stored(b) | Pdf::Drawn { bytes: b, .. } => b,
        }
    }
}

/// `pdfBytes` up to its writes: the stored bytes when the file is ready and in the bucket, else
/// the document drawn with the store's look (pdf_invoice.rs; what it cannot draw hands back).
async fn plan_pdf(ctx: &Ctx<'_>, provider: &super::storage::Provider, r: &PdfRow) -> R<Pdf> {
    if !has_pdf(r) {
        let n = r.number.as_deref().unwrap_or("This invoice");
        return Err(bad(format!("{n} was issued outside {BRAND}, so there is no PDF here")));
    }
    if let ("ready", Some(k)) = (&r.pdf_status[..], r.pdf_key.as_deref().filter(|k| !k.is_empty())) {
        if let Some(b) = provider.get(k).await? {
            return Ok(Pdf::Stored(b));
        }
    }
    // renderAndStore: printableSnapshot (the row's number on an issued document), the store's
    // settings, a new private key unless the row has one.
    let mut doc = match super::zparse::safe_parse(zprog!("document_snapshot"), &r.snapshot) {
        Ok(Some(d)) => d,
        _ => return Err(back("a snapshot the schema refuses (TS marks the PDF failed)")),
    };
    if let Some(n) = r.number.as_deref().filter(|n| !n.is_empty()) {
        if doc.get("number").and_then(Value::as_str).is_none_or(str::is_empty) {
            doc["number"] = Value::String(n.to_string());
        }
    }
    let settings = super::gst_document::invoice_settings_or_default(ctx).await?;
    let bytes = super::pdf_invoice::draw(&doc, &settings).map_err(|e| back(format!("invoice PDF: {e}")))?;
    let row = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment (newId() for the key)
            r#"select "updated_at", ({}) ::text from "invoice" where "invoice"."id" = $1"#,
            super::writes::NEW_ID_SQL
        ),
        &[&r.id],
    )
    .await?;
    let Some(row) = row else { return Err(back("the document went away")) };
    let key = match r.pdf_key.as_deref().filter(|k| !k.is_empty()) {
        Some(k) => k.to_string(),
        None => format!("stores/{}/private/invoices/{}.pdf", ctx.scope.member.store_id, row.get::<_, String>(1)),
    };
    Ok(Pdf::Drawn { bytes, key, updated_at: row.get(0) })
}

/// The writes of `renderAndStore`: the file kept, the row marked ready (if unchanged).
async fn commit_pdf(ctx: &Ctx<'_>, provider: &super::storage::Provider, id: uuid::Uuid, p: &Pdf) -> R<()> {
    let Pdf::Drawn { bytes, key, updated_at } = p else { return Ok(()) };
    provider.put(key, bytes, "application/pdf").await?;
    let now = super::kit_writes_a::now();
    exec_c(
        ctx,
        r#"update "invoice" set "pdf_key" = $2, "pdf_status" = 'ready', "pdf_error" = null, "updated_at" = $3 where ("invoice"."id" = $1 and "invoice"."updated_at" = $4)"#,
        &[&id, key, &now, updated_at],
    )
    .await?;
    Ok(())
}

/// `pdfFilename` of one document (`documentsByIds` row); a missing one is "Document not found".
pub(super) async fn pdf_name_of(ctx: &Ctx<'_>, id: uuid::Uuid) -> R<String> {
    let rows = documents_by_ids(ctx, &[id]).await?;
    let Some(row) = rows.first() else { return Err(missing("Document not found")) };
    pdf_filename(row)
}

/// `markPrinted`: the first print time of each document.
async fn mark_printed(ctx: &Ctx<'_>, ids: &[uuid::Uuid]) -> R<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let now = super::kit_writes_a::now();
    exec_c(ctx, r#"update "invoice" set "printed_at" = $2 where ("invoice"."id" = any($1) and "invoice"."printed_at" is null)"#, &[&ids, &now]).await?;
    Ok(())
}

/// `gstInvoices.download`: one document's stored PDF, marked printed.
pub(super) async fn download(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_id_only"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    super::kit_batch4::gst_required(ctx).await?;
    let rows = documents_by_ids(ctx, &[id]).await?;
    let Some(row) = rows.first() else { return Err(missing("Document not found")) };
    let provider = super::storage::provider_for(ctx).await?;
    let pdf = plan_pdf(ctx, &provider, row).await?;
    let name = pdf_filename(row)?;
    commit_pdf(ctx, &provider, row.id, &pdf).await?;
    mark_printed(ctx, &[row.id]).await?;
    Ok(V::file(name, "application/pdf", pdf.bytes().to_vec()))
}

/// `selectedIds`: the ticked ids, or the filter's first 200 by invoice date.
async fn selected_ids(ctx: &Ctx<'_>, sel: &Value) -> R<Vec<uuid::Uuid>> {
    if let Some(a) = sel.get("ids").and_then(Value::as_array) {
        let mut out = vec![];
        for x in a {
            out.push(x.as_str().and_then(|s| uuid::Uuid::parse_str(s).ok()).ok_or_else(|| back("ids"))?);
        }
        return Ok(out);
    }
    let f = In::new(sel.get("filter").cloned().unwrap_or(json!({})));
    let mut s = super::order_where::Sql::default();
    let w = super::kit_batch4::gst_doc_filter(&f, &mut s).map_err(|e| match e {
        Out::Err(_) => back("filter: refused (TS answers)"),
        other => other,
    })?;
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: at most 201 ids (the 200 cap + 1 to see a tie at the edge)
            r#"select "id", "invoice_date" from "invoice" where {w} order by "invoice"."invoice_date" limit 201"#
        ),
        &s.refs(),
    )
    .await?;
    if rows.len() > 200 && rows[199].get::<_, Option<DateTime<Utc>>>(1) == rows[200].get::<_, Option<DateTime<Utc>>>(1) {
        return Err(back("the 200 cap falls between equal invoice dates"));
    }
    Ok(rows.iter().take(200).map(|r| r.get(0)).collect())
}

/// `bulkDownload` / `bulkPrint` (behind `heavy('bulk')`): every stored PDF is read and the file
/// made before the budget hit, so a hand-back never costs it twice.
async fn bulk(ctx: &Ctx<'_>, i: &In, print: bool) -> R<V> {
    let sel = parse_in(zprog!("in_gst_check_bulk_pdfs"), i)?;
    if !super::kit_batch4::app_entry(ctx, "gst-invoices").await?.0 {
        super::heavy::heavy(ctx, "bulk").await?;
        return Err(installed_first());
    }
    let ids = selected_ids(ctx, &sel).await?;
    let rows: Vec<PdfRow> = documents_by_ids(ctx, &ids).await?.into_iter().filter(has_pdf).collect();
    if rows.is_empty() {
        super::heavy::heavy(ctx, "bulk").await?;
        return Err(bad("None of the selected invoices has a PDF. Recorded invoices need Make PDF first."));
    }
    for w in rows.windows(2) {
        if w[0].issued_at == w[1].issued_at {
            return Err(back("two documents issued at one instant (TS keeps row order)"));
        }
    }
    let provider = super::storage::provider_for(ctx).await?;
    let mut plans: Vec<Pdf> = vec![];
    let mut files: Vec<(String, Vec<u8>)> = vec![];
    for r in &rows {
        let p = plan_pdf(ctx, &provider, r).await?;
        files.push((pdf_filename(r)?, p.bytes().to_vec()));
        plans.push(p);
    }
    let out = if print {
        V::file("invoices-print.pdf", "application/pdf", super::files_out::merge_pdfs(&files.into_iter().map(|f| f.1).collect::<Vec<_>>())?)
    } else {
        V::file("invoices.zip", "application/zip", zip_files(files)?)
    };
    super::heavy::heavy(ctx, "bulk").await?;
    for (r, p) in rows.iter().zip(&plans) {
        commit_pdf(ctx, &provider, r.id, p).await?;
    }
    mark_printed(ctx, &rows.iter().map(|r| r.id).collect::<Vec<_>>()).await?;
    Ok(out)
}

/// `gstInvoices.bulkDownload`: a zip of the stored PDFs.
pub(super) async fn bulk_download(ctx: &Ctx<'_>, i: In) -> R<V> {
    bulk(ctx, &i, false).await
}

/// `gstInvoices.bulkPrint`: one merged PDF of the stored PDFs.
pub(super) async fn bulk_print(ctx: &Ctx<'_>, i: In) -> R<V> {
    bulk(ctx, &i, true).await
}
