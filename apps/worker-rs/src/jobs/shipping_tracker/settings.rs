//! `ShippingSettingsSchema.safeParse` (packages/core/src/shipping/settings.ts) as a yes/no: when
//! any part of `store.shipping` fails the schema, TS falls back to the defaults, so the store
//! has no couriers to track. Only the shape is checked here; the tracker reads `enabled` and
//! `providers` itself.

use serde_json::{Map, Value as Json};

/// `z.number().int()` within bounds (JSON numbers like `3.0` are integers in JS too).
fn int_in(v: &Json, min: f64, max: f64) -> bool {
    v.as_f64().is_some_and(|n| n.fract() == 0.0 && n >= min && n <= max)
}

fn num_in(v: &Json, min: f64, max: f64) -> bool {
    v.as_f64().is_some_and(|n| n >= min && n <= max)
}

/// A field with `.default(...)`: missing is fine, anything present must pass.
fn opt(o: &Map<String, Json>, k: &str, ok: impl Fn(&Json) -> bool) -> bool {
    o.get(k).is_none_or(ok)
}

fn str_array(v: &Json, min_len: usize, nonempty_items: bool) -> bool {
    v.as_array().is_some_and(|a| a.len() >= min_len && a.iter().all(|x| x.as_str().is_some_and(|s| !nonempty_items || !s.is_empty())))
}

fn day_array(v: &Json, min_len: usize) -> bool {
    v.as_array().is_some_and(|a| a.len() >= min_len && a.iter().all(|d| int_in(d, 1.0, 7.0)))
}

/// `isValidPincode`: six digits, not starting with 0, spaces and dashes ignored.
fn pincode(v: &Json) -> bool {
    v.as_str().is_some_and(|s| {
        let c: String = s.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
        c.len() == 6 && c.bytes().all(|b| b.is_ascii_digit()) && !c.starts_with('0')
    })
}

fn policy(v: &Json) -> bool {
    let Some(o) = v.as_object() else { return false };
    let cutoff = regex::Regex::new(r"^\d{1,2}:\d{2}$").unwrap();
    let nullable_days = |v: &Json| v.is_null() || int_in(v, 0.0, 30.0);
    opt(o, "originPincode", pincode)
        && opt(o, "cutoff", |v| v.as_str().is_some_and(|s| cutoff.is_match(s)))
        && opt(o, "timeZone", Json::is_string)
        && opt(o, "workingDays", |v| day_array(v, 1))
        && opt(o, "deliveryDays", |v| day_array(v, 0))
        && opt(o, "holidays", |v| str_array(v, 0, false))
        && opt(o, "defaultMinTransitDays", |v| int_in(v, 1.0, 30.0))
        && opt(o, "defaultMaxTransitDays", |v| int_in(v, 1.0, 30.0))
        && opt(o, "handlingMinDays", nullable_days)
        && opt(o, "handlingMaxDays", nullable_days)
        && opt(o, "codAllowed", Json::is_boolean)
        && opt(o, "insuranceThresholdPaise", |v| int_in(v, 0.0, f64::MAX))
        && opt(o, "insureByDefault", Json::is_boolean)
        && opt(o, "sendToPanelOnFailure", Json::is_boolean)
        && opt(o, "lowWalletBalancePaise", |v| int_in(v, 0.0, f64::MAX))
        && opt(o, "warehouse", |w| {
            w.as_object().is_some_and(|w| ["name", "line1", "line2", "city", "state", "phone"].iter().all(|k| opt(w, k, Json::is_string)))
        })
}

fn courier_rule(v: &Json) -> bool {
    let Some(o) = v.as_object() else { return false };
    let provider = |o: &Map<String, Json>| o.get("providerId").and_then(Json::as_str).is_some_and(|s| !s.is_empty());
    match o.get("mode").and_then(Json::as_str) {
        Some("cheapest" | "fastest") => true,
        Some("preferred") => provider(o),
        Some("per_zone") => {
            let zones_ok = opt(o, "zones", |z| {
                z.as_array().is_some_and(|zs| {
                    zs.len() <= 40
                        && zs.iter().all(|z| {
                            z.as_object().is_some_and(|z| {
                                provider(z)
                                    && z.get("stateCodes").and_then(Json::as_array).is_some_and(|c| {
                                        !c.is_empty()
                                            && c.iter().all(|s| {
                                                s.as_str().is_some_and(|s| {
                                                    let s = s.trim().to_uppercase();
                                                    s.len() == 2 && s.bytes().all(|b| b.is_ascii_uppercase())
                                                })
                                            })
                                    })
                            })
                        })
                })
            });
            zones_ok && opt(o, "fallback", |f| matches!(f.as_str(), Some("cheapest" | "fastest")))
        }
        _ => false,
    }
}

fn box_preset(v: &Json) -> bool {
    let Some(o) = v.as_object() else { return false };
    let name_len = o.get("name").and_then(Json::as_str).map(|s| s.encode_utf16().count());
    o.get("id").and_then(Json::as_str).is_some_and(|s| !s.is_empty())
        && name_len.is_some_and(|n| (1..=60).contains(&n))
        && opt(o, "kind", |k| matches!(k.as_str(), Some("box" | "envelope" | "soft_package")))
        && ["lengthCm", "widthCm", "heightCm"].iter().all(|k| o.get(*k).is_some_and(|v| num_in(v, 1.0, 200.0)))
        && o.get("weightGrams").is_some_and(|v| int_in(v, 1.0, 50000.0))
        && opt(o, "isDefault", Json::is_boolean)
        && opt(o, "costPaise", |v| v.is_null() || int_in(v, 0.0, 1_000_000.0))
}

/// Whether `raw` passes `ShippingSettingsSchema`.
pub fn valid(raw: &Json) -> bool {
    let Some(o) = raw.as_object() else { return false };
    opt(o, "enabled", |v| str_array(v, 0, true))
        && opt(o, "inactive", |v| str_array(v, 0, true))
        && opt(o, "providers", |p| p.as_object().is_some_and(|p| p.values().all(|c| c.as_object().is_some_and(|c| c.values().all(Json::is_string)))))
        && opt(o, "policy", policy)
        && opt(o, "courierRule", courier_rule)
        && opt(o, "boxPresets", |b| b.as_array().is_some_and(|b| b.iter().all(box_preset)))
        && opt(o, "routing", |r| r.as_object().is_some_and(|r| opt(r, "maxParcels", |m| int_in(m, 1.0, 5.0))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn shapes() {
        assert!(valid(&json!({})));
        assert!(valid(&json!({ "enabled": ["fake"], "policy": { "originPincode": "110 001", "handlingMinDays": null } })));
        assert!(!valid(&json!({ "enabled": ["fake"], "policy": { "cutoff": "2pm" } })));
        assert!(!valid(&json!({ "policy": null })));
        assert!(!valid(&json!({ "courierRule": { "mode": "preferred" } })));
        assert!(valid(&json!({ "courierRule": { "mode": "per_zone", "zones": [{ "stateCodes": [" dl "], "providerId": "x" }] } })));
        assert!(!valid(&json!({ "boxPresets": [{ "id": "b", "name": "B", "lengthCm": 0, "widthCm": 1, "heightCm": 1, "weightGrams": 1 }] })));
        assert!(!valid(&json!({ "routing": { "maxParcels": 6 } })));
    }
}
