//! Pre-order rules a cart write reads: campaign terms (`campaignsByIds`, preorder/campaigns.ts),
//! `campaignApplies`, `resolvePreorderSettings` (only `enabled` and `limit`, all a cart write
//! needs), `lineAvailable` / `preorderCap` / `freeStock` (cart/cart-room.ts),
//! `preorderUnitPrice`, `campaignLineIsPreorder` and `mixedCartVerdict`.
//! The pure rules live in crates/commerce-rules (shared with worker-rs); this file runs their
//! queries in a cart write's transaction.
use super::db::WTx;
use crate::AnyErr;
use commerce_rules::preorder as rules;
pub use commerce_rules::preorder::{
    active_of, campaign_applies, line_available, mixed_cart_blocked, preorder_unit_price, settings, Availability, Campaign,
    MixedLine, ProductPre,
};
use serde_json::Value;
use std::collections::HashMap;
use uuid::Uuid;

/// `campaignsByIds`: every campaign named (paused ones too; callers decide).
pub async fn campaigns_by_ids(tx: &WTx<'_>, ids: &[Option<Uuid>]) -> Result<HashMap<Uuid, Campaign>, AnyErr> {
    let wanted = rules::wanted_ids(ids);
    let mut out = HashMap::new();
    if wanted.is_empty() {
        return Ok(out);
    }
    for r in tx.query(rules::CAMPAIGNS_BY_IDS, &[&wanted]).await? {
        let c = Campaign::from_row(&r);
        out.insert(c.id, c);
    }
    Ok(out)
}

/// `cartPrimaryMarketId`.
pub async fn primary_market(tx: &WTx<'_>) -> Result<Option<Uuid>, AnyErr> {
    Ok(tx.query("select id from market where is_primary = true", &[]).await?.first().map(|r| r.get(0)))
}

/// `applicableCampaign` (cart-room.ts).
pub async fn applicable_campaign(tx: &WTx<'_>, id: Option<Uuid>, market: Option<Uuid>) -> Result<Option<Campaign>, AnyErr> {
    let Some(id) = id else { return Ok(None) };
    let Some(c) = campaigns_by_ids(tx, &[Some(id)]).await?.remove(&id) else { return Ok(None) };
    let primary = if !c.market_ids.is_empty() && market.is_none() { primary_market(tx).await? } else { None };
    Ok(campaign_applies(&c, market, primary).then_some(c))
}

/// The stock columns of `sellableStock` + `homeSellingStock` for one variant.
const Q_AVAILABILITY: &str = "select v.track_inventory, p.is_gift_card, ss.on_hand, ss.reserved, hs.on_hand, hs.reserved, \
   v.preorder_override, p.preorder_enabled, p.preorder_limit, p.preorder_own \
 from variant v inner join product p on p.id = v.product_id \
 left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved \
            from inventory_level where fulfils_online = true group by variant_id) ss on ss.variant_id = v.id \
 left join inventory_level hs on hs.variant_id = v.id and hs.id = ( \
    select il.id from inventory_level il join location l on l.id = il.location_id \
    where il.variant_id = v.id and il.fulfils_online order by l.is_default desc, l.priority, l.id limit 1) \
 where v.id = $1";

pub async fn availability(tx: &WTx<'_>, variant: Uuid) -> Result<Option<Availability>, AnyErr> {
    let rows = tx.query(Q_AVAILABILITY, &[&variant]).await?;
    Ok(rows.first().map(|r| Availability {
        track: r.get(0),
        gift_card: r.get(1),
        on_hand: r.get::<_, Option<i32>>(2).map(i64::from),
        reserved: r.get::<_, Option<i32>>(3).map(i64::from),
        home_on_hand: r.get::<_, Option<i32>>(4).map(i64::from),
        home_reserved: r.get::<_, Option<i32>>(5).map(i64::from),
        over: r.get(6),
        pre: ProductPre {
            enabled: r.get(7),
            limit: r.get::<_, Option<i32>>(8).map(i64::from),
            own: r.get::<_, Option<Vec<String>>>(9).unwrap_or_default(),
        },
    }))
}

/// `preorderCap`: None when nothing caps the line here.
pub async fn preorder_cap(tx: &WTx<'_>, variant: Uuid, campaign: Option<&Campaign>) -> Result<Option<i64>, AnyErr> {
    let Some(r) = availability(tx, variant).await? else { return Ok(None) };
    if !r.track || r.gift_card {
        return Ok(None);
    }
    let (enabled, limit) = settings(&r.pre, r.over.as_ref(), campaign);
    if !enabled || limit.is_none() {
        return Ok(None);
    }
    Ok(Some(line_available(&r, campaign)))
}

/// `freeStock`: at the campaign's locations when it names some.
pub async fn free_stock(tx: &WTx<'_>, variant: Uuid, campaign: Option<&Campaign>) -> Result<i64, AnyErr> {
    if let Some(c) = campaign.filter(|c| !c.location_ids.is_empty()) {
        return available_at(tx, variant, &c.location_ids).await;
    }
    let rows = tx
        .query(
            "select sum(on_hand)::int, sum(reserved)::int from inventory_level where variant_id = $1 and fulfils_online = true",
            &[&variant],
        )
        .await?;
    let (on, res) = rows
        .first()
        .map(|r| (r.get::<_, Option<i32>>(0).unwrap_or(0) as i64, r.get::<_, Option<i32>>(1).unwrap_or(0) as i64))
        .unwrap_or((0, 0));
    Ok((on - res).max(0))
}

/// `availableAtLocations` for one variant (0 when it has no row there).
pub async fn available_at(tx: &WTx<'_>, variant: Uuid, locations: &[Uuid]) -> Result<i64, AnyErr> {
    let v = vec![variant];
    let rows = tx
        .query(
            "select coalesce(sum(on_hand - reserved), 0)::int from inventory_level \
             where variant_id = any($1) and location_id = any($2) and fulfils_online = true group by variant_id",
            &[&v, &locations],
        )
        .await?;
    Ok(rows.first().map(|r| (r.get::<_, i32>(0) as i64).max(0)).unwrap_or(0))
}

/// `mixedCartLines`: the cart's lines as the rule reads them.
pub async fn mixed_cart_lines(tx: &WTx<'_>, cart: Uuid) -> Result<Vec<MixedLine>, AnyErr> {
    Ok(tx
        .query(
            "select l.variant_id, l.preorder, p.is_gift_card, c.status, c.mixed_cart, c.name, c.content \
             from cart_line l inner join variant v on v.id = l.variant_id inner join product p on p.id = v.product_id \
             left join preorder_campaign c on c.id = l.preorder_campaign_id where l.cart_id = $1",
            &[&cart],
        )
        .await?
        .iter()
        .map(|r| {
            let preorder: bool = r.get(1);
            let status: Option<String> = r.get(3);
            let content: Option<Value> = r.get(6);
            MixedLine {
                variant: r.get(0),
                preorder,
                gift_card: r.get(2),
                mixed_cart: if preorder && status.as_deref() == Some("active") { r.get(4) } else { None },
                block_message: content.as_ref().and_then(|c| c.get("blockMessage")).and_then(Value::as_str).map(String::from),
                campaign_name: r.get(5),
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(preorder: bool, rule: Option<&str>) -> MixedLine {
        MixedLine {
            variant: Uuid::nil(),
            preorder,
            gift_card: false,
            mixed_cart: rule.map(String::from),
            block_message: Some("  Keep apart ".into()),
            campaign_name: Some("Drop".into()),
        }
    }

    #[test]
    fn mixed_cart_rules() {
        assert_eq!(mixed_cart_blocked(&[line(true, Some("block"))]), None);
        assert_eq!(
            mixed_cart_blocked(&[line(true, Some("block")), line(false, None)]),
            Some((Some("Keep apart".into()), Some("Drop".into())))
        );
        assert_eq!(mixed_cart_blocked(&[line(true, Some("together")), line(false, None)]), None);
        assert_eq!(mixed_cart_blocked(&[line(true, None), line(false, None)]), None);
    }

    #[test]
    fn settings_merge() {
        let p = ProductPre { enabled: true, limit: Some(5), own: vec![] };
        assert_eq!(settings(&p, None, None), (true, Some(5)));
        assert_eq!(settings(&p, Some(&serde_json::json!({ "enabled": false })), None), (false, Some(5)));
        assert_eq!(settings(&p, Some(&serde_json::json!({ "limit": null })), None), (true, Some(5)));
        assert_eq!(settings(&p, Some(&serde_json::json!({ "limit": 2 })), None), (true, Some(2)));
    }
}
