import type { CourierRateRow } from '@commerce/core'
import { describe, expect, it } from 'vitest'
import { markFailedRecently, type RefusalMark } from '../src/services/courier-refusal.service'

const row = (key: string, serviceId: string, badges: CourierRateRow['badges'] = []) =>
  ({
    optionKey: key,
    providerId: 'rapidshyp',
    providerName: 'RapidShyp',
    providerLabel: key,
    serviceId,
    serviceLabel: key,
    badges,
    problem: null,
  }) as unknown as CourierRateRow

const mark: RefusalMark = {
  providerId: 'rapidshyp',
  serviceId: '8001',
  serviceLabel: 'Amazon Shipping Surface',
  pincode: '110045',
  reason: 'AWB allocation failed for all shipments',
  at: new Date('2026-12-23T12:00:00Z'),
}

describe('markFailedRecently', () => {
  it('marks the refused service for that PIN code, drops its badges and puts it last', () => {
    const rows = [
      row('Amazon', '8001', ['cheapest']),
      row('Xpressbees', '9002'),
      row('Delhivery', '9003'),
    ]
    const out = markFailedRecently(rows, [mark], '110045')
    expect(out.map((r) => r.optionKey)).toEqual(['Xpressbees', 'Delhivery', 'Amazon'])
    expect(out[2]?.failedRecently).toEqual({
      at: '2026-12-23T12:00:00.000Z',
      reason: 'AWB allocation failed for all shipments',
    })
    expect(out[2]?.badges).toEqual([])
  })

  it('leaves another PIN code alone', () => {
    const rows = [row('Amazon', '8001'), row('Xpressbees', '9002')]
    expect(markFailedRecently(rows, [mark], '688555')).toBe(rows)
  })

  it('matches by name when the booking named no service id', () => {
    const rows = [row('Amazon Shipping Surface', '8001'), row('Xpressbees', '9002')]
    const out = markFailedRecently(rows, [{ ...mark, serviceId: '' }], '110045')
    expect(out[1]?.failedRecently).toBeDefined()
  })
})
