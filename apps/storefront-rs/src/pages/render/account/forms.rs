//! The account order's request forms on a Blocks theme, each byte-equal with React's server render
//! inside its layout's `MainAccount` (`AccountFrame`, `AccountNav`):
//!
//! - `/account/orders/<n>/return`: `AccountReturnPage` (`ReturnForm`), on
//!   `testdata/account_return_cases.json` (`tools/page_parity/gen_account_return.tsx`).
//! - `/account/orders/<n>/exchange`: `AccountExchangePage` (`ExchangeForm`, `SwapPicker`,
//!   `SendBackFields`), on `testdata/account_exchange_cases.json` (`gen_account_exchange.tsx`).
//! - `/account/orders/<n>/warranty`: `AccountWarrantyPage` (`WarrantyForm`, `ClaimFiles`,
//!   `SendBackFields`), on `testdata/account_warranty_cases.json` (`gen_account_warranty.tsx`).
//!
//! Each page is drawn from one JSON input in the shape of its parity case (what the React page
//! reads); `load_*` reads it from the database for the `wc_customer` session's shopper, as
//! `getCustomerOrder` filters (number, this customer, not a draft).
//!
//! The client parts are vanilla scripts (`return_form.js`, `exchange_form.js`,
//! `warranty_form.js`): React's state
//! without React. Their posts go to JSON theme actions that call the same server actions for the
//! session's shopper: photos to `/theme-actions/return-photo` (`uploadReturnPhotoAction`), the
//! return to `/theme-actions/return-request` (`submitReturnAction`, which checks every rule
//! again), the exchange to `/theme-actions/exchange-request` (`submitExchangeAction`), claim files
//! to `/account/claim-files` (a big video's ticket from `/theme-actions/claim-video`) and the claim
//! to `/theme-actions/warranty-request` (`submitWarrantyAction`).
//!
//! Hands back (`x-plain-skip-reason`, `account-return:*` / `account-exchange:*` /
//! `account-warranty:*`; a shopper closed to claims is `account-warranty:claims-closed`): `:signed-out`
//! (Next sends the shopper to sign in), `:not-found` (another shopper's order, a draft, an
//! unknown number: Next's 404), `:closed` (the window is not open: Next redirects to the order),
//! and the stored values Rust is unsure it reads as TS does (`:returns-policy`, `:date`,
//! `:time-zone`, `:branding`, `:theme-colour`).
//!
//! The ids React's `useId` gives the form's choices (`_R_…_`) come from the element tree: `TreeId`
//! is React's tree context (`pushTreeContext` / `getTreeId`), started from the form's left column.

use super::super::main_product::html::esc;
use super::warranty::{self, Policy};
use super::{account_date, frame, icon, nav_for, ACCOUNT_INTRO, ACCOUNT_LINK, CK_BUTTON_PRIMARY, CK_CARD, CK_LIFT, HEADING};
use crate::pages::data::customer::CustomerData;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use serde_json::{json, Value as Json};
use std::collections::HashMap;
use uuid::Uuid;

// ---- React's tree ids (`ReactFizzTreeContext`) ----

/// A tree context: the id with its leading bit, and the overflow digits.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct TreeId {
    id: u32,
    overflow: String,
}

fn bit_length(n: u32) -> u32 {
    32 - n.leading_zeros()
}

fn base32(mut n: u32) -> String {
    const DIGITS: &[u8; 32] = b"0123456789abcdefghijklmnopqrstuv";
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(DIGITS[(n % 32) as usize]);
        n /= 32;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

impl TreeId {
    /// The context at the top of a form's left column (root to there, as React's tree is today).
    const fn at(id: u32) -> TreeId {
        TreeId { id, overflow: String::new() }
    }

    /// `pushTreeContext`: the `index`th of `total` children.
    pub(crate) fn push(&self, total: usize, index: usize) -> TreeId {
        let base_len = bit_length(self.id) - 1;
        let base = self.id & !(1 << base_len);
        let slot = index as u32 + 1;
        let length = bit_length(total as u32) + base_len;
        if length > 30 {
            let over_bits = base_len - base_len % 5;
            let over = base32(base & ((1 << over_bits) - 1));
            let rest = base >> over_bits;
            let rest_len = base_len - over_bits;
            let rest_length = bit_length(total as u32) + rest_len;
            TreeId { id: (1 << rest_length) | (slot << rest_len) | rest, overflow: format!("{over}{}", self.overflow) }
        } else {
            TreeId { id: (1 << length) | (slot << base_len) | base, overflow: self.overflow.clone() }
        }
    }

    /// `useId()` here: `_R_<tree id>_`.
    pub(crate) fn use_id(&self) -> String {
        let len = bit_length(self.id) - 1;
        format!("_R_{}{}_", base32(self.id & !(1 << len)), self.overflow)
    }
}

// ---- Reading the input ----

fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

fn n(v: &Json, k: &str) -> i64 {
    v.get(k).and_then(Json::as_i64).unwrap_or(0)
}

fn arr<'a>(v: &'a Json, k: &str) -> &'a [Json] {
    v.get(k).and_then(Json::as_array).map_or(&[], Vec::as_slice)
}

fn instant(v: &Json) -> Option<DateTime<Utc>> {
    v.as_str().and_then(|s| DateTime::parse_from_rfc3339(s).ok()).map(|d| d.with_timezone(&Utc))
}

// ---- Classes (`account-classes.ts`, `checkout-classes.ts`) ----

const ACCOUNT_TITLE: &str = "text-[1.75rem]! leading-[1.15]! font-bold!";
const CARD_TITLE: &str = "text-[1.0625rem]! leading-snug! font-semibold!";
pub(crate) const ACCOUNT_CARD_INVALID: &str = "[box-shadow:0_0_0_2px_var(--ck-danger)]!";
pub(crate) const ACCOUNT_ERROR: &str = "flex items-start gap-2 text-[0.8125rem] leading-snug text-ck-danger";
/// `ChoiceRow`'s label.
const CHOICE: &str = "flex min-h-11 cursor-pointer gap-3 has-disabled:cursor-not-allowed has-disabled:opacity-60 has-data-disabled:cursor-not-allowed has-data-disabled:opacity-60";
const RADIO: &str = "mt-0! size-5 shrink-0 accent-ck-ink outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]";
/// `Checkbox` (Base UI) with `ChoiceRow`'s tick look.
pub(crate) const TICK: &str = "peer relative flex shrink-0 items-center justify-center border border-input transition-colors outline-none group-has-disabled/field:opacity-50 group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-input after:absolute focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground group-has-[:focus-visible]/field-label:data-checked:border-primary dark:data-checked:bg-primary mt-0! size-5 rounded-[0.375rem] border-ck-line-strong! bg-ck-field! after:-inset-3 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] data-checked:border-ck-ink! data-checked:bg-ck-ink! data-checked:text-ck-bg! [&amp;_svg]:size-3.5";
/// Base UI's hidden input beside the tick.
const HIDDEN_INPUT: &str = "clip-path:inset(50%);overflow:hidden;white-space:nowrap;border:0;padding:0;width:1px;height:1px;margin:-1px;position:absolute";
/// The tick's mark once ticked (`CheckboxPrimitive.Indicator` with `CheckIcon`).
pub(crate) const TICK_MARK: &str = "<span data-checked=\"\" data-slot=\"checkbox-indicator\" class=\"grid place-content-center text-current transition-none [&amp;&gt;svg]:size-3.5\"><svg xmlns=\"http://www.w3.org/2000/svg\" width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" color=\"currentColor\" class=\"\" stroke-width=\"1.25\" stroke=\"currentColor\" aria-hidden=\"true\"><path d=\"M5 14L8.5 17.5L19 6.5\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.25\"></path></svg></span>";
/// The square photo tiles of the return and claim forms.
const TILE: &str = "flex size-18 flex-col items-center justify-center gap-1 overflow-hidden rounded-ck border text-[0.75rem] text-ck-muted";

fn account_card() -> String {
    format!("{CK_CARD} {CK_LIFT} flex flex-col gap-4 p-5 sm:p-6")
}

/// `CK_INPUT` without the one-line height (a text area).
fn ck_input() -> &'static str {
    super::addresses::CK_INPUT.trim_end_matches(" h-13")
}

// ---- Shared parts ----

/// `AftercareHead`: back to the order, the title and a line.
pub(super) fn head_html(number: i64, title: &str, intro: &str) -> String {
    format!(
        "<header class=\"flex flex-col gap-1.5\"><a class=\"{ACCOUNT_LINK} -my-2 self-start text-ck-muted!\" href=\"/account/orders/{number}\">{}Back to order</a><h1 class=\"{HEADING} {ACCOUNT_TITLE}\">{}</h1><p class=\"{ACCOUNT_INTRO}\">{}</p></header>",
        icon("back", "size-3.5"),
        esc(title),
        esc(intro)
    )
}

/// `ClaimSection` as first drawn (nothing missing yet).
fn section_html(id: &str, title: &str, group: bool, body: &str) -> String {
    if group {
        format!(
            "<fieldset id=\"{id}\" class=\"{} scroll-mt-6 \"><legend class=\"sr-only\">{t}</legend><p class=\"{HEADING} {CARD_TITLE}\" aria-hidden=\"true\">{t}</p>{body}</fieldset>",
            account_card(),
            t = esc(title)
        )
    } else {
        format!(
            "<section id=\"{id}\" class=\"{} scroll-mt-6 \" aria-labelledby=\"{id}-title\"><h2 id=\"{id}-title\" class=\"{HEADING} {CARD_TITLE}\">{}</h2>{body}</section>",
            account_card(),
            esc(title)
        )
    }
}

/// `ItemPicture`: the item's small square picture, or a bag.
pub(super) fn picture_html(src: Option<&str>) -> String {
    let inner = match src.filter(|u| !u.is_empty()) {
        Some(u) => format!("<img src=\"{}\" alt=\"\" class=\"size-full! object-cover\"/>", esc(u)),
        None => icon("bag", "size-5"),
    };
    format!("<span class=\"flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-ck bg-ck-soft text-ck-muted\">{inner}</span>")
}

fn words_html(label: &str, hint: Option<&str>) -> String {
    format!(
        "<span class=\"flex min-w-0 flex-col gap-0.5\"><span class=\"text-[0.9375rem] leading-5\">{}</span>{}</span>",
        esc(label),
        hint.filter(|h| !h.is_empty()).map(|h| format!("<span class=\"text-[0.8125rem] text-ck-muted\">{}</span>", esc(h))).unwrap_or_default()
    )
}

/// `ChoiceRow` with a tick box (unticked), at tree context `at`.
fn tick_row(at: &TreeId, name: &str, label: &str, hint: Option<&str>, picture: &str, disabled: bool) -> String {
    let id = at.use_id();
    let tick_id = at.push(3, 2).use_id();
    let tick = if disabled {
        format!("<span data-disabled=\"\" data-unchecked=\"\" role=\"checkbox\" tabindex=\"-1\" aria-disabled=\"true\" id=\"base-ui-{tick_id}\" aria-checked=\"false\" data-slot=\"checkbox\" class=\"{TICK}\"></span><input disabled=\"\" id=\"{id}\" style=\"{HIDDEN_INPUT}\" tabindex=\"-1\" type=\"checkbox\" aria-hidden=\"true\" name=\"{name}\"/>")
    } else {
        format!("<span data-unchecked=\"\" role=\"checkbox\" tabindex=\"0\" id=\"base-ui-{tick_id}\" aria-checked=\"false\" data-slot=\"checkbox\" class=\"{TICK}\"></span><input id=\"{id}\" style=\"{HIDDEN_INPUT}\" tabindex=\"-1\" type=\"checkbox\" aria-hidden=\"true\" name=\"{name}\"/>")
    };
    let align = if picture.is_empty() { "items-start py-1.5" } else { "items-center" };
    format!("<label for=\"{id}\" class=\"{CHOICE} {align}\">{tick}{picture}{}</label>", words_html(label, hint))
}

/// `ChoiceRow` with a dot, at tree context `at`.
fn radio_row(at: &TreeId, name: &str, label: &str, hint: Option<&str>, picture: &str, checked: bool) -> String {
    let id = at.use_id();
    let align = if picture.is_empty() { "items-start py-1.5" } else { "items-center" };
    let on = if checked { " checked=\"\"" } else { "" };
    format!("<label for=\"{id}\" class=\"{CHOICE} {align}\"><input id=\"{id}\" type=\"radio\" class=\"{RADIO}\" name=\"{name}\"{on}/>{picture}{}</label>", words_html(label, hint))
}

/// The form inside `MainAccount`.
fn framed(input: &Json, style: &str, path: &str, page: &str) -> String {
    let me = &input["me"];
    let email = s(me, "email").or(s(me, "phone")).unwrap_or("");
    let nav = nav_for(email, s(me, "name"), input["loyalty"]["account"] == true, path);
    super::frame_html(style, &nav, page)
}

/// The pictures React hoists into the head, once each, in page order.
fn preloads_of(lines: &[Json], key: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for l in lines {
        if let Some(u) = s(l, key).filter(|u| !u.is_empty()) {
            if !out.iter().any(|x| x == u) {
                out.push(u.to_string());
            }
        }
    }
    out
}

// ---- Return request (`ReturnForm`) ----

/// The left column's tree context on the return form (root to there).
const RETURN_LEFT: TreeId = TreeId::at((1 << 6) | 26);

/// `RETURN_REASON_LABELS` / `returnReasonLabel`.
fn reason_label(code: &str) -> &str {
    if let Some(words) = code.strip_prefix("custom:") {
        return words;
    }
    match code {
        "damaged" => "It arrived damaged or broken",
        "wrong_item" => "I got the wrong item",
        "not_as_described" => "It does not match the photos or description",
        "quality" => "The quality is not good",
        "size" => "Wrong size",
        "changed_mind" => "I changed my mind",
        "other" => "Something else",
        _ => code,
    }
}

/// The page's `reasons`: the store's own (`custom:<words>`) before "Something else".
fn return_reasons(policy: &Json) -> Vec<String> {
    let built: Vec<&str> = arr(policy, "reasons").iter().filter_map(Json::as_str).collect();
    let mut out: Vec<String> = built.iter().filter(|r| **r != "other").map(|r| r.to_string()).collect();
    out.extend(arr(policy, "customReasons").iter().filter_map(Json::as_str).map(|w| format!("custom:{}", w.trim())));
    out.extend(built.iter().filter(|r| **r == "other").map(|r| r.to_string()));
    out
}

/// `ReturnFormLine`s: each line with what the window says of it.
fn return_lines(input: &Json) -> Vec<Json> {
    let r = &input["returns"];
    let why: HashMap<&str, &Json> = arr(&r["eligibility"], "lines").iter().filter_map(|l| Some((s(l, "lineId")?, l))).collect();
    arr(r, "lines")
        .iter()
        .map(|l| {
            let e = s(l, "id").and_then(|id| why.get(id));
            json!({
                "id": l["id"],
                "title": s(l, "title").unwrap_or(""),
                "variantTitle": s(l, "variantTitle").filter(|v| !v.is_empty() && *v != "Default"),
                "imageUrl": l["imageUrl"],
                "returnable": e.map_or(0, |e| n(e, "returnable")),
                "why": e.and_then(|e| s(e, "why")).unwrap_or("not_shipped"),
            })
        })
        .collect()
}

fn not_returnable(why: &str) -> Option<&'static str> {
    match why {
        "gift_card" => Some("Gift cards can not be returned."),
        "not_shipped" => Some("Not shipped yet."),
        "already_returning" => Some("Already being returned."),
        _ => None,
    }
}

/// The return form inside the layout's `<main>`.
pub fn return_html(input: &Json, style: &str) -> Result<String, &'static str> {
    let tz: Tz = s(input, "timeZone").unwrap_or("Asia/Kolkata").parse().map_err(|_| "account-return:time-zone")?;
    let number = n(&input["order"], "number");
    let r = &input["returns"];
    let closes = match &r["eligibility"]["closesAt"] {
        Json::Null => String::new(),
        v => account_date(instant(v).ok_or("account-return:date")?, tz),
    };
    let lines = return_lines(input);
    let reasons = return_reasons(&r["policy"]);
    let swap_form = r["policy"]["exchanges"] == true;

    let items_at = RETURN_LEFT.push(3, 0).push(4, 2);
    let rows: String = lines
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let can = n(l, "returnable") > 0;
            let why = s(l, "why").unwrap_or("");
            let hint: Vec<&str> = [s(l, "variantTitle"), if !can && why != "ok" { not_returnable(why) } else { None }].into_iter().flatten().filter(|h| !h.is_empty()).collect();
            let hint = hint.join(" · ");
            let at = items_at.push(lines.len(), i).push(2, 0);
            format!(
                "<li class=\"flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0\">{}</li>",
                tick_row(&at, "items", s(l, "title").unwrap_or(""), Some(&hint), &picture_html(s(l, "imageUrl")), !can)
            )
        })
        .collect();
    let items = section_html("return-items", "What do you want to return?", true, &format!("<ul class=\"flex flex-col divide-y divide-ck-line\">{rows}</ul>"));

    let reasons_at = RETURN_LEFT.push(3, 1).push(4, 2).push(4, 0);
    let radios: String = reasons.iter().enumerate().map(|(i, code)| radio_row(&reasons_at.push(reasons.len(), i), "reason", reason_label(code), None, "", false)).collect();
    let note = format!(
        "<label class=\"flex flex-col gap-2\" for=\"return-note\"><span class=\"{}\">Tell us what happened (required)</span><textarea id=\"return-note\" class=\"{} min-h-24 py-3\" rows=\"4\" maxLength=\"1000\" required=\"\" aria-required=\"true\" placeholder=\"For example: the corner was torn when it arrived.\"></textarea></label>",
        super::addresses::CK_LABEL,
        ck_input()
    );
    let swap_note = if swap_form { "" } else { "<p class=\"text-[0.8125rem] text-ck-muted\">Want a replacement instead of your money back? Say so in the note.</p>" };
    let reason = section_html("return-reason", "Why are you returning it?", true, &format!("<div class=\"flex flex-col\">{radios}</div>{note}{swap_note}"));

    let photos = section_html(
        "return-photos",
        "Add photos",
        false,
        &format!(
            "<ul class=\"flex flex-wrap gap-2\"><li><label class=\"{TILE} cursor-pointer border-dashed border-ck-line-strong focus-within:[box-shadow:0_0_0_3px_var(--ck-ring)] has-disabled:cursor-not-allowed has-disabled:opacity-60\">{}Add photo<input type=\"file\" accept=\"image/jpeg,image/png,image/webp\" aria-label=\"Add a photo\" class=\"sr-only\"/></label></li></ul><p class=\"text-[0.8125rem] text-ck-muted\">Add at least 1 photo of the item. Up to 3 photos, JPG, PNG or WEBP, each up to 2 MB.</p>",
            icon("plus", "size-5")
        ),
    );
    let page = format!(
        "<form noValidate=\"\" class=\"flex flex-col gap-4 sm:gap-6\">{}<div class=\"grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]\"><div class=\"flex min-w-0 flex-col gap-4 sm:gap-6\">{items}{reason}</div><div class=\"flex min-w-0 flex-col gap-4 sm:gap-6 lg:sticky lg:top-6\">{photos}<button type=\"submit\" class=\"{CK_BUTTON_PRIMARY} w-full\">Send return request</button></div></div></form>",
        head_html(number, &format!("Return items from order #{number}"), &format!("You can ask for a return until {closes}. Pick what you want to send back."))
    );
    Ok(framed(input, style, &format!("/account/orders/{number}/return"), &page))
}

/// The line pictures React hoists into the head.
pub fn return_preloads(input: &Json) -> Vec<String> {
    preloads_of(arr(&input["returns"], "lines"), "imageUrl")
}

/// Where the return form posts its photos and its request.
pub const RETURN_PHOTO_ACTION: &str = "/theme-actions/return-photo";
pub const RETURN_REQUEST_ACTION: &str = "/theme-actions/return-request";

/// `ReturnForm`'s state without React (`return_form.js`): the lines in page order, the reasons in
/// page order, the words and the pieces of markup the script draws.
pub fn return_script(input: &Json) -> String {
    let lines: Vec<Json> = return_lines(input).iter().map(|l| json!({ "id": l["id"], "returnable": l["returnable"] })).collect();
    let data = json!({
        "number": n(&input["order"], "number"),
        "lines": lines,
        "reasons": return_reasons(&input["returns"]["policy"]),
        "photoAction": RETURN_PHOTO_ACTION,
        "requestAction": RETURN_REQUEST_ACTION,
        "tickMark": TICK_MARK,
        "invalid": ACCOUNT_CARD_INVALID,
        "err": ACCOUNT_ERROR,
        "tile": TILE,
        "label": super::addresses::CK_LABEL,
        "input": super::addresses::CK_INPUT,
        "icons": {
            "alert": icon("alert", "mt-0.5! size-4"),
            "plus": icon("plus", "size-5"),
            "upload": icon("spinner", "size-5 animate-spin motion-reduce:animate-none"),
            "spinner": icon("spinner", "size-4 animate-spin motion-reduce:animate-none"),
            "chevron": icon("chevron", "size-4 shrink-0 text-ck-muted"),
            "check": icon("check", "size-4 shrink-0 text-ck-accent-lift"),
        },
    });
    include_str!("return_form.js").replacen("__DATA__", &super::addresses::js(&data), 1)
}

// ---- Exchange (`ExchangeForm`, `SwapPicker`, `SendBackFields`) ----

/// The form's tree context (root to the `<form>`): its eleven children each push from here.
const EXCHANGE_FORM: TreeId = TreeId::at(6);

/// `formatPaise`: rupees as the shop shows them (`formatMoney(paise, 'INR')`).
fn rupees(paise: i64) -> String {
    super::super::main_product::html::store_money(paise, None)
}

/// `Intl.ListFormat('en-IN')` as a conjunction: "A", "A and B", "A, B and C".
fn and_list(items: &[&str]) -> String {
    match items {
        [] => String::new(),
        [one] => one.to_string(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

/// `aftercareContent.exchange.later[sendWhen]`.
fn later(send_when: &str) -> &'static str {
    match send_when {
        "picked_up" => "We send your new item once the courier has picked up the old one.",
        "straight_away" => "We send your new item as soon as the shop approves.",
        _ => "We send your new item after the old one reaches us.",
    }
}

/// `SwapVariant.values` of a variant.
fn values_of(v: &Json) -> Vec<&str> {
    arr(v, "values").iter().map(|x| x.as_str().unwrap_or("")).collect()
}

/// `pickedVariant`: the variant made of the picked values.
fn picked_variant<'a>(variants: &'a [Json], picked: &[&str]) -> Option<&'a Json> {
    variants.iter().find(|v| values_of(v).iter().enumerate().all(|(i, x)| picked.get(i) == Some(x)))
}

/// `canSwapTo` with nothing gone yet: exists, in stock, not the one the customer has.
fn can_swap_to(v: Option<&Json>) -> bool {
    v.is_some_and(|v| v["current"] != true && v["soldOut"] != true)
}

/// `swapButtons`: (value, picked, current, gone) for option `index`.
fn swap_buttons<'a>(variants: &'a [Json], picked: &[&str], index: usize) -> Vec<(&'a str, bool, bool, bool)> {
    let mut values: Vec<&str> = vec![];
    for v in variants {
        let x = arr(v, "values").get(index).and_then(Json::as_str).unwrap_or("");
        if !x.is_empty() && !values.contains(&x) {
            values.push(x);
        }
    }
    values
        .into_iter()
        .map(|value| {
            let want: Vec<&str> = picked.iter().enumerate().map(|(i, p)| if i == index { value } else { *p }).collect();
            let v = picked_variant(variants, &want);
            let current = v.is_some_and(|v| v["current"] == true);
            (value, picked.get(index) == Some(&value) && !current, current, !current && !can_swap_to(v))
        })
        .collect()
}

/// The values of the variant the customer has (`currentValues`).
fn current_values(line: &Json) -> Vec<&str> {
    arr(line, "variants").iter().find(|v| v["current"] == true).map(values_of).unwrap_or_default()
}

/// `ExchangeLine`s: each swappable line with its price and product page.
fn exchange_lines(input: &Json) -> Vec<Json> {
    let own = arr(&input["order"], "lines");
    arr(&input["exchange"], "lines")
        .iter()
        .map(|l| {
            let o = own.iter().find(|x| x["id"] == l["lineId"]);
            json!({
                "lineId": l["lineId"],
                "title": s(l, "title").unwrap_or(""),
                "variantTitle": s(l, "variantTitle").filter(|v| !v.is_empty() && *v != "Default"),
                "imageUrl": l["imageUrl"],
                "pricePaise": o.map_or(0, |o| n(o, "unitPricePaise")),
                "returnable": n(l, "returnable"),
                "productHref": o.and_then(|o| s(o, "productHandle")).filter(|h| !h.is_empty()).map(|h| format!("/products/{h}")),
                "options": l["options"],
                "variants": l["variants"],
            })
        })
        .collect()
}

/// A line's quiet line: its size and price.
fn line_hint(l: &Json) -> String {
    let price = rupees(n(l, "pricePaise"));
    match s(l, "variantTitle") {
        Some(v) => format!("{v} · {price}"),
        None => price,
    }
}

/// `oneLine`: an address on one line.
fn one_line(a: &Json) -> String {
    let place = format!("{}, {} {}", s(a, "city").unwrap_or(""), super::addresses::state_name(s(a, "stateCode").unwrap_or("")), s(a, "pincode").unwrap_or(""));
    [s(a, "line1"), s(a, "line2"), Some(place.as_str())].into_iter().flatten().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(", ")
}

/// The parts of the `<address>` block: name, street, city, state, PIN, phone.
fn address_lines(a: &Json) -> Json {
    let street = [s(a, "line1"), s(a, "line2")].into_iter().flatten().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(", ");
    json!([
        s(a, "name").unwrap_or(""),
        street,
        s(a, "city").unwrap_or(""),
        super::addresses::state_name(s(a, "stateCode").unwrap_or("")),
        s(a, "pincode").unwrap_or(""),
        s(a, "phone").unwrap_or(""),
    ])
}

const SWAP_BUTTON: &str = "flex min-h-11 min-w-14 items-center justify-center rounded-ck! border! px-3 text-[0.9375rem]! outline-none touch-manipulation transition-colors duration-150 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none";
const SWAP_PICKED: &str = "border-ck-ink! bg-ck-bg! font-medium! text-ck-ink! [box-shadow:inset_0_0_0_1px_var(--ck-ink)]";
const SWAP_IDLE: &str = "border-ck-line! bg-ck-soft! text-ck-ink!";

/// `SwapPicker` for a line with `picked`.
fn swap_html(line: &Json, picked: &[&str]) -> String {
    let options: Vec<&str> = arr(line, "options").iter().map(|o| o.as_str().unwrap_or("")).collect();
    let variants = arr(line, "variants");
    let groups: Vec<&str> = if options.is_empty() { vec![""] } else { options.clone() };
    let size = options.iter().any(|o| o.to_lowercase().contains("size"));
    let mut h = format!(
        "<section class=\"{}\" aria-labelledby=\"swap-title\"><h2 id=\"swap-title\" class=\"{HEADING} {CARD_TITLE}\">{}</h2>",
        account_card(),
        if size { "Choose your new size" } else { "Choose what you want instead" }
    );
    for (index, name) in groups.iter().enumerate() {
        let buttons = swap_buttons(variants, picked, index);
        let mut row = String::new();
        for (value, on, current, gone) in &buttons {
            let off = *current || *gone;
            let dead = off && !variants.iter().any(|v| arr(v, "values").get(index).and_then(Json::as_str) == Some(value) && v["soldOut"] != true && v["current"] != true);
            row.push_str(&format!(
                "<button type=\"button\" aria-pressed=\"{on}\"{} class=\"{SWAP_BUTTON} {} {} {}\">{}{}</button>",
                if dead { " disabled=\"\"" } else { "" },
                if value.encode_utf16().count() > 5 { "col-span-2" } else { "" },
                if *on { SWAP_PICKED } else { SWAP_IDLE },
                if off { "text-ck-muted! line-through" } else { "" },
                esc(value),
                if *gone { "<span class=\"sr-only\"> (<!-- -->sold out<!-- -->)</span>" } else { "" }
            ));
        }
        let have = buttons.iter().find(|b| b.2).map(|b| b.0);
        let out: Vec<&str> = buttons.iter().filter(|b| b.3).map(|b| b.0).collect();
        let words: Vec<String> = [
            have.map(|v| format!("You have {v}.")),
            (!out.is_empty()).then(|| format!("{} {} sold out.", and_list(&out), if out.len() == 1 { "is" } else { "are" })),
        ]
        .into_iter()
        .flatten()
        .collect();
        h.push_str(&format!(
            "<fieldset class=\"flex flex-col gap-2\"><legend class=\"{} mb-2! {}\">{}</legend><div class=\"grid grid-cols-[repeat(auto-fill,minmax(3.75rem,1fr))] gap-2\">{row}</div>{}</fieldset>",
            super::addresses::CK_LABEL,
            if groups.len() == 1 { "sr-only" } else { "" },
            esc(if name.is_empty() { "Choose what you want instead" } else { name }),
            if words.is_empty() { String::new() } else { format!("<p class=\"text-[0.8125rem] text-ck-muted\">{}</p>", esc(&words.join(" "))) }
        ));
    }
    if let Some(href) = s(line, "productHref") {
        h.push_str(&format!("<a class=\"{ACCOUNT_LINK} self-start underline!\" href=\"{}\">See sizes on the product page</a>", esc(href)));
    }
    h.push_str("</section>");
    h
}

/// `CheckoutSelect` "How many?" for a line with more than one unit left, 1 picked.
fn quantity_html(returnable: i64) -> String {
    let opts: String = (1..=returnable).map(|k| format!("<option value=\"{k}\"{}>{k}</option>", if k == 1 { " selected=\"\"" } else { "" })).collect();
    format!(
        "<div class=\"relative flex min-w-0 flex-col gap-2\"><span id=\"exchange-quantity-label\" class=\"{}\">How many?</span><select aria-hidden=\"true\" tabindex=\"-1\" name=\"exchange-quantity\" class=\"sr-only\">{opts}</select><button id=\"exchange-quantity\" type=\"button\" aria-haspopup=\"listbox\" aria-expanded=\"false\" aria-labelledby=\"exchange-quantity-label exchange-quantity\" class=\"{} flex cursor-pointer items-center gap-2 text-left\"><span class=\"min-w-0 flex-1 truncate\">1</span>{}</button></div>",
        super::addresses::CK_LABEL,
        super::addresses::CK_INPUT,
        icon("chevron", "size-4 shrink-0 text-ck-muted")
    )
}

/// A `ChoiceRow` card: an sr-only legend, its title and the rows.
fn choice_card(title: &str, body: &str) -> String {
    format!(
        "<fieldset class=\"{}\"><legend class=\"sr-only\">{t}</legend><p class=\"{HEADING} {CARD_TITLE}\" aria-hidden=\"true\">{t}</p>{body}</fieldset>",
        account_card(),
        t = esc(title)
    )
}

/// `SendBackFields` at tree context `at`: where (the order's address, else the saved ones to pick
/// from) and how it goes back (courier picked).
fn send_back_html(input: &Json, title: &str, at: &TreeId) -> (String, String) {
    let original = &input["order"]["address"];
    let place = if original.is_object() {
        format!(
            "<address class=\"text-[0.9375rem] leading-relaxed text-ck-muted not-italic\">{}<br/>{}<br/>{}<!-- -->, <!-- -->{}<!-- --> <!-- -->{}<br/>{}</address><button type=\"button\" class=\"{ACCOUNT_LINK} -my-2 self-start underline!\">Change address</button>",
            esc(s(original, "name").unwrap_or("")),
            esc(&[s(original, "line1"), s(original, "line2")].into_iter().flatten().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(", ")),
            esc(s(original, "city").unwrap_or("")),
            esc(super::addresses::state_name(s(original, "stateCode").unwrap_or(""))),
            esc(s(original, "pincode").unwrap_or("")),
            esc(s(original, "phone").unwrap_or(""))
        )
    } else {
        let base = at.push(2, 0).push(2, 1).push(3, 1);
        let saved = arr(input, "addresses");
        let rows: String = saved.iter().enumerate().map(|(i, a)| radio_row(&base.push(saved.len(), i), "address", s(a, "name").unwrap_or(""), Some(&one_line(a)), "", false)).collect();
        format!("<div class=\"flex flex-col gap-2\">{rows}<a class=\"{ACCOUNT_LINK} self-start underline!\" href=\"/account/addresses\">Add an address to your account</a></div>")
    };
    let address = format!(
        "<section class=\"{}\" aria-labelledby=\"send-back-address\"><h2 id=\"send-back-address\" class=\"{HEADING} {CARD_TITLE}\">{}</h2>{place}</section>",
        account_card(),
        esc(title)
    );
    let pick = at.push(2, 1).push(3, 2);
    let pickup = choice_card(
        "How will you send it back?",
        &format!(
            "<div class=\"flex flex-col gap-2\">{}{}</div>",
            radio_row(&pick.push(2, 0), "pickup", "A courier picks it up", Some("From the address above. Keep it packed with the tags on."), "", true),
            radio_row(&pick.push(2, 1), "pickup", "I will send it myself", Some("We will email you the address."), "", false)
        ),
    );
    (address, pickup)
}

/// The page's intro: until when, and what this exchange costs.
fn exchange_intro(until: &str, fee: i64, used: i64) -> String {
    if fee > 0 || used == 0 {
        let cost = if fee > 0 { format!("This exchange costs {}.", rupees(fee)) } else { "Your first exchange is free.".to_string() };
        format!("You can ask until {until}. {cost}")
    } else {
        format!("You can ask until {until}. This exchange is free.")
    }
}

/// The exchange form inside the layout's `<main>`.
pub fn exchange_html(input: &Json, style: &str) -> Result<String, &'static str> {
    let tz: Tz = s(input, "timeZone").unwrap_or("Asia/Kolkata").parse().map_err(|_| "account-exchange:time-zone")?;
    let number = n(&input["order"], "number");
    let x = &input["exchange"];
    let until = match &x["closesAt"] {
        Json::Null => String::new(),
        v => account_date(instant(v).ok_or("account-exchange:date")?, tz),
    };
    let fee = n(x, "feePaise");
    let lines = exchange_lines(input);
    let Some(line) = lines.first() else { return Err("account-exchange:closed") };
    let picked = current_values(line);
    let rules = &input["returns"]["policy"]["exchange"];
    let return_open = input["returns"]["eligibility"]["open"] == true;
    let at = |i: usize| EXCHANGE_FORM.push(11, i);

    // What you send back: a choice of item, or the one item; then how many.
    let items = if lines.len() > 1 {
        let base = at(2).push(4, 2);
        lines
            .iter()
            .enumerate()
            .map(|(i, l)| radio_row(&base.push(lines.len(), i), "item", s(l, "title").unwrap_or(""), Some(&line_hint(l)), &picture_html(s(l, "imageUrl")), i == 0))
            .collect::<String>()
    } else {
        format!(
            "<div class=\"flex items-center gap-3\">{}<div class=\"flex min-w-0 flex-col gap-0.5\"><span class=\"text-[0.9375rem]\">{}</span><span class=\"text-[0.8125rem] text-ck-muted\">{}</span></div></div>",
            picture_html(s(line, "imageUrl")),
            esc(s(line, "title").unwrap_or("")),
            esc(&line_hint(line))
        )
    };
    let quantity = if n(line, "returnable") > 1 { quantity_html(n(line, "returnable")) } else { String::new() };
    let send_back = choice_card("What you send back", &format!("{items}{quantity}"));

    let outcome = if return_open {
        let base = at(3).push(3, 2);
        choice_card(
            "What would you like?",
            &format!(
                "<div class=\"flex flex-col gap-2\">{}{}</div>",
                radio_row(&base.push(2, 0), "outcome", "Another size or colour", Some("Same item, same price"), "", true),
                radio_row(&base.push(2, 1), "outcome", "My money back", Some("Ask for a return instead"), "", false)
            ),
        )
    } else {
        String::new()
    };

    let (address, pickup) = send_back_html(input, "Pick up and deliver here", &at(5));

    let money: String = [("Price difference", rupees(0)), ("Exchange fee", if fee > 0 { rupees(fee) } else { "Free".to_string() })]
        .iter()
        .map(|(k, v)| format!("<div class=\"flex justify-between gap-3 text-ck-muted\"><dt>{k}</dt><dd class=\"text-ck-ink tabular-nums\">{v}</dd></div>"))
        .collect();
    let pay = format!(
        "<section class=\"{}\" aria-labelledby=\"exchange-pay\"><h2 id=\"exchange-pay\" class=\"{HEADING} {CARD_TITLE}\">What you pay</h2><dl class=\"flex flex-col gap-2.5 text-[0.9375rem]\">{money}<div class=\"flex justify-between gap-3 border-t border-ck-line pt-3 font-medium\"><dt>Total</dt><dd class=\"tabular-nums\">{}</dd></div></dl>{}</section>",
        account_card(),
        rupees(fee),
        if fee > 0 { "<p class=\"text-[0.8125rem] text-ck-muted\">You do not pay now. The shop tells you how to pay the fee.</p>" } else { "" }
    );

    // Nothing is picked yet but what the customer has, so the button waits for a size. (A line
    // without the customer's own variant still picks nothing: `pickedVariant` finds none.)
    let variants = arr(line, "variants");
    let wanted = picked_variant(variants, &picked);
    let ready = can_swap_to(wanted);
    let kept = match wanted.filter(|_| ready) {
        Some(v) => {
            let days = n(rules, "holdDays");
            format!(" Once the shop approves, {} is kept for you for {days} {}.", s(v, "title").unwrap_or(""), if days == 1 { "day" } else { "days" })
        }
        None => String::new(),
    };
    let after = format!("<p class=\"text-[0.9375rem] text-ck-muted\">{}{}</p>", later(s(rules, "sendWhen").unwrap_or("arrives")), if kept.is_empty() { String::new() } else { format!("<!-- -->{}", esc(&kept)) });
    let button = if ready {
        format!("<button type=\"submit\" class=\"{CK_BUTTON_PRIMARY}\">Ask for exchange</button>")
    } else {
        format!("<button type=\"submit\" class=\"{CK_BUTTON_PRIMARY}\" disabled=\"\" aria-describedby=\"exchange-pick-first\">Ask for exchange</button><p id=\"exchange-pick-first\" class=\"text-[0.8125rem] text-ck-muted\">Choose a size first.</p>")
    };
    let page = format!(
        "<form class=\"flex max-w-[40rem] flex-col gap-4 sm:gap-6\">{}{send_back}{outcome}{}{address}{pickup}{pay}{after}{button}</form>",
        head_html(number, "Exchange an item", &exchange_intro(&until, fee, n(input, "used"))),
        swap_html(line, &picked)
    );
    Ok(framed(input, style, &format!("/account/orders/{number}/exchange"), &page))
}

/// The item pictures React hoists into the head: every line's when there is a choice, else the one.
pub fn exchange_preloads(input: &Json) -> Vec<String> {
    let lines = exchange_lines(input);
    let shown = if lines.len() > 1 { &lines[..] } else { &lines[..lines.len().min(1)] };
    preloads_of(shown, "imageUrl")
}

/// Where the exchange form posts its request.
pub const EXCHANGE_REQUEST_ACTION: &str = "/theme-actions/exchange-request";

/// `ExchangeForm`'s state without React (`exchange_form.js`): the lines with their variants, the
/// rules, the addresses and the pieces of markup the script draws.
pub fn exchange_script(input: &Json) -> String {
    let lines: Vec<Json> = exchange_lines(input)
        .iter()
        .map(|l| json!({ "id": l["lineId"], "returnable": l["returnable"], "options": l["options"], "variants": l["variants"], "productHref": l["productHref"] }))
        .collect();
    let original = &input["order"]["address"];
    let number = n(&input["order"], "number");
    let saved: Vec<Json> = arr(input, "addresses")
        .iter()
        .map(|a| json!({ "id": a["id"], "name": s(a, "name").unwrap_or(""), "hint": one_line(a), "lines": address_lines(a) }))
        .collect();
    let rules = &input["returns"]["policy"]["exchange"];
    let data = json!({
        "number": number,
        "lines": lines,
        "holdDays": n(rules, "holdDays"),
        "original": if original.is_object() { json!({ "hint": one_line(original), "lines": address_lines(original) }) } else { Json::Null },
        "saved": saved,
        "returnHref": if input["returns"]["eligibility"]["open"] == true { json!(format!("/account/orders/{number}/return")) } else { Json::Null },
        "requestAction": EXCHANGE_REQUEST_ACTION,
        "card": account_card(),
        "title": format!("{HEADING} {CARD_TITLE}"),
        "label": super::addresses::CK_LABEL,
        "input": super::addresses::CK_INPUT,
        "link": ACCOUNT_LINK,
        "choice": CHOICE,
        "radio": RADIO,
        "button": SWAP_BUTTON,
        "picked": SWAP_PICKED,
        "idle": SWAP_IDLE,
        "err": ACCOUNT_ERROR,
        "icons": {
            "alert": icon("alert", "mt-0.5! size-4"),
            "spinner": icon("spinner", "size-4 animate-spin motion-reduce:animate-none"),
            "chevron": icon("chevron", "size-4 shrink-0 text-ck-muted"),
            "check": icon("check", "size-4 shrink-0 text-ck-accent-lift"),
        },
    });
    include_str!("exchange_form.js").replacen("__DATA__", &super::addresses::js(&data), 1)
}

// ---- Warranty claim (`WarrantyForm`, `ClaimSection`, `ClaimFiles`) ----

/// The claim form's two columns (the form, then its grid, then each column), as on the return form.
const CLAIM_LEFT: TreeId = RETURN_LEFT;
const CLAIM_RIGHT: TreeId = TreeId::at((1 << 6) | 42);

/// `WARRANTY_PROBLEMS` with `WARRANTY_PROBLEM_LABELS`, in the order the shopper sees them.
const PROBLEMS: [(&str, &str); 4] = [
    ("not_on", "It does not turn on"),
    ("clicks", "It clicks twice or misses clicks"),
    ("wireless", "The wireless keeps dropping"),
    ("other", "Something else"),
];

/// `WarrantyFormLine`s: the covered lines with units left to claim, each with its cover line.
fn claim_lines(input: &Json, tz: Tz) -> Result<Vec<Json>, &'static str> {
    let mut out = vec![];
    for l in arr(&input["warranty"], "lines") {
        if l["covered"] != true || n(l, "claimable") <= 0 {
            continue;
        }
        let title = [s(l, "title"), s(l, "variantTitle").filter(|v| *v != "Default")].into_iter().flatten().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ");
        let covered = match &l["endsAt"] {
            Json::Null => String::new(),
            v => format!("Covered until {}", account_date(instant(v).ok_or("account-warranty:date")?, tz)),
        };
        out.push(json!({ "id": l["id"], "title": title, "imageUrl": l["imageUrl"], "covered": covered, "askSerial": l["askSerial"] == true }));
    }
    Ok(out)
}

fn claim_tz(input: &Json) -> Result<Tz, &'static str> {
    s(input, "timeZone").unwrap_or("Asia/Kolkata").parse().map_err(|_| "account-warranty:time-zone")
}

/// The claim form inside the layout's `<main>`.
pub fn warranty_html(input: &Json, style: &str) -> Result<String, &'static str> {
    let tz = claim_tz(input)?;
    let number = n(&input["order"], "number");
    let lines = claim_lines(input, tz)?;
    if lines.is_empty() {
        return Err("account-warranty:closed");
    }
    // One line is picked already; with several the shopper picks.
    let picked = if lines.len() == 1 { lines.first() } else { None };

    let items_at = CLAIM_LEFT.push(4, 0).push(4, 2).push(2, 0);
    let rows: String = lines
        .iter()
        .enumerate()
        .map(|(i, l)| radio_row(&items_at.push(lines.len(), i), "item", s(l, "title").unwrap_or(""), s(l, "covered"), &picture_html(s(l, "imageUrl")), picked.is_some()))
        .collect();
    let from_order = if s(&input["warranty"], "startFrom") == Some("ordered") {
        "<p class=\"text-[0.8125rem] text-ck-muted\">We do not have the delivery date, so this counts from the day you ordered.</p>"
    } else {
        ""
    };
    let items = section_html("claim-item", "Which item?", true, &format!("{rows}{from_order}"));

    let problems_at = CLAIM_LEFT.push(4, 1).push(4, 2).push(3, 0);
    let radios: String = PROBLEMS.iter().enumerate().map(|(i, (_, label))| radio_row(&problems_at.push(PROBLEMS.len(), i), "problem", label, None, "", false)).collect();
    let note = format!(
        "<label class=\"flex flex-col gap-2\" for=\"claim-note\"><span class=\"{}\">Tell us more (required)</span><textarea id=\"claim-note\" class=\"{} min-h-24 py-3\" rows=\"4\" maxLength=\"1000\" required=\"\" aria-required=\"true\" placeholder=\"Left button double clicks since last week.\"></textarea></label>",
        super::addresses::CK_LABEL,
        ck_input()
    );
    let problem = section_html("claim-problem", "What is wrong?", true, &format!("<div class=\"flex flex-col\">{radios}</div>{note}"));

    let media = section_html(
        "claim-media",
        "Photos and video",
        false,
        &format!(
            "<ul class=\"flex flex-wrap gap-2\"><li><label class=\"{TILE} cursor-pointer border-dashed border-ck-line-strong focus-within:[box-shadow:0_0_0_3px_var(--ck-ring)] has-disabled:cursor-not-allowed\">{}Add<input type=\"file\" multiple=\"\" accept=\"{CLAIM_ACCEPT}\" class=\"sr-only\"/></label></li></ul><p class=\"text-[0.8125rem] text-ck-muted\">Photos up to 2 MB each, 1 video up to 10 MB.</p>",
            icon("plus", "size-5")
        ),
    );
    let serial = if picked.is_some_and(|l| l["askSerial"] == true) { serial_html() } else { String::new() };

    let (address, pickup) = send_back_html(input, "Pick up from here", &CLAIM_RIGHT.push(4, 0));
    let page = format!(
        "<form noValidate=\"\" class=\"flex flex-col gap-4 sm:gap-6\">{}<div class=\"grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]\"><div class=\"flex min-w-0 flex-col gap-4 sm:gap-6\">{items}{problem}{media}{serial}</div><div class=\"flex min-w-0 flex-col gap-4 sm:gap-6 lg:sticky lg:top-6\">{address}{pickup}<p class=\"text-[0.9375rem] text-ck-muted\">{CLAIM_PROMISE}</p><button type=\"submit\" class=\"{CK_BUTTON_PRIMARY} w-full\">Send claim</button></div></div></form>",
        head_html(number, "Warranty claim", "For an item that stopped working or has a fault.")
    );
    Ok(framed(input, style, &format!("/account/orders/{number}/warranty"), &page))
}

const CLAIM_ACCEPT: &str = "image/jpeg,image/png,image/webp,video/mp4,video/quicktime";
const CLAIM_PROMISE: &str = "We test the item when it arrives. If it is faulty, we replace it, repair it or give store credit.";

/// The serial number card (`CheckoutField`, empty, with its hint).
fn serial_html() -> String {
    format!(
        "<div id=\"claim-serial\" class=\"{} scroll-mt-6 \"><div class=\"flex min-w-0 flex-col gap-2\"><label for=\"claim-serial-number\" class=\"{}\">Serial number<span aria-hidden=\"true\" class=\"ms-0.5 text-ck-danger\">*</span></label><div class=\"relative\"><input id=\"claim-serial-number\" class=\"{}  \" type=\"text\" required=\"\" aria-required=\"true\" autoComplete=\"off\" maxLength=\"100\" aria-describedby=\"claim-serial-number-hint\" name=\"claim-serial-number\" value=\"\"/></div><p id=\"claim-serial-number-hint\" class=\"text-[0.8125rem] leading-snug text-ck-muted\">It is on the sticker under the item, after &quot;S/N&quot;.</p></div></div>",
        account_card(),
        super::addresses::CK_LABEL,
        super::addresses::CK_INPUT
    )
}

/// The item pictures React hoists into the head, in page order.
pub fn warranty_preloads(input: &Json) -> Vec<String> {
    let lines = claim_tz(input).and_then(|tz| claim_lines(input, tz)).unwrap_or_default();
    preloads_of(&lines, "imageUrl")
}

/// Where the claim form posts: small files to the account's own upload route (`uploadClaimFile`),
/// a big video's upload ticket and the claim to theme actions.
pub const CLAIM_FILE_ROUTE: &str = "/account/claim-files";
pub const CLAIM_VIDEO_ACTION: &str = "/theme-actions/claim-video";
pub const WARRANTY_REQUEST_ACTION: &str = "/theme-actions/warranty-request";

/// `WarrantyForm`'s state without React (`warranty_form.js`).
pub fn warranty_script(input: &Json) -> String {
    let lines: Vec<Json> = claim_tz(input)
        .and_then(|tz| claim_lines(input, tz))
        .unwrap_or_default()
        .iter()
        .map(|l| json!({ "id": l["id"], "askSerial": l["askSerial"] }))
        .collect();
    let original = &input["order"]["address"];
    let saved: Vec<Json> = arr(input, "addresses").iter().map(|a| json!({ "id": a["id"], "name": s(a, "name").unwrap_or(""), "hint": one_line(a), "lines": address_lines(a) })).collect();
    let data = json!({
        "number": n(&input["order"], "number"),
        "lines": lines,
        "proof": { "photos": input["proof"]["photos"] == true, "video": input["proof"]["video"] == true },
        "original": if original.is_object() { json!({ "hint": one_line(original), "lines": address_lines(original) }) } else { Json::Null },
        "saved": saved,
        "fileRoute": CLAIM_FILE_ROUTE,
        "videoAction": CLAIM_VIDEO_ACTION,
        "requestAction": WARRANTY_REQUEST_ACTION,
        "serial": serial_html(),
        "card": account_card(),
        "title": format!("{HEADING} {CARD_TITLE}"),
        "link": ACCOUNT_LINK,
        "linkDanger": ACCOUNT_LINK.replace("text-ck-ink!", "text-ck-danger!"),
        "secondary": super::addresses::CK_BUTTON_SECONDARY,
        "label": super::addresses::CK_LABEL,
        "input": super::addresses::CK_INPUT,
        "choice": CHOICE,
        "radio": RADIO,
        "tile": TILE,
        "invalid": ACCOUNT_CARD_INVALID,
        "err": ACCOUNT_ERROR,
        "icons": {
            "alert": icon("alert", "mt-0.5! size-4"),
            "fieldAlert": icon("alert", "mt-px! size-3.5"),
            "plus": icon("plus", "size-5"),
            "upload": icon("spinner", "size-5 animate-spin motion-reduce:animate-none"),
            "spinner": icon("spinner", "size-4 animate-spin motion-reduce:animate-none"),
        },
    });
    include_str!("warranty_form.js").replacen("__DATA__", &super::addresses::js(&data), 1)
}

// ---- Data ----

/// What the store row gives the forms.
pub struct StoreBits<'a> {
    pub preferences: &'a Json,
    pub installed: &'a [String],
}

fn iso(d: DateTime<Utc>) -> String {
    d.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// The shopper, their order (`getCustomerOrder`: this number, this customer, not a draft), the
/// branding, the time zone and the Points nav entry: what every form reads first.
struct Common {
    order: Uuid,
    input: serde_json::Map<String, Json>,
    style: String,
    policy: Policy,
}

/// `account-<page>:<why>`, as a skip reason.
fn skip(page: &str, why: &str) -> &'static str {
    const WHYS: [&str; 8] = ["signed-out", "not-found", "closed", "branding", "theme-colour", "time-zone", "returns-policy", "date"];
    const RETURN: [&str; 8] = ["account-return:signed-out", "account-return:not-found", "account-return:closed", "account-return:branding", "account-return:theme-colour", "account-return:time-zone", "account-return:returns-policy", "account-return:date"];
    const EXCHANGE: [&str; 8] = ["account-exchange:signed-out", "account-exchange:not-found", "account-exchange:closed", "account-exchange:branding", "account-exchange:theme-colour", "account-exchange:time-zone", "account-exchange:returns-policy", "account-exchange:date"];
    const WARRANTY: [&str; 8] = ["account-warranty:signed-out", "account-warranty:not-found", "account-warranty:closed", "account-warranty:branding", "account-warranty:theme-colour", "account-warranty:time-zone", "account-warranty:returns-policy", "account-warranty:date"];
    let table = match page {
        "exchange" => &EXCHANGE,
        "warranty" => &WARRANTY,
        _ => &RETURN,
    };
    WHYS.iter().position(|w| *w == why).map_or("account-form:unknown", |i| table[i])
}

async fn common(tx: &Tx<'_>, shopper: Option<&CustomerData>, number: i64, store: &StoreBits<'_>, theme: &Json, page: &str) -> Result<Result<Common, &'static str>, AnyErr> {
    let why = |w: &str| skip(page, w);
    let Some(me) = shopper else { return Ok(Err(why("signed-out"))) };
    let rows = tx.query("select id from \"order\" where store_id = $1 and number = $2 and customer_id = $3 and status <> 'draft'", &[&tx.store, &(number as i32), &me.id]).await?;
    let Some(r) = rows.first() else { return Ok(Err(why("not-found"))) };
    let order: Uuid = r.get(0);
    let branding = match frame::look_branding(store.preferences, theme) {
        Ok(b) => b,
        Err(w) => return Ok(Err(why(if w == "account:branding" { "branding" } else { "theme-colour" }))),
    };
    let tz_rows = tx.query("select timezone from store where id = $1", &[&tx.store]).await?;
    let tz_name: String = tz_rows.first().map(|r| r.get(0)).unwrap_or_else(|| "Asia/Kolkata".to_string());
    if tz_name.parse::<Tz>().is_err() {
        return Ok(Err(why("time-zone")));
    }
    let points_nav = if store.installed.iter().any(|a| a == "loyalty") {
        let raw = tx.query("select apps -> 'settings' -> 'loyalty' from store where id = $1", &[&tx.store]).await?;
        let raw: Option<Json> = raw.first().and_then(|r| r.get(0));
        super::loyalty::settings(raw.as_ref()).account
    } else {
        false
    };
    let returns_raw: Option<Json> = tx.query("select returns from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    let policy = match warranty::parse_policy(returns_raw.as_ref()) {
        Ok(p) => p,
        Err(_) => return Ok(Err(why("returns-policy"))),
    };
    let mut input = serde_json::Map::new();
    input.insert("path".into(), json!(format!("/account/orders/{number}/{page}")));
    input.insert("me".into(), json!({ "id": me.id.to_string(), "email": me.email, "name": me.name, "phone": me.phone }));
    input.insert("timeZone".into(), json!(tz_name));
    input.insert("loyalty".into(), json!({ "account": points_nav }));
    input.insert("order".into(), json!({ "number": number }));
    Ok(Ok(Common { order, input, style: frame::branding_style(&branding), policy }))
}

/// `orderLinesWithImages`: each line's title, size and picture (the variant's, else its
/// product's first), in line order.
async fn line_views(tx: &Tx<'_>, order: Uuid) -> Result<Vec<Json>, AnyErr> {
    let rows = tx
        .query(
            "select l.id, l.title, l.variant_title, v.product_id, m.url from order_line l join variant v on v.id = l.variant_id \
             left join media m on m.id = v.media_id where l.order_id = $1 order by l.id asc",
            &[&order],
        )
        .await?;
    let mut products: Vec<Uuid> = rows.iter().map(|r| r.get::<_, Uuid>(3)).collect();
    products.sort();
    products.dedup();
    let images: Vec<(Uuid, String)> = if products.is_empty() {
        vec![]
    } else {
        tx.query("select pm.product_id, m.url from product_media pm join media m on m.id = pm.media_id where pm.product_id = any($1) and pm.position = 0", &[&products])
            .await?
            .iter()
            .map(|r| (r.get(0), r.get(1)))
            .collect()
    };
    Ok(rows
        .iter()
        .map(|r| {
            let product: Uuid = r.get(3);
            json!({
                "id": r.get::<_, Uuid>(0).to_string(),
                "title": r.get::<_, Option<String>>(1).unwrap_or_default(),
                "variantTitle": r.get::<_, Option<String>>(2),
                "imageUrl": r.get::<_, Option<String>>(4).or_else(|| images.iter().find(|(p, _)| *p == product).map(|(_, u)| u.clone())),
            })
        })
        .collect())
}

/// `returnEligibility`'s line answers.
fn line_eligibility(lines: &[warranty::Line], returning: &HashMap<Uuid, i64>) -> Vec<Json> {
    lines
        .iter()
        .map(|l| {
            let (left, why) = if l.gift_card {
                (0, "gift_card")
            } else {
                let shipped = l.fulfilled.min(l.quantity).max(0);
                if shipped == 0 {
                    (0, "not_shipped")
                } else {
                    let left = shipped - returning.get(&l.id).copied().unwrap_or(0);
                    if left > 0 { (left, "ok") } else { (0, "already_returning") }
                }
            };
            json!({ "lineId": l.id.to_string(), "returnable": left, "why": why })
        })
        .collect()
}

/// The return form's input for the signed-in shopper, or why Next draws it.
pub async fn load_return(tx: &Tx<'_>, shopper: Option<&CustomerData>, number: i64, store: &StoreBits<'_>, theme: &Json) -> Result<Result<(Json, String), &'static str>, AnyErr> {
    let c = match common(tx, shopper, number, store, theme, "return").await? {
        Ok(c) => c,
        Err(w) => return Ok(Err(w)),
    };
    // `orderReturnState`: the window over the order's facts.
    let Some(o) = warranty::facts(tx, c.order).await? else { return Ok(Err("account-return:not-found")) };
    let delivered = match warranty::delivered_at(tx, &o).await? {
        Ok(d) => d,
        Err(_) => return Ok(Err("account-return:date")),
    };
    let lines = warranty::lines(tx, c.order).await?;
    let returning = warranty::already_returning(tx, c.order).await?;
    let e = warranty::eligibility(&c.policy, &o.status, delivered, &lines, &returning, Utc::now());
    if !e.open {
        return Ok(Err("account-return:closed"));
    }
    let mut input = c.input;
    input.insert(
        "returns".into(),
        json!({
            "policy": { "reasons": c.policy.reasons, "customReasons": c.policy.custom_reasons, "exchanges": c.policy.exchanges },
            "eligibility": { "open": e.open, "closesAt": e.closes_at.map(iso), "lines": line_eligibility(&lines, &returning) },
            "lines": line_views(tx, c.order).await?,
        }),
    );
    Ok(Ok((Json::Object(input), c.style)))
}

/// `swapChoices` (`returns/swap-options.ts`): per order line (not a gift card, product active),
/// the product's variants (not archived) at the current variant's price, the current one included
/// and marked, with their option values and free units; a line with nothing else is left out.
async fn swap_choices(tx: &Tx<'_>, order: Uuid) -> Result<Vec<(Uuid, Json)>, AnyErr> {
    let lines = tx
        .query(
            "select l.id, l.variant_id, v.product_id, v.price_paise from order_line l join variant v on v.id = l.variant_id \
             join product p on p.id = v.product_id where l.order_id = $1 and l.gift_card = false and p.status = 'active'",
            &[&order],
        )
        .await?;
    let mut products: Vec<Uuid> = lines.iter().map(|r| r.get::<_, Uuid>(2)).collect();
    products.sort();
    products.dedup();
    if products.is_empty() {
        return Ok(vec![]);
    }
    let variants = tx
        .query(
            "select v.id, v.product_id, v.title, v.price_paise, v.track_inventory, \
             coalesce((select sum(i.on_hand - i.reserved) from inventory_level i where i.variant_id = v.id), 0)::int \
             from variant v where v.product_id = any($1) and v.archived_at is null order by v.position asc",
            &[&products],
        )
        .await?;
    let options = tx.query("select id, product_id, name from product_option where product_id = any($1) order by position asc", &[&products]).await?;
    let values = tx
        .query(
            "select vo.variant_id, pv.option_id, pv.value from variant_option_value vo join product_option_value pv on pv.id = vo.option_value_id \
             join variant v on v.id = vo.variant_id where v.product_id = any($1)",
            &[&products],
        )
        .await?;
    let mut out = vec![];
    for l in &lines {
        let (line, current, product, price): (Uuid, Uuid, Uuid, Option<i32>) = (l.get(0), l.get(1), l.get(2), l.get(3));
        let own: Vec<(Uuid, String)> = options.iter().filter(|o| o.get::<_, Uuid>(1) == product).map(|o| (o.get(0), o.get(2))).collect();
        let list: Vec<Json> = variants
            .iter()
            .filter(|v| v.get::<_, Uuid>(1) == product)
            .filter(|v| v.get::<_, Uuid>(0) == current || (v.get::<_, Option<i32>>(3).is_some() && v.get::<_, Option<i32>>(3) == price))
            .map(|v| {
                let id: Uuid = v.get(0);
                let title: String = v.get(2);
                let free = if v.get::<_, bool>(4) { Some(v.get::<_, i32>(5).max(0)) } else { None };
                let named: Vec<String> = own
                    .iter()
                    .map(|(o, _)| values.iter().find(|x| x.get::<_, Uuid>(0) == id && x.get::<_, Uuid>(1) == *o).map_or(String::new(), |x| x.get(2)))
                    .collect();
                json!({
                    "variantId": id.to_string(),
                    "title": title,
                    "values": if named.iter().any(|x| !x.is_empty()) { named } else { vec![title.clone()] },
                    "free": free,
                    "soldOut": free == Some(0),
                    "current": id == current,
                })
            })
            .collect();
        if !list.iter().any(|v| v["current"] != true) {
            continue;
        }
        out.push((line, json!({ "options": own.iter().map(|(_, n)| n.clone()).collect::<Vec<_>>(), "variants": list })));
    }
    Ok(out)
}

/// `exchangesUsed`: exchanges asked for on the first order of this chain and every order its
/// exchanges and claims made, declined and cancelled ones aside.
async fn exchanges_used(tx: &Tx<'_>, order: Uuid) -> Result<i64, AnyErr> {
    let mut ids = vec![warranty::first_order_of(tx, order).await?];
    let mut seen = ids.clone();
    let mut used = 0;
    for _ in 0..10 {
        if ids.is_empty() {
            break;
        }
        let rows = tx
            .query(
                "select kind::text, exchange_order_id from return_request where order_id = any($1) \
                 and kind in ('exchange', 'warranty') and status not in ('rejected', 'cancelled')",
                &[&ids],
            )
            .await?;
        used += rows.iter().filter(|r| r.get::<_, String>(0) == "exchange").count() as i64;
        ids = rows.iter().filter_map(|r| r.get::<_, Option<Uuid>>(1)).filter(|id| !seen.contains(id)).collect();
        seen.extend(ids.iter().copied());
    }
    Ok(used)
}

/// `getCustomerOrder`'s `address`: the order's shipping address, or null.
async fn order_address(tx: &Tx<'_>, order: Uuid) -> Result<Json, AnyErr> {
    Ok(tx
        .query("select a.name, a.line1, a.line2, a.city, a.state_code, a.pincode, a.phone from \"order\" o join address a on a.id = o.shipping_address_id where o.id = $1", &[&order])
        .await?
        .first()
        .map_or(Json::Null, |r| {
            json!({ "name": r.get::<_, String>(0), "line1": r.get::<_, String>(1), "line2": r.get::<_, Option<String>>(2), "city": r.get::<_, String>(3), "stateCode": r.get::<_, String>(4), "pincode": r.get::<_, String>(5), "phone": r.get::<_, String>(6) })
        }))
}

/// `listAddresses`: the shopper's saved addresses, the default first, then the newest.
async fn saved_addresses(tx: &Tx<'_>, customer: Uuid) -> Result<Vec<Json>, AnyErr> {
    Ok(tx
        .query(
            "select id, name, line1, line2, city, state_code, pincode, phone from customer_address \
             where customer_id = $1 order by is_default desc, created_at desc, id asc",
            &[&customer],
        )
        .await?
        .iter()
        .map(|r| json!({ "id": r.get::<_, Uuid>(0).to_string(), "name": r.get::<_, String>(1), "line1": r.get::<_, String>(2), "line2": r.get::<_, Option<String>>(3), "city": r.get::<_, String>(4), "stateCode": r.get::<_, String>(5), "pincode": r.get::<_, String>(6), "phone": r.get::<_, String>(7) }))
        .collect())
}

/// The exchange form's input for the signed-in shopper, or why Next draws it.
pub async fn load_exchange(tx: &Tx<'_>, shopper: Option<&CustomerData>, number: i64, store: &StoreBits<'_>, theme: &Json) -> Result<Result<(Json, String), &'static str>, AnyErr> {
    let c = match common(tx, shopper, number, store, theme, "exchange").await? {
        Ok(c) => c,
        Err(w) => return Ok(Err(w)),
    };
    let Some(me) = shopper else { return Ok(Err("account-exchange:signed-out")) };
    let Some(o) = warranty::facts(tx, c.order).await? else { return Ok(Err("account-exchange:not-found")) };
    let delivered = match warranty::delivered_at(tx, &o).await? {
        Ok(d) => d,
        Err(_) => return Ok(Err("account-exchange:date")),
    };
    let lines = warranty::lines(tx, c.order).await?;
    let returning = warranty::already_returning(tx, c.order).await?;
    let now = Utc::now();
    // `exchangeState`: the return window over the exchange rules, the swappable lines, the fee.
    let choices = if c.policy.exchanges { swap_choices(tx, c.order).await? } else { vec![] };
    let swappable: Vec<Uuid> = choices.iter().map(|(id, _)| *id).collect();
    let x = warranty::exchange(&c.policy, &o, delivered, &lines, &returning, &swappable, now);
    if x.why != "ok" {
        return Ok(Err("account-exchange:closed"));
    }
    let open: Vec<Json> = line_views(tx, c.order)
        .await?
        .into_iter()
        .filter_map(|v| {
            let id: Uuid = s(&v, "id")?.parse().ok()?;
            let (_, swap) = choices.iter().find(|(l, _)| *l == id)?;
            let left = lines.iter().find(|l| l.id == id).map_or(0, |l| warranty::returnable(l, &returning));
            (left > 0).then(|| {
                json!({
                    "lineId": v["id"], "title": v["title"], "variantTitle": v["variantTitle"], "imageUrl": v["imageUrl"],
                    "returnable": left, "options": swap["options"], "variants": swap["variants"],
                })
            })
        })
        .collect();
    let used = exchanges_used(tx, c.order).await?;
    // `getCustomerOrder`'s address and line prices; `orderReturnState`'s window; `listAddresses`.
    let address = order_address(tx, c.order).await?;
    let prices: Vec<Json> = tx
        .query(
            "select l.id, l.unit_price_paise, case when p.status = 'active' then p.handle end from order_line l \
             join variant v on v.id = l.variant_id join product p on p.id = v.product_id where l.order_id = $1 order by l.id asc",
            &[&c.order],
        )
        .await?
        .iter()
        .map(|r| json!({ "id": r.get::<_, Uuid>(0).to_string(), "unitPricePaise": r.get::<_, i32>(1), "productHandle": r.get::<_, Option<String>>(2) }))
        .collect();
    let saved = saved_addresses(tx, me.id).await?;
    let e = warranty::eligibility(&c.policy, &o.status, delivered, &lines, &returning, now);
    let rules = &c.policy.exchange_rules;
    let mut input = c.input;
    input.insert("order".into(), json!({ "number": number, "address": address, "lines": prices }));
    input.insert(
        "exchange".into(),
        json!({ "open": true, "why": "ok", "closesAt": x.closes_at.map(iso), "feePaise": rules.fee_after(used), "lines": open }),
    );
    input.insert("used".into(), json!(used));
    input.insert(
        "returns".into(),
        json!({ "policy": { "exchange": { "sendWhen": rules.send_when, "holdDays": rules.hold_days } }, "eligibility": { "open": e.open, "closesAt": e.closes_at.map(iso) } }),
    );
    input.insert("addresses".into(), json!(saved));
    Ok(Ok((Json::Object(input), c.style)))
}

/// `shopperClaimsClosed`: blocked from claims, or at the shop's "at most N claims in M months".
async fn claims_closed(tx: &Tx<'_>, policy: &Policy, customer: Uuid) -> Result<bool, AnyErr> {
    let blocked = tx.query("select 1 from customer where store_id = $1 and id = $2 and claims_blocked_at is not null", &[&tx.store, &customer]).await?;
    if !blocked.is_empty() {
        return Ok(true);
    }
    let Some((claims, months)) = policy.warranty.limit else { return Ok(false) };
    let rows = tx
        .query(
            "select count(*)::int from return_request r join \"order\" o on o.id = r.order_id \
             where r.store_id = $1 and o.customer_id = $2 and r.kind = 'warranty' and r.status <> 'cancelled' \
             and r.requested_at >= now() - make_interval(months => $3::int)",
            &[&tx.store, &customer, &(months as i32)],
        )
        .await?;
    let made: i32 = rows.first().map_or(0, |r| r.get(0));
    Ok(i64::from(made) >= claims)
}

/// The claim form's input for the signed-in shopper, or why Next draws it.
pub async fn load_warranty(tx: &Tx<'_>, shopper: Option<&CustomerData>, number: i64, store: &StoreBits<'_>, theme: &Json) -> Result<Result<(Json, String), &'static str>, AnyErr> {
    let c = match common(tx, shopper, number, store, theme, "warranty").await? {
        Ok(c) => c,
        Err(w) => return Ok(Err(w)),
    };
    let Some(me) = shopper else { return Ok(Err("account-warranty:signed-out")) };
    let Some(o) = warranty::facts(tx, c.order).await? else { return Ok(Err("account-warranty:not-found")) };
    // `warrantyState`: where cover counts from, each line's end, serial and units left.
    let cover = match warranty::cover(tx, &c.policy, &o, Utc::now()).await? {
        Ok(cv) => cv,
        Err(u) => return Ok(Err(if u.0.ends_with("time-zone") { "account-warranty:time-zone" } else { "account-warranty:date" })),
    };
    if !cover.open {
        return Ok(Err("account-warranty:closed"));
    }
    // Blocked, or past the claim limit: React shows "Please contact us" (`ReturnsClosed`).
    if claims_closed(tx, &c.policy, me.id).await? {
        return Ok(Err("account-warranty:claims-closed"));
    }
    let views = line_views(tx, c.order).await?;
    // In `orderLinesWithImages` order (line id), gift cards left out as `warrantyState` does.
    let lines: Vec<Json> = views
        .iter()
        .filter_map(|v| {
            let l = cover.lines.iter().find(|l| s(v, "id") == Some(l.id.to_string().as_str()))?;
            Some(json!({
                "id": v["id"], "title": v["title"], "variantTitle": v["variantTitle"], "imageUrl": v["imageUrl"],
                "endsAt": l.ends_at.map(iso), "covered": l.covered, "claimable": l.claimable, "askSerial": l.ask_serial,
            }))
        })
        .collect();
    let mut input = c.input;
    input.insert("order".into(), json!({ "number": number, "address": order_address(tx, c.order).await? }));
    input.insert("warranty".into(), json!({ "open": true, "startFrom": if cover.from_order { "ordered" } else { "delivered" }, "lines": lines }));
    input.insert("proof".into(), json!({ "photos": c.policy.warranty.proof_photos, "video": c.policy.warranty.proof_video }));
    input.insert("addresses".into(), json!(saved_addresses(tx, me.id).await?));
    Ok(Ok((Json::Object(input), c.style)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const RETURN_CASES: &str = include_str!("testdata/account_return_cases.json");
    const EXCHANGE_CASES: &str = include_str!("testdata/account_exchange_cases.json");
    const REACT_ACTION: &str = "action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\"";

    /// React's page with its hoisted preloads and form-replay script taken off, and its
    /// server-action form (Sign out) written as Rust writes it.
    fn react(html: &str) -> (String, Vec<String>) {
        let mut rest = html;
        let mut preloads = Vec::new();
        while let Some(tail) = rest.strip_prefix("<link rel=\"preload\" as=\"image\" href=\"") {
            let end = tail.find("\"/>").unwrap();
            preloads.push(tail[..end].replace("&amp;", "&"));
            rest = &tail[end + 3..];
        }
        let rest = match rest.find("<script>addEventListener(\"submit\"") {
            Some(at) => &rest[..at],
            None => rest,
        };
        (rest.replace(REACT_ACTION, &format!("action=\"{}\" method=\"post\"", super::super::SIGN_OUT_ACTION)), preloads)
    }

    fn same(name: &str, got: &str, want: &str) {
        if got != want {
            let at = got.bytes().zip(want.bytes()).take_while(|(x, y)| x == y).count();
            let from = at.saturating_sub(150);
            panic!("{name} differs at {at}:\n rust: {}\nreact: {}", &got[from..(at + 150).min(got.len())], &want[from..(at + 150).min(want.len())]);
        }
    }

    #[test]
    fn tree_ids_match_react() {
        let base = RETURN_LEFT;
        assert_eq!(base.push(3, 0).push(4, 2).push(1, 0).push(2, 0).use_id(), "_R_6qq_");
        assert_eq!(base.push(3, 0).push(4, 2).push(1, 0).push(2, 0).push(3, 2).use_id(), "_R_1mqq_");
        assert_eq!(base.push(3, 1).push(4, 2).push(4, 0).push(7, 1).use_id(), "_R_12sq_");
        // Past 30 bits React moves the low digits to the overflow.
        let deep = (0..12).fold(TreeId::at(1), |t, _| t.push(7, 6));
        assert!(deep.use_id().starts_with("_R_") && deep.use_id().ends_with('_'));
    }

    #[test]
    fn return_form_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(RETURN_CASES).unwrap();
        assert!(cases.len() >= 3);
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let style = frame::branding_style(&frame::branding_of(Some(&c["branding"])).unwrap());
            let (want, want_preloads) = react(c["html"].as_str().unwrap());
            same(name, &return_html(c, &style).unwrap(), &want);
            assert_eq!(return_preloads(c), want_preloads, "{name}");
        }
    }

    #[test]
    fn return_script_data() {
        let cases: Vec<Json> = serde_json::from_str(RETURN_CASES).unwrap();
        let mixed = cases.iter().find(|c| c["name"] == "mixed-lines").unwrap();
        let js = return_script(mixed);
        assert!(!js.contains("__DATA__") && js.contains(RETURN_REQUEST_ACTION) && js.contains(RETURN_PHOTO_ACTION));
        // The store's own reasons go before "Something else", as codes.
        assert!(js.contains(r#""reasons":["damaged","wrong_item","size","changed_mind","custom:Too loud","custom:Box \"crushed\" \u003cbadly\u003e \u0026 torn","other"]"#), "{js}");
        assert!(js.contains(r#"{"id":"l1","returnable":3}"#) && js.contains(r#"{"id":"l2","returnable":0}"#));
    }

    #[test]
    fn reasons_order() {
        let p = json!({ "reasons": ["other", "damaged"], "customReasons": [" Too big "] });
        assert_eq!(return_reasons(&p), vec!["damaged", "custom:Too big", "other"]);
        assert_eq!(reason_label("custom:Too big"), "Too big");
        let lines = vec![
            warranty::Line { id: Uuid::from_u128(1), product_id: Uuid::nil(), quantity: 2, fulfilled: 2, gift_card: false },
            warranty::Line { id: Uuid::from_u128(2), product_id: Uuid::nil(), quantity: 1, fulfilled: 1, gift_card: true },
            warranty::Line { id: Uuid::from_u128(3), product_id: Uuid::nil(), quantity: 1, fulfilled: 0, gift_card: false },
            warranty::Line { id: Uuid::from_u128(4), product_id: Uuid::nil(), quantity: 1, fulfilled: 1, gift_card: false },
        ];
        let returning = HashMap::from([(Uuid::from_u128(1), 1), (Uuid::from_u128(4), 1)]);
        let e = line_eligibility(&lines, &returning);
        let got: Vec<(i64, &str)> = e.iter().map(|l| (n(l, "returnable"), s(l, "why").unwrap())).collect();
        assert_eq!(got, vec![(1, "ok"), (0, "gift_card"), (0, "not_shipped"), (0, "already_returning")]);
    }

    #[test]
    fn exchange_form_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(EXCHANGE_CASES).unwrap();
        assert!(cases.len() >= 3);
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let style = frame::branding_style(&frame::branding_of(Some(&c["branding"])).unwrap());
            let (want, want_preloads) = react(c["html"].as_str().unwrap());
            same(name, &exchange_html(c, &style).unwrap(), &want);
            assert_eq!(exchange_preloads(c), want_preloads, "{name}");
        }
    }

    const WARRANTY_CASES: &str = include_str!("testdata/account_warranty_cases.json");

    #[test]
    fn warranty_form_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(WARRANTY_CASES).unwrap();
        assert!(cases.len() >= 3);
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let style = frame::branding_style(&frame::branding_of(Some(&c["branding"])).unwrap());
            let (want, want_preloads) = react(c["html"].as_str().unwrap());
            same(name, &warranty_html(c, &style).unwrap(), &want);
            assert_eq!(warranty_preloads(c), want_preloads, "{name}");
        }
    }

    #[test]
    fn warranty_tree_ids() {
        assert_eq!(CLAIM_RIGHT, TreeId::at(6).push(2, 1).push(2, 1));
        assert_eq!(CLAIM_LEFT.push(4, 0).push(4, 2).push(2, 0).push(2, 0).use_id(), "_R_liq_");
        assert_eq!(CLAIM_RIGHT.push(4, 0).push(2, 1).push(3, 2).push(2, 0).use_id(), "_R_f3a_");
        assert_eq!(CLAIM_RIGHT.push(4, 0).push(2, 0).push(2, 1).push(3, 1).push(2, 0).use_id(), "_R_1kja_");
    }

    #[test]
    fn warranty_script_data() {
        let cases: Vec<Json> = serde_json::from_str(WARRANTY_CASES).unwrap();
        let day = cases.iter().find(|c| c["name"] == "choose-from-order-day").unwrap();
        let js = warranty_script(day);
        let data: Json = serde_json::from_str(js.split("var D=").nth(1).unwrap().split(",d=document").next().unwrap()).unwrap();
        // Only covered lines with units left, in page order; no order address, two saved ones.
        assert_eq!(data["lines"], json!([{ "id": "l1", "askSerial": true }, { "id": "l4", "askSerial": false }]));
        assert_eq!(data["proof"], json!({ "photos": true, "video": false }));
        assert!(data["original"].is_null());
        assert_eq!(data["saved"].as_array().unwrap().len(), 2);
        assert_eq!(data["requestAction"], "/theme-actions/warranty-request");
        assert!(!js.contains("__DATA__"));
    }

    #[test]
    fn exchange_tree_ids() {
        let form = EXCHANGE_FORM;
        assert_eq!(form.push(11, 2).push(4, 2).push(2, 1).use_id(), "_R_16e_");
        assert_eq!(form.push(11, 3).push(3, 2).push(2, 1).use_id(), "_R_mi_");
        assert_eq!(form.push(11, 5).push(2, 0).push(2, 1).push(3, 1).push(2, 1).use_id(), "_R_aiq_");
        assert_eq!(form.push(11, 5).push(2, 1).push(3, 2).push(2, 0).use_id(), "_R_1sq_");
    }

    #[test]
    fn swap_buttons_match_ts() {
        let v = |id: &str, values: &[&str], sold: bool, current: bool| json!({ "variantId": id, "title": values.join(" / "), "values": values, "soldOut": sold, "current": current });
        let variants = vec![v("a", &["M", "Black"], false, true), v("b", &["L", "Black"], false, false), v("c", &["M", "White"], true, false)];
        // With what the customer has picked: M is theirs, L free; Black theirs, White gone.
        assert_eq!(swap_buttons(&variants, &["M", "Black"], 0), vec![("M", false, true, false), ("L", false, false, false)]);
        assert_eq!(swap_buttons(&variants, &["M", "Black"], 1), vec![("Black", false, true, false), ("White", false, false, true)]);
        // L picked: L / White does not exist, so White counts as gone.
        assert_eq!(swap_buttons(&variants, &["L", "Black"], 1), vec![("Black", true, false, false), ("White", false, false, true)]);
        assert!(can_swap_to(picked_variant(&variants, &["L", "Black"])));
        assert!(!can_swap_to(picked_variant(&variants, &["M", "White"])));
        assert!(picked_variant(&variants, &[]).is_none());
        assert_eq!(and_list(&["A"]), "A");
        assert_eq!(and_list(&["A", "B", "C"]), "A, B and C");
        assert_eq!(exchange_intro("3 Jan 2027", 0, 1), "You can ask until 3 Jan 2027. This exchange is free.");
        assert_eq!(exchange_intro("3 Jan 2027", 0, 0), "You can ask until 3 Jan 2027. Your first exchange is free.");
    }

    #[test]
    fn exchange_script_data() {
        let cases: Vec<Json> = serde_json::from_str(EXCHANGE_CASES).unwrap();
        let two = cases.iter().find(|c| c["name"] == "two-lines-fee").unwrap();
        let js = exchange_script(two);
        assert!(!js.contains("__DATA__") && js.contains(EXCHANGE_REQUEST_ACTION));
        assert!(js.contains(r#""returnHref":"/account/orders/2441/return""#), "{js}");
        assert!(js.contains(r#""hint":"12 MG Road, Near \"Big\" \u003cBazaar\u003e \u0026 Co, Bengaluru, Karnataka 560001""#), "{js}");
        let one = cases.iter().find(|c| c["name"] == "one-line-free").unwrap();
        assert!(exchange_script(one).contains(r#""returnHref":null"#));
    }
}
