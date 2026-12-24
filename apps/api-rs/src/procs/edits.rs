//! Simple field edits: `customers.update` (name, email, note, tags, business name, clearing the
//! phone or GSTIN) and `products.update` (title, handle kept, vendor, type, status, serials), each
//! with the outbox events and the activity row TS writes. Anything with more behind it falls
//! back before or instead of committing: marketing consent, a new phone, a GSTIN to check, a
//! taken email, a handle change (redirects), a name/type/vendor change while the store has
//! automatic collections.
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
fn zod_email(s: &str) -> bool {
    let re = regex::Regex::new(
        r"^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$",
    )
    .expect("email regex");
    re.is_match(s)
}

async fn outbox(ctx: &Ctx<'_>, kind: &str, payload: Value) -> R<()> {
    ctx.tx
        .execute(
            &format!(r#"insert into "outbox_event" ("id", "store_id", "type", "payload") values ({NEW_ID_SQL}, $1, $2, $3)"#),
            &[&ctx.scope.member.store_id, &kind, &payload],
        )
        .await
        .map_err(db_err)?;
    Ok(())
}

/// `new Date()` as Drizzle sends it: milliseconds.
fn now_ms() -> chrono::DateTime<chrono::Utc> {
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
    if i.raw().get("acceptsMarketing").is_some() {
        return Err(bad_input("acceptsMarketing goes through the consent writer (TS)"));
    }
    let Some(_) = ctx.keys.current.as_deref() else { return Err(bad_input("no SETTINGS_SECRET")) };
    let name = nullable_str(&i, "name", true, 0, 200)?;
    let email = match i.raw().get("email") {
        None => None,
        Some(Value::Null) => Some(None),
        // Only a plain address Zod surely takes (no spaces to trim, its pattern, short enough).
        Some(Value::String(s)) if s.as_str() == js_trim(s) && s.len() <= 254 && zod_email(s) => Some(Some(s.to_lowercase())),
        Some(_) => return Err(bad_input("email")),
    };
    let phone = match i.raw().get("phone") {
        None => None,
        Some(Value::Null) => Some(()),
        Some(_) => return Err(bad_input("phone: a new number is TS's (lenientPhone, encryption)")),
    };
    let tags = i.opt_arr("tags", 0, 50, str_item(1, 40))?;
    let note = nullable_str(&i, "note", true, 0, 2000)?;
    let gstin = match nullable_str(&i, "gstin", true, 0, 20)? {
        None => None,
        Some(None) => Some(()),
        Some(Some(g)) if g.is_empty() => Some(()),
        Some(Some(_)) => return Err(bad_input("gstin: checked by validateGstin (TS)")),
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
    if gstin.is_some() {
        sets.push(("gstin", Box::new(None::<String>)));
    }
    if phone.is_some() {
        sets.push(("phone", Box::new(None::<String>)));
        sets.push(("phone_index", Box::new(None::<String>)));
        sets.push(("phone_verified_at", Box::new(None::<chrono::DateTime<chrono::Utc>>)));
    }
    sets.push(("updated_at", Box::new(now_ms())));
    let before: Option<Vec<String>> = if tags.is_some() {
        ctx.tx
            .query_opt(r#"select "tags" from "customer" where "customer"."id" = $1"#, &[&id])
            .await
            .map_err(db_err)?
            .map(|r| r.get(0))
    } else {
        None
    };
    let cols: Vec<String> = CUSTOMER_COLS.iter().map(|(_, c)| format!(r#""{c}""#)).collect();
    let q = format!(
        r#"update "customer" set {} where "customer"."id" = ${} returning {}"#,
        set_sql(&sets, 1),
        sets.len() + 1,
        cols.join(", ")
    );
    let mut params: Vec<&(dyn ToSql + Sync)> = sets.iter().map(|(_, b)| b.as_ref() as &(dyn ToSql + Sync)).collect();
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
    if title.is_some() || vendor.is_some() || ptype.is_some() {
        let auto: i64 = tx
            .query_one(r#"select count(*) from "collection" where "collection"."kind" = 'automatic'"#, &[])
            .await
            .map_err(db_err)?
            .get(0);
        if auto > 0 {
            return Err(bad_input("automatic collections to re-sync (TS)"));
        }
    }
    let before = tx
        .query_opt(r#"select "handle", "status" from "product" where "product"."id" = $1"#, &[&id])
        .await
        .map_err(db_err)?;
    let before_handle: Option<String> = before.as_ref().map(|r| r.get(0));
    let before_status: Option<String> = before.as_ref().map(|r| r.get(1));
    if let (Some(new), Some(old)) = (&handle, &before_handle) {
        if new != old {
            return Err(bad_input("handle change leaves a redirect (TS)"));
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
            let sid = id.to_string();
            outbox(ctx, "catalog.products_changed", json!({ "productIds": [sid] })).await?;
            outbox(ctx, "product.updated", json!({ "productId": sid })).await?;
            let after: String = r.get(13);
            let live = after == "active" && matches!(before_status.as_deref(), None | Some("draft"));
            if before.is_some() && live {
                outbox(ctx, "product.published", json!({ "productId": sid })).await?;
            }
            V::O(PRODUCT_COLS.iter().enumerate().map(|(n, (k, _))| (k.to_string(), cell(&r, n))).collect())
        }
    };
    record_change(ctx, "products.update", &i, &out).await;
    Ok(out)
}
