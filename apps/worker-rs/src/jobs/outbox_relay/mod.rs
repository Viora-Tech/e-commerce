//! outbox-relay: a copy of `createOutboxRelay` (apps/worker/src/outbox-relay.ts) and
//! `relayStoreOutbox` / `dispatchRow` (packages/core/src/outbox/relay.ts). Every store with
//! undispatched outbox rows: up to 50 rows, oldest first, claimed `for update skip locked` in one
//! store transaction; each row fanned out to its consumers (a notification job, staff and app
//! push, an inbox WhatsApp send, one app-event job per app that hooks the event, domain route
//! jobs, IndexNow's removed paths, products-changed app jobs, automation triggers, Pixels order
//! jobs, back-in-stock restock jobs) and marked dispatched, or left with its error and attempt
//! count for the next tick.
//!
//! The event tables and which app hooks what come from TS as `routes.json`
//! (tools/outbox/consts.ts; the parity case `outbox-routes` checks it is current).
//!
//! Not ported: the platform's own sales store (`PLATFORM_SALES_STORE_ID`). Its paid and refunded
//! plan orders also mark bills paid, grant or revoke signup invites and add AI credits; that store
//! is left to the TS relay (skipped here, with a log line): with `outbox-relay` on
//! `RUST_WORKER_JOBS` the TS worker stops consuming the queue and relays that one store on its own
//! 5 s clock (apps/worker/src/outbox-relay.ts `salesStoreRelay`).
use crate::db::Cached;
use super::apps::installed_apps;
use super::prune::js_now;
use super::Ctx;
use crate::bull::pack::P;
use crate::bull::{scripts, Keys};
use crate::db::store_ids;
use serde_json::{json, Map, Value as Json};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use uuid::Uuid;

const BATCH: i64 = 50;
const NOTIFICATIONS_QUEUE: &str = "{notifications}-send";
const APP_EVENTS_QUEUE: &str = "{apps}-events";
const APP_JOBS_QUEUE: &str = "{apps}-jobs";
const PUSH_QUEUE: &str = "{push}-send";
const MOBILE_PUSH_QUEUE: &str = "{push}-mobile";
const INBOX_WHATSAPP_QUEUE: &str = "{inbox}-whatsapp-send";
const DOMAIN_ROUTE_QUEUE: &str = "{domains}-route";
const AUTOMATION_TRIGGER_QUEUE: &str = "{automations}-trigger";
const PIXELS_ORDER_QUEUE: &str = "{pixels}-order";
const BACK_IN_STOCK_QUEUE: &str = "{back-in-stock}-restock";
const INDEXNOW_MAX_REMOVED: isize = 10_000;
const INDEXNOW_KEEP_SECONDS: i64 = 24 * 60 * 60;

/// The routing tables from TS (`routes.json`).
pub struct Routes {
    notification_template: HashMap<String, String>,
    app_event: HashMap<String, String>,
    repeatable: HashSet<String>,
    resend: HashSet<String>,
    push: HashSet<String>,
    mobile_push: HashSet<String>,
    automation: HashSet<String>,
    pixels: HashSet<String>,
    pixels_app_id: String,
    products_changed_job: String,
    route_attempts: f64,
    route_backoff_ms: f64,
    core: String,
    /// Load order: (plugin id, the app events it hooks, its job names).
    plugins: Vec<(String, HashSet<String>, HashSet<String>)>,
}

/// Plugin ids whose `orderLinks` / `emailAttachments` add to order emails (from routes.json, so the
/// `outbox-routes` parity case catches a new one).
pub fn email_extra_apps() -> &'static Vec<String> {
    static A: OnceLock<Vec<String>> = OnceLock::new();
    A.get_or_init(|| {
        let j: Json = serde_json::from_str(include_str!("routes.json")).expect("routes.json");
        j["emailExtraApps"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
    })
}

pub fn routes() -> &'static Routes {
    static R: OnceLock<Routes> = OnceLock::new();
    R.get_or_init(|| {
        let j: Json = serde_json::from_str(include_str!("routes.json")).expect("routes.json");
        let map = |k: &str| -> HashMap<String, String> {
            j[k].as_object().unwrap().iter().filter_map(|(t, v)| v.as_str().map(|s| (t.clone(), s.to_string()))).collect()
        };
        let set = |v: &Json| -> HashSet<String> { v.as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_string()).collect() };
        Routes {
            notification_template: map("notificationTemplate"),
            app_event: map("appEvent"),
            repeatable: set(&j["repeatable"]),
            resend: set(&j["resend"]),
            push: set(&j["push"]),
            mobile_push: set(&j["mobilePush"]),
            automation: set(&j["automation"]),
            pixels: set(&j["pixels"]),
            pixels_app_id: j["pixelsAppId"].as_str().unwrap().into(),
            products_changed_job: j["productsChangedJob"].as_str().unwrap().into(),
            route_attempts: j["routeAttempts"].as_f64().unwrap(),
            route_backoff_ms: j["routeBackoffMs"].as_f64().unwrap(),
            core: j["corePluginId"].as_str().unwrap().into(),
            plugins: j["plugins"].as_array().unwrap().iter().map(|p| (p["id"].as_str().unwrap().into(), set(&p["hooks"]), set(&p["jobs"]))).collect(),
        }
    })
}

impl Routes {
    /// `plugins.hooksFor(event, installed)`: plugin ids in load order, core always allowed.
    fn hooks_for(&self, event: &str, installed: &[String]) -> Vec<&str> {
        self.plugins
            .iter()
            .filter(|(id, hooks, _)| hooks.contains(event) && (*id == self.core || installed.contains(id)))
            .map(|(id, _, _)| id.as_str())
            .collect()
    }

    /// `plugins.jobFor(pluginId, name, installed) != null`.
    fn has_job(&self, plugin: &str, name: &str, installed: &[String]) -> bool {
        if plugin != self.core && !installed.iter().any(|i| i == plugin) {
            return false;
        }
        self.plugins.iter().find(|(id, _, _)| id == plugin).is_some_and(|(_, _, jobs)| jobs.contains(name))
    }
}

/// JS truthiness of a payload field (`payload.x && ...`).
fn truthy(v: Option<&Json>) -> bool {
    match v {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(Json::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Json::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// A payload value in a JS template string (`${payload.orderId}`).
fn js_str(v: Option<&Json>) -> String {
    match v {
        None => "undefined".into(),
        Some(Json::Null) => "null".into(),
        Some(Json::String(s)) => s.clone(),
        Some(Json::Bool(b)) => b.to_string(),
        Some(Json::Number(n)) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 1e21 => format!("{}", f as i64),
            _ => n.to_string(),
        },
        Some(Json::Array(a)) => a.iter().map(|x| if x.is_null() { String::new() } else { js_str(Some(x)) }).collect::<Vec<_>>().join(","),
        Some(Json::Object(_)) => "[object Object]".into(),
    }
}

/// `JSON.parse` then `JSON.stringify` of a jsonb value: integral numbers lose a `.0`.
fn js_json(v: &Json) -> Json {
    match v {
        Json::Number(n) if !n.is_i64() && !n.is_u64() => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 9.007_199_254_740_992e15 => json!(f as i64),
            _ => v.clone(),
        },
        Json::Array(a) => Json::Array(a.iter().map(js_json).collect()),
        Json::Object(o) => Json::Object(o.iter().map(|(k, x)| (k.clone(), js_json(x))).collect()),
        _ => v.clone(),
    }
}

/// `{ ...obj, k: payload.k }`: kept when the payload has the key (null included), as JSON does.
fn put(m: &mut Map<String, Json>, k: &str, payload: &Map<String, Json>, from: &str) {
    if let Some(v) = payload.get(from) {
        m.insert(k.into(), js_json(v));
    }
}

/// BullMQ's custom id checks (`Queue.addJob`, `Job.validateOptions`).
fn check_job_id(id: &str) -> anyhow::Result<()> {
    if id == "0" || id.starts_with("0:") {
        anyhow::bail!("JobId cannot be '0' or start with 0:");
    }
    let digits = id.strip_prefix('-').unwrap_or(id);
    let integer = !digits.is_empty() && digits.len() <= 15 && digits.bytes().all(|b| b.is_ascii_digit()) && (digits == "0" || !digits.starts_with('0')) && id != "-0";
    if integer {
        anyhow::bail!("Custom Id cannot be integers");
    }
    if id.contains(':') && id.split(':').count() != 3 {
        anyhow::bail!("Custom Id cannot contain :");
    }
    Ok(())
}

/// `queue.add(name, data, opts)`: `attempts` first, then the options in the order TS writes them.
async fn add(ctx: &Ctx, queue: &str, name: &str, data: &Json, job_id: Option<&str>, opts: Vec<(&str, P)>) -> anyhow::Result<()> {
    if let Some(id) = job_id {
        check_job_id(id)?;
    }
    let mut all: Vec<(&str, P)> = Vec::new();
    let attempts = opts.iter().find(|(k, _)| *k == "attempts").map(|(_, v)| v.clone()).unwrap_or(P::n(0));
    all.push(("attempts", attempts));
    for (k, v) in opts {
        if k != "attempts" {
            all.push((k, v));
        }
    }
    let q = Keys::new(&ctx.prefix, queue);
    let mut conn = ctx.redis.clone();
    scripts::add_job(&mut conn, &q, name, &data.to_string(), job_id, 0, 0, &P::map(all)).await?;
    Ok(())
}

fn backoff(kind: &str, delay: f64) -> P {
    P::map(vec![("type", P::s(kind)), ("delay", P::n(delay))])
}

/// `enqueueNotification(queue, job)`: the job's fields in `NotificationJob` order as built.
async fn notify(ctx: &Ctx, job: Map<String, Json>) -> anyhow::Result<()> {
    let s = |k: &str| js_str(job.get(k));
    let key = job.get("key").filter(|v| truthy(Some(v))).map(|v| format!("-{}", js_str(Some(v)))).unwrap_or_default();
    let id = format!("{}:{}:{}{key}", s("storeId"), s("orderId"), s("template"));
    let name = s("template");
    add(ctx, NOTIFICATIONS_QUEUE, &name, &Json::Object(job), Some(&id), vec![("jobId", P::s(id.clone())), ("attempts", P::n(3)), ("backoff", backoff("exponential", 5_000.0))]).await
}

struct Row {
    id: Uuid,
    store: String,
    kind: String,
    payload: Map<String, Json>,
    attempts: i32,
}

/// Which optional consumers this worker has (`createOutboxRelay`'s options): staff push only with
/// VAPID keys, like `pushWorkerFromEnv`; the rest always.
struct Wired {
    push: bool,
}

/// `dispatchRow(deps, row)`.
async fn dispatch_row(ctx: &Ctx, wired: &Wired, row: &Row) -> anyhow::Result<()> {
    let r = routes();
    let t = row.kind.as_str();
    let p = &row.payload;
    let store = row.store.as_str();
    let rid = row.id.to_string();
    let base = |order: Option<&Json>, template: &str| {
        let mut m = Map::new();
        m.insert("storeId".into(), json!(store));
        if let Some(o) = order {
            m.insert("orderId".into(), js_json(o));
        }
        m.insert("template".into(), json!(template));
        m
    };
    let order_less = |template: &str, key: &str| {
        let mut m = Map::new();
        m.insert("storeId".into(), json!(store));
        m.insert("orderId".into(), json!(""));
        m.insert("template".into(), json!(template));
        m.insert("key".into(), json!(key));
        m
    };

    let is_return_refund = t == "refund.created" && truthy(p.get("returnId"));
    if let Some(template) = r.notification_template.get(t) {
        if !is_return_refund && p.get("notifyCustomer") != Some(&Json::Bool(false)) {
            let mut m = base(p.get("orderId"), template);
            if r.repeatable.contains(t) {
                m.insert("key".into(), json!(rid));
            }
            put(&mut m, "returnId", p, "returnId");
            put(&mut m, "refundId", p, "refundId");
            put(&mut m, "shipmentId", p, "shipmentId");
            put(&mut m, "custom", p, "custom");
            put(&mut m, "requires", p, "requires");
            if r.resend.contains(t) {
                m.insert("resend".into(), json!(true));
            }
            notify(ctx, m).await?;
        }
    }
    let row_job = json!({ "storeId": store, "outboxId": rid });
    let keep = |opts: &mut Vec<(&str, P)>| {
        opts.push(("removeOnComplete", P::n(1000)));
        opts.push(("removeOnFail", P::n(1000)));
    };
    if wired.push && r.push.contains(t) {
        let id = format!("push-{rid}");
        let mut o = vec![("jobId", P::s(id.clone())), ("attempts", P::n(3)), ("backoff", backoff("exponential", 10_000.0))];
        keep(&mut o);
        add(ctx, PUSH_QUEUE, "row", &row_job, Some(&id), o).await?;
    }
    if r.mobile_push.contains(t) {
        let id = format!("mobile-push-{rid}");
        let mut o = vec![("jobId", P::s(id.clone())), ("attempts", P::n(3)), ("backoff", backoff("exponential", 10_000.0))];
        keep(&mut o);
        add(ctx, MOBILE_PUSH_QUEUE, "row", &row_job, Some(&id), o).await?;
    }
    if t == "inbox.whatsapp_reply" && truthy(p.get("messageId")) {
        let msg = js_json(&p["messageId"]);
        let id = format!("inbox-wa-{}", js_str(Some(&msg)));
        let mut o = vec![("jobId", P::s(id.clone())), ("attempts", P::n(4)), ("backoff", backoff("exponential", 5_000.0))];
        keep(&mut o);
        add(ctx, INBOX_WHATSAPP_QUEUE, "send", &json!({ "storeId": store, "messageId": msg }), Some(&id), o).await?;
    }
    if let Some(event) = r.app_event.get(t) {
        let installed = installed_apps(ctx, store).await?;
        for plugin in r.hooks_for(event, &installed) {
            let mut m = Map::new();
            m.insert("storeId".into(), json!(store));
            m.insert("event".into(), json!(event));
            let order = match p.get("orderId") {
                None | Some(Json::Null) => json!(""),
                Some(v) => js_json(v),
            };
            m.insert("orderId".into(), order.clone());
            put(&mut m, "refundId", p, "refundId");
            if truthy(p.get("customerId")) {
                m.insert("customerId".into(), js_json(&p["customerId"]));
                m.insert("key".into(), json!(rid));
            }
            if t == "order.edited" {
                m.insert("key".into(), json!(rid));
            }
            if t == "product.published" && truthy(p.get("productId")) {
                m.insert("productId".into(), js_json(&p["productId"]));
                m.insert("key".into(), js_json(&p["productId"]));
            }
            m.insert("pluginId".into(), json!(plugin));
            let subject = [m.get("key"), m.get("refundId"), Some(&order)].into_iter().flatten().find(|v| !v.is_null()).cloned();
            let id = format!("{store}:{event}:{}-{plugin}", js_str(subject.as_ref()));
            add(ctx, APP_EVENTS_QUEUE, event, &Json::Object(m), Some(&id), vec![("jobId", P::s(id.clone())), ("attempts", P::n(5)), ("backoff", backoff("exponential", 10_000.0))]).await?;
        }
    }
    if t == "newsletter.confirm_requested" && truthy(p.get("signupId")) {
        let mut m = order_less("newsletter_confirm", &rid);
        m.insert("signupId".into(), js_json(&p["signupId"]));
        notify(ctx, m).await?;
    }
    if t == "contact.message_received" && truthy(p.get("contactMessageId")) {
        let mut m = order_less("contact_message", &rid);
        m.insert("contactMessageId".into(), js_json(&p["contactMessageId"]));
        notify(ctx, m).await?;
    }
    if t == "forms.submission_received" && truthy(p.get("formSubmissionId")) {
        let mut m = order_less("contact_message", &rid);
        m.insert("formSubmissionId".into(), js_json(&p["formSubmissionId"]));
        notify(ctx, m).await?;
    }
    if t == "back_in_stock.confirm_requested" && truthy(p.get("backInStockSignupId")) {
        let mut m = order_less("back_in_stock_confirm", &rid);
        m.insert("backInStockSignupId".into(), js_json(&p["backInStockSignupId"]));
        notify(ctx, m).await?;
    }
    if t == "review.request_due" && truthy(p.get("orderId")) {
        let template = if p.get("reviewRequestKind").and_then(Json::as_str) == Some("reminder") { "review_reminder" } else { "review_request" };
        let mut m = base(p.get("orderId"), template);
        m.insert("key".into(), json!(rid));
        notify(ctx, m).await?;
    }
    for (kind, template) in [("review.replied", "review_reply"), ("review.rewarded", "review_reward")] {
        if t == kind && truthy(p.get("reviewId")) {
            let mut m = order_less(template, &rid);
            m.insert("reviewId".into(), js_json(&p["reviewId"]));
            notify(ctx, m).await?;
        }
    }
    let question = match t {
        "review.question_asked" => Some("question_asked"),
        "review.question_answered" => Some("question_answered"),
        _ => None,
    };
    if let Some(template) = question {
        if truthy(p.get("questionId")) {
            let mut m = order_less(template, &rid);
            m.insert("questionId".into(), js_json(&p["questionId"]));
            notify(ctx, m).await?;
        }
    }
    if t == "affiliate.applied" && truthy(p.get("affiliateId")) {
        let mut m = order_less("affiliate_application", &rid);
        m.insert("affiliateId".into(), js_json(&p["affiliateId"]));
        notify(ctx, m).await?;
    }
    let notice = match t {
        "affiliate.approved" => Some("approved"),
        "affiliate.commission_created" => Some("sale"),
        "affiliate.payout_paid" => Some("payout"),
        "affiliate.rejected" => Some("rejected"),
        _ => None,
    };
    if let Some(notice) = notice {
        if truthy(p.get("affiliateId")) {
            let mut m = order_less("affiliate_update", &rid);
            m.insert("affiliateId".into(), js_json(&p["affiliateId"]));
            m.insert("affiliateNotice".into(), json!(notice));
            put(&mut m, "commissionId", p, "commissionId");
            put(&mut m, "payoutId", p, "payoutId");
            notify(ctx, m).await?;
        }
    }
    let route_opts = |id: &str| vec![("jobId", P::s(id.to_string())), ("attempts", P::n(r.route_attempts)), ("backoff", backoff("exponential", r.route_backoff_ms))];
    if t == "domain.route_requested" && truthy(p.get("domainId")) {
        let mut m = Map::new();
        m.insert("action".into(), json!("add"));
        m.insert("storeId".into(), json!(store));
        m.insert("domainId".into(), js_json(&p["domainId"]));
        if truthy(p.get("reregister")) {
            m.insert("reregister".into(), json!(true));
        }
        let id = format!("route-add-{rid}");
        add(ctx, DOMAIN_ROUTE_QUEUE, "add", &Json::Object(m), Some(&id), route_opts(&id)).await?;
    }
    if t == "domain.route_removed" && truthy(p.get("hostname")) {
        let id = format!("route-remove-{rid}");
        let data = json!({ "action": "remove", "storeId": store, "hostname": js_json(&p["hostname"]) });
        add(ctx, DOMAIN_ROUTE_QUEUE, "remove", &data, Some(&id), route_opts(&id)).await?;
    }
    if t == "seo.paths_removed" {
        let paths: Vec<String> = p.get("paths").and_then(Json::as_array).map(|a| a.iter().map(|x| js_str(Some(x))).collect()).unwrap_or_default();
        if !paths.is_empty() {
            // `noteIndexNowRemoved`.
            let key = format!("indexnow:removed:{store}");
            let mut conn = ctx.redis.clone();
            let _: () = redis::pipe()
                .atomic()
                .rpush(&key, &paths)
                .ignore()
                .ltrim(&key, -INDEXNOW_MAX_REMOVED, -1)
                .ignore()
                .expire(&key, INDEXNOW_KEEP_SECONDS)
                .ignore()
                .query_async(&mut conn)
                .await?;
        }
    }
    if t == "catalog.products_changed" && p.get("productIds").and_then(Json::as_array).is_some_and(|a| !a.is_empty()) {
        let installed = installed_apps(ctx, store).await?;
        for plugin in &installed {
            if !r.has_job(plugin, &r.products_changed_job, &installed) {
                continue;
            }
            // `enqueueAppJob(..., 'products-<row>')`.
            let dedupe = format!("products-{rid}");
            let id = format!("{store}:{plugin}:{}", dedupe.replace(':', "-"));
            let data = json!({ "storeId": store, "pluginId": plugin, "name": r.products_changed_job, "data": { "productIds": js_json(&p["productIds"]) } });
            let o = vec![("jobId", P::s(id.clone())), ("attempts", P::n(3)), ("backoff", backoff("exponential", 5_000.0)), ("removeOnComplete", P::Bool(true))];
            add(ctx, APP_JOBS_QUEUE, &format!("{plugin}:{}", r.products_changed_job), &data, Some(&id), o).await?;
        }
    }
    if t == "automation.order_update" && truthy(p.get("orderId")) && truthy(p.get("notificationTemplate")) {
        let template = js_str(p.get("notificationTemplate"));
        let mut m = base(p.get("orderId"), &template);
        m.insert("template".into(), js_json(&p["notificationTemplate"]));
        notify(ctx, m).await?;
    }
    let trigger_opts = |id: &str| {
        let mut o = vec![("jobId", P::s(id.to_string())), ("attempts", P::n(5)), ("backoff", backoff("exponential", 10_000.0)), ("removeOnComplete", P::Bool(true))];
        o.push(("removeOnFail", P::n(1000)));
        o
    };
    if r.automation.contains(t) {
        let id = format!("trg-{rid}");
        add(ctx, AUTOMATION_TRIGGER_QUEUE, "trigger", &row_job, Some(&id), trigger_opts(&id)).await?;
    }
    if r.pixels.contains(t) {
        let installed = installed_apps(ctx, store).await?;
        if installed.contains(&r.pixels_app_id) {
            let id = format!("px-order-{rid}");
            add(ctx, PIXELS_ORDER_QUEUE, "order", &row_job, Some(&id), trigger_opts(&id)).await?;
        }
    }
    if t == "inventory.restocked" && truthy(p.get("variantId")) {
        let mut m = Map::new();
        m.insert("storeId".into(), json!(store));
        m.insert("variantId".into(), js_json(&p["variantId"]));
        put(&mut m, "locationId", p, "locationId");
        let id = format!("restock-{store}-{rid}");
        add(ctx, BACK_IN_STOCK_QUEUE, "restocked", &Json::Object(m), Some(&id), vec![("jobId", P::s(id.clone())), ("attempts", P::n(5)), ("backoff", backoff("exponential", 10_000.0))]).await?;
    }
    Ok(())
}

/// `relayStoreOutbox(deps, storeId)`: (dispatched, failed).
pub async fn relay_store(ctx: &Ctx, store: &str) -> anyhow::Result<(i64, i64)> {
    let sid: Uuid = store.parse()?;
    let wired = Wired { push: ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"].iter().all(|k| std::env::var(k).is_ok_and(|v| !v.is_empty())) };
    // `withStore` written out: the fan-out borrows `ctx` while the claim transaction is open.
    let mut client = ctx.pool.get().await?;
    let tx = client.transaction().await?;
    tx.exec("select set_config('app.store_id', $1, true)", &[&store]).await?;
    let rows: Vec<Row> = tx
        .q(
            "select id, type, payload, attempts from outbox_event where store_id = $1 and dispatched_at is null \
             order by created_at asc limit $2 for update skip locked",
            &[&sid, &BATCH],
        )
        .await?
        .iter()
        .map(|r| {
            let payload: Json = r.get(2);
            Row { id: r.get(0), store: store.to_string(), kind: r.get(1), payload: payload.as_object().cloned().unwrap_or_default(), attempts: r.get(3) }
        })
        .collect();
    let (mut dispatched, mut failed) = (0, 0);
    for row in &rows {
        match dispatch_row(ctx, &wired, row).await {
            Ok(()) => {
                // rust-api-ok: each event is marked right after its own dispatch (ok or failed), as TS
                tx.exec("update outbox_event set dispatched_at = $2, attempts = $3 where id = $1", &[&row.id, &js_now(), &(row.attempts + 1)]).await?;
                dispatched += 1;
            }
            Err(e) => {
                failed += 1;
                let message = format!("{e:#}");
                eprintln!("[outbox] {}/{} ({}) failed: {message}", row.store, row.id, row.kind);
                let cut = super::cart_suggestions::text::u16slice(&message, 2000);
                tx.exec("update outbox_event set attempts = $2, last_error = $3 where id = $1", &[&row.id, &(row.attempts + 1), &cut]).await?;
            }
        }
    }
    tx.commit().await?;
    Ok((dispatched, failed))
}

/// The `{outbox}-relay` queue (TS `createOutboxRelay`'s Worker), consumed here when
/// `RUST_WORKER_JOBS` names `outbox-relay`: the 5 s repeat job walks every store, a nudge
/// (`{ storeId }`, `nudgeOutboxRelay`) only its store. Concurrency 1, as TS.
pub const OUTBOX_RELAY_QUEUE: &str = "{outbox}-relay";

pub fn processor(ctx: std::sync::Arc<Ctx>) -> crate::bull::Processor {
    use futures_util::FutureExt;
    std::sync::Arc::new(move |job: crate::bull::Job| {
        let ctx = ctx.clone();
        async move {
            let store = job.data.get("storeId").and_then(Json::as_str).filter(|s| !s.is_empty()).map(String::from);
            run_for(&ctx, store).await.map_err(|e| crate::bull::JobError::Fail(format!("{e:#}")))
        }
        .boxed()
    })
}

/// One relay tick over every store with undispatched rows: `{ stores, dispatched, failed }`.
pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    run_for(ctx, None).await
}

/// `run`, or with `store` (a nudge) that store alone, as the TS processor's
/// `job.data.storeId ? [job.data.storeId] : await storesWithUndispatchedOutboxEvents(db)`.
pub async fn run_for(ctx: &Ctx, store: Option<String>) -> anyhow::Result<Json> {
    // The relay's producers are Node `Queue`s made at worker start; each writes its meta hash.
    for q in [NOTIFICATIONS_QUEUE, APP_EVENTS_QUEUE, APP_JOBS_QUEUE, PUSH_QUEUE, MOBILE_PUSH_QUEUE, INBOX_WHATSAPP_QUEUE, DOMAIN_ROUTE_QUEUE, AUTOMATION_TRIGGER_QUEUE, PIXELS_ORDER_QUEUE, BACK_IN_STOCK_QUEUE] {
        scripts::set_queue_meta(&mut ctx.redis.clone(), &Keys::new(&ctx.prefix, q)).await?;
    }
    let stores = match store {
        Some(s) => vec![s],
        None => store_ids(&ctx.pool, "select stores_with_undispatched_outbox_events() as id", &[]).await?,
    };
    let sales = std::env::var("PLATFORM_SALES_STORE_ID").ok().filter(|s| !s.is_empty());
    let (mut dispatched, mut failed) = (0, 0);
    for store in &stores {
        if sales.as_deref() == Some(store.as_str()) {
            eprintln!("[outbox] {store} is the platform sales store; its rows stay with the TS relay");
            continue;
        }
        match relay_store(ctx, store).await {
            Ok((d, f)) => {
                dispatched += d;
                failed += f;
            }
            Err(e) => eprintln!("outbox relay failed {store}: {e:#}"),
        }
    }
    Ok(json!({ "stores": stores.len(), "dispatched": dispatched, "failed": failed }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routes_load_and_hooks_follow_load_order() {
        let r = routes();
        assert_eq!(r.notification_template.get("order.placed").map(String::as_str), Some("order_placed"));
        assert!(!r.notification_template.contains_key("order.cancelled"));
        let installed = vec!["loyalty".to_string(), "affiliates".to_string()];
        assert_eq!(r.hooks_for("order.paid", &installed), vec!["affiliates", "loyalty"]);
        assert!(r.has_job("meilisearch", "products.changed", &["meilisearch".into()]));
        assert!(!r.has_job("meilisearch", "products.changed", &[]));
    }

    #[test]
    fn job_ids_like_bullmq() {
        assert!(check_job_id("a:b:c").is_ok());
        assert!(check_job_id("a:b:c:d").is_err());
        assert!(check_job_id("123").is_err());
        assert!(check_job_id("-0").is_ok());
        assert!(check_job_id("0123").is_ok());
        assert!(check_job_id("0:x:y").is_err());
        assert_eq!(js_str(None), "undefined");
        assert_eq!(js_json(&serde_json::from_str::<Json>("{\"a\":1.0}").unwrap()).to_string(), "{\"a\":1}");
    }
}
