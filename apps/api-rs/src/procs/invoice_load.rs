//! `loadSettings` (plugin-gst-invoices `issue.ts`) in one place: the saved invoice settings
//! (`parseInvoiceSettings`: the defaults when the saved blob fails the schema), and for a store
//! that never saved any, the defaults with the seller block prefilled from Settings › General
//! (store name, a GSTIN that passes its checksum, the address's state/lines/city/PIN, contact
//! email and phone), parsed by the same schema. Until 31 Dec every Rust copy handed that second
//! case back to TS ("no saved invoice settings: defaults come from the store row").
use serde_json::{json, Map, Value};

use super::{query_opt_c, Ctx, Out, R};
use crate::zprog;

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// `parseInvoiceSettings(raw)`.
fn parse_settings(raw: &Value) -> R<Value> {
    let prog = zprog!("invoice_settings");
    let raw = if raw.is_null() { json!({}) } else { raw.clone() };
    match super::zparse::safe_parse(prog, &raw).map_err(back)? {
        Some(v) => Ok(v),
        None => super::zparse::safe_parse(prog, &json!({})).map_err(back)?.ok_or_else(|| back("default invoice settings")),
    }
}

/// `loadSettings(tx, storeId)`.
pub async fn load(ctx: &Ctx<'_>) -> R<Value> {
    let sid = ctx.scope.member.store_id;
    if let Some(row) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "invoice_settings"."store_id" = $1"#, &[&sid]).await? {
        let raw: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
        return parse_settings(&raw);
    }
    let Some(s) = query_opt_c(
        ctx,
        r#"select "name", "gstin", "address", "contact_email", "contact_phone" from "store" where "store"."id" = $1"#,
        &[&sid],
    )
    .await?
    else {
        // `if (!s) return defaultInvoiceSettings`
        return parse_settings(&json!({}));
    };
    let name: String = s.get(0);
    let gstin: Option<String> = s.get(1);
    let address: Option<Value> = s.get(2);
    let email: Option<String> = s.get(3);
    let phone: Option<String> = s.get(4);
    // `StoreAddressSchema.safeParse(s.address ?? {})`
    let a = store_address(address.as_ref().filter(|v| !v.is_null()).unwrap_or(&json!({})));
    let field = |k: &str| a.as_ref().and_then(|m| m.get(k)).and_then(Value::as_str).unwrap_or("").to_string();
    // `placeOf(state)?.code` (gstState: trimmed, upper-cased, a known state).
    let state_code = {
        let code = super::input::js_trim(&field("state")).to_uppercase();
        let known = !code.is_empty()
            && crate::konst!("gst_state_by_code").as_object().is_some_and(|o| o.values().any(|v| v.as_str() == Some(code.as_str())))
            && crate::konst!("indian_state_names").get(&code).and_then(Value::as_str).is_some();
        if known { code } else { String::new() }
    };
    // `s.gstin && validateGstin(s.gstin).ok ? s.gstin : ''` (the raw value, not the normalised one)
    let gstin = match gstin {
        Some(g) if !g.is_empty() && super::edits::validate_gstin(&g).is_ok() => g,
        _ => String::new(),
    };
    parse_settings(&json!({
        "seller": {
            "legalName": name,
            "gstin": gstin,
            "stateCode": state_code,
            "line1": field("line1"),
            "line2": field("line2"),
            "city": field("city"),
            "pincode": field("pincode"),
            "email": email.unwrap_or_default(),
            "phone": phone.unwrap_or_default(),
        }
    }))
}

/// `StoreAddressSchema.safeParse(v)` (core `settings/general.ts`): Some(data) or None.
/// line1/line2 ≤ 200, city/state ≤ 100, country ≤ 2 (UTF-16 units, after trim), pincode empty or
/// six digits not starting with 0, `showInEmails` a boolean when given; other keys dropped.
fn store_address(v: &Value) -> Option<Map<String, Value>> {
    let o = v.as_object()?;
    let mut out = Map::new();
    for (k, max, dflt) in [("line1", 200, ""), ("line2", 200, ""), ("city", 100, ""), ("state", 100, ""), ("pincode", usize::MAX, ""), ("country", 2, "IN")] {
        let s = match o.get(k) {
            None => dflt.to_string(),
            Some(Value::String(s)) => super::input::js_trim(s).to_string(),
            Some(_) => return None,
        };
        if s.encode_utf16().count() > max {
            return None;
        }
        if k == "pincode" && !s.is_empty() {
            let b = s.as_bytes();
            if !(b.len() == 6 && (b'1'..=b'9').contains(&b[0]) && b.iter().all(u8::is_ascii_digit)) {
                return None;
            }
        }
        out.insert(k.to_string(), Value::String(s));
    }
    match o.get("showInEmails") {
        None => {}
        Some(Value::Bool(b)) => {
            out.insert("showInEmails".into(), Value::Bool(*b));
        }
        Some(_) => return None,
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn address_like_zod() {
        let a = store_address(&json!({})).unwrap();
        assert_eq!(a["country"], "IN");
        assert_eq!(a["line1"], "");
        let a = store_address(&json!({ "line1": "  12 MG Road ", "pincode": " 110001", "extra": 1 })).unwrap();
        assert_eq!(a["line1"], "12 MG Road");
        assert_eq!(a["pincode"], "110001");
        assert!(a.get("extra").is_none());
        assert!(store_address(&json!({ "pincode": "012345" })).is_none());
        assert!(store_address(&json!({ "pincode": "12345" })).is_none());
        assert!(store_address(&json!({ "country": "IND" })).is_none());
        assert!(store_address(&json!({ "city": 5 })).is_none());
        assert!(store_address(&json!({ "showInEmails": "yes" })).is_none());
        assert!(store_address(&json!("x")).is_none());
    }

    #[test]
    fn defaults_parse_with_a_seller() {
        let s = parse_settings(&json!({ "seller": { "legalName": "Waimers", "gstin": "", "stateCode": "HR", "line1": "", "line2": "", "city": "", "pincode": "", "email": "", "phone": "" } })).unwrap();
        assert_eq!(s["seller"]["legalName"], "Waimers");
    }
}
