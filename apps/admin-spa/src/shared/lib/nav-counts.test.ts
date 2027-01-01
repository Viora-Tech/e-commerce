// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  changesNavCounts,
  NAV_COUNTS_EVENT,
  NAV_COUNTS_FRESH_COOKIE,
  noteCountsChanged,
} from './nav-counts'

describe('changesNavCounts', () => {
  it('names bookings, status changes and GST queue actions', () => {
    expect(changesNavCounts(['orders', 'createShipment'])).toBe(true)
    expect(changesNavCounts(['shipments', 'bulkBook'])).toBe(true)
    expect(changesNavCounts(['orders', 'cancelShipment'])).toBe(true)
    expect(changesNavCounts(['gstInvoices', 'queue', 'issue'])).toBe(true)
    expect(changesNavCounts(['gstInvoices', 'bulkEmail'])).toBe(true)
  })

  it('leaves reads alone, so a refresh never sets off another', () => {
    expect(changesNavCounts(['orders', 'list'])).toBe(false)
    expect(changesNavCounts(['shipments', 'quote'])).toBe(false)
    expect(changesNavCounts(['gstInvoices', 'queue', 'list'])).toBe(false)
    expect(changesNavCounts(['store', 'shell'])).toBe(false)
    expect(changesNavCounts(['gstInvoices', 'forOrders'])).toBe(false)
  })
})

describe('noteCountsChanged', () => {
  it('sets the fresh cookie and tells the layout', () => {
    const heard = vi.fn()
    window.addEventListener(NAV_COUNTS_EVENT, heard)
    noteCountsChanged()
    expect(heard).toHaveBeenCalledOnce()
    expect(document.cookie).toContain(`${NAV_COUNTS_FRESH_COOKIE}=1`)
    window.removeEventListener(NAV_COUNTS_EVENT, heard)
  })
})
