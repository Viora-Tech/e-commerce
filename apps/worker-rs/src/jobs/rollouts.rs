//! rollouts-tick: a copy of `runRolloutsTick` (packages/core/src/rollouts/job.ts) with
//! `startRollout`, `endRollout` and `failRollout` (rollouts/service.ts) and what each change does
//! (`applyRolloutChange` / `revertRolloutChange`, rollouts/changes.ts and catalog-change.ts): the
//! live theme (publish another, logged in Version history), the checkout branding
//! (`store.preferences.checkout.branding`, parsed like `CheckoutBrandingSchema`), a discount's
//! status and a catalog's settings. Every start or end is its own store transaction: a change
//! that cannot apply rolls the whole start back; a start refused with a rollout error turns the
//! rollout back into a draft with the reason (in a second transaction), as TS does.
use crate::db::Cached;
use super::prune::js_now;
use super::Ctx;
use crate::db::{store_ids, with_store};
use chrono::{DateTime, Utc};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

const VERSIONS_KEPT: i64 = 20;

/// `RolloutError` (a refused start or end, with the words the merchant reads) or
/// `RolloutChangeError` (a change that cannot apply); anything else is a plain error.
#[derive(Debug)]
struct RolloutErr(String);

impl std::fmt::Display for RolloutErr {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for RolloutErr {}

fn refuse<T>(msg: &str) -> anyhow::Result<T> {
    Err(RolloutErr(msg.into()).into())
}

struct RolloutRow {
    status: String,
    kind: String,
    starts_at: Option<DateTime<Utc>>,
    ends_at: Option<DateTime<Utc>>,
    audience: Option<Json>,
}

struct Change {
    id: Uuid,
    kind: String,
    target: Option<Uuid>,
    value: Json,
    previous: Option<Json>,
    applied_at: Option<DateTime<Utc>>,
}

/// `mustGet(ctx, id, true)`.
async fn must_get(tx: &Transaction<'_>, id: Uuid) -> anyhow::Result<RolloutRow> {
    let Some(r) = tx.q_opt("select status, kind, starts_at, ends_at, audience from rollout where id = $1 for update", &[&id]).await? else {
        return refuse("Rollout not found");
    };
    Ok(RolloutRow { status: r.get(0), kind: r.get(1), starts_at: r.get(2), ends_at: r.get(3), audience: r.get(4) })
}

/// `changesOf(ctx, [id])`.
async fn changes_of(tx: &Transaction<'_>, id: Uuid) -> anyhow::Result<Vec<Change>> {
    Ok(tx
        .q("select id, kind, target_id, value, previous, applied_at from rollout_change where rollout_id = $1 order by created_at asc, id asc", &[&id])
        .await?
        .iter()
        .map(|r| Change { id: r.get(0), kind: r.get(1), target: r.get(2), value: r.get(3), previous: r.get(4), applied_at: r.get(5) })
        .collect())
}

fn hex(v: &Json) -> bool {
    v.as_str().is_some_and(|s| s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit()))
}

/// `MediaRefSchema` (nullable): `Ok(None)` for null, the cleaned ref, or invalid.
fn media_ref(v: &Json) -> Option<Json> {
    if v.is_null() {
        return Some(Json::Null);
    }
    let o = v.as_object()?;
    let id = o.get("mediaId")?.as_str().filter(|s| s.encode_utf16().count() >= 1)?;
    let url = o.get("url")?.as_str()?;
    let ok = url.starts_with("http://") || url.starts_with("https://") || (url.starts_with('/') && !url.starts_with("//"));
    ok.then(|| json!({ "mediaId": id, "url": url }))
}

/// `CheckoutBrandingSchema.parse(value)`: the branding with defaults filled, or a parse error.
fn parse_branding(v: &Json) -> anyhow::Result<Json> {
    let bad = || anyhow::anyhow!("checkout branding does not match CheckoutBrandingSchema");
    let o = v.as_object().ok_or_else(bad)?;
    let pick = |k: &str, ok: &dyn Fn(&Json) -> bool, dv: Json| -> anyhow::Result<Json> {
        match o.get(k) {
            None => Ok(dv),
            Some(x) if ok(x) => Ok(x.clone()),
            Some(_) => Err(bad()),
        }
    };
    let logo = match o.get("logo") {
        None => Json::Null,
        Some(x) => media_ref(x).ok_or_else(bad)?,
    };
    let fonts = ["plus-jakarta-sans", "geist", "inter", "figtree", "manrope", "dm-sans", "ibm-plex-sans"];
    let one_of = |opts: &'static [&'static str]| move |x: &Json| x.as_str().is_some_and(|s| opts.contains(&s));
    let accent = pick("accent", &hex, json!("#171717"))?;
    let button = pick("button", &hex, json!("#171717"))?;
    let font = pick("font", &|x: &Json| x.as_str().is_some_and(|s| fonts.contains(&s)), json!("plus-jakarta-sans"))?;
    let corners = pick("corners", &one_of(&["sharp", "soft", "round"]), json!("soft"))?;
    let empty = Map::new();
    let s = match o.get("summary") {
        None => &empty,
        Some(Json::Object(m)) => m,
        Some(_) => return Err(bad()),
    };
    let kind = match s.get("kind") {
        None => json!("solid"),
        Some(x) if one_of(&["solid", "image"])(x) => x.clone(),
        Some(_) => return Err(bad()),
    };
    let colour = match s.get("colour") {
        None => json!("#FFFFFF"),
        Some(x) if hex(x) => x.clone(),
        Some(_) => return Err(bad()),
    };
    let image = match s.get("image") {
        None => Json::Null,
        Some(x) => media_ref(x).ok_or_else(bad)?,
    };
    let trust = pick("trustBadges", &Json::is_boolean, json!(true))?;
    Ok(json!({
        "logo": logo, "accent": accent, "button": button, "font": font, "corners": corners,
        "summary": { "kind": kind, "colour": colour, "image": image }, "trustBadges": trust,
    }))
}

/// The stored branding (`preferences -> 'checkout' -> 'branding'`), null when none.
async fn stored_branding(tx: &Transaction<'_>, store: Uuid) -> anyhow::Result<Json> {
    let v: Option<Json> = tx.q_opt("select preferences -> 'checkout' -> 'branding' from store where id = $1", &[&store]).await?.and_then(|r| r.get(0));
    Ok(v.unwrap_or(Json::Null))
}

/// `setBranding`: sets (or, with null, removes) the branding, keeping every other preference.
async fn set_branding(tx: &Transaction<'_>, store: Uuid, branding: &Json) -> anyhow::Result<()> {
    if branding.is_null() {
        tx.exec(
            "update store set preferences = coalesce(preferences, '{}'::jsonb) || jsonb_build_object('checkout', coalesce(preferences -> 'checkout', '{}'::jsonb) - 'branding') where id = $1",
            &[&store],
        )
        .await?;
    } else {
        tx.exec(
            "update store set preferences = coalesce(preferences, '{}'::jsonb) || jsonb_build_object('checkout', coalesce(preferences -> 'checkout', '{}'::jsonb) || jsonb_build_object('branding', $2::jsonb)) where id = $1",
            &[&store, branding],
        )
        .await?;
    }
    Ok(())
}

async fn main_theme(tx: &Transaction<'_>) -> anyhow::Result<Option<Uuid>> {
    Ok(tx.q_opt("select id from theme where role = 'main'", &[]).await?.map(|r| r.get(0)))
}

/// `publishLogged`: puts a theme live and, when it was not live already, snapshots it in
/// Version history (`snapshotTheme`, reason `publish`).
async fn publish_logged(tx: &Transaction<'_>, store: Uuid, theme: Uuid) -> anyhow::Result<()> {
    if main_theme(tx).await? == Some(theme) {
        return Ok(());
    }
    let role: Option<String> = tx.q_opt("select role from theme where id = $1", &[&theme]).await?.map(|r| r.get(0));
    let Some(role) = role else { anyhow::bail!("No theme {theme}") };
    if role != "main" {
        tx.exec("update theme set role = 'unpublished' where role = 'main' and id <> $1", &[&theme]).await?;
        tx.exec("update theme set role = 'main', published_at = $2 where id = $1", &[&theme, &js_now()]).await?;
    }
    let rows = tx.q("select template, suffix, sections from theme_template where theme_id = $1", &[&theme]).await?;
    if rows.is_empty() {
        return Ok(());
    }
    let batch = Uuid::now_v7();
    // One insert for every template (ids made in row order).
    let ids: Vec<Uuid> = rows.iter().map(|_| Uuid::now_v7()).collect();
    let templates: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
    let suffixes: Vec<String> = rows.iter().map(|r| r.get(1)).collect();
    let sections: Vec<Json> = rows.iter().map(|r| r.get(2)).collect();
    tx.exec(
        "insert into theme_version (id, store_id, theme_id, batch_id, reason, template, suffix, sections, created_by) \
         select u.id, $1, $2, $3, 'publish', u.template, u.suffix, u.sections, null from unnest($4::uuid[], $5::text[], $6::text[], $7::jsonb[]) as u(id, template, suffix, sections)",
        &[&store, &theme, &batch, &ids, &templates, &suffixes, &sections],
    )
    .await?;
    tx.exec(
        "delete from theme_version where id in (select id from (select id, row_number() over (partition by template, suffix order by created_at desc, id desc) as n \
         from theme_version where theme_id = $1) ranked where n > $2)",
        &[&theme, &VERSIONS_KEPT],
    )
    .await?;
    Ok(())
}

/// `catalogSettingsOf(value)`: (status, price adjustment, include compare-at).
fn catalog_settings(v: Option<&Json>) -> (String, Json, bool) {
    let get = |k: &str| v.and_then(|v| v.get(k));
    let status = if get("status").and_then(Json::as_str) == Some("draft") { "draft" } else { "active" };
    let bp = match get("priceAdjustmentBp") {
        Some(n @ Json::Number(_)) => n.clone(),
        _ => json!(0),
    };
    (status.into(), bp, get("includeCompareAt") != Some(&Json::Bool(false)))
}

/// `problemWith`: a rupee market cannot change prices.
async fn catalog_problem(tx: &Transaction<'_>, catalog: Uuid, bp: &Json, compare_at: bool) -> anyhow::Result<Option<String>> {
    if bp.as_f64() == Some(0.0) && compare_at {
        return Ok(None);
    }
    let name: Option<String> = tx.q_opt("select name from market where catalog_id = $1 and currency = 'INR' limit 1", &[&catalog]).await?.map(|r| r.get(0));
    Ok(name.map(|n| format!("{n} sells in rupees, where a catalog cannot change prices. Remove the catalog's price change from this rollout.")))
}

fn as_i32(bp: &Json) -> anyhow::Result<i32> {
    bp.as_i64().and_then(|n| i32::try_from(n).ok()).ok_or_else(|| anyhow::anyhow!("invalid input syntax for type integer: \"{bp}\""))
}

fn discount_status(v: &Json) -> &'static str {
    if v.get("status").and_then(Json::as_str) == Some("disabled") {
        "disabled"
    } else {
        "active"
    }
}

/// `applyRolloutChange`.
async fn apply_change(tx: &Transaction<'_>, store: Uuid, c: &Change, at: DateTime<Utc>) -> anyhow::Result<()> {
    let previous = match c.kind.as_str() {
        "theme" => {
            let found = match c.target {
                Some(t) => tx.q_opt("select id from theme where id = $1", &[&t]).await?.map(|r| r.get::<_, Uuid>(0)),
                None => None,
            };
            let Some(target) = found else { return refuse("The theme this rollout publishes was deleted.") };
            let prev = json!({ "themeId": main_theme(tx).await?.map(|u| u.to_string()) });
            publish_logged(tx, store, target).await?;
            prev
        }
        "catalog" => {
            let Some(id) = c.target else { return refuse("A catalog in this rollout was deleted.") };
            let row = tx.q_opt("select status, price_adjustment_bp, include_compare_at from catalog where id = $1", &[&id]).await?;
            let Some(row) = row else { return refuse("A catalog in this rollout was deleted.") };
            let (status, bp, compare_at) = catalog_settings(Some(&c.value));
            if let Some(problem) = catalog_problem(tx, id, &bp, compare_at).await? {
                return refuse(&problem);
            }
            tx.exec(
                "update catalog set status = $2, price_adjustment_bp = $3, include_compare_at = $4, updated_at = $5 where id = $1",
                &[&id, &status, &as_i32(&bp)?, &compare_at, &js_now()],
            )
            .await?;
            json!({ "status": row.get::<_, String>(0), "priceAdjustmentBp": row.get::<_, i32>(1), "includeCompareAt": row.get::<_, bool>(2) })
        }
        "checkout_branding" => {
            let prev = json!({ "branding": stored_branding(tx, store).await? });
            set_branding(tx, store, &parse_branding(&c.value)?).await?;
            prev
        }
        _ => {
            let found = match c.target {
                Some(t) => tx.q_opt("select status from discount where id = $1", &[&t]).await?.map(|r| r.get::<_, String>(0)),
                None => None,
            };
            let Some(status) = found else { return refuse("A discount in this rollout was deleted.") };
            tx.exec("update discount set status = $2 where id = $1", &[&c.target, &discount_status(&c.value)]).await?;
            json!({ "status": status })
        }
    };
    tx.exec("update rollout_change set previous = $2, applied_at = $3 where id = $1", &[&c.id, &previous, &at]).await?;
    Ok(())
}

/// JSON with object keys in any order and integral numbers alike (`same` in changes.ts).
fn same(a: &Json, b: &Json) -> bool {
    fn norm(v: &Json) -> Json {
        match v {
            Json::Number(n) => n.as_f64().map(|f| json!(f)).unwrap_or_else(|| v.clone()),
            Json::Array(a) => Json::Array(a.iter().map(norm).collect()),
            Json::Object(o) => Json::Object(o.iter().map(|(k, x)| (k.clone(), norm(x))).collect()),
            _ => v.clone(),
        }
    }
    norm(a) == norm(b)
}

/// `revertRolloutChange`.
async fn revert_change(tx: &Transaction<'_>, store: Uuid, c: &Change) -> anyhow::Result<()> {
    let empty = json!({});
    let prev = c.previous.as_ref().filter(|p| !p.is_null()).unwrap_or(&empty);
    match c.kind.as_str() {
        "theme" => {
            let back = prev.get("themeId").and_then(Json::as_str).filter(|s| !s.is_empty()).and_then(|s| s.parse::<Uuid>().ok());
            if main_theme(tx).await? == c.target && c.target.is_some() {
                if let Some(back) = back {
                    if tx.q_opt("select id from theme where id = $1", &[&back]).await?.is_some() {
                        publish_logged(tx, store, back).await?;
                    }
                }
            }
        }
        "catalog" => {
            let (s_status, s_bp, s_cmp) = catalog_settings(Some(&c.value));
            let (b_status, b_bp, b_cmp) = catalog_settings(c.previous.as_ref());
            tx.exec(
                "update catalog set status = $2, price_adjustment_bp = $3, include_compare_at = $4, updated_at = $5 \
                 where id = $1 and status = $6 and price_adjustment_bp = $7 and include_compare_at = $8",
                &[&c.target, &b_status, &as_i32(&b_bp)?, &b_cmp, &js_now(), &s_status, &as_i32(&s_bp)?, &s_cmp],
            )
            .await?;
        }
        "checkout_branding" => {
            let now = stored_branding(tx, store).await?;
            if same(&now, &parse_branding(&c.value)?) {
                set_branding(tx, store, prev.get("branding").unwrap_or(&Json::Null)).await?;
            }
        }
        _ => {
            let set = discount_status(&c.value);
            let back = if prev.get("status").and_then(Json::as_str) == Some("disabled") { "disabled" } else { "active" };
            tx.exec("update discount set status = $2 where id = $1 and status = $3", &[&c.target, &back, &set]).await?;
        }
    }
    tx.exec("update rollout_change set applied_at = null where id = $1", &[&c.id]).await?;
    Ok(())
}

/// `startRollout(ctx, id, at)`.
async fn start(tx: &Transaction<'_>, store: Uuid, id: Uuid, at: DateTime<Utc>) -> anyhow::Result<()> {
    let r = must_get(tx, id).await?;
    if r.status != "scheduled" && r.status != "draft" {
        return refuse("Only a scheduled rollout can start");
    }
    let changes = changes_of(tx, id).await?;
    if changes.is_empty() {
        return refuse("Add a change before starting");
    }
    if r.kind == "event" && r.ends_at.is_none_or(|e| e <= at) {
        return refuse("An event needs an end after now");
    }
    // `r.startsAt ?? at`: the stored start goes back through a JS Date (milliseconds).
    let starts = r.starts_at.map(|t| DateTime::from_timestamp_millis(t.timestamp_millis()).unwrap_or(t)).unwrap_or(at);
    if r.audience.as_ref().is_some_and(|a| !a.is_null()) {
        let Some(change) = changes.iter().find(|c| c.kind == "theme") else { return refuse("Add a theme for the Treatment to see") };
        let Some(target) = change.target else { return refuse("Add a theme for the Treatment to see") };
        if tx.q_opt("select id from theme where id = $1", &[&target]).await?.is_none() {
            return refuse("The theme this rollout publishes was deleted.");
        }
        tx.exec("update rollout set status = 'active', starts_at = $2, started_at = $3, error = null where id = $1", &[&id, &starts, &at]).await?;
        return Ok(());
    }
    for c in &changes {
        apply_change(tx, store, c, at).await?;
    }
    if r.kind == "launch" {
        tx.exec("update rollout set status = 'ended', starts_at = $2, started_at = $3, ended_at = $3, error = null where id = $1", &[&id, &starts, &at]).await?;
    } else {
        tx.exec("update rollout set status = 'active', starts_at = $2, started_at = $3, error = null where id = $1", &[&id, &starts, &at]).await?;
    }
    Ok(())
}

/// `endRollout(ctx, id, action, at)`.
async fn end(tx: &Transaction<'_>, store: Uuid, id: Uuid, action: &str, at: DateTime<Utc>) -> anyhow::Result<()> {
    let r = must_get(tx, id).await?;
    if r.status != "active" && r.status != "paused" {
        return refuse("Only an active rollout can end");
    }
    if r.audience.as_ref().is_some_and(|a| !a.is_null()) {
        if action == "apply" {
            for c in changes_of(tx, id).await? {
                apply_change(tx, store, &c, at).await?;
            }
        }
        let outcome = if action == "apply" { "treatment" } else { "control" };
        tx.exec("update rollout set status = 'ended', ended_at = $2, end_action = $3, ab_outcome = $4 where id = $1", &[&id, &at, &action, &outcome]).await?;
        return Ok(());
    }
    if r.status == "active" && action == "rollback" {
        for c in changes_of(tx, id).await? {
            if c.applied_at.is_some() {
                revert_change(tx, store, &c).await?;
            }
        }
    }
    if r.status == "paused" && action == "apply" {
        for c in changes_of(tx, id).await? {
            apply_change(tx, store, &c, at).await?;
        }
    }
    tx.exec("update rollout set status = 'ended', ended_at = $2, end_action = $3 where id = $1", &[&id, &at, &action]).await?;
    Ok(())
}

/// One tick: `{ stores, started, ended, failed }`.
pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let at = js_now();
    let (mut stores, mut started, mut ended, mut failed) = (0, 0, 0, 0);
    for store in store_ids(&ctx.pool, "select stores_with_rollouts_due($1::timestamptz) as id", &[&at]).await? {
        stores += 1;
        let sid: Uuid = store.parse()?;
        let due: Vec<(Uuid, String, String)> = with_store(&ctx.pool, &store, move |tx| {
            async move {
                Ok(tx
                    // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
                    .q(
                        "select id, status, end_action from rollout where ((status = 'scheduled' and starts_at <= $1) or (status = 'active' and kind = 'event' and ends_at <= $1))",
                        &[&at],
                    )
                    .await?
                    .iter()
                    .map(|r| (r.get(0), r.get(1), r.get(2)))
                    .collect())
            }
            .boxed()
        })
        .await?;
        for (id, status, action) in due {
            let scheduled = status == "scheduled";
            let result = with_store(&ctx.pool, &store, move |tx| {
                async move { if scheduled { start(tx, sid, id, at).await } else { end(tx, sid, id, &action, at).await } }.boxed()
            })
            .await;
            match result {
                Ok(()) if scheduled => started += 1,
                Ok(()) => ended += 1,
                Err(e) => {
                    failed += 1;
                    eprintln!("rollout {id} in store {store}: {e:#}");
                    if let (true, Some(reason)) = (scheduled, e.downcast_ref::<RolloutErr>()) {
                        let reason = reason.0.clone();
                        with_store(&ctx.pool, &store, move |tx| {
                            async move {
                                // rust-api-ok: each rollout runs in its own store transaction so one failing does not undo the others, as TS
                                tx.exec("update rollout set status = 'draft', error = $2 where id = $1", &[&id, &reason]).await?;
                                Ok(())
                            }
                            .boxed()
                        })
                        .await?;
                    }
                }
            }
        }
    }
    Ok(json!({ "stores": stores, "started": started, "ended": ended, "failed": failed }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branding_parses_like_zod() {
        let b = parse_branding(&json!({ "accent": "#123456", "summary": { "kind": "image" }, "extra": 1 })).unwrap();
        assert_eq!(
            b.to_string(),
            r##"{"logo":null,"accent":"#123456","button":"#171717","font":"plus-jakarta-sans","corners":"soft","summary":{"kind":"image","colour":"#FFFFFF","image":null},"trustBadges":true}"##
        );
        assert!(parse_branding(&json!({ "accent": "red" })).is_err());
        assert!(parse_branding(&json!({ "summary": null })).is_err());
        assert!(parse_branding(&json!({ "logo": { "mediaId": "m", "url": "//x" } })).is_err());
        assert!(parse_branding(&json!(null)).is_err());
    }

    #[test]
    fn catalog_settings_default() {
        assert_eq!(catalog_settings(None), ("active".into(), json!(0), true));
        assert_eq!(catalog_settings(Some(&json!({ "status": "draft", "priceAdjustmentBp": -500, "includeCompareAt": false }))), ("draft".into(), json!(-500), false));
    }
}
