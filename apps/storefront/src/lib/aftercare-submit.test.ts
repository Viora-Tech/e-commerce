import { beforeEach, describe, expect, it, vi } from 'vitest'
import { aftercareContent } from '@/data/aftercare'

const m = vi.hoisted(() => ({
  requestWarranty: vi.fn(),
  tooMany: vi.fn(async () => false),
}))

vi.mock('server-only', () => ({}))
vi.mock('@commerce/core', () => {
  class CommerceError extends Error {}
  return {
    CommerceError,
    ExchangeSoldOut: class extends CommerceError {},
    listAddresses: vi.fn(async () => []),
    requestExchange: vi.fn(),
    requestReturn: vi.fn(),
    requestWarranty: m.requestWarranty,
  }
})
vi.mock('./aftercare-owner', () => ({
  ownedOrder: async () => ({ id: 'o1', number: 7, customerId: 'c1' }),
  tooManyRequests: m.tooMany,
}))
vi.mock('./claim-files', () => ({
  claimFolder: (s: string) => `stores/${s}/returns/`,
  claimStorage: async () => ({
    publicUrl: (k: string) => `https://cdn.test/${k}`,
    head: async () => ({ size: 1 }),
  }),
}))
vi.mock('./outbox', () => ({ nudgeOutbox: vi.fn() }))
vi.mock('./store-context', () => ({
  inStore: async (_: string, fn: (t: unknown) => unknown) => fn({}),
}))

const { sendWarrantyClaim } = await import('./aftercare-submit')

const owner = { customerId: 'c1', orderId: null }
const claim = {
  orderNumber: 7,
  orderLineId: 'l1',
  problem: 'not_on' as const,
  note: 'It stopped turning on.',
  photos: ['https://cdn.test/stores/s1/returns/a.jpg', 'https://evil.test/b.jpg'],
  videoUrl: null,
  serialNumber: '',
  wantedPickup: 'courier' as const,
  addressId: null,
}

describe('sendWarrantyClaim', () => {
  beforeEach(() => {
    m.requestWarranty.mockReset()
    m.requestWarranty.mockResolvedValue({ number: 14, status: 'requested' })
  })

  it('refuses a claim with no description', async () => {
    for (const note of ['', '   ', 'broken']) {
      expect(await sendWarrantyClaim('s1', owner, { ...claim, note })).toEqual({
        ok: false,
        error: aftercareContent.errors.noNote,
      })
    }
    expect(m.requestWarranty).not.toHaveBeenCalled()
  })

  it('saves the links, valid ones only, and only the shop’s own photos', async () => {
    const r = await sendWarrantyClaim('s1', owner, {
      ...claim,
      links: ['https://drive.google.com/x', 'javascript:alert(1)', 'https://youtu.be/y'],
    })
    expect(r).toEqual({ ok: true, number: 14, status: 'requested' })
    const input = m.requestWarranty.mock.calls[0]?.[1]
    expect(input.links).toEqual(['https://drive.google.com/x', 'https://youtu.be/y'])
    expect(input.photos).toEqual(['https://cdn.test/stores/s1/returns/a.jpg'])
  })

  it('sends no links when there are none', async () => {
    await sendWarrantyClaim('s1', owner, claim)
    expect(m.requestWarranty.mock.calls[0]?.[1].links).toEqual([])
  })
})
