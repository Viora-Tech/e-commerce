//! TS's step-up gate (`requireStepUp`, packages/api/src/procedures/store.ts): with
//! `STEP_UP_ENFORCE` on, a sensitive action from a browser session is refused unless the session
//! re-verified recently. api-rs does not check step-up itself, so while enforcement is on every
//! sensitive call hands back to TS, which runs the gate (and the dialog the admin opens on
//! `STEP_UP_REQUIRED`). One check in `run`, so every ported procedure is covered, now and later.
use serde_json::Value;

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

/// The hand-back reason when TS must run the call for its step-up gate, else None.
pub fn refuse(path: &str, input: &Value) -> Option<String> {
    (enforced() && sensitive(path, input)).then(|| "STEP_UP_ENFORCE is on and this is a sensitive action: TS checks step-up".to_string())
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
}
