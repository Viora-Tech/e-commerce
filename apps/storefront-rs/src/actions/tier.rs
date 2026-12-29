//! A Quantity breaks tier into the cart (`addBreakAction`): `tierLines` and `addTierToCart`
//! (quantity-breaks/cart.ts, product-deal.ts) and `addDealExtras` (extras-cart.ts). The tier is
//! checked against the deal running now, its lines go in all or none (any refusal rolls the
//! transaction back), then the picked gift and ticked add-ons go in and the server prices them.
use super::cart::{self, CartErr, CartResult};
use super::db::WTx;
use super::deals;
use super::preorder::{self, Availability, ProductPre};
use super::NEW_ID;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::Value;
use std::collections::HashMap;
use uuid::Uuid;

/// `tierLines`: the lines to add, each variant once (first-seen order), or `DealChanged`.
pub async fn tier_lines(
    tx: &WTx<'_>,
    deal_id: Uuid,
    product_id: Uuid,
    lines: &[(Uuid, i64)],
    visitor: Option<&str>,
) -> CartResult<Vec<(Uuid, i64)>> {
    let apps: Option<Value> = tx.query("select apps from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    if !deals::app_installed(apps.as_ref(), "quantity-breaks") {
        return Err(CartErr::DealChanged);
    }
    // `productDeals`: switched-on deals covering the product, oldest first.
    let rows = tx
        .query(
            "select q.id, q.ab_test, d.starts_at, d.ends_at, d.tiers, d.applies_to, d.applies_to_ids \
             from quantity_break_deal q inner join discount d on d.id = q.discount_id \
             where d.status = 'active' order by q.created_at",
            &[],
        )
        .await?;
    if rows.is_empty() {
        return Err(CartErr::DealChanged);
    }
    let gift_card = tx.query("select is_gift_card from product where id = $1", &[&product_id]).await?;
    match gift_card.first() {
        Some(r) if !r.get::<_, bool>(0) => {}
        _ => return Err(CartErr::DealChanged),
    }
    let mut mine: Vec<String> = vec![product_id.to_string()];
    for r in tx.query("select collection_id from collection_product where product_id = $1", &[&product_id]).await? {
        mine.push(r.get::<_, Uuid>(0).to_string());
    }
    let now = Utc::now();
    // `liveDeal`: the first covering deal whose dates include now.
    let live = rows.iter().find(|r| {
        let applies_to: String = r.get(5);
        let ids: Option<Value> = r.get(6);
        let covers = applies_to == "all"
            || ids.as_ref().and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str().is_some_and(|x| mine.iter().any(|m| m == x))));
        let starts: Option<DateTime<Utc>> = r.get(2);
        let ends: Option<DateTime<Utc>> = r.get(3);
        covers && !ends.is_some_and(|e| e <= now) && !starts.is_some_and(|s| s > now)
    });
    let Some(live) = live else { return Err(CartErr::DealChanged) };
    if live.get::<_, Uuid>(0) != deal_id {
        return Err(CartErr::DealChanged);
    }
    // `visitorTiers`: version B's tiers under a running A/B test, none when B is "no deal".
    let test: Option<Value> = live.get(1);
    let tiers = if deals::deal_arm_b(test.as_ref(), visitor) {
        let b = test.as_ref().and_then(|t| t.get("b"));
        if b.and_then(|b| b.get("kind")).and_then(Value::as_str) == Some("none") {
            return Err(CartErr::DealChanged);
        }
        deals::tier_quantities(b.and_then(|b| b.get("tiers")))
    } else {
        deals::tier_quantities(live.get::<_, Option<Value>>(4).as_ref())
    };
    let mut wanted: Vec<(Uuid, i64)> = vec![];
    for &(v, q) in lines {
        if q < 1 {
            return Err(CartErr::DealChanged);
        }
        match wanted.iter_mut().find(|w| w.0 == v) {
            Some(w) => w.1 += q,
            None => wanted.push((v, q)),
        }
    }
    let count: i64 = wanted.iter().map(|w| w.1).sum();
    if !tiers.contains(&count) {
        return Err(CartErr::DealChanged);
    }
    let ids: Vec<Uuid> = wanted.iter().map(|w| w.0).collect();
    let own = tx.query("select id from variant where product_id = $1 and id = any($2)", &[&product_id, &ids]).await?;
    if own.len() != wanted.len() {
        return Err(CartErr::DealChanged);
    }
    Ok(wanted)
}

/// A cart line as `getCart` shows it (`CartLineView`, the fields read here and by the checkout
/// discount line).
pub struct LineView {
    pub id: Uuid,
    pub variant: Uuid,
    pub product: Uuid,
    pub extra: bool,
    pub quantity: i64,
    /// `linePaise`: quantity x unit price.
    pub line_paise: i64,
    pub preorder: bool,
    /// The variant's title (what `assertTierInStock` names).
    pub title: String,
    /// `productTitle`.
    pub product_title: String,
    pub available: i64,
}

/// `getCart` (re-price written first) → each line's quantity, title and `available`
/// (`lineAvailable` under the line's own campaign, capped by the cart limit's room).
async fn cart_view(tx: &WTx<'_>, cart_id: Uuid) -> Result<Vec<LineView>, AnyErr> {
    let Some(_) = cart::get_cart(tx, cart_id).await? else { return Ok(vec![]) };
    cart_lines_view(tx, cart_id).await
}

/// `getCart`'s lines as they stand (no re-price: the caller read the cart already), in the
/// order they were added (line ids are uuid v7).
pub async fn cart_lines_view(tx: &WTx<'_>, cart_id: Uuid) -> Result<Vec<LineView>, AnyErr> {
    let rows = tx
        .query(
            "select l.id, l.variant_id, l.deal_extra is not null, l.quantity, l.preorder, l.preorder_campaign_id, \
               p.id, v.title, v.track_inventory, p.is_gift_card, ss.on_hand, ss.reserved, hs.on_hand, hs.reserved, \
               v.preorder_override, p.preorder_enabled, p.preorder_limit, p.preorder_own, l.unit_price_paise, p.title \
             from cart_line l inner join variant v on v.id = l.variant_id inner join product p on p.id = v.product_id \
             left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
                        from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
             left join inventory_level hs on hs.variant_id = v.id and hs.id = ( \
                select il.id from inventory_level il join location lo on lo.id = il.location_id \
                where il.variant_id = v.id and il.fulfils_online order by lo.is_default desc, lo.priority, lo.id limit 1) \
             where l.cart_id = $1 order by l.id",
            &[&cart_id],
        )
        .await?;
    let campaigns = preorder::campaigns_by_ids(tx, &rows.iter().map(|r| r.get::<_, Option<Uuid>>(5)).collect::<Vec<_>>()).await?;
    let limit = if rows.is_empty() { None } else { Some(cart::store_cart_limit(tx).await?) };
    let mut out = vec![];
    for r in &rows {
        let id: Uuid = r.get(0);
        let product: Uuid = r.get(6);
        let gift_card: bool = r.get(9);
        let a = Availability {
            track: r.get(8),
            gift_card,
            on_hand: r.get::<_, Option<i32>>(10).map(i64::from),
            reserved: r.get::<_, Option<i32>>(11).map(i64::from),
            home_on_hand: r.get::<_, Option<i32>>(12).map(i64::from),
            home_reserved: r.get::<_, Option<i32>>(13).map(i64::from),
            over: r.get(14),
            pre: ProductPre {
                enabled: r.get(15),
                limit: r.get::<_, Option<i32>>(16).map(i64::from),
                own: r.get::<_, Option<Vec<String>>>(17).unwrap_or_default(),
            },
        };
        let campaign = preorder::active_of(&campaigns, r.get(5));
        let room = match &limit {
            Some(l) if !gift_card => {
                let others: i64 = rows
                    .iter()
                    .filter(|x| x.get::<_, Uuid>(6) == product && x.get::<_, Uuid>(0) != id)
                    .map(|x| x.get::<_, i32>(3) as i64)
                    .sum();
                l.room(&product.to_string(), others)
            }
            _ => None,
        };
        let avail = preorder::line_available(&a, campaign.as_ref());
        out.push(LineView {
            id,
            variant: r.get(1),
            product,
            extra: r.get(2),
            quantity: r.get::<_, i32>(3) as i64,
            line_paise: r.get::<_, i32>(3) as i64 * r.get::<_, i32>(18) as i64,
            preorder: r.get(4),
            title: r.get(7),
            product_title: r.get(19),
            available: room.map_or(avail, |m| avail.min(m)),
        });
    }
    Ok(out)
}

/// `addTierToCart` with `assertTierInStock`.
pub async fn add_tier_to_cart(tx: &WTx<'_>, cart_id: Uuid, lines: &[(Uuid, i64)], market: Option<Uuid>) -> CartResult<()> {
    let mut before: HashMap<Uuid, i64> = HashMap::new();
    for l in cart_view(tx, cart_id).await? {
        before.insert(l.variant, l.quantity);
    }
    for &(v, q) in lines {
        cart::add_to_cart(tx, cart_id, v, q, market).await?;
    }
    let now = cart_view(tx, cart_id).await?;
    for &(v, q) in lines {
        let line = now.iter().find(|x| x.variant == v && !x.extra);
        let had = before.get(&v).copied().unwrap_or(0);
        let held = line.map_or(0, |l| l.quantity);
        let title = line.map(|l| l.title.clone()).unwrap_or_default();
        if held < had + q {
            return Err(CartErr::TierOutOfStock { title, left: (held - had).max(0) });
        }
        if let Some(l) = line {
            if !l.preorder && held > l.available {
                return Err(CartErr::TierOutOfStock { title, left: (l.available - had).max(0) });
            }
        }
    }
    Ok(())
}

/// `addDealExtras`: the picked gift and ticked add-ons go in at the variant's price, then
/// `priceDealExtras` prices them or takes them out. Repeating it changes nothing.
pub async fn add_deal_extras(tx: &WTx<'_>, cart_id: Uuid, deal: Uuid, gift: Option<Uuid>, addons: &[Uuid]) -> Result<(), AnyErr> {
    let deal_s = deal.to_string();
    let mut ids: Vec<Uuid> = vec![];
    for id in gift.iter().chain(addons.iter()) {
        if !ids.contains(id) {
            ids.push(*id);
        }
    }
    if !ids.is_empty() {
        let found: HashMap<Uuid, Option<i32>> = tx
            .query("select id, price_paise from variant where id = any($1)", &[&ids])
            .await?
            .iter()
            .map(|r| (r.get(0), r.get(1)))
            .collect();
        let mine: Vec<(Uuid, Uuid, bool)> = tx
            .query("select id, variant_id, deal_extra from cart_line where cart_id = $1 and deal_extra is not null", &[&cart_id])
            .await?
            .iter()
            .filter_map(|r| {
                let x = deals::extra_of(r.get::<_, Option<Value>>(2).as_ref())?;
                (x.deal == deal_s).then(|| (r.get(0), r.get(1), x.gift))
            })
            .collect();
        if let Some(g) = gift {
            if let Some(Some(price)) = found.get(&g) {
                let old: Vec<Uuid> = mine.iter().filter(|m| m.2).map(|m| m.0).collect();
                if !old.is_empty() {
                    tx.execute("delete from cart_line where id = any($1)", &[&old]).await?;
                }
                let mark = serde_json::json!({ "dealId": deal_s, "kind": "gift" });
                tx.execute(
                    &format!(
                        "insert into cart_line (id, store_id, cart_id, variant_id, quantity, unit_price_paise, deal_extra) \
                         values ({NEW_ID}, $1, $2, $3, 1, $4, $5)"
                    ),
                    &[&tx.store, &cart_id, &g, price, &mark],
                )
                .await?;
                deals::save_pick(tx, cart_id, &deal_s, Some(&g.to_string()), false).await?;
            }
        }
        let had: Vec<Uuid> = mine.iter().filter(|m| !m.2).map(|m| m.1).collect();
        let mut seen: Vec<Uuid> = vec![];
        for id in addons {
            if seen.contains(id) {
                continue;
            }
            seen.push(*id);
            let Some(Some(price)) = found.get(id) else { continue };
            if had.contains(id) {
                continue;
            }
            let mark = serde_json::json!({ "dealId": deal_s, "kind": "addon" });
            tx.execute(
                &format!(
                    "insert into cart_line (id, store_id, cart_id, variant_id, quantity, unit_price_paise, deal_extra) \
                     values ({NEW_ID}, $1, $2, $3, 1, $4, $5)"
                ),
                &[&tx.store, &cart_id, id, price, &mark],
            )
            .await?;
        }
    }
    deals::price_deal_extras(tx, cart_id).await
}
