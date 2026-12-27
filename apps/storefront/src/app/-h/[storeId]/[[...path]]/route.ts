import { headers } from 'next/headers'
import { forwardToReactPage } from '@/lib/plain-html/forward'
import { renderPlainPage } from '@/lib/plain-html/render'
import { shadowPlainPage } from '@/lib/plain-html/shadow-run'
import { busyResponse } from '@/lib/render-admission'
import { isRenderBusy } from '@/lib/render-gate'
import { withEvlog } from '@/lib/request-log'

type Params = { params: Promise<{ storeId: string; path?: string[] }> }

/**
 * A storefront page sent as plain HTML (Preferences › Storefront speed, `lib/plain-html`): the
 * proxy rewrites `/` and `/pages/<handle>` here for a store with the switch on. A page that
 * cannot go out plain yet is handed back to the React page through this same server. While the
 * render queue is full the proxy lets a page in for its cached parts only; a part that would need
 * a render answers with the busy page (`lib/render-admission.ts`).
 */
async function answer(req: Request, { params }: Params): Promise<Response> {
  const { storeId } = await params
  const result = await renderPlainPage(storeId, new URL(req.url).search).catch((error: unknown) => {
    if (isRenderBusy(error)) return null
    throw error
  })
  if (!result) return busyResponse(req.method)
  const h = await headers()
  // Shadow mode (off unless `STOREFRONT_RS_SHADOW` is set): Rust draws the same page in the
  // background after this answer has gone out, and the two are compared in the log.
  shadowPlainPage(req, h, result)
  if ('skip' in result) {
    const page = await forwardToReactPage(req)
    // Why this page is not plain yet, for whoever is checking the switch (`curl -I`).
    page.headers.set('x-plain-skip-reason', result.skip)
    return page
  }
  return new Response(req.method === 'HEAD' ? null : result.html, {
    // A missing page's 404 (`renderPlainPage`), else 200.
    status: result.status ?? 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      // The shared-cache answer the proxy chose (`lib/edge-cache.ts`), else private.
      'cache-control': h.get('x-edge-cache-control') ?? 'private, no-cache, no-store, max-age=0',
      'x-storefront-render': 'plain',
    },
  })
}

export const GET = withEvlog(answer)
export const HEAD = withEvlog(answer)
