//! Finance wave C (finance4): Customers › Companies writes (`companies.ts`, core
//! customers/companies.ts) and the company contracts writes (`company-contracts.ts`, core
//! contracts/service.ts + settings.ts + snapshot.ts).
//!
//! - companies: create / update / delete / addContact / removeContact, ported fully.
//! - companyContracts: updateSettings, save, cancelLink, delete, setSigner ported fully;
//!   `send` ports every refusal of `sendContract` before the link is made, then hands back (the
//!   email goes through TS); `pdf` ports its refusals (contracts off, not signed) and hands back
//!   a signed one (the PDF is printed in TS).
//!
//! A `ContractError` answers as `contractRefusal` does: NOT_FOUND for CONTRACT_NOT_FOUND and
//! CONTRACTS_OFF, else BAD_REQUEST, with `data.code`. Uppercase uuids hand back (TS compares raw
//! strings with stored ids, e.g. `row.companyId !== draft.companyId`).
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::{uid, uid_at};
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use uuid::Uuid;

fn not_found(msg: &str) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

/// `contractRefusal` over a `ContractError(code, message)`.
fn contract_err(code: &str, msg: impl Into<String>) -> Out {
    let missing = code == "CONTRACT_NOT_FOUND" || code == "CONTRACTS_OFF";
    let e = if missing { RpcError::new("NOT_FOUND", 404, msg) } else { RpcError::new("BAD_REQUEST", 400, msg) };
    Out::Err(e.with_data(json!({ "code": code })))
}

/// JS `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    super::ai_client::js_trim(s)
}

/// An optional uuid field of the parsed input: absent → None, null → Some(None).
fn opt_field_uuid(v: &Value, k: &str) -> R<Option<Option<Uuid>>> {
    match v.get(k) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(s)) => Ok(Some(Some(uid(s)?))),
        Some(_) => Err(back(format!("input: {k}"))),
    }
}

/// An optional text field: absent → None, null → Some(None).
fn opt_field_str(v: &Value, k: &str) -> R<Option<Option<String>>> {
    match v.get(k) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(s)) => Ok(Some(Some(s.clone()))),
        Some(_) => Err(back(format!("input: {k}"))),
    }
}

// ---- Companies ----------------------------------------------------------------------------------

/// `parseGstin`: undefined leaves it (None), null or blank clears it (Some(None)), else the
/// checked upper-case GSTIN or the BAD_REQUEST TS throws.
fn parse_gstin(input: &Value) -> R<Option<Option<String>>> {
    match input.get("gstin") {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(raw)) => {
            if js_trim(raw).is_empty() {
                return Ok(Some(None));
            }
            match super::edits::validate_gstin(raw) {
                Ok(g) => Ok(Some(Some(g))),
                Err(msg) => Err(Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(json!({ "field": "gstin" })))),
            }
        }
        Some(_) => Err(back("input: gstin")),
    }
}

/// `toAddress`: undefined leaves it (None), null clears it (Some(None)), else the stored shape.
fn to_address(input: &Value, k: &str) -> R<Option<Option<Value>>> {
    let a = match input.get(k) {
        None => return Ok(None),
        Some(Value::Null) => return Ok(Some(None)),
        Some(Value::Object(a)) => a,
        Some(_) => return Err(back(format!("input: {k}"))),
    };
    let s = |f: &str| a.get(f).and_then(Value::as_str).unwrap_or("").to_string();
    let or_null = |f: &str| match a.get(f).and_then(Value::as_str) {
        Some(x) if !x.is_empty() => Value::String(x.to_string()),
        _ => Value::Null,
    };
    let country = match a.get("country").and_then(Value::as_str) {
        Some(c) if !c.is_empty() => c.to_string(),
        _ => "IN".to_string(),
    };
    let mut m = Map::new();
    m.insert("name".into(), Value::String(s("name")));
    m.insert("line1".into(), Value::String(s("line1")));
    m.insert("line2".into(), or_null("line2"));
    m.insert("city".into(), Value::String(s("city")));
    m.insert("stateCode".into(), Value::String(s("stateCode")));
    m.insert("pincode".into(), Value::String(s("pincode")));
    m.insert("country".into(), Value::String(country));
    m.insert("phone".into(), or_null("phone"));
    Ok(Some(Some(Value::Object(m))))
}

/// `note === undefined ? undefined : note || null`.
fn note_of(input: &Value) -> R<Option<Option<String>>> {
    Ok(opt_field_str(input, "note")?.map(|n| n.filter(|s| !s.is_empty())))
}

/// `companies.create` (`createCompany`): the whole new row.
pub async fn companies_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_companies_create"), &i)?;
    let name = s_at(&input, "name").ok_or_else(|| back("input: name"))?.to_string();
    let gstin = parse_gstin(&input)?.flatten();
    let note = note_of(&input)?.flatten();
    let billing = to_address(&input, "billingAddress")?.flatten();
    let shipping = to_address(&input, "shippingAddress")?.flatten();
    let cols = returning_list(ctx, "company").await?;
    let row = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; the column list is the table's own
            r#"insert into "company" ("id", "store_id", "name", "gstin", "note", "billing_address", "shipping_address") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6) returning {cols}"#
        ),
        &[&ctx.scope.member.store_id, &name, &gstin, &note, &billing, &shipping],
    )
    .await?;
    let out = row.as_ref().map(row_v).unwrap_or(V::Null);
    record_change(ctx, "companies.create", &i, &out).await;
    Ok(out)
}

/// `companies.update` (`updateCompany`): only the fields given change; NOT_FOUND for no row.
pub async fn companies_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_companies_update"), &i)?;
    let id = uid_at(&input, "id")?;
    let name = opt_field_str(&input, "name")?;
    if matches!(name, Some(None)) {
        return Err(back("input: name null"));
    }
    let gstin = parse_gstin(&input)?;
    let note = note_of(&input)?;
    let billing = to_address(&input, "billingAddress")?;
    let shipping = to_address(&input, "shippingAddress")?;
    let cols = returning_list(ctx, "company").await?;
    let at = now();
    let (set_name, name_v) = (name.is_some(), name.flatten());
    let (set_gstin, gstin_v) = (gstin.is_some(), gstin.flatten());
    let (set_note, note_v) = (note.is_some(), note.flatten());
    let (set_bill, bill_v) = (billing.is_some(), billing.flatten());
    let (set_ship, ship_v) = (shipping.is_some(), shipping.flatten());
    let row = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: the column list is the table's own
            r#"update "company" set "updated_at" = $1,
                 "name" = case when $2::bool then $3::text else "company"."name" end,
                 "gstin" = case when $4::bool then $5::text else "company"."gstin" end,
                 "note" = case when $6::bool then $7::text else "company"."note" end,
                 "billing_address" = case when $8::bool then $9::jsonb else "company"."billing_address" end,
                 "shipping_address" = case when $10::bool then $11::jsonb else "company"."shipping_address" end
               where "company"."id" = $12 returning {cols}"#
        ),
        &[&at, &set_name, &name_v, &set_gstin, &gstin_v, &set_note, &note_v, &set_bill, &bill_v, &set_ship, &ship_v, &id],
    )
    .await?;
    let Some(row) = row else { return Err(not_found("Company not found")) };
    let out = row_v(&row);
    record_change(ctx, "companies.update", &i, &out).await;
    Ok(out)
}

/// `clearCompanyContracts`: refuses a company with a signed contract, else removes the rest.
async fn clear_company_contracts(ctx: &Ctx<'_>, company: Uuid) -> R<()> {
    let signed = query_opt_c(
        ctx,
        r#"select "id" from "company_contract" where ("company_contract"."company_id" = $1 and "company_contract"."status" = 'signed') limit 1"#,
        &[&company],
    )
    .await?;
    if signed.is_some() {
        return Err(contract_err("COMPANY_HAS_SIGNED_CONTRACT", "This company has a signed contract, so it cannot be deleted"));
    }
    exec_c(ctx, r#"delete from "company_contract" where "company_contract"."company_id" = $1"#, &[&company]).await?;
    Ok(())
}

/// `companies.delete` (`deleteCompany`): contacts unlinked, unsigned contracts removed.
pub async fn companies_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_companies_delete"), &i)?;
    let id = uid_at(&input, "id")?;
    clear_company_contracts(ctx, id).await?;
    exec_c(ctx, r#"update "customer" set "company_id" = null where "customer"."company_id" = $1"#, &[&id]).await?;
    let gone = super::query_c(ctx, r#"delete from "company" where "company"."id" = $1 returning "id""#, &[&id]).await?;
    let out = V::obj().set("deleted", V::Bool(!gone.is_empty())).build();
    record_change(ctx, "companies.delete", &i, &out).await;
    Ok(out)
}

/// `companies.addContact` (`addCompanyContact`): `{ id }` of the customer, or NOT_FOUND.
pub async fn companies_add_contact(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_companies_add_contact"), &i)?;
    let company = uid_at(&input, "companyId")?;
    let customer = uid_at(&input, "customerId")?;
    let own = query_opt_c(ctx, r#"select "id" from "company" where "company"."id" = $1"#, &[&company]).await?;
    if own.is_none() {
        return Err(not_found("Company or customer not found"));
    }
    let at = now();
    let row = query_opt_c(
        ctx,
        r#"update "customer" set "company_id" = $1, "updated_at" = $2 where ("customer"."id" = $3 and "customer"."anonymised_at" is null) returning "id""#,
        &[&company, &at, &customer],
    )
    .await?;
    let Some(row) = row else { return Err(not_found("Company or customer not found")) };
    let cid: Uuid = row.get(0);
    let out = V::obj().set("id", V::S(cid.to_string())).build();
    record_change(ctx, "companies.addContact", &i, &out).await;
    Ok(out)
}

/// `companies.removeContact` (`removeCompanyContact`): `{ removed }`.
pub async fn companies_remove_contact(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_companies_remove_contact"), &i)?;
    let company = uid_at(&input, "companyId")?;
    let customer = uid_at(&input, "customerId")?;
    let at = now();
    let rows = super::query_c(
        ctx,
        r#"update "customer" set "company_id" = null, "updated_at" = $1 where ("customer"."id" = $2 and "customer"."company_id" = $3) returning "id""#,
        &[&at, &customer, &company],
    )
    .await?;
    let out = V::obj().set("removed", V::Bool(!rows.is_empty())).build();
    record_change(ctx, "companies.removeContact", &i, &out).await;
    Ok(out)
}

// ---- Company contracts --------------------------------------------------------------------------

/// `contractsOn`: `store.preferences.contracts` parsed by `{ enabled: boolean default false }`;
/// anything else (not an object, a non-boolean `enabled`) is off.
async fn contracts_on(ctx: &Ctx<'_>) -> R<bool> {
    let row = query_opt_c(
        ctx,
        r#"select coalesce(jsonb_typeof("preferences"->'contracts') = 'object' and "preferences"->'contracts'->'enabled' = 'true'::jsonb, false) from "store" where "store"."id" = $1"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    Ok(row.map(|r| r.get::<_, Option<bool>>(0).unwrap_or(false)).unwrap_or(false))
}

/// `requireContracts`.
async fn require_contracts(ctx: &Ctx<'_>) -> R<()> {
    if contracts_on(ctx).await? {
        Ok(())
    } else {
        Err(contract_err("CONTRACTS_OFF", "Contracts are not turned on for this store"))
    }
}

/// The fields of a contract row the writes look at.
struct Locked {
    company_id: Uuid,
    status: String,
    signer: Option<Uuid>,
    body: String,
    ends_on: Option<String>,
}

/// `lockedContract`: contracts on, then the row under lock, or CONTRACT_NOT_FOUND.
async fn locked_contract(ctx: &Ctx<'_>, id: Uuid) -> R<Locked> {
    require_contracts(ctx).await?;
    let row = query_opt_c(
        ctx,
        r#"select "company_id", "status", "signer_customer_id", "body", "ends_on"::text from "company_contract" where "company_contract"."id" = $1 for update"#,
        &[&id],
    )
    .await?;
    let Some(r) = row else { return Err(contract_err("CONTRACT_NOT_FOUND", "Contract not found")) };
    Ok(Locked { company_id: r.get(0), status: r.get(1), signer: r.get(2), body: r.get(3), ends_on: r.get(4) })
}

fn signed_refusal() -> Out {
    contract_err("CONTRACT_SIGNED", "This contract is signed, so it can no longer be changed or deleted")
}

/// `contractSigner`: the contact in this company, with name and email.
async fn contract_signer(ctx: &Ctx<'_>, company: Uuid, customer: Uuid) -> R<Option<(Option<String>, Option<String>)>> {
    let row = query_opt_c(
        ctx,
        r#"select "name", "email" from "customer" where ("customer"."id" = $1 and "customer"."company_id" = $2)"#,
        &[&customer, &company],
    )
    .await?;
    Ok(row.map(|r| (r.get(0), r.get(1))))
}

/// `addContractEvent`.
async fn add_event(ctx: &Ctx<'_>, contract: Uuid, kind: &str, actor: &str, at: &chrono::DateTime<chrono::Utc>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "company_contract_event" ("id", "store_id", "contract_id", "kind", "actor", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5)"#),
        &[&ctx.scope.member.store_id, &contract, &kind, &actor, at],
    )
    .await?;
    Ok(())
}

/// `companyContracts.updateSettings` (`setContractsOn`): answers the input.
pub async fn contracts_update_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_contracts_update_settings"), &i)?;
    let enabled = input.get("enabled").and_then(Value::as_bool).ok_or_else(|| back("input: enabled"))?;
    let patch = json!({ "contracts": { "enabled": enabled } });
    exec_c(
        ctx,
        r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || $1::jsonb where "store"."id" = $2"#,
        &[&patch, &ctx.scope.member.store_id],
    )
    .await?;
    let out = V::obj().set("enabled", V::Bool(enabled)).build();
    record_change(ctx, "companyContracts.updateSettings", &i, &out).await;
    Ok(out)
}

/// `"2,000"`: `PRICES_MAX.toLocaleString('en-IN')`.
const PRICES_MAX: i64 = 2_000;

/// What `buildContractSnapshot` checks before Save writes: the company, the price list (and its
/// size, as `catalogRupeePrices` refuses it), and the draft order. The copy itself is not kept.
async fn check_snapshot(ctx: &Ctx<'_>, company: Uuid, catalog: Option<Uuid>, draft_order: Option<Uuid>) -> R<()> {
    let names = query_opt_c(
        ctx,
        r#"select "company"."name" from "company" inner join "store" on "store"."id" = "company"."store_id" where "company"."id" = $1"#,
        &[&company],
    )
    .await?;
    if names.is_none() {
        return Err(contract_err("CONTRACT_NOT_FOUND", "Company not found"));
    }
    if let Some(cat) = catalog {
        let list = query_opt_c(ctx, r#"select "name", "scope" from "catalog" where "catalog"."id" = $1"#, &[&cat]).await?;
        let Some(list) = list else {
            return Err(contract_err("CONTRACT_INVALID", "That price list was deleted. Pick another or remove it"));
        };
        let list_name: String = list.get(0);
        let scope: Option<String> = list.get(1);
        let chosen = scope.as_deref() == Some("chosen");
        let n = query_one_c(
            ctx,
            r#"select count(*)::int8 from (select 1 from "variant" inner join "product" on "product"."id" = "variant"."product_id"
                 left join "catalog_price" on ("catalog_price"."catalog_id" = $1 and "catalog_price"."variant_id" = "variant"."id" and "catalog_price"."currency" = 'INR')
                 where ("product"."status" = 'active' and "product"."is_system_test" = false
                   and (not $2::bool or "product"."id" in (
                     select cp.product_id from "catalog_product" cp where cp.catalog_id = $1
                     union
                     select col.product_id from "catalog_collection" cc join "collection_product" col on col.collection_id = cc.collection_id where cc.catalog_id = $1)))
                 limit 2001) t"#,
            &[&cat, &chosen],
        )
        .await?;
        if n.get::<_, i64>(0) > PRICES_MAX {
            return Err(contract_err(
                "CONTRACT_INVALID",
                format!("The price list \"{list_name}\" has more than 2,000 products. Pick a smaller one"),
            ));
        }
    }
    if let Some(o) = draft_order {
        let draft = query_opt_c(
            ctx,
            r#"select "order"."id" from "order" inner join "customer" on "customer"."id" = "order"."customer_id" where ("order"."id" = $1 and "order"."status" = 'draft' and "customer"."company_id" = $2)"#,
            &[&o, &company],
        )
        .await?;
        if draft.is_none() {
            return Err(contract_err(
                "CONTRACT_INVALID",
                "That draft order was placed, deleted or is not this company\u{2019}s. Pick another or remove it",
            ));
        }
    }
    Ok(())
}

/// `companyContracts.save` (`saveContract`): a new draft, or a change to an unsent one; `{ id }`.
pub async fn contracts_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_contracts_save"), &i)?;
    let id = match input.get("id") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(uid(s)?),
        Some(_) => return Err(back("input: id")),
    };
    let c = input.get("contract").cloned().ok_or_else(|| back("input: contract"))?;
    let company = uid_at(&c, "companyId")?;
    let name = s_at(&c, "name").ok_or_else(|| back("input: name"))?.to_string();
    let body = s_at(&c, "body").ok_or_else(|| back("input: body"))?.to_string();
    let terms = s_at(&c, "paymentTerms").ok_or_else(|| back("input: paymentTerms"))?.to_string();
    let starts = s_at(&c, "startsOn").ok_or_else(|| back("input: startsOn"))?.to_string();
    let link_days = c.get("linkDays").and_then(Value::as_i64).and_then(|n| i32::try_from(n).ok()).ok_or_else(|| back("input: linkDays"))?;
    let template = opt_field_str(&c, "templateKey")?;
    let catalog = opt_field_uuid(&c, "catalogId")?;
    let ends = opt_field_str(&c, "endsOn")?;
    let draft_order = opt_field_uuid(&c, "draftOrderId")?;
    let signer = opt_field_uuid(&c, "signerCustomerId")?;

    require_contracts(ctx).await?;
    if let Some(Some(s)) = signer {
        if contract_signer(ctx, company, s).await?.is_none() {
            return Err(contract_err("CONTRACT_INVALID", "The person who signs must be a contact of this company"));
        }
    }
    check_snapshot(ctx, company, catalog.flatten(), draft_order.flatten()).await?;

    let actor = ctx.session.email.clone();
    let out_id = match id {
        None => {
            let row = query_opt_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    r#"insert into "company_contract" ("id", "store_id", "company_id", "name", "template_key", "body", "catalog_id", "payment_terms", "starts_on", "ends_on", "draft_order_id", "signer_customer_id", "link_days", "created_by")
                       values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8::text::date, $9::text::date, $10, $11, $12, $13) returning "id""#
                ),
                &[
                    &ctx.scope.member.store_id,
                    &company,
                    &name,
                    &template.clone().flatten(),
                    &body,
                    &catalog.flatten(),
                    &terms,
                    &starts,
                    &ends.clone().flatten(),
                    &draft_order.flatten(),
                    &signer.flatten(),
                    &link_days,
                    &actor,
                ],
            )
            .await?;
            let Some(row) = row else { return Err(contract_err("CONTRACT_NOT_FOUND", "Contract not saved")) };
            row.get::<_, Uuid>(0).to_string()
        }
        Some(id) => {
            let row = locked_contract(ctx, id).await?;
            if row.status == "signed" {
                return Err(signed_refusal());
            }
            if row.status != "draft" {
                return Err(contract_err("CONTRACT_SENT", "This contract was already sent. Cancel its link to change it"));
            }
            if row.company_id != company {
                return Err(contract_err("CONTRACT_NOT_FOUND", "Contract not found"));
            }
            let at = now();
            exec_c(
                ctx,
                r#"update "company_contract" set "company_id" = $1, "name" = $2, "body" = $3, "payment_terms" = $4, "starts_on" = $5::text::date, "link_days" = $6,
                     "template_key" = case when $7::bool then $8::text else "company_contract"."template_key" end,
                     "catalog_id" = case when $9::bool then $10::uuid else "company_contract"."catalog_id" end,
                     "ends_on" = case when $11::bool then $12::text::date else "company_contract"."ends_on" end,
                     "draft_order_id" = case when $13::bool then $14::uuid else "company_contract"."draft_order_id" end,
                     "signer_customer_id" = case when $15::bool then $16::uuid else "company_contract"."signer_customer_id" end,
                     "updated_at" = $17
                   where "company_contract"."id" = $18"#,
                &[
                    &company,
                    &name,
                    &body,
                    &terms,
                    &starts,
                    &link_days,
                    &template.is_some(),
                    &template.clone().flatten(),
                    &catalog.is_some(),
                    &catalog.flatten(),
                    &ends.is_some(),
                    &ends.clone().flatten(),
                    &draft_order.is_some(),
                    &draft_order.flatten(),
                    &signer.is_some(),
                    &signer.flatten(),
                    &at,
                    &id,
                ],
            )
            .await?;
            id.to_string()
        }
    };
    let out = V::obj().set("id", V::S(out_id)).build();
    record_change(ctx, "companyContracts.save", &i, &out).await;
    Ok(out)
}

/// The store's today (`storeToday`), copied from kit_writes_money.rs.
async fn store_today(ctx: &Ctx<'_>, at: &chrono::DateTime<chrono::Utc>) -> R<String> {
    let tz: Option<String> = query_opt_c(ctx, r#"select "timezone" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let tz = tz.unwrap_or_else(|| "Asia/Kolkata".to_string());
    if tz.is_empty() {
        return Err(back("store time zone is empty (Intl throws on TS)"));
    }
    let row = query_one_c(ctx, "select to_char($1::timestamptz at time zone $2, 'YYYY-MM-DD')", &[at, &tz]).await?;
    Ok(row.get(0))
}

/// `companyContracts.send` (`sendContractEmail` → `sendContract`): every refusal before the link
/// is made is answered here; a contract that can be sent hands back (TS freezes the copy, makes
/// the link and emails it in one transaction).
pub async fn contracts_send(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_contracts_send"), &i)?;
    let id = uid_at(&input, "id")?;
    let row = locked_contract(ctx, id).await?;
    if row.status == "signed" {
        return Err(signed_refusal());
    }
    let signer = match row.signer {
        Some(s) => contract_signer(ctx, row.company_id, s).await?,
        None => None,
    };
    let Some((_, email)) = signer else {
        return Err(contract_err("CONTRACT_INVALID", "Pick the contact who signs this contract"));
    };
    if email.as_deref().unwrap_or("").is_empty() {
        return Err(contract_err("CONTRACT_INVALID", "The contact who signs has no email address. Add one first"));
    }
    if js_trim(&row.body).is_empty() {
        return Err(contract_err("CONTRACT_INVALID", "Write the contract text first"));
    }
    if let Some(ends) = row.ends_on.as_deref() {
        if ends < store_today(ctx, &now()).await?.as_str() {
            return Err(contract_err("CONTRACT_INVALID", "The end date has already passed. Pick a later one"));
        }
    }
    Err(back("companyContracts.send: the link and its email are made in TS"))
}

/// `companyContracts.cancelLink` (`cancelContract`): `{ id }`.
pub async fn contracts_cancel_link(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_contracts_cancel_link"), &i)?;
    let id = uid_at(&input, "id")?;
    let row = locked_contract(ctx, id).await?;
    if row.status == "signed" {
        return Err(signed_refusal());
    }
    if row.status == "draft" {
        return Err(contract_err("CONTRACT_NOT_SENT", "This contract has not been sent"));
    }
    let at = now();
    exec_c(
        ctx,
        r#"update "company_contract" set "status" = 'draft', "token_hash" = null, "token_expires_at" = null, "snapshot" = null, "snapshot_sha256" = null,
             "sent_to_name" = null, "sent_to_email" = null, "sent_at" = null, "viewed_at" = null, "updated_at" = $1
           where "company_contract"."id" = $2"#,
        &[&at, &id],
    )
    .await?;
    add_event(ctx, id, "cancelled", &ctx.session.email, &at).await?;
    let out = V::obj().set("id", V::S(id.to_string())).build();
    record_change(ctx, "companyContracts.cancelLink", &i, &out).await;
    Ok(out)
}

/// `companyContracts.delete` (`deleteContract`): `{ companyId }`.
pub async fn contracts_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_contracts_delete"), &i)?;
    let id = uid_at(&input, "id")?;
    let row = locked_contract(ctx, id).await?;
    if row.status == "signed" {
        return Err(signed_refusal());
    }
    exec_c(ctx, r#"delete from "company_contract" where "company_contract"."id" = $1"#, &[&id]).await?;
    let out = V::obj().set("companyId", V::S(row.company_id.to_string())).build();
    record_change(ctx, "companyContracts.delete", &i, &out).await;
    Ok(out)
}

/// `companyContracts.setSigner` (`setContractSigner`): `{ signs }`.
pub async fn contracts_set_signer(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_contracts_set_signer"), &i)?;
    let company = uid_at(&input, "companyId")?;
    let customer = uid_at(&input, "customerId")?;
    let signs = input.get("signs").and_then(Value::as_bool).ok_or_else(|| back("input: signs"))?;
    require_contracts(ctx).await?;
    if !signs {
        exec_c(ctx, r#"delete from "company_contract_signer" where "company_contract_signer"."customer_id" = $1"#, &[&customer]).await?;
    } else {
        if contract_signer(ctx, company, customer).await?.is_none() {
            return Err(contract_err("CONTRACT_INVALID", "Not a contact of this company"));
        }
        exec_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "company_contract_signer" ("id", "store_id", "company_id", "customer_id") values ({NEW_ID_SQL}, $1, $2, $3)
                   on conflict ("customer_id") do update set "company_id" = $2"#
            ),
            &[&ctx.scope.member.store_id, &company, &customer],
        )
        .await?;
    }
    let out = V::obj().set("signs", V::Bool(signs)).build();
    record_change(ctx, "companyContracts.setSigner", &i, &out).await;
    Ok(out)
}

/// `companyContracts.pdf` (`signedContractPdf`): contracts off and an unsigned contract are
/// refused here; a signed one is drawn by files4.rs (one page; more, or Devanagari/CJK, hand back).
pub async fn contracts_pdf(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_contracts_pdf"), &i)?;
    let id = uid_at(&input, "id")?;
    require_contracts(ctx).await?;
    // A signed row always has its copy, signature and time (checks 0313); TS decides the rest.
    let row = query_opt_c(
        ctx,
        r#"select "company_contract"."status" from "company_contract" inner join "company" on "company"."id" = "company_contract"."company_id" where "company_contract"."id" = $1"#,
        &[&id],
    )
    .await?;
    let status: Option<String> = row.map(|r| r.get(0));
    if status.as_deref() != Some("signed") {
        return Err(not_found("This contract is not signed yet"));
    }
    super::files4::signed_contract_pdf(ctx, id).await
}
