//! The order confirmation page (`/checkout/thank-you/<n>`) on a Blocks theme, settled orders
//! only: React's `ThankYouTemplate` (`components/checkout/thank-you.tsx`) with the props
//! `app/-s/[storeId]/checkout/thank-you/[number]/page.tsx` gives it, byte-equal with its server
//! render on `testdata/thank_you_cases.json` (`tools/page_parity/gen_thank_you.tsx`).
//!
//! - `load` (`load.rs`): the order by its number, for the `wc_customer` shopper who owns it or a
//!   valid order-view token (`?t=`, else the page's `wc_ov` cookie, as `orderPageToken`); the rows
//!   the page reads, as one JSON input (the same shape as a parity case); or why Next draws it.
//! - `hand_back`: the states Rust does not draw (anything with a server-action form, a client
//!   island or an app's card), from the input alone.
//! - `main_html`: the page inside the storefront layout's `<main>`; `preloads`: the logo pictures
//!   React hoists into the head; `script`: the summary fold-out, the sticky summary, and the
//!   Pixels app's and Google tag's Purchase (`PixelTrack`, `GooglePurchase`) for a real sale.
//!
//! Nothing here writes, pays or mints a token: every form on the page (Retry payment, Pay online,
//! I have paid, Choose another way to pay, the post-purchase offer, Cancel / Change address) is a
//! state Rust hands back, so Next's server actions stay the only way in.
//!
//! Written differently from React on purpose: the summary's `useId` is a fixed id
//! (`SUMMARY_ID`); the client parts (`SummaryDisclosure`, `CheckoutSummaryAside`) start as React's
//! server render and a small script does what their effects do.

pub mod invoice;
pub mod load;
#[cfg(test)]
mod tests;

use super::main_product::html::{esc, store_money};
use serde_json::Value as Json;

/// The summary fold-out's region id (React's `useId()`).
pub const SUMMARY_ID: &str = "ty-summary";

// ---- Classes (`lib/checkout-classes.ts`) ----

const CK_HEADING: &str = "font-ck! normal-case! tracking-normal! font-semibold! leading-snug!";
const CK_CARD: &str = "rounded-[calc(var(--ck-radius)*1.2)] bg-ck-bg [box-shadow:var(--ck-section-shadow)]";
const CK_BUTTON_PRIMARY: &str = "inline-flex h-13 w-full items-center justify-center gap-2 whitespace-nowrap rounded-ck-button! bg-ck-button! px-6 text-[0.9375rem]! font-semibold! tracking-normal! text-ck-button-ink! [box-shadow:0_1px_2px_rgb(0_0_0/0.3),inset_0_1px_0_rgb(255_255_255/0.2)] outline-none touch-manipulation transition-[filter,scale,box-shadow] duration-(--duration-press) ease-out hover:brightness-[1.08] active:scale-(--motion-press-scale) focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:brightness-100 disabled:active:scale-100";
const CK_BUTTON_SECONDARY: &str = "inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-ck-button! border! border-ck-line! bg-ck-field! px-4 text-[0.9375rem]! font-medium! text-ck-ink! no-underline outline-none transition-colors duration-150 hover:bg-ck-soft! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none";
const HEADER_ACTION: &str = "inline-flex min-h-11 items-center gap-1.5 rounded-ck text-[0.8125rem] font-medium text-ck-muted! no-underline outline-none transition-colors duration-150 hover:text-ck-ink! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none";
const ENTER: [&str; 3] = [
    "motion-safe:animate-[sf-rise_260ms_var(--ease-out)_140ms_both] motion-reduce:animate-[sf-fade_200ms_var(--ease-out)_140ms_both]",
    "motion-safe:animate-[sf-rise_260ms_var(--ease-out)_190ms_both] motion-reduce:animate-[sf-fade_200ms_var(--ease-out)_190ms_both]",
    "motion-safe:animate-[sf-rise_260ms_var(--ease-out)_240ms_both] motion-reduce:animate-[sf-fade_200ms_var(--ease-out)_240ms_both]",
];

/// `OPEN_ATTEMPT_STATUSES`.
const OPEN_STATUSES: [&str; 3] = ["created", "pending", "authorized"];
/// Not paid, nothing held (`checkout-reopen.ts`, `pay-another-way.ts`).
const UNPAID: [&str; 4] = ["created", "pending", "failed", "cancelled"];

// ---- Input helpers ----

fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

/// A JS-truthy string (`null`, `undefined` and `''` are not).
fn truthy<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    s(v, k).filter(|x| !x.is_empty())
}

fn n(v: &Json, k: &str) -> i64 {
    v.get(k).and_then(Json::as_i64).unwrap_or(0)
}

fn set(v: &Json, k: &str) -> bool {
    v.get(k).is_some_and(|x| !x.is_null())
}

fn arr<'a>(v: &'a Json, k: &str) -> &'a [Json] {
    v.get(k).and_then(Json::as_array).map_or(&[], Vec::as_slice)
}

fn money(paise: i64) -> String {
    store_money(paise, None)
}

/// `formatSignedMoney`.
fn signed_money(paise: i64) -> String {
    format!("{}{}", if paise < 0 { '−' } else { '+' }, money(paise.abs()))
}

fn split_tender(provider: &str) -> bool {
    provider == "gift_card" || provider == "store_credit"
}

/// The page's latest gateway, COD or transfer attempt (`pay`): newest by attempt, then id.
pub fn current_payment(input: &Json) -> Option<&Json> {
    let mut pays: Vec<&Json> = arr(input, "payments").iter().filter(|p| !split_tender(s(p, "provider").unwrap_or("")) && s(p, "purpose") == Some("order")).collect();
    pays.sort_by(|a, b| n(b, "attempt").cmp(&n(a, "attempt")).then_with(|| s(b, "id").unwrap_or("").cmp(s(a, "id").unwrap_or(""))));
    pays.first().copied()
}

/// Every attempt newest first (`[...pays].sort(newest)`).
fn newest_first(input: &Json) -> Vec<&Json> {
    let mut pays: Vec<&Json> = arr(input, "payments").iter().collect();
    pays.sort_by(|a, b| n(b, "attempt").cmp(&n(a, "attempt")).then_with(|| s(b, "id").unwrap_or("").cmp(s(a, "id").unwrap_or(""))));
    pays
}

struct GiftCard {
    last: String,
    amount: i64,
}

fn gift_cards(input: &Json) -> Vec<GiftCard> {
    arr(input, "payments")
        .iter()
        .filter(|p| s(p, "provider") == Some("gift_card"))
        .map(|p| {
            let id = s(p, "providerPaymentId");
            let last = arr(input, "cards").iter().find(|c| id.is_some() && s(c, "id") == id).and_then(|c| s(c, "last")).unwrap_or("").to_string();
            GiftCard { last, amount: n(p, "amountPaise") }
        })
        .collect()
}

/// Store credit held or taken for the order (a hold given back no longer counts).
pub fn store_credit_paise(input: &Json) -> i64 {
    arr(input, "payments")
        .iter()
        .filter(|p| s(p, "provider") == Some("store_credit") && matches!(s(p, "status"), Some("pending" | "captured" | "refunded")))
        .map(|p| n(p, "amountPaise"))
        .sum()
}

// ---- Rules (`lib/thank-you.ts`, `lib/chat-track.ts`, `lib/parcels.ts`) ----

/// `thankYouProgress`: the step reached (0..=3), or the end state that replaces the bar.
pub fn progress(o: &Json, shipment_status: Option<&str>) -> Result<usize, &'static str> {
    let status = s(o, "status").unwrap_or("");
    let fulfil = s(o, "fulfillmentStatus").unwrap_or("");
    if status == "cancelled" {
        return Err("cancelled");
    }
    if s(o, "paymentStatus") == Some("refunded") {
        return Err("refunded");
    }
    if fulfil == "returned" || shipment_status == Some("rto") {
        return Err("returning");
    }
    let ship = shipment_status.unwrap_or("");
    // `reachedStep` over the chat's five steps, out for delivery folded into shipped.
    Ok(if set(o, "deliveredAt") || status == "completed" || fulfil == "delivered" || fulfil == "partially_delivered" || ship == "delivered" {
        3
    } else if ship == "out_for_delivery" || ship == "picked_up" || ship == "in_transit" || fulfil == "shipped" {
        2
    } else if ship == "created" || fulfil == "fulfilled" || fulfil == "partially_fulfilled" {
        1
    } else {
        0
    })
}

/// One parcel as the shopper sees it (`shopperParcels`; cancelled ones left out).
pub struct Parcel {
    pub(crate) from: String,
    pub(crate) items: Vec<(i64, String)>,
    pub(crate) date_range: Option<String>,
    pub(crate) on_hold: bool,
    estimate: Option<(String, String)>,
}

/// `itemTitle`.
fn item_title(title: &str, variant: Option<&str>) -> String {
    match variant {
        Some(v) if !v.is_empty() && v != "Default" && v != "Default Title" => format!("{title} / {v}"),
        _ => title.to_string(),
    }
}

/// `formatDeliveryRange` (en-IN), or None for a date JS would not read the same way.
fn range(earliest: &str, latest: &str) -> Option<String> {
    crate::actions::checkout::quote::format_range(earliest, latest)
}

pub fn parcels(input: &Json) -> Result<Vec<Parcel>, &'static str> {
    let mut out = vec![];
    for p in arr(input, "parcels").iter().filter(|p| s(p, "status") != Some("cancelled")) {
        let from = [s(p, "city"), s(p, "stateName")].into_iter().flatten().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(", ");
        let from = if from.is_empty() { s(p, "locationName").unwrap_or("").to_string() } else { from };
        let items = arr(p, "lines").iter().map(|l| (n(l, "quantity"), item_title(s(l, "title").unwrap_or(""), s(l, "variantTitle")))).collect();
        let estimate = match p.get("deliveryEstimate") {
            Some(e) if !e.is_null() => match (s(e, "earliest"), s(e, "latest")) {
                (Some(a), Some(b)) => Some((a.to_string(), b.to_string())),
                _ => return Err("thank-you:estimate"),
            },
            _ => None,
        };
        let date_range = match &estimate {
            Some((a, b)) => Some(range(a, b).ok_or("thank-you:estimate")?),
            None => None,
        };
        out.push(Parcel { from, items, date_range, on_hold: s(p, "status") == Some("on_hold"), estimate });
    }
    Ok(out)
}

/// `deliveryWindow`: earliest first day to latest last day over the parcels not on hold.
fn delivery_window(parcels: &[Parcel]) -> Option<String> {
    let known: Vec<&(String, String)> = parcels.iter().filter(|p| !p.on_hold).filter_map(|p| p.estimate.as_ref()).collect();
    let earliest = known.iter().map(|e| e.0.as_str()).min()?;
    let latest = known.iter().map(|e| e.1.as_str()).max()?;
    range(earliest, latest)
}

/// `whatsAppHelp`.
fn whatsapp(phone: Option<&str>) -> Option<String> {
    let digits: String = phone.unwrap_or("").chars().filter(char::is_ascii_digit).collect();
    if digits.len() < 10 {
        return None;
    }
    Some(if digits.len() == 10 { format!("https://wa.me/91{digits}") } else { format!("https://wa.me/{digits}") })
}

/// India's states and union territories: `INDIAN_STATES` (`data/indian-states.ts`, the address
/// line) and `INDIAN_STATE_NAMES` (`tax/states.ts`, a parcel's warehouse) hold the same 36.
const STATES: [(&str, &str); 36] = [
    ("AN", "Andaman and Nicobar Islands"),
    ("AP", "Andhra Pradesh"),
    ("AR", "Arunachal Pradesh"),
    ("AS", "Assam"),
    ("BR", "Bihar"),
    ("CG", "Chhattisgarh"),
    ("CH", "Chandigarh"),
    ("DN", "Dadra and Nagar Haveli and Daman and Diu"),
    ("DL", "Delhi"),
    ("GA", "Goa"),
    ("GJ", "Gujarat"),
    ("HR", "Haryana"),
    ("HP", "Himachal Pradesh"),
    ("JK", "Jammu and Kashmir"),
    ("JH", "Jharkhand"),
    ("KA", "Karnataka"),
    ("KL", "Kerala"),
    ("LA", "Ladakh"),
    ("LD", "Lakshadweep"),
    ("MP", "Madhya Pradesh"),
    ("MH", "Maharashtra"),
    ("MN", "Manipur"),
    ("ML", "Meghalaya"),
    ("MZ", "Mizoram"),
    ("NL", "Nagaland"),
    ("OD", "Odisha"),
    ("PY", "Puducherry"),
    ("PB", "Punjab"),
    ("RJ", "Rajasthan"),
    ("SK", "Sikkim"),
    ("TN", "Tamil Nadu"),
    ("TS", "Telangana"),
    ("TR", "Tripura"),
    ("UP", "Uttar Pradesh"),
    ("UK", "Uttarakhand"),
    ("WB", "West Bengal"),
];

/// The name of a state code, or None.
pub fn state_name_of(code: &str) -> Option<&'static str> {
    STATES.iter().find(|(c, _)| *c == code).map(|(_, name)| *name)
}

/// `stateName` (`OrderDetails`): the name, else the code itself.
fn state_name(code: &str) -> &str {
    state_name_of(code).unwrap_or(code)
}

/// `thankYouContent.methods[...] ?? methods.online`.
fn method_label(m: &str) -> &'static str {
    match m {
        "cod" => "Cash on delivery",
        "decentro" => "UPI",
        "snapmint" => "EMI (Snapmint)",
        "velocity" => "Pay later (Velocity)",
        "manual" => "UPI or bank transfer",
        "gift_card" => "Gift card",
        "store_credit" => "Store credit",
        _ => "Online payment",
    }
}

// ---- Which states Rust draws ----

/// Why Next draws this order's page instead, from the page's own rules; None when Rust draws it.
/// Each reason is a state whose markup holds a server-action form, a client island or a link
/// only Next mints (a fresh view token): never drawn here.
pub fn hand_back(input: &Json) -> Option<&'static str> {
    let o = &input["order"];
    let status = s(o, "status").unwrap_or("");
    if status != "open" && status != "completed" && status != "cancelled" {
        // A checkout kept as a draft (#D57), expired or taken over by staff.
        return Some("thank-you:draft");
    }
    if n(o, "number") <= 0 {
        return Some("thank-you:draft");
    }
    let pay = current_payment(input);
    let pay_status = pay.and_then(|p| s(p, "status")).unwrap_or("");
    let paid = set(o, "checkoutPaidAt");
    let method = s(o, "paymentMethod").unwrap_or("");
    // Waiting on the gateway or a transfer: the UPI QR, transfer details and Pay now hold forms or
    // the gateway's own script (Next's); "Confirming your payment" alone is drawn here.
    let confirming = confirming(input);
    if method != "cod" && OPEN_STATUSES.contains(&pay_status) && !confirming {
        return Some("thank-you:awaiting");
    }
    let waiting = status == "open";
    // Retry payment / Choose another payment method (server actions).
    if waiting && !paid && (pay_status == "failed" || pay_status == "cancelled") {
        return Some("thank-you:failed");
    }
    // Staff asked this cash on delivery shopper to pay online (`payOnlineAction`).
    if method == "cod" && status == "open" && !paid && set(o, "payOnlineRequestedAt") && s(o, "fulfillmentStatus") == Some("unfulfilled") {
        return Some("thank-you:pay-online");
    }
    // `unpaidCheckoutAttempt`: the checkout opens again with every way to pay (a fresh token).
    let pays = newest_first(input);
    // While confirming, the page shows neither the way back to checkout nor another way to pay.
    if !confirming && o.get("cartId").is_some_and(|c| !c.is_null()) && !paid && s(o, "fulfillmentStatus") == Some("unfulfilled") && status == "open" {
        let tender = pays.iter().any(|p| split_tender(s(p, "provider").unwrap_or("")));
        let all_unpaid = pays.iter().all(|p| UNPAID.contains(&s(p, "status").unwrap_or("")));
        let latest = pays.iter().find(|p| s(p, "purpose") == Some("order"));
        if !tender && all_unpaid && latest.is_some_and(|p| !matches!(s(p, "provider"), Some("cod" | "manual"))) {
            return Some("thank-you:reopen");
        }
    }
    // `canPayAnotherWay`: a lender turned the shopper away (`payAnotherWayAction`).
    if let Some(p) = pay.filter(|_| !confirming) {
        if matches!(s(p, "provider"), Some("snapmint" | "velocity")) && !paid && n(o, "paymentAdjustmentPaise") == 0 && status == "open" && UNPAID.contains(&pay_status) {
            return Some("thank-you:pay-another");
        }
    }
    // A deposit pre-order's balance (`CheckoutBalance`, its own pay link).
    if paid && status != "cancelled" && !set(o, "balancePaidAt") && n(o, "balanceDuePaise") > 0 {
        return Some("thank-you:balance");
    }
    // An address abroad names its country (`Intl.DisplayNames`), shown when the details are full.
    let ship_to = &input["shipTo"];
    if ship_to.is_object() && truthy(ship_to, "country").is_some_and(|c| c != "IN") && progress(o, s(&input["shipment"], "status")).is_err() {
        return Some("thank-you:abroad");
    }
    None
}

/// `confirming` in `ThankYouTemplate`: an open order's latest attempt still out with the gateway
/// (`pending` or `authorized`; a `created` one nobody started shows Pay now), with no transfer
/// details or UPI QR, and either back from the gateway (`?wait=1`, `paidAtGateway`) or no
/// gateway page to go back to (`client` / `redirect` sessions show Pay now).
pub fn confirming(input: &Json) -> bool {
    let o = &input["order"];
    let Some(pay) = current_payment(input) else { return false };
    if s(o, "status") != Some("open") || s(o, "paymentMethod") == Some("cod") {
        return false;
    }
    if !matches!(s(pay, "status"), Some("pending" | "authorized")) {
        return false;
    }
    let kind = pay.get("checkoutSession").and_then(|c| c.get("kind")).and_then(Json::as_str);
    let at_gateway = input.get("paidAtGateway").and_then(Json::as_bool).unwrap_or(false);
    match kind {
        Some("manual" | "upi_qr") => false,
        Some("client" | "redirect") => at_gateway,
        _ => true,
    }
}

/// The confirming state's left column (`ThankYouConfirming`; `ThankYouRefresh` draws nothing).
fn confirming_html(input: &Json) -> String {
    let o = &input["order"];
    let due = money(current_payment(input).map_or(n(o, "totalPaise"), |p| n(p, "amountPaise")));
    let method = method_label(s(o, "paymentMethod").unwrap_or(""));
    let rows = [("Amount", due), ("Paid with", method.to_string()), ("Order", format!("#{} (held for you)", n(o, "number")))];
    let rows_html: String = rows
        .iter()
        .map(|(l, v)| format!("<div class=\"flex items-baseline justify-between gap-3\"><dt class=\"text-ck-muted\">{l}</dt><dd class=\"m-0! text-right font-medium text-ck-ink [overflow-wrap:anywhere]\">{}</dd></div>", esc(v)))
        .collect();
    format!(
        "<div class=\"flex flex-col gap-6 {}\"><section class=\"{CK_CARD} flex flex-col gap-4 px-5 py-10 sm:px-10 sm:py-14\"><div class=\"flex items-center gap-3.5\">{}<h1 class=\"{CK_HEADING} text-[1.375rem]! font-bold! sm:text-[1.875rem]!\">{CONFIRMING_HEADING}</h1></div><p class=\"text-[0.9375rem] leading-[1.375rem] text-pretty text-ck-muted\">Please do not close this page or press back. This usually takes less than a minute.</p><div class=\"flex flex-col gap-3 pt-2\"><span class=\"h-px bg-ck-line\"></span><dl class=\"m-0! flex flex-col gap-2 text-[0.875rem] leading-5\">{rows_html}</dl></div></section><p class=\"flex items-start gap-2.5 p-1 text-[0.875rem] leading-5 text-ck-muted\">{}If money is taken from your account, we will still confirm your order, even if you close this page.</p></div>",
        ENTER[0],
        icon("spinner", "size-11 shrink-0 animate-spin text-ck-accent-lift motion-reduce:animate-none"),
        icon("shield", "mt-px size-[1.125rem] shrink-0"),
    )
}

/// The confirming state's poller (`ThankYouRefresh`'s `POLL_MS`).
fn poll_script() -> String {
    format!(
        "(function(){{var h={};setInterval(function(){{fetch(location.href,{{cache:'no-store',credentials:'same-origin'}}).then(function(r){{return r.text()}}).then(function(t){{if(t.indexOf(h)<0)location.reload()}}).catch(function(){{}})}},5000)}})()",
        js(&Json::from(CONFIRMING_HEADING))
    )
}

/// The confirming state's headline; the page's poller looks for it to know nothing changed.
const CONFIRMING_HEADING: &str = "Confirming your payment…";

// ---- Drawing ----

fn icon(name: &str, class: &str) -> String {
    let body = match name {
        "chevron" => "<path d=\"M6 9l6 6 6-6\"></path>",
        "check" => "<path d=\"M5 12.5l4.5 4.5L19 7.5\"></path>",
        "truck" => "<path d=\"M3 7h11v9H3zM14 10h4l3 3v3h-7\"></path><circle cx=\"7\" cy=\"17.5\" r=\"1.75\"></circle><circle cx=\"17\" cy=\"17.5\" r=\"1.75\"></circle>",
        "pin" => "<path d=\"M12 21s7-6.1 7-11.5a7 7 0 1 0-14 0C5 14.9 12 21 12 21z\"></path><circle cx=\"12\" cy=\"9.5\" r=\"2.5\"></circle>",
        "whatsapp" => WHATSAPP,
        "spinner" => "<path d=\"M12 3.5a8.5 8.5 0 1 1-8.5 8.5\"></path>",
        "shield" => "<path d=\"M12 3.5l7 2.75v5.25c0 4.25-2.9 7.6-7 9-4.1-1.4-7-4.75-7-9V6.25z\"></path><path d=\"M9 12l2.25 2.25L15.5 10\"></path>",
        _ => "",
    };
    format!("<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\" class=\"inline-block! h-auto shrink-0 {class}\">{body}</svg>")
}

const WHATSAPP: &str = "<path fill=\"currentColor\" stroke=\"none\" d=\"M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z\"></path>";

/// React's text-then-expression separator: `<!-- -->` only when both sides draw text.
fn joined(a: &str, b: &str) -> String {
    if a.is_empty() || b.is_empty() {
        format!("{}{}", esc(a), esc(b))
    } else {
        format!("{}<!-- -->{}", esc(a), esc(b))
    }
}

fn summary_row(label: &str, value: &str, tone: &str) -> String {
    let (row, dt) = match tone {
        "total" => ("text-[0.9375rem] font-semibold", ""),
        "muted" => ("text-[0.8125rem] text-ck-summary-muted", ""),
        _ => ("text-[0.875rem]", "text-ck-summary-muted"),
    };
    format!("<div class=\"flex items-baseline justify-between gap-4 {row}\"><dt class=\"{dt}\">{label}</dt><dd class=\"shrink-0 text-right tabular-nums\">{value}</dd></div>")
}

/// `SummaryLine` for a placed order's line.
fn summary_line(l: &Json, images: &Json) -> String {
    let title = s(l, "title").unwrap_or("");
    let variant = s(l, "variantTitle").filter(|v| !v.is_empty() && *v != "Default");
    let quantity = n(l, "quantity");
    let image = s(l, "variantId").and_then(|id| images.get(id)).and_then(Json::as_str);
    let preorder = l.get("preorder").and_then(Json::as_bool).unwrap_or(false);
    let note = if preorder { truthy(l, "preorderNote") } else { None };
    let thumb = match image {
        Some(url) => format!("<img src=\"{}\" alt=\"\" loading=\"lazy\" class=\"size-full! object-cover\"/>", esc(url)),
        None => {
            let first: String = title.trim().chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_else(|| "·".into());
            format!("<span aria-hidden=\"true\" class=\"flex size-full items-center justify-center text-[1.125rem] font-semibold text-ck-muted\">{}</span>", esc(&first))
        }
    };
    format!(
        "<li class=\"flex flex-wrap items-center gap-3 lg:gap-3.5\"><div class=\"relative size-13 shrink-0 lg:size-14\"><div class=\"absolute inset-0 overflow-hidden rounded-[0.75rem] border border-ck-summary-line bg-ck-bg\">{thumb}</div><span aria-hidden=\"true\" class=\"absolute -top-[0.4375rem] -right-[0.4375rem] flex h-5 min-w-5 items-center justify-center rounded-full bg-ck-muted text-[0.6875rem] font-semibold text-ck-bg\">{quantity}</span></div><div class=\"flex min-w-0 flex-1 flex-col gap-0.5\"><p class=\"line-clamp-2 text-[0.8125rem] leading-snug font-medium lg:text-[0.875rem]\">{}</p><p class=\"flex flex-wrap items-center gap-x-2 text-[0.8125rem] text-ck-summary-muted\">{}<span class=\"sr-only\">Qty {quantity}</span>{}</p></div><p class=\"shrink-0 text-[0.8125rem] font-medium tabular-nums lg:text-[0.875rem]\">{}</p>{}</li>",
        esc(title),
        variant.map(|v| format!("<span>{}</span>", esc(v))).unwrap_or_default(),
        if preorder { "<span class=\"rounded-full border border-ck-summary-line px-2 text-[0.75rem] leading-[1.25rem] font-medium\">Pre-order</span>" } else { "" },
        money(quantity * n(l, "unitPricePaise")),
        note.map(|t| format!("<p class=\"basis-full text-[0.75rem] leading-snug whitespace-pre-line text-ck-summary-muted\">{}</p>", esc(t))).unwrap_or_default(),
    )
}

/// `OrderSummary` inside `SummaryDisclosure`.
fn summary(input: &Json, cards: &[GiftCard], credit: i64) -> String {
    let o = &input["order"];
    let lines = arr(input, "lines");
    let items: i64 = lines.iter().map(|l| n(l, "quantity")).sum();
    let count = if items == 1 { "1 item".to_string() } else { format!("{items} items") };
    let mut rows = summary_row("Subtotal", &money(n(o, "subtotalPaise")), "default");
    if n(o, "discountPaise") > 0 {
        let label = s(o, "discountCode").or(s(o, "discountLabel")).unwrap_or("Discount");
        rows.push_str(&summary_row(&esc(label), &format!("−{}", money(n(o, "discountPaise"))), "saving"));
    }
    let rate = truthy(o, "shippingRateName");
    if n(o, "shippingPaise") > 0 || rate.is_some() {
        let value = if n(o, "shippingPaise") > 0 { money(n(o, "shippingPaise")) } else { "Free".into() };
        rows.push_str(&summary_row(&esc(rate.unwrap_or("Shipping")), &value, "default"));
    }
    let adj = n(o, "paymentAdjustmentPaise");
    if adj != 0 {
        let label = s(o, "paymentAdjustmentLabel").unwrap_or(if adj < 0 { "Payment discount" } else { "Payment fee" });
        rows.push_str(&summary_row(&esc(label), &signed_money(adj), "default"));
    }
    let tax = n(o, "taxPaise");
    let tax_line = if tax > 0 { format!("<span class=\"text-[0.75rem] font-normal text-ck-summary-muted\">Includes {} GST</span>", money(tax)) } else { String::new() };
    rows.push_str(&format!(
        "<div class=\"mt-2! border-t border-ck-summary-line pt-4\">{}</div>",
        summary_row(&format!("<span class=\"flex flex-col gap-0.5\">Total{tax_line}</span>"), &format!("<span class=\"text-[1.5rem] tracking-[-0.02em]\">{}</span>", money(n(o, "totalPaise"))), "total")
    ));
    for g in cards {
        rows.push_str(&summary_row(&format!("Gift card •••• {}", esc(&g.last)), &format!("−{}", money(g.amount)), "saving"));
    }
    if credit > 0 {
        rows.push_str(&summary_row("Store credit", &format!("−{}", money(credit)), "saving"));
    }
    let list: String = lines.iter().map(|l| summary_line(l, &input["images"])).collect();
    let inner = format!(
        "<div class=\"flex flex-col gap-6\"><div class=\"hidden items-baseline justify-between gap-4 lg:flex\"><h2 class=\"{CK_HEADING} text-[1.125rem]!\">Order summary</h2><p class=\"text-[0.8125rem] text-ck-summary-muted\">{count}</p></div><section aria-label=\"Order summary\" class=\"flex flex-col gap-7\"><ul class=\"flex flex-col gap-5\">{list}</ul><dl class=\"flex flex-col gap-3 border-t border-ck-summary-line pt-6\">{rows}</dl></section></div>"
    );
    format!(
        "<div class=\"flex flex-col\"><button type=\"button\" aria-expanded=\"false\" aria-controls=\"{SUMMARY_ID}\" class=\"flex min-h-12 w-full items-center justify-between gap-3 rounded-[inherit] border-0! bg-transparent! px-4 py-3.5 text-left text-ck-summary-ink! outline-none focus-visible:[box-shadow:inset_0_0_0_3px_var(--ck-ring)] lg:hidden\"><span class=\"flex items-center gap-2 text-[0.8125rem] font-semibold\">Show order summary{}</span><span class=\"text-[1.0625rem] font-semibold tracking-[-0.015em] tabular-nums\">{}</span></button><div id=\"{SUMMARY_ID}\" inert=\"\" class=\"grid transition-[grid-template-rows] duration-250 ease-out motion-reduce:transition-none lg:grid-rows-[1fr] grid-rows-[0fr]\"><div class=\"min-h-0 overflow-hidden lg:overflow-visible\"><div class=\"border-t border-ck-summary-line px-4 pt-3.5 pb-4 lg:border-0 lg:p-0\">{inner}</div></div></div></div>",
        icon("chevron", "size-3.5 transition-[rotate] duration-200 ease-out motion-reduce:transition-none "),
        money(n(o, "totalPaise")),
    )
}

/// `OrderDetails`.
fn details(input: &Json, pay: Option<&Json>, cards: &[GiftCard], credit: i64, compact: bool) -> String {
    let o = &input["order"];
    let contact: Vec<&str> = [truthy(o, "email"), truthy(o, "phone")].into_iter().flatten().collect();
    let amount = money(pay.map_or(n(o, "totalPaise"), |p| n(p, "amountPaise")));
    let paid = set(o, "checkoutPaidAt");
    let pm = truthy(o, "paymentMethod");
    let mut pay_lines: Vec<String> = vec![];
    if let Some(m) = pm.filter(|m| *m != "gift_card" && *m != "store_credit") {
        pay_lines.push(if m == "cod" && !paid {
            format!("Cash on delivery · {amount} to pay")
        } else {
            format!("{} · {}", method_label(m), if paid { format!("{amount} paid") } else { format!("{amount} to pay") })
        });
    }
    for g in cards {
        pay_lines.push(format!("Gift card •••• {} · {}", g.last, money(g.amount)));
    }
    if credit > 0 {
        pay_lines.push(format!("Store credit · {}", money(credit)));
    }
    let mut rows: Vec<(&str, Vec<String>)> = vec![];
    if !contact.is_empty() {
        rows.push(("Contact", contact.iter().map(|c| c.to_string()).collect()));
    }
    if !pay_lines.is_empty() {
        rows.push(("Payment", pay_lines));
    }
    let to = &input["shipTo"];
    if to.is_object() && !compact {
        let street = [truthy(to, "line1"), truthy(to, "line2")].into_iter().flatten().collect::<Vec<_>>().join(", ");
        let place = format!("{}, {} {}", s(to, "city").unwrap_or(""), state_name(s(to, "stateCode").unwrap_or("")), s(to, "pincode").unwrap_or(""));
        rows.push(("Delivering to", vec![s(to, "name").unwrap_or("").to_string(), street, place.trim().to_string()]));
    }
    if let (true, Some(rate), false) = (to.is_object(), truthy(o, "shippingRateName"), compact) {
        let price = if n(o, "shippingPaise") > 0 { money(n(o, "shippingPaise")) } else { "Free".into() };
        rows.push(("Shipping", vec![format!("{rate} · {price}")]));
    }
    let cells: String = rows
        .iter()
        .map(|(label, lines)| {
            let dds: String = lines.iter().map(|l| format!("<dd class=\"text-ck-ink [overflow-wrap:anywhere]\">{}</dd>", esc(l))).collect();
            format!("<div class=\"flex min-w-0 flex-col gap-1\"><dt class=\"text-[0.8125rem] text-ck-muted\">{label}</dt>{dds}</div>")
        })
        .collect();
    format!("<dl class=\"grid gap-x-6 gap-y-5 text-[0.875rem] sm:grid-cols-2\">{cells}</dl>")
}

/// `CheckoutParcels`: listed when the order ships in two or more parcels.
fn parcels_html(list: &[Parcel]) -> String {
    if list.len() < 2 {
        return String::new();
    }
    let title = format!("Ships in {} parcels", list.len());
    let items: String = list
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let lis: String = p.items.iter().map(|(q, t)| format!("<li class=\"truncate\">{q} × {}</li>", esc(t))).collect();
            let when = if p.on_hold {
                "<p class=\"text-[0.8125rem] text-ck-muted\">Pre-order: ships when it arrives</p>".to_string()
            } else {
                p.date_range.as_ref().map(|r| format!("<p class=\"text-[0.8125rem] text-ck-muted\">Arrives {}</p>", esc(r))).unwrap_or_default()
            };
            format!(
                "<li class=\"flex flex-col gap-1 border-t border-ck-line pt-3\"><p class=\"text-[0.875rem] text-ck-ink\"><span class=\"font-semibold\">Parcel {}</span> <span class=\"text-ck-muted\">from {}</span></p><ul class=\"flex flex-col gap-0.5 text-[0.875rem] text-ck-ink\">{lis}</ul>{when}</li>",
                i + 1,
                esc(&p.from)
            )
        })
        .collect();
    format!(
        "<section aria-label=\"{title}\" class=\"flex flex-col gap-3 rounded-ck border border-ck-line bg-ck-field p-4\"><header class=\"flex flex-col gap-1\"><h3 class=\"flex items-center gap-2 text-[0.9375rem] font-semibold text-ck-ink\">{}{title}</h3><p class=\"text-[0.8125rem] text-ck-muted\">One order and one payment. Each parcel ships on its own, with its own invoice.</p></header><ol class=\"flex flex-col gap-3\">{items}</ol></section>",
        icon("truck", "size-4")
    )
}

/// `OrderProgress`.
fn progress_html(reached: i64) -> String {
    let mut out = String::from("<ol aria-label=\"Order progress\" class=\"m-0! flex items-center gap-2 p-0!\">");
    for (i, name) in ["Confirmed", "Packed", "Shipped", "Delivered"].iter().enumerate() {
        let i = i as i64;
        if i > 0 {
            out.push_str("<li aria-hidden=\"true\" class=\"h-0.5 min-w-2 flex-1 rounded-full bg-ck-line\"></li>");
        }
        let mark = if i <= reached {
            format!("<span class=\"grid size-4 place-items-center rounded-full bg-ck-success text-ck-bg\">{}</span>", icon("check", "size-2.5"))
        } else {
            "<span class=\"size-4 rounded-full border-[0.09375rem] border-ck-line-strong\"></span>".to_string()
        };
        let label = if i == reached { "font-semibold text-ck-ink".to_string() } else { format!("font-medium max-sm:sr-only {}", if i < reached { "text-ck-ink" } else { "text-ck-faint" }) };
        out.push_str(&format!(
            "<li{} class=\"flex shrink-0 items-center gap-1.5\">{mark}<span class=\"text-[0.75rem] leading-[1.0625rem] {label}\">{name}</span></li>",
            if i == reached { " aria-current=\"step\"" } else { "" }
        ));
    }
    out.push_str("</ol>");
    out
}

/// The logo pictures React preloads in the head (`CheckoutBrand`'s `<img>`s).
pub fn preloads(input: &Json) -> Vec<String> {
    let look = &input["look"];
    match truthy(look, "logoUrl") {
        Some(logo) => [Some(logo), truthy(look, "logoDarkUrl")].into_iter().flatten().map(str::to_string).collect(),
        None => vec![],
    }
}

/// `CheckoutBrand` leading to the shop, read out with `label`.
pub(super) fn brand(look: &Json, label: &str) -> String {
    let name = s(look, "storeName").unwrap_or("");
    let logo = truthy(look, "logoUrl");
    let dark = truthy(look, "logoDarkUrl");
    let mut out = format!("<a href=\"/\" title=\"{}\" class=\"flex min-h-9 min-w-0 items-center rounded-sm text-ck-ink! no-underline outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]\">", esc(label));
    if let Some(l) = logo {
        out.push_str(&format!(
            "<img src=\"{}\" alt=\"{}\" class=\"h-8! w-auto! max-w-[11rem] object-contain object-left sm:h-9! sm:max-w-[12rem]{}\"/>",
            esc(l),
            esc(name),
            if dark.is_some() { " ck-logo-light" } else { "" }
        ));
        if let Some(d) = dark {
            out.push_str(&format!("<img src=\"{}\" alt=\"{}\" class=\"ck-logo-dark h-8! w-auto! max-w-[11rem] object-contain object-left sm:h-9! sm:max-w-[12rem]\"/>", esc(d), esc(name)));
        }
    } else {
        let shown = if name.is_empty() { "Checkout" } else { name };
        out.push_str(&format!("<span class=\"truncate text-[1.125rem] font-semibold tracking-[-0.02em] sm:text-[1.25rem]\">{}</span>", esc(shown)));
    }
    out.push_str(&format!("<span class=\"sr-only\">, <!-- -->{}</span></a>", esc(label)));
    out
}

/// The page inside the storefront layout's `<main>` (`ThankYouTemplate` in `CheckoutPageShell`).
/// `style` is `checkoutBrandingVars` as React writes it; call only when `hand_back` is None.
pub fn main_html(input: &Json, style: &str) -> Result<String, &'static str> {
    let o = &input["order"];
    let look = &input["look"];
    let pay = current_payment(input);
    let cards = gift_cards(input);
    let credit = store_credit_paise(input);
    let shipment_status = s(&input["shipment"], "status");
    let progress = progress(o, shipment_status);
    let parcels = parcels(input)?;
    let reached = progress.ok();
    let arrival = match reached {
        Some(r) if r < 3 => delivery_window(&parcels),
        _ => None,
    };
    let total = n(o, "totalPaise");
    let due = money(pay.map_or(total, |p| n(p, "amountPaise")));
    let lines = arr(input, "lines");
    let bought_cards = !lines.is_empty() && lines.iter().all(|l| l.get("giftCard").and_then(Json::as_bool).unwrap_or(false));
    let paid = set(o, "checkoutPaidAt");
    let headline = match progress {
        Err("cancelled") => "This order was cancelled",
        Err("refunded") => "This order was refunded",
        Err(_) => "This order is on its way back to us",
        Ok(_) => "Your order is confirmed",
    };
    let email = s(o, "email");
    let status_lines: Vec<String> = if progress.is_err() {
        vec![]
    } else if bought_cards {
        vec![match truthy(o, "email") {
            Some(e) => format!("Your gift card is on its way to {e}. It usually arrives within a few minutes."),
            None => "Your gift card will arrive by email within a few minutes.".into(),
        }]
    } else {
        let mut v = vec![];
        if s(o, "paymentMethod") == Some("cod") && !paid {
            v.push(format!("Pay {due} in cash when it arrives."));
        }
        // `o.email ?? o.phone`, then a falsy contact gets the plain line.
        let contact = email.or(s(o, "phone")).filter(|c| !c.is_empty());
        v.push(match contact {
            Some(c) => format!("A confirmation is on its way to {c}."),
            None => "We will be in touch about delivery.".into(),
        });
        v
    };
    let owned = input.get("owned").and_then(Json::as_bool).unwrap_or(false);
    let track: Option<(String, bool)> = match truthy(&input["shipment"], "trackingUrl") {
        Some(url) => Some((url.to_string(), true)),
        None if owned => Some((format!("/account/orders/{}", n(o, "number")), false)),
        None => None,
    };
    let track = if progress.is_ok() { track } else { None };
    let ship_to = &input["shipTo"];
    let show_delivery = ship_to.is_object() && progress.is_ok();

    // Header and frame (`CheckoutPageShell`).
    let help = whatsapp(s(look, "contactPhone")).map(|href| {
        format!(
            "<a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\" aria-label=\"Need help? WhatsApp us\" class=\"{HEADER_ACTION}\">{}<span class=\"sm:hidden\">Help</span><span class=\"hidden sm:inline\">Need help? WhatsApp us</span></a>",
            esc(&href),
            icon("whatsapp", "size-4 text-ck-success")
        )
    });
    let image = look.pointer("/branding/summary/kind").and_then(Json::as_str) == Some("image") && look.pointer("/branding/summary/image").is_some_and(|i| !i.is_null());
    let backdrop = if image {
        "<div aria-hidden=\"true\" class=\"absolute inset-0 -z-10 rounded-[inherit] bg-ck-summary-wash\"></div>".to_string()
    } else {
        GLASS.to_string()
    };

    // The left column.
    let mut body = String::new();
    let mark = "<span aria-hidden=\"true\" class=\"flex size-11 shrink-0 items-center justify-center rounded-full motion-safe:animate-[ck-settle_200ms_var(--ease-out)_both] motion-reduce:animate-[sf-fade_200ms_var(--ease-out)_both] bg-ck-success-soft text-ck-success\"><svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\" class=\"size-5\"><path d=\"M5 12.5l4.5 4.5L19 7.5\" pathLength=\"1\" stroke-dasharray=\"1\" class=\"motion-safe:animate-[ck-draw_260ms_var(--ease-out)_140ms_both]\"></path></svg></span>";
    let lines_html: String = status_lines.iter().map(|t| format!("<p class=\"text-[0.9375rem] leading-[1.375rem] text-pretty text-ck-muted\">{}</p>", esc(t))).collect();
    body.push_str(&format!(
        "<div class=\"flex flex-col gap-3.5 {}\"><div class=\"flex items-center gap-3.5\">{mark}<h1 class=\"{CK_HEADING} text-[1.375rem]! font-bold! text-balance sm:text-[1.875rem]!\">{headline}</h1></div>{lines_html}</div>",
        ENTER[0]
    ));
    body.push_str(&format!(
        "<div class=\"flex flex-col gap-6 {}\"><div class=\"{CK_CARD} flex h-15 items-center justify-between gap-4 px-4\"><span class=\"text-[0.875rem] leading-5 text-ck-muted\">Order number</span><span class=\"text-[1.25rem] leading-6 font-bold text-ck-ink tabular-nums\">#{}</span></div></div>",
        ENTER[1],
        n(o, "number")
    ));
    if show_delivery {
        let heading = match &arrival {
            Some(r) => format!("Arriving {r}"),
            None => "We will get it to you soon".into(),
        };
        let body_line = match truthy(o, "shippingRateName") {
            Some(r) => format!("{r}. We will send tracking once it ships."),
            None => "We will send tracking once it ships.".into(),
        };
        let address = [truthy(ship_to, "name"), truthy(ship_to, "line1"), truthy(ship_to, "line2"), truthy(ship_to, "city"), truthy(ship_to, "pincode")].into_iter().flatten().collect::<Vec<_>>().join(", ");
        body.push_str(&format!(
            "<div class=\"{}\"><section class=\"{CK_CARD} flex flex-col gap-4 p-5\"><div class=\"flex items-start gap-3.5\"><span class=\"grid size-11 shrink-0 place-items-center rounded-full bg-ck-soft text-ck-ink\">{}</span><div class=\"flex min-w-0 flex-col gap-0.5\"><h2 class=\"{CK_HEADING} text-[1.0625rem]! leading-[1.5625rem]!\">{}</h2><p class=\"text-[0.875rem] leading-5 text-pretty text-ck-muted\">{}</p></div></div><span class=\"h-px bg-ck-line\"></span><p class=\"flex items-start gap-2.5 text-[0.875rem] leading-5 text-ck-muted\">{}<span class=\"min-w-0 [overflow-wrap:anywhere]\">{}</span></p>{}</section></div>",
            ENTER[2],
            icon("truck", "size-[1.375rem]"),
            esc(&heading),
            esc(&body_line),
            icon("pin", "mt-0.5 size-4 shrink-0"),
            esc(&address),
            progress_html(reached.map_or(-1, |r| r as i64)),
        ));
    }
    // `extra` (the post-purchase offer and the help panel, both handed back) is always a
    // fragment on the page, so its wrapper is drawn even when empty.
    body.push_str(&format!("<div class=\"{}\"></div>", ENTER[2]));
    // Links installed apps add (the GST invoices app's signed downloads), under the details.
    let links_html = match arr(input, "links") {
        [] => String::new(),
        links => format!(
            "<div class=\"flex flex-col gap-3 border-t border-ck-line pt-5 sm:flex-row sm:flex-wrap\">{}</div>",
            links.iter().map(|l| format!("<a href=\"{}\" class=\"{CK_BUTTON_SECONDARY} w-full sm:w-auto\">{}</a>", esc(s(l, "url").unwrap_or("")), esc(s(l, "label").unwrap_or("")))).collect::<String>()
        ),
    };
    body.push_str(&format!(
        "<section aria-labelledby=\"order-details-heading\" class=\"flex flex-col gap-5 rounded-[calc(var(--ck-radius)*1.6)] bg-ck-bg p-5 [box-shadow:var(--ck-card-shadow)] sm:p-6 dark:[box-shadow:0_0_0_1px_var(--ck-line)] {}\"><h2 id=\"order-details-heading\" class=\"{CK_HEADING} text-[1.0625rem]!\">Order details</h2>{}{}{}</section>",
        ENTER[2],
        details(input, pay, &cards, credit, show_delivery),
        parcels_html(&parcels),
        links_html,
    ));
    let track_html = track
        .map(|(href, external)| {
            format!(
                "<a href=\"{}\"{} class=\"{CK_BUTTON_PRIMARY} min-w-0 flex-1 no-underline\">Track order{}</a>",
                esc(&href),
                if external { " target=\"_blank\" rel=\"noopener noreferrer\"" } else { "" },
                icon("chevron", "size-[1.125rem] -rotate-90")
            )
        })
        .unwrap_or_default();
    body.push_str(&format!(
        "<div class=\"flex flex-col-reverse gap-3 sm:flex-row {}\"><a href=\"/\" class=\"{CK_BUTTON_SECONDARY} h-13! no-underline\">Continue shopping</a>{track_html}</div>",
        ENTER[2]
    ));
    // Paid and not yet answered: the wait, and nothing else in this column.
    if confirming(input) {
        body = confirming_html(input);
    }

    Ok(format!(
        "<div class=\"ck flex min-h-dvh flex-col bg-ck-canvas font-ck text-[0.9375rem] leading-normal text-ck-ink antialiased\" style=\"{}\"><header class=\"border-b border-ck-line bg-ck-canvas\"><div class=\"mx-auto! flex min-h-14 w-full max-w-[70rem] items-center justify-between gap-4 px-4 sm:px-6 lg:h-18 xl:px-0 [--ck-summary-ink:var(--ck-ink)]\">{}<div class=\"flex shrink-0 items-center gap-4 sm:gap-5\">{}<a href=\"/\" class=\"-my-2! flex min-h-11 items-center text-ck-muted! no-underline outline-none transition-colors duration-150 hover:text-ck-ink! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none\">Continue shopping</a></div></div></header><div class=\"mx-auto! grid w-full max-w-[70rem] flex-1 content-start gap-3 px-3 pt-3 sm:px-6 sm:pt-6 lg:grid-cols-[minmax(0,41.25rem)_24.75rem] xl:px-0 pb-8 lg:gap-12 lg:pt-10 lg:pb-14\"><aside class=\"lg:col-start-2 lg:row-start-1 lg:self-start lg:sticky lg:top-6\"><div class=\"{CK_CARD} relative isolate overflow-hidden bg-ck-summary! bg-[image:var(--ck-summary-image)] bg-cover bg-center text-ck-summary-ink [box-shadow:var(--ck-card-shadow)]! lg:rounded-[calc(var(--ck-radius)*1.6)] lg:p-5\">{backdrop}{}</div></aside><div class=\"flex min-w-0 flex-col gap-3 sm:gap-4 lg:col-start-1 lg:row-start-1\"><div class=\"flex flex-col gap-6 max-lg:pt-2\">{body}</div></div></div><nav aria-label=\"Policies\" class=\"mx-auto! flex w-full max-w-[70rem] flex-wrap gap-x-5 gap-y-2 px-4 py-5 text-[0.75rem] text-ck-faint sm:px-6 xl:px-0 pb-5\"><span>{}</span></nav></div>",
        esc(style),
        brand(look, "Continue shopping"),
        help.unwrap_or_default(),
        summary(input, &cards, credit),
        joined("© ", s(look, "storeName").unwrap_or("")),
    ))
}

const GLASS: &str = "<div aria-hidden=\"true\" class=\"pointer-events-none absolute inset-0 -z-10\"><div class=\"absolute -top-[5.625rem] -left-[3.75rem] h-[16.25rem] w-[26.25rem] rounded-full bg-ck-glass-blob opacity-90 blur-[3.75rem]\"></div><div class=\"absolute -right-[3.75rem] -bottom-[5rem] h-[13.75rem] w-[22.5rem] rounded-full bg-ck-glass-blob opacity-60 blur-[3.75rem]\"></div><div class=\"absolute top-[7.5rem] left-[45%] h-[10rem] w-[16.25rem] rounded-full bg-ck-glass-blob opacity-35 blur-[3.75rem]\"></div><div class=\"absolute -top-[2.5rem] -left-[7.5rem] h-[4.375rem] w-[56.25rem] -rotate-14 bg-ck-glass-streak opacity-90 blur-[2.25rem]\"></div><div class=\"absolute inset-0 bg-ck-glass-fill\"></div></div>";

// ---- The page's script ----

/// What `SummaryDisclosure` and `CheckoutSummaryAside` do after hydration: the fold-out's toggle
/// (open on a phone, always shown from `lg`) and the summary sticky only while it fits.
const SHELL_SCRIPT: &str = "(function(){var b=document.querySelector('[aria-controls=\"ty-summary\"]'),r=document.getElementById('ty-summary');if(b&&r){var q=window.matchMedia('(min-width: 64rem)'),open=false,t=b.querySelector('span'),c=b.querySelector('svg');var sync=function(){b.setAttribute('aria-expanded',String(open));if(t&&t.firstChild)t.firstChild.nodeValue=open?'Hide order summary':'Show order summary';if(c)c.classList.toggle('rotate-180',open);r.classList.toggle('grid-rows-[1fr]',open);r.classList.toggle('grid-rows-[0fr]',!open);if(open||q.matches)r.removeAttribute('inert');else r.setAttribute('inert','')};b.addEventListener('click',function(){open=!open;sync()});q.addEventListener('change',sync);sync()}var a=document.querySelector('.ck aside');if(a){var m=function(){var f=a.offsetHeight+48<=window.innerHeight;a.classList.toggle('lg:sticky',f);a.classList.toggle('lg:top-6',f)};m();if(window.ResizeObserver)new ResizeObserver(m).observe(a);window.addEventListener('resize',m)}})()";

fn js(v: &Json) -> String {
    v.to_string().replace('<', "\\u003c").replace('>', "\\u003e").replace('&', "\\u0026")
}

/// `rupees` (`lib/google-purchase.ts`): `Math.round(paise) / 100` as JSON writes the number.
fn rupees(paise: i64) -> Json {
    let v = paise as f64 / 100.0;
    serde_json::Number::from_f64(v).map(|n| if v.fract() == 0.0 { Json::from(v as i64) } else { Json::Number(n) }).unwrap_or(Json::Null)
}

/// The page's script: the shell's client parts, and for a real new sale (not a test order, not
/// a replacement, all store credit or a staff order: `noSaleReason`) the Pixels app's Purchase
/// (`PixelTrack`: `ord_<orderId>`) and the Google tag's `purchase` once per order in this browser
/// (`GooglePurchase`: it waits up to a minute for `window.gtag`).
pub fn script(input: &Json, sale: bool) -> String {
    let o = &input["order"];
    let test = o.get("isTest").and_then(Json::as_bool).unwrap_or(false);
    // `ThankYouRefresh`: while confirming, look at the page every 5 seconds and load it again once
    // it says something else (Next refreshes its server render in place).
    let shell = if confirming(input) { format!("{SHELL_SCRIPT};{}", poll_script()) } else { SHELL_SCRIPT.to_string() };
    if !sale || test {
        return shell;
    }
    let id = s(o, "id").unwrap_or("");
    let lines = arr(input, "lines");
    let content_ids: Vec<Json> = lines.iter().filter_map(|l| truthy(l, "variantId").map(Json::from)).collect();
    let num_items: i64 = lines.iter().map(|l| n(l, "quantity")).sum();
    let purchase = serde_json::json!({ "name": "Purchase", "eventId": format!("ord_{id}"), "valuePaise": n(o, "totalPaise"), "contentIds": content_ids, "numItems": num_items });
    let items: Vec<Json> = lines
        .iter()
        .filter_map(|l| truthy(l, "variantId").map(|v| serde_json::json!({ "item_id": v, "quantity": n(l, "quantity"), "price": rupees(n(l, "unitPricePaise")) })))
        .collect();
    let google = serde_json::json!({ "transaction_id": n(o, "number").to_string(), "value": rupees(n(o, "totalPaise")), "currency": "INR", "items": items });
    let key = Json::from(format!("wc_gpurchase:{id}"));
    format!(
        "{shell};(function(){{var d={},w=window;w.__commerceTrack=w.__commerceTrack||[];w.__commerceTrack.push(d);if(w.__commerceTrack.length>20)w.__commerceTrack.shift();w.dispatchEvent(new CustomEvent('commerce:track',{{detail:d}}));var k={},p={};var sent=function(){{try{{return localStorage.getItem(k)!==null}}catch(e){{return false}}}};if(sent())return;var s0=Date.now();var send=function(){{if(typeof w.gtag!=='function')return false;if(sent())return true;w.gtag('event','purchase',p);try{{localStorage.setItem(k,String(Date.now()))}}catch(e){{}}return true}};if(send())return;var t=setInterval(function(){{if(send()||Date.now()-s0>60000)clearInterval(t)}},500)}})()",
        js(&purchase),
        js(&key),
        js(&google),
    )
}
