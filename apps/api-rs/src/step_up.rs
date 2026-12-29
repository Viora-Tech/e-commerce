//! TS's step-up gate (`requireStepUp`, packages/api/src/procedures/store.ts): with
//! `STEP_UP_ENFORCE` on, a sensitive action from a browser session is refused unless the session
//! re-verified within the last ten minutes (`STEP_UP_WINDOW_MS`). api-rs runs the same check for
//! browser sessions (29 Dec): after the approval check, like TS, it reads `session.reauthenticated_at`
//! and answers `STEP_UP_REQUIRED` (403, `data.path`) when it is stale, which opens the admin's
//! step-up dialog. Bearer callers (access tokens skip the gate in TS; phone app sessions read
//! `mobile_session`) still hand back to TS.
use crate::rpc::RpcError;
use chrono::{DateTime, Utc};
use serde_json::{json, Value};

/// `STEP_UP_WINDOW_MS` (packages/auth/src/step-up.ts).
const WINDOW_MS: i64 = 10 * 60 * 1000;

/// `loadEnv(...).STEP_UP_ENFORCE`: a yes/no flag, off unless set (on when unset in production). Anything but an off value counts
/// as on here, so a value TS would refuse never lets a call skip the gate.
pub fn enforced() -> bool {
    let v = std::env::var("STEP_UP_ENFORCE").unwrap_or_default();
    let v = v.trim().to_ascii_lowercase();
    // Fail closed: left unset on a production server (`NODE_ENV=production`), the gate counts as
    // on, so a forgotten variable never lets a sensitive call skip TS's step-up check. Only an
    // explicit off value turns it off there.
    if v.is_empty() {
        return std::env::var("NODE_ENV").is_ok_and(|e| e.trim() == "production");
    }
    !(v == "false" || v == "0" || v == "no" || v == "off")
}

/// `kindForInput(path, input) === 'sensitive'`: the catalogue's sensitive paths, plus
/// `SENSITIVE_WHEN` (cancelling an order, deleting products in bulk).
pub fn sensitive(path: &str, input: &Value) -> bool {
    if crate::step_up_list::SENSITIVE.contains(&path) {
        return true;
    }
    match path {
        "orders.setStatus" => input.get("status").and_then(Value::as_str) == Some("cancelled"),
        "products.bulk" => input.get("action").and_then(|a| a.get("kind")).and_then(Value::as_str) == Some("delete"),
        _ => false,
    }
}

/// Whether this call needs the step-up check (enforcement on and a sensitive action).
pub fn needed(path: &str, input: &Value) -> bool {
    enforced() && sensitive(path, input)
}

/// Before any session work: a Bearer caller of a sensitive action hands back to TS (access tokens
/// are never gated there; phone app sessions keep their stamp in `mobile_session`).
pub fn refuse(path: &str, input: &Value, bearer: bool) -> Option<String> {
    (bearer && needed(path, input)).then(|| "STEP_UP_ENFORCE is on, sensitive action from a Bearer caller: TS checks step-up".to_string())
}

/// For paths that do not run the check themselves (session-only pages, the assistant): any
/// sensitive call hands back to TS while enforcement is on.
pub fn refuse_all(path: &str, input: &Value) -> Option<String> {
    needed(path, input).then(|| "STEP_UP_ENFORCE is on and this is a sensitive action: TS checks step-up".to_string())
}

/// `isFresh(stepUpAgeMs(...))` for a browser session: false when the session row is gone.
pub fn fresh(reauthenticated_at: Option<DateTime<Utc>>, now: DateTime<Utc>) -> bool {
    reauthenticated_at.is_some_and(|at| (0..=WINDOW_MS).contains(&(now - at).num_milliseconds()))
}

/// `stepUpRequired(path)`: the error the admin reads as "re-verify first".
pub fn required(path: &str) -> RpcError {
    RpcError::new("STEP_UP_REQUIRED", 403, "Confirm it's you to continue \u{2014} this action needs a recent sign-in check.")
        .with_data(json!({ "path": path }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sensitive_paths_and_inputs() {
        assert!(sensitive("discounts.delete", &json!({ "id": "x" })));
        assert!(sensitive("orders.setStatus", &json!({ "status": "cancelled" })));
        assert!(!sensitive("orders.setStatus", &json!({ "status": "open" })));
        assert!(sensitive("products.bulk", &json!({ "action": { "kind": "delete" } })));
        assert!(!sensitive("products.bulk", &json!({ "action": { "kind": "archive" } })));
        assert!(!sensitive("orders.list", &json!({})));
    }

    #[test]
    fn freshness_window() {
        let now = Utc::now();
        assert!(fresh(Some(now), now));
        assert!(fresh(Some(now - chrono::Duration::minutes(10)), now));
        assert!(!fresh(Some(now - chrono::Duration::minutes(10) - chrono::Duration::milliseconds(1)), now));
        assert!(!fresh(Some(now + chrono::Duration::seconds(5)), now));
        assert!(!fresh(None, now));
    }

    #[test]
    fn required_error_shape() {
        let e = required("discounts.delete");
        assert_eq!((e.code, e.status), ("STEP_UP_REQUIRED", 403));
        assert_eq!(e.data, Some(json!({ "path": "discounts.delete" })));
    }
}
