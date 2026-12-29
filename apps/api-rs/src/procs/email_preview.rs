//! Settings → Notifications previews: `notifications.preview` and `notifications.previewBranding`
//! (packages/api/src/services/notifications.service.ts `previewMessage`, `previewEmailBranding`).
//!
//! The store emails are React Email (TSX in packages/notifications), not MJML. A preview is one of
//! them filled with the sample order, so the words never change; only the store's look and name
//! and the sample's dates do. `tools/render_preview_emails.ts` renders every message with the TS
//! `renderEmail` and placeholders for those values, cuts out the parts the store's look changes
//! (header, help box, footer, social icons) and proves, for several stores, that the fill-in below
//! gives the same bytes as a real render. The results are `emails/preview_shell.json` and
//! `emails/preview_templates.json`; `assemble` here is the Rust copy of that script's `assemble`.
//!
//! Hands back to TS (before the design-preview rate limit counts a hit): a message the script
//! marked unsupported (the three team reports, which have their own layout), a saved design for
//! the message (Edit design draws it from blocks), a live theme imported from Shopify (its header
//! logo is read from the Liquid bundle), a logo only in the checkout branding, a theme or saved
//! branding Rust cannot read the same way, a logo width that is not a whole number.
use chrono::{DateTime, Datelike, Utc};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::OnceLock;

use super::{query_c, query_opt_c, In, R};
use crate::redis::Reply;
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;

fn fb(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

// ---- templates ----

#[derive(Deserialize)]
struct Shell {
    prefix: String,
    suffix: String,
    header: HashMap<String, String>,
    help: HashMap<String, String>,
    footer: HashMap<String, String>,
    #[serde(rename = "socialRow")]
    social_row: String,
    #[serde(rename = "socialImg")]
    social_img: String,
    #[serde(rename = "socialSpan")]
    social_span: String,
}

#[derive(Deserialize)]
struct Tpl {
    /// The sample's own store name, used when the store has none.
    store: String,
    /// The sample's address, shown when the store look has none.
    address: Option<String>,
    internal: bool,
    note: String,
    subject: String,
    text: String,
    whatsapp: String,
    /// The card title with placeholders, when it holds any: its size depends on its length.
    heading: Option<String>,
    bodies: Vec<String>,
    variants: HashMap<String, usize>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Entry {
    Tpl(Tpl),
    Unsupported {
        #[allow(dead_code)]
        unsupported: String,
    },
}

fn shell() -> Option<&'static Shell> {
    static S: OnceLock<Option<Shell>> = OnceLock::new();
    S.get_or_init(|| serde_json::from_str(include_str!("emails/preview_shell.json")).ok()).as_ref()
}

fn templates() -> Option<&'static HashMap<String, Entry>> {
    static T: OnceLock<Option<HashMap<String, Entry>>> = OnceLock::new();
    T.get_or_init(|| serde_json::from_str(include_str!("emails/preview_templates.json")).ok()).as_ref()
}

fn template(id: &str) -> R<&'static Tpl> {
    match templates().and_then(|t| t.get(id)) {
        Some(Entry::Tpl(t)) => Ok(t),
        Some(Entry::Unsupported { .. }) => Err(fb(format!("{id}: preview not prepared for Rust (team report or own layout)"))),
        None => Err(fb(format!("{id}: no preview template"))),
    }
}

/// Puts each `__KNAME__` in `tpl` with its value from `vals` in one pass (a value is never read
/// again); an unknown name stays as it is. Same as the script's `/__K([A-Z0-9]+)__/g` replace.
fn fill(tpl: &str, vals: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(tpl.len() + 512);
    let mut rest = tpl;
    while let Some(at) = rest.find("__K") {
        out.push_str(&rest[..at]);
        let after = &rest[at + 3..];
        let n = after.bytes().take_while(|b| b.is_ascii_uppercase() || b.is_ascii_digit()).count();
        if n > 0 && after[n..].starts_with("__") {
            let key = &after[..n];
            match vals.iter().find(|(k, _)| *k == key) {
                Some((_, v)) => out.push_str(v),
                None => out.push_str(&rest[at..at + 3 + n + 2]),
            }
            rest = &after[n + 2..];
        } else {
            out.push_str("__K");
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

/// React's text and attribute escaping (`escapeTextForBrowser`).
fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&#x27;"),
            _ => o.push(c),
        }
    }
    o
}

/// `@react-email/preview` pads the hidden preview line with these to 150 UTF-16 units.
const PAD: &str = "\u{A0}\u{200C}\u{200B}\u{200D}\u{200E}\u{200F}\u{FEFF}";

/// The preview line: cut to 150 UTF-16 units (JS `substring`), escaped, padded.
fn preview_html(raw: &str) -> String {
    let mut text = String::new();
    let mut units = 0usize;
    for c in raw.chars() {
        let n = c.len_utf16();
        if units + n > 150 {
            break;
        }
        units += n;
        text.push(c);
    }
    let mut out = esc(&text);
    if units < 150 {
        out.push_str("<div>");
        out.push_str(&PAD.repeat(150 - units));
        out.push_str("</div>");
    }
    out
}

const BIG: &str = "font-size:40px;line-height:46px";
const SMALL: &str = "font-size:34px;line-height:40px";
const SHORT: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
const LONG: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS: i64 = 86_400_000;
const IST_MS: i64 = 19_800_000;

/// `sampleTemplateDataFor`'s dates: `formatInZone(now + days, { day, month, year }, en-GB)` in
/// the store zone (Asia/Kolkata), e.g. "3 Sept 2026" or "30 November 2026".
fn date_label(now_ms: i64, days: i64, long: bool) -> String {
    let at = DateTime::<Utc>::from_timestamp_millis(now_ms + days * DAY_MS + IST_MS).unwrap_or_default();
    let d = at.date_naive();
    let m = d.month0() as usize;
    format!("{} {} {}", d.day(), if long { LONG[m] } else { SHORT[m] }, d.year())
}

/// (token, days ahead, long month): the script's `DATES`.
const DATES: [(&str, i64, bool); 6] = [("D7", 7, false), ("D2", 2, false), ("D365", 365, false), ("D30L", 30, true), ("D5", 5, false), ("D14", 14, false)];

fn luminance(hex: &str) -> f64 {
    let n = u32::from_str_radix(&hex[1..], 16).unwrap_or(0);
    let ch = |v: u32| {
        let c = v as f64 / 255.0;
        if c <= 0.03928 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255)
}

fn is_hex6(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// `accentColour`: the store's colour for highlights, purple when it has none or it is too light.
fn accent(colour: Option<&str>) -> String {
    let c = colour.filter(|c| is_hex6(c)).unwrap_or("#6d28d9");
    if luminance(c) > 0.6 {
        "#6d28d9".into()
    } else {
        c.into()
    }
}

fn wa_digits(phone: Option<&str>) -> String {
    phone.unwrap_or_default().chars().filter(|c| c.is_ascii_digit()).collect()
}

fn is_http(url: &str) -> bool {
    let low = |n: usize| url.get(..n).map(|p| p.to_ascii_lowercase());
    low(7).as_deref() == Some("http://") || low(8).as_deref() == Some("https://")
}

/// The footer's socials (`socialLinks`): http(s) links, WhatsApp from the support number when
/// not listed, in the Figma order (stable), at most six.
fn socials(b: &Brand) -> Vec<(String, String)> {
    const ORDER: [&str; 5] = ["instagram", "youtube", "whatsapp", "x", "twitter"];
    let mut all: Vec<(String, String)> = b.social.iter().filter(|(_, u)| is_http(u)).cloned().collect();
    let digits = wa_digits(b.phone.as_deref());
    if digits.len() >= 8 && !all.iter().any(|(p, _)| p == "whatsapp") {
        all.push(("whatsapp".into(), format!("https://wa.me/{digits}")));
    }
    all.sort_by_key(|(p, _)| ORDER.iter().position(|o| o == p).unwrap_or(ORDER.len()));
    all.truncate(6);
    all
}

fn icon(platform: &str) -> Option<&'static str> {
    match platform {
        "instagram" => Some("instagram"),
        "youtube" => Some("youtube"),
        "whatsapp" => Some("whatsapp"),
        "x" | "twitter" => Some("x"),
        _ => None,
    }
}

/// `platform.slice(0, 2).toUpperCase()` (two UTF-16 units).
fn letters(platform: &str) -> String {
    let mut s = String::new();
    let mut units = 0;
    for c in platform.chars() {
        if units + c.len_utf16() > 2 {
            break;
        }
        units += c.len_utf16();
        s.push(c);
    }
    s.to_uppercase()
}

/// A store's email look (`EmailBrandInfo`), the fields the previews draw.
#[derive(Default, Clone, Debug)]
pub struct Brand {
    logo: Option<String>,
    logo_width: Option<f64>,
    colour: Option<String>,
    shop: Option<String>,
    phone: Option<String>,
    /// `Some("")` keeps the sample's address out, as `brand.address ?? storeAddress` does.
    address: Option<String>,
    social: Vec<(String, String)>,
}

pub struct Rendered {
    pub subject: String,
    pub html: String,
    pub text: String,
    pub whatsapp: String,
}

/// The message with the sample order for this store: the script's `assemble`.
fn assemble(t: &Tpl, sh: &Shell, name: &str, b: &Brand, now_ms: i64) -> R<Rendered> {
    let store = if name.is_empty() { t.store.as_str() } else { name };
    let nonempty = |o: &Option<String>| o.as_deref().filter(|s| !s.is_empty()).map(String::from);
    let shop = nonempty(&b.shop);
    let phone = nonempty(&b.phone);
    let logo = nonempty(&b.logo);
    let digits = wa_digits(phone.as_deref());
    let wa = digits.len() >= 8;
    let dates: Vec<(&str, String)> = DATES.iter().map(|(k, d, l)| (*k, date_label(now_ms, *d, *l))).collect();
    let mut raw: Vec<(&str, &str)> = vec![("STORE", store)];
    raw.extend(dates.iter().map(|(k, v)| (*k, v.as_str())));
    let escaped: Vec<(&str, String)> = raw.iter().map(|(k, v)| (*k, esc(v))).collect();
    let subject = fill(&t.subject, &raw);
    let title = match &t.heading {
        Some(h) if fill(h, &raw).encode_utf16().count() > 34 => SMALL,
        _ => BIG,
    };
    let key = format!("{}{}", u8::from(shop.is_some()), u8::from(wa));
    let body_tpl = t.variants.get(&key).and_then(|i| t.bodies.get(*i)).ok_or_else(|| fb("preview body shape missing"))?;
    let accent = accent(b.colour.as_deref());
    let shop_e = esc(shop.as_deref().unwrap_or_default());
    let phone_e = esc(phone.as_deref().unwrap_or_default());
    let mut vals: Vec<(&str, &str)> = escaped.iter().map(|(k, v)| (*k, v.as_str())).collect();
    vals.extend([("ACCENT", accent.as_str()), ("SHOP", shop_e.as_str()), ("PHONE", phone_e.as_str()), ("WADIGITS", digits.as_str()), ("TITLESTYLE", title)]);
    let body = fill(body_tpl, &vals);

    let width = b.logo_width.unwrap_or(150.0).max(60.0).min(220.0);
    if width.fract() != 0.0 {
        return Err(fb("logo width is not a whole number"));
    }
    let width = format!("{}", width as i64);
    let store_e = esc(store);
    let logo_e = esc(logo.as_deref().unwrap_or_default());
    let hkey = format!("l{}s{}m{}", u8::from(logo.is_some()), u8::from(shop.is_some()), u8::from(!t.internal));
    let header_tpl = sh.header.get(&hkey).ok_or_else(|| fb("preview header shape missing"))?;
    let header = fill(header_tpl, &[("STORE", store_e.as_str()), ("LOGO", logo_e.as_str()), ("WIDTH", width.as_str()), ("SHOP", shop_e.as_str())]);
    let help = if t.internal {
        String::new()
    } else {
        let k = if phone.is_none() { "p0" } else if wa { "p2" } else { "p1" };
        fill(sh.help.get(k).ok_or_else(|| fb("preview help shape missing"))?, &[("PHONE", phone_e.as_str()), ("WADIGITS", digits.as_str())])
    };
    let mut items = String::new();
    if !t.internal {
        for (platform, url) in socials(b) {
            let url_e = esc(&url);
            match (icon(&platform), shop.as_deref()) {
                (Some(i), Some(s)) => {
                    let src = esc(&format!("{}/email/{i}.png", s.strip_suffix('/').unwrap_or(s)));
                    items.push_str(&fill(&sh.social_img, &[("URL", url_e.as_str()), ("SRC", src.as_str()), ("ALT", esc(&platform).as_str())]));
                }
                _ => items.push_str(&fill(&sh.social_span, &[("URL", url_e.as_str()), ("LETTERS", esc(&letters(&platform)).as_str())])),
            }
        }
    }
    let row = if items.is_empty() { String::new() } else { fill(&sh.social_row, &[("ITEMS", items.as_str())]) };
    let addr = b.address.clone().or_else(|| t.address.clone()).unwrap_or_default();
    let fkey = if addr.is_empty() { "a0" } else { "a1" };
    let note = esc(&fill(&t.note, &raw));
    let footer = fill(sh.footer.get(fkey).ok_or_else(|| fb("preview footer shape missing"))?, &[("NOTE", note.as_str()), ("ADDR", esc(&addr).as_str()), ("SOCIALROW", row.as_str())]);

    let prefix = sh.prefix.split("__KPREVIEW__").collect::<Vec<_>>().join(preview_html(&subject).as_str());
    let mut html = String::with_capacity(prefix.len() + header.len() + body.len() + help.len() + footer.len() + sh.suffix.len());
    for part in [prefix.as_str(), header.as_str(), body.as_str(), help.as_str(), footer.as_str(), sh.suffix.as_str()] {
        html.push_str(part);
    }
    Ok(Rendered { subject, html, text: fill(&t.text, &raw), whatsapp: fill(&t.whatsapp, &raw) })
}

// ---- the store's look (`themeEmailBrand`, `storeEmailBrand`) ----

/// `emailImageUrl`: absolute http(s) as is, `//` as https, a site path on the shop's domain.
fn email_image_url(url: Option<&str>, shop: Option<&str>) -> Option<String> {
    let u = super::input::js_trim(url?);
    if u.is_empty() {
        return None;
    }
    if is_http(u) {
        return Some(u.to_string());
    }
    if u.starts_with("//") {
        return Some(format!("https:{u}"));
    }
    match shop {
        Some(s) if u.starts_with('/') => Some(format!("{}{u}", s.trim_end_matches('/'))),
        _ => None,
    }
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `emailFooterAddress`: the store address one line long (`StoreAddressSchema`), or None when it
/// is empty, switched off for emails or does not parse.
pub(super) fn email_footer_address(raw: Option<&Value>) -> Option<String> {
    let empty = serde_json::Map::new();
    let o = match raw {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(o)) => o,
        Some(_) => return None,
    };
    let mut parts: Vec<String> = Vec::new();
    for (k, max) in [("line1", 200), ("line2", 200), ("city", 100), ("state", 100), ("pincode", usize::MAX), ("country", 2)] {
        let v = match o.get(k) {
            None => String::new(),
            Some(Value::String(s)) => super::input::js_trim(s).to_string(),
            Some(_) => return None,
        };
        if utf16_len(&v) > max {
            return None;
        }
        if k == "pincode" && !(v.is_empty() || (v.len() == 6 && v.bytes().all(|b| b.is_ascii_digit()) && !v.starts_with('0'))) {
            return None;
        }
        if k != "country" {
            parts.push(v);
        }
    }
    match o.get("showInEmails") {
        None | Some(Value::Bool(true)) => {}
        Some(Value::Bool(false)) => return None,
        Some(_) => return None,
    }
    let line = parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(", ");
    (!line.is_empty()).then_some(line)
}

/// `themeEmailBrand`: the live theme's logo, button colour and socials with the store's contact
/// phone, address and primary domain. `need_logo` false skips the logo (a branding logo wins).
async fn theme_email_brand(ctx: &Ctx<'_>, need_logo: bool) -> R<Brand> {
    let sid = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "theme", "contact_phone", "address", "preferences" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let Some(row) = row else { return Err(fb("store row missing (TS sends the neutral look)")) };
    let legacy: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let phone: Option<String> = row.get(1);
    let address: Option<Value> = row.get(2);
    let prefs: Option<Value> = row.get(3);
    let theme = super::kit_batch6::live_theme_settings(ctx, &legacy).await?;
    let hosts = query_c(
        ctx,
        r#"select "hostname" from "store_domain" where ("store_domain"."store_id" = $1 and "store_domain"."is_primary" = true and "store_domain"."status" = 'active')"#,
        &[&sid],
    )
    .await?;
    if hosts.len() > 1 {
        return Err(fb("two primary domains (TS takes whichever comes first)"));
    }
    let shop = hosts.first().map(|r| format!("https://{}", r.get::<_, String>(0)));
    let schemes = theme["schemes"].as_array().cloned().unwrap_or_default();
    let scheme = schemes.iter().find(|c| c.get("id") == theme.get("lightScheme")).or(schemes.first());
    let colour = scheme.and_then(|s| s.get("button")).and_then(Value::as_str).map(String::from);
    let logo_width = match theme["brand"].get("logoWidth") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_f64().ok_or_else(|| fb("theme logo width is not a number"))?),
    };
    let links = theme["social"]["links"].as_array().ok_or_else(|| fb("theme without social links (TS sends the neutral look)"))?;
    let mut social = Vec::new();
    for l in links {
        match (l.get("platform").and_then(Value::as_str), l.get("url").and_then(Value::as_str)) {
            (Some(p), Some(u)) => social.push((p.to_string(), u.to_string())),
            _ => return Err(fb("theme social link that is not text")),
        }
    }
    let logo = if need_logo { store_email_logo(ctx, &theme, shop.as_deref(), prefs.as_ref()).await? } else { None };
    Ok(Brand { logo, logo_width, colour, shop, phone, address: email_footer_address(address.as_ref()), social })
}

/// `storeEmailLogo`: an imported theme's own header logo (TS), else the theme's brand logo, else
/// the checkout branding logo (TS), made absolute.
async fn store_email_logo(ctx: &Ctx<'_>, theme: &Value, shop: Option<&str>, prefs: Option<&Value>) -> R<Option<String>> {
    let imported = query_opt_c(
        ctx,
        r#"select 1 from "theme" inner join "theme_import" on "theme_import"."theme_id" = "theme"."id" where "theme"."role" = 'main' limit 1"#,
        &[],
    )
    .await?;
    if imported.is_some() {
        return Err(fb("live theme is imported (Liquid): its header logo is read in TS"));
    }
    let url = match theme["brand"].get("logo").and_then(|l| l.get("url")) {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s.as_str()),
        Some(_) => return Err(fb("theme logo url that is not text")),
    };
    if let Some(own) = email_image_url(url, shop) {
        return Ok(Some(own));
    }
    let checkout = prefs.and_then(|p| p.get("checkout")).and_then(|c| c.get("branding")).and_then(|b| b.get("logo")).and_then(|l| l.get("url"));
    if checkout.is_some_and(|u| !u.is_null()) {
        return Err(fb("logo only in the checkout branding (parseCheckoutSettings in TS)"));
    }
    Ok(None)
}

/// `savedEmailBranding` (EmailBrandingSchema.safeParse; a broken row is no branding).
async fn saved_branding(ctx: &Ctx<'_>) -> R<Option<Value>> {
    let row = query_opt_c(
        ctx,
        r#"select "design" from "email_template_design" where ("email_template_design"."store_id" = $1 and "email_template_design"."template" = '_branding')"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let Some(row) = row else { return Ok(None) };
    let raw: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    match super::zparse::safe_parse(crate::zprog!("in_notif_branding"), &raw) {
        Ok(v) => Ok(v),
        Err(w) => Err(fb(format!("saved branding: {w}"))),
    }
}

/// `applyEmailBranding`: the merchant's logo (null: none), width and colour over the theme's.
fn apply_branding(mut b: Brand, branding: &Value) -> Brand {
    if let Some(l) = branding.get("logoUrl") {
        b.logo = l.as_str().map(String::from);
    }
    if let Some(w) = branding.get("logoWidth").and_then(Value::as_f64) {
        b.logo_width = Some(w);
    }
    if let Some(c) = branding.get("colour").and_then(Value::as_str).filter(|c| !c.is_empty()) {
        b.colour = Some(c.to_string());
    }
    b
}

fn branding_has_logo(branding: Option<&Value>) -> bool {
    branding.is_some_and(|b| b.get("logoUrl").is_some())
}

// ---- shared steps ----

pub(crate) async fn store_name(ctx: &Ctx<'_>) -> R<String> {
    Ok(query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get::<_, Option<String>>(0))
        .unwrap_or_default())
}

/// A saved design (Edit design) draws the email from blocks: TS renders it.
async fn refuse_saved_design(ctx: &Ctx<'_>, id: &str) -> R<()> {
    let row = query_opt_c(
        ctx,
        r#"select 1 from "email_template_design" where ("email_template_design"."store_id" = $1 and "email_template_design"."template" = $2) limit 1"#,
        &[&ctx.scope.member.store_id, &id],
    )
    .await?;
    if row.is_some() {
        return Err(fb("saved email design (Edit design): drawn from blocks in TS"));
    }
    Ok(())
}

fn message_has_whatsapp(id: &str) -> bool {
    crate::konst!("message_catalogue")
        .as_array()
        .into_iter()
        .flatten()
        .find(|m| m["id"].as_str() == Some(id))
        .and_then(|m| m["channels"].as_array())
        .is_some_and(|c| c.iter().any(|x| x.as_str() == Some("whatsapp")))
}

fn input_id(input: &Value) -> R<String> {
    input.get("id").and_then(Value::as_str).map(String::from).ok_or_else(|| fb("input: id"))
}

static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// `${now}-<6 base36 chars>`: one sorted-set member per hit, like TS's random suffix.
fn hit_member(now: i64) -> String {
    let mut x = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed) ^ ((std::process::id() as u64) << 20) ^ (now as u64).rotate_left(23);
    let mut s = String::new();
    for _ in 0..6 {
        let d = (x % 36) as u8;
        s.push(if d < 10 { (b'0' + d) as char } else { (b'a' + d - 10) as char });
        x /= 36;
    }
    format!("{now}-{s}")
}

/// `limitOrThrow(context, 'notifications-design-preview', { limit: 120, windowMs: 60_000 })`:
/// `checkRateLimit` with the Redis store, the same sorted set TS writes. No Redis hands back.
pub(crate) async fn design_preview_limit(ctx: &Ctx<'_>) -> R<()> {
    let rd = ctx.redis.ok_or_else(|| fb("no REDIS_URL (design preview budget)"))?;
    let (limit, window) = (120i64, 60_000i64);
    let now = Utc::now().timestamp_millis();
    let key = format!("ratelimit:notifications-design-preview:{}", ctx.scope.member.store_id);
    let member = hit_member(now);
    let cmds = vec![
        vec!["ZREMRANGEBYSCORE".into(), key.clone(), "0".into(), (now - window).to_string()],
        vec!["ZADD".into(), key.clone(), now.to_string(), member],
        vec!["ZRANGE".into(), key.clone(), "0".into(), "0".into(), "WITHSCORES".into()],
        vec!["ZCARD".into(), key.clone()],
        vec!["PEXPIRE".into(), key, window.to_string()],
    ];
    let r = rd.pipeline(&cmds).await.map_err(|e| fb(format!("redis: {e}")))?;
    if r.len() != 5 || r.iter().any(|x| matches!(x, Reply::Err(_))) {
        return Err(fb("redis: bad rate limit reply"));
    }
    let int = |x: &Reply| match x {
        Reply::Int(n) => Some(*n),
        Reply::Str(Some(b)) => std::str::from_utf8(b).ok()?.trim().parse().ok(),
        _ => None,
    };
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
    Err(Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, format!("Too many tries. Try again in about {minutes} minute(s)."))))
}

/// `storeEmailBrand(tx, storeId)` as the `EmailBrandInfo` JSON the Rust renderer reads
/// (`mail_actions`): the saved Email branding over the theme's look, the store's contact email.
/// Hands back where `notifications.preview` does. `logoDarkUrl` and `onColour` are left out: only
/// the team reports draw them, and those have no design to preview.
pub(crate) async fn store_brand_json(ctx: &Ctx<'_>) -> R<Value> {
    let saved = saved_branding(ctx).await?;
    let theme = theme_email_brand(ctx, !branding_has_logo(saved.as_ref())).await?;
    let b = match &saved {
        Some(s) => apply_branding(theme, s),
        None => theme,
    };
    let email: Option<String> = query_opt_c(ctx, r#"select "contact_email" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get::<_, Option<String>>(0));
    let mut o = serde_json::Map::new();
    o.insert("logoUrl".into(), b.logo.map(Value::String).unwrap_or(Value::Null));
    if let Some(w) = b.logo_width {
        o.insert("logoWidth".into(), serde_json::json!(w));
    }
    if let Some(c) = b.colour {
        o.insert("colour".into(), Value::String(c));
    }
    o.insert("shopUrl".into(), b.shop.map(Value::String).unwrap_or(Value::Null));
    o.insert("supportEmail".into(), email.map(Value::String).unwrap_or(Value::Null));
    o.insert("supportPhone".into(), b.phone.map(Value::String).unwrap_or(Value::Null));
    o.insert("address".into(), b.address.map(Value::String).unwrap_or(Value::Null));
    o.insert("social".into(), Value::Array(b.social.into_iter().map(|(p, u)| serde_json::json!({"platform": p, "url": u})).collect()));
    Ok(Value::Object(o))
}

// ---- procedures ----

/// `notifications.preview` (`previewMessage`): the message filled with the sample order, in the
/// store's look (theme + saved Email branding). Nothing is sent.
pub async fn notifications_preview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = super::kit_writes_a::parse_in(crate::zprog!("in_email_preview"), &i)?;
    let id = input_id(&input)?;
    let t = template(&id)?;
    let sh = shell().ok_or_else(|| fb("preview shell missing"))?;
    let name = store_name(ctx).await?;
    refuse_saved_design(ctx, &id).await?;
    let saved = saved_branding(ctx).await?;
    let theme = theme_email_brand(ctx, !branding_has_logo(saved.as_ref())).await?;
    let brand = match &saved {
        Some(b) => apply_branding(theme, b),
        None => theme,
    };
    let r = assemble(t, sh, &name, &brand, Utc::now().timestamp_millis())?;
    let whatsapp = if message_has_whatsapp(&id) { V::S(r.whatsapp) } else { V::Null };
    Ok(V::obj().set("subject", r.subject).set("html", r.html).set("text", r.text).set("whatsapp", whatsapp).build())
}

/// `notifications.previewBranding` (`previewEmailBranding`): one email with Email branding not
/// saved yet (over the theme's look, not the saved branding). Nothing is saved.
pub async fn notifications_preview_branding(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = super::kit_writes_a::parse_in(crate::zprog!("in_email_preview_branding"), &i)?;
    let id = input_id(&input)?;
    let branding = input.get("branding").cloned().unwrap_or(Value::Null);
    let t = template(&id)?;
    let sh = shell().ok_or_else(|| fb("preview shell missing"))?;
    // Everything that could hand back is read before the rate limit counts a hit.
    let name = store_name(ctx).await?;
    refuse_saved_design(ctx, &id).await?;
    let theme = theme_email_brand(ctx, !branding_has_logo(Some(&branding))).await?;
    let brand = apply_branding(theme, &branding);
    let now = Utc::now().timestamp_millis();
    let r = assemble(t, sh, &name, &brand, now)?;
    design_preview_limit(ctx).await?;
    Ok(V::obj().set("subject", r.subject).set("html", r.html).build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn templates_load() {
        assert!(shell().is_some(), "preview_shell.json parses");
        let t = templates().expect("preview_templates.json parses");
        assert!(matches!(t.get("order_placed"), Some(Entry::Tpl(_))));
        assert!(matches!(t.get("staff_daily_summary"), Some(Entry::Unsupported { .. })));
    }

    #[test]
    fn fill_is_one_pass() {
        assert_eq!(fill("a__KSTORE__b__KNOPE__c__K_x", &[("STORE", "__KNOPE__")]), "a__KNOPE__b__KNOPE__c__K_x");
        assert_eq!(fill("__K__KSTORE__", &[("STORE", "s")]), "__Ks");
    }

    #[test]
    fn dates_read_like_en_gb() {
        // 2026-09-02T20:00:00Z is 3 Sept in India.
        let at = DateTime::parse_from_rfc3339("2026-09-02T20:00:00Z").unwrap().timestamp_millis();
        assert_eq!(date_label(at, 0, false), "3 Sept 2026");
        assert_eq!(date_label(at, 30, true), "3 October 2026");
    }

    #[test]
    fn accent_and_socials() {
        assert_eq!(accent(Some("#f0f0f0")), "#6d28d9");
        assert_eq!(accent(Some("#123456")), "#123456");
        assert_eq!(accent(Some("red")), "#6d28d9");
        let b = Brand {
            phone: Some("+91 98765 43210".into()),
            social: vec![("x".into(), "https://x".into()), ("pinterest".into(), "ftp://p".into()), ("instagram".into(), "HTTPS://i".into())],
            ..Brand::default()
        };
        let s: Vec<String> = socials(&b).into_iter().map(|(p, _)| p).collect();
        assert_eq!(s, ["instagram", "whatsapp", "x"]);
        assert_eq!(letters("über"), "ÜB");
    }

    #[test]
    fn address_line() {
        let v = serde_json::json!({ "line1": " 12 MG Road ", "city": "Pune", "pincode": "411001" });
        assert_eq!(email_footer_address(Some(&v)).as_deref(), Some("12 MG Road, Pune, 411001"));
        let off = serde_json::json!({ "line1": "x", "showInEmails": false });
        assert_eq!(email_footer_address(Some(&off)), None);
        assert_eq!(email_footer_address(Some(&serde_json::json!({ "pincode": "012345" }))), None);
    }
}
