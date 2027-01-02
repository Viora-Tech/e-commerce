import {
  address,
  type Db,
  order,
  orderLine,
  payment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import {
  type CheckoutSession,
  type CreatePaymentInput,
  isGatewayKeysRefused,
  keysRefusedError,
  type PaymentProvider,
  type PaymentShipping,
  readableError,
} from '@commerce/payments'
import { and, desc, eq, isNull, notInArray } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { storefrontOriginFor } from '../domains/origin'
import { CommerceError } from '../errors'
import { isOpenCheckoutDraft } from '../order/checkout-draft'
import { INDIAN_STATE_NAMES } from '../tax/states'
import { hasPaymentTriesLeft } from './attempt-cap'
import { refundTaken } from './attempt-refund'
import { captureModeFor } from './capture'
import { applyPaymentStatus } from './confirm'
import { type FallbackTry, runWithFallbacks } from './fallback'
import { noteGatewayKeysRefused } from './gateway-health'
import { isGatewayProvider, type OnlineMethodId } from './methods'
import { placeholderRef } from './placeholder-ref'
import { attemptPresentment } from './presentment-charge'
import { methodsForGateway } from './routing'
import { parsePaymentSettings } from './settings'
import { SPLIT_TENDER_PROVIDERS } from './split-tender'
import { OPEN_ATTEMPT_STATUSES, type PaymentRowStatus } from './transitions'

/*
 * Payment attempts. Each try at paying an order is its own `payment` row with
 * its own idempotency key; a failed try stays as history and a retry adds a
 * row. The gateway is only ever called after the transaction that reserved
 * stock has committed, so a slow gateway never holds inventory row locks.
 *
 * Pattern from Saleor's TransactionItem (BSD-3), one row per attempt with an
 * idempotency key, and Medusa's payment session `idempotency_key` (MIT).
 */

export type PaymentAttempt = typeof payment.$inferSelect

export type StartedPayment = {
  attemptId: string
  status: PaymentRowStatus
  /** How the storefront continues; null when the gateway could not be reached. */
  session: CheckoutSession | null
  /** True when this call captured the money (providers that capture at creation). */
  becameCaptured: boolean
  error: string | null
  /**
   * The gateway refused the store's API keys (a merchant configuration error, not the
   * shopper's): checkout offers another way to pay on the same order instead of a retry.
   */
  keysRefused?: boolean | undefined
}

export class PaymentNotRetryable extends CommerceError {
  constructor(orderId: string, reason: string, storeId?: string) {
    super('PAYMENT_NOT_RETRYABLE', `Order ${orderId} cannot take a new payment: ${reason}`, {
      storeId,
    })
  }
}

/** `<orderId>:<attempt>`: unique per store, so one attempt can never be recorded twice. */
export const attemptKey = (orderId: string, attempt: number): string => `${orderId}:${attempt}`

/** Until the gateway answers, the reference is our own placeholder. */

/** The gateway attempts on an order, newest first. Gift card and store credit payments are not attempts. */
export async function paymentAttempts(ctx: StoreContext, orderId: string) {
  return ctx.tx
    .select()
    .from(payment)
    .where(
      and(eq(payment.orderId, orderId), notInArray(payment.provider, [...SPLIT_TENDER_PROVIDERS])),
    )
    .orderBy(desc(payment.attempt), desc(payment.id))
}

/** Record a new attempt as `created`. The caller starts it with `startPaymentAttempt` after commit. */
export async function createPaymentAttempt(
  ctx: StoreContext,
  input: {
    orderId: string
    provider: string
    amountPaise: number
    /** `balance` collects a deposit pre-order's balance; it sits beside the deposit's capture. */
    purpose?: 'order' | 'balance' | undefined
  },
): Promise<PaymentAttempt> {
  const [latest] = await paymentAttempts(ctx, input.orderId)
  const attempt = (latest?.attempt ?? 0) + 1
  const key = attemptKey(input.orderId, attempt)
  const [row] = await ctx.tx
    .insert(payment)
    .values({
      storeId: ctx.storeId,
      orderId: input.orderId,
      provider: input.provider,
      providerRef: placeholderRef(key),
      status: 'created',
      amountPaise: input.amountPaise,
      attempt,
      idempotencyKey: key,
      purpose: input.purpose ?? 'order',
      multiCapture: input.purpose === 'balance',
    })
    .returning()
  if (!row) throw new Error('payment attempt insert returned nothing')
  return row
}

/** An order address as the gateways take it; `stateName` for lenders that want names (Snapmint). */
const paymentAddress = (a: typeof address.$inferSelect): PaymentShipping => ({
  name: a.name,
  line1: a.line1,
  line2: a.line2 ?? undefined,
  city: a.city,
  state: a.stateCode,
  stateName: INDIAN_STATE_NAMES[a.stateCode.toUpperCase()],
  postalCode: a.pincode,
  country: a.country,
})

/**
 * Claim the attempt (only one caller gets to ask the gateway), and gather what
 * the gateway needs from the order. Null when someone else already claimed it.
 */
async function claimAttempt(
  ctx: StoreContext,
  attemptId: string,
  methodsOverride?: OnlineMethodId[] | undefined,
  shopperIp?: string | undefined,
  /** The provider charges in a market's currency (`PaymentProvider.chargesPresentment`). */
  chargesPresentment = false,
) {
  const [claimed] = await ctx.tx
    .update(payment)
    .set({ gatewayRequestedAt: new Date() })
    .where(
      and(
        eq(payment.id, attemptId),
        eq(payment.status, 'created'),
        isNull(payment.gatewayRequestedAt),
      ),
    )
    .returning()
  if (!claimed) return null
  const request = await paymentRequestFor(ctx, claimed, {
    methods: methodsOverride,
    shopperIp,
    chargesPresentment,
  })
  // Markets: an order placed on /us is charged in dollars, as its checkout showed it, by a
  // provider that can (Razorpay, a bank transfer abroad); the row records what was asked.
  if (request.presentment) {
    await ctx.tx
      .update(payment)
      .set({ currency: request.presentment.currency, amountMinor: request.presentment.amountMinor })
      .where(eq(payment.id, claimed.id))
  }
  return { attempt: claimed, request }
}

/**
 * What the gateway is asked to start for this attempt, from the order as it is now: read only
 * (no claim, no write). `claimAttempt` sends exactly this; the Pay-press shadow (storefront,
 * `STOREFRONT_RS_PLACE_ORDER_SHADOW`) reads it back after TS started the attempt, to compare it
 * with Rust's (checkout step 11).
 */
export async function paymentRequestFor(
  ctx: StoreContext,
  attempt: PaymentAttempt,
  options: {
    /** What the gateway's window offers instead of the store's routing (a fallback try). */
    methods?: OnlineMethodId[] | undefined
    shopperIp?: string | undefined
    /** The provider charges in a market's currency (`PaymentProvider.chargesPresentment`). */
    chargesPresentment?: boolean | undefined
  } = {},
): Promise<CreatePaymentInput> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, attempt.orderId))
  if (!o) throw new Error(`order ${attempt.orderId} missing for payment ${attempt.id}`)
  const lines = await ctx.tx
    .select({ line: orderLine, sku: variant.sku })
    .from(orderLine)
    .leftJoin(variant, eq(variant.id, orderLine.variantId))
    .where(eq(orderLine.orderId, o.id))
  const [ship] = o.shippingAddressId
    ? await ctx.tx.select().from(address).where(eq(address.id, o.shippingAddressId))
    : []
  const [bill] =
    o.billingAddressId && o.billingAddressId !== o.shippingAddressId
      ? await ctx.tx.select().from(address).where(eq(address.id, o.billingAddressId))
      : []
  // Redirect gateways send the shopper back to the store's own domain (`/checkout/return/...`).
  const storefrontOrigin = await storefrontOriginFor(
    ctx.tx,
    ctx.storeId,
    process.env.STOREFRONT_URL ?? 'http://localhost:3100',
  )
  // A gateway's window offers only the methods the merchant turned on and routed to it, in
  // their order; a fallback try offers what the gateway that failed was going to.
  const gateway = isGatewayProvider(attempt.provider)
    ? await gatewayOptions(ctx, attempt.provider)
    : null
  const methods = options.methods ?? gateway?.methods
  // Payment capture (#150): an order's checkout payment only authorises when the store chose
  // manual capture for this gateway; a pre-order balance is always captured at once.
  const capture =
    gateway?.capture === 'manual' && attempt.purpose !== 'balance' ? 'manual' : undefined
  const presentment =
    options.chargesPresentment === true ? attemptPresentment(o, attempt.amountPaise) : null
  return {
    orderId: o.id,
    // A checkout draft has no order number yet: the gateway shows its draft number (#D57).
    orderNumber: o.status === 'draft' ? undefined : o.number,
    draftNumber: o.status === 'draft' ? (o.draftNumber ?? undefined) : undefined,
    amountPaise: attempt.amountPaise,
    currency: 'INR',
    ...(presentment ? { presentment } : {}),
    idempotencyKey: attempt.idempotencyKey ?? attemptKey(o.id, attempt.attempt),
    customer: {
      email: o.email ?? undefined,
      phone: o.phone ?? undefined,
      name: ship?.name,
      // The browser that placed the order; a retry from another place passes its own.
      ip: options.shopperIp ?? o.tracking?.ip ?? undefined,
    },
    shipping: ship ? paymentAddress(ship) : undefined,
    billing: bill ? paymentAddress(bill) : undefined,
    storefrontOrigin,
    lines: lines.map(({ line: l, sku }) => ({
      title:
        l.variantTitle && l.variantTitle !== 'Default'
          ? `${l.title ?? ''} / ${l.variantTitle}`
          : (l.title ?? ''),
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      sku: sku ?? undefined,
    })),
    merchantName: gateway?.merchantName,
    methods,
    ...(capture ? { capture } : {}),
  }
}

/**
 * Online methods on for this store and routed to this gateway (undefined for stores that never
 * saved the method row: the gateway then shows everything it has), and its capture mode.
 */
async function gatewayOptions(ctx: StoreContext, gatewayId: string) {
  const [s] = await ctx.tx
    .select({ name: store.name, payments: store.payments })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  const settings = parsePaymentSettings(s?.payments)
  const on = methodsForGateway(settings, gatewayId)
  return {
    merchantName: s?.name,
    methods: on?.length ? on : undefined,
    capture: captureModeFor(settings, gatewayId),
  }
}

export const sessionOf = (p: PaymentAttempt): CheckoutSession | null =>
  (p.checkoutSession as CheckoutSession | null) ?? null

/** What is recorded for an attempt, without asking the gateway. */
export function attemptSnapshot(p: PaymentAttempt): StartedPayment {
  return {
    attemptId: p.id,
    status: p.status,
    session: sessionOf(p),
    becameCaptured: false,
    error: p.error,
  }
}

async function markFailed(db: Db, storeId: string, attemptId: string, error: string) {
  return withStore(db, storeId, async (tx) => {
    const [row] = await tx
      .update(payment)
      .set({ status: 'failed', error })
      .where(and(eq(payment.id, attemptId), eq(payment.status, 'created')))
      .returning()
    return row ?? (await tx.select().from(payment).where(eq(payment.id, attemptId)))[0] ?? null
  })
}

/** Gateway SDKs reject with plain objects; `String()` stored those as "[object Object]". */
const message = readableError

/** Rejects when the gateway has not answered in `ms`; no limit when `ms` is undefined. */
function withTimeout<T>(work: Promise<T>, ms: number | undefined, gatewayId: string): Promise<T> {
  if (!ms) return work
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${gatewayId} did not answer in ${Math.round(ms / 1000)}s`)),
      ms,
    )
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

export type StartOptions = {
  /** What the gateway's window offers instead of the store's routing (a fallback try). */
  methods?: OnlineMethodId[] | undefined
  /** Give up on a gateway that has not opened the payment in this long. */
  timeoutMs?: number | undefined
  /** The shopper's IP for this try (lenders such as Snapmint need it); else the order's own. */
  shopperIp?: string | undefined
}

/**
 * Ask the gateway for this attempt, outside any transaction that holds stock
 * locks, then record the answer in a short transaction of its own.
 *
 * - Someone else already started it: returns what is recorded, calls nothing.
 * - The gateway throws: the attempt becomes `failed` with the error; the order
 *   stays placed with its stock held, and the shopper can retry.
 * - Recording the answer fails: money a capture-at-creation provider took is
 *   refunded, and the attempt is marked failed.
 */
export async function startPaymentAttempt(
  db: Db,
  storeId: string,
  attemptId: string,
  provider: PaymentProvider,
  log: Pick<Console, 'error'> = console,
  options: StartOptions = {},
): Promise<StartedPayment> {
  const claim = await withStore(db, storeId, (tx) =>
    claimAttempt(
      { storeId, tx },
      attemptId,
      options.methods,
      options.shopperIp,
      provider.chargesPresentment === true,
    ),
  )
  if (!claim) {
    const current = await withStore(
      db,
      storeId,
      async (tx) => (await tx.select().from(payment).where(eq(payment.id, attemptId)))[0],
    )
    if (!current) throw new Error(`payment attempt ${attemptId} not found`)
    return attemptSnapshot(current)
  }

  let result: Awaited<ReturnType<PaymentProvider['createPayment']>>
  try {
    result = await withTimeout(
      provider.createPayment(claim.request),
      options.timeoutMs,
      provider.id,
    )
  } catch (err) {
    // Refused keys are the merchant's to fix: the gateway is marked unhealthy (checkout hides it)
    // and the owner hears once. That bookkeeping never fails the shopper's checkout.
    const refused = isGatewayKeysRefused(err)
    const error = refused ? keysRefusedError(message(err)) : message(err)
    const failed = await markFailed(db, storeId, attemptId, error)
    if (refused) {
      await noteGatewayKeysRefused(db, storeId, provider.id, message(err)).catch((e: unknown) =>
        log.error('[payments] could not record refused gateway keys', e),
      )
    }
    return {
      attemptId,
      status: failed?.status ?? 'failed',
      session: null,
      becameCaptured: false,
      error,
      keysRefused: refused,
    }
  }

  try {
    return await withStore(db, storeId, async (tx) => {
      const ctx = { storeId, tx }
      // Reference and session first, then the status through the one forward-only path.
      await tx
        .update(payment)
        .set({
          providerRef: result.providerRef,
          checkoutSession: result.session,
          providerPaymentId: result.status === 'captured' ? result.providerRef : null,
        })
        .where(eq(payment.id, attemptId))
      const applied = await applyPaymentStatus(ctx, {
        paymentId: attemptId,
        status: result.status,
        providerPaymentId: result.status === 'captured' ? result.providerRef : null,
      })
      if (!applied) throw new Error(`payment attempt ${attemptId} vanished`)
      return {
        attemptId,
        status: applied.payment.status,
        session: result.session,
        becameCaptured: applied.becameCaptured,
        error: null,
      }
    })
  } catch (err) {
    log.error('[payments] could not record gateway answer', err)
    let error = message(err)
    // Only money actually taken needs returning; providerRef doubles as the
    // payment id for providers that capture at creation.
    if (result.status !== 'pending' && result.status !== 'failed') {
      const owed = await refundTaken(
        provider,
        attemptId,
        result.providerRef,
        { amountPaise: claim.attempt.amountPaise, presentment: claim.request.presentment },
        log,
      )
      if (owed) error = `${error}. ${owed}`
    }
    // Always: an attempt left `created` with gateway_requested_at set can never be claimed again.
    await markFailed(db, storeId, attemptId, error)
    return {
      attemptId,
      status: 'failed',
      session: null,
      becameCaptured: false,
      error,
    }
  }
}

/**
 * A failed attempt's next try on another gateway: same order, amount and
 * purpose, a new attempt number and idempotency key. Null when the order was
 * paid, cancelled or retried meanwhile (the order row is locked meanwhile).
 */
async function reopenOnGateway(
  db: Db,
  storeId: string,
  failedAttemptId: string,
  providerId: string,
): Promise<string | null> {
  return withStore(db, storeId, async (tx) => {
    const [failed] = await tx.select().from(payment).where(eq(payment.id, failedAttemptId))
    if (failed?.status !== 'failed') return null
    const [o] = await tx.select().from(order).where(eq(order.id, failed.orderId)).for('update')
    if (!o || !(o.status === 'open' || isOpenCheckoutDraft(o)) || o.checkoutPaidAt) return null
    const [latest] = await paymentAttempts({ storeId, tx }, failed.orderId)
    if (latest?.id !== failed.id) return null
    const next = await createPaymentAttempt(
      { storeId, tx },
      {
        orderId: failed.orderId,
        provider: providerId,
        amountPaise: failed.amountPaise,
        purpose: failed.purpose === 'balance' ? 'balance' : 'order',
      },
    )
    return next.id
  })
}

/**
 * `startPaymentAttempt`, and when the gateway cannot open the payment (an
 * error or no answer in `timeoutMs`), the next active gateway in the
 * merchant's fallback order on a fresh attempt (audit #150). Every try is its
 * own `payment` row with its own gateway, idempotency key and webhook route.
 */
export async function startPaymentWithFallback(
  db: Db,
  storeId: string,
  attemptId: string,
  provider: PaymentProvider,
  fallbacks: FallbackTry<PaymentProvider>[],
  options: { timeoutMs?: number | undefined; shopperIp?: string | undefined } = {},
  log: Pick<Console, 'error'> = console,
): Promise<StartedPayment> {
  return runWithFallbacks({ attemptId, provider }, fallbacks, {
    start: (id, p, methods) =>
      startPaymentAttempt(db, storeId, id, p, log, {
        methods,
        timeoutMs: options.timeoutMs,
        shopperIp: options.shopperIp,
      }),
    reopen: (failedId, p) => reopenOnGateway(db, storeId, failedId, p.id),
  })
}

/**
 * Open a new attempt on an order whose latest attempt failed or was cancelled.
 * The order row is locked, so two taps on "Retry payment" make one attempt:
 * the second finds the first one open and gets it back.
 */
export async function retryPayment(
  ctx: StoreContext,
  orderId: string,
): Promise<{ attempt: PaymentAttempt; created: boolean }> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, orderId)).for('update')
  if (!o) throw new PaymentNotRetryable(orderId, 'not found', ctx.storeId)
  // A checkout draft waits for its money like an open order does, until it expires.
  if (o.status !== 'open' && !isOpenCheckoutDraft(o)) {
    throw new PaymentNotRetryable(orderId, o.draftExpiredAt ? 'expired' : o.status, ctx.storeId)
  }
  if (o.checkoutPaidAt) throw new PaymentNotRetryable(orderId, 'already paid', ctx.storeId)
  // Balance attempts on a pre-order are a separate collection, never retried from here.
  const attempts = (await paymentAttempts(ctx, orderId)).filter((a) => a.purpose === 'order')
  const latest = attempts[0]
  if (!latest) throw new PaymentNotRetryable(orderId, 'no payment to retry', ctx.storeId)
  if (attempts.some((a) => a.status === 'captured' && !a.refundNeeded)) {
    throw new PaymentNotRetryable(orderId, 'already paid', ctx.storeId)
  }
  if ((OPEN_ATTEMPT_STATUSES as readonly string[]).includes(latest.status)) {
    return { attempt: latest, created: false }
  }
  // Card testing guard (`attempt-cap.ts`): too many declines this hour, no new gateway order.
  if (!(await hasPaymentTriesLeft(ctx, orderId))) {
    throw new PaymentNotRetryable(orderId, 'too many failed payments', ctx.storeId)
  }
  const attempt = await createPaymentAttempt(ctx, {
    orderId,
    provider: latest.provider,
    amountPaise: latest.amountPaise,
  })
  return { attempt, created: true }
}
