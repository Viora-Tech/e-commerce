//! Staff invitations: `staff.invite` (packages/api/src/routers/staff.ts) and
//! `invitations.accept` (routers/invitations.ts + services/invitation.service.ts), with Better
//! Auth 1.7.14's organization plugin steps they call (`createInvitation`, `acceptInvitation`,
//! `setActiveOrganization`) done here on the same tables.
//!
//! - `staff.invite` is a store procedure (`can(STAFF_INVITE)`): it runs inside the store
//!   transaction `main.rs` opens (`procs::kit_routes_writes` routes it here and writes the
//!   activity row). TS writes Better Auth's invitation row on its own connection, so a later
//!   failure leaves it behind; here it is part of the one transaction.
//! - `invitations.accept` is a `protectedProcedure` (no store scope yet): `main.rs` `run()` sends
//!   it here before the store table. One transaction, in the order TS writes.
//!
//! Hands back to TS before writing: no platform email account (TS prints the link in dev),
//! a store with no `store_plan` row (TS creates it), Better Auth roles it does not know,
//! app/token sessions. Bad input gets oRPC's own "Input validation failed" with zod's issues.
use axum::http::HeaderMap;
use chrono::{Duration, Utc};
use serde_json::{json, Value};

use super::{mail, store};
use crate::procs::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{AppState, Ctx};

const MEMBERSHIP_LIMIT: i64 = 50;
const INVITATION_LIMIT: i64 = 100;
const INVITATION_EXPIRES_SECS: i64 = 172_800;

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn fb(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// `planStaffLimit`: `PLANS[plan].staff` (packages/core/src/billing/plans.ts).
fn plan_staff(plan: &str) -> Option<i64> {
    match plan {
        "starter" => Some(1),
        "growth" => Some(3),
        "pro" => Some(10),
        "scale" => Some(25),
        _ => None,
    }
}

/// `staff.invite`: `{ id, email, emailSent }`.
pub async fn staff_invite(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    // `z.object({ email: z.email(), roleId: z.uuid() })`: oRPC's "Input validation failed".
    let raw = i.raw();
    let mut issues = Vec::new();
    for (key, ok, format, pattern, message) in [
        ("email", raw.get("email").and_then(|v| v.as_str()).map(super::routes::plain_email), "email", super::routes::ZOD_EMAIL, "Invalid email address"),
        ("roleId", raw.get("roleId").and_then(|v| v.as_str()).map(super::routes::zod_uuid), "uuid", super::routes::ZOD_UUID, "Invalid UUID"),
    ] {
        match ok {
            Some(true) => {}
            Some(false) => issues.push(json!({ "origin": "string", "code": "invalid_format", "format": format, "pattern": format!("/{pattern}/"), "path": [key], "message": message })),
            None => issues.push(json!({
                "expected": "string", "code": "invalid_type", "path": [key],
                "message": format!("Invalid input: expected string, received {}", super::routes::js_type(raw.get(key))),
            })),
        }
    }
    if !issues.is_empty() {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "Input validation failed").with_data(json!({ "issues": issues }))));
    }
    let email = raw.get("email").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let role_id = raw.get("roleId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    if ctx.session.session_id.starts_with("mobile:") {
        return Err(fb("app session: Better Auth reads the cookie session (TS)"));
    }
    let Some(platform) = mail::platform() else { return Err(fb("no platform email sender (TS prints the link in dev)")) };
    let Some(cfg) = super::config() else { return Err(fb("auth config missing")) };
    let sid = ctx.scope.member.store_id;
    let rid: uuid::Uuid = role_id.parse().map_err(|_| fb("input: roleId"))?;

    // storeRoles → the target role and its (sanitised) grants.
    let Some(role) = query_opt_c(ctx, r#"select "name", "slug" from "role" where "role"."store_id" = $1 and "role"."id" = $2"#, &[&sid, &rid]).await? else {
        return Err(bad("Role not found"));
    };
    let (role_name, role_slug): (String, String) = (role.get(0), role.get(1));
    if role_slug == "owner" {
        return Err(bad("Invite as administrator, then hand over"));
    }
    // assertCanOffer
    if !ctx.scope.is_owner {
        let grants: Vec<String> = query_c(ctx, r#"select "permission" from "role_permission" where "role_permission"."role_id" = $1 limit 1000"#, &[&rid])
            .await?
            .iter()
            .map(|r| r.get(0))
            .collect();
        let beyond = crate::scope::ALL_PERMISSIONS.iter().any(|p| grants.iter().any(|g| g == p) && !ctx.scope.permissions.iter().any(|x| x == p));
        if beyond {
            return Err(Out::Err(RpcError::new("FORBIDDEN", 403, "You cannot invite someone to a role with more access than yours")));
        }
    }
    // staffSeats (`ensureStorePlan`: the trial row when missing).
    crate::procs::store_plan_row::ensure(ctx).await?;
    let Some(plan) = query_opt_c(ctx, r#"select "plan", "unlimited" from "store_plan" where "store_plan"."store_id" = $1"#, &[&sid]).await? else {
        return Err(fb("store_plan missing after ensureStorePlan (TS throws)"));
    };
    let (plan_id, unlimited): (String, bool) = (plan.get(0), plan.get(1));
    let limit = if unlimited { None } else { Some(plan_staff(&plan_id).ok_or_else(|| fb("unknown plan"))?) };
    let members: i64 = query_c(ctx, r#"select count(*)::int8 from "store_member" where "store_member"."store_id" = $1 and "store_member"."status" = 'active'"#, &[&sid]).await?[0].get(0);
    let invites: i64 = query_c(
        ctx,
        r#"select count(*)::int8 from "store_invitation" inner join "invitation" on "invitation"."id" = "store_invitation"."invitation_id" where "store_invitation"."store_id" = $1 and "invitation"."status" = 'pending'"#,
        &[&sid],
    )
    .await?[0]
        .get(0);
    let used = members + invites;
    if let Some(l) = limit {
        if used >= l {
            return Err(Out::Err(
                RpcError::new("FORBIDDEN", 403, format!("Your plan includes {l} staff accounts, and they are all in use."))
                    .with_data(json!({ "reason": "staff_limit", "plan": plan_id, "used": used, "limit": l })),
            ));
        }
    }
    let store_name: Option<String> = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&sid]).await?.map(|r| r.get(0));

    // Better Auth `createInvitation` (role "member", the store's organization).
    let org = ctx.scope.member.organization_id.clone();
    let lower = email.to_lowercase();
    let user_id = &ctx.session.user_id;
    let Some(member) = query_opt_c(ctx, r#"select m.role from member m join "user" u on u.id = m.user_id where m.user_id = $1 and m.organization_id = $2 limit 1"#, &[user_id, &org]).await? else {
        return Err(bad("Member not found"));
    };
    let ba_role: String = member.get(0);
    let roles: Vec<&str> = ba_role.split(',').map(str::trim).filter(|r| !r.is_empty()).collect();
    if roles.iter().any(|r| !matches!(*r, "owner" | "admin" | "member")) {
        return Err(fb("Better Auth role handled in TS"));
    }
    if !roles.iter().any(|r| matches!(*r, "owner" | "admin")) {
        return Err(bad("You are not allowed to invite users to this organization"));
    }
    let already = query_opt_c(
        ctx,
        r#"select 1 from member m join "user" u on u.id = m.user_id where u.email = $1 and m.organization_id = $2 limit 1"#,
        &[&lower, &org],
    )
    .await?;
    if already.is_some() {
        return Err(bad("User is already a member of this organization"));
    }
    let now = Utc::now();
    let pending = query_opt_c(
        ctx,
        "select 1 from invitation where email = $1 and organization_id = $2 and status = 'pending' and expires_at > $3 limit 1",
        &[&lower, &org, &now],
    )
    .await?;
    if pending.is_some() {
        return Err(bad("User is already invited to this organization"));
    }
    let Some(org_row) = query_opt_c(ctx, "select name from organization where id = $1", &[&org]).await? else {
        return Err(bad("Organization not found"));
    };
    let org_name: String = org_row.get(0);
    let open: i64 = query_c(ctx, "select count(*)::int8 from invitation where organization_id = $1 and status = 'pending' and expires_at > $2", &[&org, &now]).await?[0].get(0);
    if open >= INVITATION_LIMIT {
        return Err(bad("Invitation limit reached"));
    }
    let invitation_id = store::gen_id();
    exec_c(
        ctx,
        "insert into invitation (id, organization_id, email, role, status, expires_at, inviter_id, created_at) values ($1, $2, $3, 'member', 'pending', $4, $5, $6)",
        &[&invitation_id, &org, &lower, &(now + Duration::seconds(INVITATION_EXPIRES_SECS)), user_id, &now],
    )
    .await?;
    // sendInvitationEmail → the admin's sendInvite → deliverPlatformStaffInvite. A refused send
    // is logged by Better Auth and reported as `emailSent: false`.
    let accept_url = format!("{}/accept-invitation/{invitation_id}", cfg.base_url);
    let shown_store = store_name.unwrap_or(org_name);
    let sent = mail::send_staff_invite(platform, &lower, &shown_store, &accept_url, &ctx.session.email, &role_name).await;

    // recordInvitationRole
    let sql = format!(
        // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
        r#"insert into "store_invitation" ("id", "store_id", "invitation_id", "email", "role_id", "invited_by") values ({}, $1, $2, $3, $4, $5)
           on conflict ("invitation_id") do update set "role_id" = excluded."role_id", "email" = excluded."email""#,
        crate::procs::writes::NEW_ID_SQL
    );
    exec_c(ctx, &sql, &[&sid, &invitation_id, &email.trim().to_lowercase(), &rid, user_id]).await?;
    Ok(V::obj().set("id", invitation_id).set("email", email).set("emailSent", sent).build())
}

// ---- invitations.accept ----

/// `invitations.accept` → Some(outcome); any other path → None.
pub async fn call(st: &AppState, path: &str, headers: &HeaderMap, input: Value) -> Option<Out> {
    if path != "invitations.accept" {
        return None;
    }
    Some(match accept(st, headers, input).await {
        Ok(o) | Err(o) => o,
    })
}

fn invitation_error(code: &'static str, status: u16, reason: &str, msg: String) -> Out {
    Out::Err(RpcError::new(code, status, msg).with_data(json!({ "reason": reason })))
}

// rust-api-ok: auth tables are platform-level; the store rows are written after set_config like withStore
async fn accept(st: &AppState, headers: &HeaderMap, input: Value) -> R<Out> {
    if headers.contains_key(axum::http::header::AUTHORIZATION) {
        return Err(fb("Bearer caller (TS)"));
    }
    // protectedProcedure: the session is checked before oRPC validates the input.
    let mut client = st.pool.get().await.map_err(|e| fb(store::internal("pool", e)))?;
    let now = Utc::now();
    let session = crate::auth::session(&client, headers, &st.secret, now).await?;
    let id = match input.get("id") {
        Some(Value::String(s)) if (1..=200).contains(&s.encode_utf16().count()) && input.is_object() => s.clone(),
        _ => return Err(fb("input: id (TS gives the Zod error)")),
    };
    if session.session_id.starts_with("mobile:") {
        return Err(fb("app session (TS)"));
    }
    let tx = client.transaction().await.map_err(|e| fb(store::internal("db", e)))?;
    let dbe = |e: tokio_postgres::Error| fb(store::internal("db", e));
    let inv_st = tx.prepare_cached("select organization_id, email, role, status, expires_at, inviter_id from invitation where id = $1").await.map_err(dbe)?;
    let Some(row) = tx.query_opt(&inv_st, &[&id]).await.map_err(dbe)? else {
        return Err(invitation_error("NOT_FOUND", 404, "missing", "This invitation does not exist".into()));
    };
    let (org, inv_email, inv_role, status, expires, inviter): (String, String, Option<String>, String, chrono::DateTime<Utc>, String) =
        (row.get(0), row.get(1), row.get(2), row.get(3), row.get(4), row.get(5));
    // stateOf
    let state = match status.as_str() {
        "accepted" => "accepted",
        "canceled" | "rejected" => "cancelled",
        _ if expires <= now => "expired",
        _ => "pending",
    };
    if state == "expired" {
        return Err(invitation_error("BAD_REQUEST", 400, "expired", "This invitation has expired".into()));
    }
    if state != "pending" {
        return Err(invitation_error("BAD_REQUEST", 400, "not_pending", "This invitation is no longer open".into()));
    }
    if status != "pending" {
        return Err(fb("unknown invitation status"));
    }
    if inv_email.trim().to_lowercase() != session.email.trim().to_lowercase() {
        return Err(invitation_error("FORBIDDEN", 403, "wrong_email", format!("This invitation is for {inv_email}")));
    }
    let rs = tx.prepare_cached("select resolve_store_for_organization($1)::text").await.map_err(dbe)?;
    let store_id: Option<String> = tx.query_one(&rs, &[&org]).await.map_err(dbe)?.get(0);
    let Some(store_id) = store_id else {
        return Err(invitation_error("NOT_FOUND", 404, "missing", "This store no longer exists".into()));
    };
    let Some(member_role) = inv_role else { return Err(fb("invitation without a role")) };
    let set = tx.prepare_cached("select set_config('app.store_id', $1, true)").await.map_err(dbe)?;
    tx.query(&set, &[&store_id]).await.map_err(dbe)?;
    let sid: uuid::Uuid = store_id.parse().map_err(|_| fb("store id"))?;
    let rq = tx.prepare_cached(r#"select "role_id" from "store_invitation" where "store_invitation"."store_id" = $1 and "store_invitation"."invitation_id" = $2 limit 1"#).await.map_err(dbe)?;
    let role_id: uuid::Uuid = match tx.query_opt(&rq, &[&sid, &id]).await.map_err(dbe)? {
        Some(r) => r.get(0),
        None => {
            // Invitations made before roles were recorded get the least access (seedSystemRoles).
            seed_system_roles(&tx, sid).await.map_err(dbe)?;
            let sq = tx.prepare_cached(r#"select "id" from "role" where "role"."store_id" = $1 and "role"."slug" = 'staff' limit 1"#).await.map_err(dbe)?;
            match tx.query_opt(&sq, &[&sid]).await.map_err(dbe)? {
                Some(r) => r.get(0),
                None => return Err(bad("No role to grant")),
            }
        }
    };

    // Better Auth's own refusals, worked out before anything is written; TS learns them only
    // after its store write, so that write is mirrored below.
    let mc = tx.prepare_cached("select count(*)::int8 from member where organization_id = $1").await.map_err(dbe)?;
    let count: i64 = tx.query_one(&mc, &[&org]).await.map_err(dbe)?.get(0);
    let oq = tx.prepare_cached("select 1 from organization where id = $1").await.map_err(dbe)?;
    let org_exists = tx.query_opt(&oq, &[&org]).await.map_err(dbe)?.is_some();
    let ba_refusal = if inv_email.to_lowercase() != session.email.to_lowercase() {
        Some("You are not the recipient of the invitation")
    } else if !org_exists {
        Some("Organization not found")
    } else if count >= MEMBERSHIP_LIMIT {
        Some("Organization membership limit reached")
    } else {
        None
    };

    // upsertMember (status active, invited by the inviter)
    let bq = tx.prepare_cached(r#"select "id" from "store_member" where "store_member"."store_id" = $1 and "store_member"."user_id" = $2 limit 1"#).await.map_err(dbe)?;
    let existing: Option<uuid::Uuid> = tx.query_opt(&bq, &[&sid, &session.user_id]).await.map_err(dbe)?.map(|r| r.get(0));
    match existing {
        Some(mid) => {
            let up = tx.prepare_cached(r#"update "store_member" set "role_id" = $2, "status" = 'active', "updated_at" = $3 where "store_member"."id" = $1"#).await.map_err(dbe)?;
            tx.execute(&up, &[&mid, &role_id, &now]).await.map_err(dbe)?;
        }
        None if ba_refusal.is_none() => {
            let sql = format!(
                // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
                r#"insert into "store_member" ("id", "store_id", "user_id", "role_id", "status", "invited_by") values ({}, $1, $2, $3, 'active', $4)"#,
                crate::procs::writes::NEW_ID_SQL
            );
            let ins = tx.prepare_cached(&sql).await.map_err(dbe)?;
            tx.execute(&ins, &[&sid, &session.user_id, &role_id, &inviter]).await.map_err(dbe)?;
        }
        // TS inserts, Better Auth refuses, TS deletes the new row again: nothing is left.
        None => {}
    }
    if let Some(msg) = ba_refusal {
        tx.commit().await.map_err(dbe)?;
        return Err(bad(msg));
    }
    // Better Auth acceptInvitation: pending → accepted, the org member, the session's org.
    let acc = tx.prepare_cached("update invitation set status = 'accepted' where id = $1 and status = 'pending'").await.map_err(dbe)?;
    if tx.execute(&acc, &[&id]).await.map_err(dbe)? == 0 {
        return Err(fb("invitation changed meanwhile"));
    }
    let mem = tx.prepare_cached("insert into member (id, organization_id, user_id, role, created_at) values ($1, $2, $3, $4, $5)").await.map_err(dbe)?;
    tx.execute(&mem, &[&store::gen_id(), &org, &session.user_id, &member_role, &now]).await.map_err(dbe)?;
    // setActiveOrganization twice in TS (inside accept, then the router's own call): one write.
    let act = tx.prepare_cached("update session set active_organization_id = $2, updated_at = $3 where id = $1").await.map_err(dbe)?;
    tx.execute(&act, &[&session.session_id, &org, &now]).await.map_err(dbe)?;
    // forgetInvitation
    let fg = tx.prepare_cached(r#"delete from "store_invitation" where "store_invitation"."invitation_id" = $1"#).await.map_err(dbe)?;
    tx.execute(&fg, &[&id]).await.map_err(dbe)?;
    tx.commit().await.map_err(dbe)?;
    Ok(Out::Ok(json!({ "storeId": store_id, "organizationId": org }).into()))
}

// ---- seedSystemRoles (packages/core/src/permissions/service.ts + roles.ts) ----

/// `DEFAULT_APPROVAL_PERMISSIONS`.
const DEFAULT_APPROVALS: &[&str] = &[
    "orders.refund", "orders.cancel", "orders.delete", "products.delete", "customers.delete",
    "discounts.write", "payments.manage", "staff.invite", "staff.manage", "billing.manage",
];

/// `STAFF_PERMISSIONS`.
const STAFF_PERMISSIONS: &[&str] = &[
    "orders.read", "orders.write", "orders.fulfil", "drafts.read", "drafts.write", "products.read",
    "inventory.read", "inventory.write", "customers.read", "analytics.read", "automations.read",
];

/// `SYSTEM_ROLES`, each grant list already in `ALL_PERMISSIONS` order (`sanitisePermissions`).
fn system_roles() -> Vec<(&'static str, &'static str, &'static str, Vec<&'static str>)> {
    let all = crate::scope::ALL_PERMISSIONS;
    let admin_out = ["billing.manage", "staff.manage", "customers.sign_in_as", "orders.delete"];
    vec![
        ("owner", "Owner", "Full access, including billing and staff.", all.to_vec()),
        (
            "admin",
            "Administrator",
            "Runs the store day to day. Cannot change billing or manage staff roles.",
            all.iter().copied().filter(|p| !admin_out.contains(p)).collect(),
        ),
        ("staff", "Staff", "Works orders and stock. Read-only elsewhere.", all.iter().copied().filter(|p| STAFF_PERMISSIONS.contains(p)).collect()),
    ]
}

/// `canNeedApproval`.
fn can_need_approval(p: &str) -> bool {
    !p.ends_with(".read") && p != "approvals.manage" && p != "customers.sign_in_as"
}

/// Creates the missing system roles, resets every system role's grants, and gives a newly made
/// non-owner role the default "Needs approval" ticks (an existing role keeps the owner's ticks).
pub(super) async fn seed_system_roles(tx: &deadpool_postgres::Transaction<'_>, sid: uuid::Uuid) -> Result<(), tokio_postgres::Error> {
    let new_id = crate::procs::writes::NEW_ID_SQL;
    let find = tx.prepare_cached(r#"select "id" from "role" where "role"."store_id" = $1 and "role"."slug" = $2 limit 1"#).await?;
    // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
    let ins_sql = format!(r#"insert into "role" ("id", "store_id", "name", "slug", "description", "is_system") values ({new_id}, $1, $2, $3, $4, true) returning "id""#);
    let ins = tx.prepare_cached(&ins_sql).await?;
    let del_perm = tx.prepare_cached(r#"delete from "role_permission" where "role_permission"."role_id" = $1"#).await?;
    // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
    let perm_sql = format!(r#"insert into "role_permission" ("id", "store_id", "role_id", "permission") select {new_id}, $1, $2, p from unnest($3::text[]) with ordinality as t(p, n) order by n"#);
    let ins_perm = tx.prepare_cached(&perm_sql).await?;
    let del_appr = tx.prepare_cached(r#"delete from "role_approval" where "role_approval"."role_id" = $1"#).await?;
    // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
    let appr_sql = format!(r#"insert into "role_approval" ("id", "store_id", "role_id", "permission") select {new_id}, $1, $2, p from unnest($3::text[]) with ordinality as t(p, n) order by n"#);
    let ins_appr = tx.prepare_cached(&appr_sql).await?;
    for (slug, name, description, grants) in system_roles() {
        // rust-api-ok: three fixed system roles, like seedSystemRoles' own loop
        let (role_id, created): (uuid::Uuid, bool) = match tx.query_opt(&find, &[&sid, &slug]).await? {
            Some(r) => (r.get(0), false),
            None => (tx.query_one(&ins, &[&sid, &name, &slug, &description]).await?.get(0), true),
        };
        tx.execute(&del_perm, &[&role_id]).await?;
        let grants: Vec<String> = grants.iter().map(|s| s.to_string()).collect();
        if !grants.is_empty() {
            tx.execute(&ins_perm, &[&sid, &role_id, &grants]).await?;
        }
        if created && slug != "owner" {
            let ticks: Vec<String> = crate::scope::ALL_PERMISSIONS
                .iter()
                .filter(|p| DEFAULT_APPROVALS.contains(p) && can_need_approval(p))
                .map(|s| s.to_string())
                .collect();
            tx.execute(&del_appr, &[&role_id]).await?;
            if !ticks.is_empty() {
                tx.execute(&ins_appr, &[&sid, &role_id, &ticks]).await?;
            }
        }
    }
    Ok(())
}
