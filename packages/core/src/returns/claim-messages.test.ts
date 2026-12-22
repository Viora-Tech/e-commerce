/** SOURCE OF TRUTH: claim thread tests — who may read and write a claim's messages, the unread counts, the customer's limit, the email event and the status lines between messages */
import { createDb, customer, order, outboxEvent } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { seedSwapShop, storeRunner } from './aftercare.fixture'
import {
  CLAIM_UNANSWERED_MAX,
  claimPageUrl,
  claimStatusLines,
  claimThread,
  markClaimRead,
  sendClaimMessage,
} from './claim-messages'
import { approveReturn, receiveReturn } from './service'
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
const claim = (s: Shop) =>
  inStore(s.storeId, (ctx) =>
    requestWarranty(ctx, {
      orderId: s.orderId,
      orderLineId: s.lineId,
      problem: 'not_on',
      requestedBy: 'customer',
      customerId: s.customerId,
    }),
  )

describe('claimStatusLines', () => {
  const none = {
    approvedAt: null,
    rejectedAt: null,
    receivedAt: null,
    resolvedAt: null,
    sentBackAt: null,
    resolution: null,
  }
  it('lists the steps already taken, oldest first, and names how it was settled', () => {
    const lines = claimStatusLines({
      ...none,
      status: 'resolved',
      resolution: 'repair',
      approvedAt: new Date('2026-12-01'),
      receivedAt: new Date('2026-12-03'),
      resolvedAt: new Date('2026-12-05'),
    })
    expect(lines.map((l) => l.key)).toEqual(['approved', 'received', 'repaired'])
  })
  it('shows a refusal, and nothing for a claim still waiting', () => {
    expect(claimStatusLines({ ...none, status: 'requested' })).toEqual([])
    const refused = claimStatusLines({
      ...none,
      status: 'rejected',
      rejectedAt: new Date('2026-12-02'),
    })
    expect(refused.map((l) => l.key)).toEqual(['refused'])
  })
})

describe('a warranty claim thread', () => {
  it('lets the shop and the customer write; each side sees the other side unread', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await claim(s)
    const me = { side: 'customer' as const, customerId: s.customerId }
    await inStore(s.storeId, (ctx) =>
      sendClaimMessage(ctx, r.id, {
        side: 'shop',
        staffUserId: 'u1',
        body: '  Please send a video. ',
      }),
    )
    const mine = await inStore(s.storeId, (ctx) => claimThread(ctx, r.id, me))
    expect(mine.unread).toBe(1)
    expect(mine.entries[0]).toMatchObject({
      kind: 'message',
      author: 'shop',
      body: 'Please send a video.',
    })
    // The staff member's id never reaches the customer.
    expect(JSON.stringify(mine)).not.toContain('u1')

    await inStore(s.storeId, (ctx) => markClaimRead(ctx, r.id, me))
    await inStore(s.storeId, (ctx) =>
      sendClaimMessage(ctx, r.id, { side: 'customer', customerId: s.customerId, body: 'Sent!' }),
    )
    expect((await inStore(s.storeId, (ctx) => claimThread(ctx, r.id, me))).unread).toBe(0)
    const shop = await inStore(s.storeId, (ctx) => claimThread(ctx, r.id, { side: 'shop' }))
    expect(shop.unread).toBe(1)
    expect(shop.entries.map((e) => (e.kind === 'message' ? e.author : e.key))).toEqual([
      'shop',
      'customer',
    ])
  })

  it('emails the customer for a shop message only, with the text and the claim', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await claim(s)
    await inStore(s.storeId, (ctx) =>
      sendClaimMessage(ctx, r.id, { side: 'shop', body: 'We got your claim.' }),
    )
    await inStore(s.storeId, (ctx) =>
      sendClaimMessage(ctx, r.id, { side: 'customer', customerId: s.customerId, body: 'Thanks' }),
    )
    const events = await owner
      .select()
      .from(outboxEvent)
      .where(eq(outboxEvent.type, 'return.message_sent'))
    expect(events).toHaveLength(1)
    expect(events[0]?.payload).toMatchObject({
      orderId: s.orderId,
      returnId: r.id,
      custom: { message: 'We got your claim.' },
      requires: 'email',
    })
    const [o] = await owner.select().from(order).where(eq(order.id, s.orderId))
    const url = await inStore(s.storeId, (ctx) => claimPageUrl(ctx, r.id, 'https://shop.in/'))
    expect(url).toBe(`https://shop.in/account/orders/${o?.number}/requests/${r.number}`)
  })

  it('refuses another customer, and the same claim from another store', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await claim(s)
    const [other] = await owner
      .insert(customer)
      .values({ storeId: s.storeId, email: 'other@x.in', name: 'Other' })
      .returning()
    const stranger = { side: 'customer' as const, customerId: other?.id as string }
    await expect(inStore(s.storeId, (ctx) => claimThread(ctx, r.id, stranger))).rejects.toThrow(
      'Claim not found',
    )
    await expect(
      inStore(s.storeId, (ctx) =>
        sendClaimMessage(ctx, r.id, {
          side: 'customer',
          customerId: other?.id as string,
          body: 'hi',
        }),
      ),
    ).rejects.toThrow('Claim not found')
    const t = await seedSwapShop(owner, app, ON)
    await expect(
      inStore(t.storeId, (ctx) => claimThread(ctx, r.id, { side: 'shop' })),
    ).rejects.toThrow('Claim not found')
  })

  it('refuses an empty or too long message', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await claim(s)
    await expect(
      inStore(s.storeId, (ctx) => sendClaimMessage(ctx, r.id, { side: 'shop', body: '   ' })),
    ).rejects.toThrow()
    await expect(
      inStore(s.storeId, (ctx) =>
        sendClaimMessage(ctx, r.id, { side: 'shop', body: 'x'.repeat(2001) }),
      ),
    ).rejects.toThrow()
  })

  it('makes the customer wait for an answer after a few messages in a row', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await claim(s)
    const write = (body: string) =>
      inStore(s.storeId, (ctx) =>
        sendClaimMessage(ctx, r.id, { side: 'customer', customerId: s.customerId, body }),
      )
    for (let i = 0; i < CLAIM_UNANSWERED_MAX; i++) await write(`m${i}`)
    await expect(write('again')).rejects.toThrow('wait for the shop')
    await inStore(s.storeId, (ctx) => sendClaimMessage(ctx, r.id, { side: 'shop', body: 'On it' }))
    await expect(write('thanks')).resolves.toMatchObject({ author: 'customer' })
  })

  it('shows the claim status changes between the messages', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await claim(s)
    await inStore(s.storeId, async (ctx) => {
      await approveReturn(ctx, r.id)
      await receiveReturn(ctx, r.id, { condition: 'damaged', restock: false })
    })
    const t = await inStore(s.storeId, (ctx) => claimThread(ctx, r.id, { side: 'shop' }))
    expect(t.entries.filter((e) => e.kind === 'status').map((e) => e.key)).toEqual([
      'approved',
      'received',
    ])
  })
})
