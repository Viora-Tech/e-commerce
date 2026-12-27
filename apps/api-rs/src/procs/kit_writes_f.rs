//! Writes, group F (customers, pure database): `customers.addNote`, `tagMany`, `addAddress`,
//! `updateAddress`, `setDefaultAddress`, `setDefaultBillingAddress`, `saveSegment`, `create`,
//! and `customerPrivacy.setConsent`, `setConsentMany`, `allowEmailAgain`, `createRequest`,
//! `updateRequest`. Nothing is sent to anyone. What hands back: a phone number to store on the
//! customer (TS encrypts it with a fresh IV), an address or customer TS's own checks would refuse
//! (TS answers the field errors), non-ASCII text where JS and Rust case or length rules could
//! differ, uppercase uuids (TS compares raw strings). Every success writes the activity row.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::{uid, uid_at};
use super::mo_values::js_trim;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::zparse::safe_parse;
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

pub(super) fn not_found(msg: &str) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// The staff member as TS's actor label: their name, else their email.
pub(super) fn staff_label(ctx: &Ctx<'_>) -> String {
    let name = js_trim(&ctx.session.name);
    if name.is_empty() {
        ctx.session.email.clone()
    } else {
        name.to_string()
    }
}

/// `assertCustomer` (routers/customers.ts).
async fn assert_customer(ctx: &Ctx<'_>, id: Uuid) -> R<()> {
    let found = query_opt_c(ctx, r#"select "id" from "customer" where "customer"."id" = $1"#, &[&id]).await?;
    if found.is_none() {
        return Err(not_found("Customer not found"));
    }
    Ok(())
}

// ---- Addresses -------------------------------------------------------------------------------

/// `AddressInputSchema` (core accounts/schemas.ts), parsed again by the address writer. Anything
/// it refuses hands back: TS answers with its field errors.
struct Addr {
    name: String,
    line1: String,
    line2: Option<String>,
    city: String,
    state: String,
    pincode: String,
    phone: String,
    is_default: Option<bool>,
    is_default_billing: Option<bool>,
    /// None: left out (kept); Some(None): cleared.
    business: Option<Option<String>>,
    gstin: Option<Option<String>>,
}

fn text(v: &Value, k: &str, max: usize) -> R<String> {
    let raw = s_at(v, k).ok_or_else(|| back(format!("address: {k}")))?;
    let t = js_trim(raw);
    if t.is_empty() || len16(t) > max {
        return Err(back(format!("address: {k} (TS answers)")));
    }
    Ok(t.to_string())
}

fn parse_address(v: &Value) -> R<Addr> {
    let line2 = match v.get("line2") {
        None => None,
        Some(Value::String(s)) => {
            let t = js_trim(s);
            if len16(t) > 200 {
                return Err(back("address: line2 (TS answers)"));
            }
            (!t.is_empty()).then(|| t.to_string())
        }
        Some(_) => return Err(back("address: line2 (TS answers)")),
    };
    let state_raw = js_trim(s_at(v, "stateCode").unwrap_or_default());
    if !state_raw.is_ascii() {
        return Err(back("address: stateCode non-ASCII"));
    }
    let state = state_raw.to_ascii_uppercase();
    if konst!("indian_state_names").get(&state).is_none() {
        return Err(back("address: unknown state (TS answers)"));
    }
    let pincode = js_trim(s_at(v, "pincode").unwrap_or_default()).to_string();
    let b = pincode.as_bytes();
    if !(b.len() == 6 && (b'1'..=b'9').contains(&b[0]) && b.iter().all(u8::is_ascii_digit)) {
        return Err(back("address: PIN code (TS answers)"));
    }
    let phone = super::customers::normalise_mobile(s_at(v, "phone").unwrap_or_default()).ok_or_else(|| back("address: mobile (TS answers)"))?;
    let business = match v.get("businessName") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(s)) => {
            let t = js_trim(s);
            if len16(t) > 200 {
                return Err(back("address: businessName (TS answers)"));
            }
            Some((!t.is_empty()).then(|| t.to_string()))
        }
        Some(_) => return Err(back("address: businessName")),
    };
    let gstin = match v.get("gstin") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(s)) if js_trim(s).is_empty() => Some(None),
        Some(Value::String(s)) => {
            if !s.is_ascii() {
                return Err(back("address: gstin non-ASCII"));
            }
            Some(Some(super::edits::validate_gstin(s).map_err(|_| back("address: GSTIN (TS answers)"))?))
        }
        Some(_) => return Err(back("address: gstin")),
    };
    Ok(Addr {
        name: text(v, "name", 120)?,
        line1: text(v, "line1", 200)?,
        line2,
        city: text(v, "city", 80)?,
        state,
        pincode,
        phone,
        is_default: v.get("isDefault").and_then(Value::as_bool),
        is_default_billing: v.get("isDefaultBilling").and_then(Value::as_bool),
        business,
        gstin,
    })
}

async fn clear_default(ctx: &Ctx<'_>, customer: Uuid, except: Option<Uuid>) -> R<()> {
    match except {
        Some(e) => exec_c(ctx, r#"update "customer_address" set "is_default" = false where ("customer_address"."customer_id" = $1 and "customer_address"."is_default" = true and "customer_address"."id" <> $2)"#, &[&customer, &e]).await?,
        None => exec_c(ctx, r#"update "customer_address" set "is_default" = false where ("customer_address"."customer_id" = $1 and "customer_address"."is_default" = true)"#, &[&customer]).await?,
    };
    Ok(())
}

async fn clear_default_billing(ctx: &Ctx<'_>, customer: Uuid, except: Option<Uuid>) -> R<()> {
    match except {
        Some(e) => exec_c(ctx, r#"update "customer_address" set "is_default_billing" = false where ("customer_address"."customer_id" = $1 and "customer_address"."is_default_billing" = true and "customer_address"."id" <> $2)"#, &[&customer, &e]).await?,
        None => exec_c(ctx, r#"update "customer_address" set "is_default_billing" = false where ("customer_address"."customer_id" = $1 and "customer_address"."is_default_billing" = true)"#, &[&customer]).await?,
    };
    Ok(())
}

/// `syncDefaultSnapshot`: the default address copied onto the customer.
async fn sync_default_snapshot(ctx: &Ctx<'_>, customer: Uuid) -> R<()> {
    let Some(d) = query_opt_c(
        ctx,
        r#"select "name", "line1", "line2", "city", "state_code", "pincode", "phone" from "customer_address" where ("customer_address"."customer_id" = $1 and "customer_address"."is_default" = true) limit 1"#,
        &[&customer],
    )
    .await?
    else {
        return Ok(());
    };
    let snapshot = json!({
        "name": d.get::<_, String>(0),
        "line1": d.get::<_, String>(1),
        "line2": d.get::<_, Option<String>>(2),
        "city": d.get::<_, String>(3),
        "stateCode": d.get::<_, String>(4),
        "pincode": d.get::<_, String>(5),
        "country": "IN",
        "phone": d.get::<_, String>(6),
    });
    exec_c(ctx, r#"update "customer" set "default_address" = $1, "updated_at" = $2 where "customer"."id" = $3"#, &[&snapshot, &now(), &customer]).await?;
    Ok(())
}

fn address_errors(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(json!({ "errors": { "form": msg } })))
}

/// `createAddress`: the first address, or one marked so, becomes the default. The new id.
async fn create_address(ctx: &Ctx<'_>, customer: Uuid, a: &Addr) -> R<Uuid> {
    // rust-api-ok: one customer's address book, at most 20 rows
    let count = query_c(ctx, r#"select "id" from "customer_address" where "customer_address"."customer_id" = $1"#, &[&customer]).await?.len();
    if count >= 20 {
        return Err(address_errors("Address book is full"));
    }
    let is_default = count == 0 || a.is_default == Some(true);
    let is_default_billing = a.is_default_billing == Some(true);
    if is_default {
        clear_default(ctx, customer, None).await?;
    }
    if is_default_billing {
        clear_default_billing(ctx, customer, None).await?;
    }
    let business = a.business.clone().flatten();
    let gstin = a.gstin.clone().flatten();
    let id: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "customer_address" ("id", "store_id", "customer_id", "name", "line1", "line2", "city", "state_code", "pincode", "phone", "business_name", "gstin", "is_default", "is_default_billing") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning "id""#),
        &[&ctx.scope.member.store_id, &customer, &a.name, &a.line1, &a.line2, &a.city, &a.state, &a.pincode, &a.phone, &business, &gstin, &is_default, &is_default_billing],
    )
    .await?
    .get(0);
    if is_default {
        sync_default_snapshot(ctx, customer).await?;
    }
    Ok(id)
}

/// `customers.addAddress`.
pub async fn customers_add_address(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_customers_add_address"), &i)?;
    let customer = uid_at(&input, "customerId")?;
    assert_customer(ctx, customer).await?;
    let a = parse_address(input.get("address").unwrap_or(&Value::Null))?;
    let id = create_address(ctx, customer, &a).await?;
    let out = V::obj().set("id", id.to_string()).build();
    record_change(ctx, "customers.addAddress", &i, &out).await;
    Ok(out)
}

/// `customers.updateAddress`.
pub async fn customers_update_address(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_customers_update_address"), &i)?;
    let customer = uid_at(&input, "customerId")?;
    let address = uid_at(&input, "addressId")?;
    assert_customer(ctx, customer).await?;
    let a = parse_address(input.get("address").unwrap_or(&Value::Null))?;
    let Some(existing) = query_opt_c(
        ctx,
        r#"select "is_default", "is_default_billing" from "customer_address" where ("customer_address"."id" = $1 and "customer_address"."customer_id" = $2)"#,
        &[&address, &customer],
    )
    .await?
    else {
        return Err(address_errors("Address not found"));
    };
    let is_default = existing.get::<_, bool>(0) || a.is_default == Some(true);
    let is_default_billing = a.is_default_billing.unwrap_or(existing.get::<_, bool>(1));
    if is_default {
        clear_default(ctx, customer, Some(address)).await?;
    }
    if is_default_billing {
        clear_default_billing(ctx, customer, Some(address)).await?;
    }
    let (set_business, business) = (a.business.is_some(), a.business.clone().flatten());
    let (set_gstin, gstin) = (a.gstin.is_some(), a.gstin.clone().flatten());
    exec_c(
        ctx,
        r#"update "customer_address" set "name" = $1, "line1" = $2, "line2" = $3, "city" = $4, "state_code" = $5, "pincode" = $6, "phone" = $7, "business_name" = case when $8 then $9 else "customer_address"."business_name" end, "gstin" = case when $10 then $11 else "customer_address"."gstin" end, "is_default" = $12, "is_default_billing" = $13, "updated_at" = $14 where ("customer_address"."id" = $15 and "customer_address"."customer_id" = $16)"#,
        &[&a.name, &a.line1, &a.line2, &a.city, &a.state, &a.pincode, &a.phone, &set_business, &business, &set_gstin, &gstin, &is_default, &is_default_billing, &now(), &address, &customer],
    )
    .await?;
    if is_default {
        sync_default_snapshot(ctx, customer).await?;
    }
    let out = V::obj().set("id", address.to_string()).build();
    record_change(ctx, "customers.updateAddress", &i, &out).await;
    Ok(out)
}

async fn owned_address(ctx: &Ctx<'_>, customer: Uuid, address: Uuid) -> R<bool> {
    Ok(query_opt_c(ctx, r#"select "id" from "customer_address" where ("customer_address"."id" = $1 and "customer_address"."customer_id" = $2)"#, &[&address, &customer]).await?.is_some())
}

/// `customers.setDefaultAddress` and `customers.setDefaultBillingAddress`.
async fn set_default(ctx: &Ctx<'_>, i: In, billing: bool) -> R<V> {
    let input = parse_in(zprog!("in_customers_set_default_address"), &i)?;
    let customer = uid_at(&input, "customerId")?;
    let address = uid_at(&input, "addressId")?;
    assert_customer(ctx, customer).await?;
    if !owned_address(ctx, customer, address).await? {
        return Err(not_found("Address not found"));
    }
    if billing {
        clear_default_billing(ctx, customer, Some(address)).await?;
        exec_c(ctx, r#"update "customer_address" set "is_default_billing" = true, "updated_at" = $1 where ("customer_address"."id" = $2 and "customer_address"."customer_id" = $3)"#, &[&now(), &address, &customer]).await?;
    } else {
        clear_default(ctx, customer, Some(address)).await?;
        exec_c(ctx, r#"update "customer_address" set "is_default" = true, "updated_at" = $1 where ("customer_address"."id" = $2 and "customer_address"."customer_id" = $3)"#, &[&now(), &address, &customer]).await?;
        sync_default_snapshot(ctx, customer).await?;
    }
    let out = V::obj().set("id", address.to_string()).build();
    let path = if billing { "customers.setDefaultBillingAddress" } else { "customers.setDefaultAddress" };
    record_change(ctx, path, &i, &out).await;
    Ok(out)
}

pub async fn customers_set_default_address(ctx: &Ctx<'_>, i: In) -> R<V> {
    set_default(ctx, i, false).await
}

pub async fn customers_set_default_billing_address(ctx: &Ctx<'_>, i: In) -> R<V> {
    set_default(ctx, i, true).await
}

// ---- Notes, tags, segments -------------------------------------------------------------------

/// `customers.addNote`: a staff comment on the customer's timeline.
pub async fn customers_add_note(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_customers_add_note"), &i)?;
    let customer = uid_at(&input, "customerId")?;
    let body = s_at(&input, "body").unwrap_or_default().to_string();
    if query_opt_c(ctx, r#"select "id" from "customer" where "customer"."id" = $1"#, &[&customer]).await?.is_none() {
        return Err(not_found("Customer not found"));
    }
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "customer_note" ("id", "store_id", "customer_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4) returning "id", "body", "author", "created_at" as "createdAt""#),
        &[&ctx.scope.member.store_id, &customer, &body, &ctx.session.email],
    )
    .await?;
    let out = row_v(&row);
    record_change(ctx, "customers.addNote", &i, &out).await;
    Ok(out)
}

/// `noteCustomerTagsChanged`: `customer.tags_changed` when the tags really changed (no case).
pub(super) async fn note_tags_changed(ctx: &Ctx<'_>, customer: Uuid, before: &[String], after: &[String]) -> R<()> {
    let had: Vec<String> = before.iter().map(|t| t.to_lowercase()).collect();
    let has: Vec<String> = after.iter().map(|t| t.to_lowercase()).collect();
    let added: Vec<&String> = after.iter().filter(|t| !had.contains(&t.to_lowercase())).collect();
    let removed: Vec<&String> = before.iter().filter(|t| !has.contains(&t.to_lowercase())).collect();
    if added.is_empty() && removed.is_empty() {
        return Ok(());
    }
    outbox(ctx, "customer.tags_changed", json!({ "customerId": customer.to_string(), "tagsAdded": added, "tagsRemoved": removed })).await
}

/// `customers.tagMany`: add or remove one tag on many customers.
pub async fn customers_tag_many(ctx: &Ctx<'_>, i: In) -> R<V> {
    super::heavy::heavy(ctx, "bulk").await?;
    let input = parse_in(zprog!("in_customers_tag_many"), &i)?;
    let mut ids = Vec::new();
    for v in input.get("ids").and_then(Value::as_array).cloned().unwrap_or_default() {
        ids.push(uid(v.as_str().unwrap_or_default())?);
    }
    let raw = s_at(&input, "tag").unwrap_or_default();
    if !raw.is_ascii() {
        return Err(back("non-ASCII tag (JS lower-casing)"));
    }
    let tag = js_trim(raw).to_ascii_lowercase();
    let add = s_at(&input, "action") == Some("add");
    let mut updated = 0i64;
    if !ids.is_empty() && !tag.is_empty() {
        let rows = query_c(ctx, r#"select "id", "tags" from "customer" where "customer"."id" = any($1)"#, &[&ids]).await?;
        for r in rows {
            let id: Uuid = r.get(0);
            let tags: Vec<String> = r.get(1);
            if tags.iter().any(|t| !t.is_ascii()) {
                return Err(back("non-ASCII tags on a customer"));
            }
            let has = tags.contains(&tag);
            if if add { has } else { !has } {
                continue;
            }
            let next: Vec<String> = if add {
                let mut n = tags.clone();
                n.push(tag.clone());
                n
            } else {
                tags.iter().filter(|t| **t != tag).cloned().collect()
            };
            exec_c(ctx, r#"update "customer" set "tags" = $1, "updated_at" = $2 where "customer"."id" = $3"#, &[&next, &now(), &id]).await?;
            note_tags_changed(ctx, id, &tags, &next).await?;
            updated += 1;
        }
    }
    let out = V::obj().set("updated", updated).build();
    record_change(ctx, "customers.tagMany", &i, &out).await;
    Ok(out)
}

/// `customers.saveSegment`: the whole row, or null for an unknown id.
pub async fn customers_save_segment(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_customers_save_segment"), &i)?;
    let name = s_at(&input, "name").unwrap_or_default().to_string();
    let rules = input.get("rules").cloned().unwrap_or(Value::Null);
    let cols = returning_list(ctx, "customer_segment").await?;
    let row = match s_at(&input, "id") {
        Some(_) => {
            let id = uid_at(&input, "id")?;
            query_opt_c(
                ctx,
                // rust-api-ok: the column list is built from the table
                &format!(r#"update "customer_segment" set "name" = $1, "rules" = $2, "updated_at" = $3 where "customer_segment"."id" = $4 returning {cols}"#),
                &[&name, &rules, &now(), &id],
            )
            .await?
        }
        None => Some(
            query_one_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
                &format!(r#"insert into "customer_segment" ("id", "store_id", "name", "rules") values ({NEW_ID_SQL}, $1, $2, $3) returning {cols}"#),
                &[&ctx.scope.member.store_id, &name, &rules],
            )
            .await?,
        ),
    };
    let out = row.map(|r| row_v(&r)).unwrap_or(V::Null);
    record_change(ctx, "customers.saveSegment", &i, &out).await;
    Ok(out)
}

// ---- Marketing consent -----------------------------------------------------------------------

/// `setMarketingConsent` with source `admin` and the signed-in staff member as the actor. True
/// when something changed.
pub(super) async fn set_consent(ctx: &Ctx<'_>, customer: Uuid, channel: &str, granted: bool, needs_contact: bool) -> R<bool> {
    let column = match channel {
        "email" => "accepts_marketing",
        "whatsapp" => "accepts_whatsapp",
        "sms" => "accepts_sms",
        _ => return Err(back("consent channel")),
    };
    let Some(row) = query_opt_c(
        ctx,
        // rust-api-ok: the column is one of three fixed names
        &format!(r#"select "{column}", "anonymised_at", "unsubscribed_at", "email", "phone" from "customer" where "customer"."id" = $1"#),
        &[&customer],
    )
    .await?
    else {
        return Ok(false);
    };
    let current: bool = row.get(0);
    let erased: Option<chrono::DateTime<chrono::Utc>> = row.get(1);
    let unsubscribed: Option<chrono::DateTime<chrono::Utc>> = row.get(2);
    if erased.is_some() {
        return Ok(false);
    }
    if granted && needs_contact {
        let contact: Option<String> = if channel == "email" { row.get(3) } else { row.get(4) };
        if contact.as_deref().map(js_trim).unwrap_or("").is_empty() {
            return Ok(false);
        }
    }
    if current == granted && !(granted && unsubscribed.is_some()) {
        return Ok(false);
    }
    let at = now();
    if granted {
        exec_c(
            ctx,
            // rust-api-ok: the column is one of three fixed names
            &format!(r#"update "customer" set "{column}" = $1, "marketing_consent_at" = $2, "marketing_consent_source" = 'admin', "unsubscribed_at" = null, "updated_at" = $2 where "customer"."id" = $3"#),
            &[&granted, &at, &customer],
        )
        .await?;
    } else {
        exec_c(
            ctx,
            // rust-api-ok: the column is one of three fixed names
            &format!(r#"update "customer" set "{column}" = $1, "updated_at" = $2 where "customer"."id" = $3"#),
            &[&granted, &at, &customer],
        )
        .await?;
    }
    let store = ctx.scope.member.store_id;
    let actor = &ctx.session.user_id;
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "marketing_consent_event" ("id", "store_id", "customer_id", "channel", "granted", "source", "actor_type", "actor_id", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'admin', 'staff', $5, $6)"#),
        &[&store, &customer, &channel, &granted, actor, &at],
    )
    .await?;
    if granted && channel != "sms" {
        outbox(ctx, "customer.subscribed", json!({ "customerId": customer.to_string() })).await?;
    }
    privacy_event(ctx, None, Some(customer), "consent.changed", json!({ "channel": channel, "granted": granted, "source": "admin" }), at).await?;
    Ok(true)
}

/// `recordPrivacyEvent` by the signed-in staff member.
pub(super) async fn privacy_event(ctx: &Ctx<'_>, request: Option<Uuid>, customer: Option<Uuid>, action: &str, detail: Value, at: chrono::DateTime<chrono::Utc>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "privacy_audit_event" ("id", "store_id", "data_request_id", "customer_id", "actor_type", "actor_id", "actor_label", "action", "detail", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, 'staff', $4, $5, $6, $7, $8)"#),
        &[&ctx.scope.member.store_id, &request, &customer, &ctx.session.user_id, &staff_label(ctx), &action, &detail, &at],
    )
    .await?;
    Ok(())
}

/// `customerPrivacy.setConsent`.
pub async fn privacy_set_consent(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_privacy_set_consent"), &i)?;
    let customer = uid_at(&input, "customerId")?;
    let channel = s_at(&input, "channel").unwrap_or_default().to_string();
    let granted = input.get("granted").and_then(Value::as_bool).unwrap_or(false);
    let changed = set_consent(ctx, customer, &channel, granted, false).await?;
    let out = V::obj().set("changed", changed).build();
    record_change(ctx, "customerPrivacy.setConsent", &i, &out).await;
    Ok(out)
}

/// `customerPrivacy.setConsentMany`: each customer once, only those with the contact.
pub async fn privacy_set_consent_many(ctx: &Ctx<'_>, i: In) -> R<V> {
    super::heavy::heavy(ctx, "bulk").await?;
    let input = parse_in(zprog!("in_privacy_set_consent_many"), &i)?;
    let mut ids: Vec<Uuid> = Vec::new();
    for v in input.get("ids").and_then(Value::as_array).cloned().unwrap_or_default() {
        let id = uid(v.as_str().unwrap_or_default())?;
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let channel = s_at(&input, "channel").unwrap_or_default().to_string();
    let granted = input.get("granted").and_then(Value::as_bool).unwrap_or(false);
    let mut updated = 0i64;
    for id in ids {
        if set_consent(ctx, id, &channel, granted, true).await? {
            updated += 1;
        }
    }
    let out = V::obj().set("updated", updated).build();
    record_change(ctx, "customerPrivacy.setConsentMany", &i, &out).await;
    Ok(out)
}

/// `customerPrivacy.allowEmailAgain` (`allowCustomerEmailAgain`).
pub async fn privacy_allow_email_again(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_privacy_allow_email_again"), &i)?;
    let customer = uid_at(&input, "customerId")?;
    let email: Option<String> = query_opt_c(ctx, r#"select "email" from "customer" where "customer"."id" = $1"#, &[&customer]).await?.and_then(|r| r.get(0));
    let allowed = match email.filter(|e| !e.is_empty()) {
        None => false,
        Some(e) => {
            if !e.is_ascii() {
                return Err(back("non-ASCII email (JS lower-casing)"));
            }
            let e = e.trim_matches(super::kit_writes_a::js_space_ascii).to_ascii_lowercase();
            !query_c(
                ctx,
                r#"update "email_suppression" set "cleared_at" = $1, "cleared_by" = $2 where ("email_suppression"."email" = $3 and "email_suppression"."cleared_at" is null) returning "id""#,
                &[&now(), &ctx.session.email, &e],
            )
            .await?
            .is_empty()
        }
    };
    let out = V::obj().set("allowed", allowed).build();
    record_change(ctx, "customerPrivacy.allowEmailAgain", &i, &out).await;
    Ok(out)
}

// ---- Data requests ---------------------------------------------------------------------------

fn request_error(not_found_reason: bool, msg: &str) -> Out {
    if not_found_reason {
        not_found(msg)
    } else {
        Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
    }
}

/// `assertLinkableCustomer`.
async fn assert_linkable(ctx: &Ctx<'_>, customer: Uuid) -> R<()> {
    let Some(r) = query_opt_c(ctx, r#"select "anonymised_at" from "customer" where "customer"."id" = $1"#, &[&customer]).await? else {
        return Err(request_error(true, "Customer not found"));
    };
    if r.get::<_, Option<chrono::DateTime<chrono::Utc>>>(0).is_some() {
        return Err(request_error(false, "This customer's data was already erased"));
    }
    Ok(())
}

/// `loadCustomerPrivacySettings(...).requestDueDays`.
async fn request_due_days(ctx: &Ctx<'_>) -> R<i64> {
    let row = query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let prefs = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let empty = json!({});
    let prefs = if prefs.is_object() || prefs.is_array() { &prefs } else { &empty };
    let raw = match prefs.get("customerPrivacy") {
        None => {
            let legacy = prefs.get("privacy").and_then(|p| p.get("message")).and_then(Value::as_str).unwrap_or("");
            json!({ "bannerMessage": legacy })
        }
        Some(Value::Null) => json!({}),
        Some(v) => v.clone(),
    };
    let settings = safe_parse(zprog!("customer_privacy"), &raw).map_err(back)?.unwrap_or_else(|| konst!("default_customer_privacy").clone());
    settings.get("requestDueDays").and_then(Value::as_i64).ok_or_else(|| back("privacy settings: requestDueDays"))
}

/// `customerPrivacy.createRequest`: an open request of that kind for the customer is answered
/// as it is.
pub async fn privacy_create_request(ctx: &Ctx<'_>, i: In) -> R<V> {
    if i.raw().get("contactPhone").is_some_and(|p| p.as_str().is_some_and(|s| !s.trim().is_empty())) {
        return Err(back("contactPhone: the phone hook (libphonenumber)"));
    }
    let input = parse_in(zprog!("in_privacy_create_request"), &i)?;
    let customer = match input.get("customerId") {
        Some(Value::String(s)) => Some(uid(s)?),
        _ => None,
    };
    let kind = s_at(&input, "kind").unwrap_or_default().to_string();
    let cols = returning_list(ctx, "data_request").await?;
    if let Some(c) = customer {
        assert_linkable(ctx, c).await?;
        let open = query_opt_c(
            ctx,
            // rust-api-ok: the column list is built from the table; one customer's open request
            &format!(r#"select {cols} from "data_request" where ("data_request"."customer_id" = $1 and "data_request"."kind" = $2 and "data_request"."status" in ('open', 'in_progress')) limit 1"#),
            &[&c, &kind],
        )
        .await?;
        if let Some(r) = open {
            let out = row_v(&r);
            record_change(ctx, "customerPrivacy.createRequest", &i, &out).await;
            return Ok(out);
        }
    }
    let at = now();
    let due = at + chrono::Duration::milliseconds(request_due_days(ctx).await? * 86_400_000);
    let store = ctx.scope.member.store_id;
    let key = format!("data_request_number:{store}");
    query_one_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))::text", &[&key]).await?;
    // rust-api-ok: one aggregate row (max) of the store's requests
    let number: i32 = query_one_c(ctx, r#"select coalesce(max("data_request"."number"), 0)::int from "data_request" where "data_request"."store_id" = $1"#, &[&store]).await?.get(0);
    let number = number + 1;
    let trim_null = |k: &str| s_at(&input, k).map(js_trim).filter(|s| !s.is_empty()).map(String::from);
    let source = s_at(&input, "source").unwrap_or_default().to_string();
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
        &format!(r#"insert into "data_request" ("id", "store_id", "number", "kind", "source", "customer_id", "contact_email", "contact_phone", "note", "due_at", "created_at", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) returning {cols}"#),
        &[&store, &number, &kind, &source, &customer, &trim_null("contactEmail"), &trim_null("contactPhone"), &trim_null("note"), &due, &at],
    )
    .await?;
    let id: Uuid = row.get("id");
    privacy_event(ctx, Some(id), customer, "request.created", json!({ "kind": kind, "source": source, "number": number }), at).await?;
    let out = row_v(&row);
    record_change(ctx, "customerPrivacy.createRequest", &i, &out).await;
    Ok(out)
}

fn is_open(s: &str) -> bool {
    s == "open" || s == "in_progress"
}

/// `customerPrivacy.updateRequest`: status, resolution or the linked customer.
pub async fn privacy_update_request(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_privacy_update_request"), &i)?;
    let id = uid_at(&input, "id")?;
    let Some(cur) = query_opt_c(ctx, r#"select "status", "resolution", "customer_id" from "data_request" where "data_request"."id" = $1"#, &[&id]).await? else {
        return Err(request_error(true, "Request not found"));
    };
    let cur_status: String = cur.get(0);
    let cur_resolution: Option<String> = cur.get(1);
    let cur_customer: Option<Uuid> = cur.get(2);
    if !is_open(&cur_status) {
        return Err(request_error(false, "This request is already closed"));
    }
    let status = s_at(&input, "status").map(String::from).unwrap_or_else(|| cur_status.clone());
    let next: &[&str] = if cur_status == "open" { &["in_progress", "completed", "rejected"] } else { &["open", "completed", "rejected"] };
    if status != cur_status && !next.contains(&status.as_str()) {
        return Err(request_error(false, &format!("A request cannot go from {cur_status} to {status}")));
    }
    let resolution = match input.get("resolution") {
        None => cur_resolution,
        Some(Value::String(s)) => Some(js_trim(s).to_string()).filter(|s| !s.is_empty()),
        Some(_) => None,
    };
    if status == "rejected" && resolution.is_none() {
        return Err(request_error(false, "Say why the request is declined"));
    }
    let (set_customer, customer) = match input.get("customerId") {
        None => (false, None),
        Some(Value::String(s)) => (true, Some(uid(s)?)),
        Some(_) => (true, None),
    };
    if let Some(c) = customer {
        assert_linkable(ctx, c).await?;
    }
    let at = now();
    let completed = (!is_open(&status)).then_some(at);
    let cols = returning_list(ctx, "data_request").await?;
    let Some(row) = query_opt_c(
        ctx,
        // rust-api-ok: the column list is built from the table
        &format!(r#"update "data_request" set "status" = $1, "resolution" = $2, "customer_id" = case when $3 then $4 else "data_request"."customer_id" end, "completed_at" = $5, "updated_at" = $6 where "data_request"."id" = $7 returning {cols}"#),
        &[&status, &resolution, &set_customer, &customer, &completed, &at, &id],
    )
    .await?
    else {
        return Err(request_error(true, "Request not found"));
    };
    let row_customer: Option<Uuid> = row.get("customerId");
    if status != cur_status {
        privacy_event(ctx, Some(id), row_customer, "request.status", json!({ "from": cur_status, "to": status }), at).await?;
    }
    if set_customer && customer != cur_customer {
        privacy_event(ctx, Some(id), row_customer, "request.note", json!({ "linkedCustomer": customer.is_some() }), at).await?;
    }
    let out = row_v(&row);
    record_change(ctx, "customerPrivacy.updateRequest", &i, &out).await;
    Ok(out)
}

// ---- New customer ----------------------------------------------------------------------------

/// `cleanTags` for ASCII tags (non-ASCII hands back: JS slices and lower-cases by UTF-16).
fn clean_tags(tags: &[Value]) -> R<Vec<String>> {
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for t in tags {
        let raw = t.as_str().unwrap_or_default();
        if !raw.is_ascii() {
            return Err(back("non-ASCII tag"));
        }
        let trimmed = js_trim(raw);
        let tag = &trimmed[..trimmed.len().min(40)];
        if tag.is_empty() || seen.contains(&tag.to_ascii_lowercase()) {
            continue;
        }
        seen.push(tag.to_ascii_lowercase());
        out.push(tag.to_string());
    }
    out.truncate(50);
    Ok(out)
}

/// `normaliseContactPhone` after `lenientPhone` for an Indian mobile: the ten digits. Whatever
/// libphonenumber makes of a number `normaliseMobile` already reads, its digits stay the same, so
/// only a number abroad (or nothing readable) is TS's.
fn admin_mobile(raw: &Value) -> R<Option<String>> {
    let Some(text) = raw.as_str() else { return Ok(None) };
    let t = js_trim(text);
    if t.is_empty() {
        return Ok(None);
    }
    if len16(t) > 30 {
        return Err(back("phone: too long (TS answers)"));
    }
    super::customers::normalise_mobile(t).map(Some).ok_or_else(|| back("phone: not an Indian mobile (libphonenumber)"))
}

/// `customerWithPhone(ctx, mobile, secret, exceptId)` for a ten-digit mobile.
pub(super) async fn customer_with_mobile(ctx: &Ctx<'_>, mobile: &str, secret: &str, except: Option<Uuid>) -> R<Option<Uuid>> {
    let idx: Vec<String> = [mobile.to_string(), format!("91{mobile}")].iter().map(|f| crate::crypto::phone_blind_index(f, secret)).collect();
    let plain = vec![mobile.to_string(), format!("91{mobile}"), format!("+91{mobile}"), format!("+91 {mobile}")];
    let row = query_opt_c(
        ctx,
        r#"select "id" from "customer" where (($1::uuid is null or "customer"."id" <> $1) and ("customer"."phone_index" = any($2) or ("customer"."phone_index" is null and "customer"."phone" = any($3)))) limit 1"#,
        &[&except, &idx, &plain],
    )
    .await?;
    Ok(row.map(|r| r.get(0)))
}

/// `customers.create`. A phone is an Indian mobile here (one abroad needs libphonenumber: TS),
/// stored encrypted with its blind index.
pub async fn customers_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let mobile = match i.raw().get("phone") {
        None | Some(Value::Null) => None,
        Some(p) => admin_mobile(p)?,
    };
    let secret = match &mobile {
        Some(_) => Some(ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))?),
        None => None,
    };
    let mut raw = i.raw().clone();
    if let (Some(m), Some(o)) = (&mobile, raw.as_object_mut()) {
        // What `lenientPhone` hands on (the same digits), so the input program reads it.
        o.insert("phone".into(), Value::String(format!("+91{m}")));
    }
    let input = parse_in(zprog!("in_customers_create"), &In::new(raw))?;
    let name = s_at(&input, "name").map(js_trim).filter(|s| !s.is_empty()).map(String::from);
    let raw_email = s_at(&input, "email").unwrap_or_default();
    if !raw_email.is_ascii() {
        return Err(back("non-ASCII email (JS lower-casing)"));
    }
    let email = Some(js_trim(raw_email).to_ascii_lowercase()).filter(|s| !s.is_empty());
    if email.is_none() && mobile.is_none() {
        return Err(back("no email and no phone (TS answers the field errors)"));
    }
    if email.as_deref().is_some_and(|e| !super::edits::zod_email(e)) {
        return Err(back("email refused (TS answers the field errors)"));
    }
    let note = s_at(&input, "note").map(js_trim).filter(|s| !s.is_empty()).map(String::from);
    let address = match input.get("address") {
        None | Some(Value::Null) => None,
        Some(a) => {
            let mut a = a.clone();
            a["isDefault"] = Value::Bool(true);
            Some(parse_address(&a)?)
        }
    };
    if let Some(email) = &email {
        if let Some(r) = query_opt_c(ctx, r#"select "id" from "customer" where lower("customer"."email") = $1 limit 1"#, &[email]).await? {
            let existing: Uuid = r.get(0);
            return Err(Out::Err(
                RpcError::new("CONFLICT", 409, "A customer with this email already exists").with_data(json!({ "field": "email", "existingId": existing.to_string() })),
            ));
        }
    }
    if let (Some(m), Some(k)) = (&mobile, &secret) {
        if let Some(existing) = customer_with_mobile(ctx, m, k, None).await? {
            return Err(Out::Err(
                RpcError::new("CONFLICT", 409, "A customer with this mobile number already exists").with_data(json!({ "field": "phone", "existingId": existing.to_string() })),
            ));
        }
    }
    let tags = clean_tags(input.get("tags").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]))?;
    let (cipher, index): (Option<String>, Option<String>) = match (&mobile, &secret) {
        (Some(m), Some(k)) => (Some(crate::crypto::encrypt_secret(m, k)), Some(crate::crypto::phone_blind_index(m, k))),
        _ => (None, None),
    };
    let id: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "customer" ("id", "store_id", "email", "phone", "phone_index", "name", "note", "tags") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7) returning "id""#),
        &[&ctx.scope.member.store_id, &email, &cipher, &index, &name, &note, &tags],
    )
    .await?
    .get(0);
    if let Some(a) = &address {
        create_address(ctx, id, a).await?;
    }
    for channel in ["email", "whatsapp", "sms"] {
        if input.get("consent").and_then(|c| c.get(channel)).and_then(Value::as_bool) == Some(true) {
            set_consent(ctx, id, channel, true, false).await?;
        }
    }
    outbox(ctx, "customer.created", json!({ "customerId": id.to_string() })).await?;
    note_tags_changed(ctx, id, &[], &tags).await?;
    let out = V::obj().set("id", id.to_string()).build();
    record_change(ctx, "customers.create", &i, &out).await;
    Ok(out)
}

/// `customers.adoptContactPhone` (`adoptContactPhone`): the mobile from the latest order or saved
/// address becomes the contact phone, encrypted and unproven; consent stays as it is.
pub async fn customers_adopt_phone(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_customers_adopt_phone"), &i)?;
    let id = uid_at(&input, "id")?;
    let secret = ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))?;
    let Some(row) = query_opt_c(ctx, r#"select "phone", "default_address" from "customer" where "customer"."id" = $1"#, &[&id]).await? else {
        return Err(not_found("Customer not found"));
    };
    let bad = |m: &str| Out::Err(RpcError::new("BAD_REQUEST", 400, m));
    if crate::crypto::decrypt_phone(row.get(0), ctx.keys).map_err(back)?.is_some_and(|p| !p.is_empty()) {
        return Err(bad("This customer already has a phone number"));
    }
    let default_address: Option<Value> = row.get(1);
    let suggestion = super::customers::suggest_phone(ctx, id, default_address.as_ref(), &secret).await?;
    let V::O(sf) = &suggestion else { return Err(bad("No mobile number on their orders or addresses")) };
    let text = |k: &str| match super::field(sf, k) {
        V::S(s) => Some(s.clone()),
        _ => None,
    };
    let phone = text("phone").unwrap_or_default();
    let source = text("source").unwrap_or_default();
    if let Some(taken) = text("takenBy") {
        return Err(Out::Err(
            RpcError::new("CONFLICT", 409, "Another customer already has this mobile number").with_data(json!({ "field": "phone", "existingId": taken })),
        ));
    }
    let cipher = crate::crypto::encrypt_secret(&phone, &secret);
    let index = crate::crypto::phone_blind_index(&phone, &secret);
    exec_c(
        ctx,
        r#"update "customer" set "phone" = $1, "phone_index" = $2, "phone_verified_at" = null, "updated_at" = $3 where "customer"."id" = $4"#,
        &[&cipher, &index, &now(), &id],
    )
    .await?;
    outbox(ctx, "customer.updated", json!({ "customerId": id.to_string() })).await?;
    privacy_event(ctx, None, Some(id), "contact.phone_added", json!({ "field": "phone", "source": source }), now()).await?;
    let out = V::obj().set("phone", phone).set("source", source).build();
    record_change(ctx, "customers.adoptContactPhone", &i, &out).await;
    Ok(out)
}

// ---- Deletes (round 8) ---------------------------------------------------------------------

/// `customers.deleteAddress`: the next address (default first, newest, id) becomes the default
/// when the default goes; with none left the customer's snapshot is cleared.
pub async fn customers_delete_address(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_customers_set_default_address"), &i)?;
    let customer = uid_at(&input, "customerId")?;
    let address = uid_at(&input, "addressId")?;
    assert_customer(ctx, customer).await?;
    let Some(gone) = query_opt_c(
        ctx,
        r#"delete from "customer_address" where ("customer_address"."id" = $1 and "customer_address"."customer_id" = $2) returning "is_default""#,
        &[&address, &customer],
    )
    .await?
    else {
        return Err(not_found("Address not found"));
    };
    if gone.get::<_, bool>(0) {
        let next = query_opt_c(
            ctx,
            r#"select "id" from "customer_address" where "customer_address"."customer_id" = $1 order by "customer_address"."is_default" desc, "customer_address"."created_at" desc, "customer_address"."id" asc limit 1"#,
            &[&customer],
        )
        .await?;
        match next {
            Some(n) => {
                let next: Uuid = n.get(0);
                clear_default(ctx, customer, Some(next)).await?;
                exec_c(ctx, r#"update "customer_address" set "is_default" = true, "updated_at" = $1 where ("customer_address"."id" = $2 and "customer_address"."customer_id" = $3)"#, &[&now(), &next, &customer]).await?;
                sync_default_snapshot(ctx, customer).await?;
            }
            None => {
                exec_c(ctx, r#"update "customer" set "default_address" = null, "updated_at" = $1 where "customer"."id" = $2"#, &[&now(), &customer]).await?;
            }
        }
    }
    let out = V::obj().set("deleted", true).build();
    record_change(ctx, "customers.deleteAddress", &i, &out).await;
    Ok(out)
}

/// `customers.deleteSegment`: answers nothing, an unknown id included.
pub async fn customers_delete_segment(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_po_id"), &i)?;
    let id = uid_at(&input, "id")?;
    exec_c(ctx, r#"delete from "customer_segment" where "customer_segment"."id" = $1"#, &[&id]).await?;
    let out = crate::rpc::undefined();
    record_change(ctx, "customers.deleteSegment", &i, &out).await;
    Ok(out)
}
