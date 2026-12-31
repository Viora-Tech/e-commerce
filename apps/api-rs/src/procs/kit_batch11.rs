//! Kit batch 11 (bulk round, 26 Dec): the Automations app's catalogue, templates, usage and
//! approvals, and Loyalty insights' revenue series. The catalogue (built-in pieces, apps'
//! pieces and templates, plan limits) comes from TS itself: `consts/automations_catalogue.json`,
//! written by
//!   cd packages/api && bun --no-env-file ../../apps/api-rs/tools/consts.ts @commerce/core --eval "$(cat ../../apps/api-rs/tools/auto_eval.js)" automations_catalogue
//! Anything whose TS order is not fixed hands back.
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{konst, Ctx};
use serde_json::Value;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn cat() -> &'static Value {
    konst!("automations_catalogue")
}

/// `storePieces` + `pieceCatalogue`: triggers and actions this store can use, and the
/// installed apps (in the registry's order).
struct Pieces {
    app_installed: bool,
    installed_plugins: Vec<&'static Value>,
    triggers: Vec<&'static Value>,
    actions: Vec<&'static Value>,
}

async fn store_pieces(ctx: &Ctx<'_>) -> R<Pieces> {
    let installed = super::kit::installed(ctx).await?;
    let app_installed = installed.iter().any(|a| a == "automations");
    let plugins: Vec<&Value> = cat()["plugins"].as_array().into_iter().flatten().filter(|p| p["id"].as_str().is_some_and(|id| installed.iter().any(|a| a == id))).collect();
    let base = &cat()["builtin"][if app_installed { "on" } else { "off" }];
    let mut triggers: Vec<&Value> = base["triggers"].as_array().into_iter().flatten().collect();
    let mut actions: Vec<&Value> = base["actions"].as_array().into_iter().flatten().collect();
    if app_installed {
        for p in &plugins {
            triggers.extend(p["triggers"].as_array().into_iter().flatten());
            actions.extend(p["actions"].as_array().into_iter().flatten());
        }
    }
    Ok(Pieces { app_installed, installed_plugins: plugins, triggers, actions })
}

impl Pieces {
    /// `catalogue.action(id)`: a Map, so the last piece with the id wins.
    fn action(&self, id: &str) -> Option<&'static Value> {
        self.actions.iter().rev().find(|a| a["id"] == id).copied()
    }
    fn trigger(&self, id: &str) -> Option<&'static Value> {
        self.triggers.iter().rev().find(|a| a["id"] == id).copied()
    }
}

/// `automations.catalogue` (`catalogueView`).
pub async fn automations_catalogue(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let p = store_pieces(ctx).await?;
    Ok(V::obj()
        .set("triggers", V::A(p.triggers.iter().map(|t| V::J((*t).clone())).collect()))
        .set("actions", V::A(p.actions.iter().map(|t| V::J((*t).clone())).collect()))
        .set("fields", V::J(cat()["fields"].clone()))
        .set("pluginFields", V::J(cat()["pluginFields"].clone()))
        .build())
}

/// `automations.templates` (`templateViews`): built-in ones (available when every piece is
/// here), then installed apps' templates.
pub async fn automations_templates(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let p = store_pieces(ctx).await?;
    let mut out = Vec::new();
    for t in cat()["templates"].as_array().into_iter().flatten() {
        let trig = t["triggerType"].as_str().unwrap_or("");
        let available = p.trigger(trig).is_some() && t["actionIds"].as_array().into_iter().flatten().all(|a| a.as_str().is_some_and(|a| p.action(a).is_some()));
        out.push(
            V::obj()
                .set("id", V::J(t["id"].clone()))
                .set("nameKey", V::J(t["nameKey"].clone()))
                .set("descriptionKey", V::J(t["descriptionKey"].clone()))
                .set("name", V::Null)
                .set("description", V::Null)
                .set("category", V::J(t["category"].clone()))
                .set("triggerType", trig)
                .set("pluginId", V::Null)
                .set("available", available)
                .build(),
        );
    }
    for pl in &p.installed_plugins {
        out.extend(pl["templates"].as_array().into_iter().flatten().map(|t| V::J(t.clone())));
    }
    Ok(V::A(out))
}

/// `automations.usage` (`automationUsage`): this month's runs and switched-on workflows against
/// the plan (a missing plan row is made first, like `ensureStorePlan`).
pub async fn automations_usage(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let sid = ctx.scope.member.store_id;
    super::store_plan_row::ensure(ctx).await?;
    let plan: String = query_opt_c(ctx, r#"select "plan" from "store_plan" where "store_plan"."store_id" = $1"#, &[&sid])
        .await?
        .map(|r| r.get(0))
        .ok_or_else(|| hand_back("store_plan missing after ensureStorePlan (TS throws)"))?;
    let limits = &cat()["limits"][plan.as_str()];
    if !limits.is_object() {
        return Err(hand_back(format!("unknown plan {plan}")));
    }
    let month = super::kit_batch8::day_key_ist(chrono::Utc::now().timestamp_millis())[..7].to_string();
    let runs: i64 = query_opt_c(ctx, r#"select "runs"::int8 from "automation_usage" where ("automation_usage"."store_id" = $1 and "automation_usage"."month" = $2)"#, &[&sid, &month]).await?.map(|r| r.get(0)).unwrap_or(0);
    let active: i64 = query_c(ctx, r#"select count(*)::int8 from "automation_workflow" where ("automation_workflow"."store_id" = $1 and "automation_workflow"."status" = 'on' and "automation_workflow"."origin" <> 'growth')"#, &[&sid]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    let p = store_pieces(ctx).await?;
    Ok(V::obj()
        .set("month", month)
        .set("runs", runs)
        .set("runsLimit", V::J(limits["runsPerMonth"].clone()))
        .set("activeWorkflows", active)
        .set("activeLimit", V::J(limits["activeWorkflows"].clone()))
        .set("connectors", V::J(limits["connectors"].clone()))
        .set("appInstalled", p.app_installed)
        .build())
}

/// `automations.approvals.list` (`listApprovals`): steps waiting for approval, oldest first.
pub async fn automation_approvals_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    // Columns 6 and 7 are the run's subject, as `subject_labels` reads them.
    // rust-api-ok: the store's waiting approvals (a handful)
    let rows = query_c(ctx, r#"select s."id"::text, r."id"::text, r."workflow_id"::text, w."name", s."action_id", s."summary", r."subject_type", r."subject_id"::text, to_char(s."started_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(s."approval_expires_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), s."started_at"::text from "automation_step_run" s inner join "automation_run" r on r."id" = s."run_id" inner join "automation_workflow" w on w."id" = r."workflow_id" where s."status" = 'awaiting_approval' order by s."started_at" asc"#, &[]).await?;
    super::kit_batch8::ties(&rows, 10, "approvals")?;
    let p = store_pieces(ctx).await?;
    let labels = super::kit_batch10::subject_labels(ctx, &rows).await?;
    let mut out = Vec::new();
    for r in &rows {
        let action: Option<String> = r.get(4);
        let can = match action.as_deref().filter(|a| !a.is_empty()).and_then(|a| p.action(a)) {
            Some(d) => ctx.scope.can(d["permission"].as_str().unwrap_or("")),
            None => ctx.scope.is_owner,
        };
        let sid: Option<String> = r.get(7);
        let label = match &sid {
            Some(s) if !s.is_empty() => labels.get(s).cloned().unwrap_or_else(|| "Deleted record".into()),
            _ => String::new(),
        };
        out.push(
            V::obj()
                .set("stepRunId", super::cell(r, 0))
                .set("runId", super::cell(r, 1))
                .set("workflowId", super::cell(r, 2))
                .set("workflowName", super::cell(r, 3))
                .set("actionId", action.unwrap_or_default())
                .set("summary", super::cell(r, 5))
                .set("subject", V::obj().set("type", super::cell(r, 6)).set("id", sid.map(V::S).unwrap_or(V::Null)).set("label", label).build())
                .set("requestedAt", super::cell(r, 8))
                .set("expiresAt", super::cell(r, 9))
                .set("canDecide", can)
                .build(),
        );
    }
    Ok(V::A(out))
}

/// `loyalty.insights.getRevenue` (`loyaltyRevenueSeries`): member revenue per store day and what
/// everyone else spent, over `[from, to)`.
pub async fn loyalty_revenue(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let from = super::kit_batch8::coerce_date(&i, "from")?;
    let to = super::kit_batch8::coerce_date(&i, "to")?;
    super::kit_batch3::loyalty_installed(ctx).await?;
    if to <= from {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "The end must be after the start")));
    }
    let sid = ctx.scope.member.store_id;
    // rust-api-ok: one row per day in the range plus the non-member row
    let rows = query_c(ctx, r#"select case when m.customer_id is null then null else to_char(o.placed_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') end as day, (m.customer_id is not null) as member, coalesce(sum(o.total_paise), 0)::bigint::float8 as revenue, count(*)::int8 as orders from "order" o left join loyalty_member m on m.customer_id = o.customer_id and m.joined_at <= o.placed_at where o.store_id = $1 and o.status not in ('draft', 'cancelled') and not o.is_test and o.placed_at >= $2 and o.placed_at < $3 group by 1, 2 order by 1"#, &[&sid, &from, &to]).await?;
    let mut days = Vec::new();
    let mut other_rev = 0f64;
    let mut other_orders = 0i64;
    for r in &rows {
        let day: Option<String> = r.get(0);
        let member: bool = r.get(1);
        let rev: f64 = r.get(2);
        let orders: i64 = r.get(3);
        match day {
            Some(d) if member => days.push(V::obj().set("day", d).set("memberRevenuePaise", V::F(rev)).set("memberOrders", orders).build()),
            _ => {
                other_rev += rev;
                other_orders += orders;
            }
        }
    }
    Ok(V::obj().set("days", V::A(days)).set("otherRevenuePaise", V::F(other_rev)).set("otherOrders", other_orders).build())
}
