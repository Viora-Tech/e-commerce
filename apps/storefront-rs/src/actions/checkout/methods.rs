//! The ways to pay checkout shows: `storeCheckoutMethods` (apps/storefront/src/lib/payments.ts)
//! with what it calls: `registriesForStore` (the core plugin's cod / manual plus the gateways of
//! the apps in `store.apps.installed`), `refreshPaymentCredentials` (Razorpay OAuth),
//! `resolvePaymentProviders` (enabled, not switched off, keys that pass each factory's
//! `validateConfig`; the shop's own transfer through `manualConfigForCheckout`),
//! `providersForBuyer` (a staff-only sandbox), `hiddenGateways` (payments/gateway-health.ts),
//! `methodsForGateway` (payments/routing.ts), the manual rows, Velocity's order limits
//! (`velocityTermsOf`) and `methodsAbroad` for a market in another currency.
//!
//! Hands back (Next does it) before anything is written, when TS would write or call out:
//! - a Razorpay OAuth token is due for renewal (`refreshCredentials` calls Razorpay, then saves);
//! - a gateway that refused its keys is past its cool-down and has a key check
//!   (`hiddenGateways` claims the re-test, then calls the gateway);
//! - a stored key no secret opens (TS throws);
//! - a staff-only sandbox is on and a shopper session cookie is present (staff or not decides).
use super::pay_settings::parse_payment_settings;
use crate::actions::db::WTx;
use crate::actions::zodish::{js_trim, J};
use crate::webhooks_pay::secrets;
use crate::AnyErr;
use regex::Regex;
use std::collections::HashMap;
use std::sync::OnceLock;
use uuid::Uuid;

pub enum Methods {
    Answer(J),
    Fallback(&'static str),
}

const ONLINE: [&str; 5] = ["upi", "card", "netbanking", "wallet", "emi"];
const GATEWAYS: [&str; 2] = ["razorpay", "cashfree"];
const ALL_METHODS: [&str; 5] = ["upi", "card", "netbanking", "wallet", "emi"];

fn is_gateway(id: &str) -> bool {
    GATEWAYS.contains(&id)
}

/// One payment factory: id, the plugin (app) that brings it, whose keys it runs on, the online
/// methods it can take (`factory.methods`).
struct Factory {
    id: &'static str,
    plugin: &'static str,
    credentials_from: Option<&'static str>,
    methods: Option<&'static [&'static str]>,
}

/// commerce.config.ts order: the core plugin, then razorpay, cashfree, decentro, snapmint, velocity.
const FACTORIES: [Factory; 8] = [
    Factory { id: "cod", plugin: "core", credentials_from: None, methods: None },
    Factory { id: "manual", plugin: "core", credentials_from: None, methods: None },
    Factory { id: "razorpay", plugin: "razorpay", credentials_from: None, methods: Some(&ALL_METHODS) },
    Factory { id: "razorpay_upi", plugin: "razorpay", credentials_from: Some("razorpay"), methods: None },
    Factory { id: "cashfree", plugin: "cashfree", credentials_from: None, methods: Some(&ALL_METHODS) },
    Factory { id: "decentro", plugin: "decentro", credentials_from: None, methods: Some(&["upi"]) },
    Factory { id: "snapmint", plugin: "snapmint", credentials_from: None, methods: Some(&["emi"]) },
    Factory { id: "velocity", plugin: "velocity", credentials_from: None, methods: None },
];

/// What checkout reads from a created provider.
#[derive(Debug, Clone, PartialEq)]
pub struct Prov {
    pub id: &'static str,
    pub label: &'static str,
    pub mode: Option<&'static str>,
    pub charges_presentment: bool,
    pub offers_paypal: bool,
    /// `testStaffOnly` (Velocity).
    pub staff_only: bool,
    /// Has `testConnection` (every gateway; not cod / manual).
    pub tester: bool,
}

impl Prov {
    fn staff_only_now(&self) -> bool {
        self.staff_only && self.mode == Some("test")
    }
}

type Cfg = HashMap<String, String>;

fn f<'a>(c: &'a Cfg, k: &str) -> Option<&'a str> {
    c.get(k).map(String::as_str)
}
fn nonempty(c: &Cfg, k: &str) -> bool {
    f(c, k).is_some_and(|v| !v.is_empty())
}
fn trimmed(c: &Cfg, k: &str) -> bool {
    f(c, k).is_some_and(|v| !js_trim(v).is_empty())
}

/// `orderLimitRupees`: Some(None) empty, Some(Some(n)) a whole rupee amount, None refused.
fn order_limit_rupees(raw: Option<&str>) -> Option<Option<u64>> {
    let t: String = raw.unwrap_or("").chars().filter(|c| !(*c == ',' || c.is_whitespace() || *c == '₹')).collect();
    if t.is_empty() {
        return Some(None);
    }
    (t.len() <= 9 && t.bytes().all(|b| b.is_ascii_digit())).then(|| t.parse().ok())
}

/// `rupeesFieldPaise`.
fn rupees_field_paise(raw: Option<&str>) -> Option<i64> {
    let t: String = raw.unwrap_or("").chars().filter(|c| !(*c == ',' || c.is_whitespace() || *c == '₹')).collect();
    if t.is_empty() || t.len() > 9 || !t.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let r: i64 = t.parse().ok()?;
    (r > 0).then_some(r * 100)
}

fn razorpay_mode(key_id: Option<&str>) -> Option<&'static str> {
    let k = key_id.unwrap_or("");
    if k.starts_with("rzp_test_") {
        Some("test")
    } else if k.starts_with("rzp_live_") {
        Some("live")
    } else {
        None
    }
}

fn mode_of(c: &Cfg) -> &'static str {
    if f(c, "mode") == Some("live") {
        "live"
    } else {
        "test"
    }
}

/// `normaliseManualConfig` then the manual factory's checks.
fn manual_ok(raw: &Cfg) -> bool {
    let mut r: Cfg = HashMap::new();
    for (k, v) in raw {
        let t = js_trim(v);
        if !t.is_empty() {
            r.insert(k.clone(), if k == "ifsc" { t.to_uppercase() } else { t.to_string() });
        }
    }
    let has = |k: &str| nonempty(&r, k);
    let has_upi = has("upiId") && has("payeeName");
    let has_bank = has("bankName") && has("accountName") && has("accountNumber") && has("ifsc");
    let has_intl = f(&r, "intlAccounts").is_some_and(|s| intl_accounts_count(s) > 0);
    if !has_upi && !has_bank && !has_intl {
        return false;
    }
    static UPI: OnceLock<Regex> = OnceLock::new();
    static IFSC: OnceLock<Regex> = OnceLock::new();
    if let Some(u) = f(&r, "upiId") {
        if !UPI.get_or_init(|| Regex::new(r"^[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+$").expect("re")).is_match(u) {
            return false;
        }
    }
    if let Some(i) = f(&r, "ifsc") {
        if !IFSC.get_or_init(|| Regex::new(r"^[A-Z]{4}0[A-Z0-9]{6}$").expect("re")).is_match(i) {
            return false;
        }
    }
    true
}

/// `parseIntlAccounts(raw).length`.
fn intl_accounts_count(raw: &str) -> usize {
    let Ok(serde_json::Value::Array(list)) = serde_json::from_str::<serde_json::Value>(raw) else { return 0 };
    list.iter()
        .filter(|a| ["currency", "bankName", "accountHolder", "accountNumber"].iter().all(|k| a.get(k).is_some_and(serde_json::Value::is_string)))
        .count()
}

/// Each factory's `validateConfig` + `create`, keeping what checkout reads.
fn create(id: &'static str, c: &Cfg) -> Option<Prov> {
    let p = |label, mode, cp, paypal, staff, tester| Prov { id, label, mode, charges_presentment: cp, offers_paypal: paypal, staff_only: staff, tester };
    match id {
        "cod" => Some(p("Cash on delivery", None, false, false, false, false)),
        "manual" => manual_ok(c).then(|| p("UPI or bank transfer to the shop", None, true, false, false, false)),
        "razorpay" | "razorpay_upi" => {
            let oauth = nonempty(c, "accessToken");
            if !f(c, "keyId").is_some_and(|k| k.starts_with("rzp_")) || (!oauth && !nonempty(c, "keySecret")) || !nonempty(c, "webhookSecret") {
                return None;
            }
            let paypal = f(c, "enablePaypal") == Some("true");
            let mode = razorpay_mode(f(c, "keyId"));
            Some(if id == "razorpay" {
                p("UPI, cards, netbanking (Razorpay)", mode, true, paypal, false, true)
            } else {
                p("UPI — confirmed automatically", mode, false, paypal, false, true)
            })
        }
        "cashfree" => (nonempty(c, "appId") && nonempty(c, "secretKey")).then(|| p("UPI, cards, netbanking (Cashfree)", Some(mode_of(c)), false, false, false, true)),
        "decentro" => (trimmed(c, "clientId") && trimmed(c, "clientSecret") && trimmed(c, "consumerUrn")).then(|| p("UPI (Decentro)", Some(mode_of(c)), false, false, false, true)),
        "snapmint" => (trimmed(c, "merchantId") && nonempty(c, "merchantKey") && nonempty(c, "merchantToken"))
            .then(|| p("Snapmint · EMI on UPI & cards, no credit card needed", Some(mode_of(c)), false, false, false, true)),
        "velocity" => {
            if !trimmed(c, "merchantId") || !trimmed(c, "apiKey") || !nonempty(c, "apiSecret") || !nonempty(c, "webhookSecret") {
                return None;
            }
            if f(c, "emiType").is_some_and(|t| !t.is_empty() && !matches!(t, "pay_in_3" | "pay_in_4" | "pay_in_6")) {
                return None;
            }
            let (Some(min), Some(max)) = (order_limit_rupees(f(c, "minOrderRupees")), order_limit_rupees(f(c, "maxOrderRupees"))) else { return None };
            if let (Some(a), Some(b)) = (min, max) {
                if a > 0 && b > 0 && a > b {
                    return None;
                }
            }
            Some(p("Velocity · Pay later in easy parts", Some(mode_of(c)), false, false, true, true))
        }
        _ => None,
    }
}

/// The settings pieces read here, from the parsed `J`.
pub struct Settings {
    pub j: J,
}

impl Settings {
    fn strings(&self, k: &str) -> Vec<String> {
        match self.j.get(k) {
            Some(J::Arr(a)) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
            _ => vec![],
        }
    }
    fn enabled(&self) -> Vec<String> {
        self.strings("enabled")
    }
    fn inactive(&self, id: &str) -> bool {
        matches!(self.j.get("inactive"), Some(J::Obj(m)) if m.iter().any(|(k, _)| k == id))
    }
    /// `settings.providers` (as stored: secrets still sealed).
    fn raw_providers(&self) -> Vec<(String, Cfg)> {
        match self.j.get("providers") {
            Some(J::Obj(p)) => p
                .iter()
                .map(|(id, c)| {
                    let m = match c {
                        J::Obj(kv) => kv.iter().filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string()))).collect(),
                        _ => HashMap::new(),
                    };
                    (id.clone(), m)
                })
                .collect(),
            _ => vec![],
        }
    }
    fn raw_provider(&self, id: &str) -> Option<Cfg> {
        self.raw_providers().into_iter().find(|(k, _)| k == id).map(|(_, c)| c)
    }
    fn adjustment(&self, id: &str) -> Option<J> {
        self.j.get("adjustments").and_then(|a| a.get(id)).cloned()
    }
    /// `checkoutMethodsOf`.
    fn checkout_methods(&self) -> Vec<(String, bool)> {
        const DEFAULTS: [(&str, bool); 6] = [("upi", true), ("card", true), ("netbanking", true), ("wallet", false), ("emi", false), ("cod", false)];
        let saved: Vec<(String, bool)> = match self.j.get("methods") {
            Some(J::Arr(a)) => a
                .iter()
                .filter_map(|m| Some((m.get("id")?.as_str()?.to_string(), matches!(m.get("on"), Some(J::Bool(true))))))
                .collect(),
            _ => vec![],
        };
        if saved.is_empty() {
            let enabled = self.enabled();
            let emi = self.raw_provider("razorpay").is_some_and(|c| f(&c, "enableEmi") == Some("true"));
            return DEFAULTS
                .iter()
                .map(|(id, on)| {
                    let on = match *id {
                        "cod" => enabled.iter().any(|e| e == "cod"),
                        "emi" => emi,
                        _ => *on,
                    };
                    (id.to_string(), on)
                })
                .collect();
        }
        let mut out: Vec<(String, bool)> = vec![];
        for (id, on) in saved {
            if !out.iter().any(|(x, _)| *x == id) {
                out.push((id, on));
            }
        }
        for (id, _) in DEFAULTS {
            if !out.iter().any(|(x, _)| x == id) {
                out.push((id.to_string(), false));
            }
        }
        out
    }
    fn routing(&self) -> Option<&J> {
        self.j.get("routing")
    }
    /// `activeGatewaysOf`.
    fn active_gateways(&self) -> Vec<String> {
        let on: Vec<String> = self.enabled().into_iter().filter(|id| is_gateway(id) && !self.inactive(id)).collect();
        let Some(r) = self.routing() else { return on };
        let order: Vec<String> = match r.get("order") {
            Some(J::Arr(a)) => a.iter().filter_map(|x| x.as_str().map(String::from)).filter(|id| on.contains(id)).collect(),
            _ => vec![],
        };
        let rest: Vec<String> = on.iter().filter(|id| !order.contains(id)).cloned().collect();
        [order, rest].concat()
    }
    /// `methodsForGateway`.
    pub(crate) fn methods_for_gateway(&self, gateway: &str, supports: &dyn Fn(&str) -> Option<&'static [&'static str]>) -> Option<Vec<&'static str>> {
        let saved_methods = matches!(self.j.get("methods"), Some(J::Arr(a)) if !a.is_empty());
        if self.routing().is_none() && !saved_methods {
            return None;
        }
        let active = self.active_gateways();
        let can_take = |g: &str, m: &str| supports(g).is_none_or(|l| l.contains(&m));
        let route = |m: &str| -> Option<String> {
            let picked = self.routing().and_then(|r| r.get("methods")).and_then(|ms| ms.get(m)).and_then(J::as_str);
            if let Some(p) = picked {
                if active.iter().any(|a| a == p) && can_take(p, m) {
                    return Some(p.to_string());
                }
            }
            active.iter().find(|g| can_take(g, m)).cloned()
        };
        let on = self.checkout_methods();
        Some(
            on.iter()
                .filter(|(id, on)| *on && ONLINE.contains(&id.as_str()))
                .filter_map(|(id, _)| ONLINE.iter().find(|o| **o == id.as_str()).copied())
                .filter(|m| route(m).as_deref() == Some(gateway))
                .collect(),
        )
    }
    fn manual_rows_on(&self, id: &str) -> bool {
        match self.j.get("manualRows").and_then(|r| r.get(id)).and_then(|r| r.get("on")) {
            Some(J::Bool(b)) => *b,
            _ => true,
        }
    }
    fn intl_live(&self) -> bool {
        let Some(b) = self.j.get("intlBank") else { return false };
        matches!(b.get("on"), Some(J::Bool(true))) && matches!(b.get("accounts"), Some(J::Arr(a)) if !a.is_empty())
    }
    /// `intlBankAccountFor(intl, currency)` exists.
    fn intl_account_for(&self, currency: &str) -> bool {
        let Some(b) = self.j.get("intlBank") else { return false };
        if !matches!(b.get("on"), Some(J::Bool(true))) || currency == "INR" {
            return false;
        }
        matches!(b.get("accounts"), Some(J::Arr(a)) if a.iter().any(|x| x.get("currency").and_then(J::as_str) == Some(currency)))
    }
}

/// `manualRowReady`.
fn manual_row_ready(id: &str, c: Option<&Cfg>) -> bool {
    let has = |k: &str| c.and_then(|c| f(c, k)).is_some_and(|v| !js_trim(v).is_empty());
    if id == "upi" {
        has("upiId") && has("payeeName")
    } else {
        has("bankName") && has("accountName") && has("accountNumber") && has("ifsc")
    }
}

/// `manualConfigForCheckout` as far as the factory's checks see it (rows off drop their keys,
/// the accounts abroad ride along when on).
fn manual_for_checkout(cfg: &Cfg, s: &Settings) -> Cfg {
    let mut out = cfg.clone();
    out.remove("intlAccounts");
    if s.intl_live() {
        let n = match s.j.get("intlBank").and_then(|b| b.get("accounts")) {
            Some(J::Arr(a)) => a.len(),
            _ => 0,
        };
        // The parsed accounts always carry the four strings `parseIntlAccounts` wants.
        out.insert("intlAccounts".into(), serde_json::Value::Array(vec![serde_json::json!({"currency":"X","bankName":"x","accountHolder":"x","accountNumber":"x"}); n]).to_string());
    }
    for (id, keys) in [("upi", &["upiId", "payeeName"][..]), ("bank", &["bankName", "accountName", "accountNumber", "ifsc"][..])] {
        if !s.manual_rows_on(id) {
            for k in keys {
                out.remove(*k);
            }
        }
    }
    out
}

/// `tokenRefreshDue` (7 days before the access token runs out; an unreadable date is due).
fn token_refresh_due(expires_at: Option<&str>, now_ms: i64) -> bool {
    let Some(t) = expires_at.and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok()) else { return true };
    t.timestamp_millis() - now_ms < 7 * 24 * 60 * 60 * 1000
}

fn credential_gateway(id: &str) -> &str {
    if id.starts_with("razorpay") {
        "razorpay"
    } else {
        id
    }
}

/// Everything the answer is made from, read from the database.
pub struct Inputs {
    pub payments: Option<serde_json::Value>,
    pub installed: Vec<String>,
    /// `payment_gateway_health` rows with `unhealthy_since`: (gateway, re-test due now).
    pub unhealthy: Vec<(String, bool)>,
    pub session_cookie: bool,
    pub now_ms: i64,
}

/// `storeCheckoutMethods(tx, storeId, { currency, staff })` on read inputs.
pub fn checkout_methods(inp: &Inputs, currency: Option<&str>, secret: &str) -> Methods {
    let s = Settings { j: parse_payment_settings(inp.payments.as_ref()) };
    let registry: Vec<&Factory> = FACTORIES.iter().filter(|f| f.plugin == "core" || inp.installed.iter().any(|i| i == f.plugin)).collect();
    // `decryptProviderSettings`: every stored secret opened; one no key opens throws.
    let mut saved: HashMap<String, Cfg> = HashMap::new();
    for (id, cfg) in s.raw_providers() {
        let mut m = HashMap::new();
        for (k, v) in cfg {
            let plain = if secrets::is_encrypted(&v) {
                match secrets::decrypt(&v, secret, &[]) {
                    Ok(p) => p,
                    Err(_) => return Methods::Fallback("payment key not readable"),
                }
            } else {
                v
            };
            m.insert(k, plain);
        }
        saved.insert(id, m);
    }
    // `refreshPaymentCredentials`: Razorpay's OAuth token renewal (a call out, then a write).
    if registry.iter().any(|f| f.id == "razorpay") {
        if let Some(r) = saved.get("razorpay") {
            if nonempty(r, "accessToken") && nonempty(r, "refreshToken") && token_refresh_due(f(r, "accessExpiresAt"), inp.now_ms) {
                return Methods::Fallback("payment token refresh due");
            }
        }
    }
    // `resolvePaymentProviders`.
    let mut providers: Vec<Prov> = vec![];
    for id in s.enabled() {
        let fac = registry.iter().find(|f| f.id == id);
        if s.inactive(fac.and_then(|f| f.credentials_from).unwrap_or(&id)) {
            continue;
        }
        let Some(fac) = fac else { continue };
        let mut cfg: Cfg = HashMap::new();
        if let Some(from) = fac.credentials_from {
            cfg.extend(saved.get(from).cloned().unwrap_or_default());
        }
        cfg.extend(saved.get(fac.id).cloned().unwrap_or_default());
        let cfg = if fac.id == "manual" { manual_for_checkout(&cfg, &s) } else { cfg };
        if let Some(p) = create(fac.id, &cfg) {
            providers.push(p);
        }
    }
    // `providersForBuyer`: a shopper never sees a staff-only sandbox; only a staff session does.
    if providers.iter().any(Prov::staff_only_now) {
        if inp.session_cookie {
            return Methods::Fallback("staff-only gateway and a session");
        }
        providers.retain(|p| !p.staff_only_now());
    }
    // `hiddenGateways`.
    let mut hidden: Vec<String> = vec![];
    for (gateway, due) in &inp.unhealthy {
        let tester = providers.iter().any(|p| p.tester && (p.id == gateway || credential_gateway(p.id) == gateway));
        if tester && *due {
            return Methods::Fallback("gateway key check due");
        }
        hidden.push(gateway.clone());
    }
    let is_hidden = |id: &str| hidden.iter().any(|h| h == credential_gateway(id));
    let supports = |g: &str| registry.iter().find(|f| f.id == g).and_then(|f| f.methods);
    let currency = currency.map(str::to_uppercase).filter(|c| !c.is_empty());
    let mut out: Vec<J> = vec![];
    if let Some(cur) = currency.filter(|c| c != "INR") {
        // `methodsAbroad`.
        for p in &providers {
            if is_hidden(p.id) || !p.charges_presentment {
                continue;
            }
            if p.id == "manual" {
                if !s.intl_account_for(&cur) {
                    continue;
                }
                out.push(J::Obj(vec![
                    ("id".into(), J::Str(p.id.into())),
                    ("label".into(), J::Str(p.label.into())),
                    ("manualKinds".into(), J::Arr(vec![])),
                    ("abroad".into(), J::Obj(vec![("currency".into(), J::Str(cur.clone()))])),
                ]));
                continue;
            }
            if !is_gateway(p.id) {
                continue;
            }
            let mut o = vec![("id".into(), J::Str(p.id.into())), ("label".into(), J::Str(p.label.into()))];
            if let Some(a) = s.adjustment(p.id) {
                o.push(("adjustment".into(), a));
            }
            o.push(("methods".into(), J::Arr(vec![J::Str("card".into())])));
            if p.mode == Some("test") {
                o.push(("test".into(), J::Bool(true)));
            }
            o.push(("abroad".into(), J::Obj(vec![("currency".into(), J::Str(cur.clone())), ("paypal".into(), J::Bool(p.offers_paypal))])));
            out.push(J::Obj(o));
        }
        return Methods::Answer(J::Arr(out));
    }
    let manual_raw = s.raw_provider("manual");
    for p in &providers {
        if is_hidden(p.id) {
            continue;
        }
        let methods = if is_gateway(p.id) { s.methods_for_gateway(p.id, &supports) } else { None };
        if methods.as_ref().is_some_and(Vec::is_empty) {
            continue;
        }
        let manual_kinds: Option<Vec<&str>> =
            (p.id == "manual").then(|| ["upi", "bank"].into_iter().filter(|k| s.manual_rows_on(k) && manual_row_ready(k, manual_raw.as_ref())).collect());
        if manual_kinds.as_ref().is_some_and(Vec::is_empty) {
            continue;
        }
        let mut o = vec![("id".into(), J::Str(p.id.into())), ("label".into(), J::Str(p.label.into()))];
        if let Some(a) = s.adjustment(p.id) {
            o.push(("adjustment".into(), a));
        }
        if let Some(m) = methods {
            o.push(("methods".into(), J::Arr(m.into_iter().map(|x| J::Str(x.into())).collect())));
        }
        if p.mode == Some("test") {
            o.push(("test".into(), J::Bool(true)));
        }
        if let Some(k) = manual_kinds {
            o.push(("manualKinds".into(), J::Arr(k.into_iter().map(|x| J::Str(x.into())).collect())));
        }
        // `lenderLimitsOf`: Velocity's own order limits, from the stored settings.
        if p.id == "velocity" {
            let v = s.raw_provider("velocity");
            let min = rupees_field_paise(v.as_ref().and_then(|c| f(c, "minOrderRupees")));
            let max = rupees_field_paise(v.as_ref().and_then(|c| f(c, "maxOrderRupees")));
            if min.is_some() || max.is_some() {
                let n = |x: Option<i64>| x.map_or(J::Null, |v| J::Num(v as f64));
                o.push(("limits".into(), J::Obj(vec![("minPaise".into(), n(min)), ("maxPaise".into(), n(max))])));
            }
        }
        out.push(J::Obj(o));
    }
    Methods::Answer(J::Arr(out))
}

/// Read the inputs for `checkout_methods` in the store's transaction.
pub async fn read_inputs(tx: &WTx<'_>, store: Uuid, session_cookie: bool) -> Result<Inputs, AnyErr> {
    let rows = tx.query("select payments, apps, (extract(epoch from now()) * 1000)::int8 from store where id = $1", &[&store]).await?;
    let (payments, apps, now_ms): (Option<serde_json::Value>, Option<serde_json::Value>, i64) = match rows.first() {
        Some(r) => (r.get(0), r.get(1), r.get(2)),
        None => (None, None, crate::platform::now_ms() as i64),
    };
    let installed = apps.as_ref().map(crate::webhooks_pay::providers::installed_apps).unwrap_or_default();
    let unhealthy = tx
        .query(
            "select gateway, (retest_after is null or retest_after <= now()) from payment_gateway_health \
             where store_id = $1 and unhealthy_since is not null",
            &[&store],
        )
        .await?
        .iter()
        .map(|r| (r.get::<_, String>(0), r.get::<_, bool>(1)))
        .collect();
    Ok(Inputs { payments, installed, unhealthy, session_cookie, now_ms })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn inp(payments: serde_json::Value, installed: &[&str]) -> Inputs {
        Inputs { payments: Some(payments), installed: installed.iter().map(|s| s.to_string()).collect(), unhealthy: vec![], session_cookie: false, now_ms: 1_800_000_000_000 }
    }
    fn answer(m: Methods) -> String {
        match m {
            Methods::Answer(j) => j.stringify(),
            Methods::Fallback(w) => format!("FALLBACK {w}"),
        }
    }
    const RZP: &str = "rzp_test_abc";

    #[test]
    fn defaults_cod_only() {
        assert_eq!(answer(checkout_methods(&inp(json!(null), &[]), None, "s")), r#"[{"id":"cod","label":"Cash on delivery"}]"#);
        // A blob the schema refuses reads as the defaults.
        assert_eq!(answer(checkout_methods(&inp(json!({"enabled":["manual"],"expireUnpaidAfterMinutes":-1}), &[]), None, "s")), r#"[{"id":"cod","label":"Cash on delivery"}]"#);
    }

    #[test]
    fn gateway_methods_manual_rows_and_adjustments() {
        let p = json!({
            "enabled": ["razorpay", "manual", "cod"],
            "providers": {
                "razorpay": {"keyId": RZP, "keySecret": "x", "webhookSecret": "w"},
                "manual": {"upiId": "shop@hdfc", "payeeName": "Shop", "bankName": "HDFC"}
            },
            "adjustments": {"manual": {"type": "percent", "value": -200, "label": "UPI discount"}},
            "methods": [{"id": "card", "on": true}, {"id": "upi", "on": true}, {"id": "cod", "on": true}]
        });
        assert_eq!(
            answer(checkout_methods(&inp(p.clone(), &["razorpay"]), None, "s")),
            r#"[{"id":"razorpay","label":"UPI, cards, netbanking (Razorpay)","methods":["card","upi"],"test":true},{"id":"manual","label":"UPI or bank transfer to the shop","adjustment":{"type":"percent","value":-200,"label":"UPI discount"},"manualKinds":["upi"]},{"id":"cod","label":"Cash on delivery"}]"#
        );
        // Razorpay's app not installed: no provider for it.
        assert_eq!(
            answer(checkout_methods(&inp(p.clone(), &[]), None, "s")),
            r#"[{"id":"manual","label":"UPI or bank transfer to the shop","adjustment":{"type":"percent","value":-200,"label":"UPI discount"},"manualKinds":["upi"]},{"id":"cod","label":"Cash on delivery"}]"#
        );
        // Switched off.
        let mut off = p.clone();
        off["inactive"] = json!({"razorpay": ["razorpay"]});
        assert!(!answer(checkout_methods(&inp(off, &["razorpay"]), None, "s")).contains("razorpay"));
    }

    #[test]
    fn routing_two_gateways() {
        let p = json!({
            "enabled": ["razorpay", "cashfree"],
            "providers": {
                "razorpay": {"keyId": "rzp_live_x", "keySecret": "x", "webhookSecret": "w"},
                "cashfree": {"appId": "a", "secretKey": "b", "mode": "live"}
            },
            "routing": {"order": ["cashfree", "razorpay"], "methods": {"card": "razorpay"}}
        });
        assert_eq!(
            answer(checkout_methods(&inp(p, &["razorpay", "cashfree"]), None, "s")),
            r#"[{"id":"razorpay","label":"UPI, cards, netbanking (Razorpay)","methods":["card"]},{"id":"cashfree","label":"UPI, cards, netbanking (Cashfree)","methods":["upi","netbanking"]}]"#
        );
    }

    #[test]
    fn hidden_staff_only_refresh_and_abroad() {
        let base = json!({
            "enabled": ["razorpay", "velocity", "manual"],
            "providers": {
                "razorpay": {"keyId": RZP, "keySecret": "x", "webhookSecret": "w", "enablePaypal": "true"},
                "velocity": {"merchantId": "m", "apiKey": "k", "apiSecret": "s", "webhookSecret": "w", "mode": "live", "minOrderRupees": "1,000"},
                "manual": {"upiId": "shop@hdfc", "payeeName": "Shop"}
            },
            "intlBank": {"on": true, "accounts": [{"currency": "usd", "bankName": "B", "accountHolder": "H", "accountNumber": "1"}]}
        });
        let all = answer(checkout_methods(&inp(base.clone(), &["razorpay", "velocity"]), None, "s"));
        assert!(all.contains(r#"{"id":"velocity","label":"Velocity · Pay later in easy parts","limits":{"minPaise":100000,"maxPaise":null}}"#), "{all}");
        // Abroad: Razorpay cards (+ PayPal) and the shop's dollar account.
        assert_eq!(
            answer(checkout_methods(&inp(base.clone(), &["razorpay", "velocity"]), Some("usd"), "s")),
            r#"[{"id":"razorpay","label":"UPI, cards, netbanking (Razorpay)","methods":["card"],"test":true,"abroad":{"currency":"USD","paypal":true}},{"id":"manual","label":"UPI or bank transfer to the shop","manualKinds":[],"abroad":{"currency":"USD"}}]"#
        );
        // An unhealthy gateway: hidden in its cool-down, handed back once its check is due.
        let mut i = inp(base.clone(), &["razorpay", "velocity"]);
        i.unhealthy = vec![("razorpay".into(), false)];
        assert!(!answer(checkout_methods(&i, None, "s")).contains("\"razorpay\""));
        i.unhealthy = vec![("razorpay".into(), true)];
        assert_eq!(answer(checkout_methods(&i, None, "s")), "FALLBACK gateway key check due");
        // Velocity on sandbox keys: left out for a guest; a session hands back.
        let mut t = base.clone();
        t["providers"]["velocity"]["mode"] = json!("test");
        assert!(!answer(checkout_methods(&inp(t.clone(), &["razorpay", "velocity"]), None, "s")).contains("velocity"));
        let mut i = inp(t, &["razorpay", "velocity"]);
        i.session_cookie = true;
        assert_eq!(answer(checkout_methods(&i, None, "s")), "FALLBACK staff-only gateway and a session");
        // OAuth token due for renewal.
        let mut o = base.clone();
        o["providers"]["razorpay"]["accessToken"] = json!("t");
        o["providers"]["razorpay"]["refreshToken"] = json!("r");
        o["providers"]["razorpay"]["accessExpiresAt"] = json!("2027-01-02T00:00:00.000Z");
        assert_eq!(answer(checkout_methods(&inp(o.clone(), &["razorpay"]), None, "s")), "FALLBACK payment token refresh due");
        o["providers"]["razorpay"]["accessExpiresAt"] = json!("2027-06-01T00:00:00.000Z");
        assert!(answer(checkout_methods(&inp(o, &["razorpay"]), None, "s")).starts_with("[{\"id\":\"razorpay\""));
    }

    #[test]
    fn manual_checks() {
        let c = |pairs: &[(&str, &str)]| pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect::<Cfg>();
        assert!(manual_ok(&c(&[("upiId", " a@b "), ("payeeName", "x")])));
        assert!(!manual_ok(&c(&[("upiId", "ab"), ("payeeName", "x")])));
        assert!(manual_ok(&c(&[("bankName", "b"), ("accountName", "a"), ("accountNumber", "1"), ("ifsc", "hdfc0001234")])));
        assert!(!manual_ok(&c(&[("bankName", "b"), ("accountName", "a"), ("accountNumber", "1"), ("ifsc", "HDFC1001234")])));
        assert!(!manual_ok(&c(&[("note", "hi")])));
    }
}
