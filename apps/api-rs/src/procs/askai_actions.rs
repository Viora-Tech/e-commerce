//! Ask AI change proposals and their approval flow (services/ai/assistant/service.ts, views.ts,
//! duplicates.ts, registry.ts), over the `ai_action` log:
//!
//! - [`propose_tool`]: the propose tools' body from assistant.ts `toolsFor` (at most three new
//!   proposals a message, `proposeAction`, the already-requested note, a `ProposalProblem` as
//!   `{ error }`).
//! - [`approve_action`], [`revise_action`], [`cancel_action`], [`undo_action`]: the four
//!   `ai.*Action` procedures (routers/ai.ts), each answering the `ActionView` and writing the
//!   `store_activity` row `recordChange` writes for a `canAny` store procedure.
//!
//! The actions themselves are in `askai_actions_a.rs` (discount, collection, order note, the
//! shared resolve helpers) and `askai_actions_b.rs` (price change, product update, product
//! fields). What hands back to TS, always before anything outside the transaction happens:
//! approving or editing a `runAdminAction` (it calls an admin procedure); a step that formats
//! money or India-time days on a store that is not INR / Asia/Kolkata (editing a discount or a
//! price change, approving a discount); a Zod refusal of an edit whose messages are not copied
//! here; a database error while a change runs (TS records it as failed; it decides); and the
//! rare inputs the action files list (a rule TS cannot read, a cut inside an emoji, ...).
use super::askai_actions_a::{self as acts, fallback, js_num, js_trim, norm_json, string_issues, Env, Executed, Proposal, AR};
use super::askai_actions_b as actb;
use super::askai_kit::{ActErr, ToolEnv};
use super::kit_writes_a::{now as now_ms, parse_in, uuid_at};
use super::tables::AI_ACTION;
use super::writes::{record_change, NEW_ID_SQL};
use super::{db_err, exec_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Map, Value};
use std::sync::atomic::Ordering;
use uuid::Uuid;

/// The five propose tools in registry order with their permission: (tool name, permission).
pub const ACTIONS: [(&str, &str); 5] = [
    ("proposeDiscount", "discounts.write"),
    ("proposeCollection", "products.write"),
    ("proposePriceChange", "products.write"),
    ("proposeProductUpdate", "products.write"),
    ("proposeOrderNote", "orders.write"),
];

/// `adminAction.tool`: an admin procedure waiting for a person (queued only).
const ADMIN_ACTION: &str = "runAdminAction";
/// `UNDO_ONLY`: bulk "Write with AI" applies, logged for their undo.
const PRODUCT_COPY: &str = "applyProductCopy";
/// `ASSISTANT_LIMITS.proposalTtlMinutes` (a day) and `approvalTtlMs` (seven days).
const TTL_MS: i64 = 24 * 60 * 60_000;
const APPROVAL_TTL_MS: i64 = 7 * 24 * 60 * 60_000;
/// `ASSISTANT_LIMITS.maxProposalsPerTurn`.
const MAX_PROPOSALS: u32 = 3;
/// `ALREADY_REQUESTED`.
pub const ALREADY_REQUESTED: &str = "Already requested — waiting for approval.";

fn rpc(code: &'static str, status: u16, msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}
fn not_found() -> Out {
    rpc("NOT_FOUND", 404, "That AI action was not found.")
}
fn forbidden(msg: &str) -> Out {
    rpc("FORBIDDEN", 403, msg)
}
fn conflict(msg: impl Into<String>) -> Out {
    rpc("CONFLICT", 409, msg)
}
fn bad_request(msg: impl Into<String>) -> Out {
    rpc("BAD_REQUEST", 400, msg)
}

/// A JS Date's precision: milliseconds.
fn ms(t: DateTime<Utc>) -> DateTime<Utc> {
    DateTime::from_timestamp_millis(t.timestamp_millis()).unwrap_or(t)
}

// ---- registry.ts -------------------------------------------------------------------------------

/// `actionFor(tool)` is not null.
fn is_action(tool: &str) -> bool {
    tool == ADMIN_ACTION || ACTIONS.iter().any(|(t, _)| *t == tool)
}

/// `undoerFor(tool)?.permission`: None for an unknown tool, `Some(None)` for `runAdminAction`.
fn undoer_permission(tool: &str) -> Option<Option<&'static str>> {
    if let Some((_, p)) = ACTIONS.iter().find(|(t, _)| *t == tool) {
        return Some(Some(*p));
    }
    match tool {
        ADMIN_ACTION => Some(None),
        PRODUCT_COPY => Some(Some("products.write")),
        _ => None,
    }
}

/// `undoerFor(tool).undo` exists.
fn has_undo(tool: &str) -> bool {
    matches!(tool, "proposeDiscount" | "proposeCollection" | "proposePriceChange" | "proposeProductUpdate" | PRODUCT_COPY)
}

/// `definition.editFields(raw)`; `[]` for `runAdminAction` and unknown tools.
fn edit_fields(tool: &str, raw: &Value) -> Vec<Value> {
    match tool {
        "proposeDiscount" => acts::discount_edit_fields(raw),
        "proposeCollection" => acts::collection_edit_fields(raw),
        "proposePriceChange" => actb::price_edit_fields(raw),
        "proposeProductUpdate" => actb::product_update_edit_fields(raw),
        "proposeOrderNote" => acts::order_note_edit_fields(raw),
        _ => vec![],
    }
}

async fn propose(tool: &str, ctx: &Ctx<'_>, env: &Env, raw: &Value) -> AR<Proposal> {
    match tool {
        "proposeDiscount" => acts::discount_propose(ctx, env, raw).await,
        "proposeCollection" => acts::collection_propose(ctx, raw).await,
        "proposePriceChange" => actb::price_propose(ctx, raw).await,
        "proposeProductUpdate" => actb::product_update_propose(ctx, raw).await,
        "proposeOrderNote" => acts::order_note_propose(ctx, raw).await,
        _ => Err(fallback(format!("{tool}: proposal not ported (admin procedure card)"))),
    }
}

async fn execute(tool: &str, ctx: &Ctx<'_>, env: &Env, resolved: &Value) -> AR<Executed> {
    match tool {
        "proposeDiscount" => acts::discount_execute(ctx, env, resolved).await,
        "proposeCollection" => acts::collection_execute(ctx, resolved).await,
        "proposePriceChange" => actb::price_execute(ctx, resolved).await,
        "proposeProductUpdate" => actb::product_update_execute(ctx, resolved).await,
        "proposeOrderNote" => acts::order_note_execute(ctx, env, resolved).await,
        _ => Err(fallback(format!("{tool}: runs an admin procedure (TS)"))),
    }
}

async fn run_undo(tool: &str, ctx: &Ctx<'_>, undo: &Value) -> AR<String> {
    match tool {
        "proposeDiscount" => acts::discount_undo(ctx, undo).await,
        "proposeCollection" => acts::collection_undo(ctx, undo).await,
        "proposePriceChange" => actb::price_undo(ctx, undo).await,
        "proposeProductUpdate" => actb::product_update_undo(ctx, undo).await,
        PRODUCT_COPY => actb::product_copy_undo(ctx, undo).await,
        _ => Err(fallback(format!("{tool}: no undo"))),
    }
}

/// The tool's input schema (`definition.input`), as the Zod program the stream parses it with.
fn input_program(tool: &str) -> Option<&'static Value> {
    Some(match tool {
        "proposeDiscount" => zprog!("askai_t_proposeDiscount"),
        "proposeCollection" => zprog!("askai_t_proposeCollection"),
        "proposePriceChange" => zprog!("askai_t_proposePriceChange"),
        "proposeProductUpdate" => zprog!("askai_t_proposeProductUpdate"),
        "proposeOrderNote" => zprog!("askai_t_proposeOrderNote"),
        _ => return None,
    })
}

fn as_permission(v: Option<&str>) -> Option<String> {
    v.filter(|p| crate::scope::ALL_PERMISSIONS.contains(p)).map(String::from)
}

// ---- rows and views (views.ts) -------------------------------------------------------------------

/// The columns of `tx.select().from(aiAction)`, for `returning` too.
fn cols() -> String {
    AI_ACTION.cols.iter().map(|(_, e)| *e).collect::<Vec<_>>().join(", ")
}

/// The fields the flow reads off a row.
struct Row {
    id: Uuid,
    user_id: String,
    source: String,
    tool: String,
    status: String,
    input: Value,
    result: Value,
    undo: Value,
    needs_approver: bool,
    permission: Option<String>,
    expires_at: DateTime<Utc>,
}

fn row_of(pg: tokio_postgres::Row) -> Row {
    Row {
        id: pg.get("id"),
        user_id: pg.get("user_id"),
        source: pg.get("source"),
        tool: pg.get("tool"),
        status: pg.get("status"),
        input: pg.get::<_, Option<Value>>("input").unwrap_or(Value::Null),
        result: pg.get::<_, Option<Value>>("result").unwrap_or(Value::Null),
        undo: pg.get::<_, Option<Value>>("undo").unwrap_or(Value::Null),
        needs_approver: pg.get("needs_approver"),
        permission: pg.get("permission"),
        expires_at: pg.get("expires_at"),
    }
}

impl Row {
    /// `(row.input as Partial<Stored>).raw ?? null`.
    fn raw(&self) -> Value {
        self.input.get("raw").cloned().unwrap_or(Value::Null)
    }
}

/// `statusAt`: a proposal past its expiry reads as expired.
fn status_at(status: &str, expires: DateTime<Utc>, now: DateTime<Utc>) -> String {
    if status == "proposed" && expires <= now {
        "expired".into()
    } else {
        status.into()
    }
}

/// `oneView` (`viewOf` with the asker's name), plus `alreadyRequested: true` when asked again.
async fn view(ctx: &Ctx<'_>, r: &tokio_postgres::Row, now: DateTime<Utc>, already: bool) -> R<V> {
    let f = AI_ACTION.fields(r);
    let get = |k: &str| super::field(&f, k).clone();
    let raw_status: String = r.get("status");
    let expires: DateTime<Utc> = r.get("expires_at");
    let status = status_at(&raw_status, expires, now);
    let tool: String = r.get("tool");
    let input: Value = r.get::<_, Option<Value>>("input").unwrap_or(Value::Null);
    let raw = input.get("raw").filter(|x| truthy(x));
    let editable = match raw {
        Some(raw) if status == "proposed" && is_action(&tool) => edit_fields(&tool, raw),
        _ => vec![],
    };
    let result: Value = r.get::<_, Option<Value>>("result").unwrap_or(Value::Null);
    let outcome = |k: &str| -> V {
        match result.as_object().and_then(|o| o.get(k)) {
            None | Some(Value::Null) => V::Null,
            Some(v) => V::J(v.clone()),
        }
    };
    let undo_set = r.get::<_, Option<Value>>("undo").is_some_and(|v| !v.is_null());
    let user: String = r.get("user_id");
    let name = query_opt_c(ctx, r#"select "name", "email" from "user" where "user"."id" = $1"#, &[&user]).await?;
    let requested_by = match name {
        None => V::Null,
        Some(n) => {
            let nm: Option<String> = n.get(0);
            let trimmed = nm.as_deref().map(super::input::js_trim).unwrap_or("");
            if trimmed.is_empty() {
                super::cell(&n, 1)
            } else {
                V::S(trimmed.to_string())
            }
        }
    };
    let confirmed = result.as_object().and_then(|o| o.get("confirmedAi")) == Some(&Value::Bool(true));
    let mut o = V::obj()
        .set("id", get("id"))
        .set("tool", get("tool"))
        .set("source", get("source"))
        .set("status", status)
        .set("summary", get("summary"))
        .set("preview", get("preview"))
        .set("editable", V::J(Value::Array(editable)))
        .set("flagged", get("flagged"))
        .set("error", get("error"))
        .set("message", outcome("message"))
        .set("href", outcome("href"))
        .set("canUndo", raw_status == "executed" && undo_set)
        .set("by", outcome("by"))
        .set("confirmedAi", confirmed)
        .set("requestedBy", requested_by)
        .set("requestedById", get("userId"))
        .set("needsApprover", get("needsApprover"))
        .set("permission", get("permission"))
        .set("createdAt", get("createdAt"))
        .set("expiresAt", get("expiresAt"))
        .set("executedAt", get("executedAt"))
        .set("undoneAt", get("undoneAt"))
        .set("undoMessage", outcome("undoMessage"));
    if already {
        o = o.set("alreadyRequested", true);
    }
    Ok(o.build())
}

/// JS truthiness of a JSON value.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::String(t) => !t.is_empty(),
        _ => true,
    }
}

// ---- one request per change (duplicates.ts) ---------------------------------------------------------

/// `canonical`: JSON with object keys sorted (UTF-16 order), list order kept.
fn canonical(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            keys.sort_by(|x, y| x.encode_utf16().cmp(y.encode_utf16()));
            let parts: Vec<String> = keys.into_iter().map(|k| format!("{}:{}", serde_json::to_string(k).unwrap_or_default(), canonical(&o[k]))).collect();
            format!("{{{}}}", parts.join(","))
        }
        other => serde_json::to_string(&norm_json(other)).unwrap_or_else(|_| "null".into()),
    }
}

/// `requestKey(tool, raw)`.
fn request_key(tool: &str, raw: &Value) -> String {
    format!("{tool}|{}", canonical(raw))
}

fn key_of(r: &tokio_postgres::Row) -> String {
    let tool: String = r.get("tool");
    let input: Value = r.get::<_, Option<Value>>("input").unwrap_or(Value::Null);
    request_key(&tool, input.get("raw").unwrap_or(&Value::Null))
}

/// `lockRequest`: two asks for the same change at once run one after the other.
async fn lock_request(ctx: &Ctx<'_>, key: &str) -> R<()> {
    let k = format!("ai_request:{}:{key}", ctx.scope.member.store_id);
    exec_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))", &[&k]).await.map(|_| ())
}

/// `openWithKey`: open requests with this key, oldest first; `user` set → that member's own,
/// None → any member's waiting in Approvals.
async fn open_with_key(ctx: &Ctx<'_>, tool: &str, key: &str, user: Option<&str>, now: DateTime<Utc>, except: Option<Uuid>) -> R<Vec<tokio_postgres::Row>> {
    let store = ctx.scope.member.store_id;
    let who = if user.is_some() { r#""ai_action"."user_id" = $4"# } else { r#""ai_action"."needs_approver" = true"# };
    let user_s = user.map(String::from);
    let mut p: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = vec![&store, &tool, &now];
    if let Some(u) = &user_s {
        p.push(u);
    }
    let except_sql = if except.is_some() { format!(r#" and "ai_action"."id" <> ${}"#, p.len() + 1) } else { String::new() };
    if let Some(e) = &except {
        p.push(e);
    }
    let q = format!(
        r#"{} where ("ai_action"."store_id" = $1 and "ai_action"."tool" = $2 and "ai_action"."status" = 'proposed' and "ai_action"."expires_at" > $3 and {who}{except_sql}) order by "ai_action"."created_at" asc"#,
        AI_ACTION.select()
    );
    // rust-api-ok: fixed fragments; values are bound
    let rows = super::query_c(ctx, &q, &p).await?;
    Ok(rows.into_iter().filter(|r| key_of(r) == key).collect())
}

async fn open_twin(ctx: &Ctx<'_>, tool: &str, raw: &Value, user: Option<&str>, now: DateTime<Utc>, except: Option<Uuid>) -> R<Option<tokio_postgres::Row>> {
    let key = request_key(tool, raw);
    Ok(open_with_key(ctx, tool, &key, user, now, except).await?.into_iter().next())
}

#[derive(Clone, Copy, PartialEq)]
enum How {
    Approved,
    Rejected,
    Withdrawn,
}

/// `closeTwins`: a decided request's open copies go with it.
async fn close_twins(ctx: &Ctx<'_>, decided: &Row, how: How, by: &str, now: DateTime<Utc>) -> R<()> {
    let key = request_key(&decided.tool, &decided.raw());
    let own = open_with_key(ctx, &decided.tool, &key, Some(&decided.user_id), now, Some(decided.id)).await?;
    let waiting = if how == How::Withdrawn { vec![] } else { open_with_key(ctx, &decided.tool, &key, None, now, Some(decided.id)).await? };
    let mut ids: Vec<Uuid> = Vec::new();
    for r in own.iter().chain(waiting.iter()) {
        let id: Uuid = r.get("id");
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let message = match how {
        How::Approved => "Already approved in another request for the same change.",
        How::Rejected => "Rejected in another request for the same change.",
        How::Withdrawn => "Withdrawn together with the same request.",
    };
    let result = json!({ "by": by, "message": message, "duplicateOf": decided.id.to_string() });
    for id in ids {
        exec_c(ctx, r#"update "ai_action" set "status" = 'cancelled', "result" = $1, "updated_at" = $2 where "ai_action"."id" = $3"#, &[&result, &now, &id]).await?;
    }
    Ok(())
}

// ---- proposing (proposeAction + the tool body) ---------------------------------------------------------

/// `proposeAction`: the asker's own open twin, or a new `proposed` row. (row, alreadyRequested)
async fn propose_action(ctx: &Ctx<'_>, env: &Env, tool: &str, raw: &Value, flagged: bool) -> AR<(tokio_postgres::Row, bool)> {
    let raw = norm_json(raw);
    lock_request(ctx, &request_key(tool, &raw)).await?;
    if let Some(twin) = open_twin(ctx, tool, &raw, Some(&env.user_id), env.now, None).await? {
        return Ok((twin, true));
    }
    let proposal = propose(tool, ctx, env, &raw).await?;
    let input = json!({ "raw": raw, "resolved": proposal.resolved });
    let expires = env.now + Duration::milliseconds(TTL_MS);
    let q = format!(
        // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
        r#"insert into "ai_action" ("id", "store_id", "user_id", "source", "tool", "summary", "input", "preview", "flagged", "expires_at") values ({NEW_ID_SQL}, $1, $2, 'assistant', $3, $4, $5, $6, $7, $8) returning {}"#,
        cols()
    );
    let row = super::query_one_c(ctx, &q, &[&ctx.scope.member.store_id, &env.user_id, &tool, &proposal.summary, &input, &proposal.preview, &flagged, &expires]).await?;
    Ok((row, false))
}

/// The propose tool body from assistant.ts `toolsFor` (max proposals per turn via env.proposals,
/// proposeAction inside the given transaction, already-requested note, ProposalProblem →
/// `{ error }`), returning (the tool output the model reads, the ActionView for the browser's
/// `proposal` event when TS would put it in `proposals`). None when `tool` is not an action.
pub async fn propose_tool(tool: &str, ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> Option<R<(Value, Option<V>)>> {
    if !ACTIONS.iter().any(|(t, _)| *t == tool) {
        return None;
    }
    Some(propose_tool_body(tool, ctx, env, input).await)
}

async fn propose_tool_body(tool: &str, ctx: &Ctx<'_>, env: &ToolEnv, input: &Value) -> R<(Value, Option<V>)> {
    if env.step_base.load(Ordering::Relaxed) >= MAX_PROPOSALS {
        return Ok((json!({ "error": format!("At most {MAX_PROPOSALS} changes per message.") }), None));
    }
    let e = Env { user_id: env.user_id.clone(), email: env.email.clone(), now: ms(env.now()) };
    match propose_action(ctx, &e, tool, input, env.is_flagged()).await {
        Ok((row, already)) => {
            let v = view(ctx, &row, e.now, already).await?;
            let id: Uuid = row.get("id");
            let summary: String = row.get("summary");
            let proposal = json!({ "id": id.to_string(), "summary": summary });
            if already {
                let note = format!("{ALREADY_REQUESTED} Tell the member this change is already waiting for approval; do not propose it again.");
                // Waiting in Approvals: no card to show. Still on a card: show that one again.
                if row.get::<_, bool>("needs_approver") {
                    return Ok((json!({ "note": note }), None));
                }
                return Ok((json!({ "proposal": proposal, "note": note }), Some(v)));
            }
            env.proposals.fetch_add(1, Ordering::Relaxed);
            Ok((json!({ "proposal": proposal }), Some(v)))
        }
        Err(ActErr::Problem(m)) => Ok((json!({ "error": m }), None)),
        Err(ActErr::Out(o)) => Err(o),
    }
}

// ---- deciding (service.ts) ------------------------------------------------------------------------

/// `actionEnv`: the caller, their email, one clock read.
fn action_env(ctx: &Ctx<'_>) -> Env {
    Env { user_id: ctx.session.user_id.clone(), email: ctx.session.email.clone(), now: now_ms() }
}

/// The store formats like the Ask AI tools (INR, India time): `aiStoreFacts`, defaulting to it.
async fn india_store(ctx: &Ctx<'_>) -> R<bool> {
    let r = query_opt_c(ctx, r#"select "currency", "timezone" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    Ok(match r {
        None => true,
        Some(r) => r.get::<_, String>(0) == "INR" && r.get::<_, String>(1) == "Asia/Kolkata",
    })
}

/// A step that formats money or India-time days hands any other store back to TS.
async fn needs_india(ctx: &Ctx<'_>, tool: &str, approving: bool) -> R<()> {
    let formats = tool == "proposeDiscount" || (!approving && tool == "proposePriceChange");
    if formats && !india_store(ctx).await? {
        return Err(Out::Fallback(format!("{tool}: store not INR / Asia/Kolkata (formatting not ported)")));
    }
    Ok(())
}

/// `canApprove(scope, p)`: the owner, or `approvals.manage` plus `p` not ticked for approval.
fn can_approve(ctx: &Ctx<'_>, p: Option<&str>) -> bool {
    let s = ctx.scope;
    if s.is_owner {
        return true;
    }
    if !s.can("approvals.manage") {
        return false;
    }
    match p {
        None => true,
        Some(p) => s.can(p) && !s.needs_approval.iter().any(|x| x == p),
    }
}

/// `permissionOf(row)`: recorded on the row, else the action's own.
fn permission_of(row: &Row) -> Option<String> {
    as_permission(row.permission.as_deref()).or_else(|| as_permission(undoer_permission(&row.tool).flatten()))
}

#[derive(Clone, Copy, PartialEq)]
enum Intent {
    Approve,
    Edit,
    Cancel,
}

/// `openFor`: an open proposal the caller may decide (locked), or TS's refusal.
async fn open_for(ctx: &Ctx<'_>, env: &Env, id: Uuid, intent: Intent) -> R<Row> {
    let q = format!(r#"{} where "ai_action"."id" = $1 for update"#, AI_ACTION.select());
    let Some(pg) = query_opt_c(ctx, &q, &[&id]).await? else { return Err(not_found()) };
    let row = row_of(pg);
    if row.needs_approver {
        if row.user_id == env.user_id {
            if intent != Intent::Cancel {
                return Err(forbidden("You asked for this change, so a different member has to approve it."));
            }
        } else if !can_approve(ctx, permission_of(&row).as_deref()) {
            return Err(forbidden("Your role cannot approve this change."));
        }
    } else if row.user_id != env.user_id {
        if row.source != "mcp" {
            return Err(forbidden("Only the person who asked the assistant for this change can approve it."));
        }
        let allowed = ctx.scope.is_owner
            || match undoer_permission(&row.tool).flatten() {
                None => intent == Intent::Approve,
                Some(p) => ctx.scope.can(p),
            };
        if !allowed {
            return Err(forbidden("Your role does not allow this change."));
        }
    }
    let status = status_at(&row.status, row.expires_at, env.now);
    if status == "expired" {
        let again = if row.source == "mcp" { "Ask the AI app to propose it again." } else { "Ask the assistant again." };
        return Err(conflict(format!("This request expired, so nothing was changed. {again}")));
    }
    if status != "proposed" {
        return Err(conflict("This suggestion was already handled."));
    }
    Ok(row)
}

/// `requirePermission`: an unknown tool, or a role without the action's grant, is refused.
fn require_permission(ctx: &Ctx<'_>, tool: &str) -> R<()> {
    match undoer_permission(tool) {
        None => Err(bad_request("Unknown AI action.")),
        Some(Some(p)) if !ctx.scope.can(p) => Err(forbidden("Your role does not allow this change.")),
        _ => Ok(()),
    }
}

/// `sendToApprover`: an open proposal handed to Approvals, or closed as a copy of one there.
async fn send_to_approver(ctx: &Ctx<'_>, env: &Env, row: &Row, permission: Option<String>) -> R<V> {
    let raw = row.raw();
    lock_request(ctx, &request_key(&row.tool, &raw)).await?;
    let c = cols();
    if let Some(twin) = open_twin(ctx, &row.tool, &raw, None, env.now, Some(row.id)).await? {
        let twin_id: Uuid = twin.get("id");
        let result = json!({ "message": ALREADY_REQUESTED, "duplicateOf": twin_id.to_string() });
        let q = format!(r#"update "ai_action" set "status" = 'cancelled', "result" = $1, "updated_at" = $2 where "ai_action"."id" = $3 returning {c}"#);
        let closed = super::query_one_c(ctx, &q, &[&result, &env.now, &row.id]).await?;
        return view(ctx, &closed, env.now, true).await;
    }
    let expires = env.now + Duration::milliseconds(APPROVAL_TTL_MS);
    let q = format!(r#"update "ai_action" set "needs_approver" = true, "permission" = $1, "expires_at" = $2, "updated_at" = $3 where "ai_action"."id" = $4 returning {c}"#);
    let updated = super::query_one_c(ctx, &q, &[&permission, &expires, &env.now, &row.id]).await?;
    super::kit_writes_c::outbox(ctx, "approval.requested", json!({ "actionId": row.id.to_string() })).await?;
    view(ctx, &updated, env.now, false).await
}

async fn savepoint(ctx: &Ctx<'_>, sql: &str) -> R<()> {
    ctx.tx.batch_execute(sql).await.map_err(db_err)
}

/// A step run in a savepoint (TS `env.tx.transaction(...)`): a problem rolls the step back and
/// comes back as `Ok(Err(message))`; a database error hands the request back (TS decides what it
/// records); a hand-back passes through.
async fn in_savepoint<T>(ctx: &Ctx<'_>, step: impl std::future::Future<Output = AR<T>>) -> R<Result<T, String>> {
    savepoint(ctx, "savepoint askai_step").await?;
    match step.await {
        Ok(v) => {
            savepoint(ctx, "release savepoint askai_step").await?;
            Ok(Ok(v))
        }
        Err(ActErr::Problem(m)) => {
            savepoint(ctx, "rollback to savepoint askai_step").await?;
            Ok(Err(m))
        }
        Err(ActErr::Out(Out::Err(e))) => {
            let _ = ctx.tx.batch_execute("rollback to savepoint askai_step").await;
            Err(Out::Fallback(format!("AI action step failed ({} {}): TS decides", e.code, e.message)))
        }
        Err(ActErr::Out(o)) => {
            let _ = ctx.tx.batch_execute("rollback to savepoint askai_step").await;
            Err(o)
        }
    }
}

fn id_of(i: &In) -> R<Uuid> {
    let input = parse_in(zprog!("in_po_id"), i)?;
    uuid_at(&input, "id")
}

/// `ai.approveAction`: runs the exact change the merchant saw, as them, all or nothing; a role
/// that ticks "Needs approval" for it hands it to Approvals instead.
pub async fn approve_action(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_of(&i)?;
    let env = action_env(ctx);
    let row = open_for(ctx, &env, id, Intent::Approve).await?;
    require_permission(ctx, &row.tool)?;
    if row.tool == ADMIN_ACTION {
        return Err(Out::Fallback("runAdminAction: approving runs its admin procedure (TS)".into()));
    }
    let permission = permission_of(&row);
    let out = match permission.as_deref().filter(|p| !row.needs_approver && ctx.scope.must_ask(p)) {
        Some(_) => send_to_approver(ctx, &env, &row, permission.clone()).await?,
        None => {
            if !is_action(&row.tool) {
                return Err(bad_request("Unknown AI action."));
            }
            needs_india(ctx, &row.tool, true).await?;
            let resolved = row.input.get("resolved").cloned().unwrap_or(Value::Null);
            let c = cols();
            match in_savepoint(ctx, execute(&row.tool, ctx, &env, &resolved)).await? {
                Ok(done) => {
                    let mut result: Map<String, Value> = done.result;
                    result.insert("message".into(), json!(done.message));
                    result.insert("href".into(), json!(done.href));
                    result.insert("by".into(), json!(env.email));
                    if row.source == "mcp" && row.user_id == env.user_id {
                        result.insert("confirmedAi".into(), json!(true));
                    }
                    let result = Value::Object(result);
                    let q = format!(
                        r#"update "ai_action" set "status" = 'executed', "result" = $1, "undo" = $2, "approved_by" = $3, "approved_at" = $4, "executed_at" = $4, "updated_at" = $4 where "ai_action"."id" = $5 returning {c}"#
                    );
                    let updated = super::query_one_c(ctx, &q, &[&result, &done.undo, &env.user_id, &env.now, &id]).await?;
                    close_twins(ctx, &row, How::Approved, &env.email, env.now).await?;
                    view(ctx, &updated, env.now, false).await?
                }
                Err(message) => {
                    let result = json!({ "by": env.email });
                    let q = format!(
                        r#"update "ai_action" set "status" = 'failed', "error" = $1, "approved_by" = $2, "approved_at" = $3, "result" = $4, "updated_at" = $3 where "ai_action"."id" = $5 returning {c}"#
                    );
                    let updated = super::query_one_c(ctx, &q, &[&message, &env.user_id, &env.now, &result, &id]).await?;
                    view(ctx, &updated, env.now, false).await?
                }
            }
        }
    };
    record_change(ctx, "ai.approveAction", &i, &out).await;
    Ok(out)
}

/// `coerce(field, value)`: blank → left out; a number field reads the text like JS `Number`.
fn coerce(kind: &str, value: &Value) -> Option<Value> {
    match value {
        Value::Null => return None,
        Value::String(t) if t.is_empty() => return None,
        _ => {}
    }
    if kind == "number" {
        let n = match value {
            Value::Number(n) => n.as_f64(),
            Value::String(t) => js_number(t),
            _ => None,
        }?;
        return n.is_finite().then(|| acts::jnum(n));
    }
    Some(match value {
        Value::String(t) => json!(t),
        Value::Number(n) => json!(js_num(n.as_f64().unwrap_or(0.0))),
        other => json!(other.to_string()),
    })
}

/// JS `Number(text)` (None for NaN).
pub(super) fn js_number(text: &str) -> Option<f64> {
    let t = js_trim(text);
    if t.is_empty() {
        return Some(0.0);
    }
    let radix = |p: &str, r: u32| -> Option<f64> {
        let digits = &t[2..];
        if digits.is_empty() || !digits.chars().all(|c| c.is_digit(r)) || !t[..2].eq_ignore_ascii_case(p) {
            return None;
        }
        Some(digits.chars().fold(0.0, |acc, c| acc * f64::from(r) + f64::from(c.to_digit(r).unwrap_or(0))))
    };
    if t.len() > 2 {
        match &t[..2] {
            "0x" | "0X" => return radix("0x", 16),
            "0o" | "0O" => return radix("0o", 8),
            "0b" | "0B" => return radix("0b", 2),
            _ => {}
        }
    }
    match t {
        "Infinity" | "+Infinity" => return Some(f64::INFINITY),
        "-Infinity" => return Some(f64::NEG_INFINITY),
        _ => {}
    }
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$").expect("number re"));
    if !re.is_match(t) {
        return None;
    }
    t.parse::<f64>().ok()
}

/// Zod's number messages (`int`: `z.number().int()`, whose safe-integer bound comes first).
fn number_issues(n: f64, int: bool, min: f64, max: f64) -> Vec<String> {
    if int && n.fract() != 0.0 {
        return vec!["Invalid input: expected int, received number".into()];
    }
    let mut out = Vec::new();
    if int && n > 9_007_199_254_740_991.0 {
        out.push("Too big: expected int to be <=9007199254740991".into());
    }
    if int && n < -9_007_199_254_740_991.0 {
        out.push("Too small: expected int to be >=-9007199254740991".into());
    }
    if n < min {
        out.push(format!("Too small: expected number to be >={}", js_num(min)));
    }
    if n > max {
        out.push(format!("Too big: expected number to be <={}", js_num(max)));
    }
    out
}

const MISSING_STRING: &str = "Invalid input: expected string, received undefined";

/// What the tool's Zod schema says about the editable fields of a refused edit, in its key order.
fn revise_issues(tool: &str, raw: &Value) -> Vec<String> {
    let text = |k: &str| raw.get(k).and_then(Value::as_str);
    let mut out = Vec::new();
    let need_string = |out: &mut Vec<String>, k: &str, trim: bool, min: Option<usize>, max: usize, required: bool| match text(k) {
        None if required => out.push(MISSING_STRING.into()),
        None => {}
        Some(t) => out.extend(string_issues(if trim { js_trim(t) } else { t }, min, Some(max))),
    };
    match tool {
        "proposeDiscount" => {
            need_string(&mut out, "code", true, Some(2), 40, true);
            if let Some(v) = raw.get("value").and_then(Value::as_f64) {
                out.extend(number_issues(v, false, 0.0, 1_000_000.0));
            }
        }
        "proposeCollection" => {
            need_string(&mut out, "title", true, Some(1), 200, true);
            if let Some(v) = raw.get("limit").and_then(Value::as_f64) {
                out.extend(number_issues(v, true, 1.0, acts::MAX_ITEMS as f64));
            }
        }
        "proposePriceChange" => {
            if raw.get("percent").is_none() {
                out.push("Invalid input: expected number, received undefined".into());
            }
        }
        "proposeProductUpdate" => {
            need_string(&mut out, "title", true, None, 200, false);
            need_string(&mut out, "description", false, None, 5000, false);
            need_string(&mut out, "seoTitle", true, None, 120, false);
            need_string(&mut out, "seoDescription", true, None, 320, false);
        }
        "proposeOrderNote" => need_string(&mut out, "text", true, Some(1), 2000, true),
        _ => {}
    }
    out
}

/// `ai.reviseAction`: the merchant's changes go through the same checks as the model's input;
/// a `ProposalProblem` is a BAD_REQUEST with its message.
pub async fn revise_action(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ai_revise_action"), &i)?;
    let id = uuid_at(&input, "id")?;
    let changes = input.get("changes").and_then(Value::as_object).cloned().unwrap_or_default();
    let env = action_env(ctx);
    let row = open_for(ctx, &env, id, Intent::Edit).await?;
    if !is_action(&row.tool) {
        return Err(bad_request("Unknown AI action."));
    }
    if row.tool == ADMIN_ACTION {
        return Err(Out::Fallback("runAdminAction: editing re-runs its admin card (TS)".into()));
    }
    needs_india(ctx, &row.tool, false).await?;
    let stored = row.raw();
    let mut raw = match stored {
        Value::Object(m) => m,
        Value::Null => Map::new(),
        _ => return Err(Out::Fallback("stored raw input is not an object".into())),
    };
    let fields = edit_fields(&row.tool, &Value::Object(raw.clone()));
    for (key, value) in &changes {
        let Some(field) = fields.iter().find(|f| f.get("key").and_then(Value::as_str) == Some(key.as_str())) else { continue };
        let kind = field.get("kind").and_then(Value::as_str).unwrap_or("text");
        match coerce(kind, value) {
            None => {
                raw.shift_remove(key);
            }
            Some(v) => {
                raw.insert(key.clone(), v);
            }
        }
    }
    let raw = Value::Object(raw);
    let program = input_program(&row.tool).ok_or_else(|| Out::Fallback("no input program".into()))?;
    let parsed = match super::zparse::safe_parse(program, &raw) {
        Ok(Some(p)) => norm_json(&p),
        Ok(None) => {
            let issues = revise_issues(&row.tool, &raw);
            if issues.is_empty() {
                return Err(Out::Fallback("edit refused by Zod for a reason not copied here".into()));
            }
            return Err(bad_request(issues.join(". ")));
        }
        Err(w) => return Err(Out::Fallback(format!("input: {w}"))),
    };
    let proposal = match propose(&row.tool, ctx, &env, &parsed).await {
        Ok(p) => p,
        Err(ActErr::Problem(m)) => return Err(bad_request(m)),
        Err(ActErr::Out(o)) => return Err(o),
    };
    let stored_input = json!({ "raw": parsed, "resolved": proposal.resolved });
    let expires = env.now + Duration::milliseconds(TTL_MS);
    let q = format!(
        r#"update "ai_action" set "summary" = $1, "input" = $2, "preview" = $3, "expires_at" = $4, "updated_at" = $5 where "ai_action"."id" = $6 returning {}"#,
        cols()
    );
    let updated = super::query_one_c(ctx, &q, &[&proposal.summary, &stored_input, &proposal.preview, &expires, &env.now, &id]).await?;
    let out = view(ctx, &updated, env.now, false).await?;
    record_change(ctx, "ai.reviseAction", &i, &out).await;
    Ok(out)
}

/// `ai.cancelAction`: a rejection closes the request's open twins too; the asker withdrawing
/// closes only their own copies.
pub async fn cancel_action(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_of(&i)?;
    let env = action_env(ctx);
    let row = open_for(ctx, &env, id, Intent::Cancel).await?;
    let how = if row.user_id == env.user_id { How::Withdrawn } else { How::Rejected };
    close_twins(ctx, &row, how, &env.email, env.now).await?;
    let result = json!({ "by": env.email });
    let q = format!(r#"update "ai_action" set "status" = 'cancelled', "result" = $1, "updated_at" = $2 where "ai_action"."id" = $3 returning {}"#, cols());
    let updated = super::query_one_c(ctx, &q, &[&result, &env.now, &id]).await?;
    let out = view(ctx, &updated, env.now, false).await?;
    record_change(ctx, "ai.cancelAction", &i, &out).await;
    Ok(out)
}

/// `ai.undoAction`: any member whose role holds the action's permission.
pub async fn undo_action(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_of(&i)?;
    let env = action_env(ctx);
    let q = format!(r#"{} where "ai_action"."id" = $1"#, AI_ACTION.select());
    let Some(pg) = query_opt_c(ctx, &q, &[&id]).await? else { return Err(not_found()) };
    let row = row_of(pg);
    require_permission(ctx, &row.tool)?;
    if row.status != "executed" || row.undo.is_null() || !has_undo(&row.tool) {
        return Err(conflict("This change cannot be undone."));
    }
    let mut result = match &row.result {
        Value::Object(m) => m.clone(),
        Value::Null => Map::new(),
        _ => return Err(Out::Fallback("stored result is not an object (TS spreads it)".into())),
    };
    let message = match in_savepoint(ctx, run_undo(&row.tool, ctx, &row.undo)).await? {
        Ok(m) => m,
        Err(problem) => return Err(conflict(problem)),
    };
    result.insert("undoMessage".into(), json!(message));
    result.insert("undoneByEmail".into(), json!(env.email));
    let result = Value::Object(result);
    let q = format!(
        r#"update "ai_action" set "status" = 'undone', "undone_by" = $1, "undone_at" = $2, "result" = $3, "updated_at" = $2 where "ai_action"."id" = $4 returning {}"#,
        cols()
    );
    let updated = super::query_one_c(ctx, &q, &[&env.user_id, &env.now, &result, &id]).await?;
    let out = view(ctx, &updated, env.now, false).await?;
    record_change(ctx, "ai.undoAction", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_keys() {
        assert_eq!(request_key("t", &json!({ "b": [2, 1], "a": 1.0 })), r#"t|{"a":1,"b":[2,1]}"#);
        assert_eq!(request_key("t", &Value::Null), "t|null");
    }

    #[test]
    fn coercing() {
        assert_eq!(coerce("number", &json!(" 12 ")), Some(json!(12)));
        assert_eq!(coerce("number", &json!("0x10")), Some(json!(16)));
        assert_eq!(coerce("number", &json!("abc")), None);
        assert_eq!(coerce("number", &json!("  ")), Some(json!(0)));
        assert_eq!(coerce("number", &json!("")), None);
        assert_eq!(coerce("text", &json!(12)), Some(json!("12")));
        assert_eq!(coerce("text", &Value::Null), None);
    }

    #[test]
    fn issues() {
        assert_eq!(revise_issues("proposeDiscount", &json!({ "code": "A", "value": -1 })), vec!["Too small: expected string to have >=2 characters", "Too small: expected number to be >=0"]);
        assert_eq!(revise_issues("proposeCollection", &json!({ "title": "a", "limit": 1.5 })), vec!["Invalid input: expected int, received number"]);
        assert_eq!(revise_issues("proposePriceChange", &json!({})), vec!["Invalid input: expected number, received undefined"]);
    }
}
