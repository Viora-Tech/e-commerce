//! `seo.agentReadiness` (api services/agent-readiness.service.ts `agentReadinessCheck` and the
//! pure grading of core store-health/agent-readiness.ts `agentReadiness`): the store's live site
//! fetched as a browser and as AI bots (GET only, plus one read-only MCP `tools/list`), in two
//! parallel rounds, then graded. Null when the store has no live domain of its own.
//!
//! The probes take the site's origin and a [`Net`]: the procedure passes `https://<hostname>` and
//! `Net::Safe` (`safeFetch`: public hosts only, redirects checked hop by hop); tests pass a local
//! fake's `http://127.0.0.1:<port>` and `Net::Plain`. Nothing here ever fetches a real site in a test.
use crate::procs::outside::{plain_send, read_capped, safe_send, Opts};
use crate::procs::{query_opt_c, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use regex::Regex;
use serde_json::Value;
use std::sync::OnceLock;
use std::time::Duration;

/// Each request's own limit; the check sends ten requests in two parallel rounds.
const TIMEOUT_MS: u64 = 8_000;
/// A product page is a few hundred KB; anything past this is not read.
const MAX_BYTES: u64 = 3_000_000;
/// `siteConfig.brand.name`.
const BRAND: &str = "Koomerce";

/// `AGENT_BOTS`.
const AGENT_BOTS: [(&str, &str); 3] = [
    ("ClaudeBot", "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)"),
    ("GPTBot", "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)"),
    ("PerplexityBot", "Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)"),
];

/// `ROBOTS_AGENTS`.
const ROBOTS_AGENTS: [&str; 7] = ["OAI-SearchBot", "ChatGPT-User", "GPTBot", "Claude-SearchBot", "Claude-User", "ClaudeBot", "PerplexityBot"];

fn browser_ua() -> String {
    format!("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 {BRAND}StoreHealth/1.0")
}

/// How the probes reach the site.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Net {
    /// `safeFetch` (the procedure).
    Safe,
    /// A plain request to a local fake (tests only).
    #[allow(dead_code)]
    Plain,
}

/// `Fetched`: `status` None when the request failed or timed out.
#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Fetched {
    pub status: Option<u16>,
    pub content_type: Option<String>,
    pub body: Option<String>,
}

fn ok(f: Option<&Fetched>) -> bool {
    f.is_some_and(|f| f.status == Some(200))
}

/// `probe(url, { ua, body, read })`: never fails; a failure (or the 8 s limit, body included) is
/// `status: None`.
async fn probe(net: Net, url: &str, ua: Option<&str>, body: Option<&str>, read: bool) -> Fetched {
    let work = async {
        let mut headers: Vec<(&str, String)> = vec![("user-agent", ua.map(str::to_string).unwrap_or_else(browser_ua))];
        if body.is_some() {
            headers.push(("content-type", "application/json".into()));
            headers.push(("accept", "application/json".into()));
        }
        let method = if body.is_some() { "POST" } else { "GET" };
        let opts = Opts { headers: &headers, timeout: Duration::from_millis(TIMEOUT_MS), max_redirects: 3, allow_http: false };
        let res = match net {
            Net::Safe => safe_send(method, url, body, &opts).await,
            Net::Plain => plain_send(method, url, body, &opts).await,
        };
        let Ok(res) = res else { return Fetched::default() };
        // `res.headers.get`: several values joined with ", ".
        let types: Vec<String> = res.res.headers().get_all("content-type").iter().map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned()).collect();
        let content_type = (!types.is_empty()).then(|| types.join(", "));
        let status = Some(res.status);
        if !read {
            return Fetched { status, content_type, body: None };
        }
        // `TextDecoder().decode`: a leading BOM dropped, bad UTF-8 as U+FFFD.
        let body = read_capped(res, MAX_BYTES).await.map(|b| {
            let t = String::from_utf8_lossy(&b).into_owned();
            t.strip_prefix('\u{feff}').map(str::to_string).unwrap_or(t)
        });
        Fetched { status, content_type, body }
    };
    tokio::time::timeout(Duration::from_millis(TIMEOUT_MS), work).await.unwrap_or_default()
}

/// `mcpTools`: the tool names the store's MCP endpoint lists; None when it fails.
fn mcp_tools(answer: &Fetched) -> Option<Vec<String>> {
    if answer.status != Some(200) {
        return None;
    }
    let body = answer.body.as_deref().filter(|b| !b.is_empty())?;
    let reply: Value = serde_json::from_str(body).ok()?;
    // `reply.result?.tools ?? []`: a null reply throws (null); a primitive has no `result`.
    let tools = match &reply {
        Value::Null => return None,
        Value::Object(o) => match o.get("result") {
            None | Some(Value::Null) => None,
            Some(Value::Object(r)) => r.get("tools").filter(|t| !t.is_null()),
            Some(_) => None,
        },
        _ => None,
    };
    let Some(tools) = tools else { return Some(vec![]) };
    // `.flatMap` exists on arrays only; `t.name` throws on a null item.
    let Value::Array(list) = tools else { return None };
    let mut out = Vec::new();
    for t in list {
        match t {
            Value::Null => return None,
            Value::Object(o) => {
                if let Some(Value::String(n)) = o.get("name") {
                    out.push(n.clone());
                }
            }
            _ => {}
        }
    }
    Some(out)
}

/// The JS line terminators `.` does not match.
fn line_end(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// `s.replace(/[<chars>].*$/, '')`: cut at the first of `chars` after which no line terminator follows.
fn cut_tail(s: &str, chars: &[char]) -> String {
    for (i, c) in s.char_indices() {
        if chars.contains(&c) && !s[i..].chars().any(line_end) {
            return s[..i].to_string();
        }
    }
    s.to_string()
}

/// The procedure's probe of the store's site: the five first requests, the product page (the
/// first product in the sitemap) and its Markdown copy, and the page as each AI bot. Err where TS
/// throws (a sitemap address `new URL` refuses).
pub(super) async fn probe_site(net: Net, origin: &str) -> R<Probe> {
    let mcp_body = r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
    let (u_robots, u_llms, u_sitemap, u_feed, u_mcp) =
        (format!("{origin}/robots.txt"), format!("{origin}/llms.txt"), format!("{origin}/sitemap.xml"), format!("{origin}/products.json?limit=1"), format!("{origin}/api/mcp"));
    let (robots, llms, sitemap, feed, tools) = tokio::join!(
        probe(net, &u_robots, None, None, true),
        probe(net, &u_llms, None, None, true),
        probe(net, &u_sitemap, None, None, true),
        probe(net, &u_feed, None, None, false),
        probe(net, &u_mcp, None, Some(mcp_body), true),
    );
    static FIRST: OnceLock<Regex> = OnceLock::new();
    let first_re = FIRST.get_or_init(|| Regex::new(r"<loc>([^<]*/products/[^<]+)</loc>").expect("re"));
    let first = sitemap.body.as_deref().and_then(|b| first_re.captures(b)).map(|c| c[1].to_string()).filter(|s| !s.is_empty());
    let product_url = match first {
        Some(f) => {
            let u = url::Url::parse(&f).map_err(|_| Out::Fallback("sitemap product address new URL refuses (TS throws)".into()))?;
            (u.origin().ascii_serialization() == origin).then_some(f)
        }
        None => None,
    };
    let target = product_url.clone().unwrap_or_else(|| format!("{origin}/"));
    let md_url = product_url.as_ref().map(|p| format!("{}.md", cut_tail(p, &['?', '#'])));
    let (page, markdown, b0, b1, b2) = tokio::join!(
        async {
            match &product_url {
                Some(p) => Some(probe(net, p, None, None, true).await),
                None => None,
            }
        },
        async {
            match &md_url {
                Some(m) => Some(probe(net, m, None, None, true).await),
                None => None,
            }
        },
        probe(net, &target, Some(AGENT_BOTS[0].1), None, false),
        probe(net, &target, Some(AGENT_BOTS[1].1), None, false),
        probe(net, &target, Some(AGENT_BOTS[2].1), None, false),
    );
    let bots = [b0, b1, b2].iter().zip(AGENT_BOTS).map(|(f, (name, _))| (name.to_string(), f.status)).collect();
    Ok(Probe {
        origin: origin.to_string(),
        robots,
        llms,
        sitemap,
        product: match (page, product_url) {
            (Some(p), Some(u)) => Some((p, u)),
            _ => None,
        },
        bots,
        markdown,
        feed,
        mcp_tools: mcp_tools(&tools),
    })
}

/// `AgentProbe`.
pub(super) struct Probe {
    pub origin: String,
    pub robots: Fetched,
    pub llms: Fetched,
    pub sitemap: Fetched,
    pub product: Option<(Fetched, String)>,
    pub bots: Vec<(String, Option<u16>)>,
    pub markdown: Option<Fetched>,
    pub feed: Fetched,
    pub mcp_tools: Option<Vec<String>>,
}

// ---- robots.txt ---------------------------------------------------------------------------------

struct Group {
    agents: Vec<String>,
    rules: Vec<(bool, String)>,
}

fn js_trim(s: &str) -> &str {
    crate::procs::ai_client::js_trim(s)
}

fn u16len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `robotsGroups`.
fn robots_groups(text: &str) -> Vec<Group> {
    let mut groups: Vec<Group> = Vec::new();
    let mut reading_agents = false;
    for raw in text.split('\n') {
        let raw = raw.strip_suffix('\r').unwrap_or(raw);
        let stripped = cut_tail(raw, &['#']);
        let line = js_trim(&stripped);
        let Some(colon) = line.find(':') else { continue };
        let key = js_trim(&line[..colon]).to_lowercase();
        let value = js_trim(&line[colon + 1..]);
        if key == "user-agent" {
            if groups.is_empty() || !reading_agents {
                groups.push(Group { agents: vec![], rules: vec![] });
            }
            if let Some(g) = groups.last_mut() {
                g.agents.push(value.to_lowercase());
            }
            reading_agents = true;
        } else if (key == "allow" || key == "disallow") && !groups.is_empty() {
            reading_agents = false;
            if !value.is_empty() {
                if let Some(g) = groups.last_mut() {
                    g.rules.push((key == "allow", value.to_string()));
                }
            }
        } else {
            reading_agents = false;
        }
    }
    groups
}

/// `ruleMatches`: `*` is any run, a final `$` anchors.
fn rule_matches(pattern: &str, path: &str) -> bool {
    let anchored = pattern.ends_with('$');
    let body = if anchored { &pattern[..pattern.len() - 1] } else { pattern };
    let parts: Vec<String> = body.split('*').map(regex::escape).collect();
    let re = format!("^{}{}", parts.join(r"[^\n\r\u{2028}\u{2029}]*"), if anchored { "$" } else { "" });
    Regex::new(&re).is_ok_and(|r| r.is_match(path))
}

/// `robotsAllows(text, agent, path)`.
pub(super) fn robots_allows(text: &str, agent: &str, path: &str) -> bool {
    let groups = robots_groups(text);
    let name = agent.to_lowercase();
    let own: Vec<&Group> = groups.iter().filter(|g| g.agents.iter().any(|a| a != "*" && name.contains(a.as_str()))).collect();
    let chosen: Vec<&Group> = if own.is_empty() { groups.iter().filter(|g| g.agents.iter().any(|a| a == "*")).collect() } else { own };
    let mut best: Option<(bool, usize)> = None;
    for g in chosen {
        for (allow, p) in &g.rules {
            if !rule_matches(p, path) {
                continue;
            }
            let len = u16len(p);
            if best.is_none_or(|(_, l)| len > l || (len == l && *allow)) {
                best = Some((*allow, len));
            }
        }
    }
    best.map(|b| b.0).unwrap_or(true)
}

// ---- product page -------------------------------------------------------------------------------

/// `jsonLdNodes`: every JSON-LD node, `@graph` members included; broken blocks skipped.
fn json_ld_nodes(html: &str) -> Vec<Value> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r#"(?is)<script[^>]*type=["']application/ld\+json["'][^>]*>(.*?)</script>"#).expect("re"));
    let mut nodes = Vec::new();
    for m in re.captures_iter(html) {
        let Ok(data) = serde_json::from_str::<Value>(&m[1]) else { continue };
        let items = match data {
            Value::Array(a) => a,
            other => vec![other],
        };
        for item in items {
            if !item.is_object() {
                continue;
            }
            match item.get("@graph") {
                Some(Value::Array(g)) => nodes.extend(g.iter().cloned()),
                _ => nodes.push(item),
            }
        }
    }
    nodes
}

/// `String(v)` for the values a type can hold.
fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// `typeOf(n)`. A `@graph` member that is not an object reads its properties as undefined.
fn type_of(n: &Value) -> Vec<String> {
    match n.get("@type") {
        Some(Value::Array(a)) => a.iter().map(js_string).collect(),
        None | Some(Value::Null) => vec![String::new()],
        Some(t) => vec![js_string(t)],
    }
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `hasPrice(offers)`.
fn has_price(offers: Option<&Value>) -> bool {
    match offers {
        Some(Value::Array(a)) => a.iter().any(|x| has_price(Some(x))),
        Some(Value::Object(o)) => o.get("price").is_some_and(|p| !p.is_null()) || o.get("lowPrice").is_some_and(|p| !p.is_null()) || has_price(o.get("offers")),
        _ => false,
    }
}

/// `metaTag(html, name)`.
fn meta_tag(html: &str, name: &str) -> bool {
    Regex::new(&format!(r#"(?i)<meta[^>]+(?:property|name)=["']{}["'][^>]*>"#, regex::escape(name))).is_ok_and(|r| r.is_match(html))
}

/// One check of the report.
fn check(id: &str, pass: bool) -> crate::rpc::Obj {
    V::obj().set("id", id).set("pass", pass)
}

fn names(list: &[String]) -> V {
    V::A(list.iter().map(|s| V::S(s.clone())).collect())
}

/// `agentReadiness(probe, facts, now)`: every check in `AGENT_CHECK_IDS` order.
pub(super) fn grade(p: &Probe, ai_allowed: bool, products_no_sku: i64, checked_at: &str) -> V {
    let html = p.product.as_ref().and_then(|(f, _)| f.body.clone()).unwrap_or_default();
    let product_path = match &p.product {
        Some((_, u)) => url::Url::parse(u).map(|u| u.path().to_string()).unwrap_or_else(|_| "/products/".into()),
        None => "/products/".to_string(),
    };
    let nodes = json_ld_nodes(&html);
    let products: Vec<&Value> = nodes.iter().filter(|n| type_of(n).iter().any(|t| t == "Product" || t == "ProductGroup")).collect();
    let blocked: Vec<String> = p.bots.iter().filter(|(_, s)| *s != Some(200)).map(|(n, _)| n.clone()).collect();
    let robots_text = if ok(Some(&p.robots)) { p.robots.body.clone().unwrap_or_default() } else { String::new() };
    let disallowed: Vec<String> = if ai_allowed {
        ROBOTS_AGENTS.iter().filter(|a| !robots_allows(&robots_text, a, "/") || !robots_allows(&robots_text, a, &product_path)).map(|a| a.to_string()).collect()
    } else {
        ROBOTS_AGENTS.iter().map(|a| a.to_string()).collect()
    };
    static LOCS: OnceLock<Regex> = OnceLock::new();
    let locs = LOCS.get_or_init(|| Regex::new(r"<loc>[^<]*/products/[^<]+</loc>").expect("re"));
    let sitemap_products = p.sitemap.body.as_deref().map(|b| locs.find_iter(b).count()).unwrap_or(0);
    let group = products.iter().find(|n| type_of(n).iter().any(|t| t == "ProductGroup"));
    let single = products.iter().find(|n| type_of(n).iter().any(|t| t == "Product"));
    let single_offer = single.is_some_and(|s| {
        let offers = s.get("offers");
        truthy(offers)
            && !matches!(offers, Some(Value::Array(_)))
            && match offers {
                Some(Value::Object(o)) => o.get("@type") != Some(&Value::String("AggregateOffer".into())),
                _ => true,
            }
    });
    static MD_LINK: OnceLock<Regex> = OnceLock::new();
    let md_link = MD_LINK.get_or_init(|| Regex::new(r#"(?i)<link[^>]+type=["']text/markdown["'][^>]*>"#).expect("re"));
    let checks: Vec<(bool, V)> = vec![
        {
            let pass = !p.bots.is_empty() && blocked.is_empty();
            (pass, check("bots_allowed", pass).set("names", names(&blocked)).build())
        },
        {
            let pass = ok(Some(&p.robots)) && disallowed.is_empty();
            (pass, check("robots_allows_ai", pass).set("names", names(&disallowed)).build())
        },
        {
            let pass = ok(Some(&p.llms)) && p.llms.body.as_deref().is_some_and(|b| !js_trim(b).is_empty());
            (pass, check("llms_txt", pass).build())
        },
        {
            let pass = ok(Some(&p.sitemap)) && sitemap_products > 0;
            (pass, check("sitemap_products", pass).set("count", sitemap_products as i64).build())
        },
        {
            let pass = products.iter().any(|n| has_price(n.get("offers")) || truthy(n.get("hasVariant")));
            (pass, check("product_data", pass).build())
        },
        {
            let pass = group.is_some_and(|g| matches!(g.get("hasVariant"), Some(Value::Array(_)))) || (group.is_none() && single_offer);
            (pass, check("product_variants", pass).build())
        },
        {
            let pass = meta_tag(&html, "product:price:amount") || meta_tag(&html, "og:price:amount");
            (pass, check("price_tags", pass).build())
        },
        {
            let pass = md_link.is_match(&html) && ok(p.markdown.as_ref()) && p.markdown.as_ref().and_then(|m| m.content_type.as_deref()).unwrap_or("").contains("markdown");
            (pass, check("markdown_copy", pass).build())
        },
        {
            let pass = ok(Some(&p.feed)) && p.feed.content_type.as_deref().unwrap_or("").contains("json");
            (pass, check("product_feed", pass).build())
        },
        {
            let pass = p.mcp_tools.as_ref().is_some_and(|t| t.iter().any(|x| x == "search_catalog"));
            (pass, check("mcp_endpoint", pass).build())
        },
        {
            let pass = products_no_sku == 0;
            (pass, check("products_have_sku", pass).set("count", products_no_sku).build())
        },
    ];
    let passed = checks.iter().filter(|(p, _)| *p).count() as i64;
    V::obj()
        .set("origin", p.origin.clone())
        .set("checks", V::A(checks.into_iter().map(|(_, v)| v).collect()))
        .set("passed", passed)
        .set("checkedAt", checked_at)
        .build()
}

/// A field of the parsed preferences (`parsePreferences` output).
fn pref_bool(prefs: &Value, part: &str, key: &str) -> bool {
    prefs.get(part).and_then(|p| p.get(key)).and_then(Value::as_bool).unwrap_or(false)
}

/// `seo.agentReadiness`.
pub(super) async fn agent_readiness(ctx: &Ctx<'_>) -> R<V> {
    let store = ctx.scope.member.store_id;
    // `primaryStoreHostname`.
    let host = query_opt_c(
        ctx,
        r#"select "hostname" from "store_domain" where ("store_domain"."store_id" = $1 and "store_domain"."is_primary" = true and "store_domain"."status" = 'active')"#,
        &[&store],
    )
    .await?
    .map(|r| r.get::<_, String>(0));
    // A development store's `*.localhost` is no public site either.
    let Some(host) = host.filter(|h| !h.is_empty() && !(h == "localhost" || h.ends_with(".localhost"))) else { return Ok(V::Null) };
    let raw: Option<Value> = query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&store]).await?.and_then(|r| r.get(0));
    let prefs = crate::rpc::encode(&crate::procs::store_prefs::preferences_of(raw.as_ref()), &mut vec![], &mut vec![]);
    // `searchIndexable(prefs) && prefs.indexing.aiCrawlers`.
    let ai_allowed = !pref_bool(&prefs, "password", "enabled") && pref_bool(&prefs, "indexing", "searchEngines") && pref_bool(&prefs, "indexing", "aiCrawlers");
    let no_sku = query_opt_c(
        ctx,
        r#"select count(distinct "variant"."product_id")::int from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("product"."status" = 'active' and "product"."is_system_test" = false and "product"."is_gift_card" = false and "variant"."archived_at" is null and "variant"."hidden_on_store" = false and ("variant"."sku" is null or trim("variant"."sku") = '') and ("variant"."barcode" is null or trim("variant"."barcode") = ''))"#,
        &[],
    )
    .await?
    .map(|r| r.get::<_, i32>(0) as i64)
    .unwrap_or(0);
    let now = crate::rpc::iso(&super::cart::js_now());
    let probe = probe_site(Net::Safe, &format!("https://{host}")).await?;
    Ok(grade(&probe, ai_allowed, no_sku, &now))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::{get, post};

    #[test]
    fn robots_like_ts() {
        let txt = "User-agent: *\nDisallow: /admin\n\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\nAllow: /products/$\n";
        assert!(robots_allows(txt, "OAI-SearchBot", "/"));
        assert!(!robots_allows(txt, "OAI-SearchBot", "/admin/x"));
        assert!(!robots_allows(txt, "GPTBot", "/"));
        assert!(robots_allows(txt, "GPTBot", "/products/"));
        assert!(!robots_allows(txt, "GPTBot", "/products/mouse"));
        // Comments, CRLF, wildcards; an Allow wins a tie.
        let t2 = "user-agent: claude # the bots\r\ndisallow: /*.json\r\nallow: /*.json\r\n";
        assert!(robots_allows(t2, "Claude-User", "/a.json"));
        assert!(robots_allows("", "GPTBot", "/"));
    }

    #[test]
    fn tails_cut_like_js() {
        assert_eq!(cut_tail("https://a/p/x?v=1#t", &['?', '#']), "https://a/p/x");
        assert_eq!(cut_tail("a # b", &['#']), "a ");
        assert_eq!(cut_tail("a # b\rc", &['#']), "a # b\rc");
    }

    #[test]
    fn mcp_answers() {
        let f = |b: &str| Fetched { status: Some(200), content_type: None, body: Some(b.into()) };
        assert_eq!(mcp_tools(&f(r#"{"result":{"tools":[{"name":"search_catalog"},{"x":1},5]}}"#)), Some(vec!["search_catalog".to_string()]));
        assert_eq!(mcp_tools(&f(r#"{"error":{}}"#)), Some(vec![]));
        assert_eq!(mcp_tools(&f("null")), None);
        assert_eq!(mcp_tools(&f(r#"{"result":{"tools":[null]}}"#)), None);
        assert_eq!(mcp_tools(&f("nope")), None);
        assert_eq!(mcp_tools(&Fetched { status: Some(500), content_type: None, body: Some("{}".into()) }), None);
    }

    fn page() -> String {
        r#"<html><head><meta property="og:price:amount" content="10"><link rel="alternate" type="text/markdown" href="x.md">
<script type="application/ld+json">{"@graph":[{"@type":"ProductGroup","hasVariant":[{"@type":"Product","offers":{"price":1}}]}]}</script>
<script type="application/ld+json">{broken</script></head></html>"#
            .to_string()
    }

    /// A local fake of a store's site; the probes reach it with `Net::Plain`.
    async fn fake_site() -> (String, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let o2 = origin.clone();
        let app = axum::Router::new()
            .route("/robots.txt", get(|| async { "User-agent: *\nAllow: /\n" }))
            .route("/llms.txt", get(|| async { "# Shop\n" }))
            .route("/sitemap.xml", get(move || {
                let o = o2.clone();
                async move { format!("<urlset><url><loc>{o}/products/mouse?x=1</loc></url><url><loc>{o}/products/pad</loc></url></urlset>") }
            }))
            .route("/products.json", get(|| async { ([("content-type", "application/json")], "{}") }))
            .route("/api/mcp", post(|| async { r#"{"result":{"tools":[{"name":"search_catalog"}]}}"# }))
            .route("/products/mouse", get(|| async { ([("content-type", "text/html")], page()) }))
            .route("/products/mouse.md", get(|| async { ([("content-type", "text/markdown; charset=utf-8")], "# Mouse") }));
        let h = tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        (origin, h)
    }

    #[tokio::test]
    async fn probes_a_local_fake_and_grades() {
        let (origin, h) = fake_site().await;
        let p = probe_site(Net::Plain, &origin).await.ok().expect("probe");
        assert_eq!(p.product.as_ref().map(|(_, u)| u.clone()), Some(format!("{origin}/products/mouse?x=1")));
        assert_eq!(p.markdown.as_ref().and_then(|m| m.status), Some(200));
        assert_eq!(p.feed.body, None);
        let out = crate::rpc::encode(&grade(&p, true, 2, "2026-12-29T00:00:00.000Z"), &mut vec![], &mut vec![]);
        let pass: Vec<(String, bool)> = out["checks"].as_array().unwrap().iter().map(|c| (c["id"].as_str().unwrap().to_string(), c["pass"].as_bool().unwrap())).collect();
        let want = [
            ("bots_allowed", true),
            ("robots_allows_ai", true),
            ("llms_txt", true),
            ("sitemap_products", true),
            ("product_data", true),
            ("product_variants", true),
            ("price_tags", true),
            ("markdown_copy", true),
            ("product_feed", true),
            ("mcp_endpoint", true),
            ("products_have_sku", false),
        ];
        assert_eq!(pass, want.iter().map(|(a, b)| (a.to_string(), *b)).collect::<Vec<_>>());
        assert_eq!(out["passed"], 10);
        assert_eq!(out["checks"][3]["count"], 2);
        assert_eq!(out["checks"][10]["count"], 2);
        assert_eq!(out["checks"][0]["names"], serde_json::json!([]));
        // With AI crawlers off every robots agent is listed.
        let off = crate::rpc::encode(&grade(&p, false, 0, "x"), &mut vec![], &mut vec![]);
        assert_eq!(off["checks"][1]["names"].as_array().unwrap().len(), 7);
        h.abort();
    }

    #[tokio::test]
    async fn a_dead_site_fails_every_probe() {
        // Nothing listens on this port: every request is `status: null`.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        drop(listener);
        let p = probe_site(Net::Plain, &origin).await.ok().expect("probe");
        assert!(p.product.is_none() && p.markdown.is_none());
        assert!(p.bots.iter().all(|(_, s)| s.is_none()));
        let out = crate::rpc::encode(&grade(&p, true, 0, "x"), &mut vec![], &mut vec![]);
        assert_eq!(out["passed"], 1);
        assert_eq!(out["checks"][0]["names"], serde_json::json!(["ClaudeBot", "GPTBot", "PerplexityBot"]));
    }
}
