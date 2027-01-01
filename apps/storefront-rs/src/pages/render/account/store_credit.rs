//! The account's Store credit page (`/account/store-credit`) on a Blocks theme: React's
//! `StoreCreditPage` (`app/-s/[storeId]/account/(signed-in)/store-credit/page.tsx`:
//! `AccountPageHead` and `StoreCreditHistory`) inside its layout's `MainAccount`, byte-equal with
//! its server render on `testdata/account_store_credit_cases.json`
//! (`tools/page_parity/gen_account_store_credit.tsx`). Read-only: nothing on it posts.
//!
//! Drawn from one JSON input in the shape of a parity case (the shopper, the query, the time
//! zone and `shopperStoreCredit`'s answer); `load` reads it for the `wc_customer` session's
//! shopper.
//!
//! Hands back (`x-plain-skip-reason`): `store-credit:signed-out` (Next redirects to sign in),
//! `:liquid`, `:staff`, `:template` (as the Orders page), `:show` (a `?show=` JavaScript's
//! `Number` may read another way than plain digits), `:time-zone`, `:branding`, `:theme-colour`.

use super::super::main_product::html::{esc, store_money};
use super::{account_date, frame, icon, nav_for, ACCOUNT_INTRO, ACCOUNT_LINK, CK_CARD, CK_LIFT, HEADING};
use crate::pages::data::customer::CustomerData;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use chrono::{DateTime, Duration, Utc};
use chrono_tz::Tz;
use serde_json::{json, Value as Json};
use uuid::Uuid;

/// `ACCOUNT_HISTORY_PAGE` and `MAX_SHOWN` (`lib/account-history.ts`).
const PAGE: i64 = 10;
const MAX_SHOWN: i64 = 199;

const ACCOUNT_CARD: &str = "flex flex-col gap-4 p-5 sm:p-6";
const ROWS: &str = "flex flex-col divide-y divide-ck-line";
const ROW: &str = "flex min-h-14 items-center justify-between gap-3 py-3";

fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

/// `shownFrom(param)` for a value of plain digits (else `None`: Rust hands back); a missing one
/// is one page.
pub fn shown_from(raw: Option<&str>) -> Option<i64> {
    let Some(raw) = raw else { return Some(PAGE) };
    if raw.is_empty() {
        // `Number('')` is 0: one page.
        return Some(PAGE);
    }
    if raw.len() > 9 || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n: i64 = raw.parse().ok()?;
    Some(if n < PAGE { PAGE } else { n.min(MAX_SHOWN) })
}

/// `describeStoreCredit`.
fn describe(e: &Json) -> String {
    let order = e.get("orderNumber").and_then(Json::as_i64).filter(|n| *n != 0);
    let amount = e.get("amountPaise").and_then(Json::as_i64).unwrap_or(0);
    match s(e, "kind").unwrap_or("") {
        "payment" => order.map_or("Used on an order".into(), |n| format!("Used on order #{n}")),
        "refund" => order.map_or("Refund".into(), |n| format!("Refund for order #{n}")),
        "release" => order.map_or("Returned from an unpaid order".into(), |n| format!("Returned: order #{n} was not paid")),
        "expiry" => "Expired".into(),
        "loyalty" if amount > 0 => "Loyalty points".into(),
        "loyalty" => "Loyalty points taken back".into(),
        _ if amount > 0 => "Added by the store".into(),
        _ => "Removed by the store".into(),
    }
}

/// `formatAccountDate(`${day}T12:00:00Z`, 'UTC')`.
fn last_day(day: &str) -> Option<String> {
    let d = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    Some(account_date(d.and_hms_opt(12, 0, 0)?.and_utc(), chrono_tz::UTC))
}

/// The page inside the layout's `<main>`.
pub fn main_html(input: &Json, style: &str) -> Result<String, &'static str> {
    let tz: Tz = s(input, "timeZone").unwrap_or("Asia/Kolkata").parse().map_err(|_| "store-credit:time-zone")?;
    let shown = shown_from(input["query"].get("show").and_then(|v| match v {
        Json::Array(a) => a.first().and_then(Json::as_str),
        v => v.as_str(),
    }))
    .ok_or("store-credit:show")?;
    let credit = &input["credit"];
    let entries = credit["entries"].as_array().map_or(&[][..], Vec::as_slice);
    let more = entries.len() as i64 > shown && shown < MAX_SHOWN;
    let mut rows = String::new();
    for e in entries.iter().take(shown as usize) {
        let at = e.get("createdAt").and_then(Json::as_str).and_then(|a| DateTime::parse_from_rfc3339(a).ok()).ok_or("store-credit:date")?;
        let until = match s(e, "expiresOn") {
            Some(d) => format!("<!-- --> · use by {}", last_day(d).ok_or("store-credit:date")?),
            None => String::new(),
        };
        let amount = e.get("amountPaise").and_then(Json::as_i64).unwrap_or(0);
        rows.push_str(&format!(
            "<li class=\"{ROW}\"><span class=\"flex min-w-0 flex-col gap-0.5\"><span class=\"text-[0.9375rem] text-ck-ink\">{}</span><span class=\"text-[0.8125rem] text-ck-muted\">{}{until}</span></span><span class=\"shrink-0 text-[0.9375rem] font-semibold tabular-nums {}\">{}{}</span></li>",
            esc(&describe(e)),
            account_date(at.with_timezone(&Utc), tz),
            if amount > 0 { "text-ck-success" } else { "text-ck-ink" },
            if amount > 0 { "+" } else { "−" },
            esc(&store_money(amount.abs(), None))
        ));
    }
    let list = if entries.is_empty() {
        format!("<p class=\"{ACCOUNT_INTRO} py-2\">No store credit yet. A refund or credit from the store shows up here.</p>")
    } else {
        format!("<ul class=\"{ROWS}\">{rows}</ul>")
    };
    let older = if more { format!("<a class=\"{ACCOUNT_LINK} self-start\" href=\"?show={}\">Show older</a>", (shown + PAGE).min(MAX_SHOWN)) } else { String::new() };
    let page = format!(
        "<header class=\"mb-5! flex flex-col gap-3 sm:mb-6! sm:flex-row sm:items-end sm:justify-between\"><div class=\"flex min-w-0 flex-col gap-1.5\"><h1 class=\"{HEADING} text-[1.75rem]! leading-[1.15]! font-bold!\">Store credit</h1></div></header><div class=\"flex max-w-[40rem] flex-col gap-4\"><section class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_CARD} gap-2!\" aria-labelledby=\"credit-balance\"><div class=\"flex items-center gap-3\"><span class=\"grid size-10 shrink-0 place-items-center rounded-full bg-ck-accent-soft text-ck-accent\">{}</span><p id=\"credit-balance\" class=\"text-[0.875rem] font-medium text-ck-muted\">Your balance</p></div><p class=\"text-[2rem] font-bold leading-tight tabular-nums text-ck-ink\">{}</p><p class=\"{ACCOUNT_INTRO}\">Store credit is used at checkout when you are signed in. You can turn it off there.</p></section><section class=\"{CK_CARD} {CK_LIFT} {ACCOUNT_CARD} gap-1!\" aria-labelledby=\"credit-history\"><h2 id=\"credit-history\" class=\"{HEADING} text-[1.0625rem]! leading-snug! font-semibold!\">History</h2>{list}{older}</section></div>",
        icon("gift", "size-5"),
        esc(&store_money(credit["balancePaise"].as_i64().unwrap_or(0), None))
    );
    let me = &input["me"];
    let email = s(me, "email").or(s(me, "phone")).unwrap_or("");
    let nav = nav_for(email, s(me, "name"), input["loyalty"]["account"] == true, "/account/store-credit");
    Ok(super::frame_html(style, &nav, &page))
}

/// `dayKey(new Date(expiresAt - 1 ms), timeZone)` (`storeCreditLastDay`).
fn last_day_key(expires: DateTime<Utc>, tz: Tz) -> String {
    (expires - Duration::milliseconds(1)).with_timezone(&tz).format("%Y-%m-%d").to_string()
}

/// The page's input for the signed-in shopper, or why Next draws it.
pub async fn load(tx: &Tx<'_>, shopper: Option<&CustomerData>, query: &str, store: &super::StoreBits<'_>, theme: &Json) -> Result<Result<(Json, String), &'static str>, AnyErr> {
    let Some(me) = shopper else { return Ok(Err("store-credit:signed-out")) };
    // `searchParams.show`: the first of a repeated key.
    let mut show: Vec<String> = vec![];
    for (k, v) in form_urlencoded::parse(query.trim_start_matches('?').as_bytes()) {
        if k == "show" {
            show.push(v.into_owned());
        }
    }
    let Some(shown) = shown_from(show.first().map(String::as_str)) else { return Ok(Err("store-credit:show")) };
    let tz_name: String = tx.query("select timezone from store where id = $1", &[&tx.store]).await?.first().map(|r| r.get(0)).unwrap_or_else(|| "Asia/Kolkata".into());
    // `storeTimeZone` (the page) and `storeCreditTimeZone` (the lines' last day) read it alike
    // unless it is empty.
    let Ok(tz) = tz_name.parse::<Tz>() else { return Ok(Err("store-credit:time-zone")) };
    let balance = crate::actions::checkout::store_credit::spendable(&crate::actions::db::WTx::over(tx.client(), tx.store), me.id).await?;
    let rows = tx
        .query(
            "select e.id, e.amount_paise::int8, e.kind, o.number::int8, e.expires_at, e.created_at from store_credit_entry e \
             left join \"order\" o on o.id = e.order_id where e.customer_id = $1 order by e.created_at desc, e.id desc limit $2",
            &[&me.id, &(shown + 1)],
        )
        .await?;
    let entries: Vec<Json> = rows
        .iter()
        .map(|r| {
            let expires: Option<DateTime<Utc>> = r.get(4);
            json!({
                "id": r.get::<_, Uuid>(0).to_string(),
                "amountPaise": r.get::<_, i64>(1),
                "kind": r.get::<_, String>(2),
                "orderNumber": r.get::<_, Option<i64>>(3),
                "createdAt": r.get::<_, DateTime<Utc>>(5).to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                "expiresOn": expires.map(|e| last_day_key(e, tz)),
            })
        })
        .collect();
    let branding = match frame::look_branding(store.preferences, theme) {
        Ok(b) => b,
        Err(why) => return Ok(Err(if why == "account:branding" { "store-credit:branding" } else { "store-credit:theme-colour" })),
    };
    let points_nav = if store.installed.iter().any(|a| a == "loyalty") {
        let raw = tx.query("select apps -> 'settings' -> 'loyalty' from store where id = $1", &[&tx.store]).await?;
        let raw: Option<Json> = raw.first().and_then(|r| r.get(0));
        super::loyalty::settings(raw.as_ref()).account
    } else {
        false
    };
    let input = json!({
        "query": { "show": show.first() },
        "me": { "id": me.id.to_string(), "email": me.email, "name": me.name, "phone": me.phone },
        "timeZone": tz_name,
        "credit": { "balancePaise": balance, "entries": entries },
        "loyalty": { "account": points_nav },
    });
    Ok(Ok((input, frame::branding_style(&branding))))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("testdata/account_store_credit_cases.json");
    const REACT_ACTION: &str = "action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\"";

    #[test]
    fn store_credit_page_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() >= 10);
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let style = frame::branding_style(&frame::branding_of(Some(&c["branding"])).unwrap());
            let html = c["html"].as_str().unwrap();
            let html = html.find("<script>addEventListener(\"submit\"").map_or(html, |at| &html[..at]);
            let want = html.replace(REACT_ACTION, &format!("action=\"{}\" method=\"post\"", super::super::SIGN_OUT_ACTION));
            // A `?show=` JavaScript's `Number` reads another way is Next's.
            if name == "show-junk" {
                assert_eq!(main_html(c, &style), Err("store-credit:show"));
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
    fn show_reads_as_shown_from() {
        assert_eq!(shown_from(None), Some(10));
        assert_eq!(shown_from(Some("")), Some(10));
        assert_eq!(shown_from(Some("3")), Some(10));
        assert_eq!(shown_from(Some("20")), Some(20));
        assert_eq!(shown_from(Some("0020")), Some(20));
        assert_eq!(shown_from(Some("500")), Some(199));
        // JavaScript's `Number` reads these its own way: Next draws them.
        for odd in ["lots", " 20", "20.5", "1e2", "0x14", "-5", "1234567890"] {
            assert_eq!(shown_from(Some(odd)), None, "{odd}");
        }
    }

    #[test]
    fn last_day_is_the_store_day_before_the_end() {
        let ist: Tz = "Asia/Kolkata".parse().unwrap();
        let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
        // Ends at IST midnight starting 1 Apr: the last day is 31 Mar.
        assert_eq!(last_day_key(at("2027-03-31T18:30:00Z"), ist), "2027-03-31");
        assert_eq!(last_day_key(at("2027-03-31T18:30:00.001Z"), ist), "2027-04-01");
    }
    /// The real-data check (`ACCT_DB_CHECK=<dir>`, `<dir>/credit.json`: `[{storeId, customerId,
    /// email, name, phone, query}]`, `DATABASE_URL` on a throwaway local copy): writes
    /// `<dir>/rust-credit.json`. Skipped without the variable.
    #[test]
    fn db_check() {
        let Ok(dir) = std::env::var("ACCT_DB_CHECK") else { return };
        let Ok(text) = std::fs::read_to_string(format!("{dir}/credit.json")) else { return };
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
        assert!(url.contains("@localhost:") || url.contains("@127.0.0.1:"), "local database only");
        let rows: Vec<Json> = serde_json::from_str(&text).unwrap();
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let mgr = deadpool_postgres::Manager::from_config(
                url.parse::<tokio_postgres::Config>().unwrap(),
                tokio_postgres::NoTls,
                deadpool_postgres::ManagerConfig { recycling_method: deadpool_postgres::RecyclingMethod::Fast },
            );
            let pool = deadpool_postgres::Pool::builder(mgr).max_size(1).build().unwrap();
            let client = pool.get().await.unwrap();
            let mut out = vec![];
            for o in &rows {
                let store = Uuid::parse_str(o["storeId"].as_str().unwrap()).unwrap();
                let tx = Tx::begin(&client, store, None).await.unwrap();
                let row = tx.query("select preferences, apps from store where id = $1", &[&store]).await.unwrap();
                let prefs: Json = row[0].get::<_, Option<Json>>(0).unwrap_or(Json::Null);
                let apps: Option<Json> = row[0].get(1);
                let installed = crate::pages::render::islands::Apps::parse(apps.as_ref()).installed.clone();
                let theme: Json = tx.query("select settings from theme where role = 'main' limit 1", &[]).await.unwrap().first().and_then(|r| r.get::<_, Option<Json>>(0)).unwrap_or(Json::Null);
                let me = CustomerData {
                    id: Uuid::parse_str(o["customerId"].as_str().unwrap()).unwrap(),
                    email: o["email"].as_str().map(str::to_string),
                    name: o["name"].as_str().map(str::to_string),
                    phone: o["phone"].as_str().map(str::to_string),
                    accepts_marketing: false,
                    tags: vec![],
                    orders_count: 0,
                    total_spent: 0,
                    default_address: None,
                    addresses_count: 0,
                    orders: vec![],
                };
                let bits = super::super::StoreBits { preferences: &prefs, installed: &installed };
                let got = load(&tx, Some(&me), o["query"].as_str().unwrap_or(""), &bits, &theme).await.unwrap();
                tx.end().await;
                out.push(match got {
                    Ok((input, style)) => json!({ "customerId": o["customerId"], "input": input, "html": main_html(&input, &style).ok() }),
                    Err(why) => json!({ "customerId": o["customerId"], "reason": why }),
                });
            }
            std::fs::write(format!("{dir}/rust-credit.json"), serde_json::to_string_pretty(&out).unwrap()).unwrap();
        });
    }

}
