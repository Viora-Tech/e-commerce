//! Orders wave 3 (26 Dec, unswept): taking over an imported order, the merchant's own shopper
//! login app, and pre-order campaign create / update.
//!
//! Sources: routers/order-edit.ts (`takeOver`), core order/takeover.ts, order/fulfillment-orders.ts
//! (`ensureFulfillmentOrders`), order/committed-stock.ts (`holdTakenOverStock`);
//! routers/customer-accounts.ts (`saveApp`), core shopper-login/credentials.ts
//! (`saveOwnLoginApp`), settings/secrets.ts (`encryptProviderSettings`); routers/preorders.ts,
//! core preorder/campaigns-service.ts, campaign-variants.ts, campaigns.ts (`checkMoney`).
//!
//! Hands back to TS:
//! - takeOver: an order with no parcels yet after `adopt_order_parcels`, because TS plans them
//!   (`groupIntoParcels`); a parcel with no location.
//! - saveApp: a stored secret under a retired key (TS re-encrypts it).
//! - campaigns: a ship date (`z.coerce.date`), content or design given (their hex transforms), or
//!   input `checkMoney` refuses (TS answers Zod's 400).

use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_orders4::{bundle_note, bundle_of};
use super::kit_writes_wave_o1::{bad, iso};
use super::mo_values::js_trim;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use uuid::Uuid;

// ---- orders.takeOver -------------------------------------------------------------------------------

fn not_takeable(msg: String) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(json!({ "code": "ORDER_NOT_TAKEABLE" })))
}

async fn order_row(ctx: &Ctx<'_>, order: Uuid) -> R<V> {
    let cols = returning_list(ctx, "order").await?;
    // rust-api-ok: the column list comes from the table itself
    let row = query_opt_c(ctx, &format!(r#"select {cols} from "order" where "order"."id" = $1"#), &[&order]).await?;
    row.as_ref().map(row_v).ok_or_else(|| Out::Err(RpcError::new("NOT_FOUND", 404, "Order not found")))
}

/// JS `/cash on delivery|\bcod\b/i.test(s)`.
fn cod_name(s: &str) -> bool {
    let l = s.to_lowercase();
    if l.contains("cash on delivery") {
        return true;
    }
    let b = l.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    let mut i = 0;
    while let Some(p) = l[i..].find("cod") {
        let at = i + p;
        let before = at == 0 || !word(b[at - 1]);
        let after = at + 3 >= b.len() || !word(b[at + 3]);
        if before && after {
            return true;
        }
        i = at + 1;
    }
    false
}

/// `holdTakenOverStock`: the order's unsent units held as committed (on hand and committed up
/// together, available unchanged), through a bundle's recipe; logged as `other`.
async fn hold_taken_over(ctx: &Ctx<'_>, variant: Uuid, quantity: i32, location: Uuid) -> R<()> {
    if quantity <= 0 {
        return Ok(());
    }
    let tracked = query_opt_c(ctx, r#"select "track_inventory" from "variant" where "variant"."id" = $1"#, &[&variant])
        .await?
        .and_then(|x| x.get::<_, Option<bool>>(0))
        .unwrap_or(false);
    if !tracked {
        return Ok(());
    }
    const NOTE: &str = "Imported order taken over: its units held as committed (available unchanged)";
    let lands: Vec<(Uuid, i32, String)> = match bundle_of(ctx, variant).await? {
        None => vec![(variant, quantity, NOTE.to_string())],
        Some(b) => b.components.iter().map(|(c, per)| (*c, quantity * per, bundle_note(Some(NOTE), &b.title, *per))).collect(),
    };
    for (v, q, note) in lands {
        let level = query_opt_c(
            ctx,
            r#"update "inventory_level" set "on_hand" = "inventory_level"."on_hand" + $1, "reserved" = "inventory_level"."reserved" + $1 where ("inventory_level"."variant_id" = $2 and "inventory_level"."location_id" = $3) returning "location_id""#,
            &[&q, &v, &location],
        )
        .await?;
        let Some(l) = level else { continue };
        let loc: Uuid = l.get(0);
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "inventory_adjustment" ("id", "store_id", "variant_id", "location_id", "delta", "reason", "note") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'other', $5)"#),
            &[&ctx.scope.member.store_id, &v, &loc, &q, &note],
        )
        .await?;
    }
    Ok(())
}

async fn has_parcels(ctx: &Ctx<'_>, order: Uuid) -> R<bool> {
    Ok(query_opt_c(ctx, r#"select "id" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 limit 1"#, &[&order]).await?.is_some())
}

/// `ensureFulfillmentOrders` for an open order: parcels already there (or adopted from another
/// store) are kept; planning new ones hands back.
async fn ensure_parcels(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    if has_parcels(ctx, order).await? {
        return Ok(());
    }
    let elsewhere: i64 = query_opt_c(ctx, r#"select coalesce(adopt_order_parcels($1::uuid, $2::uuid), 0)::bigint"#, &[&ctx.scope.member.store_id, &order])
        .await?
        .map(|r| r.get(0))
        .unwrap_or(0);
    if elsewhere > 0 || has_parcels(ctx, order).await? {
        return Ok(());
    }
    let lines = query_c(ctx, r#"select 1 from "order_line" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false) limit 1"#, &[&order]).await?;
    if lines.is_empty() {
        return Ok(());
    }
    Err(back("takeOver: the order has no parcels yet (TS plans them)"))
}

/// `orders.takeOver` (`takeOverImportedOrder`): an imported order still waiting to go out is
/// managed here from now on; its unsent units are held as committed.
pub async fn orders_take_over(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_take_over"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let author = ctx.session.email.clone();
    let o = query_opt_c(
        ctx,
        r#"select "imported_from", "import_meta", "status", "fulfillment_status", "number", "checkout_paid_at" is null, "payment_method" from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?
    .ok_or_else(|| Out::Err(RpcError::new("NOT_FOUND", 404, "Order not found")))?;
    let (imported, meta): (Option<String>, Option<Value>) = (o.get(0), o.get(1));
    let Some(source) = imported else {
        let taken = meta.as_ref().and_then(|m| m.get("takenOver")).is_some_and(|t| !matches!(t, Value::Null | Value::Bool(false)) && t != &json!(0) && t != &json!(""));
        if taken {
            let out = order_row(ctx, order).await?;
            record_change(ctx, "orders.takeOver", &i, &out).await;
            return Ok(out);
        }
        return Err(not_takeable(format!("Order {order} was placed here; there is nothing to take over")));
    };
    let (status, fstatus): (String, String) = (o.get(2), o.get(3));
    if !(status == "open" && (fstatus == "unfulfilled" || fstatus == "partially_fulfilled")) {
        return Err(not_takeable("Only an imported order that is still open (not shipped, not cancelled) can be managed here".into()));
    }
    let number = i64::from(o.get::<_, i32>(4));
    let mut meta = match meta {
        Some(Value::Object(m)) => m,
        None | Some(Value::Null) => {
            let mut m = Map::new();
            m.insert("name".into(), json!(format!("#{number}")));
            m
        }
        Some(_) => return Err(back("takeOver: import_meta is not an object")),
    };
    let cod = o.get::<_, bool>(5)
        && match meta.get("paymentMethod") {
            None | Some(Value::Null) => false,
            Some(Value::String(s)) => cod_name(s),
            Some(_) => return Err(back("takeOver: a payment method that is not text")),
        };
    meta.insert("takenOver".into(), json!({ "at": iso(now()), "by": author, "source": source }));
    let set_cod = cod && o.get::<_, Option<String>>(6).is_none();
    let meta = Value::Object(meta);
    if set_cod {
        exec_c(ctx, r#"update "order" set "imported_from" = null, "import_meta" = $1, "payment_method" = 'cod' where "order"."id" = $2"#, &[&meta, &order]).await?;
    } else {
        exec_c(ctx, r#"update "order" set "imported_from" = null, "import_meta" = $1 where "order"."id" = $2"#, &[&meta, &order]).await?;
    }
    ensure_parcels(ctx, order).await?;
    let units = query_c(
        ctx,
        r#"select "order_line"."variant_id", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity", "fulfillment_order"."location_id" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" <> 'cancelled')"#,
        &[&order],
    )
    .await?;
    for u in &units {
        let (variant, q, done, loc): (Uuid, i32, i32, Option<Uuid>) = (u.get(0), u.get(1), u.get(2), u.get(3));
        if q - done <= 0 {
            continue;
        }
        let Some(loc) = loc else { return Err(back("takeOver: a parcel with no location")) };
        hold_taken_over(ctx, variant, q - done, loc).await?;
    }
    let mut chars = source.chars();
    let head: String = chars.next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
    let body = format!(
        "Imported from {head}{} and now managed in Koomerce: it can be shipped, edited and cancelled here. Stock was not taken again; its unsent items are held as committed.",
        chars.as_str()
    );
    super::kit_writes_orders3::order_note(ctx, order, &body, Some(&author)).await?;
    super::order_recompute::recompute(ctx, order).await?;
    let out = order_row(ctx, order).await?;
    record_change(ctx, "orders.takeOver", &i, &out).await;
    Ok(out)
}

// ---- customerAccounts.saveApp ----------------------------------------------------------------------

/// `LOGIN_APP_FIELDS`: each provider's keys and which are secrets.
fn login_fields(provider: &str) -> &'static [(&'static str, bool)] {
    match provider {
        "google" => &[("clientId", false), ("clientSecret", true)],
        "apple" => &[("servicesId", false), ("teamId", false), ("keyId", false), ("privateKey", true)],
        "facebook" => &[("appId", false), ("appSecret", true)],
        "truecaller" => &[("partnerKey", false), ("partnerName", false)],
        _ => &[],
    }
}

/// `customerAccounts.saveApp` (`saveOwnLoginApp`): a masked secret sent back keeps the stored one.
pub async fn customer_accounts_save_app(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_save_login_app"), &i)?;
    let provider = s_at(&input, "provider").ok_or_else(|| back("input: provider"))?.to_string();
    let fields = input.get("fields").and_then(Value::as_object).cloned().unwrap_or_default();
    let secret = ctx.keys.current.clone().ok_or_else(|| Out::Fallback("no SETTINGS_SECRET".into()))?;
    let sid = ctx.scope.member.store_id;
    let raw: Option<Value> = query_opt_c(ctx, r#"select "login_providers" from "store" where "store"."id" = $1"#, &[&sid]).await?.and_then(|r| r.get(0));
    let (enabled, mut providers) = super::kit_writes_wave_o2::stored_login(raw.filter(|v| !v.is_null()));
    let before = providers.get(&provider).and_then(Value::as_object).cloned().unwrap_or_default();
    let mut next = Map::new();
    let mut missing: Vec<&str> = Vec::new();
    for (key, _) in login_fields(&provider) {
        let value = match fields.get(*key) {
            Some(Value::String(s)) => js_trim(s).to_string(),
            _ => String::new(),
        };
        let kept = if value.starts_with("••••") { before.get(*key).and_then(Value::as_str).unwrap_or_default().to_string() } else { value };
        if kept.is_empty() {
            missing.push(key);
        }
        next.insert((*key).to_string(), Value::String(kept));
    }
    if !missing.is_empty() {
        return Err(bad(format!("Fill in: {}", missing.join(", "))));
    }
    let mut enabled_next = enabled;
    if !enabled_next.contains(&provider) {
        enabled_next.push(provider.clone());
    }
    let mut seen: Vec<String> = Vec::new();
    enabled_next.retain(|p| if seen.contains(p) { false } else { seen.push(p.clone()); true });
    providers.insert(provider.clone(), Value::Object(next));
    // `encryptProviderSettings(merged, secret, secretFieldsOf)`.
    let current = format!("v2.{}.", crate::crypto::key_id(&secret));
    let mut sealed = Map::new();
    for (id, cfg) in providers {
        let Value::Object(cfg) = cfg else { return Err(back("login apps: a provider that is not an object")) };
        let mut out = Map::new();
        for (k, v) in cfg {
            let s = v.as_str().unwrap_or_default().to_string();
            let is_secret = login_fields(&id).iter().any(|(f, sec)| *f == k && *sec);
            let value = if s.starts_with("v1.") || s.starts_with("v2.") {
                if !s.starts_with(&current) {
                    return Err(back("login apps: a secret under a retired key (TS re-encrypts it)"));
                }
                s
            } else if is_secret && !s.is_empty() {
                crate::crypto::encrypt_secret(&s, &secret)
            } else {
                s
            };
            out.insert(k, Value::String(value));
        }
        sealed.insert(id, Value::Object(out));
    }
    let stored = json!({ "enabled": enabled_next, "providers": sealed });
    exec_c(ctx, r#"update "store" set "login_providers" = $1 where "store"."id" = $2"#, &[&stored, &sid]).await?;
    let out = V::obj().set("ok", V::Bool(true)).build();
    record_change(ctx, "customerAccounts.saveApp", &i, &out).await;
    Ok(out)
}

// ---- preorders.campaigns.create / update -----------------------------------------------------------

fn int_or_null(v: &Value, k: &str) -> R<Option<i32>> {
    match v.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(n) => n.as_i64().and_then(|x| i32::try_from(x).ok()).map(Some).ok_or_else(|| back(format!("input: {k}"))),
    }
}

fn uuids(v: &Value, k: &str) -> R<Option<Vec<Uuid>>> {
    match v.get(k) {
        None => Ok(None),
        Some(Value::Array(a)) => a.iter().map(|x| uid(x.as_str().ok_or_else(|| back(format!("input: {k}")))?)).collect::<R<Vec<_>>>().map(Some),
        Some(_) => Err(back(format!("input: {k}"))),
    }
}

/// `checkMoney` (the schemas' superRefine): a refusal is Zod's 400, which TS answers.
fn check_money(v: &Value) -> R<()> {
    let truthy = |k: &str| v.get(k).and_then(Value::as_i64).is_some_and(|n| n != 0);
    let mode = s_at(v, "paymentMode");
    let dtype = s_at(v, "discountType");
    let refused = (mode == Some("fixed") && !truthy("depositPaise"))
        || (mode == Some("percentage") && !truthy("depositPercent"))
        || (dtype.is_some_and(|d| d != "none") && !truthy("discountValue"))
        || (dtype == Some("percentage") && v.get("discountValue").and_then(Value::as_i64).unwrap_or(0) > 90);
    if refused {
        return Err(back("input: checkMoney refuses (TS answers)"));
    }
    Ok(())
}

/// The fields only TS parses: a ship date (`z.coerce.date`), content and design (hex transforms).
fn ts_only_fields(v: &Value) -> R<()> {
    if v.get("shipDate").is_some_and(|d| !d.is_null()) {
        return Err(back("campaign: a ship date (z.coerce.date)"));
    }
    for k in ["content", "design"] {
        if v.get(k).is_some_and(|c| c.as_object().is_none_or(|m| !m.is_empty())) {
            return Err(back(format!("campaign: {k} given (hex transforms)")));
        }
    }
    Ok(())
}

/// `variantAllowsPreorder`.
fn allows(o: &Option<Value>) -> bool {
    o.as_ref().and_then(|v| v.get("enabled")) != Some(&Value::Bool(false))
}

/// `withPreorderAllowed` / `withPreorderLimit`: the override without `key`, plus `add` when set;
/// null when nothing is left.
fn with_key(o: &Option<Value>, key: &str, add: Option<Value>) -> R<Option<Value>> {
    let mut m = match o {
        None | Some(Value::Null) => Map::new(),
        Some(Value::Object(m)) => m.clone(),
        Some(_) => return Err(back("preorder_override is not an object")),
    };
    m.remove(key);
    if let Some(a) = add {
        m.insert(key.to_string(), a);
    }
    Ok(if m.is_empty() { None } else { Some(Value::Object(m)) })
}

/// `setMembers`.
async fn set_members(ctx: &Ctx<'_>, campaign: Uuid, products: &[Uuid], at: DateTime<Utc>) -> R<()> {
    let ids: Vec<Uuid> = products.to_vec();
    if ids.is_empty() {
        exec_c(ctx, r#"update "product" set "preorder_campaign_id" = null, "updated_at" = $2 where "product"."preorder_campaign_id" = $1"#, &[&campaign, &at]).await?;
        return Ok(());
    }
    exec_c(
        ctx,
        r#"update "product" set "preorder_campaign_id" = null, "updated_at" = $2 where ("product"."preorder_campaign_id" = $1 and not ("product"."id" = any($3)))"#,
        &[&campaign, &at, &ids],
    )
    .await?;
    exec_c(ctx, r#"update "product" set "preorder_campaign_id" = $1, "updated_at" = $2 where "product"."id" = any($3)"#, &[&campaign, &at, &ids]).await?;
    Ok(())
}

/// `setMemberTerms`.
async fn set_member_terms(ctx: &Ctx<'_>, members: &[&Value]) -> R<()> {
    let at = now();
    for m in members {
        let product = uid_at(m, "productId")?;
        let wanted: Option<Vec<Uuid>> = match m.get("variantIds") {
            None | Some(Value::Null) => None,
            Some(_) => uuids(m, "variantIds")?,
        };
        let rows = query_c(ctx, r#"select "id", "preorder_override" from "variant" where ("variant"."product_id" = $1 and "variant"."archived_at" is null)"#, &[&product]).await?;
        for v in &rows {
            let (id, ov): (Uuid, Option<Value>) = (v.get(0), v.get(1));
            let allowed = wanted.as_ref().is_none_or(|w| w.contains(&id));
            if allows(&ov) == allowed {
                continue;
            }
            let next = with_key(&ov, "enabled", (!allowed).then_some(Value::Bool(false)))?;
            exec_c(ctx, r#"update "variant" set "preorder_override" = $1, "updated_at" = $2 where "variant"."id" = $3"#, &[&next, &at, &id]).await?;
        }
        let Some(p) = query_opt_c(ctx, r#"select "preorder_own" from "product" where "product"."id" = $1"#, &[&product]).await? else { continue };
        let mut own: Vec<String> = p.get::<_, Vec<String>>(0).into_iter().filter(|f| f != "limit").collect();
        match int_or_null(m, "limit")? {
            None => {
                exec_c(ctx, r#"update "product" set "preorder_own" = $1, "updated_at" = $2 where "product"."id" = $3"#, &[&own, &at, &product]).await?;
            }
            Some(limit) => {
                own.push("limit".into());
                exec_c(ctx, r#"update "product" set "preorder_own" = $1, "preorder_limit" = $2, "updated_at" = $3 where "product"."id" = $4"#, &[&own, &limit, &at, &product]).await?;
            }
        }
    }
    Ok(())
}

/// `setCampaignVariantLimits`.
async fn set_variant_limits(ctx: &Ctx<'_>, campaign: Uuid, limits: &[Value]) -> R<()> {
    if limits.is_empty() {
        return Ok(());
    }
    let mut wanted: Vec<(Uuid, Option<i32>)> = Vec::new();
    for l in limits {
        let id = uid_at(l, "variantId")?;
        let limit = int_or_null(l, "limit")?;
        match wanted.iter_mut().find(|(v, _)| *v == id) {
            Some(w) => w.1 = limit,
            None => wanted.push((id, limit)),
        }
    }
    let ids: Vec<Uuid> = wanted.iter().map(|w| w.0).collect();
    let rows = query_c(
        ctx,
        r#"select "variant"."id", "variant"."preorder_override" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."id" = any($1) and "product"."preorder_campaign_id" = $2 and "variant"."archived_at" is null)"#,
        &[&ids, &campaign],
    )
    .await?;
    let at = now();
    for v in &rows {
        let (id, ov): (Uuid, Option<Value>) = (v.get(0), v.get(1));
        let limit = wanted.iter().find(|w| w.0 == id).and_then(|w| w.1);
        let current = ov.as_ref().and_then(|o| o.get("limit")).filter(|l| !l.is_null());
        let same = match (current, limit) {
            (None, None) => true,
            (Some(c), Some(l)) => c.as_f64() == Some(f64::from(l)),
            _ => false,
        };
        if same {
            continue;
        }
        let next = with_key(&ov, "limit", limit.map(|l| json!(l)))?;
        exec_c(ctx, r#"update "variant" set "preorder_override" = $1, "updated_at" = $2 where "variant"."id" = $3"#, &[&next, &at, &id]).await?;
    }
    Ok(())
}

/// The members to apply: only those of the products being set, when products are given.
fn members_for<'a>(input: &'a Value, products: &Option<Vec<Uuid>>) -> R<Vec<&'a Value>> {
    let Some(all) = input.get("members").and_then(Value::as_array) else { return Ok(vec![]) };
    let mut out = Vec::new();
    for m in all {
        let p = uid_at(m, "productId")?;
        if products.as_ref().is_none_or(|ps| ps.contains(&p)) {
            out.push(m);
        }
    }
    Ok(out)
}

async fn campaign_view(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    super::kit_batch4::preorder_campaign_get(ctx, In::new(json!({ "id": id.to_string() }))).await
}

/// `preorders.campaigns.create` (`createPreorderCampaign`).
pub async fn preorder_campaign_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_campaign_create"), &i)?;
    check_money(&input)?;
    ts_only_fields(&input)?;
    let s = |k: &str| s_at(&input, k).map(String::from).ok_or_else(|| back(format!("input: {k}")));
    let markets = uuids(&input, "marketIds")?.unwrap_or_default();
    let locations = uuids(&input, "locationIds")?.unwrap_or_default();
    let channels: Vec<String> = input.get("channels").and_then(Value::as_array).map(|a| a.iter().filter_map(|c| c.as_str().map(String::from)).collect()).unwrap_or_default();
    let content = input.get("content").cloned().unwrap_or_else(|| json!({}));
    let design = input.get("design").cloned().unwrap_or_else(|| json!({}));
    let row = query_opt_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            r#"insert into "preorder_campaign" ("id", "store_id", "name", "status", "ship_date", "ships_in_days", "limit", "payment_mode", "deposit_paise", "deposit_percent", "discount_type", "discount_value", "market_ids", "location_ids", "channels", "mixed_cart", "sold_out_in_cart", "content", "design")
               values ({NEW_ID_SQL}, $1, $2, $3, null, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) returning "id""#
        ),
        &[
            &ctx.scope.member.store_id,
            &s("name")?,
            &s("status")?,
            &int_or_null(&input, "shipsInDays")?,
            &int_or_null(&input, "limit")?,
            &s("paymentMode")?,
            &int_or_null(&input, "depositPaise")?,
            &int_or_null(&input, "depositPercent")?,
            &s("discountType")?,
            &int_or_null(&input, "discountValue")?,
            &markets,
            &locations,
            &channels,
            &s("mixedCart")?,
            &s("soldOutInCart")?,
            &content,
            &design,
        ],
    )
    .await?
    .ok_or_else(|| back("preorder campaign insert returned nothing"))?;
    let id: Uuid = row.get(0);
    let products = uuids(&input, "productIds")?.unwrap_or_default();
    set_members(ctx, id, &products, now()).await?;
    let members = members_for(&input, &Some(products))?;
    set_member_terms(ctx, &members).await?;
    let limits = input.get("variantLimits").and_then(Value::as_array).cloned().unwrap_or_default();
    set_variant_limits(ctx, id, &limits).await?;
    let out = campaign_view(ctx, id).await?;
    record_change(ctx, "preorders.campaigns.create", &i, &out).await;
    Ok(out)
}

/// `preorders.campaigns.update` (`updatePreorderCampaign`): fields left out keep their value.
pub async fn preorder_campaign_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_campaign_update"), &i)?;
    check_money(&input)?;
    ts_only_fields(&input)?;
    let id = uid_at(&input, "id")?;
    let found = query_opt_c(ctx, r#"select "id" from "preorder_campaign" where "preorder_campaign"."id" = $1"#, &[&id]).await?;
    if found.is_none() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Campaign not found")));
    }
    let at = now();
    exec_c(ctx, r#"update "preorder_campaign" set "updated_at" = $1 where "preorder_campaign"."id" = $2"#, &[&at, &id]).await?;
    for (key, col) in [("name", "name"), ("status", "status"), ("paymentMode", "payment_mode"), ("discountType", "discount_type"), ("mixedCart", "mixed_cart"), ("soldOutInCart", "sold_out_in_cart")] {
        if let Some(v) = s_at(&input, key) {
            // rust-api-ok: column names come from the fixed list above
            exec_c(ctx, &format!(r#"update "preorder_campaign" set "{col}" = $1 where "preorder_campaign"."id" = $2"#), &[&v, &id]).await?;
        }
    }
    for (key, col) in [("shipsInDays", "ships_in_days"), ("limit", "limit"), ("depositPaise", "deposit_paise"), ("depositPercent", "deposit_percent"), ("discountValue", "discount_value")] {
        if input.get(key).is_some() {
            let v = int_or_null(&input, key)?;
            // rust-api-ok: column names come from the fixed list above
            exec_c(ctx, &format!(r#"update "preorder_campaign" set "{col}" = $1 where "preorder_campaign"."id" = $2"#), &[&v, &id]).await?;
        }
    }
    if input.get("shipDate").is_some() {
        exec_c(ctx, r#"update "preorder_campaign" set "ship_date" = null where "preorder_campaign"."id" = $1"#, &[&id]).await?;
    }
    for (key, col) in [("marketIds", "market_ids"), ("locationIds", "location_ids")] {
        if let Some(v) = uuids(&input, key)? {
            // rust-api-ok: column names come from the fixed list above
            exec_c(ctx, &format!(r#"update "preorder_campaign" set "{col}" = $1 where "preorder_campaign"."id" = $2"#), &[&v, &id]).await?;
        }
    }
    if let Some(a) = input.get("channels").and_then(Value::as_array) {
        let channels: Vec<String> = a.iter().filter_map(|c| c.as_str().map(String::from)).collect();
        exec_c(ctx, r#"update "preorder_campaign" set "channels" = $1 where "preorder_campaign"."id" = $2"#, &[&channels, &id]).await?;
    }
    for key in ["content", "design"] {
        if let Some(v) = input.get(key) {
            // rust-api-ok: column names come from the fixed list above
            exec_c(ctx, &format!(r#"update "preorder_campaign" set "{key}" = $1 where "preorder_campaign"."id" = $2"#), &[v, &id]).await?;
        }
    }
    let products = uuids(&input, "productIds")?;
    if let Some(p) = &products {
        set_members(ctx, id, p, now()).await?;
    }
    if input.get("members").is_some() {
        let members = members_for(&input, &products)?;
        set_member_terms(ctx, &members).await?;
    }
    if let Some(l) = input.get("variantLimits").and_then(Value::as_array) {
        set_variant_limits(ctx, id, l).await?;
    }
    let out = campaign_view(ctx, id).await?;
    record_change(ctx, "preorders.campaigns.update", &i, &out).await;
    Ok(out)
}
