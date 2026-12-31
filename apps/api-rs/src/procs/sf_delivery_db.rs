//! Copy of apps/storefront-rs/src/actions/checkout/delivery_db.rs (keep the two in step until
//! the engine moves into a shared crate). Changes: `WTx` here is sf_shim's transaction with the
//! store id beside it, and imports through api-rs.
#![allow(dead_code)]
//! The database side of checkout's delivery quote, step 1 (docs/actions-plan.md): what
//! `checkoutDelivery` (storefront lib/delivery-options.ts) reads before it asks a courier.
//!
//! - `active_delivery_config` / `load_delivery_config`: core delivery-options/service.ts, the
//!   option, rule and route-setting rows read through their zod schemas (config.ts), the
//!   Delhivery Protect card and layout from `store.apps`, and `version`, the first 16 hex of
//!   sha256(JSON.stringify(config)), byte for byte (key order kept, see `zodish`).
//! - `shipping_settings` (`parseShippingSettings`, settings.ts) and `shipping_policy`
//!   (`toShippingPolicy`).
//! - `cart_line_keys`, `cart_parcel_for` (`cartParcelFor` + parcel.ts `cartParcel`),
//!   `cart_item_facts` / `product_facts`.
//!
//! Unordered TS queries (`inArray` with no ORDER BY) are sent as the same SQL shape, so
//! Postgres returns rows in the same order.
use crate::procs::sf_shim::AnyErr;
use crate::procs::zodish::{J, Z};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio_postgres::types::ToSql;
use uuid::Uuid;

pub const DELIVERY_OPTIONS_APP_ID: &str = "delivery-options";

fn s(v: &str) -> J {
    J::Str(v.into())
}
fn n(v: f64) -> J {
    J::Num(v)
}
fn arr0() -> J {
    J::Arr(vec![])
}
fn obj0() -> J {
    J::obj()
}
const MAXN: usize = usize::MAX;

/// storefront-rs `WTx`: the transaction and the store it is scoped to.
pub struct WTx<'a> {
    pub w: crate::procs::sf_shim::WTx<'a>,
    pub store: Uuid,
}

impl<'a> WTx<'a> {
    pub fn of(ctx: &crate::Ctx<'a>) -> WTx<'a> {
        WTx { w: crate::procs::sf_shim::WTx::of(ctx), store: ctx.scope.member.store_id }
    }
    pub async fn query(&self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<Vec<tokio_postgres::Row>, AnyErr> {
        self.w.query(sql, p).await
    }
}

// ---------- schemas (config.ts) ----------

const SPEEDS: &[&str] = &["standard", "express"];
const PAISE: f64 = 10_000_000.0;

fn paise() -> Z {
    Z::int(0.0, PAISE)
}
fn percent() -> Z {
    Z::num(0.0, 100.0)
}
fn days() -> Z {
    Z::int(0.0, 60.0)
}

/// `RouteSelectorSchema`.
fn selector() -> Z {
    Z::obj(vec![
        ("carrier", Z::trimmed(1, 40)),
        ("channel", Z::trimmed(1, 40).def(|| s("any"))),
        ("speed", Z::Enum(&["any", "standard", "express"]).def(|| s("any"))),
        ("serviceId", Z::trimmed(0, 64).nullish()),
    ])
}

fn price_default() -> J {
    let mut o = J::obj();
    o.set("source", s("route"));
    o.set("markupPaise", n(0.0));
    o.set("markupPercent", n(0.0));
    o.set("rounding", s("ten"));
    o
}
fn insurance_default() -> J {
    let mut o = J::obj();
    o.set("default", s("off"));
    o
}
fn eta_default() -> J {
    let mut o = J::obj();
    o.set("source", s("route"));
    o.set("bufferDays", n(0.0));
    o.set("processingDays", n(0.0));
    o
}
fn cod_default() -> J {
    let mut o = J::obj();
    o.set("mode", s("allowed"));
    o.set("fee", s("included"));
    o
}
fn couriers_default() -> J {
    let mut o = J::obj();
    o.set("show", s("one"));
    o.set("max", J::Null);
    o.set("roundTo9", J::Bool(true));
    o.set("hideSlowerDearer", J::Bool(true));
    o.set("showNames", J::Bool(true));
    o.set("known", arr0());
    o.set("extra", s("difference"));
    o
}

/// `DeliveryOptionInputSchema`.
fn option_schema() -> Z {
    Z::obj(vec![
        ("name", Z::trimmed(1, 60)),
        ("description", Z::trimmed(0, 160).nullish()),
        ("speed", Z::Enum(SPEEDS).def(|| s("standard"))),
        (
            "routes",
            Z::DUnion(
                "mode",
                vec![
                    ("any", Z::obj(vec![("mode", Z::Literal("any"))])),
                    ("allow", Z::obj(vec![("mode", Z::Literal("allow")), ("selectors", Z::arr(selector(), 1, 20))])),
                    ("exclude", Z::obj(vec![("mode", Z::Literal("exclude")), ("selectors", Z::arr(selector(), 1, 20))])),
                ],
            )
            .def(|| {
                let mut o = J::obj();
                o.set("mode", s("any"));
                o
            }),
        ),
        ("strategy", Z::Enum(&["cheapest", "fastest"]).def(|| s("cheapest"))),
        ("preferDirectWithinPaise", paise().nullish()),
        ("preferCarrier", Z::trimmed(1, 40).nullish()),
        (
            "price",
            Z::obj(vec![
                ("source", Z::Enum(&["route", "zone", "free"]).def(|| s("route"))),
                ("markupPaise", paise().def(|| n(0.0))),
                ("markupPercent", percent().def(|| n(0.0))),
                ("freeAbovePaise", paise().nullish()),
                ("minPaise", paise().nullish()),
                ("maxPaise", paise().nullish()),
                ("rounding", Z::Enum(&["nine", "fifty", "ten", "off"]).def(|| s("ten"))),
            ])
            .def(price_default),
        ),
        (
            "insurance",
            Z::obj(vec![("default", Z::Enum(&["on", "off"]).def(|| s("off"))), ("onlyAbovePaise", paise().nullish())]).def(insurance_default),
        ),
        (
            "eta",
            Z::obj(vec![
                ("source", Z::Enum(&["route", "fixed"]).def(|| s("route"))),
                ("fixedMinDays", days().nullish()),
                ("fixedMaxDays", days().nullish()),
                ("bufferDays", days().def(|| n(0.0))),
                ("processingDays", days().def(|| n(0.0))),
                ("maxDays", days().nullish()),
            ])
            .def(eta_default),
        ),
        (
            "cod",
            Z::obj(vec![
                ("mode", Z::Enum(&["prepaid_only", "allowed"]).def(|| s("allowed"))),
                ("fee", Z::Enum(&["included", "separate"]).def(|| s("included"))),
            ])
            .def(cod_default),
        ),
        (
            "couriers",
            Z::obj(vec![
                ("show", Z::Enum(&["one", "list"]).def(|| s("one"))),
                ("max", Z::int(1.0, 20.0).nullable().def(|| J::Null)),
                ("roundTo9", Z::Bool.def(|| J::Bool(true))),
                ("hideSlowerDearer", Z::Bool.def(|| J::Bool(true))),
                ("showNames", Z::Bool.def(|| J::Bool(true))),
                ("allow", Z::arr(Z::trimmed(1, 80), 0, 100).nullish()),
                ("known", Z::arr(Z::trimmed(1, 80), 0, 200).def(arr0)),
                ("extra", Z::Enum(&["difference", "full", "none", "own"]).def(|| s("difference"))),
            ])
            .def(couriers_default),
        ),
        ("enabled", Z::Bool.def(|| J::Bool(true))),
    ])
}

/// `DeliveryOptionInputSchema.extend({ id, position })`: the Options page's unsaved option
/// (api-rs copy: Try a PIN's `draft`).
pub fn draft_option_schema() -> Z {
    match option_schema() {
        Z::Obj(mut shape, refine) => {
            shape.push(("id", Z::str(1, 64)));
            shape.push(("position", Z::int(0.0, 1000.0)));
            Z::Obj(shape, refine)
        }
        other => other,
    }
}

/// `RouteRuleInputSchema` with its two refines.
fn rule_schema() -> Z {
    Z::Obj(
        vec![
            ("name", Z::trimmed(1, 80)),
            (
                "target",
                Z::obj(vec![
                    ("kind", Z::Enum(&["products", "collections", "tags", "types", "all"])),
                    ("values", Z::arr(Z::trimmed(1, 120), 0, 500)),
                    ("variants", Z::Rec(Box::new(Z::trimmed(1, 120)), Box::new(Z::arr(Z::trimmed(1, 120), 1, 500))).opt()),
                ]),
            ),
            ("optionIds", Z::Union(vec![Z::Literal("all"), Z::arr(Z::str(1, MAXN), 1, 20)]).def(|| s("all"))),
            ("routes", Z::arr(selector(), 1, 20)),
            ("defaultRoute", selector().nullish()),
            ("forceRoute", Z::Bool.def(|| J::Bool(false))),
            ("alternatives", Z::arr(selector(), 0, 10).def(arr0)),
            ("insurance", Z::Enum(&["follow_option", "required"]).def(|| s("follow_option"))),
            (
                "price",
                Z::obj(vec![
                    ("mode", Z::Enum(&["option", "free", "fixed"]).def(|| s("option"))),
                    ("fixedPaise", paise().nullish()),
                    ("freeAbovePaise", paise().nullish()),
                    ("courierPaise", Z::Rec(Box::new(Z::trimmed(1, 40)), Box::new(paise())).opt()),
                    ("packingPaise", paise().nullish()),
                ])
                .def(|| {
                    let mut o = J::obj();
                    o.set("mode", s("option"));
                    o
                }),
            ),
            ("enabled", Z::Bool.def(|| J::Bool(true))),
        ],
        Some(|r: &J| {
            let target = r.get("target");
            let kind = target.and_then(|t| t.get("kind")).and_then(J::as_str);
            let values = matches!(target.and_then(|t| t.get("values")), Some(J::Arr(a)) if !a.is_empty());
            let price = r.get("price");
            let fixed_ok = price.and_then(|p| p.get("mode")).and_then(J::as_str) != Some("fixed")
                || !matches!(price.and_then(|p| p.get("fixedPaise")), None | Some(J::Null));
            (kind == Some("all") || values) && fixed_ok
        }),
    )
}

/// `CostCardSchema`.
fn cost_card_schema() -> Z {
    Z::obj(vec![
        ("firstHalfKgPaise", paise()),
        ("extraHalfKgPaise", paise().def(|| n(0.0))),
        ("codFeePaise", paise().def(|| n(0.0))),
    ])
}

const PROTECT_CATEGORIES: &[&str] = &[
    "apparel",
    "bags",
    "footwear",
    "baby",
    "health",
    "beauty",
    "books",
    "grocery",
    "stationery",
    "tools",
    "pets",
    "home_kitchen",
    "electronics",
    "automotive",
    "watches_jewellery",
    "computers",
    "batteries",
    "mobiles",
    "cameras",
    "industrial",
    "musical",
    "sports",
    "toys",
    "undetermined",
    "multi",
];
const INSURED_COURIERS: &[&str] = &["delhivery", "shiprocket", "rapidshyp", "shipway"];

/// `ProtectCardSchema`.
fn protect_schema() -> Z {
    let cover = || Z::int(0.0, 1_000_000_000.0).opt();
    Z::obj(vec![
        ("ratesBps", Z::PRec(PROTECT_CATEGORIES, Box::new(Z::int(0.0, 1000.0))).def(obj0)),
        (
            "typeOverrides",
            Z::arr(Z::obj(vec![("productType", Z::trimmed(1, 120)), ("category", Z::Enum(PROTECT_CATEGORIES))]), 0, 100).def(arr0),
        ),
        (
            "couriers",
            Z::PRec(
                INSURED_COURIERS,
                Box::new(Z::obj(vec![
                    ("coverCapPaise", cover()),
                    ("uninsuredLimitPaise", cover()),
                    ("coversFragile", Z::Bool.opt()),
                    ("excludesUsed", Z::Bool.opt()),
                    ("deductibleBps", Z::int(0.0, 10_000.0).opt()),
                ])),
            )
            .def(obj0),
        ),
    ])
}

fn default_protect() -> J {
    let mut o = J::obj();
    o.set("ratesBps", obj0());
    o.set("typeOverrides", arr0());
    o.set("couriers", obj0());
    o
}

// ---------- store.apps ----------

/// `parseAppsSettings` (a malformed blob: nothing installed, no settings).
pub fn apps_settings(apps: &Value) -> (Vec<String>, Option<J>) {
    let z = Z::obj(vec![("installed", Z::arr(Z::str(1, MAXN), 0, MAXN).def(arr0)), ("settings", Z::Rec(Box::new(Z::str(0, MAXN)), Box::new(Z::Unknown)).opt())]);
    let input = J::from_value(apps);
    let Ok(Some(out)) = z.parse(Some(&input)) else { return (vec![], None) };
    let installed = match out.get("installed") {
        Some(J::Arr(a)) => a.iter().filter_map(|v| v.as_str().map(String::from)).collect(),
        _ => vec![],
    };
    (installed, out.get("settings").cloned())
}

/// `appSettingsOf(apps, id)`.
pub fn app_settings_of(settings: &Option<J>, id: &str) -> Option<J> {
    settings.as_ref().and_then(|s| s.get(id)).cloned()
}

/// `parseProtectCard` of the app's own `protect` (missing or invalid: the defaults).
fn protect_card(own: &Option<J>) -> J {
    let raw = match own {
        Some(o @ J::Obj(_)) => o.get("protect").cloned(),
        _ => None,
    };
    // `raw ?? {}`: undefined and null both read as {}.
    let raw = match raw {
        None | Some(J::Null) => J::obj(),
        Some(v) => v,
    };
    protect_schema().parse(Some(&raw)).ok().flatten().unwrap_or_else(default_protect)
}

/// The app's own entry as TS reads `own && typeof own === 'object'` (an array counts too).
fn own_field<'a>(own: &'a Option<J>, k: &str) -> Option<&'a J> {
    match own {
        Some(o @ J::Obj(_)) => o.get(k),
        _ => None,
    }
}

// ---------- the config ----------

/// `{...(row.config as object), name: row.name}`: the stored object's keys, then `name`.
fn spread_with_name(config: &Value, name: &str) -> J {
    let mut o = match J::from_value(config) {
        J::Obj(e) => J::Obj(e),
        _ => J::obj(),
    };
    o.set("name", s(name));
    o
}

/// Whether a `delivery_option` row counts as an enabled option in `loadDeliveryConfig`: it
/// parses (`DeliveryOptionSchema`; a row Zod refuses is dropped) and `enabled` is true. For the
/// product page's free-shipping hint (`activeDeliveryConfig`), read without a write transaction.
pub fn option_row_enabled(config: &Value, name: &str) -> bool {
    matches!(option_schema().parse(Some(&spread_with_name(config, name))), Ok(Some(p)) if p.get("enabled") == Some(&J::Bool(true)))
}

fn with_id_position(mut parsed: J, id: Uuid, position: i32) -> J {
    parsed.set("id", s(&id.to_string()));
    parsed.set("position", n(position as f64));
    parsed
}

/// `loadDeliveryConfig`: the config as JSON (`version` last), byte-equal to TS.
pub async fn load_delivery_config(tx: &WTx<'_>) -> Result<J, AnyErr> {
    let options = tx.query("select id, name, config, position from delivery_option order by position asc, id asc", &[]).await?;
    let rules = tx.query("select id, name, config, position from delivery_route_rule order by position asc, id asc", &[]).await?;
    let settings = tx
        .query(
            "select key, insures, insurance_bps, insurance_min_paise, cost_card, enabled, show_name from delivery_route_setting order by key asc",
            &[],
        )
        .await?;
    let apps: Option<Value> = tx.query("select apps from store where store.id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    let (_, app_settings) = apps_settings(&apps.unwrap_or(Value::Null));
    let own = app_settings_of(&app_settings, DELIVERY_OPTIONS_APP_ID);

    let oz = option_schema();
    let rz = rule_schema();
    let parse_rows = |rows: &[tokio_postgres::Row], z: &Z| -> J {
        J::Arr(
            rows.iter()
                .filter_map(|r| {
                    let input = spread_with_name(&r.get::<_, Value>("config"), &r.get::<_, String>("name"));
                    z.parse(Some(&input)).ok().flatten().map(|p| with_id_position(p, r.get("id"), r.get("position")))
                })
                .collect(),
        )
    };
    let options = parse_rows(&options, &oz);
    let rules = parse_rows(&rules, &rz);
    let cz = cost_card_schema();
    let route_settings = J::Arr(
        settings
            .iter()
            .map(|r| {
                let mut o = J::obj();
                o.set("key", s(&r.get::<_, String>(0)));
                o.set("insures", r.get::<_, Option<bool>>(1).map_or(J::Null, J::Bool));
                o.set("insurancePercent", r.get::<_, Option<i32>>(2).map_or(J::Null, |b| n(b as f64 / 100.0)));
                o.set("insuranceMinPaise", r.get::<_, Option<i32>>(3).map_or(J::Null, |p| n(p as f64)));
                let card = r.get::<_, Option<Value>>(4).map(|v| J::from_value(&v)).unwrap_or(J::Null);
                o.set("costCard", cz.parse(Some(&card)).ok().flatten().unwrap_or(J::Null));
                o.set("enabled", J::Bool(r.get(5)));
                o.set("showName", r.get::<_, Option<bool>>(6).map_or(J::Null, J::Bool));
                o
            })
            .collect(),
    );
    let mut config = J::obj();
    config.set("options", options);
    config.set("rules", rules);
    config.set("routeSettings", route_settings);
    config.set("protect", protect_card(&own));
    if own_field(&own, "layout").and_then(J::as_str) == Some("list") {
        config.set("layout", s("list"));
    }
    let hash = Sha256::digest(config.stringify().as_bytes());
    let version: String = hash.iter().take(8).map(|b| format!("{b:02x}")).collect();
    config.set("version", J::Str(version));
    Ok(config)
}

/// `activeDeliveryConfig`: installed and at least one enabled option, else None (zone rates).
pub async fn active_delivery_config(tx: &WTx<'_>) -> Result<Option<J>, AnyErr> {
    let apps: Option<Value> = tx.query("select apps from store where store.id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    let (installed, _) = apps_settings(&apps.unwrap_or(Value::Null));
    if !installed.iter().any(|i| i == DELIVERY_OPTIONS_APP_ID) {
        return Ok(None);
    }
    let config = load_delivery_config(tx).await?;
    let any_enabled = matches!(config.get("options"), Some(J::Arr(a)) if a.iter().any(|o| o.get("enabled") == Some(&J::Bool(true))));
    Ok(any_enabled.then_some(config))
}

// ---------- shipping settings (settings.ts) ----------

fn policy_default() -> J {
    policy_schema().parse(Some(&J::obj())).ok().flatten().unwrap_or_else(J::obj)
}

fn cutoff_ok(v: &str) -> bool {
    let Some((h, m)) = v.split_once(':') else { return false };
    (1..=2).contains(&h.len()) && m.len() == 2 && h.bytes().chain(m.bytes()).all(|b| b.is_ascii_digit())
}

fn policy_schema() -> Z {
    let weekdays = |min: usize| Z::arr(Z::int(1.0, 7.0), min, MAXN);
    let wstr = || Z::str(0, MAXN).def(|| s(""));
    Z::obj(vec![
        ("originPincode", Z::Str { trim: false, upper: false, min: 0, max: MAXN, test: Some(|v| crate::procs::courier_js::valid_pincode(Some(v))) }.def(|| s("110001"))),
        ("cutoff", Z::Str { trim: false, upper: false, min: 0, max: MAXN, test: Some(cutoff_ok) }.def(|| s("14:00"))),
        ("timeZone", Z::str(0, MAXN).def(|| s("Asia/Kolkata"))),
        ("workingDays", weekdays(1).def(|| J::Arr((1..=6).map(|d| n(d as f64)).collect()))),
        ("deliveryDays", weekdays(0).def(|| J::Arr((1..=7).map(|d| n(d as f64)).collect()))),
        ("holidays", Z::arr(Z::str(0, MAXN), 0, MAXN).def(arr0)),
        ("defaultMinTransitDays", Z::int(1.0, 30.0).def(|| n(3.0))),
        ("defaultMaxTransitDays", Z::int(1.0, 30.0).def(|| n(6.0))),
        ("codAllowed", Z::Bool.def(|| J::Bool(true))),
        ("insuranceThresholdPaise", Z::int(0.0, f64::MAX).def(|| n(0.0))),
        ("insureByDefault", Z::Bool.def(|| J::Bool(true))),
        ("sendToPanelOnFailure", Z::Bool.def(|| J::Bool(false))),
        ("lowWalletBalancePaise", Z::int(0.0, f64::MAX).def(|| n(50000.0))),
        (
            "warehouse",
            Z::obj(vec![("name", wstr()), ("line1", wstr()), ("line2", wstr()), ("city", wstr()), ("state", wstr()), ("phone", wstr())]).def(|| {
                let mut o = J::obj();
                for k in ["name", "line1", "line2", "city", "state", "phone"] {
                    o.set(k, s(""));
                }
                o
            }),
        ),
    ])
}

fn state_code_ok(v: &str) -> bool {
    v.len() == 2 && v.bytes().all(|b| b.is_ascii_uppercase())
}

fn shipping_schema() -> Z {
    let id = || Z::str(1, MAXN);
    Z::obj(vec![
        ("enabled", Z::arr(id(), 0, MAXN).def(arr0)),
        ("inactive", Z::arr(id(), 0, MAXN).opt()),
        ("providers", Z::Rec(Box::new(Z::str(0, MAXN)), Box::new(Z::Rec(Box::new(Z::str(0, MAXN)), Box::new(Z::str(0, MAXN))))).def(obj0)),
        ("policy", policy_schema().def(policy_default)),
        (
            "courierRule",
            Z::DUnion(
                "mode",
                vec![
                    ("cheapest", Z::obj(vec![("mode", Z::Literal("cheapest"))])),
                    ("fastest", Z::obj(vec![("mode", Z::Literal("fastest"))])),
                    ("preferred", Z::obj(vec![("mode", Z::Literal("preferred")), ("providerId", id())])),
                    (
                        "per_zone",
                        Z::obj(vec![
                            ("mode", Z::Literal("per_zone")),
                            (
                                "zones",
                                Z::arr(
                                    Z::obj(vec![
                                        ("stateCodes", Z::arr(Z::Str { trim: true, upper: true, min: 0, max: MAXN, test: Some(state_code_ok) }, 1, MAXN)),
                                        ("providerId", id()),
                                    ]),
                                    0,
                                    40,
                                )
                                .def(arr0),
                            ),
                            ("fallback", Z::Enum(&["cheapest", "fastest"]).def(|| s("cheapest"))),
                        ]),
                    ),
                ],
            )
            .def(|| {
                let mut o = J::obj();
                o.set("mode", s("cheapest"));
                o
            }),
        ),
        (
            "boxPresets",
            Z::arr(
                Z::obj(vec![
                    ("id", id()),
                    ("name", Z::str(1, 60)),
                    ("kind", Z::Enum(&["box", "envelope", "soft_package"]).def(|| s("box"))),
                    ("lengthCm", Z::num(1.0, 200.0)),
                    ("widthCm", Z::num(1.0, 200.0)),
                    ("heightCm", Z::num(1.0, 200.0)),
                    ("weightGrams", Z::int(1.0, 50000.0)),
                    ("isDefault", Z::Bool.def(|| J::Bool(false))),
                    ("costPaise", Z::int(0.0, 1_000_000.0).nullable().def(|| J::Null)),
                ]),
                0,
                MAXN,
            )
            .def(arr0),
        ),
        (
            "routing",
            Z::obj(vec![("maxParcels", Z::int(1.0, 5.0).def(|| n(2.0)))]).def(|| {
                let mut o = J::obj();
                o.set("maxParcels", n(2.0));
                o
            }),
        ),
    ])
}

/// `parseShippingSettings` (any failure: every default).
pub fn parse_shipping_settings(raw: Option<&Value>) -> J {
    let z = shipping_schema();
    let input = raw.map(J::from_value);
    match input.as_ref() {
        Some(i) => z.parse(Some(i)).ok().flatten(),
        None => None,
    }
    .unwrap_or_else(|| z.parse(Some(&J::obj())).ok().flatten().unwrap_or_else(J::obj))
}

/// `loadShippingSettings`.
pub async fn load_shipping_settings(tx: &WTx<'_>) -> Result<J, AnyErr> {
    let raw: Option<Value> = tx.query("select shipping from store where store.id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    Ok(parse_shipping_settings(raw.as_ref()))
}

fn strs(v: Option<&J>) -> Vec<String> {
    match v {
        Some(J::Arr(a)) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
        _ => vec![],
    }
}

/// `activeCourierIds`: enabled and not switched off, in preference order.
pub fn active_courier_ids(settings: &J) -> Vec<String> {
    let inactive = strs(settings.get("inactive"));
    strs(settings.get("enabled")).into_iter().filter(|id| !inactive.contains(id)).collect()
}

/// `toShippingPolicy`.
pub fn shipping_policy(settings: &J) -> J {
    let p = settings.get("policy").cloned().unwrap_or_else(J::obj);
    let mut o = J::obj();
    for k in ["originPincode", "cutoff", "timeZone", "workingDays", "deliveryDays", "holidays", "defaultMinTransitDays", "defaultMaxTransitDays", "codAllowed"] {
        if let Some(v) = p.get(k) {
            o.set(k, v.clone());
        }
    }
    let active = active_courier_ids(settings);
    let off: Vec<J> = strs(settings.get("enabled")).into_iter().filter(|id| !active.contains(id)).map(J::Str).collect();
    if !off.is_empty() {
        o.set("couriersOff", J::Arr(off));
    }
    o
}

// ---------- cart lines, parcel, rule facts ----------

/// `($1, $2, ...)` and the parameters, as drizzle's `inArray` sends them.
fn in_list(start: usize, count: usize) -> String {
    let p: Vec<String> = (start..start + count).map(|i| format!("${i}")).collect();
    format!("({})", p.join(", "))
}

fn unique<T: PartialEq + Clone>(v: impl IntoIterator<Item = T>) -> Vec<T> {
    let mut out: Vec<T> = vec![];
    for x in v {
        if !out.contains(&x) {
            out.push(x);
        }
    }
    out
}

/// `cartLineKeys`: (variant, quantity), in the order Postgres gives them (no ORDER BY in TS).
pub async fn cart_line_keys(tx: &WTx<'_>, cart: Uuid) -> Result<Vec<(Uuid, i64)>, AnyErr> {
    let rows = tx.query(r#"select "variant_id", "quantity" from "cart_line" where "cart_line"."cart_id" = $1"#, &[&cart]).await?;
    Ok(rows.iter().map(|r| (r.get::<_, Uuid>(0), r.get::<_, i32>(1) as i64)).collect())
}

/// `cartKeyOf`.
pub fn cart_key_of(lines: &[(Uuid, i64)], value: f64) -> String {
    let mut parts: Vec<String> = lines.iter().map(|(v, q)| format!("{v}x{q}")).collect();
    parts.sort();
    parts.push(crate::procs::courier_js::js_num_str(value).unwrap_or_default());
    parts.join(",")
}

#[derive(Clone, Debug)]
pub struct Dims {
    pub l: f64,
    pub w: f64,
    pub h: f64,
}

impl Dims {
    fn volume(&self) -> f64 {
        self.l * self.w * self.h
    }
    pub fn to_j(&self) -> J {
        let mut o = J::obj();
        o.set("lengthCm", n(self.l));
        o.set("widthCm", n(self.w));
        o.set("heightCm", n(self.h));
        o
    }
}

/// `CartParcel`.
#[derive(Clone, Debug)]
pub struct Parcel {
    pub actual: f64,
    pub billed: f64,
    pub dims: Option<Dims>,
}

impl Parcel {
    pub fn to_j(&self) -> J {
        let mut o = J::obj();
        o.set("actualGrams", n(self.actual));
        o.set("billedGrams", n(self.billed));
        o.set("dimensionsCm", self.dims.as_ref().map_or(J::Null, Dims::to_j));
        o
    }
}

struct Box_ {
    id: String,
    is_default: bool,
    dims: Dims,
    weight: f64,
}

fn boxes_of(settings: &J) -> Vec<Box_> {
    match settings.get("boxPresets") {
        Some(J::Arr(a)) => a
            .iter()
            .map(|b| Box_ {
                id: b.get("id").and_then(J::as_str).unwrap_or_default().to_string(),
                is_default: b.get("isDefault") == Some(&J::Bool(true)),
                dims: Dims {
                    l: b.get("lengthCm").and_then(J::as_f64).unwrap_or(0.0),
                    w: b.get("widthCm").and_then(J::as_f64).unwrap_or(0.0),
                    h: b.get("heightCm").and_then(J::as_f64).unwrap_or(0.0),
                },
                weight: b.get("weightGrams").and_then(J::as_f64).unwrap_or(0.0),
            })
            .collect(),
        _ => vec![],
    }
}

/// One shipped line as `cartParcel` reads it.
pub struct ParcelLine {
    pub quantity: f64,
    pub weight: Option<f64>,
    pub box_id: Option<String>,
    pub l: Option<f64>,
    pub w: Option<f64>,
    pub h: Option<f64>,
}

/// The first of the biggest (`biggest`: strictly more room replaces).
fn biggest<'a>(boxes: impl Iterator<Item = &'a Dims>) -> Option<&'a Dims> {
    boxes.fold(None, |big: Option<&Dims>, b| if big.is_none_or(|g| b.volume() > g.volume()) { Some(b) } else { big })
}

/// parcel.ts `cartParcel`.
pub fn cart_parcel(lines: &[ParcelLine], settings: &J) -> Parcel {
    let boxes = boxes_of(settings);
    let packed: Vec<&ParcelLine> = lines.iter().filter(|l| l.quantity > 0.0).collect();
    // parcelBoxPreset
    let ids: Vec<Option<&str>> = packed.iter().map(|l| l.box_id.as_deref()).collect();
    let named: Vec<&Box_> = boxes.iter().filter(|b| ids.contains(&Some(b.id.as_str()))).collect();
    let big_named = named.iter().fold(None, |big: Option<&Box_>, b| if big.is_none_or(|g| b.dims.volume() > g.dims.volume()) { Some(*b) } else { big });
    let bx = big_named.or_else(|| boxes.iter().find(|b| b.is_default)).or_else(|| boxes.first());
    // resolveParcelPackage
    let own: Vec<Dims> = packed
        .iter()
        .filter_map(|l| match (l.l, l.w, l.h) {
            (Some(a), Some(b), Some(c)) if a > 0.0 && b > 0.0 && c > 0.0 => Some(Dims { l: a, w: b, h: c }),
            _ => l.box_id.as_deref().filter(|id| !id.is_empty()).and_then(|id| boxes.iter().find(|b| b.id == id)).map(|b| b.dims.clone()),
        })
        .collect();
    let dims = if packed.is_empty() { None } else { biggest(own.iter()).cloned() }.or_else(|| bx.map(|b| b.dims.clone()));
    // resolveParcelWeightGrams
    let packing = crate::procs::courier_js::js_round(bx.map_or(0.0, |b| b.weight)).max(0.0);
    let mut actual = 500.0 + packing;
    if !packed.is_empty() && packed.iter().all(|l| l.weight.is_some() && l.quantity > 0.0) {
        let grams: f64 = packed.iter().map(|l| l.quantity * l.weight.unwrap_or(0.0)).sum();
        if grams >= 1.0 {
            actual = grams + packing;
        }
    }
    let billed = match &dims {
        Some(d) => actual.max((d.volume() / 5.0).ceil()),
        None => actual,
    };
    Parcel { actual, billed, dims }
}

/// `cartParcelFor`: the lines that ship, weighed and boxed as booking would.
pub async fn cart_parcel_for(tx: &WTx<'_>, lines: &[(Uuid, i64)], settings: &J) -> Result<Parcel, AnyErr> {
    let ids = unique(lines.iter().map(|l| l.0));
    let rows = if ids.is_empty() {
        vec![]
    } else {
        let sql = format!(
            r#"select "variant"."id", "variant"."weight_grams", "variant"."box_preset_id", "variant"."package_length_cm", "variant"."package_width_cm", "variant"."package_height_cm", "variant"."requires_shipping", "product"."is_gift_card" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" in {}"#,
            in_list(1, ids.len())
        );
        let params: Vec<&(dyn ToSql + Sync)> = ids.iter().map(|i| i as &(dyn ToSql + Sync)).collect();
        tx.query(&sql, &params).await?
    };
    let shipped: Vec<ParcelLine> = lines
        .iter()
        .filter_map(|(v, q)| {
            let r = rows.iter().find(|r| r.get::<_, Uuid>(0) == *v)?;
            let ships = !r.get::<_, bool>(7) && r.get::<_, bool>(6);
            ships.then(|| ParcelLine {
                quantity: *q as f64,
                weight: r.get::<_, Option<i32>>(1).map(f64::from),
                box_id: r.get(2),
                l: r.get::<_, Option<i32>>(3).map(f64::from),
                w: r.get::<_, Option<i32>>(4).map(f64::from),
                h: r.get::<_, Option<i32>>(5).map(f64::from),
            })
        })
        .collect();
    Ok(cart_parcel(&shipped, settings))
}

/// `productFacts`: tags, type, category and collections per product.
pub async fn product_facts(tx: &WTx<'_>, product_ids: &[Uuid]) -> Result<Vec<J>, AnyErr> {
    if product_ids.is_empty() {
        return Ok(vec![]);
    }
    let params: Vec<&(dyn ToSql + Sync)> = product_ids.iter().map(|i| i as &(dyn ToSql + Sync)).collect();
    let rows = tx
        .query(
            &format!(r#"select "id", "tags", "product_type", "category_id" from "product" where "product"."id" in {}"#, in_list(1, product_ids.len())),
            &params,
        )
        .await?;
    let members = tx
        .query(
            &format!(
                r#"select "product_id", "collection_id" from "collection_product" where "collection_product"."product_id" in {}"#,
                in_list(1, product_ids.len())
            ),
            &params,
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            let mut o = J::obj();
            o.set("productId", s(&id.to_string()));
            o.set("tags", J::Arr(r.get::<_, Vec<String>>(1).into_iter().map(J::Str).collect()));
            o.set("productType", r.get::<_, Option<String>>(2).map_or(J::Null, J::Str));
            o.set("categoryId", r.get::<_, Option<String>>(3).map_or(J::Null, J::Str));
            o.set(
                "collectionIds",
                J::Arr(members.iter().filter(|m| m.get::<_, Uuid>(0) == id).map(|m| s(&m.get::<_, Uuid>(1).to_string())).collect()),
            );
            o
        })
        .collect())
}

/// `cartItemFacts`: one fact per variant, carrying its product's.
pub async fn cart_item_facts(tx: &WTx<'_>, variant_ids: &[Uuid]) -> Result<Vec<J>, AnyErr> {
    if variant_ids.is_empty() {
        return Ok(vec![]);
    }
    let ids = unique(variant_ids.iter().copied());
    let params: Vec<&(dyn ToSql + Sync)> = ids.iter().map(|i| i as &(dyn ToSql + Sync)).collect();
    let rows = tx.query(&format!(r#"select "id", "product_id" from "variant" where "variant"."id" in {}"#, in_list(1, ids.len())), &params).await?;
    let products = unique(rows.iter().map(|r| r.get::<_, Uuid>(1)));
    let facts = product_facts(tx, &products).await?;
    Ok(rows
        .iter()
        .filter_map(|r| {
            let pid = r.get::<_, Uuid>(1).to_string();
            let mut f = facts.iter().find(|f| f.get("productId").and_then(J::as_str) == Some(pid.as_str()))?.clone();
            f.set("variantId", s(&r.get::<_, Uuid>(0).to_string()));
            Some(f)
        })
        .collect())
}
