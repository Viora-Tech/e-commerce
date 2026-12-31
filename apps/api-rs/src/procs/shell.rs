//! `store.shell` (packages/api/src/routers/shell.ts): everything the admin layout reads on
//! every page, in one transaction: the app list with each app's state, history and price
//! (`listStoreApps`), the installed apps' app bar extras (`installedAppBars`, with its
//! one-minute per-process cache), the theme logo, orders/parcels to ship, the plan usage card,
//! payments test mode, the Approvals badge, Inbox counts, unseen checkout drafts, sidebar pins
//! and warranty claims waiting. Each part is null when the member's role cannot read it.
//!
//! Falls back to TS where TS would write (a store with no `store_plan` row yet: TS creates it)
//! and where Rust does not hold the logic: an app with a `setupState` whose settings are saved
//! (Chatwoot, GrowthBook, Meilisearch, Search Console, Social, Umami), an installed app bar or
//! `lastUsed` read not copied here, an Approvals row whose permission only the undo registry
//! knows, a plan id TS does not know.
use super::zodish::{J, Z};
use super::{db_err, payment_settings, shipping_settings, In, R};
use crate::rpc::{iso, Out, V};
use crate::Ctx;
use chrono::{DateTime, Datelike, Duration, FixedOffset, TimeZone, Utc};
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

/// The deployment's apps (tools/shell_apps.ts), in `summaries()` order.
const SHELL_APPS: &str = include_str!("shell_apps.json");

struct AppDef {
    id: String,
    summary: Vec<(String, V)>,
    kind: String,
    built_in: bool,
    provider_ids: Vec<String>,
    storage_ids: Vec<String>,
    setup_state: bool,
    last_used: bool,
    app_bar: bool,
    connects_in: Option<String>,
}

fn json_to_v(v: &Value) -> V {
    match v {
        Value::Object(m) => V::O(m.iter().map(|(k, x)| (k.clone(), json_to_v(x))).collect()),
        Value::Array(a) => V::A(a.iter().map(json_to_v).collect()),
        other => V::J(other.clone()),
    }
}

fn apps() -> &'static [AppDef] {
    static APPS: OnceLock<Vec<AppDef>> = OnceLock::new();
    APPS.get_or_init(|| {
        let list: Vec<Value> = serde_json::from_str(SHELL_APPS).expect("shell_apps.json");
        list.iter()
            .map(|a| {
                let strs = |k: &str| -> Vec<String> {
                    a[k].as_array().map(|x| x.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default()
                };
                let s = &a["summary"];
                let V::O(summary) = json_to_v(s) else { panic!("summary not an object") };
                AppDef {
                    id: s["id"].as_str().unwrap_or("").to_string(),
                    summary,
                    kind: s["kind"].as_str().unwrap_or("").to_string(),
                    built_in: s["builtIn"].as_bool().unwrap_or(false),
                    provider_ids: strs("providerIds"),
                    storage_ids: strs("storageIds"),
                    setup_state: a["setupState"].as_bool().unwrap_or(false),
                    last_used: a["lastUsed"].as_bool().unwrap_or(false),
                    app_bar: a["appBar"].as_bool().unwrap_or(false),
                    connects_in: a["connectsIn"].as_str().map(String::from),
                }
            })
            .collect()
    })
}

fn ist() -> FixedOffset {
    FixedOffset::east_opt(5 * 3600 + 1800).expect("ist")
}

/// `startOfMonth(now)` in India time.
fn ist_month_start(now: DateTime<Utc>) -> DateTime<Utc> {
    let wall = now.with_timezone(&ist()).date_naive();
    let first = wall.with_day(1).expect("day 1").and_hms_opt(0, 0, 0).expect("midnight");
    ist().from_local_datetime(&first).single().expect("ist").with_timezone(&Utc)
}

/// "2026-27": the Indian financial year (April to March) `now` falls in.
fn numbering_year(now: DateTime<Utc>) -> String {
    let wall = now.with_timezone(&ist());
    let start = if wall.month0() >= 3 { wall.year() } else { wall.year() - 1 };
    format!("{start}-{:02}", (start + 1).rem_euclid(100))
}

/// `n.toLocaleString('en-IN')` for a whole number: 1,23,456.
pub(super) fn en_in(n: i64) -> String {
    let neg = n < 0;
    let d = n.unsigned_abs().to_string();
    let out = if d.len() <= 3 {
        d
    } else {
        let (head, tail) = d.split_at(d.len() - 3);
        let mut groups: Vec<String> = vec![];
        let mut h = head.to_string();
        while h.len() > 2 {
            groups.insert(0, h[h.len() - 2..].to_string());
            h.truncate(h.len() - 2);
        }
        if !h.is_empty() {
            groups.insert(0, h);
        }
        format!("{},{tail}", groups.join(","))
    };
    if neg {
        format!("-{out}")
    } else {
        out
    }
}

/// `plainProblem`.
fn plain_problem(raw: Option<String>) -> Option<String> {
    static R: OnceLock<Regex> = OnceLock::new();
    let raw = raw.filter(|s| !s.is_empty())?;
    if R.get_or_init(|| Regex::new(r"(?i)stalled|timed? ?out|ETIMEDOUT|ECONNRESET").expect("re")).is_match(&raw) {
        return Some("The last run stopped before it finished. Run it again.".into());
    }
    Some(raw)
}

// ---------------------------------------------------------------- settings blobs

/// `parseAppsSettings`: (installed, settings) or the defaults when the blob fails.
pub(super) fn apps_settings(raw: Option<&Value>) -> (Vec<String>, Option<serde_json::Map<String, Value>>) {
    let installed = super::dashboard::apps_installed(raw);
    let settings = match raw {
        Some(Value::Object(a)) => match (a.get("installed"), a.get("settings")) {
            // apps_installed returns [] for a failing blob; a failing blob has no settings either.
            (_, Some(Value::Object(s))) if installed_ok(a) => Some(s.clone()),
            _ => None,
        },
        _ => None,
    };
    (installed, settings)
}

fn installed_ok(a: &serde_json::Map<String, Value>) -> bool {
    match a.get("installed") {
        None => true,
        Some(Value::Array(xs)) => xs.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty())),
        _ => false,
    }
}

fn simple_enabled(raw: Option<&Value>, extra: Vec<(&'static str, Z)>) -> Vec<String> {
    let mut shape = vec![
        ("enabled", Z::arr(Z::str(1, usize::MAX), 0, usize::MAX).def(|| J::Arr(vec![]))),
        (
            "providers",
            Z::Rec(Box::new(Z::str(0, usize::MAX)), Box::new(Z::Rec(Box::new(Z::str(0, usize::MAX)), Box::new(Z::str(0, usize::MAX))))).def(J::obj),
        ),
    ];
    shape.extend(extra);
    let Some(input) = raw.map(J::from_value) else { return vec![] };
    match Z::obj(shape).parse(Some(&input)) {
        Ok(Some(out)) => match out.get("enabled") {
            Some(J::Arr(a)) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
            _ => vec![],
        },
        _ => vec![],
    }
}

/// `parseNotificationSettings(raw).enabled`.
fn notification_enabled(raw: Option<&Value>) -> Vec<String> {
    simple_enabled(
        raw,
        vec![
            ("recoverAbandoned", Z::Bool.def(|| J::Bool(false))),
            ("off", Z::arr(Z::str(1, 64), 0, 64).def(|| J::Arr(vec![]))),
        ],
    )
}

/// `parseStorageSettings(raw).enabled`.
fn storage_enabled(raw: Option<&Value>) -> Vec<String> {
    let int0 = || Z::int(0.0, 9_007_199_254_740_991.0);
    simple_enabled(
        raw,
        vec![(
            "migration",
            Z::obj(vec![
                ("targetProviderId", Z::str(1, usize::MAX)),
                ("status", Z::Enum(&["running", "done", "failed"])),
                ("total", int0()),
                ("done", int0()),
                ("failed", int0()),
                ("startedAt", Z::str(0, usize::MAX)),
                ("updatedAt", Z::str(0, usize::MAX)),
                ("error", Z::str(0, usize::MAX).opt()),
            ])
            .nullable()
            .def(|| J::Null),
        )],
    )
}

// ---------------------------------------------------------------- billing

const PLAN_IDS: [&str; 4] = ["starter", "growth", "pro", "scale"];
/// `PLANS[plan]`: (orders a month, fee basis points).
fn plan_limits(plan: &str) -> Option<(i64, i64)> {
    match plan {
        "starter" => Some((50, 100)),
        "growth" => Some((200, 75)),
        "pro" => Some((500, 50)),
        "scale" => Some((2000, 0)),
        _ => None,
    }
}
/// `APP_PRICING`: (id, includedFrom, pricePaise), in its key order.
pub(super) const APP_PRICING: [(&str, &str, i64); 7] = [
    ("reviews", "growth", 19_900),
    ("back-in-stock", "growth", 14_900),
    ("forms", "growth", 9_900),
    ("affiliates", "growth", 29_900),
    ("social", "growth", 19_900),
    ("emi-pay-later", "pro", 14_900),
    ("google-search-console", "pro", 19_900),
];
const GRACE_DAYS: i64 = 7;

fn rank(plan: &str) -> i64 {
    PLAN_IDS.iter().position(|p| *p == plan).map(|i| i as i64).unwrap_or(-1)
}

struct PlanRow {
    plan: String,
    status: String,
    unlimited: bool,
}

/// `ensureStorePlan` (`store_plan_row.rs` makes the trial row when missing).
async fn store_plan(ctx: &Ctx<'_>) -> R<PlanRow> {
    super::store_plan_row::ensure(ctx).await?;
    let r = super::query_opt_c(ctx, r#"select "plan", "status", "unlimited" from "store_plan" where "store_plan"."store_id" = $1"#, &[&ctx.scope.member.store_id]).await?
        .ok_or_else(|| Out::Fallback("store_plan missing after ensureStorePlan (TS throws)".into()))?;
    let plan: String = r.get(0);
    if plan_limits(&plan).is_none() {
        return Err(Out::Fallback(format!("unknown plan {plan}")));
    }
    Ok(PlanRow { plan, status: r.get(1), unlimited: r.get(2) })
}

/// `planUsageCard`: the sidebar's "Orders this month · 142 of 200" (also `billing.usage`).
pub(super) async fn usage_card(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<V> {
    let plan = store_plan(ctx).await?;
    let (limit, fee) = plan_limits(&plan.plan).expect("known plan");
    let used: i32 = super::query_one_c(ctx, 
            r#"select count(*)::int from "order" where ("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and "order"."is_test" = false and "order"."placed_at" >= $1)"#,
            &[&ist_month_start(now)],
        ).await?
        .get(0);
    Ok(V::obj()
        .set("plan", plan.plan)
        .set("status", plan.status)
        .set("unlimited", plan.unlimited)
        .set("used", used as i64)
        .set("limit", limit)
        .set("feeBasisPoints", fee)
        .build())
}

/// `storeAppAccess`: each priced app's access, by id.
async fn app_access(ctx: &Ctx<'_>, plan: &str, now: DateTime<Utc>) -> R<HashMap<&'static str, V>> {
    let rows = super::query_c(ctx, 
            r#"select "plugin_id", "status", "period_end", "paid_at" from "app_purchase" where "app_purchase"."store_id" = $1 order by "app_purchase"."period_end" desc"#,
            &[&ctx.scope.member.store_id],
        ).await?;
    type Buy = (String, String, DateTime<Utc>, Option<DateTime<Utc>>);
    let rows: Vec<Buy> = rows.iter().map(|r| (r.get(0), r.get(1), r.get(2), r.get(3))).collect();
    let mut bought: HashMap<String, (DateTime<Utc>, bool)> = HashMap::new();
    for (pid, status, end, paid) in &rows {
        if bought.contains_key(pid) || paid.is_none() {
            continue;
        }
        let renewing = rows.iter().any(|(p, s, _, pa)| p == pid && s == "due" && pa.is_none());
        let until = if renewing { *end + Duration::days(GRACE_DAYS) } else { *end };
        bought.insert(pid.clone(), (until, status == "active"));
    }
    let mut out = HashMap::new();
    for (id, from, price) in APP_PRICING {
        let v = if rank(plan) >= rank(from) {
            V::obj().set("state", "included").set("plan", plan).build()
        } else if let Some((until, renews)) = bought.get(id).filter(|(u, _)| *u > now) {
            V::obj().set("state", "bought").set("until", V::Date(*until)).set("renews", *renews).build()
        } else {
            V::obj().set("state", "buy").set("pricePaise", price).set("includedFrom", from).build()
        };
        out.insert(id, v);
    }
    Ok(out)
}

/// `accessForApp(tx, storeId, id)` (apps.install's guard): free when the app is not priced, else
/// its access as `storeAppAccess` gives it (no `store_plan` row hands back: TS creates it).
pub(super) async fn access_for_app(ctx: &Ctx<'_>, id: &str, now: DateTime<Utc>) -> R<V> {
    if !APP_PRICING.iter().any(|(p, _, _)| *p == id) {
        return Ok(V::obj().set("state", "free").build());
    }
    let plan = store_plan(ctx).await?;
    let mut all = app_access(ctx, &plan.plan, now).await?;
    all.remove(id).ok_or_else(|| Out::Fallback("priced app without access".into()))
}

/// `storeAppAccess(tx, storeId)`: every priced app's access, in `APP_PRICING` order (no
/// `store_plan` row hands back: TS creates it).
pub(super) async fn store_app_access(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<V> {
    let plan = store_plan(ctx).await?;
    let mut all = app_access(ctx, &plan.plan, now).await?;
    Ok(V::O(APP_PRICING.iter().filter_map(|(id, _, _)| all.remove(id).map(|v| (id.to_string(), v))).collect()))
}

// ---------------------------------------------------------------- the app list

struct Activity {
    at: DateTime<Utc>,
    summary: Option<String>,
}
/// `newer(a, b)`: b only when strictly newer.
fn newer(a: Option<Activity>, b: Option<Activity>) -> Option<Activity> {
    match (a, b) {
        (None, b) => b,
        (a, None) => a,
        (Some(a), Some(b)) => Some(if b.at > a.at { b } else { a }),
    }
}

/// Runs `q` in a savepoint (like TS's `tx.transaction(...)` inside a request): a failure rolls
/// back to it and reads as None, leaving the request's transaction usable.
async fn in_savepoint(ctx: &Ctx<'_>, q: &str, params: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> R<Option<Vec<tokio_postgres::Row>>> {
    ctx.tx.batch_execute("savepoint api_rs_sp").await.map_err(db_err)?;
    let st = ctx.tx.prepare_cached(q).await.map_err(db_err)?;
    match ctx.tx.query(&st, params).await {
        Ok(rows) => {
            ctx.tx.batch_execute("release savepoint api_rs_sp").await.map_err(db_err)?;
            Ok(Some(rows))
        }
        Err(e) => {
            eprintln!("api-rs shell read failed (as TS, shown as nothing): {e}");
            ctx.tx.batch_execute("rollback to savepoint api_rs_sp; release savepoint api_rs_sp").await.map_err(db_err)?;
            Ok(None)
        }
    }
}

/// A plugin's `lastUsed` read (Back in stock, Forms, Reviews).
async fn last_used(ctx: &Ctx<'_>, id: &str) -> R<Option<Activity>> {
    let (table, summary) = match id {
        "back-in-stock" => ("back_in_stock_signup", "Got a Notify me signup"),
        "forms" => ("contact_message", "Got a form message"),
        "reviews" => ("review", "Got a review"),
        _ => return Err(Out::Fallback(format!("app {id} has a lastUsed read not in Rust"))),
    };
    let q = format!(r#"select "created_at" from "{table}" where "{table}"."store_id" = $1 order by "{table}"."created_at" desc limit 1"#);
    let rows = in_savepoint(ctx, &q, &[&ctx.scope.member.store_id]).await?;
    Ok(rows.and_then(|r| r.first().map(|row| Activity { at: row.get(0), summary: Some(summary.into()) })))
}

pub(super) struct AppsOut {
    pub(super) list: V,
    installed: Vec<String>,
}

/// `listStoreApps`: `storeAppSummaries` + `storeAppAccess`.
pub(super) async fn list_store_apps(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<AppsOut> {
    let store_id = ctx.scope.member.store_id;
    let row = super::query_opt_c(ctx, r#"select "apps", "payments", "shipping", "notifications", "storage" from "store" where "store"."id" = $1"#, &[&store_id]).await?;
    let get = |i: usize| -> Option<Value> { row.as_ref().and_then(|r| r.get(i)) };
    let (apps_raw, pay, ship, notif, stor) = (get(0), get(1), get(2), get(3), get(4));
    let (installed_list, app_settings) = if row.is_some() { apps_settings(apps_raw.as_ref()) } else { (vec![], None) };
    let mut connected_ids: Vec<String> = vec![];
    let mut off_ids: Vec<String> = vec![];
    if row.is_some() {
        connected_ids.extend(payment_settings::enabled(pay.as_ref()));
        let ship_parsed = shipping_settings::parse_shipping_settings(ship.as_ref());
        if let Some(J::Arr(a)) = ship_parsed.get("enabled") {
            connected_ids.extend(a.iter().filter_map(|x| x.as_str().map(String::from)));
        }
        if let Some(J::Arr(a)) = ship_parsed.get("inactive") {
            off_ids.extend(a.iter().filter_map(|x| x.as_str().map(String::from)));
        }
        connected_ids.extend(notification_enabled(notif.as_ref()));
        connected_ids.extend(storage_enabled(stor.as_ref()));
    }

    let hist = super::query_c(ctx, 
            r#"select "plugin_id", "installed_at", "installed_by", "last_activity", "last_activity_at", "last_error" from "app_installation" where "app_installation"."store_id" = $1"#,
            &[&store_id],
        ).await?;
    type Hist = (Option<DateTime<Utc>>, Option<String>, Option<String>, Option<DateTime<Utc>>, Option<String>);
    let mut history: HashMap<String, Hist> = HashMap::new();
    for r in &hist {
        history.insert(r.get(0), (r.get(1), r.get(2), r.get(3), r.get(4), r.get(5)));
    }
    let plan = store_plan(ctx).await?;
    let pricing = app_access(ctx, &plan.plan, now).await?;

    let mut user_ids: Vec<String> = vec![];
    for h in history.values() {
        if let Some(u) = &h.1 {
            if !user_ids.contains(u) {
                user_ids.push(u.clone());
            }
        }
    }
    let mut names: HashMap<String, String> = HashMap::new();
    if !user_ids.is_empty() {
        let rows = super::query_c(ctx, r#"select "id", "name" from "user" where "user"."id" = any($1)"#, &[&user_ids]).await?;
        for r in rows {
            names.insert(r.get(0), r.get(1));
        }
    }

    // appStates
    struct State<'a> {
        def: &'a AppDef,
        installed: bool,
        connected: bool,
        has_credentials: bool,
        own_problem: Option<String>,
    }
    let mut states = Vec::new();
    for def in apps() {
        let has_credentials = def.kind == "connection" && def.provider_ids.iter().any(|p| connected_ids.contains(p));
        let installed = def.built_in || installed_list.contains(&def.id) || has_credentials;
        let own: Option<(bool, Option<String>)> = if def.setup_state {
            // Unsaved settings parse to each app's defaults: not connected, no problem.
            match app_settings.as_ref().and_then(|s| s.get(&def.id)) {
                None => Some((false, None)),
                Some(_) => return Err(Out::Fallback(format!("app {} decides set-up from its saved settings", def.id))),
            }
        } else {
            None
        };
        let connected = if def.kind == "builtin" {
            installed
        } else if !def.provider_ids.is_empty() {
            has_credentials
        } else {
            own.as_ref().map(|o| o.0).unwrap_or(installed)
        };
        states.push(State { def, installed, connected, has_credentials, own_problem: own.and_then(|o| o.1) });
    }

    // derivedActivity
    let media = super::query_c(ctx, r#"select "provider", max("created_at") from "media" where "media"."store_id" = $1 group by "media"."provider""#, &[&store_id]).await?;
    let files: HashMap<String, DateTime<Utc>> = media
        .iter()
        .filter_map(|r| {
            let p: Option<String> = r.get(0);
            let at: Option<DateTime<Utc>> = r.get(1);
            match (p, at) {
                (Some(p), Some(at)) if !p.is_empty() => Some((p, at)),
                _ => None,
            }
        })
        .collect();
    let mut derived: HashMap<String, Activity> = HashMap::new();
    for s in &states {
        if !s.installed {
            continue;
        }
        let id = &s.def.id;
        for f in &s.def.storage_ids {
            if let Some(at) = files.get(f) {
                let prev = derived.remove(id);
                if let Some(a) = newer(prev, Some(Activity { at: *at, summary: Some("Stored a file".into()) })) {
                    derived.insert(id.clone(), a);
                }
            }
        }
        if s.def.last_used {
            if let Some(used) = last_used(ctx, id).await? {
                let prev = derived.remove(id);
                if let Some(a) = newer(prev, Some(used)) {
                    derived.insert(id.clone(), a);
                }
            }
        }
    }

    let mut list = Vec::new();
    for s in states {
        let def = s.def;
        let h = history.get(&def.id);
        let recorded = h.and_then(|h| h.3.map(|at| Activity { at, summary: h.2.clone() }));
        let activity = if s.installed { newer(recorded, derived.remove(&def.id)) } else { None };
        let problem = if s.installed { plain_problem(h.and_then(|h| h.4.clone())).or(s.own_problem.clone()) } else { None };
        let status = if !s.installed {
            V::Null
        } else if problem.is_some() {
            V::from("error")
        } else if s.connected {
            V::from("connected")
        } else {
            V::from("needsSetup")
        };
        let mut o = def.summary.clone();
        let mut put = |k: &str, v: V| super::put(&mut o, k, v);
        put("installed", V::Bool(s.installed));
        put("connected", V::Bool(s.connected));
        put("switchedOff", V::Bool(s.connected && def.provider_ids.iter().any(|p| off_ids.contains(p))));
        put("status", status);
        put("problem", problem.map(V::S).unwrap_or(V::Null));
        put("installedAt", h.and_then(|h| h.0).map(|d| V::S(iso(&d))).unwrap_or(V::Null));
        put("installedBy", h.and_then(|h| h.1.as_ref()).and_then(|u| names.get(u)).map(|n| V::S(n.clone())).unwrap_or(V::Null));
        put("lastActivity", activity.as_ref().and_then(|a| a.summary.clone()).map(V::S).unwrap_or(V::Null));
        put("lastActivityAt", activity.as_ref().map(|a| V::S(iso(&a.at))).unwrap_or(V::Null));
        put("connectsIn", def.connects_in.clone().map(V::S).unwrap_or(V::Null));
        put("canDisconnect", V::Bool(!def.provider_ids.is_empty() && s.has_credentials));
        let billing = pricing.get(def.id.as_str()).cloned().unwrap_or_else(|| V::obj().set("state", "free").build());
        put("billing", billing);
        list.push(V::O(o));
    }
    let installed = apps().iter().zip(list.iter()).filter(|(_, v)| matches!(v, V::O(o) if matches!(super::field(o, "installed"), V::Bool(true)))).map(|(d, _)| d.id.clone()).collect();
    Ok(AppsOut { list: V::A(list), installed })
}

// ---------------------------------------------------------------- app bars

const APP_BAR_TTL_MS: u128 = 60_000;
const APP_BAR_CACHE_MAX: usize = 500;

struct CachedBar {
    at: Instant,
    seq: u64,
    asked: Vec<(String, bool)>,
    extras: Option<V>,
}

fn bar_cache() -> &'static Mutex<(u64, HashMap<String, CachedBar>)> {
    static C: OnceLock<Mutex<(u64, HashMap<String, CachedBar>)>> = OnceLock::new();
    C.get_or_init(|| Mutex::new((0, HashMap::new())))
}

/// `clean(summary)`: an empty pill and zero counts drop out; nothing left → None.
fn clean(pill: Option<(String, &str, Option<DateTime<Utc>>)>, counts: Vec<(&str, i64)>) -> Option<V> {
    let label = pill.as_ref().map(|p| super::dashboard::js_trim(&p.0).to_string()).unwrap_or_default();
    let counts: Vec<(String, V)> = counts.into_iter().filter(|(_, n)| *n > 0).map(|(k, n)| (k.to_string(), V::I(n))).collect();
    if label.is_empty() && counts.is_empty() {
        return None;
    }
    let pill = if label.is_empty() {
        V::Null
    } else {
        let (_, tone, at) = pill.expect("pill");
        V::obj().set("label", label).set("tone", tone).set("at", at.map(V::Date).unwrap_or(V::Null)).build()
    };
    Some(V::obj().set("statusPill", pill).set("pageCounts", V::O(counts)).build())
}

type BarRead = (Option<(String, &'static str, Option<DateTime<Utc>>)>, Vec<(&'static str, i64)>);

/// One app's `appBar` read: Ok(None) = the read answered null; Err(()) = it failed (savepoint).
async fn read_bar(ctx: &Ctx<'_>, id: &str, asked: &mut Vec<(String, bool)>, now: DateTime<Utc>) -> R<Result<Option<BarRead>, ()>> {
    let sid = ctx.scope.member.store_id;
    let mut ask = |p: &str| {
        let a = ctx.scope.can(p);
        asked.retain(|(x, _)| x != p);
        asked.push((p.to_string(), a));
        a
    };
    match id {
        "gst-invoices" => {
            let count = ask("orders.read");
            let waiting = if count {
                r#"(select count(*)::int from "invoice" where ("invoice"."store_id" = $1 and ("invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'draft' and not exists (select 1 from "order" where "order"."id" = "invoice"."order_id" and "order"."status" = 'cancelled') and not exists (select 1 from "invoice" as done
    where done.order_id = "invoice"."order_id" and done.kind = 'tax_invoice' and done.status = 'issued'
      and (done.fulfillment_order_id is null or "invoice"."fulfillment_order_id" is null
        or done.fulfillment_order_id = "invoice"."fulfillment_order_id")))))"#
            } else {
                "0"
            };
            let q = format!(
                r#"select {waiting} as waiting, coalesce(
      (select nullif("invoice_settings"."settings"->'seller'->>'gstin', '') from "invoice_settings"
        where "invoice_settings"."store_id" = $1),
      (select nullif("store"."gstin", '') from "store" where "store"."id" = $1)) as gstin"#
            );
            let Some(rows) = in_savepoint(ctx, &q, &[&sid]).await? else { return Ok(Err(())) };
            let (waiting, gstin): (i64, Option<String>) = rows.first().map(|r| (r.get::<_, i32>(0) as i64, r.get(1))).unwrap_or((0, None));
            let year = numbering_year(now);
            let pill = match gstin {
                Some(g) => (format!("GSTIN {g} · numbering {year}"), "neutral", None),
                None => (format!("No GSTIN yet · numbering {year}"), "attention", None),
            };
            Ok(Ok(Some((Some(pill), if count { vec![("", waiting)] } else { vec![] }))))
        }
        "quantity-breaks" => {
            if !ask("discounts.read") {
                return Ok(Ok(None));
            }
            let q = r#"select count(*)::int, (count(*) filter (where "discount"."status" = 'active'
        and ("discount"."starts_at" is null or "discount"."starts_at" <= now())
        and ("discount"."ends_at" is null or "discount"."ends_at" > now())))::int from "quantity_break_deal" inner join "discount" on "discount"."id" = "quantity_break_deal"."discount_id""#;
            let Some(rows) = in_savepoint(ctx, q, &[]).await? else { return Ok(Err(())) };
            let (deals, live) = rows.first().map(|r| (r.get::<_, i32>(0) as i64, r.get::<_, i32>(1) as i64)).unwrap_or((0, 0));
            let label = if live == 0 { "No deal live".to_string() } else { format!("{live} {} live", if live == 1 { "deal" } else { "deals" }) };
            Ok(Ok(Some((Some((label, if live > 0 { "success" } else { "neutral" }, None)), vec![("deals", deals)]))))
        }
        "delivery-options" => {
            if !ask("settings.read") {
                return Ok(Ok(None));
            }
            let q = r#"select count(*)::int, (select count(*) from "delivery_route_rule")::int from "delivery_option""#;
            let Some(rows) = in_savepoint(ctx, q, &[]).await? else { return Ok(Err(())) };
            let (o, r) = rows.first().map(|r| (r.get::<_, i32>(0) as i64, r.get::<_, i32>(1) as i64)).unwrap_or((0, 0));
            Ok(Ok(Some((None, vec![("options", o), ("rules", r)]))))
        }
        "back-in-stock" => {
            if !ask("settings.read") {
                return Ok(Ok(None));
            }
            let q = r#"select count(*)::int, count(distinct "variant_id")::int from "back_in_stock_signup" where ("back_in_stock_signup"."store_id" = $1 and "back_in_stock_signup"."status" in ('confirmed', 'pending_confirmation'))"#;
            let Some(rows) = in_savepoint(ctx, q, &[&sid]).await? else { return Ok(Err(())) };
            let (shoppers, variants) = rows.first().map(|r| (r.get::<_, i32>(0) as i64, r.get::<_, i32>(1) as i64)).unwrap_or((0, 0));
            if shoppers == 0 {
                return Ok(Ok(None));
            }
            let who = if shoppers == 1 { "1 shopper".to_string() } else { format!("{} shoppers", en_in(shoppers)) };
            let what = if variants == 1 { "1 variant".to_string() } else { format!("{} variants", en_in(variants)) };
            Ok(Ok(Some((Some((format!("{who} waiting on {what}"), "neutral", None)), vec![("signups", shoppers)]))))
        }
        "delhivery" | "rapidshyp" | "shipway" => {
            if !ask("orders.read") {
                return Ok(Ok(None));
            }
            let q = r#"select (count(*) filter (where "shipment"."status" in ('picked_up', 'in_transit', 'out_for_delivery')))::int, max("shipment"."updated_at") from "shipment" where ("shipment"."store_id" = $1 and "shipment"."provider" = $2)"#;
            let provider = id.to_string();
            let Some(rows) = in_savepoint(ctx, q, &[&sid, &provider]).await? else { return Ok(Err(())) };
            let (moving, last): (i64, Option<DateTime<Utc>>) = rows.first().map(|r| (r.get::<_, i32>(0) as i64, r.get(1))).unwrap_or((0, None));
            let Some(last) = last else {
                return Ok(Ok(Some((Some(("No parcels booked yet".into(), "neutral", None)), vec![]))));
            };
            let recent = (now - last).num_milliseconds() < 2 * 24 * 60 * 60 * 1000;
            let label = if recent { "API key working · last tracking update" } else { "Last tracking update" };
            Ok(Ok(Some((Some((label.into(), "success", Some(super::dashboard::ms(last)))), vec![("shipments", moving)]))))
        }
        _ => Err(Out::Fallback(format!("app bar of {id} not in Rust"))),
    }
}

/// `installedAppBars`.
async fn installed_app_bars(ctx: &Ctx<'_>, installed: &[String], fresh: bool, now: DateTime<Utc>) -> R<V> {
    let store = ctx.scope.member.store_id.to_string();
    let mut out: Vec<(String, V)> = vec![];
    for def in apps() {
        if !def.app_bar || !installed.contains(&def.id) {
            continue;
        }
        let key = format!("{store}:{}", def.id);
        if !fresh {
            let c = bar_cache().lock().expect("bar cache");
            if let Some(hit) = c.1.get(&key) {
                if hit.at.elapsed().as_millis() <= APP_BAR_TTL_MS && hit.asked.iter().all(|(p, a)| ctx.scope.can(p) == *a) {
                    if let Some(x) = &hit.extras {
                        out.push((def.id.clone(), x.clone()));
                    }
                    continue;
                }
            }
        }
        let mut asked: Vec<(String, bool)> = vec![];
        let read = read_bar(ctx, &def.id, &mut asked, now).await?;
        let (failed, extras) = match read {
            Err(()) => (true, None),
            Ok(None) => (false, None),
            Ok(Some((pill, counts))) => (false, clean(pill, counts)),
        };
        if !failed {
            let mut c = bar_cache().lock().expect("bar cache");
            c.0 += 1;
            let seq = c.0;
            c.1.insert(key, CachedBar { at: Instant::now(), seq, asked, extras: extras.clone() });
            while c.1.len() > APP_BAR_CACHE_MAX {
                let oldest = c.1.iter().min_by_key(|(_, v)| v.seq).map(|(k, _)| k.clone());
                match oldest {
                    Some(k) => c.1.remove(&k),
                    None => break,
                };
            }
        }
        if let Some(x) = extras {
            out.push((def.id.clone(), x));
        }
    }
    Ok(V::O(out))
}

// ---------------------------------------------------------------- small parts

/// `approvalCounts`.
pub(super) async fn approval_counts(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<V> {
    let user = &ctx.scope.member.user_id;
    let since = now - Duration::days(30);
    let rows = super::query_c(ctx, 
            r#"select "user_id", "status", "tool", "input", "permission", "expires_at", "outcome_seen_at", "needs_approver" from "ai_action" where (("ai_action"."needs_approver" = true or ("ai_action"."source" = 'mcp' and "ai_action"."user_id" = $1)) and "ai_action"."created_at" >= $2)"#,
            &[user, &since],
        ).await?;
    let (mut waiting, mut outcomes) = (0i64, 0i64);
    let mut counted: Vec<String> = vec![];
    for r in rows {
        let uid: Option<String> = r.get(0);
        let status: String = r.get(1);
        let tool: String = r.get(2);
        let input: Option<Value> = r.get(3);
        let permission: Option<String> = r.get(4);
        let expires: DateTime<Utc> = r.get(5);
        let seen: Option<DateTime<Utc>> = r.get(6);
        let needs: bool = r.get(7);
        let open = status == "proposed" && expires > now;
        if !needs {
            if open {
                waiting += 1;
            }
        } else if uid.as_deref() == Some(user.as_str()) {
            if !open && status != "proposed" && seen.is_none() {
                outcomes += 1;
            }
        } else if open {
            let may = if ctx.scope.is_owner {
                true
            } else if !ctx.scope.can("approvals.manage") {
                false
            } else {
                let p = permission.filter(|p| crate::scope::ALL_PERMISSIONS.contains(&p.as_str()));
                let Some(p) = p else {
                    return Err(Out::Fallback("approval row whose permission only the undo registry knows".into()));
                };
                ctx.scope.can(&p) && !ctx.scope.needs_approval.contains(&p)
            };
            if may {
                let raw = input.as_ref().and_then(|i| i.get("raw")).cloned().unwrap_or(Value::Null);
                let key = format!("{tool}|{}", canonical(&raw));
                if !counted.contains(&key) {
                    waiting += 1;
                }
                counted.push(key);
            }
        }
    }
    Ok(V::obj().set("waiting", waiting).set("outcomes", outcomes).build())
}

/// `canonical` (duplicates.ts): JSON with object keys sorted (UTF-16 order).
fn canonical(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            let parts: Vec<String> = keys.iter().map(|k| format!("{}:{}", Value::String((*k).clone()), canonical(&m[*k]))).collect();
            format!("{{{}}}", parts.join(","))
        }
        other => other.to_string(),
    }
}

/// `parseSidebarPins`.
fn sidebar_pins(v: Option<Value>) -> V {
    let Some(Value::Array(a)) = v else { return V::Null };
    let mut keys: Vec<String> = vec![];
    for k in a {
        if let Value::String(s) = k {
            let n = s.encode_utf16().count();
            if n > 0 && n <= 200 && !keys.contains(&s) {
                keys.push(s);
            }
        }
    }
    keys.truncate(100);
    V::A(keys.into_iter().map(V::S).collect())
}

pub async fn shell(ctx: &Ctx<'_>, i: In) -> R<V> {
    let fresh = match i.raw() {
        Value::Null => false,
        Value::Object(_) => i.opt_bool("freshCounts")? == Some(true),
        _ => return Err(super::bad_input("not an object")),
    };
    let now = super::dashboard::ms(Utc::now());
    let sid = ctx.scope.member.store_id;
    let uid = &ctx.scope.member.user_id;
    let can = |p: &str| ctx.scope.can(p);
    let settings = can("settings.read");

    let (apps_v, bars) = if settings {
        let a = list_store_apps(ctx, now).await?;
        let bars = installed_app_bars(ctx, &a.installed, fresh, now).await?;
        (a.list, bars)
    } else {
        (V::Null, V::Null)
    };
    let logo = if can("online_store.read") {
        let r = super::query_c(ctx, r#"select "settings" #>> '{brand,logo,url}' from "theme" where "theme"."role" = 'main'"#, &[]).await?;
        r.first().and_then(|r| r.get::<_, Option<String>>(0)).map(V::S).unwrap_or(V::Null)
    } else {
        V::Null
    };
    let to_ship = if can("orders.read") {
        let q = r#"select count(*) from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" left join "customer" on "customer"."id" = "order"."customer_id" left join "fulfillment_order" "open_parcel" on ("open_parcel"."order_id" = "order"."id" and "open_parcel"."status" in ('open', 'on_hold') and "open_parcel"."held_at" is null and exists (select 1 from "fulfillment_order_line" fol where fol.fulfillment_order_id = "open_parcel"."id" and fol.quantity > fol.fulfilled_quantity)) where ("order"."payment_status" in ('paid', 'partially_paid') and "order"."fulfillment_status" in ('unfulfilled', 'partially_fulfilled') and "order"."status" != 'cancelled' and exists (select 1 from "order_line" l where l.order_id = "order"."id" and l.requires_shipping and not l.gift_card) and not exists (select 1 from "fulfillment_order" where "fulfillment_order"."order_id" = "order"."id" and "fulfillment_order"."held_at" is not null and "fulfillment_order"."status" in ('open', 'on_hold')) and not ("order"."tags" && array['hold', 'on-hold']::text[]))"#;
        let parcels: i64 = super::query_one_c(ctx, q, &[]).await?.get(0);
        let orders = match super::orders::to_ship_count(ctx).await? {
            V::I(n) => n,
            _ => 0,
        };
        V::obj().set("orders", orders).set("parcels", parcels).build()
    } else {
        V::Null
    };
    let usage = if settings { usage_card(ctx, now).await? } else { V::Null };
    let test_mode = if settings {
        let r = super::query_opt_c(ctx, r#"select "payments" from "store" where "store"."id" = $1"#, &[&sid]).await?;
        let raw: Option<Value> = r.and_then(|r| r.get(0));
        payment_settings::test_mode(raw.as_ref())
    } else {
        false
    };
    let approvals = approval_counts(ctx, now).await?;
    let inbox = if can("inbox.read") {
        let r = super::query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&sid]).await?;
        let raw: Option<Value> = r.and_then(|r| r.get(0));
        if super::dashboard::apps_installed(raw.as_ref()).iter().any(|a| a == "inbox") {
            let r = super::query_one_c(ctx, 
                    r#"select count(*) filter (where "inbox_conversation"."status" = 'open')::int, count(*) filter (where "inbox_conversation"."status" = 'open' and "inbox_conversation"."needs_human")::int, count(*) filter (where "inbox_conversation"."status" = 'open' and "inbox_conversation"."assignee_user_id" = $1)::int, count(*) filter (where "inbox_conversation"."status" = 'open' and "inbox_conversation"."assignee_user_id" is null)::int, count(*) filter (where "inbox_conversation"."status" = 'closed')::int, count(*) filter (where "inbox_conversation"."status" in ('open', 'closed'))::int, count(*) filter (where "inbox_conversation"."status" = 'blocked')::int, count(*) filter (where "inbox_conversation"."status" = 'open' and "inbox_conversation"."unread_staff" > 0)::int from "inbox_conversation""#,
                    &[uid],
                ).await?;
            let n = |k: usize| V::I(r.get::<_, i32>(k) as i64);
            V::obj()
                .set("open", n(0))
                .set("needs_person", n(1))
                .set("mine", n(2))
                .set("unassigned", n(3))
                .set("closed", n(4))
                .set("all", n(5))
                .set("blocked", n(6))
                .set("unread", n(7))
                .build()
        } else {
            V::Null
        }
    } else {
        V::Null
    };
    let drafts = if can("drafts.read") {
        let seen: Option<DateTime<Utc>> = super::query_opt_c(ctx, r#"select "drafts_seen_at" from "store_member" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#, &[&sid, uid]).await?
            .and_then(|r| r.get(0));
        let base = r#"select count(*) from "order" where ("order"."status" = 'draft' and "order"."draft_source" = 'checkout' and "order"."draft_expired_at" is null"#;
        let tail = r#" and not exists (
          select 1 from "draft_seen" s
          where s.order_id = "order"."id" and s.user_id = $1
            and s.seen_at >= "order"."last_activity_at"
        ))"#;
        let n: i64 = match seen {
            Some(at) => super::query_one_c(ctx, &format!(r#"{base} and "order"."last_activity_at" > $2{tail}"#), &[uid, &at]).await?
                .get(0),
            None => super::query_one_c(ctx, &format!("{base}{tail}"), &[uid]).await?.get(0),
        };
        V::I(n)
    } else {
        V::Null
    };
    let pins: Option<Value> = super::query_opt_c(ctx, r#"select "sidebar_pins" from "store_member" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#, &[&sid, uid]).await?
        .and_then(|r| r.get(0));
    let claims = if can("orders.read") {
        let n: i32 = super::query_one_c(ctx, 
                r#"select count(*)::int from "return_request" where ("return_request"."store_id" = $1 and "return_request"."kind" = 'warranty' and "return_request"."status" in ('requested', 'received'))"#,
                &[&sid],
            ).await?
            .get(0);
        V::I(n as i64)
    } else {
        V::Null
    };
    Ok(V::obj()
        .set("apps", apps_v)
        .set("appBars", bars)
        .set("logo", logo)
        .set("toShip", to_ship)
        .set("usage", usage)
        .set("testMode", test_mode)
        .set("approvals", approvals)
        .set("inbox", inbox)
        .set("drafts", drafts)
        .set("sidebarPins", sidebar_pins(pins))
        .set("claims", claims)
        .build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indian_grouping() {
        assert_eq!(en_in(7), "7");
        assert_eq!(en_in(1234), "1,234");
        assert_eq!(en_in(123456), "1,23,456");
        assert_eq!(en_in(12345678), "1,23,45,678");
    }

    #[test]
    fn financial_year() {
        let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
        assert_eq!(numbering_year(at("2026-12-24T10:00:00Z")), "2026-27");
        assert_eq!(numbering_year(at("2027-03-31T18:29:00Z")), "2026-27");
        assert_eq!(numbering_year(at("2027-03-31T18:30:00Z")), "2027-28");
        assert_eq!(ist_month_start(at("2026-12-24T20:00:00Z")).to_rfc3339(), "2026-11-30T18:30:00+00:00");
    }

    #[test]
    fn every_app_parses() {
        assert!(apps().iter().any(|a| a.id == "core" && a.built_in));
        assert!(plain_problem(Some("job stalled more than allowable limit".into())).unwrap().starts_with("The last run"));
    }
}
