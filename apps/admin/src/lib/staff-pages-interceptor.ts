import 'server-only'
import { revalidatePath } from 'next/cache'
import { procedurePath } from '@/lib/api-rs/forward'

/** The role writes after which the Staff pages must be read again (#1623). */
const ROLE_WRITES = new Set(['staff.saveRole', 'staff.saveRoleApprovals', 'staff.deleteRole'])

/** What a root interceptor sees and returns (oRPC's standard handler), the parts used here. */
type RootOptions = {
  request: { url: URL }
  next: () => Promise<unknown>
}
type RootResult = { matched?: boolean; response?: { status?: number } }

function succeeded(result: unknown): boolean {
  const r = result as RootResult | null
  return r?.matched === true && (r.response?.status ?? 500) < 400
}

/**
 * A root interceptor for the Next admin's `/api/rpc` route (after `BatchHandlerPlugin`, so it sees
 * each call of a batch on its own): once a role is saved or deleted, drop every cached copy of
 * the Staff pages (the roles list and each role page), so the next visit reads what is saved.
 * This was the `revalidateStaff` server action; shared screens now only call `api.staff`, and
 * the admin SPA has no server cache to drop.
 */
export function staffPagesInterceptor() {
  return async (options: RootOptions): Promise<unknown> => {
    const result = await options.next()
    const path = procedurePath(options.request.url.pathname)
    if (path && ROLE_WRITES.has(path) && succeeded(result)) {
      revalidatePath('/settings/staff', 'layout')
    }
    return result
  }
}
