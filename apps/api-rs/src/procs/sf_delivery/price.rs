//! Route prices and dates for an option (`price.ts`, `rounding.ts`).
use super::protect::{parcel_protect, ProtectQuote};
use super::routes::{insurance_price, Route};
use super::{DeliveryOption, Input, PricedRoute, Tri, ZoneQuote};
use serde_json::Value;

/// `roundPrice`.
pub fn round_price(paise: f64, how: &str) -> f64 {
    if paise <= 0.0 {
        return 0.0;
    }
    let rupees = (paise / 100.0).ceil();
    match how {
        "nine" => (rupees + (((9.0 - (rupees % 10.0)) + 10.0) % 10.0)) * 100.0,
        "fifty" => (rupees + (((49.0 - (rupees % 50.0)) + 50.0) % 50.0)) * 100.0,
        "ten" => (paise / 1000.0).ceil() * 1000.0,
        "off" => rupees * 100.0,
        // `switch` with no match returns undefined; never happens with parsed options.
        _ => f64::NAN,
    }
}

pub struct Dated {
    pub earliest: Option<String>,
    pub latest: Option<String>,
    pub estimated: bool,
    pub transit_max: f64,
}

/// `datesFor`.
pub fn dates_for(route: Option<&Route>, option: &DeliveryOption, input: &Input) -> Dated {
    let p = &input.base.policy;
    let eta = &option.eta;
    let fixed = eta.source == "fixed" && eta.fixed_min_days.is_some() && eta.fixed_max_days.is_some();
    let known = route.is_some_and(|r| r.min_transit_days.is_some() && r.max_transit_days.is_some());
    let (min, max) = if fixed {
        (eta.fixed_min_days.unwrap(), eta.fixed_max_days.unwrap())
    } else if known {
        let r = route.unwrap();
        (r.min_transit_days.unwrap(), r.max_transit_days.unwrap())
    } else {
        (p.default_min_transit_days, p.default_max_transit_days)
    };
    let estimated = !fixed && !known;
    match super::dates::estimate(input.base.now_ms, min + eta.processing_days, max + eta.processing_days + eta.buffer_days, p) {
        Ok((e, l)) => Dated { earliest: Some(e), latest: Some(l), estimated, transit_max: max },
        Err(()) => Dated { earliest: None, latest: None, estimated, transit_max: max },
    }
}

/// `cartProtect`.
pub fn cart_protect(input: &Input) -> ProtectQuote {
    parcel_protect(&input.cart.items, &input.base.config.protect.clone().unwrap_or_default())
}

/// A zone rate's two prices, read like JS reads them.
pub fn rate_num(rate: &Value, k: &str) -> f64 {
    rate.get(k).and_then(Value::as_f64).unwrap_or(f64::NAN)
}

/// `cheapestZoneRate`.
pub fn cheapest_zone_rate(zone: &ZoneQuote) -> Option<&Value> {
    if zone.kind != "rates" || zone.options.is_empty() {
        return None;
    }
    let mut a = &zone.options[0];
    for b in &zone.options[1..] {
        if rate_num(b, "pricePaise") < rate_num(a, "pricePaise") {
            a = b;
        }
    }
    Some(a)
}

/// `priceRoute`.
pub fn price_route(route: &Route, option: &DeliveryOption, input: &Input, insured: bool, cod: bool) -> Option<PricedRoute> {
    let base = if cod { route.cod_cost_paise.or(route.cost_paise) } else { route.cost_paise }?;
    let insurance: Option<f64> = if insured { insurance_price(route, input.cart.value_paise, Some(&cart_protect(input))) } else { Some(0.0) };
    let p = &option.price;
    let zone_rate = if p.source == "zone" { cheapest_zone_rate(&input.base.zone) } else { None };
    let markup = p.markup_paise + ((base * p.markup_percent) / 100.0).ceil();
    let truthy = insurance.is_some_and(|i| i != 0.0 && !i.is_nan());
    let mut list = match zone_rate {
        Some(z) => {
            if truthy {
                round_price(rate_num(z, "listPricePaise") + insurance.unwrap(), &p.rounding)
            } else {
                rate_num(z, "listPricePaise")
            }
        }
        None => round_price(base + markup + insurance.unwrap_or(0.0), &p.rounding),
    };
    if let Some(m) = p.min_paise {
        list = js_max(list, m);
    }
    if let Some(m) = p.max_paise {
        list = js_min(list, m);
    }
    let zone_free = zone_rate.is_some_and(|z| rate_num(z, "pricePaise") == 0.0);
    let free = zone_free || p.free_above_paise.is_some_and(|f| input.order_value() >= f);
    let dated = dates_for(Some(route), option, input);
    let ins_out = if insured { insurance } else { Some(0.0) };
    if p.source == "free" {
        let own = if insured && truthy { round_price(insurance.unwrap(), &p.rounding) } else { 0.0 };
        return Some(PricedRoute {
            route: route.summary(),
            price_paise: own,
            list_price_paise: own,
            courier_cost_paise: base,
            markup_paise: 0.0,
            zone_rate_paise: Tri::Null,
            insurance_paise: ins_out,
            insured,
            earliest: dated.earliest,
            latest: dated.latest,
            eta_estimated: dated.estimated,
            cod_price_paise: Tri::Absent,
            cod_fee_paise: Tri::Absent,
        });
    }
    Some(PricedRoute {
        route: route.summary(),
        price_paise: if free { 0.0 } else { list },
        list_price_paise: list,
        courier_cost_paise: base,
        markup_paise: if zone_rate.is_some() { 0.0 } else { markup },
        zone_rate_paise: zone_rate.map_or(Tri::Null, |z| Tri::Val(rate_num(z, "listPricePaise"))),
        insurance_paise: ins_out,
        insured,
        earliest: dated.earliest,
        latest: dated.latest,
        eta_estimated: dated.estimated,
        cod_price_paise: Tri::Absent,
        cod_fee_paise: Tri::Absent,
    })
}

/// `Math.max` / `Math.min` of two numbers (NaN wins).
pub fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}
pub fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}
