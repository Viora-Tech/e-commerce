//! Writes, apps group 2: making, taking off and deleting Cart drawer carts, deleting a Cart drawer
//! discount, and the apps' plain deletes (an affiliate, a blocklist entry, loyalty rules, rewards,
//! tiers and campaigns, reviews and questions, a quantity-break deal, a warranty rule).
//!
//! Every path here only touches the store's own rows. Making a cart live (Activate), copying one,
//! saving the editor's draft and starting a test parse the whole drawer config (refines and
//! the HTML cleaner) or write the drawer's discounts, so they stay on TS; so does deleting the
//! main cart when another cart must take over its offers.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_apps1::{cart_required, drawer_roles, mark_summaries_stale, ok_true, precondition, require, reviews_required, uuids, CART_MANAGER};
use super::kit_writes_d::uid_at;
use super::kit_writes_f::not_found;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

async fn count(ctx: &Ctx<'_>, sql: &str, id: &Uuid) -> R<i64> {
    let row = query_one_c(ctx, sql, &[id]).await?;
    Ok(row.get::<_, i64>(0))
}

// ---- Cart drawer carts ------------------------------------------------------------------------

const MAX_CARTS: i64 = 20;
/// `CART_UPSELL_MANAGER`: the drawer's own reward and upsell discounts.
const DRAWER_MANAGER: &str = "cart-upsell";

/// `cartUpsell.createCart` (`createDrawerCart`): the default config (or a layout of it); the
/// store's first cart becomes its main cart.
pub async fn cu_create_cart(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cu_create_cart"), &i)?;
    cart_required(ctx).await?;
    // rust-api-ok: count(*) is one row (the store's carts, RLS-scoped)
    let all = query_one_c(ctx, r#"select count(*) from "cart_drawer""#, &[]).await?.get::<_, i64>(0);
    if all >= MAX_CARTS {
        return Err(precondition("Delete a cart to make room"));
    }
    let (a, _) = drawer_roles(ctx).await?;
    let layout = s_at(&input, "layout").unwrap_or("none");
    let draft: Value = konst!("cart_drawer_defaults").get(layout).cloned().ok_or_else(|| back("layout"))?;
    let name = s_at(&input, "name").unwrap_or_default().to_string();
    if name.is_empty() || name.encode_utf16().count() > 60 {
        return Err(back("cart name"));
    }
    let role: Option<&str> = if a.is_some() { None } else { Some("a") };
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "cart_drawer" ("id", "store_id", "name", "draft", "role") values ({NEW_ID_SQL}, $1, $2, $3, $4) returning "id""#),
        &[&ctx.scope.member.store_id, &name, &draft, &role],
    )
    .await?;
    let out = V::obj().set("id", row.get::<_, Uuid>(0).to_string()).build();
    record_change(ctx, "cartUpsell.createCart", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.deactivateCart`: the test's cart ends the test; the main cart also comes off the
/// store (its reward and upsell discounts switched off).
pub async fn cu_deactivate_cart(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    cart_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let role: Option<Option<String>> = query_opt_c(ctx, r#"select "role" from "cart_drawer" where "cart_drawer"."id" = $1"#, &[&id]).await?.map(|r| r.get(0));
    if let Some(Some(role)) = role {
        if role == "a" || role == "b" {
            // endVersionB(ctx, false)
            if let (Some(_), Some(b)) = drawer_roles(ctx).await? {
                exec_c(ctx, r#"update "cart_drawer" set "role" = null, "live" = null, "traffic_percent" = null, "updated_at" = $1 where "cart_drawer"."id" = $2"#, &[&now(), &b]).await?;
            }
        }
        if role == "a" {
            // unpublishCartDrawer(ctx, 'a')
            let (a, b) = drawer_roles(ctx).await?;
            if let Some(a) = a {
                let on: Vec<Uuid> = query_c(ctx, r#"select "id" from "discount" where ("discount"."managed_by" = $1 and "discount"."status" = 'active')"#, &[&DRAWER_MANAGER])
                    .await?
                    .iter()
                    .map(|r| r.get(0))
                    .collect();
                for d in on {
                    exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&now(), &d]).await?;
                }
                exec_c(ctx, r#"update "cart_drawer" set "live" = null, "updated_at" = $1 where "cart_drawer"."id" = $2"#, &[&now(), &a]).await?;
            }
            if let Some(b) = b {
                exec_c(ctx, r#"update "cart_drawer" set "live" = null, "updated_at" = $1 where "cart_drawer"."id" = $2"#, &[&now(), &b]).await?;
            }
        }
    }
    let out = ok_true();
    record_change(ctx, "cartUpsell.deactivateCart", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.deleteCart`: a draft cart, or the main cart once it is off the store and no other
/// cart has to take over (that move merges the drawer configs: TS).
pub async fn cu_delete_cart(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    cart_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    if let Some(row) = query_opt_c(ctx, r#"select "role", "live" is not null from "cart_drawer" where "cart_drawer"."id" = $1"#, &[&id]).await? {
        let role: Option<String> = row.get(0);
        let live: bool = row.get(1);
        if role.as_deref() == Some("b") || (role.as_deref() == Some("a") && live) {
            return Err(precondition("Take this cart off the store before deleting it"));
        }
        if role.as_deref() == Some("a") {
            let other = query_opt_c(
                ctx,
                r#"select "id" from "cart_drawer" where ("cart_drawer"."store_id" = $1 and "cart_drawer"."id" <> $2) limit 1"#,
                &[&ctx.scope.member.store_id, &id],
            )
            .await?;
            if other.is_some() {
                return Err(back("another cart takes over the main role (merges configs: TS)"));
            }
        }
        exec_c(ctx, r#"delete from "cart_drawer" where "cart_drawer"."id" = $1"#, &[&id]).await?;
    }
    let out = ok_true();
    record_change(ctx, "cartUpsell.deleteCart", &i, &out).await;
    Ok(out)
}

/// `cartUpsell.deleteDiscount` (`deleteAppDiscount`): an app discount used on orders is switched
/// off instead (still the app's); not the app's: nothing happens.
pub async fn cu_delete_discount(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    cart_required(ctx).await?;
    let id = uid_at(&input, "id")?;
    let mine = query_opt_c(ctx, r#"select "id" from "discount" where ("discount"."id" = $1 and "discount"."managed_by" = $2)"#, &[&id, &CART_MANAGER]).await?;
    let outcome = if mine.is_none() {
        "deleted"
    } else if count(ctx, r#"select count(*) from "discount_usage" where "discount_usage"."discount_id" = $1"#, &id).await? > 0 {
        exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&now(), &id]).await?;
        "disabled"
    } else {
        exec_c(ctx, r#"delete from "discount" where "discount"."id" = $1"#, &[&id]).await?;
        "deleted"
    };
    let out = V::obj().set("outcome", outcome).build();
    record_change(ctx, "cartUpsell.deleteDiscount", &i, &out).await;
    Ok(out)
}

// ---- Affiliates -------------------------------------------------------------------------------

/// `affiliates.remove` (`removeAffiliate`): refused once they earned or were paid.
pub async fn aff_remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let Some(row) = query_opt_c(ctx, r#"select "discount_id" from "affiliate" where "affiliate"."id" = $1"#, &[&id]).await? else {
        return Err(not_found("Affiliate not found"));
    };
    let earned = count(ctx, r#"select count(*) from "affiliate_commission" where "affiliate_commission"."affiliate_id" = $1"#, &id).await?;
    let paid = count(ctx, r#"select count(*) from "affiliate_payout" where "affiliate_payout"."affiliate_id" = $1"#, &id).await?;
    if earned > 0 || paid > 0 {
        return Err(precondition("This affiliate has commissions, so they can only be paused"));
    }
    if let Some(d) = row.get::<_, Option<Uuid>>(0) {
        exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&now(), &d]).await?;
    }
    exec_c(ctx, r#"delete from "affiliate" where "affiliate"."id" = $1"#, &[&id]).await?;
    let out = ok_true();
    record_change(ctx, "affiliates.remove", &i, &out).await;
    Ok(out)
}

/// `affiliates.blocklist.remove`.
pub async fn aff_blocklist_remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    exec_c(ctx, r#"delete from "affiliate_blocklist" where "affiliate_blocklist"."id" = $1"#, &[&id]).await?;
    let out = ok_true();
    record_change(ctx, "affiliates.blocklist.remove", &i, &out).await;
    Ok(out)
}

// ---- Loyalty ----------------------------------------------------------------------------------

fn loyalty_not_found(msg: &str) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg).with_data(json!({ "reason": "not_found" })))
}

async fn loyalty_delete(ctx: &Ctx<'_>, i: In, path: &str, sql: &str, missing: &str) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    super::kit_batch3::loyalty_installed(ctx).await?;
    let id = uid_at(&input, "id")?;
    if path == "loyalty.tiers.remove" {
        exec_c(ctx, r#"update "loyalty_member" set "tier_id" = null, "tier_checked_day" = null where "loyalty_member"."tier_id" = $1"#, &[&id]).await?;
    }
    if query_opt_c(ctx, sql, &[&id]).await?.is_none() {
        return Err(loyalty_not_found(missing));
    }
    let out = V::obj().set("ok", true).build();
    record_change(ctx, path, &i, &out).await;
    Ok(out)
}

/// `loyalty.rules.remove`.
pub async fn loyalty_rule_remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    loyalty_delete(ctx, i, "loyalty.rules.remove", r#"delete from "loyalty_earn_rule" where "loyalty_earn_rule"."id" = $1 returning "id""#, "Rule not found").await
}

/// `loyalty.campaigns.remove`.
pub async fn loyalty_campaign_remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    loyalty_delete(ctx, i, "loyalty.campaigns.remove", r#"delete from "loyalty_campaign" where "loyalty_campaign"."id" = $1 returning "id""#, "Campaign not found").await
}

/// `loyalty.tiers.remove`: its members have no tier until the next recalculation.
pub async fn loyalty_tier_remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    loyalty_delete(ctx, i, "loyalty.tiers.remove", r#"delete from "loyalty_tier" where "loyalty_tier"."id" = $1 returning "id""#, "Tier not found").await
}

/// `loyalty.rewards.remove` (`deleteReward`): one already redeemed is switched off instead.
pub async fn loyalty_reward_remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    super::kit_batch3::loyalty_installed(ctx).await?;
    let id = uid_at(&input, "id")?;
    let used = count(ctx, r#"select count(*) from "loyalty_redemption" where "loyalty_redemption"."reward_id" = $1"#, &id).await?;
    let result = if used > 0 {
        if query_opt_c(ctx, r#"update "loyalty_reward" set "active" = false, "updated_at" = $1 where "loyalty_reward"."id" = $2 returning "id""#, &[&now(), &id]).await?.is_none() {
            return Err(loyalty_not_found("Reward not found"));
        }
        "deactivated"
    } else {
        if query_opt_c(ctx, r#"delete from "loyalty_reward" where "loyalty_reward"."id" = $1 returning "id""#, &[&id]).await?.is_none() {
            return Err(loyalty_not_found("Reward not found"));
        }
        "deleted"
    };
    let out = V::obj().set("result", result).build();
    record_change(ctx, "loyalty.rewards.remove", &i, &out).await;
    Ok(out)
}

// ---- Reviews ----------------------------------------------------------------------------------

/// `reviews.delete`: the products' summaries marked stale.
pub async fn rev_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_ids"), &i)?;
    reviews_required(ctx).await?;
    let ids = uuids(&input, "ids")?;
    let rows = query_c(ctx, r#"delete from "review" where "review"."id" = any($1) returning "store_id", "product_id""#, &[&ids]).await?;
    if let Some(first) = rows.first() {
        let store: Uuid = first.get(0);
        let products: Vec<Option<Uuid>> = rows.iter().map(|r| r.get(1)).collect();
        mark_summaries_stale(ctx, store, &products, now()).await?;
    }
    let out = V::obj().set("deleted", rows.len() as i64).build();
    record_change(ctx, "reviews.delete", &i, &out).await;
    Ok(out)
}

/// `reviews.questions.delete`.
pub async fn rev_q_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_rev_ids"), &i)?;
    reviews_required(ctx).await?;
    let ids = uuids(&input, "ids")?;
    let rows = query_c(ctx, r#"delete from "review_question" where "review_question"."id" = any($1) returning "id""#, &[&ids]).await?;
    let out = V::obj().set("deleted", rows.len() as i64).build();
    record_change(ctx, "reviews.questions.delete", &i, &out).await;
    Ok(out)
}

// ---- Quantity breaks --------------------------------------------------------------------------

/// `quantityBreaks.delete` (`deleteDeal`): its discount goes too, or is switched off when an
/// order used it.
pub async fn qb_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    require(ctx, "quantity-breaks", "Install the Quantity breaks app first").await?;
    let id = uid_at(&input, "id")?;
    let Some(row) = query_opt_c(
        ctx,
        r#"select "quantity_break_deal"."discount_id" from "quantity_break_deal" inner join "discount" on "discount"."id" = "quantity_break_deal"."discount_id" where "quantity_break_deal"."id" = $1"#,
        &[&id],
    )
    .await?
    else {
        return Err(not_found("Deal not found"));
    };
    let discount: Uuid = row.get(0);
    let used = count(ctx, r#"select count(*) from "discount_usage" where "discount_usage"."discount_id" = $1"#, &discount).await?;
    exec_c(ctx, r#"delete from "quantity_break_deal" where "quantity_break_deal"."id" = $1"#, &[&id]).await?;
    if used > 0 {
        exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&now(), &discount]).await?;
    } else {
        exec_c(ctx, r#"delete from "discount" where "discount"."id" = $1"#, &[&discount]).await?;
    }
    let out = ok_true();
    record_change(ctx, "quantityBreaks.delete", &i, &out).await;
    Ok(out)
}

// ---- Aftercare --------------------------------------------------------------------------------

/// `aftercare.deleteWarrantyRule`: whether a rule went.
pub async fn ac_delete_warranty_rule(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    let id = uid_at(&input, "id")?;
    let gone = query_opt_c(
        ctx,
        r#"delete from "warranty_rule" where ("warranty_rule"."id" = $1 and "warranty_rule"."store_id" = $2) returning "id""#,
        &[&id, &ctx.scope.member.store_id],
    )
    .await?
    .is_some();
    let out = V::Bool(gone);
    record_change(ctx, "aftercare.deleteWarrantyRule", &i, &out).await;
    Ok(out)
}
