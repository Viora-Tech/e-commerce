import { appRouter, createRequestMemo, isReadPath } from '@commerce/api'
import { RPCHandler } from '@orpc/server/fetch'
import { BatchHandlerPlugin } from '@orpc/server/plugins'
import { apiHost, platformHost } from '@/lib/api'
import { apiRsEnv, apiRsInterceptor } from '@/lib/api-rs/forward'
import { isCrossOriginBrowserRequest } from '@/lib/request-site'
import { staffPagesInterceptor } from '@/lib/staff-pages-interceptor'

// The admin's browser client batches calls made together (`/api/rpc/__batch__`, at most 10).
// Rust admin API (apps/api-rs): off unless API_RS_URL and API_RS_PATHS are set. Its interceptor
// runs after the batch plugin, so it sees each call of a batch on its own. The Staff pages
// interceptor wraps it, so a role saved through Rust drops the cached Staff pages too.
const handler = new RPCHandler(appRouter, {
  plugins: [new BatchHandlerPlugin()],
  rootInterceptors: [
    staffPagesInterceptor() as never,
    apiRsInterceptor(apiRsEnv(process.env, isReadPath)) as never,
  ],
})

async function handle(request: Request) {
  // Only the admin's own pages call this API; a form posted from a storefront on the same
  // site would otherwise carry the merchant's session cookie (`lib/request-site.ts`).
  if (isCrossOriginBrowserRequest(request.headers)) {
    return new Response('Forbidden', { status: 403 })
  }
  const { response } = await handler.handle(request, {
    prefix: '/api/rpc',
    // One memo per HTTP request: every call in a batch shares one session and membership lookup.
    context: {
      ...apiHost(),
      ...platformHost(),
      headers: request.headers,
      memo: createRequestMemo(),
    },
  })
  return response ?? new Response('Not found', { status: 404 })
}

export const GET = handle
export const POST = handle
