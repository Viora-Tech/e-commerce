//! The account's Points page (`/account/points`, Loyalty points app) on a Blocks theme: React's
//! `PointsPage` (`app/-s/[storeId]/account/(signed-in)/points/page.tsx`: `AccountPageHead`,
//! `PointsHistory`, `PointsEarnWays` and `BirthdayForm`) inside its layout's `MainAccount`,
//! byte-equal with its server render on `testdata/account_points_cases.json`
//! (`tools/page_parity/gen_account_points.tsx`).
//!
//! Only for a shopper outside the program (`canUseProgram` false: an excluded tag, or the program
//! paused and not a test account): for one inside it React draws the Loyalty v2 cards
//! (`PointsLoyalty`: client blocks from `@commerce/blocks/loyalty`, and the page makes the member
//! row and counts the visit), which Rust does not draw, so it hands back `points:member`.
//!
//! The birthday card's form keeps React's markup (no `action`); the page script (`script`) posts it
//! to `/theme-actions/birthday-save` (JSON, same origin), which runs `saveBirthdayAction`'s work
//! (`setCustomerBirthday(…, 'shopper')`) for the session's shopper, then reloads the page as React's
//! `revalidatePath` redraws it. React's own checks and words: an empty field is "Pick your
//! birthday." before any round trip; the action's `invalid` the same words, anything else "Could
//! not save. Try again.".
//!
//! Hands back (`x-plain-skip-reason`): `points:signed-out` (Next redirects to sign in), `:off`
//! (the app missing or its account page off: Next's 404), `:member`, `:liquid`, `:staff`,
//! `:template` (as the Orders page), `:show` (a `?show=` JavaScript reads another way),
//! `:time-zone`, `:birthday` (a saved birthday not `MM-DD`), `:date`, `:branding`,
//! `:theme-colour`.

use super::super::main_product::html::{esc, store_money};
use super::addresses::{js, CK_INPUT, CK_LABEL};
use super::loyalty::{self, en_in, CreditLine, LedgerLine, POINT_PAISE};
use super::store_credit::shown_from;
use super::{account_date, frame, icon, nav_for, ACCOUNT_INTRO, ACCOUNT_LINK, CK_BUTTON_PRIMARY, CK_CARD, CK_LIFT, HEADING};
use crate::actions::db::WTx;
use crate::pages::data::customer::CustomerData;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use serde_json::{json, Value as Json};
use std::collections::BTreeMap;
use uuid::Uuid;

/// `ACCOUNT_HISTORY_PAGE` and `MAX_SHOWN` (`lib/account-history.ts`).
const PAGE: i64 = 10;
const MAX_SHOWN: i64 = 199;
const DAY_MS: i64 = 86_400_000;

/// Where the birthday card posts (`app/-s/[storeId]/theme-actions/[action]/route.ts`).
pub const BIRTHDAY_ACTION: &str = "/theme-actions/birthday-save";

const ACCOUNT_CARD: &str = "flex flex-col gap-4 p-5 sm:p-6";
const CARD_TITLE: &str = "text-[1.0625rem]! leading-snug! font-semibold!";
const ROWS: &str = "flex flex-col divide-y divide-ck-line";
const ROW: &str = "flex min-h-14 items-center justify-between gap-3 py-3";
const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

/// `loyaltyAccountContent.points`.
fn points_words(n: i64) -> String {
    format!("{} {}", en_in(n), if n == 1 { "point" } else { "points" })
}

/// `describePoints`.
fn describe(e: &Json) -> String {
    let order = e.get("orderNumber").and_then(Json::as_i64).filter(|n| *n != 0);
    let points = e.get("points").and_then(Json::as_i64).unwrap_or(0);
    match s(e, "source").unwrap_or("") {
        "order" => order.map_or("An order".into(), |n| format!("Order #{n}")),
        "reversal" => order.map_or("Taken back".into(), |n| format!("Taken back: order #{n}")),
        "adjustment" if points < 0 => "Removed by the store".into(),
        "review" => "Thanks for your review".into(),
        "birthday" => "Happy birthday".into(),
        "adjustment" | "import" => "From the store".into(),
        "rule" => "Bonus points".into(),
        "redemption" => "Spent on a reward".into(),
        "redemption_refund" => "Reward cancelled: points back".into(),
        "referral" => "Referral reward".into(),
        "expiry" => "Ran out".into(),
        "reset" => "Reset by the store".into(),
        // `copy.sources[source]` of a source it has no words for: nothing.
        _ => String::new(),
    }
}

/// `formatAccountDate(`${day}T12:00:00Z`, 'UTC')`.
fn last_day(day: &str) -> Option<String> {
    let d = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    Some(account_date(d.and_hms_opt(12, 0, 0)?.and_utc(), chrono_tz::UTC))
}

fn at(e: &Json, k: &str) -> Option<DateTime<Utc>> {
    s(e, k).and_then(|a| DateTime::parse_from_rfc3339(a).ok()).map(|d| d.with_timezone(&Utc))
}

/// `birthdayLabel`: "12 March" for a saved `MM-DD` (None: not that shape, Next draws it).
fn birthday_label(mmdd: &str) -> Option<String> {
    let (m, d) = mmdd.split_once('-')?;
    if m.len() != 2 || d.len() != 2 || !m.bytes().chain(d.bytes()).all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (m, d): (usize, u32) = (m.parse().ok()?, d.parse().ok()?);
    let month = MONTHS.get(m.checked_sub(1)?)?;
    Some(format!("{d} {month}"))
}

/// `lineDay`.
fn line_day(e: &Json, tz: Tz) -> Option<String> {
    match s(e, "status") {
        Some("pending") => Some(format!("On the way · lands {}", account_date(at(e, "availableAt")?, tz))),
        Some("cancelled") => Some("Not given: the order was cancelled or returned".into()),
        _ => {
            let day = account_date(at(e, "createdAt")?, tz);
            Some(match s(e, "expiresOn") {
                Some(d) => format!("{day} · use by {}", last_day(d)?),
                None => day,
            })
        }
    }
}

fn title(class: &str, id: &str, words: &str) -> String {
    format!("<h2 id=\"{id}\" class=\"{HEADING} {class}\">{words}</h2>")
}

/// The page inside the layout's `<main>`.
pub fn main_html(input: &Json, style: &str) -> Result<String, &'static str> {
    let tz: Tz = s(input, "timeZone").unwrap_or("Asia/Kolkata").parse().map_err(|_| "points:time-zone")?;
    let shown = shown_from(input["query"].get("show").and_then(|v| match v {
        Json::Array(a) => a.first().and_then(Json::as_str),
        v => v.as_str(),
    }))
    .ok_or("points:show")?;
    let p = &input["points"];
    let settings = &input["loyalty"]["settings"];
    let num = |v: &Json, k: &str| v.get(k).and_then(Json::as_i64).unwrap_or(0);
    let points = num(p, "points");
    let entries = p["entries"].as_array().map_or(&[][..], Vec::as_slice);
    let more = entries.len() as i64 > shown && shown < MAX_SHOWN;

    // `PointsHistory`: the card.
    let mut card = format!(
        "<section class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_CARD} gap-2!\" aria-labelledby=\"points-balance\"><div class=\"flex items-center gap-3\"><span class=\"grid size-10 shrink-0 place-items-center rounded-full bg-ck-accent-soft text-ck-accent\">{}</span><p id=\"points-balance\" class=\"text-[0.875rem] font-medium text-ck-muted\">Your points</p></div><p class=\"text-[2rem] font-bold leading-tight tabular-nums text-ck-ink\">{}</p><p class=\"text-[0.9375rem] text-ck-ink\">Worth {} off your next order</p>",
        icon("gift", "size-5"),
        points_words(points),
        esc(&store_money(points * POINT_PAISE, None))
    );
    if let Some(soon) = p.get("expiringSoon").filter(|v| v.is_object()) {
        card.push_str(&format!(
            "<p class=\"text-[0.875rem] font-medium text-ck-danger\">{} run out after {}</p>",
            points_words(num(soon, "points")),
            last_day(s(soon, "lastDay").unwrap_or("")).ok_or("points:date")?
        ));
    }
    let pending = num(p, "pendingPoints");
    if pending > 0 {
        card.push_str(&format!("<p class=\"text-[0.875rem] text-ck-muted\">{} on the way, after the return window of a delivered order</p>", points_words(pending)));
    }
    let birthday = s(p, "birthday").filter(|b| !b.is_empty());
    if let Some(b) = birthday {
        card.push_str(&format!(
            "<p class=\"text-[0.875rem] text-ck-muted\">Birthday: {}<!-- --> · <!-- -->To change it, ask the store.</p>",
            birthday_label(b).ok_or("points:birthday")?
        ));
    }
    card.push_str(&format!("<p class=\"{ACCOUNT_INTRO}\">Points sit in your store credit. At checkout, keep Store credit ticked and they come off the order.</p></section>"));

    // The history.
    let mut rows = String::new();
    for e in entries.iter().take(shown as usize) {
        let n = num(e, "points");
        let cancelled = s(e, "status") == Some("cancelled");
        rows.push_str(&format!(
            "<li class=\"{ROW}\"><span class=\"flex min-w-0 flex-col gap-0.5\"><span class=\"text-[0.9375rem] text-ck-ink\">{}</span><span class=\"text-[0.8125rem] text-ck-muted\">{}</span></span><span class=\"shrink-0 text-[0.9375rem] font-semibold tabular-nums {}\">{}<!-- -->{}</span></li>",
            esc(&describe(e)),
            esc(&line_day(e, tz).ok_or("points:date")?),
            if cancelled { "text-ck-muted line-through" } else if n > 0 { "text-ck-success" } else { "text-ck-ink" },
            if n > 0 { "+" } else { "−" },
            n.abs()
        ));
    }
    let list = if entries.is_empty() {
        format!("<p class=\"{ACCOUNT_INTRO} py-2\">No points yet. You earn them on delivered orders.</p>")
    } else {
        format!("<ul class=\"{ROWS}\">{rows}</ul>")
    };
    let older = if more { format!("<a class=\"{ACCOUNT_LINK} self-start\" href=\"?show={}\">Show older</a>", (shown + PAGE).min(MAX_SHOWN)) } else { String::new() };
    let history = format!("<section class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_CARD} gap-1!\" aria-labelledby=\"points-history\">{}{list}{older}</section>", title(CARD_TITLE, "points-history", "History"));

    // `PointsEarnWays` (the shopper is outside the program: no v2 cards).
    let per100 = num(settings, "pointsPer100");
    let review = num(settings, "reviewPoints");
    let bday = num(settings, "birthdayPoints");
    let expiry = num(settings, "expiryMonths");
    let mut ways = String::new();
    if per100 > 0 {
        ways.push_str(&format!("<li>{} for every ₹100 you spend, once the order is delivered and the return window is over</li>", points_words(per100)));
    }
    if review > 0 {
        ways.push_str(&format!("<li>{} for a review of a product you bought</li>", points_words(review)));
    }
    if bday > 0 {
        ways.push_str(&format!("<li>{} on your birthday, every year</li>", points_words(bday)));
    }
    let earn = if ways.is_empty() {
        String::new()
    } else {
        format!(
            "<section class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_CARD} max-w-[40rem] gap-2!\" aria-labelledby=\"points-earn\">{}<ul class=\"flex list-disc flex-col gap-1 pl-5 text-[0.9375rem] text-ck-ink\">{ways}</ul>{}</section>",
            title(CARD_TITLE, "points-earn", "How you earn points"),
            if expiry > 0 { format!("<p class=\"{ACCOUNT_INTRO}\">Points run out {expiry} {} after you get them.</p>", if expiry == 1 { "month" } else { "months" }) } else { String::new() }
        )
    };

    // `BirthdayForm`, until the birthday is saved.
    let form = if birthday.is_none() && bday > 0 {
        format!(
            "<div class=\"max-w-[40rem]\"><section class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_CARD}\" aria-labelledby=\"points-birthday\"><div class=\"flex flex-col gap-1\">{}<p class=\"{ACCOUNT_INTRO}\">Add your birthday and get {} on the day, every year.</p></div><form class=\"flex flex-col gap-3\"><label for=\"points-birthday-date\" class=\"{CK_LABEL}\">Birthday</label><input id=\"points-birthday-date\" type=\"date\" class=\"{CK_INPUT}\" value=\"\"/><button type=\"submit\" class=\"{CK_BUTTON_PRIMARY}\">Save birthday{}</button></form></section></div>",
            title(CARD_TITLE, "points-birthday", "Your birthday"),
            points_words(bday),
            icon("arrow", "size-4")
        )
    } else {
        String::new()
    };

    let page = format!(
        "<header class=\"mb-5! flex flex-col gap-3 sm:mb-6! sm:flex-row sm:items-end sm:justify-between\"><div class=\"flex min-w-0 flex-col gap-1.5\"><h1 class=\"{HEADING} text-[1.75rem]! leading-[1.15]! font-bold!\">Points</h1></div></header><div class=\"flex flex-col gap-4\"><div class=\"flex max-w-[40rem] flex-col gap-4\">{card}{history}</div>{earn}{form}</div>"
    );
    let me = &input["me"];
    let email = s(me, "email").or(s(me, "phone")).unwrap_or("");
    // The nav always shows Points here: the page exists only while it does.
    let nav = nav_for(email, s(me, "name"), true, "/account/points");
    Ok(super::frame_html(style, &nav, &page))
}

/// What React's `BirthdayForm` state does, without React: the empty-field check, the pending
/// button (`AccountSubmit`), the error line and, once saved, the page again. `P` = the pending
/// button's inside, `U` = where it posts.
pub fn script(input: &Json) -> Option<String> {
    let p = &input["points"];
    let shows = s(p, "birthday").is_none_or(str::is_empty) && input["loyalty"]["settings"]["birthdayPoints"].as_i64().unwrap_or(0) > 0;
    if !shows {
        return None;
    }
    let pending = format!("{}Saving", icon("spinner", "size-4 animate-spin motion-reduce:animate-none"));
    Some(format!("(function(){{var P={},U={};{}}})()", js(&Json::from(pending)), js(&Json::from(BIRTHDAY_ACTION)), BIRTHDAY_JS))
}

const BIRTHDAY_JS: &str = r#"var d=document,sec=d.querySelector('section[aria-labelledby="points-birthday"]');if(!sec)return;var form=sec.querySelector('form'),inp=d.getElementById('points-birthday-date'),btn=form.querySelector('button[type=submit]'),rest=btn.innerHTML;
var say=function(t){var p=form.querySelector('p[role=alert]');if(!t){if(p)p.remove();inp.removeAttribute('aria-invalid');return}if(!p){p=d.createElement('p');p.className='flex items-start gap-2 text-[0.8125rem] leading-snug text-ck-danger';p.setAttribute('role','alert');form.insertBefore(p,btn)}p.textContent=t;inp.setAttribute('aria-invalid','true')};
var busy=function(on){btn.disabled=on;if(on){btn.setAttribute('aria-busy','true');btn.innerHTML=P}else{btn.removeAttribute('aria-busy');btn.innerHTML=rest}};
form.addEventListener('submit',function(e){e.preventDefault();if(!inp.value){say('Pick your birthday.');return}say(null);busy(true);
 fetch(U,{method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:'birthday='+encodeURIComponent(inp.value),credentials:'same-origin'}).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(j){if(j.ok){location.reload();return}if(j.location){location.assign(j.location);return}busy(false);say(j.reason==='invalid'?'Pick your birthday.':'Could not save. Try again.')}).catch(function(){busy(false);say('Could not save. Try again.')})});"#;

/// `dayKey(new Date(expiresAt - 1 ms), timeZone)` (`storeCreditLastDay`).
fn last_day_key(expires_ms: i64, tz: Tz) -> String {
    DateTime::<Utc>::from_timestamp_millis(expires_ms - 1).map(|d| d.with_timezone(&tz).format("%Y-%m-%d").to_string()).unwrap_or_default()
}

/// `pointsSummary(ctx, customer)` (30 days for "soon"): the points and the soonest to run out
/// (points, last day).
pub fn summary(credit: &[CreditLine], spendable: i64, ledger: &[LedgerLine], now_ms: i64, tz: Tz) -> (i64, Option<(i64, String)>) {
    let soon_by = now_ms + 30 * DAY_MS;
    // `backedPointsSummary`.
    let loyalty_ids: Vec<Uuid> = credit.iter().filter(|l| l.kind == "loyalty" && l.amount > 0).map(|l| l.id).collect();
    let lots: Vec<(Uuid, i64, i64)> = loyalty::open_lots(credit).into_iter().filter(|l| loyalty_ids.contains(&l.0) && l.1 > now_ms).collect();
    let backed = loyalty::backed_points(credit, spendable, now_ms);
    let mut soon: Vec<&(Uuid, i64, i64)> = lots.iter().filter(|l| l.1 <= soon_by).collect();
    soon.sort_by_key(|l| l.1);
    let backed_soon = match soon.first() {
        Some(first) if backed > 0 => {
            let same: i64 = soon.iter().filter(|l| l.1 == first.1).map(|l| l.2).sum();
            let n = backed.min(same.div_euclid(POINT_PAISE));
            (n > 0).then(|| (n, last_day_key(first.1, tz)))
        }
        _ => None,
    };
    // Plus the ledger-only points.
    let open = loyalty::ledger_lots(ledger, now_ms);
    if open.is_empty() {
        return (backed, backed_soon);
    }
    let points = backed + open.iter().map(|l| l.0).sum::<i64>();
    let mut by_day: BTreeMap<String, i64> = BTreeMap::new();
    for (left, expires) in &open {
        let Some(e) = expires else { continue };
        if *e > soon_by {
            continue;
        }
        *by_day.entry(last_day_key(*e, tz)).or_default() += left;
    }
    if let Some((n, d)) = backed_soon {
        *by_day.entry(d).or_default() += n;
    }
    (points, by_day.into_iter().next().map(|(d, n)| (n, d)))
}

/// The page's input for the signed-in shopper, or why Next draws it.
pub async fn load(tx: &Tx<'_>, shopper: Option<&CustomerData>, query: &str, store: &super::StoreBits<'_>, theme: &Json) -> Result<Result<(Json, String), &'static str>, AnyErr> {
    let Some(me) = shopper else { return Ok(Err("points:signed-out")) };
    if !store.installed.iter().any(|a| a == "loyalty") {
        return Ok(Err("points:off"));
    }
    let raw = tx.query("select apps -> 'settings' -> 'loyalty' from store where id = $1", &[&tx.store]).await?;
    let raw: Option<Json> = raw.first().and_then(|r| r.get(0));
    let settings = loyalty::settings(raw.as_ref());
    if !settings.account {
        return Ok(Err("points:off"));
    }
    let mut show: Vec<String> = vec![];
    for (k, v) in form_urlencoded::parse(query.trim_start_matches('?').as_bytes()) {
        if k == "show" {
            show.push(v.into_owned());
        }
    }
    let Some(shown) = shown_from(show.first().map(String::as_str)) else { return Ok(Err("points:show")) };
    // `canUseProgram`: inside the program React draws the v2 cards.
    let rows = tx.query("select email, tags, anonymised_at is not null or merged_into_id is not null, birthday from customer where id = $1", &[&me.id]).await?;
    let birthday: Option<String> = match rows.first() {
        Some(c) => {
            let gone: bool = c.get(2);
            let email: Option<String> = c.get(0);
            let tags: Vec<String> = c.get(1);
            if !gone && loyalty::open_to(&settings, email.as_deref(), &tags) {
                return Ok(Err("points:member"));
            }
            c.get(3)
        }
        None => None,
    };
    let tz_name: String = tx.query("select timezone from store where id = $1", &[&tx.store]).await?.first().map(|r| r.get(0)).unwrap_or_else(|| "Asia/Kolkata".into());
    let Ok(tz) = tz_name.parse::<Tz>() else { return Ok(Err("points:time-zone")) };

    let now_ms: i64 = tx.query("select floor(extract(epoch from now()) * 1000)::int8", &[]).await?[0].get(0);
    let credit: Vec<CreditLine> = tx
        .query(
            "select id, amount_paise::int8, kind::text, floor(extract(epoch from expires_at) * 1000)::int8, expired_entry_id \
             from store_credit_entry where customer_id = $1 order by id asc",
            &[&me.id],
        )
        .await?
        .iter()
        .map(|r| CreditLine { id: r.get(0), amount: r.get(1), kind: r.get(2), expires_ms: r.get(3), expired_entry: r.get(4) })
        .collect();
    let spendable = crate::actions::checkout::store_credit::spendable(&WTx::over(tx.client(), tx.store), me.id).await?;
    let ledger: Vec<LedgerLine> = tx
        .query(
            "select id::text, points::int8, source::text, earn_key, floor(extract(epoch from created_at) * 1000)::int8, \
               floor(extract(epoch from expires_at) * 1000)::int8 \
             from loyalty_entry where customer_id = $1 and status = 'credited' and store_credit_entry_id is null \
             order by created_at asc, id asc",
            &[&me.id],
        )
        .await?
        .iter()
        .map(|r| LedgerLine { id: r.get(0), points: r.get(1), source: r.get(2), earn_key: r.get(3), created_ms: r.get(4), expires_ms: r.get(5) })
        .collect();
    let pending: i64 = tx.query("select coalesce(sum(points), 0)::int8 from loyalty_entry where customer_id = $1 and status = 'pending'", &[&me.id]).await?[0].get(0);
    let (points, soon) = summary(&credit, spendable, &ledger, now_ms, tz);

    // `pointsHistory(limit = shown + 1)`.
    let history = tx
        .query(
            "select e.id, e.source::text, e.status::text, e.points::int8, o.number::int8, floor(extract(epoch from e.expires_at) * 1000)::int8, e.available_at, e.created_at \
             from loyalty_entry e left join \"order\" o on o.id = e.order_id where e.customer_id = $1 \
             order by e.created_at desc, e.id desc limit $2",
            &[&me.id, &(shown + 1)],
        )
        .await?;
    let iso = |d: DateTime<Utc>| d.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let entries: Vec<Json> = history
        .iter()
        .map(|r| {
            json!({
                "id": r.get::<_, Uuid>(0).to_string(),
                "source": r.get::<_, String>(1),
                "status": r.get::<_, String>(2),
                "points": r.get::<_, i64>(3),
                "orderNumber": r.get::<_, Option<i64>>(4),
                "expiresOn": r.get::<_, Option<i64>>(5).map(|e| last_day_key(e, tz)),
                "availableAt": iso(r.get(6)),
                "createdAt": iso(r.get(7)),
            })
        })
        .collect();
    let branding = match frame::look_branding(store.preferences, theme) {
        Ok(b) => b,
        Err(why) => return Ok(Err(if why == "account:branding" { "points:branding" } else { "points:theme-colour" })),
    };
    let input = json!({
        "query": { "show": show.first() },
        "me": { "id": me.id.to_string(), "email": me.email, "name": me.name, "phone": me.phone },
        "timeZone": tz_name,
        "loyalty": { "account": true, "settings": {
            "pointsPer100": settings.points_per_100,
            "reviewPoints": settings.review_points,
            "birthdayPoints": settings.birthday_points,
            "expiryMonths": settings.expiry_months,
        } },
        "points": {
            "points": points,
            "expiringSoon": soon.map(|(n, d)| json!({ "points": n, "lastDay": d })),
            "pendingPoints": pending,
            "birthday": birthday,
            "entries": entries,
        },
    });
    Ok(Ok((input, frame::branding_style(&branding))))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("testdata/account_points_cases.json");
    const REACT_ACTION: &str = "action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\"";

    #[test]
    fn points_page_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() >= 8);
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let style = frame::branding_style(&frame::branding_of(Some(&c["branding"])).unwrap());
            let html = c["html"].as_str().unwrap();
            let html = html.find("<script>addEventListener(\"submit\"").map_or(html, |at| &html[..at]);
            let want = html.replace(REACT_ACTION, &format!("action=\"{}\" method=\"post\"", super::super::SIGN_OUT_ACTION));
            if name == "show-junk" {
                assert_eq!(main_html(c, &style), Err("points:show"));
                continue;
            }
            let got = main_html(c, &style).unwrap();
            if got != want {
                let at = got.bytes().zip(want.bytes()).take_while(|(x, y)| x == y).count();
                let from = at.saturating_sub(150);
                panic!("{name} differs at {at}:\n rust: {}\nreact: {}", &got[from..(at + 150).min(got.len())], &want[from..(at + 150).min(want.len())]);
            }
        }
    }

    #[test]
    fn birthday_label_reads_mm_dd() {
        assert_eq!(birthday_label("03-12").as_deref(), Some("12 March"));
        assert_eq!(birthday_label("12-01").as_deref(), Some("1 December"));
        assert_eq!(birthday_label("13-01"), None);
        assert_eq!(birthday_label("3-12"), None);
        assert_eq!(birthday_label("March"), None);
    }

    #[test]
    fn script_only_with_the_form() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        for c in &cases {
            let form = c["html"].as_str().unwrap().contains("points-birthday-date");
            assert_eq!(script(c).is_some(), form, "{}", c["name"]);
            if let Some(js) = script(c) {
                assert!(!js.contains("</script"));
            }
        }
    }

    #[test]
    fn open_to_follows_program_open_to() {
        let mut s = loyalty::settings(None);
        assert!(loyalty::open_to(&s, None, &[]));
        s.exclude_tags = vec!["Staff".into()];
        assert!(!loyalty::open_to(&s, Some("a@b.in"), &["staff".into()]));
        s.live = false;
        s.test_emails = vec!["a@b.in".into()];
        assert!(loyalty::open_to(&s, Some(" A@B.in "), &[]));
        assert!(!loyalty::open_to(&s, Some("c@b.in"), &[]));
        assert!(!loyalty::open_to(&s, None, &[]));
    }

    #[test]
    fn summary_adds_ledger_lots_by_day() {
        let ist: Tz = "Asia/Kolkata".parse().unwrap();
        let now = 1_800_000_000_000;
        let id = |n: u128| Uuid::from_u128(n);
        let credit = vec![
            CreditLine { id: id(1), amount: 50_000, kind: "loyalty".into(), expires_ms: Some(now + 5 * DAY_MS), expired_entry: None },
            CreditLine { id: id(2), amount: 20_000, kind: "loyalty".into(), expires_ms: Some(now + 90 * DAY_MS), expired_entry: None },
            CreditLine { id: id(3), amount: -10_000, kind: "payment".into(), expires_ms: None, expired_entry: None },
        ];
        // 700 given, 100 spent from the soonest: 600 left, 400 of them in five days.
        let (points, soon) = summary(&credit, 60_000, &[], now, ist);
        assert_eq!(points, 600);
        assert_eq!(soon.as_ref().map(|s| s.0), Some(400));
        let ledger = vec![LedgerLine { id: "x".into(), points: 7, source: "rule".into(), earn_key: None, created_ms: now - DAY_MS, expires_ms: Some(now + 5 * DAY_MS) }];
        let (points, soon2) = summary(&credit, 60_000, &ledger, now, ist);
        assert_eq!(points, 607);
        assert_eq!(soon2, Some((407, soon.unwrap().1)));
    }
}
