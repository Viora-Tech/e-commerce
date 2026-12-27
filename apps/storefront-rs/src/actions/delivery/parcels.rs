//! Split carts (`parcels.ts` `resolveParcelDeliveries`) and the quote snapshot's prices
//! (`checkout.ts` `shownPrices`, `parcel-choice.ts` `parcelShownPrices`, `chosenRoute`).
use super::resolve::{hide_express_not_faster, resolve};
use super::*;

fn later(a: &Option<String>, b: &Option<String>) -> Option<String> {
    match (a, b) {
        (Some(x), Some(y)) => Some(if x > y { x.clone() } else { y.clone() }),
        _ => None,
    }
}

fn round_up_ten(p: f64) -> f64 {
    (p / 1000.0).ceil() * 1000.0
}

fn add_up(values: &[f64], from_zone: &[bool], insurances: &[f64], zone_rates: &[Tri]) -> f64 {
    let (mut own, mut rate, mut insured, mut charged) = (0.0, 0.0f64, 0.0, false);
    for (i, v) in values.iter().enumerate() {
        if !from_zone[i] {
            own += v;
        } else if *v > 0.0 {
            let ins = insurances.get(i).copied().unwrap_or(0.0).min(*v);
            let less = v - ins;
            let zone = zone_rates.get(i).and_then(|z| z.get());
            rate = rate.max(match zone {
                Some(z) if z <= less => z,
                _ => less,
            });
            insured += ins;
            charged = true;
        }
    }
    if !charged {
        return own;
    }
    own + if insured > 0.0 { round_up_ten(rate + insured) } else { rate }
}

fn add_routes(routes: &[&PricedRoute], from_zone: &[bool]) -> PricedRoute {
    let first = routes[0];
    let insured: Vec<f64> = routes.iter().map(|r| r.insurance_paise.unwrap_or(0.0)).collect();
    let zr: Vec<Tri> = routes.iter().map(|r| r.zone_rate_paise).collect();
    let prices: Vec<f64> = routes.iter().map(|r| r.price_paise).collect();
    let lists: Vec<f64> = routes.iter().map(|r| r.list_price_paise).collect();
    PricedRoute {
        route: first.route.clone(),
        price_paise: add_up(&prices, from_zone, &insured, &zr),
        list_price_paise: add_up(&lists, from_zone, &insured, &zr),
        courier_cost_paise: routes.iter().map(|r| r.courier_cost_paise).sum(),
        markup_paise: routes.iter().map(|r| r.markup_paise).sum(),
        insurance_paise: if routes.iter().any(|r| r.insurance_paise.is_none()) { None } else { Some(insured.iter().sum()) },
        zone_rate_paise: Tri::Absent,
        insured: routes.iter().all(|r| r.insured),
        earliest: routes.iter().fold(first.earliest.clone(), |d, r| later(&d, &r.earliest)),
        latest: routes.iter().fold(first.latest.clone(), |d, r| later(&d, &r.latest)),
        eta_estimated: routes.iter().any(|r| r.eta_estimated),
        cod_price_paise: Tri::Absent,
        cod_fee_paise: if routes.iter().any(|r| r.cod_fee_paise.get().is_some()) {
            Tri::Val(routes.iter().map(|r| r.cod_fee_paise.get().unwrap_or(0.0)).sum())
        } else {
            Tri::Absent
        },
    }
}

fn add_up_option(parts: &[&ResolvedOption], price_from_zone: bool) -> ResolvedOption {
    let first = parts[0];
    if parts.len() == 1 {
        return first.clone();
    }
    let from_zone: Vec<bool> = parts.iter().map(|p| price_from_zone || p.source == "backup").collect();
    let on_backup = parts.iter().any(|p| p.source == "backup");
    let picks: Vec<Option<&PricedRoute>> = parts.iter().map(|p| p.pick.as_ref()).collect();
    let pick = if !on_backup && picks.iter().all(Option::is_some) {
        Some(add_routes(&picks.iter().map(|p| p.unwrap()).collect::<Vec<_>>(), &from_zone))
    } else {
        None
    };
    let choices: Vec<PricedRoute> = if pick.is_some() {
        first
            .choices
            .iter()
            .filter_map(|c| {
                let each: Vec<Option<&PricedRoute>> = parts.iter().map(|p| p.choices.iter().find(|x| x.route.key == c.route.key)).collect();
                each.iter().all(Option::is_some).then(|| add_routes(&each.iter().map(|x| x.unwrap()).collect::<Vec<_>>(), &from_zone))
            })
            .collect()
    } else {
        vec![]
    };
    let cods: Vec<Option<&PricedRoute>> = parts.iter().map(|p| p.cod.as_ref()).collect();
    let cod = if pick.is_some() && cods.iter().all(Option::is_some) {
        Some(add_routes(&cods.iter().map(|c| c.unwrap()).collect::<Vec<_>>(), &from_zone))
    } else {
        None
    };
    let insurances: Vec<f64> = parts.iter().filter_map(|p| p.insurance.price_paise).collect();
    let backup = parts.iter().find(|p| p.source == "backup");
    let mut carriers: Vec<Option<&str>> = Vec::new();
    for p in &picks {
        let c = p.map(|p| p.route.carrier_key.as_str());
        if !carriers.contains(&c) {
            carriers.push(c);
        }
    }
    let per_parcel = pick.is_some() && !price_from_zone && choices.len() <= 1 && (parts.iter().any(|p| p.choices.len() > 1) || carriers.len() > 1);
    let part_ins: Vec<f64> = parts.iter().map(|p| p.pick.as_ref().and_then(|x| x.insurance_paise).unwrap_or(0.0)).collect();
    let n_choices = choices.len();
    ResolvedOption {
        title: if pick.is_some() { first.title.clone() } else { first.name.clone() },
        source: if on_backup {
            "backup"
        } else if parts.iter().all(|p| p.source == "live") {
            "live"
        } else {
            "cache"
        }
        .into(),
        picked_by: if pick.is_some() { first.picked_by.clone() } else { "backup".into() },
        why: if pick.is_some() { first.why.clone() } else { Why::Backup },
        choices: if n_choices > 1 { choices } else { vec![] },
        layout: if n_choices > 1 { first.layout.clone() } else { "one".into() },
        price_paise: pick.as_ref().map(|p| p.price_paise).unwrap_or_else(|| {
            add_up(&parts.iter().map(|p| p.price_paise).collect::<Vec<_>>(), &from_zone, &part_ins, &[])
        }),
        list_price_paise: pick.as_ref().map(|p| p.list_price_paise).unwrap_or_else(|| {
            add_up(&parts.iter().map(|p| p.list_price_paise).collect::<Vec<_>>(), &from_zone, &part_ins, &[])
        }),
        earliest: parts.iter().fold(first.earliest.clone(), |d, p| later(&d, &p.earliest)),
        latest: parts.iter().fold(first.latest.clone(), |d, p| later(&d, &p.latest)),
        eta_estimated: parts.iter().any(|p| p.eta_estimated),
        cod_allowed: parts.iter().all(|p| p.cod_allowed) && (on_backup || cod.is_some()),
        cod: if on_backup { None } else { cod },
        insurance: OptionInsuranceOut {
            offered: parts.iter().any(|p| p.insurance.offered),
            required: parts.iter().any(|p| p.insurance.required),
            on: parts.iter().any(|p| p.insurance.on),
            price_paise: if insurances.is_empty() { None } else { Some(insurances.iter().sum()) },
            extra_paise: if parts.iter().any(|p| p.insurance.extra_paise.is_some()) {
                Some(parts.iter().map(|p| p.insurance.extra_paise.unwrap_or(0.0)).sum())
            } else {
                None
            },
        },
        backup_rate: backup.and_then(|b| b.backup_rate.clone()),
        parcel_options: if per_parcel { Some(parts.iter().map(|p| (*p).clone()).collect()) } else { first.parcel_options.clone() },
        pick,
        ..first.clone()
    }
}

/// One parcel of the cart: its cart and its courier answers.
pub struct ParcelIn {
    pub cart: Cart,
    pub answers: Vec<ProviderAnswer>,
}

/// `resolveParcelDeliveries`.
pub fn resolve_parcels(base: &Base, parcels: &[ParcelIn], order_value: f64) -> ResolveResult {
    if parcels.len() <= 1 {
        let empty = Cart { value_paise: order_value, weight_grams: 0.0, items: vec![] };
        let (cart, answers) = match parcels.first() {
            Some(p) => (&p.cart, p.answers.as_slice()),
            None => (&empty, &[][..]),
        };
        return resolve(&Input { base, cart, order_value_paise: None, answers }, true);
    }
    let results: Vec<ResolveResult> = parcels
        .iter()
        .map(|p| resolve(&Input { base, cart: &p.cart, order_value_paise: Some(order_value), answers: &p.answers }, false))
        .collect();
    let first = &results[0];
    let mut options = Vec::new();
    for o in &first.options {
        let mut parts = vec![o];
        let mut missing = false;
        for r in &results[1..] {
            match r.options.iter().find(|x| x.option_id == o.option_id) {
                Some(x) => parts.push(x),
                None => missing = true,
            }
        }
        if missing {
            continue;
        }
        let zone = base.config.options.iter().find(|c| c.id == o.option_id).is_some_and(|c| c.price.source == "zone");
        options.push(add_up_option(&parts, zone));
    }
    let mut traces = first.trace.options.clone();
    hide_express_not_faster(&mut options, &mut traces, base.config.layout.as_deref() == Some("list"));
    let status = if !options.is_empty() {
        "options"
    } else if results.iter().any(|r| r.status == "unserviceable") {
        "unserviceable"
    } else {
        "none"
    };
    let providers = results.iter().flat_map(|r| r.trace.providers.clone()).collect();
    ResolveResult { status, options, parcels: Some(results), trace: Trace { options: traces, providers } }
}

fn choice_key(option: &str, route: Option<&str>, insured: bool, payment: &str) -> String {
    format!("{option}|{}|{}|{payment}", route.unwrap_or(""), if insured { "i" } else { "-" })
}

/// `chosenRoute`.
pub fn chosen_route(o: &ResolvedOption, route_key: Option<&str>, payment: &str) -> Option<PricedRoute> {
    let rk = route_key.filter(|k| !k.is_empty());
    if payment == "cod" && o.layout == "list" {
        let card = rk.and_then(|k| o.choices.iter().find(|c| c.route.key == k)).or(o.choices.first());
        if let Some(card) = card {
            if let Some(cod) = card.cod_price_paise.get() {
                return Some(PricedRoute { price_paise: cod, list_price_paise: card.list_price_paise.max(cod), ..card.clone() });
            }
        }
    }
    if payment == "cod" {
        if let Some(c) = &o.cod {
            return Some(c.clone());
        }
    }
    if let Some(k) = rk {
        if let Some(sub) = o.choices.iter().find(|c| c.route.key == k) {
            return Some(sub.clone());
        }
    }
    o.pick.clone()
}

/// `codFeeOf`.
fn cod_fee_of(o: &ResolvedOption, route_key: Option<&str>) -> Option<f64> {
    if o.layout == "list" {
        let card = route_key.filter(|k| !k.is_empty()).and_then(|k| o.choices.iter().find(|c| c.route.key == k)).or(o.choices.first());
        if let Some(c) = card {
            return c.cod_fee_paise.get();
        }
    }
    o.cod.as_ref().and_then(|c| c.cod_fee_paise.get())
}

/// `shownPrices`: every price the result shows, by choice key, in insertion order.
pub fn shown_prices(result: &ResolveResult) -> IndexMap<String, f64> {
    let mut out = IndexMap::new();
    for o in &result.options {
        let ins = o.insurance.on;
        let id = o.option_id.as_str();
        out.insert(choice_key(id, None, ins, "prepaid"), o.price_paise);
        for c in &o.choices {
            out.insert(choice_key(id, Some(&c.route.key), ins, "prepaid"), c.price_paise);
        }
        if o.cod_allowed {
            let list_cod = if o.layout == "list" { o.choices.first().and_then(|c| c.cod_price_paise.get()) } else { None };
            out.insert(choice_key(id, None, ins, "cod"), list_cod.or(o.cod.as_ref().map(|c| c.price_paise)).unwrap_or(o.price_paise));
        }
        if o.cod_allowed && o.layout == "list" {
            for c in &o.choices {
                if let Some(v) = c.cod_price_paise.get() {
                    out.insert(choice_key(id, Some(&c.route.key), ins, "cod"), v);
                }
            }
        }
        if o.cod_allowed {
            if let Some(fee) = cod_fee_of(o, None) {
                out.insert(format!("{}|fee", choice_key(id, None, ins, "cod")), fee);
            }
            if o.layout == "list" {
                for c in &o.choices {
                    if let Some(f) = c.cod_fee_paise.get() {
                        out.insert(format!("{}|fee", choice_key(id, Some(&c.route.key), ins, "cod")), f);
                    }
                }
            }
        }
        // `parcelShownPrices`.
        for (i, part) in o.parcel_options.iter().flatten().enumerate() {
            let pk = |k: String| format!("{k}|p{i}");
            out.insert(pk(choice_key(id, None, ins, "prepaid")), part.price_paise);
            for c in &part.choices {
                out.insert(pk(choice_key(id, Some(&c.route.key), ins, "prepaid")), c.price_paise);
            }
            if !o.cod_allowed {
                continue;
            }
            if let Some(cod) = chosen_route(part, None, "cod") {
                out.insert(pk(choice_key(id, None, ins, "cod")), cod.price_paise);
            }
            if part.layout == "list" {
                for c in &part.choices {
                    if let Some(v) = c.cod_price_paise.get() {
                        out.insert(pk(choice_key(id, Some(&c.route.key), ins, "cod")), v);
                    }
                }
            }
            if let Some(fee) = cod_fee_of(part, None) {
                out.insert(format!("{}|fee", pk(choice_key(id, None, ins, "cod"))), fee);
            }
            if part.layout == "list" {
                for c in &part.choices {
                    if let Some(f) = c.cod_fee_paise.get() {
                        out.insert(format!("{}|fee", pk(choice_key(id, Some(&c.route.key), ins, "cod"))), f);
                    }
                }
            }
        }
    }
    out
}
