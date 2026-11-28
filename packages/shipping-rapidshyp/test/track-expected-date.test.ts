import { describe, expect, it } from 'vitest'
import { rapidshypTracking } from '../src/track'

const answer = (edd: string | null) => ({
  success: true,
  records: [
    {
      shipment_details: [
        {
          awb: '90751526482',
          shipment_status: 'IN_TRANSIT',
          current_tracking_status_code: 'INT',
          current_courier_edd: edd,
          track_scans: [{ scan: 'In transit', scan_datetime: '28-11-2026 18:10:00' }],
        },
      ],
    },
  ],
})

// #2503: the adapter before 28 Nov stored "30-11-2026" as the expected day, which crashed the page.
describe('RapidShyp expected date is only ever stored as YYYY-MM-DD', () => {
  it('reads the day-first EDD RapidShyp sends', () => {
    expect(rapidshypTracking('rapidshyp', '90751526482', answer('30-11-2026')).expectedDate).toBe(
      '2026-11-30',
    )
    expect(
      rapidshypTracking('rapidshyp', '90751526482', answer('30-11-2026 23:59:00')).expectedDate,
    ).toBe('2026-11-30')
  })

  it('leaves out an EDD it cannot read instead of storing it raw', () => {
    for (const edd of ['', 'NA', '31-02-2026', null]) {
      const t = rapidshypTracking('rapidshyp', '90751526482', answer(edd))
      expect(t.expectedDate).toBeUndefined()
      expect('expectedDate' in t).toBe(false)
    }
  })
})
