import 'server-only'
import { settingsSecret } from '@commerce/config'
import type { PlaceOrderInput } from '@commerce/core'
import { rustHandback } from '@commerce/db'
import { sql } from 'drizzle-orm'
import { headers } from 'next/headers'
import { db } from '../db'
import { inStore } from '../store-context'
import { askRustAction } from './action'
import {
  comparePlacePlan,
  loadWrittenOrder,
  type PlacePlan,
  type PlanDiff,
  planInputOf,
} from './place-compare'
import { rustEnv } from './state'

/*
 * placeOrder in shadow (docs/actions-plan.md item 3): with `STOREFRONT_RS_PLACE_SHADOW=1` (and
 * `STOREFRONT_RS_URL`), checkout asks Rust's place plan for the same input just before TS places
 * the order, and once the order is placed compares the plan with what TS wrote. Differences go to
 * the hand-back log (`rust_handback`, service `storefront-rs`, path `place-plan:<field>`).
 *
 * The plan is asked BEFORE placeOrder on purpose: Rust reads one snapshot, so it sees the cart,
 * stock and earlier orders as TS found them (asked afterwards it would find the cart converted
 * and the stock already held). It never waits on anything of the order's: the request runs on
 * its own with a timeout, every failure is swallowed, and nothing is awaited before the order.
 */

const SERVICE = 'storefront-rs'
/** The plan reads a few dozen rows; past this it is not worth waiting for. */
const PLAN_TIMEOUT_MS = 4000
/** Longest reason kept in the log row. */
const REASON_MAX = 200

/** `STOREFRONT_RS_PLACE_SHADOW=1` with a Rust server configured. */
export function placeShadowOn(): boolean {
  return process.env.STOREFRONT_RS_PLACE_SHADOW?.trim() === '1' && !!rustEnv().url
}

/** Rust's answer: the plan, or why it handed back. */
export type ShadowAsk = { plan: PlacePlan | null; fallback: string | null; startedAt: Date }

/**
 * Ask for the plan now, without waiting: call it just before `placeOrderAndPay`. Never throws;
 * null when shadowing is off.
 */
export function startPlaceShadow(input: PlaceOrderInput): Promise<ShadowAsk> | null {
  if (!placeShadowOn()) return null
  const startedAt = new Date()
  const ask = (async (): Promise<ShadowAsk> => {
    const { url } = rustEnv()
    const h = await headers()
    const out = new Headers(h)
    out.set('content-type', 'application/json')
    const result = await askRustAction({
      url,
      timeoutMs: PLAN_TIMEOUT_MS,
      secret: settingsSecret(),
      storeId: h.get('x-store-id') ?? '',
      host: h.get('host') ?? '',
      action: 'checkout/place-plan',
      method: 'POST',
      body: new TextEncoder().encode(JSON.stringify(planInputOf(input))).buffer as ArrayBuffer,
      headers: out,
    })
    if (!result.response) return { plan: null, fallback: result.reason ?? 'no answer', startedAt }
    const plan = (await result.response.json().catch(() => null)) as PlacePlan | null
    return { plan, fallback: plan ? null : 'answer not JSON', startedAt }
  })().catch((err: unknown) => ({
    plan: null,
    fallback: `ask failed: ${err instanceof Error ? err.message : String(err)}`,
    startedAt,
  }))
  return ask
}

/** One row of the hand-back log, counted per day like `apps/storefront-rs/src/gaps.rs` does. */
export async function logRow(path: string, reason: string): Promise<void> {
  await db()
    .insert(rustHandback)
    .values({
      day: sql`(now() at time zone 'Asia/Kolkata')::date`,
      service: SERVICE,
      path,
      reason: reason.slice(0, REASON_MAX),
      hits: 1,
    })
    .onConflictDoUpdate({
      target: [rustHandback.day, rustHandback.service, rustHandback.path, rustHandback.reason],
      set: { hits: sql`${rustHandback.hits} + 1`, lastAt: sql`now()` },
    })
}

/** Fields that hold the shopper's own words or contact: logged as differing, never shown. */
const PRIVATE_FIELDS = new Set([
  'order.email',
  'order.phone',
  'order.customerNote',
  'order.buyerBusinessName',
  'order.buyerGstin',
  'order.checkoutDeviceId',
  // The courier-request note quotes what the shopper typed.
  'notes',
])

/** The rows for one compared order: a tally, then one per differing field. */
export function shadowRows(ask: ShadowAsk, diffs: PlanDiff[] | null): [string, string][] {
  if (!ask.plan) return [['place-plan', ask.fallback ?? 'no plan']]
  if (!diffs) return [['place-plan', 'order not found']]
  if (diffs.length === 0) return [['place-plan', 'same']]
  return [
    ['place-plan', 'differs'],
    ...diffs.map((d): [string, string] => [
      `place-plan:${d.field}`,
      PRIVATE_FIELDS.has(d.field) ? 'ts=* rs=*' : `ts=${d.ts} rs=${d.rs}`,
    ]),
  ]
}

/**
 * After the order is placed (run it in `after()`): wait for the plan, read what TS wrote and log
 * the differences. Never throws.
 */
export async function finishPlaceShadow(
  ask: Promise<ShadowAsk> | null,
  storeId: string,
  orderId: string,
): Promise<void> {
  if (!ask) return
  try {
    const got = await ask
    const written = got.plan
      ? await inStore(storeId, (tx) => loadWrittenOrder(tx, orderId, got.startedAt))
      : null
    const diffs = got.plan && written ? comparePlacePlan(got.plan, written) : null
    for (const [path, reason] of shadowRows(got, diffs)) await logRow(path, reason)
  } catch (err) {
    console.warn('[rust] place-plan shadow failed', err instanceof Error ? err.message : err)
  }
}
