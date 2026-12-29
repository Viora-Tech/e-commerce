//! The WhatsApp message a store channel sends for a template (packages/notifications-whatsapp
//! `templateParams`, `param`, `buildPayload`, `whatsappPreview` in test mode).
//!
//! Only the templates api-rs sends or previews inline are listed; any other answers None so the
//! caller hands back before sending. Template mode's preview needs `whatsappTemplateSpec` (the
//! body submitted to Meta), which is not ported: callers hand back for it.
use super::channels::WhatsappConfig;
use super::js::j;
use serde_json::{json, Value};

/// `param`: whitespace runs to one space, trimmed, `-` when empty.
pub fn param(s: &str) -> String {
    let clean = s.split(super::js::is_js_space).filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" ");
    if clean.is_empty() {
        "-".into()
    } else {
        clean
    }
}

/// `templateParams(template, d)` for the ported templates. None for any other template, or when a
/// value TS would read is not text (`param` would throw on `undefined`).
pub fn template_params(id: &str, dv: &Value) -> Option<Vec<String>> {
    let d = j(dv);
    let s = |k: &str| d.k(k).v().and_then(Value::as_str).map(String::from);
    let or_dash = |v: Option<String>| v.unwrap_or_else(|| "-".into());
    let nested = |a: &str, b: &str| d.k(a).k(b).v().and_then(Value::as_str).map(String::from);
    let n = if d.k("draftNumber").truthy() { format!("D{}", js_string(d.k("draftNumber").v().unwrap_or(&Value::Null))) } else { js_string(dv.get("orderNumber").unwrap_or(&Value::Null)) };
    let (customer, store, total) = (s("customerName")?, s("storeName")?, s("totalLabel"));
    Some(match id {
        "order_placed" => vec![customer, store, n, total?],
        "order_edited" | "payment_pending" | "cod_pay_online" => vec![customer, store, n, total?, or_dash(s("orderUrl"))],
        "order_link" | "order_split" => vec![customer, store, n, or_dash(s("orderUrl"))],
        "draft_invoice" => vec![customer, n, total?, or_dash(s("actionUrl"))],
        "checkout_recovery" => vec![customer, store, total?, or_dash(s("actionUrl"))],
        "balance_request" | "balance_reminder" => vec![customer, store, n, or_dash(nested("balance", "dueLabel")), or_dash(s("actionUrl"))],
        "payment_reminder" | "transfer_requested" => vec![customer, store, n, total?, or_dash(s("orderUrl"))],
        _ => return None,
    })
}

/// JS `String(v)` for the order and draft numbers.
fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        Value::Number(n) => match n.as_i64() {
            Some(i) => i.to_string(),
            None => super::js::num(n.as_f64().unwrap_or(0.0)),
        },
        other => other.to_string(),
    }
}

/// `JSON.stringify(buildPayload(config, message, to))`. None where TS's would differ or throw.
pub fn payload(w: &WhatsappConfig, id: &str, data: &Value, to: &str) -> Option<String> {
    if w.use_text_messages {
        let body = super::render_whatsapp(id, data)?;
        return Some(json!({ "messaging_product": "whatsapp", "to": to, "type": "text", "text": { "body": body } }).to_string());
    }
    if matches!(id, "login_code" | "account_deletion_code" | "email_change_code") {
        return None;
    }
    let parameters: Vec<Value> = template_params(id, data)?.iter().map(|t| json!({ "type": "text", "text": param(t) })).collect();
    Some(
        json!({
            "messaging_product": "whatsapp",
            "to": to,
            "type": "template",
            "template": { "name": id, "language": { "code": w.template_language }, "components": [{ "type": "body", "parameters": parameters }] },
        })
        .to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn params_and_payloads_like_ts() {
        assert_eq!(param("  a \n\t b  "), "a b");
        assert_eq!(param(" "), "-");
        let d = json!({ "customerName": "Asha", "storeName": "Waimers", "totalLabel": "₹1,299", "orderNumber": 1042, "lines": [], "paymentMethodLabel": "" });
        assert_eq!(template_params("order_placed", &d).unwrap(), vec!["Asha", "Waimers", "1042", "₹1,299"]);
        let draft = json!({ "customerName": "A", "storeName": "W", "totalLabel": "₹1", "orderNumber": -3, "draftNumber": 57 });
        assert_eq!(template_params("draft_invoice", &draft).unwrap(), vec!["A", "D57", "₹1", "-"]);
        assert!(template_params("order_shipped", &d).is_none());
        let w = WhatsappConfig { phone_number_id: "1".into(), access_token: "t".into(), template_language: "en_US".into(), use_text_messages: false };
        assert_eq!(
            payload(&w, "order_placed", &d, "919876543210").unwrap(),
            r#"{"messaging_product":"whatsapp","to":"919876543210","type":"template","template":{"name":"order_placed","language":{"code":"en_US"},"components":[{"type":"body","parameters":[{"type":"text","text":"Asha"},{"type":"text","text":"Waimers"},{"type":"text","text":"1042"},{"type":"text","text":"₹1,299"}]}]}}"#
        );
    }
}
