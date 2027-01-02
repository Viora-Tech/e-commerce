//! Shopify importer (unswept): `shopifyImport.*` (api routers/shopify-import.ts, plugin
//! packages/plugin-shopify-import `connection.ts`, `service.ts`, `app-install.ts`,
//! `shopify-client.ts`).
//!
//! Answered here: the saved connection and its "Test connection" (a legacy Admin API token only),
//! Connect with a token, Disconnect, whether the platform's app is set up and its install link,
//! and the run bookkeeping (Preview import, Import now, Stop a running import, Retry the missed
//! ones, Import remaining) with the run's job queued on `{apps}-jobs` after the commit.
//!
//! Shopify is reached at `https://{shop}`, or at `API_RS_SHOPIFY_FAKE/{shop}` when that env is set
//! (the parity sweep's local fake, tools/shopify_fake.ts; TS goes there through a fetch shim).
//!
//! Handed back to TS (before any write or outside call): Connect with a client ID and secret (the
//! saved token's expiry is the exchange's own clock), Test connection for a client-credentials or
//! app connection (a refresh writes the new token), Stop on a waiting run (its BullMQ job is taken
//! off the queue), a stale run (`failStaleRuns` writes), and every call whose work is the import
//! engine or Shopify's OAuth: completeAppInstall, claimAppInstall (in procs/shopify_app_install.rs
//! when RS_ADMIN_SHOPIFY_INSTALL=1), createCsvRun, preflight,
//! status, importTraffic, settingsPreview, importSettings.
use super::bull_writer::{self, OwnedJob, P};
use super::input::js_trim;
use super::kit_writes_a::{back, now, parse_in, s_at, uuid_at};
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, outside, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use base64::Engine;
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use std::time::Duration;
use uuid::Uuid;

type At = DateTime<Utc>;

const APP_ID: &str = "shopify-import";
const NOT_INSTALLED: &str = "Install the Shopify importer first";
pub(super) const ERR_DOMAIN: &str = "Enter your store address, like your-store.myshopify.com";
const ERR_TOKEN: &str = "That does not look like an Admin API access token (it starts with shpat_)";
const NO_CONNECTION: &str = "Connect your Shopify store first";
/// `ShopifyClient`'s `SHOPIFY_API_VERSION`.
const API_VERSION: &str = "2026-10";
pub(super) const SHOP_QUERY: &str = "{ shop { name myshopifyDomain } }";
/// shopify-api.ts `SCOPES_QUERY`.
const SCOPES_QUERY: &str = "{ shop { name } currentAppInstallation { accessScopes { handle } } }";
/// app-install.ts `STATE_TTL_MS`.
const STATE_TTL_MS: i64 = 30 * 60_000;
/// client.ts `SNAPSHOT_FORMAT` / `SNAPSHOT_FRESH_MS`.
const SNAPSHOT_FORMAT: f64 = 3.0;
const SNAPSHOT_FRESH_MS: i64 = 24 * 60 * 60 * 1000;

/// client.ts `IMPORT_RESOURCES`, in order.
const IMPORT_RESOURCES: [&str; 14] = [
    "products", "collections", "customers", "orders", "pages", "articles", "menus", "redirects", "files", "metaobjects", "metafields", "discounts",
    "gift_cards", "store_credit",
];

/// client.ts `ALL_SCOPE_HANDLES`, in order.
pub(super) const ALL_SCOPE_HANDLES: [&str; 20] = [
    "read_products",
    "read_inventory",
    "read_customers",
    "read_orders",
    "read_all_orders",
    "read_content",
    "read_online_store_navigation",
    "read_files",
    "read_metaobject_definitions",
    "read_metaobjects",
    "read_discounts",
    "read_gift_cards",
    "read_shipping",
    "read_legal_policies",
    "read_purchase_options",
    "read_markets",
    "read_inventory_purchase_orders",
    "read_inventory_transfers",
    "read_reports",
    "read_store_credit_accounts",
];

pub(super) fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// An exception TS does not map (a network failure, a body that is not JSON): oRPC's 500.
pub(super) fn internal() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

pub(super) async fn installed(ctx: &Ctx<'_>) -> R<()> {
    super::kit::require_app(ctx, APP_ID, NOT_INSTALLED).await
}

/// `settingsSecret()`.
pub(super) fn secret(ctx: &Ctx<'_>) -> R<String> {
    ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))
}

/// `shopifyAppFromEnv(process.env)`: (clientId, clientSecret), both trimmed and set.
pub(super) fn app_from_env() -> Option<(String, String)> {
    let v = |k: &str| std::env::var(k).ok().map(|s| js_trim(&s).to_string()).filter(|s| !s.is_empty());
    Some((v("SHOPIFY_APP_CLIENT_ID")?, v("SHOPIFY_APP_CLIENT_SECRET")?))
}

/// `loadEnv(process.env).ADMIN_URL`.
pub(super) fn admin_url() -> R<String> {
    match std::env::var("ADMIN_URL") {
        Err(_) => Ok("http://localhost:3200".into()),
        Ok(v) if url::Url::parse(&v).is_ok() && v.is_ascii() => Ok(v),
        Ok(_) => Err(back("ADMIN_URL (TS validates)")),
    }
}

fn re(src: &str) -> regex::Regex {
    regex::Regex::new(src).expect("static regex")
}

/// `normaliseShopDomain`: `waimers`, `waimers.myshopify.com` or a pasted admin URL →
/// `waimers.myshopify.com`. Non-ASCII hands back (JS lower casing).
pub(super) fn normalise_shop(input: &str) -> R<Option<String>> {
    if !input.is_ascii() {
        return Err(back("a non-ASCII shop address (JS lower casing)"));
    }
    let lower_all = input.to_ascii_lowercase();
    let trimmed = js_trim(&lower_all);
    let rest = trimmed.strip_prefix("https://").or_else(|| trimmed.strip_prefix("http://")).unwrap_or(trimmed);
    let mut value = rest.split(['/', '?', '#']).next().unwrap_or("").to_string();
    if value == "admin.shopify.com" {
        if let Some(c) = re(r"/store/([a-z0-9-]+)").captures(&lower_all) {
            value = c[1].to_string();
        }
    }
    if !value.contains('.') {
        value.push_str(".myshopify.com");
    }
    Ok(re(r"^[a-z0-9][a-z0-9-]*\.myshopify\.com$").is_match(&value).then_some(value))
}

/// `maskToken`: `shpat_••••1234`. None when the token is not ASCII (JS slices UTF-16 units).
pub(super) fn mask_token(token: &str) -> Option<String> {
    if !token.is_ascii() {
        return None;
    }
    let prefix = re(r"^shp[a-z]+_").find(token).map(|m| m.as_str()).unwrap_or("");
    Some(format!("{prefix}••••{}", &token[token.len().saturating_sub(4)..]))
}

/// The Shopify address of `path` on `shop`: the real host, or the parity fake.
pub(super) fn shop_url(shop: &str, path: &str) -> String {
    match std::env::var("API_RS_SHOPIFY_FAKE").ok().filter(|s| !s.is_empty()) {
        Some(fake) => format!("{}/{shop}{path}", fake.trim_end_matches('/')),
        None => format!("https://{shop}{path}"),
    }
}

/// JS `Number(header)` for a Retry-After value (0 when it is not a plain finite number).
fn js_number(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        return 0.0;
    }
    t.parse::<f64>().ok().filter(|x| x.is_finite()).unwrap_or(0.0)
}

/// JS truthiness of a JSON value.
pub(super) fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `String(x)` of one GraphQL error message as `Array.join` writes it.
fn join_part(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Array(_)) | Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// `ShopifyClient.query(query, {}, cost)` with `maxAttempts`, for a static token (no refresh):
/// Shopify's refusals are `ShopifyError`s, which the router answers 400 with their message.
pub(super) async fn gql(shop: &str, token: &str, query: &str, cost: f64, max_attempts: u32) -> R<Value> {
    let url = shop_url(shop, &format!("/admin/api/{API_VERSION}/graphql.json"));
    let body = json!({ "query": query, "variables": {} }).to_string();
    let headers = [("content-type", "application/json".to_string()), ("x-shopify-access-token", token.to_string())];
    let opts = outside::Opts { headers: &headers, timeout: Duration::from_secs(120), max_redirects: 0, allow_http: true };
    let mut attempt: u32 = 1;
    loop {
        let f = outside::plain_send("POST", &url, Some(&body), &opts).await.map_err(|_| internal())?;
        match f.status {
            401 => return Err(bad("Shopify rejected the access token. Check it and try again.")),
            403 => return Err(bad("The token is missing an access scope this import needs.")),
            404 => return Err(bad("No Shopify store answers at that domain.")),
            _ => {}
        }
        if f.status == 429 || f.status >= 500 {
            if attempt >= max_attempts {
                return Err(bad(format!("Shopify kept answering {}; try again later.", f.status)));
            }
            let ra = f.res.headers().get("retry-after").and_then(|h| h.to_str().ok()).map(js_number).unwrap_or(0.0);
            let ms = if ra > 0.0 { ra * 1000.0 } else { 1000.0 * 2f64.powi(attempt as i32 - 1) };
            tokio::time::sleep(Duration::from_millis(ms.ceil() as u64)).await;
            attempt += 1;
            continue;
        }
        let bytes = f.res.bytes().await.map_err(|_| internal())?;
        let body = outside::json_of(&bytes).ok_or_else(internal)?;
        if body.is_null() {
            return Err(internal());
        }
        let errors: Option<&Vec<Value>> = match body.get("errors") {
            None | Some(Value::Null) => None,
            Some(Value::Array(a)) => Some(a),
            Some(_) => return Err(internal()),
        };
        if errors.is_some_and(|a| a.iter().any(Value::is_null)) {
            return Err(internal());
        }
        let throttled = errors.is_some_and(|a| a.iter().any(|e| e.get("extensions").and_then(|x| x.get("code")).and_then(Value::as_str) == Some("THROTTLED")));
        if throttled {
            if attempt >= max_attempts {
                return Err(bad("Shopify rate limit"));
            }
            let b = body.get("extensions").and_then(|x| x.get("cost")).and_then(|x| x.get("throttleStatus")).filter(|b| b.is_object());
            let rate = b.and_then(|b| b.get("restoreRate")).and_then(Value::as_f64).unwrap_or(0.0);
            let wait = match b {
                Some(b) if rate > 0.0 => {
                    let avail = b.get("currentlyAvailable").and_then(Value::as_f64).unwrap_or(f64::NAN);
                    (cost - avail) / rate * 1000.0
                }
                _ => 2000.0,
            };
            // Math.max(500, NaN) is NaN, which setTimeout runs at once.
            let ms = if wait.is_nan() { 1.0 } else { wait.ceil().max(500.0) };
            tokio::time::sleep(Duration::from_millis(ms as u64)).await;
            attempt += 1;
            continue;
        }
        if let Some(a) = errors.filter(|a| !a.is_empty()) {
            let msg: Vec<String> = a.iter().map(|e| join_part(e.get("message"))).collect();
            return Err(bad(msg.join("; ")));
        }
        if !truthy(body.get("data")) {
            return Err(bad("Shopify returned no data"));
        }
        return Ok(body["data"].clone());
    }
}

/// `data.shop.name` as saved: a string or null (anything else is a TS type error).
pub(super) fn shop_name_of(data: &Value) -> R<Option<String>> {
    let shop = data.get("shop").filter(|s| !s.is_null()).ok_or_else(internal)?;
    match shop.get("name") {
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(Value::Null) => Ok(None),
        _ => Err(internal()),
    }
}

/// What `decodeCredential` gives for one saved blob.
enum Cred {
    /// A static token (`legacy`, or a raw token saved before JSON credentials): the token, if a string.
    Legacy(Option<Value>),
    ClientCredentials(Option<Value>),
    App(Option<Value>),
}

/// `decodeCredential(blob, secret)`; Ok(None) when `decryptSecret` throws.
fn decode_credential(ctx: &Ctx<'_>, blob: &str) -> R<Option<Cred>> {
    let plain = match crate::crypto::decrypt_secret(blob, ctx.keys) {
        Err(_) => return Err(back("a stored secret only TS can read")),
        Ok(None) => return Ok(None),
        Ok(Some(p)) => p,
    };
    if let Ok(Value::Object(o)) = serde_json::from_str::<Value>(&plain) {
        match o.get("mode").and_then(Value::as_str) {
            Some("legacy") => return Ok(Some(Cred::Legacy(o.get("token").cloned()))),
            Some("client_credentials") => return Ok(Some(Cred::ClientCredentials(o.get("clientId").cloned()))),
            Some("app") => return Ok(Some(Cred::App(o.get("accessToken").cloned()))),
            _ => {}
        }
    }
    Ok(Some(Cred::Legacy(Some(Value::String(plain)))))
}

/// `hintFor(cred)` inside `getConnection`'s try: a missing field throws there (hint `••••`).
fn hint_for(field: &Option<Value>, client_id: bool) -> R<String> {
    match field {
        None | Some(Value::Null) => Ok("••••".into()),
        Some(Value::String(s)) if client_id => {
            if !s.is_ascii() {
                return Err(back("a non-ASCII client ID (JS slices UTF-16)"));
            }
            Ok(format!("••••{}", &s[s.len().saturating_sub(4)..]))
        }
        Some(Value::String(s)) => mask_token(s).ok_or_else(|| back("a non-ASCII token (JS slices UTF-16)")),
        Some(_) => Err(back("a credential field that is not a string")),
    }
}

/// The store's connection row: (id, shopDomain, accessToken, shopName, verifiedAt).
async fn connection_row(ctx: &Ctx<'_>) -> R<Option<(Uuid, String, String, Option<String>, Option<At>)>> {
    let row = query_opt_c(
        ctx,
        r#"select "id", "shop_domain", "access_token", "shop_name", "verified_at" from "shopify_import_connection" where "shopify_import_connection"."store_id" = $1 limit 1"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    Ok(row.map(|r| (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4))))
}

// ---- reads -------------------------------------------------------------------------------------

/// `shopifyImport.connection` (`getConnection`): the saved shop and a hint of its credential.
pub async fn connection(ctx: &Ctx<'_>, _i: In) -> R<V> {
    installed(ctx).await?;
    secret(ctx)?;
    let Some((_, domain, blob, name, verified)) = connection_row(ctx).await? else { return Ok(V::Null) };
    let (mode, hint) = match decode_credential(ctx, &blob)? {
        None => ("legacy", "••••".to_string()),
        Some(Cred::Legacy(t)) => ("legacy", hint_for(&t, false)?),
        Some(Cred::App(t)) => ("app", hint_for(&t, false)?),
        Some(Cred::ClientCredentials(c)) => ("client_credentials", hint_for(&c, true)?),
    };
    Ok(V::obj()
        .set("shopDomain", domain)
        .set("shopName", name.map(V::S).unwrap_or(V::Null))
        .set("authMode", mode)
        .set("tokenHint", hint)
        .set("verifiedAt", verified.map(V::Date).unwrap_or(V::Null))
        .build())
}

/// `shopifyImport.testConnection` (`testConnection`): the shop's name and which of the import's
/// scopes the saved token has. A legacy token only: the other modes may refresh (and save) theirs.
pub async fn test_connection(ctx: &Ctx<'_>, _i: In) -> R<V> {
    installed(ctx).await?;
    secret(ctx)?;
    let Some((_, domain, blob, _, _)) = connection_row(ctx).await? else { return Err(bad(NO_CONNECTION)) };
    let token = match decode_credential(ctx, &blob)? {
        None => return Err(back("a credential that does not decrypt (TS throws)")),
        Some(Cred::Legacy(Some(Value::String(t)))) => t,
        Some(Cred::Legacy(_)) => return Err(back("a legacy credential without a token string")),
        Some(Cred::ClientCredentials(_)) => return Err(back("a client-credentials connection may refresh and save its token (TS answers)")),
        Some(Cred::App(_)) => return Err(back("an app connection may refresh or migrate its token (TS answers)")),
    };
    if token.is_empty() || !token.bytes().all(|b| (0x21..=0x7e).contains(&b)) {
        return Err(back("a token that is not a plain header value"));
    }
    let data = gql(&domain, &token, SCOPES_QUERY, 100.0, 6).await?;
    let shop = data.get("shop").filter(|s| !s.is_null()).ok_or_else(internal)?;
    let scopes = data
        .get("currentAppInstallation")
        .filter(|s| !s.is_null())
        .and_then(|c| c.get("accessScopes"))
        .and_then(Value::as_array)
        .ok_or_else(internal)?;
    if scopes.iter().any(Value::is_null) {
        return Err(internal());
    }
    let have: Vec<&str> = scopes.iter().filter_map(|s| s.get("handle").and_then(Value::as_str)).collect();
    let granted: Vec<V> = ALL_SCOPE_HANDLES.iter().filter(|s| have.contains(*s)).map(|s| V::S(s.to_string())).collect();
    let missing: Vec<V> = ALL_SCOPE_HANDLES.iter().filter(|s| !have.contains(*s)).map(|s| V::S(s.to_string())).collect();
    let mut o: Vec<(String, V)> = vec![];
    // `{ shopName: undefined }` leaves the key out of the JSON.
    if let Some(n) = shop.get("name") {
        o.push(("shopName".into(), V::J(n.clone())));
    }
    o.push(("granted".into(), V::A(granted)));
    o.push(("missing".into(), V::A(missing)));
    Ok(V::O(o))
}

// ---- connection writes -------------------------------------------------------------------------

/// `shopifyImport.appInstall`: whether this deployment has the platform's own Shopify app.
pub async fn app_install(ctx: &Ctx<'_>, i: In) -> R<V> {
    installed(ctx).await?;
    let out = V::obj().set("available", app_from_env().is_some()).build();
    record_change(ctx, "shopifyImport.appInstall", &i, &out).await;
    Ok(out)
}

fn state_mac(payload: &str, secret: &str) -> R<String> {
    let mut mac = Hmac::<Sha256>::new_from_slice(format!("shopify-app-install:{secret}").as_bytes()).map_err(|_| back("hmac key"))?;
    mac.update(payload.as_bytes());
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

/// `signInstallState({ storeId, shop }, secret)`.
pub(super) fn sign_install_state(store: &str, shop: &str, secret: &str) -> R<String> {
    use aes_gcm::aead::rand_core::RngCore;
    let mut n = [0u8; 12];
    aes_gcm::aead::OsRng.fill_bytes(&mut n);
    let nonce = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(n);
    let exp = Utc::now().timestamp_millis() + STATE_TTL_MS;
    let body = json!({ "storeId": store, "shop": shop, "n": nonce, "exp": exp }).to_string();
    let payload = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(body);
    Ok(format!("{payload}.{}", state_mac(&payload, secret)?))
}

/// `shopifyImport.startAppInstall` (`shopifyInstallUrl`): the authorize URL on the merchant's shop.
pub async fn start_app_install(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_si_start_app_install"), &i)?;
    installed(ctx).await?;
    let Some((client_id, _)) = app_from_env() else {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "The Koomerce Shopify app is not set up on this deployment.")));
    };
    let admin = admin_url()?;
    let secret = secret(ctx)?;
    let Some(shop) = normalise_shop(s_at(&input, "shopDomain").unwrap_or_default())? else { return Err(bad(ERR_DOMAIN)) };
    let state = sign_install_state(&ctx.scope.member.store_id.to_string(), &shop, &secret)?;
    let q = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", &client_id)
        .append_pair("scope", &ALL_SCOPE_HANDLES.join(","))
        .append_pair("redirect_uri", &format!("{}/api/apps/shopify-import/oauth/callback", admin.trim_end_matches('/')))
        .append_pair("state", &state)
        .finish();
    let out = V::obj().set("url", format!("https://{shop}/admin/oauth/authorize?{q}")).build();
    record_change(ctx, "shopifyImport.startAppInstall", &i, &out).await;
    Ok(out)
}

/// `shopifyImport.connect` with an Admin API token (`connect`, legacy): one `shop` query, then the
/// token saved encrypted. A client ID and secret hand back.
pub async fn connect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_si_connect"), &i)?;
    installed(ctx).await?;
    let Some(token) = s_at(&input, "accessToken").filter(|t| !t.is_empty()).map(str::to_string) else {
        return Err(back("client ID and secret: the saved token's expiry is the exchange's own clock (TS answers)"));
    };
    let secret = secret(ctx)?;
    let Some(shop) = normalise_shop(s_at(&input, "shopDomain").unwrap_or_default())? else { return Err(bad(ERR_DOMAIN)) };
    let token = js_trim(&token).to_string();
    if !token.is_ascii() || !re(r"(?i)^shp[a-z]+_[a-z0-9]{16,}$").is_match(&token) {
        return Err(bad(ERR_TOKEN));
    }
    let hint = mask_token(&token).ok_or_else(|| bad(ERR_TOKEN))?;
    let data = gql(&shop, &token, SHOP_QUERY, 10.0, 2).await?;
    let name = shop_name_of(&data)?;
    let cred = format!(r#"{{"mode":"legacy","token":{}}}"#, serde_json::to_string(&token).map_err(|_| internal())?);
    let blob = crate::crypto::encrypt_secret(&cred, &secret);
    let at = now();
    let sid = ctx.scope.member.store_id;
    let existing = query_opt_c(ctx, r#"select "id" from "shopify_import_connection" where "shopify_import_connection"."store_id" = $1"#, &[&sid]).await?;
    match existing {
        Some(r) => {
            let id: Uuid = r.get(0);
            exec_c(
                ctx,
                r#"update "shopify_import_connection" set "shop_domain" = $1, "access_token" = $2, "shop_name" = $3, "verified_at" = $4, "updated_at" = $4 where ("shopify_import_connection"."id" = $5 and "shopify_import_connection"."store_id" = $6)"#,
                &[&shop, &blob, &name, &at, &id, &sid],
            )
            .await?;
        }
        None => {
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "shopify_import_connection" ("id", "store_id", "shop_domain", "access_token", "shop_name", "verified_at", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $5)"#),
                &[&sid, &shop, &blob, &name, &at],
            )
            .await?;
        }
    }
    let out = V::obj()
        .set("shopDomain", shop)
        .set("shopName", name.map(V::S).unwrap_or(V::Null))
        .set("authMode", "legacy")
        .set("tokenHint", hint)
        .set("verifiedAt", V::Date(at))
        .build();
    record_change(ctx, "shopifyImport.connect", &i, &out).await;
    Ok(out)
}

/// `shopifyImport.disconnect`: the saved connection deleted and the shop's platform account unlinked.
pub async fn disconnect(ctx: &Ctx<'_>, i: In) -> R<V> {
    installed(ctx).await?;
    let sid = ctx.scope.member.store_id;
    let shop = query_opt_c(ctx, r#"select "shop_domain" from "shopify_import_connection" where "shopify_import_connection"."store_id" = $1"#, &[&sid]).await?;
    exec_c(ctx, r#"delete from "shopify_import_connection" where "shopify_import_connection"."store_id" = $1"#, &[&sid]).await?;
    if shop.is_some() {
        exec_c(ctx, r#"delete from "platform_account" where ("platform_account"."store_id" = $1 and "platform_account"."platform" = 'shopify')"#, &[&sid]).await?;
    }
    let out = V::Bool(true);
    record_change(ctx, "shopifyImport.disconnect", &i, &out).await;
    Ok(out)
}

// ---- runs --------------------------------------------------------------------------------------

/// `failStaleRuns` writes when a run is stuck (asked to stop over a minute ago, or silent for ten):
/// those calls hand back so TS marks them (a margin of ten seconds either side of TS's clock).
async fn stale_runs(ctx: &Ctx<'_>) -> R<()> {
    let n = super::kit::int(
        ctx,
        r#"select count(*)::int from "shopify_import_run" where ("shopify_import_run"."store_id" = $1 and "shopify_import_run"."status" = 'running' and ("shopify_import_run"."stop_requested_at" < now() - interval '50 seconds' or "shopify_import_run"."updated_at" < now() - interval '590 seconds'))"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    if n > 0 {
        return Err(back("a stale import run: failStaleRuns writes (TS answers)"));
    }
    Ok(())
}

/// Without a queue TS marks the run failed instead (`queue`); api-rs always has to queue it.
fn need_queue() -> R<()> {
    if bull_writer::configured() {
        Ok(())
    } else {
        Err(back("no BullMQ connection (TS queues the run)"))
    }
}

/// The router's `queue(context, run)`: `enqueueAppJob` on `{apps}-jobs`, job id per start of the
/// run (`runJobKey`), added once the call commits.
fn queue_run(ctx: &Ctx<'_>, id: Uuid, updated: At) {
    let store = ctx.scope.member.store_id.to_string();
    let key = format!("run-{id}-{}", updated.timestamp_millis());
    let job_id = format!("{store}:{APP_ID}:{key}");
    let data_json = json!({ "storeId": store, "pluginId": APP_ID, "name": "run", "data": { "runId": id.to_string() } }).to_string();
    let opts = vec![
        ("attempts", P::n(3)),
        ("jobId", P::s(job_id.clone())),
        ("backoff", P::Map(vec![("type".into(), P::s("exponential")), ("delay".into(), P::n(5000))])),
        ("removeOnComplete", P::Bool(true)),
    ];
    bull_writer::after_commit(OwnedJob { queue: "{apps}-jobs", name: "shopify-import:run", data_json, job_id, delay: 0, opts });
}

/// The input's resources, each once, in the order given (`[...new Set(resources)]`).
fn resources_of(input: &Value) -> R<Vec<String>> {
    let list = input.get("resources").and_then(Value::as_array).ok_or_else(|| back("resources"))?;
    let mut out: Vec<String> = vec![];
    for r in list {
        let s = r.as_str().ok_or_else(|| back("resources"))?;
        if !out.iter().any(|x| x == s) {
            out.push(s.to_string());
        }
    }
    Ok(out)
}

fn id_out(id: Uuid) -> V {
    V::obj().set("id", id.to_string()).build()
}

/// `shopifyImport.createApiRun` (`createApiRun`): a preview of an API import, queued.
pub async fn create_api_run(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_si_create_api_run"), &i)?;
    let resources = resources_of(&input)?;
    need_queue()?;
    super::heavy::heavy(ctx, "import").await?;
    installed(ctx).await?;
    if connection_row(ctx).await?.is_none() {
        return Err(bad(NO_CONNECTION));
    }
    if resources.is_empty() {
        return Err(bad("Choose at least one thing to import"));
    }
    let unused = input.get("includeUnusedFiles").and_then(Value::as_bool).unwrap_or(false);
    let by = ctx.session.email.clone();
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "shopify_import_run" ("id", "store_id", "mode", "resources", "include_unused_files", "dry_run", "created_by") values ({NEW_ID_SQL}, $1, 'api', $2, $3, true, $4) returning "id", "updated_at""#),
        &[&ctx.scope.member.store_id, &resources, &unused, &by],
    )
    .await?;
    let (id, updated): (Uuid, At) = (row.get(0), row.get(1));
    queue_run(ctx, id, updated);
    let out = id_out(id);
    record_change(ctx, "shopifyImport.createApiRun", &i, &out).await;
    Ok(out)
}

/// `shopifyImport.start` (`startRun`): a finished preview imported for real, or a finished
/// import run again.
pub async fn start(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_si_start"), &i)?;
    let id = uuid_at(&input, "id")?;
    need_queue()?;
    stale_runs(ctx).await?;
    super::heavy::heavy(ctx, "import").await?;
    installed(ctx).await?;
    let sid = ctx.scope.member.store_id;
    let cur = query_opt_c(ctx, r#"select "status" from "shopify_import_run" where ("shopify_import_run"."id" = $1 and "shopify_import_run"."store_id" = $2)"#, &[&id, &sid]).await?;
    let Some(cur) = cur else { return Err(bad("Import not found")) };
    let status: String = cur.get(0);
    if status == "queued" || status == "running" {
        return Err(bad("This import is already running"));
    }
    let at = now();
    let row = query_opt_c(
        ctx,
        r#"update "shopify_import_run" set "dry_run" = false, "status" = 'queued', "error" = null, "stop_requested_at" = null, "stopped_by" = null, "updated_at" = $3 where ("shopify_import_run"."id" = $1 and "shopify_import_run"."store_id" = $2) returning "id", "updated_at""#,
        &[&id, &sid, &at],
    )
    .await?;
    let Some(row) = row else { return Err(bad("Import not found")) };
    let (id, updated): (Uuid, At) = (row.get(0), row.get(1));
    queue_run(ctx, id, updated);
    let out = id_out(id);
    record_change(ctx, "shopifyImport.start", &i, &out).await;
    Ok(out)
}

/// A JS `Date` read back from a timestamp column (milliseconds kept).
fn trunc_ms(t: At) -> At {
    At::from_timestamp_millis(t.timestamp_millis()).unwrap_or(t)
}

/// `shopifyImport.stop` (`requestStop`) on a running run: its worker stops it. A waiting run hands
/// back (TS cancels it and takes its job off the queue).
pub async fn stop(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_si_stop"), &i)?;
    let id = uuid_at(&input, "id")?;
    installed(ctx).await?;
    stale_runs(ctx).await?;
    let sid = ctx.scope.member.store_id;
    let cur = query_opt_c(ctx, r#"select "status", "stop_requested_at" from "shopify_import_run" where ("shopify_import_run"."id" = $1 and "shopify_import_run"."store_id" = $2)"#, &[&id, &sid]).await?;
    let Some(cur) = cur else { return Err(bad("Import not found")) };
    let status: String = cur.get(0);
    if status != "queued" && status != "running" {
        return Err(bad("This import is not running"));
    }
    if status == "queued" {
        return Err(back("a waiting run: TS cancels it and removes its BullMQ job"));
    }
    let asked: Option<At> = cur.get(1);
    let at = asked.map(trunc_ms).unwrap_or_else(now);
    let name = js_trim(&ctx.session.name);
    let by = if name.is_empty() { ctx.session.email.clone() } else { name.to_string() };
    let row = query_opt_c(
        ctx,
        r#"update "shopify_import_run" set "stop_requested_at" = $3, "stopped_by" = $4 where ("shopify_import_run"."id" = $1 and "shopify_import_run"."store_id" = $2 and "shopify_import_run"."status" in ('queued', 'running')) returning "id", "status""#,
        &[&id, &sid, &at, &by],
    )
    .await?;
    let Some(row) = row else { return Err(bad("This import is not running")) };
    let out = V::obj().set("id", row.get::<_, Uuid>(0).to_string()).set("status", row.get::<_, String>(1)).build();
    record_change(ctx, "shopifyImport.stop", &i, &out).await;
    Ok(out)
}

/// `shopifyImport.retryRun` (`createRetryRun`): a new import of only what the finished run
/// reported problems for; the previous run's copy of Shopify moves to it.
pub async fn retry_run(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_si_retry_run"), &i)?;
    let prev = uuid_at(&input, "id")?;
    need_queue()?;
    stale_runs(ctx).await?;
    super::heavy::heavy(ctx, "import").await?;
    installed(ctx).await?;
    let sid = ctx.scope.member.store_id;
    let cur = query_opt_c(
        ctx,
        r#"select "dry_run", "status", jsonb_typeof("snapshot") from "shopify_import_run" where ("shopify_import_run"."id" = $1 and "shopify_import_run"."store_id" = $2)"#,
        &[&prev, &sid],
    )
    .await?;
    let Some(cur) = cur else { return Err(bad("Import not found")) };
    let (dry, status, snap): (bool, String, Option<String>) = (cur.get(0), cur.get(1), cur.get(2));
    if dry {
        return Err(bad("Import this preview first"));
    }
    if status == "queued" || status == "running" {
        return Err(bad("This import is still running"));
    }
    let targets = query_c(
        ctx,
        r#"select distinct "resource", "source_id" from "shopify_import_issue" where ("shopify_import_issue"."run_id" = $1 and "shopify_import_issue"."store_id" = $2 and "shopify_import_issue"."source_id" is not null)"#,
        &[&prev, &sid],
    )
    .await?;
    let has: Vec<String> = targets
        .iter()
        .filter(|r| r.get::<_, Option<String>>(1).is_some_and(|s| !s.is_empty()))
        .map(|r| r.get::<_, String>(0))
        .collect();
    let resources: Vec<String> = IMPORT_RESOURCES.iter().filter(|r| has.iter().any(|h| h.as_str() == **r)).map(|r| r.to_string()).collect();
    if resources.is_empty() {
        return Err(bad("Nothing was missed, so there is nothing to retry"));
    }
    // `if (previous.snapshot)`: an object or a list moves; a JSON scalar is TS's to judge.
    let moves = match snap.as_deref() {
        None => false,
        Some("object") | Some("array") => true,
        Some(_) => return Err(back("a snapshot that is a JSON scalar")),
    };
    let by = ctx.session.email.clone();
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "shopify_import_run" ("id", "store_id", "mode", "resources", "dry_run", "file_key", "file_name", "created_by", "retry_of", "snapshot", "snapshot_taken_at") select {NEW_ID_SQL}, $1, p."mode", $2, false, p."file_key", p."file_name", $3, p."id", p."snapshot", date_trunc('milliseconds', p."snapshot_taken_at") from "shopify_import_run" p where (p."id" = $4 and p."store_id" = $1) returning "id", "updated_at""#
        ),
        &[&sid, &resources, &by, &prev],
    )
    .await?;
    let (id, updated): (Uuid, At) = (row.get(0), row.get(1));
    if moves {
        exec_c(
            ctx,
            r#"update "shopify_import_run" set "snapshot" = null, "snapshot_taken_at" = null where ("shopify_import_run"."id" = $1 and "shopify_import_run"."store_id" = $2)"#,
            &[&prev, &sid],
        )
        .await?;
    }
    queue_run(ctx, id, updated);
    let out = id_out(id);
    record_change(ctx, "shopifyImport.retryRun", &i, &out).await;
    Ok(out)
}

/// `new Date(takenAt).getTime()` for an ISO string as `toISOString` writes it (or with an offset);
/// anything else hands back (JS's date parser is TS's to judge).
fn iso_ms(s: &str) -> R<i64> {
    if !re(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$").is_match(s) {
        return Err(back("a snapshot time JS would parse its own way"));
    }
    DateTime::parse_from_rfc3339(s).map(|d| d.timestamp_millis()).map_err(|_| back("a snapshot time JS would parse its own way"))
}

/// `shopifyImport.importRemaining` (`createRemainingRun`): one real import that writes only what
/// is missing; a fresh preview copy moves to it.
pub async fn import_remaining(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_si_import_remaining"), &i)?;
    let asked = resources_of(&input)?;
    need_queue()?;
    stale_runs(ctx).await?;
    super::heavy::heavy(ctx, "import").await?;
    installed(ctx).await?;
    let resources: Vec<String> = IMPORT_RESOURCES.iter().filter(|r| asked.iter().any(|a| a.as_str() == **r)).map(|r| r.to_string()).collect();
    if resources.is_empty() {
        return Err(bad("Everything is already here"));
    }
    let sid = ctx.scope.member.store_id;
    let busy = query_opt_c(
        ctx,
        r#"select "id" from "shopify_import_run" where ("shopify_import_run"."store_id" = $1 and "shopify_import_run"."status" in ('queued', 'running')) limit 1"#,
        &[&sid],
    )
    .await?;
    if busy.is_some() {
        return Err(bad("An import is already running; wait for it to finish"));
    }
    let with_copy = query_opt_c(
        ctx,
        r#"select "id", jsonb_typeof("snapshot"), jsonb_typeof("snapshot"->'format'), "snapshot"->>'format', jsonb_typeof("snapshot"->'takenAt'), "snapshot"->>'takenAt' from "shopify_import_run" where ("shopify_import_run"."store_id" = $1 and "shopify_import_run"."snapshot" is not null) order by "shopify_import_run"."snapshot_taken_at" desc limit 1"#,
        &[&sid],
    )
    .await?;
    // `freshSnapshot`: an object in today's format, taken under a day ago.
    let mut copy: Option<Uuid> = None;
    if let Some(r) = with_copy {
        let (kind, fkind, ftext, tkind, ttext): (Option<String>, Option<String>, Option<String>, Option<String>, Option<String>) = (r.get(1), r.get(2), r.get(3), r.get(4), r.get(5));
        let format_ok = fkind.as_deref() == Some("number") && ftext.as_deref().and_then(|t| t.parse::<f64>().ok()) == Some(SNAPSHOT_FORMAT);
        if kind.as_deref() == Some("object") && format_ok {
            let taken = match (tkind.as_deref(), ttext.as_deref()) {
                (Some("string"), Some(t)) => iso_ms(t)?,
                _ => return Err(back("a snapshot time that is not a string")),
            };
            let age = Utc::now().timestamp_millis() - taken;
            if age.abs() < 5_000 || (age - SNAPSHOT_FRESH_MS).abs() < 5_000 {
                return Err(back("a snapshot right at the edge of fresh (TS's clock decides)"));
            }
            if (0..SNAPSHOT_FRESH_MS).contains(&age) {
                copy = Some(r.get(0));
            }
        }
    }
    let by = ctx.session.email.clone();
    let row = match copy {
        Some(c) => {
            query_one_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    r#"insert into "shopify_import_run" ("id", "store_id", "mode", "resources", "dry_run", "only_missing", "created_by", "snapshot", "snapshot_taken_at") select {NEW_ID_SQL}, $1, 'api', $2, false, true, $3, c."snapshot", date_trunc('milliseconds', c."snapshot_taken_at") from "shopify_import_run" c where (c."id" = $4 and c."store_id" = $1) returning "id", "updated_at""#
                ),
                &[&sid, &resources, &by, &c],
            )
            .await?
        }
        None => {
            query_one_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "shopify_import_run" ("id", "store_id", "mode", "resources", "dry_run", "only_missing", "created_by") values ({NEW_ID_SQL}, $1, 'api', $2, false, true, $3) returning "id", "updated_at""#),
                &[&sid, &resources, &by],
            )
            .await?
        }
    };
    let (id, updated): (Uuid, At) = (row.get(0), row.get(1));
    if let Some(c) = copy {
        exec_c(
            ctx,
            r#"update "shopify_import_run" set "snapshot" = null, "snapshot_taken_at" = null where ("shopify_import_run"."id" = $1 and "shopify_import_run"."store_id" = $2)"#,
            &[&c, &sid],
        )
        .await?;
    }
    queue_run(ctx, id, updated);
    let out = id_out(id);
    record_change(ctx, "shopifyImport.importRemaining", &i, &out).await;
    Ok(out)
}

// ---- kept on TS --------------------------------------------------------------------------------

/// The calls whose work is Shopify's OAuth or the import engine: handed back before anything
/// (the `heavy` ones before their budget is spent, so TS counts the call once).
pub async fn kept_on_ts(path: &str) -> R<V> {
    let why = match path {
        "shopifyImport.completeAppInstall" | "shopifyImport.claimAppInstall" => "RS_ADMIN_SHOPIFY_INSTALL is not 1 (procs/shopify_app_install.rs)",
        "shopifyImport.createCsvRun" => "the CSV upload to file storage stays on TS",
        "shopifyImport.preflight" => "the store's file storage provider (storeRegistries) stays on TS",
        "shopifyImport.status" => "Shopify's counts, cached per store, stay on TS",
        "shopifyImport.importTraffic" => "Shopify's traffic report import stays on TS",
        "shopifyImport.settingsPreview" => "the store settings plan from Shopify stays on TS",
        "shopifyImport.importSettings" => "the store settings import stays on TS",
        _ => "not ported",
    };
    Err(back(why))
}
