//! Settings reads: `store.origin` (the shop's public address) and `store.getGeneral` (Settings ›
//! General form, core `presentStoreGeneral`).
use super::{query_opt_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use serde_json::Value;

/// `store.origin`: `https://<live primary domain>`, else STOREFRONT_URL's origin.
pub async fn origin(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::S(super::drafts::storefront_origin(ctx).await?))
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `StoreAddressSchema.safeParse(row.address ?? {})`: None when it fails (the form then shows
/// the empty address).
fn store_address(v: Option<&Value>) -> Option<V> {
    let empty = serde_json::Map::new();
    let o = match v {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(o)) => o,
        Some(_) => return None,
    };
    let text = |k: &str, max: usize, default: &str| -> Option<String> {
        match o.get(k) {
            None => Some(default.to_string()),
            Some(Value::String(s)) => {
                let t = js_trim(s);
                (t.encode_utf16().count() <= max).then(|| t.to_string())
            }
            Some(_) => None,
        }
    };
    let pincode = text("pincode", usize::MAX, "")?;
    let pin_ok = pincode.is_empty() || regex::Regex::new(r"^[1-9][0-9]{5}$").expect("pin").is_match(&pincode);
    if !pin_ok {
        return None;
    }
    let mut out = V::obj()
        .set("line1", text("line1", 200, "")?)
        .set("line2", text("line2", 200, "")?)
        .set("city", text("city", 100, "")?)
        .set("state", text("state", 100, "")?)
        .set("pincode", pincode)
        .set("country", text("country", 2, "IN")?);
    match o.get("showInEmails") {
        None => {}
        Some(Value::Bool(b)) => out = out.set("showInEmails", *b),
        Some(_) => return None,
    }
    Some(out.build())
}

/// `store.getGeneral`.
pub async fn general(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let row = query_opt_c(
        ctx,
        r#"select "name", "currency", "contact_email", "contact_phone", "address", "gstin", "timezone", "gst_rate_percent", "money_format" from "store" where "store"."id" = $1"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let Some(r) = row else { return Ok(V::Null) };
    let address: Option<Value> = r.get(4);
    let address = store_address(address.as_ref()).unwrap_or_else(|| store_address(None).expect("empty address"));
    Ok(V::obj()
        .set("name", r.get::<_, String>(0))
        .set("currency", r.get::<_, String>(1))
        .set("contactEmail", r.get::<_, Option<String>>(2).unwrap_or_default())
        .set("contactPhone", r.get::<_, Option<String>>(3).unwrap_or_default())
        .set("address", address)
        .set("gstin", r.get::<_, Option<String>>(5).unwrap_or_default())
        .set("timezone", r.get::<_, String>(6))
        .set("gstRatePercent", r.get::<_, Option<i32>>(7).map(i64::from).unwrap_or(18))
        .set("moneyFormat", r.get::<_, Option<String>>(8).unwrap_or_default())
        .build())
}
