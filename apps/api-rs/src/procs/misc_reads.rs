//! Small admin reads: `orders.sheet` (the list's sheet/print view, `orderSheet`),
//! `orders.findEmailOwner` (core `emailOwnerForOrder`), `customers.lookupPincode` (the PIN code
//! directory file, `@commerce/shipping/pincode-directory`) and `dashboard.cards` (core
//! `listHomeCards`: the stored smart cards, best first).
use super::input::uuid_item;
use super::{cell, query_c, query_opt_c, In, R};
use crate::rpc::{Out, V};
use crate::Ctx;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `orders.sheet`: the given orders in the given order (a repeated id repeats; drafts and
/// unknown ids are skipped). Ids match as sent, like TS's `Map` lookup.
pub async fn order_sheet(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let ids = i.opt_arr("ids", 1, 5000, uuid_item)?.ok_or_else(|| super::bad_input("ids"))?;
    let uuids: Vec<uuid::Uuid> = ids.iter().filter_map(|s| s.parse().ok()).collect();
    let rows = query_c(
        ctx,
        r#"select "order"."id", "order"."number", "order"."placed_at", "order"."email", "order"."phone", "order"."tags", "order"."total_paise", "order"."payment_status", "order"."fulfillment_status", "order"."status", "order"."imported_from", "address"."id", "address"."name", "address"."line1", "address"."line2", "address"."city", "address"."state_code", "address"."pincode", "customer"."name" from "order" left join "address" on "address"."id" = "order"."shipping_address_id" left join "customer" on "customer"."id" = "order"."customer_id" where ("order"."id" = any($1) and "order"."status" <> 'draft')"#,
        &[&uuids],
    )
    .await?;
    let by: HashMap<String, &tokio_postgres::Row> = rows.iter().map(|r| (r.get::<_, uuid::Uuid>(0).to_string(), r)).collect();
    let text = |r: &tokio_postgres::Row, k: usize| r.get::<_, Option<String>>(k);
    let mut out = Vec::new();
    for id in &ids {
        let Some(r) = by.get(id.as_str()) else { continue };
        let address = if r.get::<_, Option<uuid::Uuid>>(11).is_none() {
            V::Null
        } else {
            V::obj()
                .set("line1", text(r, 13).unwrap_or_default())
                .set("line2", cell(r, 14))
                .set("city", text(r, 15).unwrap_or_default())
                .set("stateCode", text(r, 16).unwrap_or_default())
                .set("pincode", text(r, 17).unwrap_or_default())
                .build()
        };
        let tags = if r.get::<_, Option<Vec<String>>>(5).is_some() { cell(r, 5) } else { V::A(vec![]) };
        out.push(
            V::obj()
                .set("id", cell(r, 0))
                .set("number", cell(r, 1))
                .set("placedAt", cell(r, 2))
                .set("name", text(r, 12).or_else(|| text(r, 18)).unwrap_or_default())
                .set("email", text(r, 3).unwrap_or_default())
                .set("phone", text(r, 4).unwrap_or_default())
                .set("address", address)
                .set("tags", tags)
                .set("totalPaise", cell(r, 6))
                .set("paymentStatus", cell(r, 7))
                .set("fulfillmentStatus", cell(r, 8))
                .set("status", cell(r, 9))
                .set("imported", text(r, 10).is_some())
                .build(),
        );
    }
    Ok(V::A(out))
}

/// `orders.findEmailOwner`: another live customer who already has this email, else null.
/// It also needs customers.read (`can(ORDERS_READ, () => [CUSTOMERS_READ])`): without it TS refuses.
pub async fn find_email_owner(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let order_id: uuid::Uuid = i.uuid("orderId")?.parse().map_err(|_| super::bad_input("orderId"))?;
    let email = i.opt_str("email", 0, 200)?.ok_or_else(|| super::bad_input("email"))?;
    if !ctx.scope.can("customers.read") {
        return Err(Out::Fallback("needs customers.read too".into()));
    }
    let email = js_trim(&email).to_lowercase();
    if email.is_empty() {
        return Ok(V::Null);
    }
    let Some(o) = query_opt_c(ctx, r#"select "customer_id" from "order" where "order"."id" = $1"#, &[&order_id]).await? else {
        return Ok(V::Null);
    };
    let customer_id: Option<uuid::Uuid> = o.get(0);
    let owner = query_opt_c(
        ctx,
        r#"select "id", "name", "email" from "customer" where (lower("customer"."email") = $1 and "customer"."anonymised_at" is null and "customer"."merged_into_id" is null) limit 1"#,
        &[&email],
    )
    .await?;
    Ok(match owner {
        Some(r) if Some(r.get::<_, uuid::Uuid>(0)) != customer_id => {
            V::obj().set("id", cell(&r, 0)).set("name", cell(&r, 1)).set("email", cell(&r, 2)).build()
        }
        _ => V::Null,
    })
}

const PINCODE_DIRECTORY_FILE: &str = "packages/shipping/data/pincode-directory.json.gz";

/// PIN code → (district, state code), read once. Err: no file found here (TS may still find
/// one from its own folder) or a malformed file; either way the call goes back to TS.
static DIRECTORY: OnceLock<Result<HashMap<i64, (String, String)>, String>> = OnceLock::new();

fn read_directory() -> Result<HashMap<i64, (String, String)>, String> {
    use std::io::Read;
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    let mut candidates = Vec::new();
    if let Ok(p) = std::env::var("PINCODE_DIRECTORY_PATH") {
        let p = p.trim();
        if !p.is_empty() {
            candidates.push(cwd.join(p));
        }
    }
    candidates.push(cwd.join(PINCODE_DIRECTORY_FILE));
    candidates.push(cwd.join("../..").join(PINCODE_DIRECTORY_FILE));
    let path = candidates.into_iter().find(|p| p.exists()).ok_or("no PIN code directory file")?;
    let raw = std::fs::read(&path).map_err(|e| e.to_string())?;
    let text = if path.to_string_lossy().ends_with(".gz") {
        let mut s = String::new();
        flate2::read::GzDecoder::new(&raw[..]).read_to_string(&mut s).map_err(|e| e.to_string())?;
        s
    } else {
        String::from_utf8(raw).map_err(|e| e.to_string())?
    };
    let file: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let (Some(1), Some(districts), Some(rows)) = (file.get("v").and_then(Value::as_i64), file.get("districts").and_then(Value::as_array), file.get("rows").and_then(Value::as_array)) else {
        return Err("Not a version 1 PIN code directory".into());
    };
    let mut index = HashMap::new();
    for row in rows {
        let bad = || format!("Malformed PIN code directory row {row}");
        let r = row.as_array().ok_or_else(bad)?;
        let pin = r.first().and_then(Value::as_f64).ok_or_else(bad)?;
        let d = r.get(1).and_then(Value::as_u64).ok_or_else(bad)?;
        let district = districts.get(d as usize).and_then(Value::as_str).ok_or_else(bad)?;
        let state = r.get(2).and_then(Value::as_str).ok_or_else(bad)?;
        if pin.fract() != 0.0 {
            continue; // never matches a six-digit lookup
        }
        index.insert(pin as i64, (district.to_string(), state.to_string()));
    }
    Ok(index)
}

/// `customers.lookupPincode`: `{ city, stateCode }` for a known PIN code, else null.
pub async fn lookup_pincode(_ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let pin = i.opt_str("pincode", 0, usize::MAX)?.ok_or_else(|| super::bad_input("pincode"))?;
    let ok = pin.len() == 6 && pin.bytes().all(|b| b.is_ascii_digit()) && !pin.starts_with('0');
    if !ok {
        return Err(super::bad_input("pincode"));
    }
    let dir = DIRECTORY.get_or_init(read_directory).as_ref().map_err(|e| Out::Fallback(e.clone()))?;
    let n: i64 = pin.parse().map_err(|_| super::bad_input("pincode"))?;
    Ok(match dir.get(&n) {
        Some((district, state)) => V::obj().set("city", district.clone()).set("stateCode", state.clone()).build(),
        None => V::Null,
    })
}

/// A stored JSON value as JS reads it back: whole floats print as integers.
fn js_json(v: &Value) -> Value {
    match v {
        Value::Number(n) if !n.is_i64() && !n.is_u64() => {
            let f = n.as_f64().unwrap_or(0.0);
            if f.fract() == 0.0 && f.abs() < 9.0e15 {
                Value::from(f as i64)
            } else {
                v.clone()
            }
        }
        Value::Array(a) => Value::Array(a.iter().map(js_json).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), js_json(x))).collect()),
        _ => v.clone(),
    }
}

const HOME_CARD_KINDS: &[&str] = &[
    "old_unfulfilled",
    "restock_bestseller",
    "weak_product_page",
    "stale_collection",
    "abandoned_checkouts",
    "product_trending",
    "repeat_buyers",
];

/// `dashboard.cards` (`listHomeCards`): stored, undismissed cards that still parse, a
/// `stale_collection` card only while its collection is live, highest priority first.
pub async fn home_cards(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let rows = query_c(ctx, r#"select "data" from "home_card" where "home_card"."dismissed_at" is null"#, &[]).await?;
    let mut cards: Vec<Value> = Vec::new();
    for r in &rows {
        let data: Value = r.get(0);
        let parsed = match &data {
            Value::Object(o) => matches!(o.get("key"), Some(Value::String(_))) && matches!(o.get("kind"), Some(Value::String(k)) if HOME_CARD_KINDS.contains(&k.as_str())),
            _ => false,
        };
        if parsed {
            cards.push(data);
        }
    }
    let mut stale: Vec<uuid::Uuid> = Vec::new();
    for c in &cards {
        if c["kind"] == "stale_collection" {
            // An id that is not a uuid fails in Postgres for TS; leave that to TS.
            let id = c.get("collectionId").and_then(Value::as_str).and_then(|s| uuid_item(&Value::String(s.into()))).and_then(|s| s.parse::<uuid::Uuid>().ok());
            stale.push(id.ok_or_else(|| Out::Fallback("stale card without a uuid".into()))?);
        }
        // A missing or non-number priority sorts by NaN in JS (order up to the engine).
        if !c.get("priority").map(Value::is_number).unwrap_or(false) {
            return Err(Out::Fallback("card without a number priority".into()));
        }
    }
    let live: HashSet<String> = if stale.is_empty() {
        HashSet::new()
    } else {
        query_c(ctx, r#"select "id" from "collection" where ("collection"."id" = any($1) and "collection"."status" = 'active')"#, &[&stale])
            .await?
            .iter()
            .map(|r| r.get::<_, uuid::Uuid>(0).to_string())
            .collect()
    };
    let mut kept: Vec<Value> = cards
        .into_iter()
        .filter(|c| {
            c["kind"] != "stale_collection"
                || c["collectionId"].as_str().map(|s| live.contains(s)).unwrap_or(false)
        })
        .collect();
    let pri = |c: &Value| c["priority"].as_f64().unwrap_or(0.0);
    kept.sort_by(|a, b| pri(b).partial_cmp(&pri(a)).unwrap_or(std::cmp::Ordering::Equal));
    Ok(V::A(kept.iter().map(|c| V::J(js_json(c))).collect()))
}

/// `pincodeDirectoryInstalled()` when Rust can tell: Ok(true) with the file read; Err (no file
/// here, or a broken one) hands back, as TS may find one from its own folder.
pub(super) fn pincode_directory_installed() -> Result<bool, String> {
    DIRECTORY.get_or_init(read_directory).as_ref().map(|_| true).map_err(|e| e.clone())
}
