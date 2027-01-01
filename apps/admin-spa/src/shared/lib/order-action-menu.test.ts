import { confirmationResendBlock, orderDeletable } from '@commerce/core/order-edit-rules'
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

  it("shows Return to sender (RTO) red in Ship, in Cancel shipment's place", () => {
    const items = orderActionItems(
      labels,
      { returnToSender: { onSelect: () => {} } },
      { groupLabels: groups },
    )
    expect(items[0]?.heading).toBe(groups.ship)
    expect(items[0]?.label).toBe('Return to sender (RTO)')
    expect(items[0]?.destructive).toBe(true)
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

describe('Resend order confirmation (12 Dec 2026)', () => {
  type Facts = Parameters<typeof confirmationResendBlock>[0]
  const placed: Facts = {
    status: 'open',
    importedFrom: null,
    email: 'asha@example.com',
    phone: '919876543210',
  }
  /** What the order page and the row ⋯ pass: Resend only when the rule allows it. */
  const menuFor = (o: Facts, whatsapp = false) =>
    orderActionItems(labels, {
      sendOrderLink: { onSelect: () => {} },
      resendConfirmation: !confirmationResendBlock(o, whatsapp) && { onSelect: () => {} },
    }).map((i) => i.id)

  it('shows Resend on placed orders with an email, open or completed', () => {
    expect(menuFor(placed)).toEqual(['sendOrderLink', 'resendConfirmation'])
    expect(menuFor({ ...placed, status: 'completed' })).toEqual([
      'sendOrderLink',
      'resendConfirmation',
    ])
  })

  it('hides Resend on cancelled orders, drafts and imports', () => {
    expect(menuFor({ ...placed, status: 'cancelled' })).toEqual(['sendOrderLink'])
    expect(menuFor({ ...placed, status: 'draft' })).toEqual(['sendOrderLink'])
    expect(menuFor({ ...placed, importedFrom: 'shopify' })).toEqual(['sendOrderLink'])
  })

  it('needs an email, or a phone only while WhatsApp is connected', () => {
    const phoneOnly = { ...placed, email: null }
    expect(menuFor(phoneOnly)).toEqual(['sendOrderLink'])
    expect(menuFor(phoneOnly, true)).toEqual(['sendOrderLink', 'resendConfirmation'])
    expect(menuFor({ ...placed, email: '  ', phone: null }, true)).toEqual(['sendOrderLink'])
  })

  it('sits in the Payment group right after Send order link', () => {
    const items = orderActionItems(
      labels,
      {
        sendOrderLink: { onSelect: () => {} },
        resendConfirmation: { onSelect: () => {} },
        sendReminder: { onSelect: () => {} },
      },
      { groupLabels: groups },
    )
    expect(items.map((i) => i.id)).toEqual(['sendOrderLink', 'resendConfirmation', 'sendReminder'])
    expect(items[0]?.heading).toBe(groups.payment)
    expect(items[1]?.label).toBe('Resend order confirmation')
  })
})

describe('Mark as replacement (owner, 15 Dec 2026)', () => {
  it('sits in Organise, with Remove in red', () => {
    const items = orderActionItems(
      labels,
      {
        duplicate: { onSelect: () => {} },
        editReplacement: { onSelect: () => {} },
        removeReplacement: { onSelect: () => {} },
        archive: { onSelect: () => {} },
      },
      { groupLabels: groups },
    )
    expect(items.map((i) => i.label)).toEqual([
      'Duplicate order',
      'Edit replacement',
      'Remove replacement link',
      'Archive order',
    ])
    expect(items[0]?.heading).toBe(groups.organise)
    expect(items[2]?.destructive).toBe(true)
  })
})
