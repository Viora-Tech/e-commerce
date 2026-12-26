//! The WhatsApp setup and template calls (unswept, 26 Dec): what used to hand back because it asks
//! Meta through `@commerce/notifications-whatsapp` (its `graphApi()`: graph.facebook.com/v26.0, or
//! `META_GRAPH_BASE_URL` + `/v26.0` with the `testBaseUrl` rule, which the parity sweep points at
//! its local Meta fake; Rust reads the same, `wa_graph`).
//! - `platformApps.whatsappSetup`, `platformApps.whatsappTemplates`,
//!   `platformApps.submitWhatsappTemplates` (services/whatsapp-setup.service.ts: `load`, `accessOf`,
//!   `fetchTemplateStatuses`, `postTemplate`, the template specs);
//! - `inbox.whatsappTemplates` (marketing-campaigns.service `whatsappTemplates` through
//!   `leftovers4::marketing_templates`, then `inboxTemplateFacts`);
//! - for leftovers4: `code_template_approved` (`checkoutCodeReadiness`' Meta question, raced
//!   against 5 s like TS's `waitMs`) and `marketing_list` (`WhatsappChannel.listTemplates`).
//!
//! Template specs (`whatsappTemplateSpec`) come from `SPECS_JSON`, written by the scratchpad tool
//! `wa2gen/gen.ts` (move it to tools/whatsapp_specs.ts): each message's rendered copy, examples and
//! customer name computed with a sentinel store name (U+E0F0); the store's own name goes in here and
//! the rest of the algorithm runs in Rust. The tool checks the result against TS for a list of names.
//! A store name the algorithm could treat differently (one holding all the words of a field drop
//! TS refused, `undefined`/`NaN`/`[object`, U+0130 or U+212A) hands back.
//!
//! Hands back (before any write or outside call unless said): `platformApps.completeWhatsapp`
//! (core's whatsapp-signup.ts hard-codes graph.facebook.com, so no fake can stand in on the TS side;
//! it also draws a random PIN and, for a WhatsApp Business app number, runs `syncWhatsappAppData`);
//! no `SETTINGS_SECRET`; a stored secret that does not open; an access token that is not a plain
//! header value; a WhatsApp Business Account ID that is not plain `[A-Za-z0-9_.-]`; a template list
//! answer TS would trip over with a TypeError (`whatsappTemplates` and the marketing / inbox list
//! only: those are reads, the GET is repeated by TS); a `paging.next` that is not plain ASCII.
use super::writes::record_change;
use super::{query_opt_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::sync::OnceLock;
use std::time::Duration;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("platformApps.whatsappSetup", spec("settings.read", true)),
    ("platformApps.whatsappTemplates", spec("settings.read", false)),
    ("platformApps.submitWhatsappTemplates", spec("settings.manage", true)),
    ("platformApps.completeWhatsapp", spec("settings.manage", true)),
    ("inbox.whatsappTemplates", spec("inbox.reply", false)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "platformApps.whatsappSetup" => setup(ctx, i).await,
        "platformApps.whatsappTemplates" => templates(ctx).await,
        "platformApps.submitWhatsappTemplates" => submit(ctx, i).await,
        "platformApps.completeWhatsapp" => Err(back(
            "completeWhatsapp: core's Embedded Signup client calls graph.facebook.com directly (no fake on the TS side), with a random PIN",
        )),
        "inbox.whatsappTemplates" => inbox_templates(ctx, i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

// ---- JS string helpers ----------------------------------------------------------------------------

/// JS `\s` (and what `trim()` removes).
fn js_space(c: char) -> bool {
    c != '\u{85}' && (c.is_whitespace() || c == '\u{feff}')
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(js_space)
}

/// `s.replace(/\s+/g, ' ').trim()`.
fn collapse(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_space = false;
    for c in s.chars() {
        if js_space(c) {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    js_trim(&out).to_string()
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// JS truthiness of an optional JSON value.
fn truthy(v: Option<&Value>) -> bool {
    super::meta_graph::truthy(v)
}

/// `x?.trim()` on a value TS types as a string: undefined/null stays None, a string is trimmed,
/// anything else is a TypeError (Err).
fn opt_trim(v: Option<&Value>) -> Result<Option<String>, ()> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(js_trim(s).to_string())),
        Some(_) => Err(()),
    }
}

// ---- the Graph address and one request ----------------------------------------------------------

/// `graphApi()` (notifications-whatsapp): `META_GRAPH_BASE_URL` (test only; loopback in
/// production, trailing slashes trimmed) + `/v26.0`, else graph.facebook.com.
fn wa_graph() -> String {
    match super::kit_writes_money2::test_base("META_GRAPH_BASE_URL") {
        Some(b) => format!("{b}/{}", super::meta_graph::VERSION),
        None => format!("https://graph.facebook.com/{}", super::meta_graph::VERSION),
    }
}

/// `GRAPH_TIMEOUT_MS`: each Graph call of the channel.
const GRAPH_TIMEOUT: Duration = Duration::from_millis(15_000);

enum Sent {
    /// Status and the body as `res.json().catch(() => ({}))` reads it (JSON `null` stays null).
    Got(u16, Value),
    /// The `err.message` Bun's fetch throws (or the abort timer's).
    Failed(String),
}

async fn graph_send(method: &str, url: &str, token: &str, body: Option<String>) -> Sent {
    // Bun's fetch sends `accept: */*` when the caller names none; the fake compares it.
    let mut hs: Vec<(&str, String)> = vec![("accept", "*/*".to_string()), ("authorization", format!("Bearer {token}"))];
    if body.is_some() {
        hs.push(("content-type", "application/json".to_string()));
    }
    match super::pay_net::send(method, url, &hs, body, GRAPH_TIMEOUT).await {
        Err(super::pay_net::NetErr::Timeout) => Sent::Failed("The operation timed out.".into()),
        Err(super::pay_net::NetErr::Failed(w)) => Sent::Failed(w),
        Ok(g) => Sent::Got(g.status, serde_json::from_str::<Value>(&g.text).unwrap_or_else(|_| Value::Object(Map::new()))),
    }
}

/// `graphErrorMessage(json.error, status)`; Err when TS would throw a TypeError (a non-string field).
fn graph_error_message(error: Option<&Value>, status: u16) -> Result<String, ()> {
    let obj = error.and_then(Value::as_object);
    let field = |k: &str| opt_trim(obj.and_then(|o| o.get(k)));
    let user = field("error_user_msg")?;
    let title = field("error_user_title")?;
    if let Some(u) = user.filter(|u| !u.is_empty()) {
        return Ok(match title.filter(|t| !t.is_empty()) {
            Some(t) => format!("{t}: {u}"),
            None => u,
        });
    }
    Ok(field("message")?.filter(|m| !m.is_empty()).unwrap_or_else(|| format!("HTTP {status}")))
}

// ---- the channel's config -----------------------------------------------------------------------

/// `WhatsappConfig` as `validateConfig` makes it (values already passed `provider_errors`).
struct Cfg {
    token: String,
    waba: Option<String>,
    language: String,
}

fn cfg_of(raw: &Map<String, Value>) -> R<Cfg> {
    let s = |k: &str| opt_trim(raw.get(k)).map_err(|_| back(format!("WhatsApp {k} is not text")));
    let token = match raw.get("accessToken") {
        Some(Value::String(t)) => t.clone(),
        _ => return Err(back("WhatsApp access token is not text")),
    };
    let waba = s("businessAccountId")?.filter(|w| !w.is_empty());
    let language = s("templateLanguage")?.filter(|l| !l.is_empty()).unwrap_or_else(|| "en".into());
    Ok(Cfg { token, waba, language })
}

/// What has to hold before Rust sends anything with this config: a header value both clients send
/// as is, and an account id that goes into the path unchanged.
fn sendable(c: &Cfg) -> R<()> {
    if !super::pay_net::header_ok(&format!("Bearer {}", c.token)) {
        return Err(back("WhatsApp access token is not a plain header value"));
    }
    if let Some(w) = &c.waba {
        if !w.chars().all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '.' | '-')) {
            return Err(back("WhatsApp Business Account ID with characters a URL may change"));
        }
    }
    Ok(())
}

// ---- template statuses (`fetchTemplateStatuses`) ------------------------------------------------

/// One `ChannelTemplateStatus` (values as Meta sent them; `status` is "" for a missing one).
struct Status {
    name: Value,
    language: Value,
    status: Value,
    rejected: Option<Value>,
}

enum StatusErr {
    /// An `Error` with TS's own message.
    Message(String),
    /// A TypeError TS would throw on an odd answer (words of the JS engine).
    Odd(&'static str),
}

/// Every template on the account, up to 5 pages. Outer Err: hands back (a next-page link Rust would
/// send differently). Needs `c.waba` (the caller checks: TS throws "missing" before any call).
async fn fetch_statuses(c: &Cfg) -> R<Result<Vec<Status>, StatusErr>> {
    let api = wa_graph();
    let waba = c.waba.clone().unwrap_or_default();
    let mut out = Vec::new();
    let mut url = Some(format!("{api}/{waba}/message_templates?limit=200&fields=name,language,status,category,rejected_reason"));
    let mut page = 0;
    while let Some(u) = url.take() {
        if page >= 5 {
            break;
        }
        page += 1;
        let (status, json) = match graph_send("GET", &u, &c.token, None).await {
            Sent::Failed(m) => return Ok(Err(StatusErr::Message(m))),
            Sent::Got(s, j) => (s, j),
        };
        if json.is_null() {
            return Ok(Err(StatusErr::Odd("null body")));
        }
        if !(200..300).contains(&status) {
            return Ok(Err(match graph_error_message(json.get("error"), status) {
                Ok(m) => StatusErr::Message(m),
                Err(()) => StatusErr::Odd("error field not text"),
            }));
        }
        match json.get("data") {
            None | Some(Value::Null) | Some(Value::String(_)) => {}
            Some(Value::Array(list)) => {
                for t in list {
                    match t {
                        Value::Null => return Ok(Err(StatusErr::Odd("null template"))),
                        Value::Object(o) => {
                            if !truthy(o.get("name")) || !truthy(o.get("language")) {
                                continue;
                            }
                            let rejected = o.get("rejected_reason").filter(|r| truthy(Some(*r)) && r.as_str() != Some("NONE")).cloned();
                            out.push(Status {
                                name: o["name"].clone(),
                                language: o["language"].clone(),
                                status: match o.get("status") {
                                    None | Some(Value::Null) => Value::String(String::new()),
                                    Some(v) => v.clone(),
                                },
                                rejected,
                            });
                        }
                        _ => {}
                    }
                }
            }
            Some(_) => return Ok(Err(StatusErr::Odd("data not iterable"))),
        }
        let next = match json.get("paging") {
            Some(Value::Object(p)) => p.get("next"),
            _ => None,
        };
        match next {
            None | Some(Value::Null) => {}
            Some(Value::String(n)) => {
                if n.starts_with(&format!("{api}/")) {
                    if !n.chars().all(|ch| ch.is_ascii_graphic()) {
                        return Err(back("Meta's next-page link is not plain ASCII"));
                    }
                    url = Some(n.clone());
                }
            }
            Some(_) => return Ok(Err(StatusErr::Odd("paging.next not text"))),
        }
    }
    Ok(Ok(out))
}

/// `templateState(status)`; Err for a status TS's `.toUpperCase()` throws on.
fn template_state(status: Option<&Value>) -> Result<&'static str, ()> {
    let s = match status {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.to_uppercase(),
        Some(_) => return Err(()),
    };
    Ok(match s.as_str() {
        "APPROVED" => "approved",
        "PENDING" | "IN_APPEAL" | "PENDING_DELETION" => "pending",
        "REJECTED" | "DISABLED" | "PAUSED" | "LIMIT_EXCEEDED" => "rejected",
        _ => "not_submitted",
    })
}

/// `matchTemplate(spec, statuses, language)`.
fn match_template<'a>(name: &str, statuses: &'a [Status], language: &str) -> Option<&'a Status> {
    let named: Vec<&Status> = statuses.iter().filter(|s| s.name.as_str() == Some(name)).collect();
    named.iter().find(|s| s.language.as_str() == Some(language)).copied().or_else(|| named.first().copied())
}

// ---- for leftovers4 -----------------------------------------------------------------------------

/// `checkoutCodeReadiness`' question for one WhatsApp channel in template mode: has Meta approved
/// `login_code` in the store's template language? `fresh: true, waitMs: 5000`: any failure, and an
/// answer later than 5 s, count as not approved.
pub(super) async fn code_template_approved(raw: &Map<String, Value>) -> R<bool> {
    let c = cfg_of(raw)?;
    if c.waba.is_none() {
        // `needsWaba` throws inside the ask: not approved, no call.
        return Ok(false);
    }
    sendable(&c)?;
    let asked = tokio::time::timeout(Duration::from_millis(5_000), fetch_statuses(&c)).await;
    let list = match asked {
        Err(_) => return Ok(false),
        Ok(r) => match r? {
            Ok(l) => l,
            Err(_) => return Ok(false),
        },
    };
    for t in &list {
        if t.name.as_str() == Some("login_code") && t.language.as_str() == Some(c.language.as_str()) {
            match &t.status {
                Value::String(s) if s.to_uppercase() == "APPROVED" => return Ok(true),
                Value::String(_) => {}
                // `t.status.toUpperCase()` throws inside the ask: not approved.
                _ => return Ok(false),
            }
        }
    }
    Ok(false)
}

/// `whatsappTemplates` (marketing-campaigns.service) once a WhatsApp channel is there: its
/// `listTemplates()` (approved ones, for the pickers).
pub(super) async fn marketing_list(raw: &Map<String, Value>) -> R<V> {
    let c = cfg_of(raw)?;
    let Some(waba) = c.waba.clone() else {
        return Ok(not_listable());
    };
    sendable(&c)?;
    let url = format!("{}/{waba}/message_templates?limit=200&fields=name,language,status,category,components", wa_graph());
    let (status, json) = match graph_send("GET", &url, &c.token, None).await {
        Sent::Failed(m) => return Ok(list_error(m)),
        Sent::Got(s, j) => (s, j),
    };
    let odd = || back("whatsappTemplates: Meta's answer makes TS throw a TypeError (engine words)");
    if json.is_null() {
        return Err(odd());
    }
    if !(200..300).contains(&status) {
        let msg = match json.get("error").and_then(Value::as_object).and_then(|e| e.get("message")) {
            None | Some(Value::Null) => format!("HTTP {status}"),
            Some(v) => super::pay_net::js_string(v),
        };
        return Ok(list_error(msg));
    }
    let data: &[Value] = match json.get("data") {
        None | Some(Value::Null) => &[][..],
        Some(Value::Array(a)) => &a[..],
        Some(_) => return Err(odd()),
    };
    let mut out = Vec::new();
    for t in data {
        let o = match t {
            Value::Null => return Err(odd()),
            Value::Object(o) => o,
            _ => continue,
        };
        if o.get("status").and_then(Value::as_str) != Some("APPROVED") || !truthy(o.get("name")) || !truthy(o.get("language")) {
            continue;
        }
        let body = match o.get("components") {
            None | Some(Value::Null) => String::new(),
            Some(Value::Array(cs)) => {
                let mut found: Option<&Map<String, Value>> = None;
                for comp in cs {
                    match comp {
                        Value::Null => return Err(odd()),
                        Value::Object(m) if m.get("type").and_then(Value::as_str) == Some("BODY") => {
                            found = Some(m);
                            break;
                        }
                        _ => {}
                    }
                }
                match found.and_then(|m| m.get("text")) {
                    None | Some(Value::Null) => String::new(),
                    Some(Value::String(s)) => s.clone(),
                    Some(_) => return Err(odd()),
                }
            }
            Some(_) => return Err(odd()),
        };
        let re = placeholder_re();
        let distinct: HashSet<&str> = re.find_iter(&body).map(|m| m.as_str()).collect();
        out.push(
            V::obj()
                .set("name", V::J(o["name"].clone()))
                .set("language", V::J(o["language"].clone()))
                .set("category", V::J(match o.get("category") {
                    None | Some(Value::Null) => Value::String(String::new()),
                    Some(v) => v.clone(),
                }))
                .set("status", "APPROVED")
                .set("body", body.clone())
                .set("variableCount", distinct.len() as i64)
                .build(),
        );
    }
    if out.is_empty() {
        return Ok(not_listable());
    }
    Ok(V::obj().set("ok", true).set("templates", V::A(out)).build())
}

fn not_listable() -> V {
    V::obj().set("ok", false).set("reason", "not_listable").build()
}

fn list_error(message: String) -> V {
    V::obj().set("ok", false).set("reason", "error").set("message", message).build()
}

/// `{{n}}` (JS `\d` is ASCII).
fn placeholder_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"\{\{([0-9]+)\}\}").expect("placeholder re"))
}

// ---- template specs (`whatsappTemplateSpec`) ----------------------------------------------------

const SENTINEL: &str = "\u{E0F0}";
const CLOSINGS: &[&str] = &["Please keep this message for your records.", "We are sending this update to keep you informed."];

fn specs_data() -> &'static Value {
    static D: OnceLock<Value> = OnceLock::new();
    D.get_or_init(|| serde_json::from_str(SPECS_JSON).expect("whatsapp specs json"))
}

/// `WHATSAPP_TEMPLATE_IDS`, in order.
fn template_ids() -> Vec<&'static str> {
    specs_data()["ids"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
}

struct WaSpec {
    id: String,
    category: String,
    body: String,
    examples: Vec<String>,
}

impl WaSpec {
    fn json(&self) -> Map<String, Value> {
        let mut m = Map::new();
        m.insert("id".into(), Value::String(self.id.clone()));
        m.insert("name".into(), Value::String(self.id.clone()));
        m.insert("category".into(), Value::String(self.category.clone()));
        m.insert("body".into(), Value::String(self.body.clone()));
        m.insert("examples".into(), Value::Array(self.examples.iter().cloned().map(Value::String).collect()));
        m
    }
}

fn marker(i: usize) -> String {
    char::from_u32(0xE100 + i as u32).map(String::from).unwrap_or_default()
}

/// `fixedWordCount(body)`.
fn fixed_words(body: &str) -> usize {
    static W: OnceLock<regex::Regex> = OnceLock::new();
    let words = W.get_or_init(|| regex::Regex::new(r"[\p{L}\p{N}]+").expect("words re"));
    let gaps = placeholder_re().replace_all(body, " ");
    words.find_iter(&gaps).count()
}

/// `withClosing(id, body, params)`.
fn with_closing(own_closing: Option<&str>, body: String, params: usize) -> String {
    let mut out = body;
    for line in own_closing.into_iter().chain(CLOSINGS.iter().copied()) {
        if fixed_words(&out) >= 3 * params + 1 {
            break;
        }
        out = format!("{out} {line}");
    }
    out
}

/// `whatsappTemplateSpec(id, storeName)`.
fn spec_for(id: &str, store: &str) -> R<WaSpec> {
    let e = &specs_data()["specs"][id];
    if !e.is_object() {
        return Err(back(format!("WhatsApp template {id} is not in the spec data")));
    }
    let sample = e["sampleStore"].as_str().unwrap_or("");
    let name = if store.is_empty() { sample } else { store };
    if name.contains('\u{130}') || name.contains('\u{212A}') || ["undefined", "NaN", "[object"].iter().any(|w| name.contains(w)) {
        return Err(back("store name the WhatsApp template algorithm may treat differently"));
    }
    let lower = name.to_lowercase();
    let store_words: HashSet<&str> = lower.split(|c: char| !c.is_ascii_lowercase()).filter(|w| !w.is_empty()).collect();
    for set in e["block"].as_array().into_iter().flatten() {
        let words: Vec<&str> = set.as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        if !words.is_empty() && words.iter().all(|w| store_words.contains(w)) {
            return Err(back("store name holds the words a template field drop depends on"));
        }
    }
    let sub = |t: &str| t.replace(SENTINEL, name);
    let examples: Vec<String> = e["examples"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|x| {
            let c = collapse(&sub(x.as_str().unwrap_or("")));
            if c.is_empty() { "-".to_string() } else { c }
        })
        .collect();
    let own_closing = e["ownClosing"].as_str();
    let category = e["category"].as_str().unwrap_or("UTILITY").to_string();
    if let Some(own) = e["own"].as_str() {
        let body = with_closing(own_closing, own.to_string(), examples.len());
        return Ok(WaSpec { id: id.into(), category, body, examples });
    }
    let mut body = sub(e["rendered"].as_str().unwrap_or(""));
    let mut missing: Vec<usize> = Vec::new();
    let mut by_length: Vec<(usize, usize)> = examples.iter().enumerate().map(|(i, v)| (i, utf16_len(v))).collect();
    by_length.sort_by(|a, b| b.1.cmp(&a.1));
    for (i, _) in by_length {
        let value = &examples[i];
        if value != "-" && body.contains(value.as_str()) {
            body = body.replacen(value.as_str(), &marker(i), 1);
        } else {
            missing.push(i);
        }
    }
    missing.sort_unstable();
    let customer = e["customerName"].as_str().filter(|c| !c.is_empty());
    let greet = missing.iter().copied().find(|&i| customer.is_some_and(|c| examples[i] == c));
    let rest: Vec<usize> = missing.iter().copied().filter(|&i| Some(i) != greet).collect();
    if let Some(g) = greet {
        let lower_first = name.is_empty() || !body.starts_with(name);
        let lead = if lower_first {
            let mut cs = body.chars();
            match (cs.next(), cs.next()) {
                (Some(a), Some(b)) if a.is_ascii_uppercase() && b.is_ascii_lowercase() => format!("{}{}", a.to_ascii_lowercase(), &body[a.len_utf8()..]),
                _ => body.clone(),
            }
        } else {
            body.clone()
        };
        body = format!("Hi {}, {lead}", marker(g));
    }
    if !rest.is_empty() {
        let list: Vec<String> = rest.iter().map(|&i| marker(i)).collect();
        body = format!("{} Details: {}.", body.trim_end_matches(js_space), list.join(", "));
    }
    for i in 0..examples.len() {
        body = body.replacen(&marker(i), &format!("{{{{{}}}}}", i + 1), 1);
    }
    let mut body = js_trim(&body).to_string();
    if body.starts_with("{{") {
        body = format!("Update: {body}");
    }
    if body.ends_with("}}") {
        body.push('.');
    }
    let body = with_closing(own_closing, body, examples.len());
    Ok(WaSpec { id: id.into(), category, body, examples })
}

/// `fillTemplate(spec)`: the examples in place of `{{n}}`.
fn fill(spec: &WaSpec) -> String {
    placeholder_re()
        .replace_all(&spec.body, |c: &regex::Captures| {
            let all = c.get(0).map(|m| m.as_str()).unwrap_or("");
            c[1].parse::<usize>().ok().and_then(|n| n.checked_sub(1)).and_then(|i| spec.examples.get(i)).cloned().unwrap_or_else(|| all.to_string())
        })
        .into_owned()
}

// ---- `load` -------------------------------------------------------------------------------------

struct Loaded {
    store_name: String,
    enabled: bool,
    off: Value,
    recover: Value,
    raw: Map<String, Value>,
    language: String,
    /// The channel was made (`registry.create(..).ok`).
    channel: bool,
    /// The WhatsApp factory is in the store's registry (specs are made).
    factory: bool,
}

/// `load(tx, storeId, whatsappDeps(..))`.
async fn load(ctx: &Ctx<'_>) -> R<Loaded> {
    if ctx.keys.current.is_none() {
        return Err(back("no SETTINGS_SECRET"));
    }
    let sid = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "apps", "notifications", "name" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let apps: Option<Value> = row.as_ref().and_then(|r| r.get(0));
    let blob: Option<Value> = row.as_ref().and_then(|r| r.get(1));
    let store_name: String = row.as_ref().and_then(|r| r.get::<_, Option<String>>(2)).unwrap_or_default();
    let installed = super::dashboard::apps_installed(apps.as_ref());
    let settings = super::settings_reads::parse_notifications(blob.as_ref()).to_value();
    let providers = super::leftovers4::decrypt_providers(&settings["providers"], ctx.keys, "notification settings")?;
    let raw = providers.get("whatsapp").and_then(Value::as_object).cloned().unwrap_or_default();
    let factory = super::leftovers4::notification_factories().iter().any(|(plugin, p)| p == "whatsapp" && (plugin == "core" || installed.iter().any(|x| x == plugin)));
    let channel = factory && super::kit_batch15::provider_errors("whatsapp", &raw)?.is_empty();
    let language = opt_trim(raw.get("templateLanguage")).map_err(|_| back("templateLanguage not text"))?.filter(|l| !l.is_empty()).unwrap_or_else(|| "en".into());
    Ok(Loaded {
        store_name,
        enabled: settings["enabled"].as_array().is_some_and(|a| a.iter().any(|x| x == "whatsapp")),
        off: settings["off"].clone(),
        recover: settings["recoverAbandoned"].clone(),
        raw,
        language,
        channel,
        factory,
    })
}

/// `accessOf(l)`.
fn access_of(l: &Loaded) -> R<&'static str> {
    if !l.channel {
        return Ok("no_connection");
    }
    let waba = opt_trim(l.raw.get("businessAccountId")).map_err(|_| back("businessAccountId not text"))?;
    Ok(if waba.is_some_and(|w| !w.is_empty()) { "live" } else { "no_waba" })
}

// ---- platformApps.whatsappSetup -----------------------------------------------------------------

/// `maskPhone(phone)`.
fn mask_phone(phone: &str) -> String {
    let trimmed = js_trim(phone);
    let digits = trimmed.chars().filter(char::is_ascii_digit).count();
    if digits < 6 {
        return trimmed.to_string();
    }
    let keep = digits - 5;
    let mut seen = 0;
    trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_digit() {
                seen += 1;
                if seen > keep { '•' } else { c }
            } else {
                c
            }
        })
        .collect()
}

async fn setup(ctx: &Ctx<'_>, i: In) -> R<V> {
    let l = load(ctx).await?;
    let acc = query_opt_c(
        ctx,
        r#"select "status", "detail" from "platform_account" where ("platform_account"."store_id" = $1 and "platform_account"."platform" = 'whatsapp')"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let account_status: Option<String> = acc.as_ref().map(|r| r.get(0));
    let detail: Value = acc.as_ref().map(|r| r.get::<_, Value>(1)).unwrap_or_else(|| json!({}));
    // `detail.x || ''`: the detail record holds text; anything else hands back.
    let d = |k: &str| -> R<String> {
        match detail.get(k) {
            None | Some(Value::Null) => Ok(String::new()),
            Some(Value::String(s)) => Ok(s.clone()),
            Some(Value::Bool(false)) => Ok(String::new()),
            Some(_) => Err(back(format!("platform account detail {k} is not text"))),
        }
    };
    let display = d("displayPhone")?;
    let own_number = opt_trim(l.raw.get("phoneNumberId")).map_err(|_| back("phoneNumberId not text"))?.unwrap_or_default();
    let phone_number_id = if own_number.is_empty() { d("phoneNumberId")? } else { own_number };
    let account_ok = account_status.as_deref().map_or(true, |s| s == "active");
    let number = if phone_number_id.is_empty() {
        V::Null
    } else {
        V::obj()
            .set("label", if display.is_empty() { V::Null } else { V::S(mask_phone(&display)) })
            .set("verified", !d("verifiedName")?.is_empty() || d("registered")? == "yes")
            .build()
    };
    let via = if acc.is_some() {
        V::S("signup".into())
    } else if l.channel {
        V::S("manual".into())
    } else {
        V::Null
    };
    let mut previews = Vec::new();
    if l.factory {
        for id in ["order_placed", "order_shipped"] {
            if template_ids().contains(&id) {
                let s = spec_for(id, &l.store_name)?;
                previews.push(V::obj().set("id", id).set("text", fill(&s)).build());
            }
        }
    }
    let out = V::obj()
        .set("number", number)
        .set("connected", l.channel && l.enabled && account_ok)
        .set("via", via)
        .set("access", access_of(&l)?)
        .set("testMode", l.raw.get("useTextMessages").and_then(Value::as_str) == Some("true"))
        .set(
            "connection",
            V::obj()
                .set("verifiedName", d("verifiedName")?)
                .set("quality", d("quality")?)
                .set("limit", d("limit")?)
                .set("coexistence", detail.get("coexistence").and_then(Value::as_str) == Some("yes"))
                .set("status", account_status.map(V::S).unwrap_or(V::Null))
                .set("language", l.language.clone())
                .build(),
        )
        .set("automations", V::obj().set("off", V::J(l.off.clone())).set("recoverAbandoned", V::J(l.recover.clone())).build())
        .set("storeName", l.store_name.clone())
        .set("required", V::A(["order_placed", "order_shipped", "delivered"].iter().map(|s| V::S((*s).into())).collect()))
        .set("previews", V::A(previews))
        .build();
    record_change(ctx, "platformApps.whatsappSetup", &i, &out).await;
    Ok(out)
}

// ---- platformApps.whatsappTemplates -------------------------------------------------------------

async fn templates(ctx: &Ctx<'_>) -> R<V> {
    let l = load(ctx).await?;
    let access = access_of(&l)?;
    let specs: Vec<WaSpec> = if l.factory { template_ids().iter().map(|id| spec_for(id, &l.store_name)).collect::<R<_>>()? } else { vec![] };
    let mut statuses: Option<Vec<Status>> = None;
    let mut error: Option<String> = None;
    if access == "live" {
        let c = cfg_of(&l.raw)?;
        sendable(&c)?;
        match fetch_statuses(&c).await? {
            Ok(list) => statuses = Some(list),
            Err(StatusErr::Message(m)) => error = Some(m),
            Err(StatusErr::Odd(w)) => return Err(back(format!("whatsappTemplates: Meta's answer makes TS throw a TypeError ({w})"))),
        }
    }
    let mut list = Vec::new();
    for s in &specs {
        let found = statuses.as_deref().and_then(|st| match_template(&s.id, st, &l.language));
        let state = template_state(found.map(|f| &f.status)).map_err(|_| back("whatsappTemplates: a template status that is not text (TS throws)"))?;
        let mut m = s.json();
        m.insert("status".into(), Value::String(state.into()));
        m.insert("language".into(), found.map(|f| f.language.clone()).unwrap_or_else(|| Value::String(l.language.clone())));
        m.insert("rejectedReason".into(), found.and_then(|f| f.rejected.clone()).unwrap_or(Value::Null));
        m.insert("preview".into(), Value::String(fill(s)));
        list.push(V::J(Value::Object(m)));
    }
    Ok(V::obj()
        .set("access", access)
        .set("language", l.language.clone())
        .set("error", error.map(V::S).unwrap_or(V::Null))
        .set("statusKnown", statuses.is_some())
        .set("templates", V::A(list))
        .build())
}

// ---- platformApps.submitWhatsappTemplates -------------------------------------------------------

/// The words JS gives for TypeErrors TS can hit after a submission was sent (best effort: Bun's
/// exact text depends on the transpiled source). Only an odd answer from Meta gets here.
const ODD_AFTER_POST: &str = "Meta's answer could not be read";

async fn submit(ctx: &Ctx<'_>, i: In) -> R<V> {
    // `.input(z.object({ ids: z.array(TemplateIdSchema).min(1).max(BULK_MAX) }))`.
    i.object(false)?;
    let known = template_ids();
    let ids: Vec<String> = match i.raw().get("ids") {
        Some(Value::Array(a)) if !a.is_empty() && a.len() <= 200 => {
            let mut out = Vec::new();
            for v in a {
                match v.as_str() {
                    Some(s) if known.iter().any(|k| *k == s) => out.push(s.to_string()),
                    _ => return Err(bad("ids")),
                }
            }
            out
        }
        _ => return Err(bad("ids")),
    };
    let l = load(ctx).await?;
    let access = access_of(&l)?;
    if access != "live" {
        let msg = if access == "no_waba" { "Add your WhatsApp Business Account ID in Settings first." } else { "Connect WhatsApp first." };
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg)));
    }
    let c = cfg_of(&l.raw)?;
    sendable(&c)?;
    // Every spec a submission might send, made before anything goes out (a store name Rust cannot
    // build specs for hands back here).
    let mut specs = Vec::new();
    for id in &ids {
        specs.push(spec_for(id, &l.store_name)?);
    }
    let existing = match fetch_statuses(&c).await? {
        Ok(list) => list,
        // Could not read the list: submit anyway.
        Err(_) => vec![],
    };
    // `templateState(found.status)` runs outside the try: an odd status is a 500 in TS, possibly
    // after earlier submissions. Hand back before the first one instead (TS repeats all of it).
    for s in &specs {
        if let Some(f) = match_template(&s.id, &existing, &l.language) {
            template_state(Some(&f.status)).map_err(|_| back("submitWhatsappTemplates: a template status that is not text (TS throws)"))?;
        }
    }
    let api = wa_graph();
    let waba = c.waba.clone().unwrap_or_default();
    let mut results = Vec::new();
    for s in &specs {
        if let Some(f) = match_template(&s.id, &existing, &l.language) {
            let state = template_state(Some(&f.status)).unwrap_or("not_submitted");
            results.push(V::obj().set("id", s.id.clone()).set("ok", true).set("status", state).build());
            continue;
        }
        if s.category != "UTILITY" {
            results.push(fail(&s.id, "Code templates are set up in WhatsApp Manager, not submitted from here".into()));
            continue;
        }
        let mut comp = Map::new();
        comp.insert("type".into(), Value::String("BODY".into()));
        comp.insert("text".into(), Value::String(s.body.clone()));
        if !s.examples.is_empty() {
            let params: Vec<Value> = s.examples.iter().map(|e| Value::String({
                let c = collapse(e);
                if c.is_empty() { "-".into() } else { c }
            })).collect();
            comp.insert("example".into(), json!({ "body_text": [params] }));
        }
        let mut body = Map::new();
        body.insert("name".into(), Value::String(s.id.clone()));
        body.insert("language".into(), Value::String(c.language.clone()));
        body.insert("category".into(), Value::String(s.category.clone()));
        body.insert("components".into(), Value::Array(vec![Value::Object(comp)]));
        let text = Value::Object(body).to_string();
        let url = format!("{api}/{waba}/message_templates");
        match graph_send("POST", &url, &c.token, Some(text)).await {
            Sent::Failed(m) => results.push(fail(&s.id, m)),
            Sent::Got(status, json) => {
                if json.is_null() {
                    results.push(fail(&s.id, ODD_AFTER_POST.into()));
                } else if !(200..300).contains(&status) {
                    results.push(fail(&s.id, graph_error_message(json.get("error"), status).unwrap_or_else(|_| ODD_AFTER_POST.into())));
                } else {
                    let st = match json.get("status") {
                        None | Some(Value::Null) => Ok("pending"),
                        other => template_state(other),
                    };
                    match st {
                        Ok(state) => results.push(V::obj().set("id", s.id.clone()).set("ok", true).set("status", state).build()),
                        Err(()) => results.push(fail(&s.id, ODD_AFTER_POST.into())),
                    }
                }
            }
        }
    }
    let out = V::A(results);
    record_change(ctx, "platformApps.submitWhatsappTemplates", &i, &out).await;
    Ok(out)
}

fn fail(id: &str, error: String) -> V {
    V::obj().set("id", id.to_string()).set("ok", false).set("error", error).build()
}

// ---- inbox.whatsappTemplates --------------------------------------------------------------------

/// `z.object({ id: z.uuid() })`.
fn conversation_id(i: &In) -> R<uuid::Uuid> {
    i.object(false)?;
    let s = match i.raw().get("id") {
        Some(Value::String(s)) => s.clone(),
        _ => return Err(bad("id")),
    };
    let re = regex::Regex::new(
        r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$",
    )
    .expect("uuid re");
    if !re.is_match(&s) {
        return Err(bad("id"));
    }
    uuid::Uuid::parse_str(&s).map_err(|_| bad("id"))
}

async fn inbox_templates(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = conversation_id(&i)?;
    super::kit::require_app(ctx, "inbox", "Install the Inbox app first").await?;
    // `Promise.all`: the template list (which may ask Meta) first, as TS starts it first.
    let templates = super::leftovers4::marketing_templates(ctx).await?;
    let facts = inbox_facts(ctx, id).await?;
    Ok(V::obj().set("templates", templates).set("facts", facts).build())
}

/// `inboxTemplateFacts(ctx, id, { ordersAllowed })` behind `refusal(..)`.
async fn inbox_facts(ctx: &Ctx<'_>, id: uuid::Uuid) -> R<V> {
    let Some(c) = query_opt_c(ctx, r#"select "customer_id", "contact_name" from "inbox_conversation" where "inbox_conversation"."id" = $1"#, &[&id]).await? else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Conversation not found")));
    };
    let customer: Option<uuid::Uuid> = c.get(0);
    let contact: Option<String> = c.get(1);
    let store: Option<String> = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.map(|r| r.get(0));
    let mut full = contact.as_deref().map(js_trim).unwrap_or("").to_string();
    let mut order_number = String::new();
    if let Some(cid) = customer {
        let name: Option<String> = query_opt_c(ctx, r#"select "name" from "customer" where "customer"."id" = $1"#, &[&cid]).await?.and_then(|r| r.get(0));
        if let Some(n) = name.as_deref().map(js_trim).filter(|n| !n.is_empty()) {
            full = n.to_string();
        }
        if ctx.scope.can("orders.read") {
            let latest = query_opt_c(
                ctx,
                r#"select "number" from "order" where ("order"."customer_id" = $1 and "order"."status" <> 'draft') order by "order"."placed_at" desc limit 1"#,
                &[&cid],
            )
            .await?;
            if let Some(r) = latest {
                order_number = format!("#{}", r.get::<_, i32>(0));
            }
        }
    }
    let first = js_trim(&full).split(js_space).next().unwrap_or("").to_string();
    Ok(V::obj().set("firstName", first).set("fullName", full).set("orderNumber", order_number).set("storeName", store.unwrap_or_default()).build())
}

/// Written by wa2gen/gen.ts (see the module comment); one line of JSON.
const SPECS_JSON: &str = r##"{"ids":["order_placed","payment_received","order_shipped","out_for_delivery","delivered","delivery_failed","order_cancelled","refund_issued","order_edited","payment_pending","shipping_update","return_requested","return_approved","return_rejected","return_received","return_refunded","return_exchanged","transfer_requested","unpaid_cancelled","balance_request","balance_reminder","balance_received","payment_reminder","draft_invoice","order_link","order_split","cod_pay_online","checkout_recovery","back_in_stock_confirm","back_in_stock_alert","staff_new_order","staff_daily_summary","review_request","review_reminder","affiliate_update","cod_confirm","login_code"],"specs":{"order_placed":{"category":"UTILITY","sampleStore":"Waimers","rendered":"Hi Asha,  has received order #1042 for ₹7,018. We will update you when it ships.","examples":["Asha","","1042","₹7,018"],"customerName":"Asha","block":[],"ownClosing":null},"payment_received":{"category":"UTILITY","sampleStore":"Waimers","rendered":"Payment of ₹7,018 for  order #1042 received. We are packing it now.","examples":["₹7,018","","1042"],"customerName":null,"block":[],"ownClosing":null},"order_shipped":{"category":"UTILITY","sampleStore":"Waimers","rendered":" order #1042 has shipped. Track: https://waimers.example/track/42","examples":["","1042","https://waimers.example/track/42"],"customerName":null,"block":[],"ownClosing":"Your parcel is on its way and you can follow it with the tracking link. Thank you for shopping with us."},"out_for_delivery":{"category":"UTILITY","sampleStore":"Waimers","rendered":" order #1042 is out for delivery today. Track: https://waimers.example/track/42","examples":["","1042","https://waimers.example/track/42"],"customerName":null,"block":[],"ownClosing":null},"delivered":{"category":"UTILITY","sampleStore":"Waimers","rendered":" order #1042 was delivered. Enjoy!","examples":["","1042"],"customerName":null,"block":[],"ownClosing":null},"delivery_failed":{"category":"UTILITY","sampleStore":"Waimers","rendered":": delivery of order #1042 failed. Reason: Consignee not available. Reply here to arrange another attempt.","examples":["","1042","Consignee not available"],"customerName":null,"block":[],"ownClosing":null},"order_cancelled":{"category":"UTILITY","sampleStore":"Waimers","rendered":": your order #1042 (₹7,018) was cancelled.","examples":["Asha","","1042","₹7,018"],"customerName":"Asha","block":[],"ownClosing":null},"refund_issued":{"category":"UTILITY","sampleStore":"Waimers","rendered":": ₹1,999 refunded for order #42 to Original payment method.","examples":["","₹1,999","42","Original payment method"],"customerName":null,"block":[["your"],["your"]],"ownClosing":null},"order_edited":{"category":"UTILITY","sampleStore":"Waimers","rendered":": order #42 was updated. New total ₹2,048. See it: https://waimers.example/orders/42","examples":["Asha","","42","₹2,048","https://waimers.example/orders/42"],"customerName":"Asha","block":[],"ownClosing":null},"payment_pending":{"category":"UTILITY","sampleStore":"Waimers","rendered":": your order #42 is waiting for payment of ₹2,048. Retry: https://waimers.example/orders/42","examples":["Asha","","42","₹2,048","https://waimers.example/orders/42"],"customerName":"Asha","block":[],"ownClosing":null},"shipping_update":{"category":"UTILITY","sampleStore":"Waimers","rendered":" order #42 has new tracking details. AWB AWB987654321. Track: https://waimers.example/track/42","examples":["","42","AWB987654321","https://waimers.example/track/42"],"customerName":null,"block":[],"ownClosing":null},"return_requested":{"category":"UTILITY","sampleStore":"Waimers","rendered":": we got your return request R-3 for order #42. We will reply within 2 working days.","examples":["","R-3","42"],"customerName":null,"block":[],"ownClosing":null},"return_approved":{"category":"UTILITY","sampleStore":"Waimers","rendered":": return R-3 for order #42 is approved. A courier will come to collect it (tracking number RVP123456789). Please pack the items safely and keep them ready.","examples":["","R-3","42","RVP123456789"],"customerName":null,"block":[["send","back","us","reply","this","email","if","you","need","our","address"],["send","back","us","reply","this","email","if","you","need","our","address"]],"ownClosing":null},"return_rejected":{"category":"UTILITY","sampleStore":"Waimers","rendered":": return R-3 for order #42 was not accepted. Reason: The mousepad has been used and cannot be sold again. Reply if you have questions.","examples":["","R-3","42","The mousepad has been used and cannot be sold again."],"customerName":null,"block":[],"ownClosing":null},"return_received":{"category":"UTILITY","sampleStore":"Waimers","rendered":": we received return R-3 for order #42. We will update you once it is processed.","examples":["","R-3","42"],"customerName":null,"block":[],"ownClosing":null},"return_refunded":{"category":"UTILITY","sampleStore":"Waimers","rendered":": refund of ₹1,999 for return R-3 is on its way to the way you paid.","examples":["","₹1,999","R-3"],"customerName":null,"block":[],"ownClosing":null},"return_exchanged":{"category":"UTILITY","sampleStore":"Waimers","rendered":": your exchange for return R-3 is on its way as order #57. Follow it: https://waimers.example/account/orders/57","examples":["","R-3","57","https://waimers.example/account/orders/57"],"customerName":null,"block":[],"ownClosing":null},"transfer_requested":{"category":"UTILITY","sampleStore":"Waimers","rendered":": order #D57 received. Pay ₹2,048 by UPI or bank transfer to confirm it. Details: https://waimers.example/checkout/thank-you/D57","examples":["Asha","","D57","₹2,048","https://waimers.example/checkout/thank-you/D57"],"customerName":"Asha","block":[],"ownClosing":null},"unpaid_cancelled":{"category":"UTILITY","sampleStore":"Waimers","rendered":": order #42 was cancelled because the ₹2,048 payment did not arrive. If you paid, reply to this message.","examples":["Asha","","42","₹2,048"],"customerName":"Asha","block":[],"ownClosing":null},"balance_request":{"category":"UTILITY","sampleStore":"Waimers","rendered":": balance of ₹1,200 is due for pre-order #42. Pay: https://waimers.example/pay-balance/42","examples":["Asha","","42","₹1,200","https://waimers.example/pay-balance/42"],"customerName":"Asha","block":[],"ownClosing":null},"balance_reminder":{"category":"UTILITY","sampleStore":"Waimers","rendered":"Reminder from : ₹1,200 is still due for pre-order #42. Pay: https://waimers.example/pay-balance/42","examples":["Asha","","42","₹1,200","https://waimers.example/pay-balance/42"],"customerName":"Asha","block":[],"ownClosing":null},"balance_received":{"category":"UTILITY","sampleStore":"Waimers","rendered":": balance received, pre-order #42 is paid in full. We will update you when it ships.","examples":["","42","₹2,048"],"customerName":null,"block":[],"ownClosing":null},"payment_reminder":{"category":"UTILITY","sampleStore":"Waimers","rendered":": order #42 is waiting for your ₹2,048 payment. Pay: https://waimers.example/orders/42/pay","examples":["Asha","","42","₹2,048","https://waimers.example/orders/42/pay"],"customerName":"Asha","block":[],"ownClosing":null},"draft_invoice":{"category":"UTILITY","sampleStore":"Waimers","rendered":": order #D12 for ₹2,048 is ready. Pay: https://waimers.example/pay/42","examples":["Asha","D12","₹2,048","https://waimers.example/pay/42"],"customerName":"Asha","block":[],"ownClosing":null},"order_link":{"category":"UTILITY","sampleStore":"Waimers","rendered":": here is your order #42. See it: https://waimers.example/orders/42","examples":["Asha","","42","https://waimers.example/orders/42"],"customerName":"Asha","block":[],"ownClosing":null},"order_split":{"category":"UTILITY","sampleStore":"Waimers","own":"Hi {{1}}, {{2}}: order #{{3}} ships in more than one parcel. The ready items go first; the rest follow when they are ready, at no extra cost. Details: {{4}}.","examples":["Asha","","42","https://waimers.example/orders/42"],"customerName":"Asha","block":[],"ownClosing":null},"cod_pay_online":{"category":"UTILITY","sampleStore":"Waimers","rendered":": cash on delivery isn't available for order #1042 at your address. Pay ₹7,018 online and we ship it right away. Pay here: https://waimers.example/orders/42","examples":["Asha","","1042","₹7,018","https://waimers.example/orders/42"],"customerName":"Asha","block":[],"ownClosing":null},"checkout_recovery":{"category":"UTILITY","sampleStore":"Waimers","rendered":"Your  basket (₹2,048) is still saved. Finish here: https://waimers.example/cart/restore/abc","examples":["Asha","","₹2,048","https://waimers.example/cart/restore/abc"],"customerName":"Asha","block":[],"ownClosing":null},"back_in_stock_confirm":{"category":"UTILITY","sampleStore":"Waimers","rendered":"Confirm your back-in-stock alert for Maboroshi mousepad. Confirm: https://waimers.example/back-in-stock/confirm/abc","examples":["Maboroshi mousepad","https://waimers.example/back-in-stock/confirm/abc"],"customerName":null,"block":[["this","item"],["this","item"]],"ownClosing":null},"back_in_stock_alert":{"category":"UTILITY","sampleStore":"Waimers","rendered":"Maboroshi mousepad is back in stock at . Shop: https://waimers.example/products/maboroshi-mousepad","examples":["Maboroshi mousepad","","https://waimers.example/products/maboroshi-mousepad"],"customerName":null,"block":[["good","news"],["good","news"]],"ownClosing":null},"staff_new_order":{"category":"UTILITY","sampleStore":"Waimers","rendered":": new order #1042, ₹7,018. Open: https://admin.koomerce.app/orders/sample","examples":["","1042","₹7,018","https://admin.koomerce.app/orders/sample"],"customerName":null,"block":[],"ownClosing":null},"staff_daily_summary":{"category":"UTILITY","sampleStore":"Waimers","rendered":" Today so far: 14 orders, ₹28,640, 6 to ship.","examples":["","Today so far","14","₹28,640","6"],"customerName":null,"block":[],"ownClosing":null},"review_request":{"category":"UTILITY","sampleStore":"Waimers","rendered":": how was your order? Leave a review: https://waimers.example/products/maboroshi?review=sample#reviews","examples":["Asha","","https://waimers.example/products/maboroshi?review=sample#reviews"],"customerName":"Asha","block":[],"ownClosing":null},"review_reminder":{"category":"UTILITY","sampleStore":"Waimers","rendered":": a quick review? https://waimers.example/products/maboroshi?review=sample#reviews","examples":["Asha","","https://waimers.example/products/maboroshi?review=sample#reviews"],"customerName":"Asha","block":[],"ownClosing":null},"affiliate_update":{"category":"UTILITY","sampleStore":"Waimers","rendered":" affiliate program: https://waimers.example/affiliate","examples":["","You are approved","ASHA","https://waimers.example/affiliate"],"customerName":null,"block":[],"ownClosing":null},"cod_confirm":{"category":"UTILITY","sampleStore":"Waimers","rendered":": please confirm your cash on delivery order #1042 of ₹7,018. Confirm or cancel: https://waimers.example/cod/abc","examples":["Asha","","1042","₹7,018","https://waimers.example/cod/abc"],"customerName":"Asha","block":[],"ownClosing":null},"login_code":{"category":"AUTHENTICATION","sampleStore":"Waimers","rendered":"482913 is your  sign-in code. It expires in 10 minutes.","examples":["482913"],"customerName":null,"block":[],"ownClosing":null}}}"##;

