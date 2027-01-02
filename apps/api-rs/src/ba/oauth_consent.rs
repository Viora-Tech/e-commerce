//! The MCP sign-in consent page (packages/api/src/routers/oauth-consent.ts, with
//! packages/api/src/mcp/oauth.ts `checkAuthorize`, `consentStore`, `decideAuthorize` and
//! @commerce/core api-access `issueAuthCode`): `oauthConsent.request` checks the registered app,
//! its return address and the store and says what the page draws; `oauthConsent.decide` (Allow /
//! Deny) checks everything again and answers with where to send the browser, with a one-time
//! code for Allow (stored as its SHA-256 only, 5 minutes).
//!
//! The return address is built like JS `new URL(uri)` + `url.searchParams.set(k, v)` +
//! `url.toString()`: the existing query is read as form data and written back form-encoded
//! (`+` for a space, only `*-._` and letters/digits left as they are), each name set once in
//! place or added at the end ([`redirect_with`]).
//!
//! Hands back to TS before anything is written: input Zod would refuse, an access token, a return
//! address or `ADMIN_URL` the `url` crate cannot parse (TS decides what JS makes of it), and a
//! non-ASCII store slug (JS lower-casing).
use axum::http::HeaderMap;
use base64::Engine;
use chrono::Duration;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::store;
use crate::procs::R;
use crate::rpc::{Out, V};
use crate::AppState;

const PATHS: &[&str] = &["oauthConsent.request", "oauthConsent.decide"];

/// `authorizeInput`'s keys, in order.
const KEYS: [&str; 8] = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "resource", "scope"];
const API_AREAS: &[&str] = &["products", "orders", "customers", "inventory", "discounts", "content", "analytics", "marketing", "online_store", "settings"];
/// `DEFAULT_CLIENT_SCOPES`: read everything, change products, discounts, content.
const DEFAULT_SCOPES: [(&str, &str); 7] =
    [("products", "write"), ("orders", "read"), ("customers", "read"), ("inventory", "read"), ("discounts", "write"), ("content", "write"), ("analytics", "read")];
/// `CODE_PREFIX` / `OAUTH_CODE_TTL_MS`.
const CODE_PREFIX: &str = "kmz_";
const CODE_TTL_MS: i64 = 5 * 60_000;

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
    let r = match path {
        "oauthConsent.request" => request(st, headers, &input).await,
        "oauthConsent.decide" => decide(st, headers, &input).await,
        _ => Err(fb("not ported")),
    };
    match r {
        Ok(v) => Out::Ok(v),
        Err(o) => o,
    }
}

type Params = [Option<String>; 8];

fn param<'a>(p: &'a Params, k: &str) -> Option<&'a str> {
    KEYS.iter().position(|x| *x == k).and_then(|i| p[i].as_deref())
}

/// A string's length as zod 4.6 checks `.min`/`.max`: Unicode code points (`util.codePointLength`),
/// not UTF-16 units, so an emoji counts 1 as it does in TS.
fn zod_len(s: &str) -> usize {
    s.chars().count()
}

/// `authorizeInput`: each key `z.string().max(2000).optional()` (other keys dropped).
fn params_of(v: Option<&Value>) -> R<Params> {
    let Some(Value::Object(o)) = v else { return Err(bad_input("params not an object")) };
    let mut out: Params = Default::default();
    for (i, k) in KEYS.iter().enumerate() {
        out[i] = match o.get(*k) {
            None => None,
            Some(Value::String(s)) if zod_len(s) <= 2000 => Some(s.clone()),
            Some(_) => return Err(bad_input(k)),
        };
    }
    Ok(out)
}

/// `loadEnv(process.env).ADMIN_URL.replace(/\/$/, '')` (default `http://localhost:3200`, but
/// never on a production server: a wrong `iss` would undo the client's mix-up check).
fn admin_origin() -> R<String> {
    let production = std::env::var("NODE_ENV").map(|v| v == "production").unwrap_or(false);
    let raw = match std::env::var("ADMIN_URL") {
        Ok(v) => v,
        Err(_) if production => return Err(fb("no ADMIN_URL in api-rs (production)")),
        Err(_) => "http://localhost:3200".into(),
    };
    if url::Url::parse(&raw).is_err() {
        return Err(fb("ADMIN_URL the url crate cannot parse (TS decides)"));
    }
    Ok(raw.strip_suffix('/').unwrap_or(&raw).to_string())
}

/// JS `\s` (WhiteSpace + LineTerminator).
fn js_ws(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

/// `redirectWith(uri, params)`: `new URL(uri)`, `searchParams.set` for each non-null value,
/// `toString()`. None when the address does not parse (JS throws there).
pub(crate) fn redirect_with(uri: &str, params: &[(&str, Option<&str>)]) -> Option<String> {
    let mut url = url::Url::parse(uri).ok()?;
    let mut list: Vec<(String, String)> = url.query().map(|q| url::form_urlencoded::parse(q.as_bytes()).into_owned().collect()).unwrap_or_default();
    let mut changed = false;
    for (k, v) in params {
        let Some(v) = v else { continue };
        changed = true;
        // URLSearchParams.set: the first pair of that name takes the value, later ones go.
        match list.iter().position(|(n, _)| n == k) {
            Some(i) => {
                list[i].1 = v.to_string();
                let mut j = 0usize;
                list.retain(|(n, _)| {
                    let keep = n != k || j == i;
                    j += 1;
                    keep
                });
            }
            None => list.push((k.to_string(), v.to_string())),
        }
    }
    if changed {
        let q = url::form_urlencoded::Serializer::new(String::new()).extend_pairs(list.iter()).finish();
        url.set_query(if q.is_empty() { None } else { Some(&q) });
    }
    Some(url.to_string())
}

/// `slugOfResource`: the store slug in `<origin>/api/mcp/<slug>`, lower-cased.
fn slug_of_resource(resource: Option<&str>, origin: &str) -> Option<String> {
    let r = resource.filter(|s| !s.is_empty())?;
    let url = url::Url::parse(r).ok()?;
    let o = url::Url::parse(origin).ok()?;
    let base = o.path();
    let prefix = format!("{}/api/mcp/", base.strip_suffix('/').unwrap_or(base));
    if url.origin().ascii_serialization() != o.origin().ascii_serialization() || !url.path().starts_with(&prefix) {
        return None;
    }
    let slug = url.path()[prefix.len()..].split('/').next().unwrap_or("");
    // A serialised path is ASCII (anything else is percent-encoded), so ASCII lower-casing is JS's.
    (!slug.is_empty()).then(|| slug.to_ascii_lowercase())
}

/// `requestedScopes`: `area:read|write` words; write wins; unknown areas skipped.
fn requested_scopes(scope: Option<&str>) -> Map<String, Value> {
    let mut out = Map::new();
    for part in scope.unwrap_or("").split(js_ws) {
        let mut it = part.split(':');
        let area = it.next().unwrap_or("");
        let access = it.next();
        if !API_AREAS.contains(&area) {
            continue;
        }
        if access == Some("write") {
            out.insert(area.to_string(), json!("write"));
        } else if access == Some("read") && out.get(area).and_then(Value::as_str) != Some("write") {
            out.insert(area.to_string(), json!("read"));
        }
    }
    out
}

/// `ApiScopesSchema`: a non-empty object of known areas → read / write.
fn api_scopes(v: Option<&Value>) -> Option<Map<String, Value>> {
    let Some(Value::Object(o)) = v else { return None };
    if o.is_empty() || o.iter().any(|(k, x)| !API_AREAS.contains(&k.as_str()) || !matches!(x.as_str(), Some("read" | "write"))) {
        return None;
    }
    Some(o.clone())
}

struct AuthReq {
    client_id: String,
    client_name: String,
    redirect_uri: String,
    code_challenge: String,
    state: Option<String>,
    slug: Option<String>,
    requested: Map<String, Value>,
}

enum Check {
    Ok(AuthReq),
    /// Never redirect: the app or its return address is not trusted.
    Invalid,
    /// Back to the app with an OAuth error.
    Redirect(String),
}

/// `checkAuthorize`.
async fn check(db: &deadpool_postgres::Object, origin: &str, p: &Params) -> R<Check> {
    let client = match param(p, "client_id").filter(|s| !s.is_empty()) {
        Some(id) => db
            .query_opt(r#"select "client_id", "name", "redirect_uris" from "oauth_client" where "oauth_client"."client_id" = $1"#, &[&id])
            .await
            .map_err(dbe)?,
        None => None,
    };
    let Some(c) = client else { return Ok(Check::Invalid) };
    let uris: Vec<String> = c.get(2);
    // `params.redirect_uri ?? client.redirectUris[0]`
    let redirect = param(p, "redirect_uri").map(str::to_string).or_else(|| uris.first().cloned());
    let Some(redirect) = redirect.filter(|r| !r.is_empty() && uris.contains(r)) else { return Ok(Check::Invalid) };
    let state = param(p, "state").map(str::to_string);
    let back = |error: &str, description: &str| -> R<Check> {
        redirect_with(&redirect, &[("error", Some(error)), ("error_description", Some(description)), ("state", state.as_deref())])
            .map(Check::Redirect)
            .ok_or_else(|| fb("return address the url crate cannot parse (TS decides)"))
    };
    if param(p, "response_type") != Some("code") {
        return back("unsupported_response_type", "Use response_type=code");
    }
    let challenge = param(p, "code_challenge").filter(|s| !s.is_empty());
    if challenge.is_none() || param(p, "code_challenge_method") != Some("S256") {
        return back("invalid_request", "PKCE with S256 is required");
    }
    let resource = param(p, "resource");
    let slug = slug_of_resource(resource, origin);
    if resource.is_some_and(|r| !r.is_empty()) && slug.is_none() {
        return back("invalid_target", "Unknown resource");
    }
    Ok(Check::Ok(AuthReq {
        client_id: c.get(0),
        client_name: c.get(1),
        redirect_uri: redirect,
        code_challenge: challenge.unwrap_or("").to_string(),
        state,
        slug,
        requested: requested_scopes(param(p, "scope")),
    }))
}

/// `consentStore`: the store a slug names (else the member's current store), if they belong to it.
async fn consent_store(client: &mut deadpool_postgres::Object, slug: Option<&str>, org: Option<&str>, user_id: &str) -> R<Option<(String, String, String)>> {
    let sid: Option<String> = if let Some(s) = slug.filter(|s| !s.is_empty()) {
        if !s.is_ascii() {
            return Err(fb("non-ASCII store slug (JS lower-casing)"));
        }
        client.query_one("select store_id_for_slug($1)::text", &[&s.to_ascii_lowercase()]).await.map_err(dbe)?.get(0)
    } else if let Some(o) = org.filter(|o| !o.is_empty()) {
        client.query_one("select resolve_store_for_organization($1)::text", &[&o]).await.map_err(dbe)?.get(0)
    } else {
        None
    };
    let Some(sid) = sid else { return Ok(None) };
    let tx = client.transaction().await.map_err(dbe)?;
    tx.query("select set_config('app.store_id', $1, true)", &[&sid]).await.map_err(dbe)?;
    // memberAccess: a staff row with its role.
    let member = tx
        .query_opt(
            r#"select 1 from "store_member" inner join "role" on "role"."id" = "store_member"."role_id" where ("store_member"."store_id" = $1::text::uuid and "store_member"."user_id" = $2) limit 1"#,
            &[&sid, &user_id],
        )
        .await
        .map_err(dbe)?;
    let out = match member {
        None => None,
        Some(_) => tx
            .query_opt(r#"select "name", "slug" from "store" where "store"."id" = $1::text::uuid"#, &[&sid])
            .await
            .map_err(dbe)?
            .map(|r| (sid.clone(), r.get::<_, String>(0), r.get::<_, String>(1))),
    };
    tx.commit().await.map_err(dbe)?;
    Ok(out)
}

fn store_v(s: (String, String, String)) -> V {
    V::obj().set("id", s.0).set("name", s.1).set("slug", s.2).build()
}

/// `oauthConsent.request`.
async fn request(st: &AppState, headers: &HeaderMap, input: &Value) -> R<V> {
    // protectedProcedure: the session is checked before oRPC validates the input.
    let (mut client, s) = super::account_more::session_of(st, headers).await?;
    let p = params_of(Some(input))?;
    let origin = admin_origin()?;
    let r = match check(&client, &origin, &p).await? {
        Check::Invalid => return Ok(V::obj().set("state", "invalid").build()),
        Check::Redirect(to) => return Ok(V::obj().set("state", "redirect").set("to", to).build()),
        Check::Ok(r) => r,
    };
    let Some(found) = consent_store(&mut client, r.slug.as_deref(), s.active_organization_id.as_deref(), &s.user_id).await? else {
        return Ok(V::obj().set("state", "no-store").build());
    };
    let scopes = if r.requested.is_empty() {
        let mut m = Map::new();
        for (k, v) in DEFAULT_SCOPES {
            m.insert(k.into(), json!(v));
        }
        m
    } else {
        r.requested
    };
    Ok(V::obj()
        .set("state", "ask")
        .set("client", r.client_name)
        .set("store", store_v(found))
        .set("email", s.email.clone())
        .set("member", s.name.clone())
        .set("initialScopes", V::J(Value::Object(scopes)))
        .build())
}

fn not_ok() -> V {
    V::obj().set("ok", false).build()
}

/// `oauthConsent.decide`: Allow or Deny, everything checked again.
async fn decide(st: &AppState, headers: &HeaderMap, input: &Value) -> R<V> {
    // protectedProcedure: the session is checked before oRPC validates the input.
    let (mut client, s) = super::account_more::session_of(st, headers).await?;
    let Value::Object(o) = input else { return Err(bad_input("not an object")) };
    let p = params_of(o.get("params"))?;
    let slug = match o.get("slug") {
        Some(Value::String(s)) if zod_len(s) <= 100 => s.clone(),
        _ => return Err(bad_input("slug")),
    };
    let Some(Value::Bool(allow)) = o.get("allow") else { return Err(bad_input("allow")) };
    let allow = *allow;
    // zod's `scopes: z.unknown()` still refuses a missing key ("expected nonoptional"): TS answers.
    if !o.contains_key("scopes") {
        return Err(bad_input("scopes missing"));
    }
    let scopes = api_scopes(o.get("scopes"));
    if allow && scopes.is_none() {
        return Ok(not_ok());
    }
    let origin = admin_origin()?;
    // decideAuthorize; anything it throws is `{ ok: false }`.
    let r = match check(&client, &origin, &p).await? {
        Check::Redirect(to) => return Ok(V::obj().set("ok", true).set("redirect", to).build()),
        Check::Invalid => return Ok(not_ok()),
        Check::Ok(r) => r,
    };
    // Every answer from here builds on the app's return address: one TS's URL may read differently
    // goes to TS before the code row is written.
    if url::Url::parse(&r.redirect_uri).is_err() {
        return Err(fb("return address the url crate cannot parse (TS decides)"));
    }
    let ok = |to: Option<String>| -> R<V> {
        let to = to.ok_or_else(|| fb("return address the url crate cannot parse (TS decides)"))?;
        Ok(V::obj().set("ok", true).set("redirect", to).build())
    };
    if !allow {
        return ok(redirect_with(&r.redirect_uri, &[("error", Some("access_denied")), ("state", r.state.as_deref())]));
    }
    let target_slug = r.slug.clone().unwrap_or(slug);
    let Some((sid, _, _)) = consent_store(&mut client, Some(target_slug.as_str()), None, &s.user_id).await? else {
        return Ok(not_ok());
    };
    // issueAuthCode: `AuthorizeSchema.parse` (a ZodError is `{ ok: false }` too).
    let len = zod_len;
    let scopes = scopes.unwrap_or_default();
    if !(1..=200).contains(&len(&r.client_id)) || !(1..=2000).contains(&len(&r.redirect_uri)) || !(43..=128).contains(&len(&r.code_challenge)) {
        return Ok(not_ok());
    }
    let code = format!("{CODE_PREFIX}{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(store::random_bytes(24)));
    let hash: String = Sha256::digest(code.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    let now = store::now_ms();
    let tx = client.transaction().await.map_err(dbe)?;
    tx.query("select set_config('app.store_id', $1, true)", &[&sid]).await.map_err(dbe)?;
    let sql = format!(
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        r#"insert into "api_auth_code" ("id", "store_id", "client_id", "user_id", "scopes", "code_hash", "redirect_uri", "code_challenge", "expires_at", "created_at") values ({}, $1::text::uuid, $2, $3, $4, $5, $6, $7, $8, $9)"#,
        crate::procs::writes::NEW_ID_SQL
    );
    tx.execute(
        &sql,
        &[&sid, &r.client_id, &s.user_id, &Value::Object(scopes), &hash, &r.redirect_uri, &r.code_challenge, &(now + Duration::milliseconds(CODE_TTL_MS)), &now],
    )
    .await
    .map_err(dbe)?;
    tx.commit().await.map_err(dbe)?;
    ok(redirect_with(&r.redirect_uri, &[("code", Some(&code)), ("state", r.state.as_deref()), ("iss", Some(&origin))]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(uri: &str, params: &[(&str, Option<&str>)]) -> String {
        redirect_with(uri, params).expect("parses")
    }

    #[test]
    fn lengths_in_code_points_like_zod() {
        assert_eq!(zod_len("😀"), 1);
        let mut o = serde_json::Map::new();
        o.insert("client_id".into(), Value::String("😀".repeat(2000)));
        assert!(params_of(Some(&Value::Object(o.clone()))).is_ok());
        o.insert("client_id".into(), Value::String("😀".repeat(2001)));
        assert!(params_of(Some(&Value::Object(o))).is_err());
    }

    #[test]
    fn search_params_set_like_js() {
        // Appended in order; null values skipped.
        assert_eq!(set("http://localhost:3000/cb", &[("error", Some("access_denied")), ("state", None)]), "http://localhost:3000/cb?error=access_denied");
        // Form encoding: space is '+', only *-._ and alphanumerics left bare.
        assert_eq!(
            set("https://app.example/cb", &[("error_description", Some("Use response_type=code")), ("state", Some("a b&c=d/é~!*-._'()"))]),
            "https://app.example/cb?error_description=Use+response_type%3Dcode&state=a+b%26c%3Dd%2F%C3%A9%7E%21*-._%27%28%29"
        );
        // An existing query is read as form data and written back form-encoded; the first pair of a
        // name takes the value in place and later ones go; empty pieces vanish; the fragment stays.
        assert_eq!(
            set("https://app.example/cb?x=1&state=old&y=a%20b&&z&state=again#frag", &[("code", Some("kmz_x")), ("state", Some("s")), ("iss", Some("http://localhost:3200"))]),
            "https://app.example/cb?x=1&state=s&y=a+b&z=&code=kmz_x&iss=http%3A%2F%2Flocalhost%3A3200#frag"
        );
        // '+' in the old query is a space and comes back as '+'; %2B stays a plus sign.
        assert_eq!(set("http://h/cb?q=a+b%2Bc", &[("e", Some("1"))]), "http://h/cb?q=a+b%2Bc&e=1");
        // Custom schemes (desktop apps) and a host-less path.
        assert_eq!(set("cursor://anysphere.cursor-retrieval/oauth/callback", &[("code", Some("k"))]), "cursor://anysphere.cursor-retrieval/oauth/callback?code=k");
        assert_eq!(set("myapp:/cb?a=1", &[("a", Some("2"))]), "myapp:/cb?a=2");
        // Host lower-cased, default port dropped, empty path becomes '/'.
        assert_eq!(set("HTTP://Example.COM:80?x", &[("e", Some("1"))]), "http://example.com/?x=&e=1");
        assert!(redirect_with("not a url", &[("e", Some("1"))]).is_none());
    }

    #[test]
    fn resource_slugs() {
        let o = "http://localhost:3200";
        assert_eq!(slug_of_resource(Some("http://localhost:3200/api/mcp/WaiMers"), o).as_deref(), Some("waimers"));
        assert_eq!(slug_of_resource(Some("http://localhost:3200/api/mcp/waimers/extra?x=1"), o).as_deref(), Some("waimers"));
        assert_eq!(slug_of_resource(Some("http://localhost:3200/api/mcp/"), o), None);
        assert_eq!(slug_of_resource(Some("http://localhost:3201/api/mcp/waimers"), o), None);
        assert_eq!(slug_of_resource(Some("http://LOCALHOST:3200/api/mcp/w"), o).as_deref(), Some("w"));
        assert_eq!(slug_of_resource(Some("nope"), o), None);
        assert_eq!(slug_of_resource(Some(""), o), None);
        assert_eq!(slug_of_resource(Some("https://admin.example/base/api/mcp/s"), "https://admin.example/base/").as_deref(), Some("s"));
    }

    #[test]
    fn scopes() {
        let m = requested_scopes(Some("orders:read products:write\u{a0}orders:write bogus:read content:readx customers:read customers:read:x"));
        assert_eq!(Value::Object(m).to_string(), r#"{"orders":"write","products":"write","customers":"read"}"#);
        assert!(requested_scopes(None).is_empty());
        assert!(api_scopes(Some(&json!({ "products": "write" }))).is_some());
        assert!(api_scopes(Some(&json!({}))).is_none());
        assert!(api_scopes(Some(&json!({ "products": "admin" }))).is_none());
        assert!(api_scopes(Some(&json!({ "nope": "read" }))).is_none());
        assert!(api_scopes(Some(&json!(["products"]))).is_none());
        assert!(api_scopes(None).is_none());
    }
}
