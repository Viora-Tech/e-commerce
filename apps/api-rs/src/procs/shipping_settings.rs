//! `parseShippingSettings` (core shipping/settings.ts), copied from
//! apps/storefront-rs/src/actions/checkout/delivery_db.rs (keep in step). api-rs reads it for
//! the enabled couriers (`connectedIds` in `storeAppsAndProviders`).
#![allow(dead_code)]
use super::zodish::{J, Z};
use serde_json::Value;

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

/// `isValidPincode` (copy of storefront-rs webhooks_pay/courier.rs).
fn valid_pincode(v: Option<&str>) -> bool {
    let Some(v) = v else { return false };
    let c: String = v.chars().filter(|ch| !ch.is_whitespace() && *ch != '-').collect();
    c.len() == 6 && c.bytes().all(|b| b.is_ascii_digit()) && !c.starts_with('0')
}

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
        ("originPincode", Z::Str { trim: false, upper: false, min: 0, max: MAXN, test: Some(|v| valid_pincode(Some(v))) }.def(|| s("110001"))),
        ("cutoff", Z::Str { trim: false, upper: false, min: 0, max: MAXN, test: Some(cutoff_ok) }.def(|| s("14:00"))),
        ("timeZone", Z::str(0, MAXN).def(|| s("Asia/Kolkata"))),
        ("workingDays", weekdays(1).def(|| J::Arr((1..=6).map(|d| n(d as f64)).collect()))),
        ("deliveryDays", weekdays(0).def(|| J::Arr((1..=7).map(|d| n(d as f64)).collect()))),
        ("holidays", Z::arr(Z::str(0, MAXN), 0, MAXN).def(arr0)),
        ("defaultMinTransitDays", Z::int(1.0, 30.0).def(|| n(3.0))),
        ("defaultMaxTransitDays", Z::int(1.0, 30.0).def(|| n(6.0))),
        ("handlingMinDays", Z::int(0.0, 30.0).nullable().def(|| J::Null)),
        ("handlingMaxDays", Z::int(0.0, 30.0).nullable().def(|| J::Null)),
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

/// The parsed `enabled` list (empty when the stored settings fail the schema).
pub fn enabled(raw: Option<&Value>) -> Vec<String> {
    match parse_shipping_settings(raw).get("enabled") {
        Some(J::Arr(a)) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
        _ => vec![],
    }
}
