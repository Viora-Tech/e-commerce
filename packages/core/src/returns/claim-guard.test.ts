/** SOURCE OF TRUTH: claim abuse tests — a blocked customer is refused (staff are not), the "N claims in M months" rule, no new claim on an item whose claim was declined, the risk counts and the pending count */
import { createDb } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { placeOrder, seedSwapShop, storeRunner } from './aftercare.fixture'
import {
  ClaimRefused,
  claimRiskFor,
  claimsBlock,
  pendingClaimCount,
  setClaimsBlocked,
  shopperClaimsClosed,
} from './claim-guard'
import { loadReturnPolicy, rejectReturn } from './service'
import { requestWarranty } from './warranty'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const inStore = storeRunner(app)
const ON = { warranty: { enabled: true } }

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

type Shop = Awaited<ReturnType<typeof seedSwapShop>>
const claim = (
  s: Shop,
  at: { orderId: string; lineId: string } = s,
  by: 'customer' | 'merchant' = 'customer',
) =>
  inStore(s.storeId, (ctx) =>
    requestWarranty(ctx, {
      orderId: at.orderId,
      orderLineId: at.lineId,
      problem: 'not_on',
      requestedBy: by,
      customerId: by === 'customer' ? s.customerId : undefined,
    }),
  )
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => (e instanceof ClaimRefused ? e.code : String(e)),
  )

describe('Block from claims', () => {
  it('refuses the customer, keeps who and when, and lets staff open one', async () => {
    const s = await seedSwapShop(owner, app, ON)
    await inStore(s.storeId, (ctx) => setClaimsBlocked(ctx, s.customerId, true, 'staff@shop.in'))
    const block = await inStore(s.storeId, (ctx) => claimsBlock(ctx, s.customerId))
    expect(block).toMatchObject({ by: 'staff@shop.in' })
    expect(await codeOf(claim(s))).toBe('CLAIM_CUSTOMER_BLOCKED')
    // Staff still take the claim for them.
    expect((await claim(s, s, 'merchant')).kind).toBe('warranty')
  })

  it('unblocking opens claims again', async () => {
    const s = await seedSwapShop(owner, app, ON)
    await inStore(s.storeId, (ctx) => setClaimsBlocked(ctx, s.customerId, true, 'a@b.in'))
    await inStore(s.storeId, (ctx) => setClaimsBlocked(ctx, s.customerId, false, 'a@b.in'))
    expect(await inStore(s.storeId, (ctx) => claimsBlock(ctx, s.customerId))).toBeNull()
    expect((await claim(s)).status).toBe('requested')
  })
})

describe('at most N claims in M months', () => {
  it('is off by default', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const policy = await inStore(s.storeId, (ctx) => loadReturnPolicy(ctx))
    expect(policy.warranty.limit).toEqual({ enabled: false, claims: 3, months: 12 })
  })

  it('refuses the claim past the limit', async () => {
    const s = await seedSwapShop(owner, app, {
      warranty: { enabled: true, limit: { enabled: true, claims: 1, months: 6 } },
    })
    await claim(s)
    const second = await placeOrder(owner, s)
    expect(await codeOf(claim(s, second))).toBe('CLAIM_LIMIT_REACHED')
    const closed = await inStore(s.storeId, async (ctx) =>
      shopperClaimsClosed(ctx, await loadReturnPolicy(ctx), s.customerId),
    )
    expect(closed).toBe('CLAIM_LIMIT_REACHED')
  })
})

describe('one claim per item', () => {
  it('no new claim on an item whose claim was declined', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await claim(s)
    await inStore(s.storeId, (ctx) => rejectReturn(ctx, r.id, 'Water damage'))
    expect(await codeOf(claim(s))).toBe('CLAIM_ITEM_REFUSED')
  })
})

describe('risk and pending counts', () => {
  it('counts claims in the last year and flags two or more', async () => {
    const s = await seedSwapShop(owner, app, ON)
    await claim(s)
    const second = await placeOrder(owner, s)
    await claim(s, second)
    const risk = await inStore(s.storeId, (ctx) => claimRiskFor(ctx, [s.customerId]))
    expect(risk.get(s.customerId)).toEqual({ claims: 2, returns: 0, risky: true })
    expect(await inStore(s.storeId, (ctx) => pendingClaimCount(ctx))).toBe(2)
  })
})
