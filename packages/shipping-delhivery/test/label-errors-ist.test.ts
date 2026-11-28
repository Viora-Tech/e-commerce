/** Delhivery's own words on a refused label (28 Nov #32) and scan times read as India time (#33). */
import { CourierError, describeCourierFailureForStaff } from '@commerce/shipping'
import { describe, expect, it } from 'vitest'
import { DelhiveryProvider } from '../src/delhivery'
import { packingSlipRefusal } from '../src/label-pickup'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A fetch that answers every call with the same body. */
const answer =
  (make: () => Response): typeof fetch =>
  async () =>
    make()

const config = {
  apiToken: 'tok',
  clientName: 'Waimers',
  pickupLocationName: 'Waimers Sonipat',
  originPincode: '131028',
}

const provider = (make: () => Response) =>
  new DelhiveryProvider({ ...config, fetchImpl: answer(make) })

describe('Delhivery label refusals keep its words', () => {
  it('a packing slip with rmk and no PDF is a refusal in Delhivery words, not "not ready"', async () => {
    const p = provider(() =>
      json({
        packages: [],
        packages_found: 0,
        rmk: 'Waybill 1490811234567 does not belong to this client',
      }),
    )
    const err = (await p.getLabel('1490811234567').catch((e: unknown) => e)) as CourierError
    expect(err).toBeInstanceOf(CourierError)
    expect(err.kind).toBe('rejected')
    expect(err.detail).toBeUndefined()
    expect(err.reason).toBe('Waybill 1490811234567 does not belong to this client')
    // What staff read in the toast and on the label page.
    expect(describeCourierFailureForStaff(err)).toBe(
      'Delhivery did not hand over the label for 1490811234567: Waybill 1490811234567 does not belong to this client',
    )
  })

  it("reads a package's own remarks and error", () => {
    const slip = {
      packages: [{ wbn: 'WB7', remarks: ['Shipment is cancelled'], error: 'Cannot print' }],
    }
    expect(packingSlipRefusal(slip, 'WB7')).toBe('Cannot print | Shipment is cancelled')
  })

  it('an empty slip with no words is still "no label yet"', async () => {
    const p = provider(() => json({ packages: [], packages_found: 0 }))
    await expect(p.getLabel('WB2')).rejects.toMatchObject({
      kind: 'bad_response',
      detail: { code: 'label_not_ready' },
    })
  })

  it('a 400 with rmk keeps the words as the reason', async () => {
    const p = provider(() => json({ success: false, rmk: 'Invalid waybill' }, 400))
    const err = await p.getLabel('WB9').catch((e: unknown) => e)
    expect(describeCourierFailureForStaff(err)).toBe('The courier refused it: Invalid waybill')
  })
})

/**
 * A tracking answer shaped like Delhivery's `/api/v1/packages/json/` (fields trimmed): scan times
 * carry no offset and are India time, in both the `T...000` and space-separated forms.
 */
const REAL_LOOKING = {
  ShipmentData: [
    {
      Shipment: {
        AWB: '1490811234567',
        ReferenceNo: '2520',
        Origin: 'Sonipat_Kundli_H (Haryana)',
        Destination: 'Bengaluru_Bomsndra_HB (Karnataka)',
        Status: {
          Status: 'In Transit',
          StatusType: 'UD',
          StatusDateTime: '2026-11-28T05:10:42.517',
          StatusLocation: 'Bengaluru_Bomsndra_HB (Karnataka)',
          Instructions: 'Shipment Received at Facility',
        },
        ExpectedDeliveryDate: '2026-11-29T23:59:59',
        Scans: [
          {
            ScanDetail: {
              Scan: 'Manifested',
              ScanType: 'UD',
              ScanDateTime: '2026-11-26T21:47:03.000',
              ScannedLocation: 'Sonipat_Kundli_H (Haryana)',
              Instructions: 'Consignment Manifested',
            },
          },
          {
            ScanDetail: {
              Scan: 'In Transit',
              ScanType: 'UD',
              ScanDateTime: '2026-11-27 00:15:21',
              ScannedLocation: 'Sonipat_Kundli_H (Haryana)',
              Instructions: 'Shipment picked up',
            },
          },
          {
            ScanDetail: {
              Scan: 'In Transit',
              ScanType: 'UD',
              ScanDateTime: '2026-11-28T05:10:42.517',
              ScannedLocation: 'Bengaluru_Bomsndra_HB (Karnataka)',
              Instructions: 'Shipment Received at Facility',
            },
          },
        ],
      },
    },
  ],
}

describe('Delhivery scan times are India time', () => {
  it('reads every ScanDateTime as IST (+05:30), not UTC', async () => {
    const t = await provider(() => json(REAL_LOOKING)).track('1490811234567')
    expect(t.events.map((e) => e.at)).toEqual([
      // 21:47 IST on 26 Nov is 16:17 UTC; read as UTC it showed 5 h 30 min late.
      '2026-11-26T16:17:03.000Z',
      // 00:15 IST on 27 Nov is still 26 Nov in UTC.
      '2026-11-26T18:45:21.000Z',
      '2026-11-27T23:40:42.000Z',
    ])
    expect(t.events[2]?.description).toBe('Shipment Received at Facility')
    expect(t.expectedDate).toBe('2026-11-29')
  })
})
