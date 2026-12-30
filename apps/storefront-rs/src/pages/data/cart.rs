//! The cart in the shopper's cookie as a Liquid page shows it: Next's `getCart`
//! (packages/core/src/cart/cart.ts) and `toLiquidCart`, priced in the page's market.
//!
//! `getCart` re-prices an open cart before reading it and writes the new prices back
//! (`repriceCartLines` in cart/reprice.ts): plain lines to the variant's price, pre-order campaign
//! lines to the campaign's terms now (`campaignLinesNow`, preorder/cart-line-terms.ts), and the
//! Quantity breaks gifts and add-ons to what their deal gives now (`priceDealExtras`,
//! quantity-breaks/extras-cart.ts: a gift at ₹0 with its tier's count, an add-on at its deal
//! price, others out, a gift that left brought back). Here the same steps run on the lines in
//! memory, so the page shows exactly what Next shows, and nothing is written.
//!
//! Not ported: a cart with a discount code beside a live deal that has a gift or add-on (Next
//! asks the discount engine whether the code displaces the deal, `markDisplaced`). That cart is
//! refused with an error, so the server falls back to Next rather than show a wrong price.
use super::db::Tx;
use super::model::*;
use super::pricing::{js_round, presentment_cents, MarketPricing};
use super::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// One cart line with what its variant, product and stock say now.
#[derive(Clone, Debug)]
struct Line {
    id: Uuid,
    variant: Uuid,
    product: Uuid,
    quantity: i64,
    unit: i64,
    sale_ended_from: Option<i64>,
    extra: Option<Extra>,
    preorder: bool,
    line_campaign: Option<Uuid>,
    product_campaign: Option<Uuid>,
    list_price: Option<i64>,
    track: bool,
    gift_card: bool,
    hidden: bool,
    on_hand: Option<i64>,
    reserved: Option<i64>,
    preorder_override: Option<Value>,
    preorder_enabled: bool,
    preorder_own: Vec<String>,
}

#[derive(Clone, Debug)]
struct Extra {
    deal: String,
    gift: bool,
}

impl Line {
    /// `freeStockSql`: units sellable from stock now; None when not tracked.
    fn free_stock(&self) -> Option<i64> {
        (self.track && !self.gift_card).then(|| (self.on_hand.unwrap_or(0) - self.reserved.unwrap_or(0)).max(0))
    }
}

const Q_LINES: &str = "select l.id, l.variant_id, p.id, l.quantity, l.unit_price_paise, l.sale_ended_from_paise, \
   l.deal_extra, l.preorder, l.preorder_campaign_id, p.preorder_campaign_id, v.price_paise, v.track_inventory, \
   p.is_gift_card, v.hidden_on_store, ss.on_hand, ss.reserved, v.preorder_override, p.preorder_enabled, p.preorder_own \
 from cart_line l inner join variant v on v.id = l.variant_id inner join product p on p.id = v.product_id \
 left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
            from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
 where l.cart_id = $1 order by l.id";

fn extra_of(v: Option<Value>) -> Option<Extra> {
    let v = v?;
    let deal = v.get("dealId")?.as_str()?.to_string();
    Some(Extra { deal, gift: v.get("kind").and_then(Value::as_str) == Some("gift") })
}

/// The cart's status and head row (market, visitor, code, deal gifts, extras count) and its
/// lines as stored; None without such a cart.
async fn stored(tx: &Tx<'_>, cid: Uuid) -> Result<Option<(String, tokio_postgres::Row, Vec<Line>)>, AnyErr> {
    let head = tx
        .query(
            "select status, market_id, visitor_id, discount_code, deal_gifts, \
               (select count(*)::int from cart_line cl where cl.cart_id = cart.id and cl.deal_extra is not null) \
             from cart where id = $1",
            &[&cid],
        )
        .await?;
    let Some(head) = head.into_iter().next() else { return Ok(None) };
    let status: String = head.get(0);
    let lines: Vec<Line> = tx
        .query(Q_LINES, &[&cid])
        .await?
        .iter()
        .map(|r| Line {
            id: r.get(0),
            variant: r.get(1),
            product: r.get(2),
            quantity: r.get::<_, i32>(3) as i64,
            unit: r.get::<_, i32>(4) as i64,
            sale_ended_from: r.get::<_, Option<i32>>(5).map(i64::from),
            extra: extra_of(r.get(6)),
            preorder: r.get(7),
            line_campaign: r.get(8),
            product_campaign: r.get(9),
            list_price: r.get::<_, Option<i32>>(10).map(i64::from),
            track: r.get(11),
            gift_card: r.get(12),
            hidden: r.get(13),
            on_hand: r.get::<_, Option<i32>>(14).map(i64::from),
            reserved: r.get::<_, Option<i32>>(15).map(i64::from),
            preorder_override: r.get(16),
            preorder_enabled: r.get(17),
            preorder_own: r.get::<_, Option<Vec<String>>>(18).unwrap_or_default(),
        })
        .collect();
    Ok(Some((status, head, lines)))
}

/// `repriceCartLines` on the lines in memory (an open cart only).
async fn reprice(tx: &Tx<'_>, head: &tokio_postgres::Row, lines: &mut Vec<Line>) -> Result<(), AnyErr> {
    reprice_plain(lines);
    reprice_campaigns(tx, lines, head.get(1)).await?;
    let picks: Vec<Pick> = picks_of(head.get::<_, Option<Value>>(4));
    let extras: i32 = head.get(5);
    price_deal_extras(tx, lines, &picks, extras, head.get(2), head.get(3)).await
}

/// The cart in the cookie, priced in the page's market. Reads only.
pub async fn cart(tx: &Tx<'_>, cart_id: Option<Uuid>, pricing: Option<&MarketPricing>) -> Result<CartData, AnyErr> {
    let Some(cid) = cart_id else { return Ok(CartData::default()) };
    let Some((status, head, mut lines)) = stored(tx, cid).await? else { return Ok(CartData::default()) };
    if status == "open" {
        reprice(tx, &head, &mut lines).await?;
    }
    liquid_cart(tx, &lines, pricing).await
}

/// Whether `getCart`'s re-price would change an open cart's lines (price, sale note, quantity, a
/// gift or add-on in or out). Next writes those changes as it reads; the Rust cart page only
/// reads, so it hands such a cart back (`cart:reprice`) and Next's next read settles it.
pub async fn reprice_changes(tx: &Tx<'_>, cid: Uuid) -> Result<bool, AnyErr> {
    let Some((status, head, mut lines)) = stored(tx, cid).await? else { return Ok(false) };
    if status != "open" {
        return Ok(false);
    }
    let key = |l: &[Line]| {
        let mut k: Vec<(Uuid, Uuid, i64, i64, Option<i64>, Option<(String, bool)>)> =
            l.iter().map(|x| (x.id, x.variant, x.quantity, x.unit, x.sale_ended_from, x.extra.as_ref().map(|e| (e.deal.clone(), e.gift)))).collect();
        k.sort();
        k
    };
    let before = key(&lines);
    reprice(tx, &head, &mut lines).await?;
    Ok(key(&lines) != before)
}

// ---- repriceCartLines: plain lines ----

/// A line outside campaigns and deals takes the variant's price.
fn reprice_plain(lines: &mut [Line]) {
    for l in lines.iter_mut() {
        if l.line_campaign.is_none() && l.product_campaign.is_none() && l.extra.is_none() {
            if let Some(p) = l.list_price {
                if p != l.unit {
                    let added = l.sale_ended_from.unwrap_or(l.unit);
                    l.sale_ended_from = (p > added).then_some(added);
                    l.unit = p;
                }
            }
        }
    }
}

// ---- repriceCampaignLines: campaignLinesNow + cartLineTerms ----

#[derive(Clone, Debug)]
struct Campaign {
    status: String,
    discount_type: String,
    discount_value: Option<i64>,
    market_ids: Vec<Uuid>,
    location_ids: Vec<Uuid>,
    channels: Vec<String>,
    sold_out_in_cart: String,
}

/// `campaignApplies` for the online store.
fn campaign_applies(c: &Campaign, market: Option<Uuid>, primary: Option<Uuid>) -> bool {
    if c.status != "active" || !c.channels.iter().any(|x| x == "online_store") {
        return false;
    }
    if c.market_ids.is_empty() {
        return true;
    }
    market.or(primary).is_some_and(|m| c.market_ids.contains(&m))
}

/// `preorderUnitPrice`: the campaign's percent (at most 90) or amount off, never below zero.
fn preorder_unit_price(price: i64, c: &Campaign) -> i64 {
    let v = match c.discount_value {
        Some(v) if v > 0 && c.discount_type != "none" => v,
        _ => return price,
    };
    if c.discount_type == "percentage" {
        let pct = v.min(90);
        return (price - js_round(price as f64 * pct as f64 / 100.0) as i64).max(0);
    }
    (price - v).max(0)
}

/// `resolvePreorderSettings(...).enabled`: the campaign's (on) or the product's switch, and the
/// variant's override only narrows it.
fn preorder_enabled(l: &Line, campaign: bool) -> bool {
    let base = campaign || l.preorder_enabled;
    let off = l.preorder_override.as_ref().and_then(|o| o.get("enabled")) == Some(&Value::Bool(false));
    base && !off
}

async fn reprice_campaigns(tx: &Tx<'_>, lines: &mut [Line], market: Option<Uuid>) -> Result<(), AnyErr> {
    let idx: Vec<usize> = (0..lines.len())
        .filter(|&i| {
            let l = &lines[i];
            l.list_price.is_some() && (l.line_campaign.is_some() || l.product_campaign.is_some()) && l.extra.is_none()
        })
        .collect();
    if idx.is_empty() {
        return Ok(());
    }
    let ids: Vec<Uuid> = {
        let set: HashSet<Uuid> = idx.iter().filter_map(|&i| lines[i].product_campaign).collect();
        set.into_iter().collect()
    };
    let mut campaigns: HashMap<Uuid, Campaign> = HashMap::new();
    if !ids.is_empty() {
        for r in tx
            .query(
                "select id, status, discount_type, discount_value, market_ids, location_ids, channels::text[], sold_out_in_cart \
                 from preorder_campaign where id = any($1)",
                &[&ids],
            )
            .await?
        {
            campaigns.insert(
                r.get(0),
                Campaign {
                    status: r.get(1),
                    discount_type: r.get(2),
                    discount_value: r.get::<_, Option<i32>>(3).map(i64::from),
                    market_ids: r.get(4),
                    location_ids: r.get(5),
                    channels: r.get(6),
                    sold_out_in_cart: r.get(7),
                },
            );
        }
    }
    let primary = if market.is_none() && campaigns.values().any(|c| !c.market_ids.is_empty()) {
        tx.query("select id from market where is_primary = true limit 1", &[]).await?.first().map(|r| r.get::<_, Uuid>(0))
    } else {
        None
    };
    for i in idx {
        let l = &lines[i];
        let campaign = l.product_campaign.and_then(|id| campaigns.get(&id)).filter(|c| campaign_applies(c, market, primary));
        let free = match campaign {
            Some(c) if !c.location_ids.is_empty() => {
                let v = vec![l.variant];
                let rows = tx
                    .query(
                        "select coalesce(sum(on_hand - reserved), 0)::int from inventory_level \
                         where variant_id = any($1) and location_id = any($2) and fulfils_online = true group by variant_id",
                        &[&v, &c.location_ids],
                    )
                    .await?;
                Some(rows.first().map(|r| (r.get::<_, i32>(0) as i64).max(0)).unwrap_or(0))
            }
            _ => None,
        };
        let terms_unit = match campaign {
            Some(c) if preorder_enabled(l, true) => {
                let tracked = l.track && !l.gift_card;
                let available = free.unwrap_or_else(|| (l.on_hand.unwrap_or(0) - l.reserved.unwrap_or(0)).max(0));
                let sold_out = tracked && available < l.quantity;
                // `soldOutInCartOutcome`
                let preorder = l.preorder || (sold_out && c.sold_out_in_cart == "preorder");
                let list = l.list_price.unwrap_or(l.unit);
                if preorder {
                    preorder_unit_price(list, c)
                } else {
                    list
                }
            }
            _ => match (l.line_campaign, l.list_price) {
                (Some(_), Some(p)) => p.max(l.sale_ended_from.unwrap_or(l.unit)),
                _ => l.unit,
            },
        };
        let now = if campaign.is_some() || l.line_campaign.is_some() { Some(terms_unit) } else { l.list_price };
        let Some(now) = now else { continue };
        if now == l.unit {
            continue;
        }
        let added = l.sale_ended_from.unwrap_or(l.unit);
        let l = &mut lines[i];
        l.sale_ended_from = (now > added).then_some(added);
        l.unit = now;
    }
    Ok(())
}

// ---- priceDealExtras: Quantity breaks gifts and add-ons ----

#[derive(Clone, Debug)]
struct Pick {
    deal: String,
    variant: Option<String>,
    removed: bool,
}

fn picks_of(v: Option<Value>) -> Vec<Pick> {
    v.as_ref()
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|p| {
                    Some(Pick {
                        deal: p.get("dealId")?.as_str()?.to_string(),
                        variant: p.get("variantId").and_then(Value::as_str).map(String::from),
                        removed: p.get("removed").and_then(Value::as_bool).unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// A deal as its extras read it, in the visitor's A/B version (`ExtrasDeal`).
#[derive(Clone, Debug)]
struct Deal {
    live: bool,
    applies_to: String,
    applies_to_ids: Vec<String>,
    tiers: Vec<i64>,
    together: bool,
    gift: Option<Value>,
    addon: Option<Value>,
}

/// FNV-1a, 32 bit, over UTF-16 code units (`fnv1a32`).
fn fnv1a32(text: &str) -> u32 {
    let mut h: u32 = 0x811c9dc5;
    for c in text.encode_utf16() {
        h ^= c as u32;
        h = h.wrapping_mul(0x01000193);
    }
    h
}

/// MurmurHash3's finaliser (`mix32`).
fn mix32(mut x: u32) -> u32 {
    x ^= x >> 16;
    x = x.wrapping_mul(0x85ebca6b);
    x ^= x >> 13;
    x = x.wrapping_mul(0xc2b2ae35);
    x ^= x >> 16;
    x
}

/// `abBucket`: a visitor's place in [0, 1) for one test.
pub fn ab_bucket(rollout: &str, visitor: &str, salt: &str) -> f64 {
    mix32(fnv1a32(&format!("{salt}|{rollout}|{visitor}"))) as f64 / 4294967296.0
}

/// `dealArm`: true for version B. 100% traffic, 50/50.
fn deal_arm_b(test: Option<&Value>, visitor: Option<&str>) -> bool {
    let Some(test) = test else { return false };
    if test.get("status").and_then(Value::as_str) != Some("running") {
        return false;
    }
    let Some(visitor) = visitor.filter(|v| !v.is_empty()) else { return false };
    let id = test.get("id").and_then(Value::as_str).unwrap_or("");
    if ab_bucket(id, visitor, "traffic") >= 1.0 {
        return false;
    }
    ab_bucket(id, visitor, "arm") < 0.5
}

fn tier_quantities(v: Option<&Value>) -> Vec<i64> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|t| t.get("quantity").and_then(Value::as_i64)).collect())
        .unwrap_or_default()
}

/// `parseAppsSettings(...).installed` holds `id` (a broken row reads as nothing installed).
fn app_installed(apps: Option<&Value>, id: &str) -> bool {
    let Some(apps) = apps else { return false };
    let installed = match apps.get("installed") {
        Some(Value::Array(a)) if a.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty())) => a,
        _ => return false,
    };
    if apps.get("settings").is_some_and(|s| !s.is_object() && !s.is_null()) {
        return false;
    }
    installed.iter().any(|x| x == id)
}

/// `cartDeals`.
async fn cart_deals(tx: &Tx<'_>, ids: &[String], visitor: Option<&str>) -> Result<HashMap<String, Deal>, AnyErr> {
    let mut out = HashMap::new();
    let uuids: Vec<Uuid> = ids.iter().filter_map(|s| Uuid::parse_str(s).ok()).collect::<HashSet<_>>().into_iter().collect();
    if uuids.is_empty() {
        return Ok(out);
    }
    let apps: Option<Value> = tx.query("select apps from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    let installed = app_installed(apps.as_ref(), "quantity-breaks");
    let now = Utc::now();
    for r in tx
        .query(
            "select q.id, q.gift, q.addon, q.ab_test, d.status, d.starts_at, d.ends_at, d.tiers, d.tier_count_mode, \
               d.applies_to, d.applies_to_ids \
             from quantity_break_deal q inner join discount d on d.id = q.discount_id where q.id = any($1)",
            &[&uuids],
        )
        .await?
    {
        let id: Uuid = r.get(0);
        let status: String = r.get(4);
        let starts: Option<DateTime<Utc>> = r.get(5);
        let ends: Option<DateTime<Utc>> = r.get(6);
        // `dealState(d) === 'active'`
        let active = status == "active" && !ends.is_some_and(|e| e <= now) && !starts.is_some_and(|s| s > now);
        let test: Option<Value> = r.get(3);
        let mut deal = Deal {
            live: installed && active,
            applies_to: r.get(9),
            applies_to_ids: r
                .get::<_, Option<Value>>(10)
                .as_ref()
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                .unwrap_or_default(),
            tiers: tier_quantities(r.get::<_, Option<Value>>(7).as_ref()),
            together: r.get::<_, Option<String>>(8).as_deref() == Some("together"),
            gift: r.get::<_, Option<Value>>(1).filter(|v| !v.is_null()),
            addon: r.get::<_, Option<Value>>(2).filter(|v| !v.is_null()),
        };
        // `dealVersion`
        if deal_arm_b(test.as_ref(), visitor) {
            let b = test.as_ref().and_then(|t| t.get("b"));
            if b.and_then(|b| b.get("kind")).and_then(Value::as_str) == Some("none") {
                deal.live = false;
                deal.tiers = vec![];
                deal.gift = None;
                deal.addon = None;
            } else {
                let mut tiers = tier_quantities(b.and_then(|b| b.get("tiers")));
                tiers.sort();
                deal.tiers = tiers;
                let on = |k: &str| b.and_then(|b| b.get(k)).and_then(Value::as_bool).unwrap_or(false);
                if !on("gift") {
                    deal.gift = None;
                }
                if !on("addon") {
                    deal.addon = None;
                }
            }
        }
        out.insert(id.to_string(), deal);
    }
    Ok(out)
}

/// A cart line as the plan reads it (`ExtrasLine`).
struct PlanLine {
    id: Uuid,
    product: String,
    quantity: i64,
    collections: Vec<String>,
    extra: Option<Extra>,
    list_price: i64,
    free_stock: Option<i64>,
}

enum Action {
    Keep { line: Uuid, unit: i64, quantity: i64 },
    Drop { line: Uuid },
    Add { deal: String, variant: Uuid, quantity: i64 },
}

/// `reachedTier`: the biggest tier the cart's own items reached on the deal.
fn reached_tier(own: &[&PlanLine], d: &Deal) -> i64 {
    let ids: HashSet<&str> = d.applies_to_ids.iter().map(String::as_str).collect();
    let scoped: Vec<&&PlanLine> = own
        .iter()
        .filter(|l| match d.applies_to.as_str() {
            "all" => true,
            "products" => ids.contains(l.product.as_str()),
            _ => l.collections.iter().any(|c| ids.contains(c.as_str())),
        })
        .collect();
    if d.tiers.is_empty() || scoped.is_empty() {
        return 0;
    }
    let most = if d.together {
        scoped.iter().map(|l| l.quantity).sum()
    } else {
        let mut by: HashMap<&str, i64> = HashMap::new();
        for l in &scoped {
            *by.entry(l.product.as_str()).or_default() += l.quantity;
        }
        by.values().copied().max().unwrap_or(0).max(0)
    };
    d.tiers.iter().copied().filter(|&t| t <= most).max().unwrap_or(0).max(0)
}

/// `tierGift`: (productId, count) the reached tier gives.
fn tier_gift(gift: Option<&Value>, reached: i64) -> Option<(String, i64)> {
    let g = gift?;
    if g.get("enabled").and_then(Value::as_bool) != Some(true) || reached < 1 {
        return None;
    }
    g.get("tiers")?.as_array()?.iter().find(|t| t.get("quantity").and_then(Value::as_i64) == Some(reached)).map(|t| {
        (
            t.get("productId").and_then(Value::as_str).unwrap_or("").to_string(),
            t.get("count").and_then(Value::as_i64).unwrap_or(1),
        )
    })
}

/// `addonUnitPrice`.
pub(crate) fn addon_unit_price(item: &Value, list: i64) -> i64 {
    let value = item.get("value").and_then(Value::as_i64).unwrap_or(0);
    let method = item.get("method").and_then(Value::as_str).unwrap_or("");
    if method == "price" {
        return value.min(list).max(0);
    }
    let off = if method == "percent" {
        // `roundToWholeUnit` in rupees (INR has 2 minor digits).
        let minor = list as f64 * value as f64 / 10_000.0;
        (minor.signum() * js_round(minor.abs() / 100.0) * 100.0) as i64
    } else {
        value
    };
    (list - off.min(list)).max(0)
}

/// `addonOpen`.
fn addon_open(addon: Option<&Value>, reached: i64) -> bool {
    let Some(a) = addon else { return false };
    let from = a.get("fromQuantity").and_then(Value::as_i64).unwrap_or(1).max(1);
    a.get("enabled").and_then(Value::as_bool) == Some(true) && reached >= from
}

fn in_stock(free: Option<i64>, wanted: i64) -> bool {
    free.is_none_or(|f| f >= wanted)
}

/// `planDealExtras`.
fn plan(lines: &[PlanLine], deals: &HashMap<String, Deal>, picks: &[Pick], gift_variants: &[(Uuid, String, Option<i64>)]) -> Vec<Action> {
    let own: Vec<&PlanLine> = lines.iter().filter(|l| l.extra.is_none()).collect();
    let mut actions = vec![];
    let mut reached: HashMap<String, i64> = HashMap::new();
    let mut tier_of = |id: &str, d: &Deal| -> i64 {
        if !d.live {
            return 0;
        }
        *reached.entry(id.to_string()).or_insert_with(|| reached_tier(&own, d))
    };
    let mut gift_line_of: HashSet<String> = HashSet::new();
    let mut addon_seen: HashSet<String> = HashSet::new();
    for l in lines {
        let Some(x) = &l.extra else { continue };
        let Some(deal) = deals.get(&x.deal) else {
            actions.push(Action::Drop { line: l.id });
            continue;
        };
        let tier = tier_of(&x.deal, deal);
        if x.gift {
            match tier_gift(deal.gift.as_ref(), tier) {
                Some((product, count)) if product == l.product && !gift_line_of.contains(&x.deal) && in_stock(l.free_stock, count) => {
                    gift_line_of.insert(x.deal.clone());
                    actions.push(Action::Keep { line: l.id, unit: 0, quantity: count });
                }
                _ => actions.push(Action::Drop { line: l.id }),
            }
            continue;
        }
        let item = deal
            .addon
            .as_ref()
            .and_then(|a| a.get("items"))
            .and_then(Value::as_array)
            .and_then(|items| items.iter().find(|a| a.get("productId").and_then(Value::as_str) == Some(l.product.as_str())));
        let key = format!("{}|{}", x.deal, l.product);
        match item {
            Some(item) if addon_open(deal.addon.as_ref(), tier) && !addon_seen.contains(&key) && in_stock(l.free_stock, 1) => {
                addon_seen.insert(key);
                actions.push(Action::Keep { line: l.id, unit: addon_unit_price(item, l.list_price), quantity: 1 });
            }
            _ => actions.push(Action::Drop { line: l.id }),
        }
    }
    for p in picks {
        let Some(deal) = deals.get(&p.deal) else { continue };
        if p.removed || gift_line_of.contains(&p.deal) {
            continue;
        }
        let tier = tier_of(&p.deal, deal);
        let Some((product, count)) = tier_gift(deal.gift.as_ref(), tier) else { continue };
        let options: Vec<&(Uuid, String, Option<i64>)> =
            gift_variants.iter().filter(|v| v.1 == product && in_stock(v.2, count)).collect();
        let v = match &p.variant {
            Some(id) => options.iter().find(|o| o.0.to_string() == *id).copied(),
            None => options.first().copied(),
        };
        let Some(v) = v else { continue };
        gift_line_of.insert(p.deal.clone());
        actions.push(Action::Add { deal: p.deal.clone(), variant: v.0, quantity: count });
    }
    actions
}

async fn price_deal_extras(
    tx: &Tx<'_>,
    lines: &mut Vec<Line>,
    picks: &[Pick],
    // The cart's gift and add-on lines (`deal_extra` set), counted with the cart head like Next.
    extras: i32,
    visitor: Option<String>,
    code: Option<String>,
) -> Result<(), AnyErr> {
    if extras == 0 && picks.iter().all(|p| p.removed) {
        return Ok(());
    }
    let mut deal_ids: Vec<String> = lines.iter().filter_map(|l| l.extra.as_ref().map(|x| x.deal.clone())).collect();
    deal_ids.extend(picks.iter().map(|p| p.deal.clone()));
    let deals = cart_deals(tx, &deal_ids, visitor.as_deref()).await?;
    // `markDisplaced` asks the discount engine; not ported (see the module docs).
    if code.is_some_and(|c| !c.is_empty()) && deals.values().any(|d| d.live && (d.gift.is_some() || d.addon.is_some())) {
        return Err("cart with a discount code and a Quantity breaks gift or add-on: not ported".into());
    }
    let mut gift_products: Vec<Uuid> = deals
        .values()
        .flat_map(|d| {
            d.gift
                .as_ref()
                .and_then(|g| g.get("tiers"))
                .and_then(Value::as_array)
                .map(|t| t.iter().filter_map(|t| t.get("productId")?.as_str().and_then(|s| Uuid::parse_str(s).ok())).collect::<Vec<_>>())
                .unwrap_or_default()
        })
        .collect();
    gift_products.sort();
    gift_products.dedup();
    let products: Vec<Uuid> = lines.iter().map(|l| l.product).collect::<HashSet<_>>().into_iter().collect();
    let mut cols: HashMap<Uuid, Vec<String>> = HashMap::new();
    if !products.is_empty() {
        for r in tx.query("select product_id, collection_id from collection_product where product_id = any($1)", &[&products]).await? {
            cols.entry(r.get(0)).or_default().push(r.get::<_, Uuid>(1).to_string());
        }
    }
    let plan_lines: Vec<PlanLine> = lines
        .iter()
        .map(|l| PlanLine {
            id: l.id,
            product: l.product.to_string(),
            quantity: l.quantity,
            collections: cols.get(&l.product).cloned().unwrap_or_default(),
            extra: l.extra.clone(),
            list_price: l.list_price.unwrap_or(l.unit),
            free_stock: if l.hidden || l.list_price.is_none() { Some(0) } else { l.free_stock() },
        })
        .collect();
    let mut gift_variants = vec![];
    if !gift_products.is_empty() {
        for r in tx
            .query(
                "select v.id, v.product_id, case when v.track_inventory and not p.is_gift_card \
                   then greatest(0, coalesce(ss.on_hand, 0) - coalesce(ss.reserved, 0)) end, v.hidden_on_store \
                 from variant v inner join product p on p.id = v.product_id \
                 left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
                            from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
                 where v.product_id = any($1) and v.price_paise is not null order by v.position",
                &[&gift_products],
            )
            .await?
        {
            if !r.get::<_, bool>(3) {
                gift_variants.push((r.get::<_, Uuid>(0), r.get::<_, Uuid>(1).to_string(), r.get::<_, Option<i32>>(2).map(i64::from)));
            }
        }
    }
    let actions = plan(&plan_lines, &deals, picks, &gift_variants);
    let mut added: Vec<(Uuid, i64, String)> = vec![];
    for a in actions {
        match a {
            Action::Drop { line } => lines.retain(|l| l.id != line),
            Action::Keep { line, unit, quantity } => {
                if let Some(l) = lines.iter_mut().find(|l| l.id == line) {
                    if l.unit != unit || l.quantity != quantity {
                        l.unit = unit;
                        l.quantity = quantity;
                        l.sale_ended_from = None;
                    }
                }
            }
            Action::Add { deal, variant, quantity } => added.push((variant, quantity, deal)),
        }
    }
    for (variant, quantity, deal) in added {
        let product: Uuid = tx
            .query("select product_id from variant where id = $1", &[&variant])
            .await?
            .first()
            .map(|r| r.get(0))
            .ok_or("gift variant gone")?;
        lines.push(Line {
            id: Uuid::nil(),
            variant,
            product,
            quantity,
            unit: 0,
            sale_ended_from: None,
            extra: Some(Extra { deal, gift: true }),
            preorder: false,
            line_campaign: None,
            product_campaign: None,
            list_price: None,
            track: false,
            gift_card: false,
            hidden: false,
            on_hand: None,
            reserved: None,
            preorder_override: None,
            preorder_enabled: false,
            preorder_own: vec![],
        });
    }
    Ok(())
}

// ---- getCart's read + toLiquidCart ----

async fn liquid_cart(tx: &Tx<'_>, lines: &[Line], pricing: Option<&MarketPricing>) -> Result<CartData, AnyErr> {
    let variants: Vec<Uuid> = lines.iter().map(|l| l.variant).collect::<HashSet<_>>().into_iter().collect();
    // variant → (product id, handle, title, variant title, own picture)
    let mut shown: HashMap<Uuid, (Uuid, String, String, String, Option<(String, Option<Value>)>)> = HashMap::new();
    if !variants.is_empty() {
        for r in tx
            .query(
                "select v.id, p.id, p.handle, p.title, v.title, m.url, m.variants from variant v \
                 inner join product p on p.id = v.product_id left join media m on m.id = v.media_id where v.id = any($1)",
                &[&variants],
            )
            .await?
        {
            let own: Option<String> = r.get(5);
            shown.insert(r.get(0), (r.get(1), r.get(2), r.get(3), r.get(4), own.map(|u| (u, r.get(6)))));
        }
    }
    let missing: Vec<Uuid> = shown.values().filter(|s| s.4.is_none()).map(|s| s.0).collect();
    let mut first: HashMap<Uuid, (String, Option<Value>)> = HashMap::new();
    if !missing.is_empty() {
        for r in tx
            .query(
                "select pm.product_id, m.url, m.variants from product_media pm inner join media m on m.id = pm.media_id \
                 where pm.product_id = any($1) order by pm.position asc",
                &[&missing],
            )
            .await?
        {
            first.entry(r.get(0)).or_insert((r.get(1), r.get(2)));
        }
    }
    let lines: Vec<(&Line, &(Uuid, String, String, String, Option<(String, Option<Value>)>))> =
        lines.iter().filter_map(|l| shown.get(&l.variant).map(|s| (l, s))).collect();
    let item_count: i64 = lines.iter().map(|(l, _)| l.quantity).sum();
    let subtotal: i64 = lines.iter().map(|(l, _)| l.quantity * l.unit).sum();
    let fixed = |l: &Line| pricing.is_some_and(|p| p.fixed_minor.contains_key(&l.variant));
    let line_price = |l: &Line| {
        if fixed(l) {
            presentment_cents(l.unit, pricing, Some(l.variant)) * l.quantity
        } else {
            presentment_cents(l.quantity * l.unit, pricing, None)
        }
    };
    let total_price = if lines.iter().any(|(l, _)| fixed(l)) {
        lines.iter().map(|(l, _)| line_price(l)).sum()
    } else {
        presentment_cents(subtotal, pricing, None)
    };
    Ok(CartData {
        item_count,
        total_price,
        items: lines
            .iter()
            .map(|(l, s)| {
                let image = s.4.clone().or_else(|| first.get(&s.0).cloned());
                CartItem {
                    variant_id: l.variant,
                    quantity: l.quantity,
                    title: s.2.clone(),
                    price: presentment_cents(l.unit, pricing, Some(l.variant)),
                    line_price: line_price(l),
                    variant_title: s.3.clone(),
                    image: image.filter(|(u, _)| !u.is_empty()).map(|(url, variants)| ImageData {
                        url,
                        alt: Some(s.2.clone()),
                        width: None,
                        height: None,
                        id: None,
                        variants,
                    }),
                    url: format!("/products/{}", s.1),
                }
            })
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preorder_price() {
        let c = Campaign {
            status: "active".into(),
            discount_type: "percentage".into(),
            discount_value: Some(15),
            market_ids: vec![],
            location_ids: vec![],
            channels: vec!["online_store".into()],
            sold_out_in_cart: "preorder".into(),
        };
        assert_eq!(preorder_unit_price(1349900, &c), 1147415);
        assert_eq!(preorder_unit_price(333, &Campaign { discount_value: Some(50), ..c.clone() }), 166);
        assert_eq!(preorder_unit_price(100, &Campaign { discount_type: "fixed".into(), discount_value: Some(500), ..c }), 0);
    }

    #[test]
    fn addon_prices() {
        let v = |m: &str, x: i64| serde_json::json!({ "method": m, "value": x });
        assert_eq!(addon_unit_price(&v("percent", 2000), 299900), 239900);
        assert_eq!(addon_unit_price(&v("price", 99900), 299900), 99900);
        assert_eq!(addon_unit_price(&v("fixed", 500000), 299900), 0);
    }
}
