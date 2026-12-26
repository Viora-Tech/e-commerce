//! Xpressbees (packages/shipping-xpressbees): `validateConfig`, login (`POST /users/login`, the
//! bearer token kept for this provider's life like `LoginTokenCache`, one fresh login and retry
//! after a 401), `checkServiceability` (prepaid and COD asks at once), `quoteOptions`,
//! `quoteRate`, `createShipment` (`POST /shipments2`), `track`, `cancel`, `ndrAction` and
//! `verifyCredentials`. Wire shapes follow `mapping.ts`.
//!
//! Not ported (not on the trait): `parseWebhook` and `generateManifest`.
//!
//! Hands back (`Port`): an answer TS would throw a TypeError on (a `null` body, a number where it
//! calls a string method), a scan time JS's `Date` could read differently from us, and the two
//! parallel serviceability asks both refusing the token (TS's outcome then depends on timing).

use super::courier_core::{
    courier_fetch, courier_json, enc, js_json, js_max, js_num_str, js_num_value, js_number, js_oprop, js_or, js_prop, js_round, js_slice16, js_string, js_trim, js_ws, nullish, request,
    truthy, valid_pincode, CResult, Courier, CourierErr, Factory, Fut, Kind, TIMEOUT_MS,
};
use super::courier_delhivery::base_url_problem;
use reqwest::Method;
use serde_json::{json, Map, Value};

const ID: &str = "xpressbees";
const LABEL: &str = "Xpressbees";
/// `XPRESSBEES_BASE_URL`.
const BASE_URL: &str = "https://shipment.xpressbees.com/api";
/// `XPRESSBEES_CAPABILITIES`.
const CAPS: &[&str] = &["serviceability", "rates", "create_shipment", "label", "tracking", "webhook", "cancel", "ndr"];
/// `TOKEN_LIFETIME_MS`.
const TOKEN_LIFETIME_MS: i64 = 6 * 60 * 60 * 1000;
/// `LoginTokenCache` margin.
const TOKEN_MARGIN_MS: i64 = 5 * 60 * 1000;
/// `DEFAULT_SIDE_CM`.
const DEFAULT_SIDE_CM: i64 = 10;
const EPOCH_ISO: &str = "1970-01-01T00:00:00.000Z";

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: LABEL,
        fields: &[("email", false), ("password", true), ("warehouseName", false), ("originPincode", false), ("baseUrl", false), ("webhookSecret", true)],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

fn port(why: impl Into<String>) -> CourierErr {
    CourierErr::port(format!("{ID}: {}", why.into()))
}

fn rejected(message: impl Into<String>) -> CourierErr {
    CourierErr::courier(Kind::Rejected, ID, message)
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

struct Xpressbees {
    email: String,
    password: String,
    warehouse_name: String,
    base: String,
    /// `LoginTokenCache`: (token, expiresAt). The lock is held through a login, so callers
    /// waiting on it share that login as TS's `pending` does.
    token: tokio::sync::Mutex<Option<(String, i64)>>,
}

// ---- validateConfig ---------------------------------------------------------------------------

/// `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`.
fn email_ok(s: &str) -> bool {
    if s.chars().any(js_ws) {
        return false;
    }
    let Some((local, domain)) = s.split_once('@') else { return false };
    if local.is_empty() || domain.contains('@') {
        return false;
    }
    let d: Vec<char> = domain.chars().collect();
    (1..d.len().saturating_sub(1)).any(|i| d[i] == '.')
}

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| js_trim(s(k).unwrap_or("")).to_string();
    let mut errors: Vec<String> = Vec::new();
    if t("email").is_empty() || !email_ok(&t("email")) {
        errors.push("a valid login email is required".into());
    }
    if t("password").is_empty() {
        errors.push("password is required".into());
    }
    if t("warehouseName").is_empty() {
        errors.push("pickup warehouse name is required".into());
    }
    if !valid_pincode(s("originPincode").map(js_trim)) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    if let Some(p) = base_url_problem(s("baseUrl"), &["xpressbees.com"]) {
        errors.push(p);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let base = Some(t("baseUrl")).filter(|b| !b.is_empty()).unwrap_or_else(|| BASE_URL.to_string());
    Ok(Box::new(Xpressbees {
        email: t("email"),
        password: s("password").unwrap_or("").to_string(),
        warehouse_name: t("warehouseName"),
        base: base.trim_end_matches('/').to_string(),
        token: tokio::sync::Mutex::new(None),
    }))
}

// ---- mapping.ts -------------------------------------------------------------------------------

/// `rupees(paise)`: `Math.round(paise) / 100` (TS's `Math.round` coerces like `Number`).
fn rupees(v: Option<&Value>) -> CResult<f64> {
    Ok(js_round(js_number(v)?) / 100.0)
}

/// `rupeesToPaise`.
fn rupees_to_paise(v: Option<&Value>) -> CResult<f64> {
    let n = js_number(v)?;
    Ok(if n.is_finite() && n > 0.0 { js_round(n * 100.0) } else { 0.0 })
}

/// `x.slice(0, n)` on a value TS types as a string: anything else hands back (a TypeError, or an
/// array's own `slice`).
fn cut(v: Option<&Value>, n: usize, what: &str) -> CResult<String> {
    match v {
        Some(Value::String(s)) => js_slice16(s, n),
        _ => Err(port(format!("{what} is not text"))),
    }
}

/// `(v ?? '').slice(0, n)`.
fn cut_or_empty(v: Option<&Value>, n: usize, what: &str) -> CResult<String> {
    if nullish(v) {
        return Ok(String::new());
    }
    cut(v, n, what)
}

/// `phone10`: digits only, the last ten.
fn phone10(v: Option<&Value>, what: &str) -> CResult<String> {
    let Some(Value::String(raw)) = v else { return Err(port(format!("{what} is not text"))) };
    let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    Ok(digits[digits.len().saturating_sub(10)..].to_string())
}

/// `serviceabilityBody`.
fn serviceability_body(origin: Option<&Value>, destination: Option<&Value>, weight_grams: f64, order_value_rupees: f64, cod: bool) -> CResult<Value> {
    let mut m = Map::new();
    super::courier_core::js_put(&mut m, "origin", origin);
    super::courier_core::js_put(&mut m, "destination", destination);
    m.insert("payment_type".into(), json!(if cod { "cod" } else { "prepaid" }));
    m.insert("order_amount".into(), json!(js_num_str(js_max(js_round(order_value_rupees), 1.0))?));
    m.insert("weight".into(), json!(js_num_str(js_max(weight_grams.ceil(), 1.0))?));
    m.insert("length".into(), json!(DEFAULT_SIDE_CM.to_string()));
    m.insert("breadth".into(), json!(DEFAULT_SIDE_CM.to_string()));
    m.insert("height".into(), json!(DEFAULT_SIDE_CM.to_string()));
    Ok(Value::Object(m))
}

/// `xpressbeesCharges`.
fn charges(rate: &Value) -> CResult<Value> {
    let mut lines = Vec::new();
    for (kind, k) in [("freight", "freight_charges"), ("cod", "cod_charges")] {
        let p = rupees_to_paise(rate.get(k))?;
        if p > 0.0 {
            lines.push(json!({ "kind": kind, "pricePaise": js_num_value(p)? }));
        }
    }
    Ok(Value::Array(lines))
}

/// An address line of `shipmentBody`'s consignee / pickup.
fn address_part(m: &mut Map<String, Value>, a: Option<&Value>, what: &str) -> CResult<()> {
    m.insert("name".into(), json!(cut(js_prop(a, "name")?, 200, &format!("{what}.name"))?));
    m.insert("address".into(), json!(cut(js_prop(a, "line1")?, 200, &format!("{what}.line1"))?));
    m.insert("address_2".into(), json!(cut_or_empty(js_prop(a, "line2")?, 200, &format!("{what}.line2"))?));
    m.insert("city".into(), json!(cut(js_prop(a, "city")?, 40, &format!("{what}.city"))?));
    m.insert("state".into(), json!(cut(js_prop(a, "state")?, 40, &format!("{what}.state"))?));
    super::courier_core::js_put(m, "pincode", js_prop(a, "pincode")?);
    m.insert("phone".into(), json!(phone10(js_prop(a, "phone")?, &format!("{what}.phone"))?));
    Ok(())
}

/// `shipmentBody`.
fn shipment_body(input: &Value, warehouse_name: &str) -> CResult<Value> {
    let cod = input.get("paymentMode").and_then(Value::as_str) == Some("cod");
    let mut m = Map::new();
    m.insert("order_number".into(), json!(js_slice16(&js_string(input.get("orderNumber"))?, 20)?));
    m.insert("payment_type".into(), json!(if cod { "cod" } else { "prepaid" }));
    m.insert("order_amount".into(), js_num_value(rupees(input.get("valuePaise"))?)?);
    m.insert("collectable_amount".into(), if cod { js_num_value(rupees(input.get("codAmountPaise"))?)? } else { json!(0) });
    m.insert("shipping_charges".into(), json!(0));
    m.insert("discount".into(), json!(0));
    m.insert("cod_charges".into(), json!(0));
    m.insert("package_weight".into(), js_num_value(js_max(js_number(input.get("weightGrams"))?.ceil(), 1.0))?);
    m.insert("package_length".into(), json!(DEFAULT_SIDE_CM));
    m.insert("package_breadth".into(), json!(DEFAULT_SIDE_CM));
    m.insert("package_height".into(), json!(DEFAULT_SIDE_CM));
    m.insert("request_auto_pickup".into(), json!("yes"));
    let mut consignee = Map::new();
    address_part(&mut consignee, js_prop(Some(input), "to")?, "to")?;
    m.insert("consignee".into(), Value::Object(consignee));
    let mut pickup = Map::new();
    let wh = js_or(input.get("pickupLocationName"), None);
    let wh = match wh {
        Some(v) => cut(Some(v), 20, "pickupLocationName")?,
        None => js_slice16(warehouse_name, 20)?,
    };
    pickup.insert("warehouse_name".into(), json!(wh));
    let mut from = Map::new();
    address_part(&mut from, js_prop(Some(input), "from")?, "from")?;
    pickup.extend(from);
    m.insert("pickup".into(), Value::Object(pickup));
    let Some(Value::Array(lines)) = input.get("lines") else { return Err(port("lines is not a list")) };
    let mut items = Vec::new();
    for l in lines {
        items.push(json!({
            "name": cut(js_prop(Some(l), "title")?, 200, "line title")?,
            "qty": js_string(js_prop(Some(l), "quantity")?)?,
            "price": js_num_str(rupees(js_prop(Some(l), "unitPricePaise")?)?)?,
        }));
    }
    m.insert("order_items".into(), Value::Array(items));
    if truthy(input.get("serviceId")) {
        super::courier_core::js_put(&mut m, "courier_id", input.get("serviceId"));
    }
    Ok(Value::Object(m))
}

/// `ndrBody`: None for `rto` (Xpressbees takes no RTO on the API).
fn ndr_body(input: &Value) -> CResult<Option<Vec<Value>>> {
    let action = input.get("action").and_then(Value::as_str);
    if action == Some("rto") {
        return Ok(None);
    }
    let awb = input.get("waybill");
    let entry = |action: &str, data: Value| {
        let mut m = Map::new();
        super::courier_core::js_put(&mut m, "awb", awb);
        m.insert("action".into(), json!(action));
        m.insert("action_data".into(), data);
        Value::Object(m)
    };
    if action == Some("reattempt") {
        let date = match input.get("deferredDate") {
            None | Some(Value::Null) => json!((chrono::Utc::now() + chrono::Duration::milliseconds(86_400_000)).format("%Y-%m-%d").to_string()),
            Some(v) => v.clone(),
        };
        return Ok(Some(vec![entry("re-attempt", json!({ "re_attempt_date": date }))]));
    }
    let mut actions = Vec::new();
    if truthy(input.get("address")) || truthy(input.get("name")) {
        let or_empty = |k: &str| match input.get(k) {
            None | Some(Value::Null) => json!(""),
            Some(v) => v.clone(),
        };
        actions.push(entry("change_address", json!({ "name": or_empty("name"), "address_1": or_empty("address"), "address_2": "" })));
    }
    if truthy(input.get("phone")) {
        actions.push(entry("change_phone", json!({ "phone": phone10(input.get("phone"), "phone")? })));
    }
    Ok(Some(actions))
}

/// `mapXpressbeesStatus(code, status)`; a code or status that is not text hands back
/// (`.toUpperCase()` / `.toLowerCase()` on it throws in TS).
fn map_status(code: Option<&Value>, status: Option<&Value>) -> CResult<&'static str> {
    let text = |v: Option<&Value>, what: &str| -> CResult<String> {
        match v {
            None | Some(Value::Null) => Ok(String::new()),
            Some(Value::String(s)) => Ok(s.clone()),
            Some(_) => Err(port(format!("{what} is not text"))),
        }
    };
    let c = js_trim(&text(code, "status_code")?.to_uppercase()).to_string();
    let c = c.as_str();
    if c == "DL" {
        return Ok("delivered");
    }
    if c.starts_with("RT") {
        return Ok("rto");
    }
    if c == "CAN" || c.starts_with("CANCEL") {
        return Ok("cancelled");
    }
    if c == "OFD" || c == "FD" {
        return Ok("out_for_delivery");
    }
    if c == "PU" {
        return Ok("picked_up");
    }
    if c == "PP" || c == "MAN" || c == "OFP" {
        return Ok("created");
    }
    if ["IT", "EX", "UD", "NDR", "LT", "DG"].contains(&c) {
        return Ok("in_transit");
    }
    // `.replace(/[\s-]+/g, '_')`.
    let lower = text(status, "status")?.to_lowercase();
    let mut s = String::with_capacity(lower.len());
    let mut in_run = false;
    for ch in lower.chars() {
        if js_ws(ch) || ch == '-' {
            if !in_run {
                s.push('_');
            }
            in_run = true;
        } else {
            s.push(ch);
            in_run = false;
        }
    }
    if s.starts_with("rto") || s.contains("return") {
        return Ok("rto");
    }
    if s.contains("undelivered") || s == "ndr" || s.contains("exception") {
        return Ok("in_transit");
    }
    if s.contains("out_for_delivery") {
        return Ok("out_for_delivery");
    }
    if s.contains("delivered") {
        return Ok("delivered");
    }
    if s.contains("cancel") {
        return Ok("cancelled");
    }
    if s.contains("picked") {
        return Ok("picked_up");
    }
    if ["booked", "pending_pickup", "manifested", "created", "new"].contains(&s.as_str()) {
        return Ok("created");
    }
    Ok("in_transit")
}

/// `scanDescription(code, message)`.
fn scan_description(code: Option<&Value>, message: Option<&Value>) -> CResult<String> {
    let text_of = |v: Option<&Value>, what: &str| -> CResult<Option<String>> {
        match v {
            Some(Value::String(s)) if !s.is_empty() => Ok(Some(s.clone())),
            v if !truthy(v) => Ok(None),
            _ => Err(port(format!("{what} is not text"))),
        }
    };
    let text = match text_of(message, "scan message")? {
        Some(m) => m,
        None => text_of(code, "status_code")?.unwrap_or_default(),
    };
    let code_text = match code {
        Some(Value::String(s)) => s.clone(),
        None | Some(Value::Null) => String::new(),
        Some(_) => return Err(port("status_code is not text")),
    };
    let attempt = ["UD", "EX", "NDR"].contains(&js_trim(&code_text.to_uppercase()));
    let l = text.to_lowercase();
    Ok(if attempt && !(l.contains("undeliver") || l.contains("ndr")) { format!("Undelivered: {text}") } else { text })
}

fn days_in_month(y: i32, m: u32) -> u32 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29,
        _ => 28,
    }
}

/// `new Date(s).toISOString()` for the strict ECMAScript date-time forms only; any other text
/// (JS's lenient fallback parser, a local time, an out-of-range field) hands back.
fn es_date_iso(s: &str) -> CResult<String> {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{3}))?)?(Z|[+-][0-9]{2}:[0-9]{2})?)?$").expect("date regex")
    });
    let Some(c) = re.captures(s) else { return Err(port(format!("scan time JS may read differently: {s}"))) };
    let num = |i: usize| c.get(i).map(|m| m.as_str().parse::<i64>().unwrap_or(0));
    let (y, mo, d) = (num(1).unwrap_or(0), num(2).unwrap_or(0), num(3).unwrap_or(0));
    let has_time = c.get(4).is_some();
    if has_time && c.get(8).is_none() {
        return Err(port("scan time without a zone (local time)"));
    }
    let (h, mi, se, ms) = (num(4).unwrap_or(0), num(5).unwrap_or(0), num(6).unwrap_or(0), num(7).unwrap_or(0));
    if !(1..=12).contains(&mo) || d < 1 || d > i64::from(days_in_month(y as i32, mo as u32)) || h > 23 || mi > 59 || se > 59 {
        return Err(port(format!("scan time out of range: {s}")));
    }
    let offset_min = match c.get(8).map(|m| m.as_str()) {
        None | Some("Z") => 0,
        Some(z) => {
            let sign = if z.starts_with('-') { -1 } else { 1 };
            let (oh, om) = (z[1..3].parse::<i64>().unwrap_or(0), z[4..6].parse::<i64>().unwrap_or(0));
            if oh > 23 || om > 59 {
                return Err(port(format!("scan time zone out of range: {s}")));
            }
            sign * (oh * 60 + om)
        }
    };
    let date = chrono::NaiveDate::from_ymd_opt(y as i32, mo as u32, d as u32).ok_or_else(|| port("scan date"))?;
    let at = date.and_hms_milli_opt(h as u32, mi as u32, se as u32, ms as u32).ok_or_else(|| port("scan time"))?;
    let utc = at - chrono::Duration::minutes(offset_min);
    if !(0..=9999).contains(&chrono::Datelike::year(&utc)) {
        return Err(port("scan time outside four-digit years"));
    }
    Ok(utc.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
}

/// `xpressbeesTime(raw)`: "YYYY-MM-DD HH:mm" India time, else whatever `Date` reads.
fn xpressbees_time(raw: Option<&Value>) -> CResult<String> {
    let s = match raw {
        v if !truthy(v) => return Ok(EPOCH_ISO.to_string()),
        Some(Value::String(s)) => s.as_str(),
        _ => return Err(port("scan time is not text")),
    };
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}").expect("scan regex"));
    let iso = if re.is_match(s) { format!("{}+05:30", s.replacen(' ', "T", 1)) } else { s.to_string() };
    es_date_iso(&iso)
}

/// The rows `rates` keeps from a serviceability answer.
fn rates_from(data: &Value) -> CResult<Vec<Value>> {
    if data.is_null() {
        return Err(port("serviceability answered null"));
    }
    if !truthy(data.get("status")) {
        return Ok(vec![]);
    }
    let Some(Value::Array(rows)) = data.get("data") else { return Ok(vec![]) };
    let mut out = Vec::new();
    for r in rows {
        if r.is_null() {
            return Err(port("a serviceability row is null"));
        }
        if nullish(r.get("id")) {
            continue;
        }
        let total = js_number(r.get("total_charges"))?;
        if total.is_finite() && total > 0.0 {
            out.push(r.clone());
        }
    }
    Ok(out)
}

/// The same failure twice (both parallel asks), or a hand-back when they differ.
fn same_err(a: CourierErr, b: &CourierErr) -> CourierErr {
    if format!("{a:?}") == format!("{b:?}") {
        a
    } else {
        port("the two parallel serviceability asks failed differently (TS keeps whichever came first)")
    }
}

impl Xpressbees {
    /// `login`.
    async fn login(&self) -> CResult<String> {
        let body = js_json(&json!({ "email": self.email, "password": self.password }))?;
        let req = request(Method::POST, &format!("{}/users/login", self.base))
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .body(body);
        let r = courier_fetch(ID, req, TIMEOUT_MS).await?;
        let body = courier_json(ID, &r.text)?;
        if body.is_null() {
            return Err(port("login answered null"));
        }
        match body.get("data") {
            Some(Value::String(t)) if truthy(body.get("status")) && !t.is_empty() => Ok(t.clone()),
            _ => {
                let msg = match body.get("message") {
                    Some(Value::String(m)) if !m.is_empty() => m.clone(),
                    m if !truthy(m) => "Xpressbees did not return a token.".to_string(),
                    _ => return Err(port("login message is not text")),
                };
                Err(CourierErr::courier(Kind::Auth, ID, msg))
            }
        }
    }

    /// `LoginTokenCache.get`.
    async fn get_token(&self) -> CResult<String> {
        let mut slot = self.token.lock().await;
        if let Some((t, exp)) = slot.as_ref() {
            if now_ms() < exp - TOKEN_MARGIN_MS {
                return Ok(t.clone());
            }
        }
        let t = self.login().await?;
        *slot = Some((t.clone(), now_ms() + TOKEN_LIFETIME_MS));
        Ok(t)
    }

    async fn invalidate(&self) {
        *self.token.lock().await = None;
    }

    /// One call with a token (`request`'s inner `courierFetch` + `courierJson`).
    async fn send(&self, token: &str, path: &str, body: Option<&str>) -> CResult<Value> {
        let url = format!("{}{path}", self.base);
        let mut req = request(if body.is_some() { Method::POST } else { Method::GET }, &url)
            .header("Authorization", format!("Bearer {token}"))
            .header("Accept", "application/json");
        if let Some(b) = body {
            req = req.header("Content-Type", "application/json").body(b.to_string());
        }
        let r = courier_fetch(ID, req, TIMEOUT_MS).await?;
        courier_json(ID, &r.text)
    }

    /// `request` (`LoginTokenCache.withToken`): on a 401, one fresh login and one retry.
    async fn request(&self, path: &str, body: Option<&Value>) -> CResult<Value> {
        let text = match body {
            Some(b) => Some(js_json(b)?),
            None => None,
        };
        let token = self.get_token().await?;
        match self.send(&token, path, text.as_deref()).await {
            Err(CourierErr::Courier { kind: Kind::Auth, .. }) => {
                self.invalidate().await;
                let token = self.get_token().await?;
                self.send(&token, path, text.as_deref()).await
            }
            other => other,
        }
    }

    async fn rates(&self, body: &Value) -> CResult<Vec<Value>> {
        rates_from(&self.request("/courier/serviceability", Some(body)).await?)
    }

    async fn options(&self, q: &Value) -> CResult<Vec<Value>> {
        let cod = q.get("paymentMode").and_then(Value::as_str) == Some("cod");
        let weight = match q.get("weightGrams") {
            v if nullish(v) => 500.0,
            v => js_number(v)?,
        };
        let value = js_number(q.get("declaredValuePaise"))? / 100.0;
        let body = serviceability_body(q.get("originPincode"), q.get("destinationPincode"), weight, value, cod)?;
        let rows = self.rates(&body).await?;
        let mut out = Vec::new();
        for r in &rows {
            let w = js_number(r.get("chargeable_weight"))?;
            out.push(json!({
                "serviceId": js_string(r.get("id"))?,
                "serviceLabel": js_or(r.get("name"), None).cloned().unwrap_or_else(|| json!("Xpressbees")),
                "carrier": null,
                "pricePaise": js_num_value(rupees_to_paise(r.get("total_charges"))?)?,
                "minTransitDays": null,
                "maxTransitDays": null,
                "codAvailable": if cod { json!(true) } else { Value::Null },
                "charges": charges(r)?,
                "chargeableWeightGrams": if w.is_finite() && w > 0.0 { js_num_value(w)? } else { Value::Null },
            }));
        }
        Ok(out)
    }
}

impl Courier for Xpressbees {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        LABEL
    }
    fn has(&self, method: &str) -> bool {
        matches!(method, "quoteRate" | "quoteOptions" | "ndrAction" | "parseWebhook")
    }

    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let weight = match q.get("weightGrams") {
                v if nullish(v) => 500.0,
                v => js_number(v)?,
            };
            let value = match q.get("declaredValue") {
                v if nullish(v) => 0.0,
                v => js_number(v)?,
            };
            let (o, d) = (q.get("originPincode"), q.get("destinationPincode"));
            let prepaid_body = js_json(&serviceability_body(o, d, weight, value, false)?)?;
            let cod_body = js_json(&serviceability_body(o, d, weight, value, true)?)?;
            // Both asks wait on one login in TS; a failed login fails both the same way.
            let token = self.get_token().await?;
            let path = "/courier/serviceability";
            let (prepaid, cod) = tokio::join!(self.send(&token, path, Some(prepaid_body.as_str())), self.send(&token, path, Some(cod_body.as_str())));
            let auth = |r: &CResult<Value>| matches!(r, Err(CourierErr::Courier { kind: Kind::Auth, .. }));
            if auth(&prepaid) || auth(&cod) {
                return Err(port("a serviceability ask refused the token (TS's retry then depends on timing)"));
            }
            let prepaid = prepaid.and_then(|v| rates_from(&v));
            let cod = cod.and_then(|v| rates_from(&v));
            let (prepaid, cod) = match (prepaid, cod) {
                (Ok(p), Ok(c)) => (p, c),
                (Err(e @ CourierErr::Port(_)), _) | (_, Err(e @ CourierErr::Port(_))) => return Err(e),
                (Err(a), Err(b)) => return Err(same_err(a, &b)),
                (Err(e), _) | (_, Err(e)) => return Err(e),
            };
            let serviceable = !prepaid.is_empty() || !cod.is_empty();
            Ok(json!({
                "provider": ID,
                "serviceable": serviceable,
                "codAvailable": !cod.is_empty(),
                "prepaidAvailable": !prepaid.is_empty(),
                "minTransitDays": null,
                "maxTransitDays": null,
                "reason": if serviceable { Value::Null } else { json!("Xpressbees does not service this route.") },
            }))
        })
    }

    fn quote_options<'a>(&'a self, q: &'a Value) -> Fut<'a, Vec<Value>> {
        Box::pin(self.options(q))
    }

    fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
        Box::pin(async move {
            let options = self.options(q).await?;
            let mut cheapest: Option<&Value> = None;
            for o in &options {
                let p = o["pricePaise"].as_f64().unwrap_or(f64::NAN);
                let lower = match cheapest {
                    None => true,
                    Some(m) => p < m["pricePaise"].as_f64().unwrap_or(f64::NAN),
                };
                if lower {
                    cheapest = Some(o);
                }
            }
            Ok(cheapest.map(|c| json!({ "pricePaise": c["pricePaise"].clone(), "minTransitDays": null, "maxTransitDays": null })))
        })
    }

    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let body = shipment_body(input, &self.warehouse_name)?;
            let result = self.request("/shipments2", Some(&body)).await?;
            if result.is_null() {
                return Err(port("shipments2 answered null"));
            }
            let data = result.get("data");
            let awb = js_oprop(data, "awb_number");
            if !truthy(result.get("status")) || !truthy(awb) {
                let said = match js_or(result.get("message"), None) {
                    Some(m) => js_string(Some(m))?,
                    None => "no detail returned".to_string(),
                };
                return Err(rejected(format!("Xpressbees rejected the shipment: {said}")));
            }
            let awb = awb.cloned().unwrap_or(Value::Null);
            let mut out = Map::new();
            out.insert("waybill".into(), awb.clone());
            out.insert("providerRef".into(), awb);
            if let Some(label) = js_or(js_oprop(data, "label"), None) {
                out.insert("labelUrl".into(), label.clone());
            }
            Ok(Value::Object(out))
        })
    }

    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(async move {
            let result = self.request(&format!("/shipments2/track/{}", enc(waybill)), None).await?;
            if result.is_null() {
                return Err(port("track answered null"));
            }
            let data = result.get("data");
            if !truthy(result.get("status")) || !truthy(data) {
                return Err(CourierErr::courier(Kind::BadResponse, ID, "Xpressbees has no record of this AWB."));
            }
            let history: &[Value] = match js_oprop(data, "history") {
                None | Some(Value::Null) => &[],
                Some(Value::Array(a)) => a,
                Some(_) => return Err(port("history is not a list")),
            };
            let mut events: Vec<(String, Value)> = Vec::new();
            for h in history {
                if h.is_null() {
                    return Err(port("a scan is null"));
                }
                let at = xpressbees_time(h.get("event_time"))?;
                let mut e = Map::new();
                e.insert("at".into(), json!(at));
                e.insert("status".into(), json!(map_status(h.get("status_code"), None)?));
                e.insert("description".into(), json!(scan_description(h.get("status_code"), h.get("message"))?));
                if let Some(loc) = js_or(h.get("location"), None) {
                    e.insert("location".into(), loc.clone());
                }
                events.push((at, Value::Object(e)));
            }
            // Every `at` is a toISOString with a four-digit year: localeCompare orders them as bytes.
            events.sort_by(|a, b| a.0.cmp(&b.0));
            let coarse = map_status(None, js_oprop(data, "status"))?;
            let latest = events.last().and_then(|(_, e)| e.get("status").and_then(Value::as_str).map(str::to_string));
            let status = if ["cancelled", "delivered", "rto"].contains(&coarse) { coarse.to_string() } else { latest.unwrap_or_else(|| coarse.to_string()) };
            Ok(json!({ "waybill": waybill, "status": status, "events": events.into_iter().map(|(_, e)| e).collect::<Vec<_>>() }))
        })
    }

    fn cancel<'a>(&'a self, waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(async move {
            let result = self.request("/shipments2/cancel", Some(&json!({ "awb": waybill }))).await?;
            if result.is_null() {
                return Err(port("cancel answered null"));
            }
            if !truthy(result.get("status")) {
                let said = match js_or(result.get("message"), None) {
                    Some(m) => js_string(Some(m))?,
                    None => "no detail returned".to_string(),
                };
                return Err(rejected(format!("Xpressbees did not cancel the shipment: {said}")));
            }
            Ok(())
        })
    }

    fn ndr_action<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let Some(body) = ndr_body(input)? else {
                return Err(rejected("Xpressbees takes return-to-origin requests from its dashboard, not the API."));
            };
            if body.is_empty() {
                return Err(rejected("Give a new address or phone number."));
            }
            let result = self.request("/ndr/create", Some(&Value::Array(body))).await?;
            if result.is_null() {
                return Err(port("ndr/create answered null"));
            }
            if result.get("status") == Some(&Value::Bool(false)) {
                let msg = match result.get("message") {
                    Some(Value::String(m)) if !m.is_empty() => m.clone(),
                    m if !truthy(m) => "Xpressbees rejected the NDR action.".to_string(),
                    _ => return Err(port("ndr message is not text")),
                };
                return Err(rejected(msg));
            }
            Ok(json!({ "accepted": true }))
        })
    }

    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(async move {
            match self.get_token().await {
                Ok(_) => Ok(json!({ "ok": true, "message": format!("Connected to Xpressbees at {}.", self.base) })),
                Err(CourierErr::Courier { kind: Kind::Auth, .. }) => Ok(json!({
                    "ok": false,
                    "message": "Xpressbees rejected the email/password. Use the login you sign in to shipment.xpressbees.com with, and ask your Xpressbees manager to enable API access.",
                })),
                Err(CourierErr::Courier { message, .. }) | Err(CourierErr::Plain(message)) => Ok(json!({ "ok": false, "message": message })),
                Err(CourierErr::Port(w)) => Err(CourierErr::Port(w)),
            }
        })
    }
}
