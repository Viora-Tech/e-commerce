import type { ContractSnapshot } from '@commerce/core/contracts'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { contractFilename, renderContractToBuffer } from '../src/pdf/render'

const snapshot: ContractSnapshot = {
  v: 1,
  name: 'Supply agreement 2027',
  storeName: 'Waimers',
  companyName: 'A & B <b>Traders</b>',
  text: '1. Supply\nWaimers supplies A & B.\n\n2. Payment\nPaid within 30 days.',
  paymentTerms: 'net_30',
  startsOn: '2027-01-01',
  endsOn: null,
  priceList: {
    id: 'c1',
    name: 'Trade',
    prices: Array.from({ length: 60 }, (_, i) => ({
      variantId: `v${i}`,
      title: `Glass pad ${i}`,
      variantTitle: i % 2 ? 'Black' : null,
      sku: `PAD-${i}`,
      pricePaise: 90_000 + i,
    })),
  },
  draftOrder: {
    id: 'o1',
    ref: 'D12',
    lines: [{ n: 1, title: 'Glass pad', variantTitle: null, quantity: 2, unitPricePaise: 90_000 }],
    totalPaise: 180_000,
  },
  signerName: 'Priya Nair',
}

describe('contract PDF', () => {
  it('prints the signed copy with its price list over as many pages as it needs', async () => {
    const bytes = await renderContractToBuffer({
      snapshot,
      sha256: 'a'.repeat(64),
      signed: {
        name: 'प्रिया Nair',
        signature: [
          [
            [10, 100],
            [200, 40],
          ],
        ],
        atLabel: '20 Dec 2026, 11:30 am',
        ip: '203.0.113.9',
        device: 'Test Phone',
      },
    })
    const pdf = await PDFDocument.load(bytes)
    expect(pdf.getTitle()).toBe('Supply agreement 2027')
    expect(pdf.getPageCount()).toBeGreaterThan(1)
  }, 30_000)

  it('prints a copy to read before anyone signed', async () => {
    const bytes = await renderContractToBuffer({
      snapshot: { ...snapshot, priceList: null, draftOrder: null },
      sha256: null,
      signed: null,
    })
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
  }, 30_000)

  it('names the file safely', () => {
    expect(contractFilename('../Supply "agreement"/2027', true)).toBe(
      'Supply-agreement-2027-signed.pdf',
    )
    expect(contractFilename('अनुबंध', false)).toBe('contract.pdf')
  })
})
