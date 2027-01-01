//! The delivery quote at checkout (docs/actions-plan.md, checkout delivery step 3):
//! `checkoutDelivery` (storefront lib/delivery-options.ts) as a route,
//! `POST /rs/actions/checkout/delivery-quote` `{pincode, stateCode, insure?, quoteId?}`.
//!
//! Same answer as Next: `null` when the Delivery options app is off or nothing ships, else
//! `{zone, delivery: {quoteId, status, options, insurance, parcelDates, parcels}}`, and the
//! same side effects in Dragonfly: the quote snapshot (`{shipping}:delivery-snapshot:...`,
//! 30 min, `shown` prices added on a repeat ask) and the hourly quote / backup counters
//! (`recordCheckoutQuote`).
//!
//! Courier answers come from `gatherProviderAnswers` (live.rs): a fresh cached answer, else the
//! courier asked live within checkout's deadline (the adapters are api-rs's ports, faked in
//! tests), with the breaker, health records and cache writes TS keeps. A cart that ships from
//! more than one location is priced parcel by parcel (`cartDeliveryParcels`), and a parcel whose
//! products' rules share no courier is split by rule and asked again (`ruleSplitter`), both
//! from split.rs. It hands the request back to Next (501 + `x-rs-fallback`) only when:
//! - an active courier is one Rust does not know, or its saved settings do not make an adapter;
//! - an adapter answers in a way the port does not read (`CourierErr::Port`) within the deadline;
//! - no active location ships online orders and none is the default (TS creates one);
//! - a snapshot it cannot read back (parcel lines that are not variant ids), or a delivery date
//!   that is not a calendar date.
use super::super::db::WTx;
use super::super::delivery::{
    self as engine,
    parcels::{resolve_parcels, shown_prices, ParcelIn},
    routes::half_kg_steps,
    Base, CartItem, DeliveryConfig, ProviderAnswer, ResolveResult,
};
use super::super::redis;
use super::super::zodish::J;
use super::delivery_db as db;
use super::live::{self, LiveProvider};
use super::split::{self, QuoteParcel};
use super::zone;
use crate::webhooks_pay::{courier, gw::js_num_str, secrets};
use crate::AnyErr;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use uuid::Uuid;

pub const SNAPSHOT_TTL: u64 = 30 * 60;
const COUNTER_TTL: u64 = 25 * 3600;

pub enum Quote {
    /// The route's JSON answer.
    Answer(J),
    /// Next does it (why).
    Fallback(&'static str),
}

fn hex16(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// `courierSettingsFingerprint`.
pub fn fingerprint(settings: Option<&J>) -> String {
    hex16(&settings.cloned().unwrap_or(J::Null).stringify())
}

/// `valueBucket`.
fn value_bucket(v: f64) -> &'static str {
    if v < 200_000.0 {
        "0-2k"
    } else if v < 500_000.0 {
        "2-5k"
    } else {
        "5k+"
    }
}

/// `deliveryQuoteKey`.
pub fn quote_key(store: &Uuid, provider: &str, fp: &str, origin: &str, dest: &str, weight: f64, value: f64, dims: Option<&db::Dims>) -> String {
    let boxk = dims.map(|d| format!(":{}x{}x{}cm", js_num_str(d.l), js_num_str(d.w), js_num_str(d.h))).unwrap_or_default();
    format!(
        "{{shipping}}:delivery-quote:v4:{store}:{provider}:{fp}:{origin}>{dest}:{}g:{}{boxk}",
        js_num_str(half_kg_steps(weight) * 500.0),
        value_bucket(value)
    )
}

/// `deliverySnapshotKey`.
pub fn snapshot_key(store: &Uuid, quote: &str) -> String {
    format!("{{shipping}}:delivery-snapshot:{store}:{quote}")
}

/// `validateConfig` of the domestic couriers the webhooks port does not check.
fn valid_other(id: &str, r: &HashMap<String, String>) -> bool {
    let g = |k: &str| r.get(k).map(String::as_str);
    let filled = |k: &str| g(k).is_some_and(|v| !v.trim().is_empty());
    let pin = courier::valid_pincode(g("originPincode").map(str::trim));
    match id {
        "rapidshyp" => filled("apiKey") && filled("storeName") && filled("pickupAddressName") && pin && courier::base_url_ok(g("baseUrl"), &["rapidshyp.com"]),
        "bluedart" => {
            let area = g("originArea").map(str::trim).unwrap_or("");
            filled("clientId")
                && filled("clientSecret")
                && filled("loginId")
                && filled("licenceKey")
                && filled("customerCode")
                && area.len() == 3
                && area.bytes().all(|b| b.is_ascii_alphabetic())
                && pin
                && courier::base_url_ok(g("baseUrl"), &["bluedart.com"])
        }
        "dtdc" => {
            filled("apiKey")
                && filled("customerCode")
                && pin
                && filled("trackingUsername") == filled("trackingPassword")
                && courier::base_url_ok(g("baseUrl"), &["shipsy.io", "shipsy.in"])
        }
        "fake" => true,
        _ => false,
    }
}

fn label_of(id: &str) -> Option<&'static str> {
    Some(match id {
        "delhivery" => "Delhivery",
        "shiprocket" => "Shiprocket",
        "shipway" => "Shipway",
        "ekart" => "Ekart",
        "shadowfax" => "Shadowfax",
        "xpressbees" => "Xpressbees",
        "bluedart" => "Blue Dart",
        "dtdc" => "DTDC",
        "rapidshyp" => "RapidShyp",
        "fake" => "Demo courier (no account needed)",
        _ => return None,
    })
}

/// `activeShippingProviders(...).providers`, the domestic ones: active, in the store's
/// registry (installed app, or the built-in demo courier), saved config valid, each made into
/// its adapter. Every stored secret is opened first, and one that does not open throws, as
/// `decryptShippingSettings`. None: an active courier Rust does not know, or settings TS would
/// accept that do not make a Rust adapter (Next decides).
pub(crate) fn domestic_providers(settings: &J, installed: &[String], secret: &str) -> Result<Option<Vec<LiveProvider>>, AnyErr> {
    let mut saved: HashMap<String, HashMap<String, String>> = HashMap::new();
    if let Some(J::Obj(ps)) = settings.get("providers") {
        for (pid, cfg) in ps {
            let mut m = HashMap::new();
            if let J::Obj(kv) = cfg {
                for (k, v) in kv {
                    let v = v.as_str().unwrap_or_default();
                    let plain = if secrets::is_encrypted(v) { secrets::decrypt(v, secret, &[])? } else { v.to_string() };
                    m.insert(k.clone(), plain);
                }
            }
            saved.insert(pid.clone(), m);
        }
    }
    let empty = HashMap::new();
    let mut out = vec![];
    for id in db::active_courier_ids(settings) {
        if !(id == "fake" || installed.contains(&id)) {
            continue;
        }
        // India Post needs a tracking number first; the rest ship abroad only.
        if matches!(id.as_str(), "indiapost" | "india-post" | "dhl-express" | "fedex" | "shipglobal") {
            continue;
        }
        let Some(label) = label_of(&id) else { return Ok(None) };
        let cfg = saved.get(&id).unwrap_or(&empty);
        let ok = courier::validate(&id, cfg).is_some() || valid_other(&id, cfg);
        if !ok {
            continue;
        }
        let Some(f) = crate::couriers::base::factory(&id) else { return Ok(None) };
        let raw = Value::Object(cfg.iter().map(|(k, v)| (k.clone(), Value::String(v.clone()))).collect());
        let Ok(made) = (f.make)(&raw) else { return Ok(None) };
        out.push(LiveProvider {
            id: id.clone(),
            label: label.to_string(),
            courier: std::sync::Arc::from(made),
            settings: settings.get("providers").and_then(|ps| ps.get(&id)).cloned(),
        });
    }
    Ok(Some(out))
}

fn typed<T: serde::de::DeserializeOwned>(j: &J) -> Result<T, AnyErr> {
    Ok(serde_json::from_value(j.to_value())?)
}

fn engine_cart(value: f64, parcel: &db::Parcel, items: &[J]) -> J {
    let mut c = J::obj();
    c.set("valuePaise", J::Num(value));
    c.set("weightGrams", J::Num(parcel.billed));
    c.set("items", J::Arr(items.to_vec()));
    c
}


/// Hand back to Next from inside a step.
type Step<T> = Result<Result<T, &'static str>, AnyErr>;

/// `SnapshotParcel`: one parcel of a split cart, as the snapshot keeps it.
#[derive(Clone)]
struct SnapParcel {
    key: String,
    lines: Vec<(Uuid, i64)>,
    value: f64,
    answers: Vec<J>,
}

impl SnapParcel {
    fn to_j(&self) -> J {
        let mut o = J::obj();
        o.set("key", J::Str(self.key.clone()));
        o.set("lines", lines_j(&self.lines));
        o.set("valuePaise", J::Num(self.value));
        o.set("answers", J::Arr(self.answers.clone()));
        o
    }
}

fn lines_j(lines: &[(Uuid, i64)]) -> J {
    J::Arr(
        lines
            .iter()
            .map(|(v, q)| {
                let mut l = J::obj();
                l.set("variantId", J::Str(v.to_string()));
                l.set("quantity", J::Num(*q as f64));
                l
            })
            .collect(),
    )
}

/// What a quote priced: the result, the first parcel's answers, and the parcels when split.
struct Priced {
    result: ResolveResult,
    answers: Vec<J>,
    parcels: Option<Vec<J>>,
    keys: Option<Vec<(String, Vec<String>)>>,
}

/// The fixed parts of one quote.
struct Ctx<'a> {
    tx: &'a WTx<'a>,
    cart: Uuid,
    to: &'a zone::To,
    config: DeliveryConfig,
    settings: J,
    base: Base,
    providers: Vec<LiveProvider>,
    value: f64,
    origin: String,
    want_cod: bool,
}

/// `parcelCart`: one parcel's box and engine cart.
async fn parcel_cart(tx: &WTx<'_>, lines: &[(Uuid, i64)], value: f64, settings: &J) -> Result<(db::Parcel, Vec<J>, Vec<CartItem>), AnyErr> {
    let parcel = db::cart_parcel_for(tx, lines, settings).await?;
    let ids: Vec<Uuid> = lines.iter().map(|l| l.0).collect();
    let items_j = db::cart_item_facts(tx, &ids).await?;
    let items: Vec<CartItem> = items_j.iter().map(typed).collect::<Result<_, _>>()?;
    let _ = value;
    Ok((parcel, items_j, items))
}

fn answers_typed(a: &[J]) -> Result<Vec<ProviderAnswer>, AnyErr> {
    a.iter().map(typed).collect()
}

impl Ctx<'_> {
    fn query(&self, origin: &str, weight: f64, dims: Option<&db::Dims>, value: f64) -> live::Query {
        live::Query { origin: origin.to_string(), dest: self.to.pincode.clone(), weight, dims: dims.cloned(), value, want_cod: self.want_cod }
    }

    async fn ask(&self, p: &QuoteParcel) -> Result<Vec<J>, &'static str> {
        live::gather(self.tx.store, &self.providers, &self.query(&p.origin, p.weight, p.dims.as_ref(), p.value), false).await
    }

    /// `splitParcels`: the parcels of a cart shipping from more than one location; None for one.
    async fn split_parcels(&self) -> Step<Option<Vec<QuoteParcel>>> {
        let Some(split) = split::cart_delivery_parcels(self.tx, self.cart, self.to.state_code.as_deref(), self.value, &self.origin, &self.settings, false).await? else {
            return Ok(Err("no shipping location"));
        };
        if split.len() <= 1 {
            return Ok(Ok(None));
        }
        let mut out = vec![];
        for p in split {
            let (_, items_j, items) = parcel_cart(self.tx, &p.lines, p.value, &self.settings).await?;
            out.push(QuoteParcel { key: p.key, lines: p.lines, origin: p.origin, value: p.value, weight: p.parcel.billed, dims: p.parcel.dims, items_j, items });
        }
        Ok(Ok(Some(out)))
    }

    /// `quoteParcelDeliveries` with `ruleSplitter`.
    async fn as_parcels(&self, parcels: Vec<QuoteParcel>, known: Option<Vec<Vec<J>>>) -> Step<Priced> {
        let asks = futures_util::future::join_all(parcels.iter().enumerate().map(|(i, p)| {
            let known = known.as_ref().and_then(|k| k.get(i)).cloned();
            async move {
                match known {
                    Some(k) => Ok(k),
                    None => self.ask(p).await,
                }
            }
        }))
        .await;
        let mut answered: Vec<Vec<J>> = vec![];
        for a in asks {
            match a {
                Ok(a) => answered.push(a),
                Err(why) => return Ok(Err(why)),
            }
        }
        let mut splits = vec![];
        for (i, p) in parcels.iter().enumerate() {
            splits.push(split::rule_split(self.tx, self.cart, &self.config, &self.settings, p, &answers_typed(&answered[i])?).await?);
        }
        let mut parcels = parcels;
        if splits.iter().any(|s| s.as_ref().is_some_and(|s| s.len() > 1)) {
            // (parcel, the answers it already has: the parcels that stayed whole).
            let mut next: Vec<(QuoteParcel, Option<Vec<J>>)> = vec![];
            for (i, p) in parcels.into_iter().enumerate() {
                match splits[i].take() {
                    Some(own) if own.len() > 1 => next.extend(own.into_iter().map(|q| (q, None))),
                    _ => next.push((p, Some(answered[i].clone()))),
                }
            }
            let asks = futures_util::future::join_all(next.iter().map(|(p, had)| async move {
                match had {
                    Some(a) => Ok(a.clone()),
                    None => self.ask(p).await,
                }
            }))
            .await;
            answered = vec![];
            for a in asks {
                match a {
                    Ok(a) => answered.push(a),
                    Err(why) => return Ok(Err(why)),
                }
            }
            parcels = next.into_iter().map(|(p, _)| p).collect();
        }
        let ins: Vec<ParcelIn> =
            parcels.iter().zip(&answered).map(|(p, a)| Ok(ParcelIn { cart: typed(&p.cart_j())?, answers: answers_typed(a)? })).collect::<Result<_, AnyErr>>()?;
        let result = resolve_parcels(&self.base, &ins, self.value);
        let snap: Vec<SnapParcel> = parcels.iter().zip(&answered).map(|(p, a)| SnapParcel { key: p.key.clone(), lines: p.lines.clone(), value: p.value, answers: a.clone() }).collect();
        let split = snap.len() > 1;
        Ok(Ok(Priced {
            result,
            answers: snap.first().map(|s| s.answers.clone()).unwrap_or_default(),
            keys: split.then(|| snap.iter().map(|s| (s.key.clone(), s.lines.iter().map(|l| l.0.to_string()).collect())).collect()),
            parcels: split.then(|| snap.iter().map(SnapParcel::to_j).collect()),
        }))
    }

    /// The whole cart from Settings › Shipping's PIN code, split by rule when its products'
    /// rules share no courier (`wholeCartToSplit`).
    async fn whole_cart(&self, lines: &[(Uuid, i64)]) -> Step<Priced> {
        let (parcel, items_j, items) = parcel_cart(self.tx, lines, self.value, &self.settings).await?;
        let answers = match live::gather(self.tx.store, &self.providers, &self.query(&self.origin, parcel.billed, parcel.dims.as_ref(), self.value), false).await {
            Ok(a) => a,
            Err(why) => return Ok(Err(why)),
        };
        let typed_answers = answers_typed(&answers)?;
        let cart_j = engine_cart(self.value, &parcel, &items_j);
        if split::rule_groups(&self.config, &items, &typed_answers, parcel.billed).is_some() {
            let Some(found) = split::cart_delivery_parcels(self.tx, self.cart, self.to.state_code.as_deref(), self.value, &self.origin, &self.settings, true).await? else {
                return Ok(Err("no shipping location"));
            };
            if let Some(one) = found.into_iter().next() {
                let whole = QuoteParcel { key: one.key, lines: one.lines, origin: self.origin.clone(), value: self.value, weight: parcel.billed, dims: parcel.dims.clone(), items_j, items };
                return self.as_parcels(vec![whole], Some(vec![answers])).await;
            }
        }
        let result = resolve_parcels(&self.base, &[ParcelIn { cart: typed(&cart_j)?, answers: typed_answers }], self.value);
        Ok(Ok(Priced { result, answers, parcels: None, keys: None }))
    }

    /// `fromSnapshot`: the snapshot's answers, parcel by parcel when split.
    async fn from_snapshot(&self, snap: &Value, lines: &[(Uuid, i64)]) -> Step<Priced> {
        let answers: Vec<J> = snap.get("answers").and_then(Value::as_array).map(|a| a.iter().map(J::from_value).collect()).unwrap_or_default();
        let split = snap.get("parcels").and_then(Value::as_array).filter(|p| p.len() > 1);
        let mut parts: Vec<(Vec<(Uuid, i64)>, f64, Vec<J>)> = vec![];
        let mut keys = vec![];
        match split {
            Some(ps) => {
                for p in ps {
                    let mut ls = vec![];
                    for l in p.get("lines").and_then(Value::as_array).into_iter().flatten() {
                        let v = l.get("variantId").and_then(Value::as_str).and_then(|s| Uuid::parse_str(s).ok());
                        let q = l.get("quantity").and_then(Value::as_f64);
                        match (v, q) {
                            (Some(v), Some(q)) => ls.push((v, q as i64)),
                            _ => return Ok(Err("snapshot parcel not read")),
                        }
                    }
                    let a = p.get("answers").and_then(Value::as_array).map(|a| a.iter().map(J::from_value).collect()).unwrap_or_default();
                    keys.push((p.get("key").and_then(Value::as_str).unwrap_or_default().to_string(), ls.iter().map(|l| l.0.to_string()).collect::<Vec<_>>()));
                    parts.push((ls, p.get("valuePaise").and_then(Value::as_f64).unwrap_or(0.0), a));
                }
            }
            None => parts.push((lines.to_vec(), self.value, answers.clone())),
        }
        let mut ins = vec![];
        for (ls, v, a) in &parts {
            let (parcel, items_j, _) = parcel_cart(self.tx, ls, *v, &self.settings).await?;
            ins.push(ParcelIn { cart: typed(&engine_cart(*v, &parcel, &items_j))?, answers: answers_typed(a)? });
        }
        let result = resolve_parcels(&self.base, &ins, self.value);
        Ok(Ok(Priced {
            result,
            answers,
            parcels: split.map(|ps| ps.iter().map(J::from_value).collect()),
            keys: split.map(|_| keys),
        }))
    }
}

/// `formatDeliveryRange` (en-IN: "Sun, 22 Nov", "Tue, 1 Sept").
pub(crate) fn format_range(earliest: &str, latest: &str) -> Option<String> {
    use chrono::Datelike;
    const DAYS: [&str; 7] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
    let f = |c: &str| -> Option<String> {
        let d = chrono::NaiveDate::parse_from_str(c, "%Y-%m-%d").ok()?;
        Some(format!("{}, {} {}", DAYS[d.weekday().num_days_from_monday() as usize], d.day(), MONTHS[d.month0() as usize]))
    };
    Some(if earliest == latest { f(earliest)? } else { format!("{} - {}", f(earliest)?, f(latest)?) })
}

/// `parcelDatesByCard`. Err: a date JS could not format (hand back).
fn parcel_dates(result: &ResolveResult, keys: Option<&[String]>) -> Result<J, ()> {
    let mut out = J::obj();
    let (Some(parts), Some(keys)) = (result.parcels.as_ref(), keys) else { return Ok(out) };
    if parts.len() != keys.len() {
        return Ok(out);
    }
    let mut add = |card: String, key: &str, earliest: &Option<String>, latest: &Option<String>| -> Result<(), ()> {
        let range = match (earliest.as_deref().filter(|s| !s.is_empty()), latest.as_deref().filter(|s| !s.is_empty())) {
            (Some(e), Some(l)) => J::Str(format_range(e, l).ok_or(())?),
            _ => J::Null,
        };
        let mut d = J::obj();
        d.set("key", J::Str(key.to_string()));
        d.set("earliest", earliest.clone().map_or(J::Null, J::Str));
        d.set("latest", latest.clone().map_or(J::Null, J::Str));
        d.set("dateRange", range);
        let mut list = match out.get(&card) {
            Some(J::Arr(a)) => a.clone(),
            _ => vec![],
        };
        list.push(d);
        out.set(&card, J::Arr(list));
        Ok(())
    };
    for (i, part) in parts.iter().enumerate() {
        let key = keys.get(i).map(String::as_str).unwrap_or("");
        for o in &part.options {
            match &o.pick {
                Some(p) => add(format!("{}|", o.option_id), key, &p.earliest, &p.latest)?,
                None => add(format!("{}|", o.option_id), key, &o.earliest, &o.latest)?,
            }
            for c in &o.choices {
                add(format!("{}|{}", o.option_id, c.route.key), key, &c.earliest, &c.latest)?;
            }
        }
    }
    Ok(out)
}

/// `checkoutDelivery(tx, storeId, cartId, to, {insure, quoteId})`.
pub async fn checkout_delivery(tx: &WTx<'_>, cart: Uuid, to: &zone::To, insure: Option<bool>, quote_id: Option<&str>, secret: &str) -> Result<Quote, AnyErr> {
    let Some(config_j) = db::active_delivery_config(tx).await? else { return Ok(Quote::Answer(J::Null)) };
    let zq = zone::quote_cart_shipping(tx, cart, to).await?;
    let Some(measure) = zq.measure else { return Ok(Quote::Answer(J::Null)) };
    let value = measure.0;
    let settings = db::load_shipping_settings(tx).await?;
    let policy = db::shipping_policy(&settings);
    let lines = db::cart_line_keys(tx, cart).await?;
    let cart_key = db::cart_key_of(&lines, value);
    let Some(r) = redis::shared() else { return Ok(Quote::Fallback("no redis")) };
    let previous: Option<Value> = match quote_id {
        Some(q) => r.get(&snapshot_key(&tx.store, q)).await.and_then(|t| serde_json::from_str(&t).ok()),
        None => None,
    };
    let apps: Option<Value> = tx.query("select apps from store where store.id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    let (installed, _) = db::apps_settings(&apps.unwrap_or(Value::Null));
    let Some(providers) = domestic_providers(&settings, &installed, secret)? else { return Ok(Quote::Fallback("courier not ported")) };
    let version = config_j.get("version").and_then(J::as_str).unwrap_or_default().to_string();
    let reuse = previous.filter(|p| {
        let answered = p.get("answers").and_then(Value::as_array).into_iter().flatten().chain(
            p.get("parcels").and_then(Value::as_array).into_iter().flatten().flat_map(|x| x.get("answers").and_then(Value::as_array).into_iter().flatten()),
        );
        let offered = |a: &Value| providers.iter().any(|pr| Some(pr.id.as_str()) == a.get("providerId").and_then(Value::as_str));
        answered.collect::<Vec<_>>().iter().all(|a| offered(a))
            && p.get("cartKey").and_then(Value::as_str) == Some(cart_key.as_str())
            && p.get("pincode").and_then(Value::as_str) == Some(to.pincode.as_str())
            && p.get("configVersion").and_then(Value::as_str) == Some(version.as_str())
    });
    let now_ms = chrono::Utc::now().timestamp_millis();
    let config: DeliveryConfig = typed(&config_j)?;
    let base = Base {
        config: config.clone(),
        zone: typed(&zq.json)?,
        policy: typed(&policy)?,
        now_ms,
        insure,
        decline_insurance: None,
    };
    let want_cod = policy.get("codAllowed") == Some(&J::Bool(true)) && config.options.iter().any(|o| o.speed == "standard" && o.cod.mode == "allowed");
    let origin = policy.get("originPincode").and_then(J::as_str).unwrap_or_default().to_string();
    let ctx = Ctx { tx, cart, to, config, settings, base, providers, value, origin, want_cod };
    let priced = match &reuse {
        Some(snap) => ctx.from_snapshot(snap, &lines).await?,
        None => match ctx.split_parcels().await? {
            Err(why) => Err(why),
            Ok(Some(parcels)) => ctx.as_parcels(parcels, None).await?,
            Ok(None) => ctx.whole_cart(&lines).await?,
        },
    };
    let Priced { result, answers: answers_j, parcels, keys } = match priced {
        Ok(p) => p,
        Err(why) => return Ok(Quote::Fallback(why)),
    };
    let result_v = engine::js_json(&result);
    let key_names: Option<Vec<String>> = keys.as_ref().map(|k| k.iter().map(|x| x.0.clone()).collect());
    let Ok(parcel_dates) = parcel_dates(&result, key_names.as_deref()) else { return Ok(Quote::Fallback("delivery date not read")) };
    if reuse.is_none() {
        // `recordCheckoutQuote`
        let hour = now_ms.div_euclid(3_600_000);
        let store = tx.store;
        if r.incr(&format!("{{shipping}}:delivery-quotes:{store}:{hour}"), COUNTER_TTL).await.is_some() {
            let backup = result.status == "none" || result_v["options"].as_array().is_some_and(|o| o.iter().any(|x| x["source"] == "backup"));
            if backup {
                r.incr(&format!("{{shipping}}:delivery-backup:{store}:{hour}"), COUNTER_TTL).await;
            }
        }
    }
    let quote_id = match reuse.as_ref().and_then(|s| s.get("quoteId")).and_then(Value::as_str) {
        Some(q) => q.to_string(),
        None => tx.query("select gen_random_uuid()::text", &[]).await?[0].get(0),
    };
    let mut shown = match reuse.as_ref().and_then(|s| s.get("shown")) {
        Some(v @ Value::Object(_)) => J::from_value(v),
        _ => J::obj(),
    };
    for (k, v) in shown_prices(&result) {
        shown.set(&k, J::Num(v));
    }
    let created = match reuse.as_ref().and_then(|s| s.get("createdAt")).and_then(Value::as_str) {
        Some(c) => c.to_string(),
        None => chrono::DateTime::from_timestamp_millis(now_ms).unwrap_or_default().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
    };
    let mut snap = J::obj();
    snap.set("quoteId", J::Str(quote_id.clone()));
    snap.set("cartKey", J::Str(cart_key));
    snap.set("pincode", J::Str(to.pincode.clone()));
    snap.set("configVersion", J::Str(version));
    snap.set("answers", J::Arr(answers_j));
    if let Some(ps) = &parcels {
        snap.set("parcels", J::Arr(ps.clone()));
    }
    snap.set("shown", shown);
    snap.set("createdAt", J::Str(created));
    r.set_ex(&snapshot_key(&tx.store, &quote_id), &snap.stringify(), SNAPSHOT_TTL).await;

    let options = result_v["options"].as_array().cloned().unwrap_or_default();
    let offering = options.iter().find(|o| o["insurance"]["offered"] == Value::Bool(true));
    let mut insurance = J::obj();
    insurance.set("offered", J::Bool(offering.is_some()));
    insurance.set("on", J::Bool(offering.is_some_and(|o| o["insurance"]["on"] == Value::Bool(true))));
    let price = offering.and_then(|o| o["insurance"]["extraPaise"].as_f64().or_else(|| o["insurance"]["pricePaise"].as_f64()));
    insurance.set("pricePaise", price.map_or(J::Null, J::Num));
    let mut delivery = J::obj();
    delivery.set("quoteId", J::Str(quote_id));
    delivery.set("status", J::Str(result.status.into()));
    delivery.set("options", J::from_value(&Value::Array(options)));
    delivery.set("insurance", insurance);
    delivery.set("parcelDates", parcel_dates);
    delivery.set(
        "parcels",
        J::Arr(
            keys.unwrap_or_default()
                .into_iter()
                .map(|(k, vs)| {
                    let mut o = J::obj();
                    o.set("key", J::Str(k));
                    o.set("variantIds", J::Arr(vs.into_iter().map(J::Str).collect()));
                    o
                })
                .collect(),
        ),
    );
    let mut out = J::obj();
    out.set("zone", zq.json);
    out.set("delivery", delivery);
    Ok(Quote::Answer(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delivery_range_like_intl_en_in() {
        assert_eq!(format_range("2026-09-01", "2026-09-01").as_deref(), Some("Tue, 1 Sept"));
        assert_eq!(format_range("2026-11-22", "2026-11-24").as_deref(), Some("Sun, 22 Nov - Tue, 24 Nov"));
        assert_eq!(format_range("2026-13-01", "2026-13-01"), None);
    }
}
