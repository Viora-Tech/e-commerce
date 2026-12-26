//! Writes, group I: more settings that only touch the store's own rows. `checkoutSettings.save`
//! (no gateway keys: only `preferences.checkout` and the COD fee), markets (create, update,
//! turn on/off; a market's own domain and the automatic courier zone hand back), shipping
//! profiles (create, update, "Move products here"), Loyalty earn rules and bonus campaigns, and
//! the Delivery options app's options, product rules, route settings and Protect card.
//! A refusal TS's own checks make (Zod, an error TS answers with a 500) hands back.
use super::kit_writes_a::{back, now, parse_in, s_at, slugify};
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_f::not_found;
use super::kit_writes_h::{as_json, general_profile};
use super::writes::{record_change, NEW_ID_SQL};
use super::zparse::{parse_or, safe_parse};
use super::{exec_c, kit, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

// ---- shared -----------------------------------------------------------------------------------

fn bad(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// A JS number as `JSON.stringify` writes it (whole numbers without a fraction).
fn jnum(f: f64) -> Value {
    if f.fract() == 0.0 && f.abs() < 1e15 {
        json!(f as i64)
    } else {
        json!(f)
    }
}

fn strs(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

/// `[...new Set(list)]`.
fn dedup<T: PartialEq + Clone>(list: &[T]) -> Vec<T> {
    let mut out: Vec<T> = Vec::new();
    for x in list {
        if !out.contains(x) {
            out.push(x.clone());
        }
    }
    out
}

fn uuids(v: Option<&Value>) -> R<Vec<Uuid>> {
    strs(v).iter().map(|s| uid(s)).collect()
}

/// `lockStoreApps` + `parseAppsSettings`: `store.apps` under the row lock, as TS keeps it.
async fn lock_apps(ctx: &Ctx<'_>) -> R<Value> {
    let row = query_one_c(ctx, r#"select "apps" from "store" where "store"."id" = $1 for update"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    parse_or(zprog!("apps_settings"), &raw, &json!({ "installed": [] })).map_err(back)
}

/// `withAppSettings(apps, id, { ...own, [key]: value })` written back to `store.apps`.
async fn save_app_entry(ctx: &Ctx<'_>, app: &str, key: &str, value: Value) -> R<()> {
    let mut apps = lock_apps(ctx).await?;
    let Some(o) = apps.as_object_mut() else { return Err(back("store.apps")) };
    let mut settings = o.get("settings").and_then(Value::as_object).cloned().unwrap_or_default();
    let mut own = settings.get(app).and_then(Value::as_object).cloned().unwrap_or_default();
    own.insert(key.to_string(), value);
    settings.insert(app.to_string(), Value::Object(own));
    o.insert("settings".into(), Value::Object(settings));
    exec_c(ctx, r#"update "store" set "apps" = $1 where "store"."id" = $2"#, &[&apps, &ctx.scope.member.store_id]).await?;
    Ok(())
}

// ---- Checkout settings ------------------------------------------------------------------------

/// `checkoutSettings.save`: `preferences.checkout`, and the COD fee when sent (null removes it).
pub async fn checkout_settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_checkout_settings_save"), &i)?;
    let checkout = input.get("settings").cloned().unwrap_or(json!({}));
    let sid = ctx.scope.member.store_id;
    match input.get("codFee") {
        None => {
            exec_c(
                ctx,
                r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || jsonb_build_object('checkout', $1::jsonb) where "store"."id" = $2"#,
                &[&checkout, &sid],
            )
            .await?;
        }
        Some(Value::Null) => {
            exec_c(
                ctx,
                r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || jsonb_build_object('checkout', $1::jsonb),
                   "payments" = coalesce("store"."payments", '{}'::jsonb) || jsonb_build_object('adjustments', coalesce("store"."payments" -> 'adjustments', '{}'::jsonb) - 'cod') where "store"."id" = $2"#,
                &[&checkout, &sid],
            )
            .await?;
        }
        Some(fee) => {
            exec_c(
                ctx,
                r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || jsonb_build_object('checkout', $1::jsonb),
                   "payments" = coalesce("store"."payments", '{}'::jsonb) || jsonb_build_object('adjustments', coalesce("store"."payments" -> 'adjustments', '{}'::jsonb) || jsonb_build_object('cod', $3::jsonb)) where "store"."id" = $2"#,
                &[&checkout, &sid, fee],
            )
            .await?;
        }
    }
    let out = super::kit_batch12::checkout_settings(ctx, In::new(Value::Null)).await?;
    record_change(ctx, "checkoutSettings.save", &i, &out).await;
    Ok(out)
}

// ---- Markets ----------------------------------------------------------------------------------

pub(super) fn market_error(code: &str, msg: &str) -> Out {
    let (name, status) = match code {
        "MARKET_NOT_FOUND" => ("NOT_FOUND", 404),
        "MARKET_CONFLICT" => ("CONFLICT", 409),
        _ => ("BAD_REQUEST", 400),
    };
    Out::Err(RpcError::new(name, status, msg))
}

fn invalid(msg: &str) -> Out {
    market_error("MARKET_INVALID", msg)
}

fn conflict(msg: &str) -> Out {
    market_error("MARKET_CONFLICT", msg)
}

/// A courier app that ships abroad is connected: TS then files the market's uncovered countries
/// in its "Calculated by courier" zone (`syncMarketCourierZone`), which stays in TS.
async fn abroad_courier(ctx: &Ctx<'_>) -> R<bool> {
    let registry = super::orders_get::Registry(kit::installed(ctx).await?);
    let raw = query_opt_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = raw.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let settings = parse_or(zprog!("shipping_settings"), &raw, &json!({})).map_err(back)?;
    let inactive = strs(settings.get("inactive"));
    Ok(strs(settings.get("enabled")).iter().filter(|id| !inactive.contains(id)).any(|id| registry.has(id, "international")))
}

/// The market fields a save writes (`Draft`).
#[derive(Clone)]
struct Draft {
    name: String,
    countries: Vec<String>,
    currency: String,
    locale: String,
    locales: Vec<String>,
    subfolder: Option<String>,
    store_domain_id: Option<String>,
    price_adjustment_bp: i64,
    rounding: String,
    manual_rate: Option<String>,
    duties: String,
}

fn opt_str(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::to_string)
}

/// A parsed create input, or a market view merged with an update's sent fields.
fn draft_from(v: &Value) -> Draft {
    Draft {
        name: opt_str(v, "name").unwrap_or_default(),
        countries: strs(v.get("countries")),
        currency: opt_str(v, "currency").unwrap_or_default(),
        locale: opt_str(v, "locale").unwrap_or_default(),
        locales: strs(v.get("locales")),
        subfolder: opt_str(v, "subfolder"),
        store_domain_id: opt_str(v, "storeDomainId"),
        price_adjustment_bp: v.get("priceAdjustmentBp").and_then(Value::as_i64).unwrap_or(0),
        rounding: opt_str(v, "rounding").unwrap_or_default(),
        manual_rate: opt_str(v, "manualRate"),
        duties: opt_str(v, "duties").unwrap_or_default(),
    }
}

/// `normalise`: countries once each, extra languages without the default, '' subfolder as none.
fn normalise(mut d: Draft) -> Draft {
    d.countries = dedup(&d.countries);
    let locale = d.locale.clone();
    d.locales = dedup(&d.locales).into_iter().filter(|l| *l != locale).collect();
    d.subfolder = d.subfolder.filter(|s| !s.is_empty());
    d
}

/// The languages and rate Zod checks with functions (stripped from the programs).
fn check_market_input(v: &Value) -> R<()> {
    let langs = strs(konst!("markets_consts").get("languages"));
    let mut wanted = strs(v.get("locales"));
    if let Some(l) = v.get("locale").and_then(Value::as_str) {
        wanted.push(l.to_string());
    }
    if wanted.iter().any(|l| !langs.contains(l)) {
        return Err(back("a language Zod refuses (TS answers)"));
    }
    if let Some(rate) = v.get("manualRate").and_then(Value::as_str) {
        if !rate.chars().any(|c| c.is_ascii_digit() && c != '0') {
            return Err(back("manualRate: not above zero (Zod: TS answers)"));
        }
    }
    Ok(())
}

/// `marketPaths`: the first path segments a market answers on the main domain.
fn market_paths(primary: bool, subfolder: Option<&str>, locale: &str, locales: &[String]) -> Vec<String> {
    if primary {
        return locales.iter().filter(|l| *l != locale).cloned().collect();
    }
    let Some(sub) = subfolder.filter(|s| !s.is_empty()) else { return vec![] };
    let place = sub.rsplit('-').next().unwrap_or(sub);
    let mut all = vec![sub.to_string()];
    for l in std::iter::once(locale.to_string()).chain(locales.iter().cloned()) {
        all.push(format!("{l}-{place}"));
    }
    dedup(&all)
}

fn view_paths(m: &Value) -> Vec<String> {
    market_paths(
        m.get("isPrimary").and_then(Value::as_bool) == Some(true),
        m.get("subfolder").and_then(Value::as_str),
        m.get("locale").and_then(Value::as_str).unwrap_or(""),
        &strs(m.get("locales")),
    )
}

fn subfolder_ok(s: &str) -> bool {
    let b = s.as_bytes();
    let pair = |x: &[u8]| x.len() == 2 && x.iter().all(u8::is_ascii_lowercase);
    match b.len() {
        2 => pair(b),
        5 => pair(&b[..2]) && b[2] == b'-' && pair(&b[3..]),
        _ => false,
    }
}

/// Every market view (`views(tx)`), as `markets.list` reads them.
async fn market_views(ctx: &Ctx<'_>) -> R<Vec<Value>> {
    match super::kit_batch3::markets_list(ctx, In::new(Value::Null)).await? {
        V::A(list) => Ok(list.iter().map(as_json).collect()),
        _ => Err(back("markets list")),
    }
}

async fn market_view(ctx: &Ctx<'_>, id: Uuid) -> R<Value> {
    Ok(as_json(&super::kit_batch3::market_get(ctx, In::new(json!({ "id": id.to_string() }))).await?))
}

/// `checkDraft`: the rules the database cannot check (a market's own domain hands back).
async fn check_draft(ctx: &Ctx<'_>, d: &Draft, current: Option<&Value>) -> R<()> {
    let consts = konst!("markets_consts");
    let primary = current.and_then(|c| c.get("isPrimary")).and_then(Value::as_bool) == Some(true);
    let countries = strs(consts.get("countries"));
    if let Some(unknown) = d.countries.iter().find(|c| !countries.contains(c)) {
        return Err(invalid(&format!("{unknown} is not a country code")));
    }
    if !primary && d.countries.is_empty() {
        return Err(invalid("Add at least one country"));
    }
    if !strs(consts.get("currencies")).contains(&d.currency) {
        return Err(back("currency not in the ICU list here (TS decides)"));
    }
    if let Some(sub) = &d.subfolder {
        if primary {
            return Err(invalid("The primary market opens on your main address, not a subfolder"));
        }
        if !subfolder_ok(sub) {
            return Err(invalid("A subfolder is two letters, like ae, or two pairs, like en-us"));
        }
        if d.store_domain_id.is_some() {
            return Err(invalid("Pick one way in: a subfolder or a domain"));
        }
    }
    if primary && d.store_domain_id.is_some() {
        return Err(invalid("The primary market opens on your main domain"));
    }
    let self_id = current.and_then(|c| c.get("id")).and_then(Value::as_str).map(str::to_string);
    let others: Vec<Value> = market_views(ctx).await?.into_iter().filter(|m| m.get("id").and_then(Value::as_str).map(str::to_string) != self_id).collect();
    let was_domain = current.and_then(|c| opt_str(c, "storeDomainId"));
    if d.store_domain_id.is_some() && d.store_domain_id != was_domain {
        return Err(back("a market's own domain: checked in TS"));
    }
    for path in market_paths(primary, d.subfolder.as_deref(), &d.locale, &d.locales) {
        if let Some(m) = others.iter().find(|o| view_paths(o).contains(&path)) {
            let name = s_at(m, "name").unwrap_or_default();
            return Err(conflict(&format!("/{path} already opens the {name} market")));
        }
    }
    for other in &others {
        if let Some(shared) = strs(other.get("countries")).into_iter().find(|c| d.countries.contains(c)) {
            let country = consts.get("names").and_then(|n| n.get(&shared)).and_then(Value::as_str).map(str::to_string).unwrap_or(shared);
            return Err(conflict(&format!("{country} is already in the {} market", s_at(other, "name").unwrap_or_default())));
        }
    }
    Ok(())
}

/// `freeHandle`: `gulf`, then `gulf-2`...
async fn free_handle(ctx: &Ctx<'_>, name: &str) -> R<String> {
    let slug = slugify(name).ok_or_else(|| back("non-ASCII market name (slugify)"))?;
    let base: String = slug.chars().take(60).collect();
    let base = if base.is_empty() { "market".to_string() } else { base };
    let like = format!("{base}-%");
    let used: Vec<String> = query_c(ctx, r#"select "handle" from "market" where ("market"."handle" = $1 or "market"."handle" like $2)"#, &[&base, &like]).await?.iter().map(|r| r.get(0)).collect();
    let mut handle = base.clone();
    let mut n = 2;
    while used.contains(&handle) {
        handle = format!("{base}-{n}");
        n += 1;
    }
    Ok(handle)
}

fn domain_uuid(d: &Draft) -> R<Option<Uuid>> {
    d.store_domain_id.as_deref().map(uid).transpose()
}

/// `markets.create`.
pub async fn markets_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_markets_create"), &i)?;
    check_market_input(&input)?;
    if abroad_courier(ctx).await? {
        return Err(back("a courier ships abroad: the market's courier zone is made in TS"));
    }
    if query_opt_c(ctx, r#"select "id" from "market" where "market"."is_primary" = true limit 1"#, &[]).await?.is_none() {
        return Err(back("no primary market yet: TS creates India first"));
    }
    let d = normalise(draft_from(&input));
    check_draft(ctx, &d, None).await?;
    let handle = free_handle(ctx, &d.name).await?;
    let id: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "market" ("id", "store_id", "handle", "name", "currency", "locale", "locales", "subfolder", "store_domain_id", "price_adjustment_bp", "rounding", "manual_rate", "duties")
                    values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text::numeric, $12) returning "id""#),
        &[
            &ctx.scope.member.store_id,
            &handle,
            &d.name,
            &d.currency,
            &d.locale,
            &d.locales,
            &d.subfolder,
            &domain_uuid(&d)?,
            &(d.price_adjustment_bp as i32),
            &d.rounding,
            &d.manual_rate,
            &d.duties,
        ],
    )
    .await?
    .get(0);
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "market_region" ("id", "store_id", "market_id", "country_code") select {NEW_ID_SQL}, $1, $2, c from unnest($3::text[]) with ordinality as t(c, n) order by n"#),
        &[&ctx.scope.member.store_id, &id, &d.countries],
    )
    .await?;
    let out = V::J(market_view(ctx, id).await?);
    record_change(ctx, "markets.create", &i, &out).await;
    Ok(out)
}

/// `keepsPrimaryWhole`: the primary market only changes its name and languages.
fn keeps_primary_whole(cur: &Draft, next: &Draft) -> bool {
    let rate = |v: &Option<String>| v.as_deref().map(|s| s.parse::<f64>().unwrap_or(f64::NAN));
    let same_rate = match (rate(&next.manual_rate), rate(&cur.manual_rate)) {
        (None, None) => true,
        (Some(a), Some(b)) => a == b,
        _ => false,
    };
    next.currency == cur.currency
        && next.countries.len() == cur.countries.len()
        && next.countries.iter().all(|c| cur.countries.contains(c))
        && next.price_adjustment_bp == cur.price_adjustment_bp
        && next.rounding == cur.rounding
        && same_rate
        && next.duties == cur.duties
}

/// `markets.update`: only the fields sent change.
pub async fn markets_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_markets_update"), &i)?;
    check_market_input(&input)?;
    let id = uid_at(&input, "id")?;
    let current = market_view(ctx, id).await?;
    let mut merged = current.clone();
    if let (Some(m), Some(sent)) = (merged.as_object_mut(), input.as_object()) {
        for (k, v) in sent {
            if k != "id" {
                m.insert(k.clone(), v.clone());
            }
        }
    }
    let cur = draft_from(&current);
    let d = normalise(draft_from(&merged));
    let primary = current.get("isPrimary").and_then(Value::as_bool) == Some(true);
    if primary && !keeps_primary_whole(&cur, &d) {
        let name = s_at(&current, "name").unwrap_or_default();
        return Err(invalid(&format!("{name} is your primary market: its country, currency and prices stay as they are. Only its name and languages change.")));
    }
    check_draft(ctx, &d, Some(&current)).await?;
    if abroad_courier(ctx).await? {
        return Err(back("a courier ships abroad: the market's courier zone is synced in TS"));
    }
    let gone: Vec<String> = cur.countries.iter().filter(|c| !d.countries.contains(c)).cloned().collect();
    let added: Vec<String> = d.countries.iter().filter(|c| !cur.countries.contains(c)).cloned().collect();
    exec_c(
        ctx,
        r#"update "market" set "name" = $1, "currency" = $2, "locale" = $3, "locales" = $4, "subfolder" = $5, "store_domain_id" = $6, "price_adjustment_bp" = $7,
           "rounding" = $8, "manual_rate" = $9::text::numeric, "duties" = $10, "updated_at" = $11 where "market"."id" = $12"#,
        &[&d.name, &d.currency, &d.locale, &d.locales, &d.subfolder, &domain_uuid(&d)?, &(d.price_adjustment_bp as i32), &d.rounding, &d.manual_rate, &d.duties, &now(), &id],
    )
    .await?;
    if !gone.is_empty() {
        exec_c(ctx, r#"delete from "market_region" where ("market_region"."market_id" = $1 and "market_region"."country_code" = any($2))"#, &[&id, &gone]).await?;
    }
    if !added.is_empty() {
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "market_region" ("id", "store_id", "market_id", "country_code") select {NEW_ID_SQL}, $1, $2, c from unnest($3::text[]) with ordinality as t(c, n) order by n"#),
            &[&ctx.scope.member.store_id, &id, &added],
        )
        .await?;
    }
    let out = V::J(market_view(ctx, id).await?);
    record_change(ctx, "markets.update", &i, &out).await;
    Ok(out)
}

/// `markets.setEnabled`: the primary market is always on.
pub async fn markets_set_enabled(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_markets_set_enabled"), &i)?;
    let id = uid_at(&input, "id")?;
    let enabled = input.get("enabled").and_then(Value::as_bool) == Some(true);
    let mut current = market_view(ctx, id).await?;
    if current.get("isPrimary").and_then(Value::as_bool) == Some(true) && !enabled {
        return Err(invalid("The primary market is always on"));
    }
    if abroad_courier(ctx).await? {
        return Err(back("a courier ships abroad: the market's courier zone is synced in TS"));
    }
    exec_c(ctx, r#"update "market" set "enabled" = $1, "updated_at" = $2 where "market"."id" = $3"#, &[&enabled, &now(), &id]).await?;
    if let Some(m) = current.as_object_mut() {
        m.insert("enabled".into(), Value::Bool(enabled));
    }
    let out = V::J(current);
    record_change(ctx, "markets.setEnabled", &i, &out).await;
    Ok(out)
}

// ---- Shipping profiles ------------------------------------------------------------------------

/// `profileProductEntries`: each product with its live variants, which of them ship under
/// `profile` and where the others ship now. Title or position ties (no fixed TS order) hand back.
pub(super) async fn profile_entries(ctx: &Ctx<'_>, profile: Option<Uuid>, product_ids: &[Uuid]) -> R<Value> {
    let ids = dedup(product_ids);
    if ids.is_empty() {
        return Ok(json!([]));
    }
    let products = query_c(
        ctx,
        r#"select "product"."id", "product"."title", (select m."url" from "product_media" pm join "media" m on m."id" = pm."media_id" where pm."product_id" = "product"."id" order by pm."position" limit 1)
           from "product" where "product"."id" = any($1) order by "product"."title" asc"#,
        &[&ids],
    )
    .await?;
    let titles: Vec<String> = products.iter().map(|r| r.get(1)).collect();
    if dedup(&titles).len() != titles.len() {
        return Err(back("two products share a title (TS order is not fixed)"));
    }
    let variants = query_c(
        ctx,
        r#"select "variant"."id", "variant"."product_id", "variant"."title", "variant"."sku", "variant"."requires_shipping", "variant"."position"
           from "variant" where ("variant"."product_id" = any($1) and "variant"."archived_at" is null) order by "variant"."position" asc"#,
        &[&ids],
    )
    .await?;
    let keys: Vec<(Uuid, i32)> = variants.iter().map(|r| (r.get(1), r.get(5))).collect();
    if dedup(&keys).len() != keys.len() {
        return Err(back("two variants of a product share a position (TS order is not fixed)"));
    }
    // rust-api-ok: the store's shipping profiles (a handful)
    let profiles: Vec<(Uuid, String, bool)> = query_c(ctx, r#"select "id", "name", "is_default" from "shipping_profile""#, &[]).await?.iter().map(|r| (r.get(0), r.get(1), r.get(2))).collect();
    let (general_id, general_name) = profiles.iter().find(|p| p.2).map(|p| (Some(p.0), p.1.clone())).unwrap_or((None, "General".to_string()));
    let by_product: Vec<(Uuid, Uuid)> =
        query_c(ctx, r#"select "product_id", "profile_id" from "shipping_profile_product" where "shipping_profile_product"."product_id" = any($1)"#, &[&ids]).await?.iter().map(|r| (r.get(0), r.get(1))).collect();
    let vids: Vec<Uuid> = variants.iter().map(|r| r.get(0)).collect();
    let by_variant: Vec<(Uuid, Uuid)> = if vids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "variant_id", "profile_id" from "shipping_profile_variant" where "shipping_profile_variant"."variant_id" = any($1)"#, &[&vids]).await?.iter().map(|r| (r.get(0), r.get(1))).collect()
    };
    let find = |list: &[(Uuid, Uuid)], k: Uuid| list.iter().find(|x| x.0 == k).map(|x| x.1);
    // The engine's id for General when no row exists is '' (it always exists here: made first).
    let id_s = |u: Option<Uuid>| u.map(|x| x.to_string()).unwrap_or_default();
    let name_of = |at: Option<Uuid>| profiles.iter().find(|p| Some(p.0) == at).map(|p| p.1.clone()).unwrap_or_else(|| general_name.clone());
    let mut out = Vec::new();
    for p in &products {
        let pid: Uuid = p.get(0);
        let mut vs = Vec::new();
        for v in variants.iter().filter(|v| v.get::<_, Uuid>(1) == pid) {
            let vid: Uuid = v.get(0);
            let at = find(&by_variant, vid).or_else(|| find(&by_product, pid)).or(general_id);
            let own = find(&by_variant, vid);
            let here = profile.is_some() && at == profile;
            vs.push(json!({
                "id": vid.to_string(),
                "title": v.get::<_, String>(2),
                "sku": v.get::<_, Option<String>>(3),
                "inProfile": here,
                "shipsUnder": if at == profile { Value::Null } else { json!({ "id": id_s(at), "name": name_of(at) }) },
                "placedElsewhere": own.is_some() && own != profile,
                "requiresShipping": v.get::<_, bool>(4),
            }));
        }
        out.push(json!({
            "productId": pid.to_string(),
            "title": p.get::<_, String>(1),
            "imageUrl": p.get::<_, Option<String>>(2),
            "whole": profile.is_some() && find(&by_product, pid) == profile,
            "variants": vs,
        }));
    }
    Ok(Value::Array(out))
}

/// `getShippingProfile` for one that exists (General has no products of its own).
async fn profile_detail(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let V::A(list) = super::kit_batch7::shipping_profiles_list(ctx, In::new(Value::Null)).await? else {
        return Err(back("profiles list"));
    };
    let want = id.to_string();
    // The list item keeps its V form so its Date fields stay dates in the answer's meta.
    let Some(item) = list.into_iter().find(|p| s_at(&as_json(p), "id") == Some(want.as_str())) else {
        return Ok(V::Null);
    };
    if as_json(&item).get("isDefault").and_then(Value::as_bool) == Some(true) {
        return Ok(with_keys(item, vec![("productIds", json!([])), ("variantIds", json!([])), ("entries", json!([]))]));
    }
    let products: Vec<Uuid> =
        query_c(ctx, r#"select "product_id" from "shipping_profile_product" where "shipping_profile_product"."profile_id" = $1"#, &[&id]).await?.iter().map(|r| r.get(0)).collect();
    let variants: Vec<(Uuid, Uuid)> = query_c(
        ctx,
        r#"select "shipping_profile_variant"."variant_id", "variant"."product_id" from "shipping_profile_variant" inner join "variant" on "variant"."id" = "shipping_profile_variant"."variant_id" where "shipping_profile_variant"."profile_id" = $1"#,
        &[&id],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect();
    let mut owners = products.clone();
    owners.extend(variants.iter().map(|v| v.1));
    let entries = profile_entries(ctx, Some(id), &owners).await?;
    Ok(with_keys(
        item,
        vec![
            ("productIds", json!(products.iter().map(Uuid::to_string).collect::<Vec<_>>())),
            ("variantIds", json!(variants.iter().map(|v| v.0.to_string()).collect::<Vec<_>>())),
            ("entries", entries),
        ],
    ))
}

/// `{ ...item, k: v }`: replaced in place when present, else added at the end.
fn with_keys(item: V, extra: Vec<(&str, Value)>) -> V {
    let mut fields = match item {
        V::O(f) => f,
        other => match as_json(&other) {
            Value::Object(m) => m.into_iter().map(|(k, v)| (k, V::J(v))).collect(),
            _ => Vec::new(),
        },
    };
    for (k, v) in extra {
        match fields.iter_mut().find(|(n, _)| n == k) {
            Some(slot) => slot.1 = V::J(v),
            None => fields.push((k.to_string(), V::J(v))),
        }
    }
    V::O(fields)
}

/// `syncProducts` / `syncVariants`: exactly these in the profile; ones elsewhere move here.
async fn sync_placements(ctx: &Ctx<'_>, profile: Uuid, wanted: &[Uuid], variants: bool) -> R<()> {
    let wanted = dedup(wanted);
    let (table, col, source) = if variants { ("shipping_profile_variant", "variant_id", "variant") } else { ("shipping_profile_product", "product_id", "product") };
    if wanted.is_empty() {
        // rust-api-ok: fixed table names from the two branches above
        exec_c(ctx, &format!(r#"delete from "{table}" where "{table}"."profile_id" = $1"#), &[&profile]).await?;
        return Ok(());
    }
    // rust-api-ok: fixed table names from the two branches above
    exec_c(ctx, &format!(r#"delete from "{table}" where ("{table}"."profile_id" = $1 and not ("{table}"."{col}" = any($2)))"#), &[&profile, &wanted]).await?;
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: fixed table names from the two branches above; NEW_ID_SQL a fixed fragment
            r#"insert into "{table}" ("id", "store_id", "profile_id", "{col}") select {NEW_ID_SQL}, $1, $2, k."id" from (select "id" from "{source}" where "{source}"."id" = any($3)) k
               on conflict ("store_id", "{col}") do update set "profile_id" = excluded."profile_id""#
        ),
        &[&ctx.scope.member.store_id, &profile, &wanted],
    )
    .await?;
    Ok(())
}

async fn sync_profile(ctx: &Ctx<'_>, id: Uuid, data: &Value) -> R<()> {
    sync_placements(ctx, id, &uuids(data.get("productIds"))?, false).await?;
    if data.get("variantIds").is_some_and(|v| !v.is_null()) {
        sync_placements(ctx, id, &uuids(data.get("variantIds"))?, true).await?;
    }
    Ok(())
}

/// `shipping.profiles.create`.
pub async fn profiles_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_profiles_create"), &i)?;
    general_profile(ctx).await?;
    let id: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "shipping_profile" ("id", "store_id", "name", "position") values ({NEW_ID_SQL}, $1, $2, coalesce((select max("position") from "shipping_profile"), 0) + 1) returning "id""#),
        &[&ctx.scope.member.store_id, &s_at(&input, "name").unwrap_or_default()],
    )
    .await?
    .get(0);
    sync_profile(ctx, id, &input).await?;
    let out = profile_detail(ctx, id).await?;
    record_change(ctx, "shipping.profiles.create", &i, &out).await;
    Ok(out)
}

/// `shipping.profiles.update`: the name; a custom profile's products and variants too.
pub async fn profiles_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_profiles_update"), &i)?;
    let id = uid_at(&input, "id")?;
    let data = input.get("data").cloned().unwrap_or(json!({}));
    let Some(row) = query_opt_c(ctx, r#"update "shipping_profile" set "name" = $1 where "shipping_profile"."id" = $2 returning "is_default""#, &[&s_at(&data, "name").unwrap_or_default(), &id]).await? else {
        return Err(not_found(&format!("Shipping profile {id} not found")));
    };
    if !row.get::<_, bool>(0) {
        sync_profile(ctx, id, &data).await?;
    }
    let out = profile_detail(ctx, id).await?;
    record_change(ctx, "shipping.profiles.update", &i, &out).await;
    Ok(out)
}

/// `shipping.profiles.moveToGeneral`: the products and their variants leave custom profiles.
pub async fn profiles_move_general(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_profiles_move_general"), &i)?;
    let ids = dedup(&uuids(input.get("productIds"))?);
    let mut moved: Vec<Uuid> = query_c(ctx, r#"delete from "shipping_profile_product" where "shipping_profile_product"."product_id" = any($1) returning "product_id""#, &[&ids]).await?.iter().map(|r| r.get(0)).collect();
    let owners: Vec<Uuid> = query_c(
        ctx,
        r#"with gone as (delete from "shipping_profile_variant" where "shipping_profile_variant"."variant_id" in (select "id" from "variant" where "variant"."product_id" = any($1)) returning "variant_id")
           select "variant"."product_id" from "variant" where "variant"."id" in (select "variant_id" from gone)"#,
        &[&ids],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    moved.extend(owners);
    let out = V::obj().set("moved", dedup(&moved).len() as i64).build();
    record_change(ctx, "shipping.profiles.moveToGeneral", &i, &out).await;
    Ok(out)
}

// ---- Loyalty earn rules and campaigns ---------------------------------------------------------

fn loyalty_error(reason: &str, msg: &str) -> Out {
    let (name, status) = if reason == "not_found" { ("NOT_FOUND", 404) } else { ("BAD_REQUEST", 400) };
    Out::Err(RpcError::new(name, status, msg).with_data(json!({ "reason": reason })))
}

const SOCIAL_KINDS: [&str; 11] = ["instagram", "youtube", "x", "facebook", "tiktok", "pinterest", "discord", "reddit", "telegram", "whatsapp", "link"];

/// `RULE_SETTINGS[type]`: the parsed settings, or a refusal (Zod's: TS answers).
fn rule_settings(kind: &str, raw: &Value) -> R<Value> {
    let prog = match kind {
        "order_spend" => zprog!("loyalty_rs_order_spend"),
        "visit_streak" => zprog!("loyalty_rs_visit_streak"),
        "google_review" => zprog!("loyalty_rs_google_review"),
        "social" => zprog!("loyalty_rs_social"),
        _ => return Ok(json!({})),
    };
    safe_parse(prog, raw).map_err(back)?.ok_or_else(|| back("rule settings refused (Zod: TS answers)"))
}

/// `loyalty.rules.save`: add (no id) or change an earning rule.
pub async fn loyalty_rule_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_rule_save"), &i)?;
    super::kit_batch3::loyalty_installed(ctx).await?;
    let r = input.get("rule").cloned().unwrap_or(json!({}));
    let kind = s_at(&r, "type").unwrap_or_default().to_string();
    let key = s_at(&r, "key").unwrap_or_default().to_string();
    let points = r.get("points").and_then(Value::as_i64).unwrap_or(0);
    if (kind == "social" && !SOCIAL_KINDS.contains(&key.as_str())) || (kind != "social" && !key.is_empty()) || (kind == "order_spend" && points > 100) {
        return Err(back("rule refused by its checks (Zod: TS answers)"));
    }
    let settings = rule_settings(&kind, r.get("settings").unwrap_or(&json!({})))?;
    let title = r.get("title").and_then(Value::as_str).map(str::to_string);
    let enabled = r.get("enabled").and_then(Value::as_bool) != Some(false);
    let position = r.get("position").and_then(Value::as_i64).unwrap_or(0) as i32;
    let points = points as i32;
    let at = now();
    let id = match input.get("id").and_then(Value::as_str) {
        Some(_) => {
            let id = uid_at(&input, "id")?;
            let clash = query_opt_c(ctx, r#"select 1 from "loyalty_earn_rule" where ("type" = $1 and "key" = $2 and "id" <> $3) limit 1"#, &[&kind, &key, &id]).await?;
            if clash.is_some() {
                return Err(back("another rule has this type and key (TS: unique violation, 500)"));
            }
            let n = exec_c(
                ctx,
                r#"update "loyalty_earn_rule" set "type" = $1, "key" = $2, "title" = $3, "points" = $4, "settings" = $5, "enabled" = $6, "position" = $7, "updated_at" = $8 where "loyalty_earn_rule"."id" = $9"#,
                &[&kind, &key, &title, &points, &settings, &enabled, &position, &at, &id],
            )
            .await?;
            if n == 0 {
                return Err(loyalty_error("not_found", "Rule not found"));
            }
            id
        }
        None => {
            let row = query_opt_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "loyalty_earn_rule" ("id", "store_id", "type", "key", "title", "points", "settings", "enabled", "position", "created_at", "updated_at")
                            values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $9) on conflict do nothing returning "id""#),
                &[&ctx.scope.member.store_id, &kind, &key, &title, &points, &settings, &enabled, &position, &at],
            )
            .await?;
            let Some(row) = row else {
                return Err(loyalty_error("invalid", "That way to earn is already set up"));
            };
            row.get(0)
        }
    };
    let out = kit::table_one(ctx, &super::tables::LOYALTY_EARN_RULE, r#"where "loyalty_earn_rule"."id" = $1"#, &[&id]).await?;
    record_change(ctx, "loyalty.rules.save", &i, &out).await;
    Ok(out)
}

/// `z.coerce.date()` for the ISO text the admin sends (with seconds and a zone); anything else
/// (numbers, local times, other formats JS Date reads its own way) hands back.
fn iso_date(v: Option<&Value>) -> R<chrono::DateTime<chrono::Utc>> {
    static ISO: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = ISO.get_or_init(|| regex::Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,3})?(Z|[+-][0-9]{2}:[0-9]{2})$").expect("iso regex"));
    let s = v.and_then(Value::as_str).filter(|s| re.is_match(s)).ok_or_else(|| back("campaign date: not ISO text with a zone (JS Date: TS decides)"))?;
    chrono::DateTime::parse_from_rfc3339(s).map(|d| d.with_timezone(&chrono::Utc)).map_err(|_| back("campaign date: not a real date (TS decides)"))
}

/// `loyalty.campaigns.save`: add (no id) or change a bonus campaign.
pub async fn loyalty_campaign_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_loyalty_campaign_save"), &i)?;
    super::kit_batch3::loyalty_installed(ctx).await?;
    let c = input.get("campaign").cloned().unwrap_or(json!({}));
    let starts = iso_date(c.get("startsAt"))?;
    let ends = iso_date(c.get("endsAt"))?;
    if ends <= starts {
        return Err(back("campaign ends before it starts (Zod: TS answers)"));
    }
    let name = s_at(&c, "name").unwrap_or_default().to_string();
    let tiers = c.get("tierIds").cloned().unwrap_or(json!([]));
    let bonus_type = s_at(&c, "bonusType").unwrap_or_default().to_string();
    let multiplier = c.get("multiplierBp").and_then(Value::as_i64).unwrap_or(10_000) as i32;
    let bonus = c.get("bonusPoints").and_then(Value::as_i64).unwrap_or(0) as i32;
    let active = c.get("active").and_then(Value::as_bool) != Some(false);
    let at = now();
    let id = match input.get("id").and_then(Value::as_str) {
        Some(_) => {
            let id = uid_at(&input, "id")?;
            let n = exec_c(
                ctx,
                r#"update "loyalty_campaign" set "name" = $1, "starts_at" = $2, "ends_at" = $3, "tier_ids" = $4, "bonus_type" = $5, "multiplier_bp" = $6, "bonus_points" = $7, "active" = $8, "updated_at" = $9 where "loyalty_campaign"."id" = $10"#,
                &[&name, &starts, &ends, &tiers, &bonus_type, &multiplier, &bonus, &active, &at, &id],
            )
            .await?;
            if n == 0 {
                return Err(loyalty_error("not_found", "Campaign not found"));
            }
            id
        }
        None => query_one_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "loyalty_campaign" ("id", "store_id", "name", "starts_at", "ends_at", "tier_ids", "bonus_type", "multiplier_bp", "bonus_points", "active", "created_at", "updated_at")
                        values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) returning "id""#),
            &[&ctx.scope.member.store_id, &name, &starts, &ends, &tiers, &bonus_type, &multiplier, &bonus, &active, &at],
        )
        .await?
        .get(0),
    };
    let out = kit::table_one(ctx, &super::tables::LOYALTY_CAMPAIGN, r#"where "loyalty_campaign"."id" = $1"#, &[&id]).await?;
    record_change(ctx, "loyalty.campaigns.save", &i, &out).await;
    Ok(out)
}

// ---- Delivery options -------------------------------------------------------------------------

const DELIVERY_APP: &str = "delivery-options";

pub(super) async fn delivery_installed(ctx: &Ctx<'_>) -> R<()> {
    kit::require_app(ctx, DELIVERY_APP, "Install the Delivery options app first").await
}

/// `toOption` / `toRule`: the saved config with its name, parsed again, plus id and position;
/// null when it no longer parses.
pub(super) fn to_entry(prog: &Value, name: &str, config: &Value, id: Uuid, position: i32) -> R<Value> {
    let mut raw = config.as_object().cloned().unwrap_or_default();
    raw.insert("name".into(), Value::String(name.to_string()));
    Ok(match safe_parse(prog, &Value::Object(raw)).map_err(back)? {
        Some(Value::Object(mut o)) => {
            o.insert("id".into(), Value::String(id.to_string()));
            o.insert("position".into(), json!(position));
            Value::Object(o)
        }
        _ => Value::Null,
    })
}

/// `saveDeliveryOption` / `saveRouteRule`: update by id (gone: TS's Error, a 400) or add last.
pub(super) async fn save_entry(ctx: &Ctx<'_>, table: &str, prog: &Value, id: Option<Uuid>, input: &Value, gone: &str) -> R<(Uuid, Value)> {
    let mut config = input.as_object().cloned().unwrap_or_default();
    let name = match config.shift_remove("name") {
        Some(Value::String(s)) => s,
        _ => return Err(back("entry without a name")),
    };
    let config = Value::Object(config);
    let row = match id {
        Some(id) => query_opt_c(
            ctx,
            // rust-api-ok: a fixed table name from the two callers
            &format!(r#"update "{table}" set "name" = $1, "config" = $2, "updated_at" = $3 where "{table}"."id" = $4 returning "id", "name", "config", "position""#),
            &[&name, &config, &now(), &id],
        )
        .await?
        .ok_or_else(|| bad(gone))?,
        None => query_one_c(
            ctx,
            // rust-api-ok: a fixed table name from the two callers; NEW_ID_SQL a fixed fragment
            &format!(r#"insert into "{table}" ("id", "store_id", "name", "config", "position") values ({NEW_ID_SQL}, $1, $2, $3, coalesce((select max("position") + 1 from "{table}"), 0)) returning "id", "name", "config", "position""#),
            &[&ctx.scope.member.store_id, &name, &config],
        )
        .await?,
    };
    let id: Uuid = row.get(0);
    Ok((id, to_entry(prog, &row.get::<_, String>(1), &row.get::<_, Value>(2), id, row.get(3))?))
}

fn opt_uuid(v: &Value, k: &str) -> R<Option<Uuid>> {
    match v.get(k).and_then(Value::as_str) {
        None => Ok(None),
        Some(_) => Ok(Some(uid_at(v, k)?)),
    }
}

/// `deliveryOptions.saveOption`.
pub async fn dopt_save_option(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_dopt_save_option"), &i)?;
    delivery_installed(ctx).await?;
    let option = input.get("option").cloned().unwrap_or(json!({}));
    let (_, saved) = save_entry(ctx, "delivery_option", zprog!("dopt_option"), opt_uuid(&input, "id")?, &option, "This delivery option no longer exists.").await?;
    let out = V::J(saved);
    record_change(ctx, "deliveryOptions.saveOption", &i, &out).await;
    Ok(out)
}

/// `deliveryOptions.saveRule`, with RouteRuleInputSchema's two refines (stripped from the program).
pub async fn dopt_save_rule(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_dopt_save_rule"), &i)?;
    delivery_installed(ctx).await?;
    let rule = input.get("rule").cloned().unwrap_or(json!({}));
    let target = rule.get("target").cloned().unwrap_or(json!({}));
    let picks = target.get("values").and_then(Value::as_array).is_some_and(|v| !v.is_empty());
    let fixed_ok = rule.get("price").is_none_or(|p| p.get("mode").and_then(Value::as_str) != Some("fixed") || p.get("fixedPaise").is_some_and(|x| !x.is_null()));
    if !(s_at(&target, "kind") == Some("all") || picks) || !fixed_ok {
        return Err(back("rule refused by its refines (Zod: TS answers)"));
    }
    let (_, saved) = save_entry(ctx, "delivery_route_rule", zprog!("dopt_route_rule"), opt_uuid(&input, "id")?, &rule, "This route rule no longer exists.").await?;
    let out = V::J(saved);
    record_change(ctx, "deliveryOptions.saveRule", &i, &out).await;
    Ok(out)
}

/// `reorder`: position = index; a repeated id keeps its last place; unknown ids change nothing.
async fn reorder(ctx: &Ctx<'_>, table: &str, ids: &[Uuid]) -> R<()> {
    let mut last: Vec<(Uuid, i32)> = Vec::new();
    for (n, id) in ids.iter().enumerate() {
        last.retain(|x| x.0 != *id);
        last.push((*id, n as i32));
    }
    let (keys, places): (Vec<Uuid>, Vec<i32>) = last.into_iter().unzip();
    exec_c(
        ctx,
        // rust-api-ok: a fixed table name from the callers
        &format!(r#"update "{table}" set "position" = v."pos" from unnest($1::uuid[], $2::int4[]) as v("id", "pos") where "{table}"."id" = v."id""#),
        &[&keys, &places],
    )
    .await?;
    Ok(())
}

fn ok_true() -> V {
    V::obj().set("ok", true).build()
}

/// `deliveryOptions.reorderOptions`.
pub async fn dopt_reorder(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_dopt_reorder"), &i)?;
    delivery_installed(ctx).await?;
    reorder(ctx, "delivery_option", &uuids(input.get("ids"))?).await?;
    let out = ok_true();
    record_change(ctx, "deliveryOptions.reorderOptions", &i, &out).await;
    Ok(out)
}

/// `deliveryOptions.reorderRules`.
pub async fn dopt_reorder_rules(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_dopt_reorder_rules"), &i)?;
    delivery_installed(ctx).await?;
    reorder(ctx, "delivery_route_rule", &uuids(input.get("ids"))?).await?;
    let out = ok_true();
    record_change(ctx, "deliveryOptions.reorderRules", &i, &out).await;
    Ok(out)
}

/// `deliveryOptions.saveRouteSetting`: one route's settings, replacing what was saved.
pub async fn dopt_route_setting(ctx: &Ctx<'_>, i: In) -> R<V> {
    let s = parse_in(zprog!("in_dopt_route_setting"), &i)?;
    delivery_installed(ctx).await?;
    let key = s_at(&s, "key").unwrap_or_default().to_string();
    let insures = s.get("insures").and_then(Value::as_bool);
    let bps: Option<i32> = s.get("insurancePercent").and_then(Value::as_f64).map(|p| (p * 100.0 + 0.5).floor() as i32);
    let min: Option<i32> = s.get("insuranceMinPaise").and_then(Value::as_i64).map(|x| x as i32);
    let card: Option<Value> = s.get("costCard").cloned().filter(|v| !v.is_null());
    let enabled = s.get("enabled").and_then(Value::as_bool) != Some(false);
    let show: Option<bool> = s.get("showName").and_then(Value::as_bool);
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "delivery_route_setting" ("id", "store_id", "key", "insures", "insurance_bps", "insurance_min_paise", "cost_card", "enabled", "show_name", "updated_at")
                    values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9)
                    on conflict ("store_id", "key") do update set "insures" = $3, "insurance_bps" = $4, "insurance_min_paise" = $5, "cost_card" = $6, "enabled" = $7, "show_name" = $8, "updated_at" = $9
                    returning "key", "insures", "insurance_bps", "insurance_min_paise", "cost_card", "enabled", "show_name""#),
        &[&ctx.scope.member.store_id, &key, &insures, &bps, &min, &card, &enabled, &show, &now()],
    )
    .await?;
    let saved_card: Option<Value> = row.get(4);
    let card_out = match saved_card {
        Some(c) => safe_parse(zprog!("dopt_cost_card"), &c).map_err(back)?.unwrap_or(Value::Null),
        None => Value::Null,
    };
    let out = V::J(json!({
        "key": row.get::<_, String>(0),
        "insures": row.get::<_, Option<bool>>(1),
        "insurancePercent": row.get::<_, Option<i32>>(2).map(|b| jnum(f64::from(b) / 100.0)),
        "insuranceMinPaise": row.get::<_, Option<i32>>(3),
        "costCard": card_out,
        "enabled": row.get::<_, bool>(5),
        "showName": row.get::<_, Option<bool>>(6),
    }));
    record_change(ctx, "deliveryOptions.saveRouteSetting", &i, &out).await;
    Ok(out)
}

/// `deliveryOptions.saveProtect`: the Delhivery Protect card in the app's own settings.
pub async fn dopt_protect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let card = parse_in(zprog!("in_dopt_protect"), &i)?;
    delivery_installed(ctx).await?;
    save_app_entry(ctx, DELIVERY_APP, "protect", card.clone()).await?;
    let out = V::J(card);
    record_change(ctx, "deliveryOptions.saveProtect", &i, &out).await;
    Ok(out)
}

/// `deliveryOptions.saveOptions`: the Options page's edits in one go, then its order (any
/// option it did not send after them), then the layout.
pub async fn dopt_save_options(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_dopt_save_options"), &i)?;
    delivery_installed(ctx).await?;
    let mut saved: Vec<Uuid> = Vec::new();
    for edit in input.get("options").and_then(Value::as_array).cloned().unwrap_or_default() {
        let option = edit.get("option").cloned().unwrap_or(json!({}));
        let (id, _) = save_entry(ctx, "delivery_option", zprog!("dopt_option"), opt_uuid(&edit, "id")?, &option, "This delivery option no longer exists.").await?;
        saved.push(id);
    }
    // loadDeliveryConfig's options: the rows that still parse, in order.
    // rust-api-ok: the store's delivery options (at most a few dozen), as loadDeliveryConfig reads them
    let known = query_c(ctx, r#"select "id", "name", "config", "position" from "delivery_option" order by "delivery_option"."position" asc, "delivery_option"."id" asc"#, &[]).await?;
    let mut ids = saved.clone();
    for r in &known {
        let id: Uuid = r.get(0);
        if saved.contains(&id) {
            continue;
        }
        if !to_entry(zprog!("dopt_option"), &r.get::<_, String>(1), &r.get::<_, Value>(2), id, r.get(3))?.is_null() {
            ids.push(id);
        }
    }
    reorder(ctx, "delivery_option", &ids).await?;
    if let Some(layout) = input.get("layout").and_then(Value::as_str) {
        save_app_entry(ctx, DELIVERY_APP, "layout", Value::String(layout.to_string())).await?;
    }
    let out = V::obj().set("ok", true).set("ids", V::A(saved.iter().map(|u| V::S(u.to_string())).collect())).build();
    record_change(ctx, "deliveryOptions.saveOptions", &i, &out).await;
    Ok(out)
}

// ---- Taxes & GST ------------------------------------------------------------------------------

/// `financialYear(now)`: start year and the "25-26" label (India: April to March, IST).
fn financial_year() -> (i32, String) {
    use chrono::Datelike;
    let ist = chrono::Utc::now() + chrono::Duration::minutes(330);
    let start = if ist.month() >= 4 { ist.year() } else { ist.year() - 1 };
    (start, format!("{:02}-{:02}", start % 100, (start + 1) % 100))
}

/// `formatSeriesNumber`: `{FY}` → the year label; `{GST}` → `gst`, or, blank, gone with one
/// neighbouring separator (`/\{GST\}[/-]?|[/-]\{GST\}$/`, first match).
fn format_series_number(pattern: &str, pad: usize, fy_label: &str, seq: i64, gst: &str) -> String {
    let with_year = pattern.replacen("{FY}", fy_label, 1);
    let prefix = if !gst.is_empty() {
        with_year.replacen("{GST}", gst, 1)
    } else if let Some(p) = with_year.find("{GST}") {
        let b = with_year.as_bytes();
        if p > 0 && matches!(b[p - 1], b'/' | b'-') && p + 5 == with_year.len() {
            with_year[..p - 1].to_string()
        } else {
            let end = if matches!(b.get(p + 5), Some(b'/' | b'-')) { p + 6 } else { p + 5 };
            format!("{}{}", &with_year[..p], &with_year[end..])
        }
    } else {
        with_year
    };
    format!("{prefix}{seq:0pad$}")
}

/// `checkDocumentNumber(..).ok`: letters, digits, `/` and `-`, at most 16 characters.
fn document_number_ok(v: &str) -> bool {
    !v.is_empty() && v.len() <= 16 && v.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'/' || c == b'-')
}

/// `gstinStateOf(gstin)?.code`: the state letters of a GSTIN's first two digits, when known.
fn gstin_state_of(gstin: &str) -> Option<String> {
    let v = gstin.trim().to_uppercase();
    let two = v.get(..2).filter(|t| t.bytes().all(|c| c.is_ascii_digit()))?;
    let code = konst!("gst_state_by_code").get(two).and_then(Value::as_str)?;
    konst!("indian_state_names").get(code).map(|_| code.to_string())
}

/// `placeOf(state)?.code` (`gstState`): a known state's letters, trimmed and upper-cased.
fn place_code(state: &str) -> Option<String> {
    let code = state.trim().to_uppercase();
    let by = konst!("gst_state_by_code");
    let known = !code.is_empty() && by.as_object().is_some_and(|o| o.values().any(|v| v.as_str() == Some(code.as_str()))) && konst!("indian_state_names").get(&code).is_some();
    known.then_some(code)
}

/// `loadSettings` with a saved row (`parseInvoiceSettings`: the defaults when it fails).
/// Without a row TS builds the defaults from the store row; that path hands back.
async fn load_invoice_settings(ctx: &Ctx<'_>) -> R<Value> {
    let Some(row) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "invoice_settings"."store_id" = $1"#, &[&ctx.scope.member.store_id]).await? else {
        return Err(back("no saved invoice settings: defaults come from the store row"));
    };
    let raw: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let raw = if raw.is_null() { json!({}) } else { raw };
    let prog = zprog!("invoice_settings");
    match safe_parse(prog, &raw).map_err(back)? {
        Some(v) => Ok(v),
        None => safe_parse(prog, &json!({})).map_err(back)?.ok_or_else(|| back("default invoice settings")),
    }
}

/// `pickSeries(series, 'tax_invoice', { export: false, b2b: false })`.
fn domestic_series(settings: &Value) -> Option<Value> {
    settings["series"].as_array()?.iter().find(|x| x["kind"] == "tax_invoice" && x["rule"] != "export" && x["rule"] != "b2b").cloned()
}

/// `taxes.save` (`saveTaxes`): GSTIN adoption, store columns, the core tax switches, the GST
/// invoices app's seller block and domestic series, then the series' next number.
pub async fn taxes_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    // z.coerce.number() is not in the program: anything but a JSON number hands back.
    let raw = i.raw();
    let coerced = [raw.get("gstRatePercent"), raw.get("numbering").and_then(|n| n.get("nextNumber"))];
    if coerced.iter().any(|v| matches!(v, Some(x) if !x.is_number())) {
        return Err(back("taxes.save: a number sent as another type (z.coerce, TS answers)"));
    }
    let input = parse_in(zprog!("in_taxes_save"), &i)?;
    let sid = ctx.scope.member.store_id;
    // GstinSchema (stripped from the program): blank, or a valid GSTIN.
    let gstin = s_at(&input, "gstin").unwrap_or_default().to_string();
    if !gstin.is_ascii() || (!gstin.is_empty() && super::edits::validate_gstin(&gstin).is_err()) {
        return Err(back("taxes.save: GSTIN refused by GstinSchema (TS answers)"));
    }
    if query_opt_c(ctx, r#"select "id" from "store" where "store"."id" = $1"#, &[&sid]).await?.is_none() {
        return Ok(V::Null);
    }
    let legal = s_at(&input, "legalName").unwrap_or_default().to_string();
    super::kit_writes_h::adopt_store_gstin(ctx, &gstin, &legal).await?;

    // withStoreTax over the locked store.apps.
    let mut apps = lock_apps(ctx).await?;
    let Some(o) = apps.as_object_mut() else { return Err(back("store.apps")) };
    let mut settings = o.get("settings").and_then(Value::as_object).cloned().unwrap_or_default();
    let mut core = settings.get("core").and_then(Value::as_object).cloned().unwrap_or_default();
    core.insert("tax".into(), json!({ "pricesIncludeGst": input["pricesIncludeGst"].clone(), "composition": input["composition"].clone() }));
    settings.insert("core".into(), Value::Object(core));
    o.insert("settings".into(), Value::Object(settings));
    let store_gstin: Option<&str> = if gstin.is_empty() { None } else { Some(gstin.as_str()) };
    let rate = input["gstRatePercent"].as_f64().unwrap_or(18.0) as i32;
    exec_c(ctx, r#"update "store" set "gstin" = $1, "gst_rate_percent" = $2, "apps" = $3 where "store"."id" = $4"#, &[&store_gstin, &rate, &apps, &sid]).await?;

    // withTaxesInput, then saveSettings (InvoiceSettingsSchema.parse).
    let mut inv = load_invoice_settings(ctx).await?;
    let domestic_id = domestic_series(&inv).and_then(|s| s["id"].as_str().map(str::to_string));
    let addr = &input["address"];
    let numbering = &input["numbering"];
    if let Some(seller) = inv.get_mut("seller").and_then(Value::as_object_mut) {
        let old_state = seller.get("stateCode").cloned().unwrap_or(json!(""));
        seller.insert("legalName".into(), json!(legal));
        seller.insert("gstin".into(), json!(gstin));
        seller.insert("stateCode".into(), gstin_state_of(&gstin).map(Value::String).unwrap_or(old_state));
        for k in ["line1", "line2", "city", "pincode"] {
            seller.insert(k.into(), addr[k].clone());
        }
    } else {
        return Err(back("invoice settings without a seller block"));
    }
    inv["defaultHsn"] = input["defaultHsn"].clone();
    if let (Some(id), Some(series)) = (&domestic_id, inv.get_mut("series").and_then(Value::as_array_mut)) {
        for s in series.iter_mut().filter(|s| s["id"].as_str() == Some(id.as_str())) {
            s["pattern"] = numbering["prefix"].clone();
            s["resetEachYear"] = numbering["resetEachYear"].clone();
        }
    }
    let Some(saved) = safe_parse(zprog!("invoice_settings"), &inv).map_err(back)? else {
        return Err(back("InvoiceSettingsSchema.parse refused (ZodError message, TS answers)"));
    };
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "invoice_settings" ("id", "store_id", "settings") values ({NEW_ID_SQL}, $1, $2) on conflict ("store_id") do update set "settings" = $2, "updated_at" = $3"#),
        &[&sid, &saved, &now()],
    )
    .await?;

    if let Some(series) = domestic_series(&saved) {
        let wanted = numbering["nextNumber"].as_f64().unwrap_or(1.0);
        // documentRegistration(null): the default registration (with its business).
        let reg = query_opt_c(
            ctx,
            r#"select gr."id", gr."gstin", gr."invoice_prefix" from "gst_registration" gr inner join "business" b on b."id" = gr."business_id" where gr."is_default" = true limit 1"#,
            &[],
        )
        .await?;
        let reg_id: Option<Uuid> = reg.as_ref().map(|r| r.get(0));
        let token = {
            let prefix = reg.as_ref().and_then(|r| r.get::<_, Option<String>>(2)).filter(|p| !p.is_empty());
            let state = reg.as_ref().and_then(|r| gstin_state_of_raw(&r.get::<_, String>(1)));
            let seller_state = saved["seller"]["stateCode"].as_str().and_then(place_code);
            prefix.or(state).or(seller_state).unwrap_or_default().to_uppercase()
        };
        let (fy_start, fy_label) = financial_year();
        let pattern = series["pattern"].as_str().unwrap_or("");
        let pad = series["pad"].as_u64().unwrap_or(4) as usize;
        let sample = format_series_number(pattern, pad, &fy_label, wanted as i64, &token);
        if !document_number_ok(&sample) {
            return Err(bad(&format!("Invoice numbers can be at most 16 characters; {sample} is too long")));
        }
        // setNextNumber: never below the floor (yearly and never-resetting counters).
        let sid_series = series["id"].as_str().unwrap_or("").to_string();
        let mut floor = 1i64;
        for fy in [fy_start, 0] {
            let row = query_opt_c(
                ctx,
                r#"select "next"::int8 from "invoice_sequence" where "gst_registration_id" is not distinct from $1 and "series_id" = $2 and "fy_start_year" = $3"#,
                &[&reg_id, &sid_series, &fy],
            )
            .await?;
            floor = floor.max(row.map(|r| r.get::<_, i64>(0)).unwrap_or(1));
        }
        if wanted > 99_999_999.0 {
            return Err(bad("That number is too big"));
        }
        let wanted = wanted as i64;
        if wanted < floor {
            return Err(bad(&format!("Numbers up to {} are already used; pick {} or more", floor - 1, floor)));
        }
        let counter_year = if series.get("resetEachYear") == Some(&Value::Bool(false)) { 0 } else { fy_start };
        let kind = series["kind"].as_str().unwrap_or("tax_invoice").to_string();
        let next = wanted as i32;
        exec_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "invoice_sequence" ("id", "store_id", "gst_registration_id", "kind", "series_id", "fy_start_year", "next") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6)
                   on conflict ("store_id", "gst_registration_id", "series_id", "fy_start_year") do update set "next" = greatest("invoice_sequence"."next", $6)"#
            ),
            &[&sid, &reg_id, &kind, &sid_series, &counter_year, &next],
        )
        .await?;
    }
    let out = super::kit_batch7::taxes_get(ctx, In::new(Value::Null)).await?;
    record_change(ctx, "taxes.save", &i, &out).await;
    Ok(out)
}

/// `gstinState(gstin)`: the state letters of the first two characters, no digit test.
fn gstin_state_of_raw(gstin: &str) -> Option<String> {
    konst!("gst_state_by_code").get(gstin.get(..2)?).and_then(Value::as_str).map(str::to_string)
}
