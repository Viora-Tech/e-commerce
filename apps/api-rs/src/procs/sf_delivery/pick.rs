//! One option's courier pick (`pick.ts`).
use super::courier_list::{by_cheapest, locale_cmp, ord, price_from_pick, store_cost, Candidate, OwnExtras};
use super::price::{dates_for, price_route};
use super::routes::{selector_matches, Route};
use super::rule_price::{with_rule_price, with_separate_cod_fee, CardPricer, Ctx};
use super::rules::{pool_allows, RulePool};
use super::{DeliveryOption, Input, PricedRoute, RouteRule, Selector, Why};
use std::cmp::Ordering;
use std::collections::HashMap;

fn option_allows(o: &DeliveryOption, r: &Route) -> bool {
    if let Some(allow) = &o.couriers.allow {
        if !allow.contains(&format!("{}:{}", r.carrier_key, r.speed)) {
            return false;
        }
    }
    match &o.routes {
        super::OptionRoutes::Any => true,
        super::OptionRoutes::Allow { selectors } => selectors.iter().any(|s| selector_matches(r, s)),
        super::OptionRoutes::Exclude { selectors } => !selectors.iter().any(|s| selector_matches(r, s)),
    }
}

/// `optionCandidates`.
pub fn option_candidates(routes: &[Route], o: &DeliveryOption, listed: bool, rules: &[&RouteRule]) -> Vec<Route> {
    let named: Vec<&Selector> = rules.iter().filter_map(|r| r.default_route.as_ref()).collect();
    routes
        .iter()
        .filter(|r| (option_allows(o, r) && (listed || r.speed == o.speed)) || named.iter().any(|s| selector_matches(r, s)))
        .cloned()
        .collect()
}

#[derive(Clone, Copy)]
pub struct Need {
    pub insured: bool,
    pub cod: bool,
    pub required: bool,
}

fn drop_reason(r: &Route, o: &DeliveryOption, pool: &RulePool, input: &Input, need: Need, rule_route: bool) -> Option<&'static str> {
    if !rule_route && !option_allows(o, r) {
        return Some("not_allowed");
    }
    if !rule_route && r.speed != o.speed && o.couriers.show != "list" {
        return Some("wrong_speed");
    }
    if !pool_allows(pool, r) {
        return Some("rule");
    }
    if !r.enabled {
        return Some("disabled");
    }
    if !r.serviceable {
        return Some("not_serviceable");
    }
    if r.cost_paise.is_none() && o.price.source != "zone" {
        return Some("no_price");
    }
    if need.insured && !r.insures {
        return Some("no_insurance");
    }
    if need.cod && r.cod_available == Some(false) {
        return Some("no_cod");
    }
    if let Some(max) = o.eta.max_days {
        if dates_for(Some(r), o, input).transit_max > max {
            return Some("over_max_eta");
        }
    }
    None
}

fn latest(c: &Candidate) -> &str {
    c.priced.latest.as_deref().unwrap_or("9999-12-31")
}

fn by_fastest(a: &Candidate, b: &Candidate) -> Ordering {
    locale_cmp(latest(a), latest(b))
        .then_with(|| (a.priced.eta_estimated as i32).cmp(&(b.priced.eta_estimated as i32)))
        .then_with(|| by_cheapest(a, b))
}

/// `pickByStrategy`: the winner's index in `fits` and why.
pub fn pick_by_strategy(fits: &[Candidate], o: &DeliveryOption) -> Option<(Candidate, Why)> {
    let fastest = o.strategy == "fastest";
    let mut sorted = fits.to_vec();
    if fastest {
        sorted.sort_by(by_fastest);
    } else {
        sorted.sort_by(by_cheapest);
    }
    let first = sorted.first()?.clone();
    let preferred = |c: &Candidate| match &o.prefer_carrier {
        Some(p) if !p.is_empty() => (c.route.carrier_key != *p) as i32,
        _ => 0,
    };
    let shopper = |c: &Candidate| if o.price.source == "free" { store_cost(c) } else { c.priced.price_paise };
    let mut ties: Vec<Candidate> =
        sorted.iter().filter(|c| shopper(c) == shopper(&first) && (!fastest || c.priced.latest == first.priced.latest)).cloned().collect();
    ties.sort_by(|a, b| locale_cmp(latest(a), latest(b)).then_with(|| preferred(a).cmp(&preferred(b))).then_with(|| by_fastest(a, b)));
    let best = ties.into_iter().next().unwrap_or(first);
    if let Some(within) = o.prefer_direct_within_paise {
        if best.route.channel == "aggregator" {
            let direct = sorted.iter().find(|c| {
                c.route.channel == "direct" && store_cost(c) <= store_cost(&best) + within && (!fastest || c.priced.latest == best.priced.latest)
            });
            if let Some(d) = direct {
                return Some((d.clone(), Why::PreferDirect(within)));
            }
        }
    }
    Some((best, Why::strategy(&o.strategy)))
}

pub struct PickResult {
    pub fits: Vec<Candidate>,
    pub dropped: HashMap<String, Option<&'static str>>,
    pub picked: Option<(Candidate, Why)>,
    pub forced: bool,
}

/// `pickFor`.
#[allow(clippy::too_many_arguments)]
pub fn pick_for(routes: &[Route], o: &DeliveryOption, pool: &RulePool, input: &Input, need: Need, names: &HashMap<String, String>, rp: Option<&Ctx>) -> PickResult {
    let def = &pool.default_route;
    let mut dropped = HashMap::new();
    let mut fits = Vec::new();
    let mut forced_fits = Vec::new();
    for r in routes {
        let named = def.as_ref().is_some_and(|d| selector_matches(r, &d.0));
        let is_forced = named && def.as_ref().unwrap().2;
        let force = def.as_ref().is_some_and(|d| d.2);
        let reason = drop_reason(r, o, pool, input, need, named && !force);
        let forced_reason = if is_forced { drop_reason(r, o, pool, input, need, true) } else { reason };
        let cod_in_price = need.cod && rp.is_none() && o.cod.fee != "separate";
        let priced = if forced_reason.is_some() { None } else { price_route(r, o, input, need.insured, cod_in_price) };
        dropped.insert(r.key.clone(), forced_reason.or(if priced.is_some() { None } else { Some("no_price") }));
        let Some(priced) = priced else { continue };
        if reason.is_none() {
            fits.push(Candidate { route: r.clone(), priced: priced.clone() });
        }
        if is_forced {
            forced_fits.push(Candidate { route: r.clone(), priced });
        }
    }
    let rule_why = |forced: bool| {
        let id = def.as_ref().map(|d| d.1.clone()).unwrap_or_default();
        Why::RuleDefault { rule_name: names.get(&id).cloned().unwrap_or_default(), rule_id: id, forced }
    };
    let finish = |c: Candidate| -> Candidate {
        if let Some(ctx) = rp {
            let priced = with_rule_price(&c.priced, &c.route, o, ctx, need.insured, need.cod, need.required);
            return Candidate { route: c.route, priced };
        }
        let waived = o.price.source == "free" || c.priced.price_paise == 0.0;
        if need.cod && o.cod.fee == "separate" && !waived {
            let priced = with_separate_cod_fee(&c.priced, &c.route);
            return Candidate { route: c.route, priced };
        }
        c
    };
    let forced_pick = if forced_fits.is_empty() { None } else { pick_by_strategy(&forced_fits, o) };
    if let Some((fw, _)) = forced_pick {
        let usual: PricedRoute = pick_by_strategy(&fits, o).map(|(w, _)| w.priced).unwrap_or_else(|| fw.priced.clone());
        let winner = Candidate {
            route: fw.route,
            priced: PricedRoute { price_paise: usual.price_paise, list_price_paise: usual.list_price_paise, markup_paise: usual.markup_paise, ..fw.priced },
        };
        return PickResult { fits, dropped, picked: Some((finish(winner), rule_why(true))), forced: true };
    }
    let defaults: Vec<Candidate> = match def {
        Some(d) => fits.iter().filter(|c| selector_matches(&c.route, &d.0)).cloned().collect(),
        None => vec![],
    };
    let from_rule = if defaults.is_empty() { None } else { pick_by_strategy(&defaults, o) };
    let picked = match from_rule {
        Some((w, _)) => Some((w, rule_why(false))),
        None => pick_by_strategy(&fits, o),
    };
    PickResult { picked: picked.map(|(w, why)| (finish(w), why)), fits, dropped, forced: false }
}

/// `alternativesFor`.
pub fn alternatives_for(fits: &[Candidate], sels: &[Selector], o: &DeliveryOption, w: &Candidate, rule_priced: bool, card: Option<&CardPricer>, e: OwnExtras) -> Vec<PricedRoute> {
    let mut out: Vec<PricedRoute> = Vec::new();
    for sel in sels {
        let pool: Vec<Candidate> = fits.iter().filter(|c| selector_matches(&c.route, sel) && c.route.key != w.route.key).cloned().collect();
        if let Some((best, _)) = pick_by_strategy(&pool, o) {
            if !out.iter().any(|p| p.route.key == best.route.key) {
                let from = price_from_pick(&best, w, o, e);
                if !rule_priced {
                    out.push(best.priced.clone());
                } else {
                    out.push(match card {
                        Some(cp) => cp.price(&best.route, &best.priced, &from),
                        None => from,
                    });
                }
            }
        }
    }
    out
}

#[allow(dead_code)]
fn _ord_used(x: f64) -> Ordering {
    ord(x)
}
