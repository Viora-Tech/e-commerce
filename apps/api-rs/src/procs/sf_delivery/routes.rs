//! Routes from the courier apps' answers (`routes.ts`): carrier names, speeds, selectors, the
//! merchant's route settings, cost cards and insurance prices.
use super::protect::{protect_fee, ProtectQuote};
use super::{CostCard, ProviderAnswer, RouteSetting, RouteSummary, Selector};
use crate::procs::courier_js::js_round;
use regex::Regex;
use std::sync::LazyLock;

pub const AGGREGATORS: [&str; 3] = ["shiprocket", "rapidshyp", "shipway"];
pub fn is_aggregator(id: &str) -> bool {
    AGGREGATORS.contains(&id)
}

/// JS `String.prototype.trim` (white space and line terminators).
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

static CARRIERS: LazyLock<Vec<(&'static str, &'static str, Regex)>> = LazyLock::new(|| {
    [
        ("delhivery", "Delhivery", r"(?i)delhivery"),
        ("bluedart", "Blue Dart", r"(?i)blue\s*dart"),
        ("dtdc", "DTDC", r"(?i)dtdc"),
        ("xpressbees", "Xpressbees", r"(?i)xpress\s*bees"),
        ("ekart", "Ekart", r"(?i)ekart"),
        ("shadowfax", "Shadowfax", r"(?i)shadowfax"),
        ("ecom-express", "Ecom Express", r"(?i)ecom\s*express"),
        ("india-post", "India Post", r"(?i)india\s*post|speed\s*post"),
        ("amazon", "Amazon Shipping", r"(?i)amazon"),
        ("dhl", "DHL", r"(?i)\bdhl\b"),
        ("fedex", "FedEx", r"(?i)fedex"),
        ("shipglobal", "ShipGlobal", r"(?i)ship\s*global"),
        ("gati", "Gati", r"(?i)\bgati\b"),
        ("smartr", "Smartr", r"(?i)smartr"),
        ("professional", "The Professional Couriers", r"(?i)professional"),
    ]
    .into_iter()
    .map(|(k, n, r)| (k, n, Regex::new(r).unwrap()))
    .collect()
});

static KG_TAIL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\s+\d+(\.\d+)?\s*kg\b.*$").unwrap());
static NON_SLUG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-z0-9]+").unwrap());
static EXPRESS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)express|\bair\b|apex|priority|premium|next\s*day|same\s*day").unwrap());
static SURFACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)surface|ground|economy").unwrap());
static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());

fn slug(s: &str) -> String {
    let l = s.to_lowercase();
    let d = NON_SLUG.replace_all(&l, "-");
    let d = d.strip_prefix('-').unwrap_or(&d);
    d.strip_suffix('-').unwrap_or(d).to_string()
}

/// `normaliseCarrier`.
pub fn normalise_carrier(raw: &str) -> (String, String) {
    if let Some((k, n, _)) = CARRIERS.iter().find(|(_, _, re)| re.is_match(raw)) {
        return (k.to_string(), n.to_string());
    }
    let stripped = KG_TAIL.replace(raw, "");
    let t = js_trim(&stripped);
    let name = if t.is_empty() { raw.to_string() } else { t.to_string() };
    let s = slug(&name);
    (if s.is_empty() { "courier".into() } else { s }, name)
}

/// `directCarrier`.
pub fn direct_carrier(provider_id: &str, provider_label: &str) -> (String, String) {
    let key = match provider_id {
        "indiapost" | "india-post" => "india-post",
        "dhl-express" => "dhl",
        p => p,
    };
    if let Some((k, n, _)) = CARRIERS.iter().find(|(k, _, _)| *k == key) {
        return (k.to_string(), n.to_string());
    }
    normalise_carrier(if provider_label.is_empty() { provider_id } else { provider_label })
}

/// `serviceSpeed`.
pub fn service_speed(service_id: &str, label: &str, carrier_name: &str) -> &'static str {
    if service_id == "E" {
        return "express";
    }
    if service_id == "S" {
        return "standard";
    }
    let pattern = SPACES.replace_all(carrier_name, r"\s*");
    let re = Regex::new(&format!("(?i){pattern}")).unwrap_or_else(|_| Regex::new(&format!("(?i){}", regex::escape(carrier_name))).unwrap());
    let label = re.replace_all(label, " ");
    if SURFACE.is_match(&label) {
        return "standard";
    }
    if EXPRESS.is_match(&label) {
        "express"
    } else {
        "standard"
    }
}

/// `Route`.
#[derive(Clone, Debug)]
pub struct Route {
    pub key: String,
    pub provider_id: String,
    pub provider_label: String,
    pub channel: &'static str,
    pub carrier_key: String,
    pub carrier: String,
    pub show_carrier: bool,
    pub service_id: String,
    pub service_label: String,
    pub speed: &'static str,
    pub cost_paise: Option<f64>,
    pub cod_cost_paise: Option<f64>,
    /// `costFromCard` (api-rs copy: the admin's Routes list shows it).
    pub cost_from_card: bool,
    pub quoted_insurance_paise: Option<f64>,
    pub min_transit_days: Option<f64>,
    pub max_transit_days: Option<f64>,
    pub cod_available: Option<bool>,
    pub serviceable: bool,
    pub insures: bool,
    pub insurance_percent: Option<f64>,
    pub insurance_min_paise: Option<f64>,
    pub enabled: bool,
    pub source: String,
    pub ms: Option<f64>,
}

impl Route {
    /// TS's `Route`, key for key in its order (the admin's Try a PIN and Routes list).
    pub fn route_json(&self) -> serde_json::Value {
        let n = |v: Option<f64>| v.map_or(serde_json::Value::Null, |x| super::js_json(&x));
        serde_json::json!({
            "key": self.key, "providerId": self.provider_id, "providerLabel": self.provider_label,
            "channel": self.channel, "carrierKey": self.carrier_key, "carrier": self.carrier,
            "showCarrier": self.show_carrier, "serviceId": self.service_id, "serviceLabel": self.service_label,
            "speed": self.speed, "costPaise": n(self.cost_paise), "codCostPaise": n(self.cod_cost_paise),
            "costFromCard": self.cost_from_card, "quotedInsurancePaise": n(self.quoted_insurance_paise),
            "minTransitDays": n(self.min_transit_days), "maxTransitDays": n(self.max_transit_days),
            "codAvailable": self.cod_available, "serviceable": self.serviceable, "insures": self.insures,
            "insurancePercent": n(self.insurance_percent), "insuranceMinPaise": n(self.insurance_min_paise),
            "enabled": self.enabled, "source": self.source, "ms": n(self.ms),
        })
    }
    /// `summary`.
    pub fn summary(&self) -> RouteSummary {
        RouteSummary {
            key: self.key.clone(),
            provider_id: self.provider_id.clone(),
            provider_label: self.provider_label.clone(),
            channel: self.channel.into(),
            carrier_key: self.carrier_key.clone(),
            carrier: self.carrier.clone(),
            show_carrier: self.show_carrier,
            service_id: self.service_id.clone(),
            service_label: self.service_label.clone(),
            speed: self.speed.into(),
            source: self.source.clone(),
        }
    }
}

/// `selectorMatches`.
pub fn selector_matches(r: &Route, sel: &Selector) -> bool {
    if sel.carrier != "any" && sel.carrier != r.carrier_key {
        return false;
    }
    let ch = sel.channel.as_str();
    if ch == "direct" && r.channel != "direct" {
        return false;
    }
    if ch == "aggregator" && r.channel != "aggregator" {
        return false;
    }
    if ch != "any" && ch != "direct" && ch != "aggregator" && ch != r.provider_id {
        return false;
    }
    if !sel.speed.is_empty() && sel.speed != "any" && sel.speed != r.speed {
        return false;
    }
    if let Some(s) = sel.service_id.as_deref().filter(|s| !s.is_empty()) {
        if s != r.service_id {
            return false;
        }
    }
    true
}

/// `appCouldServe`.
pub fn app_could_serve(provider_id: &str, sel: &Selector) -> bool {
    let agg = is_aggregator(provider_id);
    let ch = sel.channel.as_str();
    if ch == "direct" && agg {
        return false;
    }
    if ch == "aggregator" && !agg {
        return false;
    }
    if !["any", "direct", "aggregator", provider_id].contains(&ch) {
        return false;
    }
    agg || sel.carrier == "any" || sel.carrier == direct_carrier(provider_id, "").0
}

fn settings_for<'a>(settings: &'a [RouteSetting], key: &str, carrier: &str, channel: &str, provider: &str) -> Vec<&'a RouteSetting> {
    let keys = [
        key.to_string(),
        format!("carrier:{carrier}|channel:{provider}"),
        format!("carrier:{carrier}|channel:{channel}"),
        format!("carrier:{carrier}|channel:any"),
    ];
    keys.iter().flat_map(|k| settings.iter().filter(move |s| &s.key == k)).collect()
}

fn first_set<T: Clone>(list: &[&RouteSetting], pick: impl Fn(&RouteSetting) -> Option<T>) -> Option<T> {
    list.iter().find_map(|s| pick(s))
}

/// `halfKgSteps`.
pub fn half_kg_steps(w: f64) -> f64 {
    (w / 500.0).ceil().max(1.0)
}

fn cost_card_price(card: &CostCard, w: f64, cod: bool) -> f64 {
    let p = card.first_half_kg_paise + (half_kg_steps(w) - 1.0) * card.extra_half_kg_paise;
    if cod {
        p + card.cod_fee_paise
    } else {
        p
    }
}

/// `routesFromAnswers`.
pub fn routes_from_answers(answers: &[ProviderAnswer], settings: &[RouteSetting], weight: f64) -> Vec<Route> {
    let mut out = Vec::new();
    for a in answers.iter().filter(|a| a.status == "ok") {
        for s in &a.services {
            let channel = if s.carrier.is_some() || is_aggregator(&a.provider_id) { "aggregator" } else { "direct" };
            let (ck, cn) = if channel == "aggregator" {
                normalise_carrier(s.carrier.as_deref().unwrap_or(&s.service_label))
            } else {
                direct_carrier(&a.provider_id, &a.provider_label)
            };
            let key = format!("{}:{}", a.provider_id, s.service_id);
            let own = settings_for(settings, &key, &ck, channel, &a.provider_id);
            let card = first_set(&own, |x| x.cost_card.clone());
            let live = s.price_paise.is_some();
            let ins = s.insurance_paise;
            let less = |p: Option<f64>| p.map(|p| (p - ins.unwrap_or(0.0)).max(0.0));
            out.push(Route {
                provider_id: a.provider_id.clone(),
                provider_label: a.provider_label.clone(),
                channel,
                show_carrier: first_set(&own, |x| x.show_name).unwrap_or(true),
                service_id: s.service_id.clone(),
                service_label: s.service_label.clone(),
                speed: service_speed(&s.service_id, &s.service_label, &cn),
                cost_paise: if live { less(s.price_paise) } else { card.as_ref().map(|c| cost_card_price(c, weight, false)) },
                cod_cost_paise: if live { less(s.cod_price_paise) } else { card.as_ref().map(|c| cost_card_price(c, weight, true)) },
                cost_from_card: !live && card.is_some(),
                quoted_insurance_paise: ins,
                min_transit_days: s.min_transit_days,
                max_transit_days: s.max_transit_days,
                cod_available: s.cod_available,
                serviceable: a.serviceable != Some(false),
                insures: first_set(&own, |x| x.insures).unwrap_or(channel == "aggregator" || ck == "delhivery"),
                insurance_percent: first_set(&own, |x| x.insurance_percent),
                insurance_min_paise: first_set(&own, |x| x.insurance_min_paise),
                enabled: own.iter().all(|x| x.enabled),
                source: a.source.clone(),
                ms: a.ms,
                key,
                carrier_key: ck,
                carrier: cn,
            });
        }
    }
    out
}

fn fee(value: f64, bps: f64) -> f64 {
    js_round((value.max(0.0) * bps) / 10_000.0)
}
fn taxed(f: f64) -> f64 {
    f + js_round((f * 1800.0) / 10_000.0)
}

/// `insurancePrice` (`insuranceQuote(...).pricePaise`).
pub fn insurance_price(r: &Route, value: f64, protect: Option<&ProtectQuote>) -> Option<f64> {
    if let Some(q) = r.quoted_insurance_paise {
        return Some(q);
    }
    if r.channel == "direct" && r.carrier_key == "delhivery" {
        return protect.map(|p| taxed(protect_fee(value, p.bps)));
    }
    if r.insurance_percent.is_some() || r.insurance_min_paise.is_some() {
        let by = fee(value, r.insurance_percent.unwrap_or(0.0) * 100.0);
        return Some(taxed(by.max(r.insurance_min_paise.unwrap_or(0.0))));
    }
    // COURIER_INSURANCE: (bps, gst included, free up to)
    let rate = match r.provider_id.as_str() {
        "rapidshyp" => Some((89.0, false, None)),
        "shiprocket" => Some((105.0, true, None)),
        "shipway" => Some((75.0, false, Some(250_000.0))),
        _ => None,
    };
    rate.map(|(bps, incl, free_to): (f64, bool, Option<f64>)| {
        let free = free_to.is_some_and(|f| value <= f);
        let f = if free { 0.0 } else { fee(value, bps) };
        if incl {
            f
        } else {
            taxed(f)
        }
    })
}
