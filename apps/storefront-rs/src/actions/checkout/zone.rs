//! Zone rates by shipping profile (docs/actions-plan.md, checkout delivery step 2): core
//! `quoteCartShipping` / `quoteProfileLines` (shipping/profiles-service.ts) with the pure
//! rules of rates.ts (`zoneScore`, `quoteShipping`, `ratesForZone`, `zonesForMarkets`),
//! profiles.ts (`splitProfileParts`, `quoteProfiles`, `combine`) and local-options.ts (local
//! delivery and pickup in store).
//!
//! Only the way `checkoutDelivery` calls it: no courier quoter, so a "Calculated by courier"
//! rate is never priced and never offered (`priceCourierRates` with no quoting).
use super::super::db::WTx;
use super::super::discounts::{resolve_cart_discount, Applied, Shopper};
use super::super::zodish::{js_trim, J, Z};
use crate::AnyErr;
use serde_json::Value;
use tokio_postgres::types::ToSql;
use uuid::Uuid;

pub const HOME: &str = "IN";
const REST_OF_WORLD: &str = "*";

/// `ShippingDestination`.
pub struct To {
    pub state_code: Option<String>,
    pub pincode: String,
    pub country_code: Option<String>,
}

impl To {
    /// `destinationCountry`.
    pub fn country(&self) -> String {
        let c = self.country_code.as_deref().map(|c| js_trim(c).to_uppercase()).unwrap_or_default();
        if c.is_empty() {
            HOME.into()
        } else {
            c
        }
    }
}

#[derive(Clone, Debug)]
pub struct Rate {
    pub id: String,
    pub name: String,
    pub condition: String,
    pub min_value: Option<f64>,
    pub max_value: Option<f64>,
    pub price: f64,
    pub free_above: Option<f64>,
    pub cod: Option<f64>,
    pub min_days: Option<f64>,
    pub max_days: Option<f64>,
    pub position: f64,
    pub courier_app: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Zone {
    pub id: String,
    pub name: String,
    pub profile_id: Option<String>,
    pub countries: Vec<String>,
    pub states: Vec<String>,
    /// (pattern, include?)
    pub rules: Vec<(String, bool)>,
    pub position: f64,
    pub rates: Vec<Rate>,
}

#[derive(Clone, Debug)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub position: f64,
    pub zones: Vec<Zone>,
}

/// One option checkout offers (`ShippingRateOption`), as JSON in TS's key order.
pub type Opt = J;

pub enum Quote {
    NotConfigured,
    NoRates,
    Rates(Vec<Opt>),
}

fn pin_clean(p: &str) -> String {
    p.chars().filter(|c| !(c.is_whitespace() && *c != '\u{85}') && *c != '\u{feff}' && *c != '-').collect()
}

fn pincode_matches(pattern: &str, pin: &str) -> bool {
    match pattern.strip_suffix('*') {
        Some(prefix) => pin.starts_with(prefix),
        None => pin == pattern,
    }
}

fn rule_score(p: &str) -> f64 {
    if p.ends_with('*') {
        10.0 + p.encode_utf16().count() as f64 - 1.0
    } else {
        20.0
    }
}

fn zone_countries(z: &Zone) -> Vec<String> {
    if z.countries.is_empty() {
        vec![HOME.into()]
    } else {
        z.countries.clone()
    }
}

/// `zoneScore`.
pub fn zone_score(z: &Zone, to: &To) -> Option<f64> {
    let countries = zone_countries(z);
    let country = to.country();
    let row = countries.iter().any(|c| c == REST_OF_WORLD);
    if country != HOME {
        if countries.contains(&country) {
            return Some(1.0);
        }
        return row.then_some(0.0);
    }
    if !countries.iter().any(|c| c == HOME) {
        return row.then_some(-1.0);
    }
    let pin = pin_clean(&to.pincode);
    if z.rules.iter().any(|(p, inc)| !inc && pincode_matches(p, &pin)) {
        return None;
    }
    let includes: Vec<&(String, bool)> = z.rules.iter().filter(|(_, inc)| *inc).collect();
    let best = includes.iter().filter(|(p, _)| pincode_matches(p, &pin)).fold(None, |acc: Option<f64>, (p, _)| Some(acc.unwrap_or(0.0).max(rule_score(p))));
    if best.is_some() {
        return best;
    }
    let state = to.state_code.as_deref().map(|s| js_trim(s).to_uppercase()).filter(|s| !s.is_empty());
    if let Some(st) = state {
        if z.states.contains(&st) {
            return Some(1.0);
        }
    }
    if z.states.is_empty() && includes.is_empty() {
        return Some(0.0);
    }
    None
}

fn opt_num(v: Option<f64>) -> J {
    v.map_or(J::Null, J::Num)
}

/// `priceRate`.
fn price_rate(r: &Rate, value: f64, weight: f64) -> Option<f64> {
    if r.condition != "none" {
        let v = if r.condition == "weight" { weight } else { value };
        if r.min_value.is_some_and(|m| v < m) || r.max_value.is_some_and(|m| v >= m) {
            return None;
        }
    }
    if r.free_above.is_some_and(|f| value >= f) {
        return Some(0.0);
    }
    Some(r.price)
}

/// `ratesForZone`.
fn rates_for_zone(z: &Zone, value: f64, weight: f64) -> Vec<Opt> {
    let mut out: Vec<(f64, f64, Opt)> = vec![];
    for r in &z.rates {
        if r.courier_app.as_deref().is_some_and(|a| !a.is_empty()) {
            continue;
        }
        let Some(price) = price_rate(r, value, weight) else { continue };
        let mut o = J::obj();
        o.set("rateId", J::Str(r.id.clone()));
        o.set("name", J::Str(r.name.clone()));
        o.set("zoneId", J::Str(z.id.clone()));
        o.set("zoneName", J::Str(z.name.clone()));
        o.set("listPricePaise", J::Num(r.price));
        o.set("pricePaise", J::Num(price));
        o.set("codSurchargePaise", opt_num(r.cod));
        o.set("minTransitDays", opt_num(r.min_days));
        o.set("maxTransitDays", opt_num(r.max_days));
        out.push((price, r.position, o));
    }
    out.sort_by(|a, b| (a.0 - b.0).partial_cmp(&0.0).unwrap().then((a.1 - b.1).partial_cmp(&0.0).unwrap()));
    out.into_iter().map(|x| x.2).collect()
}

/// `quoteShipping`.
pub fn quote_shipping(zones: &[Zone], to: &To, value: f64, weight: f64) -> Quote {
    if zones.is_empty() {
        return Quote::NotConfigured;
    }
    let mut covering: Vec<(&Zone, f64)> = zones.iter().filter_map(|z| zone_score(z, to).map(|s| (z, s))).collect();
    covering.sort_by(|a, b| (b.1 - a.1).partial_cmp(&0.0).unwrap().then((a.0.position - b.0.position).partial_cmp(&0.0).unwrap()));
    for (z, _) in covering {
        let o = rates_for_zone(z, value, weight);
        if !o.is_empty() {
            return Quote::Rates(o);
        }
    }
    Quote::NoRates
}

fn f(o: &J, k: &str) -> f64 {
    o.get(k).and_then(J::as_f64).unwrap_or(0.0)
}
fn st(o: &J, k: &str) -> String {
    o.get(k).and_then(J::as_str).unwrap_or_default().to_string()
}

/// `maxOrNull`.
fn max_or_null(v: impl Iterator<Item = Option<f64>>) -> J {
    let known: Vec<f64> = v.flatten().collect();
    if known.is_empty() {
        J::Null
    } else {
        J::Num(known.into_iter().fold(f64::NEG_INFINITY, f64::max))
    }
}

/// profiles.ts `combine`.
fn combine(picked: &[(&Profile, &Opt)]) -> Opt {
    let lead = picked[0].1;
    let parts: Vec<J> = picked
        .iter()
        .map(|(p, o)| {
            let mut x = J::obj();
            x.set("profileId", J::Str(p.id.clone()));
            x.set("profileName", J::Str(p.name.clone()));
            for k in ["rateId", "name", "zoneId", "zoneName"] {
                x.set(k, J::Str(st(o, k)));
            }
            x.set("listPricePaise", J::Num(f(o, "listPricePaise")));
            x.set("pricePaise", J::Num(f(o, "pricePaise")));
            x
        })
        .collect();
    let courier = picked.iter().find_map(|(_, o)| o.get("courier").cloned());
    let mut names: Vec<String> = vec![];
    for p in &parts {
        let nm = st(p, "name");
        if !names.iter().any(|x| x.to_lowercase() == nm.to_lowercase()) {
            names.push(nm);
        }
    }
    let n_of = |o: &J, k: &str| o.get(k).and_then(J::as_f64);
    let mut o = J::obj();
    o.set("rateId", J::Str(parts.iter().map(|p| st(p, "rateId")).collect::<Vec<_>>().join("+")));
    o.set("name", J::Str(names.join(" + ")));
    o.set("zoneId", J::Str(st(lead, "zoneId")));
    o.set("zoneName", J::Str(st(lead, "zoneName")));
    o.set("listPricePaise", J::Num(parts.iter().map(|p| f(p, "listPricePaise")).fold(f64::NEG_INFINITY, f64::max)));
    o.set("pricePaise", J::Num(parts.iter().map(|p| f(p, "pricePaise")).fold(f64::NEG_INFINITY, f64::max)));
    o.set("codSurchargePaise", max_or_null(picked.iter().map(|(_, x)| n_of(x, "codSurchargePaise"))));
    o.set("minTransitDays", max_or_null(picked.iter().map(|(_, x)| n_of(x, "minTransitDays"))));
    o.set("maxTransitDays", max_or_null(picked.iter().map(|(_, x)| n_of(x, "maxTransitDays"))));
    o.set("parts", J::Arr(parts));
    if let Some(c) = courier {
        o.set("courier", c);
    }
    o
}

/// `quoteProfiles`. `parts`: (profile id, value, weight).
pub fn quote_profiles(profiles: &[Profile], parts: &[(String, f64, f64)], to: &To) -> Quote {
    if profiles.iter().all(|p| p.zones.is_empty()) {
        return Quote::NotConfigured;
    }
    let general = profiles.iter().find(|p| p.is_default);
    let mut quoted: Vec<(&Profile, Vec<Opt>)> = vec![];
    for (pid, value, weight) in parts {
        let Some(profile) = profiles.iter().find(|p| &p.id == pid).or(general) else { return Quote::NoRates };
        match quote_shipping(&profile.zones, to, *value, *weight) {
            Quote::Rates(o) => quoted.push((profile, o)),
            _ => return Quote::NoRates,
        }
    }
    quoted.sort_by(|a, b| {
        let d = (b.0.is_default as i32 - a.0.is_default as i32) as f64;
        let d = if d != 0.0 { d } else { a.0.position - b.0.position };
        d.partial_cmp(&0.0).unwrap()
    });
    if quoted.is_empty() {
        return Quote::NoRates;
    }
    if quoted.len() == 1 {
        return Quote::Rates(quoted.remove(0).1);
    }
    // combinedOptions
    let mut names: Vec<String> = vec![];
    for (_, opts) in &quoted {
        for o in opts {
            let nm = st(o, "name");
            if !names.iter().any(|x| x.to_lowercase() == nm.to_lowercase()) {
                names.push(nm);
            }
        }
    }
    let mut seen: Vec<String> = vec![];
    let mut out: Vec<Opt> = vec![];
    for name in std::iter::once(None).chain(names.iter().map(Some)) {
        let picked: Vec<(&Profile, &Opt)> = quoted
            .iter()
            .map(|(p, opts)| {
                let by_name = name.and_then(|nm| opts.iter().find(|o| st(o, "name").to_lowercase() == nm.to_lowercase()));
                (*p, by_name.unwrap_or(&opts[0]))
            })
            .collect();
        let o = combine(&picked);
        let id = st(&o, "rateId");
        if seen.contains(&id) {
            continue;
        }
        seen.push(id);
        out.push(o);
    }
    out.sort_by(|a, b| (f(a, "pricePaise") - f(b, "pricePaise")).partial_cmp(&0.0).unwrap());
    Quote::Rates(out)
}

/// A cart or order line as the profile quote needs it (`ProfileQuoteLine`).
#[derive(Clone, Debug)]
pub struct QLine {
    pub product: Uuid,
    pub variant: Uuid,
    pub quantity: f64,
    pub unit: f64,
    pub weight: Option<f64>,
    pub gift: bool,
    pub ships: bool,
}

impl QLine {
    /// `lineShips`.
    pub fn ships(&self) -> bool {
        !self.gift && self.ships
    }
}

/// `splitValue`.
fn split_value(total: f64, subtotals: &[f64]) -> Vec<f64> {
    let sum: f64 = subtotals.iter().sum();
    if sum <= 0.0 {
        return subtotals.iter().enumerate().map(|(i, _)| if i == 0 { total } else { 0.0 }).collect();
    }
    let mut left = total;
    let last = subtotals.len() - 1;
    subtotals
        .iter()
        .enumerate()
        .map(|(i, s)| {
            if i == last {
                return left;
            }
            let share = ((total * s) / sum).floor();
            left -= share;
            share
        })
        .collect()
}

/// `splitProfileParts`: (parts, measure (value, weight)).
pub fn split_profile_parts(lines: &[QLine], value: f64, profile_of: &dyn Fn(&QLine) -> String) -> (Vec<(String, f64, f64)>, Option<(f64, f64)>) {
    let weight_of = |ls: &[&QLine]| ls.iter().map(|l| l.quantity * l.weight.unwrap_or(0.0)).sum::<f64>();
    let subtotal_of = |ls: &[&QLine]| ls.iter().map(|l| l.quantity * l.unit).sum::<f64>();
    let shipped: Vec<&QLine> = lines.iter().filter(|l| l.ships()).collect();
    if shipped.is_empty() {
        return (vec![], None);
    }
    let mut groups: Vec<(String, Vec<&QLine>)> = vec![];
    for l in &shipped {
        let id = profile_of(l);
        match groups.iter_mut().find(|g| g.0 == id) {
            Some(g) => g.1.push(l),
            None => groups.push((id, vec![l])),
        }
    }
    let rest: Vec<&QLine> = lines.iter().filter(|l| !l.ships()).collect();
    if groups.len() == 1 && rest.is_empty() {
        let m = (value, weight_of(&shipped));
        return (vec![(groups[0].0.clone(), m.0, m.1)], Some(m));
    }
    let mut subs: Vec<f64> = groups.iter().map(|g| subtotal_of(&g.1)).collect();
    if !rest.is_empty() {
        subs.push(subtotal_of(&rest));
    }
    let values = split_value(value, &subs);
    let parts: Vec<(String, f64, f64)> = groups.iter().enumerate().map(|(i, (id, ls))| (id.clone(), values.get(i).copied().unwrap_or(0.0), weight_of(ls))).collect();
    let measure = (parts.iter().map(|p| p.1).sum(), weight_of(&shipped));
    (parts, Some(measure))
}

// ---------- local delivery and pickup ----------

fn pin_pattern_ok(p: &str) -> bool {
    // /^(?:[1-9]\d{5}|[1-9]\d{0,4}\*)$/
    let b = p.as_bytes();
    if b.is_empty() || !(b'1'..=b'9').contains(&b[0]) {
        return false;
    }
    if b.len() == 6 && b.iter().all(u8::is_ascii_digit) {
        return true;
    }
    b.len() >= 2 && b.len() <= 6 && b[b.len() - 1] == b'*' && b[..b.len() - 1].iter().all(u8::is_ascii_digit)
}

fn local_delivery_schema() -> Z {
    let paise = || Z::int(0.0, 100_000_000.0);
    Z::Obj(
        vec![
            ("enabled", Z::Bool),
            ("pincodes", Z::arr(Z::Str { trim: true, upper: false, min: 0, max: usize::MAX, test: Some(pin_pattern_ok) }, 0, 2000).def(|| J::Arr(vec![]))),
            ("pricePaise", paise().def(|| J::Num(0.0))),
            ("minOrderPaise", paise().nullable().def(|| J::Null)),
            ("freeAbovePaise", paise().nullable().def(|| J::Null)),
            ("instructions", Z::trimmed(0, 500).def(|| J::Str(String::new()))),
        ],
        Some(|d: &J| d.get("enabled") != Some(&J::Bool(true)) || matches!(d.get("pincodes"), Some(J::Arr(a)) if !a.is_empty())),
    )
}

fn pickup_schema() -> Z {
    Z::obj(vec![
        ("enabled", Z::Bool),
        ("readyIn", Z::trimmed(0, 120).def(|| J::Str(String::new()))),
        ("instructions", Z::trimmed(0, 500).def(|| J::Str(String::new()))),
    ])
}

/// `parseLocalDelivery` / `parseStorePickup`: null when unset or unreadable.
fn parse_setting(raw: Option<&Value>, z: &Z) -> Option<J> {
    let raw = raw.filter(|v| !v.is_null())?;
    // `raw && ...`: a stored false / 0 / "" is falsy too.
    if matches!(raw, Value::Bool(false)) || raw.as_f64() == Some(0.0) || raw.as_str() == Some("") {
        return None;
    }
    z.parse(Some(&J::from_value(raw))).ok().flatten()
}

pub struct Location {
    pub id: String,
    pub name: String,
    pub active: bool,
    pub delivery: Option<J>,
    pub pickup: Option<J>,
}

/// `loadLocalOptionLocations`.
pub async fn load_locations(tx: &WTx<'_>) -> Result<Vec<Location>, AnyErr> {
    let rows = tx.query(r#"select "id", "name", "active", "local_delivery", "store_pickup" from "location""#, &[]).await?;
    let (dz, pz) = (local_delivery_schema(), pickup_schema());
    Ok(rows
        .iter()
        .map(|r| Location {
            id: r.get::<_, Uuid>(0).to_string(),
            name: r.get(1),
            active: r.get(2),
            delivery: parse_setting(r.get::<_, Option<Value>>(3).as_ref(), &dz),
            pickup: parse_setting(r.get::<_, Option<Value>>(4).as_ref(), &pz),
        })
        .collect())
}

fn local_option(kind: &str, loc: &Location, instructions: String, name: String, list: f64, price: f64) -> Opt {
    let mut info = J::obj();
    info.set("kind", J::Str(kind.into()));
    info.set("locationId", J::Str(loc.id.clone()));
    info.set("locationName", J::Str(loc.name.clone()));
    info.set("instructions", J::Str(instructions));
    let mut o = J::obj();
    o.set("rateId", J::Str(format!("{}{}", if kind == "pickup" { "pickup:" } else { "local:" }, loc.id)));
    o.set("name", J::Str(name));
    o.set("zoneId", J::Str(String::new()));
    o.set("zoneName", J::Str(loc.name.clone()));
    o.set("listPricePaise", J::Num(list));
    o.set("pricePaise", J::Num(price));
    o.set("codSurchargePaise", J::Null);
    o.set("minTransitDays", J::Null);
    o.set("maxTransitDays", J::Null);
    o.set("local", info);
    o
}

/// `localOptions` (English names, `DEFAULT_LOCAL_NAMES`).
pub fn local_options(locations: &[Location], to: &To, value: f64) -> Vec<Opt> {
    if to.country() != HOME {
        return vec![];
    }
    let mut delivery: Vec<Opt> = vec![];
    let mut pickup: Vec<Opt> = vec![];
    let pin = pin_clean(&to.pincode);
    for l in locations {
        if !l.active {
            continue;
        }
        if let Some(d) = &l.delivery {
            let pins = match d.get("pincodes") {
                Some(J::Arr(a)) => a.iter().filter_map(J::as_str).map(String::from).collect::<Vec<_>>(),
                _ => vec![],
            };
            if d.get("enabled") == Some(&J::Bool(true)) && pins.iter().any(|p| pincode_matches(p, &pin)) {
                let min = d.get("minOrderPaise").and_then(J::as_f64);
                if min.is_none_or(|m| value >= m) {
                    let free = d.get("freeAbovePaise").and_then(J::as_f64).is_some_and(|f| value >= f);
                    let price = f(d, "pricePaise");
                    delivery.push(local_option("local_delivery", l, st(d, "instructions"), format!("Local delivery from {}", l.name), price, if free { 0.0 } else { price }));
                }
            }
        }
        if let Some(p) = &l.pickup {
            if p.get("enabled") == Some(&J::Bool(true)) {
                let parts: Vec<String> = [st(p, "readyIn"), st(p, "instructions")].into_iter().filter(|x| !x.is_empty()).collect();
                pickup.push(local_option("pickup", l, parts.join(". "), format!("Pickup at {}", l.name), 0.0, 0.0));
            }
        }
    }
    delivery.sort_by(|a, b| (f(a, "pricePaise") - f(b, "pricePaise")).partial_cmp(&0.0).unwrap());
    delivery.extend(pickup);
    delivery
}

/// `withLocalOptions`.
fn with_local(q: Quote, local: Vec<Opt>) -> Quote {
    if local.is_empty() {
        return q;
    }
    match q {
        Quote::NotConfigured => Quote::NotConfigured,
        Quote::NoRates => Quote::Rates(local),
        Quote::Rates(mut o) => {
            o.extend(local);
            Quote::Rates(o)
        }
    }
}

// ---------- the database side ----------

fn in_list(start: usize, count: usize) -> String {
    let p: Vec<String> = (start..start + count).map(|i| format!("${i}")).collect();
    format!("({})", p.join(", "))
}

/// `sellingCountries`: India and the enabled markets' countries; None with no markets.
async fn selling_countries(tx: &WTx<'_>) -> Result<Option<Vec<String>>, AnyErr> {
    let rows = tx
        .query(r#"select "market_region"."country_code", "market"."enabled" from "market" left join "market_region" on "market_region"."market_id" = "market"."id""#, &[])
        .await?;
    if rows.is_empty() {
        return Ok(None);
    }
    let mut set = vec![HOME.to_string()];
    for r in &rows {
        let (c, on): (Option<String>, bool) = (r.get(0), r.get(1));
        if let Some(c) = c.filter(|c| on && !c.is_empty()) {
            if !set.contains(&c) {
                set.push(c);
            }
        }
    }
    Ok(Some(set))
}

/// `listShippingZones` + `zonesForMarkets`.
async fn load_zones(tx: &WTx<'_>) -> Result<Vec<Zone>, AnyErr> {
    let zrows = tx
        .query(r#"select "id", "name", "profile_id", "country_codes", "state_codes", "pincode_rules", "position" from "shipping_zone" order by "shipping_zone"."position" asc, "shipping_zone"."id" asc"#, &[])
        .await?;
    if zrows.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<Uuid> = zrows.iter().map(|r| r.get(0)).collect();
    let params: Vec<&(dyn ToSql + Sync)> = ids.iter().map(|i| i as &(dyn ToSql + Sync)).collect();
    let rrows = tx
        .query(
            &format!(
                r#"select "id", "zone_id", "name", "condition", "min_value", "max_value", "price_paise", "free_above_paise", "cod_surcharge_paise", "min_transit_days", "max_transit_days", "position", "courier_app_id" from "shipping_rate" where "shipping_rate"."zone_id" in {} order by "shipping_rate"."position" asc, "shipping_rate"."id" asc"#,
                in_list(1, ids.len())
            ),
            &params,
        )
        .await?;
    let selling = selling_countries(tx).await?;
    let on = |v: Option<i32>| v.map(f64::from);
    let mut out = vec![];
    for z in &zrows {
        let zid: Uuid = z.get(0);
        let countries: Vec<String> = z.get(3);
        let countries = match &selling {
            None => countries,
            Some(sell) => {
                if countries.iter().any(|c| c == REST_OF_WORLD) {
                    sell.clone()
                } else {
                    countries.into_iter().filter(|c| sell.contains(&js_trim(c).to_uppercase())).collect()
                }
            }
        };
        if selling.is_some() && countries.is_empty() {
            continue;
        }
        let rules: Value = z.get(5);
        let rules = rules
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|r| (r.get("pattern").and_then(Value::as_str).unwrap_or_default().to_string(), r.get("mode").and_then(Value::as_str) == Some("include")))
                    .collect()
            })
            .unwrap_or_default();
        let rates = rrows
            .iter()
            .filter(|r| r.get::<_, Uuid>(1) == zid)
            .map(|r| Rate {
                id: r.get::<_, Uuid>(0).to_string(),
                name: r.get(2),
                condition: r.get(3),
                min_value: on(r.get(4)),
                max_value: on(r.get(5)),
                price: r.get::<_, i32>(6) as f64,
                free_above: on(r.get(7)),
                cod: on(r.get(8)),
                min_days: on(r.get(9)),
                max_days: on(r.get(10)),
                position: r.get::<_, i32>(11) as f64,
                courier_app: r.get(12),
            })
            .collect();
        out.push(Zone {
            id: zid.to_string(),
            name: z.get(1),
            profile_id: z.get::<_, Option<Uuid>>(2).map(|u| u.to_string()),
            countries,
            states: z.get(4),
            rules,
            position: z.get::<_, i32>(6) as f64,
            rates,
        });
    }
    Ok(out)
}

/// `loadRateProfiles`.
async fn load_rate_profiles(tx: &WTx<'_>) -> Result<Vec<Profile>, AnyErr> {
    let rows = tx.query(r#"select "id", "name", "is_default", "position" from "shipping_profile""#, &[]).await?;
    let mut all: Vec<Profile> = rows
        .iter()
        .map(|r| Profile { id: r.get::<_, Uuid>(0).to_string(), name: r.get(1), is_default: r.get(2), position: r.get::<_, i32>(3) as f64, zones: vec![] })
        .collect();
    if !all.iter().any(|p| p.is_default) {
        all.insert(0, Profile { id: String::new(), name: "General".into(), is_default: true, position: 0.0, zones: vec![] });
    }
    let general = all.iter().find(|p| p.is_default).map(|p| p.id.clone()).unwrap_or_default();
    let zones = load_zones(tx).await?;
    for p in &mut all {
        p.zones = zones.iter().filter(|z| z.profile_id.clone().unwrap_or_else(|| general.clone()) == p.id).cloned().collect();
    }
    Ok(all)
}

async fn id_map(tx: &WTx<'_>, sql_head: &str, ids: &[Uuid]) -> Result<Vec<(Uuid, Uuid)>, AnyErr> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let mut uniq: Vec<Uuid> = vec![];
    for i in ids {
        if !uniq.contains(i) {
            uniq.push(*i);
        }
    }
    let params: Vec<&(dyn ToSql + Sync)> = uniq.iter().map(|i| i as &(dyn ToSql + Sync)).collect();
    let rows = tx.query(&format!("{sql_head} {}", in_list(1, uniq.len())), &params).await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1))).collect())
}

/// `lineProfiles`: variant's own placement, then product's, then General (last row wins, as a Map).
async fn line_profiles(tx: &WTx<'_>, shipped: &[&QLine], general: &str) -> Result<impl Fn(&QLine) -> String, AnyErr> {
    let by_product = id_map(
        tx,
        r#"select "product_id", "profile_id" from "shipping_profile_product" where "shipping_profile_product"."product_id" in"#,
        &shipped.iter().map(|l| l.product).collect::<Vec<_>>(),
    )
    .await?;
    let by_variant = id_map(
        tx,
        r#"select "variant_id", "profile_id" from "shipping_profile_variant" where "shipping_profile_variant"."variant_id" in"#,
        &shipped.iter().map(|l| l.variant).collect::<Vec<_>>(),
    )
    .await?;
    let general = general.to_string();
    Ok(move |l: &QLine| {
        let last = |m: &[(Uuid, Uuid)], k: Uuid| m.iter().rev().find(|(a, _)| *a == k).map(|(_, p)| p.to_string());
        last(&by_variant, l.variant).or_else(|| last(&by_product, l.product)).unwrap_or_else(|| general.clone())
    })
}

/// `quoteProfileLines` (no courier quoter): the quote and the measure (value, weight).
pub async fn quote_profile_lines(tx: &WTx<'_>, lines: &[QLine], value: f64, to: &To) -> Result<(Quote, (f64, f64)), AnyErr> {
    let loaded = load_rate_profiles(tx).await?;
    let general = loaded.iter().find(|p| p.is_default).map(|p| p.id.clone()).unwrap_or_default();
    let shipped: Vec<&QLine> = lines.iter().filter(|l| l.ships()).collect();
    let profile_of = line_profiles(tx, &shipped, &general).await?;
    let (parts, measure) = split_profile_parts(lines, value, &profile_of);
    let Some(measure) = measure else { return Ok((Quote::NotConfigured, (0.0, 0.0))) };
    let zoned = quote_profiles(&loaded, &parts, to);
    let local = local_options(&load_locations(tx).await?, to, measure.0);
    Ok((with_local(zoned, local), measure))
}

/// `CartShippingQuote` without `afterDiscount` (a function): JSON plus the outcome it priced by.
pub struct CartQuote {
    pub json: J,
    pub measure: Option<(f64, f64)>,
    pub outcome: Option<Applied>,
}

/// `applyDiscount(0, paise, outcome).shippingPaise`.
pub fn after_discount(outcome: Option<&Applied>, paise: f64) -> f64 {
    match outcome {
        Some(o) if o.free_shipping && o.free_shipping_max.is_none_or(|cap| paise <= cap) => 0.0,
        _ => paise,
    }
}

fn quote_json(q: &Quote) -> J {
    let mut o = J::obj();
    match q {
        Quote::NotConfigured => o.set("kind", J::Str("not_configured".into())),
        Quote::NoRates => o.set("kind", J::Str("no_rates".into())),
        Quote::Rates(opts) => {
            o.set("kind", J::Str("rates".into()));
            o.set("options", J::Arr(opts.clone()));
        }
    }
    o
}

fn measure_json(m: (f64, f64)) -> J {
    let mut o = J::obj();
    o.set("valuePaise", J::Num(m.0));
    o.set("weightGrams", J::Num(m.1));
    o
}

/// `quoteCartShipping(ctx, cartId, to)` as `checkoutDelivery` calls it (no email, no courier).
pub async fn quote_cart_shipping(tx: &WTx<'_>, cart: Uuid, to: &To) -> Result<CartQuote, AnyErr> {
    let code: Option<Option<String>> = tx.query(r#"select "discount_code" from "cart" where "cart"."id" = $1"#, &[&cart]).await?.first().map(|r| r.get(0));
    let rows = tx
        .query(
            r#"select "cart_line"."quantity", "cart_line"."unit_price_paise", "variant"."product_id", "cart_line"."variant_id", "variant"."weight_grams", "product"."is_gift_card", "variant"."requires_shipping" from "cart_line" inner join "variant" on "variant"."id" = "cart_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where "cart_line"."cart_id" = $1"#,
            &[&cart],
        )
        .await?;
    let lines: Vec<QLine> = rows
        .iter()
        .map(|r| QLine {
            quantity: r.get::<_, i32>(0) as f64,
            unit: r.get::<_, i32>(1) as f64,
            product: r.get(2),
            variant: r.get(3),
            weight: r.get::<_, Option<i32>>(4).map(f64::from),
            gift: r.get(5),
            ships: r.get(6),
        })
        .collect();
    let mut json = J::obj();
    let Some(code) = code.filter(|_| lines.iter().any(QLine::ships)) else {
        json.set("kind", J::Str("not_configured".into()));
        json.set("freeShippingDiscount", J::Bool(false));
        return Ok(CartQuote { json, measure: None, outcome: None });
    };
    let shopper = Shopper { email: None, phone: None, state_code: to.state_code.clone() };
    let outcome = resolve_cart_discount(tx, cart, code.as_deref(), &shopper).await?.outcome;
    let subtotal: f64 = lines.iter().map(|l| l.quantity * l.unit).sum();
    let discounted = subtotal - outcome.as_ref().map_or(0.0, |o| o.amount.min(subtotal));
    let (quote, measure) = quote_profile_lines(tx, &lines, discounted, to).await?;
    let free = outcome.as_ref().is_some_and(|o| o.free_shipping);
    let quote = match quote {
        Quote::Rates(opts) if free => Quote::Rates(
            opts.into_iter()
                .map(|mut o| {
                    let p = after_discount(outcome.as_ref(), f(&o, "pricePaise"));
                    o.set("pricePaise", J::Num(p));
                    if let Some(J::Arr(parts)) = o.get("parts").cloned() {
                        let parts = parts
                            .into_iter()
                            .map(|mut x| {
                                let p = after_discount(outcome.as_ref(), f(&x, "pricePaise"));
                                x.set("pricePaise", J::Num(p));
                                x
                            })
                            .collect();
                        o.set("parts", J::Arr(parts));
                    }
                    o
                })
                .collect(),
        ),
        q => q,
    };
    json = quote_json(&quote);
    json.set("freeShippingDiscount", J::Bool(free));
    json.set("measure", measure_json(measure));
    Ok(CartQuote { json, measure: Some(measure), outcome })
}
