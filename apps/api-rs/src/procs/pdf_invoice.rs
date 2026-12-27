//! GST documents (invoices, credit notes, slips, vouchers, challans) drawn in Rust: invoices
//! templates/view.ts (`templateView`), parts.tsx and the Classic, Minimal and GST compact
//! templates, on pdf_draw.rs. What is not copied answers `Err` and the caller hands back: the
//! Polish templates, a logo or signature picture, the e-invoice QR, a document in another
//! currency or with a customer-paid line, and export documents with a currency row.
use super::pdf_docs::{amount, rupees};
use super::pdf_draw::{bx, has_cjk, hex, render_cjk, stack, st, tx, Abs, Al, Just, PageSpec, N, TA};
use super::pdf_font::Family;
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;

type Res<T> = Result<T, String>;

const TITLES: [(&str, &str); 7] = [
    ("tax_invoice", "Tax Invoice"),
    ("credit_note", "Credit Note"),
    ("packing_slip", "Packing Slip"),
    ("order_confirmation", "Order Confirmation"),
    ("receipt_voucher", "Receipt Voucher"),
    ("refund_voucher", "Refund Voucher"),
    ("delivery_challan", "Delivery Challan"),
];

const NUMBER_LABELS: [(&str, &str); 5] = [
    ("tax_invoice", "Invoice no."),
    ("credit_note", "Credit note no."),
    ("receipt_voucher", "Voucher no."),
    ("refund_voucher", "Voucher no."),
    ("delivery_challan", "Challan no."),
];

const DEFAULT_LABELS: [(&str, &str); 11] = [
    ("title", ""),
    ("billTo", "Bill to"),
    ("shipTo", "Ship to"),
    ("item", "Item"),
    ("quantity", "Qty"),
    ("price", "Price"),
    ("amount", "Amount"),
    ("total", "Total"),
    ("terms", "Terms"),
    ("notes", "Notes"),
    ("signature", "Authorised signatory"),
];

const COMPOSITION_NOTE: &str = "Composition taxable person, not eligible to collect tax on supplies";

fn s_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}
fn i_of(v: &Value, k: &str) -> i64 {
    v.get(k).and_then(Value::as_i64).unwrap_or(0)
}
fn f_of(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(0.0)
}
fn opt_s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from)
}
fn present(v: &Value, k: &str) -> bool {
    v.get(k).is_some_and(|x| !x.is_null())
}

/// `formatInZone(iso, { day: '2-digit', month: 'short', year: 'numeric' })` in IST: "05 Jun 2026".
fn date(iso: &str) -> Res<String> {
    let t = DateTime::parse_from_rfc3339(iso).map_err(|_| format!("a date JS reads differently: {iso}"))?.with_timezone(&Utc) + Duration::minutes(330);
    use chrono::Datelike;
    Ok(format!("{:02} {} {}", t.day(), super::askai_kit::SHORT_MONTHS[t.month0() as usize], t.year()))
}

/// `formatRate`: "18%" or "2.5%".
fn rate(p: f64) -> String {
    if p.fract() == 0.0 { format!("{}%", p as i64) } else { format!("{p:.1}%") }
}

/// The document's `templateView`, with the settings it reads.
struct View<'a> {
    doc: &'a Value,
    settings: &'a Value,
    config: &'a Value,
    title: String,
    prices: bool,
    unit_prices: bool,
    tax_document: bool,
    signed: bool,
    seller_label: Option<&'static str>,
    reason_label: &'static str,
    accent: String,
    barcode: Option<String>,
    inter: bool,
    lines: Vec<&'a Value>,
    meta: Vec<(String, String)>,
    endorsement: Option<String>,
}

impl View<'_> {
    fn label(&self, key: &str) -> String {
        let custom = self.config["labels"][key].as_str().unwrap_or("");
        if !custom.is_empty() {
            return custom.to_string();
        }
        DEFAULT_LABELS.iter().find(|(k, _)| *k == key).map(|(_, v)| v.to_string()).unwrap_or_default()
    }
    fn field(&self, k: &str) -> bool {
        self.config["fields"][k].as_bool().unwrap_or(true)
    }
    fn rate_text(&self, r: f64) -> String {
        if self.inter { rate(r) } else { format!("{} + {}", rate(r / 2.0), rate(r / 2.0)) }
    }
}

/// `documentConfig(settings, 'delivery_challan')`: the invoice's look, its own fields and labels.
fn challan_config(settings: &Value) -> Value {
    let mut c = settings["documents"]["tax_invoice"].clone();
    for (k, v) in [("hsn", true), ("customerGstin", true), ("signature", true), ("discount", false), ("taxBreakup", false), ("terms", false), ("notes", false), ("paymentMethod", false)] {
        c["fields"][k] = Value::Bool(v);
    }
    c["labels"] = serde_json::json!({
        "title": "Delivery Challan", "billTo": "Consignee", "shipTo": "Deliver to", "item": "Description of goods",
        "quantity": "", "price": "", "amount": "Taxable value", "total": "Total value", "terms": "", "notes": "", "signature": ""
    });
    c
}

/// `templateView` for a document in rupees (a document in another currency is refused).
fn view<'a>(doc: &'a Value, settings: &'a Value, config: &'a Value, copy_mark: Option<&str>) -> Res<View<'a>> {
    if present(doc, "inCurrency") {
        return Err("a document in another currency".into());
    }
    if present(doc, "einvoice") {
        return Err("the e-invoice QR picture".into());
    }
    let kind = s_of(doc, "kind");
    let tax_document = kind == "tax_invoice" || kind == "credit_note";
    let challan = kind == "delivery_challan";
    let prices = kind != "packing_slip" || settings["packingSlipPrices"].as_bool().unwrap_or(false);
    let number = doc.get("number").and_then(Value::as_str).map(String::from);
    let order = &doc["order"];
    let barcode_text = match (&number, s_of(settings, "barcodeValue")) {
        (Some(n), "document") if !n.is_empty() => n.clone(),
        _ => s_of(order, "name").replacen('#', "", 1),
    };
    let mut meta: Vec<(String, String)> = vec![];
    let numbered = number.as_deref().is_some_and(|n| !n.is_empty());
    if numbered {
        let l = NUMBER_LABELS.iter().find(|(k, _)| *k == kind).map(|(_, v)| *v).unwrap_or("No.");
        meta.push((l.into(), number.clone().unwrap_or_default()));
    }
    meta.push((if numbered { "Date" } else { "Issued" }.into(), date(s_of(doc, "issuedAt"))?));
    meta.push(("Order".into(), format!("{}, {}", s_of(order, "name"), date(s_of(order, "placedAt"))?)));
    if let Some(o) = doc.get("original").filter(|o| !o.is_null()) {
        let l = if kind == "refund_voucher" { "Against receipt voucher" } else { "Against invoice" };
        meta.push((l.into(), format!("{}, {}", s_of(o, "number"), date(s_of(o, "issuedAt"))?)));
    }
    if tax_document || challan {
        if let Some(p) = doc.get("placeOfSupply").filter(|p| !p.is_null()) {
            meta.push(("Place of supply".into(), format!("{} ({})", s_of(p, "name"), s_of(p, "gstCode"))));
        }
    }
    if tax_document {
        meta.push(("Reverse charge".into(), "No".into()));
    }
    let x = doc.get("exportSupply").filter(|x| !x.is_null());
    if let Some(x) = x {
        meta.push(("Destination".into(), s_of(x, "countryName").into()));
        if s_of(x, "mode") == "lut" {
            if let Some(l) = opt_s(x, "lutNumber") {
                meta.push(("LUT".into(), l));
            }
        }
        if let Some(sb) = opt_s(x, "shippingBillNumber") {
            let mut parts = vec![sb];
            if let Some(d) = opt_s(x, "shippingBillDate") {
                parts.push(date(&d)?);
            }
            if let Some(pc) = opt_s(x, "portCode") {
                parts.push(pc);
            }
            meta.push(("Shipping bill".into(), parts.join(", ")));
        }
        if opt_s(x, "currency").is_some() && x.get("exchangeRate").and_then(Value::as_f64).is_some_and(|r| r != 0.0) {
            return Err("an export document's currency line".into());
        }
    }
    if present(doc, "customerPaid") && kind == "tax_invoice" {
        return Err("the customer-paid line (another currency's format)".into());
    }
    if config["fields"]["paymentMethod"].as_bool().unwrap_or(true) {
        if let Some(pm) = opt_s(order, "paymentMethod") {
            meta.push(("Payment".into(), pm));
        }
    }
    let composition = doc["composition"].as_bool().unwrap_or(false);
    let title = match config["labels"]["title"].as_str().filter(|t| !t.is_empty()) {
        Some(t) => t.to_string(),
        None if composition && kind == "tax_invoice" => "Bill of Supply".into(),
        None => TITLES.iter().find(|(k, _)| *k == kind).map(|(_, v)| v.to_string()).unwrap_or_default(),
    };
    let lines: Vec<&Value> = doc["lines"].as_array().map(|a| a.iter().filter(|l| kind != "packing_slip" || !l["charge"].as_bool().unwrap_or(false)).collect()).unwrap_or_default();
    let endorsement = copy_mark
        .map(String::from)
        .or_else(|| x.and_then(|x| x.get("endorsement").and_then(Value::as_str).map(String::from)))
        .or_else(|| composition.then(|| COMPOSITION_NOTE.to_string()));
    let barcode_ok = config["fields"]["barcode"].as_bool().unwrap_or(true) && !barcode_text.is_empty() && barcode_text.chars().all(|c| (' '..='~').contains(&c));
    Ok(View {
        doc,
        settings,
        config,
        title,
        prices,
        unit_prices: prices && !challan,
        tax_document,
        signed: config["fields"]["signature"].as_bool().unwrap_or(true) && (tax_document || challan),
        seller_label: challan.then_some("Consigner"),
        reason_label: if challan { "Reason for movement" } else { "Reason" },
        accent: s_of(settings, "accentColor").to_string(),
        barcode: barcode_ok.then_some(barcode_text),
        inter: doc["interState"].as_bool().unwrap_or(false),
        lines,
        meta,
        endorsement,
    })
}

// ---- Code 128 (barcode.ts)

const PATTERNS: [&str; 107] = [
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132", "221231", "213212",
    "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313", "231113", "231311", "112133", "112331",
    "132131", "113123", "113321", "133121", "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224", "111422", "121124",
    "121421", "141122", "141221", "112214", "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111", "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
    "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

/// `code128Values(text, { short })` for printable ASCII.
pub(super) fn code128_values(text: &str, short: bool) -> Vec<u32> {
    let chars: Vec<char> = text.chars().collect();
    let digits_at = |i: usize| chars[i.min(chars.len())..].iter().take_while(|c| c.is_ascii_digit()).count();
    let mut values = vec![];
    let mut set_c = digits_at(0) >= 4 && digits_at(0) % 2 == 0;
    values.push(if set_c { 105 } else { 104 });
    let mut i = 0;
    while i < chars.len() {
        let run = digits_at(i);
        if !set_c && (run >= 6 || (short && run >= 4 && i + run == chars.len())) {
            if run % 2 == 1 {
                values.push(chars[i] as u32 - 32);
                i += 1;
            }
            values.push(99);
            set_c = true;
            continue;
        }
        if set_c {
            if run >= 2 {
                values.push(chars[i].to_digit(10).unwrap_or(0) * 10 + chars[i + 1].to_digit(10).unwrap_or(0));
                i += 2;
                continue;
            }
            values.push(100);
            set_c = false;
            continue;
        }
        values.push(chars[i] as u32 - 32);
        i += 1;
    }
    let check = values.iter().enumerate().map(|(idx, v)| v * if idx == 0 { 1 } else { idx as u32 }).sum::<u32>() % 103;
    values.push(check);
    values
}

/// `code128Widths`.
pub(super) fn code128_widths(text: &str, short: bool) -> Vec<f32> {
    let mut v = code128_values(text, short);
    v.push(106);
    v.iter().flat_map(|x| PATTERNS.get(*x as usize).copied().unwrap_or("").chars().map(|c| c.to_digit(10).unwrap_or(0) as f32)).collect()
}

/// The bars of a Code 128 value as a node `height` tall.
pub(super) fn bars(value: &str, height: f32, module: f32, short: bool) -> N {
    let widths = code128_widths(value, short);
    let quiet = 10.0 * module;
    let total = widths.iter().sum::<f32>() * module + quiet * 2.0;
    let mut x = quiet;
    let mut out = vec![];
    for (i, w) in widths.iter().enumerate() {
        if i % 2 == 0 {
            out.push((x, w * module));
        }
        x += w * module;
    }
    N::Bars { s: st(), w: total, h: height, bars: out, color: hex("#000000") }
}

/// `<Barcode>`: the bars, then the value under them.
fn barcode(value: &str, height: f32, module: f32) -> N {
    bx(st().items(Al::Center), vec![bars(value, height, module, false), tx(st().size(6.5).mt(1.5).ls(0.6), value.to_string())])
}

// ---- parts.tsx

fn party_lines(p: &Value, show_gstin: bool, muted: &str, size: f32) -> N {
    let mut kids = vec![tx(st().size(size + 1.0).weight(600), s_of(p, "name"))];
    for l in p["address"].as_array().into_iter().flatten() {
        kids.push(tx(st().size(size).color(muted), l.as_str().unwrap_or("")));
    }
    if let Some(stt) = p.get("state").filter(|s| !s.is_null()) {
        kids.push(tx(st().size(size).color(muted), format!("State: {}, code {}", s_of(stt, "name"), s_of(stt, "gstCode"))));
    }
    if show_gstin {
        if let Some(g) = opt_s(p, "gstin") {
            kids.push(tx(st().size(size).weight(600), format!("GSTIN: {g}")));
        }
    }
    if let Some(ph) = opt_s(p, "phone") {
        kids.push(tx(st().size(size).color(muted), ph));
    }
    bx(st().gap(1.5), kids)
}

fn sum_row(label: &str, value: &str, strong: bool, size: f32, muted: &str) -> N {
    let w = if strong { 700 } else { 400 };
    bx(
        st().row().between().pad2(1.5, 0.0),
        vec![tx(st().size(size).color(if strong { "#111111" } else { muted }).weight(w), label), tx(st().size(size).weight(w), value)],
    )
}

fn advance_rows(v: &View, muted: &str) -> Option<N> {
    let a = v.doc.get("advance").filter(|a| !a.is_null())?;
    let rest = (i_of(&v.doc["totals"], "totalPaise") - i_of(a, "amountPaise")).max(0);
    Some(bx(
        st().mt(4.0),
        vec![
            sum_row(&format!("Less advance received ({})", s_of(a, "number")), &format!("-{}", rupees(i_of(a, "amountPaise"))), false, 8.0, muted),
            sum_row("Balance received", &rupees(rest), false, 8.0, muted),
        ],
    ))
}

fn totals_rows(v: &View) -> Vec<(String, String)> {
    let t = &v.doc["totals"];
    let mut rows = vec![];
    if v.field("discount") && i_of(t, "discountPaise") > 0 {
        rows.push(("Gross".to_string(), amount(i_of(t, "grossPaise"))));
        let l = v.doc.get("discountLabel").and_then(Value::as_str).filter(|l| !l.is_empty());
        rows.push((l.map_or("Discount".to_string(), |l| format!("Discount ({l})")), format!("-{}", amount(i_of(t, "discountPaise")))));
    }
    if v.tax_document {
        rows.push(("Taxable value".into(), amount(i_of(t, "taxablePaise"))));
        if v.inter {
            rows.push(("IGST".into(), amount(i_of(t, "igstPaise"))));
        } else {
            rows.push(("CGST".into(), amount(i_of(t, "cgstPaise"))));
            rows.push(("SGST/UTGST".into(), amount(i_of(t, "sgstPaise"))));
        }
        rows.push(("Total GST".into(), amount(i_of(t, "igstPaise") + i_of(t, "cgstPaise") + i_of(t, "sgstPaise"))));
    }
    rows
}

fn tax_table(v: &View, border: &str, head: &str, muted: &str, size: f32) -> Res<N> {
    let cols: &[&str] = if v.inter { &["Rate", "Taxable value", "IGST"] } else { &["Rate", "Taxable value", "CGST", "SGST/UTGST", "Total tax"] };
    let cell = |left: bool| {
        let s = st().flex(1.0).size(size);
        if left { s } else { s.right() }
    };
    let mut kids = vec![bx(st().row().bg(head).pad(3.0), cols.iter().enumerate().map(|(i, c)| tx(cell(i == 0).weight(600), *c)).collect())];
    for r in v.doc["taxSummary"].as_array().into_iter().flatten() {
        let pct = super::files_out::js_num(f_of(r, "ratePercent")).map_err(|_| "a rate JS prints differently".to_string())?;
        let mut cells = vec![tx(cell(true).color(muted), format!("{pct}%")), tx(cell(false), amount(i_of(r, "taxablePaise")))];
        if v.inter {
            cells.push(tx(cell(false), amount(i_of(r, "igstPaise"))));
        } else {
            cells.push(tx(cell(false), amount(i_of(r, "cgstPaise"))));
            cells.push(tx(cell(false), amount(i_of(r, "sgstPaise"))));
            cells.push(tx(cell(false), amount(i_of(r, "cgstPaise") + i_of(r, "sgstPaise"))));
        }
        kids.push(bx(st().row().pad(3.0).bt(0.5, border), cells));
    }
    Ok(bx(st().border(0.5, border), kids))
}

struct Col {
    key: &'static str,
    label: String,
    width: f32,
    align: TA,
}

/// `itemColumns`.
fn item_columns(v: &View) -> Vec<Col> {
    let mut cols = vec![Col { key: "n", label: "#".into(), width: 4.0, align: TA::Left }, Col { key: "item", label: v.label("item"), width: 30.0, align: TA::Left }];
    if v.field("hsn") {
        cols.push(Col { key: "hsn", label: "HSN".into(), width: 8.0, align: TA::Left });
    }
    cols.push(Col { key: "qty", label: v.label("quantity"), width: 6.0, align: TA::Center });
    if v.unit_prices {
        cols.push(Col { key: "price", label: v.label("price"), width: 10.0, align: TA::Right });
    }
    if v.prices && v.field("discount") && i_of(&v.doc["totals"], "discountPaise") > 0 {
        cols.push(Col { key: "disc", label: "Disc.".into(), width: 8.0, align: TA::Right });
    }
    if v.prices && v.tax_document {
        cols.push(Col { key: "taxable", label: "Taxable".into(), width: 10.0, align: TA::Right });
        cols.push(Col { key: "gst", label: if v.inter { "IGST".into() } else { "CGST + SGST".into() }, width: 12.0, align: TA::Right });
    }
    if v.prices {
        cols.push(Col { key: "amount", label: v.label("amount"), width: 11.0, align: TA::Right });
    }
    let sum: f32 = cols.iter().map(|c| c.width).sum();
    for c in &mut cols {
        c.width = c.width / sum * 100.0;
    }
    cols
}

fn render_cell(v: &View, c: &Col, l: &Value, i: usize) -> String {
    let qty = i_of(l, "quantity");
    match c.key {
        "n" => (i + 1).to_string(),
        "item" => s_of(l, "description").into(),
        "hsn" => s_of(l, "hsn").into(),
        "qty" if qty == 0 => "-".into(),
        "qty" if v.field("unit") && !l["charge"].as_bool().unwrap_or(false) => format!("{qty} {}", s_of(l, "unit")),
        "qty" => qty.to_string(),
        "price" if qty == 0 => "-".into(),
        "price" => amount(i_of(l, "unitPricePaise")),
        "disc" if i_of(l, "discountPaise") != 0 => amount(i_of(l, "discountPaise")),
        "disc" => "-".into(),
        "taxable" => amount(i_of(l, "taxablePaise")),
        "gst" => format!("{}\n{}", amount(i_of(l, "cgstPaise") + i_of(l, "sgstPaise") + i_of(l, "igstPaise")), v.rate_text(f_of(l, "ratePercent"))),
        _ => amount(i_of(l, "totalPaise")),
    }
}

/// The body family of `fontStack(settings.font, ..)`.
fn family(settings: &Value) -> Family {
    match s_of(settings, "font") {
        "noto" => Family::Noto,
        "geist" => Family::Geist,
        _ => Family::Inter,
    }
}

/// `documentText(doc, settings)`: the text `fontStack` looks at for CJK.
fn document_text(doc: &Value, settings: &Value) -> String {
    let party = |p: &Value| -> String {
        if p.is_null() {
            return String::new();
        }
        let mut parts = vec![s_of(p, "name").to_string()];
        parts.extend(p["address"].as_array().into_iter().flatten().map(|a| a.as_str().unwrap_or("").to_string()));
        parts.join(" ")
    };
    let kind = s_of(doc, "kind");
    let config = if kind == "delivery_challan" { challan_config(settings) } else { settings["documents"][kind].clone() };
    let mut out = vec![party(&doc["seller"]), party(&doc["buyer"]), party(&doc["shipTo"])];
    out.extend(doc["lines"].as_array().into_iter().flatten().map(|l| s_of(l, "description").to_string()));
    out.push(s_of(doc, "reason").to_string());
    for k in ["terms", "notes", "footer", "signatoryName"] {
        out.push(s_of(settings, k).to_string());
    }
    out.extend(config["labels"].as_object().into_iter().flatten().map(|(_, v)| v.as_str().unwrap_or("").to_string()));
    out.join(" ")
}

/// `renderDocumentToBuffer` with the store's template. `Err` hands back.
pub(super) fn draw(doc: &Value, settings: &Value) -> Res<Vec<u8>> {
    let pages = pages_for(doc, settings, None)?;
    render_cjk(stack(family(settings)), has_cjk(&document_text(doc, settings)), &pages)
}

/// `renderChallanToBuffer`: the three marked copies (rule 55(2)), one after another.
pub(super) fn draw_challan(doc: &Value, settings: &Value, cancelled: bool) -> Res<Vec<u8>> {
    let mut pages = vec![];
    for copy in ["ORIGINAL FOR CONSIGNEE", "DUPLICATE FOR TRANSPORTER", "TRIPLICATE FOR CONSIGNER"] {
        let mark = if cancelled { format!("{copy} (CANCELLED)") } else { copy.to_string() };
        pages.extend(pages_for(doc, settings, Some(&mark))?);
    }
    render_cjk(stack(family(settings)), has_cjk(&document_text(doc, settings)), &pages)
}

fn pages_for(doc: &Value, settings: &Value, copy_mark: Option<&str>) -> Res<Vec<PageSpec>> {
    if settings["logoMediaId"].is_string() || settings["signatureMediaId"].is_string() {
        return Err("a logo or signature picture".into());
    }
    let kind = s_of(doc, "kind");
    let config = if kind == "delivery_challan" { challan_config(settings) } else { settings["documents"][kind].clone() };
    if !config.is_object() {
        return Err(format!("no settings for {kind}"));
    }
    let template = config["template"].as_str().unwrap_or_else(|| s_of(settings, "template")).to_string();
    let v = view(doc, settings, &config, copy_mark)?;
    let size = super::pdf_draw::paper(s_of(settings, "paper")).ok_or("paper size")?;
    let page = match template.as_str() {
        "classic" => classic(&v, size)?,
        "minimal" => minimal(&v, size)?,
        "compact" => compact(&v, size)?,
        other => return Err(format!("the {other} template")),
    };
    Ok(vec![page])
}

fn settings_text(v: &View, k: &str) -> Option<String> {
    opt_s(v.settings, k)
}

fn number_or_order(v: &View) -> String {
    v.doc.get("number").and_then(Value::as_str).map(String::from).unwrap_or_else(|| s_of(&v.doc["order"], "name").to_string())
}

fn has_ship_to(v: &View) -> bool {
    present(v.doc, "shipTo")
}

fn classic(v: &View, size: (f32, f32)) -> Res<PageSpec> {
    const MUTED: &str = "#6b7280";
    const TINT: &str = "#f4f4f5";
    const BORDER: &str = "#e4e4e7";
    let accent = v.accent.as_str();
    let doc = v.doc;
    let cols = item_columns(v);
    let mut kids = vec![bx(
        st().row().between().items(Al::Start),
        vec![
            bx(st().gap(3.0), vec![tx(st().size(8.0).color(MUTED).upper().ls(1.0), v.title.clone()), tx(st().size(18.0).bold().color(accent), number_or_order(v))]),
            bx(st().row().gap(10.0).items(Al::Center), vec![]),
        ],
    )];
    if let Some(e) = &v.endorsement {
        kids.push(tx(st().mt(6.0).size(7.5).bold().color(accent), e.clone()));
    }
    let mut top = vec![bx(
        st().gap(2.0),
        v.meta.iter().map(|(l, val)| bx(st().row(), vec![tx(st().w(80.0).weight(600).size(7.5), l.clone()), tx(st().size(7.5).color(MUTED), val.clone())])).collect(),
    )];
    if let Some(b) = &v.barcode {
        top.push(barcode(b, 28.0, 0.9));
    }
    kids.push(bx(st().row().between().mt(8.0), top));
    let card = |head: String, party: N| bx(st().flex(1.0).bg(TINT).pad(8.0).gap(4.0), vec![tx(st().weight(600).color(accent), head), party]);
    let mut parties = vec![
        card(v.seller_label.unwrap_or("Sold by").to_string(), party_lines(&doc["seller"], true, MUTED, 8.0)),
        card(v.label("billTo"), party_lines(&doc["buyer"], v.field("customerGstin"), MUTED, 8.0)),
    ];
    if has_ship_to(v) {
        parties.push(card(v.label("shipTo"), party_lines(&doc["shipTo"], false, MUTED, 8.0)));
    }
    kids.push(bx(st().row().gap(8.0).mt(12.0), parties));
    let mut table = vec![bx(
        st().row().bg(accent).pad2(5.0, 6.0).fixed(),
        cols.iter().map(|c| tx(st().wp(c.width).pad2(0.0, 3.0).talign(c.align).color("#ffffff").bold().size(7.0), c.label.clone())).collect(),
    )];
    for (i, l) in v.lines.iter().enumerate() {
        let cells = cols
            .iter()
            .map(|c| {
                let mut ck = vec![tx(st().talign(c.align).size(7.5).weight(if c.key == "item" { 600 } else { 400 }), render_cell(v, c, l, i))];
                if c.key == "item" && v.field("sku") {
                    if let Some(sku) = opt_s(l, "sku") {
                        ck.push(tx(st().size(6.5).color(MUTED), format!("SKU {sku}")));
                    }
                }
                bx(st().wp(c.width).pad2(0.0, 3.0), ck)
            })
            .collect();
        table.push(bx(st().row().pad2(5.0, 6.0).bg(if i % 2 == 1 { TINT } else { "#ffffff" }).nowrap(), cells));
    }
    kids.push(bx(st().mt(14.0).flex(1.0), table));
    let mut left = vec![];
    if v.tax_document && v.field("taxBreakup") {
        left.push(tax_table(v, BORDER, TINT, MUTED, 7.0)?);
    }
    let block = |head: String, body: String, size: f32| bx(st().gap(2.0), vec![tx(st().weight(600).color(accent), head), tx(st().size(size).color(MUTED), body)]);
    if let Some(r) = opt_s(doc, "reason") {
        left.push(block(v.reason_label.into(), r, 7.5));
    }
    if v.field("terms") {
        if let Some(t) = settings_text(v, "terms") {
            left.push(block(v.label("terms"), t, 7.0));
        }
    }
    if v.field("notes") {
        if let Some(t) = settings_text(v, "notes") {
            left.push(block(v.label("notes"), t, 7.0));
        }
    }
    let mut right = vec![];
    if v.prices {
        for (l, val) in totals_rows(v) {
            right.push(sum_row(&l, &val, false, 8.0, MUTED));
        }
        right.push(bx(st().bb(0.5, BORDER).mar2(3.0, 0.0), vec![]));
        right.push(sum_row(&v.label("total"), &rupees(i_of(&doc["totals"], "totalPaise")), true, 11.0, MUTED));
        right.push(tx(st().size(6.5).color(MUTED).mt(3.0), "Amount in words"));
        right.push(tx(st().size(7.5), s_of(doc, "amountInWords")));
    }
    if let Some(a) = advance_rows(v, MUTED) {
        right.push(a);
    }
    let collect = i_of(&doc["order"], "collectPaise");
    if collect > 0 {
        right.push(bx(st().mt(6.0).pad(6.0).border(1.0, accent), vec![sum_row("Collect on delivery", &rupees(collect), true, 10.0, MUTED)]));
    }
    if v.signed {
        let mut sig = vec![tx(st().size(6.5).color(MUTED), format!("For {}", s_of(&doc["seller"], "name"))), bx(st().h(30.0), vec![])];
        if let Some(n) = settings_text(v, "signatoryName") {
            sig.push(tx(st().size(7.5), n));
        }
        sig.push(tx(st().size(6.5).color(MUTED), v.label("signature")));
        right.push(bx(st().items(Al::End).mt(10.0).gap(3.0), sig));
    }
    kids.push(bx(st().row().gap(24.0).mt(10.0).nowrap(), vec![bx(st().flex(1.0).gap(8.0).justify(Just::End), left), bx(st().wp(42.0).gap(2.0), right)]));
    let mut abs = vec![];
    if let Some(footer) = settings_text(v, "footer") {
        abs.push(Abs { left: 24.0, width: size.0 - 48.0, top: None, bottom: Some(12.0), node: tx(st().size(6.5).color(MUTED).center().fixed(), footer) });
    }
    Ok(PageSpec { size, style: st().pad(24.0).size(8.0).color("#111111"), kids, abs })
}

fn minimal(v: &View, size: (f32, f32)) -> Res<PageSpec> {
    const MUTED: &str = "#71717a";
    const RULE: &str = "#d4d4d8";
    let doc = v.doc;
    let cell = || st().pad2(10.0, 14.0);
    let cols = item_columns(v);
    let mut head = vec![bx(st(), vec![tx(st().size(7.5).color(MUTED), v.title.clone()), tx(st().size(26.0).weight(600).ls(-0.8).color(&v.accent), number_or_order(v))])];
    if let Some(b) = &v.barcode {
        head.push(barcode(b, 28.0, 0.9));
    }
    let mut kids = vec![bx(cell().row().between().items(Al::End).bb(0.5, RULE), head)];
    if let Some(e) = &v.endorsement {
        kids.push(tx(st().pad2(6.0, 14.0).size(7.5).weight(600).bb(0.5, RULE), e.clone()));
    }
    kids.push(bx(
        st().row().bb(0.5, RULE),
        vec![bx(
            cell().flex(1.0).gap(2.0),
            v.meta.iter().map(|(l, val)| bx(st().row(), vec![tx(st().w(84.0).size(7.5).color(MUTED), l.clone()), tx(st().size(7.5), val.clone())])).collect(),
        )],
    ));
    let mut parties = vec![
        bx(cell().flex(1.0).gap(4.0), vec![tx(st().color(MUTED), v.seller_label.unwrap_or("From")), party_lines(&doc["seller"], true, MUTED, 8.0)]),
        bx(cell().flex(1.0).gap(4.0).bl(0.5, RULE), vec![tx(st().color(MUTED), v.label("billTo")), party_lines(&doc["buyer"], v.field("customerGstin"), MUTED, 8.0)]),
    ];
    if has_ship_to(v) {
        parties.push(bx(cell().flex(1.0).gap(4.0).bl(0.5, RULE), vec![tx(st().color(MUTED), v.label("shipTo")), party_lines(&doc["shipTo"], false, MUTED, 8.0)]));
    }
    kids.push(bx(st().row().bb(0.5, RULE), parties));
    let mut table = vec![bx(
        st().row().pad2(7.0, 14.0).bb(0.5, RULE).fixed(),
        cols.iter().map(|c| tx(st().wp(c.width).pad2(0.0, 3.0).talign(c.align).size(7.0).color(MUTED), c.label.clone())).collect(),
    )];
    for (i, l) in v.lines.iter().enumerate() {
        let cells = cols
            .iter()
            .map(|c| {
                let mut ck = vec![tx(st().talign(c.align).size(7.5), render_cell(v, c, l, i))];
                if c.key == "item" && v.field("sku") {
                    if let Some(sku) = opt_s(l, "sku") {
                        ck.push(tx(st().size(6.5).color(MUTED).mt(1.0), sku));
                    }
                }
                bx(st().wp(c.width).pad2(0.0, 3.0), ck)
            })
            .collect();
        table.push(bx(st().row().pad2(8.0, 14.0).bb(0.5, RULE).nowrap(), cells));
    }
    kids.push(bx(st().flex(1.0), table));
    let mut left = vec![];
    if v.tax_document && v.field("taxBreakup") {
        left.push(bx(cell(), vec![tax_table(v, RULE, "#ffffff", MUTED, 7.0)?]));
    }
    let block = |head: String, body: String| bx(cell().gap(2.0).bt(0.5, RULE), vec![tx(st(), head), tx(st().size(7.0).color(MUTED), body)]);
    if let Some(r) = opt_s(doc, "reason") {
        left.push(block(v.reason_label.into(), r));
    }
    if v.field("terms") {
        if let Some(t) = settings_text(v, "terms") {
            left.push(block(v.label("terms"), t));
        }
    }
    if v.field("notes") {
        if let Some(t) = settings_text(v, "notes") {
            left.push(block(v.label("notes"), t));
        }
    }
    let mut right = vec![];
    if v.signed {
        let who = settings_text(v, "signatoryName").map(|n| format!("{n}, ")).unwrap_or_default();
        right.push(bx(cell().items(Al::End).gap(2.0).bb(0.5, RULE), vec![bx(st().h(28.0), vec![]), tx(st().size(6.5).color(MUTED), format!("{who}{}", v.label("signature")))]));
    }
    if v.prices {
        right.push(bx(cell(), totals_rows(v).iter().map(|(l, val)| sum_row(l, val, false, 8.0, MUTED)).collect()));
        right.push(bx(cell().bt(0.5, RULE), vec![sum_row(&v.label("total"), &rupees(i_of(&doc["totals"], "totalPaise")), true, 12.0, MUTED)]));
        right.push(bx(cell().gap(1.0).bt(0.5, RULE), vec![tx(st().size(6.5).color(MUTED), "Amount in words"), tx(st().size(7.5), s_of(doc, "amountInWords"))]));
    }
    if let Some(a) = advance_rows(v, MUTED) {
        right.push(a);
    }
    let collect = i_of(&doc["order"], "collectPaise");
    if collect > 0 {
        right.push(bx(cell().bt(0.5, RULE), vec![sum_row("Collect on delivery", &rupees(collect), true, 11.0, MUTED)]));
    }
    kids.push(bx(st().row().bt(0.5, RULE).nowrap(), vec![bx(st().flex(1.0).br(0.5, RULE), left), bx(st().wp(45.0), right)]));
    if let Some(f) = settings_text(v, "footer") {
        kids.push(tx(cell().size(6.5).color(MUTED).center().bt(0.5, RULE), f));
    }
    Ok(PageSpec { size, style: st().size(8.0).color("#18181b").border(0.5, RULE), kids, abs: vec![] })
}

fn compact(v: &View, size: (f32, f32)) -> Res<PageSpec> {
    const MUTED: &str = "#404040";
    const RULE: &str = "#000000";
    let doc = v.doc;
    let dashed = || bx(st().bb(0.6, RULE).dashed().mar2(5.0, 0.0), vec![]);
    let seller = &doc["seller"];
    let mut head = vec![tx(st().size(10.0).bold(), s_of(seller, "name"))];
    for l in seller["address"].as_array().into_iter().flatten() {
        head.push(tx(st().color(MUTED), l.as_str().unwrap_or("")));
    }
    if let Some(g) = opt_s(seller, "gstin") {
        head.push(tx(st().weight(600), format!("GSTIN {g}")));
    }
    head.push(tx(st().mt(4.0).size(9.0).bold().upper().ls(1.0), v.title.clone()));
    let mut kids = vec![bx(st().items(Al::Center).gap(2.0), head)];
    if let Some(e) = &v.endorsement {
        kids.push(tx(st().mt(4.0).center().bold(), e.clone()));
    }
    kids.push(dashed());
    for (l, val) in &v.meta {
        kids.push(bx(st().row().between(), vec![tx(st().color(MUTED), l.clone()), tx(st(), val.clone())]));
    }
    kids.push(dashed());
    let mut parties = vec![bx(st().flex(1.0).gap(2.0), vec![tx(st().bold(), v.label("billTo")), party_lines(&doc["buyer"], v.field("customerGstin"), MUTED, 7.0)])];
    if has_ship_to(v) {
        parties.push(bx(st().flex(1.0).gap(2.0), vec![tx(st().bold(), v.label("shipTo")), party_lines(&doc["shipTo"], false, MUTED, 7.0)]));
    }
    kids.push(bx(st().row().gap(10.0), parties));
    kids.push(dashed());
    for (i, l) in v.lines.iter().enumerate() {
        let mut tags = vec![];
        if v.field("sku") {
            if let Some(sku) = opt_s(l, "sku") {
                tags.push(format!("SKU {sku}"));
            }
        }
        if v.field("hsn") && !s_of(l, "hsn").is_empty() {
            tags.push(format!("HSN {}", s_of(l, "hsn")));
        }
        if v.tax_document && v.prices {
            tags.push(format!("GST {}", v.rate_text(f_of(l, "ratePercent"))));
        }
        let qty = i_of(l, "quantity");
        let right = if !v.prices {
            format!("{} {}{}", v.label("quantity"), qty, if v.field("unit") { format!(" {}", s_of(l, "unit")) } else { String::new() })
        } else if qty == 0 {
            amount(i_of(l, "totalPaise"))
        } else if !v.unit_prices {
            format!("{} {} {}  {}", v.label("quantity"), qty, s_of(l, "unit"), amount(i_of(l, "totalPaise")))
        } else {
            format!("{} x {} = {}", qty, amount(i_of(l, "unitPricePaise")), amount(i_of(l, "totalPaise")))
        };
        let mut lk = vec![tx(st().weight(600), format!("{}. {}", i + 1, s_of(l, "description"))), bx(st().row().between(), vec![tx(st().color(MUTED), tags.join("  ")), tx(st(), right)])];
        if v.prices && v.field("discount") && i_of(l, "discountPaise") > 0 {
            lk.push(tx(st().color(MUTED).right(), format!("incl. discount {}", amount(i_of(l, "discountPaise")))));
        }
        kids.push(bx(st().pad2(2.5, 0.0).nowrap(), lk));
    }
    kids.push(dashed());
    if v.prices {
        let mut t: Vec<N> = totals_rows(v).iter().map(|(l, val)| sum_row(l, val, false, 7.5, MUTED)).collect();
        t.push(sum_row(&v.label("total"), &rupees(i_of(&doc["totals"], "totalPaise")), true, 10.0, MUTED));
        t.push(tx(st().mt(2.0), s_of(doc, "amountInWords")));
        kids.push(bx(st(), t));
    }
    if let Some(a) = advance_rows(v, MUTED) {
        kids.push(a);
    }
    let collect = i_of(&doc["order"], "collectPaise");
    if collect > 0 {
        kids.push(bx(st().mt(5.0).pad(5.0).border(1.2, RULE), vec![sum_row("COLLECT ON DELIVERY", &rupees(collect), true, 11.0, MUTED)]));
    }
    if v.tax_document && v.field("taxBreakup") {
        kids.push(bx(st().mt(6.0), vec![tax_table(v, RULE, "#ffffff", MUTED, 6.5)?]));
    }
    if let Some(r) = opt_s(doc, "reason") {
        kids.push(tx(st().mt(5.0), format!("{}: {r}", v.reason_label)));
    }
    if v.field("terms") {
        if let Some(t) = settings_text(v, "terms") {
            kids.push(tx(st().mt(5.0).color(MUTED).size(6.5), t));
        }
    }
    if v.field("notes") {
        if let Some(t) = settings_text(v, "notes") {
            kids.push(tx(st().mt(3.0).color(MUTED).size(6.5), t));
        }
    }
    let mut left = vec![];
    if let Some(b) = &v.barcode {
        left.push(barcode(b, 26.0, 0.8));
    }
    let mut foot = vec![bx(st().gap(4.0), left)];
    if v.signed {
        let who = settings_text(v, "signatoryName").map(|n| format!("{n}, ")).unwrap_or_default();
        foot.push(bx(st().items(Al::End).gap(2.0), vec![bx(st().h(22.0), vec![]), tx(st().size(6.5), format!("{who}{}", v.label("signature")))]));
    }
    kids.push(bx(st().row().between().items(Al::End).mt(8.0), foot));
    if let Some(f) = settings_text(v, "footer") {
        kids.push(tx(st().mt(8.0).center().size(6.5).color(MUTED), f));
    }
    Ok(PageSpec { size, style: st().pad(18.0).size(7.5).color("#000000"), kids, abs: vec![] })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn doc(kind: &str, n: usize, desc: &dyn Fn(usize) -> String) -> Value {
        let lines: Vec<Value> = (0..n)
            .map(|i| {
                json!({
                    "description": desc(i), "sku": format!("SKU-{i}"), "hsn": "84716060", "unit": "pcs", "quantity": 1,
                    "unitPricePaise": 100000, "discountPaise": 0, "taxablePaise": 84746, "cgstPaise": 7627, "sgstPaise": 7627,
                    "igstPaise": 0, "totalPaise": 100000, "ratePercent": 18
                })
            })
            .collect();
        json!({
            "kind": kind, "number": "WMR/26-27/0040", "issuedAt": "2026-12-01T10:00:00.000Z",
            "order": { "name": "#1040", "placedAt": "2026-11-30T10:00:00.000Z", "collectPaise": 0 },
            "seller": { "name": "Parity Traders", "address": ["14 Sector 29", "Gurugram 122001"], "gstin": "06ABCDE1234F1Z5" },
            "buyer": { "name": "Asha Rao", "address": ["2 MG Road", "Bengaluru 560001"] },
            "lines": lines,
            "totals": { "grossPaise": 100000 * n as i64, "discountPaise": 0, "taxablePaise": 84746 * n as i64, "cgstPaise": 7627 * n as i64, "sgstPaise": 7627 * n as i64, "igstPaise": 0, "totalPaise": 100000 * n as i64 },
            "amountInWords": "Rupees forty thousand only",
            "taxSummary": [{ "ratePercent": 18, "taxablePaise": 84746 * n as i64, "cgstPaise": 7627 * n as i64, "sgstPaise": 7627 * n as i64, "igstPaise": 0 }],
            "interState": false,
            "reason": if kind == "delivery_challan" { json!("जॉब वर्क के लिए भेजा गया माल") } else { Value::Null }
        })
    }

    fn settings(template: &str) -> Value {
        json!({
            "template": template, "paper": "A4", "accentColor": "#111111", "font": "inter", "footer": "Thank you for shopping",
            "documents": { "tax_invoice": { "fields": {}, "labels": {} } }
        })
    }

    fn texts(doc: &Value, settings: &Value, mark: Option<&str>) -> Vec<Vec<String>> {
        let pages = pages_for(doc, settings, mark).unwrap();
        super::super::pdf_draw::page_texts(stack(family(settings)), &pages).unwrap()
    }

    /// Item names in page order, and on which page each one is.
    fn items(pages: &[Vec<String>], prefix: &str) -> Vec<(usize, String)> {
        let mut out = vec![];
        for (pi, p) in pages.iter().enumerate() {
            for t in p {
                if t.starts_with(prefix) {
                    out.push((pi, t.clone()));
                }
            }
        }
        out
    }

    fn check_long(template: &str, head: &str) {
        let d = doc("tax_invoice", 40, &|i| format!("Item {i:02}"));
        let s = settings(template);
        let pages = texts(&d, &s, None);
        assert!(pages.len() >= 2, "{template}: {} pages", pages.len());
        let found = items(&pages, "Item ");
        assert_eq!(found.iter().map(|(_, t)| t.clone()).collect::<Vec<_>>(), (0..40).map(|i| format!("Item {i:02}")).collect::<Vec<_>>(), "{template}");
        if !head.is_empty() {
            for (pi, p) in pages.iter().enumerate() {
                if found.iter().any(|(fp, _)| *fp == pi) {
                    assert!(p.iter().any(|t| t == head), "{template}: header missing on page {pi}");
                }
            }
        }
        // Totals and words once, on the last page.
        let last = pages.len() - 1;
        let words: Vec<usize> = pages.iter().enumerate().filter(|(_, p)| p.iter().any(|t| t == "Rupees forty thousand only")).map(|(i, _)| i).collect();
        assert_eq!(words, vec![last], "{template}");
        // The seller's title block only on page 1.
        assert!(pages[0].iter().any(|t| t == "WMR/26-27/0040"));
        assert!(pages[1..].iter().all(|p| !p.iter().any(|t| t == "WMR/26-27/0040")), "{template}");
        // Draws as a PDF with that many pages.
        let pdf = draw(&d, &s).unwrap();
        let parsed = lopdf::Document::load_mem(&pdf).unwrap();
        assert_eq!(parsed.get_pages().len(), pages.len());
    }

    #[test]
    fn a_forty_line_classic_invoice_breaks_pages() {
        check_long("classic", "Taxable");
        // The fixed footer on every page.
        let pages = texts(&doc("tax_invoice", 40, &|i| format!("Item {i:02}")), &settings("classic"), None);
        assert!(pages.iter().all(|p| p.last().map(String::as_str) == Some("Thank you for shopping")));
    }

    #[test]
    fn a_forty_line_minimal_invoice_breaks_pages() {
        check_long("minimal", "Taxable");
    }

    #[test]
    fn a_long_compact_invoice_breaks_pages() {
        let d = doc("tax_invoice", 60, &|i| format!("Item {i:02}"));
        let pages = texts(&d, &settings("compact"), None);
        assert!(pages.len() >= 2);
        let found = items(&pages, "");
        let names: Vec<String> = found.iter().filter_map(|(_, t)| t.split_once(". Item ").map(|(_, n)| n.to_string())).collect();
        assert_eq!(names, (0..60).map(|i| format!("{i:02}")).collect::<Vec<_>>());
    }

    /// Writes the PDFs for the cases a TS script rendered (`PDF_CMP_DIR/cases.json`) so their
    /// page texts can be compared; does nothing without the variable.
    #[test]
    #[ignore]
    fn write_cases_for_ts_compare() {
        let Ok(dir) = std::env::var("PDF_CMP_DIR") else { return };
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/cases.json")).unwrap()).unwrap();
        for c in cases {
            let name = c["name"].as_str().unwrap();
            if c["kind"] == "contract" {
                continue;
            }
            let r = if c["kind"] == "challan" { draw_challan(&c["doc"], &c["settings"], false) } else { draw(&c["doc"], &c["settings"]) };
            let _ = std::fs::remove_file(format!("{dir}/out/{name}.pdf"));
            let _ = std::fs::remove_file(format!("{dir}/out/{name}.err"));
            match r {
                Ok(b) => std::fs::write(format!("{dir}/out/{name}.pdf"), b).unwrap(),
                Err(e) => std::fs::write(format!("{dir}/out/{name}.err"), e).unwrap(),
            }
        }
    }

    #[test]
    fn a_long_hindi_challan_breaks_each_copy() {
        let d = doc("delivery_challan", 45, &|i| format!("कीबोर्ड स्विच का डिब्बा K{i:02}"));
        let s = settings("classic");
        let one = texts(&d, &s, Some("ORIGINAL FOR CONSIGNEE"));
        assert!(one.len() >= 2, "{} pages", one.len());
        let found: Vec<String> = one.iter().flatten().map(|t| t.trim().to_string()).filter(|t| t.len() == 3 && t.starts_with('K') && t[1..].chars().all(|c| c.is_ascii_digit())).collect();
        assert_eq!(found.len(), 45);
        let pdf = draw_challan(&d, &s, false).unwrap();
        let parsed = lopdf::Document::load_mem(&pdf).unwrap();
        assert_eq!(parsed.get_pages().len(), one.len() * 3);
    }
}
