//! The courier bill import (29 Dec): `shipments.importCourierBill` (routers/shipments-charges.ts →
//! core shipping/courier-bill/import.ts `importCourierBill` → billed-charges.ts
//! `applyBilledCharges`).
//!
//! Ported whole: the input checks, the base64 read like `Buffer.from(.., 'base64')`, the 8 MB cap,
//! the file's tables (an .xlsx through `calamine`, owner OK 29 Dec, else CSV text read like
//! `TextDecoder` + `parseCsv`), the two bill readers (Delhivery's wallet export,
//! `delhiveryWalletBills`, and the simple AWB / Amount / Charged weight sheet, `simpleBills`) with
//! their column detection, number and date reading and skipped rows, then the write on this store's
//! shipments with `provider` by AWB (500 AWBs per lookup, the `booked_*` columns kept once, the
//! charge history merged by ref, capped at 40, oldest first), and the answer
//! `{ matched, updated, unmatched (first 20), format, parcels, unmatchedCount }`. A file this
//! reader does not know is TS's BAD_REQUEST with the same words.
//!
//! Hands back (before any write): a simple bill whose date cell is not ISO text
//! (`new Date(text)` then runs V8's own date guesser, partly in the server's time zone), and an
//! ISO date-time with no offset (local time). See `date_of`.
//!
//! Where the .xlsx read can differ from TS's own reader (xlsx.ts), all outside real exports:
//! calamine starts a sheet at its first row holding a value, TS at its first `<row>` element (a
//! styled empty first row makes TS miss the header); a broken zip says "invalid zip data" (fflate's
//! usual words) and a zip that is no workbook "No sheets found in the spreadsheet.".
use super::askai_actions::js_number;
use super::askai_actions_a::{js_num, js_round, js_trim};
use super::writes::record_change;
use super::{exec_c, query_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, NaiveDate, Utc};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::OnceLock;
use uuid::Uuid;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[("shipments.importCourierBill", spec("orders.write", true))];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "shipments.importCourierBill" => import_courier_bill(ctx, i).await,
        _ => return None,
    })
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

/// `CourierBillUnreadable` → `ORPCError('BAD_REQUEST', { message })`.
fn unreadable(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// `COURIER_BILL_MAX_BYTES`.
const MAX_BYTES: usize = 8_000_000;
/// `Math.ceil(COURIER_BILL_MAX_BYTES / 3) * 4`.
const MAX_BASE64: usize = MAX_BYTES.div_ceil(3) * 4;
/// xlsx.ts `MAX_UNZIPPED_BYTES`.
const MAX_UNZIPPED: u64 = 40_000_000;
/// billed-charges.ts `HISTORY_MAX`.
const HISTORY_MAX: usize = 40;

fn re(cell: &'static OnceLock<regex::Regex>, src: &str) -> &'static regex::Regex {
    cell.get_or_init(|| regex::Regex::new(src).expect("courier bill regex"))
}

/// JS `\s` (and what `trim()` drops).
const JS_WS: &str = r"\t\n\x0B\x0C\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}";

/// JS `.` without the `s` flag.
const JS_DOT: &str = r"[^\n\r\x{2028}\x{2029}]";

// ---- input -------------------------------------------------------------------------------------

struct Input {
    provider: String,
    data: String,
}

fn u16len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `z.object({ provider: z.string().trim().min(1).max(60), fileName: z.string().trim().max(200),
/// dataBase64: z.string().min(1).max(MAX_BASE64) })`.
fn input(i: &In) -> R<Input> {
    let Value::Object(o) = i.raw() else { return Err(bad("not an object")) };
    let Some(Value::String(provider)) = o.get("provider") else { return Err(bad("provider")) };
    let provider = js_trim(provider);
    if u16len(provider) < 1 || u16len(provider) > 60 {
        return Err(bad("provider"));
    }
    let Some(Value::String(file)) = o.get("fileName") else { return Err(bad("fileName")) };
    if u16len(js_trim(file)) > 200 {
        return Err(bad("fileName"));
    }
    let Some(Value::String(data)) = o.get("dataBase64") else { return Err(bad("dataBase64")) };
    if data.is_empty() || u16len(data) > MAX_BASE64 {
        return Err(bad("dataBase64"));
    }
    Ok(Input { provider: provider.to_string(), data: data.clone() })
}

/// `Buffer.from(s, 'base64')`: both alphabets, stops at '=', skips anything else.
fn base64_lenient(s: &str) -> Vec<u8> {
    let (mut acc, mut bits, mut out) = (0u32, 0u32, Vec::with_capacity(s.len() / 4 * 3));
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            _ => continue,
        };
        acc = ((acc << 6) | u32::from(v)) & 0xff_ffff;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
    }
    out
}

// ---- the file's tables -------------------------------------------------------------------------

type Table = Vec<Vec<String>>;

/// `courierBillTables`: one table per sheet of an .xlsx, else the CSV text as one table.
fn tables(bytes: &[u8]) -> Result<Vec<Table>, String> {
    if bytes.len() > MAX_BYTES {
        return Err("The file is too large. Export a shorter date range.".into());
    }
    if is_zip(bytes) {
        return xlsx_tables(bytes).map_err(|m| if m.is_empty() { "The spreadsheet could not be read.".into() } else { m });
    }
    // `new TextDecoder().decode(bytes)` drops one BOM; `parseCsv` drops another.
    let text = String::from_utf8_lossy(bytes);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    Ok(vec![super::kit_writes_apps7::parse_csv(text)])
}

/// xlsx.ts `isZip`.
fn is_zip(bytes: &[u8]) -> bool {
    bytes.len() > 4 && bytes[0] == 0x50 && bytes[1] == 0x4b
}

/// `xlsxSheets(bytes).map((s) => s.rows)`, read with calamine. Err carries TS's message.
fn xlsx_tables(bytes: &[u8]) -> Result<Vec<Table>, String> {
    use calamine::Reader;
    // fflate's unzip: every entry's unzipped size counted; past 40 MB the file is refused.
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| "invalid zip data".to_string())?;
    let mut total: u64 = 0;
    for n in 0..zip.len() {
        let f = zip.by_index_raw(n).map_err(|_| "invalid zip data".to_string())?;
        total = total.saturating_add(f.size());
        if total > MAX_UNZIPPED {
            return Err("The spreadsheet is too large to read.".into());
        }
    }
    let no_sheets = || "No sheets found in the spreadsheet.".to_string();
    let mut wb: calamine::Xlsx<_> = calamine::Xlsx::new(std::io::Cursor::new(bytes)).map_err(|_| no_sheets())?;
    let mut out = Vec::new();
    for name in wb.sheet_names() {
        let Ok(range) = wb.worksheet_range(&name) else { continue };
        out.push(range.rows().map(|r| r.iter().map(cell_text).collect()).collect());
    }
    if out.is_empty() {
        return Err(no_sheets());
    }
    Ok(out)
}

/// The cell's text as xlsx.ts reads it: shared / inline strings as written, a number cell's
/// `<v>` (a JS number's text: the parsers only `Number()` it or test it for digits), booleans
/// TRUE / FALSE, an error cell's code. Date-formatted numbers stay serial numbers.
fn cell_text(d: &calamine::Data) -> String {
    use calamine::Data;
    match d {
        Data::Empty => String::new(),
        Data::String(s) | Data::DateTimeIso(s) | Data::DurationIso(s) => s.clone(),
        Data::Float(f) => js_num(*f),
        Data::Int(n) => n.to_string(),
        Data::Bool(b) => (if *b { "TRUE" } else { "FALSE" }).into(),
        Data::DateTime(t) => js_num(t.as_f64()),
        Data::Error(e) => e.to_string(),
    }
}

// ---- bills -------------------------------------------------------------------------------------

/// One charge or refund (`BilledChargeEntry`).
#[derive(Debug, Clone, PartialEq)]
struct Entry {
    at: DateTime<Utc>,
    paise: f64,
    insurance: bool,
    status: Option<String>,
    grams: Option<f64>,
    reference: Option<String>,
}

impl Entry {
    fn json(&self) -> Value {
        let mut m = Map::new();
        m.insert("at".into(), json!(iso(self.at)));
        m.insert("paise".into(), num(self.paise));
        m.insert("kind".into(), json!(if self.insurance { "insurance" } else { "freight" }));
        if let Some(s) = &self.status {
            m.insert("status".into(), json!(s));
        }
        if let Some(g) = self.grams {
            m.insert("weightGrams".into(), num(g));
        }
        if let Some(r) = &self.reference {
            m.insert("ref".into(), json!(r));
        }
        Value::Object(m)
    }
}

/// `BilledCharge` (absent and null are the same to `applyBilledCharges`).
#[derive(Debug, Clone, PartialEq, Default)]
struct Bill {
    freight: Option<f64>,
    insurance: Option<f64>,
    initial: Option<f64>,
    grams: Option<f64>,
    zone: Option<String>,
    mode: Option<String>,
    at: Option<DateTime<Utc>>,
    entries: Vec<Entry>,
}

impl Bill {
    /// The shape the parity cases hold (tools/courier_bill_gen.ts).
    #[cfg(test)]
    fn json(&self) -> Value {
        json!({
            "freightPaise": self.freight.map(num),
            "insurancePaise": self.insurance.map(num),
            "initialPaise": self.initial.map(num),
            "chargedWeightGrams": self.grams.map(num),
            "zone": self.zone,
            "mode": self.mode,
            "at": self.at.map(iso),
            "entries": self.entries.iter().map(Entry::json).collect::<Vec<_>>(),
        })
    }
}

fn num(n: f64) -> Value {
    super::askai_kit::js_number(n)
}

/// `Date.prototype.toISOString()`.
fn iso(t: DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// AWB → bill, in the order the file first names each AWB (a JS `Map`).
#[derive(Debug, Default)]
struct Bills {
    list: Vec<(String, Bill)>,
    at: HashMap<String, usize>,
}

impl Bills {
    /// `map.set(awb, bill)`: a known AWB keeps its place.
    fn set(&mut self, awb: String, bill: Bill) {
        match self.at.get(&awb) {
            Some(&n) => self.list[n].1 = bill,
            None => {
                self.at.insert(awb.clone(), self.list.len());
                self.list.push((awb, bill));
            }
        }
    }
}

/// `CourierBillFormat`.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Format {
    Wallet,
    Simple,
}

impl Format {
    fn name(self) -> &'static str {
        match self {
            Format::Wallet => "delhivery_wallet",
            Format::Simple => "simple",
        }
    }
}

/// Why a file gave no bills: TS's BAD_REQUEST message, or a hand-back to TS.
#[derive(Debug, PartialEq)]
enum Refused {
    Unreadable(String),
    Back(String),
}

/// `readCourierBill`: each AWB's bill and the format it was read as.
fn read_courier_bill(bytes: &[u8]) -> Result<(Format, Bills), Refused> {
    let tables = tables(bytes).map_err(Refused::Unreadable)?;
    if tables.iter().any(|t| t.first().is_some_and(|h| is_wallet(h))) {
        return Ok((Format::Wallet, wallet_bills(&tables)));
    }
    if tables.iter().any(|t| t.first().is_some_and(|h| simple_columns(h).is_some())) {
        return simple_bills(&tables).map(|b| (Format::Simple, b)).map_err(Refused::Back);
    }
    Err(Refused::Unreadable(
        "This file has no AWB and charge columns. Upload the courier’s wallet export, or a sheet with AWB, Amount and Charged weight columns.".into(),
    ))
}

/// `s.trim().toLowerCase()`.
fn norm(s: &str) -> String {
    js_trim(s).to_lowercase()
}

/// `new Date('YYYY-MM-DDTHH:MM:SS+05:30')` from its parts (V8: day 1-31 rolls over the month's
/// end, 24:00:00 is the next midnight). None for an Invalid Date.
fn ist(y: i32, mo: u32, d: u32, h: u32, mi: u32, s: u32) -> Option<DateTime<Utc>> {
    utc_parts(y, mo, d, h, mi, s, 0, -330)
}

/// Parts at `offset_min` minutes from UTC, with V8's ranges and roll-over.
#[allow(clippy::too_many_arguments)]
fn utc_parts(y: i32, mo: u32, d: u32, h: u32, mi: u32, s: u32, ms: u32, offset_min: i64) -> Option<DateTime<Utc>> {
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || mi > 59 || s > 59 {
        return None;
    }
    if h > 24 || (h == 24 && (mi != 0 || s != 0 || ms != 0)) {
        return None;
    }
    let first = NaiveDate::from_ymd_opt(y, mo, 1)?.and_hms_opt(0, 0, 0)?.and_utc();
    let ms_total = (i64::from(d) - 1) * 86_400_000 + i64::from(h) * 3_600_000 + i64::from(mi) * 60_000 + i64::from(s) * 1000 + i64::from(ms);
    first.checked_add_signed(chrono::Duration::milliseconds(ms_total + offset_min * 60_000))
}

fn parse_u(s: &str) -> u32 {
    s.parse().unwrap_or(u32::MAX)
}

// ---- Delhivery's wallet export -----------------------------------------------------------------

const WALLET_HEADERS: [&str; 6] = ["date & time", "miles", "awb", "txn id", "type", "description"];

/// `isDelhiveryWallet`.
fn is_wallet(header: &[String]) -> bool {
    let names: Vec<String> = header.iter().map(|h| norm(h)).collect();
    WALLET_HEADERS.iter().all(|h| names.iter().any(|n| n == h))
}

/// `istDate`: "2026-12-02 14:25:11" in IST (anything after the time is ignored).
fn ist_date(text: &str) -> Option<DateTime<Utc>> {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    let c = re(&RE, r"^([0-9]{4})-([0-9]{2})-([0-9]{2})[ T]([0-9]{2}):([0-9]{2})(?::([0-9]{2}))?").captures(js_trim(text))?;
    let g = |n: usize| c.get(n).map_or("00", |m| m.as_str());
    ist(g(1).parse().ok()?, parse_u(g(2)), parse_u(g(3)), parse_u(g(4)), parse_u(g(5)), parse_u(g(6)))
}

/// delhivery-wallet.ts `str`.
fn jstr(v: Option<&Value>) -> Option<String> {
    match v {
        Some(Value::String(s)) if !js_trim(s).is_empty() => Some(js_trim(s).to_string()),
        _ => None,
    }
}

/// `String(v)` the way `Array.prototype.join` writes an element.
fn join_text(v: &Value) -> Option<String> {
    Some(match v {
        Value::Null => String::new(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => js_num(n.as_f64()?),
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(join_text).collect::<Option<Vec<_>>>()?.join(","),
        Value::Object(_) => "[object Object]".into(),
    })
}

/// JS `Number(v)` for a parsed JSON value (`undefined` is NaN).
fn json_number(v: Option<&Value>) -> f64 {
    match v {
        None | Some(Value::Object(_)) => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => js_number(s).unwrap_or(f64::NAN),
        Some(a @ Value::Array(_)) => join_text(a).and_then(|t| js_number(&t)).unwrap_or(f64::NAN),
    }
}

#[derive(Debug, Clone)]
struct WalletRow {
    at: DateTime<Utc>,
    paise: f64,
    awb: String,
    txn: String,
    credit: bool,
    insurance: bool,
    status: Option<String>,
    grams: Option<f64>,
    zone: Option<String>,
    mode: Option<String>,
}

/// `walletRow`: one export row, or None for a row that is no parcel's freight or insurance.
fn wallet_row(cells: &[String], col: &dyn Fn(&str) -> Option<usize>) -> Option<WalletRow> {
    let cell = |name: &str| -> String { js_trim(col(name).and_then(|i| cells.get(i)).map_or("", String::as_str)).to_string() };
    static AWB: OnceLock<regex::Regex> = OnceLock::new();
    static MONEY: OnceLock<regex::Regex> = OnceLock::new();
    let awb = cell("awb");
    let at = ist_date(&cell("date & time"));
    let amount = js_number(&re(&MONEY, &format!("[₹,{JS_WS}]")).replace_all(&cell("miles"), "")).unwrap_or(f64::NAN);
    let kind = cell("type").to_lowercase();
    if !re(&AWB, "^[0-9]{6,}$").is_match(&awb) || !amount.is_finite() || amount <= 0.0 {
        return None;
    }
    let at = at?;
    if kind != "debit" && kind != "credit" {
        return None;
    }
    let json: Value = serde_json::from_str(&cell("description")).ok().filter(Value::is_object).unwrap_or_else(|| json!({}));
    let notes = jstr(json.get("notes")).map(|n| n.to_lowercase()).unwrap_or_default();
    let base = WalletRow {
        at,
        paise: js_round(amount * 100.0),
        awb,
        txn: cell("txn id"),
        credit: kind == "credit",
        insurance: false,
        status: None,
        grams: None,
        zone: None,
        mode: None,
    };
    if notes.contains("protect") {
        return Some(WalletRow { insurance: true, ..base });
    }
    // A claim payout, or a row this reader does not know.
    let status = jstr(json.get("st"))?;
    let grams = json_number(json.get("cgm"));
    Some(WalletRow {
        status: Some(status),
        grams: (grams.is_finite() && grams > 0.0).then(|| js_round(grams)),
        zone: jstr(json.get("zn")),
        mode: jstr(json.get("md")),
        ..base
    })
}

/// `billOf`: one AWB's rows as its bill.
fn bill_of(mut rows: Vec<WalletRow>) -> Bill {
    // Oldest first; at the same second a refund before the charge it makes room for.
    rows.sort_by(|a, b| a.at.cmp(&b.at).then(b.credit.cmp(&a.credit)));
    let freight: Vec<&WalletRow> = rows.iter().filter(|r| !r.insurance).collect();
    let insurance: Vec<&WalletRow> = rows.iter().filter(|r| r.insurance).collect();
    let net = |list: &[&WalletRow]| list.iter().fold(0.0, |s, r| s + if r.credit { -r.paise } else { r.paise });
    // A refund first stands for the booking debit made before the export's window.
    let before = match freight.first() {
        Some(r) if r.credit => r.paise,
        _ => 0.0,
    };
    let first_debit = freight.iter().find(|r| !r.credit);
    let last_debit = freight.iter().rev().find(|r| !r.credit);
    let latest = freight.last().or(insurance.last());
    // `before || firstDebit?.paise || null`.
    let initial = if before != 0.0 {
        Some(before)
    } else {
        first_debit.map(|r| r.paise).filter(|p| *p != 0.0)
    };
    Bill {
        freight: (!freight.is_empty()).then(|| (before + net(&freight)).max(0.0)),
        insurance: (!insurance.is_empty()).then(|| net(&insurance).max(0.0)),
        initial,
        grams: last_debit.and_then(|r| r.grams),
        zone: last_debit.and_then(|r| r.zone.clone()),
        mode: last_debit.and_then(|r| r.mode.clone()),
        at: last_debit.or(latest).map(|r| r.at),
        entries: rows
            .iter()
            .map(|r| Entry {
                at: r.at,
                paise: if r.credit { -r.paise } else { r.paise },
                insurance: r.insurance,
                status: r.status.clone(),
                grams: r.grams.filter(|g| *g != 0.0),
                reference: Some(r.txn.clone()).filter(|t| !t.is_empty()),
            })
            .collect(),
    }
}

/// `delhiveryWalletBills`: rows repeated across sheets count once, by their Txn ID.
fn wallet_bills(tables: &[Table]) -> Bills {
    let mut seen = std::collections::HashSet::new();
    let mut order: Vec<String> = Vec::new();
    let mut by_awb: HashMap<String, Vec<WalletRow>> = HashMap::new();
    for table in tables {
        let Some((header, rows)) = table.split_first() else { continue };
        if !is_wallet(header) {
            continue;
        }
        let names: Vec<String> = header.iter().map(|h| norm(h)).collect();
        let col = |name: &str| names.iter().position(|n| n == name);
        for cells in rows {
            let Some(row) = wallet_row(cells, &col) else { continue };
            let key = if row.txn.is_empty() {
                format!("{}|{}|{}|{}|{}", row.awb, row.at.timestamp_millis(), js_num(row.paise), row.credit, if row.insurance { "insurance" } else { "freight" })
            } else {
                row.txn.clone()
            };
            if !seen.insert(key) {
                continue;
            }
            if !by_awb.contains_key(&row.awb) {
                order.push(row.awb.clone());
            }
            by_awb.entry(row.awb.clone()).or_default().push(row);
        }
    }
    let mut out = Bills::default();
    for awb in order {
        let rows = by_awb.remove(&awb).unwrap_or_default();
        out.set(awb, bill_of(rows));
    }
    out
}

// ---- the simple bill sheet ---------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq)]
struct Columns {
    awb: usize,
    amount: usize,
    weight: Option<usize>,
    grams: bool,
    date: Option<usize>,
}

/// `simpleBillColumns`: None when the header has no AWB or no amount column.
fn simple_columns(header: &[String]) -> Option<Columns> {
    static AWB: OnceLock<regex::Regex> = OnceLock::new();
    static AMOUNT: OnceLock<regex::Regex> = OnceLock::new();
    static WEIGHT: OnceLock<regex::Regex> = OnceLock::new();
    static GRAMS: OnceLock<regex::Regex> = OnceLock::new();
    static DATE: OnceLock<regex::Regex> = OnceLock::new();
    let names: Vec<String> = header.iter().map(|h| norm(h)).collect();
    let find = |r: &regex::Regex| names.iter().position(|n| r.is_match(n));
    let awb = find(re(&AWB, r"^(awb|awb no\.?|awb number|waybill|tracking( number| no\.?| id)?)$"))?;
    let amount = find(re(&AMOUNT, &format!(r"(total|billed|freight|shipping){JS_DOT}*(charge|amount)|^(amount|charge|charges)(?-u:\b)")))?;
    let weight = find(re(&WEIGHT, &format!("(charged|chargeable|billed){JS_DOT}*weight")));
    let weight_name = weight.map_or("", |w| names[w].as_str());
    Some(Columns {
        awb,
        amount,
        weight,
        grams: re(&GRAMS, r"\(g\)|(?-u:\b)grams?(?-u:\b)|(?-u:\b)gm(?-u:\b)").is_match(weight_name),
        date: find(re(&DATE, r"^(date|charged on|billed on|date & time)$")),
    })
}

/// simple-bill.ts `number`: `Number(text without ₹ , spaces rs rs. inr)`, NaN when unreadable.
fn number(text: Option<&String>) -> f64 {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    let t = text.map_or("", String::as_str);
    let clean = re(&RE, &format!(r"[₹,{JS_WS}]|[rR][sS]\.?|[iI][nN][rR]")).replace_all(t, "");
    js_number(&clean).filter(|n| n.is_finite()).unwrap_or(f64::NAN)
}

/// simple-bill.ts `dateOf`: ISO, or "YYYY-MM-DD HH:MM" read as IST; None when unreadable.
/// Err (hand back) where TS's `new Date(text)` would run V8's own guesser or the server's zone.
fn date_of(text: Option<&String>) -> Result<Option<DateTime<Utc>>, String> {
    static PLAIN: OnceLock<regex::Regex> = OnceLock::new();
    static ISO: OnceLock<regex::Regex> = OnceLock::new();
    let t = js_trim(text.map_or("", String::as_str));
    if t.is_empty() {
        return Ok(None);
    }
    if let Some(c) = re(&PLAIN, r"^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[ T]([0-9]{2}):([0-9]{2})(?::([0-9]{2}))?)?$").captures(t) {
        let g = |n: usize| c.get(n).map_or("00", |m| m.as_str());
        let y: i32 = g(1).parse().map_err(|_| "date".to_string())?;
        return Ok(ist(y, parse_u(g(2)), parse_u(g(3)), parse_u(g(4)), parse_u(g(5)), parse_u(g(6))));
    }
    // `new Date(t)`: the ES date-time format first (V8's ISO reader).
    let iso = re(
        &ISO,
        r"^([+-][0-9]{6}|[0-9]{4})(?:-([0-9]{2})(?:-([0-9]{2}))?)?(?:T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]+))?)?(Z|[+-][0-9]{2}:[0-9]{2})?)?$",
    );
    let Some(c) = iso.captures(t) else {
        return Err(format!("simple bill date {t:?}: only V8 reads it (new Date)"));
    };
    let has_time = c.get(4).is_some();
    let offset = match c.get(8).map(|m| m.as_str()) {
        Some("Z") => 0,
        Some(o) => {
            let sign = if o.starts_with('-') { -1 } else { 1 };
            let (h, m) = (parse_u(&o[1..3]), parse_u(&o[4..6]));
            if h > 23 || m > 59 {
                return Ok(None);
            }
            sign * i64::from(h * 60 + m)
        }
        // A date-time without an offset is local time: the TS server's zone.
        None if has_time => return Err(format!("simple bill date {t:?}: local time")),
        None => 0,
    };
    let y_text = &c[1];
    if y_text == "-000000" {
        return Ok(None);
    }
    let y: i32 = y_text.parse().map_err(|_| "date".to_string())?;
    let part = |n: usize, d: &str| c.get(n).map_or(parse_u(d), |m| parse_u(m.as_str()));
    let ms = c.get(7).map_or(0, |m| {
        let f = m.as_str();
        let three: String = f.chars().chain("000".chars()).take(3).collect();
        parse_u(&three)
    });
    Ok(utc_parts(y, part(2, "1"), part(3, "1"), part(4, "0"), part(5, "0"), part(6, "0"), ms, -offset))
}

/// `simpleBills`: the first table whose header is a simple bill; a later row wins.
fn simple_bills(tables: &[Table]) -> Result<Bills, String> {
    let mut out = Bills::default();
    for table in tables {
        let Some((header, rows)) = table.split_first() else { continue };
        let Some(cols) = simple_columns(header) else { continue };
        for cells in rows {
            let awb = js_trim(cells.get(cols.awb).map_or("", String::as_str)).to_string();
            let rupees = number(cells.get(cols.amount));
            if awb.is_empty() || !rupees.is_finite() || rupees < 0.0 {
                continue;
            }
            let w = cols.weight.map_or(f64::NAN, |c| number(cells.get(c)));
            let grams = (w.is_finite() && w > 0.0).then(|| js_round(if cols.grams { w } else { w * 1000.0 }));
            let at = match cols.date {
                Some(c) => date_of(cells.get(c))?,
                None => None,
            };
            out.set(awb, Bill { freight: Some(js_round(rupees * 100.0)), grams, at, ..Bill::default() });
        }
        return Ok(out);
    }
    Ok(out)
}

// ---- applyBilledCharges ------------------------------------------------------------------------

/// The shipment columns the bill reads and writes.
#[derive(Debug, Clone, PartialEq)]
struct Ship {
    id: Uuid,
    courier_charge: Option<i32>,
    insurance: Option<i32>,
    booked_charge: Option<i32>,
    booked_insurance: Option<i32>,
    billed_charge: Option<i32>,
    billed_insurance: Option<i32>,
    grams: Option<i32>,
    billed_at: Option<DateTime<Utc>>,
    zone: Option<String>,
    mode: Option<String>,
    history: Option<Value>,
}

/// What the update sets (every bill column; the ones TS leaves out keep their value).
#[derive(Debug, Clone, PartialEq)]
struct Write {
    courier_charge: Option<f64>,
    billed_charge: Option<f64>,
    booked_charge: Option<f64>,
    insurance: Option<f64>,
    billed_insurance: Option<f64>,
    booked_insurance: Option<f64>,
    grams: Option<f64>,
    zone: Option<String>,
    mode: Option<String>,
    billed_at: DateTime<Utc>,
    history: Value,
}

/// billed-charges.ts `positive`.
fn positive(n: Option<f64>) -> Option<f64> {
    n.filter(|n| n.is_finite() && *n >= 0.0).map(js_round)
}

fn f(n: Option<i32>) -> Option<f64> {
    n.map(f64::from)
}

/// `entryKey`: its ref, else `${at}|${paise}|${kind}` (of a stored entry as JS reads it).
fn entry_key(e: &Value) -> String {
    let text = |v: Option<&Value>| match v {
        None => "undefined".to_string(),
        Some(Value::String(s)) => s.clone(),
        Some(v) => join_text(v).unwrap_or_default(),
    };
    match e.get("ref") {
        Some(Value::String(r)) if !r.is_empty() => r.clone(),
        _ => format!("{}|{}|{}", text(e.get("at")), text(e.get("paise")), text(e.get("kind"))),
    }
}

/// `mergeChargeHistory`: old history plus the new entries, each once (by its key), oldest first,
/// the last 40 kept.
fn merge_history(old: Option<&Value>, add: &[Entry]) -> Vec<Value> {
    let mut list: Vec<(String, Value)> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    let mut put = |e: Value| {
        let k = entry_key(&e);
        match at.get(&k) {
            Some(&n) => list[n].1 = e,
            None => {
                at.insert(k.clone(), list.len());
                list.push((k, e));
            }
        }
    };
    if let Some(Value::Array(old)) = old {
        for e in old {
            put(e.clone());
        }
    }
    for e in add {
        put(e.json());
    }
    let mut out: Vec<Value> = list.into_iter().map(|(_, e)| e).collect();
    let at_of = |e: &Value| e.get("at").and_then(Value::as_str).map(String::from).unwrap_or_default();
    out.sort_by(|a, b| crate::collate::locale_cmp(&at_of(a), &at_of(b)));
    let skip = out.len().saturating_sub(HISTORY_MAX);
    out.split_off(skip)
}

/// One matched shipment: the write TS makes, or None when nothing changed.
fn plan(row: &Ship, bill: &Bill, now: DateTime<Utc>) -> Option<Write> {
    let freight = positive(bill.freight);
    let insurance = positive(bill.insurance);
    let grams = positive(bill.grams).filter(|g| *g != 0.0);
    let first_bill = row.billed_charge.is_none() && freight.is_some();
    let (courier_charge, billed_charge, booked_charge) = match freight {
        Some(fr) => (Some(fr), Some(fr), if first_bill { positive(bill.initial).or(f(row.courier_charge)) } else { f(row.booked_charge) }),
        None => (f(row.courier_charge), f(row.billed_charge), f(row.booked_charge)),
    };
    let (ins, billed_ins, booked_ins) = match insurance {
        Some(i) => (Some(i), Some(i), if row.billed_insurance.is_none() { f(row.insurance) } else { f(row.booked_insurance) }),
        None => (f(row.insurance), f(row.billed_insurance), f(row.booked_insurance)),
    };
    let next_grams = grams.or(f(row.grams));
    let trimmed = |v: &Option<String>, old: &Option<String>| v.as_deref().map(js_trim).filter(|s| !s.is_empty()).map(String::from).or_else(|| old.clone());
    let zone = trimmed(&bill.zone, &row.zone);
    let mode = trimmed(&bill.mode, &row.mode);
    let history = merge_history(row.history.as_ref(), &bill.entries);
    let old_len = match &row.history {
        Some(Value::Array(a)) => a.len(),
        _ => 0,
    };
    let changed = (freight.is_some() && freight != f(row.billed_charge))
        || (insurance.is_some() && insurance != f(row.billed_insurance))
        || next_grams != f(row.grams)
        || zone != row.zone
        || mode != row.mode
        || history.len() != old_len;
    if !changed {
        return None;
    }
    // A stored time comes back to TS as a JS Date: milliseconds.
    let billed_at = bill.at.or(row.billed_at.map(|t| DateTime::from_timestamp_millis(t.timestamp_millis()).unwrap_or(t))).unwrap_or(now);
    Some(Write {
        courier_charge,
        billed_charge,
        booked_charge,
        insurance: ins,
        billed_insurance: billed_ins,
        booked_insurance: booked_ins,
        grams: next_grams,
        zone,
        mode,
        billed_at,
        history: Value::Array(history),
    })
}

/// A JS number bound to an `integer` column: out of range is Postgres's error, a 500 in TS.
fn int4(n: Option<f64>) -> R<Option<i32>> {
    match n {
        None => Ok(None),
        Some(n) if n >= f64::from(i32::MIN) && n <= f64::from(i32::MAX) && n.fract() == 0.0 => Ok(Some(n as i32)),
        Some(_) => Err(Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))),
    }
}

/// `{ matched, updated, unmatched }`.
struct Applied {
    matched: usize,
    updated: usize,
    unmatched: Vec<String>,
}

/// `applyBilledCharges(tx, provider, bills, { source: 'import' })`.
async fn apply(ctx: &Ctx<'_>, provider: &str, bills: &Bills, now: DateTime<Utc>) -> R<Applied> {
    let mut out = Applied { matched: 0, updated: 0, unmatched: Vec::new() };
    if bills.list.is_empty() {
        return Ok(out);
    }
    let waybills: Vec<String> = bills.list.iter().map(|(w, _)| w.clone()).collect();
    let mut by_waybill: HashMap<String, Ship> = HashMap::new();
    for chunk in waybills.chunks(500) {
        let chunk: Vec<String> = chunk.to_vec();
        let rows = query_c(
            ctx,
            r#"select "id", "waybill", "courier_charge_paise", "insurance_paise", "booked_charge_paise", "booked_insurance_paise", "billed_charge_paise", "billed_insurance_paise", "charged_weight_grams", "billed_at", "billed_zone", "billed_mode", "charge_history" from "shipment" where ("shipment"."provider" = $1 and "shipment"."waybill" = any($2))"#,
            &[&provider, &chunk],
        )
        .await?;
        for r in rows {
            by_waybill.insert(
                r.get(1),
                Ship {
                    id: r.get(0),
                    courier_charge: r.get(2),
                    insurance: r.get(3),
                    booked_charge: r.get(4),
                    booked_insurance: r.get(5),
                    billed_charge: r.get(6),
                    billed_insurance: r.get(7),
                    grams: r.get(8),
                    billed_at: r.get(9),
                    zone: r.get(10),
                    mode: r.get(11),
                    history: r.get(12),
                },
            );
        }
    }
    for (waybill, bill) in &bills.list {
        let Some(row) = by_waybill.get(waybill) else {
            out.unmatched.push(waybill.clone());
            continue;
        };
        out.matched += 1;
        let Some(w) = plan(row, bill, now) else { continue };
        exec_c(
            ctx,
            r#"update "shipment" set "courier_charge_paise" = $2, "billed_charge_paise" = $3, "booked_charge_paise" = $4, "insurance_paise" = $5, "billed_insurance_paise" = $6, "booked_insurance_paise" = $7, "charged_weight_grams" = $8, "billed_zone" = $9, "billed_mode" = $10, "billed_at" = $11, "billed_source" = 'import', "charge_history" = $12, "updated_at" = $13 where "shipment"."id" = $1"#,
            &[
                &row.id,
                &int4(w.courier_charge)?,
                &int4(w.billed_charge)?,
                &int4(w.booked_charge)?,
                &int4(w.insurance)?,
                &int4(w.billed_insurance)?,
                &int4(w.booked_insurance)?,
                &int4(w.grams)?,
                &w.zone,
                &w.mode,
                &w.billed_at,
                &w.history,
                &now,
            ],
        )
        .await?;
        out.updated += 1;
    }
    Ok(out)
}

// ---- the procedure -----------------------------------------------------------------------------

async fn import_courier_bill(ctx: &Ctx<'_>, i: In) -> R<V> {
    let inp = input(&i)?;
    let bytes = base64_lenient(&inp.data);
    let (format, bills) = match read_courier_bill(&bytes) {
        Ok(x) => x,
        Err(Refused::Unreadable(m)) => return Err(unreadable(&m)),
        Err(Refused::Back(why)) => return Err(Out::Fallback(why)),
    };
    let now = super::kit_writes_a::now();
    let r = apply(ctx, &inp.provider, &bills, now).await?;
    let out = answer(&r, format, bills.list.len());
    record_change(ctx, "shipments.importCourierBill", &i, &out).await;
    Ok(out)
}

/// `{ ...r, unmatchedCount: r.unmatched.length, unmatched: r.unmatched.slice(0, 20) }`.
fn answer(r: &Applied, format: Format, parcels: usize) -> V {
    V::J(json!({
        "matched": r.matched,
        "updated": r.updated,
        "unmatched": r.unmatched.iter().take(20).collect::<Vec<_>>(),
        "format": format.name(),
        "parcels": parcels,
        "unmatchedCount": r.unmatched.len(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    fn parsed(bytes: &[u8]) -> Value {
        match read_courier_bill(bytes) {
            Ok((fmt, bills)) => json!({
                "format": fmt.name(),
                "bills": bills.list.iter().map(|(a, b)| json!([a, b.json()])).collect::<Vec<_>>(),
            }),
            Err(Refused::Unreadable(m)) => json!({ "error": m }),
            Err(Refused::Back(_)) => json!({ "back": true }),
        }
    }

    /// Every case tools/courier_bill_gen.ts wrote from the TS readers (run in wt-spa).
    #[test]
    fn parity_with_ts_readers() {
        let cases: Vec<Value> = serde_json::from_str(include_str!("courier_bill_cases.json")).expect("cases");
        assert!(cases.len() >= 20);
        let mut bad = Vec::new();
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let bytes = base64_lenient(c["base64"].as_str().unwrap());
            let got = parsed(&bytes);
            // A case TS answers with V8's own date guess hands back here.
            if c["back"] == json!(true) {
                if got != json!({ "back": true }) {
                    bad.push(format!("{name}: expected a hand-back, got {got}"));
                }
                continue;
            }
            if got != c["ts"] {
                bad.push(format!("{name}:\n  ts {}\n  rs {}", c["ts"], got));
            }
        }
        assert!(bad.is_empty(), "{} of {} differ:\n{}", bad.len(), cases.len(), bad.join("\n"));
    }

    #[test]
    fn input_checks() {
        let ok = |v: Value| input(&In::new(v)).is_ok();
        assert!(ok(json!({ "provider": " delhivery ", "fileName": "a.xlsx", "dataBase64": "QQ==" })));
        assert!(!ok(json!({ "provider": "  ", "fileName": "a", "dataBase64": "QQ==" })));
        assert!(!ok(json!({ "provider": "x".repeat(61), "fileName": "a", "dataBase64": "QQ==" })));
        assert!(!ok(json!({ "provider": "d", "fileName": "a", "dataBase64": "" })));
        assert!(!ok(json!({ "provider": "d", "dataBase64": "QQ==" })));
        assert!(!ok(json!({ "provider": "d", "fileName": "a".repeat(201), "dataBase64": "QQ==" })));
        assert!(ok(json!({ "provider": "d", "fileName": format!(" {} ", "a".repeat(200)), "dataBase64": "QQ==" })));
        assert!(!ok(json!({ "provider": "d", "fileName": "a", "dataBase64": "A".repeat(MAX_BASE64 + 1) })));
        assert!(!ok(json!("x")));
        assert_eq!(input(&In::new(json!({ "provider": " delhivery ", "fileName": "", "dataBase64": "QQ" }))).unwrap().provider, "delhivery");
        assert_eq!(MAX_BASE64, 10_666_668);
    }

    #[test]
    fn base64_like_node() {
        assert_eq!(base64_lenient("aGVsbG8="), b"hello");
        assert_eq!(base64_lenient("aGVs\nbG8"), b"hello");
        assert_eq!(base64_lenient("aGVsbG8=junk"), b"hello");
        assert_eq!(base64_lenient("-_-_"), base64_lenient("+/+/"));
        assert_eq!(base64_lenient("QQ"), b"A");
        assert_eq!(base64_lenient("Q"), b"");
    }

    #[test]
    fn refusals() {
        let big = vec![b'a'; MAX_BYTES + 1];
        assert_eq!(read_courier_bill(&big).unwrap_err(), Refused::Unreadable("The file is too large. Export a shorter date range.".into()));
        let none = read_courier_bill(b"name,price\nx,1\n").unwrap_err();
        assert!(matches!(none, Refused::Unreadable(m) if m.starts_with("This file has no AWB and charge columns.")));
        assert_eq!(read_courier_bill(b"PK\x03\x04garbage").unwrap_err(), Refused::Unreadable("invalid zip data".into()));
        // A date only V8 reads hands back.
        assert_eq!(read_courier_bill(b"AWB,Amount,Date\n123,10,02/12/2026\n").unwrap_err(), Refused::Back("simple bill date \"02/12/2026\": only V8 reads it (new Date)".into()));
    }

    #[test]
    fn columns() {
        let c = simple_columns(&s(&["Waybill", "Total charge (Rs)", "Charged weight (g)", "Date"])).unwrap();
        assert_eq!(c, Columns { awb: 0, amount: 1, weight: Some(2), grams: true, date: Some(3) });
        assert!(simple_columns(&s(&["AWB", "Weight"])).is_none());
        assert_eq!(simple_columns(&s(&["tracking id", "Charges"])).unwrap().amount, 1);
        assert!(simple_columns(&s(&["AWB", "Chargesheet"])).is_none());
        assert!(is_wallet(&s(&[" Date & Time", "MILES", "AWB", "Txn ID", "Type", "Description", "x"])));
    }

    fn ship() -> Ship {
        Ship {
            id: Uuid::nil(),
            courier_charge: Some(20000),
            insurance: Some(5000),
            booked_charge: None,
            booked_insurance: None,
            billed_charge: None,
            billed_insurance: None,
            grams: Some(1470),
            billed_at: None,
            zone: None,
            mode: None,
            history: None,
        }
    }

    fn t(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc)
    }

    #[test]
    fn first_bill_keeps_booked() {
        let e = |at: &str, p: f64, r: &str| Entry { at: t(at), paise: p, insurance: false, status: Some("Manifested".into()), grams: Some(1470.0), reference: Some(r.into()) };
        let bill = Bill {
            freight: Some(76939.0),
            insurance: Some(7551.0),
            initial: Some(26288.0),
            grams: Some(4062.0),
            zone: Some(" D ".into()),
            mode: Some("E".into()),
            at: Some(t("2026-12-02T08:55:11Z")),
            entries: vec![e("2026-11-30T15:46:07Z", 26288.0, "TX1"), e("2026-12-02T08:55:11Z", 76939.0, "TX3")],
        };
        let now = t("2026-12-29T00:00:00Z");
        let w = plan(&ship(), &bill, now).unwrap();
        assert_eq!((w.courier_charge, w.billed_charge, w.booked_charge), (Some(76939.0), Some(76939.0), Some(26288.0)));
        assert_eq!((w.insurance, w.billed_insurance, w.booked_insurance), (Some(7551.0), Some(7551.0), Some(5000.0)));
        assert_eq!((w.grams, w.zone.as_deref(), w.mode.as_deref()), (Some(4062.0), Some("D"), Some("E")));
        assert_eq!(w.billed_at, t("2026-12-02T08:55:11Z"));
        assert_eq!(w.history.as_array().unwrap().len(), 2);
        assert_eq!(w.history[0], json!({ "at": "2026-11-30T15:46:07.000Z", "paise": 26288, "kind": "freight", "status": "Manifested", "weightGrams": 1470, "ref": "TX1" }));

        // Applied again on the written row: nothing changes.
        let after = Ship {
            courier_charge: Some(76939),
            billed_charge: Some(76939),
            booked_charge: Some(26288),
            insurance: Some(7551),
            billed_insurance: Some(7551),
            booked_insurance: Some(5000),
            grams: Some(4062),
            zone: Some("D".into()),
            mode: Some("E".into()),
            billed_at: Some(w.billed_at),
            history: Some(w.history.clone()),
            ..ship()
        };
        assert_eq!(plan(&after, &bill, now), None);

        // A later bill: booked stays what it was, not the earlier bill.
        let later = Bill { freight: Some(80000.0), initial: Some(1.0), ..bill.clone() };
        let w2 = plan(&after, &later, now).unwrap();
        assert_eq!((w2.courier_charge, w2.booked_charge), (Some(80000.0), Some(26288.0)));
    }

    #[test]
    fn simple_bill_without_initial_and_no_date() {
        let bill = Bill { freight: Some(12345.0), grams: Some(0.0), ..Bill::default() };
        let now = t("2026-12-29T10:00:00.123Z");
        let w = plan(&ship(), &bill, now).unwrap();
        // No initial: the booked charge is the one saved at booking. Grams 0 keeps the old weight.
        assert_eq!((w.booked_charge, w.grams), (Some(20000.0), Some(1470.0)));
        assert_eq!((w.insurance, w.billed_insurance, w.booked_insurance), (Some(5000.0), None, None));
        assert_eq!(w.billed_at, now);
        assert_eq!(w.history, json!([]));
        // Only the weight/zone/history unchanged and the same freight: no write.
        let same = Ship { billed_charge: Some(12345), courier_charge: Some(12345), ..ship() };
        assert_eq!(plan(&same, &bill, now), None);
    }

    #[test]
    fn history_merges_by_ref_and_caps() {
        let old: Vec<Value> = (0..39).map(|n| json!({ "at": format!("2026-11-{:02}T00:00:00.000Z", n % 28 + 1), "paise": n, "kind": "freight", "ref": format!("R{n}") })).collect();
        let add = vec![
            Entry { at: t("2026-12-01T00:00:00Z"), paise: 5.0, insurance: true, status: None, grams: None, reference: Some("R3".into()) },
            Entry { at: t("2026-12-02T00:00:00Z"), paise: -7.0, insurance: false, status: None, grams: None, reference: None },
            Entry { at: t("2026-12-03T00:00:00Z"), paise: 9.0, insurance: false, status: None, grams: None, reference: None },
        ];
        let merged = merge_history(Some(&Value::Array(old)), &add);
        assert_eq!(merged.len(), 40);
        assert_eq!(merged.last().unwrap(), &json!({ "at": "2026-12-03T00:00:00.000Z", "paise": 9, "kind": "freight" }));
        assert!(merged.iter().any(|e| e["ref"] == json!("R3") && e["kind"] == json!("insurance")));
        assert_eq!(entry_key(&json!({ "at": "x", "paise": 5, "kind": "freight", "ref": "" })), "x|5|freight");
    }

    #[test]
    fn answer_shape() {
        let r = Applied { matched: 2, updated: 1, unmatched: (0..25).map(|n| n.to_string()).collect() };
        let V::J(v) = answer(&r, Format::Wallet, 27) else { panic!() };
        assert_eq!(serde_json::to_string(&v).unwrap(), format!(r#"{{"matched":2,"updated":1,"unmatched":[{}],"format":"delhivery_wallet","parcels":27,"unmatchedCount":25}}"#, (0..20).map(|n| format!("\"{n}\"")).collect::<Vec<_>>().join(",")));
        assert!(int4(Some(3e9)).is_err());
    }
}
