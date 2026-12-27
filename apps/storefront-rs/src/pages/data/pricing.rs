//! Market prices, as @commerce/money presentment.ts and core markets/rates.ts
//! (`storeMarketPricing`, `withCatalogPricing`) and apps/storefront `marketPricingFor`: a rupee
//! price in a market's currency, as hundredths of that currency (what Liquid's `| money` reads).
use super::db::Tx;
use super::names;
use super::AnyErr;
use std::collections::HashMap;
use uuid::Uuid;

#[derive(Clone, Debug, PartialEq)]
pub struct MarketPricing {
    pub currency: String,
    pub rate: f64,
    pub adjustment_bp: f64,
    /// `none`, `whole`, `x99`
    pub rounding: String,
    pub fixed_minor: HashMap<Uuid, i64>,
    pub compare_at_fixed_minor: HashMap<Uuid, i64>,
    pub hide_compare_at: bool,
}

/// JavaScript's `Math.round`: halves go up.
pub fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

pub fn minor_digits(currency: &str) -> u32 {
    names::MONEY.iter().find(|m| m.code == currency).map(|m| m.minor).unwrap_or(2)
}

pub fn is_currency(code: &str) -> bool {
    names::MONEY.iter().any(|m| m.code == code)
}

fn is_rupee(p: &MarketPricing) -> bool {
    p.currency == "INR" && p.rate == 1.0 && p.adjustment_bp == 0.0
}

impl MarketPricing {
    fn fixed(&self, variant: Option<Uuid>) -> Option<i64> {
        variant.and_then(|v| self.fixed_minor.get(&v).copied())
    }
}

/// `presentmentMinor`.
pub fn presentment_minor(paise: i64, p: &MarketPricing, variant: Option<Uuid>) -> i64 {
    if let Some(f) = p.fixed(variant) {
        if paise > 0 {
            return f;
        }
    }
    if is_rupee(p) {
        return paise;
    }
    if paise == 0 {
        return 0;
    }
    let sign = if paise < 0 { -1.0 } else { 1.0 };
    let digits = minor_digits(&p.currency);
    let scale = 10f64.powi(digits as i32);
    let major = (paise.abs() as f64 / 100.0) * p.rate * (1.0 + p.adjustment_bp / 10_000.0);
    let units = match p.rounding.as_str() {
        "whole" => js_round(major) * scale,
        "x99" => {
            if digits == 0 {
                major.ceil()
            } else {
                ((major + 1e-9).floor() + 1.0) * scale - scale / 100.0
            }
        }
        _ => js_round(major * scale),
    };
    (sign * units.max(0.0)) as i64
}

/// `presentmentCents`.
pub fn presentment_cents(paise: i64, p: Option<&MarketPricing>, variant: Option<Uuid>) -> i64 {
    let Some(p) = p else { return paise };
    if is_rupee(p) && p.fixed(variant).is_none() {
        return paise;
    }
    let minor = presentment_minor(paise, p, variant) as f64;
    js_round(minor / 10f64.powi(minor_digits(&p.currency) as i32) * 100.0) as i64
}

/// `presentmentCompareAtCents`.
pub fn compare_at_cents(mrp: Option<i64>, price: i64, p: Option<&MarketPricing>, variant: Option<Uuid>) -> Option<i64> {
    let Some(p) = p else {
        return mrp.filter(|m| *m > price);
    };
    let shown = presentment_minor(price, p, variant);
    let compare = if p.fixed(variant).is_some() {
        variant.and_then(|v| p.compare_at_fixed_minor.get(&v).copied())
    } else if p.hide_compare_at || mrp.is_none_or(|m| m <= price) {
        None
    } else {
        Some(presentment_minor(mrp.unwrap(), p, None))
    };
    let minor = compare.filter(|c| *c > shown)?;
    if is_rupee(p) && p.fixed(variant).is_none() {
        return Some(minor);
    }
    Some(js_round(minor as f64 / 10f64.powi(minor_digits(&p.currency) as i32) * 100.0) as i64)
}

/// `pricedForMarket` for one variant: its price and compare-at price in the market.
pub fn priced_variant(price: i64, compare: Option<i64>, id: Uuid, p: &MarketPricing) -> (i64, Option<i64>) {
    let shown = presentment_cents(price, Some(p), Some(id));
    let cmp = if price == 0 && compare.is_none() { None } else { compare_at_cents(compare, price, Some(p), Some(id)) };
    (shown, cmp)
}

/// `combineAdjustments`.
fn combine(market: f64, catalog: f64) -> f64 {
    market + catalog + (market * catalog) / 10_000.0
}

/// The market's catalog when it sells chosen products only (`requestCatalogId`), else None.
pub async fn catalog_for(tx: &Tx<'_>, market: Uuid) -> Result<Option<Uuid>, AnyErr> {
    let rows = tx
        .query(
            "select c.id, c.scope from market m join catalog c on c.id = m.catalog_id \
             where c.status = 'active' and m.id = $1",
            &[&market],
        )
        .await?;
    Ok(rows.first().and_then(|r| (r.get::<_, String>(1) == "chosen").then(|| r.get(0))))
}

/// `marketPricingFor(storeId, marketId)`: null for no market, a market without a rate yet, or a
/// rupee market with no adjustment.
pub async fn market_pricing_for(tx: &Tx<'_>, market: Option<Uuid>) -> Result<Option<MarketPricing>, AnyErr> {
    let Some(market) = market else { return Ok(None) };
    let rows = tx
        .query(
            "select currency, manual_rate::float8, price_adjustment_bp, rounding from market where id = $1",
            &[&market],
        )
        .await?;
    let Some(r) = rows.first() else { return Ok(None) };
    let currency: String = r.get(0);
    let manual: Option<f64> = r.get(1);
    let adjustment: i32 = r.get(2);
    let rounding: String = r.get(3);
    let reference: Option<f64> = if manual.is_none() && currency != "INR" {
        tx.query(
            "select rate::float8 from exchange_rate where base = 'INR' and quote = $1 order by as_of desc limit 1",
            &[&currency],
        )
        .await?
        .first()
        .map(|r| r.get(0))
    } else {
        None
    };
    // `marketPricing`
    let rate = if currency == "INR" {
        Some(1.0)
    } else if let Some(m) = manual.filter(|m| *m > 0.0) {
        Some(m)
    } else {
        reference
    };
    let Some(rate) = rate.filter(|r| *r > 0.0) else { return Ok(None) };
    let mut p = MarketPricing {
        currency: currency.clone(),
        rate,
        adjustment_bp: adjustment as f64,
        rounding,
        fixed_minor: HashMap::new(),
        compare_at_fixed_minor: HashMap::new(),
        hide_compare_at: false,
    };
    // `withCatalogPricing` with `storeMarketCatalogs`' pricing.
    if currency != "INR" {
        let cat = tx
            .query(
                "select c.id, c.price_adjustment_bp, c.include_compare_at from market m join catalog c on c.id = m.catalog_id \
                 where c.status = 'active' and m.id = $1",
                &[&market],
            )
            .await?;
        if let Some(c) = cat.first() {
            let cid: Uuid = c.get(0);
            let cat_bp: i32 = c.get(1);
            let include: bool = c.get(2);
            let prices = tx
                .query(
                    "select variant_id, amount_minor::int8, compare_at_minor::int8 from catalog_price where catalog_id = $1 and currency = $2",
                    &[&cid, &currency],
                )
                .await?;
            let fixed: HashMap<Uuid, i64> = prices.iter().map(|r| (r.get(0), r.get(1))).collect();
            let compare: HashMap<Uuid, i64> =
                prices.iter().filter_map(|r| r.get::<_, Option<i64>>(2).map(|c| (r.get(0), c))).collect();
            if cat_bp != 0 || !fixed.is_empty() || !include {
                p.adjustment_bp = combine(p.adjustment_bp, cat_bp as f64);
                p.fixed_minor = fixed;
                p.compare_at_fixed_minor = compare;
                p.hide_compare_at = !include;
            }
        }
    }
    if p.currency == "INR" && p.adjustment_bp == 0.0 {
        return Ok(None);
    }
    Ok(Some(p))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn p(cur: &str, rate: f64, bp: f64, r: &str) -> MarketPricing {
        MarketPricing {
            currency: cur.into(),
            rate,
            adjustment_bp: bp,
            rounding: r.into(),
            fixed_minor: HashMap::new(),
            compare_at_fixed_minor: HashMap::new(),
            hide_compare_at: false,
        }
    }
    #[test]
    fn converts_like_money() {
        assert_eq!(presentment_cents(100_00, Some(&p("AED", 0.044, 0.0, "none")), None), 440);
        assert_eq!(presentment_cents(100_00, Some(&p("USD", 0.012, 0.0, "x99")), None), 199);
        assert_eq!(presentment_cents(100_00, Some(&p("JPY", 1.75, 0.0, "none")), None), 17500);
        assert_eq!(presentment_cents(100_00, None, None), 100_00);
    }
}
