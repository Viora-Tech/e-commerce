import { type ApiClient, createApiClient } from '../../../../packages/api/src/client'

/**
 * The admin's oRPC client (packages/api/src/client.ts, framework-neutral), pointed at
 * /api/rpc. In dev Vite proxies /api to today's admin on 3200, so the session cookie, store
 * scope and every procedure are the real ones. Calls made in the same tick share one request
 * (`batch`), as in the Next admin.
 */
export const api: ApiClient = createApiClient(`${location.origin}/api/rpc`, undefined, [], {
  batch: true,
})

/** The result type of an API call, e.g. `ApiResult<typeof api.orders.list>`. */
export type ApiResult<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>
