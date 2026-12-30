//! Quantity breaks gifts and add-ons, as `priceDealExtras` / `cartDeals` / `planDealExtras`
//! (quantity-breaks/extras-cart.ts, extras.ts) decide them. The plan is a copy of the read-only
//! one in `pages/data/cart.rs` (138/138 page-data parity); here its actions are written.
use super::db::WTx;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

#[derive(Clone, Debug)]
pub struct Extra {
    pub deal: String,
    pub gift: bool,
}

pub fn extra_of(v: Option<&Value>) -> Option<Extra> {
    let v = v?;
    let deal = v.get("dealId")?.as_str()?.to_string();
    Some(Extra { deal, gift: v.get("kind").and_then(Value::as_str) == Some("gift") })
}

/// `Math.round` in JS: halves go up.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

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
    /// The deal's own discount (`ExtrasDeal.discountId`).
    discount_id: String,
    /// A code in the cart took this deal's place (`markDisplaced`): no gift, add-ons at list price.
    displaced: bool,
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

/// `dealArm` with its crawler check: Some(true) for version B, Some(false) for A, None outside
/// the test (no running test, no visitor id, a crawler). 100% traffic, 50/50.
pub fn deal_arm(test: Option<&Value>, visitor: Option<&str>, bot: bool) -> Option<bool> {
    let test = test?;
    if test.get("status").and_then(Value::as_str) != Some("running") {
        return None;
    }
    let visitor = visitor.filter(|v| !v.is_empty())?;
    if bot {
        return None;
    }
    let id = test.get("id").and_then(Value::as_str).unwrap_or("");
    if ab_bucket(id, visitor, "traffic") >= 1.0 {
        return None;
    }
    Some(ab_bucket(id, visitor, "arm") < 0.5)
}

/// `dealArm`: true for version B. 100% traffic, 50/50.
pub fn deal_arm_b(test: Option<&Value>, visitor: Option<&str>) -> bool {
    deal_arm(test, visitor, false) == Some(true)
}

pub fn tier_quantities(v: Option<&Value>) -> Vec<i64> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|t| t.get("quantity").and_then(Value::as_i64)).collect())
        .unwrap_or_default()
}

/// `parseAppsSettings(...).installed` holds `id` (a broken row reads as nothing installed).
pub fn app_installed(apps: Option<&Value>, id: &str) -> bool {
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
async fn cart_deals(tx: &WTx<'_>, ids: &[String], visitor: Option<&str>) -> Result<HashMap<String, Deal>, AnyErr> {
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
               d.applies_to, d.applies_to_ids, d.id \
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
            discount_id: r.get::<_, Uuid>(11).to_string(),
            displaced: false,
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
fn addon_unit_price(item: &Value, list: i64) -> i64 {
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
            let gift = if deal.displaced { None } else { tier_gift(deal.gift.as_ref(), tier) };
            match gift {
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
                let unit = if deal.displaced { l.list_price } else { addon_unit_price(item, l.list_price) };
                actions.push(Action::Keep { line: l.id, unit, quantity: 1 });
            }
            _ => actions.push(Action::Drop { line: l.id }),
        }
    }
    for p in picks {
        let Some(deal) = deals.get(&p.deal) else { continue };
        if deal.displaced || p.removed || gift_line_of.contains(&p.deal) {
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

/// Kept for callers that still match on it; the discount engine now answers `markDisplaced`,
/// so this is only seen when a deal's rule is limited to customer segments (not ported).
pub const NOT_PORTED_DISPLACED: &str = super::discounts::NOT_PORTED_SEGMENTS;

/// `priceDealExtras`: bring every gift and add-on line to what its deal gives now, and write it.
/// `markDisplaced` asks the discount engine (`discounts::resolve_cart_discount`).
pub async fn price_deal_extras(tx: &WTx<'_>, cart: Uuid) -> Result<(), AnyErr> {
    price_deal_extras_with(tx, cart, None, None).await
}

/// `priceDealExtras(ctx, cart, { code, shopper })` as placeOrder's `loadCart` calls it: `code`
/// Some = placeOrder's code (Some(None): none), `shopper` Some = the checkout's contact; None
/// takes the cart's own code and email, as above.
pub async fn price_deal_extras_with(
    tx: &WTx<'_>,
    cart: Uuid,
    code_override: Option<Option<String>>,
    shopper_override: Option<super::discounts::Shopper>,
) -> Result<(), AnyErr> {
    let head = tx
        .query(
            "select visitor_id, discount_code, deal_gifts, \
               (select count(*)::int from cart_line cl where cl.cart_id = cart.id and cl.deal_extra is not null) \
             , email from cart where id = $1",
            &[&cart],
        )
        .await?;
    let Some(head) = head.first() else { return Ok(()) };
    let email: Option<String> = head.get(4);
    let visitor: Option<String> = head.get(0);
    let code: Option<String> = match code_override {
        Some(c) => c,
        None => head.get(1),
    };
    let picks = picks_of(head.get::<_, Option<Value>>(2));
    let extras: i32 = head.get(3);
    if extras == 0 && picks.iter().all(|p| p.removed) {
        return Ok(());
    }
    let rows = tx
        .query(
            "select l.id, l.variant_id, v.product_id, l.quantity, l.unit_price_paise, l.deal_extra, v.price_paise, \
               v.hidden_on_store, case when v.track_inventory and not p.is_gift_card \
               then greatest(0, coalesce(ss.on_hand, 0) - coalesce(ss.reserved, 0)) end \
             from cart_line l inner join variant v on v.id = l.variant_id inner join product p on p.id = v.product_id \
             left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
                        from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
             where l.cart_id = $1 order by l.id",
            &[&cart],
        )
        .await?;
    struct Row {
        id: Uuid,
        product: Uuid,
        quantity: i64,
        unit: i64,
        extra: Option<Extra>,
        list: Option<i64>,
        hidden: bool,
        free: Option<i64>,
    }
    let rows: Vec<Row> = rows
        .iter()
        .map(|r| Row {
            id: r.get(0),
            product: r.get(2),
            quantity: r.get::<_, i32>(3) as i64,
            unit: r.get::<_, i32>(4) as i64,
            extra: extra_of(r.get::<_, Option<Value>>(5).as_ref()),
            list: r.get::<_, Option<i32>>(6).map(i64::from),
            hidden: r.get(7),
            free: r.get::<_, Option<i32>>(8).map(i64::from),
        })
        .collect();
    let mut deal_ids: Vec<String> = rows.iter().filter_map(|l| l.extra.as_ref().map(|x| x.deal.clone())).collect();
    deal_ids.extend(picks.iter().map(|p| p.deal.clone()));
    let mut deals = cart_deals(tx, &deal_ids, visitor.as_deref()).await?;
    // `markDisplaced`: a code that does not add up with a deal takes its place.
    let live: Vec<String> =
        deals.iter().filter(|(_, d)| d.live && (d.gift.is_some() || d.addon.is_some())).map(|(k, _)| k.clone()).collect();
    if let Some(code) = code.as_deref().filter(|c| !c.is_empty() && !live.is_empty()) {
        let shopper = shopper_override.clone().unwrap_or(super::discounts::Shopper { email: email.clone(), ..Default::default() });
        let r = super::discounts::resolve_cart_discount(tx, cart, Some(code), &shopper).await?;
        let applied: HashSet<String> =
            super::discounts::tiered_parts(r.outcome.as_ref()).iter().map(|p| p.rule.id.clone()).collect();
        for k in live {
            if let Some(d) = deals.get_mut(&k) {
                if !d.discount_id.is_empty() && !applied.contains(&d.discount_id) {
                    d.displaced = true;
                }
            }
        }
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
    let products: Vec<Uuid> = rows.iter().map(|l| l.product).collect::<HashSet<_>>().into_iter().collect();
    let mut cols: HashMap<Uuid, Vec<String>> = HashMap::new();
    if !products.is_empty() {
        for r in tx.query("select product_id, collection_id from collection_product where product_id = any($1)", &[&products]).await? {
            cols.entry(r.get(0)).or_default().push(r.get::<_, Uuid>(1).to_string());
        }
    }
    let plan_lines: Vec<PlanLine> = rows
        .iter()
        .map(|l| PlanLine {
            id: l.id,
            product: l.product.to_string(),
            quantity: l.quantity,
            collections: cols.get(&l.product).cloned().unwrap_or_default(),
            extra: l.extra.clone(),
            list_price: l.list.unwrap_or(l.unit),
            free_stock: if l.hidden || l.list.is_none() { Some(0) } else { l.free },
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
    for a in plan(&plan_lines, &deals, &picks, &gift_variants) {
        match a {
            Action::Drop { line } => {
                tx.execute("delete from cart_line where id = $1 and cart_id = $2", &[&line, &cart]).await?;
            }
            Action::Keep { line, unit, quantity } => {
                if rows.iter().any(|r| r.id == line && r.unit == unit && r.quantity == quantity) {
                    continue;
                }
                tx.execute(
                    "update cart_line set unit_price_paise = $2, quantity = $3, sale_ended_from_paise = null where id = $1",
                    &[&line, &(unit as i32), &(quantity as i32)],
                )
                .await?;
            }
            Action::Add { deal, variant, quantity } => {
                let mark = serde_json::json!({ "dealId": deal, "kind": "gift" });
                tx.execute(
                    &format!(
                        "insert into cart_line (id, store_id, cart_id, variant_id, quantity, unit_price_paise, deal_extra) \
                         values ({}, $1, $2, $3, $4, 0, $5)",
                        super::NEW_ID
                    ),
                    &[&tx.store, &cart, &variant, &(quantity as i32), &mark],
                )
                .await?;
            }
        }
    }
    Ok(())
}

/// `savePick`: the shopper's gift pick on one deal, replacing any earlier one.
pub async fn save_pick(tx: &WTx<'_>, cart: Uuid, deal: &str, variant: Option<&str>, removed: bool) -> Result<(), AnyErr> {
    let rows = tx.query("select deal_gifts from cart where id = $1", &[&cart]).await?;
    let picks: Vec<Value> = rows
        .first()
        .and_then(|r| r.get::<_, Option<Value>>(0))
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default();
    let mut next: Vec<Value> = picks.into_iter().filter(|p| p.get("dealId").and_then(Value::as_str) != Some(deal)).collect();
    next.push(serde_json::json!({ "dealId": deal, "variantId": variant, "removed": removed }));
    tx.execute("update cart set deal_gifts = $2 where id = $1", &[&cart, &Value::Array(next)]).await?;
    Ok(())
}

/// `forgetDealGift`: a removed gift stays away.
pub async fn forget_deal_gift(tx: &WTx<'_>, cart: Uuid, deal: &str) -> Result<(), AnyErr> {
    let rows = tx.query("select deal_gifts from cart where id = $1", &[&cart]).await?;
    let was: Option<String> = rows
        .first()
        .and_then(|r| r.get::<_, Option<Value>>(0))
        .and_then(|v| v.as_array().cloned())
        .and_then(|a| a.into_iter().find(|p| p.get("dealId").and_then(Value::as_str) == Some(deal)))
        .and_then(|p| p.get("variantId").and_then(Value::as_str).map(String::from));
    save_pick(tx, cart, deal, was.as_deref(), true).await
}

/// `nextGift`: the nearest gift tier above `reached`, and how many more items reach it.
fn next_gift_needed(gift: Option<&Value>, reached: i64, items: i64) -> Option<i64> {
    let g = gift?;
    if !g.get("enabled").and_then(Value::as_bool).unwrap_or(false) {
        return None;
    }
    let mut up: Vec<i64> =
        g.get("tiers")?.as_array()?.iter().filter_map(|t| t.get("quantity").and_then(Value::as_i64)).filter(|&q| q > reached).collect();
    up.sort();
    up.first().map(|q| (q - items).max(1))
}

/// `cartGiftNeeds` (quantity-breaks/extras-cart.ts): for each deal whose gift left the cart
/// because it dropped below the tier (and the shopper did not remove it), how many more items
/// bring it back. Read only. Order is the deals' (TS takes the smallest).
pub async fn cart_gift_needs(tx: &WTx<'_>, cart: Uuid) -> Result<Vec<i64>, AnyErr> {
    let head = tx.query("select deal_gifts, visitor_id from cart where id = $1", &[&cart]).await?;
    let Some(head) = head.first() else { return Ok(vec![]) };
    let open: Vec<String> = picks_of(head.get::<_, Option<Value>>(0)).into_iter().filter(|p| !p.removed).map(|p| p.deal).collect();
    if open.is_empty() {
        return Ok(vec![]);
    }
    let visitor: Option<String> = head.get(1);
    let rows = tx
        .query(
            "select v.product_id, l.quantity, l.deal_extra from cart_line l inner join variant v on v.id = l.variant_id \
             where l.cart_id = $1",
            &[&cart],
        )
        .await?;
    let mut given: HashSet<String> = HashSet::new();
    let mut own: Vec<(Uuid, i64)> = vec![];
    for r in &rows {
        let extra: Option<Value> = r.get(2);
        match extra.filter(|v| !v.is_null()) {
            Some(x) => {
                if x.get("kind").and_then(Value::as_str) == Some("gift") {
                    if let Some(d) = x.get("dealId").and_then(Value::as_str) {
                        given.insert(d.to_string());
                    }
                }
            }
            None => own.push((r.get(0), r.get::<_, i32>(1) as i64)),
        }
    }
    let deals = cart_deals(tx, &open, visitor.as_deref()).await?;
    let products: Vec<Uuid> = own.iter().map(|l| l.0).collect::<HashSet<_>>().into_iter().collect();
    let mut cols: HashMap<Uuid, Vec<String>> = HashMap::new();
    if !products.is_empty() {
        for r in tx.query("select product_id, collection_id from collection_product where product_id = any($1)", &[&products]).await? {
            cols.entry(r.get(0)).or_default().push(r.get::<_, Uuid>(1).to_string());
        }
    }
    let lines: Vec<PlanLine> = own
        .iter()
        .map(|(p, q)| PlanLine {
            id: Uuid::nil(),
            product: p.to_string(),
            quantity: *q,
            collections: cols.get(p).cloned().unwrap_or_default(),
            extra: None,
            list_price: 0,
            free_stock: None,
        })
        .collect();
    let own_refs: Vec<&PlanLine> = lines.iter().collect();
    let mut out = vec![];
    for (id, d) in &deals {
        if !d.live || given.contains(id) {
            continue;
        }
        let ids: HashSet<&str> = d.applies_to_ids.iter().map(String::as_str).collect();
        let scoped: Vec<&PlanLine> = lines
            .iter()
            .filter(|l| match d.applies_to.as_str() {
                "all" => true,
                "products" => ids.contains(l.product.as_str()),
                _ => l.collections.iter().any(|c| ids.contains(c.as_str())),
            })
            .collect();
        if scoped.is_empty() {
            continue;
        }
        let reached = reached_tier(&own_refs, d);
        // `max(0, ...tierGroupsOf(scoped, tiers, mode).map(g => g.items))`
        let items = if d.tiers.is_empty() {
            0
        } else if d.together {
            scoped.iter().map(|l| l.quantity).sum::<i64>().max(0)
        } else {
            let mut by: HashMap<&str, i64> = HashMap::new();
            for l in &scoped {
                *by.entry(l.product.as_str()).or_default() += l.quantity;
            }
            by.values().copied().max().unwrap_or(0).max(0)
        };
        if let Some(n) = next_gift_needed(d.gift.as_ref(), reached, items) {
            out.push(n);
        }
    }
    Ok(out)
}
