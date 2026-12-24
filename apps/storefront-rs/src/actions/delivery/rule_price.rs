//! A product rule's price and the COD fee (`rule-price.ts`).
use super::price::round_price;
use super::routes::Route;
use super::rules::{item_hits, live_for};
use super::{CartItem, DeliveryOption, PricedRoute, RouteRule, RulePrice, Tri};

fn changes_price(p: &RulePrice) -> bool {
    p.mode != "option" || p.free_above_paise.is_some() || p.packing_paise.unwrap_or(0.0) > 0.0
}

/// `RulePriceContext`.
#[derive(Clone)]
pub struct Ctx {
    pub prices: Vec<RulePrice>,
    pub order_value: f64,
}

/// `cartRulePrices`.
pub fn cart_rule_prices(rules: &[RouteRule], option_id: &str, items: &[CartItem]) -> Option<Vec<RulePrice>> {
    let live = live_for(rules, option_id);
    let mut out = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    let mut unruled = false;
    for item in items {
        let (winning, _) = item_hits(&live, item);
        if winning.is_empty() && !unruled {
            unruled = true;
            out.push(RulePrice::option());
        }
        for r in winning {
            if seen.contains(&r.id.as_str()) {
                continue;
            }
            seen.push(&r.id);
            out.push(r.price.clone().unwrap_or_else(RulePrice::option));
        }
    }
    out.iter().any(changes_price).then_some(out)
}

fn is_free(p: &RulePrice, value: f64) -> bool {
    p.mode == "free" || p.free_above_paise.is_some_and(|f| value >= f)
}

fn own_fixed(p: &RulePrice, carrier: Option<&str>, value: f64) -> Option<f64> {
    if p.mode == "fixed" && !is_free(p, value) {
        carrier.and_then(|c| p.courier_paise.as_ref()?.get(c).copied())
    } else {
        None
    }
}

#[derive(PartialEq)]
enum Kind {
    Option,
    Free,
    Fixed,
}

fn charge_for(p: &RulePrice, normal: &PricedRoute, insurance: f64, value: f64, carrier: Option<&str>) -> (f64, Kind) {
    if is_free(p, value) {
        return (0.0, Kind::Free);
    }
    if p.mode == "fixed" {
        let fixed = own_fixed(p, carrier, value).or(p.fixed_paise).unwrap_or(0.0);
        return (fixed + insurance, Kind::Fixed);
    }
    (normal.price_paise, Kind::Option)
}

/// `packingFor`.
pub fn packing_for(ctx: &Ctx) -> f64 {
    ctx.prices.iter().filter(|p| !is_free(p, ctx.order_value)).fold(0.0, |s, p| s + p.packing_paise.unwrap_or(0.0))
}

fn ticked(priced: &PricedRoute, option: &DeliveryOption, insured: bool, required: bool) -> f64 {
    match priced.insurance_paise {
        Some(i) if insured && !required && i != 0.0 => round_price(i, &option.price.rounding),
        _ => 0.0,
    }
}

/// `codExtraPaise`.
pub fn cod_extra(route: &Route) -> Option<f64> {
    if route.cod_available == Some(false) {
        return None;
    }
    let prepaid = route.cost_paise.unwrap_or(0.0);
    let more = (route.cod_cost_paise.unwrap_or(prepaid) - prepaid).max(0.0);
    Some((more / 1000.0).ceil() * 1000.0)
}

/// `withSeparateCodFee`.
pub fn with_separate_cod_fee(priced: &PricedRoute, route: &Route) -> PricedRoute {
    let fee = cod_extra(route).unwrap_or(0.0);
    PricedRoute {
        courier_cost_paise: route.cod_cost_paise.or(route.cost_paise).unwrap_or(priced.courier_cost_paise),
        cod_fee_paise: if fee > 0.0 { Tri::Val(fee) } else { Tri::Null },
        ..priced.clone()
    }
}

/// `withRulePrice`.
pub fn with_rule_price(priced: &PricedRoute, route: &Route, option: &DeliveryOption, ctx: &Ctx, insured: bool, cod: bool, required: bool) -> PricedRoute {
    let insurance = ticked(priced, option, insured, required);
    let mut charges = ctx.prices.iter().map(|p| charge_for(p, priced, insurance, ctx.order_value, Some(&route.carrier_key)));
    let first = charges.next().expect("rule prices are never empty");
    let top = charges.fold(first, |a, b| if b.0 > a.0 || (b.0 == a.0 && b.1 == Kind::Option) { b } else { a });
    let packing = packing_for(ctx);
    let mut price = top.0 + packing;
    let mut list = match top.1 {
        Kind::Option => priced.list_price_paise + packing,
        Kind::Free => priced.list_price_paise.max(price),
        Kind::Fixed => price,
    };
    if !cod {
        return PricedRoute { price_paise: price, list_price_paise: list.max(price), ..priced.clone() };
    }
    if option.cod.fee == "separate" {
        return with_separate_cod_fee(&PricedRoute { price_paise: price, list_price_paise: list, ..priced.clone() }, route);
    }
    let fee = cod_extra(route).unwrap_or(0.0);
    price += fee;
    list += fee;
    PricedRoute {
        price_paise: price,
        list_price_paise: list.max(price),
        courier_cost_paise: route.cod_cost_paise.or(route.cost_paise).unwrap_or(priced.courier_cost_paise),
        ..priced.clone()
    }
}

/// `ruleCardPricer`: the data it closes over.
pub struct CardPricer {
    before: PricedRoute,
    after_price: f64,
    option_rounding: String,
    ctx: Ctx,
    insured: bool,
    required: bool,
}

pub fn rule_card_pricer(before: &PricedRoute, after: &PricedRoute, option: &DeliveryOption, ctx: &Ctx, insured: bool, required: bool) -> Option<CardPricer> {
    let names = ctx.prices.iter().any(|p| p.mode == "fixed" && p.courier_paise.as_ref().is_some_and(|m| !m.is_empty()));
    names.then(|| CardPricer {
        before: before.clone(),
        after_price: after.price_paise,
        option_rounding: option.price.rounding.clone(),
        ctx: ctx.clone(),
        insured,
        required,
    })
}

impl CardPricer {
    fn ticked(&self, p: &PricedRoute) -> f64 {
        match p.insurance_paise {
            Some(i) if self.insured && !self.required && i != 0.0 => round_price(i, &self.option_rounding),
            _ => 0.0,
        }
    }
    pub fn price(&self, route: &Route, priced: &PricedRoute, from_pick: &PricedRoute) -> PricedRoute {
        let value = self.ctx.order_value;
        let pick_ins = self.ticked(&self.before);
        let packing = packing_for(&self.ctx);
        let lift = from_pick.price_paise - self.after_price;
        let insurance = self.ticked(priced);
        let mut top = f64::NEG_INFINITY;
        let mut own = false;
        for p in &self.ctx.prices {
            let named = own_fixed(p, Some(&route.carrier_key), value);
            let paise = match named {
                Some(n) => n + insurance,
                None => charge_for(p, &self.before, pick_ins, value, None).0 + lift,
            };
            if paise > top || (paise == top && named.is_none()) {
                top = paise;
                own = named.is_some();
            }
        }
        let price = top + packing;
        let struck = (from_pick.list_price_paise - from_pick.price_paise).max(0.0);
        PricedRoute { price_paise: price, list_price_paise: if own { price } else { price + struck }, ..from_pick.clone() }
    }
}
