//! `shipFromFor` (core shipping/ship-from.ts): where a courier collects a parcel (and brings a
//! return back to). Shared by the booking, return-pickup and push flows.

use super::kit_writes_a::back;
use super::{query_opt_c, R};
use crate::Ctx;
use serde_json::{json, Map, Value};
use uuid::Uuid;

/// `ShipFrom`: `address` is a `ShipmentAddress` JSON object (line2 left out when empty).
pub struct ShipFrom {
    pub address: Value,
    pub pickup_location_name: Option<String>,
    pub location_id: Option<Uuid>,
}

/// `input` of `shipFromFor`.
pub struct ShipFromArgs<'a> {
    /// `order.tax_origin` JSON (null for none).
    pub tax_origin: Option<&'a Value>,
    pub location_id: Option<Uuid>,
    pub store_address: bool,
    /// `parseShippingSettings(store.shipping)` as JSON (`courier_core::shipping_settings`).
    pub settings: &'a Value,
    pub store_name: &'a str,
}

fn s_of<'a>(v: &'a Value, path: &[&str]) -> &'a str {
    let mut cur = v;
    for k in path {
        match cur.get(k) {
            Some(x) => cur = x,
            None => return "",
        }
    }
    cur.as_str().unwrap_or("")
}

fn put_line2(m: &mut Map<String, Value>, line2: &str) {
    // `line2 || undefined`
    if !line2.is_empty() {
        m.insert("line2".into(), json!(line2));
    }
}

/// `storeFallback` is used only when the dispatch address has no street. TS then reads Store
/// details and maps its state name through `stateCode`, which is not ported: hand back when it
/// would apply.
async fn store_fallback_applies(ctx: &Ctx<'_>, settings: &Value) -> R<bool> {
    if !super::courier_js::js_trim(s_of(settings, &["policy", "warehouse", "line1"])).is_empty() {
        return Ok(false);
    }
    let row = query_opt_c(ctx, r#"select "address" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Option<Value> = row.and_then(|r| r.get(0));
    let Some(a) = super::store_reads::store_address(raw.as_ref()) else { return Ok(false) };
    let a = crate::rpc::encode(&a, &mut Vec::new(), &mut Vec::new());
    if super::courier_js::js_trim(s_of(&a, &["line1"])).is_empty() {
        return Ok(false);
    }
    let origin = s_of(settings, &["policy", "originPincode"]);
    let pin = s_of(&a, &["pincode"]);
    if !origin.is_empty() && !pin.is_empty() && pin != origin {
        return Ok(false);
    }
    Ok(true)
}

async fn store_wide(ctx: &Ctx<'_>, settings: &Value, store_name: &str) -> R<ShipFrom> {
    if store_fallback_applies(ctx, settings).await? {
        return Err(back("ship from: Store details address fallback (stateCode)"));
    }
    let w = |k: &str| s_of(settings, &["policy", "warehouse", k]).to_string();
    let name = w("name");
    let mut m = Map::new();
    m.insert("name".into(), json!(if name.is_empty() { store_name.to_string() } else { name }));
    m.insert("line1".into(), json!(w("line1")));
    put_line2(&mut m, &w("line2"));
    m.insert("city".into(), json!(w("city")));
    m.insert("state".into(), json!(w("state")));
    m.insert("pincode".into(), json!(s_of(settings, &["policy", "originPincode"])));
    m.insert("country".into(), json!("IN"));
    m.insert("phone".into(), json!(w("phone")));
    Ok(ShipFrom { address: Value::Object(m), pickup_location_name: None, location_id: None })
}

fn trimmed(v: &Option<String>) -> bool {
    v.as_deref().is_some_and(|s| !super::courier_js::js_trim(s).is_empty())
}

/// `shipFromFor(tx, input)`.
pub async fn ship_from_for(ctx: &Ctx<'_>, a: ShipFromArgs<'_>) -> R<ShipFrom> {
    if a.store_address {
        return store_wide(ctx, a.settings, a.store_name).await;
    }
    let tax_loc = match a.tax_origin.and_then(|t| t.get("locationId")) {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(Uuid::parse_str(s).map_err(|_| back("ship from: taxOrigin.locationId is not a uuid"))?),
        Some(_) => return Err(back("ship from: taxOrigin.locationId is not text")),
    };
    let id = a.location_id.or(tax_loc);
    let cols = r#""location"."id", "location"."name", "location"."line1", "location"."line2", "location"."city", "location"."state_code", "location"."pincode", "location"."country", "location"."phone", "location"."courier_pickup""#;
    let row = match id {
        // rust-api-ok: column list is a fixed literal
        Some(id) => query_opt_c(ctx, &format!(r#"select {cols} from "location" where "location"."id" = $1 and "location"."store_id" = $2"#), &[&id, &ctx.scope.member.store_id]).await?,
        None => {
            // rust-api-ok: column list is a fixed literal
            let rows = super::query_c(ctx, &format!(r#"select {cols} from "location" where "location"."is_default" = true and "location"."store_id" = $1"#), &[&ctx.scope.member.store_id]).await?;
            if rows.len() > 1 {
                return Err(back("ship from: several default locations (TS takes whichever Postgres returns first)"));
            }
            rows.into_iter().next()
        }
    };
    let Some(loc) = row else { return store_wide(ctx, a.settings, a.store_name).await };
    let line1: Option<String> = loc.get(2);
    let city: Option<String> = loc.get(4);
    let state: Option<String> = loc.get(5);
    let pincode: Option<String> = loc.get(6);
    let pickup: Option<Value> = loc.get(9);
    let pickup = match pickup {
        None | Some(Value::Null) => None,
        Some(Value::Object(m)) => Some(m),
        Some(_) => return Err(back("ship from: courier_pickup is not an object")),
    };
    let full = trimmed(&line1) && trimmed(&city) && trimmed(&state) && trimmed(&pincode);
    let Some(pickup) = pickup.filter(|_| full) else { return store_wide(ctx, a.settings, a.store_name).await };
    let ps = |k: &str| -> R<String> {
        match pickup.get(k) {
            None | Some(Value::Null) => Ok(String::new()),
            Some(Value::String(s)) => Ok(s.clone()),
            Some(_) => Err(back(format!("ship from: courier_pickup.{k} is not text"))),
        }
    };
    let name: String = loc.get(1);
    let line2: Option<String> = loc.get(3);
    let country: Option<String> = loc.get(7);
    let phone: Option<String> = loc.get(8);
    let contact = ps("contactName")?;
    let pick_phone = ps("phone")?;
    let mut m = Map::new();
    m.insert("name".into(), json!(if contact.is_empty() { name } else { contact }));
    m.insert("line1".into(), json!(line1.unwrap_or_default()));
    put_line2(&mut m, line2.as_deref().unwrap_or(""));
    m.insert("city".into(), json!(city.unwrap_or_default()));
    m.insert("state".into(), json!(state.unwrap_or_default()));
    m.insert("pincode".into(), json!(pincode.unwrap_or_default()));
    let country = country.unwrap_or_default();
    m.insert("country".into(), json!(if country.is_empty() { "IN".to_string() } else { country }));
    let phone = if !pick_phone.is_empty() {
        pick_phone
    } else if let Some(p) = phone.filter(|p| !p.is_empty()) {
        p
    } else {
        s_of(a.settings, &["policy", "warehouse", "phone"]).to_string()
    };
    m.insert("phone".into(), json!(phone));
    let pickup_name = ps("pickupName")?;
    Ok(ShipFrom {
        address: Value::Object(m),
        pickup_location_name: (!pickup_name.is_empty()).then_some(pickup_name),
        location_id: Some(loc.get(0)),
    })
}
