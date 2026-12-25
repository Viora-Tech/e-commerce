//! The Chatwoot app (`chatwoot.*`; packages/plugin-chatwoot/src/{settings,client,server,contact}.ts
//! and packages/api/src/services/chatwoot.service.ts): the settings form with its view, the
//! connection test, and the conversations panel on a customer or an order. Chatwoot sits at the
//! merchant's address: calls go through `outside::merchant_send` (safe fetch unless the origin is
//! in `CHATWOOT_TRUSTED_ORIGINS`).
use super::outside;
use super::zparse::parse_or;
use super::{query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, TimeZone, Utc};
use serde_json::{json, Value};

const ID: &str = "chatwoot";
const CLOUD: &str = "https://app.chatwoot.com";
const CLOUD_HOSTS: [&str; 3] = ["chatwoot.com", "www.chatwoot.com", "app.chatwoot.com"];
const MAX_BYTES: u64 = 4_000_000;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad_request(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn is_account_id(v: &str) -> bool {
    (1..=12).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_digit())
}

fn is_website_token(v: &str) -> bool {
    (8..=64).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `normaliseChatwootUrl`; non-ASCII text hands back (IDNA).
fn normalise(input: &str) -> R<Option<String>> {
    let value = super::mo_values::js_trim(input);
    if value.is_empty() {
        return Ok(None);
    }
    if !value.is_ascii() {
        return Err(hand_back("chatwoot address with non-ASCII text"));
    }
    let has_scheme = regex::Regex::new(r"(?i)^[a-z][a-z0-9+.-]*:").expect("scheme re").is_match(value);
    let text = if has_scheme { value.to_string() } else { format!("https://{value}") };
    let Ok(url) = url::Url::parse(&text) else { return Ok(None) };
    if url.scheme() != "https" && url.scheme() != "http" {
        return Ok(None);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Ok(None);
    }
    if CLOUD_HOSTS.contains(&url.host_str().unwrap_or("")) {
        return Ok(Some(CLOUD.into()));
    }
    let re = regex::Regex::new(r"/(app|packs|widget|api)(/.*)?$").expect("path re");
    let path = re.replace(url.path(), "").to_string();
    Ok(Some(format!("{}{}", url.origin().ascii_serialization(), path.trim_end_matches('/'))))
}

/// `accountIdFromUrl`.
fn account_from_url(input: &str) -> Option<String> {
    regex::Regex::new(r"/app/accounts/(\d+)").expect("acct re").captures(input).map(|c| c[1].to_string())
}

fn dashboard(base: &str, account: &str) -> String {
    format!("{base}/app/accounts/{account}/dashboard")
}

/// `chatwootSettingsView`.
fn view(st: &Value) -> R<Value> {
    let base = normalise(s(st, "baseUrl"))?;
    let chat = base.is_some() && is_website_token(s(st, "websiteToken"));
    let identify = st.get("identifyShoppers").and_then(Value::as_bool).unwrap_or(true);
    let api = base.is_some() && is_account_id(s(st, "accountId")) && !s(st, "apiToken").is_empty();
    Ok(json!({
        "baseUrl": s(st, "baseUrl"),
        "accountId": s(st, "accountId"),
        "websiteToken": s(st, "websiteToken"),
        "hasApiToken": !s(st, "apiToken").is_empty(),
        "hasHmacToken": !s(st, "hmacToken").is_empty(),
        "consent": st["consent"],
        "identifyShoppers": st["identifyShoppers"],
        "syncContacts": st["syncContacts"],
        "cloud": base.as_deref() == Some(CLOUD),
        "chat": chat,
        "identifying": chat && identify && !s(st, "hmacToken").is_empty(),
        "api": api,
        "dashboardUrl": match &base {
            Some(b) if is_account_id(s(st, "accountId")) => json!(dashboard(b, s(st, "accountId"))),
            _ => Value::Null,
        },
    }))
}

fn parse_settings(raw: &Value) -> R<Value> {
    let raw = if raw.is_null() { json!({}) } else { raw.clone() };
    parse_or(zprog!("chatwoot_settings"), &raw, &json!({})).map_err(hand_back)
}

/// `loadChatwootSettings`: installed and the parsed settings.
async fn load(ctx: &Ctx<'_>) -> R<(bool, Value)> {
    let (installed, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    Ok((installed, parse_settings(&raw)?))
}

/// `requireInstalled` + the settings.
async fn settings(ctx: &Ctx<'_>) -> R<Value> {
    let (installed, st) = load(ctx).await?;
    if !installed {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install the Chatwoot app first")));
    }
    Ok(st)
}

/// `chatwoot.settings.get`.
pub async fn settings_get(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::J(view(&settings(ctx).await?)?))
}

fn encrypt(ctx: &Ctx<'_>, plain: &str) -> R<Value> {
    if plain.is_empty() {
        return Ok(json!(""));
    }
    let Some(secret) = ctx.keys.current.as_deref() else { return Err(hand_back("no SETTINGS_SECRET")) };
    Ok(json!(crate::crypto::encrypt_secret(plain, secret)))
}

/// `chatwoot.settings.save` (`saveChatwootSettings`).
pub async fn settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let patch = super::kit_writes_a::parse_in(zprog!("in_chatwoot_save"), &i)?;
    let mut next = settings(ctx).await?;
    let p = |k: &str| patch.get(k).and_then(Value::as_str);
    if let Some(v) = p("baseUrl") {
        if v.is_empty() {
            next["baseUrl"] = json!("");
        } else {
            let url = normalise(v)?.ok_or_else(|| bad_request("That does not look like a web address."))?;
            next["baseUrl"] = json!(url);
            if let Some(acct) = account_from_url(v) {
                if p("accountId").map_or(true, str::is_empty) {
                    next["accountId"] = json!(acct);
                }
            }
        }
    }
    if let Some(v) = p("accountId") {
        if !v.is_empty() && !is_account_id(v) {
            return Err(bad_request("The account id is a number, like the 3 in /app/accounts/3/dashboard."));
        }
        next["accountId"] = json!(v);
    }
    if let Some(v) = p("websiteToken") {
        if !v.is_empty() && !is_website_token(v) {
            return Err(bad_request("That is not a website token. Copy it from your website inbox’s settings in Chatwoot."));
        }
        next["websiteToken"] = json!(v);
    }
    if let Some(v) = p("apiToken") {
        next["apiToken"] = encrypt(ctx, v)?;
    }
    if let Some(v) = p("hmacToken") {
        next["hmacToken"] = encrypt(ctx, v)?;
    }
    if let Some(v) = p("consent") {
        next["consent"] = json!(v);
    }
    for k in ["identifyShoppers", "syncContacts"] {
        if let Some(b) = patch.get(k).and_then(Value::as_bool) {
            next[k] = json!(b);
        }
    }
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    super::kit_writes_apps1::put_app(ctx, apps, ID, next.clone()).await?;
    let out = V::J(view(&next)?);
    super::writes::record_change(ctx, "chatwoot.settings.save", &i, &out).await;
    Ok(out)
}

// ---- the client --------------------------------------------------------------------------

/// A `ChatwootError`: its message (with any detail).
struct CwErr(String);

fn cw(code: &str, detail: Option<&str>) -> CwErr {
    let base = match code {
        "unauthorized" => "Chatwoot did not accept the API access token, or it cannot open this account. Copy the token from your Chatwoot profile settings again.",
        "not-found" => "Chatwoot has no account with that id at this address. Check the account id.",
        "invalid" => "Chatwoot refused the details we sent.",
        "rate-limited" => "Chatwoot is busy (too many requests). We will try again shortly.",
        "unreachable" => "Could not reach Chatwoot at that address. Check the address and that Chatwoot is running.",
        _ => "Chatwoot sent an answer we could not read. Check the address points at Chatwoot.",
    };
    CwErr(match detail {
        Some(d) if !d.is_empty() => format!("{base} {d}"),
        _ => base.to_string(),
    })
}

struct Api {
    base: String,
    account: String,
    token: String,
}

/// `str`: a trimmed non-empty string, else None.
fn str_of(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str).map(super::mo_values::js_trim).filter(|t| !t.is_empty()).map(str::to_string)
}

/// `int`: an integer number, or a string `Number()` reads as one. Strings other than plain
/// digits hand back (JS `Number` reads hex, exponents and blanks).
fn int_of(v: Option<&Value>) -> R<Option<i64>> {
    // TS `int`: `Number(v)` for text, then `Number.isInteger(n) ? n : null`.
    let whole = |f: f64| -> R<Option<i64>> {
        if !f.is_finite() || f.fract() != 0.0 {
            Ok(None)
        } else if f.abs() < 9.0e15 {
            Ok(Some(f as i64))
        } else {
            Err(hand_back("chatwoot id past 2^53"))
        }
    };
    match v {
        Some(Value::Number(n)) => match n.as_i64() {
            Some(x) if x.unsigned_abs() < 9_000_000_000_000_000 => Ok(Some(x)),
            _ => whole(n.as_f64().unwrap_or(f64::NAN)),
        },
        Some(Value::String(t)) => {
            // JS `Number(text)`: blank is 0, decimal text (sign, fraction, exponent) is read,
            // anything else is NaN; only the 0x/0o/0b forms are left to TS.
            let t = super::mo_values::js_trim(t);
            let lower = t.to_ascii_lowercase();
            if t.is_empty() {
                Ok(Some(0))
            } else if regex::Regex::new(r"^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$").expect("num re").is_match(&lower) {
                whole(lower.parse::<f64>().unwrap_or(f64::NAN))
            } else if lower.len() > 2 && ["0x", "0o", "0b"].iter().any(|p| lower.starts_with(p)) {
                Err(hand_back("chatwoot id in hex, octal or binary text"))
            } else {
                Ok(None)
            }
        }
        _ => Ok(None),
    }
}

fn unwrap_payload(v: Value) -> Value {
    match v {
        Value::Object(mut m) if m.contains_key("payload") => m.remove("payload").unwrap_or(Value::Null),
        other => other,
    }
}

impl Api {
    /// `send`: Ok(parsed answer, null when empty) or the Chatwoot error.
    async fn send(&self, path: &str, query: &[(&str, &str)]) -> Result<Value, CwErr> {
        let mut url = url::Url::parse(&format!("{}{path}", self.base)).map_err(|_| cw("unreachable", None))?;
        if !query.is_empty() {
            let mut q = url.query_pairs_mut();
            for (k, v) in query {
                q.append_pair(k, v);
            }
        }
        let headers = [("accept", "application/json".to_string()), ("api_access_token", self.token.clone())];
        let f = outside::merchant_send("GET", url.as_str(), None, &headers, "CHATWOOT_TRUSTED_ORIGINS", 15_000).await.map_err(|_| cw("unreachable", None))?;
        let status = f.status;
        match status {
            401 | 403 => return Err(cw("unauthorized", None)),
            404 => return Err(cw("not-found", None)),
            429 => return Err(cw("rate-limited", None)),
            _ => {}
        }
        let ok = (200..300).contains(&status);
        let bytes = if status == 204 { Some(vec![]) } else { outside::read_capped(f, MAX_BYTES).await };
        let Some(bytes) = bytes else { return Err(cw("bad-response", None)) };
        let parsed = if bytes.is_empty() {
            Value::Null
        } else {
            outside::json_of(&bytes).ok_or_else(|| cw(if ok { "bad-response" } else { "unreachable" }, None))?
        };
        if status == 422 || status == 400 {
            let detail = if parsed.is_object() { str_of(parsed.get("message")) } else { None };
            return Err(cw("invalid", detail.as_deref()));
        }
        if !ok {
            return Err(cw(if status >= 500 { "unreachable" } else { "bad-response" }, None));
        }
        Ok(parsed)
    }

    fn account_path(&self) -> String {
        format!("/api/v1/accounts/{}", self.account)
    }

    fn link(&self, rest: &str) -> String {
        format!("{}/app/accounts/{}/{rest}", self.base, self.account)
    }
}

/// `chatwootApi`: None when the address, account id or a readable token is missing.
fn api_for(ctx: &Ctx<'_>, st: &Value) -> R<Option<Api>> {
    let base = normalise(s(st, "baseUrl"))?;
    let blob = s(st, "apiToken");
    let token = if blob.is_empty() {
        None
    } else {
        let Some(cur) = ctx.keys.current.clone() else { return Err(hand_back("no SETTINGS_SECRET")) };
        let ring = crate::crypto::Keyring { current: Some(cur), previous: vec![] };
        crate::crypto::decrypt_secret(blob, &ring).map_err(hand_back)?
    };
    Ok(match (base, token) {
        (Some(base), Some(token)) if is_account_id(s(st, "accountId")) => Some(Api { base, account: s(st, "accountId").to_string(), token }),
        _ => None,
    })
}

/// `chatwoot.settings.test` (`testChatwoot`): the agent's name and the matching website inbox.
pub async fn settings_test(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let st = settings(ctx).await?;
    let Some(api) = api_for(ctx, &st)? else { return Err(bad_request("Add the Chatwoot address, account id and API access token first.")) };
    let profile = api.send("/api/v1/profile", &[]).await.map_err(|e| bad_request(e.0))?;
    if !profile.is_object() {
        return Err(bad_request(cw("bad-response", None).0));
    }
    let name = str_of(profile.get("name")).or_else(|| str_of(profile.get("email"))).unwrap_or_default();
    let mut ids: Vec<String> = vec![];
    for a in profile.get("accounts").and_then(Value::as_array).cloned().unwrap_or_default() {
        if a.is_object() {
            if let Some(n) = int_of(a.get("id"))? {
                ids.push(match a.get("id") {
                    Some(Value::String(t)) => t.clone(),
                    _ => n.to_string(),
                });
            }
        }
    }
    let account = s(&st, "accountId");
    if !ids.is_empty() && !ids.iter().any(|x| x == account) {
        return Err(bad_request(format!("This token cannot open account {account}. It can open: {}.", ids.join(", "))));
    }
    let list = unwrap_payload(api.send(&format!("{}/inboxes", api.account_path()), &[]).await.map_err(|e| bad_request(e.0))?);
    let Some(list) = list.as_array() else { return Err(bad_request(cw("bad-response", None).0)) };
    let mut inboxes: Vec<(String, Option<String>)> = vec![];
    for raw in list {
        if raw.is_object() && int_of(raw.get("id"))?.is_some() {
            inboxes.push((str_of(raw.get("name")).unwrap_or_default(), str_of(raw.get("website_token"))));
        }
    }
    let token = s(&st, "websiteToken");
    let inbox = if token.is_empty() { None } else { inboxes.iter().find(|(_, t)| t.as_deref() == Some(token)) };
    if !token.is_empty() && inbox.is_none() {
        return Err(bad_request("No website inbox in this account has that website token."));
    }
    Ok(V::J(json!({ "agent": name, "inbox": inbox.map(|(n, _)| n.clone()) })))
}

// ---- conversations -----------------------------------------------------------------------

struct Who {
    id: String,
    email: Option<String>,
    phone: Option<String>,
}

fn strip_phone(p: &str) -> String {
    p.chars().filter(|c| !(c.is_whitespace() || *c == '\u{feff}' || *c == '-')).collect()
}

/// `loadCustomerFacts`, the parts the panel uses: id, email and the decrypted phone.
async fn customer_who(ctx: &Ctx<'_>, id: uuid::Uuid) -> R<Option<Who>> {
    let row = query_opt_c(ctx, r#"select "id", "email", "phone", "anonymised_at" is not null from "customer" where "customer"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else { return Ok(None) };
    if row.get::<_, bool>(3) {
        return Ok(None);
    }
    let phone = crate::crypto::decrypt_phone(row.get(2), ctx.keys).map_err(hand_back)?;
    Ok(Some(Who { id: row.get::<_, uuid::Uuid>(0).to_string(), email: row.get(1), phone }))
}

/// `orderContactOf`.
async fn order_who(ctx: &Ctx<'_>, id: uuid::Uuid) -> R<Option<Who>> {
    let row = query_opt_c(ctx, r#"select "customer_id", "email" from "order" where "order"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else { return Ok(None) };
    if let Some(cid) = row.get::<_, Option<uuid::Uuid>>(0) {
        if let Some(w) = customer_who(ctx, cid).await? {
            return Ok(Some(w));
        }
    }
    let email: Option<String> = row.get(1);
    Ok(email.filter(|e| !e.is_empty()).map(|e| Who { id: String::new(), email: Some(e), phone: None }))
}

struct Contact {
    id: i64,
    identifier: Option<String>,
    email: Option<String>,
    phone: Option<String>,
}

/// `toContact`.
fn to_contact(raw: &Value) -> R<Option<Contact>> {
    let body = match raw.get("contact") {
        Some(c) if raw.is_object() && c.is_object() => c,
        _ => raw,
    };
    if !body.is_object() {
        return Ok(None);
    }
    let Some(id) = int_of(body.get("id"))? else { return Ok(None) };
    Ok(Some(Contact { id, identifier: str_of(body.get("identifier")), email: str_of(body.get("email")), phone: str_of(body.get("phone_number")) }))
}

/// `pickContact`.
fn pick(contacts: Vec<Contact>, who: &Who) -> Option<Contact> {
    let mut contacts = contacts;
    if let Some(n) = contacts.iter().position(|c| c.identifier.as_deref() == Some(who.id.as_str())) {
        return Some(contacts.swap_remove(n));
    }
    let free: Vec<Contact> = contacts.into_iter().filter(|c| c.identifier.is_none()).collect();
    let email = who.email.as_deref().filter(|e| !e.is_empty()).map(str::to_lowercase);
    let by_email = email.as_ref().and_then(|e| free.iter().position(|c| c.email.as_ref().map(|x| x.to_lowercase()).as_ref() == Some(e)));
    let phone = who.phone.as_deref().map(strip_phone).filter(|p| !p.is_empty());
    let by_phone = phone.as_ref().and_then(|p| free.iter().position(|c| c.phone.as_ref() == Some(p)));
    let mut free = free;
    by_email.or(by_phone).map(|n| free.swap_remove(n))
}

/// `toDate`: Ok(None) where JS gives null; date text chrono cannot read hands back.
fn to_date(v: Option<&Value>) -> R<Option<DateTime<Utc>>> {
    Ok(match v {
        Some(Value::Number(n)) => match n.as_f64() {
            Some(x) if x > 0.0 => {
                let ms = if x < 1e12 { x * 1000.0 } else { x };
                if ms.fract() != 0.0 {
                    return Err(hand_back("chatwoot date with a fraction of a millisecond"));
                }
                Utc.timestamp_millis_opt(ms as i64).single()
            }
            _ => None,
        },
        Some(Value::String(t)) if !t.is_empty() => match DateTime::parse_from_rfc3339(t) {
            Ok(d) => Some(d.with_timezone(&Utc)),
            Err(_) => return Err(hand_back("chatwoot date text JS reads its own way")),
        },
        _ => None,
    })
}

/// `toConversation` + `url`: (sort key, the answer's object).
fn to_conversation(api: &Api, raw: &Value) -> R<Option<(i64, V)>> {
    if !raw.is_object() {
        return Ok(None);
    }
    let display = int_of(raw.get("display_id"))?;
    let Some(id) = int_of(raw.get("id"))?.or(display) else { return Ok(None) };
    let id = display.unwrap_or(id);
    let messages = raw.get("messages").and_then(Value::as_array).cloned().unwrap_or_default();
    let text = messages.iter().rev().find_map(|m| if m.is_object() { str_of(m.get("content")) } else { None });
    let preview = text.map(|t| {
        let units: Vec<u16> = t.encode_utf16().collect();
        if units.len() > 140 { format!("{}…", String::from_utf16_lossy(&units[..139])) } else { t }
    });
    let status = match raw.get("status").and_then(Value::as_str) {
        Some(x @ ("open" | "pending" | "snoozed" | "resolved")) => x.to_string(),
        _ => "open".to_string(),
    };
    let at = match to_date(raw.get("last_activity_at"))? {
        Some(d) => Some(d),
        None => match to_date(raw.get("timestamp"))? {
            Some(d) => Some(d),
            None => to_date(raw.get("created_at"))?,
        },
    };
    let opt_i = |x: Option<i64>| x.map(V::I).unwrap_or(V::Null);
    let obj = V::O(vec![
        ("id".into(), V::I(id)),
        ("status".into(), V::S(status)),
        ("inboxId".into(), opt_i(int_of(raw.get("inbox_id"))?)),
        ("unreadCount".into(), V::I(int_of(raw.get("unread_count"))?.unwrap_or(0))),
        ("lastActivityAt".into(), at.map(V::Date).unwrap_or(V::Null)),
        ("preview".into(), preview.map(V::S).unwrap_or(V::Null)),
        ("url".into(), V::S(api.link(&format!("conversations/{id}")))),
    ]);
    Ok(Some((at.map(|d| d.timestamp_millis()).unwrap_or(0), obj)))
}

/// `chatwootConversationsFor`: the answer, or Err(Chatwoot message) for the error state.
async fn conversations_for(api: &Api, who: &Who) -> R<Result<V, String>> {
    let mut queries: Vec<String> = vec![];
    for q in [Some(who.id.clone()), who.email.clone(), who.phone.as_deref().map(strip_phone)].into_iter().flatten() {
        if !q.is_empty() && !queries.contains(&q) {
            queries.push(q);
        }
    }
    let mut found = None;
    for q in &queries {
        let list = match api.send(&format!("{}/contacts/search", api.account_path()), &[("q", q), ("page", "1")]).await {
            Ok(v) => unwrap_payload(v),
            Err(e) => return Ok(Err(e.0)),
        };
        let Some(list) = list.as_array() else { return Ok(Err(cw("bad-response", None).0)) };
        let mut contacts = vec![];
        for raw in list {
            if let Some(c) = to_contact(raw)? {
                contacts.push(c);
            }
        }
        if let Some(c) = pick(contacts, who) {
            found = Some(c);
            break;
        }
    }
    let Some(contact) = found else {
        return Ok(Ok(V::O(vec![("state".into(), V::S("no-contact".into())), ("dashboardUrl".into(), V::S(api.link("dashboard")))])));
    };
    let list = match api.send(&format!("{}/contacts/{}/conversations", api.account_path(), contact.id), &[]).await {
        Ok(v) => unwrap_payload(v),
        Err(e) => return Ok(Err(e.0)),
    };
    let Some(list) = list.as_array() else { return Ok(Err(cw("bad-response", None).0)) };
    let mut convs = vec![];
    for raw in list {
        if let Some(c) = to_conversation(api, raw)? {
            convs.push(c);
        }
    }
    convs.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(Ok(V::O(vec![
        ("state".into(), V::S("ready".into())),
        ("contactUrl".into(), V::S(api.link(&format!("contacts/{}", contact.id)))),
        ("conversations".into(), V::A(convs.into_iter().take(10).map(|c| c.1).collect())),
    ])))
}

fn state(k: &str) -> V {
    V::O(vec![("state".into(), V::S(k.into()))])
}

async fn panel(ctx: &Ctx<'_>, who: impl std::future::Future<Output = R<Option<Who>>>) -> R<V> {
    let (installed, st) = load(ctx).await?;
    if !installed {
        return Ok(state("not-installed"));
    }
    let Some(api) = api_for(ctx, &st)? else { return Ok(state("not-connected")) };
    let Some(who) = who.await? else {
        return Ok(V::O(vec![("state".into(), V::S("no-contact".into())), ("dashboardUrl".into(), V::S(api.link("dashboard")))]));
    };
    Ok(match conversations_for(&api, &who).await? {
        Ok(v) => v,
        Err(message) => V::O(vec![("state".into(), V::S("error".into())), ("message".into(), V::S(message))]),
    })
}

fn uuid_in(i: &In, prog: &Value, k: &str) -> R<uuid::Uuid> {
    let v = super::kit_writes_a::parse_in(prog, i)?;
    uuid::Uuid::parse_str(s(&v, k)).map_err(|_| hand_back("uuid"))
}

/// `chatwoot.conversations.customer`.
pub async fn conversations_customer(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = uuid_in(&i, zprog!("in_chatwoot_conv_customer"), "customerId")?;
    panel(ctx, customer_who(ctx, id)).await
}

/// `chatwoot.conversations.order`.
pub async fn conversations_order(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = uuid_in(&i, zprog!("in_chatwoot_conv_order"), "orderId")?;
    panel(ctx, order_who(ctx, id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn like_ts() {
        let n = |s: &str| normalise(s).ok().flatten();
        assert_eq!(n("chat.example.test/app/accounts/3/dashboard"), Some("https://chat.example.test".into()));
        assert_eq!(n("https://www.chatwoot.com/x"), Some(CLOUD.into()));
        assert_eq!(account_from_url("https://c.example.test/app/accounts/12/x"), Some("12".into()));
        assert!(is_website_token("abcDEF12_-") && !is_website_token("short"));
        assert_eq!(strip_phone("+91 98765-43210"), "+919876543210");
        let i = |v: Value| int_of(Some(&v)).ok().flatten();
        assert_eq!(i(json!("11")), Some(11));
        assert_eq!(i(json!(" 7 ")), Some(7));
        assert_eq!(i(json!("x1")), None);
        assert_eq!(i(json!("1.5")), None);
        assert_eq!(i(json!("2e1")), Some(20));
        assert_eq!(i(json!("")), Some(0));
    }
}
