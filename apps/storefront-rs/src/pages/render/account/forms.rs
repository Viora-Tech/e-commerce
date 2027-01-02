//! The account order's request forms on a Blocks theme, each byte-equal with React's server render
//! inside its layout's `MainAccount` (`AccountFrame`, `AccountNav`):
//!
//! - `/account/orders/<n>/return`: `AccountReturnPage` (`ReturnForm`), on
//!   `testdata/account_return_cases.json` (`tools/page_parity/gen_account_return.tsx`).
//!
//! Each page is drawn from one JSON input in the shape of its parity case (what the React page
//! reads); `load_*` reads it from the database for the `wc_customer` session's shopper, as
//! `getCustomerOrder` filters (number, this customer, not a draft).
//!
//! The client parts are vanilla scripts (`return_form.js`): React's state without React. Their
//! posts go to JSON theme actions that call the same server actions for the session's shopper:
//! photos to `/theme-actions/return-photo` (`uploadReturnPhotoAction`), the request to
//! `/theme-actions/return-request` (`submitReturnAction`, which checks every rule again).
//!
//! Hands back (`x-plain-skip-reason`): `account-return:signed-out` (Next sends the shopper to sign
//! in), `:not-found` (another shopper's order, a draft, an unknown number: Next's 404), `:closed`
//! (the return window is not open: Next redirects to the order), and the stored values Rust is
//! unsure it reads as TS does (`:returns-policy`, `:date`, `:time-zone`, `:branding`,
//! `:theme-colour`).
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
fn head_html(number: i64, title: &str, intro: &str) -> String {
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
fn picture_html(src: Option<&str>) -> String {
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

/// `ChoiceRow` with a dot (not picked), at tree context `at`.
fn radio_row(at: &TreeId, name: &str, label: &str, hint: Option<&str>, picture: &str) -> String {
    let id = at.use_id();
    let align = if picture.is_empty() { "items-start py-1.5" } else { "items-center" };
    format!("<label for=\"{id}\" class=\"{CHOICE} {align}\"><input id=\"{id}\" type=\"radio\" class=\"{RADIO}\" name=\"{name}\"/>{picture}{}</label>", words_html(label, hint))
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
    let radios: String = reasons.iter().enumerate().map(|(i, code)| radio_row(&reasons_at.push(reasons.len(), i), "reason", reason_label(code), None, "")).collect();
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
    let table = match page {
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

#[cfg(test)]
mod tests {
    use super::*;

    const RETURN_CASES: &str = include_str!("testdata/account_return_cases.json");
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
}
