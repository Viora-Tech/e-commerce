import { describe, expect, it, vi } from 'vitest'

const orders = vi.hoisted(() => ({ listDrafts: vi.fn(), get: vi.fn() }))
vi.mock('../src/lib/api', () => ({ api: { orders } }))

import { dueOf, linkSentAt, lookFor } from '../src/lib/draft-payment'
import type { DraftDetail } from '../src/lib/draft-types'

const draft = { id: 'o1', number: -118, draftNumber: 118 } as unknown as DraftDetail

describe('what is collected', () => {
  it('leaves out the store credit on the draft', () => {
    expect(dueOf({ totalPaise: 499900, storeCreditPaise: 100000 })).toBe(399900)
    expect(dueOf({ totalPaise: 499900, storeCreditPaise: 0 })).toBe(499900)
  })
})

describe('when the link was sent', () => {
  it('reads the draft’s own row, in the way Postgres writes a time', async () => {
    orders.listDrafts.mockResolvedValue({
      items: [
        { id: 'other', invoiceSentAt: '2026-12-19 10:00:00+00' },
        { id: 'o1', invoiceSentAt: '2026-12-20 08:44:00.123456+00' },
      ],
    })
    expect(await linkSentAt(draft)).toBe(Date.parse('2026-12-20T08:44:00.123Z'))
    expect(orders.listDrafts).toHaveBeenCalledWith(expect.objectContaining({ search: 'D118' }))
  })
  it('is null when it never was', async () => {
    orders.listDrafts.mockResolvedValue({ items: [{ id: 'o1', invoiceSentAt: null }] })
    expect(await linkSentAt(draft)).toBeNull()
  })
})

describe('looking for what happened', () => {
  it('asks again after a failed read, and gives up after three', async () => {
    const late = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('here')
    expect(await lookFor(late, 0)).toBe('here')
    const never = vi.fn().mockResolvedValue(null)
    expect(await lookFor(never, 0)).toBeNull()
    expect(never).toHaveBeenCalledTimes(3)
  })
})
