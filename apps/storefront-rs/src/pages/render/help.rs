//! The Help page (`/help`) on a Blocks theme: React's own page (`app/-s/[storeId]/help/page.tsx`
//! inside the layout's `<main>`), byte-equal with its server render on
//! `testdata/blocks_help_cases.json` (`tools/page_parity/gen_blocks_help.tsx`).
//!
//! - `load`: what `loadHelpPage` and `AccountFrame` read (contact details, the merchant's FAQ
//!   entries, the settings the starter questions are written from, the checkout branding), or the
//!   reason Next draws the page instead (`help:*`).
//! - `starter`: `starterFaqs` in English (a Hindi page hands back: `help:hi`).
//! - `main_html`: the page; `script`: what React makes live on the FAQ tab (the topic chips and
//!   the search box filter the questions in the browser), written for this page alone.
//!
//! Only on a Blocks theme: an imported theme's Rust page has no Tailwind sheet for the page's
//! classes (React links `page:help` through `PageStyles`), so it hands back `help:liquid`.

use super::main_product::html::esc;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde::Deserialize;
use serde_json::Value as Json;

/// The settings the starter answers read (`HelpFacts`).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Facts {
    pub cutoff: String,
    pub working_days: Vec<i64>,
    pub transit: Transit,
    pub cod: Cod,
    pub emi: bool,
    pub returns: Returns,
    pub warranty: Warranty,
    pub cancel: bool,
    pub change_address: bool,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Transit {
    pub min: i64,
    pub max: i64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Cod {
    pub on: bool,
    pub limit: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Returns {
    pub open: bool,
    pub window_days: i64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Warranty {
    pub on: bool,
    pub length: i64,
    pub unit: String,
}

/// `HelpContact`.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Contact {
    pub email: Option<String>,
    pub phone: Option<String>,
    pub whatsapp: Option<String>,
}

impl Contact {
    fn any(&self) -> bool {
        self.whatsapp.is_some() || self.email.is_some() || self.phone.is_some()
    }
}

/// `FaqItem`.
#[derive(Clone, Debug, Deserialize, serde::Serialize, PartialEq)]
pub struct Item {
    pub id: String,
    pub topic: Option<String>,
    pub question: String,
    pub answer: String,
}

/// Everything the page draws.
pub struct View {
    pub contact_tab: bool,
    /// `AccountFrame`'s `style` (`checkoutBrandingVars`), as React writes it (not escaped).
    pub style: String,
    pub contact: Contact,
    pub items: Vec<Item>,
}

// ---- Words (`data/help.ts`) ----

const DAYS: [&str; 8] = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/// `words.time`: "2 pm", "11:30 am".
fn time_words(hour: i64, minute: i64) -> String {
    let h = if hour % 12 == 0 { 12 } else { hour % 12 };
    let m = if minute != 0 { format!(":{minute:02}") } else { String::new() };
    format!("{h}{m} {}", if hour < 12 { "am" } else { "pm" })
}

/// `cutoffWords`: anything unreadable is 2 pm.
fn cutoff_words(cutoff: &str) -> String {
    let parsed = cutoff.split_once(':').filter(|(h, m)| (1..=2).contains(&h.len()) && m.len() == 2 && h.bytes().chain(m.bytes()).all(|b| b.is_ascii_digit()));
    let (hour, minute) = parsed.map(|(h, m)| (h.parse::<i64>().unwrap_or(14), m.parse::<i64>().unwrap_or(0))).unwrap_or((14, 0));
    time_words(if hour > 23 { 14 } else { hour }, if minute > 59 { 0 } else { minute })
}

/// `dispatchDays`: "Monday to Saturday" for three or more days in a row, else "Monday and Thursday".
fn dispatch_days(days: &[i64]) -> String {
    let mut sorted: Vec<i64> = days.iter().copied().filter(|d| (1..=7).contains(d)).collect();
    sorted.sort_unstable();
    sorted.dedup();
    let (Some(&first), Some(&last)) = (sorted.first(), sorted.last()) else { return String::new() };
    let name = |d: i64| DAYS[d as usize];
    if sorted.len() >= 3 && last - first == sorted.len() as i64 - 1 {
        return format!("{} to {}", name(first), name(last));
    }
    if sorted.len() < 2 {
        return name(first).to_string();
    }
    let names: Vec<&str> = sorted[..sorted.len() - 1].iter().map(|d| name(*d)).collect();
    format!("{} and {}", names.join(", "), name(last))
}

/// `words.cover`: "1 year", "2 years", "18 months", "1 day".
fn cover(length: i64, unit: &str) -> String {
    if unit == "months" && length % 12 == 0 {
        let years = length / 12;
        return if years == 1 { "1 year".into() } else { format!("{years} years") };
    }
    let one = match unit {
        "days" => "day",
        "months" => "month",
        _ => "year",
    };
    if length == 1 {
        format!("1 {one}")
    } else {
        format!("{length} {unit}")
    }
}

/// `starterFaqs(facts, helpContent)`: the starter questions for this shop's settings.
pub fn starter(f: &Facts) -> Vec<Item> {
    let item = |id: &str, topic: &str, q: &str, a: String| Item { id: id.into(), topic: Some(topic.into()), question: q.into(), answer: a };
    let mut items = vec![
        item("track", "Orders", "How do I track my order?", "Signed in, open Orders in your account and pick the order to see each step and the courier tracking. Ordered as a guest? Use Track order with your order number and the email or mobile number you used.".into()),
        item(
            "cancel",
            "Orders",
            "How do I cancel an order?",
            if f.cancel {
                "Open the order in your account and tap Cancel order before it is packed. Unpaid and cash on delivery orders are cancelled at once. For a paid order, our team cancels it and refunds you."
            } else {
                "Message us with your order number as soon as you can. We can cancel it until it ships, and a paid order is refunded."
            }
            .into(),
        ),
        item(
            "address",
            "Orders",
            "Can I change my address after ordering?",
            if f.change_address {
                "Yes, until the order is packed. Open the order in your account and tap Change address."
            } else {
                "Message us with your order number as soon as you can. We can change it until the order ships."
            }
            .into(),
        ),
        item(
            "ship",
            "Delivery",
            "When will my order ship?",
            format!(
                "Orders placed before {} on a working day ({}) usually leave the same day. Later orders leave on the next working day. We send you the tracking link when it ships.",
                cutoff_words(&f.cutoff),
                dispatch_days(&f.working_days)
            ),
        ),
        item(
            "transit",
            "Delivery",
            "How long does delivery take?",
            format!(
                "Usually {} to {} days after it ships, depending on your PIN code. Checkout shows when your order should arrive before you pay. Remote areas can take a little longer.",
                f.transit.min.min(f.transit.max),
                f.transit.min.max(f.transit.max)
            ),
        ),
        item(
            "cod",
            "Payments",
            "Can I pay cash on delivery?",
            if f.cod.on {
                let limit = f.cod.limit.as_deref().filter(|l| !l.is_empty()).map(|l| format!(" for orders up to {l}")).unwrap_or_default();
                format!("Yes, on most PIN codes{limit}. Pick Cash on delivery at checkout. Any cash on delivery fee is shown before you place the order.")
            } else {
                "Not right now. Please pay online at checkout.".into()
            },
        ),
    ];
    if f.emi {
        items.push(item("emi", "Payments", "Can I pay in EMI?", "Yes, on eligible products. Look for the EMI line under the price, then pick EMI or pay later at checkout. You see the monthly amount before you pay.".into()));
    }
    let days = f.returns.window_days;
    items.push(item(
        "returns",
        "Returns",
        "Can I return an item?",
        if f.returns.open {
            format!(
                "Yes, within {days} {} of delivery. Open the order in your account and tap Start return, or use the Returns page with your order number. We refund you once the item is back and checked.",
                if days == 1 { "day" } else { "days" }
            )
        } else {
            "Returns are not open online right now. Contact us with your order number and a few photos of the item, and we will sort it out.".into()
        },
    ));
    if f.warranty.on {
        if f.warranty.length > 0 {
            items.push(item(
                "warranty",
                "Warranty",
                "Is there a warranty?",
                format!(
                    "Most products come with a {} warranty from delivery. Some brands give longer cover, and some accessories have none. The product page shows the warranty for each item.",
                    cover(f.warranty.length, &f.warranty.unit)
                ),
            ));
        }
        items.push(item("claim", "Warranty", "How do I make a warranty claim?", "Open the order in your account and tap Start claim. Tell us what is wrong and add photos or a video. We reply in the claim messages and keep you posted until it is fixed or replaced.".into()));
    }
    items
}

/// `faqTopics`: the topics in the order their first question appears.
pub fn topics(items: &[Item]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for t in items.iter().filter_map(|i| i.topic.as_ref()) {
        if !out.contains(t) {
            out.push(t.clone());
        }
    }
    out
}

/// `whatsAppHelp`: the store's WhatsApp chat link; None without a usable number.
pub fn whatsapp(phone: Option<&str>) -> Option<String> {
    let digits: String = phone.unwrap_or("").chars().filter(char::is_ascii_digit).collect();
    if digits.len() < 10 {
        return None;
    }
    Some(format!("https://wa.me/{}", if digits.len() == 10 { format!("91{digits}") } else { digits }))
}

// ---- Checkout branding (`checkoutBrandingVars`, `storeCheckoutLook`) ----

fn hex6(v: &str) -> bool {
    v.len() == 7 && v.starts_with('#') && v[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

fn channel(c: f64) -> f64 {
    let s = c / 255.0;
    if s <= 0.03928 {
        s / 12.92
    } else {
        ((s + 0.055) / 1.055).powf(2.4)
    }
}

fn luminance(hex: &str) -> f64 {
    let n = i64::from_str_radix(&hex[1..], 16).unwrap_or(0);
    0.2126 * channel(((n >> 16) & 255) as f64) + 0.7152 * channel(((n >> 8) & 255) as f64) + 0.0722 * channel((n & 255) as f64)
}

/// `contrastRatio`.
fn contrast(a: &str, b: &str) -> f64 {
    let (x, y) = (luminance(a), luminance(b));
    let (hi, lo) = if x >= y { (x, y) } else { (y, x) };
    (hi + 0.05) / (lo + 0.05)
}

/// `readableInk`: white or near-black, whichever reads better on `background`.
fn readable_ink(background: &str) -> &'static str {
    if contrast(background, "#FFFFFF") >= contrast(background, "#111111") {
        "#FFFFFF"
    } else {
        "#111111"
    }
}

/// `THEME_FONTS[id].label` for the checkout's faces (`CHECKOUT_FONT_IDS`).
fn font_label(id: &str) -> Option<&'static str> {
    Some(match id {
        "plus-jakarta-sans" => "Plus Jakarta Sans",
        "geist" => "Geist",
        "inter" => "Inter",
        "figtree" => "Figtree",
        "manrope" => "Manrope",
        "dm-sans" => "DM Sans",
        "ibm-plex-sans" => "IBM Plex Sans",
        _ => return None,
    })
}

/// The branding as `CheckoutBrandingSchema` gives it, from what the store saved; None for a saved
/// value the schema would refuse (`help:branding`: Next then uses every default, Rust hands back).
pub fn branding_of(raw: Option<&Json>) -> Option<Json> {
    let empty = serde_json::Map::new();
    let o = match raw {
        None | Some(Json::Null) => &empty,
        Some(Json::Object(o)) => o,
        Some(_) => return None,
    };
    let colour = |v: Option<&Json>, d: &str| -> Option<String> {
        match v {
            None => Some(d.to_string()),
            Some(Json::String(s)) if hex6(s) => Some(s.clone()),
            _ => None,
        }
    };
    let pick = |v: Option<&Json>, d: &str, ok: &[&str]| -> Option<String> {
        match v {
            None => Some(d.to_string()),
            Some(Json::String(s)) if ok.contains(&s.as_str()) => Some(s.clone()),
            _ => None,
        }
    };
    let accent = colour(o.get("accent"), "#171717")?;
    let button = colour(o.get("button"), "#171717")?;
    let font = pick(o.get("font"), "plus-jakarta-sans", &["plus-jakarta-sans", "geist", "inter", "figtree", "manrope", "dm-sans", "ibm-plex-sans"])?;
    let corners = pick(o.get("corners"), "soft", &["sharp", "soft", "round"])?;
    let summary_empty = serde_json::Map::new();
    let s = match o.get("summary") {
        None => &summary_empty,
        Some(Json::Object(s)) => s,
        Some(_) => return None,
    };
    let kind = pick(s.get("kind"), "solid", &["solid", "image"])?;
    let summary_colour = colour(s.get("colour"), "#FFFFFF")?;
    let image = match s.get("image") {
        None | Some(Json::Null) => Json::Null,
        Some(Json::Object(i)) if i.get("url").is_some_and(Json::is_string) => Json::Object(i.clone()),
        Some(_) => return None,
    };
    Some(serde_json::json!({ "accent": accent, "button": button, "font": font, "corners": corners, "summary": { "kind": kind, "colour": summary_colour, "image": image } }))
}

/// `savedColours`: a colour the store picked (a stored stock colour counts as not picked).
fn saved_colour(raw: Option<&Json>, key: &str) -> bool {
    raw.and_then(|b| b.get(key)).and_then(Json::as_str).is_some_and(|v| hex6(v) && !v.eq_ignore_ascii_case("#171717"))
}

/// `storeCheckoutLook(...).branding`: the saved branding, with the live theme's brand colour (its
/// light scheme's button) for an accent or Pay button colour the store never picked.
pub fn look_branding(preferences: &Json, theme: &Json) -> Result<Json, &'static str> {
    let raw = preferences.get("checkout").and_then(|c| c.get("branding"));
    let mut branding = branding_of(raw).ok_or("help:branding")?;
    let (accent, button) = (saved_colour(raw, "accent"), saved_colour(raw, "button"));
    if accent && button {
        return Ok(branding);
    }
    let Some(schemes) = theme.get("schemes").and_then(Json::as_array) else { return Err("help:theme-colour") };
    let light = theme.get("lightScheme").and_then(Json::as_str);
    let scheme = schemes.iter().find(|s| light.is_some() && s.get("id").and_then(Json::as_str) == light).or(schemes.first());
    let Some(scheme) = scheme else { return Ok(branding) };
    let Some(brand) = scheme.get("button").and_then(Json::as_str) else { return Err("help:theme-colour") };
    if !hex6(brand) {
        return Err("help:theme-colour");
    }
    if !accent {
        branding["accent"] = Json::String(brand.to_string());
    }
    if !button {
        branding["button"] = Json::String(brand.to_string());
    }
    Ok(branding)
}

/// `checkoutBrandingVars` as React writes the `style` object (`--k:v;--k:v`, not escaped).
pub fn branding_style(b: &Json) -> String {
    let s = |p: &str| b.pointer(p).and_then(Json::as_str).unwrap_or("");
    let (radius, button_radius) = match s("/corners") {
        "sharp" => ("0.25rem", "0.25rem"),
        "round" => ("0.875rem", "62.5rem"),
        _ => ("0.625rem", "0.75rem"),
    };
    let font = s("/font");
    let image = (s("/summary/kind") == "image").then(|| s("/summary/image/url")).filter(|u| !u.is_empty());
    let image = image.map(|u| format!("url(\"{}\")", u.replace(['"', '\\', '\n', '\r'], ""))).unwrap_or_else(|| "none".into());
    let (accent, button, summary) = (s("/accent"), s("/button"), s("/summary/colour"));
    [
        ("--ck-accent", accent.to_string()),
        ("--ck-accent-ink", readable_ink(accent).into()),
        ("--ck-button", button.to_string()),
        ("--ck-button-ink", readable_ink(button).into()),
        ("--ck-radius", radius.into()),
        ("--ck-radius-button", button_radius.into()),
        ("--ck-font", format!("var(--font-{font}, \"{}\"), sans-serif", font_label(font).unwrap_or(""))),
        ("--ck-summary-light", summary.to_string()),
        ("--ck-summary-ink-light", readable_ink(summary).into()),
        ("--ck-summary-image", image),
    ]
    .iter()
    .map(|(k, v)| format!("{k}:{v}"))
    .collect::<Vec<_>>()
    .join(";")
}

// ---- Data (`loadHelpPage`) ----

/// What the store row gives the page.
pub struct StoreBits<'a> {
    pub preferences: &'a Json,
    pub apps: &'a Json,
    pub installed: &'a [String],
    pub email: Option<&'a str>,
    pub phone: Option<&'a str>,
}

fn int_in(v: Option<&Json>, min: i64, max: i64, default: i64) -> Option<i64> {
    match v {
        None => Some(default),
        Some(Json::Number(n)) => n.as_f64().filter(|f| f.fract() == 0.0 && *f >= min as f64 && *f <= max as f64).map(|f| f as i64),
        Some(_) => None,
    }
}

fn bool_or(v: Option<&Json>, default: bool) -> Option<bool> {
    match v {
        None => Some(default),
        Some(Json::Bool(b)) => Some(*b),
        Some(_) => None,
    }
}

/// `parseReturnPolicy`'s fields the starter answers read; None for a value the schema refuses.
fn return_facts(raw: &Json) -> Option<(Returns, Warranty, bool, bool)> {
    let empty = Json::Object(Default::default());
    let r = if raw.is_null() { &empty } else { raw };
    if !r.is_object() {
        return None;
    }
    let sub = |k: &str| -> Option<&Json> {
        match r.get(k) {
            None => Some(&empty),
            Some(v) if v.is_object() => Some(v),
            Some(_) => None,
        }
    };
    let w = sub("warranty")?;
    let ss = sub("selfService")?;
    let unit = match w.get("unit") {
        None => "months".to_string(),
        Some(Json::String(u)) if ["days", "months", "years"].contains(&u.as_str()) => u.clone(),
        Some(_) => return None,
    };
    Some((
        Returns { open: bool_or(r.get("enabled"), true)?, window_days: int_in(r.get("windowDays"), 1, 90, 7)? },
        Warranty { on: bool_or(w.get("enabled"), false)?, length: int_in(w.get("length"), 0, i64::MAX, 12)?, unit },
        bool_or(ss.get("cancel"), false)?,
        bool_or(ss.get("changeAddress"), false)?,
    ))
}

/// The merchant's "FAQ" entries (`metaobjectsByType(ctx, 'faq', { limit: 100 })` then
/// `faqFromEntries`): active ones, oldest first, while the type is visible on the shop.
async fn faq_entries(tx: &Tx<'_>) -> Result<Vec<Item>, AnyErr> {
    let defs = tx.query("select id, fields from metaobject_definition where type = 'faq' and storefront_access = true limit 1", &[]).await?;
    let Some(def) = defs.first() else { return Ok(vec![]) };
    let def_id: uuid::Uuid = def.get(0);
    let fields: Option<Json> = def.get(1);
    let types: Vec<(String, String)> = fields
        .as_ref()
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter_map(|f| Some((f.get("key")?.as_str()?.to_string(), f.get("type").and_then(Json::as_str).unwrap_or("").to_string())))
        .collect();
    // `resolveValue`: a reference or a group never stays a string.
    let plain = |key: &str| types.iter().find(|(k, _)| k == key).is_some_and(|(_, t)| !(t == "group" || t == "file" || t.ends_with("_reference")));
    let rows = tx
        .query("select id::text, fields from metaobject where definition_id = $1 and status = 'active' order by created_at asc limit 100", &[&def_id])
        .await?;
    let text = |o: &Json, key: &str| -> String {
        if !plain(key) {
            return String::new();
        }
        o.get(key).and_then(Json::as_str).map(|s| crate::actions::zodish::js_trim(s).to_string()).unwrap_or_default()
    };
    Ok(rows
        .iter()
        .filter_map(|r| {
            let id: String = r.get(0);
            let f: Json = r.get::<_, Option<Json>>(1).unwrap_or(Json::Null);
            let (question, answer) = (text(&f, "question"), text(&f, "answer"));
            if question.is_empty() || answer.is_empty() {
                return None;
            }
            let topic = text(&f, "topic");
            Some(Item { id, topic: (!topic.is_empty()).then_some(topic), question, answer })
        })
        .collect())
}

/// The page's data, or why Next draws it.
pub async fn load(tx: &Tx<'_>, store: &StoreBits<'_>, theme: &Json, locale: Option<&str>, query: Option<&str>) -> Result<Result<View, &'static str>, AnyErr> {
    // The Hindi words (`helpContentHi`) are not ported.
    if locale.unwrap_or("en") == "hi" {
        return Ok(Err("help:hi"));
    }
    let branding = match look_branding(store.preferences, theme) {
        Ok(b) => b,
        Err(why) => return Ok(Err(why)),
    };
    let trimmed = |v: Option<&str>| v.map(|s| crate::actions::zodish::js_trim(s).to_string()).filter(|s| !s.is_empty());
    let (email, phone) = (trimmed(store.email), trimmed(store.phone));
    let contact = Contact { whatsapp: whatsapp(phone.as_deref()), email, phone };
    let entries = faq_entries(tx).await?;
    let items = if entries.is_empty() {
        let rows = tx.query("select shipping, returns, payments from store where id = $1", &[&tx.store]).await?;
        let Some(row) = rows.first() else { return Ok(Err("help:store")) };
        let (shipping, returns, payments): (Option<Json>, Option<Json>, Option<Json>) = (row.get(0), row.get(1), row.get(2));
        let ship = crate::actions::checkout::delivery_db::parse_shipping_settings(shipping.as_ref()).to_value();
        let p = ship.get("policy").cloned().unwrap_or(Json::Null);
        let Some((ret, warranty, cancel, change_address)) = return_facts(returns.as_ref().unwrap_or(&Json::Null)) else { return Ok(Err("help:returns")) };
        let cod_raw = store.preferences.get("checkout").and_then(|c| c.get("cod"));
        let Some(max_order) = int_in(cod_raw.and_then(|c| c.get("maxOrderPaise")), 0, i64::MAX, 0) else { return Ok(Err("help:cod")) };
        let emi = match super::main_product::emi::offered_to_buyers(Some(store.apps), payments.as_ref(), store.installed) {
            Ok(e) => e,
            Err(why) => return Ok(Err(why)),
        };
        let num = |k: &str, d: i64| p.get(k).and_then(Json::as_f64).map(|f| f as i64).unwrap_or(d);
        let facts = Facts {
            cutoff: p.get("cutoff").and_then(Json::as_str).unwrap_or("14:00").to_string(),
            working_days: p.get("workingDays").and_then(Json::as_array).map(|a| a.iter().filter_map(Json::as_i64).collect()).unwrap_or_default(),
            transit: Transit { min: num("defaultMinTransitDays", 3), max: num("defaultMaxTransitDays", 6) },
            cod: Cod {
                on: p.get("codAllowed").and_then(Json::as_bool).unwrap_or(true),
                limit: (max_order > 0).then(|| crate::llms::js::format_inr(max_order)),
            },
            emi,
            returns: ret,
            warranty,
            cancel,
            change_address,
        };
        starter(&facts)
    } else {
        entries
    };
    Ok(Ok(View { contact_tab: tab_is_contact(query), style: branding_style(&branding), contact, items }))
}

/// `searchParams.tab === 'contact'`: one `tab`, exactly `contact` (a repeated key is an array).
pub fn tab_is_contact(query: Option<&str>) -> bool {
    let decode = |s: &str| crate::pages::data::drops::percent_decode(&s.replace('+', " ")).unwrap_or_default();
    let tabs: Vec<String> = query.unwrap_or("").split('&').filter(|p| !p.is_empty()).filter_map(|p| {
        let (k, v) = p.split_once('=').unwrap_or((p, ""));
        (decode(k) == "tab").then(|| decode(v))
    }).collect();
    tabs.len() == 1 && tabs[0] == "contact"
}

// ---- Drawing ----

const THEME_TO_CK: &str = "[--color-bg:var(--ck-canvas)] [--color-ink:var(--ck-ink)] [--color-muted:var(--ck-muted)] [--color-line:var(--ck-line)] [--color-surface:var(--ck-bg)] [--color-success:var(--ck-success)] [--color-danger:var(--ck-danger)] [--font-heading:var(--ck-font)] [--font-body:var(--ck-font)]";
const HEADING: &str = "font-ck! normal-case! tracking-normal! text-ck-ink! opacity-100! translate-none! [text-wrap:balance]";
const ACCOUNT_LINK: &str = "inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-sm bg-transparent! p-0! text-[0.875rem]! font-medium! text-ck-ink! no-underline outline-none touch-manipulation hover:underline underline-offset-4 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-50";
const ACCOUNT_INTRO: &str = "max-w-[36rem] text-[0.9375rem] leading-normal text-ck-muted";
const CK_CARD: &str = "rounded-[calc(var(--ck-radius)*1.2)] bg-ck-bg [box-shadow:var(--ck-section-shadow)]";
const CK_LIFT: &str = "motion-safe:animate-[ck-lift_280ms_var(--ease-out)_both] motion-reduce:animate-[sf-fade_200ms_var(--ease-out)_both]";
const CK_INPUT: &str = "block w-full rounded-ck border border-ck-line bg-ck-field px-3.5 text-[1rem]! text-ck-ink! outline-none lg:text-[0.9375rem]! transition-[border-color,box-shadow] duration-150 placeholder:text-ck-muted/70 hover:border-ck-muted/50 focus:border-ck-accent-lift focus:[box-shadow:0_0_0_1px_var(--ck-accent-lift)] focus-within:border-ck-accent-lift focus-within:[box-shadow:0_0_0_1px_var(--ck-accent-lift)] disabled:opacity-60 motion-reduce:transition-none aria-invalid:border-ck-danger aria-invalid:focus:[box-shadow:0_0_0_3px_var(--ck-danger-ring)] [&:is(input):read-only]:bg-ck-soft [&:is(input):read-only]:text-ck-muted!";
const CK_BUTTON_PRIMARY: &str = "inline-flex h-13 w-full items-center justify-center gap-2 whitespace-nowrap rounded-ck-button! bg-ck-button! px-6 text-[0.9375rem]! font-semibold! tracking-normal! text-ck-button-ink! [box-shadow:0_1px_2px_rgb(0_0_0/0.3),inset_0_1px_0_rgb(255_255_255/0.2)] outline-none touch-manipulation transition-[filter,scale,box-shadow] duration-(--duration-press) ease-out hover:brightness-[1.08] active:scale-(--motion-press-scale) focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:brightness-100 disabled:active:scale-100";
const CHIP: &str = "inline-flex min-h-9 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-full! border! px-3.5 text-[0.8125rem]! font-medium! outline-none touch-manipulation transition-colors duration-150 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none";
const CHIP_ON: &str = "border-ck-ink! bg-ck-ink! text-ck-canvas!";
const CHIP_OFF: &str = "border-ck-line! bg-transparent! text-ck-ink! hover:border-ck-muted!";
const TAB: &str = "relative flex min-h-11 items-center justify-center whitespace-nowrap rounded-t-ck px-5 pb-3 pt-2 text-[0.9375rem]! no-underline outline-none touch-manipulation focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]";
const ROW: &str = "flex min-h-11 items-center gap-3.5 p-4 text-ck-ink! no-underline outline-none touch-manipulation transition-[filter] duration-150 hover:brightness-110 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none";
const RING: &str = "focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]";
const ORDER_TIP: &str = "About an order? Open it from Orders and use \"Need help with this order?\" so we see the order details right away.";

const WHATSAPP_D: &str = "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z";

/// `CheckoutIcon`: a 24-unit line drawing in the current text colour.
fn icon(name: &str, class: &str) -> String {
    let inner = match name {
        "back" => "<path d=\"M15 5l-7 7 7 7\"></path>".to_string(),
        "chevron" => "<path d=\"M6 9l6 6 6-6\"></path>".to_string(),
        "search" => "<circle cx=\"11\" cy=\"11\" r=\"6.5\"></circle><path d=\"M16 16l4.5 4.5\"></path>".to_string(),
        "plus" => "<path d=\"M12 5v14M5 12h14\"></path>".to_string(),
        "minus" => "<path d=\"M5 12h14\"></path>".to_string(),
        "mail" => "<rect x=\"3.5\" y=\"5.5\" width=\"17\" height=\"13\" rx=\"2\"></rect><path d=\"M4 7l8 6 8-6\"></path>".to_string(),
        "phone" => "<rect x=\"7\" y=\"3\" width=\"10\" height=\"18\" rx=\"2.5\"></rect><path d=\"M11 17.5h2\"></path>".to_string(),
        "package" => "<path d=\"M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5zM3.5 7.5 12 12l8.5-4.5M12 12v9M7.75 5.25l8.5 4.5\"></path>".to_string(),
        _ => format!("<path fill=\"currentColor\" stroke=\"none\" d=\"{WHATSAPP_D}\"></path>"),
    };
    format!("<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\" class=\"inline-block! h-auto shrink-0 {class}\">{inner}</svg>")
}

/// One question (`HelpFaqItem`); also what the FAQ script draws.
fn faq_item(item: &Item, open: bool) -> String {
    format!(
        "<details name=\"help-faq\"{} class=\"group border-b border-ck-line last:border-b-0\"><summary class=\"-mx-2 flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-ck px-2 py-4 outline-none touch-manipulation {RING} [&amp;::-webkit-details-marker]:hidden\"><span class=\"min-w-0 flex-1 text-[1rem] font-medium leading-normal text-ck-ink\">{}</span><span aria-hidden=\"true\" class=\"flex shrink-0 text-ck-muted group-open:hidden\">{}</span><span aria-hidden=\"true\" class=\"hidden shrink-0 text-ck-muted group-open:flex\">{}</span></summary><p class=\"whitespace-pre-line pb-4.5 text-[0.875rem] leading-normal text-ck-muted wrap-anywhere\">{}</p></details>",
        if open { " open=\"\"" } else { "" },
        esc(&item.question),
        icon("plus", "size-4.5"),
        icon("minus", "size-4.5"),
        esc(&item.answer)
    )
}

const NONE_HTML: &str = "<div class=\"flex flex-col gap-1 py-6 text-center\"><p class=\"text-[0.9375rem] font-medium text-ck-ink\">No questions match that.</p><p class=\"text-[0.8125rem] text-ck-muted\">Try other words, or ask us directly.</p></div>";

fn clear_button() -> String {
    format!(
        "<button type=\"button\" aria-label=\"Clear search\" class=\"absolute top-1/2 right-0 flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-ck bg-transparent! text-ck-muted! outline-none hover:text-ck-ink! {RING}\">{}</button>",
        icon("plus", "size-4 rotate-45")
    )
}

/// The FAQ tab (`HelpFaq`) as the server draws it: nothing typed, no topic picked.
fn faq_html(items: &[Item], topics: &[String]) -> String {
    let mut out = String::from("<div class=\"flex min-w-0 flex-col gap-4\">");
    if topics.len() > 1 {
        out.push_str("<fieldset class=\"-mx-1 flex min-w-0 gap-2 overflow-x-auto border-0 px-1 py-0.5 [scrollbar-width:none]\"><legend class=\"sr-only\">Topics</legend>");
        out.push_str(&format!("<button type=\"button\" aria-pressed=\"true\" class=\"{CHIP} {CHIP_ON}\">All</button>"));
        for t in topics {
            out.push_str(&format!("<button type=\"button\" aria-pressed=\"false\" class=\"{CHIP} {CHIP_OFF}\">{}</button>", esc(t)));
        }
        out.push_str("</fieldset>");
    }
    out.push_str(&format!(
        "<div class=\"relative\">{}<label for=\"help-search\" class=\"sr-only\">Search questions</label><input id=\"help-search\" type=\"search\" placeholder=\"Search questions\" autoComplete=\"off\" enterKeyHint=\"search\" class=\"{} h-11 pr-11! pl-10! [&amp;::-webkit-search-cancel-button]:hidden\" value=\"\"/></div><p class=\"sr-only\" aria-live=\"polite\"></p><div class=\"{CK_CARD} px-4 py-1\">",
        icon("search", "pointer-events-none absolute top-1/2 left-3.5 size-4.5 -translate-y-1/2 text-ck-muted"),
        esc(CK_INPUT)
    ));
    if items.is_empty() {
        out.push_str(NONE_HTML);
    }
    for (i, item) in items.iter().enumerate() {
        out.push_str(&faq_item(item, i == 0));
    }
    out.push_str("</div></div>");
    out
}

/// "Still need help?" (`HelpStillCard`).
fn still_html(c: &Contact) -> String {
    if !c.any() {
        return String::new();
    }
    let action = match &c.whatsapp {
        Some(wa) => format!(
            "<a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"{CK_BUTTON_PRIMARY} h-12! whitespace-nowrap no-underline\">{}Chat on WhatsApp</a>",
            esc(wa),
            icon("whatsapp", "size-4.5")
        ),
        None => format!("<a class=\"{CK_BUTTON_PRIMARY} h-12! whitespace-nowrap no-underline\" href=\"/help?tab=contact\">Contact us</a>"),
    };
    format!(
        "<section class=\"{CK_CARD} {CK_LIFT} flex flex-col gap-4 p-5 sm:p-6\" aria-labelledby=\"help-still\"><h2 id=\"help-still\" class=\"{HEADING} text-[1.0625rem]! leading-snug! font-semibold!\">Still need help?</h2><p class=\"-mt-1 text-[0.875rem] leading-normal text-ck-muted\">{}</p>{action}</section>",
        if c.whatsapp.is_some() { "Message us on WhatsApp, Mon to Sat, 10 am to 7 pm." } else { "Write to us or call, and a person from our team will help." }
    )
}

/// One way to reach the shop (`HelpContactRow`).
fn contact_row(href: &str, name: &str, title: &str, value: &str, hint: &str, external: bool) -> String {
    format!(
        "<a href=\"{}\"{} class=\"{CK_CARD} {ROW}\"><span class=\"flex size-11 shrink-0 items-center justify-center rounded-full {}\">{}</span><span class=\"flex min-w-0 flex-1 flex-col gap-0.5\"><span class=\"text-[0.9375rem] font-semibold leading-normal\">{title}</span><span class=\"text-[0.8125rem] leading-snug text-ck-muted wrap-anywhere\">{}<!-- --> · <!-- -->{hint}</span></span>{}</a>",
        esc(href),
        if external { " target=\"_blank\" rel=\"noopener noreferrer\"" } else { "" },
        if external { "bg-ck-success-soft text-ck-success" } else { "bg-ck-canvas text-ck-ink" },
        icon(name, if external { "size-5.5" } else { "size-5" }),
        esc(value),
        icon("chevron", "size-4.5 shrink-0 -rotate-90 text-ck-muted")
    )
}

/// The Contact us tab (`HelpContact`).
fn contact_html(c: &Contact) -> String {
    let mut out = String::from("<div class=\"flex flex-col gap-4\">");
    if c.any() {
        out.push_str("<div class=\"grid gap-4 md:grid-cols-3\">");
        if let (Some(wa), Some(phone)) = (&c.whatsapp, &c.phone) {
            out.push_str(&contact_row(wa, "whatsapp", "WhatsApp", phone, "Chat with us", true));
        }
        if let Some(email) = &c.email {
            out.push_str(&contact_row(&format!("mailto:{email}"), "mail", "Email", email, "We reply within a working day", false));
        }
        if let Some(phone) = &c.phone {
            let tel: String = phone.chars().filter(|ch| ch.is_ascii_digit() || *ch == '+').collect();
            out.push_str(&contact_row(&format!("tel:{tel}"), "phone", "Call us", phone, "Mon to Sat, 10 am to 7 pm", false));
        }
        out.push_str("</div>");
    } else {
        out.push_str("<p class=\"text-[0.9375rem] text-ck-muted\">Contact details are not set up yet.</p>");
    }
    out.push_str(&format!(
        "<div class=\"flex items-start gap-3 rounded-ck border border-ck-line p-4\">{}<p class=\"min-w-0 flex-1 text-[0.8125rem] leading-normal text-ck-muted\">{}<!-- --> <a class=\"font-medium text-ck-ink! underline underline-offset-4 outline-none {RING}\" href=\"/account\">Go to Orders</a></p></div></div>",
        icon("package", "mt-0.5 size-4.5 shrink-0 text-ck-muted"),
        esc(ORDER_TIP)
    ));
    out
}

/// The page inside the layout's `<main>` (`HelpPage` in `AccountFrame`).
pub fn main_html(v: &View) -> String {
    let tab = |on: bool, href: &str, label: &str| -> String {
        if on {
            format!("<li class=\"flex-1 sm:flex-none\"><a aria-current=\"page\" class=\"{TAB} font-semibold! text-ck-ink!\" href=\"{href}\">{label}<span aria-hidden=\"true\" class=\"absolute inset-x-0 -bottom-px h-0.5 bg-ck-accent\"></span></a></li>")
        } else {
            format!("<li class=\"flex-1 sm:flex-none\"><a class=\"{TAB} font-medium! text-ck-muted! hover:text-ck-ink!\" href=\"{href}\">{label}</a></li>")
        }
    };
    let body = if v.contact_tab {
        contact_html(&v.contact)
    } else {
        format!(
            "<div class=\"grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]\">{}<aside class=\"lg:sticky lg:top-6\">{}</aside></div>",
            faq_html(&v.items, &topics(&v.items)),
            still_html(&v.contact)
        )
    };
    format!(
        "<div class=\"ck ck-account bg-ck-canvas font-ck text-[0.9375rem] leading-normal text-ck-ink antialiased {THEME_TO_CK}\" style=\"{}\"><div class=\"page-width py-8 md:py-14\"><div class=\"mx-auto! flex w-full max-w-[60rem] flex-col gap-4 sm:gap-6\"><header class=\"flex flex-col gap-1.5\"><a class=\"{ACCOUNT_LINK} -my-2 self-start text-ck-muted!\" href=\"/account\">{}Account</a><h1 class=\"{HEADING} text-[1.75rem]! leading-[1.15]! font-bold!\">Help</h1><p class=\"{ACCOUNT_INTRO}\">Quick answers, or talk to a person.</p></header><nav aria-label=\"Help\" class=\"border-b border-ck-line\"><ul class=\"flex gap-2\">{}{}</ul></nav>{body}</div></div></div>",
        esc(&v.style),
        icon("back", "size-3.5"),
        tab(!v.contact_tab, "/help", "FAQ"),
        tab(v.contact_tab, "/help?tab=contact", "Contact us")
    )
}

const SCRIPT: &str = include_str!("help_script.js");

/// What React makes live on the FAQ tab (`HelpFaq`'s state): the chips and the search filter the
/// questions (`filterFaqs`), the clear button comes and goes, the hidden count line is read out,
/// and a question's `open` changes only where React's prop would. None on the Contact us tab.
pub fn script(v: &View) -> Option<String> {
    if v.contact_tab {
        return None;
    }
    let data = serde_json::json!({
        "items": v.items,
        "topics": topics(&v.items),
        "on": format!("{CHIP} {CHIP_ON}"),
        "off": format!("{CHIP} {CHIP_OFF}"),
        "none": NONE_HTML,
        "clear": clear_button(),
    });
    Some(SCRIPT.replace("\"@@HELP@@\"", &data.to_string().replace('<', "\\u003c")))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// React's `HelpPage` cases (`tools/page_parity/gen_blocks_help.tsx`): byte-equal.
    #[test]
    fn help_is_the_react_page() {
        let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/blocks_help_cases.json")).unwrap();
        assert!(cases.len() >= 10);
        for c in &cases {
            let data = &c["data"];
            let entries: Vec<Item> = serde_json::from_value(data["entries"].clone()).unwrap();
            let items = if entries.is_empty() { starter(&serde_json::from_value(data["facts"].clone()).unwrap()) } else { entries };
            let query = c["tab"].as_str().map(|t| format!("tab={t}"));
            let view = View {
                contact_tab: tab_is_contact(query.as_deref()),
                style: branding_style(&c["branding"]),
                contact: serde_json::from_value(data["contact"].clone()).unwrap(),
                items,
            };
            assert_eq!(main_html(&view), c["html"].as_str().unwrap(), "{}", c["name"]);
        }
    }

    #[test]
    fn tab_reads_one_contact_only() {
        assert!(tab_is_contact(Some("tab=contact")));
        assert!(tab_is_contact(Some("x=1&tab=contact")));
        assert!(!tab_is_contact(Some("tab=contact&tab=contact")));
        assert!(!tab_is_contact(Some("tab=Contact")));
        assert!(!tab_is_contact(None));
    }

    #[test]
    fn whatsapp_link_needs_ten_digits() {
        assert_eq!(whatsapp(Some("+91 98765 43210")).as_deref(), Some("https://wa.me/919876543210"));
        assert_eq!(whatsapp(Some("98765 43210")).as_deref(), Some("https://wa.me/919876543210"));
        assert_eq!(whatsapp(Some("12345")), None);
        assert_eq!(whatsapp(None), None);
    }

    #[test]
    fn branding_follows_the_theme_until_picked() {
        let theme = serde_json::json!({ "lightScheme": "b", "schemes": [{ "id": "a", "button": "#111111" }, { "id": "b", "button": "#6C3BAA" }] });
        let b = look_branding(&serde_json::json!({}), &theme).unwrap();
        assert_eq!(b["accent"], "#6C3BAA");
        assert_eq!(b["button"], "#6C3BAA");
        // A stock colour counts as not picked; a picked one stays.
        let prefs = serde_json::json!({ "checkout": { "branding": { "accent": "#171717", "button": "#FF0000" } } });
        let b = look_branding(&prefs, &theme).unwrap();
        assert_eq!((b["accent"].as_str(), b["button"].as_str()), (Some("#6C3BAA"), Some("#FF0000")));
        // Both picked: the theme is never read.
        let prefs = serde_json::json!({ "checkout": { "branding": { "accent": "#00FF00", "button": "#FF0000" } } });
        assert_eq!(look_branding(&prefs, &Json::Null).unwrap()["accent"], "#00FF00");
        // A value the schema refuses hands back.
        let prefs = serde_json::json!({ "checkout": { "branding": { "font": "comic-sans" } } });
        assert_eq!(look_branding(&prefs, &theme), Err("help:branding"));
        assert_eq!(look_branding(&serde_json::json!({}), &serde_json::json!({})), Err("help:theme-colour"));
    }

    #[test]
    fn return_facts_default_and_refuse() {
        let (r, w, c, a) = return_facts(&Json::Null).unwrap();
        assert!(r.open && r.window_days == 7 && !w.on && w.length == 12 && w.unit == "months" && !c && !a);
        assert!(return_facts(&serde_json::json!({ "windowDays": 0 })).is_none());
        assert!(return_facts(&serde_json::json!({ "warranty": { "unit": "weeks" } })).is_none());
    }

    #[test]
    fn script_carries_the_questions() {
        let v = View { contact_tab: false, style: String::new(), contact: Contact::default(), items: vec![Item { id: "a".into(), topic: None, question: "</script>?".into(), answer: "x".into() }] };
        let js = script(&v).unwrap();
        assert!(!js.contains("</script>") && !js.contains("@@HELP@@"));
        assert!(script(&View { contact_tab: true, ..v }).is_none());
    }
}
