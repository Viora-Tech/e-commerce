//! Writes, content 1: Files (folders, a file's alt text and name, a video's poster), Markets →
//! Rollouts (drafts without dates, archive, and the A/B tests' start / pause / resume, which
//! change nothing on the store), Growth campaigns and saved email templates without a visual
//! design (the MJML compile stays in TS), Autopilot settings and "Dismiss", and the
//! Automations app's workflows (create, save the draft, restore a version, duplicate).
//! Nothing here sends a message, calls anyone or touches a stored file. Each input goes
//! through the procedure's own Zod program (`zod/in_*.json`); anything Zod refuses, any error
//! TS answers with a 500 (core's `CommerceError`), and every case listed in plan.md
//! "Writes, content" hands the call back before a row is written.
use super::kit_writes_a::{back, now, parse_in, s_at, uuid_at, uuids_at};
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::zparse::{parse_or, safe_parse};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

// ---- shared -----------------------------------------------------------------------------------

pub(super) fn err(code: &'static str, status: u16, msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}

fn id_in(id: &Uuid) -> In {
    In::new(json!({ "id": id.to_string() }))
}

/// A field of an answer object.
fn field<'a>(v: &'a V, k: &str) -> Option<&'a V> {
    match v {
        V::O(f) => f.iter().find(|(x, _)| x == k).map(|(_, v)| v),
        _ => None,
    }
}

fn field_str(v: &V, k: &str) -> Option<String> {
    match field(v, k) {
        Some(V::S(s)) => Some(s.clone()),
        _ => None,
    }
}

fn truthy_json(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        _ => true,
    }
}

/// `n` fresh uuid v7 ids in ascending order: TS's `newId()` is monotonic within a process, so a
/// multi-row insert's rows sort by id in the order they were listed.
async fn ordered_ids(ctx: &Ctx<'_>, n: usize) -> R<Vec<Uuid>> {
    if n == 0 {
        return Ok(Vec::new());
    }
    let n = n as i32;
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let rows = query_c(ctx, &format!("select {NEW_ID_SQL} from generate_series(1, $1::int)"), &[&n]).await?;
    let mut ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    ids.sort();
    Ok(ids)
}

// ---- Files ------------------------------------------------------------------------------------

/// `MediaFolderError` as `folderCall` answers it: missing → 404, anything else 400.
fn folder_err(code: &str, msg: &str) -> Out {
    let (name, status) = if code == "MEDIA_FOLDER_NOT_FOUND" { ("NOT_FOUND", 404) } else { ("BAD_REQUEST", 400) };
    Out::Err(RpcError::new(name, status, msg).with_data(json!({ "reason": code })))
}

/// `assertNameFree`: no other folder with this name, ignoring case (SQL `lower` on both sides).
async fn folder_name_free(ctx: &Ctx<'_>, name: &str, except: Option<Uuid>) -> R<()> {
    let taken = query_opt_c(
        ctx,
        r#"select "id" from "media_folder" where (lower("media_folder"."name") = lower($1) and ($2::uuid is null or "media_folder"."id" <> $2)) limit 1"#,
        &[&name, &except],
    )
    .await?;
    if taken.is_some() {
        return Err(folder_err("MEDIA_FOLDER_TAKEN", &format!("A folder named \"{name}\" already exists")));
    }
    Ok(())
}

/// `media.createFolder` (`createMediaFolder`): `{ id, name, files: 0 }`.
pub async fn media_create_folder(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_media_create_folder"), &i)?;
    let name = s_at(&input, "name").unwrap_or_default().to_string();
    folder_name_free(ctx, &name, None).await?;
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let row = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments; values are parameters
        &format!(r#"insert into "media_folder" ("id", "store_id", "name") values ({NEW_ID_SQL}, $1, $2) returning "id"::text"#),
        &[&ctx.scope.member.store_id, &name],
    )
    .await?;
    let out = V::obj().set("id", row.get::<_, String>(0)).set("name", name).set("files", 0i64).build();
    record_change(ctx, "media.createFolder", &i, &out).await;
    Ok(out)
}

/// `media.renameFolder` (`renameMediaFolder`): `{ id, name }`, 404 when the folder is gone.
pub async fn media_rename_folder(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_media_rename_folder"), &i)?;
    let id = uuid_at(&input, "id")?;
    let name = s_at(&input, "name").unwrap_or_default().to_string();
    folder_name_free(ctx, &name, Some(id)).await?;
    let row = query_opt_c(ctx, r#"update "media_folder" set "name" = $1 where "media_folder"."id" = $2 returning "id"::text, "name""#, &[&name, &id]).await?;
    let Some(row) = row else { return Err(folder_err("MEDIA_FOLDER_NOT_FOUND", "This folder was not found")) };
    let out = V::obj().set("id", row.get::<_, String>(0)).set("name", row.get::<_, String>(1)).build();
    record_change(ctx, "media.renameFolder", &i, &out).await;
    Ok(out)
}

/// `media.moveToFolder` (`moveMediaToFolder`): `{ moved }`; a folder that is gone is a 404.
pub async fn media_move_to_folder(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_media_move_to_folder"), &i)?;
    let ids = uuids_at(&input, "ids")?;
    let folder = match input.get("folderId") {
        None | Some(Value::Null) => None,
        Some(_) => Some(uuid_at(&input, "folderId")?),
    };
    if let Some(f) = folder {
        let found = query_opt_c(ctx, r#"select "id" from "media_folder" where "media_folder"."id" = $1"#, &[&f]).await?;
        if found.is_none() {
            return Err(folder_err("MEDIA_FOLDER_NOT_FOUND", "This folder was not found"));
        }
    }
    let rows = query_c(ctx, r#"update "media" set "folder_id" = $1 where "media"."id" = any($2) returning "id""#, &[&folder, &ids]).await?;
    let out = V::obj().set("moved", rows.len() as i64).build();
    record_change(ctx, "media.moveToFolder", &i, &out).await;
    Ok(out)
}

/// `media.update` (`updateMedia`): alt text and display name; the whole row back. A file that
/// is gone is core's `CommerceError` (TS answers 500): handed back.
pub async fn media_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_media_update"), &i)?;
    let id = uuid_at(&input, "id")?;
    let cols = returning_list(ctx, "media").await?;
    let alt = input.get("alt").map(|v| v.as_str().map(str::to_string));
    let name = input.get("name").map(|v| v.as_str().map(|s| s.trim()).filter(|s| !s.is_empty()).map(str::to_string));
    if name.as_ref().and_then(|n| n.as_ref()).is_some_and(|n| !n.is_ascii()) {
        return Err(back("media.update: non-ASCII name (JS trim rules)"));
    }
    let row = if alt.is_none() && name.is_none() {
        // rust-api-ok: the media columns are a fixed list
        query_opt_c(ctx, &format!(r#"select {cols} from "media" where "media"."id" = $1"#), &[&id]).await?
    } else {
        let (set_alt, set_name) = (alt.is_some(), name.is_some());
        let alt_p: Option<String> = alt.clone().flatten();
        let name_p: Option<String> = name.clone().flatten();
        // rust-api-ok: the media columns are a fixed list; values are parameters
        let q = format!(
            // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments; values are parameters
            r#"update "media" set "alt" = case when $4::bool then $2::text else "media"."alt" end, "name" = case when $5::bool then $3::text else "media"."name" end where "media"."id" = $1 returning {cols}"#
        );
        query_opt_c(ctx, &q, &[&id, &alt_p, &name_p, &set_alt, &set_name]).await?
    };
    let Some(row) = row else { return Err(back("media.update: no such file (TS answers 500)")) };
    let out = row_v(&row);
    record_change(ctx, "media.update", &i, &out).await;
    Ok(out)
}

/// `media.setPoster` (`setVideoPoster`): a video's poster picture, or none. Every refusal there
/// is core's `CommerceError` (TS answers 500): handed back.
pub async fn media_set_poster(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_media_set_poster"), &i)?;
    let id = uuid_at(&input, "id")?;
    let poster = match input.get("posterId") {
        None | Some(Value::Null) => None,
        Some(_) => Some(uuid_at(&input, "posterId")?),
    };
    let video = query_opt_c(ctx, r#"select "content_type" from "media" where "media"."id" = $1"#, &[&id]).await?;
    let Some(video) = video else { return Err(back("media.setPoster: no such video (TS answers 500)")) };
    if !video.get::<_, Option<String>>(0).is_some_and(|t| t.starts_with("video/")) {
        return Err(back("media.setPoster: not a video (TS answers 500)"));
    }
    if let Some(p) = poster {
        let pic = query_opt_c(ctx, r#"select "content_type" from "media" where "media"."id" = $1"#, &[&p]).await?;
        let Some(pic) = pic else { return Err(back("media.setPoster: no such poster (TS answers 500)")) };
        if !pic.get::<_, Option<String>>(0).is_some_and(|t| t.starts_with("image/")) {
            return Err(back("media.setPoster: poster not a picture (TS answers 500)"));
        }
    }
    let cols = returning_list(ctx, "media").await?;
    // rust-api-ok: the media columns are a fixed list
    let row = query_one_c(ctx, &format!(r#"update "media" set "poster_media_id" = $1 where "media"."id" = $2 returning {cols}"#), &[&poster, &id]).await?;
    let out = row_v(&row);
    record_change(ctx, "media.setPoster", &i, &out).await;
    Ok(out)
}

// ---- Rollouts ---------------------------------------------------------------------------------

type At = chrono::DateTime<chrono::Utc>;

/// `rolloutErrors`: RolloutError codes as oRPC errors, keeping the words.
fn rollout_err(code: &str, msg: &str) -> Out {
    match code {
        "ROLLOUT_NOT_FOUND" => err("NOT_FOUND", 404, msg),
        "ROLLOUT_CONFLICT" | "ROLLOUT_STATE" => err("CONFLICT", 409, msg),
        _ => err("BAD_REQUEST", 400, msg),
    }
}

fn invalid(msg: &str) -> Out {
    rollout_err("ROLLOUT_INVALID", msg)
}

fn state(msg: &str) -> Out {
    rollout_err("ROLLOUT_STATE", msg)
}

struct RolloutRow {
    kind: String,
    status: String,
    ends_at: Option<At>,
    audience: Option<Value>,
    started_at: Option<At>,
}

impl RolloutRow {
    fn ab(&self) -> bool {
        truthy_json(self.audience.as_ref())
    }
}

/// `mustGet`; `lock` holds the row (`for update`).
async fn must_get(ctx: &Ctx<'_>, id: &Uuid, lock: bool) -> R<RolloutRow> {
    let q = if lock {
        r#"select "kind", "status", "ends_at", "audience", "started_at" from "rollout" where "rollout"."id" = $1 for update"#
    } else {
        r#"select "kind", "status", "ends_at", "audience", "started_at" from "rollout" where "rollout"."id" = $1"#
    };
    let row = query_opt_c(ctx, q, &[id]).await?;
    let Some(r) = row else { return Err(rollout_err("ROLLOUT_NOT_FOUND", "Rollout not found")) };
    Ok(RolloutRow { kind: r.get(0), status: r.get(1), ends_at: r.get(2), audience: r.get(3), started_at: r.get(4) })
}

fn changes_of(p: &Value) -> Vec<Value> {
    p.get("changes").and_then(Value::as_array).cloned().unwrap_or_default()
}

fn kind_of(c: &Value) -> &str {
    c.get("kind").and_then(Value::as_str).unwrap_or("")
}

/// A date the zod program read (`z.coerce.date()`, kept as ISO text); None when null.
fn date_at(p: &Value, k: &str) -> R<Option<At>> {
    match p.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => chrono::DateTime::parse_from_rfc3339(s).map(|d| Some(d.with_timezone(&chrono::Utc))).map_err(|_| back(format!("rollout {k}"))),
        Some(_) => Err(back(format!("rollout {k}"))),
    }
}

/// `validate`.
fn validate(p: &Value) -> R<()> {
    let changes = changes_of(p);
    let count = |k: &str| changes.iter().filter(|c| kind_of(c) == k).count();
    if count("theme") > 1 {
        return Err(invalid("Only one theme change per rollout"));
    }
    if count("checkout_branding") > 1 {
        return Err(invalid("Only one checkout change per rollout"));
    }
    let discounts: Vec<&str> = changes.iter().filter(|c| kind_of(c) == "discount").filter_map(|c| s_at(c, "discountId")).collect();
    if dedup_count(&discounts) != discounts.len() {
        return Err(invalid("A discount is listed twice"));
    }
    let catalogs: Vec<&str> = changes.iter().filter(|c| kind_of(c) == "catalog").filter_map(|c| s_at(c, "catalogId")).collect();
    if dedup_count(&catalogs) != catalogs.len() {
        return Err(invalid("A catalog is listed twice"));
    }
    if truthy_json(p.get("audience")) && changes.iter().any(|c| kind_of(c) != "theme") {
        return Err(invalid(
            "An A/B test can split theme changes only. Remove the checkout, discount and catalog changes, or turn the test off.",
        ));
    }
    let (starts, ends) = (date_at(p, "startsAt")?, date_at(p, "endsAt")?);
    if s_at(p, "kind") == Some("event") {
        if starts.is_some() && ends.is_none() {
            return Err(invalid("An event needs an end date"));
        }
        if let (Some(s), Some(e)) = (starts, ends) {
            if e <= s {
                return Err(invalid("The end must be after the start"));
            }
        }
    }
    Ok(())
}

fn dedup_count(xs: &[&str]) -> usize {
    let mut seen: Vec<&str> = Vec::new();
    for x in xs {
        if !seen.contains(x) {
            seen.push(x);
        }
    }
    seen.len()
}

/// A catalog change (its price rules read the catalog's market) is handed back.
fn port_limits(p: &Value) -> R<()> {
    if changes_of(p).iter().any(|c| kind_of(c) == "catalog") {
        return Err(back("rollout catalog change (catalog price rules)"));
    }
    Ok(())
}

/// JS `new Date(8.64e15)`, the end of an open window.
const FOREVER_MS: i64 = 8_640_000_000_000_000;

/// `windowOf`: when a rollout holds its change, in ms; None without a start.
fn window_of(kind: &str, starts: Option<At>, ends: Option<At>, ab: bool) -> Option<(i64, i64)> {
    let s = starts?.timestamp_millis();
    let end = if kind == "event" || ab {
        (if kind == "event" { ends } else { None }).map(|e| e.timestamp_millis()).unwrap_or(FOREVER_MS)
    } else {
        s
    };
    Some((s, end))
}

fn overlaps(a: Option<(i64, i64)>, b: Option<(i64, i64)>) -> bool {
    matches!((a, b), (Some(a), Some(b)) if a.0 <= b.1 && b.0 <= a.1)
}

/// `refuseBlocking(rolloutConflicts(...))`: a discount another unended rollout holds, or a theme /
/// checkout change overlapping another's; a discount that does not exist is refused first.
async fn refuse_blocking(ctx: &Ctx<'_>, p: &Value, self_id: Option<Uuid>) -> R<()> {
    let changes = changes_of(p);
    let mine_ids: Vec<String> = changes.iter().filter(|c| kind_of(c) == "discount").filter_map(|c| s_at(c, "discountId").map(str::to_string)).collect();
    if mine_ids.iter().any(|m| m.chars().any(|c| c.is_ascii_uppercase())) {
        return Err(back("rollout discount id in upper case (TS compares raw text)"));
    }
    let mine = window_of(s_at(p, "kind").unwrap_or("launch"), date_at(p, "startsAt")?, date_at(p, "endsAt")?, truthy_json(p.get("audience")));
    let others = query_c(
        ctx,
        r#"select "id", "name", "kind", "starts_at", "ends_at", "audience" from "rollout" where "rollout"."status" in ('draft', 'scheduled', 'active', 'paused') and ($1::uuid is null or "rollout"."id" <> $1)"#,
        &[&self_id],
    )
    .await?;
    let ids: Vec<Uuid> = others.iter().map(|o| o.get(0)).collect();
    let theirs = query_c(ctx, r#"select "rollout_id", "kind", "target_id"::text from "rollout_change" where "rollout_change"."rollout_id" = any($1)"#, &[&ids]).await?;
    // (rollout, message) in TS's order within one rollout.
    let mut blocks: Vec<(Uuid, String)> = Vec::new();
    for o in &others {
        let oid: Uuid = o.get(0);
        let name: String = o.get(1);
        let okind: String = o.get(2);
        let audience: Option<Value> = o.get(5);
        let win = window_of(&okind, o.get(3), o.get(4), truthy_json(audience.as_ref()));
        let has = |k: &str, t: Option<&str>| {
            theirs.iter().any(|x| x.get::<_, Uuid>(0) == oid && x.get::<_, String>(1) == k && t.map_or(true, |t| x.get::<_, Option<String>>(2).as_deref() == Some(t)))
        };
        for c in &changes {
            let msg = match kind_of(c) {
                "discount" if has("discount", s_at(c, "discountId")) => Some(format!("A discount here is already in \u{201c}{name}\u{201d}.")),
                "theme" if has("theme", None) && overlaps(mine, win) => Some(format!("\u{201c}{name}\u{201d} changes the theme at the same time.")),
                "checkout_branding" if has("checkout_branding", None) && overlaps(mine, win) => Some(format!("\u{201c}{name}\u{201d} changes the checkout at the same time.")),
                _ => None,
            };
            if let Some(m) = msg {
                if !blocks.iter().any(|(r, x)| *r == oid && *x == m) {
                    blocks.push((oid, m));
                }
            }
        }
    }
    if !mine_ids.is_empty() {
        let ids: Vec<Uuid> = mine_ids.iter().filter_map(|m| m.parse().ok()).collect();
        let found = query_c(ctx, r#"select "id" from "discount" where "discount"."id" = any($1)"#, &[&ids]).await?;
        let unique = dedup_count(&mine_ids.iter().map(String::as_str).collect::<Vec<_>>());
        if found.len() != unique {
            return Err(invalid("A discount in this rollout does not exist"));
        }
    }
    let Some((first, msg)) = blocks.first() else { return Ok(()) };
    if blocks.iter().any(|(r, _)| r != first) {
        // Which rollout TS names first follows its unordered scan.
        return Err(back("several rollouts clash (TS names whichever it scans first)"));
    }
    Err(rollout_err("ROLLOUT_CONFLICT", msg))
}

/// `writeChanges`: the rollout's changes replaced, ids ascending in the listed order.
async fn write_changes(ctx: &Ctx<'_>, rollout_id: &Uuid, p: &Value) -> R<()> {
    exec_c(ctx, r#"delete from "rollout_change" where "rollout_change"."rollout_id" = $1"#, &[rollout_id]).await?;
    let changes = changes_of(p);
    let ids = ordered_ids(ctx, changes.len()).await?;
    for (c, id) in changes.iter().zip(ids.iter()) {
        let kind = kind_of(c);
        let (target, value): (Option<Uuid>, Value) = match kind {
            "theme" => (Some(uuid_at(c, "themeId")?), json!({})),
            "discount" => (Some(uuid_at(c, "discountId")?), json!({ "status": c.get("status").cloned().unwrap_or(Value::Null) })),
            "checkout_branding" => (None, c.get("branding").cloned().unwrap_or(Value::Null)),
            _ => return Err(back("rollout change kind")),
        };
        exec_c(
            ctx,
            r#"insert into "rollout_change" ("id", "store_id", "rollout_id", "kind", "target_id", "value") values ($1, $2, $3, $4, $5, $6)"#,
            &[id, &ctx.scope.member.store_id, rollout_id, &kind, &target, &value],
        )
        .await?;
    }
    Ok(())
}

async fn rollout_view(ctx: &Ctx<'_>, id: &Uuid) -> R<V> {
    super::kit_batch3::rollout_get(ctx, id_in(id)).await
}

/// `statusFor` and the stored end (events only).
fn plan_of(p: &Value) -> R<(&'static str, Option<At>, Option<At>)> {
    let starts = date_at(p, "startsAt")?;
    let ends = if s_at(p, "kind") == Some("event") { date_at(p, "endsAt")? } else { None };
    let status = if starts.is_some() && !changes_of(p).is_empty() { "scheduled" } else { "draft" };
    Ok((status, starts, ends))
}

/// `rollouts.create` (`createRollout`): draft or scheduled, its changes, the view back.
pub async fn rollouts_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_rollouts_create"), &i)?;
    port_limits(&p)?;
    validate(&p)?;
    refuse_blocking(ctx, &p, None).await?;
    let (status, starts, ends) = plan_of(&p)?;
    let audience: Option<Value> = p.get("audience").filter(|v| !v.is_null()).cloned();
    let email = (!ctx.session.email.is_empty()).then(|| ctx.session.email.clone());
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments; values are parameters
            r#"insert into "rollout" ("id", "store_id", "name", "kind", "status", "starts_at", "ends_at", "end_action", "notes", "audience", "created_by")
               values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning "id""#
        ),
        &[&ctx.scope.member.store_id, &s_at(&p, "name"), &s_at(&p, "kind"), &status, &starts, &ends, &s_at(&p, "endAction"), &s_at(&p, "notes"), &audience, &email],
    )
    .await?;
    let id: Uuid = row.get(0);
    write_changes(ctx, &id, &p).await?;
    let out = rollout_view(ctx, &id).await?;
    record_change(ctx, "rollouts.create", &i, &out).await;
    Ok(out)
}

/// `rollouts.update` (`updateRollout`): a draft or scheduled rollout saved again; a running one
/// keeps everything but its name, end, notes and the test's target.
pub async fn rollouts_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_rollouts_update"), &i)?;
    let id = uuid_at(&p, "id")?;
    port_limits(&p)?;
    let r = must_get(ctx, &id, false).await?;
    validate(&p)?;
    if r.status == "active" || r.status == "paused" {
        let ends = date_at(&p, "endsAt")?;
        if let (Some(e), Some(s)) = (ends, r.started_at) {
            if e <= s {
                return Err(invalid("The end must be after the start"));
            }
        }
        let audience = match (r.audience.clone().filter(|a| truthy_json(Some(a))), p.get("audience").filter(|a| truthy_json(Some(a)))) {
            (Some(Value::Object(mut a)), Some(pa)) => {
                a.insert("target".into(), pa.get("target").cloned().unwrap_or(Value::Null));
                Some(Value::Object(a))
            }
            (Some(_), Some(_)) => return Err(back("stored audience is not an object")),
            _ => r.audience.clone(),
        };
        exec_c(
            ctx,
            r#"update "rollout" set "name" = $1, "ends_at" = $2, "end_action" = $3, "notes" = $4, "audience" = $5 where "rollout"."id" = $6"#,
            &[&s_at(&p, "name"), &ends, &s_at(&p, "endAction"), &s_at(&p, "notes"), &audience, &id],
        )
        .await?;
    } else {
        if r.status != "draft" && r.status != "scheduled" {
            return Err(state("An ended rollout cannot change"));
        }
        refuse_blocking(ctx, &p, Some(id)).await?;
        let (status, starts, ends) = plan_of(&p)?;
        let audience: Option<Value> = p.get("audience").filter(|v| !v.is_null()).cloned();
        exec_c(
            ctx,
            r#"update "rollout" set "name" = $1, "kind" = $2, "status" = $3, "starts_at" = $4, "ends_at" = $5, "end_action" = $6, "notes" = $7, "audience" = $8, "error" = null where "rollout"."id" = $9"#,
            &[&s_at(&p, "name"), &s_at(&p, "kind"), &status, &starts, &ends, &s_at(&p, "endAction"), &s_at(&p, "notes"), &audience, &id],
        )
        .await?;
        write_changes(ctx, &id, &p).await?;
    }
    let out = rollout_view(ctx, &id).await?;
    record_change(ctx, "rollouts.update", &i, &out).await;
    Ok(out)
}

/// `rollouts.archive` (`archiveRollout`).
pub async fn rollouts_archive(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_rollouts_id"), &i)?;
    let id = uuid_at(&p, "id")?;
    let r = must_get(ctx, &id, false).await?;
    if r.status == "active" {
        return Err(state("End the rollout before archiving it"));
    }
    exec_c(ctx, r#"update "rollout" set "status" = 'archived' where "rollout"."id" = $1"#, &[&id]).await?;
    let out = rollout_view(ctx, &id).await?;
    record_change(ctx, "rollouts.archive", &i, &out).await;
    Ok(out)
}

/// `rollouts.delete` (`deleteRollout`): not while running; its changes go with it (cascade).
pub async fn rollouts_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_rollouts_id"), &i)?;
    let id = uuid_at(&p, "id")?;
    let r = must_get(ctx, &id, false).await?;
    if r.status == "active" {
        return Err(state("End the rollout before deleting it"));
    }
    exec_c(ctx, r#"delete from "rollout" where "rollout"."id" = $1"#, &[&id]).await?;
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "rollouts.delete", &i, &out).await;
    Ok(out)
}

/// The rollout's changes as `changesOf` orders them: `(kind, target, applied)`.
async fn stored_changes(ctx: &Ctx<'_>, id: &Uuid) -> R<Vec<(String, Option<Uuid>, bool)>> {
    let rows = query_c(
        ctx,
        r#"select "kind", "target_id", "applied_at" is not null from "rollout_change" where "rollout_change"."rollout_id" = $1 order by "rollout_change"."created_at" asc, "rollout_change"."id" asc"#,
        &[id],
    )
    .await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1), r.get(2))).collect())
}

/// `treatmentThemeMustExist`.
async fn treatment_theme(ctx: &Ctx<'_>, changes: &[(String, Option<Uuid>, bool)]) -> R<()> {
    let Some(target) = changes.iter().find(|c| c.0 == "theme").and_then(|c| c.1) else {
        return Err(invalid("Add a theme for the Treatment to see"));
    };
    let t = query_opt_c(ctx, r#"select "id" from "theme" where "theme"."id" = $1"#, &[&target]).await?;
    if t.is_none() {
        return Err(invalid("The theme this rollout publishes was deleted."));
    }
    Ok(())
}

/// `rollouts.startNow` (`startRollout`) for an A/B test, which changes nothing on the store; a
/// rollout for everyone applies its changes (theme publish, branding, discounts) and stays in TS.
pub async fn rollouts_start_now(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_rollouts_id"), &i)?;
    let id = uuid_at(&p, "id")?;
    let at = now();
    let r = must_get(ctx, &id, true).await?;
    if r.status != "scheduled" && r.status != "draft" {
        return Err(state("Only a scheduled rollout can start"));
    }
    let changes = stored_changes(ctx, &id).await?;
    if changes.is_empty() {
        return Err(invalid("Add a change before starting"));
    }
    if r.kind == "event" && r.ends_at.is_none_or(|e| e <= at) {
        return Err(invalid("An event needs an end after now"));
    }
    if !r.ab() {
        return Err(back("rollouts.startNow: applies changes to the store (stays on TS)"));
    }
    treatment_theme(ctx, &changes).await?;
    exec_c(
        ctx,
        r#"update "rollout" set "status" = 'active', "starts_at" = coalesce("rollout"."starts_at", $1), "started_at" = $1, "error" = null where "rollout"."id" = $2"#,
        &[&at, &id],
    )
    .await?;
    let out = rollout_view(ctx, &id).await?;
    record_change(ctx, "rollouts.startNow", &i, &out).await;
    Ok(out)
}

/// `rollouts.pause` (`pauseRollout`): an A/B test, or an event with nothing applied; rolling
/// applied changes back stays in TS.
pub async fn rollouts_pause(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_rollouts_id"), &i)?;
    let id = uuid_at(&p, "id")?;
    let r = must_get(ctx, &id, false).await?;
    if r.status != "active" || (r.kind != "event" && !r.ab()) {
        return Err(state("Only an active event can pause"));
    }
    if !r.ab() && stored_changes(ctx, &id).await?.iter().any(|c| c.2) {
        return Err(back("rollouts.pause: rolls applied changes back (stays on TS)"));
    }
    exec_c(ctx, r#"update "rollout" set "status" = 'paused' where "rollout"."id" = $1"#, &[&id]).await?;
    let out = rollout_view(ctx, &id).await?;
    record_change(ctx, "rollouts.pause", &i, &out).await;
    Ok(out)
}

/// `rollouts.resume` (`resumeRollout`) for an A/B test; an event applies its changes again (TS).
pub async fn rollouts_resume(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_rollouts_id"), &i)?;
    let id = uuid_at(&p, "id")?;
    let at = now();
    let r = must_get(ctx, &id, false).await?;
    if r.status != "paused" {
        return Err(state("Only a paused rollout can resume"));
    }
    if r.ends_at.is_some_and(|e| e <= at) {
        return Err(state("This event\u{2019}s end has passed"));
    }
    let changes = stored_changes(ctx, &id).await?;
    if r.ab() {
        treatment_theme(ctx, &changes).await?;
    } else if !changes.is_empty() {
        return Err(back("rollouts.resume: applies changes to the store (stays on TS)"));
    }
    exec_c(ctx, r#"update "rollout" set "status" = 'active' where "rollout"."id" = $1"#, &[&id]).await?;
    let out = rollout_view(ctx, &id).await?;
    record_change(ctx, "rollouts.resume", &i, &out).await;
    Ok(out)
}

/// `rollouts.end` (`endRollout`) when nothing is applied or rolled back: an A/B test kept as
/// Control (or shipped with no changes), an active event kept, a paused event ended as it is.
/// Applying or rolling back changes stays on TS.
pub async fn rollouts_end(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c6_rollout_end"), &i)?;
    let id = uuid_at(&p, "id")?;
    let action = s_at(&p, "action").unwrap_or_default().to_string();
    let at = now();
    let r = must_get(ctx, &id, true).await?;
    if r.status != "active" && r.status != "paused" {
        return Err(state("Only an active rollout can end"));
    }
    let changes = stored_changes(ctx, &id).await?;
    if r.ab() {
        if action == "apply" && !changes.is_empty() {
            return Err(back("rollouts.end: ships the Treatment's changes (stays on TS)"));
        }
        let outcome = if action == "apply" { "treatment" } else { "control" };
        exec_c(
            ctx,
            r#"update "rollout" set "status" = 'ended', "ended_at" = $1, "end_action" = $2, "ab_outcome" = $3 where "rollout"."id" = $4"#,
            &[&at, &action, &outcome, &id],
        )
        .await?;
    } else {
        if r.status == "active" && action == "rollback" && changes.iter().any(|c| c.2) {
            return Err(back("rollouts.end: rolls applied changes back (stays on TS)"));
        }
        if r.status == "paused" && action == "apply" && !changes.is_empty() {
            return Err(back("rollouts.end: applies changes to the store (stays on TS)"));
        }
        exec_c(ctx, r#"update "rollout" set "status" = 'ended', "ended_at" = $1, "end_action" = $2 where "rollout"."id" = $3"#, &[&at, &action, &id]).await?;
    }
    let out = rollout_view(ctx, &id).await?;
    record_change(ctx, "rollouts.end", &i, &out).await;
    Ok(out)
}

// ---- Growth campaigns and email templates -----------------------------------------------------

pub(super) fn conflict(msg: impl Into<String>) -> Out {
    err("CONFLICT", 409, msg)
}

/// `compiled(design)`: a visual design is compiled from MJML in TS; any design hands back.
fn no_design(data: &Value) -> R<()> {
    if !data.get("design").is_none_or(Value::is_null) {
        return Err(back("campaign design (MJML compile stays in TS)"));
    }
    Ok(())
}

/// `assertOwnSegment`: a segment that is gone is `CampaignNotReady` (409 by `surface`).
async fn own_segment(ctx: &Ctx<'_>, data: &Value) -> R<Option<Uuid>> {
    let seg = match data.get("segmentId") {
        None | Some(Value::Null) => return Ok(None),
        Some(_) => uuid_at(data, "segmentId")?,
    };
    let found = query_opt_c(ctx, r#"select "id" from "customer_segment" where "customer_segment"."id" = $1"#, &[&seg]).await?;
    if found.is_none() {
        return Err(conflict("The campaign is not ready: the chosen segment no longer exists"));
    }
    Ok(Some(seg))
}

/// `values(storeId, input)`: what an email or WhatsApp campaign stores.
struct CampaignValues {
    subject: String,
    preview: String,
    blocks: Value,
    editor: String,
    whatsapp: Option<Value>,
}

fn campaign_values(data: &Value) -> CampaignValues {
    let email = s_at(data, "kind") == Some("email");
    CampaignValues {
        subject: if email { s_at(data, "subject").unwrap_or_default().to_string() } else { String::new() },
        preview: if email { s_at(data, "previewText").unwrap_or_default().to_string() } else { String::new() },
        blocks: if email { data.get("blocks").cloned().unwrap_or(json!([])) } else { json!([]) },
        editor: if email { s_at(data, "editor").unwrap_or("blocks").to_string() } else { "blocks".into() },
        whatsapp: if email { None } else { data.get("whatsapp").filter(|v| !v.is_null()).cloned() },
    }
}

/// `marketing.campaigns.create` (`createCampaign`) without a design: the new row back.
pub async fn campaigns_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let data = parse_in(zprog!("in_campaigns_create"), &i)?;
    no_design(&data)?;
    let seg = own_segment(ctx, &data).await?;
    let v = campaign_values(&data);
    let cols = returning_list(ctx, "marketing_campaign").await?;
    let design: Option<Value> = None;
    // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments; values are parameters
            r#"insert into "marketing_campaign" ("id", "store_id", "kind", "name", "segment_id", "subject", "preview_text", "blocks", "editor", "design", "whatsapp")
               values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning {cols}"#
        ),
        &[&ctx.scope.member.store_id, &s_at(&data, "kind"), &s_at(&data, "name"), &seg, &v.subject, &v.preview, &v.blocks, &v.editor, &design, &v.whatsapp],
    )
    .await?;
    let out = row_v(&row);
    record_change(ctx, "marketing.campaigns.create", &i, &out).await;
    Ok(out)
}

/// `marketing.campaigns.update` (`updateCampaign`) without a design: drafts only; null when gone.
pub async fn campaigns_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_campaigns_update"), &i)?;
    let id = uuid_at(&input, "id")?;
    let data = input.get("data").cloned().unwrap_or(Value::Null);
    no_design(&data)?;
    let current = query_opt_c(ctx, r#"select "status" from "marketing_campaign" where "marketing_campaign"."id" = $1"#, &[&id]).await?;
    let out = match current {
        None => V::Null,
        Some(c) => {
            let status: String = c.get(0);
            if status != "draft" {
                return Err(conflict(format!("A {status} campaign cannot be changed. Duplicate it to send again.")));
            }
            let seg = own_segment(ctx, &data).await?;
            let v = campaign_values(&data);
            let cols = returning_list(ctx, "marketing_campaign").await?;
            let design: Option<Value> = None;
            let at = now();
            // rust-api-ok: the column list is a fixed fragment
            let row = query_opt_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments; values are parameters
                    r#"update "marketing_campaign" set "name" = $1, "segment_id" = $2, "subject" = $3, "preview_text" = $4, "blocks" = $5, "editor" = $6, "design" = $7, "whatsapp" = $8, "updated_at" = $9
                       where "marketing_campaign"."id" = $10 returning {cols}"#
                ),
                &[&s_at(&data, "name"), &seg, &v.subject, &v.preview, &v.blocks, &v.editor, &design, &v.whatsapp, &at, &id],
            )
            .await?;
            row.map(|r| row_v(&r)).unwrap_or(V::Null)
        }
    };
    record_change(ctx, "marketing.campaigns.update", &i, &out).await;
    Ok(out)
}

/// `"${copyOf} ${name}".slice(0, 120)` (UTF-16 units); a cut through a surrogate pair hands back.
fn copy_name(prefix: &str, name: &str) -> R<String> {
    let full = format!("{prefix} {name}");
    let units: Vec<u16> = full.encode_utf16().collect();
    if units.len() <= 120 {
        return Ok(full);
    }
    String::from_utf16(&units[..120]).map_err(|_| back("copy name cut inside a character"))
}

/// `marketing.campaigns.duplicate` (`duplicateCampaign`): a new draft with the same content.
pub async fn campaigns_duplicate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_campaigns_duplicate"), &i)?;
    let id = uuid_at(&input, "id")?;
    let prefix = s_at(&input, "prefix").unwrap_or("Copy of").to_string();
    let src = query_opt_c(
        ctx,
        r#"select "kind", "name", "segment_id", "subject", "preview_text", "blocks", "editor", "design", "whatsapp" from "marketing_campaign" where "marketing_campaign"."id" = $1"#,
        &[&id],
    )
    .await?;
    let out = match src {
        None => V::Null,
        Some(c) => {
            let name = copy_name(&prefix, &c.get::<_, String>(1))?;
            let kind: String = c.get(0);
            let seg: Option<Uuid> = c.get(2);
            let subject: String = c.get(3);
            let preview: String = c.get(4);
            // Read and written back as JSON, as TS does (jsonb numbers come back in JS form).
            let blocks: Value = c.get(5);
            let editor: String = c.get(6);
            let design: Option<Value> = c.get(7);
            let whatsapp: Option<Value> = c.get(8);
            let cols = returning_list(ctx, "marketing_campaign").await?;
            // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
            let row = query_one_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments; values are parameters
                    r#"insert into "marketing_campaign" ("id", "store_id", "kind", "name", "segment_id", "subject", "preview_text", "blocks", "editor", "design", "whatsapp")
                       values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning {cols}"#
                ),
                &[&ctx.scope.member.store_id, &kind, &name, &seg, &subject, &preview, &blocks, &editor, &design, &whatsapp],
            )
            .await?;
            row_v(&row)
        }
    };
    record_change(ctx, "marketing.campaigns.duplicate", &i, &out).await;
    Ok(out)
}

/// `marketing.emailTemplates.update` (`updateEmailTemplate`) renaming only: `{ id, name }` or null.
pub async fn email_templates_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_email_templates_update"), &i)?;
    let id = uuid_at(&input, "id")?;
    if input.get("design").is_some() {
        return Err(back("email template design (MJML compile stays in TS)"));
    }
    let name: Option<&str> = s_at(&input, "name").filter(|s| !s.is_empty());
    let at = now();
    let row = query_opt_c(
        ctx,
        r#"update "marketing_email_template" set "name" = coalesce($1, "marketing_email_template"."name"), "updated_at" = $2 where "marketing_email_template"."id" = $3 returning "id"::text, "name""#,
        &[&name, &at, &id],
    )
    .await?;
    let out = match row {
        Some(r) => V::obj().set("id", r.get::<_, String>(0)).set("name", r.get::<_, String>(1)).build(),
        None => V::Null,
    };
    record_change(ctx, "marketing.emailTemplates.update", &i, &out).await;
    Ok(out)
}

// ---- Autopilot --------------------------------------------------------------------------------

/// `autopilotState`: `store.preferences.growthAutopilot` parsed, the defaults when it does not.
pub(super) async fn autopilot_state(ctx: &Ctx<'_>) -> R<Value> {
    let row = query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let prefs: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let raw = match prefs.get("growthAutopilot") {
        Some(v) if prefs.is_object() && !v.is_null() => v.clone(),
        _ => json!({}),
    };
    parse_or(zprog!("autopilot_state"), &raw, &json!({})).map_err(back)
}

/// `saveAutopilotState`: validated, then `jsonb_set` into the preferences.
pub(super) async fn save_autopilot_state(ctx: &Ctx<'_>, next: &Value) -> R<()> {
    let state = safe_parse(zprog!("autopilot_state"), next).map_err(back)?.ok_or_else(|| back("autopilot state does not parse (TS throws)"))?;
    exec_c(
        ctx,
        r#"update "store" set "preferences" = jsonb_set(coalesce("store"."preferences", '{}'::jsonb), '{growthAutopilot}', $1::jsonb, true) where "store"."id" = $2"#,
        &[&state, &ctx.scope.member.store_id],
    )
    .await?;
    Ok(())
}

/// `marketing.autopilot.saveSettings` (`saveAutopilotSettings`): the view back.
pub async fn autopilot_save_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let settings = parse_in(zprog!("in_autopilot_save_settings"), &i)?;
    let mut state = autopilot_state(ctx).await?;
    let Some(o) = state.as_object_mut() else { return Err(back("autopilot state")) };
    o.insert("settings".into(), settings);
    save_autopilot_state(ctx, &state).await?;
    let out = super::kit_batch3::autopilot_get(ctx, In::new(Value::Null)).await?;
    record_change(ctx, "marketing.autopilot.saveSettings", &i, &out).await;
    Ok(out)
}

/// `marketing.autopilot.dismiss` (`dismissAutopilotProposal`): the draft campaign deleted unless
/// it is sending or sent, the proposal marked dismissed, the view back.
pub async fn autopilot_dismiss(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_autopilot_dismiss"), &i)?;
    let pid = s_at(&input, "id").unwrap_or_default().to_string();
    let mut state = autopilot_state(ctx).await?;
    let proposals = state.get("proposals").and_then(Value::as_array).cloned().unwrap_or_default();
    let Some(p) = proposals.iter().find(|x| s_at(x, "id") == Some(pid.as_str())) else {
        return Err(err("NOT_FOUND", 404, "This proposal is no longer there."));
    };
    if s_at(p, "status") != Some("proposed") {
        return Err(conflict("This proposal was already handled."));
    }
    if let Some(cid) = s_at(p, "campaignId") {
        let cid: Uuid = cid.parse().map_err(|_| back("campaign id"))?;
        let c = query_opt_c(ctx, r#"select "status" from "marketing_campaign" where "marketing_campaign"."id" = $1"#, &[&cid]).await?;
        if let Some(c) = c {
            let status: String = c.get(0);
            if status != "sending" && status != "sent" {
                exec_c(ctx, r#"delete from "marketing_campaign" where "marketing_campaign"."id" = $1"#, &[&cid]).await?;
            }
        }
    }
    let next: Vec<Value> = proposals
        .into_iter()
        .map(|mut x| {
            if s_at(&x, "id") == Some(pid.as_str()) {
                if let Some(o) = x.as_object_mut() {
                    o.insert("status".into(), json!("dismissed"));
                }
            }
            x
        })
        .collect();
    if let Some(o) = state.as_object_mut() {
        o.insert("proposals".into(), Value::Array(next));
    }
    save_autopilot_state(ctx, &state).await?;
    let out = super::kit_batch3::autopilot_get(ctx, In::new(Value::Null)).await?;
    record_change(ctx, "marketing.autopilot.dismiss", &i, &out).await;
    Ok(out)
}

// ---- Automations app --------------------------------------------------------------------------

fn wf_not_found(msg: &str) -> Out {
    err("NOT_FOUND", 404, msg)
}

async fn workflow_detail(ctx: &Ctx<'_>, id: &Uuid) -> R<V> {
    match super::kit_batch5::automation_get(ctx, id_in(id)).await? {
        V::Null => Err(wf_not_found("Workflow not found")),
        v => Ok(v),
    }
}

/// `growthNeeds`: a Growth workflow also needs a marketing grant; only an owner is sure to hold
/// it here, so anyone else hands back (TS checks the grant and its approval tick).
async fn growth_guard(ctx: &Ctx<'_>, id: &Uuid) -> R<()> {
    if ctx.scope.is_owner {
        return Ok(());
    }
    let row = query_opt_c(ctx, r#"select "origin" from "automation_workflow" where "automation_workflow"."id" = $1"#, &[id]).await?;
    if row.is_some_and(|r| r.get::<_, String>(0) == "growth") {
        return Err(back("growth workflow: also needs a marketing grant (TS checks)"));
    }
    Ok(())
}

/// `automations.create` (`createWorkflow`): an Off workflow from a built-in template or a trigger.
pub async fn automations_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_automations_create"), &i)?;
    let given: Option<String> = s_at(&input, "name").map(str::to_string);
    let (def, name, template): (Value, String, Option<String>) = match s_at(&input, "templateId") {
        Some(tid) => {
            let Some(def) = konst!("automation_templates").get(tid).cloned() else {
                return Err(wf_not_found("Unknown template"));
            };
            let words = tid.replace('-', " ");
            let mut cs = words.chars();
            let fallback = match cs.next() {
                Some(c) if c.is_ascii() => c.to_ascii_uppercase().to_string() + cs.as_str(),
                Some(_) => return Err(back("template id starts with non-ASCII")),
                None => String::new(),
            };
            (def, given.unwrap_or(fallback), Some(tid.to_string()))
        }
        None => {
            let trigger = s_at(&input, "triggerType").unwrap_or("manual.order");
            let def = json!({ "schemaVersion": 1, "trigger": { "type": trigger, "config": {} }, "start": null, "nodes": {}, "settings": {} });
            (def, given.unwrap_or_else(|| "Untitled workflow".into()), None)
        }
    };
    let trigger = def.get("trigger").and_then(|t| t.get("type")).and_then(Value::as_str).ok_or_else(|| back("template trigger"))?.to_string();
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments; values are parameters
            r#"insert into "automation_workflow" ("id", "store_id", "name", "status", "origin", "template_id", "trigger_type", "draft_definition", "created_by")
               values ({NEW_ID_SQL}, $1, $2, 'off', 'automations', $3, $4, $5, $6) returning "id""#
        ),
        &[&ctx.scope.member.store_id, &name, &template, &trigger, &def, &ctx.session.user_id],
    )
    .await?;
    let id: Uuid = row.get(0);
    let out = workflow_detail(ctx, &id).await?;
    record_change(ctx, "automations.create", &i, &out).await;
    Ok(out)
}

/// `automations.update` (`updateWorkflow`): name, description or draft; the detail back.
pub async fn automations_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_automations_update"), &i)?;
    let id = uuid_at(&input, "id")?;
    growth_guard(ctx, &id).await?;
    let found = query_opt_c(ctx, r#"select "id" from "automation_workflow" where "automation_workflow"."id" = $1"#, &[&id]).await?;
    if found.is_none() {
        return Err(wf_not_found("Workflow not found"));
    }
    let name = s_at(&input, "name");
    let description = s_at(&input, "description");
    let draft = input.get("draft");
    let at = now();
    exec_c(
        ctx,
        r#"update "automation_workflow" set "name" = coalesce($1, "automation_workflow"."name"), "description" = coalesce($2, "automation_workflow"."description"),
           "draft_definition" = case when $3::bool then $4::jsonb else "automation_workflow"."draft_definition" end, "updated_at" = $5 where "automation_workflow"."id" = $6"#,
        &[&name, &description, &draft.is_some(), &draft, &at, &id],
    )
    .await?;
    let out = workflow_detail(ctx, &id).await?;
    record_change(ctx, "automations.update", &i, &out).await;
    Ok(out)
}

/// `automations.restoreVersion` (`restoreVersion`): a version copied back into the draft.
pub async fn automations_restore_version(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_automations_restore_version"), &i)?;
    let id = uuid_at(&input, "id")?;
    let version = uuid_at(&input, "versionId")?;
    growth_guard(ctx, &id).await?;
    let v = query_opt_c(
        ctx,
        r#"select "definition" from "automation_version" where ("automation_version"."id" = $1 and "automation_version"."workflow_id" = $2)"#,
        &[&version, &id],
    )
    .await?;
    let Some(v) = v else { return Err(wf_not_found("Version not found")) };
    let def: Value = v.get(0);
    let at = now();
    exec_c(ctx, r#"update "automation_workflow" set "draft_definition" = $1, "updated_at" = $2 where "automation_workflow"."id" = $3"#, &[&def, &at, &id]).await?;
    let out = workflow_detail(ctx, &id).await?;
    record_change(ctx, "automations.restoreVersion", &i, &out).await;
    Ok(out)
}

/// `automations.duplicate` (`duplicateWorkflow`): a new Off draft from the source's definition.
pub async fn automations_duplicate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_automations_id"), &i)?;
    let id = uuid_at(&input, "id")?;
    let source = workflow_detail(ctx, &id).await?;
    let name = format!("{} (copy)", field_str(&source, "name").unwrap_or_default());
    let description = field_str(&source, "description").unwrap_or_default();
    let template = field_str(&source, "templateId");
    let def = match field(&source, "definition") {
        Some(V::J(d)) => d.clone(),
        _ => return Err(back("workflow definition")),
    };
    let trigger = def.get("trigger").and_then(|t| t.get("type")).and_then(Value::as_str).ok_or_else(|| back("workflow trigger"))?.to_string();
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments; values are parameters
            r#"insert into "automation_workflow" ("id", "store_id", "name", "description", "status", "origin", "template_id", "trigger_type", "draft_definition", "created_by")
               values ({NEW_ID_SQL}, $1, $2, $3, 'off', 'automations', $4, $5, $6, $7) returning "id""#
        ),
        &[&ctx.scope.member.store_id, &name, &description, &template, &trigger, &def, &ctx.session.user_id],
    )
    .await?;
    let new_id: Uuid = row.get(0);
    let out = workflow_detail(ctx, &new_id).await?;
    record_change(ctx, "automations.duplicate", &i, &out).await;
    Ok(out)
}
