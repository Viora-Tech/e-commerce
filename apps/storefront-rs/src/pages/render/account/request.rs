//! The account's request page (`/account/orders/<n>/requests/<r>`: one exchange or warranty claim)
//! on a Blocks theme: React's `AccountRequestPage`
//! (`app/-s/[storeId]/account/(signed-in)/orders/[number]/requests/[request]/page.tsx`:
//! `AftercareHead`, where it stands (`requestNow`), `OfferAnswer`, `RequestSteps`,
//! `RequestItemCard`, and on a claim `ClaimMessages`) inside its layout's `MainAccount`, byte-equal
//! with its server render on `testdata/account_request_cases.json`
//! (`tools/page_parity/gen_account_request.tsx`).
//!
//! The page is drawn from one JSON input in the shape of a parity case: the stored request row
//! (`return_request`) with its first line, its live new order, the claimed line's cover end and the
//! offered size's title, the claim's messages, the order's number and the item's picture, the
//! store's name, contact email and time zone, the query's `sent`, and `now` (the chat's "Today").
//! `view` turns the row into `shopperRequests`' view (`aftercareTimeline`, `feeDue`...) as core
//! does; `load` reads it for the `wc_customer` session's shopper (`getCustomerOrder`: this
//! number, this customer, not a draft; the request by its number among the order's exchanges and
//! claims).
//!
//! The page script (`request.js`) does what `OfferAnswer` and `ClaimReplyBox` do, posting JSON to
//! theme actions that call the page's own server actions unchanged
//! (`lib/account-form-actions.ts`): `offer-answer` (`answerOfferAction`) and `claim-message`
//! (`sendClaimMessageAction`). After an answer the page reloads, as React's revalidated page
//! does; after a message the chat is drawn again from the page itself.
//!
//! Hands back (`x-plain-skip-reason`): `account-request:signed-out` (Next sends the shopper to
//! sign in), `:not-found` (another shopper's order, a draft, no such request: Next's 404),
//! `:unread` (the shop wrote since the shopper last looked: opening the page marks those read,
//! a write Next does), `:liquid`, `:staff`, `:template` (as the order page), and the stored values
//! Rust is unsure it reads as TS does (`:returns-policy`, `:date`, `:time-zone`, `:branding`,
//! `:theme-colour`, `:offer`).

use super::super::main_product::html::{esc, store_money};
use super::addresses::{js, CK_BUTTON_SECONDARY, CK_INPUT};
use super::forms::{head_html, picture_html};
use super::warranty;
use super::{account_date, frame, icon, nav_for, CK_BUTTON_PRIMARY, CK_CARD, CK_LIFT, HEADING};
use crate::pages::data::customer::CustomerData;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use chrono::{DateTime, Datelike, Duration, NaiveDate, Timelike, Utc};
use chrono_tz::Tz;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const CARD_TITLE: &str = "text-[1.0625rem]! leading-snug! font-semibold!";
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
/// `CLAIM_MESSAGE_MAX`.
const CLAIM_MESSAGE_MAX: usize = 2000;
/// Where the offer's yes or no and a claim message post (`lib/account-form-actions.ts`).
pub const OFFER_ACTION: &str = "/theme-actions/offer-answer";
pub const MESSAGE_ACTION: &str = "/theme-actions/claim-message";

fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

fn account_card() -> String {
    format!("{CK_CARD} {CK_LIFT} flex flex-col gap-4 p-5 sm:p-6")
}

fn card_title(id: &str, words: &str) -> String {
    format!("<h2 id=\"{id}\" class=\"{HEADING} {CARD_TITLE}\">{}</h2>", esc(words))
}

fn money(paise: i64) -> String {
    store_money(paise, None)
}

/// A stored instant (the input's ISO strings).
fn instant(v: Option<&Json>) -> Option<DateTime<Utc>> {
    v.and_then(Json::as_str).and_then(|s| DateTime::parse_from_rfc3339(s).ok()).map(|d| d.with_timezone(&Utc))
}

/// JavaScript truthiness of a stored value.
fn truthy(v: Option<&Json>) -> bool {
    match v {
        None | Some(Json::Null) | Some(Json::Bool(false)) => false,
        Some(Json::String(a)) => !a.is_empty(),
        Some(Json::Number(x)) => x.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(_) => true,
    }
}

/// A non-empty string, as `a || b` and `.filter(Boolean)` read one.
fn text<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    s(v, k).filter(|t| !t.is_empty())
}

/// `new Date(raw)` for an offer's stored day or instant: a plain day is UTC midnight; anything
/// else JavaScript might read differently is unsure.
fn offer_instant(raw: &str) -> Result<DateTime<Utc>, &'static str> {
    let t = raw.as_bytes();
    if t.len() == 10 && t[4] == b'-' && t[7] == b'-' {
        return NaiveDate::parse_from_str(raw, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(0, 0, 0)).map(|d| d.and_utc()).ok_or("account-request:date");
    }
    DateTime::parse_from_rfc3339(raw).map(|d| d.with_timezone(&Utc)).map_err(|_| "account-request:date")
}

// ---- The view (`returns/shopper-aftercare.ts`, `aftercare-rules.ts`) ----

#[derive(Clone, Debug, PartialEq)]
struct Step {
    key: &'static str,
    at: Option<DateTime<Utc>>,
    done: bool,
}

fn step(key: &'static str, at: Option<DateTime<Utc>>, done: Option<bool>) -> Step {
    let done = done.unwrap_or(at.is_some());
    Step { key, at: if done { at } else { None }, done }
}

/// `aftercareTimeline`: the steps of an exchange or a warranty claim, done or still ahead.
fn timeline(r: &Json, kind: &str, offer: Option<(Option<&str>, Option<DateTime<Utc>>)>, new_item_sent: Option<DateTime<Utc>>) -> Vec<Step> {
    let t = |k: &str| instant(r.get(k));
    let status = s(r, "status").unwrap_or("");
    let resolution = s(r, "resolution");
    let asked = step("requested", t("requestedAt"), None);
    let skipped = t("receivedAt").is_some() && t("pickupArrangedAt").is_none();
    let mut arrival = vec![];
    if !skipped {
        arrival.push(step("in_transit", t("pickupArrangedAt"), None));
    }
    arrival.push(step("received", t("receivedAt"), None));
    if status == "cancelled" {
        return vec![asked, step("cancelled", t("resolvedAt"), Some(true))];
    }
    if status == "rejected" {
        if t("receivedAt").is_none() {
            return vec![asked, step("rejected", t("rejectedAt"), Some(true))];
        }
        let mut out = vec![asked, step("approved", t("approvedAt"), None)];
        out.extend(arrival);
        out.extend([step("tested", t("testedAt"), None), step("rejected", t("rejectedAt"), Some(true)), step("sent_back", t("sentBackAt"), None)]);
        return out;
    }
    if kind == "exchange" {
        let swaps = resolution.is_none() || resolution == Some("exchange");
        let mut out = vec![asked];
        if let Some((answer, answered)) = offer {
            out.push(step("offer", answered, Some(answer == Some("yes"))));
        }
        out.push(step("approved", t("approvedAt"), None));
        out.extend(arrival);
        if swaps {
            out.push(step("sent", new_item_sent, None));
        }
        out.push(step("resolved", t("resolvedAt"), Some(status == "resolved" && (!swaps || new_item_sent.is_some()))));
        return out;
    }
    let goes_back = matches!(resolution, Some("repair" | "send_back"));
    let mut out = vec![asked, step("approved", t("approvedAt"), None)];
    out.extend(arrival);
    out.push(step("tested", t("testedAt"), None));
    if resolution == Some("exchange") {
        out.push(step("sent", new_item_sent, None));
    }
    if goes_back {
        out.push(step("sent_back", t("sentBackAt"), None));
    }
    out.push(step("resolved", t("resolvedAt"), Some(status == "resolved" && (resolution != Some("exchange") || new_item_sent.is_some()))));
    out
}

/// What the page reads of the request (`ShopperRequest`).
struct View<'a> {
    row: &'a Json,
    number: i64,
    label: String,
    kind: &'static str,
    status: &'a str,
    resolution: Option<&'a str>,
    steps: Vec<Step>,
    item: Option<&'a Json>,
    /// The waiting offer: its choice, the offered size's title and the expected day.
    offer: Option<(&'a str, Option<&'a str>, Option<DateTime<Utc>>)>,
    declined: Option<&'a str>,
    warranty_until: Option<DateTime<Utc>>,
    held_until: Option<DateTime<Utc>>,
    fee: i64,
    fee_due: bool,
    new_order: Option<(i64, Option<DateTime<Utc>>)>,
}

fn view(input: &Json) -> Result<View<'_>, &'static str> {
    let r = &input["request"];
    let kind = if s(r, "kind") == Some("warranty") { "warranty" } else { "exchange" };
    let status = s(r, "status").unwrap_or("");
    let number = r.get("number").and_then(Json::as_i64).unwrap_or(0);
    let raw_offer = r.get("offer").filter(|o| truthy(Some(o)));
    let timeline_offer = match raw_offer {
        Some(o) => {
            let answered = match o.get("answeredAt") {
                Some(Json::String(a)) if !a.is_empty() => Some(DateTime::parse_from_rfc3339(a).map_err(|_| "account-request:date")?.with_timezone(&Utc)),
                Some(Json::String(_)) | Some(Json::Null) | None => None,
                Some(_) => return Err("account-request:offer"),
            };
            Some((s(o, "answer"), answered))
        }
        None => None,
    };
    let new_order = input.get("newOrder").filter(|o| o.is_object()).map(|o| (o.get("number").and_then(Json::as_i64).unwrap_or(0), instant(o.get("sentAt"))));
    let offer = match raw_offer {
        Some(o) if status == "requested" && !truthy(o.get("answer")) => {
            let expected = match o.get("expectedOn") {
                Some(Json::String(e)) if !e.is_empty() => Some(offer_instant(e)?),
                Some(Json::String(_)) | Some(Json::Null) | None => None,
                Some(_) => return Err("account-request:offer"),
            };
            Some((s(o, "choice").unwrap_or(""), s(input, "offered"), expected))
        }
        _ => None,
    };
    let fee = r.get("feePaise").and_then(Json::as_i64).unwrap_or(0);
    let held = r.get("heldStock").and_then(Json::as_array).is_some_and(|a| !a.is_empty());
    Ok(View {
        row: r,
        number,
        label: format!("R-{number}"),
        kind,
        status,
        resolution: s(r, "resolution"),
        steps: timeline(r, kind, timeline_offer, new_order.and_then(|(_, at)| at)),
        item: input.get("line").filter(|l| l.is_object()),
        offer,
        declined: if status == "rejected" { s(r, "decisionNote") } else { None },
        warranty_until: if kind == "warranty" { instant(input.get("coverEndsAt")) } else { None },
        held_until: if held { instant(r.get("heldUntil")) } else { None },
        fee,
        fee_due: fee > 0 && r.get("feePaidAt").is_none_or(Json::is_null) && status != "cancelled" && status != "rejected",
        new_order,
    })
}

// ---- Words (`data/aftercare.ts`, `data/claim-messages.ts`, `lib/request-now.ts`) ----

/// `requestNow`: where it stands, as one line and one sentence.
fn now_words(v: &View, tz: Tz) -> (String, String) {
    let said = |t: &str, b: &str| (t.to_string(), b.to_string());
    let r = v.row;
    if v.status == "cancelled" {
        return said("This request was cancelled", "");
    }
    if v.status == "rejected" {
        let title = if v.kind == "warranty" { "The shop did not accept this claim" } else { "The shop did not accept this exchange" };
        return (title.into(), v.declined.filter(|d| !d.is_empty()).map(|d| format!("Reason: {d}")).unwrap_or_default());
    }
    if v.offer.is_some() {
        return said("The shop needs your answer", "Nothing is picked up until you choose below.");
    }
    if v.status == "requested" {
        return said("The shop is looking at your request", "We will email you when it is decided.");
    }
    if v.fee_due {
        return (format!("Waiting for your payment of {}", money(v.fee)), "The shop tells you how to pay.".into());
    }
    if let Some((_, sent)) = v.new_order {
        return if sent.is_some() { said("Your new item is on its way", "You can track it on its own order page.") } else { said("You are getting a new one", "It is free and will be sent soon.") };
    }
    if matches!(v.resolution, Some("refund" | "store_credit")) {
        let amount = money(r.get("refundAmountPaise").and_then(Json::as_i64).unwrap_or(0));
        let title = if v.resolution == Some("refund") { format!("Refund of {amount} sent to the way you paid") } else { format!("Store credit of {amount} added for you") };
        return (title, String::new());
    }
    if instant(r.get("sentBackAt")).is_some() {
        return if v.resolution == Some("repair") { said("Your repaired item is on its way back to you", "") } else { said("Your item is on its way back to you", "") };
    }
    if v.resolution == Some("repair") {
        return said("Your item is being repaired", "We send it back to you when it is ready.");
    }
    if v.status == "resolved" {
        return said("This request is finished", "");
    }
    if v.status == "received" {
        return match text(r, "testResult") {
            Some("fault") => said("We found the fault", "The shop is choosing how to put it right."),
            Some(_) => said("We tested your item", "We will email you with the next step."),
            None => said("The shop has your item", "We will email you with the next step."),
        };
    }
    if v.status == "in_transit" {
        let wanted = if v.kind == "exchange" { v.item.and_then(|i| text(i, "wanted")) } else { None };
        let body = match (wanted, v.held_until) {
            (Some(w), Some(h)) => format!("When it reaches us, we send {w}. It is kept for you until {}.", account_date(h, tz)),
            _ => String::new(),
        };
        return ("Your item is on its way back".into(), body);
    }
    if s(r, "pickupMethod") == Some("customer") {
        said("Please send the item to the shop", "The address is in the email we sent you.")
    } else {
        said("Please get the item ready", "Keep it packed with everything that came with it.")
    }
}

fn step_label(v: &View, key: &str) -> &'static str {
    if key == "tested" {
        match text(v.row, "testResult") {
            Some("fault") => return "Tested: fault found",
            Some("no_fault") => return "Tested: no fault found",
            Some("not_covered") => return "Tested: damage not covered",
            Some(_) => return "",
            None => {}
        }
    }
    match key {
        "requested" if v.kind == "warranty" => "You sent a claim",
        "requested" => "You asked for an exchange",
        "offer" => "You say yes to the offer",
        "approved" => "The shop approved it",
        "rejected" => "Not accepted",
        "in_transit" => "On its way to the shop",
        "received" => "The shop received it",
        "tested" => "Tested",
        "sent" => "Your new item is on its way",
        "sent_back" => "Your item is on its way back to you",
        "resolved" => "Finished",
        _ => "Cancelled",
    }
}

/// `returnReasonLabel`: the merchant's own words, the claim problem's, the built-in label, or the
/// raw value.
fn reason_label(reason: &str) -> &str {
    if let Some(own) = reason.strip_prefix("custom:") {
        return own;
    }
    if let Some(p) = reason.strip_prefix("problem:") {
        return match p {
            "not_on" => "It does not turn on",
            "clicks" => "It clicks twice or misses clicks",
            "wireless" => "The wireless keeps dropping",
            "other" => "Something else",
            _ => reason,
        };
    }
    match reason {
        "damaged" => "It arrived damaged or broken",
        "wrong_item" => "I got the wrong item",
        "not_as_described" => "It does not match the photos or description",
        "quality" => "The quality is not good",
        "size" => "Wrong size",
        "changed_mind" => "I changed my mind",
        "other" => "Something else",
        _ => reason,
    }
}

/// `encodeURIComponent`.
fn uri_component(v: &str) -> String {
    let mut out = String::new();
    for b in v.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

// ---- Drawing ----

/// `OfferAnswer`: what the shop offers instead, and the yes or no.
fn offer_html(v: &View, tz: Tz) -> String {
    let Some((choice, variant, expected)) = v.offer else { return String::new() };
    let said = match choice {
        "variant" => format!("The shop can send you {} instead. It is kept for you.", variant.unwrap_or("")),
        "wait" => match expected {
            Some(d) => format!("More is expected around {}. Do you want to wait?", account_date(d, tz)),
            None => "More is on the way. Do you want to wait?".into(),
        },
        "store_credit" => "The shop can give you store credit instead.".into(),
        "refund" => "The shop can give you your money back instead.".into(),
        _ => String::new(),
    };
    format!(
        "<section class=\"{}\" aria-labelledby=\"request-offer\">{}<p class=\"text-[0.9375rem]\">{}</p><div class=\"grid gap-3 sm:grid-cols-2\"><button type=\"button\" class=\"{CK_BUTTON_PRIMARY}\">Yes, that is fine</button><button type=\"button\" class=\"{CK_BUTTON_SECONDARY} h-13!\">No, thank you</button></div></section>",
        account_card(),
        card_title("request-offer", "The one you wanted sold out"),
        esc(&said)
    )
}

/// `RequestSteps`.
fn steps_html(v: &View, tz: Tz) -> String {
    let r = v.row;
    let count = v.steps.len();
    let rows: String = v
        .steps
        .iter()
        .enumerate()
        .map(|(i, st)| {
            let tracking = match st.key {
                "in_transit" => text(r, "pickupWaybill").unwrap_or("").to_string(),
                "sent_back" => [text(r, "sentBackCourier"), text(r, "sentBackWaybill")].into_iter().flatten().collect::<Vec<_>>().join(" "),
                _ => String::new(),
            };
            let line = if st.done {
                let day = st.at.map(|d| account_date(d, tz)).unwrap_or_default();
                [day.as_str(), tracking.as_str()].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ")
            } else if st.key == "sent" {
                "You will get a tracking number".to_string()
            } else {
                String::new()
            };
            let bad = st.key == "rejected" || st.key == "cancelled";
            let dot = if st.done { if bad { "bg-ck-danger" } else { "bg-ck-success" } } else { "bg-ck-line-strong" };
            format!(
                "<li class=\"relative flex gap-3 pb-4 last:pb-0\">{}<span aria-hidden=\"true\" class=\"mt-1.5! size-2.5 shrink-0 rounded-full {dot}\"></span><span class=\"flex min-w-0 flex-col gap-0.5\"><span class=\"text-[0.9375rem] {}\">{}</span>{}</span></li>",
                if i + 1 < count { "<span aria-hidden=\"true\" class=\"absolute top-5 bottom-0 left-[0.28125rem] w-px bg-ck-line\"></span>" } else { "" },
                if st.done { "text-ck-ink" } else { "text-ck-muted" },
                step_label(v, st.key),
                if line.is_empty() { String::new() } else { format!("<span class=\"text-[0.8125rem] break-words text-ck-muted\">{}</span>", esc(&line)) }
            )
        })
        .collect();
    format!("<section class=\"{}\" aria-labelledby=\"request-steps\">{}<ol class=\"flex flex-col\">{rows}</ol></section>", account_card(), card_title("request-steps", "Steps"))
}

/// `RequestItemCard`: "Your swap" (what goes back, what comes) or "Your claim".
fn item_html(v: &View, image: Option<&str>, tz: Tz) -> String {
    let swap = v.kind == "exchange";
    let item = v.item;
    let title = item.and_then(|i| s(i, "title")).unwrap_or("");
    let from = item.and_then(|i| s(i, "from"));
    let mut rows: Vec<(&str, Option<&str>, String)> = vec![(if swap { "Sending back" } else { "" }, from, String::new())];
    if swap {
        if let Some(w) = item.and_then(|i| text(i, "wanted")) {
            rows.push(("Getting", Some(w), money(0)));
        }
    }
    let mut out = format!("<section class=\"{}\" aria-labelledby=\"request-item\">{}", account_card(), card_title("request-item", if swap { "Your swap" } else { "Your claim" }));
    for (label, variant, price) in &rows {
        out.push_str("<div class=\"flex flex-col gap-2\">");
        if !label.is_empty() {
            out.push_str(&format!("<p class=\"text-[0.8125rem] text-ck-muted\">{label}</p>"));
        }
        out.push_str(&format!("<div class=\"flex items-center gap-3\">{}<div class=\"flex min-w-0 flex-1 flex-col gap-0.5\"><span class=\"text-[0.9375rem]\">{}</span>", picture_html(image), esc(title)));
        if let Some(vt) = variant.filter(|x| !x.is_empty() && *x != "Default") {
            out.push_str(&format!("<span class=\"text-[0.8125rem] text-ck-muted\">{}</span>", esc(vt)));
        }
        out.push_str("</div>");
        if !price.is_empty() {
            out.push_str(&format!("<span class=\"text-[0.9375rem] tabular-nums\">{}</span>", esc(price)));
        }
        out.push_str("</div></div>");
    }
    let r = v.row;
    let outcome = match v.resolution {
        None | Some("none" | "reship") => None,
        Some("repair") if v.fee > 0 => Some("Repair"),
        Some("exchange") => Some("Same item, free"),
        Some("repair") => Some("Free repair"),
        Some("send_back") => Some("Your item back"),
        Some("store_credit") => Some("Store credit"),
        Some("refund") => Some("Money back"),
        Some(_) => None,
    };
    let facts: Vec<(&str, String)> = [
        ("Serial number", text(r, "serialNumber").map(str::to_string)),
        ("Problem", if swap { None } else { text(r, "reason").map(|x| reason_label(x).to_string()) }),
        ("You get", if swap { None } else { outcome.map(str::to_string) }),
        ("Warranty until", v.warranty_until.map(|d| account_date(d, tz))),
        ("To pay", if v.fee > 0 { Some(money(v.fee)) } else { None }),
    ]
    .into_iter()
    .filter_map(|(l, x)| x.filter(|x| !x.is_empty()).map(|x| (l, x)))
    .collect();
    if !facts.is_empty() {
        out.push_str("<dl class=\"flex flex-col gap-2.5 text-[0.9375rem]\">");
        for (l, x) in facts {
            out.push_str(&format!("<div class=\"flex justify-between gap-3\"><dt class=\"text-ck-muted\">{l}</dt><dd class=\"min-w-0 text-right break-words\">{}</dd></div>", esc(&x)));
        }
        out.push_str("</dl>");
    }
    out.push_str("</section>");
    out
}

/// `timeOfDay`: "10:12 am" in the store's zone.
fn time_of_day(at: DateTime<Utc>, tz: Tz) -> String {
    let d = at.with_timezone(&tz);
    let (pm, h) = d.hour12();
    format!("{}:{:02} {}", h, d.minute(), if pm { "pm" } else { "am" })
}

fn day_of(at: DateTime<Utc>, tz: Tz) -> NaiveDate {
    at.with_timezone(&tz).date_naive()
}

/// One entry of the chat: a message or a status line.
enum Entry<'a> {
    Message { mine: bool, body: &'a str, at: DateTime<Utc>, unread: bool },
    Status { label: &'static str, at: DateTime<Utc> },
}

impl Entry<'_> {
    fn at(&self) -> DateTime<Utc> {
        match self {
            Entry::Message { at, .. } | Entry::Status { at, .. } => *at,
        }
    }
}

/// `claimStatusLines`: the claim's status changes so far, oldest first.
fn status_lines(r: &Json) -> Vec<(&'static str, DateTime<Utc>)> {
    let t = |k: &str| instant(r.get(k));
    let status = s(r, "status").unwrap_or("");
    let settled = match s(r, "resolution").unwrap_or("none") {
        "repair" => "Your item was repaired",
        "exchange" | "reship" => "Your replacement is on its way",
        "refund" | "store_credit" => "Money sent back",
        _ => "Claim settled",
    };
    let mut lines: Vec<(&'static str, DateTime<Utc>)> = [
        ("Claim approved", t("approvedAt")),
        ("Claim not accepted", if status == "rejected" { t("rejectedAt") } else { None }),
        ("We received your item", t("receivedAt")),
        ("Your item was sent back to you", t("sentBackAt")),
        (if status == "cancelled" { "Claim cancelled" } else { settled }, if status == "resolved" || status == "cancelled" { t("resolvedAt") } else { None }),
    ]
    .into_iter()
    .filter_map(|(l, at)| at.map(|a| (l, a)))
    .collect();
    lines.sort_by_key(|(_, at)| at.timestamp_millis());
    lines
}

/// The chat's entries, oldest first (`claimThread`), and how many of the shop's are unread.
fn thread(input: &Json) -> (Vec<Entry<'_>>, usize) {
    let mut entries: Vec<Entry> = input["messages"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|m| {
            let at = instant(m.get("at"))?;
            let mine = s(m, "author") != Some("shop");
            Some(Entry::Message { mine, body: s(m, "body").unwrap_or(""), at, unread: !mine && m.get("readByCustomerAt").is_none_or(Json::is_null) })
        })
        .collect();
    let unread = entries.iter().filter(|e| matches!(e, Entry::Message { unread: true, .. })).count();
    entries.extend(status_lines(&input["request"]).into_iter().map(|(label, at)| Entry::Status { label, at }));
    entries.sort_by_key(|e| e.at().timestamp_millis());
    (entries, unread)
}

/// `ClaimMessages`: the claim's chat and the reply box.
fn messages_html(input: &Json, tz: Tz, now: DateTime<Utc>) -> String {
    let store = s(&input["store"], "name").unwrap_or("");
    let shop = if store.is_empty() { "The shop" } else { store };
    let initial: String = shop.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').chars().next().map_or("?".into(), |c| c.to_uppercase().collect());
    let (entries, _) = thread(input);
    let mut out = format!(
        "<section class=\"{}\" aria-labelledby=\"claim-messages\"><div class=\"flex flex-col gap-1\">{}<p class=\"text-[0.9375rem] text-ck-muted\">Ask us anything about this claim, or answer our questions here.</p></div><div aria-hidden=\"true\" class=\"h-px bg-ck-line\"></div>",
        account_card(),
        card_title("claim-messages", "Messages")
    );
    if entries.is_empty() {
        out.push_str(&format!(
            "<div class=\"flex flex-col items-center gap-2 py-6 text-center\"><span class=\"flex size-10 items-center justify-center rounded-full bg-ck-soft text-ck-muted\">{}</span><p class=\"text-[0.9375rem] text-ck-muted\">No messages yet. Write to us here.</p></div>",
            icon("chat", "size-5")
        ));
    } else {
        out.push_str(&thread_html(&entries, shop, &initial, tz, now));
    }
    out.push_str("<div aria-hidden=\"true\" class=\"h-px bg-ck-line\"></div>");
    out.push_str(&reply_html());
    out.push_str("</section>");
    out
}

/// `ClaimThreadScroll` around the days (`groupByDay`) and their entries.
fn thread_html(entries: &[Entry], shop: &str, initial: &str, tz: Tz, now: DateTime<Utc>) -> String {
    let today = day_of(now, tz);
    let yesterday = day_of(now - Duration::hours(24), tz);
    let mut out = String::from("<section aria-label=\"Messages on this claim\" tabindex=\"0\" class=\"-mx-1 max-h-[32rem] overflow-y-auto overscroll-contain rounded-ck px-1 py-1 outline-none focus-visible:[box-shadow:0_0_0_2px_var(--ck-ring)]\"><ol class=\"flex flex-col gap-3.5\">");
    let mut last: Option<NaiveDate> = None;
    for e in entries {
        let at = e.at();
        let day = day_of(at, tz);
        if last != Some(day) {
            last = Some(day);
            let label = if day == today {
                "Today".to_string()
            } else if day == yesterday {
                "Yesterday".to_string()
            } else if day.year() == today.year() {
                format!("{} {}", day.day(), MONTHS[day.month0() as usize])
            } else {
                format!("{} {} {}", day.day(), MONTHS[day.month0() as usize], day.year())
            };
            out.push_str(&format!("<li class=\"flex justify-center\"><p class=\"rounded-full bg-ck-soft px-3 py-1 text-[0.75rem] font-medium text-ck-muted\">{label}</p></li>"));
        }
        let iso = at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        match e {
            Entry::Status { label, .. } => out.push_str(&format!(
                "<li class=\"flex items-center gap-3\"><span aria-hidden=\"true\" class=\"h-px min-w-4 flex-1 bg-ck-line\"></span><p class=\"flex max-w-[85%] items-center gap-1.5 text-center text-[0.8125rem] font-medium text-ck-muted\"><span aria-hidden=\"true\" class=\"size-1.5 shrink-0 rounded-full bg-ck-success\"></span><span>{label}<!-- --> · <time dateTime=\"{iso}\">{}</time></span></p><span aria-hidden=\"true\" class=\"h-px min-w-4 flex-1 bg-ck-line\"></span></li>",
                time_of_day(at, tz)
            )),
            Entry::Message { mine, body, unread, .. } => out.push_str(&bubble_html(*mine, body, if *mine { "You" } else { shop }, initial, &iso, &time_of_day(at, tz), *unread)),
        }
    }
    out.push_str("</ol></section>");
    out
}

/// `ClaimMessageBubble`.
fn bubble_html(mine: bool, body: &str, sender: &str, initial: &str, iso: &str, time: &str, unread: bool) -> String {
    let bubble = if mine { "rounded-[1rem] rounded-br-[0.25rem] bg-ck-button text-ck-button-ink" } else { "rounded-[1rem] rounded-bl-[0.25rem] border border-ck-line bg-ck-soft text-ck-ink" };
    let mark = if mine { String::new() } else { format!("<span aria-hidden=\"true\" class=\"mb-5 flex size-7 shrink-0 items-center justify-center rounded-full bg-ck-button text-[0.75rem] font-bold text-ck-button-ink\">{}</span>", esc(initial)) };
    format!(
        "<li class=\"flex items-end gap-2 {}\">{mark}<div class=\"flex min-w-0 max-w-[85%] flex-col gap-1 sm:max-w-[26rem] {}\"><p class=\"px-3.5 py-2.5 text-[0.9375rem] font-normal leading-[1.45] wrap-anywhere whitespace-pre-wrap {bubble}\"><span class=\"sr-only\">{} wrote:<!-- --> </span>{}</p><p class=\"text-[0.75rem] text-ck-muted\"><span aria-hidden=\"true\">{}<!-- --> · </span><time dateTime=\"{iso}\">{time}</time>{}</p></div></li>",
        if mine { "justify-end" } else { "justify-start" },
        if mine { "items-end" } else { "items-start" },
        esc(sender),
        esc(body),
        esc(sender),
        if unread { "<span class=\"font-semibold text-ck-accent-lift\"> · <!-- -->New</span>" } else { "" }
    )
}

/// The paper plane (`ClaimSendIcon`).
const SEND_ICON: &str = "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\" class=\"inline-block! h-auto shrink-0 size-5\"><path d=\"M14.5 21.7a.5.5 0 0 0 .94-.03l6.5-19a.5.5 0 0 0-.63-.63l-19 6.5a.5.5 0 0 0-.03.94l7.93 3.18a2 2 0 0 1 1.11 1.11z\"></path><path d=\"M21.85 2.15 10.9 13.1\"></path></svg>";
const SEND_BUTTON: &str = "flex size-12 shrink-0 items-center justify-center rounded-full! bg-ck-button! text-ck-button-ink! outline-none touch-manipulation transition-[filter,scale,opacity] duration-(--duration-press) ease-out hover:brightness-[1.08] active:scale-(--motion-press-scale) focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:brightness-100 disabled:active:scale-100 motion-reduce:transition-none";

/// `ClaimReplyBox` as first drawn (empty, Send off).
fn reply_html() -> String {
    format!(
        "<form class=\"flex flex-col gap-2\" noValidate=\"\"><div class=\"flex items-end gap-2.5\"><label for=\"claim-reply\" class=\"sr-only\">Your message</label><textarea id=\"claim-reply\" class=\"{} field-sizing-content max-h-40 min-h-12 min-w-0 flex-1 resize-none rounded-[1.5rem]! px-4.5! py-3 leading-[1.45]\" rows=\"1\" maxLength=\"{CLAIM_MESSAGE_MAX}\" placeholder=\"Write your message\" aria-describedby=\"claim-reply-left claim-reply-hint\"></textarea><button type=\"submit\" aria-label=\"Send message\" class=\"{SEND_BUTTON}\" disabled=\"\">{SEND_ICON}</button></div><p id=\"claim-reply-hint\" class=\"sr-only\">Enter sends, Shift and Enter starts a new line.</p><div class=\"flex flex-wrap justify-between gap-x-4 gap-y-1 px-2 text-[0.8125rem] text-ck-muted\"><p>We&#x27;ll email you when we reply.</p><p id=\"claim-reply-left\" aria-live=\"polite\">{CLAIM_MESSAGE_MAX} characters left</p></div></form>",
        CK_INPUT.trim_end_matches(" h-13")
    )
}

fn tz_of(input: &Json) -> Result<Tz, &'static str> {
    s(input, "timeZone").unwrap_or("Asia/Kolkata").parse().map_err(|_| "account-request:time-zone")
}

/// The item's picture (`order.lines`' line of the request's item).
fn image_of<'a>(input: &'a Json, v: &View) -> Option<&'a str> {
    let id = v.item.and_then(|i| s(i, "orderLineId"))?;
    input["order"]["lines"].as_array()?.iter().find(|l| s(l, "id") == Some(id)).and_then(|l| text(l, "imageUrl"))
}

/// `?sent=` as the page reads it: a value that is not empty, or the key given twice (an array).
fn sent(input: &Json) -> bool {
    match input["query"].get("sent") {
        Some(Json::String(v)) => !v.is_empty(),
        Some(Json::Array(_)) => true,
        _ => false,
    }
}

/// The page inside the layout's `<main>`.
pub fn main_html(input: &Json, style: &str) -> Result<String, &'static str> {
    let tz = tz_of(input)?;
    let now = instant(input.get("now")).unwrap_or_else(Utc::now);
    let v = view(input)?;
    let order_number = input["order"].get("number").and_then(Json::as_i64).unwrap_or(0);
    let email = s(&input["store"], "contactEmail").unwrap_or("");
    let declined = v.status == "rejected";
    let line = format!("{} · Order #{order_number}", v.label);
    let (title, body) = now_words(&v, tz);
    let button = format!("{CK_BUTTON_SECONDARY} h-13! w-full");

    let mut page = String::from("<div class=\"flex max-w-[40rem] flex-col gap-4 sm:gap-6\">");
    page.push_str(&head_html(order_number, if v.kind == "warranty" { "Your warranty claim" } else { "Your exchange" }, &line));
    if sent(input) && v.status == "requested" {
        page.push_str("<p class=\"text-[0.9375rem] text-ck-success\" role=\"status\">We got your request. We will email you once the shop has looked at it.</p>");
    }
    page.push_str(&format!(
        "<div class=\"flex flex-col gap-0.5 rounded-ck border px-4 py-3 {}\"><p class=\"text-[0.9375rem] font-medium {}\">{}</p>{}</div>",
        if declined { "border-ck-danger bg-ck-danger-soft" } else { "border-ck-line-strong bg-ck-soft" },
        if declined { "text-ck-danger" } else { "text-ck-ink" },
        esc(&title),
        if body.is_empty() { String::new() } else { format!("<p class=\"text-[0.875rem] break-words text-ck-muted\">{}</p>", esc(&body)) }
    ));
    page.push_str(&offer_html(&v, tz));
    page.push_str(&steps_html(&v, tz));
    page.push_str(&item_html(&v, image_of(input, &v), tz));
    if v.kind == "warranty" {
        page.push_str(&messages_html(input, tz, now));
    }
    if declined && !email.is_empty() {
        page.push_str("<p class=\"text-[0.9375rem] text-ck-muted\">Think this is wrong? Write to the shop and add your claim number.</p>");
    }
    if let Some((n, _)) = v.new_order {
        page.push_str(&format!("<a class=\"{button}\" href=\"/account/orders/{n}\">Track your new item</a>"));
    }
    if !email.is_empty() {
        page.push_str(&format!("<a href=\"{}\" class=\"{button}\">Contact the shop</a>", esc(&format!("mailto:{email}?subject={}", uri_component(&line)))));
    }
    page.push_str("</div>");

    let me = &input["me"];
    let who = s(me, "email").or(s(me, "phone")).unwrap_or("");
    let nav = nav_for(who, s(me, "name"), input["loyalty"]["account"] == true, &format!("/account/orders/{order_number}/requests/{}", v.number));
    Ok(super::frame_html(style, &nav, &page))
}

/// The picture React hoists into the head.
pub fn preloads(input: &Json) -> Vec<String> {
    view(input).ok().and_then(|v| image_of(input, &v).map(str::to_string)).into_iter().collect()
}

/// `OfferAnswer` and `ClaimReplyBox` without React (`request.js`).
pub fn script(input: &Json) -> String {
    let r = &input["request"];
    let data = json!({
        "requestId": r["id"],
        "orderNumber": input["order"]["number"],
        "requestNumber": r["number"],
        "offerAction": OFFER_ACTION,
        "messageAction": MESSAGE_ACTION,
        "max": CLAIM_MESSAGE_MAX,
        "err": super::forms::ACCOUNT_ERROR,
        "alert": icon("alert", "mt-0.5! size-4"),
        "spinner": icon("spinner", "size-5 animate-spin motion-reduce:animate-none"),
        "send": SEND_ICON,
    });
    include_str!("request.js").replacen("__DATA__", &js(&data), 1)
}

// ---- Data ----

fn iso(d: DateTime<Utc>) -> String {
    d.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// The page's input for the signed-in shopper, or why Next draws it.
pub async fn load(tx: &Tx<'_>, shopper: Option<&CustomerData>, number: i64, request: i64, query: &str, store: &super::StoreBits<'_>, theme: &Json) -> Result<Result<(Json, String), &'static str>, AnyErr> {
    let Some(me) = shopper else { return Ok(Err("account-request:signed-out")) };
    // `getCustomerOrder`: this number, this customer, not a draft.
    let rows = tx.query("select id from \"order\" where store_id = $1 and number = $2 and customer_id = $3 and status <> 'draft'", &[&tx.store, &(number as i32), &me.id]).await?;
    let Some(o) = rows.first() else { return Ok(Err("account-request:not-found")) };
    let order: Uuid = o.get(0);
    // `shopperRequests(...).find((r) => r.number === request)`: newest first.
    let rows = tx
        .query(
            "select id, number::int8, kind::text, status::text, resolution::text, requested_at, approved_at, rejected_at, pickup_arranged_at, received_at, tested_at, resolved_at, sent_back_at, \
             offer, decision_note, reason, serial_number, test_result::text, held_stock, held_until, fee_paise::int8, fee_paid_at, refund_amount_paise::int8, pickup_method::text, pickup_waybill, \
             sent_back_courier, sent_back_waybill, exchange_order_id from return_request \
             where store_id = $1 and order_id = $2 and kind in ('exchange', 'warranty') and number::int8 = $3 order by requested_at desc limit 1",
            &[&tx.store, &order, &request],
        )
        .await?;
    let Some(r) = rows.first() else { return Ok(Err("account-request:not-found")) };
    let id: Uuid = r.get(0);
    let kind: String = r.get(2);
    let ts = |i: usize| r.get::<_, Option<DateTime<Utc>>>(i).map(iso);
    let offer: Option<Json> = r.get(13);
    let row = json!({
        "id": id.to_string(), "number": r.get::<_, i64>(1), "kind": kind, "status": r.get::<_, String>(3), "resolution": r.get::<_, Option<String>>(4),
        "requestedAt": ts(5), "approvedAt": ts(6), "rejectedAt": ts(7), "pickupArrangedAt": ts(8), "receivedAt": ts(9), "testedAt": ts(10), "resolvedAt": ts(11), "sentBackAt": ts(12),
        "offer": offer, "decisionNote": r.get::<_, Option<String>>(14), "reason": r.get::<_, Option<String>>(15), "serialNumber": r.get::<_, Option<String>>(16),
        "testResult": r.get::<_, Option<String>>(17), "heldStock": r.get::<_, Option<Json>>(18), "heldUntil": ts(19), "feePaise": r.get::<_, Option<i64>>(20), "feePaidAt": ts(21),
        "refundAmountPaise": r.get::<_, Option<i64>>(22), "pickupMethod": r.get::<_, Option<String>>(23), "pickupWaybill": r.get::<_, Option<String>>(24),
        "sentBackCourier": r.get::<_, Option<String>>(25), "sentBackWaybill": r.get::<_, Option<String>>(26),
    });
    // `swapLines(...)[0]`: the first line, with the wanted size's title.
    let lines = tx
        .query(
            "select l.order_line_id, ol.title, ol.variant_title, (select v.title from variant v where v.id = l.exchange_variant_id), l.quantity::int8 \
             from return_request_line l join order_line ol on ol.id = l.order_line_id where l.return_request_id = $1 order by l.id asc limit 1",
            &[&id],
        )
        .await?;
    let line = lines.first().map(|l| {
        json!({ "orderLineId": l.get::<_, Uuid>(0).to_string(), "title": l.get::<_, Option<String>>(1), "from": l.get::<_, Option<String>>(2), "wanted": l.get::<_, Option<String>>(3), "quantity": l.get::<_, i64>(4) })
    });
    let line_id: Option<Uuid> = lines.first().map(|l| l.get(0));
    // `liveNewOrder`: the new item's order, unless it was cancelled.
    let new_order = match r.get::<_, Option<Uuid>>(27) {
        Some(x) => tx
            .query("select number::int8, status::text, fulfilled_at from \"order\" where id = $1", &[&x])
            .await?
            .first()
            .filter(|o| o.get::<_, String>(1) != "cancelled")
            .map(|o| json!({ "number": o.get::<_, i64>(0), "sentAt": o.get::<_, Option<DateTime<Utc>>>(2).map(iso) })),
        None => None,
    };
    // The offered size's title (`offer.variantId`).
    let offered = match offer.as_ref().and_then(|o| o.get("variantId")) {
        Some(Json::String(v)) if !v.is_empty() => {
            let Ok(vid) = Uuid::parse_str(v) else { return Ok(Err("account-request:offer")) };
            tx.query("select title from variant where id = $1", &[&vid]).await?.first().map(|t| t.get::<_, Option<String>>(0))
        }
        Some(Json::String(_)) | Some(Json::Null) | None => None,
        Some(_) => return Ok(Err("account-request:offer")),
    };
    // `warrantyState`: the claimed line's cover end.
    let cover_ends = if kind == "warranty" {
        let raw: Option<Json> = tx.query("select returns from store where id = $1", &[&tx.store]).await?.first().and_then(|x| x.get(0));
        let Ok(policy) = warranty::parse_policy(raw.as_ref()) else { return Ok(Err("account-request:returns-policy")) };
        let Some(facts) = warranty::facts(tx, order).await? else { return Ok(Err("account-request:not-found")) };
        match warranty::cover(tx, &policy, &facts, Utc::now()).await? {
            Ok(c) => c.lines.iter().find(|l| Some(l.id) == line_id).and_then(|l| l.ends_at).map(iso),
            Err(u) => return Ok(Err(if u.0.ends_with("time-zone") { "account-request:time-zone" } else { "account-request:date" })),
        }
    } else {
        None
    };
    // The item's picture: the variant's, else its product's first (`getCustomerOrder`'s lines).
    let image: Option<String> = match line_id {
        Some(l) => tx
            .query(
                "select coalesce(m.url, (select m2.url from product_media pm join media m2 on m2.id = pm.media_id where pm.product_id = v.product_id order by pm.position asc limit 1)) \
                 from order_line ol join variant v on v.id = ol.variant_id left join media m on m.id = v.media_id where ol.id = $1 and ol.order_id = $2",
                &[&l, &order],
            )
            .await?
            .first()
            .and_then(|x| x.get(0)),
        None => None,
    };
    // `claimThread`: the messages, oldest first; the shop's unread ones are marked read by
    // opening the page, which Next does.
    let messages: Vec<Json> = if kind == "warranty" {
        tx.query("select id, author, body, created_at, read_by_customer_at from claim_message where store_id = $1 and claim_id = $2 order by created_at asc", &[&tx.store, &id])
            .await?
            .iter()
            .map(|m| json!({ "id": m.get::<_, Uuid>(0).to_string(), "author": m.get::<_, String>(1), "body": m.get::<_, String>(2), "at": iso(m.get(3)), "readByCustomerAt": m.get::<_, Option<DateTime<Utc>>>(4).map(iso) }))
            .collect()
    } else {
        vec![]
    };
    if messages.iter().any(|m| m["author"] == "shop" && m["readByCustomerAt"].is_null()) {
        return Ok(Err("account-request:unread"));
    }
    let st = tx.query("select name, contact_email, timezone from store where id = $1", &[&tx.store]).await?;
    let (name, contact, tz_name): (String, Option<String>, String) = st.first().map(|x| (x.get(0), x.get(1), x.get(2))).unwrap_or_default();
    if tz_name.parse::<Tz>().is_err() {
        return Ok(Err("account-request:time-zone"));
    }
    let branding = match frame::look_branding(store.preferences, theme) {
        Ok(b) => b,
        Err(w) => return Ok(Err(if w == "account:branding" { "account-request:branding" } else { "account-request:theme-colour" })),
    };
    let points_nav = if store.installed.iter().any(|a| a == "loyalty") {
        let raw = tx.query("select apps -> 'settings' -> 'loyalty' from store where id = $1", &[&tx.store]).await?;
        let raw: Option<Json> = raw.first().and_then(|r| r.get(0));
        super::loyalty::settings(raw.as_ref()).account
    } else {
        false
    };
    let mut q = serde_json::Map::new();
    for (k, v) in form_urlencoded::parse(query.trim_start_matches('?').as_bytes()) {
        if k == "sent" {
            let twice = q.contains_key("sent");
            q.insert("sent".into(), if twice { Json::Array(vec![]) } else { Json::String(v.into_owned()) });
        }
    }
    let input = json!({
        "now": iso(Utc::now()),
        "me": { "id": me.id.to_string(), "email": me.email, "name": me.name, "phone": me.phone },
        "timeZone": tz_name,
        "loyalty": { "account": points_nav },
        "store": { "name": name, "contactEmail": contact.unwrap_or_default() },
        "query": q,
        "order": { "number": number, "lines": line_id.map(|l| vec![json!({ "id": l.to_string(), "imageUrl": image })]).unwrap_or_default() },
        "request": row,
        "line": line,
        "newOrder": new_order,
        "coverEndsAt": cover_ends,
        "offered": offered.flatten(),
        "messages": messages,
    });
    // Anything the view cannot read the same way hands back before anything is drawn.
    if let Err(why) = view(&input) {
        return Ok(Err(why));
    }
    Ok(Ok((input, frame::branding_style(&branding))))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("testdata/account_request_cases.json");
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
        let rest = rest.find("<script>addEventListener(\"submit\"").map_or(rest, |at| &rest[..at]);
        (rest.replace(REACT_ACTION, &format!("action=\"{}\" method=\"post\"", super::super::SIGN_OUT_ACTION)), preloads)
    }

    #[test]
    fn request_page_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() >= 10);
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let style = frame::branding_style(&frame::branding_of(Some(&c["branding"])).unwrap());
            let (want, want_preloads) = react(c["html"].as_str().unwrap());
            let got = main_html(c, &style).unwrap();
            if got != want {
                let at = got.bytes().zip(want.bytes()).take_while(|(x, y)| x == y).count();
                let from = at.saturating_sub(150);
                panic!("{name} differs at {at}:\n rust: {}\nreact: {}", &got[from..(at + 150).min(got.len())], &want[from..(at + 150).min(want.len())]);
            }
            assert_eq!(preloads(c), want_preloads, "{name}");
        }
    }

    #[test]
    fn unread_and_odd_offers() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        let chat = cases.iter().find(|c| c["name"] == "claim-approved-messages").unwrap();
        assert_eq!(thread(chat).1, 1);
        let mut odd = cases.iter().find(|c| c["name"] == "offer-wait").unwrap().clone();
        odd["request"]["offer"]["expectedOn"] = json!("20/01/2027");
        assert_eq!(view(&odd).err(), Some("account-request:date"));
        odd["request"]["offer"]["expectedOn"] = json!(7);
        assert_eq!(view(&odd).err(), Some("account-request:offer"));
        assert_eq!(uri_component("R-1 · Order #2"), "R-1%20%C2%B7%20Order%20%232");
        assert_eq!(reason_label("problem:zzz"), "problem:zzz");
    }

    #[test]
    fn script_data() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        let c = cases.iter().find(|c| c["name"] == "claim-approved-messages").unwrap();
        let js = script(c);
        assert!(!js.contains("__DATA__") && js.contains(MESSAGE_ACTION) && js.contains(OFFER_ACTION));
        assert!(js.contains(r#""requestNumber":1012"#) && js.contains(r#""orderNumber":2441"#));
        assert!(!js.contains("</script"));
    }
}
