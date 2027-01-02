//! Which gateway answers a webhook for one store, as the worker does it
//! (`apps/worker/src/payments.ts`): `registriesForStore` (the core plugin plus the apps in
//! `store.apps.installed`), `resolveStartedPaymentProviders` (the enabled, not switched-off
//! providers, then every other one of the store's gateways whose keys are still saved) over the
//! decrypted `store.payments.providers`, then the provider whose id is the URL's, else the first
//! whose `webhookId` is (Razorpay UPI QR answers on Razorpay's URL).
//!
//! Only the gateways with webhooks are known here (commerce.config.ts order: razorpay, cashfree,
//! decentro, snapmint, velocity); the core plugin's cod / manual have none, so a URL naming them
//! is refused like any unknown provider (the worker's answer is the same 400).
use super::secrets;
use serde_json::{Map, Value};
use std::collections::HashMap;

/// One gateway factory: its id, the plugin (app) that provides it, whose keys it borrows, and
/// the webhook id it shares.
pub struct Factory {
    pub id: &'static str,
    pub plugin: &'static str,
    pub credentials_from: Option<&'static str>,
    pub webhook_id: Option<&'static str>,
}

/// Registry order (`buildRegistries` over the plugins in commerce.config.ts order).
pub const FACTORIES: [Factory; 6] = [
    Factory { id: "razorpay", plugin: "razorpay", credentials_from: None, webhook_id: None },
    Factory { id: "razorpay_upi", plugin: "razorpay", credentials_from: Some("razorpay"), webhook_id: Some("razorpay") },
    Factory { id: "cashfree", plugin: "cashfree", credentials_from: None, webhook_id: None },
    Factory { id: "decentro", plugin: "decentro", credentials_from: None, webhook_id: None },
    Factory { id: "snapmint", plugin: "snapmint", credentials_from: None, webhook_id: None },
    Factory { id: "velocity", plugin: "velocity", credentials_from: None, webhook_id: None },
];

/// What a webhook needs from a validated config. `Debug` names the gateway only: the keys
/// never reach a log line, even by a stray `{:?}`.
#[derive(Clone, PartialEq)]
pub enum Keys {
    /// `key_secret` checks the browser handler's signature (`confirm`); None when connected by
    /// OAuth (then TS asks Razorpay instead). Never logged or returned.
    Razorpay { webhook_secret: String, key_secret: Option<String> },
    Cashfree { secret_key: String },
    Decentro { webhook_secret: Option<String>, consumer_urn: String },
    Snapmint { merchant_token: String, merchant_key: String },
    /// `api_secret` keys our own signed `state` on the shopper's return (`readVelocityState`).
    Velocity { webhook_secret: String, api_secret: String },
}

impl std::fmt::Debug for Keys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Keys::Razorpay { .. } => "Keys::Razorpay(..)",
            Keys::Cashfree { .. } => "Keys::Cashfree(..)",
            Keys::Decentro { .. } => "Keys::Decentro(..)",
            Keys::Snapmint { .. } => "Keys::Snapmint(..)",
            Keys::Velocity { .. } => "Keys::Velocity(..)",
        })
    }
}

pub struct Provider {
    pub id: &'static str,
    pub plugin: &'static str,
    /// `webhookId ?? id`: the dedupe key on `payment_event.provider`.
    pub dedupe_as: &'static str,
    pub keys: Keys,
}

type Saved = Map<String, Value>;

fn field<'a>(cfg: &'a HashMap<String, String>, k: &str) -> Option<&'a str> {
    cfg.get(k).map(String::as_str)
}

/// JS `!!s?.trim()`.
fn filled_trim(v: Option<&str>) -> bool {
    v.is_some_and(|s| !s.trim().is_empty())
}

/// Velocity's `orderLimitRupees` is valid (null or 1-9 digits).
fn rupee_limit_ok(raw: Option<&str>) -> Option<Option<u64>> {
    let t: String = raw.unwrap_or("").chars().filter(|c| !(*c == ',' || c.is_whitespace() || *c == '₹')).collect();
    if t.is_empty() {
        return Some(None);
    }
    (t.len() <= 9 && t.bytes().all(|b| b.is_ascii_digit())).then(|| t.parse().ok())
}

/// Each factory's `validateConfig`, keeping only what the webhook reads.
fn validate(id: &str, cfg: &HashMap<String, String>) -> Option<Keys> {
    let f = |k| field(cfg, k);
    let nonempty = |k| f(k).is_some_and(|s| !s.is_empty());
    match id {
        "razorpay" | "razorpay_upi" => {
            let oauth = nonempty("accessToken");
            if !f("keyId").is_some_and(|k| k.starts_with("rzp_")) || (!oauth && !nonempty("keySecret")) || !nonempty("webhookSecret") {
                return None;
            }
            let key_secret = if oauth { None } else { f("keySecret").map(String::from) };
            Some(Keys::Razorpay { webhook_secret: f("webhookSecret")?.to_string(), key_secret })
        }
        "cashfree" => (nonempty("appId") && nonempty("secretKey")).then(|| Keys::Cashfree { secret_key: f("secretKey").unwrap().into() }),
        "decentro" => {
            if !filled_trim(f("clientId")) || !filled_trim(f("clientSecret")) || !filled_trim(f("consumerUrn")) {
                return None;
            }
            let hook = f("webhookSecret").map(str::trim).filter(|s| !s.is_empty()).map(String::from);
            Some(Keys::Decentro { webhook_secret: hook, consumer_urn: f("consumerUrn")?.trim().to_string() })
        }
        "snapmint" => (filled_trim(f("merchantId")) && nonempty("merchantKey") && nonempty("merchantToken")).then(|| Keys::Snapmint {
            merchant_token: f("merchantToken").unwrap().into(),
            merchant_key: f("merchantKey").unwrap().into(),
        }),
        "velocity" => {
            if !filled_trim(f("merchantId")) || !filled_trim(f("apiKey")) || !nonempty("apiSecret") || !nonempty("webhookSecret") {
                return None;
            }
            if f("emiType").is_some_and(|t| !t.is_empty() && !matches!(t, "pay_in_3" | "pay_in_4" | "pay_in_6")) {
                return None;
            }
            let (Some(min), Some(max)) = (rupee_limit_ok(f("minOrderRupees")), rupee_limit_ok(f("maxOrderRupees"))) else { return None };
            if let (Some(a), Some(b)) = (min, max) {
                if a > 0 && b > 0 && a > b {
                    return None;
                }
            }
            Some(Keys::Velocity { webhook_secret: f("webhookSecret")?.into(), api_secret: f("apiSecret")?.into() })
        }
        _ => None,
    }
}

/// `providerConfig`: its own config over the one it borrows.
fn config_for(fac: &Factory, saved: &HashMap<String, HashMap<String, String>>) -> HashMap<String, String> {
    let mut out = HashMap::new();
    if let Some(from) = fac.credentials_from {
        if let Some(c) = saved.get(from) {
            out.extend(c.clone());
        }
    }
    if let Some(c) = saved.get(fac.id) {
        out.extend(c.clone());
    }
    out
}

/// Why no provider answers (the worker logs it; the reply is the same 400).
#[derive(Debug, PartialEq)]
pub enum NoProvider {
    NotConnected,
    /// A stored secret no key opens: `decryptSecret` throws inside the worker's transaction (500).
    Decrypt(String),
}

/// `parsePaymentSettings` enough for the webhook: `enabled` (strings), `providers` (string maps),
/// `inactive` (keys). A blob the TS schema would refuse reads as the defaults (no providers);
/// only these three fields' shapes are checked here.
fn parse_settings(raw: &Value) -> (Vec<String>, Saved, Vec<String>) {
    let empty = (vec!["cod".to_string()], Map::new(), vec![]);
    let Some(o) = raw.as_object() else { return empty };
    let enabled = match o.get("enabled") {
        None => vec!["cod".to_string()],
        Some(Value::Array(a)) if a.iter().all(|v| v.as_str().is_some_and(|s| !s.is_empty())) => {
            a.iter().map(|v| v.as_str().unwrap().to_string()).collect()
        }
        Some(_) => return empty,
    };
    let providers = match o.get("providers") {
        None => Map::new(),
        Some(Value::Object(p)) if p.values().all(|c| c.as_object().is_some_and(|c| c.values().all(Value::is_string))) => p.clone(),
        Some(_) => return empty,
    };
    let inactive = match o.get("inactive") {
        None | Some(Value::Null) => vec![],
        Some(Value::Object(m)) if m.values().all(|v| v.as_array().is_some_and(|a| a.iter().all(Value::is_string))) => m.keys().cloned().collect(),
        Some(_) => return empty,
    };
    (enabled, providers, inactive)
}

/// The provider a webhook on `/webhooks/payments/<url_id>/<store>` is for.
pub fn resolve(payments: &Value, installed: &[String], url_id: &str, secret: &str) -> Result<Provider, NoProvider> {
    let (enabled, raw, inactive) = parse_settings(payments);
    // `decryptProviderSettings` opens every stored secret, and throws on the first it cannot.
    let previous: Vec<String> = Vec::new();
    let mut saved: HashMap<String, HashMap<String, String>> = HashMap::new();
    for (pid, cfg) in &raw {
        let mut m = HashMap::new();
        for (k, v) in cfg.as_object().into_iter().flatten() {
            let v = v.as_str().unwrap_or_default();
            let plain = if secrets::is_encrypted(v) { secrets::decrypt(v, secret, &previous).map_err(NoProvider::Decrypt)? } else { v.to_string() };
            m.insert(k.clone(), plain);
        }
        saved.insert(pid.clone(), m);
    }
    let registry: Vec<&Factory> = FACTORIES.iter().filter(|f| installed.iter().any(|i| i == f.plugin)).collect();
    // `resolvePaymentProviders`: the enabled ones, in `enabled` order.
    let mut list: Vec<Provider> = Vec::new();
    for id in &enabled {
        let Some(fac) = registry.iter().find(|f| f.id == id) else { continue };
        if inactive.iter().any(|k| k == fac.credentials_from.unwrap_or(fac.id)) {
            continue;
        }
        if let Some(keys) = validate(fac.id, &config_for(fac, &saved)) {
            list.push(Provider { id: fac.id, plugin: fac.plugin, dedupe_as: fac.webhook_id.unwrap_or(fac.id), keys });
        }
    }
    // Then every other gateway of the registry whose keys are still saved.
    for fac in &registry {
        if list.iter().any(|p| p.id == fac.id) {
            continue;
        }
        let keys = saved.get(fac.credentials_from.unwrap_or(fac.id));
        if !keys.is_some_and(|k| k.values().any(|v| !v.is_empty())) {
            continue;
        }
        if let Some(keys) = validate(fac.id, &config_for(fac, &saved)) {
            list.push(Provider { id: fac.id, plugin: fac.plugin, dedupe_as: fac.webhook_id.unwrap_or(fac.id), keys });
        }
    }
    let at = list.iter().position(|p| p.id == url_id).or_else(|| list.iter().position(|p| FACTORIES.iter().any(|f| f.id == p.id && f.webhook_id == Some(url_id))));
    match at {
        Some(i) => Ok(list.swap_remove(i)),
        None => Err(NoProvider::NotConnected),
    }
}

/// `store.apps.installed` (`parseAppsSettings`: a malformed blob installs nothing).
pub fn installed_apps(apps: &Value) -> Vec<String> {
    match apps.get("installed") {
        None => vec![],
        Some(Value::Array(a)) if a.iter().all(|v| v.as_str().is_some_and(|s| !s.is_empty())) => {
            a.iter().map(|v| v.as_str().unwrap().to_string()).collect()
        }
        Some(_) => vec![],
    }
}
