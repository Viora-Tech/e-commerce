//! The checkout summary in one pass (`checkoutTotals`, storefront lib/checkout-preview.ts): the
//! ways to pay on offer (UPI first, COD last, payment rules, abroad), the payment fee of the
//! picked way (`previewAdjustment`: a rate's own COD fee replaces the store's), shipping (a
//! courier's COD price on COD), gift cards then store credit on what is due now, the COD
//! decision (limit, blocked PIN codes, prepaid-only delivery option, cards that do not cover
//! it) with its note, the minimum order shortfall. Same input JSON as the TS function; the
//! methods, gift cards and adjustments are handed back as they came.
use crate::actions::discounts::js_round;
use serde_json::{json, Map, Value};

fn num(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(0.0)
}
fn opt_num(v: Option<&Value>, k: &str) -> Option<f64> {
    v.and_then(|v| v.get(k)).and_then(Value::as_f64)
}
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}
fn id_of(m: &Value) -> &str {
    m.get("id").and_then(Value::as_str).unwrap_or("")
}

/// `₹1,299.50` (`formatMoney(paise)`, en-IN).
fn money(paise: f64) -> String {
    let style = crate::liquid::filters::shopify_money::currency_style("INR").expect("INR style");
    crate::liquid::filters::shopify_money::format_money(paise, style)
}

/// `paymentAdjustmentPaise` (`@commerce/core/adjustment-math`).
pub fn adjustment_paise(subtotal: f64, adj: Option<&Value>) -> f64 {
    let Some(adj) = adj.filter(|a| a.is_object()) else { return 0.0 };
    let value = num(adj, "value");
    if value == 0.0 {
        return 0.0;
    }
    if adj.get("type").and_then(Value::as_str) == Some("fixed") {
        return value;
    }
    let half_up = |n: f64| {
        let r = n.signum() * js_round(n.abs());
        if r == 0.0 {
            0.0
        } else {
            r
        }
    };
    let raw = (subtotal * value) / 10_000.0;
    if value < 0.0 {
        half_up(raw / 100.0) * 100.0
    } else {
        half_up(raw)
    }
}

/// `checkoutPincode`.
fn checkout_pincode(raw: &str) -> Option<String> {
    let c: String = raw.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
    let ok = c.len() == 6 && c.bytes().all(|b| b.is_ascii_digit()) && !c.starts_with('0');
    ok.then_some(c)
}

fn method_rank(m: &Value) -> i32 {
    let id = id_of(m);
    if id == "cod" {
        return 4;
    }
    if id == "decentro" {
        return 0;
    }
    let upi = (id == "razorpay" || id == "cashfree")
        && match m.get("methods") {
            Some(Value::Array(a)) => a.iter().any(|x| x.as_str() == Some("upi")),
            _ => true,
        };
    if upi {
        return 1;
    }
    if ["razorpay", "cashfree", "snapmint", "velocity"].contains(&id) {
        return 2;
    }
    3
}

/// `hiddenPaymentMethods`.
pub(crate) fn hidden_methods(rules: Option<&Value>, value: f64, pincode: &str, products: &[&str]) -> Vec<String> {
    let mut hidden = Vec::new();
    for r in rules.and_then(Value::as_array).into_iter().flatten() {
        if r.get("enabled").and_then(Value::as_bool) != Some(true) {
            continue;
        }
        let mut res = Vec::new();
        if let Some(a) = r.get("totalAbovePaise").and_then(Value::as_f64) {
            res.push(value > a);
        }
        if let Some(b) = r.get("totalBelowPaise").and_then(Value::as_f64) {
            res.push(value < b);
        }
        let pins: Vec<&str> = r.get("pincodes").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        if !pins.is_empty() {
            let clean: String = pincode.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
            res.push(pins.contains(&clean.as_str()));
        }
        let ids: Vec<&str> = r.get("productIds").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        if !ids.is_empty() {
            res.push(products.iter().any(|p| ids.contains(p)));
        }
        if res.is_empty() {
            continue;
        }
        let fires = if r.get("match").and_then(Value::as_str) == Some("all") { res.iter().all(|x| *x) } else { res.iter().any(|x| *x) };
        if fires {
            for m in r.get("methods").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
                if !hidden.iter().any(|h| h == m) {
                    hidden.push(m.to_string());
                }
            }
        }
    }
    hidden
}

struct Priced {
    adjustment: Option<Value>,
    adjustment_paise: f64,
    total: f64,
    card_rows: Vec<Value>,
    credit_used: f64,
    due: f64,
    covered: bool,
}

/// `checkoutTotals`.
pub fn checkout_totals(input: &Value) -> Value {
    let cart = &input["cart"];
    let lines: Vec<&Value> = cart.get("lines").and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default();
    let methods: Vec<&Value> = input.get("methods").and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default();
    let settings = &input["settings"];
    let discount = num(input, "discountPaise");
    let shipping = input.get("shipping").filter(|s| !s.is_null());
    let rate = input.get("rate").filter(|r| !r.is_null());
    let cards: Vec<&Value> = input.get("giftCards").and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default();
    let picked_in = input.get("picked").and_then(Value::as_str).unwrap_or("").to_string();
    let pincode = input.get("pincode").and_then(Value::as_str).unwrap_or("");
    let later = num(input, "laterPaise");
    let digital = !lines.is_empty() && lines.iter().all(|l| truthy(l.get("giftCard")));
    let credit = if digital { 0.0 } else { opt_num(Some(input), "storeCreditPaise").unwrap_or(0.0).max(0.0) };
    let discounted = (num(cart, "subtotalPaise") - discount).max(0.0);
    let shipping_paise = if digital { 0.0 } else { opt_num(rate, "pricePaise").unwrap_or(0.0) };
    let delivery = shipping.and_then(|s| s.get("delivery")).filter(|d| !d.is_null());
    let goods: f64 = lines.iter().filter(|l| !truthy(l.get("giftCard"))).map(|l| num(l, "quantity") * num(l, "unitPricePaise")).sum();
    let rule_subtotal = (goods - discount.max(0.0)).max(0.0);
    // codDecision
    let cod = &settings["cod"];
    let blocked: Vec<&str> = cod.get("blockedPincodes").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let pin_key = checkout_pincode(pincode).unwrap_or_else(|| crate::actions::delivery::routes::js_trim(pincode).to_string());
    let max_order = num(cod, "maxOrderPaise");
    let cod_value = rule_subtotal + shipping_paise;
    let cod_rule: Result<(), (&str, f64)> = if blocked.contains(&pin_key.as_str()) {
        Err(("blocked_pincode", 0.0))
    } else if max_order > 0.0 && cod_value > max_order {
        Err(("over_limit", max_order))
    } else {
        Ok(())
    };
    let products: Vec<&str> = lines.iter().filter_map(|l| l.get("productId").and_then(Value::as_str)).collect();
    let hidden = hidden_methods(input.get("methodRules"), cod_value, pincode, &products);
    // offeredMethods
    let mut ranked: Vec<(usize, &Value)> = methods.iter().copied().enumerate().filter(|(_, m)| !digital || id_of(m) != "cod").collect();
    ranked.sort_by(|a, b| (method_rank(a.1) - method_rank(b.1)).cmp(&0).then(a.0.cmp(&b.0)));
    let abroad = truthy(input.get("abroad"));
    let offered: Vec<&Value> = ranked.into_iter().map(|(_, m)| m).filter(|m| !hidden.iter().any(|h| h == id_of(m)) && !(abroad && id_of(m) == "cod")).collect();
    let rate_delivery = rate.and_then(|r| r.get("delivery")).filter(|d| !d.is_null());
    let option_prepaid = rate_delivery.and_then(|d| d.get("codAllowed")) == Some(&Value::Bool(false));
    let card_sum: f64 = cards.iter().map(|c| num(c, "balancePaise")).sum();
    let delivery_no_cod = delivery.is_some_and(|d| {
        d.get("ok") == Some(&Value::Bool(true)) && truthy(d.get("serviceable")) && !truthy(d.get("codAvailable"))
    });
    let cod_blocked = option_prepaid
        || delivery_no_cod
        || ((!cards.is_empty() || credit > 0.0) && card_sum < discounted + shipping_paise - credit)
        || cod_rule.is_err();
    let is_blocked = |m: &Value| truthy(m.get("blocked"));
    let picked_gone = !offered.iter().any(|m| id_of(m) == picked_in && !is_blocked(m));
    let mut payment = if (picked_in == "cod" && cod_blocked) || picked_gone {
        offered.iter().find(|m| !is_blocked(m) && (id_of(m) != "cod" || !cod_blocked)).map(|m| id_of(m).to_string()).unwrap_or(picked_in.clone())
    } else {
        picked_in.clone()
    };
    let cod_shipping = opt_num(rate_delivery, "codPricePaise");
    let price_with = |id: &str| -> Priced {
        let method = methods.iter().find(|m| id_of(m) == id);
        let own = method.and_then(|m| m.get("adjustment")).filter(|a| !a.is_null()).cloned();
        let rate_cod = opt_num(rate, "codSurchargePaise");
        let adjustment = match (method, rate_cod) {
            (Some(m), Some(fee)) if id_of(m) == "cod" => {
                let mut a = Map::new();
                a.insert("type".into(), json!("fixed"));
                a.insert("value".into(), json!(fee));
                if let Some(l) = own.as_ref().and_then(|o| o.get("label")).filter(|l| !l.is_null()) {
                    a.insert("label".into(), l.clone());
                }
                Some(Value::Object(a))
            }
            _ => own,
        };
        let adjustment_paise = adjustment_paise(discounted, adjustment.as_ref());
        let goods_total = (discounted + adjustment_paise).max(0.0);
        let charged_shipping = match cod_shipping {
            Some(c) if id == "cod" && !digital => c,
            _ => shipping_paise,
        };
        let total = goods_total + charged_shipping;
        let mut left = total;
        let card_rows: Vec<Value> = cards
            .iter()
            .map(|c| {
                let amount = num(c, "balancePaise").min(left);
                left -= amount;
                let mut row = c.as_object().cloned().unwrap_or_default();
                row.insert("amountPaise".into(), json!(amount));
                Value::Object(row)
            })
            .collect();
        let after_cards = left;
        let credit_used = credit.min((after_cards - later).max(0.0));
        let due = after_cards - credit_used;
        let covered = (!cards.is_empty() && after_cards == 0.0) || (credit_used > 0.0 && due - later <= 0.0);
        Priced { adjustment, adjustment_paise, total, card_rows, credit_used, due, covered }
    };
    let mut priced = price_with(&payment);
    if payment == "cod" && (!cards.is_empty() || credit > 0.0) {
        let mut prepaid: Vec<(String, Priced)> =
            offered.iter().filter(|m| id_of(m) != "cod").map(|m| (id_of(m).to_string(), price_with(id_of(m)))).filter(|p| p.1.covered).collect();
        prepaid.sort_by(|a, b| a.1.total.partial_cmp(&b.1.total).unwrap_or(std::cmp::Ordering::Equal));
        if let Some((id, p)) = prepaid.into_iter().next() {
            payment = id;
            priced = p;
        }
    }
    let cod_extra = cod_shipping.map_or(0.0, |c| c - shipping_paise);
    let option_name = rate_delivery.and_then(|d| d.get("optionName")).and_then(Value::as_str).unwrap_or("");
    let cod_carrier = rate_delivery.and_then(|d| d.get("codCarrier")).and_then(Value::as_str).filter(|s| !s.is_empty());
    let cod_note: Value = if (!cards.is_empty() || priced.credit_used > 0.0) && !priced.covered {
        json!(if !cards.is_empty() { "Not available with a gift card" } else { "Not available with store credit for part of the order" })
    } else if option_prepaid {
        json!(format!("Not available with {option_name} delivery"))
    } else {
        match cod_rule {
            Ok(()) => {
                if cod_extra > 0.0 && rate_delivery.is_some() {
                    json!(match cod_carrier {
                        Some(c) => format!("Cash on delivery: +{}, ships with {c}", money(cod_extra)),
                        None => format!("Cash on delivery: +{}", money(cod_extra)),
                    })
                } else {
                    Value::Null
                }
            }
            Err(("blocked_pincode", _)) => json!("Not available for this PIN code"),
            Err((_, limit)) => json!(format!("Available on orders up to {}", money(limit))),
        }
    };
    let min_order = num(settings, "minimumOrderPaise");
    let shortfall = if digital || min_order <= 0.0 { 0.0 } else { (min_order - rule_subtotal).max(0.0) };
    let mut out = Map::new();
    out.insert("digitalOnly".into(), json!(digital));
    out.insert("offered".into(), Value::Array(offered.iter().map(|m| (*m).clone()).collect()));
    out.insert("payment".into(), json!(payment));
    if let Some(a) = priced.adjustment {
        out.insert("adjustment".into(), a);
    }
    out.insert("adjustmentPaise".into(), json!(priced.adjustment_paise));
    out.insert("totalPaise".into(), json!(priced.total));
    out.insert("cardRows".into(), Value::Array(priced.card_rows));
    out.insert("duePaise".into(), json!(priced.due));
    out.insert("coveredByCards".into(), json!(priced.covered));
    out.insert("storeCreditUsedPaise".into(), json!(priced.credit_used));
    out.insert("payNowPaise".into(), json!((priced.due - later).max(0.0)));
    out.insert("shortfallPaise".into(), json!(shortfall));
    out.insert("codBlocked".into(), json!(cod_blocked));
    out.insert("codNote".into(), cod_note);
    crate::actions::delivery::js_json(&Value::Object(out))
}

#[cfg(test)]
mod tests {
    /// Parity with the TS `checkoutTotals` on `gen_summary.ts`'s cases (`SUMMARY_CASES`).
    #[test]
    fn checkout_totals_match_ts_cases() {
        let Ok(path) = std::env::var("SUMMARY_CASES") else {
            eprintln!("SUMMARY_CASES not set; skipped");
            return;
        };
        let cases: Vec<serde_json::Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let mut bad = Vec::new();
        for (i, c) in cases.iter().enumerate() {
            let got = super::checkout_totals(&c["input"]);
            if let Some(d) = crate::actions::delivery::tests::diff(&got, &c["output"], "out") {
                bad.push(format!("case {i}: {d}"));
            }
        }
        eprintln!("summary cases: {} checked, {} mismatches", cases.len(), bad.len());
        for b in bad.iter().take(15) {
            eprintln!("  {b}");
        }
        assert!(bad.is_empty());
    }
}
