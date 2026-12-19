/** SOURCE OF TRUTH: delivery challan paper (CGST rule 55) — WHAT: what it prints in every template, its value over the lines, its number length and its three copies / WHY: the rule lists the contents, and goods that are not sold must show no tax */
import { writeFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { isValidElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import {
  buildChallan,
  CHALLAN_COPIES,
  CHALLAN_SERIES,
  ChallanSnapshotSchema,
  checkDocumentNumber,
  defaultChallanReason,
  defaultInvoiceSettings,
  financialYear,
  formatSeriesNumber,
  type InvoiceSettings,
  placeOf,
  sampleDocument,
  suggestedChallanValue,
  TEMPLATE_IDS,
} from '../src'
import { renderChallanToBuffer } from '../src/pdf/render'
import { documentElement } from '../src/templates'

const NOW = new Date('2026-12-19T06:00:00Z')
const settings: InvoiceSettings = {
  ...defaultInvoiceSettings,
  accentColor: '#3730a3',
  terms: 'Goods once sold are not taken back.',
  signatoryName: 'Test Signatory',
  seller: {
    ...defaultInvoiceSettings.seller,
    legalName: 'Sample Store (not a real business)',
    gstin: '06AAPFU0939F1ZZ',
    line1: '14 Sector 29',
    city: 'Gurugram',
    stateCode: 'HR',
    pincode: '122001',
  },
}
const NONE = new Map<string, number>()
const base = sampleDocument(settings, 'packing_slip', 'Sample', NOW)
const challan = (over: Partial<Parameters<typeof buildChallan>[0]> = {}) =>
  buildChallan({
    base,
    number: 'DC/26-27/0001',
    issuedAt: NOW,
    reason: defaultChallanReason({ number: 1042, exchange: false }),
    valuePaise: 250_001,
    listPrices: NONE,
    ...over,
  })

/** Every string in the element tree; the templates' parts are hook-free functions. */
function collect(node: ReactNode, out: string[]): string[] {
  if (typeof node === 'string' || typeof node === 'number') out.push(String(node))
  else if (Array.isArray(node)) for (const n of node) collect(n, out)
  else if (isValidElement<{ children?: ReactNode }>(node)) {
    const { type, props } = node
    if (typeof type === 'function') collect((type as (p: unknown) => ReactNode)(props), out)
    else collect(props.children, out)
  }
  return out
}

describe('buildChallan', () => {
  it('splits the declared value over the goods to the paisa, with no tax and no charges', () => {
    const doc = challan()
    expect(doc.lines.every((l) => !l.charge)).toBe(true)
    expect(doc.lines.reduce((n, l) => n + l.taxablePaise, 0)).toBe(250_001)
    expect(doc.totals).toMatchObject({ taxablePaise: 250_001, taxPaise: 0, totalPaise: 250_001 })
    expect(doc.order.collectPaise).toBe(0)
    expect(ChallanSnapshotSchema.parse(JSON.parse(JSON.stringify(doc)))).toBeTruthy()
  })

  it('names the place of supply only when the goods leave the state', () => {
    expect(challan().placeOfSupply?.gstCode).toBe('27')
    expect(challan({ base: { ...base, placeOfSupply: placeOf('HR') } }).placeOfSupply).toBeNull()
  })

  it('starts from the usual price before GST, and from the list price of a free line', () => {
    const [first] = base.lines
    if (!first) throw new Error('sample')
    const free = {
      ...base,
      lines: [{ ...first, unitPricePaise: 0, quantity: 2, ratePercent: 18, orderLineId: 'a' }],
    }
    expect(suggestedChallanValue(free, new Map([['a', 118_000]]))).toBe(200_000)
    expect(suggestedChallanValue(free, NONE)).toBe(0)
    expect(challan({ base: free }).lines[0]?.taxablePaise).toBe(250_001)
  })
})

it('numbers stay within the 16 characters the rule allows', () => {
  const at = (seq: number) => formatSeriesNumber(CHALLAN_SERIES, financialYear(NOW), seq)
  expect(at(1)).toBe('DC/26-27/0001')
  expect(checkDocumentNumber(at(9_999_999)).ok).toBe(true)
})

describe('the printed challan', () => {
  it.each(TEMPLATE_IDS)('%s prints what rule 55 lists and no sale wording', (template) => {
    const doc = challan()
    const text = collect(
      documentElement({
        doc,
        settings: { ...settings, template },
        assets: { logo: null, signature: null },
        copyMark: CHALLAN_COPIES[1],
      }),
      [],
    ).join('|')
    for (const part of [
      'Delivery Challan',
      'DC/26-27/0001',
      'DUPLICATE FOR TRANSPORTER',
      'Sample Store (not a real business)',
      '06AAPFU0939F1ZZ',
      'Consignee',
      '27AAPFU0939F1ZV',
      'Place of supply',
      'Handloom Cotton Kurta',
      '6205',
      'Reason for movement',
      'Free replacement under warranty for order #1042, not a sale',
      '2,500.01',
      'Authorised signatory',
    ]) {
      expect(text).toContain(part)
    }
    for (const part of ['IGST', 'CGST', 'Tax Invoice', 'once sold', 'Bill to', 'Reverse charge']) {
      expect(text).not.toContain(part)
    }
  })

  it('is one PDF of three copies', async () => {
    const bytes = await renderChallanToBuffer({
      doc: challan(),
      settings: { ...settings, template: 'polish' },
      assets: { logo: null, signature: null },
    })
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3)
    // A sample to look at: CHALLAN_SAMPLE=<file> vitest run test/challan.test.ts
    if (process.env.CHALLAN_SAMPLE) writeFileSync(process.env.CHALLAN_SAMPLE, bytes)
  }, 30_000)
})
