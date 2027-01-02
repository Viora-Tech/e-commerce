//! Simple writes: `orders.addNote`, `orders.setTags` (services/order.service.ts), each with the
//! activity row `recordChange` writes (procedures/activity.ts) in a savepoint, as TS does.
use super::input::str_item;
use super::scrub::{scrub_audit, scrub_label};
use super::{bad_input, cell, db_err, In, R};
use crate::rpc::{encode, V};
use crate::Ctx;
use serde_json::{json, Value};
use tokio_postgres::types::Type;

/// `newIdSql` (packages/db/src/schema.ts): a uuid v7 made in SQL, like `newId()` in TS.
pub(crate) const NEW_ID_SQL: &str = "encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6), 52, 1), 53, 1), 'hex')::uuid";

fn camel(snake: &str) -> String {
    let mut out = String::new();
    let mut up = false;
    for c in snake.chars() {
        if c == '_' {
            up = true;
        } else if up {
            out.extend(c.to_uppercase());
            up = false;
        } else {
            out.push(c);
        }
    }
    out
}

/// `returning()` of a whole table row, the way Drizzle hands it back: every column under its
/// camelCase name, numeric as text. Builds the list from the table's columns.
pub(super) async fn returning_list(ctx: &Ctx<'_>, table: &str) -> R<String> {
    let st = ctx.tx.prepare(&format!(r#"select * from "{table}" limit 0"#)).await.map_err(db_err)?;
    Ok(st
        .columns()
        .iter()
        .map(|c| {
            let n = c.name();
            if *c.type_() == Type::NUMERIC {
                format!(r#""{n}"::text as "{}""#, camel(n))
            } else {
                format!(r#""{n}" as "{}""#, camel(n))
            }
        })
        .collect::<Vec<_>>()
        .join(", "))
}

pub(super) fn row_v(row: &tokio_postgres::Row) -> V {
    V::O(row.columns().iter().enumerate().map(|(i, c)| (c.name().to_string(), cell(row, i))).collect())
}

/// `orders.addNote`: a staff note on the order's timeline, by the member's email.
pub async fn add_order_note(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let order_id: uuid::Uuid = i.uuid("orderId")?.parse().map_err(|_| bad_input("orderId"))?;
    let body = i.opt_str("body", 1, 2000)?.ok_or_else(|| bad_input("body"))?;
    let own = ctx
        .tx
        .query_opt(r#"select "id" from "order" where "order"."id" = $1"#, &[&order_id])
        .await
        .map_err(db_err)?;
    let out = if own.is_none() {
        V::Null
    } else {
        let cols = returning_list(ctx, "order_note").await?;
        let q = format!(
            r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4) returning {cols}"#
        );
        let row = ctx
            .tx
            .query_one(&q, &[&ctx.scope.member.store_id, &order_id, &body, &ctx.session.email])
            .await
            .map_err(db_err)?;
        row_v(&row)
    };
    record_change(ctx, "orders.addNote", &i, &out).await;
    Ok(out)
}

/// `orders.setTags`: the order's tags replaced; the whole order row back, or null.
pub async fn set_order_tags(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id: uuid::Uuid = i.uuid("id")?.parse().map_err(|_| bad_input("id"))?;
    let tags = i.opt_arr("tags", 0, 20, str_item(1, 40))?.ok_or_else(|| bad_input("tags"))?;
    let cols = returning_list(ctx, "order").await?;
    let q = format!(r#"update "order" set "tags" = $1 where "order"."id" = $2 returning {cols}"#);
    let row = ctx.tx.query_opt(&q, &[&tags, &id]).await.map_err(db_err)?;
    let out = row.map(|r| row_v(&r)).unwrap_or(V::Null);
    record_change(ctx, "orders.setTags", &i, &out).await;
    Ok(out)
}

const LABEL_KEYS: &[&str] = &["name", "title", "code", "handle", "label", "number", "orderNumber"];

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `labelIn`: the first label-like field of an object.
fn label_in(v: &Value) -> Option<String> {
    let o = v.as_object()?;
    for k in LABEL_KEYS {
        match o.get(*k) {
            Some(Value::String(s)) if !js_trim(s).is_empty() => return Some(js_trim(s).to_string()),
            Some(Value::Number(n)) => return Some(n.to_string()),
            _ => {}
        }
    }
    None
}

/// `idIn`: `id`, else the first `…Id` string field.
fn id_in(v: &Value) -> Option<String> {
    let o = v.as_object()?;
    if let Some(Value::String(s)) = o.get("id") {
        return Some(s.clone());
    }
    o.iter().find_map(|(k, x)| match x {
        Value::String(s) if k.ends_with("Id") => Some(s.clone()),
        _ => None,
    })
}

/// `humanName`: `orders.setTags` → "Orders: set tags".
fn human_name(path: &str) -> String {
    let words = |camel: &str| {
        let mut out = String::new();
        let cs: Vec<char> = camel.chars().collect();
        for (i, c) in cs.iter().enumerate() {
            if c.is_ascii_uppercase() && i > 0 {
                let prev = cs[i - 1];
                let next_lower = cs.get(i + 1).map(|n| n.is_ascii_lowercase()).unwrap_or(false);
                if prev.is_ascii_lowercase() || prev.is_ascii_digit() || (prev.is_ascii_uppercase() && next_lower) {
                    out.push(' ');
                }
            }
            out.push(*c);
        }
        out.to_lowercase()
    };
    let parts: Vec<&str> = path.split('.').collect();
    let action = words(parts.last().copied().unwrap_or(""));
    let where_ = words(&parts[..parts.len().saturating_sub(1)].join(" "));
    let s = if where_.is_empty() { action } else { format!("{where_}: {action}") };
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => s,
    }
}

fn clip(s: Option<&str>, n: usize) -> Option<String> {
    // TS `clip`: blank text is stored as null.
    s.filter(|x| !x.is_empty()).map(|x| String::from_utf16_lossy(&x.encode_utf16().take(n).collect::<Vec<u16>>()))
}

fn header(ctx: &Ctx<'_>, k: &str) -> Option<String> {
    ctx.headers.get(k).and_then(|v| v.to_str().ok()).map(String::from)
}

/// `recordChange` for a call with no handler note: the scrubbed input as the change. Written in
/// a savepoint; a failure never fails the change (TS reports it to Sentry; here it is logged).
pub(super) async fn record_change(ctx: &Ctx<'_>, path: &str, input: &In, output: &V) {
    record_change_noted(ctx, path, input, output, None).await
}

/// What a handler adds with `context.activity.note(...)`: the record's fields before and after
/// (JSON as TS would `JSON.stringify` them), its name for the summary and its id.
pub(super) struct Note {
    pub before: Value,
    pub after: Value,
    pub label: Option<String>,
    pub resource_id: Option<String>,
}

/// `diff(before, after)`: the keys whose values differ, each side scrubbed.
fn note_diff(before: &Value, after: &Value) -> Value {
    let empty = serde_json::Map::new();
    let b = before.as_object().unwrap_or(&empty);
    let a = after.as_object().unwrap_or(&empty);
    let mut keys: Vec<&String> = b.keys().collect();
    for k in a.keys() {
        if !keys.contains(&k) {
            keys.push(k);
        }
    }
    let (mut bo, mut ao) = (serde_json::Map::new(), serde_json::Map::new());
    for k in keys {
        let (x, y) = (b.get(k), a.get(k));
        if x == y {
            continue;
        }
        bo.insert(k.clone(), x.cloned().unwrap_or(Value::Null));
        ao.insert(k.clone(), y.cloned().unwrap_or(Value::Null));
    }
    json!({ "before": scrub_audit(&Value::Object(bo)), "after": scrub_audit(&Value::Object(ao)) })
}

/// `recordChange` with the handler's note.
/// Reads TS now lists in READ_PATHS (#1927, #1930, #1932, #1937, #1940, #1941, #1946): they
/// write no activity row. Their handlers still call `record_change`; it does nothing for these.
/// TS `NOT_A_CHANGE` (procedures/activity.ts), in its order: calls named like a change that TS's
/// activity log leaves out (previews, AI drafts, read receipts, hand-offs). Kept equal to TS's set
/// by the `not_a_change_matches_ts` test.
const NOT_A_CHANGE: &[&str] = &[
    "store.verifyShipping",
    "store.verifyStorage",
    "themes.thumbnail",
    "themes.proposeSection",
    "products.generateHandle",
    "billing.usageBillCsv",
    "blog.authors",
    "orders.refundOptions",
    "orders.editPreview",
    "orders.whatsappChat",
    "customers.whatsappChat",
    "inbox.markSeen",
    "inbox.aiAvailable",
    "inbox.suggestReplies",
    "inbox.summarise",
    "inbox.typing",
    "inbox.streamAccess",
    "marketing.campaignPerformance",
    "marketing.recommendations",
    "shortLinks.trend",
    "affiliates.trend",
    "affiliates.ledgerCsv",
    "affiliates.payouts.candidates",
    "affiliates.payouts.tdsReport",
    "codRto.orders",
    "codRto.returnReasons",
    "deliveryOptions.option",
    "deliveryOptions.tryPin",
    "platformApps.whatsapp",
    "analytics.refineQuery",
    "ai.writeProduct",
    "ai.suggestKeywords",
    "ai.assistant",
    "approvals.waiting",
    "approvals.mine",
    "media.presign",
    "media.usedIn",
    "gstInvoices.bulkPrint",
    "reviews.writeReply",
    "searchConsole.connectStart",
    "payments.razorpayOAuthStart",
    "bugReports.unreadCount",
    "bugReports.markSeen",
];

/// TS `isRecordedChange`: a procedure named `test` or `testX` is never logged.
fn test_name(path: &str) -> bool {
    let name = path.rsplit('.').next().unwrap_or("");
    name.strip_prefix("test").is_some_and(|rest| rest.is_empty() || rest.starts_with(|c: char| c.is_ascii_uppercase()))
}

const NOW_READS: &[&str] = &[
    "orders.whatsappChat",
    "customers.whatsappChat",
    "customerPrivacy.emailSuppression",
    "preorders.campaigns.variants",
    "store.serverConfig",
    "deliveryOptions.collectionTwins",
    "shipping.profiles.productEntries",
    "shipping.profiles.collectionProducts",
    "honoPreview.token",
    "cartUpsell.state",
    "cartUpsell.stickyCart",
    "cartUpsell.themeLook",
    "cartUpsell.drawerColours",
    "cartUpsell.carts",
    "cartUpsell.discounts",
    "cartUpsell.discount",
    "cartUpsell.analyticsTopProducts",
    "cartUpsell.analyticsCsv",
    "reviews.qrLinks",
    "reviews.widgets",
    "reviews.pastOrdersPreview",
    "quantityBreaks.testResults",
    "catalogs.productPrices",
    "products.bulkEditSheet",
    "navigation.themePlacements",
    "affiliates.payouts.tdsReport",
    "notifications.branding",
    "notifications.emailSuppressions",
    "purchaseOrders.soldLines",
    "inboundShipments.outstanding",
    "redirects.brokenLinks",
    "seo.agentReadiness",
    "marketing.emailTemplates.starters",
    "documents.templates",
    "media.videoLink",
    "media.folders",
    "media.posterFor",
];

/// TS `isRecordedChange`: true when a successful call to `path` writes a `store_activity` row.
/// `V1_READS` (generated from TS's catalogue by tools/v1_list.ts) is every path TS reads and
/// never records, so a read TS reclassified since a handler was written is skipped too.
pub(crate) fn recorded(path: &str) -> bool {
    !(path.is_empty() || NOW_READS.contains(&path) || NOT_A_CHANGE.contains(&path) || test_name(path) || crate::next_routes::v1_list::V1_READS.binary_search(&path).is_ok())
}

pub(super) async fn record_change_noted(ctx: &Ctx<'_>, path: &str, input: &In, output: &V, note: Option<Note>) {
    if !recorded(path) {
        return;
    }
    let raw = input.raw();
    let out_json = encode(output, &mut Vec::new(), &mut Vec::new());
    let label = note
        .as_ref()
        .and_then(|n| n.label.clone())
        .or_else(|| label_in(raw))
        .or_else(|| raw.get("data").and_then(label_in))
        .or_else(|| label_in(&out_json));
    let shown = label.map(|l| clip(Some(&scrub_label(&l)), 120).unwrap_or_default());
    // TS `entryFor`: a call made with an access token ends with ` · via <token name>`.
    let via = ctx.scope.via.as_ref().map(|(name, _)| format!(" · via {name}")).unwrap_or_default();
    let summary = format!("{}{}{via}", human_name(path), shown.map(|l| format!(" · {l}")).unwrap_or_default());
    let resource_id = note.as_ref().and_then(|n| n.resource_id.clone()).or_else(|| id_in(raw)).or_else(|| id_in(&out_json));
    let changes = match &note {
        // TS `note.before || note.after`: a note with neither keeps the input.
        Some(n) if !(n.before.is_null() && n.after.is_null()) => note_diff(&n.before, &n.after),
        _ if raw.is_null() => Value::Null,
        _ => json!({ "input": scrub_audit(raw) }),
    };
    let ip = header(ctx, "cf-connecting-ip")
        .or_else(|| header(ctx, "x-forwarded-for").and_then(|f| f.split(',').next().map(|s| s.trim().to_string())))
        .or_else(|| header(ctx, "x-real-ip"));
    let ua = header(ctx, "user-agent");
    let ns = path.split('.').next().unwrap_or("other");
    let resource_type = path.rsplit_once('.').map(|(a, _)| a.to_string());
    let name = (!ctx.session.name.is_empty()).then(|| ctx.session.name.as_str());
    let email = (!ctx.session.email.is_empty()).then(|| ctx.session.email.as_str());
    let changes_param: Option<Value> = if changes.is_null() { None } else { Some(changes) };
    // TS `sourceOf`: an approved or undone Ask AI proposal is the assistant's change.
    // A token's own source first (`api`, or `mcp` for an OAuth token).
    let source = match &ctx.scope.via {
        Some((_, src)) => *src,
        None if path == "ai.approveAction" || path == "ai.undoAction" => "assistant",
        None => "admin",
    };
    let q = format!(
        r#"insert into "store_activity" ("id", "store_id", "actor_user_id", "actor_name", "actor_email", "source", "action", "area", "resource_type", "resource_id", "summary", "changes", "ip", "user_agent", "created_at")
           values ({NEW_ID_SQL}, $1, $2, $3, $4, '{source}', $5, $6, $7, $8, $9, $10, $11, $12, date_trunc('milliseconds', clock_timestamp()))"#
    );
    let _ = ctx.tx.batch_execute("savepoint api_rs_activity").await;
    let res = ctx
        .tx
        .execute(
            &q,
            &[
                &ctx.scope.member.store_id,
                &ctx.session.user_id,
                &clip(name, 200),
                &clip(email, 320),
                &path,
                &area_of(path, ns),
                &clip(resource_type.as_deref(), 120),
                &clip(resource_id.as_deref(), 120),
                &clip(Some(&summary), 300).unwrap_or_default(),
                &changes_param,
                &clip(ip.as_deref(), 64),
                &clip(ua.as_deref(), 400),
            ],
        )
        .await;
    match res {
        Ok(_) => {
            let _ = ctx.tx.batch_execute("release savepoint api_rs_activity").await;
        }
        Err(e) => {
            eprintln!("api-rs activity row failed: {e}");
            let _ = ctx.tx.batch_execute("rollback to savepoint api_rs_activity").await;
        }
    }
}

/// `areaOf(path) ?? namespace` (mcp/action-areas.ts `PATH_AREA`, then `NAMESPACE_AREA`).
fn area_of(path: &str, ns: &str) -> String {
    const PATH_AREA: &[&str] = &["ai.writeProduct", "ai.suggestKeywords", "ai.bulkWrite", "ai.bulkJob", "ai.bulkJobs", "ai.cancelBulk", "ai.applyBulk"];
    if PATH_AREA.contains(&path) {
        return "products".into();
    }
    match ns {
        "products" | "collections" | "preorders" | "reviews" | "gstInvoicesProducts" => "products".into(),
        "orders" | "returns" | "aftercare" | "codRto" | "shipments" | "gstInvoices" => "orders".into(),
        "customers" | "companies" | "companyContracts" | "customerPrivacy" | "storeCredit" | "loyalty" | "inbox" | "forms" => "customers".into(),
        "inventory" | "purchaseOrders" | "transfers" | "suppliers" | "inboundShipments" | "purchaseCharges" | "purchaseDocuments" | "serials" => "inventory".into(),
        "discounts" | "giftCards" => "discounts".into(),
        "metaobjects" | "media" => "content".into(),
        "analytics" | "dashboard" | "activity" | "seo" => "analytics".into(),
        "activityLog" | "automations" | "store" | "storeData" | "appearance" | "apiAccess" | "billing" | "shipping" | "deliveryOptions" | "payments" | "checkoutSettings" | "customerAccounts" | "notifications" | "documents" | "apps" | "taxes" | "businessGst" | "profitCosts" | "monthlyExpenses" | "shopifyImport" | "emi" | "umami" | "chatwoot" | "growthbook" | "platformApps" | "searchConsole" | "meilisearch" | "ai" | "staff" | "domains" | "markets" | "catalogs" | "rollouts" => "settings".into(),
        "marketing" | "affiliates" | "pixels" | "backInStock" | "shortLinks" | "social" | "cartUpsell" | "quantityBreaks" | "salesChannels" => "marketing".into(),
        "themes" | "pages" | "blog" | "navigation" | "redirects" | "policies" | "search" => "online_store".into(),
        other => other.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn human_names() {
        assert_eq!(human_name("orders.setTags"), "Orders: set tags");
        assert_eq!(human_name("purchaseOrders.markOrdered"), "Purchase orders: mark ordered");
        assert_eq!(camel("presentment_total_minor"), "presentmentTotalMinor");
    }

    /// TS's `NOT_A_CHANGE` set, read from its source: the same paths, in the same order.
    #[test]
    fn not_a_change_matches_ts() {
        let ts = include_str!("../../../../packages/api/src/procedures/activity.ts");
        let start = ts.find("const NOT_A_CHANGE = new Set([").expect("NOT_A_CHANGE in activity.ts");
        let block = &ts[start..];
        let block = &block[..block.find("])").expect("end of NOT_A_CHANGE")];
        let paths: Vec<&str> = block.split('\'').skip(1).step_by(2).collect();
        assert_eq!(paths, NOT_A_CHANGE);
    }

    /// The five `/api/v1` writes api-rs had as reads: TS records each (no read name, not in
    /// `NOT_A_CHANGE`). The other fifteen MCP writes it had as reads: TS records none of them.
    #[test]
    fn reads_as_writes_recorded_like_ts() {
        for p in ["marketing.automations.mode", "markets.suggestions", "social.captionPreview", "themes.import.editor", "themes.webPerformance"] {
            assert!(recorded(p), "{p}: TS records it");
        }
        for p in [
            "products.generateHandle",
            "blog.authors",
            "salesChannels.testQuery",
            "orders.editPreview",
            "inbox.aiAvailable",
            "marketing.campaignPerformance",
            "marketing.recommendations",
            "shortLinks.trend",
            "gstInvoices.bulkPrint",
            "affiliates.trend",
            "affiliates.ledgerCsv",
            "affiliates.payouts.candidates",
            "codRto.orders",
            "codRto.returnReasons",
            "media.usedIn",
        ] {
            assert!(!recorded(p), "{p}: TS records nothing");
        }
        // NOT_A_CHANGE entries api-rs handlers used to record (TS never did).
        for p in ["ai.writeProduct", "ai.suggestKeywords", "themes.proposeSection"] {
            assert!(!recorded(p), "{p}");
        }
        assert!(!recorded(""));
    }

    #[test]
    fn labels_and_ids() {
        assert_eq!(label_in(&json!({"number": 1042})).as_deref(), Some("1042"));
        assert_eq!(id_in(&json!({"orderId": "a", "x": 1})).as_deref(), Some("a"));
    }
}
