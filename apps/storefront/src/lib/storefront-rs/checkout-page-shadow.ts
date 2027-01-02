import 'server-only'
import { settingsSecret } from '@commerce/config'
import { marketPricingFor } from '../market-pricing'
import { MARKET_HEADERS } from '../markets'
import { askRustAction } from './action'
import { type PagePlan, pageRows } from './checkout-page-compare'
import { logRow } from './place-shadow'
import { rustEnv } from './state'

/*
 * The checkout form page in shadow (step 10, docs/handoff/changes/2027-01-03-rs-checkout-step-10.md):
 * with `STOREFRONT_RS_CHECKOUT_PAGE_SHADOW=1` (and `STOREFRONT_RS_URL`), `/checkout` and
 * `/checkout/now` answer the shopper exactly as before and then, in `after()`, send the props
 * they gave `CheckoutForm` to Rust (`POST checkout/page-plan`). Rust draws the page from them,
 * and again with its own ways to pay and discount line, on one read-only snapshot (writes
 * nothing, calls no gateway or courier). Rows go to `rust_handback` (service `storefront-rs`):
 * path `page-plan`, reason `same`, `differs` (plus `page-plan:<read>` and `page-plan:html`
 * rows, checkout-page-compare.ts), or the hand-back reason.
 *
 * A signed-in shopper's props hold their account and saved addresses (name, phone, email,
 * address). They go to Rust only in this signed internal call and are never logged; Rust cuts
 * its HTML snippets for such a page down to tag names, and the row drops them anyway
 * (`pageRows` with `private`). Off, nothing is asked; every failure is swallowed.
 */

const PLAN_TIMEOUT_MS = 3000

/** `STOREFRONT_RS_CHECKOUT_PAGE_SHADOW=1` with a Rust server configured. */
export function checkoutPageShadowOn(): boolean {
  return process.env.STOREFRONT_RS_CHECKOUT_PAGE_SHADOW?.trim() === '1' && !!rustEnv().url
}

/** After the page answered: ask Rust's drawing of it and log how it compares. Never throws. */
export async function shadowCheckoutPage(
  storeId: string,
  requestHeaders: Headers,
  props: { customer: unknown } & Record<string, unknown>,
  step: string | null,
): Promise<void> {
  try {
    const { url } = rustEnv()
    const out = new Headers(requestHeaders)
    out.set('content-type', 'application/json')
    const path = requestHeaders.get('x-pathname') ?? ''
    // The layout's market prices (a shopper in a market with its own currency) are not in the
    // props; Rust hands such a page back.
    const pricing = await marketPricingFor(storeId, requestHeaders.get(MARKET_HEADERS.id))
    const result = await askRustAction({
      url,
      timeoutMs: PLAN_TIMEOUT_MS,
      secret: settingsSecret(),
      storeId,
      host: requestHeaders.get('host') ?? '',
      action: 'checkout/page-plan',
      method: 'POST',
      body: new TextEncoder().encode(
        JSON.stringify({ path, step, marketPricing: pricing !== null, props }),
      ).buffer as ArrayBuffer,
      headers: out,
    })
    // A props body over Rust's size cap answers 413, which is not a hand-back status.
    const answered = result.response?.ok ? result.response : null
    if (result.response && !answered) await result.response.body?.cancel().catch(() => undefined)
    const plan = answered ? ((await answered.json().catch(() => null)) as PagePlan | null) : null
    const fallback = answered
      ? plan
        ? null
        : 'answer not JSON'
      : result.response
        ? `status-${result.response.status}`
        : (result.reason ?? 'no answer')
    for (const [row, reason] of pageRows({ plan, fallback, private: !!props.customer })) {
      await logRow(row, reason)
    }
  } catch (err) {
    console.warn('[rust] page-plan shadow failed', err instanceof Error ? err.message : err)
  }
}
