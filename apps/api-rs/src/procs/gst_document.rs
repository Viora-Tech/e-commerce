//! The goods side of a GST document (packages/invoices document.ts `buildDocument`, with core
//! tax/gst.ts `allocatePaise` + `splitByRate` and order/goods-value.ts `goodsAfterReductions`),
//! and `orderSnapshot`'s reading of an order into it (plugin-gst-invoices issue.ts). Only what a
//! read shows today: each goods line's description, HSN, quantity, rate and unit price after the
//! order's reductions. The tax columns, parties and totals are printed only on PDFs, which stay
//! in TS. Amounts are JS numbers (f64) so rounding matches to the paisa.
use super::{query_c, query_opt_c, R};
use crate::rpc::Out;
use crate::Ctx;
use serde_json::Value;
use std::cmp::Ordering;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// JS `Math.round`.
pub(super) fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `allocatePaise(total, weights)`: largest remainder first, ties to the earlier index.
pub(super) fn allocate_paise(total: f64, weights: &[f64]) -> Vec<f64> {
    if weights.is_empty() {
        return Vec::new();
    }
    let sum = weights.iter().fold(0.0, |a, w| a + w.max(0.0));
    if sum == 0.0 {
        return (0..weights.len()).map(|i| if i == 0 { total } else { 0.0 }).collect();
    }
    let exact: Vec<f64> = weights.iter().map(|w| (w.max(0.0) * total) / sum).collect();
    let mut parts: Vec<f64> = exact.iter().map(|x| x.floor()).collect();
    let mut left = total - parts.iter().fold(0.0, |a, b| a + b);
    let mut by: Vec<(usize, f64)> = exact.iter().enumerate().map(|(i, x)| (i, x - x.floor())).collect();
    by.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal).then(a.0.cmp(&b.0)));
    for (i, _) in by {
        if left <= 0.0 {
            break;
        }
        parts[i] += 1.0;
        left -= 1.0;
    }
    parts
}

/// `inclusiveTax`: the tax inside a tax-inclusive amount.
pub(super) fn inclusive_tax(amount: f64, rate: f64) -> f64 {
    if amount > 0.0 && rate > 0.0 {
        js_round((amount * rate) / (100.0 + rate))
    } else {
        0.0
    }
}

/// `splitByRate` (the parts `buildDocument` reads).
pub(super) struct RateSplit {
    pub rates: Vec<f64>,
    pub amounts: Vec<f64>,
    pub principal_rate: f64,
}

pub(super) fn split_by_rate(lines: &[(f64, f64)], total: f64, reduction_in: f64) -> RateSplit {
    let grosses: Vec<f64> = lines.iter().map(|l| l.0.max(0.0)).collect();
    let line_rates: Vec<f64> = lines.iter().map(|l| l.1.max(0.0)).collect();
    let goods = grosses.iter().fold(0.0, |a, b| a + b);
    let reduction = goods.min(reduction_in.max(0.0));
    let line_reductions = allocate_paise(reduction, &grosses);
    let charges = total - goods + reduction;
    let mut rates: Vec<f64> = line_rates.iter().zip(&grosses).filter(|(_, g)| **g > 0.0).map(|(r, _)| *r).collect();
    rates.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    rates.dedup();
    if rates.is_empty() {
        rates.push(0.0);
    }
    let group_gross: Vec<f64> = rates
        .iter()
        .map(|r| grosses.iter().zip(&line_rates).fold(0.0, |a, (g, lr)| if lr == r { a + g } else { a }))
        .collect();
    let max = group_gross.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let principal = group_gross.iter().rposition(|g| *g == max).unwrap_or(0);
    let amounts = rates
        .iter()
        .enumerate()
        .map(|(gi, r)| {
            let net = (0..grosses.len()).fold(0.0, |a, i| if line_rates[i] == *r { a + grosses[i] - line_reductions[i] } else { a });
            net + if gi == principal { charges } else { 0.0 }
        })
        .collect();
    RateSplit { principal_rate: rates[principal], rates, amounts }
}

/// `recordedGst(order.tax_breakdown)`: (ratePercent, byRate as (rate, amount) rows).
pub(super) type Recorded = (f64, Option<Vec<(f64, f64)>>);

pub(super) fn recorded_gst(raw: Option<&Value>) -> R<Option<Recorded>> {
    let Some(Value::Object(r)) = raw else { return Ok(None) };
    let (Some(rate), Some(Value::Bool(_))) = (r.get("ratePercent").and_then(Value::as_f64), r.get("interState")) else {
        return Ok(None);
    };
    if !r.get("ratePercent").is_some_and(Value::is_number) {
        return Ok(None);
    }
    let by_rate = match r.get("byRate") {
        Some(Value::Array(rows)) => {
            let mut out = Vec::new();
            for row in rows {
                let (Some(rp), Some(am)) = (row.get("ratePercent").and_then(Value::as_f64), row.get("amountPaise").and_then(Value::as_f64)) else {
                    return Err(hand_back("a tax_breakdown.byRate row without numbers"));
                };
                out.push((rp, am));
            }
            Some(out)
        }
        _ => None,
    };
    Ok(Some((rate, by_rate)))
}

/// `groupsFor(...)` reduced to each rate's amount (the tax parts are not read here).
pub(super) fn group_amounts(split: &RateSplit, recorded: Option<&Recorded>, total: f64) -> Vec<f64> {
    let taxed: Vec<f64> = split.rates.iter().cloned().filter(|r| *r > 0.0).collect();
    let by_rate = recorded.and_then(|r| r.1.as_ref());
    let matches = by_rate.is_some_and(|b| {
        b.len() == taxed.len()
            && b.iter().all(|row| taxed.contains(&row.0))
            && b.iter().fold(0.0, |a, r| a + r.1)
                + split.rates.iter().zip(&split.amounts).fold(0.0, |a, (r, am)| if *r > 0.0 { a } else { a + am })
                == total
    });
    split
        .rates
        .iter()
        .zip(&split.amounts)
        .map(|(rate, amount)| {
            let row = if matches { by_rate.and_then(|b| b.iter().find(|r| r.0 == *rate)) } else { None };
            row.map(|r| r.1).unwrap_or(*amount)
        })
        .collect()
}

/// `goodsAfterReductions`.
pub(super) fn goods_after_reductions(lines: &[(f64, f64)], groups: &[(f64, f64)], principal_rate: f64, charges: f64) -> Vec<f64> {
    let mut nets: Vec<f64> = lines.iter().map(|l| l.0).collect();
    for (rate, amount) in groups {
        let members: Vec<usize> = lines.iter().enumerate().filter(|(_, l)| l.1 == *rate).map(|(i, _)| i).collect();
        let gross = members.iter().fold(0.0, |s, i| s + nets[*i]);
        let own = amount - if *rate == principal_rate { charges } else { 0.0 };
        let cut = (gross - own).min(gross);
        if cut >= 0.0 {
            let cuts = allocate_paise(cut, &members.iter().map(|i| nets[*i]).collect::<Vec<_>>());
            for (at, i) in members.iter().enumerate() {
                nets[*i] -= cuts[at];
            }
        } else if let Some(last) = members.last() {
            nets[*last] -= cut;
        }
    }
    nets
}

/// `hsnFor(raw, fallback, digits)`.
pub(super) fn hsn_for(raw: Option<&str>, fallback: &str, digits: usize) -> String {
    let only = |s: &str| s.chars().filter(|c| c.is_ascii_digit()).collect::<String>();
    let mut code = only(raw.unwrap_or(""));
    if code.is_empty() {
        code = only(fallback);
    }
    code.chars().take(digits).collect()
}

/// `lineDescription`.
fn line_description(title: Option<&str>, variant: Option<&str>) -> String {
    let t = title.map(super::input::js_trim).unwrap_or_default();
    let title = if t.is_empty() { "Item".to_string() } else { t.to_string() };
    match variant.map(super::input::js_trim) {
        Some(v) if !v.is_empty() && v != "Default" && v != "Default Title" => format!("{title} / {v}"),
        _ => title,
    }
}

/// One goods line of a document, as `buildDocument` leaves it.
pub(super) struct GoodsLine {
    pub description: String,
    pub hsn: String,
    pub quantity: f64,
    pub unit_price: f64,
    pub rate: f64,
    pub order_line_id: uuid::Uuid,
}

/// `orderSnapshot(..., parcelId omitted)` → `buildDocument` → its goods lines (`!charge`), for
/// the whole order. `settings` is the parsed invoice settings (defaultHsn, hsnDigits).
pub(super) async fn order_goods_lines(ctx: &Ctx<'_>, order_id: uuid::Uuid, settings: &Value) -> R<Vec<GoodsLine>> {
    let store = &ctx.scope.member.store_id;
    let Some(o) = query_opt_c(
        ctx,
        r#"select "total_paise", "shipping_paise", "discount_paise", "payment_adjustment_paise", "tax_breakdown" from "order" where "id" = $1 and "store_id" = $2"#,
        &[&order_id, store],
    )
    .await?
    else {
        return Err(super::kit::not_found("Order not found"));
    };
    let total = o.get::<_, i32>(0) as f64;
    let shipping = o.get::<_, i32>(1) as f64;
    let discount = o.get::<_, i32>(2) as f64;
    let adjustment = o.get::<_, i32>(3) as f64;
    let breakdown: Option<Value> = o.get(4);
    let s = query_opt_c(ctx, r#"select "gst_rate_percent", "apps" from "store" where "id" = $1"#, &[store]).await?;
    let (store_rate, apps): (f64, Option<Value>) = match s {
        Some(r) => (r.get::<_, i32>(0) as f64, r.get(1)),
        None => (18.0, None),
    };
    let composition = super::products::tax_composition(apps.as_ref());
    let rows = query_c(
        ctx,
        r#"select "order_line"."id", "order_line"."title", "order_line"."variant_title", "order_line"."quantity", "order_line"."unit_price_paise", "order_line"."gst_rate_percent", "order_line"."hs_code", coalesce(nullif("variant"."hs_code", ''), nullif("product"."hs_code", '')) from "order_line" left join "variant" on "variant"."id" = "order_line"."variant_id" left join "product" on "product"."id" = "variant"."product_id" where "order_line"."order_id" = $1 order by "order_line"."id""#,
        &[&order_id],
    )
    .await?;
    let default_hsn = settings["defaultHsn"].as_str().ok_or_else(|| hand_back("invoice settings defaultHsn"))?;
    let digits = settings["hsnDigits"].as_u64().ok_or_else(|| hand_back("invoice settings hsnDigits"))? as usize;
    let recorded = recorded_gst(breakdown.as_ref())?;
    let charged = if composition { 0.0 } else { store_rate.max(0.0) };
    let fallback_rate = recorded.as_ref().map(|r| r.0).unwrap_or(charged);
    struct Src {
        id: uuid::Uuid,
        title: Option<String>,
        variant: Option<String>,
        quantity: f64,
        unit: f64,
        rate: f64,
        hsn: Option<String>,
    }
    let goods: Vec<Src> = rows
        .iter()
        .filter(|r| r.get::<_, i32>(3) > 0)
        .map(|r| {
            let line_hsn: Option<String> = r.get(6);
            let variant_hsn: Option<String> = r.get(7);
            Src {
                id: r.get(0),
                title: r.get(1),
                variant: r.get(2),
                quantity: r.get::<_, i32>(3) as f64,
                unit: r.get::<_, i32>(4) as f64,
                rate: r.get::<_, Option<i32>>(5).map(|x| x as f64).unwrap_or(fallback_rate).max(0.0),
                hsn: line_hsn.or(variant_hsn),
            }
        })
        .collect();
    let grosses: Vec<f64> = goods.iter().map(|l| l.quantity * l.unit).collect();
    let reduction = discount + (-adjustment).max(0.0);
    let pairs: Vec<(f64, f64)> = goods.iter().zip(&grosses).map(|(l, g)| (*g, l.rate)).collect();
    let split = split_by_rate(&pairs, total, reduction);
    let amounts = group_amounts(&split, recorded.as_ref(), total);
    let groups: Vec<(f64, f64)> = split.rates.iter().cloned().zip(amounts).collect();
    let mut charges = 0.0;
    if shipping > 0.0 {
        charges += shipping;
    }
    if adjustment > 0.0 {
        charges += adjustment;
    }
    let nets = goods_after_reductions(&pairs, &groups, split.principal_rate, charges);
    Ok(goods
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let gross = grosses[i];
            let net = nets[i];
            let mut unit = l.unit;
            // More was charged at this rate than its goods: on a one-unit line the unit price
            // takes it, as `buildDocument` does.
            if net > gross && l.quantity == 1.0 {
                unit += net - gross;
            }
            GoodsLine {
                description: line_description(l.title.as_deref(), l.variant.as_deref()),
                hsn: hsn_for(l.hsn.as_deref(), default_hsn, digits),
                quantity: l.quantity,
                unit_price: unit,
                rate: l.rate,
                order_line_id: l.id,
            }
        })
        .collect())
}

/// `loadSettings` as parsed settings: the saved row, else the defaults (the store-row seller
/// block a store without a saved row gets changes nothing the goods lines read).
pub(super) async fn invoice_settings_or_default(ctx: &Ctx<'_>) -> R<Value> {
    let store = &ctx.scope.member.store_id;
    let raw = match query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "store_id" = $1"#, &[store]).await? {
        Some(row) => row.get::<_, Option<Value>>(0).filter(|v| !v.is_null()).unwrap_or(Value::Object(Default::default())),
        None => Value::Object(Default::default()),
    };
    super::zparse::parse_or(crate::zprog!("invoice_settings"), &raw, &Value::Object(Default::default())).map_err(hand_back)
}
