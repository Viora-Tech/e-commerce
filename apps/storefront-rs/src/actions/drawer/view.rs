//! `cartUpsellView` (core cart-upsell/view.ts) for a shopper's own cart, live config only (no
//! preview draft, no theme-editor sample: the caller hands those to Next): the cart's lines
//! (re-priced first, as `getCart` writes it), the discount in force (`resolveCartDiscount`), the
//! rewards bar from the tiers' stored discounts, the upsells (`buyableUpsells` → `chooseUpsells`
//! → "close the gap" → the automatic picks' discount), the add-ons, then `buildDrawerData` and
//! `markGiftLines`.
use super::cards::{self, Card, Market};
use super::config::{Config, Reward};
use super::rewards::{self, Gap, Progress};
use crate::actions::db::WTx;
use crate::actions::discounts::{self, Applied, DCart, Line, Rule, Shopper, RULE_COLS};
use crate::actions::{cart, preorder, tier};
use crate::AnyErr;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// `CART_UPSELL_MANAGER`.
const MANAGER: &str = "cart-upsell";
/// The empty cart's automatic pool.
const POOL: usize = 12;
/// `PICKS_FOR`: cart products whose own picks are read.
const PICKS_FOR: usize = 4;
/// `fillBuyable`'s gather size, batch size and cap.
const GATHER: usize = 12;
const CHECK_BATCH: usize = 24;
const MAX_CHECKED: i64 = 96;

/// A JSON number as JavaScript writes it (whole numbers without `.0`).
pub fn n(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 9e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

/// One line as the drawer reads it (`getCart`'s `CartLineView` + the card's parts).
#[derive(Clone, Debug)]
pub struct DLine {
    pub id: Uuid,
    pub variant: Uuid,
    pub product: Uuid,
    pub handle: String,
    pub title: String,
    pub variant_title: String,
    pub image_url: Option<String>,
    pub quantity: i64,
    pub unit: i64,
    pub available: i64,
    pub preorder: bool,
    pub gift_card: bool,
    pub requires_shipping: bool,
}

/// What `cartUpsellView` answers, plus what the caller needs after it (the bar for the gift
/// sync, the lines for the delivery date and the gift sync).
pub struct View {
    pub data: Value,
    pub lines: Vec<DLine>,
    pub progress: Option<Progress>,
}

/// `getCart` for the drawer: the open cart's lines in the order added (re-priced, written), or
/// None for no cart / a cart that is not open. Also the cart's code.
async fn open_lines(tx: &WTx<'_>, cart_id: Uuid) -> Result<Option<(Vec<DLine>, Option<String>)>, AnyErr> {
    let Some(s) = cart::get_cart(tx, cart_id).await? else { return Ok(None) };
    if s.status != "open" {
        return Ok(None);
    }
    let code: Option<String> = tx.query("select discount_code from cart where id = $1", &[&cart_id]).await?.first().and_then(|r| r.get(0));
    let rows = tx
        .query(
            "select l.id, l.variant_id, l.quantity, l.unit_price_paise, l.preorder, p.id, p.handle, p.title, v.title, m.url, \
               p.is_gift_card, v.requires_shipping \
             from cart_line l inner join variant v on v.id = l.variant_id inner join product p on p.id = v.product_id \
             left join media m on m.id = v.media_id where l.cart_id = $1 order by l.id asc",
            &[&cart_id],
        )
        .await?;
    let views = tier::cart_lines_view(tx, cart_id).await?;
    let missing: Vec<Uuid> = rows.iter().filter(|r| r.get::<_, Option<String>>(9).is_none()).map(|r| r.get(5)).collect();
    let first = cards::first_images(tx, &missing).await?;
    let mut lines = vec![];
    for r in &rows {
        let id: Uuid = r.get(0);
        let product: Uuid = r.get(5);
        let available = views.iter().find(|v| v.id == id).map(|v| v.available).ok_or("drawer: line view missing")?;
        lines.push(DLine {
            id,
            variant: r.get(1),
            product,
            handle: r.get(6),
            title: r.get(7),
            variant_title: r.get(8),
            image_url: r.get::<_, Option<String>>(9).or_else(|| first.get(&product).cloned()),
            quantity: r.get::<_, i32>(2) as i64,
            unit: r.get::<_, i32>(3) as i64,
            available,
            preorder: r.get(4),
            gift_card: r.get(10),
            requires_shipping: r.get(11),
        });
    }
    Ok(Some((lines, code)))
}

/// The reward tiers' stored discounts (only rows the app owns), by tier id.
async fn tier_rules(tx: &WTx<'_>, config: &Config) -> Result<HashMap<String, Rule>, AnyErr> {
    let ids: Vec<Uuid> = config.rewards.tiers.iter().filter_map(|t| t.discount_id.as_deref()).filter_map(|i| Uuid::parse_str(i).ok()).collect();
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = tx.query(&format!("select {RULE_COLS} from discount where id = any($1) and managed_by = $2"), &[&ids, &MANAGER]).await?;
    let by_id: HashMap<String, Rule> = rows.iter().map(Rule::from_row).map(|r| (r.id.clone(), r)).collect();
    Ok(config.rewards.tiers.iter().filter_map(|t| Some((t.id.clone(), by_id.get(t.discount_id.as_deref()?)?.clone()))).collect())
}

/// `upsellTriggered`.
fn triggered(config: &Config, cart: &DCart) -> bool {
    let u = &config.upsells;
    if cart.lines.is_empty() {
        return false;
    }
    if u.trigger == "all" || u.trigger_ids.is_empty() {
        return true;
    }
    let ids: HashSet<&str> = u.trigger_ids.iter().map(String::as_str).collect();
    if u.trigger == "products" {
        cart.lines.iter().any(|l| ids.contains(l.product.as_str()))
    } else {
        cart.lines.iter().any(|l| l.collections.iter().any(|c| ids.contains(c.as_str())))
    }
}

fn uuids(ids: &[String]) -> Vec<Uuid> {
    ids.iter().filter_map(|i| Uuid::parse_str(i).ok()).collect()
}

/// `unsoldInMarket`: the ids a market's active "chosen" catalog leaves out.
async fn unsold_in_market(tx: &WTx<'_>, market: Option<Uuid>, ids: &[Uuid]) -> Result<HashSet<Uuid>, AnyErr> {
    let Some(market) = market else { return Ok(HashSet::new()) };
    if ids.is_empty() {
        return Ok(HashSet::new());
    }
    let rows = tx
        .query("select c.id from market m inner join catalog c on c.id = m.catalog_id where m.id = $1 and c.status = 'active' and c.scope = 'chosen'", &[&market])
        .await?;
    let Some(catalog) = rows.first().map(|r| r.get::<_, Uuid>(0)) else { return Ok(HashSet::new()) };
    let wanted = ids.to_vec();
    let sold: HashSet<Uuid> = tx
        .query(
            "select p.id from product p where p.id = any($1) and p.id in ( \
               select cp.product_id from catalog_product cp where cp.catalog_id = $2 \
               union select col.product_id from catalog_collection cc join collection_product col on col.collection_id = cc.collection_id \
               where cc.catalog_id = $2)",
            &[&wanted, &catalog],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    Ok(ids.iter().filter(|i| !sold.contains(i)).copied().collect())
}

struct Candidates<'a> {
    config: &'a Config,
    cart_id: Option<Uuid>,
    cart_products: &'a [Uuid],
    cart_has_preorder: bool,
    collection_ids: Vec<Uuid>,
    market: Option<Uuid>,
    addon_variants: HashSet<String>,
    need: usize,
}

/// `candidateSources`, read one source at a time as `fillBuyable` asks.
struct Sources<'a> {
    c: &'a Candidates<'a>,
    step: usize,
    never: Option<HashSet<Uuid>>,
    rule_targets: Vec<Uuid>,
}

impl<'a> Sources<'a> {
    async fn never(&mut self, tx: &WTx<'_>) -> Result<HashSet<Uuid>, AnyErr> {
        if self.never.is_none() {
            let rows = tx.query("select product_id from cart_suggestion_never", &[]).await?;
            self.never = Some(rows.iter().map(|r| r.get(0)).collect());
        }
        Ok(self.never.clone().unwrap_or_default())
    }

    async fn in_collections(&mut self, tx: &WTx<'_>, ids: &[Uuid]) -> Result<Vec<Uuid>, AnyErr> {
        let never = self.never(tx).await?;
        let mut seen = HashSet::new();
        let left: Vec<Uuid> = self.c.cart_products.iter().copied().chain(never).filter(|i| seen.insert(*i)).collect();
        let ids = ids.to_vec();
        let rows = tx
            .query(
                "select distinct product_id, position from collection_product \
                 where collection_id = any($1) and product_id <> all($2) order by position asc limit $3",
                &[&ids, &left, &MAX_CHECKED],
            )
            .await?;
        Ok(rows.iter().map(|r| r.get(0)).collect())
    }

    /// The next source's ids, or None when there are no more.
    async fn next(&mut self, tx: &WTx<'_>) -> Result<Option<Vec<Uuid>>, AnyErr> {
        let u = &self.c.config.upsells;
        if u.mode == "manual" {
            self.step += 1;
            return Ok((self.step == 1).then(|| uuids(&u.product_ids)));
        }
        loop {
            let step = self.step;
            self.step += 1;
            match step {
                0 => {
                    let first: Vec<Uuid> = self.c.cart_products.iter().take(PICKS_FOR).copied().collect();
                    let mut picks: Vec<Uuid> = vec![];
                    for pid in &first {
                        for intent in ["complementary", "related"] {
                            let rows = tx
                                .query(
                                    "select r.recommended_id from product_recommendation r inner join product p on p.id = r.recommended_id \
                                     where r.product_id = $1 and r.intent = $2 and p.status = 'active' order by r.position asc",
                                    &[pid, &intent],
                                )
                                .await?;
                            picks.extend(rows.iter().map(|r| r.get::<_, Uuid>(0)));
                        }
                    }
                    let never = self.never(tx).await?;
                    // `approvedSuggestionIds`: each product's approved picks, in the order given.
                    let mut approved: Vec<Uuid> = vec![];
                    if !first.is_empty() {
                        let rows = tx.query("select product_id, live from cart_suggestion where product_id = any($1) and live is not null", &[&first]).await?;
                        let by: HashMap<Uuid, Value> = rows.iter().map(|r| (r.get(0), r.get::<_, Option<Value>>(1).unwrap_or(Value::Null))).collect();
                        for pid in &first {
                            if let Some(Value::Array(a)) = by.get(pid) {
                                approved.extend(a.iter().filter_map(|x| x.get("productId").and_then(Value::as_str)).filter_map(|s| Uuid::parse_str(s).ok()));
                            }
                        }
                    }
                    picks.extend(approved.into_iter().filter(|id| !never.contains(id)));
                    // `ruleTargetCollections`: rules whose trigger collection holds a cart product.
                    let in_cart: HashSet<String> = self.c.collection_ids.iter().map(Uuid::to_string).collect();
                    for r in &u.rules {
                        if r.trigger.as_ref().is_none_or(|t| !in_cart.contains(t)) {
                            continue;
                        }
                        for id in uuids(&r.targets) {
                            if !self.rule_targets.contains(&id) {
                                self.rule_targets.push(id);
                            }
                        }
                    }
                    return Ok(Some(picks));
                }
                s if s >= 1 && s <= self.rule_targets.len() => {
                    let cid = self.rule_targets[s - 1];
                    return Ok(Some(self.in_collections(tx, &[cid]).await?));
                }
                s if s == self.rule_targets.len() + 1 => {
                    if !self.c.collection_ids.is_empty() {
                        let ids = self.c.collection_ids.clone();
                        return Ok(Some(self.in_collections(tx, &ids).await?));
                    }
                }
                s if s == self.rule_targets.len() + 2 => {
                    if self.c.cart_products.is_empty() {
                        let never: Vec<Uuid> = self.never(tx).await?.into_iter().collect();
                        let rows = tx
                            .query("select id from product where status = 'active' and id <> all($1) order by created_at desc limit $2", &[&never, &MAX_CHECKED])
                            .await?;
                        return Ok(Some(rows.iter().map(|r| r.get(0)).collect()));
                    }
                }
                _ => return Ok(None),
            }
        }
    }
}

/// `withoutBlocked`: a variant the mixed-cart rule would refuse beside this cart is not buyable.
async fn without_blocked(tx: &WTx<'_>, c: &Candidates<'_>, mut list: Vec<Card>) -> Result<Vec<Card>, AnyErr> {
    let may_block = c.cart_has_preorder || list.iter().any(|k| k.buy.values().any(|s| s.campaign.as_ref().is_some_and(|x| x.mixed_cart == "block")));
    let Some(cart_id) = c.cart_id.filter(|_| may_block) else { return Ok(list) };
    let lines = preorder::mixed_cart_lines(tx, cart_id).await?;
    for card in &mut list {
        for v in &mut card.variants {
            let Some(s) = card.buy.get(&v.id).filter(|_| v.available) else { continue };
            let mut all: Vec<preorder::MixedLine> = lines.iter().filter(|l| l.variant != v.id).cloned().collect();
            all.push(preorder::MixedLine {
                variant: v.id,
                preorder: s.line_preorder,
                gift_card: s.gift_card,
                mixed_cart: if s.line_preorder { s.campaign.as_ref().map(|x| x.mixed_cart.clone()) } else { None },
                block_message: s.campaign.as_ref().and_then(|x| x.block_message.clone()),
                campaign_name: s.campaign.as_ref().map(|x| x.name.clone()),
            });
            if preorder::mixed_cart_blocked(&all).is_some() {
                v.available = false;
            }
        }
    }
    Ok(list)
}

/// `buyableUpsells` with `fillBuyable`: the first `need` suggestions this shopper can add now.
async fn buyable_upsells(tx: &WTx<'_>, c: &Candidates<'_>) -> Result<Result<Vec<Card>, &'static str>, AnyErr> {
    let mut seen: HashSet<Uuid> = if c.config.upsells.hide_in_cart { c.cart_products.iter().copied().collect() } else { HashSet::new() };
    let mut src = Sources { c, step: 0, never: None, rule_targets: vec![] };
    let mut queue: Vec<Uuid> = vec![];
    let mut out: Vec<Card> = vec![];
    let mut exhausted = false;
    let mut checked: i64 = 0;
    while out.len() < c.need && checked < MAX_CHECKED {
        while !exhausted && queue.len() < GATHER {
            match src.next(tx).await? {
                None => exhausted = true,
                Some(ids) => {
                    for id in ids {
                        if seen.insert(id) {
                            queue.push(id);
                        }
                    }
                }
            }
        }
        let take = queue.len().min(CHECK_BATCH);
        let batch: Vec<Uuid> = queue.drain(..take).collect();
        if batch.is_empty() {
            break;
        }
        checked += batch.len() as i64;
        let unsold = unsold_in_market(tx, c.market, &batch).await?;
        let ids: Vec<Uuid> = batch.into_iter().filter(|i| !unsold.contains(i)).collect();
        let list = match cards::product_cards(tx, &ids, true, Market::Known(c.market)).await? {
            Ok(l) => l,
            Err(why) => return Ok(Err(why)),
        };
        let offered: Vec<Card> = list.into_iter().filter(|k| !k.variants.iter().any(|v| c.addon_variants.contains(&v.id.to_string()))).collect();
        let allowed = without_blocked(tx, c, offered).await?;
        out.extend(allowed.into_iter().filter(|k| k.variants.iter().any(|v| v.available)));
    }
    out.truncate(c.need);
    Ok(Ok(out))
}

/// `chooseUpsells`: each product once, not what the cart holds (when hidden), with a variant to
/// buy, at most `limit`.
fn choose(candidates: Vec<Card>, in_cart: &HashSet<Uuid>, hide: bool, limit: usize) -> Vec<Card> {
    let mut seen = HashSet::new();
    let mut out = vec![];
    for c in candidates {
        if !seen.insert(c.product_id) {
            continue;
        }
        if hide && in_cart.contains(&c.product_id) {
            continue;
        }
        if !c.variants.iter().any(|v| v.available) {
            continue;
        }
        out.push(c);
        if out.len() >= limit {
            break;
        }
    }
    out
}

/// `withAutoDiscount`: the cards the automatic picks' stored discount covers.
async fn with_auto_discount(tx: &WTx<'_>, config: &Config, mut upsells: Vec<Card>) -> Result<Vec<Card>, AnyErr> {
    let u = &config.upsells;
    let (Some(_), Some(id)) = (&u.auto_discount, u.auto_discount_id.as_deref().and_then(|i| Uuid::parse_str(i).ok())) else { return Ok(upsells) };
    if u.mode != "auto" || upsells.is_empty() {
        return Ok(upsells);
    }
    let rows = tx.query("select status, method, value, bxgy from discount where id = $1 and managed_by = $2", &[&id, &MANAGER]).await?;
    let Some(r) = rows.first() else { return Ok(upsells) };
    let (status, method, value, bxgy): (String, String, i32, Option<Value>) = (r.get(0), r.get(1), r.get(2), r.get(3));
    if status != "active" || method == "free_shipping" {
        return Ok(upsells);
    }
    let gets = bxgy.as_ref().and_then(|b| b.get("gets"));
    if gets.and_then(|g| g.get("appliesTo")).and_then(Value::as_str) != Some("products") {
        return Ok(upsells);
    }
    let covered: HashSet<String> = gets.and_then(|g| g.get("ids")).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
    for card in upsells.iter_mut().filter(|c| covered.contains(&c.product_id.to_string())) {
        for v in &mut card.variants {
            let less = rewards::upsell_off(&method, value as f64, v.price);
            if less > 0 {
                v.less = Some(less);
            }
        }
    }
    Ok(upsells)
}

fn applied_parts(o: &Applied) -> Vec<&Applied> {
    match &o.parts {
        Some(p) => p.iter().collect(),
        None => vec![o],
    }
}

/// `cartUpsellView(ctx, config, cartId, { email }, false, null, marketId)`. `Ok(Err(why))`: a
/// piece Rust hands to Next.
pub async fn view(tx: &WTx<'_>, config: &Config, cart_id: Option<Uuid>, email: Option<String>, market: Option<Uuid>) -> Result<Result<View, &'static str>, AnyErr> {
    let open = match cart_id {
        Some(id) => open_lines(tx, id).await?,
        None => None,
    };
    let (lines, code) = match &open {
        Some((l, c)) => (l.clone(), c.clone()),
        None => (vec![], None),
    };
    let mut seen = HashSet::new();
    let product_ids: Vec<Uuid> = lines.iter().map(|l| l.product).filter(|p| seen.insert(*p)).collect();
    let with_cols = discounts::with_collections(tx, lines.iter().map(|l| (l.product, Some(l.variant), l.quantity as f64, l.unit as f64)).collect(), 0.0).await?;
    let collections: HashMap<String, Vec<String>> = with_cols.lines.iter().map(|l| (l.product.clone(), l.collections.clone())).collect();
    let line_cards = match cards::product_cards(tx, &product_ids, false, Market::Unknown).await? {
        Ok(c) => c,
        Err(why) => return Ok(Err(why)),
    };
    let resolved = match (&open, cart_id) {
        (Some(_), Some(id)) => Some(discounts::resolve_cart_discount(tx, id, code.as_deref(), &Shopper { email, phone: None, state_code: None }).await?),
        _ => None,
    };
    let rules = tier_rules(tx, config).await?;
    let card_of: HashMap<Uuid, &Card> = line_cards.iter().map(|c| (c.product_id, c)).collect();

    let dcart = DCart {
        lines: lines
            .iter()
            .map(|l| Line {
                product: l.product.to_string(),
                variant: Some(l.variant.to_string()),
                collections: collections.get(&l.product.to_string()).cloned().unwrap_or_default(),
                quantity: l.quantity as f64,
                unit: l.unit as f64,
            })
            .collect(),
        shipping: 0.0,
    };
    let empty = lines.is_empty();
    let want = if empty { config.on("recommendations") } else { config.on("upsells") && triggered(config, &dcart) };
    let pool = empty && config.upsells.mode == "auto";
    let gap: Option<Gap> = if want { rewards::cart_gap(config, &dcart, &rules) } else { None };
    let limit = if pool {
        POOL
    } else if gap.is_some() {
        rewards::gap_pool(config.upsells.limit)
    } else {
        config.upsells.limit
    };
    let mut collection_ids: Vec<Uuid> = vec![];
    for l in &dcart.lines {
        for c in &l.collections {
            if let Ok(u) = Uuid::parse_str(c) {
                if !collection_ids.contains(&u) {
                    collection_ids.push(u);
                }
            }
        }
    }
    let candidates = if want {
        let c = Candidates {
            config,
            cart_id: open.as_ref().and(cart_id),
            cart_products: &product_ids,
            cart_has_preorder: lines.iter().any(|l| l.preorder),
            collection_ids,
            market,
            addon_variants: config.addons.iter().map(|a| a.variant_id.clone()).collect(),
            need: limit,
        };
        match buyable_upsells(tx, &c).await? {
            Ok(l) => l,
            Err(why) => return Ok(Err(why)),
        }
    } else {
        vec![]
    };
    let addon_cards = if config.on("addons") {
        match cards::product_cards(tx, &uuids(&config.addons.iter().map(|a| a.product_id.clone()).collect::<Vec<_>>()), false, Market::Unknown).await? {
            Ok(c) => c,
            Err(why) => return Ok(Err(why)),
        }
    } else {
        vec![]
    };
    let in_cart: HashSet<Uuid> = product_ids.iter().copied().collect();
    let chosen = choose(candidates, &in_cart, config.upsells.hide_in_cart, limit);
    let ordered = match &gap {
        Some(g) => rewards::gap_first(chosen, g.remaining).into_iter().take(config.upsells.limit).collect(),
        None => chosen,
    };
    let upsells = if empty { ordered } else { with_auto_discount(tx, config, ordered).await? };

    // `buildDrawerData`.
    let subtotal: i64 = lines.iter().map(|l| l.quantity * l.unit).sum();
    let outcome = resolved.as_ref().and_then(|r| r.outcome.as_ref());
    let parts: Vec<&Applied> = outcome.map(applied_parts).unwrap_or_default();
    let discount = outcome.map_or(0.0, |o| o.amount.min(subtotal as f64));
    let applied: HashSet<String> = parts.iter().map(|p| p.rule.id.clone()).collect();
    let mut compare_savings = 0i64;
    let mut line_json = vec![];
    for l in &lines {
        let card = card_of.get(&l.product);
        let mrp = card.and_then(|c| c.mrp.get(&l.variant).copied().flatten());
        let compare_at = mrp.filter(|m| *m > l.unit);
        if let Some(m) = compare_at {
            compare_savings += (m - l.unit) * l.quantity;
        }
        let variants: Vec<Value> = if l.preorder || l.gift_card { vec![] } else { card.map(|c| c.variants.iter().map(cards::CardVariant::json).collect()).unwrap_or_default() };
        line_json.push(json!({
            "id": l.id.to_string(),
            "variantId": l.variant.to_string(),
            "productId": l.product.to_string(),
            "handle": l.handle,
            "title": l.title,
            "variantTitle": if l.variant_title == "Default" { None } else { Some(&l.variant_title) },
            "imageUrl": l.image_url,
            "quantity": l.quantity,
            "unitPricePaise": l.unit,
            "linePaise": l.quantity * l.unit,
            "compareAtPaise": compare_at,
            "available": l.available,
            "variants": variants,
        }));
    }
    let progress = if config.on("rewards") && !config.rewards.tiers.is_empty() { Some(rewards::reward_progress(&dcart, &config.rewards, &rules, Some(&applied))) } else { None };
    let rewards_json = progress.as_ref().map(|p| {
        json!({
            "goal": p.goal,
            "fillPercent": n(p.fill),
            "nextId": p.next.map(|i| p.tiers[i].id.clone()),
            "done": p.done,
            "doneText": p.done_text,
            "tiers": p.tiers.iter().map(|t| json!({
                "id": t.id,
                "label": t.label,
                "kind": t.reward.kind(),
                "goal": n(t.goal),
                "positionPercent": n(t.position),
                "reached": t.reached,
                "remaining": n(t.remaining),
                "applied": t.applied,
                "superseded": t.superseded,
                "giftVariantId": match &t.reward { Reward::Gift { variant_id, .. } => Some(variant_id.clone()), _ => None },
                "giftInCart": t.gift_in_cart,
                "beforeText": t.before_text,
                "afterText": t.after_text,
            })).collect::<Vec<_>>(),
        })
    });
    // `drawerAddons`.
    let mut addons = vec![];
    if config.on("addons") {
        for a in &config.addons {
            let Some(v) = addon_cards.iter().find(|c| c.product_id.to_string() == a.product_id).and_then(|c| c.variants.iter().find(|x| x.id.to_string() == a.variant_id)) else { continue };
            let line = lines.iter().find(|l| l.variant.to_string() == a.variant_id);
            let available = v.available && v.preorder.is_none();
            if !available && line.is_none() {
                continue;
            }
            addons.push(json!({
                "id": a.id, "kind": a.kind, "title": a.title, "description": a.description, "variantId": a.variant_id,
                "pricePaise": v.price, "available": available, "lineId": line.map(|l| l.id.to_string()),
            }));
        }
    }
    let code_used = parts.iter().find_map(|p| p.rule.code.clone()).or_else(|| outcome.and_then(|o| o.rule.code.clone()));
    let mut data = json!({
        "lines": line_json,
        "itemCount": lines.iter().map(|l| l.quantity).sum::<i64>(),
        "subtotalPaise": subtotal,
        "discounts": parts.iter().map(|p| json!({ "label": p.rule.code.clone().unwrap_or_else(|| p.label.clone()), "code": p.rule.code, "amountPaise": n(p.amount) })).collect::<Vec<_>>(),
        "discountPaise": n(discount),
        "code": code_used,
        "codeRejected": resolved.as_ref().is_some_and(|r| r.code_rejected.is_some()),
        "freeShipping": outcome.is_some_and(|o| o.free_shipping),
        "totalPaise": n(subtotal as f64 - discount),
        "savingsPaise": n((if config.compare_at { compare_savings } else { 0 }) as f64 + discount),
        "rewards": rewards_json,
        "upsells": upsells.iter().map(Card::json).collect::<Vec<_>>(),
        "addons": addons,
    });
    if pool && upsells.len() > config.upsells.limit {
        data["pickCount"] = json!(config.upsells.limit);
    }
    if let Some(g) = gap.filter(|_| !upsells.is_empty()) {
        data["upsellGap"] = json!({ "remainingPaise": n(g.remaining), "reward": g.reward });
    }
    // `markGiftLines`: each earned gift's one-unit line says Free.
    if config.rewards.auto_gift {
        if let Some(p) = &progress {
            let free: HashSet<String> = config
                .rewards
                .tiers
                .iter()
                .filter_map(|t| {
                    let Reward::Gift { product_id, .. } = &t.reward else { return None };
                    let bar = p.tiers.iter().find(|b| b.id == t.id)?;
                    (bar.applied && !bar.superseded).then(|| product_id.clone())
                })
                .collect();
            if let Some(Value::Array(ls)) = data.get_mut("lines") {
                for l in ls {
                    let pid = l["productId"].as_str().unwrap_or("").to_string();
                    if free.contains(&pid) && l["quantity"] == json!(1) {
                        l["gift"] = json!(true);
                    }
                }
            }
        }
    }
    Ok(Ok(View { data, lines, progress }))
}
