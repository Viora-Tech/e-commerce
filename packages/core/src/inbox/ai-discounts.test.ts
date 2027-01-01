/** SOURCE OF TRUTH: Inbox AI discount codes tests — WHAT: which codes the ACTIVE DISCOUNTS block lists (only codes any shopper may use now, with their terms), which codes count as stale, and that a draft naming a stale code is dropped while one naming a listed code lights the "Active discounts" chip / WHY: the AI offered an old code from a past team reply and never knew the current sale (owner, 1 Jan 2027). */
import { collection, createDb, discount, product, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { checkDraftCodes, inboxAiDiscounts, lastIndiaDay, staleCodesNamed } from './ai-discounts'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})
beforeEach(async () => {
  await resetDb(owner)
})

const NOW = new Date('2027-01-01T06:00:00.000Z')
const DAY = 86_400_000
let n = 0

async function setup() {
  const [s] = await owner
    .insert(store)
    .values({ slug: `ai-disc-${++n}`, name: 'Keys' })
    .returning()
  const storeId = s?.id as string
  const [mouse] = await owner
    .insert(product)
    .values({ storeId, title: 'Sensor Mouse', handle: 'sensor-mouse', status: 'active' })
    .returning()
  const [hidden] = await owner
    .insert(product)
    .values({ storeId, title: 'Draft Pad', handle: 'draft-pad', status: 'draft' })
    .returning()
  const [mice] = await owner
    .insert(collection)
    .values({ storeId, title: 'Mice', handle: 'mice' })
    .returning()
  const base = { storeId, kind: 'code' as const, method: 'fixed' as const, value: 10_000 }
  const at = (days: number) => new Date(NOW.getTime() + days * DAY)
  await owner.insert(discount).values([
    // Listed.
    {
      ...base,
      title: 'Holiday Season Sale',
      code: 'HOLIDAY',
      value: 50_000,
      minSubtotalPaise: 349_900,
      usagePerCustomer: 1,
      startsAt: at(-7),
      createdAt: at(-7),
    },
    {
      ...base,
      title: 'Welcome',
      code: 'WELCOME100',
      customerEligibility: 'first_time',
      minSubtotalPaise: 100_000,
      createdAt: at(-50),
    },
    {
      ...base,
      title: 'Mice week',
      code: 'MICE12',
      type: 'products',
      method: 'percent',
      value: 1250,
      appliesTo: 'collections',
      appliesToIds: [mice?.id as string],
      endsAt: new Date('2027-01-31T18:30:00.000Z'),
      createdAt: at(-3),
    },
    {
      ...base,
      title: 'Mouse deal',
      code: 'MOUSE200',
      type: 'products',
      appliesTo: 'products',
      appliesToIds: [mouse?.id as string, hidden?.id as string, 'not-a-uuid'],
      usageLimit: 50,
      usedCount: 49,
      createdAt: at(-2),
    },
    // Not listed: ended, not started, off, used up, one-off, for some shoppers, app-owned, affiliate, automatic.
    { ...base, title: 'Diwali', code: 'DIWALI', endsAt: at(-30), createdAt: at(-60) },
    { ...base, title: 'Later', code: 'LATER', startsAt: at(2), createdAt: at(-1) },
    { ...base, title: 'Off', code: 'OFF10', status: 'disabled', createdAt: at(-1) },
    { ...base, title: 'Gone', code: 'GONE', usageLimit: 20, usedCount: 20, createdAt: at(-1) },
    { ...base, title: 'Isa200', code: 'Y39MVDDG', usageLimit: 1, createdAt: at(-1) },
    {
      ...base,
      title: 'Loyalty reward',
      code: 'REWARD-AB12',
      customerEligibility: 'customers',
      eligibleIds: [crypto.randomUUID()],
      createdAt: at(-1),
    },
    {
      ...base,
      title: 'VIPs',
      code: 'VIP',
      customerEligibility: 'segments',
      eligibleIds: [crypto.randomUUID()],
      createdAt: at(-1),
    },
    {
      ...base,
      title: 'Cart reward',
      code: 'CARTREWARD',
      managedBy: 'cart-upsell',
      createdAt: at(-1),
    },
    { ...base, title: 'Affiliate: Aman', code: 'AMAN', createdAt: at(-1) },
    { ...base, title: 'Auto', kind: 'automatic', code: null, createdAt: at(-1) },
  ])
  return { storeId, mouse, mice }
}

describe('inboxAiDiscounts', () => {
  it('lists only codes any shopper may use now, newest first, with their terms', async () => {
    const { storeId } = await setup()
    const list = await withStore(app, storeId, (tx) => inboxAiDiscounts(tx, NOW))
    expect(list.map((d) => d.code)).toEqual(['MOUSE200', 'MICE12', 'HOLIDAY', 'WELCOME100'])
    const [mouse, mice, holiday, welcome] = list
    expect(holiday).toMatchObject({
      type: 'order',
      method: 'fixed',
      value: 50_000,
      appliesTo: 'all',
      targets: [],
      minSubtotalPaise: 349_900,
      usesPerShopper: 1,
      firstOrderOnly: false,
      endsOn: null,
    })
    expect(welcome).toMatchObject({ firstOrderOnly: true, minSubtotalPaise: 100_000 })
    expect(mice).toMatchObject({ targets: ['Mice'], moreTargets: 0, endsOn: '2027-01-31' })
    // A draft product and a broken id never reach the prompt.
    expect(mouse?.targets).toEqual(['Sensor Mouse'])
  })

  it('reads only its own store', async () => {
    await setup()
    const { storeId } = await setup()
    const list = await withStore(app, storeId, (tx) => inboxAiDiscounts(tx, NOW))
    expect(list).toHaveLength(4)
  })
})

describe('staleCodesNamed and checkDraftCodes', () => {
  it('names codes the text mentions that are not shareable now, whole words only', async () => {
    const { storeId } = await setup()
    const stale = await withStore(app, storeId, (tx) =>
      staleCodesNamed(
        tx,
        ['Try diwali or welcome100, or reward-ab12.', 'Off10 and offer words: vipers, holiday'],
        NOW,
      ),
    )
    expect(stale).toEqual(['DIWALI', 'OFF10', 'REWARD-AB12'])
  })

  it('drops drafts with a stale code and lights the chip for a listed one', async () => {
    const { storeId } = await setup()
    const out = await withStore(app, storeId, async (tx) => {
      const shown = await inboxAiDiscounts(tx, NOW)
      return checkDraftCodes(
        tx,
        [
          'Use HOLIDAY for ₹500 off orders above ₹3,499.',
          'Use DIWALI for 10% off.',
          'We will check and come back.',
        ],
        shown,
        NOW,
      )
    })
    expect(out).toEqual({
      replies: ['Use HOLIDAY for ₹500 off orders above ₹3,499.', 'We will check and come back.'],
      namesActive: true,
    })
  })

  it('no code named: nothing dropped, no chip', async () => {
    const { storeId } = await setup()
    const out = await withStore(app, storeId, (tx) =>
      checkDraftCodes(tx, ['We ship in 3 days.'], [], NOW),
    )
    expect(out).toEqual({ replies: ['We ship in 3 days.'], namesActive: false })
  })
})

describe('lastIndiaDay', () => {
  it('is the last India day the code still works', () => {
    expect(lastIndiaDay(new Date('2027-01-31T18:30:00.000Z'))).toBe('2027-01-31')
    expect(lastIndiaDay(new Date('2027-01-31T18:31:00.000Z'))).toBe('2027-02-01')
  })
})
