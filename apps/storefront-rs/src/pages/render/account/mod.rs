//! The signed-in account pages on a Blocks theme, read-only ones first: the Orders page
//! (`/account`, the account's home). React's own page (`app/-s/[storeId]/account/(signed-in)/
//! page.tsx`) inside its layout's `MainAccount` (`AccountFrame`, `AccountNav`), byte-equal with
//! its server render on `testdata/account_orders_cases.json`
//! (`tools/page_parity/gen_account_orders.tsx`).
//!
//! - `load`: the session's shopper (`requireCustomer`, read by the page pipeline from the
//!   `wc_customer` cookie: `customer::load`), what `listCustomerOrders`, `spendableStoreCredit`,
//!   `storeTimeZone`, the Reviews app's written reviews and `AccountFrame` read; or why Next
//!   draws the page instead (`account:*`).
//! - `main_html`: the page inside the storefront layout's `<main>`; `preloads`: the pictures React
//!   hoists into the head.
//!
//! Written differently from React on purpose: the nav's Sign out is a server-action form in React
//! (`signOutAction`, a build-specific `$ACTION_ID_…` Rust cannot know); here it posts to
//! `/theme-actions/sign-out`, which runs the same sign-out and sends the shopper home.
//!
//! Hands back (`x-plain-skip-reason`): `account:signed-out` (Next sends the shopper to sign in),
//! `account:loyalty-member` (Loyalty points card on, the shopper in the program but without a
//! member row yet: React's page makes it, Rust never writes), `account:time-zone` (a store time zone Rust cannot read), `account:branding` /
//! `account:theme-colour` (a stored branding Rust is unsure of), `account:template` (the
//! `account` template holds more than its plain `MainAccount`), `account:liquid` (an imported
//! theme: no Tailwind sheet for the page's classes on Rust's Liquid pages), `account:staff` (staff
//! signed in as the shopper: Next's layout draws its staff bar).

pub mod frame;
pub mod loyalty;
pub mod addresses;
pub mod order;
pub mod points;
pub mod privacy;
pub mod request;
pub mod profile;
pub mod forms;
pub mod store_credit;
pub mod warranty;
#[cfg(test)]
mod tests;

use super::main_product::html::{esc, store_money};
use crate::pages::data::customer::CustomerData;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use chrono::{DateTime, Datelike, Utc};
use chrono_tz::Tz;
use serde_json::Value as Json;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// A picture as an order card shows it.
#[derive(Clone, Debug, PartialEq)]
pub struct Picture {
    pub url: String,
    pub alt: Option<String>,
}

/// `ShopperOrderSummary`: the fields the Orders page reads.
#[derive(Clone, Debug)]
pub struct Order {
    pub id: String,
    pub number: i64,
    pub placed_at: DateTime<Utc>,
    pub status: String,
    pub fulfillment_status: String,
    pub total_paise: i64,
    /// `ShopperPaymentState`.
    pub payment: String,
    /// `ShopperShipmentState`.
    pub shipment: String,
    pub first_image: Option<Picture>,
    pub thumbnails: Vec<Picture>,
    pub first_title: Option<String>,
    pub product_count: i64,
    pub open_request: bool,
}

/// Everything the Orders page draws.
pub struct View {
    /// `AccountFrame`'s `style` (`checkoutBrandingVars`), as React writes it (not escaped).
    pub style: String,
    /// The nav's account line: email, else the mobile number.
    pub email: String,
    pub name: Option<String>,
    pub completed_tab: bool,
    pub time_zone: Tz,
    pub credit_paise: i64,
    pub orders: Vec<Order>,
    /// Orders with a product the shopper can still review (Reviews app on).
    pub reviewable: HashSet<String>,
    /// The Loyalty app's Points entry in the nav.
    pub points_nav: bool,
    /// The Loyalty app's points card (`LoyaltyStatusSummary`).
    pub loyalty: Option<loyalty::Status>,
}

// ---- Rules (`lib/order-card-state.ts`) ----

const ON_ITS_WAY: [&str; 3] = ["picked_up", "in_transit", "out_for_delivery"];

fn delivered(o: &Order) -> bool {
    o.shipment == "delivered"
}

fn returned(o: &Order) -> bool {
    o.fulfillment_status == "returned"
}

/// `orderTab`: true for Completed.
pub fn completed(o: &Order) -> bool {
    if o.open_request {
        return false;
    }
    o.status == "cancelled" || returned(o) || delivered(o)
}

/// `orderCardAction`.
pub fn card_action(o: &Order, can_review: bool) -> &'static str {
    if o.open_request || (o.shipment == "rto" && !returned(o)) {
        return "help";
    }
    if o.status == "cancelled" {
        return "buyAgain";
    }
    if returned(o) {
        return "view";
    }
    if delivered(o) {
        return if can_review { "review" } else { "buyAgain" };
    }
    if ON_ITS_WAY.contains(&o.shipment.as_str()) {
        return "track";
    }
    "view"
}

/// `orderChipTone`.
fn chip_tone(o: &Order) -> &'static str {
    if o.status == "cancelled" || o.shipment == "rto" || o.shipment == "cancelled" {
        return "bg-ck-danger/15 text-ck-danger";
    }
    if delivered(o) {
        return "bg-ck-success/15 text-ck-success";
    }
    if ON_ITS_WAY.contains(&o.shipment.as_str()) {
        return "bg-ck-accent/25 text-ck-accent-lift";
    }
    "bg-ck-line text-ck-muted"
}

/// `tabFromQuery(searchParams.tab)`: one `tab`, exactly `completed` (a repeated key is an array).
pub fn tab_completed(query: &str) -> bool {
    let decode = |s: &str| crate::pages::data::drops::percent_decode(&s.replace('+', " ")).unwrap_or_default();
    let tabs: Vec<String> = query
        .split('&')
        .filter(|p| !p.is_empty())
        .filter_map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (decode(k) == "tab").then(|| decode(v))
        })
        .collect();
    tabs.len() == 1 && tabs[0] == "completed"
}

/// The orders the open tab shows.
fn shown(v: &View) -> impl Iterator<Item = &Order> {
    v.orders.iter().filter(move |o| completed(o) == v.completed_tab)
}

/// Why Next must draw this view once it is loaded: nothing today (Buy again posts to
/// `REORDER_ACTION`, which runs the server action's work).
pub fn hand_back(_v: &View) -> Option<&'static str> {
    None
}

// ---- Words (`data/account.ts`, `data/account-orders.ts`) ----

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

/// `formatAccountDate`: en-IN "4 Sept 2026" in the store's time zone.
pub fn account_date(at: DateTime<Utc>, tz: Tz) -> String {
    let d = at.with_timezone(&tz);
    format!("{} {} {}", d.day(), MONTHS[d.month0() as usize], d.year())
}

fn shipment_label(s: &str) -> &'static str {
    match s {
        "unfulfilled" => "Processing",
        "created" => "Ready to ship",
        "picked_up" => "Picked up",
        "in_transit" => "In transit",
        "out_for_delivery" => "Out for delivery",
        "delivered" => "Delivered",
        "rto" => "Returning to seller",
        _ => "Shipment cancelled",
    }
}

fn payment_label(p: &str) -> &'static str {
    match p {
        "paid" => "Paid",
        "pending" => "Payment pending",
        "cod" => "Cash on delivery",
        "partly_refunded" => "Partly refunded",
        "refunded" => "Refunded",
        _ => "Payment failed",
    }
}

fn action_label(a: &str) -> &'static str {
    match a {
        "track" => "Track order",
        "help" => "Get help",
        "review" => "Leave review",
        "buyAgain" => "Buy again",
        _ => "View order",
    }
}

// ---- Classes (`account-classes.ts`, `checkout-classes.ts`) ----

const THEME_TO_CK: &str = "[--color-bg:var(--ck-canvas)] [--color-ink:var(--ck-ink)] [--color-muted:var(--ck-muted)] [--color-line:var(--ck-line)] [--color-surface:var(--ck-bg)] [--color-success:var(--ck-success)] [--color-danger:var(--ck-danger)] [--font-heading:var(--ck-font)] [--font-body:var(--ck-font)]";
const HEADING: &str = "font-ck! normal-case! tracking-normal! text-ck-ink! opacity-100! translate-none! [text-wrap:balance]";
const CK_CARD: &str = "rounded-[calc(var(--ck-radius)*1.2)] bg-ck-bg [box-shadow:var(--ck-section-shadow)]";
const CK_LIFT: &str = "motion-safe:animate-[ck-lift_280ms_var(--ease-out)_both] motion-reduce:animate-[sf-fade_200ms_var(--ease-out)_both]";
const CK_BUTTON_PRIMARY: &str = "inline-flex h-13 w-full items-center justify-center gap-2 whitespace-nowrap rounded-ck-button! bg-ck-button! px-6 text-[0.9375rem]! font-semibold! tracking-normal! text-ck-button-ink! [box-shadow:0_1px_2px_rgb(0_0_0/0.3),inset_0_1px_0_rgb(255_255_255/0.2)] outline-none touch-manipulation transition-[filter,scale,box-shadow] duration-(--duration-press) ease-out hover:brightness-[1.08] active:scale-(--motion-press-scale) focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:brightness-100 disabled:active:scale-100";
const ACCOUNT_LINK: &str = "inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-sm bg-transparent! p-0! text-[0.875rem]! font-medium! text-ck-ink! no-underline outline-none touch-manipulation hover:underline underline-offset-4 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-50";
const ACCOUNT_INTRO: &str = "max-w-[36rem] text-[0.9375rem] leading-normal text-ck-muted";
const ACCOUNT_STAGGER: &str = "[animation-delay:calc(min(var(--i),6)*40ms)]";
/// `AccountNav`'s row.
const NAV_LINK: &str = "inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2.5 whitespace-nowrap rounded-full border px-4 text-[0.875rem]! font-medium! no-underline outline-none touch-manipulation transition-colors duration-150 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none lg:w-full lg:rounded-ck lg:border-transparent lg:px-3";
const NAV_IDLE: &str = "border-ck-line bg-ck-bg text-ck-muted! hover:text-ck-ink! lg:bg-transparent";
const NAV_ACTIVE: &str = "border-ck-button bg-ck-button text-ck-button-ink! lg:bg-ck-bg lg:text-ck-ink! lg:[box-shadow:var(--ck-section-shadow)]";
/// `OrderCardAction`'s button.
const ACTION_BASE: &str = "relative z-10 inline-flex h-10 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-ck-button! px-4 text-[0.875rem]! font-medium! no-underline outline-none touch-manipulation transition-[filter,background-color] duration-150 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none";
const ACTION_SOLID: &str = "bg-ck-button! text-ck-button-ink! hover:brightness-[1.08]";
const ACTION_OUTLINE: &str = "border! border-ck-ink! bg-transparent! text-ck-ink! hover:bg-ck-soft!";
const TAB: &str = "relative flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-t-ck px-5 pb-3 pt-2 text-[0.9375rem]! no-underline outline-none touch-manipulation focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]";

/// Where the nav's Sign out posts (the theme-actions route runs `signOutAction`'s work).
pub const SIGN_OUT_ACTION: &str = "/theme-actions/sign-out";

/// Where a card's Buy again posts, with the order `number` (the theme-actions route runs
/// `reorderAction`'s work, `lib/reorder.ts`).
pub const REORDER_ACTION: &str = "/theme-actions/reorder";

/// `CheckoutIcon`: a 24-unit line drawing in the current text colour.
pub(crate) fn icon(name: &str, class: &str) -> String {
    format!("<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\" class=\"inline-block! h-auto shrink-0 {class}\">{}</svg>", icon_inner(name))
}

/// The drawing inside a `CheckoutIcon`, for scripts that draw icons themselves.
pub(crate) fn icon_inner(name: &str) -> &'static str {
    match name {
        "star" => "<path d=\"M12 3.25l2.7 5.47 6.04.88-4.37 4.26 1.03 6.01L12 17.03l-5.4 2.84 1.03-6.01-4.37-4.26 6.04-.88L12 3.25Z\"></path>",
        "camera" => "<path d=\"M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2.25h5.6L16.3 7h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z\"></path><circle cx=\"12\" cy=\"12.75\" r=\"3.25\"></circle>",
        "bag" => "<path d=\"M5.5 8h13l-1 12h-11z\"></path><path d=\"M9 10V7a3 3 0 0 1 6 0v3\"></path>",
        "pin" => "<path d=\"M12 21s7-6.1 7-11.5a7 7 0 1 0-14 0C5 14.9 12 21 12 21z\"></path><circle cx=\"12\" cy=\"9.5\" r=\"2.5\"></circle>",
        "user" => "<circle cx=\"12\" cy=\"8.5\" r=\"3.5\"></circle><path d=\"M5 19.5c1.2-3.2 3.8-5 7-5s5.8 1.8 7 5\"></path>",
        "gift" => "<rect x=\"4\" y=\"9\" width=\"16\" height=\"11\" rx=\"1.5\"></rect><path d=\"M12 9v11M4 13h16M12 9c-1.5-3.5-5-4-5-1.5S10 9 12 9zm0 0c1.5-3.5 5-4 5-1.5S14 9 12 9z\"></path>",
        "tag" => "<path d=\"M3.5 12.5V5a1.5 1.5 0 0 1 1.5-1.5h7.5L20.5 11.5l-9 9z\"></path><circle cx=\"8\" cy=\"8\" r=\"1.25\"></circle>",
        "shield" => "<path d=\"M12 3.5l7 2.75v5.25c0 4.25-2.9 7.6-7 9-4.1-1.4-7-4.75-7-9V6.25z\"></path><path d=\"M9 12l2.25 2.25L15.5 10\"></path>",
        "chat" => "<path d=\"M4 12a8 8 0 1 1 3.1 6.3L4 19.5l1.1-3.3A7.9 7.9 0 0 1 4 12Z\"></path>",
        "back" => "<path d=\"M15 5l-7 7 7 7\"></path>",
        "package" => "<path d=\"M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5zM3.5 7.5 12 12l8.5-4.5M12 12v9M7.75 5.25l8.5 4.5\"></path>",
        "packageCheck" => "<path d=\"M20.5 12V7.5L12 3 3.5 7.5v9L12 21M3.5 7.5 12 12l8.5-4.5M12 12v9M7.75 5.25l8.5 4.5M15 18l2 2 4-4.5\"></path>",
        "truck" => "<path d=\"M3 7h11v9H3zM14 10h4l3 3v3h-7\"></path><circle cx=\"7\" cy=\"17.5\" r=\"1.75\"></circle><circle cx=\"17\" cy=\"17.5\" r=\"1.75\"></circle>",
        "alert" => "<circle cx=\"12\" cy=\"12\" r=\"8.5\"></circle><path d=\"M12 8v4.5M12 15.8v.2\"></path>",
        "refresh" => "<path d=\"M4 12a8 8 0 0 1 13.7-5.6L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.6L4 15.5M4 20v-4.5h4.5\"></path>",
        "download" => "<path d=\"M12 4v11M7 10.5l5 5 5-5M5 19.5h14\"></path>",
        "plus" => "<path d=\"M12 5v14M5 12h14\"></path>",
        "edit" => "<path d=\"M14.5 5.5l4 4M4 20l1-4.5L15.5 5a1.4 1.4 0 0 1 2 0l1.5 1.5a1.4 1.4 0 0 1 0 2L8.5 19z\"></path>",
        "check" => "<path d=\"M5 12.5l4.5 4.5L19 7.5\"></path>",
        "chevron" => "<path d=\"M6 9l6 6 6-6\"></path>",
        "spinner" => "<path d=\"M12 3.5a8.5 8.5 0 1 1-8.5 8.5\"></path>",
        "search" => "<circle cx=\"11\" cy=\"11\" r=\"6.5\"></circle><path d=\"M16 16l4.5 4.5\"></path>",
        "trash" => "<path d=\"M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 10.5v6M14 10.5v6\"></path>",
        "lock" => "<rect x=\"5\" y=\"11\" width=\"14\" height=\"9\" rx=\"2\"></rect><path d=\"M8 11V8a4 4 0 0 1 8 0v3\"></path>",
        _ => "<path d=\"M5 12h14M13 6l6 6-6 6\"></path>",
    }
}

// ---- Drawing ----

/// `AccountNav` on the Orders page (Points only while the Loyalty app shows it).
fn nav_html(v: &View) -> String {
    nav_for(&v.email, v.name.as_deref(), v.points_nav, "/account")
}

/// `AccountNav` for the page at `path`: each entry's `match` as React's (`/account` and the order
/// pages light Orders), Points only while the Loyalty app shows it.
pub fn nav_for(email: &str, name: Option<&str>, points_nav: bool, path: &str) -> String {
    const LINKS: [(&str, &str, &str); 7] = [
        ("/account", "Orders", "bag"),
        ("/account/addresses", "Addresses", "pin"),
        ("/account/profile", "Profile", "user"),
        ("/account/store-credit", "Store credit", "gift"),
        ("/account/points", "Points", "tag"),
        ("/account/privacy", "Your data", "shield"),
        ("/help", "Help", "chat"),
    ];
    let name = name.filter(|n| !n.is_empty());
    let mut out = format!(
        "<aside class=\"flex min-w-0 flex-col gap-3 lg:sticky lg:top-6 lg:gap-5\"><div class=\"flex min-w-0 flex-col gap-0.5\"><p class=\"text-[0.75rem] font-medium text-ck-muted\">Signed in as</p><p class=\"truncate text-[0.9375rem] font-semibold text-ck-ink\">{}</p>{}</div><nav class=\"-mb-1 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] lg:mb-0 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:pb-0\" aria-label=\"Account\">",
        esc(name.unwrap_or(email)),
        if name.is_some() { format!("<p class=\"truncate text-[0.8125rem] text-ck-muted\">{}</p>", esc(email)) } else { String::new() }
    );
    for (href, label, ic) in LINKS.iter() {
        if *href == "/account/points" && !points_nav {
            continue;
        }
        let on = if *href == "/account" { path == "/account" || path.starts_with("/account/orders") } else { path.starts_with(href) };
        let svg = icon(ic, "size-4 shrink-0");
        if on {
            out.push_str(&format!("<a aria-current=\"page\" class=\"{NAV_LINK} {NAV_ACTIVE}\" href=\"{href}\">{svg}{label}</a>"));
        } else {
            out.push_str(&format!("<a class=\"{NAV_LINK} {NAV_IDLE}\" href=\"{href}\">{svg}{label}</a>"));
        }
    }
    out.push_str(&format!(
        "<form class=\"shrink-0 lg:mt-2 lg:border-t lg:border-ck-line lg:pt-2\" action=\"{SIGN_OUT_ACTION}\" method=\"post\"><button type=\"submit\" class=\"{NAV_LINK} border! border-ck-line! bg-ck-bg! text-ck-danger! hover:text-ck-danger! lg:border-transparent! lg:bg-transparent!\">{}Sign out</button></form></nav></aside>",
        icon("back", "size-4 shrink-0")
    ));
    out
}

/// `MainAccount`: `AccountFrame` around the nav and the page.
pub fn frame_html(style: &str, nav: &str, page: &str) -> String {
    format!(
        "<div class=\"ck ck-account bg-ck-canvas font-ck text-[0.9375rem] leading-normal text-ck-ink antialiased {THEME_TO_CK}\" style=\"{}\"><div class=\"page-width py-8 md:py-14\"><div class=\"account-layout max-lg:grid-cols-[minmax(0,1fr)]! lg:gap-10!\">{nav}<div class=\"account-layout__main min-w-0\">{page}</div></div></div></div>",
        esc(style)
    )
}

/// `LoyaltyStatusSummary`: the member's points, what they are worth and the rewards ready now.
fn loyalty_html(s: &loyalty::Status) -> String {
    let worth = loyalty::worth_paise(s.points);
    let ready = loyalty::ready_count(&s.rewards, s.points);
    let parts: Vec<String> = [
        if worth > 0 { format!("Worth {}", store_money(worth, None)) } else { String::new() },
        match ready {
            0 => String::new(),
            1 => "1 reward ready to claim".to_string(),
            n => format!("{n} rewards ready to claim"),
        },
    ]
    .into_iter()
    .filter(|p| !p.is_empty())
    .collect();
    let line = if parts.is_empty() { String::new() } else { format!("<p class=\"text-[0.8125rem] text-ck-muted\">{}</p>", esc(&parts.join(" · "))) };
    format!(
        "<section class=\"{CK_CARD} {CK_LIFT} flex flex-col gap-4 p-5 sm:p-6 mb-4! flex-row! items-center gap-3! sm:mb-5!\" aria-labelledby=\"loyalty-status\"><span class=\"grid size-10 shrink-0 place-items-center rounded-full bg-ck-accent-soft text-ck-accent\">{}</span><div class=\"flex min-w-0 flex-1 flex-col gap-0.5\"><p id=\"loyalty-status\" class=\"text-[0.8125rem] font-medium text-ck-muted\">Your points</p><p class=\"text-[1.25rem] font-bold leading-tight tabular-nums text-ck-ink\">{} {}</p>{line}</div><a class=\"{ACCOUNT_LINK} shrink-0\" href=\"/account/points\">Points and rewards{}</a></section>",
        icon("gift", "size-5"),
        loyalty::en_in(s.points),
        if s.points == 1 { "point" } else { "points" },
        icon("arrow", "size-3.5")
    )
}

/// `StoreCreditSummary`: nothing at zero.
fn credit_html(paise: i64) -> String {
    if paise <= 0 {
        return String::new();
    }
    format!(
        "<section class=\"{CK_CARD} {CK_LIFT} flex flex-col gap-4 p-5 sm:p-6 mb-4! flex-row! items-center gap-3! sm:mb-5!\" aria-labelledby=\"credit-summary\"><span class=\"grid size-10 shrink-0 place-items-center rounded-full bg-ck-accent-soft text-ck-accent\">{}</span><div class=\"flex min-w-0 flex-1 flex-col gap-0.5\"><p id=\"credit-summary\" class=\"text-[0.8125rem] font-medium text-ck-muted\">Store credit to spend</p><p class=\"text-[1.25rem] font-bold leading-tight tabular-nums text-ck-ink\">{}</p><p class=\"text-[0.8125rem] text-ck-muted\">It comes off your next order at checkout.</p></div><a class=\"{ACCOUNT_LINK} shrink-0\" href=\"/account/store-credit\">See history{}</a></section>",
        icon("gift", "size-5"),
        esc(&store_money(paise, None)),
        icon("arrow", "size-3.5")
    )
}

/// The picture an order card shows (`thumbnails[0] ?? firstImage`).
fn picture(o: &Order) -> Option<&Picture> {
    o.thumbnails.first().or(o.first_image.as_ref())
}

/// `OrderCard`.
fn card_html(o: &Order, index: usize, tz: Tz, can_review: bool) -> String {
    let pic = match picture(o) {
        Some(p) => format!("<img src=\"{}\" alt=\"{}\" class=\"size-full! object-cover\"/>", esc(&p.url), esc(p.alt.as_deref().unwrap_or(""))),
        None => icon("bag", "size-6"),
    };
    let order_words = format!("Order #{}", o.number);
    let others = (o.product_count - 1).max(0);
    let more = if others > 0 { format!("<span class=\"text-[0.8125rem] text-ck-muted\">and {others} more {}</span>", if others == 1 { "item" } else { "items" }) } else { String::new() };
    // `paymentPillShown`: a cancelled order never paid has nothing left to pay.
    let pill = o.payment != "paid" && !(o.status == "cancelled" && (o.payment == "pending" || o.payment == "cod"));
    let label = if o.status == "cancelled" { "Cancelled" } else { shipment_label(&o.shipment) };
    let action = card_action(o, can_review);
    let href = format!("/account/orders/{}", o.number);
    let button = if action == "buyAgain" {
        format!(
            "<form class=\"relative z-10\" action=\"{REORDER_ACTION}\" method=\"post\"><input type=\"hidden\" name=\"number\" value=\"{}\"/><button type=\"submit\" class=\"{ACTION_BASE} {ACTION_OUTLINE}\">Buy again</button></form>",
            o.number
        )
    } else {
        let (class, to) = match action {
        "review" => (ACTION_SOLID, format!("{href}#order-items")),
        "track" => (ACTION_SOLID, href.clone()),
        "help" => (ACTION_OUTLINE, format!("{href}#order-help")),
        _ => (ACTION_OUTLINE, href.clone()),
        };
        format!("<a class=\"{ACTION_BASE} {class}\" href=\"{to}\">{}</a>", action_label(action))
    };
    format!(
        "<li style=\"--i:{index}\" class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_STAGGER} relative flex gap-4 p-4 transition-[scale] duration-(--duration-press) ease-out focus-within:[box-shadow:0_0_0_3px_var(--ck-ring)] has-[a:active]:scale-(--motion-card-press-scale)\"><span class=\"grid size-20 shrink-0 place-items-center overflow-hidden rounded-ck bg-ck-soft text-ck-muted sm:size-24\">{pic}</span><div class=\"flex min-w-0 flex-1 flex-col gap-1\"><a class=\"text-[0.9375rem]! font-semibold! leading-snug text-ck-ink! no-underline outline-none after:absolute after:inset-0 after:rounded-ck after:content-[&#x27;&#x27;]\" href=\"{href}\">{}</a>{more}<span class=\"text-[0.8125rem] text-ck-muted\">{order_words}<!-- --> · <!-- -->Placed {}{}</span><span class=\"flex pt-1.5 pb-1\"><span class=\"inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold leading-[1.125rem] {}\">{label}</span></span><div class=\"mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2\"><span class=\"text-[1rem] font-bold tabular-nums\">{}</span>{button}</div></div></li>",
        esc(o.first_title.as_deref().unwrap_or(&order_words)),
        account_date(o.placed_at, tz),
        if pill { format!("<!-- --> · {}", payment_label(&o.payment)) } else { String::new() },
        chip_tone(o),
        esc(&store_money(o.total_paise, None)),
    )
}

/// `OrderList`.
fn list_html(v: &View) -> String {
    if v.orders.is_empty() {
        return format!(
            "<div class=\"{CK_CARD} {CK_LIFT} flex flex-col items-center gap-3 px-6 py-10 text-center\"><span class=\"grid size-12 place-items-center rounded-full bg-ck-soft text-ck-muted\">{}</span><h2 class=\"{HEADING} text-[1.0625rem]! leading-snug! font-semibold!\">No orders yet</h2><p class=\"max-w-[22rem] text-[0.9375rem] text-ck-muted\">When you place an order it will show up here with its delivery status.</p><a class=\"{CK_BUTTON_PRIMARY} mt-2 w-auto!\" href=\"/collections\">Start shopping</a></div>",
            icon("bag", "size-5")
        );
    }
    let done = v.orders.iter().filter(|o| completed(o)).count();
    let counts = [v.orders.len() - done, done];
    let tab = |i: usize, href: &str, label: &str| -> String {
        let on = (i == 1) == v.completed_tab;
        if on {
            format!("<li class=\"flex-1 sm:flex-none\"><a aria-current=\"page\" class=\"{TAB} font-semibold! text-ck-ink!\" href=\"{href}\">{label}<span class=\"rounded-full px-2 text-[0.75rem] font-semibold leading-[1.125rem] tabular-nums bg-ck-accent text-ck-accent-ink\">{}</span><span aria-hidden=\"true\" class=\"absolute inset-x-0 -bottom-px h-0.5 bg-ck-accent\"></span></a></li>", counts[i])
        } else {
            format!("<li class=\"flex-1 sm:flex-none\"><a class=\"{TAB} font-medium! text-ck-muted! hover:text-ck-ink!\" href=\"{href}\">{label}<span class=\"rounded-full px-2 text-[0.75rem] font-semibold leading-[1.125rem] tabular-nums bg-ck-line text-ck-muted\">{}</span></a></li>", counts[i])
        }
    };
    let cards: Vec<String> = shown(v).enumerate().map(|(i, o)| card_html(o, i, v.time_zone, v.reviewable.contains(&o.id))).collect();
    let body = if cards.is_empty() {
        format!(
            "<p class=\"py-6 text-center text-[0.9375rem] text-ck-muted\">{}</p>",
            if v.completed_tab { "Orders show here once they are delivered." } else { "Nothing on its way right now." }
        )
    } else {
        format!("<ul class=\"grid gap-3 sm:gap-4 lg:grid-cols-2 lg:gap-6\">{}</ul>", cards.concat())
    };
    format!(
        "<div class=\"flex flex-col gap-4 sm:gap-6\"><nav aria-label=\"Orders\" class=\"border-b border-ck-line\"><ul class=\"flex gap-2\">{}{}</ul></nav>{body}</div>",
        tab(0, "/account", "Active"),
        tab(1, "/account?tab=completed", "Completed")
    )
}

/// The page inside the layout's `<main>`: `MainAccount` (`AccountFrame`, the nav) around
/// `OrdersPage`.
pub fn main_html(v: &View) -> String {
    let page = format!(
        "<header class=\"mb-5! flex flex-col gap-3 sm:mb-6! sm:flex-row sm:items-end sm:justify-between\"><div class=\"flex min-w-0 flex-col gap-1.5\"><h1 class=\"{HEADING} text-[1.75rem]! leading-[1.15]! font-bold!\">Orders</h1><p class=\"{ACCOUNT_INTRO}\">Track what is on its way, or review and buy again what has arrived.</p></div></header>{}{}{}",
        v.loyalty.as_ref().map(loyalty_html).unwrap_or_default(),
        credit_html(v.credit_paise),
        list_html(v)
    );
    frame_html(&v.style, &nav_html(v), &page)
}

/// The card pictures, in page order, once each: React hoists a preload for each into the head.
pub fn preloads(v: &View) -> Vec<String> {
    if v.orders.is_empty() {
        return Vec::new();
    }
    let mut out: Vec<String> = Vec::new();
    for o in shown(v) {
        if let Some(p) = picture(o) {
            if !out.contains(&p.url) {
                out.push(p.url.clone());
            }
        }
    }
    out
}

// ---- Data ----

/// `OPEN_RETURN_STATUSES`.
const OPEN_RETURNS: &str = "('requested', 'approved', 'in_transit', 'received')";

/// `listCustomerOrders(ctx, customerId)`: the latest 50 orders that are not drafts.
pub async fn orders(tx: &Tx<'_>, customer: Uuid) -> Result<Vec<Order>, AnyErr> {
    let rows = tx
        .query(
            "select id, number::int8, placed_at, status::text, payment_status::text, fulfillment_status::text, total_paise::int8, \
               payment_method, checkout_paid_at is not null \
             from \"order\" where customer_id = $1 and status <> 'draft' order by placed_at desc limit 50",
            &[&customer],
        )
        .await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let lines = tx
        .query(
            "select l.order_id, l.title, v.product_id, m.url, m.alt from order_line l \
             inner join variant v on v.id = l.variant_id left join media m on m.id = v.media_id \
             where l.order_id = any($1) order by l.id asc",
            &[&ids],
        )
        .await?;
    let pays = tx.query("select order_id, provider, status::text, attempt::int8 from payment where order_id = any($1)", &[&ids]).await?;
    let ships = tx.query("select order_id, status::text, created_at from shipment where order_id = any($1)", &[&ids]).await?;
    let open: HashSet<Uuid> = tx
        .query(
            &format!("select distinct order_id from return_request where order_id = any($1) and kind <> 'rto' and status in {OPEN_RETURNS}"),
            &[&ids],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let mut product_ids: Vec<Uuid> = Vec::new();
    for l in &lines {
        let p: Uuid = l.get(2);
        if !product_ids.contains(&p) {
            product_ids.push(p);
        }
    }
    let images: Vec<(Uuid, Picture)> = if product_ids.is_empty() {
        Vec::new()
    } else {
        tx.query(
            "select pm.product_id, m.url, m.alt from product_media pm inner join media m on m.id = pm.media_id \
             where pm.product_id = any($1) order by pm.position asc",
            &[&product_ids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), Picture { url: r.get(1), alt: r.get(2) }))
        .collect()
    };
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let id: Uuid = r.get(0);
        let mine: Vec<&tokio_postgres::Row> = lines.iter().filter(|l| l.get::<_, Uuid>(0) == id).collect();
        let products: Vec<Uuid> = mine.iter().map(|l| l.get::<_, Uuid>(2)).collect();
        // The bought variant's own picture first, else the first picture of any of its products.
        let first_image = mine
            .iter()
            .find_map(|l| l.get::<_, Option<String>>(3).map(|url| Picture { url, alt: l.get(4) }))
            .or_else(|| images.iter().find(|(p, _)| products.contains(p)).map(|(_, i)| i.clone()));
        // `orderThumbnails`: each product's first picture, in line order, at most three.
        let mut thumbnails = Vec::new();
        let mut seen: Vec<Uuid> = Vec::new();
        for p in &products {
            if seen.contains(p) {
                continue;
            }
            seen.push(*p);
            if let Some((_, i)) = images.iter().find(|(q, _)| q == p) {
                thumbnails.push(i.clone());
            }
            if thumbnails.len() >= 3 {
                break;
            }
        }
        let fulfillment: String = r.get(5);
        let payment_status: String = r.get(4);
        // `shopperPayment`: the stored status first; the latest gateway attempt tells unpaid apart.
        let latest = pays
            .iter()
            .filter(|p| p.get::<_, Uuid>(0) == id && !["gift_card", "store_credit"].contains(&p.get::<_, String>(1).as_str()))
            .max_by_key(|p| p.get::<_, i64>(3));
        let latest_pair = latest.map(|p| (p.get::<_, String>(1), p.get::<_, String>(2)));
        let payment = shopper_payment(&payment_status, r.get::<_, bool>(8), r.get::<_, Option<String>>(7).as_deref(), latest_pair.as_ref().map(|(a, b)| (a.as_str(), b.as_str())));
        // `shipmentState`: the latest courier shipment, else the order's own fulfilment status.
        let ship = ships.iter().filter(|s| s.get::<_, Uuid>(0) == id).max_by_key(|s| s.get::<_, DateTime<Utc>>(2)).map(|s| s.get::<_, String>(1));
        let shipment = shipment_state(&fulfillment, ship.as_deref());
        let mut distinct = products.clone();
        distinct.sort();
        distinct.dedup();
        out.push(Order {
            id: id.to_string(),
            number: r.get(1),
            placed_at: r.get(2),
            status: r.get(3),
            fulfillment_status: fulfillment,
            total_paise: r.get(6),
            payment: payment.to_string(),
            shipment,
            first_image,
            thumbnails,
            first_title: mine.first().map(|l| l.get(1)),
            product_count: distinct.len() as i64,
            open_request: open.contains(&id),
        });
    }
    Ok(out)
}

/// `shopperPayment`: the stored status first; the latest gateway attempt (provider, status) tells
/// unpaid orders apart.
pub(crate) fn shopper_payment(payment_status: &str, checkout_paid: bool, method: Option<&str>, latest: Option<(&str, &str)>) -> &'static str {
    match payment_status {
        "refunded" => "refunded",
        "partially_refunded" => "partly_refunded",
        "paid" | "refund_needed" => "paid",
        "partially_paid" if checkout_paid => "paid",
        _ => {
            let status = latest.map(|p| p.1);
            let provider = latest.map(|p| p.0).or(method);
            match status {
                Some("refunded") => "refunded",
                Some("captured") => "paid",
                Some("failed") => "failed",
                _ if provider == Some("cod") => "cod",
                _ => "pending",
            }
        }
    }
}

/// `shipmentState`: the latest courier shipment's status, else the order's own fulfilment status.
pub(crate) fn shipment_state(fulfillment: &str, ship: Option<&str>) -> String {
    if fulfillment == "delivered" {
        "delivered".to_string()
    } else if ship == Some("lost") {
        "in_transit".to_string()
    } else if let Some(s) = ship {
        s.to_string()
    } else {
        match fulfillment {
            "fulfilled" => "created",
            "shipped" => "in_transit",
            "partially_delivered" => "delivered",
            "returned" => "rto",
            _ => "unfulfilled",
        }
        .to_string()
    }
}

/// What the store row gives the page.
pub struct StoreBits<'a> {
    pub preferences: &'a Json,
    pub installed: &'a [String],
}

/// The Orders page's data for the signed-in shopper, or why Next draws it.
pub async fn load(tx: &Tx<'_>, shopper: Option<&CustomerData>, store: &StoreBits<'_>, theme: &Json, query: &str) -> Result<Result<View, &'static str>, AnyErr> {
    let Some(me) = shopper else { return Ok(Err("account:signed-out")) };
    // The Loyalty points app: its nav entry (`SignedInLayout`) and points card (`OrdersPage`).
    let (points_nav, loyalty) = if store.installed.iter().any(|a| a == "loyalty") {
        let raw = tx.query("select apps -> 'settings' -> 'loyalty' from store where id = $1", &[&tx.store]).await?;
        let raw: Option<Json> = raw.first().and_then(|r| r.get(0));
        let s = loyalty::settings(raw.as_ref());
        match loyalty::status(tx, me.id, &s).await? {
            Ok(card) => (s.account, card),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        (false, None)
    };
    let branding = match frame::look_branding(store.preferences, theme) {
        Ok(b) => b,
        Err(why) => return Ok(Err(why)),
    };
    let tz_rows = tx.query("select timezone from store where id = $1", &[&tx.store]).await?;
    let tz_name: String = tz_rows.first().map(|r| r.get(0)).unwrap_or_else(|| "Asia/Kolkata".to_string());
    let Ok(time_zone) = tz_name.parse::<Tz>() else { return Ok(Err("account:time-zone")) };
    let orders = orders(tx, me.id).await?;
    // "Leave review" on a delivered order while the Reviews app is on, until the shopper has
    // reviewed as many of its products as it holds.
    let mut reviewable = HashSet::new();
    if store.installed.iter().any(|a| a == "reviews") {
        let delivered: Vec<Uuid> = orders.iter().filter(|o| o.shipment == "delivered").filter_map(|o| Uuid::parse_str(&o.id).ok()).collect();
        if !delivered.is_empty() {
            let mut written: HashMap<Uuid, i64> = HashMap::new();
            for r in tx.query("select distinct order_id, product_id from review where customer_id = $1 and order_id = any($2)", &[&me.id, &delivered]).await? {
                *written.entry(r.get(0)).or_default() += 1;
            }
            for o in orders.iter().filter(|o| o.shipment == "delivered") {
                let n = Uuid::parse_str(&o.id).ok().and_then(|id| written.get(&id).copied()).unwrap_or(0);
                if n < o.product_count {
                    reviewable.insert(o.id.clone());
                }
            }
        }
    }
    let credit_paise = crate::actions::checkout::store_credit::spendable(&crate::actions::db::WTx::over(tx.client(), tx.store), me.id).await?;
    let email = me.email.clone().or_else(|| me.phone.clone()).unwrap_or_default();
    Ok(Ok(View {
        style: frame::branding_style(&branding),
        email,
        name: me.name.clone(),
        completed_tab: tab_completed(query),
        time_zone,
        credit_paise,
        orders,
        reviewable,
        points_nav,
        loyalty,
    }))
}
