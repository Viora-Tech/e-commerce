//! Content writes, round 8 (held-back calls): campaign schedule and cancel, Growth autopilot
//! approve, theme publish, and forgetting a theme's picture.
//!
//! None of these sends anything or calls an outside service in TS: scheduling only marks the
//! campaign (the worker's tick sends it), and the theme screenshot job TS asks for is refused by
//! BullMQ (job id `theme-shot:<id>`, see `kit_writes_content6::templates_commit`), so none is
//! queued here either.
//!
//! Hand-backs: an autopilot proposal for cart reminders (it creates or switches on an
//! automation), an approve that would create the proposal's discount code, a picture upload
//! (`image` set: storage), and stored campaign content of a shape TS would trip over.
use super::kit_writes_a::{back, now, parse_in, s_at, uuid_at};
use super::kit_writes_content1::{autopilot_state, conflict, err, save_autopilot_state};
use super::kit_writes_content3::{card, facts_of, js_space, secret_of, theme_row, THEME_COLS};
use super::writes::{record_change, returning_list, row_v};
use super::zparse::safe_parse;
use super::{exec_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use uuid::Uuid;

// ---- Campaigns: schedule and cancel (core marketing/campaigns.ts) ------------------------------

fn js_blank(s: &str) -> bool {
    s.trim_matches(js_space).is_empty()
}

/// `parseEmailBlocks(raw).length`: the blocks EmailBlockSchema accepts.
fn email_block_count(raw: &Value) -> R<usize> {
    let Some(list) = raw.as_array() else { return Ok(0) };
    let mut n = 0;
    for b in list {
        if safe_parse(zprog!("c8_email_block"), b).map_err(back)?.is_some() {
            n += 1;
        }
    }
    Ok(n)
}

/// `campaignProblems`: what keeps a draft from being scheduled, in TS's order.
fn campaign_problems(kind: &str, subject: &str, blocks: &Value, editor: &str, design: &Value, whatsapp: &Value, variable_count: Option<i64>) -> R<Vec<&'static str>> {
    let mut out = Vec::new();
    if kind == "email" {
        if js_blank(subject) {
            out.push("subject");
        }
        let empty = if editor == "visual" {
            match design {
                Value::Null => true,
                Value::Object(d) => {
                    let (Some(Value::String(html)), Some(Value::String(mjml))) = (d.get("html"), d.get("mjml")) else {
                        return Err(back("stored design without html and mjml text"));
                    };
                    js_blank(html) && js_blank(mjml)
                }
                _ => return Err(back("stored design not an object")),
            }
        } else {
            email_block_count(blocks)? == 0
        };
        if empty {
            out.push("content");
        }
        return Ok(out);
    }
    let w = match whatsapp {
        Value::Null => return Ok(vec!["template"]),
        Value::Object(w) => w,
        _ => return Err(back("stored whatsapp ref not an object")),
    };
    let Some(Value::Array(vars)) = w.get("variables") else { return Err(back("stored whatsapp variables not a list")) };
    let want = match variable_count {
        Some(n) => n.max(0) as usize,
        None => vars.len(),
    };
    let mut filled = 0;
    for v in vars.iter().take(want) {
        let Value::String(s) = v else { return Err(back("stored whatsapp variable not text")) };
        if !js_blank(s) {
            filled += 1;
        }
    }
    if filled < want {
        out.push("variables");
    }
    Ok(out)
}

fn locked(status: &str) -> String {
    format!("A {status} campaign cannot be changed. Duplicate it to send again.")
}

/// `scheduleCampaign`: `Ok(None)` when the campaign is gone, `Err(message)` for TS's
/// `CampaignLocked` / `CampaignNotReady` (both 409 to the caller), else the updated row.
async fn schedule_campaign(ctx: &Ctx<'_>, id: &Uuid, at: Option<DateTime<Utc>>, variable_count: Option<i64>) -> R<Result<Option<V>, String>> {
    let Some(c) = query_opt_c(
        ctx,
        r#"select "status", "kind", "subject", "blocks", "editor", "design", "whatsapp" from "marketing_campaign" where "marketing_campaign"."id" = $1"#,
        &[id],
    )
    .await?
    else {
        return Ok(Ok(None));
    };
    let status: String = c.get(0);
    if status != "draft" {
        return Ok(Err(locked(&status)));
    }
    let kind: String = c.get(1);
    let subject: String = c.get(2);
    let blocks: Value = c.get::<_, Option<Value>>(3).unwrap_or(Value::Null);
    let editor: String = c.get(4);
    let design: Value = c.get::<_, Option<Value>>(5).unwrap_or(Value::Null);
    let whatsapp: Value = c.get::<_, Option<Value>>(6).unwrap_or(Value::Null);
    let problems = campaign_problems(&kind, &subject, &blocks, &editor, &design, &whatsapp, variable_count)?;
    if !problems.is_empty() {
        return Ok(Err(format!("The campaign is not ready: {}", problems.join(", "))));
    }
    let t = now();
    let when = match at {
        Some(a) if a > t => a,
        _ => t,
    };
    let cols = returning_list(ctx, "marketing_campaign").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: the column list is a fixed fragment
        &format!(r#"update "marketing_campaign" set "status" = 'scheduled', "scheduled_at" = $1, "updated_at" = $2 where "marketing_campaign"."id" = $3 returning {cols}"#),
        &[&when, &t, id],
    )
    .await?;
    Ok(Ok(row.map(|r| row_v(&r))))
}

/// `new Date(iso)`: the instant, to the millisecond (JS drops finer digits).
fn js_date(s: &str) -> R<DateTime<Utc>> {
    let d = DateTime::parse_from_rfc3339(s).map_err(|_| back("date TS parses but chrono does not"))?;
    DateTime::from_timestamp_millis(d.timestamp_millis()).ok_or_else(|| back("date out of range"))
}

/// `marketing.campaigns.schedule`: send now (no `at`) or at a time; null when the campaign is gone.
pub async fn campaigns_schedule(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c8_campaign_schedule"), &i)?;
    let id = uuid_at(&p, "id")?;
    let at = match s_at(&p, "at") {
        Some(s) => Some(js_date(s)?),
        None => None,
    };
    let variable_count = match p.get("variableCount") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_i64().ok_or_else(|| back("variableCount"))?),
    };
    let out = match schedule_campaign(ctx, &id, at, variable_count).await? {
        Ok(row) => row.unwrap_or(V::Null),
        Err(msg) => return Err(conflict(msg)),
    };
    record_change(ctx, "marketing.campaigns.schedule", &i, &out).await;
    Ok(out)
}

/// `marketing.campaigns.cancel` (`cancelCampaign`): a scheduled campaign back to draft, or one
/// mid-send stopped (its queued messages skipped). Null when the campaign is gone.
pub async fn campaigns_cancel(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c8_campaign_cancel"), &i)?;
    let id = uuid_at(&p, "id")?;
    let current = query_opt_c(ctx, r#"select "status" from "marketing_campaign" where "marketing_campaign"."id" = $1"#, &[&id]).await?;
    let out = match current {
        None => V::Null,
        Some(c) => {
            let status: String = c.get(0);
            let cols = returning_list(ctx, "marketing_campaign").await?;
            let row = if status == "scheduled" {
                query_opt_c(
                    ctx,
                    // rust-api-ok: the column list is a fixed fragment
                    &format!(r#"update "marketing_campaign" set "status" = 'draft', "scheduled_at" = null, "updated_at" = $1 where "marketing_campaign"."id" = $2 returning {cols}"#),
                    &[&now(), &id],
                )
                .await?
            } else if status == "sending" {
                exec_c(
                    ctx,
                    r#"update "marketing_message" set "status" = 'skipped', "error" = 'campaign cancelled' where ("marketing_message"."campaign_id" = $1 and "marketing_message"."status" = 'queued')"#,
                    &[&id],
                )
                .await?;
                let t = now();
                query_opt_c(
                    ctx,
                    // rust-api-ok: the column list is a fixed fragment
                    &format!(r#"update "marketing_campaign" set "status" = 'cancelled', "finished_at" = $1, "updated_at" = $2 where "marketing_campaign"."id" = $3 returning {cols}"#),
                    &[&t, &t, &id],
                )
                .await?
            } else {
                return Err(conflict(locked(&status)));
            };
            row.map(|r| row_v(&r)).unwrap_or(V::Null)
        }
    };
    record_change(ctx, "marketing.campaigns.cancel", &i, &out).await;
    Ok(out)
}

// ---- Growth autopilot: approve (api growth-autopilot.service.ts) ------------------------------

/// `marketing.autopilot.approve` (`approveAutopilotProposal`) for a campaign proposal whose draft
/// needs no new discount code: the draft is scheduled for its send time, the proposal marked
/// scheduled, the view back.
pub async fn autopilot_approve(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_c8_autopilot_approve"), &i)?;
    let pid = s_at(&input, "id").unwrap_or_default().to_string();
    let mut state = autopilot_state(ctx).await?;
    let proposals = state.get("proposals").and_then(Value::as_array).cloned().unwrap_or_default();
    let Some(p) = proposals.iter().find(|x| s_at(x, "id") == Some(pid.as_str())).cloned() else {
        return Err(err("NOT_FOUND", 404, "This proposal is no longer there."));
    };
    if s_at(&p, "status") != Some("proposed") {
        return Err(conflict("This proposal was already handled."));
    }
    if s_at(&p, "kind") == Some("automation") {
        return Err(back("autopilot cart reminders (creates or switches on an automation)"));
    }
    let Some(cid) = s_at(&p, "campaignId").map(str::to_string) else {
        return Err(err("NOT_FOUND", 404, "Campaign missing"));
    };
    let cid: Uuid = cid.parse().map_err(|_| back("campaign id not a uuid"))?;
    // addDiscount: a code is created (hand back) unless the cap is 0 or the draft already has one.
    let percent = p.get("discountPercent").and_then(Value::as_f64).ok_or_else(|| back("discountPercent"))?;
    let cap = state.pointer("/settings/maxDiscountPercent").and_then(Value::as_f64).ok_or_else(|| back("maxDiscountPercent"))?;
    if percent.min(cap) > 0.0 {
        if let Some(c) = query_opt_c(ctx, r#"select "blocks" from "marketing_campaign" where "marketing_campaign"."id" = $1"#, &[&cid]).await? {
            let blocks: Value = c.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
            let mut has = false;
            for b in blocks.as_array().map(Vec::as_slice).unwrap_or_default() {
                if let Some(v) = safe_parse(zprog!("c8_email_block"), b).map_err(back)? {
                    has |= s_at(&v, "type") == Some("discount");
                }
            }
            if !has {
                return Err(back("autopilot approve creates the proposal's discount code"));
            }
        }
    }
    let send_at = s_at(&p, "sendAt").ok_or_else(|| back("sendAt"))?;
    let at = js_date(send_at)?;
    match schedule_campaign(ctx, &cid, Some(at), None).await? {
        Ok(Some(_)) => {}
        Ok(None) => return Err(err("NOT_FOUND", 404, "The draft campaign was deleted.")),
        Err(msg) => return Err(conflict(msg)),
    }
    let next: Vec<Value> = proposals
        .into_iter()
        .map(|mut x| {
            if s_at(&x, "id") == Some(pid.as_str()) {
                if let Some(o) = x.as_object_mut() {
                    o.insert("status".into(), json!("scheduled"));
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
    record_change(ctx, "marketing.autopilot.approve", &i, &out).await;
    Ok(out)
}

// ---- Themes: publish and the picture -----------------------------------------------------------

/// `themes.publish` (`publishTheme` + `snapshotTheme` + `presentOne`): the theme goes live, the
/// previous live theme back to the library, a `publish` version taken unless it was live already.
pub async fn themes_publish(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c8_theme_publish"), &i)?;
    let id = uuid_at(&p, "id")?;
    let secret = secret_of(ctx)?;
    let current = theme_row(ctx, &p, &id).await?;
    let role: String = current.get(2);
    let row = if role == "main" {
        current
    } else {
        exec_c(ctx, r#"update "theme" set "role" = 'unpublished' where ("theme"."role" = 'main' and "theme"."id" <> $1)"#, &[&id]).await?;
        let row = query_one_c(
            ctx,
            // rust-api-ok: THEME_COLS is a fixed column list
            &format!(r#"update "theme" set "role" = 'main', "published_at" = $1 where "theme"."id" = $2 returning {THEME_COLS}"#),
            &[&now(), &id],
        )
        .await?;
        let by = super::kit_writes_content3::saved_by(ctx);
        let by: Option<String> = if by.is_empty() { None } else { Some(by) };
        super::kit_writes_content6::snapshot_theme(ctx, &id, "publish", &by).await?;
        row
    };
    let facts = facts_of(ctx, &id).await?;
    let out = card(&row, &facts, secret, &ctx.scope.member.store_id)?;
    record_change(ctx, "themes.publish", &i, &out).await;
    Ok(out)
}

/// `themes.thumbnail` with `image: null` (`setThemeThumbnail(null)`): the stored picture is
/// forgotten. A picture to store (`image` set) goes to storage: hands back.
pub async fn themes_thumbnail(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c8_theme_thumbnail"), &i)?;
    let id = uuid_at(&p, "id")?;
    if let Some(image) = p.get("image").and_then(Value::as_str) {
        let url = super::kit_writes_content9::theme_thumbnail_upload(ctx, &id, image).await?;
        let out = V::obj().set("url", url).build();
        record_change(ctx, "themes.thumbnail", &i, &out).await;
        return Ok(out);
    }
    // rust-api-ok: THEME_COLS is a fixed column list
    let found = query_opt_c(ctx, &format!(r#"select {THEME_COLS} from "theme" where "theme"."id" = $1"#), &[&id]).await?;
    if found.is_none() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Theme not found")));
    }
    exec_c(ctx, r#"update "theme" set "thumbnail_url" = null where "theme"."id" = $1"#, &[&id]).await?;
    let out = V::obj().set("url", V::Null).build();
    record_change(ctx, "themes.thumbnail", &i, &out).await;
    Ok(out)
}
