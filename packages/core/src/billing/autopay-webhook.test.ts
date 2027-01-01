/** SOURCE OF TRUTH: AutoPay webhook retry tests — WHAT: one Razorpay charge bills the plan once through duplicates, retries after a half-finished charge, out-of-order and late events, cancelled mandates, failed payments and bad signatures; the system actor on its rows / WHY: AutoPay takes merchants' money, and Razorpay repeats and reorders webhooks (owner, 1 Jan 2027: fix the double bill first) */
import { createHmac } from 'node:crypto'
import {
  autopayMandate,
  createDb,
  order,
  payment,
  planPayment,
  storeActivity,
  usageBill,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { seedSalesStore, seedStore } from '../testing/usage-seed'
import { AUTOPAY_ACTOR, type AutopayConfig, handleAutopayWebhook } from './autopay'
import { placeSalesOrder } from './service'

const h = vi.hoisted(() => ({
  sent: [] as { storeId: string; kind: string; what: string; url: string | null }[],
  /** Steps that throw once on their next call (a crash or a lost connection mid-charge). */
  failOnce: new Set<'capture' | 'feeCancel' | 'lastStep'>(),
}))

vi.mock('./emails', async (load) => ({
  ...(await load<typeof import('./emails')>()),
  sendPlanBillEmail: async (
    _db: unknown,
    storeId: string,
    input: { kind: string; what: string; url: string | null },
  ) => {
    h.sent.push({ storeId, kind: input.kind, what: input.what, url: input.url })
    return 'sent' as const
  },
}))
vi.mock('../payments/confirm', async (load) => {
  const real = await load<typeof import('../payments/confirm')>()
  return {
    ...real,
    applyPaymentStatus: async (...args: Parameters<typeof real.applyPaymentStatus>) => {
      if (h.failOnce.delete('capture')) throw new Error('connection lost during the capture')
      return real.applyPaymentStatus(...args)
    },
  }
})
vi.mock('../order/status', async (load) => {
  const real = await load<typeof import('../order/status')>()
  return {
    ...real,
    cancelOrder: async (...args: Parameters<typeof real.cancelOrder>) => {
      if (h.failOnce.delete('feeCancel')) throw new Error('connection lost cancelling a fee order')
      return real.cancelOrder(...args)
    },
  }
})
vi.mock('../activity/store-activity', async (load) => {
  const real = await load<typeof import('../activity/store-activity')>()
  return {
    ...real,
    recordStoreActivity: async (...args: Parameters<typeof real.recordStoreActivity>) => {
      if (args[2].action === 'billing.autopay.charge' && h.failOnce.delete('lastStep'))
        throw new Error('connection lost on the last step')
      return real.recordStoreActivity(...args)
    },
  }
})

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
  h.sent.length = 0
  h.failOnce.clear()
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

/** A Razorpay test-mode double: every call recorded, subscriptions cancelled. */
function razorpay() {
  const calls: string[] = []
  const cfg: AutopayConfig = {
    keyId: 'rzp_test_dummykey',
    keySecret: 'dummy_test_secret',
    webhookSecret: 'whsec_test_dummy',
    fetch: (async (url: string) => {
      calls.push(url.replace('https://api.razorpay.com/v1', ''))
      return Response.json({ id: 'sub_w', status: 'cancelled' })
    }) as unknown as typeof fetch,
  }
  return { cfg, calls }
}

const sign = (secret: string, raw: string) => createHmac('sha256', secret).update(raw).digest('hex')

async function setup(status: 'created' | 'active' | 'halted' | 'cancelled' = 'active') {
  const billing = {
    salesStoreId: await seedSalesStore(owner),
    settingsSecret: 'test-secret-test-secret-test-secret',
    salesStorefrontUrl: 'https://sales.example.test',
  }
  const storeId = await seedStore(owner, 'asha')
  const [m] = await owner
    .insert(autopayMandate)
    .values({ storeId, plan: 'starter', interval: 'month', subscriptionId: 'sub_w', status })
    .returning()
  const { cfg, calls } = razorpay()
  const raw = (event: string, paymentId?: string) =>
    JSON.stringify({
      event,
      payload: {
        subscription: { entity: { id: 'sub_w' } },
        ...(paymentId ? { payment: { entity: { id: paymentId } } } : {}),
      },
    })
  const send = (event: string, paymentId?: string) => {
    const body = raw(event, paymentId)
    return handleAutopayWebhook(app, body, sign(cfg.webhookSecret, body), cfg, billing)
  }
  const bills = () => owner.select().from(planPayment).where(eq(planPayment.storeId, storeId))
  const salesOrders = () =>
    owner
      .select()
      .from(order)
      .where(eq(order.storeId, billing.salesStoreId as string))
  const mandate = async () =>
    (await owner.select().from(autopayMandate).where(eq(autopayMandate.storeId, storeId)))[0]
  const activity = () =>
    owner.select().from(storeActivity).where(eq(storeActivity.storeId, storeId))
  const captured = (paymentId: string) =>
    owner
      .select()
      .from(payment)
      .where(and(eq(payment.providerPaymentId, paymentId), eq(payment.status, 'captured')))
  return {
    billing,
    storeId,
    mandateId: m?.id as string,
    cfg,
    calls,
    raw,
    send,
    bills,
    salesOrders,
    mandate,
    activity,
    captured,
  }
}

describe('a charge is billed once', () => {
  it('duplicates, one after another and at once: one bill, one capture, one Activity row', async () => {
    const t = await setup('created')
    const first = await Promise.all([
      t.send('subscription.charged', 'pay_dup'),
      t.send('subscription.charged', 'pay_dup'),
      t.send('subscription.charged', 'pay_dup'),
    ])
    expect(first.sort()).toEqual(['ignored', 'ignored', 'ok'])
    expect(await t.send('subscription.charged', 'pay_dup')).toBe('ignored')
    expect(await t.bills()).toHaveLength(1)
    expect((await t.bills())[0]?.autopayPaymentId).toBe('pay_dup')
    expect(await t.salesOrders()).toHaveLength(1)
    expect(await t.captured('pay_dup')).toHaveLength(1)
    expect((await t.salesOrders())[0]?.paymentStatus).toBe('paid')
    expect((await t.mandate())?.status).toBe('active')
    const rows = await t.activity()
    expect(rows.map((r) => r.action)).toEqual(['billing.autopay.charge'])
  })

  it('a retry after the capture failed resumes the same bill: never a second bill or order', async () => {
    const t = await setup()
    h.failOnce.add('capture')
    await expect(t.send('subscription.charged', 'pay_half')).rejects.toThrow('capture')
    // The bill and its sales order committed; the capture did not; the claim was given back.
    expect(await t.bills()).toHaveLength(1)
    expect(await t.salesOrders()).toHaveLength(1)
    expect(await t.captured('pay_half')).toHaveLength(0)
    expect((await t.mandate())?.lastPaymentId).toBeNull()

    expect(await t.send('subscription.charged', 'pay_half')).toBe('ok')
    const bills = await t.bills()
    expect(bills).toHaveLength(1)
    expect(bills[0]?.status).toBe('due') // the relay's order.paid hook marks it paid
    expect(await t.salesOrders()).toHaveLength(1)
    expect((await t.salesOrders())[0]?.paymentStatus).toBe('paid')
    expect(await t.captured('pay_half')).toHaveLength(1)
    expect((await t.mandate())?.lastPaymentId).toBe('pay_half')
    expect((await t.activity()).map((r) => r.action)).toEqual(['billing.autopay.charge'])
    expect(await t.send('subscription.charged', 'pay_half')).toBe('ignored')
    expect(await t.bills()).toHaveLength(1)
  })

  it('a retry after the last step failed finishes it once (mandate on, one Activity row)', async () => {
    const t = await setup('halted')
    h.failOnce.add('lastStep')
    await expect(t.send('subscription.charged', 'pay_last')).rejects.toThrow('last step')
    expect(await t.captured('pay_last')).toHaveLength(1)
    expect((await t.mandate())?.status).toBe('halted')
    expect(await t.send('subscription.charged', 'pay_last')).toBe('ok')
    expect((await t.mandate())?.status).toBe('active')
    expect(await t.bills()).toHaveLength(1)
    expect((await t.activity()).map((r) => r.action)).toEqual(['billing.autopay.charge'])
  })

  it('a retry after a merged fee order could not be cancelled cancels it then', async () => {
    const t = await setup()
    // Last month's per-order fees, due on their own pay link: they ride on the plan bill.
    const fee = await placeSalesOrder(app, t.billing, t.storeId, {
      lines: [{ sku: 'usage-fee-starter', unitPricePaise: 11_800 }],
      note: () => 'fees',
    })
    await owner.insert(usageBill).values({
      storeId: t.storeId,
      month: '2026-11',
      ordersCounted: 10,
      feeOrders: 10,
      feePaise: 10_000,
      totalPaise: 11_800,
      salesOrderId: fee.id,
      salesOrderNumber: fee.number,
      status: 'due',
    })
    h.failOnce.add('feeCancel')
    await expect(t.send('subscription.charged', 'pay_fee')).rejects.toThrow('fee order')
    const feeOrder = async () =>
      (await owner.select().from(order).where(eq(order.id, fee.id)))[0]?.status
    expect(await feeOrder()).toBe('open')
    expect(await t.send('subscription.charged', 'pay_fee')).toBe('ok')
    expect(await feeOrder()).toBe('cancelled')
    const bills = await t.bills()
    expect(bills).toHaveLength(1)
    const [merged] = await owner.select().from(usageBill).where(eq(usageBill.storeId, t.storeId))
    expect(merged?.status).toBe('merged')
    expect(merged?.mergedIntoSalesOrderId).toBe(bills[0]?.salesOrderId)
    expect(await t.salesOrders()).toHaveLength(2) // the fee order (cancelled) and the plan bill
    expect(await t.captured('pay_fee')).toHaveLength(1)
  })

  it('out of order: an older charge replayed after a newer one bills nothing again', async () => {
    const t = await setup()
    expect(await t.send('subscription.charged', 'pay_1')).toBe('ok')
    expect(await t.send('subscription.charged', 'pay_2')).toBe('ok')
    expect(await t.send('subscription.charged', 'pay_1')).toBe('ignored')
    expect(await t.send('subscription.charged', 'pay_2')).toBe('ignored')
    expect(await t.send('subscription.activated')).toBe('ok')
    expect((await t.bills()).map((b) => b.autopayPaymentId).sort()).toEqual(['pay_1', 'pay_2'])
    expect(await t.salesOrders()).toHaveLength(2)
    expect((await t.mandate())?.status).toBe('active')
    // Already on: the late activated changed nothing and wrote no row.
    expect((await t.activity()).map((r) => r.action)).toEqual([
      'billing.autopay.charge',
      'billing.autopay.charge',
    ])
  })
})

describe('cancelled mandates', () => {
  it('a late activated on a cancelled mandate is stopped at Razorpay and stays off', async () => {
    const t = await setup('cancelled')
    expect(await t.send('subscription.activated')).toBe('ok')
    expect(await t.send('subscription.resumed')).toBe('ok')
    expect((await t.mandate())?.status).toBe('cancelled')
    expect(t.calls).toEqual(['/subscriptions/sub_w/cancel', '/subscriptions/sub_w/cancel'])
    expect(await t.activity()).toEqual([])
  })

  it('a charge on a cancelled mandate is billed once, stays off, and Razorpay is told to stop once', async () => {
    const t = await setup('cancelled')
    expect(await t.send('subscription.charged', 'pay_late')).toBe('ok')
    expect(await t.send('subscription.charged', 'pay_late')).toBe('ignored')
    expect((await t.mandate())?.status).toBe('cancelled')
    expect(await t.bills()).toHaveLength(1)
    expect(await t.captured('pay_late')).toHaveLength(1)
    expect(t.calls).toEqual(['/subscriptions/sub_w/cancel'])
  })
})

describe('a failed payment', () => {
  it('halted emails the owner once with the same copy inputs; pending changes nothing', async () => {
    const t = await setup()
    expect(await t.send('subscription.pending')).toBe('ignored')
    expect(h.sent).toEqual([])
    const both = await Promise.all([t.send('subscription.halted'), t.send('subscription.halted')])
    expect(both).toEqual(['ok', 'ok'])
    expect(await t.send('subscription.halted')).toBe('ok')
    expect(h.sent).toEqual([
      {
        storeId: t.storeId,
        kind: 'autopay_failed',
        what: 'Starter plan (monthly)',
        url: 'https://admin.koomerce.app/settings/billing',
      },
    ])
    expect((await t.mandate())?.status).toBe('halted')
    expect(await t.bills()).toEqual([])
  })
})

describe('signatures and bodies', () => {
  it('refuses unsigned and wrongly signed bodies and changes nothing', async () => {
    const t = await setup('created')
    const body = t.raw('subscription.activated')
    const good = sign(t.cfg.webhookSecret, body)
    for (const signature of ['', 'deadbeef', good.toUpperCase(), sign('another', body), `${good} `])
      expect(await handleAutopayWebhook(app, body, signature, t.cfg, t.billing)).toBe(
        'bad_signature',
      )
    // Signed, then changed.
    const changed = t.raw('subscription.cancelled')
    expect(await handleAutopayWebhook(app, changed, good, t.cfg, t.billing)).toBe('bad_signature')
    expect((await t.mandate())?.status).toBe('created')
    expect(await t.activity()).toEqual([])
  })

  it('a signed body that is not JSON throws (a 500: Razorpay delivers it again)', async () => {
    const t = await setup()
    const body = '{"event": "subscription.charged", '
    await expect(
      handleAutopayWebhook(app, body, sign(t.cfg.webhookSecret, body), t.cfg, t.billing),
    ).rejects.toThrow(SyntaxError)
  })

  it('signed shapes that are not our events are ignored, never a crash', async () => {
    const t = await setup()
    const shapes = [
      'null',
      '5',
      '"text"',
      '[]',
      '{}',
      JSON.stringify({ event: 'subscription.activated', payload: null }),
      JSON.stringify({ event: 7, payload: { subscription: { entity: { id: 'sub_w' } } } }),
      JSON.stringify({
        event: 'constructor',
        payload: { subscription: { entity: { id: 'sub_w' } } },
      }),
      JSON.stringify({
        event: '__proto__',
        payload: { subscription: { entity: { id: 'sub_w' } } },
      }),
      JSON.stringify({
        event: 'subscription.activated',
        payload: { subscription: { entity: { id: 5 } } },
      }),
      JSON.stringify({
        event: 'subscription.charged',
        payload: { subscription: { entity: { id: 'sub_w' } }, payment: { entity: { id: 9 } } },
      }),
    ]
    for (const body of shapes)
      expect(
        await handleAutopayWebhook(app, body, sign(t.cfg.webhookSecret, body), t.cfg, t.billing),
        body,
      ).toBe('ignored')
    expect((await t.mandate())?.status).toBe('active')
    expect(await t.bills()).toEqual([])
  })
})

describe('the system actor', () => {
  it('Activity log rows name "System (AutoPay)", from the background, with what changed', async () => {
    const t = await setup('created')
    await t.send('subscription.activated')
    await t.send('subscription.charged', 'pay_a')
    await t.send('subscription.halted')
    const rows = (await t.activity()).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    const [bill] = await t.bills()
    expect(
      rows.map((r) => ({
        actorUserId: r.actorUserId,
        actorName: r.actorName,
        actorEmail: r.actorEmail,
        source: r.source,
        action: r.action,
        area: r.area,
        resourceType: r.resourceType,
        resourceId: r.resourceId,
        summary: r.summary,
        changes: r.changes,
      })),
    ).toEqual([
      {
        actorUserId: null,
        actorName: AUTOPAY_ACTOR,
        actorEmail: null,
        source: 'worker',
        action: 'billing.autopay.status',
        area: 'billing',
        resourceType: 'autopay_mandate',
        resourceId: t.mandateId,
        summary: 'UPI AutoPay turned on',
        changes: { before: { status: 'created' }, after: { status: 'active' } },
      },
      {
        actorUserId: null,
        actorName: AUTOPAY_ACTOR,
        actorEmail: null,
        source: 'worker',
        action: 'billing.autopay.charge',
        area: 'billing',
        resourceType: 'plan_payment',
        resourceId: bill?.id,
        summary: `UPI AutoPay paid plan bill #${bill?.salesOrderNumber}`,
        changes: {
          after: {
            razorpayPaymentId: 'pay_a',
            salesOrderNumber: bill?.salesOrderNumber,
            amountPaise: bill?.amountPaise,
          },
        },
      },
      {
        actorUserId: null,
        actorName: AUTOPAY_ACTOR,
        actorEmail: null,
        source: 'worker',
        action: 'billing.autopay.status',
        area: 'billing',
        resourceType: 'autopay_mandate',
        resourceId: t.mandateId,
        summary: 'UPI AutoPay stopped',
        changes: { before: { status: 'active' }, after: { status: 'halted' } },
      },
    ])
  })
})
