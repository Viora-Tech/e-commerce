//! What a "pick for new products" run would cost and whether the store can pay for it, copied
//! from packages/core/src/cart-upsell (suggestion-facts.ts `suggestionShop`, suggestion-runs.ts,
//! suggestion-estimate.ts `cartSuggestionsEstimate(..).added`) and packages/core/src/ai
//! (settings.ts `loadAiSettings`, quota.ts `aiAllowanceLeft`, usage.ts `aiUsageForMonth`).
//! Read only: nothing here writes.
use crate::db::Cached;
use super::text::{self, Candidate, CART_ANSWER_TOKENS};
use crate::jobs::prune::day_key_india;
use chrono::{DateTime, Utc};
use commerce_rules::collate::locale_cmp;
use commerce_rules::preorder::{self as rules, Availability, BuyKind, Campaign, ProductPre};
use deadpool_postgres::Transaction;
use serde_json::Value as Json;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// `suggestible`: on sale, not a gift card, not the checkout test's fixture.
pub const SUGGESTIBLE: &str = "p.status = 'active' and p.is_gift_card = false and p.is_system_test = false";

const MAX_SUGGESTION_CANDIDATES: usize = 300;
const CATCH_ALL_SHARE: f64 = 0.5;
const CATCH_ALL_FROM: usize = 20;
const PAIR_DAYS: i64 = 365;
const SAMPLE: i64 = 120;
const MEASURED_FROM: usize = 5;

/// `suggestionShop`: every product on sale with its kinds, and the candidates the AI may pick.
pub struct Shop {
    pub products: HashMap<Uuid, Candidate>,
    pub candidates: Vec<Candidate>,
}

/// `productKinds`: the type, then its collections biggest first (skipping catch-alls), three at most.
async fn product_kinds(tx: &Transaction<'_>, rows: &[(Uuid, Option<String>)]) -> anyhow::Result<HashMap<Uuid, Vec<String>>> {
    let ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    let held: Vec<(Uuid, String)> = if ids.is_empty() {
        vec![]
    } else {
        tx.q(
            "select cp.product_id, c.title from collection_product cp inner join collection c on c.id = cp.collection_id where cp.product_id = any($1)",
            &[&ids],
        )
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
    let queues: Vec<Vec<Candidate>> = order.into_iter().map(|k| groups.remove(&k).unwrap()).collect();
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
async fn buyable_products(tx: &Transaction<'_>, now: DateTime<Utc>) -> anyhow::Result<HashMap<Uuid, BuyKind>> {
    let rows = tx
        .q(
            &format!(
                // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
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
        for r in tx.query(rules::CAMPAIGNS_BY_IDS, &[&wanted]).await? {
            let c = Campaign::from_row(&r);
            all.insert(c.id, c);
        }
    }
    let primary: Option<Uuid> = if all.values().any(|c| !c.market_ids.is_empty()) {
        tx.q("select id from market where is_primary = true", &[]).await?.first().map(|r| r.get(0))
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
        for r in tx
            .q(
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
            for r in tx
                // rust-api-ok: one query per pre-order campaign with its own locations; a shop has a few campaigns
                .q(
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
pub async fn shop(tx: &Transaction<'_>, now: DateTime<Utc>) -> anyhow::Result<Shop> {
    let rows = tx
        .q(
            &format!(
                // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
                "select p.id, p.title, p.product_type, min(v.price_paise) from product p inner join variant v on v.product_id = p.id \
                 where {SUGGESTIBLE} and v.hidden_on_store = false group by p.id order by p.created_at desc, p.id desc"
            ),
            &[],
        )
        .await?;
    // rust-api-ok: per-store table under row-level security; the store's never-list is small
    let never: HashSet<Uuid> = tx.q("select product_id from cart_suggestion_never", &[]).await?.iter().map(|r| r.get(0)).collect();
    let since = now - chrono::Duration::milliseconds(PAIR_DAYS * 86_400_000);
    let sold: HashMap<Uuid, i64> = tx
        .q(
            "select v.product_id, count(distinct o.id) from order_line l inner join variant v on v.id = l.variant_id \
             inner join \"order\" o on o.id = l.order_id \
             where o.status not in ('draft', 'cancelled') and o.is_test = false and o.placed_at >= $1 group by v.product_id",
            &[&since],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let buyable = buyable_products(tx, now).await?;
    let basic: Vec<(Uuid, Option<String>)> = rows.iter().map(|r| (r.get(0), r.get(2))).collect();
    let kinds = product_kinds(tx, &basic).await?;
    let all: Vec<Candidate> = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.get(0);
            Candidate {
                id: id.to_string(),
                title: r.get(1),
                kinds: kinds.get(&id).cloned().unwrap_or_default(),
                price_paise: r.get::<_, Option<i32>>(3).map(i64::from),
                sold: sold.get(&id).copied().unwrap_or(0),
                buyable: buyable.contains_key(&id),
                preorder: buyable.get(&id) == Some(&BuyKind::Preorder),
            }
        })
        .collect();
    let products = all.iter().map(|c| (c.id.parse().unwrap(), c.clone())).collect();
    let candidates = spread(
        all.into_iter().filter(|c| c.price_paise.is_some() && c.buyable && !never.contains(&c.id.parse::<Uuid>().unwrap())).collect(),
        MAX_SUGGESTION_CANDIDATES,
    );
    Ok(Shop { products, candidates })
}

/// `averagePageTokens`: over an even sample of the products on sale.
async fn average_page_tokens(tx: &Transaction<'_>, shop: &Shop) -> anyhow::Result<f64> {
    let rows = tx
        // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
        .q(&format!("select p.id, p.title, p.description from product p where {SUGGESTIBLE} order by md5(p.id::text) limit $1"), &[&SAMPLE])
        .await?;
    if rows.is_empty() {
        return Ok(0.0);
    }
    let mut total = 0.0;
    for r in &rows {
        let id: Uuid = r.get(0);
        let title: String = r.get(1);
        let description: Option<Json> = r.get(2);
        let desc = text::description_text(description.as_ref()).map_err(anyhow::Error::msg)?;
        let kinds = shop.products.get(&id).map(|c| c.kinds.clone()).unwrap_or_default();
        total += text::page_tokens(&title, &kinds, &desc);
    }
    Ok(total / rows.len() as f64)
}

/// `suggestionTargets(ctx, { scope: 'new' })`: products added since the last run, settled 15
/// minutes, never in a cart-suggestions run before; oldest first, 50 at most.
pub async fn new_targets(tx: &Transaction<'_>, now: DateTime<Utc>) -> anyhow::Result<Vec<Uuid>> {
    let settled = now - chrono::Duration::minutes(15);
    Ok(tx
        .q(
            &format!(
                // rust-api-ok: only fixed SQL fragments (consts / a fixed column name) go into the text, never values
                "select p.id from product p left join cart_suggestion cs on cs.product_id = p.id \
                 where {SUGGESTIBLE} and cs.id is null and p.created_at < $1 \
                   and not exists (select 1 from ai_job_item i join ai_job j on j.id = i.job_id \
                                   where i.product_id = p.id and j.kind = 'cartSuggestions') \
                 order by p.created_at asc limit 50"
            ),
            &[&settled],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect())
}

/// The plans `PLANS` defines (billing/plans.ts), each giving its own AI tier.
const PLANS: [&str; 4] = ["starter", "growth", "pro", "scale"];
const AI_PLANS: [&str; 6] = ["free", "starter", "growth", "pro", "scale", "internal"];

/// `PLAN_QUOTAS`: (credits, calls, tokens).
fn quota(plan: &str) -> (f64, Option<f64>, Option<f64>) {
    match plan {
        "free" => (100.0, Some(30.0), Some(150_000.0)),
        "starter" => (500.0, Some(1_000.0), Some(5_000_000.0)),
        "growth" => (3_000.0, Some(5_000.0), Some(30_000_000.0)),
        "pro" => (8_000.0, None, None),
        "scale" => (15_000.0, None, None),
        _ => (50_000.0, None, None),
    }
}

/// What `loadAiSettings` gives the sweep: the plan in force, the bulk writer's switch, bought credits.
pub struct AiSettings {
    pub plan: String,
    pub bulk_writer: bool,
    pub extra_credits: f64,
}

/// `loadAiSettings(ctx)`.
pub async fn ai_settings(tx: &Transaction<'_>, store: Uuid) -> anyhow::Result<AiSettings> {
    let row = tx.q_opt("select plan, features, extra_credit_millis from ai_settings where store_id = $1", &[&store]).await?;
    let (stored, features, extra) = match &row {
        None => ("starter".to_string(), Json::Null, 0.0),
        Some(r) => {
            let plan: String = r.get(0);
            let plan = if AI_PLANS.contains(&plan.as_str()) { plan } else { "starter".into() };
            (plan, r.get::<_, Json>(1), r.get::<_, i32>(2) as f64 / 1000.0)
        }
    };
    // `parseFeatureToggles`: on unless stored as exactly false.
    let bulk_writer = !matches!(&features, Json::Object(o) if o.get("bulkWriter") == Some(&Json::Bool(false)));
    // `planInForce`.
    let plan = if stored == "internal" {
        stored
    } else {
        match tx.q_opt("select plan, status, unlimited from store_plan where store_id = $1", &[&store]).await? {
            None => stored,
            Some(r) => {
                let (p, status, unlimited): (String, String, bool) = (r.get(0), r.get(1), r.get(2));
                if unlimited {
                    "internal".into()
                } else if matches!(status.as_str(), "trialing" | "active" | "due") && PLANS.contains(&p.as_str()) {
                    p
                } else {
                    stored
                }
            }
        }
    };
    Ok(AiSettings { plan, bulk_writer, extra_credits: extra })
}

/// `aiAllowanceLeft`: (credits, calls, tokens) left this month, None for an unlimited store.
async fn allowance_left(tx: &Transaction<'_>, store: Uuid, settings: &AiSettings, env: &super::AiEnv, now: DateTime<Utc>) -> anyhow::Result<Option<(f64, Option<f64>, Option<f64>)>> {
    let slug: String = tx.q_opt("select slug from store where id = $1", &[&store]).await?.map(|r| r.get(0)).unwrap_or_default();
    let month = day_key_india(now).format("%Y-%m").to_string();
    let (mut calls, mut tokens, mut credits) = (0.0f64, 0.0f64, 0.0f64);
    for r in tx
        .q("select calls, input_tokens, output_tokens, credit_millis from ai_usage where store_id = $1 and month = $2", &[&store, &month])
        .await?
    {
        calls += r.get::<_, i32>(0) as f64;
        tokens += r.get::<_, i32>(1) as f64 + r.get::<_, i32>(2) as f64;
        credits += r.get::<_, i32>(3) as f64 / 1000.0;
    }
    if !slug.is_empty() && env.unlimited(&slug) {
        return Ok(None);
    }
    // `effectiveAiPlan` only changes unlimited stores, already answered above.
    let (q_credits, q_calls, q_tokens) = quota(&settings.plan);
    let left = |cap: Option<f64>, spent: f64| cap.map(|c| (c - spent).max(0.0));
    Ok(Some(((q_credits - credits).max(0.0) + settings.extra_credits.max(0.0), left(q_calls, calls), left(q_tokens, tokens))))
}

/// JS truthiness of a jsonb number field, and its value.
fn truthy_num(v: Option<&Json>) -> Option<f64> {
    v.and_then(Json::as_f64).filter(|f| *f != 0.0 && !f.is_nan())
}

/// `cartSuggestionsEstimate(ctx).added.fits` for `products` new products.
pub async fn added_fits(tx: &Transaction<'_>, store: Uuid, products: usize, leave_out_in_box: bool, settings: &AiSettings, env: &super::AiEnv, now: DateTime<Utc>) -> anyhow::Result<bool> {
    let shop = shop(tx, now).await?;
    // `measuredSuggestionTokens(ctx)`: the latest 100 finished products of this kind.
    let used: Vec<(f64, f64, f64)> = tx
        .q(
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
    let input = text::shared_tokens(&shop.candidates, leave_out_in_box) + average_page_tokens(tx, &shop).await?;
    let (millis, tokens) = if used.len() >= MEASURED_FROM {
        let sum = |f: fn(&(f64, f64, f64)) -> f64| used.iter().fold(0.0, |a, u| a + f(u));
        let off = sum(|u| u.0) / sum(|u| u.2);
        let out = sum(|u| u.1) / used.len() as f64;
        (text::credit_millis(input * off, out), input * off + out)
    } else {
        (text::credit_millis(input, CART_ANSWER_TOKENS), input + CART_ANSWER_TOKENS)
    };
    let left = allowance_left(tx, store, settings, env, now).await?;
    let n = products as f64;
    let credits = (n * millis) / 1000.0;
    let enough = match left {
        None => true,
        Some((c, calls, toks)) => credits <= c && n <= calls.unwrap_or(f64::INFINITY) && n * tokens <= toks.unwrap_or(f64::INFINITY),
    };
    Ok(products == 0 || enough)
}

/// The facts the estimate rests on, as tools/parity/ts-run.ts `cartFacts` prints them.
pub async fn facts(tx: &Transaction<'_>, leave_out_in_box: bool) -> anyhow::Result<Json> {
    let now = crate::jobs::prune::js_now();
    let shop = shop(tx, now).await?;
    let mut products: Vec<(&Uuid, &Candidate)> = shop.products.iter().collect();
    products.sort_by_key(|(id, _)| id.to_string());
    let mut map = serde_json::Map::new();
    for (id, c) in products {
        map.insert(id.to_string(), serde_json::json!({ "kinds": c.kinds, "buyable": c.buyable, "preorder": c.preorder }));
    }
    Ok(serde_json::json!({
        "candidates": shop.candidates.iter().map(|c| serde_json::json!({ "id": c.id, "kinds": c.kinds, "pricePaise": c.price_paise, "preorder": c.preorder })).collect::<Vec<_>>(),
        "products": map,
        "shared": text::shared_tokens(&shop.candidates, leave_out_in_box),
        "avgPage": average_page_tokens(tx, &shop).await?,
    }))
}
