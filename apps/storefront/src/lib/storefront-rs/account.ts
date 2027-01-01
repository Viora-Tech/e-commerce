import 'server-only'
import { settingsSecret } from '@commerce/config'
import { headers } from 'next/headers'
import { askRustAction } from './action'
import { rustEnv } from './state'

/**
 * An account page's plain form (`/theme-actions/address-save`...) done by the Rust server
 * (`apps/storefront-rs/src/actions/account.rs`, the same answers as `account-form-actions.ts`)
 * while `STOREFRONT_RS_ACTIONS` names `account`. Null: Next does it (Rust off, unreachable,
 * slow, failing or handing it back).
 */
export async function accountActionFromRust(
  req: Request,
  action: string,
): Promise<Response | null> {
  const { url, timeoutMs, actions } = rustEnv()
  if (!url || !actions.has('account')) return null
  const h = await headers()
  // Read a copy: when Rust hands it back, Next's own route reads the original body.
  const body = await req.clone().arrayBuffer()
  const result = await askRustAction({
    url,
    timeoutMs,
    secret: settingsSecret(),
    storeId: h.get('x-store-id') ?? '',
    host: h.get('host') ?? '',
    action,
    method: 'POST',
    body,
    headers: h,
  })
  if (!result.response && result.reason) console.info(`[rust] ${action} to Next: ${result.reason}`)
  return result.response
}
