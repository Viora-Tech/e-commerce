//! Delhivery Protect's category and rate for a parcel (`protect.ts`, `protect-categories.ts`).
use super::{CartItem, ProtectCard};
use regex::Regex;
use std::sync::LazyLock;

fn default_bps(cat: &str) -> f64 {
    match cat {
        "apparel" | "bags" | "footwear" => 25.0,
        "baby" | "health" | "beauty" => 30.0,
        "books" | "grocery" | "stationery" | "tools" | "pets" => 35.0,
        "undetermined" | "multi" => 60.0,
        _ => 40.0,
    }
}

const TAXONOMY: &[(&str, &str)] = &[
    ("aa", "apparel"),
    ("aa-2-27", "watches_jewellery"),
    ("aa-4", "bags"),
    ("aa-5", "bags"),
    ("aa-6", "watches_jewellery"),
    ("aa-7", "footwear"),
    ("aa-8", "footwear"),
    ("ap-2", "pets"),
    ("ae-2-7", "musical"),
    ("ae-2-8", "musical"),
    ("bt", "baby"),
    ("bi", "industrial"),
    ("bi-19", "health"),
    ("co", "cameras"),
    ("el", "electronics"),
    ("el-4-8", "mobiles"),
    ("el-6", "computers"),
    ("el-6-8", "mobiles"),
    ("el-7-8", "computers"),
    ("el-7-9", "computers"),
    ("el-7-12", "computers"),
    ("el-7-13", "computers"),
    ("el-7-14", "mobiles"),
    ("el-7-15-1", "batteries"),
    ("el-12", "computers"),
    ("el-13", "computers"),
    ("el-17-1", "computers"),
    ("fb", "grocery"),
    ("fb-3", "undetermined"),
    ("fb-4", "undetermined"),
    ("fr", "home_kitchen"),
    ("ha", "tools"),
    ("hb", "beauty"),
    ("hb-1", "health"),
    ("hg", "home_kitchen"),
    ("hg-9", "electronics"),
    ("lb", "bags"),
    ("me", "books"),
    ("os", "stationery"),
    ("so", "books"),
    ("sg", "sports"),
    ("tg", "toys"),
    ("vp", "automotive"),
];

/// `taxonomyProtectCategory`: the longest matching prefix.
fn taxonomy(id: Option<&str>) -> Option<&'static str> {
    let id = super::routes::js_trim(id?).to_lowercase();
    if id.is_empty() {
        return None;
    }
    let mut best: Option<(usize, &'static str)> = None;
    for (prefix, cat) in TAXONOMY {
        let hit = id == *prefix || id.starts_with(&format!("{prefix}-"));
        if hit && best.is_none_or(|(l, _)| prefix.len() > l) {
            best = Some((prefix.len(), cat));
        }
    }
    best.map(|b| b.1)
}

static TYPE_WORDS: LazyLock<Vec<(Regex, &'static str)>> = LazyLock::new(|| {
    [
        (r"(?i)\b(mouse|mice|keyboards?|key ?caps?|glass ?pads?|mouse ?pads?|desk ?mats?|skates?|wrist ?rests?|switches|laptops?|monitors?)\b", "computers"),
        (r"(?i)\b(headsets?|headphones?|earbuds?|speakers?|microphones?|controllers?)\b", "electronics"),
        (r"(?i)\b(phone|mobile|tablet)s?\b", "mobiles"),
        (r"(?i)\b(batter(y|ies)|cells?)\b", "batteries"),
        (r"(?i)\b(t-?shirts?|hoodies?|apparel|caps?|jerseys?|socks)\b", "apparel"),
        (r"(?i)\b(bags?|backpacks?|sleeves?)\b", "bags"),
    ]
    .into_iter()
    .map(|(r, c)| (Regex::new(r).unwrap(), c))
    .collect()
});

fn type_category(t: Option<&str>) -> Option<&'static str> {
    let t = super::routes::js_trim(t?);
    if t.is_empty() {
        return None;
    }
    TYPE_WORDS.iter().find(|(re, _)| re.is_match(t)).map(|(_, c)| *c)
}

/// `itemProtectCategory`.
fn item_category(item: &CartItem, card: &ProtectCard) -> String {
    let ty = item.product_type.as_deref().filter(|t| !t.is_empty()).map(|t| super::routes::js_trim(t).to_lowercase()).unwrap_or_default();
    let over = if ty.is_empty() { None } else { card.type_overrides.iter().find(|o| super::routes::js_trim(&o.product_type).to_lowercase() == ty) };
    if let Some(o) = over {
        return o.category.clone();
    }
    taxonomy(item.category_id.as_deref())
        .or_else(|| type_category(item.product_type.as_deref()))
        .unwrap_or("undetermined")
        .to_string()
}

/// `ProtectQuote`.
#[derive(Clone, Debug)]
pub struct ProtectQuote {
    pub category: String,
    pub bps: f64,
}

/// `parcelProtect`.
pub fn parcel_protect(items: &[CartItem], card: &ProtectCard) -> ProtectQuote {
    let mut found: Vec<String> = Vec::new();
    for i in items {
        let c = item_category(i, card);
        if !found.contains(&c) {
            found.push(c);
        }
    }
    let cat = match found.len() {
        0 => "undetermined".to_string(),
        1 => found.remove(0),
        _ => "multi".to_string(),
    };
    let bps = card.rates_bps.get(&cat).copied().unwrap_or_else(|| default_bps(&cat));
    ProtectQuote { category: cat, bps }
}

/// `protectFeePaise`.
pub fn protect_fee(value: f64, bps: f64) -> f64 {
    crate::procs::courier_js::js_round((value.max(0.0) * bps) / 10_000.0)
}
