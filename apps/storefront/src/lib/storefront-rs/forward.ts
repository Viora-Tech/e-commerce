import 'server-only'
import { settingsSecret } from '@commerce/config'
import { headers } from 'next/headers'
import { NONCE_HEADER } from '../csp'
import { forwardToReactPage } from '../plain-html/forward'
import { askRust } from './ask'
import { NEXT_RENDER, RUST_FALLBACK_HEADER } from './route'
import { noteRust, rustEnv } from './state'

/**
 * The forward route's work (`app/-x/[storeId]/rs/[[...path]]/route.ts`): Rust's answer when it is a
 * good one, else Next's own route for the same path through the signed hand-back
 * (`lib/plain-html/forward.ts`), marked `x-storefront-render: next` with the reason.
 */
export async function answerFromRust(req: Request): Promise<Response> {
  const { url, timeoutMs } = rustEnv()
  const h = await headers()
  const result = await askRust({
    url,
    timeoutMs,
    secret: settingsSecret(),
    storeId: h.get('x-store-id') ?? '',
    host: h.get('host') ?? '',
    nonce: h.get(NONCE_HEADER) ?? '',
    method: req.method,
    path: `${h.get('x-pathname') ?? '/'}${new URL(req.url).search}`,
    headers: h,
  })
  noteRust(result.verdict)
  if (result.response) return result.response
  const next = await forwardToReactPage(req)
  next.headers.set('x-storefront-render', NEXT_RENDER)
  if (!result.verdict.use) next.headers.set(RUST_FALLBACK_HEADER, result.verdict.reason)
  return next
}
