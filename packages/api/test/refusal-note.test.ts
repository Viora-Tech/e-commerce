import { CourierError } from '@commerce/shipping'
import { describe, expect, it } from 'vitest'
import { refusalNote } from '../src/services/courier-refusal.service'

const registry = { get: (id: string) => (id === 'rapidshyp' ? { label: 'RapidShyp' } : undefined) }

describe('refusalNote', () => {
  it("keeps the courier's own answer and its HTTP status for the order timeline", () => {
    const err = new CourierError('rejected', 'rapidshyp', 'RapidShyp would not book it.', {
      status: 422,
      reason: 'AWB allocation failed for all shipments',
    })
    const note = refusalNote(registry as never, err)
    expect(note).toMatch(/^Booking with RapidShyp failed: /)
    expect(note).toContain('RapidShyp answered: AWB allocation failed for all shipments')
    expect(note).toContain('(HTTP 422)')
  })

  it('does not repeat an answer our words already quote', () => {
    const err = new CourierError('rejected', 'rapidshyp', 'No courier. (Out of area)', {
      reason: 'Out of area',
    })
    expect(refusalNote(registry as never, err)).not.toContain('answered')
  })

  it('writes nothing for an error that is not a courier answer', () => {
    expect(refusalNote(registry as never, new Error('db down'))).toBeNull()
  })
})
