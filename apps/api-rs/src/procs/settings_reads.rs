//! Settings › Payments / Shipping / Notifications reads (`store.getPayments`, `store.getShipping`,
//! `store.getNotifications`): the parsed settings blob through `presentProviderSettings`
//! (decrypt every `v1.`/`v2.` value, then mask secret fields to `••••` + their last 4
//! characters) and `availableProviders` for the store's registry (core plus installed apps).
//! A secret is never sent in the clear: a value that does not decrypt, or no SETTINGS_SECRET,
//! hands the call back to TS (which answers 500 for an undecryptable blob).
//! Provider fields come from providers.json (`tools/providers.ts`).
use super::zodish::{J, Z};
use super::{query_opt_c, In, R};
use crate::crypto::decrypt_secret;
use crate::rpc::{Out, V};
use crate::Ctx;
use serde_json::Value;
use std::sync::OnceLock;

static PROVIDERS: OnceLock<Value> = OnceLock::new();

fn providers() -> &'static Value {
    PROVIDERS.get_or_init(|| serde_json::from_str(include_str!("providers.json")).expect("providers.json"))
}

/// `registriesForStore(...)[kind]`: the factories of core and the installed apps, in order.
pub(super) fn registry<'a>(kind: &str, installed: &[String]) -> Vec<&'a Value> {
    providers()[kind]
        .as_array()
        .map(|a| a.iter().filter(|f| f["plugin"] == "core" || installed.iter().any(|p| f["plugin"] == p.as_str())).collect())
        .unwrap_or_default()
}

/// `availableProviders(registry)`.
fn available(reg: &[&Value]) -> V {
    V::A(
        reg.iter()
            .map(|f| {
                let mut o = serde_json::Map::new();
                o.insert("id".into(), f["id"].clone());
                o.insert("label".into(), f["label"].clone());
                o.insert("fields".into(), f["fields"].clone());
                if let Some(c) = f.get("credentialsFrom").filter(|c| c.as_str().is_some_and(|s| !s.is_empty())) {
                    o.insert("credentialsFrom".into(), c.clone());
                }
                V::J(Value::Object(o))
            })
            .collect(),
    )
}

/// `SECRET_KEY` (/secret|token|password/i).
fn secret_name(k: &str) -> bool {
    let l = k.to_lowercase();
    l.contains("secret") || l.contains("token") || l.contains("password")
}

/// `isSecretField(fieldsOf, id, key)` with `fieldsOf = registry.get(baseProviderId(id))?.fields`.
pub(super) fn is_secret(reg: &[&Value], provider: &str, key: &str) -> bool {
    let base = provider.split('~').next().unwrap_or(provider);
    let flagged = reg
        .iter()
        .find(|f| f["id"] == base)
        .and_then(|f| f["fields"].as_array())
        .and_then(|fs| fs.iter().find(|x| x["key"] == key))
        .is_some_and(|x| x["secret"] == Value::Bool(true));
    flagged || secret_name(key)
}

/// `••••` + the last 4 UTF-16 units (JS `v.slice(-4)`).
fn mask(v: &str) -> R<String> {
    let units: Vec<u16> = v.encode_utf16().collect();
    let tail = String::from_utf16(&units[units.len().saturating_sub(4)..]).map_err(|_| Out::Fallback("secret tail splits a character".into()))?;
    Ok(format!("••••{tail}"))
}

/// `registry.get(baseProviderId(id))` exists.
fn known(reg: &[&Value], provider: &str) -> bool {
    let base = provider.split('~').next().unwrap_or(provider);
    reg.iter().any(|f| f["id"] == base)
}

/// `presentProviderSettings(s, settingsSecret(), registry, previousSecrets())`.
pub(super) fn present(ctx: &Ctx<'_>, mut s: J, reg: &[&Value]) -> R<J> {
    if ctx.keys.current.is_none() {
        return Err(Out::Fallback("no SETTINGS_SECRET".into()));
    }
    let Some(J::Obj(list)) = s.get("providers").cloned() else { return Ok(s) };
    let mut out = Vec::with_capacity(list.len());
    for (id, cfg) in list {
        let J::Obj(fields) = cfg else { return Err(Out::Fallback("provider config not an object".into())) };
        let mut masked = Vec::with_capacity(fields.len());
        for (k, v) in fields {
            let J::Str(v) = v else { return Err(Out::Fallback("provider value not a string".into())) };
            let plain = if v.starts_with("v1.") || v.starts_with("v2.") {
                match decrypt_secret(&v, ctx.keys) {
                    Ok(Some(t)) => t,
                    _ => return Err(Out::Fallback("a stored secret does not decrypt".into())),
                }
            } else {
                v
            };
            let shown = if !plain.is_empty() && is_secret(reg, &id, &k) { mask(&plain)? } else { plain };
            // A provider the registry does not know (an uninstalled app) has every value
            // masked, on top of the secret masking above (TS `maskAll`, #1915).
            let shown = if known(reg, &id) || shown.is_empty() { shown } else { mask(&shown)? };
            masked.push((k, J::Str(shown)));
        }
        out.push((id, J::Obj(masked)));
    }
    s.set("providers", J::Obj(out));
    Ok(s)
}

/// `parseNotificationSettings` (a failing blob reads as the defaults, which equal `parse({})`).
pub(super) fn parse_notifications(raw: Option<&Value>) -> J {
    let z = Z::obj(vec![
        ("enabled", Z::arr(Z::str(1, usize::MAX), 0, usize::MAX).def(|| J::Arr(vec![]))),
        (
            "providers",
            Z::Rec(Box::new(Z::str(0, usize::MAX)), Box::new(Z::Rec(Box::new(Z::str(0, usize::MAX)), Box::new(Z::str(0, usize::MAX))))).def(J::obj),
        ),
        ("recoverAbandoned", Z::Bool.def(|| J::Bool(false))),
        ("off", Z::arr(Z::str(1, 64), 0, 64).def(|| J::Arr(vec![]))),
    ]);
    raw.map(J::from_value).and_then(|i| z.parse(Some(&i)).ok().flatten()).unwrap_or_else(|| {
        J::Obj(vec![
            ("enabled".into(), J::Arr(vec![])),
            ("providers".into(), J::obj()),
            ("recoverAbandoned".into(), J::Bool(false)),
            ("off".into(), J::Arr(vec![])),
        ])
    })
}

struct Row {
    installed: Vec<String>,
    blob: Option<Value>,
}

async fn store_row(ctx: &Ctx<'_>, column: &str) -> R<Row> {
    let sql = match column {
        "payments" => r#"select "apps", "payments" from "store" where "store"."id" = $1"#,
        "shipping" => r#"select "apps", "shipping" from "store" where "store"."id" = $1"#,
        _ => r#"select "apps", "notifications" from "store" where "store"."id" = $1"#,
    };
    let r = query_opt_c(ctx, sql, &[&ctx.scope.member.store_id]).await?;
    let apps: Option<Value> = r.as_ref().and_then(|r| r.get(0));
    let blob: Option<Value> = r.as_ref().and_then(|r| r.get(1));
    Ok(Row { installed: super::dashboard::apps_installed(apps.as_ref()), blob })
}

fn settings_out(settings: J, reg: &[&Value]) -> crate::rpc::Obj {
    V::obj().set("settings", V::J(settings.to_value())).set("available", available(reg))
}

pub async fn payments(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let row = store_row(ctx, "payments").await?;
    let reg = registry("payments", &row.installed);
    let s = present(ctx, super::payment_settings::parse_payment_settings(row.blob.as_ref()), &reg)?;
    Ok(settings_out(s, &reg).build())
}

pub async fn notifications(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let row = store_row(ctx, "notifications").await?;
    let reg = registry("notifications", &row.installed);
    let s = present(ctx, parse_notifications(row.blob.as_ref()), &reg)?;
    Ok(settings_out(s, &reg).build())
}

pub async fn shipping(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let row = store_row(ctx, "shipping").await?;
    let reg = registry("shipping", &row.installed);
    let s = present(ctx, super::shipping_settings::parse_shipping_settings(row.blob.as_ref()), &reg)?;
    // `savedOriginPincode(s?.shipping) !== null`: the parser fills 110001 when nothing was saved.
    let origin_saved = row.blob.as_ref().and_then(|b| b.get("policy")).and_then(|p| p.get("originPincode")).is_some_and(Value::is_string);
    Ok(settings_out(s, &reg).set("originSaved", origin_saved).build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_names_like_ts() {
        assert!(secret_name("keySecret") && secret_name("apiToken") && secret_name("PASSWORD"));
        assert!(!secret_name("keyId") && !secret_name("accountNumber"));
    }

    #[test]
    fn registry_is_core_plus_installed() {
        let reg = registry("payments", &["razorpay".to_string()]);
        let ids: Vec<&str> = reg.iter().filter_map(|f| f["id"].as_str()).collect();
        assert_eq!(ids, vec!["cod", "manual", "razorpay", "razorpay_upi"]);
        assert!(is_secret(&reg, "razorpay~live", "keySecret"));
        assert!(!is_secret(&reg, "razorpay", "keyId"));
    }

    #[test]
    fn unknown_provider_masks_every_value() {
        let reg = registry("payments", &[]);
        assert!(known(&reg, "cod"));
        assert!(!known(&reg, "snapmint"));
        assert!(!known(&reg, "razorpay~live"));
        // A plain value of an unknown app: masked once.
        assert_eq!(mask("mk_live_12345678").ok().as_deref(), Some("••••5678"));
        // A secret already masked, masked again: JS slice(-4) of "••••5678" is "5678".
        assert_eq!(mask(&mask("sk_abcd5678").unwrap_or_default()).ok().as_deref(), Some("••••5678"));
        // Short secrets: "ab" -> "••••ab" -> "••••••ab" (slice(-4) of "••••ab" is "••ab").
        assert_eq!(mask(&mask("ab").unwrap_or_default()).ok().as_deref(), Some("••••••ab"));
    }
}
