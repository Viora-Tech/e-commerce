/** Linking an affiliate the merchant added to their account, the blocked phone hold, and the code switch. */
import { createDb, discount } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  affiliateForCustomer,
  applyAsAffiliate,
  approveAffiliate,
  savePayoutDetails,
  setAffiliateStatus,
} from '../src/affiliates'
import { addToBlocklist, clearReview } from '../src/blocklist'
import { affiliateAwaitingEmail, linkProvenAffiliate } from '../src/link-account'
import { createProgram, defaultProgram, saveProgram, setAffiliateProgram } from '../src/programs'
import { affiliate } from '../src/schema'
import {
  newAffiliate,
  newCustomer,
  placeOrder,
  SECRET,
  type Shop,
  seedShop,
  settings,
} from './fixtures'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const saved = async (id: string) =>
  (await owner.select().from(affiliate).where(eq(affiliate.id, id)))[0]
const codeStatus = async (discountId: string | null | undefined) =>
  (
    await owner
      .select()
      .from(discount)
      .where(eq(discount.id, discountId as string))
  )[0]?.status

describe('an affiliate added by the merchant', () => {
  const link = (shop: Shop, customerId: string, email: string) =>
    shop.inStore((tx) => linkProvenAffiliate(tx, shop.storeId, customerId, email))

  it('joins the customer who proved the same email', async () => {
    const shop = await seedShop(owner, app)
    const added = await newAffiliate(shop, { customerId: null, email: 'Asha@Example.com' })
    const me = await newCustomer(shop, 'asha@example.com')
    expect(await link(shop, me, ' ASHA@example.com ')).toBe(true)
    const mine = await shop.inStore((tx) => affiliateForCustomer(tx, shop.storeId, me))
    expect(mine?.id).toBe(added.id)
    expect(await link(shop, me, 'asha@example.com')).toBe(false)
  })

  it('never takes an affiliate that has a customer, nor gives a customer a second one', async () => {
    const shop = await seedShop(owner, app)
    const taken = await newAffiliate(shop, { email: 'taken@example.com' })
    const other = await newCustomer(shop, 'other@example.com')
    expect(await link(shop, other, 'taken@example.com')).toBe(false)
    expect((await saved(taken.id))?.customerId).toBe(taken.customerId)
    const spare = await newAffiliate(shop, { customerId: null, email: 'spare@example.com' })
    expect(await link(shop, taken.customerId as string, 'spare@example.com')).toBe(false)
    expect((await saved(spare.id))?.customerId).toBeNull()
  })

  it('makes no second affiliate for a shopper who has not proved the email', async () => {
    const shop = await seedShop(owner, app)
    const added = await newAffiliate(shop, { customerId: null })
    const me = await newCustomer(shop, 'asha@example.com')
    const waiting = await shop.inStore((tx) =>
      affiliateAwaitingEmail(tx, shop.storeId, 'asha@example.com'),
    )
    expect(waiting).toBe(true)
    const apply = shop.inStore((tx) =>
      applyAsAffiliate(
        tx,
        shop.storeId,
        {
          customerId: me,
          email: 'asha@example.com',
          phone: null,
          name: 'A',
          social: '',
          message: '',
        },
        settings,
        SECRET,
      ),
    )
    await expect(apply).rejects.toMatchObject({ code: 'AFFILIATE_EMAIL_UNPROVEN' })
    expect((await saved(added.id))?.customerId).toBeNull()
    expect(await owner.select().from(affiliate)).toHaveLength(1)
  })
})

describe('the blocked phone hold', () => {
  it('stays when payout details are saved, until the merchant clears it', async () => {
    const shop = await seedShop(owner, app)
    const entry = { kind: 'phone', value: '9876543210', note: '' } as const
    await shop.inStore((tx) => addToBlocklist(tx, shop.storeId, entry, null, SECRET))
    // Signs up with the blocked phone and saves a UPI ID.
    const a = await newAffiliate(shop, { phone: '+91 98765 43210' })
    expect((await saved(a.id))?.reviewReasons).toEqual(['blocked_phone'])
    await shop.inStore((tx) => clearReview(tx, a.id))
    await shop.inStore((tx) =>
      savePayoutDetails(tx, a.id, { method: 'upi', upiId: 'new@upi' }, SECRET),
    )
    expect((await saved(a.id))?.reviewReasons).toEqual([])
  })
})

describe('the code switch', () => {
  const defaults = (shop: Shop) => shop.inStore((tx) => defaultProgram(tx, shop.storeId))
  async function setCodes(shop: Shop, programId: string, enabled: boolean) {
    const { rules } = await defaults(shop)
    await shop.inStore((tx) =>
      saveProgram(tx, shop.storeId, programId, {
        name: 'P',
        rules: { ...rules, coupon: { ...rules.coupon, enabled } },
      }),
    )
  }

  it('off stops existing codes, on brings the same code back', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const p = await defaults(shop)
    const placed = await placeOrder(shop, 1, { discountCode: a.couponCode })
    await setCodes(shop, p.id, false)
    expect(await codeStatus(a.discountId)).toBe('disabled')
    expect((await saved(a.id))?.couponCode).toBeNull()
    // An order that used the code while it worked still earns.
    await shop.hook('order.paid', placed.id)
    expect((await shop.commission(placed.id))?.source).toBe('coupon')
    await setCodes(shop, p.id, true)
    expect(await codeStatus(a.discountId)).toBe('active')
    expect(await saved(a.id)).toMatchObject({
      couponCode: a.couponCode,
      discountId: a.discountId,
    })
  })

  it('on gives a code to approved affiliates without one, not to paused ones', async () => {
    const shop = await seedShop(owner, app)
    const p = await defaults(shop)
    await setCodes(shop, p.id, false)
    const a = await newAffiliate(shop)
    const paused = await newAffiliate(shop, { email: 'bela@example.com', name: 'Bela' })
    expect(a.couponCode).toBeNull()
    await shop.inStore((tx) => setAffiliateStatus(tx, paused.id, 'suspended'))
    await setCodes(shop, p.id, true)
    const now = await saved(a.id)
    expect(now?.couponCode).toBe('ASHA-K')
    expect(await codeStatus(now?.discountId)).toBe('active')
    expect((await saved(paused.id))?.couponCode).toBeNull()
  })

  it('a paused affiliate approved again gets their code only when codes are on', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const p = await defaults(shop)
    const pause = () => shop.inStore((tx) => setAffiliateStatus(tx, a.id, 'suspended'))
    const approve = () => shop.inStore((tx) => approveAffiliate(tx, shop.storeId, a.id))
    await pause()
    await setCodes(shop, p.id, false)
    await approve()
    expect(await codeStatus(a.discountId)).toBe('disabled')
    await pause()
    await setCodes(shop, p.id, true)
    expect(await codeStatus(a.discountId)).toBe('disabled')
    expect((await approve()).couponCode).toBe(a.couponCode)
    expect(await codeStatus(a.discountId)).toBe('active')
  })

  it('leaves other programs alone, and follows an affiliate who moves', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const p = await defaults(shop)
    const other = await shop.inStore((tx) =>
      createProgram(tx, shop.storeId, { name: 'Other', rules: p.rules }),
    )
    await setCodes(shop, other.id, false)
    expect(await codeStatus(a.discountId)).toBe('active')
    await shop.inStore((tx) => setAffiliateProgram(tx, shop.storeId, a.id, other.id))
    expect(await codeStatus(a.discountId)).toBe('disabled')
    await shop.inStore((tx) => setAffiliateProgram(tx, shop.storeId, a.id, p.id))
    expect(await codeStatus(a.discountId)).toBe('active')
  })

  it('does not bring back a code the merchant switched off in Discounts', async () => {
    const shop = await seedShop(owner, app)
    const a = await newAffiliate(shop)
    const p = await defaults(shop)
    await owner
      .update(discount)
      .set({ status: 'disabled' })
      .where(eq(discount.id, a.discountId as string))
    await setCodes(shop, p.id, true)
    expect(await codeStatus(a.discountId)).toBe('disabled')
  })
})
