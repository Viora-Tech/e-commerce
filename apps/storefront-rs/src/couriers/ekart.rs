//! Ekart (packages/shipping-ekart): `validateConfig`, the token login (`LoginTokenCache`),
//! `checkServiceability` (PIN lookup, then the route lookup for transit days), `quoteRate`
//! (cheapest courier group), `createShipment`, `createReturnPickup`, `track` (the open API, no
//! token), `cancel`, `ndrAction` and `verifyCredentials`.
//!
//! Not ported (not on the trait): `downloadLabel`, `generateManifest` (TS-only helpers no flow
//! calls) and `parseWebhook`. Ekart has no `getLabel`, `trackMany` or pickup call in TS either.
//!
//! The token: TS keeps a `LoginTokenCache` on the provider instance, and a provider lives for
//! one API call (core `registry.create` per call), so here it lives on the provider too, with
//! the same rules: reused while `now < expiresAt - 5 min`, and after an `auth` failure on a call
//! made with a token, dropped, fetched again and the call sent once more (as `withToken` does).
//! TS shares one login between concurrent calls on the same instance (`pending`): checkout asks
//! serviceability for several services at once, so here too a call that finds a login under way
//! waits for it (`gate`) and takes its token, or its failure, instead of logging in again.
//!
//! Every value TS coerces (`String(x)`, `Number(x)`, `Math.round`, truthiness, `JSON.stringify`)
//! is mirrored with courier_js; where TS would throw a TypeError, parse a date api-rs does not,
//! or print a number differently, the call hands back (`Port`) instead of guessing.

use super::base::{courier_fetch, courier_json, enc, request, CResult, Courier, CourierErr, Factory, Fut, Kind, Reply, TIMEOUT_MS};
use super::base::{js_json, js_max, js_num_str, js_num_value, js_number, js_oprop, js_or, js_prop, js_put, js_round, js_slice16, js_string, js_trim, nullish, truthy, valid_pincode};
use super::delhivery::base_url_problem;
use reqwest::Method;
use serde_json::{json, Map, Value};
use std::sync::Mutex;

const ID: &str = "ekart";
const LABEL: &str = "Ekart";
/// `EKART_BASE_URL`.
const BASE_URL: &str = "https://app.elite.ekartlogistics.in";
/// `EKART_CAPABILITIES`.
const CAPS: &[&str] = &["serviceability", "rates", "create_shipment", "tracking", "webhook", "cancel", "ndr", "reverse_pickup"];
/// `DEFAULT_SIDE_CM`.
const DEFAULT_SIDE_CM: i64 = 10;
/// `LoginTokenCache` default `marginMs`.
const MARGIN_MS: f64 = 5.0 * 60.0 * 1000.0;
const EPOCH_ISO: &str = "1970-01-01T00:00:00.000Z";

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: LABEL,
        fields: &[
            ("clientId", false),
            ("username", false),
            ("password", true),
            ("originPincode", false),
            ("pickupAlias", false),
            ("sellerName", false),
            ("sellerAddress", false),
            ("sellerGstin", false),
            ("baseUrl", false),
            ("webhookSecret", true),
        ],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

#[derive(Default)]
struct Tokens {
    token: Option<String>,
    expires_at: f64,
    /// Logins finished so far, and the last one's failure (shared with the calls that waited).
    logins: u64,
    failed: Option<CourierErr>,
}

struct Ekart {
    client_id: String,
    username: String,
    password: String,
    pickup_alias: String,
    seller_name: String,
    seller_address: String,
    seller_gstin: String,
    base: String,
    /// A setting TS's `validateConfig` would throw on (a TypeError): every call hands back.
    broken: Option<String>,
    tokens: Mutex<Tokens>,
    /// Held while a login is under way (TS's `pending` promise).
    gate: tokio::sync::Mutex<()>,
}

fn port(why: impl Into<String>) -> CourierErr {
    CourierErr::port(format!("ekart: {}", why.into()))
}

fn rejected(message: String) -> CourierErr {
    CourierErr::courier(Kind::Rejected, ID, message)
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

// ---- validateConfig ---------------------------------------------------------------------------

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    // `r.x?.trim()`: a setting that is there but not text throws in TS.
    let mut odd: Option<String> = None;
    let s = |k: &str| -> Option<String> {
        match raw.get(k) {
            None | Some(Value::Null) => None,
            Some(Value::String(v)) => Some(v.clone()),
            Some(_) => None,
        }
    };
    for k in ["clientId", "username", "password", "originPincode", "sellerName", "sellerAddress", "sellerGstin", "webhookSecret", "baseUrl", "pickupAlias"] {
        if matches!(raw.get(k), Some(v) if !v.is_null() && !v.is_string()) {
            odd = Some(format!("ekart: setting {k} is not text (validateConfig throws in TS)"));
            break;
        }
    }
    if let Some(why) = odd {
        return Ok(Box::new(Ekart {
            client_id: String::new(),
            username: String::new(),
            password: String::new(),
            pickup_alias: String::new(),
            seller_name: String::new(),
            seller_address: String::new(),
            seller_gstin: String::new(),
            base: BASE_URL.into(),
            broken: Some(why),
            tokens: Mutex::new(Tokens::default()),
            gate: tokio::sync::Mutex::new(()),
        }));
    }
    let t = |k: &str| s(k).map(|v| js_trim(&v).to_string());
    let filled = |k: &str| t(k).is_some_and(|v| !v.is_empty());
    let mut errors: Vec<String> = Vec::new();
    if !filled("clientId") {
        errors.push("client ID is required".into());
    }
    if !filled("username") {
        errors.push("API username is required".into());
    }
    if !filled("password") {
        errors.push("API password is required".into());
    }
    if !valid_pincode(t("originPincode").as_deref()) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    if !filled("sellerName") {
        errors.push("seller name is required".into());
    }
    if !filled("sellerAddress") {
        errors.push("seller billing address is required".into());
    }
    let gstin = t("sellerGstin").map(|g| g.to_uppercase());
    if let Some(g) = gstin.as_deref().filter(|g| !g.is_empty()) {
        if !(g.len() == 15 && g.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_uppercase())) {
            errors.push("GSTIN must be 15 characters".into());
        }
    }
    if let Some(secret) = t("webhookSecret").filter(|v| !v.is_empty()) {
        let n = secret.encode_utf16().count();
        if !(6..=30).contains(&n) {
            errors.push("webhook secret must be 6 to 30 characters".into());
        }
    }
    let base_raw = s("baseUrl");
    if let Some(p) = base_url_problem(base_raw.as_deref(), &["ekartlogistics.in"]) {
        errors.push(p);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let base = t("baseUrl").filter(|b| !b.is_empty()).unwrap_or_else(|| BASE_URL.to_string());
    Ok(Box::new(Ekart {
        client_id: t("clientId").unwrap_or_default(),
        username: t("username").unwrap_or_default(),
        password: s("password").unwrap_or_default(),
        pickup_alias: t("pickupAlias").unwrap_or_default(),
        seller_name: t("sellerName").unwrap_or_default(),
        seller_address: t("sellerAddress").unwrap_or_default(),
        seller_gstin: gstin.unwrap_or_default(),
        base: base.trim_end_matches('/').to_string(),
        broken: None,
        tokens: Mutex::new(Tokens::default()),
        gate: tokio::sync::Mutex::new(()),
    }))
}

// ---- mapping.ts ---------------------------------------------------------------------------------

/// `rupees(paise)`: `Math.round(paise) / 100`.
fn rupees(paise: Option<&Value>) -> CResult<f64> {
    Ok(js_round(js_number(paise)?) / 100.0)
}

/// `rupeesToPaise(v)`.
fn rupees_to_paise(v: Option<&Value>) -> CResult<f64> {
    let n = js_number(v)?;
    Ok(if n.is_finite() && n > 0.0 { js_round(n * 100.0) } else { 0.0 })
}

/// A string TS calls string methods on (`.replace`, `.slice`, `.toLowerCase`).
fn text<'a>(v: Option<&'a Value>, what: &str) -> CResult<&'a str> {
    match v {
        Some(Value::String(s)) => Ok(s),
        _ => Err(port(format!("{what} is not text"))),
    }
}

/// `raw.replace(/\D/g, '').slice(-10)`.
fn last10(raw: &str) -> String {
    let d: Vec<u8> = raw.bytes().filter(u8::is_ascii_digit).collect();
    let from = d.len().saturating_sub(10);
    String::from_utf8_lossy(&d[from..]).into_owned()
}

/// `phone10(raw)`: `Number(last ten digits)`.
fn phone10(v: Option<&Value>) -> CResult<u64> {
    let d = last10(text(v, "phone")?);
    Ok(if d.is_empty() { 0 } else { d.parse::<u64>().unwrap_or(0) })
}

/// `[a, b].filter(Boolean).join(', ')`.
fn join_truthy(parts: &[Option<&Value>]) -> CResult<String> {
    let mut out = Vec::new();
    for p in parts {
        if truthy(*p) {
            out.push(js_string(*p)?);
        }
    }
    Ok(out.join(", "))
}

fn num(n: f64) -> CResult<Value> {
    js_num_value(n)
}

/// `location(a)`.
fn location(a: Option<&Value>) -> CResult<Value> {
    let name = js_prop(a, "name")?;
    let phone = phone10(js_prop(a, "phone")?)?;
    let pin = js_number(js_prop(a, "pincode")?)?;
    let address = join_truthy(&[js_prop(a, "line1")?, js_prop(a, "line2")?])?;
    let mut m = Map::new();
    js_put(&mut m, "name", name);
    m.insert("phone".into(), json!(phone));
    m.insert("pin".into(), num(pin)?);
    m.insert("address".into(), json!(address));
    js_put(&mut m, "city", js_prop(a, "city")?);
    js_put(&mut m, "state", js_prop(a, "state")?);
    m.insert("country".into(), json!("India"));
    Ok(Value::Object(m))
}

/// `sellerLocations(alias)`.
fn seller_locations(m: &mut Map<String, Value>, alias: Option<&Value>) {
    if truthy(alias) {
        let a = alias.cloned().unwrap_or(Value::Null);
        m.insert("pickup_location".into(), json!({ "name": a }));
        m.insert("return_location".into(), json!({ "name": a }));
    }
}

impl Ekart {
    /// `common(lines, valuePaise, weightGrams, seller)`.
    fn common(&self, lines: Option<&Value>, value_paise: Option<&Value>, weight: Option<&Value>) -> CResult<Map<String, Value>> {
        let total = js_max(rupees(value_paise)?, 1.0);
        let today = chrono::Utc::now().format("%Y-%m-%d").to_string();
        let Some(Value::Array(lines)) = lines else { return Err(port("lines is not a list")) };
        let mut titles = Vec::new();
        for l in lines {
            let t = js_prop(Some(l), "title")?;
            titles.push(if nullish(t) { String::new() } else { js_string(t)? });
        }
        let desc = js_slice16(&titles.join(", "), 250)?;
        let desc = if desc.is_empty() { "Goods".to_string() } else { desc };
        let mut qty = 0.0_f64;
        for l in lines {
            match js_prop(Some(l), "quantity")? {
                Some(Value::Number(n)) => qty += n.as_f64().unwrap_or(f64::NAN),
                None => qty = f64::NAN,
                Some(Value::Null) => {}
                Some(Value::Bool(b)) => qty += f64::from(u8::from(*b)),
                Some(_) => return Err(port("a line quantity is not a number")),
            }
        }
        let weight = js_max(js_number(weight)?.ceil(), 1.0);
        let mut m = Map::new();
        m.insert("seller_name".into(), json!(self.seller_name));
        m.insert("seller_address".into(), json!(self.seller_address));
        m.insert("seller_gst_tin".into(), json!(self.seller_gstin));
        m.insert("consignee_gst_amount".into(), json!(0));
        m.insert("invoice_date".into(), json!(today));
        m.insert("products_desc".into(), json!(desc));
        m.insert("category_of_goods".into(), json!("General"));
        m.insert("total_amount".into(), num(total)?);
        m.insert("tax_value".into(), json!(0));
        m.insert("taxable_amount".into(), num(total)?);
        m.insert("commodity_value".into(), json!(js_num_str(total)?));
        m.insert("quantity".into(), num(js_max(qty, 1.0))?);
        m.insert("weight".into(), num(weight)?);
        m.insert("length".into(), json!(DEFAULT_SIDE_CM));
        m.insert("width".into(), json!(DEFAULT_SIDE_CM));
        m.insert("height".into(), json!(DEFAULT_SIDE_CM));
        Ok(m)
    }

    /// `forwardBody(input, seller)`.
    fn forward_body(&self, input: &Value) -> CResult<Value> {
        let cod = input.get("paymentMode").and_then(Value::as_str) == Some("cod");
        let mut m = self.common(input.get("lines"), input.get("valuePaise"), input.get("weightGrams"))?;
        let order = js_string(input.get("orderNumber"))?;
        let to = input.get("to");
        m.insert("order_number".into(), json!(order));
        m.insert("invoice_number".into(), json!(order));
        js_put(&mut m, "consignee_name", js_prop(to, "name")?);
        m.insert("consignee_alternate_phone".into(), json!(phone10(js_prop(to, "phone")?)?.to_string()));
        m.insert("payment_mode".into(), json!(if cod { "COD" } else { "Prepaid" }));
        m.insert("cod_amount".into(), if cod { num(rupees(input.get("codAmountPaise"))?)? } else { json!(0) });
        m.insert("return_reason".into(), json!(""));
        m.insert("drop_location".into(), location(to)?);
        let alias_own = Value::String(self.pickup_alias.clone());
        seller_locations(&mut m, js_or(input.get("pickupLocationName"), Some(&alias_own)));
        Ok(Value::Object(m))
    }

    /// `reverseBody(input, seller)`.
    fn reverse_body(&self, input: &Value) -> CResult<Value> {
        let mut m = self.common(input.get("lines"), input.get("valuePaise"), input.get("weightGrams"))?;
        let from = input.get("from");
        js_put(&mut m, "order_number", input.get("reference"));
        js_put(&mut m, "invoice_number", input.get("reference"));
        js_put(&mut m, "consignee_name", js_prop(from, "name")?);
        m.insert("consignee_alternate_phone".into(), json!(phone10(js_prop(from, "phone")?)?.to_string()));
        m.insert("payment_mode".into(), json!("Pickup"));
        m.insert("cod_amount".into(), json!(0));
        m.insert("return_reason".into(), json!("Customer return"));
        m.insert("drop_location".into(), location(from)?);
        let alias_own = Value::String(self.pickup_alias.clone());
        seller_locations(&mut m, Some(&alias_own));
        Ok(Value::Object(m))
    }
}

/// `ndrBody(input)`.
fn ndr_body(input: &Value) -> CResult<Value> {
    let mut m = Map::new();
    if input.get("action").and_then(Value::as_str) == Some("rto") {
        m.insert("action".into(), json!("RTO"));
        js_put(&mut m, "wbn", input.get("waybill"));
        return Ok(Value::Object(m));
    }
    let deferred = input.get("deferredDate");
    let date = if truthy(deferred) {
        // `new Date(`${d}T10:00:00+05:30`).getTime()`: only a plain valid YYYY-MM-DD is read here.
        let d = text(deferred, "deferredDate")?;
        let b = d.as_bytes();
        let plain = b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
        let day = if plain { chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").ok() } else { None };
        let Some(day) = day else { return Err(port("deferredDate is not a plain date")) };
        let Some(at) = day.and_hms_opt(4, 30, 0) else { return Err(port("deferredDate time")) };
        json!(at.and_utc().timestamp_millis())
    } else {
        json!(now_ms() as i64 + 86_400_000)
    };
    m.insert("action".into(), json!("Re-Attempt"));
    js_put(&mut m, "wbn", input.get("waybill"));
    m.insert("date".into(), date);
    let phone = input.get("phone");
    if truthy(phone) {
        m.insert("phone".into(), json!(last10(text(phone, "phone")?)));
    }
    if truthy(input.get("address")) {
        js_put(&mut m, "address", input.get("address"));
    }
    if truthy(input.get("comment")) {
        js_put(&mut m, "instructions", input.get("comment"));
    }
    Ok(Value::Object(m))
}

/// `mapEkartStatus(status)`.
fn map_status(v: Option<&Value>) -> CResult<&'static str> {
    let raw = match v {
        None | Some(Value::Null) => "",
        Some(Value::String(s)) => s.as_str(),
        Some(_) => return Err(port("status is not text")),
    };
    let lower = raw.to_lowercase();
    let s = js_trim(&lower);
    Ok(if s.starts_with("rto") || s == "seller rto requested" {
        "rto"
    } else if s == "delivered" {
        "delivered"
    } else if s == "lost" {
        "lost"
    } else if s == "cancelled" || s == "seller cancelled" || s == "pickup cancelled" {
        "cancelled"
    } else if s == "out for delivery" {
        "out_for_delivery"
    } else if s == "picked up" {
        "picked_up"
    } else if ["order placed", "pickup pending", "pickup scheduled", "out for pickup", "not picked", "not serviceable"].contains(&s) {
        "created"
    } else {
        "in_transit"
    })
}

/// `/undeliver|ndr/i.test(text)` (an ASCII pattern: JS `/i` without `u` folds ASCII only).
fn says_undelivered(t: &str) -> bool {
    let l = t.to_ascii_lowercase();
    l.contains("undeliver") || l.contains("ndr")
}

/// `scanDescription(scan)`: the scan's wording (as TS has it, possibly not text).
fn scan_description(d: Option<&Value>) -> CResult<Value> {
    let status = js_prop(d, "status")?;
    let ndr = js_prop(d, "ndrStatus")?;
    let picked = js_or(js_prop(d, "desc")?, status);
    let text_v = if truthy(picked) { picked.cloned().unwrap_or(Value::Null) } else { json!("") };
    let attempt = truthy(ndr)
        || match status {
            None | Some(Value::Null) => false,
            Some(Value::String(s)) => s.to_lowercase() == "undelivered",
            Some(_) => return Err(port("status is not text")),
        };
    if !attempt {
        return Ok(text_v);
    }
    let text_s = js_string(Some(&text_v))?;
    if says_undelivered(&text_s) {
        return Ok(text_v);
    }
    let mut parts = Vec::new();
    if truthy(ndr) {
        parts.push(js_string(ndr)?);
    }
    if truthy(Some(&text_v)) {
        parts.push(text_s);
    }
    Ok(json!(format!("Undelivered: {}", parts.join(", "))))
}

/// `msToIso(ms)`.
fn ms_to_iso(v: Option<&Value>) -> CResult<Option<String>> {
    let Some(Value::Number(n)) = v else { return Ok(None) };
    let ms = n.as_f64().unwrap_or(f64::NAN);
    if !ms.is_finite() {
        return Ok(None);
    }
    if ms.abs() > 8.64e15 {
        return Err(port("a time outside JS dates (toISOString throws)"));
    }
    let Some(at) = chrono::DateTime::from_timestamp_millis(ms.trunc() as i64) else { return Err(port("time out of range")) };
    if !(0..=9999).contains(&chrono::Datelike::year(&at)) {
        return Err(port("a year JS prints in the extended form"));
    }
    Ok(Some(at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()))
}

/// `trackingUrl(id)`.
fn tracking_url(id: &str) -> String {
    format!("{BASE_URL}/track/{}", enc(id))
}

// ---- Provider -----------------------------------------------------------------------------------

impl Ekart {
    fn ready(&self) -> CResult<()> {
        match &self.broken {
            Some(why) => Err(CourierErr::port(why.clone())),
            None => Ok(()),
        }
    }

    /// `login()`.
    async fn login(&self) -> CResult<(String, f64)> {
        let mut b = Map::new();
        b.insert("username".into(), json!(self.username));
        b.insert("password".into(), json!(self.password));
        let body = js_json(&Value::Object(b))?;
        let req = request(Method::POST, &format!("{}/integrations/v2/auth/token/{}", self.base, enc(&self.client_id)))
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .body(body);
        let r = courier_fetch(ID, req, TIMEOUT_MS).await?;
        let data = courier_json(ID, &r.text)?;
        let token = js_prop(Some(&data), "access_token")?;
        if !truthy(token) {
            return Err(CourierErr::courier(Kind::Auth, ID, "Ekart did not return an access token."));
        }
        let token = js_string(token)?;
        let seconds = match data.get("expires_in") {
            Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
            _ => 3600.0,
        };
        Ok((token, seconds * 1000.0))
    }

    /// `tokens.get()`.
    async fn token(&self) -> CResult<String> {
        let fresh = |g: &Tokens| g.token.as_ref().filter(|t| !t.is_empty() && now_ms() < g.expires_at - MARGIN_MS).cloned();
        let seen = match self.tokens.lock() {
            Ok(g) => {
                if let Some(t) = fresh(&g) {
                    return Ok(t);
                }
                g.logins
            }
            Err(_) => 0,
        };
        let _login = self.gate.lock().await;
        if let Ok(g) = self.tokens.lock() {
            if g.logins != seen {
                // A login finished while this call waited: its token, or its failure.
                if let Some(t) = fresh(&g) {
                    return Ok(t);
                }
                if let Some(e) = g.failed.clone() {
                    return Err(e);
                }
            }
        }
        let got = self.login().await;
        if let Ok(mut g) = self.tokens.lock() {
            g.logins += 1;
            match &got {
                Ok((token, lifetime)) => {
                    g.token = Some(token.clone());
                    g.expires_at = now_ms() + lifetime;
                    g.failed = None;
                }
                Err(e) => g.failed = Some(e.clone()),
            }
        }
        got.map(|(t, _)| t)
    }

    fn has_token(&self) -> bool {
        self.tokens.lock().map(|g| g.token.as_ref().is_some_and(|t| !t.is_empty())).unwrap_or(false)
    }

    fn invalidate(&self) {
        if let Ok(mut g) = self.tokens.lock() {
            g.token = None;
            g.expires_at = 0.0;
        }
    }

    async fn send_with(&self, method: &Method, path: &str, body: Option<&str>, token: &str) -> CResult<Reply> {
        let mut req = request(method.clone(), &format!("{}{path}", self.base)).header("Authorization", format!("Bearer {token}")).header("Accept", "application/json");
        if let Some(b) = body {
            req = req.header("Content-Type", "application/json").body(b.to_string());
        }
        courier_fetch(ID, req, TIMEOUT_MS).await
    }

    async fn attempt(&self, method: &Method, path: &str, body: Option<&str>) -> CResult<Reply> {
        let token = self.token().await?;
        self.send_with(method, path, body, &token).await
    }

    /// `send(method, path, body)`: `tokens.withToken(..)`.
    async fn send(&self, method: Method, path: &str, body: Option<&Value>) -> CResult<Reply> {
        self.ready()?;
        let body = body.map(js_json).transpose()?;
        match self.attempt(&method, path, body.as_deref()).await {
            Err(CourierErr::Courier { kind: Kind::Auth, .. }) if self.has_token() => {
                self.invalidate();
                self.attempt(&method, path, body.as_deref()).await
            }
            other => other,
        }
    }

    async fn json(&self, method: Method, path: &str, body: Option<&Value>) -> CResult<Value> {
        let r = self.send(method, path, body).await?;
        courier_json(ID, &r.text)
    }

    /// `routes(query)`: the courier groups on the route (a non-list answer is none).
    async fn routes(&self, origin: Option<&Value>, dest: Option<&Value>, weight_grams: f64, value_rupees: f64, cod: bool) -> CResult<Vec<Value>> {
        let invoice = js_num_str(js_max(js_round(value_rupees), 1.0))?;
        let weight = js_num_str(js_max(weight_grams.ceil(), 1.0))?;
        let mut b = Map::new();
        js_put(&mut b, "pickupPincode", origin);
        js_put(&mut b, "dropPincode", dest);
        b.insert("length".into(), json!("10"));
        b.insert("width".into(), json!("10"));
        b.insert("height".into(), json!("10"));
        b.insert("weight".into(), json!(weight));
        b.insert("paymentType".into(), json!(if cod { "COD" } else { "Prepaid" }));
        b.insert("invoiceAmount".into(), json!(invoice));
        if cod {
            b.insert("codAmount".into(), json!(invoice));
        }
        Ok(match self.json(Method::POST, "/data/v3/serviceability", Some(&Value::Object(b))).await? {
            Value::Array(a) => a,
            _ => vec![],
        })
    }

    async fn serviceability(&self, q: &Value) -> CResult<Value> {
        self.ready()?;
        let pin = js_string(q.get("destinationPincode"))?;
        let drop = self.json(Method::GET, &format!("/api/v2/serviceability/{}", enc(&pin)), None).await?;
        let details = js_prop(Some(&drop), "details")?;
        let serviceable = js_prop(Some(&drop), "status")? == Some(&Value::Bool(true)) && js_oprop(details, "forward_drop") != Some(&Value::Bool(false));
        if !serviceable {
            let remark = js_prop(Some(&drop), "remark")?;
            let reason = if truthy(remark) { remark.cloned().unwrap_or(Value::Null) } else { json!("Ekart does not deliver to this PIN code.") };
            return Ok(json!({
                "provider": ID,
                "serviceable": false,
                "codAvailable": false,
                "prepaidAvailable": false,
                "minTransitDays": null,
                "maxTransitDays": null,
                "reason": reason,
            }));
        }
        let w = q.get("weightGrams");
        let weight = if nullish(w) { 500.0 } else { js_number(w)? };
        let v = q.get("declaredValue");
        let value = if nullish(v) { 0.0 } else { js_number(v)? };
        // `.catch(() => [])`: a failed lookup never hides a serviceable PIN (a branch api-rs
        // cannot read still hands back).
        let routes = match self.routes(q.get("originPincode"), q.get("destinationPincode"), weight, value, false).await {
            Ok(r) => r,
            Err(CourierErr::Port(w)) => return Err(CourierErr::Port(w)),
            Err(_) => vec![],
        };
        let (mut mins, mut maxs) = (Vec::new(), Vec::new());
        for r in &routes {
            let tat = js_prop(Some(r), "tat")?;
            if let Some(Value::Number(n)) = js_oprop(tat, "min") {
                mins.push(n.as_f64().unwrap_or(f64::NAN));
            }
        }
        for r in &routes {
            let tat = js_prop(Some(r), "tat")?;
            if let Some(Value::Number(n)) = js_oprop(tat, "max") {
                maxs.push(n.as_f64().unwrap_or(f64::NAN));
            }
        }
        let min = if mins.is_empty() { Value::Null } else { num(mins.iter().copied().fold(f64::INFINITY, f64::min))? };
        let max = if maxs.is_empty() { Value::Null } else { num(maxs.iter().copied().fold(f64::NEG_INFINITY, f64::max))? };
        Ok(json!({
            "provider": ID,
            "serviceable": true,
            "codAvailable": js_oprop(details, "cod") == Some(&Value::Bool(true)),
            "prepaidAvailable": true,
            "minTransitDays": min,
            "maxTransitDays": max,
            "reason": null,
        }))
    }

    async fn quote(&self, q: &Value) -> CResult<Option<Value>> {
        self.ready()?;
        let weight = js_number(q.get("weightGrams"))?;
        let value = js_number(q.get("declaredValuePaise"))? / 100.0;
        let cod = q.get("paymentMode").and_then(Value::as_str) == Some("cod");
        let routes = self.routes(q.get("originPincode"), q.get("destinationPincode"), weight, value, cod).await?;
        let mut best: Option<(&Value, f64)> = None;
        for r in &routes {
            let charges = js_prop(Some(r), "forwardDeliveredCharges")?;
            let paise = rupees_to_paise(js_oprop(charges, "totalForwardDeliveredEstimate"))?;
            if paise > 0.0 && best.map_or(true, |(_, p)| paise < p) {
                best = Some((r, paise));
            }
        }
        let Some((r, paise)) = best else { return Ok(None) };
        let tat = js_prop(Some(r), "tat")?;
        let day = |k: &str| match js_oprop(tat, k) {
            None | Some(Value::Null) => Value::Null,
            Some(v) => v.clone(),
        };
        Ok(Some(json!({ "pricePaise": num(paise)?, "minTransitDays": day("min"), "maxTransitDays": day("max") })))
    }

    /// `booked(result, what)`.
    fn booked(result: &Value, what: &str) -> CResult<Value> {
        let status = js_prop(Some(result), "status")?;
        let tracking = js_prop(Some(result), "tracking_id")?;
        if !truthy(status) || !truthy(tracking) {
            let remark = js_prop(Some(result), "remark")?;
            let said = if truthy(remark) { js_string(remark)? } else { "no detail returned".into() };
            return Err(rejected(format!("Ekart rejected the {what}: {said}")));
        }
        let wbn = js_oprop(js_prop(Some(result), "barcodes")?, "wbn");
        let provider_ref = js_or(wbn, tracking).cloned().unwrap_or(Value::Null);
        Ok(json!({ "waybill": tracking.cloned().unwrap_or(Value::Null), "providerRef": provider_ref }))
    }

    async fn create(&self, input: &Value) -> CResult<Value> {
        self.ready()?;
        let body = self.forward_body(input)?;
        let result = self.json(Method::PUT, "/api/v1/package/create", Some(&body)).await?;
        Self::booked(&result, "shipment")
    }

    async fn create_return(&self, input: &Value) -> CResult<Value> {
        self.ready()?;
        let body = self.reverse_body(input)?;
        let result = self.json(Method::PUT, "/api/v1/package/create", Some(&body)).await?;
        Self::booked(&result, "return pickup")
    }

    async fn tracking(&self, waybill: &str) -> CResult<Value> {
        self.ready()?;
        let req = request(Method::GET, &format!("{}/api/v1/track/{}", self.base, enc(waybill))).header("Accept", "application/json");
        let r = courier_fetch(ID, req, TIMEOUT_MS).await?;
        let data = courier_json(ID, &r.text)?;
        let track = js_prop(Some(&data), "track")?;
        if !truthy(js_oprop(track, "status")) {
            return Err(CourierErr::courier(Kind::BadResponse, ID, "Ekart has no record of this shipment."));
        }
        let synthetic = || {
            let mut m = Map::new();
            for k in ["ndrStatus", "status", "ctime", "desc", "location"] {
                js_put(&mut m, k, js_oprop(track, k));
            }
            vec![Value::Object(m)]
        };
        let details: Vec<Value> = match js_oprop(track, "details") {
            Some(Value::Array(a)) if !a.is_empty() => a.clone(),
            None | Some(Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_)) => synthetic(),
            Some(Value::String(s)) if s.is_empty() => synthetic(),
            Some(Value::Object(m)) if !truthy(m.get("length")) => synthetic(),
            Some(_) => return Err(port("track details is not a list")),
        };
        let mut events: Vec<(String, Value)> = Vec::new();
        for d in &details {
            let at = ms_to_iso(js_prop(Some(d), "ctime")?)?.unwrap_or_else(|| EPOCH_ISO.to_string());
            let status = map_status(js_prop(Some(d), "status")?)?;
            let description = scan_description(Some(d))?;
            let loc = js_prop(Some(d), "location")?;
            let mut e = Map::new();
            e.insert("at".into(), json!(at));
            e.insert("status".into(), json!(status));
            e.insert("description".into(), description);
            if truthy(loc) {
                js_put(&mut e, "location", loc);
            }
            events.push((at, Value::Object(e)));
        }
        events.sort_by(|a, b| a.0.cmp(&b.0));
        let mut out = Map::new();
        out.insert("waybill".into(), json!(waybill));
        out.insert("status".into(), json!(map_status(js_oprop(track, "status"))?));
        out.insert("events".into(), Value::Array(events.into_iter().map(|e| e.1).collect()));
        out.insert("trackingUrl".into(), json!(tracking_url(waybill)));
        if let Some(iso) = ms_to_iso(data.get("edd"))? {
            out.insert("expectedDate".into(), json!(&iso[..10]));
        }
        Ok(Value::Object(out))
    }

    async fn cancel_inner(&self, waybill: &str) -> CResult<()> {
        self.ready()?;
        let result = self.json(Method::DELETE, &format!("/api/v1/package/cancel?tracking_id={}", enc(waybill)), None).await?;
        // `'data' in result`: a TypeError on anything but an object or list.
        let ack: Option<&Value> = match &result {
            Value::Object(m) => match m.get("data") {
                Some(Value::Array(a)) => a.first(),
                _ => Some(&result),
            },
            Value::Array(_) => Some(&result),
            _ => return Err(port("cancel answered neither an object nor a list")),
        };
        if !truthy(js_oprop(ack, "status")) {
            let remark = js_oprop(ack, "remark");
            let said = if truthy(remark) { js_string(remark)? } else { "no detail returned".into() };
            return Err(rejected(format!("Ekart did not cancel the shipment: {said}")));
        }
        Ok(())
    }

    async fn ndr(&self, input: &Value) -> CResult<Value> {
        self.ready()?;
        let body = ndr_body(input)?;
        let result = self.json(Method::POST, "/api/v2/package/ndr", Some(&body)).await?;
        if js_prop(Some(&result), "status")? == Some(&Value::Bool(false)) {
            let remark = js_prop(Some(&result), "remark")?;
            let said = if truthy(remark) { js_string(remark)? } else { "Ekart rejected the NDR action.".into() };
            return Err(rejected(said));
        }
        Ok(json!({ "accepted": true }))
    }

    async fn verify(&self) -> CResult<Value> {
        self.ready()?;
        match self.token().await {
            Ok(_) => Ok(json!({ "ok": true, "message": format!("Connected to Ekart at {}.", self.base) })),
            Err(CourierErr::Courier { kind: Kind::Auth, .. }) => Ok(json!({
                "ok": false,
                "message": "Ekart rejected the client id, username or password. Use the API credentials from your Ekart onboarding email.",
            })),
            Err(CourierErr::Courier { message, .. }) | Err(CourierErr::Plain(message)) => Ok(json!({ "ok": false, "message": message })),
            Err(CourierErr::Port(w)) => Err(CourierErr::Port(w)),
        }
    }
}

impl Courier for Ekart {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        LABEL
    }
    fn has(&self, method: &str) -> bool {
        matches!(method, "quoteRate" | "createReturnPickup" | "ndrAction" | "parseWebhook")
    }
    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.serviceability(q))
    }
    fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
        Box::pin(self.quote(q))
    }
    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.create(input))
    }
    fn create_return_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.create_return(input))
    }
    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(self.tracking(waybill))
    }
    fn cancel<'a>(&'a self, waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(self.cancel_inner(waybill))
    }
    fn ndr_action<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(self.ndr(input))
    }
    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(self.verify())
    }
}
