//! Wave "upsell" (26 Dec, unswept): Orders → Returns aftercare steps (`aftercare.*`) that only
//! write the claim's own rows: the brand claim (sent, answered, asked again, the waiting list),
//! the exchange fee settled, the test result, a repair, the item sent back, holding the new item
//! longer while its stock is already held, and the customer's answer to an offer.
//!
//! Each refusal is TS's `refuseKindly` (a `ReturnNotAllowed` → BAD_REQUEST with its words). What
//! hands back: a step that moves stock (holding or releasing an exchange hold), serial units that
//! go back to "sold" (TS writes their events), a brand credit that would change a saved
//! replacement link (`updateReplacement`), the answer refine (approved without a credit: TS
//! answers Zod's issue) and every input Zod refuses.
//! Still on TS: `aftercare.get` (the claim page's whole read), `createClaim`/`createClaims`
//! (numbering, warranty cover, emails), `offer` (stock holds), `sendNewItem` (makes an order).
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::uid_at;
use super::kit_writes_orders1::{bad, guard_hold, lock_return, return_row, ReturnRow};
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use uuid::Uuid;

/// A JS `x || null` on an optional, already trimmed string.
fn or_null(v: &Value, k: &str) -> Option<String> {
    s_at(v, k).filter(|s| !s.is_empty()).map(str::to_string)
}

async fn lock_kind(ctx: &Ctx<'_>, id: Uuid, kind: &str, msg: &str) -> R<ReturnRow> {
    let r = lock_return(ctx, id).await?;
    if r.kind != kind {
        return Err(bad(msg));
    }
    Ok(r)
}

async fn lock_claim(ctx: &Ctx<'_>, id: Uuid) -> R<ReturnRow> {
    lock_kind(ctx, id, "warranty", "This is not a warranty claim.").await
}

/// The columns these steps read that `lock_return` does not.
struct More {
    fee: Option<i32>,
    fee_paid: Option<DateTime<Utc>>,
    test_result: Option<String>,
    received: Option<DateTime<Utc>>,
    sent_back: Option<DateTime<Utc>>,
    preferred: Option<String>,
    offer: Option<Value>,
}

async fn more(ctx: &Ctx<'_>, id: Uuid) -> R<More> {
    let r = query_one_c(
        ctx,
        r#"select "fee_paise", "fee_paid_at", "test_result", "received_at", "sent_back_at", "preferred_resolution", "offer" from "return_request" where "return_request"."id" = $1"#,
        &[&id],
    )
    .await?;
    Ok(More { fee: r.get(0), fee_paid: r.get(1), test_result: r.get(2), received: r.get(3), sent_back: r.get(4), preferred: r.get(5), offer: r.get(6) })
}

/// `feeDue(r)`.
fn fee_due(m: &More) -> bool {
    m.fee.unwrap_or(0) > 0 && m.fee_paid.is_none()
}

async fn done(ctx: &Ctx<'_>, path: &str, i: &In, id: Uuid) -> R<V> {
    let out = return_row(ctx, id).await?;
    record_change(ctx, path, i, &out).await;
    Ok(out)
}

// ---- the brand claim --------------------------------------------------------------------------

struct Claim {
    id: Uuid,
    claim_number: Option<String>,
    answered: Option<DateTime<Utc>>,
}

async fn claim_of(ctx: &Ctx<'_>, return_id: Uuid) -> R<Option<Claim>> {
    Ok(query_opt_c(
        ctx,
        r#"select "id", "claim_number", "answered_at" from "brand_claim" where ("brand_claim"."return_request_id" = $1 and "brand_claim"."store_id" = $2)"#,
        &[&return_id, &ctx.scope.member.store_id],
    )
    .await?
    .map(|r| Claim { id: r.get(0), claim_number: r.get(1), answered: r.get(2) }))
}

/// `creditOntoProfit`: a saved replacement link whose supplier credit would change hands back
/// (TS `updateReplacement` recomputes the link).
async fn credit_check(ctx: &Ctx<'_>, r: &ReturnRow, credit: Option<i64>) -> R<()> {
    let Some(order) = r.exchange_order else { return Ok(()) };
    let link = query_opt_c(ctx, r#"select "supplier_credit_paise" from "order_replacement" where "order_replacement"."order_id" = $1"#, &[&order]).await?;
    if let Some(l) = link {
        let have: Option<i64> = l.get::<_, Option<i32>>(0).map(i64::from);
        if have != credit {
            return Err(back("the brand credit changes a saved replacement link (TS updateReplacement)"));
        }
    }
    Ok(())
}

async fn claim_row(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let cols = returning_list(ctx, "brand_claim").await?;
    // rust-api-ok: the column list is built from the table's own columns
    let row = query_one_c(ctx, &format!(r#"select {cols} from "brand_claim" where "brand_claim"."id" = $1"#), &[&id]).await?;
    Ok(row_v(&row))
}

/// `aftercare.listBrandClaims` (`waitingBrandClaims`): read, no activity row.
pub async fn ac_list_brand_claims(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let rs = query_c(
        ctx,
        r#"select "return_request"."id", "return_request"."number", "order"."id", "order"."number", "order_line"."title", "order_line"."variant_title", "return_request"."serial_number", "product"."vendor", "brand_claim"."brand", "brand_claim"."sent_at", "brand_claim"."asked_paise", "brand_claim"."claim_number"
           from "brand_claim" inner join "return_request" on "return_request"."id" = "brand_claim"."return_request_id" inner join "order" on "order"."id" = "return_request"."order_id"
           inner join "return_request_line" on "return_request_line"."return_request_id" = "return_request"."id" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id"
           inner join "variant" on "variant"."id" = "order_line"."variant_id" inner join "product" on "product"."id" = "variant"."product_id"
           where ("brand_claim"."store_id" = $1 and "brand_claim"."status" = 'waiting') order by "brand_claim"."sent_at" asc"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let list: Vec<V> = rs
        .iter()
        .map(|r| {
            let n: i32 = r.get(1);
            V::obj()
                .set("id", r.get::<_, Uuid>(0).to_string())
                .set("number", n)
                .set("orderId", r.get::<_, Uuid>(2).to_string())
                .set("orderNumber", super::raw_cell(r, 3))
                .set("item", super::raw_cell(r, 4))
                .set("variantTitle", super::raw_cell(r, 5))
                .set("serialNumber", super::raw_cell(r, 6))
                .set("vendor", super::raw_cell(r, 7))
                .set("brand", super::raw_cell(r, 8))
                .set("sentAt", super::raw_cell(r, 9))
                .set("askedPaise", super::raw_cell(r, 10))
                .set("claimNumber", super::raw_cell(r, 11))
                .set("label", format!("R-{n}"))
                .build()
        })
        .collect();
    Ok(V::A(list))
}

/// `aftercare.sendBrandClaim`: marked as sent (or its details changed; the first date stays).
pub async fn ac_send_brand_claim(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_send_brand_claim"), &i)?;
    let id = uid_at(&input, "id")?;
    let r = lock_claim(ctx, id).await?;
    let brand = s_at(&input, "brand").unwrap_or_default().to_string();
    let asked = input.get("askedPaise").and_then(Value::as_i64).ok_or_else(|| back("askedPaise"))? as i32;
    let number = or_null(&input, "claimNumber");
    let at = now();
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            r#"insert into "brand_claim" ("id", "store_id", "return_request_id", "brand", "asked_paise", "claim_number", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6)
               on conflict ("return_request_id") do update set "brand" = $3, "asked_paise" = $4, "claim_number" = $5, "updated_at" = $6 returning "id""#
        ),
        &[&ctx.scope.member.store_id, &r.id, &brand, &asked, &number, &at],
    )
    .await?;
    let out = claim_row(ctx, row.get(0)).await?;
    record_change(ctx, "aftercare.sendBrandClaim", &i, &out).await;
    Ok(out)
}

/// `aftercare.answerBrandClaim`: the brand's answer (also a later correction).
pub async fn ac_answer_brand_claim(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_answer_brand_claim"), &i)?;
    let approved = input.get("approved").and_then(Value::as_bool).unwrap_or(false);
    let credit_in = input.get("creditPaise").and_then(Value::as_i64);
    if approved && credit_in.is_none() {
        return Err(back("refine: Enter the credit they give (TS answers Zod's issue)"));
    }
    let id = uid_at(&input, "id")?;
    let r = lock_return(ctx, id).await?;
    let Some(claim) = claim_of(ctx, r.id).await? else { return Err(bad("Mark it as sent to the brand first.")) };
    let credit: Option<i64> = if approved { Some(credit_in.unwrap_or(0)) } else { None };
    credit_check(ctx, &r, credit).await?;
    let method: Option<String> = if approved { Some(s_at(&input, "creditMethod").unwrap_or("other").to_string()) } else { None };
    let reason: Option<String> = if approved { None } else { or_null(&input, "reason") };
    let number = or_null(&input, "claimNumber").or(claim.claim_number);
    let at = now();
    let answered = claim.answered.unwrap_or(at);
    let credit32 = credit.map(|c| c as i32);
    exec_c(
        ctx,
        r#"update "brand_claim" set "status" = $1, "credit_paise" = $2, "credit_method" = $3, "decline_reason" = $4, "claim_number" = $5, "answered_at" = $6, "updated_at" = $7 where "brand_claim"."id" = $8"#,
        &[&(if approved { "approved" } else { "declined" }), &credit32, &method, &reason, &number, &answered, &at, &claim.id],
    )
    .await?;
    let out = claim_row(ctx, claim.id).await?;
    record_change(ctx, "aftercare.answerBrandClaim", &i, &out).await;
    Ok(out)
}

/// `aftercare.askBrandAgain`: waiting from today, the old answer cleared.
pub async fn ac_ask_brand_again(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_by_id"), &i)?;
    let id = uid_at(&input, "id")?;
    let r = lock_return(ctx, id).await?;
    let Some(claim) = claim_of(ctx, r.id).await? else { return Err(bad("Mark it as sent to the brand first.")) };
    credit_check(ctx, &r, None).await?;
    let at = now();
    exec_c(
        ctx,
        r#"update "brand_claim" set "status" = 'waiting', "sent_at" = $1, "answered_at" = null, "credit_paise" = null, "credit_method" = null, "decline_reason" = null, "updated_at" = $1 where "brand_claim"."id" = $2"#,
        &[&at, &claim.id],
    )
    .await?;
    let out = claim_row(ctx, claim.id).await?;
    record_change(ctx, "aftercare.askBrandAgain", &i, &out).await;
    Ok(out)
}

// ---- fee, test, repair, sent back -------------------------------------------------------------

/// `aftercare.settleFee`: paid or waived; nothing due → the row as it is.
pub async fn ac_settle_fee(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_settle_fee"), &i)?;
    let id = uid_at(&input, "id")?;
    let r = lock_return(ctx, id).await?;
    let m = more(ctx, id).await?;
    if fee_due(&m) {
        guard_hold(&r, &r.status)?;
        let at = now();
        if s_at(&input, "how") == Some("paid") {
            exec_c(ctx, r#"update "return_request" set "fee_paid_at" = $1, "updated_at" = $1 where "return_request"."id" = $2"#, &[&at, &id]).await?;
        } else {
            exec_c(ctx, r#"update "return_request" set "fee_paise" = 0, "updated_at" = $1 where "return_request"."id" = $2"#, &[&at, &id]).await?;
        }
    }
    done(ctx, "aftercare.settleFee", &i, id).await
}

/// `aftercare.saveTest` (`saveTestResult`).
pub async fn ac_save_test(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_save_test"), &i)?;
    let id = uid_at(&input, "id")?;
    let r = lock_claim(ctx, id).await?;
    if r.status != "received" || r.resolution.as_deref().is_some_and(|s| !s.is_empty()) {
        return Err(bad("Mark the item received first, then test it."));
    }
    guard_hold(&r, &r.status)?;
    let result = s_at(&input, "result").unwrap_or_default().to_string();
    let note = or_null(&input, "note").map(|s| super::mo_values::js_trim(&s).to_string()).filter(|s| !s.is_empty());
    let at = now();
    exec_c(ctx, r#"update "return_request" set "test_result" = $1, "test_note" = $2, "tested_at" = $3, "updated_at" = $3 where "return_request"."id" = $4"#, &[&result, &note, &at, &id]).await?;
    done(ctx, "aftercare.saveTest", &i, id).await
}

/// `aftercare.repair` (`repairItem`): free, or for a price paid first.
pub async fn ac_repair(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_repair"), &i)?;
    let id = uid_at(&input, "id")?;
    let r = lock_claim(ctx, id).await?;
    let m = more(ctx, id).await?;
    if r.status != "received" || m.test_result.as_deref().map_or(true, str::is_empty) {
        return Err(bad("Save the test result first."));
    }
    if r.resolution.as_deref().is_some_and(|s| !s.is_empty()) {
        return Err(bad("This claim is already settled."));
    }
    let price = input.get("pricePaise").and_then(Value::as_i64).ok_or_else(|| back("pricePaise"))?;
    guard_hold(&r, &r.status)?;
    let fee: Option<i32> = if price == 0 { None } else { Some(price as i32) };
    exec_c(ctx, r#"update "return_request" set "resolution" = 'repair', "fee_paise" = $1, "fee_paid_at" = null, "updated_at" = $2 where "return_request"."id" = $3"#, &[&fee, &now(), &id]).await?;
    done(ctx, "aftercare.repair", &i, id).await
}

/// `aftercare.sendItemBack`: on its way back to the customer (books no courier).
pub async fn ac_send_item_back(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_send_item_back"), &i)?;
    let id = uid_at(&input, "id")?;
    let r = lock_claim(ctx, id).await?;
    let m = more(ctx, id).await?;
    let declined = r.status == "rejected" && m.received.is_some();
    if !declined && (r.status != "received" || m.test_result.as_deref().map_or(true, str::is_empty)) {
        return Err(bad("Save the test result first."));
    }
    if m.sent_back.is_some() {
        return Err(bad("This item is already on its way."));
    }
    if r.resolution.as_deref() == Some("repair") && fee_due(&m) {
        return Err(bad("The customer has not paid for the repair yet."));
    }
    let units = query_one_c(ctx, r#"select count(*) from "serial_unit" where ("serial_unit"."store_id" = $1 and "serial_unit"."return_request_id" = $2 and "serial_unit"."status" in ('returned', 'in_stock'))"#, &[&ctx.scope.member.store_id, &id]).await?.get::<_, i64>(0);
    if units > 0 {
        return Err(back("serial units go back to sold (TS writes their events)"));
    }
    let status_after = if declined { r.status.clone() } else { "resolved".to_string() };
    guard_hold(&r, &status_after)?;
    let courier = or_null(&input, "courier");
    let waybill = or_null(&input, "waybill");
    let at = now();
    if declined {
        exec_c(ctx, r#"update "return_request" set "sent_back_at" = $1, "sent_back_courier" = $2, "sent_back_waybill" = $3, "updated_at" = $1 where "return_request"."id" = $4"#, &[&at, &courier, &waybill, &id]).await?;
    } else {
        let resolution = r.resolution.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| "send_back".into());
        exec_c(
            ctx,
            r#"update "return_request" set "sent_back_at" = $1, "sent_back_courier" = $2, "sent_back_waybill" = $3, "status" = 'resolved', "resolution" = $4, "resolved_at" = $1, "updated_at" = $1 where "return_request"."id" = $5"#,
            &[&at, &courier, &waybill, &resolution, &id],
        )
        .await?;
    }
    done(ctx, "aftercare.sendItemBack", &i, id).await
}

// ---- exchanges --------------------------------------------------------------------------------

const CAN_HOLD: [&str; 3] = ["approved", "in_transit", "received"];

/// `aftercare.holdLonger`: the hold's end moved to the shop's hold days from now; a new hold
/// (stock moves) hands back.
pub async fn ac_hold_longer(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_by_id"), &i)?;
    let id = uid_at(&input, "id")?;
    let r = lock_kind(ctx, id, "exchange", "This is not an exchange.").await?;
    let m = more(ctx, id).await?;
    if !CAN_HOLD.contains(&r.status.as_str()) || r.exchange_order.is_some() || m.preferred.as_deref() != Some("exchange") {
        return Err(bad("There is nothing to hold for this exchange."));
    }
    let policy = super::kit_batch_b::return_policy(ctx).await?;
    let days = policy.pointer("/exchange/holdDays").and_then(Value::as_f64).ok_or_else(|| back("holdDays"))?;
    if !r.holds_stock {
        return Err(back("no stock held yet (TS holdExchangeStock moves stock)"));
    }
    let until = now() + chrono::Duration::milliseconds((days * 86_400_000.0).round() as i64);
    exec_c(ctx, r#"update "return_request" set "held_until" = $1, "updated_at" = $2 where "return_request"."id" = $3"#, &[&until, &now(), &id]).await?;
    done(ctx, "aftercare.holdLonger", &i, id).await
}

/// `aftercare.answerOffer` (staff, by phone or chat).
pub async fn ac_answer_offer(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ac_answer_offer"), &i)?;
    let id = uid_at(&input, "id")?;
    let yes = input.get("yes").and_then(Value::as_bool).unwrap_or(false);
    let r = lock_kind(ctx, id, "exchange", "This is not an exchange.").await?;
    let m = more(ctx, id).await?;
    let offer = m.offer.clone().filter(|o| !o.is_null() && o != &json!(false));
    let answered = offer.as_ref().and_then(|o| o.get("answer")).is_some_and(|a| !(a.is_null() || a == &json!("") || a == &json!(false)));
    let Some(mut offer) = offer.filter(|_| r.status == "requested" && !answered) else {
        return Err(bad("This offer is already answered."));
    };
    let Some(o) = offer.as_object_mut() else { return Err(back("offer is not an object")) };
    let at = now();
    o.insert("answer".into(), json!(if yes { "yes" } else { "no" }));
    o.insert("answeredAt".into(), json!(crate::rpc::iso(&at)));
    let choice = o.get("choice").and_then(Value::as_str).unwrap_or("").to_string();
    let variant = o.get("variantId").cloned();
    if !yes {
        if r.holds_stock {
            return Err(back("a held exchange item goes back on sale (TS releases the hold)"));
        }
        exec_c(ctx, r#"update "return_request" set "offer" = $1, "updated_at" = $2 where "return_request"."id" = $3"#, &[&offer, &now(), &id]).await?;
        return done(ctx, "aftercare.answerOffer", &i, id).await;
    }
    let money_back = choice == "store_credit" || choice == "refund";
    if choice == "variant" && !r.holds_stock {
        return Err(back("the new item must be held (TS holdExchangeStock moves stock)"));
    }
    if choice == "variant" || money_back {
        let v: Option<Uuid> = if choice == "variant" { variant.as_ref().and_then(Value::as_str).and_then(|s| Uuid::parse_str(s).ok()) } else { None };
        if choice == "variant" && v.is_none() {
            return Err(back("offer without a variant id"));
        }
        exec_c(ctx, r#"update "return_request_line" set "exchange_variant_id" = $1 where "return_request_line"."return_request_id" = $2"#, &[&v, &id]).await?;
    }
    if money_back {
        exec_c(
            ctx,
            r#"update "return_request" set "offer" = $1, "status" = 'approved', "approved_at" = $2, "preferred_resolution" = $3, "fee_paise" = null, "updated_at" = $4 where "return_request"."id" = $5"#,
            &[&offer, &at, &choice, &now(), &id],
        )
        .await?;
    } else {
        exec_c(ctx, r#"update "return_request" set "offer" = $1, "status" = 'approved', "approved_at" = $2, "updated_at" = $3 where "return_request"."id" = $4"#, &[&offer, &at, &now(), &id]).await?;
    }
    outbox(ctx, "return.approved", json!({ "orderId": r.order_id.to_string(), "returnId": id.to_string() })).await?;
    done(ctx, "aftercare.answerOffer", &i, id).await
}
