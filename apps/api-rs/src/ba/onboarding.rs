//! Creating your own store, the calls around it (packages/api/src/routers/onboarding.ts):
//! `onboarding.start`, `onboarding.slugAvailability` and `onboarding.joinWaitlist`, with core's
//! `checkSignupGate`, `userOwnsAStore`, `unfinishedStore`, `checkSlugAvailability` and
//! `joinSignupWaitlist` (packages/core/src/onboarding), and `onboarding.create` (the router's
//! gate + invite, core `createStore`, Better Auth 1.7.14's `createOrganization` and
//! `setActiveOrganization`): every row TS writes, in TS's order and transactions.
//!
//! `protectedProcedure`: the cookie session or the mobile app's token (`account_more::session_of`).
//! Hands back to TS: input Zod would refuse (TS answers its own 400), non-ASCII text that JS would
//! lower-case, an env value `loadEnv` would refuse (TS answers 500), no Redis for the waitlist
//! limit (TS falls back to an in-process limiter), a session email the waitlist schema refuses.
use axum::http::HeaderMap;
use chrono::Utc;
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::account_more::session_of;
use super::store;
use crate::procs::R;
use crate::rpc::{Out, RpcError, V};
use crate::AppState;

const PATHS: &[&str] = &["onboarding.start", "onboarding.slugAvailability", "onboarding.joinWaitlist", "onboarding.create"];

/// `WAITLIST_RULE`: 5 an hour, per person and per IP.
const WAITLIST_MAX: i64 = 5;
const WAITLIST_WINDOW_MS: i64 = 60 * 60 * 1000;

pub fn handles(path: &str) -> bool {
    PATHS.contains(&path)
}

fn fb(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn dbe(e: tokio_postgres::Error) -> Out {
    crate::procs::db_err(e)
}

fn bad_input(why: &str) -> Out {
    fb(format!("input: {why} (TS gives the Zod error)"))
}

pub async fn call(st: &AppState, path: &str, headers: &HeaderMap, input: Value) -> Out {
    if let Some(why) = crate::step_up::refuse_all(path, &input) {
        return fb(why);
    }
    match run(st, path, headers, &input).await {
        Ok(v) => Out::Ok(v),
        Err(o) => o,
    }
}

async fn run(st: &AppState, path: &str, headers: &HeaderMap, input: &Value) -> R<V> {
    match path {
        // The input is parsed before the handler runs, so a bad one never reaches the session's
        // reads; the session itself is checked first by the procedure's middleware.
        "onboarding.slugAvailability" => {
            let (client, _s) = session_of(st, headers).await?;
            let slug = slug_input(input)?;
            slug_availability(&client, &slug).await
        }
        "onboarding.start" => {
            let (mut client, s) = session_of(st, headers).await?;
            start(&mut client, &s).await
        }
        "onboarding.joinWaitlist" => {
            let (client, s) = session_of(st, headers).await?;
            join_waitlist(st, &client, &s, headers, input).await
        }
        "onboarding.create" => {
            // Better Auth's `createOrganization` finds no session behind the mobile app's token
            // (TS answers 500 after making the store row); only the cookie session is ported.
            if headers.contains_key(axum::http::header::AUTHORIZATION) {
                return Err(fb("onboarding.create with an Authorization header (Better Auth needs the cookie session)"));
            }
            let (mut client, s) = session_of(st, headers).await?;
            create(&mut client, &s, input).await
        }
        _ => Err(fb("not ported")),
    }
}

// ---- onboarding.create ------------------------------------------------------------------------

/// Better Auth's `organizationLimit` (packages/auth/src/merchant.ts).
const ORGANIZATION_LIMIT: i64 = 10;
/// `PREINSTALLED_APPS` (Automations) and `SHOPIFY_IMPORT_ID`.
const AUTOMATIONS_APP_ID: &str = "automations";
const SHOPIFY_IMPORT_ID: &str = "shopify-import";
/// `FOUNDING_OFFER` (open, 20 places, 30-day trial) and `TRIAL_DAYS`.
const FOUNDING_OPEN: bool = true;
const FOUNDING_SLOTS: i64 = 20;
const FOUNDING_TRIAL_DAYS: i64 = 30;
const TRIAL_DAYS: i64 = 14;
const DAY_MS: i64 = 86_400_000;

const SELLS_WHAT: &[&str] = &["fashion", "beauty", "jewellery", "home", "electronics", "food", "handmade", "other"];
const SELLS_ON: &[&str] = &["shopify", "website", "social", "marketplace", "none"];

/// `BusinessProfileSchema` output.
struct Profile {
    sells: String,
    country: String,
    state: String,
    sells_on: String,
}

/// `new Date()`: JS time is whole milliseconds.
fn js_now() -> chrono::DateTime<Utc> {
    let now = Utc::now();
    chrono::DateTime::from_timestamp_millis(now.timestamp_millis()).unwrap_or(now)
}

/// `BusinessProfileSchema.optional()`: None when left out. Zod refusals hand back (TS's 400).
fn profile_input(input: &Value) -> R<Option<Profile>> {
    let Some(p) = input.get("profile") else { return Ok(None) };
    let Value::Object(p) = p else { return Err(bad_input("profile")) };
    let one_of = |k: &str, set: &[&str]| -> R<String> {
        match p.get(k) {
            Some(Value::String(s)) if set.contains(&s.as_str()) => Ok(s.clone()),
            _ => Err(bad_input(k)),
        }
    };
    let sells = one_of("sells", SELLS_WHAT)?;
    let sells_on = one_of("sellsOn", SELLS_ON)?;
    // z.string().trim().length(2).toUpperCase().default('IN')
    let country = match p.get("country") {
        None => "IN".to_string(),
        Some(Value::String(c)) => {
            let t = js_trim(c);
            if !t.is_ascii() {
                return Err(fb("non-ASCII profile country (JS upper-casing)"));
            }
            if t.len() != 2 {
                return Err(bad_input("country"));
            }
            t.to_ascii_uppercase()
        }
        Some(_) => return Err(bad_input("country")),
    };
    // z.string().trim().max(100).default('')
    let state = match p.get("state") {
        None => String::new(),
        Some(Value::String(s)) => {
            let t = js_trim(s);
            if t.encode_utf16().count() > 100 {
                return Err(bad_input("state"));
            }
            t.to_string()
        }
        Some(_) => return Err(bad_input("state")),
    };
    Ok(Some(Profile { sells, country, state, sells_on }))
}

/// `starterCollections(sells)`: (title, tag), the kind's own then the common two.
fn starter_collections(sells: &str) -> Vec<(&'static str, &'static str)> {
    let own: &[(&str, &str)] = match sells {
        "fashion" => &[("Women", "women"), ("Men", "men"), ("Kids", "kids")],
        "beauty" => &[("Skin care", "skin-care"), ("Hair care", "hair-care"), ("Makeup", "makeup")],
        "jewellery" => &[("Earrings", "earrings"), ("Necklaces", "necklaces"), ("Rings", "rings")],
        "home" => &[("Decor", "decor"), ("Kitchen", "kitchen"), ("Bed and bath", "bed-and-bath")],
        "electronics" => &[("Accessories", "accessories"), ("Audio", "audio"), ("Gadgets", "gadgets")],
        "food" => &[("Snacks", "snacks"), ("Sweets", "sweets"), ("Gift boxes", "gift-boxes")],
        "handmade" => &[("Handmade gifts", "gifts"), ("Home decor", "decor")],
        _ => &[],
    };
    let mut out = own.to_vec();
    out.extend([("New arrivals", "new"), ("Best sellers", "bestseller")]);
    out
}

/// `slugify` for the fixed ASCII starter titles: lower-case words joined by `-`.
fn starter_slug(title: &str) -> String {
    let mut out = String::new();
    for word in title.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()) {
        if !out.is_empty() {
            out.push('-');
        }
        out.push_str(&word.to_ascii_lowercase());
    }
    out
}

/// `isPlatformStaffEmail(email, env().PLATFORM_ADMIN_EMAILS)`; Err hands back where JS
/// lower-casing could differ.
fn platform_staff(email: &str) -> R<bool> {
    let raw = std::env::var("PLATFORM_ADMIN_EMAILS").unwrap_or_default();
    if !raw.is_ascii() {
        return Err(fb("PLATFORM_ADMIN_EMAILS is not ASCII (JS lower-casing)"));
    }
    let list: Vec<String> = raw.split(',').map(|e| js_trim(e).to_ascii_lowercase()).filter(|e| e.contains('@')).collect();
    let value = js_trim(email);
    if value.is_empty() || list.is_empty() {
        return Ok(false);
    }
    if !value.is_ascii() {
        return Err(fb("non-ASCII session email (JS lower-casing)"));
    }
    Ok(list.contains(&value.to_ascii_lowercase()))
}

/// JS truthiness of a parsed jsonb value.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// `parseAppsSettings` + `installApp` for each id: `{ installed, settings? }`.
fn apps_with(raw: Option<&Value>, ids: &[&str]) -> Value {
    let parsed = match raw {
        Some(Value::Object(o)) => {
            let installed = match o.get("installed") {
                None => Some(Vec::new()),
                Some(Value::Array(xs)) => xs.iter().map(|x| x.as_str().filter(|s| !s.is_empty()).map(String::from)).collect::<Option<Vec<_>>>(),
                Some(_) => None,
            };
            let settings = match o.get("settings") {
                None => Some(None),
                Some(Value::Object(s)) => Some(Some(s.clone())),
                Some(_) => None,
            };
            match (installed, settings) {
                (Some(i), Some(s)) => (i, s),
                _ => (Vec::new(), None),
            }
        }
        _ => (Vec::new(), None),
    };
    let (mut installed, settings) = parsed;
    for id in ids {
        if !installed.iter().any(|x| x == id) {
            installed.push((*id).to_string());
        }
    }
    let mut o = serde_json::Map::new();
    o.insert("installed".into(), Value::Array(installed.into_iter().map(Value::String).collect()));
    if let Some(s) = settings {
        o.insert("settings".into(), Value::Object(s));
    }
    Value::Object(o)
}

/// The store's own row (`findOwnRow`): slug, organization id, legacy theme tokens.
struct OwnRow {
    slug: String,
    organization_id: Option<String>,
    theme: Option<Value>,
}

/// A transaction with `app.store_id` set (`withStore`).
async fn store_tx<'a>(client: &'a mut deadpool_postgres::Object, sid: &uuid::Uuid) -> R<deadpool_postgres::Transaction<'a>> {
    let tx = client.transaction().await.map_err(dbe)?;
    tx.query("select set_config('app.store_id', $1, true)", &[&sid.to_string()]).await.map_err(dbe)?;
    Ok(tx)
}

async fn find_own_row(client: &mut deadpool_postgres::Object, sid: &uuid::Uuid) -> R<Option<OwnRow>> {
    let tx = store_tx(client, sid).await?;
    let row = tx.query_opt(r#"select "slug", "organization_id", "theme" from "store" where "store"."id" = $1"#, &[sid]).await.map_err(dbe)?;
    tx.commit().await.map_err(dbe)?;
    Ok(row.map(|r| OwnRow { slug: r.get(0), organization_id: r.get(1), theme: r.get(2) }))
}

/// `findLiveSignupInvite`: the first unused row for the email, when not expired.
async fn live_invite(client: &tokio_postgres::Client, email: &str) -> R<Option<uuid::Uuid>> {
    if !email.is_ascii() {
        return Err(fb("non-ASCII email (JS lower-casing)"));
    }
    let norm = js_trim(email).to_ascii_lowercase();
    let row = client
        .query_opt(r#"select "id", "expires_at" from "signup_invite" where ("signup_invite"."email" = $1 and "signup_invite"."used_at" is null)"#, &[&norm])
        .await
        .map_err(dbe)?;
    Ok(row.filter(|r| r.get::<_, chrono::DateTime<Utc>>(1).timestamp_millis() > Utc::now().timestamp_millis()).map(|r| r.get(0)))
}

/// `onboarding.create`. TS order: the signup gate, `consumeSignupInvite`, then `createStore`
/// (slug refusals, the store row, its domains and platform route, Better Auth's organization +
/// owner member + active organization, the store's link to it, then one transaction of roles,
/// owner member, Minimal theme, India market, shipping, profile, trial plan, apps), then
/// `setActiveOrganization`. Any refusal or error after the invite was consumed gives it back.
///
/// Hands back before anything is written (each is a case TS answers with a raw 500 after
/// writing, or a step Rust does not model):
/// - Better Auth would refuse the organization (organization limit, or its slug already used);
///   TS then deletes the new store and domains but leaves the `domain.route_requested` outbox row.
/// - a resumed store whose legacy `store.theme` is set and has no main theme yet
///   (`parseTheme(store.theme)` is not ported);
/// - a profile for a resumed store that already has products (the starter collections'
///   automatic sync would add members; `collection_sync` needs a store `Ctx`).
async fn create(client: &mut deadpool_postgres::Object, s: &crate::auth::Session, input: &Value) -> R<V> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    let Some(Value::String(raw_name)) = input.get("name") else { return Err(bad_input("name")) };
    let name = js_trim(raw_name).to_string();
    let n = name.encode_utf16().count();
    if n == 0 || n > 120 {
        return Err(bad_input("name"));
    }
    let slug = slug_input(input)?;
    let profile = profile_input(input)?;
    let staff = platform_staff(&s.email)?;
    let owns = owns_a_store(client, &s.user_id).await?;
    let mode = signup_mode()?;
    // `checkSignupGate`: the invite only matters for a first store in invite mode.
    let invite = if owns || mode == "open" {
        None
    } else {
        match live_invite(client, &s.email).await? {
            Some(id) => Some(id),
            None => return Err(Out::Err(RpcError::new("FORBIDDEN", 403, "Signups are invite-only for now"))),
        }
    };
    let problem = slug_format_problem(&slug);
    let sid: uuid::Uuid = deterministic_store_id(&s.user_id, &slug).parse().map_err(|_| fb("store id"))?;
    if problem.is_none() {
        precheck(client, s, &sid, &slug, profile.is_some()).await?;
    }
    if let Some(id) = invite {
        // `consumeSignupInvite`: true for exactly one caller.
        let n = client
            .execute(r#"update "signup_invite" set "used_at" = $2 where ("signup_invite"."id" = $1 and "signup_invite"."used_at" is null)"#, &[&id, &js_now()])
            .await
            .map_err(dbe)?;
        if n == 0 {
            return Err(Out::Err(RpcError::new("FORBIDDEN", 403, "Signups are invite-only for now")));
        }
    }
    let out = create_store(client, s, &name, &slug, sid, problem, profile.as_ref(), staff).await;
    match out {
        Ok(v) => Ok(v),
        Err(e) => {
            if let Some(id) = invite {
                // `releaseSignupInvite`
                if let Err(re) = client.execute(r#"update "signup_invite" set "used_at" = null where "signup_invite"."id" = $1"#, &[&id]).await {
                    return Err(dbe(re));
                }
            }
            Err(e)
        }
    }
}

/// The read-only checks behind the hand-backs listed on [`create`].
async fn precheck(client: &mut deadpool_postgres::Object, s: &crate::auth::Session, sid: &uuid::Uuid, slug: &str, profile: bool) -> R<()> {
    let own = find_own_row(client, sid).await?;
    if own.is_none() {
        // Someone else's address: TS answers SLUG_TAKEN before Better Auth is asked.
        let taken: Option<bool> = client.query_one("select store_slug_taken($1) as taken", &[&slug]).await.map_err(dbe)?.get(0);
        if taken.unwrap_or(false) {
            return Ok(());
        }
    }
    if let Some(row) = own.as_ref() {
        let tx = store_tx(client, sid).await?;
        let themed = tx.query_opt(r#"select "id" from "theme" where "theme"."role" = 'main' limit 1"#, &[]).await.map_err(dbe)?.is_some();
        let products: i64 = tx.query_one(r#"select count(*)::int8 from "product""#, &[]).await.map_err(dbe)?.get(0);
        tx.commit().await.map_err(dbe)?;
        if !themed && row.theme.as_ref().is_some_and(|t| !t.is_null()) {
            return Err(fb("resumed store with legacy store.theme and no main theme (parseTheme in TS)"));
        }
        if profile && products > 0 {
            return Err(fb("profile on a resumed store with products (starter collections sync members)"));
        }
    }
    if own.as_ref().is_none_or(|r| r.organization_id.is_none()) {
        // Better Auth `listOrganizations` (member rows; the join can only lower the count) and
        // `findOrganizationBySlug`.
        let orgs: i64 = client.query_one(r#"select count(*)::int8 from "member" where "member"."user_id" = $1"#, &[&s.user_id]).await.map_err(dbe)?.get(0);
        if orgs >= ORGANIZATION_LIMIT {
            return Err(fb("Better Auth organization limit (TS deletes the store, keeps an outbox row, answers 500)"));
        }
        if client.query_opt(r#"select 1 from "organization" where "slug" = $1"#, &[&slug]).await.map_err(dbe)?.is_some() {
            return Err(fb("organization slug already used (Better Auth refuses; TS answers 500)"));
        }
    }
    Ok(())
}

fn onboarding_err(code: &'static str, msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(serde_json::json!({ "code": code })))
}

/// `createStore` + the router's `setActiveOrganization`.
#[allow(clippy::too_many_arguments)]
async fn create_store(
    client: &mut deadpool_postgres::Object,
    s: &crate::auth::Session,
    name: &str,
    slug: &str,
    sid: uuid::Uuid,
    problem: Option<&str>,
    profile: Option<&Profile>,
    staff: bool,
) -> R<V> {
    match problem {
        Some("reserved") => return Err(onboarding_err("SLUG_RESERVED", "That store address is reserved")),
        Some(_) => return Err(onboarding_err("SLUG_INVALID", "Store address should be 3-40 lower-case letters, numbers or hyphens")),
        None => {}
    }
    let new_id = crate::procs::writes::NEW_ID_SQL;

    // The store row, in its own transaction (a unique violation is either our own retry or
    // someone else's address).
    let mut own = find_own_row(client, &sid).await?;
    let created = own.is_none();
    if own.is_none() {
        let tx = store_tx(client, &sid).await?;
        let ins = tx.query_one(r#"insert into "store" ("id", "slug", "name") values ($1, $2, $3) returning "slug", "organization_id", "theme""#, &[&sid, &slug, &name]).await;
        match ins {
            Ok(r) => {
                tx.commit().await.map_err(dbe)?;
                own = Some(OwnRow { slug: r.get(0), organization_id: r.get(1), theme: r.get(2) });
            }
            Err(e) if e.code() == Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION) => {
                drop(tx);
                own = find_own_row(client, &sid).await?;
                if own.is_none() {
                    return Err(onboarding_err("SLUG_TAKEN", "That store address is already taken"));
                }
            }
            Err(e) => return Err(dbe(e)),
        }
    }
    let Some(own) = own else { return Err(dbe_msg()) };

    // Domains, then the platform route (requestPlatformRoute is always true).
    let mut hosts = vec![(format!("{slug}.{}", platform_domain()), true)];
    if std::env::var("NODE_ENV").ok().as_deref() != Some("production") {
        hosts.push((format!("{slug}.localhost"), false));
    }
    {
        let tx = store_tx(client, &sid).await?;
        for (host, primary) in &hosts {
            let already = tx.query_opt(r#"select "id" from "store_domain" where "store_domain"."hostname" = $1"#, &[host]).await.map_err(dbe)?;
            if already.is_none() {
                if *primary {
                    // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
                    let sql = format!(r#"insert into "store_domain" ("id", "store_id", "hostname", "is_primary") values ({new_id}, $1, $2, true)"#);
                    tx.execute(&sql, &[&sid, host]).await.map_err(dbe)?;
                } else {
                    // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
                    let sql = format!(r#"insert into "store_domain" ("id", "store_id", "hostname") values ({new_id}, $1, $2)"#);
                    tx.execute(&sql, &[&sid, host]).await.map_err(dbe)?;
                }
            }
        }
        let row = tx
            .query_opt(
                r#"select "id" from "store_domain" where ("store_domain"."store_id" = $1 and "store_domain"."hostname" = $2 and "store_domain"."route_status" = 'none')"#,
                &[&sid, &hosts[0].0],
            )
            .await
            .map_err(dbe)?;
        if let Some(r) = row {
            let domain_id: uuid::Uuid = r.get(0);
            tx.execute(r#"update "store_domain" set "ssl_status" = 'issuing' where "store_domain"."id" = $1"#, &[&domain_id]).await.map_err(dbe)?;
            // requestDomainRoute
            tx.execute(r#"update "store_domain" set "route_status" = 'pending', "route_requested_at" = $2 where "store_domain"."id" = $1"#, &[&domain_id, &js_now()])
                .await
                .map_err(dbe)?;
            // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
            let sql = format!(r#"insert into "outbox_event" ("id", "store_id", "type", "payload") values ({new_id}, $1, 'domain.route_requested', $2)"#);
            tx.execute(&sql, &[&sid, &serde_json::json!({ "domainId": domain_id.to_string() })]).await.map_err(dbe)?;
        }
        tx.commit().await.map_err(dbe)?;
    }

    // Better Auth `createOrganization` on its own connection (no transaction): the organization,
    // the creator as `owner`, the session's active organization. Its refusals were checked
    // before anything was written (`precheck`); a refusal appearing meanwhile hands back here
    // with the store already made, which a TS re-run picks up (createStore is resumable).
    let organization_id = match own.organization_id.clone() {
        Some(o) => o,
        None => {
            let orgs: i64 = client.query_one(r#"select count(*)::int8 from "member" where "member"."user_id" = $1"#, &[&s.user_id]).await.map_err(dbe)?.get(0);
            let slug_used = client.query_opt(r#"select 1 from "organization" where "slug" = $1"#, &[&slug]).await.map_err(dbe)?.is_some();
            if orgs >= ORGANIZATION_LIMIT || slug_used {
                return Err(fb("Better Auth would refuse the organization (changed since the check)"));
            }
            let org = store::gen_id();
            let at = js_now();
            client
                .execute(r#"insert into "organization" ("id", "name", "slug", "created_at") values ($1, $2, $3, $4)"#, &[&org, &name, &slug, &at])
                .await
                .map_err(dbe)?;
            client
                .execute(r#"insert into "member" ("id", "organization_id", "user_id", "role", "created_at") values ($1, $2, $3, 'owner', $4)"#, &[&store::gen_id(), &org, &s.user_id, &js_now()])
                .await
                .map_err(dbe)?;
            client
                .execute(r#"update "session" set "active_organization_id" = $2, "updated_at" = $3 where "session"."id" = $1"#, &[&s.session_id, &org, &js_now()])
                .await
                .map_err(dbe)?;
            let tx = store_tx(client, &sid).await?;
            tx.execute(r#"update "store" set "organization_id" = $1 where "store"."id" = $2"#, &[&org, &sid]).await.map_err(dbe)?;
            tx.commit().await.map_err(dbe)?;
            org
        }
    };

    // One transaction: roles, owner member, theme, market, shipping, profile, plan, apps.
    {
        let tx = store_tx(client, &sid).await?;
        super::invites::seed_system_roles(&tx, sid).await.map_err(dbe)?;
        let owner_role: uuid::Uuid = match tx.query_opt(r#"select "id" from "role" where ("role"."store_id" = $1 and "role"."slug" = 'owner') limit 1"#, &[&sid]).await.map_err(dbe)? {
            Some(r) => r.get(0),
            None => return Err(dbe_msg()),
        };
        // upsertMember (active, not invited by anyone)
        let existing = tx
            .query_opt(r#"select "id" from "store_member" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#, &[&sid, &s.user_id])
            .await
            .map_err(dbe)?;
        match existing {
            Some(r) => {
                let mid: uuid::Uuid = r.get(0);
                tx.execute(r#"update "store_member" set "role_id" = $2, "status" = 'active', "updated_at" = $3 where "store_member"."id" = $1"#, &[&mid, &owner_role, &js_now()])
                    .await
                    .map_err(dbe)?;
            }
            None => {
                // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
                let sql = format!(r#"insert into "store_member" ("id", "store_id", "user_id", "role_id", "status", "invited_by") values ({new_id}, $1, $2, $3, 'active', null)"#);
                tx.execute(&sql, &[&sid, &s.user_id, &owner_role]).await.map_err(dbe)?;
            }
        }
        // ensureMainTheme(tx, storeId, 'minimal')
        if tx.query_opt(r#"select "id" from "theme" where "theme"."role" = 'main'"#, &[]).await.map_err(dbe)?.is_none() {
            let legacy: Option<Value> = tx.query_opt(r#"select "theme" from "store" where "store"."id" = $1"#, &[&sid]).await.map_err(dbe)?.and_then(|r| r.get(0));
            if legacy.is_some_and(|t| !t.is_null()) {
                return Err(fb("legacy store.theme appeared (parseTheme in TS); a TS re-run resumes"));
            }
            let settings = minimal_theme()?;
            // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
            let sql = format!(r#"insert into "theme" ("id", "store_id", "name", "role", "preset", "settings", "published_at") values ({new_id}, $1, 'Minimal', 'main', 'minimal', $2, $3)"#);
            tx.execute(&sql, &[&sid, &settings, &js_now()]).await.map_err(dbe)?;
        }
        // ensurePrimaryMarket
        if tx.query_opt(r#"select "id" from "market" where "market"."is_primary" = true limit 1"#, &[]).await.map_err(dbe)?.is_none() {
            let currency: String = tx.query_opt(r#"select "currency" from "store" where "store"."id" = $1"#, &[&sid]).await.map_err(dbe)?.map(|r| r.get::<_, String>(0)).unwrap_or_default();
            if !currency.is_ascii() {
                return Err(fb("non-ASCII store currency (JS upper-casing)"));
            }
            let upper = currency.to_ascii_uppercase();
            let currency = if upper.len() == 3 && upper.bytes().all(|b| b.is_ascii_uppercase()) { upper } else { "INR".to_string() };
            // freeHandle(tx, 'India')
            let used: Vec<String> = tx
                .query(r#"select "handle" from "market" where ("market"."handle" = $1 or "market"."handle" like $2)"#, &[&"india", &"india-%"])
                .await
                .map_err(dbe)?
                .iter()
                .map(|r| r.get(0))
                .collect();
            let mut handle = "india".to_string();
            let mut k = 2;
            while used.contains(&handle) {
                handle = format!("india-{k}");
                k += 1;
            }
            // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
            let sql = format!(r#"insert into "market" ("id", "store_id", "name", "handle", "is_primary", "currency") values ({new_id}, $1, 'India', $2, true, $3) on conflict do nothing returning "id""#);
            if let Some(r) = tx.query_opt(&sql, &[&sid, &handle, &currency]).await.map_err(dbe)? {
                let market_id: uuid::Uuid = r.get(0);
                // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
                let sql = format!(r#"insert into "market_region" ("id", "store_id", "market_id", "country_code") values ({new_id}, $1, $2, 'IN') on conflict do nothing"#);
                tx.execute(&sql, &[&sid, &market_id]).await.map_err(dbe)?;
            }
        }
        // seedWaimersShipping
        if tx.query_opt(r#"select "id" from "shipping_zone" where "shipping_zone"."store_id" = $1 limit 1"#, &[&sid]).await.map_err(dbe)?.is_none() {
            // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
            let sql = format!(r#"insert into "shipping_zone" ("id", "store_id", "name", "state_codes", "pincode_rules", "position") values ({new_id}, $1, 'All India', '{{}}', '[]'::jsonb, 0) returning "id""#);
            let zone: uuid::Uuid = tx.query_one(&sql, &[&sid]).await.map_err(dbe)?.get(0);
            // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
            let sql = format!(r#"insert into "shipping_rate" ("id", "store_id", "zone_id", "name", "condition", "price_paise", "free_above_paise", "position") values ({new_id}, $1, $2, 'Standard', 'none', 4900, 99900, 0)"#);
            tx.execute(&sql, &[&sid, &zone]).await.map_err(dbe)?;
        }
        if let Some(p) = profile {
            apply_business_profile(&tx, &sid, p).await?;
        }
        // startSignupPlan(tx, storeId, new Date(), undefined, platformStaff)
        let now = js_now();
        if tx.query_opt(r#"select "id" from "store_plan" where "store_plan"."store_id" = $1"#, &[&sid]).await.map_err(dbe)?.is_none() {
            tx.query("select pg_advisory_xact_lock(hashtext('founding_offer'))", &[]).await.map_err(dbe)?;
            let taken: i64 = tx.query_one("select founding_offer_taken()::int8 as n", &[]).await.map_err(dbe)?.get::<_, Option<i64>>(0).unwrap_or(0);
            // signupTrial
            let (place, days) = if staff {
                (false, if FOUNDING_OPEN { FOUNDING_TRIAL_DAYS } else { TRIAL_DAYS })
            } else {
                let place = FOUNDING_OPEN && taken < FOUNDING_SLOTS;
                (place, if place { FOUNDING_TRIAL_DAYS } else { TRIAL_DAYS })
            };
            let ends = now + chrono::Duration::milliseconds(days * DAY_MS);
            let founding: Option<chrono::DateTime<Utc>> = if place { Some(now) } else { None };
            // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
            let sql = format!(
                r#"insert into "store_plan" ("id", "store_id", "plan", "interval", "status", "trial_ends_at", "founding_offer_at") values ({new_id}, $1, 'growth', 'month', 'trialing', $2, $3) on conflict ("store_id") do nothing"#
            );
            tx.execute(&sql, &[&sid, &ends, &founding]).await.map_err(dbe)?;
        }
        // installStoreApps: lockStoreApps, installApp for each, written back.
        let raw: Option<Value> = tx.query_opt(r#"select "apps" from "store" where "store"."id" = $1 for update"#, &[&sid]).await.map_err(dbe)?.and_then(|r| r.get(0));
        let mut ids = vec![AUTOMATIONS_APP_ID];
        if profile.is_some_and(|p| p.sells_on == "shopify") {
            ids.push(SHOPIFY_IMPORT_ID);
        }
        let apps = apps_with(raw.as_ref(), &ids);
        tx.execute(r#"update "store" set "apps" = $1 where "store"."id" = $2"#, &[&apps, &sid]).await.map_err(dbe)?;
        tx.commit().await.map_err(dbe)?;
    }

    // The router's `setActiveOrganization`: membership, the organization, the session again.
    let member = client
        .query_opt(r#"select 1 from "member" where ("member"."user_id" = $1 and "member"."organization_id" = $2)"#, &[&s.user_id, &organization_id])
        .await
        .map_err(dbe)?;
    let org_exists = client.query_opt(r#"select 1 from "organization" where "id" = $1"#, &[&organization_id]).await.map_err(dbe)?.is_some();
    if member.is_none() || !org_exists {
        // Better Auth clears the active organization and throws (TS answers 500): only a store
        // whose organization lost this owner meanwhile; left to TS.
        return Err(fb("setActiveOrganization would refuse (not a member / no organization)"));
    }
    client
        .execute(r#"update "session" set "active_organization_id" = $2, "updated_at" = $3 where "session"."id" = $1"#, &[&s.session_id, &organization_id, &js_now()])
        .await
        .map_err(dbe)?;

    let next_path = if profile.is_some_and(|p| p.sells_on == "shopify") { format!("/apps/{SHOPIFY_IMPORT_ID}") } else { "/".to_string() };
    Ok(V::obj()
        .set("storeId", sid.to_string())
        .set("organizationId", organization_id)
        .set("slug", own.slug)
        .set("created", created)
        .set("nextPath", next_path)
        .build())
}

/// TS throws a plain Error here (`store row missing after insert`, `owner role was not seeded`):
/// oRPC's 500.
fn dbe_msg() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

/// `applyThemePreset(defaultTheme, 'minimal')` (the preset constant carries defaultTheme's brand).
fn minimal_theme() -> R<Value> {
    let mut v = procs_konst_theme_create()["presets"]["minimal"]["settings"].clone();
    let brand = procs_konst_default_theme()["brand"].clone();
    let Some(o) = v.as_object_mut() else { return Err(fb("minimal preset constant")) };
    if !brand.is_null() {
        o.insert("brand".into(), brand);
    }
    Ok(v)
}

/// `applyBusinessProfile`: the business profile (+ the address while still empty), then each
/// starter collection not already there (automatic, "tag is <tag>"; no products to sync, see
/// `precheck`).
async fn apply_business_profile(tx: &deadpool_postgres::Transaction<'_>, sid: &uuid::Uuid, p: &Profile) -> R<()> {
    let new_id = crate::procs::writes::NEW_ID_SQL;
    let address: Option<Value> = tx.query_opt(r#"select "address" from "store" where "store"."id" = $1"#, &[sid]).await.map_err(dbe)?.and_then(|r| r.get(0));
    let bp = serde_json::json!({ "sells": p.sells, "sellsOn": p.sells_on });
    if address.as_ref().is_some_and(truthy) {
        tx.execute(r#"update "store" set "business_profile" = $1 where "store"."id" = $2"#, &[&bp, sid]).await.map_err(dbe)?;
    } else {
        // StoreAddressSchema.parse({ ...emptyStoreAddress, state, country }): both already trimmed
        // and within their limits.
        let addr = serde_json::json!({ "line1": "", "line2": "", "city": "", "state": p.state, "pincode": "", "country": p.country });
        tx.execute(r#"update "store" set "business_profile" = $1, "address" = $2 where "store"."id" = $3"#, &[&bp, &addr, sid]).await.map_err(dbe)?;
    }
    let existing: Vec<String> = tx.query(r#"select "title" from "collection""#, &[]).await.map_err(dbe)?.iter().map(|r| r.get(0)).collect();
    for (title, tag) in starter_collections(&p.sells) {
        if existing.iter().any(|t| t == title) {
            continue;
        }
        // uniqueCollectionHandle(tx, title)
        let base = starter_slug(title);
        let like = format!("{base}-%");
        let taken: Vec<String> = tx
            .query(r#"select "handle" from "collection" where "collection"."handle" = $1 OR "collection"."handle" LIKE $2"#, &[&base, &like])
            .await
            .map_err(dbe)?
            .iter()
            .map(|r| r.get(0))
            .collect();
        let mut handle = base.clone();
        let mut k = 2;
        while taken.contains(&handle) {
            handle = format!("{base}-{k}");
            k += 1;
        }
        let rules = serde_json::json!({ "match": "all", "conditions": [{ "field": "tag", "op": "eq", "value": tag }] });
        // rust-api-ok: NEW_ID_SQL (`newId()`) is a fixed fragment
        let sql = format!(
            r#"insert into "collection" ("id", "store_id", "handle", "title", "description", "image_media_id", "kind", "rules", "sort_order", "seo_title", "seo_description", "status") values ({new_id}, $1, $2, $3, null, null, 'automatic', $4, 'manual', null, null, 'active') returning "id""#
        );
        let cid: uuid::Uuid = tx.query_one(&sql, &[sid, &handle, &title, &rules]).await.map_err(dbe)?.get(0);
        // syncAutomaticCollection → writeMembers with no matching product: the delete only.
        tx.execute(r#"delete from "collection_product" where "collection_product"."collection_id" = $1"#, &[&cid]).await.map_err(dbe)?;
    }
    Ok(())
}

// ---- env --------------------------------------------------------------------------------------

/// `withoutBlanks`: a blank value is treated as unset.
fn env_set(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty())
}

/// `env().MERCHANT_SIGNUP_MODE`: `invite` | `open`, default `open`.
fn signup_mode() -> R<&'static str> {
    match env_set("MERCHANT_SIGNUP_MODE").as_deref() {
        None | Some("open") => Ok("open"),
        Some("invite") => Ok("invite"),
        Some(_) => Err(fb("Invalid environment: MERCHANT_SIGNUP_MODE (TS answers 500)")),
    }
}

/// `env().PLATFORM_STORE_DOMAIN`, default `waimers.store`.
fn platform_domain() -> String {
    env_set("PLATFORM_STORE_DOMAIN").unwrap_or_else(|| "waimers.store".into())
}

// ---- the signup gate --------------------------------------------------------------------------

/// `isOwnerRole`: a Better Auth role list that includes `owner`.
fn is_owner_role(role: &str) -> bool {
    role.split(',').any(|r| r.trim() == "owner")
}

/// `userOwnsAStore`.
async fn owns_a_store(client: &tokio_postgres::Client, user_id: &str) -> R<bool> {
    let rows = client.query(r#"select "role" from "member" where "member"."user_id" = $1"#, &[&user_id]).await.map_err(dbe)?;
    Ok(rows.iter().any(|r| is_owner_role(&r.get::<_, String>(0))))
}

/// `checkSignupGate(...).allowed` (the invite itself is only used by `create`).
async fn signup_allowed(client: &tokio_postgres::Client, email: &str, owns: bool) -> R<bool> {
    // `env()` is read (and checked) before the gate looks at anything.
    let mode = signup_mode()?;
    if owns || mode == "open" {
        return Ok(true);
    }
    // `findLiveSignupInvite`: the first unused row for the email, then its expiry.
    if !email.is_ascii() {
        return Err(fb("non-ASCII email (JS lower-casing)"));
    }
    let norm = js_trim(email).to_ascii_lowercase();
    let row = client
        .query_opt(r#"select "expires_at" from "signup_invite" where ("signup_invite"."email" = $1 and "signup_invite"."used_at" is null)"#, &[&norm])
        .await
        .map_err(dbe)?;
    Ok(row.is_some_and(|r| r.get::<_, chrono::DateTime<Utc>>(0).timestamp_millis() > Utc::now().timestamp_millis()))
}

/// `deterministicStoreId`: the store id `createStore` derives from the owner and the address.
fn deterministic_store_id(owner: &str, slug: &str) -> String {
    let hex: String = Sha256::digest(format!("store:{owner}:{slug}").as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// `unfinishedStore`: the organization's store when this user owns it and its setup never
/// finished (no theme yet), with the name and address to finish it under.
async fn unfinished_store(client: &mut deadpool_postgres::Object, org: &str, user_id: &str) -> R<V> {
    let row = client
        .query_opt(
            r#"select m.role, resolve_store_for_organization($1)::text as store_id from member m where m.organization_id = $1 and m.user_id = $2 limit 1"#,
            &[&org, &user_id],
        )
        .await
        .map_err(dbe)?;
    let Some(row) = row else { return Ok(V::Null) };
    let role: String = row.get(0);
    let store_id: Option<String> = row.get(1);
    let Some(store_id) = store_id else { return Ok(V::Null) };
    if !is_owner_role(&role) {
        return Ok(V::Null);
    }
    let tx = client.transaction().await.map_err(dbe)?;
    tx.query("select set_config('app.store_id', $1, true)", &[&store_id]).await.map_err(dbe)?;
    let st = tx.query_opt(r#"select "name", "slug" from "store" where "store"."id" = $1::text::uuid"#, &[&store_id]).await.map_err(dbe)?;
    let themed = tx.query_opt(r#"select "id" from "theme" where "theme"."store_id" = $1::text::uuid limit 1"#, &[&store_id]).await.map_err(dbe)?;
    tx.commit().await.map_err(dbe)?;
    let Some(st) = st else { return Ok(V::Null) };
    if themed.is_some() {
        return Ok(V::Null);
    }
    let (name, slug): (String, String) = (st.get(0), st.get(1));
    if deterministic_store_id(user_id, &slug) != store_id {
        return Ok(V::Null);
    }
    Ok(V::obj().set("name", name).set("slug", slug).build())
}

/// `onboarding.start`: may this person create a store, the platform's store domain, and the
/// unfinished store to resume in the active organization.
async fn start(client: &mut deadpool_postgres::Object, s: &crate::auth::Session) -> R<V> {
    let owns = owns_a_store(client, &s.user_id).await?;
    let allowed = signup_allowed(client, &s.email, owns).await?;
    let resume = match (allowed, s.active_organization_id.as_deref()) {
        (true, Some(org)) if !org.is_empty() => unfinished_store(client, org, &s.user_id).await?,
        _ => V::Null,
    };
    Ok(V::obj()
        .set("allowed", allowed)
        .set("platformDomain", platform_domain())
        .set("name", s.name.clone())
        .set("email", s.email.clone())
        .set("resume", resume)
        .build())
}

// ---- slug availability ------------------------------------------------------------------------

/// JS `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `z.object({ slug: z.string().trim().toLowerCase().min(1).max(60) })`.
fn slug_input(input: &Value) -> R<String> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    let Some(Value::String(raw)) = input.get("slug") else { return Err(bad_input("slug")) };
    let t = js_trim(raw);
    if !t.is_ascii() {
        return Err(fb("non-ASCII slug (JS lower-casing)"));
    }
    if t.is_empty() || t.len() > 60 {
        return Err(bad_input("slug"));
    }
    Ok(t.to_ascii_lowercase())
}

/// `RESERVED_STORE_SLUGS` (slug-format.ts).
const RESERVED: &[&str] = &[
    "admin", "api", "www", "app", "mail", "shop", "store", "help", "support", "docs", "status", "cdn", "assets", "static", "dev", "staging", "platform", "blog", "about", "billing",
    "account", "accounts", "login", "signup", "onboarding", "waitlist", "localhost", "test", "null", "undefined", "worker", "shops", "errors", "dokploy", "panel", "maus", "umami",
    "analytics", "track", "metrics", "grafana", "smtp", "imap", "pop", "ns1", "ns2", "mx", "email", "webhooks", "hooks", "auth", "sso", "id", "cloud", "files", "media", "images", "img",
    "s3", "r2", "backup", "admin-new", "shop-new", "dashboard", "console", "portal", "my", "go", "link", "links", "l", "cdn2",
];

/// `slugFormatProblem` (the slug is ASCII here).
fn slug_format_problem(slug: &str) -> Option<&'static str> {
    if slug.len() < 3 {
        return Some("too_short");
    }
    if slug.len() > 40 {
        return Some("too_long");
    }
    // /^[a-z0-9]+(-[a-z0-9]+)*$/
    let ok = slug.split('-').all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()));
    if !ok {
        return Some("invalid_chars");
    }
    if RESERVED.contains(&slug) {
        return Some("reserved");
    }
    None
}

/// `checkSlugAvailability`: format, reserved words, then `store_slug_taken`.
async fn slug_availability(client: &tokio_postgres::Client, slug: &str) -> R<V> {
    let answer = |available: bool, problem: Option<&str>| {
        V::obj().set("available", available).set("problem", problem.map(V::from).unwrap_or(V::Null)).build()
    };
    if let Some(p) = slug_format_problem(slug) {
        return Ok(answer(false, Some(p)));
    }
    let taken: Option<bool> = client.query_one("select store_slug_taken($1) as taken", &[&slug]).await.map_err(dbe)?.get(0);
    Ok(if taken.unwrap_or(false) { answer(false, Some("taken")) } else { answer(true, None) })
}

// ---- waitlist ---------------------------------------------------------------------------------

/// `WaitlistEntrySchema` without the email's own value (TS replaces it by the session's, but the
/// typed one must still pass): (phone, sells).
fn waitlist_input(input: &Value) -> R<(String, String)> {
    if !input.is_object() {
        return Err(bad_input("not an object"));
    }
    let Some(Value::String(email)) = input.get("email") else { return Err(bad_input("email")) };
    waitlist_email(email).map_err(|_| bad_input("email"))?;
    let Some(Value::String(phone)) = input.get("phone") else { return Err(bad_input("phone")) };
    let phone = js_trim(phone);
    if !phone_ok(phone) {
        return Err(bad_input("phone"));
    }
    let Some(Value::String(sells)) = input.get("sells") else { return Err(bad_input("sells")) };
    let sells = js_trim(sells);
    let n = sells.encode_utf16().count();
    if !(2..=300).contains(&n) {
        return Err(bad_input("sells"));
    }
    Ok((phone.to_string(), sells.to_string()))
}

/// `z.string().trim().toLowerCase().pipe(z.email())`; Err(Some(..)) hands back (non-ASCII).
fn waitlist_email(raw: &str) -> Result<String, Out> {
    let t = js_trim(raw);
    if !t.is_ascii() {
        return Err(fb("non-ASCII email (JS lower-casing)"));
    }
    let lower = t.to_ascii_lowercase();
    if super::routes::plain_email(&lower) {
        Ok(lower)
    } else {
        Err(bad_input("email"))
    }
}

/// /^\+?[0-9 -]{8,16}$/
fn phone_ok(p: &str) -> bool {
    let rest = p.strip_prefix('+').unwrap_or(p);
    let ok = |s: &str| (8..=16).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit() || b == b' ' || b == b'-');
    // The `+` is optional, so a leading `+` may also not be taken (it is not in the class, so
    // only the stripped form can match).
    ok(rest)
}

/// `clientIp(context.headers)`: `cf-connecting-ip` when `TRUSTED_PROXY=cloudflare`, else
/// `unknown` (an oRPC call carries no peer address).
fn client_ip(headers: &HeaderMap) -> String {
    let cloudflare = std::env::var("TRUSTED_PROXY").is_ok_and(|v| v.trim().eq_ignore_ascii_case("cloudflare"));
    let cf = if cloudflare { super::limit::clean_address(headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok())) } else { None };
    cf.unwrap_or_else(|| "unknown".into())
}

/// `onboarding.joinWaitlist`: rate limited per person then per IP, then the signed-in email's
/// entry is added or refreshed.
async fn join_waitlist(st: &AppState, client: &tokio_postgres::Client, s: &crate::auth::Session, headers: &HeaderMap, input: &Value) -> R<V> {
    let (phone, sells) = waitlist_input(input)?;
    // `joinSignupWaitlist` parses the entry again with the session's email: a refusal there is a
    // ZodError (TS answers 500), so hand back before anything is counted.
    let email = waitlist_email(&s.email).map_err(|_| fb("session email the waitlist schema refuses (TS answers 500)"))?;
    let rd = st.redis.as_ref().ok_or_else(|| fb("no REDIS_URL (waitlist limit; TS uses its in-process limiter)"))?;
    let ip = client_ip(headers);
    for key in [s.user_id.as_str(), ip.as_str()] {
        let k = format!("ratelimit:signup-waitlist:{key}");
        if let Some(retry_ms) = super::limit::sliding(rd, &k, WAITLIST_MAX, WAITLIST_WINDOW_MS).await.map_err(|e| fb(store::internal("waitlist limit", e)))? {
            let secs = ((retry_ms + 999) / 1000).max(1);
            return Err(Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, format!("Too many tries. Try again in about {} minute(s).", (secs + 59) / 60))));
        }
    }
    client
        .execute(
            &format!(
                // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
                r#"insert into "signup_waitlist" ("id", "email", "phone", "sells", "user_id", "invited_at", "created_at", "updated_at") values ({}, $1, $2, $3, $4, default, default, default) on conflict ("email") do update set "phone" = $2, "sells" = $3, "user_id" = coalesce(excluded.user_id, "signup_waitlist"."user_id"), "updated_at" = $5"#,
                crate::procs::writes::NEW_ID_SQL
            ),
            &[&email, &phone, &sells, &s.user_id, &Utc::now()],
        )
        .await
        .map_err(dbe)?;
    Ok(V::obj().set("ok", true).build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_rules() {
        assert_eq!(slug_format_problem("ab"), Some("too_short"));
        assert_eq!(slug_format_problem(&"a".repeat(41)), Some("too_long"));
        assert_eq!(slug_format_problem("a--b"), Some("invalid_chars"));
        assert_eq!(slug_format_problem("-ab"), Some("invalid_chars"));
        assert_eq!(slug_format_problem("ab-"), Some("invalid_chars"));
        assert_eq!(slug_format_problem("a_b"), Some("invalid_chars"));
        assert_eq!(slug_format_problem("admin"), Some("reserved"));
        assert_eq!(slug_format_problem("cdn2"), Some("reserved"));
        assert_eq!(slug_format_problem("my-shop-2"), None);
    }

    #[test]
    fn slug_input_trims_and_lowers() {
        assert_eq!(slug_input(&serde_json::json!({ "slug": "  My-Shop " })).ok(), Some("my-shop".to_string()));
        assert!(slug_input(&serde_json::json!({ "slug": "   " })).is_err());
        assert!(slug_input(&serde_json::json!({ "slug": "a".repeat(61) })).is_err());
    }

    #[test]
    fn phone_shapes() {
        assert!(phone_ok("+91 98765-43210"));
        assert!(phone_ok("98765432"));
        assert!(!phone_ok("9876543"));
        assert!(!phone_ok("++98765432"));
        assert!(!phone_ok("98765a432"));
        assert!(!phone_ok("12345678901234567"));
    }

    #[test]
    fn store_id_like_create_store() {
        let id = deterministic_store_id("u1", "shop");
        assert_eq!(id.len(), 36);
        assert_eq!(id.matches('-').count(), 4);
    }

    #[test]
    fn create_helpers() {
        assert_eq!(starter_slug("Bed and bath"), "bed-and-bath");
        assert_eq!(starter_slug("New arrivals"), "new-arrivals");
        assert_eq!(starter_collections("other").len(), 2);
        assert_eq!(apps_with(None, &["automations"]), serde_json::json!({ "installed": ["automations"] }));
        assert_eq!(
            apps_with(Some(&serde_json::json!({ "installed": ["automations"], "settings": { "a": 1 }, "x": 2 })), &["automations", "shopify-import"]),
            serde_json::json!({ "installed": ["automations", "shopify-import"], "settings": { "a": 1 } })
        );
        assert_eq!(apps_with(Some(&serde_json::json!({ "installed": [""] })), &["automations"]), serde_json::json!({ "installed": ["automations"] }));
        let p = profile_input(&serde_json::json!({ "profile": { "sells": "food", "sellsOn": "shopify", "country": " in ", "state": " Delhi " } })).ok().flatten();
        assert!(p.as_ref().is_some_and(|p| p.country == "IN" && p.state == "Delhi" && p.sells_on == "shopify"));
        assert!(profile_input(&serde_json::json!({ "profile": null })).is_err());
        assert!(profile_input(&serde_json::json!({ "profile": { "sells": "cars", "sellsOn": "none" } })).is_err());
        assert!(!truthy(&serde_json::json!(null)) && truthy(&serde_json::json!({})));
    }

    #[test]
    fn owner_roles() {
        assert!(is_owner_role("owner"));
        assert!(is_owner_role("admin, owner"));
        assert!(!is_owner_role("member"));
    }
}

/// `konst!` resolves `consts/` next to the calling file, so the procs constants are read here.
fn procs_konst_theme_create() -> &'static serde_json::Value {
    static C: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();
    C.get_or_init(|| serde_json::from_str(include_str!("../procs/consts/theme_create.json")).expect("constant"))
}
fn procs_konst_default_theme() -> &'static serde_json::Value {
    static C: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();
    C.get_or_init(|| serde_json::from_str(include_str!("../procs/consts/default_theme.json")).expect("constant"))
}
