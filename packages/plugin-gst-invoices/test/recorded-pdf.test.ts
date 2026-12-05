import {
  address,
  createDb,
  order,
  orderLine,
  orderNote,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { DocumentSnapshotSchema } from '@commerce/invoices'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { cancelInvoice, enqueueOrder, issueDrafts } from '../src/queue'
import { hasPdf, recordExternalInvoice } from '../src/record-external'
import { makeRecordedPdf, recordedPdfCheck } from '../src/recorded-pdf'
import { pdfBytes } from '../src/render'
import { invoice, invoiceSequence } from '../src/schema'

/** "Make PDF" on a recorded invoice (owner, 5 Dec 2026): Claw Gears #1031, INV/26-27/658. */

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const d = (iso: string) => new Date(iso)
const NOW = d('2026-11-18T06:00:00Z')

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

async function seedStore() {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'waimers',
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
  const [v] = await owner
    .insert(variant)
    .values({
      storeId: s.id,
      productId: p?.id as string,
      title: 'M',
      sku: 'KRT-M',
      hsCode: '620520',
      pricePaise: 100_000,
    })
    .returning()
  return { storeId: s.id, variantId: v?.id as string }
}

async function seedOrder(storeId: string, variantId: string, n: number) {
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Aarav Mehta',
      line1: 'Carter Road',
      city: 'Mumbai',
      stateCode: 'MH',
      pincode: '400050',
      country: 'IN',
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

/** Queue an order by hand: the draft "Already invoiced" works on. */
async function queued(storeId: string, orderId: string) {
  const q = await inStore(storeId, (tx) => enqueueOrder(tx, storeId, orderId, 'manual', NOW))
  if (!q) throw new Error('not queued')
  return q.row.id
}

const record = (storeId: string, id: string, number: string, at: Date) =>
  inStore(storeId, (tx) =>
    recordExternalInvoice(tx, storeId, id, { number, invoiceDate: at }, { now: NOW }),
  )

/** Storage kept in memory, so the PDF can be read back. */
function depsFor(storeId: string) {
  const files = new Map<string, Uint8Array>()
  return {
    files,
    deps: {
      storeId,
      inStore: <T>(fn: Parameters<typeof withStore<T>>[2]) => inStore(storeId, fn),
      storage: async () =>
        ({
          put: async (f: { key: string; body: Uint8Array }) => {
            files.set(f.key, f.body)
          },
          get: async (key: string) => files.get(key) ?? null,
        }) as never,
    },
  }
}

const NOV3 = d('2026-11-03T06:30:00Z')

async function recorded(number = 'INV/26-27/658') {
  const { storeId, variantId } = await seedStore()
  const orderId = await seedOrder(storeId, variantId, 1031)
  const id = await queued(storeId, orderId)
  await record(storeId, id, number, NOV3)
  return { storeId, variantId, orderId, id }
}

const rowOf = async (id: string) => {
  const [row] = await owner.select().from(invoice).where(eq(invoice.id, id))
  if (!row) throw new Error('missing')
  return row
}

describe('make PDF for a recorded invoice', () => {
  it('draws it under the recorded number and date, and the counter does not move', async () => {
    const { storeId, orderId, id } = await recorded()
    const seqBefore = await owner.select().from(invoiceSequence)
    const before = await rowOf(id)
    expect(hasPdf(before)).toBe(false)
    const check = await inStore(storeId, (tx) => recordedPdfCheck(tx, storeId, id))
    expect(check).toMatchObject({ number: 'INV/26-27/658', differs: false, usesOrder: false })
    expect(check.invoiceDate.toISOString()).toBe(NOV3.toISOString())

    const { deps, files } = depsFor(storeId)
    const made = await makeRecordedPdf(deps, id, { author: 'owner@example.com' })
    expect(made).toMatchObject({
      number: 'INV/26-27/658',
      source: 'external',
      status: 'issued',
      pdfStatus: 'ready',
      seriesId: null,
      taxablePaise: before.taxablePaise,
      cgstPaise: before.cgstPaise,
      sgstPaise: before.sgstPaise,
      igstPaise: before.igstPaise,
      totalPaise: before.totalPaise,
    })
    expect(made.invoiceDate?.toISOString()).toBe(NOV3.toISOString())
    const doc = DocumentSnapshotSchema.parse(made.snapshot)
    expect(doc.number).toBe('INV/26-27/658')
    expect(doc.issuedAt).toBe(NOV3.toISOString())
    expect(hasPdf(made)).toBe(true)
    expect(files.size).toBe(1)
    const pdf = await pdfBytes(deps, id)
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe('%PDF-')
    // No number taken: the counters are exactly as they were.
    expect(await owner.select().from(invoiceSequence)).toEqual(seqBefore)
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, orderId))
    expect(notes.map((n) => [n.body, n.author])).toContainEqual([
      'Made a PDF for recorded invoice INV/26-27/658',
      'owner@example.com',
    ])
    // A second click is refused.
    await expect(makeRecordedPdf(deps, id)).rejects.toThrow(/already has a PDF/)
  })

  it('keeps a recorded number from our own series without moving its counter again', async () => {
    const { storeId, id } = await recorded('INV/26-27/0001')
    const seqBefore = await owner.select().from(invoiceSequence)
    expect(seqBefore.map((s) => s.next)).toEqual([2])
    const made = await makeRecordedPdf(depsFor(storeId).deps, id)
    expect(made.number).toBe('INV/26-27/0001')
    expect(await owner.select().from(invoiceSequence)).toEqual(seqBefore)
  })

  it('refuses a cancelled recorded invoice: it must be issued first', async () => {
    const { storeId, id } = await recorded()
    await inStore(storeId, (tx) => cancelInvoice(tx, id, 'Duplicate'))
    await expect(inStore(storeId, (tx) => recordedPdfCheck(tx, storeId, id))).rejects.toThrow(
      /cancelled\. Restore it/,
    )
    await expect(makeRecordedPdf(depsFor(storeId).deps, id)).rejects.toThrow(/cancelled/)
    expect((await rowOf(id)).pdfStatus).toBe('none')
  })

  it('refuses an invoice issued in Koomerce: it already has its PDF', async () => {
    const { storeId, variantId } = await seedStore()
    const id = await queued(storeId, await seedOrder(storeId, variantId, 1))
    await inStore(storeId, (tx) =>
      issueDrafts(tx, storeId, [{ id, invoiceDate: d('2026-11-01T06:00:00Z') }], {
        commit: true,
        now: NOW,
      }),
    )
    await expect(makeRecordedPdf(depsFor(storeId).deps, id)).rejects.toThrow(
      /issued in Koomerce and already has its PDF/,
    )
  })

  it('warns when the order now works out differently and keeps the recorded amounts', async () => {
    const { storeId, orderId, id } = await recorded()
    const before = await rowOf(id)
    // The order changed after the invoice was recorded.
    await owner
      .update(orderLine)
      .set({ unitPricePaise: 90_000 })
      .where(eq(orderLine.orderId, orderId))
    const check = await inStore(storeId, (tx) => recordedPdfCheck(tx, storeId, id))
    expect(check.differs).toBe(true)
    expect(check.recorded.taxablePaise).toBe(before.taxablePaise)
    expect(check.order.taxablePaise).toBeLessThan(before.taxablePaise)

    const { deps } = depsFor(storeId)
    await expect(makeRecordedPdf(deps, id)).rejects.toThrow(/works out differently/)
    expect((await rowOf(id)).pdfStatus).toBe('none')
    const made = await makeRecordedPdf(deps, id, { acceptDifference: true })
    expect(made).toMatchObject({
      pdfStatus: 'ready',
      taxablePaise: before.taxablePaise,
      totalPaise: before.totalPaise,
    })
    expect(DocumentSnapshotSchema.parse(made.snapshot).totals.taxablePaise).toBe(
      before.taxablePaise,
    )
  })

  it('takes the order figures when the recorded row has none', async () => {
    const { storeId, id } = await recorded()
    const before = await rowOf(id)
    await owner
      .update(invoice)
      .set({ taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: 0 })
      .where(eq(invoice.id, id))
    const check = await inStore(storeId, (tx) => recordedPdfCheck(tx, storeId, id))
    expect(check).toMatchObject({ usesOrder: true, differs: false })
    const made = await makeRecordedPdf(depsFor(storeId).deps, id)
    expect(made.taxablePaise).toBe(before.taxablePaise)
    expect(made.totalPaise).toBe(before.totalPaise)
    expect(made.number).toBe('INV/26-27/658')
  })
})
