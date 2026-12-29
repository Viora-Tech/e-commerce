//! The Year recap app (`yearRecap.*`, packages/api/src/routers/year-recap.ts over
//! packages/core/src/recap/): its settings, the counts per group and channel, the preview, Send
//! and Cancel.
//! - `yearRecap.state`: `yearRecapState` (install check, `parseYearRecapSettings`), `yearWindow`,
//!   `recapCounts` (`recapYearTotals` + `recapAudience` per channel), `recapSendProblems`,
//!   `recapSendStatus`.
//! - `yearRecap.saveSettings`: `YearRecapSettingsSchema` (zod/year_recap_settings.json), the apps
//!   record under its row lock, `withAppSettings`.
//! - `yearRecap.sampleCustomers` (`recapTopCustomers`), `yearRecap.sendCount` (`recapRecipients`).
//! - `yearRecap.preview`: `sampleRecapCustomer`, `recapFacts` (every query of data.ts, the cover
//!   photos, the ledger-only loyalty points, the code read fresh), `sampleRecapFacts`,
//!   `buildRecapStory`, the two-hour preview token (`signRecapToken`) and `recapUrl` on
//!   `storefrontOriginFor`.
//! - `yearRecap.send` (`queueRecapSend`): CONFLICT when the count moved, PRECONDITION_FAILED with
//!   the problems; one `year_recap_send` row per customer and channel (on conflict nothing). The
//!   worker's `sendRecapBatch` sends them; nothing is sent here.
//! - `yearRecap.cancel` (`cancelRecapSend`).
//!
//! - `yearRecap.sendTest` (`sendRecapTest`, `recapTemplateData`): the recap email to the signed-in
//!   staff member through the store's first email channel (`marketingChannels`), rendered by
//!   `crate::mail` and sent by `mail_sends::marketing_send` (its hand-backs apply).
//!
//! Hands back: a store time zone other than IST or UTC (day maths needs the zone rules); no
//! `SETTINGS_SECRET` (phones, tokens); a stored settings value the zod runner cannot read.
//!
//! Not copied: TS keeps the year totals and facts in a 10-minute in-process cache
//! (`clearRecapCache` on save). Rust reads them fresh each call, in the call's transaction.
use super::writes::record_change;
use super::zparse::{parse_or, safe_parse};
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Datelike, NaiveDate, Timelike, Utc};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

// `write` is `!isReadPath(path)` (approvals): only `preview` reads by its name.
pub const ROUTES: &[(&str, Spec)] = &[
    ("yearRecap.state", spec("marketing.read", true)),
    ("yearRecap.saveSettings", spec("marketing.write", true)),
    ("yearRecap.sampleCustomers", spec("marketing.read", true)),
    ("yearRecap.preview", spec("marketing.read", false)),
    ("yearRecap.sendTest", spec("marketing.send", true)),
    ("yearRecap.sendCount", spec("marketing.send", true)),
    ("yearRecap.send", spec("marketing.send", true)),
    ("yearRecap.cancel", spec("marketing.send", true)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "yearRecap.state" => state(ctx, i).await,
        "yearRecap.saveSettings" => save_settings(ctx, i).await,
        "yearRecap.sampleCustomers" => sample_customers(ctx, i).await,
        "yearRecap.preview" => preview(ctx, i).await,
        "yearRecap.sendTest" => send_test(ctx, i).await,
        "yearRecap.sendCount" => send_count(ctx, i).await,
        "yearRecap.send" => send(ctx, i).await,
        "yearRecap.cancel" => cancel(ctx, i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

const APP_ID: &str = "year-recap";
const DAY_MS: i64 = 86_400_000;
/// `RECAP_PREVIEW_TTL_MS`.
const PREVIEW_TTL_MS: i64 = 2 * 3_600_000;
/// `SEND_HOUR`.
const SEND_HOUR: i64 = 10;

fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

fn at(ms: i64) -> DateTime<Utc> {
    DateTime::from_timestamp_millis(ms).unwrap_or_default()
}

/// ISO text as JS `toISOString` writes it.
fn iso(ms: i64) -> String {
    at(ms).format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn opt_s(v: Option<String>) -> V {
    v.map(V::S).unwrap_or(V::Null)
}

fn opt_i(v: Option<i64>) -> V {
    v.map(V::I).unwrap_or(V::Null)
}

// ---- settings ----------------------------------------------------------------------------------

fn settings_prog() -> &'static Value {
    crate::zprog!("year_recap_settings")
}

/// The parsed settings (`YearRecapSettings`), as zod gives them back.
struct Settings(Value);

impl Settings {
    fn b(&self, k: &str) -> bool {
        self.0.get(k).and_then(Value::as_bool).unwrap_or(false)
    }
    fn s(&self, k: &str) -> String {
        self.0.get(k).and_then(Value::as_str).unwrap_or("").to_string()
    }
    fn year(&self) -> i64 {
        self.0.get("year").and_then(Value::as_i64).unwrap_or(2026)
    }
    fn send_on(&self) -> Option<String> {
        self.0.get("sendOn").and_then(Value::as_str).map(String::from)
    }
    /// `giftFor(settings, orders)`.
    fn gift_for(&self, orders: usize) -> Value {
        let k = if orders == 1 && self.b("oneOrderGiftOn") { "oneOrderGift" } else { "gift" };
        self.0.get(k).cloned().unwrap_or(Value::Null)
    }
    /// `channelsOf`.
    fn channels(&self) -> Vec<&'static str> {
        let mut out = vec![];
        if self.b("email") {
            out.push("email");
        }
        if self.b("whatsapp") {
            out.push("whatsapp");
        }
        out
    }
}

/// `parseYearRecapSettings(raw)`: a bad stored value reads as the defaults.
fn parse_settings(raw: &Value) -> R<Settings> {
    let raw = if raw.is_null() { json!({}) } else { raw.clone() };
    parse_or(settings_prog(), &raw, &json!({})).map(Settings).map_err(|w| back(format!("year recap settings: {w}")))
}

/// `requireApp`: PRECONDITION_FAILED unless installed; the settings.
async fn require_app(ctx: &Ctx<'_>) -> R<Settings> {
    let (installed, entry) = super::kit_batch4::app_entry(ctx, APP_ID).await?;
    if !installed {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install the Year recap app first")));
    }
    parse_settings(&entry)
}

/// `env().settingsSecret`.
fn secret(ctx: &Ctx<'_>) -> R<String> {
    ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))
}

// ---- time ------------------------------------------------------------------------------------

/// A store zone as a fixed offset in ms; zones with rules hand back.
fn offset_ms(tz: &str) -> R<i64> {
    super::kit_batch_b::zone_offset(tz).map(|m| m * 60_000).ok_or_else(|| back(format!("time zone {tz} (TS reads the zone rules)")))
}

/// `dayStart(day, tz)` for a `YYYY-MM-DD` day.
fn day_start(day: &str, off: i64) -> R<i64> {
    let d = NaiveDate::parse_from_str(day, "%Y-%m-%d").map_err(|_| back(format!("day {day}")))?;
    Ok(d.and_hms_opt(0, 0, 0).expect("midnight").and_utc().timestamp_millis() - off)
}

/// `linkExpiry(day, tz)`: the next midnight after the day.
fn link_expiry(day: &str, off: i64) -> R<i64> {
    Ok(day_start(day, off)? + DAY_MS)
}

/// `wallClock(at, tz)` read as a UTC date-time.
fn wall(ms: i64, off: i64) -> DateTime<Utc> {
    at(ms + off)
}

struct Window {
    from: i64,
    to: i64,
    tz: String,
    off: i64,
}

/// `yearWindow`.
async fn year_window(ctx: &Ctx<'_>, year: i64) -> R<Window> {
    let row = query_opt_c(ctx, r#"select "timezone" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let tz = row.and_then(|r| r.get::<_, Option<String>>(0)).filter(|s| !s.is_empty()).unwrap_or_else(|| "Asia/Kolkata".into());
    let off = offset_ms(&tz)?;
    Ok(Window { from: day_start(&format!("{year:04}-01-01"), off)?, to: day_start(&format!("{:04}-01-01", year + 1), off)?, tz, off })
}

/// `recapSendProblems`.
fn send_problems(s: &Settings, now: i64, off: i64) -> R<Vec<&'static str>> {
    let mut out = vec![];
    if !s.b("enabled") {
        out.push("off");
    }
    if s.send_on().is_none() {
        out.push("no-date");
    }
    if !s.b("email") && !s.b("whatsapp") {
        out.push("no-channel");
    }
    if link_expiry(&s.s("linkEndsOn"), off)? <= now {
        out.push("link-ended");
    }
    Ok(out)
}

// ---- year totals and audience --------------------------------------------------------------------

/// An order that counts: placed, not cancelled, not a test.
const COUNTS: &str = "o.status not in ('draft', 'cancelled') and not o.is_test";

struct Totals {
    customers: i64,
    repeat: i64,
    first: i64,
    new_customers: i64,
    /// Sorted (orders, items desc); the TS Map's insertion order.
    order: Vec<(Uuid, i64)>,
    percent: HashMap<Uuid, f64>,
    orders: HashMap<Uuid, i64>,
}

/// `recapYearTotals`.
async fn year_totals(ctx: &Ctx<'_>, year: i64) -> R<Totals> {
    let w = year_window(ctx, year).await?;
    let (from, to) = (at(w.from), at(w.to));
    let sql = format!(
        r#"select o.customer_id, count(*)::int8 as orders,
        coalesce(sum((select coalesce(sum(l.quantity), 0) from order_line l
          where l.order_id = o.id and not l.gift_card)), 0)::int8 as items
      from "order" o
      where o.store_id = $3 and o.customer_id is not null and {COUNTS}
        and o.placed_at >= $1 and o.placed_at < $2
      group by o.customer_id"#
    );
    // rust-api-ok: COUNTS is a fixed fragment
    let rows = query_c(ctx, &sql, &[&from, &to, &ctx.scope.member.store_id]).await?;
    let fresh_sql = format!(
        r#"select count(*)::int8 as n from (
        select o.customer_id from "order" o
        where o.store_id = $3 and o.customer_id is not null and {COUNTS}
        group by o.customer_id
        having min(o.placed_at) >= $1 and min(o.placed_at) < $2) t"#
    );
    // rust-api-ok: COUNTS is a fixed fragment
    let fresh: i64 = query_opt_c(ctx, &fresh_sql, &[&from, &to, &ctx.scope.member.store_id]).await?.map(|r| r.get(0)).unwrap_or(0);
    let mut list: Vec<(Uuid, i64, i64)> = rows.iter().map(|r| (r.get(0), r.get(1), r.get(2))).collect();
    list.sort_by(|a, b| b.1.cmp(&a.1).then(b.2.cmp(&a.2)));
    let n = list.len();
    let mut percent = HashMap::new();
    let mut orders = HashMap::new();
    let mut order = vec![];
    let mut rank = 0usize;
    for (i, r) in list.iter().enumerate() {
        let new_rank = match i.checked_sub(1).map(|p| &list[p]) {
            None => true,
            Some(p) => p.1 != r.1 || p.2 != r.2,
        };
        if new_rank {
            rank = i + 1;
        }
        percent.insert(r.0, (rank as f64 / n as f64) * 100.0);
        orders.insert(r.0, r.1);
        order.push((r.0, r.1));
    }
    let repeat = list.iter().filter(|r| r.1 >= 2).count() as i64;
    Ok(Totals { customers: n as i64, repeat, first: n as i64 - repeat, new_customers: fresh, order, percent, orders })
}

/// `inRecapAudience`.
fn in_audience(orders: i64, audience: &str) -> bool {
    if orders < 1 {
        return false;
    }
    match audience {
        "repeat" => orders >= 2,
        "first" => orders == 1,
        _ => true,
    }
}

/// `normalisePhone`.
fn normalise_phone(raw: Option<&str>) -> Option<String> {
    let d: String = raw.unwrap_or_default().chars().filter(|c| c.is_ascii_digit()).collect();
    if d.len() == 10 {
        return Some(format!("91{d}"));
    }
    if d.len() == 11 && d.starts_with('0') {
        return Some(format!("91{}", &d[1..]));
    }
    (11..=15).contains(&d.len()).then_some(d)
}

struct Member {
    customer: Uuid,
    to: String,
}

/// `recapAudience`: one recipient per address, consenting on `kind`, in the group.
async fn audience(ctx: &Ctx<'_>, totals: &Totals, audience: &str, kind: &str, secret: &str) -> R<Vec<Member>> {
    if totals.customers == 0 {
        return Ok(vec![]);
    }
    let consent = if kind == "email" {
        r#"("customer"."accepts_marketing" = true and "customer"."email" is not null)"#
    } else {
        r#"("customer"."accepts_whatsapp" = true and "customer"."phone" is not null)"#
    };
    let sql = format!(
        r#"select "id", "name", "email", "phone" from "customer" where ("customer"."store_id" = $1 and {consent} and "customer"."unsubscribed_at" is null and "customer"."anonymised_at" is null)"#
    );
    // rust-api-ok: consent is one of two fixed fragments
    let rows = query_c(ctx, &sql, &[&ctx.scope.member.store_id]).await?;
    let ring = crate::crypto::Keyring { current: Some(secret.to_string()), previous: vec![] };
    let mut seen = HashSet::new();
    let mut out = vec![];
    for r in &rows {
        let id: Uuid = r.get(0);
        if !in_audience(totals.orders.get(&id).copied().unwrap_or(0), audience) {
            continue;
        }
        let to = if kind == "email" {
            r.get::<_, Option<String>>(2).map(|e| super::input::js_trim(&e).to_lowercase())
        } else {
            let phone = crate::crypto::decrypt_phone(r.get(3), &ring).map_err(back)?;
            normalise_phone(phone.as_deref())
        };
        let Some(to) = to.filter(|t| !t.is_empty()) else { continue };
        if !seen.insert(to.clone()) {
            continue;
        }
        out.push(Member { customer: id, to });
    }
    Ok(out)
}

/// `recapRecipients`: per channel, and how many different customers.
async fn recipients(ctx: &Ctx<'_>, s: &Settings, secret: &str) -> R<(Vec<(&'static str, Vec<Member>)>, usize)> {
    let totals = year_totals(ctx, s.year()).await?;
    let mut by = vec![];
    for kind in s.channels() {
        by.push((kind, audience(ctx, &totals, &s.s("audience"), kind, secret).await?));
    }
    let customers: HashSet<Uuid> = by.iter().flat_map(|(_, m)| m.iter().map(|x| x.customer)).collect();
    Ok((by, customers.len()))
}

// ---- state / saveSettings / sampleCustomers / sendCount --------------------------------------------

async fn state(ctx: &Ctx<'_>, i: In) -> R<V> {
    let s = require_app(ctx).await?;
    let secret = secret(ctx)?;
    let w = year_window(ctx, s.year()).await?;
    // recapCounts
    let totals = year_totals(ctx, s.year()).await?;
    let email = audience(ctx, &totals, &s.s("audience"), "email", &secret).await?.len() as i64;
    let whatsapp = audience(ctx, &totals, &s.s("audience"), "whatsapp", &secret).await?.len() as i64;
    let counts = V::obj().set("all", totals.customers).set("repeat", totals.repeat).set("first", totals.first).set("email", email).set("whatsapp", whatsapp).build();
    let problems: Vec<V> = send_problems(&s, now_ms(), w.off)?.into_iter().map(V::from).collect();
    let status = send_status(ctx, s.year()).await?;
    let out = V::obj().set("settings", s.0.clone()).set("counts", counts).set("problems", problems).set("status", status).build();
    record_change(ctx, "yearRecap.state", &i, &out).await;
    Ok(out)
}

/// `recapSendStatus`.
async fn send_status(ctx: &Ctx<'_>, year: i64) -> R<V> {
    let row = query_opt_c(
        ctx,
        r#"select count(*) filter (where "year_recap_send"."status" = 'queued')::int8, count(*) filter (where "year_recap_send"."status" = 'sent')::int8, count(*) filter (where "year_recap_send"."status" = 'failed')::int8, count(*) filter (where "year_recap_send"."status" = 'skipped')::int8, min("year_recap_send"."send_at") filter (where "year_recap_send"."status" = 'queued') from "year_recap_send" where ("year_recap_send"."store_id" = $1 and "year_recap_send"."year" = $2)"#,
        &[&ctx.scope.member.store_id, &(year as i32)],
    )
    .await?;
    let g = |i: usize| row.as_ref().map(|r| r.get::<_, i64>(i)).unwrap_or(0);
    let next: Option<DateTime<Utc>> = row.as_ref().and_then(|r| r.get(4));
    Ok(V::obj().set("queued", g(0)).set("sent", g(1)).set("failed", g(2)).set("skipped", g(3)).set("nextAt", opt_s(next.map(|d| iso(d.timestamp_millis())))).build())
}

async fn save_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    // oRPC checks the input before the handler runs.
    let parsed = safe_parse(settings_prog(), i.raw()).map_err(back)?.ok_or_else(|| bad("settings"))?;
    require_app(ctx).await?;
    // saveYearRecapSettings parses again (the same value) under the apps lock.
    let saved = safe_parse(settings_prog(), &parsed).map_err(back)?.ok_or_else(|| back("parse again refused"))?;
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    super::kit_writes_apps1::put_app(ctx, apps, APP_ID, saved.clone()).await?;
    let out = V::from(saved);
    record_change(ctx, "yearRecap.saveSettings", &i, &out).await;
    Ok(out)
}

async fn sample_customers(ctx: &Ctx<'_>, i: In) -> R<V> {
    let s = require_app(ctx).await?;
    let totals = year_totals(ctx, s.year()).await?;
    // recapTopCustomers: most orders first (stable on the totals' order), 30.
    let mut top = totals.order.clone();
    top.sort_by(|a, b| b.1.cmp(&a.1));
    top.truncate(30);
    let mut list = vec![];
    if !top.is_empty() {
        let ids: Vec<Uuid> = top.iter().map(|t| t.0).collect();
        let rows = query_c(ctx, r#"select "id", "name" from "customer" where ("customer"."store_id" = $1 and "customer"."id" = any($2))"#, &[&ctx.scope.member.store_id, &ids]).await?;
        let names: HashMap<Uuid, Option<String>> = rows.iter().map(|r| (r.get(0), r.get(1))).collect();
        for (id, orders) in &top {
            list.push(V::obj().set("id", id.to_string()).set("name", opt_s(names.get(id).cloned().flatten())).set("orders", *orders).build());
        }
    }
    let out = V::A(list);
    record_change(ctx, "yearRecap.sampleCustomers", &i, &out).await;
    Ok(out)
}

async fn send_count(ctx: &Ctx<'_>, i: In) -> R<V> {
    let s = require_app(ctx).await?;
    let secret = secret(ctx)?;
    let (by, customers) = recipients(ctx, &s, &secret).await?;
    let by: Vec<V> = by.iter().map(|(k, m)| V::obj().set("kind", *k).set("count", m.len() as i64).build()).collect();
    let out = V::obj().set("customers", customers as i64).set("byChannel", by).build();
    record_change(ctx, "yearRecap.sendCount", &i, &out).await;
    Ok(out)
}

// ---- send / cancel ---------------------------------------------------------------------------------

/// `z.object({ expected: z.number().int().min(1) })`.
fn expected_of(i: &In) -> R<i64> {
    i.object(false)?;
    match i.raw().get("expected") {
        Some(Value::Number(n)) => {
            let f = n.as_f64().ok_or_else(|| bad("expected"))?;
            if f.fract() != 0.0 || f < 1.0 || f > 9_007_199_254_740_991.0 {
                return Err(bad("expected"));
            }
            Ok(f as i64)
        }
        _ => Err(bad("expected")),
    }
}

async fn send(ctx: &Ctx<'_>, i: In) -> R<V> {
    let expected = expected_of(&i)?;
    let s = require_app(ctx).await?;
    let secret = secret(ctx)?;
    let now = now_ms();
    let w = year_window(ctx, s.year()).await?;
    let problems = send_problems(&s, now, w.off)?;
    let send_on = s.send_on();
    if !problems.is_empty() || send_on.is_none() {
        let msg = format!("The recap cannot be sent yet: {}", problems.join(", "));
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg).with_data(json!({ "problems": problems }))));
    }
    let (by, customers) = recipients(ctx, &s, &secret).await?;
    if customers as i64 != expected {
        let msg = format!("The number of customers changed to {customers}. Check it and confirm again.");
        return Err(Out::Err(RpcError::new("CONFLICT", 409, msg).with_data(json!({ "count": customers }))));
    }
    // recapSendAt: 10 am store time on the send day; now when that has passed.
    let due = link_expiry(&send_on.unwrap_or_default(), w.off)? - (24 - SEND_HOUR) * 3_600_000;
    let send_at = at(if due > now { due } else { now });
    let year = s.year() as i32;
    let mut messages = 0i64;
    for (kind, members) in &by {
        for chunk in members.chunks(500) {
            let ids = super::kit_writes_apps9::ordered_ids(ctx, chunk.len()).await?;
            let customers: Vec<Uuid> = chunk.iter().map(|m| m.customer).collect();
            let tos: Vec<String> = chunk.iter().map(|m| m.to.clone()).collect();
            let rows = query_c(
                ctx,
                r#"insert into "year_recap_send" ("id", "store_id", "year", "customer_id", "channel", "to", "send_at") select x.id, $2, $3, x.customer_id, $5, x.to, $7 from unnest($1::uuid[], $4::uuid[], $6::text[]) with ordinality as x(id, customer_id, "to", n) order by x.n on conflict do nothing returning "id""#,
                &[&ids, &ctx.scope.member.store_id, &year, &customers, kind, &tos, &send_at],
            )
            .await?;
            messages += rows.len() as i64;
        }
    }
    let out = V::obj().set("customers", customers as i64).set("messages", messages).set("sendAt", iso(send_at.timestamp_millis())).build();
    record_change(ctx, "yearRecap.send", &i, &out).await;
    Ok(out)
}

async fn cancel(ctx: &Ctx<'_>, i: In) -> R<V> {
    let s = require_app(ctx).await?;
    let n = exec_c(
        ctx,
        r#"update "year_recap_send" set "status" = 'skipped', "error" = 'cancelled' where ("year_recap_send"."store_id" = $1 and "year_recap_send"."year" = $2 and "year_recap_send"."status" = 'queued')"#,
        &[&ctx.scope.member.store_id, &(s.year() as i32)],
    )
    .await?;
    let out = V::obj().set("cancelled", n as i64).build();
    record_change(ctx, "yearRecap.cancel", &i, &out).await;
    Ok(out)
}

// ---- facts ----------------------------------------------------------------------------------------

struct OrderFact {
    placed: i64,
    items: i64,
    discount: i64,
    delivered: Option<i64>,
    city: Option<String>,
}

struct LineFact {
    product: Option<String>,
    title: String,
    variant: Option<String>,
    vendor: Option<String>,
    quantity: i64,
    placed: i64,
}

/// `RecapFacts` (story.ts).
struct Facts {
    year: i64,
    off: i64,
    first_name: Option<String>,
    orders: Vec<OrderFact>,
    lines: Vec<LineFact>,
    images: HashMap<String, String>,
    first_order: Option<i64>,
    order_months: Vec<String>,
    vendors_before: Vec<String>,
    top_percent: Option<f64>,
    points: Option<i64>,
    new_customers: i64,
    same_brand: Option<i64>,
    city_orders: Option<i64>,
    code: Option<String>,
}

fn ms_of(d: DateTime<Utc>) -> i64 {
    d.timestamp_millis()
}

fn js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// `name?.trim().split(/\s+/)[0] || null`.
fn first_word(name: Option<&str>) -> Option<String> {
    let t = super::input::js_trim(name?);
    t.split(js_space).next().filter(|w| !w.is_empty()).map(String::from)
}

/// `ledgerPoints`: what is left of the ledger-only credits now (`replayLedgerLots`).
async fn ledger_points(ctx: &Ctx<'_>, customer: &Uuid) -> R<i64> {
    let rows = query_c(
        ctx,
        // rust-api-ok: one customer's credited ledger-only lines, as ledgerLots reads them
        r#"select "id"::text, "points"::int8, "source", "earn_key", "expires_at", "created_at" from "loyalty_entry" where ("loyalty_entry"."store_id" = $2 and "loyalty_entry"."customer_id" = $1 and "loyalty_entry"."status" = 'credited' and "loyalty_entry"."store_credit_entry_id" is null)"#,
        &[customer, &ctx.scope.member.store_id],
    )
    .await?;
    struct Line {
        id: String,
        points: i64,
        source: String,
        key: Option<String>,
        expires: Option<i64>,
        created: i64,
    }
    let mut ls: Vec<Line> = rows
        .iter()
        .map(|r| Line {
            id: r.get(0),
            points: r.get(1),
            source: r.get(2),
            key: r.get(3),
            expires: r.get::<_, Option<DateTime<Utc>>>(4).map(ms_of),
            created: ms_of(r.get(5)),
        })
        .collect();
    ls.sort_by(|a, b| a.created.cmp(&b.created).then_with(|| crate::collate::locale_cmp(&a.id, &b.id)));
    struct Lot {
        entry: String,
        remaining: i64,
        expires: Option<i64>,
    }
    const EXPIRY_KEY: &str = "expiry:";
    let mut lots: Vec<Lot> = vec![];
    for l in &ls {
        if l.points > 0 {
            lots.push(Lot { entry: l.id.clone(), remaining: l.points, expires: l.expires });
            continue;
        }
        if l.source == "expiry" && l.key.as_deref().is_some_and(|k| k.starts_with(EXPIRY_KEY)) {
            let key = &l.key.as_deref().unwrap_or("")[EXPIRY_KEY.len()..];
            if let Some(lot) = lots.iter_mut().find(|x| x.entry == key) {
                lot.remaining = (lot.remaining + l.points).max(0);
            }
            continue;
        }
        let mut owed = -l.points;
        let mut alive: Vec<usize> = (0..lots.len()).filter(|&i| lots[i].remaining > 0 && lots[i].expires.is_none_or(|e| e > l.created)).collect();
        alive.sort_by_key(|&i| lots[i].expires.unwrap_or(i64::MAX));
        for i in alive {
            if owed <= 0 {
                break;
            }
            let take = owed.min(lots[i].remaining);
            lots[i].remaining -= take;
            owed -= take;
        }
    }
    let now = now_ms();
    Ok(lots.iter().filter(|l| l.remaining > 0 && l.expires.is_none_or(|e| e > now)).map(|l| l.remaining).sum())
}

/// `recapFacts(ctx, { customerId, year })`.
async fn recap_facts(ctx: &Ctx<'_>, customer: Uuid, year: i64, totals: &Totals) -> R<Facts> {
    let sid = &ctx.scope.member.store_id;
    let w = year_window(ctx, year).await?;
    let (from, to) = (at(w.from), at(w.to));
    let who: Option<String> = query_opt_c(ctx, r#"select name from customer where customer.store_id = $2 and id = $1"#, &[&customer, sid]).await?.and_then(|r| r.get(0));
    let sql = format!(
        r#"select o.id, o.placed_at, o.discount_paise::int8, o.delivered_at, a.city,
        (select coalesce(sum(l.quantity), 0)::int8 from order_line l
          where l.order_id = o.id and not l.gift_card) as items
      from "order" o left join address a on a.id = o.shipping_address_id
      where o.store_id = $4 and o.customer_id = $1 and {COUNTS}
        and o.placed_at >= $2 and o.placed_at < $3
      order by o.placed_at"#
    );
    // rust-api-ok: COUNTS is a fixed fragment
    let order_rows = query_c(ctx, &sql, &[&customer, &from, &to, sid]).await?;
    let orders: Vec<OrderFact> = order_rows
        .iter()
        .map(|r| OrderFact {
            placed: ms_of(r.get(1)),
            discount: r.get(2),
            delivered: r.get::<_, Option<DateTime<Utc>>>(3).map(ms_of),
            city: r.get(4),
            items: r.get(5),
        })
        .collect();
    let placed: HashMap<Uuid, usize> = order_rows.iter().enumerate().map(|(n, r)| (r.get::<_, Uuid>(0), n)).collect();
    let mut lines: Vec<LineFact> = vec![];
    if !order_rows.is_empty() {
        let ids: Vec<Uuid> = order_rows.iter().map(|r| r.get(0)).collect();
        let rows = query_c(
            ctx,
            r#"select l.order_id, v.product_id, coalesce(l.title, p.title) as title, l.variant_title,
            p.vendor, l.quantity::int8
          from order_line l
          join variant v on v.id = l.variant_id
          left join product p on p.id = v.product_id
          where l.order_id = any($1) and not l.gift_card"#,
            &[&ids],
        )
        .await?;
        for r in &rows {
            let o = placed.get(&r.get::<_, Uuid>(0)).map(|&n| &orders[n]);
            lines.push(LineFact {
                product: r.get::<_, Option<Uuid>>(1).map(|u| u.to_string()),
                title: r.get::<_, Option<String>>(2).unwrap_or_default(),
                variant: r.get(3),
                vendor: r.get(4),
                quantity: r.get(5),
                placed: o.map(|o| o.placed).unwrap_or(w.from),
            });
        }
    }
    // productCoverImages: the lowest-position picture per product.
    let mut product_ids: Vec<Uuid> = vec![];
    for l in &lines {
        if let Some(p) = l.product.as_deref().and_then(|p| Uuid::parse_str(p).ok()) {
            if !product_ids.contains(&p) {
                product_ids.push(p);
            }
        }
    }
    let mut images = HashMap::new();
    if !product_ids.is_empty() {
        let rows = query_c(
            ctx,
            r#"select "product_media"."product_id", "media"."url" from "product_media" inner join "media" on "media"."id" = "product_media"."media_id" where ("product_media"."product_id" = any($1) and ("media"."content_type" is null or "media"."content_type" like 'image/%')) order by "product_media"."position" asc"#,
            &[&product_ids],
        )
        .await?;
        for r in &rows {
            images.entry(r.get::<_, Uuid>(0).to_string()).or_insert_with(|| r.get::<_, String>(1));
        }
    }
    let first_sql = format!(r#"select min(o.placed_at) as at from "order" o where o.store_id = $2 and o.customer_id = $1 and {COUNTS}"#);
    // rust-api-ok: COUNTS is a fixed fragment
    let first: Option<DateTime<Utc>> = query_opt_c(ctx, &first_sql, &[&customer, sid]).await?.and_then(|r| r.get(0));
    let month_sql = format!(
        r#"select distinct to_char(o.placed_at at time zone $2, 'YYYY-MM') as m
      from "order" o where o.store_id = $4 and o.customer_id = $1 and {COUNTS}
        and o.placed_at < $3"#
    );
    // rust-api-ok: COUNTS is a fixed fragment
    let months: Vec<String> = query_c(ctx, &month_sql, &[&customer, &w.tz, &to, sid]).await?.iter().map(|r| r.get(0)).collect();
    let vendor_sql = format!(
        r#"select distinct p.vendor from "order" o
      join order_line l on l.order_id = o.id
      join variant v on v.id = l.variant_id
      join product p on p.id = v.product_id
      where o.store_id = $3 and o.customer_id = $1 and {COUNTS}
        and o.placed_at < $2 and p.vendor is not null"#
    );
    // rust-api-ok: COUNTS is a fixed fragment
    let vendors: Vec<String> = query_c(ctx, &vendor_sql, &[&customer, &from, sid]).await?.iter().map(|r| r.get(0)).collect();
    let top_vendor = lines.iter().find_map(|l| l.vendor.clone().filter(|v| !v.is_empty()));
    let city = orders.iter().rev().find_map(|o| o.city.clone().filter(|c| !c.is_empty()));
    let mut same_brand = None;
    if orders.len() == 1 {
        if let Some(v) = &top_vendor {
            let sql = format!(
                r#"select count(distinct o.customer_id)::int8 as n from "order" o
            join order_line l on l.order_id = o.id
            join variant v on v.id = l.variant_id
            join product p on p.id = v.product_id
            where o.store_id = $4 and {COUNTS} and p.vendor = $1
              and o.placed_at >= $2 and o.placed_at < $3"#
            );
            // rust-api-ok: COUNTS is a fixed fragment
            same_brand = query_opt_c(ctx, &sql, &[v, &from, &to, sid]).await?.map(|r| r.get::<_, i64>(0));
        }
    }
    let mut city_orders = None;
    if orders.len() == 1 {
        if let Some(c) = &city {
            let sql = format!(
                r#"select count(*)::int8 as n from "order" o join address a on a.id = o.shipping_address_id
            where o.store_id = $4 and {COUNTS} and lower(a.city) = lower($1)
              and o.placed_at >= $2 and o.placed_at < $3"#
            );
            // rust-api-ok: COUNTS is a fixed fragment
            city_orders = query_opt_c(ctx, &sql, &[c, &from, &to, sid]).await?.map(|r| r.get::<_, i64>(0));
        }
    }
    // pointsOf: only with the Loyalty app installed.
    let points = if orders.is_empty() {
        None
    } else if super::kit_batch4::app_entry(ctx, "loyalty").await?.0 {
        Some(ledger_points(ctx, &customer).await?)
    } else {
        None
    };
    // The code is read fresh: it is made when the recap is sent.
    let code: Option<String> = query_opt_c(
        ctx,
        r#"select "code" from "year_recap_send" where ("year_recap_send"."store_id" = $3 and "year_recap_send"."customer_id" = $1 and "year_recap_send"."year" = $2 and "year_recap_send"."code" is not null) limit $4"#,
        &[&customer, &(year as i32), sid, &1i64],
    )
    .await?
    .and_then(|r| r.get(0));
    Ok(Facts {
        year,
        off: w.off,
        first_name: first_word(who.as_deref()),
        orders,
        lines,
        images,
        first_order: first.map(ms_of),
        order_months: months,
        vendors_before: vendors,
        top_percent: totals.percent.get(&customer).copied(),
        points,
        new_customers: totals.new_customers,
        same_brand,
        city_orders,
        code,
    })
}

/// `${y}-${md}T${hhmm}:00+05:30` as ms.
fn ist(y: i64, md: &str, hhmm: &str) -> i64 {
    let (m, d) = (md[..2].parse::<u32>().unwrap_or(1), md[3..].parse::<u32>().unwrap_or(1));
    let (h, mi) = (hhmm[..2].parse::<u32>().unwrap_or(0), hhmm[3..].parse::<u32>().unwrap_or(0));
    let t = NaiveDate::from_ymd_opt(y as i32, m, d).and_then(|x| x.and_hms_opt(h, mi, 0)).map(|x| x.and_utc().timestamp_millis()).unwrap_or(0);
    t - 330 * 60_000
}

/// `sampleRecapFacts(kind, year)`.
fn sample_facts(kind: &str, year: i64) -> Facts {
    let empty = |off| Facts {
        year,
        off,
        first_name: None,
        orders: vec![],
        lines: vec![],
        images: HashMap::new(),
        first_order: None,
        order_months: vec![],
        vendors_before: vec![],
        top_percent: None,
        points: None,
        new_customers: 638,
        same_brand: None,
        city_orders: None,
        code: None,
    };
    let off = 330 * 60_000;
    if kind == "full" {
        let order = |md: &str, hhmm: &str, items: i64, discount: i64| OrderFact { placed: ist(year, md, hhmm), items, discount, delivered: None, city: Some("Bengaluru".into()) };
        let line = |md: &str, title: &str, vendor: &str, quantity: i64| LineFact { product: None, title: title.into(), variant: None, vendor: Some(vendor.into()), quantity, placed: ist(year, md, "23:10") };
        let mut f = empty(off);
        f.first_name = Some("Arjun".into());
        f.orders = vec![
            order("03-14", "23:10", 2, 30_000),
            order("05-02", "22:40", 1, 0),
            order("08-09", "23:20", 2, 40_000),
            order("08-21", "22:15", 1, 0),
            order("10-05", "13:05", 2, 0),
            order("11-28", "23:45", 1, 0),
        ];
        f.lines = vec![
            line("03-14", "X2 CL Wireless", "Pulsar", 2),
            line("05-02", "Glass mouse pad", "Waimers", 1),
            line("08-09", "X2 CL Wireless", "Pulsar", 1),
            line("08-09", "60HE v2", "Wooting", 1),
            line("08-21", "Superglide skates", "Pulsar", 1),
            line("10-05", "Glass mouse pad", "Waimers", 2),
            line("11-28", "Grip tape", "Waimers", 1),
        ];
        f.first_order = Some(ist(year - 1, "03-02", "20:00"));
        let p = year - 1;
        f.order_months = [format!("{p}-03"), format!("{p}-07"), format!("{p}-11"), format!("{year}-03"), format!("{year}-05"), format!("{year}-08"), format!("{year}-10"), format!("{year}-11")].to_vec();
        f.vendors_before = vec!["Waimers".into()];
        f.top_percent = Some(4.2);
        f.points = Some(940);
        f
    } else {
        let placed = ist(year, "08-12", "19:30");
        let delivered = ist(year, "08-15", "14:00");
        let mut f = empty(off);
        f.first_name = Some("Meera".into());
        f.orders = vec![OrderFact { placed, items: 1, discount: 0, delivered: Some(delivered), city: Some("Pune".into()) }];
        f.lines = vec![LineFact { product: None, title: "60HE v2 Aluminium".into(), variant: None, vendor: Some("Wooting".into()), quantity: 1, placed }];
        f.first_order = Some(placed);
        f.order_months = vec![format!("{year}-08")];
        f.same_brand = Some(103);
        f.city_orders = Some(47);
        f
    }
}

// ---- story ----------------------------------------------------------------------------------------

const RANK_STEPS: [i64; 4] = [1, 5, 10, 25];
const MIN_SAVED_PAISE: i64 = 10_000;
const MIN_CITY_ORDERS: i64 = 10;

fn ymd(ms: i64, off: i64) -> String {
    wall(ms, off).format("%Y-%m-%d").to_string()
}

fn ym(ms: i64, off: i64) -> String {
    wall(ms, off).format("%Y-%m").to_string()
}

/// `hourBucket`.
fn hour_bucket(h: u32) -> &'static str {
    if !(5..22).contains(&h) {
        "night"
    } else if h < 9 {
        "early"
    } else if h < 17 {
        "lunch"
    } else {
        "evening"
    }
}

/// `rankStep`.
fn rank_step(p: Option<f64>) -> Option<i64> {
    let p = p?;
    if !p.is_finite() || p <= 0.0 {
        return None;
    }
    RANK_STEPS.iter().copied().find(|&s| p <= s as f64)
}

struct Product {
    title: String,
    variant: Option<String>,
    vendor: Option<String>,
    image: Option<String>,
    units: i64,
    first_on: String,
}

impl Product {
    /// `{ id, ...product, ...extra }`.
    fn slide(&self, id: &str) -> crate::rpc::Obj {
        V::obj()
            .set("id", id)
            .set("title", self.title.clone())
            .set("variantTitle", opt_s(self.variant.clone()))
            .set("vendor", opt_s(self.vendor.clone()))
            .set("image", opt_s(self.image.clone()))
            .set("units", self.units)
            .set("firstOn", self.first_on.clone())
    }
}

/// `topProduct`: most units; a tie goes to the one bought last.
fn top_product(f: &Facts) -> Option<Product> {
    struct Row<'a> {
        line: &'a LineFact,
        units: i64,
        first: i64,
        last: i64,
    }
    let mut keys: Vec<String> = vec![];
    let mut by: HashMap<String, Row> = HashMap::new();
    for l in &f.lines {
        let key = l.product.clone().unwrap_or_else(|| format!("t:{}", l.title));
        match by.get_mut(&key) {
            Some(r) => {
                r.units += l.quantity;
                if l.placed < r.first {
                    r.first = l.placed;
                }
                if l.placed > r.last {
                    r.last = l.placed;
                    r.line = l;
                }
            }
            None => {
                keys.push(key.clone());
                by.insert(key, Row { line: l, units: l.quantity, first: l.placed, last: l.placed });
            }
        }
    }
    let mut rows: Vec<&Row> = keys.iter().filter_map(|k| by.get(k)).collect();
    rows.sort_by(|a, b| b.units.cmp(&a.units).then(b.last.cmp(&a.last)));
    let best = rows.first()?;
    if best.line.title.is_empty() {
        return None;
    }
    Some(Product {
        title: best.line.title.clone(),
        variant: best.line.variant.clone().filter(|v| !v.is_empty() && v != "Default"),
        vendor: best.line.vendor.as_deref().map(super::input::js_trim).filter(|v| !v.is_empty()).map(String::from),
        image: best.line.product.as_ref().and_then(|p| f.images.get(p).cloned()),
        units: best.units,
        first_on: ymd(best.first, f.off),
    })
}

/// `brandSlide`: (slide, top brand name).
fn brand_slide(f: &Facts, items: i64) -> Option<(V, String)> {
    let mut ranked: Vec<(String, i64)> = vec![];
    for l in &f.lines {
        let Some(v) = l.vendor.as_deref().map(super::input::js_trim).filter(|v| !v.is_empty()) else { continue };
        match ranked.iter_mut().find(|(k, _)| k == v) {
            Some(e) => e.1 += l.quantity,
            None => ranked.push((v.to_string(), l.quantity)),
        }
    }
    ranked.sort_by(|a, b| b.1.cmp(&a.1));
    let top = ranked.first()?.clone();
    let before: HashSet<String> = f.vendors_before.iter().map(|v| super::input::js_trim(v).to_lowercase()).collect();
    let new_to_you = ranked.iter().filter(|(v, _)| !before.contains(&v.to_lowercase())).count() as i64;
    let brands: Vec<V> = if ranked.len() > 1 { ranked.iter().take(4).map(|(v, _)| V::from(v.clone())).collect() } else { vec![] };
    let units: Vec<V> = ranked.iter().take(4).map(|(name, n)| V::obj().set("name", name.clone()).set("units", *n).build()).collect();
    let slide = V::obj()
        .set("id", "brand")
        .set("name", top.0.clone())
        .set("unitsFromBrand", top.1)
        .set("items", items)
        .set("brandsTried", ranked.len() as i64)
        .set("newToYou", new_to_you)
        .set("brands", brands)
        .set("brandUnits", units)
        .build();
    Some((slide, top.0))
}

/// `hourSlide`: (slide, bucket).
fn hour_slide(f: &Facts) -> Option<(V, &'static str)> {
    if f.orders.len() < 2 {
        return None;
    }
    let mut hours = [0i64; 24];
    let mut buckets: Vec<(&'static str, i64)> = vec![];
    for o in &f.orders {
        let h = wall(o.placed, f.off).hour();
        hours[h as usize] += 1;
        let b = hour_bucket(h);
        match buckets.iter_mut().find(|(k, _)| *k == b) {
            Some(e) => e.1 += 1,
            None => buckets.push((b, 1)),
        }
    }
    buckets.sort_by(|a, b| b.1.cmp(&a.1));
    let bucket = buckets.first().map(|b| b.0).unwrap_or("evening");
    let mut hour: i64 = -1;
    for h in 0..24u32 {
        if hour_bucket(h) != bucket {
            continue;
        }
        if hour < 0 || hours[h as usize] > hours[hour as usize] {
            hour = h as i64;
        }
    }
    let slide = V::obj().set("id", "hour").set("hour", hour).set("bucket", bucket).set("hours", hours.iter().map(|&n| V::I(n)).collect::<Vec<V>>()).build();
    Some((slide, bucket))
}

/// `sinceSlide`.
fn since_slide(f: &Facts) -> Option<V> {
    let first = f.first_order?;
    let since = ym(first, f.off);
    let sy: i64 = since[..since.len() - 3].parse().ok()?;
    let sm: i64 = since[since.len() - 2..].parse().ok()?;
    let months = ((f.year - sy) * 12 + (12 - sm) + 1).max(1);
    let ordered: HashSet<&str> = f.order_months.iter().map(String::as_str).collect();
    let dots: Vec<V> = (0..24)
        .map(|i| {
            let m = i % 12;
            let y = f.year - 1 + i / 12;
            V::Bool(ordered.contains(format!("{y}-{:02}", m + 1).as_str()))
        })
        .collect();
    Some(
        V::obj()
            .set("id", "since")
            .set("since", since)
            .set("months", months)
            .set("newThisYear", sy == f.year)
            .set("dots", dots)
            .set("points", opt_i(f.points.filter(|&p| p > 0)))
            .build(),
    )
}

/// 365 or 366.
fn days_in(year: i64) -> i64 {
    let a = NaiveDate::from_ymd_opt(year as i32, 1, 1).expect("year");
    let b = NaiveDate::from_ymd_opt(year as i32 + 1, 1, 1).expect("year");
    (b - a).num_days()
}

/// `orderDaysOf`.
fn order_days(f: &Facts) -> Vec<i64> {
    let start = NaiveDate::from_ymd_opt(f.year as i32, 1, 1).expect("year");
    let n = days_in(f.year);
    let mut days: Vec<i64> = vec![];
    for o in &f.orders {
        let d = (wall(o.placed, f.off).date_naive() - start).num_days();
        if (0..n).contains(&d) && !days.contains(&d) {
            days.push(d);
        }
    }
    days.sort();
    days
}

/// `cityOf`: the first city on the customer's orders, newest first.
fn city_of(f: &Facts) -> Option<String> {
    let mut newest: Vec<&OrderFact> = f.orders.iter().collect();
    newest.sort_by(|a, b| b.placed.cmp(&a.placed));
    newest.iter().find_map(|o| o.city.as_deref().map(super::input::js_trim).filter(|c| !c.is_empty()).map(String::from))
}

/// `oneOrderSlides`.
fn one_order_slides(f: &Facts, product: Option<&Product>) -> Vec<V> {
    let mut slides = vec![];
    if let (Some(p), Some(order)) = (product, f.orders.first()) {
        let days = order.delivered.map(|d| (((d - order.placed) as f64 / DAY_MS as f64 + 0.5).floor() as i64).max(1));
        slides.push(p.slide("pick").set("orderedOn", ymd(order.placed, f.off)).set("deliveredInDays", opt_i(days)).build());
    }
    let city = city_of(f);
    let brand = match (product.and_then(|p| p.vendor.clone()), f.same_brand) {
        (Some(v), Some(n)) if n > 1 => V::obj().set("name", v).set("shoppers", n).build(),
        _ => V::Null,
    };
    let city_v = match (city, f.city_orders) {
        (Some(c), Some(n)) if n >= MIN_CITY_ORDERS => V::obj().set("name", c).set("orders", n).build(),
        _ => V::Null,
    };
    slides.push(V::obj().set("id", "club").set("newCustomers", f.new_customers).set("brand", brand).set("city", city_v).build());
    slides.push(V::obj().set("id", "thanks").set("image", opt_s(product.and_then(|p| p.image.clone()))).build());
    slides
}

/// `buildRecapStory(facts, settings)`.
fn build_story(f: &Facts, s: &Settings) -> V {
    let orders = f.orders.len();
    let items: i64 = f.orders.iter().map(|o| o.items).sum();
    let product = top_product(f);
    let gift = if orders > 0 { Some(s.gift_for(orders)) } else { None };
    let gift = gift.filter(|g| g.get("kind").and_then(Value::as_str) != Some("none"));
    let base = V::obj()
        .set("year", f.year)
        .set("firstName", opt_s(f.first_name.as_deref().map(super::input::js_trim).filter(|n| !n.is_empty()).map(String::from)))
        .set("orders", orders as i64)
        .set("items", items)
        .set("gift", gift.map(V::from).unwrap_or(V::Null))
        .set("codeEndsOn", s.s("codeEndsOn"))
        .set("code", opt_s(f.code.clone()));
    let badges = |brand: Option<String>, bucket: Option<&str>| V::obj().set("brand", opt_s(brand)).set("bucket", opt_s(bucket.map(String::from))).build();
    if orders == 0 {
        return base.set("kind", "none").set("slides", Vec::<V>::new()).set("badges", badges(None, None)).build();
    }
    if orders == 1 {
        let slides = one_order_slides(f, product.as_ref());
        return base.set("kind", "one").set("slides", slides).set("badges", badges(product.as_ref().and_then(|p| p.vendor.clone()), None)).build();
    }
    let mut months = [0i64; 12];
    for o in &f.orders {
        months[wall(o.placed, f.off).month0() as usize] += 1;
    }
    let max = months.iter().copied().max().unwrap_or(0);
    let busiest = months.iter().position(|&m| m == max).unwrap_or(0) as i64;
    let discount: i64 = f.orders.iter().map(|o| o.discount).sum();
    let brand = brand_slide(f, items);
    let hour = hour_slide(f);
    let since = since_slide(f);
    let rank = if s.b("showRank") { rank_step(f.top_percent) } else { None };
    let image = || opt_s(product.as_ref().and_then(|p| p.image.clone()));
    let mut slides: Vec<V> = vec![
        V::obj().set("id", "intro").set("image", image()).set("orderDays", order_days(f).into_iter().map(V::I).collect::<Vec<V>>()).set("daysInYear", days_in(f.year)).build(),
        V::obj().set("id", "orders").set("orders", orders as i64).set("items", items).set("months", months.iter().map(|&n| V::I(n)).collect::<Vec<V>>()).set("busiestMonth", busiest).build(),
    ];
    if let Some(p) = &product {
        slides.push(p.slide("product").build());
    }
    if let Some((b, _)) = &brand {
        slides.push(b.clone());
    }
    if s.b("showSaved") && discount >= MIN_SAVED_PAISE {
        slides.push(V::obj().set("id", "saved").set("savedPaise", discount).set("discountPaise", discount).set("image", image()).build());
    }
    if let Some((h, _)) = &hour {
        slides.push(h.clone());
    }
    if let Some(x) = since {
        slides.push(x);
    }
    if let Some(r) = rank {
        slides.push(V::obj().set("id", "rank").set("topPercent", r).build());
    }
    slides.push(V::obj().set("id", "thanks").set("image", image()).build());
    base.set("kind", "full").set("slides", slides).set("badges", badges(brand.map(|b| b.1), hour.map(|h| h.1))).build()
}

// ---- preview ----------------------------------------------------------------------------------------

/// `signRecapToken`: `<customer>.<year>.<expiresMs>.<mac>`.
fn sign_token(purpose: &str, store: &str, customer: &str, year: i64, expires_ms: i64, secret: &str) -> String {
    use base64::Engine;
    use hmac::{Hmac, Mac};
    let body = format!("{customer}.{year}.{expires_ms}");
    let mut mac = Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).expect("hmac");
    mac.update(format!("{purpose}:{store}:{body}").as_bytes());
    format!("{body}.{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

/// `recapUrl(origin, token)`.
fn recap_url(origin: &str, token: &str) -> String {
    format!("{}/recap/{token}", origin.strip_suffix('/').unwrap_or(origin))
}

/// `sampleRecapCustomer`: the most orders (`full`, 2+) or the first one-order customer (`one`).
fn sample_customer(totals: &Totals, kind: &str) -> Option<Uuid> {
    let mut best: Option<(Uuid, i64)> = None;
    for &(id, orders) in &totals.order {
        if if kind == "one" { orders != 1 } else { orders < 2 } {
            continue;
        }
        if best.is_none_or(|b| orders > b.1) {
            best = Some((id, orders));
        }
        if kind == "one" {
            break;
        }
    }
    best.map(|b| b.0)
}

async fn preview(ctx: &Ctx<'_>, i: In) -> R<V> {
    // previewInput: customerId uuid | null (default null), kind full | one (default full).
    i.object(false)?;
    let customer_in = match i.raw().get("customerId") {
        None | Some(Value::Null) => None,
        Some(Value::String(_)) => Some(i.uuid("customerId")?),
        Some(_) => return Err(bad("customerId")),
    };
    let kind = match i.raw().get("kind") {
        None => "full".to_string(),
        Some(_) => i.opt_enum("kind", &["full", "one"])?.ok_or_else(|| bad("kind"))?,
    };
    let s = require_app(ctx).await?;
    let secret = secret(ctx)?;
    let totals = year_totals(ctx, s.year()).await?;
    let customer: Option<Uuid> = match customer_in {
        Some(c) => Some(Uuid::parse_str(&c).map_err(|_| bad("customerId"))?),
        None => sample_customer(&totals, &kind),
    };
    let facts = match customer {
        Some(c) => recap_facts(ctx, c, s.year(), &totals).await?,
        None => sample_facts(&kind, s.year()),
    };
    let store = ctx.scope.member.store_id.to_string();
    let who = customer.map(|c| c.to_string()).unwrap_or_else(|| format!("sample-{kind}"));
    let token = sign_token("recap-preview", &store, &who, s.year(), now_ms() + PREVIEW_TTL_MS, &secret);
    let origin = super::drafts::storefront_origin(ctx).await?;
    Ok(V::obj().set("sample", customer.is_none()).set("story", build_story(&facts, &s)).set("url", recap_url(&origin, &token)).build())
}

// ---- sendTest --------------------------------------------------------------------------------------

/// `dayLabel(day, timeZone)`: "31 Jan 2027" (noon UTC, so the IST and UTC zones read the same day).
fn day_label(day: &str) -> R<String> {
    let d = NaiveDate::parse_from_str(day, "%Y-%m-%d").map_err(|_| back(format!("day {day}")))?;
    const SHORT: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
    Ok(format!("{} {} {}", d.day(), SHORT[d.month0() as usize], d.year()))
}

/// `yearRecap.sendTest` (`sendRecapTest`): the recap email to the signed-in staff member only.
async fn send_test(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let customer_in = match i.raw().get("customerId") {
        None | Some(Value::Null) => None,
        Some(Value::String(_)) => Some(Uuid::parse_str(&i.uuid("customerId")?).map_err(|_| bad("customerId"))?),
        Some(_) => return Err(bad("customerId")),
    };
    let s = require_app(ctx).await?;
    let to = ctx.session.email.clone();
    if to.is_empty() {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "Your account has no email")));
    }
    let secret = secret(ctx)?;
    let origin = super::drafts::storefront_origin(ctx).await?;
    let refused = |m: String| Out::Err(RpcError::new("BAD_REQUEST", 400, m));
    if !super::mail_sends::marketing_channel_ready(ctx).await? {
        return Err(refused("no email channel is enabled".into()));
    }
    let w = year_window(ctx, s.year()).await?;
    if w.off != 0 && w.off != 330 * 60_000 {
        return Err(back("dayLabel in a zone other than IST or UTC"));
    }
    let facts = match customer_in {
        Some(c) => {
            let totals = year_totals(ctx, s.year()).await?;
            recap_facts(ctx, c, s.year(), &totals).await?
        }
        None => sample_facts("full", s.year()),
    };
    let story = crate::rpc::encode(&build_story(&facts, &s), &mut vec![], &mut vec![]);
    let who = customer_in.map(|c| c.to_string()).unwrap_or_else(|| "sample-full".into());
    let token = sign_token("recap-preview", &ctx.scope.member.store_id.to_string(), &who, s.year(), now_ms() + PREVIEW_TTL_MS * 12, &secret);
    let row = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let store_name: String = row.and_then(|r| r.get::<_, Option<String>>(0)).unwrap_or_default();
    let brand = super::email_preview::store_brand_json(ctx).await?;
    let data = json!({
        "storeName": store_name,
        "brand": brand,
        "customerName": story.get("firstName").and_then(Value::as_str).unwrap_or("there"),
        "totalLabel": "",
        "lines": [],
        "paymentMethodLabel": "",
        "recap": {
            "year": story.get("year").cloned().unwrap_or(json!(s.year())),
            "url": recap_url(&origin, &token),
            "endsLabel": day_label(&s.s("linkEndsOn"))?,
            "hasGift": story.get("gift").is_some_and(|g| !g.is_null()),
        },
    });
    let body = crate::mail::render_email("year_recap", &data).ok_or_else(|| back("year_recap: a layout the Rust renderer does not draw"))?;
    let subject = super::input::js_trim(&format!("[Test] {}", body.subject)).to_string();
    let mail = crate::mail::channels::Body { subject, text: body.text, html: body.html };
    match super::mail_sends::marketing_send(ctx, &to, || Ok(mail)).await? {
        None => Err(refused("no email channel is enabled".into())),
        Some(crate::mail::channels::Sent::Err { error, .. }) => Err(refused(error)),
        Some(crate::mail::channels::Sent::Ok(_)) => {
            let out = V::obj().set("to", to.as_str()).build();
            record_change(ctx, "yearRecap.sendTest", &i, &out).await;
            Ok(out)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn defaults() -> Settings {
        parse_settings(&Value::Null).ok().expect("defaults")
    }

    fn story_json(v: &V) -> Value {
        // V -> JSON through the rpc encoder's plain form.
        fn j(v: &V) -> Value {
            match v {
                V::Null => Value::Null,
                V::Bool(b) => json!(b),
                V::I(n) => json!(n),
                V::F(f) => json!(f),
                V::S(s) => json!(s),
                V::Date(d) => json!(d.to_rfc3339()),
                V::A(a) => Value::Array(a.iter().map(j).collect()),
                V::O(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), j(x))).collect()),
                V::J(x) => x.clone(),
                V::File(_) => json!({}),
            }
        }
        j(v)
    }

    #[test]
    fn settings_defaults_like_zod() {
        let s = defaults();
        assert_eq!(
            s.0,
            json!({
                "enabled": false, "year": 2026, "linkEndsOn": "2027-01-31",
                "gift": { "kind": "percent", "percent": 10, "amountPaise": 30000, "minSubtotalPaise": 0 },
                "oneOrderGiftOn": true,
                "oneOrderGift": { "kind": "fixed", "percent": 10, "amountPaise": 30000, "minSubtotalPaise": 200000 },
                "codeEndsOn": "2027-01-31", "codePrefix": "THANKS", "audience": "all", "email": true,
                "whatsapp": false, "whatsappTemplate": "year_recap", "whatsappLanguage": "en", "sendOn": null,
                "showRank": true, "showSaved": true, "shareFirstName": true
            })
        );
        // A bad stored value reads as the defaults; a good one keeps its fields, trimmed.
        assert_eq!(parse_settings(&json!({ "year": 1999 })).ok().map(|s| s.year()), Some(2026));
        let s = parse_settings(&json!({ "year": 2025.0, "codePrefix": "  Hi ", "sendOn": "2026-12-31", "junk": 1 })).ok().expect("ok");
        assert_eq!(s.year(), 2025);
        assert_eq!(s.s("codePrefix"), "Hi");
        assert_eq!(s.send_on().as_deref(), Some("2026-12-31"));
        assert!(s.0.get("junk").is_none());
        assert!(safe_parse(settings_prog(), &json!({ "sendOn": "2026-02-30" })).ok().flatten().is_none());
        assert!(safe_parse(settings_prog(), &json!({ "sendOn": "2028-02-29" })).ok().flatten().is_some());
        assert!(safe_parse(settings_prog(), &json!({ "codePrefix": "AB1" })).ok().flatten().is_none());
        assert!(safe_parse(settings_prog(), &json!({ "gift": { "kind": "percent", "percent": 91, "amountPaise": 100, "minSubtotalPaise": 0 } })).ok().flatten().is_none());
        assert!(safe_parse(settings_prog(), &json!({ "enabled": null })).ok().flatten().is_none());
    }

    #[test]
    fn problems_and_times() {
        let off = 330 * 60_000;
        // 1 Jan 2026 in IST starts at 31 Dec 2025 18:30 UTC.
        assert_eq!(iso(day_start("2026-01-01", off).ok().expect("d")), "2025-12-31T18:30:00.000Z");
        assert_eq!(iso(link_expiry("2027-01-31", off).ok().expect("d")), "2027-01-31T18:30:00.000Z");
        let s = defaults();
        let p = send_problems(&s, day_start("2026-12-29", off).ok().expect("d"), off).ok().expect("p");
        assert_eq!(p, vec!["off", "no-date"]);
        let p = send_problems(&s, link_expiry("2027-01-31", off).ok().expect("d"), off).ok().expect("p");
        assert_eq!(p, vec!["off", "no-date", "link-ended"]);
        assert!(offset_ms("Europe/London").is_err());
        assert_eq!(normalise_phone(Some("98765 43210")).as_deref(), Some("919876543210"));
        assert_eq!(normalise_phone(Some("09876543210")).as_deref(), Some("919876543210"));
        assert_eq!(normalise_phone(Some("123")), None);
        assert_eq!(first_word(Some("  Asha  Rao ")).as_deref(), Some("Asha"));
        assert_eq!(first_word(Some("   ")), None);
    }

    #[test]
    fn hour_and_rank_rules() {
        assert_eq!(hour_bucket(4), "night");
        assert_eq!(hour_bucket(5), "early");
        assert_eq!(hour_bucket(9), "lunch");
        assert_eq!(hour_bucket(17), "evening");
        assert_eq!(hour_bucket(22), "night");
        assert_eq!(rank_step(Some(3.2)), Some(5));
        assert_eq!(rank_step(Some(1.0)), Some(1));
        assert_eq!(rank_step(Some(25.1)), None);
        assert_eq!(rank_step(None), None);
        assert_eq!(days_in(2028), 366);
        assert_eq!(days_in(2026), 365);
    }

    #[test]
    fn full_sample_story() {
        let s = defaults();
        let v = story_json(&build_story(&sample_facts("full", 2026), &s));
        assert_eq!(v["kind"], "full");
        assert_eq!(v["firstName"], "Arjun");
        assert_eq!(v["orders"], 6);
        assert_eq!(v["items"], 9);
        assert_eq!(v["gift"], json!({ "kind": "percent", "percent": 10, "amountPaise": 30000, "minSubtotalPaise": 0 }));
        let ids: Vec<&str> = v["slides"].as_array().expect("slides").iter().map(|x| x["id"].as_str().unwrap_or("")).collect();
        assert_eq!(ids, vec!["intro", "orders", "product", "brand", "saved", "hour", "since", "rank", "thanks"]);
        let slides = v["slides"].as_array().expect("slides");
        assert_eq!(slides[0]["orderDays"], json!([72, 121, 220, 232, 277, 331]));
        assert_eq!(slides[0]["daysInYear"], 365);
        assert_eq!(slides[1]["months"], json!([0, 0, 1, 0, 1, 0, 0, 2, 0, 1, 1, 0]));
        assert_eq!(slides[1]["busiestMonth"], 7);
        assert_eq!(slides[2], json!({ "id": "product", "title": "Glass mouse pad", "variantTitle": null, "vendor": "Waimers", "image": null, "units": 3, "firstOn": "2026-05-02" }));
        assert_eq!(slides[3]["name"], "Pulsar");
        assert_eq!(slides[3]["unitsFromBrand"], 4);
        assert_eq!(slides[3]["brandsTried"], 3);
        assert_eq!(slides[3]["newToYou"], 2);
        assert_eq!(slides[3]["brands"], json!(["Pulsar", "Waimers", "Wooting"]));
        assert_eq!(slides[4]["savedPaise"], 70000);
        assert_eq!(slides[5]["bucket"], "night");
        assert_eq!(slides[5]["hour"], 23);
        assert_eq!(slides[6]["since"], "2025-03");
        assert_eq!(slides[6]["months"], 22);
        assert_eq!(slides[6]["points"], 940);
        assert_eq!(slides[6]["newThisYear"], false);
        assert_eq!(slides[7]["topPercent"], 5);
        assert_eq!(v["badges"], json!({ "brand": "Pulsar", "bucket": "night" }));
        let keys: Vec<&String> = v.as_object().expect("o").keys().collect();
        assert_eq!(keys, vec!["year", "firstName", "orders", "items", "gift", "codeEndsOn", "code", "kind", "slides", "badges"]);
    }

    #[test]
    fn one_order_sample_story() {
        let s = defaults();
        let v = story_json(&build_story(&sample_facts("one", 2026), &s));
        assert_eq!(v["kind"], "one");
        assert_eq!(v["gift"]["kind"], "fixed");
        let slides = v["slides"].as_array().expect("slides");
        assert_eq!(slides[0], json!({ "id": "pick", "title": "60HE v2 Aluminium", "variantTitle": null, "vendor": "Wooting", "image": null, "units": 1, "firstOn": "2026-08-12", "orderedOn": "2026-08-12", "deliveredInDays": 3 }));
        assert_eq!(slides[1], json!({ "id": "club", "newCustomers": 638, "brand": { "name": "Wooting", "shoppers": 103 }, "city": { "name": "Pune", "orders": 47 } }));
        assert_eq!(slides[2], json!({ "id": "thanks", "image": null }));
        assert_eq!(v["badges"], json!({ "brand": "Wooting", "bucket": null }));
    }

    #[test]
    fn token_like_ts() {
        let t = sign_token("recap-preview", "s1", "sample-full", 2026, 1_767_225_600_000, "k");
        let parts: Vec<&str> = t.split('.').collect();
        assert_eq!(parts[..3], ["sample-full", "2026", "1767225600000"]);
        assert_eq!(parts[3].len(), 43);
        assert_eq!(recap_url("https://shop.in/", "abc"), "https://shop.in/recap/abc");
    }
}
