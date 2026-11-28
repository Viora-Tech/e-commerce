import { CourierError, type Tracking } from '@commerce/shipping'
import { describe, expect, it, vi } from 'vitest'
import { inBatches, trackSingly } from './shipping'

describe('inBatches', () => {
  it('splits waybills into calls of at most the courier batch size, in order', () => {
    const waybills = Array.from({ length: 120 }, (_, i) => `W${i}`)
    const batches = inBatches(waybills, 50)
    expect(batches.map((b) => b.length)).toEqual([50, 50, 20])
    expect(batches.flat()).toEqual(waybills)
  })

  it('never makes an empty or endless batch', () => {
    expect(inBatches([], 50)).toEqual([])
    expect(inBatches(['a', 'b'], 0)).toEqual([['a'], ['b']])
  })
})

describe('trackSingly: the "no record" note for couriers tracked one parcel at a time', () => {
  const row = { waybill: 'RS1' }
  const handlers = () => ({
    record: vi.fn(async (_t: Tracking) => {}),
    noRecord: vi.fn(async () => {}),
    failed: vi.fn((_e: unknown) => {}),
  })
  const throwing = (err: unknown) => ({
    id: 'rapidshyp',
    track: async (): Promise<Tracking> => {
      throw err
    },
  })

  it('records the tracking the courier answers', async () => {
    const on = handlers()
    const tracking: Tracking = { waybill: 'RS1', status: 'in_transit', events: [] }
    const done = await trackSingly({ id: 'rapidshyp', track: async () => tracking }, row, on)
    expect(done).toBe(true)
    expect(on.record).toHaveBeenCalledWith(tracking)
    expect(on.noRecord).not.toHaveBeenCalled()
  })

  it('turns a courier\'s "no record" (RapidShyp) into the order note path, not a failure', async () => {
    const on = handlers()
    const err = new CourierError(
      'bad_response',
      'rapidshyp',
      'RapidShyp has no record of this AWB.',
      {
        detail: { code: 'no_record' },
      },
    )
    expect(await trackSingly(throwing(err), row, on)).toBe(false)
    expect(on.noRecord).toHaveBeenCalledTimes(1)
    expect(on.failed).not.toHaveBeenCalled()
  })

  it('logs any other failure and leaves the note alone', async () => {
    const on = handlers()
    await trackSingly(throwing(new CourierError('timeout', 'rapidshyp', 'slow')), row, on)
    expect(on.noRecord).not.toHaveBeenCalled()
    expect(on.failed).toHaveBeenCalledTimes(1)
  })
})
