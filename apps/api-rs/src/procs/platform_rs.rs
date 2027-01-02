//! The platform console (`platform.*`, Koomerce staff only), as `platformProcedure`
//! (packages/api/src/procedures/platform.ts) and core platform/{access,stores,users,audit}.ts.
//!
//! The guard fails every check the same way, NOT_FOUND "Not found":
//! 1. a cookie session (any `Authorization` header hands back: TS tells access tokens, which never
//!    pass, from the phone app's session);
//! 2. the email is on `PLATFORM_ADMIN_EMAILS` (comma list, trimmed, lowercased, with an `@`);
//! 3. the session was opened with a passkey (`member_sign_in.method` of its newest row);
//! 4. the owner connection exists: api-rs needs `DATABASE_URL_OWNER` for it, else it hands back
//!    (TS has its own).
//!
//! Every read runs in a READ ONLY transaction on the owner connection (`platformRead`), then one
//! access-log row is written on it (`recordPlatformAccess`). `platform.rustHandbacks` reads the
//! `rust_handback` table (gaps.rs writes it); `platform.checkoutShadow` reads the checkout shadow's
//! rows of it (storefront place-shadow.ts `logRow`). `platform.overview` (platform_overview.rs) also asks
//! Redis for the queue counts and GitHub for open bug reports; without either it hands back.
#[path = "platform_overview.rs"]
mod overview;

use super::writes::NEW_ID_SQL;
use crate::rpc::{Out, RpcError, V};
use chrono::{DateTime, NaiveDate, Utc};
use serde_json::Value;
use tokio_postgres::Row;

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn not_found() -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, "Not found"))
}

fn internal() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

fn db(e: tokio_postgres::Error) -> Out {
    eprintln!("api-rs platform db error: {e:?}");
    internal()
}

const PAGE_SIZE: i64 = 25;
const PAGE_MAX: i64 = 10_000;
const SEARCH_MAX: usize = 200;
const DAY_MS: i64 = 86_400_000;
const ERROR_TEXT_MAX: usize = 300;
const TARGET_MAX: usize = 300;

/// The paths this module answers; anything else under `platform.` goes to TS.
pub fn handles(path: &str) -> bool {
    path.starts_with("platform.")
}

struct Actor {
    user_id: String,
    email: String,
}

/// `PLATFORM_ADMIN_EMAILS`; None when it holds text api-rs does not lowercase like JS.
fn staff_list() -> Option<Vec<String>> {
    let raw = std::env::var("PLATFORM_ADMIN_EMAILS").ok().filter(|v| !v.trim().is_empty()).unwrap_or_default();
    if !raw.is_ascii() {
        return None;
    }
    Some(raw.split(',').map(|e| e.trim().to_ascii_lowercase()).filter(|e| e.contains('@')).collect())
}

pub async fn call(st: &crate::AppState, path: &str, headers: &axum::http::HeaderMap, input: Value) -> Out {
    let mut github = None;
    if path == "platform.overview" {
        if st.redis.is_none() {
            return back("platform.overview: no REDIS_URL for the queue counts (TS has its own)");
        }
        let (Some(token), Some(repo)) = (overview::issues_token(), overview::issues_repo()) else {
            return back("platform.overview: no GITHUB_ISSUES_TOKEN / GITHUB_ISSUES_REPO here (TS may have them)");
        };
        github = Some((token, repo));
    }
    if !matches!(path, "platform.whoami" | "platform.overview" | "platform.stores.list" | "platform.stores.get" | "platform.users.list" | "platform.audit.list" | "platform.rustHandbacks" | "platform.checkoutShadow") {
        return back("not ported");
    }
    if headers.contains_key(axum::http::header::AUTHORIZATION) {
        return back("platform call with an Authorization header (TS tells tokens apart)");
    }
    let Some(owner_pool) = st.owner.as_ref() else { return back("no DATABASE_URL_OWNER (the platform console's connection)") };
    let client = match st.pool.get().await {
        Ok(c) => c,
        Err(e) => return back(format!("pool: {e}")),
    };
    let session = match crate::auth::session(&client, headers, &st.secret, Utc::now()).await {
        Ok(s) => s,
        Err(Out::Err(_)) => return not_found(),
        Err(o) => return o,
    };
    drop(client);
    let Some(staff) = staff_list() else { return back("PLATFORM_ADMIN_EMAILS is not ASCII") };
    if !session.email.is_ascii() {
        return back("platform: an email that is not ASCII (JS lowercasing)");
    }
    let email = session.email.trim().to_ascii_lowercase();
    if email.is_empty() || staff.is_empty() || !staff.contains(&email) {
        return not_found();
    }
    let mut owner = match owner_pool.get().await {
        Ok(c) => c,
        Err(e) => return back(format!("owner pool: {e}")),
    };
    let method: Option<String> = match owner
        .query_opt(
            r#"select "method" from "member_sign_in" where ("member_sign_in"."user_id" = $1 and "member_sign_in"."session_id" = $2) order by "member_sign_in"."created_at" desc limit 1"#,
            &[&session.user_id, &session.session_id],
        )
        .await
    {
        Ok(r) => r.map(|r| r.get(0)),
        Err(e) => return db(e),
    };
    if method.as_deref() != Some("passkey") {
        return not_found();
    }
    let actor = Actor { user_id: session.user_id.clone(), email: session.email.clone() };
    if path == "platform.whoami" {
        return Out::Ok(V::obj().set("userId", actor.user_id.clone()).set("email", actor.email.clone()).build());
    }
    let r = match path {
        "platform.stores.list" => stores_list(&mut owner, &actor, &input).await,
        "platform.stores.get" => stores_get(&mut owner, &actor, &input).await,
        "platform.users.list" => users_list(&mut owner, &actor, &input).await,
        "platform.audit.list" => audit_list(&mut owner, &actor, &input).await,
        "platform.rustHandbacks" => rust_handbacks(&mut owner, &actor, &input).await,
        "platform.checkoutShadow" => checkout_shadow(&mut owner, &actor).await,
        "platform.overview" => match (st.redis.as_ref(), github.as_ref()) {
            (Some(redis), Some((token, repo))) => overview::overview(&mut owner, &actor, redis, token, repo).await,
            _ => Err(back("platform.overview: no Redis or GitHub settings")),
        },
        _ => Err(back("not ported")),
    };
    match r {
        Ok(v) => Out::Ok(v),
        Err(o) => o,
    }
}

type Owner = deadpool_postgres::Object;

/// `recordPlatformAccess(owner, entry)`: one row, on its own (not in the read transaction).
async fn audit(owner: &Owner, actor: &Actor, action: &str, store: Option<uuid::Uuid>, target: Option<String>) -> Result<(), Out> {
    let action: String = utf16_slice(action, 80);
    let target = target.filter(|t| !t.is_empty()).map(|t| utf16_slice(&t, TARGET_MAX));
    owner
        .execute(
            &format!(
                // rust-api-ok: the id default is writes::NEW_ID_SQL; every value is bound
                r#"insert into "platform_access_log" ("id", "actor_user_id", "actor_email", "action", "store_id_ref", "target") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5)"#
            ),
            &[&actor.user_id, &actor.email.to_ascii_lowercase(), &action, &store, &target],
        )
        .await
        .map_err(db)?;
    Ok(())
}

/// JS `s.slice(0, n)` (UTF-16 units; a cut surrogate pair keeps its lone half in JS, so text with
/// one there is cut before it).
fn utf16_slice(s: &str, n: usize) -> String {
    let mut out = String::new();
    let mut used = 0;
    for c in s.chars() {
        let w = c.len_utf16();
        if used + w > n {
            break;
        }
        used += w;
        out.push(c);
    }
    out
}

// ---- input ----------------------------------------------------------------------------------------

fn obj(input: &Value) -> Result<serde_json::Map<String, Value>, Out> {
    match input {
        Value::Object(m) => Ok(m.clone()),
        _ => Err(back("input: not an object (zod refuses)")),
    }
}

/// `z.number().int().min(1).max(10_000).optional()`.
fn page_of(o: &serde_json::Map<String, Value>) -> Result<Option<i64>, Out> {
    match o.get("page") {
        None => Ok(None),
        Some(Value::Number(n)) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && (1.0..=PAGE_MAX as f64).contains(&f) => Ok(Some(f as i64)),
            _ => Err(back("input: page (zod refuses)")),
        },
        _ => Err(back("input: page (zod refuses)")),
    }
}

/// `z.string().trim().max(SEARCH_MAX).optional()`.
fn search_of(o: &serde_json::Map<String, Value>, k: &str) -> Result<Option<String>, Out> {
    match o.get(k) {
        None => Ok(None),
        Some(Value::String(s)) => {
            let t = super::input::js_trim(s);
            if t.encode_utf16().count() > SEARCH_MAX {
                return Err(back(format!("input: {k} (zod refuses)")));
            }
            Ok(Some(t.to_string()))
        }
        _ => Err(back(format!("input: {k} (zod refuses)"))),
    }
}

fn enum_of(o: &serde_json::Map<String, Value>, k: &str, allowed: &[&str]) -> Result<Option<String>, Out> {
    match o.get(k) {
        None => Ok(None),
        Some(Value::String(s)) if allowed.contains(&s.as_str()) => Ok(Some(s.clone())),
        _ => Err(back(format!("input: {k} (zod refuses)"))),
    }
}

fn uuid_of(o: &serde_json::Map<String, Value>, k: &str) -> Result<Option<uuid::Uuid>, Out> {
    match o.get(k) {
        None => Ok(None),
        Some(Value::String(s)) if super::kit_writes_a::is_uuid(s) => s.parse().map(Some).map_err(|_| back(format!("input: {k}"))),
        _ => Err(back(format!("input: {k} (zod refuses)"))),
    }
}

/// `z.coerce.date().optional()` for the forms api-rs reads like `new Date(text)`: `YYYY-MM-DD`
/// (UTC midnight) and `YYYY-MM-DDTHH:MM[:SS[.sss]]` with `Z` or `±HH:MM`. Anything else hands back.
fn date_of(o: &serde_json::Map<String, Value>, k: &str) -> Result<Option<DateTime<Utc>>, Out> {
    let s = match o.get(k) {
        None => return Ok(None),
        Some(Value::String(s)) => s.as_str(),
        Some(_) => return Err(back(format!("input: {k} (new Date of a non-text value)"))),
    };
    let day = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}$").expect("re");
    if day.is_match(s) {
        let d = NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| back(format!("input: {k} (not a calendar day)")))?;
        return Ok(Some(d.and_hms_opt(0, 0, 0).expect("midnight").and_utc()));
    }
    let full = regex::Regex::new(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$").expect("re");
    if !full.is_match(s) {
        return Err(back(format!("input: {k} (a date form api-rs does not read)")));
    }
    let with_secs = if s.len() >= 17 && s.as_bytes()[16] == b':' { s.to_string() } else { format!("{}:00{}", &s[..16], &s[16..]) };
    DateTime::parse_from_rfc3339(&with_secs).map(|d| Some(d.with_timezone(&Utc))).map_err(|_| back(format!("input: {k} (not a real time)")))
}

fn iso(d: &DateTime<Utc>) -> String {
    crate::rpc::iso(d)
}

/// `likePattern(term)`.
fn like_pattern(term: &str) -> String {
    let mut s = String::from("%");
    for c in term.chars() {
        if matches!(c, '\\' | '%' | '_') {
            s.push('\\');
        }
        s.push(c);
    }
    s.push('%');
    s
}

/// `num(v)` of a count or sum sent as text: `Number(text)`; null is 0.
fn num(r: &Row, i: usize) -> V {
    match r.get::<_, Option<String>>(i) {
        None => V::I(0),
        Some(t) => match t.parse::<i64>() {
            Ok(n) => V::I(n),
            Err(_) => V::F(t.parse::<f64>().unwrap_or(f64::NAN)),
        },
    }
}

fn date_v(r: &Row, i: usize) -> V {
    match r.get::<_, Option<DateTime<Utc>>>(i) {
        Some(d) => V::Date(d),
        None => V::Null,
    }
}

fn text_v(r: &Row, i: usize) -> V {
    V::from(r.get::<_, Option<String>>(i))
}

fn ms_now() -> DateTime<Utc> {
    DateTime::from_timestamp_millis(Utc::now().timestamp_millis()).expect("now")
}

/// A page answer `{ rows, total, page, pageSize }`.
fn page_answer(rows: Vec<V>, total: V, page: i64) -> V {
    V::obj().set("rows", V::A(rows)).set("total", total).set("page", page).set("pageSize", PAGE_SIZE).build()
}

/// `describe(input)`: "k=v k=v" of the non-empty values in schema order; null when none.
fn describe(parts: &[(&str, Option<String>)]) -> Option<String> {
    let kept: Vec<String> = parts.iter().filter_map(|(k, v)| v.as_ref().filter(|s| !s.is_empty()).map(|v| format!("{k}={v}"))).collect();
    if kept.is_empty() {
        None
    } else {
        Some(kept.join(" "))
    }
}

/// A bound parameter list built while the SQL text grows.
#[derive(Default)]
struct Params {
    vals: Vec<Box<dyn tokio_postgres::types::ToSql + Sync + Send>>,
}

impl Params {
    fn p<T: tokio_postgres::types::ToSql + Sync + Send + 'static>(&mut self, v: T) -> String {
        self.vals.push(Box::new(v));
        format!("${}", self.vals.len())
    }
    fn refs(&self) -> Vec<&(dyn tokio_postgres::types::ToSql + Sync)> {
        self.vals.iter().map(|b| b.as_ref() as &(dyn tokio_postgres::types::ToSql + Sync)).collect()
    }
}

// ---- platform.stores.list -------------------------------------------------------------------------

async fn stores_list(owner: &mut Owner, actor: &Actor, input: &Value) -> Result<V, Out> {
    let o = obj(input)?;
    let search = search_of(&o, "search")?;
    let state = enum_of(&o, "state", &["active", "trialing", "paused", "cancelled", "none"])?;
    let page_in = page_of(&o)?;
    let page = page_in.unwrap_or(1).max(1);
    let since = ms_now() - chrono::Duration::milliseconds(30 * DAY_MS);
    let mut ps = Params::default();
    let search_sql = match search.as_deref().map(super::input::js_trim).filter(|t| !t.is_empty()) {
        None => "true".to_string(),
        Some(term) => {
            let pat = ps.p(like_pattern(term));
            let t = ps.p(term.to_string());
            format!(
                r#"(
    s.name ilike {pat} or s.slug ilike {pat} or s.id::text = {t}
    or exists (select 1 from store_domain sd where sd.store_id = s.id and sd.hostname ilike {pat})
    or exists (
      select 1 from member m join "user" u on u.id = m.user_id
      where m.organization_id = s.organization_id and u.email ilike {pat}
    )
  )"#
            )
        }
    };
    let state_sql = match state.as_deref() {
        None => "true".to_string(),
        Some("none") => "p.id is null".to_string(),
        Some("active") => "p.status in ('active', 'due')".to_string(),
        Some(s) => format!("p.status = {}", ps.p(s.to_string())),
    };
    let wh = format!("{search_sql} and {state_sql}");
    let tx = owner.build_transaction().read_only(true).start().await.map_err(db)?;
    // rust-api-ok: the console's own fixed SQL; filters are bound parameters
    let total = tx.query_one(&format!("select count(*)::text as total from store s left join store_plan p on p.store_id = s.id where {wh}"), &ps.refs()).await.map_err(db)?;
    let total = num(&total, 0);
    let since_p = ps.p(iso(&since));
    let lim = ps.p(PAGE_SIZE);
    let off = ps.p((page - 1) * PAGE_SIZE);
    let sql = format!(
        r#"select s.id::text, s.name, s.slug, s.created_at, d.hostname as domain, ow.email as owner_email,
        p.plan, p.status as plan_status,
        (case when jsonb_typeof(s.apps -> 'installed') = 'array'
          then jsonb_array_length(s.apps -> 'installed') else 0 end)::text as apps,
        o.orders::text, o.gmv::text, la.last_active
      from store s
      left join store_plan p on p.store_id = s.id
      left join lateral (
        select hostname from store_domain where store_id = s.id
        order by is_primary desc, created_at limit 1
      ) d on true
      left join lateral (
        select u.email from member m join "user" u on u.id = m.user_id
        where m.organization_id = s.organization_id and m.role = 'owner'
        order by m.created_at limit 1
      ) ow on true
      left join lateral (
        select count(*) as orders, coalesce(sum(total_paise), 0) as gmv from "order"
        where store_id = s.id and placed_at >= {since_p}::text::timestamptz and is_test = false
          and status in ('open', 'completed')
      ) o on true
      left join lateral (
        select max(si.created_at) as last_active from member m
        join member_sign_in si on si.user_id = m.user_id
        where m.organization_id = s.organization_id
      ) la on true
      where {wh}
      order by s.created_at desc, s.id
      limit {lim} offset {off}"#
    );
    // rust-api-ok: the console's own fixed SQL; filters are bound parameters
    let rows = tx.query(&sql, &ps.refs()).await.map_err(db)?;
    tx.commit().await.map_err(db)?;
    let out: Vec<V> = rows
        .iter()
        .map(|r| {
            V::obj()
                .set("id", text_v(r, 0))
                .set("name", text_v(r, 1))
                .set("slug", text_v(r, 2))
                .set("domain", text_v(r, 4))
                .set("ownerEmail", text_v(r, 5))
                .set("plan", text_v(r, 6))
                .set("planStatus", text_v(r, 7))
                .set("createdAt", date_v(r, 3))
                .set("lastActiveAt", date_v(r, 11))
                .set("orders30d", num(r, 9))
                .set("gmv30dPaise", num(r, 10))
                .set("appsInstalled", num(r, 8))
                .build()
        })
        .collect();
    let target = describe(&[("search", search), ("state", state), ("page", page_in.map(|p| p.to_string()))]);
    audit(owner, actor, "stores.list", None, target).await?;
    Ok(page_answer(out, total, page))
}

// ---- platform.stores.get --------------------------------------------------------------------------

/// `integrationsOf(row)`: enabled ids and saved-settings ids (`<id>~<mode>` folded), sorted.
fn integrations_of(enabled: &Value, keys: &Value) -> V {
    let strings = |v: &Value| -> Vec<String> { v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default() };
    let on = strings(enabled);
    let configured: Vec<String> = strings(keys).into_iter().map(|k| k.split('~').next().unwrap_or("").to_string()).collect();
    let mut ids: Vec<String> = Vec::new();
    for id in on.iter().chain(configured.iter()) {
        if !ids.contains(id) {
            ids.push(id.clone());
        }
    }
    // `.sort()`: UTF-16 code unit order.
    ids.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    V::A(ids.into_iter().map(|id| V::obj().set("enabled", on.contains(&id)).set("configured", configured.contains(&id)).set("id", id).build()).map(reorder_integration).collect())
}

/// `{ id, enabled, configured }` in that order.
fn reorder_integration(v: V) -> V {
    let V::O(f) = v else { return v };
    let get = |k: &str| f.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone()).unwrap_or(V::Null);
    V::obj().set("id", get("id")).set("enabled", get("enabled")).set("configured", get("configured")).build()
}

async fn stores_get(owner: &mut Owner, actor: &Actor, input: &Value) -> Result<V, Out> {
    let o = obj(input)?;
    let id = uuid_of(&o, "id")?.ok_or_else(|| back("input: id (zod refuses)"))?;
    let now = ms_now();
    let week = iso(&(now - chrono::Duration::milliseconds(7 * DAY_MS)));
    let month = iso(&(now - chrono::Duration::milliseconds(30 * DAY_MS)));
    let tx = owner.build_transaction().read_only(true).start().await.map_err(db)?;
    let q = |sql: &'static str| sql;
    let Some(s) = tx
        .query_opt(q("select id::text, name, slug, organization_id, currency, timezone, created_at, apps -> 'installed' as installed from store where id = $1"), &[&id])
        .await
        .map_err(db)?
    else {
        tx.commit().await.map_err(db)?;
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "No store with that id")));
    };
    let plan = tx.query_opt("select plan, interval, status, trial_ends_at, period_end, next_plan from store_plan where store_id = $1", &[&id]).await.map_err(db)?;
    let autopay = tx.query_opt("select status from autopay_mandate where store_id = $1 order by created_at desc limit 1", &[&id]).await.map_err(db)?;
    let bills = tx
        .query("select sales_order_number::text as number, plan, interval, amount_paise::text as amount, status, period_start, paid_at from plan_payment where store_id = $1 order by created_at desc limit 6", &[&id])
        .await
        .map_err(db)?;
    let domains = tx.query("select hostname, is_primary, kind, status, ssl_status from store_domain where store_id = $1 order by is_primary desc, created_at", &[&id]).await.map_err(db)?;
    let staff = tx
        .query(
            r#"select sm.user_id, u.name, u.email, r.name as role, sm.status, sm.created_at
      from store_member sm
      join role r on r.id = sm.role_id
      left join "user" u on u.id = sm.user_id
      where sm.store_id = $1
      order by sm.created_at"#,
            &[&id],
        )
        .await
        .map_err(db)?;
    let installs = tx.query("select plugin_id, installed_at, last_error_at, last_error from app_installation where store_id = $1", &[&id]).await.map_err(db)?;
    let keys_sql = |col: &str| {
        format!(
            r#"select coalesce(s.{col} -> 'enabled', '[]'::jsonb) as enabled,
      coalesce((
        select jsonb_agg(k) from jsonb_object_keys(
          case when jsonb_typeof(s.{col} -> 'providers') = 'object'
            then s.{col} -> 'providers' else '{{}}'::jsonb end
        ) as k
      ), '[]'::jsonb) as keys
    from store s where s.id = $1"#
        )
    };
    let mut integ = Vec::new();
    for col in ["payments", "shipping", "notifications"] {
        // rust-api-ok: the column name is one of three fixed names
        let r = tx.query_opt(&keys_sql(col), &[&id]).await.map_err(db)?;
        let (e, k) = match r {
            Some(r) => (r.get::<_, Option<Value>>(0).unwrap_or(Value::Null), r.get::<_, Option<Value>>(1).unwrap_or(Value::Null)),
            None => (Value::Null, Value::Null),
        };
        integ.push(integrations_of(&e, &k));
    }
    let channels = tx.query("select provider, account_name from channel_connection where store_id = $1 order by provider", &[&id]).await.map_err(db)?;
    let orders = tx
        .query_one(
            r#"select
        (count(*) filter (where not is_test and status in ('open', 'completed') and placed_at >= $2::text::timestamptz))::text as d7,
        (count(*) filter (where not is_test and status in ('open', 'completed')))::text as d30,
        (coalesce(sum(total_paise) filter (where not is_test and status in ('open', 'completed')), 0))::text as gmv,
        (count(*) filter (where is_test))::text as test,
        (select max(placed_at) from "order" where store_id = $1 and not is_test) as last_at
      from "order" where store_id = $1 and placed_at >= $3::text::timestamptz"#,
            &[&id, &week, &month],
        )
        .await
        .map_err(db)?;
    let outbox = tx.query("select type, last_error, created_at from outbox_event where store_id = $1 and last_error is not null order by created_at desc limit 10", &[&id]).await.map_err(db)?;
    let failed = tx.query("select channel, template, error, created_at from notification where store_id = $1 and status = 'failed' order by created_at desc limit 10", &[&id]).await.map_err(db)?;
    tx.commit().await.map_err(db)?;

    let clip = |v: Option<String>| utf16_slice(v.as_deref().unwrap_or(""), ERROR_TEXT_MAX);
    let mut errors: Vec<(DateTime<Utc>, V)> = Vec::new();
    for e in &outbox {
        let at: DateTime<Utc> = e.get(2);
        errors.push((at, V::obj().set("source", "outbox").set("what", text_v(e, 0)).set("error", clip(e.get(1))).set("at", V::Date(at)).build()));
    }
    for n in &failed {
        let at: DateTime<Utc> = n.get(3);
        let what = format!("{} · {}", n.get::<_, String>(0), n.get::<_, String>(1));
        errors.push((at, V::obj().set("source", "notification").set("what", what).set("error", clip(n.get(2))).set("at", V::Date(at)).build()));
    }
    // `.sort((a, b) => b.at - a.at)` on millisecond times, stable.
    errors.sort_by_key(|(at, _)| std::cmp::Reverse(at.timestamp_millis()));
    errors.truncate(10);

    let installed: Vec<String> = s.get::<_, Option<Value>>(7).and_then(|v| v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())).unwrap_or_default();
    let apps: Vec<V> = installed
        .into_iter()
        .map(|app| {
            let row = installs.iter().find(|r| r.get::<_, String>(0) == app);
            let last_error: Option<String> = row.and_then(|r| r.get(3));
            V::obj()
                .set("id", app.clone())
                .set("installedAt", row.map(|r| date_v(r, 1)).unwrap_or(V::Null))
                .set("lastErrorAt", row.map(|r| date_v(r, 2)).unwrap_or(V::Null))
                .set("lastError", match last_error.filter(|e| !e.is_empty()) {
                    Some(e) => V::S(utf16_slice(&e, ERROR_TEXT_MAX)),
                    None => V::Null,
                })
                .build()
        })
        .collect();
    let mut integ = integ.into_iter();
    let out = V::obj()
        .set(
            "store",
            V::obj()
                .set("id", text_v(&s, 0))
                .set("name", text_v(&s, 1))
                .set("slug", text_v(&s, 2))
                .set("organizationId", text_v(&s, 3))
                .set("currency", text_v(&s, 4))
                .set("timezone", text_v(&s, 5))
                .set("createdAt", date_v(&s, 6))
                .build(),
        )
        .set(
            "plan",
            match &plan {
                Some(p) => V::obj()
                    .set("plan", text_v(p, 0))
                    .set("interval", text_v(p, 1))
                    .set("status", text_v(p, 2))
                    .set("trialEndsAt", date_v(p, 3))
                    .set("periodEnd", date_v(p, 4))
                    .set("nextPlan", text_v(p, 5))
                    .build(),
                None => V::Null,
            },
        )
        .set("autopay", autopay.as_ref().map(|a| text_v(a, 0)).unwrap_or(V::Null))
        .set(
            "bills",
            V::A(
                bills
                    .iter()
                    .map(|b| {
                        V::obj()
                            .set("number", num(b, 0))
                            .set("plan", text_v(b, 1))
                            .set("interval", text_v(b, 2))
                            .set("amountPaise", num(b, 3))
                            .set("status", text_v(b, 4))
                            .set("periodStart", date_v(b, 5))
                            .set("paidAt", date_v(b, 6))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set(
            "domains",
            V::A(
                domains
                    .iter()
                    .map(|d| {
                        V::obj()
                            .set("hostname", text_v(d, 0))
                            .set("isPrimary", V::from(d.get::<_, Option<bool>>(1)))
                            .set("kind", text_v(d, 2))
                            .set("status", text_v(d, 3))
                            .set("sslStatus", text_v(d, 4))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set(
            "staff",
            V::A(
                staff
                    .iter()
                    .map(|m| {
                        V::obj()
                            .set("userId", text_v(m, 0))
                            .set("name", text_v(m, 1))
                            .set("email", text_v(m, 2))
                            .set("role", text_v(m, 3))
                            .set("status", text_v(m, 4))
                            .set("since", date_v(m, 5))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set("apps", V::A(apps))
        .set(
            "integrations",
            V::obj()
                .set("payments", integ.next().unwrap_or(V::A(vec![])))
                .set("shipping", integ.next().unwrap_or(V::A(vec![])))
                .set("notifications", integ.next().unwrap_or(V::A(vec![])))
                .set("channels", V::A(channels.iter().map(|c| V::obj().set("provider", text_v(c, 0)).set("account", text_v(c, 1)).build()).collect()))
                .build(),
        )
        .set(
            "orders",
            V::obj()
                .set("last7d", num(&orders, 0))
                .set("last30d", num(&orders, 1))
                .set("gmv30dPaise", num(&orders, 2))
                .set("test30d", num(&orders, 3))
                .set("lastAt", date_v(&orders, 4))
                .build(),
        )
        .set("errors", V::A(errors.into_iter().map(|(_, v)| v).collect()))
        .build();
    audit(owner, actor, "stores.detail", Some(id), None).await?;
    Ok(out)
}

// ---- platform.users.list --------------------------------------------------------------------------

async fn users_list(owner: &mut Owner, actor: &Actor, input: &Value) -> Result<V, Out> {
    let o = obj(input)?;
    let search = search_of(&o, "search")?;
    let page_in = page_of(&o)?;
    let page = page_in.unwrap_or(1).max(1);
    let mut ps = Params::default();
    let wh = match search.as_deref().map(super::input::js_trim).filter(|t| !t.is_empty()) {
        None => "true".to_string(),
        Some(term) => {
            let pat = ps.p(like_pattern(term));
            let t = ps.p(term.to_string());
            format!("(u.name ilike {pat} or u.email ilike {pat} or u.id = {t})")
        }
    };
    let tx = owner.build_transaction().read_only(true).start().await.map_err(db)?;
    // rust-api-ok: the console's own fixed SQL; filters are bound parameters
    let total = tx.query_one(&format!(r#"select count(*)::text as total from "user" u where {wh}"#), &ps.refs()).await.map_err(db)?;
    let total = num(&total, 0);
    let lim = ps.p(PAGE_SIZE);
    let off = ps.p((page - 1) * PAGE_SIZE);
    let sql = format!(
        r#"select u.id, u.name, u.email, u.created_at, si.created_at as last_sign_in,
        si.method as last_method,
        (select count(*) from passkey pk where pk.user_id = u.id)::text as passkeys,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'storeId', s.id, 'name', s.name, 'role', r.name, 'status', sm.status
          ) order by s.name)
          from store_member sm
          join store s on s.id = sm.store_id
          join role r on r.id = sm.role_id
          where sm.user_id = u.id
        ), '[]'::jsonb) as stores
      from "user" u
      left join lateral (
        select created_at, method from member_sign_in where user_id = u.id
        order by created_at desc limit 1
      ) si on true
      where {wh}
      order by u.created_at desc, u.id
      limit {lim} offset {off}"#
    );
    // rust-api-ok: the console's own fixed SQL; filters are bound parameters
    let rows = tx.query(&sql, &ps.refs()).await.map_err(db)?;
    tx.commit().await.map_err(db)?;
    let out: Vec<V> = rows
        .iter()
        .map(|r| {
            let passkeys = match num(r, 6) {
                V::I(n) => n > 0,
                V::F(f) => f > 0.0,
                _ => false,
            };
            let stores = match r.get::<_, Option<Value>>(7) {
                Some(v @ Value::Array(_)) => V::J(v),
                _ => V::A(vec![]),
            };
            V::obj()
                .set("id", text_v(r, 0))
                .set("name", text_v(r, 1))
                .set("email", text_v(r, 2))
                .set("createdAt", date_v(r, 3))
                .set("lastSignInAt", date_v(r, 4))
                .set("lastSignInMethod", text_v(r, 5))
                .set("passkey", passkeys)
                .set("stores", stores)
                .build()
        })
        .collect();
    let target = describe(&[("search", search), ("page", page_in.map(|p| p.to_string()))]);
    audit(owner, actor, "users.list", None, target).await?;
    Ok(page_answer(out, total, page))
}

// ---- platform.rustHandbacks -----------------------------------------------------------------------

/// Rows the hand-back list shows at most (`HANDBACK_LIMIT`).
const HANDBACK_LIMIT: i64 = 500;

/// `z.object({ days: z.number().int().min(1).max(90), service: z.enum(RUST_HANDBACK_SERVICES).optional() })`.
fn handback_input(input: &Value) -> Result<(i32, Option<String>), Out> {
    let o = obj(input)?;
    let days = match o.get("days") {
        Some(Value::Number(n)) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && (1.0..=90.0).contains(&f) => f as i32,
            _ => return Err(back("input: days (zod refuses)")),
        },
        _ => return Err(back("input: days (zod refuses)")),
    };
    let service = enum_of(&o, "service", &["api-rs", "storefront-rs"])?;
    Ok((days, service))
}

/// `listRustHandbacks(owner, input)` (core platform/handbacks.ts), then one access-log row.
async fn rust_handbacks(owner: &mut Owner, actor: &Actor, input: &Value) -> Result<V, Out> {
    let (days, service) = handback_input(input)?;
    let mut ps = Params::default();
    let d = ps.p(days);
    let mut wh = format!("day > (now() at time zone 'Asia/Kolkata')::date - {d}::int");
    if let Some(s) = &service {
        wh.push_str(&format!(" and service = {}", ps.p(s.clone())));
    }
    let tx = owner.build_transaction().read_only(true).start().await.map_err(db)?;
    // rust-api-ok: the console's own fixed SQL; filters are bound parameters
    let sum = tx
        .query_one(
            &format!(
                "select sum(hits)::text as hits, count(*)::text as total from (
        select sum(hits) as hits from rust_handback where {wh} group by service, path, reason
      ) g"
            ),
            &ps.refs(),
        )
        .await
        .map_err(db)?;
    // rust-api-ok: the console's own fixed SQL; filters are bound parameters
    let rows = tx
        .query(
            &format!(
                "select service, path, reason, sum(hits)::text as hits, count(*)::text as days, max(last_at) as last_at
      from rust_handback where {wh}
      group by service, path, reason
      order by sum(hits) desc, path
      limit {HANDBACK_LIMIT}"
            ),
            &ps.refs(),
        )
        .await
        .map_err(db)?;
    tx.commit().await.map_err(db)?;
    let out: Vec<V> = rows
        .iter()
        .map(|r| {
            V::obj()
                .set("service", text_v(r, 0))
                .set("path", text_v(r, 1))
                .set("reason", text_v(r, 2))
                .set("hits", num(r, 3))
                .set("days", num(r, 4))
                .set("lastAt", date_v(r, 5))
                .build()
        })
        .collect();
    let target = describe(&[("days", Some(days.to_string())), ("service", service)]);
    audit(owner, actor, "rustHandbacks.list", None, target).await?;
    Ok(V::obj().set("rows", V::A(out)).set("totalHits", num(&sum, 0)).set("total", num(&sum, 1)).build())
}

// ---- platform.checkoutShadow ----------------------------------------------------------------------

/// The checkout shadow's paths in `rust_handback` (core platform/checkout-shadow.ts
/// `CHECKOUT_SHADOW_PATHS`): a step's tally (`page-plan`, `place-order`, `pay-plan:retry`, ...) or
/// one of its difference rows (`<tally>:<field>`). `place` (Rust really placing) is not a shadow.
const CHECKOUT_SHADOW_PATHS: &str = "^((start|return|recover|back|page|place)-plan|place-order|pay-plan:[a-z-]+)(:|$)";
/// Rows read at most; tallies sort first, so only difference rows can be cut.
const CHECKOUT_SHADOW_LIMIT: i64 = 2000;

/// The read `listCheckoutShadow(owner)` runs (core platform/handbacks.ts): storefront-rs rows of
/// the last 7 days (India days, today included), per path and reason, with today's hits apart.
fn checkout_shadow_sql() -> String {
    format!(
        "select path, reason,
        coalesce(sum(hits) filter (where day = (now() at time zone 'Asia/Kolkata')::date), 0)::text as today,
        sum(hits)::text as week, max(last_at) as last_at
      from rust_handback
      where service = 'storefront-rs'
        and day > (now() at time zone 'Asia/Kolkata')::date - 7
        and path ~ '{CHECKOUT_SHADOW_PATHS}'
      group by path, reason
      order by (path ~ '^((start|return|recover|back|page|place)-plan|place-order|pay-plan:[a-z-]+)$') desc,
        sum(hits) desc, path, reason
      limit {CHECKOUT_SHADOW_LIMIT}"
    )
}

/// `listCheckoutShadow(owner)`, then one access-log row. The grouping into steps is the admin's
/// (core `summarizeCheckoutShadow`), so both servers only hand over rows.
async fn checkout_shadow(owner: &mut Owner, actor: &Actor) -> Result<V, Out> {
    let tx = owner.build_transaction().read_only(true).start().await.map_err(db)?;
    // rust-api-ok: the console's own fixed SQL; no input
    let rows = tx.query(&checkout_shadow_sql(), &[]).await.map_err(db)?;
    tx.commit().await.map_err(db)?;
    let out: Vec<V> = rows
        .iter()
        .map(|r| {
            V::obj()
                .set("path", text_v(r, 0))
                .set("reason", text_v(r, 1))
                .set("today", num(r, 2))
                .set("week", num(r, 3))
                .set("lastAt", date_v(r, 4))
                .build()
        })
        .collect();
    audit(owner, actor, "checkoutShadow.list", None, None).await?;
    Ok(V::obj().set("rows", V::A(out)).build())
}

// ---- platform.audit.list --------------------------------------------------------------------------

async fn audit_list(owner: &mut Owner, actor: &Actor, input: &Value) -> Result<V, Out> {
    let o = obj(input)?;
    let source = enum_of(&o, "source", &["console", "store"])?;
    let store = uuid_of(&o, "storeId")?;
    let actor_q = search_of(&o, "actor")?;
    let from = date_of(&o, "from")?;
    let to = date_of(&o, "to")?;
    let page_in = page_of(&o)?;
    let page = page_in.unwrap_or(1).max(1);
    let offset = (page - 1) * PAGE_SIZE;
    let console = source.as_deref().unwrap_or("console") == "console";
    let (store_col, actor_col, time_col) = if console { ("l.store_id_ref", "l.actor_email", "l.created_at") } else { ("e.subject_store_id", "e.actor_email", "e.created_at") };
    let mut ps = Params::default();
    let mut parts = vec!["true".to_string()];
    if let Some(s) = store {
        parts.push(format!("{store_col} = {}::uuid", ps.p(s.to_string())));
    }
    if let Some(a) = actor_q.as_deref().map(super::input::js_trim).filter(|a| !a.is_empty()) {
        parts.push(format!("{actor_col} ilike {}", ps.p(like_pattern(a))));
    }
    if let Some(f) = from {
        parts.push(format!("{time_col} >= {}::text::timestamptz", ps.p(iso(&f))));
    }
    if let Some(t) = to {
        parts.push(format!("{time_col} < {}::text::timestamptz", ps.p(iso(&t))));
    }
    let wh = parts.join(" and ");
    let tx = owner.build_transaction().read_only(true).start().await.map_err(db)?;
    let (count_sql, rows_sql) = if console {
        (
            format!("select count(*)::text as total from platform_access_log l where {wh}"),
            format!(
                r#"select l.id::text, l.created_at, l.actor_email, l.action, l.store_id_ref::text as store_id,
          s.name as store_name, l.target as detail
        from platform_access_log l left join store s on s.id = l.store_id_ref
        where {wh}
        order by l.created_at desc, l.id limit {PAGE_SIZE} offset {offset}"#
            ),
        )
    } else {
        (
            format!("select count(*)::text as total from platform_audit_event e where {wh}"),
            format!(
                r#"select e.id::text, e.created_at, e.actor_email, e.action, e.subject_store_id::text as store_id,
          coalesce(s.name, e.subject_store_name) as store_name, e.detail::text as detail
        from platform_audit_event e left join store s on s.id = e.subject_store_id
        where {wh}
        order by e.created_at desc, e.id limit {PAGE_SIZE} offset {offset}"#
            ),
        )
    };
    // rust-api-ok: the console's own fixed SQL; filters are bound parameters
    let total = tx.query_one(&count_sql, &ps.refs()).await.map_err(db)?;
    let total = num(&total, 0);
    // rust-api-ok: the console's own fixed SQL; filters are bound parameters
    let rows = tx.query(&rows_sql, &ps.refs()).await.map_err(db)?;
    tx.commit().await.map_err(db)?;
    let out: Vec<V> = rows
        .iter()
        .map(|r| {
            V::obj()
                .set("id", text_v(r, 0))
                .set("at", date_v(r, 1))
                .set("actorEmail", text_v(r, 2))
                .set("action", text_v(r, 3))
                .set("storeId", text_v(r, 4))
                .set("storeName", text_v(r, 5))
                .set("detail", text_v(r, 6))
                .build()
        })
        .collect();
    let target = describe(&[
        ("source", source),
        ("actor", actor_q),
        ("from", from.as_ref().map(iso)),
        ("to", to.as_ref().map(iso)),
        ("page", page_in.map(|p| p.to_string())),
    ]);
    audit(owner, actor, "audit.list", store, target).await?;
    Ok(page_answer(out, total, page))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn is_back(r: &Result<(i32, Option<String>), Out>) -> bool {
        matches!(r, Err(Out::Fallback(_)))
    }

    #[test]
    fn handback_input_like_zod() {
        assert!(matches!(handback_input(&json!({ "days": 7 })), Ok((7, None))));
        assert!(matches!(handback_input(&json!({ "days": 90.0, "service": "api-rs" })), Ok((90, Some(ref s))) if s == "api-rs"));
        // Unknown keys are stripped, like z.object.
        assert!(matches!(handback_input(&json!({ "days": 1, "extra": true })), Ok((1, None))));
        for bad in [json!({}), json!({ "days": 0 }), json!({ "days": 91 }), json!({ "days": 1.5 }), json!({ "days": "7" }), json!({ "days": 7, "service": "worker-rs" }), json!(null)] {
            assert!(is_back(&handback_input(&bad)), "{bad}");
        }
    }

    #[test]
    fn checkout_shadow_paths_pick_the_shadow_rows_only() {
        let re = regex::Regex::new(CHECKOUT_SHADOW_PATHS).unwrap();
        for yes in [
            "page-plan",
            "page-plan:html",
            "page-plan:methods",
            "back-plan",
            "back-plan:location",
            "recover-plan:go",
            "return-plan",
            "start-plan:location",
            "place-plan",
            "place-plan:order.totalPaise",
            "place-order",
            "place-order:money.totalPaise",
            "place-order:start.razorpay.amount",
            "pay-plan:retry",
            "pay-plan:shopper-paid:status",
        ] {
            assert!(re.is_match(yes), "{yes}");
        }
        // `place` is Rust really placing (place-rule.ts), not a shadow; the rest are hand-backs.
        for no in ["place", "place:unknown", "checkout/place", "/products/x", "pay-plan", "page-planx", "x-page-plan", "order-plan"] {
            assert!(!re.is_match(no), "{no}");
        }
    }

    #[test]
    fn checkout_shadow_sql_is_read_only_storefront_week() {
        let q = checkout_shadow_sql();
        assert!(q.contains("service = 'storefront-rs'"));
        assert!(q.contains("- 7"));
        assert!(q.contains(CHECKOUT_SHADOW_PATHS));
        assert!(q.contains(&format!("limit {CHECKOUT_SHADOW_LIMIT}")));
        let lower = q.to_ascii_lowercase();
        for w in ["insert ", "update ", "delete ", "$1"] {
            assert!(!lower.contains(w), "{w}");
        }
    }

    #[test]
    fn handback_target_like_describe() {
        assert_eq!(describe(&[("days", Some("7".into())), ("service", None)]).as_deref(), Some("days=7"));
        assert_eq!(describe(&[("days", Some("30".into())), ("service", Some("storefront-rs".into()))]).as_deref(), Some("days=30 service=storefront-rs"));
    }
}
