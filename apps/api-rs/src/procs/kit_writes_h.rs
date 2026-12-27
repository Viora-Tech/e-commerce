//! Writes, group H: settings that only touch the store's own rows. Business and GST
//! (`businessGst.*`: businesses, GST numbers, and each location's GSTIN, selling, order, pickup,
//! local delivery and store pickup), `markets.saveSettings`, shipping zones with their rates,
//! saved packages, Loyalty rewards and tiers, Back in stock settings, and three Affiliates
//! setters. Nothing here reads a payment key, a secret, staff or a domain, or calls anyone; a
//! refusal TS's own checks make (Zod, an unexpected error that TS answers with a 500) hands back.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::uid_at;
use super::kit_writes_f::not_found;
use super::mo_values::js_trim;
use super::writes::{record_change, record_change_noted, Note, NEW_ID_SQL};
use super::zparse::safe_parse;
use super::{exec_c, kit, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{encode, undefined, RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

// ---- shared -----------------------------------------------------------------------------------

/// `GstRegistrationError` as the router's `refusing` answers it: 404 for NOT_FOUND, else 400,
/// with `{ code }`.
fn gst_error(code: &str, msg: &str) -> Out {
    let (name, status) = if code == "NOT_FOUND" { ("NOT_FOUND", 404) } else { ("BAD_REQUEST", 400) };
    Out::Err(RpcError::new(name, status, msg).with_data(json!({ "code": code })))
}

/// A value as JSON the way TS would hand it on (dates as ISO text).
pub(super) fn as_json(v: &V) -> Value {
    encode(v, &mut Vec::new(), &mut Vec::new())
}

/// `orNull`: blank optional text is stored as null.
fn or_null(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)
}

/// camelCase key → its snake_case column.
fn snake(k: &str) -> String {
    let mut out = String::new();
    for c in k.chars() {
        if c.is_ascii_uppercase() {
            out.push('_');
            out.push(c.to_ascii_lowercase());
        } else {
            out.push(c);
        }
    }
    out
}

fn js_slice2(s: &str, from: usize, to: usize) -> String {
    s.chars().skip(from).take(to - from).collect()
}

// ---- Business and GST -------------------------------------------------------------------------

/// `present(row)`: the registration with its address parsed, its state and whether it is active.
async fn present_registration(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let V::O(mut f) = kit::table_one(ctx, &super::tables::GST_REGISTRATION, r#"where "gst_registration"."id" = $1"#, &[&id]).await? else {
        return Err(back("registration vanished"));
    };
    let gstin = match super::field(&f, "gstin") {
        V::S(s) => s.clone(),
        _ => String::new(),
    };
    let state = konst!("gst_state_by_code").get(js_slice2(&gstin, 0, 2)).and_then(Value::as_str).unwrap_or("").to_string();
    let raw = as_json(super::field(&f, "legalAddress"));
    let raw = if raw.is_null() { json!({}) } else { raw };
    let addr = match safe_parse(zprog!("legal_address"), &raw).map_err(back)? {
        Some(a) => a,
        None => safe_parse(zprog!("legal_address"), &json!({})).map_err(back)?.unwrap_or(json!({})),
    };
    let active = matches!(super::field(&f, "cancelledAt"), V::Null);
    let name = konst!("indian_state_names").get(&state).and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| state.clone());
    super::put(&mut f, "legalAddress", V::J(addr));
    super::put(&mut f, "state", V::S(state));
    super::put(&mut f, "stateName", V::S(name));
    super::put(&mut f, "active", active);
    Ok(V::O(f))
}

async fn business_row(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    kit::table_one(ctx, &super::tables::BUSINESS, r#"where "business"."id" = $1"#, &[&id]).await
}

async fn primary_business(ctx: &Ctx<'_>) -> R<Option<(Uuid, String)>> {
    let row = query_opt_c(ctx, r#"select "id", "pan" from "business" where "business"."is_primary" = true limit 1"#, &[]).await?;
    Ok(row.map(|r| (r.get(0), r.get(1))))
}

/// `insertBusiness`: refused when the PAN is taken; the store's first business is its main one.
async fn insert_business(ctx: &Ctx<'_>, legal_name: &str, trade_name: &str, pan: &str) -> R<(Uuid, String)> {
    if query_opt_c(ctx, r#"select "id" from "business" where "business"."pan" = $1 limit 1"#, &[&pan]).await?.is_some() {
        return Err(gst_error("DUPLICATE_PAN", "A business with this PAN is already added."));
    }
    let is_primary = primary_business(ctx).await?.is_none();
    let trade = Some(trade_name).filter(|s| !s.is_empty());
    let id: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "business" ("id", "store_id", "legal_name", "trade_name", "pan", "is_primary") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5) returning "id""#),
        &[&ctx.scope.member.store_id, &legal_name, &trade, &pan, &is_primary],
    )
    .await?
    .get(0);
    Ok((id, pan.to_string()))
}

/// `businessGst.createBusiness`.
pub async fn bgst_create_business(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_create_business"), &i)?;
    let (id, _) = insert_business(ctx, s_at(&input, "legalName").unwrap_or_default(), s_at(&input, "tradeName").unwrap_or_default(), s_at(&input, "pan").unwrap_or_default()).await?;
    let out = business_row(ctx, id).await?;
    record_change(ctx, "businessGst.createBusiness", &i, &out).await;
    Ok(out)
}

/// `businessGst.updateBusiness`: names always; the PAN only while it has no GST numbers.
pub async fn bgst_update_business(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_update_business"), &i)?;
    let id = uid_at(&input, "id")?;
    let pan = s_at(&input, "pan").unwrap_or_default().to_string();
    let Some(cur) = query_opt_c(ctx, r#"select "pan" from "business" where "business"."id" = $1"#, &[&id]).await? else {
        return Err(gst_error("NOT_FOUND", "Business not found"));
    };
    let cur_pan: String = cur.get(0);
    if pan != cur_pan {
        if query_opt_c(ctx, r#"select "id" from "gst_registration" where "gst_registration"."business_id" = $1 limit 1"#, &[&id]).await?.is_some() {
            return Err(gst_error("PAN_LOCKED", "This business already has GST numbers, so its PAN cannot change."));
        }
        if query_opt_c(ctx, r#"select "id" from "business" where ("business"."pan" = $1 and "business"."id" <> $2) limit 1"#, &[&pan, &id]).await?.is_some() {
            return Err(gst_error("DUPLICATE_PAN", "A business with this PAN is already added."));
        }
    }
    let trade = or_null(&input, "tradeName");
    exec_c(
        ctx,
        r#"update "business" set "legal_name" = $1, "trade_name" = $2, "pan" = $3 where "business"."id" = $4"#,
        &[&s_at(&input, "legalName").unwrap_or_default(), &trade, &pan, &id],
    )
    .await?;
    let out = business_row(ctx, id).await?;
    record_change(ctx, "businessGst.updateBusiness", &i, &out).await;
    Ok(out)
}

/// `mirrorStoreGstin`: `store.gstin` := the default registration's GSTIN, or null.
async fn mirror_store_gstin(ctx: &Ctx<'_>) -> R<()> {
    exec_c(
        ctx,
        r#"update "store" set "gstin" = (select "gstin" from "gst_registration" where "gst_registration"."is_default" = true limit 1) where "store"."id" = $1"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    Ok(())
}

/// `setDefaultRegistration`.
async fn set_default_registration(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let Some(row) = query_opt_c(ctx, r#"select "cancelled_at" from "gst_registration" where "gst_registration"."id" = $1"#, &[&id]).await? else {
        return Err(gst_error("NOT_FOUND", "GST number not found"));
    };
    if row.get::<_, Option<chrono::DateTime<chrono::Utc>>>(0).is_some() {
        return Err(gst_error("CANCELLED", "This GST number is cancelled. Pick another one."));
    }
    exec_c(ctx, r#"update "gst_registration" set "is_default" = false where ("gst_registration"."is_default" = true and "gst_registration"."id" <> $1)"#, &[&id]).await?;
    exec_c(ctx, r#"update "gst_registration" set "is_default" = true where "gst_registration"."id" = $1"#, &[&id]).await?;
    mirror_store_gstin(ctx).await?;
    present_registration(ctx, id).await
}

/// The registration fields both add and update write, in column order.
struct RegFields {
    kind: String,
    address: Value,
    trade: Option<String>,
    email: Option<String>,
    phone: Option<String>,
    prefix: Option<String>,
    from: Option<String>,
}

fn reg_fields(input: &Value) -> RegFields {
    RegFields {
        kind: s_at(input, "registrationType").unwrap_or("regular").to_string(),
        address: input.get("legalAddress").cloned().unwrap_or(json!({})),
        trade: or_null(input, "tradeName"),
        email: or_null(input, "email"),
        phone: or_null(input, "phone"),
        prefix: or_null(input, "invoicePrefix"),
        from: or_null(input, "effectiveFrom"),
    }
}

/// `businessGst.addRegistration`.
pub async fn bgst_add_registration(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_add_registration"), &i)?;
    let out = add_registration(ctx, &input).await?;
    record_change(ctx, "businessGst.addRegistration", &i, &out).await;
    Ok(out)
}

/// `defaultRegistrationGstin`.
pub(super) async fn default_registration_gstin(ctx: &Ctx<'_>) -> R<Option<String>> {
    Ok(query_opt_c(ctx, r#"select "gstin" from "gst_registration" where "gst_registration"."is_default" = true limit 1"#, &[]).await?.map(|r| r.get(0)))
}

/// `adoptStoreGstin`: pages that wrote `store.gstin` before registrations existed (Taxes &
/// GST). Without a default registration a GSTIN saved there becomes the first one; with one,
/// the same GSTIN passes and a different one is refused (`MANAGED_ELSEWHERE`, BAD_REQUEST).
pub(super) async fn adopt_store_gstin(ctx: &Ctx<'_>, gstin: &str, legal_name: &str) -> R<()> {
    let value = gstin.trim().to_uppercase();
    if let Some(current) = default_registration_gstin(ctx).await? {
        if current == value {
            return Ok(());
        }
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "Your GST numbers are managed in Settings › Taxes & GST › GST numbers. Change them there.")));
    }
    if value.is_empty() {
        return Ok(());
    }
    let raw = json!({ "gstin": value, "legalName": legal_name, "makeDefault": true });
    // RegistrationInputSchema.safeParse: a refusal is INVALID_GSTIN with Zod's message; hand back.
    let Some(input) = safe_parse(zprog!("in_bgst_add_registration"), &raw).map_err(back)? else {
        return Err(back("adoptStoreGstin: registration input refused (TS answers)"));
    };
    // The taxes router answers every GstRegistrationError as BAD_REQUEST with its message only.
    match add_registration(ctx, &input).await {
        Ok(_) => Ok(()),
        Err(Out::Err(e)) => Err(Out::Err(RpcError::new("BAD_REQUEST", 400, e.message))),
        Err(other) => Err(other),
    }
}

/// `addRegistration` on parsed input; shared by `businessGst.addRegistration` and `taxes.save`.
pub(super) async fn add_registration(ctx: &Ctx<'_>, input: &Value) -> R<V> {
    let input = input.clone();
    // RequiredGstinSchema (stripped from the program): filled in and a valid GSTIN, else Zod's.
    let raw_gstin = s_at(&input, "gstin").unwrap_or_default();
    if raw_gstin.is_empty() || !raw_gstin.is_ascii() {
        return Err(back("gstin: blank or not ASCII (TS answers)"));
    }
    let gstin = super::edits::validate_gstin(raw_gstin).map_err(|_| back("gstin refused (TS answers)"))?;
    let pan = gstin[2..12].to_string();
    let (owner, owner_pan) = match input.get("businessId").and_then(Value::as_str) {
        Some(_) => {
            let bid = uid_at(&input, "businessId")?;
            let Some(r) = query_opt_c(ctx, r#"select "id", "pan" from "business" where "business"."id" = $1"#, &[&bid]).await? else {
                return Err(gst_error("NOT_FOUND", "Business not found"));
            };
            (r.get::<_, Uuid>(0), r.get::<_, String>(1))
        }
        None => match primary_business(ctx).await? {
            Some(b) => b,
            None => {
                let legal = match s_at(&input, "legalName").unwrap_or_default() {
                    "" => query_one_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.get::<_, String>(0),
                    l => l.to_string(),
                };
                insert_business(ctx, &legal, s_at(&input, "tradeName").unwrap_or_default(), &pan).await?
            }
        },
    };
    if owner_pan != pan {
        return Err(gst_error("PAN_MISMATCH", "This GST number belongs to a different PAN. Is it another business?"));
    }
    let f = reg_fields(&input);
    let existing = query_opt_c(ctx, r#"select "id", "cancelled_at" from "gst_registration" where "gst_registration"."gstin" = $1 limit 1"#, &[&gstin]).await?;
    let id: Uuid = match existing {
        Some(r) if r.get::<_, Option<chrono::DateTime<chrono::Utc>>>(1).is_none() => {
            return Err(gst_error("DUPLICATE_GSTIN", "This GST number is already added."));
        }
        Some(r) => {
            let id: Uuid = r.get(0);
            exec_c(
                ctx,
                r#"update "gst_registration" set "business_id" = $1, "registration_type" = $2, "legal_address" = $3, "trade_name" = $4, "email" = $5, "phone" = $6, "invoice_prefix" = $7, "effective_from" = $8::text::date, "cancelled_at" = null where "gst_registration"."id" = $9"#,
                &[&owner, &f.kind, &f.address, &f.trade, &f.email, &f.phone, &f.prefix, &f.from, &id],
            )
            .await?;
            id
        }
        None => query_one_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "gst_registration" ("id", "store_id", "gstin", "business_id", "registration_type", "legal_address", "trade_name", "email", "phone", "invoice_prefix", "effective_from") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text::date) returning "id""#),
            &[&ctx.scope.member.store_id, &gstin, &owner, &f.kind, &f.address, &f.trade, &f.email, &f.phone, &f.prefix, &f.from],
        )
        .await?
        .get(0),
    };
    let has_default = query_opt_c(ctx, r#"select "id" from "gst_registration" where "gst_registration"."is_default" = true limit 1"#, &[]).await?.is_some();
    let make_default = input.get("makeDefault").and_then(Value::as_bool) == Some(true);
    if make_default || !has_default { set_default_registration(ctx, id).await } else { present_registration(ctx, id).await }
}

/// `businessGst.updateRegistration`: everything but the GSTIN.
pub async fn bgst_update_registration(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_update_registration"), &i)?;
    let id = uid_at(&input, "id")?;
    if query_opt_c(ctx, r#"select "id" from "gst_registration" where "gst_registration"."id" = $1"#, &[&id]).await?.is_none() {
        return Err(gst_error("NOT_FOUND", "GST number not found"));
    }
    let f = reg_fields(&input);
    exec_c(
        ctx,
        r#"update "gst_registration" set "registration_type" = $1, "legal_address" = $2, "trade_name" = $3, "email" = $4, "phone" = $5, "invoice_prefix" = $6, "effective_from" = $7::text::date where "gst_registration"."id" = $8"#,
        &[&f.kind, &f.address, &f.trade, &f.email, &f.phone, &f.prefix, &f.from, &id],
    )
    .await?;
    let out = present_registration(ctx, id).await?;
    record_change(ctx, "businessGst.updateRegistration", &i, &out).await;
    Ok(out)
}

/// `businessGst.setDefault`.
pub async fn bgst_set_default(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_reg_id"), &i)?;
    let out = set_default_registration(ctx, uid_at(&input, "id")?).await?;
    record_change(ctx, "businessGst.setDefault", &i, &out).await;
    Ok(out)
}

/// `businessGst.cancelRegistration`: the row stays; its locations are unlinked and, for the
/// default one, the oldest active GSTIN of the main business (else any) takes over.
pub async fn bgst_cancel_registration(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_reg_id"), &i)?;
    let id = uid_at(&input, "id")?;
    let Some(row) = query_opt_c(ctx, r#"select "cancelled_at", "is_default" from "gst_registration" where "gst_registration"."id" = $1"#, &[&id]).await? else {
        return Err(gst_error("NOT_FOUND", "GST number not found"));
    };
    if row.get::<_, Option<chrono::DateTime<chrono::Utc>>>(0).is_none() {
        let was_default: bool = row.get(1);
        exec_c(ctx, r#"update "gst_registration" set "cancelled_at" = $1, "is_default" = false where "gst_registration"."id" = $2"#, &[&now(), &id]).await?;
        exec_c(ctx, r#"update "location" set "gst_registration_id" = null where "location"."gst_registration_id" = $1"#, &[&id]).await?;
        if was_default {
            let next = query_opt_c(
                ctx,
                r#"select "gst_registration"."id" from "gst_registration" inner join "business" on "business"."id" = "gst_registration"."business_id"
                   where "gst_registration"."cancelled_at" is null order by "business"."is_primary" desc, "gst_registration"."created_at" asc limit 1"#,
                &[],
            )
            .await?;
            match next {
                Some(n) => {
                    set_default_registration(ctx, n.get(0)).await?;
                }
                None => mirror_store_gstin(ctx).await?,
            }
        }
    }
    let out = present_registration(ctx, id).await?;
    record_change(ctx, "businessGst.cancelRegistration", &i, &out).await;
    Ok(out)
}

/// `businessGst.linkLocation`: a location in a state may only bill under that state's GSTIN.
pub async fn bgst_link_location(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_link_location"), &i)?;
    let loc = uid_at(&input, "locationId")?;
    let Some(l) = query_opt_c(ctx, r#"select "state_code" from "location" where "location"."id" = $1"#, &[&loc]).await? else {
        return Err(gst_error("NOT_FOUND", "Location not found"));
    };
    let reg: Option<Uuid> = match input.get("gstRegistrationId").and_then(Value::as_str) {
        None => None,
        Some(_) => Some(uid_at(&input, "gstRegistrationId")?),
    };
    if let Some(reg) = reg {
        let Some(r) = query_opt_c(ctx, r#"select "gstin", "cancelled_at" from "gst_registration" where "gst_registration"."id" = $1"#, &[&reg]).await? else {
            return Err(gst_error("NOT_FOUND", "GST number not found"));
        };
        if r.get::<_, Option<chrono::DateTime<chrono::Utc>>>(1).is_some() {
            return Err(gst_error("CANCELLED", "This GST number is cancelled. Pick another one."));
        }
        let gstin: String = r.get(0);
        let reg_state = konst!("gst_state_by_code").get(js_slice2(&gstin, 0, 2)).and_then(Value::as_str).map(str::to_string);
        let raw_state: Option<String> = l.get(0);
        if raw_state.as_deref().is_some_and(|s| !s.is_ascii()) {
            return Err(back("non-ASCII state code"));
        }
        let loc_state = raw_state.map(|s| js_trim(&s).to_ascii_uppercase()).filter(|s| !s.is_empty());
        if let (Some(ls), Some(rs)) = (&loc_state, &reg_state) {
            if ls != rs {
                let name = |c: &str| konst!("indian_state_names").get(c).and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| c.to_string());
                let ln = name(ls);
                return Err(gst_error("STATE_MISMATCH", &format!("This GST number is for {}. A location in {ln} needs a {ln} GST number.", name(rs))));
            }
        }
    }
    exec_c(ctx, r#"update "location" set "gst_registration_id" = $1 where "location"."id" = $2"#, &[&reg, &loc]).await?;
    let out = undefined();
    record_change(ctx, "businessGst.linkLocation", &i, &out).await;
    Ok(out)
}

/// `businessGst.setLocationSelling`: the default location always ships online orders.
pub async fn bgst_location_selling(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_location_selling"), &i)?;
    let loc = uid_at(&input, "locationId")?;
    let sells = input.get("sells").and_then(Value::as_bool) == Some(true);
    let Some(l) = query_opt_c(ctx, r#"select "is_default" from "location" where "location"."id" = $1"#, &[&loc]).await? else {
        return Err(gst_error("NOT_FOUND", "Location not found"));
    };
    if l.get::<_, bool>(0) && !sells {
        return Err(gst_error("DEFAULT_SELLS", "Your default location always ships online orders. Make another location the default first."));
    }
    exec_c(ctx, r#"update "location" set "fulfils_online_orders" = $1 where "location"."id" = $2"#, &[&sells, &loc]).await?;
    let out = undefined();
    record_change(ctx, "businessGst.setLocationSelling", &i, &out).await;
    Ok(out)
}

/// `businessGst.reorderLocations`: the first id ships first. An unknown location is TS's 500.
pub async fn bgst_reorder_locations(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_reorder_locations"), &i)?;
    let mut ids: Vec<Uuid> = Vec::new();
    for v in input.get("locationIds").and_then(Value::as_array).cloned().unwrap_or_default() {
        let id = super::kit_writes_d::uid(v.as_str().unwrap_or_default())?;
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let found = query_c(ctx, r#"select "id" from "location" where "location"."id" = any($1)"#, &[&ids]).await?.len();
    if found != ids.len() {
        return Err(back("a location not found (TS throws InventoryError: 500)"));
    }
    exec_c(ctx, r#"update "location" set "priority" = array_position($1::uuid[], "location"."id") - 1 where "location"."id" = any($1)"#, &[&ids]).await?;
    let out = undefined();
    record_change(ctx, "businessGst.reorderLocations", &i, &out).await;
    Ok(out)
}

/// `businessGst.setMaxParcels`: only `store.shipping.routing` changes.
pub async fn bgst_max_parcels(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_max_parcels"), &i)?;
    let n = input.get("maxParcels").and_then(Value::as_i64).ok_or_else(|| back("maxParcels"))?;
    let routing = json!({ "maxParcels": n });
    exec_c(
        ctx,
        r#"update "store" set "shipping" = jsonb_set(coalesce("store"."shipping", '{}'::jsonb), '{routing}', $1::jsonb) where "store"."id" = $2"#,
        &[&routing, &ctx.scope.member.store_id],
    )
    .await?;
    let out = V::I(n);
    record_change(ctx, "businessGst.setMaxParcels", &i, &out).await;
    Ok(out)
}

/// `businessGst.setLocationPickup`: couriers collect from the location's own full address.
pub async fn bgst_location_pickup(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_location_pickup"), &i)?;
    let loc = uid_at(&input, "locationId")?;
    let Some(l) = query_opt_c(ctx, r#"select "line1", "city", "state_code", "pincode" from "location" where "location"."id" = $1"#, &[&loc]).await? else {
        return Err(gst_error("NOT_FOUND", "Location not found"));
    };
    let pickup = input.get("pickup").cloned().filter(|v| !v.is_null());
    if pickup.is_some() {
        let full = (0..4).all(|n| l.get::<_, Option<String>>(n).is_some_and(|s| !js_trim(&s).is_empty()));
        if !full {
            return Err(gst_error("ADDRESS_INCOMPLETE", "Add this location’s full address (line 1, city, state and PIN code) before couriers collect from it."));
        }
    }
    exec_c(ctx, r#"update "location" set "courier_pickup" = $1 where "location"."id" = $2"#, &[&pickup, &loc]).await?;
    let out = pickup.map(V::J).unwrap_or(V::Null);
    record_change(ctx, "businessGst.setLocationPickup", &i, &out).await;
    Ok(out)
}

/// `businessGst.setLocationLocalDelivery` (PIN codes kept once each).
pub async fn bgst_local_delivery(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_local_delivery"), &i)?;
    let loc = uid_at(&input, "locationId")?;
    let value = match input.get("localDelivery").cloned().filter(|v| !v.is_null()) {
        None => None,
        Some(mut v) => {
            // The schema's refine (stripped from the program): on means at least one PIN code.
            let on = v.get("enabled").and_then(Value::as_bool) == Some(true);
            if on && v.get("pincodes").and_then(Value::as_array).is_none_or(|p| p.is_empty()) {
                return Err(back("localDelivery: on without PIN codes (Zod: TS answers)"));
            }
            let mut seen: Vec<Value> = Vec::new();
            for p in v.get("pincodes").and_then(Value::as_array).cloned().unwrap_or_default() {
                if !seen.contains(&p) {
                    seen.push(p);
                }
            }
            v["pincodes"] = Value::Array(seen);
            Some(v)
        }
    };
    let n = exec_c(ctx, r#"update "location" set "local_delivery" = $1 where "location"."id" = $2"#, &[&value, &loc]).await?;
    if n == 0 {
        return Err(back("location not found (TS throws CommerceError: 500)"));
    }
    let out = value.map(V::J).unwrap_or(V::Null);
    record_change(ctx, "businessGst.setLocationLocalDelivery", &i, &out).await;
    Ok(out)
}

/// `businessGst.setLocationStorePickup`.
pub async fn bgst_store_pickup(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_bgst_store_pickup"), &i)?;
    let loc = uid_at(&input, "locationId")?;
    let value = input.get("storePickup").cloned().filter(|v| !v.is_null());
    let n = exec_c(ctx, r#"update "location" set "store_pickup" = $1 where "location"."id" = $2"#, &[&value, &loc]).await?;
    if n == 0 {
        return Err(back("location not found (TS throws CommerceError: 500)"));
    }
    let out = value.map(V::J).unwrap_or(V::Null);
    record_change(ctx, "businessGst.setLocationStorePickup", &i, &out).await;
    Ok(out)
}

// ---- Markets ----------------------------------------------------------------------------------

/// `markets.saveSettings`: only `preferences.markets` changes.
pub async fn markets_save_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let markets = parse_in(zprog!("in_markets_save_settings"), &i)?;
    exec_c(
        ctx,
        r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || jsonb_build_object('markets', $1::jsonb) where "store"."id" = $2"#,
        &[&markets, &ctx.scope.member.store_id],
    )
    .await?;
    let out = V::J(markets);
    record_change(ctx, "markets.saveSettings", &i, &out).await;
    Ok(out)
}

// ---- Shipping zones ---------------------------------------------------------------------------

/// `getShippingZone`: the zone with its rates in order; Null when gone.
pub(super) async fn zone_with_rates(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let V::O(mut z) = kit::table_one(ctx, &super::tables::SHIPPING_ZONE, r#"where "shipping_zone"."id" = $1"#, &[&id]).await? else {
        return Ok(V::Null);
    };
    // rust-api-ok: one zone's rates (a handful)
    let rates = kit::table_rows(ctx, &super::tables::SHIPPING_RATE, r#"where "shipping_rate"."zone_id" = $1 order by "shipping_rate"."position" asc, "shipping_rate"."id" asc"#, &[&id]).await?;
    super::put(&mut z, "rates", V::A(rates));
    Ok(V::O(z))
}

/// `zoneFields`: what the activity log compares (rates without ids or times).
pub(super) fn zone_fields(zone: &V) -> Value {
    let j = as_json(zone);
    let Some(o) = j.as_object() else { return json!({}) };
    let rates: Vec<Value> = o
        .get("rates")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|mut r| {
            if let Some(m) = r.as_object_mut() {
                for k in ["id", "zoneId", "storeId", "createdAt", "updatedAt"] {
                    m.shift_remove(k);
                }
            }
            r
        })
        .collect();
    json!({ "name": o.get("name"), "stateCodes": o.get("stateCodes"), "pincodeRules": o.get("pincodeRules"), "rates": rates })
}

/// `coverage(input)`: India's states and PIN code rules only when India is covered.
fn coverage(input: &Value) -> (Vec<String>, Vec<String>, Value) {
    let strs = |k: &str| -> Vec<String> { input.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default() };
    let listed = strs("countryCodes");
    let listed = if listed.is_empty() { vec!["IN".to_string()] } else { listed };
    let mut countries: Vec<String> = Vec::new();
    for c in listed {
        if !countries.contains(&c) {
            countries.push(c);
        }
    }
    let india = countries.iter().any(|c| c == "IN");
    let mut states: Vec<String> = Vec::new();
    if india {
        for s in strs("stateCodes") {
            if !states.contains(&s) {
                states.push(s);
            }
        }
    }
    let rules = if india { input.get("pincodeRules").cloned().unwrap_or(json!([])) } else { json!([]) };
    (countries, states, rules)
}

/// `syncRates`: rates not sent are removed, known ones updated, the rest added, in order.
async fn sync_rates(ctx: &Ctx<'_>, zone: Uuid, rates: &[Value]) -> R<()> {
    let known: Vec<Uuid> = query_c(ctx, r#"select "id" from "shipping_rate" where "shipping_rate"."zone_id" = $1"#, &[&zone]).await?.iter().map(|r| r.get(0)).collect();
    let id_of = |r: &Value| r.get("id").and_then(Value::as_str).and_then(|s| Uuid::parse_str(s).ok()).filter(|u| known.contains(u));
    let kept: Vec<Uuid> = rates.iter().filter_map(id_of).collect();
    exec_c(ctx, r#"delete from "shipping_rate" where ("shipping_rate"."zone_id" = $1 and not ("shipping_rate"."id" = any($2)))"#, &[&zone, &kept]).await?;
    for (n, r) in rates.iter().enumerate() {
        let courier = r.get("courierAppId").and_then(Value::as_str).map(str::to_string);
        let c = courier.is_some();
        let cond = if c { "none".to_string() } else { s_at(r, "condition").unwrap_or("none").to_string() };
        let int = |k: &str| r.get(k).and_then(Value::as_i64).map(|x| x as i32);
        let banded = !c && s_at(r, "condition") != Some("none");
        let min = if banded { int("minValue") } else { None };
        let max = if banded { int("maxValue") } else { None };
        let price = if c { 0 } else { int("pricePaise").unwrap_or(0) };
        let free = if c { None } else { int("freeAbovePaise") };
        let cod = if c { None } else { int("codSurchargePaise") };
        let tmin = if c { None } else { int("minTransitDays") };
        let tmax = if c { None } else { int("maxTransitDays") };
        let handling = if c { int("handlingFeePaise") } else { None };
        let pos = n as i32;
        let name = s_at(r, "name").unwrap_or_default();
        match id_of(r) {
            Some(id) => {
                exec_c(
                    ctx,
                    r#"update "shipping_rate" set "name" = $1, "condition" = $2, "min_value" = $3, "max_value" = $4, "price_paise" = $5, "free_above_paise" = $6, "cod_surcharge_paise" = $7, "min_transit_days" = $8, "max_transit_days" = $9, "courier_app_id" = $10, "handling_fee_paise" = $11, "position" = $12, "updated_at" = $13 where "shipping_rate"."id" = $14"#,
                    &[&name, &cond, &min, &max, &price, &free, &cod, &tmin, &tmax, &courier, &handling, &pos, &now(), &id],
                )
                .await?;
            }
            None => {
                exec_c(
                    ctx,
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    &format!(r#"insert into "shipping_rate" ("id", "store_id", "zone_id", "name", "condition", "min_value", "max_value", "price_paise", "free_above_paise", "cod_surcharge_paise", "min_transit_days", "max_transit_days", "courier_app_id", "handling_fee_paise", "position") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)"#),
                    &[&ctx.scope.member.store_id, &zone, &name, &cond, &min, &max, &price, &free, &cod, &tmin, &tmax, &courier, &handling, &pos],
                )
                .await?;
            }
        }
    }
    Ok(())
}

/// `ensureGeneralProfile`: the General profile, made (and given every zone without one) first.
pub(super) async fn general_profile(ctx: &Ctx<'_>) -> R<Uuid> {
    if let Some(r) = query_opt_c(ctx, r#"select "id" from "shipping_profile" where "shipping_profile"."is_default" = true limit 1"#, &[]).await? {
        return Ok(r.get(0));
    }
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "shipping_profile" ("id", "store_id", "name", "is_default", "position") values ({NEW_ID_SQL}, $1, 'General', true, 0) on conflict do nothing"#),
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let Some(r) = query_opt_c(ctx, r#"select "id" from "shipping_profile" where "shipping_profile"."is_default" = true limit 1"#, &[]).await? else {
        return Err(back("General profile insert returned nothing"));
    };
    let id: Uuid = r.get(0);
    exec_c(ctx, r#"update "shipping_zone" set "profile_id" = $1 where "shipping_zone"."profile_id" is null"#, &[&id]).await?;
    Ok(id)
}

/// `shipping.zones.create`.
pub async fn zones_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_zones_create"), &i)?;
    let profile = match input.get("profileId").and_then(Value::as_str) {
        Some(_) => uid_at(&input, "profileId")?,
        None => general_profile(ctx).await?,
    };
    let (countries, states, rules) = coverage(&input);
    let id: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "shipping_zone" ("id", "store_id", "profile_id", "name", "country_codes", "state_codes", "pincode_rules", "position")
                    values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, coalesce((select max("position") from "shipping_zone"), -1) + 1) returning "id""#),
        &[&ctx.scope.member.store_id, &profile, &s_at(&input, "name").unwrap_or_default(), &countries, &states, &rules],
    )
    .await?
    .get(0);
    sync_rates(ctx, id, input.get("rates").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])).await?;
    let out = zone_with_rates(ctx, id).await?;
    record_change(ctx, "shipping.zones.create", &i, &out).await;
    Ok(out)
}

/// `shipping.zones.update`, noting the zone's fields before and after.
pub async fn zones_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_zones_update"), &i)?;
    let id = uid_at(&input, "id")?;
    let data = input.get("data").cloned().unwrap_or(json!({}));
    let before = zone_with_rates(ctx, id).await?;
    let (countries, states, rules) = coverage(&data);
    let n = exec_c(
        ctx,
        r#"update "shipping_zone" set "name" = $1, "country_codes" = $2, "state_codes" = $3, "pincode_rules" = $4, "updated_at" = $5 where "shipping_zone"."id" = $6"#,
        &[&s_at(&data, "name").unwrap_or_default(), &countries, &states, &rules, &now(), &id],
    )
    .await?;
    if n == 0 {
        return Err(not_found(&format!("Shipping zone {id} not found")));
    }
    sync_rates(ctx, id, data.get("rates").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])).await?;
    let out = zone_with_rates(ctx, id).await?;
    let before_f = if matches!(before, V::Null) { json!({}) } else { zone_fields(&before) };
    let note = Note { before: before_f, after: zone_fields(&out), label: None, resource_id: None };
    record_change_noted(ctx, "shipping.zones.update", &i, &out, Some(note)).await;
    Ok(out)
}

// ---- Saved packages ---------------------------------------------------------------------------

pub(super) fn pkg_not_found() -> Out {
    not_found("That package is no longer there. Refresh the page.")
}

pub(super) fn pkg_refused(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// `changePackages`, the read half: the saved boxes under the row lock, and the column.
pub(super) async fn boxes_locked(ctx: &Ctx<'_>) -> R<(Value, Vec<Value>)> {
    let row = query_one_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1 for update"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.get::<_, Option<Value>>(0).filter(|v| !v.is_null()).unwrap_or(json!({}));
    if !raw.is_object() {
        return Err(back("store.shipping is not an object"));
    }
    let list = raw.get("boxPresets").cloned().filter(|v| !v.is_null()).unwrap_or(json!([]));
    match safe_parse(zprog!("box_presets"), &list).map_err(back)? {
        Some(Value::Array(b)) => Ok((raw, b)),
        _ => Err(pkg_refused("Your saved packages could not be read.")),
    }
}

pub(super) async fn save_boxes(ctx: &Ctx<'_>, boxes: &[Value]) -> R<()> {
    let b = Value::Array(boxes.to_vec());
    exec_c(
        ctx,
        r#"update "store" set "shipping" = coalesce("store"."shipping", '{}'::jsonb) || jsonb_build_object('boxPresets', $1::jsonb) where "store"."id" = $2"#,
        &[&b, &ctx.scope.member.store_id],
    )
    .await?;
    Ok(())
}

pub(super) fn box_id(b: &Value) -> &str {
    b.get("id").and_then(Value::as_str).unwrap_or_default()
}

fn mark_main(boxes: &mut [Value], id: &str) {
    for b in boxes.iter_mut() {
        let main = box_id(b) == id;
        b["isDefault"] = Value::Bool(main);
    }
}

/// `said(box)`: the package without its id and main flag.
pub(super) fn said(b: &Value) -> Value {
    let mut b = b.clone();
    if let Some(m) = b.as_object_mut() {
        m.shift_remove("id");
        m.shift_remove("isDefault");
    }
    b
}

/// `fields(input)`: the write without `main`; an envelope is 1 cm high.
fn package_fields(input: &Value) -> Value {
    let mut d = input.clone();
    if let Some(m) = d.as_object_mut() {
        m.shift_remove("main");
        if m.get("kind").and_then(Value::as_str) == Some("envelope") {
            m.insert("heightCm".into(), json!(1));
        }
    }
    d
}

async fn random_uuid(ctx: &Ctx<'_>) -> R<String> {
    Ok(query_one_c(ctx, "select gen_random_uuid()::text", &[]).await?.get(0))
}

const PACKAGES_MAX: usize = 100;

fn check_room(boxes: &[Value]) -> R<()> {
    if boxes.len() < PACKAGES_MAX {
        return Ok(());
    }
    Err(pkg_refused(&format!("All {PACKAGES_MAX} packages are used. Delete one you no longer need to add another.")))
}

fn box_note(before: Value, after: &Value) -> Option<Note> {
    Some(Note { before, after: said(after), label: s_at(after, "name").map(str::to_string), resource_id: Some(box_id(after).to_string()) })
}

/// `shipping.packages.create`.
pub async fn packages_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_packages_create"), &i)?;
    let (_, mut boxes) = boxes_locked(ctx).await?;
    check_room(&boxes)?;
    let mut added = package_fields(&input);
    let id = random_uuid(ctx).await?;
    added["id"] = Value::String(id.clone());
    added["isDefault"] = Value::Bool(boxes.is_empty());
    boxes.push(added.clone());
    if input.get("main").and_then(Value::as_bool) == Some(true) {
        mark_main(&mut boxes, &id);
    }
    save_boxes(ctx, &boxes).await?;
    let out = V::J(added.clone());
    record_change_noted(ctx, "shipping.packages.create", &i, &out, box_note(json!({}), &added)).await;
    Ok(out)
}

/// `shipping.packages.update`.
pub async fn packages_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_packages_update"), &i)?;
    let id = s_at(&input, "id").unwrap_or_default().to_string();
    let data = input.get("data").cloned().unwrap_or(json!({}));
    let (_, mut boxes) = boxes_locked(ctx).await?;
    let Some(at) = boxes.iter().position(|b| box_id(b) == id) else { return Err(pkg_not_found()) };
    let before = boxes[at].clone();
    let mut after = before.clone();
    if let (Some(a), Some(f)) = (after.as_object_mut(), package_fields(&data).as_object()) {
        for (k, v) in f {
            a.insert(k.clone(), v.clone());
        }
    }
    boxes[at] = after.clone();
    if data.get("main").and_then(Value::as_bool) == Some(true) {
        mark_main(&mut boxes, &id);
    }
    save_boxes(ctx, &boxes).await?;
    let out = V::J(after.clone());
    record_change_noted(ctx, "shipping.packages.update", &i, &out, box_note(said(&before), &after)).await;
    Ok(out)
}

/// `copyName`: "… copy", then "… copy 2"..., kept within 60 characters.
fn copy_name(name: &str, boxes: &[Value]) -> String {
    let taken: Vec<&str> = boxes.iter().filter_map(|b| b.get("name").and_then(Value::as_str)).collect();
    let mut n = 1;
    loop {
        let end = if n == 1 { " copy".to_string() } else { format!(" copy {n}") };
        let keep: String = name.chars().take(60 - end.len()).collect();
        let next = format!("{}{end}", keep.trim_end());
        if !taken.contains(&next.as_str()) {
            return next;
        }
        n += 1;
    }
}

/// `shipping.packages.duplicate`: the copy goes right after the original.
pub async fn packages_duplicate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_packages_id"), &i)?;
    let id = s_at(&input, "id").unwrap_or_default().to_string();
    let (_, mut boxes) = boxes_locked(ctx).await?;
    let Some(at) = boxes.iter().position(|b| box_id(b) == id) else { return Err(pkg_not_found()) };
    check_room(&boxes)?;
    let name = s_at(&boxes[at], "name").unwrap_or_default().to_string();
    if !name.is_ascii() {
        return Err(back("non-ASCII package name (UTF-16 slicing)"));
    }
    let mut copy = boxes[at].clone();
    copy["id"] = Value::String(random_uuid(ctx).await?);
    copy["name"] = Value::String(copy_name(&name, &boxes));
    copy["isDefault"] = Value::Bool(false);
    boxes.insert(at + 1, copy.clone());
    save_boxes(ctx, &boxes).await?;
    let out = V::J(copy.clone());
    record_change_noted(ctx, "shipping.packages.duplicate", &i, &out, box_note(json!({}), &copy)).await;
    Ok(out)
}

/// `shipping.packages.makeMain`.
pub async fn packages_make_main(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_packages_make_main"), &i)?;
    let id = s_at(&input, "id").unwrap_or_default().to_string();
    let (_, mut boxes) = boxes_locked(ctx).await?;
    let Some(next) = boxes.iter().find(|b| box_id(b) == id).cloned() else { return Err(pkg_not_found()) };
    let before = boxes.iter().find(|b| b.get("isDefault").and_then(Value::as_bool) == Some(true)).or(boxes.first()).cloned();
    mark_main(&mut boxes, &id);
    save_boxes(ctx, &boxes).await?;
    let out = V::obj().set("id", id.clone()).build();
    let note = Note {
        before: json!({ "mainPackage": before.as_ref().and_then(|b| b.get("name")).cloned() }),
        after: json!({ "mainPackage": next.get("name") }),
        label: s_at(&next, "name").map(str::to_string),
        resource_id: Some(id),
    };
    // `{ mainPackage: undefined }` has no key in TS's JSON.
    let mut note = note;
    if before.is_none() {
        note.before = json!({});
    }
    record_change_noted(ctx, "shipping.packages.makeMain", &i, &out, Some(note)).await;
    Ok(out)
}

// ---- Loyalty rewards and tiers ----------------------------------------------------------------

/// `saveReward` / `saveTier`: the parsed fields written by column name (Postgres reads each from
/// JSON as the column's type); the whole row back.
async fn save_loyalty_row(ctx: &Ctx<'_>, table: &super::Table, name: &str, id: Option<Uuid>, values: &Value, missing: &str) -> R<V> {
    let Some(o) = values.as_object() else { return Err(back("loyalty input")) };
    let cols: Vec<String> = o.keys().map(|k| snake(k)).collect();
    let mut rec = serde_json::Map::new();
    for (k, v) in o {
        rec.insert(snake(k), v.clone());
    }
    let rec = Value::Object(rec);
    let quoted: Vec<String> = cols.iter().map(|c| format!("\"{c}\"")).collect();
    let list = quoted.join(", ");
    let at = now();
    let id = match id {
        Some(id) => {
            let n = exec_c(
                ctx,
                // rust-api-ok: column names come from the input program's own keys
                &format!(r#"update "{name}" set ({list}, "updated_at") = (select {list}, $2::timestamptz from jsonb_populate_record(null::"{name}", $1::jsonb)) where "{name}"."id" = $3"#),
                &[&rec, &at, &id],
            )
            .await?;
            if n == 0 {
                return Err(Out::Err(RpcError::new("NOT_FOUND", 404, missing).with_data(json!({ "reason": "not_found" }))));
            }
            id
        }
        None => query_one_c(
            ctx,
            // rust-api-ok: column names come from the input program's own keys
            &format!(r#"insert into "{name}" ("id", "store_id", {list}, "created_at", "updated_at") select {NEW_ID_SQL}, $2, {list}, $3, $3 from jsonb_populate_record(null::"{name}", $1::jsonb) returning "id""#),
            &[&rec, &ctx.scope.member.store_id, &at],
        )
        .await?
        .get(0),
    };
    // rust-api-ok: a generated column list (tables.rs) plus a fixed tail
    kit::table_one(ctx, table, &format!(r#"where "{name}"."id" = $1"#), &[&id]).await
}

fn opt_id(input: &Value) -> R<Option<Uuid>> {
    match input.get("id").and_then(Value::as_str) {
        None => Ok(None),
        Some(_) => Ok(Some(uid_at(input, "id")?)),
    }
}

/// `loyalty.rewards.save`, with RewardInputSchema's checks (a refusal is Zod's: TS answers).
pub async fn loyalty_reward_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_reward_save"), &i)?;
    super::kit_batch3::loyalty_installed(ctx).await?;
    let r = input.get("reward").cloned().unwrap_or(json!({}));
    let num = |k: &str| r.get(k).and_then(Value::as_i64);
    let kind = s_at(&r, "type").unwrap_or_default();
    let value = num("value").unwrap_or(0);
    let mut ok = true;
    if matches!(kind, "amount_off" | "custom_amount_off" | "store_credit") {
        ok &= value > 0;
    }
    if kind == "percent_off" {
        ok &= (1..=10_000).contains(&value);
    }
    if kind == "free_product" {
        ok &= r.get("productId").and_then(Value::as_str).is_some_and(|s| !s.is_empty());
    }
    if kind == "custom_amount_off" {
        ok &= num("pointsCost").unwrap_or(0) > 0;
        ok &= match (num("minPoints"), num("maxPoints")) {
            (Some(a), Some(b)) => a <= b,
            _ => true,
        };
    }
    if !ok {
        return Err(back("reward refused by its checks (TS answers)"));
    }
    let out = save_loyalty_row(ctx, &super::tables::LOYALTY_REWARD, "loyalty_reward", opt_id(&input)?, &r, "Reward not found").await?;
    record_change(ctx, "loyalty.rewards.save", &i, &out).await;
    Ok(out)
}

/// `loyalty.tiers.save`.
pub async fn loyalty_tier_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_tier_save"), &i)?;
    super::kit_batch3::loyalty_installed(ctx).await?;
    let t = input.get("tier").cloned().unwrap_or(json!({}));
    let out = save_loyalty_row(ctx, &super::tables::LOYALTY_TIER, "loyalty_tier", opt_id(&input)?, &t, "Tier not found").await?;
    record_change(ctx, "loyalty.tiers.save", &i, &out).await;
    Ok(out)
}

// ---- Back in stock ----------------------------------------------------------------------------

/// `backInStock.settings.save`: the saved settings with the form's fields over them.
pub async fn bis_settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let patch = parse_in(zprog!("in_bis_settings_save"), &i)?;
    let current = match super::kit_batch3::back_in_stock_settings(ctx, In::new(Value::Null)).await? {
        V::J(v) => v,
        _ => return Err(back("back in stock settings")),
    };
    let mut merged = current.as_object().cloned().unwrap_or_default();
    for (k, v) in patch.as_object().cloned().unwrap_or_default() {
        merged.insert(k, v);
    }
    let Some(next) = safe_parse(zprog!("back_in_stock_settings"), &Value::Object(merged)).map_err(back)? else {
        return Err(back("merged settings refused (TS throws ZodError: 500)"));
    };
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "back_in_stock_settings" ("id", "store_id", "settings", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3)
                    on conflict ("store_id") do update set "settings" = $2, "updated_at" = $3"#),
        &[&ctx.scope.member.store_id, &next, &now()],
    )
    .await?;
    let out = V::J(next);
    record_change(ctx, "backInStock.settings.save", &i, &out).await;
    Ok(out)
}

// ---- Affiliates -------------------------------------------------------------------------------

fn ok_true() -> V {
    V::obj().set("ok", true).build()
}

/// `affiliates.saveNote`.
pub async fn aff_save_note(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_save_note"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let note = s_at(&input, "note").unwrap_or_default();
    exec_c(ctx, r#"update "affiliate" set "note" = $1, "updated_at" = $2 where "affiliate"."id" = $3"#, &[&note, &now(), &id]).await?;
    let out = ok_true();
    record_change(ctx, "affiliates.saveNote", &i, &out).await;
    Ok(out)
}

/// `affiliates.clearReview`.
pub async fn aff_clear_review(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_id"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    exec_c(ctx, r#"update "affiliate" set "review_reasons" = '[]'::jsonb, "updated_at" = $1 where "affiliate"."id" = $2"#, &[&now(), &id]).await?;
    let out = ok_true();
    record_change(ctx, "affiliates.clearReview", &i, &out).await;
    Ok(out)
}

/// `affiliates.setRate`: the affiliate's own commission rule, or null for the program's.
pub async fn aff_set_rate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_aff_set_rate"), &i)?;
    super::kit_batch3::affiliates_program(ctx).await?;
    let id = uid_at(&input, "id")?;
    let rule = input.get("rule").cloned().filter(|v| !v.is_null());
    let n = exec_c(ctx, r#"update "affiliate" set "rate_override" = $1, "updated_at" = $2 where "affiliate"."id" = $3"#, &[&rule, &now(), &id]).await?;
    if n == 0 {
        return Err(not_found("Affiliate not found"));
    }
    let out = ok_true();
    record_change(ctx, "affiliates.setRate", &i, &out).await;
    Ok(out)
}
