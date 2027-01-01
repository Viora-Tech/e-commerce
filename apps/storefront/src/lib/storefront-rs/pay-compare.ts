/*
 * The payment buttons in shadow (step 8, docs/handoff/changes/2027-01-01-rust-checkout.md):
 * Rust's plan (`POST checkout/pay-plan`) against what the TypeScript action really did. Pure, so
 * the storefront's shadow (`pay-shadow.ts`) and the parity test (apps/storefront-rs/tools/
 * actions_parity/pay.parity.test.ts) compare the same way.
 */

/** What Rust answers for one action. */
export type PayPlan = {
  access?: false
  orderId?: string
  refused?: string
  reuse?: { id: string; attempt: number; provider: string; status: string }
  create?: {
    attempt: number
    provider: string
    amountPaise: number
    idempotencyKey: string
    providerRef: string
    purpose: 'order'
  }
  record?: { paymentId: string; utr: string | null }
  skip?: string
  ask?: string | { paymentId: string; provider: string }
  paymentId?: string
  signature?: 'ok' | 'bad' | 'missing'
  status?: string
}

/** The order's payment attempts after the action, as the compare reads them. */
export type AttemptRow = {
  id: string
  attempt: number
  provider: string
  amountPaise: number
  idempotencyKey: string | null
  purpose: string
  createdAt: Date
}

/** What the TypeScript action did, in the terms the plan uses. */
export type PayOutcome =
  | {
      action: 'retry'
      orderId: string | null
      attempts: AttemptRow[]
      startedAt: Date
      skipped?: string
    }
  | { action: 'shopper-paid'; orderId: string | null; recorded: boolean | null }
  | { action: 'confirm'; status: string | null }

export type PayDiff = { field: string; ts: string; rs: string }

const str = (v: unknown): string => (v === undefined ? '-' : JSON.stringify(v))

/**
 * The plan was read after TS had already written its new attempt (the ask runs beside the action,
 * never before it): Rust then reuses the attempt TS just made. Logged as `raced`, not compared.
 */
export function payRaced(plan: PayPlan, done: PayOutcome): boolean {
  if (done.action !== 'retry' || !plan.reuse) return false
  return done.attempts.some((a) => a.id === plan.reuse?.id && a.createdAt >= done.startedAt)
}

/** Differences between the plan and what TS did; empty when they agree. */
export function comparePayPlan(plan: PayPlan, done: PayOutcome): PayDiff[] {
  const out: PayDiff[] = []
  const diff = (field: string, ts: unknown, rs: unknown) => {
    if (str(ts) !== str(rs)) out.push({ field, ts: str(ts), rs: str(rs) })
  }
  if (done.action === 'confirm') {
    // A bad signature fails and a missing one stays pending, whatever the browser said (the plan's
    // `status` is where the row lands, statuses only moving forward); a good one takes the status
    // from the gateway, which the plan does not know.
    if (plan.signature === 'bad' || plan.signature === 'missing')
      diff('status', done.status, plan.status ?? null)
    else if (plan.skip) diff('status', done.status, null)
    return out
  }
  const rsAccess = plan.access !== false
  diff('access', done.orderId !== null, rsAccess)
  if (!rsAccess || done.orderId === null) return out
  diff('orderId', done.orderId, plan.orderId)
  if (done.action === 'shopper-paid') {
    diff('recorded', done.recorded, plan.record !== undefined)
    return out
  }
  // Retry: a TS exit before `retryPayment` (no gateway for the store) says nothing about the plan.
  if (done.skipped) return out
  const fresh = done.attempts.filter((a) => a.createdAt >= done.startedAt && a.purpose === 'order')
  if (plan.create) {
    const made = fresh.find((a) => a.attempt === plan.create?.attempt)
    diff('outcome', made ? 'create' : fresh.length ? 'other' : 'none', 'create')
    if (made) {
      diff('provider', made.provider, plan.create.provider)
      diff('amountPaise', made.amountPaise, plan.create.amountPaise)
      diff('idempotencyKey', made.idempotencyKey, plan.create.idempotencyKey)
    }
    diff('newAttempts', fresh.length, 1)
  } else {
    // A reuse or a refusal both leave TS with no new attempt: only a new one disagrees.
    const rsOutcome = plan.reuse ? 'reuse' : (plan.refused ?? 'none')
    diff('outcome', fresh.length ? 'create' : rsOutcome, rsOutcome)
  }
  return out
}
