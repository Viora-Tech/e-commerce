import 'server-only'
import { settingsSecret } from '@commerce/config'
import { headers } from 'next/headers'
import { nudgeOutbox } from '../outbox'
import { askRustAction } from './action'
import { rustEnv } from './state'

/** The most Rust reads of one post (`forms::MAX_BODY`); a bigger one carries files: Next's. */
const RUST_MAX_BYTES = 1024 * 1024

/**
 * A post from a built form (`/forms/<slug>/submit`) done by the Rust server
 * (`apps/storefront-rs/src/actions/forms.rs`: same checks, answers, rate limit and rows) while
 * `STOREFRONT_RS_ACTIONS` names `forms`. Only posts with a known small length go there: Rust
 * leaves anything with a file to Next. After Rust kept a post, the outbox relay is nudged here,
 * as `submitCustomForm` does. Null: Next does it (Rust off, unreachable, slow or handing it back).
 */
export async function customFormFromRust(
  storeId: string,
  slug: string,
  request: Request,
): Promise<Response | null> {
  const { url, timeoutMs, actions } = rustEnv()
  if (!url || !actions.has('forms')) return null
  const length = Number(request.headers.get('content-length') ?? '')
  if (!Number.isFinite(length) || length <= 0 || length > RUST_MAX_BYTES) return null
  const h = await headers()
  // Read a copy: when Rust hands it back, Next's own route reads the original body.
  const body = await request.clone().arrayBuffer()
  const result = await askRustAction({
    url,
    timeoutMs,
    secret: settingsSecret(),
    storeId,
    host: h.get('host') ?? '',
    action: `forms/${slug}/submit`,
    method: 'POST',
    body,
    headers: h,
  })
  if (!result.response && result.reason) console.info(`[rust] form submit to Next: ${result.reason}`)
  if (result.response?.status === 200) await nudgeOutbox(storeId)
  return result.response
}
