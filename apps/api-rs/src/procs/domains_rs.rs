//! Settings › Domains changes and the Affiliates app's Portal address, copied from TS:
//! core domains/service.ts (`connectDomain`, `verifyDomain`, `removeDomain`, `setPrimaryDomain`,
//! `setDomainRedirect`), certificate-retry.ts (`requestCertificateRetry`), routes.ts
//! (`requestDomainRoute`), hostname.ts, records.ts, dev-provider.ts, cloudflare.ts,
//! cloudflare-provider.ts (subdomains), portal.ts, and the api's services/domains.service.ts,
//! routers/domains.ts and routers/affiliates-portal-domain.ts.
//!
//! Providers (`DOMAIN_PROVIDER`): `dev` is copied whole. `cloudflare` is copied for subdomains: the
//! custom hostnames API goes through `plain_send` to `CLOUDFLARE_API_BASE_URL` (TS reads the same
//! env), and its DNS lookups go to the resolver at `DOMAIN_DNS_SERVER` (TS sets the same server on
//! `node:dns`); without that env, and for an apex (a TLS handshake), verify hands back before any
//! call. `dns` (real lookups plus a TLS handshake) always hands back.
//!
//! The helpers marked `pub(super)` are the shared domain calls (the apps helper builds the
//! affiliate portal's own calls on them): every refusal is a `DomainError`, already turned into
//! the BAD_REQUEST `domainErrorsToBadRequest` answers.
use super::kit_batch14::{apex_of, domain_env, domain_view, is_apex};
use super::kit_writes_a::{bad_request, parse_in};
use super::outside::{plain_send, Opts};
use super::writes::{record_change, NEW_ID_SQL};
use super::{db_err, exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::time::Duration;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// A `DomainError`, as `domainErrorsToBadRequest` answers it.
pub(super) fn domain_error(msg: impl Into<String>) -> Out {
    bad_request(msg)
}

/// `new Date()` at JS precision.
fn now_ms() -> DateTime<Utc> {
    let n = Utc::now();
    DateTime::<Utc>::from_timestamp_millis(n.timestamp_millis()).unwrap_or(n)
}

// ---- env -----------------------------------------------------------------------------------------

/// What the domain flow reads from the env: `domainTargets()`, `apexRedirectOnly(DOMAIN_PROVIDER)`
/// and the provider id. A value TS's env check refuses hands back.
pub(super) struct DomainEnv {
    /// `(aRecord, cnameTarget, apexRedirectOnly)`, as `domain_view` takes it.
    pub t: (String, String, bool),
    pub provider: String,
}

/// Reads the env as `loadEnv(process.env)` would (see [`DomainEnv`]).
pub(super) fn domain_env_full() -> R<DomainEnv> {
    let t = domain_env()?;
    let provider = std::env::var("DOMAIN_PROVIDER").unwrap_or_else(|_| "dev".into());
    if provider == "cloudflare" {
        // The env's refine: DOMAIN_PROVIDER=cloudflare needs CLOUDFLARE_ZONE_ID (32 hex), else loadEnv throws.
        let zone = std::env::var("CLOUDFLARE_ZONE_ID").unwrap_or_default();
        if zone.len() != 32 || !zone.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
            return Err(hand_back("CLOUDFLARE_ZONE_ID: TS's env refuses it"));
        }
        let token = std::env::var("CLOUDFLARE_API_TOKEN").unwrap_or_default();
        if !token.is_empty() && token.trim().is_empty() {
            return Err(hand_back("CLOUDFLARE_API_TOKEN: only spaces (TS's blank rule not copied)"));
        }
    }
    Ok(DomainEnv { t, provider })
}

/// `platformRoots(env())`: PLATFORM_DOMAINS, PLATFORM_STORE_DOMAIN and the ACCOUNTS_URL host,
/// trimmed, lower case, without blanks or repeats.
pub(super) fn platform_roots() -> R<Vec<String>> {
    let domains = std::env::var("PLATFORM_DOMAINS").unwrap_or_else(|_| "localhost".into());
    let store = std::env::var("PLATFORM_STORE_DOMAIN").unwrap_or_else(|_| "waimers.store".into());
    if store.is_empty() {
        return Err(hand_back("PLATFORM_STORE_DOMAIN: blank (TS's env refuses it)"));
    }
    let mut roots: Vec<String> = domains.split(',').map(|d| d.trim().to_lowercase()).filter(|d| !d.is_empty()).collect();
    roots.push(store);
    if let Ok(acc) = std::env::var("ACCOUNTS_URL") {
        let Ok(u) = url::Url::parse(&acc) else { return Err(hand_back("ACCOUNTS_URL: TS's env refuses it")) };
        roots.push(u.host_str().unwrap_or("").to_string());
    }
    if roots.iter().any(|r| !r.is_ascii()) {
        return Err(hand_back("platform roots: non-ASCII (JS trim/lowercase not copied)"));
    }
    let mut out: Vec<String> = Vec::new();
    for r in roots.into_iter().map(|r| r.trim().to_lowercase()).filter(|r| !r.is_empty()) {
        if !out.contains(&r) {
            out.push(r);
        }
    }
    Ok(out)
}

// ---- hostnames and records -------------------------------------------------------------------------

/// `LABEL` (`^(?!-)[a-z0-9-]{1,63}(?<!-)$`).
fn label_ok(l: &str) -> bool {
    (1..=63).contains(&l.len()) && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') && !l.starts_with('-') && !l.ends_with('-')
}

/// `TLD` (`^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$`).
fn tld_ok(l: &str) -> bool {
    if (2..=63).contains(&l.len()) && l.bytes().all(|b| b.is_ascii_lowercase()) {
        return true;
    }
    l.strip_prefix("xn--").is_some_and(|r| (1..=59).contains(&r.len()) && r.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
}

/// `normaliseHostname(input)`: Ok(Ok(hostname)) or Ok(Err(the merchant's message)). Input the URL
/// parser treats specially (non-ASCII, `%`, `\`, controls, other schemes, a parse failure) hands
/// back rather than guess at WHATWG's rules.
pub(super) fn normalise_hostname(input: &str) -> R<Result<String, &'static str>> {
    if input.chars().any(|c| !c.is_ascii() || (c.is_ascii_control() && !matches!(c, '\t' | '\n' | '\r' | '\x0c')) || c == '%' || c == '\\') {
        return Err(hand_back("hostname: characters the URL parser treats specially"));
    }
    let raw = input.trim_matches(|c: char| matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0c')).to_ascii_lowercase();
    if raw.is_empty() {
        return Ok(Err("Enter a domain, like yourstore.in"));
    }
    if raw.contains(['\t', '\n', '\r', '\x0c']) {
        return Err(hand_back("hostname: whitespace inside (the URL parser strips some)"));
    }
    let scheme = regex::Regex::new(r"^[a-z][a-z0-9+.-]*://").expect("re");
    let full = if scheme.is_match(&raw) {
        if !(raw.starts_with("http://") || raw.starts_with("https://")) {
            return Err(hand_back("hostname: a scheme other than http(s)"));
        }
        raw.clone()
    } else {
        format!("http://{raw}")
    };
    let Ok(u) = url::Url::parse(&full) else { return Err(hand_back("hostname: the URL parser refuses it (TS's words)")) };
    let mut host = u.host_str().unwrap_or("").to_string();
    if host.ends_with('.') {
        host.pop();
    }
    let ip = regex::Regex::new(r"^\d+(\.\d+){3}$").expect("re");
    if ip.is_match(&host) || host.contains(':') {
        return Ok(Err("Enter a domain name, not an IP address"));
    }
    if host.len() > 253 {
        return Ok(Err("That domain is too long"));
    }
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2 {
        return Ok(Err("Include the ending, like .in or .com"));
    }
    if !labels.iter().all(|l| label_ok(l)) {
        return Ok(Err("Domains can only use letters, numbers and hyphens"));
    }
    if !tld_ok(labels.last().copied().unwrap_or("")) {
        return Ok(Err("Include the ending, like .in or .com"));
    }
    Ok(Ok(host))
}

/// `wwwCounterpart`: `brand.in` ⇄ `www.brand.in`; None for other subdomains.
pub(super) fn www_counterpart(host: &str) -> Option<String> {
    if is_apex(host) {
        return Some(format!("www.{host}"));
    }
    host.strip_prefix("www.").filter(|rest| is_apex(rest)).map(str::to_string)
}

/// `isPlatformHostname`.
pub(super) fn is_platform_hostname(host: &str, roots: &[String]) -> bool {
    roots.iter().any(|r| host == r || host.ends_with(&format!(".{r}")))
}

/// One of `dnsRecordsFor`'s records.
#[derive(Clone, Debug)]
pub(super) struct Rec {
    pub ty: &'static str,
    pub name: String,
    pub value: String,
    pub verification: bool,
}

/// `dnsRecordsFor(hostname, token, targets)`: the routing record, then the TXT when there is a token.
pub(super) fn records_for(host: &str, token: Option<&str>, a_record: &str, cname: &str) -> Vec<Rec> {
    let apex = is_apex(host);
    let name = if apex { "@".to_string() } else { host[..host.len() - apex_of(host).len() - 1].to_string() };
    let routing = if apex { Rec { ty: "A", name: "@".into(), value: a_record.into(), verification: false } } else { Rec { ty: "CNAME", name: name.clone(), value: cname.into(), verification: false } };
    match token.filter(|t| !t.is_empty()) {
        None => vec![routing],
        Some(t) => {
            let label = if name == "@" { "_waimers-verify".to_string() } else { format!("_waimers-verify.{name}") };
            vec![routing, Rec { ty: "TXT", name: label, value: t.into(), verification: true }]
        }
    }
}

// ---- rows ------------------------------------------------------------------------------------------

/// A `store_domain` row (`STORE_DOMAIN` column order), with the fields the flow reads.
pub(super) struct DomainRow {
    pub id: uuid::Uuid,
    pub hostname: String,
    pub is_primary: bool,
    pub kind: String,
    pub status: String,
    pub ssl_status: String,
    pub token: Option<String>,
    pub route_status: String,
    pub route_requested_at: Option<DateTime<Utc>>,
    pub verified_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    /// `edgeRecords`; a JSON null reads as None, as Drizzle hands it over.
    pub edge: Option<Value>,
    pub row: tokio_postgres::Row,
}

fn row_of(r: tokio_postgres::Row) -> DomainRow {
    let edge: Option<Value> = r.get(16);
    DomainRow {
        id: r.get(0),
        hostname: r.get(2),
        is_primary: r.get(3),
        kind: r.get(4),
        status: r.get(5),
        ssl_status: r.get(6),
        token: r.get(8),
        route_status: r.get(12),
        route_requested_at: r.get(13),
        verified_at: r.get(11),
        created_at: r.get(17),
        edge: edge.filter(|v| !v.is_null()),
        row: r,
    }
}

/// Every `store_domain` column, for `returning`.
fn cols() -> String {
    super::tables::STORE_DOMAIN.cols.iter().map(|(_, e)| *e).collect::<Vec<_>>().join(", ")
}

/// `domainView(row, targets, { apexRedirectOnly })` for a row of this module.
pub(super) fn view(d: &DomainRow, env: &DomainEnv) -> R<V> {
    domain_view(&d.row, &env.t)
}

/// `getDomain(tx, id)` (the store's rows only, by RLS).
pub(super) async fn get_domain(ctx: &Ctx<'_>, id: &str) -> R<Option<DomainRow>> {
    let t = &super::tables::STORE_DOMAIN;
    // rust-api-ok: one row by id, fixed column list
    let row = query_opt_c(ctx, &format!(r#"{} where "store_domain"."id" = $1::text::uuid"#, t.select()), &[&id]).await?;
    Ok(row.map(row_of))
}

/// `listDomains(tx)`: primary first, then the platform's, then custom ones by age. Rows that sort
/// the same (a domain and its www twin share `created_at`) come in Postgres's order: a caller
/// whose answer depends on that order checks [`sorts_same`].
pub(super) async fn list_domains(ctx: &Ctx<'_>) -> R<Vec<DomainRow>> {
    let t = &super::tables::STORE_DOMAIN;
    // rust-api-ok: the store's few domains (RLS scopes them like TS)
    let rows = query_c(ctx, &format!(r#"{} order by "store_domain"."is_primary" desc, "store_domain"."kind" desc, "store_domain"."created_at" asc"#, t.select()), &[]).await?;
    Ok(rows.into_iter().map(row_of).collect())
}

/// True when two rows tie on `listDomains`'s order (TS's order between them is not fixed).
pub(super) fn sorts_same(a: &DomainRow, b: &DomainRow) -> bool {
    a.is_primary == b.is_primary && a.kind == b.kind && a.created_at == b.created_at
}

/// A stored time at JS precision.
fn js_ms(d: DateTime<Utc>) -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp_millis(d.timestamp_millis()).unwrap_or(d)
}

/// `insertOutboxEvent(tx, storeId, type, payload)`.
async fn outbox(ctx: &Ctx<'_>, kind: &str, payload: Value) -> R<()> {
    super::kit_writes_c::outbox(ctx, kind, payload).await
}

// ---- connect, remove, primary, redirect --------------------------------------------------------------

/// `waimers-verify=<32 hex>` from 16 random bytes.
fn new_token() -> R<String> {
    use ring::rand::SecureRandom;
    let mut b = [0u8; 16];
    ring::rand::SystemRandom::new().fill(&mut b).map_err(|_| hand_back("no random bytes"))?;
    Ok(format!("waimers-verify={}", b.iter().map(|x| format!("{x:02x}")).collect::<String>()))
}

fn held_by_another_store(host: &str) -> Out {
    domain_error(format!("{host} is connected to another store. Remove it there first, or contact support if it is yours."))
}

/// One pending custom row in a savepoint; None on a unique clash (another store holds the name).
async fn insert_domain(ctx: &Ctx<'_>, name: &str, redirect: bool) -> R<Option<DomainRow>> {
    let token = new_token()?;
    let q = format!(
        // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
        r#"insert into "store_domain" ("id", "store_id", "hostname", "kind", "status", "ssl_status", "is_primary", "redirect_to_primary", "verification_token") values ({NEW_ID_SQL}, $1, $2, 'custom', 'pending', 'pending', false, $3, $4) returning {}"#,
        cols()
    );
    ctx.tx.batch_execute("savepoint api_rs_domain").await.map_err(db_err)?;
    let st = ctx.tx.prepare_cached(&q).await.map_err(db_err)?;
    let name = name.to_string();
    match ctx.tx.query_one(&st, &[&ctx.scope.member.store_id, &name, &redirect, &token]).await {
        Ok(r) => {
            ctx.tx.batch_execute("release savepoint api_rs_domain").await.map_err(db_err)?;
            Ok(Some(row_of(r)))
        }
        Err(e) => {
            ctx.tx.batch_execute("rollback to savepoint api_rs_domain; release savepoint api_rs_domain").await.map_err(db_err)?;
            if e.code() == Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION) {
                Ok(None)
            } else {
                Err(db_err(e))
            }
        }
    }
}

/// `connectStoreDomain(tx, storeId, { hostname, redirectToPrimary, includeWwwTwin })`: the new
/// rows (pending) as views, the www first when an apex only redirects.
pub(super) async fn connect_domain(ctx: &Ctx<'_>, hostname: &str, redirect_to_primary: Option<bool>, include_www_twin: Option<bool>) -> R<Vec<V>> {
    let env = domain_env_full()?;
    let roots = platform_roots()?;
    let host = match normalise_hostname(hostname)? {
        Ok(h) => h,
        Err(msg) => return Err(domain_error(msg)),
    };
    if is_platform_hostname(&host, &roots) || host == env.t.1 {
        return Err(domain_error(format!("{host} belongs to the platform and cannot be connected")));
    }
    let apex_first = env.t.2 && is_apex(&host);
    let twin = if include_www_twin == Some(true) || apex_first { www_counterpart(&host) } else { None };
    let mut wanted = vec![host.clone()];
    if let Some(t) = &twin {
        wanted.push(t.clone());
    }
    let existing: Vec<String> = query_c(ctx, r#"select "hostname" from "store_domain" where "store_domain"."hostname" = any($1)"#, &[&wanted]).await?.iter().map(|r| r.get(0)).collect();
    if existing.contains(&host) {
        return Err(domain_error(format!("{host} is already connected to this store")));
    }
    let mut rows = Vec::new();
    match insert_domain(ctx, &host, apex_first || redirect_to_primary.unwrap_or(false)).await? {
        Some(r) => rows.push(r),
        None => return Err(held_by_another_store(&host)),
    }
    if let Some(t) = twin.filter(|t| !existing.contains(t)) {
        match insert_domain(ctx, &t, !apex_first).await? {
            Some(r) => rows.push(r),
            // The twin is a convenience, unless the apex depends on it.
            None if apex_first => return Err(held_by_another_store(&t)),
            None => {}
        }
    }
    if apex_first {
        rows.reverse();
    }
    rows.iter().map(|r| view(r, &env)).collect()
}

/// `removeDomain(tx, storeId, id)`: false when there is no such row; the platform and the primary
/// domain stay; a routed or edge-held hostname queues `domain.route_removed`.
pub(super) async fn remove_domain(ctx: &Ctx<'_>, id: &str) -> R<bool> {
    let Some(d) = get_domain(ctx, id).await? else { return Ok(false) };
    if d.kind == "platform" {
        return Err(domain_error("The platform domain cannot be removed"));
    }
    if d.is_primary {
        return Err(domain_error("Choose another primary domain before removing this one"));
    }
    exec_c(ctx, r#"delete from "store_domain" where "store_domain"."id" = $1"#, &[&d.id]).await?;
    if d.route_status != "none" || d.edge.is_some() {
        outbox(ctx, "domain.route_removed", json!({ "hostname": d.hostname })).await?;
    }
    Ok(true)
}

/// `isRedirectOnly(row, redirectOnly)`.
fn is_redirect_only(d: &DomainRow, redirect_only: bool) -> bool {
    redirect_only && d.kind == "custom" && !d.is_primary && is_apex(&d.hostname)
}

/// `setPrimaryDomain(tx, storeId, id, { apexRedirectOnly })`.
pub(super) async fn set_primary_domain(ctx: &Ctx<'_>, id: &str, redirect_only: bool) -> R<DomainRow> {
    let Some(d) = get_domain(ctx, id).await? else { return Err(domain_error("Domain not found")) };
    if d.is_primary {
        return Ok(d);
    }
    if is_redirect_only(&d, redirect_only) {
        let h = &d.hostname;
        return Err(domain_error(format!("{h} can only redirect, so it cannot be primary. Make www.{h} your primary domain instead.")));
    }
    if d.status != "active" || d.ssl_status != "active" {
        return Err(domain_error("Only a connected domain with an active SSL certificate can be primary"));
    }
    exec_c(ctx, r#"update "store_domain" set "is_primary" = false where "store_domain"."is_primary" = true"#, &[]).await?;
    // rust-api-ok: fixed column list
    let q = format!(r#"update "store_domain" set "is_primary" = true, "redirect_to_primary" = false where "store_domain"."id" = $1 returning {}"#, cols());
    let Some(row) = query_opt_c(ctx, &q, &[&d.id]).await?.map(row_of) else { return Err(domain_error("Domain not found")) };
    if row.kind == "custom" {
        exec_c(ctx, r#"update "store_domain" set "redirect_to_primary" = true where ("store_domain"."kind" = 'platform' and "store_domain"."is_primary" = false)"#, &[]).await?;
        if let Some(twin) = www_counterpart(&row.hostname) {
            exec_c(ctx, r#"update "store_domain" set "redirect_to_primary" = true where ("store_domain"."kind" = 'custom' and "store_domain"."hostname" = $1)"#, &[&twin]).await?;
        }
    }
    Ok(row)
}

/// `setDomainRedirect(tx, storeId, id, redirectToPrimary)`.
pub(super) async fn set_domain_redirect(ctx: &Ctx<'_>, id: &str, redirect: bool) -> R<DomainRow> {
    let Some(d) = get_domain(ctx, id).await? else { return Err(domain_error("Domain not found")) };
    if d.is_primary && redirect {
        return Err(domain_error("The primary domain cannot redirect to itself"));
    }
    // rust-api-ok: fixed column list
    let q = format!(r#"update "store_domain" set "redirect_to_primary" = $2 where "store_domain"."id" = $1 returning {}"#, cols());
    query_opt_c(ctx, &q, &[&d.id, &redirect]).await?.map(row_of).ok_or_else(|| domain_error("Domain not found"))
}

/// `requestCertificateRetry(tx, storeId, id)`: a connected domain without an active certificate,
/// at most once every two minutes. Returns the row as the first update left it (TS's `updated`).
pub(super) async fn request_certificate_retry(ctx: &Ctx<'_>, id: &str) -> R<DomainRow> {
    let now = now_ms();
    let Some(d) = get_domain(ctx, id).await? else { return Err(domain_error("Domain not found")) };
    if d.status != "active" {
        return Err(domain_error("Finish connecting this domain first: its DNS records are not verified yet"));
    }
    if d.ssl_status == "active" {
        return Err(domain_error("This domain already has an active certificate"));
    }
    if d.edge.is_some() {
        return Err(domain_error("Press Verify connection to check this domain again"));
    }
    if d.route_requested_at.is_some_and(|at| (now - js_ms(at)).num_milliseconds() < 2 * 60_000) {
        return Err(domain_error("A certificate retry just started. Wait a couple of minutes and check again"));
    }
    // rust-api-ok: fixed column list
    let q = format!(r#"update "store_domain" set "ssl_status" = 'issuing', "error" = null, "ssl_started_at" = $2 where "store_domain"."id" = $1 returning {}"#, cols());
    let updated = query_opt_c(ctx, &q, &[&d.id, &now]).await?.map(row_of);
    // `requestDomainRoute(..., { reregister: true })`: the route stays `ready`.
    exec_c(ctx, r#"update "store_domain" set "route_requested_at" = $2 where "store_domain"."id" = $1"#, &[&d.id, &now]).await?;
    // The id as the merchant's call sent it (TS passes `input.id` through).
    outbox(ctx, "domain.route_requested", json!({ "domainId": id, "reregister": true })).await?;
    Ok(updated.unwrap_or(d))
}

// ---- verify --------------------------------------------------------------------------------------

/// `DomainCheck`, the parts `verifyDomain` stores.
pub(super) struct Check {
    pub dns: &'static str,
    pub ssl: String,
    pub error: Option<String>,
    pub edge: Option<Value>,
}

/// `DomainCheckInput`.
pub(super) struct CheckInput {
    pub host: String,
    pub expected: Vec<Rec>,
    pub prev_dns: &'static str,
    pub prev_ssl: String,
    pub prev_edge: Option<Value>,
    pub route_ready: bool,
    pub verified_at: Option<DateTime<Utc>>,
    pub now: DateTime<Utc>,
}

/// `createDevDomainProvider().check(input)`.
pub(super) fn dev_check(input: &CheckInput) -> Check {
    let routing = input.expected.iter().find(|r| !r.verification);
    let first = input.host.split('.').next().unwrap_or("");
    if first.starts_with("fail") {
        return Check {
            dns: "misconfigured",
            ssl: "pending".into(),
            error: Some(match routing {
                Some(r) => format!("{} points at 203.0.113.9. Change it to a {} record with the value {}.", r.name, r.ty, r.value),
                None => "The domain points somewhere else.".into(),
            }),
            edge: None,
        };
    }
    if ![".test", ".example"].iter().any(|s| input.host.ends_with(s)) {
        return Check { dns: "pending", ssl: "pending".into(), error: None, edge: None };
    }
    let since = input.verified_at.unwrap_or(input.now);
    let issued = (input.now - since).num_milliseconds() >= 60_000;
    Check { dns: "verified", ssl: if issued { "active" } else { "issuing" }.into(), error: None, edge: None }
}

/// The check `verifyStoreDomain` would run, decided before any outside call.
enum Provider {
    Dev,
    Cloudflare { cfg: CfConfig, dns_server: String },
}

/// `verifyStoreDomain(tx, id)`: asks the provider about one domain and records the answer. A live
/// domain never drops back to pending. Hands back for `dns`, and for `cloudflare` without
/// `DOMAIN_DNS_SERVER` or on an apex.
pub(super) async fn verify_domain(ctx: &Ctx<'_>, id: &str) -> R<DomainRow> {
    let env = domain_env_full()?;
    let provider = match env.provider.as_str() {
        "dev" => Provider::Dev,
        "cloudflare" => {
            let Some(cfg) = cf_config() else { return Err(domain_error("DOMAIN_PROVIDER=cloudflare needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID")) };
            let Some(dns_server) = std::env::var("DOMAIN_DNS_SERVER").ok().filter(|s| !s.is_empty()) else {
                return Err(hand_back("DOMAIN_PROVIDER=cloudflare: real DNS lookups stay in TS (no DOMAIN_DNS_SERVER)"));
            };
            Provider::Cloudflare { cfg, dns_server }
        }
        _ => return Err(hand_back("DOMAIN_PROVIDER=dns: real DNS lookups and a TLS handshake stay in TS")),
    };
    let Some(d) = get_domain(ctx, id).await? else { return Err(domain_error("Domain not found")) };
    if d.kind == "platform" {
        return Ok(d);
    }
    let now = now_ms();
    let input = CheckInput {
        host: d.hostname.clone(),
        expected: records_for(&d.hostname, d.token.as_deref(), &env.t.0, &env.t.1),
        prev_dns: match d.status.as_str() {
            "active" => "verified",
            "failed" => "misconfigured",
            _ => "pending",
        },
        prev_ssl: d.ssl_status.clone(),
        prev_edge: d.edge.clone(),
        route_ready: d.route_status == "ready",
        verified_at: d.verified_at.map(js_ms),
        now,
    };
    let r = match provider {
        Provider::Dev => dev_check(&input),
        Provider::Cloudflare { cfg, dns_server } => {
            let host = norm_host(&input.host);
            if is_apex(&host) {
                return Err(hand_back("DOMAIN_PROVIDER=cloudflare, apex: a TLS handshake stays in TS"));
            }
            cf_check_subdomain(&cfg, &dns_server, &input, &host).await
        }
    };
    let mut status = d.status.clone();
    let mut verified_at = d.verified_at;
    if r.dns == "verified" {
        status = "active".into();
        verified_at = verified_at.or(Some(now));
    } else if d.status != "active" {
        status = if r.dns == "misconfigured" { "failed" } else { "pending" }.into();
    }
    let ssl = if status == "active" { r.ssl.clone() } else { "pending".into() };
    let q = format!(
        // rust-api-ok: fixed column list
        r#"update "store_domain" set "status" = $2, "verified_at" = $3, "ssl_status" = $4, "error" = $5, "edge_records" = $6, "last_checked_at" = $7 where "store_domain"."id" = $1 returning {}"#,
        cols()
    );
    query_opt_c(ctx, &q, &[&d.id, &status, &verified_at, &ssl, &r.error, &r.edge, &now]).await?.map(row_of).ok_or_else(|| domain_error("Domain not found"))
}

// ---- Cloudflare custom hostnames (cloudflare.ts) ----------------------------------------------------

/// `CloudflareConfig`, from the env (`cloudflareConfigFrom`).
#[derive(Clone)]
pub(super) struct CfConfig {
    pub api_token: String,
    pub zone_id: String,
}

/// `cloudflareConfigFrom(env())`: None when the token or the zone is blank or unset.
pub(super) fn cf_config() -> Option<CfConfig> {
    let token = std::env::var("CLOUDFLARE_API_TOKEN").ok().filter(|s| !s.is_empty())?;
    let zone = std::env::var("CLOUDFLARE_ZONE_ID").ok().filter(|s| !s.is_empty())?;
    Some(CfConfig { api_token: token, zone_id: zone })
}

/// `CloudflareError`: only whether Cloudflare refused it (`refused`) is acted on.
#[derive(Debug)]
pub(super) struct CfError {
    pub status: Option<u16>,
}

impl CfError {
    /// Cloudflare looked at the request and said no; asking again unchanged will not help.
    pub fn refused(&self) -> bool {
        self.status.is_some_and(|s| (400..500).contains(&s) && ![401, 403, 404, 408, 429].contains(&s))
    }
}

/// A TXT record Cloudflare asks for.
#[derive(Clone, Debug)]
pub(super) struct CfTxt {
    pub name: String,
    pub value: String,
}

/// `CustomHostname`: the fields read.
#[derive(Clone, Debug)]
pub(super) struct CustomHostname {
    pub id: String,
    pub hostname: String,
    pub status: String,
    pub verification_errors: Vec<String>,
    pub ownership: Option<CfTxt>,
    pub ssl_status: String,
    pub ssl_validation_errors: Vec<String>,
    pub ssl_txt: Vec<CfTxt>,
}

fn as_txt(name: Option<&Value>, value: Option<&Value>) -> Option<CfTxt> {
    match (name.and_then(Value::as_str), value.and_then(Value::as_str)) {
        (Some(n), Some(v)) if !n.is_empty() && !v.is_empty() => Some(CfTxt { name: n.into(), value: v.into() }),
        _ => None,
    }
}

/// `asHostname(value)`.
fn as_hostname(v: &Value) -> Option<CustomHostname> {
    let id = v.get("id")?.as_str()?.to_string();
    let hostname = v.get("hostname")?.as_str()?.to_string();
    let strings = |x: Option<&Value>| -> Vec<String> { x.and_then(Value::as_array).map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default() };
    let owner = v.get("ownership_verification").filter(|o| o.is_object());
    let ssl = v.get("ssl").filter(|s| s.is_object());
    let records: Vec<Value> = ssl.and_then(|s| s.get("validation_records")).and_then(Value::as_array).cloned().unwrap_or_default();
    Some(CustomHostname {
        id,
        hostname,
        status: v.get("status").and_then(Value::as_str).unwrap_or("pending").to_string(),
        verification_errors: strings(v.get("verification_errors")),
        ownership: owner.filter(|o| o.get("type").and_then(Value::as_str) == Some("txt")).and_then(|o| as_txt(o.get("name"), o.get("value"))),
        ssl_status: ssl.and_then(|s| s.get("status")).and_then(Value::as_str).unwrap_or("initializing").to_string(),
        ssl_validation_errors: ssl
            .and_then(|s| s.get("validation_errors"))
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|e| e.get("message").and_then(Value::as_str).map(String::from)).collect())
            .unwrap_or_default(),
        ssl_txt: records.iter().filter_map(|r| as_txt(r.get("txt_name"), r.get("txt_value"))).collect(),
    })
}

/// `encodeURIComponent`.
fn enc(s: &str) -> String {
    const SET: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'!').remove(b'~').remove(b'*').remove(b'\'').remove(b'(').remove(b')');
    percent_encoding::utf8_percent_encode(s, SET).to_string()
}

/// `${API}/zones/${zone}/custom_hostnames`; `CLOUDFLARE_API_BASE_URL` points it at a local fake
/// (TS reads the same env), default the real API.
fn cf_base(cfg: &CfConfig) -> String {
    let api = std::env::var("CLOUDFLARE_API_BASE_URL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "https://api.cloudflare.com/client/v4".into());
    format!("{api}/zones/{}/custom_hostnames", enc(&cfg.zone_id))
}

/// The HTTP validation `ssl` settings both the create and the refresh send.
fn cf_ssl() -> Value {
    json!({ "method": "http", "type": "dv", "settings": { "min_tls_version": "1.2" } })
}

/// The client's `call`: the `result` of a 2xx `success` answer (None when empty), else a CfError.
async fn cf_call(cfg: &CfConfig, method: &str, url: &str, body: Option<Value>) -> Result<Option<Value>, CfError> {
    let mut headers = vec![("accept", "application/json".to_string()), ("authorization", format!("Bearer {}", cfg.api_token))];
    if body.is_some() {
        headers.push(("content-type", "application/json".to_string()));
    }
    let text = body.map(|b| b.to_string());
    let opts = Opts { headers: &headers, timeout: Duration::from_millis(8_000), max_redirects: 0, allow_http: true };
    let f = plain_send(method, url, text.as_deref(), &opts).await.map_err(|_| CfError { status: None })?;
    // `redirect: 'error'` makes a 3xx a failed fetch; any other non-2xx answers its status.
    if (300..400).contains(&f.status) {
        return Err(CfError { status: None });
    }
    if !(200..300).contains(&f.status) {
        return Err(CfError { status: Some(f.status) });
    }
    let text = f.res.text().await.map_err(|_| CfError { status: None })?;
    if text.is_empty() {
        return Ok(None);
    }
    let body: Value = serde_json::from_str(&text).map_err(|_| CfError { status: None })?;
    if body.is_null() {
        // `body.success` on null throws a TypeError: never refused, like a CfError without a status.
        return Err(CfError { status: None });
    }
    if body.get("success") == Some(&Value::Bool(false)) {
        return Err(CfError { status: None });
    }
    Ok(body.get("result").filter(|r| !r.is_null()).cloned())
}

fn cf_one(result: Option<Value>) -> Result<CustomHostname, CfError> {
    result.as_ref().and_then(as_hostname).ok_or(CfError { status: None })
}

/// `hostnames.find(hostname)`: the custom hostname with exactly that name, or None.
pub(super) async fn cf_find(cfg: &CfConfig, hostname: &str) -> Result<Option<CustomHostname>, CfError> {
    let query = url::form_urlencoded::Serializer::new(String::new()).append_pair("hostname.exact", hostname).finish();
    let result = cf_call(cfg, "GET", &format!("{}?{query}", cf_base(cfg)), None).await?;
    let Some(Value::Array(list)) = result else { return Err(CfError { status: None }) };
    Ok(list.iter().filter_map(as_hostname).find(|h| h.hostname == hostname))
}

/// `hostnames.create(hostname)`.
pub(super) async fn cf_create(cfg: &CfConfig, hostname: &str) -> Result<CustomHostname, CfError> {
    cf_one(cf_call(cfg, "POST", &cf_base(cfg), Some(json!({ "hostname": hostname, "ssl": cf_ssl() }))).await?)
}

/// `hostnames.refresh(id)`: ask Cloudflare to validate again now.
pub(super) async fn cf_refresh(cfg: &CfConfig, id: &str) -> Result<CustomHostname, CfError> {
    cf_one(cf_call(cfg, "PATCH", &format!("{}/{}", cf_base(cfg), enc(id)), Some(json!({ "ssl": cf_ssl() }))).await?)
}

/// `hostnames.remove(id)`.
#[allow(dead_code)]
pub(super) async fn cf_remove(cfg: &CfConfig, id: &str) -> Result<(), CfError> {
    cf_call(cfg, "DELETE", &format!("{}/{}", cf_base(cfg), enc(id)), None).await.map(|_| ())
}

// ---- DNS lookups against DOMAIN_DNS_SERVER -----------------------------------------------------------

/// `normHost`.
pub(super) fn norm_host(h: &str) -> String {
    let h = h.trim().to_lowercase();
    h.strip_suffix('.').map(str::to_string).unwrap_or(h)
}

/// `normTxt`: trimmed, one leading and one trailing quote dropped.
fn norm_txt(v: &str) -> String {
    let v = v.trim();
    let v = v.strip_prefix('"').unwrap_or(v);
    v.strip_suffix('"').unwrap_or(v).to_string()
}

const CLOUDFLARE_V4: [&str; 15] = [
    "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22",
    "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
];

fn ip_to_int(ip: &str) -> Option<u64> {
    let parts: Vec<&str> = ip.split('.').collect();
    if parts.len() != 4 {
        return None;
    }
    let mut n = 0u64;
    for p in parts {
        // `Number(p)`: digits only here (the resolver gives dotted quads).
        let v: u64 = p.parse().ok().filter(|v| *v <= 255)?;
        n = n * 256 + v;
    }
    Some(n)
}

/// `isCloudflare(ip)`.
fn is_cloudflare(ip: &str) -> bool {
    CLOUDFLARE_V4.iter().any(|cidr| {
        let (base, bits) = cidr.split_once('/').unwrap_or((cidr, "32"));
        let size = 1u64 << (32 - bits.parse::<u32>().unwrap_or(32));
        match (ip_to_int(ip), ip_to_int(base)) {
            (Some(a), Some(b)) => a / size == b / size,
            _ => false,
        }
    })
}

/// One record of a DNS answer.
enum Answer {
    A(String),
    Cname(String),
    Txt(Vec<String>),
}

fn read_name(p: &[u8], mut at: usize) -> Option<(String, usize)> {
    let mut labels: Vec<String> = Vec::new();
    let mut end = None;
    for _ in 0..64 {
        let len = *p.get(at)? as usize;
        if len == 0 {
            return Some((labels.join("."), end.unwrap_or(at + 1)));
        }
        if len & 0xc0 == 0xc0 {
            let ptr = ((len & 0x3f) << 8) | *p.get(at + 1)? as usize;
            end.get_or_insert(at + 2);
            at = ptr;
            continue;
        }
        labels.push(String::from_utf8_lossy(p.get(at + 1..at + 1 + len)?).into_owned());
        at += 1 + len;
    }
    None
}

/// One question to the resolver at `server` (UDP): Some(records of `qtype`) — [] for NXDOMAIN or
/// no such record — or None when it could not be answered (timeout, other error codes), as
/// `lookup()` reads node:dns's answers.
async fn dns_ask(server: &str, name: &str, qtype: u16) -> Option<Vec<Answer>> {
    let id = (Utc::now().timestamp_subsec_nanos() & 0xffff) as u16;
    let mut q = Vec::with_capacity(64);
    q.extend_from_slice(&id.to_be_bytes());
    q.extend_from_slice(&[0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]);
    for l in name.split('.').filter(|l| !l.is_empty()) {
        q.push(l.len().min(63) as u8);
        q.extend_from_slice(&l.as_bytes()[..l.len().min(63)]);
    }
    q.push(0);
    q.extend_from_slice(&qtype.to_be_bytes());
    q.extend_from_slice(&[0, 1]);
    let ask = async {
        let sock = tokio::net::UdpSocket::bind("0.0.0.0:0").await.ok()?;
        sock.connect(server).await.ok()?;
        sock.send(&q).await.ok()?;
        let mut buf = vec![0u8; 4096];
        loop {
            let n = sock.recv(&mut buf).await.ok()?;
            if n >= 12 && buf[0..2] == id.to_be_bytes() {
                buf.truncate(n);
                return Some(buf);
            }
        }
    };
    let p = tokio::time::timeout(Duration::from_millis(5_000), ask).await.ok()??;
    let rcode = p[3] & 0x0f;
    if rcode == 3 {
        return Some(vec![]);
    }
    if rcode != 0 {
        return None;
    }
    let qd = u16::from_be_bytes([p[4], p[5]]) as usize;
    let an = u16::from_be_bytes([p[6], p[7]]) as usize;
    let mut at = 12;
    for _ in 0..qd {
        at = read_name(&p, at)?.1 + 4;
    }
    let mut out = Vec::new();
    for _ in 0..an {
        let (_, next) = read_name(&p, at)?;
        let ty = u16::from_be_bytes([*p.get(next)?, *p.get(next + 1)?]);
        let len = u16::from_be_bytes([*p.get(next + 8)?, *p.get(next + 9)?]) as usize;
        let data = next + 10;
        let rdata = p.get(data..data + len)?;
        if ty == qtype {
            match ty {
                1 if len == 4 => out.push(Answer::A(format!("{}.{}.{}.{}", rdata[0], rdata[1], rdata[2], rdata[3]))),
                5 => out.push(Answer::Cname(read_name(&p, data)?.0)),
                16 => {
                    let mut chunks = Vec::new();
                    let mut i = 0;
                    while i < rdata.len() {
                        let l = rdata[i] as usize;
                        chunks.push(String::from_utf8_lossy(rdata.get(i + 1..i + 1 + l)?).into_owned());
                        i += 1 + l;
                    }
                    out.push(Answer::Txt(chunks));
                }
                _ => {}
            }
        }
        at = data + len;
    }
    Some(out)
}

async fn resolve4(server: &str, name: &str) -> Option<Vec<String>> {
    Some(dns_ask(server, name, 1).await?.into_iter().filter_map(|a| if let Answer::A(s) = a { Some(s) } else { None }).collect())
}
async fn resolve_cname(server: &str, name: &str) -> Option<Vec<String>> {
    Some(dns_ask(server, name, 5).await?.into_iter().filter_map(|a| if let Answer::Cname(s) = a { Some(s) } else { None }).collect())
}
async fn resolve_txt(server: &str, name: &str) -> Option<Vec<Vec<String>>> {
    Some(dns_ask(server, name, 16).await?.into_iter().filter_map(|a| if let Answer::Txt(s) = a { Some(s) } else { None }).collect())
}

// ---- the Cloudflare provider, subdomains (cloudflare-provider.ts) -----------------------------------

/// `DOMAIN_HELD_ERROR`.
pub(super) const DOMAIN_HELD_ERROR: &str = "This domain is still connected to another host. Remove it from your old store or website host, wait a few minutes, then press Verify connection.";

const ACTIVE: [&str; 2] = ["active", "active_redeploying"];
const HELD: [&str; 3] = ["blocked", "pending_blocked", "test_blocked"];
const SSL_STOPPED: [&str; 7] = ["initializing_timed_out", "validation_timed_out", "issuance_timed_out", "deployment_timed_out", "expired", "inactive", "deleted"];

fn is_held(h: &CustomHostname) -> bool {
    let re = regex::Regex::new(r"(?i)\bheld zone\b").expect("re");
    HELD.contains(&h.status.as_str()) || h.verification_errors.iter().any(|e| re.is_match(e))
}

fn caa_blocked(h: &CustomHostname) -> bool {
    let re = regex::Regex::new(r"(?i)\bcaa").expect("re");
    h.ssl_validation_errors.iter().any(|e| re.is_match(e))
}

/// `relativeTo(host, name)`.
fn relative_to(host: &str, name: &str) -> String {
    let apex = apex_of(host);
    let clean = norm_host(name);
    match clean.strip_suffix(&format!(".{apex}")) {
        Some(rest) => rest.to_string(),
        None => clean,
    }
}

/// `edgeRecordsFor(h, host)`: the TXT records Cloudflare still wants.
fn edge_records_for(h: &CustomHostname, host: &str) -> Value {
    let mut wanted: Vec<CfTxt> = Vec::new();
    if !ACTIVE.contains(&h.status.as_str()) {
        if let Some(o) = &h.ownership {
            wanted.push(o.clone());
        }
    }
    if h.ssl_status != "active" {
        wanted.extend(h.ssl_txt.iter().cloned());
    }
    Value::Array(wanted.iter().map(|t| json!({ "type": "TXT", "name": relative_to(host, &t.name), "value": t.value, "purpose": "verification" })).collect())
}

/// `createHostname`: a create that loses a race finds the winner's.
async fn create_hostname(cfg: &CfConfig, host: &str) -> Result<CustomHostname, CfError> {
    match cf_create(cfg, host).await {
        Ok(h) => Ok(h),
        Err(e) if e.refused() => match cf_find(cfg, host).await? {
            Some(h) => Ok(h),
            None => Err(e),
        },
        Err(e) => Err(e),
    }
}

/// `released(h)`: a held hostname is asked again; a failed ask keeps it.
async fn released(cfg: &CfConfig, h: CustomHostname) -> CustomHostname {
    if !is_held(&h) {
        return h;
    }
    match cf_refresh(cfg, &h.id).await {
        Ok(x) => x,
        Err(_) => h,
    }
}

/// `checkSubdomain(input, host)` of the Cloudflare provider; `host` is `normHost(hostname)`.
async fn cf_check_subdomain(cfg: &CfConfig, server: &str, input: &CheckInput, host: &str) -> Check {
    // `keep(error, edgeRecords = previous)`: None takes the previous edge records.
    let keep = |error: String, edge: Option<Option<Value>>| Check {
        dns: input.prev_dns,
        ssl: input.prev_ssl.clone(),
        error: Some(error),
        edge: edge.unwrap_or_else(|| input.prev_edge.clone()),
    };
    let unreachable = format!("We could not check {host} with Cloudflare just now. We will try again in a few minutes.");
    let held_check = |h: &CustomHostname| Check { dns: "misconfigured", ssl: "failed".into(), error: Some(DOMAIN_HELD_ERROR.into()), edge: Some(edge_records_for(h, host)) };

    let mut hostname = match cf_find(cfg, host).await {
        Ok(h) => h,
        Err(_) => return keep(unreachable, None),
    };
    if let Some(h) = hostname.take() {
        let h = released(cfg, h).await;
        if is_held(&h) {
            return held_check(&h);
        }
        hostname = Some(h);
    }

    let txt = input.expected.iter().find(|r| r.verification);
    let routing = input.expected.iter().find(|r| !r.verification);
    let txt_name = format!("_waimers-verify.{host}");
    let (a, cname, txt_raw) = tokio::join!(resolve4(server, host), resolve_cname(server, host), async {
        if txt.is_some() {
            resolve_txt(server, &txt_name).await
        } else {
            Some(vec![])
        }
    });
    let (Some(a), Some(cname), Some(txt_raw)) = (a, cname, txt_raw) else {
        return keep(format!("We could not look up {host} just now. We will try again in a few minutes."), hostname.as_ref().map(|h| Some(edge_records_for(h, host))));
    };
    // `readDns`.
    let txt_values: Vec<String> = txt_raw.iter().map(|c| norm_txt(&c.concat())).collect();
    let cnames: Vec<String> = cname.iter().map(|c| norm_host(c)).collect();
    let points_here = routing.is_some_and(|r| cnames.contains(&norm_host(&r.value)));
    let hidden = !points_here && cname.is_empty() && !a.is_empty() && a.iter().all(|ip| is_cloudflare(ip));
    let txt_ok = txt.is_none_or(|t| txt_values.contains(&norm_txt(&t.value)));
    let txt_wrong = txt.is_some() && !txt_ok && !txt_values.is_empty();
    let direct = cname.is_empty() && !a.is_empty() && !hidden;
    let elsewhere = if points_here {
        None
    } else if direct {
        Some(a.join(", "))
    } else {
        cnames.first().cloned()
    };

    if hostname.is_none() && txt_ok {
        match create_hostname(cfg, host).await {
            Ok(h) => {
                let h = released(cfg, h).await;
                if is_held(&h) {
                    return held_check(&h);
                }
                hostname = Some(h);
            }
            Err(e) => {
                return keep(
                    if e.refused() {
                        format!("Cloudflare did not accept {host}. If it is still connected to another host, remove it there, then press Verify connection. If that does not help, contact support.")
                    } else {
                        unreachable
                    },
                    None,
                )
            }
        }
    }
    let edge = match &hostname {
        Some(h) => Some(edge_records_for(h, host)),
        None => input.prev_edge.clone(),
    };

    let mut problems: Vec<String> = Vec::new();
    if let (Some(e), Some(r)) = (&elsewhere, routing) {
        problems.push(format!("{host} points at {e}. Change it to a CNAME record with the value {}.", r.value));
    }
    if let (true, Some(t)) = (txt_wrong, txt) {
        problems.push(format!("The TXT record {} has a different value. Change it to {}.", t.name, t.value));
    }
    if !problems.is_empty() {
        return Check { dns: "misconfigured", ssl: "pending".into(), error: Some(problems.join(" ")), edge };
    }

    let mut missing: Vec<String> = Vec::new();
    if let (false, false, Some(r)) = (points_here, hidden, routing) {
        missing.push(format!("We have not found the {} record for {host} yet.", r.ty));
    }
    if let (false, Some(t)) = (txt_ok, txt) {
        missing.push(format!("We have not found the TXT record {} yet.", t.name));
    }
    let Some(mut current) = hostname.filter(|_| missing.is_empty()) else {
        return Check { dns: "pending", ssl: "pending".into(), error: Some(missing.join(" ")), edge };
    };

    if !ACTIVE.contains(&current.status.as_str()) || SSL_STOPPED.contains(&current.ssl_status.as_str()) {
        current = match cf_refresh(cfg, &current.id).await {
            Ok(h) => h,
            Err(_) => return keep(unreachable, Some(edge)),
        };
    }
    if is_held(&current) {
        return held_check(&current);
    }
    if !ACTIVE.contains(&current.status.as_str()) {
        return Check {
            dns: "pending",
            ssl: "pending".into(),
            error: Some(format!("Your records look right. We are waiting for Cloudflare to confirm {host}. This usually takes a few minutes.")),
            edge: Some(edge_records_for(&current, host)),
        };
    }
    let mut notes: Vec<String> = Vec::new();
    if caa_blocked(&current) {
        notes.push(format!("A CAA record on {} is stopping the free certificate. Remove it, or allow Cloudflare's certificate authorities.", apex_of(host)));
    }
    if hidden {
        notes.push(format!("{host} goes through your own Cloudflare account, so we confirmed it with your TXT record."));
    }
    Check {
        dns: "verified",
        ssl: if current.ssl_status == "active" && input.route_ready { "active" } else { "issuing" }.into(),
        error: if notes.is_empty() { None } else { Some(notes.join(" ")) },
        edge: Some(edge_records_for(&current, host)),
    }
}

// ---- domains.* procedures ---------------------------------------------------------------------------

fn id_of(input: &Value) -> R<String> {
    input["id"].as_str().map(str::to_string).ok_or_else(|| hand_back("id"))
}

/// `domains.connect`.
pub async fn domains_connect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_domains_connect"), &i)?;
    let hostname = input["hostname"].as_str().ok_or_else(|| hand_back("hostname"))?.to_string();
    let out = V::A(connect_domain(ctx, &hostname, input["redirectToPrimary"].as_bool(), input["includeWwwTwin"].as_bool()).await?);
    record_change(ctx, "domains.connect", &i, &out).await;
    Ok(out)
}

/// `domains.verify`.
pub async fn domains_verify(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_domains_verify"), &i)?;
    let d = verify_domain(ctx, &id_of(&input)?).await?;
    // `toDomainView(d, t)`: the env was read before the check.
    let out = view(&d, &domain_env_full()?)?;
    record_change(ctx, "domains.verify", &i, &out).await;
    Ok(out)
}

/// `domains.retryCertificate`.
pub async fn domains_retry_certificate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_domains_retry"), &i)?;
    let env = domain_env_full()?;
    let d = request_certificate_retry(ctx, &id_of(&input)?).await?;
    let out = view(&d, &env)?;
    record_change(ctx, "domains.retryCertificate", &i, &out).await;
    Ok(out)
}

/// `domains.setPrimary`.
pub async fn domains_set_primary(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_domains_primary"), &i)?;
    let env = domain_env_full()?;
    let d = set_primary_domain(ctx, &id_of(&input)?, env.t.2).await?;
    let out = view(&d, &env)?;
    record_change(ctx, "domains.setPrimary", &i, &out).await;
    Ok(out)
}

/// `domains.setRedirect`.
pub async fn domains_set_redirect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_domains_redirect"), &i)?;
    let redirect = input["redirectToPrimary"].as_bool().ok_or_else(|| hand_back("redirectToPrimary"))?;
    let d = set_domain_redirect(ctx, &id_of(&input)?, redirect).await?;
    let out = view(&d, &domain_env_full()?)?;
    record_change(ctx, "domains.setRedirect", &i, &out).await;
    Ok(out)
}

/// `domains.remove`.
pub async fn domains_remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_domains_remove"), &i)?;
    let removed = remove_domain(ctx, &id_of(&input)?).await?;
    let out = V::obj().set("removed", removed).build();
    record_change(ctx, "domains.remove", &i, &out).await;
    Ok(out)
}

// ---- affiliates.portalDomain.* (portal.ts + affiliates-portal-domain.ts) ------------------------------

/// The grant `can(permission, () => [also])` adds: missing (TS's FORBIDDEN) or held for approval
/// (TS queues) hands back before anything is read.
fn also_needs(ctx: &Ctx<'_>, p: &str) -> R<()> {
    if !ctx.scope.can(p) || ctx.scope.must_ask(p) {
        return Err(hand_back(format!("{p}: the also-needed grant is missing or held for approval (TS answers)")));
    }
    Ok(())
}

/// `portalState(context)`: the card's answer and the portal row's id.
pub(super) struct PortalState {
    pub out: V,
    pub row_id: Option<uuid::Uuid>,
    pub hostname: Option<String>,
}

/// `portalState(context)`: `program(context)` (the app must be installed), then the fallback URL,
/// the `affiliate.<primary custom domain>` host and its connected row.
pub(super) async fn portal_state(ctx: &Ctx<'_>) -> R<PortalState> {
    super::kit_batch3::app_settings(ctx, "affiliates", "Install the Affiliates app first", zprog!("affiliate_settings")).await?;
    let domains = list_domains(ctx).await?;
    let primary = domains.iter().find(|d| d.is_primary);
    if primary.is_none() && domains.len() > 1 && sorts_same(&domains[0], &domains[1]) {
        return Err(hand_back("no primary and the first two domains sort the same (TS's domains[0] is not fixed)"));
    }
    let hostname = primary.filter(|p| p.kind == "custom").map(|p| format!("affiliate.{}", p.hostname.strip_prefix("www.").unwrap_or(&p.hostname)));
    let fallback = primary.or(domains.first()).map(|d| format!("https://{}/affiliate", d.hostname));
    let row = hostname.as_ref().and_then(|h| domains.iter().find(|d| &d.hostname == h));
    let domain = match row {
        Some(r) => view(r, &domain_env_full()?)?,
        None => V::Null,
    };
    Ok(PortalState {
        out: V::obj().set("fallbackUrl", fallback).set("hostname", hostname.clone()).set("domain", domain).build(),
        row_id: row.map(|r| r.id),
        hostname,
    })
}

/// `portalRow(context)`: the portal row's id, or NOT_FOUND.
async fn portal_row(ctx: &Ctx<'_>) -> R<uuid::Uuid> {
    portal_state(ctx).await?.row_id.ok_or_else(|| Out::Err(RpcError::new("NOT_FOUND", 404, "The portal address is not connected")))
}

/// `affiliates.portalDomain.get`.
pub async fn portal_get(ctx: &Ctx<'_>, _i: In) -> R<V> {
    also_needs(ctx, "settings.read")?;
    Ok(portal_state(ctx).await?.out)
}

/// `affiliates.portalDomain.connect`: `affiliate.<primary domain>`, not primary, serves itself, no twin.
pub async fn portal_connect(ctx: &Ctx<'_>, i: In) -> R<V> {
    also_needs(ctx, "settings.manage")?;
    let state = portal_state(ctx).await?;
    let Some(hostname) = state.hostname.clone() else {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Connect your own domain and make it primary first")));
    };
    let out = if state.row_id.is_some() {
        state.out
    } else {
        connect_domain(ctx, &hostname, Some(false), Some(false)).await?;
        portal_state(ctx).await?.out
    };
    record_change(ctx, "affiliates.portalDomain.connect", &i, &out).await;
    Ok(out)
}

/// `affiliates.portalDomain.verify`.
pub async fn portal_verify(ctx: &Ctx<'_>, i: In) -> R<V> {
    also_needs(ctx, "settings.manage")?;
    let id = portal_row(ctx).await?;
    verify_domain(ctx, &id.to_string()).await?;
    let out = portal_state(ctx).await?.out;
    record_change(ctx, "affiliates.portalDomain.verify", &i, &out).await;
    Ok(out)
}

/// `affiliates.portalDomain.remove`.
pub async fn portal_remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    also_needs(ctx, "settings.manage")?;
    let id = portal_row(ctx).await?;
    remove_domain(ctx, &id.to_string()).await?;
    let out = portal_state(ctx).await?.out;
    record_change(ctx, "affiliates.portalDomain.remove", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hostnames_like_ts() {
        let ok = |s: &str| normalise_hostname(s).ok().and_then(|r| r.ok());
        let err = |s: &str| normalise_hostname(s).ok().and_then(|r| r.err());
        assert_eq!(ok("https://WWW.Brand.in/path?x=1").as_deref(), Some("www.brand.in"));
        assert_eq!(ok("brand.co.in.").as_deref(), Some("brand.co.in"));
        assert_eq!(err(""), Some("Enter a domain, like yourstore.in"));
        assert_eq!(err("1.2.3.4"), Some("Enter a domain name, not an IP address"));
        assert_eq!(err("localhost"), Some("Include the ending, like .in or .com"));
        assert_eq!(err("bad_name.com"), Some("Domains can only use letters, numbers and hyphens"));
        assert_eq!(err("brand.c0m"), Some("Include the ending, like .in or .com"));
        assert_eq!(www_counterpart("brand.co.in").as_deref(), Some("www.brand.co.in"));
        assert_eq!(www_counterpart("www.brand.in").as_deref(), Some("brand.in"));
        assert_eq!(www_counterpart("shop.brand.in"), None);
        assert!(is_cloudflare("104.16.1.1") && !is_cloudflare("198.51.100.7"));
        assert_eq!(relative_to("www.brand.in", "_cf-custom-hostname.www.brand.in."), "_cf-custom-hostname.www");
    }
}
