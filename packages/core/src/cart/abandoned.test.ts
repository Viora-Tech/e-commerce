import { createHmac } from 'node:crypto'
import {
  cart,
  createDb,
  inventoryLevel,
  order,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ABANDONED_AFTER_MS,
  abandonedStats,
  captureCartContact,
  cartsAwaitingRecovery,
  listAbandoned,
  RECOVERY_TTL_MS,
  recoveryToken,
  verifyRecoveryToken,
} from './abandoned'
import { addToCart, createCart } from './cart'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const SECRET = 'test-secret-key'

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'W' }).returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'pad', title: 'Glasspad', status: 'active' })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p.id, title: 'Black', pricePaise: 100000 })
    .returning()
  if (!v) throw new Error('seed')
  await owner.insert(inventoryLevel).values({ storeId: s.id, variantId: v.id, onHand: 50 })
  return { storeId: s.id, variantId: v.id }
}

/** A cart with a contact and one line, last touched `minutesAgo` ago. */
async function quietCart(
  storeId: string,
  variantId: string,
  minutesAgo: number,
  email = 'shopper@example.in',
) {
  const at = new Date(Date.now() - minutesAgo * 60_000)
  return withStore(app, storeId, async (tx) => {
    const ctx = { storeId, tx }
    const cartId = await createCart(ctx)
    await addToCart(ctx, cartId, variantId, 1)
    await captureCartContact(ctx, cartId, { email, name: 'Aarav' })
    await tx.update(cart).set({ updatedAt: at, createdAt: at }).where(eq(cart.id, cartId))
    return cartId
  })
}

beforeEach(async () => {
  await resetDb(owner)
})

describe('recovery token', () => {
  it('round-trips the cart id', () => {
    const token = recoveryToken('11111111-2222-3333-4444-555555555555', SECRET)
    const r = verifyRecoveryToken(token, SECRET)
    expect(r).toEqual({ ok: true, cartId: '11111111-2222-3333-4444-555555555555' })
  })

  it('rejects a tampered id, a foreign secret and a malformed token', () => {
    const token = recoveryToken('11111111-2222-3333-4444-555555555555', SECRET)
    const [, expires, mac] = token.split('.')
    const tampered = `99999999-2222-3333-4444-555555555555.${expires}.${mac}`
    expect(verifyRecoveryToken(tampered, SECRET)).toEqual({ ok: false, reason: 'signature' })
    expect(verifyRecoveryToken(token, 'other-secret')).toEqual({ ok: false, reason: 'signature' })
    expect(verifyRecoveryToken('nonsense', SECRET)).toEqual({ ok: false, reason: 'malformed' })
  })

  it('expires', () => {
    const token = recoveryToken('11111111-2222-3333-4444-555555555555', SECRET)
    const later = new Date(Date.now() + RECOVERY_TTL_MS + 1000)
    expect(verifyRecoveryToken(token, SECRET, later)).toEqual({ ok: false, reason: 'expired' })
  })

  it('is domain-separated: a bare <id>.<expiry> HMAC (no purpose prefix) is rejected', () => {
    const cartId = '11111111-2222-3333-4444-555555555555'
    const expires = Date.now() + RECOVERY_TTL_MS
    const body = `${cartId}.${expires}`
    // A token signed the old way (secret over the bare body, no `recovery:` prefix)
    // must no longer verify, so it can never be swapped in for another token type.
    const bareMac = createHmac('sha256', SECRET).update(body).digest('base64url')
    expect(verifyRecoveryToken(`${body}.${bareMac}`, SECRET)).toEqual({
      ok: false,
      reason: 'signature',
    })
  })
})

describe('abandoned carts', () => {
  it('ignores carts inside the grace period and lists the quiet ones', async () => {
    const { storeId, variantId } = await seed()
    await quietCart(storeId, variantId, 5, 'fresh@example.in')
    const old = await quietCart(storeId, variantId, 180, 'quiet@example.in')

    const listed = await withStore(app, storeId, (tx) =>
      listAbandoned({ storeId, tx }, { page: 1, perPage: 25 }),
    )
    expect(listed.total).toBe(1)
    expect(listed.items[0]?.id).toBe(old)
    expect(listed.items[0]?.email).toBe('quiet@example.in')
    expect(listed.items[0]?.itemCount).toBe(1)
    expect(listed.items[0]?.subtotalPaise).toBe(100000)
    expect(listed.items[0]?.recovered).toBe(false)
  })

  it('leaves out carts with no contact and carts with no lines', async () => {
    const { storeId, variantId } = await seed()
    const at = new Date(Date.now() - ABANDONED_AFTER_MS - 60_000)
    await withStore(app, storeId, async (tx) => {
      const ctx = { storeId, tx }
      /* No contact. */
      const anon = await createCart(ctx)
      await addToCart(ctx, anon, variantId, 1)
      await tx.update(cart).set({ updatedAt: at }).where(eq(cart.id, anon))
      /* Contact but empty basket. */
      const empty = await createCart(ctx)
      await captureCartContact(ctx, empty, { email: 'empty@example.in' })
      await tx.update(cart).set({ updatedAt: at }).where(eq(cart.id, empty))
    })
    const listed = await withStore(app, storeId, (tx) =>
      listAbandoned({ storeId, tx }, { page: 1, perPage: 25 }),
    )
    expect(listed.total).toBe(0)
  })

  it('fills an empty contact from the account, and never replaces a typed one', async () => {
    const { storeId, variantId } = await seed()
    const account = { email: 'Asha@Example.in', phone: '9876543210', name: 'Asha' }
    const read = async (id: string) =>
      (await owner.select().from(cart).where(eq(cart.id, id))).map((c) => [
        c.email,
        c.phone,
        c.customerName,
      ])[0]
    const { empty, gift, phoneOnly } = await withStore(app, storeId, async (tx) => {
      const ctx = { storeId, tx }
      const fill = (id: string) => captureCartContact(ctx, id, account, { onlyIfEmpty: true })
      const empty = await createCart(ctx)
      await addToCart(ctx, empty, variantId, 1)
      expect(await fill(empty)).toEqual({ id: empty })
      // Opened again: nothing to write, so the quiet time is not started over.
      expect(await fill(empty)).toBeNull()
      const gift = await createCart(ctx)
      await captureCartContact(ctx, gift, { email: 'friend@example.in', name: 'Friend' })
      expect(await fill(gift)).toBeNull()
      const phoneOnly = await createCart(ctx)
      await captureCartContact(ctx, phoneOnly, { phone: '9000000001' })
      expect(await fill(phoneOnly)).toBeNull()
      return { empty, gift, phoneOnly }
    })
    expect(await read(empty)).toEqual(['asha@example.in', '9876543210', 'Asha'])
    expect(await read(gift)).toEqual(['friend@example.in', null, 'Friend'])
    expect(await read(phoneOnly)).toEqual([null, '9000000001', null])
    // Left alone past the grace period, it is on the Abandoned checkouts list.
    const later = new Date(Date.now() + ABANDONED_AFTER_MS + 60_000)
    const listed = await withStore(app, storeId, (tx) =>
      listAbandoned({ storeId, tx }, { page: 1, perPage: 25, now: later }),
    )
    expect(listed.items.map((c) => c.id)).toEqual([empty])
  })

  it('skips the release smoke test carts (SES simulator contact) everywhere', async () => {
    const { storeId, variantId } = await seed()
    await quietCart(storeId, variantId, 120, 'success@simulator.amazonses.com')
    const real = await quietCart(storeId, variantId, 120)
    const list = await withStore(app, storeId, (tx) =>
      listAbandoned({ storeId, tx }, { page: 1, perPage: 20 }),
    )
    expect(list.items.map((c) => c.id)).toEqual([real])
    const stats = await withStore(app, storeId, (tx) => abandonedStats({ storeId, tx }))
    expect(stats.carts).toBe(1)
    const due = await withStore(app, storeId, (tx) =>
      cartsAwaitingRecovery({ storeId, tx }, { afterMs: ABANDONED_AFTER_MS }),
    )
    expect(due.map((c) => c.id)).toEqual([real])
  })

  it('counts a cart converted after a reminder as recovered in the stats', async () => {
    const { storeId, variantId } = await seed()
    const lost = await quietCart(storeId, variantId, 180, 'lost@example.in')
    const won = await quietCart(storeId, variantId, 200, 'won@example.in')
    const straight = await quietCart(storeId, variantId, 220, 'straight@example.in')
    await withStore(app, storeId, async (tx) => {
      await tx
        .update(cart)
        .set({ status: 'converted', recoverySentAt: new Date() })
        .where(eq(cart.id, won))
      // Ordered with no reminder: never abandoned, so neither listed nor "recovered" (#187).
      await tx.update(cart).set({ status: 'converted' }).where(eq(cart.id, straight))
    })
    const stats = await withStore(app, storeId, (tx) => abandonedStats({ storeId, tx }))
    expect(stats.carts).toBe(2)
    expect(stats.recovered).toBe(1)
    expect(stats.recoveryRate).toBeCloseTo(0.5)
    /* Only the basket still lost counts as money left behind. */
    expect(stats.valuePaise).toBe(100000)
    expect(lost).toBeTruthy()
  })

  it('lists a checkout whose gateway payment never finished, and drops it once paid', async () => {
    const { storeId, variantId } = await seed()
    const cartId = await quietCart(storeId, variantId, 180)
    const orderFor = { storeId, cartId, number: 1, subtotalPaise: 100000, totalPaise: 100000 }
    await owner.update(cart).set({ status: 'converted' }).where(eq(cart.id, cartId))
    const [placed] = await owner
      .insert(order)
      .values({ ...orderFor, status: 'open', paymentMethod: 'razorpay' })
      .returning()
    const list = () =>
      withStore(app, storeId, (tx) => listAbandoned({ storeId, tx }, { page: 1, perPage: 10 }))

    expect((await list()).items).toMatchObject([{ id: cartId, recovered: false }])

    await owner
      .update(order)
      .set({ checkoutPaidAt: new Date(), paymentStatus: 'paid' })
      .where(eq(order.id, placed?.id as string))
    expect((await list()).items).toEqual([])
  })

  it('leaves out a manual UPI or bank order: it is a real order from the moment of Pay', async () => {
    const { storeId, variantId } = await seed()
    const cartId = await quietCart(storeId, variantId, 180)
    await owner.update(cart).set({ status: 'converted' }).where(eq(cart.id, cartId))
    await owner.insert(order).values({
      storeId,
      cartId,
      number: 1,
      subtotalPaise: 100000,
      totalPaise: 100000,
      status: 'open',
      paymentMethod: 'manual',
    })
    const { items } = await withStore(app, storeId, (tx) =>
      listAbandoned({ storeId, tx }, { page: 1, perPage: 10 }),
    )
    expect(items).toEqual([])
  })

  it('offers a cart for the automatic nudge once, then never again', async () => {
    const { storeId, variantId } = await seed()
    const id = await quietCart(storeId, variantId, 300, 'nudge@example.in')
    const first = await withStore(app, storeId, (tx) =>
      cartsAwaitingRecovery({ storeId, tx }, { afterMs: 4 * 60 * 60_000 }),
    )
    expect(first.map((c) => c.id)).toEqual([id])

    await withStore(app, storeId, (tx) =>
      tx.update(cart).set({ recoverySentAt: new Date() }).where(eq(cart.id, id)),
    )
    const second = await withStore(app, storeId, (tx) =>
      cartsAwaitingRecovery({ storeId, tx }, { afterMs: 4 * 60 * 60_000 }),
    )
    expect(second).toEqual([])
  })
})

describe('the shopper ordered from another cart (live #2606, #2607, 17 Dec)', () => {
  /** A real order from another tab, market domain or the UPI flow: no `cartId` of this cart. */
  async function orderElsewhere(
    storeId: string,
    minutesAgo: number,
    contact: { email?: string; phone?: string },
    extra: { status?: 'open' | 'cancelled'; number?: number } = {},
  ) {
    await owner.insert(order).values({
      storeId,
      number: extra.number ?? 1,
      subtotalPaise: 100000,
      totalPaise: 100000,
      status: extra.status ?? 'open',
      paymentMethod: 'manual',
      email: contact.email ?? null,
      phone: contact.phone ?? null,
      placedAt: new Date(Date.now() - minutesAgo * 60_000),
    })
  }
  const list = (storeId: string) =>
    withStore(app, storeId, (tx) => listAbandoned({ storeId, tx }, { page: 1, perPage: 10 }))
  const due = (storeId: string) =>
    withStore(app, storeId, (tx) =>
      cartsAwaitingRecovery({ storeId, tx }, { afterMs: ABANDONED_AFTER_MS }),
    )

  it('leaves out and never nudges a checkout the shopper left before ordering elsewhere', async () => {
    const { storeId, variantId } = await seed()
    await quietCart(storeId, variantId, 180, 'shopper@example.in')
    // Same shopper, typed in another case, ordered after leaving the cart.
    await orderElsewhere(storeId, 120, { email: 'Shopper@Example.in' })

    expect((await list(storeId)).items).toEqual([])
    const stats = await withStore(app, storeId, (tx) => abandonedStats({ storeId, tx }))
    expect(stats.carts).toBe(0)
    expect(await due(storeId)).toEqual([])
  })

  it('matches the shopper by phone too', async () => {
    const { storeId, variantId } = await seed()
    const at = new Date(Date.now() - 180 * 60_000)
    await withStore(app, storeId, async (tx) => {
      const ctx = { storeId, tx }
      const cartId = await createCart(ctx)
      await addToCart(ctx, cartId, variantId, 1)
      await captureCartContact(ctx, cartId, { phone: '9876543210' })
      await tx.update(cart).set({ updatedAt: at, createdAt: at }).where(eq(cart.id, cartId))
    })
    await orderElsewhere(storeId, 60, { phone: '9876543210' })
    expect((await list(storeId)).items).toEqual([])
  })

  it('still lists a checkout left after an earlier order, or when that order was cancelled', async () => {
    const { storeId, variantId } = await seed()
    const later = await quietCart(storeId, variantId, 180, 'repeat@example.in')
    await orderElsewhere(storeId, 300, { email: 'repeat@example.in' })
    const cancelled = await quietCart(storeId, variantId, 180, 'cancel@example.in')
    await orderElsewhere(
      storeId,
      60,
      { email: 'cancel@example.in' },
      { status: 'cancelled', number: 2 },
    )

    const ids = (await list(storeId)).items.map((c) => c.id).sort()
    expect(ids).toEqual([later, cancelled].sort())
    expect((await due(storeId)).map((c) => c.id).sort()).toEqual([later, cancelled].sort())
  })

  it('ignores an order with the same email in another store', async () => {
    const { storeId, variantId } = await seed()
    const id = await quietCart(storeId, variantId, 180, 'shared@example.in')
    const [other] = await owner.insert(store).values({ slug: 'o', name: 'O' }).returning()
    await orderElsewhere(other?.id as string, 60, { email: 'shared@example.in' })
    expect((await list(storeId)).items.map((c) => c.id)).toEqual([id])
  })

  it('counts an order placed after the reminder as recovered, and hides one placed before it', async () => {
    const { storeId, variantId } = await seed()
    const won = await quietCart(storeId, variantId, 300, 'won@example.in')
    const late = await quietCart(storeId, variantId, 300, 'late@example.in')
    const reminded = new Date(Date.now() - 240 * 60_000)
    await owner.update(cart).set({ recoverySentAt: reminded }).where(eq(cart.id, won))
    await owner.update(cart).set({ recoverySentAt: reminded }).where(eq(cart.id, late))
    await orderElsewhere(storeId, 120, { email: 'won@example.in' })
    // Ordered before the (pointless) reminder went out: never abandoned.
    await orderElsewhere(storeId, 270, { email: 'late@example.in' }, { number: 2 })

    const { items } = await list(storeId)
    expect(items).toMatchObject([{ id: won, recovered: true }])
    const stats = await withStore(app, storeId, (tx) => abandonedStats({ storeId, tx }))
    expect(stats.recovered).toBe(1)
    expect(stats.carts).toBe(1)
  })
})
