//! `purchaseOrders.pdf`: the purchase order a store sends its supplier
//! (core inventory/purchase-order-sheet.ts `loadPurchaseOrderSheet` + invoices
//! purchase-order/purchase-order-pdf.tsx), drawn by pdf_draw.rs. A read in the action catalogue
//! ('pdf'): no activity row. `heavy('bulk')` runs before the input in TS, so every answer after
//! a valid id spends it; a hand-back happens before it.
use super::pdf_draw::{bx, page, render, stack, st, tx, Al, Just, N, TA};
use super::pdf_font::Family;
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, V};
use crate::{konst, Ctx};
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;
use uuid::Uuid;

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// `gstState(code)?.name`.
pub(super) fn state_name(code: &str) -> Option<String> {
    let c = code.trim().to_uppercase();
    if c.is_empty() {
        return None;
    }
    let has_gst = konst!("gst_state_by_code").as_object()?.values().any(|v| v.as_str() == Some(c.as_str()));
    let name = konst!("indian_state_names").get(&c).and_then(Value::as_str)?;
    has_gst.then(|| name.to_string())
}

/// `addressLines`: street lines, then "City, State, PIN"; blanks dropped.
pub(super) fn address_lines(line1: &str, line2: &str, city: &str, state: Option<&str>, pin: &str) -> Vec<String> {
    let st_name = state.map(|s| state_name(s).unwrap_or_else(|| s.to_string()));
    let city_line = [Some(city.to_string()), st_name, Some(pin.to_string())].into_iter().flatten().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ");
    [line1.to_string(), line2.to_string(), city_line].into_iter().filter(|l| !l.trim().is_empty()).collect()
}

/// A zod `z.object({ k: z.string().trim().max(n).default('') .. })` read; None when it fails
/// (a key that is not a string, too long, or a bad PIN), as `safeParse` does.
pub(super) fn addr_fields(v: &Value, keys: &[(&str, usize)]) -> Option<Vec<String>> {
    let o = match v {
        Value::Object(o) => o,
        _ => return None,
    };
    let mut out = Vec::new();
    for (k, max) in keys {
        let s = match o.get(*k) {
            None => String::new(),
            Some(Value::String(s)) => super::input::js_trim(s).to_string(),
            Some(_) => return None,
        };
        if s.encode_utf16().count() > *max {
            return None;
        }
        if *k == "pincode" && !s.is_empty() && !(s.len() == 6 && s.bytes().all(|b| b.is_ascii_digit()) && !s.starts_with('0')) {
            return None;
        }
        out.push(s);
    }
    Some(out)
}

/// A name and address block.
pub(super) struct Party {
    pub name: String,
    pub gstin: Option<String>,
    pub address: Vec<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
}

struct Line {
    title: String,
    sku: Option<String>,
    hsn: Option<String>,
    qty: i64,
    unit: i64,
    total: i64,
}

/// `PURCHASE_CURRENCIES` minor digits.
fn digits(c: &str) -> u32 {
    if c == "JPY" { 0 } else { 2 }
}

/// `formatPurchaseAmount`: "₹1,234.00", "USD 1,234.50", "JPY 12,000" (en-IN grouping).
fn po_amount(minor: i64, currency: &str) -> String {
    let d = digits(currency);
    let a = minor.unsigned_abs();
    let div = 10u64.pow(d);
    let whole = super::askai_kit::group_en_in(&(a / div).to_string());
    let mut s = if d == 0 { whole } else { format!("{whole}.{:0w$}", a % div, w = d as usize) };
    if minor < 0 {
        s = format!("-{s}");
    }
    if currency == "INR" { format!("₹{s}") } else { format!("{currency} {s}") }
}

/// `poDateLabel`: "5 Sept 2026" in the store's zone (IST or UTC; others hand back).
fn date_label(at: DateTime<Utc>, zone: &str) -> R<String> {
    let off = match zone {
        "Asia/Kolkata" | "Asia/Calcutta" => 330,
        "UTC" | "Etc/UTC" => 0,
        _ => return Err(back(format!("purchase order dates in the {zone} time zone"))),
    };
    let t = at + Duration::minutes(off);
    use chrono::Datelike;
    Ok(format!("{} {} {}", t.day(), super::askai_kit::SHORT_MONTHS[t.month0() as usize], t.year()))
}

const MUTED: &str = "#71717a";
const RULE: &str = "#d4d4d8";

fn party_box(heading: &str, p: &Party, ruled: bool) -> N {
    let mut kids = vec![tx(st().color(MUTED).mb(2.0), heading), tx(st().weight(600), p.name.clone())];
    kids.extend(p.address.iter().map(|l| tx(st(), l.clone())));
    if let Some(g) = &p.gstin {
        kids.push(tx(st(), format!("GSTIN {g}")));
    }
    if let Some(ph) = &p.phone {
        kids.push(tx(st().color(MUTED), ph.clone()));
    }
    if let Some(e) = &p.email {
        kids.push(tx(st().color(MUTED), e.clone()));
    }
    let mut s = st().pad2(10.0, 14.0).flex(1.0).gap(2.0);
    if ruled {
        s = s.bl(0.5, RULE);
    }
    bx(s, kids)
}

pub(super) async fn purchase_order_pdf(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id: Uuid = super::kit::id(&i.uuid("id")?)?;
    let sid = ctx.scope.member.store_id;
    let po = query_opt_c(
        ctx,
        r#"select "number", "ordered_at", "created_at", "expected_at", "currency", "location_id", "supplier_id", "supplier_name", "supplier_email", "supplier_phone", "note" from "purchase_order" where "purchase_order"."id" = $1"#,
        &[&id],
    )
    .await?;
    let Some(po) = po else {
        super::heavy::heavy(ctx, "bulk").await?;
        return Err(super::kit_writes_c::inventory_error("PO_NOT_FOUND", "Purchase order not found"));
    };
    let number: i32 = po.get(0);
    let ordered: Option<DateTime<Utc>> = po.get(1);
    let created: DateTime<Utc> = po.get(2);
    let expected: Option<DateTime<Utc>> = po.get(3);
    let currency: String = po.get(4);
    let loc_id: Uuid = po.get(5);
    let sup_id: Option<Uuid> = po.get(6);
    let lines = query_c(
        ctx,
        r#"select "product"."title", "variant"."title", "variant"."sku", "purchase_order_line"."hsn_code", "purchase_order_line"."quantity", "purchase_order_line"."unit_price_minor" from "purchase_order_line" inner join "variant" on "variant"."id" = "purchase_order_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where "purchase_order_line"."purchase_order_id" = $1 order by "purchase_order_line"."id" asc"#,
        &[&id],
    )
    .await?;
    let lines: Vec<Line> = lines
        .iter()
        .map(|r| {
            let (pt, vt): (String, String) = (r.get(0), r.get(1));
            let title = if !vt.is_empty() && vt != "Default" && vt != "Default Title" { format!("{pt} / {vt}") } else { pt };
            let qty = r.get::<_, i32>(4) as i64;
            let unit = r.get::<_, i32>(5) as i64;
            Line { title, sku: r.get(2), hsn: r.get(3), qty, unit, total: qty * unit }
        })
        .collect();
    let s = query_opt_c(ctx, r#"select "name", "timezone", "address", "gstin", "contact_email", "contact_phone" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let loc = query_opt_c(ctx, r#"select "name", "line1", "line2", "city", "state_code", "pincode", "phone", "gst_registration_id" from "location" where "location"."id" = $1"#, &[&loc_id]).await?;
    let sup = match sup_id {
        Some(u) => query_opt_c(ctx, r#"select "gstin", "address", "email", "phone", "payment_terms" from "supplier" where "supplier"."id" = $1"#, &[&u]).await?,
        None => None,
    };
    let nz = |v: Option<String>| v.filter(|x| !x.is_empty());
    let s_email = s.as_ref().and_then(|r| nz(r.get(4)));
    let s_phone = s.as_ref().and_then(|r| nz(r.get(5)));
    let zone: String = s.as_ref().and_then(|r| r.get::<_, Option<String>>(1)).unwrap_or_else(|| "Asia/Kolkata".into());
    // documentRegistration(loc.gstRegistrationId): the preferred one unless cancelled, else the
    // first default.
    let reg_sel = r#"select "gst_registration"."gstin", "gst_registration"."legal_address", "gst_registration"."trade_name", "gst_registration"."email", "gst_registration"."phone", "business"."legal_name", "gst_registration"."cancelled_at" is not null from "gst_registration" inner join "business" on "business"."id" = "gst_registration"."business_id""#;
    let mut reg = None;
    if let Some(pref) = loc.as_ref().and_then(|l| l.get::<_, Option<Uuid>>(7)) {
        // rust-api-ok: one registration by id
        let r = query_opt_c(ctx, &format!(r#"{reg_sel} where "gst_registration"."id" = $1"#), &[&pref]).await?;
        reg = r.filter(|r| !r.get::<_, bool>(6));
    }
    if reg.is_none() {
        // rust-api-ok: the default registration (two hand back: TS takes the first, unordered)
        let rows = query_c(ctx, &format!(r#"{reg_sel} where "gst_registration"."is_default" = true limit 2"#), &[]).await?;
        if rows.len() > 1 {
            return Err(back("two default GST registrations"));
        }
        reg = rows.into_iter().next();
    }
    let buyer = match &reg {
        Some(r) => {
            let gstin: String = r.get(0);
            let la: Value = r.get::<_, Option<Value>>(1).unwrap_or(Value::Null);
            let la = if la.is_null() { Value::Object(Default::default()) } else { la };
            let f = addr_fields(&la, &[("line1", 200), ("line2", 200), ("city", 100), ("pincode", 6)]).unwrap_or_else(|| vec![String::new(); 4]);
            let state = konst!("gst_state_by_code").get(gstin.get(..2).unwrap_or("")).and_then(Value::as_str).map(String::from);
            let trade: Option<String> = nz(r.get(2));
            Party {
                name: trade.unwrap_or_else(|| r.get(5)),
                address: address_lines(&f[0], &f[1], &f[2], state.as_deref(), &f[3]),
                gstin: Some(gstin),
                email: nz(r.get(3)).or(s_email.clone()),
                phone: nz(r.get(4)).or(s_phone.clone()),
            }
        }
        None => {
            let a: Value = s.as_ref().and_then(|r| r.get::<_, Option<Value>>(2)).unwrap_or(Value::Null);
            let a = if a.is_null() { Value::Object(Default::default()) } else { a };
            let ok = addr_fields(&a, &[("line1", 200), ("line2", 200), ("city", 100), ("state", 100), ("pincode", 6), ("country", 2)])
                .filter(|_| a.get("showInEmails").is_none_or(|v| v.is_boolean()));
            Party {
                name: s.as_ref().map(|r| r.get::<_, String>(0)).unwrap_or_default(),
                gstin: s.as_ref().and_then(|r| nz(r.get(3))),
                address: ok.map(|f| address_lines(&f[0], &f[1], &f[2], Some(&f[3]), &f[4])).unwrap_or_default(),
                email: s_email.clone(),
                phone: s_phone.clone(),
            }
        }
    };
    let ship_to = match &loc {
        Some(l) => {
            let g = |k: usize| l.get::<_, Option<String>>(k).unwrap_or_default();
            let state: Option<String> = l.get(4);
            Party { name: l.get(0), gstin: None, address: address_lines(&g(1), &g(2), &g(3), state.as_deref(), &g(5)), email: None, phone: nz(l.get(6)) }
        }
        None => Party { name: String::new(), gstin: None, address: vec![], email: None, phone: None },
    };
    let sup_addr: Option<String> = sup.as_ref().and_then(|r| r.get(1));
    let supplier = Party {
        name: po.get(7),
        gstin: sup.as_ref().and_then(|r| nz(r.get(0))),
        address: sup_addr.filter(|a| !a.is_empty()).map(|a| a.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l).to_string()).filter(|l| !l.trim().is_empty()).collect()).unwrap_or_default(),
        email: nz(po.get(8)).or_else(|| sup.as_ref().and_then(|r| nz(r.get(2)))),
        phone: nz(po.get(9)).or_else(|| sup.as_ref().and_then(|r| nz(r.get(3)))),
    };
    let terms: Option<String> = sup.as_ref().and_then(|r| nz(r.get(4)));
    let note: Option<String> = nz(po.get(10));
    let date = date_label(ordered.unwrap_or(created), &zone)?;
    let expected = expected.map(|e| date_label(e, &zone)).transpose()?;
    let label = format!("PO{number}");

    // ---- the sheet (PurchaseOrderPdf)
    let money = |m: i64| po_amount(m, &currency);
    let hsn = lines.iter().any(|l| l.hsn.as_deref().is_some_and(|h| !h.is_empty()));
    let mut cols: Vec<(&str, &str, f32, TA)> = vec![("n", "#", 5.0, TA::Left), ("item", "Item", if hsn { 41.0 } else { 53.0 }, TA::Left)];
    if hsn {
        cols.push(("hsn", "HSN", 12.0, TA::Left));
    }
    cols.extend([("qty", "Qty", 10.0, TA::Right), ("price", "Unit price", 16.0, TA::Right), ("total", "Amount", 16.0, TA::Right)]);
    let mut meta = vec![("Date", date)];
    if let Some(e) = expected {
        meta.push(("Deliver by", e));
    }
    meta.push(("Currency", currency.clone()));
    if let Some(t) = &terms {
        meta.push(("Payment terms", t.clone()));
    }
    let head = bx(
        st().pad2(10.0, 14.0).row().justify(Just::Between).items(Al::End).bb(0.5, RULE),
        vec![
            bx(st(), vec![tx(st().size(7.5).color(MUTED), "Purchase order"), tx(st().size(26.0).weight(600).ls(-0.8), label.clone())]),
            bx(
                st().gap(2.0),
                meta.iter()
                    .map(|(l, v)| bx(st().row().justify(Just::End), vec![tx(st().size(7.5).color(MUTED).mr(8.0), *l), tx(st().size(7.5).maxw(160.0).right(), v.clone())]))
                    .collect(),
            ),
        ],
    );
    let parties = bx(st().row().bb(0.5, RULE), vec![party_box("Buyer", &buyer, false), party_box("Ship to", &ship_to, true), party_box("Supplier", &supplier, true)]);
    let mut table = vec![bx(
        st().row().pad2(7.0, 14.0).bb(0.5, RULE).fixed(),
        cols.iter().map(|(_, l, w, a)| tx(st().wp(*w).talign(*a).size(7.0).color(MUTED), *l)).collect(),
    )];
    for (i, l) in lines.iter().enumerate() {
        let cells = cols
            .iter()
            .map(|(k, _, w, a)| {
                let text = match *k {
                    "n" => (i + 1).to_string(),
                    "item" => l.title.clone(),
                    "hsn" => l.hsn.clone().unwrap_or_default(),
                    "qty" => l.qty.to_string(),
                    "price" => money(l.unit),
                    _ => money(l.total),
                };
                let mut kids = vec![tx(st().talign(*a).size(7.5), text)];
                if *k == "item" {
                    if let Some(sku) = l.sku.as_ref().filter(|s| !s.is_empty()) {
                        kids.push(tx(st().size(6.5).color(MUTED).mt(1.0), format!("SKU {sku}")));
                    }
                }
                bx(st().wp(*w), kids)
            })
            .collect();
        table.push(bx(st().row().pad2(8.0, 14.0).bb(0.5, RULE).nowrap(), cells));
    }
    let units: i64 = lines.iter().map(|l| l.qty).sum();
    let total: i64 = lines.iter().map(|l| l.total).sum();
    let notes = match &note {
        Some(n) => vec![tx(st(), "Notes"), tx(st().size(7.0).color(MUTED), n.clone())],
        None => vec![],
    };
    let foot = bx(
        st().row().bt(0.5, RULE).nowrap(),
        vec![
            bx(st().pad2(10.0, 14.0).flex(1.0).gap(2.0).br(0.5, RULE), notes),
            bx(
                st().wp(45.0),
                vec![
                    bx(st().pad2(10.0, 14.0).row().between(), vec![tx(st().color(MUTED), "Units"), tx(st(), units.to_string())]),
                    bx(st().pad2(10.0, 14.0).row().between().bt(0.5, RULE), vec![tx(st().size(12.0).weight(600), "Total"), tx(st().size(12.0).weight(600), money(total))]),
                ],
            ),
        ],
    );
    let kids = vec![
        head,
        parties,
        bx(st().flex(1.0), table),
        foot,
        tx(st().pad2(10.0, 14.0).size(6.5).color(MUTED).center().bt(0.5, RULE), format!("Please quote {label} on your invoice and every package.")),
    ];
    let sheet = page((595.28, 841.89), st().size(8.0).color("#18181b").border(0.5, RULE), kids);
    let bytes = render(stack(Family::Inter), &[sheet]).map_err(|e| back(format!("purchase order PDF: {e}")))?;
    super::heavy::heavy(ctx, "bulk").await?;
    Ok(V::file(format!("purchase-order-{label}.pdf"), "application/pdf", bytes))
}
