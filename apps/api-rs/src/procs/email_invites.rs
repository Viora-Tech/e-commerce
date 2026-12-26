//! `staff.resendInvitation` (packages/api/src/routers/staff.ts): the invitation email again with a
//! fresh expiry. Better Auth 1.7.14 `createInvitation` with `resend: true`, on the same tables as
//! `ba::invites::staff_invite`:
//!
//! - the address still has an open (pending, not expired) invitation: its expiry moves to 48
//!   hours from now and the email goes again, same link, same id;
//! - otherwise (it expired): a new invitation (new link). TS then records the role on the new
//!   one, cancels the old one (`cancelInvitation`, errors ignored) and forgets its role row.
//!
//! The email is the same `staff_invite` template staff.invite sends (`ba::mail`, platform
//! account; the parity tool's `AUTH_MAIL_FAKE` writes it to a file). It is sent as the very last
//! step, after every row is written, so nothing that can still fail comes after a send.
//!
//! Hands back to TS before writing: no platform email account (TS prints the link in dev), an
//! invitation with no recorded role (its email has no role line), app sessions, Better Auth roles
//! it does not know, two open invitations for the address (Better Auth takes whichever its
//! unordered read meets first). Bad input goes back to TS for the Zod error.
use chrono::{Duration, Utc};
use serde_json::Value;

use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;

const INVITATION_LIMIT: i64 = 100;
const INVITATION_EXPIRES_SECS: i64 = 172_800;

fn fb(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// better-auth `generateId(32)`: a-z, A-Z, 0-9 (`ba::store::gen_id`).
fn gen_id() -> String {
    use aes_gcm::aead::rand_core::RngCore;
    const ALNUM: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let limit = 256 - (256 % ALNUM.len());
    let mut out = String::with_capacity(32);
    let mut buf = [0u8; 64];
    while out.len() < 32 {
        aes_gcm::aead::OsRng.fill_bytes(&mut buf);
        for &b in buf.iter() {
            if (b as usize) < limit {
                out.push(ALNUM[b as usize % ALNUM.len()] as char);
                if out.len() == 32 {
                    break;
                }
            }
        }
    }
    out
}

/// `staff.resendInvitation`: `{ id, email, emailSent }` (`id` is the new invitation's when the old
/// one had expired).
pub async fn staff_resend_invitation(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    // `z.object({ id: z.string().min(1).max(200) })`
    let id = match i.raw().get("id") {
        Some(Value::String(s)) if (1..=200).contains(&s.encode_utf16().count()) => s.clone(),
        _ => return Err(fb("input: id (TS gives the Zod error)")),
    };
    let m = &ctx.scope.member;
    let org = m.organization_id.clone();
    // findOrganizationInvitation
    let found = query_opt_c(ctx, r#"select "email", "status" from "invitation" where ("invitation"."id" = $1 and "invitation"."organization_id" = $2)"#, &[&id, &org]).await?;
    let Some(found) = found.filter(|r| r.get::<_, String>(1) == "pending") else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Invitation not found")));
    };
    let email: String = found.get(0);
    // invitationRole + storeRoles: the recorded role, if it still exists.
    let role_id: Option<uuid::Uuid> = query_opt_c(
        ctx,
        r#"select "role_id" from "store_invitation" where ("store_invitation"."store_id" = $1 and "store_invitation"."invitation_id" = $2)"#,
        &[&m.store_id, &id],
    )
    .await?
    .map(|r| r.get(0));
    let target = match role_id {
        Some(rid) => query_opt_c(ctx, r#"select "name" from "role" where "role"."store_id" = $1 and "role"."id" = $2"#, &[&m.store_id, &rid]).await?.map(|r| (rid, r.get::<_, String>(0))),
        None => None,
    };
    let Some((rid, role_name)) = target else {
        return Err(fb("invitation without a recorded role: its email has no role line (TS)"));
    };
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
    if ctx.session.session_id.starts_with("mobile:") {
        return Err(fb("app session: Better Auth reads the cookie session (TS)"));
    }
    let Some(platform) = crate::ba::mail::platform() else { return Err(fb("no platform email sender (TS prints the link in dev)")) };
    let Some(cfg) = crate::ba::config() else { return Err(fb("auth config missing")) };
    let store_name: Option<String> = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&m.store_id]).await?.map(|r| r.get(0));

    // Better Auth createInvitation (role "member", resend: true).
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
    let already = query_opt_c(ctx, r#"select 1 from member m join "user" u on u.id = m.user_id where u.email = $1 and m.organization_id = $2 limit 1"#, &[&lower, &org]).await?;
    if already.is_some() {
        return Err(bad("User is already a member of this organization"));
    }
    let now = Utc::now();
    let open: Vec<String> = query_c(ctx, "select id from invitation where email = $1 and organization_id = $2 and status = 'pending' and expires_at > $3", &[&lower, &org, &now])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    if open.len() > 1 {
        return Err(fb("two open invitations for this address (Better Auth takes either)"));
    }
    let Some(org_row) = query_opt_c(ctx, "select name from organization where id = $1", &[&org]).await? else {
        return Err(bad("Organization not found"));
    };
    let org_name: String = org_row.get(0);
    let expires = now + Duration::seconds(INVITATION_EXPIRES_SECS);
    let sent_id = match open.first() {
        Some(existing) => {
            exec_c(ctx, "update invitation set expires_at = $2 where id = $1", &[existing, &expires]).await?;
            existing.clone()
        }
        None => {
            let pending: i64 = query_c(ctx, "select count(*)::int8 from invitation where organization_id = $1 and status = 'pending' and expires_at > $2", &[&org, &now]).await?[0].get(0);
            if pending >= INVITATION_LIMIT {
                return Err(bad("Invitation limit reached"));
            }
            let new_id = gen_id();
            exec_c(
                ctx,
                "insert into invitation (id, organization_id, email, role, status, expires_at, inviter_id, created_at) values ($1, $2, $3, 'member', 'pending', $4, $5, $6)",
                &[&new_id, &org, &lower, &expires, user_id, &now],
            )
            .await?;
            new_id
        }
    };
    if sent_id != id {
        // recordInvitationRole on the new invitation, then cancelInvitation + forgetInvitation.
        let sql = format!(
            // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
            r#"insert into "store_invitation" ("id", "store_id", "invitation_id", "email", "role_id", "invited_by") values ({}, $1, $2, $3, $4, $5)
               on conflict ("invitation_id") do update set "role_id" = excluded."role_id", "email" = excluded."email""#,
            super::writes::NEW_ID_SQL
        );
        exec_c(ctx, &sql, &[&m.store_id, &sent_id, &email.trim().to_lowercase(), &rid, user_id]).await?;
        exec_c(ctx, r#"update "invitation" set "status" = 'canceled' where "invitation"."id" = $1"#, &[&id]).await?;
        exec_c(ctx, r#"delete from "store_invitation" where "store_invitation"."invitation_id" = $1"#, &[&id]).await?;
    }
    // sendInvitationEmail → the admin's sendInvite → deliverPlatformStaffInvite, last.
    let accept_url = format!("{}/accept-invitation/{sent_id}", cfg.base_url);
    let shown_store = store_name.unwrap_or(org_name);
    let sent = crate::ba::mail::send_staff_invite(platform, &lower, &shown_store, &accept_url, &ctx.session.email, &role_name).await;
    Ok(V::obj().set("id", sent_id).set("email", email).set("emailSent", sent).build())
}
