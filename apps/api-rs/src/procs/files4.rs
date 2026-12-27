//! Files round 4 (unswept): the last PDFs drawn or joined in Rust.
//! - `serials.printStickers` (serial-stickers.service.ts `printStickerSheet`, core
//!   `numbersToPrint`, invoices stickers/layout.ts + sticker-pdf.tsx);
//! - `companyContracts.pdf` (`signedContractPdf` + contract-pdf.tsx), over as many pages as react-pdf breaks it into;
//! - `shipments.label` (`shipmentLabelFile`): the stored copy, the courier's `getLabel`, the public
//!   link (files round 5);
//! - `shipments.labelSheet` (`printLabelSheet` + core `mergeLabelSheet`) in every paper: the
//!   thermal ones trim each label to its drawing with files5_pdfbounds.rs (files round 5).
//!
//! A PNG/JPEG label, or a contract pdf_draw refuses (a paragraph of 3+ lines on a contract that
//! breaks pages, a break too close to call), hands back before any write and before the heavy
//! budget.
//! Devanagari and CJK text is shaped in pdf_draw.rs like react-pdf's font fallback.
use super::pdf_draw::{bx, has_cjk, render, st, stack, tx, Abs, PageSpec, N, Rgb, TA};
use super::pdf_font::Family;
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;
use uuid::Uuid;

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// `dayKey(new Date())`: India's calendar day.
fn day_key_now() -> String {
    (Utc::now() + Duration::minutes(330)).format("%Y-%m-%d").to_string()
}

/// Shaped text width in points through `fams` (kerning included), None when no face of the
/// stack has one of its characters (react-pdf would draw a missing glyph).
fn text_width(fams: &[Family], weight: u16, size: f32, text: &str) -> Option<f32> {
    super::pdf_draw::text_width(fams, weight, size, text)
}

/// `fontStack('inter', text)`.
fn inter_stack(text: &str) -> Vec<Family> {
    let mut v = stack(Family::Inter).to_vec();
    if has_cjk(text) {
        v.push(Family::Cjk);
    }
    v
}

/// Sets `/ViewerPreferences << /PrintScaling /None >>`, as sticker-pdf.tsx does with pdf-lib.
fn no_print_scaling(bytes: Vec<u8>) -> Result<Vec<u8>, String> {
    use lopdf::{Dictionary, Document, Object};
    let mut doc = Document::load_mem(&bytes).map_err(|e| format!("reload: {e}"))?;
    let root = doc.trailer.get(b"Root").and_then(Object::as_reference).map_err(|e| format!("root: {e}"))?;
    let mut prefs = Dictionary::new();
    prefs.set("PrintScaling", Object::Name(b"None".to_vec()));
    let cat = doc.get_object_mut(root).and_then(Object::as_dict_mut).map_err(|e| format!("catalog: {e}"))?;
    cat.set("ViewerPreferences", Object::Dictionary(prefs));
    let mut out = Vec::new();
    doc.save_to(&mut out).map_err(|e| format!("save: {e}"))?;
    Ok(out)
}

// ---- serials.printStickers ---------------------------------------------------------------------

const DOTS_PER_MM: f64 = 8.0;
const STICKER_PAD: i64 = 12;
const SERIAL_NUMBERS_MAX: usize = 1000;

#[derive(Clone, Copy)]
struct Face {
    w: i64,
    h: i64,
    name: (i64, i64),
    bars: i64,
    number: (i64, i64),
    gap: i64,
}

fn sticker_face(size: &str) -> Option<Face> {
    Some(match size {
        "40x20" => Face { w: 320, h: 160, name: (18, 25), bars: 70, number: (21, 26), gap: 5 },
        "50x25" => Face { w: 400, h: 200, name: (21, 29), bars: 88, number: (24, 30), gap: 6 },
        "75x50" => Face { w: 600, h: 400, name: (34, 48), bars: 190, number: (38, 48), gap: 12 },
        _ => return None,
    })
}

/// `stickerRows`: top of the name, the bars and the number.
fn sticker_rows(f: &Face) -> (i64, i64, i64) {
    let block = f.name.1 + f.gap + f.bars + f.gap + f.number.1;
    let name = (f.h - block).div_euclid(2);
    let bars = name + f.name.1 + f.gap;
    (name, bars, bars + f.bars + f.gap)
}

fn js_trim_end(s: &str) -> &str {
    s.trim_end_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `stickerName`: "Veil · Black" cut to the sticker (code points, as `[...text]`).
fn sticker_name(title: &str, variant: Option<&str>, f: &Face) -> String {
    let room = ((f.w - 2 * STICKER_PAD) as f64 / (f.name.0 as f64 * 0.58)).floor() as i64;
    let variant = variant
        .filter(|v| {
            let t = super::input::js_trim(v).to_ascii_lowercase();
            !v.is_empty() && t != "default" && t != "default title"
        })
        .unwrap_or("");
    let cut = |text: &str, max: i64| -> String {
        let n = text.chars().count() as i64;
        if n <= max {
            return text.to_string();
        }
        let head: String = text.chars().take((max - 1).max(0) as usize).collect();
        format!("{}…", js_trim_end(&head))
    };
    if variant.is_empty() {
        return cut(title, room);
    }
    let left = 6i64.max(room - variant.chars().count() as i64 - 3);
    cut(&format!("{} · {variant}", cut(title, left)), room)
}

/// `stickerBars`: each bar's x and width in dots, None when it does not fit at 2 dots a bar.
fn sticker_bars(serial: &str, f: &Face) -> Option<Vec<(i64, i64)>> {
    let widths: Vec<i64> = super::pdf_invoice::code128_widths(serial, true).iter().map(|w| *w as i64).collect();
    let modules: i64 = widths.iter().sum();
    let module = 4i64.min(f.w.div_euclid(modules + 20));
    if module < 2 {
        return None;
    }
    let mut x = (f.w - modules * module).div_euclid(2);
    let mut bars = Vec::new();
    for (i, w) in widths.iter().enumerate() {
        if i % 2 == 0 {
            bars.push((x, w * module));
        }
        x += w * module;
    }
    Some(bars)
}

struct Grid {
    page_w_mm: f64,
    page_h_mm: f64,
    columns: i64,
    per_page: i64,
    left: i64,
    top: i64,
}

/// `stickerGrid`.
fn sticker_grid(f: &Face, paper: &str) -> Grid {
    if paper == "roll" {
        return Grid { page_w_mm: f.w as f64 / DOTS_PER_MM, page_h_mm: f.h as f64 / DOTS_PER_MM, columns: 1, per_page: 1, left: 0, top: 0 };
    }
    let (w, h, edge) = if paper == "a4" { (210.0, 297.0, 5.0) } else { (101.6, 152.4, 0.0) };
    let how_many = |mm: f64, dots: i64| (((mm - 2.0 * edge) * DOTS_PER_MM) / dots as f64).floor() as i64;
    let columns = how_many(w, f.w);
    let rows = how_many(h, f.h);
    let start = |mm: f64, dots: i64| ((mm * DOTS_PER_MM - dots as f64) / 2.0).floor() as i64;
    Grid { page_w_mm: w, page_h_mm: h, columns, per_page: columns * rows, left: start(w, columns * f.w), top: start(h, rows * f.h) }
}

fn pt(dots: f64) -> f32 {
    (dots * 72.0 / 25.4 / DOTS_PER_MM) as f32
}

/// The sticker sheet PDF; Err(hand-back reason), or Ok(Err(serial)) for a number too long.
fn sticker_pdf(name: &str, serials: &[String], size: &str, paper: &str) -> Result<Result<Vec<u8>, String>, String> {
    let f = sticker_face(size).ok_or("unknown sticker size")?;
    let mut stickers = Vec::new();
    for s in serials {
        if !s.bytes().all(|b| (32..=126).contains(&b)) {
            return Err("a serial Code 128 B cannot encode (TS answers 500)".into());
        }
        match sticker_bars(s, &f) {
            Some(b) => stickers.push((s.clone(), b)),
            None => return Ok(Err(s.clone())),
        }
    }
    let grid = sticker_grid(&f, paper);
    let (rname, rbars, rnum) = sticker_rows(&f);
    let page_w = grid.page_w_mm * DOTS_PER_MM;
    let page_h = grid.page_h_mm * DOTS_PER_MM;
    let text_w = pt((f.w - 2 * STICKER_PAD) as f64);
    // maxLines 1 with an ellipsis: a line react-pdf would cut hands back (3% spare for kerning).
    let name_size = pt(f.name.0 as f64);
    match text_width(&inter_stack(name), 600, name_size, name) {
        Some(w) if w <= text_w * 0.97 => {}
        Some(_) => return Err("sticker name wider than its line (react-pdf cuts it)".into()),
        None => return Err("sticker name has a character none of the fonts has".into()),
    }
    let mut pages = Vec::new();
    for chunk in stickers.chunks(grid.per_page.max(1) as usize) {
        let at = |i: usize| (grid.left + (i as i64 % grid.columns) * f.w, grid.top + (i as i64 / grid.columns) * f.h);
        let used_rows = (chunk.len() as i64 + grid.columns - 1) / grid.columns;
        let right = grid.left + grid.columns * f.w;
        let bottom = grid.top + used_rows * f.h;
        let mut abs = Vec::new();
        // The bars, then the cut lines: drawings only, no text (the TS <Svg>).
        for (i, (_, bars)) in chunk.iter().enumerate() {
            let (l, t) = at(i);
            abs.push(Abs {
                left: pt(l as f64),
                width: pt(f.w as f64),
                top: Some(pt((t + rbars) as f64)),
                bottom: None,
                node: N::Bars { s: st(), w: pt(f.w as f64), h: pt(f.bars as f64), bars: bars.iter().map(|(x, w)| (pt(*x as f64), pt(*w as f64))).collect(), color: Rgb(0.0, 0.0, 0.0) },
            });
        }
        if paper != "roll" {
            let lw = pt(1.0);
            for c in 0..=grid.columns {
                let x = grid.left + c * f.w;
                abs.push(Abs { left: pt(x as f64), width: lw, top: Some(pt(grid.top as f64)), bottom: None, node: bx(st().h(pt((bottom - grid.top) as f64)).bl(lw, "#000000").dashed(), vec![]) });
            }
            for r in 0..=used_rows {
                let y = grid.top + r * f.h;
                abs.push(Abs { left: pt(grid.left as f64), width: pt((right - grid.left) as f64), top: Some(pt(y as f64)), bottom: None, node: bx(st().h(lw).bt(lw, "#000000").dashed(), vec![]) });
            }
        }
        for (i, (serial, _)) in chunk.iter().enumerate() {
            let (l, t) = at(i);
            let num_dots = ((f.number.0 as f64) * (14.0 / serial.len() as f64).min(1.0)).floor();
            let num_size = pt(num_dots);
            match text_width(&[Family::GeistMono], 500, num_size, serial) {
                Some(w) if w <= text_w * 0.97 => {}
                _ => return Err("sticker number wider than its line (react-pdf cuts it)".into()),
            }
            abs.push(Abs {
                left: pt((l + STICKER_PAD) as f64),
                width: text_w,
                top: Some(pt((t + rname) as f64)),
                bottom: None,
                node: tx(st().size(name_size).lh(f.name.1 as f32 / f.name.0 as f32).talign(TA::Center).weight(600), name.to_string()),
            });
            abs.push(Abs {
                left: pt((l + STICKER_PAD) as f64),
                width: text_w,
                top: Some(pt((t + rnum) as f64)),
                bottom: None,
                node: tx(st().size(num_size).lh(f.number.1 as f32 / f.number.0 as f32).talign(TA::Center).mono(), serial.clone()),
            });
        }
        pages.push(PageSpec { size: (pt(page_w), pt(page_h)), style: st().color("#000000").weight(600), kids: vec![], abs });
    }
    let bytes = render(stack(Family::Inter), &pages)?;
    Ok(Ok(no_print_scaling(bytes)?))
}

/// `serials.printStickers`: heavy('export'), `numbersToPrint` (marks the batches printed), the
/// sticker sheet. A write in the action catalogue: TS's activity row is written.
pub async fn print_stickers(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let raw_variant = i.uuid("variantId")?;
    if raw_variant.bytes().any(|b| b.is_ascii_uppercase()) {
        return Err(back("upper-case ids"));
    }
    let variant: Uuid = super::kit::id(&raw_variant)?;
    let serials_in = i
        .opt_arr("serials", 1, SERIAL_NUMBERS_MAX, |v| v.as_str().filter(|s| s.encode_utf16().count() <= 200).map(String::from))?
        .ok_or_else(|| back("input: serials (TS gives the Zod error)"))?;
    let size = i.opt_enum("size", &["40x20", "50x25", "75x50"])?.ok_or_else(|| back("input: size (TS gives the Zod error)"))?;
    let paper = i.opt_enum("paper", &["label", "roll", "a4"])?.ok_or_else(|| back("input: paper (TS gives the Zod error)"))?;
    if serials_in.iter().any(|s| !s.is_ascii()) {
        return Err(back("a non-ASCII serial (cleanSerial strips \\p{C}, JS upper-casing)"));
    }
    let store = ctx.scope.member.store_id;
    // `productOf`.
    let product = query_opt_c(
        ctx,
        r#"select "product"."title", "variant"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = $1 and "variant"."store_id" = $2)"#,
        &[&variant, &store],
    )
    .await?;
    let mut keys: Vec<String> = Vec::new();
    for s in &serials_in {
        let k = super::kit_writes_orders1::serial_key(s);
        if !keys.contains(&k) {
            keys.push(k);
        }
    }
    let rows = query_c(
        ctx,
        r#"select "serial_number"."serial_key", "serial_number"."serial", "serial_number"."batch_id" from "serial_number" inner join "serial_batch" on "serial_batch"."id" = "serial_number"."batch_id" where ("serial_number"."store_id" = $1 and "serial_batch"."variant_id" = $2 and "serial_number"."serial_key" = any($3))"#,
        &[&store, &variant, &keys],
    )
    .await?;
    let mut by_key: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut batches: Vec<Uuid> = Vec::new();
    for r in &rows {
        by_key.insert(r.get(0), r.get(1));
        let b: Uuid = r.get(2);
        if !batches.contains(&b) {
            batches.push(b);
        }
    }
    let serials: Vec<String> = keys.iter().filter_map(|k| by_key.get(k).cloned()).collect();
    // Decide everything before the heavy budget, so a hand-back never spends it.
    enum Plan {
        NoProduct,
        Missing,
        TooSmall(String),
        Print(Vec<u8>, String),
    }
    let plan = match &product {
        None => Plan::NoProduct,
        Some(_) if serials.is_empty() || serials.len() < keys.len() => Plan::Missing,
        Some(p) => {
            let title: String = p.get(0);
            let vt: Option<String> = p.get(1);
            let f = sticker_face(&size).ok_or_else(|| back("unknown sticker size"))?;
            let name = sticker_name(&title, vt.as_deref(), &f);
            match sticker_pdf(&name, &serials, &size, &paper).map_err(|e| back(format!("sticker PDF: {e}")))? {
                Ok(bytes) => Plan::Print(bytes, format!("stickers-{}-{}.pdf", serials[0], day_key_now())),
                Err(serial) => Plan::TooSmall(serial),
            }
        }
    };
    super::heavy::heavy(ctx, "export").await?;
    let (bytes, file_name) = match plan {
        Plan::NoProduct => return Err(super::kit_writes_orders1::serial_err("SERIAL_NOT_FOUND", "Product not found.", None)),
        Plan::Missing => return Err(super::kit_writes_orders1::serial_err("SERIAL_NOT_FOUND", "Some of these numbers were not made here.", None)),
        // TS updates the batches first, then the render throws and the call rolls back.
        Plan::TooSmall(s) => return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, format!("{s} is too long for this sticker. Choose a larger sticker.")))),
        Plan::Print(b, n) => (b, n),
    };
    super::exec_c(
        ctx,
        r#"update "serial_batch" set "sticker_size" = $1, "paper" = $2, "printed_at" = date_trunc('milliseconds', clock_timestamp()) where "serial_batch"."id" = any($3)"#,
        &[&size, &paper, &batches],
    )
    .await?;
    let out = V::obj().set("file", V::file(file_name, "application/pdf", bytes)).build();
    super::writes::record_change(ctx, "serials.printStickers", &i, &out).await;
    Ok(out)
}

// ---- companyContracts.pdf ----------------------------------------------------------------------

const C_INK: &str = "#18181b";
const C_MUTED: &str = "#71717a";
const C_RULE: &str = "#d4d4d8";
const SHORT_MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

/// `contractDay`: "31 Dec 2027" for a `YYYY-MM-DD` day.
fn contract_day(day: &str) -> Option<String> {
    let d = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    use chrono::Datelike;
    Some(format!("{} {} {}", d.day(), SHORT_MONTHS[d.month0() as usize], d.year()))
}

/// `contractTimeLabel` for IST and UTC stores: "19 Dec 2026, 10:42 am" (en-IN medium + short).
fn contract_time_label(at: DateTime<Utc>, tz: &str) -> Option<String> {
    use chrono::{Datelike, Timelike};
    let off = match tz {
        "Asia/Kolkata" | "Asia/Calcutta" => 330,
        "UTC" | "Etc/UTC" => 0,
        _ => return None,
    };
    let t = at.naive_utc() + Duration::minutes(off);
    let h = t.hour() % 12;
    let h = if h == 0 { 12 } else { h };
    Some(format!("{} {} {}, {}:{:02} {}", t.day(), SHORT_MONTHS[t.month0() as usize], t.year(), h, t.minute(), if t.hour() < 12 { "am" } else { "pm" }))
}

fn payment_label(terms: &str) -> String {
    match terms {
        "receipt" => "When the invoice is received".into(),
        "fulfillment" => "When the goods are sent".into(),
        t => match t.strip_prefix("net_").filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit())) {
            Some(d) => format!("Within {d} days of the invoice"),
            None => "As agreed".into(),
        },
    }
}

/// `contractBlocks`: (heading?, text).
fn contract_blocks(text: &str) -> Vec<(bool, String)> {
    let heading = regex::Regex::new(r"^\d{1,2}\.\s+\S.{0,78}$").expect("regex");
    let mut blocks: Vec<(bool, String)> = Vec::new();
    let mut open = false;
    let norm = text.replace("\r\n", "\n").replace('\r', "\n");
    for raw in norm.split('\n') {
        let line = js_trim_end(raw);
        let t = super::input::js_trim(line);
        if t.is_empty() {
            open = false;
        } else if heading.is_match(t) && !t.ends_with(['.', ';', ':', ',']) {
            blocks.push((true, t.to_string()));
            open = false;
        } else if open {
            if let Some(last) = blocks.last_mut() {
                last.1.push('\n');
                last.1.push_str(line);
            }
        } else {
            blocks.push((false, line.to_string()));
            open = true;
        }
    }
    blocks
}

/// `contractFilename(name, true)`.
fn contract_filename(name: &str) -> String {
    let mut base = String::new();
    let mut dash = false;
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            base.push(c);
            dash = false;
        } else if !dash {
            base.push('-');
            dash = true;
        }
    }
    let base: String = base.trim_matches('-').chars().take(80).collect();
    format!("{}-signed.pdf", if base.is_empty() { "contract" } else { &base })
}

fn s_of<'a>(v: &'a Value, k: &str) -> Result<&'a str, Out> {
    v.get(k).and_then(Value::as_str).ok_or_else(|| back(format!("contract snapshot: {k}")))
}
fn i_of(v: &Value, k: &str) -> Result<i64, Out> {
    v.get(k).and_then(Value::as_i64).ok_or_else(|| back(format!("contract snapshot: {k}")))
}
fn item_name(v: &Value) -> Result<String, Out> {
    let t = s_of(v, "title")?;
    Ok(match v.get("variantTitle").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        Some(vt) if !t.is_empty() => format!("{t} / {vt}"),
        Some(vt) => vt.to_string(),
        None => t.to_string(),
    })
}

/// `formatMoney(paise)` in rupees: no decimals for a whole amount ("₹1,500", "₹1,500.01").
fn contract_money(paise: i64) -> String {
    if paise % 100 != 0 {
        return super::pdf_docs::rupees(paise);
    }
    let whole = super::askai_kit::group_en_in(&(paise.unsigned_abs() / 100).to_string());
    if paise < 0 { format!("-₹{whole}") } else { format!("₹{whole}") }
}

fn c_row(cells: Vec<(String, f32, bool)>, head: bool) -> N {
    let kids = cells
        .into_iter()
        .map(|(t, w, right)| {
            let mut s = st().wp(w).color(if head { C_MUTED } else { C_INK });
            s = if right { s.talign(TA::Right) } else { s.pr(8.0) };
            tx(s, t)
        })
        .collect();
    bx(st().row().pad2(5.0, 0.0).bb(0.5, C_RULE).nowrap(), kids)
}
fn c_heading(t: String) -> N {
    tx(st().size(11.0).weight(600).mt(18.0).mb(6.0), t)
}
fn c_pair(label: &str, value: String) -> N {
    bx(st().row().mb(2.0), vec![tx(st().w(80.0).color(C_MUTED), label), tx(st().flex(1.0), value)])
}

/// The signed contract on A4 (contract-pdf.tsx), broken into pages like react-pdf: the price
/// list starts a new page past 12 rows (`break`), the draft order moves whole up to 15 lines
/// (`wrap`), and the footer prints "Page x of y" on every page. Err = hand back.
fn contract_pdf(s: &Value, sha: Option<&str>, signed_name: &str, at_label: &str, ip: Option<&str>, device: Option<&str>) -> Result<Vec<u8>, Out> {
    let page = contract_page(s, sha, signed_name, at_label, ip, device)?;
    render(stack(Family::Inter), &[page]).map_err(|e| back(format!("contract PDF: {e}")))
}

/// contract-pdf.tsx's `<Page>`.
fn contract_page(s: &Value, sha: Option<&str>, signed_name: &str, at_label: &str, ip: Option<&str>, device: Option<&str>) -> Result<PageSpec, Out> {
    let name = s_of(s, "name")?;
    let store_name = s_of(s, "storeName")?;
    let company = s_of(s, "companyName")?;
    let text = s_of(s, "text")?;
    let starts = contract_day(s_of(s, "startsOn")?).ok_or_else(|| back("contract snapshot: startsOn"))?;
    let ends = match s.get("endsOn") {
        Some(Value::String(e)) if !e.is_empty() => contract_day(e).ok_or_else(|| back("contract snapshot: endsOn"))?,
        _ => "No end date".into(),
    };
    let price_list = s.get("priceList").filter(|v| !v.is_null());
    let draft = s.get("draftOrder").filter(|v| !v.is_null());
    let mut summary = vec![("Between", format!("{store_name} and {company}")), ("Payment", payment_label(s_of(s, "paymentTerms")?))];
    if let Some(p) = price_list {
        summary.push(("Prices", s_of(p, "name")?.to_string()));
    }
    if let Some(d) = draft {
        summary.push(("Order", format!("Draft order #{}", s_of(d, "ref")?)));
    }
    summary.push(("Starts", starts));
    summary.push(("Ends", ends));
    let mut kids = vec![tx(st().size(20.0).lh(1.2).weight(600).mb(14.0), name)];
    for (l, v) in summary {
        kids.push(c_pair(l, v));
    }
    kids.push(bx(st().bb(0.5, C_RULE).mt(12.0), vec![]));
    for (h, t) in contract_blocks(text) {
        kids.push(if h { c_heading(t) } else { tx(st().mt(6.0), t) });
    }
    let mut proof = vec![
        c_pair("Signed by", signed_name.to_string()),
        c_pair("For", company.to_string()),
        c_pair("Signed on", at_label.to_string()),
        c_pair("Agreed", "Ticked \"I have read this contract and agree to it\"".into()),
    ];
    if let Some(ip) = ip.filter(|x| !x.is_empty()) {
        proof.push(c_pair("Internet address", ip.to_string()));
    }
    if let Some(d) = device.filter(|x| !x.is_empty()) {
        proof.push(c_pair("Device", d.to_string()));
    }
    let mut sig = vec![tx(st().size(11.0).weight(600).mb(6.0), "Signature"), bx(st().w(240.0).bb(0.5, C_INK).mb(8.0), vec![bx(st().h(80.0), vec![])])];
    sig.extend(proof);
    kids.push(bx(st().mt(26.0).nowrap(), sig));
    if let Some(p) = price_list {
        let prices = p.get("prices").and_then(Value::as_array).ok_or_else(|| back("contract snapshot: prices"))?;
        let mut b = vec![c_heading(format!("Price list: {}", s_of(p, "name")?)), c_row(vec![("Product".into(), 60.0, false), ("SKU".into(), 22.0, false), ("Price".into(), 18.0, true)], true)];
        for x in prices {
            let sku = x.get("sku").and_then(Value::as_str).unwrap_or("").to_string();
            b.push(c_row(vec![(item_name(x)?, 60.0, false), (sku, 22.0, false), (contract_money(i_of(x, "pricePaise")?), 18.0, true)], false));
        }
        kids.push(bx(st().brk(prices.len() > 12), b));
    }
    if let Some(d) = draft {
        let lines = d.get("lines").and_then(Value::as_array).ok_or_else(|| back("contract snapshot: lines"))?;
        let mut b = vec![c_heading(format!("Draft order #{}", s_of(d, "ref")?)), c_row(vec![("Product".into(), 60.0, false), ("Qty".into(), 12.0, false), ("Amount".into(), 28.0, true)], true)];
        for l in lines {
            let q = i_of(l, "quantity")?;
            b.push(c_row(vec![(item_name(l)?, 60.0, false), (q.to_string(), 12.0, false), (contract_money(q * i_of(l, "unitPricePaise")?), 28.0, true)], false));
        }
        b.push(c_row(vec![("Total".into(), 72.0, false), (contract_money(i_of(d, "totalPaise")?), 28.0, true)], false));
        kids.push(bx(st().wrap_if(lines.len() > 15), b));
    }
    let footer = [sha.filter(|x| !x.is_empty()).map(|x| format!("Copy {x}")), Some("Page {{page}} of {{pages}}".to_string())].into_iter().flatten().collect::<Vec<_>>().join("   ·   ");
    let w = 595.28;
    let page = PageSpec {
        size: (w, 841.89),
        style: st().pad2(48.0, 52.0).pb(56.0).size(9.0).lh(1.45).color(C_INK),
        kids,
        abs: vec![Abs { left: 52.0, width: w - 104.0, top: Some(806.0), bottom: None, node: tx(st().lh(1.0).size(6.5).color(C_MUTED).fixed().dynamic(), footer) }],
    };
    Ok(page)
}

/// `companyContracts.pdf` after fin_companies.rs's refusals (contracts on, the contract signed):
/// heavy('bulk') ran first in TS, so it is spent once the PDF is drawn.
pub(super) async fn signed_contract_pdf(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let row = query_opt_c(
        ctx,
        r#"select "company_contract"."name", "company_contract"."snapshot", "company_contract"."snapshot_sha256", "company_contract"."signed_name", "company_contract"."signature", "company_contract"."signed_at", "company_contract"."signed_ip", "company_contract"."signed_user_agent", (select "timezone" from "store" where "store"."id" = $2) from "company_contract" inner join "company" on "company"."id" = "company_contract"."company_id" where "company_contract"."id" = $1 and "company_contract"."status" = 'signed'"#,
        &[&id, &ctx.scope.member.store_id],
    )
    .await?;
    let row = row.ok_or_else(|| back("contract row changed"))?;
    let name: String = row.get(0);
    let snapshot: Option<Value> = row.get(1);
    let signature: Option<Value> = row.get(4);
    let signed_at: Option<DateTime<Utc>> = row.get(5);
    let (Some(snapshot), Some(_), Some(at)) = (snapshot.filter(|v| !v.is_null()), signature.filter(|v| !v.is_null()), signed_at) else {
        super::heavy::heavy(ctx, "bulk").await?;
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "This contract is not signed yet")));
    };
    let tz: Option<String> = row.get(8);
    let label = contract_time_label(at, tz.as_deref().unwrap_or("Asia/Kolkata")).ok_or_else(|| back("a store time zone other than IST/UTC"))?;
    let sha: Option<String> = row.get(2);
    let signed_name: Option<String> = row.get(3);
    let ip: Option<String> = row.get(6);
    let ua: Option<String> = row.get(7);
    let bytes = contract_pdf(&snapshot, sha.as_deref(), signed_name.as_deref().unwrap_or(""), &label, ip.as_deref(), ua.as_deref())?;
    super::heavy::heavy(ctx, "bulk").await?;
    Ok(V::file(contract_filename(&name), "application/pdf", bytes))
}

// ---- shipments.label / labelSheet ------------------------------------------------------------------

fn label_key(store: Uuid, shipment: &str) -> String {
    format!("stores/{store}/private/shipping-labels/{shipment}.pdf")
}
fn stored_label_url(id: &str) -> String {
    format!("/api/shipments/{id}/label")
}
/// `isKeyedLabelUrl`: /^https:\/\/[^/]*delhivery\.com\/api\/p\/packing_slip/i.
fn keyed_label_url(u: &str) -> bool {
    let l = u.to_ascii_lowercase();
    let Some(rest) = l.strip_prefix("https://") else { return false };
    let host_end = rest.find('/').unwrap_or(rest.len());
    let host = &rest[..host_end];
    // `[^/]*delhivery\.com` then the path, right after the host part the regex matched.
    host.ends_with("delhivery.com") && rest[host_end..].starts_with("/api/p/packing_slip")
}

/// `labelOnDemand`: couriers whose label is fetched when printed (RapidShyp).
fn label_on_demand(provider: &str) -> bool {
    provider == "rapidshyp"
}

/// `fetchPublicLabel(url)`: the courier's public label link through the SSRF guard (15 s, 10 MB,
/// three redirects). Ok(Err(..)) is the error TS throws with its words ("Label link answered
/// 404", "Label file too large"); a network failure or a blocked address hands back, since JS's
/// error text cannot be matched.
async fn public_label(url: &str) -> R<Result<Vec<u8>, super::courier_core::CourierErr>> {
    use super::courier_core::CourierErr;
    let opts = super::outside::Opts { headers: &[], timeout: std::time::Duration::from_millis(15_000), max_redirects: 3, allow_http: false };
    let f = super::outside::safe_send("GET", url, None, &opts).await.map_err(|_| back("public label link: fetch failed or blocked (JS error text)"))?;
    if !(200..300).contains(&f.status) {
        return Ok(Err(CourierErr::Plain(format!("Label link answered {}", f.status))));
    }
    Ok(match super::outside::read_capped(f, 10 * 1024 * 1024).await {
        Some(b) => Ok(b),
        None => Err(CourierErr::Plain("Label file too large".into())),
    })
}

/// `staffLabelMessage`: the order number staff know instead of the waybill.
fn staff_label_message(message: &str, waybill: &str, number: i64) -> String {
    let awb = format!("AWB {waybill}");
    if message.contains(&awb) {
        message.replace(&awb, &format!("#{number} ({awb})"))
    } else {
        message.replace(waybill, &format!("#{number}"))
    }
}

/// `shipments.label` (`shipmentLabelFile`) once courier_flows3 found the shipment: the stored
/// copy, else the courier's `getLabel` with the store's saved key, else (RapidShyp) the public
/// link kept from booking; a courier refusal is TS's 400 with the order number in its words.
pub(super) async fn shipment_label_file(ctx: &Ctx<'_>, raw_id: &str) -> R<V> {
    use super::courier_core::{self as cc, CourierErr};
    let id: Uuid = super::kit::id(raw_id)?;
    // `select().from(shipment).where(eq(shipment.id, id))`: the store comes from RLS, as in TS.
    let row = query_opt_c(ctx, r#"select "provider", "waybill", "provider_ref", "label_url", "order_id" from "shipment" where "shipment"."id" = $1"#, &[&id]).await?;
    let not_found = || Out::Err(RpcError::new("NOT_FOUND", 404, "No label on file for this shipment."));
    let Some(row) = row else { return Err(not_found()) };
    let file = |b: Vec<u8>| V::file(format!("label-{raw_id}.pdf"), "application/pdf", b);
    let provider_id: String = row.get(0);
    let waybill: String = row.get(1);
    let provider_ref: Option<String> = row.get(2);
    let saved: Option<String> = row.get(3);
    let order_id: Option<Uuid> = row.get(4);
    let storage = super::storage::provider_for(ctx).await?;
    // `if (stored) return stored`: an empty file is still a Uint8Array, so it is returned too.
    if let Some(bytes) = storage.get(&label_key(ctx.scope.member.store_id, raw_id)).await? {
        return Ok(file(bytes));
    }
    let Some(provider) = cc::connected(ctx, &provider_id).await? else { return Err(not_found()) };
    if !provider.has("getLabel") {
        return Err(not_found());
    }
    let cref = serde_json::json!({ "waybill": waybill, "providerRef": provider_ref });
    let err = match provider.get_label(&waybill, Some(&cref)).await {
        Ok(b) => return Ok(file(b)),
        Err(CourierErr::Port(why)) => return Err(back(why)),
        Err(e) => e,
    };
    if let Some(s) = saved.as_deref().filter(|s| label_on_demand(&provider_id) && s.starts_with("https://") && !keyed_label_url(s)) {
        // `fetchPublicLabel(saved).catch(() => null)`: any failure is just no file.
        if let Ok(Ok(b)) = public_label(s).await {
            return Ok(file(b));
        }
    }
    match err {
        CourierErr::Courier { kind, provider, message, status, detail, reason } if message.contains(&waybill) => {
            let number = match order_id {
                Some(o) => query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&o]).await?.map(|r| r.get::<_, i32>(0) as i64),
                None => None,
            };
            let message = match number {
                Some(n) => staff_label_message(&message, &waybill, n),
                None => message,
            };
            Err(cc::to_rpc(CourierErr::Courier { kind, provider, message, status, detail, reason }))
        }
        // An ordinary Error re-thrown by `courierToRpc`: TS answers 500.
        CourierErr::Plain(_) => Err(back("shipments.label: a plain error from getLabel (TS answers 500)")),
        e => Err(cc::to_rpc(e)),
    }
}

const PT_PER_MM: f64 = 72.0 / 25.4;

/// One label page ready to embed: its page dictionary id in the merged document, the
/// `embedPage` bounding box (left, bottom, right, top) and the page's content bytes.
struct Embed {
    resources: Option<lopdf::Object>,
    content: Vec<u8>,
    bbox: (f64, f64, f64, f64),
}

/// `mergeLabelSheet(files, format)` for the fitted papers (`a4x4`, `thermal4x6`,
/// `thermal100x150`): every drawn page embedded as a Form XObject (pdf-lib's `embedPages`: the
/// thermal papers with the box trimmed to the drawing, A4 with `fullPageBoundingBox`, which is
/// the MediaBox's size from 0,0 even when the MediaBox starts elsewhere) and placed by
/// `layoutLabelPages`. Ok((pdf, unreadable indexes)); Err(reason) hands back.
fn fitted_label_sheet(files: &[Vec<u8>], format: &str) -> Result<(Option<Vec<u8>>, Vec<usize>), String> {
    use super::files5_pdfbounds as pb;
    use lopdf::{Dictionary, Document, Object, Stream};
    let trim = format.starts_with("thermal");
    let mut out = Document::with_version("1.7");
    let pages_id = out.new_object_id();
    let mut sources: Vec<(lopdf::ObjectId, f64, f64)> = Vec::new();
    let mut unreadable = Vec::new();
    for (fi, bytes) in files.iter().enumerate() {
        let mut src = match Document::load_mem(bytes) {
            Ok(d) => d,
            // pdf-lib finds no catalog in a file with no object at all either: unreadable there too.
            Err(_) if !bytes.windows(3).any(|w| w == b"obj") => {
                unreadable.push(fi);
                continue;
            }
            Err(e) => return Err(format!("a label lopdf cannot read (pdf-lib may): {e}")),
        };
        if src.trailer.get(b"Encrypt").is_ok() {
            return Err("an encrypted label (pdf-lib loads it with ignoreEncryption)".into());
        }
        src.renumber_objects_with(out.max_id + 1);
        let page_ids: Vec<lopdf::ObjectId> = src.get_pages().values().copied().collect();
        let mut embeds: Vec<Embed> = Vec::new();
        let mut bad = false;
        for pid in page_ids {
            let dict = src.get_dictionary(pid).map_err(|e| format!("page: {e}"))?.clone();
            // `p.node.Contents() !== undefined`.
            if dict.get(b"Contents").is_err() {
                continue;
            }
            // `embedPages` decodes every content stream; a filter pdf-lib cannot decode throws.
            if !pb::page_streams_decodable(&src, &dict)? {
                bad = true;
                break;
            }
            let bbox = if trim {
                let crop = match pb::page_box(&src, &dict, b"CropBox")? {
                    Some(c) => Some(c),
                    None => pb::page_box(&src, &dict, b"MediaBox")?,
                };
                // No MediaBox: `getMediaBox()` reads `.asRectangle()` of undefined and throws.
                let Some(crop) = crop else {
                    bad = true;
                    break;
                };
                let content = pb::label_content_bounds(&src, &dict, crop)?;
                let b = pb::trim_to_content(crop, content);
                (b.0, b.1, b.0 + b.2, b.1 + b.3)
            } else {
                let Some(m) = pb::page_box(&src, &dict, b"MediaBox")? else {
                    bad = true;
                    break;
                };
                (0.0, 0.0, m.2, m.3)
            };
            let resources = pb::inherited(&src, &dict, b"Resources").cloned();
            embeds.push(Embed { resources, content: src.get_page_content(pid), bbox });
        }
        if bad || embeds.is_empty() {
            // TS: `throw new Error('No label page')` or the embed throws; caught as unreadable.
            unreadable.push(fi);
            continue;
        }
        out.max_id = out.max_id.max(src.max_id);
        for (k, v) in std::mem::take(&mut src.objects) {
            out.objects.insert(k, v);
        }
        for e in embeds {
            let (l, b, r, t) = e.bbox;
            let mut fd = Dictionary::new();
            fd.set("Type", Object::Name(b"XObject".to_vec()));
            fd.set("Subtype", Object::Name(b"Form".to_vec()));
            fd.set("BBox", Object::Array(vec![Object::Real(l), Object::Real(b), Object::Real(r), Object::Real(t)]));
            fd.set("Matrix", Object::Array(vec![Object::Integer(1), Object::Integer(0), Object::Integer(0), Object::Integer(1), Object::Real(-l), Object::Real(-b)]));
            if let Some(res) = e.resources {
                fd.set("Resources", res);
            }
            let id = out.add_object(Stream::new(fd, e.content));
            sources.push((id, r - l, t - b));
        }
    }
    if sources.is_empty() {
        return Ok((None, unreadable));
    }
    // `labelSheetSize` + `sheetCells`.
    let mm = |n: f64| n * PT_PER_MM;
    let (sheet_w, sheet_h, cells): (f64, f64, Vec<(f64, f64, f64, f64)>) = match format {
        "a4x4" => {
            let (a4w, a4h) = (mm(210.0), mm(297.0));
            let (margin, gap) = (mm(5.0), mm(5.0));
            let cw = (a4w - 2.0 * margin - gap) / 2.0;
            let ch = (a4h - 2.0 * margin - gap) / 2.0;
            let mut cells = Vec::new();
            for row in 0..2 {
                for col in 0..2 {
                    cells.push((margin + col as f64 * (cw + gap), a4h - margin - (row + 1) as f64 * ch - row as f64 * gap, cw, ch));
                }
            }
            (a4w, a4h, cells)
        }
        _ => {
            let (w, h) = if format == "thermal100x150" { (mm(100.0), mm(150.0)) } else { (mm(101.6), mm(152.4)) };
            let m = mm(2.0);
            (w, h, vec![(m, m, w - 2.0 * m, h - 2.0 * m)])
        }
    };
    let per = cells.len();
    let sheets = sources.len().div_ceil(per);
    let mut kids = Vec::new();
    for s in 0..sheets {
        let mut ops = String::new();
        let mut xo = Dictionary::new();
        for (j, (id, w, h)) in sources.iter().enumerate().skip(s * per).take(per) {
            // `fitInBox`.
            let (bx_, by_, cw, ch) = cells[j % per];
            let upright = (cw / w).min(ch / h);
            let turned = (cw / h).min(ch / w);
            let rotate = turned > upright + 1e-9;
            let scale = if rotate { turned } else { upright };
            let fw = if rotate { h } else { w } * scale;
            let fh = if rotate { w } else { h } * scale;
            let x = bx_ + (cw - fw) / 2.0;
            let y = by_ + (ch - fh) / 2.0;
            let x = if rotate { x + fw } else { x };
            let name = format!("EmbeddedPdfPage-{j}");
            let rot = if rotate { "0 1 -1 0 0 0 cm " } else { "" };
            ops.push_str(&format!("q 1 0 0 1 {x:.4} {y:.4} cm {rot}{scale:.6} 0 0 {scale:.6} 0 0 cm /{name} Do Q\n"));
            xo.set(name, Object::Reference(*id));
        }
        let mut res = Dictionary::new();
        res.set("XObject", Object::Dictionary(xo));
        let content_id = out.add_object(Stream::new(Dictionary::new(), ops.into_bytes()));
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Page".to_vec()));
        d.set("Parent", Object::Reference(pages_id));
        d.set("MediaBox", Object::Array(vec![Object::Integer(0), Object::Integer(0), Object::Real(sheet_w), Object::Real(sheet_h)]));
        d.set("Contents", Object::Reference(content_id));
        d.set("Resources", Object::Dictionary(res));
        kids.push(Object::Reference(out.add_object(d)));
    }
    // Only the new page tree is reachable; drop the sources' own catalogs and page trees.
    out.objects.retain(|_, o| {
        let ty = o.as_dict().ok().and_then(|d| d.get(b"Type").ok()).and_then(|t| t.as_name().ok()).map(|n| n.to_vec());
        !matches!(ty.as_deref(), Some(b"Catalog") | Some(b"Pages"))
    });
    let mut tree = Dictionary::new();
    tree.set("Type", Object::Name(b"Pages".to_vec()));
    tree.set("Count", Object::Integer(kids.len() as i64));
    tree.set("Kids", Object::Array(kids));
    out.objects.insert(pages_id, Object::Dictionary(tree));
    let mut cat = Dictionary::new();
    cat.set("Type", Object::Name(b"Catalog".to_vec()));
    cat.set("Pages", Object::Reference(pages_id));
    let cat_id = out.add_object(cat);
    out.trailer.set("Root", Object::Reference(cat_id));
    let mut buf = Vec::new();
    out.save_to(&mut buf).map_err(|e| format!("save: {e}"))?;
    Ok((Some(buf), unreadable))
}

/// `NOT_READY` and `notReady`: the courier's "no label for it yet".
fn not_ready(e: &super::courier_core::CourierErr) -> bool {
    use super::courier_core::CourierErr;
    let re = regex::Regex::new(r"(?i)\bno label\b|label (?:is )?not (?:yet )?(?:ready|generated|available)").expect("regex");
    match e {
        CourierErr::Courier { detail, message, .. } => detail.as_ref().and_then(|d| d.get("code")).and_then(Value::as_str) == Some("label_not_ready") || re.is_match(message),
        CourierErr::Plain(m) => re.is_match(m),
        CourierErr::Port(_) => false,
    }
}
/// `retryable`: worth one more try after 1.5 s.
fn retryable(e: &super::courier_core::CourierErr) -> bool {
    use super::courier_core::{CourierErr, Kind};
    not_ready(e) || matches!(e, CourierErr::Courier { kind: Kind::Timeout | Kind::Unavailable | Kind::RateLimited, .. })
}

/// One row of `printLabelSheet`'s query.
struct LabelRow {
    id: String,
    provider: String,
    waybill: String,
    provider_ref: Option<String>,
    saved: Option<String>,
    url: String,
}

/// `printLabelSheet`'s `read(row)`: Ok(None) when the courier has none, Ok(Err) what TS throws.
async fn read_label(ctx: &Ctx<'_>, storage: &super::storage::Provider, row: &LabelRow) -> R<Result<Option<Vec<u8>>, super::courier_core::CourierErr>> {
    use super::courier_core::{self as cc, CourierErr};
    if row.url == stored_label_url(&row.id) || keyed_label_url(&row.url) {
        if let Some(b) = storage.get(&label_key(ctx.scope.member.store_id, &row.id)).await? {
            return Ok(Ok(Some(b)));
        }
        let Some(provider) = cc::connected(ctx, &row.provider).await? else { return Ok(Ok(None)) };
        if !provider.has("getLabel") {
            return Ok(Ok(None));
        }
        let fallback = row.saved.as_deref().filter(|s| s.starts_with("https://") && !keyed_label_url(s));
        let cref = serde_json::json!({ "waybill": row.waybill, "providerRef": row.provider_ref });
        return match provider.get_label(&row.waybill, Some(&cref)).await {
            Ok(b) => Ok(Ok(Some(b))),
            Err(CourierErr::Port(why)) => Err(back(why)),
            Err(e) => match fallback {
                Some(f) if label_on_demand(&row.provider) => Ok(public_label(f).await?.map(Some)),
                _ => Ok(Err(e)),
            },
        };
    }
    Ok(public_label(&row.url).await?.map(Some))
}

/// `shipments.labelSheet` (`printLabelSheet` + `collectLabelFiles` + `mergeLabelSheet`): the
/// store's shipments, each label from the stored copy, the courier's `getLabel`, or the public
/// link (a timeout, busy courier or label not ready asked once more after 1.5 s), joined as
/// `original` (pages copied), `a4x4`, or a thermal paper with each label trimmed to its drawing.
/// A read (READ_PATHS): no activity row. TS spends heavy('export') before reading; here every
/// label is read first (reads only) so that a hand-back never spends the budget twice.
pub async fn label_sheet(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::courier_core as cc;
    i.object(false)?;
    let ids = i.opt_arr("ids", 1, 100, super::input::uuid_item)?.ok_or_else(|| back("input: ids (TS gives the Zod error)"))?;
    let format = i.opt_enum("format", &["thermal4x6", "thermal100x150", "a4x4", "original"])?.ok_or_else(|| back("input: format (TS gives the Zod error)"))?;
    if ids.iter().any(|s| s.bytes().any(|b| b.is_ascii_uppercase())) {
        return Err(back("upper-case ids"));
    }
    let store = ctx.scope.member.store_id;
    let mut unique: Vec<String> = Vec::new();
    for id in ids {
        if !unique.contains(&id) {
            unique.push(id);
        }
    }
    let uuids: Vec<Uuid> = unique.iter().map(|s| super::kit::id(s)).collect::<R<_>>()?;
    let rows = query_c(
        ctx,
        r#"select "shipment"."id"::text, "order"."number", "shipment"."status", "shipment"."provider", "shipment"."label_url", "shipment"."waybill", "shipment"."provider_ref" from "shipment" left join "order" on "order"."id" = "shipment"."order_id" where ("shipment"."store_id" = $1 and "shipment"."id" = any($2))"#,
        &[&store, &uuids],
    )
    .await?;
    let registry = super::orders_get::Registry(super::kit::installed(ctx).await?);
    let courier_of = |provider: &str| -> R<String> { registry.get(provider).map(|(l, _)| l.to_string()).ok_or_else(|| back("courier name of an app not connected (catalogue name)")) };
    let storage = super::storage::provider_for(ctx).await?;
    // (shipment id, order number, courier) of each file, in order.
    let mut files: Vec<(String, Option<i32>, String, Vec<u8>)> = Vec::new();
    let mut skipped: Vec<V> = Vec::new();
    for id in &unique {
        let Some(r) = rows.iter().find(|r| r.get::<_, String>(0) == *id) else {
            skipped.push(V::obj().set("shipmentId", id.as_str()).set("orderNumber", V::Null).set("reason", "not_found").build());
            continue;
        };
        let number: Option<i32> = r.get(1);
        let status: String = r.get(2);
        let provider: String = r.get(3);
        let saved: Option<String> = r.get(4);
        let courier = courier_of(&provider)?;
        let skip = |reason: &str, detail: Option<String>| -> V {
            let mut o = V::obj().set("shipmentId", id.as_str()).set("orderNumber", number.map(|n| V::I(n as i64)).unwrap_or(V::Null)).set("reason", reason).set("courier", courier.as_str());
            if let Some(d) = detail.filter(|d| !d.is_empty()) {
                o = o.set("detail", d);
            }
            o.build()
        };
        if status == "cancelled" {
            skipped.push(skip("cancelled", None));
            continue;
        }
        // `shipmentLabelUrl`.
        let url = if label_on_demand(&provider) {
            Some(stored_label_url(id))
        } else {
            saved.as_ref().map(|u| if keyed_label_url(u) { stored_label_url(id) } else { u.clone() })
        };
        let Some(url) = url else {
            skipped.push(skip("no_label", None));
            continue;
        };
        let row = LabelRow { id: id.clone(), provider: provider.clone(), waybill: r.get(5), provider_ref: r.get(6), saved, url };
        let got = match read_label(ctx, &storage, &row).await? {
            Err(e) if retryable(&e) => {
                tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                read_label(ctx, &storage, &row).await?
            }
            other => other,
        };
        match got {
            Ok(Some(b)) if !b.is_empty() => files.push((id.clone(), number, courier.clone(), b)),
            Ok(_) => skipped.push(skip("no_label", None)),
            Err(e) => {
                let reason = if not_ready(&e) { "no_label" } else { "failed" };
                skipped.push(skip(reason, Some(cc::describe_for_staff(&e))));
            }
        }
    }
    for (_, _, _, b) in &files {
        let png = b.starts_with(&[0x89, 0x50, 0x4e, 0x47]);
        let jpg = b.starts_with(&[0xff, 0xd8, 0xff]);
        if png || jpg {
            return Err(back("labelSheet: an image label (pdf-lib embeds it)"));
        }
    }
    let bytes: Vec<Vec<u8>> = files.iter().map(|f| f.3.clone()).collect();
    let (pdf, unreadable): (Option<Vec<u8>>, Vec<usize>) = if bytes.is_empty() {
        (None, vec![])
    } else if format == "original" {
        let mut bad = Vec::new();
        let mut good = Vec::new();
        let mut pages = 0usize;
        for (k, b) in bytes.iter().enumerate() {
            match lopdf::Document::load_mem(b) {
                Ok(d) if d.trailer.get(b"Encrypt").is_ok() => return Err(back("labelSheet: an encrypted label")),
                Ok(d) => {
                    pages += d.get_pages().len();
                    good.push(b.clone());
                }
                Err(_) if !b.windows(3).any(|w| w == b"obj") => bad.push(k),
                Err(_) => return Err(back("labelSheet: a label lopdf cannot read (pdf-lib may)")),
            }
        }
        // `if (out.getPageCount() === 0) return { pdf: null }`.
        let pdf = if pages == 0 { None } else { Some(super::files_out::merge_pdfs(&good)?) };
        (pdf, bad)
    } else {
        fitted_label_sheet(&bytes, &format).map_err(|e| back(format!("labelSheet {format}: {e}")))?
    };
    super::heavy::heavy(ctx, "export").await?;
    for k in &unreadable {
        let (sid, number, courier, _) = &files[*k];
        skipped.push(V::obj().set("shipmentId", sid.as_str()).set("orderNumber", number.map(|n| V::I(n as i64)).unwrap_or(V::Null)).set("reason", "unreadable").set("courier", courier.as_str()).build());
    }
    let printed = (files.len() - unreadable.len()) as i64;
    let file = match pdf {
        Some(b) => V::file(format!("labels-{}.pdf", day_key_now()), "application/pdf", b),
        None => V::Null,
    };
    Ok(V::obj().set("file", file).set("printed", printed).set("skipped", V::A(skipped)).build())
}

#[cfg(test)]
mod contract_tests {
    use super::*;
    use serde_json::json;

    fn snapshot(prices: usize, lines: usize) -> Value {
        let text = (1..=14).map(|i| format!("Clause {i}\nThe company buys the goods at the listed prices, term {i}.")).collect::<Vec<_>>().join("\n\n");
        json!({
            "name": "Supply contract", "storeName": "Parity Store", "companyName": "Acme Pvt Ltd", "text": text,
            "startsOn": "2026-12-01", "endsOn": null, "paymentTerms": "net_30",
            "priceList": { "name": "Wholesale", "prices": (0..prices).map(|i| json!({ "title": format!("Product {i:02}"), "variantTitle": null, "sku": format!("P{i}"), "pricePaise": 150000 })).collect::<Vec<_>>() },
            "draftOrder": if lines == 0 { Value::Null } else { json!({ "ref": "D12", "totalPaise": 100, "lines": (0..lines).map(|i| json!({ "title": format!("Line {i:02}"), "variantTitle": null, "quantity": 1, "unitPricePaise": 100 })).collect::<Vec<_>>() }) }
        })
    }

    fn texts(s: &Value) -> Vec<Vec<String>> {
        let page = contract_page(s, Some("abc123"), "Asha Rao", "18 Dec 2026, 3:45 pm", Some("10.0.0.1"), None).ok().unwrap();
        super::super::pdf_draw::page_texts(stack(Family::Inter), &[page]).unwrap()
    }

    #[test]
    fn a_thirty_row_price_list_starts_a_new_page_and_numbers_every_page() {
        let pages = texts(&snapshot(30, 0));
        let n = pages.len();
        assert!(n >= 2);
        for (i, p) in pages.iter().enumerate() {
            assert_eq!(p.last().cloned().unwrap_or_default(), format!("Copy abc123   ·   Page {} of {n}", i + 1));
        }
        let heading = pages.iter().position(|p| p.iter().any(|t| t == "Price list: Wholesale")).unwrap();
        // `break`: the heading is the first thing on its page.
        assert_eq!(pages[heading][0], "Price list: Wholesale");
        let rows: Vec<String> = pages.iter().flatten().filter(|t| t.starts_with("Product ")).cloned().collect();
        assert_eq!(rows, (0..30).map(|i| format!("Product {i:02}")).collect::<Vec<_>>());
        // The signature block moves whole.
        let sig: Vec<usize> = pages.iter().enumerate().filter(|(_, p)| p.iter().any(|t| t == "Signature" || t == "Signed by")).map(|(i, _)| i).collect();
        assert!(!sig.is_empty() && sig.windows(2).all(|w| w[0] == w[1]), "{sig:?}");
        let pdf = contract_pdf(&snapshot(30, 0), Some("abc123"), "Asha Rao", "18 Dec 2026, 3:45 pm", Some("10.0.0.1"), None).ok().unwrap();
        assert_eq!(lopdf::Document::load_mem(&pdf).unwrap().get_pages().len(), n);
    }

    /// The contract cases of `PDF_CMP_DIR/cases.json` drawn for a page-text compare with TS.
    #[test]
    #[ignore]
    fn write_contract_cases_for_ts_compare() {
        let Ok(dir) = std::env::var("PDF_CMP_DIR") else { return };
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/cases.json")).unwrap()).unwrap();
        for c in cases.iter().filter(|c| c["kind"] == "contract") {
            let name = c["name"].as_str().unwrap();
            let sh = &c["sheet"];
            let sg = &sh["signed"];
            let r = contract_pdf(&sh["snapshot"], sh["sha256"].as_str(), sg["name"].as_str().unwrap_or(""), sg["atLabel"].as_str().unwrap_or(""), sg["ip"].as_str(), sg["device"].as_str());
            let _ = std::fs::remove_file(format!("{dir}/out/{name}.pdf"));
            let _ = std::fs::remove_file(format!("{dir}/out/{name}.err"));
            match r {
                Ok(b) => std::fs::write(format!("{dir}/out/{name}.pdf"), b).unwrap(),
                Err(_) => std::fs::write(format!("{dir}/out/{name}.err"), "handed back").unwrap(),
            }
        }
    }

    #[test]
    fn a_short_draft_order_moves_whole() {
        let pages = texts(&snapshot(10, 12));
        let on: Vec<usize> = pages.iter().enumerate().filter(|(_, p)| p.iter().any(|t| t.starts_with("Line "))).map(|(i, _)| i).collect();
        assert!(on.windows(2).all(|w| w[0] == w[1]), "{on:?}");
    }
}
