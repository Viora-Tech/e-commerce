//! The parts of a stored Cart drawer config (`CartDrawerConfigSchema`, core
//! cart-upsell/schemas.ts + offer-schemas.ts) that the drawer's DATA reads: which sections are
//! on (`normaliseSections` + `sectionOn`), the reward tiers, the upsell settings, line items'
//! compare-at switch, the add-ons and the delivery line. Defaults are the schema's; strings the
//! schema trims are trimmed. A value of the wrong type or an unknown enum value is an `Err`
//! (the caller hands the request to Next, which runs the real schema). Rules the schema checks
//! that do not change the data (lengths, tier id shape) are not repeated here.
use crate::pages::render::main_product::html::js_trim;
use serde_json::{Map, Value};
use std::collections::HashMap;

pub type Bad = &'static str;

const SECTION_KEYS: [&str; 15] = [
    "settings",
    "announcement",
    "timer",
    "rewards",
    "recommendations",
    "lineItems",
    "upsells",
    "notes",
    "addons",
    "discountCode",
    "savings",
    "subtotal",
    "trust",
    "paymentIcons",
    "checkout",
];
const ALWAYS_ON: [&str; 3] = ["settings", "lineItems", "checkout"];
const DEFAULT_ON: [&str; 7] = ["settings", "rewards", "recommendations", "lineItems", "upsells", "discountCode", "checkout"];

#[derive(Clone, Debug, PartialEq)]
pub enum Reward {
    FreeShipping,
    Percent,
    Fixed,
    Gift { product_id: String, variant_id: String },
}

impl Reward {
    pub fn kind(&self) -> &'static str {
        match self {
            Reward::FreeShipping => "free_shipping",
            Reward::Percent => "percent",
            Reward::Fixed => "fixed",
            Reward::Gift { .. } => "gift",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Tier {
    pub id: String,
    pub goal: f64,
    pub reward: Reward,
    pub label: String,
    pub before_text: String,
    pub after_text: String,
    pub discount_id: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Rewards {
    /// `amount` or `quantity`.
    pub goal: String,
    pub auto_gift: bool,
    pub done_text: String,
    pub tiers: Vec<Tier>,
}

#[derive(Clone, Debug)]
pub struct Rule {
    pub trigger: Option<String>,
    pub targets: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct Upsells {
    /// `auto` or `manual`.
    pub mode: String,
    pub product_ids: Vec<String>,
    /// `all`, `products` or `collections`.
    pub trigger: String,
    pub trigger_ids: Vec<String>,
    pub limit: usize,
    pub show_rating: bool,
    pub hide_in_cart: bool,
    pub rules: Vec<Rule>,
    pub close_gap: bool,
    /// `(method, value)`.
    pub auto_discount: Option<(String, f64)>,
    pub auto_discount_id: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Addon {
    pub id: String,
    pub kind: String,
    pub product_id: String,
    pub variant_id: String,
    pub title: String,
    pub description: String,
}

#[derive(Clone, Debug)]
pub struct Config {
    sections: HashMap<String, bool>,
    pub rewards: Rewards,
    pub upsells: Upsells,
    pub compare_at: bool,
    pub addons: Vec<Addon>,
    pub delivery: bool,
}

impl Config {
    /// `sectionOn`.
    pub fn on(&self, key: &str) -> bool {
        self.sections.get(key).copied().unwrap_or(false)
    }
}

fn obj<'a>(v: Option<&'a Value>, empty: &'a Map<String, Value>) -> Result<&'a Map<String, Value>, Bad> {
    match v {
        None => Ok(empty),
        Some(Value::Object(m)) => Ok(m),
        Some(_) => Err("drawer:config"),
    }
}

fn boolean(m: &Map<String, Value>, k: &str, d: bool) -> Result<bool, Bad> {
    match m.get(k) {
        None => Ok(d),
        Some(Value::Bool(b)) => Ok(*b),
        Some(_) => Err("drawer:config"),
    }
}

fn string(m: &Map<String, Value>, k: &str, d: &str) -> Result<String, Bad> {
    match m.get(k) {
        None => Ok(d.to_string()),
        Some(Value::String(s)) => Ok(js_trim(s).to_string()),
        Some(_) => Err("drawer:config"),
    }
}

fn one_of(m: &Map<String, Value>, k: &str, allowed: &[&str]) -> Result<String, Bad> {
    match m.get(k) {
        None => Ok(allowed[0].to_string()),
        Some(Value::String(s)) if allowed.contains(&s.as_str()) => Ok(s.clone()),
        Some(_) => Err("drawer:config"),
    }
}

/// A whole number (zod `.int()`).
fn int(v: &Value) -> Result<f64, Bad> {
    v.as_f64().filter(|n| n.fract() == 0.0).ok_or("drawer:config")
}

fn ids(m: &Map<String, Value>, k: &str) -> Result<Vec<String>, Bad> {
    match m.get(k) {
        None => Ok(vec![]),
        Some(Value::Array(a)) => a.iter().map(|x| x.as_str().map(String::from).ok_or("drawer:config")).collect(),
        Some(_) => Err("drawer:config"),
    }
}

fn nullable_id(m: &Map<String, Value>, k: &str) -> Result<Option<String>, Bad> {
    match m.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err("drawer:config"),
    }
}

/// `normaliseSections`: each key once (first place wins), missing keys at their default place,
/// always-on sections on. Only the on/off answer matters to the data.
fn sections(v: Option<&Value>) -> Result<HashMap<String, bool>, Bad> {
    let mut seen: HashMap<String, bool> = HashMap::new();
    match v {
        None => {}
        Some(Value::Array(a)) => {
            for s in a {
                let key = s.get("key").and_then(Value::as_str).filter(|k| SECTION_KEYS.contains(k)).ok_or("drawer:config")?;
                let enabled = s.get("enabled").and_then(Value::as_bool).ok_or("drawer:config")?;
                seen.entry(key.to_string()).or_insert(enabled);
            }
        }
        Some(_) => return Err("drawer:config"),
    }
    Ok(SECTION_KEYS
        .iter()
        .map(|k| {
            let on = ALWAYS_ON.contains(k) || seen.get(*k).copied().unwrap_or(DEFAULT_ON.contains(k));
            (k.to_string(), on)
        })
        .collect())
}

fn reward(v: Option<&Value>) -> Result<Reward, Bad> {
    let m = v.and_then(Value::as_object).ok_or("drawer:config")?;
    Ok(match m.get("kind").and_then(Value::as_str) {
        Some("free_shipping") => Reward::FreeShipping,
        Some("percent") => {
            int(m.get("value").ok_or("drawer:config")?)?;
            Reward::Percent
        }
        Some("fixed") => {
            int(m.get("paise").ok_or("drawer:config")?)?;
            Reward::Fixed
        }
        Some("gift") => Reward::Gift {
            product_id: m.get("productId").and_then(Value::as_str).ok_or("drawer:config")?.to_string(),
            variant_id: m.get("variantId").and_then(Value::as_str).ok_or("drawer:config")?.to_string(),
        },
        _ => return Err("drawer:config"),
    })
}

fn tiers(v: Option<&Value>) -> Result<Vec<Tier>, Bad> {
    let empty = Map::new();
    let list = match v {
        None => return Ok(vec![]),
        Some(Value::Array(a)) => a,
        Some(_) => return Err("drawer:config"),
    };
    list.iter()
        .map(|t| {
            let m = obj(Some(t), &empty)?;
            let label = string(m, "label", "")?;
            if label.is_empty() {
                return Err("drawer:config");
            }
            Ok(Tier {
                id: m.get("id").and_then(Value::as_str).ok_or("drawer:config")?.to_string(),
                goal: int(m.get("goal").ok_or("drawer:config")?)?,
                reward: reward(m.get("reward"))?,
                label,
                before_text: string(m, "beforeText", "Add {remaining} more to unlock {reward}")?,
                after_text: string(m, "afterText", "You unlocked {reward}")?,
                discount_id: nullable_id(m, "discountId")?,
            })
        })
        .collect()
}

fn offer(v: Option<&Value>) -> Result<Option<(String, f64)>, Bad> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Object(m)) => {
            let method = m.get("method").and_then(Value::as_str).filter(|x| *x == "percent" || *x == "fixed").ok_or("drawer:config")?;
            Ok(Some((method.to_string(), int(m.get("value").ok_or("drawer:config")?)?)))
        }
        Some(_) => Err("drawer:config"),
    }
}

/// The stored config (`parseCartDrawerConfig`), the parts the data reads.
pub fn parse(raw: &Value) -> Result<Config, Bad> {
    let empty = Map::new();
    let root = match raw {
        Value::Null => &empty,
        Value::Object(m) => m,
        _ => return Err("drawer:config"),
    };
    let r = obj(root.get("rewards"), &empty)?;
    let rewards = Rewards {
        goal: one_of(r, "goal", &["amount", "quantity"])?,
        auto_gift: boolean(r, "autoGift", false)?,
        done_text: string(r, "doneText", "Every reward unlocked")?,
        tiers: tiers(r.get("tiers"))?,
    };
    one_of(r, "stacking", &["all", "highest"])?;
    let u = obj(root.get("upsells"), &empty)?;
    let limit = match u.get("limit") {
        None => 3.0,
        Some(v) => int(v)?,
    };
    if !(1.0..=6.0).contains(&limit) {
        return Err("drawer:config");
    }
    let rules = match u.get("rules") {
        None => vec![],
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| {
                let m = obj(Some(x), &empty)?;
                Ok(Rule { trigger: nullable_id(m, "triggerCollectionId")?, targets: ids(m, "targetCollectionIds")? })
            })
            .collect::<Result<Vec<_>, Bad>>()?,
        Some(_) => return Err("drawer:config"),
    };
    let upsells = Upsells {
        mode: one_of(u, "mode", &["auto", "manual"])?,
        product_ids: ids(u, "productIds")?,
        trigger: one_of(u, "trigger", &["all", "products", "collections"])?,
        trigger_ids: ids(u, "triggerIds")?,
        limit: limit as usize,
        show_rating: boolean(u, "showRating", true)?,
        hide_in_cart: boolean(u, "hideInCart", true)?,
        rules,
        close_gap: boolean(u, "closeGap", false)?,
        auto_discount: offer(u.get("autoDiscount"))?,
        auto_discount_id: nullable_id(u, "autoDiscountId")?,
    };
    let li = obj(root.get("lineItems"), &empty)?;
    let addons = match root.get("addons") {
        None => vec![],
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| {
                let m = obj(Some(x), &empty)?;
                let title = string(m, "title", "")?;
                if title.is_empty() {
                    return Err("drawer:config");
                }
                Ok(Addon {
                    id: m.get("id").and_then(Value::as_str).ok_or("drawer:config")?.to_string(),
                    kind: one_of(m, "kind", &["protection", "gift_wrap", "product"]).and_then(|k| if m.contains_key("kind") { Ok(k) } else { Err("drawer:config") })?,
                    product_id: m.get("productId").and_then(Value::as_str).ok_or("drawer:config")?.to_string(),
                    variant_id: m.get("variantId").and_then(Value::as_str).ok_or("drawer:config")?.to_string(),
                    title,
                    description: string(m, "description", "")?,
                })
            })
            .collect::<Result<Vec<_>, Bad>>()?,
        Some(_) => return Err("drawer:config"),
    };
    let d = obj(root.get("delivery"), &empty)?;
    Ok(Config {
        sections: sections(root.get("sections"))?,
        rewards,
        upsells,
        compare_at: boolean(li, "compareAt", true)?,
        addons,
        delivery: boolean(d, "enabled", false)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_and_sections() {
        let c = parse(&json!({})).unwrap();
        assert!(c.on("rewards") && c.on("upsells") && c.on("recommendations") && c.on("checkout"));
        assert!(!c.on("addons") && !c.on("savings"));
        assert_eq!((c.upsells.mode.as_str(), c.upsells.limit, c.compare_at, c.delivery), ("auto", 3, true, false));
        // First place wins; always-on stays on.
        let c = parse(&json!({ "sections": [
            { "key": "rewards", "enabled": false }, { "key": "rewards", "enabled": true },
            { "key": "lineItems", "enabled": false }, { "key": "addons", "enabled": true }
        ] }))
        .unwrap();
        assert!(!c.on("rewards") && c.on("lineItems") && c.on("addons"));
    }

    #[test]
    fn tiers_trimmed_and_bad_values_refused() {
        let c = parse(&json!({ "rewards": { "tiers": [
            { "id": "t1ab", "goal": 50000, "reward": { "kind": "free_shipping" }, "label": " Free shipping " }
        ] } }))
        .unwrap();
        assert_eq!(c.rewards.tiers[0].label, "Free shipping");
        assert_eq!(c.rewards.tiers[0].before_text, "Add {remaining} more to unlock {reward}");
        assert!(parse(&json!({ "upsells": { "mode": "magic" } })).is_err());
        assert!(parse(&json!({ "upsells": { "limit": 9 } })).is_err());
        assert!(parse(&json!({ "sections": [{ "key": "nope", "enabled": true }] })).is_err());
        assert!(parse(&json!({ "rewards": { "tiers": [{ "id": "a1b2", "goal": 1.5, "reward": { "kind": "free_shipping" }, "label": "x" }] } })).is_err());
    }
}
