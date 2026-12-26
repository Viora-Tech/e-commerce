//! Files round 5 (unswept): `shipments.manifestSheet` (routers/shipments-print.ts,
//! services/manifest-sheet.service.ts `printManifestSheet`, core manifest-sheet.ts rules and
//! manifest-pdf.ts `renderManifestSheet`).
//!
//! The TS draws with pdf-lib's standard Helvetica / Helvetica-Bold (WinAnsi, kerned widths) and
//! pages by hand, so all of it ports: the page breaks are copied exactly, and text other than
//! Latin-1 prints as `?` in TS too (`printable`), so nothing needs a fallback font. The widths
//! and kerning pairs at the end of this file are generated from pdf-lib 1.17.1's own
//! `widthOfTextAtSize` (every Latin-1 character and pair), so `fit` cuts where TS cuts.
//!
//! Order as TS: input (a Zod refusal goes back to TS, which counts the heavy budget first), the
//! heavy 'export' budget, the rows, NOT_FOUND, the manifests on file, one insert per courier
//! pickup without a matching manifest (in group order), the store name, the PDF, the activity
//! row (a write in the action catalogue: not in READ_PATHS, no read verb).
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{Duration, Utc};
use uuid::Uuid;

/// `MANIFEST_SHEET_MAX`.
const MANIFEST_SHEET_MAX: usize = 500;

const PAGE: (f64, f64) = (595.28, 841.89);
const MARGIN: f64 = 36.0;
const BODY: f64 = 8.5;
const ROW: f64 = 16.0;
const FOOTER_SPACE: f64 = 150.0;
/// (title, width, right-aligned)
const COLUMNS: [(&str, f64, bool); 7] =
    [("#", 22.0, false), ("AWB", 104.0, false), ("Order", 50.0, false), ("Ship to", 112.0, false), ("City / PIN", 112.0, false), ("Weight", 45.0, true), ("COD / Prepaid", 78.0, true)];
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/// en-IN `month: 'short'` (Intl spells September "Sept").
const MONTHS_EN_IN: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

struct Line {
    waybill: String,
    order_number: Option<i32>,
    ship_to: Option<String>,
    city: Option<String>,
    pincode: Option<String>,
    weight: Option<i32>,
    cod: bool,
    cod_paise: i64,
}

struct Section {
    manifest_id: String,
    courier: String,
    pickup_date: Option<String>,
    pickup_place: Option<String>,
    lines: Vec<Line>,
}

// ---- text: pdf-lib standard fonts -------------------------------------------------------------

/// Index into the width tables: 32..=126 then 160..=255.
fn glyph(c: char) -> Option<usize> {
    let n = c as u32;
    match n {
        32..=126 => Some((n - 32) as usize),
        160..=255 => Some((n - 160 + 95) as usize),
        _ => None,
    }
}

/// `font.widthOfTextAtSize(text, size)`: glyph widths plus the AFM kerning of each pair.
fn width(text: &str, bold: bool, size: f64) -> f64 {
    let (w, k): (&[u16], &[(u8, u8, i16)]) = if bold { (&HELV_BOLD_W[..], &HELV_BOLD_K[..]) } else { (&HELV_W[..], &HELV_K[..]) };
    let cs: Vec<char> = text.chars().collect();
    let mut total = 0.0;
    for (i, c) in cs.iter().enumerate() {
        // Only Latin-1 reaches here (`printable` ran first, or the text is fixed ASCII).
        let Some(g) = glyph(*c) else { continue };
        total += w[g] as f64;
        if let Some(n) = cs.get(i + 1) {
            if glyph(*n).is_some() {
                if let Ok(at) = k.binary_search_by_key(&(*c as u32 as u8, *n as u32 as u8), |(a, b, _)| (*a, *b)) {
                    total += k[at].2 as f64;
                }
            }
        }
    }
    total * size / 1000.0
}

/// `printable`: curly quotes and dashes to ASCII, then each run of anything outside
/// U+0020..U+007E / U+00A0..U+00FF becomes one `?`.
fn printable(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_run = false;
    for c in text.chars() {
        let c = match c {
            '\u{2018}' | '\u{2019}' => '\'',
            '\u{201c}' | '\u{201d}' => '"',
            '\u{2013}' | '\u{2014}' => '-',
            c => c,
        };
        if glyph(c).is_some() {
            out.push(c);
            in_run = false;
        } else if !in_run {
            out.push('?');
            in_run = true;
        }
    }
    out
}

/// `fit`: cut to the width with `...` when it had to be cut.
fn fit(raw: &str, bold: bool, size: f64, w: f64) -> String {
    let mut text: Vec<char> = printable(raw).chars().collect();
    let s: String = text.iter().collect();
    if width(&s, bold, size) <= w {
        return s;
    }
    while text.len() > 1 && width(&format!("{}...", text.iter().collect::<String>()), bold, size) > w {
        text.pop();
    }
    format!("{}...", text.iter().collect::<String>())
}

/// `manifestDate`: `2026-11-18` → `18 Nov 2026`, `-` otherwise.
fn manifest_date(day: Option<&str>) -> String {
    let Some(d) = day else { return "-".into() };
    let b = d.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' || ![0, 1, 2, 3, 5, 6, 8, 9].iter().all(|i| b[*i].is_ascii_digit()) {
        return "-".into();
    }
    let m: usize = d[5..7].parse().unwrap_or(0);
    let day_n: u32 = d[8..10].parse().unwrap_or(0);
    let month = if (1..=12).contains(&m) { MONTHS[m - 1].to_string() } else { d[5..7].to_string() };
    format!("{day_n} {month} {}", &d[0..4])
}

/// `manifestMoney`: `Rs. 1,299` or `Rs. 1,299.50` (en-IN grouping).
fn manifest_money(paise: i64) -> String {
    let a = paise.unsigned_abs();
    let whole = super::askai_kit::group_en_in(&(a / 100).to_string());
    let sign = if paise < 0 { "-" } else { "" };
    if a % 100 == 0 {
        format!("Rs. {sign}{whole}")
    } else {
        format!("Rs. {sign}{whole}.{:02}", a % 100)
    }
}

/// `manifestWeight`: `(grams / 1000).toFixed(2) + ' kg'`, `-` when unknown or not positive.
fn manifest_weight(grams: Option<i64>) -> String {
    match grams {
        Some(g) if g > 0 => {
            // toFixed rounds an exact tie up; Rust's formatter rounds it to even. grams/1000 is an
            // exact double only when grams is a multiple of 125, and a tie at two places only
            // then when it ends in 5 (125 g → "0.13").
            if g % 125 == 0 && g % 10 == 5 {
                let h = (g + 5) / 10;
                format!("{}.{:02} kg", h / 100, h % 100)
            } else {
                format!("{:.2} kg", g as f64 / 1000.0)
            }
        }
        _ => "-".into(),
    }
}

/// `manifestCells`.
fn manifest_cells(l: &Line, index: usize) -> [String; 7] {
    let place = [l.city.as_deref(), l.pincode.as_deref()].into_iter().flatten().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
    let name = l.ship_to.as_deref().map(super::input::js_trim).filter(|s| !s.is_empty()).unwrap_or("-").to_string();
    [
        (index + 1).to_string(),
        l.waybill.clone(),
        l.order_number.map(|n| format!("#{n}")).unwrap_or_else(|| "-".into()),
        name,
        if place.is_empty() { "-".into() } else { place },
        manifest_weight(l.weight.map(i64::from)),
        if l.cod { format!("COD {}", manifest_money(l.cod_paise)) } else { "Prepaid".into() },
    ]
}

/// "18 Nov 2026, 3:05 pm": `formatInZone(now, { day, month: 'short', year, hour, minute: '2-digit' })`
/// in en-IN, India time (the default zone, not the store's).
fn printed_at() -> String {
    use chrono::{Datelike, Timelike};
    let t = (Utc::now() + Duration::minutes(330)).naive_utc();
    let h = t.hour() % 12;
    let h = if h == 0 { 12 } else { h };
    format!("{} {} {}, {}:{:02} {}", t.day(), MONTHS_EN_IN[t.month0() as usize], t.year(), h, t.minute(), if t.hour() < 12 { "am" } else { "pm" })
}

// ---- the PDF ----------------------------------------------------------------------------------

fn num(v: f64) -> String {
    if v.fract() == 0.0 {
        return format!("{}", v as i64);
    }
    let s = format!("{v:.4}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

const INK: (f64, f64, f64) = (0.1, 0.1, 0.1);
const MUTED: (f64, f64, f64) = (0.4, 0.4, 0.4);
const RULE: (f64, f64, f64) = (0.75, 0.75, 0.75);

#[derive(Default)]
struct Page {
    ops: String,
}

impl Page {
    /// pdf-lib `drawText` (one text object per call, WinAnsi codes as hex).
    fn text(&mut self, text: &str, x: f64, y: f64, size: f64, bold: bool, c: (f64, f64, f64)) {
        let hex: String = text.chars().filter_map(|ch| glyph(ch).map(|_| format!("{:02X}", ch as u32))).collect();
        let f = if bold { "F2" } else { "F1" };
        self.ops.push_str(&format!("q\nBT\n{} {} {} rg\n/{f} {} Tf\n1 0 0 1 {} {} Tm\n<{hex}> Tj\nET\nQ\n", num(c.0), num(c.1), num(c.2), num(size), num(x), num(y)));
    }
    /// pdf-lib `drawLine`.
    fn line(&mut self, x1: f64, y1: f64, x2: f64, y2: f64, thickness: f64, c: (f64, f64, f64)) {
        self.ops.push_str(&format!("q\n{} {} {} RG\n{} w\n{} {} m\n{} {} l\nS\nQ\n", num(c.0), num(c.1), num(c.2), num(thickness), num(x1), num(y1), num(x2), num(y2)));
    }
}

/// `write(page, text, x, y, size = BODY, f = font)`: ink, `printable`.
fn write(p: &mut Page, text: &str, x: f64, y: f64, size: f64, bold: bool) {
    p.text(&printable(text), x, y, size, bold, INK);
}

fn rule(p: &mut Page, y: f64) {
    p.line(MARGIN, y, PAGE.0 - MARGIN, y, 0.5, RULE);
}

/// `startPage`: the header, the facts, the Printed line and the column titles; the next y.
fn start_page(pages: &mut Vec<Page>, s: &Section, store_name: &str, printed: &str, continued: bool) -> f64 {
    let mut p = Page::default();
    let mut y = PAGE.1 - MARGIN - 14.0;
    write(&mut p, if continued { "Pickup manifest (continued)" } else { "Pickup manifest" }, MARGIN, y, 16.0, true);
    let head: String = s.manifest_id.chars().take(8).collect::<String>().to_uppercase();
    let reference = format!("Ref {head}");
    write(&mut p, &reference, PAGE.0 - MARGIN - width(&reference, false, BODY), y + 4.0, BODY, false);
    y -= 22.0;
    let place = s.pickup_place.clone().unwrap_or_else(|| "-".into());
    let store = if store_name.is_empty() { "-".to_string() } else { store_name.to_string() };
    let facts = [("Courier", s.courier.clone()), ("Pickup date", manifest_date(s.pickup_date.as_deref())), ("Pickup place", place), ("Store", store)];
    for (label, value) in facts {
        write(&mut p, &format!("{label}:"), MARGIN, y, 10.0, true);
        write(&mut p, &fit(&value, false, 10.0, PAGE.0 - 2.0 * MARGIN - 80.0), MARGIN + 80.0, y, 10.0, false);
        y -= 14.0;
    }
    p.text(&printable(&format!("Printed {printed}")), MARGIN, y, BODY, false, MUTED);
    y -= 18.0;
    let mut x = MARGIN;
    for (title, w, right) in COLUMNS {
        let tw = width(title, true, BODY);
        write(&mut p, title, if right { x + w - tw - 4.0 } else { x }, y, BODY, true);
        x += w;
    }
    rule(&mut p, y - 5.0);
    pages.push(p);
    y - ROW
}

/// `renderManifestSheet`.
fn manifest_pdf(sections: &[Section], store_name: &str, printed: &str) -> Result<Vec<u8>, String> {
    let mut pages: Vec<Page> = Vec::new();
    for s in sections {
        let mut y = start_page(&mut pages, s, store_name, printed, false);
        for (i, parcel) in s.lines.iter().enumerate() {
            if y < MARGIN + 30.0 {
                y = start_page(&mut pages, s, store_name, printed, true);
            }
            let p = pages.last_mut().ok_or("no page")?;
            let mut x = MARGIN;
            for (c, cell) in manifest_cells(parcel, i).iter().enumerate() {
                let (_, w, right) = COLUMNS[c];
                let text = fit(cell, false, BODY, w - 6.0);
                let tw = width(&text, false, BODY);
                write(p, &text, if right { x + w - tw - 4.0 } else { x }, y, BODY, false);
                x += w;
            }
            rule(p, y - 5.0);
            y -= ROW;
        }
        if y < MARGIN + FOOTER_SPACE {
            y = start_page(&mut pages, s, store_name, printed, true);
        }
        let p = pages.last_mut().ok_or("no page")?;
        // `manifestTotals`.
        let parcels = s.lines.len();
        let cod_parcels = s.lines.iter().filter(|l| l.cod).count();
        let cod_paise: i64 = s.lines.iter().filter(|l| l.cod).map(|l| l.cod_paise).sum();
        let weight: i64 = s.lines.iter().map(|l| l.weight.unwrap_or(0) as i64).sum();
        y -= 8.0;
        write(p, &format!("Total parcels: {parcels}"), MARGIN, y, 11.0, true);
        let cod = format!("COD: {cod_parcels} ({})", manifest_money(cod_paise));
        let rest = format!("Prepaid: {}   Weight: {}", parcels - cod_parcels, manifest_weight(Some(weight)));
        write(p, &format!("{cod}   {rest}"), MARGIN + 130.0, y, 10.0, false);
        y -= 40.0;
        let half = (PAGE.0 - 2.0 * MARGIN) / 2.0;
        for (x, title) in [(MARGIN, "Handed over by (store)"), (MARGIN + half, "Received by (courier pickup executive)")] {
            write(p, title, x, y, 10.0, true);
            for (k, label) in ["Name", "Signature", "Date and time"].iter().enumerate() {
                let at = y - 24.0 - k as f64 * 22.0;
                write(p, &format!("{label}:"), x, at, 9.0, false);
                p.line(x + 70.0, at - 2.0, x + half - 20.0, at - 2.0, 0.5, INK);
            }
        }
    }
    let n = pages.len();
    for (i, p) in pages.iter_mut().enumerate() {
        let text = format!("Page {} of {n}", i + 1);
        p.text(&text, PAGE.0 - MARGIN - width(&text, false, 7.5), MARGIN / 2.0, 7.5, false, MUTED);
    }
    assemble(pages)
}

fn assemble(pages: Vec<Page>) -> Result<Vec<u8>, String> {
    use lopdf::{Dictionary, Document, Object, Stream, StringFormat};
    let mut doc = Document::with_version("1.7");
    let pages_id = doc.new_object_id();
    let font = |base: &str| {
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Font".to_vec()));
        d.set("Subtype", Object::Name(b"Type1".to_vec()));
        d.set("BaseFont", Object::Name(base.as_bytes().to_vec()));
        d.set("Encoding", Object::Name(b"WinAnsiEncoding".to_vec()));
        d
    };
    let f1 = doc.add_object(font("Helvetica"));
    let f2 = doc.add_object(font("Helvetica-Bold"));
    let mut fonts = Dictionary::new();
    fonts.set("F1", Object::Reference(f1));
    fonts.set("F2", Object::Reference(f2));
    let mut res = Dictionary::new();
    res.set("Font", Object::Dictionary(fonts));
    let res_id = doc.add_object(res);
    let mut kids = Vec::new();
    for p in pages {
        let content = doc.add_object(Stream::new(Dictionary::new(), p.ops.into_bytes()));
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Page".to_vec()));
        d.set("Parent", Object::Reference(pages_id));
        d.set("MediaBox", Object::Array(vec![Object::Integer(0), Object::Integer(0), Object::Real(PAGE.0), Object::Real(PAGE.1)]));
        d.set("Contents", Object::Reference(content));
        d.set("Resources", Object::Reference(res_id));
        kids.push(Object::Reference(doc.add_object(d)));
    }
    let mut tree = Dictionary::new();
    tree.set("Type", Object::Name(b"Pages".to_vec()));
    tree.set("Count", Object::Integer(kids.len() as i64));
    tree.set("Kids", Object::Array(kids));
    doc.objects.insert(pages_id, Object::Dictionary(tree));
    let mut cat = Dictionary::new();
    cat.set("Type", Object::Name(b"Catalog".to_vec()));
    cat.set("Pages", Object::Reference(pages_id));
    let cat_id = doc.add_object(cat);
    doc.trailer.set("Root", Object::Reference(cat_id));
    // doc.setTitle('Pickup manifest').
    let mut info = Dictionary::new();
    info.set("Title", Object::String(b"Pickup manifest".to_vec(), StringFormat::Literal));
    let info_id = doc.add_object(info);
    doc.trailer.set("Info", Object::Reference(info_id));
    let mut out = Vec::new();
    doc.save_to(&mut out).map_err(|e| format!("save: {e}"))?;
    Ok(out)
}

// ---- shipments.manifestSheet ------------------------------------------------------------------

fn internal(e: impl std::fmt::Display) -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, format!("manifest PDF: {e}")))
}

/// `shipments.manifestSheet` (orders.fulfil, heavy('export')).
pub async fn manifest_sheet(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let chosen = i.opt_arr("shipmentIds", 1, MANIFEST_SHEET_MAX, super::input::uuid_item)?;
    let provider = i.opt_str("provider", 1, 60)?;
    let chosen: Option<Vec<Uuid>> = match chosen {
        Some(v) if !v.is_empty() => Some(v.iter().map(|s| super::kit::id(s)).collect::<R<_>>()?),
        _ => None,
    };
    super::heavy::heavy(ctx, "export").await?;
    let store = ctx.scope.member.store_id;
    const COLS: &str = r#"select "shipment"."id", "shipment"."provider", "shipment"."carrier", "shipment"."pickup_id", "shipment"."waybill", "shipment"."weight_grams", "shipment"."payment_mode", "shipment"."cod_amount_paise", "shipment"."pickup_location_name", "order"."number", "order"."payment_method", "order"."total_paise", coalesce("address"."name", "customer"."name"), "address"."city", "address"."pincode", "shipment_pickup"."scheduled_for"::text, "shipment_pickup"."pickup_location_name" from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" left join "address" on "address"."id" = "order"."shipping_address_id" left join "customer" on "customer"."id" = "order"."customer_id" left join "shipment_pickup" on "shipment_pickup"."id" = "shipment"."pickup_id""#;
    const ORDER: &str = r#" order by "shipment_pickup"."scheduled_for" asc, "shipment"."created_at" asc limit 500"#;
    let rows = match &chosen {
        Some(ids) => {
            let q = format!(r#"{COLS} where ("shipment"."store_id" = $1 and ("shipment"."id" = any($2) and "shipment"."status" <> 'cancelled') and ($3::text is null or "shipment"."provider" = $3)){ORDER}"#);
            query_c(ctx, &q, &[&store, ids, &provider]).await?
        }
        None => {
            let q = format!(r#"{COLS} where ("shipment"."store_id" = $1 and ("shipment"."status" = 'created' and "shipment"."pickup_id" is not null) and ($2::text is null or "shipment"."provider" = $2)){ORDER}"#);
            query_c(ctx, &q, &[&store, &provider]).await?
        }
    };
    if rows.is_empty() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "No parcels waiting for a pickup to put on a manifest.")));
    }
    // The manifests on file, newest first (`findManifestFor` takes the first match).
    let mut manifests: Vec<(Uuid, String, Vec<Uuid>)> = query_c(
        ctx,
        r#"select "id", "provider", "shipment_ids" from "shipment_manifest" where "shipment_manifest"."store_id" = $1 order by "shipment_manifest"."created_at" desc"#,
        &[&store],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1), r.get(2)))
    .collect();
    // `groupManifestRows`: by courier and pickup, in row order.
    let mut groups: Vec<(String, Option<Uuid>, Vec<usize>)> = Vec::new();
    for (n, r) in rows.iter().enumerate() {
        let p: String = r.get(1);
        let pickup: Option<Uuid> = r.get(3);
        match groups.iter_mut().find(|g| g.0 == p && g.1 == pickup) {
            Some(g) => g.2.push(n),
            None => groups.push((p, pickup, vec![n])),
        }
    }
    let registry = super::orders_get::Registry(super::kit::installed(ctx).await?);
    let same_set = |a: &[Uuid], b: &[Uuid]| {
        let l: std::collections::HashSet<&Uuid> = a.iter().collect();
        let r: std::collections::HashSet<&Uuid> = b.iter().collect();
        l == r
    };
    let mut sections: Vec<Section> = Vec::new();
    let mut created = 0i64;
    for (gp, pickup, idx) in &groups {
        let ids: Vec<Uuid> = idx.iter().map(|n| rows[*n].get::<_, Uuid>(0)).collect();
        let found = manifests.iter().find(|m| m.1 == *gp && same_set(&m.2, &ids)).map(|m| m.0);
        let manifest_id = match found {
            Some(id) => id,
            None => {
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                let q = format!(r#"insert into "shipment_manifest" ("id", "store_id", "provider", "pickup_id", "shipment_ids") values ({}, $1, $2, $3, $4) returning "id""#, super::writes::NEW_ID_SQL);
                let row = query_opt_c(ctx, &q, &[&store, gp, pickup, &ids]).await?.ok_or_else(|| internal("could not record the manifest"))?;
                let id: Uuid = row.get(0);
                manifests.insert(0, (id, gp.clone(), ids.clone()));
                created += 1;
                id
            }
        };
        let first = &rows[idx[0]];
        let label = registry.get(gp).map(|(l, _)| l.to_string()).unwrap_or_else(|| gp.clone());
        // An aggregator's booking ("Shiprocket") is collected by its carrier ("Blue Dart").
        let mut carriers: Vec<Option<String>> = Vec::new();
        for n in idx {
            let c: Option<String> = rows[*n].get(2);
            let c = c.map(|s| super::input::js_trim(&s).to_string()).filter(|s| !s.is_empty());
            if !carriers.contains(&c) {
                carriers.push(c);
            }
        }
        let carrier = if carriers.len() == 1 { carriers[0].clone() } else { None };
        let courier = match carrier {
            Some(c) if c != label => format!("{label} ({c})"),
            _ => label,
        };
        let pickup_place: Option<String> = first.get::<_, Option<String>>(16).or_else(|| first.get(8));
        let lines = idx
            .iter()
            .map(|n| {
                let r = &rows[*n];
                let mode: Option<String> = r.get(6);
                let method: Option<String> = r.get(10);
                // As booked; an older label without it follows the order's own method.
                let cod = match mode.as_deref() {
                    Some(m) if !m.is_empty() => m == "cod",
                    _ => method.as_deref() == Some("cod"),
                };
                let cod_amount: Option<i32> = r.get(7);
                let total: i32 = r.get(11);
                Line {
                    waybill: r.get(4),
                    order_number: r.get(9),
                    ship_to: r.get(12),
                    city: r.get(13),
                    pincode: r.get(14),
                    weight: r.get(5),
                    cod,
                    cod_paise: if cod { cod_amount.unwrap_or(total) as i64 } else { 0 },
                }
            })
            .collect();
        sections.push(Section { manifest_id: manifest_id.to_string(), courier, pickup_date: first.get(15), pickup_place, lines });
    }
    let store_name: String = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&store]).await?.map(|r| r.get(0)).unwrap_or_default();
    let pdf = manifest_pdf(&sections, &store_name, &printed_at()).map_err(internal)?;
    let name = format!("manifest-{}.pdf", (Utc::now() + Duration::minutes(330)).format("%Y-%m-%d"));
    let out = V::obj()
        .set("file", V::file(name, "application/pdf", pdf))
        .set("manifests", sections.len() as i64)
        .set("shipments", rows.len() as i64)
        .set("created", created)
        .build();
    super::writes::record_change(ctx, "shipments.manifestSheet", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers_match_ts() {
        assert_eq!(manifest_weight(Some(125)), "0.13 kg");
        assert_eq!(manifest_weight(Some(1005)), "1.00 kg");
        assert_eq!(manifest_weight(Some(500)), "0.50 kg");
        assert_eq!(manifest_weight(Some(0)), "-");
        assert_eq!(manifest_money(129900), "Rs. 1,299");
        assert_eq!(manifest_money(12345650), "Rs. 1,23,456.50");
        assert_eq!(manifest_date(Some("2026-11-18")), "18 Nov 2026");
        assert_eq!(manifest_date(Some("2026-13-01")), "1 13 2026");
        assert_eq!(manifest_date(None), "-");
        assert_eq!(printable("Ram\u{2019}s \u{0930}\u{093e}\u{092e} \u{2014} x"), "Ram's ? - x");
        // Helvetica "AWB" in bold at 1000: A 722 + W 944 + B 722, kern A-W -60 (pdf-lib).
        assert!(width("AWB", true, 1000.0) > 2000.0);
    }
}

// ---- generated metrics ------------------------------------------------------------------------
#[rustfmt::skip]
const HELV_W: [u16; 191] = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500];
#[rustfmt::skip]
const HELV_K: [(u8, u8, i16); 1196] = [(32, 84, -50), (32, 86, -50), (32, 87, -40), (32, 89, -90), (32, 221, -90), (46, 32, -60), (46, 160, -60), (58, 32, -50), (58, 160, -50), (59, 32, -50), (59, 160, -50), (65, 67, -30), (65, 71, -30), (65, 79, -30), (65, 81, -30), (65, 84, -120), (65, 85, -50), (65, 86, -70), (65, 87, -50), (65, 89, -100), (65, 117, -30), (65, 118, -40), (65, 119, -40), (65, 121, -40), (65, 199, -30), (65, 210, -30), (65, 211, -30), (65, 212, -30), (65, 213, -30), (65, 214, -30), (65, 216, -30), (65, 217, -50), (65, 218, -50), (65, 219, -50), (65, 220, -50), (65, 221, -100), (65, 249, -30), (65, 250, -30), (65, 251, -30), (65, 252, -30), (65, 253, -40), (65, 255, -40), (66, 44, -20), (66, 46, -20), (66, 85, -10), (66, 217, -10), (66, 218, -10), (66, 219, -10), (66, 220, -10), (67, 44, -30), (67, 46, -30), (68, 44, -70), (68, 46, -70), (68, 65, -40), (68, 86, -70), (68, 87, -40), (68, 89, -90), (68, 192, -40), (68, 193, -40), (68, 194, -40), (68, 195, -40), (68, 196, -40), (68, 197, -40), (68, 221, -90), (70, 44, -150), (70, 46, -150), (70, 65, -80), (70, 97, -50), (70, 101, -30), (70, 111, -30), (70, 114, -45), (70, 192, -80), (70, 193, -80), (70, 194, -80), (70, 195, -80), (70, 196, -80), (70, 197, -80), (70, 224, -50), (70, 225, -50), (70, 226, -50), (70, 227, -50), (70, 228, -50), (70, 229, -50), (70, 232, -30), (70, 233, -30), (70, 234, -30), (70, 235, -30), (70, 242, -30), (70, 243, -30), (70, 244, -30), (70, 245, -30), (70, 246, -30), (70, 248, -30), (74, 44, -30), (74, 46, -30), (74, 65, -20), (74, 97, -20), (74, 117, -20), (74, 192, -20), (74, 193, -20), (74, 194, -20), (74, 195, -20), (74, 196, -20), (74, 197, -20), (74, 224, -20), (74, 225, -20), (74, 226, -20), (74, 227, -20), (74, 228, -20), (74, 229, -20), (74, 249, -20), (74, 250, -20), (74, 251, -20), (74, 252, -20), (75, 79, -50), (75, 101, -40), (75, 111, -40), (75, 117, -30), (75, 121, -50), (75, 210, -50), (75, 211, -50), (75, 212, -50), (75, 213, -50), (75, 214, -50), (75, 216, -50), (75, 232, -40), (75, 233, -40), (75, 234, -40), (75, 235, -40), (75, 242, -40), (75, 243, -40), (75, 244, -40), (75, 245, -40), (75, 246, -40), (75, 248, -40), (75, 249, -30), (75, 250, -30), (75, 251, -30), (75, 252, -30), (75, 253, -50), (75, 255, -50), (76, 84, -110), (76, 86, -110), (76, 87, -70), (76, 89, -140), (76, 121, -30), (76, 221, -140), (76, 253, -30), (76, 255, -30), (79, 44, -40), (79, 46, -40), (79, 65, -20), (79, 84, -40), (79, 86, -50), (79, 87, -30), (79, 88, -60), (79, 89, -70), (79, 192, -20), (79, 193, -20), (79, 194, -20), (79, 195, -20), (79, 196, -20), (79, 197, -20), (79, 221, -70), (80, 44, -180), (80, 46, -180), (80, 65, -120), (80, 97, -40), (80, 101, -50), (80, 111, -50), (80, 192, -120), (80, 193, -120), (80, 194, -120), (80, 195, -120), (80, 196, -120), (80, 197, -120), (80, 224, -40), (80, 225, -40), (80, 226, -40), (80, 227, -40), (80, 228, -40), (80, 229, -40), (80, 232, -50), (80, 233, -50), (80, 234, -50), (80, 235, -50), (80, 242, -50), (80, 243, -50), (80, 244, -50), (80, 245, -50), (80, 246, -50), (80, 248, -50), (81, 85, -10), (81, 217, -10), (81, 218, -10), (81, 219, -10), (81, 220, -10), (82, 79, -20), (82, 84, -30), (82, 85, -40), (82, 86, -50), (82, 87, -30), (82, 89, -50), (82, 210, -20), (82, 211, -20), (82, 212, -20), (82, 213, -20), (82, 214, -20), (82, 216, -20), (82, 217, -40), (82, 218, -40), (82, 219, -40), (82, 220, -40), (82, 221, -50), (83, 44, -20), (83, 46, -20), (84, 44, -120), (84, 45, -140), (84, 46, -120), (84, 58, -20), (84, 59, -20), (84, 65, -120), (84, 79, -40), (84, 97, -120), (84, 101, -120), (84, 111, -120), (84, 114, -120), (84, 117, -120), (84, 119, -120), (84, 121, -120), (84, 173, -140), (84, 192, -120), (84, 193, -120), (84, 194, -120), (84, 195, -120), (84, 196, -120), (84, 197, -120), (84, 210, -40), (84, 211, -40), (84, 212, -40), (84, 213, -40), (84, 214, -40), (84, 216, -40), (84, 224, -120), (84, 225, -120), (84, 226, -120), (84, 227, -60), (84, 228, -120), (84, 229, -120), (84, 232, -60), (84, 233, -120), (84, 234, -120), (84, 235, -120), (84, 242, -120), (84, 243, -120), (84, 244, -120), (84, 245, -60), (84, 246, -120), (84, 248, -120), (84, 249, -120), (84, 250, -120), (84, 251, -120), (84, 252, -120), (84, 253, -120), (84, 255, -60), (85, 44, -40), (85, 46, -40), (85, 65, -40), (85, 192, -40), (85, 193, -40), (85, 194, -40), (85, 195, -40), (85, 196, -40), (85, 197, -40), (86, 44, -125), (86, 45, -80), (86, 46, -125), (86, 58, -40), (86, 59, -40), (86, 65, -80), (86, 71, -40), (86, 79, -40), (86, 97, -70), (86, 101, -80), (86, 111, -80), (86, 117, -70), (86, 173, -80), (86, 192, -80), (86, 193, -80), (86, 194, -80), (86, 195, -80), (86, 196, -80), (86, 197, -80), (86, 210, -40), (86, 211, -40), (86, 212, -40), (86, 213, -40), (86, 214, -40), (86, 216, -40), (86, 224, -70), (86, 225, -70), (86, 226, -70), (86, 227, -70), (86, 228, -70), (86, 229, -70), (86, 232, -80), (86, 233, -80), (86, 234, -80), (86, 235, -80), (86, 242, -80), (86, 243, -80), (86, 244, -80), (86, 245, -80), (86, 246, -80), (86, 248, -80), (86, 249, -70), (86, 250, -70), (86, 251, -70), (86, 252, -70), (87, 44, -80), (87, 45, -40), (87, 46, -80), (87, 65, -50), (87, 79, -20), (87, 97, -40), (87, 101, -30), (87, 111, -30), (87, 117, -30), (87, 121, -20), (87, 173, -40), (87, 192, -50), (87, 193, -50), (87, 194, -50), (87, 195, -50), (87, 196, -50), (87, 197, -50), (87, 210, -20), (87, 211, -20), (87, 212, -20), (87, 213, -20), (87, 214, -20), (87, 216, -20), (87, 224, -40), (87, 225, -40), (87, 226, -40), (87, 227, -40), (87, 228, -40), (87, 229, -40), (87, 232, -30), (87, 233, -30), (87, 234, -30), (87, 235, -30), (87, 242, -30), (87, 243, -30), (87, 244, -30), (87, 245, -30), (87, 246, -30), (87, 248, -30), (87, 249, -30), (87, 250, -30), (87, 251, -30), (87, 252, -30), (87, 253, -20), (87, 255, -20), (89, 44, -140), (89, 45, -140), (89, 46, -140), (89, 58, -60), (89, 59, -60), (89, 65, -110), (89, 79, -85), (89, 97, -140), (89, 101, -140), (89, 105, -20), (89, 111, -140), (89, 117, -110), (89, 173, -140), (89, 192, -110), (89, 193, -110), (89, 194, -110), (89, 195, -110), (89, 196, -110), (89, 197, -110), (89, 210, -85), (89, 211, -85), (89, 212, -85), (89, 213, -85), (89, 214, -85), (89, 216, -85), (89, 224, -140), (89, 225, -140), (89, 226, -140), (89, 227, -140), (89, 228, -140), (89, 229, -140), (89, 232, -140), (89, 233, -140), (89, 234, -140), (89, 235, -140), (89, 237, -20), (89, 242, -140), (89, 243, -140), (89, 244, -140), (89, 245, -140), (89, 246, -140), (89, 248, -140), (89, 249, -110), (89, 250, -110), (89, 251, -110), (89, 252, -110), (97, 118, -20), (97, 119, -20), (97, 121, -30), (97, 253, -30), (97, 255, -30), (98, 44, -40), (98, 46, -40), (98, 98, -10), (98, 108, -20), (98, 117, -20), (98, 118, -20), (98, 121, -20), (98, 249, -20), (98, 250, -20), (98, 251, -20), (98, 252, -20), (98, 253, -20), (98, 255, -20), (99, 44, -15), (99, 107, -20), (101, 44, -15), (101, 46, -15), (101, 118, -30), (101, 119, -20), (101, 120, -30), (101, 121, -20), (101, 253, -20), (101, 255, -20), (102, 44, -30), (102, 46, -30), (102, 97, -30), (102, 101, -30), (102, 111, -30), (102, 224, -30), (102, 225, -30), (102, 226, -30), (102, 227, -30), (102, 228, -30), (102, 229, -30), (102, 232, -30), (102, 233, -30), (102, 234, -30), (102, 235, -30), (102, 242, -30), (102, 243, -30), (102, 244, -30), (102, 245, -30), (102, 246, -30), (102, 248, -30), (103, 114, -10), (104, 121, -30), (104, 253, -30), (104, 255, -30), (107, 101, -20), (107, 111, -20), (107, 232, -20), (107, 233, -20), (107, 234, -20), (107, 235, -20), (107, 242, -20), (107, 243, -20), (107, 244, -20), (107, 245, -20), (107, 246, -20), (107, 248, -20), (109, 117, -10), (109, 121, -15), (109, 249, -10), (109, 250, -10), (109, 251, -10), (109, 252, -10), (109, 253, -15), (109, 255, -15), (110, 117, -10), (110, 118, -20), (110, 121, -15), (110, 249, -10), (110, 250, -10), (110, 251, -10), (110, 252, -10), (110, 253, -15), (110, 255, -15), (111, 44, -40), (111, 46, -40), (111, 118, -15), (111, 119, -15), (111, 120, -30), (111, 121, -30), (111, 253, -30), (111, 255, -30), (112, 44, -35), (112, 46, -35), (112, 121, -30), (112, 253, -30), (112, 255, -30), (114, 44, -50), (114, 46, -50), (114, 58, 30), (114, 59, 30), (114, 97, -10), (114, 105, 15), (114, 107, 15), (114, 108, 15), (114, 109, 25), (114, 110, 25), (114, 112, 30), (114, 116, 40), (114, 117, 15), (114, 118, 30), (114, 121, 30), (114, 224, -10), (114, 225, -10), (114, 226, -10), (114, 227, -10), (114, 228, -10), (114, 229, -10), (114, 236, 15), (114, 237, 15), (114, 238, 15), (114, 239, 15), (114, 241, 25), (114, 249, 15), (114, 250, 15), (114, 251, 15), (114, 252, 15), (114, 253, 30), (114, 255, 30), (115, 44, -15), (115, 46, -15), (115, 119, -30), (118, 44, -80), (118, 46, -80), (118, 97, -25), (118, 101, -25), (118, 111, -25), (118, 224, -25), (118, 225, -25), (118, 226, -25), (118, 227, -25), (118, 228, -25), (118, 229, -25), (118, 232, -25), (118, 233, -25), (118, 234, -25), (118, 235, -25), (118, 242, -25), (118, 243, -25), (118, 244, -25), (118, 245, -25), (118, 246, -25), (118, 248, -25), (119, 44, -60), (119, 46, -60), (119, 97, -15), (119, 101, -10), (119, 111, -10), (119, 224, -15), (119, 225, -15), (119, 226, -15), (119, 227, -15), (119, 228, -15), (119, 229, -15), (119, 232, -10), (119, 233, -10), (119, 234, -10), (119, 235, -10), (119, 242, -10), (119, 243, -10), (119, 244, -10), (119, 245, -10), (119, 246, -10), (119, 248, -10), (120, 101, -30), (120, 232, -30), (120, 233, -30), (120, 234, -30), (120, 235, -30), (121, 44, -100), (121, 46, -100), (121, 97, -20), (121, 101, -20), (121, 111, -20), (121, 224, -20), (121, 225, -20), (121, 226, -20), (121, 227, -20), (121, 228, -20), (121, 229, -20), (121, 232, -20), (121, 233, -20), (121, 234, -20), (121, 235, -20), (121, 242, -20), (121, 243, -20), (121, 244, -20), (121, 245, -20), (121, 246, -20), (121, 248, -20), (122, 101, -15), (122, 111, -15), (122, 232, -15), (122, 233, -15), (122, 234, -15), (122, 235, -15), (122, 242, -15), (122, 243, -15), (122, 244, -15), (122, 245, -15), (122, 246, -15), (122, 248, -15), (160, 84, -50), (160, 86, -50), (160, 87, -40), (160, 89, -90), (160, 221, -90), (192, 67, -30), (192, 71, -30), (192, 79, -30), (192, 81, -30), (192, 84, -120), (192, 85, -50), (192, 86, -70), (192, 87, -50), (192, 89, -100), (192, 117, -30), (192, 118, -40), (192, 119, -40), (192, 121, -40), (192, 199, -30), (192, 210, -30), (192, 211, -30), (192, 212, -30), (192, 213, -30), (192, 214, -30), (192, 216, -30), (192, 217, -50), (192, 218, -50), (192, 219, -50), (192, 220, -50), (192, 221, -100), (192, 249, -30), (192, 250, -30), (192, 251, -30), (192, 252, -30), (192, 253, -40), (192, 255, -40), (193, 67, -30), (193, 71, -30), (193, 79, -30), (193, 81, -30), (193, 84, -120), (193, 85, -50), (193, 86, -70), (193, 87, -50), (193, 89, -100), (193, 117, -30), (193, 118, -40), (193, 119, -40), (193, 121, -40), (193, 199, -30), (193, 210, -30), (193, 211, -30), (193, 212, -30), (193, 213, -30), (193, 214, -30), (193, 216, -30), (193, 217, -50), (193, 218, -50), (193, 219, -50), (193, 220, -50), (193, 221, -100), (193, 249, -30), (193, 250, -30), (193, 251, -30), (193, 252, -30), (193, 253, -40), (193, 255, -40), (194, 67, -30), (194, 71, -30), (194, 79, -30), (194, 81, -30), (194, 84, -120), (194, 85, -50), (194, 86, -70), (194, 87, -50), (194, 89, -100), (194, 117, -30), (194, 118, -40), (194, 119, -40), (194, 121, -40), (194, 199, -30), (194, 210, -30), (194, 211, -30), (194, 212, -30), (194, 213, -30), (194, 214, -30), (194, 216, -30), (194, 217, -50), (194, 218, -50), (194, 219, -50), (194, 220, -50), (194, 221, -100), (194, 249, -30), (194, 250, -30), (194, 251, -30), (194, 252, -30), (194, 253, -40), (194, 255, -40), (195, 67, -30), (195, 71, -30), (195, 79, -30), (195, 81, -30), (195, 84, -120), (195, 85, -50), (195, 86, -70), (195, 87, -50), (195, 89, -100), (195, 117, -30), (195, 118, -40), (195, 119, -40), (195, 121, -40), (195, 199, -30), (195, 210, -30), (195, 211, -30), (195, 212, -30), (195, 213, -30), (195, 214, -30), (195, 216, -30), (195, 217, -50), (195, 218, -50), (195, 219, -50), (195, 220, -50), (195, 221, -100), (195, 249, -30), (195, 250, -30), (195, 251, -30), (195, 252, -30), (195, 253, -40), (195, 255, -40), (196, 67, -30), (196, 71, -30), (196, 79, -30), (196, 81, -30), (196, 84, -120), (196, 85, -50), (196, 86, -70), (196, 87, -50), (196, 89, -100), (196, 117, -30), (196, 118, -40), (196, 119, -40), (196, 121, -40), (196, 199, -30), (196, 210, -30), (196, 211, -30), (196, 212, -30), (196, 213, -30), (196, 214, -30), (196, 216, -30), (196, 217, -50), (196, 218, -50), (196, 219, -50), (196, 220, -50), (196, 221, -100), (196, 249, -30), (196, 250, -30), (196, 251, -30), (196, 252, -30), (196, 253, -40), (196, 255, -40), (197, 67, -30), (197, 71, -30), (197, 79, -30), (197, 81, -30), (197, 84, -120), (197, 85, -50), (197, 86, -70), (197, 87, -50), (197, 89, -100), (197, 117, -30), (197, 118, -40), (197, 119, -40), (197, 121, -40), (197, 199, -30), (197, 210, -30), (197, 211, -30), (197, 212, -30), (197, 213, -30), (197, 214, -30), (197, 216, -30), (197, 217, -50), (197, 218, -50), (197, 219, -50), (197, 220, -50), (197, 221, -100), (197, 249, -30), (197, 250, -30), (197, 251, -30), (197, 252, -30), (197, 253, -40), (197, 255, -40), (199, 44, -30), (199, 46, -30), (210, 44, -40), (210, 46, -40), (210, 65, -20), (210, 84, -40), (210, 86, -50), (210, 87, -30), (210, 88, -60), (210, 89, -70), (210, 192, -20), (210, 193, -20), (210, 194, -20), (210, 195, -20), (210, 196, -20), (210, 197, -20), (210, 221, -70), (211, 44, -40), (211, 46, -40), (211, 65, -20), (211, 84, -40), (211, 86, -50), (211, 87, -30), (211, 88, -60), (211, 89, -70), (211, 192, -20), (211, 193, -20), (211, 194, -20), (211, 195, -20), (211, 196, -20), (211, 197, -20), (211, 221, -70), (212, 44, -40), (212, 46, -40), (212, 65, -20), (212, 84, -40), (212, 86, -50), (212, 87, -30), (212, 88, -60), (212, 89, -70), (212, 192, -20), (212, 193, -20), (212, 194, -20), (212, 195, -20), (212, 196, -20), (212, 197, -20), (212, 221, -70), (213, 44, -40), (213, 46, -40), (213, 65, -20), (213, 84, -40), (213, 86, -50), (213, 87, -30), (213, 88, -60), (213, 89, -70), (213, 192, -20), (213, 193, -20), (213, 194, -20), (213, 195, -20), (213, 196, -20), (213, 197, -20), (213, 221, -70), (214, 44, -40), (214, 46, -40), (214, 65, -20), (214, 84, -40), (214, 86, -50), (214, 87, -30), (214, 88, -60), (214, 89, -70), (214, 192, -20), (214, 193, -20), (214, 194, -20), (214, 195, -20), (214, 196, -20), (214, 197, -20), (214, 221, -70), (216, 44, -40), (216, 46, -40), (216, 65, -20), (216, 84, -40), (216, 86, -50), (216, 87, -30), (216, 88, -60), (216, 89, -70), (216, 192, -20), (216, 193, -20), (216, 194, -20), (216, 195, -20), (216, 196, -20), (216, 197, -20), (216, 221, -70), (217, 44, -40), (217, 46, -40), (217, 65, -40), (217, 192, -40), (217, 193, -40), (217, 194, -40), (217, 195, -40), (217, 196, -40), (217, 197, -40), (218, 44, -40), (218, 46, -40), (218, 65, -40), (218, 192, -40), (218, 193, -40), (218, 194, -40), (218, 195, -40), (218, 196, -40), (218, 197, -40), (219, 44, -40), (219, 46, -40), (219, 65, -40), (219, 192, -40), (219, 193, -40), (219, 194, -40), (219, 195, -40), (219, 196, -40), (219, 197, -40), (220, 44, -40), (220, 46, -40), (220, 65, -40), (220, 192, -40), (220, 193, -40), (220, 194, -40), (220, 195, -40), (220, 196, -40), (220, 197, -40), (221, 44, -140), (221, 45, -140), (221, 46, -140), (221, 58, -60), (221, 59, -60), (221, 65, -110), (221, 79, -85), (221, 97, -140), (221, 101, -140), (221, 105, -20), (221, 111, -140), (221, 117, -110), (221, 173, -140), (221, 192, -110), (221, 193, -110), (221, 194, -110), (221, 195, -110), (221, 196, -110), (221, 197, -110), (221, 210, -85), (221, 211, -85), (221, 212, -85), (221, 213, -85), (221, 214, -85), (221, 216, -85), (221, 224, -140), (221, 225, -140), (221, 226, -140), (221, 227, -70), (221, 228, -140), (221, 229, -140), (221, 232, -140), (221, 233, -140), (221, 234, -140), (221, 235, -140), (221, 237, -20), (221, 242, -140), (221, 243, -140), (221, 244, -140), (221, 245, -140), (221, 246, -140), (221, 248, -140), (221, 249, -110), (221, 250, -110), (221, 251, -110), (221, 252, -110), (224, 118, -20), (224, 119, -20), (224, 121, -30), (224, 253, -30), (224, 255, -30), (225, 118, -20), (225, 119, -20), (225, 121, -30), (225, 253, -30), (225, 255, -30), (226, 118, -20), (226, 119, -20), (226, 121, -30), (226, 253, -30), (226, 255, -30), (227, 118, -20), (227, 119, -20), (227, 121, -30), (227, 253, -30), (227, 255, -30), (228, 118, -20), (228, 119, -20), (228, 121, -30), (228, 253, -30), (228, 255, -30), (229, 118, -20), (229, 119, -20), (229, 121, -30), (229, 253, -30), (229, 255, -30), (231, 44, -15), (231, 107, -20), (232, 44, -15), (232, 46, -15), (232, 118, -30), (232, 119, -20), (232, 120, -30), (232, 121, -20), (232, 253, -20), (232, 255, -20), (233, 44, -15), (233, 46, -15), (233, 118, -30), (233, 119, -20), (233, 120, -30), (233, 121, -20), (233, 253, -20), (233, 255, -20), (234, 44, -15), (234, 46, -15), (234, 118, -30), (234, 119, -20), (234, 120, -30), (234, 121, -20), (234, 253, -20), (234, 255, -20), (235, 44, -15), (235, 46, -15), (235, 118, -30), (235, 119, -20), (235, 120, -30), (235, 121, -20), (235, 253, -20), (235, 255, -20), (241, 117, -10), (241, 118, -20), (241, 121, -15), (241, 249, -10), (241, 250, -10), (241, 251, -10), (241, 252, -10), (241, 253, -15), (241, 255, -15), (242, 44, -40), (242, 46, -40), (242, 118, -15), (242, 119, -15), (242, 120, -30), (242, 121, -30), (242, 253, -30), (242, 255, -30), (243, 44, -40), (243, 46, -40), (243, 118, -15), (243, 119, -15), (243, 120, -30), (243, 121, -30), (243, 253, -30), (243, 255, -30), (244, 44, -40), (244, 46, -40), (244, 118, -15), (244, 119, -15), (244, 120, -30), (244, 121, -30), (244, 253, -30), (244, 255, -30), (245, 44, -40), (245, 46, -40), (245, 118, -15), (245, 119, -15), (245, 120, -30), (245, 121, -30), (245, 253, -30), (245, 255, -30), (246, 44, -40), (246, 46, -40), (246, 118, -15), (246, 119, -15), (246, 120, -30), (246, 121, -30), (246, 253, -30), (246, 255, -30), (248, 44, -95), (248, 46, -95), (248, 97, -55), (248, 98, -55), (248, 99, -55), (248, 100, -55), (248, 101, -55), (248, 102, -55), (248, 103, -55), (248, 104, -55), (248, 105, -55), (248, 106, -55), (248, 107, -55), (248, 108, -55), (248, 109, -55), (248, 110, -55), (248, 111, -55), (248, 112, -55), (248, 113, -55), (248, 114, -55), (248, 115, -55), (248, 116, -55), (248, 117, -55), (248, 118, -70), (248, 119, -70), (248, 120, -85), (248, 121, -70), (248, 122, -55), (248, 224, -55), (248, 225, -55), (248, 226, -55), (248, 227, -55), (248, 228, -55), (248, 229, -55), (248, 231, -55), (248, 232, -55), (248, 233, -55), (248, 234, -55), (248, 235, -55), (248, 236, -55), (248, 237, -55), (248, 238, -55), (248, 239, -55), (248, 241, -55), (248, 242, -55), (248, 243, -55), (248, 244, -55), (248, 245, -55), (248, 246, -55), (248, 248, -55), (248, 249, -55), (248, 250, -55), (248, 251, -55), (248, 252, -55), (248, 253, -70), (248, 255, -70), (253, 44, -100), (253, 46, -100), (253, 97, -20), (253, 101, -20), (253, 111, -20), (253, 224, -20), (253, 225, -20), (253, 226, -20), (253, 227, -20), (253, 228, -20), (253, 229, -20), (253, 232, -20), (253, 233, -20), (253, 234, -20), (253, 235, -20), (253, 242, -20), (253, 243, -20), (253, 244, -20), (253, 245, -20), (253, 246, -20), (253, 248, -20), (255, 44, -100), (255, 46, -100), (255, 97, -20), (255, 101, -20), (255, 111, -20), (255, 224, -20), (255, 225, -20), (255, 226, -20), (255, 227, -20), (255, 228, -20), (255, 229, -20), (255, 232, -20), (255, 233, -20), (255, 234, -20), (255, 235, -20), (255, 242, -20), (255, 243, -20), (255, 244, -20), (255, 245, -20), (255, 246, -20), (255, 248, -20)];
#[rustfmt::skip]
const HELV_BOLD_W: [u16; 191] = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556];
#[rustfmt::skip]
const HELV_BOLD_K: [(u8, u8, i16); 1088] = [(32, 84, -100), (32, 86, -80), (32, 87, -80), (32, 89, -120), (32, 221, -120), (44, 32, -40), (44, 160, -40), (46, 32, -40), (46, 160, -40), (58, 32, -40), (58, 160, -40), (59, 32, -40), (59, 160, -40), (65, 67, -40), (65, 71, -50), (65, 79, -40), (65, 81, -40), (65, 84, -90), (65, 85, -50), (65, 86, -80), (65, 87, -60), (65, 89, -110), (65, 117, -30), (65, 118, -40), (65, 119, -30), (65, 121, -30), (65, 199, -40), (65, 210, -40), (65, 211, -40), (65, 212, -40), (65, 213, -40), (65, 214, -40), (65, 216, -40), (65, 217, -50), (65, 218, -50), (65, 219, -50), (65, 220, -50), (65, 221, -110), (65, 249, -30), (65, 250, -30), (65, 251, -30), (65, 252, -30), (65, 253, -30), (65, 255, -30), (66, 65, -30), (66, 85, -10), (66, 192, -30), (66, 193, -30), (66, 194, -30), (66, 195, -30), (66, 196, -30), (66, 197, -30), (66, 217, -10), (66, 218, -10), (66, 219, -10), (66, 220, -10), (68, 44, -30), (68, 46, -30), (68, 65, -40), (68, 86, -40), (68, 87, -40), (68, 89, -70), (68, 192, -40), (68, 193, -40), (68, 194, -40), (68, 195, -40), (68, 196, -40), (68, 197, -40), (68, 221, -70), (70, 44, -100), (70, 46, -100), (70, 65, -80), (70, 97, -20), (70, 192, -80), (70, 193, -80), (70, 194, -80), (70, 195, -80), (70, 196, -80), (70, 197, -80), (70, 224, -20), (70, 225, -20), (70, 226, -20), (70, 227, -20), (70, 228, -20), (70, 229, -20), (74, 44, -20), (74, 46, -20), (74, 65, -20), (74, 117, -20), (74, 192, -20), (74, 193, -20), (74, 194, -20), (74, 195, -20), (74, 196, -20), (74, 197, -20), (74, 249, -20), (74, 250, -20), (74, 251, -20), (74, 252, -20), (75, 79, -30), (75, 101, -15), (75, 111, -35), (75, 117, -30), (75, 121, -40), (75, 210, -30), (75, 211, -30), (75, 212, -30), (75, 213, -30), (75, 214, -30), (75, 216, -30), (75, 232, -15), (75, 233, -15), (75, 234, -15), (75, 235, -15), (75, 242, -35), (75, 243, -35), (75, 244, -35), (75, 245, -35), (75, 246, -35), (75, 248, -35), (75, 249, -30), (75, 250, -30), (75, 251, -30), (75, 252, -30), (75, 253, -40), (75, 255, -40), (76, 84, -90), (76, 86, -110), (76, 87, -80), (76, 89, -120), (76, 121, -30), (76, 221, -120), (76, 253, -30), (76, 255, -30), (79, 44, -40), (79, 46, -40), (79, 65, -50), (79, 84, -40), (79, 86, -50), (79, 87, -50), (79, 88, -50), (79, 89, -70), (79, 192, -50), (79, 193, -50), (79, 194, -50), (79, 195, -50), (79, 196, -50), (79, 197, -50), (79, 221, -70), (80, 44, -120), (80, 46, -120), (80, 65, -100), (80, 97, -30), (80, 101, -30), (80, 111, -40), (80, 192, -100), (80, 193, -100), (80, 194, -100), (80, 195, -100), (80, 196, -100), (80, 197, -100), (80, 224, -30), (80, 225, -30), (80, 226, -30), (80, 227, -30), (80, 228, -30), (80, 229, -30), (80, 232, -30), (80, 233, -30), (80, 234, -30), (80, 235, -30), (80, 242, -40), (80, 243, -40), (80, 244, -40), (80, 245, -40), (80, 246, -40), (80, 248, -40), (81, 44, 20), (81, 46, 20), (81, 85, -10), (81, 217, -10), (81, 218, -10), (81, 219, -10), (81, 220, -10), (82, 79, -20), (82, 84, -20), (82, 85, -20), (82, 86, -50), (82, 87, -40), (82, 89, -50), (82, 210, -20), (82, 211, -20), (82, 212, -20), (82, 213, -20), (82, 214, -20), (82, 216, -20), (82, 217, -20), (82, 218, -20), (82, 219, -20), (82, 220, -20), (82, 221, -50), (84, 44, -80), (84, 45, -120), (84, 46, -80), (84, 58, -40), (84, 59, -40), (84, 65, -90), (84, 79, -40), (84, 97, -80), (84, 101, -60), (84, 111, -80), (84, 114, -80), (84, 117, -90), (84, 119, -60), (84, 121, -60), (84, 173, -120), (84, 192, -90), (84, 193, -90), (84, 194, -90), (84, 195, -90), (84, 196, -90), (84, 197, -90), (84, 210, -40), (84, 211, -40), (84, 212, -40), (84, 213, -40), (84, 214, -40), (84, 216, -40), (84, 224, -80), (84, 225, -80), (84, 226, -80), (84, 227, -80), (84, 228, -80), (84, 229, -80), (84, 232, -60), (84, 233, -60), (84, 234, -60), (84, 235, -60), (84, 242, -80), (84, 243, -80), (84, 244, -80), (84, 245, -80), (84, 246, -80), (84, 248, -80), (84, 249, -90), (84, 250, -90), (84, 251, -90), (84, 252, -90), (84, 253, -60), (84, 255, -60), (85, 44, -30), (85, 46, -30), (85, 65, -50), (85, 192, -50), (85, 193, -50), (85, 194, -50), (85, 195, -50), (85, 196, -50), (85, 197, -50), (86, 44, -120), (86, 45, -80), (86, 46, -120), (86, 58, -40), (86, 59, -40), (86, 65, -80), (86, 71, -50), (86, 79, -50), (86, 97, -60), (86, 101, -50), (86, 111, -90), (86, 117, -60), (86, 173, -80), (86, 192, -80), (86, 193, -80), (86, 194, -80), (86, 195, -80), (86, 196, -80), (86, 197, -80), (86, 210, -50), (86, 211, -50), (86, 212, -50), (86, 213, -50), (86, 214, -50), (86, 216, -50), (86, 224, -60), (86, 225, -60), (86, 226, -60), (86, 227, -60), (86, 228, -60), (86, 229, -60), (86, 232, -50), (86, 233, -50), (86, 234, -50), (86, 235, -50), (86, 242, -90), (86, 243, -90), (86, 244, -90), (86, 245, -90), (86, 246, -90), (86, 248, -90), (86, 249, -60), (86, 250, -60), (86, 251, -60), (86, 252, -60), (87, 44, -80), (87, 45, -40), (87, 46, -80), (87, 58, -10), (87, 59, -10), (87, 65, -60), (87, 79, -20), (87, 97, -40), (87, 101, -35), (87, 111, -60), (87, 117, -45), (87, 121, -20), (87, 173, -40), (87, 192, -60), (87, 193, -60), (87, 194, -60), (87, 195, -60), (87, 196, -60), (87, 197, -60), (87, 210, -20), (87, 211, -20), (87, 212, -20), (87, 213, -20), (87, 214, -20), (87, 216, -20), (87, 224, -40), (87, 225, -40), (87, 226, -40), (87, 227, -40), (87, 228, -40), (87, 229, -40), (87, 232, -35), (87, 233, -35), (87, 234, -35), (87, 235, -35), (87, 242, -60), (87, 243, -60), (87, 244, -60), (87, 245, -60), (87, 246, -60), (87, 248, -60), (87, 249, -45), (87, 250, -45), (87, 251, -45), (87, 252, -45), (87, 253, -20), (87, 255, -20), (89, 44, -100), (89, 46, -100), (89, 58, -50), (89, 59, -50), (89, 65, -110), (89, 79, -70), (89, 97, -90), (89, 101, -80), (89, 111, -100), (89, 117, -100), (89, 192, -110), (89, 193, -110), (89, 194, -110), (89, 195, -110), (89, 196, -110), (89, 197, -110), (89, 210, -70), (89, 211, -70), (89, 212, -70), (89, 213, -70), (89, 214, -70), (89, 216, -70), (89, 224, -90), (89, 225, -90), (89, 226, -90), (89, 227, -90), (89, 228, -90), (89, 229, -90), (89, 232, -80), (89, 233, -80), (89, 234, -80), (89, 235, -80), (89, 242, -100), (89, 243, -100), (89, 244, -100), (89, 245, -100), (89, 246, -100), (89, 248, -100), (89, 249, -100), (89, 250, -100), (89, 251, -100), (89, 252, -100), (97, 103, -10), (97, 118, -15), (97, 119, -15), (97, 121, -20), (97, 253, -20), (97, 255, -20), (98, 108, -10), (98, 117, -20), (98, 118, -20), (98, 121, -20), (98, 249, -20), (98, 250, -20), (98, 251, -20), (98, 252, -20), (98, 253, -20), (98, 255, -20), (99, 104, -10), (99, 107, -20), (99, 108, -20), (99, 121, -10), (99, 253, -10), (99, 255, -10), (100, 100, -10), (100, 118, -15), (100, 119, -15), (100, 121, -15), (100, 253, -15), (100, 255, -15), (101, 44, 10), (101, 46, 20), (101, 118, -15), (101, 119, -15), (101, 120, -15), (101, 121, -15), (101, 253, -15), (101, 255, -15), (102, 44, -10), (102, 46, -10), (102, 101, -10), (102, 111, -20), (102, 232, -10), (102, 233, -10), (102, 234, -10), (102, 235, -10), (102, 242, -20), (102, 243, -20), (102, 244, -20), (102, 245, -20), (102, 246, -20), (102, 248, -20), (103, 101, 10), (103, 103, -10), (103, 232, 10), (103, 233, 10), (103, 234, 10), (103, 235, 10), (104, 121, -20), (104, 253, -20), (104, 255, -20), (107, 111, -15), (107, 242, -15), (107, 243, -15), (107, 244, -15), (107, 245, -15), (107, 246, -15), (107, 248, -15), (108, 119, -15), (108, 121, -15), (108, 253, -15), (108, 255, -15), (109, 117, -20), (109, 121, -30), (109, 249, -20), (109, 250, -20), (109, 251, -20), (109, 252, -20), (109, 253, -30), (109, 255, -30), (110, 117, -10), (110, 118, -40), (110, 121, -20), (110, 249, -10), (110, 250, -10), (110, 251, -10), (110, 252, -10), (110, 253, -20), (110, 255, -20), (111, 118, -20), (111, 119, -15), (111, 120, -30), (111, 121, -20), (111, 253, -20), (111, 255, -20), (112, 121, -15), (112, 253, -15), (112, 255, -15), (114, 44, -60), (114, 45, -20), (114, 46, -60), (114, 99, -20), (114, 100, -20), (114, 103, -15), (114, 111, -20), (114, 113, -20), (114, 115, -15), (114, 116, 20), (114, 118, 10), (114, 121, 10), (114, 173, -20), (114, 231, -20), (114, 242, -20), (114, 243, -20), (114, 244, -20), (114, 245, -20), (114, 246, -20), (114, 248, -20), (114, 253, 10), (114, 255, 10), (115, 119, -15), (118, 44, -80), (118, 46, -80), (118, 97, -20), (118, 111, -30), (118, 224, -20), (118, 225, -20), (118, 226, -20), (118, 227, -20), (118, 228, -20), (118, 229, -20), (118, 242, -30), (118, 243, -30), (118, 244, -30), (118, 245, -30), (118, 246, -30), (118, 248, -30), (119, 44, -40), (119, 46, -40), (119, 111, -20), (119, 242, -20), (119, 243, -20), (119, 244, -20), (119, 245, -20), (119, 246, -20), (119, 248, -20), (120, 101, -10), (120, 232, -10), (120, 233, -10), (120, 234, -10), (120, 235, -10), (121, 44, -80), (121, 46, -80), (121, 97, -30), (121, 101, -10), (121, 111, -25), (121, 224, -30), (121, 225, -30), (121, 226, -30), (121, 227, -30), (121, 228, -30), (121, 229, -30), (121, 232, -10), (121, 233, -10), (121, 234, -10), (121, 235, -10), (121, 242, -25), (121, 243, -25), (121, 244, -25), (121, 245, -25), (121, 246, -25), (121, 248, -25), (122, 101, 10), (122, 232, 10), (122, 233, 10), (122, 234, 10), (122, 235, 10), (160, 84, -100), (160, 86, -80), (160, 87, -80), (160, 89, -120), (160, 221, -120), (192, 67, -40), (192, 71, -50), (192, 79, -40), (192, 81, -40), (192, 84, -90), (192, 85, -50), (192, 86, -80), (192, 87, -60), (192, 89, -110), (192, 117, -30), (192, 118, -40), (192, 119, -30), (192, 121, -30), (192, 199, -40), (192, 210, -40), (192, 211, -40), (192, 212, -40), (192, 213, -40), (192, 214, -40), (192, 216, -40), (192, 217, -50), (192, 218, -50), (192, 219, -50), (192, 220, -50), (192, 221, -110), (192, 249, -30), (192, 250, -30), (192, 251, -30), (192, 252, -30), (192, 253, -30), (192, 255, -30), (193, 67, -40), (193, 71, -50), (193, 79, -40), (193, 81, -40), (193, 84, -90), (193, 85, -50), (193, 86, -80), (193, 87, -60), (193, 89, -110), (193, 117, -30), (193, 118, -40), (193, 119, -30), (193, 121, -30), (193, 199, -40), (193, 210, -40), (193, 211, -40), (193, 212, -40), (193, 213, -40), (193, 214, -40), (193, 216, -40), (193, 217, -50), (193, 218, -50), (193, 219, -50), (193, 220, -50), (193, 221, -110), (193, 249, -30), (193, 250, -30), (193, 251, -30), (193, 252, -30), (193, 253, -30), (193, 255, -30), (194, 67, -40), (194, 71, -50), (194, 79, -40), (194, 81, -40), (194, 84, -90), (194, 85, -50), (194, 86, -80), (194, 87, -60), (194, 89, -110), (194, 117, -30), (194, 118, -40), (194, 119, -30), (194, 121, -30), (194, 199, -40), (194, 210, -40), (194, 211, -40), (194, 212, -40), (194, 213, -40), (194, 214, -40), (194, 216, -40), (194, 217, -50), (194, 218, -50), (194, 219, -50), (194, 220, -50), (194, 221, -110), (194, 249, -30), (194, 250, -30), (194, 251, -30), (194, 252, -30), (194, 253, -30), (194, 255, -30), (195, 67, -40), (195, 71, -50), (195, 79, -40), (195, 81, -40), (195, 84, -90), (195, 85, -50), (195, 86, -80), (195, 87, -60), (195, 89, -110), (195, 117, -30), (195, 118, -40), (195, 119, -30), (195, 121, -30), (195, 199, -40), (195, 210, -40), (195, 211, -40), (195, 212, -40), (195, 213, -40), (195, 214, -40), (195, 216, -40), (195, 217, -50), (195, 218, -50), (195, 219, -50), (195, 220, -50), (195, 221, -110), (195, 249, -30), (195, 250, -30), (195, 251, -30), (195, 252, -30), (195, 253, -30), (195, 255, -30), (196, 67, -40), (196, 71, -50), (196, 79, -40), (196, 81, -40), (196, 84, -90), (196, 85, -50), (196, 86, -80), (196, 87, -60), (196, 89, -110), (196, 117, -30), (196, 118, -40), (196, 119, -30), (196, 121, -30), (196, 199, -40), (196, 210, -40), (196, 211, -40), (196, 212, -40), (196, 213, -40), (196, 214, -40), (196, 216, -40), (196, 217, -50), (196, 218, -50), (196, 219, -50), (196, 220, -50), (196, 221, -110), (196, 249, -30), (196, 250, -30), (196, 251, -30), (196, 252, -30), (196, 253, -30), (196, 255, -30), (197, 67, -40), (197, 71, -50), (197, 79, -40), (197, 81, -40), (197, 84, -90), (197, 85, -50), (197, 86, -80), (197, 87, -60), (197, 89, -110), (197, 117, -30), (197, 118, -40), (197, 119, -30), (197, 121, -30), (197, 199, -40), (197, 210, -40), (197, 211, -40), (197, 212, -40), (197, 213, -40), (197, 214, -40), (197, 216, -40), (197, 217, -50), (197, 218, -50), (197, 219, -50), (197, 220, -50), (197, 221, -110), (197, 249, -30), (197, 250, -30), (197, 251, -30), (197, 252, -30), (197, 253, -30), (197, 255, -30), (210, 44, -40), (210, 46, -40), (210, 65, -50), (210, 84, -40), (210, 86, -50), (210, 87, -50), (210, 88, -50), (210, 89, -70), (210, 192, -50), (210, 193, -50), (210, 194, -50), (210, 195, -50), (210, 196, -50), (210, 197, -50), (210, 221, -70), (211, 44, -40), (211, 46, -40), (211, 65, -50), (211, 84, -40), (211, 86, -50), (211, 87, -50), (211, 88, -50), (211, 89, -70), (211, 192, -50), (211, 193, -50), (211, 194, -50), (211, 195, -50), (211, 196, -50), (211, 197, -50), (211, 221, -70), (212, 44, -40), (212, 46, -40), (212, 65, -50), (212, 84, -40), (212, 86, -50), (212, 87, -50), (212, 88, -50), (212, 89, -70), (212, 192, -50), (212, 193, -50), (212, 194, -50), (212, 195, -50), (212, 196, -50), (212, 197, -50), (212, 221, -70), (213, 44, -40), (213, 46, -40), (213, 65, -50), (213, 84, -40), (213, 86, -50), (213, 87, -50), (213, 88, -50), (213, 89, -70), (213, 192, -50), (213, 193, -50), (213, 194, -50), (213, 195, -50), (213, 196, -50), (213, 197, -50), (213, 221, -70), (214, 44, -40), (214, 46, -40), (214, 65, -50), (214, 84, -40), (214, 86, -50), (214, 87, -50), (214, 88, -50), (214, 89, -70), (214, 192, -50), (214, 193, -50), (214, 194, -50), (214, 195, -50), (214, 196, -50), (214, 197, -50), (214, 221, -70), (216, 44, -40), (216, 46, -40), (216, 65, -50), (216, 84, -40), (216, 86, -50), (216, 87, -50), (216, 88, -50), (216, 89, -70), (216, 192, -50), (216, 193, -50), (216, 194, -50), (216, 195, -50), (216, 196, -50), (216, 197, -50), (216, 221, -70), (217, 44, -30), (217, 46, -30), (217, 65, -50), (217, 192, -50), (217, 193, -50), (217, 194, -50), (217, 195, -50), (217, 196, -50), (217, 197, -50), (218, 44, -30), (218, 46, -30), (218, 65, -50), (218, 192, -50), (218, 193, -50), (218, 194, -50), (218, 195, -50), (218, 196, -50), (218, 197, -50), (219, 44, -30), (219, 46, -30), (219, 65, -50), (219, 192, -50), (219, 193, -50), (219, 194, -50), (219, 195, -50), (219, 196, -50), (219, 197, -50), (220, 44, -30), (220, 46, -30), (220, 65, -50), (220, 192, -50), (220, 193, -50), (220, 194, -50), (220, 195, -50), (220, 196, -50), (220, 197, -50), (221, 44, -100), (221, 46, -100), (221, 58, -50), (221, 59, -50), (221, 65, -110), (221, 79, -70), (221, 97, -90), (221, 101, -80), (221, 111, -100), (221, 117, -100), (221, 192, -110), (221, 193, -110), (221, 194, -110), (221, 195, -110), (221, 196, -110), (221, 197, -110), (221, 210, -70), (221, 211, -70), (221, 212, -70), (221, 213, -70), (221, 214, -70), (221, 216, -70), (221, 224, -90), (221, 225, -90), (221, 226, -90), (221, 227, -90), (221, 228, -90), (221, 229, -90), (221, 232, -80), (221, 233, -80), (221, 234, -80), (221, 235, -80), (221, 242, -100), (221, 243, -100), (221, 244, -100), (221, 245, -100), (221, 246, -100), (221, 248, -100), (221, 249, -100), (221, 250, -100), (221, 251, -100), (221, 252, -100), (224, 103, -10), (224, 118, -15), (224, 119, -15), (224, 121, -20), (224, 253, -20), (224, 255, -20), (225, 103, -10), (225, 118, -15), (225, 119, -15), (225, 121, -20), (225, 253, -20), (225, 255, -20), (226, 103, -10), (226, 118, -15), (226, 119, -15), (226, 121, -20), (226, 253, -20), (226, 255, -20), (227, 103, -10), (227, 118, -15), (227, 119, -15), (227, 121, -20), (227, 253, -20), (227, 255, -20), (228, 103, -10), (228, 118, -15), (228, 119, -15), (228, 121, -20), (228, 253, -20), (228, 255, -20), (229, 103, -10), (229, 118, -15), (229, 119, -15), (229, 121, -20), (229, 253, -20), (229, 255, -20), (231, 104, -10), (231, 107, -20), (231, 108, -20), (231, 121, -10), (231, 253, -10), (231, 255, -10), (232, 44, 10), (232, 46, 20), (232, 118, -15), (232, 119, -15), (232, 120, -15), (232, 121, -15), (232, 253, -15), (232, 255, -15), (233, 44, 10), (233, 46, 20), (233, 118, -15), (233, 119, -15), (233, 120, -15), (233, 121, -15), (233, 253, -15), (233, 255, -15), (234, 44, 10), (234, 46, 20), (234, 118, -15), (234, 119, -15), (234, 120, -15), (234, 121, -15), (234, 253, -15), (234, 255, -15), (235, 44, 10), (235, 46, 20), (235, 118, -15), (235, 119, -15), (235, 120, -15), (235, 121, -15), (235, 253, -15), (235, 255, -15), (241, 117, -10), (241, 118, -40), (241, 121, -20), (241, 249, -10), (241, 250, -10), (241, 251, -10), (241, 252, -10), (241, 253, -20), (241, 255, -20), (242, 118, -20), (242, 119, -15), (242, 120, -30), (242, 121, -20), (242, 253, -20), (242, 255, -20), (243, 118, -20), (243, 119, -15), (243, 120, -30), (243, 121, -20), (243, 253, -20), (243, 255, -20), (244, 118, -20), (244, 119, -15), (244, 120, -30), (244, 121, -20), (244, 253, -20), (244, 255, -20), (245, 118, -20), (245, 119, -15), (245, 120, -30), (245, 121, -20), (245, 253, -20), (245, 255, -20), (246, 118, -20), (246, 119, -15), (246, 120, -30), (246, 121, -20), (246, 253, -20), (246, 255, -20), (248, 118, -20), (248, 119, -15), (248, 120, -30), (248, 121, -20), (248, 253, -20), (248, 255, -20), (253, 44, -80), (253, 46, -80), (253, 97, -30), (253, 101, -10), (253, 111, -25), (253, 224, -30), (253, 225, -30), (253, 226, -30), (253, 227, -30), (253, 228, -30), (253, 229, -30), (253, 232, -10), (253, 233, -10), (253, 234, -10), (253, 235, -10), (253, 242, -25), (253, 243, -25), (253, 244, -25), (253, 245, -25), (253, 246, -25), (253, 248, -25), (255, 44, -80), (255, 46, -80), (255, 97, -30), (255, 101, -10), (255, 111, -25), (255, 224, -30), (255, 225, -30), (255, 226, -30), (255, 227, -30), (255, 228, -30), (255, 229, -30), (255, 232, -10), (255, 233, -10), (255, 234, -10), (255, 235, -10), (255, 242, -25), (255, 243, -25), (255, 244, -25), (255, 245, -25), (255, 246, -25), (255, 248, -25)];
