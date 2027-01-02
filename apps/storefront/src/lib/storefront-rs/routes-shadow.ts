import 'server-only'
import { settingsSecret } from '@commerce/config'
import { askRustAction } from './action'
import { logRow } from './place-shadow'
import { rustEnv } from './state'

/*
 * The checkout's redirect routes in shadow (step 9, docs/handoff/changes/2027-01-03-rs-checkout-step-9.md):
 * with `STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1` (and `STOREFRONT_RS_URL`), `/checkout/return/<provider>`
 * and `/checkout/recover/<token>` answer the shopper exactly as before and then, in `after()`,
 * ask Rust's plan (`POST checkout/return-plan` / `checkout/recover-plan`, one read-only snapshot,
 * writes nothing, never calls a gateway) and log how its redirect compares with the one sent.
 * Rows go to `rust_handback` (service `storefront-rs`): path `return-plan` / `recover-plan`,
 * reason `same`, `differs` (plus a `<path>:location` row with both sides), `confirm-failed`
 * (TS could not ask the gateway, so its answer is not comparable) or Rust's hand-back reason.
 *
 * Asked after the answer on purpose: TS records the gateway's status first, and Rust reads the
 * row it left. Off, nothing is asked; every failure is swallowed.
 */

const PLAN_TIMEOUT_MS = 3000

/** `STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1` with a Rust server configured. */
export function routesShadowOn(): boolean {
  return process.env.STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW?.trim() === '1' && !!rustEnv().url
}

/** A signed view token changes every time it is minted: compare the rest. */
export function normaliseLocation(location: string | null): string {
  return (location ?? '').replace(/([?&])t=[^&]*/g, '$1t=*')
}

async function askPlan(
  action: 'checkout/return-plan' | 'checkout/recover-plan',
  storeId: string,
  requestHeaders: Headers,
  body: Record<string, unknown>,
): Promise<{ plan: Record<string, unknown> | null; fallback: string | null }> {
  const { url } = rustEnv()
  const out = new Headers(requestHeaders)
  out.set('content-type', 'application/json')
  const result = await askRustAction({
    url,
    timeoutMs: PLAN_TIMEOUT_MS,
    secret: settingsSecret(),
    storeId,
    host: requestHeaders.get('host') ?? '',
    action,
    method: 'POST',
    body: new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer,
    headers: out,
  })
  if (!result.response) return { plan: null, fallback: result.reason ?? 'no answer' }
  const plan = (await result.response.json().catch(() => null)) as Record<string, unknown> | null
  return { plan, fallback: plan ? null : 'answer not JSON' }
}

export type ReturnAsk = {
  provider: string
  method: string
  query: string
  contentType: string
  /** The body exactly as the route read it (already cut to its size cap). */
  body: string
}

/** After the return route answered: compare Rust's redirect with `location`. Never throws. */
export async function shadowReturn(
  storeId: string,
  requestHeaders: Headers,
  ask: ReturnAsk,
  ts: { location: string | null; confirmFailed: boolean },
): Promise<void> {
  const path = 'return-plan'
  try {
    if (ts.confirmFailed) return logRow(path, 'confirm-failed')
    const got = await askPlan('checkout/return-plan', storeId, requestHeaders, { ...ask })
    if (!got.plan) return logRow(path, got.fallback ?? 'no plan')
    const a = normaliseLocation(ts.location)
    const b = normaliseLocation(typeof got.plan.location === 'string' ? got.plan.location : null)
    if (a === b) return logRow(path, 'same')
    await logRow(path, 'differs')
    await logRow(`${path}:location`, `ts=${a} rs=${b} status=${String(got.plan.status ?? '')}`)
  } catch (err) {
    console.warn('[rust] return-plan shadow failed', err instanceof Error ? err.message : err)
  }
}

export type RecoverGo = 'home' | 'buy-now' | 'checkout'

/** After the recover route answered: compare Rust's choice with TS's. Never throws. */
export async function shadowRecover(
  storeId: string,
  requestHeaders: Headers,
  token: string,
  ts: { go: RecoverGo; cartId: string | null },
): Promise<void> {
  const path = 'recover-plan'
  try {
    const got = await askPlan('checkout/recover-plan', storeId, requestHeaders, { token })
    if (!got.plan) return logRow(path, got.fallback ?? 'no plan')
    const rs = `${String(got.plan.go)}:${String(got.plan.cartId ?? '')}`
    const mine = `${ts.go}:${ts.cartId ?? ''}`
    if (rs === mine) return logRow(path, 'same')
    await logRow(path, 'differs')
    // Only the branch names: the cart id is not written to the log.
    await logRow(`${path}:go`, `ts=${ts.go} rs=${String(got.plan.go)}`)
  } catch (err) {
    console.warn('[rust] recover-plan shadow failed', err instanceof Error ? err.message : err)
  }
}
