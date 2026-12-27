//! The react-pdf documents drawn in Rust with pdf_draw.rs, one function per TS template, each a
//! copy of its JSX tree (same text in the same order, same boxes). The GSTR-3B page
//! (gstr3b-pdf.tsx) lives here; the bigger ones have their own files.
use super::pdf_draw::{bx, has_cjk, page, render_cjk, stack, st, tx, N};
use super::pdf_font::Family;
use serde_json::Value;

/// `formatRupees`: "₹1,23,456.78", "-₹5.00" (Intl en-IN, two decimals always).
pub(super) fn rupees(paise: i64) -> String {
    let body = amount(paise.abs());
    if paise < 0 { format!("-₹{body}") } else { format!("₹{body}") }
}

/// `formatAmount`: "1,23,456.78" (en-IN grouping), "-5.00".
pub(super) fn amount(paise: i64) -> String {
    let a = paise.unsigned_abs();
    let whole = super::askai_kit::group_en_in(&(a / 100).to_string());
    let s = format!("{whole}.{:02}", a % 100);
    if paise < 0 { format!("-{s}") } else { s }
}

pub(super) const MONTHS: [&str; 12] =
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/// `formatInZone(.., { month: 'long', year: 'numeric' })` of a `YYYY-MM` period: "September 2026".
pub(super) fn period_label(period: &str) -> Option<String> {
    let (y, m) = period.split_once('-')?;
    let m: usize = m.parse().ok()?;
    Some(format!("{} {y}", MONTHS.get(m.checked_sub(1)?)?))
}

const G_MUTED: &str = "#71717a";
const G_RULE: &str = "#d4d4d8";

fn g_row(cells: &[String], widths: &[f32], head: bool) -> N {
    let kids = cells
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let mut s = st().wp(*widths.get(i).unwrap_or(&10.0)).size(if head { 7.0 } else { 7.5 }).color(if head { G_MUTED } else { "#18181b" });
            if i > 0 {
                s = s.right();
            }
            tx(s, c.clone())
        })
        .collect();
    bx(st().row().pad2(8.0, 12.0).bb(0.5, G_RULE).nowrap(), kids)
}

/// `Gstr3bPdf`: 3.1 and 3.2 on one A4 page. `b` is the `gstr3b` object the summary returns.
pub(super) fn gstr3b(b: &Value, gstin: &str, legal_name: &str, period: &str, state: impl Fn(&str) -> String) -> Result<Vec<u8>, String> {
    let label = period_label(period).ok_or("period")?;
    let p = |r: &Value, k: &str| rupees(r[k].as_i64().unwrap_or(0));
    let line = |l: &str, r: &Value| -> Vec<String> {
        vec![l.to_string(), p(r, "taxablePaise"), p(r, "igstPaise"), p(r, "cgstPaise"), p(r, "sgstPaise"), p(r, "cessPaise")]
    };
    let w31 = [40.0, 12.0, 12.0, 12.0, 12.0, 12.0];
    let cell = || st().pad2(8.0, 12.0);
    let mut kids = vec![
        bx(
            cell().bb(0.5, G_RULE),
            vec![
                tx(st().size(7.5).color(G_MUTED), "GSTR-3B outward supplies"),
                tx(st().size(18.0).weight(600), label),
                tx(st().mt(4.0), format!("{legal_name} · GSTIN {gstin}")),
            ],
        ),
        tx(cell().weight(600).mt(8.0), "3.1 Details of outward supplies and inward supplies liable to reverse charge"),
        g_row(&["Nature of supplies", "Taxable value", "Integrated", "Central", "State/UT", "Cess"].map(String::from), &w31, true),
        g_row(&line("(a) Outward taxable supplies", &b["outwardTaxable"]), &w31, false),
        g_row(&line("(b) Zero rated (exports)", &b["zeroRated"]), &w31, false),
        g_row(&line("(c) Nil rated, exempted", &b["nilExempt"]), &w31, false),
        tx(cell().weight(600).mt(12.0), "3.2 Inter-state supplies to unregistered persons"),
        g_row(&["Place of supply", "Taxable value", "Integrated tax"].map(String::from), &[52.0, 24.0, 24.0], true),
    ];
    let un = b["unregisteredInterState"].as_array().cloned().unwrap_or_default();
    if un.is_empty() {
        kids.push(tx(cell().color(G_MUTED), "None this month."));
    }
    for r in &un {
        let pos = r["pos"].as_str().unwrap_or("");
        kids.push(g_row(&[format!("{pos}-{}", state(pos)), p(r, "taxablePaise"), p(r, "igstPaise")], &[52.0, 24.0, 24.0], false));
    }
    kids.push(tx(
        cell().mt(16.0).size(7.0).color(G_MUTED),
        "Worked out from the invoices and credit notes issued in the month. Input tax credit (Table 4) is not included: purchase GST is not recorded in the store; take it from your GSTR-2B.",
    ));
    // `fontStack('inter', sheet.legalName)`: only the legal name decides Noto Sans SC.
    render_cjk(stack(Family::Inter), has_cjk(legal_name), &[page((595.28, 841.89), st().size(8.0).color("#18181b").pad(24.0), kids)])
}
