/** SOURCE OF TRUTH: Cart drawer 31 Dec settings tests. WHAT the four new settings start off (no live drawer changes until the merchant turns one on), a saved config without them still parses, and the editor preview's sample delivery date shows only while on and with items. WHY the owner approved these behind switches that are off by default. No database. */
import type { DrawerLine } from '@commerce/blocks/cart-upsell'
import { describe, expect, it } from 'vitest'
import { previewDrawerData, sampleDeliveryBy } from './drawer-data'
import { defaultCartDrawerConfig, parseCartDrawerConfig } from './schemas'

const line: DrawerLine = {
  id: 'l1',
  variantId: 'v1',
  productId: '00000000-0000-4000-8000-0000000000b1',
  handle: 'h',
  title: 't',
  variantTitle: null,
  imageUrl: null,
  quantity: 1,
  unitPricePaise: 100_000,
  linePaise: 100_000,
  compareAtPaise: null,
  available: 10,
  variants: [],
}

describe('new settings start off', () => {
  it('a new drawer and an old saved one have every new setting off', () => {
    for (const c of [defaultCartDrawerConfig(), parseCartDrawerConfig({ upsells: { limit: 2 } })]) {
      expect(c?.upsells.closeGap).toBe(false)
      expect(c?.rewards.autoGift).toBe(false)
      expect(c?.delivery.enabled).toBe(false)
      expect(c?.upsells.autoDiscount).toBeNull()
      expect(c?.upsells.autoDiscountId).toBeNull()
    }
  })
})

describe('sample delivery date', () => {
  it('words a date a few days ahead like the drawer does', () => {
    expect(sampleDeliveryBy(new Date('2026-12-30T10:00:00Z'))).toEqual({
      date: '2027-01-03',
      label: 'Sun, 3 Jan',
    })
  })

  it('shows in the preview only while on and with items', () => {
    const c = defaultCartDrawerConfig()
    const now = new Date('2026-12-30T10:00:00Z')
    expect(previewDrawerData(c, [line], [], now).deliveryBy).toBeUndefined()
    const on = { ...c, delivery: { ...c.delivery, enabled: true } }
    expect(previewDrawerData(on, [line], [], now).deliveryBy?.label).toBe('Sun, 3 Jan')
    expect(previewDrawerData(on, [], [], now).deliveryBy).toBeUndefined()
  })
})
