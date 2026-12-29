//! Copy of apps/storefront-rs/src/actions/delivery/ (keep the two in step until the engine moves
//! into a shared crate), for the admin's Try a PIN and Routes list (procs/ship_quotes_pin.rs).
//! Changes: `parcels.rs` and the case-file tests left out (the admin prices one parcel), imports
//! through api-rs (`collate::locale_cmp`, `courier_js::js_round`), and `Route` keeps
//! `costFromCard` and serialises as TS's `Route` (`route_json`).
//! The Delivery options engine in Rust (plan part 2, checkout step 4), a copy of
//! `packages/core/src/shipping/delivery-options/` as checkout uses it:
//!
//! - `routes.rs`: `routesFromAnswers`, carrier names, Surface vs Express, selectors, insurance
//!   prices (`insuranceQuote`, Delhivery Protect in `protect.rs`).
//! - `rules.rs`: `matchRules`, `rulePool`, `poolAllows`.
//! - `dates.rs`: `computeDeliveryEstimate` (@commerce/shipping delivery-date.ts) for `datesFor`.
//! - `price.rs`: `priceRoute`, `datesFor`, `cheapestZoneRate`; `rule_price.rs`: Free / Fixed /
//!   free above, packing, the COD fee shown on its own line, `ruleCardPricer`.
//! - `pick.rs`: `optionCandidates`, `pickFor` (rule default and forced routes, strategies),
//!   `alternativesFor`; `courier_list.rs`: `courierList` and `priceFromPick`.
//! - `resolve.rs`: `resolveDeliveryOptions` with its trace, `hideExpressNotFaster`, backup.
//! - `parcels.rs`: `resolveParcelDeliveries` (split carts added up) and `shownPrices` (the
//!   quote snapshot's prices, incl. per-parcel and `|fee` keys).
//!
//! Pure like the TS engine (no database, no network, the clock passed in). Inputs are the
//! shapes the TS engine takes after its zod schemas filled the defaults; outputs serialise to
//! the same JSON (`DeliveryResolveResult`). Parity: `cargo test delivery` on the TS-made case
//! file (tools/actions_parity/gen_delivery.ts). Off: no route answers with it yet.
#![allow(dead_code)] // wired to a route in checkout/delivery.rs; the case-file test uses the rest.
pub mod courier_list;
pub mod dates;
pub mod pick;
pub mod price;
pub mod protect;
pub mod resolve;
pub mod routes;
pub mod rule_price;
pub mod rules;

use serde::{Deserialize, Serialize, Serializer};
use serde_json::Value;

fn any() -> String {
    "any".into()
}
fn yes() -> bool {
    true
}

/// `RouteSelectorSchema`.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Selector {
    pub carrier: String,
    #[serde(default = "any")]
    pub channel: String,
    #[serde(default = "any")]
    pub speed: String,
    #[serde(default)]
    pub service_id: Option<String>,
}

/// `OptionRoutesSchema`.
#[derive(Deserialize, Clone, Debug)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum OptionRoutes {
    Any,
    Allow { selectors: Vec<Selector> },
    Exclude { selectors: Vec<Selector> },
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OptionPrice {
    pub source: String,
    pub markup_paise: f64,
    pub markup_percent: f64,
    #[serde(default)]
    pub free_above_paise: Option<f64>,
    #[serde(default)]
    pub min_paise: Option<f64>,
    #[serde(default)]
    pub max_paise: Option<f64>,
    pub rounding: String,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OptionInsurance {
    pub default: String,
    #[serde(default)]
    pub only_above_paise: Option<f64>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OptionEta {
    pub source: String,
    #[serde(default)]
    pub fixed_min_days: Option<f64>,
    #[serde(default)]
    pub fixed_max_days: Option<f64>,
    pub buffer_days: f64,
    pub processing_days: f64,
    #[serde(default)]
    pub max_days: Option<f64>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OptionCod {
    pub mode: String,
    pub fee: String,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OptionCouriers {
    pub show: String,
    #[serde(default)]
    pub max: Option<f64>,
    pub round_to9: bool,
    pub hide_slower_dearer: bool,
    pub show_names: bool,
    #[serde(default)]
    pub allow: Option<Vec<String>>,
    pub extra: String,
}

/// `DeliveryOption` (parsed `DeliveryOptionInputSchema` + id + position).
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryOption {
    pub id: String,
    pub position: f64,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub speed: String,
    pub routes: OptionRoutes,
    pub strategy: String,
    #[serde(default)]
    pub prefer_direct_within_paise: Option<f64>,
    #[serde(default)]
    pub prefer_carrier: Option<String>,
    pub price: OptionPrice,
    pub insurance: OptionInsurance,
    pub eta: OptionEta,
    pub cod: OptionCod,
    pub couriers: OptionCouriers,
    pub enabled: bool,
}

/// `RulePriceSchema`.
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RulePrice {
    #[serde(default = "option_mode")]
    pub mode: String,
    #[serde(default)]
    pub fixed_paise: Option<f64>,
    #[serde(default)]
    pub free_above_paise: Option<f64>,
    #[serde(default)]
    pub courier_paise: Option<std::collections::HashMap<String, f64>>,
    #[serde(default)]
    pub packing_paise: Option<f64>,
}
fn option_mode() -> String {
    "option".into()
}
impl RulePrice {
    pub fn option() -> Self {
        RulePrice { mode: option_mode(), fixed_paise: None, free_above_paise: None, courier_paise: None, packing_paise: None }
    }
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RuleTarget {
    pub kind: String,
    pub values: Vec<String>,
    #[serde(default)]
    pub variants: Option<std::collections::HashMap<String, Vec<String>>>,
}

/// `RouteRule`.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RouteRule {
    pub id: String,
    pub position: f64,
    pub name: String,
    pub target: RuleTarget,
    /// `'all'` or option ids.
    pub option_ids: Value,
    pub routes: Vec<Selector>,
    #[serde(default)]
    pub default_route: Option<Selector>,
    #[serde(default)]
    pub force_route: bool,
    #[serde(default)]
    pub alternatives: Vec<Selector>,
    pub insurance: String,
    #[serde(default)]
    pub price: Option<RulePrice>,
    pub enabled: bool,
}

impl RouteRule {
    /// `r.optionIds === 'all' || r.optionIds.includes(optionId)`.
    pub fn for_option(&self, id: &str) -> bool {
        match &self.option_ids {
            Value::String(s) => s == "all",
            Value::Array(a) => a.iter().any(|v| v.as_str() == Some(id)),
            _ => false,
        }
    }
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CostCard {
    pub first_half_kg_paise: f64,
    #[serde(default)]
    pub extra_half_kg_paise: f64,
    #[serde(default)]
    pub cod_fee_paise: f64,
}

/// `RouteSetting`.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RouteSetting {
    pub key: String,
    #[serde(default)]
    pub insures: Option<bool>,
    #[serde(default)]
    pub insurance_percent: Option<f64>,
    #[serde(default)]
    pub insurance_min_paise: Option<f64>,
    #[serde(default)]
    pub cost_card: Option<CostCard>,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub show_name: Option<bool>,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct TypeOverride {
    pub product_type: String,
    pub category: String,
}

/// `ProtectCard` (only what pricing reads).
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProtectCard {
    #[serde(default)]
    pub rates_bps: std::collections::HashMap<String, f64>,
    #[serde(default)]
    pub type_overrides: Vec<TypeOverride>,
}

/// `DeliveryConfig`.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryConfig {
    #[serde(default)]
    pub layout: Option<String>,
    pub options: Vec<DeliveryOption>,
    pub rules: Vec<RouteRule>,
    pub route_settings: Vec<RouteSetting>,
    #[serde(default)]
    pub protect: Option<ProtectCard>,
    pub version: String,
}

/// `CartItemFacts`.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CartItem {
    pub product_id: String,
    #[serde(default)]
    pub variant_id: Option<String>,
    pub collection_ids: Vec<String>,
    pub tags: Vec<String>,
    #[serde(default)]
    pub product_type: Option<String>,
    #[serde(default)]
    pub category_id: Option<String>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Cart {
    pub value_paise: f64,
    pub weight_grams: f64,
    pub items: Vec<CartItem>,
}

/// `QuotedService`.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct QuotedService {
    pub service_id: String,
    pub service_label: String,
    #[serde(default)]
    pub carrier: Option<String>,
    #[serde(default)]
    pub price_paise: Option<f64>,
    #[serde(default)]
    pub cod_price_paise: Option<f64>,
    #[serde(default)]
    pub insurance_paise: Option<f64>,
    #[serde(default)]
    pub min_transit_days: Option<f64>,
    #[serde(default)]
    pub max_transit_days: Option<f64>,
    #[serde(default)]
    pub cod_available: Option<bool>,
}

/// `ProviderAnswer`.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProviderAnswer {
    pub provider_id: String,
    pub provider_label: String,
    pub status: String,
    pub source: String,
    #[serde(default)]
    pub ms: Option<f64>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub serviceable: Option<bool>,
    #[serde(default)]
    pub not_served: Option<String>,
    pub services: Vec<QuotedService>,
}

/// `ZoneQuote`: the kind and, for `rates`, the rate objects as they are (the backup card
/// hands one back whole).
#[derive(Deserialize, Clone, Debug)]
pub struct ZoneQuote {
    pub kind: String,
    #[serde(default)]
    pub options: Vec<Value>,
}

/// `ResolveInput['policy']`.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Policy {
    pub cutoff: String,
    pub time_zone: String,
    pub working_days: Vec<f64>,
    #[serde(default)]
    pub delivery_days: Option<Vec<f64>>,
    pub holidays: Vec<String>,
    pub default_min_transit_days: f64,
    pub default_max_transit_days: f64,
    pub cod_allowed: bool,
    #[serde(default)]
    pub couriers_off: Option<Vec<String>>,
}

/// Everything but the cart and the answers (`resolveParcelDeliveries`' `base`).
#[derive(Clone, Debug)]
pub struct Base {
    pub config: DeliveryConfig,
    pub zone: ZoneQuote,
    pub policy: Policy,
    /// `now` in ms since the epoch.
    pub now_ms: i64,
    pub insure: Option<bool>,
    pub decline_insurance: Option<bool>,
}

/// `ResolveInput`.
pub struct Input<'a> {
    pub base: &'a Base,
    pub cart: &'a Cart,
    pub order_value_paise: Option<f64>,
    pub answers: &'a [ProviderAnswer],
}

impl Input<'_> {
    pub fn order_value(&self) -> f64 {
        self.order_value_paise.unwrap_or(self.cart.value_paise)
    }
}

/// A field JS leaves out (`undefined`), sets to null, or to a number.
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub enum Tri {
    #[default]
    Absent,
    Null,
    Val(f64),
}
impl Tri {
    pub fn is_absent(&self) -> bool {
        matches!(self, Tri::Absent)
    }
    /// `x ?? null` as a number or None.
    pub fn get(&self) -> Option<f64> {
        match self {
            Tri::Val(v) => Some(*v),
            _ => None,
        }
    }
    pub fn of(v: Option<f64>) -> Tri {
        v.map_or(Tri::Null, Tri::Val)
    }
}
impl Serialize for Tri {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Tri::Val(v) => s.serialize_f64(*v),
            _ => s.serialize_none(),
        }
    }
}

/// `RouteSummary`.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RouteSummary {
    pub key: String,
    pub provider_id: String,
    pub provider_label: String,
    pub channel: String,
    pub carrier_key: String,
    pub carrier: String,
    pub show_carrier: bool,
    pub service_id: String,
    pub service_label: String,
    pub speed: String,
    pub source: String,
}

/// `PricedRoute`.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PricedRoute {
    pub route: RouteSummary,
    pub price_paise: f64,
    pub list_price_paise: f64,
    pub courier_cost_paise: f64,
    pub markup_paise: f64,
    pub insurance_paise: Option<f64>,
    #[serde(skip_serializing_if = "Tri::is_absent")]
    pub zone_rate_paise: Tri,
    pub insured: bool,
    pub earliest: Option<String>,
    pub latest: Option<String>,
    pub eta_estimated: bool,
    #[serde(skip_serializing_if = "Tri::is_absent")]
    pub cod_price_paise: Tri,
    #[serde(skip_serializing_if = "Tri::is_absent")]
    pub cod_fee_paise: Tri,
}

/// `WhyPicked`.
#[derive(Clone, Debug, PartialEq)]
pub enum Why {
    Cheapest,
    Fastest,
    PreferDirect(f64),
    RuleDefault { rule_id: String, rule_name: String, forced: bool },
    Backup,
}
impl Why {
    pub fn is_rule(&self) -> bool {
        matches!(self, Why::RuleDefault { .. })
    }
    pub fn strategy(s: &str) -> Why {
        if s == "fastest" {
            Why::Fastest
        } else {
            Why::Cheapest
        }
    }
}
impl Serialize for Why {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut m = s.serialize_map(None)?;
        match self {
            Why::Cheapest => m.serialize_entry("kind", "cheapest")?,
            Why::Fastest => m.serialize_entry("kind", "fastest")?,
            Why::Backup => m.serialize_entry("kind", "backup")?,
            Why::PreferDirect(w) => {
                m.serialize_entry("kind", "prefer_direct")?;
                m.serialize_entry("withinPaise", w)?;
            }
            Why::RuleDefault { rule_id, rule_name, forced } => {
                m.serialize_entry("kind", "rule_default")?;
                m.serialize_entry("ruleId", rule_id)?;
                m.serialize_entry("ruleName", rule_name)?;
                if *forced {
                    m.serialize_entry("forced", &true)?;
                }
            }
        }
        m.end()
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OptionInsuranceOut {
    pub offered: bool,
    pub required: bool,
    pub on: bool,
    pub price_paise: Option<f64>,
    pub extra_paise: Option<f64>,
}

/// `ResolvedOption`.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedOption {
    pub option_id: String,
    pub name: String,
    pub description: Option<String>,
    pub title: String,
    pub speed: String,
    pub source: String,
    pub pick: Option<PricedRoute>,
    pub picked_by: String,
    pub why: Why,
    pub choices: Vec<PricedRoute>,
    pub layout: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full_prices: Option<bool>,
    pub price_paise: f64,
    pub list_price_paise: f64,
    pub earliest: Option<String>,
    pub latest: Option<String>,
    pub eta_estimated: bool,
    pub cod_allowed: bool,
    pub cod: Option<PricedRoute>,
    pub insurance: OptionInsuranceOut,
    pub backup_rate: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parcel_options: Option<Vec<ResolvedOption>>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TraceRoute {
    pub key: String,
    pub carrier: String,
    pub provider_label: String,
    pub channel: String,
    pub service_label: String,
    pub speed: String,
    pub cost_paise: Option<f64>,
    pub insurance_paise: Option<f64>,
    pub latest: Option<String>,
    pub eta_estimated: bool,
    pub cod_available: Option<bool>,
    pub insures: bool,
    pub source: String,
    pub ms: Option<f64>,
    pub dropped: Option<&'static str>,
}

#[derive(Serialize, Clone, Debug)]
pub struct RuleRef {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OptionTrace {
    pub option_id: String,
    pub name: String,
    pub rules_applied: Vec<RuleRef>,
    pub rules_overruled: Vec<RuleRef>,
    pub routes: Vec<TraceRoute>,
    pub winner: Option<String>,
    pub why: Option<Why>,
    pub hidden: Option<&'static str>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTrace {
    pub provider_id: String,
    pub provider_label: String,
    pub status: String,
    pub source: String,
    pub ms: Option<f64>,
    pub error: Option<String>,
    pub serviceable: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub not_served: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Trace {
    pub options: Vec<OptionTrace>,
    pub providers: Vec<ProviderTrace>,
}

/// `DeliveryResolveResult`.
#[derive(Serialize, Clone, Debug)]
pub struct ResolveResult {
    pub status: &'static str,
    pub options: Vec<ResolvedOption>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parcels: Option<Vec<ResolveResult>>,
    pub trace: Trace,
}

/// A number as JSON the way JS writes it: whole numbers without a fraction.
pub fn js_json(v: &impl Serialize) -> Value {
    fn fix(v: Value) -> Value {
        match v {
            Value::Number(n) => match n.as_f64() {
                Some(f) if f.fract() == 0.0 && f.abs() < 9.0e15 => Value::from(f as i64),
                _ => Value::Number(n),
            },
            Value::Array(a) => Value::Array(a.into_iter().map(fix).collect()),
            Value::Object(o) => Value::Object(o.into_iter().map(|(k, v)| (k, fix(v))).collect()),
            v => v,
        }
    }
    fix(serde_json::to_value(v).unwrap_or(Value::Null))
}

