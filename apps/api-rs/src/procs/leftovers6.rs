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
//!
//! `customers.sendEmail` and `giftCards.resend` moved to `mail_sends.rs` (sent in Rust).
//!
//! Not routed (TS answers them whole): `aftercare.get` (warranty cover, swap choices, stock
//! checks, brand claims, claim risk and replacement GST in one read), `aftercare.createClaim` /
//! `createClaims` (claim numbering, warranty cover, stock and emails), `aftercare.offer` (stock
//! holds, the expected date from purchase orders), `aftercare.sendNewItem` (makes the free
//! replacement order), `customerPrivacy.export` (the full customer export file),
//! and `purchaseDocuments.read` (detached transaction, the AI allowance and the BullMQ read job).
//! (`purchaseDocuments.upload` moved to purchase_upload.rs, 30 Dec.)
use super::input::js_trim;
use super::{query_opt_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{json, Value};

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[
    // `storeData` is a sensitive namespace.
    ("storeData.deleteStore", spec("settings.manage", true)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "storeData.deleteStore" => delete_store(ctx, i).await,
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
}
