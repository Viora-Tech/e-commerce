//! Files round 5 (unswept): "Make PDF" on an invoice recorded with "Already invoiced"
//! (packages/api routers/gst-invoices-record.ts `recordedPdfCheckProcedure` /
//! `makeRecordedPdfProcedure`; plugin-gst-invoices recorded-pdf.ts `planOf`, `recordedPdfCheck`,
//! `makeRecordedPdf`). `planOf` works the order out again with issue.ts `orderSnapshot`, which is
//! copied here for a whole-order, rupee, domestic tax invoice: invoices document.ts
//! `buildDocument` (+ `groupsFor`, `applyTax`, `totalsOf`, `summariseByRate`,
//! `summariseByHsn`), parties.ts, words.ts `amountInWords`, registration.ts `sellerFor` /
//! `documentIssuer`, issue.ts `loadSettings` (the store-row seller block too), `advanceOf`,
//! `totalsColumns`, `writeLines`. The split by rate and the goods after reductions are
//! gst_document.rs (the same core gst.ts / goods-value.ts copies the reads use).
//!
//! Hands back (always before any write, and before the file is put in storage):
//! - an invoice billing one parcel (`parcelSource` / `invoiceParcels`: parcels.ts not copied);
//! - an export (delivery outside India: `Intl.DisplayNames` country names, LUT/IGST supply);
//! - an order paid in another currency (`settledInvoice`: `rebaseDocument`, `currencyMoney`,
//!   `inCustomerCurrency` not copied);
//! - a stored snapshot the schema refuses (TS answers Zod's first issue as BAD_REQUEST);
//! - whatever pdf_invoice.rs cannot draw (Polish templates, logo/signature pictures, e-invoice QR,
//!   another currency, Devanagari/CJK text through the font check, a layout past one page);
//! - local storage (TS writes its own folder), two default GST registrations, a missing order,
//!   amounts past 32 bits, a non-whole GST rate on a line the row would take (integer column).
use super::gst_document::{allocate_paise, goods_after_reductions, hsn_for, inclusive_tax, split_by_rate};
use super::kit_writes_a::{back, now, parse_in};
use super::writes::record_change;
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use uuid::Uuid;

const BRAND: &str = "Koomerce";

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn missing(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

/// `Date.prototype.toISOString`.
fn iso(d: DateTime<Utc>) -> String {
    d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// A Postgres timestamp as JS reads it through Drizzle (milliseconds kept).
fn ms(d: DateTime<Utc>) -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp_millis(d.timestamp_millis()).unwrap_or(d)
}

/// A JS number as JSON: whole numbers print without a fraction, as `JSON.stringify` does.
fn num(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 9.0e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

fn i32_of(x: f64, what: &str) -> R<i32> {
    if x.fract() != 0.0 || x < i32::MIN as f64 || x > i32::MAX as f64 {
        return Err(back(format!("{what} does not fit an integer column (TS would 500)")));
    }
    Ok(x as i32)
}

/// JS truthiness of an optional string.
fn truthy(s: &Option<String>) -> bool {
    s.as_deref().is_some_and(|x| !x.is_empty())
}

fn js_trim(s: &str) -> &str {
    super::input::js_trim(s)
}

// ---- parties (parties.ts, core gstin.ts `gstState`) --------------------------------------------

/// `GST_STATE_CODES[code]`: the two digits of a state's letters.
fn gst_code_of(code: &str) -> Option<String> {
    konst!("gst_state_by_code").as_object()?.iter().find(|(_, v)| v.as_str() == Some(code)).map(|(k, _)| k.clone())
}

/// `placeOf(state)` (`gstState`): `{ code, gstCode, name }`, or null.
fn place_of(state: Option<&str>) -> Value {
    let code = state.unwrap_or("").trim().to_uppercase();
    if code.is_empty() {
        return Value::Null;
    }
    let (Some(gst), Some(name)) = (gst_code_of(&code), konst!("indian_state_names").get(&code).and_then(Value::as_str)) else {
        return Value::Null;
    };
    json!({ "code": code, "gstCode": gst, "name": name })
}

/// `[a, b, c].filter(Boolean)` of strings.
fn present(parts: &[Option<&str>]) -> Vec<String> {
    parts.iter().flatten().filter(|s| !s.is_empty()).map(|s| s.to_string()).collect()
}

/// `sellerParty(seller, fallbackName)` over a parsed `SellerSettings`-shaped object.
fn seller_party(s: &Value, fallback: &str) -> Value {
    let f = |k: &str| s.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let place = place_of(Some(&f("stateCode")));
    let pname = place.get("name").and_then(Value::as_str).map(String::from);
    let city_line = present(&[Some(&f("city")), pname.as_deref(), Some(&f("pincode"))]).join(", ");
    let or_null = |v: String| if v.is_empty() { Value::Null } else { Value::String(v) };
    let name = if f("legalName").is_empty() { fallback.to_string() } else { f("legalName") };
    json!({
        "name": name,
        "gstin": or_null(f("gstin")),
        "address": present(&[Some(&f("line1")), Some(&f("line2")), Some(&city_line)]),
        "state": place,
        "email": or_null(f("email")),
        "phone": or_null(f("phone")),
    })
}

struct AddressIn {
    name: Option<String>,
    line1: Option<String>,
    line2: Option<String>,
    city: Option<String>,
    state: Option<String>,
    pincode: Option<String>,
    phone: Option<String>,
    email: Option<String>,
    gstin: Option<String>,
}

/// `addressParty(a)`.
fn address_party(a: &AddressIn) -> Value {
    let place = place_of(a.state.as_deref());
    let st = place.get("name").and_then(Value::as_str).map(String::from).or_else(|| a.state.clone());
    let city_line = present(&[a.city.as_deref(), st.as_deref(), a.pincode.as_deref()]).join(", ");
    let name = a.name.as_deref().map(js_trim).filter(|s| !s.is_empty()).unwrap_or("Customer");
    let gstin = a.gstin.as_deref().map(js_trim).filter(|s| !s.is_empty());
    json!({
        "name": name,
        "gstin": gstin,
        "address": present(&[a.line1.as_deref(), a.line2.as_deref(), Some(&city_line)]),
        "state": place,
        "email": a.email,
        "phone": a.phone,
    })
}

// ---- amountInWords (words.ts) ------------------------------------------------------------------

const ONES: [&str; 20] = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS: [&str; 10] = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

fn two_digits(n: i64) -> String {
    if n < 20 {
        return ONES[n as usize].to_string();
    }
    let tens = TENS[(n / 10) as usize];
    let ones = ONES[(n % 10) as usize];
    if ones.is_empty() {
        tens.to_string()
    } else {
        format!("{tens} {ones}")
    }
}

fn three_digits(n: i64) -> String {
    let mut parts = Vec::new();
    let hundreds = n / 100;
    let rest = n % 100;
    if hundreds > 0 {
        parts.push(format!("{} Hundred", ONES[hundreds as usize]));
    }
    if rest > 0 {
        parts.push(two_digits(rest));
    }
    parts.join(" ")
}

fn indian_number_in_words(value: i64) -> String {
    if value == 0 {
        return "Zero".into();
    }
    let crore = value / 1_00_00_000;
    let lakh = (value % 1_00_00_000) / 1_00_000;
    let thousand = (value % 1_00_000) / 1_000;
    let rest = value % 1_000;
    let mut parts = Vec::new();
    if crore > 0 {
        parts.push(format!("{} Crore", indian_number_in_words(crore)));
    }
    if lakh > 0 {
        parts.push(format!("{} Lakh", two_digits(lakh)));
    }
    if thousand > 0 {
        parts.push(format!("{} Thousand", two_digits(thousand)));
    }
    if rest > 0 {
        parts.push(three_digits(rest));
    }
    parts.join(" ")
}

/// `amountInWords(paise)`.
fn amount_in_words(paise: i64) -> String {
    let whole = paise.abs() / 100;
    let fraction = paise.abs() % 100;
    let rupees = format!("Rupees {}", indian_number_in_words(whole));
    if fraction > 0 {
        format!("{rupees} and {} Paise Only", two_digits(fraction))
    } else {
        format!("{rupees} Only")
    }
}

// ---- settings and the issuer (issue.ts loadSettings, registration.ts) --------------------------

/// `loadSettings`: the saved row (`parseInvoiceSettings`), else the defaults with the seller block
/// from Settings › General (store name, a GSTIN passing its checksum, the store address).
async fn load_settings(ctx: &Ctx<'_>) -> R<Value> {
    let store = ctx.scope.member.store_id;
    let prog = zprog!("invoice_settings");
    let empty = Value::Object(Map::new());
    if let Some(row) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "invoice_settings"."store_id" = $1"#, &[&store]).await? {
        let raw = row.get::<_, Option<Value>>(0).filter(|v| !v.is_null()).unwrap_or_else(|| empty.clone());
        return super::zparse::parse_or(prog, &raw, &empty).map_err(back);
    }
    let Some(s) = query_opt_c(ctx, r#"select "name", "gstin", "address", "contact_email", "contact_phone" from "store" where "store"."id" = $1"#, &[&store]).await? else {
        return super::zparse::parse_or(prog, &empty, &empty).map_err(back);
    };
    let name: String = s.get(0);
    let gstin: Option<String> = s.get(1);
    let address: Option<Value> = s.get(2);
    let email: Option<String> = s.get(3);
    let phone: Option<String> = s.get(4);
    // StoreAddressSchema.safeParse(s.address ?? {}).
    let a = address.filter(|v| !v.is_null()).unwrap_or_else(|| empty.clone());
    let parsed = super::pdf_po::addr_fields(&a, &[("line1", 200), ("line2", 200), ("city", 100), ("state", 100), ("pincode", usize::MAX), ("country", 2)]).filter(|_| {
        !matches!(a.get("showInEmails"), Some(v) if !v.is_boolean())
    });
    let (line1, line2, city, state, pincode) = match &parsed {
        Some(p) => (p[0].clone(), p[1].clone(), p[2].clone(), Some(p[3].clone()), p[4].clone()),
        None => (String::new(), String::new(), String::new(), None, String::new()),
    };
    let place = place_of(state.as_deref());
    let gstin_ok = gstin.as_deref().filter(|g| !g.is_empty() && super::edits::validate_gstin(g).is_ok()).unwrap_or("");
    let raw = json!({
        "seller": {
            "legalName": name,
            "gstin": gstin_ok,
            "stateCode": place.get("code").and_then(Value::as_str).unwrap_or(""),
            "line1": line1,
            "line2": line2,
            "city": city,
            "pincode": pincode,
            "email": email.unwrap_or_default(),
            "phone": phone.unwrap_or_default(),
        }
    });
    super::zparse::parse_or(prog, &raw, &empty).map_err(back)
}

/// A `SellerRegistration` (core tax/origin.ts `toSeller`), the parts a seller block reads.
struct Issuer {
    gstin: String,
    state_code: Option<String>,
    legal_name: String,
    address: Value,
    email: Option<String>,
    phone: Option<String>,
}

// rust-api-ok: a fragment; both uses add a where on the id or the default flag
const SELLER_SELECT: &str = r#"select "gst_registration"."gstin", "gst_registration"."legal_address", "gst_registration"."email", "gst_registration"."phone", "business"."legal_name" from "gst_registration" inner join "business" on "business"."id" = "gst_registration"."business_id""#;

fn to_seller(r: &tokio_postgres::Row) -> R<Issuer> {
    let gstin: String = r.get(0);
    let raw: Option<Value> = r.get(1);
    let empty = Value::Object(Map::new());
    let address = super::zparse::parse_or(zprog!("legal_address"), raw.as_ref().filter(|v| !v.is_null()).unwrap_or(&empty), &empty).map_err(back)?;
    let state_code = konst!("gst_state_by_code").get(gstin.get(..2).unwrap_or("")).and_then(Value::as_str).map(String::from);
    Ok(Issuer { gstin, state_code, legal_name: r.get(4), address, email: r.get(2), phone: r.get(3) })
}

/// `documentIssuer(gstRegistrationId)`: null without one; else `documentRegistration(id,
/// { allowCancelled: true })`, which falls back to the store's default when the id is gone.
async fn document_issuer(ctx: &Ctx<'_>, id: Option<Uuid>) -> R<Option<Issuer>> {
    let Some(id) = id else { return Ok(None) };
    let row = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: one registration by id
            r#"{SELLER_SELECT} where "gst_registration"."id" = $1"#
        ),
        &[&id],
    )
    .await?;
    if let Some(r) = row {
        return to_seller(&r).map(Some);
    }
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: the default registration (one; two hand back, TS takes either)
            r#"{SELLER_SELECT} where "gst_registration"."is_default" = true limit 2"#
        ),
        &[],
    )
    .await?;
    if rows.len() > 1 {
        return Err(back("two default GST registrations"));
    }
    rows.first().map(to_seller).transpose()
}

/// `sellerFor(settings, issuer, storeName)`.
fn seller_for(settings: &Value, issuer: Option<&Issuer>, store_name: &str) -> Value {
    let seller = &settings["seller"];
    let Some(i) = issuer.filter(|i| seller.get("gstin").and_then(Value::as_str) != Some(i.gstin.as_str())) else {
        return seller_party(seller, store_name);
    };
    let a = |k: &str| i.address.get(k).cloned().unwrap_or(Value::String(String::new()));
    let block = json!({
        "legalName": i.legal_name,
        "gstin": i.gstin,
        "stateCode": i.state_code.clone().unwrap_or_default(),
        "line1": a("line1"),
        "line2": a("line2"),
        "city": a("city"),
        "pincode": a("pincode"),
        "email": i.email.clone().map(Value::String).unwrap_or_else(|| seller.get("email").cloned().unwrap_or(Value::Null)),
        "phone": i.phone.clone().map(Value::String).unwrap_or_else(|| seller.get("phone").cloned().unwrap_or(Value::Null)),
    });
    seller_party(&block, store_name)
}

// ---- buildDocument (document.ts) ---------------------------------------------------------------

/// A `GstRateRow` of `order.tax_breakdown.byRate`.
struct RateRow {
    rate: f64,
    amount: f64,
    tax: f64,
    sgst: f64,
}

struct Recorded {
    rate: f64,
    inter_state: bool,
    by_rate: Option<Vec<RateRow>>,
}

/// `recordedGst(raw)`.
fn recorded_gst(raw: Option<&Value>) -> R<Option<Recorded>> {
    let Some(Value::Object(r)) = raw else { return Ok(None) };
    let (Some(Value::Number(rate)), Some(Value::Bool(inter))) = (r.get("ratePercent"), r.get("interState")) else { return Ok(None) };
    let rate = rate.as_f64().ok_or_else(|| back("tax_breakdown.ratePercent"))?;
    let by_rate = match r.get("byRate") {
        Some(Value::Array(rows)) => {
            let mut out = Vec::new();
            for row in rows {
                let n = |k: &str| row.get(k).and_then(Value::as_f64);
                let (Some(rate), Some(amount), Some(tax), Some(sgst)) = (n("ratePercent"), n("amountPaise"), n("taxPaise"), n("sgstPaise")) else {
                    // TS reads the row as it is (NaN or undefined figures): not copied.
                    return Err(back("a tax_breakdown.byRate row without its numbers"));
                };
                out.push(RateRow { rate, amount, tax, sgst });
            }
            Some(out)
        }
        _ => None,
    };
    Ok(Some(Recorded { rate, inter_state: *inter, by_rate }))
}

struct Group {
    rate: f64,
    amount: f64,
    tax: f64,
    sgst: f64,
}

/// `groupsFor(rates, amounts, recorded, interState, totalPaise)`.
fn groups_for(rates: &[f64], amounts: &[f64], recorded: Option<&Recorded>, inter: bool, total: f64) -> Vec<Group> {
    let taxed: Vec<f64> = rates.iter().cloned().filter(|r| *r > 0.0).collect();
    let by_rate = recorded.and_then(|r| r.by_rate.as_ref());
    let matches = by_rate.is_some_and(|b| {
        b.len() == taxed.len()
            && b.iter().all(|row| taxed.contains(&row.rate))
            && b.iter().fold(0.0, |a, r| a + r.amount) + rates.iter().enumerate().fold(0.0, |a, (i, r)| if *r > 0.0 { a } else { a + amounts.get(i).copied().unwrap_or(0.0) }) == total
    });
    rates
        .iter()
        .enumerate()
        .map(|(i, rate)| {
            let row = if matches { by_rate.and_then(|b| b.iter().find(|r| r.rate == *rate)) } else { None };
            match row {
                Some(r) => Group { rate: *rate, amount: r.amount, tax: r.tax, sgst: r.sgst },
                None => {
                    let amount = amounts.get(i).copied().unwrap_or(0.0);
                    let tax = inclusive_tax(amount, *rate);
                    Group { rate: *rate, amount, tax, sgst: if inter { 0.0 } else { (tax / 2.0).floor() } }
                }
            }
        })
        .collect()
}

#[derive(Clone)]
struct DocLine {
    description: String,
    sku: Option<String>,
    hsn: String,
    quantity: f64,
    unit_price: f64,
    gross: f64,
    discount: f64,
    rate: f64,
    charge: bool,
    order_line_id: Option<String>,
    taxable: f64,
    cgst: f64,
    sgst: f64,
    igst: f64,
    total: f64,
}

impl DocLine {
    fn json(&self) -> Value {
        let mut m = Map::new();
        m.insert("description".into(), json!(self.description));
        m.insert("sku".into(), json!(self.sku));
        m.insert("hsn".into(), json!(self.hsn));
        m.insert("quantity".into(), num(self.quantity));
        m.insert("unit".into(), json!("NOS"));
        m.insert("unitPricePaise".into(), num(self.unit_price));
        m.insert("grossPaise".into(), num(self.gross));
        m.insert("discountPaise".into(), num(self.discount));
        m.insert("ratePercent".into(), num(self.rate));
        m.insert("charge".into(), json!(self.charge));
        if let Some(id) = &self.order_line_id {
            m.insert("orderLineId".into(), json!(id));
        }
        m.insert("taxablePaise".into(), num(self.taxable));
        m.insert("cgstPaise".into(), num(self.cgst));
        m.insert("sgstPaise".into(), num(self.sgst));
        m.insert("igstPaise".into(), num(self.igst));
        m.insert("totalPaise".into(), num(self.total));
        Value::Object(m)
    }
}

/// `applyTax(lines, taxPaise, sgstPaise, inter)` over the lines at `idx`.
fn apply_tax(lines: &mut [DocLine], idx: &[usize], tax: f64, sgst: f64, inter: bool) {
    let taxes = allocate_paise(tax, &idx.iter().map(|i| lines[*i].total).collect::<Vec<_>>());
    let sgsts = if inter { vec![0.0; idx.len()] } else { allocate_paise(sgst, &taxes) };
    for (k, i) in idx.iter().enumerate() {
        let t = taxes.get(k).copied().unwrap_or(0.0);
        let s = sgsts.get(k).copied().unwrap_or(0.0);
        let l = &mut lines[*i];
        l.taxable = l.total - t;
        l.igst = if inter { t } else { 0.0 };
        l.sgst = s;
        l.cgst = if inter { 0.0 } else { t - s };
    }
}

struct SrcLine {
    id: String,
    title: Option<String>,
    variant: Option<String>,
    sku: Option<String>,
    quantity: f64,
    unit: f64,
    hsn: Option<String>,
    rate: Option<f64>,
}

struct SrcOrder {
    id: String,
    number: i32,
    placed_at: DateTime<Utc>,
    payment_method: Option<String>,
    shipping: f64,
    discount: f64,
    adjustment: f64,
    adjustment_label: Option<String>,
    discount_label: Option<String>,
    total: f64,
    tax_breakdown: Option<Value>,
}

struct BuildIn<'a> {
    number: &'a str,
    issued_at: DateTime<Utc>,
    order: &'a SrcOrder,
    lines: &'a [SrcLine],
    seller: Value,
    buyer: Value,
    ship_to: Value,
    place_of_supply: Value,
    default_hsn: &'a str,
    hsn_digits: usize,
    fallback_rate: f64,
    composition: bool,
}

/// `lineDescription`.
fn line_description(title: Option<&str>, variant: Option<&str>) -> String {
    let t = title.map(js_trim).unwrap_or("");
    let title = if t.is_empty() { "Item" } else { t };
    match variant.map(js_trim) {
        Some(v) if !v.is_empty() && v != "Default" && v != "Default Title" => format!("{title} / {v}"),
        _ => title.to_string(),
    }
}

/// `PAYMENT_LABELS` / `paymentLabel`.
fn payment_label(id: Option<&str>) -> Value {
    match id {
        None => Value::Null,
        Some(i) => Value::String(
            match i {
                "cod" => "Cash on delivery",
                "manual" => "UPI or bank transfer",
                "razorpay" => "Razorpay",
                "gift_card" => "Gift card",
                "store_credit" => "Store credit",
                other => other,
            }
            .to_string(),
        ),
    }
}

/// `buildDocument` for a tax invoice with no export supply; returns the snapshot and its lines.
fn build_document(b: &BuildIn) -> R<(Value, Vec<DocLine>)> {
    let o = b.order;
    let goods: Vec<&SrcLine> = b.lines.iter().filter(|l| l.quantity > 0.0).collect();
    let recorded = recorded_gst(o.tax_breakdown.as_ref())?;
    let fallback = recorded.as_ref().map(|r| r.rate).unwrap_or(b.fallback_rate);
    // rateOf(l) per goods line.
    let rates: Vec<f64> = goods.iter().map(|l| l.rate.unwrap_or(fallback).max(0.0)).collect();
    let grosses: Vec<f64> = goods.iter().map(|l| l.quantity * l.unit).collect();
    let reduction = o.discount + (-o.adjustment).max(0.0);
    let pairs: Vec<(f64, f64)> = grosses.iter().zip(&rates).map(|(g, r)| (*g, *r)).collect();
    let split = split_by_rate(&pairs, o.total, reduction);
    let pos_code = b.place_of_supply.get("code").and_then(Value::as_str);
    let seller_code = b.seller.get("state").and_then(|s| s.get("code")).and_then(Value::as_str);
    let inter = recorded.as_ref().map(|r| r.inter_state).unwrap_or_else(|| !super::kit_writes_money20::same_state(pos_code, seller_code));
    let groups = groups_for(&split.rates, &split.amounts, recorded.as_ref(), inter, o.total);

    let principal_hsn = {
        let raw = rates.iter().position(|r| *r == split.principal_rate).and_then(|i| goods[i].hsn.as_deref());
        hsn_for(raw, b.default_hsn, b.hsn_digits)
    };
    let mut charges: Vec<DocLine> = Vec::new();
    let charge = |description: String, amount: f64| DocLine {
        description,
        sku: None,
        hsn: principal_hsn.clone(),
        quantity: 1.0,
        unit_price: amount,
        gross: amount,
        discount: 0.0,
        rate: split.principal_rate,
        charge: true,
        order_line_id: None,
        taxable: amount,
        cgst: 0.0,
        sgst: 0.0,
        igst: 0.0,
        total: amount,
    };
    if o.shipping > 0.0 {
        // `shippingChargeDescription(null)`: orderSnapshot passes no shipping label (#1784).
        charges.push(charge("Shipping charges".into(), o.shipping));
    }
    if o.adjustment > 0.0 {
        let label = o.adjustment_label.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| "Payment fee".into());
        charges.push(charge(label, o.adjustment));
    }
    let charge_total = charges.iter().fold(0.0, |a, c| a + c.total);

    let mut drafts: Vec<DocLine> = goods
        .iter()
        .enumerate()
        .map(|(i, l)| DocLine {
            description: line_description(l.title.as_deref(), l.variant.as_deref()),
            sku: l.sku.as_deref().map(js_trim).filter(|s| !s.is_empty()).map(String::from),
            hsn: hsn_for(l.hsn.as_deref(), b.default_hsn, b.hsn_digits),
            quantity: l.quantity,
            unit_price: l.unit,
            gross: grosses[i],
            discount: 0.0,
            rate: rates[i],
            charge: false,
            order_line_id: Some(l.id.clone()),
            taxable: grosses[i],
            cgst: 0.0,
            sgst: 0.0,
            igst: 0.0,
            total: grosses[i],
        })
        .collect();
    let group_pairs: Vec<(f64, f64)> = groups.iter().map(|g| (g.rate, g.amount)).collect();
    let line_pairs: Vec<(f64, f64)> = drafts.iter().map(|d| (d.gross, d.rate)).collect();
    let nets = goods_after_reductions(&line_pairs, &group_pairs, split.principal_rate, charge_total);
    for (i, d) in drafts.iter_mut().enumerate() {
        let net = nets.get(i).copied().unwrap_or(d.gross);
        d.total = net;
        if net <= d.gross {
            d.discount = d.gross - net;
            continue;
        }
        if d.quantity == 1.0 {
            d.unit_price += net - d.gross;
        }
        d.gross = net;
    }
    if !charges.is_empty() {
        for g in &groups {
            if drafts.iter().any(|d| d.rate == g.rate) {
                continue;
            }
            let over = g.amount - if g.rate == split.principal_rate { charge_total } else { 0.0 };
            if over <= 0.0 {
                continue;
            }
            if let Some(last) = charges.last_mut() {
                last.gross += over;
                last.total += over;
                if last.quantity == 1.0 {
                    last.unit_price += over;
                }
            }
        }
    }
    let mut lines: Vec<DocLine> = drafts.into_iter().chain(charges).collect();
    for l in lines.iter_mut() {
        l.taxable = l.total;
    }
    for g in &groups {
        let idx: Vec<usize> = lines.iter().enumerate().filter(|(_, l)| l.rate == g.rate).map(|(i, _)| i).collect();
        apply_tax(&mut lines, &idx, g.tax, g.sgst, inter);
    }

    // totalsOf
    let sum = |f: &dyn Fn(&DocLine) -> f64| lines.iter().fold(0.0, |a, l| a + f(l));
    let (cgst, sgst, igst) = (sum(&|l| l.cgst), sum(&|l| l.sgst), sum(&|l| l.igst));
    let total = sum(&|l| l.total);
    let totals = json!({
        "grossPaise": num(sum(&|l| l.gross)),
        "discountPaise": num(sum(&|l| l.discount)),
        "taxablePaise": num(sum(&|l| l.taxable)),
        "cgstPaise": num(cgst),
        "sgstPaise": num(sgst),
        "igstPaise": num(igst),
        "taxPaise": num(cgst + sgst + igst),
        "totalPaise": num(total),
    });
    // summariseByRate
    let mut by_rate: Vec<(f64, [f64; 4])> = Vec::new();
    for l in &lines {
        let at = match by_rate.iter().position(|r| r.0 == l.rate) {
            Some(p) => p,
            None => {
                by_rate.push((l.rate, [0.0; 4]));
                by_rate.len() - 1
            }
        };
        let r = &mut by_rate[at].1;
        r[0] += l.taxable;
        r[1] += l.cgst;
        r[2] += l.sgst;
        r[3] += l.igst;
    }
    by_rate.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let tax_summary: Vec<Value> = by_rate
        .iter()
        .map(|(rate, r)| json!({ "ratePercent": num(*rate), "taxablePaise": num(r[0]), "cgstPaise": num(r[1]), "sgstPaise": num(r[2]), "igstPaise": num(r[3]) }))
        .collect();
    // summariseByHsn (HSNs are digits only, so localeCompare orders them as bytes)
    let mut by_hsn: Vec<(String, f64, [f64; 5])> = Vec::new();
    for l in &lines {
        let at = match by_hsn.iter().position(|r| r.0 == l.hsn && r.1 == l.rate) {
            Some(p) => p,
            None => {
                by_hsn.push((l.hsn.clone(), l.rate, [0.0; 5]));
                by_hsn.len() - 1
            }
        };
        let r = &mut by_hsn[at].2;
        if !l.charge {
            r[0] += l.quantity;
        }
        r[1] += l.taxable;
        r[2] += l.cgst;
        r[3] += l.sgst;
        r[4] += l.igst;
    }
    by_hsn.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal)));
    let hsn_summary: Vec<Value> = by_hsn
        .iter()
        .map(|(hsn, rate, r)| {
            json!({ "hsn": hsn, "ratePercent": num(*rate), "quantity": num(r[0]), "taxablePaise": num(r[1]), "cgstPaise": num(r[2]), "sgstPaise": num(r[3]), "igstPaise": num(r[4]) })
        })
        .collect();
    let discount_label = o.discount_label.as_deref().map(js_trim).filter(|s| !s.is_empty());
    let doc = json!({
        "version": 1,
        "kind": "tax_invoice",
        "number": b.number,
        "issuedAt": iso(b.issued_at),
        "order": {
            "id": o.id,
            "name": format!("#{}", o.number),
            "placedAt": iso(o.placed_at),
            "paymentMethod": payment_label(o.payment_method.as_deref()),
            "collectPaise": 0,
        },
        "advance": null,
        "original": null,
        "reason": null,
        "discountLabel": discount_label,
        "seller": b.seller.clone(),
        "buyer": b.buyer.clone(),
        "shipTo": b.ship_to.clone(),
        "placeOfSupply": b.place_of_supply.clone(),
        "interState": inter,
        "reverseCharge": false,
        "exportSupply": null,
        "composition": b.composition,
        "lines": lines.iter().map(DocLine::json).collect::<Vec<_>>(),
        "taxSummary": tax_summary,
        "hsnSummary": hsn_summary,
        "totals": totals,
        "amountInWords": amount_in_words(total as i64),
        "einvoice": null,
    });
    Ok((doc, lines))
}

// ---- orderSnapshot (issue.ts) ------------------------------------------------------------------

struct Addr {
    name: String,
    line1: String,
    line2: Option<String>,
    city: String,
    state: String,
    pincode: String,
    country: String,
    phone: String,
}

async fn address_row(ctx: &Ctx<'_>, id: Uuid) -> R<Option<Addr>> {
    let r = query_opt_c(ctx, r#"select "name", "line1", "line2", "city", "state_code", "pincode", "country", "phone" from "address" where "address"."id" = $1"#, &[&id]).await?;
    Ok(r.map(|r| Addr { name: r.get(0), line1: r.get(1), line2: r.get(2), city: r.get(3), state: r.get(4), pincode: r.get(5), country: r.get(6), phone: r.get(7) }))
}

/// `orderSnapshot(tx, store, orderId, 'tax_invoice', number, invoiceDate, settings, buyerGstin,
/// prior, documentIssuer(..), parcelId = null, rupeesOnly)` for a domestic rupee order.
async fn order_snapshot(ctx: &Ctx<'_>, order_id: Uuid, number: &str, issued_at: DateTime<Utc>, settings: &Value, buyer_gstin: Option<String>, issuer: Option<&Issuer>) -> R<(Value, Vec<DocLine>)> {
    let store = ctx.scope.member.store_id;
    let Some(o) = query_opt_c(
        ctx,
        r#"select "id"::text, "number", "placed_at", "payment_method", "shipping_paise", "discount_paise", "payment_adjustment_paise", "payment_adjustment_label", "discount_label", "total_paise", "tax_breakdown", "shipping_address_id", "billing_address_id", "customer_id", "buyer_gstin", "buyer_business_name", "phone", "email" from "order" where "order"."id" = $1"#,
        &[&order_id],
    )
    .await?
    else {
        // InvoiceError('order_not_found', `order ${id} not found`) → NOT_FOUND; rare enough to leave.
        return Err(back("orderSnapshot: the order is gone"));
    };
    let order = SrcOrder {
        id: o.get(0),
        number: o.get(1),
        placed_at: o.get(2),
        payment_method: o.get(3),
        shipping: o.get::<_, i32>(4) as f64,
        discount: o.get::<_, i32>(5) as f64,
        adjustment: o.get::<_, i32>(6) as f64,
        adjustment_label: o.get(7),
        discount_label: o.get(8),
        total: o.get::<_, i32>(9) as f64,
        tax_breakdown: o.get(10),
    };
    let ship_id: Option<Uuid> = o.get(11);
    let bill_id: Option<Uuid> = o.get(12);
    let customer_id: Option<Uuid> = o.get(13);
    let order_gstin: Option<String> = o.get(14);
    let business: Option<String> = o.get(15);
    let order_phone: Option<String> = o.get(16);
    let order_email: Option<String> = o.get(17);
    let s = query_opt_c(ctx, r#"select "name", "gst_rate_percent", "apps" from "store" where "store"."id" = $1"#, &[&store]).await?;
    let (store_name, store_rate, apps): (String, f64, Option<Value>) = match s {
        Some(r) => (r.get(0), r.get::<_, i32>(1) as f64, r.get(2)),
        None => (String::new(), 18.0, None),
    };
    let composition = super::products::tax_composition(apps.as_ref());
    let rows = query_c(
        ctx,
        r#"select "order_line"."id"::text, "order_line"."title", "order_line"."variant_title", "order_line"."quantity", "order_line"."unit_price_paise", "order_line"."gst_rate_percent", "order_line"."hs_code", "variant"."sku", coalesce(nullif("variant"."hs_code", ''), nullif("product"."hs_code", '')) from "order_line" left join "variant" on "variant"."id" = "order_line"."variant_id" left join "product" on "product"."id" = "variant"."product_id" where "order_line"."order_id" = $1 order by "order_line"."id""#,
        &[&order_id],
    )
    .await?;
    let lines: Vec<SrcLine> = rows
        .iter()
        .map(|r| {
            let line_hsn: Option<String> = r.get(6);
            let variant_hsn: Option<String> = r.get(8);
            SrcLine {
                id: r.get(0),
                title: r.get(1),
                variant: r.get(2),
                sku: r.get(7),
                quantity: r.get::<_, i32>(3) as f64,
                unit: r.get::<_, i32>(4) as f64,
                hsn: line_hsn.or(variant_hsn),
                rate: r.get::<_, Option<i32>>(5).map(|x| x as f64),
            }
        })
        .collect();
    let ship = match ship_id {
        Some(id) => address_row(ctx, id).await?,
        None => None,
    };
    let bill = match bill_id {
        Some(id) if Some(id) != ship_id => address_row(ctx, id).await?,
        _ => None,
    };
    let customer_name: Option<String> = match customer_id {
        Some(id) => query_opt_c(ctx, r#"select "name" from "customer" where "customer"."id" = $1"#, &[&id]).await?.and_then(|r| r.get(0)),
        None => None,
    };
    let country = ship.as_ref().map(|s| s.country.to_uppercase()).unwrap_or_else(|| "IN".into());
    if country != "IN" {
        return Err(back("an export invoice (Intl.DisplayNames country name, LUT/IGST supply)"));
    }
    // buyerGstin is the row's own (never undefined here).
    let gstin = buyer_gstin;
    let business_name: Option<String> = if truthy(&gstin) && gstin == order_gstin {
        business
    } else if !truthy(&gstin) && !truthy(&order_gstin) && bill.is_some() {
        business
    } else {
        None
    };
    let bill_to = bill.as_ref().or(ship.as_ref());
    let buyer = address_party(&AddressIn {
        name: business_name.or_else(|| bill_to.map(|b| b.name.clone())).or(customer_name),
        line1: bill_to.map(|b| b.line1.clone()),
        line2: bill_to.and_then(|b| b.line2.clone()),
        city: bill_to.map(|b| b.city.clone()),
        state: bill_to.map(|b| b.state.clone()),
        pincode: bill_to.map(|b| b.pincode.clone()),
        phone: bill_to.map(|b| b.phone.clone()).or(order_phone),
        email: order_email,
        gstin,
    });
    let ship_to = match (&bill, &ship) {
        (Some(_), Some(s)) => address_party(&AddressIn {
            name: Some(s.name.clone()),
            line1: Some(s.line1.clone()),
            line2: s.line2.clone(),
            city: Some(s.city.clone()),
            state: Some(s.state.clone()),
            pincode: Some(s.pincode.clone()),
            phone: Some(s.phone.clone()),
            email: None,
            gstin: None,
        }),
        _ => Value::Null,
    };
    let place_of_supply = match ship_to.get("state") {
        Some(st) if !st.is_null() => st.clone(),
        _ => buyer.get("state").cloned().unwrap_or(Value::Null),
    };
    let default_hsn = settings["defaultHsn"].as_str().ok_or_else(|| back("invoice settings defaultHsn"))?;
    let hsn_digits = settings["hsnDigits"].as_u64().ok_or_else(|| back("invoice settings hsnDigits"))? as usize;
    let (mut doc, doc_lines) = build_document(&BuildIn {
        number,
        issued_at,
        order: &order,
        lines: &lines,
        seller: seller_for(settings, issuer, &store_name),
        buyer,
        ship_to,
        place_of_supply,
        default_hsn,
        hsn_digits,
        // chargedGstRate(store.gstRatePercent ?? 18, storeTax)
        fallback_rate: if composition { 0.0 } else { store_rate.max(0.0) },
        composition,
    })?;
    // advanceOf (no parcel): the order's first live receipt voucher, when issued with a number.
    let rv = query_opt_c(
        ctx,
        r#"select "status", "number", "issued_at", "total_paise" from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'receipt_voucher' and "invoice"."status" <> 'cancelled') order by "invoice"."created_at", "invoice"."id" limit 1"#,
        &[&order_id],
    )
    .await?;
    if let Some(rv) = rv {
        let status: String = rv.get(0);
        let n: Option<String> = rv.get(1);
        if let (true, Some(n)) = (status == "issued", n.filter(|n| !n.is_empty())) {
            let at: DateTime<Utc> = rv.get(2);
            doc["advance"] = json!({ "number": n, "issuedAt": iso(ms(at)), "amountPaise": rv.get::<_, i32>(3) });
        }
    }
    // settledInvoice: an order paid in another currency is rebased; not copied.
    let doc_total = doc["totals"]["totalPaise"].as_f64().unwrap_or(0.0);
    let foreign = query_opt_c(
        ctx,
        r#"select 1 from "payment" where ("payment"."order_id" = $1 and "payment"."status" in ('captured', 'refunded') and "payment"."refund_needed" = false and upper("payment"."currency") <> 'INR') limit 1"#,
        &[&order_id],
    )
    .await?;
    if foreign.is_some() && doc_total > 0.0 {
        return Err(back("an order paid in another currency (settledInvoice rebases it)"));
    }
    Ok((doc, doc_lines))
}

// ---- planOf / recordedPdfCheck / makeRecordedPdf -----------------------------------------------

struct Row {
    order_id: Uuid,
    kind: String,
    status: String,
    source: String,
    number: Option<String>,
    invoice_date: Option<DateTime<Utc>>,
    pdf_status: String,
    pdf_key: Option<String>,
    snapshot: Value,
    buyer_gstin: Option<String>,
    gst: Option<Uuid>,
    parcel: Option<Uuid>,
    taxable: i64,
    tax: i64,
    total: i64,
}

/// `recordedPdfProblem`.
fn problem(r: &Row) -> Option<String> {
    let name = r.number.clone().unwrap_or_else(|| "This invoice".into());
    if r.kind != "tax_invoice" {
        return Some("Only a tax invoice gets a PDF this way".into());
    }
    if r.source != "external" {
        return Some(format!("{name} was issued in {BRAND} and already has its PDF"));
    }
    if r.status == "cancelled" {
        return Some(format!("{name} is cancelled. Restore it so it is issued again, then make its PDF."));
    }
    if r.status != "issued" {
        return Some(format!("{name} is not issued yet"));
    }
    if r.number.as_deref().is_none_or(str::is_empty) || r.invoice_date.is_none() {
        return Some("This invoice was recorded without its number and date, so a PDF cannot print them. Undo it and record it again with both.".into());
    }
    if r.pdf_status != "none" {
        return Some(format!("{name} already has a PDF made in {BRAND}"));
    }
    None
}

struct Plan {
    row: Row,
    number: String,
    invoice_date: DateTime<Utc>,
    doc: Value,
    /// The order's lines, written when the row takes the order's figures.
    lines: Vec<DocLine>,
    order: (i64, i64, i64),
    differs: bool,
    uses_order: bool,
}

fn figures(f: (i64, i64, i64)) -> V {
    V::obj().set("taxablePaise", f.0).set("taxPaise", f.1).set("totalPaise", f.2).build()
}

/// `planOf(tx, storeId, invoiceId)`.
async fn plan_of(ctx: &Ctx<'_>, id: Uuid) -> R<Plan> {
    let r = query_opt_c(
        ctx,
        r#"select "order_id", "kind", "status", "source", "number", "invoice_date", "pdf_status", "pdf_key", "snapshot", "buyer_gstin", "gst_registration_id", "fulfillment_order_id", "taxable_paise", "cgst_paise" + "sgst_paise" + "igst_paise", "total_paise" from "invoice" where "invoice"."id" = $1 and "invoice"."store_id" = $2"#,
        &[&id, &ctx.scope.member.store_id],
    )
    .await?;
    let Some(r) = r else { return Err(missing("Invoice not found")) };
    let row = Row {
        order_id: r.get(0),
        kind: r.get(1),
        status: r.get(2),
        source: r.get(3),
        number: r.get(4),
        invoice_date: r.get::<_, Option<DateTime<Utc>>>(5).map(ms),
        pdf_status: r.get(6),
        pdf_key: r.get(7),
        snapshot: r.get::<_, Option<Value>>(8).unwrap_or(Value::Null),
        buyer_gstin: r.get(9),
        gst: r.get(10),
        parcel: r.get(11),
        taxable: r.get::<_, i32>(12) as i64,
        tax: r.get::<_, i32>(13) as i64,
        total: r.get::<_, i32>(14) as i64,
    };
    if let Some(p) = problem(&row) {
        return Err(bad(p));
    }
    let number = row.number.clone().unwrap_or_default();
    let invoice_date = row.invoice_date.ok_or_else(|| back("invoice date"))?;
    // DocumentSnapshotSchema.parse(row.snapshot): a refusal is TS's Zod message (BAD_REQUEST).
    let stored = match super::zparse::safe_parse(zprog!("document_snapshot"), &row.snapshot) {
        Ok(Some(v)) => v,
        _ => return Err(back("a stored snapshot the schema refuses (TS answers Zod's first issue)")),
    };
    if row.parcel.is_some() {
        return Err(back("an invoice billing one parcel (parcelSource, not copied)"));
    }
    let settings = load_settings(ctx).await?;
    let issuer = document_issuer(ctx, row.gst).await?;
    let (fresh, lines) = order_snapshot(ctx, row.order_id, &number, invoice_date, &settings, row.buyer_gstin.clone(), issuer.as_ref()).await?;
    let t = &fresh["totals"];
    let g = |k: &str| t[k].as_i64().unwrap_or(0);
    let order = (g("taxablePaise"), g("cgstPaise") + g("sgstPaise") + g("igstPaise"), g("totalPaise"));
    let uses_order = row.taxable == 0 && row.tax == 0 && row.total == 0;
    let differs = !uses_order && (row.taxable != order.0 || row.tax != order.1);
    let doc = if uses_order {
        fresh
    } else {
        let mut d = stored;
        d["number"] = Value::String(number.clone());
        d["issuedAt"] = Value::String(iso(invoice_date));
        d
    };
    Ok(Plan { row, number, invoice_date, doc, lines, order, differs, uses_order })
}

/// `gstInvoices.recordedPdfCheck`: the recorded and the order's figures, or the refusal.
pub async fn recorded_pdf_check(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_id_only"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    super::kit_batch4::gst_required(ctx).await?;
    let p = plan_of(ctx, id).await?;
    let out = V::obj()
        .set("number", p.number.as_str())
        .set("invoiceDate", p.invoice_date)
        .set("recorded", figures((p.row.taxable, p.row.tax, p.row.total)))
        .set("order", figures(p.order))
        .set("differs", p.differs)
        .set("usesOrder", p.uses_order)
        .build();
    record_change(ctx, "gstInvoices.recordedPdfCheck", &i, &out).await;
    Ok(out)
}

/// `gstInvoices.makeRecordedPdf`: draws the recorded invoice with the store's template, keeps the
/// file, marks the row ready (taking the order's figures and lines when it had none) and notes it
/// on the order.
pub async fn make_recorded_pdf(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_make_recorded_pdf"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    let accept = input.get("acceptDifference").and_then(Value::as_bool).unwrap_or(false);
    super::kit_batch4::gst_required(ctx).await?;
    let plan = plan_of(ctx, id).await?;
    if plan.differs && !accept {
        return Err(bad(format!(
            "The order now works out differently from what {} recorded. Check the amounts and confirm to keep the recorded ones.",
            plan.number
        )));
    }
    // Everything that could hand back is decided before the file is kept and the row written.
    // renderSnapshot: the store's current look (loadSettings again; nothing changed in between).
    let settings = load_settings(ctx).await?;
    let bytes = super::pdf_invoice::draw(&plan.doc, &settings).map_err(|e| back(format!("invoice PDF: {e}")))?;
    struct LineRow {
        description: String,
        sku: Option<String>,
        hsn: String,
        q: i32,
        unit: i32,
        discount: i32,
        taxable: i32,
        rate: i32,
        cgst: i32,
        sgst: i32,
        igst: i32,
        total: i32,
    }
    let mut line_rows: Vec<LineRow> = Vec::new();
    let mut totals_cols: Option<(String, Option<String>, Option<String>, [i32; 5])> = None;
    if plan.uses_order {
        for l in &plan.lines {
            line_rows.push(LineRow {
                description: l.description.clone(),
                sku: l.sku.clone(),
                hsn: l.hsn.clone(),
                q: i32_of(l.quantity, "quantity")?,
                unit: i32_of(l.unit_price, "unit price")?,
                discount: i32_of(l.discount, "discount")?,
                taxable: i32_of(l.taxable, "taxable value")?,
                rate: i32_of(l.rate, "GST rate")?,
                cgst: i32_of(l.cgst, "CGST")?,
                sgst: i32_of(l.sgst, "SGST")?,
                igst: i32_of(l.igst, "IGST")?,
                total: i32_of(l.total, "line total")?,
            });
        }
        let t = &plan.doc["totals"];
        let f = |k: &str| i32_of(t[k].as_f64().unwrap_or(0.0), k);
        totals_cols = Some((
            plan.doc["buyer"]["name"].as_str().unwrap_or("").to_string(),
            plan.doc["buyer"]["gstin"].as_str().map(String::from),
            plan.doc["placeOfSupply"]["gstCode"].as_str().map(String::from),
            [f("taxablePaise")?, f("cgstPaise")?, f("sgstPaise")?, f("igstPaise")?, f("totalPaise")?],
        ));
    }
    // Local storage hands back inside `put`, before anything is written.
    let provider = super::storage::provider_for(ctx).await?;
    let key = match plan.row.pdf_key.as_deref() {
        Some(k) => k.to_string(),
        None => {
            // pdfKeyFor(storeId): a new id under the store's private invoices folder.
            let r = query_opt_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment (newId() for the key)
                    "select ({})::text",
                    super::writes::NEW_ID_SQL
                ),
                &[],
            )
            .await?
            .ok_or_else(|| back("new id"))?;
            format!("stores/{}/private/invoices/{}.pdf", ctx.scope.member.store_id, r.get::<_, String>(0))
        }
    };
    provider.put(&key, &bytes, "application/pdf").await?;
    let at = now();
    let updated = match &totals_cols {
        None => query_opt_c(
            ctx,
            r#"update "invoice" set "pdf_key" = $2, "pdf_status" = 'ready', "pdf_error" = null, "snapshot" = $3, "updated_at" = $4 where ("invoice"."id" = $1 and "invoice"."pdf_status" = 'none') returning "id"::text, "number""#,
            &[&id, &key, &plan.doc, &at],
        )
        .await?,
        Some((buyer, gstin, pos, t)) => query_opt_c(
            ctx,
            r#"update "invoice" set "pdf_key" = $2, "pdf_status" = 'ready', "pdf_error" = null, "snapshot" = $3, "buyer_name" = $5, "buyer_gstin" = $6, "place_of_supply" = $7, "taxable_paise" = $8, "cgst_paise" = $9, "sgst_paise" = $10, "igst_paise" = $11, "total_paise" = $12, "updated_at" = $4 where ("invoice"."id" = $1 and "invoice"."pdf_status" = 'none') returning "id"::text, "number""#,
            &[&id, &key, &plan.doc, &at, buyer, gstin, pos, &t[0], &t[1], &t[2], &t[3], &t[4]],
        )
        .await?,
    };
    let Some(updated) = updated else {
        return Err(bad(format!("{} already has a PDF made in {BRAND}", plan.number)));
    };
    if plan.uses_order {
        // writeLines: the old lines out, the document's in, in order.
        exec_c(ctx, r#"delete from "invoice_line" where "invoice_line"."invoice_id" = $1"#, &[&id]).await?;
        let store = ctx.scope.member.store_id;
        for (position, l) in line_rows.iter().enumerate() {
            let pos = position as i32;
            exec_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    r#"insert into "invoice_line" ("id", "store_id", "invoice_id", "position", "description", "sku", "hsn", "quantity", "unit", "unit_price_paise", "discount_paise", "taxable_paise", "rate_percent", "cgst_paise", "sgst_paise", "igst_paise", "total_paise") values ({}, $1, $2, $3, $4, $5, $6, $7, 'NOS', $8, $9, $10, $11, $12, $13, $14, $15)"#,
                    super::writes::NEW_ID_SQL
                ),
                &[&store, &id, &pos, &l.description, &l.sku, &l.hsn, &l.q, &l.unit, &l.discount, &l.taxable, &l.rate, &l.cgst, &l.sgst, &l.igst, &l.total],
            )
            .await?;
        }
    }
    // noteOnOrder(tx, store, orderId, body, author).
    let body = format!("Made a PDF for recorded invoice {}", plan.number);
    query_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({}, $1, $2, $3, $4) returning "id""#,
            super::writes::NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &plan.row.order_id, &body, &ctx.session.email],
    )
    .await?;
    let number: Option<String> = updated.get(1);
    let out = V::obj().set("id", updated.get::<_, String>(0)).set("number", number.unwrap_or_default()).build();
    record_change(ctx, "gstInvoices.makeRecordedPdf", &i, &out).await;
    Ok(out)
}
