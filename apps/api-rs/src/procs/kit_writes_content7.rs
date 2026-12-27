//! Content writes, round 7: the Automations writes that queue a step job on BullMQ
//! (`automations.runs.retry`, `automations.approvals.decide`), through [`super::bull_writer`].
//!
//! Each hands back before writing when no queue is configured (TS always has one), and reads
//! everything that could hand back (the run detail, the approvals list) before the first write.
//! The job is added after the rows change, inside the request, like TS's `enqueue`; a failed add
//! is logged and never fails the call (the tick re-enqueues anything due).
//!
//! `automations.runNow` stays on TS: it starts runs through `startRuns` (live definition,
//! dedupe keys, plan and permission checks of every step) that api-rs does not have.
use super::kit_writes_a::{back, now, parse_in, uuid_at};
use super::writes::record_change;
use super::{exec_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::json;

fn no_queue() -> Out {
    back("no BullMQ queue configured (TS queues the step job)")
}

/// `automations.runs.retry` (`retryRun` + `enqueue` + `getRun`): a failed run is queued again
/// from its failed step; answers the run's detail.
pub async fn runs_retry(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c7_run_retry"), &i)?;
    let id = uuid_at(&p, "id")?;
    if !super::bull_writer::configured() {
        return Err(no_queue());
    }
    let Some(r) = query_opt_c(ctx, r#"select "status" from "automation_run" where "automation_run"."id" = $1"#, &[&id]).await? else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Run not found")));
    };
    let status: String = r.get(0);
    if status != "failed" {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Only failed runs can be retried")));
    }
    let detail_in = || In::new(json!({ "id": id.to_string() }));
    // The detail is read (and could hand back) before anything changes.
    super::kit_batch10::automation_run_get(ctx, detail_in()).await?;
    let at = now();
    exec_c(
        ctx,
        r#"update "automation_run" set "status" = 'queued', "next_at" = $1, "error" = null, "finished_at" = null where "automation_run"."id" = $2"#,
        &[&at, &id],
    )
    .await?;
    super::bull_writer::enqueue_run_step(&ctx.scope.member.store_id.to_string(), &id.to_string(), at.timestamp_millis()).await;
    let out = match super::kit_batch10::automation_run_get(ctx, detail_in()).await? {
        V::Null => return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Run not found"))),
        v => v,
    };
    record_change(ctx, "automations.runs.retry", &i, &out).await;
    Ok(out)
}

/// The `stepRunId` and `canDecide` of one `automations.approvals.list` item.
fn item_of<'a>(items: &'a V, step: &str) -> Option<(&'a V, bool)> {
    let V::A(list) = items else { return None };
    list.iter().find_map(|it| {
        let V::O(fields) = it else { return None };
        let id = fields.iter().find(|(k, _)| k == "stepRunId").map(|(_, v)| v);
        if !matches!(id, Some(V::S(s)) if s == step) {
            return None;
        }
        let can = matches!(fields.iter().find(|(k, _)| k == "canDecide").map(|(_, v)| v), Some(V::Bool(true)));
        Some((it, can))
    })
}

/// `automations.approvals.decide` (`decideApproval` + `enqueue`): approve (the step runs) or
/// decline (it is cancelled); either way the run is queued now. Answers the approval item as
/// the list showed it before the decision.
pub async fn approvals_decide(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = parse_in(zprog!("in_c7_approval_decide"), &i)?;
    let step = uuid_at(&p, "stepRunId")?;
    let approve = p.get("approve").and_then(|v| v.as_bool()).ok_or_else(|| back("approve is not a boolean"))?;
    if !super::bull_writer::configured() {
        return Err(no_queue());
    }
    let row = query_opt_c(
        ctx,
        r#"select s."status", r."id" from "automation_step_run" s inner join "automation_run" r on r."id" = s."run_id" where s."id" = $1"#,
        &[&step],
    )
    .await?;
    let run_id: uuid::Uuid = match row {
        Some(r) if r.get::<_, String>(0) == "awaiting_approval" => r.get(1),
        _ => return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Nothing is waiting for approval here"))),
    };
    let items = super::kit_batch11::automation_approvals_list(ctx, In::new(json!({}))).await?;
    let item = match item_of(&items, &step.to_string()) {
        Some((it, true)) => it.clone(),
        _ => return Err(Out::Err(RpcError::new("FORBIDDEN", 403, "Your role cannot approve this step"))),
    };
    let at = now();
    let by = ctx.session.user_id.clone();
    if approve {
        exec_c(
            ctx,
            r#"update "automation_step_run" set "status" = 'running', "decided_by" = $1, "decided_at" = $2 where "automation_step_run"."id" = $3"#,
            &[&by, &at, &step],
        )
        .await?;
    } else {
        exec_c(
            ctx,
            r#"update "automation_step_run" set "status" = 'cancelled', "error" = 'approval_declined', "decided_by" = $1, "decided_at" = $2, "finished_at" = $2 where "automation_step_run"."id" = $3"#,
            &[&by, &at, &step],
        )
        .await?;
    }
    exec_c(ctx, r#"update "automation_run" set "status" = 'queued', "next_at" = $1 where "automation_run"."id" = $2"#, &[&at, &run_id]).await?;
    super::bull_writer::enqueue_run_step(&ctx.scope.member.store_id.to_string(), &run_id.to_string(), at.timestamp_millis()).await;
    record_change(ctx, "automations.approvals.decide", &i, &item).await;
    Ok(item)
}
