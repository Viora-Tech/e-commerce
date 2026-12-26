//! India Post (packages/shipping-indiapost): `validateConfig` (with `parseTariffOverride`), the
//! published Speed Post Parcel tariff (`data/speed-post-parcel-tariff.ts`, `tariff.ts`), zones
//! and transit days (`zones.ts`), the PIN code directory (`pin-directory.ts`: data.gov.in with
//! the merchant's key, then the bundled directory file, then the digits), article numbers
//! (`article-number.ts`), and the provider: `checkServiceability`, `quoteOptions`, `quoteRate`,
//! `createShipment` (no courier call: the merchant booked at the counter), `track` (always
//! refused: no feed), `cancel` (ours only) and `verifyCredentials`.
//!
//! Booking and tracking are manual in TS too, so the only HTTP call is the optional data.gov.in
//! PIN code lookup (`courierFetch('data.gov.in', ..)`).
//!
//! Hands back (`Port`): the bundled directory file is not found from api-rs' folder (TS may
//! find it from its own); a PIN code or weight of an odd type (TS would coerce or throw a
//! TypeError somewhere we would have to guess).

use super::courier_core::{
    courier_fetch, courier_json, enc, form_query, js_num_value, js_round, js_slice16, js_str_to_number, js_string, js_trim, js_ws, request, valid_pincode, CResult, Courier, CourierErr,
    Factory, Fut, Kind, TIMEOUT_MS,
};
use reqwest::Method;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const ID: &str = "india-post";
const LABEL: &str = "India Post";
/// `INDIA_POST_CAPABILITIES`.
const CAPS: &[&str] = &["serviceability", "rates", "create_shipment", "label", "cancel"];
/// `INDIA_POST_TRACKING_PAGE`.
const TRACKING_PAGE: &str = "https://www.indiapost.gov.in/";
/// `PINCODE_API_URL`.
const PINCODE_API_URL: &str = "https://api.data.gov.in/resource/5c2f62fe-5afa-4119-a499-fec9d604d5bd";
/// pin-directory.ts `PROVIDER` (only the "no key" error names it).
const DIR_PROVIDER: &str = "India Post";
/// The provider name pin-directory.ts gives `courierFetch` / `courierJson`.
const API: &str = "data.gov.in";
const DAY_MS: i64 = 24 * 60 * 60_000;
const CACHE_MAX: usize = 5_000;
const OFFICES_SHOWN: usize = 5;
/// `MAX_PARCEL_GRAMS`.
const MAX_PARCEL_GRAMS: f64 = 35_000.0;
/// `GST_RATE`.
const GST_RATE: f64 = 0.18;
/// `REGISTRATION_RUPEES`.
const REGISTRATION_RUPEES: f64 = 5.0;
const SPEED_POST: &str = "speed_post";
const SPEED_POST_REGISTERED: &str = "speed_post_registered";
const PINCODE_DIRECTORY_FILE: &str = "packages/shipping/data/pincode-directory.json.gz";

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: ID,
        label: LABEL,
        fields: &[
            ("originPincode", false),
            ("customerId", false),
            ("contractRates", false),
            ("codEnabled", false),
            ("codFeeRupees", false),
            ("dataGovApiKey", true),
            ("tariffOverride", false),
        ],
        capabilities: CAPS,
        serviceability_without_credentials: false,
        make,
    })
}

fn port(why: impl Into<String>) -> CourierErr {
    CourierErr::port(format!("{ID}: {}", why.into()))
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

// ---- Tariff (data/speed-post-parcel-tariff.ts, tariff.ts) -------------------------------------

/// `TariffCard`: slabs of (upToGrams, rupees per zone), then rupees per further kilogram. Zones
/// in India Post's column order: local, withinState, metro, otherStates.
#[derive(Clone, Debug)]
struct Card {
    slabs: Vec<(f64, [f64; 4])>,
    additional: [f64; 4],
}

/// `RETAIL_TARIFF`.
fn retail_tariff() -> Card {
    Card {
        slabs: vec![
            (500.0, [28.0, 76.0, 82.0, 90.0]),
            (1000.0, [48.0, 101.0, 137.0, 143.0]),
            (1500.0, [60.0, 130.0, 182.0, 228.0]),
            (2000.0, [87.0, 178.0, 254.0, 319.0]),
            (3000.0, [116.0, 243.0, 355.0, 450.0]),
            (4000.0, [145.0, 298.0, 441.0, 560.0]),
            (5000.0, [174.0, 361.0, 539.0, 686.0]),
        ],
        additional: [35.0, 60.0, 95.0, 120.0],
    }
}

/// `CONTRACTUAL_TARIFF`.
fn contractual_tariff() -> Card {
    Card {
        slabs: vec![
            (500.0, [28.0, 36.0, 40.0, 47.0]),
            (1000.0, [31.0, 49.0, 65.0, 71.0]),
            (1500.0, [36.0, 64.0, 110.0, 150.0]),
            (2000.0, [45.0, 89.0, 140.0, 190.0]),
            (3000.0, [57.0, 111.0, 190.0, 250.0]),
            (4000.0, [69.0, 133.0, 235.0, 305.0]),
            (5000.0, [81.0, 156.0, 275.0, 350.0]),
        ],
        additional: [15.0, 25.0, 60.0, 65.0],
    }
}

const TARIFF_ZONES: [&str; 4] = ["local", "withinState", "metro", "otherStates"];

/// `TariffPrice`.
struct Price {
    freight: f64,
    registration: f64,
    cod_fee: f64,
    gst: f64,
    total: f64,
}

/// `freightRupees`.
fn freight_rupees(card: &Card, zone: usize, weight_grams: f64) -> Option<f64> {
    if weight_grams > MAX_PARCEL_GRAMS {
        return None;
    }
    let grams = 1f64.max(weight_grams.ceil());
    if let Some(slab) = card.slabs.iter().find(|s| grams <= s.0) {
        return Some(slab.1[zone]);
    }
    let last = card.slabs.last()?;
    let extra_kg = ((grams - last.0) / 1000.0).ceil();
    Some(last.1[zone] + extra_kg * card.additional[zone])
}

/// `priceParcel`.
fn price_parcel(card: &Card, zone: usize, weight_grams: f64, registered: bool, cod_fee_paise: f64) -> Option<Price> {
    let rupees = freight_rupees(card, zone, weight_grams)?;
    let freight = rupees * 100.0;
    let registration = if registered { REGISTRATION_RUPEES * 100.0 } else { 0.0 };
    let cod_fee = 0f64.max(js_round(cod_fee_paise));
    let gst = js_round((freight + registration + cod_fee) * GST_RATE);
    Some(Price { freight, registration, cod_fee, gst, total: freight + registration + cod_fee + gst })
}

/// `isRupees`.
fn rupees_of(v: Option<&Value>) -> Option<f64> {
    match v {
        Some(Value::Number(n)) => n.as_f64().filter(|f| f.is_finite() && *f >= 0.0),
        _ => None,
    }
}

/// `zoneRupees`.
fn zone_rupees(raw: Option<&Value>) -> Option<[f64; 4]> {
    // Arrays are objects to `typeof`; their zone keys are absent, so they fail the same way.
    let r = raw?;
    if !(r.is_object() || r.is_array()) {
        return None;
    }
    let mut out = [0.0; 4];
    for (i, z) in TARIFF_ZONES.iter().enumerate() {
        out[i] = rupees_of(r.get(*z))?;
    }
    Some(out)
}

/// `parseTariffOverride`.
fn parse_tariff_override(text: &str) -> Result<Card, String> {
    let Ok(raw) = serde_json::from_str::<Value>(text) else { return Err("your own rates are not valid JSON".into()) };
    let slabs_raw = match raw.get("slabs") {
        Some(Value::Array(a)) if !a.is_empty() => a,
        _ => return Err("your own rates need at least one weight slab".into()),
    };
    let mut slabs: Vec<(f64, [f64; 4])> = Vec::new();
    for s in slabs_raw {
        let rupees = zone_rupees(s.get("rupees"));
        let up_to = match s.get("upToGrams") {
            Some(Value::Number(n)) => n.as_f64().filter(|f| f.is_finite() && f.fract() == 0.0 && *f > 0.0),
            _ => None,
        };
        let (Some(up_to), Some(rupees)) = (up_to, rupees) else {
            return Err("each slab needs upToGrams and rupees for local, withinState, metro, otherStates".into());
        };
        if let Some(prev) = slabs.last() {
            if up_to <= prev.0 {
                return Err("weight slabs must go up in weight".into());
            }
        }
        slabs.push((up_to, rupees));
    }
    let Some(additional) = zone_rupees(raw.get("additionalKgRupees")) else {
        return Err("your own rates need additionalKgRupees for every zone".into());
    };
    Ok(Card { slabs, additional })
}

// ---- Zones (zones.ts) -------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Zone {
    Local,
    WithinState,
    Metro,
    OtherStates,
    Special,
}

impl Zone {
    /// `tariffZoneOf`, as the column index.
    fn tariff(self) -> usize {
        match self {
            Zone::Local => 0,
            Zone::WithinState => 1,
            Zone::Metro => 2,
            Zone::OtherStates | Zone::Special => 3,
        }
    }
    /// `TRANSIT_DAYS`.
    fn days(self) -> (i64, i64) {
        match self {
            Zone::Local => (1, 3),
            Zone::Metro => (1, 4),
            Zone::WithinState => (1, 5),
            Zone::OtherStates => (4, 6),
            Zone::Special => (4, 7),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Src {
    Api,
    Directory,
    Prefix,
}

/// `PinPlace`.
#[derive(Clone, Debug)]
struct Place {
    pincode: String,
    offices: Vec<String>,
    district: Option<String>,
    state: Option<String>,
    source: Src,
}

fn filled(s: &Option<String>) -> bool {
    s.as_deref().is_some_and(|x| !x.is_empty())
}

/// `METRO_AREAS`.
fn metro_of(pincode: &str) -> CResult<Option<&'static str>> {
    let head = js_slice16(pincode, 3)?;
    Ok(match head.as_str() {
        "110" => Some("Delhi"),
        "400" => Some("Mumbai"),
        "700" => Some("Kolkata"),
        "600" => Some("Chennai"),
        "560" => Some("Bengaluru"),
        "500" => Some("Hyderabad"),
        _ => None,
    })
}

/// `SPECIAL_STATES`.
const SPECIAL_STATES: &[&str] = &[
    "JK",
    "LA",
    "AS",
    "AR",
    "ML",
    "MN",
    "MZ",
    "NL",
    "TR",
    "SK",
    "AN",
    "LD",
    "JAMMU AND KASHMIR",
    "LADAKH",
    "ASSAM",
    "ARUNACHAL PRADESH",
    "MEGHALAYA",
    "MANIPUR",
    "MIZORAM",
    "NAGALAND",
    "TRIPURA",
    "SIKKIM",
    "ANDAMAN AND NICOBAR ISLANDS",
    "LAKSHADWEEP",
];

/// `SPECIAL_PREFIXES`.
const SPECIAL_PREFIXES: &[&str] = &["18", "19", "78", "79", "737", "744", "68255"];

/// `s.replace(/\s*&\s*/g, ' AND ')`.
fn amp_and(s: &str) -> String {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < c.len() {
        let mut j = i;
        while j < c.len() && js_ws(c[j]) {
            j += 1;
        }
        if j < c.len() && c[j] == '&' {
            let mut k = j + 1;
            while k < c.len() && js_ws(c[k]) {
                k += 1;
            }
            out.push_str(" AND ");
            i = k;
        } else if j > i {
            // A whitespace run not followed by '&' stays.
            out.extend(&c[i..j]);
            i = j;
        } else {
            out.push(c[i]);
            i += 1;
        }
    }
    out
}

/// `normState`.
fn norm_state(s: &str) -> String {
    amp_and(&js_trim(s).to_uppercase())
}

/// `isSpecialRegion`.
fn is_special_region(place: &Place) -> bool {
    match &place.state {
        Some(s) if !s.is_empty() => SPECIAL_STATES.contains(&norm_state(s).as_str()),
        _ => SPECIAL_PREFIXES.iter().any(|p| place.pincode.starts_with(p)),
    }
}

/// `zoneFor`.
fn zone_for(origin: &Place, destination: &Place) -> CResult<Zone> {
    if origin.pincode == destination.pincode {
        return Ok(Zone::Local);
    }
    let from_metro = metro_of(&origin.pincode)?;
    let to_metro = metro_of(&destination.pincode)?;
    if from_metro.is_some() && from_metro == to_metro {
        return Ok(Zone::Local);
    }
    let same_source = origin.source == destination.source && origin.source != Src::Prefix;
    if same_source && filled(&origin.district) && filled(&origin.state) && origin.district == destination.district && origin.state == destination.state {
        return Ok(Zone::Local);
    }
    if from_metro.is_some() && to_metro.is_some() {
        return Ok(Zone::Metro);
    }
    let same_state = if same_source {
        filled(&origin.state) && origin.state == destination.state
    } else {
        js_slice16(&origin.pincode, 2)? == js_slice16(&destination.pincode, 2)?
    };
    if same_state {
        return Ok(Zone::WithinState);
    }
    Ok(if is_special_region(destination) { Zone::Special } else { Zone::OtherStates })
}

// ---- The bundled directory (@commerce/shipping/pincode-directory) ------------------------------

type Directory = HashMap<i64, (String, String)>;

/// Err: no file found from here (TS may find one from its own folder; hands back). Ok(None): a
/// file TS fails to read or decode (`loadDirectory().catch(() => null)`: no directory).
static DIRECTORY: OnceLock<Result<Option<Directory>, String>> = OnceLock::new();

fn read_directory() -> Result<Option<Directory>, String> {
    use std::io::Read;
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    let mut candidates = Vec::new();
    if let Ok(p) = std::env::var("PINCODE_DIRECTORY_PATH") {
        let p = js_trim(&p);
        if !p.is_empty() {
            candidates.push(cwd.join(p));
        }
    }
    candidates.push(cwd.join(PINCODE_DIRECTORY_FILE));
    candidates.push(cwd.join("../..").join(PINCODE_DIRECTORY_FILE));
    let path = candidates.into_iter().find(|p| p.exists()).ok_or("no PIN code directory file found from api-rs")?;
    let raw = std::fs::read(&path).map_err(|e| format!("PIN code directory file unreadable here: {e}"))?;
    let bytes = if path.to_string_lossy().ends_with(".gz") {
        let mut out = Vec::new();
        if flate2::read::GzDecoder::new(&raw[..]).read_to_end(&mut out).is_err() {
            return Ok(None);
        }
        out
    } else {
        raw
    };
    let text = String::from_utf8_lossy(&bytes);
    let Ok(file) = serde_json::from_str::<Value>(&text) else { return Ok(None) };
    let (Some(version), Some(districts), Some(rows)) = (file.get("v").and_then(Value::as_f64), file.get("districts").and_then(Value::as_array), file.get("rows").and_then(Value::as_array)) else {
        return Ok(None);
    };
    if version != 1.0 {
        return Ok(None);
    }
    let mut index = HashMap::new();
    for row in rows {
        // `const [pin, d, state] = row`: anything but a list is malformed (or not iterable).
        let Some(r) = row.as_array() else { return Ok(None) };
        let Some(pin) = r.first().and_then(Value::as_f64) else { return Ok(None) };
        let district = match r.get(1) {
            Some(Value::Number(n)) => match n.as_f64() {
                Some(f) if f.fract() == 0.0 && f >= 0.0 => districts.get(f as usize),
                _ => None,
            },
            // `districts["1"]` / `districts[[1]]` find an entry in JS; leave those to TS.
            Some(Value::String(_) | Value::Array(_)) => return Err("PIN code directory row with an odd district index".into()),
            _ => None,
        };
        let Some(district) = district else { return Ok(None) };
        let Some(state) = r.get(2).and_then(Value::as_str) else { return Ok(None) };
        let Some(district) = district.as_str() else { return Err("PIN code directory district that is not text".into()) };
        if pin.fract() != 0.0 || !pin.is_finite() {
            continue; // never matches a six-digit lookup
        }
        index.insert(pin as i64, (district.to_string(), state.to_string()));
    }
    Ok(Some(index))
}

fn directory() -> CResult<Option<&'static Directory>> {
    match DIRECTORY.get_or_init(read_directory) {
        Ok(d) => Ok(d.as_ref()),
        Err(e) => Err(port(e.clone())),
    }
}

/// `directory.lookup(pincode)`: `parsePincode`, then the index.
fn dir_lookup(dir: &Directory, pincode: &str) -> Option<(String, String)> {
    let cleaned: String = pincode.chars().filter(|c| !js_ws(*c) && *c != '-').collect();
    let ok = cleaned.len() == 6 && cleaned.bytes().all(|b| b.is_ascii_digit()) && !cleaned.starts_with('0');
    if !ok {
        return None;
    }
    dir.get(&cleaned.parse::<i64>().ok()?).cloned()
}

// ---- data.gov.in (pin-directory.ts) -----------------------------------------------------------

/// A TypeError TS throws while reading an answer (caught like any failure by its callers).
fn type_error() -> CourierErr {
    CourierErr::Plain("TypeError while reading the data.gov.in answer".into())
}

/// A record's text field: absent/null is None; any other non-text throws in TS (`.trim()`).
fn text_field<'a>(r: &'a Value, k: &str) -> CResult<Option<&'a str>> {
    match r.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(type_error()),
    }
}

/// `titleCase`: "NEW DELHI" -> "New Delhi".
fn title_case(s: &str) -> String {
    let lower = js_trim(s).to_lowercase();
    let mut collapsed = String::with_capacity(lower.len());
    let mut in_ws = false;
    for c in lower.chars() {
        if js_ws(c) {
            if !in_ws {
                collapsed.push(' ');
            }
            in_ws = true;
        } else {
            collapsed.push(c);
            in_ws = false;
        }
    }
    let mut out = String::with_capacity(collapsed.len());
    let mut prev: Option<char> = None;
    for c in collapsed.chars() {
        let after_sep = match prev {
            None => true,
            Some(p) => js_ws(p) || p == '(' || p == '-',
        };
        if after_sep && c.is_ascii_lowercase() {
            out.push(c.to_ascii_uppercase());
        } else {
            out.push(c);
        }
        prev = Some(c);
    }
    out
}

/// `mostCommon`.
fn most_common(values: &[String]) -> Option<String> {
    let mut counts: Vec<(String, usize)> = Vec::new();
    for v in values {
        if v.is_empty() {
            continue;
        }
        match counts.iter_mut().find(|(k, _)| k == v) {
            Some(slot) => slot.1 += 1,
            None => counts.push((v.clone(), 1)),
        }
    }
    counts.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| crate::collate::locale_cmp(&a.0, &b.0)));
    counts.into_iter().next().map(|x| x.0)
}

/// `placeFromApi`.
fn place_from_api(pincode: &str, records: &[Value]) -> CResult<Option<Place>> {
    if records.is_empty() {
        return Ok(None);
    }
    // Every TypeError TS could throw on the way, up front (they all end the same way).
    for r in records {
        if r.is_null() {
            return Err(type_error());
        }
        if records.len() >= 2 {
            // The sort's comparator reads these only when there are two records or more.
            text_field(r, "delivery")?;
            text_field(r, "officetype")?;
        }
        text_field(r, "officename")?;
        text_field(r, "district")?;
        text_field(r, "statename")?;
    }
    let text = |r: &Value, k: &str| r.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let rank = |r: &Value| -> i32 {
        let delivers = if text(r, "delivery").to_lowercase() == "delivery" { 0 } else { 10 };
        let t = text(r, "officetype").to_uppercase();
        delivers
            + if t == "HO" {
                0
            } else if t == "PO" || t == "SO" {
                1
            } else {
                2
            }
    };
    let mut sorted: Vec<&Value> = records.iter().collect();
    sorted.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| crate::collate::locale_cmp(&text(a, "officename"), &text(b, "officename"))));
    let district = most_common(&records.iter().map(|r| js_trim(&text(r, "district")).to_uppercase()).collect::<Vec<_>>());
    let state = most_common(&records.iter().map(|r| js_trim(&text(r, "statename")).to_uppercase()).collect::<Vec<_>>());
    let mut offices: Vec<String> = Vec::new();
    for r in &sorted {
        let name = js_trim(&text(r, "officename")).to_string();
        if !name.is_empty() && !offices.contains(&name) {
            offices.push(name);
        }
    }
    offices.truncate(OFFICES_SHOWN);
    Ok(Some(Place {
        pincode: pincode.to_string(),
        offices,
        district: district.map(|d| title_case(&d)),
        state: state.map(|s| amp_and(&s)),
        source: Src::Api,
    }))
}

// ---- Article numbers (article-number.ts) ------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
enum ArticleKind {
    SpeedPost,
    Registered,
    Parcel,
    Other,
}

/// `s10CheckDigit` over eight ASCII digits.
fn s10_check_digit(serial: &[u8]) -> u32 {
    const WEIGHTS: [u32; 8] = [8, 6, 4, 2, 3, 5, 9, 7];
    let sum: u32 = WEIGHTS.iter().zip(serial).map(|(w, d)| w * u32::from(d - b'0')).sum();
    match 11 - (sum % 11) {
        10 => 0,
        11 => 5,
        r => r,
    }
}

/// `parseArticleNumber`: Ok(number, kind) or the problem's wording (`ARTICLE_NUMBER_PROBLEMS`).
fn parse_article_number(raw: &str) -> Result<(String, ArticleKind), &'static str> {
    let n: String = raw.chars().filter(|c| !(js_ws(*c) || matches!(c, '.' | '-' | '/'))).collect::<String>().to_uppercase();
    if n.is_empty() {
        return Err("Enter the India Post article number from the counter receipt, like EE123456785IN.");
    }
    let b = n.as_bytes();
    let shape = b.len() == 13 && b[..2].iter().all(u8::is_ascii_uppercase) && b[2..11].iter().all(u8::is_ascii_digit) && b[11..].iter().all(u8::is_ascii_uppercase);
    if !shape {
        return Err("An India Post article number is 2 letters, 9 digits and IN, like EE123456785IN.");
    }
    if !n.ends_with("IN") {
        return Err("That is not a domestic India Post number: it should end in IN.");
    }
    if s10_check_digit(&b[2..10]) != u32::from(b[10] - b'0') {
        return Err("That article number does not add up (its last digit is a check digit). Check it against the receipt.");
    }
    let kind = match b[0] {
        b'E' => ArticleKind::SpeedPost,
        b'R' => ArticleKind::Registered,
        b'C' => ArticleKind::Parcel,
        _ => ArticleKind::Other,
    };
    Ok((n, kind))
}

// ---- validateConfig ---------------------------------------------------------------------------

struct IndiaPost {
    origin_pincode: String,
    contract_rates: bool,
    cod_enabled: bool,
    cod_fee_paise: f64,
    data_gov_api_key: Option<String>,
    tariff_override: Option<Card>,
    /// `PinDirectory.cache`: pincode -> (at, place), insertion order kept.
    cache: Mutex<Vec<(String, i64, Option<Place>)>>,
}

fn make(raw: &Value) -> Result<Box<dyn Courier>, Vec<String>> {
    let s = |k: &str| raw.get(k).and_then(Value::as_str);
    let t = |k: &str| js_trim(s(k).unwrap_or("")).to_string();
    let mut errors: Vec<String> = Vec::new();
    let origin_pincode = t("originPincode");
    if !valid_pincode(Some(origin_pincode.as_str())) {
        errors.push("origin PIN code must be 6 digits".into());
    }
    let fee_text = t("codFeeRupees");
    let fee = if fee_text.is_empty() { Ok(0.0) } else { js_str_to_number(&fee_text) };
    // `js_str_to_number` only refuses huge hex/octal/binary text, which is finite in JS too.
    let fee = fee.unwrap_or(0.0);
    if !fee.is_finite() || fee < 0.0 {
        errors.push("COD fee must be a number of rupees".into());
    }
    let mut tariff_override = None;
    if !t("tariffOverride").is_empty() {
        match parse_tariff_override(s("tariffOverride").unwrap_or("")) {
            Ok(card) => tariff_override = Some(card),
            Err(e) => errors.push(e),
        }
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    let key = t("dataGovApiKey");
    Ok(Box::new(IndiaPost {
        origin_pincode,
        contract_rates: raw.get("contractRates") == Some(&Value::String("true".into())),
        cod_enabled: raw.get("codEnabled") == Some(&Value::String("true".into())),
        cod_fee_paise: js_round(fee * 100.0),
        data_gov_api_key: Some(key).filter(|k| !k.is_empty()),
        tariff_override,
        cache: Mutex::new(Vec::new()),
    }))
}

/// A PIN code TS reads as text; any other type hands back.
fn pin_arg<'a>(v: Option<&'a Value>, what: &str) -> CResult<&'a str> {
    match v {
        Some(Value::String(s)) => Ok(s.as_str()),
        _ => Err(port(format!("{what} is not text"))),
    }
}

/// A weight TS does arithmetic on; anything but a number hands back.
fn weight_arg(v: Option<&Value>) -> CResult<f64> {
    match v {
        Some(Value::Number(n)) => n.as_f64().ok_or_else(|| port("weightGrams")),
        _ => Err(port("weightGrams is not a number")),
    }
}

/// `chargesOf`.
fn charges_of(p: &Price) -> CResult<Value> {
    let mut out = vec![json!({ "kind": "freight", "pricePaise": js_num_value(p.freight)? })];
    if p.registration != 0.0 {
        out.push(json!({ "kind": "other", "pricePaise": js_num_value(p.registration)? }));
    }
    if p.cod_fee != 0.0 {
        out.push(json!({ "kind": "cod", "pricePaise": js_num_value(p.cod_fee)? }));
    }
    out.push(json!({ "kind": "gst", "pricePaise": js_num_value(p.gst)? }));
    Ok(Value::Array(out))
}

impl IndiaPost {
    fn card(&self) -> Card {
        match &self.tariff_override {
            Some(c) => c.clone(),
            None if self.contract_rates => contractual_tariff(),
            None => retail_tariff(),
        }
    }

    fn price(&self, zone: Zone, weight_grams: f64, registered: bool, cod: bool) -> Option<Price> {
        price_parcel(&self.card(), zone.tariff(), weight_grams, registered, if cod { self.cod_fee_paise } else { 0.0 })
    }

    /// `PinDirectory.fromApi`.
    async fn from_api(&self, pincode: &str) -> CResult<Option<Place>> {
        let Some(key) = &self.data_gov_api_key else {
            return Err(CourierErr::courier(Kind::NotConfigured, DIR_PROVIDER, "No data.gov.in API key."));
        };
        let qs = form_query(&[("api-key", key.clone()), ("format", "json".into()), ("limit", "50".into()), ("filters[pincode]", pincode.to_string())]);
        let url = format!("{PINCODE_API_URL}?{qs}");
        let r = courier_fetch(API, request(Method::GET, &url).header("accept", "application/json"), TIMEOUT_MS).await?;
        let body = courier_json(API, &r.text)?;
        if body.is_null() {
            return Err(type_error());
        }
        let ok = body.get("status") == Some(&Value::String("ok".into()));
        match body.get("records") {
            Some(Value::Array(records)) if ok => place_from_api(pincode, records),
            _ => Err(CourierErr::courier(Kind::BadResponse, API, "data.gov.in answered without records.")),
        }
    }

    /// `PinDirectory.resolve`.
    async fn resolve(&self, pincode: &str) -> CResult<Option<Place>> {
        if self.data_gov_api_key.is_some() {
            match self.from_api(pincode).await {
                Ok(p) => return Ok(p),
                Err(CourierErr::Port(w)) => return Err(CourierErr::Port(w)),
                Err(_) => {} // data.gov.in down or the key revoked: the file or the digits answer.
            }
        }
        Ok(match directory()? {
            Some(dir) => dir_lookup(dir, pincode).map(|(district, state)| Place {
                pincode: pincode.to_string(),
                offices: vec![],
                district: Some(district),
                state: Some(state),
                source: Src::Directory,
            }),
            None => Some(Place { pincode: pincode.to_string(), offices: vec![], district: None, state: None, source: Src::Prefix }),
        })
    }

    /// `PinDirectory.lookup` (cached for a day, per provider, like TS).
    async fn lookup(&self, pincode: &str) -> CResult<Option<Place>> {
        let now = now_ms();
        let hit = self.cache.lock().ok().and_then(|c| c.iter().find(|(k, _, _)| k == pincode).cloned());
        if let Some((_, at, place)) = hit {
            if now - at < DAY_MS {
                return Ok(place);
            }
        }
        let place = self.resolve(pincode).await?;
        if place.as_ref().map(|p| p.source) != Some(Src::Prefix) {
            if let Ok(mut c) = self.cache.lock() {
                if c.len() >= CACHE_MAX {
                    c.remove(0);
                }
                match c.iter_mut().find(|(k, _, _)| k == pincode) {
                    Some(slot) => {
                        slot.1 = now;
                        slot.2 = place.clone();
                    }
                    None => c.push((pincode.to_string(), now, place.clone())),
                }
            }
        }
        Ok(place)
    }

    /// `route`: both PIN codes looked up at once, and the zone when both are known.
    async fn route(&self, origin: &str, destination: &str) -> CResult<(Option<Place>, Option<Place>, Option<Zone>)> {
        // The directory file may be needed by either lookup; a missing one hands back before
        // anything is asked of data.gov.in.
        directory()?;
        let (from, to) = tokio::join!(self.lookup(origin), self.lookup(destination));
        let (from, to) = (from?, to?);
        let zone = match (&from, &to) {
            (Some(f), Some(t)) => Some(zone_for(f, t)?),
            _ => None,
        };
        Ok((from, to, zone))
    }

    async fn options(&self, q: &Value) -> CResult<Vec<Value>> {
        let origin = pin_arg(q.get("originPincode"), "originPincode")?;
        let destination = pin_arg(q.get("destinationPincode"), "destinationPincode")?;
        let weight = weight_arg(q.get("weightGrams"))?;
        let (_, _, zone) = self.route(origin, destination).await?;
        let Some(zone) = zone else { return Ok(vec![]) };
        let cod = q.get("paymentMode").and_then(Value::as_str) == Some("cod");
        if cod && !self.cod_enabled {
            return Ok(vec![]);
        }
        let (min, max) = zone.days();
        let mut out = Vec::new();
        for (id, label, registered) in [(SPEED_POST, "Speed Post", false), (SPEED_POST_REGISTERED, "Speed Post, registered", true)] {
            let Some(price) = self.price(zone, weight, registered, cod) else { continue };
            out.push(json!({
                "serviceId": id,
                "serviceLabel": label,
                "carrier": null,
                "pricePaise": js_num_value(price.total)?,
                "minTransitDays": min,
                "maxTransitDays": max,
                "codAvailable": self.cod_enabled,
                "charges": charges_of(&price)?,
                "chargeableWeightGrams": js_num_value(1f64.max(weight.ceil()))?,
            }));
        }
        Ok(out)
    }
}

impl Courier for IndiaPost {
    fn id(&self) -> &str {
        ID
    }
    fn label(&self) -> &str {
        LABEL
    }
    fn field(&self, name: &str) -> Option<Value> {
        match name {
            "requiresTrackingNumber" | "tracksManually" => Some(json!(true)),
            _ => None,
        }
    }
    fn has(&self, method: &str) -> bool {
        matches!(method, "quoteRate" | "quoteOptions")
    }

    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let no = |reason: &str| {
                json!({
                    "provider": ID,
                    "serviceable": false,
                    "codAvailable": false,
                    "prepaidAvailable": false,
                    "minTransitDays": null,
                    "maxTransitDays": null,
                    "reason": reason,
                })
            };
            let destination = q.get("destinationPincode").and_then(Value::as_str);
            let Some(destination) = destination.filter(|d| valid_pincode(Some(*d))) else { return Ok(no("not a PIN code")) };
            let origin = pin_arg(q.get("originPincode"), "originPincode")?;
            let (_, to, zone) = self.route(origin, destination).await?;
            let (Some(_), Some(zone)) = (to, zone) else { return Ok(no("PIN code not in the India Post directory")) };
            let (min, max) = zone.days();
            Ok(json!({
                "provider": ID,
                "serviceable": true,
                "codAvailable": self.cod_enabled,
                "prepaidAvailable": true,
                "minTransitDays": min,
                "maxTransitDays": max,
                "reason": null,
            }))
        })
    }

    fn quote_options<'a>(&'a self, q: &'a Value) -> Fut<'a, Vec<Value>> {
        Box::pin(self.options(q))
    }

    fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
        Box::pin(async move {
            let options = self.options(q).await?;
            Ok(options.into_iter().next().map(|c| {
                json!({
                    "pricePaise": c["pricePaise"].clone(),
                    "minTransitDays": c["minTransitDays"].clone(),
                    "maxTransitDays": c["maxTransitDays"].clone(),
                })
            }))
        })
    }

    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let tracking = match input.get("trackingNumber") {
                None | Some(Value::Null) => "",
                Some(Value::String(s)) => s.as_str(),
                Some(_) => return Err(port("trackingNumber is not text")),
            };
            let (number, kind) = parse_article_number(tracking).map_err(|m| CourierErr::courier(Kind::Rejected, ID, m))?;
            let cod = input.get("paymentMode").and_then(Value::as_str) == Some("cod");
            if cod && !self.cod_enabled {
                return Err(CourierErr::courier(
                    Kind::Rejected,
                    ID,
                    "Cash on delivery is off for India Post. Turn it on in Apps › India Post › Connect once your India Post business account collects COD, or ship this order prepaid.",
                ));
            }
            let registered = input.get("serviceId").and_then(Value::as_str) == Some(SPEED_POST_REGISTERED) || kind == ArticleKind::Registered;
            let from = super::courier_core::js_prop(Some(input), "from")?;
            let to = super::courier_core::js_prop(Some(input), "to")?;
            let from_pin = pin_arg(super::courier_core::js_prop(from, "pincode")?, "from.pincode")?;
            let to_pin = pin_arg(super::courier_core::js_prop(to, "pincode")?, "to.pincode")?;
            // Checked before any lookup (TS reads it only when a zone was found): an odd weight
            // hands back before data.gov.in is asked.
            let weight = weight_arg(input.get("weightGrams"))?;
            // `.catch(() => ({ zone: null }))`: lookups never fail in TS except as a hand-back here.
            let (_, _, zone) = self.route(from_pin, to_pin).await?;
            let price = match zone {
                Some(z) => self.price(z, weight, registered, cod),
                None => None,
            };
            let cod_paise = if cod { js_string(input.get("codAmountPaise"))? } else { "0".to_string() };
            let mut out = Map::new();
            out.insert("waybill".into(), json!(number));
            out.insert("providerRef".into(), json!(format!("svc={};cod={cod_paise}", if registered { "registered" } else { "speed" })));
            out.insert("labelUrl".into(), json!(format!("/apps/india-post/labels/{}", enc(&number))));
            out.insert("trackingUrl".into(), json!(TRACKING_PAGE));
            if let Some(p) = price {
                out.insert("chargePaise".into(), js_num_value(p.total)?);
            }
            Ok(Value::Object(out))
        })
    }

    fn track<'a>(&'a self, _waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(async move {
            Err(CourierErr::courier(
                Kind::Rejected,
                ID,
                "India Post has no tracking feed for us to read. Update the status in Apps › India Post, or open indiapost.gov.in and paste the article number.",
            ))
        })
    }

    fn cancel<'a>(&'a self, _waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        // A counter booking cannot be undone from here; the shipment is only marked cancelled.
        Box::pin(async move { Ok(()) })
    }

    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(async move {
            if !valid_pincode(Some(self.origin_pincode.as_str())) {
                return Ok(json!({ "ok": false, "message": "Enter the 6-digit PIN code your parcels are booked from." }));
            }
            if self.data_gov_api_key.is_none() {
                return Ok(json!({
                    "ok": true,
                    "message": "Ready. Rates come from India Post\u{2019}s published tariff. Add a data.gov.in API key to show post office names for each PIN code.",
                }));
            }
            match self.from_api(&self.origin_pincode).await {
                Ok(None) => Ok(json!({
                    "ok": false,
                    "message": format!("data.gov.in has no post office for {}. Check the origin PIN code.", self.origin_pincode),
                })),
                Ok(Some(place)) => {
                    let parts: Vec<String> = [place.offices.first().cloned(), place.district.clone()].into_iter().flatten().filter(|s| !s.is_empty()).collect();
                    Ok(json!({ "ok": true, "message": format!("Connected to data.gov.in. Your parcels leave from {}.", parts.join(", ")) }))
                }
                Err(CourierErr::Port(w)) => Err(CourierErr::Port(w)),
                Err(CourierErr::Courier { kind: Kind::Auth, .. }) => Ok(json!({
                    "ok": false,
                    "message": "data.gov.in did not accept that API key. Copy it again from your data.gov.in account (My Account \u{203a} API keys).",
                })),
                Err(_) => Ok(json!({ "ok": false, "message": "Could not reach data.gov.in just now. Try again in a minute." })),
            }
        })
    }
}
