import 'server-only'
import { settingsSecret } from '@commerce/config'
import { payment } from '@commerce/db'
import { and, desc, eq, notInArray } from 'drizzle-orm'
import { headers } from 'next/headers'
import { inStore } from '../store-context'
import { askRustAction } from './action'
import {
  type AttemptRow,
  comparePayPlan,
  type PayOutcome,
  type PayPlan,
  payRaced,
} from './pay-compare'
import { logRow } from './place-shadow'
import { rustEnv } from './state'

/*
 * The payment buttons in shadow (step 8): with `STOREFRONT_RS_PAY_SHADOW=1` (and
 * `STOREFRONT_RS_URL`), each action in `lib/payment-actions.ts` asks Rust's plan
 * (`POST checkout/pay-plan`, one read-only snapshot, writes nothing) just before it does the real
 * work, and afterwards compares the plan with what it did. Rows go to `rust_handback` (service
 * `storefront-rs`): `pay-plan:<action>` = `same` / `differs` / the hand-back reason, plus
 * `pay-plan:<action>:<field>` with `ts=... rs=...` for each difference.
 *
 * Rust never calls a gateway and the action never waits on Rust before its own work: the ask
 * runs on its own with a timeout, and every failure is swallowed. Off, nothing is asked.
 */

const PLAN_TIMEOUT_MS = 3000

export type PayShadowAction =
  | 'retry'
  | 'shopper-paid'
  | 'check-qr'
  | 'confirm'
  | 'pay-online'
  | 'pay-another'

/** `STOREFRONT_RS_PAY_SHADOW=1` with a Rust server configured. */
export function payShadowOn(): boolean {
  return process.env.STOREFRONT_RS_PAY_SHADOW?.trim() === '1' && !!rustEnv().url
}

export type PayAsk = { plan: PayPlan | null; fallback: string | null; startedAt: Date }

/**
 * Ask for the plan now, without waiting. `body` is what the action was given: the order number,
 * the view token and the action's inputs (the shopper's session cookie travels in the headers).
 */
export function startPayShadow(
  action: PayShadowAction,
  body: Record<string, unknown>,
): Promise<PayAsk> | null {
  if (!payShadowOn()) return null
  const startedAt = new Date()
  return (async (): Promise<PayAsk> => {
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
      action: 'checkout/pay-plan',
      method: 'POST',
      body: new TextEncoder().encode(JSON.stringify({ action, ...body })).buffer as ArrayBuffer,
      headers: out,
    })
    if (!result.response) return { plan: null, fallback: result.reason ?? 'no answer', startedAt }
    const plan = (await result.response.json().catch(() => null)) as PayPlan | null
    return { plan, fallback: plan ? null : 'answer not JSON', startedAt }
  })().catch((err: unknown) => ({
    plan: null,
    fallback: `ask failed: ${err instanceof Error ? err.message : String(err)}`,
    startedAt,
  }))
}

/** The order's gateway attempts, newest first (what the retry compare reads). */
export async function attemptRows(storeId: string, orderId: string): Promise<AttemptRow[]> {
  return inStore(storeId, (tx) =>
    tx
      .select({
        id: payment.id,
        attempt: payment.attempt,
        provider: payment.provider,
        amountPaise: payment.amountPaise,
        idempotencyKey: payment.idempotencyKey,
        purpose: payment.purpose,
        createdAt: payment.createdAt,
      })
      .from(payment)
      .where(
        and(
          eq(payment.orderId, orderId),
          notInArray(payment.provider, ['gift_card', 'store_credit']),
        ),
      )
      .orderBy(desc(payment.attempt), desc(payment.id)),
  )
}

/**
 * After the action: wait for the plan and log how it compares. `outcome` builds what TS did (it
 * may read the database); null logs the plan's answer alone. Never throws.
 */
export async function finishPayShadow(
  action: PayShadowAction,
  ask: Promise<PayAsk> | null,
  outcome: ((startedAt: Date) => Promise<PayOutcome>) | null,
): Promise<void> {
  if (!ask) return
  const path = `pay-plan:${action}`
  try {
    const got = await ask
    if (!got.plan) return logRow(path, got.fallback ?? 'no plan')
    if (!outcome) return logRow(path, 'asked')
    const done = await outcome(got.startedAt)
    if (payRaced(got.plan, done)) return logRow(path, 'raced')
    const diffs = comparePayPlan(got.plan, done)
    if (diffs.length === 0) return logRow(path, 'same')
    await logRow(path, 'differs')
    for (const d of diffs) await logRow(`${path}:${d.field}`, `ts=${d.ts} rs=${d.rs}`)
  } catch (err) {
    console.warn('[rust] pay-plan shadow failed', err instanceof Error ? err.message : err)
  }
}
