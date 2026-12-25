//! social-routines: a copy of `createSocialDueSweep().runRoutines` (apps/worker/src/social.ts), every
//! 15 minutes, with `runDueRoutines` (packages/plugin-social/src/routine.ts) and what it uses:
//! `planRoutineDay` / `postsPerDayFor` / `automationAccounts` (automation-rules.ts), the best-time
//! slots and zone maths (best-time.ts), `loadPostableProduct` / `unpostableReason` (stock.ts,
//! stock-rules.ts), `createAutoPost` (auto-post.ts) and `socialProductLink` (links.ts).
//!
//! For each store with a routine due that has the Social app: today's posting times are planned in
//! the store's zone (random minutes inside the networks' best slots), products picked (active, with
//! a picture, not sold out, not posted lately), one draft post made per time with a target per
//! chosen account waiting for its caption, and one `social:caption` app job queued per new post.
//! Nothing reaches Meta here: the caption and publish jobs stay TS.
//!
//! Random minutes: `WRS_RAND` (a number in [0, 1)) stands in for `Math.random` in the parity harness.

use super::apps::{add_app_job, app_queue_meta, installed_apps, SOCIAL_ID};
use super::back_in_stock::encode_uri_component;
use super::member_alerts::{at, now_ms};
use super::Ctx;
use crate::db::{store_ids, with_store, Cached};
use chrono::{Datelike, Duration, NaiveDate, TimeZone, Timelike, Utc};
use chrono_tz::Tz;
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const CANDIDATES_PER_POST: i64 = 5;
const IDLE_MS: i64 = 24 * 60 * 60_000;
const ROUTINE_MAX_PER_DAY: i64 = 3;
const WAKE_MINUTE: i64 = 5;
const LEAD_MINUTES: i64 = 10;
const MIN_GAP_MINUTES: i64 = 120;
const DAY_MS: i64 = 86_400_000;
const SOCIAL_UTM_CAMPAIGN: &str = "koomerce_social";
const AWAITING_CAPTION: &str = "Writing the caption";

#[derive(Clone, Copy, Debug, PartialEq)]
struct Slot {
    from: i64,
    to: i64,
}

const fn hm(h: i64, m: i64) -> i64 {
    h * 60 + m
}

const WEEKEND: [Slot; 2] = [Slot { from: hm(11, 0), to: hm(12, 30) }, Slot { from: hm(20, 0), to: hm(22, 0) }];

/// `bestSlots(networks, weekday)`: the lead network's (instagram, facebook, x, youtube in that
/// order; instagram when none) weekday slots, or the weekend ones.
fn best_slots(networks: &[String], weekday: i64) -> Vec<Slot> {
    let lead = ["instagram", "facebook", "x", "youtube"].into_iter().find(|n| networks.iter().any(|x| x == n)).unwrap_or("instagram");
    if lead == "youtube" {
        return vec![Slot { from: hm(17, 0), to: hm(20, 0) }];
    }
    if weekday == 0 || weekday == 6 {
        return WEEKEND.to_vec();
    }
    match lead {
        "instagram" => vec![Slot { from: hm(11, 0), to: hm(13, 0) }, Slot { from: hm(19, 0), to: hm(21, 0) }],
        "facebook" => vec![Slot { from: hm(12, 0), to: hm(14, 0) }, Slot { from: hm(20, 0), to: hm(21, 30) }],
        _ => vec![Slot { from: hm(9, 0), to: hm(11, 0) }, Slot { from: hm(18, 0), to: hm(20, 0) }],
    }
}

/// `parseClock("HH:MM")`: minutes after midnight, None when it is not a time.
fn parse_clock(value: &str) -> Option<i64> {
    let v = value.trim();
    let (h, m) = v.split_once(':')?;
    if h.is_empty() || h.len() > 2 || m.len() != 2 || !h.bytes().all(|b| b.is_ascii_digit()) || !m.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (h, m): (i64, i64) = (h.parse().ok()?, m.parse().ok()?);
    (h < 24 && m < 60).then_some(hm(h, m))
}

#[derive(Clone, Copy, Debug)]
struct LocalDay {
    date: NaiveDate,
    weekday: i64,
    minute: i64,
}

/// `localDay(at, timeZone)`: the date, weekday (0 = Sunday) and minute of the day there.
fn local_day(ms: i64, tz: Tz) -> LocalDay {
    let t = at(ms).with_timezone(&tz);
    LocalDay { date: t.date_naive(), weekday: t.weekday().num_days_from_sunday() as i64, minute: hm(t.hour() as i64, t.minute() as i64) }
}

/// `Date.UTC(y, m - 1, d, 0, minute)`.
fn utc_ms(date: NaiveDate, minute: i64) -> i64 {
    Utc.from_utc_datetime(&date.and_hms_opt(0, 0, 0).unwrap()).timestamp_millis() + minute * 60_000
}

/// `zonedInstant(day, minute, timeZone)`: that wall-clock minute in the zone, by two corrections.
fn zoned_instant(date: NaiveDate, minute: i64, tz: Tz) -> i64 {
    let guess = utc_ms(date, minute);
    let mut t = guess;
    for _ in 0..2 {
        let seen = local_day(t, tz);
        t += guess - utc_ms(seen.date, seen.minute);
    }
    t
}

/// `startOfLocalDay(at, timeZone, days)`.
fn start_of_local_day(ms: i64, tz: Tz, days: i64) -> i64 {
    let d = local_day(ms, tz);
    zoned_instant(d.date + Duration::days(days), 0, tz)
}

/// `slotsInWindow(slots, window)`.
fn slots_in_window(slots: &[Slot], window: Slot) -> Vec<Slot> {
    let inside: Vec<Slot> = slots.iter().map(|s| Slot { from: s.from.max(window.from), to: s.to.min(window.to) }).filter(|s| s.to > s.from).collect();
    if !inside.is_empty() {
        inside
    } else if window.to > window.from {
        vec![window]
    } else {
        vec![]
    }
}

/// `pickMinutes(slots, count, rand)`: round the slots, a random minute in each, at least two hours
/// apart (eight tries), sorted.
fn pick_minutes(slots: &[Slot], count: i64, rand: &mut dyn FnMut() -> f64) -> Vec<i64> {
    if slots.is_empty() || count <= 0 {
        return vec![];
    }
    let mut picked: Vec<i64> = vec![];
    for i in 0..count as usize {
        let slot = slots[i % slots.len()];
        let too_close = |p: &[i64], m: i64| p.iter().any(|x| (x - m).abs() < MIN_GAP_MINUTES);
        let mut minute = slot.from + (rand() * (slot.to - slot.from) as f64).floor() as i64;
        let mut tries = 0;
        while tries < 8 && too_close(&picked, minute) {
            minute = slot.from + (rand() * (slot.to - slot.from) as f64).floor() as i64;
            tries += 1;
        }
        if !too_close(&picked, minute) {
            picked.push(minute);
        }
    }
    picked.sort();
    picked
}

struct Plan {
    times: Vec<i64>,
    next_run_at: Option<i64>,
}

struct Routine {
    id: Uuid,
    account_ids: Vec<Uuid>,
    networks: Vec<String>,
    days: Vec<i16>,
    window_from: String,
    window_to: String,
    product_source: String,
    collection_id: Option<Uuid>,
    no_repeat_days: i32,
    posts_per_day: i64,
}

/// `planRoutineDay(routine, now, timeZone, rand)`.
fn plan_routine_day(r: &Routine, now: i64, tz: Tz, rand: &mut dyn FnMut() -> f64) -> Plan {
    let days: std::collections::HashSet<i64> = r.days.iter().map(|d| *d as i64).collect();
    if days.is_empty() {
        return Plan { times: vec![], next_run_at: None };
    }
    let today = local_day(now, tz);
    let mut times = vec![];
    if days.contains(&today.weekday) {
        let window = Slot { from: parse_clock(&r.window_from).unwrap_or(0), to: parse_clock(&r.window_to).unwrap_or(24 * 60) };
        let slots: Vec<Slot> = slots_in_window(&best_slots(&r.networks, today.weekday), window)
            .into_iter()
            .map(|s| Slot { from: s.from.max(today.minute + LEAD_MINUTES), to: s.to })
            .filter(|s| s.to > s.from)
            .collect();
        let count = r.posts_per_day.min(ROUTINE_MAX_PER_DAY);
        for minute in pick_minutes(&slots, count, rand) {
            times.push(zoned_instant(today.date, minute, tz));
        }
    }
    let mut next_run_at = None;
    for ahead in 1..=7 {
        let start = start_of_local_day(now, tz, ahead);
        if days.contains(&local_day(start, tz).weekday) {
            next_run_at = Some(start + WAKE_MINUTE * 60_000);
            break;
        }
    }
    Plan { times, next_run_at }
}

/// `Math.random`, or `WRS_RAND` in the parity harness.
fn random_source() -> Box<dyn FnMut() -> f64 + Send> {
    if let Some(v) = std::env::var("WRS_RAND").ok().and_then(|s| s.parse::<f64>().ok()) {
        return Box::new(move || v);
    }
    Box::new(|| {
        let b = Uuid::new_v4().into_bytes();
        let n = u64::from_le_bytes(b[..8].try_into().unwrap()) >> 11;
        n as f64 / (1u64 << 53) as f64
    })
}

struct Media {
    id: Uuid,
    video: bool,
}

/// `loadPostableProduct` + `unpostableReason(p)` (sold out skipped): the product's handle and
/// pictures when it can be posted.
async fn postable(tx: &Transaction<'_>, product: Uuid) -> anyhow::Result<Option<(String, Vec<Media>)>> {
    let Some(p) = tx.q_opt("select handle, status, preorder_enabled, preorder_campaign_id from product where id = $1", &[&product]).await? else { return Ok(None) };
    let variants = tx
        .q(
            "select v.track_inventory, v.hidden_on_store, v.preorder_override, \
               (select sum(l.on_hand - l.reserved)::int from inventory_level l where l.variant_id = v.id) \
             from variant v where v.product_id = $1 and v.archived_at is null",
            &[&product],
        )
        .await?;
    let images = tx
        .q("select pm.media_id, m.content_type from product_media pm left join media m on m.id = pm.media_id where pm.product_id = $1 order by pm.position", &[&product])
        .await?;
    if p.get::<_, String>(1) != "active" || images.is_empty() {
        return Ok(None);
    }
    let preorder = p.get::<_, bool>(2) || p.get::<_, Option<Uuid>>(3).is_some();
    let sold_out = !variants.iter().filter(|v| !v.get::<_, bool>(1)).any(|v| {
        let off = v.get::<_, Option<Json>>(2).and_then(|o| o.get("enabled").cloned()) == Some(Json::Bool(false));
        !v.get::<_, bool>(0) || v.get::<_, Option<i32>>(3).unwrap_or(0) > 0 || (preorder && !off)
    });
    if sold_out {
        return Ok(None);
    }
    let media = images
        .iter()
        .map(|r| Media { id: r.get(0), video: r.get::<_, Option<String>>(1).is_some_and(|t| t.starts_with("video/")) })
        .collect();
    Ok(Some((p.get(0), media)))
}

/// `pickRoutineProducts(tx, routine, need, now)`.
async fn pick_products(tx: &Transaction<'_>, r: &Routine, need: usize, now: i64) -> anyhow::Result<Vec<(Uuid, String, Vec<Media>)>> {
    if need == 0 {
        return Ok(vec![]);
    }
    let since = at(now - r.no_repeat_days as i64 * DAY_MS);
    let collection = if r.product_source == "collection" { r.collection_id } else { None };
    let order = if r.product_source == "random" { "random()" } else { "product.created_at desc" };
    let limit = 10i64.max(need as i64 * CANDIDATES_PER_POST);
    let rows = tx
        .q(
            &format!(
                // rust-api-ok: the fixed order clause only (newest or random), values are parameters
                "select product.id from product where product.status = 'active' \
                   and exists (select 1 from product_media pm where pm.product_id = product.id) \
                   and not exists (select 1 from social_post sp where sp.product_id = product.id and sp.status not in ('cancelled', 'failed') and sp.created_at > $1) \
                   and ($2::uuid is null or exists (select 1 from collection_product cp where cp.product_id = product.id and cp.collection_id = $2)) \
                 order by {order}, product.id asc limit $3"
            ),
            &[&since, &collection, &limit],
        )
        .await?;
    let mut picked = vec![];
    for row in &rows {
        if picked.len() >= need {
            break;
        }
        let id: Uuid = row.get(0);
        // rust-api-ok: loadPostableProduct per candidate, as TS does (at most 5 per post)
        if let Some((handle, media)) = postable(tx, id).await? {
            picked.push((id, handle, media));
        }
    }
    Ok(picked)
}

/// `automationAccounts(automation, accounts, media)`: connected accounts the routine names (or of
/// its networks), on networks that can post this picture.
fn routine_accounts(r: &Routine, accounts: &[(Uuid, String, String)], media: &[&Media]) -> Vec<Uuid> {
    let by_network = |n: &str| r.networks.is_empty() || r.networks.iter().any(|x| x == n);
    let connected = accounts.iter().filter(|a| a.2 == "connected");
    let chosen: Vec<&(Uuid, String, String)> = if !r.account_ids.is_empty() {
        connected.filter(|a| r.account_ids.contains(&a.0) && by_network(&a.1)).collect()
    } else if !r.networks.is_empty() {
        connected.filter(|a| by_network(&a.1)).collect()
    } else {
        vec![]
    };
    // `networkBlocker`: YouTube does not publish yet; the others post pictures (videos not yet).
    chosen.into_iter().filter(|a| a.1 != "youtube" && media.iter().any(|m| !m.video)).map(|a| a.0).collect()
}

/// `socialProductLink({ storefrontUrl, handle, network: 'facebook', postId, utm })`.
fn product_link(storefront: &str, handle: &str, post: Uuid, utm: bool) -> anyhow::Result<String> {
    let mut url = reqwest::Url::parse(storefront)?.join(&format!("/products/{}", encode_uri_component(handle)))?;
    if utm {
        url.query_pairs_mut()
            .append_pair("utm_source", "facebook")
            .append_pair("utm_medium", "social")
            .append_pair("utm_campaign", SOCIAL_UTM_CAMPAIGN)
            .append_pair("utm_content", &post.to_string());
    }
    Ok(url.to_string())
}

/// `createAutoPost`: the draft post with its first picture and a target per account waiting for
/// its caption; None when no account can take it.
#[allow(clippy::too_many_arguments)]
async fn create_post(tx: &Transaction<'_>, store: Uuid, r: &Routine, product: Uuid, handle: &str, media: &[Media], scheduled: i64, storefront: &str, utm: bool, accounts: &[(Uuid, String, String)]) -> anyhow::Result<Option<Uuid>> {
    let first: Vec<&Media> = media.iter().take(1).collect();
    let chosen = routine_accounts(r, accounts, &first);
    if chosen.is_empty() {
        return Ok(None);
    }
    let media_json = Json::Array(first.iter().map(|m| json!({ "mediaId": m.id.to_string(), "kind": if m.video { "video" } else { "image" }, "crop": "portrait" })).collect());
    let row = tx
        .q_opt(
            "insert into social_post (id, store_id, product_id, source, automation_id, media, scheduled_at, status, created_by) \
             values ($1, $2, $3, 'routine', $4, $5, $6, 'draft', 'automation') on conflict do nothing returning id",
            &[&Uuid::now_v7(), &store, &product, &r.id, &media_json, &at(scheduled)],
        )
        .await?;
    let Some(row) = row else { return Ok(None) };
    let post: Uuid = row.get(0);
    if !storefront.is_empty() {
        let link = product_link(storefront, handle, post, utm)?;
        tx.exec("update social_post set link_url = $1 where id = $2", &[&link, &post]).await?;
    }
    let ids: Vec<Uuid> = chosen.iter().map(|_| Uuid::now_v7()).collect();
    tx.exec(
        "insert into social_post_target (id, store_id, post_id, account_id, due_at, error_code, error_message) \
         select t.id, $2, $3, t.account_id, null, 'awaiting_caption', $5 from unnest($1::uuid[], $4::uuid[]) with ordinality as t(id, account_id, n) order by t.n \
         on conflict do nothing",
        &[&ids, &store, &post, &chosen, &AWAITING_CAPTION],
    )
    .await?;
    Ok(Some(post))
}

/// `runDueRoutines(deps, now, rand)` in one store transaction: the new posts' ids.
async fn run_due(tx: &Transaction<'_>, store: Uuid, now: i64, storefront: &str, rand: &mut (dyn FnMut() -> f64 + Send)) -> anyhow::Result<Vec<Uuid>> {
    let apps: Option<Json> = tx.q_opt("select apps from store where id = $1", &[&store]).await?.and_then(|r| r.get(0));
    if !super::apps::parse_installed(apps.as_ref()).iter().any(|a| a == SOCIAL_ID) {
        return Ok(vec![]);
    }
    // `parseSocialSettings`: only `utm` matters here (`z.boolean().catch(true)`).
    let utm = apps.as_ref().and_then(|a| a.get("settings")).and_then(|s| s.get(SOCIAL_ID)).and_then(|s| s.get("utm")).and_then(Json::as_bool).unwrap_or(true);
    let due = tx
        .q(
            "select id, account_ids, networks, days, window_from, window_to, product_source, collection_id, no_repeat_days, posts_per_day \
             from social_automation where kind = 'routine' and enabled = true and (next_run_at is null or next_run_at <= $1)",
            &[&at(now)],
        )
        .await?;
    if due.is_empty() {
        return Ok(vec![]);
    }
    let zone: Option<String> = tx.q_opt("select timezone from store where id = $1", &[&store]).await?.and_then(|r| r.get(0));
    let zone = zone.filter(|z| !z.is_empty()).unwrap_or_else(|| "Asia/Kolkata".into());
    let tz: Tz = zone.parse().map_err(|_| anyhow::anyhow!("Invalid time zone specified: {zone}"))?;
    let mut posts = vec![];
    for row in &due {
        let r = Routine {
            id: row.get(0),
            account_ids: row.get(1),
            networks: row.get(2),
            days: row.get(3),
            window_from: row.get(4),
            window_to: row.get(5),
            product_source: row.get(6),
            collection_id: row.get(7),
            no_repeat_days: row.get(8),
            // `postsPerDayFor('routine', saved)`.
            posts_per_day: (row.get::<_, i32>(9) as i64).min(ROUTINE_MAX_PER_DAY),
        };
        let plan = plan_routine_day(&r, now, tz, rand);
        let today = at(start_of_local_day(now, tz, 0));
        // rust-api-ok: one count per due routine (a few per store)
        let made: i64 = tx.q_one("select count(*)::int from social_post where automation_id = $1 and created_at >= $2", &[&r.id, &today]).await?.get::<_, i32>(0) as i64;
        let keep = (plan.times.len() as i64 - made).max(0) as usize;
        let times = &plan.times[..keep.min(plan.times.len())];
        // rust-api-ok: products per due routine (a few per store)
        let products = pick_products(tx, &r, times.len(), now).await?;
        if !products.is_empty() {
            // rust-api-ok: the store's accounts, once per routine that has products
            let accounts: Vec<(Uuid, String, String)> = tx.q("select id, network, status from social_account", &[]).await?.iter().map(|a| (a.get(0), a.get(1), a.get(2))).collect();
            for (i, (product, handle, media)) in products.iter().enumerate() {
                // rust-api-ok: one post per planned time (at most 3)
                if let Some(post) = create_post(tx, store, &r, *product, handle, media, times[i], storefront, utm, &accounts).await? {
                    posts.push(post);
                }
            }
        }
        if times.len() > products.len() {
            eprintln!("Routine made {} of {} posts: no more products to post {store}", products.len(), times.len());
        }
        let next = at(plan.next_run_at.unwrap_or(now + IDLE_MS));
        // rust-api-ok: one update per due routine
        tx.exec("update social_automation set next_run_at = $1, updated_at = $2 where id = $3", &[&next, &at(now), &r.id]).await?;
    }
    Ok(posts)
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    app_queue_meta(ctx).await?;
    let stores = store_ids(&ctx.pool, "select stores_with_due_social_routines() as id", &[]).await?;
    let fallback = std::env::var("STOREFRONT_URL").unwrap_or_default();
    let mut planned = 0;
    for store in &stores {
        let out: anyhow::Result<()> = async {
            if !installed_apps(ctx, store).await?.iter().any(|a| a == SOCIAL_ID) {
                return Ok(());
            }
            let sid: Uuid = store.parse()?;
            let fb = fallback.clone();
            let storefront = with_store(&ctx.pool, store, move |tx| async move { crate::order_notify::storefront_origin(tx, sid, &fb).await }.boxed()).await?;
            let now = now_ms();
            let posts = with_store(&ctx.pool, store, move |tx| {
                async move {
                    let mut rand = random_source();
                    run_due(tx, sid, now, &storefront, &mut *rand).await
                }
                .boxed()
            })
            .await?;
            for post in &posts {
                add_app_job(ctx, store, SOCIAL_ID, "caption", json!({ "postId": post.to_string() }), Some(&format!("caption:{post}"))).await?;
            }
            planned += posts.len();
            Ok(())
        }
        .await;
        if let Err(e) = out {
            eprintln!("social routine not planned {store}: {e:#}");
        }
    }
    if planned > 0 {
        eprintln!("social routine posts planned {planned}");
    }
    Ok(json!({ "stores": stores.len(), "planned": planned }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(s: &str) -> i64 {
        chrono::DateTime::parse_from_rfc3339(s).unwrap().timestamp_millis()
    }

    #[test]
    fn clocks() {
        assert_eq!(parse_clock("11:00"), Some(660));
        assert_eq!(parse_clock(" 9:05 "), Some(545));
        assert_eq!(parse_clock("24:00"), None);
        assert_eq!(parse_clock("9:5"), None);
    }

    #[test]
    fn zones() {
        let tz: Tz = "Asia/Kolkata".parse().unwrap();
        // 25 Dec 2026 10:00 IST is 04:30 UTC.
        let d = NaiveDate::from_ymd_opt(2026, 12, 25).unwrap();
        assert_eq!(zoned_instant(d, 600, tz), ms("2026-12-25T04:30:00Z"));
        assert_eq!(start_of_local_day(ms("2026-12-25T20:00:00Z"), tz, 0), ms("2026-12-25T18:30:00Z"));
        let ny: Tz = "America/New_York".parse().unwrap();
        // DST starts 8 Mar 2026 at 02:00: 03:00 local that day is 07:00 UTC.
        assert_eq!(zoned_instant(NaiveDate::from_ymd_opt(2026, 3, 8).unwrap(), 180, ny), ms("2026-03-08T07:00:00Z"));
        assert_eq!(local_day(ms("2026-12-27T10:00:00Z"), tz).weekday, 0);
    }

    #[test]
    fn minutes() {
        let mut half = || 0.5;
        let slots = [Slot { from: 660, to: 780 }, Slot { from: 1140, to: 1260 }];
        assert_eq!(pick_minutes(&slots, 3, &mut half), vec![720, 1200]);
        assert_eq!(slots_in_window(&slots, Slot { from: 0, to: 600 }), vec![Slot { from: 0, to: 600 }]);
    }

    #[test]
    fn links() {
        let id: Uuid = "00000000-0000-0000-0000-000000000001".parse().unwrap();
        assert_eq!(
            product_link("https://shop.test", "red mug", id, true).unwrap(),
            "https://shop.test/products/red%20mug?utm_source=facebook&utm_medium=social&utm_campaign=koomerce_social&utm_content=00000000-0000-0000-0000-000000000001"
        );
        assert_eq!(product_link("https://shop.test", "mug", id, false).unwrap(), "https://shop.test/products/mug");
    }
}
