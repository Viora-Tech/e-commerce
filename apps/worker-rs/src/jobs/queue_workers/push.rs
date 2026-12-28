//! `{push}-send`: staff browser push, `deliverPushJob` (packages/core/src/push/deliver.ts).
//!
//! Native in Rust: the wording per outbox row (`pushMessageForRow` for new orders, customer
//! requests, Inbox messages, approvals, sold out, gateway keys refused, channel sync failed, Meta
//! access ended, pixel refused), the audience (role, given members, approvers with the
//! `canApprove` rule) and each member's Push switch, their devices (keys opened with
//! SETTINGS_SECRET; a device under a lost key is skipped), the HTTP request to each push service,
//! `markPushDevice` (ok: last_ok_at; 404 / 410: the device is deleted), and the retry rule
//! (throws only when nothing went and something failed for another reason).
//!
//! Handed to the TS render step: contract rows' wording (`contractAlert`, op `pushMessage`) and
//! the Web Push encryption itself (VAPID ES256 JWT + aes128gcm need P-256, and Cargo.toml has no
//! P-256 crate): op `webPushRequest` returns the exact request `web-push` would send (endpoint,
//! headers, body) and Rust sends it.

use super::s;
use crate::db::{with_store, Cached};
use crate::jobs::member_alerts::parse_prefs;
use crate::jobs::Ctx;
use crate::order_notify::format_inr;
use crate::render::Renderer;
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const BODY_MAX: usize = 140;
const PREVIEW_MAX: usize = 120;

pub fn vapid_set() -> bool {
    let set = |k: &str| std::env::var(k).ok().is_some_and(|v| !v.is_empty());
    set("VAPID_PUBLIC_KEY") && set("VAPID_PRIVATE_KEY")
}

fn u16_slice(s: &str, n: usize) -> String {
    let units: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&units)
}

fn u16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// JS `trimEnd()`.
fn trim_end(s: &str) -> &str {
    s.trim_end_matches(crate::jobs::cart_suggestions::text::is_js_ws)
}

/// JS `s.replace(/\s+/g, ' ')`.
fn squash(s: &str) -> String {
    let mut out = String::new();
    let mut ws = false;
    for c in s.chars() {
        if crate::jobs::cart_suggestions::text::is_js_ws(c) {
            if !ws {
                out.push(' ');
            }
            ws = true;
        } else {
            out.push(c);
            ws = false;
        }
    }
    out
}

/// `line`: cut to 140 UTF-16 units with an ellipsis.
fn line(text: &str) -> String {
    if u16_len(text) > BODY_MAX {
        format!("{}\u{2026}", trim_end(&u16_slice(text, BODY_MAX - 1)))
    } else {
        text.to_string()
    }
}

/// `previewOf` (inbox/rules.ts).
fn preview_of(body: &str) -> String {
    let l = squash(body);
    let l = crate::jobs::affiliates::js_trim(&l).to_string();
    if u16_len(&l) > PREVIEW_MAX {
        format!("{}\u{2026}", u16_slice(&l, PREVIEW_MAX - 1))
    } else {
        l
    }
}

/// JS `encodeURIComponent`.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[derive(Debug, Clone)]
enum Audience {
    Role(String),
    Members(Vec<String>, Option<String>),
    Approvers(Option<String>, String),
}

#[derive(Debug, Clone)]
struct Message {
    alert: String,
    title: String,
    body: String,
    url: String,
    tag: String,
    audience: Audience,
}

fn msg(alert: &str, title: String, body: String, url: String, tag: String, audience: Audience) -> Option<Message> {
    Some(Message { alert: alert.into(), title, body, url, tag, audience })
}

fn platform_name(p: Option<&str>) -> String {
    match p {
        None => "A sales channel".into(),
        Some("meta") => "Meta".into(),
        Some("google") => "Google".into(),
        Some("openai") => "ChatGPT".into(),
        Some("whatsapp") => "WhatsApp".into(),
        Some(o) => o.into(),
    }
}

/// `gatewayName(credentialGateway(g))`: the gateway family with its first letter in capitals.
fn gateway_name(g: &str) -> String {
    let id = if g.starts_with("razorpay") { "razorpay" } else { g };
    // JS charAt(0).toUpperCase(): one UTF-16 unit.
    let mut c = id.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// `isContractEvent`.
fn is_contract(kind: &str) -> bool {
    kind == "contract.signed" || kind == "contract.change_asked"
}

/// `pushMessageForRow` without the contract rows (those come from TS: `None` + `true`).
async fn message_for(tx: &Transaction<'_>, outbox: Uuid) -> anyhow::Result<(Option<Message>, bool)> {
    let Some(row) = tx.q_opt("select type, payload from outbox_event where id = $1", &[&outbox]).await? else { return Ok((None, false)) };
    let kind: String = row.get(0);
    let payload: Json = row.get::<_, Option<Json>>(1).unwrap_or(json!({}));
    let p = |k: &str| payload.get(k).and_then(Json::as_str).filter(|s| !s.is_empty()).map(String::from);
    if is_contract(&kind) {
        return Ok((None, true));
    }
    let role = |perm: &str| Audience::Role(perm.into());
    let m = match kind.as_str() {
        "order.placed" => {
            let Some(order) = p("orderId") else { return Ok((None, false)) };
            let Ok(oid) = order.parse::<Uuid>() else { return Ok((None, false)) };
            let o = tx.q_opt("select number, total_paise::bigint, is_test from \"order\" where id = $1", &[&oid]).await?;
            match o {
                Some(o) if !o.get::<_, bool>(2) => msg(
                    "newOrder",
                    format!("New order #{}", o.get::<_, i32>(0)),
                    format_inr(o.get(1)),
                    format!("/orders/{}", encode_uri_component(&order)),
                    format!("order-{order}"),
                    role("orders.read"),
                ),
                _ => None,
            }
        }
        "order.customer_request" => {
            let (Some(order), Some(req)) = (p("orderId"), p("customerRequest")) else { return Ok((None, false)) };
            let Ok(oid) = order.parse::<Uuid>() else { return Ok((None, false)) };
            let o = tx.q_opt("select number, is_test from \"order\" where id = $1", &[&oid]).await?;
            match o {
                Some(o) if !o.get::<_, bool>(1) => {
                    let n: i32 = o.get(0);
                    let title = match req.as_str() {
                        "cancel" => format!("Customer asked to cancel #{n}"),
                        "cancelled" => format!("Customer cancelled #{n}"),
                        "address" => format!("Customer changed the address on #{n}"),
                        other => anyhow::bail!("unknown customer request {other}"),
                    };
                    let body = if req == "cancel" { "Fulfilment is on hold. Cancel and refund it, or release the hold." } else { "See the order timeline." };
                    msg("newOrder", title, body.into(), format!("/orders/{}", encode_uri_component(&order)), format!("order-request-{order}"), role("orders.read"))
                }
                _ => None,
            }
        }
        "inbox.message_received" => {
            let (Some(conv), Some(mid)) = (p("conversationId"), p("messageId")) else { return Ok((None, false)) };
            let (Ok(cid), Ok(mid)) = (conv.parse::<Uuid>(), mid.parse::<Uuid>()) else { return Ok((None, false)) };
            let c = tx.q_opt("select contact_name, assignee_user_id, status from inbox_conversation where id = $1", &[&cid]).await?;
            let m = tx.q_opt("select body, kind from inbox_message where id = $1", &[&mid]).await?;
            match (c, m) {
                (Some(c), Some(m)) if c.get::<_, String>(2) != "blocked" => {
                    let body: String = m.get(0);
                    let kind: String = m.get(1);
                    let text = if !crate::jobs::affiliates::js_trim(&body).is_empty() {
                        preview_of(&body)
                    } else {
                        match kind.as_str() {
                            "product" => "Sent a product",
                            "image" => "Sent a photo",
                            "cart_event" => "Updated their cart",
                            "discount" => "Sent a discount",
                            _ => "Sent a message",
                        }
                        .into()
                    };
                    let name: Option<String> = c.get(0);
                    let title = name.map(|n| crate::jobs::affiliates::js_trim(&n).to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| "New message".into());
                    let assignee: Option<String> = c.get(1);
                    let audience = match assignee {
                        Some(a) if !a.is_empty() => Audience::Members(vec![a], Some("inbox.read".into())),
                        _ => role("inbox.read"),
                    };
                    msg("inboxMessage", title, line(&text), format!("/sales-channels/inbox/conversations?id={}", encode_uri_component(&conv)), format!("inbox-{conv}"), audience)
                }
                _ => None,
            }
        }
        "approval.requested" => {
            let Some(action) = p("actionId") else { return Ok((None, false)) };
            let Ok(aid) = action.parse::<Uuid>() else { return Ok((None, false)) };
            let a = tx.q_opt("select user_id, status, summary, needs_approver, permission, source from ai_action where id = $1", &[&aid]).await?;
            match a {
                Some(a) if a.get::<_, String>(1) == "proposed" => {
                    let user: String = a.get(0);
                    let summary: String = a.get(2);
                    let needs: bool = a.get(3);
                    let perm: Option<String> = a.get(4);
                    let source: Option<String> = a.get(5);
                    let (url, tag) = ("/settings/approvals".to_string(), format!("approval-{action}"));
                    if needs {
                        msg("approvalWaiting", "Approval waiting".into(), line(&summary), url, tag, Audience::Approvers(perm, user))
                    } else if source.as_deref() == Some("mcp") {
                        msg("approvalWaiting", "Your AI app is asking to make a change".into(), line(&summary), url, tag, Audience::Members(vec![user], None))
                    } else {
                        None
                    }
                }
                _ => None,
            }
        }
        "inventory.out" => {
            let Some(product) = p("productId") else { return Ok((None, false)) };
            let Ok(pid) = product.parse::<Uuid>() else { return Ok((None, false)) };
            match tx.q_opt("select title from product where id = $1", &[&pid]).await? {
                None => None,
                Some(prow) => {
                    let title: String = prow.get(0);
                    let variant = p("variantId");
                    let vt: Option<String> = match variant.as_deref().and_then(|v| v.parse::<Uuid>().ok()) {
                        Some(vid) => tx.q_opt("select title from variant where id = $1", &[&vid]).await?.and_then(|r| r.get(0)),
                        None => None,
                    };
                    let name = match vt {
                        Some(v) if !v.is_empty() && v != "Default Title" => format!("{title} ({v})"),
                        _ => title,
                    };
                    msg("lowStock", "Out of stock".into(), line(&format!("{name} just sold out.")), format!("/products/{}", encode_uri_component(&product)), format!("stock-{}", variant.unwrap_or(product.clone())), role("inventory.read"))
                }
            }
        }
        "payments.gateway_keys_refused" => {
            let g = payload.pointer("/gatewayAlert/gateway").and_then(Json::as_str).map(String::from);
            let name = gateway_name(g.as_deref().unwrap_or("payment gateway"));
            msg(
                "paymentProblem",
                format!("{name} rejected your API keys"),
                format!("Checkout hides {name} until you save working keys again."),
                "/settings/payments".into(),
                format!("gateway-{}", g.unwrap_or_else(|| "unknown".into())),
                role("payments.manage"),
            )
        }
        "channel.sync_failed" => {
            let platform = payload.get("platform").and_then(Json::as_str).map(String::from);
            let message = payload.get("message").and_then(Json::as_str).map(|m| crate::jobs::affiliates::js_trim(m).to_string()).filter(|m| !m.is_empty());
            let page = if matches!(platform.as_deref(), Some("meta") | Some("whatsapp")) { "/sales-channels/social" } else { "/sales-channels/agentic" };
            msg(
                "appErrors",
                format!("{} catalog sync failed", platform_name(platform.as_deref().filter(|p| !p.is_empty()))),
                line(&message.unwrap_or_else(|| "Your products did not update there. Open it to see why.".into())),
                page.into(),
                format!("channel-{}", platform.unwrap_or_else(|| "unknown".into())),
                role("settings.read"),
            )
        }
        "meta.access_removed" => msg(
            "appErrors",
            "Meta access ended".into(),
            "Facebook and Instagram stopped working with your store. Connect them again.".into(),
            "/sales-channels/social".into(),
            "meta-access".into(),
            role("settings.read"),
        ),
        "pixel.connection_failed" => msg(
            "appErrors",
            "Meta pixel stopped working".into(),
            "Meta stopped accepting your pixel token, so ad sales are not being counted.".into(),
            "/apps".into(),
            format!("pixel-{}", payload.get("externalId").and_then(Json::as_str).unwrap_or("unknown")),
            role("settings.read"),
        ),
        _ => None,
    };
    Ok((m, false))
}

/// The contract row's message as TS words it.
fn message_from_ts(m: &Json) -> Option<Message> {
    let st = |k: &str| m.get(k).and_then(Json::as_str).unwrap_or("").to_string();
    let a = m.get("audience")?;
    let perm = a.get("permission").and_then(Json::as_str).map(String::from);
    let audience = match a.get("kind").and_then(Json::as_str)? {
        "role" => Audience::Role(perm.unwrap_or_default()),
        "members" => Audience::Members(a.get("userIds").and_then(Json::as_array).map(|v| v.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(), perm),
        "approvers" => Audience::Approvers(perm, a.get("askerId").and_then(Json::as_str).unwrap_or("").into()),
        _ => return None,
    };
    Some(Message { alert: st("alert"), title: st("title"), body: st("body"), url: st("url"), tag: st("tag"), audience })
}

/// `memberAccess` with the approval ticks: (isOwner, permissions, needsApproval).
async fn access(tx: &Transaction<'_>, store: Uuid, user: &str) -> anyhow::Result<Option<(bool, Vec<String>, Vec<String>)>> {
    let Some(row) = tx.q_opt("select r.id, r.slug from store_member m join role r on r.id = m.role_id where m.store_id = $1 and m.user_id = $2 limit 1", &[&store, &user]).await? else {
        return Ok(None);
    };
    let role: Uuid = row.get(0);
    let owner = row.get::<_, String>(1) == "owner";
    let grants: Vec<String> = tx.q("select permission from role_permission where role_id = $1", &[&role]).await?.iter().map(|r| r.get(0)).collect();
    let ticks: Vec<String> = if owner { vec![] } else { tx.q("select permission from role_approval where role_id = $1", &[&role]).await?.iter().map(|r| r.get(0)).collect() };
    Ok(Some((owner, grants, ticks)))
}

fn in_audience(a: &Audience, user: &str, owner: bool, perms: &[String], ticks: &[String]) -> bool {
    let holds = |p: &str| owner || perms.iter().any(|x| x == p);
    match a {
        Audience::Role(p) => holds(p),
        Audience::Members(ids, p) => ids.iter().any(|i| i == user) && p.as_deref().is_none_or(holds),
        Audience::Approvers(p, asker) => {
            user != asker
                && (owner
                    || (perms.iter().any(|x| x == "approvals.manage")
                        && p.as_deref().is_none_or(|p| perms.iter().any(|x| x == p) && !ticks.iter().any(|x| x == p))))
        }
    }
}

struct Device {
    id: Uuid,
    endpoint: String,
    p256dh: String,
    auth: String,
}

/// `pushDevicesOf`: a device whose keys no key opens is left out.
async fn devices_of(tx: &Transaction<'_>, users: &[String]) -> anyhow::Result<Vec<Device>> {
    if users.is_empty() {
        return Ok(vec![]);
    }
    // `decryptSecret(v, settingsSecret)`: the secret and SETTINGS_SECRET_PREVIOUS; a plain value fails.
    let keyring = crate::secrets::keyring_from_env();
    let rows = tx.q("select id, endpoint, p256dh, auth from member_push_subscription where user_id = any($1)", &[&users]).await?;
    let mut out = Vec::new();
    for r in rows {
        let (p, a): (String, String) = (r.get(2), r.get(3));
        let open = |v: &str| -> Option<String> { crate::secrets::decrypt(v, &keyring).ok() };
        if let (Some(p256dh), Some(auth)) = (open(&p), open(&a)) {
            out.push(Device { id: r.get(0), endpoint: r.get(1), p256dh, auth });
        }
    }
    Ok(out)
}

const TEST_PUSH: (&str, &str, &str, &str) = ("Push notifications are on", "This is a test. New orders, messages and approvals will show up like this.", "/account/notifications", "push-test");

pub async fn run(ctx: &Ctx, render: &Renderer, data: &Json) -> anyhow::Result<Json> {
    let store = s(data, "storeId").to_string();
    let sid: Uuid = store.parse()?;
    let test_user = data.get("testUserId").and_then(Json::as_str).map(String::from);
    let outbox: Option<Uuid> = data.get("outboxId").and_then(Json::as_str).and_then(|o| o.parse().ok());
    // Contract rows: TS words them (asked before the transaction, it opens its own).
    let mut ts_message: Option<Json> = None;
    if test_user.is_none() {
        if let Some(ob) = outbox {
            let is_contract = with_store(&ctx.pool, &store, move |tx| {
                async move { Ok(tx.q_opt("select type from outbox_event where id = $1", &[&ob]).await?.is_some_and(|r| is_contract(&r.get::<_, String>(0)))) }.boxed()
            })
            .await?;
            if is_contract {
                let out = render.queue_op(json!({ "op": "pushMessage", "storeId": store, "outboxId": ob.to_string() }), 60).await?;
                ts_message = out.get("message").filter(|m| m.is_object()).cloned();
            }
        }
    }
    let plan = with_store(&ctx.pool, &store, move |tx| {
        async move {
            if let Some(user) = test_user {
                let devices = devices_of(tx, &[user]).await?;
                let (title, body, url, tag) = TEST_PUSH;
                return Ok(Some((json!({ "title": title, "body": body, "url": url, "tag": tag, "storeId": sid.to_string() }), 1usize, devices)));
            }
            let message = match ts_message {
                Some(m) => message_from_ts(&m),
                None => match outbox {
                    Some(ob) => message_for(tx, ob).await?.0,
                    None => None,
                },
            };
            let Some(message) = message else { return Ok(None) };
            let rows = tx
                .q("select m.user_id, m.notification_prefs from store_member m join \"user\" u on u.id = m.user_id where m.store_id = $1 and m.status = 'active'", &[&sid])
                .await?;
            let mut users = Vec::new();
            for r in rows {
                let user: String = r.get(0);
                let Some((owner, perms, ticks)) = access(tx, sid, &user).await? else { continue };
                if !in_audience(&message.audience, &user, owner, &perms, &ticks) {
                    continue;
                }
                let prefs: Option<Json> = r.get(1);
                if parse_prefs(prefs.as_ref(), owner).get(&message.alert).push {
                    users.push(user);
                }
            }
            let devices = devices_of(tx, &users).await?;
            let payload = json!({ "title": message.title, "body": message.body, "url": message.url, "tag": message.tag, "storeId": sid.to_string() });
            Ok(Some((payload, users.len(), devices)))
        }
        .boxed()
    })
    .await?;
    let members = plan.as_ref().map(|p| p.1).unwrap_or(0);
    let Some((payload, _, devices)) = plan else { return Ok(json!({ "members": 0, "sent": 0, "failed": 0, "gone": 0 })) };
    if devices.is_empty() {
        return Ok(json!({ "members": members, "sent": 0, "failed": 0, "gone": 0 }));
    }
    let body = payload.to_string();
    let sends = devices.iter().map(|d| send_one(ctx, render, d, &body));
    let outcomes = futures_util::future::join_all(sends).await;
    let (mut sent, mut failed, mut gone) = (0, 0, 0);
    let mut errors: Vec<String> = Vec::new();
    let marks: Vec<(Uuid, bool)> = devices
        .iter()
        .zip(outcomes)
        .filter_map(|(d, r)| match r {
            Outcome::Ok => {
                sent += 1;
                Some((d.id, true))
            }
            Outcome::Gone => {
                gone += 1;
                Some((d.id, false))
            }
            Outcome::Failed(e) => {
                failed += 1;
                errors.push(e);
                None
            }
        })
        .collect();
    with_store(&ctx.pool, &store, move |tx| {
        async move {
            let now = crate::jobs::prune::js_now();
            for (id, ok) in marks {
                if ok {
                    tx.exec("update member_push_subscription set last_ok_at = $2 where id = $1", &[&id, &now]).await?;
                } else {
                    tx.exec("delete from member_push_subscription where id = $1", &[&id]).await?;
                }
            }
            Ok(())
        }
        .boxed()
    })
    .await?;
    if failed > 0 {
        eprintln!("push send failed store={store} errors={errors:?}");
    }
    if sent == 0 && failed > 0 {
        anyhow::bail!("push failed: {}", errors.first().cloned().unwrap_or_default());
    }
    Ok(json!({ "members": members, "sent": sent, "failed": failed, "gone": gone }))
}

enum Outcome {
    Ok,
    Gone,
    Failed(String),
}

/// `webPushSender`: 2xx ok; 404 / 410 gone; anything else failed (`<status> <message>`).
async fn send_one(ctx: &Ctx, render: &Renderer, d: &Device, payload: &str) -> Outcome {
    let built = match render.queue_op(json!({ "op": "webPushRequest", "endpoint": d.endpoint, "keys": { "p256dh": d.p256dh, "auth": d.auth }, "payload": payload }), 60).await {
        Ok(b) => b,
        Err(e) => return Outcome::Failed(format!("{e:#}")),
    };
    use base64::Engine;
    let body = base64::engine::general_purpose::STANDARD.decode(built.get("body").and_then(Json::as_str).unwrap_or("")).unwrap_or_default();
    let endpoint = built.get("endpoint").and_then(Json::as_str).unwrap_or(&d.endpoint).to_string();
    let mut req = ctx.http.post(&endpoint).timeout(std::time::Duration::from_secs(15)).body(body);
    for (k, v) in built.get("headers").and_then(Json::as_object).into_iter().flatten() {
        let v = match v {
            Json::String(s) => s.clone(),
            other => other.to_string(),
        };
        req = req.header(k.as_str(), v);
    }
    match req.send().await {
        Err(e) => Outcome::Failed(e.to_string()),
        Ok(res) => {
            let status = res.status().as_u16();
            if (200..300).contains(&status) {
                Outcome::Ok
            } else if status == 404 || status == 410 {
                Outcome::Gone
            } else {
                Outcome::Failed(format!("{status} Received unexpected response code"))
            }
        }
    }
}
