//! Simple field edits: `customers.update` (name, email, note, tags, business name, GSTIN
//! checked like `validateGstin`, clearing or setting an Indian mobile as the phone, email marketing consent through the consent
//! writer) and `products.update` (title, handle with its redirects and menus, vendor, type,
//! status, serials, then the automatic collections re-sync), each with the outbox events and the
//! activity row TS writes. What falls back, before any write: a phone abroad, a taken email, a
//! taken handle, an old handle or menu TS's path rules would treat differently, rules TS cannot
//! read.
use super::customers::CUSTOMER_COLS;
use super::input::str_item;
use super::products::PRODUCT_COLS;
use super::writes::{record_change, NEW_ID_SQL};
use super::{bad_input, cell, db_err, In, R};
use crate::rpc::V;
use crate::Ctx;
use serde_json::{json, Value};
use tokio_postgres::types::ToSql;

fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// A `.nullable().optional()` string: None absent, Some(None) null, Some(Some(s)) the value
/// (trimmed when `trim`), length checked in UTF-16 units like JS.
fn nullable_str(i: &In, k: &str, trim: bool, min: usize, max: usize) -> R<Option<Option<String>>> {
    match i.raw().get(k) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(s)) => {
            let t = if trim { js_trim(s) } else { s.as_str() };
            let n = t.encode_utf16().count();
            if n < min || n > max {
                return Err(bad_input(k));
            }
            Ok(Some(Some(t.to_string())))
        }
        Some(_) => Err(bad_input(k)),
    }
}

/// Zod 4's `z.email()` pattern.
pub(super) fn zod_email(s: &str) -> bool {
    let re = regex::Regex::new(
        r"^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$",
    )
    .expect("email regex");
    re.is_match(s)
}

async fn outbox(ctx: &Ctx<'_>, kind: &str, payload: Value) -> R<()> {
    super::exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "outbox_event" ("id", "store_id", "type", "payload") values ({NEW_ID_SQL}, $1, $2, $3)"#),
        &[&ctx.scope.member.store_id, &kind, &payload],
    )
    .await?;
    Ok(())
}

/// `new Date()` as Drizzle sends it: milliseconds.
pub(super) fn now_ms() -> chrono::DateTime<chrono::Utc> {
    let n = chrono::Utc::now();
    chrono::DateTime::from_timestamp_millis(n.timestamp_millis()).unwrap_or(n)
}

type Sets = Vec<(&'static str, Box<dyn ToSql + Sync + Send>)>;

fn set_sql(sets: &Sets, first: usize) -> String {
    sets.iter().enumerate().map(|(n, (c, _))| format!(r#""{c}" = ${}"#, n + first)).collect::<Vec<_>>().join(", ")
}

pub async fn update_customer(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("id")?).map_err(|_| bad_input("id"))?;
    let accepts = i.opt_bool("acceptsMarketing")?;
    let Some(_) = ctx.keys.current.as_deref() else { return Err(bad_input("no SETTINGS_SECRET")) };
    let name = nullable_str(&i, "name", true, 0, 200)?;
    let email = match i.raw().get("email") {
        None => None,
        Some(Value::Null) => Some(None),
        // Only a plain address Zod surely takes (no spaces to trim, its pattern, short enough).
        Some(Value::String(s)) if s.as_str() == js_trim(s) && s.len() <= 254 && zod_email(s) => Some(Some(s.to_lowercase())),
        Some(_) => return Err(bad_input("email")),
    };
    // `lenientPhone(30)`: blank clears; an Indian mobile becomes E.164 (`+91` and the ten digits,
    // what libphonenumber makes of any number `normaliseMobile` reads). A number abroad, or text
    // kept as typed, is TS's.
    let phone: Option<Option<String>> = match i.raw().get("phone") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(s)) if js_trim(s).is_empty() => Some(None),
        Some(Value::String(s)) if js_trim(s).encode_utf16().count() <= 30 => match super::customers::normalise_mobile(js_trim(s)) {
            Some(m) => Some(Some(format!("+91{m}"))),
            None => return Err(bad_input("phone: not an Indian mobile (libphonenumber)")),
        },
        Some(_) => return Err(bad_input("phone: refused or not text (TS answers)")),
    };
    let tags = i.opt_arr("tags", 0, 50, str_item(1, 40))?;
    let note = nullable_str(&i, "note", true, 0, 2000)?;
    // `parseGstin`: blank clears, else `validateGstin` (refused after the taken-email check).
    let gstin: Option<Result<Option<String>, &'static str>> = match nullable_str(&i, "gstin", true, 0, 20)? {
        None => None,
        Some(None) => Some(Ok(None)),
        Some(Some(g)) if js_trim(&g).is_empty() => Some(Ok(None)),
        Some(Some(g)) => Some(validate_gstin(&g).map(Some)),
    };
    let business = nullable_str(&i, "businessName", true, 0, 120)?;
    if let Some(Some(e)) = &email {
        if !e.is_empty() {
            let taken = ctx
                .tx
                .query_opt(
                    r#"select "id" from "customer" where ("customer"."id" <> $1 and lower("customer"."email") = $2) limit 1"#,
                    &[&id, &js_trim(e).to_lowercase()],
                )
                .await
                .map_err(db_err)?;
            if taken.is_some() {
                return Err(bad_input("email taken: TS answers CONFLICT"));
            }
        }
    }
    let gstin = match gstin {
        None => None,
        Some(Ok(v)) => Some(v),
        Some(Err(why)) => {
            return Err(super::Out::Err(
                crate::rpc::RpcError::new("BAD_REQUEST", 400, why).with_data(json!({ "field": "gstin" })),
            ))
        }
    };
    if let Some(granted) = accepts {
        set_email_consent(ctx, id, granted).await?;
    }
    let mut sets: Sets = Vec::new();
    if let Some(v) = name {
        sets.push(("name", Box::new(v)));
    }
    if let Some(v) = email {
        sets.push(("email", Box::new(v)));
    }
    if let Some(t) = &tags {
        sets.push(("tags", Box::new(t.clone())));
    }
    if let Some(v) = note {
        sets.push(("note", Box::new(v)));
    }
    if let Some(v) = business {
        // `rest.businessName || null`
        sets.push(("business_name", Box::new(v.filter(|s| !s.is_empty()))));
    }
    if let Some(v) = gstin {
        sets.push(("gstin", Box::new(v)));
    }
    // A typed number keeps its proof only when it is the same number (`phone_index` unchanged).
    let mut keep_proof: Option<String> = None;
    match &phone {
        None => {}
        Some(None) => {
            sets.push(("phone", Box::new(None::<String>)));
            sets.push(("phone_index", Box::new(None::<String>)));
            sets.push(("phone_verified_at", Box::new(None::<chrono::DateTime<chrono::Utc>>)));
        }
        Some(Some(p)) => {
            let secret = ctx.keys.current.clone().ok_or_else(|| bad_input("no SETTINGS_SECRET"))?;
            let index = crate::crypto::phone_blind_index(p, &secret);
            sets.push(("phone", Box::new(Some(crate::crypto::encrypt_secret(p, &secret)))));
            sets.push(("phone_index", Box::new(Some(index.clone()))));
            keep_proof = Some(index);
        }
    }
    sets.push(("updated_at", Box::new(now_ms())));
    let before: Option<Vec<String>> = if tags.is_some() {
        super::query_opt_c(ctx, r#"select "tags" from "customer" where "customer"."id" = $1"#, &[&id]).await?.map(|r| r.get(0))
    } else {
        None
    };
    let cols: Vec<String> = CUSTOMER_COLS.iter().map(|(_, c)| format!(r#""{c}""#)).collect();
    let mut set_clause = set_sql(&sets, 1);
    let mut next = sets.len() + 1;
    if keep_proof.is_some() {
        set_clause.push_str(&format!(r#", "phone_verified_at" = case when "customer"."phone_index" = ${next} then "customer"."phone_verified_at" else null end"#));
        next += 1;
    }
    let q = format!(r#"update "customer" set {set_clause} where "customer"."id" = ${next} returning {}"#, cols.join(", "));
    let mut params: Vec<&(dyn ToSql + Sync)> = sets.iter().map(|(_, b)| b.as_ref() as &(dyn ToSql + Sync)).collect();
    if let Some(k) = &keep_proof {
        params.push(k);
    }
    params.push(&id);
    let row = ctx.tx.query_opt(&q, &params).await.map_err(db_err)?;
    let out = match row {
        None => V::Null,
        Some(r) => {
            if let Some(before) = before {
                let after: Vec<String> = r.get(10);
                let had: std::collections::HashSet<String> = before.iter().map(|t| t.to_lowercase()).collect();
                let has: std::collections::HashSet<String> = after.iter().map(|t| t.to_lowercase()).collect();
                let added: Vec<&String> = after.iter().filter(|t| !had.contains(&t.to_lowercase())).collect();
                let removed: Vec<&String> = before.iter().filter(|t| !has.contains(&t.to_lowercase())).collect();
                if !added.is_empty() || !removed.is_empty() {
                    outbox(ctx, "customer.tags_changed", json!({ "customerId": id.to_string(), "tagsAdded": added, "tagsRemoved": removed })).await?;
                }
            }
            let phone = crate::crypto::decrypt_phone(r.get(3), ctx.keys).map_err(bad_input)?;
            let fields: Vec<(String, V)> = CUSTOMER_COLS
                .iter()
                .enumerate()
                .map(|(n, (k, _))| (k.to_string(), if *k == "phone" { V::from(phone.clone()) } else { cell(&r, n) }))
                .collect();
            outbox(ctx, "customer.updated", json!({ "customerId": id.to_string() })).await?;
            V::O(fields)
        }
    };
    record_change(ctx, "customers.update", &i, &out).await;
    Ok(out)
}

pub async fn update_product(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("id")?).map_err(|_| bad_input("id"))?;
    let title = i.opt_str("title", 1, 200)?;
    let handle = i.opt_str("handle", 1, 200)?;
    if let Some(h) = &handle {
        let re = regex::Regex::new(r"^[a-z0-9]+(?:-[a-z0-9]+)*$").expect("handle regex");
        if !re.is_match(h) {
            return Err(bad_input("handle"));
        }
    }
    let vendor = nullable_str(&i, "vendor", false, 0, 100)?;
    let ptype = nullable_str(&i, "productType", false, 0, 100)?;
    let status = i.opt_enum("status", &["draft", "active", "archived"])?;
    let serials = i.opt_bool("trackSerials")?;
    let tx = ctx.tx;
    // Read and checked before anything is written; re-synced after the update.
    let rules = if title.is_some() || vendor.is_some() || ptype.is_some() {
        Some(super::collection_sync::load_rules(ctx).await?)
    } else {
        None
    };
    let before = super::query_opt_c(ctx, r#"select "handle", "status" from "product" where "product"."id" = $1"#, &[&id]).await?;
    let before_handle: Option<String> = before.as_ref().map(|r| r.get(0));
    let before_status: Option<String> = before.as_ref().map(|r| r.get(1));
    let mut moved = None;
    if let (Some(new), Some(old)) = (&handle, &before_handle) {
        if new != old {
            let taken = super::query_opt_c(ctx, r#"select 1 from "product" where "product"."handle" = $1 and "product"."id" <> $2 limit 1"#, &[new, &id]).await?;
            if taken.is_some() {
                return Err(bad_input("handle taken: TS answers the unique-index error"));
            }
            moved = super::handle_change::plan(ctx, old, new).await?;
        }
    }
    let mut sets: Sets = Vec::new();
    if let Some(v) = title {
        sets.push(("title", Box::new(v)));
    }
    if let Some(v) = handle {
        sets.push(("handle", Box::new(v)));
    }
    if let Some(v) = vendor {
        sets.push(("vendor", Box::new(v)));
    }
    if let Some(v) = ptype {
        sets.push(("product_type", Box::new(v)));
    }
    if let Some(v) = &status {
        sets.push(("status", Box::new(v.clone())));
    }
    if let Some(v) = serials {
        sets.push(("track_serials", Box::new(v)));
    }
    sets.push(("updated_at", Box::new(now_ms())));
    let cols: Vec<String> = PRODUCT_COLS.iter().map(|(_, c)| format!(r#""{c}""#)).collect();
    let q = format!(
        r#"update "product" set {} where "product"."id" = ${} returning {}"#,
        set_sql(&sets, 1),
        sets.len() + 1,
        cols.join(", ")
    );
    let mut params: Vec<&(dyn ToSql + Sync)> = sets.iter().map(|(_, b)| b.as_ref() as &(dyn ToSql + Sync)).collect();
    params.push(&id);
    let row = tx.query_opt(&q, &params).await.map_err(db_err)?;
    let out = match row {
        None => V::Null,
        Some(r) => {
            if let Some(p) = &moved {
                super::handle_change::apply(ctx, p).await?;
            }
            let sid = id.to_string();
            outbox(ctx, "catalog.products_changed", json!({ "productIds": [sid] })).await?;
            outbox(ctx, "product.updated", json!({ "productId": sid })).await?;
            let after: String = r.get(13);
            let live = after == "active" && matches!(before_status.as_deref(), None | Some("draft"));
            if before.is_some() && live {
                outbox(ctx, "product.published", json!({ "productId": sid })).await?;
            }
            let row = V::O(PRODUCT_COLS.iter().enumerate().map(|(n, (k, _))| (k.to_string(), cell(&r, n))).collect());
            if let Some(rules) = &rules {
                super::collection_sync::sync(ctx, rules).await?;
            }
            row
        }
    };
    record_change(ctx, "products.update", &i, &out).await;
    Ok(out)
}

const GST_CODES: [&str; 36] = [
    "01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20",
    "21", "22", "23", "24", "26", "27", "29", "30", "31", "32", "33", "34", "35", "36", "37", "38",
];

/// `validateGstin`: shape, state code, check character; Err(the message TS shows).
pub(super) fn validate_gstin(raw: &str) -> Result<String, &'static str> {
    let g = js_trim(raw).to_uppercase();
    let shape = regex::Regex::new(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$").expect("gstin regex");
    if !shape.is_match(&g) {
        return Err("A GSTIN has 15 characters, like 06AAACW1234A1Z5");
    }
    if !GST_CODES.contains(&&g[..2]) {
        return Err("The first two digits are not a GST state code");
    }
    const CHARSET: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let b = g.as_bytes();
    let mut sum = 0usize;
    for (i, c) in b[..14].iter().enumerate() {
        let v = CHARSET.iter().position(|x| x == c).unwrap_or(0);
        let p = v * if i % 2 == 0 { 1 } else { 2 };
        sum += p / 36 + p % 36;
    }
    if CHARSET[(36 - sum % 36) % 36] != b[14] {
        return Err("This GSTIN has a typo: its last character does not match the rest");
    }
    Ok(g)
}

/// `setMarketingConsent` for channel email, source admin, actor the signed-in staff member:
/// nothing when unchanged (a yes over an unsubscribe still counts) or the customer is erased.
async fn set_email_consent(ctx: &Ctx<'_>, id: uuid::Uuid, granted: bool) -> R<()> {
    let Some(row) =
        super::query_opt_c(ctx, r#"select "accepts_marketing", "anonymised_at", "unsubscribed_at" from "customer" where "customer"."id" = $1"#, &[&id]).await?
    else {
        return Ok(());
    };
    let current: bool = row.get(0);
    let erased: Option<chrono::DateTime<chrono::Utc>> = row.get(1);
    let unsubscribed: Option<chrono::DateTime<chrono::Utc>> = row.get(2);
    if erased.is_some() || (current == granted && !(granted && unsubscribed.is_some())) {
        return Ok(());
    }
    let at = now_ms();
    if granted {
        super::exec_c(
            ctx,
            r#"update "customer" set "accepts_marketing" = $1, "marketing_consent_at" = $2, "marketing_consent_source" = 'admin', "unsubscribed_at" = null, "updated_at" = $2 where "customer"."id" = $3"#,
            &[&granted, &at, &id],
        )
        .await?;
    } else {
        super::exec_c(ctx, r#"update "customer" set "accepts_marketing" = $1, "updated_at" = $2 where "customer"."id" = $3"#, &[&granted, &at, &id]).await?;
    }
    let store = ctx.scope.member.store_id;
    let actor = &ctx.session.user_id;
    super::exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "marketing_consent_event" ("id", "store_id", "customer_id", "channel", "granted", "source", "actor_type", "actor_id", "created_at") values ({NEW_ID_SQL}, $1, $2, 'email', $3, 'admin', 'staff', $4, $5)"#
        ),
        &[&store, &id, &granted, actor, &at],
    )
    .await?;
    if granted {
        outbox(ctx, "customer.subscribed", json!({ "customerId": id.to_string() })).await?;
    }
    let label = if js_trim(&ctx.session.name).is_empty() { ctx.session.email.clone() } else { js_trim(&ctx.session.name).to_string() };
    super::exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "privacy_audit_event" ("id", "store_id", "data_request_id", "customer_id", "actor_type", "actor_id", "actor_label", "action", "detail", "created_at") values ({NEW_ID_SQL}, $1, null, $2, 'staff', $3, $4, 'consent.changed', $5, $6)"#
        ),
        &[&store, &id, actor, &label, &json!({ "channel": "email", "granted": granted, "source": "admin" }), &at],
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::validate_gstin;

    #[test]
    fn gstin_like_ts() {
        let ok: Vec<char> = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ".chars().filter(|c| validate_gstin(&format!("27AAAAA0000A1Z{c}")).is_ok()).collect();
        assert_eq!(ok.len(), 1);
        assert_eq!(validate_gstin(&format!(" 27aaaaa0000a1z{} ", ok[0].to_ascii_lowercase())), Ok(format!("27AAAAA0000A1Z{}", ok[0])));
        assert!(validate_gstin("ABC").unwrap_err().starts_with("A GSTIN has"));
        assert!(validate_gstin("25AAAAA0000A1Z5").unwrap_err().starts_with("The first two"));
    }
}
