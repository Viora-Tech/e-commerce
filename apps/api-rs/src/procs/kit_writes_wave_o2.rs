//! Orders wave 2 (26 Dec, unswept): delete order / delete test orders with the row purge, staff
//! "sign in as" a customer, warranty claim messages, pre-order campaign delete and variants,
//! approving a return, and small customer reads TS logs as changes.
//!
//! Sources: routers/order-delete.ts, routers/orders.ts (`deleteTestOrders`), core
//! order/delete-order.ts, order/order-purge.ts, order/test-orders.ts, routers/customer-sign-in-as.ts,
//! core shopper-login/staff-sign-in.ts, routers/claim-messages.ts, core returns/claim-messages.ts,
//! routers/preorders.ts, core preorder/campaigns-service.ts and campaign-variants.ts,
//! routers/returns.ts (`approve`), core returns/service.ts (`approveReturn`, `getReturn`),
//! routers/customer-privacy.ts (`emailSuppression`), routers/customer-accounts.ts (`removeApp`).
//!
//! Hands back to TS: a purge that meets a return holding exchange stock (its release moves stock),
//! delete test orders while a test order is still live (TS cancels it first), approving an
//! exchange (TS holds the wanted stock) or approving with a courier pickup (an outside call).

use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_money::format_inr;
use super::kit_writes_wave_o1::{bad, iso};
use super::writes::{record_change, record_change_noted, Note, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use uuid::Uuid;

fn not_found(msg: &str) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

// ---- Order purge ---------------------------------------------------------------------------------

/// `purgeOrderRows`: every row hanging off these orders, in TS's order. The orders stay.
async fn purge_order_rows(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let sid = ctx.scope.member.store_id;
    let ids: Vec<Uuid> = ids.to_vec();
    exec_c(ctx, r#"delete from "courier_saved_order" where ("courier_saved_order"."store_id" = $1 and "courier_saved_order"."order_id" = any($2))"#, &[&sid, &ids]).await?;
    // `clearReplacementLinks`.
    let gone = query_c(
        ctx,
        r#"delete from "order_replacement" where ("order_replacement"."store_id" = $1 and ("order_replacement"."order_id" = any($2) or "order_replacement"."replaces_order_id" = any($2))) returning "order_id""#,
        &[&sid, &ids],
    )
    .await?;
    if !gone.is_empty() {
        let carried: Vec<Uuid> = gone.iter().map(|r| r.get(0)).collect();
        exec_c(ctx, r#"update "order" set "carried_over_paise" = null where "order"."id" = any($1)"#, &[&carried]).await?;
    }
    let payment_ids: Vec<Uuid> = query_c(ctx, r#"select "id" from "payment" where ("payment"."store_id" = $1 and "payment"."order_id" = any($2))"#, &[&sid, &ids])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let returns = query_c(ctx, r#"select "id", "held_stock" from "return_request" where ("return_request"."store_id" = $1 and "return_request"."order_id" = any($2))"#, &[&sid, &ids]).await?;
    if !returns.is_empty() {
        for r in &returns {
            // `releaseExchangeHold`: an empty hold only clears (and the row goes next); units held
            // go back to stock, which TS does.
            if let Some(Value::Array(a)) = r.get::<_, Option<Value>>(1) {
                if !a.is_empty() {
                    return Err(back("a return of this order holds exchange stock (TS releases it)"));
                }
            }
        }
        let return_ids: Vec<Uuid> = returns.iter().map(|r| r.get(0)).collect();
        exec_c(ctx, r#"delete from "return_request_line" where ("return_request_line"."store_id" = $1 and "return_request_line"."return_request_id" = any($2))"#, &[&sid, &return_ids]).await?;
        exec_c(ctx, r#"delete from "return_request" where ("return_request"."store_id" = $1 and "return_request"."id" = any($2))"#, &[&sid, &return_ids]).await?;
    }
    if payment_ids.is_empty() {
        exec_c(ctx, r#"update "gift_card_transaction" set "order_id" = null, "payment_id" = null where ("gift_card_transaction"."store_id" = $1 and "gift_card_transaction"."order_id" = any($2))"#, &[&sid, &ids]).await?;
    } else {
        exec_c(
            ctx,
            r#"update "gift_card_transaction" set "order_id" = null, "payment_id" = null where ("gift_card_transaction"."store_id" = $1 and ("gift_card_transaction"."order_id" = any($2) or "gift_card_transaction"."payment_id" = any($3)))"#,
            &[&sid, &ids, &payment_ids],
        )
        .await?;
    }
    exec_c(ctx, r#"update "gift_card" set "order_id" = null, "order_line_id" = null where ("gift_card"."store_id" = $1 and "gift_card"."order_id" = any($2))"#, &[&sid, &ids]).await?;
    exec_c(ctx, r#"update "marketing_automation_run" set "order_id" = null where ("marketing_automation_run"."store_id" = $1 and "marketing_automation_run"."order_id" = any($2))"#, &[&sid, &ids]).await?;
    exec_c(ctx, r#"update "marketing_automation_run" set "converted_order_id" = null where ("marketing_automation_run"."store_id" = $1 and "marketing_automation_run"."converted_order_id" = any($2))"#, &[&sid, &ids]).await?;
    exec_c(ctx, r#"update "automation_run" set "order_id" = null where ("automation_run"."store_id" = $1 and "automation_run"."order_id" = any($2))"#, &[&sid, &ids]).await?;
    exec_c(ctx, r#"update "automation_run" set "converted_order_id" = null where ("automation_run"."store_id" = $1 and "automation_run"."converted_order_id" = any($2))"#, &[&sid, &ids]).await?;
    exec_c(ctx, r#"update "inbox_conversation" set "attributed_order_id" = null where ("inbox_conversation"."store_id" = $1 and "inbox_conversation"."attributed_order_id" = any($2))"#, &[&sid, &ids]).await?;
    exec_c(ctx, r#"delete from "cart_upsell_event" where ("cart_upsell_event"."store_id" = $1 and "cart_upsell_event"."order_id" = any($2))"#, &[&sid, &ids]).await?;
    exec_c(ctx, r#"delete from "rollout_ab_event" where ("rollout_ab_event"."store_id" = $1 and "rollout_ab_event"."order_id" = any($2))"#, &[&sid, &ids]).await?;
    let id_texts: Vec<String> = ids.iter().map(Uuid::to_string).collect();
    exec_c(ctx, r#"delete from "outbox_event" where ("outbox_event"."store_id" = $1 and "outbox_event"."payload"->>'orderId' = any($2))"#, &[&sid, &id_texts]).await?;
    let usages = query_c(
        ctx,
        r#"select "discount_id", count(*)::int from "discount_usage" where ("discount_usage"."store_id" = $1 and "discount_usage"."order_id" = any($2) and "discount_usage"."counted" = true) group by "discount_id""#,
        &[&sid, &ids],
    )
    .await?;
    for u in &usages {
        let (discount, n): (Uuid, i32) = (u.get(0), u.get(1));
        exec_c(ctx, r#"update "discount" set "used_count" = greatest("discount"."used_count" - $3, 0) where ("discount"."store_id" = $1 and "discount"."id" = $2)"#, &[&sid, &discount, &n]).await?;
    }
    exec_c(ctx, r#"delete from "discount_usage" where ("discount_usage"."store_id" = $1 and "discount_usage"."order_id" = any($2))"#, &[&sid, &ids]).await?;
    exec_c(ctx, r#"delete from invoice where store_id = $1 and number is null and order_id = any($2)"#, &[&sid, &ids]).await?;
    for id in &ids {
        // `deleteFulfillmentOrders`.
        let fos: Vec<Uuid> = query_c(ctx, r#"select "id" from "fulfillment_order" where "fulfillment_order"."order_id" = $1"#, &[id]).await?.iter().map(|r| r.get(0)).collect();
        if fos.is_empty() {
            continue;
        }
        exec_c(ctx, r#"update "shipment" set "fulfillment_order_id" = null where "shipment"."fulfillment_order_id" = any($1)"#, &[&fos]).await?;
        exec_c(ctx, r#"update invoice set fulfillment_order_id = null where fulfillment_order_id = any($1)"#, &[&fos]).await?;
        exec_c(ctx, r#"delete from "fulfillment_order" where "fulfillment_order"."id" = any($1)"#, &[&fos]).await?;
    }
    for table in ["shipment", "refund", "payment", "notification", "order_note", "order_line"] {
        // rust-api-ok: table names come from the fixed list above
        exec_c(ctx, &format!(r#"delete from "{table}" where ("{table}"."store_id" = $1 and "{table}"."order_id" = any($2))"#), &[&sid, &ids]).await?;
    }
    Ok(())
}

// ---- orders.deleteOrder ----------------------------------------------------------------------------

/// `orders.deleteOrder` (`deleteOrder`): a cancelled, archived or test order goes for good.
pub async fn orders_delete_order(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_delete_order"), &i)?;
    let id = uid_at(&input, "id")?;
    let confirm = input.get("confirmNumber").and_then(Value::as_f64).ok_or_else(|| back("input: confirmNumber"))?;
    let sid = ctx.scope.member.store_id;
    let o = query_opt_c(
        ctx,
        r#"select "number", "status", "archived_at" is not null, "is_test", "total_paise", "email" from "order" where ("order"."id" = $1 and "order"."store_id" = $2) for update"#,
        &[&id, &sid],
    )
    .await?
    .ok_or_else(|| not_found("Order not found"))?;
    let number = i64::from(o.get::<_, i32>(0));
    let status: String = o.get(1);
    let deletable = status != "draft" && (status == "cancelled" || o.get::<_, bool>(2) || o.get::<_, Option<bool>>(3).unwrap_or(false));
    if !deletable {
        return Err(bad(if status == "draft" {
            "Drafts are deleted from Drafts."
        } else {
            "Only cancelled, archived or test orders can be deleted. Cancel or archive it first."
        }));
    }
    if confirm != number as f64 {
        return Err(bad(format!("Type the order number {number} to delete it.")));
    }
    // `assertNoGstDocuments`.
    let docs = query_c(
        ctx,
        r#"select kind, status, number, total_paise::bigint from invoice where store_id = $1 and order_id = $2
           union all
           select 'delivery_challan', status, number, value_paise::bigint from delivery_challan where store_id = $1 and order_id = $2"#,
        &[&sid, &id],
    )
    .await?;
    let issued = |kind: &str| -> i64 {
        docs.iter()
            .filter(|d| d.get::<_, String>(0) == kind && d.get::<_, String>(1) == "issued")
            .map(|d| d.get::<_, Option<i64>>(3).unwrap_or(0))
            .sum()
    };
    let (billed, credited) = (issued("tax_invoice"), issued("credit_note"));
    if billed > 0 && credited < billed {
        return Err(bad("Void its GST invoice with a credit note first."));
    }
    let numbered: Vec<String> = docs.iter().filter_map(|d| d.get::<_, Option<String>>(2)).filter(|n| !n.is_empty()).collect();
    if !numbered.is_empty() {
        return Err(bad(format!(
            "This order has numbered GST documents ({}). They must be kept for your GST records, so the order can't be deleted. Archive it instead.",
            numbered.join(", ")
        )));
    }
    // `orderRowsElsewhere`.
    let elsewhere: Option<Value> = query_opt_c(ctx, r#"select to_jsonb(order_rows_elsewhere($1::uuid, $2::uuid))"#, &[&sid, &id]).await?.and_then(|r| r.get(0));
    let elsewhere: Vec<String> = match elsewhere {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.iter().map(|x| x.as_str().map(String::from).ok_or_else(|| back("order_rows_elsewhere: not text"))).collect::<R<_>>()?,
        Some(_) => return Err(back("order_rows_elsewhere: not a list")),
    };
    let kept: Vec<&str> = elsewhere
        .iter()
        .filter_map(|k| match k.as_str() {
            "order_line" => Some("items"),
            "return_request" => Some("a return"),
            "invoice_numbered" => Some("a numbered GST document"),
            _ => None,
        })
        .collect();
    if !kept.is_empty() {
        return Err(bad(format!(
            "This order has {} saved under another of your stores, so it can't be deleted here. Archive it instead.",
            kept.join(" and ")
        )));
    }
    if !elsewhere.is_empty() {
        query_c(ctx, r#"select purge_order_rows_elsewhere($1::uuid, $2::uuid)::text"#, &[&sid, &id]).await?;
    }
    purge_order_rows(ctx, &[id]).await?;
    exec_c(ctx, r#"delete from "order" where ("order"."id" = $1 and "order"."store_id" = $2)"#, &[&id, &sid]).await?;
    let total = i64::from(o.get::<_, i32>(4));
    let email: Option<String> = o.get(5);
    let label = format!("#{number} · {}{}", format_inr(total), email.as_deref().filter(|e| !e.is_empty()).map(|e| format!(" · {e}")).unwrap_or_default());
    let out = V::obj().set("deleted", V::Bool(true)).set("number", number).build();
    let note = Note {
        before: json!({ "number": number, "status": status, "totalPaise": total, "email": email }),
        after: json!({}),
        label: Some(label),
        resource_id: Some(id.to_string()),
    };
    record_change_noted(ctx, "orders.deleteOrder", &i, &out, Some(note)).await;
    Ok(out)
}

/// `orders.deleteTestOrders`: every test order with its rows. A live test order is cancelled first
/// in TS (stock and gift card balance go back): that hands back.
pub async fn orders_delete_test_orders(ctx: &Ctx<'_>, i: In) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let rows = query_c(ctx, r#"select "id", "status" from "order" where ("order"."store_id" = $1 and "order"."is_test" = true) for update"#, &[&sid]).await?;
    let deleted = if rows.is_empty() {
        0i64
    } else {
        if rows.iter().any(|r| {
            let s: String = r.get(1);
            s != "cancelled" && s != "draft"
        }) {
            return Err(back("a live test order (TS cancels it first)"));
        }
        let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
        exec_c(
            ctx,
            r#"update "gift_card" set "disabled_at" = coalesce("gift_card"."disabled_at", now()), "updated_at" = $3 where ("gift_card"."store_id" = $1 and "gift_card"."order_id" = any($2) and "gift_card"."disabled_at" is null)"#,
            &[&sid, &ids, &now()],
        )
        .await?;
        purge_order_rows(ctx, &ids).await?;
        query_c(ctx, r#"delete from "order" where ("order"."store_id" = $1 and "order"."is_test" = true and "order"."id" = any($2)) returning "id""#, &[&sid, &ids]).await?.len() as i64
    };
    let out = V::obj().set("deleted", deleted).build();
    record_change(ctx, "orders.deleteTestOrders", &i, &out).await;
    Ok(out)
}

// ---- customers.signInAs ----------------------------------------------------------------------------

/// `customers.signInAs` (`mintStaffSignIn`): a two-minute one-time link to the storefront account.
pub async fn customers_sign_in_as(ctx: &Ctx<'_>, i: In) -> R<V> {
    use base64::Engine;
    use sha2::Digest;
    let input = parse_in(zprog!("in_wo_sign_in_as"), &i)?;
    let id = uid_at(&input, "id")?;
    let at = now();
    let cu = query_opt_c(ctx, r#"select "name", "email", "anonymised_at" is not null or "merged_into_id" is not null from "customer" where "customer"."id" = $1"#, &[&id])
        .await?
        .ok_or_else(|| not_found("Customer not found"))?;
    if cu.get::<_, bool>(2) {
        return Err(bad("An erased or merged customer cannot be signed in as."));
    }
    let origin = super::drafts::storefront_origin(ctx).await?;
    let mut raw = [0u8; 32];
    {
        use aes_gcm::aead::rand_core::RngCore;
        aes_gcm::aead::OsRng.fill_bytes(&mut raw);
    }
    let token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw);
    let hash: String = sha2::Sha256::digest(token.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    let expires = at + chrono::Duration::milliseconds(2 * 60 * 1000);
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            r#"insert into "customer_login_ticket" ("id", "store_id", "kind", "token_hash", "status", "customer_id", "impersonated_by", "next_path", "expires_at", "created_at") values ({NEW_ID_SQL}, $1, 'staff_sign_in', $2, 'ready', $3, $4, '/account', $5, $6)"#
        ),
        &[&ctx.scope.member.store_id, &hash, &id, &ctx.session.user_id, &expires, &at],
    )
    .await?;
    exec_c(ctx, r#"delete from "customer_login_ticket" where "customer_login_ticket"."expires_at" < $1"#, &[&at]).await?;
    let staff_email = (!ctx.session.email.is_empty()).then(|| ctx.session.email.clone());
    let who = if !ctx.session.name.is_empty() {
        ctx.session.name.clone()
    } else {
        staff_email.clone().unwrap_or_else(|| "A staff member".into())
    };
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "customer_note" ("id", "store_id", "customer_id", "body", "author", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5)"#),
        &[&ctx.scope.member.store_id, &id, &format!("{who} signed in to the store as this customer from the admin."), &staff_email, &at],
    )
    .await?;
    let (name, email): (Option<String>, Option<String>) = (cu.get(0), cu.get(1));
    let url = format!("{}/account/login/staff?token={token}", origin.trim_end_matches('/'));
    let out = V::obj().set("url", url).build();
    let note = Note { before: Value::Null, after: Value::Null, label: name.or(email), resource_id: Some(id.to_string()) };
    record_change_noted(ctx, "customers.signInAs", &i, &out, Some(note)).await;
    Ok(out)
}

// ---- claimMessages ---------------------------------------------------------------------------------

/// `claimFor` from the shop's side: the order a warranty claim belongs to.
async fn claim_order(ctx: &Ctx<'_>, claim: Uuid) -> R<Uuid> {
    query_opt_c(
        ctx,
        r#"select "return_request"."order_id" from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" where ("return_request"."store_id" = $1 and "return_request"."id" = $2 and "return_request"."kind" = 'warranty')"#,
        &[&ctx.scope.member.store_id, &claim],
    )
    .await?
    .map(|r| r.get(0))
    .ok_or_else(|| bad("Claim not found"))
}

async fn mark_claim_read(ctx: &Ctx<'_>, claim: Uuid, at: DateTime<Utc>) -> R<()> {
    exec_c(
        ctx,
        r#"update "claim_message" set "read_by_shop_at" = $3 where ("claim_message"."store_id" = $1 and "claim_message"."claim_id" = $2 and "claim_message"."author" <> 'shop' and "claim_message"."read_by_shop_at" is null)"#,
        &[&ctx.scope.member.store_id, &claim, &at],
    )
    .await?;
    Ok(())
}

/// `claimMessages.send`: the shop writes on a warranty claim; the shopper is emailed.
pub async fn claim_messages_send(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_claim_send"), &i)?;
    let claim = uid_at(&input, "claimId")?;
    let body = s_at(&input, "body").ok_or_else(|| back("input: body"))?.to_string();
    let order = claim_order(ctx, claim).await?;
    let at = now();
    let row = query_opt_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            r#"insert into "claim_message" ("id", "store_id", "claim_id", "author", "staff_user_id", "body", "read_by_shop_at") values ({NEW_ID_SQL}, $1, $2, 'shop', $3, $4, $5) returning "id", "author", "body", "created_at""#
        ),
        &[&ctx.scope.member.store_id, &claim, &ctx.session.user_id, &body, &at],
    )
    .await?
    .ok_or_else(|| bad("The message was not saved."))?;
    mark_claim_read(ctx, claim, now()).await?;
    outbox(
        ctx,
        "return.message_sent",
        json!({ "orderId": order.to_string(), "returnId": claim.to_string(), "custom": { "message": body }, "requires": "email" }),
    )
    .await?;
    let out = V::obj()
        .set("id", row.get::<_, Uuid>(0).to_string())
        .set("author", row.get::<_, String>(1))
        .set("body", row.get::<_, String>(2))
        .set("at", V::Date(row.get(3)))
        .build();
    record_change(ctx, "claimMessages.send", &i, &out).await;
    Ok(out)
}

/// `claimMessages.markRead`: the customer's messages on the claim are read by the shop.
pub async fn claim_messages_mark_read(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_claim_read"), &i)?;
    let claim = uid_at(&input, "claimId")?;
    claim_order(ctx, claim).await?;
    mark_claim_read(ctx, claim, now()).await?;
    let out = crate::rpc::undefined();
    record_change(ctx, "claimMessages.markRead", &i, &out).await;
    Ok(out)
}

// ---- preorders.campaigns ---------------------------------------------------------------------------

/// `preorders.campaigns.delete`: its products sell by their own pre-order settings again.
pub async fn preorder_campaign_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_campaign_delete"), &i)?;
    let id = uid_at(&input, "id")?;
    let gone = query_c(ctx, r#"delete from "preorder_campaign" where "preorder_campaign"."id" = $1 returning "id""#, &[&id]).await?;
    if gone.is_empty() {
        return Err(not_found("Campaign not found"));
    }
    let out = V::obj().set("ok", V::Bool(true)).build();
    record_change(ctx, "preorders.campaigns.delete", &i, &out).await;
    Ok(out)
}

/// `preorders.campaigns.variants` (`campaignVariants`): the live variants of these products with
/// their own pre-order limit. TS logs it as a change.
pub async fn preorder_campaign_variants(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_campaign_variants"), &i)?;
    let mut ids: Vec<Uuid> = Vec::new();
    for v in input.get("productIds").and_then(Value::as_array).ok_or_else(|| back("input: productIds"))? {
        ids.push(uid(v.as_str().ok_or_else(|| back("input: productIds"))?)?);
    }
    let mut out_rows: Vec<V> = Vec::new();
    if !ids.is_empty() {
        let rows = query_c(
            ctx,
            r#"select "id", "product_id", "title", "sku", "preorder_override" from "variant" where ("variant"."product_id" = any($1) and "variant"."archived_at" is null) order by "variant"."position" asc, "variant"."id" asc"#,
            &[&ids],
        )
        .await?;
        for r in &rows {
            let ov: Option<Value> = r.get(4);
            let limit = match ov.as_ref().and_then(|o| o.get("limit")) {
                None | Some(Value::Null) => V::Null,
                Some(l) => V::J(l.clone()),
            };
            out_rows.push(
                V::obj()
                    .set("id", r.get::<_, Uuid>(0).to_string())
                    .set("productId", r.get::<_, Uuid>(1).to_string())
                    .set("title", r.get::<_, String>(2))
                    .set("sku", r.get::<_, Option<String>>(3).map(V::S).unwrap_or(V::Null))
                    .set("limit", limit)
                    .build(),
            );
        }
    }
    let out = V::A(out_rows);
    record_change(ctx, "preorders.campaigns.variants", &i, &out).await;
    Ok(out)
}

// ---- returns.approve -------------------------------------------------------------------------------

/// The keys `returnDetail` adds on top of core `getReturn`.
const DETAIL_ONLY: [&str; 9] = ["refundable", "refundablePaise", "suggestedRefundPaise", "refundFeePaise", "pickupCouriers", "policy", "giftCard", "rtoShipment", "exchangeWishes"];

/// `returns.approve` (`approveStoreReturn`): approve, then the pickup choice, then `getReturn`.
pub async fn returns_approve(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::kit_writes_orders1::{expect, lock_return};
    let input = parse_in(zprog!("in_wo_return_approve"), &i)?;
    let id = uid_at(&input, "id")?;
    let method = input.pointer("/pickup/method").and_then(Value::as_str).unwrap_or_default().to_string();
    let r = lock_return(ctx, id).await?;
    if r.kind == "rto" {
        return Err(bad("RTO parcels need no approval"));
    }
    expect(&r, &["requested"], "approved")?;
    if r.kind == "exchange" {
        return Err(back("approving an exchange holds the wanted stock (TS)"));
    }
    if method == "courier" {
        return Err(back("approve with a courier pickup (outside call in TS)"));
    }
    let at = now();
    exec_c(ctx, r#"update "return_request" set "status" = 'approved', "approved_at" = $1, "updated_at" = $1 where "return_request"."id" = $2"#, &[&at, &id]).await?;
    outbox(ctx, "return.approved", json!({ "orderId": r.order_id.to_string(), "returnId": r.id.to_string() })).await?;
    if method == "customer" {
        let at = now();
        exec_c(
            ctx,
            r#"update "return_request" set "status" = 'in_transit', "pickup_method" = 'customer', "pickup_arranged_at" = $1, "updated_at" = $1 where "return_request"."id" = $2"#,
            &[&at, &id],
        )
        .await?;
    }
    let detail = super::kit_batch_b::returns_get(ctx, In::new(json!({ "id": id.to_string() }))).await?;
    let out = match detail {
        V::O(fields) => V::O(fields.into_iter().filter(|(k, _)| !DETAIL_ONLY.contains(&k.as_str())).collect()),
        other => other,
    };
    record_change(ctx, "returns.approve", &i, &out).await;
    Ok(out)
}

// ---- customers: privacy and login apps -------------------------------------------------------------

/// `customerPrivacy.emailSuppression`: why mail to this customer is stopped, or null.
pub async fn customer_privacy_email_suppression(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_email_suppression"), &i)?;
    let id = uid_at(&input, "customerId")?;
    let email: Option<String> = query_opt_c(ctx, r#"select "email" from "customer" where "customer"."id" = $1"#, &[&id]).await?.and_then(|r| r.get(0));
    let out = match email.filter(|e| !e.is_empty()) {
        None => V::Null,
        Some(e) => {
            if !e.is_ascii() {
                return Err(back("non-ASCII email (JS lower-casing)"));
            }
            let e = e.trim_matches(super::kit_writes_a::js_space_ascii).to_ascii_lowercase();
            match query_opt_c(
                ctx,
                r#"select "email", "reason", "detail", "suppressed_at" from "email_suppression" where ("email_suppression"."email" = $1 and "email_suppression"."cleared_at" is null) limit 2"#,
                &[&e],
            )
            .await?
            {
                None => V::Null,
                Some(r) => V::obj()
                    .set("email", r.get::<_, String>(0))
                    .set("reason", r.get::<_, String>(1))
                    .set("detail", r.get::<_, Option<String>>(2).map(V::S).unwrap_or(V::Null))
                    .set("suppressedAt", iso(r.get(3)))
                    .build(),
            }
        }
    };
    record_change(ctx, "customerPrivacy.emailSuppression", &i, &out).await;
    Ok(out)
}

/// `StoredSchema.safeParse(raw ?? {})`, or the empty settings when it does not parse.
pub(super) fn stored_login(raw: Option<Value>) -> (Vec<String>, Map<String, Value>) {
    let empty = (vec![], Map::new());
    let raw = raw.unwrap_or(Value::Object(Map::new()));
    let Some(o) = raw.as_object() else { return empty };
    let enabled = match o.get("enabled") {
        None => vec![],
        Some(Value::Array(a)) => match a.iter().map(|x| x.as_str().map(String::from)).collect::<Option<Vec<_>>>() {
            Some(v) => v,
            None => return empty,
        },
        Some(_) => return empty,
    };
    let providers = match o.get("providers") {
        None => Map::new(),
        Some(Value::Object(p)) => {
            let ok = p.values().all(|f| f.as_object().is_some_and(|m| m.values().all(Value::is_string)));
            if !ok {
                return empty;
            }
            p.clone()
        }
        Some(_) => return empty,
    };
    (enabled, providers)
}

/// `customerAccounts.removeApp` (`removeOwnLoginApp`): the merchant's own app for a provider goes.
pub async fn customer_accounts_remove_app(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_remove_login_app"), &i)?;
    let provider = s_at(&input, "provider").ok_or_else(|| back("input: provider"))?.to_string();
    let sid = ctx.scope.member.store_id;
    let raw: Option<Value> = query_opt_c(ctx, r#"select "login_providers" from "store" where "store"."id" = $1"#, &[&sid]).await?.and_then(|r| r.get(0));
    let (enabled, mut providers) = stored_login(raw.filter(|v| !v.is_null()));
    providers.remove(&provider);
    let next = json!({ "enabled": enabled.into_iter().filter(|p| *p != provider).collect::<Vec<_>>(), "providers": providers });
    exec_c(ctx, r#"update "store" set "login_providers" = $1 where "store"."id" = $2"#, &[&next, &sid]).await?;
    let out = V::obj().set("ok", V::Bool(true)).build();
    record_change(ctx, "customerAccounts.removeApp", &i, &out).await;
    Ok(out)
}
