/**
 * The money steps worker-rs hands to TS (apps/worker-rs/docs/jobs.md, the money sweeps). Rust
 * walks the stores and does the plain parts itself; each op here runs, for one store or one
 * order, the same core function the TS worker runs, with the providers resolved exactly as the
 * TS sweep resolves them. Cancelling an order, marking a payment captured, refunding, booking a
 * courier and billing merchants stay in TS (money code shared with the admin), so stock, money
 * and order statuses cannot drift between the two workers.
 *
 * Requests (render.ts routes every `money:*` op here):
 *   { op: 'money:unpaidExpire', storeId }        -> { outcomes } (`expireUnpaidOrders`, gateways
 *     asked; providers: OAuth refresh + `resolveStartedPaymentProviders`, as payments-expiry.ts)
 *   { op: 'money:draftRecover', storeId }        -> { outcomes } (`recoverPaidCheckoutDrafts`)
 *   { op: 'money:manualFollowUp', storeId }      -> { outcomes } (`runManualFollowUp`)
 *   { op: 'money:codSweep', storeId }            -> { flagged, cancelled } (`runCodConfirmationSweep`)
 *   { op: 'money:payOnline', storeId }           -> { reminded } (`runPayOnlineReminders`)
 *   { op: 'money:balanceRequest', storeId, orderId, nowMs } -> {} (`requestBalance`)
 *   { op: 'money:balanceExpire', storeId, orderId, nowMs }  -> { outcome } (`expireUnpaidBalance`,
 *     providers from `resolvePaymentProviders`, as preorder-balance.ts)
 *   { op: 'money:orderPush', storeId }           -> { pushed, failed } (one store of order-push.ts)
 *   { op: 'money:savedOrders', storeId }         -> {} (`cancelSavedOrders`, one store)
 *   { op: 'money:billing', part }                -> { result } (billing.ts: `runBillingSweep`,
 *     `runAppRenewals`, `runUsageBilling`, `runUsageReminders`, `runFairUseCheck`)
 */
import type { Db, StoreTx } from '../../../packages/db/src/index.ts'

type MoneyRequest = {
  op: string
  storeId?: string
  orderId?: string
  nowMs?: number
  part?: string
}

const secret = () => process.env.SETTINGS_SECRET ?? ''

function need(v: string | undefined, name: string): string {
  if (!v) throw new Error(`${name} is required`)
  return v
}

/** The courier lists order-push.ts builds for one store (`couriersOf`). */
async function couriersOf(tx: StoreTx, storeId: string) {
  const core = await import('../../../packages/core/src/index.ts')
  const { registriesForStore } = await import('../../../packages/core/src/plugins/registries.ts')
  const { store } = await import('../../../packages/db/src/index.ts')
  const { eq } = await import('drizzle-orm')
  const [s] = await tx.select({ shipping: store.shipping, name: store.name }).from(store).where(eq(store.id, storeId))
  const settings = core.parseShippingSettings(s?.shipping)
  const { shipping } = await registriesForStore(tx, storeId)
  return {
    name: s?.name ?? '',
    settings,
    connected: core.connectedShippingProviders(shipping, settings, secret()).providers,
    active: core.activeShippingProviders(shipping, settings, secret()).providers,
  }
}

let guarded = false

/**
 * Tests only (the parity harness sets WRS_COURIER_FAKE): loopback calls (the gateways' *_BASE_URL
 * fakes) pass, a courier's https://host/path goes to <fake>/courier/host/path, anything else
 * throws. Installed on the first money op, so other render ops keep the plain fetch.
 */
function guardFetchForTests() {
  const fake = process.env.WRS_COURIER_FAKE
  if (guarded || !fake) return
  if (!fake.startsWith('http://127.0.0.1:')) throw new Error('WRS_COURIER_FAKE must be a local fake server')
  guarded = true
  const real = globalThis.fetch
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.startsWith('http://127.0.0.1:')) return real(input as never, init)
    const m = /^https:\/\/([^/]+)(\/.*)?$/.exec(url)
    if (!m) throw new Error(`refused a call to ${url} (WRS_COURIER_FAKE)`)
    return real(`${fake}/courier/${m[1]}${m[2] ?? ''}`, init)
  }) as typeof fetch
}

export async function moneyOp(db: Db, req: MoneyRequest): Promise<Record<string, unknown>> {
  guardFetchForTests()
  const core = await import('../../../packages/core/src/index.ts')
  const { withStore, store } = await import('../../../packages/db/src/index.ts')
  const { eq } = await import('drizzle-orm')
  const { registriesForStore } = await import('../../../packages/core/src/plugins/registries.ts')
  const { providersFor } = await import('../../worker/src/payment-fees.ts')
  switch (req.op) {
    case 'money:unpaidExpire':
    case 'money:draftRecover': {
      const storeId = need(req.storeId, 'storeId')
      // OAuth refresh first, then every gateway a started payment may be on (payments-expiry.ts).
      const providers = await providersFor(db, storeId, secret())
      const outcomes =
        req.op === 'money:unpaidExpire'
          ? await core.expireUnpaidOrders(db, storeId, providers)
          : await core.recoverPaidCheckoutDrafts(db, storeId, providers)
      return { ok: true, outcomes }
    }
    case 'money:manualFollowUp':
      return { ok: true, outcomes: await core.runManualFollowUp(db, need(req.storeId, 'storeId')) }
    case 'money:codSweep':
      return { ok: true, ...(await core.runCodConfirmationSweep(db, need(req.storeId, 'storeId'))) }
    case 'money:payOnline':
      return { ok: true, reminded: await core.runPayOnlineReminders(db, need(req.storeId, 'storeId')) }
    case 'money:balanceRequest': {
      const storeId = need(req.storeId, 'storeId')
      const orderId = need(req.orderId, 'orderId')
      const now = new Date(req.nowMs ?? Date.now())
      await withStore(db, storeId, (tx) => core.requestBalance({ storeId, tx }, orderId, { now }))
      return { ok: true }
    }
    case 'money:balanceExpire': {
      const storeId = need(req.storeId, 'storeId')
      const orderId = need(req.orderId, 'orderId')
      const now = new Date(req.nowMs ?? Date.now())
      // As preorder-balance.ts: the enabled gateways (no OAuth refresh), and the store's rule.
      const { providers, settings } = await withStore(db, storeId, async (tx) => {
        const [s] = await tx.select({ payments: store.payments, preorder: store.preorder }).from(store).where(eq(store.id, storeId))
        const { payments } = await registriesForStore(tx, storeId)
        return {
          providers: core.resolvePaymentProviders(payments, core.parsePaymentSettings(s?.payments), secret()).providers,
          settings: core.parsePreorderStoreSettings(s?.preorder),
        }
      })
      return { ok: true, outcome: await core.expireUnpaidBalance(db, storeId, orderId, providers, settings, now) }
    }
    case 'money:orderPush': {
      const storeId = need(req.storeId, 'storeId')
      const r = await withStore(db, storeId, async (tx) => {
        const { connected, active, settings, name } = await couriersOf(tx, storeId)
        if (connected.some((p) => typeof p.cancelPushedOrder === 'function')) {
          await core.cancelPushedOrders({ storeId, tx }, connected)
        }
        if (core.pushCouriers(active).length === 0) return { pushed: 0, failed: 0 }
        return core.pushPendingOrders({ storeId, tx }, active, settings, name)
      })
      return { ok: true, pushed: r.pushed, failed: r.failed }
    }
    case 'money:savedOrders': {
      const storeId = need(req.storeId, 'storeId')
      await withStore(db, storeId, async (tx) =>
        core.cancelSavedOrders({ storeId, tx }, (await couriersOf(tx, storeId)).connected),
      )
      return { ok: true }
    }
    case 'money:billing': {
      const env = await core.resolveBillingEnv(db, {
        salesStoreId: process.env.PLATFORM_SALES_STORE_ID,
        settingsSecret: secret(),
        storefrontUrl: process.env.STOREFRONT_URL || 'http://localhost:3100',
      })
      switch (req.part) {
        case 'plans':
          return { ok: true, result: await core.runBillingSweep(db, env) }
        case 'apps':
          return { ok: true, result: await core.runAppRenewals(db, env) }
        case 'fees':
          return { ok: true, result: await core.runUsageBilling(db, env) }
        case 'reminders':
          return { ok: true, result: await core.runUsageReminders(db, env) }
        case 'fairUse':
          return { ok: true, result: await core.runFairUseCheck(db) }
        default:
          throw new Error(`unknown billing part ${String(req.part)}`)
      }
    }
    default:
      throw new Error(`unknown op ${req.op}`)
  }
}
