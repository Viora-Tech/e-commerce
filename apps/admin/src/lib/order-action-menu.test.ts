import { orderDeletable } from '@commerce/core/order-edit-rules'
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

describe('Delete order (owner, 12 Dec 2026)', () => {
  /** What the order page and the row ⋯ pass: Delete only when the rule allows it. */
  const menuFor = (o: Parameters<typeof orderDeletable>[0]) =>
    orderActionItems(labels, {
      cancel: o.status === 'open' && { onSelect: () => {} },
      deleteOrder: orderDeletable(o) && { onSelect: () => {} },
    }).map((i) => i.id)

  it('shows Delete only on cancelled, archived or test orders', () => {
    expect(menuFor({ status: 'cancelled' })).toEqual(['deleteOrder'])
    expect(menuFor({ status: 'completed', archivedAt: '2026-12-01T00:00:00Z' })).toEqual([
      'deleteOrder',
    ])
    expect(menuFor({ status: 'open', isTest: true })).toEqual(['cancel', 'deleteOrder'])
    expect(menuFor({ status: 'open' })).toEqual(['cancel'])
    expect(menuFor({ status: 'completed' })).toEqual([])
    expect(menuFor({ status: 'draft', isTest: true })).toEqual([])
  })

  it('puts Delete order red, last, right after Cancel order', () => {
    const items = orderActionItems(labels, {
      archive: { onSelect: () => {} },
      cancel: { onSelect: () => {} },
      deleteOrder: { onSelect: () => {} },
    })
    expect(items.map((i) => i.id)).toEqual(['archive', 'cancel', 'deleteOrder'])
    const del = items.at(-1)
    expect(del?.label).toBe('Delete order')
    expect(del?.destructive).toBe(true)
  })
})
