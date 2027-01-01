//! The store procedures' guard, like `procedures/store.ts` (`can`, `storeProcedure`):
//! membership (`organizationMembership`), the member's role and grants (`memberAccess`), the
//! permission check and its exact refusal messages. Read-only: where TS would heal a missing
//! membership (seed roles, upsert the member) or queue a change for approval, api-rs falls back.
use crate::auth::Session;
use crate::rpc::{Out, RpcError};
use serde_json::json;
use tokio_postgres::Transaction;

/// `statement` in packages/core/src/permissions/statement.ts, in order (`ALL_PERMISSIONS`).
pub const ALL_PERMISSIONS: &[&str] = &[
    "orders.read", "orders.write", "orders.refund", "orders.cancel", "orders.fulfil", "orders.delete",
    "drafts.read", "drafts.write",
    "products.read", "products.write", "products.delete", "products.import",
    "inventory.read", "inventory.write",
    "customers.read", "customers.write", "customers.delete", "customers.sign_in_as",
    "inbox.read", "inbox.reply", "inbox.manage",
    "discounts.read", "discounts.write",
    "marketing.read", "marketing.write", "marketing.send",
    "automations.read", "automations.write", "automations.publish", "automations.run",
    "content.read", "content.write", "content.manage_types",
    "analytics.read",
    "online_store.read", "online_store.write", "online_store.publish",
    "apps.manage",
    "settings.read", "settings.manage",
    "payments.manage",
    "rollouts.read", "rollouts.manage",
    "staff.read", "staff.invite", "staff.manage",
    "billing.manage",
    "approvals.manage",
    "activity.read",
];

#[derive(Debug, Clone)]
pub struct Member {
    pub organization_id: String,
    pub store_id: uuid::Uuid,
    pub role: String,
    pub user_id: String,
}

#[derive(Debug, Clone)]
pub struct Scope {
    pub member: Member,
    pub role_slug: String,
    pub is_owner: bool,
    pub permissions: Vec<String>,
    pub needs_approval: Vec<String>,
    /// An access token's permissions (`/api/v1`, `next_routes::v1`): its member's role ∩ its
    /// areas. `can` is capped by it like TS's `holds`; `is_owner` and `permissions` stay the
    /// role's own, as `scope.isOwner` / `scope.permissions` do in TS. None for a session.
    pub token: Option<Vec<String>>,
    /// Who the token is and the activity source it writes (`api`, or `mcp` for an OAuth token):
    /// `recordChange` adds ` · via <name>` and that source (TS `entryFor` / `sourceOf`).
    pub via: Option<(String, &'static str)>,
}

impl Scope {
    /// Owners pass everything; everyone else must hold the grant. A token must also carry it.
    pub fn can(&self, p: &str) -> bool {
        (self.is_owner || self.permissions.iter().any(|x| x == p))
            && self.token.as_ref().is_none_or(|t| t.iter().any(|x| x == p))
    }
    /// `mustAsk`: a non-owner whose role ticks "Needs approval" for `p`.
    pub fn must_ask(&self, p: &str) -> bool {
        !self.is_owner && self.needs_approval.iter().any(|x| x == p)
    }
}

fn no_store(code: &'static str, status: u16, message: &str) -> RpcError {
    RpcError::new(code, status, message).with_data(json!({ "reason": "no_store" }))
}

/// `findMembership`: the session's active organization, the member row and its store.
pub async fn membership(db: &tokio_postgres::Client, s: &Session) -> Result<Member, Out> {
    let Some(org) = s.active_organization_id.clone() else {
        return Err(no_store("PRECONDITION_FAILED", 412, "Pick a store first").into());
    };
    let row = db
        .query_opt(
            "select m.role, resolve_store_for_organization($1) as store_id
             from member m where m.organization_id = $1 and m.user_id = $2 limit 1",
            &[&org, &s.user_id],
        )
        .await
        .map_err(|e| Out::Fallback(format!("db: {e}")))?;
    let Some(r) = row else {
        return Err(no_store("FORBIDDEN", 403, "Not a member of this store").into());
    };
    let store: Option<uuid::Uuid> = r.get("store_id");
    let Some(store_id) = store else {
        return Err(no_store("NOT_FOUND", 404, "No store for this organization").into());
    };
    Ok(Member { organization_id: org, store_id, role: r.get("role"), user_id: s.user_id.clone() })
}

/// `sanitisePermissions`: known grains only, in statement order.
pub fn sanitise(values: &[String]) -> Vec<String> {
    ALL_PERMISSIONS
        .iter()
        .filter(|p| values.iter().any(|v| v == *p))
        .map(|p| p.to_string())
        .collect()
}

/// `describePermission`: "orders.refund" → "refund orders".
pub fn describe(p: &str) -> String {
    let (r, a) = p.split_once('.').unwrap_or((p, ""));
    format!("{a} {}", r.replace('_', " "))
}

/// `scopeFor` inside the store transaction: the member's access, then the permission check.
pub async fn scope_for(
    tx: &Transaction<'_>,
    member: Member,
    wanted: &[&str],
) -> Result<Scope, Out> {
    let db = |e: tokio_postgres::Error| Out::Fallback(format!("db: {e}"));
    let row = tx
        .query_opt(
            "select sm.id, r.id as role_id, r.slug, r.name from store_member sm
             join role r on r.id = sm.role_id where sm.store_id = $1 and sm.user_id = $2",
            &[&member.store_id, &member.user_id],
        )
        .await
        .map_err(db)?;
    let Some(r) = row else {
        return Err(Out::Fallback("membership heal (TS writes it)".into()));
    };
    let role_id: uuid::Uuid = r.get("role_id");
    let slug: String = r.get("slug");
    let grants: Vec<String> = tx
        .query("select permission from role_permission where role_id = $1", &[&role_id])
        .await
        .map_err(db)?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let is_owner = slug == "owner";
    let ticks: Vec<String> = if is_owner {
        vec![]
    } else {
        tx.query("select permission from role_approval where role_id = $1", &[&role_id])
            .await
            .map_err(db)?
            .iter()
            .map(|r| r.get(0))
            .collect()
    };
    let scope = Scope {
        member,
        role_slug: slug,
        is_owner,
        permissions: sanitise(&grants),
        needs_approval: sanitise(&ticks),
        token: None,
        via: None,
    };
    // `canAny`: one of them is enough; the refusal names the first, like TS.
    if let Some(first) = wanted.first() {
        if !wanted.iter().any(|p| scope.can(p)) {
            return Err(RpcError::forbidden(format!("Your role does not allow {}", describe(first)))
                .with_data(json!({ "required": first, "role": scope.role_slug }))
                .into());
        }
    }
    Ok(scope)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_like_ts() {
        assert_eq!(describe("orders.refund"), "refund orders");
        assert_eq!(describe("online_store.publish"), "publish online store");
    }

    #[test]
    fn sanitise_orders_and_drops_unknown() {
        let v = vec!["products.read".to_string(), "bogus.x".into(), "orders.read".into()];
        assert_eq!(sanitise(&v), vec!["orders.read", "products.read"]);
    }
}
