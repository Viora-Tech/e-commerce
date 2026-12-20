import { ContractError } from '@commerce/core'
import type { ContractSnapshot, Signature } from '@commerce/core/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const limited = vi.hoisted(() => ({ ok: true }))
const core = vi.hoisted(() => ({ sign: vi.fn(), ask: vi.fn(), view: vi.fn() }))
vi.mock('./rate-limit', () => ({ rateLimited: async () => limited, clientIp: () => '203.0.113.9' }))
vi.mock('./request-store', () => ({ requestStoreId: async () => 'store-1' }))
vi.mock('./store-context', () => ({
  inStore: (id: string, fn: (tx: unknown, id: string) => unknown) => Promise.resolve(fn({}, id)),
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'user-agent': 'Phone' }) }))
vi.mock('@commerce/core', async (original) => ({
  ...(await original<typeof import('@commerce/core')>()),
  signContract: core.sign,
  askContractChange: core.ask,
  markContractViewed: core.view,
  contractTimeLabel: async () => '19 Dec 2026, 10:42 am',
}))

import ContractReader from '@/components/contract/contract-reader'
import {
  askContractChangeAction,
  contractViewedAction,
  signContractAction,
} from './contract-actions'
import { publicContract } from './contract-view'

const signature: Signature = [
  [
    [10, 10],
    [200, 120],
  ],
]
const snapshot: ContractSnapshot = {
  v: 1,
  name: 'Supply <script>alert(1)</script>',
  storeName: 'Waimers',
  companyName: 'Example & Sons',
  text: '1. Supply\nWaimers supplies <img src=x onerror=alert(1)>.',
  paymentTerms: 'net_30',
  startsOn: '2026-12-20',
  endsOn: '2027-12-31',
  priceList: {
    id: 'catalog-id',
    name: 'Wholesale',
    prices: [
      {
        variantId: 'variant-id',
        sku: 'MOUSE',
        title: 'Mouse',
        variantTitle: null,
        pricePaise: 80_000,
      },
    ],
  },
  draftOrder: {
    id: 'order-id',
    ref: 'D12',
    lines: [{ n: 1, title: 'Mouse', variantTitle: 'Black', quantity: 2, unitPricePaise: 80_000 }],
    totalPaise: 160_000,
  },
  signerName: 'Priya Nair',
}
const shown = 'a'.repeat(64)
const html = (signed: Parameters<typeof publicContract>[2] = null) =>
  renderToStaticMarkup(
    createElement(ContractReader, {
      token: 'tok',
      contract: publicContract(snapshot, shown, signed),
      locale: 'en',
    }),
  )

describe('the contract page', () => {
  it('shows the merchant’s text as text, never as markup', () => {
    const page = html()
    expect(page).not.toContain('<script')
    expect(page).not.toContain('<img')
    expect(page).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(page).toContain('Within 30 days of the invoice')
    expect(page).toContain('agree to it for Example &amp; Sons')
  })

  it('sends none of the store’s ids to the browser', () => {
    const sent = JSON.stringify(publicContract(snapshot, shown, null))
    for (const id of ['catalog-id', 'variant-id', 'order-id']) expect(sent).not.toContain(id)
  })

  it('has nothing left to sign once it is signed', () => {
    const page = html({ name: 'Priya Nair', signature, at: '19 Dec 2026, 10:42 am' })
    expect(page).toContain('Signed on 19 Dec 2026, 10:42 am')
    expect(page).toContain('M10 10L200 120')
    expect(page).not.toContain('Sign contract')
  })
})

describe('what a company does with its link', () => {
  beforeEach(() => {
    limited.ok = true
    vi.clearAllMocks()
  })
  const input = { name: 'Priya Nair', signature, agreed: true as const, shown }

  it('signs with the address and the device of the request', async () => {
    core.sign.mockResolvedValue({ signed: { name: 'Priya Nair', signature, at: new Date() } })
    expect(await signContractAction('tok', input)).toMatchObject({ ok: true })
    expect(core.sign).toHaveBeenCalledWith({ tx: {}, storeId: 'store-1' }, 'tok', input, {
      ip: '203.0.113.9',
      userAgent: 'Phone',
    })
  })

  it('says why in words when the link is gone or the copy changed', async () => {
    core.sign.mockRejectedValueOnce(new ContractError('CONTRACT_LINK_GONE', 'gone'))
    expect(await signContractAction('tok', input)).toEqual({ ok: false, reason: 'gone' })
    core.sign.mockRejectedValueOnce(new ContractError('CONTRACT_CHANGED', 'changed'))
    expect(await signContractAction('tok', input)).toEqual({ ok: false, reason: 'changed' })
  })

  it('stops a flood before it reaches the contract', async () => {
    limited.ok = false
    expect(await signContractAction('tok', input)).toEqual({ ok: false, reason: 'busy' })
    expect(await askContractChangeAction('tok', 'hello')).toEqual({ ok: false, reason: 'busy' })
    await contractViewedAction('tok')
    expect(core.sign).not.toHaveBeenCalled()
    expect(core.ask).not.toHaveBeenCalled()
    expect(core.view).not.toHaveBeenCalled()
  })
})
