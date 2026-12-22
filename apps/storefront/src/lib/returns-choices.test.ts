import { describe, expect, it } from 'vitest'
import { canPick, itemChoices, kindsFor, type LineFacts, refundFeePaise } from './returns-choices'
import { draftProblem, emptyDraft, linesOf } from './returns-draft'

const facts = (over: Partial<LineFacts> = {}): LineFacts => ({
  line: {
    id: 'l1',
    title: 'Pulsar TenZ 2.0',
    variantTitle: 'Default',
    imageUrl: null,
    unitPricePaise: 1_549_900,
  },
  returns: { open: true, why: 'ok', line: { returnable: 1, why: 'ok' } },
  exchange: undefined,
  warranty: undefined,
  ...over,
})

const swapTo = {
  variants: [
    { variantId: 'v1', title: 'Mini', current: true, soldOut: false },
    { variantId: 'v2', title: 'Medium', current: false, soldOut: false },
    { variantId: 'v3', title: 'Large', current: false, soldOut: true },
  ],
}

describe('itemChoices', () => {
  it('reads refund, swaps and warranty from the store answers', () => {
    const i = itemChoices(
      facts({ exchange: swapTo, warranty: { covered: true, claimable: 1, askSerial: true } }),
    )
    expect(i.refund).toBe(1)
    expect(i.swaps).toEqual([{ variantId: 'v2', title: 'Medium' }])
    expect(i.warranty).toEqual({ askSerial: true })
    expect(i.variantTitle).toBeNull()
    expect(i.badge).toBe('can')
  })
  it('badges why an item cannot be picked', () => {
    const closed = { open: false, why: 'window_closed', line: { returnable: 1, why: 'ok' } }
    expect(itemChoices(facts({ returns: closed })).badge).toBe('window_ended')
    const busy = { open: true, why: 'ok', line: { returnable: 0, why: 'already_returning' } }
    expect(itemChoices(facts({ returns: busy })).badge).toBe('in_request')
    const off = { open: false, why: 'disabled', line: { returnable: 1, why: 'ok' } }
    expect(itemChoices(facts({ returns: off })).badge).toBe('not_returnable')
    expect(canPick(itemChoices(facts({ returns: off })))).toBe(false)
  })
  it("hides a refund or exchange the shop's item rule does not take", () => {
    const i = itemChoices(facts({ exchange: swapTo, rule: { refund: false, exchange: true } }))
    expect(i.refund).toBe(0)
    expect(kindsFor([i])).toEqual(['exchange'])
    const j = itemChoices(facts({ exchange: swapTo, rule: { refund: true, exchange: false } }))
    expect(kindsFor([j])).toEqual(['refund'])
  })
  it('blocks every item once the one request per order is used', () => {
    const w = { covered: true, claimable: 1, askSerial: false }
    const i = itemChoices(facts({ warranty: w, onePerOrderUsed: true }))
    expect(canPick(i)).toBe(false)
    expect(i.badge).toBe('in_request')
  })
  it('an item past its return window can still be claimed under warranty', () => {
    const closed = { open: false, why: 'window_closed', line: { returnable: 1, why: 'ok' } }
    const w = { covered: true, claimable: 1, askSerial: false }
    const i = itemChoices(facts({ returns: closed, warranty: w }))
    expect(i.badge).toBe('warranty')
    expect(kindsFor([i])).toEqual(['warranty'])
  })
})

describe('kindsFor', () => {
  const both = itemChoices(
    facts({ exchange: swapTo, warranty: { covered: true, claimable: 1, askSerial: false } }),
  )
  it('offers all three for one item that allows them', () => {
    expect(kindsFor([both])).toEqual(['refund', 'exchange', 'warranty'])
  })
  it('offers only a refund for several items', () => {
    expect(kindsFor([both, { ...both, lineId: 'l2' }])).toEqual(['refund'])
  })
  it('offers nothing for nothing picked', () => {
    expect(kindsFor([])).toEqual([])
  })
})

describe('refundFeePaise', () => {
  it('keeps a percent of a prepaid refund and a flat amount on COD, never more than the items', () => {
    expect(refundFeePaise({ cod: false, codPaise: 0, prepaidPercent: 3 }, 1_549_900)).toBe(46_497)
    expect(refundFeePaise({ cod: true, codPaise: 10_000, prepaidPercent: 3 }, 50_000)).toBe(10_000)
    expect(refundFeePaise({ cod: true, codPaise: 90_000, prepaidPercent: 0 }, 50_000)).toBe(50_000)
    expect(refundFeePaise({ cod: false, codPaise: 0, prepaidPercent: 0 }, 50_000)).toBe(0)
  })
})

describe('draftProblem', () => {
  const item = itemChoices(
    facts({ exchange: swapTo, warranty: { covered: true, claimable: 1, askSerial: true } }),
  )
  it('asks for what is missing, one thing at a time', () => {
    expect(draftProblem(emptyDraft, [item], [])).toBe('kind')
    expect(draftProblem({ ...emptyDraft, kind: 'refund' }, [item], [])).toBe('reason')
    expect(draftProblem({ ...emptyDraft, kind: 'exchange', variantId: 'v3' }, [item], [])).toBe(
      'swap',
    )
    expect(draftProblem({ ...emptyDraft, kind: 'warranty' }, [item], [])).toBe('problem')
    expect(draftProblem({ ...emptyDraft, kind: 'warranty', problem: 'clicks' }, [item], [])).toBe(
      'serial',
    )
  })
  it('wants the unboxing video only for the reasons the store named', () => {
    const d = {
      ...emptyDraft,
      kind: 'refund' as const,
      reason: 'damaged',
      note: 'The corner was torn.',
      files: [{ url: 'p', video: false }],
    }
    expect(draftProblem(d, [item], ['damaged'])).toBe('video')
    expect(
      draftProblem({ ...d, files: [...d.files, { url: 'u', video: true }] }, [item], ['damaged']),
    ).toBeNull()
    expect(draftProblem(d, [item], [])).toBeNull()
  })
  it('asks a refund for at least one photo and a note of 10 letters', () => {
    const d = { ...emptyDraft, kind: 'refund' as const, reason: 'other' }
    expect(draftProblem(d, [item], [])).toBe('photo')
    const withPhoto = { ...d, files: [{ url: 'p', video: false }] }
    expect(draftProblem({ ...withPhoto, note: ' short ' }, [item], [])).toBe('note')
    expect(draftProblem({ ...withPhoto, note: 'It arrived torn.' }, [item], [])).toBeNull()
  })
  it('sends every returnable unit for a refund and one for a swap or claim', () => {
    expect(linesOf('refund', [{ ...item, refund: 2 }])).toEqual([
      { orderLineId: 'l1', quantity: 2 },
    ])
    expect(linesOf('warranty', [{ ...item, refund: 2 }])).toEqual([
      { orderLineId: 'l1', quantity: 1 },
    ])
  })
})
