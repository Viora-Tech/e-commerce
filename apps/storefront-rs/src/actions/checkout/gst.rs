//! GST at checkout, as packages/core/src/tax does it: `computeGst`, `allocatePaise`,
//! `splitByRate`, `computeOrderGst` (gst.ts), `stateCode` / `sameState` (states.ts),
//! `parseStoreTax` / `chargedGstRate` (settings.ts) and `previewCartGst` (cart-gst.ts), the
//! "Includes ₹X GST" figure of the checkout summary. Numbers are JS numbers (`f64`).
use super::super::db::WTx;
use crate::AnyErr;
use serde_json::Value;
use uuid::Uuid;

const STATES: [(&str, &str); 36] = [
    ("AN", "Andaman and Nicobar Islands"),
    ("AP", "Andhra Pradesh"),
    ("AR", "Arunachal Pradesh"),
    ("AS", "Assam"),
    ("BR", "Bihar"),
    ("CG", "Chhattisgarh"),
    ("CH", "Chandigarh"),
    ("DL", "Delhi"),
    ("DN", "Dadra and Nagar Haveli and Daman and Diu"),
    ("GA", "Goa"),
    ("GJ", "Gujarat"),
    ("HP", "Himachal Pradesh"),
    ("HR", "Haryana"),
    ("JH", "Jharkhand"),
    ("JK", "Jammu and Kashmir"),
    ("KA", "Karnataka"),
    ("KL", "Kerala"),
    ("LA", "Ladakh"),
    ("LD", "Lakshadweep"),
    ("MH", "Maharashtra"),
    ("ML", "Meghalaya"),
    ("MN", "Manipur"),
    ("MP", "Madhya Pradesh"),
    ("MZ", "Mizoram"),
    ("NL", "Nagaland"),
    ("OD", "Odisha"),
    ("PB", "Punjab"),
    ("PY", "Puducherry"),
    ("RJ", "Rajasthan"),
    ("SK", "Sikkim"),
    ("TN", "Tamil Nadu"),
    ("TR", "Tripura"),
    ("TS", "Telangana"),
    ("UK", "Uttarakhand"),
    ("UP", "Uttar Pradesh"),
    ("WB", "West Bengal"),
];

/// JS `String.prototype.trim` whitespace.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `stateCode`: a code or a full name to the two-letter code, else None.
pub fn state_code(value: Option<&str>) -> Option<&'static str> {
    let v = js_trim(value?);
    if v.is_empty() {
        return None;
    }
    let upper = v.to_uppercase();
    if let Some((c, _)) = STATES.iter().find(|(c, _)| *c == upper) {
        return Some(c);
    }
    let lower = v.to_lowercase();
    STATES.iter().find(|(_, n)| n.to_lowercase() == lower).map(|(c, _)| *c)
}

/// `sameState`.
pub fn same_state(a: Option<&str>, b: Option<&str>) -> bool {
    matches!((state_code(a), state_code(b)), (Some(x), Some(y)) if x == y)
}

fn js_round(x: f64) -> f64 {
    super::super::discounts::js_round(x)
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Gst {
    pub tax: f64,
    pub cgst: f64,
    pub sgst: f64,
    pub igst: f64,
    pub rate: f64,
    pub inter_state: bool,
}

/// `computeGst`.
pub fn compute_gst(amount: f64, rate: f64, ship_to: Option<&str>, store: Option<&str>) -> Gst {
    if amount <= 0.0 || rate <= 0.0 {
        return Gst { rate: 0f64.max(rate), ..Default::default() };
    }
    let tax = js_round((amount * rate) / (100.0 + rate));
    let inter = !same_state(ship_to, store);
    if inter {
        return Gst { tax, igst: tax, rate, inter_state: true, ..Default::default() };
    }
    let sgst = (tax / 2.0).floor();
    Gst { tax, cgst: tax - sgst, sgst, igst: 0.0, rate, inter_state: false }
}

/// `allocatePaise`: `total` split by `weights`, largest remainder first.
pub fn allocate_paise(total: f64, weights: &[f64]) -> Vec<f64> {
    if weights.is_empty() {
        return vec![];
    }
    let sum = weights.iter().fold(0.0, |a, w| a + w.max(0.0));
    if sum == 0.0 {
        return weights.iter().enumerate().map(|(i, _)| if i == 0 { total } else { 0.0 }).collect();
    }
    let exact: Vec<f64> = weights.iter().map(|w| (w.max(0.0) * total) / sum).collect();
    let mut parts: Vec<f64> = exact.iter().map(|x| x.floor()).collect();
    let mut left = total - parts.iter().fold(0.0, |a, b| a + b);
    let mut by: Vec<(usize, f64)> = exact.iter().enumerate().map(|(i, x)| (i, x - x.floor())).collect();
    by.sort_by(|a, b| {
        let d = b.1 - a.1;
        if d != 0.0 && !d.is_nan() {
            return d.partial_cmp(&0.0).unwrap();
        }
        a.0.cmp(&b.0)
    });
    for (i, _) in by {
        if left <= 0.0 {
            break;
        }
        parts[i] += 1.0;
        left -= 1.0;
    }
    parts
}

pub struct Split {
    pub rates: Vec<f64>,
    pub amounts: Vec<f64>,
    pub principal_rate: f64,
}

/// `splitByRate`.
pub fn split_by_rate(lines: &[(f64, f64)], total: f64, reduction: Option<f64>) -> Split {
    let grosses: Vec<f64> = lines.iter().map(|l| l.0.max(0.0)).collect();
    let rates_of: Vec<f64> = lines.iter().map(|l| l.1.max(0.0)).collect();
    let goods = grosses.iter().fold(0.0, |a, b| a + b);
    let reduction = goods.min(0f64.max(reduction.unwrap_or_else(|| 0f64.max(goods - total))));
    let line_red = allocate_paise(reduction, &grosses);
    let charges = total - goods + reduction;
    let mut rates: Vec<f64> = vec![];
    for (i, r) in rates_of.iter().enumerate() {
        if grosses[i] > 0.0 && !rates.contains(r) {
            rates.push(*r);
        }
    }
    rates.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    if rates.is_empty() {
        rates.push(0.0);
    }
    let group: Vec<f64> =
        rates.iter().map(|r| grosses.iter().enumerate().fold(0.0, |a, (i, g)| if rates_of[i] == *r { a + g } else { a })).collect();
    let max = group.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let principal = group.iter().rposition(|g| *g == max).unwrap_or(0);
    let amounts: Vec<f64> = rates
        .iter()
        .enumerate()
        .map(|(gi, r)| {
            let net = grosses.iter().enumerate().fold(0.0, |a, (i, g)| if rates_of[i] == *r { a + g - line_red[i] } else { a });
            net + if gi == principal { charges } else { 0.0 }
        })
        .collect();
    Split { principal_rate: rates[principal], rates, amounts }
}

/// A JS number as JSON: whole numbers without a fraction (`12`, not `12.0`), as JSON.stringify.
pub fn jnum(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 9_007_199_254_740_992.0 {
        Value::from(x as i64)
    } else {
        serde_json::Number::from_f64(x).map_or(Value::Null, Value::Number)
    }
}

/// `GstRateRow`: one rate's share of an order.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct GstRow {
    pub rate: f64,
    pub amount: f64,
    pub taxable: f64,
    pub tax: f64,
    pub cgst: f64,
    pub sgst: f64,
    pub igst: f64,
}

/// `OrderGst`: the totals and the rows by rate (`byRate`, taxed rates only).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct OrderGst {
    pub g: Gst,
    pub rows: Vec<GstRow>,
}

/// `computeOrderGst` with its `byRate` rows.
pub fn compute_order_gst_full(lines: &[(f64, f64)], total: f64, reduction: Option<f64>, ship_to: Option<&str>, store: Option<&str>) -> OrderGst {
    let split = split_by_rate(lines, total, reduction);
    let rows: Vec<GstRow> = split
        .rates
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let amount = split.amounts[i];
            let g = compute_gst(amount, *r, ship_to, store);
            GstRow { rate: g.rate, amount, taxable: amount - g.tax, tax: g.tax, cgst: g.cgst, sgst: g.sgst, igst: g.igst }
        })
        .collect();
    let sum = |f: fn(&GstRow) -> f64| rows.iter().fold(0.0, |a, r| a + f(r));
    let g = Gst {
        tax: sum(|r| r.tax),
        cgst: sum(|r| r.cgst),
        sgst: sum(|r| r.sgst),
        igst: sum(|r| r.igst),
        rate: split.principal_rate,
        inter_state: !same_state(ship_to, store),
    };
    let taxed = rows.into_iter().filter(|r| r.rate > 0.0 || r.tax > 0.0).collect();
    OrderGst { g, rows: taxed }
}

/// `mergeOrderGst` (tax/parcel-gst.ts): the order's GST as the sum of its parcels'.
pub fn merge_order_gst(parts: &[OrderGst]) -> OrderGst {
    if parts.len() == 1 {
        return parts[0].clone();
    }
    let mut rows: Vec<GstRow> = Vec::new();
    for part in parts {
        for r in &part.rows {
            match rows.iter_mut().find(|x| x.rate == r.rate) {
                Some(x) => {
                    x.amount += r.amount;
                    x.taxable += r.taxable;
                    x.tax += r.tax;
                    x.cgst += r.cgst;
                    x.sgst += r.sgst;
                    x.igst += r.igst;
                }
                None => rows.push(r.clone()),
            }
        }
    }
    rows.sort_by(|a, b| a.rate.partial_cmp(&b.rate).unwrap_or(std::cmp::Ordering::Equal));
    let sum = |f: fn(&Gst) -> f64| parts.iter().fold(0.0, |a, p| a + f(&p.g));
    // `!best || r.amountPaise >= best.amountPaise ? r : best`: ties go to the later (higher) rate.
    let principal = rows.iter().fold(None::<&GstRow>, |best, r| match best {
        Some(b) if r.amount < b.amount => Some(b),
        _ => Some(r),
    });
    let g = Gst {
        tax: sum(|g| g.tax),
        cgst: sum(|g| g.cgst),
        sgst: sum(|g| g.sgst),
        igst: sum(|g| g.igst),
        rate: principal.map(|p| p.rate).or(parts.first().map(|p| p.g.rate)).unwrap_or(0.0),
        inter_state: !parts.is_empty() && parts.iter().all(|p| p.g.inter_state),
    };
    OrderGst { g, rows }
}

/// An `OrderGst` as `order.tax_breakdown` / `fulfillment_order.tax_breakdown` store it.
pub fn order_gst_json(o: &OrderGst) -> Value {
    let rows: Vec<Value> = o
        .rows
        .iter()
        .map(|r| {
            serde_json::json!({
                "ratePercent": jnum(r.rate), "amountPaise": jnum(r.amount), "taxablePaise": jnum(r.taxable),
                "taxPaise": jnum(r.tax), "cgstPaise": jnum(r.cgst), "sgstPaise": jnum(r.sgst), "igstPaise": jnum(r.igst),
            })
        })
        .collect();
    serde_json::json!({
        "taxPaise": jnum(o.g.tax), "cgstPaise": jnum(o.g.cgst), "sgstPaise": jnum(o.g.sgst), "igstPaise": jnum(o.g.igst),
        "ratePercent": jnum(o.g.rate), "interState": o.g.inter_state, "byRate": rows,
    })
}

/// A two-letter state's name (`INDIAN_STATE_NAMES`), as `tax_origin.stateName` keeps it.
pub fn state_name(code: Option<&str>) -> Option<&'static str> {
    let c = code?;
    STATES.iter().find(|(k, _)| *k == c).map(|(_, n)| *n)
}

/// `computeOrderGst` (totals; the per-rate rows are left out).
pub fn compute_order_gst(lines: &[(f64, f64)], total: f64, reduction: Option<f64>, ship_to: Option<&str>, store: Option<&str>) -> Gst {
    let split = split_by_rate(lines, total, reduction);
    let rows: Vec<Gst> = split.rates.iter().enumerate().map(|(i, r)| compute_gst(split.amounts[i], *r, ship_to, store)).collect();
    let sum = |f: fn(&Gst) -> f64| rows.iter().fold(0.0, |a, r| a + f(r));
    Gst {
        tax: sum(|r| r.tax),
        cgst: sum(|r| r.cgst),
        sgst: sum(|r| r.sgst),
        igst: sum(|r| r.igst),
        rate: split.principal_rate,
        inter_state: !same_state(ship_to, store),
    }
}

/// `parseStoreTax(apps).composition`: the composition scheme switch, false for anything broken.
pub fn composition(apps: Option<&Value>) -> bool {
    let Some(Value::Object(apps)) = apps else { return false };
    match apps.get("installed") {
        None => {}
        Some(Value::Array(a)) if a.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty())) => {}
        _ => return false,
    }
    let settings = match apps.get("settings") {
        None => return false,
        Some(Value::Object(s)) => s,
        _ => return false,
    };
    let Some(Value::Object(core)) = settings.get("core") else { return false };
    let tax = match core.get("tax") {
        None | Some(Value::Null) => return false,
        Some(Value::Object(t)) => t,
        _ => return false,
    };
    let flag = |k: &str| match tax.get(k) {
        None => Some(None),
        Some(Value::Bool(b)) => Some(Some(*b)),
        _ => None,
    };
    match (flag("pricesIncludeGst"), flag("composition")) {
        (Some(_), Some(c)) => c.unwrap_or(false),
        _ => false,
    }
}

/// `StoreAddressSchema.safeParse(address).data.state` (trimmed), or None when it fails.
pub(crate) fn store_state(address: Option<&Value>) -> Option<String> {
    let empty = serde_json::Map::new();
    let a = match address {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(o)) => o,
        _ => return None,
    };
    let text = |k: &str, max: usize| -> Result<String, ()> {
        match a.get(k) {
            None => Ok(String::new()),
            Some(Value::String(s)) => {
                let t = js_trim(s).to_string();
                if t.encode_utf16().count() > max {
                    Err(())
                } else {
                    Ok(t)
                }
            }
            _ => Err(()),
        }
    };
    for (k, max) in [("line1", 200), ("line2", 200), ("city", 100), ("country", 2)] {
        text(k, max).ok()?;
    }
    let pin = text("pincode", usize::MAX).ok()?;
    let b = pin.as_bytes();
    if !(pin.is_empty() || (b.len() == 6 && (b'1'..=b'9').contains(&b[0]) && b.iter().all(u8::is_ascii_digit))) {
        return None;
    }
    if a.get("showInEmails").is_some_and(|v| !v.is_boolean()) {
        return None;
    }
    text("state", 100).ok()
}

/// `previewCartGst`: (tax, cgst, sgst, igst) inside `total` for the cart's lines.
pub async fn preview_cart_gst(tx: &WTx<'_>, cart: Uuid, total: f64, reduction: f64, ship_to: Option<&str>) -> Result<[f64; 4], AnyErr> {
    const NONE: [f64; 4] = [0.0; 4];
    let status: Option<String> = tx.query("select status from cart where cart.id = $1", &[&cart]).await?.first().map(|r| r.get(0));
    if status.as_deref() != Some("open") {
        return Ok(NONE);
    }
    let s = tx.query("select address, gst_rate_percent, apps from store where store.id = $1", &[&tx.store]).await?;
    let Some(s) = s.first() else { return Ok(NONE) };
    let address: Option<Value> = s.get(0);
    let store_rate = s.get::<_, i32>(1) as f64;
    let apps: Option<Value> = s.get(2);
    let comp = composition(apps.as_ref());
    let rows = tx
        .query(
            "select cart_line.quantity, cart_line.unit_price_paise, coalesce(variant.gst_rate_percent, product.gst_rate_percent), \
               variant.taxable, product.is_gift_card \
             from cart_line inner join variant on variant.id = cart_line.variant_id \
             inner join product on product.id = variant.product_id where cart_line.cart_id = $1",
            &[&cart],
        )
        .await?;
    if rows.is_empty() {
        return Ok(NONE);
    }
    let lines: Vec<(f64, f64)> = rows
        .iter()
        .map(|r| {
            let gross = r.get::<_, i32>(0) as f64 * r.get::<_, i32>(1) as f64;
            let rate = r.get::<_, Option<i32>>(2).map(f64::from).unwrap_or(store_rate);
            let taxable: bool = r.get(3);
            let gift: bool = r.get(4);
            (gross, if gift || !taxable || comp { 0.0 } else { rate.max(0.0) })
        })
        .collect();
    let state = store_state(address.as_ref());
    let g = compute_order_gst(&lines, total.max(0.0), Some(reduction.max(0.0)), ship_to, state.as_deref());
    Ok([g.tax, g.cgst, g.sgst, g.igst])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gst_basics() {
        // ₹1,000 at 18% inside: 152.54 rupees.
        let g = compute_gst(100_000.0, 18.0, Some("MH"), Some("Maharashtra"));
        assert_eq!((g.tax, g.cgst, g.sgst, g.igst), (15_254.0, 7_627.0, 7_627.0, 0.0));
        let g = compute_gst(100_000.0, 18.0, Some("KA"), Some("MH"));
        assert_eq!((g.tax, g.igst, g.inter_state), (15_254.0, 15_254.0, true));
        assert_eq!(allocate_paise(10.0, &[1.0, 1.0, 1.0]), vec![4.0, 3.0, 3.0]);
        assert_eq!(state_code(Some(" tamil nadu ")), Some("TN"));
        assert_eq!(state_code(Some("XX")), None);
    }
}
