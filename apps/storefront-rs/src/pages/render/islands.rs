//! The island apps of a plain HTML page, as `renderPlainPage` (plain-html/render.ts) reads them
//! and `islandScript` (plain-html/islands.ts) writes them: the Inbox chat button and its module
//! (`inboxLauncherOf`, `chat-launcher.ts`), Chatwoot (`chatwootChatFor`), the Pixels app
//! (`storePixels`), Umami (`umamiTrackerOf`) and the market pop-up. The module files themselves
//! stay Next's (`/api/islands/<name>.js`); their versioned addresses and every fixed string come
//! from `generated/island-apps.json` and `generated/island-constants.json` (`gen_static.ts`).
//!
//! Two cases Rust hands back to Next instead of drawing (Next's plain route draws them):
//! - `chatwoot-identity`: Chatwoot set to identify a signed-in shopper needs the inbox's HMAC
//!   secret decrypted (`readSecret`) and their order facts (`loadCustomerFacts`).
//! - `experiments`: a shopper GrowthBook may assign (the app installed, the test marker set, a
//!   yes to analytics) needs the GrowthBook evaluator (`requestExperiments`).

use crate::pages::data::db::Tx;
use crate::AnyErr;
use regex::Regex;
use serde_json::Value as Json;
use std::sync::OnceLock;

const APPS: &str = include_str!("generated/island-apps.json");
const CONSTANTS: &str = include_str!("generated/island-constants.json");
const STORE_MARK: &str = "@@RS_STORE@@";
const BASE_MARK: &str = "\"@@RS_BASE@@\"";

fn apps_json() -> &'static Json {
    static J: OnceLock<Json> = OnceLock::new();
    J.get_or_init(|| serde_json::from_str(APPS).expect("island-apps.json"))
}

fn constant(key: &str) -> &'static str {
    static J: OnceLock<Json> = OnceLock::new();
    J.get_or_init(|| serde_json::from_str(CONSTANTS).expect("island-constants.json")).get(key).and_then(Json::as_str).unwrap_or("")
}

fn js(v: &str) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into())
}

fn escape_html(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// `parseAppsSettings`: the install list and per-app settings; defaults when the shape is off.
pub struct Apps {
    pub installed: Vec<String>,
    settings: serde_json::Map<String, Json>,
}

impl Apps {
    pub fn parse(raw: Option<&Json>) -> Apps {
        let empty = Apps { installed: vec![], settings: Default::default() };
        let Some(Json::Object(o)) = raw else { return empty };
        let installed = match o.get("installed") {
            None => vec![],
            Some(Json::Array(list)) => {
                let names: Option<Vec<String>> = list.iter().map(|v| v.as_str().filter(|s| !s.is_empty()).map(str::to_string)).collect();
                match names {
                    Some(n) => n,
                    None => return empty,
                }
            }
            Some(_) => return empty,
        };
        let settings = match o.get("settings") {
            None => Default::default(),
            Some(Json::Object(s)) => s.clone(),
            Some(_) => return empty,
        };
        Apps { installed, settings }
    }

    pub fn has(&self, id: &str) -> bool {
        self.installed.iter().any(|a| a == id)
    }

    fn settings_of(&self, id: &str) -> Option<&Json> {
        self.settings.get(id)
    }

    /// The Cart drawer app's sticky cart button is on (`cartUpsellSettings(...).sticky.enabled`,
    /// with the app installed): React draws it, so such a page goes to Next.
    pub fn cart_sticky_on(&self) -> bool {
        self.has("cart-upsell") && self.settings_of("cart-upsell").and_then(|s| s.pointer("/sticky/enabled")) == Some(&Json::Bool(true))
    }
}

/// `InboxWidget`: the chat button's look.
#[derive(Clone, Debug, PartialEq)]
pub struct InboxWidget {
    pub enabled: bool,
    pub background: String,
    pub text_colour: String,
    pub invert_activator: bool,
    pub activator_icon: String,
    pub activator_label: String,
    pub horizontal: String,
    pub vertical: String,
    pub inherit_font: bool,
    pub activator_font_size: i64,
    pub border_radius: i64,
}

/// JS `String.prototype.trim` (white space and line terminators, BOM included).
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `parseInboxWidget`: each field on its own, a broken one falls back to its default.
fn parse_inbox_widget(raw: Option<&Json>) -> InboxWidget {
    static COLOUR: OnceLock<Regex> = OnceLock::new();
    let colour_re = COLOUR.get_or_init(|| Regex::new(r"^(#[0-9a-fA-F]{6})?$").unwrap());
    let o = raw.and_then(Json::as_object);
    let get = |k: &str| o.and_then(|o| o.get(k));
    let boolean = |k: &str, d: bool| match get(k) {
        Some(Json::Bool(b)) => *b,
        _ => d,
    };
    let colour = |k: &str| match get(k) {
        Some(Json::String(s)) if colour_re.is_match(js_trim(s)) => js_trim(s).to_string(),
        _ => String::new(),
    };
    let choice = |k: &str, list: &[&str], d: &str| match get(k) {
        Some(Json::String(s)) if list.contains(&s.as_str()) => s.clone(),
        _ => d.to_string(),
    };
    let int = |k: &str, lo: i64, hi: i64, d: i64| match get(k) {
        Some(Json::Number(n)) => n
            .as_i64()
            .or_else(|| n.as_f64().filter(|f| f.fract() == 0.0 && f.abs() < 9e15).map(|f| f as i64))
            .filter(|v| (lo..=hi).contains(v))
            .unwrap_or(d),
        _ => d,
    };
    let label = match get("activatorLabel") {
        Some(Json::String(s)) if js_trim(s).encode_utf16().count() <= 24 => js_trim(s).to_string(),
        _ => String::new(),
    };
    InboxWidget {
        enabled: boolean("enabled", true),
        background: colour("background"),
        text_colour: colour("textColour"),
        invert_activator: boolean("invertActivator", false),
        activator_icon: choice("activatorIcon", &["chat", "bubble", "help", "none"], "chat"),
        activator_label: label,
        horizontal: choice("horizontal", &["left", "center", "right"], "right"),
        vertical: choice("vertical", &["lowest", "higher", "highest"], "lowest"),
        inherit_font: boolean("inheritFont", true),
        activator_font_size: int("activatorFontSize", 12, 20, 15),
        border_radius: int("borderRadius", 0, 32, 24),
    }
}

/// `inboxLauncherOf`: the chat button when the Inbox app is installed and its chat is on.
pub fn inbox_launcher(apps: &Apps) -> Option<InboxWidget> {
    if !apps.has("inbox") {
        return None;
    }
    let raw = apps.settings_of("inbox").filter(|v| v.is_object() && !v.is_array());
    let w = parse_inbox_widget(raw.and_then(|r| r.get("widget")));
    w.enabled.then_some(w)
}

fn launcher() -> &'static Json {
    &apps_json()["launcher"]
}

fn lstr(key: &str) -> &'static str {
    launcher().get(key).and_then(Json::as_str).unwrap_or("")
}

/// `ChatIcon` as a string (`icon` in chat-launcher.ts).
fn icon(kind: &str, cls: &str) -> String {
    let paths: String = launcher()["icons"][kind]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Json::as_str)
        .map(|d| format!("<path d=\"{d}\"></path>"))
        .collect();
    format!("<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" class=\"{cls}\">{paths}</svg>")
}

/// JS number to string for `n / 16` (the rem sizes).
fn rem(n: i64) -> String {
    let v = n as f64 / 16.0;
    if v.fract() == 0.0 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

/// `baseBottom`.
fn base_bottom(w: &InboxWidget) -> String {
    format!("{} + env(safe-area-inset-bottom)", launcher()["bottom"][w.vertical.as_str()].as_str().unwrap_or(""))
}

/// `css` in chat-launcher.ts.
fn css(w: &InboxWidget) -> String {
    let bg = if w.background.is_empty() { "var(--btn-bg, var(--color-ink, CanvasText))".to_string() } else { w.background.clone() };
    let fg = if w.text_colour.is_empty() { "var(--btn-text, var(--color-bg, Canvas))".to_string() } else { w.text_colour.clone() };
    let (fill, ink) = if w.invert_activator {
        (
            if w.text_colour.is_empty() { "var(--color-bg, Canvas)".to_string() } else { w.text_colour.clone() },
            if w.background.is_empty() { "var(--btn-bg, var(--color-ink, CanvasText))".to_string() } else { w.background.clone() },
        )
    } else {
        (bg, fg)
    };
    let side = match w.horizontal.as_str() {
        "left" => "left:1rem!important;",
        "center" => "left:50%!important;transform:translateX(-50%)!important;",
        _ => "right:1rem!important;",
    };
    let frame_side = match w.horizontal.as_str() {
        "left" => "left:1rem;",
        "center" => "left:50%;translate:-50% 0;",
        _ => "right:1rem;",
    };
    let dock_side = if w.horizontal == "left" { "left:0;" } else { "right:0;" };
    let bottom = format!("calc(var(--wc-chat-bottom, {}))", base_bottom(w));
    let radius = format!("{}rem", rem(w.border_radius));
    let font = if w.inherit_font { lstr("fontInherit") } else { lstr("fontSystem") };
    let pad = if !w.activator_label.is_empty() || w.activator_icon == "none" { "1.25rem" } else { "0" };
    let edge = lstr("phoneEdge");
    let phone_side = match w.horizontal.as_str() {
        "left" => format!("left:calc({edge} + env(safe-area-inset-left))!important;"),
        "right" => format!("right:calc({edge} + env(safe-area-inset-right))!important;"),
        _ => String::new(),
    };
    let phone_label = if w.activator_icon == "none" {
        ""
    } else {
        "#wc-chat:has(.wc-chat-label){padding:0!important;width:3rem!important}#wc-chat .wc-chat-label>span{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip-path:inset(50%)!important;white-space:nowrap!important}"
    };
    [
        format!("#wc-chat{{all:initial;position:fixed!important;z-index:999!important;bottom:{bottom}!important;{side}display:flex!important;align-items:center!important;justify-content:center!important;gap:0.5rem!important;box-sizing:border-box!important;height:3.5rem!important;min-width:3.5rem!important;padding:0 {pad}!important;margin:0!important;border:0!important;border-radius:9999px!important;background:{fill}!important;color:{ink}!important;font-family:{font}!important;font-size:{}rem!important;font-weight:500!important;line-height:1!important;letter-spacing:normal!important;text-transform:none!important;cursor:pointer!important;touch-action:manipulation!important;box-shadow:0 0 0 1px rgb(0 0 0/0.06),0 8px 24px rgb(0 0 0/0.16)!important;transition:scale 160ms ease-out,opacity 160ms ease-out!important;-webkit-tap-highlight-color:transparent}}", rem(w.activator_font_size)),
        "#wc-chat:active{scale:0.96}".into(),
        "#wc-chat:focus-visible{outline:2px solid currentColor!important;outline-offset:3px!important}".into(),
        "#wc-chat svg{display:block!important;width:1.5rem!important;height:1.5rem!important;margin:0!important;fill:none!important;stroke:currentColor!important;flex:none!important;transition:opacity 200ms ease-out,rotate 200ms ease-out,scale 200ms ease-out!important}".into(),
        "#wc-chat .wc-chat-label svg{width:1.25rem!important;height:1.25rem!important}".into(),
        "#wc-chat .wc-chat-icons{position:relative!important;display:grid!important;width:1.5rem!important;height:1.5rem!important;place-items:center!important}".into(),
        "#wc-chat .wc-chat-icons svg{position:absolute!important;inset:0!important}".into(),
        "#wc-chat .wc-chat-chevron{opacity:0!important}".into(),
        "#wc-chat.is-open .wc-chat-chevron{opacity:1!important}".into(),
        "#wc-chat.is-open .wc-chat-main{opacity:0!important}".into(),
        "#wc-chat.is-open .wc-chat-label{display:none!important}".into(),
        "#wc-chat.is-open:has(.wc-chat-label){padding:0!important;width:3.5rem!important}".into(),
        "#wc-chat .wc-chat-icons-open{display:none!important}".into(),
        "#wc-chat.is-open .wc-chat-icons-open{display:grid!important}".into(),
        "@media (prefers-reduced-motion:no-preference){#wc-chat.is-open .wc-chat-main{rotate:-20deg;scale:0.9}#wc-chat:not(.is-open) .wc-chat-chevron{rotate:20deg;scale:0.9}}".into(),
        "#wc-chat:is(.is-covered,.is-tucked):not(.is-open){visibility:hidden!important;opacity:0!important;pointer-events:none!important}".into(),
        format!("@media {}{{:root{{--wc-chat-edge:{edge}}}#wc-chat{{height:3rem!important;min-width:3rem!important;{phone_side}}}#wc-chat svg,#wc-chat .wc-chat-icons{{width:1.25rem!important;height:1.25rem!important}}{phone_label}}}", lstr("phoneQuery")),
        "#wc-chat .wc-chat-badge{position:absolute!important;top:-0.25rem!important;right:-0.25rem!important;display:flex!important;align-items:center!important;justify-content:center!important;height:1.25rem!important;min-width:1.25rem!important;padding:0 0.375rem!important;box-sizing:border-box!important;border-radius:9999px!important;background:var(--color-bg,Canvas)!important;color:var(--color-ink,CanvasText)!important;font-size:0.6875rem!important;font-weight:600!important;font-variant-numeric:tabular-nums!important;box-shadow:0 0 0 1px rgb(0 0 0/0.08)!important}".into(),
        "#wc-chat .wc-chat-badge[hidden],#wc-chat.is-open .wc-chat-badge{display:none!important}".into(),
        "#wc-chat-frame{position:fixed!important;z-index:2147483000!important;border:0!important;margin:0!important;padding:0!important;max-width:none!important;background:transparent!important;color-scheme:normal;inset:0;width:100%;height:100%;opacity:1;visibility:visible;transition:opacity 220ms ease-out,translate 220ms ease-out,scale 220ms ease-out,visibility 220ms}".into(),
        "#wc-chat-frame:not(.is-open){opacity:0;visibility:hidden;pointer-events:none;transition-duration:160ms}".into(),
        "@media (prefers-reduced-motion:no-preference){#wc-chat-frame:not(.is-open){translate:0 100%}}".into(),
        format!("@media (min-width:40rem){{#wc-chat-frame[data-mode=\"float\"]{{inset:auto;bottom:calc({bottom} + 4.25rem);{frame_side}width:25rem;height:min(41rem,calc(100dvh - {bottom} - 4.25rem - 1rem));border-radius:{radius}!important;box-shadow:0 0 0 1px rgb(0 0 0/0.06),0 12px 32px rgb(0 0 0/0.12),0 2px 6px rgb(0 0 0/0.06)!important}}"),
        format!("#wc-chat-frame[data-mode=\"docked\"]{{inset:0 auto;{dock_side}width:26rem;height:100%}}}}"),
        "@media (min-width:40rem) and (prefers-reduced-motion:no-preference){#wc-chat-frame[data-mode=\"float\"]:not(.is-open){translate:0 0.5rem;scale:0.96}}".into(),
        "@media (max-width:39.99rem){#wc-chat.is-open{display:none!important}}".into(),
    ]
    .concat()
}

/// `chatLauncherHtml`: the button and its scoped CSS, for the end of `<body>`.
pub fn chat_launcher_html(w: &InboxWidget) -> String {
    let label = if !w.activator_label.is_empty() {
        w.activator_label.clone()
    } else if w.activator_icon == "none" {
        lstr("label").to_string()
    } else {
        String::new()
    };
    let glyph = if w.activator_icon == "none" { String::new() } else { icon(&w.activator_icon, "wc-chat-main") };
    let inner = if label.is_empty() {
        format!("<span class=\"wc-chat-icons\">{glyph}{}</span>", icon("chevronDown", "wc-chat-chevron"))
    } else {
        format!(
            "<span class=\"wc-chat-label\" style=\"display:contents\">{glyph}<span>{}</span></span><span class=\"wc-chat-icons wc-chat-icons-open\">{}</span>",
            escape_html(&label),
            icon("chevronDown", "wc-chat-chevron")
        )
    };
    format!(
        "<style>{}</style><button type=\"button\" id=\"wc-chat\" {} aria-label=\"{}\" aria-expanded=\"false\">{inner}<span class=\"wc-chat-badge\" hidden></span></button>",
        css(w),
        lstr("root"),
        escape_html(lstr("open"))
    )
}

/// `chatModuleSpec(w, storeName)` as `JSON.stringify` writes it.
pub fn chat_spec(w: &InboxWidget, store_name: &str) -> String {
    let spec = apps_json()["chatSpec"].as_str().unwrap_or("null");
    let name = js(store_name);
    spec.replacen(STORE_MARK, &name[1..name.len() - 1], 1).replacen(BASE_MARK, &js(&base_bottom(w)), 1)
}

/// `new URL(...)` for a pasted address, then the app's own trimming (`normaliseUmamiUrl`,
/// `normaliseChatwootUrl`): origin plus path without a trailing slash; `cloud` when the host is
/// one of the app's cloud hosts.
fn normalise_url(input: &str, cloud_hosts: &[&str], cloud: &str, trim: &Regex) -> Option<String> {
    static SCHEME: OnceLock<Regex> = OnceLock::new();
    let value = js_trim(input);
    if value.is_empty() {
        return None;
    }
    let has_scheme = SCHEME.get_or_init(|| Regex::new(r"(?i)^[a-z][a-z0-9+.-]*:").unwrap()).is_match(value);
    let url = url::Url::parse(&if has_scheme { value.to_string() } else { format!("https://{value}") }).ok()?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return None;
    }
    if !url.username().is_empty() || url.password().is_some_and(|p| !p.is_empty()) {
        return None;
    }
    if url.host_str().is_some_and(|h| cloud_hosts.contains(&h)) {
        return Some(cloud.to_string());
    }
    let path = trim.replace(url.path(), "");
    Some(format!("{}{}", url.origin().ascii_serialization(), path.trim_end_matches('/')))
}

/// `umamiTrackerOf`: `{src, websiteId, waitForConsent}` as JSON, or None.
pub fn umami(apps: &Apps) -> Option<String> {
    static TRIM: OnceLock<Regex> = OnceLock::new();
    static ID: OnceLock<Regex> = OnceLock::new();
    if !apps.has("umami") {
        return None;
    }
    let raw = apps.settings_of("umami");
    // `parseUmamiSettings`: the whole entry or the defaults (which have no address).
    let o = match raw {
        None | Some(Json::Null) => return None,
        Some(Json::Object(o)) => o,
        Some(_) => return None,
    };
    let text = |k: &str| -> Option<&str> {
        match o.get(k) {
            None => Some(""),
            Some(Json::String(s)) => Some(s),
            Some(_) => None,
        }
    };
    let (url, website, _key) = (text("url")?, text("websiteId")?, text("apiKey")?);
    let wait = match o.get("waitForConsent") {
        None => true,
        Some(Json::Bool(b)) => *b,
        Some(_) => return None,
    };
    const CLOUD: [&str; 3] = ["umami.is", "cloud.umami.is", "api.umami.is"];
    let trim = TRIM.get_or_init(|| Regex::new(r"/(script\.js|websites(/.*)?|dashboard(/.*)?|login|settings(/.*)?)$").unwrap());
    let base = normalise_url(url, &CLOUD, "https://cloud.umami.is", trim)?;
    if !ID.get_or_init(|| Regex::new(r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$").unwrap()).is_match(website) {
        return None;
    }
    let cloud = url::Url::parse(&base).ok().and_then(|u| u.host_str().map(|h| CLOUD.contains(&h))).unwrap_or(false);
    let src = if cloud { "https://cloud.umami.is/script.js".to_string() } else { format!("{}/script.js", base.trim_end_matches('/')) };
    Some(format!("{{\"src\":{},\"websiteId\":{},\"waitForConsent\":{wait}}}", js(&src), js(&website.to_lowercase())))
}

/// The Chatwoot app's widget (`chatwootWidgetOf`) and whether a signed-in shopper would be
/// identified (`identifyShoppers` with an HMAC token saved).
pub struct Chatwoot {
    pub base_url: String,
    pub website_token: String,
    pub consent: String,
    pub identifies: bool,
}

pub fn chatwoot(apps: &Apps) -> Option<Chatwoot> {
    static TRIM: OnceLock<Regex> = OnceLock::new();
    static TOKEN: OnceLock<Regex> = OnceLock::new();
    if !apps.has("chatwoot") {
        return None;
    }
    let o = match apps.settings_of("chatwoot") {
        Some(Json::Object(o)) => o,
        _ => return None,
    };
    let text = |k: &str| -> Option<&str> {
        match o.get(k) {
            None => Some(""),
            Some(Json::String(s)) => Some(s),
            Some(_) => None,
        }
    };
    let flag = |k: &str| -> Option<bool> {
        match o.get(k) {
            None => Some(true),
            Some(Json::Bool(b)) => Some(*b),
            Some(_) => None,
        }
    };
    // `parseChatwootSettings`: one broken field and the whole entry is the defaults (no chat).
    let (base, _account, _api, token, hmac) = (text("baseUrl")?, text("accountId")?, text("apiToken")?, text("websiteToken")?, text("hmacToken")?);
    let identify = flag("identifyShoppers")?;
    flag("syncContacts")?;
    let consent = match o.get("consent") {
        None => "necessary",
        Some(Json::String(s)) if ["necessary", "analytics", "marketing"].contains(&s.as_str()) => s.as_str(),
        Some(_) => return None,
    };
    const CLOUD: [&str; 3] = ["chatwoot.com", "www.chatwoot.com", "app.chatwoot.com"];
    let trim = TRIM.get_or_init(|| Regex::new(r"/(app|packs|widget|api)(/.*)?$").unwrap());
    let base_url = normalise_url(base, &CLOUD, "https://app.chatwoot.com", trim)?;
    if !TOKEN.get_or_init(|| Regex::new(r"^[A-Za-z0-9_-]{8,64}$").unwrap()).is_match(token) {
        return None;
    }
    Some(Chatwoot { base_url, website_token: token.to_string(), consent: consent.to_string(), identifies: identify && !hmac.is_empty() })
}

impl Chatwoot {
    /// The island config's `chatwoot` entry, for a shopper who is not identified.
    pub fn island(&self) -> String {
        format!(
            "{{\"consent\":{},\"src\":{},\"config\":{{\"baseUrl\":{},\"websiteToken\":{},\"identity\":null}}}}",
            js(&self.consent),
            js(constant("chatwootModule")),
            js(&self.base_url),
            js(&self.website_token)
        )
    }
}

/// `storePixels`: the Pixels app's pixels (`browserPixels`) as the island's `pixels` JSON list,
/// or None without the app. An empty list still turns the legacy Meta pixel off.
/// Returns the JSON items and the pixel ids.
pub async fn pixels(tx: &Tx<'_>, apps: &Apps) -> Result<Option<(Vec<String>, Vec<String>)>, AnyErr> {
    if !apps.has("pixels") {
        return Ok(None);
    }
    let rows = tx.query("select pixel_id, events, purchase_trigger, status from pixel_connection order by created_at", &[]).await?;
    let (mut items, mut ids) = (vec![], vec![]);
    for r in rows.iter().filter(|r| r.get::<_, String>(3) != "paused") {
        let (id, events, trigger): (String, Vec<String>, String) = (r.get(0), r.get(1), r.get(2));
        let events: Vec<String> = events.iter().map(|e| js(e)).collect();
        items.push(format!("{{\"id\":{},\"events\":[{}],\"browserPurchase\":{}}}", js(&id), events.join(","), trigger == "placed"));
        ids.push(id);
    }
    Ok(Some((items, ids)))
}

/// The island's `pixels` entry for a non-empty list (`islandScript`).
pub fn pixels_island(list: &[String], ids: &[String]) -> String {
    const FBQ_LOADER: &str = "!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');";
    static ID: OnceLock<Regex> = OnceLock::new();
    let id_re = ID.get_or_init(|| Regex::new(r"^[0-9]{10,20}$").unwrap());
    let init = if ids.iter().any(|i| id_re.is_match(i)) { FBQ_LOADER } else { "" };
    format!(
        "{{\"src\":{},\"config\":{{\"pixels\":[{}],\"init\":{},\"private\":{}}}}}",
        js(constant("pixelsModule")),
        list.join(","),
        js(init),
        apps_json()["private"].as_str().unwrap_or("[]")
    )
}

/// The market pop-up's island entry in the page's language (`marketCopyTemplates`).
pub fn market_island(locale: &str) -> String {
    let key = if locale == "hi" { "hi" } else { "en" };
    apps_json()["market"][key].as_str().unwrap_or("null").to_string()
}

/// `growthbookConnectionFor`: the GrowthBook app installed with a features host and a client key
/// (then Next assigns shoppers, and Rust hands their pages back).
pub fn growthbook_connected(apps: &Apps) -> bool {
    static TRIM: OnceLock<Regex> = OnceLock::new();
    static KEY: OnceLock<Regex> = OnceLock::new();
    if !apps.has("growthbook") {
        return false;
    }
    let o = match apps.settings_of("growthbook") {
        Some(Json::Object(o)) => o,
        _ => return false,
    };
    let text = |k: &str| -> Option<&str> {
        match o.get(k) {
            None => Some(""),
            Some(Json::String(s)) => Some(s),
            Some(_) => None,
        }
    };
    // `parseGrowthbookSettings`: one broken field and the whole entry is the defaults.
    let (Some(host), Some(key)) = (text("apiHost"), text("clientKey")) else { return false };
    if ["decryptionKey", "appUrl", "secretKey"].iter().any(|k| text(k).is_none()) {
        return false;
    }
    const CLOUD: [&str; 4] = ["growthbook.io", "app.growthbook.io", "cdn.growthbook.io", "api.growthbook.io"];
    let trim = TRIM.get_or_init(|| Regex::new(r"/api(/.*)?$").unwrap());
    normalise_url(host, &CLOUD, "https://cdn.growthbook.io", trim).is_some()
        && KEY.get_or_init(|| Regex::new(r"^sdk-[A-Za-z0-9]{4,64}$").unwrap()).is_match(key)
}

/// `testVisitorId`: the test marker (`wc_ab=1`) with our own visitor id.
pub fn test_visitor(marker: Option<&str>, visitor: Option<&str>) -> bool {
    static UUID: OnceLock<Regex> = OnceLock::new();
    marker == Some("1") && visitor.is_some_and(|v| UUID.get_or_init(|| Regex::new(r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$").unwrap()).is_match(v))
}

/// What the island script carries for the store's apps (all JSON text, `None` = `null`).
#[derive(Default)]
pub struct IslandApps {
    pub umami: Option<String>,
    /// `Some` when the Pixels app is installed (the legacy Meta pixel is then off).
    pub pixels: Option<Vec<String>>,
    pub pixel_ids: Vec<String>,
    pub chat: Option<String>,
    pub chatwoot: Option<String>,
    pub market: Option<String>,
    /// The Inbox chat button, drawn before the island script.
    pub launcher: String,
    /// The app embeds the page draws itself (the Reviews tab), right after the footer.
    pub embeds: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_launcher_matches_next() {
        let cases: Vec<Json> = serde_json::from_str(include_str!("generated/chat-launcher-cases.json")).unwrap();
        assert!(cases.len() > 5);
        for case in cases {
            let mut apps = serde_json::json!({ "installed": ["inbox"], "settings": { "inbox": { "widget": case["widget"] } } });
            let w = inbox_launcher(&Apps::parse(Some(&apps))).expect("enabled");
            assert_eq!(chat_launcher_html(&w), case["html"].as_str().unwrap(), "widget {}", case["widget"]);
            assert_eq!(base_bottom(&w), case["base"].as_str().unwrap());
            apps["settings"]["inbox"]["widget"]["enabled"] = Json::Bool(false);
            assert!(inbox_launcher(&Apps::parse(Some(&apps))).is_none());
        }
    }

    #[test]
    fn widget_fields_fall_back_alone() {
        let raw = serde_json::json!({ "background": "  #AbCdEf ", "textColour": "red", "borderRadius": 40, "activatorFontSize": 13, "activatorLabel": "  Hi  " });
        let w = parse_inbox_widget(Some(&raw));
        assert_eq!(w.background, "#AbCdEf");
        assert_eq!(w.text_colour, "");
        assert_eq!(w.border_radius, 24);
        assert_eq!(w.activator_font_size, 13);
        assert_eq!(w.activator_label, "Hi");
    }

    #[test]
    fn umami_and_chatwoot_addresses() {
        let apps = |id: &str, s: Json| Apps::parse(Some(&serde_json::json!({ "installed": [id], "settings": { id: s } })));
        let u = umami(&apps("umami", serde_json::json!({ "url": "Analytics.Example.com/umami/websites/x", "websiteId": "AAAAAAAA-1111-2222-3333-444444444444" })));
        assert_eq!(u.as_deref(), Some("{\"src\":\"https://analytics.example.com/umami/script.js\",\"websiteId\":\"aaaaaaaa-1111-2222-3333-444444444444\",\"waitForConsent\":true}"));
        let cloud = umami(&apps("umami", serde_json::json!({ "url": "https://umami.is", "websiteId": "aaaaaaaa-1111-2222-3333-444444444444", "waitForConsent": false })));
        assert!(cloud.unwrap().contains("\"https://cloud.umami.is/script.js\""));
        assert!(umami(&apps("umami", serde_json::json!({ "url": "ftp://x.com", "websiteId": "aaaaaaaa-1111-2222-3333-444444444444" }))).is_none());
        let c = chatwoot(&apps("chatwoot", serde_json::json!({ "baseUrl": "https://chat.example.com:443/app/accounts/3/dashboard", "websiteToken": "abcDEF123456" }))).unwrap();
        assert_eq!(c.base_url, "https://chat.example.com");
        assert!(!c.identifies);
        assert!(chatwoot(&apps("chatwoot", serde_json::json!({ "baseUrl": "chatwoot.com", "websiteToken": "abcDEF123456", "consent": "nope" }))).is_none());
    }
}
