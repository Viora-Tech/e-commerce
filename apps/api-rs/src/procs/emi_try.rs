//! The EMI & offers app's Offers picker and "Try a product" (packages/api/src/services/emi.service.ts
//! `listEmiOfferCodes` / `tryEmiVariant`, with core discounts/evaluate.ts `describeDiscountValue`
//! and plugin-emi explain.ts, offer-for.ts, velocity-plans.ts, offer.ts `emiOffersConfig`).
//! No outside call: the plans read from Razorpay or Snapmint are left out, as in TS (amounts are
//! the plain estimate from the price).
use super::emi_snapmint::{parse_settings, status, PROVIDERS};
use super::kit_writes_a::parse_in;
use super::pay_core::hand_back;
use super::writes::record_change;
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};

// ---- describeDiscountValue ------------------------------------------------------------------------

/// `n / 100` as JS prints it with `toFixed(2)` when it is not whole (`trim`: drop trailing zeros).
fn hundredths(n: i64, trim: bool) -> String {
    let sign = if n < 0 { "-" } else { "" };
    let a = n.unsigned_abs();
    if a % 100 == 0 {
        return format!("{sign}{}", a / 100);
    }
    let s = format!("{sign}{}.{:02}", a / 100, a % 100);
    if trim {
        s.trim_end_matches('0').to_string()
    } else {
        s
    }
}

fn percent_text(bp: i64) -> String {
    format!("{}%", hundredths(bp, true))
}

fn rupee_text(paise: i64) -> String {
    format!("₹{}", hundredths(paise, false))
}

/// `.length` of an optional JSON list; another type hands back.
fn list_len(v: Option<&Value>) -> R<usize> {
    match v {
        None | Some(Value::Null) => Ok(0),
        Some(Value::Array(a)) => Ok(a.len()),
        Some(_) => Err(hand_back("discount list column is not a list")),
    }
}

/// `describeDiscountValue(d)` on a discount row's columns.
fn describe(d: &Map<String, Value>) -> R<String> {
    let s = |k: &str| d.get(k).and_then(Value::as_str).unwrap_or("");
    let value = d.get("value").and_then(Value::as_i64).unwrap_or(0);
    let tiers = list_len(d.get("tiers"))?;
    if tiers > 0 {
        return Ok(format!("{tiers} quantity tiers"));
    }
    if s("type") == "combo" {
        let n = list_len(d.get("combos"))?;
        return Ok(if n == 1 { "1 combo".into() } else { format!("{n} combos") });
    }
    let method = s("method");
    if method == "free_shipping" {
        return Ok("Free shipping".into());
    }
    let text = |v: i64| if method == "percent" { percent_text(v) } else { rupee_text(v) };
    if s("type") == "gift" {
        return Ok(if method == "percent" && value == 10_000 { "Free gift".into() } else { format!("Gift {} off", text(value)) });
    }
    if s("type") == "bxgy" {
        let off = if method == "percent" && value == 10_000 { "free".to_string() } else { format!("{} off", text(value)) };
        return Ok(format!("Buy X get Y ({off})"));
    }
    let per_item = match d.get("product_values") {
        Some(Value::Object(m)) if s("applies_to") == "products" && !m.is_empty() => Some(m),
        Some(Value::Null) | None => None,
        Some(Value::Object(_)) => None,
        Some(_) if s("applies_to") == "products" => return Err(hand_back("product_values is not an object")),
        Some(_) => None,
    };
    let Some(map) = per_item else { return Ok(format!("{} off", text(value))) };
    let mut values = Vec::new();
    for v in map.values() {
        let n = v.as_f64().filter(|f| f.fract() == 0.0 && f.abs() < 9e15).ok_or_else(|| hand_back("per-product value is not a whole number"))?;
        values.push(n as i64);
    }
    let (low, high) = (*values.iter().min().unwrap_or(&0), *values.iter().max().unwrap_or(&0));
    let amount = if low == high { text(low) } else { format!("{} to {}", text(low), text(high)) };
    Ok(format!("{amount} off each item"))
}

/// `emi.offerCodes` (`listEmiOfferCodes`): the store's own codes, newest first, at most 200.
pub async fn offer_codes(ctx: &Ctx<'_>, i: In) -> R<V> {
    super::pay_oauth::emi_installed(ctx).await?;
    let rows = query_c(
        ctx,
        r#"select "id", "code", "title", "method", "value", "applies_to", "product_values", "type", "combos", "tiers", "status", "starts_at", "ends_at" from "discount" where ("discount"."store_id" = $1 and "discount"."kind" = 'code' and "discount"."managed_by" is null) order by "discount"."created_at" desc limit 200"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let now = Utc::now();
    let mut out = Vec::new();
    for r in rows {
        let Some(code) = r.get::<_, Option<String>>(1) else { continue };
        let mut d = Map::new();
        d.insert("method".into(), json!(r.get::<_, String>(3)));
        d.insert("value".into(), json!(r.get::<_, i32>(4)));
        d.insert("applies_to".into(), json!(r.get::<_, String>(5)));
        d.insert("product_values".into(), r.get::<_, Option<Value>>(6).unwrap_or(Value::Null));
        d.insert("type".into(), json!(r.get::<_, String>(7)));
        d.insert("combos".into(), r.get::<_, Option<Value>>(8).unwrap_or(Value::Null));
        d.insert("tiers".into(), r.get::<_, Option<Value>>(9).unwrap_or(Value::Null));
        let starts: Option<DateTime<Utc>> = r.get(11);
        let ends: Option<DateTime<Utc>> = r.get(12);
        let live = r.get::<_, String>(10) == "active" && starts.is_none_or(|s| s <= now) && ends.is_none_or(|e| e >= now);
        out.push(json!({
            "id": r.get::<_, uuid::Uuid>(0).to_string(),
            "code": code,
            "title": r.get::<_, String>(2),
            "value": describe(&d)?,
            "live": live,
        }));
    }
    let out = V::J(Value::Array(out));
    record_change(ctx, "emi.offerCodes", &i, &out).await;
    Ok(out)
}

// ---- explainEmiFor ---------------------------------------------------------------------------------

fn num(v: &Value, p: &str) -> i64 {
    v.pointer(p).and_then(Value::as_i64).unwrap_or(0)
}

fn flag(v: &Value, p: &str) -> bool {
    v.pointer(p).and_then(Value::as_bool).unwrap_or(false)
}

fn ticked(settings: &Value, id: &str) -> bool {
    settings.get("providers").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x == id))
}

/// JS `\s` (and `₹`, `,`) for `rupeesFieldPaise`.
fn js_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// `rupeesFieldPaise(raw)`.
fn rupees_paise(raw: Option<&str>) -> Option<i64> {
    let text: String = raw.unwrap_or("").chars().filter(|c| !js_space(*c) && *c != ',' && *c != '₹').collect();
    if text.is_empty() || text.len() > 9 || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let r: i64 = text.parse().ok()?;
    (r > 0).then_some(r * 100)
}

/// `velocityPartsOf(emiType)`.
fn velocity_parts(emi: Option<&str>) -> i64 {
    match emi.and_then(|e| e.strip_prefix("pay_in_")) {
        Some(d) if d.len() == 1 && matches!(d, "3" | "4" | "6") => d.parse().unwrap_or(3),
        _ => 3,
    }
}

/// One provider as `emiOffersConfig` resolves it (the fields `providerOfferFor` reads).
struct Cfg {
    id: &'static str,
    /// Present for Razorpay, Snapmint and Velocity (`'minPaise' in provider`).
    min: Option<i64>,
    max: Option<i64>,
    parts: i64,
    fee: bool,
    key_id: Option<String>,
}

/// `emiOffersConfig(settings, payments)`: None unless ready; the ready, ticked providers.
fn offers_config(settings: &Value, payments: &Value, enabled: bool) -> R<Option<Vec<Cfg>>> {
    let any_ticked = settings.get("providers").and_then(Value::as_array).is_some_and(|a| !a.is_empty());
    let mut ready_ticked = false;
    for id in PROVIDERS {
        if ticked(settings, id) && status(id, payments)? == "ready" {
            ready_ticked = true;
        }
    }
    if !enabled || !any_ticked || !ready_ticked {
        return Ok(None);
    }
    let fee = |id: &str| payments.pointer(&format!("/adjustments/{id}/value")).and_then(Value::as_f64).unwrap_or(0.0) > 0.0;
    let mut out = Vec::new();
    for id in PROVIDERS {
        if !ticked(settings, id) || status(id, payments)? != "ready" {
            continue;
        }
        let cfg = match id {
            "razorpay" => {
                let key = payments.pointer("/providers/razorpay/keyId").and_then(Value::as_str).filter(|k| k.starts_with("rzp_")).map(str::to_string);
                Cfg { id, min: Some(num(settings, "/razorpay/minOrderPaise")), max: None, parts: 0, fee: false, key_id: key }
            }
            "snapmint" => Cfg { id, min: Some(num(settings, "/snapmint/minOrderPaise")), max: None, parts: 0, fee: fee(id), key_id: None },
            "velocity" => {
                let v = payments.pointer("/providers/velocity");
                let field = |k: &str| v.and_then(|v| v.get(k)).and_then(Value::as_str);
                Cfg { id, min: rupees_paise(field("minOrderRupees")), max: rupees_paise(field("maxOrderRupees")), parts: velocity_parts(field("emiType")), fee: fee(id), key_id: None }
            }
            _ => Cfg { id: "cashfree", min: None, max: None, parts: 0, fee: false, key_id: None },
        };
        out.push(cfg);
    }
    Ok(Some(out))
}

fn plan(months: i64, monthly: i64, no_cost: Value) -> Value {
    json!({ "months": months, "monthlyPaise": monthly, "downPaymentPaise": null, "noCost": no_cost, "extraPaise": null })
}

fn ceil_div(a: i64, b: i64) -> i64 {
    (a + b - 1).div_euclid(b)
}

/// `providerOfferFor(provider, pricePaise, display)` without bank or Snapmint terms.
fn provider_offer(c: &Cfg, price: i64, no_cost_months: &[i64]) -> Option<Value> {
    if c.min.is_some_and(|m| m != 0 && price < m) {
        return None;
    }
    if c.id == "velocity" {
        if price <= 0 || c.max.is_some_and(|m| price > m) {
            return None;
        }
        let monthly = ceil_div(price, c.parts * 100) * 100;
        let plans = vec![plan(c.parts, monthly, json!(!c.fee))];
        return Some(json!({ "id": "velocity", "monthlyPaise": monthly, "estimate": false, "plans": plans, "razorpayKeyId": null }));
    }
    let tenures: &[i64] = if c.id == "snapmint" { &[3, 6] } else { &[3, 6, 9, 12] };
    let months: &[i64] = if c.id == "razorpay" { no_cost_months } else { &[] };
    let plans: Vec<Value> = tenures.iter().map(|m| if months.contains(m) { plan(*m, ceil_div(price, *m), json!(true)) } else { plan(*m, ceil_div(price, *m), Value::Null) }).collect();
    let low = plans.iter().filter_map(|p| p["monthlyPaise"].as_i64()).min().unwrap_or(0);
    let key = if c.id == "razorpay" { c.key_id.clone().map(Value::String).unwrap_or(Value::Null) } else { Value::Null };
    Some(json!({ "id": c.id, "monthlyPaise": low, "estimate": true, "plans": plans, "razorpayKeyId": key }))
}

/// `cheapestOffer(offers)`.
fn cheapest(offers: &[Value]) -> Option<&Value> {
    let monthly: Vec<&Value> = offers.iter().filter(|o| o["id"] != "velocity").collect();
    let pool: Vec<&Value> = if monthly.is_empty() { offers.iter().collect() } else { monthly };
    let mut best: Option<&Value> = None;
    for o in pool {
        let better = match best {
            None => true,
            Some(b) => o["monthlyPaise"].as_i64() < b["monthlyPaise"].as_i64() || (o["monthlyPaise"] == b["monthlyPaise"] && b["estimate"] == true && o["estimate"] != true),
        };
        if better {
            best = Some(o);
        }
    }
    best
}

/// `explainEmiFor(settings, payments, pricePaise)`.
fn explain(settings: &Value, payments: &Value, price: i64) -> R<Value> {
    let no_cost: Vec<i64> = settings.pointer("/razorpay/noCostMonths").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_i64).collect()).unwrap_or_default();
    let min_price = num(settings, "/minPricePaise");
    let all = offers_config(settings, payments, true)?;
    let mut verdicts = Vec::new();
    for id in PROVIDERS {
        if !ticked(settings, id) {
            verdicts.push(json!({ "id": id, "state": "not-ticked" }));
            continue;
        }
        let st = status(id, payments)?;
        if st != "ready" {
            verdicts.push(json!({ "id": id, "state": st }));
            continue;
        }
        let own = match id {
            "razorpay" => Some(num(settings, "/razorpay/minOrderPaise")),
            "snapmint" => Some(num(settings, "/snapmint/minOrderPaise")),
            _ => None,
        };
        if let Some(m) = own.filter(|m| price < *m) {
            verdicts.push(json!({ "id": id, "state": "below-min", "minPaise": m }));
            continue;
        }
        let offer = all.as_ref().and_then(|l| l.iter().find(|c| c.id == id)).and_then(|c| provider_offer(c, price, &no_cost));
        verdicts.push(match offer {
            Some(o) => json!({ "id": id, "state": "shows", "monthlyPaise": o["monthlyPaise"] }),
            None => json!({ "id": id, "state": "no-plan" }),
        });
    }
    let blocked = if !flag(settings, "/enabled") {
        Some("off")
    } else if !flag(settings, "/placements/productPage") {
        Some("product-page-off")
    } else if price <= 0 {
        Some("no-price")
    } else if price < min_price {
        Some("below-lowest")
    } else {
        None
    };
    let offer = match blocked {
        Some(_) => Value::Null,
        None => match offers_config(settings, payments, flag(settings, "/enabled"))? {
            Some(cfgs) if price > 0 && price >= min_price => {
                let offers: Vec<Value> = cfgs.iter().filter_map(|c| provider_offer(c, price, &no_cost)).collect();
                match cheapest(&offers) {
                    None => Value::Null,
                    Some(best) => {
                        let text = super::input::js_trim(settings.get("offersText").and_then(Value::as_str).unwrap_or("")).to_string();
                        let offers_text = if flag(settings, "/placements/offersLine") && !text.is_empty() { Value::String(text) } else { Value::Null };
                        json!({
                            "amountPaise": price,
                            "monthlyPaise": best["monthlyPaise"],
                            "cheapest": best["id"],
                            "providers": offers,
                            "display": {
                                "offersText": offers_text,
                                "securedBy": flag(settings, "/placements/securedBy"),
                                "showDownPayment": flag(settings, "/snapmint/showDownPayment"),
                                "laterAtPayment": flag(settings, "/razorpay/cardless") || flag(settings, "/razorpay/payLater"),
                            },
                        })
                    }
                }
            }
            _ => Value::Null,
        },
    };
    Ok(json!({ "pricePaise": price, "lowestPaise": min_price, "blocked": blocked, "providers": verdicts, "offer": offer }))
}

/// `emi.tryVariant` (`tryEmiVariant`): what one variant's product page shows, and why.
pub async fn try_variant(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_emi_try_variant"), &i)?;
    super::pay_oauth::emi_installed(ctx).await?;
    let id = uuid::Uuid::parse_str(input["variantId"].as_str().unwrap_or("")).map_err(|_| hand_back("variant id"))?;
    let row = query_opt_c(
        ctx,
        r#"select "product"."title", "variant"."title", "variant"."price_paise" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = $1 and "variant"."store_id" = $2)"#,
        &[&id, &ctx.scope.member.store_id],
    )
    .await?;
    let Some(r) = row else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Product not found"))) };
    let price = r.get::<_, Option<i32>>(2).unwrap_or(0) as i64;
    if price < 0 {
        return Err(hand_back("negative price (monthlyEmiPaise throws)"));
    }
    let (_, entry) = super::kit_batch4::app_entry(ctx, "emi-pay-later").await?;
    let settings = parse_settings(&entry)?;
    let payments = super::pay_core::load_settings(ctx).await?;
    let mut out = explain(&settings, &payments, price)?;
    out["title"] = json!(r.get::<_, String>(0));
    out["variantTitle"] = json!(r.get::<_, String>(1));
    let out = V::J(out);
    record_change(ctx, "emi.tryVariant", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn values_like_ts() {
        assert_eq!(super::percent_text(1000), "10%");
        assert_eq!(super::percent_text(1250), "12.5%");
        assert_eq!(super::percent_text(1205), "12.05%");
        assert_eq!(super::rupee_text(20000), "₹200");
        assert_eq!(super::rupee_text(20050), "₹200.50");
        let d = |v: serde_json::Value| super::describe(v.as_object().unwrap()).ok().unwrap();
        assert_eq!(d(json!({"method": "percent", "value": 1000, "type": "order", "applies_to": "all"})), "10% off");
        assert_eq!(d(json!({"method": "free_shipping", "value": 0, "type": "shipping"})), "Free shipping");
        assert_eq!(d(json!({"method": "fixed", "value": 0, "type": "product", "applies_to": "products", "product_values": {"a": 20000, "b": 30000}})), "₹200 to ₹300 off each item");
        assert_eq!(d(json!({"method": "percent", "value": 10000, "type": "bxgy"})), "Buy X get Y (free)");
        assert_eq!(d(json!({"method": "percent", "value": 0, "type": "combo", "combos": [1]})), "1 combo");
        assert_eq!(d(json!({"method": "percent", "value": 0, "tiers": [1, 2]})), "2 quantity tiers");
        assert_eq!(super::rupees_paise(Some(" 25,000 ")), Some(2_500_000));
        assert_eq!(super::velocity_parts(Some("pay_in_4")), 4);
        assert_eq!(super::velocity_parts(Some("pay_in_5")), 3);
    }
}
