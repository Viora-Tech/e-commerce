import 'server-only'
import { settingsSecret } from '@commerce/config'
import { askRustAction } from './action'
import { logRow } from './place-shadow'
import { compareLocations } from './routes-compare'
import { rustEnv } from './state'

/*
 * The checkout's redirect routes in shadow (step 9, docs/handoff/changes/2027-01-03-rs-checkout-step-9.md
 * and -9b.md): with `STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1` (and `STOREFRONT_RS_URL`),
 * `/checkout/return/<provider>`, `/checkout/recover/<token>`, `/checkout/back/<number>` and
 * `/checkout/start` answer the shopper exactly as before and then, in `after()`, ask Rust's plan
 * (`POST checkout/<return|recover|back|start>-plan`, one read-only snapshot, writes nothing,
 * never calls a gateway) and log how its redirect compares with the one sent.
 * Rows go to `rust_handback` (service `storefront-rs`): path `<route>-plan`, reason `same`,
 * `differs` (plus a `<path>:location` / `<path>:go` row with both sides, tokens and hand-off ids
 * left out, routes-compare.ts), `confirm-failed` (return: TS could not ask the gateway),
 * `rate-limited` (back: TS did not ask the gateway), or Rust's hand-back reason.
 *
 * Asked after the answer on purpose: TS records the gateway's status first, and Rust reads the
 * row it left. Off, nothing is asked; every failure is swallowed.
 */

const PLAN_TIMEOUT_MS = 3000

/** `STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW=1` with a Rust server configured. */
export function routesShadowOn(): boolean {
  return process.env.STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW?.trim() === '1' && !!rustEnv().url
}

async function askPlan(
  action:
    | 'checkout/return-plan'
    | 'checkout/recover-plan'
    | 'checkout/back-plan'
    | 'checkout/start-plan',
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
    const cmp = compareLocations(ts.location, got.plan.location)
    if (cmp.same) return logRow(path, 'same')
    await logRow(path, 'differs')
    await logRow(`${path}:location`, `${cmp.detail} status=${String(got.plan.status ?? '')}`)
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
  ts: { go: RecoverGo; cartId: string | null; location: string | null },
): Promise<void> {
  const path = 'recover-plan'
  try {
    const got = await askPlan('checkout/recover-plan', storeId, requestHeaders, { token })
    if (!got.plan) return logRow(path, got.fallback ?? 'no plan')
    const rs = `${String(got.plan.go)}:${String(got.plan.cartId ?? '')}`
    const mine = `${ts.go}:${ts.cartId ?? ''}`
    const cmp = compareLocations(ts.location, got.plan.location)
    if (rs === mine && cmp.same) return logRow(path, 'same')
    await logRow(path, 'differs')
    // Only the branch names: the cart id is not written to the log.
    if (rs !== mine) await logRow(`${path}:go`, `ts=${ts.go} rs=${String(got.plan.go)}`)
    if (!cmp.same) await logRow(`${path}:location`, cmp.detail)
  } catch (err) {
    console.warn('[rust] recover-plan shadow failed', err instanceof Error ? err.message : err)
  }
}

/** What `leaveUnpaidPayment` answered on the back route, or null when it was not asked. */
export type BackLeft = 'paid' | 'reopen' | 'stay' | null

/**
 * After the back route answered: compare Rust's redirect with `location`. A rate-limited visit
 * (TS did not ask the gateways) is only counted. `left` is written beside a difference: `stay`
 * can be a gateway TS could not reach, which Rust cannot see. Never throws.
 */
export async function shadowBack(
  storeId: string,
  requestHeaders: Headers,
  ask: { number: string; query: string },
  ts: { location: string | null; left: BackLeft; limited: boolean },
): Promise<void> {
  const path = 'back-plan'
  try {
    if (ts.limited) return logRow(path, 'rate-limited')
    const got = await askPlan('checkout/back-plan', storeId, requestHeaders, { ...ask })
    if (!got.plan) return logRow(path, got.fallback ?? 'no plan')
    const cmp = compareLocations(ts.location, got.plan.location)
    if (cmp.same) return logRow(path, 'same')
    await logRow(path, 'differs')
    await logRow(
      `${path}:location`,
      `${cmp.detail} left=${ts.left ?? '-'}/${String(got.plan.left ?? '-')}`,
    )
  } catch (err) {
    console.warn('[rust] back-plan shadow failed', err instanceof Error ? err.message : err)
  }
}

/** After the start route answered: compare Rust's redirect with `location`. Never throws. */
export async function shadowStart(
  storeId: string,
  requestHeaders: Headers,
  ask: { query: string },
  ts: { location: string | null },
): Promise<void> {
  const path = 'start-plan'
  try {
    const got = await askPlan('checkout/start-plan', storeId, requestHeaders, { ...ask })
    if (!got.plan) return logRow(path, got.fallback ?? 'no plan')
    const cmp = compareLocations(ts.location, got.plan.location)
    if (cmp.same) return logRow(path, 'same')
    await logRow(path, 'differs')
    await logRow(`${path}:location`, cmp.detail)
  } catch (err) {
    console.warn('[rust] start-plan shadow failed', err instanceof Error ? err.message : err)
  }
}
