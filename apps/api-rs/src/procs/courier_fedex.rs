//! FedEx (packages/shipping-fedex, FedEx REST APIs): `validateConfig`, rates with transit times
//! (`checkServiceability`, `quoteOptions`, `quoteRate`), booking with label and commercial
//! invoice (`createShipment`, then the best-effort pickup request), `track`, `cancel` and
//! `verifyCredentials`.
//!
//! OAuth: TS keeps client-credentials tokens in module memory (`tokens`, keyed by the sha256 of
//! mode, client id and secret), reused until a minute before they expire, dropped on a 401/403
//! and before `verifyCredentials`. api-rs keeps the same cache, with the same key, lifetime and
//! drops, in its own process memory: the TS and Rust processes do not share tokens, so the only
//! difference is how often `/oauth/token` is asked (FedEx keeps every issued token valid).
//!
//! FedEx's own `call` (not `courierFetch`) is mirrored, with the shared export helpers from
//! `courier_dhl` (customs lines, address wrap, India time, date parse, JSON parse, raw send).
//! Hands back (`Port`) where JS could read differently: a value TS would throw a TypeError on, a
//! date string without a zone (the server's local time in JS) or outside the plain ISO forms,
//! an amount given as text (JS coerces it), a redirect.

use super::courier_core::{
    enc, form_query, js_coalesce, js_json, js_max, js_num_value, js_oprop, js_or, js_prop, js_put, js_round, js_slice16, js_string, js_trim, js_ws, request,
    truthy, valid_pincode, CResult, Courier, CourierErr, Factory, Fut, Kind,
};
use super::courier_dhl::{
    arr_opt, as_num, cerr, customs_lines, customs_total_paise, el, find_el, india_local_time, is_domestic, is_str, iso_ms, join_text, missing_hs_code_message,
    now_ms, num_of, num_or0, opt_str, parse_js_date, parse_json, read_text, rupees, send_raw, str_of, tag, wrap_address_lines,
};
use reqwest::Method;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const ID: &str = "fedex";
const NAME: &str = "FedEx";
/// `FEDEX_TEST_URL` / `FEDEX_LIVE_URL`.
const TEST_URL: &str = "https://apis-sandbox.fedex.com";
const LIVE_URL: &str = "https://apis.fedex.com";
/// `FEDEX_CAPABILITIES`.
const CAPS: &[&str] = &["serviceability", "rates", "create_shipment", "label", "tracking", "cancel", "international"];
const TRACKING_ONLY: &str = "FedEx is connected for tracking only. Add your account number and origin PIN code and city in Apps → FedEx → Connect to ship with it.";
const QUICK_TIMEOUT_MS: u64 = 10_000;
const BOOKING_TIMEOUT_MS: u64 = 30_000;
const DEFAULT_SERVICE: &str = "FEDEX_INTERNATIONAL_PRIORITY";

/// `TRANSIT_WORDS`.
const TRANSIT_WORDS: &[(&str, f64)] = &[
    ("ONE_DAY", 1.0),
    ("TWO_DAYS", 2.0),
    ("THREE_DAYS", 3.0),
    ("FOUR_DAYS", 4.0),
    ("FIVE_DAYS", 5.0),
    ("SIX_DAYS", 6.0),
    ("SEVEN_DAYS", 7.0),
    ("EIGHT_DAYS", 8.0),
    ("NINE_DAYS", 9.0),
    ("TEN_DAYS", 10.0),
    ("ELEVEN_DAYS", 11.0),
    ("TWELVE_DAYS", 12.0),
    ("THIRTEEN_DAYS", 13.0),
    ("FOURTEEN_DAYS", 14.0),
    ("FIFTEEN_DAYS", 15.0),
];

/// Names a plain JS object inherits (`TRANSIT_WORDS[word]` finds them).
const PROTO_NAMES: &[&str] = &[
    "constructor",
    "__proto__",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "toLocaleString",
    "valueOf",
];

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: NAME,
        fields: &[
            ("clientId", false),
            ("clientSecret", true),
            ("accountNumber", false),
            ("originPincode", false),
            ("originCity", false),
            ("iec", false),
            ("mode", false),
            ("bookPickup", false),
        ],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

struct Fedex {
    client_id: String,
    client_secret: String,
    account_number: String,
    origin_pincode: String,
    origin_city: String,
    iec: Option<String>,
    live: bool,
    book_pickup: bool,
    token_key: String,
}

/// `tokens`: token and `expiresAt` (ms) per project and mode.
fn tokens() -> &'static Mutex<HashMap<String, (String, f64)>> {
    static T: OnceLock<Mutex<HashMap<String, (String, f64)>>> = OnceLock::new();
    T.get_or_init(|| Mutex::new(HashMap::new()))
}

fn port(why: impl Into<String>) -> CourierErr {
    CourierErr::port(why.into())
}

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| s(k).map(|v| js_trim(v).to_string()).unwrap_or_default();
    let mut errors = Vec::new();
    if t("clientId").is_empty() {
        errors.push("API key is required".to_string());
    }
    if t("clientSecret").is_empty() {
        errors.push("secret key is required".to_string());
    }
    let (account, pin, city) = (t("accountNumber"), t("originPincode"), t("originCity"));
    if !account.is_empty() || !pin.is_empty() || !city.is_empty() {
        if !((9..=12).contains(&account.len()) && account.bytes().all(|b| b.is_ascii_digit())) {
            errors.push("FedEx account number must be 9 digits".to_string());
        }
        if !valid_pincode(Some(&pin)) {
            errors.push("origin PIN code must be 6 digits".to_string());
        }
        if city.is_empty() {
            errors.push("origin city is required".to_string());
        }
    }
    let iec = Some(t("iec")).filter(|v| !v.is_empty());
    if let Some(i) = &iec {
        if !(i.len() == 10 && i.bytes().all(|b| b.is_ascii_alphanumeric())) {
            errors.push("IEC must be 10 letters or digits".to_string());
        }
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let live = s("mode") == Some("live");
    let client_id = t("clientId");
    let client_secret = s("clientSecret").unwrap_or_default().to_string();
    let digest = Sha256::digest(format!("{}\0{}\0{}", if live { "live" } else { "test" }, client_id, client_secret).as_bytes());
    let token_key = digest.iter().map(|b| format!("{b:02x}")).collect::<String>();
    Ok(Box::new(Fedex {
        client_id,
        client_secret,
        account_number: account,
        origin_pincode: pin,
        origin_city: city,
        iec: iec.map(|i| i.to_uppercase()),
        live,
        book_pickup: s("bookPickup") != Some("false"),
        token_key,
    }))
}

// ---- Pure mapping -----------------------------------------------------------------------------

/// `mapFedexStatus`.
fn map_status(code: Option<&Value>) -> CResult<&'static str> {
    let c = opt_str(code, "status code")?.unwrap_or("").to_uppercase();
    Ok(match c.as_str() {
        "DL" => "delivered",
        "OD" => "out_for_delivery",
        "PU" => "picked_up",
        "RS" | "RP" => "rto",
        "CA" => "cancelled",
        "OC" | "IN" | "PX" => "created",
        _ => "in_transit",
    })
}

/// `kg`: `Math.max(Math.round(grams / 10) / 100, 0.1)`.
fn kg(grams: f64) -> f64 {
    js_max(js_round(grams / 10.0) / 100.0, 0.1)
}

/// `digits`: the phone's ASCII digits, the last 15.
fn digits(phone: Option<&Value>) -> CResult<String> {
    let d: String = str_of(phone, "phone")?.chars().filter(char::is_ascii_digit).collect();
    Ok(d[d.len().saturating_sub(15)..].to_string())
}

/// `fedexAddress`.
fn fedex_address(a: &Value, force_in: bool) -> CResult<Map<String, Value>> {
    let country = if force_in || is_domestic(el(a, "country")?)? { "IN".to_string() } else { js_trim(str_of(el(a, "country")?, "country")?).to_uppercase() };
    let state = opt_str(el(a, "state")?, "state")?.map(js_trim);
    let mut m = Map::new();
    m.insert("streetLines".into(), json!(wrap_address_lines(&[el(a, "line1")?, el(a, "line2")?], 35, 3)?));
    m.insert("city".into(), json!(js_slice16(js_trim(str_of(el(a, "city")?, "city")?), 35)?));
    if let Some(s) = state {
        if !s.is_empty() && s.encode_utf16().count() <= 2 {
            m.insert("stateOrProvinceCode".into(), json!(s.to_uppercase()));
        }
    }
    m.insert("postalCode".into(), json!(js_trim(str_of(el(a, "pincode")?, "pincode")?)));
    m.insert("countryCode".into(), json!(country));
    Ok(m)
}

/// `serviceLabel(name, type)`.
fn service_label(name: Option<&Value>, type_: Option<&Value>) -> CResult<String> {
    let raw = opt_str(name, "serviceName")?.unwrap_or("");
    let cleaned: String = raw.chars().filter(|c| !matches!(c, '®' | '™' | 'Â')).collect();
    let b = cleaned.as_bytes();
    let mut rest = cleaned.as_str();
    if b.len() > 5 && b[..5].eq_ignore_ascii_case(b"fedex") {
        let after = &cleaned[5..];
        let stripped = after.trim_start_matches(js_ws);
        if stripped.len() < after.len() {
            rest = stripped;
        }
    }
    let cleaned = js_trim(rest);
    if !cleaned.is_empty() {
        return Ok(cleaned.to_string());
    }
    Ok(str_of(type_, "serviceType")?.to_lowercase().replace('_', " "))
}

/// `{ ...(dims ?? DEFAULT_BOX_CM), units: 'CM' }`.
fn dims_cm(dims: Option<&Value>) -> CResult<Value> {
    let mut m = match dims {
        None | Some(Value::Null) => {
            let mut m = Map::new();
            m.insert("length".into(), json!(10));
            m.insert("width".into(), json!(10));
            m.insert("height".into(), json!(10));
            m
        }
        Some(Value::Object(m)) => m.clone(),
        Some(_) => return Err(port("dimensionsCm is not an object")),
    };
    m.insert("units".into(), json!("CM"));
    Ok(Value::Object(m))
}

/// `x?.[0]`: nullish is None, a list its first item; anything else hands back.
fn first_of<'a>(v: Option<&'a Value>, what: &str) -> CResult<Option<&'a Value>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(a)) => Ok(a.first()),
        Some(_) => Err(port(format!("{what} is not a list"))),
    }
}

fn days_value(d: Option<f64>) -> CResult<Value> {
    match d {
        Some(n) => js_num_value(n),
        None => Ok(Value::Null),
    }
}

/// `transitDays(detail)`.
fn transit_days(detail: &Value, now: i64) -> CResult<Option<f64>> {
    let op = el(detail, "operationalDetail")?;
    let commit = el(detail, "commit")?;
    let word = js_coalesce(js_oprop(op, "transitTime"), js_oprop(js_oprop(commit, "transitDays"), "minimumTransitTime"));
    if truthy(word) {
        match word {
            Some(Value::String(w)) => {
                if PROTO_NAMES.contains(&w.as_str()) {
                    return Err(port(format!("transit word {w} names an Object.prototype member")));
                }
                if let Some((_, n)) = TRANSIT_WORDS.iter().find(|(k, _)| *k == w.as_str()) {
                    return Ok(Some(*n));
                }
            }
            Some(Value::Array(_)) => return Err(port("transit time is a list")),
            _ => {}
        }
    }
    let date = js_coalesce(js_oprop(op, "deliveryDate"), js_oprop(js_oprop(commit, "dateDetail"), "dayFormat"));
    if !truthy(date) {
        return Ok(None);
    }
    let ms = parse_js_date(str_of(date, "delivery date")?)?;
    let days = ((ms - now) as f64 / 86_400_000.0).ceil();
    Ok((days.is_finite() && days > 0.0).then_some(days))
}

/// A money amount read after a truthiness check: a number, else hands back (JS coerces text).
fn amount(v: Option<&Value>, what: &str) -> CResult<f64> {
    num_of(v, what)
}

fn paise(n: f64) -> CResult<Value> {
    js_num_value(js_round(n * 100.0))
}

/// `toOption(detail)`.
fn to_option(detail: &Value, now: i64) -> CResult<Option<Value>> {
    let service = el(detail, "serviceType")?;
    if !truthy(service) {
        return Ok(None);
    }
    let rated = find_el(arr_opt(el(detail, "ratedShipmentDetails")?, "ratedShipmentDetails")?, |r| {
        Ok(is_str(el(r, "currency")?, "INR") && as_num(el(r, "totalNetCharge")?).is_some())
    })?;
    let Some(rated) = rated else { return Ok(None) };
    let net = as_num(el(rated, "totalNetCharge")?).unwrap_or(0.0);
    if net <= 0.0 {
        return Ok(None);
    }
    let srd = el(rated, "shipmentRateDetail")?;
    let mut charges = Vec::new();
    let freight = num_or0(el(rated, "totalBaseCharge")?, "totalBaseCharge")? - num_or0(js_oprop(srd, "totalFreightDiscount"), "totalFreightDiscount")?;
    if freight > 0.0 {
        charges.push(json!({ "kind": "freight", "pricePaise": paise(freight)? }));
    }
    match js_oprop(srd, "surCharges") {
        None | Some(Value::Null) | Some(Value::String(_)) => {}
        Some(Value::Array(list)) => {
            for s in list {
                let a = el(s, "amount")?;
                if !truthy(a) {
                    continue;
                }
                let a = amount(a, "surcharge amount")?;
                if a <= 0.0 {
                    continue;
                }
                let ty = el(s, "type")?;
                let kind = if is_str(ty, "FUEL") {
                    "fuel"
                } else if is_str(ty, "INSURED_VALUE") {
                    "insurance"
                } else {
                    "other"
                };
                charges.push(json!({ "kind": kind, "pricePaise": paise(a)? }));
            }
        }
        Some(_) => return Err(port("surCharges is not a list")),
    }
    let vat = el(rated, "totalVatCharge")?;
    if truthy(vat) {
        let v = amount(vat, "totalVatCharge")?;
        if v > 0.0 {
            charges.push(json!({ "kind": "gst", "pricePaise": paise(v)? }));
        }
    }
    let billing = js_oprop(srd, "totalBillingWeight");
    let bval = js_oprop(billing, "value");
    let chargeable = if truthy(bval) && is_str(js_oprop(billing, "units"), "KG") { js_num_value(js_round(amount(bval, "billing weight")? * 1000.0))? } else { Value::Null };
    let days = transit_days(detail, now)?;
    Ok(Some(json!({
        "serviceId": service.cloned().unwrap_or(Value::Null),
        "serviceLabel": service_label(el(detail, "serviceName")?, service)?,
        "carrier": null,
        "pricePaise": paise(net)?,
        "minTransitDays": days_value(days)?,
        "maxTransitDays": days_value(days)?,
        "codAvailable": false,
        "charges": charges,
        "chargeableWeightGrams": chargeable,
    })))
}

fn closed(reason: &str) -> Value {
    json!({
        "provider": ID,
        "serviceable": false,
        "codAvailable": false,
        "prepaidAvailable": false,
        "minTransitDays": null,
        "maxTransitDays": null,
        "reason": reason,
    })
}

/// A shipper/recipient contact (`personName`, `companyName`?, `phoneNumber`, `emailAddress`?).
fn contact(a: &Value, company: bool, email: bool) -> CResult<Value> {
    let name = str_of(el(a, "name")?, "name")?;
    let mut m = Map::new();
    m.insert("personName".into(), json!(js_slice16(name, 70)?));
    if company {
        m.insert("companyName".into(), json!(js_slice16(name, 35)?));
    }
    m.insert("phoneNumber".into(), json!(digits(el(a, "phone")?)?));
    if email {
        let e = el(a, "email")?;
        if truthy(e) {
            m.insert("emailAddress".into(), json!(js_slice16(str_of(e, "email")?, 80)?));
        }
    }
    Ok(Value::Object(m))
}

// ---- Provider ---------------------------------------------------------------------------------

impl Fedex {
    fn base(&self) -> &'static str {
        if self.live {
            LIVE_URL
        } else {
            TEST_URL
        }
    }

    fn pickup_type(&self) -> &'static str {
        if self.book_pickup {
            "CONTACT_FEDEX_TO_SCHEDULE"
        } else {
            "DROPOFF_AT_FEDEX_LOCATION"
        }
    }

    fn can_ship(&self) -> bool {
        !self.account_number.is_empty() && !self.origin_pincode.is_empty()
    }

    fn drop_token(&self) {
        if let Ok(mut g) = tokens().lock() {
            g.remove(&self.token_key);
        }
    }

    /// `token()`: the cached bearer token, or a fresh client-credentials grant.
    async fn token(&self) -> CResult<String> {
        let cached = tokens().lock().ok().and_then(|g| g.get(&self.token_key).cloned());
        if let Some((tok, expires_at)) = cached {
            if expires_at > now_ms() as f64 {
                return Ok(tok);
            }
        }
        let body = form_query(&[("grant_type", "client_credentials".to_string()), ("client_id", self.client_id.clone()), ("client_secret", self.client_secret.clone())]);
        let req = request(Method::POST, &format!("{}/oauth/token", self.base())).header("Content-Type", "application/x-www-form-urlencoded").body(body);
        let res = send_raw(ID, NAME, req, QUICK_TIMEOUT_MS).await?;
        let status = res.status().as_u16();
        if status == 401 || status == 403 || status == 400 {
            return Err(cerr(Kind::Auth, ID, "FedEx rejected the API key or secret.", Some(status)));
        }
        if !(200..300).contains(&status) {
            return Err(cerr(Kind::Unavailable, ID, format!("FedEx returned HTTP {status}."), Some(status)));
        }
        let text = read_text(res).await?;
        let body = parse_json(&text)?.unwrap_or_else(|| json!({}));
        let tok = js_prop(Some(&body), "access_token")?;
        if !truthy(tok) {
            return Err(cerr(Kind::BadResponse, ID, "FedEx sent no access token.", None));
        }
        let tok = str_of(tok, "access_token")?.to_string();
        let expires_in = match js_prop(Some(&body), "expires_in")? {
            None | Some(Value::Null) => 3600.0,
            v => super::courier_core::js_number(v)?,
        };
        let lifetime = js_max(expires_in - 60.0, 30.0) * 1000.0;
        if let Ok(mut g) = tokens().lock() {
            g.insert(self.token_key.clone(), (tok.clone(), now_ms() as f64 + lifetime));
        }
        Ok(tok)
    }

    /// `call`: one authorised JSON request.
    async fn call(&self, method: Method, path: &str, body: &Value, timeout_ms: u64) -> CResult<Value> {
        let text_body = js_json(body)?;
        let token = self.token().await?;
        let req = request(method, &format!("{}{}", self.base(), path))
            .header("Authorization", format!("Bearer {token}"))
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .header("X-locale", "en_US")
            .body(text_body);
        let res = send_raw(ID, NAME, req, timeout_ms).await?;
        let status = res.status().as_u16();
        if status == 401 || status == 403 {
            self.drop_token();
            return Err(cerr(Kind::Auth, ID, "FedEx rejected the credentials.", Some(status)));
        }
        if status == 429 {
            return Err(cerr(Kind::RateLimited, ID, "FedEx is rate limiting us.", Some(status)));
        }
        let text = read_text(res).await?;
        if !(200..300).contains(&status) {
            let problem = parse_json(&text)?.unwrap_or_else(|| json!({}));
            let errors = match js_prop(Some(&problem), "errors")? {
                None | Some(Value::Null) => &[][..],
                Some(Value::Array(a)) => a.as_slice(),
                Some(_) => return Err(port("errors is not a list")),
            };
            let mut parts = Vec::new();
            for e in errors {
                let m = el(e, "message")?;
                if truthy(m) {
                    parts.push(join_text(m)?);
                }
            }
            let detail = parts.join(" ");
            let kind = if status >= 500 { Kind::Unavailable } else { Kind::Rejected };
            let msg = if detail.is_empty() { format!("FedEx returned HTTP {status}.") } else { format!("FedEx: {detail}") };
            return Err(cerr(kind, ID, msg, Some(status)));
        }
        parse_json(&text)?.ok_or_else(|| cerr(Kind::BadResponse, ID, "FedEx returned a non-JSON body.", None))
    }

    async fn rates(&self, q: &Value, now: i64) -> CResult<Vec<Value>> {
        let weight = json!({ "units": "KG", "value": js_num_value(kg(num_of(q.get("weightGrams"), "weightGrams")?))? });
        let mut recipient = Map::new();
        recipient.insert("postalCode".into(), json!(js_trim(str_of(q.get("destinationPincode"), "destinationPincode")?)));
        let city = q.get("destinationCity");
        if truthy(city) {
            recipient.insert("city".into(), json!(js_slice16(js_trim(str_of(city, "destinationCity")?), 35)?));
        }
        recipient.insert("countryCode".into(), json!(js_trim(str_of(q.get("destinationCountry"), "destinationCountry")?).to_uppercase()));
        let declared = num_of(q.get("declaredValuePaise"), "declaredValuePaise")?;
        let body = json!({
            "accountNumber": { "value": self.account_number },
            "rateRequestControlParameters": { "returnTransitTimes": true },
            "requestedShipment": {
                "shipper": { "address": { "postalCode": self.origin_pincode, "city": self.origin_city, "countryCode": "IN" } },
                "recipient": { "address": Value::Object(recipient) },
                "pickupType": self.pickup_type(),
                "rateRequestType": ["ACCOUNT"],
                "preferredCurrency": "INR",
                "shipDateStamp": india_local_time(now, 0)?[..10].to_string(),
                "requestedPackageLineItems": [{ "weight": weight, "dimensions": dims_cm(q.get("dimensionsCm"))? }],
                "customsClearanceDetail": {
                    "dutiesPayment": { "paymentType": "RECIPIENT" },
                    "commodities": [{
                        "description": "Goods",
                        "quantity": 1,
                        "quantityUnits": "PCS",
                        "weight": weight,
                        "customsValue": { "amount": js_num_value(rupees(declared))?, "currency": "INR" },
                    }],
                },
            },
        });
        let data = self.call(Method::POST, "/rate/v1/rates/quotes", &body, QUICK_TIMEOUT_MS).await?;
        Ok(arr_opt(js_oprop(js_prop(Some(&data), "output")?, "rateReplyDetails"), "rateReplyDetails")?.to_vec())
    }

    async fn options(&self, q: &Value) -> CResult<Vec<Value>> {
        if is_domestic(q.get("destinationCountry"))? || !self.can_ship() {
            return Ok(vec![]);
        }
        let now = now_ms();
        let details = self.rates(q, now).await?;
        let mut out = Vec::new();
        for d in &details {
            if let Some(o) = to_option(d, now)? {
                out.push(o);
            }
        }
        Ok(out)
    }

    async fn serviceability_inner(&self, q: &Value) -> CResult<Value> {
        if is_domestic(q.get("destinationCountry"))? {
            return Ok(closed("FedEx ships from India to other countries only."));
        }
        if !self.can_ship() {
            return Ok(closed(TRACKING_ONLY));
        }
        let mut rq = Map::new();
        js_put(&mut rq, "originPincode", q.get("originPincode"));
        js_put(&mut rq, "destinationPincode", q.get("destinationPincode"));
        js_put(&mut rq, "destinationCountry", q.get("destinationCountry"));
        js_put(&mut rq, "destinationCity", q.get("destinationCity"));
        let weight = match q.get("weightGrams") {
            None | Some(Value::Null) => json!(500),
            Some(v) => v.clone(),
        };
        rq.insert("weightGrams".into(), weight);
        let declared = num_or0(q.get("declaredValue"), "declaredValue")?;
        rq.insert("declaredValuePaise".into(), js_num_value(js_round(declared * 100.0))?);
        rq.insert("paymentMode".into(), json!("prepaid"));
        let options = self.options(&Value::Object(rq)).await?;
        if options.is_empty() {
            return Ok(closed("FedEx offers no service to this address."));
        }
        let days: Vec<f64> = options.iter().filter_map(|o| o.get("minTransitDays").and_then(Value::as_f64)).collect();
        let (min, max) = if days.is_empty() {
            (Value::Null, Value::Null)
        } else {
            (js_num_value(days.iter().cloned().fold(f64::INFINITY, f64::min))?, js_num_value(days.iter().cloned().fold(f64::NEG_INFINITY, f64::max))?)
        };
        Ok(json!({
            "provider": ID,
            "serviceable": true,
            "codAvailable": false,
            "prepaidAvailable": true,
            "minTransitDays": min,
            "maxTransitDays": max,
            "reason": null,
        }))
    }

    /// `buildShipmentPayload`.
    fn build_payload(&self, input: &Value) -> CResult<Value> {
        let lines = match customs_lines(input)? {
            Ok(l) => l,
            Err(missing) => return Err(cerr(Kind::Rejected, ID, missing_hs_code_message(NAME, &missing), None)),
        };
        let gstin = opt_str(js_prop(Some(input), "exporterGstin")?, "exporterGstin")?.map(js_trim).filter(|g| !g.is_empty());
        let value = json!({ "amount": js_num_value(rupees(customs_total_paise(&lines)))?, "currency": "INR" });
        let from = js_prop(Some(input), "from")?.ok_or_else(|| port("input.from is missing"))?;
        let to = js_prop(Some(input), "to")?.ok_or_else(|| port("input.to is missing"))?;
        let order_no = js_string(js_prop(Some(input), "orderNumber")?)?;
        let service = js_prop(Some(input), "serviceId")?;

        let mut shipper = Map::new();
        shipper.insert("contact".into(), contact(from, true, false)?);
        shipper.insert("address".into(), Value::Object(fedex_address(from, true)?));
        if let Some(g) = gstin {
            shipper.insert("tins".into(), json!([{ "number": g, "tinType": "BUSINESS_NATIONAL" }]));
        }
        let mut to_address = fedex_address(to, false)?;
        to_address.insert("residential".into(), json!(true));

        let mut invoice = Map::new();
        invoice.insert("shipmentPurpose".into(), json!("SOLD"));
        invoice.insert("termsOfSale".into(), json!("DAP"));
        invoice.insert("customerReferences".into(), json!([{ "customerReferenceType": "INVOICE_NUMBER", "value": order_no }]));
        if let Some(iec) = &self.iec {
            invoice.insert("specialInstructions".into(), json!(format!("IEC: {iec}")));
        }
        let mut commodities = Vec::new();
        for l in &lines {
            commodities.push(json!({
                "description": js_slice16(l.title_str()?, 450)?,
                "countryOfManufacture": l.country_of_origin,
                "harmonizedCode": l.hs_code,
                "quantity": js_num_value(l.quantity)?,
                "quantityUnits": "PCS",
                "unitPrice": { "amount": js_num_value(rupees(l.unit_price_paise))?, "currency": "INR" },
                "customsValue": { "amount": js_num_value(rupees(l.unit_price_paise * l.quantity))?, "currency": "INR" },
                "weight": { "units": "KG", "value": js_num_value(kg(l.unit_weight_grams * l.quantity))? },
            }));
        }
        let weight = num_of(js_prop(Some(input), "weightGrams")?, "weightGrams")?;
        Ok(json!({
            "labelResponseOptions": "LABEL",
            "accountNumber": { "value": self.account_number },
            "requestedShipment": {
                "shipDatestamp": india_local_time(now_ms(), 0)?[..10].to_string(),
                "serviceType": if truthy(service) { service.cloned().unwrap_or(Value::Null) } else { json!(DEFAULT_SERVICE) },
                "packagingType": "YOUR_PACKAGING",
                "pickupType": self.pickup_type(),
                "shipper": Value::Object(shipper),
                "recipients": [{ "contact": contact(to, false, true)?, "address": Value::Object(to_address) }],
                "shippingChargesPayment": { "paymentType": "SENDER" },
                "labelSpecification": { "imageType": "PDF", "labelStockType": "PAPER_85X11_TOP_HALF_LABEL" },
                "customsClearanceDetail": {
                    "dutiesPayment": { "paymentType": "RECIPIENT" },
                    "isDocumentOnly": false,
                    "totalCustomsValue": value,
                    "commercialInvoice": Value::Object(invoice),
                    "commodities": commodities,
                },
                "shippingDocumentSpecification": {
                    "shippingDocumentTypes": ["COMMERCIAL_INVOICE"],
                    "commercialInvoiceDetail": { "documentFormat": { "docType": "PDF", "stockType": "PAPER_LETTER" } },
                },
                "requestedPackageLineItems": [{
                    "weight": { "units": "KG", "value": js_num_value(kg(weight))? },
                    "dimensions": dims_cm(js_prop(Some(input), "dimensionsCm")?)?,
                    "customerReferences": [{ "customerReferenceType": "CUSTOMER_REFERENCE", "value": format!("Order {order_no}") }],
                }],
            },
        }))
    }

    /// `requestPickup`: today when booked before 3 pm in India, else tomorrow from 10 am.
    async fn request_pickup(&self, input: &Value, tracking: &Value) -> CResult<()> {
        let now = now_ms();
        let local = india_local_time(now, 0)?;
        let hour: u32 = local[11..13].parse().unwrap_or(0);
        let same_day = hour < 15;
        let ready = if same_day { format!("{}Z", &iso_ms(now + 30 * 60_000)?[..19]) } else { format!("{}T04:30:00Z", &india_local_time(now, 24 * 60)?[..10]) };
        let from = js_prop(Some(input), "from")?.ok_or_else(|| port("input.from is missing"))?;
        let weight = num_of(js_prop(Some(input), "weightGrams")?, "weightGrams")?;
        let body = json!({
            "associatedAccountNumber": { "value": self.account_number },
            "originDetail": {
                "pickupLocation": { "contact": contact(from, true, false)?, "address": Value::Object(fedex_address(from, true)?) },
                "readyDateTimestamp": ready,
                "customerCloseTime": "18:00:00",
                "pickupDateType": if same_day { "SAME_DAY" } else { "FUTURE_DAY" },
                "packageLocation": "FRONT",
            },
            "carrierCode": "FDXE",
            "countryRelationships": "INTERNATIONAL",
            "totalWeight": { "units": "KG", "value": js_num_value(kg(weight))? },
            "packageCount": 1,
            "trackingNumber": tracking,
        });
        self.call(Method::POST, "/pickup/v1/pickups", &body, QUICK_TIMEOUT_MS).await?;
        Ok(())
    }

    async fn create_inner(&self, input: &Value) -> CResult<Value> {
        let to = js_prop(Some(input), "to")?;
        if is_domestic(js_prop(to, "country")?)? {
            return Err(cerr(Kind::Rejected, ID, "FedEx ships from India to other countries only. Book this order with a domestic courier.", None));
        }
        if is_str(js_prop(Some(input), "paymentMode")?, "cod") {
            return Err(cerr(Kind::Rejected, ID, "FedEx exports cannot collect cash on delivery.", None));
        }
        if !self.can_ship() {
            return Err(cerr(Kind::Rejected, ID, TRACKING_ONLY, None));
        }
        let payload = self.build_payload(input)?;
        let data = self.call(Method::POST, "/ship/v1/shipments", &payload, BOOKING_TIMEOUT_MS).await?;
        let shipment = first_of(js_oprop(js_prop(Some(&data), "output")?, "transactionShipments"), "transactionShipments")?;
        let master = js_oprop(shipment, "masterTrackingNumber");
        let waybill = if master.is_some() && !master.is_some_and(Value::is_null) {
            master
        } else {
            js_oprop(first_of(js_oprop(shipment, "pieceResponses"), "pieceResponses")?, "trackingNumber")
        };
        let (Some(shipment), true) = (shipment.filter(|s| truthy(Some(*s))), truthy(waybill)) else {
            return Err(cerr(Kind::BadResponse, ID, "FedEx booked nothing: no tracking number came back.", None));
        };
        let waybill = waybill.cloned().unwrap_or(Value::Null);
        let to_doc = |d: &Value, out: &mut Vec<Value>| -> CResult<()> {
            let label = el(d, "encodedLabel")?;
            if !truthy(label) {
                return Ok(());
            }
            if opt_str(el(d, "docType")?, "docType")?.unwrap_or("PDF").to_uppercase() != "PDF" {
                return Ok(());
            }
            let ct = el(d, "contentType")?;
            let kind = if is_str(ct, "LABEL") {
                "label"
            } else if is_str(ct, "COMMERCIAL_INVOICE") {
                "commercial_invoice"
            } else {
                "other"
            };
            out.push(json!({ "kind": kind, "pdfBase64": label.cloned().unwrap_or(Value::Null) }));
            Ok(())
        };
        let mut documents = Vec::new();
        let pieces = arr_opt(el(shipment, "pieceResponses")?, "pieceResponses")?;
        for p in pieces {
            for d in arr_opt(el(p, "packageDocuments")?, "packageDocuments")? {
                to_doc(d, &mut documents)?;
            }
        }
        for d in arr_opt(el(shipment, "shipmentDocuments")?, "shipmentDocuments")? {
            to_doc(d, &mut documents)?;
        }
        let label_url = match find_el(arr_opt(js_oprop(pieces.first(), "packageDocuments"), "packageDocuments")?, |d| Ok(truthy(el(d, "url")?)))? {
            Some(d) => el(d, "url")?,
            None => None,
        };
        let rate_details = js_oprop(js_oprop(el(shipment, "completedShipmentDetail")?, "shipmentRating"), "shipmentRateDetails");
        let charge = match find_el(arr_opt(rate_details, "shipmentRateDetails")?, |r| Ok(is_str(el(r, "currency")?, "INR") && as_num(el(r, "totalNetCharge")?).is_some()))? {
            Some(r) => as_num(el(r, "totalNetCharge")?),
            None => None,
        };
        if self.book_pickup {
            // Best effort, as TS's `.catch(() => undefined)`: a failed pickup never undoes the booking.
            let _ = self.request_pickup(input, &waybill).await;
        }
        let mut out = Map::new();
        out.insert("waybill".into(), waybill.clone());
        out.insert("providerRef".into(), waybill);
        if !documents.is_empty() {
            out.insert("documents".into(), Value::Array(documents));
        } else if truthy(label_url) {
            out.insert("labelUrl".into(), label_url.cloned().unwrap_or(Value::Null));
        }
        if let Some(c) = charge {
            if c != 0.0 && c > 0.0 {
                out.insert("chargePaise".into(), paise(c)?);
            }
        }
        Ok(Value::Object(out))
    }

    async fn track_inner(&self, waybill: &str) -> CResult<Value> {
        let body = json!({ "includeDetailedScans": true, "trackingInfo": [{ "trackingNumberInfo": { "trackingNumber": waybill } }] });
        let data = self.call(Method::POST, "/track/v1/trackingnumbers", &body, QUICK_TIMEOUT_MS).await?;
        let complete = first_of(js_oprop(js_prop(Some(&data), "output")?, "completeTrackResults"), "completeTrackResults")?;
        let result = first_of(js_oprop(complete, "trackResults"), "trackResults")?;
        let error = js_oprop(result, "error");
        let Some(result) = result.filter(|r| truthy(Some(*r)) && !truthy(error)) else {
            let m = js_oprop(error, "message");
            let msg = if truthy(m) { format!("FedEx: {}", js_string(m)?) } else { "FedEx has no record of this tracking number.".to_string() };
            return Err(cerr(Kind::BadResponse, ID, msg, None));
        };
        let mut events: Vec<(String, Value)> = Vec::new();
        for e in arr_opt(el(result, "scanEvents")?, "scanEvents")? {
            let at = match el(e, "date")? {
                None | Some(Value::Null) => iso_ms(0)?,
                Some(Value::String(s)) => iso_ms(parse_js_date(s)?)?,
                Some(_) => return Err(port("scan date is not a string")),
            };
            let loc = el(e, "scanLocation")?;
            let mut parts = Vec::new();
            for x in [js_oprop(loc, "city"), js_oprop(loc, "countryCode")] {
                if truthy(x) {
                    parts.push(join_text(x)?);
                }
            }
            let place = parts.join(", ");
            let ty = el(e, "eventType")?;
            let mut ev = Map::new();
            ev.insert("at".into(), json!(at));
            ev.insert("status".into(), json!(map_status(js_or(el(e, "derivedStatusCode")?, ty))?));
            ev.insert("description".into(), js_or(js_or(el(e, "eventDescription")?, ty), None).cloned().unwrap_or_else(|| json!("")));
            if !place.is_empty() {
                ev.insert("location".into(), json!(place));
            }
            events.push((at, Value::Object(ev)));
        }
        events.sort_by(|a, b| a.0.cmp(&b.0));
        let latest = el(result, "latestStatusDetail")?;
        let status = if truthy(latest) {
            json!(map_status(js_or(js_oprop(latest, "derivedCode"), js_oprop(latest, "code")))?)
        } else {
            events.last().and_then(|(_, e)| e.get("status").cloned()).unwrap_or_else(|| json!("created"))
        };
        let expected = match find_el(arr_opt(el(result, "dateAndTimes")?, "dateAndTimes")?, |d| Ok(is_str(el(d, "type")?, "ESTIMATED_DELIVERY")))? {
            Some(d) => el(d, "dateTime")?,
            None => None,
        };
        let mut out = Map::new();
        out.insert("waybill".into(), json!(waybill));
        out.insert("status".into(), status);
        out.insert("events".into(), Value::Array(events.into_iter().map(|(_, e)| e).collect()));
        out.insert("trackingUrl".into(), json!(format!("https://www.fedex.com/fedextrack/?trknbr={}", enc(waybill))));
        if truthy(expected) {
            out.insert("expectedDate".into(), json!(js_slice16(str_of(expected, "estimated delivery")?, 10)?));
        }
        Ok(Value::Object(out))
    }

    async fn cancel_inner(&self, waybill: &str) -> CResult<()> {
        let body = json!({
            "accountNumber": { "value": self.account_number },
            "senderCountryCode": "IN",
            "deletionControl": "DELETE_ALL_PACKAGES",
            "trackingNumber": waybill,
        });
        let data = self.call(Method::PUT, "/ship/v1/shipments/cancel", &body, QUICK_TIMEOUT_MS).await?;
        let output = js_prop(Some(&data), "output")?;
        if !truthy(js_oprop(output, "cancelledShipment")) {
            let m = js_oprop(output, "message");
            let tail = if truthy(m) { format!(": {}", js_string(m)?) } else { ".".to_string() };
            return Err(cerr(Kind::Rejected, ID, format!("FedEx did not cancel the shipment{tail}"), None));
        }
        Ok(())
    }

    async fn verify_inner(&self) -> CResult<Value> {
        self.drop_token();
        match self.token().await {
            Ok(_) => Ok(json!({
                "ok": true,
                "message": format!("Connected to FedEx ({}). The API key and secret work.", if self.live { "live" } else { "test" }),
            })),
            Err(CourierErr::Courier { kind: Kind::Auth, .. }) => Ok(json!({
                "ok": false,
                "message": "FedEx did not accept this API key and secret. Copy both again from your project on developer.fedex.com, and check Test or Live matches the project.",
            })),
            Err(CourierErr::Courier { message, .. }) | Err(CourierErr::Plain(message)) => Ok(json!({ "ok": false, "message": message })),
            Err(e) => Err(e),
        }
    }
}

fn t(e: CourierErr) -> CourierErr {
    tag(ID, e)
}

impl Courier for Fedex {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        NAME
    }
    fn field(&self, name: &str) -> Option<Value> {
        match name {
            "coverage" => Some(json!("international")),
            _ => None,
        }
    }
    fn has(&self, method: &str) -> bool {
        matches!(method, "quoteRate" | "quoteOptions")
    }
    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move { self.serviceability_inner(q).await.map_err(t) })
    }
    fn quote_options<'a>(&'a self, q: &'a Value) -> Fut<'a, Vec<Value>> {
        Box::pin(async move { self.options(q).await.map_err(t) })
    }
    fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
        Box::pin(async move {
            let options = self.options(q).await.map_err(t)?;
            let mut min: Option<&Value> = None;
            for o in &options {
                let p = o.get("pricePaise").and_then(Value::as_f64).unwrap_or(f64::NAN);
                if min.map_or(true, |m| p < m.get("pricePaise").and_then(Value::as_f64).unwrap_or(f64::NAN)) {
                    min = Some(o);
                }
            }
            Ok(min.map(|c| json!({ "pricePaise": c["pricePaise"], "minTransitDays": c["minTransitDays"], "maxTransitDays": c["maxTransitDays"] })))
        })
    }
    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move { self.create_inner(input).await.map_err(t) })
    }
    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(async move { self.track_inner(waybill).await.map_err(t) })
    }
    fn cancel<'a>(&'a self, waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(async move { self.cancel_inner(waybill).await.map_err(t) })
    }
    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(async move { self.verify_inner().await.map_err(t) })
    }
}
