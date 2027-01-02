//! The checkout form page's server HTML (`/checkout`, `/checkout/now`; Rust checkout step 10):
//! React's `CheckoutForm` (`components/checkout/checkout-form.tsx`) drawn from the props
//! `app/-s/[storeId]/checkout/page.tsx` gives it, byte-equal with its server render on
//! `testdata/checkout_page_cases.json` (`tools/page_parity/gen_checkout_page.tsx`).
//!
//! That server render is the first paint before the form hydrates: the contact step, every other
//! step mounted but hidden, the summary, the locked Pay button. The draft, the remembered
//! details, GST and the courier quote all arrive later, in effects, on both sides.
//!
//! - `hand_back`: the props Rust does not draw (a signed-in shopper, a guest back from a failed
//!   payment, the phone code step, a market abroad, a deposit pre-order, the EMI app's plans,
//!   a gift-card-only or sold-out basket, anything it does not know), from the props alone.
//! - `main_html`: `CheckoutForm`'s HTML; `preloads`: the logo pictures React hoists.
//!
//! Only shadow mode uses this today (`actions/checkout/page_plan.rs`): Next still serves the page.
//! Nothing here reads a database, calls a gateway or a courier, or sees a key.
//!
//! Written differently from React on purpose: `useId` ids (the summary fold-out, the discount
//! input) are fixed (`SUMMARY_ID`, `DISCOUNT_ID`); the parity test maps React's to them.

mod offers;
mod signed_in;
#[cfg(test)]
mod tests;

use super::account::addresses::STATES;
use super::main_product::emi::{self as emi_app, Emi};
use super::main_product::html::{esc, store_money};
use signed_in::Form;
use crate::actions::checkout::summary::checkout_totals;
use serde_json::{json, Value as Json};
use std::sync::OnceLock;

/// The summary fold-out's region id (React's `useId()` in `SummaryDisclosure`).
pub const SUMMARY_ID: &str = "ck-summary";
/// The discount code input's id (React's `useId()` in `CodeEntry`).
pub const DISCOUNT_ID: &str = "ck-discount";

const CK_CARD: &str = "rounded-[calc(var(--ck-radius)*1.2)] bg-ck-bg [box-shadow:var(--ck-section-shadow)]";
const CK_PANEL: &str = "rounded-[calc(var(--ck-radius)*1.2)] bg-ck-bg [--ck-field:var(--ck-canvas)] [box-shadow:var(--ck-section-shadow)]";
const CK_LIFT: &str = "motion-safe:animate-[ck-lift_280ms_var(--ease-out)_both] motion-reduce:animate-[sf-fade_200ms_var(--ease-out)_both]";
const CK_LABEL: &str = "text-[0.8125rem] font-medium text-ck-ink";
const CK_INPUT: &str = "block w-full rounded-ck border border-ck-line bg-ck-field px-3.5 text-[1rem]! text-ck-ink! outline-none lg:text-[0.9375rem]! transition-[border-color,box-shadow] duration-150 placeholder:text-ck-muted/70 hover:border-ck-muted/50 focus:border-ck-accent-lift focus:[box-shadow:0_0_0_1px_var(--ck-accent-lift)] focus-within:border-ck-accent-lift focus-within:[box-shadow:0_0_0_1px_var(--ck-accent-lift)] disabled:opacity-60 motion-reduce:transition-none aria-invalid:border-ck-danger aria-invalid:focus:[box-shadow:0_0_0_3px_var(--ck-danger-ring)] [&:is(input):read-only]:bg-ck-soft [&:is(input):read-only]:text-ck-muted!";
const CK_BUTTON_PRIMARY: &str = "inline-flex h-13 w-full items-center justify-center gap-2 whitespace-nowrap rounded-ck-button! bg-ck-button! px-6 text-[0.9375rem]! font-semibold! tracking-normal! text-ck-button-ink! [box-shadow:0_1px_2px_rgb(0_0_0/0.3),inset_0_1px_0_rgb(255_255_255/0.2)] outline-none touch-manipulation transition-[filter,scale,box-shadow] duration-(--duration-press) ease-out hover:brightness-[1.08] active:scale-(--motion-press-scale) focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:brightness-100 disabled:active:scale-100";
const CK_BUTTON_SECONDARY: &str = "inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-ck-button! border! border-ck-line! bg-ck-field! px-4 text-[0.9375rem]! font-medium! text-ck-ink! no-underline outline-none transition-colors duration-150 hover:bg-ck-soft! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none";
const HEADER_ACTION: &str = "inline-flex min-h-11 items-center gap-1.5 rounded-ck text-[0.8125rem] font-medium text-ck-muted! no-underline outline-none transition-colors duration-150 hover:text-ck-ink! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none";
const GLASS: &str = "<div aria-hidden=\"true\" class=\"pointer-events-none absolute inset-0 -z-10\"><div class=\"absolute -top-[5.625rem] -left-[3.75rem] h-[16.25rem] w-[26.25rem] rounded-full bg-ck-glass-blob opacity-90 blur-[3.75rem]\"></div><div class=\"absolute -right-[3.75rem] -bottom-[5rem] h-[13.75rem] w-[22.5rem] rounded-full bg-ck-glass-blob opacity-60 blur-[3.75rem]\"></div><div class=\"absolute top-[7.5rem] left-[45%] h-[10rem] w-[16.25rem] rounded-full bg-ck-glass-blob opacity-35 blur-[3.75rem]\"></div><div class=\"absolute -top-[2.5rem] -left-[7.5rem] h-[4.375rem] w-[56.25rem] -rotate-14 bg-ck-glass-streak opacity-90 blur-[2.25rem]\"></div><div class=\"absolute inset-0 bg-ck-glass-fill\"></div></div>";
const CHIP: &str = "inline-flex w-fit max-w-full items-center rounded-full px-2 py-0.5 text-[0.75rem] leading-snug font-semibold tabular-nums";
const CHIP_SAVE: &str = "bg-[color-mix(in_srgb,#1f7a3d_14%,transparent)] text-[color-mix(in_srgb,#1f7a3d_45%,currentColor)]";
const CHIP_EXTRA: &str = "bg-[color-mix(in_srgb,var(--ck-accent,#7c3aed)_18%,transparent)] text-[color-mix(in_srgb,var(--ck-accent,#7c3aed)_55%,currentColor)]";
const STRUCK: &str = "<s class=\"text-[0.8125rem] font-normal opacity-70\"><span class=\"sr-only\">Usual price<!-- --> </span>";
const BADGE: &str = "flex h-6 items-center rounded-[0.375rem] bg-ck-accent-lift px-2 text-[0.75rem] font-semibold text-ck-accent-ink";

/// `CHECKOUT_TEXT_KEYS` (`core/checkout/content-text.ts`): the words a store may change.
const TEXT_KEYS: [&str; 28] = [
    "sections.label.contact",
    "sections.label.address",
    "sections.label.shipping",
    "sections.label.payment",
    "express.heading",
    "fields.phone",
    "fields.phoneHint",
    "fields.email",
    "fields.emailOptional",
    "marketing.shareOrder",
    "fields.name",
    "fields.firstName",
    "fields.lastName",
    "fields.company",
    "fields.companyOptional",
    "fields.pincode",
    "fields.line1",
    "fields.line1Placeholder",
    "fields.line2",
    "fields.line2Required",
    "fields.city",
    "fields.state",
    "fields.note",
    "fields.notePlaceholder",
    "business",
    "summary",
    "placeOrder",
    "taxes",
];

/// `EMI_PAY_CHOICES` and `METHOD_OF` (`lib/checkout-pay.ts`): `?pay=` and the way to pay it opens.
const PAY_CHOICES: [(&str, &str); 4] =
    [("snapmint", "snapmint"), ("velocity", "velocity"), ("razorpay_emi", "razorpay"), ("cashfree_emi", "cashfree")];

/// The pictures React and Rust both draw: every `CheckoutIcon` body and `PAYMENT_LOGOS`, written
/// by the parity generator from React's own components.
fn assets() -> &'static Json {
    static ASSETS: OnceLock<Json> = OnceLock::new();
    ASSETS.get_or_init(|| serde_json::from_str(include_str!("assets.json")).unwrap_or(Json::Null))
}

fn icon(name: &str, class: &str) -> String {
    let body = assets().pointer(&format!("/icons/{name}")).and_then(Json::as_str).unwrap_or("");
    format!("<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\" class=\"inline-block! h-auto shrink-0 {class}\">{body}</svg>")
}

fn logo(name: &str) -> String {
    esc(assets().pointer(&format!("/logos/{name}")).and_then(Json::as_str).unwrap_or(""))
}

fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

fn truthy_str<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    s(v, k).filter(|x| !x.is_empty())
}

/// JS truthiness of a JSON value (missing is undefined).
fn truthy(v: Option<&Json>) -> bool {
    match v {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(Json::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Json::String(x)) => !x.is_empty(),
        Some(_) => true,
    }
}

fn num(v: &Json, k: &str) -> f64 {
    v.get(k).and_then(Json::as_f64).unwrap_or(0.0)
}

fn arr<'a>(v: &'a Json, k: &str) -> &'a [Json] {
    v.get(k).and_then(Json::as_array).map_or(&[], Vec::as_slice)
}

fn money(paise: f64) -> String {
    store_money(paise.round() as i64, None)
}

/// React's text-then-expression separator: `<!-- -->` only when both sides draw text.
fn joined(a: &str, b: &str) -> String {
    if a.is_empty() || b.is_empty() {
        format!("{}{}", esc(a), esc(b))
    } else {
        format!("{}<!-- -->{}", esc(a), esc(b))
    }
}

/// A JS number as `${n}` writes it.
fn js_num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

fn is_lender(id: &str) -> bool {
    id == "snapmint" || id == "velocity"
}

fn id_of(m: &Json) -> &str {
    s(m, "id").unwrap_or("")
}

/// `takesUpi` (`lib/checkout-preview.ts`).
fn takes_upi(m: &Json) -> bool {
    match id_of(m) {
        "decentro" => true,
        "razorpay" | "cashfree" => match m.get("methods").and_then(Json::as_array) {
            None => true,
            Some(a) => a.iter().any(|x| x.as_str() == Some("upi")),
        },
        _ => false,
    }
}

/// `methodRank`.
fn method_rank(m: &Json) -> u8 {
    match id_of(m) {
        "cod" => 4,
        "decentro" => 0,
        _ if takes_upi(m) => 1,
        "razorpay" | "cashfree" | "snapmint" | "velocity" => 2,
        _ => 3,
    }
}

fn gateway_brand(id: &str) -> Option<&'static str> {
    match id {
        "razorpay" => Some("Razorpay"),
        "cashfree" => Some("Cashfree"),
        "snapmint" => Some("Snapmint"),
        "velocity" => Some("Velocity"),
        _ => None,
    }
}

fn online_name(id: &str) -> Option<&'static str> {
    match id {
        "upi" => Some("UPI"),
        "card" => Some("Cards"),
        "netbanking" => Some("Netbanking"),
        "wallet" => Some("Wallets"),
        "emi" => Some("EMI and pay later"),
        _ => None,
    }
}

/// The store's words over ours (`applyCheckoutText`): a string override for a known key.
struct Words<'a>(&'a Json);

impl Words<'_> {
    fn get(&self, key: &str, ours: &str) -> String {
        if !TEXT_KEYS.contains(&key) {
            return ours.to_string();
        }
        match self.0.get(key).and_then(Json::as_str) {
            Some(v) => v.to_string(),
            None => ours.to_string(),
        }
    }
}

/// String-or-null fields, each present or absent.
fn strings_or_null(v: &Json, keys: &[&str]) -> bool {
    keys.iter().all(|k| matches!(v.get(*k), None | Some(Json::Null) | Some(Json::String(_))))
}

/// A signed-in shopper's account and saved addresses in the shapes the page reads.
fn account_shape_ok(p: &Json) -> bool {
    let c = &p["customer"];
    c.is_object()
        && strings_or_null(c, &["email", "name", "phone"])
        && p.get("addresses").is_some_and(Json::is_array)
        && arr(p, "addresses").iter().all(|a| {
            a.is_object()
                && ["id", "name", "line1", "city", "stateCode", "pincode", "phone"].iter().all(|k| a.get(*k).is_some_and(Json::is_string))
                && strings_or_null(a, &["line2", "label"])
        })
}

/// What the form holds and the step it opens on at first paint: a guest starts empty on
/// Contact; a signed-in shopper starts from their account and first saved address.
fn opening(p: &Json, step: Option<&str>) -> (Form, usize) {
    if !truthy(p.get("customer")) {
        return (Form { state: "HR".into(), ..Default::default() }, 0);
    }
    let settings = &p["settings"];
    let split = settings.pointer("/fields/name").and_then(Json::as_str) == Some("split");
    let form = signed_in::prefill(&p["customer"], arr(p, "addresses").first(), split);
    let (contact_bad, any_bad) = signed_in::wrong(&form, settings, &p["customer"]);
    let at = signed_in::opening_step(!contact_bad, !any_bad, step);
    (form, at)
}

/// Why Rust does not draw this page from these props, or None when it does. Every answer is a
/// hand-back to Next, never a guess. `step`: the page's `?step=` (a signed-in shopper may open
/// on it).
pub fn hand_back(p: &Json, path: &str, step: Option<&str>) -> Option<&'static str> {
    if !p.is_object() || !p["cart"].is_object() || !p["settings"].is_object() || !p["look"].is_object() {
        return Some("checkout-page:shape");
    }
    if path != "/checkout" && path != "/checkout/now" {
        return Some("checkout-page:path");
    }
    if truthy(p.get("customer")) {
        if !account_shape_ok(p) {
            return Some("checkout-page:shape");
        }
        let (form, at) = opening(p, step);
        // The phone picker's number, as `react-phone-number-input` formats it.
        if signed_in::national(&form.phone).is_none() {
            return Some("checkout-page:phone");
        }
        // Pay unlocked, the agreement and the pay note: not drawn yet.
        if at == 3 {
            return Some("checkout-page:payment-step");
        }
    } else if !arr(p, "addresses").is_empty() {
        return Some("checkout-page:addresses");
    }
    if truthy(p.get("returned")) {
        return Some("checkout-page:returned");
    }
    if truthy(p.get("phoneCode")) {
        return Some("checkout-page:phone-code");
    }
    let countries = arr(p, "countries");
    if !countries.iter().all(|c| c.as_str() == Some("IN")) || countries.len() > 1 || truthy(p.get("abroadStore")) {
        return Some("checkout-page:abroad");
    }
    let deposit = &p["deposit"];
    if num(deposit, "laterPaise") != 0.0 || truthy(deposit.get("nonRefundableDays")) {
        return Some("checkout-page:deposit");
    }
    if offers::config(p.get("emiOffers")).is_err() {
        return Some("checkout-page:emi-shape");
    }
    if p.get("emiMinPaise").is_some_and(|v| !v.is_null() && v.as_f64().is_none_or(|f| f.fract() != 0.0)) {
        return Some("checkout-page:shape");
    }
    if truthy(p.get("storeCreditPaise")) {
        return Some("checkout-page:store-credit");
    }
    let lines = arr(&p["cart"], "lines");
    if lines.is_empty() {
        return Some("checkout-page:empty-cart");
    }
    if lines.iter().all(|l| truthy(l.get("giftCard"))) {
        return Some("checkout-page:digital-only");
    }
    for l in lines {
        if !truthy(l.get("giftCard")) && num(l, "available") < 1.0 && !truthy(l.get("preorder")) {
            return Some("checkout-page:sold-out");
        }
        if let Some(kind) = l.get("dealExtra").filter(|d| !d.is_null()) {
            if !matches!(s(kind, "kind"), Some("gift" | "addon")) {
                return Some("checkout-page:deal");
            }
        }
    }
    for m in arr(p, "methods") {
        if truthy(m.get("abroad")) {
            return Some("checkout-page:abroad");
        }
        if truthy(m.get("blocked")) {
            return Some("checkout-page:lender-blocked");
        }
    }
    let sign_in = &p["signIn"];
    if sign_in.is_object() {
        let methods = arr(sign_in, "methods");
        if methods.is_empty() || !methods.iter().all(|m| matches!(m.as_str(), Some("email" | "sms" | "whatsapp"))) {
            return Some("checkout-page:sign-in");
        }
        if let Some(o) = sign_in.get("options").filter(|o| !o.is_null()) {
            if !arr(o, "social").iter().all(|x| matches!(x.as_str(), Some("google" | "apple" | "facebook"))) {
                return Some("checkout-page:sign-in");
            }
        }
    }
    None
}

/// What the form knows on its first render (`useCheckoutForm` before any effect).
struct Ck<'a> {
    p: &'a Json,
    words: Words<'a>,
    now: bool,
    signed_in: bool,
    form: Form,
    /// The step on screen: 0 Contact, 1 Address, 2 Delivery (Payment is handed back).
    at: usize,
    /// The EMI app's config (`emiOffers`), read by `hand_back` already.
    emi: Option<Emi>,
    totals: Json,
    pay_now: String,
    pay_label: String,
    emi_monthly: Option<String>,
    shortfall: Option<String>,
    names: Vec<&'static str>,
    item_count: f64,
}

/// `LIMITS` (`lib/lender-block.ts`): Snapmint's smallest and largest order.
const SNAPMINT_LIMITS: (f64, f64) = (19_900.0, 10_000_000.0);

/// `useLenderVisibility` at first paint: without a 10-digit Indian mobile the lenders are left
/// out; with one each stays, marked `blocked: "amount"` when the order is outside its limits
/// (`lenderBlockFor` with no answer from the lender yet).
fn lenders_shown(methods: &[Json], phone: &str, order_paise: f64) -> Vec<Json> {
    if signed_in::normalise_mobile(phone).is_none() {
        return methods.iter().filter(|m| !is_lender(id_of(m))).cloned().collect();
    }
    methods
        .iter()
        .map(|m| {
            let id = id_of(m);
            if !is_lender(id) {
                return m.clone();
            }
            let own = |k: &str| m.get("limits").and_then(|l| l.get(k)).and_then(Json::as_f64);
            let outside = (id == "snapmint" && (order_paise < SNAPMINT_LIMITS.0 || order_paise > SNAPMINT_LIMITS.1))
                || own("minPaise").is_some_and(|min| order_paise < min)
                || own("maxPaise").is_some_and(|max| order_paise > max);
            let mut m = m.clone();
            if outside {
                m["blocked"] = json!("amount");
            }
            m
        })
        .collect()
}

fn model<'a>(p: &'a Json, path: &str, step: Option<&str>) -> Ck<'a> {
    let (form, at) = opening(p, step);
    let signed_in = truthy(p.get("customer"));
    let emi = offers::config(p.get("emiOffers")).ok().flatten();
    let cart = &p["cart"];
    let methods = arr(p, "methods");
    let settings = &p["settings"];
    let mut ranked: Vec<(usize, &Json)> = methods.iter().enumerate().collect();
    ranked.sort_by(|a, b| method_rank(a.1).cmp(&method_rank(b.1)).then(a.0.cmp(&b.0)));
    let offered_ids: Vec<&str> = ranked.iter().map(|(_, m)| id_of(m)).collect();
    let preset = s(p, "pay")
        .and_then(|pay| PAY_CHOICES.iter().find(|(k, _)| *k == pay))
        .map(|(_, id)| *id)
        .filter(|id| offered_ids.contains(id));
    let picked = preset.or(offered_ids.first().copied()).unwrap_or("cod");
    let discount_paise = p.pointer("/discount/amountPaise").and_then(Json::as_f64).unwrap_or(0.0);
    let shown = lenders_shown(methods, &form.phone, (num(cart, "subtotalPaise") - discount_paise).max(0.0));
    let totals = checkout_totals(&json!({
        "cart": cart,
        "methods": shown,
        "settings": settings,
        "discountPaise": discount_paise,
        "shipping": null,
        "rate": null,
        "giftCards": [],
        "picked": picked,
        "pincode": form.pincode.clone(),
        "laterPaise": 0,
        "methodRules": p.get("methodRules").cloned().unwrap_or(Json::Null),
        "abroad": false,
        "storeCreditPaise": 0,
    }));
    let pay_now_paise = num(&totals, "payNowPaise");
    let pay_now = money(pay_now_paise);
    let cod = s(&totals, "payment") == Some("cod");
    let covered = truthy(totals.get("coveredByCards"));
    let words = Words(&p["text"]);
    let pay_label = if covered {
        words.get("placeOrder", "Place order")
    } else if cod {
        format!("Place order · {pay_now}")
    } else {
        format!("Pay {pay_now}")
    };
    // `payView`: the EMI app's cheapest monthly amount, else the older hint's common tenures.
    let emi_min = p.get("emiMinPaise").and_then(Json::as_f64);
    let emi_monthly = match emi.as_ref().and_then(|e| emi_app::cheapest_monthly(e, pay_now_paise.round() as i64)) {
        Some(monthly) => Some(money(monthly as f64)),
        None => emi_min.filter(|min| pay_now_paise >= *min && pay_now_paise > 0.0).map(|_| money((pay_now_paise / 12.0).ceil())),
    };
    let short = num(&totals, "shortfallPaise");
    let shortfall = (short > 0.0).then(|| {
        format!("The minimum order is {}. Add {} more to check out.", money(num(settings, "minimumOrderPaise")), money(short))
    });
    let offered = arr(&totals, "offered");
    let payment = s(&totals, "payment").unwrap_or("");
    let names: Vec<&'static str> = if covered {
        vec![]
    } else if let Some(b) = offered.iter().filter(|m| id_of(m) == payment).map(|m| gateway_brand(id_of(m))).next().flatten() {
        vec![b]
    } else {
        let mut v: Vec<&'static str> = vec![];
        for b in offered.iter().filter_map(|m| gateway_brand(id_of(m))) {
            if !v.contains(&b) {
                v.push(b);
            }
        }
        v
    };
    let item_count = arr(cart, "lines").iter().map(|l| num(l, "quantity")).sum();
    Ck { p, words, now: path == "/checkout/now", signed_in, form, at, emi, totals, pay_now, pay_label, emi_monthly, shortfall, names, item_count }
}

/// `whatsAppHelp`: a wa.me link for the shop's phone, or None.
fn whatsapp(phone: Option<&str>) -> Option<String> {
    let digits: String = phone.unwrap_or("").chars().filter(char::is_ascii_digit).collect();
    if digits.len() < 10 {
        return None;
    }
    Some(if digits.len() == 10 { format!("https://wa.me/91{digits}") } else { format!("https://wa.me/{digits}") })
}

/// The logo pictures React hoists into the head (`<link rel="preload" as="image">`), in order.
pub fn preloads(p: &Json) -> Vec<String> {
    let look = &p["look"];
    let Some(light) = truthy_str(look, "logoUrl") else { return vec![] };
    let mut out = vec![light.to_string()];
    if let Some(dark) = truthy_str(look, "logoDarkUrl") {
        out.push(dark.to_string());
    }
    out
}

/// `CheckoutBrand`.
fn brand(look: &Json) -> String {
    let name = s(look, "storeName").unwrap_or("");
    let light = truthy_str(look, "logoUrl");
    let dark = truthy_str(look, "logoDarkUrl");
    let mut h = String::from("<a href=\"/cart\" title=\"Back to cart\" class=\"flex min-h-9 min-w-0 items-center rounded-sm text-ck-ink! no-underline outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]\">");
    const IMG: &str = "h-8! w-auto! max-w-[11rem] object-contain object-left sm:h-9! sm:max-w-[12rem]";
    if let Some(url) = light {
        h += &format!("<img src=\"{}\" alt=\"{}\" class=\"{IMG}{}\"/>", esc(url), esc(name), if dark.is_some() { " ck-logo-light" } else { "" });
        if let Some(d) = dark {
            h += &format!("<img src=\"{}\" alt=\"{}\" class=\"ck-logo-dark {IMG}\"/>", esc(d), esc(name));
        }
    } else {
        h += &format!(
            "<span class=\"truncate text-[1.125rem] font-semibold tracking-[-0.02em] sm:text-[1.25rem]\">{}</span>",
            esc(if name.is_empty() { "Checkout" } else { name })
        );
    }
    h + "<span class=\"sr-only\">, <!-- -->Back to cart</span></a>"
}

/// `CheckoutCard`.
fn card(section: &str, title: &str, body: Option<&str>, active: bool, aside: &str, children: &str) -> String {
    let state = if active { format!("flex {CK_LIFT}") } else { "hidden".into() };
    format!(
        "<section id=\"checkout-section-{section}\" aria-labelledby=\"checkout-section-{section}-title\" tabindex=\"-1\" class=\"{state} scroll-mt-4 flex-col gap-6 outline-none\"><div class=\"flex items-start justify-between gap-4\"><div class=\"flex min-w-0 flex-col gap-1\"><h2 id=\"checkout-section-{section}-title\" class=\"font-ck! text-[1.5rem]! leading-[1.2]! font-bold! tracking-normal! normal-case! lg:text-[1.875rem]!\">{}</h2>{}</div>{aside}</div>{children}</section>",
        esc(title),
        body.filter(|b| !b.is_empty()).map(|b| format!("<p class=\"text-[0.9375rem] leading-[1.375rem] text-ck-muted\">{}</p>", esc(b))).unwrap_or_default()
    )
}

/// `CheckoutStepper` on the first step.
fn stepper(labels: &[String; 4]) -> String {
    let mut h = String::from("<nav aria-label=\"Checkout steps\"><ol class=\"m-0! flex list-none items-center gap-1.5 p-0! lg:gap-2.5\">");
    for (i, label) in labels.iter().enumerate() {
        let here = i == 0;
        let (dot, text) = if here {
            ("bg-ck-accent-lift text-ck-accent-ink", "font-semibold text-ck-ink  ")
        } else {
            ("border border-ck-line-strong text-ck-faint", "hidden font-medium lg:inline  text-ck-faint")
        };
        h += &format!(
            "<li class=\"flex shrink-0 items-center\"{}><span class=\"flex items-center gap-2\"><span class=\"grid size-6 shrink-0 place-items-center rounded-full text-[0.6875rem] font-semibold tabular-nums {dot}\">{}</span><span class=\"text-[0.8125rem] whitespace-nowrap {text}\">{}</span></span></li>",
            if here { " aria-current=\"step\"" } else { "" },
            i + 1,
            esc(label)
        );
        if i < 3 {
            let line = if i == 0 { "grow bg-linear-to-r from-ck-accent-lift to-ck-line-strong" } else { "grow-0 bg-ck-line-strong" };
            h += &format!("<li aria-hidden=\"true\" class=\"h-0.5 min-w-2.5 basis-2.5 rounded-full transition-[flex-grow] duration-300 ease-out motion-reduce:transition-none lg:min-w-3.5 lg:basis-3.5 {line}\"></li>");
        }
    }
    h + "</ol></nav>"
}

/// `CheckoutOtp` before a code is sent, then `CheckoutQuickSignIn` (as drawn on the server: no
/// device hints yet, so no Truecaller or passkey button).
fn contact(ck: &Ck) -> String {
    let sign_in = &ck.p["signIn"];
    let default_methods = [json!("email")];
    let methods: Vec<&str> = if sign_in.is_object() { arr(sign_in, "methods").iter().filter_map(Json::as_str).collect() } else { default_methods.iter().filter_map(Json::as_str).collect() };
    let required = s(sign_in, "checkout") == Some("account_required");
    let phone_methods: Vec<&str> = methods.iter().copied().filter(|m| *m != "email").collect();
    let both = methods.contains(&"email") && !phone_methods.is_empty();
    let phone = !phone_methods.is_empty();
    let channel = if phone { "phone" } else { "email" };
    let label = if both {
        "Phone number or email"
    } else if phone {
        "Mobile number"
    } else {
        "Email"
    };
    let mut h = String::from("<div class=\"flex flex-col gap-6\"><div class=\"flex flex-col gap-6\"><div class=\"flex flex-col gap-3\"><div class=\"flex flex-col gap-2\">");
    h += &format!("<label for=\"checkout-{channel}\" class=\"{CK_LABEL}\">{label}</label>");
    h += &format!("<div class=\"{} h-13 flex items-center gap-2.5\">", esc(CK_INPUT));
    if phone {
        h += "<span class=\"text-[0.9375rem] font-medium text-ck-muted\">+91</span><span aria-hidden=\"true\" class=\"h-5.5 w-px bg-ck-line\"></span>";
    }
    h += &format!(
        "<input id=\"checkout-{channel}\" class=\"min-w-0 flex-1 border-0! bg-transparent! p-0! text-[1rem]! text-ck-ink! outline-none placeholder:text-ck-muted/70 lg:text-[0.9375rem]!\" type=\"text\" inputMode=\"{}\" autoComplete=\"{}\" placeholder=\"{}\" value=\"\"/></div></div>",
        if both { "text" } else if phone { "tel" } else { "email" },
        if phone { "tel-national" } else { "email" },
        if phone { "98765 43210" } else { "you@example.com" }
    );
    if phone && phone_methods.len() > 1 {
        h += &format!("<fieldset class=\"flex flex-wrap items-center gap-x-5 gap-y-2 border-0! p-0!\"><legend class=\"{CK_LABEL} mb-2!\">Send the code by</legend>");
        for (i, m) in phone_methods.iter().enumerate() {
            h += &format!(
                "<label class=\"flex cursor-pointer items-center gap-2 text-[0.875rem]\"><input type=\"radio\" class=\"size-4 accent-[var(--ck-accent)]\" name=\"checkout-otp-method\"{} value=\"{m}\"/>{}</label>",
                if i == 0 { " checked=\"\"" } else { "" },
                if *m == "sms" { "SMS" } else { "WhatsApp" }
            );
        }
        h += "</fieldset>";
    }
    h += "</div><div aria-live=\"polite\" class=\"empty:hidden\"></div><div class=\"flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.875rem] text-ck-muted\">";
    if !required {
        h += &format!(
            "<span class=\"flex items-center gap-2 \">{}Just buying once?<button type=\"button\" class=\"font-semibold text-ck-ink underline underline-offset-2\">Check out as guest</button></span>",
            icon("key", "size-4")
        );
    }
    h += "</div>";
    if required {
        h += "<p class=\"text-[0.8125rem] text-ck-muted\">This shop needs an account to check out. Signing in creates one.</p>";
    }
    h += &format!("<button id=\"checkout-send-code\" type=\"button\" aria-busy=\"false\" class=\"{CK_BUTTON_PRIMARY} self-end max-lg:absolute! max-lg:size-px! max-lg:overflow-hidden max-lg:p-0! max-lg:opacity-0 lg:w-auto!\">Continue</button></div>");
    if let Some(o) = sign_in.get("options").filter(|o| o.is_object()) {
        let social: Vec<&str> = arr(o, "social").iter().filter_map(Json::as_str).collect();
        if !social.is_empty() {
            let back = if ck.now { "%2Fcheckout%2Fnow" } else { "%2Fcheckout" };
            h += "<div class=\"flex flex-col gap-2.5\"><p class=\"flex items-center gap-3 text-[0.8125rem] text-ck-muted\" aria-hidden=\"true\"><span class=\"h-px flex-1 bg-ck-line\"></span>or<span class=\"h-px flex-1 bg-ck-line\"></span></p>";
            for provider in social {
                let name = match provider {
                    "google" => "Google",
                    "apple" => "Apple",
                    _ => "Facebook",
                };
                h += &format!("<a class=\"{CK_BUTTON_SECONDARY} w-full\" href=\"/account/login/social/{provider}?return_to={back}&amp;remember=1\">Continue with {name}</a>");
            }
            h += "</div>";
        }
    }
    h + "</div>"
}

/// `CheckoutField` with no error, hint, prefix or trailing part.
struct Field<'a> {
    id: &'a str,
    label: &'a str,
    /// The input's `type`.
    kind: &'a str,
    required: bool,
    input_mode: Option<&'a str>,
    auto: &'a str,
    placeholder: Option<&'a str>,
    max: Option<u32>,
    read_only: bool,
    value: &'a str,
}

/// A plain text field (`CheckoutField` with `type="text"`).
fn text<'a>(id: &'a str, label: &'a str, required: bool, auto: &'a str, placeholder: Option<&'a str>, value: &'a str) -> Field<'a> {
    Field { id, label, kind: "text", required, input_mode: None, auto, placeholder, max: None, read_only: false, value }
}

fn field(f: Field) -> String {
    let star = if f.required { "<span aria-hidden=\"true\" class=\"ms-0.5 text-ck-danger\">*</span>" } else { "" };
    let mut input = format!("<input id=\"{}\" class=\"{} h-13  \" type=\"{}\"", f.id, esc(CK_INPUT), f.kind);
    if let Some(m) = f.input_mode {
        input += &format!(" inputMode=\"{m}\"");
    }
    if f.required {
        input += " required=\"\" aria-required=\"true\"";
    }
    input += &format!(" autoComplete=\"{}\"", f.auto);
    if let Some(ph) = f.placeholder {
        input += &format!(" placeholder=\"{}\"", esc(ph));
    }
    if let Some(m) = f.max {
        input += &format!(" maxLength=\"{m}\"");
    }
    if f.read_only {
        input += " readOnly=\"\"";
    }
    input += &format!(" name=\"{}\" value=\"{}\"/>", f.id, esc(f.value));
    format!(
        "<div class=\"flex min-w-0 flex-col gap-2\"><label for=\"{}\" class=\"{CK_LABEL}\">{}{star}</label><div class=\"relative\">{input}</div></div>",
        f.id,
        esc(f.label)
    )
}

/// `CheckoutGstFields` closed (the business box unticked), when the store asks for GST numbers.
fn gst(ck: &Ck) -> String {
    if !truthy(ck.p["settings"].get("gstin")) {
        return String::new();
    }
    format!(
        "<div class=\"flex flex-col gap-3 pt-1\"><label class=\"flex w-fit cursor-pointer items-center gap-2 text-[0.8125rem] text-ck-ink/85\"><input type=\"checkbox\" class=\"size-4 cursor-pointer rounded accent-[var(--ck-accent)]\"/>{}</label></div>",
        esc(&ck.words.get("business", "This is a business address (add GST)"))
    )
}

/// `CheckoutAddressFields` and `CheckoutGstFields` inside the address panel, in India, filled in
/// from the form (a signed-in shopper with no saved address starts with their name, and tags
/// the new address). No PIN code line: the PIN code is empty on this path.
fn address(ck: &Ck) -> String {
    let w = &ck.words;
    let f = &ck.form;
    let fields = &ck.p["settings"]["fields"];
    let name_mode = s(fields, "name");
    let company = s(fields, "company");
    let line2 = s(fields, "line2");
    let mut h = format!("<div class=\"flex flex-col gap-4\"><div class=\"{CK_PANEL} flex flex-col gap-4 p-5\"><div class=\"flex flex-col gap-4\"><div class=\"grid gap-4 sm:grid-cols-2 sm:items-end\">");
    h += &field(Field {
        id: "checkout-pincode",
        label: &w.get("fields.pincode", "PIN code"),
        kind: "text",
        required: true,
        input_mode: Some("numeric"),
        auto: "postal-code",
        placeholder: Some("110001"),
        max: Some(7),
        read_only: false,
        value: &f.pincode,
    });
    h += "<div aria-live=\"polite\" class=\"-mt-1 empty:hidden sm:mt-0 sm:flex sm:h-13 sm:items-center\"></div></div>";
    if name_mode == Some("split") {
        h += "<div class=\"grid gap-3 sm:grid-cols-2\">";
        h += &field(text("checkout-name", &w.get("fields.firstName", "First name"), true, "given-name", None, &f.name));
        h += &field(text("checkout-lastName", &w.get("fields.lastName", "Last name"), true, "family-name", None, f.last_name.as_deref().unwrap_or("")));
        h += "</div>";
    } else {
        h += &field(text("checkout-name", &w.get("fields.name", "Full name"), true, "name", Some("As on your ID"), &f.name));
    }
    if company != Some("hidden") {
        let required = company == Some("required");
        let label = if required { w.get("fields.company", "Company name") } else { w.get("fields.companyOptional", "Company name (optional)") };
        h += &field(text("checkout-businessName", &label, required, "organization", None, ""));
    }
    let line1_placeholder = w.get("fields.line1Placeholder", "Flat 4B, Palm Residency, Sector 14");
    h += &field(text("checkout-line1", &w.get("fields.line1", "House number, street, area"), true, "address-line1", Some(&line1_placeholder), &f.line1));
    h += &format!("<div class=\"grid grid-cols-2 gap-3 sm:gap-4 {}\">", if line2 == Some("hidden") { "" } else { "sm:grid-cols-3" });
    if line2 != Some("hidden") {
        let required = line2 == Some("required");
        let label = if required { w.get("fields.line2Required", "Landmark") } else { w.get("fields.line2", "Landmark (optional)") };
        h += "<div class=\"col-span-2 sm:col-span-1\">";
        h += &field(text("checkout-line2", &label, required, "address-line2", Some("Near the metro"), &f.line2));
        h += "</div>";
    }
    h += &field(text("checkout-city", &w.get("fields.city", "City"), true, "address-level2", None, &f.city));
    // `CheckoutSelect` for the state, closed, on the form's state (Haryana to start, `EMPTY_FORM`).
    h += &format!(
        "<div class=\"relative flex min-w-0 flex-col gap-2\"><span id=\"checkout-stateCode-label\" class=\"{CK_LABEL}\">{}<span aria-hidden=\"true\" class=\"ms-0.5 text-ck-danger\">*</span></span><select aria-hidden=\"true\" tabindex=\"-1\" name=\"checkout-stateCode\" autoComplete=\"address-level1\" class=\"sr-only\">",
        esc(&w.get("fields.state", "State"))
    );
    for (code, name) in STATES {
        h += &format!("<option value=\"{code}\"{}>{}</option>", if code == f.state { " selected=\"\"" } else { "" }, esc(name));
    }
    let shown = STATES.iter().find(|(c, _)| *c == f.state).map_or("", |(_, n)| n);
    h += &format!(
        "</select><button id=\"checkout-stateCode\" type=\"button\" aria-haspopup=\"listbox\" aria-expanded=\"false\" aria-labelledby=\"checkout-stateCode-label checkout-stateCode\" class=\"{} h-13 flex cursor-pointer items-center gap-2 text-left\"><span class=\"min-w-0 flex-1 truncate\">{}</span>{}</button></div>",
        esc(CK_INPUT),
        esc(shown),
        icon("chevron", "size-4 shrink-0 text-ck-muted")
    );
    h += "</div>";
    if ck.signed_in {
        h += &signed_in::label_picker(&f.label);
    }
    h += "</div></div>";
    h += &gst(ck);
    h + "</div>"
}

/// `methodView`.
fn method_view(m: &Json) -> (String, Option<String>, &'static str, Option<&'static str>) {
    let id = id_of(m);
    match id {
        "cod" => ("Cash on delivery".into(), Some("Pay in cash when your order arrives".into()), "cash", None),
        "decentro" => ("UPI".into(), Some("Google Pay, PhonePe, Paytm or any UPI app".into()), "phone", Some("Decentro")),
        "snapmint" => ("Snapmint".into(), Some("EMI on UPI & cards, no credit card needed".into()), "card", None),
        "velocity" => ("Velocity".into(), Some("Pay a small part now, the rest in easy parts".into()), "card", None),
        "manual" => {
            let kinds: Vec<&str> = arr(m, "manualKinds").iter().filter_map(Json::as_str).collect();
            let kinds_set = m.get("manualKinds").and_then(Json::as_array).map(|a| a.len());
            let title = if kinds_set == Some(1) {
                if kinds.first() == Some(&"upi") { "UPI ID" } else { "Bank deposit" }
            } else {
                "UPI ID or bank deposit"
            };
            (title.into(), Some("We confirm your order once the money arrives".into()), "bank", None)
        }
        _ => match gateway_brand(id) {
            Some(brand) => {
                let names: Vec<&str> = arr(m, "methods").iter().filter_map(|x| x.as_str().and_then(online_name)).collect();
                let hint = if names.is_empty() {
                    if takes_upi(m) { "UPI, cards and more".to_string() } else { "Cards and netbanking".to_string() }
                } else {
                    names.join(" · ")
                };
                (brand.into(), Some(hint), if takes_upi(m) { "phone" } else { "card" }, Some(brand))
            }
            None => (s(m, "label").unwrap_or("").to_string(), None, "card", None),
        },
    }
}

/// `formatPaymentAdjustment`.
fn format_adjustment(adj: &Json) -> String {
    let value = num(adj, "value");
    let sign = if value < 0.0 { '−' } else { '+' };
    let abs = value.abs();
    if s(adj, "type") == Some("percent") {
        let pct = abs / 100.0;
        let text = if pct.fract() == 0.0 { js_num(pct) } else { format!("{pct:.2}").trim_end_matches('0').to_string() };
        return format!("{sign}{text}%");
    }
    let rupees = abs / 100.0;
    let text = if rupees.fract() == 0.0 { js_num(rupees) } else { format!("{rupees:.2}") };
    format!("{sign}₹{text}")
}

fn radio_dot(checked: bool) -> String {
    let (ring, dot) = if checked { ("border-ck-accent-lift bg-transparent", "scale-100 opacity-100") } else { ("border-ck-muted/45 bg-ck-bg", "scale-50 opacity-0") };
    format!("<span aria-hidden=\"true\" class=\"grid size-5 shrink-0 place-items-center rounded-full border-2 transition-[background-color,border-color] duration-150 ease-out motion-reduce:transition-none {ring}\"><span class=\"size-2.5 rounded-full bg-ck-accent-lift transition-[opacity,scale] duration-150 ease-out motion-reduce:scale-100 {dot}\"></span></span>")
}

/// `PaymentMark` as a chip.
fn mark(name: &str) -> String {
    let logo_name = match name {
        "UPI" => Some("upi"),
        "VISA" => Some("visa"),
        "Mastercard" => Some("mastercard"),
        "RuPay" => Some("rupay"),
        _ => None,
    };
    if let Some(l) = logo_name {
        return format!("<span class=\"inline-flex h-6.5 w-10 items-center justify-center rounded-[0.3125rem] bg-ck-qr\"><img src=\"{}\" alt=\"\" class=\"block h-auto! max-h-4! w-auto! max-w-8!\"/></span>", logo(l));
    }
    let (bg, fg, border, italic) = match name {
        "GPay" => ("#FFFFFF", "#3C4043", true, false),
        "PhonePe" => ("#5F259F", "#FFFFFF", false, false),
        "Paytm" => ("#FFFFFF", "#00B9F1", true, false),
        "AMEX" => ("#2E77BC", "#FFFFFF", false, false),
        _ => ("#FFFFFF", "#003087", true, true),
    };
    format!(
        "<span style=\"background-color:{bg};color:{fg}\" class=\"inline-flex h-5 items-center rounded-[0.25rem] px-1.5 text-[0.5625rem] leading-none font-extrabold tracking-[0.02em] sm:h-[1.375rem] sm:text-[0.625rem] {} {}\">{name}</span>",
        if border { "border border-ck-line" } else { "" },
        if italic { "italic" } else { "" }
    )
}

/// `PaymentMethods`.
fn payment_methods(ck: &Ck, recommended: Option<&str>) -> String {
    let t = &ck.totals;
    let selected = s(t, "payment").unwrap_or("");
    let cod_blocked = truthy(t.get("codBlocked"));
    let cod_note = truthy_str(t, "codNote");
    let mut h = String::from("<fieldset class=\"border-0! p-0!\"><legend class=\"sr-only\">Payment</legend><div class=\"divide-y divide-ck-line overflow-hidden rounded-[calc(var(--ck-radius)*1.6)] bg-ck-bg [box-shadow:var(--ck-section-shadow)]\">");
    for m in arr(t, "offered") {
        let id = id_of(m);
        let (title, hint, view_icon, brand) = method_view(m);
        let checked = selected == id;
        let lender_block = truthy_str(m, "blocked");
        let blocked = lender_block.is_some() || (id == "cod" && cod_blocked);
        // `lenderBlockNote`: only the amount is known at first paint (no lender has answered).
        let lender_note = lender_block.map(|_| {
            if id == "velocity" {
                "Velocity pay later can't take this order amount. Please choose another way to pay."
            } else {
                "Snapmint EMI is for orders from ₹199 to ₹1,00,000. Please choose another way to pay."
            }
        });
        let note = if lender_note.is_some() { lender_note } else if id == "cod" { cod_note } else { None };
        let adj = m.get("adjustment").filter(|a| a.is_object() && num(a, "value") != 0.0);
        let adjustment = adj.map(format_adjustment);
        let saving = m.get("adjustment").map_or(0.0, |a| num(a, "value")) < 0.0;
        let marks: Vec<&str> = if id == "decentro" {
            vec!["GPay", "PhonePe", "Paytm"]
        } else if id == "razorpay" || id == "cashfree" {
            let cards = match m.get("methods").and_then(Json::as_array) {
                None => true,
                Some(a) => a.iter().any(|x| x.as_str() == Some("card")),
            };
            let mut v = vec![];
            if takes_upi(m) {
                v.push("UPI");
            }
            if cards {
                v.extend(["VISA", "Mastercard", "RuPay"]);
            }
            v
        } else {
            vec![]
        };
        let kinds = m.get("manualKinds").and_then(Json::as_array);
        let pic = if id == "razorpay" {
            Some("razorpay")
        } else if id == "decentro" || (id == "manual" && kinds.is_some_and(|k| k.len() == 1 && k[0].as_str() == Some("upi"))) {
            Some("upi")
        } else {
            None
        };
        let detail = match id {
            "decentro" => Some(format!("Pay {} straight from your bank with any UPI app. On a phone your app opens; on a computer you scan a QR code.", ck.pay_now)),
            "snapmint" => Some("Pay a small part now and the rest in monthly EMIs. You pick a plan and approve it on Snapmint's page, then come back here.".into()),
            "velocity" => Some("Pay a small part now and the rest in easy parts. You approve the plan on Velocity's page, then come back here.".into()),
            _ => brand.map(|b| format!("You finish on {b}'s secure screen.")),
        };
        h += &format!(
            "<div data-method=\"{}\" class=\"transition-[box-shadow,background-color] duration-150 ease-out motion-reduce:transition-none {}\"><label class=\"flex items-start gap-3 p-4 has-[:focus-visible]:[box-shadow:inset_0_0_0_2px_var(--ck-accent)] {}\"><input type=\"radio\"{} class=\"peer sr-only\" name=\"payment\"{} value=\"{}\"/><span class=\"flex h-9 shrink-0 items-center\">{}</span><span class=\"grid size-9 shrink-0 place-items-center rounded-full bg-ck-qr\">{}</span>",
            esc(id),
            if checked { "bg-ck-accent-soft" } else { "hover:bg-ck-soft" },
            if blocked { "cursor-not-allowed opacity-55" } else { "cursor-pointer" },
            // React writes `disabled` before the class, `checked` just before the value.
            if blocked { " disabled=\"\"" } else { "" },
            if checked { " checked=\"\"" } else { "" },
            esc(id),
            radio_dot(checked),
            match pic {
                Some(l) => format!("<img src=\"{}\" alt=\"\" class=\"block h-auto! max-h-5! w-auto! max-w-6.5!\"/>", logo(l)),
                None => icon(view_icon, "size-5 text-ck-accent"),
            }
        );
        h += &format!("<span class=\"flex min-w-0 flex-1 flex-col gap-1\"><span class=\"flex flex-wrap items-center gap-2 text-[0.9375rem] leading-snug font-semibold text-ck-ink\">{}", esc(&title));
        if recommended == Some(id) {
            h += &format!("<span class=\"{BADGE}\">Recommended</span>");
        }
        if id == "snapmint" && !blocked {
            let fee = m.get("adjustment").map_or(0.0, |a| num(a, "value")) > 0.0;
            h += &format!("<span class=\"{BADGE}\">{}</span>", if fee { "EMI on UPI" } else { "No-cost EMI on UPI" });
        }
        if truthy(m.get("test")) {
            h += "<span title=\"No real money is charged.\" class=\"rounded-full border border-ck-line bg-ck-bg px-2 py-0.5 text-[0.75rem] font-medium text-ck-muted\">Test mode</span>";
        }
        h += "</span>";
        if let Some(hint) = hint.filter(|x| !x.is_empty()) {
            let class = if id == "cod" { "text-[0.8125rem] leading-[1.1875rem] text-ck-muted" } else { "text-[0.75rem] leading-[1.0625rem] text-ck-faint" };
            h += &format!("<span class=\"{class}\">{}</span>", esc(&hint));
        }
        if !marks.is_empty() {
            h += "<span aria-hidden=\"true\" class=\"flex flex-wrap items-center gap-1 pt-1\">";
            for x in &marks {
                h += &mark(x);
            }
            h += "</span>";
        }
        if let (Some(a), true) = (&adjustment, saving) {
            h += &format!(
                "<span class=\"flex items-center gap-1.5 text-[0.8125rem] leading-[1.1875rem] font-medium text-ck-success\">{}{}</span>",
                icon("tag", "size-[0.8125rem]"),
                esc(&format!("{} off", a.replacen('−', "", 1)))
            );
        }
        if let Some(n) = note {
            h += &format!("<span class=\"text-[0.75rem] leading-snug {}\">{}</span>", if blocked { "text-ck-danger" } else { "text-ck-muted" }, esc(n));
        }
        h += "</span>";
        if let (Some(a), false) = (&adjustment, saving) {
            h += &format!("<span class=\"flex h-6 shrink-0 items-center rounded-full border px-2.5 text-[0.75rem] font-semibold tabular-nums border-ck-line bg-ck-soft text-ck-muted\">{}</span>", esc(a));
        }
        h += "</label>";
        if let Some(d) = detail {
            h += &format!(
                "<div{} class=\"grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-[opacity] {}\"><div class=\"min-h-0 overflow-hidden\"><p class=\"ps-[5.25rem] pe-4 pb-4 text-[0.75rem] leading-[1.0625rem] text-ck-faint\">{}</p></div></div>",
                if checked { "" } else { " inert=\"\"" },
                if checked { "grid-rows-[1fr] opacity-100" } else { "grid-rows-[0fr] opacity-0" },
                esc(&d)
            );
        }
        h += "</div>";
    }
    h + "</div></fieldset>"
}

/// `recommendedMethodId`.
fn recommended_id<'a>(offered: &'a [Json], chosen: &str, cod_blocked: bool) -> Option<&'a str> {
    if offered.len() < 2 || chosen == "none" {
        return None;
    }
    if chosen.is_empty() {
        let first = offered.iter().find(|m| !truthy(m.get("blocked")))?;
        return (id_of(first) != "cod").then(|| id_of(first));
    }
    if chosen == "cod" && cod_blocked {
        return None;
    }
    offered.iter().find(|m| id_of(m) == chosen && !truthy(m.get("blocked"))).map(|m| id_of(m))
}

/// `EMI_METHODS` (`checkout-payment-step.tsx`): the ways to pay the EMI line is about.
const EMI_METHODS: [&str; 4] = ["razorpay", "cashfree", "snapmint", "velocity"];

/// `CheckoutPaymentStep` (no market pricing, nothing paid by cards yet), with the EMI app's
/// plans line under the ways to pay when one of them is an EMI way to pay.
fn payment(ck: &Ck) -> String {
    let t = &ck.totals;
    let offered = arr(t, "offered");
    let mut h = String::from("<div class=\"flex flex-col gap-4\">");
    if truthy(t.get("coveredByCards")) {
        h += "<p class=\"rounded-ck border border-ck-line bg-ck-canvas px-4 py-3 text-[0.875rem] text-ck-ink\">Paid by gift card</p>";
    } else if offered.is_empty() {
        h += "<p role=\"alert\" class=\"rounded-ck border border-ck-line bg-ck-canvas px-4 py-3 text-[0.875rem] text-ck-ink\">There is no way to pay for this order right now. Change your cart or delivery address, or contact the store.</p>";
    } else {
        let chosen = s(&ck.p["settings"], "recommendedMethod").map(str::trim).unwrap_or("");
        h += &payment_methods(ck, recommended_id(offered, chosen, truthy(t.get("codBlocked"))));
    }
    if let Some(e) = &ck.emi {
        let emi_way = offered.iter().any(|m| EMI_METHODS.contains(&id_of(m)) && !truthy(m.get("blocked")));
        if !truthy(t.get("coveredByCards")) && emi_way {
            h += &emi_app::line(e, num(t, "payNowPaise").round() as i64);
        }
    }
    if truthy(ck.p["settings"].get("orderNotes")) {
        h += &format!(
            "<div class=\"flex flex-col gap-1.5\"><label for=\"checkout-note\" class=\"{CK_LABEL}\">{}</label><textarea id=\"checkout-note\" class=\"{} min-h-[5.5rem] resize-y py-3\" rows=\"3\" maxLength=\"500\" placeholder=\"{}\"></textarea></div>",
            esc(&ck.words.get("fields.note", "Order note (optional)")),
            esc(CK_INPUT),
            esc(&ck.words.get("fields.notePlaceholder", "For example, please call before delivery"))
        );
    }
    h + "</div>"
}

fn summary_row(label: &str, value: &str, tone: &str) -> String {
    let (row, dt) = match tone {
        "total" => ("text-[0.9375rem] font-semibold", ""),
        "muted" => ("text-[0.8125rem] text-ck-summary-muted", ""),
        _ => ("text-[0.875rem]", "text-ck-summary-muted"),
    };
    format!("<div class=\"flex items-baseline justify-between gap-4 {row}\"><dt class=\"{dt}\">{label}</dt><dd class=\"shrink-0 text-right tabular-nums\">{value}</dd></div>")
}

/// `lineThumb`: the smallest picture at least 360 wide, else the widest, else the line's own.
fn line_thumb(l: &Json) -> Option<String> {
    let url = truthy_str(l, "imageUrl")?;
    Some(crate::pages::render::own::cart::line_thumb(url, l.get("imageVariants")))
}

/// `SummaryLine` with `CartBreak` (`on="checkout"`).
fn summary_line(ck: &Ck, l: &Json) -> String {
    let title = s(l, "productTitle").unwrap_or("");
    let variant = truthy_str(l, "variantTitle").filter(|v| *v != "Default");
    let quantity = num(l, "quantity");
    let line_paise = num(l, "linePaise");
    let tier = s(l, "id").and_then(|id| ck.p.pointer("/discount/breaks").and_then(|b| b.get(id))).filter(|t| t.is_object());
    let extra = l.get("dealExtra").and_then(|d| s(d, "kind"));
    let thumb = match line_thumb(l) {
        Some(url) => format!("<img src=\"{}\" alt=\"\" loading=\"lazy\" class=\"size-full! object-cover\"/>", esc(&url)),
        None => {
            let first: String = title.trim().chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_else(|| "·".into());
            format!("<span aria-hidden=\"true\" class=\"flex size-full items-center justify-center text-[1.125rem] font-semibold text-ck-muted\">{}</span>", esc(&first))
        }
    };
    let deal = match (extra, tier) {
        (Some(kind), _) => format!(
            "<span class=\"flex flex-col gap-0.5\"><span class=\"{CHIP} {CHIP_EXTRA}\">{}</span>{}</span>",
            if kind == "gift" { "Free gift" } else { "Add-on price" },
            if kind == "gift" { "<span class=\"text-[0.75rem] opacity-70\">Goes away if you drop below the tier</span>" } else { "" }
        ),
        (None, Some(t)) => {
            let saved = match t.get("percent").and_then(Json::as_f64) {
                Some(pct) => format!("{}%", js_num(pct)),
                None => money(num(t, "groupSavedPaise")),
            };
            format!("<span class=\"{CHIP} {CHIP_SAVE}\">{} items · Save {}</span>", js_num(num(t, "items")), esc(&saved))
        }
        _ => String::new(),
    };
    let price = match (extra, tier) {
        (Some(kind), _) => {
            let unit = l.get("listPricePaise").and_then(Json::as_f64).unwrap_or(num(l, "unitPricePaise"));
            let usual = unit * quantity;
            format!(
                "<span class=\"flex flex-col items-end gap-0.5\"><span{}>{}</span>{}</span>",
                if kind == "gift" { " class=\"uppercase\"" } else { "" },
                if kind == "gift" { "Free".to_string() } else { esc(&money(line_paise)) },
                if usual > line_paise { format!("{STRUCK}{}</s>", esc(&money(usual))) } else { String::new() }
            )
        }
        (None, Some(t)) => format!(
            "<span class=\"flex flex-col items-end gap-0.5\"><span>{}</span>{STRUCK}{}</s></span>",
            esc(&money(line_paise - num(t, "savedPaise"))),
            esc(&money(line_paise))
        ),
        _ => esc(&money(line_paise)),
    };
    let preorder = truthy(l.get("preorder"));
    let note = truthy_str(l, "preorderNote");
    // `priceChangedNote` defaults only when the page leaves it out (undefined), as React's does.
    let price_note = if truthy(l.get("saleEndedFromPaise")) {
        match ck.p.get("priceChangedNote") {
            None => Some("The price of this item has changed since you added it."),
            Some(v) => v.as_str(),
        }
    } else {
        None
    };
    format!(
        "<li class=\"flex flex-wrap items-center gap-3 lg:gap-3.5\"><div class=\"relative size-13 shrink-0 lg:size-14\"><div class=\"absolute inset-0 overflow-hidden rounded-[0.75rem] border border-ck-summary-line bg-ck-bg\">{thumb}</div><span aria-hidden=\"true\" class=\"absolute -top-[0.4375rem] -right-[0.4375rem] flex h-5 min-w-5 items-center justify-center rounded-full bg-ck-muted text-[0.6875rem] font-semibold text-ck-bg\">{q}</span></div><div class=\"flex min-w-0 flex-1 flex-col gap-0.5\"><p class=\"line-clamp-2 text-[0.8125rem] leading-snug font-medium lg:text-[0.875rem]\">{}</p><p class=\"flex flex-wrap items-center gap-x-2 text-[0.8125rem] text-ck-summary-muted\">{}<span class=\"sr-only\">Qty {q}</span>{}{deal}</p></div><p class=\"shrink-0 text-[0.8125rem] font-medium tabular-nums lg:text-[0.875rem]\">{price}</p>{}{}</li>",
        esc(title),
        variant.map(|v| format!("<span>{}</span>", esc(v))).unwrap_or_default(),
        if preorder { "<span class=\"rounded-full border border-ck-summary-line px-2 text-[0.75rem] leading-[1.25rem] font-medium\">Pre-order</span>" } else { "" },
        note.map(|t| format!("<p class=\"basis-full text-[0.75rem] leading-snug whitespace-pre-line text-ck-summary-muted\">{}</p>", esc(t))).unwrap_or_default(),
        price_note.filter(|n| !n.is_empty()).map(|t| format!("<p role=\"status\" class=\"basis-full text-[0.75rem] leading-snug text-ck-summary-muted\">{}</p>", esc(t))).unwrap_or_default(),
        q = js_num(quantity),
    )
}

/// `discountFieldContent.errors`.
fn discount_error(reason: &str) -> &'static str {
    match reason {
        "not_applicable" => "That code does not apply to the items in your cart.",
        "min_subtotal" => "Your order is below the minimum for that code.",
        "limit_reached" => "That code has reached its usage limit.",
        "min_quantity" => "Add more items to use that code.",
        "not_eligible" => "That code is not available for your account.",
        "first_order_only" => "That code is for first orders only, and you have ordered with us before.",
        _ => "That code is not valid.",
    }
}

/// `CheckoutDiscount` (a `CodeEntry`, open by default) and the closed `GiftCardField`.
fn codes(ck: &Ck) -> String {
    let d = &ck.p["discount"];
    let applied = d.is_object() && truthy_str(d, "label").is_some();
    let code = if applied { truthy_str(d, "code") } else { None };
    let rejected = truthy_str(d, "codeRejected");
    let error = rejected.filter(|_| !applied).map(discount_error);
    let mut h = String::from("<div class=\"flex flex-col gap-2 border-t border-ck-summary-line pt-4\"><div class=\"flex flex-col gap-2.5\">");
    if applied {
        h += &format!(
            "<div class=\"flex items-center justify-between gap-3 text-[0.875rem] transition-[opacity,scale] duration-200 ease-out starting:scale-[0.97] starting:opacity-0 motion-reduce:starting:scale-100\"><span class=\"inline-flex min-w-0 items-center gap-2 rounded-full bg-ck-summary-line px-3 py-1 font-medium\">{}<span class=\"truncate slashed-zero\">{}</span></span>{}</div>",
            icon("tag", "size-3.5"),
            esc(&code.map_or_else(|| "Offer applied".to_string(), |c| format!("{c} applied"))),
            if code.is_some() { "<button type=\"button\" class=\"shrink-0 rounded-sm bg-transparent! p-0! text-[0.8125rem]! text-ck-summary-ink! underline underline-offset-4 opacity-70 outline-none hover:opacity-100 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:opacity-40\">Remove</button>" } else { "" }
        );
    }
    if code.is_none() {
        h += &format!(
            "<div class=\"flex flex-col gap-1.5\"><label for=\"{DISCOUNT_ID}\" class=\"sr-only\">Discount code</label><div class=\"flex gap-2\"><input id=\"{DISCOUNT_ID}\" class=\"{} h-10 text-[0.875rem]! uppercase slashed-zero placeholder:normal-case max-lg:h-11 max-lg:text-[1rem]!\" placeholder=\"Enter code\" autoComplete=\"off\" autoCapitalize=\"characters\" spellCheck=\"false\" data-pending-code=\"discount\"{} value=\"\"/><button type=\"button\" data-apply-code=\"discount\" disabled=\"\" class=\"inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-ck-button! border! border-ck-summary-line! bg-ck-summary-line! px-3.5 text-[0.8125rem]! font-semibold! text-ck-summary-ink! outline-none transition-[opacity,scale] duration-(--duration-press) ease-out focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] active:scale-(--motion-press-scale) disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 max-lg:h-11\">Apply</button></div>{}</div>",
            esc(CK_INPUT),
            if error.is_some() { format!(" aria-invalid=\"true\" aria-describedby=\"{DISCOUNT_ID}-error\"") } else { String::new() },
            error.map(|e| format!("<p id=\"{DISCOUNT_ID}-error\" role=\"alert\" class=\"flex items-center gap-1.5 text-[0.8125rem] text-ck-danger\">{}{}</p>", icon("alert", "size-3.5"), esc(e))).unwrap_or_default()
        );
    }
    h += &format!(
        "</div><div class=\"flex flex-col gap-2.5\"><button type=\"button\" class=\"inline-flex w-fit items-center gap-2 rounded-sm bg-transparent! p-0! text-[0.875rem]! font-medium! text-ck-summary-ink! opacity-80 outline-none transition-opacity duration-150 hover:opacity-100 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none\">{}<span class=\"underline decoration-ck-summary-line underline-offset-4\">Add gift card</span></button></div></div>",
        icon("gift", "size-4")
    );
    h
}

/// `CheckoutSummary` inside `SummaryDisclosure`.
fn summary(ck: &Ck) -> String {
    let t = &ck.totals;
    let cart = &ck.p["cart"];
    let heading = ck.words.get("summary", "Order summary");
    let count = if ck.item_count == 1.0 { "1 item".to_string() } else { format!("{} items", js_num(ck.item_count)) };
    let mut h = format!(
        "<div class=\"flex flex-col\"><button type=\"button\" aria-expanded=\"false\" aria-controls=\"{SUMMARY_ID}\" class=\"flex min-h-12 w-full items-center justify-between gap-3 rounded-[inherit] border-0! bg-transparent! px-4 py-3.5 text-left text-ck-summary-ink! outline-none focus-visible:[box-shadow:inset_0_0_0_3px_var(--ck-ring)] lg:hidden\"><span class=\"flex items-center gap-2 text-[0.8125rem] font-semibold\">Show order summary{}</span><span class=\"text-[1.0625rem] font-semibold tracking-[-0.015em] tabular-nums\">{}</span></button><div id=\"{SUMMARY_ID}\" inert=\"\" class=\"grid transition-[grid-template-rows] duration-250 ease-out motion-reduce:transition-none lg:grid-rows-[1fr] grid-rows-[0fr]\"><div class=\"min-h-0 overflow-hidden lg:overflow-visible\"><div class=\"border-t border-ck-summary-line px-4 pt-3.5 pb-4 lg:border-0 lg:p-0\">",
        icon("chevron", "size-3.5 transition-[rotate] duration-200 ease-out motion-reduce:transition-none "),
        esc(&ck.pay_now)
    );
    h += &format!(
        "<div class=\"flex flex-col gap-4\"><div class=\"hidden items-center justify-between gap-4 lg:flex\"><h2 class=\"font-ck! text-[1.125rem]! leading-snug! font-bold! normal-case!\">{}</h2><p class=\"text-[0.8125rem] text-ck-faint\">{count}</p></div><section aria-label=\"{}\" class=\"flex flex-col gap-4\"><div class=\"relative\"><div class=\"pt-2 lg:max-h-[min(17rem,32dvh)] lg:overflow-y-auto lg:overscroll-contain lg:pr-2 lg:[scrollbar-width:none] lg:[&amp;::-webkit-scrollbar]:hidden\"><ul class=\"flex flex-col gap-4\">",
        esc(&heading),
        esc(&heading)
    );
    for l in arr(cart, "lines") {
        h += &summary_line(ck, l);
    }
    h += "</ul></div><div aria-hidden=\"true\" class=\"pointer-events-none absolute inset-x-0 bottom-0 hidden h-12 bg-linear-to-t from-ck-summary to-transparent transition-opacity duration-150 ease-out motion-reduce:transition-none lg:block opacity-0\"></div></div>";
    h += &codes(ck);
    let d = &ck.p["discount"];
    let discount_paise = num(d, "amountPaise");
    h += "<dl class=\"flex flex-col gap-2.5 border-t border-ck-summary-line pt-4\">";
    h += &summary_row("Subtotal", &esc(&money(num(cart, "subtotalPaise"))), "default");
    if let Some(label) = truthy_str(d, "label").filter(|_| discount_paise > 0.0) {
        h += &summary_row(&esc(label), &format!("−{}", esc(&money(discount_paise))), "saving");
    }
    h += &summary_row("Shipping", "Enter your PIN code", "default");
    let adjustment_paise = num(t, "adjustmentPaise");
    if adjustment_paise != 0.0 {
        let label = t.get("adjustment").and_then(|a| truthy_str(a, "label")).map(str::to_string).unwrap_or_else(|| {
            if adjustment_paise < 0.0 { "Payment discount".into() } else { "Payment fee".into() }
        });
        h += &summary_row(&esc(&label), &format!("{}{}", if adjustment_paise < 0.0 { '−' } else { '+' }, esc(&money(adjustment_paise.abs()))), "default");
    }
    h += &format!(
        "<div class=\"mt-1.5! border-t border-ck-summary-line pt-4\">{}</div></dl>",
        summary_row(
            &format!("<span class=\"flex flex-col gap-0.5\"><span class=\"flex items-baseline gap-1.5\">Total<span class=\"text-[0.75rem] font-normal text-ck-faint\">INR</span></span><span class=\"text-[0.8125rem] font-normal text-ck-faint\">{}</span></span>", esc(&ck.words.get("taxes", "Inclusive of all taxes"))),
            &format!("<span aria-live=\"polite\" class=\"inline-block text-[1.75rem] leading-[2.125rem] font-bold tabular-nums transition-[opacity,translate] duration-200 ease-out starting:translate-y-0.5 starting:opacity-0 motion-reduce:starting:translate-y-0 lg:text-[1.5rem]\">{}</span>", esc(&money(num(t, "totalPaise")))),
            "total"
        )
    );
    if let Some(m) = &ck.emi_monthly {
        h += &format!("<div class=\"flex flex-col gap-2 text-[0.8125rem] text-ck-summary-muted\"><p>{}</p></div>", esc(&format!("Or pay in EMIs from {m}/month at the payment step")));
    }
    h + "</section></div></div></div></div></div>"
}

/// `CheckoutTrust`.
fn trust(ck: &Ck) -> String {
    let refund = arr(ck.p, "policies").iter().find(|p| s(p, "type") == Some("refund-policy"));
    let mut h = format!(
        "<div class=\"flex flex-col gap-3 rounded-ck border border-ck-line bg-ck-soft px-4 py-3.5 text-[0.8125rem] leading-[1.1875rem]\"><div class=\"grid grid-cols-1 gap-3 sm:grid-cols-2\"><p class=\"flex items-start gap-2.5\">{}<span><strong class=\"block font-semibold text-ck-ink\">Secure payment</strong><span class=\"text-ck-faint\">256-bit encrypted. We never see your card details.</span></span></p>",
        icon("shield", "size-[1.125rem] text-ck-ink")
    );
    if let Some(r) = refund {
        h += &format!(
            "<p class=\"flex items-start gap-2.5\">{}<span><strong class=\"block font-semibold text-ck-ink\">Easy returns</strong><a href=\"{}\" target=\"_blank\" rel=\"noreferrer\" class=\"text-ck-faint! underline-offset-2 hover:text-ck-ink!\">Read our refund policy</a></span></p>",
            icon("refresh", "size-[1.125rem] text-ck-ink"),
            esc(s(r, "href").unwrap_or(""))
        );
    }
    h += "</div>";
    if !ck.names.is_empty() {
        h += "<p class=\"flex items-center gap-2 border-t border-ck-line pt-3 text-[0.75rem] text-ck-faint\">Payments processed by";
        if ck.names.contains(&"Razorpay") {
            h += &format!("<span class=\"grid size-[1.125rem] place-items-center rounded-[0.25rem] bg-ck-qr\"><img src=\"{}\" alt=\"\" class=\"block h-auto! max-h-3! w-auto!\"/></span>", logo("razorpay"));
        }
        h += &format!("<strong class=\"font-semibold text-ck-muted\">{}</strong></p>", esc(&ck.names.join(" · ")));
    }
    h + "</div>"
}

/// What React writes after the page for its Suspense boundaries that were not ready in place
/// (`<div hidden id="S:n">` segments, in order): a signed-in shopper's phone picker. React's own
/// swap scripts around them are not drawn here.
pub fn segments(p: &Json, path: &str, step: Option<&str>) -> Vec<String> {
    let ck = model(p, path, step);
    if !ck.signed_in {
        return vec![];
    }
    signed_in::phone_segment(&ck.form).into_iter().collect()
}

/// `CheckoutForm`'s server HTML (inside the storefront layout's `<main>`), React's hoisted
/// preloads left out (`preloads`) and its late segments too (`segments`). Call `hand_back`
/// first: this draws only what it accepts.
pub fn main_html(p: &Json, path: &str, step: Option<&str>, style: &str) -> String {
    let ck = model(p, path, step);
    let look = &p["look"];
    let w = &ck.words;
    let trust_badges = truthy(look.pointer("/branding/trustBadges"));
    let image = look.pointer("/branding/summary/kind").and_then(Json::as_str) == Some("image")
        && look.pointer("/branding/summary/image").is_some_and(|i| !i.is_null());
    let count = num(&p["cart"], "itemCount");
    let shortfall_note = ck
        .shortfall
        .as_ref()
        .map(|t| format!("<p role=\"status\" class=\"rounded-ck border border-ck-line bg-ck-bg px-4 py-3 text-[0.875rem] text-ck-ink\">{}</p>", esc(t)))
        .unwrap_or_default();
    let pay = format!(
        "<button type=\"button\" form=\"checkout-form\" disabled=\"\" aria-busy=\"false\" class=\"{CK_BUTTON_PRIMARY} bg-ck-soft! text-ck-muted! opacity-100! [box-shadow:none]!\">{}{}</button>",
        icon("lock", "size-4"),
        esc(&ck.pay_label)
    );
    let labels = [
        w.get("sections.label.contact", "Contact"),
        w.get("sections.label.address", "Address"),
        w.get("sections.label.shipping", "Delivery"),
        w.get("sections.label.payment", "Payment"),
    ];
    let sign_in = &p["signIn"];
    let methods: Vec<&str> = if sign_in.is_object() { arr(sign_in, "methods").iter().filter_map(Json::as_str).collect() } else { vec!["email"] };
    let phone_code = methods.iter().any(|m| *m != "email");
    let email_code = methods.contains(&"email");
    let sign_in_body = if phone_code && email_code {
        "Use your phone number or email. We will send you a code. No password needed."
    } else if phone_code {
        "Use your phone number. We will send you a code. No password needed."
    } else {
        "Use your email. We will send you a code. No password needed."
    };

    let mut h = format!(
        "<div class=\"ck flex min-h-dvh flex-col bg-ck-canvas font-ck text-[0.9375rem] leading-normal text-ck-ink antialiased\" style=\"{}\"><header class=\"border-b border-ck-line bg-ck-canvas\"><div class=\"mx-auto! flex min-h-14 w-full max-w-[70rem] items-center justify-between gap-4 px-4 sm:px-6 lg:h-18 xl:px-0 [--ck-summary-ink:var(--ck-ink)]\">{}<div class=\"flex shrink-0 items-center gap-4 sm:gap-5\">",
        esc(style),
        brand(look)
    );
    if let Some(href) = whatsapp(s(look, "contactPhone")) {
        h += &format!(
            "<a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\" aria-label=\"Need help? WhatsApp us\" class=\"{HEADER_ACTION}\">{}<span class=\"sm:hidden\">Help</span><span class=\"hidden sm:inline\">Need help? WhatsApp us</span></a>",
            esc(&href),
            icon("whatsapp", "size-4 text-ck-success")
        );
    }
    h += &format!(
        "<a href=\"/cart\" aria-label=\"Back to cart\" title=\"Back to cart\" class=\"{HEADER_ACTION}\">{}<span class=\"sm:hidden\">Cart · {n}</span><span class=\"hidden sm:inline\">Back to cart · {n} {}</span></a></div></div></header>",
        icon("bag", "size-4"),
        if count == 1.0 { "item" } else { "items" },
        n = js_num(count)
    );
    h += "<div class=\"mx-auto! grid w-full max-w-[70rem] flex-1 content-start gap-3 px-3 pt-3 sm:px-6 sm:pt-6 lg:grid-cols-[minmax(0,41.25rem)_24.75rem] xl:px-0 pb-8 lg:gap-12 lg:pt-10 lg:pb-14\"><aside class=\"lg:col-start-2 lg:row-start-1 lg:self-start lg:sticky lg:top-6\">";
    h += &format!(
        "<div class=\"{CK_CARD} relative isolate overflow-hidden bg-ck-summary! bg-[image:var(--ck-summary-image)] bg-cover bg-center text-ck-summary-ink [box-shadow:var(--ck-card-shadow)]! lg:rounded-[calc(var(--ck-radius)*1.6)] lg:p-5\">{}{}<div class=\"hidden flex-col gap-4 pt-4 lg:flex\">{shortfall_note}{pay}<p class=\"text-center text-[0.8125rem] text-ck-summary-muted\">Complete all steps to pay</p></div></div>",
        if image { "<div aria-hidden=\"true\" class=\"absolute inset-0 -z-10 rounded-[inherit] bg-ck-summary-wash\"></div>" } else { GLASS },
        summary(&ck)
    );
    if trust_badges {
        h += &format!("<div class=\"hidden pt-4 lg:block\">{}</div>", trust(&ck));
    }
    h += "</aside><div class=\"flex min-w-0 flex-col gap-3 sm:gap-4 lg:col-start-1 lg:row-start-1\"><form id=\"checkout-form\" noValidate=\"\" class=\"flex flex-col gap-6 \"><h1 class=\"sr-only\">Checkout</h1>";
    let at = ck.at;
    h += &format!(
        "<div class=\"flex flex-col gap-3\">{}{}</div>",
        if at > 0 { signed_in::back(&labels[at - 1]) } else { String::new() },
        if ck.signed_in { signed_in::stepper(&labels, at) } else { stepper(&labels) }
    );
    h += &signed_in::review(&ck.form, at);
    if ck.signed_in {
        h += &card("contact", "Your contact details", Some("We send your order updates here."), at == 0, "", &signed_in::contact(p, w, &ck.form));
    } else {
        h += &card("contact", "Sign in or create your account", Some(sign_in_body), true, "", &contact(&ck));
    }
    let book = if ck.signed_in && !arr(p, "addresses").is_empty() { signed_in::address_book(p, &gst(&ck)) } else { address(&ck) };
    h += &card("address", "Where should we deliver?", Some("Choose an address or add a new one."), at == 1, "", &book);
    h += &card(
        "shipping",
        "How would you like it delivered?",
        Some(&signed_in::shipping_body(&ck.form)),
        at == 2,
        "",
        &format!(
            "<div class=\"flex min-h-16 items-center gap-3 rounded-ck border border-dashed border-ck-line-strong bg-ck-bg px-4 text-[0.875rem] text-ck-muted\">{}Enter your PIN code to see delivery options.</div>",
            icon("truck", "size-4")
        ),
    );
    h += &card(
        "payment",
        "How would you like to pay?",
        Some("All payments are encrypted. Pick the way that is easiest for you."),
        false,
        "<span class=\"text-[0.75rem] text-ck-muted max-sm:hidden\">Encrypted and secure</span>",
        &payment(&ck),
    );
    // Continue: "Continue" on Contact, "Continue to <next step>" after it. On a computer it sits
    // under the form, but not while a guest signs in (their code button is the way on).
    let next = &labels[at + 1];
    let cont = format!(
        "<button type=\"submit\" form=\"checkout-form\" class=\"{CK_BUTTON_PRIMARY} {}\">{}{}</button>",
        if at == 0 { "lg:w-auto" } else { "" },
        if at == 0 { "Continue".to_string() } else { esc(&format!("Continue to {}", next.to_lowercase())) },
        if at == 0 { String::new() } else { icon("chevron", "size-4 -rotate-90") }
    );
    h += "<div aria-live=\"assertive\" class=\"empty:absolute\"></div>";
    if ck.signed_in {
        h += &format!("<div class=\"hidden lg:flex {}\">{cont}</div>", if at == 0 { "justify-end" } else { "" });
    }
    h += "</form></div></div>";
    h += "<nav aria-label=\"Policies\" class=\"mx-auto! flex w-full max-w-[70rem] flex-wrap gap-x-5 gap-y-2 px-4 py-5 text-[0.75rem] text-ck-faint sm:px-6 xl:px-0 pb-40 lg:pb-5\">";
    for pol in arr(p, "policies") {
        h += &format!(
            "<a href=\"{}\" target=\"_blank\" rel=\"noreferrer\" class=\"text-ck-faint! no-underline outline-none transition-colors duration-150 hover:text-ck-ink! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none\">{}</a>",
            esc(s(pol, "href").unwrap_or("")),
            esc(s(pol, "title").unwrap_or(""))
        );
    }
    h += &format!("<span>{}</span></nav>", joined("© ", s(look, "storeName").unwrap_or("")));
    h += &format!(
        "<div class=\"fixed inset-x-0 bottom-0 z-20 flex flex-col gap-1.5 border-t border-ck-line bg-ck-bg px-4 pt-3 pb-[max(1.125rem,env(safe-area-inset-bottom))] [box-shadow:0_-8px_24px_rgb(0_0_0/0.06)] lg:hidden\">{shortfall_note}{cont}</div></div>"
    );
    h
}
