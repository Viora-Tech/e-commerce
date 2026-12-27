//! Settings › Payments, the pure parts (packages/core/src/payments/{methods,modes,routing,
//! manual-rows,capture}.ts) and the read/write of `store.payments` the payments services share
//! (payments-setup.service.ts `loadSettings`/`writeSettings`), plus each payment factory's
//! `validateConfig` and the per-store "Test connection" rate limit.
//!
//! The settings are handled as JSON (`parsePaymentSettings` output). `writeSettings` is
//! `presentProviderSettings` (secrets masked) → the change → `prepareProviderSettings` (masked
//! secrets mean "unchanged", every enabled provider validated, secrets encrypted with
//! crate::crypto), all through `kit_batch15::prepare_providers`. Anything unsure hands back.
use super::{exec_c, query_opt_c, R};
use crate::redis::Reply;
use crate::rpc::{Out, RpcError};
use crate::Ctx;
use serde_json::{json, Map, Value};
use std::sync::atomic::{AtomicU64, Ordering};

pub(super) fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

pub(super) fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// `GATEWAY_PROVIDER_IDS`.
pub(super) const GATEWAYS: [&str; 2] = ["razorpay", "cashfree"];
/// `ONLINE_METHOD_IDS`.
pub(super) const ONLINE: [&str; 5] = ["upi", "card", "netbanking", "wallet", "emi"];
/// `MODE_FIELD_GATEWAYS`: the key set says test or live in a `mode` field.
pub(super) const MODE_FIELD: [&str; 4] = ["cashfree", "decentro", "snapmint", "velocity"];
/// `DEFAULT_CHECKOUT_METHODS`.
const DEFAULT_METHODS: [(&str, bool); 6] = [("upi", true), ("card", true), ("netbanking", true), ("wallet", false), ("emi", false), ("cod", false)];

pub(super) fn is_gateway(id: &str) -> bool {
    GATEWAYS.contains(&id)
}

fn is_online(id: &str) -> bool {
    ONLINE.contains(&id)
}

/// JS truthiness of a provider config value (configs hold strings).
fn truthy(v: &Value) -> bool {
    match v {
        Value::String(s) => !s.is_empty(),
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        _ => true,
    }
}

fn sv<'a>(cfg: &'a Value, k: &str) -> Option<&'a str> {
    cfg.get(k).and_then(Value::as_str)
}

/// `hasValues(cfg)`.
pub(super) fn has_values(cfg: Option<&Value>) -> bool {
    cfg.and_then(Value::as_object).is_some_and(|m| m.values().any(truthy))
}

/// `keySetMode(cfg)`.
pub(super) fn key_set_mode(cfg: Option<&Value>) -> Option<&'static str> {
    if !has_values(cfg) {
        return None;
    }
    let cfg = cfg?;
    let key = sv(cfg, "keyId").unwrap_or("");
    if key.starts_with("rzp_test_") {
        return Some("test");
    }
    if key.starts_with("rzp_live_") {
        return Some("live");
    }
    if let Some(m) = cfg.get("mode").filter(|m| !m.is_null()) {
        if m.as_str() != Some("") {
            return Some(if m.as_str() == Some("live") { "live" } else { "test" });
        }
    }
    match sv(cfg, "oauthMode") {
        Some("test") => return Some("test"),
        Some("live") => return Some("live"),
        _ => {}
    }
    if cfg.get("appId").is_some_and(truthy) || cfg.get("clientId").is_some_and(truthy) {
        return Some("test");
    }
    None
}

pub(super) struct KeySets {
    pub active: Option<&'static str>,
    pub test: Option<Value>,
    pub live: Option<Value>,
}

impl KeySets {
    pub fn get(&self, mode: &str) -> Option<&Value> {
        if mode == "test" {
            self.test.as_ref()
        } else {
            self.live.as_ref()
        }
    }
}

/// `gatewayKeySets(providers, id)`.
pub(super) fn key_sets(p: &Map<String, Value>, id: &str) -> KeySets {
    let current = p.get(id).filter(|c| has_values(Some(c)));
    let active = current.map(|c| key_set_mode(Some(c)).unwrap_or("live"));
    let slot = |mode: &str| -> Option<Value> {
        if active == Some(mode) {
            return current.cloned();
        }
        p.get(&format!("{id}~{mode}")).filter(|c| has_values(Some(c))).cloned()
    };
    KeySets { active, test: slot("test"), live: slot("live") }
}

/// `withKeySet(providers, id, mode, cfg)`: (providers, inUse).
pub(super) fn with_key_set(p: &Map<String, Value>, id: &str, mode: &str, cfg: Value) -> (Map<String, Value>, bool) {
    let active = key_sets(p, id).active;
    let mut next = p.clone();
    if active.is_none() || active == Some(mode) {
        next.insert(id.to_string(), cfg);
        next.shift_remove(&format!("{id}~{mode}"));
        return (next, true);
    }
    next.insert(format!("{id}~{mode}"), cfg);
    (next, false)
}

/// `switchKeySet(providers, id, to)`; None: no keys for `to`.
pub(super) fn switch_key_set(p: &Map<String, Value>, id: &str, to: &str) -> Option<Map<String, Value>> {
    let sets = key_sets(p, id);
    if sets.active == Some(to) {
        return Some(p.clone());
    }
    let incoming = sets.get(to)?.clone();
    let mut next = p.clone();
    next.insert(id.to_string(), incoming);
    next.shift_remove(&format!("{id}~{to}"));
    if let Some(out) = p.get(id).filter(|c| has_values(Some(c))) {
        let other = if to == "test" { "live" } else { "test" };
        next.insert(format!("{id}~{other}"), out.clone());
    }
    Some(next)
}

pub(super) fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

pub(super) fn enabled_of(s: &Value) -> Vec<String> {
    strings(s.get("enabled"))
}

pub(super) fn providers_of(s: &Value) -> Map<String, Value> {
    s.get("providers").and_then(Value::as_object).cloned().unwrap_or_default()
}

/// `isGatewayInactive(s, id)`.
pub(super) fn is_inactive(s: &Value, id: &str) -> bool {
    s.get("inactive").and_then(Value::as_object).is_some_and(|m| m.contains_key(id))
}

pub(super) type Methods = Vec<(String, bool)>;

fn methods_from(v: Option<&Value>) -> Methods {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|m| Some((m.get("id")?.as_str()?.to_string(), m.get("on")?.as_bool()?))).collect())
        .unwrap_or_default()
}

pub(super) fn methods_value(m: &Methods) -> Value {
    Value::Array(m.iter().map(|(id, on)| json!({ "id": id, "on": on })).collect())
}

/// `checkoutMethodsOf(settings)` (settings with the `methods` given, when Some).
pub(super) fn checkout_methods(s: &Value) -> Methods {
    let saved = methods_from(s.get("methods"));
    if saved.is_empty() {
        let enabled = enabled_of(s);
        let emi = s.pointer("/providers/razorpay/enableEmi").and_then(Value::as_str) == Some("true");
        return DEFAULT_METHODS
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
    let mut out: Methods = Vec::new();
    for (id, on) in saved {
        if out.iter().any(|(x, _)| *x == id) {
            continue;
        }
        out.push((id, on));
    }
    for (id, _) in DEFAULT_METHODS {
        if !out.iter().any(|(x, _)| x == id) {
            out.push((id.to_string(), false));
        }
    }
    out
}

/// `onlineMethodsOn(methods)`.
pub(super) fn online_on(m: &Methods) -> Vec<String> {
    m.iter().filter(|(id, on)| *on && is_online(id)).map(|(id, _)| id.clone()).collect()
}

/// `enabledForMethods(enabled, methods, gateway)`.
pub(super) fn enabled_for_methods(enabled: &[String], methods: &Methods, gateway: Option<&str>) -> Vec<String> {
    let any_online = !online_on(methods).is_empty();
    let cod_on = methods.iter().any(|(id, on)| id == "cod" && *on);
    let mut head: Vec<String> = Vec::new();
    for (id, on) in methods {
        if !on {
            continue;
        }
        if let Some(g) = gateway {
            if is_online(id) && any_online && !head.iter().any(|h| h == g) {
                head.push(g.to_string());
            }
        }
        if id == "cod" && cod_on {
            head.push("cod".into());
        }
    }
    let rest = enabled.iter().filter(|id| *id != "cod" && Some(id.as_str()) != gateway).cloned();
    head.extend(rest);
    head
}

/// `enabledForGateways(enabled, methods, gateways)`.
pub(super) fn enabled_for_gateways(enabled: &[String], methods: &Methods, gateways: &[String]) -> Vec<String> {
    let any_online = !online_on(methods).is_empty();
    let mut head: Vec<String> = Vec::new();
    for (id, on) in methods {
        if !on {
            continue;
        }
        if id != "cod" && any_online && !gateways.iter().any(|g| head.contains(g)) {
            head.extend(gateways.iter().cloned());
        }
        if id == "cod" {
            head.push("cod".into());
        }
    }
    head.extend(enabled.iter().filter(|id| *id != "cod" && !is_gateway(id)).cloned());
    head
}

fn routing_order(s: &Value) -> Option<Vec<String>> {
    s.get("routing").filter(|r| r.is_object()).map(|r| strings(r.get("order")))
}

/// `deactivateGateway(s, id, family)`.
pub(super) fn deactivate(s: &mut Value, id: &str, family: &[String]) {
    let enabled = enabled_of(s);
    let member = |x: &String| x == id || family.contains(x);
    let was_on: Vec<String> = enabled.iter().filter(|x| member(x)).cloned().collect();
    let kept: Vec<String> = enabled.iter().filter(|x| !member(x)).cloned().collect();
    let mut inactive = s.get("inactive").and_then(Value::as_object).cloned().unwrap_or_default();
    inactive.insert(id.to_string(), json!(if was_on.is_empty() { vec![id.to_string()] } else { was_on }));
    s["enabled"] = json!(kept);
    s["inactive"] = Value::Object(inactive);
    if let Some(order) = routing_order(s) {
        let order: Vec<String> = order.into_iter().filter(|x| x != id).collect();
        s["routing"]["order"] = json!(order);
    }
}

/// `activateGateway(s, id, methods)`.
pub(super) fn activate(s: &mut Value, id: &str, methods: &Methods) {
    let enabled = enabled_of(s);
    let mut inactive = s.get("inactive").and_then(Value::as_object).cloned().unwrap_or_default();
    let restore = inactive.get(id).map(|v| strings(Some(v))).unwrap_or_else(|| vec![id.to_string()]);
    inactive.shift_remove(id);
    if !is_gateway(id) {
        let mut next = enabled.clone();
        next.extend(restore.into_iter().filter(|x| !enabled.contains(x)));
        s["enabled"] = json!(next);
        s["inactive"] = Value::Object(inactive);
        return;
    }
    if let Some(order) = routing_order(s) {
        let order: Vec<String> = if order.iter().any(|x| x == id) { order } else { order.into_iter().chain([id.to_string()]).collect() };
        let mut all = enabled.clone();
        all.extend(restore.into_iter().filter(|x| !enabled.contains(x) && !is_gateway(x)));
        let gateways: Vec<String> = order.iter().filter(|x| *x == id || enabled.contains(x)).cloned().collect();
        s["routing"]["order"] = json!(order);
        s["enabled"] = json!(enabled_for_gateways(&all, methods, &gateways));
        s["inactive"] = Value::Object(inactive);
        return;
    }
    for other in &enabled {
        if is_gateway(other) && other != id {
            inactive.insert(other.clone(), json!([other]));
        }
    }
    let kept: Vec<String> = enabled.iter().filter(|x| !is_gateway(x) || *x == id).cloned().collect();
    let mut all = kept.clone();
    all.extend(restore.into_iter().filter(|x| x != id && !kept.contains(x)));
    s["enabled"] = json!(enabled_for_methods(&all, methods, Some(id)));
    s["inactive"] = Value::Object(inactive);
}

/// `manualRowReady(id, cfg)`.
pub(super) fn manual_row_ready(id: &str, cfg: &Value) -> bool {
    let has = |k: &str| sv(cfg, k).is_some_and(|v| !super::input::js_trim(v).is_empty());
    if id == "upi" {
        has("upiId") && has("payeeName")
    } else {
        has("bankName") && has("accountName") && has("accountNumber") && has("ifsc")
    }
}

/// `manualRowOn(rows, id)`.
pub(super) fn manual_row_on(rows: Option<&Value>, id: &str) -> bool {
    rows.and_then(|r| r.get(id)).and_then(|r| r.get("on")).and_then(Value::as_bool).unwrap_or(true)
}

/// `anyManualRowLive(cfg, rows, intl)`.
pub(super) fn any_manual_row_live(cfg: &Value, rows: Option<&Value>, intl: Option<&Value>) -> bool {
    let intl_live = intl.is_some_and(|i| i.get("on").and_then(Value::as_bool) == Some(true) && i.get("accounts").and_then(Value::as_array).is_some_and(|a| !a.is_empty()));
    intl_live || ["upi", "bank"].iter().any(|id| manual_row_on(rows, id) && manual_row_ready(id, cfg))
}

/// The gateway and the methods on its keys (`gatewayFamily`), from the store's registry.
pub(super) fn family(reg: &[&Value], id: &str) -> Vec<String> {
    reg.iter()
        .filter(|f| f["id"] == id || f.get("credentialsFrom").and_then(Value::as_str) == Some(id))
        .filter_map(|f| f["id"].as_str().map(String::from))
        .collect()
}

pub(super) fn in_registry(reg: &[&Value], id: &str) -> bool {
    reg.iter().any(|f| f["id"] == id)
}

// ---- validateConfig -----------------------------------------------------------------------------

/// Each payment factory's `validateConfig(raw)` errors (empty: valid). A non-text value hands
/// back; so does non-ASCII text for Velocity and manual, whose regex and case rules stay with TS.
/// Razorpay, Cashfree, Decentro and Snapmint read any text (JS `trim` via `input::js_trim`), so
/// a config built from a gateway's answer (Connect Razorpay) is judged without a hand-back.
pub(super) fn payment_errors(id: &str, r: &Map<String, Value>) -> R<Vec<String>> {
    if r.values().any(|v| !v.is_string()) {
        return Err(hand_back("payment config: non-text value"));
    }
    if matches!(id, "velocity" | "manual") && r.values().any(|v| !v.as_str().is_some_and(str::is_ascii)) {
        return Err(hand_back("payment config: non-ASCII value"));
    }
    let raw = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or("");
    let t = |k: &str| super::input::js_trim(raw(k)).to_string();
    let mut e: Vec<String> = Vec::new();
    let mut need = |cond: bool, msg: &str| {
        if cond {
            e.push(msg.to_string());
        }
    };
    match id {
        "cod" => {}
        "razorpay" | "razorpay_upi" => {
            let oauth = !raw("accessToken").is_empty();
            need(!raw("keyId").starts_with("rzp_"), "keyId must start with rzp_");
            need(!oauth && raw("keySecret").is_empty(), "keySecret is required");
            need(raw("webhookSecret").is_empty(), "webhookSecret is required");
        }
        "cashfree" => {
            need(raw("appId").is_empty(), "appId is required");
            need(raw("secretKey").is_empty(), "secretKey is required");
        }
        "decentro" => {
            need(t("clientId").is_empty(), "clientId is required");
            need(t("clientSecret").is_empty(), "clientSecret is required");
            need(t("consumerUrn").is_empty(), "consumerUrn is required");
        }
        "snapmint" => {
            need(t("merchantId").is_empty(), "merchantId is required");
            need(raw("merchantKey").is_empty(), "merchantKey is required");
            need(raw("merchantToken").is_empty(), "merchantToken is required");
        }
        "velocity" => {
            need(t("merchantId").is_empty(), "merchantId is required");
            need(t("apiKey").is_empty(), "apiKey is required");
            need(raw("apiSecret").is_empty(), "apiSecret is required");
            need(raw("webhookSecret").is_empty(), "webhookSecret is required");
            let emi = raw("emiType");
            need(!emi.is_empty() && !["pay_in_3", "pay_in_4", "pay_in_6"].contains(&emi), "emiType must be pay_in_3, pay_in_4 or pay_in_6");
            let limit = |k: &str| -> Option<Option<u64>> {
                let text: String = raw(k).chars().filter(|c| *c != ',' && !c.is_whitespace()).collect();
                if text.is_empty() {
                    return Some(None);
                }
                (text.len() <= 9 && text.bytes().all(|b| b.is_ascii_digit())).then(|| text.parse().ok())
            };
            let (min, max) = (limit("minOrderRupees"), limit("maxOrderRupees"));
            need(min.is_none(), "minOrderRupees must be a whole rupee amount");
            need(max.is_none(), "maxOrderRupees must be a whole rupee amount");
            if let (Some(Some(a)), Some(Some(b))) = (min, max) {
                need(a > 0 && b > 0 && a > b, "minOrderRupees must not be above maxOrderRupees");
            }
        }
        "manual" => {
            if r.get("intlAccounts").is_some_and(truthy) {
                return Err(hand_back("manual config with accounts abroad (parseIntlAccounts)"));
            }
            let n = |k: &str| t(k);
            let has_upi = !n("upiId").is_empty() && !n("payeeName").is_empty();
            let has_bank = !n("bankName").is_empty() && !n("accountName").is_empty() && !n("accountNumber").is_empty() && !n("ifsc").is_empty();
            if !has_upi && !has_bank {
                return Ok(vec!["enter a UPI ID with payee name, or full bank details".into()]);
            }
            let upi = n("upiId");
            let word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-';
            if !upi.is_empty() {
                let ok = upi.split_once('@').is_some_and(|(a, b)| !a.is_empty() && !b.is_empty() && a.chars().all(word) && b.chars().all(word));
                if !ok {
                    return Ok(vec!["UPI ID should look like name@bank".into()]);
                }
            }
            let ifsc = n("ifsc").to_uppercase();
            if !ifsc.is_empty() {
                let b = ifsc.as_bytes();
                let ok = b.len() == 11 && b[..4].iter().all(u8::is_ascii_uppercase) && b[4] == b'0' && b[5..].iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit());
                if !ok {
                    return Ok(vec!["IFSC should be 11 characters like HDFC0001234".into()]);
                }
            }
        }
        other => return Err(hand_back(format!("payment validateConfig for {other} is not ported"))),
    }
    Ok(e)
}

// ---- store.payments -------------------------------------------------------------------------------

/// The raw `store.payments` column.
pub(super) async fn raw_payments(ctx: &Ctx<'_>) -> R<Option<Value>> {
    let r = query_opt_c(ctx, r#"select "payments" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    Ok(r.and_then(|r| r.get::<_, Option<Value>>(0)))
}

/// `loadSettings`: `parsePaymentSettings(store.payments)` as JSON.
pub(super) async fn load_settings(ctx: &Ctx<'_>) -> R<Value> {
    let raw = raw_payments(ctx).await?;
    Ok(super::payment_settings::parse_payment_settings(raw.as_ref()).to_value())
}

/// `decryptPaymentSettings(s).providers`: every stored secret opened (one that does not hands back).
pub(super) fn decrypted_providers(ctx: &Ctx<'_>, s: &Value) -> R<Map<String, Value>> {
    if ctx.keys.current.is_none() {
        return Err(hand_back("no SETTINGS_SECRET"));
    }
    let mut out = Map::new();
    for (id, cfg) in providers_of(s) {
        out.insert(id, super::courier_core::decrypt_config(ctx, &cfg)?);
    }
    Ok(out)
}

/// `updateStorePayments(tx, storeId, next)`.
pub(super) async fn update_payments(ctx: &Ctx<'_>, next: &Value) -> R<()> {
    exec_c(ctx, r#"update "store" set "payments" = $1 where "store"."id" = $2"#, &[next, &ctx.scope.member.store_id]).await?;
    Ok(())
}

/// The store's payment registry (core plus installed apps), as `storeRegistries(...).payments`.
pub(super) async fn registry(ctx: &Ctx<'_>) -> R<Vec<&'static Value>> {
    let installed = super::kit::installed(ctx).await?;
    Ok(super::settings_reads::registry("payments", &installed))
}

/// `writeSettings(tx, storeId, registry, env, change)`: the saved (prepared) settings.
pub(super) async fn write_settings<F>(ctx: &Ctx<'_>, reg: &[&Value], change: F) -> R<Value>
where
    F: FnOnce(Value) -> R<Value>,
{
    let next = plan_settings(ctx, reg, change).await?;
    update_payments(ctx, &next).await?;
    Ok(next)
}

/// `writeSettings` without the write: the blob it would save. Callers that make an outside call
/// first build the blob before it, so nothing after the call can hand back.
pub(super) async fn plan_settings<F>(ctx: &Ctx<'_>, reg: &[&Value], change: F) -> R<Value>
where
    F: FnOnce(Value) -> R<Value>,
{
    let (masked, current) = settings_for_change(ctx, reg).await?;
    finish_settings(ctx, reg, &current, change(masked)?)
}

/// The two halves of `writeSettings` around `change`: the masked form `change` sees and the
/// stored form `prepareProviderSettings` merges into.
pub(super) async fn settings_for_change(ctx: &Ctx<'_>, reg: &[&Value]) -> R<(Value, Value)> {
    let raw = raw_payments(ctx).await?;
    let current = super::payment_settings::parse_payment_settings(raw.as_ref());
    let masked = super::settings_reads::present(ctx, current.clone(), reg)?.to_value();
    Ok((masked, current.to_value()))
}

/// `prepareProviderSettings(changed, current, registry, secret, 'payment provider')`.
pub(super) fn finish_settings(ctx: &Ctx<'_>, reg: &[&Value], current: &Value, changed: Value) -> R<Value> {
    super::kit_batch15::prepare_providers(ctx, changed, current, reg, "payment provider")
}

// ---- rate limit ---------------------------------------------------------------------------------

static SEQ: AtomicU64 = AtomicU64::new(0);

fn member(now: i64) -> String {
    let mut x = SEQ.fetch_add(1, Ordering::Relaxed) ^ (std::process::id() as u64) << 20 ^ (now as u64).rotate_left(23);
    let mut s = String::new();
    for _ in 0..6 {
        let d = (x % 36) as u8;
        s.push(if d < 10 { (b'0' + d) as char } else { (b'a' + d - 10) as char });
        x /= 36;
    }
    format!("{now}-{s}")
}

fn int(r: &Reply) -> Option<i64> {
    match r {
        Reply::Int(n) => Some(*n),
        Reply::Str(Some(b)) => std::str::from_utf8(b).ok()?.trim().parse().ok(),
        _ => None,
    }
}

/// `checkRateLimit(redisStore, rateLimitKey('payments-test-connection', storeId),
/// TEST_CONNECTION_RULE)` (5 per 5 minutes), recorded like `procs/heavy.rs`; refused with TS's
/// "Too many attempts" 429. No Redis hands back.
pub(super) async fn test_connection_limit(ctx: &Ctx<'_>) -> R<()> {
    let rd = ctx.redis.ok_or_else(|| hand_back("no REDIS_URL (test-connection rate limit)"))?;
    let (limit, window) = (5_i64, 5 * 60_000_i64);
    let now = chrono::Utc::now().timestamp_millis();
    let key = format!("ratelimit:payments-test-connection:{}", ctx.scope.member.store_id);
    let cmds = vec![
        vec!["ZREMRANGEBYSCORE".into(), key.clone(), "0".into(), (now - window).to_string()],
        vec!["ZADD".into(), key.clone(), now.to_string(), member(now)],
        vec!["ZRANGE".into(), key.clone(), "0".into(), "0".into(), "WITHSCORES".into()],
        vec!["ZCARD".into(), key.clone()],
        vec!["PEXPIRE".into(), key, window.to_string()],
    ];
    let r = rd.pipeline(&cmds).await.map_err(|e| hand_back(format!("redis: {e}")))?;
    if r.len() != 5 || r.iter().any(|x| matches!(x, Reply::Err(_))) {
        return Err(hand_back("redis: bad rate-limit reply"));
    }
    let count = int(&r[3]).unwrap_or(1);
    if count <= limit {
        return Ok(());
    }
    let oldest = match &r[2] {
        Reply::Arr(Some(a)) if a.len() >= 2 => match &a[1] {
            Reply::Str(Some(b)) => std::str::from_utf8(b).ok().and_then(|s| s.parse::<f64>().ok()).filter(|f| f.is_finite()).map(|f| f as i64).unwrap_or(now),
            _ => now,
        },
        _ => now,
    };
    let retry_ms = (window - (now - oldest)).max(0);
    let secs = ((retry_ms + 999) / 1000).max(1);
    let minutes = (secs + 59) / 60;
    Err(Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, format!("Too many attempts. Try again in about {minutes} minute(s)."))))
}

/// `markGatewayHealthy(tx, storeId, providerId)`.
pub(super) async fn mark_healthy(ctx: &Ctx<'_>, provider: &str) -> R<()> {
    let gateway = if provider.starts_with("razorpay") { "razorpay" } else { provider };
    // `new Date()`: millisecond precision, as TS writes it.
    let now = chrono::DateTime::from_timestamp_millis(chrono::Utc::now().timestamp_millis()).ok_or_else(|| hand_back("clock"))?;
    exec_c(
        ctx,
        r#"update "payment_gateway_health" set "unhealthy_since" = null, "retest_after" = null, "last_ok_at" = $3, "updated_at" = $3 where ("payment_gateway_health"."store_id" = $1 and "payment_gateway_health"."gateway" = $2)"#,
        &[&ctx.scope.member.store_id, &gateway, &now],
    )
    .await?;
    Ok(())
}

/// `workerPublicUrl(loadEnv(process.env))`; an env TS would refuse hands back.
pub(super) fn worker_url() -> R<String> {
    let env = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    if let Some(raw) = env("NEXT_PUBLIC_WORKER_URL") {
        let ok = url::Url::parse(&raw).is_ok_and(|u| (u.scheme() == "http" || u.scheme() == "https") && u.host_str().is_some());
        if !ok || !raw.is_ascii() {
            return Err(hand_back("NEXT_PUBLIC_WORKER_URL (TS validates)"));
        }
        return Ok(raw);
    }
    if std::env::var("NODE_ENV").ok().as_deref() == Some("production") {
        return Err(hand_back("no NEXT_PUBLIC_WORKER_URL in production"));
    }
    let port = match env("WORKER_PORT") {
        None => 4100,
        Some(p) if p.bytes().all(|b| b.is_ascii_digit()) && p.len() <= 5 => match p.parse::<u32>() {
            Ok(n) if (1..=65535).contains(&n) => n,
            _ => return Err(hand_back("WORKER_PORT out of range")),
        },
        Some(_) => return Err(hand_back("WORKER_PORT (z.coerce)")),
    };
    Ok(format!("http://localhost:{port}"))
}

/// `webhookUrlFor(workerUrl, providerId, storeId)`.
pub(super) fn webhook_url(worker: &str, provider: &str, store: &str) -> String {
    format!("{}/webhooks/payments/{provider}/{store}", worker.strip_suffix('/').unwrap_or(worker))
}

/// JS `Date#toISOString()`.
pub(super) fn js_iso(d: chrono::DateTime<chrono::Utc>) -> String {
    d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(v: &[(&str, bool)]) -> Methods {
        v.iter().map(|(a, b)| (a.to_string(), *b)).collect()
    }

    #[test]
    fn modes_and_key_sets() {
        assert_eq!(key_set_mode(Some(&json!({"keyId":"rzp_test_1"}))), Some("test"));
        assert_eq!(key_set_mode(Some(&json!({"appId":"x"}))), Some("test"));
        assert_eq!(key_set_mode(Some(&json!({"mode":"live","appId":"x"}))), Some("live"));
        assert_eq!(key_set_mode(Some(&json!({"keyId":""}))), None);
        let p = json!({"razorpay":{"keyId":"rzp_test_1"},"razorpay~live":{"keyId":"rzp_live_2"}});
        let p = p.as_object().unwrap();
        let s = key_sets(p, "razorpay");
        assert_eq!(s.active, Some("test"));
        assert!(s.live.is_some());
        let sw = switch_key_set(p, "razorpay", "live").unwrap();
        assert_eq!(sw["razorpay"]["keyId"], "rzp_live_2");
        assert_eq!(sw["razorpay~test"]["keyId"], "rzp_test_1");
        assert!(!sw.contains_key("razorpay~live"));
    }

    #[test]
    fn enabled_follows_methods() {
        let methods = m(&[("cod", true), ("upi", true), ("card", false)]);
        let e = enabled_for_methods(&["manual".into(), "cod".into(), "cashfree".into()], &methods, Some("razorpay"));
        assert_eq!(e, vec!["cod", "razorpay", "manual", "cashfree"]);
        let g = enabled_for_gateways(&["razorpay".into(), "manual".into()], &methods, &["cashfree".into(), "razorpay".into()]);
        assert_eq!(g, vec!["cod", "cashfree", "razorpay", "manual"]);
    }

    #[test]
    fn activate_swaps_main_gateway() {
        let mut s = json!({"enabled":["razorpay","cod"],"providers":{}});
        let methods = m(&[("upi", true), ("cod", true)]);
        activate(&mut s, "cashfree", &methods);
        assert_eq!(s["enabled"], json!(["cashfree", "cod"]));
        assert_eq!(s["inactive"], json!({"razorpay":["razorpay"]}));
        deactivate(&mut s, "cashfree", &[]);
        assert_eq!(s["enabled"], json!(["cod"]));
        assert_eq!(s["inactive"]["cashfree"], json!(["cashfree"]));
    }

    #[test]
    fn validators() {
        let o = |v: Value| v.as_object().unwrap().clone();
        assert_eq!(payment_errors("razorpay", &o(json!({"keyId":"x"}))).ok().unwrap().len(), 3);
        assert!(payment_errors("razorpay", &o(json!({"keyId":"rzp_x","accessToken":"t","webhookSecret":"w"}))).ok().unwrap().is_empty());
        assert_eq!(payment_errors("manual", &o(json!({"upiId":"a@b","payeeName":"P","ifsc":"hdfc0001234"}))).ok().unwrap().len(), 0);
        assert_eq!(payment_errors("manual", &o(json!({"upiId":"ab","payeeName":"P"}))).ok().unwrap(), vec!["UPI ID should look like name@bank"]);
        assert_eq!(payment_errors("velocity", &o(json!({"merchantId":"m","apiKey":"k","apiSecret":"s","webhookSecret":"w","minOrderRupees":"5000","maxOrderRupees":"100"}))).ok().unwrap(), vec!["minOrderRupees must not be above maxOrderRupees"]);
    }
}
