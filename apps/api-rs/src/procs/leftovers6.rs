//! Leftovers round 6 (29 Dec, wave A2): the refusals of procedures whose real work stays on TS.
//! Each answers here only when TS would refuse (or answer without a write or a send); the rest
//! hands back before any write, send or budget hit, so TS runs it whole.
//!
//! - `storeData.deleteStore` (sensitive; step-up runs first in `run()`): TS's exact checks in
//!   order: owner only (FORBIDDEN), never the platform's sales store (FORBIDDEN), the typed name
//!   (`deleteConfirmationMatches`, BAD_REQUEST with `data.reason = 'confirm'`). The `storeData`
//!   heavy budget is counted (as TS's middleware does before the handler) only on a refusal
//!   answered here. Closing the store itself hands back: it deletes files from the store's
//!   storage and from the local upload folder (`deleteStoreFiles`), which api-rs cannot reach.
//! - `customers.sendEmail` (`emailCustomer`): unknown customer (NOT_FOUND), no email address
//!   (BAD_REQUEST). The send hands back: the `customer_message` email is rendered and sent
//!   through the store's channels inside the request (no Rust renderer).
//! - `giftCards.resend` (`deliverGiftCard`): unknown card and a card whose code can no longer be
//!   sent (`surface`: BAD_REQUEST with `data.reason`), and no address to send to (TS answers
//!   `[{ channel: 'email', to: '', ok: false, error }]` and sends nothing). With a `to` (its
//!   `z.email()` check) or an address, the call hands back: the `gift_card_issued` email is
//!   rendered and sent in the request.
//!
//! Not routed (TS answers them whole): `aftercare.get` (warranty cover, swap choices, stock
//! checks, brand claims, claim risk and replacement GST in one read), `aftercare.createClaim` /
//! `createClaims` (claim numbering, warranty cover, stock and emails), `aftercare.offer` (stock
//! holds, the expected date from purchase orders), `aftercare.sendNewItem` (makes the free
//! replacement order), `customerPrivacy.export` (the full customer export file),
//! `purchaseDocuments.upload` (a multipart File input) and `purchaseDocuments.read` (detached
//! transaction, the AI allowance and the BullMQ read job).
use super::input::js_trim;
use super::writes::record_change;
use super::{query_opt_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{json, Value};
use uuid::Uuid;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[
    // `storeData` is a sensitive namespace.
    ("storeData.deleteStore", spec("settings.manage", true)),
    ("customers.sendEmail", spec("customers.write", true)),
    ("giftCards.resend", spec("products.write", true)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "storeData.deleteStore" => delete_store(ctx, i).await,
        "customers.sendEmail" => send_email(ctx, i).await,
        "giftCards.resend" => resend_gift_card(ctx, i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

fn u16len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// A required `z.string().trim().min(min).max(max)`.
fn trimmed(i: &In, k: &str, min: usize, max: usize) -> R<String> {
    match i.raw().get(k) {
        Some(Value::String(s)) => {
            let t = js_trim(s);
            if u16len(t) < min || u16len(t) > max {
                return Err(bad(k));
            }
            Ok(t.to_string())
        }
        _ => Err(bad(k)),
    }
}

fn uuid_of(i: &In, k: &str) -> R<Uuid> {
    i.uuid(k)?.parse().map_err(|_| bad(k))
}

// ---- storeData.deleteStore --------------------------------------------------------------------

/// `deleteConfirmationMatches(typed, storeName)`.
fn confirmation_matches(typed: &str, name: &str) -> bool {
    js_trim(typed).to_lowercase() == js_trim(name).to_lowercase() && !js_trim(name).is_empty()
}

/// `isPlatformStore(storeId)`.
fn is_platform_store(ctx: &Ctx<'_>) -> bool {
    std::env::var("PLATFORM_SALES_STORE_ID").is_ok_and(|v| v == ctx.scope.member.store_id.to_string())
}

/// What the handler decides before `deleteStore` runs: a refusal, or go on (None).
fn delete_refusal(is_owner: bool, platform: bool, name: Option<&str>, confirm: &str) -> Option<RpcError> {
    if !is_owner {
        return Some(RpcError::new("FORBIDDEN", 403, "Only the store owner can delete the store."));
    }
    if platform {
        return Some(RpcError::new("FORBIDDEN", 403, "The platform store cannot be deleted here."));
    }
    match name {
        Some(n) if confirmation_matches(confirm, n) => None,
        _ => Some(RpcError::new("BAD_REQUEST", 400, "Type the store name exactly as shown to confirm.").with_data(json!({ "reason": "confirm" }))),
    }
}

/// `storeData.deleteStore`: the refusals; closing the store hands back.
pub async fn delete_store(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let confirm = match i.raw().get("confirm") {
        Some(Value::String(s)) if u16len(s) <= 200 => s.clone(),
        _ => return Err(bad("confirm")),
    };
    let name: Option<String> = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1 limit 1"#, &[&ctx.scope.member.store_id]).await?.map(|r| r.get(0));
    let Some(refusal) = delete_refusal(ctx.scope.is_owner, is_platform_store(ctx), name.as_deref(), &confirm) else {
        return Err(back("closing the store deletes its files from storage and the local upload folder (TS)"));
    };
    // `heavy('storeData')` runs before the handler in TS: a spent budget answers first.
    super::heavy::heavy(ctx, "storeData").await?;
    Err(Out::Err(refusal))
}

// ---- customers.sendEmail ----------------------------------------------------------------------

/// `customers.sendEmail`: the customer's checks; the email itself hands back.
pub async fn send_email(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid_of(&i, "id")?;
    trimmed(&i, "subject", 1, 200)?;
    trimmed(&i, "message", 1, 5000)?;
    let row = query_opt_c(ctx, r#"select "email" from "customer" where "customer"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Customer not found")));
    };
    let email: Option<String> = row.get(0);
    if email.as_deref().is_none_or(str::is_empty) {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "This customer has no email address")));
    }
    Err(back("customer_message: the email is rendered and sent in the request (TS)"))
}

// ---- giftCards.resend -------------------------------------------------------------------------

fn gift_card_error(reason: &str, msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(json!({ "reason": reason })))
}

/// `giftCards.resend`: the card's refusals and the no-address answer; a send hands back.
pub async fn resend_gift_card(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid_of(&i, "id")?;
    match i.raw().get("to") {
        None => {}
        // `z.email()`: TS checks it, and with an address there is always a send.
        Some(Value::String(_)) => return Err(back("an address to send to: the email is sent in the request (TS)")),
        Some(_) => return Err(bad("to")),
    }
    let row = query_opt_c(
        ctx,
        r#"select "gift_card"."code_cipher" is not null, "gift_card"."recipient_email", "customer"."email" from "gift_card" left join "customer" on "customer"."id" = "gift_card"."customer_id" where "gift_card"."id" = $1"#,
        &[&id],
    )
    .await?;
    let Some(row) = row else { return Err(gift_card_error("not_found", "Gift card not found")) };
    if !row.get::<_, bool>(0) {
        return Err(gift_card_error("not_allowed", "This gift card code can no longer be sent"));
    }
    let recipient: Option<String> = row.get(1);
    let customer: Option<String> = row.get(2);
    // `opts.to?.trim().toLowerCase() || card.recipientEmail || cu?.email`.
    if recipient.as_deref().is_some_and(|s| !s.is_empty()) || customer.as_deref().is_some_and(|s| !s.is_empty()) {
        return Err(back("gift_card_issued: the email is rendered and sent in the request (TS)"));
    }
    let out = V::J(json!([{ "channel": "email", "to": "", "ok": false, "error": "No email address to send to" }]));
    record_change(ctx, "giftCards.resend", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn confirmation_is_the_name_ignoring_case_and_spaces() {
        assert!(confirmation_matches("  waimers ", "Waimers"));
        assert!(!confirmation_matches("waimer", "Waimers"));
        assert!(!confirmation_matches("", "  "));
    }

    #[test]
    fn delete_refusals_in_ts_order() {
        let code = |r: Option<RpcError>| r.map(|e| (e.code, e.message));
        assert_eq!(code(delete_refusal(false, true, None, "x")).unwrap().1, "Only the store owner can delete the store.");
        assert_eq!(code(delete_refusal(true, true, Some("A"), "a")).unwrap().1, "The platform store cannot be deleted here.");
        let wrong = delete_refusal(true, false, Some("Shop"), "nope").unwrap();
        assert_eq!((wrong.code, wrong.status), ("BAD_REQUEST", 400));
        assert_eq!(wrong.data, Some(json!({ "reason": "confirm" })));
        assert!(delete_refusal(true, false, None, "x").is_some());
        assert!(delete_refusal(true, false, Some("Shop"), " shop ").is_none());
    }

    #[test]
    fn trimmed_strings_count_utf16() {
        let i = In::new(json!({ "subject": "  hi  ", "message": "" }));
        assert_eq!(trimmed(&i, "subject", 1, 200).ok().as_deref(), Some("hi"));
        assert!(trimmed(&i, "message", 1, 5000).is_err());
        assert!(trimmed(&i, "missing", 1, 5).is_err());
    }
}
