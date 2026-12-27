//! `resolveDeliveryOptions` (`resolve.ts`), with its trace, `hideExpressNotFaster` and the
//! backup card, plus the card titles (`labels.ts`).
use super::courier_list::{courier_list, Candidate, OwnExtras};
use super::pick::{alternatives_for, option_candidates, pick_for, Need};
use super::price::{cart_protect, cheapest_zone_rate, dates_for, rate_num};
use super::routes::{app_could_serve, insurance_price, routes_from_answers, Route};
use super::rule_price::{cart_rule_prices, packing_for, rule_card_pricer, Ctx};
use super::rules::{match_rules, pool_allows, rule_pool};
use super::*;
use regex::Regex;
use std::collections::HashMap;
use std::sync::LazyLock;

static AIR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bair\b|apex").unwrap());

/// `speedWord`.
fn speed_word(label: &str, speed: &str) -> &'static str {
    if AIR.is_match(label) {
        "Air"
    } else if speed == "express" {
        "Express"
    } else {
        "Surface"
    }
}

/// `routeCardLabel`.
fn route_card_label(r: &RouteSummary) -> String {
    let word = speed_word(&r.service_label, &r.speed);
    if !r.show_carrier {
        return word.into();
    }
    let re = Regex::new(&format!(r"(?i)\b{word}\b")).unwrap();
    if re.is_match(&r.carrier) {
        r.carrier.clone()
    } else {
        format!("{} {word}", r.carrier)
    }
}

/// `optionCardTitle`.
fn card_title(o: &DeliveryOption, r: Option<&RouteSummary>, list: bool) -> String {
    let Some(r) = r else { return o.name.clone() };
    if list || r.speed != o.speed {
        return route_card_label(r);
    }
    if r.show_carrier {
        format!("{} · {}", o.name, r.carrier)
    } else {
        o.name.clone()
    }
}

fn trace_route(r: &Route, dropped: Option<&'static str>, priced: Option<&PricedRoute>, o: &DeliveryOption, input: &Input) -> TraceRoute {
    let d = if priced.is_none() { Some(dates_for(Some(r), o, input)) } else { None };
    TraceRoute {
        key: r.key.clone(),
        carrier: r.carrier.clone(),
        provider_label: r.provider_label.clone(),
        channel: r.channel.into(),
        service_label: r.service_label.clone(),
        speed: r.speed.into(),
        cost_paise: r.cost_paise,
        insurance_paise: priced.and_then(|p| p.insurance_paise).or_else(|| insurance_price(r, input.cart.value_paise, Some(&cart_protect(input)))),
        latest: priced.and_then(|p| p.latest.clone()).or_else(|| d.as_ref().and_then(|d| d.latest.clone())),
        eta_estimated: priced.map(|p| p.eta_estimated).or(d.as_ref().map(|d| d.estimated)).unwrap_or(true),
        cod_available: r.cod_available,
        insures: r.insures,
        source: r.source.clone(),
        ms: r.ms,
        dropped,
    }
}

fn wants_insurance(o: &DeliveryOption, input: &Input) -> bool {
    if let Some(i) = input.base.insure {
        return i;
    }
    if input.base.decline_insurance == Some(true) {
        return false;
    }
    o.insurance.default == "on"
}

fn wanted_off_courier(input: &Input, o: &DeliveryOption, rules: &[&RouteRule]) -> bool {
    let named = |sels: Vec<&Selector>, id: &str| sels.into_iter().any(|s| app_could_serve(id, s));
    input.base.policy.couriers_off.as_deref().unwrap_or(&[]).iter().any(|id| {
        let opt_ok = match &o.routes {
            OptionRoutes::Allow { selectors } => named(selectors.iter().collect(), id),
            _ => true,
        };
        opt_ok && rules.iter().all(|r| named(r.routes.iter().chain(r.alternatives.iter()).collect(), id))
    })
}

fn arrives_earlier(a: &ResolvedOption, b: &ResolvedOption) -> bool {
    let (Some(al), Some(bl)) = (a.latest.as_deref().filter(|s| !s.is_empty()), b.latest.as_deref().filter(|s| !s.is_empty())) else { return true };
    if al != bl {
        return al < bl;
    }
    matches!((a.earliest.as_deref(), b.earliest.as_deref()), (Some(x), Some(y)) if !x.is_empty() && !y.is_empty() && x < y)
}

fn refs(v: &[&RouteRule]) -> Vec<RuleRef> {
    v.iter().map(|r| RuleRef { id: r.id.clone(), name: r.name.clone() }).collect()
}

/// `resolveDeliveryOptions`.
pub fn resolve(input: &Input, compare_speeds: bool) -> ResolveResult {
    let config = &input.base.config;
    let cart = input.cart;
    let answers = input.answers;
    let all_routes = routes_from_answers(answers, &config.route_settings, cart.weight_grams);
    let any_failed = answers.is_empty() || answers.iter().any(|a| a.status == "failed");
    let pin_served = all_routes.iter().any(|r| r.serviceable);
    let mut names = HashMap::new();
    for r in &config.rules {
        names.insert(r.id.clone(), r.name.clone());
    }
    let mut options: Vec<ResolvedOption> = Vec::new();
    let mut traces: Vec<OptionTrace> = Vec::new();
    let mut sorted: Vec<&DeliveryOption> = config.options.iter().collect();
    sorted.sort_by(|a, b| super::courier_list::ord(a.position - b.position));
    let list_id = if config.layout.as_deref() == Some("list") { sorted.iter().find(|o| o.enabled).map(|o| o.id.clone()) } else { None };
    let price_id = list_id.clone().or_else(|| sorted.iter().find(|o| o.enabled && o.speed == "standard").map(|o| o.id.clone()));
    for saved in sorted {
        let mut option = saved.clone();
        if Some(&saved.id) == list_id.as_ref() && saved.couriers.show != "list" {
            option.couriers.show = "list".into();
        }
        let o = &option;
        let base = OptionTrace {
            option_id: o.id.clone(),
            name: o.name.clone(),
            rules_applied: vec![],
            rules_overruled: vec![],
            routes: vec![],
            winner: None,
            why: None,
            hidden: None,
        };
        if !o.enabled {
            traces.push(OptionTrace { hidden: Some("disabled"), ..base });
            continue;
        }
        if list_id.is_some() && Some(&o.id) != list_id.as_ref() {
            traces.push(OptionTrace { hidden: Some("list_layout"), ..base });
            continue;
        }
        let routes: Vec<Route> =
            if o.couriers.show_names { all_routes.clone() } else { all_routes.iter().map(|r| Route { show_carrier: false, ..r.clone() }).collect() };
        let listed = o.couriers.show == "list";
        let m = match_rules(&config.rules, &o.id, &cart.items);
        let candidates = option_candidates(&routes, o, listed, &m.winners);
        let pool = rule_pool(&m.winners, &candidates, &m.outranked);
        let offered = o.insurance.only_above_paise.is_none_or(|a| input.order_value() >= a);
        let required = pool.insurance_required;
        let insured = required || (offered && wants_insurance(o, input));
        let cod_allowed = o.speed == "standard" && o.cod.mode == "allowed" && input.base.policy.cod_allowed;
        let prices = if Some(&o.id) == price_id.as_ref() { cart_rule_prices(&config.rules, &o.id, &cart.items) } else { None };
        let rp = prices.map(|prices| Ctx { prices, order_value: input.order_value() });
        let pick_of = |ins: bool, cod: bool| pick_for(&routes, o, &pool, input, Need { insured: ins, cod, required }, &names, rp.as_ref());
        let prepaid = pick_of(insured, false);
        let mut priced_by_key: HashMap<String, PricedRoute> = prepaid.fits.iter().map(|c| (c.route.key.clone(), c.priced.clone())).collect();
        if let Some((w, _)) = &prepaid.picked {
            priced_by_key.insert(w.route.key.clone(), w.priced.clone());
        }
        let trace = OptionTrace {
            rules_applied: refs(&pool.applied),
            rules_overruled: refs(&pool.overruled),
            routes: routes
                .iter()
                .map(|r| trace_route(r, prepaid.dropped.get(&r.key).copied().flatten(), priced_by_key.get(&r.key), o, input))
                .collect(),
            ..base
        };
        let Some((winner, why)) = prepaid.picked.clone() else {
            let no_answer = any_failed || (pin_served && wanted_off_courier(input, o, &m.winners));
            let down = no_answer && !candidates.iter().any(|r| r.serviceable && pool_allows(&pool, r));
            let backup = if down && o.speed == "standard" { backup_option(o, input, cod_allowed) } else { None };
            if let Some(b) = backup {
                options.push(b);
                traces.push(OptionTrace { why: Some(Why::Backup), ..trace });
            } else {
                let hidden = if down {
                    if o.speed == "standard" {
                        "no_zone_rate"
                    } else {
                        "couriers_down"
                    }
                } else {
                    "no_route"
                };
                traces.push(OptionTrace { hidden: Some(hidden), ..trace });
            }
            continue;
        };
        let before = prepaid.fits.iter().find(|c| c.route.key == winner.route.key).map(|c| &c.priced);
        let card = match (&rp, before) {
            (Some(ctx), Some(b)) => rule_card_pricer(b, &winner.priced, o, ctx, insured, required),
            _ => None,
        };
        let extras = OwnExtras { packing: rp.as_ref().map_or(0.0, packing_for), insurance: insured && !required };
        let alternatives =
            if prepaid.forced { vec![] } else { alternatives_for(&prepaid.fits, &pool.alternatives, o, &winner, rp.is_some(), card.as_ref(), extras) };
        let cod_pick = if cod_allowed { pick_of(insured, true).picked } else { None };
        let pick = winner.priced.clone();
        let list_choices = if listed && !prepaid.forced {
            courier_list(&prepaid.fits, &winner, o, why.is_rule(), rp.is_some(), card.as_ref(), extras)
        } else {
            vec![]
        };
        let flipped: Option<(Candidate, Why)> = if offered && !required { pick_of(!insured, false).picked } else { None };
        let insured_pick: Option<PricedRoute> = if insured { Some(pick.clone()) } else { flipped.as_ref().map(|f| f.0.priced.clone()) };
        let insurance_paise = insured_pick.as_ref().and_then(|p| p.insurance_paise);
        let extra = flipped.as_ref().map(|(f, _)| {
            let d = if insured { pick.price_paise - f.priced.price_paise } else { f.priced.price_paise - pick.price_paise };
            d.max(0.0)
        });
        let tick = flipped.is_some() && insured_pick.is_some() && insurance_paise.unwrap_or(0.0) > 0.0;
        let has_list = !list_choices.is_empty();
        options.push(ResolvedOption {
            option_id: o.id.clone(),
            name: o.name.clone(),
            description: o.description.clone(),
            title: card_title(o, Some(&pick.route), has_list),
            speed: o.speed.clone(),
            source: winner.route.source.clone(),
            picked_by: match &why {
                Why::RuleDefault { rule_id, .. } => format!("rule:{rule_id}"),
                _ => "strategy".into(),
            },
            why: why.clone(),
            choices: if has_list {
                list_choices
            } else if !alternatives.is_empty() {
                std::iter::once(pick.clone()).chain(alternatives).collect()
            } else {
                vec![]
            },
            layout: if has_list { "list" } else { "one" }.into(),
            full_prices: (has_list && (o.couriers.extra == "full" || o.couriers.extra == "own")).then_some(true),
            price_paise: pick.price_paise,
            list_price_paise: pick.list_price_paise,
            earliest: pick.earliest.clone(),
            latest: pick.latest.clone(),
            eta_estimated: pick.eta_estimated,
            cod_allowed: cod_allowed && cod_pick.is_some(),
            cod: cod_pick.map(|c| c.0.priced),
            insurance: OptionInsuranceOut {
                offered: tick,
                required,
                on: insured,
                price_paise: if insured { pick.insurance_paise } else { insurance_paise },
                extra_paise: if tick { extra } else { None },
            },
            backup_rate: None,
            parcel_options: None,
            pick: Some(pick),
        });
        traces.push(OptionTrace { winner: Some(winner.route.key.clone()), why: Some(why), ..trace });
    }
    if compare_speeds {
        hide_express_not_faster(&mut options, &mut traces, list_id.is_some());
    }
    let providers = answers
        .iter()
        .map(|a| ProviderTrace {
            provider_id: a.provider_id.clone(),
            provider_label: a.provider_label.clone(),
            status: a.status.clone(),
            source: a.source.clone(),
            ms: a.ms,
            error: a.error.clone(),
            serviceable: a.serviceable,
            not_served: a.not_served.clone().filter(|s| !s.is_empty()),
        })
        .collect();
    let all_said_no = !answers.is_empty() && answers.iter().all(|a| a.status == "ok" && a.serviceable == Some(false));
    let status = if !options.is_empty() {
        "options"
    } else if all_said_no {
        "unserviceable"
    } else {
        "none"
    };
    ResolveResult { status, options, parcels: None, trace: Trace { options: traces, providers } }
}

/// `hideExpressNotFaster`.
pub fn hide_express_not_faster(options: &mut Vec<ResolvedOption>, traces: &mut [OptionTrace], list_layout: bool) {
    if list_layout {
        return;
    }
    let Some(standard) = options.iter().find(|o| o.speed == "standard" && o.pick.is_some()).cloned() else { return };
    let snapshot = options.clone();
    for o in snapshot {
        if o.speed != "express" || o.pick.is_none() || o.layout == "list" {
            continue;
        }
        if arrives_earlier(&o, &standard) {
            continue;
        }
        if let Some(i) = options.iter().position(|x| x.option_id == o.option_id) {
            options.remove(i);
        }
        if let Some(t) = traces.iter_mut().find(|t| t.option_id == o.option_id) {
            t.hidden = Some("not_faster");
        }
    }
}

fn backup_option(o: &DeliveryOption, input: &Input, cod_allowed: bool) -> Option<ResolvedOption> {
    if input.base.zone.kind == "no_rates" {
        return None;
    }
    let rate = cheapest_zone_rate(&input.base.zone);
    let price = rate.map_or(0.0, |r| rate_num(r, "pricePaise"));
    let dated = dates_for(None, o, input);
    Some(ResolvedOption {
        option_id: o.id.clone(),
        name: o.name.clone(),
        description: o.description.clone(),
        title: o.name.clone(),
        speed: o.speed.clone(),
        source: "backup".into(),
        pick: None,
        picked_by: "backup".into(),
        why: Why::Backup,
        choices: vec![],
        layout: "one".into(),
        full_prices: None,
        price_paise: price,
        list_price_paise: rate.map_or(price, |r| rate_num(r, "listPricePaise")),
        earliest: dated.earliest,
        latest: dated.latest,
        eta_estimated: true,
        cod_allowed,
        cod: None,
        insurance: OptionInsuranceOut { offered: false, required: false, on: false, price_paise: None, extra_paise: None },
        backup_rate: rate.cloned(),
        parcel_options: None,
    })
}
