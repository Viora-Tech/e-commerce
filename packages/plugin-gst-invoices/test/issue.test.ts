import { customsValues } from '@commerce/core/customs-value'
import {
  address,
  createDb,
  order,
  orderLine,
  payment,
  product,
  refund,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { DocumentSnapshotSchema } from '@commerce/invoices'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { gstAppBar } from '../src/app-bar'
import { issueCreditNote, issueCreditNotes } from '../src/credit-notes'
import {
  documentsForOrder,
  issueDocument,
  loadSettings,
  regenerateDocument,
  saveSettings,
} from '../src/issue'
import { markFiled, setClosed } from '../src/periods'
import { cancelInvoice, enqueueOrder, issueDrafts, listQueue } from '../src/queue'
import { gstr1ForPeriod } from '../src/reports'
import { invoice, invoiceSequence } from '../src/schema'
import { voidUnshippedSale } from '../src/void-unshipped'
import { issueReceiptVoucher, issueRefundVoucher } from '../src/vouchers'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const NL = String.fromCharCode(10)
const d = (iso: string) => new Date(iso)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

async function seedStore(slug = 'waimers') {
  const [s] = await owner
    .insert(store)
    .values({
      slug,
      name: 'Waimers',
      gstin: '06AAPFU0939F1ZZ',
      address: { line1: '14 Sector 29', city: 'Gurugram', state: 'HR', pincode: '122001' },
    })
    .returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'kurta', title: 'Kurta' })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({
      storeId: s.id,
      productId: p.id,
      title: 'M',
      sku: 'KRT-M',
      hsCode: '620520',
      pricePaise: 100_000,
    })
    .returning()
  if (!v) throw new Error('seed')
  return { storeId: s.id, variantId: v.id }
}

type SeedOpts = { state?: string; tags?: string[]; country?: string }

async function seedOrder(storeId: string, variantId: string, n: number, opts: SeedOpts = {}) {
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Aarav Mehta',
      line1: 'Carter Road',
      city: opts.country ? 'Dubai' : 'Mumbai',
      stateCode: opts.state ?? 'MH',
      pincode: '400050',
      country: opts.country ?? 'IN',
      phone: '9820012345',
    })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: n,
      status: 'open',
      paymentStatus: 'paid',
      checkoutPaidAt: new Date(),
      paymentMethod: 'razorpay',
      shippingAddressId: a?.id,
      subtotalPaise: 200_000,
      shippingPaise: 5_000,
      totalPaise: 205_000,
      email: 'aarav@example.com',
      // Before 22 Dec 2026: from then on an export paid in another currency is invoiced in it.
      placedAt: new Date('2026-12-10T06:00:00Z'),
      tags: opts.tags ?? [],
    })
    .returning()
  if (!o) throw new Error('seed')
  await owner.insert(orderLine).values({
    storeId,
    orderId: o.id,
    variantId,
    title: 'Kurta',
    variantTitle: 'M',
    quantity: 2,
    unitPricePaise: 100_000,
    gstRatePercent: 12,
    hsCode: '620520',
  })
  return o.id
}

const inStore = <T>(storeId: string, fn: Parameters<typeof withStore<T>>[2]) =>
  withStore(app, storeId, fn)

/** Queue an order by hand and issue it dated `at`: the merchant's Review, Issue. */
async function issueOn(storeId: string, orderId: string, at: Date, now = at) {
  return inStore(storeId, async (tx) => {
    const q = await enqueueOrder(tx, storeId, orderId, 'manual', at)
    if (!q) throw new Error('not queued')
    const [plan] = await issueDrafts(tx, storeId, [{ id: q.row.id, invoiceDate: at }], {
      commit: true,
      now,
    })
    const [row] = await tx.select().from(invoice).where(eq(invoice.id, q.row.id))
    return { plan, row: row as typeof invoice.$inferSelect }
  })
}

async function seedRefund(storeId: string, orderId: string, amountPaise: number) {
  // An order has one captured payment; a second refund on the order reuses it.
  const [paid] = await owner.select().from(payment).where(eq(payment.orderId, orderId))
  const [p] = paid
    ? [paid]
    : await owner
        .insert(payment)
        .values({
          storeId,
          orderId,
          provider: 'razorpay',
          providerRef: 'x',
          status: 'captured',
          amountPaise: 205_000,
        })
        .returning()
  const [r] = await owner
    .insert(refund)
    .values({
      storeId,
      orderId,
      paymentId: p?.id as string,
      amountPaise,
      status: 'processed',
      reason: 'Damaged',
    })
    .returning()
  return r?.id as string
}

describe('settings and one-off documents', () => {
  it('prefills the seller from Settings > General before anything is saved', async () => {
    const { storeId } = await seedStore()
    const s = await inStore(storeId, (tx) => loadSettings(tx, storeId))
    expect(s.seller).toMatchObject({
      legalName: 'Waimers',
      gstin: '06AAPFU0939F1ZZ',
      stateCode: 'HR',
    })
  })

  it('does not number packing slips and refuses kinds that are switched off', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    await expect(
      inStore(storeId, (tx) => issueDocument(tx, storeId, orderId, 'packing_slip')),
    ).rejects.toThrow(/switched off/)
    await inStore(storeId, async (tx) => {
      const s = await loadSettings(tx, storeId)
      await saveSettings(tx, storeId, {
        ...s,
        documents: { ...s.documents, packing_slip: { ...s.documents.packing_slip, enabled: true } },
      })
    })
    const slip = await inStore(storeId, (tx) => issueDocument(tx, storeId, orderId, 'packing_slip'))
    expect(slip.row.number).toBeNull()
    expect(await owner.select().from(invoiceSequence)).toHaveLength(0)
  })
})

describe('invoice queue', () => {
  it('queues without a number; the number comes only at issue, with the GST split', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    const q = await inStore(storeId, (tx) =>
      enqueueOrder(tx, storeId, orderId, 'paid', d('2025-06-01T10:00:00Z')),
    )
    const again = await inStore(storeId, (tx) => enqueueOrder(tx, storeId, orderId, 'paid'))
    expect(q?.row).toMatchObject({ status: 'draft', number: null })
    expect(again?.row.id).toBe(q?.row.id)
    expect(await owner.select().from(invoiceSequence)).toHaveLength(0)
    const { row } = await issueOn(storeId, orderId, d('2025-06-02T10:00:00Z'))
    expect(row).toMatchObject({ status: 'issued', number: 'INV/25-26/0001', seriesId: 'inv' })
    const doc = DocumentSnapshotSchema.parse(row.snapshot)
    expect(doc.number).toBe('INV/25-26/0001')
    expect(doc.placeOfSupply?.gstCode).toBe('27')
    expect(doc.interState).toBe(true)
    expect(doc.lines[0]).toMatchObject({ hsn: '6205', sku: 'KRT-M', ratePercent: 12 })
    expect(doc.totals.totalPaise).toBe(205_000)
  })

  it('never invoices an order that only sold gift cards (a voucher is taxed at redemption)', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    await owner.update(orderLine).set({ giftCard: true }).where(eq(orderLine.orderId, orderId))
    expect(await inStore(storeId, (tx) => enqueueOrder(tx, storeId, orderId, 'paid'))).toBeNull()
    await expect(
      inStore(storeId, (tx) => enqueueOrder(tx, storeId, orderId, 'manual')),
    ).rejects.toThrow(/gift cards/)
    expect(await owner.select().from(invoice)).toHaveLength(0)
  })

  it('never queues a cancelled order, and hides drafts whose order was cancelled later', async () => {
    const { storeId, variantId } = await seedStore()
    const cancelled = await seedOrder(storeId, variantId, 1)
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, cancelled))
    expect(await inStore(storeId, (tx) => enqueueOrder(tx, storeId, cancelled, 'paid'))).toBeNull()
    await expect(
      inStore(storeId, (tx) => enqueueOrder(tx, storeId, cancelled, 'manual')),
    ).rejects.toThrow(/cancelled/)

    const later = await seedOrder(storeId, variantId, 2)
    await inStore(storeId, (tx) => enqueueOrder(tx, storeId, later, 'paid'))
    expect(await inStore(storeId, (tx) => listQueue(tx, {}))).toHaveLength(1)
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, later))
    expect(await inStore(storeId, (tx) => listQueue(tx, {}))).toHaveLength(0)
  })

  it('the app bar counts the queue like the queue page and names the GSTIN and year', async () => {
    const { storeId, variantId } = await seedStore()
    const a = await seedOrder(storeId, variantId, 1)
    const b = await seedOrder(storeId, variantId, 2)
    await inStore(storeId, (tx) => enqueueOrder(tx, storeId, a, 'paid'))
    await inStore(storeId, (tx) => enqueueOrder(tx, storeId, b, 'paid'))
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, b))
    const now = d('2026-11-12T10:00:00Z')
    const bar = await inStore(storeId, (tx) => gstAppBar({ tx, storeId, can: () => true, now }))
    expect(bar.pageCounts).toEqual({ '': 1 })
    expect(bar.statusPill?.label).toMatch(/ · numbering 2026-27$/)
    // A member who cannot read orders sees the pill, not the count.
    const blind = await inStore(storeId, (tx) => gstAppBar({ tx, storeId, can: () => false, now }))
    expect(blind.pageCounts).toEqual({})
    const year = (now: Date) =>
      inStore(storeId, (tx) => gstAppBar({ tx, storeId, can: () => false, now }))
    expect((await year(d('2027-03-31T12:00:00Z'))).statusPill?.label).toMatch(/2026-27$/)
    expect((await year(d('2027-04-01T00:00:00+05:30'))).statusPill?.label).toMatch(/2027-28$/)
  })

  it('a pre-order waits for dispatch and takes the next number in the dispatch month', async () => {
    const { storeId, variantId } = await seedStore()
    const pre = await seedOrder(storeId, variantId, 1, { tags: ['pre-order'] })
    const later = await seedOrder(storeId, variantId, 2)
    // Paid in September: not eligible yet, but the advance gets a receipt voucher.
    expect(
      await inStore(storeId, (tx) =>
        enqueueOrder(tx, storeId, pre, 'paid', d('2026-09-20T06:00:00Z')),
      ),
    ).toBeNull()
    const rv = await inStore(storeId, (tx) =>
      issueReceiptVoucher(tx, storeId, pre, d('2026-09-20T06:00:00Z')),
    )
    expect(rv?.row.number).toBe('RV/26-27/0001')
    expect(DocumentSnapshotSchema.parse(rv?.row.snapshot).totals.taxPaise).toBe(0)
    const sept = await issueOn(storeId, later, d('2026-09-25T06:00:00Z'))
    expect(sept.row.number).toBe('INV/26-27/0001')
    // Dispatched in October: now it queues, dated at dispatch, numbered after September's.
    const q = await inStore(storeId, (tx) =>
      enqueueOrder(tx, storeId, pre, 'fulfilled', d('2026-10-03T06:00:00Z')),
    )
    expect(q?.row.dispatchedAt).toEqual(d('2026-10-03T06:00:00Z'))
    const [plan] = await inStore(storeId, (tx) =>
      issueDrafts(
        tx,
        storeId,
        [{ id: q?.row.id as string, invoiceDate: d('2026-10-03T06:00:00Z') }],
        { commit: true, now: d('2026-10-03T07:00:00Z') },
      ),
    )
    expect(plan?.number).toBe('INV/26-27/0002')
  })

  it('a pre-order paid in March and dispatched in April starts the new year series', async () => {
    const { storeId, variantId } = await seedStore()
    const a = await seedOrder(storeId, variantId, 1)
    const pre = await seedOrder(storeId, variantId, 2, { tags: ['pre-order'] })
    await issueOn(storeId, a, d('2026-03-20T06:00:00Z'))
    const april = await issueOn(storeId, pre, d('2026-04-02T06:00:00Z'))
    expect(april.row.number).toBe('INV/26-27/0001')
  })

  it('batch issue numbers in invoice-date order, then order number within a day', async () => {
    const { storeId, variantId } = await seedStore()
    const ids: string[] = []
    for (let n = 1; n <= 4; n++) {
      const orderId = await seedOrder(storeId, variantId, n)
      const q = await inStore(storeId, (tx) => enqueueOrder(tx, storeId, orderId, 'manual'))
      ids.push(q?.row.id as string)
    }
    const [a, b, c, e] = ids as [string, string, string, string]
    const items = [
      { id: a, invoiceDate: d('2025-06-05T06:00:00Z') },
      { id: b, invoiceDate: d('2025-06-03T06:00:00Z') },
      { id: c, invoiceDate: d('2025-06-05T06:00:00Z') },
      { id: e, invoiceDate: d('2025-06-04T06:00:00Z') },
    ]
    const now = d('2025-06-06T06:00:00Z')
    const preview = await inStore(storeId, (tx) =>
      issueDrafts(tx, storeId, items, { commit: false, now }),
    )
    expect(await owner.select().from(invoiceSequence)).toHaveLength(0)
    const plan = await inStore(storeId, (tx) =>
      issueDrafts(tx, storeId, items, { commit: true, now }),
    )
    expect(plan).toEqual(preview)
    expect(plan.map((p) => [p.id, p.number])).toEqual([
      [b, 'INV/25-26/0001'],
      [e, 'INV/25-26/0002'],
      [a, 'INV/25-26/0003'],
      [c, 'INV/25-26/0004'],
    ])
  })

  it("numbers one day's invoices in order-number order, whatever order they were packed in", async () => {
    const { storeId, variantId } = await seedStore()
    const byNumber = new Map<number, string>()
    for (const n of [7, 5, 6]) {
      const orderId = await seedOrder(storeId, variantId, n)
      const q = await inStore(storeId, (tx) => enqueueOrder(tx, storeId, orderId, 'manual'))
      byNumber.set(n, q?.row.id as string)
    }
    const id = (n: number) => byNumber.get(n) as string
    // Packed #7 first, then #5, then #6, all on 5 June; the reviewer list sends them in that order.
    const items = [
      { id: id(7), invoiceDate: d('2025-06-05T04:00:00Z') },
      { id: id(5), invoiceDate: d('2025-06-05T07:00:00Z') },
      { id: id(6), invoiceDate: d('2025-06-05T09:00:00Z') },
    ]
    const plan = await inStore(storeId, (tx) =>
      issueDrafts(tx, storeId, items, { commit: true, now: d('2025-06-06T06:00:00Z') }),
    )
    expect(plan.map((p) => [p.id, p.number])).toEqual([
      [id(5), 'INV/25-26/0001'],
      [id(6), 'INV/25-26/0002'],
      [id(7), 'INV/25-26/0003'],
    ])
  })

  it('refuses a date before the last issued invoice, a future date and a closed month', async () => {
    const { storeId, variantId } = await seedStore()
    const a = await seedOrder(storeId, variantId, 1)
    const b = await seedOrder(storeId, variantId, 2)
    await issueOn(storeId, a, d('2025-06-10T06:00:00Z'))
    const q = await inStore(storeId, (tx) => enqueueOrder(tx, storeId, b, 'manual'))
    const id = q?.row.id as string
    const now = d('2025-07-02T06:00:00Z')
    const issue = (iso: string) =>
      inStore(storeId, (tx) =>
        issueDrafts(tx, storeId, [{ id, invoiceDate: d(iso) }], { commit: true, now }),
      )
    await expect(issue('2025-06-01T06:00:00Z')).rejects.toThrow(/go back past the last issued/)
    await expect(issue('2025-07-09T06:00:00Z')).rejects.toThrow(/future/)
    await inStore(storeId, (tx) => setClosed(tx, storeId, '2025-06', true, null))
    await expect(issue('2025-06-20T06:00:00Z')).rejects.toThrow(/closed/)
    const ok = await issue('2025-07-01T06:00:00Z')
    expect(ok[0]?.number).toBe('INV/25-26/0002')
  })

  it('never hands out the same number twice under concurrent issuance', async () => {
    const { storeId, variantId } = await seedStore()
    const drafts: string[] = []
    for (let n = 1; n <= 10; n++) {
      const orderId = await seedOrder(storeId, variantId, n)
      const q = await inStore(storeId, (tx) => enqueueOrder(tx, storeId, orderId, 'manual'))
      drafts.push(q?.row.id as string)
    }
    const at = d('2025-06-01T10:00:00Z')
    const plans = await Promise.all(
      drafts.map((id) =>
        inStore(storeId, (tx) =>
          issueDrafts(tx, storeId, [{ id, invoiceDate: at }], { commit: true, now: at }),
        ),
      ),
    )
    const numbers = plans
      .flat()
      .map((p) => p.number)
      .sort()
    expect(new Set(numbers).size).toBe(10)
    expect(numbers[9]).toBe('INV/25-26/0010')
  })

  it('concurrent queueing of one order makes one draft', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    const rows = await Promise.all(
      Array.from({ length: 6 }, () =>
        inStore(storeId, (tx) => enqueueOrder(tx, storeId, orderId, 'paid')),
      ),
    )
    expect(new Set(rows.map((r) => r?.row.id)).size).toBe(1)
  })

  it('regenerates an unreported invoice with a buyer GSTIN, keeping number and date', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    const { row } = await issueOn(storeId, orderId, d('2025-06-01T10:00:00Z'))
    const updated = await inStore(storeId, (tx) =>
      regenerateDocument(tx, storeId, row.id, { buyerGstin: '27AAPFU0939F1ZV' }),
    )
    expect(updated).toMatchObject({
      number: row.number,
      buyerGstin: '27AAPFU0939F1ZV',
      pdfStatus: 'pending',
    })
    expect(updated.invoiceDate).toEqual(row.invoiceDate)
  })

  it('bills a separate billing address and ships to the delivery one; place of supply stays the delivery state', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1, { state: 'HR' })
    const [bill] = await owner
      .insert(address)
      .values({
        storeId,
        name: 'Aarav Mehta',
        line1: '9 Nariman Point',
        city: 'Mumbai',
        stateCode: 'MH',
        pincode: '400021',
        phone: '9820012345',
      })
      .returning()
    await owner
      .update(order)
      .set({
        billingAddressId: bill?.id,
        buyerGstin: '27AAPFU0939F1ZV',
        buyerBusinessName: 'Mehta Traders',
      })
      .where(eq(order.id, orderId))
    const { row } = await issueOn(storeId, orderId, d('2025-06-02T10:00:00Z'))
    const doc = DocumentSnapshotSchema.parse(row.snapshot)
    expect(doc.buyer).toMatchObject({ name: 'Mehta Traders', gstin: '27AAPFU0939F1ZV' })
    expect(doc.buyer.address.join(' ')).toContain('Nariman Point')
    expect(doc.buyer.state?.code).toBe('MH')
    expect(doc.shipTo?.address.join(' ')).toContain('Carter Road')
    // Goods go to Haryana from a Haryana seller: CGST + SGST, place of supply 06.
    expect(doc.placeOfSupply?.gstCode).toBe('06')
    expect(doc.interState).toBe(false)
  })
})

describe('series', () => {
  it('domestic and export orders in one month draw from separate series, both reset on 1 April', async () => {
    const { storeId, variantId } = await seedStore()
    const dom1 = await seedOrder(storeId, variantId, 1)
    const exp1 = await seedOrder(storeId, variantId, 2, { country: 'AE', state: 'DU' })
    const dom2 = await seedOrder(storeId, variantId, 3)
    const exp2 = await seedOrder(storeId, variantId, 4, { country: 'AE', state: 'DU' })
    expect((await issueOn(storeId, dom1, d('2026-03-10T06:00:00Z'))).row.number).toBe(
      'INV/25-26/0001',
    )
    const e = await issueOn(storeId, exp1, d('2026-03-11T06:00:00Z'))
    expect(e.row).toMatchObject({ number: 'EXP/25-26/0001', seriesId: 'exp' })
    expect((await issueOn(storeId, dom2, d('2026-04-01T06:00:00Z'))).row.number).toBe(
      'INV/26-27/0001',
    )
    expect((await issueOn(storeId, exp2, d('2026-04-02T06:00:00Z'))).row.number).toBe(
      'EXP/26-27/0001',
    )
  })

  it('an export under LUT carries no IGST, the endorsement and place of supply 96, and goes to Table 6A', async () => {
    const { storeId, variantId } = await seedStore()
    await inStore(storeId, async (tx) => {
      const s = await loadSettings(tx, storeId)
      await saveSettings(tx, storeId, { ...s, lutNumber: 'AD0604260012345', lutFy: '2026-27' })
    })
    const orderId = await seedOrder(storeId, variantId, 1, { country: 'AE', state: 'DU' })
    await inStore(storeId, (tx) => enqueueOrder(tx, storeId, orderId, 'manual'))
    const [draft] = await owner.select().from(invoice).where(eq(invoice.orderId, orderId))
    await inStore(storeId, (tx) =>
      regenerateDocument(tx, storeId, draft?.id as string, {
        exportDetails: {
          portCode: 'INBOM4',
          shippingBillNumber: '1234567',
          shippingBillDate: '2026-09-11',
        },
      }),
    )
    const [plan] = await inStore(storeId, (tx) =>
      issueDrafts(
        tx,
        storeId,
        [{ id: draft?.id as string, invoiceDate: d('2026-09-12T06:00:00Z') }],
        {
          commit: true,
          now: d('2026-09-12T06:00:00Z'),
        },
      ),
    )
    const [row] = await owner
      .select()
      .from(invoice)
      .where(eq(invoice.id, plan?.id as string))
    const doc = DocumentSnapshotSchema.parse(row?.snapshot)
    expect(doc.totals).toMatchObject({ taxPaise: 0, totalPaise: 205_000 })
    expect(doc.placeOfSupply?.gstCode).toBe('96')
    expect(doc.exportSupply).toMatchObject({
      mode: 'lut',
      country: 'AE',
      lutNumber: 'AD0604260012345',
      shippingBillNumber: '1234567',
      endorsement:
        'SUPPLY MEANT FOR EXPORT UNDER LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX',
    })
    const out = await inStore(storeId, (tx) =>
      gstr1ForPeriod(tx, d('2026-08-31T18:30:00Z'), d('2026-09-30T18:30:00Z'), null),
    )
    expect(out.exp.split(NL)[1]).toBe(
      'WOPAY,EXP/26-27/0001,12-Sep-2026,2050.00,INBOM4,1234567,11-Sep-2026,0,2050.00,0.00',
    )
    expect(out.b2cs.split(NL)).toHaveLength(1)
  })
})

describe('an order paid in another currency (owner, 11 Dec 2026)', () => {
  it('bills the rupees the gateway credited once known, keeping the number; says what the customer paid', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1, { country: 'AE', state: 'DU' })
    const [paid] = await owner
      .insert(payment)
      .values({
        storeId,
        orderId,
        provider: 'razorpay',
        providerRef: 'x',
        status: 'captured',
        amountPaise: 205_000,
        currency: 'GBP',
        amountMinor: 1_706,
      })
      .returning()
    // The gateway has not said yet: the order's figures, and the customer-paid line.
    const { row } = await issueOn(storeId, orderId, d('2026-12-10T10:00:00Z'))
    const before = DocumentSnapshotSchema.parse(row.snapshot)
    expect(before.totals.totalPaise).toBe(205_000)
    expect(before.lines.map((l) => l.totalPaise)).toEqual([200_000, 5_000])
    expect(before.customerPaid).toEqual({ currency: 'GBP', amountMinor: 1_706, settled: false })
    // The fee sync records the converted amount; a rebuild takes it under the same number.
    await owner
      .update(payment)
      .set({ settledBasePaise: 200_377 })
      .where(eq(payment.id, paid?.id as string))
    const updated = await inStore(storeId, (tx) => regenerateDocument(tx, storeId, row.id))
    const after = DocumentSnapshotSchema.parse(updated.snapshot)
    expect(updated.number).toBe(row.number)
    expect(updated.totalPaise).toBe(200_377)
    // The goods keep their own price; delivery takes the difference (owner, 21 Dec 2026).
    expect(after.lines.map((l) => l.totalPaise)).toEqual([200_000, 377])
    expect(after.totals.taxPaise).toBe(0)
    expect(after.customerPaid).toEqual({ currency: 'GBP', amountMinor: 1_706, settled: true })
  })

  it('from 22 Dec 2026 is made in the customer’s currency; issued in rupees, stays in rupees', async () => {
    const paidInPounds = async (slug: string, placedAt: Date) => {
      const { storeId, variantId } = await seedStore(slug)
      const orderId = await seedOrder(storeId, variantId, 1, { country: 'AE', state: 'DU' })
      await owner
        .update(order)
        .set({
          placedAt,
          presentmentCurrency: 'GBP',
          presentmentTotalMinor: 1_706,
          presentmentShippingMinor: 42,
          presentmentDiscountMinor: 0,
        })
        .where(eq(order.id, orderId))
      await owner
        .update(orderLine)
        .set({ presentmentUnitPriceMinor: 1_664 })
        .where(eq(orderLine.orderId, orderId))
      await owner.insert(payment).values({
        storeId,
        orderId,
        provider: 'razorpay',
        providerRef: 'x',
        status: 'captured',
        amountPaise: 205_000,
        currency: 'GBP',
        amountMinor: 1_706,
        settledBasePaise: 200_377,
      })
      return { storeId, orderId }
    }

    const fresh = await paidInPounds('new-order', d('2026-12-22T00:00:00+05:30'))
    const customs = async (invoice: Parameters<typeof customsValues>[1]['invoice']) => {
      const booked = await owner
        .select()
        .from(orderLine)
        .where(eq(orderLine.orderId, fresh.orderId))
      const values = await inStore(fresh.storeId, (tx) =>
        customsValues(
          { storeId: fresh.storeId, tx },
          { orderId: fresh.orderId, parcelId: null, invoice },
          booked,
        ),
      )
      return [...values.values()]
    }
    const beforeInvoice = await customs(null)
    const { row } = await issueOn(fresh.storeId, fresh.orderId, d('2026-12-23T10:00:00Z'))
    const doc = DocumentSnapshotSchema.parse(row.snapshot)
    expect(doc.inCurrency?.currency).toBe('GBP')
    expect(doc.inCurrency?.lines.map((l) => l.totalPaise)).toEqual([1_664, 42])
    expect(doc.inCurrency?.totals.totalPaise).toBe(1_706)
    // Customs gets the printed £16.64 at the invoice's own rate, booked before or after it is issued.
    const product = Math.round((1_664 * 200_377) / 1_706)
    expect(beforeInvoice).toEqual([product])
    const issued = {
      number: row.number as string,
      fulfillmentOrderId: row.fulfillmentOrderId,
      snapshot: row.snapshot,
    }
    expect(await customs(issued)).toEqual([product])
    // The rupees everything else reads are as before.
    expect(row.totalPaise).toBe(200_377)
    expect(doc.lines.map((l) => l.totalPaise)).toEqual([200_000, 377])
    const again = await inStore(fresh.storeId, (tx) =>
      regenerateDocument(tx, fresh.storeId, row.id),
    )
    expect(DocumentSnapshotSchema.parse(again.snapshot).inCurrency).toEqual(doc.inCurrency)

    const early = await paidInPounds('early-order', d('2026-12-21T23:59:59+05:30'))
    const old = await issueOn(early.storeId, early.orderId, d('2026-12-23T10:00:00Z'))
    expect(DocumentSnapshotSchema.parse(old.row.snapshot).inCurrency).toBeUndefined()

    // Issued in rupees, then the order's date would allow the new style: it keeps its own.
    await owner
      .update(order)
      .set({ placedAt: d('2026-12-22T09:00:00Z') })
      .where(eq(order.id, early.orderId))
    const kept = await inStore(early.storeId, (tx) =>
      regenerateDocument(tx, early.storeId, old.row.id),
    )
    expect(DocumentSnapshotSchema.parse(kept.snapshot).inCurrency).toBeUndefined()
  })

  it.each([
    { name: 'delivery covers it', shipping: 5_000, discount: 1_000, settled: 200_377 },
    { name: 'free delivery', shipping: 0, discount: 0, settled: 190_001 },
    { name: 'paid in rupees with a discount', shipping: 5_000, discount: 20_001, settled: null },
  ])('customs is told exactly what the later invoice says: $name', async (c) => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1, { country: 'AE', state: 'DU' })
    const totalPaise = 200_000 + c.shipping - c.discount
    await owner
      .update(order)
      .set({ shippingPaise: c.shipping, discountPaise: c.discount, totalPaise })
      .where(eq(order.id, orderId))
    await owner.insert(payment).values({
      storeId,
      orderId,
      provider: 'razorpay',
      providerRef: 'x',
      status: 'captured',
      amountPaise: totalPaise,
      ...(c.settled ? { currency: 'GBP', amountMinor: 1_706, settledBasePaise: c.settled } : {}),
    })
    const booked = await owner.select().from(orderLine).where(eq(orderLine.orderId, orderId))
    const declared = await inStore(storeId, (tx) =>
      customsValues({ storeId, tx }, { orderId, parcelId: null, invoice: null }, booked),
    )
    const { row } = await issueOn(storeId, orderId, d('2026-12-10T10:00:00Z'))
    const doc = DocumentSnapshotSchema.parse(row.snapshot)
    expect([...declared.values()]).toEqual(
      doc.lines.filter((l) => !l.charge).map((l) => l.totalPaise),
    )
    expect(doc.totals.totalPaise).toBe(c.settled ?? totalPaise)
  })

  it('leaves a rupee order as it was', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    await owner.insert(payment).values({
      storeId,
      orderId,
      provider: 'razorpay',
      providerRef: 'x',
      status: 'captured',
      amountPaise: 205_000,
    })
    const { row } = await issueOn(storeId, orderId, d('2026-12-10T10:00:00Z'))
    const doc = DocumentSnapshotSchema.parse(row.snapshot)
    expect(doc.totals.totalPaise).toBe(205_000)
    expect(doc.customerPaid ?? null).toBeNull()
  })
})

describe('cancellation, credit notes and GSTR-1', () => {
  it('cancels before the month is filed; the number is never reused', async () => {
    const { storeId, variantId } = await seedStore()
    const a = await seedOrder(storeId, variantId, 1)
    const b = await seedOrder(storeId, variantId, 2)
    const first = await issueOn(storeId, a, d('2025-06-01T10:00:00Z'))
    const cancelled = await inStore(storeId, (tx) => cancelInvoice(tx, first.row.id, 'Wrong buyer'))
    expect(cancelled).toMatchObject({ status: 'cancelled', number: 'INV/25-26/0001' })
    const second = await issueOn(storeId, b, d('2025-06-02T10:00:00Z'))
    expect(second.row.number).toBe('INV/25-26/0002')
    const again = await issueOn(storeId, a, d('2025-06-03T10:00:00Z'))
    expect(again.row.number).toBe('INV/25-26/0003')
  })

  it('refuses to cancel once GSTR-1 is marked filed, leaving the credit note path', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    const inv = await issueOn(storeId, orderId, d('2025-06-01T10:00:00Z'))
    await inStore(storeId, (tx) => markFiled(tx, storeId, '2025-06', true, null))
    await expect(inStore(storeId, (tx) => cancelInvoice(tx, inv.row.id, 'late'))).rejects.toThrow(
      /reported in GSTR-1 for 2025-06\. Issue a credit note instead/,
    )
    await expect(
      inStore(storeId, (tx) => regenerateDocument(tx, storeId, inv.row.id, { buyerGstin: null })),
    ).rejects.toThrow(/credit note/)
    const refundId = await seedRefund(storeId, orderId, 50_000)
    const note = await inStore(storeId, (tx) =>
      issueCreditNote(tx, storeId, refundId, { at: d('2025-07-05T10:00:00Z') }),
    )
    expect(note?.row.number).toBe('CN/25-26/0001')
    const doc = DocumentSnapshotSchema.parse(note?.row.snapshot)
    expect(doc.original?.number).toBe('INV/25-26/0001')
    expect(doc.totals.totalPaise).toBe(50_000)
  })

  it('never credits one invoice past its total across several refunds', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    const inv = await issueOn(storeId, orderId, d('2025-06-01T10:00:00Z'))
    const at = d('2025-06-05T10:00:00Z')
    const first = await seedRefund(storeId, orderId, 150_000)
    const a = await inStore(storeId, (tx) => issueCreditNote(tx, storeId, first, { at }))
    expect(DocumentSnapshotSchema.parse(a?.row.snapshot).totals.totalPaise).toBe(150_000)
    // The second refund is more than the invoice has left to credit: only the rest is credited.
    const second = await seedRefund(storeId, orderId, 150_000)
    const b = await inStore(storeId, (tx) => issueCreditNote(tx, storeId, second, { at }))
    expect(DocumentSnapshotSchema.parse(b?.row.snapshot).totals.totalPaise).toBe(
      inv.row.totalPaise - 150_000,
    )
    // Nothing left: a third refund gets no credit note at all.
    const third = await seedRefund(storeId, orderId, 10_000)
    expect(await inStore(storeId, (tx) => issueCreditNote(tx, storeId, third, { at }))).toBeNull()
  })

  it('stops credit notes after 30 November following the year of supply', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    await issueOn(storeId, orderId, d('2025-06-01T10:00:00Z'))
    const refundId = await seedRefund(storeId, orderId, 10_000)
    await expect(
      inStore(storeId, (tx) =>
        issueCreditNote(tx, storeId, refundId, { at: d('2026-12-01T10:00:00Z') }),
      ),
    ).rejects.toThrow(/section 34\(2\)/)
  })

  it('a pre-order refunded before dispatch gets a refund voucher, not a credit note', async () => {
    const { storeId, variantId } = await seedStore()
    const pre = await seedOrder(storeId, variantId, 1, { tags: ['pre-order'] })
    await inStore(storeId, (tx) => issueReceiptVoucher(tx, storeId, pre, d('2025-06-01T10:00:00Z')))
    const refundId = await seedRefund(storeId, pre, 205_000)
    expect(await inStore(storeId, (tx) => issueCreditNote(tx, storeId, refundId))).toBeNull()
    const rfv = await inStore(storeId, (tx) =>
      issueRefundVoucher(tx, storeId, refundId, d('2025-06-03T10:00:00Z')),
    )
    expect(rfv?.row.number).toBe('RFV/25-26/0001')
    expect(DocumentSnapshotSchema.parse(rfv?.row.snapshot).original?.number).toBe('RV/25-26/0001')
  })

  it('exports B2B, CDNR and Table 13 counts with cancelled numbers', async () => {
    const { storeId, variantId } = await seedStore()
    const a = await seedOrder(storeId, variantId, 1)
    const b = await seedOrder(storeId, variantId, 2)
    const c = await seedOrder(storeId, variantId, 3)
    await inStore(storeId, (tx) => enqueueOrder(tx, storeId, a, 'manual'))
    const [draftA] = await owner.select().from(invoice).where(eq(invoice.orderId, a))
    await inStore(storeId, (tx) =>
      regenerateDocument(tx, storeId, draftA?.id as string, { buyerGstin: '27AAPFU0939F1ZV' }),
    )
    await inStore(storeId, (tx) =>
      issueDrafts(
        tx,
        storeId,
        [{ id: draftA?.id as string, invoiceDate: d('2026-09-01T06:00:00Z') }],
        {
          commit: true,
          now: d('2026-09-01T06:00:00Z'),
        },
      ),
    )
    const second = await issueOn(storeId, b, d('2026-09-02T06:00:00Z'))
    await issueOn(storeId, c, d('2026-09-03T06:00:00Z'))
    await inStore(storeId, (tx) => cancelInvoice(tx, second.row.id, 'Duplicate'))
    const refundId = await seedRefund(storeId, a, 50_000)
    await inStore(storeId, (tx) =>
      issueCreditNote(tx, storeId, refundId, { at: d('2026-09-05T06:00:00Z') }),
    )
    const out = await inStore(storeId, (tx) =>
      gstr1ForPeriod(tx, d('2026-08-31T18:30:00Z'), d('2026-09-30T18:30:00Z'), null),
    )
    expect(out.b2b.split(NL).filter(Boolean)).toHaveLength(2)
    expect(out.cdnr.split(NL)[1]).toContain('CN/26-27/0001')
    expect(out.docs.split(NL)).toEqual([
      'Nature of Document,Sr. No. From,Sr. No. To,Total Number,Cancelled,Net Issued',
      'Invoices for outward supply,INV/26-27/0001,INV/26-27/0003,3,1,2',
      'Credit Note,CN/26-27/0001,CN/26-27/0001,1,0,1',
    ])
    expect(await inStore(storeId, (tx) => documentsForOrder(tx, a))).toHaveLength(2)
  })
})

describe('isolation', () => {
  it('a store cannot see another store invoices', async () => {
    const a = await seedStore('a')
    const b = await seedStore('b')
    const orderId = await seedOrder(a.storeId, a.variantId, 1)
    await inStore(a.storeId, (tx) => enqueueOrder(tx, a.storeId, orderId, 'manual'))
    const seen = await inStore(b.storeId, (tx) => tx.select().from(invoice))
    expect(seen).toHaveLength(0)
    const all = await owner.select().from(invoice).where(eq(invoice.storeId, a.storeId))
    expect(all).toHaveLength(1)
  })
})

describe('a sale cancelled before dispatch (owner, 14 Nov 2026, #2471)', () => {
  const cancelOrder = (orderId: string) =>
    owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, orderId))

  it('cancels the invoice and the credit note made for its refund: nothing to report', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    const inv = await issueOn(storeId, orderId, d('2026-11-14T06:00:00Z'))
    const refundId = await seedRefund(storeId, orderId, inv.row.totalPaise)
    const note = await inStore(storeId, (tx) =>
      issueCreditNote(tx, storeId, refundId, { at: d('2026-11-14T09:00:00Z') }),
    )
    await cancelOrder(orderId)
    const gone = await inStore(storeId, (tx) => voidUnshippedSale(tx, orderId))
    expect(gone).toEqual([note?.row.number, inv.row.number])
    const rows = await owner.select().from(invoice).where(eq(invoice.orderId, orderId))
    expect(rows.every((r) => r.status === 'cancelled')).toBe(true)
  })

  it('leaves an open order, a part refund and a filed month to the credit note', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    const inv = await issueOn(storeId, orderId, d('2026-11-14T06:00:00Z'))
    await seedRefund(storeId, orderId, inv.row.totalPaise - 100)
    expect(await inStore(storeId, (tx) => voidUnshippedSale(tx, orderId))).toBeNull()
    await cancelOrder(orderId)
    // Part refund: the sale still partly stands.
    expect(await inStore(storeId, (tx) => voidUnshippedSale(tx, orderId))).toBeNull()
    await seedRefund(storeId, orderId, 100)
    await inStore(storeId, (tx) => markFiled(tx, storeId, '2026-11', true, null))
    expect(await inStore(storeId, (tx) => voidUnshippedSale(tx, orderId))).toBeNull()
  })

  it('lets staff cancel a credit note, then the invoice it stood against', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    const inv = await issueOn(storeId, orderId, d('2026-11-14T06:00:00Z'))
    const refundId = await seedRefund(storeId, orderId, inv.row.totalPaise)
    const note = await inStore(storeId, (tx) =>
      issueCreditNote(tx, storeId, refundId, { at: d('2026-11-14T09:00:00Z') }),
    )
    await expect(
      inStore(storeId, (tx) => cancelInvoice(tx, inv.row.id, 'Never shipped')),
    ).rejects.toThrow(/credit notes against it/)
    await inStore(storeId, (tx) => cancelInvoice(tx, note?.row.id as string, 'Never shipped'))
    const done = await inStore(storeId, (tx) => cancelInvoice(tx, inv.row.id, 'Never shipped'))
    expect(done.status).toBe('cancelled')
  })
})

describe('a second payment sent back', () => {
  it('makes no credit note: the sale and its GST stand', async () => {
    const { storeId, variantId } = await seedStore()
    const orderId = await seedOrder(storeId, variantId, 1)
    await issueOn(storeId, orderId, d('2025-06-02T10:00:00Z'))
    const refundId = await seedRefund(storeId, orderId, 205_000)
    await owner.update(payment).set({ refundNeeded: true }).where(eq(payment.orderId, orderId))
    const at = d('2025-06-03T10:00:00Z')
    expect(await inStore(storeId, (tx) => issueCreditNotes(tx, storeId, refundId, { at }))).toEqual(
      [],
    )
    expect(await inStore(storeId, (tx) => issueRefundVoucher(tx, storeId, refundId, at))).toBeNull()
  })
})
