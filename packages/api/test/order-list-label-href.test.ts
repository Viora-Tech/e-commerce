import { describe, expect, it } from 'vitest'
import { rowLabelHref } from '../src/services/order-list-page.service'

const booking = {
  id: 's1',
  labelUrl: 'https://cdn.example.com/label.pdf',
  provider: 'shiprocket',
  status: 'created',
}

describe('Orders list row Print label (rowLabelHref)', () => {
  it('opens the stored label while the booking is live', () => {
    expect(rowLabelHref(booking)).toBe('https://cdn.example.com/label.pdf')
    expect(rowLabelHref({ ...booking, status: 'in_transit' })).toBe(
      'https://cdn.example.com/label.pdf',
    )
  })

  it('sends RapidShyp through the admin label route, even with no saved link', () => {
    expect(rowLabelHref({ ...booking, provider: 'rapidshyp', labelUrl: null })).toBe(
      '/api/shipments/s1/label',
    )
  })

  it('sends a keyed Delhivery link through the admin label route', () => {
    expect(
      rowLabelHref({
        ...booking,
        provider: 'delhivery',
        labelUrl: 'https://track.delhivery.com/api/p/packing_slip?wbns=1',
      }),
    ).toBe('/api/shipments/s1/label')
  })

  it('hides it with no booking, no label, or once cancelled, delivered or back', () => {
    expect(rowLabelHref(null)).toBeNull()
    expect(rowLabelHref({ ...booking, labelUrl: null })).toBeNull()
    for (const status of ['cancelled', 'delivered', 'rto']) {
      expect(rowLabelHref({ ...booking, status })).toBeNull()
    }
  })
})
