//! The Back in stock app on a product page: whether its campaign shows on this product and the
//! "Notify me" signup a sold-out variant gets in the buy box. Port of
//! `apps/storefront/src/lib/back-in-stock-context.ts` (with `parseBackInStockStoreSettings`,
//! `campaignShowsOn` and `notifyWidgetOf` of `@commerce/plugin-back-in-stock/settings-schema`)
//! and of the markup of `apps/storefront/src/components/product/notify-me-form.tsx`,
//! `notify-me-popup.tsx` and `notify-me-fields.tsx` as React's server render writes them
//! (idle state: no error, not sent). The form is sent by the page script to
//! `/theme-actions/island-notify` (`notifyMeAction`, `lib/hono-island/actions.ts`).
//!
//! Not drawn here (the page goes to Next, `unsupported`): the WhatsApp number field (the lazy
//! `PhoneInput`) and the campaign's newsletter tick box.

use super::html::{esc, icon};
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::{Map, Value as Json};
use uuid::Uuid;

/// The app's id in `store.apps`.
pub const APP_ID: &str = "back-in-stock";

/// `backInStockContent` (storefront `data/back-in-stock.ts`): the words the form uses.
pub const EMAIL_LABEL: &str = "Email";
pub const CLOSE: &str = "Close";
pub const SUBMITTING: &str = "Sending\u{2026}";
pub const ERROR_GENERIC: &str = "Something went wrong. Try again in a moment.";
pub const ERROR_RATE_LIMITED: &str = "Too many requests. Try again shortly.";

/// `DEFAULT_NOTIFY_BUTTON_TEXT`.
const DEFAULT_BUTTON_TEXT: &str = "Notify me when available";

/// `POPUP_DEFAULTS`.
const POPUP_HEADING: &str = "Notify me";
const POPUP_DESCRIPTION: &str = "Would you like us to let you know when {product} becomes available?";
const EMAIL_PLACEHOLDER: &str = "Email";
const EMAIL_ERROR: &str = "Enter a valid email address";
const SUBMIT_TEXT: &str = "Notify me";
const DISCLAIMER: &str = "We'll only email you when the product becomes available.";
const SUCCESS_HEADING: &str = "Thank you!";
const SUCCESS_MESSAGE: &str = "We'll let you know as soon as it's back.";
const NEWSLETTER_TEXT: &str = "Also send me news and offers";

/// `NotifyWidget`: the button and pop-up words and look.
#[derive(Clone, Debug, PartialEq)]
pub struct Widget {
    pub button_text: String,
    /// `buttonStyle === 'custom'`.
    pub custom: bool,
    pub button_background: String,
    pub button_text_color: String,
    /// The custom button's rounding in rem (`RADIUS`).
    pub button_radius: &'static str,
    /// `display === 'popup'`.
    pub popup: bool,
    pub popup_heading: String,
    pub popup_description: String,
    pub email_placeholder: String,
    pub email_error: String,
    pub submit_text: String,
    pub disclaimer: String,
    pub success_heading: String,
    pub success_message: String,
    pub newsletter: bool,
    pub newsletter_text: String,
    pub newsletter_prechecked: bool,
}

/// `backInStockContext` when the campaign shows on the product (`installed: true`).
#[derive(Clone, Debug, PartialEq)]
pub struct Notify {
    /// The form asks for a WhatsApp number.
    pub whatsapp: bool,
    pub widget: Widget,
}

impl Notify {
    /// Why this port does not draw the form yet, or None.
    pub fn unsupported(&self) -> Option<&'static str> {
        if self.whatsapp {
            return Some("main-product:notify-whatsapp");
        }
        if self.widget.newsletter {
            return Some("main-product:notify-newsletter");
        }
        None
    }
}

/// The parsed settings the storefront reads (`BackInStockStoreSettings`).
#[derive(Clone, Debug, PartialEq)]
pub struct Settings {
    pub enabled: bool,
    pub whatsapp_enabled: bool,
    pub ask_phone: bool,
    pub button_text: String,
    pub button_style: String,
    pub button_background: String,
    pub button_text_color: String,
    pub button_radius: String,
    pub display: String,
    pub popup_heading: String,
    pub popup_description: String,
    pub email_placeholder: String,
    pub email_error: String,
    pub submit_text: String,
    pub disclaimer: String,
    pub success_heading: String,
    pub success_message: String,
    pub newsletter: String,
    pub newsletter_text: String,
    pub newsletter_prechecked: bool,
    pub show_on: String,
    pub collection_ids: Vec<String>,
    pub product_ids: Vec<String>,
}

/// JS `String.prototype.trim` (Unicode white space and the BOM).
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// UTF-16 length, as zod's `.max()` counts.
fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

/// zod v4's `z.uuid()` pattern.
fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    if s == "00000000-0000-0000-0000-000000000000" || s.eq_ignore_ascii_case("ffffffff-ffff-ffff-ffff-ffffffffffff") {
        return true;
    }
    for (i, c) in b.iter().enumerate() {
        let ok = match i {
            8 | 13 | 18 | 23 => *c == b'-',
            14 => (b'1'..=b'8').contains(c),
            19 => matches!(c, b'8' | b'9' | b'a' | b'b' | b'A' | b'B'),
            _ => c.is_ascii_hexdigit(),
        };
        if !ok {
            return false;
        }
    }
    true
}

fn is_hex6(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|c| c.is_ascii_hexdigit())
}

/// `parseBackInStockStoreSettings`: any field that breaks the schema gives every default, as
/// zod's `safeParse` failing does. A missing field takes its default; `null` breaks it.
pub fn parse(raw: Option<&Json>) -> Settings {
    parse_strict(raw).unwrap_or_else(|| parse_strict(None).expect("defaults parse"))
}

fn parse_strict(raw: Option<&Json>) -> Option<Settings> {
    let empty = Map::new();
    let o = match raw {
        None | Some(Json::Null) => &empty,
        Some(Json::Object(o)) => o,
        Some(_) => return None,
    };
    let boolean = |k: &str, d: bool| -> Option<bool> {
        match o.get(k) {
            None => Some(d),
            Some(v) => v.as_bool(),
        }
    };
    // `z.string().trim().max(n).default(d)` (no max: n = usize::MAX, untrimmed).
    let text = |k: &str, max: usize, trim: bool, d: &str| -> Option<String> {
        match o.get(k) {
            None => Some(d.to_string()),
            Some(Json::String(s)) => {
                let s = if trim { js_trim(s) } else { s.as_str() };
                (units(s) <= max).then(|| s.to_string())
            }
            Some(_) => None,
        }
    };
    let one_of = |k: &str, list: &[&str], d: &str| -> Option<String> {
        match o.get(k) {
            None => Some(d.to_string()),
            Some(Json::String(s)) if list.contains(&s.as_str()) => Some(s.clone()),
            Some(_) => None,
        }
    };
    let hex = |k: &str, d: &str| -> Option<String> {
        match o.get(k) {
            None => Some(d.to_string()),
            Some(Json::String(s)) if is_hex6(s) => Some(s.clone()),
            Some(_) => None,
        }
    };
    let ids = |k: &str, max: usize| -> Option<Vec<String>> {
        match o.get(k) {
            None => Some(vec![]),
            Some(Json::Array(a)) if a.len() <= max => a.iter().map(|v| v.as_str().filter(|s| is_uuid(s)).map(str::to_string)).collect(),
            Some(_) => None,
        }
    };
    // Fields the storefront does not read are still checked: a bad one gives the defaults.
    boolean("emailEnabled", true)?;
    boolean("doubleOptIn", true)?;
    boolean("unlimited", false)?;
    text("title", 80, true, "Back in stock campaign")?;
    for k in ["confirmSubject", "confirmBody", "alertSubject", "alertBody"] {
        text(k, usize::MAX, false, "")?;
    }
    if let Some(v) = o.get("batchSize") {
        let n = v.as_f64()?;
        if n.fract() != 0.0 || !(1.0..=2000.0).contains(&n) {
            return None;
        }
    }
    Some(Settings {
        enabled: boolean("enabled", true)?,
        whatsapp_enabled: boolean("whatsappEnabled", false)?,
        ask_phone: boolean("askPhone", true)?,
        button_text: text("buttonText", 60, true, "")?,
        button_style: one_of("buttonStyle", &["theme", "custom"], "theme")?,
        button_background: hex("buttonBackground", "#008060")?,
        button_text_color: hex("buttonTextColor", "#ffffff")?,
        button_radius: one_of("buttonRadius", &["none", "small", "medium", "large", "full"], "medium")?,
        display: one_of("display", &["popup", "inline"], "popup")?,
        popup_heading: text("popupHeading", 80, true, POPUP_HEADING)?,
        popup_description: text("popupDescription", 300, true, POPUP_DESCRIPTION)?,
        email_placeholder: text("emailPlaceholder", 60, true, EMAIL_PLACEHOLDER)?,
        email_error: text("emailError", 120, true, EMAIL_ERROR)?,
        submit_text: text("submitText", 60, true, SUBMIT_TEXT)?,
        disclaimer: text("disclaimer", 300, true, DISCLAIMER)?,
        success_heading: text("successHeading", 80, true, SUCCESS_HEADING)?,
        success_message: text("successMessage", 300, true, SUCCESS_MESSAGE)?,
        newsletter: one_of("newsletter", &["off", "ask"], "off")?,
        newsletter_text: text("newsletterText", 200, true, NEWSLETTER_TEXT)?,
        newsletter_prechecked: boolean("newsletterPrechecked", false)?,
        show_on: one_of("showOn", &["all", "collections", "products"], "all")?,
        collection_ids: ids("collectionIds", 500)?,
        product_ids: ids("productIds", 2000)?,
    })
}

/// `campaignShowsOn`.
pub fn shows_on(s: &Settings, product_id: &str, collection_ids: &[String]) -> bool {
    if !s.enabled {
        return false;
    }
    match s.show_on.as_str() {
        "all" => true,
        "products" => s.product_ids.iter().any(|p| p == product_id),
        _ => collection_ids.iter().any(|c| s.collection_ids.contains(c)),
    }
}

/// `notifyWidgetOf`: empty words fall back to the defaults.
pub fn widget_of(s: &Settings) -> Widget {
    let or = |v: &str, d: &str| if js_trim(v).is_empty() { d.to_string() } else { js_trim(v).to_string() };
    Widget {
        button_text: or(&s.button_text, DEFAULT_BUTTON_TEXT),
        custom: s.button_style == "custom",
        button_background: s.button_background.clone(),
        button_text_color: s.button_text_color.clone(),
        button_radius: match s.button_radius.as_str() {
            "none" => "0rem",
            "small" => "0.25rem",
            "large" => "0.75rem",
            "full" => "999rem",
            _ => "0.5rem",
        },
        popup: s.display == "popup",
        popup_heading: or(&s.popup_heading, POPUP_HEADING),
        popup_description: or(&s.popup_description, POPUP_DESCRIPTION),
        email_placeholder: or(&s.email_placeholder, EMAIL_PLACEHOLDER),
        email_error: or(&s.email_error, EMAIL_ERROR),
        submit_text: or(&s.submit_text, SUBMIT_TEXT),
        disclaimer: js_trim(&s.disclaimer).to_string(),
        success_heading: or(&s.success_heading, SUCCESS_HEADING),
        success_message: or(&s.success_message, SUCCESS_MESSAGE),
        newsletter: s.newsletter == "ask",
        newsletter_text: or(&s.newsletter_text, NEWSLETTER_TEXT),
        newsletter_prechecked: s.newsletter_prechecked,
    }
}

/// `backInStockContext(tx, storeId, productId)` for an installed app: Some when its campaign
/// shows on the product. The WhatsApp field needs the store's WhatsApp channel too; this port
/// counts it as asked whenever the campaign asks (the page then goes to Next, `unsupported`).
pub async fn load(tx: &Tx<'_>, store: Uuid, product: Uuid) -> Result<Option<Notify>, AnyErr> {
    let rows = tx.query("select settings from back_in_stock_settings where store_id = $1 limit 1", &[&store]).await?;
    let raw: Option<Json> = rows.first().and_then(|r| r.get::<_, Option<Json>>(0));
    let s = parse(raw.as_ref());
    let collections: Vec<String> = if s.show_on == "collections" {
        tx.query("select collection_id from collection_product where product_id = $1", &[&product])
            .await?
            .iter()
            .map(|r| r.get::<_, Uuid>(0).to_string())
            .collect()
    } else {
        vec![]
    };
    if !shows_on(&s, &product.to_string(), &collections) {
        return Ok(None);
    }
    Ok(Some(Notify { whatsapp: s.whatsapp_enabled && s.ask_phone, widget: widget_of(&s) }))
}

// ---- The form (`NotifyMeForm`) ----

/// `CLASSES` of notify-me-fields.tsx: in the sold-out panel (theme rules) or the pop-up.
struct Classes {
    form: &'static str,
    fields: &'static str,
    field: &'static str,
    label: &'static str,
    input: &'static str,
    submit: &'static str,
    note: &'static str,
}

const PANEL: Classes = Classes {
    form: "product-notify__form",
    fields: "product-notify__fields",
    field: "product-notify__field",
    label: "product-notify__label",
    input: "product-notify__input",
    submit: "btn btn--primary product-notify__submit",
    note: "product-notify__note text-caption",
};

const POPUP: Classes = Classes {
    form: "m-0 grid gap-3",
    fields: "grid gap-3",
    field: "grid gap-1",
    label: "sr-only",
    input: "w-full rounded-none border border-current/25 bg-transparent px-3 py-3 text-base text-inherit placeholder:opacity-60 focus-visible:outline-2 focus-visible:outline-current",
    submit: "btn btn--primary w-full",
    note: "m-0 text-xs opacity-70",
};

/// The custom-coloured pop-up button's classes (the theme's `.btn` left out).
const CUSTOM_BUTTON: &str = "flex min-h-12 w-full cursor-pointer items-center justify-center border px-5 text-sm font-semibold tracking-wide uppercase transition-opacity hover:opacity-90";

/// What React writes for a form whose action is a function (sent by script, never natively).
const FORM_ACTION: &str = "javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)";

/// `describe`: "{product}" in the pop-up line as "Product - Variant" (no "Default" variant name).
pub fn describe(template: &str, product_title: &str, variant_title: &str) -> String {
    let own = (!variant_title.is_empty() && variant_title != "Default" && variant_title != "Default Title").then_some(variant_title);
    let name: Vec<&str> = [Some(product_title).filter(|t| !t.is_empty()), own].into_iter().flatten().collect();
    template.replace("{product}", &name.join(" - "))
}

/// `NotifyMeFields` (idle): email, then the button and the campaign's disclaimer.
fn fields(w: &Widget, variant_id: &str, popup: bool) -> String {
    let c = if popup { &POPUP } else { &PANEL };
    let id = format!("notify-me-email-{variant_id}");
    let note = if w.disclaimer.is_empty() { String::new() } else { format!("<p class=\"{}\">{}</p>", c.note, esc(&w.disclaimer)) };
    format!(
        "<form class=\"{}\" noValidate=\"\" action=\"{FORM_ACTION}\"><div class=\"{}\"><div class=\"{}\"><label class=\"{}\" for=\"{id}\">{}</label><input id=\"{id}\" class=\"{}\" type=\"email\" autoComplete=\"email\" placeholder=\"{}\" name=\"email\" value=\"\"/></div></div><button class=\"{}\" type=\"submit\"><span>{}</span></button>{note}</form>",
        c.form,
        c.fields,
        c.field,
        c.label,
        EMAIL_LABEL,
        c.input,
        esc(&w.email_placeholder),
        c.submit,
        esc(&w.submit_text),
        id = esc(&id),
    )
}

/// `NotifyMeForm` for a sold-out variant: the pop-up's button and dialog, or the inline form.
pub fn form_html(n: &Notify, product_title: &str, variant_id: &str, variant_title: &str) -> String {
    let w = &n.widget;
    if !w.popup {
        return fields(w, variant_id, false);
    }
    let (class, style) = if w.custom {
        (
            CUSTOM_BUTTON,
            format!(
                " style=\"{}\"",
                esc(&format!("background-color:{};border-color:{};color:{};border-radius:{}", w.button_background, w.button_background, w.button_text_color, w.button_radius))
            ),
        )
    } else {
        ("btn btn--primary product-notify__submit w-full", String::new())
    };
    let description = describe(&w.popup_description, product_title, variant_title);
    let line = if description.is_empty() { String::new() } else { format!("<p class=\"m-0 text-base group-has-data-done:hidden\">{}</p>", esc(&description)) };
    format!(
        "<button type=\"button\" class=\"{class}\"{style} aria-haspopup=\"dialog\"><span>{}</span></button><dialog class=\"offer-modal w-[min(26rem,calc(100vw-2rem))]\" aria-label=\"{heading}\"><div class=\"offer-modal__panel\"><div class=\"offer-modal__head\"><h2 class=\"offer-modal__heading text-xl\">{heading}</h2><button type=\"button\" class=\"offer-modal__close\" aria-label=\"{CLOSE}\">{}</button></div><div class=\"offer-modal__body group gap-4\">{line}{}</div></div></dialog>",
        esc(&w.button_text),
        icon("close", 20),
        fields(w, variant_id, true),
        heading = esc(&w.popup_heading),
    )
}

/// The words the page script needs to answer a sign-up (`D.nt` in `product_script.rs`).
pub fn client_words(n: &Notify) -> Json {
    serde_json::json!({
        "e": n.widget.email_error,
        "h": n.widget.success_heading,
        "m": n.widget.success_message,
        "s": SUBMITTING,
        "g": ERROR_GENERIC,
        "r": ERROR_RATE_LIMITED,
    })
}

#[cfg(test)]
#[path = "notify_tests.rs"]
mod tests;
