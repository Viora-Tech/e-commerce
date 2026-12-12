import { describe, expect, it } from 'vitest'
import { orderActionsMenuContent } from '@/data/order-actions-menu'
import { orderActionItems } from './order-action-menu'

const labels = orderActionsMenuContent.labels
const groups = orderActionsMenuContent.groups

describe('order action menu (owner, 12 Dec 2026)', () => {
  it('shows Cancel shipment red, inside the Ship group', () => {
    const items = orderActionItems(
      labels,
      { markNotDelivered: { onSelect: () => {} }, cancelShipment: { onSelect: () => {} } },
      { groupLabels: groups },
    )
    const cancel = items.find((i) => i.id === 'cancelShipment')
    expect(cancel?.destructive).toBe(true)
    expect(cancel?.separatorBefore).toBe(false)
    expect(items[0]?.heading).toBe(groups.ship)
  })

  it('offers Print label in Ship, opening the label link in a new tab', () => {
    const items = orderActionItems(
      labels,
      {
        hold: { onSelect: () => {} },
        printLabel: { href: '/api/shipments/s1/label', newTab: true },
        printPackingSlip: { onSelect: () => {} },
      },
      { groupLabels: groups },
    )
    expect(items.map((i) => i.id)).toEqual(['hold', 'printLabel', 'printPackingSlip'])
    const print = items[1]
    expect(print?.label).toBe('Print label')
    expect(print?.href).toBe('/api/shipments/s1/label')
    expect(print?.newTab).toBe(true)
    expect(print?.destructive).toBeUndefined()
  })

  it('leaves out an action passed as false', () => {
    const items = orderActionItems(labels, { printLabel: false, cancelShipment: undefined })
    expect(items).toEqual([])
  })
})
