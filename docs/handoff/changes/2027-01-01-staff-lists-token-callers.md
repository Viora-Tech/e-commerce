# Staff lists answer access tokens and MCP (no more 500)

Branch `feat/api-rs-finish`.

- `staff.members` and `staff.invitations` called Better Auth's `getFullOrganization` /
  `listInvitations`, which need the caller's session cookie. An access token (`/api/v1`) or an
  MCP client has none, so Better Auth threw and the call answered 500. Both now read the auth
  tables in the store transaction (`organizationDirectory`, `organizationInvitations` in
  `packages/api/src/services/staff-invites.service.ts`).
- One visible change: the people list no longer stops at Better Auth's page of 100 members.
- api-rs (`kit_batch13.rs` `staff_members`, `people_writes.rs` `staff_invitations`) dropped its
  hand-backs for more than 100 members and for "not a Better Auth member". `mcp.rs` no longer
  keeps the two in `DIFFERS`; `/api/v1` has them as ordinary reads.
- Checked with `tools/mcp_parity.ts` and `tools/v1_parity.ts` on throwaway copies.
