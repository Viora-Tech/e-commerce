//! The EMI & offers app's settings (`emi.settings.get` / `emi.settings.save`;
//! packages/api/src/services/emi.service.ts with packages/plugin-emi/src/offer.ts): the widget
//! settings under `store.apps.settings['emi-pay-later']`, and what each provider (Razorpay,
//! Snapmint, Velocity, Cashfree) still needs, read from `store.payments` (no secret is read).
//! No outside call: Snapmint's plans are read by the storefront, not here.
//!
//! zod programs: `emi_widget` (`EmiWidgetSettingsSchema`) and `in_emi_settings_save`. The
//! bank-offer transform (`list.filter((o) => o.title !== '')`) is applied here after the parse.
use super::kit_writes_a::parse_in;
use super::writes::record_change;
use super::zparse::safe_parse;
use super::{In, R};
use crate::rpc::{Out, V};
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};

const ID: &str = "emi-pay-later";
pub(super) const PROVIDERS: [&str; 4] = ["razorpay", "snapmint", "velocity", "cashfree"];

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn drop_untitled_offers(v: &mut Value) {
    if let Some(list) = v.pointer_mut("/offers/bankOffers").and_then(Value::as_array_mut) {
        list.retain(|o| o.get("title").and_then(Value::as_str) != Some(""));
    }
}

/// `EmiWidgetSettingsSchema.safeParse(v)`; None when zod refuses.
fn widget_parse(v: &Value) -> R<Option<Value>> {
    let mut out = safe_parse(zprog!("emi_widget"), v).map_err(back)?;
    if let Some(o) = out.as_mut() {
        drop_untitled_offers(o);
    }
    Ok(out)
}

/// `migrated(raw)`: settings from before 5 Dec 2026 hold one `gateway`.
fn migrated(raw: Value) -> Value {
    let Value::Object(mut o) = raw else { return raw };
    if o.contains_key("providers") {
        return Value::Object(o);
    }
    let gateway = o.shift_remove("gateway");
    if let Some(Value::String(g)) = gateway {
        if g == "razorpay" || g == "cashfree" {
            o.insert("providers".into(), json!([g]));
        }
    }
    Value::Object(o)
}

/// `parseEmiWidgetSettings(appSettingsOf(apps, EMI_PAY_LATER_ID))`.
pub(super) fn parse_settings(raw: &Value) -> R<Value> {
    let raw = if raw.is_null() { json!({}) } else { raw.clone() };
    match widget_parse(&migrated(raw))? {
        Some(v) => Ok(v),
        None => widget_parse(&json!({}))?.ok_or_else(|| back("default EMI settings do not parse")),
    }
}

/// `emiProviderStatus(id, payments)`.
pub(super) fn status(id: &str, payments: &Value) -> R<&'static str> {
    if !super::pay_core::enabled_of(payments).iter().any(|e| e == id) {
        return Ok("not-connected");
    }
    let merchant = payments.pointer(&format!("/providers/{id}/merchantId")).and_then(Value::as_str);
    match id {
        "snapmint" => {
            let Some(m) = merchant else { return Ok("not-connected") };
            let t = super::input::js_trim(m);
            let ok = (1..=40).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
            Ok(if ok { "ready" } else { "not-connected" })
        }
        "velocity" => Ok(if merchant.is_some_and(|m| !super::input::js_trim(m).is_empty()) { "ready" } else { "not-connected" }),
        _ => {
            let emi = super::pay_core::checkout_methods(payments).into_iter().find(|(m, _)| m == "emi");
            Ok(if emi.is_some_and(|(_, on)| on) { "ready" } else { "emi-off-at-checkout" })
        }
    }
}

/// `viewOf(settings, payments)`.
fn view(settings: Value, payments: &Value) -> R<V> {
    let ticked = super::pay_core::strings(settings.get("providers"));
    let mut list = Vec::new();
    let mut any_ready = false;
    for id in PROVIDERS {
        let st = status(id, payments)?;
        if st == "ready" && ticked.iter().any(|t| t == id) {
            any_ready = true;
        }
        list.push(json!({ "id": id, "status": st }));
    }
    let readiness = if settings.get("enabled").and_then(Value::as_bool) != Some(true) {
        "off"
    } else if ticked.is_empty() {
        "no-provider"
    } else if any_ready {
        "ready"
    } else {
        "not-ready"
    };
    let key = payments.pointer("/providers/razorpay/keyId").and_then(Value::as_str);
    let official = ticked.iter().any(|t| t == "razorpay") && key.is_some_and(|k| k.starts_with("rzp_"));
    Ok(V::J(json!({ "settings": settings, "readiness": readiness, "officialWidget": official, "providers": list })))
}

async fn payments(ctx: &Ctx<'_>) -> R<Value> {
    super::pay_core::load_settings(ctx).await
}

/// `emi.settings.get`.
pub async fn settings_get(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::pay_oauth::emi_installed(ctx).await?;
    let (_, entry) = super::kit_batch4::app_entry(ctx, ID).await?;
    let settings = parse_settings(&entry)?;
    view(settings, &payments(ctx).await?)
}

/// `emi.settings.save` (`applyEmiSettingsPatch`, written under the `store.apps` row lock).
pub async fn settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let patch = parse_in(zprog!("in_emi_settings_save"), &i)?;
    super::pay_oauth::emi_installed(ctx).await?;
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    let pay = payments(ctx).await?;
    let entry = apps.get("settings").and_then(|s| s.get(ID)).cloned().unwrap_or(Value::Null);
    let current = parse_settings(&entry)?;
    let mut merged: Map<String, Value> = current.as_object().cloned().unwrap_or_default();
    if let Some(p) = patch.as_object() {
        for (k, v) in p {
            merged.insert(k.clone(), v.clone());
        }
    }
    let next = widget_parse(&Value::Object(merged))?.ok_or_else(|| back("EMI settings after the patch do not parse (TS throws)"))?;
    super::kit_writes_apps1::put_app(ctx, apps, ID, next.clone()).await?;
    let out = view(next, &pay)?;
    record_change(ctx, "emi.settings.save", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn legacy_gateway_reads_as_list() {
        assert_eq!(super::migrated(json!({"gateway":"cashfree","enabled":false})), json!({"enabled":false,"providers":["cashfree"]}));
        assert_eq!(super::migrated(json!({"gateway":"x"})), json!({}));
        assert_eq!(super::migrated(json!({"providers":[],"gateway":"razorpay"})), json!({"providers":[],"gateway":"razorpay"}));
    }
}
