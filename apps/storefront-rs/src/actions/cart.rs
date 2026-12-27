//! Cart writes, as packages/core/src/cart/cart.ts does them: `createCart`, `getCart`'s re-price
//! (`repriceCartLines`, cart/reprice.ts: written back like Next does on every read of an open
//! cart), `addToCart` and `setLineQuantity`, plus `setCartDiscountCode(null)`.
//! Each runs inside the caller's write transaction; a refusal is an `Err`, so the caller rolls
//! the whole transaction back exactly like a throw inside `inStore`.
use super::db::WTx;
use super::deals::{self, extra_of};
use super::preorder::{self, Campaign, MixedLine, ProductPre};
use super::NEW_ID;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::Value;
use std::fmt;
use uuid::Uuid;

/// The errors `addToCart` throws for the shopper (packages/core/src/errors.ts), and the rest.
#[derive(Debug)]
pub enum CartErr {
    CartNotOpen,
    VariantNotFound,
    VariantHidden,
    NotSoldInMarket,
    NotLaunchedYet,
    PriceNotSet,
    OutOfStock,
    PreorderLimitReached,
    PreorderMixedCart { message: Option<String> },
    CartLimitExceeded { title: String, max: i64 },
    /// Quantity breaks (quantity-breaks/cart.ts): the tier is no longer on offer as shown.
    DealChanged,
    /// Not enough of one variant for the tier.
    TierOutOfStock { title: String, left: i64 },
    /// Anything else (database, not ported): never shown to the shopper in its own words.
    Other(AnyErr),
}

impl fmt::Display for CartErr {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CartErr::Other(e) => write!(f, "{e}"),
            other => write!(f, "{other:?}"),
        }
    }
}

impl From<AnyErr> for CartErr {
    fn from(e: AnyErr) -> Self {
        CartErr::Other(e)
    }
}

impl From<tokio_postgres::Error> for CartErr {
    fn from(e: tokio_postgres::Error) -> Self {
        CartErr::Other(Box::new(e))
    }
}

pub type CartResult<T> = Result<T, CartErr>;

/// `createCart` (+ `setCartAttribution` / `setCartVisitor` when the shopper has them).
pub async fn create_cart(tx: &WTx<'_>, visitor: Option<&str>) -> Result<Uuid, AnyErr> {
    let rows = tx
        .query(&format!("insert into cart (id, store_id, visitor_id) values ({NEW_ID}, $1, $2) returning id"), &[&tx.store, &visitor])
        .await?;
    Ok(rows.first().ok_or("cart insert returned nothing")?.get(0))
}

/// The head of a cart: status and market.
pub struct Head {
    pub status: String,
    pub market: Option<Uuid>,
}

pub async fn head(tx: &WTx<'_>, cart: Uuid) -> Result<Option<Head>, AnyErr> {
    Ok(tx
        .query("select status, market_id from cart where id = $1", &[&cart])
        .await?
        .first()
        .map(|r| Head { status: r.get(0), market: r.get(1) }))
}

/// `getCart`'s count and subtotal (after its re-price of an open cart), what `/cart.js` reads.
pub struct Summary {
    pub status: String,
    pub item_count: i64,
    pub subtotal: i64,
}

/// `getCart` as far as `cartCountAction` and the write paths need it: re-prices an open cart
/// (written), then counts. None when the cart does not exist.
pub async fn get_cart(tx: &WTx<'_>, cart: Uuid) -> Result<Option<Summary>, AnyErr> {
    let Some(h) = head(tx, cart).await? else { return Ok(None) };
    if h.status == "open" {
        reprice(tx, cart).await?;
    }
    let r = tx
        .query(
            "select coalesce(sum(l.quantity), 0)::bigint, coalesce(sum(l.quantity::bigint * l.unit_price_paise), 0)::bigint \
             from cart_line l inner join variant v on v.id = l.variant_id inner join product p on p.id = v.product_id \
             where l.cart_id = $1",
            &[&cart],
        )
        .await?;
    let r = r.first().ok_or("no sum")?;
    Ok(Some(Summary { status: h.status, item_count: r.get(0), subtotal: r.get(1) }))
}

/// `repriceCartLines`: plain lines to the variant's price, campaign lines to the campaign's
/// terms now, deal gifts and add-ons to what their deal gives now.
pub async fn reprice(tx: &WTx<'_>, cart: Uuid) -> Result<(), AnyErr> {
    tx.execute(
        "update cart_line set unit_price_paise = v.price_paise, \
           sale_ended_from_paise = case when v.price_paise > coalesce(cart_line.sale_ended_from_paise, cart_line.unit_price_paise) \
             then coalesce(cart_line.sale_ended_from_paise, cart_line.unit_price_paise) end \
         from variant v inner join product p on p.id = v.product_id \
         where cart_line.cart_id = $1 and v.id = cart_line.variant_id and cart_line.preorder_campaign_id is null \
           and p.preorder_campaign_id is null and cart_line.deal_extra is null and v.price_paise is not null \
           and cart_line.unit_price_paise <> v.price_paise",
        &[&cart],
    )
    .await?;
    reprice_campaign_lines(tx, cart).await?;
    deals::price_deal_extras(tx, cart).await
}

/// `repriceCampaignLines` with `campaignLinesNow` / `cartLineTerms` (preorder/cart-line-terms.ts).
async fn reprice_campaign_lines(tx: &WTx<'_>, cart: Uuid) -> Result<(), AnyErr> {
    let rows = tx
        .query(
            "select l.id, c.market_id, l.variant_id, l.quantity, l.unit_price_paise, l.sale_ended_from_paise, l.preorder, \
               l.preorder_campaign_id, p.preorder_campaign_id, v.price_paise, v.track_inventory, p.is_gift_card, \
               ss.on_hand, ss.reserved, v.preorder_override, p.preorder_own, p.preorder_enabled, p.preorder_limit \
             from cart_line l inner join cart c on c.id = l.cart_id inner join variant v on v.id = l.variant_id \
             inner join product p on p.id = v.product_id \
             left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
                        from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
             where l.cart_id = $1 and v.price_paise is not null \
               and (l.preorder_campaign_id is not null or p.preorder_campaign_id is not null) and l.deal_extra is null",
            &[&cart],
        )
        .await?;
    if rows.is_empty() {
        return Ok(());
    }
    let market: Option<Uuid> = rows[0].get(1);
    let campaigns = preorder::campaigns_by_ids(tx, &rows.iter().map(|r| r.get::<_, Option<Uuid>>(8)).collect::<Vec<_>>()).await?;
    let primary = if market.is_none() && campaigns.values().any(|c| !c.market_ids.is_empty()) {
        preorder::primary_market(tx).await?
    } else {
        None
    };
    for r in &rows {
        let id: Uuid = r.get(0);
        let variant: Uuid = r.get(2);
        let quantity = r.get::<_, i32>(3) as i64;
        let unit = r.get::<_, i32>(4) as i64;
        let sale_ended: Option<i64> = r.get::<_, Option<i32>>(5).map(i64::from);
        let line_preorder: bool = r.get(6);
        let line_campaign: Option<Uuid> = r.get(7);
        let product_campaign: Option<Uuid> = r.get(8);
        let price: Option<i64> = r.get::<_, Option<i32>>(9).map(i64::from);
        let tracked = r.get::<_, bool>(10) && !r.get::<_, bool>(11);
        let on_hand = r.get::<_, Option<i32>>(12).unwrap_or(0) as i64;
        let reserved = r.get::<_, Option<i32>>(13).unwrap_or(0) as i64;
        let over: Option<Value> = r.get(14);
        let pre = ProductPre {
            own: r.get::<_, Option<Vec<String>>>(15).unwrap_or_default(),
            enabled: r.get(16),
            limit: r.get::<_, Option<i32>>(17).map(i64::from),
        };
        let campaign: Option<&Campaign> =
            product_campaign.and_then(|c| campaigns.get(&c)).filter(|c| preorder::campaign_applies(c, market, primary));
        let free = match campaign {
            Some(c) if !c.location_ids.is_empty() => Some(preorder::available_at(tx, variant, &c.location_ids).await?),
            _ => None,
        };
        let (enabled, _) = preorder::settings(&pre, over.as_ref(), campaign);
        // `cartLineTerms`
        let (applies, terms_unit) = match campaign {
            Some(c) if enabled => {
                let available = free.unwrap_or((on_hand - reserved).max(0));
                let sold_out = tracked && available < quantity;
                let is_pre = line_preorder || (sold_out && c.sold_out_in_cart == "preorder");
                let list = price.unwrap_or(unit);
                (true, if is_pre { preorder::preorder_unit_price(list, c) } else { list })
            }
            _ => (
                false,
                match (line_campaign, price) {
                    (Some(_), Some(p)) => p.max(sale_ended.unwrap_or(unit)),
                    _ => unit,
                },
            ),
        };
        let now = if applies || line_campaign.is_some() { Some(terms_unit) } else { price };
        let Some(now) = now else { continue };
        if now == unit {
            continue;
        }
        let added = sale_ended.unwrap_or(unit);
        let ended: Option<i32> = (now > added).then_some(added as i32);
        tx.execute(
            "update cart_line set unit_price_paise = $2, sale_ended_from_paise = $3 where id = $1 and unit_price_paise = $4",
            &[&id, &(now as i32), &ended, &(unit as i32)],
        )
        .await?;
    }
    Ok(())
}

/// Settings → Checkout → Cart limit (`parseCheckoutSettings(preferences).cartLimit`):
/// (most per product, per-product overrides; the last override of a product wins).
/// Gap: Next falls back to no limit when any OTHER checkout setting is invalid (the whole
/// schema fails); here only the cart limit's own shape is checked.
pub struct CartLimit {
    max_per_product: i64,
    overrides: Vec<(String, i64)>,
}

impl CartLimit {
    fn none() -> Self {
        CartLimit { max_per_product: 0, overrides: vec![] }
    }

    /// `productCartLimit`.
    pub fn product(&self, product: &str) -> Option<i64> {
        if let Some((_, max)) = self.overrides.iter().rev().find(|(p, _)| p == product) {
            return Some(*max);
        }
        (self.max_per_product > 0).then_some(self.max_per_product)
    }

    /// `lineRoom`.
    pub fn room(&self, product: &str, others: i64) -> Option<i64> {
        self.product(product).map(|m| (m - others).max(0))
    }
}

fn int_in(v: &Value, lo: i64, hi: i64) -> Option<i64> {
    let f = v.as_f64()?;
    (f.fract() == 0.0 && f >= lo as f64 && f <= hi as f64).then_some(f as i64)
}

fn parse_cart_limit(prefs: Option<&Value>) -> CartLimit {
    let Some(raw) = prefs.and_then(|p| p.get("checkout")).and_then(|c| c.get("cartLimit")) else { return CartLimit::none() };
    if raw.is_null() {
        return CartLimit::none();
    }
    let Some(obj) = raw.as_object() else { return CartLimit::none() };
    let max = match obj.get("maxPerProduct") {
        None => 0,
        Some(v) => match int_in(v, 0, 9999) {
            Some(m) => m,
            None => return CartLimit::none(),
        },
    };
    let mut overrides = vec![];
    match obj.get("overrides") {
        None => {}
        Some(Value::Array(rows)) => {
            if rows.len() > 500 {
                return CartLimit::none();
            }
            for r in rows {
                let (Some(p), Some(m)) = (r.get("productId").and_then(Value::as_str), r.get("max").and_then(|m| int_in(m, 1, 9999)))
                else {
                    return CartLimit::none();
                };
                if Uuid::parse_str(p).is_err() {
                    return CartLimit::none();
                }
                overrides.push((p.to_string(), m));
            }
        }
        Some(_) => return CartLimit::none(),
    }
    CartLimit { max_per_product: max, overrides }
}

/// `storeCartLimit`.
pub async fn store_cart_limit(tx: &WTx<'_>) -> Result<CartLimit, AnyErr> {
    let rows = tx.query("select preferences from store where id = $1", &[&tx.store]).await?;
    Ok(parse_cart_limit(rows.first().and_then(|r| r.get::<_, Option<Value>>(0)).as_ref()))
}

/// `limitRoom`: units this variant's line may hold under the cart limit; None without one.
async fn limit_room(tx: &WTx<'_>, cart: Uuid, product: Uuid, variant: Uuid, gift_card: bool) -> Result<Option<i64>, AnyErr> {
    if gift_card {
        return Ok(None);
    }
    let limit = store_cart_limit(tx).await?;
    let p = product.to_string();
    if limit.product(&p).is_none() {
        return Ok(None);
    }
    let rows = tx
        .query(
            "select coalesce(sum(l.quantity), 0)::bigint from cart_line l inner join variant v on v.id = l.variant_id \
             where l.cart_id = $1 and v.product_id = $2 and l.variant_id <> $3",
            &[&cart, &product, &variant],
        )
        .await?;
    let others: i64 = rows.first().map(|r| r.get(0)).unwrap_or(0);
    Ok(limit.room(&p, others))
}

/// `unsoldInMarket` for one product: the market's active "chosen" catalog leaves it out.
async fn unsold_in_market(tx: &WTx<'_>, market: Option<Uuid>, product: Uuid) -> Result<bool, AnyErr> {
    let Some(market) = market else { return Ok(false) };
    let rows = tx
        .query(
            "select c.id from market m inner join catalog c on c.id = m.catalog_id \
             where m.id = $1 and c.status = 'active' and c.scope = 'chosen'",
            &[&market],
        )
        .await?;
    let Some(catalog) = rows.first().map(|r| r.get::<_, Uuid>(0)) else { return Ok(false) };
    let sold = tx
        .query(
            "select 1 from product p where p.id = $1 and p.id in ( \
               select cp.product_id from catalog_product cp where cp.catalog_id = $2 \
               union select col.product_id from catalog_collection cc join collection_product col on col.collection_id = cc.collection_id \
               where cc.catalog_id = $2)",
            &[&product, &catalog],
        )
        .await?;
    Ok(sold.is_empty())
}

/// `addToCart`: answers how many units went in (0 when the line already holds the most it may).
pub async fn add_to_cart(tx: &WTx<'_>, cart: Uuid, variant: Uuid, quantity: i64, market_opt: Option<Uuid>) -> CartResult<i64> {
    let Some(h) = head(tx, cart).await? else { return Err(CartErr::CartNotOpen) };
    if h.status != "open" {
        return Err(CartErr::CartNotOpen);
    }
    let market = market_opt.or(h.market);
    let rows = tx
        .query(
            "select v.hidden_on_store, v.price_paise, v.track_inventory, v.preorder_override, p.id, p.title, p.is_gift_card, \
               p.launch_at, p.preorder_campaign_id, p.preorder_enabled, p.preorder_limit, p.preorder_own \
             from variant v inner join product p on p.id = v.product_id where v.id = $1",
            &[&variant],
        )
        .await?;
    let Some(r) = rows.first() else { return Err(CartErr::VariantNotFound) };
    let hidden: bool = r.get(0);
    let list: Option<i64> = r.get::<_, Option<i32>>(1).map(i64::from);
    let track: bool = r.get(2);
    let over: Option<Value> = r.get(3);
    let product: Uuid = r.get(4);
    let title: String = r.get(5);
    let gift_card: bool = r.get(6);
    let launch: Option<DateTime<Utc>> = r.get(7);
    let product_campaign: Option<Uuid> = r.get(8);
    let pre = ProductPre {
        enabled: r.get(9),
        limit: r.get::<_, Option<i32>>(10).map(i64::from),
        own: r.get::<_, Option<Vec<String>>>(11).unwrap_or_default(),
    };
    if hidden {
        return Err(CartErr::VariantHidden);
    }
    if unsold_in_market(tx, market, product).await? {
        return Err(CartErr::NotSoldInMarket);
    }
    if let Some(m) = market_opt.filter(|m| Some(*m) != h.market) {
        tx.execute("update cart set market_id = $2 where id = $1", &[&cart, &m]).await?;
    }
    if launch.is_some_and(|l| Utc::now() < l) {
        return Err(CartErr::NotLaunchedYet);
    }
    let Some(list) = list else { return Err(CartErr::PriceNotSet) };
    let existing = tx
        .query(
            "select id, quantity from cart_line where cart_id = $1 and variant_id = $2 and deal_extra is null limit 1",
            &[&cart, &variant],
        )
        .await?
        .first()
        .map(|r| (r.get::<_, Uuid>(0), r.get::<_, i32>(1) as i64));
    let wanted = existing.map(|e| e.1).unwrap_or(0) + quantity;
    let campaign = preorder::applicable_campaign(tx, product_campaign, market).await?;
    let (enabled, _) = preorder::settings(&pre, over.as_ref(), campaign.as_ref());
    let tracked = track && !gift_card;
    let is_pre = match (&campaign, enabled) {
        (Some(c), true) => {
            let available = if tracked { preorder::free_stock(tx, variant, Some(c)).await? } else { 0 };
            tracked && available < wanted
        }
        _ => enabled,
    };
    if !enabled && tracked && preorder::free_stock(tx, variant, None).await? < 1 {
        return Err(CartErr::OutOfStock);
    }
    // `checkMixedCart`
    let mut lines: Vec<MixedLine> = preorder::mixed_cart_lines(tx, cart).await?.into_iter().filter(|l| l.variant != variant).collect();
    lines.push(MixedLine {
        variant,
        preorder: is_pre,
        gift_card,
        mixed_cart: if is_pre { campaign.as_ref().map(|c| c.mixed_cart.clone()) } else { None },
        block_message: campaign.as_ref().and_then(|c| c.block_message.clone()),
        campaign_name: campaign.as_ref().map(|c| c.name.clone()),
    });
    if let Some((message, _)) = preorder::mixed_cart_blocked(&lines) {
        return Err(CartErr::PreorderMixedCart { message });
    }
    let unit = match &campaign {
        Some(c) if is_pre => preorder::preorder_unit_price(list, c),
        _ => list,
    };
    let campaign_id = campaign.as_ref().map(|c| c.id);
    let cap = if enabled { preorder::preorder_cap(tx, variant, campaign.as_ref()).await? } else { None };
    let capped = cap.map_or(wanted, |c| wanted.min(c));
    let room = limit_room(tx, cart, product, variant, gift_card).await?;
    let next = room.map_or(capped, |r| capped.min(r));
    if room.is_some_and(|r| r < 1) && existing.is_none() {
        let max = store_cart_limit(tx).await?.product(&product.to_string()).unwrap_or(0);
        return Err(CartErr::CartLimitExceeded { title, max });
    }
    if let Some((id, had)) = existing {
        let held = had.max(next);
        tx.execute(
            "update cart_line set quantity = $2, unit_price_paise = $3, sale_ended_from_paise = null, preorder = $4, \
               preorder_campaign_id = $5 where id = $1",
            &[&id, &(held as i32), &(unit as i32), &is_pre, &campaign_id],
        )
        .await?;
        return Ok(held - had);
    }
    if next < 1 {
        return Err(CartErr::PreorderLimitReached);
    }
    tx.execute(
        &format!(
            "insert into cart_line (id, store_id, cart_id, variant_id, quantity, unit_price_paise, preorder, preorder_campaign_id) \
             values ({NEW_ID}, $1, $2, $3, $4, $5, $6, $7)"
        ),
        &[&tx.store, &cart, &variant, &(next as i32), &(unit as i32), &is_pre, &campaign_id],
    )
    .await?;
    Ok(next)
}

/// `setLineQuantity`.
pub async fn set_line_quantity(tx: &WTx<'_>, cart: Uuid, line: Uuid, quantity: i64) -> Result<(), AnyErr> {
    let mark = tx.query("select deal_extra from cart_line where id = $1 and cart_id = $2", &[&line, &cart]).await?;
    let extra = mark.first().and_then(|r| extra_of(r.get::<_, Option<Value>>(0).as_ref()));
    if let Some(x) = extra {
        // A gift or add-on keeps the deal's quantity; it may only be removed, and a removed
        // gift stays away.
        if quantity > 0 {
            return Ok(());
        }
        tx.execute("delete from cart_line where id = $1 and cart_id = $2", &[&line, &cart]).await?;
        if x.gift {
            deals::forget_deal_gift(tx, cart, &x.deal).await?;
        }
        return Ok(());
    }
    if quantity <= 0 {
        tx.execute("delete from cart_line where id = $1 and cart_id = $2", &[&line, &cart]).await?;
        return Ok(());
    }
    let rows = tx
        .query(
            "select l.variant_id, l.preorder, l.preorder_campaign_id, v.product_id, p.is_gift_card \
             from cart_line l inner join variant v on v.id = l.variant_id inner join product p on p.id = v.product_id \
             where l.id = $1 and l.cart_id = $2",
            &[&line, &cart],
        )
        .await?;
    let Some(r) = rows.first() else { return Ok(()) };
    let variant: Uuid = r.get(0);
    let is_pre: bool = r.get(1);
    let campaign_id: Option<Uuid> = r.get(2);
    let product: Uuid = r.get(3);
    let gift_card: bool = r.get(4);
    let campaign = preorder::active_of(&preorder::campaigns_by_ids(tx, &[campaign_id]).await?, campaign_id);
    let cap = if is_pre { preorder::preorder_cap(tx, variant, campaign.as_ref()).await? } else { None };
    let room = limit_room(tx, cart, product, variant, gift_card).await?;
    let most = match (cap, room) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };
    let q = most.map_or(quantity, |m| quantity.min(m).max(1));
    tx.execute("update cart_line set quantity = $3 where id = $1 and cart_id = $2", &[&line, &cart, &(q as i32)]).await?;
    Ok(())
}

/// `setCartDiscountCode(ctx, cartId, null)`: the code comes off.
pub async fn clear_discount_code(tx: &WTx<'_>, cart: Uuid) -> Result<(), AnyErr> {
    tx.execute("update cart set discount_code = null where id = $1", &[&cart]).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn cart_limit_parse() {
        let p = "0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a0b";
        let l = parse_cart_limit(Some(&json!({ "checkout": { "cartLimit": { "maxPerProduct": 3 } } })));
        assert_eq!(l.product(p), Some(3));
        assert_eq!(l.room(p, 2), Some(1));
        assert_eq!(l.room(p, 5), Some(0));
        let l = parse_cart_limit(Some(&json!({ "checkout": { "cartLimit": { "maxPerProduct": 3, "overrides": [
            { "productId": p, "max": 1 }, { "productId": p, "max": 7 } ] } } })));
        assert_eq!(l.product(p), Some(7));
        assert_eq!(parse_cart_limit(Some(&json!({ "checkout": { "cartLimit": { "maxPerProduct": -1 } } }))).product(p), None);
        assert_eq!(parse_cart_limit(None).product(p), None);
    }
}
