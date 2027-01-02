import 'server-only'
import { settingsSecret } from '@commerce/config'
import { headers } from 'next/headers'
import { nudgeOutbox } from '../outbox'
import { askRustAction } from './action'
import { rustEnv } from './state'

/**
 * An imported theme's plain form posts that are not cart actions (`theme/contact`,
 * `theme/newsletter`), done by the Rust server (`apps/storefront-rs/src/actions/theme_forms.rs`:
 * the same checks, rate limits, rows, outbox events and 303 back with `form_posted`), and Back in
 * stock's Notify me from a page drawn without React (`theme/notify`, `actions/notify.rs`, the
 * same JSON as `notifyMeAction`) and the stop-review-emails button (`theme/review-stop`, as
 * `stopReviewEmails`), the unsubscribe page's buttons (`theme/unsubscribe`, `theme/resubscribe`,
 * as `changeSubscription`) and the track-order form (`theme/track-order`, as `findTrackedOrder`
 * + `rememberOrderPage`: the `wc_ov` cookie comes back from Rust) and the COD confirm button
 * (`theme/cod-answer`, as `answerCod`; a cancel is handed back); for these the caller checks
 * the same origin first. Also the theme's country and language selector (`theme/localization`, as
 * `localizationAction`: the `wc_market` cookie comes back from Rust) and the "Shopping from …?"
 * banner (`theme/market-suggestion`, a GET asked with its query, as `marketSuggestionAction`). All while
 * `STOREFRONT_RS_ACTIONS` names `theme`. When Rust wrote an outbox row it says so with
 * `x-rs-outbox: 1`; the relay is nudged here, as `submitContact` / `subscribeAction` do, and the
 * header is not passed on. Null: Next does it (Rust off, unreachable, slow or handing it back).
 */
export type RustThemeAction =
  | 'theme/contact'
  | 'theme/newsletter'
  | 'theme/notify'
  | 'theme/review-stop'
  | 'theme/unsubscribe'
  | 'theme/resubscribe'
  | 'theme/track-order'
  | 'theme/cod-answer'
  | 'theme/localization'
  | 'theme/market-suggestion'

export async function themeActionFromRust(
  req: Request,
  action: RustThemeAction,
): Promise<Response | null> {
  const { url, timeoutMs, actions } = rustEnv()
  if (!url || !actions.has('theme')) return null
  const h = await headers()
  // A GET (the market suggestion) goes with its query and no body. A POST: read a copy, so when
  // Rust hands it back Next's own route reads the original body.
  const get = req.method === 'GET'
  const body = get ? null : await req.clone().arrayBuffer()
  const storeId = h.get('x-store-id') ?? ''
  const result = await askRustAction({
    url,
    timeoutMs,
    secret: settingsSecret(),
    storeId,
    host: h.get('host') ?? '',
    action: get ? `${action}${new URL(req.url).search}` : action,
    method: get ? 'GET' : 'POST',
    body,
    headers: h,
  })
  const res = result.response
  if (!res) {
    if (result.reason) console.info(`[rust] ${action} to Next: ${result.reason}`)
    return null
  }
  if (res.headers.get('x-rs-outbox') === '1') {
    res.headers.delete('x-rs-outbox')
    await nudgeOutbox(storeId)
  }
  return res
}
