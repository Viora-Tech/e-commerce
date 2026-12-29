//! Cart drawer › Suggestions picked by AI: what a run costs (`cartSuggestionsEstimate`,
//! core cart-upsell/suggestion-estimate.ts) and starting one (`startSuggestionRun`,
//! api services/cart-suggestions.service.ts). The shop facts and the token counts are worker-rs's
//! copy (apps/worker-rs/src/jobs/cart_suggestions/estimate.rs, parity-checked against TS), moved
//! onto the request's transaction; the run's product lists are `suggestionTargets` and
//! `leftOver` (suggestion-runs.ts).
use super::text::{self, Candidate, CART_ANSWER_TOKENS};
use crate::procs::bull_writer::{after_commit, OwnedJob, P};
use crate::procs::writes::NEW_ID_SQL;
use crate::procs::{exec_c, query_c, query_opt_c, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Utc};
use commerce_rules::collate::locale_cmp;
use commerce_rules::preorder::{self as rules, Availability, BuyKind, Campaign, ProductPre};
use serde_json::{json, Value as Json};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// `suggestible`: on sale, not a gift card, not the checkout test's fixture.
const SUGGESTIBLE: &str = "p.status = 'active' and p.is_gift_card = false and p.is_system_test = false";
/// Approved or changed by hand (`kept`): left alone unless the merchant says otherwise.
const KEPT: &str = "(cs.live is not null or cs.edited = true)";

const MAX_SUGGESTION_CANDIDATES: usize = 300;
const CATCH_ALL_SHARE: f64 = 0.5;
const CATCH_ALL_FROM: usize = 20;
const PAIR_DAYS: i64 = 365;
const SAMPLE: i64 = 120;
const MEASURED_FROM: usize = 5;
const TRY_PRODUCTS: i64 = 5;
const NEW_PER_RUN: i64 = 50;
const AI_BULK_QUEUE: &str = "{ai}-bulk-write";
const CART_UPSELL_APP_ID: &str = "cart-upsell";

/// `new Date()`: milliseconds, like JS.
pub(super) fn js_now() -> DateTime<Utc> {
    let n = Utc::now();
    DateTime::from_timestamp_millis(n.timestamp_millis()).unwrap_or(n)
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn precondition(msg: impl Into<String>, data: Option<Json>) -> Out {
    let e = RpcError::new("PRECONDITION_FAILED", 412, msg);
    Out::Err(match data {
        Some(d) => e.with_data(d),
        None => e,
    })
}

// ---- the shop (suggestion-facts.ts `suggestionShop`) ------------------------------------------

struct Shop {
    products: HashMap<Uuid, Candidate>,
    candidates: Vec<Candidate>,
}

/// `productKinds`: the type, then its collections biggest first (skipping catch-alls), three at most.
async fn product_kinds(ctx: &Ctx<'_>, rows: &[(Uuid, Option<String>)]) -> R<HashMap<Uuid, Vec<String>>> {
    let ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    let held: Vec<(Uuid, String)> = if ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, "select cp.product_id, c.title from collection_product cp inner join collection c on c.id = cp.collection_id where cp.product_id = any($1)", &[&ids])
            .await?
            .iter()
            .map(|r| (r.get(0), r.get(1)))
            .collect()
    };
    let mut size: HashMap<&str, usize> = HashMap::new();
    for (_, t) in &held {
        *size.entry(t.as_str()).or_default() += 1;
    }
    let cap = if rows.len() >= CATCH_ALL_FROM { rows.len() as f64 * CATCH_ALL_SHARE } else { f64::INFINITY };
    let mut by_product: HashMap<Uuid, Vec<&str>> = HashMap::new();
    for (p, t) in &held {
        if size[t.as_str()] as f64 > cap {
            continue;
        }
        by_product.entry(*p).or_default().push(t.as_str());
    }
    let mut out = HashMap::new();
    for (id, kind) in rows {
        let mut cols = by_product.remove(id).unwrap_or_default();
        // A stable sort, like Array.prototype.sort.
        cols.sort_by(|a, b| size[b].cmp(&size[a]).then_with(|| locale_cmp(a, b)));
        let mut seen = HashSet::new();
        let first = kind.as_deref().map(text::js_trim).unwrap_or("").to_string();
        let kinds: Vec<String> = std::iter::once(first)
            .chain(cols.into_iter().map(String::from))
            .filter(|k| seen.insert(k.clone()))
            .filter(|k| !k.is_empty())
            .take(3)
            .collect();
        out.insert(*id, kinds);
    }
    Ok(out)
}

/// `spread`: one of each kind in turn, up to `max`.
fn spread(all: Vec<Candidate>, max: usize) -> Vec<Candidate> {
    if all.len() <= max {
        return all;
    }
    let mut order: Vec<String> = Vec::new();
    let mut groups: HashMap<String, Vec<Candidate>> = HashMap::new();
    for c in all {
        let key = c.kinds.first().cloned().unwrap_or_default();
        if !groups.contains_key(&key) {
            order.push(key.clone());
        }
        groups.entry(key).or_default().push(c);
    }
    let queues: Vec<Vec<Candidate>> = order.into_iter().filter_map(|k| groups.remove(&k)).collect();
    let mut out = Vec::new();
    let mut i = 0;
    while out.len() < max {
        for q in &queues {
            if let Some(c) = q.get(i) {
                if out.len() < max {
                    out.push(c.clone());
                }
            }
        }
        i += 1;
    }
    out
}

/// `buyableProducts`: how each product on sale sells now by the cart's rule, primary market.
async fn buyable_products(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<HashMap<Uuid, BuyKind>> {
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: only fixed SQL fragments (consts) go into the text, never values; the store's variants on sale
            "select v.id, v.price_paise, v.track_inventory, v.preorder_override, p.is_gift_card, p.launch_at, p.preorder_campaign_id, \
               p.preorder_enabled, p.preorder_limit, p.preorder_own, v.product_id, ss.on_hand, ss.reserved \
             from variant v inner join product p on p.id = v.product_id \
             left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
                        from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
             where {SUGGESTIBLE} and v.hidden_on_store = false and v.archived_at is null"
        ),
        &[],
    )
    .await?;
    struct Row {
        variant: Uuid,
        product: Uuid,
        price: Option<i64>,
        launch_at: Option<DateTime<Utc>>,
        campaign: Option<Uuid>,
        a: Availability,
    }
    let rows: Vec<Row> = rows
        .iter()
        .map(|r| {
            let on_hand = r.get::<_, Option<i32>>(11).map(i64::from);
            let reserved = r.get::<_, Option<i32>>(12).map(i64::from);
            Row {
                variant: r.get(0),
                product: r.get(10),
                price: r.get::<_, Option<i32>>(1).map(i64::from),
                launch_at: r.get(5),
                campaign: r.get(6),
                a: Availability {
                    track: r.get(2),
                    gift_card: r.get(4),
                    on_hand,
                    reserved,
                    // `homeOnHand` undefined reads the sellable stock; limited rows get theirs below.
                    home_on_hand: on_hand,
                    home_reserved: reserved,
                    over: r.get(3),
                    pre: ProductPre {
                        enabled: r.get(7),
                        limit: r.get::<_, Option<i32>>(8).map(i64::from),
                        own: r.get::<_, Option<Vec<String>>>(9).unwrap_or_default(),
                    },
                },
            }
        })
        .collect();
    // `buyStates(tx, rows, null)`.
    let wanted = rules::wanted_ids(&rows.iter().map(|r| r.campaign).collect::<Vec<_>>());
    let mut all: HashMap<Uuid, Campaign> = HashMap::new();
    if !wanted.is_empty() {
        for r in query_c(ctx, rules::CAMPAIGNS_BY_IDS, &[&wanted]).await? {
            let c = Campaign::from_row(&r);
            all.insert(c.id, c);
        }
    }
    let primary: Option<Uuid> = if all.values().any(|c| !c.market_ids.is_empty()) {
        query_opt_c(ctx, "select id from market where is_primary = true", &[]).await?.map(|r| r.get(0))
    } else {
        None
    };
    let campaigns: HashMap<Uuid, Campaign> = all.into_iter().filter(|(_, c)| rules::campaign_applies(c, None, primary)).collect();
    let campaign_of = |r: &Row| r.campaign.and_then(|id| campaigns.get(&id));
    let limited: Vec<Uuid> = rows
        .iter()
        .filter(|r| {
            let (enabled, limit) = rules::settings(&r.a.pre, r.a.over.as_ref(), campaign_of(r));
            r.a.track && enabled && limit.is_some()
        })
        .map(|r| r.variant)
        .collect();
    let mut home: HashMap<Uuid, (Option<i64>, Option<i64>)> = HashMap::new();
    if !limited.is_empty() {
        for r in query_c(
            ctx,
            "select il.variant_id, il.on_hand, il.reserved from inventory_level il where il.variant_id = any($1) and il.id = ( \
               select i2.id from inventory_level i2 join location l on l.id = i2.location_id \
               where i2.variant_id = il.variant_id and i2.fulfils_online order by l.is_default desc, l.priority, l.id limit 1)",
            &[&limited],
        )
        .await?
        {
            home.insert(r.get(0), (r.get::<_, Option<i32>>(1).map(i64::from), r.get::<_, Option<i32>>(2).map(i64::from)));
        }
    }
    let limited: HashSet<Uuid> = limited.into_iter().collect();
    let mut located: HashMap<Uuid, i64> = HashMap::new();
    for c in campaigns.values() {
        if c.location_ids.is_empty() {
            continue;
        }
        let ids: Vec<Uuid> = rows.iter().filter(|r| r.campaign == Some(c.id)).map(|r| r.variant).collect();
        let mut at: HashMap<Uuid, i64> = HashMap::new();
        if !ids.is_empty() {
            for r in query_c(
                ctx,
                // rust-api-ok: one query per pre-order campaign with its own locations; a shop has a few campaigns
                "select variant_id, coalesce(sum(on_hand - reserved), 0)::int from inventory_level \
                 where variant_id = any($1) and location_id = any($2) and fulfils_online = true group by variant_id",
                &[&ids, &c.location_ids],
            )
            .await?
            {
                at.insert(r.get(0), (r.get::<_, i32>(1) as i64).max(0));
            }
        }
        for id in ids {
            located.insert(id, at.get(&id).copied().unwrap_or(0));
        }
    }
    let mut out: HashMap<Uuid, BuyKind> = HashMap::new();
    for r in &rows {
        let mut a = r.a.clone();
        if limited.contains(&r.variant) {
            let (h_on, h_res) = home.get(&r.variant).copied().unwrap_or((None, None));
            a.home_on_hand = h_on;
            a.home_reserved = h_res;
        }
        if let Some((kind, _)) = rules::buy_state(&a, r.price, r.launch_at, now, campaign_of(r), located.get(&r.variant).copied()) {
            if out.get(&r.product) != Some(&BuyKind::Stock) {
                out.insert(r.product, kind);
            }
        }
    }
    Ok(out)
}

/// `suggestionShop(tx, now)`.
async fn shop(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<Shop> {
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: only fixed SQL fragments (consts) go into the text, never values; the store's products on sale
            "select p.id, p.title, p.product_type, min(v.price_paise) from product p inner join variant v on v.product_id = p.id \
             where {SUGGESTIBLE} and v.hidden_on_store = false group by p.id order by p.created_at desc, p.id desc"
        ),
        &[],
    )
    .await?;
    // rust-api-ok: per-store table under row-level security; the store's never-list is small
    let never: HashSet<Uuid> = query_c(ctx, "select product_id from cart_suggestion_never", &[]).await?.iter().map(|r| r.get(0)).collect();
    let since = now - chrono::Duration::milliseconds(PAIR_DAYS * 86_400_000);
    let sold: HashMap<Uuid, i64> = query_c(
        ctx,
        "select v.product_id, count(distinct o.id) from order_line l inner join variant v on v.id = l.variant_id \
         inner join \"order\" o on o.id = l.order_id \
         where o.status not in ('draft', 'cancelled') and o.is_test = false and o.placed_at >= $1 group by v.product_id",
        &[&since],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect();
    let buyable = buyable_products(ctx, now).await?;
    let basic: Vec<(Uuid, Option<String>)> = rows.iter().map(|r| (r.get(0), r.get(2))).collect();
    let kinds = product_kinds(ctx, &basic).await?;
    let all: Vec<(Uuid, Candidate)> = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            (
                id,
                Candidate {
                    id: id.to_string(),
                    title: r.get(1),
                    kinds: kinds.get(&id).cloned().unwrap_or_default(),
                    price_paise: r.get::<_, Option<i32>>(3).map(i64::from),
                    sold: sold.get(&id).copied().unwrap_or(0),
                    buyable: buyable.contains_key(&id),
                    preorder: buyable.get(&id) == Some(&BuyKind::Preorder),
                },
            )
        })
        .collect();
    let products = all.iter().map(|(id, c)| (*id, c.clone())).collect();
    let candidates = spread(all.into_iter().filter(|(id, c)| c.price_paise.is_some() && c.buyable && !never.contains(id)).map(|(_, c)| c).collect(), MAX_SUGGESTION_CANDIDATES);
    Ok(Shop { products, candidates })
}

/// `averagePageTokens`: over an even sample of the products on sale.
async fn average_page_tokens(ctx: &Ctx<'_>, shop: &Shop) -> R<f64> {
    // rust-api-ok: only fixed SQL fragments (consts) go into the text, never values; 120 rows at most
    let rows = query_c(ctx, &format!("select p.id, p.title, p.description from product p where {SUGGESTIBLE} order by md5(p.id::text) limit $1"), &[&SAMPLE]).await?;
    if rows.is_empty() {
        return Ok(0.0);
    }
    let mut total = 0.0;
    for r in &rows {
        let id: Uuid = r.get(0);
        let title: String = r.get(1);
        let description: Option<Json> = r.get(2);
        // `descriptionText` throws where TS would: the call fails there too.
        let desc = text::description_text(description.as_ref()).map_err(|e| back(format!("descriptionText: {e}")))?;
        let kinds = shop.products.get(&id).map(|c| c.kinds.clone()).unwrap_or_default();
        total += text::page_tokens(&title, &kinds, &desc);
    }
    Ok(total / rows.len() as f64)
}

// ---- which products a run takes (suggestion-runs.ts) -----------------------------------------

/// `SuggestionScope`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Scope {
    All,
    Try,
    One,
    Retry,
    New,
}

impl Scope {
    pub(super) fn parse(s: &str) -> Option<Scope> {
        Some(match s {
            "all" => Scope::All,
            "try" => Scope::Try,
            "one" => Scope::One,
            "retry" => Scope::Retry,
            _ => return None,
        })
    }
    fn name(self) -> &'static str {
        match self {
            Scope::All => "all",
            Scope::Try => "try",
            Scope::One => "one",
            Scope::Retry => "retry",
            Scope::New => "new",
        }
    }
}

fn ids(rows: Vec<tokio_postgres::Row>) -> Vec<Uuid> {
    rows.iter().map(|r| r.get(0)).collect()
}

/// `leftOver`: products whose latest pick failed, or that a run was stopped before.
async fn left_over(ctx: &Ctx<'_>) -> R<Vec<Uuid>> {
    Ok(ids(
        query_c(
            ctx,
            &format!(
                // rust-api-ok: only fixed SQL fragments (consts) go into the text, never values
                "select p.id from (select distinct on (i.product_id) i.product_id, i.status, i.position from ai_job_item i \
                   inner join ai_job j on j.id = i.job_id where j.kind = 'cartSuggestions' order by i.product_id, j.created_at desc) latest \
                 inner join product p on p.id = latest.product_id left join cart_suggestion cs on cs.product_id = p.id \
                 where latest.status in ('failed', 'skipped') and {SUGGESTIBLE} and (cs.id is null or not {KEPT}) order by latest.position asc"
            ),
            &[],
        )
        .await?,
    ))
}

/// `suggestionTargets(ctx, { scope, includeApproved, productId })`: in the order a run takes them.
pub(super) async fn targets(ctx: &Ctx<'_>, scope: Scope, include_approved: bool, product: Option<Uuid>) -> R<Vec<Uuid>> {
    match scope {
        Scope::One => {
            let Some(pid) = product else { return Ok(vec![]) };
            // rust-api-ok: only fixed SQL fragments (consts) go into the text, never values
            Ok(ids(query_c(ctx, &format!("select p.id from product p where p.id = $1 and {SUGGESTIBLE}"), &[&pid]).await?))
        }
        Scope::Retry => left_over(ctx).await,
        Scope::New => {
            let settled = js_now() - chrono::Duration::minutes(15);
            Ok(ids(
                query_c(
                    ctx,
                    &format!(
                        // rust-api-ok: only fixed SQL fragments (consts) go into the text, never values
                        "select p.id from product p left join cart_suggestion cs on cs.product_id = p.id \
                         where {SUGGESTIBLE} and cs.id is null and p.created_at < $1 \
                           and not exists (select 1 from ai_job_item i join ai_job j on j.id = i.job_id \
                                           where i.product_id = p.id and j.kind = 'cartSuggestions') \
                         order by p.created_at asc limit {NEW_PER_RUN}"
                    ),
                    &[&settled],
                )
                .await?,
            ))
        }
        Scope::All | Scope::Try => {
            let open = if include_approved { String::new() } else { format!(" and (cs.id is null or not {KEPT})") };
            let tail = if scope == Scope::Try {
                // Not picked for yet first, then a fixed shuffle: five of one brand would prove little.
                format!("order by cs.id is not null, md5(p.id::text) limit {TRY_PRODUCTS}")
            } else {
                "order by p.created_at desc, p.id desc".to_string()
            };
            Ok(ids(
                query_c(
                    ctx,
                    // rust-api-ok: only fixed SQL fragments (consts) go into the text, never values; one store's products on sale
                    &format!("select p.id from product p left join cart_suggestion cs on cs.product_id = p.id where {SUGGESTIBLE}{open} {tail}"),
                    &[],
                )
                .await?,
            ))
        }
    }
}

/// `keptSuggestionCount`.
async fn kept_count(ctx: &Ctx<'_>) -> R<i64> {
    // rust-api-ok: only fixed SQL fragments (consts) go into the text, never values
    let row = query_opt_c(ctx, &format!("select count(*)::int from cart_suggestion cs inner join product p on p.id = cs.product_id where {KEPT} and {SUGGESTIBLE}"), &[]).await?;
    Ok(row.map(|r| r.get::<_, i32>(0) as i64).unwrap_or(0))
}

// ---- the estimate -------------------------------------------------------------------------------

/// JS truthiness of a jsonb number field, and its value.
fn truthy_num(v: Option<&Json>) -> Option<f64> {
    v.and_then(Json::as_f64).filter(|f| *f != 0.0 && !f.is_nan())
}

fn bool_or_missing(o: &serde_json::Map<String, Json>, k: &str) -> bool {
    o.get(k).is_none_or(Json::is_boolean)
}

fn enum_or_missing(o: &serde_json::Map<String, Json>, k: &str, allowed: &[&str]) -> bool {
    o.get(k).is_none_or(|v| v.as_str().is_some_and(|s| allowed.contains(&s)))
}

/// `cartUpsellSettings(..).suggestions.leaveOutInBox` (worker-rs `suggestion_settings`): the whole
/// entry must pass the zod schema, else every setting is its default (on).
pub(super) fn leave_out_in_box(apps: Option<&Json>) -> bool {
    let entry = match apps {
        Some(Json::Object(o)) if o.get("settings").is_none_or(Json::is_object) => o.get("settings").and_then(|s| s.get(CART_UPSELL_APP_ID)),
        _ => None,
    };
    let Some(Json::Object(e)) = entry else { return true };
    let obj = |k: &str| -> Option<Option<&serde_json::Map<String, Json>>> {
        match e.get(k) {
            None => Some(None),
            Some(Json::Object(o)) => Some(Some(o)),
            Some(_) => None,
        }
    };
    let (Some(combines), Some(sticky), Some(suggestions)) = (obj("combinesWith"), obj("sticky"), obj("suggestions")) else {
        return true;
    };
    if let Some(c) = combines {
        if !["products", "order", "shipping"].iter().all(|k| bool_or_missing(c, k)) {
            return true;
        }
    }
    if let Some(s) = sticky {
        let ok = bool_or_missing(s, "enabled")
            && bool_or_missing(s, "showCount")
            && enum_or_missing(s, "icon", &["bag", "basket", "cart"])
            && enum_or_missing(s, "position", &["bottomRight", "bottomLeft"])
            && enum_or_missing(s, "devices", &["all", "desktop", "mobile"])
            && enum_or_missing(s, "pages", &["all", "shopping", "notHome"])
            && s.get("css").is_none_or(|c| c.as_str().is_some_and(|c| text::u16len(c) <= 5_000));
        if !ok {
            return true;
        }
    }
    let Some(s) = suggestions else { return true };
    if !["leaveOutInBox", "usePastOrders", "pickNew"].iter().all(|k| bool_or_missing(s, k)) {
        return true;
    }
    s.get("leaveOutInBox").and_then(Json::as_bool).unwrap_or(true)
}

/// `aiAllowanceLeft`: (credits, calls, tokens) left this month, None for an unlimited store.
async fn allowance_left(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<Option<(f64, Option<f64>, Option<f64>)>> {
    let (plan, _, _, extra) = crate::procs::ai_client::ai_settings(ctx).await?;
    let store = ctx.scope.member.store_id;
    let slug: String = query_opt_c(ctx, r#"select "slug" from "store" where "store"."id" = $1"#, &[&store]).await?.map(|r| r.get(0)).unwrap_or_default();
    if crate::procs::ai_client::unlimited(&slug) {
        return Ok(None);
    }
    let month = crate::procs::ai_client::ai_month(now);
    let (mut calls, mut tokens, mut credits) = (0.0f64, 0.0f64, 0.0f64);
    for r in query_c(ctx, r#"select "calls", "input_tokens", "output_tokens", "credit_millis" from "ai_usage" where ("ai_usage"."store_id" = $1 and "ai_usage"."month" = $2)"#, &[&store, &month]).await? {
        calls += r.get::<_, i32>(0) as f64;
        tokens += r.get::<_, i32>(1) as f64 + r.get::<_, i32>(2) as f64;
        credits += r.get::<_, i32>(3) as f64 / 1000.0;
    }
    let (q_credits, q_calls, q_tokens) = crate::procs::ai_client::plan_quota(&plan);
    let left = |cap: Option<f64>, spent: f64| cap.map(|c| (c - spent).max(0.0));
    Ok(Some(((q_credits - credits).max(0.0) + extra.max(0.0), left(q_calls, calls), left(q_tokens, tokens))))
}

/// `RunCost`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct RunCost {
    pub products: usize,
    pub credits: f64,
    pub fits: bool,
}

impl RunCost {
    fn v(&self) -> V {
        V::obj().set("products", self.products as i64).set("credits", V::F(self.credits)).set("fits", self.fits).build()
    }
}

/// `CartSuggestionsEstimate`.
pub(super) struct Estimate {
    pub all: RunCost,
    pub all_again: RunCost,
    pub try_: RunCost,
    pub retry: RunCost,
    pub added: RunCost,
    pub one: RunCost,
    pub kept: i64,
    pub credits_left: Option<f64>,
    pub measured: bool,
}

impl Estimate {
    pub(super) fn v(&self) -> V {
        V::obj()
            .set("all", self.all.v())
            .set("allAgain", self.all_again.v())
            .set("try", self.try_.v())
            .set("retry", self.retry.v())
            .set("added", self.added.v())
            .set("one", self.one.v())
            .set("kept", self.kept)
            .set("creditsLeft", self.credits_left.map(V::F).unwrap_or(V::Null))
            .set("measured", self.measured)
            .build()
    }
}

/// The `cost(products)` closure of `cartSuggestionsEstimate`.
pub(super) fn run_cost(products: usize, millis: f64, tokens: f64, left: Option<(f64, Option<f64>, Option<f64>)>) -> RunCost {
    let n = products as f64;
    let credits = (n * millis) / 1000.0;
    let enough = match left {
        None => true,
        Some((c, calls, toks)) => credits <= c && n <= calls.unwrap_or(f64::INFINITY) && n * tokens <= toks.unwrap_or(f64::INFINITY),
    };
    RunCost { products, credits: credits.ceil(), fits: products == 0 || enough }
}

/// `cartSuggestionsEstimate(ctx)`.
pub(super) async fn estimate(ctx: &Ctx<'_>) -> R<Estimate> {
    let now = js_now();
    let apps: Option<Json> = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let shop = shop(ctx, now).await?;
    // `measuredSuggestionTokens(ctx)`: the latest 100 finished products of this kind.
    let used: Vec<(f64, f64, f64)> = query_c(
        ctx,
        "select i.suggestion from ai_job_item i inner join ai_job j on j.id = i.job_id \
         where j.kind = 'cartSuggestions' and i.status = 'ready' order by i.updated_at desc limit 100",
        &[],
    )
    .await?
    .iter()
    .filter_map(|r| {
        let m: Option<Json> = r.get(0);
        let m = m?;
        Some((truthy_num(m.get("inputTokens"))?, truthy_num(m.get("outputTokens"))?, truthy_num(m.get("expectedInput"))?))
    })
    .collect();
    let input = text::shared_tokens(&shop.candidates, leave_out_in_box(apps.as_ref())) + average_page_tokens(ctx, &shop).await?;
    let measured = used.len() >= MEASURED_FROM;
    let (millis, tokens) = if measured {
        let sum = |f: fn(&(f64, f64, f64)) -> f64| used.iter().fold(0.0, |a, u| a + f(u));
        let off = sum(|u| u.0) / sum(|u| u.2);
        let out = sum(|u| u.1) / used.len() as f64;
        (text::credit_millis(input * off, out), input * off + out)
    } else {
        (text::credit_millis(input, CART_ANSWER_TOKENS), input + CART_ANSWER_TOKENS)
    };
    let left = allowance_left(ctx, now).await?;
    let kept = kept_count(ctx).await?;
    let cost = |n: usize| run_cost(n, millis, tokens, left);
    Ok(Estimate {
        all: cost(targets(ctx, Scope::All, false, None).await?.len()),
        all_again: cost(targets(ctx, Scope::All, true, None).await?.len()),
        try_: cost(targets(ctx, Scope::Try, false, None).await?.len()),
        retry: cost(targets(ctx, Scope::Retry, false, None).await?.len()),
        added: cost(targets(ctx, Scope::New, false, None).await?.len()),
        one: cost(1),
        kept,
        credits_left: left.map(|l| l.0.floor()),
        measured,
    })
}

// ---- starting a run -----------------------------------------------------------------------------

/// `CartSuggestionsRefused` as `refusedAsPrecondition` answers it.
fn refused(reason: &str, message: &str) -> Out {
    precondition(message, Some(json!({ "reason": format!("CART_SUGGESTIONS_{}", reason.to_uppercase()) })))
}

/// The quota refusal of `startSuggestionRun`.
pub(super) fn quota_message(credits: f64, left: Option<f64>) -> String {
    format!(
        "This needs about {} AI credits and you have {} left this month. Buy more in Settings → AI, or try fewer products.",
        // Both are whole: credits rounded up, what is left rounded down.
        credits as i64,
        left.unwrap_or(0.0) as i64
    )
}

/// `startSuggestionRun`: checks, the estimate's cost for the scope, `createSuggestionRun`, and the
/// `run` job on `{ai}-bulk-write` once the call commits.
pub(super) async fn start(ctx: &Ctx<'_>, scope: Scope, include_approved: bool, product: Option<Uuid>) -> R<V> {
    let store = ctx.scope.member.store_id;
    if !crate::procs::kit_batch4::app_entry(ctx, CART_UPSELL_APP_ID).await?.0 {
        return Err(precondition("Install the Cart drawer app first", None));
    }
    if !crate::procs::bull_writer::configured() {
        return Err(back("no Redis for the ai-bulk queue (TS runs the job inline)"));
    }
    // checkAiAvailable
    if crate::procs::ai_client::provider()?.is_none() {
        return Err(precondition("AI features are not switched on for this platform yet.", Some(json!({ "reason": "ai_off" }))));
    }
    let hit = crate::procs::ai_client::burst(ctx).await?;
    // From here a hand-back takes back the burst hit (TS counts it again).
    let undo = |o: Out| async move {
        if matches!(o, Out::Fallback(_)) {
            if let Some(rd) = ctx.redis {
                let _ = rd.pipeline(&[vec!["ZREM".into(), hit.0.clone(), hit.1.clone()]]).await;
            }
        }
        o
    };
    let run = async {
        let (_, features, _, _) = crate::procs::ai_client::ai_settings(ctx).await?;
        if !crate::procs::ai_client::feature_on(&features, "bulkWriter") {
            return Err(precondition("This AI feature is turned off for your store. Turn it on in Settings → AI.", Some(json!({ "reason": "feature_off" }))));
        }
        let est = estimate(ctx).await?;
        let cost = match scope {
            Scope::All if include_approved => est.all_again,
            Scope::All => est.all,
            Scope::Try => est.try_,
            Scope::One => est.one,
            Scope::Retry | Scope::New => est.retry,
        };
        if !cost.fits {
            return Err(precondition(quota_message(cost.credits, est.credits_left), Some(json!({ "reason": "quota" }))));
        }
        // createSuggestionRun
        let list = targets(ctx, scope, include_approved, product).await?;
        if list.is_empty() {
            return Err(refused("nothing", "There is no product left to pick for."));
        }
        // Picking again for one product is the merchant asking for exactly that.
        let options = json!({ "scope": scope.name(), "includeApproved": scope == Scope::One || include_approved });
        let total = list.len() as i32;
        let job = query_opt_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "ai_job" ("id", "store_id", "user_id", "kind", "options", "total") values ({NEW_ID_SQL}, $1, $2, 'cartSuggestions', $3, $4) on conflict do nothing returning "id""#),
            &[&store, &ctx.scope.member.user_id, &options, &total],
        )
        .await?;
        let Some(job) = job else {
            return Err(refused("running", "AI is already picking. Wait for it or stop it."));
        };
        let job: Uuid = job.get(0);
        let positions: Vec<i32> = (0..total).collect();
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; one insert for every item, positions 0..n
            &format!(r#"insert into "ai_job_item" ("id", "store_id", "job_id", "product_id", "position") select {NEW_ID_SQL}, $1, $2, u.product_id, u.position from unnest($3::uuid[], $4::int[]) with ordinality as u(product_id, position, n) order by u.n"#),
            &[&store, &job, &list, &positions],
        )
        .await?;
        // BullMQ refuses a custom id with one ':' in it, so the id is joined with '-'.
        let job_id = format!("ai-bulk-{job}");
        after_commit(OwnedJob {
            queue: AI_BULK_QUEUE,
            name: "run",
            data_json: json!({ "storeId": store.to_string(), "jobId": job.to_string() }).to_string(),
            job_id: job_id.clone(),
            delay: 0,
            opts: vec![("attempts", P::n(2)), ("jobId", P::s(job_id)), ("removeOnComplete", P::Bool(true))],
        });
        Ok(V::obj().set("id", job.to_string()).set("total", total as i64).build())
    };
    match run.await {
        Ok(v) => Ok(v),
        Err(o) => Err(undo(o).await),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cost_like_ts() {
        // 3 products at 1234.5 millis: 3.7035 credits → 4, fits under 10 left.
        let c = run_cost(3, 1234.5, 1000.0, Some((10.0, None, None)));
        assert_eq!(c, RunCost { products: 3, credits: 4.0, fits: true });
        // Over the calls cap.
        assert!(!run_cost(3, 1.0, 1.0, Some((100.0, Some(2.0), None))).fits);
        // Over the tokens cap.
        assert!(!run_cost(3, 1.0, 100.0, Some((100.0, None, Some(299.0)))).fits);
        // Nothing to do always fits; an unlimited store always fits.
        assert!(run_cost(0, 1e9, 1e9, Some((0.0, Some(0.0), Some(0.0)))).fits);
        assert!(run_cost(500, 1e9, 1e9, None).fits);
    }

    #[test]
    fn quota_text() {
        assert_eq!(quota_message(12.0, Some(3.0)), "This needs about 12 AI credits and you have 3 left this month. Buy more in Settings → AI, or try fewer products.");
        assert_eq!(quota_message(1.0, None), "This needs about 1 AI credits and you have 0 left this month. Buy more in Settings → AI, or try fewer products.");
    }

    #[test]
    fn settings_need_the_whole_entry_valid() {
        let apps = |entry: Json| json!({ "installed": ["cart-upsell"], "settings": { "cart-upsell": entry } });
        assert!(leave_out_in_box(Some(&apps(json!({})))));
        assert!(!leave_out_in_box(Some(&apps(json!({ "suggestions": { "leaveOutInBox": false } })))));
        assert!(leave_out_in_box(Some(&apps(json!({ "sticky": { "icon": "star" }, "suggestions": { "leaveOutInBox": false } })))));
        assert!(leave_out_in_box(None));
    }

    #[test]
    fn scopes() {
        assert_eq!(Scope::parse("try"), Some(Scope::Try));
        assert_eq!(Scope::parse("new"), None);
        assert_eq!(Scope::parse("x"), None);
    }
}
