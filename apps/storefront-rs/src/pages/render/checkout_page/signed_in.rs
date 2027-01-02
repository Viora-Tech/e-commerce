//! A signed-in shopper's checkout (Rust checkout step 10b): the form filled in from their
//! account and first saved address (`prefillCheckout`), the step that opens first (the first one
//! still open, or the URL's `?step=` when the steps before it are done: `useCheckoutStep`), the
//! rows of finished steps above it (`CheckoutReview`), their contact fields (`CheckoutContact`
//! signed in) and their saved addresses as cards (`CheckoutAddressBook`, `SavedAddressCard`).
//!
//! The phone field is `@commerce/blocks/phone-input-lazy`: a `lazy` component in a Suspense
//! boundary. React writes its fallback in place (`<!--$?--><template id="B:0">…`) and the picker
//! itself later, out of order (`phone_segment`), because the boundary sits past React's
//! progressive chunk size; `B:0` is its id when it is the page's first boundary.
//!
//! Everything here is what the first paint shows: the draft, remembered details and the courier
//! quote come in effects, on both sides. Nothing is logged; the caller keeps names, phones,
//! emails and addresses out of any row.

use super::super::account::addresses::STATES;
use super::super::main_product::html::{esc, js_trim};
use super::{arr, icon, s, Words, CK_INPUT, CK_LABEL, CK_LIFT, CK_PANEL};
use serde_json::Value as Json;

pub const SECTIONS: [&str; 4] = ["contact", "address", "shipping", "payment"];

/// The checkout form's fields on the first render (`CheckoutFormState` without the payment).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Form {
    pub name: String,
    /// Set only when the store splits the name.
    pub last_name: Option<String>,
    pub email: String,
    pub phone: String,
    pub line1: String,
    pub line2: String,
    pub city: String,
    pub state: String,
    pub pincode: String,
    pub label: String,
}

/// JS's `\s`: Rust's White_Space without U+0085, plus U+FEFF.
fn js_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// `splitFullName`.
fn split_full_name(full: &str) -> (String, String) {
    let parts: Vec<&str> = full.split(js_space).filter(|x| !x.is_empty()).collect();
    match parts.len() {
        0 => (String::new(), String::new()),
        1 => (parts[0].to_string(), String::new()),
        n => (parts[..n - 1].join(" "), parts[n - 1].to_string()),
    }
}

/// `phoneForCountry(phone, 'IN')`: `+91` and ten digits become the ten digits.
fn phone_for_india(phone: &str) -> String {
    let digits: String = phone.chars().filter(|c| !js_space(*c) && *c != '-').collect();
    let b = digits.as_bytes();
    if b.len() == 13 && digits.starts_with("+91") && b[3..].iter().all(u8::is_ascii_digit) {
        digits[3..].to_string()
    } else {
        phone.to_string()
    }
}

/// `a ?? b` over string props: null and absent move on, `""` stays.
fn first_str<'a>(options: &[Option<&'a Json>]) -> &'a str {
    options.iter().flatten().find_map(|v| v.as_str()).unwrap_or("")
}

/// `prefillCheckout(customer, addresses[0], nameFormat, 'IN')`.
pub fn prefill(customer: &Json, address: Option<&Json>, split: bool) -> Form {
    let full = first_str(&[address.and_then(|a| a.get("name")), customer.get("name")]);
    let (name, last_name) = if split {
        let (f, l) = split_full_name(full);
        (f, Some(l))
    } else {
        (full.to_string(), None)
    };
    let phone = phone_for_india(first_str(&[address.and_then(|a| a.get("phone")), customer.get("phone")]));
    let email = customer.get("email").and_then(Json::as_str).unwrap_or("").to_string();
    let mut form = Form { name, last_name, email, phone, state: "HR".into(), ..Default::default() };
    if let Some(a) = address {
        let get = |k: &str| a.get(k).and_then(Json::as_str).unwrap_or("").to_string();
        form.line1 = get("line1");
        form.line2 = get("line2");
        form.city = get("city");
        form.state = get("stateCode");
        form.pincode = get("pincode");
        form.label = get("label");
    }
    form
}

/// `cleanPincode`.
pub fn clean_pincode(raw: &str) -> String {
    raw.chars().filter(|c| !js_space(*c) && *c != '-').collect()
}

fn full_pincode(p: &str) -> bool {
    let b = p.as_bytes();
    b.len() == 6 && (b'1'..=b'9').contains(&b[0]) && b.iter().all(u8::is_ascii_digit)
}

/// `normaliseMobile`.
pub fn normalise_mobile(raw: &str) -> Option<String> {
    let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    let local = if digits.len() == 12 && digits.starts_with("91") { &digits[2..] } else { &digits[..] };
    let t = if local.len() == 11 && local.starts_with('0') { &local[1..] } else { local };
    let b = t.as_bytes();
    (b.len() == 10 && (b'6'..=b'9').contains(&b[0])).then(|| t.to_string())
}

/// `EMAIL` (`/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/`) on a trimmed address.
fn email_ok(e: &str) -> bool {
    if e.chars().any(js_space) {
        return false;
    }
    let mut halves = e.split('@');
    let (Some(local), Some(domain), None) = (halves.next(), halves.next(), halves.next()) else { return false };
    let chars: Vec<char> = domain.chars().collect();
    !local.is_empty() && chars.iter().enumerate().any(|(i, c)| *c == '.' && i >= 1 && chars.len() - i - 1 >= 2)
}

/// `PREFIX_STATES` (`core/checkout/pincode-state.ts`): the states a PIN code's first two digits allow.
const PREFIX_STATES: &[(&str, &[&str])] = &[
    ("11", &["DL"]),
    ("12", &["HR"]),
    ("13", &["HR", "PB"]),
    ("14", &["PB"]),
    ("15", &["PB"]),
    ("16", &["PB", "CH", "HR"]),
    ("17", &["HP"]),
    ("18", &["JK"]),
    ("19", &["JK", "LA"]),
    ("20", &["UP"]),
    ("21", &["UP"]),
    ("22", &["UP"]),
    ("23", &["UP"]),
    ("24", &["UP", "UK"]),
    ("25", &["UP"]),
    ("26", &["UK", "UP"]),
    ("27", &["UP"]),
    ("28", &["UP"]),
    ("30", &["RJ"]),
    ("31", &["RJ"]),
    ("32", &["RJ"]),
    ("33", &["RJ"]),
    ("34", &["RJ"]),
    ("36", &["GJ", "DN"]),
    ("37", &["GJ"]),
    ("38", &["GJ"]),
    ("39", &["GJ", "DN"]),
    ("40", &["MH", "GA"]),
    ("41", &["MH"]),
    ("42", &["MH"]),
    ("43", &["MH"]),
    ("44", &["MH"]),
    ("45", &["MP"]),
    ("46", &["MP"]),
    ("47", &["MP"]),
    ("48", &["MP", "CG"]),
    ("49", &["CG"]),
    ("50", &["TS", "AP"]),
    ("51", &["AP", "TS"]),
    ("52", &["AP"]),
    ("53", &["AP", "PY", "OD"]),
    ("56", &["KA"]),
    ("57", &["KA"]),
    ("58", &["KA"]),
    ("59", &["KA"]),
    ("60", &["TN", "PY"]),
    ("61", &["TN"]),
    ("62", &["TN"]),
    ("63", &["TN"]),
    ("64", &["TN"]),
    ("67", &["KL", "PY"]),
    ("68", &["KL", "LD"]),
    ("69", &["KL"]),
    ("70", &["WB"]),
    ("71", &["WB"]),
    ("72", &["WB"]),
    ("73", &["WB", "SK"]),
    ("74", &["WB", "AN"]),
    ("75", &["OD"]),
    ("76", &["OD"]),
    ("77", &["OD"]),
    ("78", &["AS"]),
    ("79", &["AR", "AS", "ML", "MN", "MZ", "NL", "TR"]),
    ("80", &["BR"]),
    ("81", &["BR", "JH"]),
    ("82", &["BR", "JH"]),
    ("83", &["JH", "BR"]),
    ("84", &["BR"]),
    ("85", &["BR", "JH"]),
];

/// `stateMatchesPincode(pincode, stateCode)` (no India Post directory answer).
fn state_matches_pincode(pincode: &str, state: &str) -> bool {
    if !full_pincode(pincode) {
        return true;
    }
    match PREFIX_STATES.iter().find(|(p, _)| *p == &pincode[..2]) {
        None => true,
        Some((_, list)) => list.contains(&js_trim(state).to_uppercase().as_str()),
    }
}

/// `checkoutFieldErrors(form, …)` for India with no GSTIN opened, as which fields are wrong:
/// (contact fields wrong, any field wrong). Nothing is shown on the first paint; the gates read it.
pub fn wrong(form: &Form, settings: &Json, customer: &Json) -> (bool, bool) {
    let email = js_trim(&form.email);
    let email_required = s(settings, "email") == Some("required") || customer.get("email").and_then(Json::as_str).is_some_and(|e| !e.is_empty());
    let email_bad = if email.is_empty() { email_required } else { !email_ok(email) };
    let phone_bad = normalise_mobile(&form.phone).is_none();
    let fields = &settings["fields"];
    let pin = clean_pincode(&form.pincode);
    let split = s(fields, "name") == Some("split");
    let address_bad = !full_pincode(&pin)
        || !state_matches_pincode(&pin, &form.state)
        || js_trim(&form.name).is_empty()
        || (split && js_trim(form.last_name.as_deref().unwrap_or("")).is_empty())
        || js_trim(&form.line1).is_empty()
        || (s(fields, "line2") == Some("required") && js_trim(&form.line2).is_empty())
        // The company name is never filled in from the account.
        || s(fields, "company") == Some("required")
        || js_trim(&form.city).is_empty();
    let contact = email_bad || phone_bad;
    (contact, contact || address_bad)
}

/// The step on screen at first paint (`useCheckoutStep` before the draft is read): the URL's
/// `?step=` when every step before it is done or still quoting (`resolveStep`), else the first
/// step still open. Shipping is never done yet: no quote has come back.
pub fn opening_step(contact_ok: bool, address_ok: bool, asked: Option<&str>) -> usize {
    let gate_ok = [contact_ok, address_ok, false];
    let first_open = gate_ok.iter().position(|ok| !ok).unwrap_or(3);
    let asked = asked.map(|a| js_trim(a).to_lowercase()).map(|a| if a == "delivery" { "shipping".to_string() } else { a });
    let Some(at) = asked.and_then(|a| SECTIONS.iter().position(|x| *x == a)) else { return first_open };
    // Contact and Address are `blocked` when not done; Shipping is `pending` (it only waits).
    if (0..at.min(2)).any(|i| !gate_ok[i]) {
        return first_open;
    }
    at
}

// ---- Drawing ----

const TOGGLE_TRACK: &str = "<span aria-hidden=\"true\" class=\"flex h-6 w-10 shrink-0 items-center rounded-full bg-ck-soft p-0.5 inset-ring inset-ring-ck-line-strong transition-colors duration-150 ease-out peer-checked:bg-ck-button peer-checked:inset-ring-transparent peer-focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] peer-checked:[&amp;&gt;span]:translate-x-4 peer-checked:[&amp;&gt;span]:bg-ck-button-ink motion-reduce:transition-none\"><span class=\"size-5 rounded-full bg-ck-muted transition-[translate,background-color] duration-150 ease-out motion-reduce:transition-none\"></span></span>";
const ICON_BUTTON: &str = "flex size-11 cursor-pointer items-center justify-center rounded-ck bg-transparent! p-0! text-ck-muted outline-none transition-colors duration-150 hover:bg-ck-soft! hover:text-ck-ink focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none";
const CK_PICKED: &str = "border-ck-accent-lift bg-ck-accent-soft [box-shadow:inset_0_0_0_1px_var(--ck-accent-lift)]";
const CK_UNPICKED: &str = "border-ck-line-strong bg-ck-bg hover:border-ck-muted/50";
/// `PHONE_INPUT` and `PHONE_TRIGGER` (`CheckoutContactFields`).
fn phone_input() -> String {
    format!("{CK_INPUT} h-13 rounded-s-none!")
}
fn phone_trigger() -> String {
    format!("{CK_INPUT} h-13 flex! w-auto! gap-1.5 rounded-e-none! border-e-0!")
}

/// `CheckoutStepper` on step `at`.
pub fn stepper(labels: &[String; 4], at: usize) -> String {
    let long_line = if at == 3 { 2 } else { at };
    let mut h = String::from("<nav aria-label=\"Checkout steps\"><ol class=\"m-0! flex list-none items-center gap-1.5 p-0! lg:gap-2.5\">");
    for (i, label) in labels.iter().enumerate() {
        let done = i < at;
        let here = i == at;
        let dot = if done || here { "bg-ck-accent-lift text-ck-accent-ink" } else { "border border-ck-line-strong text-ck-faint" };
        let mark = format!(
            "<span class=\"grid size-6 shrink-0 place-items-center rounded-full text-[0.6875rem] font-semibold tabular-nums {dot}\">{}</span><span class=\"text-[0.8125rem] whitespace-nowrap {} {} {}\">{}</span>",
            if done { icon("check", "size-3.5") } else { (i + 1).to_string() },
            if here { "font-semibold text-ck-ink" } else { "hidden font-medium lg:inline" },
            if done { "text-ck-muted" } else { "" },
            if !done && !here { "text-ck-faint" } else { "" },
            esc(label)
        );
        h += &format!("<li class=\"flex shrink-0 items-center\"{}>", if here { " aria-current=\"step\"" } else { "" });
        if done {
            h += &format!(
                "<button type=\"button\" aria-label=\"{}\" class=\"-my-2.5 flex min-h-11 cursor-pointer items-center gap-2 rounded-ck outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]\">{mark}</button>",
                esc(&format!("Back to {}", label.to_lowercase()))
            );
        } else {
            h += &format!("<span class=\"flex items-center gap-2\">{mark}</span>");
        }
        h += "</li>";
        if i < 3 {
            let line = if i < at {
                "grow-0 bg-ck-accent-lift"
            } else if i == long_line {
                "grow bg-linear-to-r from-ck-accent-lift to-ck-line-strong"
            } else {
                "grow-0 bg-ck-line-strong"
            };
            let line = if i < at && i == long_line { "grow bg-ck-accent-lift" } else { line };
            h += &format!("<li aria-hidden=\"true\" class=\"h-0.5 min-w-2.5 basis-2.5 rounded-full transition-[flex-grow] duration-300 ease-out motion-reduce:transition-none lg:min-w-3.5 lg:basis-3.5 {line}\"></li>");
        }
    }
    h + "</ol></nav>"
}

/// The "Back to …" button above the stepper.
pub fn back(label: &str) -> String {
    format!(
        "<button type=\"button\" class=\"-my-1 flex min-h-11 w-fit cursor-pointer items-center gap-1.5 rounded-ck text-[0.8125rem]! font-medium text-ck-muted outline-none transition-colors duration-150 hover:text-ck-ink focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none\">{}{}</button>",
        icon("back", "size-4"),
        esc(&format!("Back to {label}"))
    )
}

/// `readablePhone`.
fn readable_phone(phone: &str) -> String {
    let digits: String = phone.chars().filter(char::is_ascii_digit).collect();
    let digits = if digits.len() == 12 && digits.starts_with("91") { digits[2..].to_string() } else { digits };
    if digits.len() == 10 {
        format!("+91 {} {}", &digits[..5], &digits[5..])
    } else {
        phone.to_string()
    }
}

/// `addressLine`.
fn address_line(f: &Form) -> String {
    let name = [f.name.as_str(), f.last_name.as_deref().unwrap_or("")].iter().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(" ");
    let place = [f.city.as_str(), f.pincode.as_str()].iter().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(" ");
    [name.as_str(), f.line1.as_str(), f.line2.as_str(), place.as_str()].iter().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(", ")
}

/// `CheckoutReview` with `reviewRows` for the steps before `at` (no shipping line yet).
pub fn review(f: &Form, at: usize) -> String {
    let mut rows = vec![];
    if at > 0 {
        let phone = readable_phone(&f.phone);
        rows.push(("Contact", if phone.is_empty() { f.email.clone() } else { phone }));
    }
    if at > 1 {
        rows.push(("Ship to", address_line(f)));
    }
    if rows.is_empty() {
        return String::new();
    }
    let mut h = String::from("<dl class=\"m-0! divide-y divide-ck-line rounded-[calc(var(--ck-radius)*1.6)] bg-ck-bg [box-shadow:var(--ck-section-shadow)]\">");
    for (label, value) in rows {
        h += &format!(
            "<div class=\"grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-start gap-3 px-4 py-3.5 text-[0.875rem] leading-5 {CK_LIFT}\"><dt class=\"text-[0.8125rem] leading-[1.1875rem] text-ck-faint\">{label}</dt><dd class=\"m-0! break-words text-ck-ink\">{}</dd><button type=\"button\" aria-label=\"Change {}\" class=\"relative cursor-pointer leading-[1.1875rem] after:absolute after:-inset-3 rounded-sm text-[0.8125rem]! font-semibold text-ck-muted underline underline-offset-2 outline-none transition-colors duration-150 hover:text-ck-ink focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none\">Change</button></div>",
            esc(&value),
            label.to_lowercase()
        );
    }
    h + "</dl>"
}

fn toggle(label: &str) -> String {
    format!(
        "<label class=\"flex min-h-13 cursor-pointer items-center justify-between gap-4 px-4 py-3 text-[0.875rem] text-ck-ink\">{}<input type=\"checkbox\" role=\"switch\" aria-checked=\"false\" class=\"peer sr-only\"/>{TOGGLE_TRACK}</label>",
        esc(label)
    )
}

/// `CheckoutContact` for a signed-in shopper: `CheckoutContactFields` in a panel, then
/// `CheckoutOptIns` (nothing ticked).
pub fn contact(p: &Json, w: &Words, f: &Form) -> String {
    let customer = &p["customer"];
    let who = first_str(&[customer.get("email"), customer.get("phone")]);
    let locked = customer.get("email").and_then(Json::as_str).is_some_and(|e| !e.is_empty());
    let optional = s(&p["settings"], "email") == Some("optional");
    let mut h = format!(
        "<div class=\"flex flex-col gap-4\"><div class=\"{CK_PANEL} p-5\"><div class=\"flex flex-col gap-3 sm:gap-3.5\"><p class=\"text-[0.875rem] text-ck-muted\">{}</p>",
        esc(&format!("Signed in as {who}"))
    );
    let hint = w.get("fields.phoneHint", "The courier calls this number on delivery.");
    h += &format!(
        "<div class=\"flex min-w-0 flex-col gap-2\"><label for=\"checkout-phone\" class=\"{CK_LABEL}\">{}<span aria-hidden=\"true\" class=\"ms-0.5 text-ck-danger\">*</span></label><div class=\"relative\"><!--$?--><template id=\"B:0\"></template><input type=\"tel\" disabled=\"\" aria-busy=\"true\" id=\"checkout-phone\" class=\"field__input w-full {}\"/><!--/$--></div>{}</div>",
        esc(&w.get("fields.phone", "Mobile number")),
        esc(&phone_input()),
        if hint.is_empty() { String::new() } else { format!("<p id=\"checkout-phone-hint\" class=\"text-[0.8125rem] leading-snug text-ck-muted\">{}</p>", esc(&hint)) }
    );
    let label = if optional && !locked { w.get("fields.emailOptional", "Email for the receipt (optional)") } else { w.get("fields.email", "Email for the receipt") };
    let required = !optional || locked;
    h += &super::field(super::Field {
        id: "checkout-email",
        label: &label,
        kind: "email",
        required,
        input_mode: Some("email"),
        auto: "email",
        placeholder: Some("you@example.com"),
        max: None,
        read_only: locked,
        value: &f.email,
    });
    h += &format!("</div></div><div class=\"{CK_PANEL} divide-y divide-ck-line\">");
    h += &toggle("Email me news and offers");
    h += &toggle("Send me offers on WhatsApp");
    if p.get("orderSharing") == Some(&Json::Bool(true)) {
        h += &toggle(&w.get("marketing.shareOrder", "Share this order with our advertising partners to improve the ads you see"));
    }
    h + "</div></div>"
}

/// The phone picker the Suspense boundary's fallback stands for, written after the page
/// (`<div hidden id="S:0">…</div>` in React's stream): the Indian number in national form.
/// None when the number is not one Rust formats the way `react-phone-number-input` does.
pub fn phone_segment(f: &Form) -> Option<String> {
    let value = national(&f.phone)?;
    let flag = super::assets().pointer("/phoneFlag").and_then(Json::as_str).unwrap_or("");
    Some(format!(
        "<div class=\"flex w-full rounded-[var(--radius-input,0.625rem)] rounded-ck PhoneInput\"><div class=\"relative flex rounded-[inherit]\"><button type=\"button\" disabled=\"\" aria-haspopup=\"listbox\" aria-expanded=\"false\" aria-label=\"Country: India +91\" class=\"flex shrink-0 items-center gap-1.5 rounded-s-[inherit] outline-none focus-visible:z-10 {}\"><span class=\"flex h-4 w-6 shrink-0 overflow-hidden rounded-xs bg-line [&amp;_svg]:size-full\">{flag}</span><span class=\"tabular-nums\">+91</span></button></div><input type=\"tel\" class=\"min-w-0 flex-1 rounded-e-[inherit] outline-none focus-visible:z-10 PhoneInputInput {}\" autoComplete=\"tel-national\" id=\"checkout-phone\" placeholder=\"98765 43210\" required=\"\" aria-describedby=\"checkout-phone-hint\" value=\"{value}\"/></div>",
        esc(&phone_trigger()),
        esc(&phone_input())
    ))
}

/// `toInputValue(phone, 'IN')` as the picker shows it, for the two shapes the parity cases
/// prove: empty, or a ten-digit Indian mobile (spaces allowed) shown as "98123 45670". None for
/// anything else (a leading 0 or 91, a +, a landline, another country): the page hands back.
pub fn national(phone: &str) -> Option<String> {
    let text = js_trim(phone);
    if text.is_empty() {
        return Some(String::new());
    }
    if !text.chars().all(|c| c.is_ascii_digit() || c == ' ') {
        return None;
    }
    let digits: String = text.chars().filter(char::is_ascii_digit).collect();
    let b = digits.as_bytes();
    (b.len() == 10 && (b'6'..=b'9').contains(&b[0])).then(|| format!("{} {}", &digits[..5], &digits[5..]))
}

fn state_name(code: &str) -> &str {
    STATES.iter().find(|(c, _)| *c == code).map_or(code, |(_, n)| n)
}

/// `displayPhone('+91' + phone)`.
fn display_phone(phone: &str) -> String {
    let raw = format!("+91{phone}");
    let t: String = raw.chars().filter(|c| !js_space(*c)).collect();
    let b = t.as_bytes();
    if b.len() == 13 && t.starts_with("+91") && b[3..].iter().all(u8::is_ascii_digit) {
        format!("+91 {} {}", &t[3..8], &t[8..])
    } else {
        raw
    }
}

/// `SavedAddressCard`, closed, with no courier answer yet.
fn saved_card(a: &Json, checked: bool) -> String {
    let get = |k: &str| a.get(k).and_then(Json::as_str).unwrap_or("");
    let name = get("name");
    let tag = match get("label") {
        "home" => Some("Home"),
        "office" => Some("Office"),
        "other" => Some("Other"),
        _ => None,
    };
    let place = format!("{} {}", state_name(get("stateCode")), get("pincode"));
    let line = [get("line1"), get("line2"), get("city"), place.as_str()].iter().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(", ");
    let edit = esc(&format!("Edit the address for {name}"));
    let remove = esc(&format!("Delete the address for {name}"));
    format!(
        "<div class=\"relative rounded-ck border transition-[border-color,background-color,box-shadow] duration-150 ease-out has-[:focus-visible]:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none {}\"><label class=\"flex cursor-pointer items-start gap-3.5 p-[1.125rem] pe-26\"><input type=\"radio\" class=\"peer sr-only\" name=\"saved-address\"{} value=\"{}\"/><span class=\"mt-0.5\">{}</span><span class=\"flex min-w-0 flex-1 flex-col gap-1\"><span class=\"flex flex-wrap items-center gap-2\"><span class=\"text-[0.9375rem] leading-[1.375rem] font-semibold text-ck-ink\">{}</span>{}</span><span class=\"text-[0.875rem] leading-5 text-ck-muted [overflow-wrap:anywhere]\">{}</span><span class=\"text-[0.8125rem] text-ck-faint tabular-nums\">{}</span></span></label><div class=\"absolute top-3 right-3 flex items-center\"><button type=\"button\" aria-label=\"{edit}\" title=\"{edit}\" class=\"{ICON_BUTTON}\">{}</button><button type=\"button\" aria-label=\"{remove}\" title=\"{remove}\" class=\"{ICON_BUTTON}\">{}</button></div></div>",
        if checked { CK_PICKED } else { CK_UNPICKED },
        if checked { " checked=\"\"" } else { "" },
        esc(get("id")),
        super::radio_dot(checked),
        esc(name),
        tag.map(|t| format!("<span class=\"flex h-6 items-center rounded-[0.375rem] bg-ck-accent-lift px-2 text-[0.75rem] font-semibold text-ck-accent-ink uppercase\">{t}</span>")).unwrap_or_default(),
        esc(&line),
        esc(&display_phone(get("phone"))),
        icon("edit", "size-[1.125rem]"),
        icon("trash", "size-[1.125rem]")
    )
}

/// `CheckoutAddressBook` with cards: every saved address (the first picked), then "Add new
/// address", then the GST fields (`gst`).
pub fn address_book(p: &Json, gst: &str) -> String {
    let mut h = String::from("<div class=\"flex flex-col gap-3\"><fieldset class=\"flex flex-col gap-3 border-0! p-0!\"><legend class=\"sr-only\">Saved addresses</legend>");
    for (i, a) in arr(p, "addresses").iter().enumerate() {
        h += &saved_card(a, i == 0);
    }
    h += &format!(
        "</fieldset><button type=\"button\" class=\"flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-ck border! border-dashed! border-ck-line-strong! bg-transparent! text-[0.9375rem] font-semibold text-ck-ink outline-none transition-colors duration-150 hover:border-ck-muted/60 hover:bg-ck-field! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none\">{}Add new address</button>",
        icon("plus", "size-4")
    );
    h + gst + "</div>"
}

/// "Save this address as": Home, Office, Other, none picked (a signed-in shopper's new address).
pub fn label_picker(label: &str) -> String {
    let mut h = format!("<fieldset class=\"flex flex-col gap-2 border-0! p-0!\"><legend class=\"{CK_LABEL} mb-2!\">Save this address as</legend><div class=\"flex flex-wrap gap-2\">");
    for (tag, word) in [("home", "Home"), ("office", "Office"), ("other", "Other")] {
        h += &format!(
            "<label class=\"cursor-pointer rounded-full border border-ck-line bg-ck-field px-3.5 py-1.5 text-[0.8125rem] font-medium text-ck-ink transition-[border-color,background-color] duration-150 ease-out hover:border-ck-muted/50 has-[:checked]:border-ck-accent has-[:checked]:bg-ck-accent-soft has-[:focus-visible]:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none\"><input type=\"radio\" class=\"sr-only\" name=\"checkout-address-label\"{} value=\"{tag}\"/>{word}</label>",
            if label == tag { " checked=\"\"" } else { "" }
        );
    }
    h + "</div></fieldset>"
}

/// The Shipping card's line: the PIN code and city the dates are for, once six digits are in.
pub fn shipping_body(f: &Form) -> String {
    let pin = clean_pincode(&f.pincode);
    if !full_pincode(&pin) {
        return "Pick what suits you.".into();
    }
    let city = js_trim(&f.city);
    let place = if city.is_empty() { pin } else { format!("{pin}, {city}") };
    format!("Dates shown are for {place}.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn fills_in_from_the_account() {
        let me = json!({ "email": "a@b.in", "name": "Asha  Rani Verma", "phone": "+919812345670" });
        let f = prefill(&me, None, true);
        assert_eq!((f.name.as_str(), f.last_name.as_deref(), f.phone.as_str(), f.state.as_str()), ("Asha Rani", Some("Verma"), "9812345670", "HR"));
        let a = json!({ "name": "Ma", "phone": "98300 11122", "line1": "3 Lake Road", "line2": null, "city": "Kolkata", "stateCode": "WB", "pincode": "700029", "label": null });
        let f = prefill(&me, Some(&a), false);
        assert_eq!((f.name.as_str(), f.phone.as_str(), f.line2.as_str(), f.label.as_str()), ("Ma", "98300 11122", "", ""));
        // `??` keeps an empty string.
        assert_eq!(prefill(&json!({ "name": "X" }), Some(&json!({ "name": "" })), false).name, "");
    }

    #[test]
    fn checks_the_fields_the_gates_read() {
        let settings = json!({ "email": "required", "fields": { "name": "full", "company": "optional", "line2": "optional" } });
        let me = json!({ "email": "a@b.in" });
        let ok = Form { name: "A".into(), email: "a@b.in".into(), phone: "9812345670".into(), line1: "1".into(), city: "Jaipur".into(), state: "RJ".into(), pincode: "302 001".into(), ..Default::default() };
        assert_eq!(wrong(&ok, &settings, &me), (false, false));
        assert_eq!(wrong(&Form { state: "HR".into(), ..ok.clone() }, &settings, &me), (false, true), "state does not match the PIN");
        assert_eq!(wrong(&Form { pincode: "902001".into(), state: "XX".into(), ..ok.clone() }, &settings, &me), (false, false), "army post is not checked");
        assert_eq!(wrong(&Form { phone: "5812345670".into(), ..ok.clone() }, &settings, &me), (true, true));
        assert_eq!(wrong(&Form { email: "a@b.c".into(), ..ok.clone() }, &settings, &me), (true, true));
        assert_eq!(wrong(&Form { email: "".into(), ..ok.clone() }, &json!({ "email": "optional", "fields": {} }), &json!({})), (false, false));
        assert!(email_ok("a.b@c.co") && email_ok("x@a.b.cd") && !email_ok("a@@b.cd") && !email_ok("a@.cd") && !email_ok("@b.cd"));
    }

    #[test]
    fn opens_on_the_first_open_step_or_the_link() {
        assert_eq!(opening_step(false, false, None), 0);
        assert_eq!(opening_step(true, false, None), 1);
        assert_eq!(opening_step(true, true, None), 2);
        assert_eq!(opening_step(true, true, Some("payment")), 3);
        assert_eq!(opening_step(true, true, Some(" Delivery ")), 2);
        assert_eq!(opening_step(true, true, Some("contact")), 0);
        assert_eq!(opening_step(true, false, Some("payment")), 1);
        assert_eq!(opening_step(false, false, Some("address")), 0);
        assert_eq!(opening_step(true, true, Some("shipping-now")), 2);
    }

    #[test]
    fn formats_numbers_as_the_picker_does() {
        assert_eq!(national(""), Some(String::new()));
        assert_eq!(national("98123 45670").as_deref(), Some("98123 45670"));
        assert_eq!(national("9812345670").as_deref(), Some("98123 45670"));
        assert_eq!(national("+919812345670"), None);
        assert_eq!(national("09812345670"), None);
        assert_eq!(national("98123-45670"), None);
        assert_eq!(national("+14155550100"), None);
        assert_eq!(national("0112345678"), None);
        assert_eq!(readable_phone("919812345670"), "+91 98123 45670");
        assert_eq!(display_phone("98123 45670"), "+91 98123 45670");
        assert_eq!(display_phone("12345"), "+9112345");
    }
}
