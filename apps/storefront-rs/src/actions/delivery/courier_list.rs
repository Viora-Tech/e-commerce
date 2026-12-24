//! A courier list option's cards (`courier-list.ts`).
use super::price::round_price;
use super::routes::Route;
use super::rule_price::{cod_extra, CardPricer};
use super::{DeliveryOption, PricedRoute, Tri};
use std::cmp::Ordering;

/// A route that fits the option, priced for it.
#[derive(Clone, Debug)]
pub struct Candidate {
    pub route: Route,
    pub priced: PricedRoute,
}

const MIN_LIST_CARDS: f64 = 3.0;

/// `storeCost`.
pub fn store_cost(c: &Candidate) -> f64 {
    c.priced.courier_cost_paise + c.priced.insurance_paise.unwrap_or(0.0)
}

pub fn ord(x: f64) -> Ordering {
    x.partial_cmp(&0.0).unwrap_or(Ordering::Equal)
}

/// `localeCompare` for the keys and dates compared here (ASCII text).
pub fn locale_cmp(a: &str, b: &str) -> Ordering {
    crate::pages::data::collate::locale_cmp(a, b)
}

/// `byCheapest`.
pub fn by_cheapest(a: &Candidate, b: &Candidate) -> Ordering {
    ord(store_cost(a) - store_cost(b))
        .then_with(|| ((a.route.channel != "direct") as i32).cmp(&((b.route.channel != "direct") as i32)))
        .then_with(|| locale_cmp(&a.route.key, &b.route.key))
}

fn extra_rounding(o: &DeliveryOption) -> &str {
    if o.price.rounding != "ten" {
        &o.price.rounding
    } else if o.couriers.round_to9 {
        "nine"
    } else {
        "off"
    }
}

fn with_cod(priced: &PricedRoute, route: &Route, option: &DeliveryOption, rule_priced: bool) -> PricedRoute {
    let Some(extra) = cod_extra(route) else { return PricedRoute { cod_price_paise: Tri::Null, ..priced.clone() } };
    if option.cod.fee == "separate" {
        return PricedRoute {
            cod_price_paise: Tri::Val(priced.price_paise),
            cod_fee_paise: if extra > 0.0 { Tri::Val(extra) } else { Tri::Null },
            ..priced.clone()
        };
    }
    let free = !rule_priced && (option.price.source == "free" || priced.price_paise == 0.0);
    PricedRoute { cod_price_paise: Tri::Val(if free { priced.price_paise } else { priced.price_paise + extra }), ..priced.clone() }
}

fn markup(c: &Candidate, o: &DeliveryOption) -> f64 {
    o.price.markup_paise + ((c.priced.courier_cost_paise * o.price.markup_percent) / 100.0).ceil()
}

fn full_price(c: &Candidate, o: &DeliveryOption) -> f64 {
    round_price(store_cost(c) + markup(c, o), &o.price.rounding)
}

/// `OwnExtras`.
#[derive(Clone, Copy)]
pub struct OwnExtras {
    pub packing: f64,
    pub insurance: bool,
}
pub const NO_EXTRAS: OwnExtras = OwnExtras { packing: 0.0, insurance: true };

fn own_price(c: &Candidate, o: &DeliveryOption, e: OwnExtras) -> f64 {
    let cost = c.priced.courier_cost_paise;
    let ins = if e.insurance { c.priced.insurance_paise.unwrap_or(0.0) } else { 0.0 };
    round_price(cost + markup(c, o), &o.price.rounding) + e.packing + if ins > 0.0 { round_price(ins, &o.price.rounding) } else { 0.0 }
}

fn difference_extra(c: &Candidate, w: &Candidate, o: &DeliveryOption) -> f64 {
    let how = extra_rounding(o);
    let freight = (c.priced.courier_cost_paise - w.priced.courier_cost_paise).max(0.0);
    let ins = (c.priced.insurance_paise.unwrap_or(0.0) - w.priced.insurance_paise.unwrap_or(0.0)).max(0.0);
    round_price(freight, how) + round_price(ins, how)
}

/// `priceFromPick`.
pub fn price_from_pick(c: &Candidate, w: &Candidate, o: &DeliveryOption, e: OwnExtras) -> PricedRoute {
    let mode = o.couriers.extra.as_str();
    if mode == "own" {
        let price = w.priced.price_paise.max(own_price(c, o, e));
        return PricedRoute { price_paise: price, list_price_paise: price, ..c.priced.clone() };
    }
    let more = (store_cost(c) - store_cost(w)).max(0.0);
    if mode == "full" && more > 0.0 {
        let own = full_price(c, o);
        return PricedRoute {
            price_paise: w.priced.price_paise.max(own),
            list_price_paise: w.priced.list_price_paise.max(own),
            ..c.priced.clone()
        };
    }
    let extra = if mode == "difference" { difference_extra(c, w, o) } else { 0.0 };
    PricedRoute { price_paise: w.priced.price_paise + extra, list_price_paise: w.priced.list_price_paise + extra, ..c.priced.clone() }
}

fn later(p: &PricedRoute) -> &str {
    p.latest.as_deref().unwrap_or("9999-12-31")
}

fn beats(q: &PricedRoute, p: &PricedRoute) -> bool {
    q.price_paise <= p.price_paise && later(q) <= later(p) && (q.price_paise < p.price_paise || later(q) < later(p))
}

/// `courierList`.
#[allow(clippy::too_many_arguments)]
pub fn courier_list(fits: &[Candidate], w: &Candidate, o: &DeliveryOption, preferred: bool, rule_priced: bool, card: Option<&CardPricer>, e: OwnExtras) -> Vec<PricedRoute> {
    let base = with_cod(&w.priced, &w.route, o, rule_priced);
    let mut seen = vec![format!("{}:{}", w.route.carrier_key, w.route.speed)];
    let mut rest = Vec::new();
    let mut sorted = fits.to_vec();
    sorted.sort_by(by_cheapest);
    for c in &sorted {
        let id = format!("{}:{}", c.route.carrier_key, c.route.speed);
        if c.route.key == w.route.key || seen.contains(&id) {
            continue;
        }
        if preferred && c.route.carrier_key == w.route.carrier_key {
            continue;
        }
        seen.push(id);
        let from = price_from_pick(c, w, o, e);
        let priced = match card {
            Some(cp) => cp.price(&c.route, &c.priced, &from),
            None => from,
        };
        rest.push(with_cod(&priced, &c.route, o, rule_priced));
    }
    // Indices into `everything`: 0 is the base card (identity compare in TS).
    let everything: Vec<PricedRoute> = std::iter::once(base).chain(rest).collect();
    let all: Vec<usize> = (0..everything.len())
        .filter(|&i| {
            i == 0
                || !(0..everything.len()).any(|j| {
                    let (q, p) = (&everything[j], &everything[i]);
                    j != i && q.route.carrier_key == p.route.carrier_key && q.price_paise == p.price_paise && beats(q, p)
                })
        })
        .collect();
    let max = o.couriers.max.unwrap_or(f64::INFINITY);
    let kept: Vec<usize> = if o.couriers.hide_slower_dearer {
        all.iter().copied().filter(|&i| i == 0 || !all.iter().any(|&j| j != i && beats(&everything[j], &everything[i]))).collect()
    } else {
        all.clone()
    };
    let floor = MIN_LIST_CARDS.min(max).min(all.len() as f64);
    let mut shown: Vec<&str> = kept.iter().map(|&i| everything[i].route.carrier_key.as_str()).collect();
    let mut hidden: Vec<usize> = all.iter().copied().filter(|i| !kept.contains(i)).collect();
    let mut back = Vec::new();
    while ((kept.len() + back.len()) as f64) < floor && !hidden.is_empty() {
        let fresh = hidden.iter().position(|&i| !shown.contains(&everything[i].route.carrier_key.as_str()));
        let next = hidden.remove(fresh.unwrap_or(0));
        back.push(next);
        shown.push(everything[next].route.carrier_key.as_str());
    }
    let take = if max.is_finite() { max.max(0.0) as usize } else { usize::MAX };
    kept.into_iter().chain(back).take(take).map(|i| everything[i].clone()).collect()
}
