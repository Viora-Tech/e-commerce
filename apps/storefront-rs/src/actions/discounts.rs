//! The discount engine as the TypeScript core runs it (packages/core/src/discounts): the pure
//! evaluator (`evaluate.ts` with `bxgy.ts`, `combo.ts`, `gift.ts`, `@commerce/money`
//! `tierGroupsOf`), Combinations (`combine.ts`), and the reads around them (`resolve.ts`:
//! `checkDiscountCode`, `resolveCartDiscount`, `customerUsageCount`; `eligibility.ts`:
//! `shopperFor`, `firstOrderFor`; `quantity-breaks/ab-rules.ts`: `dealArmRules`).
//!
//! Numbers follow JavaScript: every sum is an `f64` and rounding is `Math.round` (halves up),
//! so the amounts come out exactly as Node computes them.
//!
//! Customer **segments** (`evaluateSegment` + `segmentExtras`) are in `segments.rs` (31 Dec);
//! only a segment rule in a shape TypeScript would throw on still errors with
//! `NOT_PORTED_SEGMENTS`, so the caller falls back to Next.
use super::db::WTx;
use super::deals::deal_arm_b;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use indexmap::IndexMap;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

pub const NOT_PORTED_SEGMENTS: &str = "discount limited to customer segments: not ported";

// ---------- numbers ----------

/// `Math.round`: the nearest whole number, halves toward +infinity.
pub fn js_round(x: f64) -> f64 {
    let r = x.floor();
    if x - r >= 0.5 {
        r + 1.0
    } else {
        r
    }
}

/// `roundToWholeUnit` for rupees (minor unit 2): to a whole rupee, halves away from zero.
pub fn round_whole(minor: f64) -> f64 {
    if minor == 0.0 {
        return 0.0;
    }
    minor.signum() * js_round(minor.abs() / 100.0) * 100.0
}

/// `Math.sign(n) * Math.round(Math.abs(n))`.
fn round_half_up(n: f64) -> f64 {
    if n == 0.0 {
        return 0.0;
    }
    n.signum() * js_round(n.abs())
}

/// JS truthiness of a JSON value.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

fn num(v: Option<&Value>) -> f64 {
    v.and_then(Value::as_f64).unwrap_or(f64::NAN)
}

fn strs(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

// ---------- the rule and the cart ----------

#[derive(Clone, Debug, PartialEq)]
pub struct Tier {
    pub quantity: f64,
    pub method: String,
    pub value: f64,
}

pub fn tiers_of(v: Option<&Value>) -> Vec<Tier> {
    v.and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .map(|t| Tier {
                    quantity: num(t.get("quantity")),
                    method: t.get("method").and_then(Value::as_str).unwrap_or("").to_string(),
                    value: num(t.get("value")),
                })
                .collect()
        })
        .unwrap_or_default()
}

/// A `discount` row, as `DiscountRule` reads it.
#[derive(Clone, Debug)]
pub struct Rule {
    pub id: String,
    pub title: String,
    /// The code a shopper types (`discount.code`); None for an automatic discount.
    pub code: Option<String>,
    pub typ: String,
    pub method: String,
    pub value: f64,
    pub min_subtotal: Option<f64>,
    pub min_quantity: Option<f64>,
    pub goal_below: Option<f64>,
    pub applies_to: String,
    pub applies_to_ids: Vec<String>,
    pub product_values: Option<serde_json::Map<String, Value>>,
    pub bxgy: Option<Value>,
    pub combos: Option<Value>,
    pub tiers: Option<Vec<Tier>>,
    pub together: bool,
    pub shipping_states: Vec<String>,
    pub max_shipping: Option<f64>,
    pub eligibility: String,
    pub eligible_ids: Vec<String>,
    pub combines_with: Value,
    pub usage_limit: Option<f64>,
    pub usage_per_customer: Option<f64>,
    pub used_count: f64,
    /// Milliseconds, as a JS `Date` holds them.
    pub starts_at: Option<i64>,
    pub ends_at: Option<i64>,
    pub status: String,
}

pub const RULE_COLS: &str = "id, title, kind, code, type, method, value, min_subtotal_paise, min_quantity, goal_below, \
  applies_to, applies_to_ids, product_values, bxgy, combos, tiers, tier_count_mode, shipping_states, max_shipping_paise, \
  customer_eligibility, eligible_ids, combines_with, usage_limit, usage_per_customer, used_count, starts_at, ends_at, status";

impl Rule {
    pub fn from_row(r: &tokio_postgres::Row) -> Rule {
        let int = |i: usize| r.get::<_, Option<i32>>(i).map(f64::from);
        let ms = |i: usize| r.get::<_, Option<DateTime<Utc>>>(i).map(|d| d.timestamp_millis());
        Rule {
            id: r.get::<_, Uuid>(0).to_string(),
            title: r.get(1),
            // Column 2 (kind) picks the rows in SQL; the code is shown by the discount view.
            code: r.get(3),
            typ: r.get(4),
            method: r.get(5),
            value: r.get::<_, i32>(6) as f64,
            min_subtotal: int(7),
            min_quantity: int(8),
            goal_below: int(9),
            applies_to: r.get(10),
            applies_to_ids: strs(r.get::<_, Option<Value>>(11).as_ref()),
            product_values: r.get::<_, Option<Value>>(12).and_then(|v| v.as_object().cloned()),
            bxgy: r.get::<_, Option<Value>>(13).filter(|v| !v.is_null()),
            combos: r.get::<_, Option<Value>>(14).filter(|v| !v.is_null()),
            tiers: r.get::<_, Option<Value>>(15).filter(|v| !v.is_null()).map(|v| tiers_of(Some(&v))),
            together: r.get::<_, String>(16) == "together",
            shipping_states: strs(r.get::<_, Option<Value>>(17).as_ref()),
            max_shipping: int(18),
            eligibility: r.get(19),
            eligible_ids: strs(r.get::<_, Option<Value>>(20).as_ref()),
            combines_with: r.get::<_, Option<Value>>(21).unwrap_or(Value::Null),
            usage_limit: int(22),
            usage_per_customer: int(23),
            used_count: r.get::<_, i32>(24) as f64,
            starts_at: ms(25),
            ends_at: ms(26),
            status: r.get(27),
        }
    }

    /// A `DiscountRule` in JSON (the parity cases; dates in milliseconds).
    #[allow(dead_code)]
    pub fn from_json(v: &Value) -> Rule {
        let opt = |k: &str| v.get(k).and_then(Value::as_f64);
        let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        Rule {
            id: s("id"),
            title: s("title"),
            code: v.get("code").and_then(Value::as_str).map(String::from),
            typ: s("type"),
            method: s("method"),
            value: num(v.get("value")),
            min_subtotal: opt("minSubtotalPaise"),
            min_quantity: opt("minQuantity"),
            goal_below: opt("goalBelow"),
            applies_to: s("appliesTo"),
            applies_to_ids: strs(v.get("appliesToIds")),
            product_values: v.get("productValues").and_then(Value::as_object).cloned(),
            bxgy: v.get("bxgy").filter(|b| !b.is_null()).cloned(),
            combos: v.get("combos").filter(|b| !b.is_null()).cloned(),
            tiers: v.get("tiers").filter(|b| !b.is_null()).map(|t| tiers_of(Some(t))),
            together: s("tierCountMode") == "together",
            shipping_states: strs(v.get("shippingStates")),
            max_shipping: opt("maxShippingPaise"),
            eligibility: s("customerEligibility"),
            eligible_ids: strs(v.get("eligibleIds")),
            combines_with: v.get("combinesWith").cloned().unwrap_or(Value::Null),
            usage_limit: opt("usageLimit"),
            usage_per_customer: opt("usagePerCustomer"),
            used_count: num(v.get("usedCount")),
            starts_at: v.get("startsAt").and_then(Value::as_i64),
            ends_at: v.get("endsAt").and_then(Value::as_i64),
            status: s("status"),
        }
    }

    /// `discountType`.
    pub fn discount_type(&self) -> &str {
        if !self.typ.is_empty() {
            return &self.typ;
        }
        if self.method == "free_shipping" {
            return "shipping";
        }
        if self.applies_to == "all" {
            "order"
        } else {
            "products"
        }
    }

    /// `discountClass`: buy X get Y, combos and gifts stack as product discounts.
    pub fn class(&self) -> &str {
        match self.discount_type() {
            "bxgy" | "combo" | "gift" => "products",
            t => t,
        }
    }

    /// `isTiered`.
    pub fn is_tiered(&self) -> bool {
        self.tiers.as_ref().is_some_and(|t| !t.is_empty())
    }
}

#[derive(Clone, Debug)]
pub struct Line {
    pub product: String,
    pub variant: Option<String>,
    pub collections: Vec<String>,
    pub quantity: f64,
    pub unit: f64,
}

#[derive(Clone, Debug, Default)]
pub struct DCart {
    pub lines: Vec<Line>,
    pub shipping: f64,
}

#[derive(Clone, Debug, Default)]
pub struct Customer {
    pub id: Option<String>,
    pub segments: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct Ctx {
    pub now_ms: Option<i64>,
    pub customer_uses: f64,
    pub customer: Option<Customer>,
    pub first_order: Option<bool>,
    pub state_code: Option<String>,
    pub already_off: f64,
}

// ---------- quantity tiers (@commerce/money quantity-tiers.ts) ----------

#[derive(Clone, Debug, PartialEq)]
pub struct Next {
    pub tier: Tier,
    pub needed: f64,
    pub amount: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TierGroup {
    pub product_ids: Vec<String>,
    pub items: f64,
    pub gross: f64,
    pub tier: Option<Tier>,
    pub amount: f64,
    pub next: Option<Next>,
}

fn items_of(lines: &[Line]) -> f64 {
    lines.iter().fold(0.0, |n, l| n + l.quantity)
}

fn gross_of(lines: &[Line]) -> f64 {
    lines.iter().fold(0.0, |n, l| n + l.quantity * l.unit)
}

/// `tierAmount`.
pub fn tier_amount(lines: &[Line], tier: &Tier) -> f64 {
    let gross = gross_of(lines);
    match tier.method.as_str() {
        "percent" => 0f64.max(gross.min(round_whole((gross * tier.value) / 10_000.0))),
        "fixed" => lines.iter().fold(0.0, |n, l| n + tier.value.min(l.unit) * l.quantity),
        _ => {
            let items = items_of(lines);
            let total = if items == tier.quantity {
                tier.value
            } else {
                round_whole((tier.value * items) / 1f64.max(tier.quantity))
            };
            0f64.max(gross - total)
        }
    }
}

fn reached(tiers: &[Tier], items: f64) -> Option<&Tier> {
    tiers.iter().fold(None, |best: Option<&Tier>, t| {
        if t.quantity <= items && t.quantity > best.map_or(0.0, |b| b.quantity) {
            Some(t)
        } else {
            best
        }
    })
}

fn sort_by_f64<T>(v: &mut [T], key: impl Fn(&T) -> f64) {
    v.sort_by(|a, b| key(a).partial_cmp(&key(b)).unwrap_or(std::cmp::Ordering::Equal));
}

fn with_more(lines: &[Line], extra: f64) -> Vec<Line> {
    let mut sorted = lines.to_vec();
    sort_by_f64(&mut sorted, |l| l.unit);
    let mut out = lines.to_vec();
    if let Some(c) = sorted.first() {
        out.push(Line { quantity: extra, ..c.clone() });
    }
    out
}

fn unique(ids: impl Iterator<Item = String>) -> Vec<String> {
    let mut seen = HashSet::new();
    ids.filter(|i| seen.insert(i.clone())).collect()
}

fn group_of(lines: &[Line], tiers: &[Tier]) -> TierGroup {
    let items = items_of(lines);
    let tier = reached(tiers, items);
    let amount = tier.map_or(0.0, |t| tier_amount(lines, t));
    let mut up: Vec<&Tier> = tiers.iter().filter(|t| t.quantity > items).collect();
    sort_by_f64(&mut up, |t| t.quantity);
    let next = up
        .into_iter()
        .map(|t| Next { tier: t.clone(), needed: t.quantity - items, amount: tier_amount(&with_more(lines, t.quantity - items), t) })
        .find(|n| n.amount > amount);
    TierGroup {
        product_ids: unique(lines.iter().map(|l| l.product.clone())),
        items,
        gross: gross_of(lines),
        tier: if amount > 0.0 { tier.cloned() } else { None },
        amount,
        next,
    }
}

/// `tierGroupsOf`.
pub fn tier_groups_of(lines: &[Line], tiers: &[Tier], together: bool) -> Vec<TierGroup> {
    if tiers.is_empty() || lines.is_empty() {
        return vec![];
    }
    if together {
        return vec![group_of(lines, tiers)];
    }
    let mut by: IndexMap<String, Vec<Line>> = IndexMap::new();
    for l in lines {
        by.entry(l.product.clone()).or_default().push(l.clone());
    }
    by.values().map(|g| group_of(g, tiers)).collect()
}

// ---------- gift, buy X get Y, combos ----------

/// `giftOutcome`: (amount off, base for the goal, items for the goal).
fn gift_outcome(lines: &[Line], method: &str, value: f64, ids: &[String]) -> (f64, f64, f64) {
    let ids: HashSet<&str> = ids.iter().map(String::as_str).collect();
    let total = gross_of(lines);
    let count = items_of(lines);
    let mut prices: Vec<f64> = lines
        .iter()
        .filter(|l| ids.contains(l.product.as_str()))
        .flat_map(|l| std::iter::repeat_n(l.unit, l.quantity.max(0.0) as usize))
        .collect();
    sort_by_f64(&mut prices, |p| *p);
    prices.truncate(1);
    let given: f64 = prices.iter().fold(0.0, |n, p| n + p);
    let amount = if method == "free_shipping" {
        0.0
    } else {
        prices.iter().fold(0.0, |n, &price| {
            let raw = if method == "percent" { round_whole((price * value) / 10_000.0) } else { value };
            n + 0f64.max(raw.min(price))
        })
    };
    (amount, total - given, count - prices.len() as f64)
}

fn in_scope(l: &Line, scope: Option<&Value>) -> bool {
    let applies = scope.and_then(|s| s.get("appliesTo")).and_then(Value::as_str).unwrap_or("");
    let ids = strs(scope.and_then(|s| s.get("ids")));
    match applies {
        "all" => true,
        "products" => ids.contains(&l.product),
        _ => l.collections.iter().any(|c| ids.contains(c)),
    }
}

fn unit_off(method: &str, value: f64, price: f64) -> f64 {
    let raw = if method == "percent" { round_whole((price * value) / 10_000.0) } else { value };
    0f64.max(raw.min(price))
}

/// `bxgyAmount`.
fn bxgy_amount(lines: &[Line], method: &str, value: f64, rule: &Value) -> f64 {
    struct Unit {
        price: f64,
        buys: bool,
        gets: bool,
    }
    let buys_scope = rule.get("buys");
    let gets_scope = rule.get("gets");
    let units: Vec<Unit> = lines
        .iter()
        .flat_map(|l| {
            let b = in_scope(l, buys_scope);
            let g = in_scope(l, gets_scope);
            (0..l.quantity.max(0.0) as usize).map(move |_| Unit { price: l.unit, buys: b, gets: g })
        })
        .collect();
    let gets_per = 1f64.max(num(gets_scope.and_then(|g| g.get("quantity"))));
    let max_rounds = match rule.get("maxUsesPerOrder") {
        None | Some(Value::Null) => f64::INFINITY,
        Some(v) => num(Some(v)),
    };
    let mut pool: Vec<usize> = (0..units.len()).filter(|&i| units[i].gets).collect();
    sort_by_f64(&mut pool, |&i| units[i].price);
    if buys_scope.and_then(|b| b.get("kind")).and_then(Value::as_str) == Some("amount") {
        let spent = units.iter().filter(|u| u.buys).fold(0.0, |n, u| n + u.price);
        let per = num(buys_scope.and_then(|b| b.get("amountPaise")));
        let earned = if per > 0.0 { (spent / per).floor() } else { 0.0 };
        let limit = earned.min(max_rounds) * gets_per;
        let take = if limit.is_nan() || limit <= 0.0 { 0 } else { limit as usize };
        return pool.iter().take(take).fold(0.0, |n, &i| n + unit_off(method, value, units[i].price));
    }
    let buys_per = 1f64.max(num(buys_scope.and_then(|b| b.get("quantity"))));
    let mut used = vec![false; units.len()];
    let mut amount = 0.0;
    let mut rounds = 0.0;
    while rounds < max_rounds {
        let gets: Vec<usize> = pool.iter().copied().filter(|&i| !used[i]).take(gets_per as usize).collect();
        if (gets.len() as f64) < gets_per {
            break;
        }
        let mut buys: Vec<usize> = (0..units.len()).filter(|&i| units[i].buys && !used[i] && !gets.contains(&i)).collect();
        sort_by_f64(&mut buys, |&i| -units[i].price);
        buys.truncate(buys_per as usize);
        if (buys.len() as f64) < buys_per {
            break;
        }
        for &i in gets.iter().chain(buys.iter()) {
            used[i] = true;
        }
        amount += gets.iter().fold(0.0, |n, &i| n + unit_off(method, value, units[i].price));
        rounds += 1.0;
    }
    amount
}

struct Combo {
    variants: bool,
    items: Vec<(String, f64)>,
    method: String,
    value: f64,
}

fn combos_of(v: Option<&Value>) -> Vec<Combo> {
    v.and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .map(|c| Combo {
                    variants: c.get("scope").and_then(Value::as_str) == Some("variants"),
                    items: c
                        .get("items")
                        .and_then(Value::as_array)
                        .map(|i| {
                            i.iter()
                                .map(|x| (x.get("id").and_then(Value::as_str).unwrap_or("").to_string(), num(x.get("quantity"))))
                                .collect()
                        })
                        .unwrap_or_default(),
                    method: c.get("method").and_then(Value::as_str).unwrap_or("").to_string(),
                    value: num(c.get("value")),
                })
                .collect()
        })
        .unwrap_or_default()
}

fn combo_saving(c: &Combo, gross: f64) -> f64 {
    let raw = match c.method.as_str() {
        "price" => gross - c.value,
        "percent" => round_half_up((gross * c.value) / 10_000.0),
        _ => c.value,
    };
    0f64.max(raw.min(gross))
}

fn take_set(lines: &[Line], left: &[f64], c: &Combo) -> Option<(Vec<f64>, f64)> {
    let mut taken = vec![0.0; lines.len()];
    let mut gross = 0.0;
    for (id, q) in &c.items {
        let mut need = *q;
        let mut order: Vec<usize> = (0..lines.len())
            .filter(|&i| if c.variants { lines[i].variant.as_deref() == Some(id.as_str()) } else { lines[i].product == *id })
            .collect();
        sort_by_f64(&mut order, |&i| -lines[i].unit);
        for i in order {
            if need == 0.0 {
                break;
            }
            let free = left[i] - taken[i];
            let use_ = free.min(need);
            if use_ <= 0.0 {
                continue;
            }
            taken[i] += use_;
            gross += use_ * lines[i].unit;
            need -= use_;
        }
        if need > 0.0 {
            return None;
        }
    }
    Some((taken, gross))
}

/// `comboAmount`'s amount.
fn combo_amount(lines: &[Line], combos: &[Combo]) -> f64 {
    let mut left: Vec<f64> = lines.iter().map(|l| 0f64.max(l.quantity)).collect();
    let usable: Vec<bool> = combos.iter().map(|c| !c.items.is_empty() && c.items.iter().all(|(_, q)| *q >= 1.0)).collect();
    if !usable.iter().any(|u| *u) {
        return 0.0;
    }
    let mut total = 0.0;
    loop {
        let mut best: Option<(Vec<f64>, f64)> = None;
        for (i, c) in combos.iter().enumerate() {
            if !usable[i] {
                continue;
            }
            let Some((taken, gross)) = take_set(lines, &left, c) else { continue };
            let saving = combo_saving(c, gross);
            if saving > 0.0 && best.as_ref().is_none_or(|b| saving > b.1) {
                best = Some((taken, saving));
            }
        }
        let Some((taken, saving)) = best else { break };
        for (i, n) in taken.iter().enumerate() {
            left[i] -= n;
        }
        total += saving;
    }
    total
}

// ---------- evaluate ----------

#[derive(Clone, Debug)]
pub struct Applied {
    pub rule: Rule,
    pub amount: f64,
    pub free_shipping: bool,
    pub free_shipping_max: Option<f64>,
    pub label: String,
    pub parts: Option<Vec<Applied>>,
    pub tier_groups: Option<Vec<TierGroup>>,
}

pub type Outcome = Result<Applied, &'static str>;

fn subtotal(lines: &[Line]) -> f64 {
    gross_of(lines)
}

/// `linesIn`.
pub fn lines_in(lines: &[Line], applies_to: &str, ids: &[String]) -> Vec<Line> {
    if applies_to == "all" {
        return lines.to_vec();
    }
    let set: HashSet<&str> = ids.iter().map(String::as_str).collect();
    if applies_to == "products" {
        return lines.iter().filter(|l| set.contains(l.product.as_str())).cloned().collect();
    }
    lines.iter().filter(|l| l.collections.iter().any(|c| set.contains(c.as_str()))).cloned().collect()
}

fn customer_allowed(d: &Rule, ctx: &Ctx) -> bool {
    let who = if d.eligibility.is_empty() { "all" } else { d.eligibility.as_str() };
    if who == "first_time" {
        return ctx.first_order != Some(false);
    }
    let Some(c) = ctx.customer.as_ref().filter(|_| who != "all") else { return true };
    let ids: HashSet<&str> = d.eligible_ids.iter().map(String::as_str).collect();
    if who == "customers" {
        return c.id.as_deref().is_some_and(|i| ids.contains(i));
    }
    c.segments.iter().any(|s| ids.contains(s.as_str()))
}

fn per_product_values(d: &Rule) -> Option<&serde_json::Map<String, Value>> {
    if d.applies_to != "products" || d.method == "free_shipping" {
        return None;
    }
    d.product_values.as_ref().filter(|m| !m.is_empty())
}

fn per_unit_amount(method: &str, value: f64, unit: f64) -> f64 {
    let raw = if method == "percent" { round_whole((unit * value) / 10_000.0) } else { value };
    0f64.max(raw.min(unit))
}

/// `goalMeasure`: (amount, items).
pub fn goal_measure(cart: &DCart, d: &Rule) -> (f64, f64) {
    let t = d.discount_type();
    if t == "gift" {
        let (_, base, items) = gift_outcome(&cart.lines, &d.method, d.value, &d.applies_to_ids);
        return (base, items);
    }
    let counted = if t == "bxgy" || t == "combo" { cart.lines.clone() } else { lines_in(&cart.lines, &d.applies_to, &d.applies_to_ids) };
    (subtotal(&cart.lines), items_of(&counted))
}

fn ok(d: &Rule, amount: f64) -> Outcome {
    Ok(Applied { rule: d.clone(), amount, free_shipping: false, free_shipping_max: None, label: d.title.clone(), parts: None, tier_groups: None })
}

/// `evaluateDiscount`.
pub fn evaluate(cart: &DCart, d: &Rule, ctx: &Ctx) -> Outcome {
    let now = ctx.now_ms.unwrap_or_else(|| Utc::now().timestamp_millis());
    if d.status != "active" {
        return Err("disabled");
    }
    if d.starts_at.is_some_and(|s| now < s) {
        return Err("not_started");
    }
    if d.ends_at.is_some_and(|e| now > e) {
        return Err("expired");
    }
    if d.usage_limit.is_some_and(|l| d.used_count >= l) {
        return Err("usage_limit");
    }
    if d.usage_per_customer.is_some_and(|l| ctx.customer_uses >= l) {
        return Err("customer_limit");
    }
    if !customer_allowed(d, ctx) {
        return Err(if d.eligibility == "first_time" { "not_first_order" } else { "customer_not_eligible" });
    }
    let t = d.discount_type();
    let total = subtotal(&cart.lines);
    if let Some(below) = d.goal_below {
        let (amount, items) = goal_measure(cart, d);
        if (if d.min_quantity.is_some() { items } else { amount }) >= below {
            return Err("next_tier");
        }
    }
    if t == "gift" {
        let (gift, base, items) = gift_outcome(&cart.lines, &d.method, d.value, &d.applies_to_ids);
        if d.min_subtotal.is_some_and(|m| base < m) {
            return Err("min_subtotal");
        }
        if d.min_quantity.is_some_and(|m| items < m) {
            return Err("min_quantity");
        }
        let amount = gift.min(total);
        if amount <= 0.0 {
            return Err("no_eligible_items");
        }
        return ok(d, amount);
    }
    if d.min_subtotal.is_some_and(|m| total < m) {
        return Err("min_subtotal");
    }
    if t == "bxgy" {
        let raw = match &d.bxgy {
            Some(b) if d.method != "free_shipping" => bxgy_amount(&cart.lines, &d.method, d.value, b),
            _ => 0.0,
        };
        let amount = raw.min(total);
        if amount <= 0.0 || amount.is_nan() {
            return Err("no_eligible_items");
        }
        return ok(d, amount);
    }
    if t == "combo" {
        let amount = combo_amount(&cart.lines, &combos_of(d.combos.as_ref())).min(total);
        if amount <= 0.0 || amount.is_nan() {
            return Err("no_eligible_items");
        }
        return ok(d, amount);
    }
    let lines = lines_in(&cart.lines, &d.applies_to, &d.applies_to_ids);
    if d.min_quantity.is_some_and(|m| items_of(&lines) < m) {
        return Err("min_quantity");
    }
    if lines.is_empty() {
        return Err("no_eligible_items");
    }
    if d.is_tiered() {
        let groups = tier_groups_of(&lines, d.tiers.as_deref().unwrap_or(&[]), d.together);
        let off = groups.iter().fold(0.0, |n, g| n + g.amount);
        if off <= 0.0 || off.is_nan() {
            return Err("min_quantity");
        }
        let mut a = ok(d, off.min(total))?;
        a.tier_groups = Some(groups);
        return Ok(a);
    }
    if t == "shipping" || d.method == "free_shipping" {
        if !d.shipping_states.is_empty() {
            if let Some(code) = ctx.state_code.as_deref().filter(|c| !c.is_empty()) {
                if !d.shipping_states.iter().any(|s| s == code) {
                    return Err("region");
                }
            }
        }
        let mut a = ok(d, 0.0)?;
        a.free_shipping = true;
        a.free_shipping_max = d.max_shipping;
        return Ok(a);
    }
    let already = if t == "order" { ctx.already_off } else { 0.0 };
    let base = 0f64.max(subtotal(&lines) - already);
    let per = per_product_values(d);
    let raw = match per {
        Some(values) => lines.iter().fold(0.0, |sum, l| {
            let v = values.get(&l.product).and_then(Value::as_f64);
            match v {
                Some(v) if v > 0.0 => sum + per_unit_amount(&d.method, v, l.unit) * l.quantity,
                _ => sum,
            }
        }),
        None if d.method == "percent" => round_whole((base * d.value) / 10_000.0),
        None => d.value,
    };
    if per.is_some() && raw == 0.0 {
        return Err("no_eligible_items");
    }
    ok(d, 0f64.max(raw.min(base).min(total)))
}

// ---------- combine.ts ----------

fn combinable(a: &Rule, b: &Rule) -> bool {
    truthy(a.combines_with.get(b.class())) && truthy(b.combines_with.get(a.class()))
}

fn worth(o: &Applied, cart: &DCart) -> f64 {
    o.amount + if o.free_shipping { cart.shipping } else { 0.0 }
}

fn tiered_products(o: &Applied) -> Option<Vec<String>> {
    o.tier_groups.as_ref().map(|g| g.iter().filter(|g| g.amount > 0.0).flat_map(|g| g.product_ids.clone()).collect())
}

fn settle_tiered(ranked: Vec<Applied>) -> Vec<Applied> {
    let mut priced: HashSet<String> = HashSet::new();
    let mut tiered: Vec<usize> = vec![];
    for (i, o) in ranked.iter().enumerate() {
        let Some(ids) = tiered_products(o) else { continue };
        if ids.iter().any(|id| priced.contains(id)) {
            continue;
        }
        priced.extend(ids);
        tiered.push(i);
    }
    if tiered.is_empty() {
        return ranked;
    }
    let is_product = |o: &Applied| o.rule.class() == "products";
    let best = ranked.iter().position(|o| is_product(o) && o.tier_groups.is_none());
    let sum = tiered.iter().fold(0.0, |n, &i| n + ranked[i].amount);
    let keep: Vec<usize> = match best {
        Some(b) if ranked[b].amount > sum => vec![b],
        _ => tiered,
    };
    ranked.into_iter().enumerate().filter(|(i, o)| !is_product(o) || keep.contains(i)).map(|(_, o)| o).collect()
}

/// `combineDiscounts`.
pub fn combine(cart: &DCart, code: Option<Applied>, automatic: Vec<Applied>, contexts: &HashMap<String, Ctx>) -> Option<Applied> {
    let mut sorted = automatic;
    sorted.sort_by(|a, b| worth(b, cart).partial_cmp(&worth(a, cart)).unwrap_or(std::cmp::Ordering::Equal));
    let ranked = settle_tiered(sorted);
    let mut chosen: Vec<Applied> = vec![];
    let mut taken: HashSet<String> = HashSet::new();
    let all: Vec<Applied> = code.into_iter().chain(ranked).collect();
    for o in all {
        let cls = o.rule.class().to_string();
        let beside_tiers = o.tier_groups.is_some() && chosen.iter().all(|c| c.rule.class() != "products" || c.tier_groups.is_some());
        if taken.contains(&cls) && !beside_tiers {
            continue;
        }
        if !chosen.iter().all(|c| combinable(&c.rule, &o.rule)) {
            continue;
        }
        chosen.push(o);
        taken.insert(cls);
    }
    if chosen.len() <= 1 {
        return chosen.into_iter().next();
    }
    let product_off = chosen.iter().filter(|o| o.rule.class() == "products").fold(0.0, |n, o| n + o.amount);
    let parts: Vec<Applied> = chosen
        .into_iter()
        .map(|o| {
            if o.rule.class() != "order" || product_off == 0.0 {
                return o;
            }
            let mut c = contexts.get(&o.rule.id).cloned().unwrap_or_default();
            c.already_off = product_off;
            match evaluate(cart, &o.rule, &c) {
                Ok(again) => again,
                Err(_) => Applied { amount: 0.0, ..o },
            }
        })
        .collect();
    let shipping = parts.iter().find(|o| o.free_shipping);
    let first = &parts[0];
    Some(Applied {
        rule: first.rule.clone(),
        amount: parts.iter().fold(0.0, |n, o| n + o.amount).min(subtotal(&cart.lines)),
        free_shipping: shipping.is_some(),
        free_shipping_max: shipping.and_then(|s| s.free_shipping_max),
        label: parts.iter().map(|o| o.label.as_str()).collect::<Vec<_>>().join(" + "),
        tier_groups: None,
        parts: Some(parts.clone()),
    })
}

/// `tieredParts`: the tiered discounts inside an outcome.
pub fn tiered_parts(outcome: Option<&Applied>) -> Vec<&Applied> {
    let Some(o) = outcome else { return vec![] };
    match &o.parts {
        Some(p) => p.iter().filter(|p| p.tier_groups.is_some()).collect(),
        None if o.tier_groups.is_some() => vec![o],
        None => vec![],
    }
}

// ---------- reads (resolve.ts, eligibility.ts, ab-rules.ts) ----------

/// `normaliseCode`: trimmed (JS whitespace) and upper-cased.
pub fn normalise_code(code: &str) -> String {
    code.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').to_uppercase()
}

/// Who is checking out (`DiscountShopper`).
#[derive(Clone, Debug, Default)]
pub struct Shopper {
    pub email: Option<String>,
    pub phone: Option<String>,
    pub state_code: Option<String>,
}

/// `toCodeRejection`.
pub fn code_rejection(reason: &str) -> &'static str {
    match reason {
        "min_subtotal" => "min_subtotal",
        "min_quantity" => "min_quantity",
        "customer_not_eligible" => "not_eligible",
        "not_first_order" => "first_order_only",
        "usage_limit" | "customer_limit" => "limit_reached",
        "region" | "no_eligible_items" => "not_applicable",
        _ => "invalid",
    }
}

/// `loadDiscountCart`: the cart's own lines (no deal gifts or add-ons) with their collections.
pub async fn load_cart(tx: &WTx<'_>, cart: Uuid) -> Result<DCart, AnyErr> {
    let rows = tx
        .query(
            "select variant.product_id, cart_line.variant_id, cart_line.quantity, cart_line.unit_price_paise \
             from cart_line inner join variant on variant.id = cart_line.variant_id \
             where (cart_line.cart_id = $1 and cart_line.deal_extra is null)",
            &[&cart],
        )
        .await?;
    let lines: Vec<(Uuid, Uuid, i32, i32)> = rows.iter().map(|r| (r.get(0), r.get(1), r.get(2), r.get(3))).collect();
    with_collections(tx, lines.iter().map(|l| (l.0, Some(l.1), l.2 as f64, l.3 as f64)).collect(), 0.0).await
}

/// `withCollections`.
pub async fn with_collections(tx: &WTx<'_>, rows: Vec<(Uuid, Option<Uuid>, f64, f64)>, shipping: f64) -> Result<DCart, AnyErr> {
    let mut seen = HashSet::new();
    let products: Vec<Uuid> = rows.iter().map(|r| r.0).filter(|p| seen.insert(*p)).collect();
    let mut cols: HashMap<Uuid, Vec<String>> = HashMap::new();
    if !products.is_empty() {
        for r in tx.query("select product_id, collection_id from collection_product where product_id = any($1)", &[&products]).await? {
            cols.entry(r.get(0)).or_default().push(r.get::<_, Uuid>(1).to_string());
        }
    }
    Ok(DCart {
        lines: rows
            .into_iter()
            .map(|(p, v, q, u)| Line {
                product: p.to_string(),
                variant: v.map(|v| v.to_string()),
                collections: cols.get(&p).cloned().unwrap_or_default(),
                quantity: q,
                unit: u,
            })
            .collect(),
        shipping,
    })
}

/// `findDiscountByCode`.
pub async fn find_by_code(tx: &WTx<'_>, code: &str) -> Result<Option<Rule>, AnyErr> {
    let rows = tx
        .query(&format!("select {RULE_COLS} from discount where (discount.code = $1 and discount.kind = 'code')"), &[&normalise_code(code)])
        .await?;
    Ok(rows.first().map(Rule::from_row))
}

/// `listAutomaticDiscounts` (no order: as Postgres returns them, like the TS query).
pub async fn list_automatic(tx: &WTx<'_>) -> Result<Vec<Rule>, AnyErr> {
    let rows = tx
        .query(&format!("select {RULE_COLS} from discount where (discount.kind = 'automatic' and discount.status = 'active')"), &[])
        .await?;
    Ok(rows.iter().map(Rule::from_row).collect())
}

/// `dealArmRules`: deals under a running A/B test priced as the cart visitor's version.
pub async fn deal_arm_rules(tx: &WTx<'_>, cart: Uuid, rules: Vec<Rule>) -> Result<Vec<Rule>, AnyErr> {
    let ids: Vec<Uuid> = rules.iter().filter(|r| r.is_tiered()).filter_map(|r| Uuid::parse_str(&r.id).ok()).collect();
    if ids.is_empty() {
        return Ok(rules);
    }
    let tested = tx
        .query(
            "select discount_id, ab_test from quantity_break_deal where discount_id = any($1) and ab_test->>'status' = 'running'",
            &[&ids],
        )
        .await?;
    if tested.is_empty() {
        return Ok(rules);
    }
    let visitor: Option<String> =
        tx.query("select visitor_id from cart where id = $1", &[&cart]).await?.first().and_then(|r| r.get(0));
    let by: HashMap<String, Value> =
        tested.iter().map(|r| (r.get::<_, Uuid>(0).to_string(), r.get::<_, Option<Value>>(1).unwrap_or(Value::Null))).collect();
    Ok(rules
        .into_iter()
        .filter_map(|rule| {
            let Some(test) = by.get(&rule.id) else { return Some(rule) };
            if !deal_arm_b(Some(test), visitor.as_deref()) {
                return Some(rule);
            }
            let b = test.get("b");
            if b.and_then(|b| b.get("kind")).and_then(Value::as_str) == Some("none") {
                return None;
            }
            let mut tiers = tiers_of(b.and_then(|b| b.get("tiers")));
            sort_by_f64(&mut tiers, |t| t.quantity);
            Some(Rule { tiers: Some(tiers), ..rule })
        })
        .collect())
}

/// `orderPhoneForms`.
pub fn order_phone_forms(raw: Option<&str>) -> Vec<String> {
    let text = raw.map(str::trim).unwrap_or("");
    let digits: String = text.chars().filter(char::is_ascii_digit).collect();
    if digits.len() < 7 {
        return vec![];
    }
    let abroad = text.starts_with('+') && !text.starts_with("+91");
    let forms = if abroad {
        vec![format!("+{digits}"), digits.clone()]
    } else {
        let local = &digits[digits.len().saturating_sub(10)..];
        vec![local.to_string(), format!("91{local}"), format!("+91{local}"), format!("+91 {local}"), format!("0{local}")]
    };
    unique(forms.into_iter())
}

fn clean_email(e: Option<&str>) -> Option<String> {
    e.map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty())
}

/// `shopperFor`: None before an email is known; the shopper's segments (`segments.rs`) where a
/// rule is limited to segments (a segment rule in a shape TypeScript would throw on errors with
/// `NOT_PORTED_SEGMENTS`, so the caller hands back).
pub async fn shopper_for(tx: &WTx<'_>, email: Option<&str>, rules: &[Rule]) -> Result<Option<Customer>, AnyErr> {
    let Some(address) = clean_email(email) else { return Ok(None) };
    let limited: Vec<&Rule> = rules.iter().filter(|r| !r.eligibility.is_empty() && r.eligibility != "all").collect();
    if limited.is_empty() {
        return Ok(Some(Customer::default()));
    }
    let Some((id, facts)) = super::segments::customer_facts(tx, &address).await? else { return Ok(Some(Customer::default())) };
    // The segments the rules limited to segments name, in first-seen order without repeats.
    let mut wanted: Vec<String> = vec![];
    for r in limited.iter().filter(|r| r.eligibility == "segments") {
        for s in &r.eligible_ids {
            if !wanted.contains(s) {
                wanted.push(s.clone());
            }
        }
    }
    if wanted.is_empty() {
        return Ok(Some(Customer { id: Some(id.to_string()), segments: vec![] }));
    }
    let segments = super::segments::customer_segments(tx, id, facts, &wanted, Utc::now()).await?;
    Ok(Some(Customer { id: Some(id.to_string()), segments }))
}

/// `firstOrderFor`.
pub async fn first_order_for(tx: &WTx<'_>, shopper: &Shopper, rules: &[Rule]) -> Result<Option<bool>, AnyErr> {
    if !rules.iter().any(|r| r.eligibility == "first_time") {
        return Ok(None);
    }
    let email = clean_email(shopper.email.as_deref());
    let phones = order_phone_forms(shopper.phone.as_deref());
    if email.is_none() && phones.is_empty() {
        return Ok(None);
    }
    let rows = tx
        .query(
            "select o.id from \"order\" o where o.status not in ('draft', 'cancelled') and o.is_test = false \
               and o.payment_status <> 'unpaid' and ( \
                 ($1::text is not null and lower(o.email) = $1) \
                 or ($1::text is not null and o.customer_id in (select c.id from customer c where lower(c.email) = $1)) \
                 or o.phone = any($2)) limit 1",
            &[&email, &phones],
        )
        .await?;
    Ok(Some(rows.is_empty()))
}

/// `customerUsageCount`.
pub async fn customer_usage_count(tx: &WTx<'_>, discount: &str, shopper: &Shopper) -> Result<f64, AnyErr> {
    let mail = clean_email(shopper.email.as_deref());
    let phones = order_phone_forms(shopper.phone.as_deref());
    if mail.is_none() && phones.is_empty() {
        return Ok(0.0);
    }
    let id = Uuid::parse_str(discount)?;
    let rows = tx
        .query(
            "select count(*)::int from discount_usage u inner join \"order\" o on o.id = u.order_id \
             where u.discount_id = $1 and u.counted = true and (($2::text is not null and u.email = $2) or o.phone = any($3))",
            &[&id, &mail, &phones],
        )
        .await?;
    Ok(rows.first().map_or(0, |r| r.get::<_, i32>(0)) as f64)
}

async fn context_for(tx: &WTx<'_>, rule: &Rule, s: &Shopper, customer: &Option<Customer>, first: Option<bool>) -> Result<Ctx, AnyErr> {
    Ok(Ctx {
        now_ms: None,
        customer_uses: customer_usage_count(tx, &rule.id, s).await?,
        customer: customer.clone(),
        first_order: first,
        state_code: s.state_code.clone(),
        already_off: 0.0,
    })
}

/// `checkDiscountCode`: Ok(outcome) or Err(the coarse rejection).
pub async fn check_code(tx: &WTx<'_>, cart: Uuid, code: &str, s: &Shopper) -> Result<Result<Applied, &'static str>, AnyErr> {
    let Some(rule) = find_by_code(tx, code).await? else { return Ok(Err("invalid")) };
    let dc = load_cart(tx, cart).await?;
    let rules = [rule];
    let customer = shopper_for(tx, s.email.as_deref(), &rules).await?;
    let first = first_order_for(tx, s, &rules).await?;
    let ctx = context_for(tx, &rules[0], s, &customer, first).await?;
    Ok(evaluate(&dc, &rules[0], &ctx).map_err(code_rejection))
}

/// What `resolveCartDiscount` answers.
pub struct Resolved {
    pub outcome: Option<Applied>,
    /// Why a typed code does not apply; read by the checkout discount view (`cartDiscountView`).
    pub code_rejected: Option<&'static str>,
    /// The quantity deals this cart could still reach a (higher) tier of (`tierNudges`).
    pub nudges: Vec<TierNudge>,
}

/// `TierNudge`: "Add 1 more and save ₹1,125".
#[derive(Clone, Debug, PartialEq)]
pub struct TierNudge {
    pub discount_id: String,
    pub title: String,
    pub product_ids: Vec<String>,
    pub needed: f64,
    pub tier: Tier,
    pub amount: f64,
}

/// `tierNudges` (discounts/tiers.ts): the next tiers within reach, nearest first. Only when no
/// other product discount prices the cart (checkout gives one product discount). `evaluated`:
/// each tiered automatic rule with its outcome (Err = its refusal).
pub fn tier_nudges(cart: &DCart, outcome: Option<&Applied>, evaluated: &[(&Rule, Result<(), &'static str>)]) -> Vec<TierNudge> {
    let parts: Vec<&Applied> = match outcome {
        Some(o) => match &o.parts {
            Some(p) => p.iter().collect(),
            None => vec![o],
        },
        None => vec![],
    };
    if parts.iter().any(|p| p.rule.class() == "products" && p.tier_groups.is_none()) {
        return vec![];
    }
    let mut out: Vec<TierNudge> = vec![];
    for (d, o) in evaluated {
        if let Err(reason) = o {
            if *reason != "min_quantity" {
                continue;
            }
        }
        let groups = tier_groups_of(&lines_in(&cart.lines, &d.applies_to, &d.applies_to_ids), d.tiers.as_deref().unwrap_or(&[]), d.together);
        for g in groups {
            if let Some(n) = g.next {
                out.push(TierNudge { discount_id: d.id.clone(), title: d.title.clone(), product_ids: g.product_ids.clone(), needed: n.needed, tier: n.tier, amount: n.amount });
            }
        }
    }
    // Stable, as `Array.prototype.sort`: needed up, then the bigger saving first.
    out.sort_by(|a, b| a.needed.partial_cmp(&b.needed).unwrap_or(std::cmp::Ordering::Equal).then(b.amount.partial_cmp(&a.amount).unwrap_or(std::cmp::Ordering::Equal)));
    out
}

/// `resolveCartDiscount`.
pub async fn resolve_cart_discount(tx: &WTx<'_>, cart: Uuid, code: Option<&str>, s: &Shopper) -> Result<Resolved, AnyErr> {
    let code = code.filter(|c| !c.is_empty());
    let code_rule = match code {
        Some(c) => find_by_code(tx, c).await?,
        None => None,
    };
    let listed = list_automatic(tx).await?;
    let automatic = deal_arm_rules(tx, cart, listed).await?;
    if code_rule.is_none() && automatic.is_empty() {
        return Ok(Resolved { outcome: None, code_rejected: code.map(|_| "invalid"), nudges: vec![] });
    }
    let rules: Vec<Rule> = code_rule.iter().cloned().chain(automatic.iter().cloned()).collect();
    let dc = load_cart(tx, cart).await?;
    let customer = shopper_for(tx, s.email.as_deref(), &rules).await?;
    let first = first_order_for(tx, s, &rules).await?;
    let mut contexts: HashMap<String, Ctx> = HashMap::new();
    for r in &rules {
        let c = context_for(tx, r, s, &customer, first).await?;
        contexts.insert(r.id.clone(), c);
    }
    let eval = |r: &Rule| evaluate(&dc, r, contexts.get(&r.id).unwrap_or(&Ctx::default()));
    let mut code_outcome = None;
    let mut code_rejected = if code.is_some() && code_rule.is_none() { Some("invalid") } else { None };
    if let Some(r) = &code_rule {
        match eval(r) {
            Ok(o) => code_outcome = Some(o),
            Err(reason) => code_rejected = Some(code_rejection(reason)),
        }
    }
    let autos: Vec<Applied> = automatic.iter().filter_map(|r| eval(r).ok()).collect();
    let outcome = combine(&dc, code_outcome, autos, &contexts);
    let tiered: Vec<&Rule> = automatic.iter().filter(|r| r.is_tiered()).collect();
    let evaluated: Vec<(&Rule, Result<(), &'static str>)> = tiered.iter().map(|r| (*r, eval(r).map(|_| ()))).collect();
    let nudges = tier_nudges(&dc, outcome.as_ref(), &evaluated);
    Ok(Resolved { outcome, code_rejected, nudges })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(p: &str, q: f64, u: f64) -> Line {
        Line { product: p.into(), variant: None, collections: vec![], quantity: q, unit: u }
    }

    #[test]
    fn rounding_like_js() {
        assert_eq!(round_whole(1_234_550.0 / 100.0), 12_300.0); // 12345.5 paise -> 123 rupees
        assert_eq!(round_whole(15_050.0), 15_100.0);
        assert_eq!(round_whole(-15_050.0), -15_100.0);
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0);
    }

    #[test]
    fn tiers() {
        let t = vec![
            Tier { quantity: 2.0, method: "percent".into(), value: 1000.0 },
            Tier { quantity: 3.0, method: "price".into(), value: 600_000.0 },
        ];
        let g = tier_groups_of(&[line("a", 2.0, 249_900.0)], &t, false);
        assert_eq!(g[0].amount, 50_000.0); // 10% of 4998 rupees = 499.8 -> 500 rupees
        assert_eq!(g[0].next.as_ref().unwrap().needed, 1.0);
        let g = tier_groups_of(&[line("a", 4.0, 249_900.0)], &t, false);
        assert_eq!(g[0].amount, 999_600.0 - 800_000.0);
    }

    fn summary(o: &Outcome) -> Value {
        match o {
            Err(r) => serde_json::json!({ "ok": false, "reason": r }),
            Ok(a) => serde_json::json!({
                "ok": true,
                "id": a.rule.id,
                "amount": a.amount,
                "freeShipping": a.free_shipping,
                "freeShippingMax": a.free_shipping_max,
                "label": a.label,
                "tierGroups": a.tier_groups.as_ref().map(|g| g.iter().map(|g| serde_json::json!({
                    "productIds": g.product_ids,
                    "items": g.items,
                    "grossPaise": g.gross,
                    "tier": g.tier.as_ref().map(|t| serde_json::json!({ "quantity": t.quantity, "method": t.method, "value": t.value })),
                    "amountPaise": g.amount,
                    "next": g.next.as_ref().map(|n| serde_json::json!({
                        "tier": { "quantity": n.tier.quantity, "method": n.tier.method, "value": n.tier.value },
                        "needed": n.needed,
                        "amountPaise": n.amount,
                    })),
                })).collect::<Vec<_>>()),
                "parts": a.parts.as_ref().map(|p| p.iter().map(|p| serde_json::json!({
                    "id": p.rule.id, "amount": p.amount, "freeShipping": p.free_shipping,
                })).collect::<Vec<_>>()),
            }),
        }
    }

    /// Numbers as JSON compares them: 3.0 and 3 are the same number.
    fn norm(v: &Value) -> Value {
        match v {
            Value::Number(n) => serde_json::json!(n.as_f64().unwrap_or(0.0)),
            Value::Array(a) => Value::Array(a.iter().map(norm).collect()),
            Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), norm(v))).collect()),
            x => x.clone(),
        }
    }

    /// `tools/actions_parity/discount-cases.json` (made by `gen_discounts.ts`): every rule
    /// evaluated alone and the combination, against the TS answers.
    #[test]
    fn discount_parity_cases() {
        let path = std::env::var("DISCOUNT_CASES").unwrap_or_else(|_| {
            concat!(env!("CARGO_MANIFEST_DIR"), "/tools/actions_parity/discount-cases.json").to_string()
        });
        let Ok(text) = std::fs::read_to_string(&path) else {
            eprintln!("no {path}: run gen_discounts.ts first (skipped)");
            return;
        };
        let cases: Vec<Value> = serde_json::from_str(&text).unwrap();
        let (mut checked, mut bad) = (0, 0);
        for (i, c) in cases.iter().enumerate() {
            let cart = DCart {
                lines: c["cart"]["lines"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|l| Line {
                        product: l["productId"].as_str().unwrap().into(),
                        variant: l["variantId"].as_str().map(String::from),
                        collections: strs(l.get("collectionIds")),
                        quantity: l["quantity"].as_f64().unwrap(),
                        unit: l["unitPricePaise"].as_f64().unwrap(),
                    })
                    .collect(),
                shipping: c["cart"]["shippingPaise"].as_f64().unwrap_or(0.0),
            };
            let rules: Vec<Rule> = c["rules"].as_array().unwrap().iter().map(Rule::from_json).collect();
            let ctxs: Vec<Ctx> = c["contexts"]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| Ctx {
                    now_ms: x["now"].as_i64(),
                    customer_uses: x["customerUses"].as_f64().unwrap_or(0.0),
                    customer: x.get("customer").filter(|v| !v.is_null()).map(|v| Customer {
                        id: v["id"].as_str().map(String::from),
                        segments: strs(v.get("segmentIds")),
                    }),
                    first_order: x.get("firstOrder").and_then(Value::as_bool),
                    state_code: x.get("stateCode").and_then(Value::as_str).map(String::from),
                    already_off: 0.0,
                })
                .collect();
            let evals: Vec<Outcome> = rules.iter().zip(&ctxs).map(|(r, x)| evaluate(&cart, r, x)).collect();
            for (j, e) in evals.iter().enumerate() {
                checked += 1;
                if norm(&summary(e)) != norm(&c["evals"][j]) {
                    bad += 1;
                    if bad < 6 {
                        eprintln!("case {i} rule {j}: rust {} ts {}", summary(e), c["evals"][j]);
                    }
                }
            }
            let contexts: HashMap<String, Ctx> = rules.iter().zip(&ctxs).map(|(r, x)| (r.id.clone(), x.clone())).collect();
            let code = evals[0].clone().ok();
            let autos: Vec<Applied> = evals[1..].iter().filter_map(|e| e.clone().ok()).collect();
            let combined = combine(&cart, code, autos, &contexts).map_or(Value::Null, |a| summary(&Ok(a)));
            checked += 1;
            if norm(&combined) != norm(&c["combined"]) {
                bad += 1;
                if bad < 6 {
                    eprintln!("case {i} combined: rust {combined} ts {}", c["combined"]);
                }
            }
        }
        eprintln!("DISCOUNT PARITY {checked} answers, {bad} mismatches");
        assert_eq!(bad, 0);
    }

    #[test]
    fn phone_forms() {
        assert_eq!(order_phone_forms(Some("+91 98765 43210")), vec!["9876543210", "919876543210", "+919876543210", "+91 9876543210", "09876543210"]);
        assert_eq!(order_phone_forms(Some("+61 412 345 678")), vec!["+61412345678", "61412345678"]);
        assert!(order_phone_forms(Some("123")).is_empty());
    }
}
