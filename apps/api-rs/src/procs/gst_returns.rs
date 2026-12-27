//! GST returns (plugin-gst-invoices returns.ts + invoices gstr1-json.ts, gstr3b.ts,
//! gst-return-checks.ts): one GSTIN's month as the GSTR-1 tables, their totals, the GSTR-3B
//! outward tables and the checks, read from the stored document snapshots. Everything is summed
//! in integer paise, exactly as TS does (its rupee round trip gives the same paise back).
//! Anything the copy is not sure of (an unreadable snapshot, ties in the reading order, text JS
//! would sort or case differently) hands back to TS.
use super::kit_writes_a::parse_in;
use super::{query_c, query_opt_c, In, R};
use crate::collate::locale_cmp;
use crate::rpc::{Out, RpcError, V};
use crate::{konst, zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::cmp::Ordering;
use std::collections::HashSet;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// `B2CL_THRESHOLD_PAISE`: ₹1 lakh.
const B2CL_THRESHOLD_PAISE: i64 = 10_000_000;
const GSTR1_RATES: [f64; 13] = [0.0, 0.1, 0.25, 1.0, 1.5, 3.0, 5.0, 6.0, 7.5, 12.0, 18.0, 28.0, 40.0];
const BRAND: &str = "Koomerce";

#[derive(Clone, Copy, Default)]
struct Tax {
    rate: f64,
    taxable: i64,
    cgst: i64,
    sgst: i64,
    igst: i64,
}

#[derive(Clone)]
struct Line {
    hsn: String,
    description: String,
    quantity: i64,
    rate: f64,
    taxable: i64,
    cgst: i64,
    sgst: i64,
    igst: i64,
    charge: bool,
}

#[derive(Clone)]
struct Inv {
    number: String,
    buyer_gstin: Option<String>,
    pos: Option<String>,
    inter: bool,
    total: i64,
    tax: Vec<Tax>,
    lines: Vec<Line>,
    composition: bool,
    /// Some(true): with IGST (WPAY); Some(false): under LUT (WOPAY).
    export: Option<bool>,
    /// `issuedAt` as the snapshot keeps it (the JSON file prints it as an IST date).
    issued_at: String,
    port_code: Option<String>,
    sb_number: Option<String>,
    sb_date: Option<String>,
}

struct Note {
    number: String,
    issued_at: String,
    total: i64,
    invoice: Inv,
    tax: Vec<Tax>,
    lines: Vec<Line>,
}

fn int(v: &Value, k: &str) -> R<i64> {
    v.get(k).and_then(Value::as_i64).ok_or_else(|| hand_back(format!("snapshot {k}")))
}

fn rate(v: &Value) -> R<f64> {
    v.get("ratePercent").and_then(Value::as_f64).ok_or_else(|| hand_back("snapshot ratePercent"))
}

fn taxes(v: &Value) -> R<Vec<Tax>> {
    v.as_array()
        .ok_or_else(|| hand_back("snapshot taxSummary"))?
        .iter()
        .map(|r| Ok(Tax { rate: rate(r)?, taxable: int(r, "taxablePaise")?, cgst: int(r, "cgstPaise")?, sgst: int(r, "sgstPaise")?, igst: int(r, "igstPaise")? }))
        .collect()
}

fn lines(v: &Value) -> R<Vec<Line>> {
    v.as_array()
        .ok_or_else(|| hand_back("snapshot lines"))?
        .iter()
        .map(|l| {
            Ok(Line {
                hsn: l["hsn"].as_str().unwrap_or("").to_string(),
                description: l["description"].as_str().unwrap_or("").to_string(),
                quantity: int(l, "quantity")?,
                rate: rate(l)?,
                taxable: int(l, "taxablePaise")?,
                cgst: int(l, "cgstPaise")?,
                sgst: int(l, "sgstPaise")?,
                igst: int(l, "igstPaise")?,
                charge: l["charge"].as_bool().unwrap_or(false),
            })
        })
        .collect()
}

/// `DocumentSnapshotSchema.parse`: a snapshot TS would throw on hands back.
fn snapshot(raw: &Value) -> R<Value> {
    match super::zparse::safe_parse(zprog!("document_snapshot"), raw) {
        Ok(Some(v)) => Ok(v),
        _ => Err(hand_back("a stored snapshot DocumentSnapshotSchema refuses (TS throws)")),
    }
}

/// `gstr1Invoice`.
fn gstr1_invoice(doc: &Value) -> R<Inv> {
    Ok(Inv {
        number: doc["number"].as_str().unwrap_or("").to_string(),
        buyer_gstin: doc.pointer("/buyer/gstin").and_then(Value::as_str).map(String::from),
        pos: doc.pointer("/placeOfSupply/gstCode").and_then(Value::as_str).map(String::from),
        inter: doc["interState"].as_bool().unwrap_or(false),
        total: doc.pointer("/totals/totalPaise").and_then(Value::as_i64).ok_or_else(|| hand_back("snapshot total"))?,
        tax: taxes(&doc["taxSummary"])?,
        lines: lines(&doc["lines"])?,
        composition: doc["composition"].as_bool().unwrap_or(false),
        export: match &doc["exportSupply"] {
            Value::Null => None,
            x => Some(x["mode"] == "igst"),
        },
        issued_at: doc["issuedAt"].as_str().unwrap_or("").to_string(),
        port_code: doc.pointer("/exportSupply/portCode").and_then(Value::as_str).map(String::from),
        sb_number: doc.pointer("/exportSupply/shippingBillNumber").and_then(Value::as_str).map(String::from),
        sb_date: doc.pointer("/exportSupply/shippingBillDate").and_then(Value::as_str).map(String::from),
    })
}

#[derive(PartialEq, Clone, Copy)]
enum Bucket {
    Exp,
    B2b,
    B2cl,
    B2cs,
}

/// `gstr1Bucket`.
fn bucket(inv: &Inv) -> Bucket {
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

/// One GSTR-1 item in paise; `split` false leaves central and state tax out (as the JSON does).
#[derive(Clone, Copy, Default)]
struct Item {
    taxable: i64,
    igst: i64,
    cgst: i64,
    sgst: i64,
}

fn items(rows: &[Tax], split: bool) -> Vec<Item> {
    rows.iter()
        .filter(|r| r.rate > 0.0)
        .map(|r| Item { taxable: r.taxable, igst: r.igst, cgst: if split { r.cgst } else { 0 }, sgst: if split { r.sgst } else { 0 } })
        .collect()
}

struct Small {
    inter: bool,
    pos: String,
    rate: f64,
    p: [i64; 4],
}

struct HsnAcc {
    hsn: String,
    rate: f64,
    qty: i64,
    taxable: i64,
    igst: i64,
    cgst: i64,
    sgst: i64,
}

pub(super) struct Doc {
    kind: &'static str,
    series: String,
    number: String,
    seq: i32,
    cancelled: bool,
}

/// What the summary needs from `buildGstr1Json`, in paise.
struct Gstr1 {
    b2b: Vec<Vec<Item>>,
    b2cl: Vec<(String, Vec<Item>)>,
    b2cs: Vec<Small>,
    exp: Vec<Vec<Item>>,
    cdnr: Vec<Vec<Item>>,
    /// (B2CL?, pos, items)
    cdnur: Vec<(bool, Option<String>, Vec<Item>)>,
    nil: Vec<i64>,
    hsn: Vec<HsnAcc>,
    doc_det: Value,
}

fn f64_cmp(a: f64, b: f64) -> Ordering {
    a.partial_cmp(&b).unwrap_or(Ordering::Equal)
}

/// Table 12 rows (`hsnRows`), net of notes, the order the JSON lists them.
fn hsn_rows(list: &[(&Line, i64)]) -> Vec<HsnAcc> {
    let mut acc: Vec<HsnAcc> = vec![];
    for (l, sign) in list {
        let k = match acc.iter().position(|a| a.hsn == l.hsn && a.rate == l.rate) {
            Some(k) => k,
            None => {
                acc.push(HsnAcc { hsn: l.hsn.clone(), rate: l.rate, qty: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0 });
                acc.len() - 1
            }
        };
        let row = &mut acc[k];
        if !l.charge {
            row.qty += sign * l.quantity;
        }
        row.taxable += sign * l.taxable;
        row.igst += sign * l.igst;
        row.cgst += sign * l.cgst;
        row.sgst += sign * l.sgst;
    }
    let mut out: Vec<HsnAcc> = acc.into_iter().filter(|r| r.taxable != 0 || r.qty != 0).collect();
    out.sort_by(|a, b| locale_cmp(&a.hsn, &b.hsn).then(f64_cmp(a.rate, b.rate)));
    out
}

const DOC_KINDS: [(&str, i64); 4] = [("tax_invoice", 1), ("credit_note", 5), ("receipt_voucher", 6), ("refund_voucher", 8)];

/// Table 13 (`docIssue`).
fn doc_issue(docs: &[Doc]) -> Value {
    let mut out = vec![];
    for (kind, num) in DOC_KINDS {
        let of: Vec<&Doc> = docs.iter().filter(|d| d.kind == kind).collect();
        if of.is_empty() {
            continue;
        }
        let mut names: Vec<String> = vec![];
        for d in &of {
            if !names.contains(&d.series) {
                names.push(d.series.clone());
            }
        }
        names.sort_by(|a, b| locale_cmp(a, b));
        let rows: Vec<Value> = names
            .iter()
            .enumerate()
            .map(|(i, name)| {
                let mut list: Vec<&&Doc> = of.iter().filter(|d| &d.series == name).collect();
                list.sort_by_key(|d| d.seq);
                let cancel = list.iter().filter(|d| d.cancelled).count();
                json!({
                    "num": i + 1,
                    "from": list.first().map(|d| d.number.clone()).unwrap_or_default(),
                    "to": list.last().map(|d| d.number.clone()).unwrap_or_default(),
                    "totnum": list.len(),
                    "cancel": cancel,
                    "net_issue": list.len() - cancel,
                })
            })
            .collect();
        out.push(json!({ "doc_num": num, "docs": rows }));
    }
    Value::Array(out)
}

/// `buildGstr1Json`, kept in paise.
fn build_gstr1(gstin: &str, invoices: &[Inv], notes: &[Note], docs: &[Doc]) -> Gstr1 {
    let own: String = gstin.chars().take(2).collect();
    let pos_of = |inv: &Inv| inv.pos.clone().unwrap_or_else(|| own.clone());
    let mut g = Gstr1 { b2b: vec![], b2cl: vec![], b2cs: vec![], exp: vec![], cdnr: vec![], cdnur: vec![], nil: vec![0; 4], hsn: vec![], doc_det: Value::Null };
    let mut hsn_b2b: Vec<(&Line, i64)> = vec![];
    let mut hsn_b2c: Vec<(&Line, i64)> = vec![];
    let nil_index = |inv: &Inv| -> usize {
        match (inv.inter, inv.buyer_gstin.as_deref().is_some_and(|x| !x.is_empty())) {
            (true, true) => 0,
            (false, true) => 1,
            (true, false) => 2,
            (false, false) => 3,
        }
    };
    let add_nil = |nil: &mut Vec<i64>, inv: &Inv, rows: &[Tax], sign: i64| {
        for r in rows.iter().filter(|r| r.rate <= 0.0) {
            nil[nil_index(inv)] += sign * r.taxable;
        }
    };
    let add_small = |small: &mut Vec<Small>, inv: &Inv, rows: &[Tax], sign: i64| {
        let pos = pos_of(inv);
        for r in rows.iter().filter(|r| r.rate > 0.0) {
            let k = match small.iter().position(|s| s.inter == inv.inter && s.pos == pos && s.rate == r.rate) {
                Some(k) => k,
                None => {
                    small.push(Small { inter: inv.inter, pos: pos.clone(), rate: r.rate, p: [0; 4] });
                    small.len() - 1
                }
            };
            let s = &mut small[k];
            s.p[0] += sign * r.taxable;
            s.p[1] += sign * r.igst;
            s.p[2] += sign * r.cgst;
            s.p[3] += sign * r.sgst;
        }
    };
    let mut small: Vec<Small> = vec![];
    for inv in invoices {
        let b = bucket(inv);
        let target = if b == Bucket::B2b { &mut hsn_b2b } else { &mut hsn_b2c };
        target.extend(inv.lines.iter().map(|l| (l, 1)));
        if let Some(wpay) = inv.export {
            g.exp.push(inv.tax.iter().map(|r| Item { taxable: r.taxable, igst: if wpay { r.igst } else { 0 }, cgst: 0, sgst: 0 }).collect());
            continue;
        }
        add_nil(&mut g.nil, inv, &inv.tax, 1);
        if b == Bucket::B2cs {
            add_small(&mut small, inv, &inv.tax, 1);
            continue;
        }
        let itms = items(&inv.tax, b == Bucket::B2b);
        if itms.is_empty() {
            continue;
        }
        if b == Bucket::B2b {
            g.b2b.push(itms);
        } else {
            g.b2cl.push((pos_of(inv), itms));
        }
    }
    for cn in notes {
        let orig = &cn.invoice;
        let b = bucket(orig);
        let target = if b == Bucket::B2b { &mut hsn_b2b } else { &mut hsn_b2c };
        target.extend(cn.lines.iter().map(|l| (l, -1)));
        if orig.export.is_none() {
            add_nil(&mut g.nil, orig, &cn.tax, -1);
        }
        if b == Bucket::B2cs {
            add_small(&mut small, orig, &cn.tax, -1);
            continue;
        }
        if b == Bucket::B2b {
            let itms = items(&cn.tax, true);
            if !itms.is_empty() {
                g.cdnr.push(itms);
            }
        } else if let Some(wpay) = orig.export {
            g.cdnur.push((false, None, cn.tax.iter().map(|r| Item { taxable: r.taxable, igst: if wpay { r.igst } else { 0 }, cgst: 0, sgst: 0 }).collect()));
        } else {
            let itms = items(&cn.tax, false);
            if !itms.is_empty() {
                g.cdnur.push((true, Some(pos_of(orig)), itms));
            }
        }
    }
    small.retain(|s| s.p.iter().any(|p| *p != 0));
    small.sort_by(|a, b| {
        locale_cmp(&a.pos, &b.pos)
            .then(f64_cmp(a.rate, b.rate))
            .then(locale_cmp(if a.inter { "INTER" } else { "INTRA" }, if b.inter { "INTER" } else { "INTRA" }))
    });
    g.b2cs = small;
    let mut hsn = hsn_rows(&hsn_b2b);
    hsn.extend(hsn_rows(&hsn_b2c));
    g.hsn = hsn;
    g.doc_det = doc_issue(docs);
    g
}

#[derive(Default, Clone, Copy)]
struct Row3b {
    taxable: i64,
    igst: i64,
    cgst: i64,
    sgst: i64,
}

impl Row3b {
    fn add(&mut self, i: &Item, sign: i64) {
        self.taxable += sign * i.taxable;
        self.igst += sign * i.igst;
        self.cgst += sign * i.cgst;
        self.sgst += sign * i.sgst;
    }
    fn json(&self) -> serde_json::Map<String, Value> {
        let mut m = serde_json::Map::new();
        m.insert("taxablePaise".into(), json!(self.taxable));
        m.insert("igstPaise".into(), json!(self.igst));
        m.insert("cgstPaise".into(), json!(self.cgst));
        m.insert("sgstPaise".into(), json!(self.sgst));
        m.insert("cessPaise".into(), json!(0));
        m
    }
}

fn small_item(s: &Small) -> Item {
    Item { taxable: s.p[0], igst: s.p[1], cgst: s.p[2], sgst: s.p[3] }
}

fn hsn_item(h: &HsnAcc) -> Item {
    Item { taxable: h.taxable, igst: h.igst, cgst: h.cgst, sgst: h.sgst }
}

fn sum_items<'a>(it: impl Iterator<Item = &'a Item>) -> Row3b {
    let mut r = Row3b::default();
    for i in it {
        r.add(i, 1);
    }
    r
}

/// `gstr1Totals`.
fn totals(g: &Gstr1) -> Value {
    let mut out = vec![];
    let mut push = |table: &str, documents: usize, row: Row3b| {
        if documents > 0 {
            let mut m = serde_json::Map::new();
            m.insert("table".into(), json!(table));
            m.insert("documents".into(), json!(documents));
            m.extend(row.json());
            out.push(Value::Object(m));
        }
    };
    push("b2b", g.b2b.len(), sum_items(g.b2b.iter().flatten()));
    push("b2cl", g.b2cl.len(), sum_items(g.b2cl.iter().flat_map(|x| x.1.iter())));
    let sm: Vec<Item> = g.b2cs.iter().map(small_item).collect();
    push("b2cs", g.b2cs.len(), sum_items(sm.iter()));
    push("exp", g.exp.len(), sum_items(g.exp.iter().flatten()));
    push("cdnr", g.cdnr.len(), sum_items(g.cdnr.iter().flatten()));
    push("cdnur", g.cdnur.len(), sum_items(g.cdnur.iter().flat_map(|x| x.2.iter())));
    let nil_rows = g.nil.iter().filter(|p| **p != 0).count();
    push("nil", nil_rows, Row3b { taxable: g.nil.iter().filter(|p| **p != 0).sum(), ..Row3b::default() });
    let hs: Vec<Item> = g.hsn.iter().map(hsn_item).collect();
    push("hsn", g.hsn.len(), sum_items(hs.iter()));
    Value::Array(out)
}

/// `buildGstr3b`, its places named as the summary names them.
fn gstr3b(g: &Gstr1, gstin: &str, period: &str) -> Value {
    let (mut outward, mut zero, mut nil) = (Row3b::default(), Row3b::default(), Row3b::default());
    let mut places: Vec<(String, i64, i64)> = vec![];
    let place = |places: &mut Vec<(String, i64, i64)>, pos: &str, t: i64, ig: i64| match places.iter_mut().find(|p| p.0 == pos) {
        Some(p) => {
            p.1 += t;
            p.2 += ig;
        }
        None => places.push((pos.to_string(), t, ig)),
    };
    for i in g.b2b.iter().flatten() {
        outward.add(i, 1);
    }
    for (pos, itms) in &g.b2cl {
        for i in itms {
            outward.add(i, 1);
        }
        let (t, ig) = itms.iter().fold((0, 0), |a, i| (a.0 + i.taxable, a.1 + i.igst));
        place(&mut places, pos, t, ig);
    }
    for s in &g.b2cs {
        outward.add(&small_item(s), 1);
        if s.inter {
            place(&mut places, &s.pos, s.p[0], s.p[1]);
        }
    }
    for i in g.exp.iter().flatten() {
        zero.add(i, 1);
    }
    for i in g.cdnr.iter().flatten() {
        outward.add(i, -1);
    }
    for (b2cl, pos, itms) in &g.cdnur {
        if *b2cl {
            for i in itms {
                outward.add(i, -1);
            }
            if let Some(p) = pos.as_deref().filter(|p| !p.is_empty()) {
                let (t, ig) = itms.iter().fold((0, 0), |a, i| (a.0 + i.taxable, a.1 + i.igst));
                place(&mut places, p, -t, -ig);
            }
        } else {
            for i in itms {
                zero.add(i, -1);
            }
        }
    }
    nil.taxable += g.nil.iter().filter(|p| **p != 0).sum::<i64>();
    places.retain(|p| p.1 != 0 || p.2 != 0);
    places.sort_by(|a, b| locale_cmp(&a.0, &b.0));
    let state_names = konst_state_name;
    json!({
        "gstin": gstin,
        "period": period,
        "outwardTaxable": Value::Object(outward.json()),
        "zeroRated": Value::Object(zero.json()),
        "nilExempt": Value::Object(nil.json()),
        "unregisteredInterState": places.iter().map(|(pos, t, ig)| json!({ "pos": pos, "taxablePaise": t, "igstPaise": ig, "name": state_names(pos) })).collect::<Vec<_>>(),
    })
}

/// `stateLabel`: `96` is abroad, else `gstStateName`.
fn konst_state_name(pos: &str) -> String {
    if pos == "96" {
        return "Other Country".into();
    }
    konst!("gst_state_by_code")
        .get(pos)
        .and_then(Value::as_str)
        .and_then(|code| konst!("indian_state_names").get(code).and_then(Value::as_str))
        .unwrap_or("")
        .to_string()
}

/// JS `String(number)` for a rate (the copy only meets plain decimals).
fn js_num(x: f64) -> String {
    format!("{x}")
}

/// `[...new Set(xs)].sort()`: UTF-16 order.
fn uniq(xs: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out: Vec<String> = xs.into_iter().filter(|x| seen.insert(x.clone())).collect();
    out.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    out
}

struct Checks<'a> {
    invoices: &'a [Inv],
    notes: &'a [Note],
    g: &'a Gstr1,
    business: Vec<String>,
    cancelled: Vec<(String, bool)>,
    orphans: Vec<String>,
}

/// `gstReturnChecks` + `hsnNetQuantities`.
fn checks(c: Checks<'_>) -> R<Value> {
    let docs: Vec<(&str, &[Line], &[Tax])> =
        c.invoices.iter().map(|i| (i.number.as_str(), i.lines.as_slice(), i.tax.as_slice())).chain(c.notes.iter().map(|n| (n.number.as_str(), n.lines.as_slice(), n.tax.as_slice()))).collect();
    let hsn_ok = regex::Regex::new(r"^[0-9]{4,8}$").expect("hsn");
    let doc_ok = regex::Regex::new(r"^[A-Za-z0-9/-]{1,16}$").expect("doc number");
    let mut invalid_gstin = vec![];
    for i in c.invoices {
        if let Some(g) = i.buyer_gstin.as_deref().filter(|g| !g.is_empty()) {
            if !g.is_ascii() {
                return Err(hand_back("a non-ASCII buyer GSTIN"));
            }
            if super::edits::validate_gstin(g).is_err() {
                invalid_gstin.push(i.number.clone());
            }
        }
    }
    let mut net: Vec<(String, i64)> = vec![];
    let mut add_net = |lines: &[Line], sign: i64, b: &str| {
        for l in lines.iter().filter(|l| !l.charge && !l.hsn.starts_with("99")) {
            let key = format!("{}|{}|{b}", l.hsn, js_num(l.rate));
            match net.iter_mut().find(|x| x.0 == key) {
                Some(x) => x.1 += sign * l.quantity,
                None => net.push((key, sign * l.quantity)),
            }
        }
    };
    for i in c.invoices {
        add_net(&i.lines, 1, if bucket(i) == Bucket::B2b { "b2b" } else { "b2c" });
    }
    for n in c.notes {
        add_net(&n.lines, -1, if bucket(&n.invoice) == Bucket::B2b { "b2b" } else { "b2c" });
    }
    let list: Vec<(&str, Vec<String>)> = vec![
        (
            "missing_hsn",
            docs.iter().filter(|d| d.1.iter().any(|l| !l.charge && !hsn_ok.is_match(super::input::js_trim(&l.hsn)))).map(|d| d.0.to_string()).collect(),
        ),
        ("invalid_buyer_gstin", invalid_gstin),
        ("business_without_gstin", c.business),
        ("bad_document_number", docs.iter().filter(|d| !doc_ok.is_match(d.0)).map(|d| d.0.to_string()).collect()),
        ("bad_rate", docs.iter().filter(|d| d.2.iter().any(|r| !GSTR1_RATES.contains(&r.rate))).map(|d| d.0.to_string()).collect()),
        ("cancelled", c.cancelled.iter().filter(|x| !x.1).map(|x| x.0.clone()).collect()),
        ("cancelled_after_filing", c.cancelled.iter().filter(|x| x.1).map(|x| x.0.clone()).collect()),
        ("orphan_credit_note", c.orphans),
        ("negative_b2cs", c.g.b2cs.iter().filter(|s| s.p[0] < 0).map(|s| format!("{} {}%", s.pos, js_num(s.rate))).collect()),
        ("negative_hsn_quantity", net.iter().filter(|x| x.1 < 0).map(|x| x.0.split('|').next().unwrap_or("").to_string()).collect()),
        ("composition", c.invoices.iter().filter(|i| i.composition).map(|i| i.number.clone()).collect()),
    ];
    Ok(Value::Array(
        list.into_iter()
            .map(|(code, numbers)| (code, uniq(numbers)))
            .filter(|(_, n)| !n.is_empty())
            .map(|(code, numbers)| json!({ "code": code, "numbers": numbers }))
            .collect(),
    ))
}

/// `documentSeriesKey`.
fn series_key(series_id: Option<String>, kind: &str, source: &str, number: Option<&str>) -> String {
    if let Some(s) = series_id.filter(|s| !s.is_empty()) {
        return s;
    }
    if let Some(n) = number.filter(|n| source == "external" && !n.is_empty()) {
        let stem = regex::Regex::new(r"\d+$").expect("digits").replace(n, "").to_string();
        return format!("{stem}… (outside {BRAND})");
    }
    kind.to_string()
}

/// `periodRange`: the month in IST as instants.
fn period_range(period: &str) -> R<(DateTime<Utc>, DateTime<Utc>)> {
    let y: i32 = period.get(..4).and_then(|s| s.parse().ok()).ok_or_else(|| hand_back("period"))?;
    let m: u32 = period.get(5..7).and_then(|s| s.parse().ok()).ok_or_else(|| hand_back("period"))?;
    let first = |y: i32, m: u32| chrono::NaiveDate::from_ymd_opt(y, m, 1).and_then(|d| d.and_hms_opt(0, 0, 0)).map(|d| d.and_utc() - chrono::Duration::minutes(330));
    let from = first(y, m).ok_or_else(|| hand_back("period"))?;
    let to = (if m == 12 { first(y + 1, 1) } else { first(y, m + 1) }).ok_or_else(|| hand_back("period"))?;
    Ok((from, to))
}

/// `gstReturn` with everything the Returns tab's reads take from it.
struct Loaded {
    gstin: String,
    legal_name: String,
    period: String,
    filed_at: Option<DateTime<Utc>>,
    g: Gstr1,
    invoices: Vec<Inv>,
    notes: Vec<Note>,
    warnings: Value,
}

/// `load` (gst-invoices-returns.ts): the install check, the GSTIN in scope, `gstReturn`.
async fn load(ctx: &Ctx<'_>, input: &Value) -> R<Loaded> {
    let period = input["period"].as_str().ok_or_else(|| hand_back("period"))?.to_string();
    super::kit_batch4::gst_required(ctx).await?;
    let picked: Option<Option<String>> = match input.get("gstRegistrationId") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(s)) => Some(Some(s.clone())),
        Some(_) => return Err(hand_back("gstRegistrationId")),
    };
    let gst = super::kit_batch12::gst_scope(ctx, &picked).await?;
    let sid = ctx.scope.member.store_id;
    // `documentIssuer` (allowCancelled), else the invoice settings' seller.
    let mut issuer: Option<(String, String)> = None;
    if let Some(g) = gst {
        // rust-api-ok: the registration by id, else the default
        let sel = r#"select "gst_registration"."gstin", "business"."legal_name" from "gst_registration" inner join "business" on "business"."id" = "gst_registration"."business_id""#;
        let mut row = query_opt_c(ctx, &format!(r#"{sel} where "gst_registration"."id" = $1"#), &[&g]).await?;
        if row.is_none() {
            let rows = query_c(ctx, &format!(r#"{sel} where "gst_registration"."is_default" = true"#), &[]).await?;
            if rows.len() > 1 {
                return Err(hand_back("two default GST registrations"));
            }
            row = rows.into_iter().next();
        }
        issuer = row.map(|r| (r.get(0), r.get(1)));
    }
    let (raw_gstin, legal_name) = match issuer {
        Some(x) => x,
        None => match query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "store_id" = $1"#, &[&sid]).await? {
            Some(r) => {
                let raw: Value = r.get::<_, Option<Value>>(0).filter(|v| !v.is_null()).unwrap_or(json!({}));
                let s = super::zparse::parse_or(zprog!("invoice_settings"), &raw, &json!({})).map_err(hand_back)?;
                (
                    s.pointer("/seller/gstin").and_then(Value::as_str).unwrap_or("").to_string(),
                    s.pointer("/seller/legalName").and_then(Value::as_str).unwrap_or("").to_string(),
                )
            }
            // The seller block built from the store row goes through the settings schema in TS.
            None => return Err(hand_back("no saved invoice settings: the seller comes from the store row")),
        },
    };
    let trimmed = super::input::js_trim(&raw_gstin);
    if !trimmed.is_ascii() {
        return Err(hand_back("a non-ASCII GSTIN"));
    }
    let gstin = trimmed.to_uppercase();
    if gstin.is_empty() {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Add the store’s GSTIN before preparing a return")));
    }
    let (from, to) = period_range(&period)?;
    // `gstr1Inputs`.
    let rows = query_c(
        ctx,
        r#"select "id", "order_id", "kind", "status", "number", "series_id", "seq", "source", "snapshot", "cancelled_at", "invoice_date" from "invoice" where ("invoice"."store_id" = $1 and ("invoice"."gst_registration_id" = $2 or ($2::uuid is null and "invoice"."gst_registration_id" is null)) and "invoice"."kind" in ('tax_invoice', 'credit_note', 'receipt_voucher', 'refund_voucher') and "invoice"."status" in ('issued', 'cancelled') and "invoice"."invoice_date" >= $3 and "invoice"."invoice_date" < $4) order by "invoice"."invoice_date" asc, "invoice"."seq" asc"#,
        &[&sid, &gst, &from, &to],
    )
    .await?;
    for w in rows.windows(2) {
        if w[0].get::<_, Option<DateTime<Utc>>>(10) == w[1].get::<_, Option<DateTime<Utc>>>(10) && w[0].get::<_, Option<i32>>(6) == w[1].get::<_, Option<i32>>(6) {
            return Err(hand_back("two documents at one date and number"));
        }
    }
    let filing = query_opt_c(
        ctx,
        r#"select "gstr1_filed_at" from "invoice_period" where ("invoice_period"."store_id" = $1 and ("invoice_period"."gst_registration_id" = $2 or ($2::uuid is null and "invoice_period"."gst_registration_id" is null)) and "invoice_period"."period" = $3)"#,
        &[&sid, &gst, &period],
    )
    .await?;
    let filed_at: Option<DateTime<Utc>> = filing.and_then(|r| r.get(0));
    let mut invoices: Vec<(uuid::Uuid, Inv)> = vec![];
    let mut note_rows = vec![];
    for r in &rows {
        if r.get::<_, String>(3) != "issued" {
            continue;
        }
        match r.get::<_, String>(2).as_str() {
            "tax_invoice" => invoices.push((r.get(1), gstr1_invoice(&snapshot(&r.get::<_, Value>(8))?)?)),
            "credit_note" => note_rows.push(r),
            _ => {}
        }
    }
    let order_ids: Vec<uuid::Uuid> = {
        let mut v: Vec<uuid::Uuid> = vec![];
        for n in &note_rows {
            let o: uuid::Uuid = n.get(1);
            if !v.contains(&o) {
                v.push(o);
            }
        }
        v
    };
    let originals = if order_ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "order_id", "number", "snapshot" from "invoice" where ("invoice"."store_id" = $1 and "invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued' and "invoice"."order_id" = any($2))"#,
            &[&sid, &order_ids],
        )
        .await?
    };
    let mut notes: Vec<Note> = vec![];
    let mut orphans: Vec<String> = vec![];
    for n in &note_rows {
        let s = snapshot(&n.get::<_, Value>(8))?;
        let printed = s.pointer("/original/number").and_then(Value::as_str);
        let oid: uuid::Uuid = n.get(1);
        let of: Vec<&tokio_postgres::Row> = originals.iter().filter(|o| o.get::<_, uuid::Uuid>(0) == oid).collect();
        let by_number: Vec<&&tokio_postgres::Row> = match printed {
            Some(p) => of.iter().filter(|o| o.get::<_, Option<String>>(1).as_deref() == Some(p)).collect(),
            None => vec![],
        };
        let orig = match (by_number.len(), of.len()) {
            (1, _) => Some(*by_number[0]),
            (0, 0) => None,
            (0, 1) => Some(of[0]),
            _ => return Err(hand_back("a credit note whose invoice TS picks by row order")),
        };
        match orig {
            Some(o) => {
                let inv = gstr1_invoice(&snapshot(&o.get::<_, Value>(2))?)?;
                notes.push(Note {
                    number: s["number"].as_str().unwrap_or("").to_string(),
                    issued_at: s["issuedAt"].as_str().unwrap_or("").to_string(),
                    total: s.pointer("/totals/totalPaise").and_then(Value::as_i64).ok_or_else(|| hand_back("snapshot total"))?,
                    invoice: inv,
                    tax: taxes(&s["taxSummary"])?,
                    lines: lines(&s["lines"])?,
                });
            }
            None => orphans.push(n.get::<_, Option<String>>(4).unwrap_or_default()),
        }
    }
    let docs: Vec<Doc> = rows
        .iter()
        .filter_map(|r| {
            let number: Option<String> = r.get(4);
            let seq: Option<i32> = r.get(6);
            let kind = DOC_KINDS.iter().find(|k| k.0 == r.get::<_, String>(2))?.0;
            match (number.filter(|n| !n.is_empty()), seq) {
                (Some(n), Some(seq)) => Some(Doc {
                    kind,
                    series: series_key(r.get(5), kind, &r.get::<_, String>(7), Some(&n)),
                    number: n,
                    seq,
                    cancelled: r.get::<_, String>(3) == "cancelled",
                }),
                _ => None,
            }
        })
        .collect();
    let invs: Vec<Inv> = invoices.iter().map(|x| x.1.clone()).collect();
    let g = build_gstr1(&gstin, &invs, &notes, &docs);
    // Orders that named a business but gave no GSTIN.
    let unregistered: Vec<&(uuid::Uuid, Inv)> = invoices.iter().filter(|x| !x.1.buyer_gstin.as_deref().is_some_and(|g| !g.is_empty())).collect();
    let mut ids: Vec<uuid::Uuid> = vec![];
    for u in &unregistered {
        if !ids.contains(&u.0) {
            ids.push(u.0);
        }
    }
    let mut business: HashSet<uuid::Uuid> = HashSet::new();
    if !ids.is_empty() {
        for r in query_c(ctx, r#"select "id", "buyer_business_name" from "order" where ("order"."store_id" = $1 and "order"."id" = any($2))"#, &[&sid, &ids]).await? {
            let b: Option<String> = r.get(1);
            if b.as_deref().is_some_and(|b| !super::input::js_trim(b).is_empty()) {
                business.insert(r.get(0));
            }
        }
    }
    let cancelled: Vec<(String, bool)> = rows
        .iter()
        .filter(|r| r.get::<_, String>(3) == "cancelled")
        .filter_map(|r| {
            let n: Option<String> = r.get(4);
            let at: Option<DateTime<Utc>> = r.get(9);
            n.filter(|n| !n.is_empty()).map(|n| {
                let after = matches!((filed_at, at), (Some(f), Some(c)) if c.timestamp_millis() > f.timestamp_millis());
                (n, after)
            })
        })
        .collect();
    let warnings = checks(Checks {
        invoices: &invs,
        notes: &notes,
        g: &g,
        business: unregistered.iter().filter(|u| business.contains(&u.0)).map(|u| u.1.number.clone()).collect(),
        cancelled,
        orphans,
    })?;
    Ok(Loaded { gstin, legal_name, period, filed_at, g, invoices: invs, notes, warnings })
}

/// `gstInvoices.returns.summary`.
pub async fn gst_returns_summary(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gst_returns_summary"), &i)?;
    let r = load(ctx, &input).await?;
    let r3b = gstr3b(&r.g, &r.gstin, &r.period);
    Ok(V::obj()
        .set("gstin", r.gstin)
        .set("legalName", r.legal_name)
        .set("period", r.period)
        // A Date on the wire.
        .set("filedAt", r.filed_at.map(V::Date).unwrap_or(V::Null))
        .set("totals", V::J(totals(&r.g)))
        .set("documents", V::J(r.g.doc_det.clone()))
        .set("gstr3b", V::J(r3b))
        .set("warnings", V::J(r.warnings))
        .build())
}

/// `fileBase`: `GSTR1_27AAAAA0000A1Z5_092026`.
fn file_base(kind: &str, gstin: &str, period: &str) -> String {
    format!("{kind}_{gstin}_{}{}", &period[5..7], &period[..4])
}

/// `gstInvoices.returns.gstr1Json`: the portal's GSTR-1 upload file.
pub async fn gst_returns_gstr1_json(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gst_returns_summary"), &i)?;
    let r = load(ctx, &input).await?;
    let text = gstr1_json(&r)?;
    Ok(V::file(format!("{}.json", file_base("GSTR1", &r.gstin, &r.period)), "application/json", text.into_bytes()))
}

/// `gstInvoices.returns.gstr1Csv`: the GSTR-1 totals per table.
pub async fn gst_returns_gstr1_csv(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gst_returns_summary"), &i)?;
    let r = load(ctx, &input).await?;
    let fp = format!("{}{}", &r.period[5..7], &r.period[..4]);
    let mut rows: Vec<Vec<String>> = vec![
        vec!["GSTR-1".into(), r.gstin.clone(), fp],
        ["Table", "Documents or rows", "Taxable value", "Integrated tax", "Central tax", "State/UT tax", "Cess"].iter().map(|x| x.to_string()).collect(),
    ];
    for t in totals(&r.g).as_array().into_iter().flatten() {
        let p = |k: &str| amount(t[k].as_i64().unwrap_or(0));
        rows.push(vec![
            t["table"].as_str().unwrap_or("").to_string(),
            t["documents"].to_string(),
            p("taxablePaise"),
            p("igstPaise"),
            p("cgstPaise"),
            p("sgstPaise"),
            p("cessPaise"),
        ]);
    }
    for d in r.g.doc_det.as_array().into_iter().flatten() {
        for x in d["docs"].as_array().into_iter().flatten() {
            rows.push(vec![
                format!("docs {}", d["doc_num"]),
                x["totnum"].to_string(),
                format!("{} to {}", x["from"].as_str().unwrap_or(""), x["to"].as_str().unwrap_or("")),
                format!("cancelled {}", x["cancel"]),
                format!("net {}", x["net_issue"]),
            ]);
        }
    }
    Ok(V::file(format!("{}.csv", file_base("GSTR1_summary", &r.gstin, &r.period)), "text/csv", csv(&rows).into_bytes()))
}

/// `gstInvoices.returns.gstr3b`: 3.1 and 3.2 as a CSV or the one-page PDF.
pub async fn gst_returns_gstr3b(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gst_returns_gstr3b"), &i)?;
    let r = load(ctx, &input).await?;
    let b = gstr3b(&r.g, &r.gstin, &r.period);
    if input["format"] != "csv" {
        // The one-page PDF (gstr3b-pdf.tsx), drawn by pdf_draw.rs; what it cannot draw goes to TS.
        let bytes = super::pdf_docs::gstr3b(&b, &r.gstin, &r.legal_name, &r.period, konst_state_name).map_err(|e| hand_back(format!("GSTR-3B PDF: {e}")))?;
        return Ok(V::file(format!("{}.pdf", file_base("GSTR3B", &r.gstin, &r.period)), "application/pdf", bytes));
    }
    let line = |label: &str, row: &Value| -> Vec<String> {
        let p = |k: &str| amount(row[k].as_i64().unwrap_or(0));
        vec![label.to_string(), p("taxablePaise"), p("igstPaise"), p("cgstPaise"), p("sgstPaise"), p("cessPaise")]
    };
    let mut rows: Vec<Vec<String>> = vec![
        vec!["GSTR-3B".into(), r.gstin.clone(), r.period.clone()],
        vec![],
        ["3.1 Nature of supplies", "Total taxable value", "Integrated tax", "Central tax", "State/UT tax", "Cess"].iter().map(|x| x.to_string()).collect(),
        line("(a) Outward taxable supplies (other than zero rated, nil rated and exempted)", &b["outwardTaxable"]),
        line("(b) Outward taxable supplies (zero rated)", &b["zeroRated"]),
        line("(c) Other outward supplies (nil rated, exempted)", &b["nilExempt"]),
        vec![],
        ["3.2 Supplies made to unregistered persons", "Place of supply", "Total taxable value", "Integrated tax"].iter().map(|x| x.to_string()).collect(),
    ];
    for p in b["unregisteredInterState"].as_array().into_iter().flatten() {
        let pos = p["pos"].as_str().unwrap_or("");
        rows.push(vec![String::new(), format!("{pos}-{}", konst_state_name(pos)), amount(p["taxablePaise"].as_i64().unwrap_or(0)), amount(p["igstPaise"].as_i64().unwrap_or(0))]);
    }
    Ok(V::file(format!("{}.csv", file_base("GSTR3B", &r.gstin, &r.period)), "text/csv", csv(&rows).into_bytes()))
}

/// `(p / 100).toFixed(2)` for whole paise.
fn amount(p: i64) -> String {
    let sign = if p < 0 { "-" } else { "" };
    format!("{sign}{}.{:02}", p.unsigned_abs() / 100, p.unsigned_abs() % 100)
}

/// `csv` (gstr3b.ts): a cell starting like a formula gets a `'` unless it is a plain number;
/// cells with `"`, `,` or a newline are quoted. Rows end in `\n`.
fn csv(rows: &[Vec<String>]) -> String {
    let formula = regex::Regex::new(r"^[=+\-@\t\r]").expect("formula");
    let number = regex::Regex::new(r"^-?\d+(\.\d+)?$").expect("number");
    rows.iter()
        .map(|r| {
            r.iter()
                .map(|v| {
                    let mut s = v.clone();
                    if formula.is_match(&s) && !number.is_match(&s) {
                        s = format!("'{s}");
                    }
                    if s.contains(['"', ',', '\n']) {
                        format!("\"{}\"", s.replace('"', "\"\""))
                    } else {
                        s
                    }
                })
                .collect::<Vec<_>>()
                .join(",")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// `rupees`: paise to the JSON's rupee number, printed as `JSON.stringify` prints it.
fn rs(p: i64) -> Value {
    if p % 100 == 0 {
        json!(p / 100)
    } else {
        serde_json::Number::from_f64(p as f64 / 100.0).map(Value::Number).unwrap_or(Value::Null)
    }
}

/// A rate as `JSON.stringify` prints the number.
fn num(f: f64) -> Value {
    if f.is_finite() && f.fract() == 0.0 && f.abs() < 9.0e15 {
        json!(f as i64)
    } else {
        serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null)
    }
}

/// `new Date(text)` for the ISO forms the snapshots hold; anything else hands back.
fn js_date(text: &str) -> R<DateTime<Utc>> {
    let iso = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$").expect("iso");
    let day = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}$").expect("day");
    if iso.is_match(text) {
        return DateTime::parse_from_rfc3339(text).map(|d| d.with_timezone(&Utc)).map_err(|_| hand_back("a date JS reads differently"));
    }
    if day.is_match(text) {
        return chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d")
            .ok()
            .and_then(|d| d.and_hms_opt(0, 0, 0))
            .map(|d| d.and_utc())
            .ok_or_else(|| hand_back("a date JS reads differently"));
    }
    Err(hand_back("a date text only JS's Date parser reads"))
}

/// `jsonDate`: `05-09-2026` in IST.
fn json_date(text: &str) -> R<String> {
    let at = js_date(text)? + chrono::Duration::minutes(330);
    Ok(at.format("%d-%m-%Y").to_string())
}

/// `Number(shippingBillNumber)` when it is a whole number; None when JS gets NaN.
fn sb_number(raw: &str) -> R<Option<i64>> {
    if regex::Regex::new(r"^[0-9]{1,15}$").expect("digits").is_match(raw) {
        return Ok(raw.parse().ok());
    }
    let numeric_char = |c: char| c.is_ascii_hexdigit() || "xXoObBIntiy.+-".contains(c) || c.is_whitespace();
    if raw.chars().any(|c| !numeric_char(c)) {
        return Ok(None);
    }
    Err(hand_back("a shipping bill number only JS's Number() reads"))
}

fn split_items(rows: &[Tax], split: bool) -> Vec<Value> {
    rows.iter()
        .filter(|r| r.rate > 0.0)
        .enumerate()
        .map(|(i, r)| {
            let det = if split {
                json!({ "rt": num(r.rate), "txval": rs(r.taxable), "iamt": rs(r.igst), "camt": rs(r.cgst), "samt": rs(r.sgst), "csamt": 0 })
            } else {
                json!({ "rt": num(r.rate), "txval": rs(r.taxable), "iamt": rs(r.igst), "csamt": 0 })
            };
            json!({ "num": i + 1, "itm_det": det })
        })
        .collect()
}

/// `[...groupBy(rows, key)]` in first-seen order.
fn grouped(rows: Vec<(String, Value)>, key: &str, list: &str) -> Value {
    let mut out: Vec<(String, Vec<Value>)> = vec![];
    for (k, v) in rows {
        match out.iter_mut().find(|x| x.0 == k) {
            Some(x) => x.1.push(v),
            None => out.push((k, vec![v])),
        }
    }
    Value::Array(
        out.into_iter()
            .map(|(k, l)| {
                let mut m = serde_json::Map::new();
                m.insert(key.to_string(), Value::String(k));
                m.insert(list.to_string(), Value::Array(l));
                Value::Object(m)
            })
            .collect(),
    )
}

/// Table 12 rows as the JSON writes them.
fn hsn_json(list: &[(&Line, i64)]) -> R<Value> {
    let rows = hsn_rows(list);
    let mut out = vec![];
    for (i, r) in rows.iter().enumerate() {
        // `desc`: the first goods line's description, its first 30 UTF-16 units.
        let desc = list.iter().find(|(l, _)| l.hsn == r.hsn && l.rate == r.rate && !l.charge && !l.description.is_empty()).map(|(l, _)| l.description.as_str()).unwrap_or("");
        let units: Vec<u16> = desc.encode_utf16().take(30).collect();
        if units.last().is_some_and(|u| (0xD800..0xDC00).contains(u)) {
            return Err(hand_back("a description cut inside a surrogate pair"));
        }
        let desc = String::from_utf16(&units).map_err(|_| hand_back("description"))?;
        let service = r.hsn.starts_with("99");
        out.push(json!({
            "hsn_sc": r.hsn,
            "num": i + 1,
            "desc": desc,
            "uqc": if service { "NA" } else { "NOS" },
            "qty": if service { 0 } else { r.qty.max(0) },
            "rt": num(r.rate),
            "txval": rs(r.taxable),
            "iamt": rs(r.igst),
            "camt": rs(r.cgst),
            "samt": rs(r.sgst),
            "csamt": 0,
        }));
    }
    Ok(Value::Array(out))
}

/// `buildGstr1Json` + `JSON.stringify`: the file's exact text.
fn gstr1_json(r: &Loaded) -> R<String> {
    let own: String = r.gstin.chars().take(2).collect();
    let pos_of = |inv: &Inv| inv.pos.clone().unwrap_or_else(|| own.clone());
    let (mut b2b, mut b2cl, mut exp, mut cdnr, mut cdnur) = (vec![], vec![], vec![], vec![], vec![]);
    let mut hsn_b2b: Vec<(&Line, i64)> = vec![];
    let mut hsn_b2c: Vec<(&Line, i64)> = vec![];
    for inv in &r.invoices {
        let b = bucket(inv);
        let target = if b == Bucket::B2b { &mut hsn_b2b } else { &mut hsn_b2c };
        target.extend(inv.lines.iter().map(|l| (l, 1)));
        if let Some(wpay) = inv.export {
            let mut head = serde_json::Map::new();
            head.insert("inum".into(), json!(inv.number));
            head.insert("idt".into(), json!(json_date(&inv.issued_at)?));
            head.insert("val".into(), rs(inv.total));
            if let Some(pc) = inv.port_code.as_deref().filter(|p| !p.is_empty()) {
                head.insert("sbpcode".into(), json!(pc));
            }
            if let Some(n) = inv.sb_number.as_deref().filter(|p| !p.is_empty()) {
                if let Some(n) = sb_number(n)? {
                    head.insert("sbnum".into(), json!(n));
                }
            }
            if let Some(d) = inv.sb_date.as_deref().filter(|p| !p.is_empty()) {
                head.insert("sbdt".into(), json!(json_date(d)?));
            }
            head.insert(
                "itms".into(),
                Value::Array(inv.tax.iter().map(|t| json!({ "txval": rs(t.taxable), "rt": num(t.rate), "iamt": if wpay { rs(t.igst) } else { json!(0) }, "csamt": 0 })).collect()),
            );
            exp.push((if wpay { "WPAY" } else { "WOPAY" }.to_string(), Value::Object(head)));
            continue;
        }
        if b == Bucket::B2cs {
            continue;
        }
        let itms = split_items(&inv.tax, b == Bucket::B2b);
        if itms.is_empty() {
            continue;
        }
        let (inum, idt, val) = (json!(inv.number), json!(json_date(&inv.issued_at)?), rs(inv.total));
        if b == Bucket::B2b {
            let ctin = inv.buyer_gstin.clone().unwrap_or_default();
            if !ctin.is_ascii() {
                return Err(hand_back("a non-ASCII buyer GSTIN"));
            }
            b2b.push((ctin.to_uppercase(), json!({ "inum": inum, "idt": idt, "val": val, "pos": pos_of(inv), "rchrg": "N", "inv_typ": "R", "itms": itms })));
        } else {
            b2cl.push((pos_of(inv), json!({ "inum": inum, "idt": idt, "val": val, "itms": itms })));
        }
    }
    for cn in &r.notes {
        let orig = &cn.invoice;
        let b = bucket(orig);
        let target = if b == Bucket::B2b { &mut hsn_b2b } else { &mut hsn_b2c };
        target.extend(cn.lines.iter().map(|l| (l, -1)));
        if b == Bucket::B2cs {
            continue;
        }
        let (nt_num, nt_dt, val) = (json!(cn.number), json!(json_date(&cn.issued_at)?), rs(cn.total));
        if b == Bucket::B2b {
            let itms = split_items(&cn.tax, true);
            if itms.is_empty() {
                continue;
            }
            let ctin = orig.buyer_gstin.clone().unwrap_or_default();
            if !ctin.is_ascii() {
                return Err(hand_back("a non-ASCII buyer GSTIN"));
            }
            cdnr.push((ctin.to_uppercase(), json!({ "ntty": "C", "nt_num": nt_num, "nt_dt": nt_dt, "val": val, "pos": pos_of(orig), "rchrg": "N", "inv_typ": "R", "itms": itms })));
        } else if let Some(wpay) = orig.export {
            let itms: Vec<Value> = cn
                .tax
                .iter()
                .enumerate()
                .map(|(i, t)| json!({ "num": i + 1, "itm_det": { "rt": num(t.rate), "txval": rs(t.taxable), "iamt": if wpay { rs(t.igst) } else { json!(0) }, "csamt": 0 } }))
                .collect();
            cdnur.push(json!({ "typ": if wpay { "EXPWP" } else { "EXPWOP" }, "ntty": "C", "nt_num": nt_num, "nt_dt": nt_dt, "val": val, "itms": itms }));
        } else {
            let itms = split_items(&cn.tax, false);
            if itms.is_empty() {
                continue;
            }
            cdnur.push(json!({ "typ": "B2CL", "ntty": "C", "nt_num": nt_num, "nt_dt": nt_dt, "val": val, "pos": pos_of(orig), "itms": itms }));
        }
    }
    let mut out = serde_json::Map::new();
    out.insert("gstin".into(), json!(r.gstin));
    out.insert("fp".into(), json!(format!("{}{}", &r.period[5..7], &r.period[..4])));
    out.insert("version".into(), json!("GST3.2.1"));
    out.insert("hash".into(), json!("hash"));
    if !b2b.is_empty() {
        out.insert("b2b".into(), grouped(b2b, "ctin", "inv"));
    }
    if !b2cl.is_empty() {
        out.insert("b2cl".into(), grouped(b2cl, "pos", "inv"));
    }
    if !r.g.b2cs.is_empty() {
        let rows: Vec<Value> = r
            .g
            .b2cs
            .iter()
            .map(|s| json!({ "sply_ty": if s.inter { "INTER" } else { "INTRA" }, "pos": s.pos, "typ": "OE", "rt": num(s.rate), "txval": rs(s.p[0]), "iamt": rs(s.p[1]), "camt": rs(s.p[2]), "samt": rs(s.p[3]), "csamt": 0 }))
            .collect();
        out.insert("b2cs".into(), Value::Array(rows));
    }
    if !exp.is_empty() {
        out.insert("exp".into(), grouped(exp, "exp_typ", "inv"));
    }
    if !cdnr.is_empty() {
        out.insert("cdnr".into(), grouped(cdnr, "ctin", "nt"));
    }
    if !cdnur.is_empty() {
        out.insert("cdnur".into(), Value::Array(cdnur));
    }
    let nil: Vec<Value> = ["INTRB2B", "INTRAB2B", "INTRB2C", "INTRAB2C"]
        .iter()
        .zip(r.g.nil.iter())
        .filter(|(_, p)| **p != 0)
        .map(|(k, p)| json!({ "sply_ty": k, "nil_amt": rs(*p), "expt_amt": 0, "ngsup_amt": 0 }))
        .collect();
    if !nil.is_empty() {
        out.insert("nil".into(), json!({ "inv": nil }));
    }
    out.insert("hsn".into(), json!({ "hsn_b2b": hsn_json(&hsn_b2b)?, "hsn_b2c": hsn_json(&hsn_b2c)? }));
    out.insert("doc_issue".into(), json!({ "doc_det": r.g.doc_det }));
    Ok(Value::Object(out).to_string())
}
