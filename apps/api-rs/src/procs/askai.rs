//! `ai.assistant`, the admin's AI bar (Ask AI), in Rust (unswept until the `askai` sweep says
//! otherwise): `services/ai/assistant/assistant.ts` `runAssistant` + packages/ai `streamAnswer`
//! + the AI SDK's `streamText` tool loop, answered as oRPC's event iterator (`text/event-stream`).
//!
//! The call, like TS:
//! 1. Before the first byte (one store transaction, committed): session, membership, the
//!    `canDetached(ASSISTANT_PERMISSIONS)` check, the input (zod program `in_ai_assistant`), the
//!    AI gate (`ai_client::start_call`: platform switch, burst limit, feature switch, quota, the
//!    counted call) and the page line (`page-context.ts`, read under RLS). A refusal here is the
//!    normal oRPC JSON error. Anything api-rs does not do exactly hands back here (501): a theme
//!    outline (the theme editor's tools), a store not on INR + Asia/Kolkata (the tools format
//!    for India), OpenRouter (only the AI Gateway's stream is ported), the offline mock model.
//! 2. The tool loop (`streamText` with `stopWhen: isStepCount(maxSteps)`): one model request per
//!    step (the same body the SDK sends: `ai_client::headers`/`url`, tools in TS's order, the
//!    conversation with tool calls and results), each tool call parsed with the tool's zod
//!    program (`askai_t_<tool>`), run in its own store transaction (TS's `withStore`), its
//!    table kept for the admin (`detachTable`), and turned into the browser's events exactly as
//!    `runAssistant` maps the SDK's parts: `text`, `source` (running / done / failed), `proposal`,
//!    `error`, `done`. Then the tokens (`finishAiCall`, own transaction, errors ignored).
//! 3. The body: oRPC's event stream (`: \n\n`, then `event: message\ndata: {"json":…}` per
//!    event, `event: done\ndata: {}` at the end). Streamed as it happens: each event goes out
//!    the moment it is made, and the model's words are read chunk by chunk, so the merchant sees
//!    the answer word by word like TS (the bytes are the same, less the keep-alive comments TS
//!    writes while it waits).
//!
//! Read tools live in `askai_reads_a.rs` / `askai_reads_b.rs`, proposals and approvals in
//! `askai_actions*.rs`, shared formatting in `askai_kit.rs`; tool descriptions, JSON schemas and
//! the instructions come from the TS tools (`tools/askai_gen.ts` → `consts/askai.json`).
use super::ai_client::{self, Provider, Usage};
use super::askai_kit::{call_inputs, detach_table, today_long, ToolEnv};
use super::{query_opt_c, R};
use crate::rpc::{self, Out, RpcError, V};
use crate::{konst, zprog, Ctx};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};

const FAILED: &str = "Sorry, I could not answer that just now. Please try again in a moment.";

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn consts() -> &'static Value {
    konst!("askai")
}

/// `ASSISTANT_PERMISSIONS`: every read tool's and propose tool's permission, first seen first.
pub fn assistant_permissions() -> Vec<&'static str> {
    let mut out: Vec<&'static str> = Vec::new();
    // Read tools in READ_TOOL_PERMISSION's order put analytics.read first, as the tools list does.
    for t in consts()["tools"].as_array().into_iter().flatten() {
        if let Some(p) = t["permission"].as_str() {
            if !out.contains(&p) {
                out.push(p);
            }
        }
    }
    out
}

/// The store's MCP server (`next_routes::mcp`): `read.input.safeParse(args)` with the read tool's
/// zod program. `Ok(None)`: zod refuses it; `Err`: not expressible here (hand back).
pub fn mcp_parse_read(name: &str, raw: &Value) -> Result<Option<Value>, String> {
    let Some(prog) = tool_prog(name) else { return Err(format!("no zod program for {name}")) };
    super::zparse::safe_parse(prog, raw)
}

/// The store's MCP server: one read tool's `run(parsed)` with a fresh taint, as
/// `callMcpTool` builds its `ToolEnv` (the store's facts, the grant's `customers.read`). The
/// output is the tool's own, table included (MCP gets it whole). None: not a read tool here.
#[allow(clippy::too_many_arguments)]
pub async fn mcp_run_read(
    name: &str,
    ctx: &Ctx<'_>,
    store: (String, String, String, String),
    user_id: String,
    email: String,
    read_customers: bool,
    input: &Value,
) -> Option<R<Value>> {
    let env = ToolEnv {
        store_id: ctx.scope.member.store_id,
        user_id,
        email,
        store_name: store.0,
        store_slug: store.1,
        currency: store.2,
        timezone: store.3,
        flagged: AtomicBool::new(false),
        proposals: AtomicU32::new(0),
        step_base: AtomicU32::new(0),
        read_inbox: false,
        read_customers,
    };
    if let Some(r) = super::askai_reads_a::run(name, ctx, &env, input).await {
        return Some(r);
    }
    super::askai_reads_b::run(name, ctx, &env, input).await
}

/// The tool names in ACTIONS (every propose tool, offered or not).
fn is_action(name: &str) -> bool {
    consts()["tools"].as_array().into_iter().flatten().any(|t| t["kind"] == "propose" && t["name"] == name)
}

/// One tool's zod program.
fn tool_prog(name: &str) -> Option<&'static Value> {
    Some(match name {
        "salesSummary" => zprog!("askai_t_salesSummary"),
        "topProducts" => zprog!("askai_t_topProducts"),
        "pendingOrders" => zprog!("askai_t_pendingOrders"),
        "abandonedCheckouts" => zprog!("askai_t_abandonedCheckouts"),
        "stockSummary" => zprog!("askai_t_stockSummary"),
        "lowStock" => zprog!("askai_t_lowStock"),
        "slowMovers" => zprog!("askai_t_slowMovers"),
        "orderRates" => zprog!("askai_t_orderRates"),
        "findProducts" => zprog!("askai_t_findProducts"),
        "productDetails" => zprog!("askai_t_productDetails"),
        "listCollections" => zprog!("askai_t_listCollections"),
        "orderDetails" => zprog!("askai_t_orderDetails"),
        "storeSearch" => zprog!("askai_t_storeSearch"),
        "analyticsQuery" => zprog!("askai_t_analyticsQuery"),
        "proposeDiscount" => zprog!("askai_t_proposeDiscount"),
        "proposeCollection" => zprog!("askai_t_proposeCollection"),
        "proposePriceChange" => zprog!("askai_t_proposePriceChange"),
        "proposeProductUpdate" => zprog!("askai_t_proposeProductUpdate"),
        "proposeOrderNote" => zprog!("askai_t_proposeOrderNote"),
        _ => return None,
    })
}

// ---- the event stream ------------------------------------------------------------------------

/// oRPC's event stream as it is written: the opening comment, then one `message` per event.
struct Events {
    out: tokio::sync::mpsc::UnboundedSender<String>,
}

impl Events {
    fn new(out: tokio::sync::mpsc::UnboundedSender<String>) -> Self {
        let _ = out.send(String::from(": \n\n"));
        Events { out }
    }
    /// Sends one frame now; a closed browser just stops hearing (the loop still finishes and
    /// meters the call, like TS's generator running to its end).
    fn send(&self, s: String) {
        let _ = self.out.send(s);
    }
    /// `event: message\ndata: <{json, meta}>` for one yielded value.
    fn push(&mut self, v: &V) {
        let mut meta = Vec::new();
        let json = rpc::encode(v, &mut Vec::new(), &mut meta);
        let data = rpc::wire(json, meta);
        self.send(format!("event: message\ndata: {data}\n\n"));
    }
    fn text(&mut self, delta: &str) {
        self.push(&V::obj().set("type", "text").set("delta", delta).build());
    }
    fn error(&mut self) {
        self.push(&V::obj().set("type", "error").set("message", FAILED).build());
    }
    /// The generator's end: `{ type: 'done' }`, then oRPC's `done` event for the return value.
    fn finish(mut self) {
        self.push(&V::obj().set("type", "done").build());
        self.send("event: done\ndata: {}\n\n".to_string());
    }
}

fn sse_response(rx: tokio::sync::mpsc::UnboundedReceiver<String>) -> Response {
    let stream = futures_util::stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|s| (Ok::<_, std::convert::Infallible>(axum::body::Bytes::from(s)), rx))
    });
    let mut r = Response::new(axum::body::Body::from_stream(stream));
    *r.status_mut() = StatusCode::OK;
    r.headers_mut().insert(axum::http::header::CONTENT_TYPE, axum::http::HeaderValue::from_static("text/event-stream"));
    r.headers_mut().insert("x-api-rs", axum::http::HeaderValue::from_static("1"));
    r
}

/// `POST /api/rpc/ai/assistant`.
pub async fn serve(st: std::sync::Arc<crate::AppState>, headers: &HeaderMap, raw: Value) -> Response {
    let started = std::time::Instant::now();
    let out = answer(st, headers, raw).await;
    let tag = match &out {
        Ok(_) => "ok (stream)".to_string(),
        Err(Out::Err(e)) => e.code.to_string(),
        Err(Out::Fallback(r)) => format!("fallback ({r})"),
        Err(Out::Ok(_)) => "ok".to_string(),
    };
    println!("rpc ai.assistant {tag} {:.1}ms", started.elapsed().as_secs_f64() * 1000.0);
    match out {
        Ok(rx) => sse_response(rx),
        Err(o) => rpc::into_response(o),
    }
}

/// What the first transaction settles before the loop.
struct Prepared {
    scope: crate::scope::Scope,
    session: crate::auth::Session,
    actor: String,
    input: Value,
    store: (String, String, String, String),
    call: ai_client::Started,
    page: String,
}

async fn set_store(tx: &deadpool_postgres::Transaction<'_>, sid: &str, actor: &str) -> R<()> {
    tx.query("select set_config('app.store_id', $1, true), set_config('app.actor_name', $2, true)", &[&sid, &actor])
        .await
        .map_err(|e| back(format!("db: {e}")))?;
    Ok(())
}

async fn answer(st: std::sync::Arc<crate::AppState>, headers: &HeaderMap, raw: Value) -> Result<tokio::sync::mpsc::UnboundedReceiver<String>, Out> {
    let st_arc = st.clone();
    let st: &crate::AppState = &st;
    if let Some(why) = crate::step_up::refuse_all("ai.assistant", &raw) {
        return Err(back(why));
    }
    let mut client = st.pool.get().await.map_err(|e| back(format!("pool: {e}")))?;
    let now = chrono::Utc::now();
    let session = crate::auth::session(&client, headers, &st.secret, now).await?;
    let member = crate::scope::membership(&client, &session).await?;
    let actor = {
        let n = session.name.trim();
        if n.is_empty() {
            session.email.clone()
        } else {
            n.to_string()
        }
    };
    let prepared = {
        let tx = client.transaction().await.map_err(|e| back(format!("db: {e}")))?;
        let sid = member.store_id.to_string();
        set_store(&tx, &sid, &actor).await?;
        let wanted = assistant_permissions();
        let scope = crate::scope::scope_for(&tx, member, &wanted).await?;
        let input = match super::zparse::safe_parse(zprog!("in_ai_assistant"), &raw) {
            Ok(Some(v)) => v,
            Ok(None) => return Err(back("input refused (TS answers its own 400)")),
            Err(why) => return Err(back(format!("input: {why}"))),
        };
        if input.get("theme").is_some_and(|t| !t.is_null()) {
            return Err(back("theme editor outline: the theme tools are TS's"));
        }
        let ctx = Ctx { tx: &tx, scope: &scope, session: &session, headers, keys: &st.keys, redis: st.redis.as_ref() };
        // aiStoreFacts (admitAiCall reads it too).
        let store = match query_opt_c(&ctx, r#"select "name", "slug", "currency", "timezone" from "store" where "store"."id" = $1"#, &[&scope.member.store_id]).await? {
            Some(r) => (r.get::<_, String>(0), r.get::<_, String>(1), r.get::<_, String>(2), r.get::<_, String>(3)),
            None => ("your store".to_string(), String::new(), "INR".to_string(), "Asia/Kolkata".to_string()),
        };
        if store.2 != "INR" || store.3 != "Asia/Kolkata" {
            return Err(back("store not on INR + Asia/Kolkata (the tools format for India)"));
        }
        if matches!(ai_client::provider()?, Some(Provider::OpenRouter { .. })) {
            return Err(back("OpenRouter: only the AI Gateway stream is ported"));
        }
        let call = ai_client::start_call(&ctx, "assistant").await?;
        let page = match page_line(&ctx, &input["page"]).await {
            Ok(p) => p,
            Err(e) => {
                ai_client::undo_hit(&ctx, &call).await;
                return Err(e);
            }
        };
        drop(ctx);
        tx.commit().await.map_err(|e| Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, format!("{e}"))))?;
        Prepared { scope, session: session.clone(), actor: actor.clone(), input, store, call, page }
    };
    // The loop runs on its own task so the answer streams while it works.
    let (tx_out, rx) = tokio::sync::mpsc::unbounded_channel();
    let headers = headers.clone();
    tokio::spawn(async move {
        run_loop(&st_arc, &mut client, &headers, prepared, Events::new(tx_out)).await;
    });
    Ok(rx)
}

// ---- page-context.ts ---------------------------------------------------------------------------

fn list_line(page: &str) -> &'static str {
    match page {
        "home" => "Home (the dashboard)",
        "products" => "the Products list",
        "collections" => "the Collections list",
        "orders" => "the Orders list",
        "discounts" => "the Discounts page",
        "customers" => "the Customers list",
        "analytics" => "Analytics",
        "markets" => "the Markets page (countries the store sells to)",
        "rollouts" => "the Rollouts page (scheduled theme, checkout and discount changes)",
        "settings" => "Settings",
        _ => "a page of the admin",
    }
}

/// `name(text)`: `guardData(text, 120).text` with double quotes made single.
fn page_name(text: &str) -> R<String> {
    Ok(ai_client::guard_data(text, 120).ok_or_else(|| back("page name cut inside an emoji"))?.replace('"', "'"))
}

fn uuid_of(v: &Value) -> Option<uuid::Uuid> {
    v.as_str().and_then(|s| uuid::Uuid::parse_str(s).ok())
}

async fn page_line(ctx: &Ctx<'_>, page: &Value) -> R<String> {
    let kind = page["page"].as_str().unwrap_or("other");
    let id = uuid_of(&page["entityId"]);
    let mut base: Option<String> = None;
    match (kind, id) {
        ("product", Some(id)) => {
            if let Some(r) = query_opt_c(ctx, r#"select "title", "handle" from "product" where "product"."id" = $1"#, &[&id]).await? {
                base = Some(format!("the product \"{}\" (handle: {})", page_name(&r.get::<_, String>(0))?, r.get::<_, String>(1)));
            }
        }
        ("collection", Some(id)) => {
            if let Some(r) = query_opt_c(ctx, r#"select "title", "handle" from "collection" where "collection"."id" = $1"#, &[&id]).await? {
                base = Some(format!("the collection \"{}\" (handle: {})", page_name(&r.get::<_, String>(0))?, r.get::<_, String>(1)));
            }
        }
        ("order", Some(id)) => {
            if let Some(r) = query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&id]).await? {
                base = Some(format!("order #{}", r.get::<_, i32>(0)));
            }
        }
        ("theme-editor", Some(id)) => {
            if let Some(r) = query_opt_c(ctx, r#"select "name", "role" from "theme" where "theme"."id" = $1"#, &[&id]).await? {
                let role: String = r.get(1);
                let state = if role == "main" { "the live, published theme" } else { "not published" };
                base = Some(format!("the theme editor (Customize) for the theme \"{}\" ({state})", page_name(&r.get::<_, String>(0))?));
            }
        }
        _ => {}
    }
    let base = match base {
        Some(b) => b,
        None if kind == "theme-editor" => "the theme editor (Customize)".to_string(),
        None if kind == "customer" => "a customer's page (no customer details are shared)".to_string(),
        None => list_line(kind).to_string(),
    };
    Ok(format!("{base}{}", selection_line(ctx, page).await?))
}

/// The ticked rows in the order the merchant ticked them (`selectionLine`).
async fn selection_line(ctx: &Ctx<'_>, page: &Value) -> R<String> {
    let ids: Vec<uuid::Uuid> = page["selectedIds"].as_array().into_iter().flatten().filter_map(uuid_of).collect();
    let raw_count = page["selectedIds"].as_array().map(|a| a.len()).unwrap_or(0);
    if raw_count == 0 {
        return Ok(String::new());
    }
    let kind = page["page"].as_str().unwrap_or("other");
    let (noun, names): (&str, Vec<String>) = match kind {
        "products" | "collections" => {
            let table = if kind == "products" { "product" } else { "collection" };
            let sql = format!(r#"select "title", "handle" from "{table}" where "{table}"."id" = any($1) order by array_position($1, "{table}"."id")"#);
            let rows = super::query_c(ctx, &sql, &[&ids]).await?;
            let mut names = Vec::new();
            for r in &rows {
                names.push(format!("\"{}\" (handle: {})", page_name(&r.get::<_, String>(0))?, r.get::<_, String>(1)));
            }
            (kind, names)
        }
        "orders" => {
            let rows = super::query_c(ctx, r#"select "number" from "order" where "order"."id" = any($1) order by array_position($1, "order"."id")"#, &[&ids]).await?;
            ("orders", rows.iter().map(|r| format!("#{}", r.get::<_, i32>(0))).collect())
        }
        "customers" => return Ok(format!(" The merchant has ticked {raw_count} customers in the list (no customer details are shared).")),
        _ => return Ok(String::new()),
    };
    if names.is_empty() {
        return Ok(String::new());
    }
    let shown = names.iter().take(30).cloned().collect::<Vec<_>>().join(", ");
    let more = if names.len() > 30 { format!(" and {} more", names.len() - 30) } else { String::new() };
    Ok(format!(
        " The merchant has ticked {} {noun} in the list: {shown}{more}. When the message says \"these\", \"selected\", \"them\" or does not name {noun}, it means exactly these ticked {noun}, not any named earlier in the conversation.",
        names.len()
    ))
}

// ---- the model requests --------------------------------------------------------------------------

/// A JS number as JSON.stringify writes it.
fn js_num(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9e15 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

fn http() -> &'static reqwest::Client {
    static C: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().timeout(std::time::Duration::from_secs(180)).build().unwrap_or_default())
}

/// One streamed request with the SDK's retry (`maxRetries: 1`: once more after 2 s on
/// 408/409/429/5xx or a network error). Err = the step fails (TS: an `error` part).
async fn post(p: &Provider, model: &str, body: &Value) -> Result<reqwest::Response, String> {
    let mut last = String::new();
    for attempt in 0..2 {
        if attempt > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(2_000)).await;
        }
        let mut req = http().post(ai_client::url(p)).body(body.to_string());
        for (k, v) in ai_client::headers(p, model, true) {
            req = req.header(k, v);
        }
        match req.send().await {
            Err(e) => last = format!("network: {e}"),
            Ok(res) => {
                let status = res.status().as_u16();
                if (200..300).contains(&status) {
                    return Ok(res);
                }
                last = format!("model status {status}");
                if !matches!(status, 408 | 409 | 429 | 500..=599) {
                    break;
                }
            }
        }
    }
    Err(last)
}

/// Takes the finished SSE blocks out of `pending` (all of it at the end of the body) and
/// returns their `data:` frames. Bytes, so a character split across chunks stays whole.
fn take_frames(pending: &mut Vec<u8>, end: bool) -> Vec<String> {
    let cut = if end { pending.len() } else { pending.windows(2).rposition(|w| w == b"\n\n").map(|i| i + 2).unwrap_or(0) };
    let done: Vec<u8> = pending.drain(..cut).collect();
    sse_frames(&String::from_utf8_lossy(&done))
}

/// The `data:` frames of an SSE body.
fn sse_frames(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for block in text.replace("\r\n", "\n").split("\n\n") {
        let data: Vec<&str> = block.lines().filter_map(|l| l.strip_prefix("data:")).map(|d| d.strip_prefix(' ').unwrap_or(d)).collect();
        if !data.is_empty() {
            out.push(data.join("\n"));
        }
    }
    out
}

/// A message of the conversation in the gateway's prompt terms.
enum PMsg {
    User(String),
    Assistant(Vec<Value>),
    Tool(Vec<Value>),
}

fn prompt(instructions: &str, msgs: &[PMsg]) -> Value {
    let mut out = vec![json!({ "role": "system", "content": instructions })];
    for m in msgs {
        out.push(match m {
            PMsg::User(t) => json!({ "role": "user", "content": [{ "type": "text", "text": t }] }),
            PMsg::Assistant(parts) => json!({ "role": "assistant", "content": parts }),
            PMsg::Tool(parts) => json!({ "role": "tool", "content": parts }),
        });
    }
    Value::Array(out)
}

/// A tool call of one step, as the SDK parsed it.
struct Call {
    id: String,
    name: String,
    /// The zod-parsed input (valid) or the raw input (invalid).
    input: Value,
    /// Raw input text (for the invalid-input error).
    raw: String,
    valid: bool,
    known: bool,
}

static REF_SEQ: AtomicU64 = AtomicU64::new(0);

/// `randomUUID().slice(0, 8)`: eight hex digits, only used to find the call again.
fn short_ref() -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0).to_le_bytes());
    h.update(REF_SEQ.fetch_add(1, Ordering::Relaxed).to_le_bytes());
    h.update(std::process::id().to_le_bytes());
    h.finalize().iter().take(4).map(|b| format!("{b:02x}")).collect()
}

/// `factsOf(output)`: facts with string label and value; shared strings.
fn facts_of(output: &Value) -> (Value, Value) {
    let facts: Vec<Value> = output
        .get("facts")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|f| f.get("label").is_some_and(Value::is_string) && f.get("value").is_some_and(Value::is_string))
        .cloned()
        .collect();
    let shared: Vec<Value> = output.get("shared").and_then(Value::as_array).into_iter().flatten().filter(|s| s.is_string()).cloned().collect();
    (Value::Array(facts), Value::Array(shared))
}

/// `sourcesOf(output)`: well-formed `storeSearch` hits.
fn sources_of(output: &Value) -> Value {
    const KINDS: [&str; 6] = ["product", "policy", "page", "article", "knowledge", "reply"];
    Value::Array(
        output
            .get("sources")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|s| {
                s.get("title").is_some_and(Value::is_string)
                    && s.get("href").and_then(Value::as_str).is_some_and(|h| h.starts_with('/'))
                    && s.get("kind").and_then(Value::as_str).is_some_and(|k| KINDS.contains(&k))
            })
            .cloned()
            .collect(),
    )
}

fn source_event(id: &str, tool: &str, status: &str, facts: Value, shared: Value, inputs: Value, table: Option<Value>, sources: Value) -> V {
    V::obj()
        .set("type", "source")
        .set("id", id)
        .set("tool", tool)
        .set("status", status)
        .set("facts", V::J(facts))
        .set("shared", V::J(shared))
        .set("inputs", V::J(inputs))
        .set("table", V::J(table.unwrap_or(Value::Null)))
        .set("sources", V::J(sources))
        .build()
}

/// What the SDK hands the model for a tool that threw (`errorMode: "text"`: `error.toString()`).
/// TS's own message is not known here; Rust's tools fail only on database errors.
fn thrown_error_text() -> String {
    "Error: Failed query".to_string()
}

/// The SDK's `NoSuchToolError` / `InvalidToolInputError` as `error.toString()`. Wrong-typed
/// fields get zod's issue list; other invalid inputs keep a short text (known gap).
fn invalid_error_text(c: &Call, offered: &[String]) -> String {
    if !c.known {
        return format!("AI_NoSuchToolError: Model tried to call unavailable tool '{}'. Available tools: {}.", c.name, offered.join(", "));
    }
    let detail = type_issues(&c.name, &c.input).unwrap_or_else(|| "ZodError: invalid input".to_string());
    format!("AI_InvalidToolInputError: Invalid input for tool {}: AI_TypeValidationError: Type validation failed: Value: {}.\nError message: {detail}", c.name, c.input)
}

/// zod 4's `error.message` (`JSON.stringify(issues, null, 2)`) when the only problems are
/// top-level fields of the wrong type: one `invalid_type` issue per field, in schema order.
/// Checked by parsing again without those fields; anything else stays the short text.
fn type_issues(tool: &str, input: &Value) -> Option<String> {
    let prog = tool_prog(tool)?;
    let obj = input.as_object()?;
    let keys = prog.get("keys")?.as_array()?;
    let js_type = |v: &Value| match v {
        Value::String(_) => "string",
        Value::Number(_) => "number",
        Value::Bool(_) => "boolean",
        Value::Null => "null",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    };
    let mut issues = Vec::new();
    let mut rest = obj.clone();
    for k in keys {
        let (Some(name), Some(mut sch)) = (k.get(0).and_then(Value::as_str), k.get(1)) else { return None };
        let Some(v) = obj.get(name) else { continue };
        while matches!(sch.get("t").and_then(Value::as_str), Some("def" | "opt")) {
            sch = sch.get("inner")?;
        }
        let want = match sch.get("t").and_then(Value::as_str)? {
            "num" => "number",
            "str" => "string",
            "bool" => "boolean",
            _ => continue,
        };
        let got = js_type(v);
        if got != want {
            issues.push(json!({ "expected": want, "code": "invalid_type", "path": [name], "message": format!("Invalid input: expected {want}, received {got}") }));
            rest.remove(name);
        }
    }
    if issues.is_empty() || !matches!(super::zparse::safe_parse(prog, &Value::Object(rest)), Ok(Some(_))) {
        return None;
    }
    serde_json::to_string_pretty(&Value::Array(issues)).ok()
}

async fn run_loop(st: &crate::AppState, client: &mut deadpool_postgres::Client, headers: &HeaderMap, p: Prepared, mut ev: Events) {
    let scope = &p.scope;
    let env = ToolEnv {
        store_id: scope.member.store_id,
        user_id: scope.member.user_id.clone(),
        email: p.session.email.clone(),
        store_name: p.store.0.clone(),
        store_slug: p.store.1.clone(),
        currency: p.store.2.clone(),
        timezone: p.store.3.clone(),
        flagged: AtomicBool::new(false),
        proposals: AtomicU32::new(0),
        step_base: AtomicU32::new(0),
        read_inbox: scope.can("inbox.read"),
        read_customers: scope.can("customers.read"),
    };
    // The member's tools: read tools, then propose tools, each with its permission.
    let mut offered: Vec<String> = Vec::new();
    let mut defs: Vec<Value> = Vec::new();
    for t in consts()["tools"].as_array().into_iter().flatten() {
        let name = t["name"].as_str().unwrap_or_default();
        if !t["permission"].as_str().is_some_and(|perm| scope.can(perm)) {
            continue;
        }
        offered.push(name.to_string());
        defs.push(json!({ "type": "function", "name": name, "inputSchema": t["inputSchema"], "description": t["description"] }));
    }
    let can_propose = offered.iter().any(|n| is_action(n));
    let key = format!(
        "{}|{}|{}|{}",
        p.input["language"].as_str().unwrap_or("en"),
        can_propose as u8,
        offered.iter().any(|n| n == "analyticsQuery") as u8,
        offered.iter().any(|n| n == "storeSearch") as u8
    );
    let instructions = consts()["instructions"][&key]
        .as_str()
        .unwrap_or_default()
        .replace("\u{0}S", &p.store.0)
        .replace("\u{0}T", &today_long(chrono::Utc::now()))
        .replace("\u{0}P", &p.page);
    let mut msgs: Vec<PMsg> = Vec::new();
    for h in p.input["history"].as_array().into_iter().flatten() {
        let content = h["content"].as_str().unwrap_or_default().to_string();
        msgs.push(if h["role"] == "assistant" { PMsg::Assistant(vec![json!({ "type": "text", "text": content })]) } else { PMsg::User(content) });
    }
    msgs.push(PMsg::User(p.input["message"].as_str().unwrap_or_default().to_string()));
    let (_, _, max_tokens, temperature, base_steps) = ai_client::feature_model("assistant");
    let max_steps = std::env::var("AI_MAX_STEPS").ok().and_then(|v| v.trim().parse::<i64>().ok()).filter(|n| (1..=20).contains(n)).unwrap_or(base_steps);
    let mut usage = Usage::default();
    let call = &p.call;
    for _step in 0..max_steps {
        env.step_base.store(env.proposals.load(Ordering::Relaxed), Ordering::Relaxed);
        let body = json!({
            "maxOutputTokens": max_tokens,
            "temperature": js_num(temperature),
            "tools": defs,
            "toolChoice": { "type": "auto" },
            "prompt": prompt(&instructions, &msgs),
            "includeRawChunks": false,
        });
        let mut res = match post(&call.provider, &call.model, &body).await {
            Ok(r) => r,
            Err(why) => {
                eprintln!("askai: model request failed: {why}");
                ev.error();
                break;
            }
        };
        // The step's content in arrival order: text blocks and tool calls.
        let mut parts: Vec<(Option<String>, Option<usize>)> = Vec::new(); // (text block id, call index)
        let mut texts: Vec<(String, String)> = Vec::new(); // (id, text)
        let mut calls: Vec<Call> = Vec::new();
        let mut pending: Vec<u8> = Vec::new();
        let mut read_failed = false;
        loop {
        let (frames, end) = match res.chunk().await {
            Ok(Some(b)) => {
                pending.extend(b.iter().filter(|c| **c != b'\r'));
                (take_frames(&mut pending, false), false)
            }
            Ok(None) => (take_frames(&mut pending, true), true),
            Err(e) => {
                eprintln!("askai: model read failed: {e}");
                read_failed = true;
                (Vec::new(), true)
            }
        };
        for f in frames {
            let Ok(v) = serde_json::from_str::<Value>(&f) else {
                ev.error();
                continue;
            };
            match v.get("type").and_then(Value::as_str).unwrap_or("") {
                "text-start" => {
                    let id = v["id"].as_str().unwrap_or("").to_string();
                    texts.push((id.clone(), String::new()));
                    parts.push((Some(id), None));
                }
                "text-delta" => {
                    let id = v["id"].as_str().unwrap_or("").to_string();
                    let delta = v["delta"].as_str().unwrap_or("");
                    if !delta.is_empty() {
                        ev.text(delta);
                    }
                    match texts.iter_mut().rev().find(|(i, _)| *i == id) {
                        Some((_, t)) => t.push_str(delta),
                        None => {
                            texts.push((id.clone(), delta.to_string()));
                            parts.push((Some(id), None));
                        }
                    }
                }
                "tool-call" => {
                    let id = v["toolCallId"].as_str().unwrap_or("").to_string();
                    let name = v["toolName"].as_str().unwrap_or("").to_string();
                    let raw = v["input"].as_str().unwrap_or("").to_string();
                    let known = offered.contains(&name);
                    let parsed_raw: Option<Value> = if raw.trim().is_empty() { Some(json!({})) } else { serde_json::from_str(&raw).ok() };
                    let (input, valid) = match (known, &parsed_raw) {
                        (true, Some(rv)) => match tool_prog(&name).map(|prog| super::zparse::safe_parse(prog, rv)) {
                            Some(Ok(Some(x))) => (x, true),
                            _ => (rv.clone(), false),
                        },
                        (_, Some(rv)) => (rv.clone(), false),
                        (_, None) => (Value::String(raw.clone()), false),
                    };
                    calls.push(Call { id, name, input, raw, valid, known });
                    let c = calls.last().expect("just pushed");
                    parts.push((None, Some(calls.len() - 1)));
                    if !is_action(&c.name) {
                        ev.push(&source_event(&c.id, &c.name, "running", json!([]), json!([]), call_inputs(None), None, json!([])));
                    }
                }
                "finish" => {
                    let n = |x: &Value| x.as_f64().map(|f| f as i64).unwrap_or(0);
                    usage.input += n(&v["usage"]["inputTokens"]["total"]);
                    usage.output += n(&v["usage"]["outputTokens"]["total"]);
                }
                "error" => ev.error(),
                _ => {}
            }
        }
        if end {
            break;
        }
        }
        if read_failed {
            ev.error();
            break;
        }
        if calls.is_empty() {
            break;
        }
        // Run the calls in order, each in its own store transaction.
        let mut results: Vec<Value> = Vec::new();
        for c in &calls {
            let output: Result<Value, String> = if !c.valid {
                Err(invalid_error_text(c, &offered))
            } else {
                match run_tool(st, client, headers, &p, &env, c, &mut ev).await {
                    Ok(o) => Ok(o),
                    Err(e) => {
                        eprintln!("askai: tool {} failed: {e:?}", c.name);
                        Err(thrown_error_text())
                    }
                }
            };
            if output.is_err() && !is_action(&c.name) {
                ev.push(&source_event(&c.id, &c.name, "failed", json!([]), json!([]), json!([]), None, json!([])));
            }
            results.push(match output {
                Ok(o) => json!({ "type": "tool-result", "toolCallId": c.id, "toolName": c.name, "output": { "type": "json", "value": o } }),
                Err(e) => json!({ "type": "tool-result", "toolCallId": c.id, "toolName": c.name, "output": { "type": "error-text", "value": e } }),
            });
        }
        let mut content = Vec::new();
        for (tid, ci) in &parts {
            if let Some(tid) = tid {
                if let Some((_, t)) = texts.iter().find(|(i, _)| i == tid) {
                    if !t.is_empty() && !content.iter().any(|x: &Value| x.get("__id").and_then(Value::as_str) == Some(tid.as_str())) {
                        content.push(json!({ "type": "text", "text": t, "__id": tid }));
                    }
                }
            } else if let Some(i) = ci {
                let c = &calls[*i];
                let input = if !c.valid && !c.input.is_object() { json!({}) } else { c.input.clone() };
                content.push(json!({ "type": "tool-call", "toolCallId": c.id, "toolName": c.name, "input": input }));
            }
        }
        for x in content.iter_mut() {
            if let Some(o) = x.as_object_mut() {
                o.shift_remove("__id");
            }
        }
        msgs.push(PMsg::Assistant(content));
        msgs.push(PMsg::Tool(results));
    }
    // finishAiCall: its own transaction; metering never breaks an answer.
    if usage.input != 0 || usage.output != 0 {
        if let Ok(tx) = client.transaction().await {
            let sid = scope.member.store_id.to_string();
            if set_store(&tx, &sid, &p.actor).await.is_ok() {
                let ctx = Ctx { tx: &tx, scope, session: &p.session, headers, keys: &st.keys, redis: st.redis.as_ref() };
                let ok = ai_client::finish_call(&ctx, call, &usage).await.is_ok();
                drop(ctx);
                if ok {
                    let _ = tx.commit().await;
                }
            }
        }
    }
    ev.finish();
}

/// One valid tool call in its own store transaction (TS `withStore`), committed when it
/// succeeds. Read tools: the output the model reads (table detached, `ref` added) and the
/// `source` event. Propose tools: the output and, when TS shows one, the `proposal` event.
async fn run_tool(st: &crate::AppState, client: &mut deadpool_postgres::Client, headers: &HeaderMap, p: &Prepared, env: &ToolEnv, c: &Call, ev: &mut Events) -> R<Value> {
    let tx = client.transaction().await.map_err(|e| back(format!("db: {e}")))?;
    let sid = p.scope.member.store_id.to_string();
    set_store(&tx, &sid, &p.actor).await?;
    let ctx = Ctx { tx: &tx, scope: &p.scope, session: &p.session, headers, keys: &st.keys, redis: st.redis.as_ref() };
    if is_action(&c.name) {
        let out = match super::askai_actions::propose_tool(&c.name, &ctx, env, &c.input).await {
            Some(r) => r?,
            None => return Err(back(format!("no action {}", c.name))),
        };
        drop(ctx);
        tx.commit().await.map_err(|e| back(format!("commit: {e}")))?;
        let (model_out, view) = out;
        if let Some(view) = view {
            ev.push(&V::obj().set("type", "proposal").set("action", view).build());
        }
        return Ok(model_out);
    }
    let out = match super::askai_reads_a::run(&c.name, &ctx, env, &c.input).await {
        Some(r) => r?,
        None => match super::askai_reads_b::run(&c.name, &ctx, env, &c.input).await {
            Some(r) => r?,
            None => return Err(back(format!("no tool {}", c.name))),
        },
    };
    drop(ctx);
    tx.commit().await.map_err(|e| back(format!("commit: {e}")))?;
    let reference = short_ref();
    let (model_out, table) = detach_table(out, &reference);
    let (facts, shared) = facts_of(&model_out);
    let sources = sources_of(&model_out);
    ev.push(&source_event(&c.id, &c.name, "done", facts, shared, call_inputs(Some(&c.input)), table, sources));
    Ok(model_out)
}
